/** Projects: each client's campaigns. */

import "server-only";
import { colorFor, fullName, mediumDate, shortName, timeAgo } from "@/lib/format";
import { inner, one, paged, readAll, runPaged, searchWords } from "@/lib/server/query-helpers";
import { createClient } from "@/lib/supabase/server";
import { fundingSchedule, readFunding } from "@/lib/funding";
import { addDays } from "@/lib/dates";

const projectSelect = ({ company = false, type = false, status = false } = {}) => `
  *,
  company:companies${inner(company)}(id, name, state, sales_rep_id, group:agencies(id, name), sales_rep:users!companies_sales_rep_id_fkey(first_name, last_name)),
  type:project_types${inner(type)}(id, code, description),
  status:project_statuses${inner(status)}(id, name),
  assignments:project_assignments(ae:users!project_assignments_ae_user_id_fkey(id, first_name, last_name, email, role)),
  leads!leads_project_id_fkey(count)
`;

const PROJECT_SELECT = projectSelect();

function toProjectView(p) {
  const company = one(p.company);
  // Who is on it; its managers, the account managers (and administrators) among them (Nov 2026).
  const team = (p.assignments ?? []).map((a) => one(a.ae)).filter(Boolean);
  const managers = team.filter((u) => u.role === "admin" || u.role === "manager");
  return {
    id: p.id,
    name: p.name,
    client: company?.name ?? p.client_name ?? "—",
    clientId: company?.id ?? null,
    // The carrier group its client belongs to, if any.
    group: one(company?.group)?.name ?? null,
    groupId: one(company?.group)?.id ?? null,
    // The state it's in (Sean, Nov 2026: "show all of the projects in WI"): its own, else its client's.
    state: (String(p.state ?? "").trim() || String(company?.state ?? "").trim()).toUpperCase() || null,
    // Its client's Sales Rep (Sean, Oct 2026): the client's, for every project of it.
    salesRep: one(company?.sales_rep) ? shortName(one(company.sales_rep)) : null,
    salesRepId: company?.sales_rep_id ?? null,
    type: one(p.type)?.code ?? "—",
    leads: p.leads?.[0]?.count ?? 0,
    status: one(p.status)?.name ?? "—",
    // Its managers (Sean, Nov 2026: often two or three), else whoever is on it (an agent alone), else "Unassigned".
    manager: managers.length ? managers.map(shortName).join(", ") : shortName(team[0]),
    managers: managers.map((u) => ({ id: u.id, name: shortName(u) })),
    color: colorFor(p.name),
    description: p.description,
    // With the year (Sean, Dec 2026: a project can run for years, "Jul 01 — Dec 01" didn't say which).
    startDate: mediumDate(p.start_date),
    endDate: mediumDate(p.end_date),
    amount: p.amount_paid,
    raw: p,
  };
}

export async function getProjects() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("projects").select(PROJECT_SELECT).order("id");
  if (error) throw error;
  return (data ?? []).map(toProjectView);
}

/**
 * One page of projects, searched and filtered in the database. A search
 * word matches the project's name or its client's: the client is a linked
 * company (client_name is only the old free-text field, empty on projects
 * saved through the app).
 */
export async function listProjects(params) {
  const supabase = await createClient();
  const words = searchWords(params.q);
  const clientIds = await Promise.all(
    words.map(async (w) => {
      const { data } = await supabase.from("companies").select("id").ilike("name", `%${w}%`).limit(500);
      return (data ?? []).map((c) => c.id);
    })
  );
  const alsoOr = (_word, i) => (clientIds[i]?.length ? [`company_id.in.(${clientIds[i].join(",")})`] : []);
  const { rows, total } = await runPaged(
    (p) =>
      paged(
        supabase
          .from("projects")
          .select(
            projectSelect({ company: Boolean(p.filters?.client || p.filters?.group || p.filters?.rep), type: Boolean(p.filters?.type), status: Boolean(p.filters?.status) }),
            { count: "exact" }
          )
          // A to Z by client, then by project (Sean, Nov 2026); projects with no client last.
          .order("company(name)", { ascending: true, nullsFirst: false })
          .order("name")
          .order("id"),
        p,
        { search: ["name", "client_name"], alsoOr, columns: { status: "status.name", type: "type.code", client: "company.name", group: "company.agency_group_id",
          // Its client's Sales Rep (Sean, Oct 2026).
          rep: "company.sales_rep_id" } }
      ),
    params
  );
  return { rows: rows.map(toProjectView), total };
}

/**
 * Every project of the clients picked (Client, Agency group, Sales Rep), A to Z by client then name: the
 * Projects page filters these by status, type and words where they are shown (Nov 2026: changing Status
 * reloaded the whole page; now only the list changes). Read as the signed-in person.
 */
export async function listAllProjects(filters = {}) {
  const supabase = await createClient();
  const scoped = Boolean(filters.client || filters.group || filters.rep);
  const rows = await readAll((from, to) => {
    let q = supabase.from("projects").select(projectSelect({ company: scoped }));
    if (filters.client) q = q.eq("company.name", filters.client);
    if (filters.group) q = q.eq("company.agency_group_id", filters.group);
    if (filters.rep) q = q.eq("company.sales_rep_id", filters.rep);
    return q.order("company(name)", { ascending: true, nullsFirst: false }).order("name").order("id").range(from, to);
  });
  return rows.map(toProjectView);
}

/**
 * Whole-table figures for the projects page: each project's type, status
 * and value, and its leads counted as leads (projects_lead_stats(); Sean,
 * Oct 2026): an appointment project's own, a DB dev project's those it
 * developed and sent on, and what each still has to call (names on a DB dev
 * project, leads on an appointment project). `total`: every lead once.
 */
export async function getProjectStats(companies = null) {
  const supabase = await createClient();
  // `companies`: only these clients' projects (Oct 2026: the Sales Rep, client or Agency Group picked on the list).
  let list = supabase.from("projects").select("id, name, amount_paid, bill_lead_rate, bill_appointment_rate, type:project_types(code), status:project_statuses(name)");
  if (companies) list = list.in("company_id", companies.length ? companies : [0]);
  const [{ data, error }, stats, funding] = await Promise.all([
    list,
    supabase.rpc("projects_lead_stats", companies ? { p_companies: companies } : {}),
    // Program Funding, for those who see it (administrators, a client's Sales Rep): what each program is worth.
    supabase.from("project_funding").select("project_id, plan, leads, appts, appts_included, setup_fee, list_fee, payments, first_leads"),
  ]);
  if (error) throw error;
  if (stats.error) throw stats.error;
  const plans = new Map((funding.data ?? []).map((f) => [f.project_id, f]));
  // A project's contract value (Sean, Dec 2026: "All this client paid was $1599 for 15 appts ($1200) and $399 setup… I
  // removed it from the lead project… but it's still showing"): its Program Funding's total where it has a plan (the
  // fees, and what it bought paid in advance or in installments), else the Contract value typed on its form.
  const valueOf = (p) => {
    const f = plans.get(p.id);
    if (!f) return Number(p.amount_paid ?? 0);
    return fundingSchedule(readFunding({
      plan: f.plan, leads: f.leads, appts: f.appts, apptsIncluded: f.appts_included, setupFee: f.setup_fee, listFee: f.list_fee,
      payments: f.payments, firstLeads: f.first_leads,
    }), { lead: p.bill_lead_rate, appt: p.bill_appointment_rate }).total;
  };
  const byId = new Map((stats.data ?? []).filter((r) => r.project_id != null).map((r) => [r.project_id, r]));
  const all = (stats.data ?? []).find((r) => r.project_id == null);
  const projects = (data ?? []).map((p) => {
    const type = one(p.type)?.code ?? "—";
    const s = byId.get(p.id);
    return {
      id: p.id,
      name: p.name ?? "—",
      type,
      status: one(p.status)?.name ?? "—",
      leads: Number(s?.leads ?? 0),
      toCall: Number((type === "DBDV" ? s?.names_left : s?.leads_active) ?? 0),
      amount: valueOf(p),
    };
  });
  return { projects, total: { leads: Number(all?.leads ?? 0), active: Number(all?.leads_active ?? 0), namesLeft: Number(all?.names_left ?? 0) } };
}

/**
 * The appointments set (not found invalid) from `from` to `to` (the business's days; null for all of them), by the kind
 * of project each was set on, for the projects given ([{ id, type }]): { appt, dbdev }. As the signed-in person sees them.
 */
export async function getAppointmentsSet(projects, { from = null, to = null, timeZone }) {
  const supabase = await createClient();
  const typeOf = new Map(projects.map((p) => [p.id, p.type]));
  const out = { appt: 0, dbdev: 0 };
  if (!typeOf.size) return out;
  const rows = await readAll((a, b) => {
    let q = supabase.from("appointments").select("id, project_id, set_project_id, appt_create_date").is("invalid_at", null).order("id").range(a, b);
    // A day wider each way, then kept to the business's own days below.
    if (from) q = q.gte("appt_create_date", `${addDays(from, -1)}T00:00:00Z`);
    if (to) q = q.lt("appt_create_date", `${addDays(to, 2)}T00:00:00Z`);
    return q;
  }, { max: 200000 });
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  for (const r of rows) {
    const type = typeOf.get(r.set_project_id ?? r.project_id);
    if (!type) continue;
    if (from || to) {
      const d = r.appt_create_date ? day.format(new Date(r.appt_create_date)) : null;
      if (!d || (from && d < from) || (to && d > to)) continue;
    }
    if (type === "DBDV") out.dbdev += 1;
    else out.appt += 1;
  }
  return out;
}

export async function getProject(id) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("projects").select(PROJECT_SELECT).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? toProjectView(data) : null;
}

/**
 * The clients the Projects list is narrowed to by its client filters (a
 * Sales Rep's, a client by name, an Agency Group's), for its tiles to count
 * them too; null when none of those is picked.
 */
export async function getFilteredClients({ rep, client, group } = {}) {
  if (!rep && !client && !group) return null;
  const supabase = await createClient();
  let q = supabase.from("companies").select("id");
  if (rep) q = q.eq("sales_rep_id", rep);
  if (group) q = q.eq("agency_group_id", group);
  if (client) q = q.eq("name", client);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((c) => c.id);
}

/** One project's true totals (project_overview()): every lead, appointment and call on it, not a page of them. */
export async function getProjectOverview(id) {
  const supabase = await createClient();
  const { data: o, error } = await supabase.rpc("project_overview", { p_project_id: Number(id) });
  if (error) throw error;
  const n = (key) => Number(o?.[key] ?? 0);
  return {
    leads: n("leads"),
    viableLeft: n("viable_left"),
    unassigned: n("unassigned"),
    pending: n("pending"),
    offList: n("off_list"),
    appointments: n("appointments"),
    apptsMonth: n("appts_month"),
    qaPending: n("qa_pending"),
    callsToday: n("calls_today"),
    callsMonth: n("calls_month"),
    lastWorked: o?.last_worked ? timeAgo(o.last_worked) : "Never",
    // Calls a day for the last two weeks, oldest first.
    calls14d: (o?.calls_14d ?? []).map(Number),
  };
}

/** Who works a project, with what each has left and has done (project_reps()). */
export async function getProjectTeam(id) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("project_reps", { p_project_id: Number(id) });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.user_id,
    name: fullName(r),
    short: shortName(r),
    role: r.role,
    active: r.status === "active",
    namesLeft: Number(r.names_left),
    leadsHeld: Number(r.leads_held),
    callsToday: Number(r.calls_today),
    callsMonth: Number(r.calls_month),
    apptsMonth: Number(r.appts_month),
    lastWorked: r.last_worked ? timeAgo(r.last_worked) : "Never",
  }));
}

/** Every project's pay rates, for an administrator setting them. */
export async function getProjectRates() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select("id, name, lead_rate, appointment_rate, confirmation_rate, special_goal, special_rate, type:project_types(code), company:companies(name)")
    .order("name");
  if (error) throw error;
  return (data ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    client: one(p.company)?.name ?? "—",
    type: one(p.type)?.code ?? "—",
    lead: Number(p.lead_rate ?? 0),
    appointment: Number(p.appointment_rate ?? 0),
    confirmation: Number(p.confirmation_rate ?? 0),
    specialGoal: p.special_goal ?? null,
    specialRate: Number(p.special_rate ?? 0),
  }));
}

/**
 * What a project's office is filled in from: each client's own details
 * (contact, phone, address, time zone), and the time zones to choose from.
 */
export async function getOfficeOptions() {
  const supabase = await createClient();
  const [clients, zones] = await Promise.all([
    supabase.from("companies").select("id, contact_name, contact_title, phone, address, city, state, zip, timezone_id"),
    supabase.from("timezones").select("id, name").order("id"),
  ]);
  if (clients.error) throw clients.error;
  if (zones.error) throw zones.error;
  return { clientOffices: Object.fromEntries((clients.data ?? []).map((c) => [c.id, c])), timezones: zones.data ?? [] };
}

/** This month's leads and appointments developed on each project asked for: { [id]: { leads, appointments } }. */
export async function getProjectMonthCounts(projectIds) {
  if (!projectIds?.length) return {};
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("project_month_counts", { p_project_ids: projectIds.map(Number) });
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((r) => [r.project_id, { leads: Number(r.leads) || 0, appointments: Number(r.appointments) || 0 }]));
}

/** A project's place in its renewals (Oct 2026): the project it carries on from, and those carrying on from it. */
export async function getRenewalLinks(id, fromId = null) {
  const supabase = await createClient();
  const [{ data: from }, { data: to }] = await Promise.all([
    fromId ? supabase.from("projects").select("id, name").eq("id", fromId).is("deleted_at", null).maybeSingle() : { data: null },
    supabase.from("projects").select("id, name").eq("renewed_from_id", id).is("deleted_at", null).order("id"),
  ]);
  return { from: from ?? null, to: to ?? [] };
}

/** A project's projected appointment rate for the Pipeline by Month (Sean, Nov 2026): its %, or null for the 20% default. */
export async function getProjectedConversion(projectId) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("projects").select("projected_conversion").eq("id", projectId).maybeSingle();
  if (error) throw error;
  return data?.projected_conversion ?? null;
}

/**
 * For the delete box (Sean, Nov 2026): how many names each of these DB dev projects sent on to its appointment
 * project, and that project's name: { [id]: { sent, to } }. Only projects that sent any.
 */
export async function getSentNames(projects) {
  const dbdev = projects.filter((p) => p.raw?.appt_project_id && (one(p.raw?.type)?.code ?? p.type) === "DBDV");
  if (!dbdev.length) return {};
  const supabase = await createClient();
  const [{ data: counts, error }, { data: targets }] = await Promise.all([
    supabase.rpc("project_sent_counts", { p_ids: dbdev.map((p) => p.id) }),
    supabase.from("projects").select("id, name").in("id", [...new Set(dbdev.map((p) => p.raw.appt_project_id))]),
  ]);
  if (error) throw error;
  const nameOf = new Map((targets ?? []).map((t) => [t.id, t.name]));
  const out = {};
  for (const c of counts ?? []) {
    const p = dbdev.find((x) => x.id === c.project_id);
    if (p && Number(c.sent) > 0) out[p.id] = { sent: Number(c.sent), to: nameOf.get(p.raw.appt_project_id) ?? "its appointment project" };
  }
  return out;
}

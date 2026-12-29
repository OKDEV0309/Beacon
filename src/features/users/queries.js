/** People: user accounts, account managers, reps and their workload. */

import "server-only";
import { addDays } from "@/lib/dates";
import { colorFor, fullName, initialsOf, shortName, timeAgo } from "@/lib/format";
import { one, paged, runPaged } from "@/lib/server/query-helpers";
import { getCurrentUser } from "@/lib/server/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const ROLE_LABEL = { admin: "Administrator", manager: "Manager", agent: "Agent", client: "Client" };

const USER_STATUS_LABEL = { active: "Active", invited: "Invited", disabled: "Disabled" };

/** Facet options for the users table, in the order the roles and statuses are usually listed. */
export const USER_ROLE_OPTIONS = Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label }));

export const USER_STATUS_OPTIONS = Object.entries(USER_STATUS_LABEL).map(([value, label]) => ({ value, label }));

/**
 * One of a client's agents (Nov 2026): a Client login kept to some projects and marked an agent (client_agent;
 * the user form's Agent). Listed, filtered and counted as an Agent, not a Client (Sean, Dec 2026: "they come up
 * under 'Client'").
 */
export const isClientAgent = (u) => u?.role === "client" && u?.project_scope === "only" && u?.client_agent !== false;

/** The role a person is shown and filtered under: a client's agent as an agent. */
export const roleOf = (u) => (isClientAgent(u) ? "agent" : u?.role);

function toUserView(u) {
  const name = fullName(u);
  return {
    id: u.id,
    name,
    email: u.email,
    initials: initialsOf(name),
    color: colorFor(name),
    role: ROLE_LABEL[roleOf(u)] ?? u.role,
    roleTone: roleOf(u),
    mfa: Boolean(u.mfa),
    last: u.last_login ? timeAgo(u.last_login) : "Never",
    status: USER_STATUS_LABEL[u.status] ?? "Disabled",
    company: one(u.company),
    raw: u,
  };
}

/**
 * One page of users, searched and filtered in the database, with each
 * account's two-factor status attached. Two-factor lives in the auth schema,
 * so the accounts that have it are read first and the `mfa` facet becomes an
 * id filter on the query itself: paging and totals count only matches.
 */
export async function listUsers(params) {
  const supabase = await createClient();
  const { mfa: mfaFilter, role, ...filters } = params.filters ?? {};
  // Without it the filter and every row's status would be wrong, not just missing.
  const { data: mfa, error: mfaError } = await supabase.rpc("mfa_status");
  if (mfaError) throw mfaError;
  const enabled = new Set((mfa ?? []).filter((m) => m.enabled).map((m) => m.user_id));
  const ids = [...enabled];

  const list = (cols) => runPaged((p) => {
    // A to Z by name, whatever role is shown (Sean, Nov 2026: the clients' people will run into the hundreds).
    let query = supabase.from("users").select(cols, { count: "exact" })
      .order("first_name").order("last_name").order("email").order("id");
    if (mfaFilter === "true") query = query.in("id", ids);
    else if (mfaFilter === "false" && ids.length) query = query.not("id", "in", `(${ids.join(",")})`);
    // Agent: the staff role and a client's agents (a Client login, isClientAgent); Client: the rest of the clients.
    if (role === "agent") query = query.or("role.eq.agent,and(role.eq.client,project_scope.eq.only,client_agent.is.true)");
    else if (role === "client") query = query.eq("role", "client").or("project_scope.neq.only,client_agent.is.false");
    else if (role) query = query.eq("role", role);
    return paged(query, p, {
      search: ["first_name", "last_name", "email"],
      columns: { status: "status" },
    });
  }, { ...params, filters });
  const BASE = "*, company:companies!users_company_id_fkey(id, name)";
  // With each client login's projects (Nov 2026); before that migration (20270226) has run, without them,
  // so Users still opens (Sean, Nov 2026: the page failed on live until it had).
  const { rows, total } = await list(`${BASE}, picks:client_user_projects(project_id)`).catch((err) => {
    if (!/client_user_projects|relationship|schema cache/i.test(String(err?.message ?? ""))) throw err;
    console.error("[users] without client logins' projects:", err.message);
    return list(BASE);
  });

  return { rows: rows.map((u) => toUserView({ ...u, mfa: enabled.has(u.id) })), total };
}

/** Whole-table figures for the users page tiles, including two-factor uptake. */
export async function getUserStats() {
  const supabase = await createClient();
  const [{ data, error }, { data: mfa }] = await Promise.all([
    supabase.from("users").select("id, role, status, project_scope, client_agent"),
    supabase.rpc("mfa_status"),
  ]);
  if (error) throw error;
  const enabled = new Set((mfa ?? []).filter((m) => m.enabled).map((m) => m.user_id));
  return (data ?? []).map((u) => ({ ...u, kind: roleOf(u), mfa: enabled.has(u.id) }));
}

/** Account managers with their workload. */
/**
 * The Account Managers page over days chosen (Sean, Oct 2026; { from, to },
 * `today` the business's): per manager, the leads they developed and the
 * appointments they set (as the production report counts them, as the
 * dashboard does), the leads at appointment setting they called (each once),
 * and the appointments they set and leads they developed that were marked
 * invalid; and the team's, a day at a time up to today, for the tiles' lines,
 * and each manager's (`seriesByUser`, Nov 2026: their card's trend).
 */
export async function getManagerPeriod({ from, to, today }) {
  const supabase = await createClient();
  const [report, stats] = await Promise.all([
    supabase.rpc("production_report", { p_from: from, p_to: to, p_project_id: null, p_user_id: null }),
    supabase.rpc("manager_period_stats", { p_from: from, p_to: to }),
  ]);
  if (report.error) throw report.error;
  if (stats.error) throw stats.error;
  const byUser = new Map();
  const person = (id) => {
    if (!byUser.has(id)) byUser.set(id, { developed: 0, appts: 0, called: 0, invalidAppts: 0, invalidLeads: 0 });
    return byUser.get(id);
  };
  const days = [];
  for (let d = from; d <= (to < today ? to : today); d = addDays(d, 1)) days.push(d);
  const at = new Map(days.map((d, i) => [d, i]));
  const line = () => days.map(() => 0);
  const series = { developed: line(), appts: line(), called: line(), invalidAppts: line(), invalidLeads: line() };
  const seriesByUser = {};
  const add = (key, day, n, uid) => {
    const i = at.get(day);
    if (i === undefined) return;
    series[key][i] += n;
    if (uid == null) return;
    seriesByUser[uid] ??= { developed: line(), appts: line(), called: line(), invalidAppts: line(), invalidLeads: line() };
    seriesByUser[uid][key][i] += n;
  };
  for (const r of report.data ?? []) {
    const p = person(r.user_id);
    p.developed += Number(r.leads) || 0;
    p.appts += Number(r.appointments) || 0;
    add("developed", r.day, Number(r.leads) || 0, r.user_id);
    add("appts", r.day, Number(r.appointments) || 0, r.user_id);
  }
  for (const r of stats.data ?? []) {
    if (r.day == null) {
      // All the days together: a lead called on several of them, once.
      const p = person(r.user_id);
      p.called = Number(r.leads_called) || 0;
      p.invalidAppts = Number(r.appts_invalid) || 0;
      p.invalidLeads = Number(r.leads_invalid) || 0;
    } else {
      add("called", r.day, Number(r.leads_called) || 0, r.user_id);
      add("invalidAppts", r.day, Number(r.appts_invalid) || 0, r.user_id);
      add("invalidLeads", r.day, Number(r.leads_invalid) || 0, r.user_id);
    }
  }
  return { byUser, series, seriesByUser, days };
}

export async function getAccountManagers() {
  const supabase = await createClient();
  // Workload comes pre-counted from the user_workload view.
  const [{ data, error }, { data: workload }] = await Promise.all([
    supabase
      .from("users")
      .select("*, assignments:project_assignments!project_assignments_ae_user_id_fkey(project:projects(id, name, company_id, state))")
      .eq("role", "manager")
      .order("id"),
    supabase.from("user_workload").select("*"),
  ]);
  if (error) throw error;

  // What each holds (Sean, Oct 2026): leads, and apart from them the DB dev names still to call.
  const leadCount = {};
  const apptCount = {};
  const namesLeft = {};
  for (const w of workload ?? []) {
    leadCount[w.user_id] = Number(w.leads_held) || 0;
    apptCount[w.user_id] = Number(w.appt_count) || 0;
    namesLeft[w.user_id] = Number(w.names_left) || 0;
  }

  return (data ?? []).map((m) => {
    const name = shortName(m);
    const projects = (m.assignments ?? []).map((a) => one(a.project)).filter(Boolean);
    return {
      id: m.id,
      active: m.status === "active",
      name,
      initials: initialsOf(fullName(m)),
      color: colorFor(name),
      region: m.state || m.city || "—",
      clients: new Set(projects.map((p) => p.company_id).filter(Boolean)).size,
      appts: apptCount[m.id] || 0,
      leads: leadCount[m.id] || 0,
      names: namesLeft[m.id] || 0,
    };
  });
}

/**
 * Each manager's active projects they haven't called on in more than `days` days, or ever (Sean, Nov 2026), by
 * manager id: [{ id, name, client, lastWorked }], the longest left first. Administrators only (the page is theirs).
 */
export async function getStaleProjects(days = 7) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("manager_stale_projects", { p_days: days });
  // Before its migration (20270309) has run: none, so the page still opens.
  if (error) {
    console.error("[account-managers] projects not worked:", error.message);
    return {};
  }
  const byUser = {};
  for (const r of data ?? []) (byUser[r.user_id] ??= []).push({ id: r.project_id, name: r.project, client: r.client, lastWorked: r.last_worked });
  return byUser;
}

/** The top five reps by appointments, shaped for the dashboard and report bars. */
export function shapeReps(list) {
  const colors = ["bg-primary", "bg-violet-500", "bg-emerald-500", "bg-sky-500", "bg-amber-500"];
  const rows = (list ?? [])
    .map((r) => ({ name: shortName(r), appts: Number(r.appts) || 0 }))
    .filter((r) => r.appts > 0)
    .slice(0, 5);
  const max = rows[0]?.appts || 1;
  return rows.map((r, i) => ({ ...r, pct: Math.round((r.appts / max) * 100), color: colors[i % colors.length] }));
}

/** Active staff who can be put on a project, by name. */
export async function getAssignableStaff() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("users")
    .select("id, first_name, last_name, email, role")
    .in("role", ["admin", "manager", "agent"])
    .eq("status", "active")
    .order("first_name")
    .order("last_name");
  if (error) throw error;
  return (data ?? []).map((u) => ({ id: u.id, name: fullName(u), role: ROLE_LABEL[u.role] ?? u.role }));
}

/** Appointments booked per rep — the rep_workload() SQL function, busiest first. */
export async function getReps() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("rep_workload");
  if (error) throw error;
  return shapeReps(data);
}

/** The signed-in user's own leads and appointments, for their reports page. */
export async function getMyWorkload() {
  const me = await getCurrentUser();
  if (!me) return { leads: 0, appts: 0 };
  const supabase = await createClient();
  const { data } = await supabase.from("user_workload").select("*").eq("user_id", me.id).maybeSingle();
  return { leads: Number(data?.lead_count) || 0, appts: Number(data?.appt_count) || 0 };
}

/**
 * The active administrators and managers, who can hear about a client; `canRep` marks those offered as its Sales Rep
 * (Sean, Dec 2026: "only show sales reps or Admins and not all the managers"): every administrator, and the managers
 * ticked Sales Rep on Users & Access. Until migration 20270617 has run on a database, every manager is offered, as before.
 */
export async function getSalesReps() {
  const supabase = await createClient();
  const list = (cols) => supabase.from("users").select(cols)
    .in("role", ["admin", "manager"]).eq("status", "active").order("first_name").order("last_name");
  let { data, error } = await list("id, first_name, last_name, email, role, sales_rep");
  const flagged = !error;
  if (error) ({ data, error } = await list("id, first_name, last_name, email, role"));
  if (error) throw error;
  return (data ?? []).map((u) => ({
    id: u.id, name: fullName(u), role: ROLE_LABEL[u.role] ?? u.role,
    canRep: u.role === "admin" || !flagged || u.sales_rep === true,
  }));
}

/**
 * The names in a Sales Rep filter (Sean, Dec 2026: "the only names that come up on the drop-down are people
 * classified as sales reps or Admins"): the active administrators, and anyone who is a client's Sales Rep. Choosing
 * a client's Sales Rep still offers every administrator and manager (getSalesReps).
 */
export async function getRepFilterOptions() {
  const [supabase, me] = await Promise.all([createClient(), getCurrentUser()]);
  if (!me || me.role === "client") return [];
  // Every client's Sales Rep, whichever clients the one looking may see (only their ids are read).
  const reader = createAdminClient() ?? supabase;
  const [people, owners] = await Promise.all([
    supabase.from("users").select("id, first_name, last_name, email, role")
      .in("role", ["admin", "manager"]).eq("status", "active").order("first_name").order("last_name"),
    reader.from("companies").select("sales_rep_id").not("sales_rep_id", "is", null).is("deleted_at", null),
  ]);
  if (people.error) throw people.error;
  if (owners.error) throw owners.error;
  const reps = new Set((owners.data ?? []).map((c) => c.sales_rep_id));
  return (people.data ?? []).filter((u) => u.role === "admin" || reps.has(u.id))
    .map((u) => ({ id: u.id, name: fullName(u), role: ROLE_LABEL[u.role] ?? u.role }));
}

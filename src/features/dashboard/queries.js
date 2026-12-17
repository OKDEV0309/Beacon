/** Dashboard tiles and the Reports page. */

import "server-only";
import { campaignsOf } from "@/lib/campaigns";
import { shapeReps } from "@/features/users/queries";
import { addDays, isIsoDate, todayIn } from "@/lib/dates";
import { knownZone, zoneShort } from "@/lib/own-clock";
import { dayAxis, hourAxis } from "@/lib/tile-axis";
import { appointmentKind, cityState, shortDate, splitTime, timeRank } from "@/lib/format";
import { one, readAll } from "@/lib/server/query-helpers";
import { createClient } from "@/lib/supabase/server";
import { campaignCompanies, withCampaign } from "@/features/campaign-types/filter";
import { kindOf, resolveLayout } from "@/lib/dashboard-layout";

export async function getDashboardStats() {
  const supabase = await createClient();
  const { data: s, error } = await supabase.rpc("dashboard_stats");
  if (error) throw error;

  // Null when there is nothing to compare with: "+100%" from zero says nothing.
  const pct = (c, p) => (p === 0 ? null : Math.round(((c - p) / p) * 1000) / 10);

  // Eight-week buckets, oldest first, drive both the big chart and the tile sparklines.
  const weeks = (s?.weeks ?? []).map((w, i) => ({
    label: i === 7 ? "Now" : `W${i + 1}`,
    leads: w.leads,
    appts: w.appts,
    conversion: w.leads ? Math.round((w.appts / w.leads) * 100) : 0,
  }));

  return {
    totalLeads: s?.leads_total ?? 0,
    apptsThisWeek: s?.appts_7d ?? 0,
    apptToday: s?.appts_today ?? 0,
    activeClients: s?.active_clients ?? 0,
    conversion: s?.leads_total ? Math.round((s.appts_total / s.leads_total) * 1000) / 10 : 0,
    leadDelta: pct(s?.leads_30d ?? 0, s?.leads_30_60d ?? 0),
    leadsNew: s?.leads_30d ?? 0,
    apptDelta: (s?.appts_7d ?? 0) - (s?.appts_7_14d ?? 0),
    weeks,
    series: {
      leads: weeks.map((w) => w.leads),
      appts: weeks.map((w) => w.appts),
      conversion: weeks.map((w) => w.conversion),
      // Lead volume per campaign, rendered as bars.
      clients: s?.project_leads ?? [],
    },
    // Appointments per rep, so the dashboard needs no separate query.
    reps: shapeReps(s?.reps),
  };
}

/**
 * New leads per day over the last year, [{ day: "2026-09-29", leads }],
 * for the Lead Volume chart to group by the period picked. Null when the
 * database does not have lead_volume_daily() yet, so the chart falls back
 * to the eight weeks in getDashboardStats() instead of failing the page.
 */
export async function getLeadVolume() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("lead_volume_daily", { p_days: 366 });
  if (error) {
    console.warn("lead_volume_daily unavailable:", error.message);
    return null;
  }
  return Array.isArray(data) ? data : [];
}

export async function getReports({ from = null, to = null, project = null } = {}) {
  const supabase = await createClient();
  // Over a period and for one project (Sean, Dec 2026: YTD, 3 or 6 months, a range; a project of theirs).
  // Before its migration (20270518), the six months to date, every project.
  let { data: r, error } = from && to
    ? await supabase.rpc("report_stats", { p_from: from, p_to: to, p_project: project })
    : await supabase.rpc("report_stats");
  if (error?.code === "PGRST202") ({ data: r, error } = await supabase.rpc("report_stats"));
  if (error) throw error;

  const leads = r?.leads ?? 0;
  const appts = r?.appts ?? 0;

  return {
    // Leads developed (Sean, Dec 2026), and every name on the lists (before 20270508100000, the same).
    leads,
    names: r?.names ?? leads,
    appts,
    projects: r?.projects ?? 0,
    // Held of the appointments already past, none still ahead (Sean, Dec 2026).
    showRate: r?.past ? Math.round(((r?.held ?? 0) / r.past) * 100) : 0,
    conversion: leads ? Math.round((appts / leads) * 100) : 0,
    byStatus: r?.by_status ?? {},
    // The same by stage: { APPT: {name: n}, DBDV: {name: n} }.
    byResult: r?.by_result ?? {},
    // [[state, count], ...] — the top eight, busiest first.
    byState: r?.by_state ?? [],
    // [[2-digit SIC group, count], ...] — the top eight, most first (Top Business Classes).
    bySicGroup: r?.by_sic_group ?? [],
    apptByStatus: r?.appt_by_status ?? {},
    // Each month of the period, oldest first: { key: "2026-09", label: "Sep", leads, appts }; leads by the month developed.
    months: r?.months ?? [],
  };
}

/** The days from `from` to `to` (ISO), at most `max` of them. */
function daysOf(from, to, max = 62) {
  const out = [];
  for (let d = new Date(`${from}T00:00:00Z`); out.length < max; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10);
    if (iso > to) break;
    out.push(iso);
  }
  return out;
}

/** One person's day from daily_production(), as the dashboard shows it. */
const toProduction = (r) => ({
  userId: r.user_id,
  name: [r.first_name, r.last_name].filter(Boolean).join(" ") || "—",
  role: r.role,
  startedAt: r.started_at,
  calls: Number(r.calls ?? 0),
  leads: Number(r.leads ?? 0),
  appts: Number(r.appointments ?? 0),
  workedMinutes: Number(r.worked_minutes ?? 0),
  paidMinutes: Number(r.paid_minutes ?? 0),
  leadsGoal: r.leads_goal ?? null,
  apptsGoal: r.appts_goal ?? null,
});

/**
 * The account manager's own dashboard (the signed-in one; the database
 * counts nobody else's for them): the leads and appointments they developed
 * over each tile's period (as the production report counts them, with a
 * day-by-day series), the active projects they are on by kind and how that
 * changed in 30 days, their calls over the last week, and today's
 * production with their goals.
 * `ranges`: { leads, appts }, each { from, to } (lib/pay tileRange()).
 */
// A figure over a range from production_report() rows: its total, and a bar for each day of the
// range for the tile's chart, named along its foot (client, Nov 2026: the week's days, a month's or
// pay period's dates); days still to come empty. A single day (`hours`, production_hours() rows)
// by the hour instead.
function tallyOf(rows, key, range, today, hours = null) {
  const byDay = new Map();
  for (const r of rows ?? []) byDay.set(r.day, (byDay.get(r.day) ?? 0) + Number(r[key] ?? 0));
  const total = [...byDay.values()].reduce((a, b) => a + b, 0);
  if (hours && range.from === range.to) {
    const byHour = {};
    for (const h of hours) byHour[h.hour] = (byHour[h.hour] ?? 0) + Number(h[key] ?? 0);
    return { total, ...hourAxis(byHour) };
  }
  const days = daysOf(range.from, range.to);
  return { total, series: days.map((d) => (d > today ? 0 : byDay.get(d) ?? 0)), ...dayAxis(days) };
}

/**
 * The administrator's top tiles (Sean, Oct 2026): the leads and the
 * appointments the managers developed over each tile's range ({ from, to }),
 * as the production report counts them: not names or leads imported. Each
 * { total, series }.
 */
export async function getTeamTiles({ today, ranges, rep = null, campaign = null }) {
  const supabase = await createClient();
  // The two tiles over the same period (the pay period, to begin with) share one read.
  const reports = new Map();
  const report = (r) => {
    const key = `${r.from}|${r.to}`;
    // A real promise: a query builder awaited twice reads twice.
    if (!reports.has(key)) reports.set(key, Promise.resolve(supabase.rpc("production_report", { p_from: r.from, p_to: r.to, p_project_id: null, p_user_id: null })));
    return reports.get(key);
  };
  // A day by the hour (client, Nov 2026); a Sales Rep's clients' only when one is chosen; the campaign type's (phase 4).
  const hourly = (r) => (r.from === r.to ? withCampaign(supabase.rpc("production_hours", { p_day: r.from, ...(rep ? { p_rep: rep } : {}) }), campaign) : Promise.resolve({ data: null }));
  // Active Clients: a Sales Rep's, or a campaign type's (every Sales Rep's), counted apart.
  const filtered = Boolean(rep || (campaign && campaign.value !== "all"));
  const [leads, appts, leadHours, apptHours, clients, repStats, repRows, ofCampaign, byClient] = await Promise.all([report(ranges.leads), report(ranges.appts), hourly(ranges.leads), hourly(ranges.appts),
    rep ? supabase.from("companies").select("id").eq("sales_rep_id", rep) : Promise.resolve({ data: null }),
    filtered ? withCampaign(supabase.rpc("rep_client_stats", { p_rep: rep }), campaign) : Promise.resolve({ data: null }),
    // The Sales Reps to choose from: those who have clients.
    supabase.from("companies").select("sales_rep:users!companies_sales_rep_id_fkey(id, first_name, last_name)").not("sales_rep_id", "is", null).is("deleted_at", null),
    campaignCompanies(campaign?.value),
    // Active Clients, a bar a client (Sean, Dec 2026): each named, with the names on its projects.
    withCampaign(supabase.rpc("active_client_names", rep ? { p_rep: rep } : {}), campaign)]);
  // Before its migration (20270323): as it was, a bar a project.
  if (byClient.error && byClient.error.code !== "PGRST202") throw byClient.error;
  for (const r of [leads, appts, leadHours, apptHours, clients, repStats, repRows]) if (r.error) throw r.error;
  const reps = [...new Map((repRows.data ?? []).map((c) => one(c.sales_rep)).filter(Boolean)
    .map((u) => [u.id, { id: u.id, name: [u.first_name, u.last_name].filter(Boolean).join(" ") || `User ${u.id}` }])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  // A Sales Rep chosen (Sean, Nov 2026): what was developed on their clients' projects.
  const theirs = clients.data ? new Set(clients.data.map((c) => c.id)) : null;
  // …and the campaign type chosen (Insurance: a project without a client too).
  const inCampaign = (r) => !ofCampaign || (r.client_id == null ? campaign.value === "insurance" : ofCampaign.has(r.client_id));
  const keep = (rows) => (rows ?? []).filter((r) => (!theirs || theirs.has(r.client_id)) && inCampaign(r));
  return {
    leads: tallyOf(keep(leads.data), "leads", ranges.leads, today, leadHours.data),
    appts: tallyOf(keep(appts.data), "appointments", ranges.appts, today, apptHours.data),
    // Their clients, for Active Clients: how many are active, and each project's leads.
    clients: byClient.data
      ? { active: Number(byClient.data.active ?? 0), byClient: (byClient.data.clients ?? []).map((c) => ({ id: c.id, name: c.name, names: Number(c.names) })) }
      : repStats.data ? { active: Number(repStats.data.active_clients ?? 0), projectLeads: repStats.data.project_leads ?? [] } : null,
    reps,
  };
}

/**
 * Conversion by renewal month (Sean, Nov 2026: "how many appts did we set vs leads that have/had a Jan renewal
 * month … this year vs last year … all or by sales rep clients"): for the renewal `month` (1–12) of `year` and the
 * year before, the leads in the pipeline for it and those with an appointment set in its calling window
 * (renewal_conversion()). { month, year, now: { leads, appts, rate }, before: { … }, series (each month of `year`) }.
 */
export async function getRenewalConversion({ year, month, rep = null, campaign = null }) {
  const supabase = await createClient();
  const { data, error } = await withCampaign(supabase.rpc("renewal_conversion", { p_year: year, ...(rep ? { p_rep: rep } : {}) }), campaign);
  if (error) throw error;
  const rate = (r) => (r && Number(r.leads) ? Math.round((Number(r.appointments) / Number(r.leads)) * 1000) / 10 : null);
  const at = (y, m) => (data ?? []).find((r) => r.year === y && r.month === m);
  const of = (r) => ({ leads: Number(r?.leads ?? 0), appts: Number(r?.appointments ?? 0), rate: rate(r) });
  return {
    month, year,
    now: of(at(year, month)),
    before: of(at(year - 1, month)),
    series: Array.from({ length: 12 }, (_, i) => rate(at(year, i + 1)) ?? 0),
  };
}

export async function getManagerDashboard({ userId, today, ranges }) {
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const report = (r) => supabase.rpc("production_report", { p_from: r.from, p_to: r.to, p_project_id: null, p_user_id: userId });
  const week = { from: addDays(today, -6), to: today };
  const [leads, appts, calls, assigned, log, day] = await Promise.all([
    report(ranges.leads),
    report(ranges.appts),
    report(week),
    supabase.from("project_assignments").select("project:projects!inner(id, status:project_statuses(name), type:project_types(code))").eq("ae_user_id", userId),
    supabase.from("project_assignment_log").select("change").eq("user_id", userId).gte("at", since),
    supabase.rpc("daily_production", { p_day: today }),
  ]);
  for (const r of [leads, appts, calls, assigned, day]) if (r.error) throw r.error;

  const tally = (rows, key, range) => tallyOf(rows, key, range, today);

  // Active projects, once each, by kind: Lead (database development) or Appointment.
  const active = new Map();
  for (const a of assigned.data ?? []) {
    const p = a.project;
    if (p?.status?.name === "Active") active.set(p.id, p.type?.code);
  }
  const lead = [...active.values()].filter((c) => c === "DBDV").length;
  const appt = [...active.values()].filter((c) => c === "APPT").length;
  const net = (log.data ?? []).reduce((n, r) => n + r.change, 0);
  const before = active.size - net;

  const mine = (day.data ?? []).find((r) => r.user_id === userId);
  return {
    leads: tally(leads.data, "leads", ranges.leads),
    appts: tally(appts.data, "appointments", ranges.appts),
    // Names Processed's sparkline: the last seven days.
    calls: tally(calls.data, "calls", week),
    projects: { total: active.size, lead, appt, net, pct: before > 0 ? Math.round((net / before) * 100) : null },
    today: mine ? toProduction(mine) : null,
  };
}

/**
 * Production over a range ({ from, to }, the business's days), per person:
 * the totals, the goals set on its days added up, the days worked and when
 * each began, and the day-by-day. Everyone's for an administrator (account
 * managers always listed, and anyone else who worked); anyone else, their own.
 */
export async function getProduction({ from, to }) {
  const supabase = await createClient();
  const [{ data, error }, moved] = await Promise.all([
    supabase.rpc("production_days", { p_from: from, p_to: to }),
    // Their appointments set again on another day (Appointment-Rescheduled, Sean, Nov 2026): the trend to watch.
    supabase.rpc("rescheduled_appointments", { p_from: from, p_to: to }),
  ]);
  if (error) throw error;
  if (moved.error) console.error("[production] rescheduled not read", moved.error.message);
  const rescheduled = new Map((moved.data ?? []).map((r) => [r.user_id, Number(r.rescheduled ?? 0)]));
  const people = new Map();
  for (const r of data ?? []) {
    let p = people.get(r.user_id);
    if (!p) {
      const first = toProduction(r);
      p = { userId: first.userId, name: first.name, role: first.role, calls: 0, leads: 0, appts: 0, workedMinutes: 0,
        rescheduled: rescheduled.get(r.user_id) ?? 0, leadsGoal: null, apptsGoal: null, daysWorked: 0, starts: [], days: [] };
      people.set(r.user_id, p);
    }
    if (!r.day) continue;
    const d = { day: r.day, ...toProduction(r) };
    p.days.push(d);
    p.calls += d.calls;
    p.leads += d.leads;
    p.appts += d.appts;
    p.workedMinutes += d.workedMinutes;
    if (d.leadsGoal != null) p.leadsGoal = (p.leadsGoal ?? 0) + d.leadsGoal;
    if (d.apptsGoal != null) p.apptsGoal = (p.apptsGoal ?? 0) + d.apptsGoal;
    if (d.startedAt) p.starts.push(d.startedAt);
    if (d.startedAt || d.workedMinutes) p.daysWorked += 1;
  }
  return [...people.values()];
}

/**
 * Daily Team Production: every active account manager's leads and
 * appointments developed on `day`, most first. Counts only, for any staff.
 */
export async function getTeamProduction(day) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("team_production", { p_day: day });
  if (error) throw error;
  return (data ?? [])
    .map((r) => ({
      userId: r.user_id,
      name: [r.first_name, r.last_name].filter(Boolean).join(" ") || "—",
      leads: Number(r.leads ?? 0),
      appts: Number(r.appointments ?? 0),
    }))
    .sort((a, b) => b.leads + b.appts - (a.leads + a.appts) || a.name.localeCompare(b.name));
}

/** The business's day an instant fell on. */
const dayOf = (ts, timeZone) => todayIn(timeZone, new Date(ts));
/** "2:00 PM" on the business's clock (Intl puts a narrow space before PM: a plain one here). */
const clock = (ts, timeZone) =>
  new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(ts)).replace(/\s/g, " ");
/** Instants a little either side of the days from..to, wherever the business is; each row's own day is checked after. */
const around = ({ from, to }) => [`${addDays(from, -1)}T00:00:00Z`, `${addDays(to, 2)}T00:00:00Z`];

/**
 * Someone's own call-back reminders from `from` to `to`, for the Calendar page (Sean, Dec 2026: "reminders would be
 * great"), as their dashboard's calendar has them: each on the day and at the time it was set for, on the clock it
 * was set on. [{ id, date, minutes, time, title, detail, href, sent }].
 */
export async function getMyReminders({ userId, from, to, timeZone }) {
  if (!userId) return [];
  const supabase = await createClient();
  const [lo, hi] = around({ from, to });
  const { data, error } = await supabase.from("reminders")
    .select("id, remind_at, time_zone, note, sent_at, lead:leads(id, company_name, contact_name)")
    .eq("user_id", userId).gte("remind_at", lo).lt("remind_at", hi).order("remind_at").limit(1000);
  if (error) throw error;
  const out = [];
  for (const r of data ?? []) {
    const lead = one(r.lead);
    const zone = knownZone(r.time_zone, timeZone);
    const date = dayOf(r.remind_at, zone);
    if (date < from || date > to) continue;
    const time = clock(r.remind_at, zone);
    const other = zone !== timeZone && zoneShort(zone, new Date(r.remind_at)) !== zoneShort(timeZone, new Date(r.remind_at));
    out.push({
      id: r.id, date, minutes: timeRank(time), time: other ? `${time} ${zoneShort(zone, new Date(r.remind_at))}` : time,
      title: `Call back: ${lead?.company_name ?? "a lead"}`, detail: [r.note, lead?.contact_name].filter(Boolean).join(" · "),
      href: lead?.id ? `/leads/${lead.id}` : null, sent: Boolean(r.sent_at),
    });
  }
  return out;
}

/** What a call made of a name, as the manager calls it: Lead, Hot Lead, Appointment, Phone Appointment. */
function developedType(kind, result) {
  if (kind === "lead") return /hot/i.test(result ?? "") ? "Hot Lead" : "Lead";
  return /phone/i.test(result ?? "") ? "Phone Appointment" : "Appointment";
}

/**
 * The leads and appointments developed over a range, newest first, as the
 * production report counts them (what was paid for): the client and project,
 * the name, what it became, and when. `userId`: one manager's (their own
 * dashboard); null for every manager's (an administrator's). `kinds`: "lead",
 * "appointment" or both. Each also carries the manager, the name's call
 * result now, and its ultimate X-date.
 */
export async function getDeveloped({ userId = null, from, to, timeZone, kinds = ["lead", "appointment"], campaign = null }) {
  const supabase = await createClient();
  const [lo, hi] = around({ from, to });
  // A pay period across the team can pass the API's 1,000-row cap: read in pages.
  const data = await readAll((first, last) => {
    let q = supabase
      .from("pay_events")
      .select(`id, kind, created_at, amount,
        user:users!pay_events_user_id_fkey(id, first_name, last_name),
        project:projects(id, name, company:companies(id, name, sales_rep:users!companies_sales_rep_id_fkey(first_name, last_name))),
        lead:leads(id, company_name, contact_name, phone, city, state, result:call_results(id, name, viable), insurance:insurance_details(ultimate_xdate)),
        call:call_records(call_result, result:call_results(name))`)
      .in("kind", kinds)
      .eq("is_chargeback", false)
      .gte("created_at", lo)
      .lt("created_at", hi)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(first, last);
    if (userId) q = q.eq("user_id", userId);
    return q;
  }, { max: userId ? 1000 : 10000 });
  // The campaign type chosen (phase 4): its clients' only.
  const companies = await campaignCompanies(campaign?.value);
  return data
    .filter((e) => { if (!companies) return true; const c = one(one(e.project)?.company)?.id; return c == null ? campaign.value === "insurance" : companies.has(c); })
    .map((e) => {
      const project = one(e.project);
      const lead = one(e.lead);
      const call = one(e.call);
      const user = one(e.user);
      const result = one(lead?.result);
      return {
        id: e.id,
        day: dayOf(e.created_at, timeZone),
        at: e.created_at,
        time: clock(e.created_at, timeZone),
        type: developedType(e.kind, one(call?.result)?.name ?? call?.call_result),
        kind: e.kind,
        // What it paid the manager (USD), for the export kept as backup for their pay.
        amount: e.amount != null ? Number(e.amount) : null,
        client: one(project?.company)?.name ?? "—",
        // Its client's Sales Rep (Sean, Oct 2026), to filter the administrator's Recent Leads & Appointments by.
        salesRep: (() => { const r = one(one(project?.company)?.sales_rep); return r ? [r.first_name, r.last_name].filter(Boolean).join(" ") || "Not set" : "Not set"; })(),
        project: project?.name ?? "—",
        projectId: project?.id ?? null,
        leadId: lead?.id ?? null,
        company: lead?.company_name ?? "—",
        contact: lead?.contact_name ?? null,
        phone: lead?.phone ?? null,
        location: cityState(lead),
        manager: user ? [user.first_name, user.last_name].filter(Boolean).join(" ") || "—" : "—",
        result: result ? { id: result.id, name: result.name, viable: result.viable } : null,
        xdate: shortDate(one(lead?.insurance)?.ultimate_xdate),
      };
    })
    .filter((e) => e.day >= from && e.day <= to);
}

/**
 * The signed-in manager's own calendar from `from` to `to`: the
 * appointments they set (and whether each is confirmed yet), the call-back
 * reminders they set, and the notifications administrators sent them.
 * Returns { items, awaiting }: each item { key, kind, id, day, time, clock,
 * minutes, title, detail, badge, tone, href, movable; a reminder's name's
 * last call `result` }, and how many of the
 * appointments they set, still to come, wait for confirmation. `owner`:
 * false when an administrator is looking at someone else's.
 */
export async function getMySchedule({ userId, from, to, today, timeZone, owner = true, everyone = false, client = false, salesRep = false }) {
  // `client`: a client's own calendar (Sean, Oct 2026): every appointment of theirs Row Level Security
  // shows them, to open but not to move, without who set it.
  if (client) everyone = true;
  const supabase = await createClient();
  const [lo, hi] = around({ from, to });
  // `everyone`: an administrator's calendar, every manager's appointments with who set each (Sean, Oct 2026).
  // Theirs: the ones they follow up, set by them or handed over to them (Oct 2026: a manager who left).
  const uid = Number(userId);
  // `salesRep`: an administrator who is a client's Sales Rep (Sean, Nov 2026: "Mike's Today's Schedule should
  // only show his clients"): the appointments of their own clients' projects, and of clients with no Sales Rep
  // yet, as Payments Due shows them.
  let mine = null;
  if (everyone && !client && salesRep) {
    const { data: clients, error: cErr } = await supabase.from("companies").select("id")
      .or(`sales_rep_id.eq.${uid},sales_rep_id.is.null`).is("deleted_at", null).limit(5000);
    if (cErr) throw cErr;
    const ids = (clients ?? []).map((c) => c.id);
    const { data: projects, error: pErr } = ids.length
      ? await supabase.from("projects").select("id").in("company_id", ids).limit(10000)
      : { data: [], error: null };
    if (pErr) throw pErr;
    mine = (projects ?? []).map((p) => p.id);
  }
  // Their clients' only: by the lead's project (an appointment's own project is often not kept).
  const lead = mine ? "lead:leads!inner" : "lead:leads";
  const theirs = (q) => (mine ? q.in("lead.project_id", mine.length ? mine : [0])
    : everyone ? q : q.or(`follow_up_user_id.eq.${uid},and(follow_up_user_id.is.null,user_id.eq.${uid})`));
  // Marked Not Confirmed: called about, no longer one awaiting confirmation (Sean, Dec 2026).
  const notConfirmed = (await supabase.from("appointment_statuses").select("id").eq("name", "Not Confirmed").maybeSingle()).data?.id ?? null;
  const [appts, reminders, messages, awaiting] = await Promise.all([
    theirs(supabase
      .from("appointments")
      .select(`id, appt_date, appt_time, duration_min, confirmed_at, qa_status,
        status:appointment_statuses(name),
        setter:users!appointments_user_id_fkey(first_name, last_name),
        ${lead}(id, company_name, contact_name, project_id, result:call_results(name),
          project:projects!leads_project_id_fkey(name, company:companies(name)))`))
      .is("invalid_at", null)
      .gte("appt_date", from)
      .lte("appt_date", to)
      .limit(2000),
    supabase
      .from("reminders")
      // With the name's last call result: why the call back (a viable name, an X-date to follow up…).
      .select("id, remind_at, time_zone, note, sent_at, lead:leads(id, company_name, contact_name, result:call_results(name))")
      .eq("user_id", userId)
      .gte("remind_at", lo)
      .lt("remind_at", hi)
      .limit(1000),
    supabase
      .from("notifications")
      .select("id, title, body, link, created_at, read_at, sender_name, sender:users!notifications_sender_id_fkey(role)")
      .eq("user_id", userId)
      // What they wrote: messages and bulletin posts, not the alerts their actions set off (leads assigned…).
      .in("kind", ["message", "bulletin"])
      .not("sender_id", "is", null)
      .gte("created_at", lo)
      .lt("created_at", hi)
      .order("created_at", { ascending: false })
      .limit(500),
    // Every one still to come that has not been confirmed, whatever month is on show.
    theirs(supabase
      .from("appointments")
      .select(mine ? "id, lead:leads!inner(project_id)" : "id", { count: "exact", head: true }))
      .is("invalid_at", null)
      .is("confirmed_at", null)
      .or(notConfirmed ? `status_id.is.null,status_id.neq.${notConfirmed}` : "id.gt.0")
      .gte("appt_date", today),
  ]);
  for (const r of [appts, reminders, messages, awaiting]) if (r.error) throw r.error;

  const items = [];
  for (const a of appts.data ?? []) {
    const lead = one(a.lead);
    const { time, ampm } = splitTime(a.appt_time);
    const status = one(a.status)?.name ?? null;
    const waiting = !a.confirmed_at && a.appt_date >= today;
    items.push({
      key: `a${a.id}`, kind: "appointment", id: a.id, day: a.appt_date,
      time: [time, ampm].filter(Boolean).join(" "), clock: a.appt_time, minutes: timeRank(a.appt_time),
      title: lead?.company_name ?? "Appointment",
      detail: [appointmentKind(one(lead?.result)?.name, Boolean(a.confirmed_at)), lead?.contact_name, one(one(lead?.project)?.company)?.name,
        everyone && !client && one(a.setter) ? `Set by ${[one(a.setter).first_name, one(a.setter).last_name].filter(Boolean).join(" ")}` : null].filter(Boolean).join(" · "),
      // Confirmed, or still waiting for the confirmation call; QA first if it has not passed.
      badge: a.confirmed_at ? "Confirmed" : a.qa_status === "pending" ? "Pending QA" : waiting ? "Awaiting confirmation" : status,
      tone: a.confirmed_at ? "ok" : waiting ? "warn" : "muted",
      waiting,
      href: lead?.id ? `/leads/${lead.id}` : `/calendar?a=${a.id}`,
      movable: !client && a.appt_date >= today,
    });
  }
  for (const r of reminders.data ?? []) {
    const lead = one(r.lead);
    // On the clock it was set on (Nov 2026), its zone named when not the business's.
    const zone = knownZone(r.time_zone, timeZone);
    const day = dayOf(r.remind_at, zone);
    if (day < from || day > to) continue;
    const time = clock(r.remind_at, zone);
    const other = zone !== timeZone && zoneShort(zone, new Date(r.remind_at)) !== zoneShort(timeZone, new Date(r.remind_at));
    items.push({
      key: `r${r.id}`, kind: "reminder", id: r.id, day, time: other ? `${time} ${zoneShort(zone, new Date(r.remind_at))}` : time, clock: time, minutes: timeRank(time),
      title: `Call back: ${lead?.company_name ?? "a lead"}`,
      detail: [r.note, lead?.contact_name].filter(Boolean).join(" · ") || "Call-back reminder",
      badge: r.sent_at ? "Reminded" : null, tone: "muted",
      result: one(lead?.result)?.name ?? null,
      href: lead?.id ? `/leads/${lead.id}` : null,
      leadId: lead?.id ?? null,
      // Only its owner moves a reminder (an administrator looking on does not).
      movable: !r.sent_at && owner,
    });
  }
  for (const n of messages.data ?? []) {
    if (one(n.sender)?.role !== "admin") continue;
    const day = dayOf(n.created_at, timeZone);
    if (day < from || day > to) continue;
    const time = clock(n.created_at, timeZone);
    items.push({
      key: `n${n.id}`, kind: "message", id: n.id, day, time, clock: time, minutes: timeRank(time),
      title: n.title,
      detail: [n.sender_name ? `From ${n.sender_name}` : "From an administrator", n.body].filter(Boolean).join(" · "),
      badge: n.read_at ? null : "New", tone: "info",
      // The message itself, which may carry a link (Sean, Oct 2026: its link, a page some people can't open, kept it from them).
      href: `/notifications/${n.id}`,
      movable: false,
    });
  }
  items.sort((a, b) => a.day.localeCompare(b.day) || a.minutes - b.minutes || a.key.localeCompare(b.key));
  return { items, awaiting: awaiting.count ?? 0 };
}

/** An active account manager, for an administrator opening their dashboard; null for anyone else. */
export async function getManagerUser(id) {
  const supabase = await createClient();
  const { data } = await supabase.from("users").select("id, first_name, last_name, role, status").eq("id", id).maybeSingle();
  return data?.role === "manager" && data.status === "active" ? data : null;
}

/**
 * The administrator's production chart: per day (and per hour for one
 * day) the leads and appointments developed and the minutes worked on lead
 * and on appointment projects; everyone's, one person's or one project's.
 */
export async function getProductionChart({ from, to, user = null, project = null, campaign = null }) {
  const supabase = await createClient();
  const { data, error } = await withCampaign(supabase.rpc("production_chart", { p_from: from, p_to: to, p_user: user, p_project: project }), campaign);
  if (error) throw error;
  return { days: data?.days ?? [], hours: data?.hours ?? [] };
}

/** The monthly production goals for the months from `from` to `to`, by month ("2026-10-01"). */
export async function getProductionGoals(from, to) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("production_goals").select("*")
    .gte("month", `${from.slice(0, 8)}01`).lte("month", `${to.slice(0, 8)}01`);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((g) => [g.month, {
    leads: g.leads_goal, appts: g.appts_goal,
    leadsPerHour: g.leads_per_hour != null ? Number(g.leads_per_hour) : null,
    apptsPerHour: g.appts_per_hour != null ? Number(g.appts_per_hour) : null,
  }]));
}

/** Who and which projects the production chart can be narrowed to: account managers and agents, and every project. */
export async function getProductionChartOptions() {
  const supabase = await createClient();
  const [people, projects] = await Promise.all([
    supabase.from("users").select("id, first_name, last_name, email, role").in("role", ["manager", "agent"]).eq("status", "active").order("first_name"),
    supabase.from("projects").select("id, name").order("name"),
  ]);
  if (people.error) throw people.error;
  if (projects.error) throw projects.error;
  return {
    people: (people.data ?? []).map((u) => ({ value: u.id, label: [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email })),
    projects: (projects.data ?? []).map((p) => ({ value: p.id, label: p.name })),
  };
}

/**
 * The client's dashboard, tiles 1 to 3 (Sean, Oct 2026): every name on their projects (whatever its
 * call result) since `from` (null: all time), how many on each project, the appointments set and
 * their outcomes as the client records them. `companyId`: one client's (an administrator on that
 * client's page); else all the person sees.
 */
export async function getClientDashboard({ from = null, companyId = null } = {}) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("client_dashboard", { p_from: from, p_company_id: companyId });
  if (error) throw error;
  const leads = Number(data?.leads ?? 0);
  const appts = Number(data?.appts ?? 0);
  return {
    leads,
    appts,
    // Appointments as a share of every lead on their projects over the same days.
    pct: leads ? Math.round((appts / leads) * 1000) / 10 : 0,
    projects: (data?.projects ?? []).map((p) => ({ id: p.id, name: p.name, leads: Number(p.leads) })),
    results: data?.results ?? {},
  };
}

/** Tile 4: viable names renewing in each of the next `months` months (not this one): [{ key, label, leads }]. */
export async function getClientPipeline({ months = 3, companyId = null } = {}) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("client_pipeline", { p_months: months, p_company_id: companyId });
  if (error) throw error;
  return (data ?? []).map((m) => ({ key: m.key, label: m.label, leads: Number(m.leads) }));
}

/**
 * The Sale Pipeline (Sean, Oct 2026), from what the client records on our appointments: premium
 * written this year, in the pipe, their goal for the year, the close ratio, and the premium written
 * month by month. `companyId`: one client's (an administrator); else the client's own. `from`, `to`: a range of
 * days (ISO; to: today when null) in place of the campaign year.
 */
/** The Sale Pipeline's range from a page's address (sf, st: Sean, Dec 2026): { from, to }, the wrong way round swapped; nulls for none. */
export function salesRangeOf(sp) {
  const from = isIsoDate(sp?.sf ?? "") ? sp.sf : null;
  const to = from && isIsoDate(sp?.st ?? "") ? sp.st : null;
  return to && to < from ? { from: to, to: from } : { from, to };
}

export async function getClientSales({ companyId = null, projectId = null, from = null, to = null } = {}) {
  const supabase = await createClient();
  const base = { p_company_id: companyId, p_project_id: projectId ? Number(projectId) : null };
  // A range of days (Sean, Dec 2026: sf, st); without the range's function (20270509100000), the campaign year.
  const sales = async () => {
    if (!from) return supabase.rpc("client_sales", base);
    const ranged = await supabase.rpc("client_sales", { ...base, p_from: from, p_to: to });
    return ranged.error?.code === "PGRST202" ? supabase.rpc("client_sales", base) : ranged;
  };
  const [{ data, error }, projects] = await Promise.all([
    sales(),
    // Its projects, to show one at a time (a client's own, by Row Level Security).
    (companyId ? supabase.from("projects").select("id, name, start_date").eq("company_id", companyId)
      : supabase.from("projects").select("id, name, start_date"))
      .is("deleted_at", null).order("name").limit(500),
  ]);
  if (error) throw error;
  if (projects.error) throw projects.error;
  const sold = Number(data?.sold ?? 0);
  const considered = Number(data?.considered ?? 0);
  return {
    year: Number(data?.year ?? new Date().getFullYear()),
    // The twelve months shown: from the campaign's start month (the project's start date).
    start: data?.start ?? null,
    // A range's last day (the campaign year's, else), and whether a range was asked for.
    end: data?.end ?? null,
    ranged: Boolean(data?.ranged),
    started: data?.started ?? null,
    current: data?.current == null ? null : Number(data.current),
    written: Number(data?.written ?? 0),
    // Written in the goal's year (the days shown can run over several: from the client's start, Dec 2026).
    writtenYear: data?.written_year == null ? null : Number(data.written_year),
    pipe: Number(data?.pipe ?? 0),
    goal: data?.goal == null ? null : Number(data.goal),
    sold,
    considered,
    closeRatio: considered ? Math.round((sold / considered) * 1000) / 10 : 0,
    months: (data?.months ?? []).map((m) => ({ month: Number(m.month), key: m.key, label: m.label, written: Number(m.written) })),
    projects: (projects.data ?? []).map((p) => ({ id: p.id, name: p.name, start: p.start_date })),
    projectId: projectId ? Number(projectId) : null,
  };
}

/**
 * Recent Activity on a client's dashboard (Sean, Oct 2026): the leads and appointments developed on
 * their projects from `from` to `to` (the business's days), newest first, as client_activity() gives
 * them (never what they paid). `projectId`, `kind` ("lead" | "appointment") narrow it.
 */
export async function getClientActivity({ from, to, projectId = null, kind = null, companyId = null }) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("client_activity", {
    p_from: from, p_to: to, p_project_id: projectId, p_kind: kind, p_company_id: companyId,
  });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id, at: r.at, kind: r.kind, result: r.result, leadId: r.lead_id,
    company: r.company ?? "—", location: cityState(r), projectId: r.project_id, project: r.project ?? "—",
    agent: r.agent ?? "—", manager: r.manager ?? "—", managerId: r.manager_id ?? null, xdate: shortDate(r.xdate),
  }));
}

/**
 * A client's projects as campaigns, for Recent Activity's project filter (Sean, Oct 2026): a DB dev
 * project and the appointment project it promotes to as one, [{ id, name, projectIds }] (campaignsOf()).
 * The caller's own (a client), or `companyId`'s.
 */
export async function getClientCampaigns({ companyId = null } = {}) {
  const supabase = await createClient();
  let q = supabase.from("projects").select("id, name, appt_project_id").is("deleted_at", null).order("name").limit(500);
  if (companyId) q = q.eq("company_id", companyId);
  const { data, error } = await q;
  if (error) throw error;
  return campaignsOf((data ?? []).map((p) => ({ id: p.id, name: p.name, apptProjectId: p.appt_project_id })));
}

/**
 * A dashboard's layout (Sean, Nov 2026: a customizable dashboard): the administrators' default for its kind, and the
 * person's own (`userId`; null for neither). { role, mine }, each a stored layout or null; both null before the
 * migration (the first layout, then).
 */
export async function getDashboardLayouts(kind, userId) {
  const supabase = await createClient();
  let q = supabase.from("dashboard_layouts").select("user_id, layout").eq("kind", kind);
  q = userId ? q.or(`user_id.is.null,user_id.eq.${Number(userId)}`) : q.is("user_id", null);
  const { data, error } = await q;
  if (error) return { role: null, mine: null };
  return {
    role: data.find((r) => r.user_id == null)?.layout ?? null,
    mine: userId ? data.find((r) => Number(r.user_id) === Number(userId))?.layout ?? null : null,
  };
}

/** Every kind's default, for an administrator choosing whose to set: { kind: layout | null }. */
export async function getDefaultLayouts() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("dashboard_layouts").select("kind, layout").is("user_id", null);
  if (error) return {};
  return Object.fromEntries((data ?? []).map((r) => [r.kind, r.layout]));
}

/**
 * The signed-in person's dashboard layout, to customize from Settings or My Profile (Nov 2026): { kind, mine (its
 * sections as they have them), defaults (every kind's, for an administrator; else null) }.
 */
export async function getMyDashboardLayout(me) {
  const kind = kindOf(me?.role);
  const [layouts, defaults] = await Promise.all([getDashboardLayouts(kind, me?.id ?? null), me?.role === "admin" ? getDefaultLayouts() : null]);
  return { kind, mine: resolveLayout(kind, layouts.role, layouts.mine), defaults };
}

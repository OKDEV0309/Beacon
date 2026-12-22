/**
 * The account manager's day: their projects, each project's call list in
 * weighted order, the appointments waiting on their confirmation, and the
 * call results a lead sheet offers.
 */

import "server-only";
import { cache } from "react";
import { daysBetween, todayIn } from "@/lib/dates";
import { shortDate, timeAgo } from "@/lib/format";
import { getBusinessTimeZone } from "@/lib/server/business-day";
import { getCurrentUser } from "@/lib/server/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { RENEWAL_LINES, cleanCriteria } from "@/lib/call-list-filter";
import { knownZone, zoneShort } from "@/lib/own-clock";
import { one } from "@/lib/server/query-helpers";

const TYPE_LABEL = { DBDV: "Database development", APPT: "Appointment setting" };

/** "Worked today" … "Never" — the Last worked filter, by calendar day where the business is. */
function workedBucket(iso, tz) {
  if (!iso) return "Never";
  const days = daysBetween(todayIn(tz, new Date(iso)), todayIn(tz));
  if (days < 1) return "Today";
  if (days < 7) return "This week";
  return "Over a week ago";
}

/** A work_projects() row as the pages use it. */
function toWorkProject(p, tz) {
  return {
    id: p.id,
    name: p.name,
    client: p.client ?? "—",
    type: p.type,
    typeLabel: TYPE_LABEL[p.type] ?? p.type ?? "—",
    timezone: p.timezone ?? "—",
    state: p.state ?? "—",
    status: p.status ?? "—",
    apptProjectId: p.appt_project_id,
    namesLeft: Number(p.names_left),
    namesLeftAll: Number(p.names_left_all),
    followUps: Number(p.follow_ups),
    lastWorkedAt: p.last_worked,
    lastWorked: p.last_worked ? timeAgo(p.last_worked) : "Never",
    worked: workedBucket(p.last_worked, tz),
    salesRep: "No Sales Rep",
  };
}

/**
 * Each client's Sales Rep, by company id (Sean, Dec 2026: managers "work between the accounts they have assigned
 * for Mike and I"). Only for the clients already on the caller's list, so read with the server's role: an agent
 * may not see the administrators' names.
 */
async function salesRepsOf(companyIds) {
  const ids = [...new Set(companyIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await createAdminClient().from("companies")
    .select("id, rep:users!companies_sales_rep_id_fkey(first_name, last_name)").in("id", ids);
  if (error) {
    console.error("[work] sales reps:", error.message);
    return new Map();
  }
  return new Map((data ?? []).filter((c) => c.rep).map((c) => [c.id, [c.rep.first_name, c.rep.last_name].filter(Boolean).join(" ") || "No Sales Rep"]));
}

/** My Projects: what the signed-in person is assigned to (everything, for an administrator). Cached per request. */
export const getWorkProjects = cache(async function getWorkProjects() {
  const supabase = await createClient();
  const [{ data, error }, tz] = await Promise.all([supabase.rpc("work_projects"), getBusinessTimeZone()]);
  if (error) throw error;
  const reps = await salesRepsOf((data ?? []).map((p) => p.company_id));
  return (data ?? []).map((p) => ({ ...toWorkProject(p, tz), salesRep: reps.get(p.company_id) ?? "No Sales Rep" }));
});

/**
 * One project from My Projects, or null when it is not the caller's. Only that one is worked out (Nov 2026:
 * a lead sheet and a call list worked out every project of theirs to find it). Cached per request.
 */
export const getWorkProject = cache(async function getWorkProject(id) {
  const projectId = Number(id);
  if (!Number.isSafeInteger(projectId) || projectId <= 0) return null;
  const supabase = await createClient();
  const [{ data, error }, tz] = await Promise.all([supabase.rpc("work_projects", { p_project_id: projectId }), getBusinessTimeZone()]);
  // Before the database has work_projects(p_project_id) (20270220100000_page_speed.sql): every project, as before.
  if (error?.code === "PGRST202") return (await getWorkProjects()).find((p) => p.id === projectId) ?? null;
  if (error) throw error;
  const row = (data ?? []).find((p) => p.id === projectId);
  return row ? toWorkProject(row, tz) : null;
});

/**
 * What a project pays the people working it (Sean, Dec 2026: "let the managers know what that project pays out and what
 * bonus opportunities are"): { lead, appointment, confirmation, specialGoal, specialRate }, or null when it can't be read.
 */
export async function getWorkProjectRates(id) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("projects")
    .select("lead_rate, appointment_rate, confirmation_rate, special_goal, special_rate").eq("id", Number(id)).maybeSingle();
  if (error || !data) return null;
  return {
    lead: Number(data.lead_rate ?? 0), appointment: Number(data.appointment_rate ?? 0), confirmation: Number(data.confirmation_rate ?? 0),
    specialGoal: data.special_goal ?? null, specialRate: Number(data.special_rate ?? 0),
  };
}

/** The projects the signed-in person is assigned to (project_assignments), as a set of ids. Cached per request. */
export const getMyAssignedProjectIds = cache(async function getMyAssignedProjectIds() {
  const me = await getCurrentUser();
  if (!me?.id) return new Set();
  const supabase = await createClient();
  const { data, error } = await supabase.from("project_assignments").select("project_id").eq("ae_user_id", me.id);
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.project_id));
});

/** One page of a rep's call list, in the order they should call it. */
export async function getCallList(projectId, { page = 1, perPage = 50, q = "", rep = null, filtered = true } = {}) {
  const supabase = await createClient();
  // The database gives at most 500 a call: a longer page is read 500 at a time, together.
  const reads = await Promise.all(Array.from({ length: Math.ceil(perPage / 500) }, (_, i) => supabase.rpc("call_list", {
    p_project_id: Number(projectId),
    p_rep: rep,
    p_limit: Math.min(500, perPage - i * 500),
    p_offset: (page - 1) * perPage + i * 500,
    p_search: q || null,
    // Through the caller's filter for the project, unless asked not to.
    p_filtered: filtered,
  })));
  const failed = reads.find((r) => r.error);
  if (failed) throw failed.error;
  const data = reads.flatMap((r) => r.data ?? []);
  const rows = (data ?? []).map((r, i) => ({
    id: r.id,
    position: (page - 1) * perPage + i + 1,
    company: r.company_name ?? "—",
    contact: r.contact_name ?? "—",
    phone: r.phone ?? "—",
    place: [r.city, r.state].filter(Boolean).join(", ") || "—",
    result: r.result,
    weight: r.call_weight,
    last: Boolean(r.sort_last),
    lastCalled: r.date_last_worked ? timeAgo(r.date_last_worked) : "Not called yet",
    // With a renewal filter, the X-date that matched it, and its line; else the name's renewal date.
    renewal: r.renewal_match?.date ? shortDate(r.renewal_match.date) : r.renewal_date ? shortDate(r.renewal_date) : "—",
    renewalLine: r.renewal_match?.line
      ? (r.renewal_match.line === "ultimate" ? "Ultimate X-Date" : RENEWAL_LINES.find((l) => l.key === r.renewal_match.line)?.label ?? null)
      : null,
  }));
  return { rows, total: Number(data?.[0]?.total ?? 0) };
}
/**
 * The caller's filter for a project's call list, if they set it today (the
 * business's day): each morning the list starts again in full, as
 * call_list() has it. {} when none.
 */
export async function getCallListFilter(projectId) {
  const supabase = await createClient();
  const [{ data }, tz] = await Promise.all([
    supabase.from("call_list_filters").select("criteria, updated_at").eq("project_id", Number(projectId)).maybeSingle(),
    getBusinessTimeZone(),
  ]);
  if (!data || todayIn(tz, new Date(data.updated_at)) !== todayIn(tz)) return {};
  return cleanCriteria(data.criteria);
}

/**
 * What a call list's filter offers: among the rep's names still to call,
 * each city, ZIP, county, industry, carrier, year developed, developer and
 * call result, as { value, label, count }.
 */
export async function getCallListOptions(projectId, rep = null) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("call_list_options", { p_project_id: Number(projectId), p_rep: rep });
  if (error) throw error;
  return data ?? {};
}

/**
 * The first name on a rep's list that is not in `except` (the name on screen
 * and any skipped on the way to it). Skipping writes nothing, so the list's
 * order stays put; without the skipped names Skip would bounce between the
 * top two.
 */
export async function getNextOnList(projectId, except = []) {
  const skip = new Set(except);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("call_list", { p_project_id: Number(projectId), p_limit: Math.min(skip.size + 1, 500) });
  if (error) throw error;
  const next = (data ?? []).find((r) => !skip.has(r.id));
  return { next: next?.id ?? null, left: Number(data?.[0]?.total ?? 0) };
}

/**
 * The last day someone worked a project (Sean, Dec 2026, for Jen: My Projects says "4 days ago"; what was done
 * then? "How many calls … under the names that she called, she could click on them"): the calls they logged on it
 * that day, first to last. The same calls Last worked counts (call_records, work_projects()). The day and times on
 * the clock of whoever made the calls (Sean, Dec 2026: "make it the time zone for the manager"; Users › Time zone),
 * the business's when they have none.
 * { day, today, first, last, zone, calls: [{ id, at, time, leadId, company, contact, result }] }, or null when never.
 */
export async function getLastWorked(projectId, userId) {
  if (!userId) return null;
  const supabase = await createClient();
  const [{ data: latest, error }, { data: who }, business] = await Promise.all([
    supabase.from("call_records").select("call_date")
      .eq("project_id", projectId).eq("user_id", userId).order("call_date", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("users").select("zone:timezones!users_timezone_id_fkey(iana)").eq("id", userId).maybeSingle(),
    getBusinessTimeZone(),
  ]);
  if (error) throw error;
  if (!latest) return null;
  const tz = knownZone(one(who?.zone)?.iana, business);
  const day = todayIn(tz, new Date(latest.call_date));
  // That day, wherever the business is: the 30 hours before its last call hold all of it.
  const since = new Date(new Date(latest.call_date).getTime() - 30 * 3600 * 1000).toISOString();
  const { data, error: callsError } = await supabase.from("call_records")
    .select("id, call_date, call_result, lead_id, result:call_results(name), lead:leads(company_name, contact_name)")
    .eq("project_id", projectId).eq("user_id", userId).gte("call_date", since).lte("call_date", latest.call_date)
    .order("call_date").order("id").limit(1000);
  if (callsError) throw callsError;
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const calls = (data ?? []).filter((c) => todayIn(tz, new Date(c.call_date)) === day).map((c) => ({
    id: c.id,
    at: c.call_date,
    time: clock.format(new Date(c.call_date)).replace(/\s/g, " "),
    leadId: c.lead_id,
    company: c.lead?.company_name ?? "—",
    contact: c.lead?.contact_name ?? "",
    result: c.result?.name ?? c.call_result ?? "—",
  }));
  return { day, today: todayIn(tz), first: calls[0]?.time ?? null, last: calls.at(-1)?.time ?? null, zone: zoneShort(tz, new Date(latest.call_date)), calls };
}

/**
 * Appointments the signed-in person set that still need confirming. Only
 * upcoming ones: a meeting that has already happened has nothing to confirm.
 * (From yesterday, so a US evening is not cut off by the server's UTC date.)
 */
export async function getFollowUps({ projectId } = {}) {
  const me = await getCurrentUser();
  if (!me) return [];
  const [supabase, tz] = await Promise.all([createClient(), getBusinessTimeZone()]);
  // With the project it was set on (else where it goes), its time zone, and when it was set (Sean, Oct 2026).
  let q = supabase
    .from("appointments")
    .select(`id, appt_date, appt_time, qa_status, set_project_id, created_at, status:appointment_statuses(name),
      lead:leads(id, company_name, contact_name, phone, project_id),
      setOn:projects!appointments_set_project_id_fkey(id, name, timezone:timezones(name)),
      goesTo:projects!appointments_project_id_fkey(id, name, timezone:timezones(name))`)
    .eq("user_id", me.id)
    .is("confirmed_at", null)
    .is("invalid_at", null)
    .gte("appt_date", new Date(Date.now() - 86400000).toISOString().slice(0, 10))
    .order("appt_date")
    .order("id");
  if (projectId) q = q.eq("set_project_id", Number(projectId));
  const { data, error } = await q;
  if (error) throw error;
  // Marked Not Confirmed: called about, no longer one to confirm (Sean, Dec 2026).
  return (data ?? []).filter((a) => a.status?.name !== "Not Confirmed").map((a) => {
    const project = a.setOn ?? a.goesTo;
    return {
    id: a.id,
    leadId: a.lead?.id,
    projectId: a.lead?.project_id,
    project: project?.name ?? "—",
    timezone: project?.timezone?.name ?? null,
    setOn: a.created_at ? shortDate(todayIn(tz, new Date(a.created_at))) : null,
    company: a.lead?.company_name ?? "—",
    contact: a.lead?.contact_name ?? "—",
    phone: a.lead?.phone ?? "—",
    when: `${shortDate(a.appt_date)}${a.appt_time ? ` · ${a.appt_time}` : ""}`,
    date: a.appt_date,
    qa: a.qa_status ?? "passed",
    };
  });
}

/** Every call result, in the order the client listed them. Cached per request. */
export const getCallResults = cache(async function getCallResults() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("call_results")
    .select("id, project_type, name, viable, callable, sort_last, effect, applies_to, action, delivers")
    .order("project_type")
    .order("sort_order");
  if (error) throw error;
  return data ?? [];
});

/** The open appointment on a lead that a follow-up would confirm or invalidate. */
export async function getOpenAppointment(leadId) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("appointments")
    .select("id, appt_date, appt_time, duration_min, rep_name, user_id, follow_up_user_id, set_stage, qa_status, confirmed_at")
    .eq("lead_id", Number(leadId))
    .is("invalid_at", null)
    .order("appt_create_date", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * The name's latest appointment, one marked invalid too (never one that failed QA): what
 * Appointment-Rescheduled sets again on another day (Sean, Nov 2026), as record_call_result() picks it.
 */
export async function getLatestAppointment(leadId) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("appointments")
    .select("id, appt_date, appt_time, duration_min, rep_name, user_id, follow_up_user_id, set_stage, qa_status, confirmed_at, invalid_at, setter:users!appointments_user_id_fkey(id, first_name, last_name, email)")
    .eq("lead_id", Number(leadId))
    .is("deleted_at", null)
    .or("qa_status.is.null,qa_status.neq.failed")
    .order("appt_create_date", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** The people assigned to a project, for an administrator choosing whose list to look at. */
export async function getProjectReps(projectId) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("project_assignments")
    .select("user:users!project_assignments_ae_user_id_fkey(id, first_name, last_name, email, status)")
    .eq("project_id", Number(projectId))
    .not("ae_user_id", "is", null);
  if (error) throw error;
  return (data ?? [])
    .map((r) => (Array.isArray(r.user) ? r.user[0] : r.user))
    .filter((u) => u && u.status === "active")
    .map((u) => ({ id: u.id, name: [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

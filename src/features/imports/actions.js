"use server";

/** CSV lead import (the legacy Imports module). */

import { revalidatePath } from "next/cache";
import { MAX_IMPORT_MB, dayAt, parseCsv, resultSpelling, rowsToImport, staffMatcher } from "@/lib/csv";
import { campaignCsv } from "@/lib/campaign-csv";
import { readProjectCampaign } from "@/features/campaign-types/queries";
import { appointmentSpan } from "@/lib/appointment-links";
import { OTHERS_MODES, othersLoad, reasonLabel, removalMatcher } from "@/lib/dedupe";
import { check, currentAppUser, fail, logActivity, n, ok, s } from "@/lib/server/action-helpers";
import { createClient } from "@/lib/supabase/server";
import { schemas } from "@/lib/validate";
import { sicCode, sicMatcher } from "@/lib/sic";
import { POLICY_LINES, carrierMatcher } from "@/lib/coverage";
import { fillPlaces } from "@/lib/server/zip-places";
import { todayIn, upcomingXdate } from "@/lib/dates";

// An import's own requests: its appointments and share-out tell staff, not the client or the agents.
const IMPORT_HEADER = "x-lighthouse-import";
// A DB Dev result that makes a name a lead or an appointment (it goes on to the appointment project).
const LEAD_EFFECTS = new Set(["promote", "appointment", "confirm", "not_confirmed", "reschedule", "appointment_invalid"]);

const MAX_CSV_BYTES = MAX_IMPORT_MB * 1024 * 1024;
// Leads per insert: each one is a round trip, and each is one statement the
// database must finish inside its time limit (8 seconds): 500 at once on the
// full database could run past it (Sean, Dec 2026). One that does is put in
// again in smaller pieces (insertRows, below).
const IMPORT_CHUNK = 250;
// The most duplicates one import records as Deletions.
const MAX_DROPPED = 20000;
// The most names an import's review lists as left off (or brought in without their appointment date).
const MAX_REPORTED = 20000;

/** A name as the import's review lists it: its business, phone and place, and why it is listed. */
const reported = (lead, why, where = null) => ({
  company: lead?.company_name ?? null, phone: lead?.phone ?? null, city: lead?.city ?? null, state: lead?.state ?? null, why, where,
});

/** Every row a query returns, a thousand at a time (a request returns at most 1000). */
async function allRows(query) {
  const first = await query(0, { count: "exact" });
  if (first.error) throw first.error;
  const rest = await Promise.all(Array.from({ length: Math.max(0, Math.ceil((first.count ?? 0) / 1000) - 1) }, (_, k) => query((k + 1) * 1000)));
  for (const r of rest) if (r.error) throw r.error;
  return [first, ...rest].flatMap((r) => r.data ?? []);
}

/** A client's removal list, as the import compares a new list with it. */
async function removalsOf(supabase, companyId) {
  if (!companyId) return [];
  return allRows((from, opts) => supabase.from("client_removals").select("source, reason, company_name, phone, ein, address, city, zip", opts)
    .eq("company_id", companyId).order("id").range(from, from + 999));
}

/**
 * The names already on a project's family (Oct 2026): the project, the
 * appointment project it promotes to (the client's "parent project") and
 * the parent's other lead projects. A new list for a renewal is checked
 * against them, so a business carried over, already a lead or an
 * appointment, or already called and ruled out there is not loaded twice:
 * the record there, with what was learned about it, is kept. Names Moved
 * on are left out (they are on the list they went to).
 */
async function familyNames(supabase, project) {
  const parent = project.type === "APPT" ? project.id : project.appt_project_id;
  let ids = [project.id];
  if (parent) {
    const { data, error } = await supabase.from("projects").select("id").eq("appt_project_id", parent).is("deleted_at", null);
    if (error) throw error;
    ids = [...new Set([project.id, parent, ...(data ?? []).map((p) => p.id)])];
  }
  return namesOn(supabase, ids, (p) => p.name);
}

// The most other clients' projects one import checks against.
const MAX_CHECK_PROJECTS = 300;

/**
 * The names on other clients' projects an import is checked against (Oct
 * 2026: the clients of one Agency Group in one territory, chosen on the
 * import): each with its client and project, to say where it already is.
 * The importing project's own client's projects are its family's business.
 */
async function otherNames(supabase, ids, project) {
  const list = [...new Set((ids ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, MAX_CHECK_PROJECTS);
  if (!list.length) return [];
  const { data, error } = await supabase.from("projects").select("id, appt_project_id").in("id", list).is("deleted_at", null);
  if (error) throw error;
  // Any project but the importing one's family (itself, its appointment project, the DB Dev projects feeding it), which is
  // checked already: the client's own other projects too (Sean, Nov 2026).
  const family = new Set([project.id, project.appt_project_id].filter(Boolean));
  const others = (data ?? []).filter((p) => !family.has(p.id) && p.appt_project_id !== project.id).map((p) => p.id);
  return others.length ? namesOn(supabase, others, (p) => `${p.client} · ${p.name}`) : [];
}

/** The names on some projects, each with where it is (`label` of { name, client }) and its call result; names Moved on left out. */
async function namesOn(supabase, ids, label) {
  const [{ data: projects }, { data: results }] = await Promise.all([
    supabase.from("projects").select("id, name, company:companies(name)").in("id", ids),
    supabase.from("call_results").select("id, name"),
  ]);
  const one = (v) => (Array.isArray(v) ? v[0] : v);
  const where = new Map((projects ?? []).map((p) => [p.id, label({ name: p.name, client: one(p.company)?.name ?? "—" })]));
  const resultName = new Map((results ?? []).map((r) => [r.id, r.name]));
  const rows = await allRows((from, opts) => supabase.from("leads").select("company_name, phone, ein, address, city, zip, project_id, result_id", opts)
    .in("project_id", ids).is("deleted_at", null).order("id").range(from, from + 999));
  return rows
    .filter((r) => !/^(Lead-)?Moved$/.test(resultName.get(r.result_id) ?? ""))
    .map(({ project_id: pid, result_id: rid, ...r }) => ({ ...r, source: "lead", project: where.get(pid) ?? null, result: resultName.get(rid) ?? null }));
}

/** A project as the import needs it: its client, kind and appointment project. */
async function importProject(supabase, projectId) {
  const { data } = await supabase.from("projects").select("id, company_id, appt_project_id, company:companies(name), type:project_types(code)")
    .eq("id", Number(projectId) || 0).maybeSingle();
  if (!data) return null;
  const one = (v) => (Array.isArray(v) ? v[0] : v);
  return { ...data, client: one(data.company)?.name ?? null, type: one(data.type)?.code === "APPT" ? "APPT" : "DBDV" };
}

/**
 * Before an import (Oct 2026): the names the project's client has taken off
 * before, the names already on the project's family, and those on the other
 * clients' projects chosen (`checkIds`), for the preview to leave out and
 * list. The import checks them again.
 */
export async function importChecks(projectId, checkIds = []) {
  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (me?.role !== "admin") return fail("Only administrators import lists.");
  const project = await importProject(supabase, projectId);
  if (!project) return fail("That project no longer exists.");
  try {
    const [removals, existing, others] = await Promise.all([
      removalsOf(supabase, project.company_id), familyNames(supabase, project), otherNames(supabase, checkIds, project),
    ]);
    return ok({ client: project.client, removals, existing, others });
  } catch (e) {
    return fail(e);
  }
}

/** The duplicates the preview left off, as Deletions on the client's list: the business's details only. */
function droppedRows(formData) {
  let list;
  try {
    list = JSON.parse(String(formData.get("dropped") || "[]"));
  } catch {
    return [];
  }
  const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  return (Array.isArray(list) ? list : []).slice(0, MAX_DROPPED).map((d) => ({
    company_name: text(d?.company_name, 200), contact_name: text(d?.contact_name, 200), phone: text(d?.phone, 40),
    ein: text(d?.ein, 20), address: text(d?.address, 200), city: text(d?.city, 100), state: text(d?.state, 2), zip: text(d?.zip, 10),
  })).filter((d) => d.company_name);
}

export async function importLeadsCsv(prevState, formData) {
  const { failed } = check(formData, schemas.csvImport);
  if (failed) return failed;

  const file = formData.get("file");
  if (!file || typeof file === "string" || file.size === 0) {
    return fail("Choose a CSV file to import.", { file: "Choose a file" });
  }
  if (!/\.csv$/i.test(file.name) && !/csv/i.test(file.type || "")) {
    return fail("Only .csv files can be imported.", { file: "Must be a .csv file" });
  }
  if (file.size > MAX_CSV_BYTES) {
    return fail(`That file is larger than ${MAX_IMPORT_MB} MB.`, { file: `Files must be ${MAX_IMPORT_MB} MB or smaller` });
  }

  const projectId = n(formData, "project_id");
  const listSource = s(formData, "list_source");

  let text;
  try {
    text = await file.text();
  } catch (e) {
    return fail(e);
  }

  const rows = parseCsv(text);
  if (rows.length < 2) return fail("That file has no data rows.");

  // The project's client's campaign type (Nov 2026, phase 3): its renamed columns and its own fields read too.
  const supabase = await createClient();
  const campaign = await readProjectCampaign(supabase, projectId);
  const { rows: parsed, errors: skipped, headers } = rowsToImport(rows, campaignCsv(campaign).aliases);
  if (!headers.includes("company_name")) {
    return fail("No recognisable company column — expected a 'Company' heading.");
  }

  // A place half given (a ZIP and no county, a city and no ZIP…; Sean, Oct 2026): filled in where the rest says for certain.
  const places = await fillPlaces(parsed.map((r) => r.lead));

  // Everything the import looks up, asked for at once rather than one after another.
  // The sheet's call-result columns place each name in the lifecycle. Old
  // and new result names both work (call_results.aliases holds the old ones).
  const [me, { data: project }, { data: statusRows }, { data: resultRows }, { data: apptStatus }, { data: staff }, { data: invalidStatus }] = await Promise.all([
    currentAppUser(supabase),
    supabase.from("projects").select("id, company_id, appt_project_id, contact_name, type:project_types(code)").eq("id", projectId).maybeSingle(),
    supabase.from("lead_statuses").select("id, code"),
    supabase.from("call_results").select("id, project_type, name, aliases, viable, effect, status_code"),
    supabase.from("appointment_statuses").select("id").eq("name", "Scheduled").maybeSingle(),
    // Who the old system says developed a lead and set its appointment (Sean, Nov 2026).
    supabase.from("users").select("id, first_name, last_name, email").in("role", ["admin", "manager", "agent"]).limit(2000),
    supabase.from("appointment_statuses").select("id").eq("name", "Invalid").maybeSingle(),
  ]);
  if (!project) return fail("That project no longer exists.", { project_id: "Choose another project" });
  const projectType = (Array.isArray(project.type) ? project.type[0] : project.type)?.code === "APPT" ? "APPT" : "DBDV";
  // A list loaded onto an appointment project whose names the old system had only on DB Dev (Sean, Nov 2026: a
  // "Call 1" with renewal dates came in as Lead-No Contact): those go to its DB Dev project, when it has one.
  let feeder = null;
  // The appointment project's Agent, for names that go on to it.
  const apptAgent = project.appt_project_id
    ? (await supabase.from("projects").select("contact_name").eq("id", project.appt_project_id).maybeSingle()).data?.contact_name ?? null
    : null;
  if (projectType === "APPT") {
    const { data: feeders } = await supabase.from("projects").select("id, name, contact_name").eq("appt_project_id", projectId).is("deleted_at", null).limit(2);
    if (feeders?.length === 1) feeder = feeders[0];
  }

  // Names the client has taken off before don't come back on a new list, and names already on the
  // project's family aren't loaded twice (the preview left them out; this makes sure).
  let removedBefore = 0;
  let existing = 0;
  let onOthers = 0;
  // What the import's review lists (Sean, Dec 2026): each name left off, and why.
  const leftOff = [];
  // Names on other clients' lists (Sean, Dec 2026): which still go in (its appointments, or leads too), and the
  // rest, saved as Deletions for this client when asked.
  const othersMode = OTHERS_MODES.includes(String(formData.get("others_keep"))) ? String(formData.get("others_keep")) : "none";
  const othersOff = [];
  try {
    const [removals, family, others] = await Promise.all([
      removalsOf(supabase, project.company_id),
      familyNames(supabase, { id: project.id, appt_project_id: project.appt_project_id, type: projectType }),
      // The other clients' projects chosen to check against (an Agency Group's, in a territory).
      otherNames(supabase, String(formData.get("check_projects") ?? "").split(","), project),
    ]);
    const removed = removalMatcher(removals);
    const there = removalMatcher(family);
    const elsewhere = removalMatcher(others);
    const kept = [];
    for (const row of parsed) {
      const off = removed(row.lead);
      const on = off ? null : there(row.lead);
      const other = off || on ? null : elsewhere(row.lead);
      if (off) {
        removedBefore++;
        leftOff.push(reported(row.lead, `Taken off before: ${reasonLabel(off.reason)}`, off.company_name !== row.lead.company_name ? off.company_name : null));
      } else if (on) {
        existing++;
        leftOff.push(reported(row.lead, "Already on the project", [on.project, on.result].filter(Boolean).join(" · ") || null));
      } else if (other && othersLoad(row, othersMode)) {
        kept.push(row);
      } else if (other) {
        onOthers++;
        othersOff.push(row.lead);
        leftOff.push(reported(row.lead, "On another client's list", [other.project, other.result].filter(Boolean).join(" · ") || null));
      } else kept.push(row);
    }
    parsed.splice(0, parsed.length, ...kept);
  } catch (e) {
    return fail(e);
  }
  const dropped = droppedRows(formData);
  const duplicates = Math.max(dropped.length, Math.min(Number(formData.get("duplicates")) || 0, 1_000_000));
  for (const d of dropped) leftOff.push(reported(d, "Duplicate in the file"));
  // Appointment results with no appointment date, brought in as Lead-No Contact: listed too.
  const noDate = [];

  const statusId = Object.fromEntries((statusRows ?? []).map((r) => [r.code, r.id]));
  // Every name and old name of every result, indexed once, so each row's
  // lookup is one step rather than a pass over the list. The first result to
  // claim a spelling keeps it, as a search through the list would find it.
  const resultIndex = new Map();
  for (const r of resultRows ?? []) {
    for (const spelling of [r.name.toLowerCase(), ...(r.aliases ?? [])]) {
      const key = `${r.project_type}|${spelling}`;
      if (!resultIndex.has(key)) resultIndex.set(key, r);
    }
  }
  const resultFor = (type, text) => {
    const t = resultSpelling(text);
    return t ? resultIndex.get(`${type}|${t}`) ?? null : null;
  };
  // The appointment column repeating the DB Dev result ("X-Date-Lead" in both): not worked as an appointment lead yet.
  const apptSaid = (text) => (["promote", "appointment"].includes(resultFor("DBDV", text)?.effect) && !resultFor("APPT", text) ? null : text);
  const byName = (type, name) => (resultRows ?? []).find((r) => r.project_type === type && r.name === name);
  // A new name's first result on each stage, found once rather than per row.
  const firstResult = { DBDV: byName("DBDV", "Viable-CallBack") ?? resultFor("DBDV", "Viable-No Contact"), APPT: byName("APPT", "Lead-No Contact") ?? resultFor("APPT", "Lead No Contact") };
  // The producer on each name (Sean, Nov 2026: "It should be replacing whatever name we have assigned to the Project
  // Agent name on the new projects"): the project's Agent / producer name, not the old system's; the appointment
  // project's own when a name goes on to it. The file's only where the project names none.
  const agentOf = (target) => {
    return (target === project.appt_project_id ? apptAgent?.trim() : null)
      || (feeder && target === feeder.id ? feeder.contact_name?.trim() : null)
      || project.contact_name?.trim() || null;
  };

  // SIC: a code and a description in separate columns, either one missing. A
  // description finds its code in the SIC list; a code with a description
  // the list does not have yet is added to it.
  if (parsed.some(({ lead }) => lead.sic_description)) {
    const byCode = new Map();
    // A request returns at most 1000 codes: the first page says how many
    // there are, and the rest are asked for together.
    const page = (from, opts) => supabase.from("sic_codes").select("code, description", opts).order("code").range(from, from + 999);
    const first = await page(0, { count: "exact" });
    const rest = await Promise.all(Array.from({ length: Math.max(0, Math.ceil((first.count ?? 0) / 1000) - 1) }, (_, k) => page((k + 1) * 1000)));
    for (const { data } of [first, ...rest]) {
      for (const r of data ?? []) byCode.set(r.code, r.description);
    }
    // A description alone (the old system's records) finds its code: & and "and", NEC, the lists' short forms (sicMatcher).
    const codeFor = sicMatcher([...byCode].map(([code, description]) => ({ code, description })));
    const fresh = new Map();
    for (const { lead } of parsed) {
      if (lead.sic_code) lead.sic_code = sicCode(lead.sic_code);
      const desc = lead.sic_description;
      delete lead.sic_description;
      if (!desc) continue;
      if (lead.sic_code) {
        if (!byCode.has(lead.sic_code) && !fresh.has(lead.sic_code)) fresh.set(lead.sic_code, desc);
      } else {
        const code = codeFor(desc);
        if (code) lead.sic_code = code;
        // No code for it: keep the description on the lead rather than lose it.
        else lead.description ??= desc;
      }
    }
    if (fresh.size) {
      await supabase.from("sic_codes").upsert([...fresh].map(([code, description]) => ({ code, description })), { onConflict: "code", ignoreDuplicates: true });
    }
  }

  // The carriers (Sean, Nov 2026): an old list's carrier fields hold "same", "unsure", "will provide", an agency's
  // name… What is a similar match to a carrier on the Insurance Companies list comes in as the list spells it; the
  // rest come in blank, and the import says which, to add a carrier the list is missing and import again. With no
  // list yet, as written.
  const unmatchedCarriers = new Map();
  {
    let agencies;
    try {
      agencies = await allRows((from, opts) => supabase.from("agencies").select("name", opts).is("deleted_at", null).order("id").range(from, from + 999));
    } catch (e) {
      return fail(e);
    }
    if (agencies.length) {
      const carrierFor = carrierMatcher(agencies.map((a) => a.name));
      const columns = [...POLICY_LINES.map((l) => l.carrier), "homeowner_carrier", "personal_auto_carrier"];
      for (const row of parsed) {
        if (!row.insurance) continue;
        for (const column of columns) {
          const written = row.insurance[column];
          if (!written) continue;
          const carrier = carrierFor(written);
          if (carrier) row.insurance[column] = carrier;
          else {
            delete row.insurance[column];
            const key = written.trim();
            unmatchedCarriers.set(key, (unmatchedCarriers.get(key) ?? 0) + 1);
          }
        }
        if (!Object.keys(row.insurance).length) row.insurance = null;
      }
    }
  }

  const now = new Date().toISOString();
  const unknownResults = new Map();
  // The old system's names for our managers; those it names who aren't ours, counted to say so.
  const staffId = staffMatcher(staff);
  const unknownPeople = new Map();
  const whoIs = (name) => {
    if (!name) return null;
    const id = staffId(name);
    if (!id) unknownPeople.set(name.trim(), (unknownPeople.get(name.trim()) ?? 0) + 1);
    return id;
  };
  let errors = skipped;
  let imported = 0;
  let details = 0;
  let appointments = 0;
  // Appointment results with no appointment date, brought in as Lead-No Contact.
  let noDateAppts = 0;
  // Names an appointment list had only on DB Dev, put on its DB Dev project.
  let toDbDev = 0;
  // The business's clock, for an invalid appointment's date and time.
  const businessTz = (await supabase.rpc("business_tz")).data || "America/Phoenix";
  const childInserts = [];

  // Renewal dates moved to their next coming (Sean, Dec 2026: "If I was to load an old list today, it would make all
  // renewal years 2027 on the lead records… If i loaded a list in March 2027, all months after the month I loaded would
  // stay 2027 and Jan, Feb, Mar would change to 2028"): an old list's years mean nothing, its month and day do.
  const today = todayIn(businessTz);
  for (const row of parsed) {
    if (!row.insurance) continue;
    for (const column of Object.keys(row.insurance)) {
      if (column.endsWith("_xdate") && row.insurance[column]) row.insurance[column] = upcomingXdate(row.insurance[column], today);
    }
  }

  // Why rows could not go in, and how many each: said with the result, not only in the server's log.
  const failures = new Map();
  /**
   * Rows put in as one insert, or, when that fails, in halves, and so on down to one row at a time (Sean, Dec
   * 2026: a list of 3,633 came in as its first 1,000 rows, another 500 short): an insert of 500 on the full
   * database can run past its time limit, and one row that can't go in no longer takes the rest of its chunk
   * with it. In order, so the file's order is kept. The rows inserted, each where its row was; null where one
   * could not go in.
   */
  const insertRows = async (table, list, select, onFail = null) => {
    if (!list.length) return [];
    // Marked as the import's (Sean, Dec 2026): what it puts in tells no client or agent.
    const query = supabase.from(table).insert(list).setHeader(IMPORT_HEADER, "1");
    const { data, error: insertError } = select ? await query.select(select) : await query;
    if (!insertError) return select ? list.map((_, k) => data?.[k] ?? null) : list.map(() => true);
    if (list.length === 1) {
      const why = insertError?.message ?? "not saved";
      console.error(`[import] ${table} row failed:`, why);
      failures.set(why, (failures.get(why) ?? 0) + 1);
      onFail?.(list[0], why);
      return [null];
    }
    const half = Math.ceil(list.length / 2);
    return [...await insertRows(table, list.slice(0, half), select, onFail), ...await insertRows(table, list.slice(half), select, onFail)];
  };
  // A chunk's insurance, notes or appointments: how many went in.
  const insertChildren = async (table, list) => (await insertRows(table, list, null)).filter(Boolean).length;

  // Insert in chunks so a large list does not blow the request limit. Each
  // chunk returns its new ids, which the insurance and appointment rows hang
  // off — so a lead's X-dates arrive with it rather than in a second pass
  // that could half-finish. The leads go in one chunk after another, in the
  // file's order: new names are called in id order, so that is the order the
  // list is called in. A chunk's other rows go in while the next chunk's
  // leads do, rather than holding them up.
  for (let i = 0; i < parsed.length; i += IMPORT_CHUNK) {
    const chunk = parsed.slice(i, i + IMPORT_CHUNK);
    const payload = chunk.map((parsedRow) => {
      const { lead, status, history } = parsedRow;
      let target = projectId;
      let stageType = projectType;
      const dbdvWas = resultFor("DBDV", lead.call_result_dbdv);
      const apptWas = resultFor("APPT", apptSaid(lead.call_result_appt));
      // Only a DB Dev result, and not a lead or appointment: a DB Dev name, on the DB Dev project.
      if (feeder && dbdvWas && !apptWas && !LEAD_EFFECTS.has(dbdvWas.effect)) {
        target = feeder.id;
        stageType = "DBDV";
        toDbDev += 1;
      }
      const said = stageType === "DBDV" ? lead.call_result_dbdv : apptSaid(lead.call_result_appt);
      let result = resultFor(stageType, said);
      // A result the system does not know: the name starts at the stage's first; the import says which.
      if (said && !result) unknownResults.set(said.trim(), (unknownResults.get(said.trim()) ?? 0) + 1);
      let source = null;
      // A name the old system had already made a lead or an appointment
      // starts on the linked appointment project, like a promotion.
      if (projectType === "DBDV" && ["promote", "appointment"].includes(result?.effect) && project.appt_project_id) {
        target = project.appt_project_id;
        stageType = "APPT";
        source = projectId;
        result = resultFor("APPT", apptSaid(lead.call_result_appt))
          ?? byName("APPT", result.effect === "appointment" ? result.name : "Lead-No Contact");
      }
      // New names start on the client's first result: Viable-CallBack (DBDev) or Lead-No Contact (Appt).
      result ??= firstResult[stageType];
      // An appointment result with no appointment date (Sean, Nov 2026: "Appt From X-Date" with no date or time):
      // no appointment was booked, so it comes in as the stage's first result (Lead-No Contact) rather than an
      // Appointment. One the old system marked invalid ("-$Appointment") stays Appointment-Invalid, below.
      if (result?.effect === "appointment" && !parsedRow.appointment) {
        noDateAppts += 1;
        if (noDate.length < MAX_REPORTED) noDate.push({ company: lead.company_name ?? null, phone: lead.phone ?? null, said: result?.name ?? null });
        result = firstResult[stageType];
      }
      // An appointment the old system marked invalid (Sean, Nov 2026): it comes in as one, appointment date or not.
      // …and so does one on a DB Dev project with no appointment project to go to (an old, closed project kept for
      // the Match Tool, Sean, Nov 2026): the lead stays a Lead there, its appointment as the old system marked it.
      parsedRow.invalidAppt = result?.effect === "appointment_invalid"
        || (stageType === "DBDV" && resultFor("APPT", apptSaid(lead.call_result_appt))?.effect === "appointment_invalid");
      // When it was developed and by whom, as the old system says: the reports count it then, to them.
      const developedBy = whoIs(history?.developed_by);
      // Each result column in the new system's names, not the old system's (Sean, Nov 2026: "Call 1", "X-Date Hot
      // Lead" came through as they were): the stage it is on, its result; the other, the old one's new name.
      const resultText = stageType === "APPT"
        ? { call_result_appt: result?.name ?? null, call_result_dbdv: dbdvWas?.name ?? (lead.call_result_dbdv || null) }
        : { call_result_dbdv: result?.name ?? null, call_result_appt: apptWas?.name ?? (lead.call_result_appt || null) };
      const producer = agentOf(target) ?? lead.producer_name ?? null;
      parsedRow.producer = producer;
      return {
        ...lead,
        ...resultText,
        // The answers to its campaign type's own fields.
        ...(parsedRow.custom ? { custom: parsedRow.custom } : {}),
        producer_name: producer,
        project_id: target,
        ...(source ? { source_project_id: source, promoted_at: dayAt(history?.developed_at) ?? now } : {}),
        // Loaded onto an appointment project, a lead the old system says was developed.
        ...(!source && stageType === "APPT" && history?.developed_at ? { promoted_at: dayAt(history.developed_at) } : {}),
        ...(developedBy ? { dbdv_user_id: developedBy } : {}),
        ...(history?.set_at ? { appt_created_date: dayAt(history.set_at) } : {}),
        result_id: result?.id ?? null,
        resolved_at: result && !result.viable ? now : null,
        status_id: statusId[result?.status_code] ?? statusId[status] ?? statusId.new ?? null,
        list_source: lead.list_source || listSource,
        lead_date: dayAt(lead.lead_date) ?? now,
        import_date: now,
      };
    });

    const inserted = await insertRows("leads", payload, "id, project_id, stage", (lead, why) => leftOff.push(reported(lead, "Not saved", why)));
    errors += inserted.filter((r) => !r).length;
    imported += inserted.filter(Boolean).length;

    // PostgREST returns the new rows in the order they were sent.
    const insuranceRows = [];
    const appointmentRows = [];
    const noteRows = [];
    inserted.forEach((row, j) => {
      const source = chunk[j];
      if (!source || !row) return;
      if (source.insurance) insuranceRows.push({ lead_id: row.id, ...source.insurance });
      if (source.notes?.internal_notes) noteRows.push({ lead_id: row.id, notes: source.notes.internal_notes });
      if (source.appointment || source.invalidAppt) {
        // The old system clears an invalid appointment's set date (Sean, Nov 2026): then the nearest it
        // keeps, the appointment's own date, else the day the lead was developed; the import's day last.
        // A valid one with no set date: the day the lead was developed, not the import's (Sean, Dec 2026:
        // Projects' Appointments Set counted a whole imported project's in the month it was loaded).
        const setDay = source.history?.set_at
          ?? (source.invalidAppt ? source.appointment?.appt_date : null) ?? source.history?.developed_at;
        const setAt = dayAt(setDay) ?? now;
        appointmentRows.push({
          lead_id: row.id,
          project_id: row.project_id,
          set_project_id: row.project_id,
          set_stage: row.stage,
          appt_date: source.appointment?.appt_date ?? null,
          appt_time: source.appointment?.appt_time ?? null,
          status_id: (source.invalidAppt ? invalidStatus?.id : apptStatus?.id) ?? null,
          // When it was found invalid: the old system doesn't keep that, so its appointment's own date and time
          // (Sean, Nov 2026), on the business's clock; the day alone without a time; else the date above.
          ...(source.invalidAppt ? (() => {
            const at = appointmentSpan(source.appointment?.appt_date, source.appointment?.appt_time, 30, businessTz)?.start?.toISOString()
              ?? dayAt(source.appointment?.appt_date) ?? setAt;
            return { invalid_at: at, status_update_date: at };
          })() : {}),
          rep_name: source.producer ?? source.lead.producer_name ?? null,
          list_source: source.lead.list_source || listSource,
          appt_create_date: setAt,
          // Set by whom the old system says; else by whoever developed the lead.
          user_id: whoIs(source.history?.set_by) ?? (source.history?.set_by ? null : staffId(source.history?.developed_by ?? "")),
          // How it went, as the list says (Sean, Dec 2026: an exported list's Update Status, premiums and days, back in).
          ...(source.update ? (() => {
            const u = source.update;
            const sold = u.client_result === "sold";
            return {
              client_result: u.client_result,
              client_result_at: dayAt(u.client_result_at ?? (sold ? u.sold_on : null)) ?? now,
              ...(u.quoted_premium != null ? { quoted_premium: u.quoted_premium } : {}),
              ...(sold ? { written_premium: u.written_premium ?? null, sold_on: u.sold_on ?? u.client_result_at ?? null } : {}),
            };
          })() : {}),
        });
      }
    });

    childInserts.push(Promise.all([
      insertChildren("insurance_details", insuranceRows),
      // The internal notes, apart from the lead: staff only.
      insertChildren("lead_notes", noteRows),
      insertChildren("appointments", appointmentRows),
    ]));
  }
  // All in before the names are shared out, as the appointments' notices go to whoever holds a name then.
  for (const [ins, , appts] of await Promise.all(childInserts)) {
    details += ins;
    appointments += appts;
  }

  if (imported === 0 && parsed.length) {
    const why = [...failures.keys()][0];
    return fail(`No rows could be imported from that file.${why ? ` The database said: ${why}` : ""}`);
  }

  // The duplicates left off, remembered as Deletions: a later list of this client's leaves those locations out.
  let deletions = 0;
  // Only when asked to (Sean, Nov 2026): duplicates left off are not taken off the client's lists on their own.
  if (project.company_id && dropped.length && formData.get("save_deletions") === "1") {
    for (let i = 0; i < dropped.length; i += IMPORT_CHUNK) {
      const { error: dropError } = await supabase.from("client_removals").insert(dropped.slice(i, i + IMPORT_CHUNK).map((d) => ({
        ...d, company_id: project.company_id, reason: "deletion", source: "import", note: `Duplicate left off ${file.name}`, removed_by: me?.id ?? null,
      })));
      if (dropError) console.error("[import] deletions failed:", dropError.message);
      else deletions += Math.min(IMPORT_CHUNK, dropped.length - i);
    }
  }

  // The names on other clients' lists left off, as Deletions for this client when asked (Sean, Dec 2026).
  if (project.company_id && othersOff.length && formData.get("save_other_deletions") === "1") {
    const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    const rows = othersOff.map((l) => ({
      company_name: text(l.company_name, 200), contact_name: text(l.contact_name, 200), phone: text(l.phone, 40), ein: text(l.ein, 20),
      address: text(l.address, 200), city: text(l.city, 100), state: text(l.state, 2), zip: text(l.zip, 10),
    })).filter((d) => d.company_name);
    for (let i = 0; i < rows.length; i += IMPORT_CHUNK) {
      const { error: offError } = await supabase.from("client_removals").insert(rows.slice(i, i + IMPORT_CHUNK).map((d) => ({
        ...d, company_id: project.company_id, reason: "deletion", source: "import", note: `On another client's list, left off ${file.name}`, removed_by: me?.id ?? null,
      })));
      if (offError) console.error("[import] deletions failed:", offError.message);
      else deletions += Math.min(IMPORT_CHUNK, rows.length - i);
    }
  }

  // What the import's review shows (Sean, Dec 2026: "a quick import audit"), kept with the batch.
  const counted = (map, max = 5000) => [...map].sort((a, b) => b[1] - a[1]).slice(0, max).map(([text, n]) => ({ text, n }));
  const report = {
    carriers: counted(unmatchedCarriers),
    results: counted(unknownResults, 500),
    people: counted(unknownPeople, 500),
    notSaved: counted(failures, 50),
    leftOff: leftOff.slice(0, MAX_REPORTED),
    noDate,
    blank: skipped,
  };
  const batch = {
    file_name: file.name,
    source: listSource,
    project_id: projectId,
    row_count: rows.length - 1 + duplicates,
    imported_count: imported,
    error_count: errors,
    duplicate_count: duplicates,
    removed_count: removedBefore,
    existing_count: existing,
    other_count: onOthers,
    status: imported > 0 ? "completed" : "failed",
    imported_by: me?.id ?? null,
  };
  // Before the database has the review's column (20270326100000_import_report.sql): the batch without it.
  let reviewKept = true;
  const recordBatch = async () => {
    const first = await supabase.from("import_batches").insert({ ...batch, report }).select("id").single();
    if (first.error?.code !== "PGRST204") return first;
    reviewKept = false;
    return supabase.from("import_batches").insert(batch).select("id").single();
  };

  // Share the new names out across each project's account managers (each
  // project on its own, so both at once), and record the batch meanwhile.
  const [splits, { data: batchRow, error: batchError }] = await Promise.all([
    Promise.all([...new Set([projectId, project.appt_project_id, toDbDev ? feeder?.id : null].filter(Boolean))].map(async (id) => {
      const { data: split, error: splitError } = await supabase.rpc("distribute_project_names", { p_project_id: id }).setHeader(IMPORT_HEADER, "1");
      if (splitError) console.error("[import] distribution failed:", splitError.message);
      return { id, reps: splitError ? 0 : split?.reps ?? 0 };
    })),
    recordBatch(),
  ]);
  const assigned = splits.find((s) => s.id === projectId)?.reps ?? 0;
  if (batchError) return fail(batchError);

  await logActivity(supabase, "leads.import", {
    entity: "import",
    detail: `${imported} of ${rows.length - 1 + duplicates} rows from ${file.name}${duplicates ? `, ${duplicates} duplicates left off` : ""}${removedBefore ? `, ${removedBefore} taken off before` : ""}${existing ? `, ${existing} already on the project` : ""}${onOthers ? `, ${onOthers} on other clients' lists` : ""}`,
  });
  revalidatePath("/imports");
  revalidatePath("/leads");
  revalidatePath("/work", "layout");
  revalidatePath("/");
  const unknown = [...unknownResults].sort((a, b) => b[1] - a[1]).map(([text, n]) => ({ text, n }));
  const people = [...unknownPeople].sort((a, b) => b[1] - a[1]).map(([text, n]) => ({ text, n }));
  const carriers = [...unmatchedCarriers].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([text, n]) => ({ text, n }));
  const carriersBlank = [...unmatchedCarriers.values()].reduce((sum, n) => sum + n, 0);
  const notSaved = [...failures].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([text, n]) => ({ text, n }));
  return ok({ batchId: batchRow?.id ?? null, reviewed: Boolean(batchRow) && reviewKept, notSaved, toDbDev, dbDevProject: toDbDev ? feeder?.name : null, people, carriers, carriersBlank, imported, errors, details, appointments, noDateAppts, assigned, total: rows.length - 1 + duplicates, unknown, duplicates, deletions, removed: removedBefore, existing, others: onOthers, places });
}

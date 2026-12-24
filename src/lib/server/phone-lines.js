/**
 * The phone lines, as the voice webhook reads them (Sean, Nov 2026; lib/phone-lines.js has the rules): the line a
 * call came in on, the manager an extension rings, who last called a number back, a box's greeting and its people,
 * and the caller ID a call goes out with. `db`: the admin client (Twilio's requests have no one signed in).
 */

import "server-only";
import { areaCode } from "@/lib/project-info";
import { DEFAULT_ATTENDANT_GREETING, defaultPersonalGreeting, e164, extensionDigits, pickCallerId } from "@/lib/phone-lines";
import { CALLS_ROLES } from "@/lib/server/twilio";
import { resolveInfoProject } from "@/features/project-info/server";

export const GREETINGS_BUCKET = "voicemail-greetings";

/** The account's lines. */
export async function phoneLines(db) {
  if (!db) return [];
  // Every column (serves, 20270308, once it's in): a database without it yet still lists its lines.
  const { data, error } = await db.from("phone_lines").select("*").order("number");
  if (error) console.error("[phone-lines]", error.message);
  return data ?? [];
}

/** The line a call came in on (its To), or null for a number not listed. */
export async function lineOf(db, to) {
  const number = e164(to);
  if (!db || !number) return null;
  const { data } = await db.from("phone_lines").select("*").eq("number", number).maybeSingle();
  return data ?? null;
}

/** A line by its id (an extension dialed on it comes back with it), or null. */
export async function lineById(db, id) {
  if (!db || !Number.isInteger(id) || id < 1) return null;
  const { data } = await db.from("phone_lines").select("*").eq("id", id).maybeSingle();
  return data ?? null;
}

/**
 * A managers' line's own people (Signature Marketing: Sean and Mike; Dec 2026), as its extensions and directory
 * reach them: active staff who take calls, with their extension and last name. None: it isn't one with its own.
 */
export async function linePeople(db, line) {
  const ids = (line?.ring_user_ids ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!db || !ids.length) return [];
  const { data } = await db.from("users").select("id, first_name, last_name, phone_ext").in("id", ids)
    .eq("status", "active").is("deleted_at", null).in("role", CALLS_ROLES);
  return data ?? [];
}

/**
 * The cells to ring as well (Sean, Dec 2026: "Yes, if we can turn that on/off as needed"): of `ids`, those with
 * Ring my cell on and a cell number, active staff who take calls. `[{ id, number }]`.
 */
export async function cellsOf(db, ids) {
  const wanted = [...new Set((ids ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!db || !wanted.length) return [];
  const { data, error } = await db.from("users").select("id, cell_number").in("id", wanted).eq("ring_cell", true)
    .not("cell_number", "is", null).eq("status", "active").is("deleted_at", null).in("role", CALLS_ROLES);
  // A database without the column yet (20270603100000): no cells, the calls ring as before.
  if (error) return [];
  return (data ?? []).map((u) => ({ id: u.id, number: e164(u.cell_number) })).filter((c) => c.number);
}

/** The managers' line's greeting and the general voicemail's people (app_settings 'phone'). */
export async function lineSettings(db) {
  const { data } = db ? await db.from("app_settings").select("value").eq("key", "phone").maybeSingle() : { data: null };
  const v = data?.value ?? {};
  return {
    attendantGreeting: String(v.attendant_greeting ?? "").trim() || DEFAULT_ATTENDANT_GREETING,
    generalVoicemail: (Array.isArray(v.general_voicemail_users) ? v.general_voicemail_users : []).map(Number).filter((n) => Number.isInteger(n) && n > 0),
  };
}

/**
 * The staff member an extension rings (active, one who calls), or null: none has it, or two do. The administrator or
 * manager who has it first (only one may: Dec 2026, an agent's or client's extension may be the same as theirs), else
 * the one agent who has it.
 */
export async function staffByExtension(db, digits) {
  const ext = extensionDigits(digits);
  if (!db || !ext) return null;
  const { data } = await db.from("users").select("id, role").eq("phone_ext", ext).eq("status", "active").is("deleted_at", null).in("role", CALLS_ROLES).limit(20);
  const lead = (data ?? []).filter((u) => u.role === "admin" || u.role === "manager");
  const pick = lead.length ? lead : (data ?? []);
  return pick.length === 1 ? pick[0].id : null;
}

/** Who last called a number from Lighthouse (a call back to a local caller ID rings them), or null. */
export async function lastCaller(db, from) {
  const number = e164(from);
  if (!db || !number) return null;
  const { data } = await db.from("phone_calls").select("user_id").eq("direction", "out").eq("number", number)
    .not("user_id", "is", null).order("started_at", { ascending: false }).limit(1).maybeSingle();
  return data?.user_id ?? null;
}

/**
 * The manager a caller belongs to, still on the phone (active, one who calls), or null (Sean, Dec 2026: "go to the
 * last manager that called the business"; the general voicemail when it can't be matched up): whoever last called
 * this number from Lighthouse; else, when it is a lead's number (any of them: the prospect calling back from another
 * phone than the one dialed), whoever last logged a call on that lead.
 */
export async function managerFor(db, from) {
  if (!db) return null;
  const active = async (id) => {
    if (!id) return null;
    const { data } = await db.from("users").select("id").eq("id", id).in("role", CALLS_ROLES).eq("status", "active").is("deleted_at", null).maybeSingle();
    return data?.id ?? null;
  };
  const caller = await active(await lastCaller(db, from));
  if (caller) return caller;
  const digits = e164(from)?.slice(2);
  if (!digits) return null;
  const { data: leads } = await db.from("leads").select("id").is("deleted_at", null).ilike("search_text", `%${digits}%`).limit(25);
  const ids = (leads ?? []).map((l) => l.id);
  if (!ids.length) return null;
  const { data: worked } = await db.from("call_records").select("user_id, user:users!call_records_user_id_fkey!inner(role, status, deleted_at)")
    .in("lead_id", ids).in("user.role", CALLS_ROLES).eq("user.status", "active").is("user.deleted_at", null)
    .order("call_date", { ascending: false }).limit(1).maybeSingle();
  return worked?.user_id ?? null;
}

/**
 * The lead a call coming in is likely about (Sean, Dec 2026: "if an incoming call comes in for Jen & it was from a lead
 * she called earlier in the day, the system could pop up the name of the business… The recording would attach to the
 * lead too"), for each person it rings: the lead they last called that number on from Lighthouse; else the lead
 * anyone last called it on; else a lead with that number, the one worked last. Returns
 * { byUser: Map(user id -> { id, name }), any: { id, name } | null }.
 */
export async function leadForCaller(db, from, userIds = []) {
  const none = { byUser: new Map(), any: null };
  const number = e164(from);
  if (!db || !number) return none;
  const { data: calls } = await db.from("phone_calls").select("user_id, lead_id").eq("direction", "out").eq("number", number)
    .not("lead_id", "is", null).order("started_at", { ascending: false }).limit(50);
  const mine = new Map();
  for (const c of calls ?? []) if (c.user_id && !mine.has(c.user_id)) mine.set(c.user_id, c.lead_id);
  let anyId = calls?.[0]?.lead_id ?? null;
  if (!anyId) {
    const digits = number.slice(2);
    const { data: lead } = await db.from("leads").select("id").is("deleted_at", null).ilike("search_text", `%${digits}%`)
      .order("date_last_worked", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).limit(1).maybeSingle();
    anyId = lead?.id ?? null;
  }
  const ids = [...new Set([anyId, ...userIds.map((u) => mine.get(u))].filter(Boolean))];
  if (!ids.length) return none;
  // Only leads still on Lighthouse; a deleted one falls back to the call's own.
  const { data: leads } = await db.from("leads").select("id, company_name").in("id", ids).is("deleted_at", null);
  const named = new Map((leads ?? []).map((l) => [l.id, { id: l.id, name: String(l.company_name ?? "").slice(0, 120) }]));
  const any = named.get(anyId) ?? null;
  return { byUser: new Map(userIds.map((u) => [u, named.get(mine.get(u)) ?? any]).filter(([, l]) => l)), any };
}

/**
 * A box's greeting, as TwiML: a manager's own recording (played through a link good for ten minutes), else their
 * words or the usual ones in the AI voice; any other box, `fallback`.
 */
export async function greetingFor(db, box, { say, play, fallback }) {
  if (box?.kind !== "user" || !db) return say(fallback);
  const { data: u } = await db.from("users").select("first_name, voicemail_greeting, voicemail_audio_path, voicemail_use_recording").eq("id", box.id).maybeSingle();
  if (!u) return say(fallback);
  if (u.voicemail_use_recording && u.voicemail_audio_path) {
    const { data: signed } = await db.storage.from(GREETINGS_BUCKET).createSignedUrl(u.voicemail_audio_path, 600);
    if (signed?.signedUrl) return play(signed.signedUrl);
  }
  return say(String(u.voicemail_greeting ?? "").trim() || defaultPersonalGreeting(u.first_name));
}

/** The people a box's voicemail goes to: the manager; a line's ring list; the general voicemail's; none (admins). */
export async function boxPeople(db, box) {
  if (!box) return [];
  if (box.kind === "user") return [box.id];
  if (box.kind === "general") return (await lineSettings(db)).generalVoicemail;
  const { data } = db ? await db.from("phone_lines").select("ring_user_ids").eq("id", box.id).maybeSingle() : { data: null };
  return data?.ring_user_ids ?? [];
}

/**
 * The caller ID a call from the browser goes out with (pickCallerId): the one asked for, else the local line in the
 * area code of the office its lead's Project Info shows, else `fallback`. The same project Project Info reads
 * (resolveInfoProject: a DB dev project's appointment project, unless it keeps its own; Sean, Dec 2026: a WI call went
 * out from the company number while Project Info said 262, the DB dev project's own phone being another); that one's
 * phone, else the other's.
 */
export async function callerIdFor(db, { requested, leadId, fallback }) {
  const lines = await phoneLines(db);
  let code = null;
  if (db && leadId && lines.some((l) => l.kind === "local")) {
    const { data: lead } = await db.from("leads").select("project_id").eq("id", leadId).maybeSingle();
    const shown = lead?.project_id ? await resolveInfoProject(db, lead.project_id).catch(() => null) : null;
    const ids = [...new Set([shown?.id, lead?.project_id, shown?.tied?.id].filter(Boolean))];
    const { data: phones } = ids.length ? await db.from("projects").select("id, phone").in("id", ids) : { data: [] };
    const phoneOf = new Map((phones ?? []).map((p) => [p.id, p.phone]));
    code = ids.map((id) => areaCode(phoneOf.get(id))).find(Boolean) ?? null;
  }
  return { ...pickCallerId({ lines, requested, areaCode: code, fallback }), areaCode: code };
}

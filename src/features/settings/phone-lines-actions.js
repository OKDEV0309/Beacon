"use server";

/**
 * Settings → Phone Lines (Sean, Nov 2026): the account's Twilio numbers and what each is for, the managers'
 * line's greeting, and who the general voicemail goes to. Administrators only. A number is bought or ported in
 * Twilio first, and pointed at Lighthouse there (scripts/twilio-setup.mjs); listed here, Lighthouse knows it.
 */

import { revalidatePath } from "next/cache";
import { currentAppUser, fail, logActivity, ok } from "@/lib/server/action-helpers";
import { createClient } from "@/lib/supabase/server";
import { KIND_LABEL, e164, lineNumberLabel } from "@/lib/phone-lines";
import { twilioApi } from "@/lib/server/twilio";
import { areaPlace } from "@/lib/area-places";

async function asAdmin() {
  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  return me?.role === "admin" ? { supabase, me } : { supabase, me: null };
}

const ids = (formData, name) => [...new Set(formData.getAll(name).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 20);
const label = (formData) => String(formData.get("label") ?? "").trim().slice(0, 80) || null;

/**
 * A local line's other area code (one bought in an overlay: 470 calling for 770), as typed; `{}` when there is none
 * to save (none typed, none before), so a database without the column yet still saves the rest; an error when it
 * isn't an area code.
 */
function servesOf(formData, kind) {
  const typed = String(formData.get("serves") ?? "").replace(/\D/g, "");
  const had = String(formData.get("serves_was") ?? "");
  if (kind !== "local" || !typed) return had ? { serves: null } : {};
  return /^[2-9]\d{2}$/.test(typed) ? { serves: typed } : { error: "An area code is 3 digits, not starting with 0 or 1." };
}

/**
 * A managers' line's own greeting (Sean, Dec 2026: Signature Marketing's), as typed; blank, the shared one. `{}` when
 * there is none to save (none typed, none before), as servesOf; an error when it is too long.
 */
function greetingOf(formData, kind) {
  const typed = String(formData.get("greeting") ?? "").trim();
  const had = String(formData.get("greeting_was") ?? "");
  if (kind !== "attendant" || !typed) return had ? { greeting: null } : {};
  return typed.length <= 600 ? { greeting: typed } : { error: "Keep the greeting under 600 characters." };
}

/** Whom a line rings: a line for chosen people's; a managers' line's own people (none: every extension, as before). */
const ringOf = (formData, kind) => (kind === "main" || kind === "attendant" ? ids(formData, "ring") : []);

/** A line added: its number, what it is for, a label ("Signature Marketing", "Eau Claire, WI"), and whom it rings. */
export async function addPhoneLine(prevState, formData) {
  const { supabase, me } = await asAdmin();
  if (!me) return fail("Only an administrator sets the phone lines.");
  const number = e164(formData.get("number"));
  if (!number) return fail("Enter a US phone number, like (715) 555-0100.", { number: "Enter a 10-digit number" });
  const kind = String(formData.get("kind") ?? "");
  if (!KIND_LABEL[kind]) return fail("Choose what the line is for.", { kind: "Choose one" });
  const serves = servesOf(formData, kind);
  if (serves.error) return fail(serves.error, { serves: serves.error });
  const greeting = greetingOf(formData, kind);
  if (greeting.error) return fail(greeting.error, { greeting: "Too long" });
  const { error } = await supabase.from("phone_lines").insert({ number, kind, label: label(formData), ring_user_ids: ringOf(formData, kind), ...serves, ...greeting, created_by: me.id });
  if (error) return fail(error.code === "23505" ? `${lineNumberLabel(number)} is already one of the lines.` : error);
  await logActivity(supabase, "settings.phone_line", { detail: `added ${lineNumberLabel(number)} (${KIND_LABEL[kind]})`, userId: me.id });
  revalidatePath("/settings/[area]", "page");
  return ok({ number });
}

/** A line changed: what it is for, its label, whom it rings, a managers' line's own greeting, the other area code a local one calls for. */
export async function updatePhoneLine(prevState, formData) {
  const { supabase, me } = await asAdmin();
  if (!me) return fail("Only an administrator sets the phone lines.");
  const id = Number(formData.get("id"));
  const kind = String(formData.get("kind") ?? "");
  if (!Number.isInteger(id) || id < 1) return fail("That line is no longer there.");
  if (!KIND_LABEL[kind]) return fail("Choose what the line is for.");
  const serves = servesOf(formData, kind);
  if (serves.error) return fail(serves.error, { serves: serves.error });
  const greeting = greetingOf(formData, kind);
  if (greeting.error) return fail(greeting.error, { greeting: "Too long" });
  const { data, error } = await supabase.from("phone_lines").update({ kind, label: label(formData), ring_user_ids: ringOf(formData, kind), ...serves, ...greeting })
    .eq("id", id).select("number").maybeSingle();
  if (error) return fail(error);
  if (!data) return fail("That line is no longer there.");
  await logActivity(supabase, "settings.phone_line", { detail: `${lineNumberLabel(data.number)}: ${KIND_LABEL[kind]}`, userId: me.id });
  revalidatePath("/settings/[area]", "page");
  return ok({ id });
}

/** A line taken off (the number stays in Twilio; calls to it ring as an unlisted number). */
export async function removePhoneLine(id) {
  const { supabase, me } = await asAdmin();
  if (!me) return fail("Only an administrator sets the phone lines.");
  const { data, error } = await supabase.from("phone_lines").delete().eq("id", Number(id)).select("number").maybeSingle();
  if (error) return fail(error);
  if (data) await logActivity(supabase, "settings.phone_line", { detail: `removed ${lineNumberLabel(data.number)}`, userId: me.id });
  revalidatePath("/settings/[area]", "page");
  return ok({ id });
}

/** The managers' line's greeting, and the 1-2 people its general voicemail goes to (not the inbox, Sean). */
export async function savePhoneLineSettings(prevState, formData) {
  const { supabase, me } = await asAdmin();
  if (!me) return fail("Only an administrator sets the phone lines.");
  const greeting = String(formData.get("attendant_greeting") ?? "").trim();
  if (greeting.length > 600) return fail("Keep the greeting under 600 characters.", { attendant_greeting: "Too long" });
  const people = ids(formData, "general");
  const { data: current } = await supabase.from("app_settings").select("value").eq("key", "phone").maybeSingle();
  const value = { ...(current?.value ?? {}), attendant_greeting: greeting || null, general_voicemail_users: people };
  const { error } = await supabase.from("app_settings").upsert({ key: "phone", value, updated_at: new Date().toISOString() });
  if (error) return fail(error);
  await logActivity(supabase, "settings.phone", { detail: `managers' line greeting ${greeting ? "set" : "the usual one"}; general voicemail to ${people.length || "the administrators"}`, userId: me.id });
  revalidatePath("/settings/[area]", "page");
  return ok(value);
}

/**
 * The numbers in the Twilio account (Sean, Dec 2026: "Where can I pull a list of all of the #s we purchased?"), read
 * from Twilio as they are now, beside the lines listed here: each number, its name in Twilio, whether it is listed
 * (and as what), and whether it is the one calls go out from by default. Then the lines listed that Twilio doesn't
 * have. Only reads Twilio; nothing there is changed.
 */
export async function twilioNumbers() {
  const { supabase, me } = await asAdmin();
  if (!me) return fail("Only an administrator sees the Twilio numbers.");
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim(), authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!accountSid || !authToken) return fail("Twilio isn't set up on this server yet.");
  const found = [];
  try {
    let path = "/IncomingPhoneNumbers.json?PageSize=200";
    for (let page = 0; path && page < 10; page++) {
      const data = await twilioApi({ accountSid, authToken }, path);
      for (const n of data.incoming_phone_numbers ?? []) found.push({ number: n.phone_number, name: n.friendly_name ?? null, voice: n.capabilities?.voice !== false, sms: n.capabilities?.sms === true });
      // Twilio's next page, as a path under the account.
      path = data.next_page_uri ? data.next_page_uri.replace(/^.*\/Accounts\/[^/]+/, "") : null;
    }
  } catch (e) {
    return fail(e?.status === 401 ? "Twilio didn't accept this server's account keys." : `Twilio couldn't be reached: ${e?.message ?? e}`);
  }
  const { data: lines } = await supabase.from("phone_lines").select("number, kind");
  const listed = new Map((lines ?? []).map((l) => [l.number, l.kind]));
  const inTwilio = new Set(found.map((n) => n.number));
  const callerId = e164(process.env.TWILIO_CALLER_ID ?? "");
  return ok({
    numbers: found.sort((a, b) => a.number.localeCompare(b.number)).map((n) => ({ ...n, kind: listed.get(n.number) ?? null, main: n.number === callerId })),
    missing: [...listed.keys()].filter((n) => !inTwilio.has(n)).sort(),
  });
}

/**
 * Every calling number in the Twilio account not listed here yet, listed as a local caller ID in one go (Sean, Dec
 * 2026: "I thought all of the ~90+ callerID #s we bought from Twilio were to be used for this… do I need to import
 * this list somewhere?"). Not the number calls go out from by default (the company's own). Labelled with its name in
 * Twilio, or else the place its area code is for. Only reads Twilio; nothing there is changed.
 */
export async function addTwilioNumbersAsLocal() {
  const listed = await twilioNumbers();
  if (!listed.ok) return listed;
  const { supabase, me } = await asAdmin();
  if (!me) return fail("Only an administrator sets the phone lines.");
  const named = (n) => (n.name && !/^[\d\s()+.-]*$/.test(n.name) ? n.name.slice(0, 80) : null);
  const rows = listed.data.numbers.filter((n) => !n.kind && n.voice && !n.main)
    .map((n) => ({ number: n.number, kind: "local", label: named(n) ?? areaPlace(n.number.slice(2, 5)), ring_user_ids: [], created_by: me.id }));
  if (!rows.length) return ok({ added: 0 });
  // A number listed meanwhile is left as it is.
  const { data, error } = await supabase.from("phone_lines").upsert(rows, { onConflict: "number", ignoreDuplicates: true }).select("number");
  if (error) return fail(error);
  const added = data?.length ?? 0;
  await logActivity(supabase, "settings.phone_line", { detail: `added ${added} local caller ID${added === 1 ? "" : "s"} from Twilio`, userId: me.id });
  revalidatePath("/settings/[area]", "page");
  return ok({ added });
}

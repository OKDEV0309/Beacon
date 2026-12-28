"use server";

/** Workspace settings. */

import { revalidatePath } from "next/cache";
import { check, currentAppUser, fail, logActivity, ok, s } from "@/lib/server/action-helpers";
import { IDLE_CHOICES, IDLE_ROLES } from "@/lib/idle";
import { createClient } from "@/lib/supabase/server";
import { formatPhone } from "@/lib/format";
import { schemas } from "@/lib/validate";

/**
 * Saves the whole settings screen in one submit: organization, branding and
 * the address emails are sent from. The mail server and its login are the
 * server's environment, never a setting: whoever could point the host at a
 * server of their own could have the password sent there.
 */
export async function saveSettings(prevState, formData) {
  const { values, failed } = check(formData, schemas.settings);
  if (failed) return failed;

  const supabase = await createClient();

  const groups = [
    // The company's email and phone, on its invoices (Sean, Dec 2026: "where is it pulling the phone # from"):
    // left blank, none (an empty string, so the one kept before goes).
    { key: "organization", value: {
      name: s(formData, "org_name"),
      ...(formData.has("org_email") ? { email: s(formData, "org_email") ?? "" } : {}),
      ...(formData.has("org_phone") ? { phone: s(formData, "org_phone") ? formatPhone(s(formData, "org_phone")) ?? s(formData, "org_phone") : "" } : {}),
    } },
    {
      key: "branding",
      value: { product: s(formData, "product_name"), logo: s(formData, "logo") },
    },
    { key: "mail", value: { from: s(formData, "mail_from") } },
  ];

  // Merge into whatever is already stored so untouched keys survive.
  const { data: existing } = await supabase.from("app_settings").select("key, value");
  const current = Object.fromEntries((existing ?? []).map((r) => [r.key, r.value]));

  for (const g of groups) {
    const merged = { ...(current[g.key] ?? {}) };
    for (const [k, v] of Object.entries(g.value)) if (v !== null) merged[k] = v;
    const { error } = await supabase
      .from("app_settings")
      .upsert({ key: g.key, value: merged, updated_at: new Date().toISOString() });
    if (error) return fail(error);
  }

  revalidatePath("/settings/[area]", "page");
  return ok();
}

export async function saveSetting(prevState, formData) {
  const key = s(formData, "key");
  if (!key) return fail("Missing setting key.");

  let value;
  try {
    value = JSON.parse(String(formData.get("value") ?? "{}"));
  } catch {
    return fail("Value must be valid JSON.");
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("app_settings")
    .upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) return fail(error);

  revalidatePath("/settings/[area]", "page");
  return ok();
}

/**
 * How long each role may be left without activity before it is signed out
 * (Sean, Oct 2026): account managers, agents and clients, in minutes, 0 for
 * never. Kept in the security setting (idle_minutes); administrators only.
 */
export async function saveIdleSettings(prevState, formData) {
  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (me?.role !== "admin") return fail("Only an administrator sets this.");
  const allowed = new Set(IDLE_CHOICES.map(([v]) => v));
  const minutes = {};
  for (const [role] of IDLE_ROLES) {
    const v = Number(formData.get(role));
    if (!allowed.has(v)) return fail("Choose one of the times offered.");
    minutes[role] = v;
  }
  const { data: current } = await supabase.from("app_settings").select("value").eq("key", "security").maybeSingle();
  const { error } = await supabase.from("app_settings")
    .upsert({ key: "security", value: { ...(current?.value ?? {}), idle_minutes: minutes }, updated_at: new Date().toISOString() });
  if (error) return fail(error);
  await logActivity(supabase, "settings.idle", { detail: IDLE_ROLES.map(([r]) => `${r} ${minutes[r] || "never"}`).join(", "), userId: me.id });
  revalidatePath("/settings/[area]", "page");
  return ok(minutes);
}

/**
 * Call Recording (Sean, Nov 2026): record every call on the Lighthouse phone from the moment it is
 * answered, without pressing Record; and, with it, "This call may be recorded" said to the other
 * person first; and whether recorded calls are transcribed (Dec 2026). Administrators only. Phones pick it up with their next calling token (minutes).
 */
export async function savePhoneSettings(prevState, formData) {
  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (me?.role !== "admin") return fail("Only an administrator sets this.");
  const recordAll = formData.get("record_all") === "on";
  const notice = formData.get("record_notice") === "on";
  // Sent to Twilio to be transcribed, or not (Sean, Dec 2026: to stop the billing for it).
  const transcribe = formData.get("transcribe") === "on";
  const { data: current } = await supabase.from("app_settings").select("value").eq("key", "phone").maybeSingle();
  // Off, the notice box is greyed and not sent: its choice is kept for when it is turned on again.
  const value = { ...(current?.value ?? {}), record_all: recordAll, record_notice: recordAll ? notice : current?.value?.record_notice === true, transcribe };
  const { error } = await supabase.from("app_settings").upsert({ key: "phone", value, updated_at: new Date().toISOString() });
  if (error) return fail(error);
  await logActivity(supabase, "settings.phone", {
    detail: `${recordAll ? `every call recorded${notice ? ", with the notice" : ", no notice"}` : "calls recorded only with Record"}; ${transcribe ? "transcribed" : "not transcribed"}`,
    userId: me.id,
  });
  revalidatePath("/settings/[area]", "page");
  return ok(value);
}

"use server";

/** Switching alert rules on and off. */

import { revalidatePath } from "next/cache";
import { fail, idFrom, ok } from "@/lib/server/action-helpers";
import { createClient } from "@/lib/supabase/server";

export async function setAlertRuleEnabled(formData) {
  const id = idFrom(formData);
  if (!id) return fail("Missing rule id.");
  const enabled = formData.get("enabled") === "true";
  const supabase = await createClient();
  const { data, error } = await supabase.from("alert_rules").update({ enabled }).eq("id", id).select("id");
  if (error) return fail(error);
  // Row Level Security answers an update it refuses with no row, not an error (Oct 2026: said, not switched in name only).
  if (!data?.length) return fail("That alert wasn't changed: it may have been removed, or only an administrator can switch it.");
  revalidatePath("/alerts");
  return ok({ id });
}

/** One alert type on or off for one person: id is "<user id>:<topic>", enabled the switch. */
export async function setPersonNotice(formData) {
  const [user, topic] = String(formData.get("id") ?? "").split(":");
  const userId = Number(user);
  if (!Number.isInteger(userId) || userId <= 0 || !/^[a-z_]{1,40}$/.test(topic ?? "")) return fail("Missing person or alert.");
  const on = formData.get("enabled") === "true";
  const supabase = await createClient();
  const { error } = on
    ? await supabase.from("notice_mutes").delete().eq("user_id", userId).eq("topic", topic)
    : await supabase.from("notice_mutes").upsert({ user_id: userId, topic }, { onConflict: "user_id,topic", ignoreDuplicates: true });
  if (error) return fail(error);
  revalidatePath("/alerts");
  return ok({ userId, topic });
}

/** Stop one person watching one client (they no longer hear of its appointments and updates). */
export async function stopWatching(formData) {
  const userId = idFrom(formData, "user");
  const companyId = idFrom(formData, "company");
  if (!userId || !companyId) return fail("Missing person or client.");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("client_watchers")
    .delete()
    .eq("user_id", userId)
    .eq("company_id", companyId)
    .select("user_id");
  if (error) return fail(error);
  if (!data?.length) return fail("That wasn't changed: only an administrator can change who watches a client.");
  revalidatePath("/alerts");
  return ok({ userId, companyId });
}

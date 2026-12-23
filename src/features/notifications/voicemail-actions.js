"use server";

/**
 * Forwarding a voicemail in Lighthouse (Sean, Dec 2026: "I just received a voicemail for Jen. Need a way to forward
 * notifications and voicemails to other managers, admins, clients, & agents … and also allow us to forward from within
 * Lighthouse"): the people picked get its notice from the one forwarding it, with their note, and may play it; by email
 * too, the recording attached, unless that's unticked. Who may be sent it, phone_voicemail_forward() decides.
 */

import { after } from "next/server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { fail, ok } from "@/lib/server/action-helpers";
import { getCurrentUser } from "@/lib/server/session";
import { viewingAsNow } from "@/lib/server/view-as";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { appOrigin } from "@/lib/origin";
import { emailVoicemail } from "@/lib/server/voicemail-email";

export async function forwardVoicemail(prevState, formData) {
  const me = await getCurrentUser();
  if (!me || !["admin", "manager"].includes(me.role)) return fail("Only administrators and managers forward voicemails.");
  if (await viewingAsNow()) return fail("Not while viewing as someone else.");
  const sid = String(formData.get("sid") ?? "");
  if (!/^RE[0-9a-f]{32}$/i.test(sid)) return fail("No such voicemail.");
  const to = [...new Set(formData.getAll("to").map(String).filter((v) => /^[1-9]\d{0,17}$/.test(v)).map(Number))];
  if (!to.length) return fail("Pick who to send it to.", { to: "Pick someone" });
  const note = String(formData.get("note") ?? "").trim().slice(0, 300);
  const byEmail = formData.get("email") === "1";

  const supabase = await createClient();
  const startedAt = new Date(Date.now() - 1000).toISOString();
  const { data: sent, error } = await supabase.rpc("phone_voicemail_forward", { p_sid: sid, p_users: to, p_note: note || null });
  if (error) return fail(error.message);
  if (!sent) return fail("None of them can be sent it.");

  if (byEmail) {
    const admin = createAdminClient();
    const origin = appOrigin(await headers());
    // The notices just made: who got one, and what it says (the email says the same).
    const { data: made } = admin
      ? await admin.from("notifications").select("user_id, title, body, created_at")
        .eq("sender_id", me.id).eq("kind", "system").in("user_id", to).gte("created_at", startedAt)
        .like("body", `%/api/phone/recordings/${sid}%`).order("id", { ascending: false })
      : { data: [] };
    if (made?.length) {
      after(() => emailVoicemail(admin, { notice: made[0], to: [...new Set(made.map((m) => m.user_id))], origin }));
    }
  }
  revalidatePath("/notifications");
  return ok({ sent, emailed: byEmail });
}

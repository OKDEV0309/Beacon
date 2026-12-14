"use server";

/**
 * A notice to every client at once (Sean, Dec 2026: "send out a bulk text or email notification if anything ever goes
 * wrong (system goes down, announcements, etc)"): by email to each client's email, by text to each client's mobile,
 * or both, to the clients of the statuses picked. Administrators only; each one kept in client_notices.
 */

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { currentAppUser, fail, logActivity, ok } from "@/lib/server/action-helpers";
import { createClient } from "@/lib/supabase/server";
import { mailServer, sendMail } from "@/lib/server/mail";
import { isReservedAddress, mailFailure, oneLine } from "@/lib/email";
import { textSender, twilioApi, twilioConfig } from "@/lib/server/twilio";
import { e164, textDigits, textFailure } from "@/lib/texts";
import { publicOrigin } from "@/lib/origin";

const STATUSES = ["active", "paused", "completed"];
const CHANNELS = ["email", "text", "both"];
const MAX_CLIENTS = 1000;
const TEXT_MAX = 600;

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export async function sendClientNotice(prevState, formData) {
  const channel = CHANNELS.includes(formData.get("channel")) ? formData.get("channel") : null;
  const statuses = formData.getAll("status").filter((v) => STATUSES.includes(v));
  const subject = oneLine(String(formData.get("subject") ?? "")).trim().slice(0, 200);
  const body = String(formData.get("body") ?? "").replace(/\r\n?/g, "\n").trim();
  const values = { channel, statuses, subject, body };
  const errors = {};
  if (!channel) errors.channel = "Choose email, text or both";
  if (!statuses.length) errors.status = "Choose at least one";
  if (!body) errors.body = "Write the notice first";
  else if (body.length > 5000) errors.body = "Keep it under 5,000 characters";
  else if (channel !== "email" && body.length > TEXT_MAX) errors.body = `A text holds ${TEXT_MAX} characters at most`;
  if (channel !== "text" && !subject) errors.subject = "An email needs a subject";
  if (Object.keys(errors).length) return fail("Fix the highlighted fields.", errors, values);

  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (me?.role !== "admin") return fail("Only an administrator can send a notice to every client.", null, values);

  // Each status picked; the old "inactive" is Paused.
  const asked = statuses.includes("paused") ? [...statuses, "inactive"] : statuses;
  const { data: clients, error } = await supabase.from("companies").select("id, name, contact_name, email, mobile, status")
    .in("status", asked).is("deleted_at", null).order("name").limit(MAX_CLIENTS);
  if (error) return fail(error, null, values);
  if (!clients?.length) return fail("No clients have those statuses.", null, values);

  const wantEmail = channel !== "text";
  const wantText = channel !== "email";
  const failed = [];
  let emailsSent = 0;
  let textsSent = 0;

  if (wantEmail) {
    if (!mailServer()) return fail(mailFailure({ code: "ENOCONFIG" }), null, values);
    const { data: settings } = await supabase.from("app_settings").select("key, value").in("key", ["mail", "organization"]);
    const setting = (k) => settings?.find((s) => s.key === k)?.value ?? {};
    const from = setting("mail").from;
    if (!from) return fail("There's no address to send from: set it in Settings › Email.", null, values);
    const org = setting("organization").name || "Signature Marketing";
    const replyTo = me.email && !isReservedAddress(me.email) ? { name: org, address: me.email } : undefined;
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">${body.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}<p>${esc(org)}</p></div>`;
    for (const c of clients) {
      const to = String(c.email ?? "").trim();
      if (!to) continue;
      try {
        await sendMail({ from: { name: org, address: from }, replyTo, to: { name: c.contact_name ?? c.name, address: to }, subject, text: `${body}\n\n${org}`, html });
        emailsSent += 1;
      } catch (err) {
        failed.push({ client: c.name, by: "email", why: mailFailure(err) });
      }
    }
  }

  if (wantText) {
    const config = twilioConfig();
    if (!config) {
      if (!emailsSent) return fail("Texting isn't connected yet: the server needs its Twilio keys.", null, values);
      failed.push({ client: "Every client", by: "text", why: "Texting isn't connected yet: the server needs its Twilio keys." });
    } else {
      const sender = textSender(config);
      const status = `${publicOrigin(await headers())}/api/twilio/sms?step=status`;
      const done = new Set();
      for (const c of clients) {
        const digits = textDigits(c.mobile);
        if (!digits || done.has(digits)) continue;
        done.add(digits);
        try {
          await twilioApi(config, "/Messages.json", { method: "POST", form: { ...sender.form, To: e164(digits), Body: body, StatusCallback: status } });
          textsSent += 1;
        } catch (err) {
          failed.push({ client: c.name, by: "text", why: textFailure(err?.code, err?.message) });
        }
      }
    }
  }

  const { error: logError } = await supabase.from("client_notices").insert({
    sent_by: me.id, channel, subject: wantEmail ? subject : null, body, clients: clients.length,
    emails_sent: emailsSent, texts_sent: textsSent, failed,
  });
  if (logError) console.error("[client notice] keeping it", logError.message);
  await logActivity(supabase, "clients.notice", { detail: `${channel}: ${emailsSent} emails, ${textsSent} texts to ${clients.length} clients`, userId: me.id });
  revalidatePath("/clients");
  return ok({ clients: clients.length, emailsSent, textsSent, failed });
}

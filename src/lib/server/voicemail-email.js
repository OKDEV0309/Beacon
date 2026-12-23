/**
 * A voicemail by email, its recording attached (Sean, Dec 2026: "Our old system would deliver the voicemails by email
 * and we could just forward them. Can the new system copy voicemails to our emails"): to each person it was left for,
 * as it's left (app/api/twilio/voice), and to each it's forwarded to in Lighthouse (features/phone/voicemail-actions).
 * Who called, the lead, who it was for, when, how long, the transcript when there is one yet, the MP3 (fetched from
 * Twilio with the account's own login, which never leaves the server) and a link to play it in Lighthouse. Each send
 * kept in email_outbox (kind "voicemail", sent already; the reason when one fails), never queued to go again.
 * Needs the server's own role (the admin client).
 */

import "server-only";
import { isMailbox, isReservedAddress, mailFailure, oneLine } from "@/lib/email";
import { fullName } from "@/lib/format";
import { callClock } from "@/lib/phone";
import { mailServer, sendMail } from "@/lib/server/mail";
import { twilioConfig } from "@/lib/server/twilio";
import { voicemailOf } from "@/features/notifications/voicemail";

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The recording as Twilio keeps it, an MP3; null when it can't be had (it goes without, the link still plays it). */
async function recordingAudio(sid) {
  const config = twilioConfig();
  if (!config) return null;
  // TWILIO_API_URL only for the tests' stand-in, as the recordings route.
  const api = (process.env.TWILIO_API_URL?.trim() || "https://api.twilio.com").replace(/\/+$/, "");
  try {
    const res = await fetch(`${api}/2010-04-01/Accounts/${config.accountSid}/Recordings/${sid}.mp3`, {
      headers: { authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}` },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const audio = Buffer.from(await res.arrayBuffer());
    return audio.length ? audio : null;
  } catch {
    return null;
  }
}

/**
 * Email a voicemail's notice to people.
 *   notice     { title, body, created_at }: the notification as it was made (voicemailOf reads it)
 *   to         the user ids to send it to (the active ones with a real address get it)
 *   origin     the address people reach Lighthouse at, for the link (appOrigin)
 *   leftFor    who it was left for, said in the email ("Mike Preston", "the general voicemail"), or null
 * Resolves to the number sent; never throws (a voicemail left or forwarded stands without its email).
 */
export async function emailVoicemail(admin, { notice, to, origin, leftFor = null }) {
  try {
    const v = voicemailOf(notice);
    if (!admin || !v || !to?.length || !mailServer()) return 0;
    const [{ data: people }, { data: settings }, { data: tz }] = await Promise.all([
      admin.from("users").select("id, first_name, last_name, email").in("id", to).eq("status", "active").is("deleted_at", null),
      admin.from("app_settings").select("key, value").in("key", ["mail", "organization"]),
      admin.rpc("business_tz"),
    ]);
    const setting = (k) => settings?.find((x) => x.key === k)?.value ?? {};
    const from = setting("mail").from;
    if (!from) return 0;
    const org = setting("organization").name || "Signature Marketing";
    const reach = (people ?? []).filter((p) => isMailbox(p.email) && !isReservedAddress(p.email));
    if (!reach.length) return 0;

    const zone = typeof tz === "string" && tz ? tz : "America/Phoenix";
    const at = new Date(notice.created_at ?? Date.now());
    // Plain spaces (the time's is a narrow no-break one), for every mail reader.
    const when = at.toLocaleString("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).replace(/\s/g, " ");
    const what = v.general ? "General voicemail" : "Voicemail";
    const subject = oneLine(`${v.forwarded ? "Fwd: " : ""}${what} from ${v.from}${v.lead ? ` · ${v.lead}` : ""}`).slice(0, 200);
    const link = `${origin}/voicemail/${v.recordingSid}`;
    const audio = await recordingAudio(v.recordingSid);
    const digits = String(v.from).replace(/\D/g, "") || "caller";
    const day = at.toLocaleDateString("en-CA", { timeZone: zone });

    const facts = [
      ["From", v.from],
      v.lead ? ["Lead", v.lead] : null,
      leftFor ? ["Left for", leftFor] : null,
      ["When", when],
      v.seconds ? ["Length", callClock(v.seconds * 1000)] : null,
    ].filter(Boolean);
    const intro = v.forwarded ? `${v.forwarded.by} forwarded you a voicemail${v.forwarded.note ? `: "${v.forwarded.note}"` : "."}` : null;
    const where = audio ? "The recording is attached." : "Play the recording in Lighthouse.";
    const text = [
      intro,
      facts.map(([k, x]) => `${k}: ${x}`).join("\n"),
      v.transcript ? `Transcript: ${v.transcript}` : null,
      `${where}\nListen in Lighthouse: ${link}`,
      org,
    ].filter(Boolean).join("\n\n");
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">
${intro ? `<p>${esc(intro)}</p>` : ""}
<table style="border-collapse:collapse;font-size:15px">${facts.map(([k, x]) => `<tr><td style="padding:2px 16px 2px 0;color:#6b7280">${esc(k)}</td><td style="padding:2px 0">${esc(x)}</td></tr>`).join("")}</table>
${v.transcript ? `<p style="margin-top:16px"><span style="color:#6b7280">Transcript</span><br>${esc(v.transcript)}</p>` : ""}
<p style="margin-top:16px">${esc(where)}</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#0891b2;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px">Listen in Lighthouse</a></p>
<p style="color:#6b7280;font-size:13px">${esc(org)}</p></div>`;
    const attachments = audio ? [{ filename: `voicemail-${digits}-${day}.mp3`, content: audio, contentType: "audio/mpeg" }] : undefined;

    let sent = 0;
    for (const p of reach) {
      const { data: kept } = await admin.from("email_outbox")
        .insert({ kind: "voicemail", user_id: p.id, email: p.email, subject, body: text.slice(0, 8000), link: `/voicemail/${v.recordingSid}`, sent_at: new Date().toISOString() })
        .select("id").maybeSingle();
      try {
        await sendMail({ from: { name: org, address: from }, to: { name: fullName(p), address: p.email }, subject, text, html, attachments });
        sent += 1;
      } catch (err) {
        if (kept?.id) await admin.from("email_outbox").update({ error: mailFailure(err).slice(0, 500) }).eq("id", kept.id);
        console.error("[voicemail email]", mailFailure(err));
      }
    }
    return sent;
  } catch (err) {
    console.error("[voicemail email]", err?.message ?? err);
    return 0;
  }
}

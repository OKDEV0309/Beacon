/**
 * The emails the database queues for the app to send (email_outbox):
 * appointment updates to the administrators and the manager who set the
 * appointment, and the reminders to update one to the client's people and
 * the project's agent. Sent as they are: each once, one that fails says why
 * and is not tried again. Needs the server's own role (admin client).
 */

import "server-only";
import { isReservedAddress, mailFailure } from "@/lib/email";
import { fullName } from "@/lib/format";
import { renderUpdateEmail } from "@/lib/delivery";
import { lineLabel, statusLabel } from "@/lib/appointment-updates";
import { loadLeadSheet } from "@/features/delivery/server";
import { mailServer, sendMail } from "@/lib/server/mail";

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const BUTTON = { appointment_nudge: "Update the appointment", appointment_update: "Open the lead" };

const one = (v) => (Array.isArray(v) ? v[0] ?? null : v ?? null);

/**
 * An appointment update's email as the lead sheet with the update on top (Sean, Dec 2026: "show the lead info like the
 * appt emails do instead of the open the lead link"): the update the email was queued for (its lead's latest by the
 * time it was queued) and the lead's sheet, each read once a flush for all its recipients. Null when the update can't
 * be read: the email then goes as it was queued.
 */
async function updateEmail(admin, m, origin, cache) {
  const leadId = Number(/^\/leads\/(\d+)/.exec(m.link ?? "")?.[1]);
  if (!leadId) return null;
  const at = new Date(new Date(m.created_at).getTime() + 5000).toISOString();
  const key = `${leadId}|${m.created_at}`;
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      const [{ data: upd }, { data: tz }] = await Promise.all([
        admin.from("appointment_updates")
          .select("*, by:users!appointment_updates_created_by_fkey(first_name, last_name, email), appointment:appointments(appt_date, appt_time)")
          .eq("lead_id", leadId).lte("created_at", at).order("created_at", { ascending: false }).limit(1).maybeSingle(),
        admin.rpc("business_tz"),
      ]);
      if (!upd) return null;
      const zone = typeof tz === "string" && tz ? tz : "America/Phoenix";
      const day = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }) : null);
      const appt = one(upd.appointment);
      const by = one(upd.by);
      const u = {
        status: upd.status,
        label: statusLabel(upd.status),
        previous: upd.previous_status && upd.previous_status !== upd.status ? statusLabel(upd.previous_status) : null,
        by: by ? fullName(by) : null,
        at: new Date(upd.created_at).toLocaleString("en-US", { timeZone: zone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }),
        appointment: appt ? [day(appt.appt_date), appt.appt_time].filter(Boolean).join(" at ") : null,
        potential: upd.potential_premium,
        total: upd.total_premium,
        lines: (upd.sold_lines ?? []).map((l) => ({ label: lineLabel(l.line), premium: l.premium, carrier: l.carrier })),
        closedOn: day(upd.closed_on),
        note: upd.note,
      };
      // The lead sheet as the appointment emails have it; the update alone when the lead can't be read.
      const sheet = await loadLeadSheet(admin, leadId, null, { origin }).then((r) => r?.sheet ?? null).catch((err) => {
        console.error("[outbox] lead sheet", leadId, err?.message ?? err);
        return null;
      });
      return { u, sheet };
    })().catch((err) => {
      console.error("[outbox] update", leadId, err?.message ?? err);
      return null;
    }));
  }
  const got = await cache.get(key);
  return got ? renderUpdateEmail(got.u, got.sheet, origin ? `${origin}${m.link}` : null) : null;
}

/**
 * Who a reply to a queued email goes to (Sean, Dec 2026: replies to alerts@ came back as errors; "replies… from
 * clients need to come back to the sale rep that client is assigned to"): the Sales Rep of the client its lead or
 * appointment is for, found from its link; else nobody (the From address takes no mail).
 */
async function salesRepOf(admin, link, cache) {
  const appt = /[?&](?:update|a)=(\d+)/.exec(link ?? "")?.[1];
  const leadId = /^\/leads\/(\d+)/.exec(link ?? "")?.[1];
  const key = appt ? `a${appt}` : leadId ? `l${leadId}` : null;
  if (!key) return null;
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      let lead = leadId;
      if (appt) lead = (await admin.from("appointments").select("lead_id").eq("id", appt).maybeSingle()).data?.lead_id;
      if (!lead) return null;
      const { data } = await admin.from("leads")
        .select("project:projects!leads_project_id_fkey(company:companies(sales_rep:users!companies_sales_rep_id_fkey(first_name, last_name, email)))")
        .eq("id", lead).maybeSingle();
      const rep = one(one(one(data?.project)?.company)?.sales_rep);
      return rep?.email && !isReservedAddress(rep.email) ? { name: fullName(rep), address: rep.email } : null;
    })().catch(() => null));
  }
  return cache.get(key);
}

/** Send what is queued (up to 200); resolves to { sent, queued } or { sent: 0, error }. */
export async function flushOutbox(admin, origin) {
  if (!mailServer()) return { sent: 0, error: "No mail server is set" };
  const [{ data: queued, error }, { data: settings }] = await Promise.all([
    admin.from("email_outbox").select("id, kind, email, subject, body, link, created_at").is("sent_at", null).is("error", null).order("id").limit(200),
    admin.from("app_settings").select("key, value").in("key", ["mail", "organization"]),
  ]);
  if (error) return { sent: 0, error: error.message };
  const setting = (k) => settings?.find((x) => x.key === k)?.value ?? {};
  const from = setting("mail").from;
  if (!from) return { sent: 0, error: "No From address is set (Settings › Email)" };
  const org = setting("organization").name || "Signature Marketing";

  let sent = 0;
  const reps = new Map();
  const updates = new Map();
  for (const m of queued ?? []) {
    // Claimed first, so a second run at the same time does not send it again.
    const { data: mine } = await admin.from("email_outbox").update({ sent_at: new Date().toISOString() }).eq("id", m.id).is("sent_at", null).select("id");
    if (!mine?.length) continue;
    const url = m.link ? `${origin}${m.link}` : null;
    // An appointment update: the update and the lead sheet (Sean, Dec 2026), else as it was queued.
    const rich = m.kind === "appointment_update" ? await updateEmail(admin, m, origin, updates) : null;
    const text = rich?.text ?? `${m.body}${url ? `\n\n${BUTTON[m.kind] ?? "Open Lighthouse"}: ${url}` : ""}\n\n${org}`;
    const html = rich?.html ?? `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">
<p style="white-space:pre-line">${esc(m.body)}</p>
${url ? `<p><a href="${esc(url)}" style="display:inline-block;background:#0891b2;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px">${esc(BUTTON[m.kind] ?? "Open Lighthouse")}</a></p>` : ""}
<p style="color:#6b7280;font-size:13px">${esc(org)}</p></div>`;
    try {
      const rep = await salesRepOf(admin, m.link, reps);
      const replyTo = rep && rep.address.toLowerCase() !== String(m.email).toLowerCase() ? rep : undefined;
      await sendMail({ from: { name: org, address: from }, replyTo, to: m.email, subject: m.subject, text, html });
      sent += 1;
    } catch (err) {
      await admin.from("email_outbox").update({ sent_at: null, error: mailFailure(err).slice(0, 500) }).eq("id", m.id);
    }
  }
  return { sent, queued: queued?.length ?? 0 };
}

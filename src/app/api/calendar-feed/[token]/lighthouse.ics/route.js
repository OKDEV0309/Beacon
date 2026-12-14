import { appointmentSpan, subscriptionIcs } from "@/lib/appointment-links";
import { reminderEvent } from "@/lib/reminder-event";
import { publicOrigin } from "@/lib/origin";
import { addDays, todayIn } from "@/lib/dates";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const missing = (text, status = 404) =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" } });

// How far back and ahead the calendar reaches.
const PAST_DAYS = 30;
const AHEAD_DAYS = 180;
const one = (v) => (Array.isArray(v) ? v[0] : v);
const place = (l) => [l?.address, [l?.city, l?.state, l?.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;

/**
 * Lighthouse → Outlook (Sean, Dec 2026): a manager's or administrator's own Lighthouse calendar, for their calendar
 * program to subscribe to, no sign-in: the private link's token (calendar_subscriptions) says whose. The appointments
 * they set or follow up (as "My appointments" on the Calendar page has them, not the whole team's) and their call-back
 * reminders, from a month back to six months ahead. A link stopped or replaced, or an account no longer active, has nothing.
 */
export async function GET(request, { params }) {
  const { token } = await params;
  if (!/^[0-9a-f]{64}$/.test(token ?? "")) return missing("This calendar link is not valid.");
  const admin = createAdminClient();
  if (!admin) return missing("This calendar can't be shown right now.", 503);

  const { data: sub } = await admin.from("calendar_subscriptions")
    .select("user_id, user:users!calendar_subscriptions_user_id_fkey(id, role, status)").eq("token", token).maybeSingle();
  const user = one(sub?.user);
  if (!sub || !user || user.status !== "active" || user.role === "client") return missing("This calendar link has been stopped.");

  const { data: tz } = await admin.rpc("business_tz");
  const timeZone = tz || "America/Phoenix";
  const today = todayIn(timeZone);
  const origin = publicOrigin(request.headers);
  const uid = Number(user.id);

  const [appts, reminders] = await Promise.all([
    admin.from("appointments")
      .select(`id, appt_date, appt_time, duration_min, rep_name, confirmed_at, status:appointment_statuses(name),
        lead:leads(id, company_name, contact_name, phone, address, city, state, zip, project:projects!leads_project_id_fkey(company:companies(name)))`)
      .is("invalid_at", null).is("deleted_at", null)
      .or(`follow_up_user_id.eq.${uid},and(follow_up_user_id.is.null,user_id.eq.${uid})`)
      .gte("appt_date", addDays(today, -PAST_DAYS)).lte("appt_date", addDays(today, AHEAD_DAYS))
      .order("appt_date").limit(3000),
    admin.from("reminders")
      .select("id, remind_at, note, lead:leads(id, company_name, address, city, state, zip)")
      .eq("user_id", uid).gte("remind_at", new Date(Date.now() - PAST_DAYS * 86400000).toISOString())
      .lte("remind_at", new Date(Date.now() + AHEAD_DAYS * 86400000).toISOString())
      .order("remind_at").limit(3000),
  ]);
  if (appts.error || reminders.error) {
    console.error("[calendar feed]", appts.error?.message ?? reminders.error?.message);
    return missing("This calendar can't be shown right now.", 503);
  }

  const events = [];
  for (const a of appts.data ?? []) {
    const status = one(a.status)?.name ?? "Scheduled";
    if (["Cancelled", "Invalid"].includes(status)) continue;
    const span = appointmentSpan(a.appt_date, a.appt_time, a.duration_min, timeZone);
    if (!span) continue;
    const lead = one(a.lead);
    const client = one(one(lead?.project)?.company)?.name;
    events.push({
      uid: `appointment-${a.id}@lighthouse-crm`, ...span,
      title: `Appt: ${lead?.company_name ?? "an appointment"}${client ? ` (${client})` : ""}`,
      location: place(lead),
      details: [
        `Status: ${status}${a.confirmed_at ? " · confirmed" : ""}`,
        lead?.contact_name ? `Contact: ${lead.contact_name}` : null,
        lead?.phone ? `Phone: ${lead.phone}` : null,
        a.rep_name ? `Agent: ${a.rep_name}` : null,
        lead?.id ? `Open the lead: ${origin}/leads/${lead.id}` : null,
      ].filter(Boolean).join("\n"),
    });
  }
  for (const r of reminders.data ?? []) {
    const lead = one(r.lead);
    if (!lead) continue;
    events.push({ uid: `reminder-${r.id}@lighthouse-crm`, ...reminderEvent({ remindAt: r.remind_at, note: r.note, lead, origin }), free: true });
  }

  // When it was last read, for its owner to see it's working (not waited on).
  admin.from("calendar_subscriptions").update({ last_fetched_at: new Date().toISOString() }).eq("user_id", uid).then(() => {}, () => {});

  return new Response(subscriptionIcs(events, "Lighthouse"), {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": 'inline; filename="lighthouse.ics"',
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

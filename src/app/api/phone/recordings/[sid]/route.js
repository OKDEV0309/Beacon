import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/session";
import { canCall, twilioConfig } from "@/lib/server/twilio";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseRange } from "@/lib/http-range";
import { createClient } from "@/lib/supabase/server";
import { clientCallFeatures, clientSeesAppointment } from "@/features/texts/conversation";

export const dynamic = "force-dynamic";

/**
 * A recording kept in the Twilio account (a voicemail or a recorded call,
 * linked from its notification), played here for an administrator, or for the
 * person who recorded the call (phone_recordings): Twilio asks for the
 * account's own login to fetch one, which never leaves the server. A voicemail plays for the people of the
 * box it was left in, and those it was forwarded to, whatever their role (phone_voicemail_access). A client's people (Sean, Dec 2026): a call on a lead of theirs, when
 * their client has recordings.
 */
/** A voicemail left in their box, or forwarded to them (phone_voicemail_access). */
async function voicemailIsTheirs(me, sid) {
  const admin = createAdminClient();
  if (!admin) return false;
  const { data } = await admin.from("phone_voicemail_access").select("user_id").eq("recording_sid", sid).eq("user_id", me.id).maybeSingle();
  return Boolean(data);
}

export async function GET(request, { params }) {
  const me = await getCurrentUser();
  const { sid } = await params;
  if (!/^RE[0-9a-f]{32}$/i.test(sid)) return NextResponse.json({ error: "No such recording" }, { status: 404 });
  // Left for them or forwarded to them (Sean, Dec 2026: to "other managers, admins, clients, & agents"): theirs to
  // play, whatever their role.
  if (me?.status === "active" && (await voicemailIsTheirs(me, sid))) {
    // Played below.
  } else if (me?.role === "client") {
    if (me.status !== "active" || !(await clientMayPlay(me, sid))) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  } else if (!canCall(me)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  } else if (me.role !== "admin") {
    const admin = createAdminClient();
    const [{ data }, { data: left }] = admin
      ? await Promise.all([
        admin.from("phone_recordings").select("user_id").eq("recording_sid", sid).maybeSingle(),
        // A voicemail left in their box (Nov 2026): theirs to play.
        admin.from("phone_voicemail_access").select("user_id").eq("recording_sid", sid).eq("user_id", me.id).maybeSingle(),
      ])
      : [{ data: null }, { data: null }];
    if (data?.user_id !== me.id && !left) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const config = twilioConfig();
  if (!config) return NextResponse.json({ error: "Twilio is not set up on the server" }, { status: 503 });

  // Jumping to a point in it (Sean, Nov 2026: pressed further along, it went back to the start): a player asks for
  // the part from there on (a Range request), and gets just that (206), with the whole length and Accept-Ranges, so
  // it can go anywhere. Asked of Twilio as it is; if Twilio sends the whole file instead, the part is cut from it here.
  const range = request.headers.get("range");
  // TWILIO_API_URL only for the tests' stand-in, as twilioApi().
  const api = (process.env.TWILIO_API_URL?.trim() || "https://api.twilio.com").replace(/\/+$/, "");
  const res = await fetch(`${api}/2010-04-01/Accounts/${config.accountSid}/Recordings/${sid}.mp3`, {
    headers: { authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}`, ...(range ? { range } : {}) },
    cache: "no-store",
  });
  if (!res.ok) return NextResponse.json({ error: res.status === 404 ? "No such recording" : "Twilio could not send it" }, { status: res.status === 404 ? 404 : 502 });
  const base = {
    "content-type": "audio/mpeg",
    "content-disposition": `inline; filename="${sid}.mp3"`,
    "cache-control": "private, no-store",
    "accept-ranges": "bytes",
  };
  // Twilio sent the part asked for: passed on as it is.
  if (res.status === 206) {
    const headers = { ...base };
    for (const h of ["content-range", "content-length"]) if (res.headers.get(h)) headers[h] = res.headers.get(h);
    return new NextResponse(res.body, { status: 206, headers });
  }
  // The whole file: its length said, and the part asked for cut from it.
  const whole = Buffer.from(await res.arrayBuffer());
  const part = parseRange(range, whole.length);
  if (part === "unsatisfiable") {
    return new NextResponse(null, { status: 416, headers: { ...base, "content-range": `bytes */${whole.length}` } });
  }
  if (part) {
    const [start, end] = part;
    return new NextResponse(whole.subarray(start, end + 1), {
      status: 206,
      headers: { ...base, "content-range": `bytes ${start}-${end}/${whole.length}`, "content-length": String(end - start + 1) },
    });
  }
  return new NextResponse(whole, { headers: { ...base, "content-length": String(whole.length) } });
}

/** A client's person may play a recorded call: their client has recordings, and the call is on a lead they're shown. */
async function clientMayPlay(me, sid) {
  const admin = createAdminClient();
  if (!admin) return false;
  if (!(await clientCallFeatures(admin, me.company_id)).recordings) return false;
  const { data: rec } = await admin.from("phone_recordings").select("call_sid").eq("recording_sid", sid).maybeSingle();
  if (!rec?.call_sid) return false;
  // The call it was made on, or the call in it was taken on (the leg's own sid, or its parent's).
  const { data: legs } = await admin.from("phone_calls").select("lead_id").or(`call_sid.eq.${rec.call_sid},parent_sid.eq.${rec.call_sid}`).not("lead_id", "is", null).limit(5);
  const leads = [...new Set((legs ?? []).map((l) => l.lead_id))];
  if (!leads.length) return false;
  const supabase = await createClient();
  for (const leadId of leads) if (await clientSeesAppointment(supabase, leadId)) return true;
  return false;
}

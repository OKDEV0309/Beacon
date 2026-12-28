import { after, NextResponse } from "next/server";
import { appOrigin, publicOrigin } from "@/lib/origin";
import { emailVoicemail } from "@/lib/server/voicemail-email";
import { callClock, formatDial, searchDigits } from "@/lib/phone";
import { CALLS_ROLES, phoneSettings, twilioConfig } from "@/lib/server/twilio";
import { callableNumber, identityOf, twiml, userIdOf, validTwilioSignature, xml } from "@/lib/twilio-voice";
import { createAdminClient } from "@/lib/supabase/admin";
import { startCallTranscript } from "@/lib/server/call-transcripts";
import { fullName } from "@/lib/format";
import { DEFAULT_VOICEMAIL_GREETING, VOICE, boxParam, directoryMatches, extensionDigits, parseBox } from "@/lib/phone-lines";
import { boxPeople, callerIdFor, cellsOf, greetingFor, leadForCaller, lineById, lineOf, linePeople, lineSettings, managerFor, staffByExtension } from "@/lib/server/phone-lines";

export const dynamic = "force-dynamic";

// How long a call coming in rings the staff before it goes to voicemail (Sean, Nov 2026: 25 seconds was
// too short, a longer ringtone heard only twice). The phone's own limit is longer still (phone.jsx, RING_MS).
const RING_SECONDS = 45;
// Someone whose browser fetched a calling token this recently has the phone open (tokens last 10 minutes).
const PRESENT_MS = 12 * 60 * 1000;
// Twilio rings at most ten browsers at once.
const MAX_RINGS = 10;
// Said first on every call while "Record every call" is on, with its notice (Settings → Call Recording).
const RECORDING_NOTICE = "This call may be recorded.";
// Said in the AI voice (Sean, Nov 2026: "Would it be an AI voice? If so, that would be cool").
const say = (text) => `<Say voice="${VOICE}">${xml(text)}</Say>`;
const play = (url) => `<Play>${xml(url)}</Play>`;
// A manager's extension rings them this long before their voicemail.
const EXTENSION_RING_SECONDS = 30;
// A call that rings someone's cell too rings at least this long: their answer, then "press 1", takes a while.
const CELL_RING_SECONDS = 40;
// How long a cell's "press 1 to take it" waits (a cell's own voicemail answering never presses it).
const SCREEN_SECONDS = 8;
// The longest a staff member's name in the directory is read out.
const NAME_MAX = 60;
const answer = (inner) => new NextResponse(twiml(inner), { headers: { "content-type": "text/xml; charset=utf-8" } });

/**
 * The phone's Twilio line, as Twilio asks what to do with a call (the TwiML
 * App's and the Twilio number's Voice URL; scripts/twilio-setup.mjs sets both):
 *
 *   a call from a browser (From "client:lh_42")   rings the number it asked for, from the Twilio number
 *   a call to the Twilio number                   rings everyone with the phone open, then voicemail
 *   ?step=after   the ring ended: voicemail unless someone answered
 *   ?step=left    a voicemail was left: the administrators are told, with a link to hear it
 *   ?step=status  how a call's leg to one person went (rang, answered, ended, for how long): Call Activity
 *   ?step=transcribed  Twilio's transcript of a voicemail, added to its notification
 *   ?step=recorded     a call recorded with the phone's Record button is ready (&user=, who pressed it):
 *                      kept, and they are told, with a player (app/api/phone/recording asks for this);
 *                      &auto=1, recorded by "Record every call": kept without telling them
 *   ?step=notice       said to the person called as they answer, before the call is put through:
 *                      "This call may be recorded" (Record every call, with its notice)
 *   ?step=screen       a cell rung for a call in has answered (&user=, whose; &line=, the line): "press 1 to take
 *                      it"; a cell's own voicemail never does, so the call goes on ringing the rest, then voicemail
 *   ?step=ext          an extension, or the first three letters of a last name, dialed on a managers' line (&line=)
 *   ?step=pick         which of several people with those letters (&line=, &d=, the letters)
 *
 * Only Twilio can ask: every request carries its signature, made with the account's Auth Token.
 */
export async function POST(request) {
  const config = twilioConfig();
  if (!config) return NextResponse.json({ error: "Twilio is not set up on the server" }, { status: 503 });

  let params = {};
  try {
    params = Object.fromEntries([...(await request.formData()).entries()].map(([k, v]) => [k, String(v)]));
  } catch {
    // No form: the signature below fails.
  }
  const here = new URL(request.url);
  const url = `${publicOrigin(request.headers)}${here.pathname}${here.search}`;
  if (!validTwilioSignature(config.authToken, url, params, request.headers.get("x-twilio-signature"))) {
    console.error("[twilio/voice] signature did not match", url);
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  if (params.AccountSid !== config.accountSid) return NextResponse.json({ error: "Not allowed" }, { status: 403 });

  const admin = createAdminClient();
  const step = here.searchParams.get("step");
  const self = (s) => `${here.pathname}?step=${s}`;
  // Where Twilio tells how each person's leg of a call went (it asks for the whole address): who, which way.
  // A cell's leg (&cell=1) is answered only once its "press 1" is pressed (step screen): its own voicemail picking
  // up isn't someone taking the call.
  const statusOf = (dir, userId, leadId = null, cell = false) =>
    ` statusCallback="${xml(`${publicOrigin(request.headers)}${self("status")}&dir=${dir}&user=${userId}${leadId ? `&lead=${leadId}` : ""}${cell ? "&cell=1" : ""}`)}" statusCallbackEvent="initiated ringing${cell ? "" : " answered"} completed" statusCallbackMethod="POST"`;
  // A person's phone in Lighthouse, ringing with the lead the caller is likely about (leadForCaller; Sean, Dec 2026): its
  // name pops up with the call, and the call (its recording too) is kept on that lead.
  const clientOf = (id, lead) => `<Client${statusOf("in", id, lead?.id)}><Identity>${xml(identityOf(id))}</Identity>${lead
    ? `<Parameter name="leadId" value="${lead.id}"/><Parameter name="leadName" value="${xml(lead.name)}"/>` : ""}</Client>`;
  const wholeIn = (lead) => new URLSearchParams(`dir=in${lead?.id ? `&lead=${lead.id}` : ""}`);

  // A voicemail's words, once Twilio has transcribed them (it can for one up to two minutes long).
  if (step === "notice") return answer(say(RECORDING_NOTICE));
  if (step === "transcribed") {
    const text = String(params.TranscriptionText ?? "").trim();
    if (admin && params.TranscriptionStatus === "completed" && text && /^RE[0-9a-f]{32}$/i.test(params.RecordingSid ?? "")) {
      const { error } = await admin.rpc("phone_voicemail_transcript", { p_recording: params.RecordingSid, p_text: text.slice(0, 4000) });
      if (error) console.error("[twilio/voice] transcript", error.message);
    }
    return new NextResponse(null, { status: 204 });
  }
  if (step === "recorded") {
    await tellOfRecording(admin, params, here.searchParams, publicOrigin(request.headers));
    return new NextResponse(null, { status: 204 });
  }
  if (step === "status") {
    // A cell that ended without "press 1": not answered (its voicemail, at most), however long it was on.
    const unanswered = here.searchParams.get("cell") === "1" && params.CallStatus === "completed" && !(await answeredLeg(admin, params.CallSid));
    await logLeg(admin, unanswered ? { ...params, CallStatus: "no-answer", CallDuration: "0" } : params, here.searchParams);
    // Taken by someone ringing with a lead of their own (leadForCaller: the one they called that number on): the call
    // in, as a whole, is on that lead, so its Conversation shows it answered, with its recording.
    const lead = here.searchParams.get("lead");
    if (admin && here.searchParams.get("dir") === "in" && params.CallStatus === "in-progress" && /^[1-9]\d{0,17}$/.test(lead ?? "")
      && /^CA[0-9a-f]{32}$/i.test(params.ParentCallSid ?? "")) {
      const { error } = await admin.rpc("phone_call_taken_lead", { p_parent: params.ParentCallSid, p_lead: Number(lead) });
      if (error) console.error("[twilio/voice] call's lead", error.message);
    }
    return new NextResponse(null, { status: 204 });
  }
  if (step === "screen") {
    // A cell answered: 1 puts the call through (an empty answer bridges it); anything else, or nothing, hangs up its
    // leg, and the call rings on for the rest.
    const user = here.searchParams.get("user") ?? "";
    if (here.searchParams.get("got") === "1") {
      if (String(params.Digits ?? "") !== "1") return answer("<Hangup/>");
      await logLeg(admin, { ...params, CallStatus: "in-progress", CallDuration: "0" }, new URLSearchParams({ dir: "in", user }));
      return answer("");
    }
    // The line by its id (a name in the address wouldn't sign the same: Next rewrites its %20 as +).
    const lineId = Number(here.searchParams.get("line"));
    const on = Number.isInteger(lineId) && lineId > 0 ? await lineById(admin, lineId) : null;
    const label = String(on?.label ?? "").trim().slice(0, NAME_MAX);
    const action = `${here.pathname}?step=screen&got=1&user=${encodeURIComponent(user)}`;
    const ask = say(`${label ? `Incoming call for ${label}.` : "Incoming Lighthouse call."} Press 1 to take it.`);
    return answer(`<Gather input="dtmf" numDigits="1" timeout="${SCREEN_SECONDS}" action="${xml(action)}" method="POST">${ask}${ask}</Gather><Hangup/>`);
  }
  // Whose voicemail the call is for (Sean, Nov 2026): a manager's, a line's, the general one; none, the admins'.
  const box = parseBox(here.searchParams.get("box"));
  const boxed = (s, b = box) => `${self(s)}${b ? `&box=${boxParam(b)}` : ""}`;
  const toVoicemail = async (b) => answer(await voicemail(admin, b, boxed("left", b), `${publicOrigin(request.headers)}${self("transcribed")}`));
  if (step === "after") {
    // The call in, as a whole: answered by someone, or not (Call Activity counts it missed when it rang no one).
    await logLeg(admin, { ...params, CallStatus: params.DialCallStatus === "completed" ? "completed" : "no-answer", CallDuration: "0" }, new URLSearchParams("dir=in"), { whole: true });
    return params.DialCallStatus === "completed" ? answer("<Hangup/>") : toVoicemail(box);
  }
  if (step === "left") {
    await tellOfVoicemail(admin, params, publicOrigin(request.headers), box, appOrigin(request.headers));
    return answer("<Hangup/>");
  }

  /**
   * Ring these people where they have the phone open, and on their cells where they have Ring my cell on (Sean,
   * Dec 2026); nobody to ring, the box's voicemail. `via`: the line's id, as a cell's "press 1" names it; `before`: said
   * first ("Connecting you to…").
   */
  const ringThem = async (ids, b, seconds = RING_SECONDS, { via = null, before = "" } = {}) => {
    const ring = admin && ids.length ? (await presentStaff(admin)).filter((id) => ids.includes(id)) : [];
    const cells = admin && ids.length ? (await cellsOf(admin, ids)).slice(0, Math.max(0, MAX_RINGS - ring.length)) : [];
    const anyone = ring.length + cells.length > 0;
    const leads = anyone ? await leadForCaller(admin, params.From, [...ring, ...cells.map((c) => c.id)]) : { byUser: new Map(), any: null };
    await logLeg(admin, { ...params, CallStatus: anyone ? "initiated" : "no-answer", CallDuration: "0" }, wholeIn(leads.any), { whole: true });
    if (!anyone) return toVoicemail(b);
    const clients = ring.map((id) => clientOf(id, leads.byUser.get(id))).join("");
    const screen = (id) => `${publicOrigin(request.headers)}${self("screen")}&user=${id}${via ? `&line=${via}` : ""}`;
    const numbers = cells.map((c) => `<Number url="${xml(screen(c.id))}" method="POST"${statusOf("in", c.id, leads.byUser.get(c.id)?.id, true)}>${xml(c.number)}</Number>`).join("");
    const { notice } = await phoneSettings(admin);
    const timeout = cells.length ? Math.max(seconds, CELL_RING_SECONDS) : seconds;
    return answer(`${notice ? say(RECORDING_NOTICE) : ""}${before}<Dial timeout="${timeout}" answerOnBridge="true" action="${xml(boxed("after", b))}" method="POST">${clients}${numbers}</Dial>`);
  };
  /**
   * A managers' line: its own greeting (Sean, Dec 2026: Signature Marketing's), else the shared one, waiting for an
   * extension or a name's first three letters (# or a pause ends it). `again`: said after a wrong one.
   */
  const attendant = async (on, again = "") => {
    const greeting = String(on?.greeting ?? "").trim() || (await lineSettings(admin)).attendantGreeting;
    // Call Activity has the call from its start; an extension's ring, or the voicemail, says how it went.
    if (!again) await logLeg(admin, { ...params, CallStatus: "initiated", CallDuration: "0" }, new URLSearchParams("dir=in"), { whole: true });
    const next = `${self("ext")}${on?.id ? `&line=${on.id}` : ""}${again ? "&try=2" : ""}`;
    return answer(`<Gather input="dtmf" timeout="5" finishOnKey="#" actionOnEmptyResult="true" action="${xml(next)}" method="POST">${again ? say(again) : ""}${say(greeting)}</Gather>`);
  };
  /** Nobody rung: a box's voicemail, the call counted missed. */
  const missed = async (b) => {
    await logLeg(admin, { ...params, CallStatus: "no-answer", CallDuration: "0" }, new URLSearchParams("dir=in"), { whole: true });
    return toVoicemail(b);
  };
  const named = (p) => `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim().slice(0, NAME_MAX) || "them";
  if (step === "ext" || step === "pick") {
    const digits = String(params.Digits ?? "").replace(/\D/g, "");
    const lineId = Number(here.searchParams.get("line"));
    const on = Number.isInteger(lineId) && lineId > 0 ? await lineById(admin, lineId) : null;
    const people = on?.kind === "attendant" ? await linePeople(admin, on) : [];
    if (people.length) {
      // A line with its own people (Signature Marketing: Sean and Mike): only their extensions, and a directory of
      // them by the first three letters of their last name. Nothing dialed, or still nothing right: their voicemail.
      const box = { kind: "line", id: on.id };
      const ringOne = (p, before = "") => ringThem([p.id], { kind: "user", id: p.id }, EXTENSION_RING_SECONDS, { via: on.id, before });
      if (step === "pick") {
        const matches = directoryMatches(people, here.searchParams.get("d"));
        const p = matches[Number(digits) - 1];
        return p && digits.length === 1 ? ringOne(p, say(`Connecting you to ${named(p)}.`)) : missed(box);
      }
      if (!digits) return missed(box);
      const ext = extensionDigits(digits);
      const byExt = ext ? people.filter((p) => extensionDigits(p.phone_ext) === ext) : [];
      if (byExt.length === 1) return ringOne(byExt[0]);
      const matches = directoryMatches(people, digits);
      if (matches.length === 1) return ringOne(matches[0], say(`Connecting you to ${named(matches[0])}.`));
      if (matches.length > 1) {
        const choices = matches.slice(0, 9).map((p, i) => `For ${named(p)}, press ${i + 1}.`).join(" ");
        const action = `${self("pick")}&line=${on.id}&d=${digits}`;
        return answer(`<Gather input="dtmf" numDigits="1" timeout="6" actionOnEmptyResult="true" action="${xml(action)}" method="POST">${say(choices)}</Gather>`);
      }
      if (here.searchParams.get("try") !== "2") return attendant(on, "Sorry, no one has that extension or name.");
      return missed(box);
    }
    // Any other managers' line: an extension dialed, that manager rings, then their voicemail. None: the caller's
    // manager (managerFor: who last called them, or last worked their lead) rings, then their voicemail; no match, the
    // general voicemail (Sean, Dec 2026). A wrong one: once more.
    const theirs = async () => {
      const mine = await managerFor(admin, params.From);
      return mine ? ringThem([mine], { kind: "user", id: mine }, RING_SECONDS, { via: on?.id }) : missed({ kind: "general", id: null });
    };
    if (!digits || step === "pick") return theirs();
    const who = await staffByExtension(admin, digits);
    if (who) return ringThem([who], { kind: "user", id: who }, EXTENSION_RING_SECONDS, { via: on?.id });
    if (here.searchParams.get("try") !== "2") return attendant(on, "Sorry, that extension is not in service.");
    return theirs();
  }

  // A call from a browser: someone with the phone, still allowed it, to a number Lighthouse may call.
  if (String(params.From).startsWith("client:")) {
    const userId = userIdOf(params.From);
    const { data: caller } = userId && admin ? await admin.from("users").select("role, status").eq("id", userId).maybeSingle() : { data: null };
    if (!caller || !CALLS_ROLES.includes(caller.role) || caller.status !== "active") {
      return answer(`${say("This account cannot make calls.")}<Hangup/>`);
    }
    const to = callableNumber(params.To);
    if (!to) return answer(`${say("This number cannot be called from Lighthouse.")}<Hangup/>`);
    const tones = to.tones ? ` sendDigits="${xml(to.tones)}"` : "";
    // Every call recorded, with its notice: said to them as they answer, before they are put through.
    const { notice } = await phoneSettings(admin);
    const told = notice ? ` url="${xml(`${publicOrigin(request.headers)}${self("notice")}`)}" method="POST"` : "";
    // The lead it is made from (the phone sends it): the call, and its recording, are on that lead alone.
    const leadId = /^[1-9]\d{0,17}$/.test(params.Lead ?? "") ? Number(params.Lead) : null;
    // The caller ID (Sean, Nov 2026): the one picked in the phone, else the local line in the project's area code.
    // A number on no lead, dialed with a lead sheet open: that lead's area code (Dec 2026), the call still kept with none.
    const areaLead = /^[1-9]\d{0,17}$/.test(params.AreaLead ?? "") ? Number(params.AreaLead) : null;
    const from = await callerIdFor(admin, { requested: params.CallerId, leadId: leadId ?? areaLead, fallback: config.callerId });
    return answer(`<Dial callerId="${xml(from.number)}" answerOnBridge="true"><Number${tones}${told}${statusOf("out", userId, leadId)}>${xml(to.number)}</Number></Dial>`);
  }

  // A call to one of the lines (Sean, Nov 2026): the managers' line answers with its greeting; a line for chosen
  // people rings them; a local caller ID called back rings the caller's manager (managerFor: who last called that number,
  // else who last worked the lead it's on; Sean, Dec 2026), else the greeting.
  const line = await lineOf(admin, params.To);
  if (line?.kind === "attendant") return attendant(line);
  if (line?.kind === "main") return ringThem(line.ring_user_ids ?? [], { kind: "line", id: line.id }, RING_SECONDS, { via: line.id });
  if (line?.kind === "local") {
    const last = await managerFor(admin, params.From);
    return last ? ringThem([last], { kind: "user", id: last }, RING_SECONDS, { via: line.id }) : attendant(null);
  }

  // A number not listed (the one Twilio number before the lines): everyone with the phone open rings, else voicemail.
  const ring = admin ? await presentStaff(admin) : [];
  const leads = ring.length ? await leadForCaller(admin, params.From, ring) : { byUser: new Map(), any: null };
  await logLeg(admin, { ...params, CallStatus: ring.length ? "initiated" : "no-answer", CallDuration: "0" }, wholeIn(leads.any), { whole: true });
  if (!ring.length) return toVoicemail(null);
  const clients = ring.map((id) => clientOf(id, leads.byUser.get(id))).join("");
  // Every call recorded, with its notice: the caller hears it before it rings.
  const { notice } = await phoneSettings(admin);
  return answer(`${notice ? say(RECORDING_NOTICE) : ""}<Dial timeout="${RING_SECONDS}" answerOnBridge="true" action="${xml(self("after"))}" method="POST">${clients}</Dial>`);
}

/**
 * Call Activity's record of a leg (phone_calls): a person's (?user=) call out or in (?dir=), or with
 * `whole`, a call in itself, no one's, which counts as missed when it rang nobody.
 */
async function logLeg(admin, params, query, { whole = false } = {}) {
  const dir = query.get("dir");
  const user = whole ? null : /^[1-9]\d{0,17}$/.test(query.get("user") ?? "") ? Number(query.get("user")) : null;
  if (!admin || !/^CA[0-9a-f]{32}$/i.test(params.CallSid ?? "") || !["out", "in"].includes(dir) || (!whole && !user)) return;
  const { error } = await admin.rpc("phone_call_event", {
    p_sid: params.CallSid,
    p_parent: whole ? params.CallSid : params.ParentCallSid || null,
    p_user: user,
    p_direction: dir,
    p_number: (dir === "out" ? params.To : params.From) || null,
    p_status: String(params.CallStatus ?? "").slice(0, 20) || "initiated",
    p_duration: Number.parseInt(params.CallDuration, 10) || 0,
    p_lead: /^[1-9]\d{0,17}$/.test(query.get("lead") ?? "") ? Number(query.get("lead")) : null,
  });
  if (error) console.error("[twilio/voice] call activity", error.message);
}

/** Whether a leg was answered (a cell's: its "press 1" was pressed, step screen). */
async function answeredLeg(admin, sid) {
  if (!admin || !/^CA[0-9a-f]{32}$/i.test(sid ?? "")) return false;
  const { data } = await admin.from("phone_calls").select("answered_at").eq("call_sid", sid).maybeSingle();
  return Boolean(data?.answered_at);
}

/**
 * A box's greeting (a manager's own, recorded or in the AI voice; else the usual one), and up to three minutes of
 * message; # or silence ends it. Twilio writes out its words (`transcribed`, an address).
 */
async function voicemail(admin, box, action, transcribed) {
  const greeting = await greetingFor(admin, box, { say, play, fallback: DEFAULT_VOICEMAIL_GREETING });
  return `${greeting}<Record maxLength="180" timeout="6" finishOnKey="#" playBeep="true" trim="trim-silence" action="${xml(action)}" method="POST" transcribe="true" transcribeCallback="${xml(transcribed)}"/>${say("We did not get a message. Goodbye.")}<Hangup/>`;
}

/** The staff with the phone open now, the most recently seen first (at most MAX_RINGS). */
async function presentStaff(admin) {
  const { data, error } = await admin
    .from("phone_presence")
    .select("user_id, seen_at, user:users!inner(role, status)")
    .gte("seen_at", new Date(Date.now() - PRESENT_MS).toISOString())
    .in("user.role", CALLS_ROLES)
    .eq("user.status", "active")
    .order("seen_at", { ascending: false })
    .limit(MAX_RINGS);
  if (error) console.error("[twilio/voice] presence", error.message);
  return (data ?? []).map((p) => p.user_id);
}

/**
 * A call recorded and done (Twilio's recording status, completed): kept on phone_recordings, and the
 * person who recorded it told, with the other number, the lead when it is one's, and how long.
 */
async function tellOfRecording(admin, params, query, origin) {
  const sid = params.RecordingSid;
  const secs = Number(params.RecordingDuration) || 0;
  const user = /^[1-9]\d{0,17}$/.test(query.get("user") ?? "") ? Number(query.get("user")) : null;
  if (!admin || params.RecordingStatus !== "completed" || !/^RE[0-9a-f]{32}$/i.test(sid ?? "") || !/^CA[0-9a-f]{32}$/i.test(params.CallSid ?? "") || !user || secs < 1) return;

  // The other end: Call Activity's leg of this call (a call out's leg is the browser's call's child; a call in's, the browser's own).
  const { data: legs } = await admin
    .from("phone_calls")
    .select("number, lead_id")
    .or(`call_sid.eq.${params.CallSid},parent_sid.eq.${params.CallSid}`)
    .not("number", "is", null)
    .not("number", "like", "client:%")
    .order("lead_id", { ascending: true, nullsFirst: false })
    .limit(1);
  const digits = searchDigits(legs?.[0]?.number);
  // The lead the call is on (Sean, Nov 2026: never another lead with the same number); none, nobody's.
  const leadId = legs?.[0]?.lead_id ?? null;
  const { data: lead } = leadId
    ? await admin.from("leads").select("id, company_name, contact_name").is("deleted_at", null).eq("id", leadId).maybeSingle()
    : { data: null };
  const other = digits ? formatDial(digits) : "a caller";
  const body = [
    lead ? `${lead.company_name}${lead.contact_name ? ` · ${lead.contact_name}` : ""}` : null,
    `${callClock(secs * 1000)} long`,
    `Listen: ${origin}/api/phone/recordings/${sid}`,
  ].filter(Boolean).join("\n");
  // Recorded by "Record every call" (&auto=1): kept without a notification (there would be one for every call).
  const quiet = query.get("auto") === "1";
  const { data: fresh, error } = await admin.rpc("phone_recording_saved", {
    p_sid: sid, p_call: params.CallSid, p_user: user, p_number: digits || null, p_seconds: secs, p_lead: lead?.id ?? null,
    p_title: quiet ? null : `Recorded call with ${other}`, p_body: body, p_link: lead ? `/leads/${lead.id}` : null,
  });
  if (error) return console.error("[twilio/voice] call recording", error.message);
  // New: transcribed (Nov 2026), after Twilio has its answer.
  if (fresh) {
    after(async () => {
      const { data: who } = await admin.from("users").select("*").eq("id", user).maybeSingle();
      // Not for someone whose calls an administrator has said aren't recorded and transcribed (Sean, Dec 2026).
      if (who?.record_calls === false) return;
      // Nor while transcribing is turned off for everyone (Settings › Call Recording; Sean, Dec 2026).
      if (!(await phoneSettings(admin)).transcribe) return;
      await startCallTranscript(admin, { recordingSid: sid, callerName: fullName(who) || null });
    });
  }
}

/**
 * A voicemail left: a notification (pushed to their desktop too) to its box's people (Sean, Nov 2026: a manager's
 * own; the general voicemail's 1-2 people, "the voicemails have been coming to my inbox… which I don't want
 * anymore"; a line's), who may play it; else each administrator. It names the lead when the number is one's.
 */
async function tellOfVoicemail(admin, params, origin, box = null, app = origin) {
  const sid = params.RecordingSid;
  const secs = Number(params.RecordingDuration) || 0;
  if (!admin || !/^RE[0-9a-f]{32}$/i.test(sid ?? "") || secs < 1) return;

  const digits = searchDigits(params.From);
  const { data: lead } = digits
    ? await admin.from("leads").select("id, company_name, contact_name").is("deleted_at", null).ilike("search_text", `%${digits}%`).limit(1).maybeSingle()
    : { data: null };
  const from = digits ? formatDial(digits) : params.From || "an unknown number";
  const body = [
    lead ? `${lead.company_name}${lead.contact_name ? ` · ${lead.contact_name}` : ""}` : null,
    `${callClock(secs * 1000)} long`,
    `Listen: ${origin}/api/phone/recordings/${sid}`,
  ].filter(Boolean).join("\n");
  const title = `${box?.kind === "general" ? "General voicemail" : "Voicemail"} from ${from}`;
  const people = await boxPeople(admin, box);
  const { error } = await admin.rpc("phone_voicemail_notice_to", {
    p_users: people, p_sid: sid, p_title: title, p_body: body, p_link: lead ? `/leads/${lead.id}` : null,
  });
  if (error) {
    console.error("[twilio/voice] voicemail notice", error.message);
    return;
  }
  // By email too, the recording attached (Sean, Dec 2026), once Twilio has its answer: to the same people as the
  // notice (phone_voicemail_notice_to: the box's, else the administrators).
  const createdAt = new Date().toISOString();
  after(async () => {
    const to = await voicemailPeople(admin, people);
    await emailVoicemail(admin, { notice: { title, body, created_at: createdAt }, to, origin: app, leftFor: await boxName(admin, box) });
  });
}

/** Who a voicemail's notice went to (as phone_voicemail_notice_to): the box's active people, else the administrators. */
async function voicemailPeople(admin, people) {
  const active = async (q) => ((await q).data ?? []).map((u) => u.id);
  const theirs = people?.length
    ? await active(admin.from("users").select("id").in("id", people).eq("status", "active").is("deleted_at", null))
    : [];
  return theirs.length ? theirs : active(admin.from("users").select("id").eq("role", "admin").eq("status", "active").is("deleted_at", null));
}

/** Who a voicemail was left for, as its email says it: "Mike Preston", "the general voicemail", "the Insurance Office line". */
async function boxName(admin, box) {
  if (box?.kind === "general") return "the general voicemail";
  if (box?.kind === "user") {
    const { data } = await admin.from("users").select("first_name, last_name, email").eq("id", box.id).maybeSingle();
    return data ? fullName(data) : null;
  }
  if (box?.kind === "line") {
    const { data } = await admin.from("phone_lines").select("label").eq("id", box.id).maybeSingle();
    return data?.label ? `the ${data.label} line` : null;
  }
  return null;
}

/**
 * The phone lines (Sean, Nov 2026), as Twilio meets them: the voice webhook answered with signed requests.
 *
 *   The managers' line   its greeting, waiting for an extension; an extension rings that manager (where they have
 *                        the phone open), then their voicemail: their own recording, their words in the AI voice,
 *                        or the usual greeting with their name; a wrong one gets one more try; none dialed, the
 *                        general voicemail, whose notice goes to the people chosen for it, not the administrators
 *   A chosen people line rings them (Signature Marketing: Sean and Mike), then their voicemail
 *   A managers' line of its own (Sean, Dec 2026: Signature Marketing's toll-free): its own greeting; only its
 *                        people's extensions, or the first three letters of their last name; nothing dialed, or
 *                        nothing right twice, their voicemail
 *   Ring my cell         on: calls to them ring their cell too, "press 1 to take it"; off: Lighthouse only
 *   A local caller ID    called back: rings the manager who last called that number
 *   Calls out            go out from the local line in the project's area code, or the one picked in the phone
 *   A voicemail          plays for the people it was left for
 *
 * Needs the app started with stand-in Twilio keys (calls never reach Twilio):
 *   TWILIO_ACCOUNT_SID=AC11111111111111111111111111111111 TWILIO_AUTH_TOKEN=phone-lines-test-token
 *   TWILIO_API_KEY=SK11111111111111111111111111111111 TWILIO_API_SECRET=secret
 *   TWILIO_TWIML_APP_SID=AP11111111111111111111111111111111 TWILIO_CALLER_ID=+16025550199
 * Removes what it made.
 *
 *   node tests/e2e/phone-lines.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";
import { APP_URL, SERVICE_ROLE_KEY, SUPABASE_URL } from "../support/env.mjs";
import { twilioSignature } from "../../src/lib/twilio-voice.js";

const ACCOUNT = process.env.TEST_TWILIO_ACCOUNT_SID ?? "AC11111111111111111111111111111111";
const TOKEN = process.env.TEST_TWILIO_AUTH_TOKEN ?? "phone-lines-test-token";
const DARCY = 1, SEAN = 2, MIKE = 3, RACHEL = 4;
const ATTENDANT = "+18885550101", MAIN = "+18885550102", LOCAL = "+17155550103", SIGNATURE = "+18885550104";
const MIKE_CELL = "+14145550123";
const SIG_GREETING = "You have reached Signature Marketing, if you know the party you want to reach, please enter their extension now.";
const TAG = `PL-TEST ${Date.now()}`;
const CALL = () => `CA${[...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
// The voicemails it leaves, to take their notices off after.
const recs = [];
const REC = () => {
  const sid = `RE${[...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  recs.push(sid);
  return sid;
};

/** Ask the webhook as Twilio does: signed with the account's Auth Token. */
async function twilio(query, params) {
  const url = `${APP_URL}/api/twilio/voice${query}`;
  const body = { AccountSid: ACCOUNT, ...params };
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, url, body) }, body: new URLSearchParams(body) });
  return { status: res.status, text: await res.text() };
}

const before = sql(`select coalesce(value::text, '') from public.app_settings where key = 'phone'`);
const exts = sql(`select coalesce(json_agg(json_build_object('id', id, 'ext', phone_ext, 'g', voicemail_greeting, 'p', voicemail_audio_path, 'r', voicemail_use_recording, 'rc', ring_cell, 'cn', cell_number)), '[]') from public.users where id in (${SEAN}, ${MIKE}, ${RACHEL})`);
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Co`)}) returning id`));
const project = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, phone) values (${lit(`${TAG} Appts`)}, ${company},
  (select id from public.project_types where code = 'APPT'), 1, '(715) 834-2200') returning id`));
const lead = Number(sql(`insert into public.leads (company_name, project_id, stage, phone) values (${lit(`${TAG} Lead`)}, ${project}, 'appt', '715-555-7777') returning id`));
// A DB dev project tied to it, keeping an old phone of its own: its Project Info is the appointment project's (715).
const feeder = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, phone, appt_project_id) values (${lit(`${TAG} DBDev`)}, ${company},
  (select id from public.project_types where code = 'DBDV'), 1, '(920) 555-0100', ${project}) returning id`));
const feederLead = Number(sql(`insert into public.leads (company_name, project_id, phone) values (${lit(`${TAG} Feeder Lead`)}, ${feeder}, '715-555-7778') returning id`));
const workedLeads = [];
const greetingPath = `${RACHEL}/${Date.now()}.wav`;

try {
  // The lines; Sean x7101 and Mike x7102, Rachel x7103 with her own recording; the general voicemail to Mike.
  sql(`delete from public.phone_lines where number in ('${ATTENDANT}', '${MAIN}', '${LOCAL}', '${SIGNATURE}')`);
  const attendantId = Number(sql(`insert into public.phone_lines (number, kind, label) values ('${ATTENDANT}', 'attendant', 'Managers') returning id`));
  const sigId = Number(sql(`insert into public.phone_lines (number, kind, label, greeting, ring_user_ids) values ('${SIGNATURE}', 'attendant', 'Signature Marketing', ${lit(SIG_GREETING)}, array[${SEAN}, ${MIKE}]::bigint[]) returning id`));
  sql(`update public.users set ring_cell = false, cell_number = null where id in (${SEAN}, ${MIKE}, ${RACHEL})`);
  const mainId = Number(sql(`insert into public.phone_lines (number, kind, label, ring_user_ids) values ('${MAIN}', 'main', 'Signature Marketing', array[${SEAN}, ${MIKE}]::bigint[]) returning id`));
  sql(`insert into public.phone_lines (number, kind, label) values ('${LOCAL}', 'local', 'Eau Claire, WI')`);
  sql(`update public.users set phone_ext = null where phone_ext in ('7101', '7102', '7103')`);
  sql(`update public.users set phone_ext = '7101', voicemail_greeting = null, voicemail_use_recording = false where id = ${SEAN}`);
  sql(`update public.users set phone_ext = '7102', voicemail_greeting = 'Mike here, leave it at the beep.', voicemail_use_recording = false where id = ${MIKE}`);
  sql(`update public.users set phone_ext = '7103', voicemail_audio_path = ${lit(greetingPath)}, voicemail_use_recording = true where id = ${RACHEL}`);
  sql(`insert into public.app_settings (key, value) values ('phone', jsonb_build_object('general_voicemail_users', jsonb_build_array(${MIKE})))
    on conflict (key) do update set value = coalesce(public.app_settings.value, '{}'::jsonb) || jsonb_build_object('general_voicemail_users', jsonb_build_array(${MIKE}), 'attendant_greeting', null)`);
  // Sean has the phone open; Mike and Rachel don't.
  sql(`delete from public.phone_presence where user_id in (${SEAN}, ${MIKE}, ${RACHEL})`);
  sql(`insert into public.phone_presence (user_id, seen_at) values (${SEAN}, now())`);
  // Rachel's own greeting, a WAV in the bucket.
  const up = await fetch(`${SUPABASE_URL}/storage/v1/object/voicemail-greetings/${greetingPath}`, {
    method: "POST", headers: { authorization: `Bearer ${SERVICE_ROLE_KEY}`, "content-type": "audio/wav" }, body: new Uint8Array(64) });
  if (!up.ok) throw new Error(`greeting upload: ${up.status} ${await up.text()}`);

  section("The managers' line");
  const first = await twilio("", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT });
  if (first.status === 503) throw new Error("Start the app with the stand-in Twilio keys (see the top of this file).");
  check("answers with the insurance office greeting, waiting for an extension", first.text.includes(`action="/api/twilio/voice?step=ext&amp;line=${attendantId}"`) && /Thank you for calling the insurance office/.test(first.text), first.text);
  check("…in the AI voice", /voice="Polly\.Joanna-Neural"/.test(first.text));
  const sean = await twilio("?step=ext", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT, Digits: "7101" });
  check("an extension rings that manager where they have the phone open", sean.text.includes(`<Client`) && sean.text.includes("<Identity>lh_2</Identity>") && /timeout="30"/.test(sean.text)
    && sean.text.includes("step=after&amp;box=user-2"), sean.text);
  const mike = await twilio("?step=ext", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT, Digits: "7102" });
  check("…not there: straight to their voicemail, their words in the AI voice", mike.text.includes("Mike here, leave it at the beep.") && /<Record[^>]*box=user-3/.test(mike.text), mike.text);
  const missed = await twilio("?step=after&box=user-2", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT, DialCallStatus: "no-answer" });
  check("…unanswered: their voicemail, the usual greeting with their name", missed.text.includes("You&apos;ve reached Sean.") && /<Record[^>]*box=user-2/.test(missed.text), missed.text);
  const rachel = await twilio("?step=ext", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT, Digits: "7103" });
  check("…their own recording, played", /<Play>https?:\/\/[^<]*voicemail-greetings[^<]*<\/Play>/.test(rachel.text), rachel.text);
  const wrong = await twilio("?step=ext", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT, Digits: "9999" });
  check("a wrong extension: said so, and one more try", wrong.text.includes("that extension is not in service") && wrong.text.includes("step=ext&amp;try=2"), wrong.text);
  const wrongAgain = await twilio("?step=ext&try=2", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT, Digits: "9999" });
  check("…wrong again: the general voicemail", /<Record[^>]*box=general/.test(wrongAgain.text), wrongAgain.text);
  const none = await twilio("?step=ext", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT, Digits: "" });
  check("no extension dialed: the general voicemail", /<Record[^>]*box=general/.test(none.text) && none.text.includes("Sorry, no one can take your call"), none.text);

  section("The general voicemail goes to the people chosen, not the administrators");
  const sid = REC();
  const left = await twilio("?step=left&box=general", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT, RecordingSid: sid, RecordingDuration: "12" });
  const told = (who) => Number(sql(`select count(*) from public.notifications where user_id = ${who} and body like ${lit(`%${sid}%`)}`));
  check("Mike is told, with the voicemail to play", left.status === 200 && told(MIKE) === 1 && sql(`select count(*) from public.phone_voicemail_access where recording_sid = '${sid}' and user_id = ${MIKE}`) === "1",
    `${left.status} mike=${told(MIKE)}`);
  check("…titled General voicemail", sql(`select title from public.notifications where user_id = ${MIKE} and body like ${lit(`%${sid}%`)}`).startsWith("General voicemail from"));
  check("…and the administrators aren't", told(DARCY) === 0);
  const own = REC();
  await twilio("?step=left&box=user-3", { CallSid: CALL(), From: "+14145550001", To: ATTENDANT, RecordingSid: own, RecordingDuration: "9" });
  check("a manager's voicemail: to them alone", Number(sql(`select count(*) from public.notifications where body like ${lit(`%${own}%`)}`)) === 1
    && Number(sql(`select count(*) from public.notifications where user_id = ${MIKE} and body like ${lit(`%${own}%`)}`)) === 1);

  section("A line for chosen people (Signature Marketing)");
  const main = await twilio("", { CallSid: CALL(), From: "+14145550002", To: MAIN });
  check("rings those of them with the phone open", main.text.includes("<Identity>lh_2</Identity>") && !main.text.includes("<Identity>lh_3</Identity>") && main.text.includes(`box=line-${mainId}`), main.text);
  sql(`delete from public.phone_presence where user_id = ${SEAN}`);
  const mainNone = await twilio("", { CallSid: CALL(), From: "+14145550002", To: MAIN });
  check("…nobody there: its voicemail, which goes to them", new RegExp(`<Record[^>]*box=line-${mainId}`).test(mainNone.text), mainNone.text);
  const lineVm = REC();
  await twilio(`?step=left&box=line-${mainId}`, { CallSid: CALL(), From: "+14145550002", To: MAIN, RecordingSid: lineVm, RecordingDuration: "5" });
  check("…to Sean and Mike", sql(`select string_agg(user_id::text, ',' order by user_id) from public.notifications where body like ${lit(`%${lineVm}%`)}`) === `${SEAN},${MIKE}`);
  sql(`insert into public.phone_presence (user_id, seen_at) values (${SEAN}, now()) on conflict (user_id) do update set seen_at = now()`);

  section("A managers' line of its own (Signature Marketing)");
  const sig = await twilio("", { CallSid: CALL(), From: "+14145550003", To: SIGNATURE });
  check("answers with its own greeting, not the insurance office's", sig.text.includes(SIG_GREETING.replace(/'/g, "&apos;")) && !sig.text.includes("insurance office")
    && sig.text.includes(`step=ext&amp;line=${sigId}`), sig.text);
  const ext = (digits, extra = "") => twilio(`?step=ext&line=${sigId}${extra}`, { CallSid: CALL(), From: "+14145550003", To: SIGNATURE, Digits: digits });
  const seanExt = await ext("7101");
  check("its people's extensions ring them", seanExt.text.includes("<Identity>lh_2</Identity>") && seanExt.text.includes("box=user-2"), seanExt.text);
  const rachelExt = await ext("7103");
  check("…another manager's extension isn't on it: said so, one more try", rachelExt.text.includes("no one has that extension or name") && !rachelExt.text.includes("<Dial")
    && rachelExt.text.includes(`step=ext&amp;line=${sigId}&amp;try=2`) && rachelExt.text.includes("Signature Marketing"), rachelExt.text);
  const byName = await ext("348");
  check("the first three letters of a last name: that person (Fitzgerald)", byName.text.includes("Connecting you to Sean Fitzgerald.") && byName.text.includes("<Identity>lh_2</Identity>"), byName.text);
  const mikeByName = await ext("773");
  check("…Preston, not there: straight to his voicemail", /<Record[^>]*box=user-3/.test(mikeByName.text), mikeByName.text);
  const nobody = await ext("");
  check("nothing dialed: the line's voicemail (Sean's and Mike's)", new RegExp(`<Record[^>]*box=line-${sigId}`).test(nobody.text), nobody.text);
  const twice = await ext("999", "&try=2");
  check("…nothing right twice: the line's voicemail too", new RegExp(`<Record[^>]*box=line-${sigId}`).test(twice.text), twice.text);

  section("Ring my cell");
  sql(`update public.users set ring_cell = true, cell_number = '${MIKE_CELL}' where id = ${MIKE}`);
  const cell = await ext("7102");
  check("on: their cell rings too, even with Lighthouse closed", cell.text.includes(`>${MIKE_CELL}</Number>`) && !cell.text.includes("<Record"), cell.text);
  check("…asking them to press 1, naming the line", cell.text.includes(`step=screen&amp;user=3&amp;line=${sigId}"`), cell.text);
  check("…ringing long enough to answer and press it", /<Dial timeout="40"/.test(cell.text), cell.text);
  const mainCell = await twilio("", { CallSid: CALL(), From: "+14145550002", To: MAIN });
  check("…a line that rings them: the browser that's open and the cell", mainCell.text.includes("<Identity>lh_2</Identity>") && mainCell.text.includes(`>${MIKE_CELL}</Number>`), mainCell.text);
  const screenUrl = `?step=screen&user=${MIKE}&line=${sigId}`;
  const leg = CALL();
  const screen = await twilio(screenUrl, { CallSid: leg, From: "+14145550003", To: MIKE_CELL });
  check("answered: \"Incoming call for Signature Marketing. Press 1\"", screen.text.includes("Incoming call for Signature Marketing. Press 1 to take it.") && /<Gather[^>]*numDigits="1"/.test(screen.text)
    && screen.text.endsWith("</Gather><Hangup/></Response>"), screen.text);
  const took = await twilio(`?step=screen&got=1&user=${MIKE}`, { CallSid: leg, From: "+14145550003", To: MIKE_CELL, Digits: "1" });
  check("…1: put through", took.text.endsWith("<Response></Response>"), took.text);
  await twilio(`?step=status&dir=in&user=${MIKE}&cell=1`, { CallSid: leg, From: "+14145550003", To: MIKE_CELL, CallStatus: "completed", CallDuration: "64" });
  check("…and Call Activity has him answering it", sql(`select user_id || ' ' || status || ' ' || (answered_at is not null) || ' ' || talk_seconds from public.phone_calls where call_sid = '${leg}'`) === `${MIKE} completed true 64`);
  const declined = await twilio(`?step=screen&got=1&user=${MIKE}`, { CallSid: CALL(), From: "+14145550003", To: MIKE_CELL, Digits: "2" });
  check("…anything else: that cell hangs up, the rest ring on", declined.text.endsWith("<Hangup/></Response>"), declined.text);
  const vm = CALL();
  await twilio(`?step=status&dir=in&user=${MIKE}&cell=1`, { CallSid: vm, From: "+14145550003", To: MIKE_CELL, CallStatus: "completed", CallDuration: "20" });
  check("a cell's own voicemail picking up isn't him answering", sql(`select status || ' ' || (answered_at is null) || ' ' || talk_seconds from public.phone_calls where call_sid = '${vm}'`) === "no-answer true 0");
  sql(`update public.users set ring_cell = false where id = ${MIKE}`);
  const off = await ext("7102");
  check("off: Lighthouse only (not there: his voicemail)", !off.text.includes("<Number") && /<Record[^>]*box=user-3/.test(off.text), off.text);

  section("Local caller IDs");
  const out = await twilio("", { CallSid: CALL(), From: `client:lh_${SEAN}`, To: "+17155557777", Lead: String(lead) });
  check("a call from a lead goes out from the local line in its project's area code", out.text.includes(`callerId="${LOCAL}"`), out.text);
  const picked = await twilio("", { CallSid: CALL(), From: `client:lh_${SEAN}`, To: "+17155557777", Lead: String(lead), CallerId: ATTENDANT });
  check("…or the one picked in the phone", picked.text.includes(`callerId="${ATTENDANT}"`), picked.text);
  const bogus = await twilio("", { CallSid: CALL(), From: `client:lh_${SEAN}`, To: "+17155557777", Lead: String(lead), CallerId: "+13125550100" });
  check("…never a number that isn't ours", bogus.text.includes(`callerId="${LOCAL}"`), bogus.text);
  const plain = await twilio("", { CallSid: CALL(), From: `client:lh_${SEAN}`, To: "+14145559999" });
  check("…a call from no lead: the company's number", plain.text.includes(`callerId="+16025550199"`), plain.text);
  // Sean, Dec 2026: a WI call showed the company number while Project Info said 262 (the DB dev project's own phone another).
  const fed = await twilio("", { CallSid: CALL(), From: `client:lh_${SEAN}`, To: "+17155557778", Lead: String(feederLead) });
  // Sean, Dec 2026: a test call to his own cell from a WI lead's sheet went out from the company number.
  const mine = await twilio("", { CallSid: CALL(), From: `client:lh_${SEAN}`, To: "+14145559999", AreaLead: String(lead) });
  check("…a number on no lead, dialed with a lead sheet open: that lead's local line", mine.text.includes(`callerId="${LOCAL}"`), mine.text);
  check("…the call not kept with that lead", !mine.text.includes(`lead=${lead}`), mine.text);
  check("…a DB dev project's lead: the area code its Project Info shows (its appointment project's), not its own old phone", fed.text.includes(`callerId="${LOCAL}"`), fed.text);
  sql(`insert into public.phone_calls (call_sid, user_id, direction, number, status, started_at) values ('${CALL()}', ${SEAN}, 'out', '+17155557777', 'completed', now())`);
  const back = await twilio("", { CallSid: CALL(), From: "+17155557777", To: LOCAL });
  check("called back on it: rings the manager who last called that number", back.text.includes("<Identity>lh_2</Identity>") && back.text.includes("box=user-2"), back.text);
  // Sean, Dec 2026: "if an incoming call comes in for Jen & it was from a lead she called earlier in the day, the system
  // could pop up the name of the business… The recording would attach to the lead too".
  sql(`insert into public.phone_calls (call_sid, user_id, direction, number, status, started_at, lead_id) values ('${CALL()}', ${SEAN}, 'out', '+17155557777', 'completed', now(), ${lead})`);
  const namedSid = CALL();
  const named = await twilio("", { CallSid: namedSid, From: "+17155557777", To: LOCAL });
  const leadName = sql(`select company_name from public.leads where id = ${lead}`);
  check("…ringing with the lead he called that number on: its id and name, for the phone to pop up",
    named.text.includes(`<Parameter name="leadId" value="${lead}"/>`) && named.text.includes(`<Parameter name="leadName" value="${leadName.replace(/&/g, "&amp;")}"/>`), named.text);
  check("…his leg of the call kept on that lead (so its recording is too)", /<Client statusCallback="[^"]*lead=\d+/.test(named.text) && named.text.includes(`lead=${lead}`), named.text);
  check("…and the call itself", sql(`select lead_id from public.phone_calls where call_sid = '${namedSid}'`) === String(lead));
  // Answered by someone who rang with another lead (theirs, called on that number): the call, as a whole, is on theirs.
  const other = Number(sql(`insert into public.leads (company_name, project_id, stage) values (${lit(`${TAG} Other Lead`)}, ${project}, 'appt') returning id`));
  workedLeads.push(other);
  const legSid = CALL();
  await twilio(`?step=status&dir=in&user=${SEAN}&lead=${other}`, { CallSid: legSid, ParentCallSid: namedSid, From: "+17155557777", To: `client:lh_${SEAN}`, CallStatus: "in-progress", CallDuration: "0" });
  check("…taken by someone ringing with another lead: the call is on theirs", sql(`select lead_id from public.phone_calls where call_sid = '${namedSid}'`) === String(other)
    && sql(`select lead_id from public.phone_calls where call_sid = '${legSid}'`) === String(other),
    sql(`select coalesce(json_agg(json_build_object('sid', call_sid, 'parent', parent_sid, 'user', user_id, 'lead', lead_id, 'status', status)), '[]') from public.phone_calls where call_sid in ('${namedSid}', '${legSid}')`) + ` other=${other}`);
  const stranger = await twilio("", { CallSid: CALL(), From: "+19205550000", To: LOCAL });
  check("…a number nobody called: the managers' greeting", /<Gather[^>]*step=ext/.test(stranger.text), stranger.text);

  // Sean, Dec 2026: a voicemail goes to the manager who last worked the caller's lead when nobody called that number out.
  section("A caller on a lead: the manager who last worked it");
  const worked = Number(sql(`insert into public.leads (company_name, project_id, phone) values (${lit(`${TAG} Worked Lead`)}, ${project}, '1 (920) 555-0188') returning id`));
  workedLeads.push(worked);
  sql(`insert into public.call_records (lead_id, project_id, user_id, call_date) values (${worked}, ${project}, ${SEAN}, now() - interval '2 days'), (${worked}, ${project}, ${MIKE}, now() - interval '1 day')`);
  const onLocal = await twilio("", { CallSid: CALL(), From: "+19205550188", To: LOCAL });
  check("called back on a local line: the manager who last worked the lead (not there: their voicemail)", /<Record[^>]*box=user-3/.test(onLocal.text) && !onLocal.text.includes("step=ext"), onLocal.text);
  const onManagers = await twilio("?step=ext", { CallSid: CALL(), From: "+19205550188", To: ATTENDANT, Digits: "" });
  check("…the managers' line, no extension dialed: the same manager, not the general voicemail", /<Record[^>]*box=user-3/.test(onManagers.text), onManagers.text);
  const wrongTwice = await twilio("?step=ext&try=2", { CallSid: CALL(), From: "+19205550188", To: ATTENDANT, Digits: "9999" });
  check("…a wrong extension twice: the same manager", /<Record[^>]*box=user-3/.test(wrongTwice.text), wrongTwice.text);
  sql(`insert into public.phone_calls (call_sid, user_id, direction, number, status, started_at) values ('${CALL()}', ${SEAN}, 'out', '+19205550188', 'completed', now())`);
  const calledOut = await twilio("", { CallSid: CALL(), From: "+19205550188", To: LOCAL });
  check("…a manager who called that number out comes first", calledOut.text.includes("<Identity>lh_2</Identity>") && calledOut.text.includes("box=user-2"), calledOut.text);
  check("…ringing with the lead that has that number, called from no lead", calledOut.text.includes(`<Parameter name="leadId" value="${worked}"/>`) && calledOut.text.includes(`${TAG} Worked Lead`), calledOut.text);

  section("Who may play a voicemail");
  const browser = await launchBrowser();
  try {
    // Which number a call will show, before it is made (Sean, Dec 2026: "how he can tell what the # is for his
    // local callerID", and a Wisconsin lead that showed the company number while Project Info said 262).
    const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1440, height: 900 });
    const badge = async () => {
      await admin.go(`/leads/${lead}`, 7000);
      await admin.ev(`[...document.querySelectorAll("[role=tab]")].find((t) => t.textContent.trim().startsWith("Project Info"))?.click()`);
      return until(() => admin.ev(`(() => { const b = document.querySelector("[data-caller-line]"); return b ? b.dataset.callerLine + " | " + b.textContent : null; })()`));
    };
    const pad = async () => {
      await admin.click("[data-phone-button]");
      for (const k of "7155557777") await admin.click(`[data-phone-key="${k}"]`);
      return until(() => admin.ev(`(() => { const s = document.querySelector("[data-caller-id-shows]"); return s && s.dataset.callerIdHow !== "default" || s?.textContent.includes("No ") ? s.dataset.callerIdShows + " | " + s.dataset.callerIdHow + " | " + s.textContent : null; })()`), { timeout: 8000 });
    };
    const local = await badge();
    check("Project Info names the local line calls for its area code go out from", String(local).startsWith(`${LOCAL} |`) && local.includes("(715) 555-0103"), local);
    const shows = await pad();
    check("…and the phone says the number they'll see, local to the project", String(shows).startsWith(`${LOCAL} | project`) && shows.includes("(715) 555-0103"), shows);
    // In state order, to search (Sean, Dec 2026: "possibly ability to type in a state (WI) and those #s will come up").
    await admin.click("[data-caller-id] [data-search-select-button]");
    await until(() => admin.ev(`!!document.querySelector('[data-search-select-input]')`));
    await admin.ev(`(() => { const i = document.querySelector('[data-search-select-input]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'WI'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const found = await until(() => admin.ev(`(() => { const o = [...document.querySelectorAll('[data-search-select-list] [role=option]')].map((b) => b.dataset.value); return o.length ? o : null; })()`));
    check("typing a state finds its numbers", (found ?? []).includes(LOCAL) && !(found ?? []).includes(ATTENDANT) && !(found ?? []).includes(MAIN), JSON.stringify(found));
    await admin.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    sql(`update public.projects set phone = '(262) 834-2200' where id = ${project}`);
    const none = await badge();
    check("no line in its area code: said plainly, with the company number calls show", String(none).startsWith("none |") && none.includes("No 262 caller ID yet") && none.includes("(602) 555-0199"), none);
    const fallback = await pad();
    check("…and in the phone, before calling", String(fallback).startsWith("+16025550199 | default") && fallback.includes("No 262 number yet") && fallback.includes("(602) 555-0199"), fallback);
    const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage();
    await client.go("/project-info", 6000);
    check("the client's own Project Info says no more than the area code", await client.ev(`!document.querySelector("[data-caller-line]")`));

    const status = async (as) => {
      const page = await (await browser.newContext({ as })).newPage();
      await page.go("/security", 4000);
      return page.ev(`fetch('/api/phone/recordings/${sid}').then((r) => r.status)`);
    };
    check("the person it was left for gets past the check", (await status("mike@beacon.test")) !== 403);
    check("…another manager doesn't", (await status("rachel@beacon.test")) === 403);

    // Settings → Phone Lines: a managers' line's own greeting and people.
    await admin.go("/settings/phone", 6000);
    const row = await until(() => admin.ev(`(() => { const r = document.querySelector('[data-phone-line="${SIGNATURE}"]'); const g = r?.querySelector('[data-line-greeting]');
      return g ? g.value + " | " + [...r.querySelectorAll('input[name=ring]:checked')].map((i) => i.value).sort().join(",") : null; })()`));
    check("Settings shows a managers' line's own greeting and its people", row === `${SIG_GREETING} | ${SEAN},${MIKE}`, row);
    check("…the shared managers' line: blank, nobody ticked", await admin.ev(`(() => { const r = document.querySelector('[data-phone-line="${ATTENDANT}"]');
      return r.querySelector('[data-line-greeting]').value === "" && !r.querySelector('input[name=ring]:checked'); })()`));

    // My Profile: Ring my cell, switched on and off by the person themself.
    const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage();
    await mike.go("/profile", 6000);
    await until(() => mike.ev(`!!document.querySelector('[data-ring-cell-switch]')`));
    await mike.ev(`(() => { const i = document.querySelector('[data-ring-cell-number]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '(414) 555-0124'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await mike.click("[data-ring-cell-switch]");
    const saved = await until(() => { const v = sql(`select ring_cell || ' ' || coalesce(cell_number, '') from public.users where id = ${MIKE}`); return v.startsWith("true") ? v : null; });
    check("My Profile: Ring my cell on, with their number", saved === "true +14145550124", saved);
    check("…the switch says on", await until(() => mike.ev(`document.querySelector('[data-ring-my-cell]')?.dataset.ringMyCell === "on"`)));
    await until(() => mike.ev(`!document.querySelector('[data-ring-cell-switch]').disabled`)); // the first save done
    await mike.click("[data-ring-cell-switch]");
    const offAgain = await until(() => { const v = sql(`select ring_cell::text from public.users where id = ${MIKE}`); return v === "false" ? v : null; });
    check("…and off again", offAgain === "false", offAgain);
  } finally {
    browser.close();
  }
} finally {
  {
    for (const r of recs) {
      sql(`delete from public.phone_voicemail_access where recording_sid = '${r}'`);
      sql(`delete from public.notifications where body like ${lit(`%${r}%`)}`);
    }
    sql(`delete from public.phone_calls where number in ('+17155557777', '+14145550001', '+14145550002', '+14145550003', '+19205550000', '+14145559999', '+17155557778', '+19205550188') or call_sid in (select call_sid from public.phone_calls where number like 'client:%' and started_at > now() - interval '15 minutes')`);
    sql(`delete from public.phone_lines where number in ('${ATTENDANT}', '${MAIN}', '${LOCAL}', '${SIGNATURE}')`);
    for (const u of JSON.parse(exts)) {
      sql(`update public.users set phone_ext = ${u.ext ? lit(u.ext) : "null"}, voicemail_greeting = ${u.g ? lit(u.g) : "null"},
        voicemail_audio_path = ${u.p ? lit(u.p) : "null"}, voicemail_use_recording = ${u.r ? "true" : "false"},
        ring_cell = ${u.rc ? "true" : "false"}, cell_number = ${u.cn ? lit(u.cn) : "null"} where id = ${u.id}`);
    }
    if (before) sql(`update public.app_settings set value = ${lit(before)}::jsonb where key = 'phone'`);
    else sql(`delete from public.app_settings where key = 'phone'`);
    sql(`delete from public.phone_presence where user_id in (${SEAN}, ${MIKE}, ${RACHEL})`);
    await fetch(`${SUPABASE_URL}/storage/v1/object/voicemail-greetings/${greetingPath}`, { method: "DELETE", headers: { authorization: `Bearer ${SERVICE_ROLE_KEY}` } }).catch(() => {});
    if (workedLeads.length) sql(`delete from public.call_records where lead_id in (${workedLeads.join(", ")})`);
    sql(`delete from public.leads where id in (${[lead, feederLead, ...workedLeads].join(", ")})`);
    sql(`delete from public.projects where id = ${feeder}`);
    sql(`delete from public.projects where id = ${project}`);
    sql(`delete from public.companies where id = ${company}`);
  }
}
finish("phone lines");

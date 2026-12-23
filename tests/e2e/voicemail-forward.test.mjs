/**
 * Voicemails by email and forwarded in Lighthouse (Sean, Dec 2026: "Our old system would deliver the voicemails by
 * email and we could just forward them. Can the new system copy voicemails to our emails and also allow us to forward
 * from within Lighthouse?"):
 *
 *   left        each person it's left for gets it by email: who called, who it was for, how long, a link that opens it
 *               in Lighthouse, and the recording attached
 *   forwarded   a manager or administrator picks people (any they may message: a client too); they get its notice
 *               from them with their note, may play it, and an email copy ("Fwd: …") unless unticked
 *   not theirs  someone it wasn't left for or forwarded to can't play it
 *   transcript  added to every notice of it, forwarded ones too, and to a general voicemail's (it wasn't)
 *
 * Needs the app started with the stand-in Twilio keys (as phone-lines.test.mjs), TWILIO_API_URL at this test's
 * stand-in (http://127.0.0.1:2527), and SMTP_HOST=127.0.0.1 SMTP_PORT=2525 (any SMTP login). Puts back what it changed.
 *
 *   node tests/run.mjs tests/e2e/voicemail-forward.test.mjs
 */
import http from "node:http";
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";
import { startMailCatcher } from "../support/smtp.mjs";
import { APP_URL } from "../support/env.mjs";
import { twilioSignature } from "../../src/lib/twilio-voice.js";

const ACCOUNT = "AC11111111111111111111111111111111";
const TOKEN = "phone-lines-test-token";
const userId = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const ADMIN = userId("admin@beacon.test"), SEAN = userId("sean@beacon.test"), MIKE = userId("mike@beacon.test");
const CLIENT = userId("client@beacon.test"), AGENT = userId("agent@beacon.test");
const STAMP = Date.now();
const MIKE_MAIL = `mike.vf.${STAMP}@signature-qa.net`, CLIENT_MAIL = `client.vf.${STAMP}@signature-qa.net`;
const hex = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const SID = `RE${hex()}`, GENERAL_SID = `RE${hex()}`;
const AUDIO = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(2048, 7)]);

async function twilio(query, params) {
  const url = `${APP_URL}/api/twilio/voice${query}`;
  const body = { AccountSid: ACCOUNT, ...params };
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, url, body) }, body: new URLSearchParams(body) });
  return { status: res.status, text: await res.text() };
}

// Twilio's recordings, as its API hands them out (the app fetches each with the account's login).
const recordings = http.createServer((req, res) => {
  const ok = /\/Recordings\/RE[0-9a-f]{32}\.mp3$/.test(req.url) && String(req.headers.authorization ?? "").startsWith("Basic ");
  res.writeHead(ok ? 200 : 404, { "content-type": ok ? "audio/mpeg" : "text/plain" });
  res.end(ok ? AUDIO : "no");
});
await new Promise((r) => recordings.listen(2527, "127.0.0.1", r));
const mail = await startMailCatcher(Number(process.env.TEST_SMTP_PORT ?? 2525));

const emailsBefore = sql(`select string_agg(id || '=' || email, ',') from public.users where id in (${MIKE}, ${CLIENT})`);
sql(`update public.users set email = ${lit(MIKE_MAIL)} where id = ${MIKE}`);
sql(`update public.users set email = ${lit(CLIENT_MAIL)} where id = ${CLIENT}`);
const phoneBefore = sql(`select coalesce(value::text, '') from public.app_settings where key = 'phone'`);
sql(`insert into public.app_settings (key, value) values ('phone', jsonb_build_object('general_voicemail_users', jsonb_build_array(${MIKE})))
  on conflict (key) do update set value = coalesce(public.app_settings.value, '{}'::jsonb) || jsonb_build_object('general_voicemail_users', jsonb_build_array(${MIKE}))`);

const notice = (user, sid) => sql(`select coalesce((select row_to_json(t)::text from (select id, title, body, sender_id from public.notifications
  where user_id = ${user} and kind = 'system' and body like ${lit(`%/api/phone/recordings/${sid}%`)} order by id desc limit 1) t), '')`);
const parsed = (user, sid) => { const t = notice(user, sid); return t ? JSON.parse(t) : null; };
// An email's text and HTML parts, decoded (quoted-printable or base64), and the names of what's attached.
function readMail(m) {
  const out = { text: "", files: [] };
  for (const part of (m?.raw ?? "").split(/\r\n--[^\r\n]+\r\n/)) {
    const cut = part.indexOf("\r\n\r\n");
    if (cut < 0) continue;
    const head = part.slice(0, cut).replace(/\r\n[ \t]+/g, " ");
    const body = part.slice(cut + 4);
    const file = /filename="?([^";\r\n]+)/i.exec(head)?.[1];
    if (file) { out.files.push({ name: file, type: /content-type:\s*([^;\r\n]+)/i.exec(head)?.[1]?.trim() }); continue; }
    if (!/content-type:\s*text\//i.test(head)) continue;
    const enc = /content-transfer-encoding:\s*(\S+)/i.exec(head)?.[1]?.toLowerCase();
    out.text += enc === "base64" ? Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8")
      : enc === "quoted-printable" ? Buffer.from(body.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8")
      : body;
  }
  return out;
}
const mailTo = (address) => mail.messages.filter((m) => m.to.some((t) => t.toLowerCase().includes(address.toLowerCase())));

const browser = await launchBrowser();
try {
  section("Left: by email, the recording attached");
  const left = await twilio("?step=left&box=user-3", { CallSid: `CA${hex()}`, From: "+14145550177", To: "+18885550101", RecordingSid: SID, RecordingDuration: "29" });
  if (left.status === 503) throw new Error("Start the app with the stand-in Twilio keys (see the top of this file).");
  check("its notice, as before", parsed(MIKE, SID)?.title === "Voicemail from +1 (414) 555-0177", notice(MIKE, SID));
  const first = await until(() => mailTo(MIKE_MAIL)[0], { timeout: 20000 });
  check("an email to the person it was left for", Boolean(first), JSON.stringify(mail.messages.map((m) => m.to)));
  const firstMail = readMail(first);
  check("…who called, who it was for, how long", /Voicemail from \+1 \(414\) 555-0177/.test(first?.headers.subject ?? "")
    && /From: \+1 \(414\) 555-0177/.test(firstMail.text) && /Left for: Mike Preston/.test(firstMail.text) && /Length: 0:29/.test(firstMail.text), `${first?.headers.subject}\n${firstMail.text.slice(0, 500)}`);
  check("…a link that opens it in Lighthouse (never the webhook's address)", firstMail.text.includes(`${APP_URL}/voicemail/${SID}`) && !/vercel\.app/.test(firstMail.text), firstMail.text.slice(0, 500));
  check("…the recording attached", firstMail.files.some((f) => /^voicemail-14145550177-\d{4}-\d{2}-\d{2}\.mp3$/.test(f.name) && /audio\/mpeg/i.test(f.type ?? "")), JSON.stringify(firstMail.files));
  check("kept in the outbox, sent", sql(`select count(*) from public.email_outbox where kind = 'voicemail' and email = ${lit(MIKE_MAIL)} and sent_at is not null and error is null`) === "1");

  section("Forwarded in Lighthouse");
  const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage({ width: 1300, height: 1000 });
  await mike.go(`/voicemail/${SID}`, 6000);
  check("the email's link opens their notice of it", await until(async () => /\/notifications\/\d+$/.test(await mike.url())), await mike.url());
  // Its dialog, once the page answers a click (straight after the redirect it may not yet).
  const openForward = (page) => until(async () => {
    if (await page.ev(`!!document.querySelector('[data-forward-find]')`)) return true;
    if (await page.ev(`!!document.querySelector('[data-forward-voicemail]')`)) await page.click("[data-forward-voicemail]");
    await new Promise((r) => setTimeout(r, 400));
    return page.ev(`!!document.querySelector('[data-forward-find]')`);
  }, { timeout: 15000 });
  await openForward(mike);
  const pick = async (page, name) => {
    await page.fill("[data-forward-find]", name);
    await until(() => page.ev(`!!document.querySelector('[data-forward-matches] button')`));
    await page.click("[data-forward-matches] button");
  };
  await pick(mike, "Sean");
  await pick(mike, "Darcy");
  await mike.fill("[data-forward-note]", "Can you call them back today?");
  await mike.click("[data-forward-send]");
  const toSean = await until(() => parsed(SEAN, SID)?.sender_id === MIKE ? parsed(SEAN, SID) : null);
  check("each person picked gets it, from the one forwarding it", Boolean(toSean) && parsed(ADMIN, SID)?.sender_id === MIKE, JSON.stringify(toSean));
  check("…with their note", toSean?.body.includes("\nForwarded by Mike Preston: Can you call them back today?"), toSean?.body);
  check("…and may play it", sql(`select count(*) from public.phone_voicemail_access where recording_sid = '${SID}' and user_id in (${SEAN}, ${ADMIN})`) === "2");

  const sean = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1300, height: 1000 });
  await sean.go(`/notifications/${toSean.id}`, 6000);
  const card = await until(() => sean.ev(`(() => { const c = document.querySelector('[data-call-recording]'); return c ? { text: c.textContent, fwd: c.querySelector('[data-call-recording-forwarded]')?.textContent } : null; })()`));
  check("Sean's notice: the player, and who forwarded it with their note", /Forwarded by Mike Preston/.test(card?.fwd ?? "") && /call them back today/.test(card.fwd), JSON.stringify(card));
  check("…he can play it", await sean.ev(`fetch('/api/phone/recordings/${SID}').then((r) => r.status)`) === 200);

  section("To a client, by an administrator, by email too");
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1300, height: 1000 });
  await admin.go(`/voicemail/${SID}`, 6000);
  await openForward(admin);
  await pick(admin, "Jeff");
  await admin.click("[data-forward-send]");
  const toClient = await until(() => parsed(CLIENT, SID));
  check("the client gets it, from the administrator", toClient?.sender_id === ADMIN && toClient.body.includes("\nForwarded by Darcy Johnston") && !toClient.body.includes("Mike Preston"), toClient?.body);
  const fwdMail = await until(() => mailTo(CLIENT_MAIL)[0], { timeout: 20000 });
  const fwdRead = readMail(fwdMail);
  check("…by email: \"Fwd:\", who forwarded it, the recording attached", /^Fwd: Voicemail from \+1 \(414\) 555-0177/.test(fwdMail?.headers.subject ?? "")
    && /Darcy Johnston forwarded you a voicemail/.test(fwdRead.text) && fwdRead.files.some((f) => /\.mp3$/.test(f.name)), `${fwdMail?.headers.subject}\n${fwdRead.text.slice(0, 300)}`);
  const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage({ width: 1300, height: 1000 });
  await client.go(`/voicemail/${SID}`, 6000);
  await until(async () => /\/notifications\/\d+$/.test(await client.url()));
  check("…the client plays it in Lighthouse", await client.ev(`fetch('/api/phone/recordings/${SID}').then((r) => r.status)`) === 200);
  check("…and doesn't forward it on", !(await client.ev(`!!document.querySelector('[data-forward-voicemail]')`)));

  section("Not theirs");
  const agent = await (await browser.newContext({ as: "agent@beacon.test" })).newPage({ width: 1300, height: 1000 });
  await agent.go(`/voicemail/${SID}`, 6000);
  check("someone it wasn't left for or sent: not theirs", await until(() => agent.ev(`!!document.querySelector('[data-voicemail-not-yours]')`)));
  check("…and can't play it", await agent.ev(`fetch('/api/phone/recordings/${SID}').then((r) => r.status)`) === 403);

  section("The transcript");
  await twilio("?step=transcribed", { RecordingSid: SID, TranscriptionStatus: "completed", TranscriptionText: "Hi, this is Russ, call me back." });
  const withWords = parsed(SEAN, SID)?.body ?? "";
  check("on every notice of it, forwarded ones too, after who forwarded it", /\nForwarded by Mike Preston[^\n]*\nTranscript: Hi, this is Russ/.test(withWords)
    && /Transcript: Hi, this is Russ/.test(parsed(MIKE, SID)?.body ?? "") && /Transcript: Hi, this is Russ/.test(parsed(CLIENT, SID)?.body ?? ""), withWords);
  await twilio("?step=left&box=general", { CallSid: `CA${hex()}`, From: "+14145550178", To: "+18885550101", RecordingSid: GENERAL_SID, RecordingDuration: "11" });
  await until(() => parsed(MIKE, GENERAL_SID));
  await twilio("?step=transcribed", { RecordingSid: GENERAL_SID, TranscriptionStatus: "completed", TranscriptionText: "General line message." });
  check("a general voicemail's too (it never had one)", /Transcript: General line message\./.test(parsed(MIKE, GENERAL_SID)?.body ?? ""), parsed(MIKE, GENERAL_SID)?.body);

  section("A general voicemail, forwarded");
  await mike.go(`/voicemail/${GENERAL_SID}`, 6000);
  await until(async () => /\/notifications\/\d+$/.test(await mike.url()));
  check("whoever the general voicemail goes to may forward it", await openForward(mike));
  await pick(mike, "Sean");
  await mike.click("[data-forward-send]");
  const general = await until(() => parsed(SEAN, GENERAL_SID)?.sender_id === MIKE ? parsed(SEAN, GENERAL_SID) : null);
  check("…the person picked gets it, its words too", Boolean(general) && /^General voicemail from /.test(general.title)
    && /\nForwarded by Mike Preston\nTranscript: General line message\./.test(general.body), JSON.stringify(general));
} finally {
  browser.close();
  for (const sid of [SID, GENERAL_SID]) {
    sql(`delete from public.phone_voicemail_access where recording_sid = '${sid}'`);
    sql(`delete from public.notifications where body like ${lit(`%${sid}%`)}`);
    sql(`delete from public.email_outbox where kind = 'voicemail' and link = '/voicemail/${sid}'`);
  }
  for (const pair of (emailsBefore || "").split(",").filter(Boolean)) {
    const at = pair.indexOf("=");
    sql(`update public.users set email = ${lit(pair.slice(at + 1))} where id = ${pair.slice(0, at)}`);
  }
  if (phoneBefore) sql(`update public.app_settings set value = ${lit(phoneBefore)}::jsonb where key = 'phone'`);
  else sql(`delete from public.app_settings where key = 'phone'`);
  await mail.close();
  recordings.close();
}
finish("voicemail forward");

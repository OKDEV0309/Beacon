/**
 * A manager's own main calendar synced with Outlook (Sean, Dec 2026: "calendar sync for managers & admins for their
 * main lighthouse calendar … some might only want outlook to Lighthouse and some might want both"), each way by itself:
 *
 *   Outlook → Lighthouse   their busy times on their main calendar, theirs alone (another manager sees none of it)
 *   Lighthouse → Outlook   a private link their calendar subscribes to: their appointments (not the team's) and
 *                          call-back reminders; stopped, it has nothing
 *
 * The connected calendar is put in by hand (a real one is on Microsoft's or Google's servers). Removes what it made.
 *
 *   node tests/run.mjs tests/e2e/my-calendar-sync.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `MCS ${Date.now()}`;
const BASE = process.env.TEST_APP_URL ?? "http://localhost:3000";
const id = (email) => Number(sql(`select id from public.users where email = ${lit(email)}`));
const [DAVID, JEN] = [id("sean@beacon.test"), id("rachel@beacon.test")];
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const today = sql("select (now() at time zone public.business_tz())::date");
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Elliott`)}) returning id`));
const P = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Appts`)}, ${company}, ${typeId("APPT")}, 1) returning id`));
sql(`insert into public.project_assignments (project_id, ae_user_id) values (${P}, ${DAVID}), (${P}, ${JEN})`);
const appt = (name, setter) => {
  const lead = Number(sql(`insert into public.leads (company_name, project_id, stage, contact_name) values (${lit(`${TAG} ${name}`)}, ${P}, 'appt', 'Pat Doe') returning id`));
  sql(`insert into public.appointments (lead_id, user_id, project_id, set_project_id, appt_date, appt_time) values (${lead}, ${setter}, ${P}, ${P}, ${lit(today)}::date + 1, '10:00 AM')`);
};
appt("Shawnee Power", DAVID);
appt("Ace Electric", JEN);
const CALLBACK = Number(sql(`insert into public.leads (company_name, project_id, stage) values (${lit(`${TAG} Call Me Back`)}, ${P}, 'appt') returning id`));
sql(`insert into public.reminders (user_id, lead_id, remind_at, note) values (${DAVID}, ${CALLBACK}, ((${lit(today)}::date + 1 + time '14:00') at time zone public.business_tz()), 'owner back at 2')`);

// Clear any left over, then David's Outlook, connected: busy from 1 to 2 today (read just now, so not read again).
sql(`delete from public.personal_calendar_feeds where user_id = ${DAVID}; delete from public.calendar_subscriptions where user_id = ${DAVID}`);
const FEED = Number(sql(`insert into public.personal_calendar_feeds (user_id, url, provider, busy_count, last_synced_at)
  values (${DAVID}, 'https://outlook.office365.com/owa/calendar/test/reachcalendar.ics', 'Outlook', 1, now()) returning id`));
sql(`insert into public.personal_busy (feed_id, user_id, starts_on, ends_on, start_time, end_time) values (${FEED}, ${DAVID}, ${lit(today)}, ${lit(today)}, '13:00', '14:00')`);

const as = (email, q) => sql(`begin; select set_config('request.jwt.claims', json_build_object('sub', (select auth_id from public.users where email = ${lit(email)}), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated; ${q}; rollback;`).trim().split("\n").pop();
const feedUrl = async (david) => david.ev(`document.querySelector('[data-my-link-url]')?.value ?? null`);

const browser = await launchBrowser();
try {
  const david = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1500, height: 1100 });

  section("Outlook → Lighthouse: his busy times on his main calendar");
  await david.go(`/calendar?view=day&d=${today}`, 6000);
  const button = await until(() => david.ev(`document.querySelector('[data-my-calendar-sync]')?.textContent ?? null`));
  check("“Sync with Outlook” on his main calendar, saying what's on", /Outlook → Lighthouse/.test(button ?? ""), button);
  const busy = await until(() => david.ev(`[...document.querySelectorAll('[data-blocked-time-block^="mine-"]')].map((b) => b.title).join('|') || null`));
  check("his 1–2 PM busy time shows, as his own calendar's", /Busy/.test(busy ?? "") && /Your own calendar/.test(busy ?? ""), busy);
  check("…his alone: another manager reads none of it, nor the link",
    as("rachel@beacon.test", `select (select count(*) from public.personal_busy where user_id = ${DAVID}) + (select count(*) from public.personal_calendar_feeds where user_id = ${DAVID})`) === "0");
  check("…and he reads his own", as("sean@beacon.test", "select count(*) from public.personal_busy") === "1");
  await david.go(`/calendar?project=${P}&view=day&d=${today}`, 6000);
  check("a project's calendar picked: not there (that one has its own sync)",
    Boolean(await until(() => david.ev(`!!document.querySelector('[data-sync-calendar]') && !document.querySelector('[data-my-calendar-sync]') && !document.querySelector('[data-blocked-time-block^="mine-"]')`))));

  section("Lighthouse → Outlook: his private link");
  await david.go(`/calendar?view=day&d=${today}`, 6000);
  await david.click("[data-my-calendar-sync]");
  await until(() => david.ev(`!!document.querySelector('[data-my-link-make]')`));
  await david.click("[data-my-link-make]");
  const url = await until(() => feedUrl(david));
  check("a link to subscribe to", /\/api\/calendar-feed\/[0-9a-f]{64}\/lighthouse\.ics$/.test(url ?? ""), url);
  check("…and the button says both ways now", Boolean(await until(() => david.ev(`/Synced both ways/.test(document.querySelector('[data-my-calendar-sync]')?.textContent ?? '')`))));
  const feedPath = new URL(url).pathname;
  const res = await fetch(`${BASE}${feedPath}`);
  const ics = await res.text();
  check("it opens with no sign-in, as a calendar", res.status === 200 && /text\/calendar/.test(res.headers.get("content-type") ?? "") && ics.startsWith("BEGIN:VCALENDAR"), `${res.status} ${ics.slice(0, 80)}`);
  const unfolded = ics.replace(/\r\n /g, "");
  check("…his appointment, with the contact", unfolded.includes(`Appt: ${TAG} Shawnee Power (${TAG} Elliott)`) && unfolded.includes("Contact: Pat Doe"), unfolded.slice(0, 600));
  check("…not the team's", !unfolded.includes("Ace Electric"));
  check("…and his call-back reminder", unfolded.includes(`Call back: ${TAG} Call Me Back`));
  check("…the time it was read, kept for him", Boolean(await until(() => sql(`select last_fetched_at is not null from public.calendar_subscriptions where user_id = ${DAVID}`) === "t")));
  const forged = as("sean@beacon.test", `delete from public.calendar_subscriptions where user_id = ${DAVID}; insert into public.calendar_subscriptions (user_id, token) values (${JEN}, repeat('a', 64)) returning user_id || ':' || token`);
  check("a link is made by Lighthouse, never chosen, and only one's own", /^\d+:[0-9a-f]{64}/.test(forged) && forged.startsWith(`${DAVID}:`) && !forged.includes("a".repeat(64)), forged);
  check("a made-up link has nothing", (await fetch(`${BASE}/api/calendar-feed/${"b".repeat(64)}/lighthouse.ics`)).status === 404);

  section("Each way turned off by itself");
  await david.click("[data-my-link-stop]");
  await until(() => david.ev(`!!document.querySelector('[data-confirm-dialog] [data-confirm]')`));
  await david.click("[data-confirm-dialog] [data-confirm]");
  check("Lighthouse → Outlook off: the link has nothing now", Boolean(await until(async () => (await fetch(`${BASE}${feedPath}`)).status === 404)));
  check("…Outlook → Lighthouse still on", Boolean(await until(() => david.ev(`/Outlook → Lighthouse/.test(document.querySelector('[data-my-calendar-sync]')?.textContent ?? '') && !!document.querySelector('[data-my-feed-status]')`))));
  await david.click("[data-my-disconnect]");
  await until(() => david.ev(`!!document.querySelector('[data-confirm-dialog] [data-confirm]')`));
  await david.click("[data-confirm-dialog] [data-confirm]");
  check("Outlook → Lighthouse off: the link forgotten and his busy times gone",
    Boolean(await until(() => sql(`select (select count(*) from public.personal_calendar_feeds where user_id = ${DAVID}) + (select count(*) from public.personal_busy where user_id = ${DAVID})`) === "0")));
  check("…and the button back to “Sync with Outlook”", Boolean(await until(() => david.ev(`/Sync with Outlook/.test(document.querySelector('[data-my-calendar-sync]')?.textContent ?? '')`))));
} finally {
  browser.close();
  sql(`delete from public.personal_calendar_feeds where user_id = ${DAVID}; delete from public.calendar_subscriptions where user_id = ${DAVID}`);
  sql(`delete from public.notifications where body like ${lit(`%${TAG}%`)} or title like ${lit(`%${TAG}%`)}`);
  sql(`delete from public.reminders where lead_id = ${CALLBACK}`);
  sql(`delete from public.appointments where project_id = ${P}`);
  sql(`delete from public.leads where project_id = ${P}`);
  sql(`delete from public.project_assignments where project_id = ${P}`);
  sql(`delete from public.projects where id = ${P}`);
  sql(`delete from public.companies where id = ${company}`);
}
finish("my calendar sync");

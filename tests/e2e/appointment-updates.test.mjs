/**
 * Clients update their appointments (Sean, Oct 2026): their Appointments
 * list as Recent Activity has it, with each one's Update Status; the update
 * window (one status, a stamped note, a potential premium while quoting,
 * each sold line's premium and carrier); the history on the lead for
 * administrators and managers, their notifications, and Appointment Updates;
 * the reminders on the 2nd and 4th business day (notification and email);
 * the Sale Pipeline from the project's start, all projects or one; and the
 * client's lead page: Remind Me, the Call Result and the project calendar.
 *
 * Needs the app started with SMTP_HOST=127.0.0.1 SMTP_PORT=2525 (any
 * SMTP_USER and SMTP_PASSWORD) and PUSH_DELIVER_SECRET=lighthouse-local-flush-test.
 *
 *   npm run test:e2e
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";
import { startMailCatcher } from "../support/smtp.mjs";
import { APP_URL } from "../support/env.mjs";

const SECRET = process.env.TEST_PUSH_SECRET ?? "lighthouse-local-flush-test";
const TAG = `AU-TEST ${Date.now()}`;
const CLIENT = Number(sql("select id from public.users where email='client@beacon.test'"));
const ADMIN = Number(sql("select id from public.users where email='admin@beacon.test'"));
const SEAN = Number(sql("select id from public.users where email='sean@beacon.test'"));
const clientCompany = sql(`select coalesce(company_id::text, 'null') from public.users where id=${CLIENT}`);
const typeId = (c) => sql(`select id from public.project_types where code=${lit(c)}`);
const today = sql("select (now() at time zone public.business_tz())::date");
// The reminders' day: the latest weekday up to today, at 10 AM (in the past, or this morning).
const nudgeDay = sql(`select max(d)::date from generate_series('${today}'::date - 6, '${today}'::date, interval '1 day') d where extract(isodow from d) < 6`);
const businessBack = (n) => sql(`select d::date from generate_series('${nudgeDay}'::date - 14, '${nudgeDay}'::date - 1, interval '1 day') d
  where extract(isodow from d) < 6 and public.business_days_after(d::date, ${n}) = '${nudgeDay}'::date order by d desc limit 1`);
const startMonth = sql(`select (date_trunc('month', '${today}'::date) - interval '3 months')::date`);

let REP = null;
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Insurance`)}) returning id`));
const P1 = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, start_date)
  values (${lit(`${TAG} Churches`)}, ${company}, ${typeId("APPT")}, 1, '${startMonth}'::date + 4) returning id`));
const P2 = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, start_date)
  values (${lit(`${TAG} Contractors`)}, ${company}, ${typeId("APPT")}, 1, '${startMonth}'::date + 40) returning id`));
sql(`update public.users set company_id = ${company} where id = ${CLIENT}`);
const appt = sql("select id from public.call_results where project_type = 'APPT' and name = 'Appointment'");
const lead = (name, p) => Number(sql(`insert into public.leads (company_name, project_id, result_id, stage, city, state) values (${lit(`${TAG} ${name}`)}, ${p}, ${appt}, 'appt', 'Mesa', 'AZ') returning id`));
const L1 = lead("Fusion Air", P1);
const L2 = lead("Desert Roofing", P1);
const L3 = lead("Valley Plumbing", P2);
const L4 = lead("Sunrise Dental", P1);
const book = (l, p, day, time = "10:00 AM") => Number(sql(`insert into public.appointments (lead_id, project_id, set_project_id, user_id, appt_date, appt_time, qa_status, rep_name)
  values (${l}, ${p}, ${p}, ${SEAN}, '${day}', ${lit(time)}, 'passed', 'Bret Godsey') returning id`));
const A1 = book(L1, P1, businessBack(2));               // gone by: No Status, its 1st reminder due
const A2 = book(L2, P1, sql(`select '${today}'::date + 5`)); // still to come: Pending Appointment
const A3 = book(L3, P2, businessBack(4));               // gone by long enough for the 2nd reminder
const A4 = book(L4, P1, businessBack(2));               // a second gone by, to update to Invalid
sql(`insert into public.insurance_details (lead_id, ultimate_xdate) values (${L1}, '${today}'::date + 40)`);
const AGENT_EMAIL = `agent-${Date.now()}@example.test`;
sql(`insert into public.project_profiles (project_id, agent_email) values (${P2}, ${lit(AGENT_EMAIL)})`);
const carrier = sql("select name from public.agencies where deleted_at is null and name is not null order by name limit 1");

const mail = await startMailCatcher(2525);
const browser = await launchBrowser();
// The update link in an email, quoted-printable or not ("=" is "=3D" there; long lines break with "=").
const linkTo = (m) => new RegExp(`/appointments\\?update(=|=3D)${A3}\\b`).test(String(m.raw ?? "").replace(/=\r?\n/g, ""));
const when = (page, expr, timeout = 20000) => until(() => page.ev(expr), { timeout });
const row = (page, id) => page.ev(`document.querySelector('[data-client-appt="${id}"]')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
try {
  const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage({ width: 1440, height: 950 });
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1440, height: 950 });

  section("The client's Appointments, as Recent Activity has them");
  await client.go("/appointments", 5000);
  await when(client, `!!document.querySelector('[data-client-appt="${A1}"]')`);
  const r1 = await row(client, A1);
  check("company, project, agent, appointment, status, X-date and the manager who set it", r1.includes("Fusion Air") && r1.includes(`${TAG} Churches`)
    && r1.includes("Bret Godsey") && r1.includes("Sean") && /Appointment/i.test(r1), r1);
  check("…gone by and not updated: No Status, due in 5 business days", /No Status/.test(r1) && /Due by|Overdue/.test(r1), r1);
  // Sean, Dec 2026: an imported one "was actually set in Dec 2025 and I can't tell": the days show their year.
  const days = await client.ev(`[...document.querySelectorAll('[data-client-appt="${A1}"] [data-col=developed], [data-client-appt="${A1}"] [data-col=appt]')].map((e) => e.innerText)`);
  check("Developed and the appointment day show the year", days?.length === 2 && days.every((t) => /[A-Z][a-z]{2} \d{1,2}, 20\d\d/.test(t)), days);
  check("…still to come: Pending Appointment", /Pending Appointment/.test(await row(client, A2)), await row(client, A2));
  check("the company opens its lead sheet, not the calendar", (await client.ev(`document.querySelector('[data-client-appt="${A1}"] [data-appt-lead]')?.getAttribute('href')`))?.startsWith(`/leads/${L1}`));
  await client.go(`/appointments?project=${P2}`, 4000);
  check("the project filter narrows it", Boolean(await when(client, `!!document.querySelector('[data-client-appt="${A3}"]') && !document.querySelector('[data-client-appt="${A1}"]')`)));

  section("Update status: Valid-Quoting, with a potential premium");
  await client.go("/appointments", 5000);
  await when(client, `!!document.querySelector('[data-update-status="${A1}"]')`);
  await client.click(`[data-update-status="${A1}"]`);
  await when(client, `!!document.querySelector('[data-update-dialog="${A1}"]')`);
  check("nine statuses to choose one from", (await client.ev("document.querySelectorAll('[data-status-option]').length")) === 9);
  check("…no notes box until one is chosen", !(await client.ev("!!document.querySelector('[data-update-note]')")));
  await client.click('[data-status-option="valid_quoting"]');
  check("Valid-Quoting asks for the potential premium, and notes", Boolean(await when(client, "!!document.querySelector('[data-potential-premium]') && !!document.querySelector('[data-update-note]')")));
  await client.fill("[data-potential-premium]", "25,000");
  await client.ev("document.querySelector('[data-update-note]').focus(), true");
  const stamped = await client.ev("document.querySelector('[data-update-note]').value");
  await client.fill("[data-update-note]", `${stamped}${TAG} Quoting GL and WC, need loss runs`);
  await client.click("[data-save-update]", "Save");
  await until(() => sql(`select coalesce(client_result, '') from public.appointments where id = ${A1}`) === "valid_quoting" || null, { timeout: 10000 });
  check("saved: Valid-Quoting at $25,000", sql(`select client_result || ' ' || quoted_premium::int from public.appointments where id = ${A1}`) === "valid_quoting 25000");
  const note = sql(`select note from public.appointment_updates where appointment_id = ${A1} order by id desc limit 1`);
  check("…its note kept, stamped with the day and their name", note.includes("need loss runs") && note.length > `${TAG} Quoting GL and WC, need loss runs`.length, note);
  // The body (quoted-printable: soft line breaks joined); the subject is encoded for its "·".
  const body = (m) => String(m?.raw ?? "").replace(/=\r?\n/g, "").replace(/=3D/g, "=");
  const updateMail = (to) => mail.messages.find((m) => m.to.some((t) => t.includes(to)) && /Potential premium:? \$25,000/.test(body(m)));
  check("…and emailed: the administrators and the manager who set it", Boolean(await until(() => (updateMail("admin@beacon.test") && updateMail("sean@beacon.test")) || null, { timeout: 15000 })),
    JSON.stringify(mail.messages.map((m) => m.to)));
  // Sean (Dec 2026): "show the lead info like the appt emails do instead of the open the lead link".
  const sheetMail = body(updateMail("admin@beacon.test"));
  check("…the update on top, then the lead itself, as the appointment emails have it",
    /data-update-status/.test(sheetMail) && sheetMail.includes("Valid-Quoting") && /THE LEAD/.test(sheetMail.toUpperCase())
      && /CLIENT INFORMATION/.test(sheetMail.toUpperCase()) && /PROSPECT/.test(sheetMail.toUpperCase()) && sheetMail.includes("Open in Lighthouse"),
    sheetMail.slice(0, 300));
  check("…the administrators and the manager who set it are told", sql(`select count(distinct user_id) from public.notifications where link = '/leads/${L1}?tab=updates' and title like 'Appointment update: Valid-Quoting%' and user_id in (${ADMIN}, ${SEAN})`) === "2");
  // Sean (Dec 2026): the client after the business, "so we know who it's for".
  const subject = sql(`select title from public.notifications where link = '/leads/${L1}?tab=updates' and title like 'Appointment update: Valid-Quoting%' limit 1`);
  check("…the business, then the client", subject.endsWith(` - ${TAG} Insurance`), subject);
  check("…and the row shows it", Boolean(await when(client, `/Valid-Quoting/.test(document.querySelector('[data-client-appt="${A1}"]')?.innerText ?? '') && /\\$25,000/.test(document.querySelector('[data-client-appt="${A1}"]')?.innerText ?? '')`)));

  section("Sold Account: each line's premium and carrier, and the total");
  await client.click(`[data-update-status="${A1}"]`);
  await when(client, `!!document.querySelector('[data-update-dialog="${A1}"]')`);
  await client.click('[data-status-option="sold"]');
  check("the seven policy lines, each with a carrier to choose", Boolean(await when(client, "document.querySelectorAll('[data-sold-line]').length === 7")));
  await client.fill('[data-line-premium="liability"]', "10,000");
  await client.fill('[data-line-carrier="liability"]', carrier);
  // Sean, Dec 2026: the carrier isn't required, and one not on the list can be typed.
  await client.fill('[data-line-premium="auto"]', "2,000");
  await client.fill('[data-line-carrier="auto"]', `${TAG} Smalltown Mutual`);
  await client.fill('[data-line-premium="eo"]', "500");
  check("a carrier not on the list: said, and kept", Boolean(await when(client, `/kept as typed/.test(document.querySelector('[data-sold-line="auto"]')?.innerText ?? '')`)));
  check("the total adds up as they type", /\$12,500/.test(await client.ev("document.querySelector('[data-total-premium]')?.innerText ?? ''")));
  // Sean (Dec 2026): sales are often updated months later; the Date Closed puts them in the month they were made.
  const closedField = `[data-update-dialog="${A1}"] [data-closed-on] input[aria-label="Date closed"]`;
  const shownClosed = await client.ev(`document.querySelector('${closedField}')?.value ?? null`);
  const typed = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}/${iso.slice(0, 4)}`;
  // Today as their computer has it (late in the evening, the business's tomorrow).
  const theirToday = await client.ev("(() => { const d = new Date(); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; })()");
  check("a Date Closed, today to begin with", shownClosed === theirToday, `${shownClosed} (want ${theirToday})`);
  const closedOn = sql(`select ('${startMonth}'::date + 14)::text`);
  await client.ev(`document.querySelector('${closedField}').focus()`);
  await client.fill(closedField, typed(closedOn));
  await client.key("Tab");
  await sleep(200);
  await client.click("[data-save-update]", "Save");
  await until(() => sql(`select coalesce(client_result, '') from public.appointments where id = ${A1}`) === "sold" || null, { timeout: 10000 });
  check("saved: Sold Account, $12,500 written over three lines", sql(`select written_premium::int || ' ' || jsonb_array_length(sold_lines) from public.appointments where id = ${A1}`) === "12500 3");
  const carriers = sql(`select string_agg(l->>'line' || '=' || coalesce(l->>'carrier', 'none'), ',' order by l->>'line') from public.appointments a, jsonb_array_elements(a.sold_lines) l where a.id = ${A1}`);
  check("…each carrier as given: listed, typed, or none", carriers === `auto=${TAG} Smalltown Mutual,eo=none,liability=${carrier}`, carriers);
  check("…and the window closes", Boolean(await when(client, `!document.querySelector('[data-update-dialog="${A1}"]')`, 8000)));
  check("…closed on the day given, kept with the update", sql(`select a.sold_on || '|' || (select u.closed_on from public.appointment_updates u where u.appointment_id = a.id order by u.id desc limit 1) from public.appointments a where a.id = ${A1}`) === `${closedOn}|${closedOn}`);
  check("…the list says the day it closed, not the day it was entered (Dec 2026)",
    Boolean(await when(client, `!!document.querySelector('[data-sold-on="${closedOn}"]') && /Closed /.test(document.querySelector('[data-sold-on="${closedOn}"]').textContent)`, 8000)));
  const inMonth = sql(`select m->>'written' from jsonb_array_elements(public.client_sales(${company}, null)->'months') m where m->>'key' = to_char('${closedOn}'::date, 'YYYY-MM')`);
  check("…and the Sale Pipeline has it in the month it closed, not this one", Number(inMonth) === 12500, inMonth);

  // A second one: Invalid, said in time for the credit.
  await client.click(`[data-update-status="${A4}"]`);
  await when(client, `!!document.querySelector('[data-update-dialog="${A4}"]')`);
  await client.click(`[data-update-dialog="${A4}"] [data-status-option="invalid"]`);
  await client.click(`[data-update-dialog="${A4}"] [data-save-update]`, "Save");
  await until(() => sql(`select coalesce(client_result, '') from public.appointments where id = ${A4}`) === "invalid" || null, { timeout: 10000 });
  check("an Invalid one, in time", sql(`select client_result from public.appointments where id = ${A4}`) === "invalid");

  section("Their dashboard: results and the Sale Pipeline");
  await client.go("/", 6000);
  const results = await when(client, `Object.fromEntries([...document.querySelectorAll('[data-client-result]')].map((r) => [r.dataset.clientResult, r.innerText.replace(/\\s+/g, ' ')]))`);
  check("Appointment Results in the nine statuses", /Sold Account 1/.test(results?.sold ?? "") && /Pending Appointment 1/.test(results?.pending_appointment ?? "")
    && /Invalid 1/.test(results?.invalid ?? ""), JSON.stringify(results));
  const startLabel = sql(`select to_char('${startMonth}'::date, 'Mon')`);
  const months = await client.ev("[...document.querySelectorAll('[data-sale-pipeline] .mt-1.flex span')].map((s) => s.textContent)");
  // From the client's start to today (Sean, Dec 2026); no Client since: its first project's start.
  const monthsSince = (d) => Number(sql(`select (extract(year from age(date_trunc('month', '${today}'::date), date_trunc('month', '${d}'::date))) * 12
    + extract(month from age(date_trunc('month', '${today}'::date), date_trunc('month', '${d}'::date))))::int + 1`));
  check("the Sale Pipeline runs from the client's start (its first project's) to today", months?.[0] === startLabel && months.length === monthsSince(startMonth), JSON.stringify(months));
  check("…from that day", (await client.ev("document.querySelector('[data-sale-pipeline]')?.dataset.saleStart")) === sql(`select ('${startMonth}'::date + 4)::text`));
  const stat = (k) => client.ev(`document.querySelector('[data-sale-stat="${k}"]')?.innerText.replace(/\\s+/g, ' ')`);
  check("…premium written from the Sold Account total", /\$12,500/.test((await stat("written")) ?? ""), await stat("written"));
  check("…a project list: all, or one", Boolean(await client.ev("!!document.querySelector('[data-sale-pipeline] button, [data-sale-pipeline] select')")));
  await client.go(`/?sp=${P2}`, 5000);
  check("one project alone: its own start, nothing written yet", /\$0/.test((await when(client, `document.querySelector('[data-sale-stat="written"]')?.innerText`)) ?? "")
    && (await client.ev("document.querySelector('[data-sale-pipeline]')?.dataset.saleStart")) === sql(`select ('${startMonth}'::date + 40)::text`));
  // Client since set (the client's start date): from it.
  const since = sql(`select ('${startMonth}'::date - 60)::text`);
  sql(`update public.companies set subscription_start = '${since}' where id = ${company}`);
  await client.go("/", 5000);
  check("Client since set: from it", (await when(client, `document.querySelector('[data-sale-pipeline]')?.dataset.saleStart`)) === since
    && (await client.ev("document.querySelectorAll('[data-sale-pipeline] .mt-1.flex span').length")) === monthsSince(since));
  sql(`update public.companies set subscription_start = null where id = ${company}`);

  // A range of days (Sean, Dec 2026: "July to July", or back several years since they started).
  const ranged = (from, to) => JSON.parse(sql(`select public.client_sales(${company}, null, '${from}', ${to ? `'${to}'` : "null"})`));
  const longAgo = sql(`select ('${closedOn}'::date - 400)::text`);
  const wide = ranged(longAgo, null);
  check("the Sale Pipeline over a range: the sale closed in it, a month at a time to today",
    Number(wide.written) === 12500 && wide.ranged === true && wide.months.length === Number(sql(`select (extract(year from age(date_trunc('month', '${today}'::date), date_trunc('month', '${longAgo}'::date))) * 12
      + extract(month from age(date_trunc('month', '${today}'::date), date_trunc('month', '${longAgo}'::date))))::int + 1`)), JSON.stringify({ written: wide.written, n: wide.months.length }));
  check("…over a year: each month with its year", /^[A-Z][a-z]{2} \d{2}$/.test(wide.months[0]?.label ?? ""), wide.months[0]?.label);
  check("…one that ends before the sale closed: none of it", Number(ranged(longAgo, sql(`select ('${closedOn}'::date - 1)::text`)).written) === 0);
  await client.go(`/?sf=${longAgo}&st=${today}`, 5000);
  const rangeNote = (await when(client, `document.querySelector('[data-sale-stat="written"]')?.innerText.replace(/\\s+/g, ' ')`)) ?? "";
  check("on their dashboard: the range's premium, and its days under it", /\$12,500/.test(rangeNote) && new RegExp(String(Number(longAgo.slice(0, 4)))).test(rangeNote), rangeNote);
  check("…its months across", (await client.ev("document.querySelectorAll('[data-sale-pipeline] .mt-1.flex span').length")) === wide.months.length);
  check("…the range picker and a Reset back to the client's start", Boolean(await client.ev("!!document.querySelector('[data-sales-range] [data-range-trigger], [data-sales-range] button') && !!document.querySelector('[data-sales-range-reset]')")));

  section("The client's lead page");
  await client.go(`/leads/${L1}`, 6000);
  check("Remind Me, for their own calendar", Boolean(await when(client, "!!document.querySelector('[data-reminders] [data-set-reminder]')")));
  const callResult = await client.ev("document.querySelector('[data-client-call-result]')?.innerText.replace(/\\s+/g, ' ') ?? ''");
  check("the Call Result: the result, the appointment's day and time, how it went", /Appointment/.test(callResult) && /10:00 AM/.test(callResult) && /Sold Account/.test(callResult), callResult);
  check("…the project calendar in view", Boolean(await client.ev("!!document.querySelector('[data-project-calendar]')")));
  await client.go(`/leads/${L1}?tab=updates`, 6000);
  const theirs = (await when(client, "document.querySelector('[data-appointment-updates]')?.innerText.replace(/\\s+/g, ' ')")) ?? "";
  check("…the lead's Appointment Updates, open to the client too", /Sold Account/.test(theirs) && /Valid-Quoting/.test(theirs) && /need loss runs/.test(theirs), theirs.slice(0, 200));
  check("…and not the call result buttons (Stays on my list)", !/Stays on my list/i.test(await client.ev("document.body.innerText")));
  const clientAuth = sql(`select auth_id from public.users where id = ${CLIENT}`);
  const reminder = sql(`set local role authenticated;
    select set_config('request.jwt.claims', json_build_object('sub', '${clientAuth}', 'role', 'authenticated')::text, true);
    select public.set_reminder(${L1}, '${today}'::date + 1, '9:00 AM', ${lit(TAG)})->>'id'`).split("\n").at(-1);
  check("a client may set a reminder on their own lead", /^\d+$/.test(reminder), reminder);
  sql(`delete from public.reminders where note = ${lit(TAG)}`);

  section("Administrators: the lead's history and Appointment Updates");
  await admin.go(`/leads/${L1}?tab=updates`, 6000);
  const history = (await when(admin, "document.querySelector('[data-appointment-updates]')?.innerText.replace(/\\s+/g, ' ')")) ?? "";
  check("the lead's Appointment Updates: each update, when, by whom, with the note", /Sold Account/.test(history) && /Valid-Quoting/.test(history)
    && /need loss runs/.test(history) && /\$12,500/.test(history) && /\(client\)/.test(history), history.slice(0, 300));
  await admin.go(`/reports/appointment-updates?client=${company}`, 6000);
  const feed = (await when(admin, "document.querySelector('[data-updates-table]')?.innerText.replace(/\\s+/g, ' ')")) ?? "";
  check("Appointment Updates lists them as they came in", (await admin.ev("document.querySelectorAll('[data-update-row]').length")) === 3
    && /Sold Account/.test(feed) && /Invalid/.test(feed), feed.slice(0, 300));
  // Sean (Dec 2026): "Please show the years on the Updated and Appointment columns".
  const years = await admin.ev(`[...document.querySelectorAll('[data-update-row]')].map((r) => [r.cells[0].innerText, r.cells[2].innerText])`);
  check("…the Updated and Appointment columns with their years", years?.length === 3 && years.every(([at, appt]) => /, \d{4}, \d{1,2}:\d{2} [AP]M$/.test(at) && /^[A-Z][a-z]{2} \d{1,2}, \d{4}/.test(appt)), JSON.stringify(years));

  section("Appointment Updates by Sales Rep, and sending one on");
  sql(`update public.companies set sales_rep_id = ${ADMIN} where id = ${company}`);
  await admin.go("/reports/appointment-updates", 6000);
  const repShown = await when(admin, "document.querySelector('button[data-param=\"rep\"]')?.textContent.trim()");
  const mine = await admin.ev(`[...document.querySelectorAll('[data-update-row]')].map((r) => r.innerText).join(' ')`);
  check("to begin with, the signed-in admin's own clients (they are this client's Sales Rep)", /\(me\)/.test(repShown ?? "") && mine.includes(`${TAG} Insurance`), repShown);
  await admin.go(`/reports/appointment-updates?rep=${SEAN}`, 5000);
  check("another Sales Rep: not this client's", !(await admin.ev(`document.body.innerText.includes(${JSON.stringify(`${TAG} Insurance`)})`)));
  await admin.go(`/reports/appointment-updates?rep=all&client=${company}`, 5000);
  check("All: everyone's", Boolean(await when(admin, "document.querySelectorAll('[data-update-row]').length === 3")));
  await admin.click("[data-update-message]");
  await when(admin, "!!document.querySelector('[data-update-message-form]')");
  check("the button by the manager: to that manager to begin with, the update and a link to the lead",
    (await admin.ev("document.querySelector('[data-update-message-form] select[name=user_ids]')?.value")) === String(SEAN)
    && /Mesa|Churches|Contractors/.test(await admin.ev("document.querySelector('[data-update-summary]')?.innerText ?? ''")),
    JSON.stringify(await admin.ev("({ to: document.querySelector('[data-update-message-form] select[name=user_ids]')?.value, n: document.querySelectorAll('[data-update-message]').length, dialog: document.querySelector('[role=dialog]')?.innerText.slice(0, 200) })")));
  await admin.fill("[data-update-message-form] textarea[name=note]", `${TAG} please call them back and reschedule`);
  await admin.ev("document.querySelector('[data-update-message-form]').requestSubmit()");
  const sent = await until(() => sql(`select coalesce((select title || ' | ' || link || ' | ' || body from public.notifications where user_id = ${SEAN} and body like ${lit(`%${TAG} please call them back%`)} order by id desc limit 1), '')`) || null, { timeout: 15000 });
  check("…sent to them: the update, the note, a link to the lead", /^Appointment update: /.test(sent ?? "") && /\/leads\/\d+\?tab=updates/.test(sent) && sent.includes("Note: "), sent);

  section("Reminders to update: the 2nd and 4th business day");
  const run = sql(`select public.nudge_appointment_updates(('${nudgeDay}'::date + time '10:00') at time zone public.business_tz())`);
  const notes = sql(`select string_agg(body, ' || ' order by id) from public.notifications where user_id = ${CLIENT} and link like '/appointments?update=%' and (link = '/appointments?update=${A3}')`);
  check("the 4th day's reminder, for one still at No Status", /by tomorrow in order to receive credit if it was invalid/.test(notes), notes);
  check("…none for those already updated", sql(`select count(*) from public.notifications where user_id = ${CLIENT} and link in ('/appointments?update=${A1}', '/appointments?update=${A4}')`) === "0", run);
  check("…queued to email: the client's people and the project's agent", sql(`select count(*) from public.email_outbox where kind = 'appointment_nudge' and link = '/appointments?update=${A3}'`) === "2");
  sql(`select public.nudge_appointment_updates(('${nudgeDay}'::date + time '11:00') at time zone public.business_tz())`);
  check("…once only", sql(`select count(*) from public.email_outbox where kind = 'appointment_nudge' and link = '/appointments?update=${A3}'`) === "2");
  // A client's reply comes back to their Sales Rep (Sean, Dec 2026: replies to alerts@ came back as errors). An address
  // mail could reach, as a reserved one is never a reply-to; only ever a header in the catcher here.
  const repMail = `salesrep.${Date.now()}@lighthouse-reply.net`;
  REP = Number(sql(`insert into public.users (first_name, last_name, email, role, status) values ('Rep', ${lit(TAG)}, ${lit(repMail)}, 'manager', 'active') returning id`));
  sql(`update public.companies set sales_rep_id = ${REP} where id = ${company}`);
  const res = await fetch(`${APP_URL}/api/appointments/nudge`, { method: "POST", headers: { "content-type": "application/json", "x-push-secret": SECRET }, body: "{}" }).then((r) => r.json());
  const email = await until(() => mail.messages.find((m) => m.to.some((t) => t.includes("client@beacon.test")) && linkTo(m)) ?? null, { timeout: 10000 });
  check("…and emailed, with a link to update it", Boolean(email) && linkTo(email), JSON.stringify(res));
  check("…a reply going to the client's Sales Rep", (email?.headers["reply-to"] ?? "").includes(repMail), email?.headers["reply-to"]);
  check("…and to the project's agent (its Project Info)", Boolean(await until(() => mail.messages.find((m) => m.to.some((t) => t.includes(AGENT_EMAIL)) && linkTo(m)) ?? null, { timeout: 10000 })));
  check("…a reminder's link opens its update", await (async () => {
    await client.go(`/appointments?update=${A3}&project=${P2}`, 5000);
    return Boolean(await when(client, `!!document.querySelector('[data-update-dialog="${A3}"]')`));
  })());
} finally {
  browser.close();
  await mail.close?.();
  if (REP) {
    sql(`update public.companies set sales_rep_id = null where id = ${company}`);
    sql(`delete from public.notifications where user_id = ${REP}`);
    sql(`delete from public.users where id = ${REP}`);
  }
  const like = lit(`${TAG}%`);
  sql(`update public.users set company_id = ${clientCompany} where id = ${CLIENT}`);
  sql(`delete from public.notifications where body like ${lit(`%${TAG}%`)}`);
  sql(`delete from public.notifications where link like '/leads/%?tab=updates' and link in (select '/leads/' || id || '?tab=updates' from public.leads where company_name like ${like})`);
  sql(`delete from public.notifications where link in ('/appointments?update=${A1}', '/appointments?update=${A2}', '/appointments?update=${A3}', '/appointments?update=${A4}')`);
  sql(`delete from public.appointment_nudges where appointment_id in (${A1}, ${A2}, ${A3}, ${A4})`);
  sql(`delete from public.email_outbox where link like '/appointments?update=%' and link in ('/appointments?update=${A1}', '/appointments?update=${A2}', '/appointments?update=${A3}', '/appointments?update=${A4}')
    or link in (select '/leads/' || id || '?tab=updates' from public.leads where company_name like ${like})`);
  sql(`delete from public.project_profiles where project_id = ${P2}`);
  sql(`delete from public.appointments where lead_id in (select id from public.leads where company_name like ${like})`);
  sql(`delete from public.insurance_details where lead_id in (select id from public.leads where company_name like ${like})`);
  sql(`delete from public.leads where company_name like ${like}`);
  sql(`delete from public.projects where id in (${P1}, ${P2})`);
  sql(`delete from public.companies where id = ${company}`);
}

finish("appointment updates");

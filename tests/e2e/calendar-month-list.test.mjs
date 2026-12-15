/**
 * Finding an appointment by its business (Sean, Nov 2026: "I only remember the name… I'm gonna have to go click on
 * every one"): the calendar's month names each day's businesses in its box, and lists the month's appointments under
 * it, searched by name, each a link to its lead. And an appointment project's Appointment Updates for administrators
 * ("sometimes admins need to update the status of the appointments for the client"): the client's list, Update
 * Status on each. The client beside each business, in the day beside the month and the list under it (Sean, Dec 2026:
 * "add client name next to the name of the business"), searched by it too.
 *
 * Removes everything it made.
 *
 *   node tests/run.mjs tests/e2e/calendar-month-list.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `CML ${Date.now()}`;
const userId = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const SEAN = userId("sean@beacon.test");
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const today = sql("select (now() at time zone public.business_tz())::date");
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Insurance`)}) returning id`));
const APPT = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Appts`)}, ${company}, ${typeId("APPT")}, 1) returning id`));
const lead = (name) => Number(sql(`insert into public.leads (company_name, project_id, assigned_user_id, stage) values (${lit(`${TAG} ${name}`)}, ${APPT}, ${SEAN}, 'appt') returning id`));
const GLASS = lead("Compass Glass");
const DEPOT = lead("Water Depot");
for (const [l, time] of [[GLASS, "10:00 AM"], [DEPOT, "1:00 PM"]]) {
  sql(`insert into public.appointments (lead_id, user_id, project_id, appt_date, appt_time) values (${l}, ${SEAN}, ${APPT}, ${lit(today)}, ${lit(time)})`);
}
// One long past, beyond the 60 days the Appointment Updates start on.
const OLD = lead("Harbor Bakery");
const oldDay = sql(`select (${lit(today)}::date - 100)::text`);
sql(`insert into public.appointments (lead_id, user_id, project_id, appt_date, appt_time) values (${OLD}, ${SEAN}, ${APPT}, ${lit(oldDay)}, '9:00 AM')`);

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1200 });

  section("The month: each day's businesses by name");
  await admin.go(`/calendar?view=month&d=${today}`, 6000);
  const day = Number(today.slice(8, 10));
  const names = await until(() => admin.ev(`(() => { const t = [...document.querySelectorAll('[data-day-names] [data-day-name]')].map((e) => e.textContent.trim()).filter((t) => t.includes(${JSON.stringify(TAG)})); return t.length ? t : null; })()`));
  check("today's box names its businesses", Boolean(names) && names.some((n) => n.includes("Compass Glass")), JSON.stringify(names));

  section("…and lists the month under it, searched by name");
  check("the month's list, under the calendar", await admin.ev(`!!document.querySelector('[data-month-list] [data-month-day="${day}"]')`));
  const listed = () => admin.ev(`[...document.querySelectorAll('[data-month-list] [data-list-row]')].map((r) => r.innerText.replace(/\\s+/g, ' '))`);
  check("…with both of ours", (await listed()).filter((t) => t.includes(TAG)).length === 2, JSON.stringify((await listed()).filter((t) => t.includes(TAG))));
  check("…each with its client beside the business", (await listed()).filter((t) => t.includes(TAG)).every((t) => t.includes(`· ${TAG} Insurance`)), JSON.stringify((await listed()).filter((t) => t.includes(TAG))));
  const dayRows = await admin.ev(`[...document.querySelectorAll('[data-list-row]')].filter((r) => !r.closest('[data-month-list]') && r.innerText.includes(${JSON.stringify(TAG)})).map((r) => r.innerText.replace(/\\s+/g, ' '))`);
  check("…and in the day beside the month", dayRows.length === 2 && dayRows.every((t) => t.includes(`· ${TAG} Insurance`)), JSON.stringify(dayRows));
  await admin.fill("[data-month-search]", `${TAG} Insurance`);
  check("searching by the client: its appointments", Boolean(await until(async () => (await listed()).filter((t) => t.includes(TAG)).length === 2 || null)), JSON.stringify(await listed()));
  await admin.fill("[data-month-search]", `${TAG} compass`);
  check("searching the business remembered: that one alone", Boolean(await until(async () => {
    const rows = await listed();
    return rows.length === 1 && rows[0].includes("Compass Glass");
  })), JSON.stringify(await listed()));
  check("…a link straight to its lead", await admin.ev(`document.querySelector('[data-month-list] [data-month-lead]')?.getAttribute('href')`) === `/leads/${GLASS}`);
  await admin.fill("[data-month-search]", "no business is called this");
  check("…nothing matching, said", /No appointment this month matches/.test(await admin.ev(`document.querySelector('[data-month-list]')?.innerText ?? ''`)));

  section("A project's Appointment Updates, for administrators");
  await admin.go(`/projects/${APPT}`, 6000);
  const rows = await until(() => admin.ev(`(() => { const r = [...document.querySelectorAll('[data-project-appt-updates] [data-client-appt]')]; return r.length ? r.map((x) => x.innerText.replace(/\\s+/g, ' ')) : null; })()`));
  check("the project's appointments, as the client sees them", Boolean(rows) && rows.length === 2 && rows.some((r) => r.includes("Compass Glass")), JSON.stringify(rows));
  const span = () => admin.ev(`document.querySelector('[data-appt-updates-span]')?.innerText ?? ''`);
  const harbor = () => admin.ev(`[...document.querySelectorAll('[data-project-appt-updates] [data-client-appt]')].some((r) => r.innerText.includes('Harbor Bakery'))`);
  check("…60 days either side to begin with: not the one 100 days back", /60 days either side/i.test(await span()) && !(await harbor()), await span());
  check("…a date range to pick, and All", await admin.ev(`!!document.querySelector('[data-appt-updates-range] form [aria-haspopup], [data-appt-updates-range] form button') && !!document.querySelector('[data-appt-span="all"]')`));
  check("Update Status on each", await admin.ev(`[...document.querySelectorAll('[data-project-appt-updates] [data-client-appt]')].every((r) => [...r.querySelectorAll('button')].some((b) => /Update status/i.test(b.textContent)))`));
  // Export CSV (Sean, Dec 2026: Mike sends it with his billing): the file the button makes, caught as it is made.
  await admin.ev(`(() => { window.__csv = null; const make = URL.createObjectURL; URL.createObjectURL = (b) => { b.text().then((t) => { window.__csv = t; }); return make(b); }; })()`);
  await admin.click("[data-appt-updates-csv]");
  const csv = (await until(() => admin.ev("window.__csv"), { timeout: 8000 })) ?? "";
  const [head, ...lines] = csv.replace(/^\uFEFF/, "").trim().split(/\r\n/);
  check("Export CSV: every column and the update status, a row an appointment shown",
    /^Business,Location,Project,Agent,Developed,Appt date,Appt time,Appt status,X-Date,Set by,Update status/.test(head)
    && lines.length === Number(await admin.ev("document.querySelectorAll('[data-project-appt-updates] [data-client-appt]').length"))
    && lines.some((l) => l.includes(`${TAG} Water Depot`) && /No Status|Pending Appointment/.test(l)), `${head}\n${lines.slice(0, 2).join("\n")}`);
  await admin.go(`/projects/${APPT}?af=${oldDay}&at=${today}#appointment-updates`, 6000);
  check("a range back far enough: that one too", Boolean(await until(() => harbor())) && !/60 days/.test(await span()), await span());
  await admin.click('[data-appt-span="all"]');
  check("All: every one of them", Boolean(await until(async () => /all of them/i.test(await span()) && (await harbor()) && /^3\b/.test(await span()))), await span());
  await admin.click('[data-appt-span="default"]');
  check("…and back to 60 days either side", Boolean(await until(async () => /60 days either side of today/i.test(await span()) && !(await harbor()))), await span());
} finally {
  browser.close();
  sql(`delete from public.notifications where body like ${lit(`%${TAG}%`)} or title like ${lit(`%${TAG}%`)}`);
  sql(`delete from public.appointment_updates where lead_id in (${GLASS}, ${DEPOT}, ${OLD})`);
  sql(`delete from public.appointments where project_id = ${APPT}`);
  sql(`delete from public.leads where id in (${GLASS}, ${DEPOT}, ${OLD})`);
  sql(`delete from public.projects where id = ${APPT}`);
  sql(`delete from public.companies where id = ${company}`);
}

finish("calendar month list");

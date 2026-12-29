/**
 * Who an appointment is with (Sean, Dec 2026): managers no longer type it; it is the project's contact until the
 * client names the producer taking it, from their Appointments list or the appointment's page (their producers to
 * pick from, or a name typed); the manager sees it as they confirm, and the staff's lists show it. A staff edit of
 * the appointment leaves it alone. The lead's Producer name at the top follows it (Dec 2026). Removes what it made.
 *
 *   node tests/run.mjs tests/e2e/appointment-producer.test.mjs
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `PROD-TEST ${Date.now()}`;
const CLIENT = Number(sql("select id from public.users where email='client@beacon.test'"));
const SEAN = Number(sql("select id from public.users where email='sean@beacon.test'"));
const clientCompany = sql(`select coalesce(company_id::text, 'null') from public.users where id=${CLIENT}`);
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Insurance`)}) returning id`));
const project = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, start_date, contact_name)
  values (${lit(`${TAG} Churches`)}, ${company}, (select id from public.project_types where code='APPT'), 1, current_date - 30, 'Dana Contact') returning id`));
sql(`insert into public.project_profiles (project_id, producers) values (${project}, ${lit(JSON.stringify([{ first: "Josh", last: "Producer", email: "josh@example.test" }, { first: "Kim", last: "Second" }]))}::jsonb)`);
sql(`update public.users set company_id = ${company} where id = ${CLIENT}`);
const appt = sql("select id from public.call_results where project_type = 'APPT' and name = 'Appointment'");
// Its list named another producer (Sean, Dec 2026: "the old producer name still shows at the top of the lead record").
const lead = Number(sql(`insert into public.leads (company_name, contact_name, project_id, result_id, stage, assigned_user_id, city, state, producer_name)
  values (${lit(`${TAG} Fusion Air`)}, 'Pat Jones', ${project}, ${appt}, 'appt', ${SEAN}, 'Mesa', 'AZ', 'Tess Imported') returning id`));
const A = Number(sql(`insert into public.appointments (lead_id, project_id, set_project_id, user_id, appt_date, appt_time, qa_status)
  values (${lead}, ${project}, ${project}, ${SEAN}, current_date + 3, '10:00 AM', 'passed') returning id`));
const repName = () => sql(`select coalesce(rep_name, '') from public.appointments where id = ${A}`);
const banner = (page) => page.ev(`document.querySelector('[data-banner-item="Producer name"] dd')?.textContent ?? ''`);

const browser = await launchBrowser();
try {
  const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage({ width: 1440, height: 950 });

  section("The client's Appointments list");
  await client.go(`/appointments?project=${project}`, 5000);
  await until(() => client.ev(`!!document.querySelector('[data-client-appt="${A}"]')`));
  check("with the project's contact to begin with", (await client.ev(`document.querySelector('[data-client-appt="${A}"] [data-producer-name]')?.textContent`)) === "Dana Contact");
  await client.mouseClick(`[data-client-appt="${A}"] [data-producer-edit]`);
  check("their producers to pick from, and the contact", Boolean(await until(() => client.ev(`(() => { const n = [...document.querySelectorAll('[data-producer-choice]')].map((b) => b.dataset.producerChoice); return n.join('|') === 'Dana Contact|Josh Producer|Kim Second' ? n : null; })()`))));
  await client.click('[data-producer-choice="Josh Producer"]');
  await client.click("[data-producer-save]");
  check("picked: saved as who it's with", Boolean(await until(() => repName() === "Josh Producer", { timeout: 8000 })));
  check("…and shown", Boolean(await until(() => client.ev(`document.querySelector('[data-client-appt="${A}"] [data-producer-name]')?.textContent === 'Josh Producer'`))));

  section("The appointment's page");
  await client.go(`/leads/${lead}`, 5000);
  check("Meeting with on the Call Result", Boolean(await until(() => client.ev(`document.querySelector('[data-client-call-result] [data-producer-name]')?.textContent === 'Josh Producer'`))));
  check("the Producer name at the top is the one picked, not the list's", (await banner(client)) === "Josh Producer", await banner(client));
  await client.mouseClick("[data-client-call-result] [data-producer-edit]");
  await until(() => client.ev(`!!document.querySelector('[data-producer-input]')`));
  await client.fill("[data-producer-input]", "Morgan Typed");
  await client.click("[data-producer-save]");
  check("a name typed in is kept too", Boolean(await until(() => repName() === "Morgan Typed", { timeout: 8000 })));
  await client.go(`/leads/${lead}`, 4000);
  await client.mouseClick("[data-client-call-result] [data-producer-edit]");
  await until(() => client.ev(`!!document.querySelector('[data-producer-input]')`));
  await client.fill("[data-producer-input]", "");
  await client.click("[data-producer-save]");
  check("cleared: the project's contact again (kept blank, to follow the contact)", Boolean(await until(() => repName() === "", { timeout: 8000 })));
  await client.go(`/leads/${lead}`, 4000);
  check("…and the top shows the list's producer again", Boolean(await until(() => banner(client).then((b) => b === "Tess Imported"))), await banner(client));
  sql(`update public.appointments set rep_name = 'Josh Producer' where id = ${A}`);

  section("The manager");
  const sean = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1440, height: 950 });
  await sean.go(`/leads/${lead}`, 5000);
  check("sees who it's with as they confirm", Boolean(await until(() => sean.ev(`document.querySelector('[data-follow-up-with]')?.textContent.includes('Josh Producer')`))));
  check("…can't change it on the page", !(await sean.ev(`!!document.querySelector('[data-producer-edit]')`)));
  check("…and the Producer name at the top is it too", (await banner(sean)) === "Josh Producer", await banner(sean));
  // Moving it (Appointment-Rescheduled): the date and time, and nothing to type for who it's with.
  await sean.click(`[data-follow-up] [data-tip]`, "Resched");
  await until(() => sean.ev(`!!document.querySelector('[data-appt-fields]')`));
  await sleep(300);
  check("no Meeting with to type when setting one", Boolean(await sean.ev(`!!document.querySelector('[data-appt-fields]')`)) && !(await sean.ev(`!!document.querySelector('input[name="rep_name"]')`)));
  check("the lead's Appointments tab says who it's with", (await sean.ev(`document.querySelector('[data-tab-panel="appointments"]')?.textContent ?? ''`)).includes("Josh Producer"));
  await sean.go(`/appointments?project=${project}`, 5000);
  check("…as does the Appointments list", Boolean(await until(() => sean.ev(`document.body.innerText.includes('Josh Producer')`))));

  section("A staff edit leaves it alone");
  sql(`update public.appointments set rep_name = null where id = ${A}`);
  await sean.go(`/appointments?project=${project}`, 4000);
  check("none: the project's contact on the staff list", Boolean(await until(() => sean.ev(`document.body.innerText.includes('Dana Contact')`))));
} finally {
  browser.close();
  sql(`update public.users set company_id = ${clientCompany} where id = ${CLIENT}`);
  sql(`delete from public.activity_log where action = 'appointment.producer' and entity_id = ${A}`);
  sql(`delete from public.appointments where id = ${A}`);
  sql(`delete from public.leads where id = ${lead}`);
  sql(`delete from public.project_profiles where project_id = ${project}`);
  sql(`delete from public.projects where id = ${project}`);
  sql(`delete from public.companies where id = ${company}`);
}

finish("appointment producer");

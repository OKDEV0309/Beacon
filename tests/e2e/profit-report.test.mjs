/**
 * Contracts & Profit (Sean, Dec 2026): a paid-in-advance client's program (15 appointments at $80 and a $399 setup:
 * $1,599), what came in, what was delivered and what it cost in pay, and the profit; each manager's pay and what they
 * delivered; from the project's start. Administrators only.
 *
 * Removes everything it made.
 *
 *   node tests/run.mjs tests/e2e/profit-report.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `PR ${Date.now()}`;
const SEAN = Number(sql("select id from public.users where email = 'sean@beacon.test'"));
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const today = sql("select (now() at time zone public.business_tz())::date");
const start = sql(`select (${lit(today)}::date - 10)::text`);
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Strong Tower`)}) returning id`));
const P = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, start_date, bill_appointment_rate)
  values (${lit(`${TAG} Appts`)}, ${company}, ${typeId("APPT")}, 1, ${lit(start)}, 80) returning id`));
sql(`insert into public.project_funding (project_id, plan, appts, appts_included, setup_fee, payments, first_due) values (${P}, 'advance', 15, true, 399, 1, ${lit(start)})`);
sql(`insert into public.project_payments (project_id, kind, seq, label, due_date, amount, appts, fees, paid_at)
  values (${P}, 'installment', 1, 'Paid in advance', ${lit(start)}, 1599, 15, 399, now() - interval '2 days')`);
// One appointment set and paid for: Sean's $30.
const LEAD = Number(sql(`insert into public.leads (company_name, project_id, assigned_user_id) values (${lit(`${TAG} Business`)}, ${P}, ${SEAN}) returning id`));
const APPT = Number(sql(`insert into public.appointments (lead_id, user_id, project_id, set_project_id, appt_date, appt_time) values (${LEAD}, ${SEAN}, ${P}, ${P}, ${lit(today)}, '10:00 AM') returning id`));
sql(`insert into public.call_records (lead_id, project_id, user_id, call_date) values (${LEAD}, ${P}, ${SEAN}, now() - interval '1 day')`);
sql(`insert into public.pay_events (user_id, project_id, lead_id, appointment_id, kind, amount) values (${SEAN}, ${P}, ${LEAD}, ${APPT}, 'appointment', 30)`);

// Another, set in the old system and brought in with the list.
const OLD = Number(sql(`insert into public.leads (company_name, project_id, stage, import_date) values (${lit(`${TAG} Old Business`)}, ${P}, 'appt', now()) returning id`));
sql(`insert into public.appointments (lead_id, user_id, project_id, set_project_id, appt_date, appt_create_date) values (${OLD}, ${SEAN}, ${P}, ${P}, ${lit(today)}, now() - interval '3 days')`);
const ADMIN = Number(sql("select id from public.users where email = 'admin@beacon.test'"));
// The administrator's own client (they are a Sales Rep), and another Sales Rep's: its funding is in this report (Sean,
// Dec 2026: "the option for sales rep and all"), though not on its project's page.
const MINE = Number(sql(`insert into public.companies (name, sales_rep_id) values (${lit(`${TAG} Mine`)}, ${ADMIN}) returning id`));
const MP = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Mine Appts`)}, ${MINE}, ${typeId("APPT")}, 1) returning id`));
const THEIRS = Number(sql(`insert into public.companies (name, sales_rep_id) values (${lit(`${TAG} Theirs`)}, ${SEAN}) returning id`));
const TP = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Theirs Appts`)}, ${THEIRS}, ${typeId("APPT")}, 1) returning id`));

// A dozen more clients, for a second page (Dec 2026: "implement pagination"): ten clients to a page.
const MANY = Array.from({ length: 12 }, (_, i) => {
  const c = Number(sql(`insert into public.companies (name, sales_rep_id) values (${lit(`${TAG} Paged A${String(i + 1).padStart(2, "0")}`)}, ${ADMIN}) returning id`));
  sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Paged Appts`)}, ${c}, ${typeId("APPT")}, 1)`);
  return c;
});

sql(`update public.projects set bill_appointment_rate = 70 where id = ${TP}`);
sql(`insert into public.project_funding (project_id, plan, appts, appts_included, setup_fee) values (${TP}, 'advance', 26, true, 349)`);
sql(`insert into public.project_payments (project_id, kind, seq, label, due_date, amount, appts, fees) values (${TP}, 'installment', 1, 'Paid in advance', ${lit(today)}, 2169, 26, 349)`);

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1600, height: 1100 });
  const row = (sel) => admin.ev(`document.querySelector('${sel}')?.innerText.replace(/\\s+/g, ' ') ?? null`);

  section("A paid-in-advance program, this year");
  await admin.go(`/reports/profit?client=${company}`, 8000);
  const project = await until(() => row(`[data-profit-project="${P}"]`), { timeout: 15000 });
  check("its contract: $1,599, the appointments and the fee apart", /\$1,599 \$1,200 appts · \$399 fees/.test(project ?? ""), project);
  check("…received in full, nothing owed", /\$1,599 \$0 /.test(project ?? ""), project);
  check("…one appointment delivered at $80, and the setup fee", /\$80 0 leads · 1 appts \$399 setup \$399/.test(project ?? ""), project);
  check("…$30 production pay", /\$30 \$0/.test(project ?? ""), project);
  check("…profit on delivered: $80 + $399 - $30", /\$449/.test(project ?? ""), project);
  check("…and on received: $1,599 - $30", /\$1,569/.test(project ?? ""), project);
  const person = await row(`[data-profit-person="${SEAN}"]`);
  check("the manager: their pay, their appointment, its cost", /Sean/.test(person ?? "") && /\$30/.test(person ?? ""), person);

  section("The old system's work: left out, unless asked for");
  await admin.go(`/reports/profit?client=${company}&old=1`, 8000);
  check("counted: two appointments", /\$160 0 leads · 2 appts/.test((await until(() => row(`[data-profit-project="${P}"]`))) ?? ""), await row(`[data-profit-project="${P}"]`));

  section("Starts on the signed-in Sales Rep's clients; All a pick away");
  await admin.go("/reports/profit", 8000);
  check("theirs, not another's", Boolean(await until(() => row(`[data-profit-project="${MP}"]`))) && !(await row(`[data-profit-project="${TP}"]`)));
  await admin.go("/reports/profit?rep=all", 8000);
  const other = await until(() => row(`[data-profit-project="${TP}"]`));
  check("All: another Sales Rep's too, with its funding: $2,169, all of it owed", /Paid in advance \$2,169 \$1,820 appts · \$349 fees \$0 \$2,169/.test(other ?? "") && !(await row("[data-profit-hidden]")), other);
  await admin.go(`/reports/profit?rep=${SEAN}`, 8000);
  check("that Sales Rep picked: theirs, with its funding, not the administrator's own", /\$2,169/.test((await until(() => row(`[data-profit-project="${TP}"]`))) ?? "") && !(await row(`[data-profit-project="${MP}"]`)));
  await admin.go(`/projects/${TP}`, 6000);
  check("…the project's page still keeps it to its own Sales Rep", !/Program Funding/i.test(await admin.ev("document.querySelector('main')?.innerText ?? document.body.innerText")));
  await admin.go("/reports/profit?rep=all", 8000);
  await until(() => row(`[data-profit-project="${TP}"]`));

  section("Found by typing, the headings locked");
  await admin.fill("[data-profit-search]", `${TAG} theirs`);
  check("that client alone", Boolean(await until(async () => (await admin.ev(`[...document.querySelectorAll('[data-profit-client]')].map((r) => r.dataset.profitClient).join()`)) === String(THEIRS))));
  await admin.fill("[data-profit-search]", "");
  await until(async () => Number(await admin.ev(`document.querySelectorAll('[data-profit-client]').length`)) > 1);
  const locked = await admin.ev(`(() => { const b = document.querySelector('[data-profit-projects] [data-table-scroll]'); const h = b.querySelector('thead'); b.scrollTop = 300; return { scrolls: b.scrollTop > 0, top: Math.round(h.getBoundingClientRect().top - b.getBoundingClientRect().top) }; })()`);
  check("scrolled down, the headings still at the top", locked.scrolls && Math.abs(locked.top) <= 1, JSON.stringify(locked));
  await admin.screenshot(process.env.SHOT ?? "/dev/null");

  section("A page of clients at a time, each client's projects kept together");
  const clientsShown = () => admin.ev(`document.querySelectorAll('[data-profit-client]').length`);
  const pageAt = () => admin.ev(`document.querySelector('[data-profit-page]')?.dataset.profitPage ?? null`);
  await admin.fill("[data-profit-search]", `${TAG} paged`);
  check("ten clients on page 1, with a pager", Boolean(await until(async () => (await clientsShown()) === 10)) && (await pageAt()) === "1", String(await clientsShown()));
  check("…saying which of how many", /Page 1 of 2 · clients 1–10 of 12/.test(await row("[data-profit-pager]") ?? ""), await row("[data-profit-pager]"));
  const projectsOn = () => admin.ev(`document.querySelectorAll('[data-profit-project]').length`);
  check("…each with its project", (await projectsOn()) === 10);
  await admin.ev(`document.querySelector('[data-profit-pager] [aria-label="Page 2"]').click()`);
  check("page 2: the other two", Boolean(await until(async () => (await clientsShown()) === 2)) && (await pageAt()) === "2");
  check("…next turned off on the last page", await admin.ev(`document.querySelector('[data-profit-pager] [aria-label="Next page"]').disabled`));
  await admin.fill("[data-profit-per]", "20");
  check("twenty to a page: all twelve, back on page 1", Boolean(await until(async () => (await clientsShown()) === 12)) && (await pageAt()) === "1");
  await admin.fill("[data-profit-per]", "10");
  await admin.ev(`document.querySelector('[data-profit-pager] [aria-label="Next page"]').click()`);
  await until(async () => (await pageAt()) === "2");
  await admin.fill("[data-profit-search]", `${TAG} paged a0`);
  check("typing starts again from page 1", Boolean(await until(async () => (await clientsShown()) === 9)) && !(await admin.ev(`!!document.querySelector('[data-profit-pager]')`)), String(await clientsShown()));
  await admin.fill("[data-profit-search]", `${TAG} paged`);
  await until(async () => (await clientsShown()) === 10);
  await admin.screenshot(process.env.SHOT_PAGER ?? "/dev/null");

  section("From the project's start");
  await admin.go(`/reports/profit?client=${company}`, 8000);
  const since = await admin.ev(`document.querySelector('[data-profit-period="Since start"]')?.getAttribute('href') ?? null`);
  check("a Since start choice, from its start date", (since ?? "").includes(`from=${start}`) && (since ?? "").includes(`client=${company}`), since);

  section("Administrators only");
  const sean = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1200, height: 900 });
  await sean.go("/reports/profit", 5000);
  check("a manager can't open it", !(await sean.ev(`!!document.querySelector('[data-profit-report]')`)));
} finally {
  browser.close();
  sql(`delete from public.pay_events where project_id = ${P}`);
  sql(`delete from public.call_records where project_id = ${P}`);
  sql(`delete from public.appointments where project_id = ${P}`);
  sql(`delete from public.leads where project_id = ${P}`);
  sql(`delete from public.project_payments where project_id = ${P}`);
  sql(`delete from public.project_funding where project_id = ${P}`);
  sql(`delete from public.project_payments where project_id = ${TP}`);
  sql(`delete from public.project_funding where project_id = ${TP}`);
  sql(`delete from public.projects where id in (${P}, ${MP}, ${TP}) or company_id in (${MANY})`);
  sql(`delete from public.companies where id in (${company}, ${MINE}, ${THEIRS}, ${MANY})`);
}

finish("contracts and profit");

/**
 * Hourly Progress, for the administrators (Sean, Dec 2026): under the person picked, each project they're on with
 * the last day they worked it, that day's calls, leads and appointments, and their names left; the reader's own
 * clients to begin with, All for every one; a project opens its call list at The Last Time They Worked It.
 *
 * Removes what it made.
 *
 *   node tests/run.mjs tests/e2e/manager-projects-worked.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `MPW-TEST ${Date.now()}`;
const userId = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const ADMIN = userId("admin@beacon.test");
const SEAN = userId("sean@beacon.test");
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const TZ = sql(`select public.business_tz()`);
const NO_CONTACT = Number(sql(`select id from public.call_results where name = 'Lead-No Contact' and project_type = 'APPT'`));

// The administrator's client, and another's.
const ours = Number(sql(`insert into public.companies (name, sales_rep_id) values (${lit(`${TAG} Ours`)}, ${ADMIN}) returning id`));
const theirs = Number(sql(`insert into public.companies (name, sales_rep_id) values (${lit(`${TAG} Theirs`)}, null) returning id`));
const project = (name, co) => Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} ${name}`)}, ${co}, ${typeId("APPT")}, 1) returning id`));
const WORKED = project("Worked", ours), NEVER = project("Never", ours), OTHER = project("Other", theirs);
sql(`insert into public.project_assignments (project_id, ae_user_id) values (${WORKED}, ${SEAN}), (${NEVER}, ${SEAN}), (${OTHER}, ${SEAN})`);
const lead = (p, w) => Number(sql(`insert into public.leads (company_name, project_id, assigned_user_id, result_id) values (${lit(`${TAG} ${w}`)}, ${p}, ${SEAN}, ${NO_CONTACT}) returning id`));
const a = lead(WORKED, "A"), b = lead(WORKED, "B");
lead(NEVER, "C");
const o = lead(OTHER, "D");
const at = (daysAgo, time) => `((public.business_today() - ${daysAgo})::timestamp + time '${time}') at time zone ${lit(TZ)}`;
const call = (p, l, when) => sql(`insert into public.call_records (lead_id, project_id, user_id, result_id, call_result, call_date) values (${l}, ${p}, ${SEAN}, ${NO_CONTACT}, 'Lead-No Contact', ${when})`);
// Worked: three calls two days ago (a lead and an appointment credited then), one five days ago; Other: yesterday.
call(WORKED, a, at(2, "09:00")); call(WORKED, b, at(2, "10:00")); call(WORKED, a, at(2, "13:30")); call(WORKED, b, at(5, "09:00"));
call(OTHER, o, at(1, "11:00"));
const pay = (kind, when) => sql(`insert into public.pay_events (user_id, project_id, lead_id, kind, amount, created_at) values (${SEAN}, ${WORKED}, ${a}, '${kind}', 1, ${when})`);
pay("lead", at(2, "09:05")); pay("appointment", at(2, "13:35")); pay("lead", at(5, "09:05"));
const DAY2 = sql(`select (public.business_today() - 2)::text`), DAY1 = sql(`select (public.business_today() - 1)::text`);
const zoneBefore = sql(`select coalesce(timezone_id::text, 'null') from public.users where id = ${SEAN}`);
sql(`update public.users set timezone_id = null where id = ${SEAN}`);

const browser = await launchBrowser();
try {
  const table = (page) => page.ev(`(() => { const c = document.querySelector('[data-manager-projects]'); if (!c) return null;
    return { mode: c.dataset.managerProjects, rows: [...c.querySelectorAll('[data-worked-project]')].map((r) => ({ id: Number(r.dataset.workedProject), day: r.dataset.workedDay,
      cells: [...r.cells].map((td) => td.textContent.trim()), href: r.querySelector('a')?.getAttribute('href') })) }; })()`);
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1400, height: 1000 });

  section("Their projects, the administrator's clients");
  await admin.go(`/reports/hourly?user=${SEAN}`, 6000);
  const mine = await until(() => table(admin));
  const ids = (t) => (t?.rows ?? []).map((r) => r.id).filter((id) => [WORKED, NEVER, OTHER].includes(id));
  check("under Hourly Progress: the person's projects, my clients' only", mine?.mode === "mine" && ids(mine).join() === [WORKED, NEVER].join(), JSON.stringify(mine));
  const worked = mine?.rows.find((r) => r.id === WORKED);
  check("…the last day worked", worked?.day === DAY2 && /2 days ago/.test(worked.cells[3]), JSON.stringify(worked));
  check("…that day's calls, leads, appointments, and names left", JSON.stringify(worked?.cells.slice(4)) === JSON.stringify(["3", "1", "1", "2"]), JSON.stringify(worked?.cells));
  check("…never worked: Never, after the worked ones", mine?.rows.find((r) => r.id === NEVER)?.cells[3] === "Never", JSON.stringify(mine?.rows));
  check("…a project opens its call list at the last time worked", worked?.href === `/work/${WORKED}?rep=${SEAN}#last-worked`, worked?.href);

  section("All clients");
  await admin.go(`/reports/hourly?user=${SEAN}&clients=all`, 6000);
  const all = await until(async () => { const t = await table(admin); return t?.mode === "all" ? t : null; });
  check("every project of theirs, most recently worked first", ids(all).join() === [OTHER, WORKED, NEVER].join() && all.rows.find((r) => r.id === OTHER)?.day === DAY1, JSON.stringify(all?.rows));
  check("the day before keeps All", await admin.ev(`[...document.querySelectorAll('a[aria-label="The day before"]')].every((x) => x.href.includes('clients=all'))`));

  section("Opening one");
  await admin.go(`/reports/hourly?user=${SEAN}`, 6000);
  await until(() => table(admin));
  await admin.click(`[data-worked-project="${WORKED}"] a`);
  await until(async () => (await admin.url()).includes(`/work/${WORKED}`));
  const card = await until(() => admin.ev(`(() => { const c = document.querySelector('#last-worked'); return c ? { day: c.dataset.lastWorked, text: c.textContent } : null; })()`));
  check("Sean's call list, at The Last Time Sean Worked It: that day", card?.day === DAY2 && /The Last Time Sean Worked It/i.test(card.text) && /3 calls/.test(card.text), JSON.stringify(card)?.slice(0, 300));

  section("Not for a manager");
  const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage({ width: 1400, height: 1000 });
  await mike.go(`/reports/hourly?user=${SEAN}`, 6000);
  await until(() => mike.ev(`!!document.querySelector('[data-hourly-chart]')`));
  check("a manager sees Hourly Progress without it", !(await mike.ev(`!!document.querySelector('[data-manager-projects]')`)));
} finally {
  browser.close();
  sql(`update public.users set timezone_id = ${zoneBefore} where id = ${SEAN}`);
  for (const p of [WORKED, NEVER, OTHER]) {
    sql(`delete from public.pay_events where project_id = ${p}`);
    sql(`delete from public.call_records where project_id = ${p}`);
    sql(`delete from public.leads where project_id = ${p}`);
    sql(`delete from public.project_assignments where project_id = ${p}`);
    sql(`delete from public.projects where id = ${p}`);
  }
  sql(`delete from public.companies where id in (${ours}, ${theirs})`);
}
finish("manager projects worked");

/**
 * The Last Time You Worked It, on a project's call list (Sean, Dec 2026, for Jen: My Projects says "4 days ago";
 * what was done then?): the day and hours of the last calls logged on it, how many, their results, and each name
 * called, opening its lead sheet. Only that day's, and only the rep's own; a manager looking at a rep's list sees
 * the rep's. On the clock of whoever made the calls (Sean, Dec 2026: "the time zone for the manager"): Sean's
 * Central; Mike, with none set, the business's.
 *
 * Removes what it made.
 *
 *   node tests/run.mjs tests/e2e/last-worked.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `LW-TEST ${Date.now()}`;
const userId = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const SEAN = userId("sean@beacon.test");
const MIKE = userId("mike@beacon.test");
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const TZ = sql(`select public.business_tz()`);
const NO_CONTACT = Number(sql(`select id from public.call_results where name = 'Lead-No Contact' and project_type = 'APPT'`));
const LEFT_MESSAGE = Number(sql(`select id from public.call_results where name = 'Lead-Left Message' and project_type = 'APPT'`));

const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Insurance`)}) returning id`));
const APPT = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, state) values (${lit(`${TAG} Appts`)}, ${company}, ${typeId("APPT")}, 1, 'WI') returning id`));
sql(`insert into public.project_assignments (project_id, ae_user_id) values (${APPT}, ${SEAN}), (${APPT}, ${MIKE})`);
const leads = ["Alpha", "Bravo", "Charlie", "Delta"].map((w) => Number(sql(
  `insert into public.leads (company_name, contact_name, project_id, assigned_user_id) values (${lit(`${TAG} ${w} Co`)}, 'Pat ${w}', ${APPT}, ${SEAN}) returning id`)));
// Four days ago where the business is: 9:15, 9:40 and 11:05 in the morning; six days ago, another; Mike, yesterday.
const at = (daysAgo, time) => `((public.business_today() - ${daysAgo})::timestamp + time '${time}') at time zone ${lit(TZ)}`;
const DAY = sql(`select (public.business_today() - 4)::text`);
const log = (lead, user, result, when) => sql(`insert into public.call_records (lead_id, project_id, user_id, result_id, call_result, call_date)
  values (${lead}, ${APPT}, ${user}, ${result}, (select name from public.call_results where id = ${result}), ${when})`);
log(leads[0], SEAN, NO_CONTACT, at(4, "09:15"));
log(leads[1], SEAN, LEFT_MESSAGE, at(4, "09:40"));
log(leads[2], SEAN, NO_CONTACT, at(4, "11:05"));
log(leads[3], SEAN, LEFT_MESSAGE, at(6, "14:00"));
log(leads[3], MIKE, NO_CONTACT, at(1, "10:00"));

const zonesBefore = sql(`select string_agg(id || ':' || coalesce(timezone_id::text, 'null'), ',') from public.users where id in (${SEAN}, ${MIKE})`);
sql(`update public.users set timezone_id = (select id from public.timezones where iana = 'America/Chicago') where id = ${SEAN}`);
sql(`update public.users set timezone_id = null where id = ${MIKE}`);
const browser = await launchBrowser();
try {
  const card = (page) => page.ev(`(() => { const c = document.querySelector('[data-last-worked]'); if (!c) return null;
    return { day: c.dataset.lastWorked, head: c.querySelector('h2,h3,[data-section-label]')?.textContent ?? c.textContent.slice(0, 60),
      summary: c.querySelector('[data-last-worked-summary]')?.textContent.trim(),
      results: [...c.querySelectorAll('[data-last-worked-results] li')].map((l) => l.textContent.trim()),
      calls: [...c.querySelectorAll('[data-last-worked-call]')].map((r) => ({ lead: Number(r.dataset.lastWorkedCall), text: r.textContent.trim(), href: r.querySelector('a')?.getAttribute('href') })) }; })()`);

  section("Sean's own list");
  const sean = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1400, height: 1000 });
  await sean.go(`/work/${APPT}`, 6000);
  const mine = await until(() => card(sean));
  check("under Best Times: the last day he worked it", mine?.day === DAY, JSON.stringify(mine));
  check("…its hours on his clock (Central), and how many calls", /10:15 AM – 12:05 PM CST/.test(mine?.summary ?? "") && /3 calls/.test(mine?.summary ?? "") && /4 days ago/.test(mine?.summary ?? ""), mine?.summary);
  check("…the results they came to", JSON.stringify(mine?.results) === JSON.stringify(["Lead-No Contact 2", "Lead-Left Message 1"]), JSON.stringify(mine?.results));
  check("…each name called, in order, with its time and result", mine?.calls.map((c) => c.lead).join() === leads.slice(0, 3).join()
    && mine.calls[0].text.includes("10:15 AM") && mine.calls[0].text.includes(`${TAG} Alpha Co`) && mine.calls[0].text.includes("Pat Alpha") && mine.calls[1].text.includes("Lead-Left Message"), JSON.stringify(mine?.calls));
  check("…opening its lead sheet on this list", mine?.calls[0].href === `/leads/${leads[0]}?project=${APPT}`, mine?.calls[0].href);
  check("not an earlier day's, nor another manager's", !mine?.calls.some((c) => c.lead === leads[3]), JSON.stringify(mine?.calls));
  await sean.click("[data-last-worked-call] a", `${TAG} Bravo Co`);
  check("a name opens its lead sheet", await until(async () => (await sean.url()).includes(`/leads/${leads[1]}`)), await sean.url());

  section("A manager looking at Sean's list");
  const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage({ width: 1400, height: 1000 });
  await mike.go(`/work/${APPT}?rep=${SEAN}`, 6000);
  const his = await until(() => card(mike));
  check("Sean's last day, named as his, on his clock", his?.day === DAY && /Sean/.test(await mike.ev(`document.querySelector('[data-last-worked]').textContent`))
    && /10:15 AM – 12:05 PM CST/.test(his.summary), JSON.stringify(his));
  await mike.go(`/work/${APPT}`, 6000);
  const mikes = await until(() => card(mike));
  check("…and on his own list, his own: yesterday, one call, on the business's clock (no time zone of his own)", mikes?.calls.length === 1 && /yesterday/.test(mikes.summary) && /1 call\b/.test(mikes.summary)
    && /10:00 AM MST/.test(mikes.summary), JSON.stringify(mikes));

  section("Never worked");
  sql(`delete from public.call_records where project_id = ${APPT} and user_id = ${MIKE}`);
  await mike.go(`/work/${APPT}`, 6000);
  await until(() => mike.ev(`!!document.querySelector('[data-project-best-times]') || document.body.textContent.includes('Names to Call')`));
  check("no card", !(await mike.ev(`!!document.querySelector('[data-last-worked]')`)));
} finally {
  browser.close();
  for (const pair of zonesBefore.split(",")) { const [id, tz] = pair.split(":"); sql(`update public.users set timezone_id = ${tz} where id = ${id}`); }
  sql(`delete from public.call_records where project_id = ${APPT}`);
  sql(`delete from public.leads where project_id = ${APPT}`);
  sql(`delete from public.project_assignments where project_id = ${APPT}`);
  sql(`delete from public.projects where id = ${APPT}`);
  sql(`delete from public.companies where id = ${company}`);
}
finish("last worked");

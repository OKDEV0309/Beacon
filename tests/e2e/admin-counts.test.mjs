/**
 * Counts that mean what they say, and the rest of Sean's Oct 2026 notes, in
 * the browser:
 *
 *   Projects          Leads Across Campaigns counts leads, "in the
 *                     pipeline"; a project's Leads are leads, with what it
 *                     still has to call beside them
 *   Account Managers  leads held apart from the leads called
 *   Dashboard         Leads and Appointments developed by the managers, by
 *                     day, pay period, week or month; the managers' calendar
 *                     in place of Today's Schedule, with All
 *   Users             work phone and extension, mobile, state, time zone,
 *                     date of birth and start date
 *   Lead email        begun with the greeting, signed with the manager's
 *                     name, the client and their work phone
 *
 * Puts back everything it changed.
 *
 *   node tests/run.mjs tests/e2e/admin-counts.test.mjs
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `AC ${Date.now()}`;
const type = (code) => sql(`select id from public.project_types where code='${code}'`);
const SEAN = Number(sql("select id from public.users where email='sean@beacon.test'"));
const MIKE = Number(sql("select id from public.users where email='mike@beacon.test'"));
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Capital Insurance`)}) returning id`));
// One of the client's agents (a Client login kept to some projects, marked an agent).
const AGENT = Number(sql(`insert into public.users (first_name, last_name, email, role, status, company_id, project_scope, client_agent)
  values (${lit(TAG)}, 'Agent', ${lit(`ac.${Date.now()}.agent@beacon.test`)}, 'client', 'active', ${company}, 'only', true) returning id`));
const APPT = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Appts`)}, ${company}, ${type("APPT")}, 1) returning id`));
sql(`insert into public.project_assignments (project_id, ae_user_id) values (${APPT}, ${SEAN})`);
const lead = Number(sql(`insert into public.leads (company_name, contact_name, email, project_id, assigned_user_id) values (${lit(`${TAG} Delta Door`)}, 'Robert Huff', 'robert@delta.test', ${APPT}, ${SEAN}) returning id`));
const seanBefore = JSON.parse(sql(`select row_to_json(u) from (select phone, phone_ext from public.users where id = ${SEAN}) u`));
const mikeBefore = JSON.parse(sql(`select row_to_json(u) from (select mobile, state, timezone_id, birth_date, start_date from public.users where id = ${MIKE}) u`));
sql(`update public.users set phone = '(602) 555-0100', phone_ext = '203' where id = ${SEAN}`);

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1100 });
  const tile = (label) => admin.ev(`(() => { const t = [...document.querySelectorAll('.stat-label')].find((e) => e.textContent.trim() === ${JSON.stringify(label)})?.closest('[data-panel], [data-stat-tile], .group'); return t ? t.innerText.replace(/\\s+/g, ' ') : null; })()`);

  section("Projects");
  await admin.go("/projects", 5000);
  // The viable leads, still to work (Sean, Dec 2026): not every lead.
  const leads = Number(sql("select count(*) from public.lead_classes c join public.leads l on l.id = c.id where c.stage = 'appt' and c.viable and l.deleted_at is null"));
  const pipeline = await until(() => tile("Leads Across Campaigns"));
  check("Leads Across Campaigns counts the viable leads, still to work", (pipeline ?? "").includes(leads.toLocaleString()) && /viable, still to work/i.test(pipeline ?? "") && !/on the book/i.test(pipeline ?? ""), `${pipeline} (${leads} leads)`);
  // The Appointments Set tile counts appointments, not projects (Sean, Dec 2026), over a time that can be changed.
  const setAll = () => sql(`select count(*) filter (where t.code = 'APPT') || '/' || count(*) filter (where t.code = 'DBDV') from public.appointments a
    join public.projects p on p.id = coalesce(a.set_project_id, a.project_id) and p.deleted_at is null join public.project_types t on t.id = p.project_type_id where a.invalid_at is null and a.deleted_at is null`);
  check("Appointments Set: this month to begin with", /this month/i.test(await admin.ev(`document.querySelector('[data-appts-set-when]')?.innerText ?? ''`)));
  await admin.go("/projects?ap=all&rep=all", 5000);
  const [onAppt, onDbdev] = setAll().split("/").map((n) => Number(n).toLocaleString());
  const setLine = await until(() => admin.ev(`document.querySelector('[data-appts-set]')?.innerText ?? null`));
  check("…All: every one set, by the kind of project it was set on", (setLine ?? "").includes(`${onAppt} appt · ${onDbdev} DB dev`), `${setLine} (${setAll()})`);
  await admin.go("/projects?af=2001-01-01&at=2001-01-31&rep=all", 5000);
  check("…a range of its own", /Jan 1/.test(await admin.ev(`document.querySelector('[data-appts-set-when]')?.innerText ?? ''`)) && /^0 appt · 0 DB dev/.test(await admin.ev(`document.querySelector('[data-appts-set]')?.innerText ?? ''`)));
  await admin.go("/projects", 5000);

  // Oct 2026: the tiles follow the list's Sales Rep, as on the Clients page.
  sql(`update public.companies set sales_rep_id = ${MIKE} where id = ${company}`);
  const mike = sql(`select concat_ws(' ', nullif(first_name, ''), nullif(last_name, '')) from public.users where id = ${MIKE}`);
  const mikes = `(select p.id from public.projects p join public.companies c on c.id = p.company_id where c.sales_rep_id = ${MIKE})`;
  const mikeProjects = Number(sql(`select count(*) from ${mikes} x`));
  const mikeLeads = Number(sql(`select count(*) from public.lead_classes where stage = 'appt' and viable and project_id in ${mikes} and id in (select id from public.leads where deleted_at is null)`));
  await admin.go(`/projects?rep=${MIKE}`, 5000);
  const campaigns = await until(async () => { const t = await tile("Active Campaigns"); return t?.includes(`${mike}'s clients`) && t; });
  check("with a Sales Rep picked, the tiles count that rep's clients' projects", Boolean(campaigns) && campaigns.includes(`${mikeProjects} total`), `${campaigns} (${mikeProjects})`);
  const repLeads = await until(async () => { const t = await tile("Leads Across Campaigns"); return t?.toLowerCase().startsWith(`leads across campaigns ${mikeLeads.toLocaleString()} `) && t; }, { timeout: 8000 });
  check("…and their leads", Boolean(repLeads) && repLeads.includes(`${mike}'s clients`), `${repLeads ?? await tile("Leads Across Campaigns")} (${mikeLeads})`);
  await admin.go("/projects", 5000);

  const heads = await admin.ev(`[...document.querySelectorAll('th')].map((t) => t.textContent.trim())`);
  check("each project's Leads, with what it still has to call beside them", heads.includes("Leads") && heads.includes("To call"), JSON.stringify(heads));

  section("Account Managers");
  await admin.go("/account-managers", 5000);
  const called = await until(() => admin.ev(`document.querySelector('[data-team-stat="leads"]')?.innerText ?? null`));
  check("leads held now, and the leads called over the days counted apart", /Leads Held/i.test(called ?? "") && /now/.test(called ?? "")
    && await admin.ev(`!!document.querySelector('[data-manager-row][data-held] [data-cell="called"]') && !document.querySelector('[data-manager-names]')`), called);

  section("Dashboard");
  await admin.go("/", 6000);
  const leadTile = await until(() => tile("Leads"));
  check("Leads: developed by the managers", /By managers/i.test(leadTile ?? ""), leadTile);
  const switches = await admin.ev(`[...document.querySelectorAll('[data-period-switch="tl"] a')].map((a) => a.textContent.trim())`);
  check("…by day, pay period, week or month", JSON.stringify(switches) === JSON.stringify(["Day", "Pay", "Week", "Month"]), JSON.stringify(switches));
  check("Appointments too", /By managers/i.test((await tile("Appointments")) ?? "") && await admin.ev(`document.querySelectorAll('[data-period-switch="ta"] a').length === 4`));
  await admin.click('[data-period-switch="tl"] a', "Day");
  check("a period picked is kept in the address", Boolean(await until(async () => (await admin.url()).includes("tl=day"))));
  check("the managers' calendar in place of Today's Schedule, with All for every appointment",
    await admin.ev(`!!document.querySelector('[data-my-schedule][data-stacked], [data-my-schedule] [data-stacked]') && document.querySelector('[data-schedule-all]')?.getAttribute('href') === '/appointments'`));

  section("Users");
  // A to Z by name, whatever role is shown (Sean, Nov 2026).
  const names = () => admin.ev(`[...document.querySelectorAll('[data-user-link]')].map((a) => a.textContent.trim())`);
  const aToZ = (list) => list.length > 1 && list.every((n, i) => !i || list[i - 1].localeCompare(n, "en", { sensitivity: "base" }) <= 0);
  // Starts on the managers (Sean, Dec 2026: "so clients don't get mixed in with 'all' to start with").
  const roles = () => admin.ev(`[...document.querySelectorAll('tbody tr')].map((r) => r.cells[1]?.textContent.trim()).filter(Boolean)`);
  await admin.go("/users", 5000);
  const opened = await roles();
  check("Users & Access opens on the managers alone", opened.length > 0 && opened.every((r) => /manager/i.test(r)), JSON.stringify(opened));
  const managers = await names();
  check("…A to Z by name", aToZ(managers) || managers.length < 2, JSON.stringify(managers));
  await admin.click('[role=group][aria-label="Filter by Role"] button', "All");
  await until(async () => /role=all/.test(await admin.url()));
  const all = await roles();
  check("All: everyone, clients too, and says so in the address", all.some((r) => !/manager/i.test(r)) && /role=all/.test(await admin.url()), `${await admin.url()} ${JSON.stringify(all)}`);
  const everyone = await names();
  check("the users A to Z by name", aToZ(everyone), JSON.stringify(everyone));
  await admin.go(`/users?q=${encodeURIComponent("client@beacon.test")}`, 5000);
  check("a link searching for someone looks among everyone", (await names()).length >= 1, JSON.stringify(await names()));
  // Sean, Dec 2026: "nothing comes up for them when I use the 'agent' filter … they come up under 'Client'".
  const listed = async (role) => { await admin.go(`/users?role=${role}&q=${encodeURIComponent(TAG)}`, 5000); return names(); };
  check("Role Agent: a client's agent", (await listed("agent")).some((n) => n.includes(TAG)), JSON.stringify(await names()));
  check("…shown as Agent", (await roles()).every((r) => /^agent/i.test(r)), JSON.stringify(await roles()));
  check("…and not under Client", !(await listed("client")).some((n) => n.includes(TAG)), JSON.stringify(await names()));
  // The tiles: Accounts names every role, adding up to its figure; each chart a bar a role, not one an account.
  await admin.go("/users?role=all", 5000);
  const userTile = (label) => admin.ev(`(() => { const t = [...document.querySelectorAll('[data-panel]')].find((p) => p.querySelector('.stat-label')?.textContent.trim() === ${JSON.stringify(label)}); return t ? { value: t.querySelector('[data-tile-value]')?.textContent.trim(), note: t.querySelector('[data-tile-value]')?.nextElementSibling?.textContent.trim(), text: t.textContent } : null; })()`);
  const accounts = await until(async () => { const t = await userTile("Accounts"); return t && Number(t.value) > 0 ? t : null; });
  const parts = [...(accounts?.note ?? "").matchAll(/(\d+) (admins?|managers?|agents?|clients?)/g)].map((m) => Number(m[1]));
  check("Accounts: admins, managers, agents and clients, adding up", parts.length === 4 && parts.reduce((a, b) => a + b, 0) === Number(accounts.value), JSON.stringify(accounts));
  const activeTile = await userTile("Active");
  check("…Active's chart: a bar a role", ["Admin", "Mgr", "Agent", "Client"].every((k) => activeTile?.text.includes(k)), JSON.stringify(activeTile));
  await admin.go(`/users?q=mike`, 5000);
  await admin.click("[data-user-link]", "Mike");
  await until(() => admin.ev(`!!document.querySelector('[role=dialog] input[name="start_date"]')`));
  const fields = await admin.ev(`[...document.querySelectorAll('[role=dialog] [name]')].map((f) => f.name)`);
  check("work phone and extension, mobile, state, time zone, date of birth and start date",
    ["phone", "phone_ext", "mobile", "state", "timezone_id", "birth_date", "start_date"].every((f) => fields.includes(f)), JSON.stringify(fields));
  await admin.fill('[role=dialog] input[name="mobile"]', "(480) 555-0199");
  await admin.fill('[role=dialog] input[name="state"]', "arizona");
  await admin.fill('[role=dialog] select[name="timezone_id"]', "3");
  // The app's date picker (not the browser's): typed into, as a person would.
  await admin.ev(`document.querySelector('[role=dialog] input[aria-label="Start date"]').focus()`);
  await admin.fill('[role=dialog] input[aria-label="Start date"]', "3/15/2021");
  await admin.key("Tab");
  await sleep(200);
  await admin.click("[role=dialog] button[type=submit]");
  check("…saved, the state written as its code", Boolean(await until(() => sql(`select concat_ws('|', mobile, state, timezone_id, start_date) from public.users where id = ${MIKE}`) === "(480) 555-0199|AZ|3|2021-03-15")),
    sql(`select concat_ws('|', mobile, state, timezone_id, start_date) from public.users where id = ${MIKE}`));

  section("A lead email, signed");
  const sean = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1500, height: 1100 });
  await sean.go(`/leads/${lead}`, 5000);
  await sean.ev(`document.querySelector('[data-email-lead]')?.scrollIntoView({ block: 'center' })`);
  await sean.mouseClick("[data-email-lead]");
  const body = await until(() => sean.ev(`document.querySelector('[role=dialog] textarea[name="body"]')?.value ?? null`));
  check("begun with the greeting, and signed with the manager, the client and their work phone",
    body === `Hi Robert,\n\n\n\nRegards,\nSean Fitzgerald\n${TAG} Capital Insurance\n(602) 555-0100 ext. 203`, JSON.stringify(body));
} finally {
  browser.close();
  sql(`update public.users set phone = ${seanBefore.phone ? lit(seanBefore.phone) : "null"}, phone_ext = ${seanBefore.phone_ext ? lit(seanBefore.phone_ext) : "null"} where id = ${SEAN}`);
  sql(`update public.users set mobile = ${mikeBefore.mobile ? lit(mikeBefore.mobile) : "null"}, state = ${mikeBefore.state ? lit(mikeBefore.state) : "null"},
    timezone_id = ${mikeBefore.timezone_id ?? "null"}, birth_date = ${mikeBefore.birth_date ? lit(mikeBefore.birth_date) : "null"}, start_date = ${mikeBefore.start_date ? lit(mikeBefore.start_date) : "null"} where id = ${MIKE}`);
  sql(`delete from public.leads where id = ${lead}`);
  sql(`delete from public.projects where id = ${APPT}`);
  sql(`delete from public.users where id = ${AGENT}`);
  sql(`delete from public.companies where id = ${company}`);
}
finish("admin counts");

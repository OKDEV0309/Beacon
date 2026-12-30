/**
 * The Account Managers page over days chosen (Sean, Oct 2026): the pay
 * period to begin with, or a day, a week, a month or days of one's own;
 * each manager's leads called (at appointment setting, each once),
 * appointments set, and the appointments and leads of theirs marked invalid,
 * on their row and totalled on the tabs; the hours they worked; what they
 * hold now (leads held, projects not worked in 7 days) as it stands. One
 * Laid out as Sean liked it (Nov 2026): four figures, the team's trend and
 * top performers, the managers in a table (region chips, search, performance
 * bars); a number opens its list, a name the manager's card (the days,
 * changed there too, every figure, their trend, links).
 *
 * Removes everything it made.
 *
 *   node tests/run.mjs tests/e2e/account-managers-page.test.mjs
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `AMP ${Date.now()}`;
const userId = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const [SEAN, MIKE] = [userId("sean@beacon.test"), userId("mike@beacon.test")];
const type = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const result = (t, name) => Number(sql(`select id from public.call_results where project_type=${lit(t)} and name=${lit(name)}`));
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Insurance`)}) returning id`));
const APPT = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Appts`)}, ${company}, ${type("APPT")}, 1) returning id`));
// Sean's: the appointment project (worked today) and one he has never called on (not worked in 7 days).
const STALE = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Stale`)}, ${company}, ${type("APPT")}, 1) returning id`));
sql(`insert into public.project_assignments (project_id, ae_user_id) values (${APPT}, ${SEAN}), (${STALE}, ${SEAN})`);
const lead = (name, extra = "") => Number(sql(`insert into public.leads (company_name, project_id, assigned_user_id${extra ? ", dbdv_user_id" : ""})
  values (${lit(`${TAG} ${name}`)}, ${APPT}, ${SEAN}${extra ? `, ${extra}` : ""}) returning id`));

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1200 });
  // A manager's figures, as their row carries them; the team's on the figures up top.
  const ATTR = { called: "called", appts: "appts", "invalid-appts": "invalidAppts", "invalid-leads": "invalidLeads" };
  const figure = (user, name) => admin.ev(`Number(document.querySelector('[data-manager-row="${user}"]')?.dataset[${JSON.stringify(ATTR[name])}] ?? NaN)`);
  const card = async (user) => Object.fromEntries(await Promise.all(Object.keys(ATTR).map(async (n) => [n, await figure(user, n)])));
  const stat = (name) => admin.ev(`document.querySelector('[data-team-stat="${name}"]')?.innerText.replace(/\\s+/g, ' ') ?? null`);

  section("The pay period, to begin with");
  await admin.go("/account-managers", 5000);
  await until(() => admin.ev(`!!document.querySelector('[data-manager-row="${SEAN}"]')`));
  const switches = await admin.ev(`[...document.querySelectorAll('[data-period-switch="p"] a')].map((a) => [a.textContent.trim(), a.getAttribute('aria-current')])`);
  check("Day, Pay, Week and Month, the pay period chosen", JSON.stringify(switches) === JSON.stringify([["Day", null], ["Pay", "true"], ["Week", null], ["Month", null]]), JSON.stringify(switches));
  check("…a range of one's own beside them", await admin.ev(`!!document.querySelector('[data-manager-custom]')`));
  const stats = await Promise.all(["team", "hours", "leads", "appts"].map(stat));
  check("four figures: team members, hours worked, leads held, appointments",
    /Team Members/.test(stats[0]) && /Hours Worked/.test(stats[1]) && /Leads Held/.test(stats[2]) && /Appointments/.test(stats[3]), JSON.stringify(stats));
  check("the team's activity trend, as lines", await admin.ev(`document.querySelector('[data-team-trend] [data-report-chart]')?.dataset.chartShown`) === "line");
  // Sean (Dec 2026): calls on the same axis made it "a large range of 0-100 to start with with hardly any of the leads/appts bars coming up".
  const trend = await admin.ev(`(() => { const c = document.querySelector('[data-report-chart="team-trend"]'); return c && {
    legend: c.querySelector('[data-chart-legend]')?.innerText.replace(/\\s+/g, ' '), ticks: [...c.querySelectorAll('[data-axis-tick]')].map((t) => Number(t.dataset.axisTick)) }; })()`);
  check("leads and appointments on a chart of their own, counted in fives from 0 to 30 at least",
    /Leads/i.test(trend?.legend ?? "") && /Appointments/i.test(trend?.legend ?? "") && !/Calls/i.test(trend?.legend ?? "")
    && trend.ticks.length >= 7 && trend.ticks.slice(0, 7).join() === "0,5,10,15,20,25,30", JSON.stringify(trend));
  check("…and the calls on one of their own under it", await admin.ev(`!!document.querySelector('[data-team-trend] [data-report-chart="team-calls"]')`));
  check("top performers beside it", await admin.ev(`!!document.querySelector('[data-top-performers]')`));
  const heads = await admin.ev(`[...document.querySelectorAll('[data-manager-board] th')].map((t) => t.textContent.trim()).filter(Boolean)`);
  check("the table: employee, region, hours, leads, calls, appointments, not worked 7+ days, performance",
    JSON.stringify(heads) === JSON.stringify(["Employee", "Region", "Hours", "Leads", "Calls", "Appointments", "Not worked 7+ days", "Performance"]), JSON.stringify(heads));
  const before = { sean: await card(SEAN), mike: await card(MIKE) };

  // Today: Sean calls one lead at appointment setting twice, sets an appointment that is marked invalid,
  // and marks invalid a lead Mike developed.
  const called = lead("Called Twice");
  const bad = lead("Bad Lead", MIKE);
  const call = (l, r) => Number(sql(`insert into public.call_records (lead_id, project_id, user_id, call_date, result_id, stage) values (${l}, ${APPT}, ${SEAN}, now(), ${r}, 'appt') returning id`));
  call(called, result("APPT", "Lead-Left Message"));
  const set = call(called, result("APPT", "Appointment"));
  call(bad, result("APPT", "Lead-Invalid"));
  sql(`insert into public.appointments (lead_id, user_id, project_id, appt_date, appt_time, invalid_at)
    values (${called}, ${SEAN}, ${APPT}, (now() at time zone public.business_tz())::date + 2, '10:00 AM', now())`);
  sql(`insert into public.pay_events (user_id, project_id, lead_id, call_record_id, kind, amount, created_at) values (${SEAN}, ${APPT}, ${called}, ${set}, 'appointment', 40, now())`);

  await admin.go("/account-managers", 5000);
  const after = { sean: await until(async () => { const c = await card(SEAN); return c.called === before.sean.called + 2 ? c : null; }) ?? await card(SEAN), mike: await card(MIKE) };
  check("Sean: the two leads he called, each once", after.sean.called === before.sean.called + 2, JSON.stringify({ before: before.sean, after: after.sean }));
  check("…the appointment he set", after.sean.appts === before.sean.appts + 1, JSON.stringify(after.sean));
  check("…and marked invalid, his", after.sean["invalid-appts"] === before.sean["invalid-appts"] + 1, JSON.stringify(after.sean));
  check("the invalid lead is Mike's, who developed it", after.mike["invalid-leads"] === before.mike["invalid-leads"] + 1 && after.sean["invalid-leads"] === before.sean["invalid-leads"],
    JSON.stringify({ mike: after.mike, sean: after.sean }));
  check("the appointments figure counts them, the invalid one said", /[1-9][0-9,]* Appointments.*[1-9][0-9,]* invalid/.test((await stat("appts")) ?? ""), await stat("appts"));

  section("Region chips, search, performance");
  const rowsShown = () => admin.ev(`document.querySelectorAll('[data-manager-row]').length`);
  const all = await rowsShown();
  const region = await admin.ev(`document.querySelector('[data-region-chip]:not([data-region-chip=""])')?.dataset.regionChip ?? null`);
  const tableHeight = () => admin.ev(`Math.round(document.querySelector('[data-manager-board] [data-table-scroll]').getBoundingClientRect().height)`);
  const pillIn = () => admin.ev(`[...document.querySelectorAll('[data-region-chip]')].filter((c) => c.querySelector(':scope > span[aria-hidden]')).map((c) => c.dataset.regionChip).join(',')`);
  if (region) {
    const fullHeight = await tableHeight();
    check("the highlight on All Regions to begin with", (await pillIn()) === "");
    await admin.click(`[data-region-chip="${region}"]`);
    const only = await until(() => admin.ev(`(() => { const rs = [...document.querySelectorAll('[data-manager-row]')]; return rs.length && rs.every((r) => r.querySelector('[data-cell="region"]').textContent === ${JSON.stringify(region)}) ? rs.length : null; })()`));
    check(`a region chip (${region}) shows its managers alone`, Boolean(only) && only <= all, String(only));
    // Dec 2026: the table keeps its size with fewer rows, and the highlight goes to the region picked.
    await sleep(600);
    check("…the table as tall as with everyone", Math.abs((await tableHeight()) - fullHeight) <= 1, `${fullHeight}px → ${await tableHeight()}px`);
    check("…the highlight on the region picked", (await pillIn()) === region, await pillIn());
    await admin.click('[data-region-chip=""]');
    check("…All Regions, everyone again", Boolean(await until(async () => (await rowsShown()) === all)));
  }
  const seanName = await admin.ev(`document.querySelector('[data-manager-name="${SEAN}"]')?.innerText.trim()`);
  await admin.fill("[data-manager-search]", seanName.split(/\s+/).pop());
  check("searching a name finds them", Boolean(await until(() => admin.ev(`!!document.querySelector('[data-manager-row="${SEAN}"]')`))));
  await admin.fill("[data-manager-search]", "");
  check("each row's performance bar, 0 to 100%, the top performer's at 100%", await admin.ev(`(() => { const p = [...document.querySelectorAll('[data-manager-perf]')].map((e) => Number(e.dataset.managerPerf));
    return p.length && p.every((n) => n >= 0 && n <= 100) && (p.includes(100) || p.every((n) => n === 0)); })()`));
  // In units (Sean, Dec 2026): 1 a lead developed, 2 an appointment set; the bar, a row's units against the most.
  const units = await admin.ev(`[...document.querySelectorAll('[data-manager-row]')].map((r) => { const b = r.querySelector('[data-manager-perf]');
    return { developed: Number(r.dataset.developed), appts: Number(r.dataset.appts), units: Number(b.dataset.managerUnits), perf: Number(b.dataset.managerPerf) }; })`);
  const most = Math.max(0, ...units.map((u) => u.units));
  check("…in units: a lead 1, an appointment 2", units.length && units.every((u) => u.units === u.developed + 2 * u.appts), JSON.stringify(units.slice(0, 5)));
  check("…against the most units", units.every((u) => u.perf === (most ? Math.round((u.units / most) * 100) : 0)), JSON.stringify(units.slice(0, 5)));
  await admin.pointer(`[data-manager-menu="${SEAN}"]`);
  const links = await until(() => admin.ev(`(() => { const a = [...document.querySelectorAll('[role="menu"] a')].map((x) => x.getAttribute('href')); return a.length ? a : null; })()`));
  check("the row's menu: their dashboard, Pay & Hours and Call Log", Boolean(links) && links.includes(`/?view=${SEAN}`) && links.some((h) => h.startsWith(`/reports/pay?user=${SEAN}`)) && links.some((h) => h.startsWith(`/reports/calls?user=${SEAN}`)), JSON.stringify(links));
  await admin.key("Escape");

  section("Projects not worked in 7 days");
  check("Sean's project he's never called on counts; the one he called on today doesn't",
    Number(await admin.ev(`document.querySelector('[data-manager-row="${SEAN}"]')?.dataset.stale`)) >= 1, await admin.ev(`document.querySelector('[data-manager-row="${SEAN}"]')?.dataset.stale`));

  section("A name opens their card");
  await admin.click(`[data-manager-name="${SEAN}"]`);
  await until(() => admin.ev(`!!document.querySelector('[data-manager-dialog="${SEAN}"]')`));
  const figures = await admin.ev(`[...document.querySelectorAll('[data-manager-dialog] [data-manager-figure]')].map((f) => f.dataset.managerFigure)`);
  check("…every figure on it", figures?.length === 8, JSON.stringify(figures));
  check("…their activity trend", await admin.ev(`!!document.querySelector('[data-manager-dialog] [data-manager-trend] [data-report-chart]')`));
  check("…and their dashboard a link away", await admin.ev(`document.querySelector('[data-manager-dialog] [data-manager-link]')?.getAttribute('href')`) === `/?view=${SEAN}`);
  const listOf = async () => until(() => admin.ev(`(() => { const rows = [...document.querySelectorAll('[data-manager-list] [data-manager-list-row]')]; return rows.length ? rows.map((r) => r.innerText.replace(/\\s+/g, ' ')) : null; })()`));
  await admin.click(`[data-manager-dialog] [data-manager-figure="called"]`);
  const calledRows = await listOf();
  check("a figure opens its list: the leads he called, each once", Boolean(calledRows) && calledRows.filter((r) => r.includes(TAG)).length === 2, JSON.stringify(calledRows));
  await admin.click("[data-manager-back]");
  await admin.click(`[data-manager-dialog] [data-manager-figure="stale"]`);
  const staleRows = await listOf();
  check("…the projects not worked: the one he's never called on, not the one he did", Boolean(staleRows) && staleRows.some((r) => r.includes(`${TAG} Stale`) && r.includes("Never")) && !staleRows.some((r) => r.includes(`${TAG} Appts`)), JSON.stringify(staleRows));
  await admin.click("[data-manager-back]");

  section("The days changed on the card, the card stays open");
  await admin.click(`[data-manager-dialog] [data-period-switch="p"] a`, "Day");
  check("…the day chosen, the card still open", Boolean(await until(async () => (await admin.url()).includes("p=day") && (await admin.url()).includes(`m=${SEAN}`)
    && admin.ev(`!!document.querySelector('[data-manager-dialog="${SEAN}"]') && document.querySelector('[data-manager-dialog] [data-period-switch="p"] a[aria-current]')?.textContent.trim() === 'Day'`))), await admin.url());
  check("…its figures today's", Number(await admin.ev(`document.querySelector('[data-manager-dialog] [data-manager-figure="called"] span')?.textContent`)) === 2);
  await admin.key("Escape");
  await until(() => admin.ev(`!document.querySelector('[data-manager-dialog]')`));
  check("closed: the address forgets it", !(await admin.url()).includes("m="), await admin.url());

  section("A number opens its list");
  await admin.click(`[data-manager-row="${SEAN}"] [data-manager-value="appts"]`);
  const apptRows = await listOf();
  check("Sean's appointments: the one he set, its lead", Boolean(apptRows) && apptRows.some((r) => r.includes(`${TAG} Called Twice`)), JSON.stringify(apptRows));
  check("…its lead a link to the lead", Boolean(await admin.ev(`[...document.querySelectorAll('[data-manager-list] a')].some((a) => /^[/]leads[/][0-9]+$/.test(a.getAttribute('href')))`)));
  await admin.key("Escape");

  section("A day, or days of one's own");
  await admin.click('[data-period-switch="p"] a', "Day");
  await until(async () => (await admin.url()).includes("p=day"));
  check("today alone counts them too", Boolean(await until(async () => (await figure(SEAN, "invalid-appts")) >= 1)));
  await admin.go("/account-managers?p=custom&pf=2025-01-01&pt=2025-01-31", 5000);
  const old = await until(async () => { const c = await card(SEAN); return Number.isFinite(c.called) ? c : null; });
  check("January 2025: none of it", old && old.called === 0 && old.appts === 0 && old["invalid-appts"] === 0, JSON.stringify(old));
  check("…the range said beside the picker", /Jan 1/.test((await admin.ev(`document.querySelector('[data-manager-range]')?.textContent`)) ?? ""));
} finally {
  browser.close();
  const like = lit(`${TAG}%`);
  sql(`delete from public.pay_events where project_id = ${APPT}`);
  sql(`delete from public.appointments where project_id = ${APPT}`);
  sql(`delete from public.notifications where body like ${lit(`%${TAG}%`)} or title like ${lit(`%${TAG}%`)}`);
  sql(`delete from public.call_records where project_id = ${APPT}`);
  sql(`delete from public.leads where company_name like ${like}`);
  sql(`delete from public.project_assignments where project_id in (${APPT}, ${STALE})`);
  sql(`delete from public.projects where id in (${APPT}, ${STALE})`);
  sql(`delete from public.companies where id = ${company}`);
}

finish("account managers page");

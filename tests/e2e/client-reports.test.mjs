/**
 * A client's Reports (Sean, Dec 2026): leads counted in the month they were developed (the old template's
 * QA_DATE_DBDV, else when developed here), not the month their project was imported, and only leads developed (not DB
 * dev names still being called); no client rating tile;
 * Top Business Classes, their leads by 2-digit SIC group, beside Appointment Outcomes; Show Rate held out of the
 * appointments already past, none still ahead. Projects' Active Campaigns tile: a client's active projects by kind.
 *
 *   npm run test:e2e
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `CLIENT-REPORTS ${Date.now()}`;
const company = sql("select company_id from public.users where email = 'client@beacon.test'");
const appt = sql("select id from public.project_types where code = 'APPT'");
const P = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, state)
  values (${lit(`${TAG} Appts`)}, ${company}, ${appt}, 1, 'AZ') returning id`));
// A lead (DB dev) project of theirs too, for Active Campaigns by kind.
const dbdv = sql("select id from public.project_types where code = 'DBDV'");
const Q = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, state)
  values (${lit(`${TAG} DB Dev`)}, ${company}, ${dbdv}, 1, 'AZ') returning id`));
const ym = (months) => sql(`select to_char((now() at time zone public.business_tz()) - interval '${months} months', 'YYYY-MM')`);
const months = () => Object.fromEntries(JSON.parse(sql("select (public.report_stats())->>'months'")).map((m) => [m.key, m.leads]));
const before = months();
// Imported today: one the old system developed 4 months ago (QA_DATE_DBDV, a day), one developed here 2 months ago,
// and one with neither (a lead date of today).
const lead = (name, sic, extra = {}) => sql(`insert into public.leads (company_name, project_id, stage, sic_code, import_date${Object.keys(extra).map((k) => `, ${k}`).join("")})
  values (${lit(`${TAG} ${name}`)}, ${P}, 'appt', ${lit(sic)}, now()${Object.values(extra).map((v) => `, ${v}`).join("")})`);
lead("Old Co", "171101", { qa_date_dbdv: `(date_trunc('month', now() - interval '4 months') + interval '1 day')::date::timestamptz`, lead_date: "now()" });
lead("Here Co", "1731", { promoted_at: "now() - interval '2 months'", lead_date: "now()" });
lead("New Co", "641100", { lead_date: "now()" });
// A QA date on the 1st of a month, kept as midnight UTC, is still that month (the evening before in Arizona).
lead("First Co", "1711", { qa_date_dbdv: `date_trunc('month', now() - interval '3 months')::date::timestamptz`, lead_date: "now()" });
// A DB dev name still being called (Sean, Dec 2026: BTC's undeveloped names all fell in the month loaded): no lead yet.
const [leads0, names0] = [Number(sql("select (public.report_stats())->>'leads'")), Number(sql("select (public.report_stats())->>'names'"))];
sql(`insert into public.leads (company_name, project_id, stage, import_date, lead_date) values (${lit(`${TAG} Still Calling Co`)}, ${Q}, 'dbdev', now(), now())`);

// Show Rate: two appointments past (one held), one held ahead.
const stat = (k) => Number(sql(`select (public.report_stats())->>'${k}'`));
const [held0, past0] = [stat("held"), stat("past")];
const LEAD = sql(`select id from public.leads where company_name = ${lit(`${TAG} New Co`)}`);
const status = (name) => sql(`select id from public.appointment_statuses where name = ${lit(name)}`);
const other = sql("select id from public.appointment_statuses where name <> 'Held' order by id limit 1");
sql(`insert into public.appointments (lead_id, project_id, set_project_id, appt_date, appt_time, qa_status, status_id) values
  (${LEAD}, ${P}, ${P}, public.business_today() - 3, '10:00 AM', 'passed', ${status("Held")}),
  (${LEAD}, ${P}, ${P}, public.business_today() - 2, '10:00 AM', 'passed', ${other}),
  (${LEAD}, ${P}, ${P}, public.business_today() + 2, '10:00 AM', 'passed', ${status("Held")})`);

const browser = await launchBrowser();
try {
  section("Leads by the month they were developed");
  const after = months();
  const diff = (k) => (after[k] ?? 0) - (before[k] ?? 0);
  check("the old system's developed date: 4 months ago", diff(ym(4)) === 1, JSON.stringify({ before, after }));
  check("…a 1st of the month stays in its month", diff(ym(3)) === 1, JSON.stringify({ before, after }));
  check("developed here: 2 months ago", diff(ym(2)) === 1, JSON.stringify({ before, after }));
  check("only the one with neither falls in this month", diff(ym(0)) === 1, JSON.stringify({ before, after }));
  check("a DB dev name not yet developed isn't a lead delivered: not counted, nor in this month (it is on the book)",
    Number(sql("select (public.report_stats())->>'leads'")) === leads0 && Number(sql("select (public.report_stats())->>'names'")) === names0 + 1,
    `${leads0} ${names0} → ${sql("select (public.report_stats())->>'leads'")} ${sql("select (public.report_stats())->>'names'")}`);

  section("Show Rate");
  check("held out of the appointments already past: the one ahead not counted",
    stat("held") - held0 === 1 && stat("past") - past0 === 2, `held ${held0} → ${stat("held")}, past ${past0} → ${stat("past")}`);

  section("The client's Reports page");
  const page = await (await browser.newContext({ as: "client@beacon.test" })).newPage();
  await page.go("/reports", 3000);
  const text = await until(() => page.ev("document.querySelector('[data-sic-groups]') && document.body.innerText"), { timeout: 25000 });
  check("no client rating tile", Boolean(text) && !/client rating/i.test(text));
  check("Show Rate, with what it is, and Appointment Outcomes are still there",
    /show rate/i.test(text) && /% of valid appts you've been out on/i.test(text) && /appointment outcomes/i.test(text));
  const sic = await page.ev("document.querySelector('[data-sic-groups]').innerText");
  check("Top Business Classes: leads by 2-digit SIC group, named", /top business classes/i.test(sic) && /17 · Special Trade Contractors/i.test(sic)
    && /64 · Insurance Agents & Brokers/i.test(sic), sic);

  section("A period and a project (Sean, Dec 2026: YTD, 3 or 6 months, custom; a project of theirs)");
  const ranged = (from, project) => JSON.parse(sql(`select public.report_stats(${from}, public.business_today(), ${project})`));
  const twelve = ranged("(date_trunc('month', public.business_today()) - interval '11 months')::date", P);
  check("one project over 12 months: its 4 leads developed, the 3 appointments set on it", twelve.leads === 4 && twelve.appts === 3 && twelve.projects === 1, JSON.stringify(twelve).slice(0, 200));
  check("…a month each, 12 of them", twelve.months.length === 12, String(twelve.months.length));
  const three = ranged("(date_trunc('month', public.business_today()) - interval '2 months')::date", P);
  check("3 months: only those developed in them", three.leads === 2, String(three.leads));
  check("the DB dev project: no lead delivered", ranged("'2000-01-01'::date", Q).leads === 0);
  await page.go(`/reports?project=${P}&rp=12m`, 3000);
  const filtered = await until(() => page.ev("document.querySelector('[data-reports-filters]') && document.body.innerText"), { timeout: 25000 });
  check("the page: a project picked and 12 months, the tiles theirs", /Leads vs Appointments — 12 Months/i.test(filtered) && filtered.includes(`${TAG} Appts`), filtered.slice(0, 300));
  await page.go("/reports?rp=ytd", 3000);
  check("…Year to Date", /Leads vs Appointments — Year to Date/i.test((await until(() => page.ev("document.querySelector('[data-months-chart]') && document.body.innerText"), { timeout: 25000 })) ?? ""));

  section("Projects: Active Campaigns by kind");
  await page.go("/projects", 3000);
  const tile = await until(() => page.ev(`(() => { const n = document.querySelector('[data-active-by-type]'); if (!n) return null;
    let t = n; while (t.parentElement && !(t.querySelector('[data-tile-value]') && /by kind/i.test(t.innerText))) t = t.parentElement;
    return { note: n.innerText, text: t.innerText }; })()`), { timeout: 25000 });
  const [, appt, db] = /(\d+) appt · (\d+) DB dev/.exec(tile?.note ?? "") ?? [];
  check("the appt and DB dev projects counted under the total, both of theirs among them", Number(appt) >= 1 && Number(db) >= 1, tile?.note);
  check("…a bar each, named", /Appts/i.test(tile?.text ?? "") && /DB Dev/i.test(tile?.text ?? "") && /Active projects by kind/i.test(tile?.text ?? ""), tile?.text);
} finally {
  browser.close();
  sql(`delete from public.appointments where lead_id in (select id from public.leads where company_name like ${lit(`${TAG}%`)})`);
  sql(`delete from public.leads where company_name like ${lit(`${TAG}%`)}`);
  sql(`delete from public.projects where id in (${P}, ${Q})`);
}

finish("client-reports");

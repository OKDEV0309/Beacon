/**
 * Project Goals, narrowed and ordered (Oct 2026): by the client's Sales Rep
 * and the kind of project (DB Dev or Appts), each with All; and ordered by
 * leads or appointments owed or % complete, high or low, the projects
 * without that goal last. A client and a project to find (Dec 2026).
 *
 * Removes everything it made.
 *
 *   node tests/e2e/project-goals.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `PG-E2E ${Date.now()}`;
const SEAN = Number(sql("select id from public.users where email = 'sean@beacon.test'"));
const MIKE = Number(sql("select id from public.users where email = 'mike@beacon.test'"));
const company = (name, rep) => Number(sql(`insert into public.companies (name, sales_rep_id) values (${lit(`${TAG} ${name}`)}, ${rep}) returning id`));
const type = (code) => `(select id from public.project_types where code = '${code}')`;
const project = (co, name, code, goals) => Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, ${Object.keys(goals).join(", ")})
  values (${lit(`${TAG} ${name}`)}, ${co}, ${type(code)}, 1, ${Object.values(goals).join(", ")}) returning id`));
const A = company("Sean's Client", SEAN);
const B = company("Mike's Client", MIKE);
const A2 = project(A, "A Appts", "APPT", { lead_goal: 300, appt_goal: 40 });
const A1 = project(A, "A DBDev", "DBDV", { lead_goal: 100, appt_project_id: A2 });
// An appointment project's goals are its lead projects' added up (Dec 2026): A2's 300 leads are A1's 100 and A3's 200.
const A3 = project(A, "A DBDev 2", "DBDV", { lead_goal: 200, appt_project_id: A2 });
const B1 = project(B, "B DBDev", "DBDV", { lead_goal: 50 });
// 30 leads A1 developed, on A2: A1 30 of 100 (30%, 70 owed), A2 30 of 300 (10%, 270 owed); B1 0 of 50 (0%, 50 owed).
sql(`insert into public.leads (company_name, project_id, source_project_id, result_id)
  select ${lit(`${TAG} Lead `)} || g, ${A2}, ${A1}, public.call_result_from_text('APPT', 'Lead-No Contact') from generate_series(1, 30) g`);

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1600, height: 1000 });
  // Our projects, in the order the list shows them.
  const ours = async (query) => {
    await admin.go(`/reports/goals${query}`, 5000);
    return until(async () => {
      const ids = await admin.ev(`[...document.querySelectorAll('[data-goal-row]')].map((r) => Number(r.dataset.goalRow))`);
      return ids.length || /No projects to show/.test(await admin.text()) ? ids.filter((id) => [A1, A2, B1].includes(id)) : null;
    });
  };
  const named = (ids) => (ids ?? []).map((id) => ({ [A1]: "A1", [A2]: "A2", [B1]: "B1" })[id]).join(",");

  section("Filters, each with All");
  await admin.go("/reports/goals", 5000);
  const labels = await until(async () => { const t = await admin.ev(`document.querySelector('[data-goal-filters]')?.innerText.replace(/\\s+/g, ' ') ?? ''`); return /Order/i.test(t) && t; }, { timeout: 15000 });
  check("Sales Rep, Type and Order beside Show", /Sales Rep/i.test(labels) && /Type/i.test(labels) && /Order/i.test(labels) && /Show/i.test(labels), labels);
  check("all three projects with no filter", named(await ours("")).split(",").sort().join() === "A1,A2,B1");
  check("a Sales Rep's clients' projects", named(await ours(`?rep=${SEAN}`)).split(",").sort().join() === "A1,A2", named(await ours(`?rep=${SEAN}`)));
  check("…the other rep's", named(await ours(`?rep=${MIKE}`)) === "B1");
  check("DB Dev projects", named(await ours("?type=DBDV")).split(",").sort().join() === "A1,B1");
  check("Appts projects", named(await ours("?type=APPT")) === "A2");
  check("both at once", named(await ours(`?rep=${SEAN}&type=DBDV`)) === "A1");

  // Sean, Dec 2026: "Please set this to default to sales rep instead of all".
  section("To begin with, the Sales Rep's own");
  const seanPage = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1600, height: 1000 });
  const seen = async (query) => {
    await seanPage.go(`/reports/goals${query}`, 5000);
    return until(async () => {
      const ids = await seanPage.ev(`[...document.querySelectorAll('[data-goal-row]')].map((r) => Number(r.dataset.goalRow))`);
      return ids.length || /No projects to show/.test(await seanPage.text()) ? named(ids.filter((id) => [A1, A2, B1].includes(id))).split(",").sort().join() : null;
    });
  };
  check("a Sales Rep: their clients' projects, with no filter chosen", await seen("") === "A1,A2", await seen(""));
  check("…the filter saying so", /\(me\)/.test(await seanPage.ev(`document.querySelector('[data-goal-filters]')?.innerText ?? ''`)));
  check("…All: everyone's", await seen("?rep=all") === "A1,A2,B1", await seen("?rep=all"));

  // Sean, Dec 2026: "Can you add a filter for 'Project' and 'Client'? List is growing".
  section("A client, a project");
  await admin.go("/reports/goals", 5000);
  const filters = await until(async () => { const t = await admin.ev(`document.querySelector('[data-goal-filters]')?.innerText.replace(/\\s+/g, ' ') ?? ''`); return /Client/i.test(t) && t; }, { timeout: 15000 });
  check("Client and Project beside the rest", /Client/i.test(filters) && /Project/i.test(filters), filters);
  check("a client's projects", named(await ours(`?client=${A}`)).split(",").sort().join() === "A1,A2", named(await ours(`?client=${A}`)));
  check("…the other client's", named(await ours(`?client=${B}`)) === "B1");
  check("one project", named(await ours(`?project=${A1}`)) === "A1");
  check("…not one of the client picked: that client's, all of them", named(await ours(`?client=${B}&project=${A1}`)) === "B1");
  check("a client the Sales Rep leaves out: not applied", named(await ours(`?rep=${MIKE}&client=${A}`)) === "B1");
  // In the menu: the client picked by name, which leaves its projects to pick from.
  await ours(`?project=${B1}`);
  await admin.mouseClick('button[data-param="client"]');
  await until(() => admin.ev(`!!document.querySelector('[role=menuitemradio]')`));
  await admin.ev(`[...document.querySelectorAll('[role=menuitemradio]')].find((i) => i.textContent.trim() === ${JSON.stringify(`${TAG} Sean's Client`)}).click()`);
  const url = await until(async () => { const u = await admin.url(); return u.includes(`client=${A}`) ? u : null; });
  check("picked in the menu: in the address, the project picked before let go", Boolean(url) && !url.includes("project="), url);
  await admin.mouseClick('button[data-param="project"]');
  const projectsListed = await until(async () => { const o = await admin.ev(`[...document.querySelectorAll('[role=menuitemradio]')].map((i) => i.textContent.trim())`); return o.length ? o : null; });
  check("…Project then lists that client's projects only", projectsListed?.includes(`${TAG} A DBDev`) && !projectsListed.includes(`${TAG} B DBDev`), JSON.stringify(projectsListed));
  await admin.key("Escape");

  section("Ordered high or low");
  check("leads owed, most first", named(await ours("?sort=leads_owed")) === "A2,A1,B1", named(await ours("?sort=leads_owed")));
  check("…fewest first", named(await ours("?sort=leads_owed_low")) === "B1,A1,A2");
  check("leads % complete, highest first", named(await ours("?sort=leads_pct")) === "A1,A2,B1", named(await ours("?sort=leads_pct")));
  check("…lowest first", named(await ours("?sort=leads_pct_low")) === "B1,A2,A1");
  check("appts owed: the one with an appointment goal first, those without it last, either way",
    named(await ours("?sort=appts_owed")).startsWith("A2") && named(await ours("?sort=appts_owed_low")).startsWith("A2"), `${named(await ours("?sort=appts_owed"))} / ${named(await ours("?sort=appts_owed_low"))}`);
  check("with a filter too", named(await ours(`?rep=${SEAN}&sort=leads_owed_low`)) === "A1,A2");
} finally {
  browser.close();
  sql(`delete from public.leads where project_id in (${A1}, ${A2}, ${B1})`);
  sql(`delete from public.projects where id in (${A1}, ${A3}, ${B1})`);
  sql(`delete from public.projects where id = ${A2}`);
  sql(`delete from public.companies where id in (${A}, ${B})`);
}

finish("project goals");

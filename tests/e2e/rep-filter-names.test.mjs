/**
 * The Sales Rep filters' names (Sean, Dec 2026: "the only names that come up on the drop-down are people classified as
 * sales reps or Admins"): the administrators and anyone who is a client's Sales Rep, on every page with that filter;
 * a manager who is nobody's Sales Rep isn't offered. A manager looking sees the same names (every client's Sales Rep,
 * not only those of the clients they see). Choosing a client's Sales Rep offers the administrators and the managers
 * ticked Sales Rep, and its current one (sales-rep-pick.test.mjs).
 *
 * Changes nothing.
 *
 *   node tests/run.mjs tests/e2e/rep-filter-names.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const name = (u) => `${u.first_name} ${u.last_name}`;
const people = JSON.parse(sql(`select coalesce(json_agg(json_build_object('id', u.id, 'first_name', u.first_name, 'last_name', u.last_name, 'role', u.role,
  'rep', exists (select 1 from public.companies c where c.sales_rep_id = u.id and c.deleted_at is null), 'flagged', u.sales_rep)), '[]')::text
  from public.users u where u.role in ('admin', 'manager') and u.status = 'active' and u.deleted_at is null`));
const want = people.filter((u) => u.role === "admin" || u.rep).map(name).sort();
const notWanted = people.filter((u) => u.role !== "admin" && !u.rep).map(name);
const managerRep = people.find((u) => u.role === "manager" && u.rep);
if (!notWanted.length || !managerRep) throw new Error("Needs a manager who is a client's Sales Rep and one who isn't (the seed has Mike and Sean).");
const slug = sql(`select name from public.companies where deleted_at is null order by id limit 1`).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1100 });
  // A ParamSelect's names, once its menu is open.
  const menuNames = async (page, scope = "") => {
    await until(() => page.ev(`!!document.querySelector('${scope} [data-param="rep"]')`), { timeout: 15000 });
    return until(async () => {
      const o = await page.ev(`[...document.querySelectorAll('[role="menuitemradio"]')].map((x) => x.textContent.replace(/\\s*\\(me\\)$/, '').trim())`);
      if (o.length) return o;
      await page.pointer(`${scope} [data-param="rep"]`);
      await new Promise((r) => setTimeout(r, 300));
      return null;
    }, { timeout: 15000 });
  };
  const onlyReps = (label, shown) => {
    const names = (shown ?? []).filter((n) => !/^(All|All Sales Reps|Every Sales Rep|Everyone)$/.test(n));
    check(`${label}: administrators and Sales Reps only`, JSON.stringify([...names].sort()) === JSON.stringify(want)
      && !names.some((n) => notWanted.includes(n)), JSON.stringify({ shown: shown ?? null, want }));
  };

  section("Each Sales Rep filter");
  for (const [label, path, scope] of [
    ["Calendar", "/calendar?rep=all", "[data-calendar-picker]"],
    ["Appointments", "/appointments", ""],
    ["Project Goals", "/reports/goals", ""],
    ["Appointment Updates", "/reports/appointment-updates", ""],
    ["X-Dates", "/reports/x-dates", ""],
    ["Profit", "/reports/profit?rep=all", ""],
    ["List Builder", "/list-builder", ""],
  ]) {
    await admin.go(path, 6000);
    onlyReps(label, await menuNames(admin, scope).catch(() => null));
  }
  await admin.go("/projects", 6000);
  const projectNames = await until(() => admin.ev(`(() => { const s = document.querySelector('select[aria-label="Filter by Sales Rep"]'); return s ? [...s.options].map((o) => o.textContent.trim()).filter((t) => t !== 'All') : null; })()`), { timeout: 15000 });
  onlyReps("Projects", projectNames);

  section("Choosing a client's Sales Rep: administrators and managers ticked Sales Rep (and its own)");
  await admin.go(`/clients/${slug}`, 6000);
  await until(async () => {
    if (await admin.ev(`!!document.querySelector('select[data-sales-rep]')`)) return true;
    await admin.click("[data-edit-client]").catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    return null;
  }, { timeout: 15000 });
  const formIds = await until(() => admin.ev(`(() => { const s = document.querySelector('select[data-sales-rep]'); return s ? [...s.options].map((o) => Number(o.value)).filter(Boolean) : null; })()`), { timeout: 15000 });
  const own = Number(sql(`select coalesce(sales_rep_id, 0) from public.companies where deleted_at is null order by id limit 1`));
  const offerable = new Set(people.filter((u) => u.role === "admin" || u.flagged).map((u) => u.id).concat(own ? [own] : []));
  check("the client form offers only those", (formIds ?? []).length > 0 && formIds.every((i) => offerable.has(i)) && [...offerable].every((i) => formIds.includes(i)), JSON.stringify({ formIds, offerable: [...offerable] }));

  section("A manager looking");
  const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage({ width: 1500, height: 1100 });
  await mike.go("/appointments", 6000);
  onlyReps("Appointments, as a manager", await menuNames(mike).catch(() => null));
  // The Pipeline Report is the managers' (administrators have X-Dates by Month).
  await mike.go("/reports/pipeline", 6000);
  onlyReps("Pipeline, a manager's", await menuNames(mike).catch(() => null));
} finally {
  browser.close();
}
finish("rep filter names");

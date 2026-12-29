/**
 * Who may be picked as a client's Sales Rep (Sean, Dec 2026: "make the 'sales rep' box only show sales reps or Admins
 * and not all the managers"): every administrator, and the managers ticked Sales Rep on Users & Access. The client's
 * current Sales Rep stays offered for it; the server refuses anyone else; only an administrator ticks the box.
 * Who hears about the client still lists every administrator and manager.
 *
 * Needs migration 20270617100000_user_sales_rep.sql.
 *
 *   node tests/run.mjs tests/e2e/sales-rep-pick.test.mjs
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `REP-PICK ${Date.now()}`;
const id = (email) => Number(sql(`select id from public.users where email = ${lit(email)}`));
const SEAN = id("sean@beacon.test");
const MIKE = id("mike@beacon.test");
const NAME = sql(`select first_name || ' ' || last_name from public.users where id = ${SEAN}`);
const was = { sean: sql(`select sales_rep from public.users where id = ${SEAN}`), mike: sql(`select sales_rep from public.users where id = ${MIKE}`) };
const as = (email, query) => sql(`set role authenticated; select set_config('request.jwt.claims', ${lit(JSON.stringify({ sub: sql(`select auth_id from public.users where email = ${lit(email)}`), role: "authenticated", aal: "aal2" }))}, false); ${query}`).split("\n").pop();
const people = () => JSON.parse(sql(`select coalesce(json_agg(json_build_object('id', id, 'role', role, 'rep', sales_rep)), '[]')::text
  from public.users where role in ('admin', 'manager') and status = 'active' and deleted_at is null`));
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Insurance`)}) returning id`));
const slug = `${TAG} Insurance`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const browser = await launchBrowser();
try {
  sql(`update public.users set sales_rep = false where id = ${SEAN}; update public.users set sales_rep = true where id = ${MIKE}`);
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1440, height: 1000 });
  const openForm = async () => {
    await admin.go(`/clients/${slug}`, 6000);
    await until(async () => {
      if (await admin.ev(`!!document.querySelector('[data-client-form] select[data-sales-rep]')`)) return true;
      await admin.click("[data-edit-client]").catch(() => {});
      await sleep(400);
      return null;
    }, { timeout: 15000 });
  };
  const offered = () => admin.ev(`[...document.querySelectorAll('[data-client-form] select[data-sales-rep] option')].map((o) => Number(o.value)).filter(Boolean)`);
  const save = () => admin.click("[data-client-form] button[type=submit]", "Save");
  const repOf = () => sql(`select coalesce(sales_rep_id::text, '') from public.companies where id = ${company}`);

  section("The client's Sales Rep: administrators and the managers ticked Sales Rep");
  await openForm();
  const shown = await offered();
  const want = people().filter((u) => u.role === "admin" || u.rep).map((u) => u.id).sort((a, b) => a - b);
  check("only administrators and Sales Reps", JSON.stringify([...shown].sort((a, b) => a - b)) === JSON.stringify(want), JSON.stringify({ shown, want }));
  check("…a manager ticked Sales Rep is there", shown.includes(MIKE));
  check("…a manager who isn't, isn't", !shown.includes(SEAN));
  const watchers = await admin.ev(`[...document.querySelectorAll('[data-watcher]')].map((w) => Number(w.dataset.watcher))`);
  check("who hears about it still lists every administrator and manager", people().every((u) => watchers.includes(u.id)) && watchers.includes(SEAN), JSON.stringify(watchers));

  section("The server refuses a manager who isn't a Sales Rep");
  await admin.ev(`void (() => { const s = document.querySelector('[data-client-form] select[data-sales-rep]'); const o = document.createElement('option'); o.value = '${SEAN}'; o.textContent = 'x'; s.append(o); })()`);
  await admin.fill("[data-client-form] select[data-sales-rep]", String(SEAN));
  await save();
  check("…said, and not saved", Boolean(await until(async () => /Not a Sales Rep/.test(await admin.text()) || null, { timeout: 10000 })) && repOf() === "", repOf());

  section("Ticked Sales Rep on Users & Access, a manager is offered");
  const edit = async () => {
    await admin.go(`/users?q=${encodeURIComponent("sean@beacon.test")}`, 5000);
    await until(() => admin.ev(`!!document.querySelector('button[aria-label="Actions for ${NAME}"]')`));
    await admin.pointer(`button[aria-label="Actions for ${NAME}"]`);
    await sleep(300);
    await admin.menuItem("Edit");
    await until(() => admin.ev(`!!document.querySelector('[data-user-sales-rep]')`));
  };
  await edit();
  check("on a manager's Edit, unticked", await admin.ev(`document.querySelector('[data-user-sales-rep]').checked === false`));
  await admin.click("[data-user-sales-rep]");
  await admin.click("[role=dialog] button[type=submit]");
  check("ticked and saved", Boolean(await until(() => sql(`select sales_rep from public.users where id = ${SEAN}`) === "t" || null, { timeout: 10000 })), await admin.toasts());
  await edit();
  check("…kept ticked on Edit", await admin.ev(`document.querySelector('[data-user-sales-rep]').checked === true`));
  await openForm();
  check("…and now offered on the client", (await offered()).includes(SEAN));
  await admin.fill("[data-client-form] select[data-sales-rep]", String(SEAN));
  await save();
  check("…and chosen", Boolean(await until(() => repOf() === String(SEAN) || null, { timeout: 10000 })), repOf());

  section("Unticked later, they stay offered for the client they already have");
  sql(`update public.users set sales_rep = false where id = ${SEAN}`);
  await openForm();
  check("still offered here, as its Sales Rep", (await offered()).includes(SEAN));
  await admin.fill("[data-client-form] [name=contact_name]", "Front desk");
  await save();
  check("…and the client saves with them", Boolean(await until(() => sql(`select coalesce(contact_name, '') from public.companies where id = ${company}`) === "Front desk" || null, { timeout: 10000 })) && repOf() === String(SEAN));

  section("Not on an administrator's Edit, and only an administrator ticks it");
  await admin.go(`/users?q=${encodeURIComponent("admin@beacon.test")}`, 5000);
  const adminName = sql("select first_name || ' ' || last_name from public.users where email = 'admin@beacon.test'");
  await until(() => admin.ev(`!!document.querySelector('button[aria-label="Actions for ${adminName}"]')`));
  await admin.pointer(`button[aria-label="Actions for ${adminName}"]`);
  await sleep(300);
  await admin.menuItem("Edit");
  await until(() => admin.ev(`!!document.querySelector('[role=dialog] [data-record-calls]')`));
  check("an administrator's Edit has no Sales Rep box (they always are)", !(await admin.ev(`!!document.querySelector('[data-user-sales-rep]')`)));
  let refused = "";
  try { as("sean@beacon.test", `update public.users set sales_rep = true where id = ${SEAN}`); } catch (err) { refused = String(err.message ?? err); }
  check("a manager can't tick their own", /administrator/i.test(refused) && sql(`select sales_rep from public.users where id = ${SEAN}`) === "f", refused.slice(0, 160));
} finally {
  browser.close();
  sql(`update public.users set sales_rep = ${was.sean === "t"} where id = ${SEAN}; update public.users set sales_rep = ${was.mike === "t"} where id = ${MIKE}`);
  sql(`delete from public.companies where id = ${company}`);
}

finish("sales rep pick");

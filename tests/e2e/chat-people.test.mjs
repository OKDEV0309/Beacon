/**
 * Whom a chat or a group is picked from (Sean, Dec 2026: "Default should come up with Signature staff … I don't want
 * someone to accidentally select a client in a group chat … broken out into 2 groups for 'Signature' and 'Clients'
 * … a manager should only be able to see a list of the clients that they are assigned to for their projects").
 *
 * Puts back what it changed.
 *
 *   node tests/run.mjs tests/e2e/chat-people.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `CP ${Date.now()}`;
const id = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const SEAN = id("sean@beacon.test");
const MIKE = id("mike@beacon.test");
const CLIENT = id("client@beacon.test");
const clientCompany = sql(`select coalesce(company_id::text, 'null') from public.users where id = ${CLIENT}`);
// Sean's client: on a project of his. Another client's person: on a project that isn't his.
const mine = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Mine Insurance`)}) returning id`));
const theirs = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Theirs Insurance`)}) returning id`));
const project = (co) => Number(sql(`insert into public.projects (company_id, name, project_type_id, status_id)
  values (${co}, ${lit(`${TAG} ${co}`)}, (select id from public.project_types where code='APPT'), 1) returning id`));
const MINE_P = project(mine), THEIRS_P = project(theirs);
sql(`insert into public.project_assignments (project_id, ae_user_id) values (${MINE_P}, ${SEAN})`);
sql(`update public.users set company_id = ${mine} where id = ${CLIENT}`);
const OTHER = Number(sql(`insert into public.users (first_name, last_name, email, role, status, company_id)
  values ('Zed', ${lit(`${TAG} Other`)}, ${lit(`cp-${Date.now()}@example.test`)}, 'client', 'active', ${theirs}) returning id`));

const openPicker = async (page) => {
  await page.go("/", 5000);
  await until(() => page.ev(`!!document.querySelector('[data-chat-button]')`));
  await page.click("[data-chat-button]");
  await until(() => page.ev(`!!document.querySelector('[data-chat-new-group]')`));
  await page.click("[data-chat-new-group]");
  return until(() => page.ev(`!!document.querySelector('[data-people-side]')`));
};
const shown = (page, who) => page.ev(`!!document.querySelector('[data-chat-person="${who}"]')`);

const browser = await launchBrowser();
try {
  section("A manager's new group");
  const sean = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1440, height: 900 });
  await openPicker(sean);
  check("it starts on Signature's people", (await sean.ev(`document.querySelector('[data-people-side]').dataset.peopleSide`)) === "staff");
  check("…with the managers there", Boolean(await until(() => shown(sean, MIKE))));
  check("…and no client among them", !(await shown(sean, CLIENT)) && !(await shown(sean, OTHER)));
  await sean.click('[data-people-side-tab="clients"]');
  check("Clients: theirs, with the client's name", Boolean(await until(() => shown(sean, CLIENT)))
    && (await sean.ev(`document.querySelector('[data-chat-person="${CLIENT}"]').textContent`)).includes(`${TAG} Mine Insurance`));
  check("…not a client of a project that isn't theirs", !(await shown(sean, OTHER)));
  check("…nor Signature's people", !(await shown(sean, MIKE)));
  await sean.click(`[data-chat-person="${CLIENT}"]`);
  await sean.click('[data-people-side-tab="staff"]');
  await until(() => shown(sean, MIKE));
  await sean.click(`[data-chat-person="${MIKE}"]`);
  check("a client and Signature's people can be in one group, the client marked", await sean.ev(`!!document.querySelector('[data-group-picked-person="${CLIENT}"][data-client]') && !!document.querySelector('[data-group-picked-person="${MIKE}"]:not([data-client])')`));
  check("…each side saying how many are picked", (await sean.ev(`document.querySelector('[data-people-side-tab="clients"]').textContent`)).includes("1 picked"));

  section("Select all (Sean, Dec 2026)");
  const staff = await sean.ev(`document.querySelectorAll('[data-chat-person]').length`);
  await sean.click('[data-group-select-all="on"]');
  check("Select all picks everyone on the side shown", Boolean(await until(async () =>
    (await sean.ev(`[...document.querySelectorAll('[data-chat-person]')].every((b) => b.getAttribute('aria-pressed') === 'true')`))
    && (await sean.ev(`!!document.querySelector('[data-group-select-all="off"]')`)))));
  check("…and no one from the other side", Boolean(await sean.ev(`!!document.querySelector('[data-group-picked-person="${CLIENT}"]')`))
    && (await sean.ev(`document.querySelectorAll('[data-group-picked-person][data-client]').length`)) === 1);
  check("…the count saying so", (await sean.ev(`document.querySelector('[data-group-picked-count]').textContent`)) === `${staff + 1} picked`);
  check("…the picked names kept to a short box that scrolls", (await sean.ev(`document.querySelector('[data-group-picked]').getBoundingClientRect().height`)) <= 60);
  await sean.click('[data-group-select-all="off"]');
  check("Unselect all takes that side's people back off, the client kept", Boolean(await until(async () =>
    (await sean.ev(`document.querySelectorAll('[data-group-picked-person]').length`)) === 1)) && (await sean.ev(`!!document.querySelector('[data-group-picked-person="${CLIENT}"]')`)));
  await sean.click("[data-group-clear]");
  check("Clear takes everyone off", Boolean(await until(async () => (await sean.ev(`!document.querySelector('[data-group-picked]')`)))));

  section("An administrator's");
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1440, height: 900 });
  await openPicker(admin);
  check("starts on Signature's people too", !(await shown(admin, CLIENT)) && !(await shown(admin, OTHER)));
  await admin.click('[data-people-side-tab="clients"]');
  check("…and Clients has every client's people", Boolean(await until(async () => (await shown(admin, CLIENT)) && (await shown(admin, OTHER)))));
} finally {
  browser.close();
  sql(`update public.users set company_id = ${clientCompany} where id = ${CLIENT}`);
  sql(`delete from public.users where id = ${OTHER}`);
  sql(`delete from public.project_assignments where project_id in (${MINE_P}, ${THEIRS_P})`);
  sql(`delete from public.projects where id in (${MINE_P}, ${THEIRS_P})`);
  sql(`delete from public.companies where id in (${mine}, ${theirs})`);
}

finish("chat people");

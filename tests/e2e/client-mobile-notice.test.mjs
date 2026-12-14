/**
 * Clients (Sean, Dec 2026): a Mobile on each client, filled from its projects' Project Info Mobile where empty; the
 * whole list exported as CSV; and Notify clients, one email (or text) to every client of the statuses ticked.
 * Only the email is sent here (to the mail catcher): the tests never text.
 *
 *   node tests/run.mjs tests/e2e/client-mobile-notice.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";
import { startMailCatcher } from "../support/smtp.mjs";

const TAG = `CMN ${Date.now()}`;
const typeId = sql("select id from public.project_types where code = 'APPT'");
// Two clients: one Active with an email, one Completed; a project of the first with a Mobile in its Project Info.
const ACTIVE = Number(sql(`insert into public.companies (name, status, email) values (${lit(`${TAG} Active Co`)}, 'active', ${lit(`active.${Date.now()}@cmn.test`)}) returning id`));
const DONE = Number(sql(`insert into public.companies (name, status, email) values (${lit(`${TAG} Done Co`)}, 'completed', ${lit(`done.${Date.now()}@cmn.test`)}) returning id`));
const P = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Appts`)}, ${ACTIVE}, ${typeId}, 1) returning id`));
sql(`insert into public.project_profiles (project_id, agent_mobile) values (${P}, '602-555-0177')`);
const ACTIVE_EMAIL = sql(`select email from public.companies where id = ${ACTIVE}`);
const DONE_EMAIL = sql(`select email from public.companies where id = ${DONE}`);

const mail = await startMailCatcher(2525);
const browser = await launchBrowser();
try {
  section("The Mobile, filled from the projects");
  // The migration's backfill, run again: it fills only the clients still empty.
  const backfill = (await import("node:fs")).readFileSync(new URL("../../supabase/migrations/20270520100000_client_mobile.sql", import.meta.url), "utf8")
    .match(/update public\.companies c[\s\S]*?nullif\(btrim\(c\.mobile\), ''\) is null;/)[0];
  sql(backfill);
  check("a client's Mobile taken from its project's Project Info", sql(`select mobile from public.companies where id = ${ACTIVE}`) === "602-555-0177");
  sql(`update public.companies set mobile = '480-555-0100' where id = ${ACTIVE}`);
  sql(backfill);
  check("…one already set left as it is", sql(`select mobile from public.companies where id = ${ACTIVE}`) === "480-555-0100");

  section("On the client's page and form");
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1000 });
  await admin.go("/clients", 5000);
  await until(() => admin.ev("!!document.querySelector('[data-clients-csv]')"), { timeout: 20000 });
  check("Export CSV and Notify clients on the list", Boolean(await admin.ev("!!document.querySelector('[data-clients-csv]') && !!document.querySelector('[data-client-notice-open]')")));
  const slug = sql(`select lower(regexp_replace(name, '[^A-Za-z0-9]+', '-', 'g')) from public.companies where id = ${ACTIVE}`);
  await admin.go(`/clients/${slug.replace(/^-+|-+$/g, "")}`, 5000);
  check("the client's page shows the Mobile", (await until(() => admin.ev("document.querySelector('[data-client-mobile-shown]')?.textContent ?? null"), { timeout: 15000 })) === "480-555-0100");

  section("Notify clients: by email, to the Active ones");
  await admin.go("/clients", 5000);
  await until(() => admin.ev("!!document.querySelector('[data-client-notice-open]')"), { timeout: 20000 });
  await admin.click("[data-client-notice-open]");
  await until(() => admin.ev("!!document.querySelector('[data-client-notice-form]')"));
  const reach = await admin.ev("document.querySelector('[data-client-notice-reach]').textContent");
  check("Active ticked to begin with, how many it reaches said", /by email/.test(reach), reach);
  await admin.fill("[data-client-notice-subject]", `${TAG} Lighthouse is back up`);
  await admin.fill("[data-client-notice-body]", "Lighthouse was down for a few minutes this morning. Everything is working again.");
  await admin.click("[data-client-notice-send]");
  check("the Active client is emailed", Boolean(await until(() => mail.messages.some((m) => m.to.includes(ACTIVE_EMAIL)), { timeout: 30000 })));
  check("…not the Completed one", !mail.messages.some((m) => m.to.includes(DONE_EMAIL)));
  const got = mail.messages.find((m) => m.to.includes(ACTIVE_EMAIL));
  check("…with the subject and message written", (got?.raw ?? "").includes(`${TAG} Lighthouse is back up`) && /back up|working again/.test(got?.raw ?? ""));
  check("kept in client_notices", Boolean(await until(() => Number(sql(`select count(*) from public.client_notices where subject = ${lit(`${TAG} Lighthouse is back up`)} and channel = 'email' and emails_sent >= 1`)) === 1)));
} finally {
  browser.close();
  await mail.close?.();
  sql(`delete from public.client_notices where subject like ${lit(`${TAG}%`)}`);
  sql(`delete from public.projects where id = ${P}`);
  sql(`delete from public.companies where id in (${ACTIVE}, ${DONE})`);
}

finish("client mobile and notices");

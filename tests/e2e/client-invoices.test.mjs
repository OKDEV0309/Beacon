/**
 * A client's invoices on their end (Sean, Dec 2026: "clients only have view of the invoices if/when they are sent? Or,
 * an on/off switch at client level on admin side"): both. Their people see an invoice once it's sent to them, only
 * while an administrator has their switch on, never a voided one or another client's.
 *
 * Removes everything it made, and gives the test client back the client they had.
 *
 *   node tests/run.mjs tests/e2e/client-invoices.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";
import { clientSlug } from "../../src/lib/format.js";

const TAG = `CINV ${Date.now()}`;
// The client's people: the test client, theirs for now (put back as it was after).
const clientUser = Number(sql(`select id from public.users where email = 'client@beacon.test'`));
const before = sql(`select coalesce(company_id::text, 'null') from public.users where id = ${clientUser}`);
const companyName = `${TAG} Harbor Agency`;
const company = Number(sql(`insert into public.companies (name) values (${lit(companyName)}) returning id`));
sql(`update public.users set company_id = ${company} where id = ${clientUser}`);
const typeId = sql(`select id from public.project_types where code = 'APPT'`);
const ADMIN = Number(sql(`select id from public.users where email = 'admin@beacon.test'`));
const other = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Other Agency`)}) returning id`));
const project = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Appts`)}, ${company}, ${typeId}, 1) returning id`));
const otherProject = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Other Appts`)}, ${other}, ${typeId}, 1) returning id`));
const invoice = (proj, comp, number, extra = "") => Number(sql(`insert into public.invoices (project_id, company_id, number, invoice_date, due_date, lines, total, created_by${extra ? `, ${extra.split("=")[0]}` : ""})
  values (${proj}, ${comp}, ${number}, current_date, current_date + 15, '[{"label":"Appointments","qty":2,"rate":60,"amount":120}]'::jsonb, 120, ${ADMIN}${extra ? `, ${extra.split("=")[1]}` : ""}) returning id`));
const unsent = invoice(project, company, 88901);
const voided = invoice(project, company, 88902, "voided_at=now()");
sql(`update public.invoices set shared_at = now() where id = ${voided}`);
const others = invoice(otherProject, other, 88903, "shared_at=now()");
sql(`update public.companies set client_invoices = false where id = ${company}`);
sql(`update public.companies set client_invoices = true where id = ${other}`);

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1400, height: 1000 });
  const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage({ width: 1300, height: 900 });
  const menu = () => client.ev(`[...document.querySelectorAll('a[href="/invoices"]')].length`);
  const printStatus = (id) => client.ev(`fetch('/api/billing/invoices/${id}/print').then((r) => r.status)`);

  section("Off to start with: the client sees no invoices");
  await client.go("/", 5000);
  check("no Invoices in their menu", (await menu()) === 0);
  check("…nor an invoice's page to print", (await printStatus(unsent)) === 403);

  section("An administrator turns them on for the client");
  await admin.go(`/clients/${clientSlug(companyName)}`, 6000);
  await until(() => admin.ev(`!!document.querySelector('[data-client-invoices-switch]')`), { timeout: 15000 });
  check("the switch on the client page, off", (await admin.ev(`document.querySelector('[data-client-invoices-switch]').dataset.clientInvoicesSwitch`)) === "off");
  await admin.click("[data-client-invoices-switch]");
  check("on", await until(() => sql(`select client_invoices from public.companies where id = ${company}`) === "t", { timeout: 10000 }));

  section("Not sent: not seen");
  await client.go("/invoices", 5000);
  check("Invoices in their menu now", (await until(menu, { timeout: 10000 })) > 0);
  check("…none listed: nothing sent yet (the voided one neither, nor another client's)",
    await until(() => client.ev(`!!document.querySelector('[data-my-invoices-none]')`), { timeout: 10000 }));
  check("an invoice not sent: not theirs to print", (await printStatus(unsent)) === 404);
  check("another client's sent invoice: not theirs either", (await printStatus(others)) === 404);
  check("a voided one sent before: not shown", (await printStatus(voided)) === 404);

  section("Sent to the client");
  await admin.go(`/billing/invoices/${unsent}`, 5000);
  check("the invoice says it isn't sent", await until(() => admin.ev(`document.querySelector('[data-invoice-shared]')?.dataset.invoiceShared`), { timeout: 10000 }) === "no");
  await admin.click("[data-invoice-share]");
  check("sent: marked when and by whom", await until(() => sql(`select (shared_at is not null) || '|' || coalesce(shared_by, 0) from public.invoices where id = ${unsent}`) === `true|${ADMIN}`, { timeout: 10000 }));
  check("…and the page says so", await until(async () => (await admin.ev(`document.querySelector('[data-invoice-shared]')?.dataset.invoiceShared`)) === "yes", { timeout: 10000 }));
  await client.go("/invoices", 5000);
  const listed = await until(() => client.ev(`(() => { const r = [...document.querySelectorAll('[data-my-invoice]')]; return r.length ? r.map((x) => x.dataset.myInvoice + ' ' + x.textContent.replace(/\\s+/g, ' ')) : null; })()`), { timeout: 10000 });
  check("on their Invoices page: that one alone, its number, total and when it's due",
    listed?.length === 1 && listed[0].startsWith(`${unsent} `) && /#88901/.test(listed[0]) && /\$120\.00/.test(listed[0]) && /Due/i.test(listed[0]), JSON.stringify(listed));
  await client.go(`/invoices/${unsent}`, 5000);
  check("its page, unpaid", await until(() => client.ev(`document.querySelector('[data-my-invoice-status]')?.dataset.myInvoiceStatus`), { timeout: 10000 }) === "unpaid");
  const page = await client.ev(`fetch('/api/billing/invoices/${unsent}/print').then(async (r) => ({ status: r.status, text: await r.text() }))`);
  check("…to print or save as a PDF", page?.status === 200 && /#88901/.test(page.text) && /\$120\.00/.test(page.text), page?.status);
  // Their client has no Sales Rep: from whoever made it (Sean, Dec 2026: "the email address for the sales rep sending the invoice").
  const maker = sql(`select email from public.users where id = ${ADMIN}`);
  check("…with the email of who it's from, which a client can't otherwise read", page?.text?.includes(`href="mailto:${maker}"`), page?.text?.match(/<div class="org">[\s\S]*?<\/div>/)?.[0]);

  section("Taken back, or the switch off");
  await admin.go(`/billing/invoices/${unsent}`, 5000);
  await until(() => admin.ev(`!!document.querySelector('[data-invoice-unshare]')`), { timeout: 10000 });
  await admin.click("[data-invoice-unshare]");
  check("taken back", await until(() => sql(`select shared_at is null from public.invoices where id = ${unsent}`) === "t", { timeout: 10000 }));
  check("…the client no longer sees it", (await printStatus(unsent)) === 404);
  sql(`update public.invoices set shared_at = now() where id = ${unsent}`);
  sql(`update public.companies set client_invoices = false where id = ${company}`);
  await client.go("/", 5000);
  check("sent, but the switch off: no Invoices for them", (await menu()) === 0 && (await printStatus(unsent)) === 403);
} finally {
  await browser.close();
  sql(`delete from public.activity_log where entity = 'invoice' and entity_id in (${unsent}, ${voided}, ${others})`);
  sql(`delete from public.activity_log where action = 'client.invoices' and entity_id = ${company}`);
  sql(`delete from public.invoices where id in (${unsent}, ${voided}, ${others})`);
  sql(`delete from public.projects where id in (${project}, ${otherProject})`);
  sql(`update public.users set company_id = ${before} where id = ${clientUser}`);
  sql(`delete from public.companies where id in (${other}, ${company})`);
}
finish("client invoices");

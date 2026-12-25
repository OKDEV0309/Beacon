/**
 * Invoices (Sean, Dec 2026, Billing phase 2: "one per project that can be sent out by a sales rep to their client… one
 * summary invoice for the given period… invoice numbers… start them from whatever # you want… it should replace the
 * payment due for monthly billing… For installments, the invoice can be created based on the upcoming installment
 * that's due (with notes on the invoice for all installments already paid)").
 *
 * Removes everything it made, and puts the invoice numbering and the company's email and phone back as they were.
 *
 *   node tests/run.mjs tests/e2e/invoices.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";
import { clientSlug } from "../../src/lib/format.js";

const TAG = `INV ${Date.now()}`;
const userId = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const [ADMIN, SEAN] = [userId("admin@beacon.test"), userId("sean@beacon.test")];
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
// Last month, as a monthly bill covers it.
const FROM = sql(`select (date_trunc('month', (now() at time zone public.business_tz())::date) - interval '1 month')::date::text`);
const TO = sql(`select (date_trunc('month', (now() at time zone public.business_tz())::date) - interval '1 day')::date::text`);
const TODAY = sql(`select (now() at time zone public.business_tz())::date::text`);
const on = (n) => `(${lit(FROM)}::date + ${n})`;
const at = (n) => `(${on(n)})::timestamp at time zone public.business_tz() + interval '10 hours'`;
const numbering = sql(`select coalesce(value::text, '') from public.app_settings where key = 'invoices'`);
const organization = sql(`select coalesce(value::text, '') from public.app_settings where key = 'organization'`);

const company = Number(sql(`insert into public.companies (name, sales_rep_id, contact_name, city, state) values (${lit(`${TAG} Harbor Agency`)}, ${ADMIN}, 'Pat Contact', 'Springfield', 'IL') returning id`));
const project = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, bill_lead_rate, bill_appointment_rate)
  values (${lit(`${TAG} Appts`)}, ${company}, ${typeId("APPT")}, 1, 15, 70) returning id`));
sql(`insert into public.project_funding (project_id, plan, billing, list_fee) values (${project}, 'monthly', 'monthly', 250)`);
const lead = (name, promoted = null) => Number(sql(`insert into public.leads (company_name, project_id, assigned_user_id, dbdv_user_id, stage, promoted_at)
  values (${lit(`${TAG} ${name}`)}, ${project}, ${SEAN}, ${SEAN}, 'appt', ${promoted === null ? "null" : at(promoted)}) returning id`));
lead("Developed Lead", 3);
const apptLead = lead("Lakeside Diner");
const appt = Number(sql(`insert into public.appointments (lead_id, user_id, project_id, appt_date, appt_time, appt_create_date, rep_name)
  values (${apptLead}, ${SEAN}, ${project}, ${on(5)}, '10:00 AM', ${at(1)}, 'Pat Producer') returning id`));
// The month's automatic bill, waiting on Payments Due.
const bill = Number(sql(`insert into public.project_payments (project_id, kind, period, label, due_date, amount, leads, appts)
  values (${project}, 'monthly', ${lit(FROM)}, 'Last month', ${lit(TODAY)}, 85, 1, 1) returning id`));
// A second project on installments: the first paid, the second due.
const program = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Program`)}, ${company}, ${typeId("APPT")}, 1) returning id`));
sql(`insert into public.project_funding (project_id, plan, payments) values (${program}, 'installments', 2)`);
sql(`insert into public.project_payments (project_id, kind, seq, label, due_date, amount, paid_at) values (${program}, 'installment', 1, 'Payment 1 of 2', ${lit(FROM)}, 1500, now() - interval '20 days')`);
const due = Number(sql(`insert into public.project_payments (project_id, kind, seq, label, due_date, amount) values (${program}, 'installment', 2, 'Payment 2 of 2', ${lit(TODAY)}, 1250) returning id`));

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1200 });
  const items = () => admin.ev(`[...document.querySelectorAll('[data-invoice-item]')].map((i) => [i.dataset.invoiceItem, i.textContent.replace(/\\s+/g, ' ').trim(), i.querySelector('input[type=checkbox]')?.checked])`);
  const lineQty = (key) => admin.ev(`document.querySelector('[data-invoice-line="${key}"] [data-invoice-qty]')?.textContent.trim() ?? null`);
  const total = () => admin.ev(`document.querySelector('[data-invoice-total]')?.textContent.trim() ?? null`);

  section("Invoice numbers start where you say");
  await admin.go(`/billing?view=invoices&from=${FROM}&to=${TODAY}&rep=all&client=${company}`, 6000);
  await until(() => admin.ev(`!!document.querySelector('[data-invoice-numbers]')`), { timeout: 15000 });
  await admin.fill("#invoice-first", "88001");
  await admin.click("[data-invoice-numbers] button[type=submit]");
  check("set", await until(() => sql(`select value->>'first_number' from public.app_settings where key = 'invoices'`) === "88001", { timeout: 10000 }));

  section("Made from a project's days");
  await admin.go(`/billing?from=${FROM}&to=${TO}&rep=all&client=${company}`, 6000);
  const href = await until(() => admin.ev(`document.querySelector('[data-billing-invoice="${project}"]')?.getAttribute('href')`), { timeout: 15000 });
  check("a project's billing: Make an invoice for these days", href === `/billing/invoices/new?project=${project}&from=${FROM}&to=${TO}`, href);
  await admin.go(href, 6000);
  await until(() => admin.ev(`!!document.querySelector('[data-invoice-editor]')`), { timeout: 15000 });
  check("its leads and appointments as lines, as many as there are", (await lineQty("leads")) === "1" && (await lineQty("appts")) === "1" && (await total()) === "$85.00", `${await lineQty("leads")} ${await lineQty("appts")} ${await total()}`);
  const listed = await items();
  check("each listed and ticked to bill", listed.filter(([k, , c]) => k === "bill" && c).length === 2 && /Lakeside Diner.*Pat Producer/.test(JSON.stringify(listed)), JSON.stringify(listed));
  // An appointment added by hand (as from the Match Tool), the list fee, a note, the leads listed.
  await admin.fill(`[data-invoice-add-item="appointment"] input[aria-label="Business name"]`, `${TAG} Added By Hand`);
  await admin.fill(`[data-invoice-add-item="appointment"] input[aria-label="Status"]`, "Sold");
  await admin.click(`[data-invoice-add-item="appointment"] button`, "Add appointment");
  await admin.click(`[data-invoice-add="list"]`);
  await admin.fill("[data-invoice-note]", "Thank you, pay by ACH");
  // The leads listed by name to begin with (Sean, Dec 2026: "show the names of the appts & leads that apply").
  check("the leads listed by name, ticked to begin with", await admin.ev(`document.querySelector('[data-invoice-show-leads]')?.checked === true`));
  check("added by hand, it counts", (await until(async () => (await lineQty("appts")) === "2", { timeout: 5000 })) && (await total()) === "$405.00", await total());
  await admin.click("[data-invoice-save]");
  const id = Number(await until(async () => (await admin.path())?.match(/^\/billing\/invoices\/(\d+)$/)?.[1], { timeout: 15000 }));
  check("saved, and opened", id > 0, await admin.path());
  const inv = sql(`select number || '|' || total || '|' || show_leads || '|' || coalesce(note, '') from public.invoices where id = ${id}`);
  check("numbered from the first number, its total worked out again in the database", inv === "88001|405.00|true|Thank you, pay by ACH", inv);
  check("its leads and appointments kept, the one added by hand marked so",
    sql(`select count(*) filter (where billed) || '|' || count(*) filter (where manual) from public.invoice_items where invoice_id = ${id}`) === "3|1");

  section("It replaces the month's bill on Payments Due");
  check("the bill taken off, kept as replaced by it", sql(`select (removed_at is not null) || '|' || coalesce(replaced_by, 0) from public.project_payments where id = ${bill}`) === `true|${id}`);
  const pay = sql(`select kind || '|' || amount || '|' || label || '|' || appts from public.project_payments where invoice_id = ${id}`);
  check("the invoice due in its place", pay === "invoice|405.00|Invoice #88001|2", pay);
  await admin.go(`/payments?rep=all&client=${company}`, 6000);
  const pd = await until(() => admin.ev(`(() => { const rows = [...document.querySelectorAll('[data-payment]')].map((r) => r.innerText.replace(/\\s+/g, ' '));
    return rows.length ? rows : null; })()`), { timeout: 15000 });
  check("Payments Due shows the invoice, not the bill", pd?.some((r) => /Invoice #88001/.test(r) && /\$405\.00/.test(r)) && !pd?.some((r) => /Last month/.test(r)), JSON.stringify(pd));
  check("…its amount opens the invoice", await admin.ev(`[...document.querySelectorAll('a[data-payment-amount]')].some((a) => a.getAttribute('href') === '/billing/invoices/${id}')`));

  section("Printed");
  const page = await admin.ev(`fetch('/api/billing/invoices/${id}/print').then(async (r) => ({ status: r.status, text: await r.text() }))`);
  check("as a page to print or save as a PDF: number, client, lines, appointments, the leads, the note",
    page?.status === 200 && /#88001/.test(page.text) && /Harbor Agency/.test(page.text) && /\$405\.00/.test(page.text) && /Lakeside Diner/.test(page.text)
    && /Added By Hand/.test(page.text) && /Developed Lead/.test(page.text) && /pay by ACH/.test(page.text), page?.text?.slice(0, 200));
  // Sean, Dec 2026: "show the email address for the sales rep sending the invoice": the client's Sales Rep.
  const rep = sql(`select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) || '|' || email from public.users where id = ${ADMIN}`).split("|");
  check("…from the client's Sales Rep, their name and email under the company's", new RegExp(`class="from">${rep[0]} · <a href="mailto:${rep[1].replace(".", "\\.")}">`).test(page?.text ?? ""),
    page?.text?.match(/<div class="org">[\s\S]*?<\/div>/)?.[0]);
  await admin.go(`/billing/invoices/${id}`, 5000);
  check("the invoice's page shows it, unpaid", await until(() => admin.ev(`document.querySelector('[data-invoice-status]')?.dataset.invoiceStatus`), { timeout: 10000 }) === "unpaid");

  section("Already billed");
  await admin.go(`/billing/invoices/new?project=${project}&from=${FROM}&to=${TO}`, 6000);
  await until(() => admin.ev(`!!document.querySelector('[data-invoice-editor]')`), { timeout: 15000 });
  const again = await items();
  check("another invoice for the same days: what's on this one isn't to tick", again.filter(([k]) => k === "elsewhere").length === 2 && (await lineQty("appts")) === "0", JSON.stringify(again));
  const dup = sql(`select count(*) from public.invoice_items where appointment_id = ${appt} and billed`);
  check("…and the database wouldn't bill it twice", (() => {
    try {
      sql(`select set_config('request.jwt.claims', json_build_object('sub', (select auth_id from public.users where id = ${ADMIN}), 'role', 'authenticated', 'aal', 'aal2')::text, false);
        select public.invoice_save(jsonb_build_object('project_id', ${project}, 'lines', jsonb_build_array(jsonb_build_object('label', 'Appointments', 'qty', 1, 'rate', 70)),
          'items', jsonb_build_array(jsonb_build_object('kind', 'appointment', 'appointment_id', ${appt}, 'name', 'Lakeside Diner', 'billed', true))))`);
      return false;
    } catch (err) { return /already/.test(String(err.message ?? err)); }
  })() && dup === "1");

  section("Changed");
  await admin.go(`/billing/invoices/${id}/edit`, 6000);
  await until(() => admin.ev(`!!document.querySelector('[data-invoice-editor]')`), { timeout: 15000 });
  await admin.ev(`document.querySelector('[data-invoice-item="manual"] input[type=checkbox]').click()`);
  check("untick one: the count and total follow", (await until(async () => (await lineQty("appts")) === "1", { timeout: 5000 })) && (await total()) === "$335.00", await total());
  await admin.click("[data-invoice-save]");
  check("saved: the invoice and its payment", await until(() => sql(`select total || '|' || (select amount from public.project_payments where invoice_id = ${id}) from public.invoices where id = ${id}`) === "335.00|335.00", { timeout: 15000 }));

  section("Voided");
  await admin.go(`/billing/invoices/${id}`, 6000);
  await admin.click("[data-invoice-void]");
  await until(() => admin.ev(`!!document.querySelector('[data-confirm]')`), { timeout: 5000 });
  await admin.click("[data-confirm]");
  check("void, its payment off", await until(() => sql(`select (voided_at is not null) || '|' || (select removed_at is not null from public.project_payments where invoice_id = ${id}) from public.invoices where id = ${id}`) === "true|true", { timeout: 10000 }));
  check("…the bill it replaced back on Payments Due", sql(`select (removed_at is null) || '|' || (replaced_by is null) from public.project_payments where id = ${bill}`) === "true|true");

  section("For an installment due");
  await admin.go(`/payments?rep=all&client=${company}`, 6000);
  const make = await until(() => admin.ev(`document.querySelector('[data-payment-make-invoice="${due}"]')?.getAttribute('href')`), { timeout: 15000 });
  check("the installment due offers its invoice", make === `/billing/invoices/new?payment=${due}`, make);
  await admin.go(make, 6000);
  await until(() => admin.ev(`!!document.querySelector('[data-invoice-editor]')`), { timeout: 15000 });
  const note = await admin.ev(`document.querySelector('[data-invoice-note]').value`);
  check("the installment as its line, a note of those paid", (await total()) === "$1,250.00" && /Installments paid/.test(note) && /Payment 1 of 2: \$1,500\.00 paid/.test(note), `${await total()} ${note}`);
  await admin.click("[data-invoice-save]");
  const second = Number(await until(async () => (await admin.path())?.match(/^\/billing\/invoices\/(\d+)$/)?.[1], { timeout: 15000 }));
  check("saved for that installment, the next number; the installment stays the payment due",
    sql(`select number || '|' || payment_id from public.invoices where id = ${second}`) === `88002|${due}` && sql(`select count(*) from public.project_payments where invoice_id = ${second}`) === "0");
  await admin.go(`/payments?rep=all&client=${company}`, 6000);
  check("…Payments Due links it", await until(() => admin.ev(`document.querySelector('[data-payment-invoice="${second}"]')?.textContent.trim()`), { timeout: 15000 }) === "Invoice #88002");

  section("The client's summary, and their page");
  await admin.go(`/billing?view=invoices&from=${FROM}&to=${TODAY}&rep=all&client=${company}`, 6000);
  const rowsShown = await until(() => admin.ev(`[...document.querySelectorAll('[data-billing-invoice-row]')].map((r) => r.innerText.replace(/\\s+/g, ' '))`), { timeout: 15000 });
  check("the Invoices tab lists both, the voided one marked", rowsShown?.length === 2 && rowsShown.some((r) => /88001.*Void/i.test(r)) && rowsShown.some((r) => /88002.*Unpaid/i.test(r)), JSON.stringify(rowsShown));
  const summaryHref = await admin.ev(`document.querySelector('[data-billing-summary-invoice]')?.getAttribute('href')`);
  const summary = await admin.ev(`fetch(${JSON.stringify(String(summaryHref).replace("&print=1", ""))}).then(async (r) => ({ status: r.status, text: await r.text() }))`);
  check("a summary invoice of the client's invoices in the days, the voided one left out",
    summary?.status === 200 && /SUMMARY/.test(summary.text) && /#88002/.test(summary.text) && !/#88001/.test(summary.text) && /\$1,250\.00/.test(summary.text), summaryHref);
  await admin.go(`/clients/${clientSlug(`${TAG} Harbor Agency`)}`, 6000);
  const onPage = await until(() => admin.ev(`[...document.querySelectorAll('[data-client-invoice]')].map((a) => a.innerText.replace(/\\s+/g, ' '))`), { timeout: 15000 });
  check("the client's page lists its invoices", onPage?.length === 2 && onPage.some((r) => /88002/.test(r)) && onPage.some((r) => /88001.*void/.test(r)), JSON.stringify(onPage));

  section("The company's email and phone, from Settings (Sean, Dec 2026: \"where is it pulling the phone # from\")");
  await admin.go("/settings/general", 5000);
  await until(() => admin.ev(`!!document.querySelector('input[name="org_phone"]')`), { timeout: 10000 });
  check("Settings has the company's email and phone", await admin.ev(`!!document.querySelector('input[name="org_email"]') && !!document.querySelector('input[name="org_phone"]')`));
  await admin.fill('input[name="org_phone"]', "(602) 555 0177");
  await admin.fill('input[name="org_email"]', "");
  await admin.click("button", "Save changes");
  const kept = await until(async () => { const v = sql(`select (value->>'phone') || '|' || coalesce(value->>'email', 'null') from public.app_settings where key = 'organization'`); return v.startsWith("602-555-0177|") ? v : null; }, { timeout: 10000 });
  check("saved: the phone as numbers are kept, the email blank to have none", kept === "602-555-0177|", kept ?? sql(`select value::text from public.app_settings where key = 'organization'`));
  const reprint = await admin.ev(`fetch('/api/billing/invoices/${id}/print').then((r) => r.text())`);
  const orgLine = reprint.match(/<div class="org">[\s\S]*?<p>(.*?)<\/p>/)?.[1] ?? "";
  check("…the invoice says that, and no email", /602-555-0177/.test(orgLine) && !/@/.test(orgLine), orgLine);

  section("Not everyone's");
  const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage({ width: 1300, height: 900 });
  await mike.go(`/billing/invoices/new?project=${project}&from=${FROM}&to=${TO}`, 5000);
  check("one not the client's Sales Rep can't make its invoice", !(await mike.ev(`!!document.querySelector('[data-invoice-editor]')`)));
  await mike.go(`/billing/invoices/${second}`, 5000);
  check("…nor open one", !(await mike.ev(`!!document.querySelector('[data-invoice-page]')`)));
  const theirs = await mike.ev(`fetch('/api/billing/invoices/${second}/print').then((r) => r.status)`);
  check("…nor print it", theirs === 404, String(theirs));
} finally {
  browser.close();
  sql(`delete from public.project_payments where project_id in (${project}, ${program})`);
  sql(`delete from public.invoices where project_id in (${project}, ${program})`);
  sql(`delete from public.activity_log where entity = 'invoice' and detail like 'Invoice #88%'`);
  sql(`delete from public.appointments where lead_id in (select id from public.leads where company_name like ${lit(`${TAG}%`)})`);
  sql(`delete from public.leads where company_name like ${lit(`${TAG}%`)}`);
  sql(`delete from public.project_funding where project_id in (${project}, ${program})`);
  sql(`delete from public.projects where id in (${project}, ${program})`);
  sql(`delete from public.companies where id = ${company}`);
  if (numbering) sql(`update public.app_settings set value = ${lit(numbering)}::jsonb where key = 'invoices'`);
  if (organization) sql(`update public.app_settings set value = ${lit(organization)}::jsonb where key = 'organization'`);
  else sql(`delete from public.app_settings where key = 'invoices'`);
}
finish("invoices");

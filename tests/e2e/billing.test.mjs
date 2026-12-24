/**
 * Billing (Sean, Dec 2026: "show by project the # of leads that were developed from the 1st through the 16th and the #
 * of appts that were held with appt dates from the 1st through the 16th (not appts set in those dates)… the system would
 * know if they were already added to a prior invoice… An invalid appt could show on an invoice… we reschedule it the
 * following month and it's valid… that would come up on the next invoice").
 *
 * Removes everything it made.
 *
 *   node tests/run.mjs tests/e2e/billing.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `BIL ${Date.now()}`;
const userId = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const [ADMIN, SEAN] = [userId("admin@beacon.test"), userId("sean@beacon.test")];
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const day = (n) => sql(`select ((now() at time zone public.business_tz())::date + ${n})::text`);
const FROM = day(-30), TO = day(-10);
const at = (n) => `((now() at time zone public.business_tz())::date + ${n})::timestamp at time zone public.business_tz() + interval '10 hours'`;

const company = Number(sql(`insert into public.companies (name, sales_rep_id, contact_name) values (${lit(`${TAG} Harbor Agency`)}, ${ADMIN}, 'Pat Contact') returning id`));
const project = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, bill_lead_rate, bill_appointment_rate)
  values (${lit(`${TAG} Appts`)}, ${company}, ${typeId("APPT")}, 1, 15, 70) returning id`));
sql(`insert into public.project_funding (project_id, plan, billing) values (${project}, 'monthly', 'semimonthly')`);
const lead = (name, promoted = null) => Number(sql(`insert into public.leads (company_name, project_id, assigned_user_id, dbdv_user_id, stage, promoted_at)
  values (${lit(`${TAG} ${name}`)}, ${project}, ${SEAN}, ${SEAN}, 'appt', ${promoted === null ? "null" : at(promoted)}) returning id`));
const appt = (name, { on, set, invalid = false }) => {
  const l = lead(name);
  const id = Number(sql(`insert into public.appointments (lead_id, user_id, project_id, appt_date, appt_time, appt_create_date, invalid_at, rep_name)
    values (${l}, ${SEAN}, ${project}, ${lit(day(on))}, '10:00 AM', ${at(set)}, ${invalid ? "now()" : "null"}, 'Pat Producer') returning id`));
  return { lead: l, id };
};
// Leads: developed in the days, and before them.
const developed = lead("Developed Lead", -15);
lead("Earlier Lead", -40);
// Appointments: held in the days though set before them; set in them but held after; invalid; billed before; and one an
// earlier invoice listed as invalid, rescheduled and valid now.
const held = appt("Lakeside Diner", { on: -20, set: -40 });
const later = appt("Held Later", { on: -5, set: -20 });
const invalid = appt("Service Station", { on: -18, set: -25, invalid: true });
const billed = appt("Billed Before", { on: -25, set: -35 });
const again = appt("Rescheduled Valid", { on: -12, set: -45 });
const invoice = Number(sql(`insert into public.invoices (project_id, company_id, invoice_date, period_from, period_to, total, created_by)
  values (${project}, ${company}, ${lit(day(-26))}, ${lit(day(-40))}, ${lit(day(-26))}, 70, ${ADMIN}) returning id`));
sql(`insert into public.invoice_items (invoice_id, kind, lead_id, appointment_id, name, billed) values
  (${invoice}, 'appointment', ${billed.lead}, ${billed.id}, 'Billed Before', true),
  (${invoice}, 'appointment', ${again.lead}, ${again.id}, 'Rescheduled Valid', false)`);

// A lead the Match Tool brought to the appointment project in the days: nobody developed it.
const matched = Number(sql(`insert into public.leads (company_name, project_id, assigned_user_id, stage, matched_at, promoted_at)
  values (${lit(`${TAG} Matched Lead`)}, ${project}, ${SEAN}, 'appt', ${at(-14)}, ${at(-14)}) returning id`));
// What they were paid out: lead pay on the lead developed; setting and confirming the appointment held.
sql(`insert into public.pay_events (user_id, project_id, lead_id, kind, amount) values (${SEAN}, ${project}, ${developed}, 'lead', 8)`);
sql(`insert into public.pay_events (user_id, project_id, lead_id, appointment_id, kind, amount) values
  (${SEAN}, ${project}, ${held.lead}, ${held.id}, 'appointment', 30), (${SEAN}, ${project}, ${held.lead}, ${held.id}, 'confirmation', 5)`);
// The Lighthouse fee: Signature Select, $50 a month, charged in the days.
sql(`insert into public.select_terms (company_id, plan, amount, starts_on) values (${company}, 'monthly', 50, ${lit(day(-25))})`);

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1100 });
  const row = (page) => until(() => page.ev(`(() => { const r = document.querySelector('[data-billing-project="${project}"]'); if (!r) return null;
    const s = r.querySelector('summary');
    return { leads: s.querySelector('[data-billing-leads]').dataset.billingLeads, appts: s.querySelector('[data-billing-appts]').dataset.billingAppts,
      billed: s.querySelector('[data-billing-invoiced]').dataset.billingInvoiced, amount: s.querySelector('[data-billing-amount]').textContent.trim(),
      text: s.innerText.replace(/\\s+/g, ' '),
      items: [...r.querySelectorAll('[data-billing-item]')].map((i) => [i.dataset.billingItem, i.textContent.replace(/\\s+/g, ' ')]) }; })()`), { timeout: 15000 });

  section("By project, for the days picked");
  await admin.go(`/billing?from=${FROM}&to=${TO}&rep=all&client=${company}`, 6000);
  const r = await row(admin);
  check("the leads developed in those days, and the one matched", r?.leads === "2" && /1 matched/.test(r?.text ?? ""), JSON.stringify(r));
  check("appointments held in those days (by appointment date, not when set), valid, not billed before", r?.appts === "2", JSON.stringify(r));
  check("…the invalid one said, and what was billed before", /1 invalid/.test(r?.text ?? "") && r?.billed === "1", r?.text);
  check("what it comes to at the project's rates: 2 × $15 + 2 × $70", r?.amount === "$170.00", r?.amount);
  check("how it's billed: the 1st & 15th", /1st & 15th/i.test(r?.text ?? ""), r?.text);
  const names = (kind) => (r?.items ?? []).filter(([k]) => k === kind).map(([, t]) => t).join(" | ");
  check("by name: to bill, the appointment held and the one rescheduled valid, with status and producer, and the lead",
    /Lakeside Diner/.test(names("bill")) && /Rescheduled Valid/.test(names("bill")) && /Pat Producer/.test(names("bill")) && /Developed Lead/.test(names("bill")), names("bill"));
  check("…the invalid one, Invalid", /Service Station/.test(names("invalid")), names("invalid"));
  check("…the one on a prior invoice, Billed", /Billed Before/.test(names("invoiced")), names("invoiced"));
  check("…not one held after those days, nor a lead developed before them", !JSON.stringify(r?.items ?? []).match(/Held Later|Earlier Lead/));
  check("…its invoice in those days listed", Boolean(await admin.ev(`!!document.querySelector('[data-billing-project="${project}"] [data-billing-prior]')`)));


  section("The monthly bill: a line a client");
  const line = (page) => until(() => page.ev(`(() => { const r = document.querySelector('[data-billing-line="${company}"]'); if (!r) return null;
    const c = (k) => r.querySelector('[data-col="' + k + '"]')?.textContent.trim();
    const k = document.querySelector('[data-billing-cost-line="${company}"]');
    const kc = (n) => k?.querySelector('[data-col="' + n + '"]')?.textContent.trim() ?? null;
    const sum = (n) => document.querySelector('[data-billing-sum="' + n + '"] dd')?.textContent.trim() ?? null;
    return { text: r.innerText.replace(/\\s+/g, ' '), rep: c('rep'), match: c('match'), leads: c('leads'), leadBill: c('leadBill'), appts: c('appts'),
      apptBill: c('apptBill'), lighthouse: c('lighthouse'), total: c('total'), pay: r.querySelector('[data-billing-payment]')?.value ?? null,
      leadCost: kc('leadCost'), matchBill: kc('matchBill'), apptCost: kc('apptCost'), cost: kc('cost'), profit: kc('profit'), split: sum('split'), splitLabel: document.querySelector('[data-billing-sum="split"] dt')?.textContent ?? null }; })()`), { timeout: 15000 });
  const billUrl = `/billing?view=bill&from=${FROM}&to=${TO}&rep=all&client=${company}`;
  await admin.go(billUrl, 6000);
  const b = await line(admin);
  check("rep leads and match leads apart, and the total", b?.rep === "1" && b?.match === "1" && b?.leads === "2", JSON.stringify(b));
  check("lead bill 2 × $15, appointments 2 × $70, the $50 Lighthouse fee, $220 in all",
    b?.leadBill === "$30.00" && b?.appts === "2" && b?.apptBill === "$140.00" && b?.lighthouse === "$50.00" && b?.total === "$220.00", JSON.stringify(b));
  check("the contact", /Pat Contact/.test(b?.text ?? ""), b?.text);
  check("cost: the lead pay, and all the appointment's pay", b?.leadCost === "$8.00" && b?.apptCost === "$35.00" && b?.cost === "$43.00" && b?.profit === "$177.00", JSON.stringify(b));
  check("match lead billing: the match lead at the lead rate", b?.matchBill === "$15.00", JSON.stringify(b));
  check("the 50% split, to start with", b?.split === "$88.50" && /50%/.test(b?.splitLabel ?? ""), JSON.stringify(b));
  await admin.go(`${billUrl}&split=40`, 6000);
  check("…another share picked", (await line(admin))?.split === "$70.80");

  section("How the client pays");
  await admin.go(billUrl, 6000);
  await line(admin);
  await admin.fill(`[data-billing-payment="${company}"]`, "check");
  check("set right on the bill", await until(() => sql(`select payment_type from public.companies where id = ${company}`) === "check", { timeout: 10000 }));

  section("The spreadsheet");
  const file = await admin.ev(`fetch(document.querySelector('[data-billing-download]').href).then(async (r) => { const b = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, type: r.headers.get('content-type'), name: r.headers.get('content-disposition'), zip: b[0] === 0x50 && b[1] === 0x4b, size: b.length }; })`);
  check("an Excel file for the days, downloaded", file?.status === 200 && /spreadsheetml/.test(file?.type ?? "") && file?.zip && file?.name?.includes(`lighthouse-bill-${FROM}_to_${TO}.xlsx`), JSON.stringify(file));

  section("Saved bills");
  await admin.click("[data-billing-save]");
  await until(() => admin.ev(`!!document.querySelector('[data-billing-save-form]')`), { timeout: 5000 });
  await admin.fill(`[data-billing-save-form] input[name=label]`, `${TAG} label`);
  await admin.click("[data-billing-save-confirm]");
  const savedId = await until(() => sql(`select id from public.billing_sheets where label = ${lit(`${TAG} label`)}`), { timeout: 15000 });
  check("saved, as it stands", Boolean(savedId) && sql(`select sheet->'totals'->>'total' from public.billing_sheets where id = ${Number(savedId)}`) === "220", savedId);
  check("…with the filters it was made with", sql(`select filters->>'client' from public.billing_sheets where id = ${Number(savedId)}`) === String(company));
  // Later work doesn't change it.
  sql(`update public.select_terms set amount = 75 where company_id = ${company}`);
  await admin.go(`/billing?view=saved`, 6000);
  check("listed under Saved bills, its total as saved", await until(() => admin.ev(`(() => { const r = document.querySelector('[data-billing-saved-row="${savedId}"]'); return r && /\\$220\\.00/.test(r.innerText) && /\\$88\\.50/.test(r.innerText); })()`), { timeout: 15000 }));
  const savedFile = await admin.ev(`fetch('/api/billing/sheet?saved=${savedId}').then((r) => ({ status: r.status, name: r.headers.get('content-disposition') }))`);
  check("…and downloaded as it was", savedFile?.status === 200 && /\.xlsx/.test(savedFile?.name ?? ""), JSON.stringify(savedFile));
  await admin.click(`[data-billing-saved-delete="${savedId}"]`);
  await until(() => admin.ev(`!!document.querySelector('[data-confirm]')`), { timeout: 5000 });
  await admin.click("[data-confirm]");
  check("…and deleted, after asking", await until(() => sql(`select count(*) from public.billing_sheets where id = ${Number(savedId)}`) === "0", { timeout: 10000 }));

  section("Filters");
  sql(`update public.project_funding set plan = 'installments' where project_id = ${project}`);
  await admin.go(`/billing?from=${FROM}&to=${TO}&rep=all&client=${company}`, 6000);
  check("billed for what we produce, to start with: an installments project isn't", await until(() => admin.ev(`!!document.querySelector('[data-billing-none]')`), { timeout: 15000 }));
  await admin.go(`/billing?from=${FROM}&to=${TO}&rep=all&client=${company}&type=installments`, 6000);
  check("…picked, it is", Boolean(await row(admin)));
  sql(`update public.project_funding set plan = 'monthly' where project_id = ${project}`);

  section("A Sales Rep: their own clients'");
  const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage({ width: 1500, height: 1100 });
  await mike.go(`/billing?from=${FROM}&to=${TO}`, 6000);
  await until(() => mike.ev(`!!document.querySelector('[data-billing-page]')`), { timeout: 15000 });
  check("another Sales Rep's client isn't theirs to bill", !(await mike.ev(`!!document.querySelector('[data-billing-project="${project}"]')`)));
  await mike.go(`/billing?view=bill&from=${FROM}&to=${TO}`, 6000);
  await until(() => mike.ev(`!!document.querySelector('[data-billing-page]')`), { timeout: 15000 });
  check("…nor on their monthly bill; and no costs, no saved bills, for one not an administrator",
    !(await mike.ev(`!!document.querySelector('[data-billing-line="${company}"]')`)) && !(await mike.ev(`!!document.querySelector('[data-billing-costs], [data-billing-tab="saved"]')`)));
  const theirs = await mike.ev(`fetch('/api/billing/sheet?saved=1').then((r) => r.status)`);
  check("…nor a saved bill's spreadsheet", theirs === 404, String(theirs));
} finally {
  browser.close();
  sql(`delete from public.billing_sheets where label like ${lit(`${TAG}%`)}`);
  sql(`delete from public.pay_events where project_id = ${project}`);
  sql(`delete from public.select_terms where company_id = ${company}`);
  sql(`delete from public.invoices where project_id = ${project}`);
  sql(`delete from public.appointments where lead_id in (select id from public.leads where company_name like ${lit(`${TAG}%`)})`);
  sql(`delete from public.leads where company_name like ${lit(`${TAG}%`)}`);
  sql(`delete from public.project_funding where project_id = ${project}`);
  sql(`delete from public.projects where id = ${project}`);
  sql(`delete from public.companies where id = ${company}`);
}
finish("billing");

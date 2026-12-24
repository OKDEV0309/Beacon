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

const company = Number(sql(`insert into public.companies (name, sales_rep_id) values (${lit(`${TAG} Capital Agency`)}, ${ADMIN}) returning id`));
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
  check("the leads developed in those days", r?.leads === "1", JSON.stringify(r));
  check("appointments held in those days (by appointment date, not when set), valid, not billed before", r?.appts === "2", JSON.stringify(r));
  check("…the invalid one said, and what was billed before", /1 invalid/.test(r?.text ?? "") && r?.billed === "1", r?.text);
  check("what it comes to at the project's rates: 1 × $15 + 2 × $70", r?.amount === "$155.00", r?.amount);
  check("how it's billed: the 1st & 15th", /1st & 15th/i.test(r?.text ?? ""), r?.text);
  const names = (kind) => (r?.items ?? []).filter(([k]) => k === kind).map(([, t]) => t).join(" | ");
  check("by name: to bill, the appointment held and the one rescheduled valid, with status and producer, and the lead",
    /Lakeside Diner/.test(names("bill")) && /Rescheduled Valid/.test(names("bill")) && /Pat Producer/.test(names("bill")) && /Developed Lead/.test(names("bill")), names("bill"));
  check("…the invalid one, Invalid", /Service Station/.test(names("invalid")), names("invalid"));
  check("…the one on a prior invoice, Billed", /Billed Before/.test(names("invoiced")), names("invoiced"));
  check("…not one held after those days, nor a lead developed before them", !JSON.stringify(r?.items ?? []).match(/Held Later|Earlier Lead/));
  check("…its invoice in those days listed", Boolean(await admin.ev(`!!document.querySelector('[data-billing-project="${project}"] [data-billing-prior]')`)));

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
} finally {
  browser.close();
  sql(`delete from public.invoices where project_id = ${project}`);
  sql(`delete from public.appointments where lead_id in (select id from public.leads where company_name like ${lit(`${TAG}%`)})`);
  sql(`delete from public.leads where company_name like ${lit(`${TAG}%`)}`);
  sql(`delete from public.project_funding where project_id = ${project}`);
  sql(`delete from public.projects where id = ${project}`);
  sql(`delete from public.companies where id = ${company}`);
}
finish("billing");

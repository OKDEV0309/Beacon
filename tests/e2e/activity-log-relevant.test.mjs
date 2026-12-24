/**
 * The Activity Log kept low and relevant (Sean, Dec 2026: "just keep the log of when leads/appts are developed,
 * texts/emails sent, etc? That would probably keep the list low and relevant"): a call goes in only when it develops
 * something, named for what it did and with the business; everyday work doesn't; migration 20270609100000 does the
 * same to what was there and keeps the last 90 days.
 *
 * Removes everything it made.
 *
 *   node tests/run.mjs tests/e2e/activity-log-relevant.test.mjs
 */
import { readFileSync } from "node:fs";
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `ALR ${Date.now()}`;
const userId = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const [ADMIN, SEAN] = [userId("admin@beacon.test"), userId("sean@beacon.test")];
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Agency`)}) returning id`));
const APPT = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Appointments`)}, ${company}, ${typeId("APPT")}, 1) returning id`));
const BUSINESS = `${TAG} Lakeside Bakery`;
const lead = Number(sql(`insert into public.leads (company_name, contact_name, project_id, assigned_user_id, stage) values (${lit(BUSINESS)}, 'Lee', ${APPT}, ${SEAN}, 'appt') returning id`));
sql(`insert into public.insurance_details (lead_id, ultimate_xdate, pkg_xdate) values (${lead}, '2027-03-01', '2027-03-01')`);
const entries = () => JSON.parse(sql(`select coalesce(json_agg(json_build_object('action', action, 'detail', detail) order by id), '[]') from public.activity_log where entity = 'lead' and entity_id = ${lead}`));
const pick = (page, name) => page.ev(`(() => { const b = [...document.querySelectorAll('button[aria-pressed]')].find((x) => x.textContent.trim() === ${JSON.stringify(name)}); if (!b) return false; b.click(); return true; })()`);
const save = async (page, result) => {
  const calls = () => Number(sql(`select count(*) from public.call_records where lead_id = ${lead}`));
  const before = calls();
  await page.go(`/leads/${lead}`, 5000);
  await until(() => pick(page, result), { timeout: 15000 });
  if (/^Appointment/.test(result)) {
    const day = sql("select ((now() at time zone public.business_tz())::date + 3)::text");
    await until(() => page.ev(`!!document.querySelector('input[name="appt_date"]')`));
    // Filled once the panel answers (straight after picking the result it may not yet).
    await until(async () => {
      await page.fill('input[name="appt_date"]', day);
      await page.fill('select[name="appt_time"]', "10:00 AM");
      await new Promise((r) => setTimeout(r, 300));
      return (await page.ev(`document.querySelector('input[name="appt_date"]').value`)) === day || null;
    }, { timeout: 10000 });
  }
  await page.click("button", "Save:");
  const done = await until(() => calls() > before || null, { timeout: 15000 });
  if (!done) console.log("not saved:", await page.ev(`[...document.querySelectorAll('[role=alert], [aria-invalid=true], .text-destructive, [data-sonner-toast]')].map((x) => x.textContent.trim()).filter(Boolean).join(' | ').slice(0, 400)`));
  return done;
};

const browser = await launchBrowser();
const oldIds = [];
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1100 });

  section("A call that develops nothing: not in the log");
  check("the call is saved", Boolean(await save(admin, "Lead-No Contact")));
  check("…and nothing logged for it", entries().length === 0, JSON.stringify(entries()));

  section("An appointment set: in the log, saying so, with the business");
  check("the call is saved", Boolean(await save(admin, "Appointment")));
  const set = await until(() => entries().find((e) => e.action === "appointment.set") ?? null);
  check("logged as an appointment set, with the result and the business", set?.detail === `Appointment · ${BUSINESS}`, JSON.stringify(entries()));
  check("…and only that", entries().length === 1, JSON.stringify(entries()));
  await admin.go(`/activity?action=appointment.set&q=${encodeURIComponent(TAG)}`, 6000);
  const row = await until(() => admin.ev(`[...document.querySelectorAll('tr')].find((r) => r.innerText.includes(${JSON.stringify(BUSINESS)}))?.innerText ?? null`), { timeout: 15000 });
  const links = await admin.ev(`[...document.querySelectorAll('a[data-activity-link]')].map((a) => a.getAttribute('href') + ' ' + a.textContent).join(' | ')`);
  check("the Activity Log reads it: Set an appointment, the business linked", /Set an appointment/i.test(row ?? "") && links.includes(`/leads/${lead} Appointment · ${BUSINESS}`), JSON.stringify({ row, links, url: await admin.url() }));

  section("What was there already (migration 20270609100000)");
  const old = (action, detail, age = "1 day") => {
    const id = sql(`insert into public.activity_log (user_id, action, entity, entity_id, detail, created_at)
      values (${ADMIN}, ${lit(action)}, 'lead', ${lead}, ${lit(detail)}, now() - interval ${lit(age)}) returning id`);
    oldIds.push(id);
    return id;
  };
  const kept = { lead: old("lead.call", "Lead"), appt: old("lead.call", "Appointment-Phone"), news: old("lead.call", "Appointment-Confirmed"), signIn: old("sign_in", `${TAG} sign-in`) };
  const gone = { call: old("lead.call", "Lead-No Contact"), edit: old("lead.update", `${TAG} edit`), notes: old("lead.notes", `${TAG} notes`), stale: old("sign_in", `${TAG} old sign-in`, "100 days") };
  sql(readFileSync(new URL("../../supabase/migrations/20270609100000_activity_log_relevant.sql", import.meta.url), "utf8"));
  const actionOf = (id) => sql(`select coalesce((select action from public.activity_log where id = ${id}), '')`);
  check("a call that developed a lead, set an appointment or was news of one: kept, named for it",
    actionOf(kept.lead) === "lead.developed" && actionOf(kept.appt) === "appointment.set" && actionOf(kept.news) === "appointment.update",
    JSON.stringify([actionOf(kept.lead), actionOf(kept.appt), actionOf(kept.news)]));
  check("…a sign-in kept", actionOf(kept.signIn) === "sign_in");
  check("calls that developed nothing, lead edits and notes: gone", [gone.call, gone.edit, gone.notes].every((id) => actionOf(id) === ""));
  check("…and anything older than 90 days", actionOf(gone.stale) === "");
  check("cleared every night where pg_cron is", sql(`select case when to_regclass('cron.job') is null then 'none' else (select count(*)::text from cron.job where jobname = 'activity-log-cleanup') end`) !== "0");
} finally {
  browser.close();
  sql(`delete from public.activity_log where entity = 'lead' and entity_id = ${lead}`);
  sql(`delete from public.activity_log where detail like ${lit(`%${TAG}%`)}`);
  sql(`delete from public.delivery_holds where lead_id = ${lead}`);
  sql(`delete from public.lead_deliveries where lead_id = ${lead}`);
  sql(`delete from public.pay_events where lead_id = ${lead}`);
  sql(`update public.call_records set appointment_id = null where lead_id = ${lead}`);
  sql(`delete from public.appointments where lead_id = ${lead}`);
  sql(`delete from public.call_records where lead_id = ${lead}`);
  sql(`delete from public.insurance_details where lead_id = ${lead}`);
  sql(`delete from public.notifications where body like ${lit(`%${TAG}%`)} or title like ${lit(`%${TAG}%`)}`);
  sql(`delete from public.leads where id = ${lead}`);
  sql(`delete from public.projects where id = ${APPT}`);
  sql(`delete from public.companies where id = ${company}`);
}
finish("activity log relevant");

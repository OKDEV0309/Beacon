/**
 * How an appointment went, on its lead's record (Sean, Dec 2026: "This one was just updated as a sale from my client -
 * there's no way of knowing this was a sale by just pulling up the record"): an administrator's and a manager's lead
 * page shows its Update Status, premiums, date closed and when it was updated; and they go out with the list and back in
 * (Update Status, Potential Premium, Written Premium, Date Closed, Date Updated).
 *
 *   node tests/run.mjs tests/e2e/lead-appt-update.test.mjs
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `LAU-TEST ${Date.now()}`;
const typeId = (c) => sql(`select id from public.project_types where code=${lit(c)}`);
const co = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Rural Ins`)}) returning id`));
const project = (name) => Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} ${name}`)}, ${co}, ${typeId("APPT")}, 1) returning id`));
const P = project("Appts");
const P2 = project("Reloaded");
const L = Number(sql(`insert into public.leads (company_name, project_id, stage) values (${lit(`${TAG} Affiliated Laundries`)}, ${P}, 'appt') returning id`));
const A = Number(sql(`insert into public.appointments (lead_id, project_id, set_project_id, appt_date, appt_time, appt_create_date, qa_status,
    client_result, client_result_at, written_premium, sold_on, sold_lines)
  values (${L}, ${P}, ${P}, '2021-03-09', '11:00 AM', '2021-03-01T19:00:00Z', 'passed',
    'sold', '2026-12-14T19:00:00Z', 1805, '2021-06-08', '[{"line":"liability","premium":1805,"carrier":"Rural Mutual"}]'::jsonb) returning id`));

const browser = await launchBrowser();
try {
  section("An administrator's lead page");
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1000 });
  await admin.go(`/leads/${L}`, 8000);
  const card = await until(() => admin.ev(`document.querySelector('[data-lead-appt-update]')?.innerText ?? null`), { timeout: 20000 });
  check("an Appointment Update on the record", Boolean(card), card);
  check("…Sold Account", (await admin.ev(`document.querySelector('[data-lead-appt-update] [data-lead-update]')?.dataset.leadUpdate`)) === "sold");
  check("…its written premium and line", /\$1,805/.test(await admin.ev(`document.querySelector('[data-lead-update-written]')?.textContent ?? ''`))
    && /Liability \$1,805 Rural Mutual/.test(await admin.ev(`document.querySelector('[data-lead-update-lines]')?.textContent ?? ''`)));
  const days = await admin.ev(`[document.querySelector("[data-lead-update-closed]")?.textContent, document.querySelector("[data-lead-update-at]")?.textContent].join(" / ")`);
  check("…the day it closed and the day it was updated", /2021/.test(await admin.ev(`document.querySelector('[data-lead-update-closed]')?.textContent ?? ''`))
    && /Dec 14, 2026/.test(await admin.ev(`document.querySelector('[data-lead-update-at]')?.textContent ?? ''`)), days);
  check("…and Update status to change it", await admin.ev(`[...document.querySelectorAll('[data-lead-appt-update] button')].some((b) => /update status/i.test(b.textContent))`));

  section("Out with the list, and back in");
  const csv = await admin.ev(`fetch('/api/projects/${P}/export').then((r) => r.text())`);
  const lines = String(csv).replace(/^\uFEFF/, "").split(/\r?\n/);
  const head = lines[0].split(",");
  const row = lines.find((l) => l.includes("Affiliated Laundries")) ?? "";
  const cell = (h) => row.split(",")[head.indexOf(h)];
  check("the export's Update Status, Written Premium, Date Closed and Date Updated",
    cell("Update Status") === "Sold Account" && cell("Written Premium") === "1805.00" && cell("Date Closed") === "6/8/2021" && cell("Date Updated") === "12/14/2026",
    ["Update Status", "Written Premium", "Date Closed", "Date Updated"].map(cell).join(" | "));
  const file = path.join(mkdtempSync(path.join(tmpdir(), "lau-")), "export.csv");
  writeFileSync(file, csv);
  await admin.go("/imports", 4000);
  await admin.fill('select[name="project_id"]', String(P2));
  const { root } = await admin.send("DOM.getDocument");
  const { nodeId } = await admin.send("DOM.querySelector", { nodeId: root.nodeId, selector: 'input[name="file"]' });
  await admin.send("DOM.setFileInputFiles", { nodeId, files: [file] });
  await admin.click("button[type=submit]", "Import leads");
  const said = await admin.waitToast(/Imported 1 of 1/, 20000);
  check("it imports", /Imported 1 of 1/.test(said ?? ""), said);
  const back = sql(`select a.client_result || '|' || a.written_premium || '|' || a.sold_on || '|' || (a.client_result_at at time zone public.business_tz())::date
    from public.appointments a join public.leads l on l.id = a.lead_id where l.project_id = ${P2}`);
  check("…its appointment: Sold Account, $1,805, closed 6/8/2021, updated 12/14/2026", back === "sold|1805.00|2021-06-08|2026-12-14", back);
} finally {
  browser.close();
  sql(`delete from public.appointments where lead_id in (select id from public.leads where project_id in (${P}, ${P2}))`);
  sql(`delete from public.leads where project_id in (${P}, ${P2})`);
  sql(`delete from public.import_batches where project_id in (${P}, ${P2})`);
  sql(`delete from public.projects where id in (${P}, ${P2})`);
  sql(`delete from public.companies where id = ${co}`);
}

finish("lead appointment update");

/**
 * The lead sheet as the client asked (Sean, October 2026), end to end:
 *   - setting an appointment asks for the "Client notes", which is what the
 *     client gets; the call notes and the lead's internal notes never reach
 *     them, in the email or in the app; both notes are edited in place on
 *     the lead's Notes tab;
 *   - the email says nothing of when it was entered, has "Add to calendar"
 *     (Google, Outlook, Apple's .ics at the right time) beside the
 *     appointment, the address as a Google Maps link, the SIC code with what
 *     it means, Locations above Employees, and the agency after the policies;
 *   - the lead's Business tab has Locations and EIN (typed on the lead,
 *     written one way).
 *
 * Needs the app started with SMTP_HOST=127.0.0.1 SMTP_PORT=2525 (any
 * SMTP_USER and SMTP_PASSWORD), as the delivery test does.
 *
 *   npm run test:e2e
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";
import { startMailCatcher } from "../support/smtp.mjs";
import { APP_URL } from "../support/env.mjs";
import { appointmentSpan } from "../../src/lib/appointment-links.js";

const RUN = Date.now();
const TAG = `LSE-TEST ${RUN}`;
const SHEET_TO = `leads.${RUN}@capital.test`;
const NOTE = "Appt set with Daniel and Henry, both owners – Fri 10/9 @ 10am";
const userId = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const MIKE = userId("mike@beacon.test");
const CLIENT_USER = userId("client@beacon.test");
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const mailSetting = sql("select value::text from public.app_settings where key = 'mail'");
sql(`update public.app_settings set value = value || '{"from": "alerts@signaturemktg.net"}'::jsonb where key = 'mail'`);

const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Capital Insurance`)}) returning id`));
// Its contact: whom its appointments are with until the client names a producer (Dec 2026).
const APPT = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id, email, contact_name)
  values (${lit(`${TAG} Appointments`)}, ${company}, ${typeId("APPT")}, 1, ${lit(SHEET_TO)}, 'Jacob Termini') returning id`));
sql(`insert into public.project_assignments (project_id, ae_user_id) values (${APPT}, ${MIKE})`);
const lead = Number(sql(`insert into public.leads (company_name, contact_name, phone, address, city, state, zip, sic_code, location, employees,
    sales_volume, ein, years_in_business, project_id, assigned_user_id, producer_name)
  values (${lit(`${TAG} A & Sons Elect`)}, 'Daniel', '602-555-0101', '12 Main St', 'Phoenix', 'AZ', '85004', '1731', '3', '14',
    '$2.1M', '98-7654321', '12', ${APPT}, ${MIKE}, 'Tess Imported') returning id`));
sql(`insert into public.lead_notes (lead_id, notes) values (${lead}, 'INTERNAL-SECRET owner is hard. OLD-HISTORY 9/1/26 seanf: left vm')`);
sql(`insert into public.insurance_details (lead_id, ultimate_xdate, agency_name, pkg_xdate) values (${lead}, '2027-03-01', 'Garry Insurance', '2027-03-01')`);
const clientCompany = sql(`select coalesce(company_id::text, 'null') from public.users where id=${CLIENT_USER}`);
sql(`update public.users set company_id=${company} where id=${CLIENT_USER}`);
const tomorrow = sql("select ((now() at time zone public.business_tz())::date + 1)::text");

// The appointment's day typed into the date picker as a person would (its hidden field follows): "MM/DD/YYYY".
const typeDay = (page, iso) => page.ev(`(() => { const el = document.querySelector('form input:not([type=hidden])'); el.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(`${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`)});
  el.dispatchEvent(new Event('input', { bubbles: true })); el.blur(); })()`);
const mail = await startMailCatcher(2525);
const browser = await launchBrowser();
const sent = (to) => mail.messages.filter((m) => m.to.includes(to));
/** A message's text, quoted-printable undone (as UTF-8). */
const plain = (m) => Buffer.from(m.raw.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
const pick = (page, name) => page.ev(`(() => { const b = [...document.querySelectorAll('button[aria-pressed]')].find((x) => x.textContent.trim() === ${JSON.stringify(name)}); if (!b) return false; b.click(); return true; })()`);

try {
  section("Setting the appointment");
  const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage();
  await mike.go(`/leads/${lead}`, 4000);
  await pick(mike, "Appointment");
  check("an appointment asks for the “Client notes”, with no internal call notes beside them (Sean, Dec 2026)",
    Boolean(await until(() => mike.ev(`!!document.querySelector('textarea[data-client-note]')`)))
    && !(await mike.ev(`!!document.querySelector('textarea[name="notes"]')`)));
  await typeDay(mike, tomorrow);
  await mike.fill('select[name="appt_time"]', "10:00 AM");
  await mike.fill("textarea[data-client-note]", NOTE);
  await mike.click("button", "Save:");
  check("saved: the note is the lead's note for the client", Boolean(await until(() => sql(`select client_note from public.leads where id = ${lead}`) === NOTE)),
    sql(`select coalesce(client_note, '') from public.leads where id = ${lead}`));

  section("The email");
  check("the sheet is emailed", Boolean(await until(() => sent(SHEET_TO).length === 1, { timeout: 15000 })));
  const body = sent(SHEET_TO)[0] ? plain(sent(SHEET_TO)[0]) : "";
  check("the Producer name is the list's own, none being picked for the appointment yet", body.includes("Producer name: Tess Imported"), body.match(/Producer name: [^\n]*/)?.[0]);
  check("“Client notes” are the note written now", body.includes(`Client notes: ${NOTE}`), body.slice(body.indexOf("NOTES"), body.indexOf("NOTES") + 200));
  check("…never the call notes, the internal notes or the old system's", !/INTERNAL-CALL-NOTE|INTERNAL-SECRET|OLD-HISTORY|Call notes/.test(body));
  check("nothing says when it was entered", !/\bWhen\b/.test(body) && !body.includes(new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }).replace(",", "")));
  check("“Add to calendar” beside the appointment: Google, Outlook, Apple",
    body.includes("Add to calendar") && body.includes("https://calendar.google.com/calendar/render?") && body.includes("https://outlook.office.com/calendar/") && /\/sheet\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/appointment\.ics/.test(body));
  check("the address is a Google Maps link", body.includes("https://www.google.com/maps/search/?api=1&query=12%20Main%20St%2C%20Phoenix%20AZ%2085004"));
  check("the SIC code with what it means", body.includes("SIC code: 1731 – Electrical Work"), body.match(/SIC code: [^\n]*/)?.[0]);
  check("Locations above Employees", /PROFILE\r?\nLocations: 3\r?\nEmployees: 14/.test(body), body.slice(body.indexOf("PROFILE"), body.indexOf("PROFILE") + 80));
  check("the EIN, between Sales volume and Years in business", /Sales volume: \$2\.1M\r?\nEIN: 98-7654321\r?\nYears in business: 12/.test(body), body.slice(body.indexOf("PROFILE"), body.indexOf("PROFILE") + 140));
  const policy = body.slice(body.indexOf("POLICY INFORMATION")).split(/\r?\n/).slice(1, 4);
  check("the agency after the policies", JSON.stringify(policy) === JSON.stringify(["Ultimate X-Date: Mar 1, 2027", "Liability / Package: Mar 1, 2027", "Agency: Garry Insurance"]), JSON.stringify(policy));

  section("Add to calendar › Apple");
  const ics = body.match(/https?:\/\/[^\s"<>]+\/appointment\.ics/)?.[0];
  const got = ics ? await fetch(`${APP_URL}${new URL(ics).pathname}`) : null;
  // Long lines continue on the next after a space: read them joined.
  const file = got ? (await got.text()).replace(/\r\n /g, "") : "";
  const span = appointmentSpan(tomorrow, "10:00 AM", 30, "America/Phoenix");
  const at = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  check("the .ics opens without signing in, a calendar file", got?.status === 200 && /text\/calendar/.test(got.headers.get("content-type") ?? ""), `${got?.status}`);
  check("…at 10:00 AM on the business's clock, for 30 minutes", file.includes(`DTSTART:${at(span.start)}`) && file.includes(`DTEND:${at(span.end)}`), file);
  check("…with the address and the note for the client, not the internal ones", file.includes("LOCATION:12 Main St\\, Phoenix AZ 85004") && file.includes("Appt set with Daniel and Henry") && !/INTERNAL|OLD-HISTORY/.test(file));
  // The event's notes, as a calendar shows them.
  const notes = (file.match(/^DESCRIPTION:(.*)$/m)?.[1] ?? "").replace(/\\n/g, "\n").replace(/\\([,;\\])/g, "$1");
  check("…and the whole sheet as its notes: every section of the email", ["CLIENT INFORMATION", "RESULT", "PROSPECT", "CONTACT", "POLICY INFORMATION", "PROFILE", "NOTES"].every((t) => notes.split("\n").includes(t)), notes);
  check("…its rows too: the project, whom it is with, the contact, the policies, the profile",
    [`Project: ${TAG} Appointments`, "With: Jacob Termini", "Name: Daniel", "Business phone: 602-555-0101", "Address: 12 Main St, Phoenix AZ 85004", "Liability / Package: Mar 1, 2027", "Agency: Garry Insurance",
      "Employees: 14", "EIN: 98-7654321", "SIC code: 1731 – Electrical Work", `Client notes: ${NOTE}`].every((l) => notes.split("\n").includes(l)), notes);
  const linkNotes = (re, param) => { const href = body.match(re)?.[0]; return href ? new URL(href).searchParams.get(param) ?? "" : ""; };
  const google = linkNotes(/https:\/\/calendar\.google\.com\/calendar\/render\?[^\s"<>]+/, "details");
  const outlook = linkNotes(/https:\/\/outlook\.office\.com\/calendar\/[^\s"<>]+/, "body");
  check("Google's link carries the sheet, a line at a time", google.includes("PROSPECT\nCompany: ") && google.includes("Business phone: 602-555-0101") && !/INTERNAL|OLD-HISTORY/.test(google), google.slice(0, 200));
  check("…Outlook's too, as HTML, so it does not run into one long sentence (Sean, Oct 2026)",
    outlook.includes("<b>PROSPECT</b><br>Company: ") && outlook.includes("<br>Business phone: 602-555-0101") && !outlook.includes("\n") && !/INTERNAL|OLD-HISTORY/.test(outlook), outlook.slice(0, 200));
  check("a made-up link gets no calendar file", (await fetch(`${APP_URL}/sheet/AAAA.BBBB/appointment.ics`)).status === 404);

  section("Moving it: the notes keep a trail");
  check("the lead's internal notes kept as they were: nothing internal is written with an appointment",
    /INTERNAL-SECRET/.test(sql(`select notes from public.lead_notes where lead_id = ${lead}`)) && !sql(`select notes from public.lead_notes where lead_id = ${lead}`).includes("Appt set with Daniel"));
  await mike.go(`/leads/${lead}`, 4000);
  await pick(mike, "Appointment");
  await until(() => mike.ev(`!!document.querySelector('textarea[data-client-note]')`));
  check("setting it again shows the client notes written before", (await mike.ev(`document.querySelector('textarea[data-client-note]').value`)) === NOTE);
  const current = await mike.ev(`({ date: document.querySelector('input[type=hidden][name="appt_date"]')?.value ?? document.querySelector('input[name="appt_date"]')?.value,
    time: document.querySelector('select[name="appt_time"]').value, duration: document.querySelector('select[name="duration_min"]').value,
    with: document.querySelector('input[name="rep_name"]')?.value ?? null, note: document.querySelector('[data-current-appt]')?.innerText ?? '' })`);
  check("…and starts from the appointment as it stands: its day, time and length; whom it's with isn't the manager's to type",
    current.date === tomorrow && current.time === "10:00 AM" && current.duration === "30" && current.with === null, JSON.stringify(current));
  check("…saying when it is set for, the day of the week first, and to change it to move it", /Set for (Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2}\/\d{2}\/\d{4} 10:00 AM\.[\s\S]*Change the date or time to move it/.test(current.note), current.note);
  await mike.ev(`document.querySelector('textarea[data-client-note]').focus()`);
  await sleep(100);
  const begun = await mike.ev(`document.querySelector('textarea[data-client-note]').value`);
  const stampRe = /\n(\d{1,2}\/\d{1,2}\/\d{2} [a-z0-9._-]+:) $/;
  check("stepping into them begins a new line under them, with the day and who is writing", begun.startsWith(`${NOTE}\n`) && stampRe.test(begun), JSON.stringify(begun));
  await mike.ev(`(() => { const t = document.querySelector('textarea[data-client-note]'); t.value += 'Moved to 11am, Henry has a conflict'; })()`);
  // The client has since picked the producer taking it (Sean, Dec 2026: the email "still says" the list's).
  sql(`update public.appointments set rep_name = 'Josh Producer' where lead_id = ${lead}`);
  await typeDay(mike, tomorrow);
  await mike.fill('select[name="appt_time"]', "11:00 AM");
  await mike.click("button", "Save:");
  const trail = `${NOTE}\n${begun.match(stampRe)?.[1]} Moved to 11am, Henry has a conflict`;
  const moved = await until(() => sent(SHEET_TO)[1] ?? null, { timeout: 15000 });
  const movedBody = moved ? plain(moved) : "";
  check("moved: the email's Producer name and With are the producer the client picked",
    movedBody.includes("Producer name: Josh Producer") && movedBody.includes("With: Josh Producer") && !movedBody.includes("Tess Imported"),
    JSON.stringify([movedBody.match(/Producer name: [^\n]*/)?.[0], movedBody.match(/With: [^\n]*/)?.[0], sent(SHEET_TO).length]));
  check("saved: the earlier notes, then the new line, stamped", Boolean(await until(() => sql(`select client_note from public.leads where id = ${lead}`) === trail, { timeout: 10000 })),
    sql(`select coalesce(client_note, '') from public.leads where id = ${lead}`));
  await mike.go(`/leads/${lead}`, 4000);
  await pick(mike, "Lead-No Contact");
  await until(() => mike.ev(`!!document.querySelector('textarea[name="notes"]')`));
  await mike.ev(`document.querySelector('textarea[name="notes"]').focus()`);
  await mike.ev(`document.querySelector('textarea[name="notes"]').blur()`);
  check("a stamped line begun and left empty goes again", (await mike.ev(`document.querySelector('textarea[name="notes"]').value`)) === "");
  await mike.click("button", "Cancel");
  sql(`update public.leads set client_note = ${lit(NOTE)} where id = ${lead}`);

  section("In the app, for the client");
  const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage();
  await client.go(`/leads/${lead}`, 4000);
  const html = await client.ev("document.documentElement.outerHTML");
  // A client opens the names on their own projects (Sean, Oct 2026), never the internal or call notes; others stay closed.
  const theirs = sql(`select (select p.company_id from public.leads l join public.projects p on p.id = l.project_id where l.id = ${lead})
    = (select company_id from public.users where email = 'client@beacon.test')`) === "t";
  check(theirs ? "the client opens the lead page of their project, without its internal or call notes" : "the client cannot open a lead page that is not on their projects",
    !/INTERNAL-SECRET|OLD-HISTORY|INTERNAL-CALL-NOTE/.test(html) && (theirs ? !/don't have access/.test(html) : /don't have access|could not be found/i.test(html)));
  const apptId = sql(`select id from public.appointments where lead_id = ${lead} order by id desc limit 1`);
  sql(`update public.appointments set qa_status = 'passed' where id = ${apptId}`);
  await client.go(`/calendar?view=day&d=${tomorrow}&a=${apptId}`, 4000);
  await until(() => client.ev(`!!document.querySelector('[data-focused-appointment]')`));
  await client.ev(`document.querySelector('[data-focused-appointment]').click()`);
  check("the calendar's appointment shows what was written for them", Boolean(await until(() => client.ev(`document.querySelector('[role=dialog]')?.innerText.includes(${JSON.stringify(NOTE)})`))));
  check("…and nothing internal", !/INTERNAL-SECRET|OLD-HISTORY|INTERNAL-CALL-NOTE/.test(await client.ev("document.documentElement.outerHTML")));

  section("An agent sees the client notes only");
  const agent = await (await browser.newContext({ as: "agent@beacon.test" })).newPage();
  await agent.go(`/leads/${lead}`, 4000);
  await agent.click('[role=tab][data-tab="notes"]');
  const agentHtml = await agent.ev("document.documentElement.outerHTML");
  check("the client notes are there", (await agent.ev(`document.querySelector('[data-note="client"]')?.innerText ?? ''`)).includes("Appt set with Daniel"));
  check("…not the internal notes, nor what was said on the calls, anywhere in the page",
    !(await agent.ev(`!!document.querySelector('[data-note="internal"]')`)) && !/INTERNAL-SECRET|OLD-HISTORY|INTERNAL-CALL-NOTE/.test(agentHtml));
  await agent.click("[data-edit-prospect]");
  check("…nor in the Prospect Info form, which has the contact details alone", Boolean(await until(() => agent.ev(`!!document.querySelector('[data-prospect-form] input[name="address"]')`)))
    && !(await agent.ev(`!!document.querySelector('[data-prospect-form] textarea, [data-prospect-form] [name="status_id"], [data-prospect-form] [name="sic_code"]')`)));
  await agent.key("Escape");

  section("For staff: the Notes tab");
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage();
  await admin.go(`/leads/${lead}`, 4000);
  await admin.click('[role=tab][data-tab="notes"]');
  const noteText = (kind) => admin.ev(`document.querySelector('[data-note="${kind}"]')?.innerText ?? ''`);
  check("Client notes, which the client sees, with what was written for them",
    /Client notes[\s\S]*The client sees these[\s\S]*Appt set with Daniel/.test(await noteText("client")), await noteText("client"));
  check("…Internal notes, for administrators and managers, with the old system's", /Internal notes[\s\S]*Administrators and managers only[\s\S]*INTERNAL-SECRET[\s\S]*OLD-HISTORY/.test(await noteText("internal")), await noteText("internal"));
  check("…and no “Old system notes” any more", !/Old system notes/.test(await admin.ev(`document.querySelector('[data-tab-panel="notes"]').innerText`)));
  const editNote = async (kind, text) => {
    await admin.click(`[data-note="${kind}"] button`, kind === "client" ? "Edit" : "Edit");
    await until(() => admin.ev(`!!document.querySelector('[data-note="${kind}"] textarea')`));
    await admin.fill(`[data-note="${kind}"] textarea`, text);
    await admin.click(`[data-note="${kind}"] button[type=submit]`);
  };
  await editNote("internal", "INTERNAL-SECRET owner is hard. Called back 10/8, wants a quote.");
  check("the internal notes are edited right on the tab", Boolean(await until(() => sql(`select notes from public.lead_notes where lead_id = ${lead}`) === "INTERNAL-SECRET owner is hard. Called back 10/8, wants a quote.")));
  check("…saying so, and showing them", /Internal notes saved/.test((await admin.waitToast(/notes saved/)) ?? "")
    && Boolean(await until(async () => (await noteText("internal")).includes("Called back 10/8"))));
  await editNote("client", `${NOTE} – bring the WC dec page`);
  check("…and so are the client notes", Boolean(await until(() => sql(`select client_note from public.leads where id = ${lead}`) === `${NOTE} – bring the WC dec page`)));
  sql(`update public.leads set client_note = ${lit(NOTE)} where id = ${lead}`);

  section("For staff: the lead's Business tab");
  await admin.go(`/leads/${lead}`, 4000);
  await admin.click("[data-edit-business]");
  await until(() => admin.ev(`!!document.querySelector('[data-business-form] input[name="ein"]')`));
  await admin.fill('[role=dialog] input[name="ein"]', "1234");
  await admin.click("[role=dialog] button[type=submit]");
  const einError = await until(() => admin.ev(`[...document.querySelectorAll('[role=dialog] [role=alert]')].map((a) => a.textContent).join(' ') || null`));
  check("an EIN that is not 9 digits is refused", /9 digits/.test(einError ?? ""), einError);
  await admin.fill('[role=dialog] input[name="ein"]', "123456789");
  await admin.click("[role=dialog] button[type=submit]");
  check("…a good one is saved, written one way", Boolean(await until(() => sql(`select ein from public.leads where id = ${lead}`) === "12-3456789")));
  check("…and the internal notes are still there", sql(`select notes from public.lead_notes where lead_id = ${lead}`) === "INTERNAL-SECRET owner is hard. Called back 10/8, wants a quote.");
  await admin.go(`/leads/${lead}`, 4000);
  const business = await admin.ev(`[...document.querySelectorAll('[data-tab-panel="business"] .grid')].map((r) => [...r.children].map((c) => c.innerText.trim()))`);
  const labels = business.map((r) => r[0]);
  const value = (label) => business.find((r) => r[0] === label)?.[1];
  check("Locations above Employees", labels.indexOf("Locations") === labels.indexOf("Employees") - 1 && value("Locations") === "3", JSON.stringify(labels));
  check("EIN after Sales volume and Annual payroll, before Years in business", labels.indexOf("Annual payroll") === labels.indexOf("Sales volume") + 1 && labels.indexOf("EIN") === labels.indexOf("Annual payroll") + 1 && labels.indexOf("Years in business") === labels.indexOf("EIN") + 1 && value("EIN") === "12-3456789", JSON.stringify(business));
  check("the SIC code, then what it means", value("SIC code") === "1731" && value("SIC description") === "Electrical Work", `${value("SIC code")} / ${value("SIC description")}`);

  await sleep(500);
} finally {
  browser.close();
  await mail.close();
  sql(`update public.app_settings set value = ${lit(mailSetting)}::jsonb where key = 'mail'`);
  sql(`update public.users set company_id=${clientCompany} where id=${CLIENT_USER}`);
  sql(`delete from public.notifications where title like ${lit(`%${TAG}%`)} or body like ${lit(`%${TAG}%`)}`);
  sql(`delete from public.pay_events where lead_id = ${lead}`);
  sql(`delete from public.lead_deliveries where lead_id = ${lead}`);
  sql(`delete from public.appointments where lead_id = ${lead}`);
  sql(`delete from public.call_records where lead_id = ${lead}`);
  sql(`delete from public.activity_log where entity = 'lead' and entity_id = ${lead}`);
  sql(`delete from public.leads where id = ${lead}`);
  sql(`delete from public.project_assignments where project_id = ${APPT}`);
  sql(`delete from public.projects where id = ${APPT}`);
  sql(`delete from public.companies where id = ${company}`);
}

finish("lead sheet");

/**
 * An administrator's notifications: their own clients', or all (Sean, Dec 2026: "Im logged in as Mike and just
 * noticed he had 37 notifications from all the imports, appointments that were set, confirmations, etc for all of my
 * clients… add a checkmark at the user level for Admins for all or sales rep notifications… default to sales rep only").
 *
 * Two administrators of its own: one left as they start (their own clients'), the Sales Rep of one client; one set to
 * all. What goes to all the administrators reaches the first only for their client; messages and what is sent to
 * them in particular always do. On Users, the tick sets it.
 *
 * Removes everything it made.
 *
 *   node tests/run.mjs tests/e2e/admin-notices.test.mjs
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `ADN ${Date.now()}`;
const tag = TAG.replace(" ", "").toLowerCase();
const user = (who, notices) => Number(sql(`insert into public.users (first_name, last_name, email, role, status${notices ? ", admin_notices" : ""})
  values (${lit(TAG)}, ${lit(who)}, ${lit(`${tag}.${who.toLowerCase()}@beacon.test`)}, 'admin', 'active'${notices ? `, ${lit(notices)}` : ""}) returning id`));
const REP = user("Rep");
const ALL = user("All", "all");
const typeId = (code) => sql(`select id from public.project_types where code=${lit(code)}`);
const company = (name, rep) => Number(sql(`insert into public.companies (name, sales_rep_id) values (${lit(`${TAG} ${name}`)}, ${rep ?? "null"}) returning id`));
const project = (co, name) => Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} ${name}`)}, ${co}, ${typeId("APPT")}, 1) returning id`));
const MINE = company("Theirs", REP);
const OTHER = company("Someone Else's");
const P_MINE = project(MINE, "Theirs Appts");
const P_OTHER = project(OTHER, "Other Appts");
const lead = (p, name) => Number(sql(`insert into public.leads (company_name, project_id, stage) values (${lit(`${TAG} ${name}`)}, ${p}, 'appt') returning id`));
const appts = (...leads) => sql(`insert into public.appointments (lead_id, project_id, appt_date, appt_time)
  select l.id, l.project_id, current_date + 3, '10:00 AM' from public.leads l where l.id in (${leads.join(",")})`);
const got = (who, like) => Number(sql(`select count(*) from public.notifications where user_id = ${who} and title like ${lit(like)}`));
const admins = `array(select id from public.users where role = 'admin')`;

let CLIENT = 0;
let AGENT = 0;
const browser = await launchBrowser();
try {
  section("Set on their own clients' to begin with");
  check("a new administrator: their own clients'", sql(`select admin_notices from public.users where id = ${REP}`) === "rep");

  section("Appointments set");
  const mineLead = lead(P_MINE, "Theirs Lead");
  const otherLead = lead(P_OTHER, "Other Lead");
  appts(mineLead);
  appts(otherLead);
  check("their client's: theirs", got(REP, `%${TAG} Theirs Lead%`) === 1);
  check("…another client's: not", got(REP, `%${TAG} Other Lead%`) === 0);
  check("…set to all: both", got(ALL, `%${TAG} Theirs Lead%`) === 1 && got(ALL, `%${TAG} Other Lead%`) === 1);
  // Several at once link to the month, not to one: told the client.
  appts(lead(P_MINE, "Many A"), lead(P_MINE, "Many B"));
  appts(lead(P_OTHER, "Many C"), lead(P_OTHER, "Many D"));
  check("several at once for their client: theirs", got(REP, `% appointments set for ${TAG} Theirs`) === 1);
  check("…for another client: not", got(REP, `% appointments set for ${TAG} Someone Else's`) === 0);
  check("…set to all: both", got(ALL, `% appointments set for ${TAG}%`) === 2);

  // Sean, Dec 2026: "She's getting notifications popping up every time David sets an appt on projects she's assigned
  // to… only the admin/sales rep for the given project should get stuff like this".
  section("Not the project's managers");
  const MGR = Number(sql("select id from public.users where email = 'sean@beacon.test'"));
  sql(`insert into public.project_assignments (project_id, ae_user_id) values (${P_MINE}, ${MGR})`);
  const mgrLead = lead(P_MINE, "Managers Lead");
  sql(`update public.leads set assigned_user_id = ${MGR} where id = ${mgrLead}`);
  appts(mgrLead);
  appts(lead(P_MINE, "Managers Many A"), lead(P_MINE, "Managers Many B"));
  check("an appointment set on a project they're on: not to its manager, nor the lead's rep", got(MGR, `Appointment set: ${TAG} Managers Lead`) === 0);
  check("…several at once: not either", got(MGR, `% appointments set for ${TAG}%`) === 0);
  check("…still to the Sales Rep's administrator", got(REP, `%${TAG} Managers Lead%`) === 1);

  section("An import tells no client or agent");
  // Sean (Dec 2026): a reload's appointments and share-out are not news to the client or the agents.
  const person = (who, role) => Number(sql(`insert into public.users (first_name, last_name, email, role, status, company_id)
    values (${lit(TAG)}, ${lit(who)}, ${lit(`${tag}.${who.toLowerCase()}@beacon.test`)}, ${lit(role)}, 'active', ${role === "client" ? MINE : "null"}) returning id`));
  CLIENT = person("Client", "client");
  AGENT = person("Agent", "agent");
  const asImport = (statement) => sql(`begin; select set_config('request.headers', '{"x-lighthouse-import":"1"}', true); ${statement}; commit;`);
  const imported = [lead(P_MINE, "Imported A"), lead(P_MINE, "Imported B")];
  const repBefore = got(REP, `% appointments set for ${TAG} Theirs`);
  const allSet = () => Number(sql(`select count(*) from public.notifications where title like ${lit(`% appointments set for ${TAG}%`)}`));
  const allBefore = allSet();
  asImport(`insert into public.appointments (lead_id, project_id, appt_date, appt_time)
    select l.id, l.project_id, current_date + 3, '10:00 AM' from public.leads l where l.id in (${imported.join(",")})`);
  check("an import's appointments: not to the client", got(CLIENT, `% appointments set for ${TAG}%`) === 0);
  // Sean, Dec 2026: no administrator or Sales Rep either, for the old appointments a list brings in.
  check("…nor the Sales Rep's administrator", got(REP, `% appointments set for ${TAG} Theirs`) === repBefore);
  check("…nor anyone", allSet() === allBefore);
  asImport(`update public.leads set assigned_user_id = ${AGENT} where id in (${imported.join(",")})`);
  check("an import's share-out: not to the agent", got(AGENT, "%assigned to you%") === 0);
  appts(lead(P_MINE, "Set In App"));
  check("an appointment set in the app: to the client", got(CLIENT, `Appointment set: ${TAG} Set In App`) === 1);
  sql(`update public.leads set assigned_user_id = ${AGENT} where id = ${lead(P_MINE, "Assigned In App")}`);
  check("a lead assigned in the app: to the agent", got(AGENT, "%assigned to you%") === 1);

  section("Imports, leads waiting");
  sql(`insert into public.import_batches (file_name, source, project_id, row_count, imported_count, error_count, status)
    values (${lit(`${TAG} theirs.csv`)}, 'csv', ${P_MINE}, 1, 1, 0, 'completed'), (${lit(`${TAG} other.csv`)}, 'csv', ${P_OTHER}, 1, 1, 0, 'completed')`);
  check("an import for their client: theirs", got(REP, `%${TAG} theirs.csv`) === 1);
  check("…for another: not", got(REP, `%${TAG} other.csv`) === 0 && got(ALL, `%${TAG} other.csv`) === 1);
  sql(`select public.notify_users(${admins}, 'lead', ${lit(`${TAG} waiting theirs`)}, '', '/leads/${mineLead}')`);
  sql(`select public.notify_users(${admins}, 'lead', ${lit(`${TAG} waiting other`)}, '', '/leads/${otherLead}?project=${P_OTHER}')`);
  check("a lead waiting on their client: theirs; another's: not", got(REP, `${TAG} waiting theirs`) === 1 && got(REP, `${TAG} waiting other`) === 0);
  sql(`select public.notify_users(${admins}, 'system', ${lit(`${TAG} invitation`)}, '', '/users?q=x')`);
  check("about no client: every administrator", got(REP, `${TAG} invitation`) === 1);

  // Sean, Dec 2026: his own appointment update (Sold) reached Mike, set to his own clients': whoever does the thing
  // isn't told of it, so with an administrator doing it the rest weren't taken for "all the administrators".
  section("Done by another administrator");
  const actor = sql("select auth_id from public.users where email = 'admin@beacon.test'");
  const apptOf = (l) => sql(`select id from public.appointments where lead_id = ${l} order by id limit 1`);
  const updateAs = (l, note) => sql(`set local role authenticated; select set_config('request.jwt.claims', json_build_object('sub', '${actor}', 'role', 'authenticated')::text, true);
    select public.update_appointment_status(${apptOf(l)}, 'valid', ${lit(`${TAG} ${note}`)}, null, null)`);
  updateAs(otherLead, "update other");
  updateAs(mineLead, "update theirs");
  const mailed = (who, like) => Number(sql(`select count(*) from public.email_outbox where user_id = ${who} and kind = 'appointment_update' and subject like ${lit(like)}`));
  check("an update another administrator made, on another's client: not", got(REP, `Appointment update:%${TAG} Other Lead%`) === 0);
  check("…nor by email", mailed(REP, `%${TAG} Other Lead%`) === 0);
  check("…on their client: theirs, by email too", got(REP, `Appointment update:%${TAG} Theirs Lead%`) === 1 && mailed(REP, `%${TAG} Theirs Lead%`) === 1);
  check("…set to all: both, by email too", got(ALL, `Appointment update:%${TAG}%`) === 2 && mailed(ALL, `%${TAG}%`) === 2);
  sql(`select public.lead_text_notice(${admins}, ${lit(`${TAG} text other`)}, '', '/leads/${otherLead}?tab=conversation')`);
  sql(`select public.lead_text_notice(${admins}, ${lit(`${TAG} text theirs`)}, '', '/leads/${mineLead}?tab=conversation')`);
  check("a text from a lead nobody's on, another's client: not", got(REP, `${TAG} text other`) === 0 && got(ALL, `${TAG} text other`) === 1);
  check("…their client: theirs", got(REP, `${TAG} text theirs`) === 1);
  sql(`select public.lead_text_notice(array[${REP}]::bigint[], ${lit(`${TAG} text to them`)}, '', '/leads/${otherLead}')`);
  check("…sent to them in particular: theirs", got(REP, `${TAG} text to them`) === 1);

  section("Always");
  sql(`select public.notify_users(${admins}, 'message', ${lit(`${TAG} message`)}, '', '/leads/${otherLead}')`);
  check("a message, about another's client", got(REP, `${TAG} message`) === 1);
  sql(`select public.notify_users(array[${REP}]::bigint[], 'lead', ${lit(`${TAG} sent to them`)}, '', '/leads/${otherLead}')`);
  check("sent to them in particular, about another's client", got(REP, `${TAG} sent to them`) === 1);
  sql(`update public.leads set assigned_user_id = ${REP} where id = ${otherLead}`);
  sql(`select public.notify_users(${admins}, 'lead', ${lit(`${TAG} their own lead`)}, '', '/leads/${otherLead}')`);
  check("their own lead, on another's client", got(REP, `${TAG} their own lead`) === 1);
  sql(`insert into public.client_watchers (company_id, user_id) values (${OTHER}, ${REP})`);
  sql(`select public.notify_users(${admins}, 'lead', ${lit(`${TAG} watched`)}, '', '/projects/${P_OTHER}')`);
  check("a client they follow", got(REP, `${TAG} watched`) === 1);

  section("The tick on Users");
  const name = `${TAG} Rep`;
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1000 });
  const edit = async () => {
    await admin.go(`/users?q=${encodeURIComponent(`${tag}.rep@beacon.test`)}`, 5000);
    await until(() => admin.ev(`!!document.querySelector('button[aria-label="Actions for ${name}"]')`));
    await admin.pointer(`button[aria-label="Actions for ${name}"]`);
    await sleep(300);
    await admin.menuItem("Edit");
    await until(() => admin.ev(`!!document.querySelector('[data-admin-notices]')`));
  };
  await edit();
  check("an administrator: unticked, their own clients'", await admin.ev(`document.querySelector('[data-admin-notices]').checked === false`));
  await admin.click("[data-admin-notices]");
  await admin.click("[role=dialog] button[type=submit]");
  const saved = await until(() => { const v = sql(`select admin_notices from public.users where id = ${REP}`); return v === "all" ? v : null; }, { timeout: 10000 });
  check("ticked and saved: all", saved === "all", `${sql(`select admin_notices from public.users where id = ${REP}`)} ${await admin.toasts()}`);
  await edit();
  check("…kept ticked on Edit", await admin.ev(`document.querySelector('[data-admin-notices]').checked === true`));
  await admin.click("[data-admin-notices]");
  await admin.click("[role=dialog] button[type=submit]");
  check("unticked and saved: their own clients'", Boolean(await until(() => sql(`select admin_notices from public.users where id = ${REP}`) === "rep" || null, { timeout: 10000 })));
} finally {
  browser.close();
  const like = lit(`${TAG}%`);
  sql(`delete from public.notifications where user_id in (${REP}, ${ALL}, ${CLIENT}, ${AGENT}) or title like ${lit(`%${TAG}%`)}`);
  sql(`delete from public.client_watchers where user_id in (${REP}, ${ALL})`);
  sql(`delete from public.email_outbox where subject like ${lit(`%${TAG}%`)}`);
  sql(`delete from public.appointment_updates where lead_id in (select id from public.leads where company_name like ${like})`);
  sql(`delete from public.import_batches where file_name like ${like}`);
  sql(`delete from public.appointments where lead_id in (select id from public.leads where company_name like ${like})`);
  sql(`delete from public.leads where company_name like ${like}`);
  sql(`delete from public.projects where id in (${P_MINE}, ${P_OTHER})`);
  sql(`delete from public.companies where id in (${MINE}, ${OTHER})`);
  sql(`delete from public.activity_log where entity = 'user' and entity_id::text in ('${REP}', '${ALL}')`);
  sql(`delete from public.activity_log where entity = 'user' and entity_id::text in ('${CLIENT}', '${AGENT}')`);
  sql(`delete from public.users where id in (${REP}, ${ALL}, ${CLIENT}, ${AGENT})`);
}

finish("administrator notifications");

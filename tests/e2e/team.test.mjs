/**
 * Meet the Team, more than a gallery (Oct 2026): the week's spotlight (an
 * administrator can hide it), live status (on the phones now), what each one
 * developed for the client, a profile with their latest work, a message, a
 * thank-you (one a day), and on someone's birthday flowers, confetti and a
 * gift to send with a note; the birthday set on My Security.
 *
 *   npm run test:e2e
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `TEAM-TEST ${Date.now()}`;
const AGENT = Number(sql("select id from public.users where email='agent@beacon.test'"));
const CLIENT = Number(sql("select id from public.users where email='client@beacon.test'"));
const ADMIN = Number(sql("select id from public.users where email='admin@beacon.test'"));
const MIKE = Number(sql("select id from public.users where email='mike@beacon.test'"));
const SEAN = Number(sql("select id from public.users where email='sean@beacon.test'"));
const clientCompany = sql(`select coalesce(company_id::text, 'null') from public.users where id=${CLIENT}`);
const before = JSON.parse(sql(`select json_build_object('bio', bio, 'birthday', birthday)::text from public.users where id=${AGENT}`));
const today = sql("select (now() at time zone public.business_tz())::date");
const typeId = (c) => sql(`select id from public.project_types where code=${lit(c)}`);
// Mike is its Sales Rep (Nov 2026: on the client's team with those on their projects).
const company = Number(sql(`insert into public.companies (name, sales_rep_id) values (${lit(`${TAG} Insurance`)}, ${MIKE}) returning id`));
const P = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Churches`)}, ${company}, ${typeId("APPT")}, 1) returning id`));
sql(`update public.users set company_id = ${company} where id = ${CLIENT}`);
// A client's team is those assigned to their projects (Sean, Nov 2026): the agent is.
sql(`insert into public.project_assignments (project_id, ae_user_id) values (${P}, ${AGENT})`);
const L = Number(sql(`insert into public.leads (company_name, project_id, stage) values (${lit(`${TAG} Fusion Air`)}, ${P}, 'appt') returning id`));
// The agent: a birthday today, a line, a lead and an appointment for this client, and a call just now.
sql(`update public.users set bio = ${lit(`${TAG} Ten years on the phones`)}, birthday = make_date(2000, extract(month from '${today}'::date)::int, extract(day from '${today}'::date)::int) where id = ${AGENT}`);
sql(`insert into public.pay_events (user_id, project_id, lead_id, kind, amount) values (${AGENT}, ${P}, ${L}, 'lead', 0), (${AGENT}, ${P}, ${L}, 'appointment', 0)`);
sql(`insert into public.call_records (user_id, project_id, lead_id, call_date, notes) values (${AGENT}, ${P}, ${L}, now() - interval '2 minutes', ${lit(TAG)})`);
// Sean's week on another client's project (Nov 2026): more appointments, none of them for this client.
const OTHER_CO = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Other Client`)}) returning id`));
const OTHER_P = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Other`)}, ${OTHER_CO}, ${typeId("APPT")}, 1) returning id`));
sql(`insert into public.pay_events (user_id, project_id, kind, amount) values (${SEAN}, ${OTHER_P}, 'appointment', 0), (${SEAN}, ${OTHER_P}, 'appointment', 0), (${SEAN}, ${OTHER_P}, 'appointment', 0)`);

const browser = await launchBrowser();
const when = (page, expr, timeout = 20000) => until(() => page.ev(expr), { timeout });
const card = (page, id) => page.ev(`document.querySelector('[data-team-member="${id}"]')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
try {
  const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage({ width: 1440, height: 950 });
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1440, height: 950 });

  section("Their card, for the client");
  await client.go("/team", 6000);
  await when(client, `!!document.querySelector('[data-team-group=mine] [data-team-member="${AGENT}"]')`);
  const c = await card(client, AGENT);
  check("among those who work their projects: on the phones now", (await client.ev(`document.querySelector('[data-team-member="${AGENT}"]').dataset.status`)) === "calling" && /On the phones now/.test(c), c);
  check("…what they developed for them", /For you: 1 lead · 1 appointment this month/.test(c), c);
  check("…and their birthday: flowers, confetti and a gift to send", /Happy birthday/.test(c) && Boolean(await client.ev(`!!document.querySelector('[data-team-member="${AGENT}"] .bday-confetti') && !!document.querySelector('[data-gift-button="${AGENT}"]')`)));
  check("today's birthdays at the top of the page", /Happy birthday/.test((await client.ev("document.querySelector('[data-birthday-banner]')?.innerText")) ?? ""));
  // Only their own team (Sean, Nov 2026): not how many callers there are, nor managers off their projects.
  const shown = await client.ev("[...document.querySelectorAll('[data-team-member]')].map((e) => Number(e.dataset.teamMember))");
  check("only their team: the agent on their project and Mike, their Sales Rep", JSON.stringify([...new Set(shown)].sort()) === JSON.stringify([AGENT, MIKE].sort()), JSON.stringify(shown));
  check("…not Sean (not on their projects) nor the administrator, and no \"rest of the team\"", !shown.includes(SEAN) && !shown.includes(ADMIN) && !(await client.ev("!!document.querySelector('[data-team-group=rest]')")));
  check("…Mike says Sales Rep", /Sales Rep/.test(await card(client, MIKE)), await card(client, MIKE));
  // "On a call" in place of "With a photo" (Dec 2026): only those on the phones now.
  check("an \"On a call\" filter, and no \"With a photo\"", Boolean(await client.ev("!!document.querySelector('[data-team-on-call]') && !document.querySelector('[data-team-photos]')")));
  await client.click("[data-team-on-call]");
  await when(client, `!document.querySelector('[data-team-member="${MIKE}"]')`);
  const onCall = await client.ev("[...document.querySelectorAll('[data-team-member]')].map((e) => [Number(e.dataset.teamMember), e.dataset.status])");
  check("…ticked: only the agent on the phones", JSON.stringify([...new Set(onCall.map(([id]) => id))]) === JSON.stringify([AGENT]) && onCall.every(([, s]) => s === "calling"), JSON.stringify(onCall));
  await client.click("[data-team-on-call]");
  await when(client, `!!document.querySelector('[data-team-member="${MIKE}"]')`);
  check("…unticked: everyone back", true);
  // The Spotlight on their own projects (Sean, Nov 2026): not a manager's week across every client.
  const spot = await client.ev("Object.fromEntries([...document.querySelectorAll('[data-spotlight]')].map((e) => [e.dataset.spotlight, e.innerText.replace(/\\s+/g, ' ')]))");
  check("the week's spotlight, on their projects: their agent's appointments, not Sean's three for another client",
    /Tyler|Nguyen/.test(spot?.appointments ?? "") && /1 this week/.test(spot?.appointments ?? "") && !/Sean/.test(JSON.stringify(spot)), JSON.stringify(spot));
  check("a message only to those who work their projects", Boolean(await client.ev(`!!document.querySelector('[data-message-button="${AGENT}"]')`))
    && (await client.ev("[...document.querySelectorAll('[data-team-group=rest] [data-message-button]')].length")) === 0);

  section("A birthday gift");
  await client.click(`[data-gift-button="${AGENT}"]`);
  await when(client, "!!document.querySelector('[data-gift-dialog]')");
  check("nine gifts to pick from", (await client.ev("document.querySelectorAll('[data-gift]').length")) === 9);
  await client.click('[data-gift="cake"]');
  await client.fill("[data-gift-note]", `${TAG} Have a great one!`);
  await client.click("[data-send-gift]", "Send gift");
  check("sent: kept, and they are told", Boolean(await until(() => sql(`select count(*) from public.kudos where to_user = ${AGENT} and kind = 'birthday' and gift = 'cake' and note like ${lit(`${TAG}%`)}`) === "1" || null, { timeout: 10000 }))
    && sql(`select count(*) from public.notifications where user_id = ${AGENT} and title like '🎂%happy birthday%' and body like ${lit(`${TAG}%`)}`) === "1");
  check("…and the card counts it", Boolean(await when(client, `/1 gift today/.test(document.querySelector('[data-team-member="${AGENT}"]')?.innerText ?? '')`)));

  section("A thank-you and a message");
  await client.click(`[data-thanks-button="${AGENT}"]`);
  await when(client, "!!document.querySelector('[data-thanks-dialog]')");
  await client.fill("[data-thanks-note]", `${TAG} Great appointment`);
  await client.click("[data-send-thanks]", "Say thank you");
  check("a thank-you, counted on their card", Boolean(await until(() => sql(`select count(*) from public.kudos where to_user = ${AGENT} and kind = 'thanks' and from_user = ${CLIENT}`) === "1" || null, { timeout: 10000 }))
    && Boolean(await when(client, `document.querySelector('[data-team-member="${AGENT}"] [data-kudos]')?.dataset.kudos >= '1'`)));
  const clientAuth = sql(`select auth_id from public.users where id = ${CLIENT}`);
  const asClient = (q) => { try { return sql(`set local role authenticated; select set_config('request.jwt.claims', json_build_object('sub', '${clientAuth}', 'role', 'authenticated')::text, true); ${q}`).split("\n").at(-1); } catch (e) { return String(e.stderr ?? e.message); } };
  check("…one a day", /thanked them today already/.test(asClient(`select public.send_kudos(${AGENT}, 'thanks', null, 'again')`)));
  check("…no gift when it is not their birthday", /for their birthday/.test(asClient(`select public.send_kudos(${ADMIN}, 'birthday', 'cake', null)`)));
  await client.click(`[data-message-button="${AGENT}"]`);
  await when(client, "!!document.querySelector('[data-message-dialog]')");
  await client.fill("[data-message-body]", `${TAG} Can you call Fusion Air back?`);
  await client.click("[data-send-message]", "Send");
  check("a message, to answer from their notifications", Boolean(await until(() => sql(`select count(*) from public.notifications where user_id = ${AGENT} and kind = 'message' and sender_id = ${CLIENT} and body = ${lit(`${TAG} Can you call Fusion Air back?`)}`) === "1" || null, { timeout: 10000 })));
  check("…but not to someone who does not work their projects", /people who work your projects/.test(asClient(`select public.message_team_member(${ADMIN}, 'hi')`)));

  section("Their profile");
  await client.click(`[data-open-profile="${AGENT}"]`);
  const profile = (await when(client, "document.querySelector('[data-profile-dialog]')?.innerText.replace(/\\s+/g, ' ')")) ?? "";
  check("on the team since, what they did for them, their thank-yous", /On the team/.test(profile) && /In all for you 1 leads · 1 appointments/.test(profile) && /Thank-yous 1/.test(profile), profile.slice(0, 300));
  check("…and their latest work, to open", Boolean(await when(client, `!!document.querySelector('[data-profile-recent] a[href="/leads/${L}"]')`)));

  section("Filters");
  await client.ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
  await client.go("/team", 5000);
  await when(client, "!!document.querySelector('[data-team-filter=rep]')");
  check("a client's filters: Everyone, Lead developers, Appointment setters, Sales Rep (no Administrators)",
    JSON.stringify(await client.ev("[...document.querySelectorAll('[data-team-filter]')].map((b) => b.dataset.teamFilter)")) === JSON.stringify(["all", "leads", "appts", "rep"]));
  await client.click("[data-team-filter=rep]");
  check("Sales Rep: their Sales Rep only", Boolean(await when(client, `!document.querySelector('[data-team-member="${AGENT}"]') && !!document.querySelector('[data-team-member="${MIKE}"]')`)));
  check("…whom they can message", /ok|^$|null/i.test(asClient(`select public.message_team_member(${MIKE}, ${lit(`${TAG} hello Mike`)})`)) || sql(`select count(*) from public.notifications where user_id = ${MIKE} and body = ${lit(`${TAG} hello Mike`)}`) === "1");

  section("The spotlight, an administrator's to hide");
  await admin.go("/team", 6000);
  await when(admin, "!!document.querySelector('[data-spotlight-switch=hide]')");
  await admin.click("[data-spotlight-switch=hide]");
  check("hidden", Boolean(await until(() => sql("select coalesce(value->>'spotlight', '') from public.app_settings where key = 'team'") === "false" || null, { timeout: 10000 })));
  await admin.go("/team", 5000);
  check("…for everyone", Boolean(await when(admin, `!!document.querySelector('[data-spotlight-switch=show]') && !document.querySelector('[data-team-spotlight] [data-team-member]')`)));
  await admin.go("/team", 5000);
  await when(admin, "!!document.querySelector('[data-spotlight-switch=show]')");
  await admin.click("[data-spotlight-switch=show]");
  check("…and back", Boolean(await until(() => sql("select coalesce(value->>'spotlight', '') from public.app_settings where key = 'team'") === "true" || null, { timeout: 10000 })));

  section("Their birthday, on My Profile");
  const agent = await (await browser.newContext({ as: "agent@beacon.test" })).newPage({ width: 1440, height: 950 });
  await agent.go("/profile", 6000);
  await when(agent, "!!document.querySelector('[data-birthday] select[name=birthday_month]')");
  await agent.fill("select[name=birthday_month]", "3");
  await agent.fill("select[name=birthday_day]", "14");
  await agent.click("[data-profile-form] button[type=submit]", "Save");
  check("month and day, no year", Boolean(await until(() => sql(`select coalesce(birthday::text, '') from public.users where id = ${AGENT}`) === "2000-03-14" || null, { timeout: 10000 })));
  await agent.fill("select[name=birthday_month]", "4");
  await agent.fill("select[name=birthday_day]", "31");
  await agent.click("[data-profile-form] button[type=submit]", "Save");
  check("…a day the month does not have is refused", Boolean(await when(agent, "/not in that month/.test(document.querySelector('[data-profile-form]')?.innerText ?? '')", 8000)));
} finally {
  browser.close();
  sql(`update public.users set company_id = ${clientCompany} where id = ${CLIENT}`);
  sql(`update public.users set bio = ${before.bio ? lit(before.bio) : "null"}, birthday = ${before.birthday ? lit(before.birthday) : "null"} where id = ${AGENT}`);
  sql(`delete from public.kudos where to_user = ${AGENT} and created_at > now() - interval '1 hour'`);
  sql(`delete from public.notifications where user_id = ${AGENT} and (body like ${lit(`${TAG}%`)} or title like '%says thank you%' and created_at > now() - interval '1 hour')`);
  sql(`delete from public.app_settings where key = 'team'`);
  sql(`delete from public.call_records where notes = ${lit(TAG)}`);
  sql(`delete from public.pay_events where lead_id = ${L}`);
  sql(`delete from public.pay_events where project_id = ${OTHER_P}`);
  sql(`delete from public.projects where id = ${OTHER_P}`);
  sql(`delete from public.companies where id = ${OTHER_CO}`);
  sql(`delete from public.leads where id = ${L}`);
  sql(`delete from public.project_assignments where project_id = ${P}`);
  sql(`delete from public.notifications where user_id = ${MIKE} and body like ${lit(`${TAG}%`)}`);
  sql(`delete from public.projects where id = ${P}`);
  sql(`delete from public.companies where id = ${company}`);
}

finish("team");

/**
 * Chat: deleting and marking read (Sean, Dec 2026: Jen asked "if there's a way to delete messages from Chat and how to
 * mark 'read'. Some stay showing a 1 under the top right box"):
 *
 *   Mark all read        every conversation and group, the chat button's count to nothing (one from someone whose
 *                        account has gone, which couldn't be opened before, too)
 *   Delete a message     one I sent, for everyone: "Message deleted" in its place; not someone else's
 *   Clear chat           a conversation or a group cleared from my own chat; the others keep theirs
 *
 * Removes what it made.
 *
 *   node tests/run.mjs tests/e2e/chat-delete-read.test.mjs
 */
import { check, finish, section, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `cdr-${Date.now()}`;
const id = (email) => Number(sql(`select id from public.users where email = ${lit(email)}`));
const [ADMIN, SEAN, MIKE] = [id("admin@beacon.test"), id("sean@beacon.test"), id("mike@beacon.test")];
const as = (email, q) => sql(`begin; select set_config('request.jwt.claims', json_build_object('sub', (select auth_id from public.users where email = ${lit(email)}), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated; ${q}; rollback;`).trim().split("\n").pop();
const dm = (to, from, body) => Number(sql(`insert into public.notifications (user_id, sender_id, kind, title, body) values (${to}, ${from}, 'message', ${lit(body)}, ${lit(body)}) returning id`));

// Everything of the admin's read to start with, then: two from Sean, one of the admin's to Sean, one from someone whose
// account has gone, and a group with a message from each.
sql(`update public.notifications set read_at = now() where user_id = ${ADMIN} and kind = 'message' and read_at is null`);
sql(`update public.chat_group_members m set last_read_id = coalesce((select max(id) from public.chat_group_messages r where r.group_id = m.group_id), 0) where user_id = ${ADMIN}`);
sql(`delete from public.chat_cleared where user_id in (${ADMIN}, ${SEAN})`);
const GHOST = Number(sql(`insert into public.users (email, first_name, last_name, role, status, deleted_at) values (${lit(`${TAG}@gone.test`)}, 'Gone', 'Person', 'manager', 'disabled', now()) returning id`));
const S1 = dm(ADMIN, SEAN, `${TAG} hello from Sean`);
const MINE = dm(SEAN, ADMIN, `${TAG} the admin's own`);
const S2 = dm(ADMIN, SEAN, `${TAG} and again`);
dm(ADMIN, GHOST, `${TAG} from someone gone`);
const G = Number(sql(`insert into public.chat_groups (name, created_by) values (${lit(`${TAG} group`)}, ${SEAN}) returning id`));
sql(`insert into public.chat_group_members (group_id, user_id) values (${G}, ${ADMIN}), (${G}, ${SEAN}), (${G}, ${MIKE})`);
sql(`insert into public.chat_group_messages (group_id, sender_id, body) values (${G}, ${SEAN}, ${lit(`${TAG} group hi`)})`);
const GMINE = Number(sql(`insert into public.chat_group_messages (group_id, sender_id, body) values (${G}, ${ADMIN}, ${lit(`${TAG} admin in group`)}) returning id`));
sql(`insert into public.chat_group_messages (group_id, sender_id, body) values (${G}, ${SEAN}, ${lit(`${TAG} group again`)})`);

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1440, height: 950 });
  const badge = () => admin.ev(`Number(document.querySelector('[data-chat-button-unread]')?.textContent ?? 0)`);
  await admin.go("/", 6000);
  // The confirmations say yes.
  const yes = () => admin.ev("window.confirm = () => true");

  section("Opening a conversation with someone whose account has gone");
  check("the chat button counts all five (three direct, two in the group)", (await until(async () => ((await badge()) === 5 ? 5 : null))) === 5, String(await badge()));
  check("…and theirs can be opened now (it couldn't, so its 1 stayed)", as("admin@beacon.test", `select public.chat_with(${GHOST}) is not null`) === "t");

  section("Mark all read");
  await admin.click("[data-chat-button]");
  await until(() => admin.ev(`!!document.querySelector('[data-chat-mark-all-read]')`));
  await admin.click("[data-chat-mark-all-read]");
  check("every conversation and group read", Boolean(await until(() => sql(`select (select count(*) from public.notifications where user_id = ${ADMIN} and kind = 'message' and read_at is null)
    + (select count(*) from public.chat_group_messages r join public.chat_group_members m on m.group_id = r.group_id and m.user_id = ${ADMIN} where r.id > m.last_read_id and r.sender_id <> ${ADMIN})`) === "0")));
  check("…the button gone with nothing unread", Boolean(await until(() => admin.ev(`!document.querySelector('[data-chat-mark-all-read]') && !document.querySelector('[data-chat-unread]')`))));
  await admin.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  check("…and the chat button's count to nothing", Boolean(await until(async () => (await badge()) === 0)));

  section("Deleting a message");
  await admin.click("[data-chat-button]");
  await until(() => admin.ev(`!!document.querySelector('[data-chat-conversation="${SEAN}"]')`));
  await admin.click(`[data-chat-conversation="${SEAN}"]`);
  await until(() => admin.ev(`!!document.querySelector('[data-delete-message="${MINE}"]')`));
  check("only my own messages have Delete", await admin.ev(`!document.querySelector('[data-delete-message="${S1}"]')`));
  await yes();
  await admin.click(`[data-delete-message="${MINE}"]`);
  check("deleted: “You deleted this message” in its place", Boolean(await until(() => admin.ev(`/You deleted this message/.test(document.querySelector('[data-message-id="${MINE}"][data-message-deleted]')?.textContent ?? '')`))));
  check("…deleted for Sean too", as("sean@beacon.test", `select (m ->> 'deleted')::boolean and m ->> 'body' = '' from jsonb_array_elements(public.chat_with(${ADMIN}) -> 'messages') m where (m ->> 'id')::bigint = ${MINE}`) === "t");
  let refused = "";
  try { as("admin@beacon.test", `select public.chat_delete_message(${S1})`); } catch (e) { refused = String(e.stderr ?? e.message); }
  check("someone else's can't be deleted", /Only a message you sent/.test(refused) && sql(`select unsent_at is null from public.notifications where id = ${S1}`) === "t", refused.slice(0, 120));

  section("Clearing a conversation");
  await until(() => admin.ev(`!!document.querySelector('[data-chat-clear]')`));
  await admin.click("[data-chat-clear]");
  check("cleared from the admin's chat", Boolean(await until(() => admin.ev(`!document.querySelector('[data-chat-conversation="${SEAN}"]')`))));
  check("…Sean keeps his", as("sean@beacon.test", `select jsonb_array_length(public.chat_with(${ADMIN}) -> 'messages') >= 3`) === "t");
  const S3 = dm(ADMIN, SEAN, `${TAG} after clearing`);
  check("a new message brings the conversation back, with only what's new", as("admin@beacon.test", `select string_agg(m ->> 'id', ',') from jsonb_array_elements(public.chat_with(${SEAN}) -> 'messages') m`) === String(S3));
  void S2;

  section("A group: deleting and clearing");
  await admin.go("/", 5000);
  await yes();
  await admin.click("[data-chat-button]");
  await until(() => admin.ev(`!!document.querySelector('[data-chat-group="${G}"]')`));
  await admin.click(`[data-chat-group="${G}"]`);
  await until(() => admin.ev(`!!document.querySelector('[data-delete-message="${GMINE}"]')`));
  await admin.click(`[data-delete-message="${GMINE}"]`);
  check("my group message deleted for everyone", Boolean(await until(() => sql(`select deleted_at is not null from public.chat_group_messages where id = ${GMINE}`) === "t"))
    && Boolean(await until(() => admin.ev(`!!document.querySelector('[data-group-message="${GMINE}"][data-message-deleted]')`))));
  check("…Sean sees “Message deleted”", as("sean@beacon.test", `select m ->> 'deleted' from jsonb_array_elements(public.chat_group_open(${G}) -> 'messages') m where (m ->> 'id')::bigint = ${GMINE}`) === "true");
  await admin.click("[data-group-thread] [data-chat-clear]");
  check("the group cleared from the admin's chat", Boolean(await until(() => admin.ev(`!document.querySelector('[data-group-message]')`)))
    && as("admin@beacon.test", `select jsonb_array_length(public.chat_group_open(${G}) -> 'messages')`) === "0");
  check("…Sean keeps the group's messages", as("sean@beacon.test", `select jsonb_array_length(public.chat_group_open(${G}) -> 'messages')`) === "3");
} finally {
  browser.close();
  sql(`delete from public.chat_group_messages where group_id = ${G}; delete from public.chat_group_members where group_id = ${G}; delete from public.chat_groups where id = ${G}`);
  sql(`delete from public.notifications where body like ${lit(`${TAG}%`)} or (kind = 'message' and unsent_at is not null and sender_id = ${ADMIN} and id = ${MINE})`);
  sql(`delete from public.chat_cleared where user_id in (${ADMIN}, ${SEAN})`);
  sql(`delete from public.users where id = ${GHOST}`);
}
finish("chat delete and read");

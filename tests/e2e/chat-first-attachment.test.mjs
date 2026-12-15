/**
 * A GIF, voice message or file as the first message to someone (Dec 2026: "I can't send at first": anything but text
 * was refused until they had written back). chat_send_first(), signed in as the people themselves.
 *
 *   node tests/run.mjs tests/e2e/chat-first-attachment.test.mjs
 */
import { check, finish, section } from "../support/assert.mjs";
import { signIn } from "../support/auth.mjs";
import { sql } from "../support/db.mjs";

const SEAN = Number(sql("select id from public.users where email='sean@beacon.test'"));
const CLIENT = Number(sql("select id from public.users where email='client@beacon.test'"));
const GIF = { kind: "gif", url: "https://media.giphy.com/media/abc123/giphy.gif", still: "https://media.giphy.com/media/abc123/giphy_s.gif", width: 200, height: 150, title: "Happy birthday" };
const made = [];
try {
  const admin = await signIn("admin@beacon.test");

  section("A GIF first");
  const { data, error } = await admin.sb.rpc("chat_send_first", { p_to: SEAN, p_body: "", p_attachment: GIF });
  if (data?.id) made.push(data.id);
  check("sent, with nothing written", !error && Number(data?.id) > 0, error?.message);
  const row = data?.id ? sql(`select user_id || '|' || kind || '|' || (attachment->>'kind') || '|' || body from public.notifications where id = ${data.id}`) : "";
  check("…to them, a message carrying the GIF", row === `${SEAN}|message|gif|GIF`, row);

  section("With words too");
  const both = await admin.sb.rpc("chat_send_first", { p_to: SEAN, p_body: "happy birthday!", p_attachment: GIF });
  if (both.data?.id) made.push(both.data.id);
  check("the words as its text", !both.error && sql(`select body from public.notifications where id = ${both.data?.id ?? 0}`) === "happy birthday!", both.error?.message);

  section("Refused");
  const bad = await admin.sb.rpc("chat_send_first", { p_to: SEAN, p_body: "", p_attachment: { ...GIF, url: "https://example.com/x.gif" } });
  check("a GIF from elsewhere", /GIF can't be sent/.test(bad.error?.message ?? ""), bad.error?.message);
  const empty = await admin.sb.rpc("chat_send_first", { p_to: SEAN, p_body: "  ", p_attachment: null });
  check("nothing at all", /Write a message first/.test(empty.error?.message ?? ""), empty.error?.message);
  const client = await signIn("client@beacon.test");
  const theirs = await client.sb.rpc("chat_send_first", { p_to: SEAN, p_body: "", p_attachment: GIF });
  check("a client starting one (as the composer has it)", /administrators and account managers/.test(theirs.error?.message ?? ""), theirs.error?.message);
  check("…nothing sent from them", sql(`select count(*) from public.notifications where sender_id = ${CLIENT} and created_at > now() - interval '1 minute'`) === "0");
} finally {
  if (made.length) sql(`delete from public.notifications where id in (${made.join(",")})`);
}

finish("chat first attachment");

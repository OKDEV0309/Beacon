/**
 * The phone and the chat in the top bar, a small button each (Sean, Dec 2026: the hover button at the bottom right took
 * too many steps); the chat opens every conversation and group in a large window, where a new one can be started and
 * an old one answered.
 *
 * Puts back what it changed.
 *
 *   node tests/run.mjs tests/e2e/topbar-chat.test.mjs
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { signIn } from "../support/auth.mjs";
import { sql, lit } from "../support/db.mjs";
import { onSameProject } from "../support/fixtures.mjs";
import { launchBrowser } from "../support/browser.mjs";

const id = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const AGENT = id("agent@beacon.test");
const SEAN = id("sean@beacon.test");
const AGENT_NAME = sql(`select first_name || ' ' || last_name from public.users where id = ${AGENT}`);
const restore = onSameProject(SEAN, AGENT);
const clear = () => sql("delete from public.notifications where body like 'dock-test%'; delete from public.chat_groups where name like 'Dock test%'");
// A conversation that is new to this test: none between them to begin with.
const earlier = sql(`select count(*) from public.notifications where kind = 'message' and ((user_id = ${SEAN} and sender_id = ${AGENT}) or (user_id = ${AGENT} and sender_id = ${SEAN}))`);
clear();

// Open the chat window from the top bar.
const openChat = async (page) => {
  await until(() => page.ev(`!!document.querySelector('[data-topbar-title]') && !!document.querySelector('[data-chat-button]')`));
  await page.click("[data-chat-button]");
  return until(() => page.ev(`!!document.querySelector('[data-chat-window]')`));
};

const browser = await launchBrowser();
try {
  const sean = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1440, height: 900 });
  await sean.go("/", 5000);

  section("In the top bar");
  check("a chat button and a phone button, one click each", Boolean(await until(() => sean.ev(`(() => {
    const bar = document.querySelector('[data-topbar-title]')?.closest('header') ?? document.body; const c = document.querySelector('[data-chat-button]'); const p = document.querySelector('[data-phone-button]');
    return c && p && c.getBoundingClientRect().top < 80 && p.getBoundingClientRect().top < 80; })()`), { timeout: 10000 })));
  check("…and nothing at the bottom right any more", await sean.ev(`!document.querySelector('[data-quick-button], [data-quick-dock]')`));

  section("Told, not asking");
  // The live feed (websocket) in place of asking every few seconds: a page left alone sends the database nothing.
  await sleep(3000); // what the page reads on opening, done
  const rest = () => sean.ev(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/rest/v1/')).length`);
  const r0 = await rest();
  await sleep(12000);
  const r1 = await rest();
  check("a page left alone for 12 seconds asks the database nothing", r1 - r0 === 0, `${r1 - r0} requests`);

  section("The chat window");
  await openChat(sean);
  check("the chat opens in a large window", Boolean(await until(() => sean.ev(`(() => { const r = document.querySelector('[data-chat-window]')?.getBoundingClientRect(); return r && r.width > 900 && r.height > 380; })()`))));
  await until(() => sean.ev(`!!document.querySelector('[data-chat-new]')`)); // once the list is in
  await sean.click("[data-chat-new]");
  await until(() => sean.ev(`!!document.querySelector('[data-chat-person]')`));
  await sean.fill("[data-chat-find]", AGENT_NAME.split(" ")[0]);
  check("New chat finds someone to write to", Boolean(await until(() => sean.ev(`!!document.querySelector('[data-chat-person="${AGENT}"]')`))));
  await sean.click(`[data-chat-person="${AGENT}"]`);
  check("…and opens a conversation with them", Boolean(await until(() => sean.ev(`document.querySelector('[data-chat-with]')?.textContent === ${JSON.stringify(AGENT_NAME)} && !!document.querySelector('[data-chat-window] textarea[name="body"]')`))));
  // A click outside it, a conversation open (Dec 2026: "there is no response… add an effect such as a vibration"): it stays, and shakes.
  await sean.ev(`void (window.__shakes = 0, (() => {
    const el = document.querySelector('[data-chat-window]'); const animate = el.animate.bind(el);
    el.animate = (frames, opts) => { if (frames.some((f) => f.translate && f.translate !== '0 0')) window.__shakes += 1; return animate(frames, opts); };
  })())`);
  for (const type of ["mousePressed", "mouseReleased"]) await sean.send("Input.dispatchMouseEvent", { type, x: 20, y: 450, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
  await sleep(200);
  check("a click outside: the window stays open, and shakes", (await sean.ev(`!!document.querySelector('[data-chat-window]')`)) && (await sean.ev("window.__shakes")) === 1,
    String(await sean.ev("window.__shakes")));
  const box = () => sean.ev(`(() => { const t = document.querySelector('[data-chat-window] textarea[name="body"]'); return { h: Math.round(t.getBoundingClientRect().height), scrolls: t.scrollHeight > t.clientHeight + 2 }; })()`);
  const empty = await box();
  await sean.fill('[data-chat-window] textarea[name="body"]', "dock-test a long one\n" + "more words on another line\n".repeat(4));
  await sleep(100);
  const longer = await box();
  check("the reply box grows with a long message", longer.h > empty.h + 40 && !longer.scrolls, `${empty.h}px → ${longer.h}px`);
  await sean.fill('[data-chat-window] textarea[name="body"]', "dock-test a very long one\n" + "more words on another line\n".repeat(30));
  await sleep(100);
  const longest = await box();
  check("…up to 12rem, then it scrolls", longest.h <= 193 && longest.h >= longer.h && longest.scrolls, `${longest.h}px`);
  await sean.fill('[data-chat-window] textarea[name="body"]', "dock-test First one from the chat window");
  await sean.key("Enter");
  check("the first message goes as a direct message", Boolean(await until(() => sql(`select count(*) from public.notifications where user_id = ${AGENT} and sender_id = ${SEAN} and kind = 'message' and body = 'dock-test First one from the chat window'`) === "1")),
    earlier === "0" ? "" : `(they had ${earlier} messages before)`);
  check("…and shows in the conversation", Boolean(await until(() => sean.ev(`document.querySelector('[data-chat-window] [role=log]')?.innerText.includes('First one from the chat window')`))));
  check("…and back to its size once sent", (await box()).h <= empty.h + 2);
  check("…with one tick for sent", Boolean(await until(() => sean.ev(`!!document.querySelector('[data-chat-window] [data-message-status="sent"] svg')`))));
  // Dec 2026: a first message showed its words twice (its title, the same words, shown as a subject over them).
  const shown = await sean.ev(`document.querySelector('[data-chat-window] [role=log]')?.innerText.split('First one from the chat window').length - 1`);
  check("…its words shown once, not twice", shown === 1, String(shown));

  section("The other side");
  const agent = await (await browser.newContext({ as: "agent@beacon.test" })).newPage({ width: 1440, height: 900 });
  await agent.go("/", 5000);
  check("their chat button counts the message, on a badge of its own", Boolean(await until(() => agent.ev(`Number(document.querySelector('[data-chat-button-unread]')?.textContent) >= 1`))));
  await openChat(agent);
  check("the conversation is in their list, unread", Boolean(await until(() => agent.ev(`!!document.querySelector('[data-chat-conversation="${SEAN}"] [data-chat-unread]')`))));
  await agent.click(`[data-chat-conversation="${SEAN}"]`);
  check("opening it shows the message", Boolean(await until(() => agent.ev(`document.querySelector('[data-chat-window] [role=log]')?.innerText.includes('First one from the chat window')`))));
  check("…and reads it", Boolean(await until(() => sql(`select read_at is not null from public.notifications where user_id = ${AGENT} and body = 'dock-test First one from the chat window'`) === "t")));
  check("…which the sender sees as two ticks, without reloading", Boolean(await until(() => sean.ev(`!!document.querySelector('[data-chat-window] [data-message-status="seen"]')`), { timeout: 8000 })));
  await agent.fill('[data-chat-window] textarea[name="body"]', "dock-test Got it, thanks");
  await agent.key("Enter");
  check("their answer goes as a reply", Boolean(await until(() => sql(`select count(*) from public.notifications where user_id = ${SEAN} and sender_id = ${AGENT} and reply_to is not null and body = 'dock-test Got it, thanks'`) === "1")));
  check("…and comes up in the first window by itself", Boolean(await until(() => sean.ev(`document.querySelector('[data-chat-window] [role=log]')?.innerText.includes('Got it, thanks')`), { timeout: 12000 })));

  section("Names only");
  const header = await sean.ev(`document.querySelector('[data-chat-with]').parentElement.innerText`);
  check("no role by the name in the conversation", header.includes(AGENT_NAME) && !/\b(admin|administrator|manager|agent|client)\b/i.test(header), header);
  await sean.click("[data-chat-new]");
  await until(() => sean.ev(`!!document.querySelector('[data-chat-person]')`));
  check("…nor in the list of people", !/\b(admin|administrator|manager|agent|client)\b/i.test(await sean.ev(`[...document.querySelectorAll('[data-chat-person]')].map((b) => b.innerText).join(' ')`)));

  section("Group chat");
  const MIKE = id("mike@beacon.test");
  const ADMIN = id("admin@beacon.test");
  await sean.click("[data-chat-back]");
  await sean.click("[data-chat-new-group]");
  check("New group asks for a name and people", Boolean(await until(() => sean.ev(`!!document.querySelector('[data-group-name-input]') && !!document.querySelector('[data-chat-person]')`))));
  await sean.fill("[data-group-name-input]", "Dock test team");
  await sean.fill("[data-chat-find]", "");
  await until(() => sean.ev(`!!document.querySelector('[data-chat-person="${MIKE}"]') && !!document.querySelector('[data-chat-person="${ADMIN}"]')`));
  await sean.click(`[data-chat-person="${MIKE}"]`);
  check("…one picked isn't enough", await sean.ev(`document.querySelector('[data-group-create]').disabled`));
  await sean.click(`[data-chat-person="${ADMIN}"]`);
  await sean.click("[data-group-create]");
  check("the group is made, with the three of them", Boolean(await until(() => sql(`select count(*) from public.chat_group_members m join public.chat_groups g on g.id = m.group_id where g.name = 'Dock test team' and m.user_id in (${SEAN}, ${MIKE}, ${ADMIN})`) === "3")));
  check("…and opens", Boolean(await until(() => sean.ev(`document.querySelector('[data-group-name]')?.textContent === 'Dock test team'`))));
  await sean.fill('[data-group-thread] textarea[name="body"]', "dock-test Hello team");
  await sean.key("Enter");
  check("a message to the group", Boolean(await until(() => sql(`select count(*) from public.chat_group_messages where body = 'dock-test Hello team'`) === "1")));
  const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage({ width: 1440, height: 900 });
  await mike.go("/", 5000);
  check("someone in it sees a dot on the chat button", Boolean(await until(() => mike.ev(`!!document.querySelector('[data-chat-button-unread]')`))));
  await openChat(mike);
  const GROUP = sql("select id from public.chat_groups where name = 'Dock test team'");
  check("…the group in their list, unread", Boolean(await until(() => mike.ev(`!!document.querySelector('[data-chat-group="${GROUP}"] [data-chat-unread]')`))));
  await mike.click(`[data-chat-group="${GROUP}"]`);
  check("…its message, with who wrote it", Boolean(await until(() => mike.ev(`(document.querySelector('[data-group-thread] [role=log]')?.innerText ?? '').includes('Hello team') && document.querySelector('[data-group-thread] [role=log]').innerText.includes('Sean')`))));
  await mike.fill('[data-group-thread] textarea[name="body"]', "dock-test Morning all");
  await mike.key("Enter");
  check("their answer comes up for the others by itself", Boolean(await until(() => sean.ev(`document.querySelector('[data-group-thread] [role=log]')?.innerText.includes('Morning all')`), { timeout: 12000 })));
  check("…no adding people for someone who didn't start it", !(await mike.ev(`!!document.querySelector('[data-group-add]')`)));
  // Sean, Dec 2026: "X is not in line" with the group's buttons.
  const line = await sean.ev(`(() => {
    const r = (el) => el.getBoundingClientRect();
    const x = r(document.querySelector('[data-chat-window] [data-dialog-close]')), b = r(document.querySelector('[data-group-leave]'));
    return { gap: Math.round(x.left - b.right), off: Math.abs((x.top + x.bottom) / 2 - (b.top + b.bottom) / 2), size: Math.round(x.height) };
  })()`);
  check("the window's × in line with the group's buttons, as big, not touching them", line.off <= 1 && line.size === 36 && line.gap >= 8, JSON.stringify(line));
  check("emoji and GIF buttons in a group too", await sean.ev(`!!document.querySelector('[data-group-thread] [data-emoji-open]') && !!document.querySelector('[data-group-thread] [data-gif-open]')`));
  const mikeApi = await signIn("mike@beacon.test");
  const { error: gifErr } = await mikeApi.sb.rpc("chat_group_send", { p_group: Number(GROUP), p_body: "", p_attachment: { kind: "gif", url: "https://media.giphy.com/media/dock-test/giphy.gif", width: 200, height: 150, title: "dock-test" } });
  check("a GIF sent to the group", !gifErr, gifErr?.message);
  check("…shown in the group", Boolean(await until(() => sean.ev(`!!document.querySelector('[data-group-thread] img[data-gif-message][src*="dock-test"]')`), { timeout: 12000 })));
  const { error: badErr } = await mikeApi.sb.rpc("chat_group_send", { p_group: Number(GROUP), p_body: "", p_attachment: { kind: "gif", url: "https://example.com/x.gif" } });
  check("…but only from GIPHY", /can't be sent/i.test(badErr?.message ?? ""), badErr?.message);

  // Always its full size (Dec 2026: "Sometimes the chat window appears larger, and at other times it appears smaller…
  // keep it fixed at the large size"): min(88% of the screen, 52rem), however long the conversation.
  section("The window stays its full size, the messages scrolling");
  const tall = () => sean.ev(`Math.round(document.querySelector('[data-chat-window]').getBoundingClientRect().height)`);
  const full = Math.round(Math.min(900 * 0.88, 52 * 16));
  const before = await tall();
  check("full size with a few messages", Math.abs(before - full) <= 2, `${before}px, want ${full}px`);
  sql(`insert into public.chat_group_messages (group_id, sender_id, body) select ${GROUP}, ${MIKE}, 'dock-test line ' || g from generate_series(1, 60) g`);
  await until(() => sean.ev(`(document.querySelector('[data-group-thread] [role=log]')?.innerText ?? '').includes('dock-test line 60')`), { timeout: 12000 });
  await sleep(300);
  const most = await tall();
  check("…the same with many, the messages scrolling", most === before
    && (await sean.ev(`(() => { const l = document.querySelector('[data-group-thread] [role=log]'); return l.scrollHeight > l.clientHeight + 50; })()`)), `${before}px → ${most}px`);

  section("No phone for a client");
  const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage({ width: 1440, height: 900 });
  await client.go("/", 5000);
  check("the chat button only", Boolean(await until(() => client.ev(`!!document.querySelector('[data-chat-button]')`)))
    && !(await client.ev(`!!document.querySelector('[data-phone-button]')`)));

  section("On a phone");
  const small = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 390, height: 844 });
  await small.go("/", 5000);
  await until(() => small.ev(`!!document.querySelector('[data-chat-button]')`));
  const over = await small.ev("document.documentElement.scrollWidth - document.documentElement.clientWidth");
  check("both buttons fit the top bar, no sideways scrolling", over <= 0 && (await small.ev(`(() => { const r = document.querySelector('[data-chat-button]').getBoundingClientRect(); return r.right <= innerWidth && r.width > 0; })()`)), `overflow ${over}px`);
} finally {
  restore("dock-test");
  clear();
  browser.close();
}

finish("top bar chat");

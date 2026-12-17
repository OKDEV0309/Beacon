/**
 * Files in chat (Sean, Dec 2026: "can the chat section support attaching files? … a group chat to Jen & David … with a
 * short screen recording"): a picture, a PDF or a video, in a group chat or a direct message; seen by the people in
 * that conversation only. Attached with the paperclip, shown in the conversation.
 *
 * Puts back what it changed.
 *
 *   node tests/run.mjs tests/e2e/chat-files.test.mjs
 */
import path from "node:path";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { check, finish, section, until } from "../support/assert.mjs";
import { adminClient, signIn } from "../support/auth.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `Files test ${Date.now()}`;
const id = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const SEAN = id("sean@beacon.test");
const MIKE = id("mike@beacon.test");
const GROUP = Number(sql(`insert into public.chat_groups (name, created_by) values (${lit(TAG)}, ${SEAN}) returning id`));
sql(`insert into public.chat_group_members (group_id, user_id) values (${GROUP}, ${SEAN}), (${GROUP}, ${MIKE})`);
// A one-pixel PNG, and a small PDF.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const uploaded = [];

const seanApi = await signIn("sean@beacon.test");
const mikeApi = await signIn("mike@beacon.test");
const agentApi = await signIn("agent@beacon.test");
const login = async (api) => (await api.sb.auth.getUser()).data.user.id;
const upload = async (api, name, bytes, type) => {
  const p = `files/${await login(api)}/${crypto.randomUUID()}/${name}`;
  const { error } = await api.sb.storage.from("chat-files").upload(p, bytes, { contentType: type });
  if (!error) uploaded.push(p);
  return { path: p, error };
};
const canOpen = async (api, p) => !(await api.sb.storage.from("chat-files").createSignedUrl(p, 60)).error;

const browser = await launchBrowser();
try {
  section("A group chat");
  const pdf = await upload(seanApi, "how-to.pdf", PDF, "application/pdf");
  check("a file goes in the sender's own folder", !pdf.error, pdf.error?.message);
  const { error: sendErr, data: sent } = await seanApi.sb.rpc("chat_group_send", { p_group: GROUP, p_body: "", p_attachment: { kind: "file", path: pdf.path, name: "how-to.pdf", size: PDF.length, type: "application/pdf" } });
  check("…and is sent to the group", !sendErr && sent?.attachment?.kind === "file" && sent.attachment.name === "how-to.pdf", sendErr?.message ?? JSON.stringify(sent));
  check("someone in the group can open it", await canOpen(mikeApi, pdf.path));
  check("…someone not in it can't", !(await canOpen(agentApi, pdf.path)));
  const theirs = await upload(mikeApi, "theirs.pdf", PDF, "application/pdf");
  const { error: stolen } = await seanApi.sb.rpc("chat_group_send", { p_group: GROUP, p_body: "", p_attachment: { kind: "file", path: theirs.path, name: "theirs.pdf" } });
  check("…nor send a file someone else uploaded", /didn't upload/i.test(stolen?.message ?? ""), stolen?.message);
  const { error: inOthers } = await seanApi.sb.storage.from("chat-files").upload(`files/${await login(mikeApi)}/${crypto.randomUUID()}/x.pdf`, PDF, { contentType: "application/pdf" });
  check("…nor upload into someone else's folder", Boolean(inOthers), "uploaded");
  const { error: exe } = await seanApi.sb.storage.from("chat-files").upload(`files/${await login(seanApi)}/${crypto.randomUUID()}/run.exe`, PDF, { contentType: "application/x-msdownload" });
  check("…nor a kind of file not allowed", Boolean(exe), "uploaded");
  check("the group list says what it was", Boolean(await (async () => {
    const { data } = await mikeApi.sb.rpc("chat_groups");
    return (data ?? []).find((g) => g.group.id === GROUP)?.last?.body === "📎 how-to.pdf";
  })()));

  section("A direct message");
  sql(`insert into public.notifications (user_id, sender_id, batch_id, kind, title, body) values (${SEAN}, ${MIKE}, gen_random_uuid(), 'message', ${lit(TAG)}, ${lit(`${TAG} hi`)})`);
  const note = Number(sql(`select id from public.notifications where user_id = ${SEAN} and title = ${lit(TAG)}`));
  const png = await upload(seanApi, "screen.png", PNG, "image/png");
  const { error: dmErr, data: dm } = await seanApi.sb.rpc("reply_to_notification", { p_id: note, p_body: "", p_quote: null, p_attachment: { kind: "file", path: png.path, name: "screen.png", size: PNG.length, type: "image/png" } });
  check("a picture sent as a reply", !dmErr && dm?.attachment?.kind === "file", dmErr?.message ?? JSON.stringify(dm));
  check("…saying what it is where it has no words", sql(`select body from public.notifications where reply_to = ${note}`) === "📎 screen.png");
  check("…the other person can open it", await canOpen(mikeApi, png.path));
  check("…nobody else can", !(await canOpen(agentApi, png.path)));

  section("In the chat window");
  const page = await (await browser.newContext({ as: "mike@beacon.test" })).newPage({ width: 1440, height: 900 });
  await page.go("/", 5000);
  await until(() => page.ev(`!!document.querySelector('[data-chat-button]')`));
  await page.click("[data-chat-button]");
  await until(() => page.ev(`!!document.querySelector('[data-chat-window]')`));
  await until(() => page.ev(`!!document.querySelector('[data-chat-back]')`), { timeout: 3000 });
  await page.click("[data-chat-back]");
  await until(() => page.ev(`!!document.querySelector('[data-chat-group="${GROUP}"]')`));
  await page.click(`[data-chat-group="${GROUP}"]`);
  check("the file shows in the group, to download", Boolean(await until(() => page.ev(`(document.querySelector('[data-group-thread] [data-chat-file="file"]')?.textContent ?? '').includes('how-to.pdf')`))));
  check("a paperclip to attach one", await page.ev(`!!document.querySelector('[data-group-thread] [data-chat-attach]')`));
  const dir = mkdtempSync(path.join(tmpdir(), "chat-files-"));
  const shot = path.join(dir, "shot.png");
  writeFileSync(shot, PNG);
  const { root } = await page.send("DOM.getDocument");
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-group-thread] [data-chat-file-input]" });
  await page.send("DOM.setFileInputFiles", { nodeId, files: [shot] });
  check("a picture attached there is sent", Boolean(await until(() => sql(`select count(*) from public.chat_group_messages where group_id = ${GROUP} and attachment ->> 'name' = 'shot.png'`) === "1", { timeout: 12000 })));
  check("…and shown as a picture", Boolean(await until(() => page.ev(`!!document.querySelector('[data-group-thread] [data-chat-file="image"] img')`), { timeout: 12000 })));
  const p = sql(`select attachment ->> 'path' from public.chat_group_messages where group_id = ${GROUP} and attachment ->> 'name' = 'shot.png'`);
  if (p) uploaded.push(p);

  // Sean (Dec 2026): "it won't let me attach screenshot images or screen recording video files … from my Mac". A Mac's
  // browser can leave a file's type blank; storage goes by it. And a screenshot copied, or dragged from its thumbnail.
  section("From a Mac: pasted, dropped, the type left blank");
  const box = "[data-group-thread] form textarea";
  const sentNamed = (name) => until(() => sql(`select attachment ->> 'type' from public.chat_group_messages where group_id = ${GROUP} and attachment ->> 'name' = ${lit(name)}`) || null, { timeout: 12000 });
  await page.ev(`(() => { const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array([0, 0, 0, 20])], 'Screen Recording 2026-12-16 at 10.42.15 AM.mov', { type: '' }));
    document.querySelector(${JSON.stringify(box)}).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
  const mov = await sentNamed("Screen Recording 2026-12-16 at 10.42.15 AM.mov");
  check("a screen recording pasted in, its type left blank: sent, as a video", mov === "video/quicktime", mov);
  await page.ev(`(() => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(${JSON.stringify(PNG.toString("base64"))}), (c) => c.charCodeAt(0))], 'Screenshot 2026-12-16 at 10.43.01 AM.png', { type: 'application/octet-stream' }));
    document.querySelector(${JSON.stringify(box)}).dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
  const dropped = await sentNamed("Screenshot 2026-12-16 at 10.43.01 AM.png");
  check("a screenshot dropped on the message box, typed generically: sent, as a picture", dropped === "image/png", dropped);
  for (const name of ["Screen Recording 2026-12-16 at 10.42.15 AM.mov", "Screenshot 2026-12-16 at 10.43.01 AM.png"]) {
    const q = sql(`select attachment ->> 'path' from public.chat_group_messages where group_id = ${GROUP} and attachment ->> 'name' = ${lit(name)}`);
    if (q) uploaded.push(q);
  }
  const typed = await page.ev(`document.querySelector(${JSON.stringify(box)}).value`);
  check("…nothing typed into the message box by either", typed === "", JSON.stringify(typed));
} finally {
  browser.close();
  sql(`delete from public.notifications where title = ${lit(TAG)} or reply_to in (select id from public.notifications where title = ${lit(TAG)})`);
  sql(`delete from public.chat_groups where id = ${GROUP}`);
  if (uploaded.length) await adminClient().storage.from("chat-files").remove(uploaded);
}

finish("chat files");

/**
 * Training (Sean, Dec 2026): how-to videos by category. An administrator adds one (the video and a thumbnail
 * uploaded from the browser; with no picture chosen, a still from the video), drags them into order and into
 * another category (by mouse, and by the keyboard), moves and renames a category, hides and shows one, and removes
 * one with its files. A client sees the shown ones for clients, in that order, and nothing to change.
 *
 *   npm run test:e2e
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { launchBrowser } from "../support/browser.mjs";
import { lit, sql } from "../support/db.mjs";

const TAG = `E2E-${Date.now()}`;
const A = `${TAG} Basics`, B = `${TAG} Extras`;
const ids = {};
const add = (key, title, category, audiences, published = true) => {
  ids[key] = Number(sql(`insert into public.training_videos (title, category, audiences, published, video_path, sort_order)
    values (${lit(`${TAG} ${title}`)}, ${lit(category)}, '{${audiences}}', ${published}, ${lit(`videos/00000000-0000-0000-0000-00000000000${Object.keys(ids).length}/${key}.mp4`)},
    (select coalesce(max(sort_order), 0) + 10 from public.training_videos)) returning id`).split("\n")[0]);
};
// Ours, first to last as the database orders them: [{ key, category }].
const ourOrder = () => sql(`select id, category from public.training_videos where title like ${lit(`${TAG}%`)} order by sort_order, id`)
  .split("\n").filter(Boolean).map((l) => { const [id, category] = l.split("|"); return { key: Object.keys(ids).find((k) => ids[k] === Number(id)) ?? id, category }; });
const keys = () => ourOrder().map((o) => o.key).join(",");
const cleanup = () => sql(`delete from public.training_videos where title like ${lit(`${TAG}%`)} or category like 'E2E-%'`);

add("one", "One", A, "client,manager");
add("two", "Two", A, "client");
add("three", "Three", B, "manager");
add("hid", "Hidden", A, "client", false);

// A short video to upload.
const dir = mkdtempSync(join(tmpdir(), "training-e2e-"));
const CLIP = join(dir, "clip.mp4");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24", "-t", "3", "-pix_fmt", "yuv420p", CLIP]);

const browser = await launchBrowser();
// A real mouse drag from the middle of one element to another, in steps (pointer events, as a person's).
const drag = async (page, from, to) => {
  const at = (sel) => page.ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const a = await at(from);
  if (!a) return false;
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x, y: a.y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: a.x, y: a.y, button: "left", buttons: 1, clickCount: 1 });
  const b = await page.ev(`(() => { const r = document.querySelector(${JSON.stringify(to)})?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
  if (!b) return false;
  for (let i = 1; i <= 12; i++) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x + ((b.x - a.x) * i) / 12, y: a.y + ((b.y - a.y) * i) / 12, button: "left", buttons: 1 });
    await sleep(30);
  }
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", buttons: 0, clickCount: 1 });
  return true;
};
const pressKey = async (page, key) => {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key });
};
// Ours as the page shows them, first to last: "one,two,…".
const shownOrder = async (page) => {
  const name = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
  const onPage = await page.ev("[...document.querySelectorAll('[data-training-video]')].map((e) => +e.dataset.trainingVideo)");
  return (onPage ?? []).filter((id) => name[id]).map((id) => name[id]).join(",");
};

try {
  const page = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1440, height: 950 });
  await page.go("/training", 4500);

  section("An administrator's library");
  check("every video, the hidden one marked", (await shownOrder(page)) === "one,two,hid,three"
    && (await page.ev(`!!document.querySelector('[data-training-video="${ids.hid}"] [data-training-hidden-badge]')`)), await shownOrder(page));
  check("each with a drag handle, Edit, Hide or Show, and Remove", (await page.ev(`['handle','edit','toggle','remove'].every((k) => document.querySelector('[data-training-' + k + '="${ids.one}"]'))`)));
  check("Training is in the menu", await page.ev(`!!document.querySelector('nav a[href="/training"], aside a[href="/training"]')`));

  section("Dragged into order");
  await drag(page, `[data-training-handle="${ids.two}"]`, `[data-training-video="${ids.one}"]`);
  check("Two dragged before One: saved", Boolean(await until(() => keys().startsWith("two,one"), { timeout: 6000 })), keys());
  await page.go("/training", 3500);
  check("…and still so after a reload", (await shownOrder(page)).startsWith("two,one"), await shownOrder(page));

  section("Dragged into another category");
  await drag(page, `[data-training-handle="${ids.one}"]`, `[data-training-video="${ids.three}"]`);
  const moved = await until(() => ourOrder().find((o) => o.key === "one")?.category === B, { timeout: 6000 });
  check("One dropped on Three: now in Extras, before Three", Boolean(moved) && keys().endsWith("one,three"), JSON.stringify(ourOrder()));

  section("By the keyboard");
  await page.go("/training", 3500);
  await page.ev(`document.querySelector('[data-training-handle="${ids.two}"]').focus(); true`);
  await pressKey(page, "ArrowRight");
  check("→ on Two's handle: one place later (after Hidden)", Boolean(await until(() => keys().startsWith("hid,two"), { timeout: 6000 })), keys());
  check("…told to a screen reader", /Two: 2 of 2/.test(await page.ev("document.querySelector('[data-training-said]').textContent")),
    await page.ev("document.querySelector('[data-training-said]').textContent"));

  section("A whole category moved and renamed");
  await page.go("/training", 3500);
  await page.ev(`document.querySelector('[data-training-cat-up="${B}"]').click(); true`);
  check("Extras moved up: before Basics", Boolean(await until(() => ourOrder()[0]?.category === B, { timeout: 6000 })), JSON.stringify(ourOrder()));
  await page.go("/training", 3500);
  await page.ev(`document.querySelector('[data-training-cat-rename="${B}"]').click(); true`);
  await sleep(200);
  await page.fill("[data-training-rename-input]", `${TAG} Advanced`);
  await page.key("Enter");
  check("Extras renamed: every video in it", Boolean(await until(() => ourOrder().filter((o) => o.category === `${TAG} Advanced`).length === 2, { timeout: 6000 })), JSON.stringify(ourOrder()));

  section("Hidden and shown");
  await page.go("/training", 3500);
  await page.ev(`document.querySelector('[data-training-toggle="${ids.hid}"]').click(); true`);
  check("Show: it's shown", Boolean(await until(() => sql(`select published from public.training_videos where id = ${ids.hid}`) === "t", { timeout: 6000 })));
  await page.go("/training", 3000);
  await page.ev(`document.querySelector('[data-training-toggle="${ids.hid}"]').click(); true`);
  check("Hide: hidden again", Boolean(await until(() => sql(`select published from public.training_videos where id = ${ids.hid}`) === "f", { timeout: 6000 })));

  section("Added from the browser");
  await page.go("/training", 3500);
  await page.ev("document.querySelector('[data-training-add]').click(); true");
  await until(() => page.ev("!!document.querySelector('[data-training-form]')"));
  check("no number to type for the order: it's dragged", !(await page.ev("!!document.querySelector('[data-training-order], [name=sort_order]')")));
  await page.fill("[data-training-title]", `${TAG} Uploaded`);
  await page.fill("[data-training-category]", A);
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-training-video-file]" });
  await page.send("DOM.setFileInputFiles", { nodeId, files: [CLIP] });
  check("the video read: its length, and a still from it as the thumbnail",
    Boolean(await until(() => page.ev("/0:03/.test(document.querySelector('[data-training-form]').innerText) && !!document.querySelector('[data-training-thumb-preview] img')"), { timeout: 10000 })));
  await page.ev("document.querySelector('[data-training-save]').click(); true");
  const row = await until(() => sql(`select id || '|' || video_path || '|' || coalesce(thumbnail_path, '') || '|' || coalesce(seconds::text, '') || '|' || category from public.training_videos where title = ${lit(`${TAG} Uploaded`)}`), { timeout: 20000 });
  const [newId, videoPath, thumbPath, seconds] = (row || "").split("|");
  check("saved, with the video, a thumbnail and its length", Boolean(newId) && /^videos\//.test(videoPath) && /^thumbs\//.test(thumbPath) && seconds === "3", row);
  check("…both files in the bucket", sql(`select count(*) from storage.objects where bucket_id = 'training' and name in (${lit(videoPath)}, ${lit(thumbPath)})`) === "2");
  check("…at the end of its category", keys().split(",").slice(-1)[0] === newId || ourOrder().filter((o) => o.category === A).slice(-1)[0]?.key === newId, keys());

  section("Played");
  await page.go(`/training/${newId}`, 4000);
  check("its page plays it, with its thumbnail as the poster",
    Boolean(await page.ev("(() => { const v = document.querySelector('[data-training-player]'); return v && /training\\/videos/.test(v.src) && /training\\/thumbs/.test(v.poster); })()")));
  check("…an administrator can edit it there", await page.ev(`!!document.querySelector('[data-training-edit="${newId}"]')`));
  check("…not streamed yet: the MP4 plays", (await page.ev("document.querySelector('[data-training-player]')?.dataset.trainingMode")) === "file");

  section("Removed, with its files");
  await page.go("/training", 3500);
  await page.ev(`document.querySelector('[data-training-remove="${newId}"]').click(); true`);
  await sleep(400);
  await page.click("[role=alertdialog] button, [role=dialog] button", "Remove");
  check("the video is gone", Boolean(await until(() => sql(`select count(*) from public.training_videos where id = ${Number(newId)}`) === "0", { timeout: 8000 })));
  check("…and its files", Boolean(await until(() => sql(`select count(*) from storage.objects where bucket_id = 'training' and name in (${lit(videoPath)}, ${lit(thumbPath)})`) === "0", { timeout: 8000 })));

  section("A client");
  const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage({ width: 1440, height: 950 });
  await client.go("/training", 4500);
  check("the shown videos for clients only, in the order arranged (not the hidden one, nor the managers')",
    (await shownOrder(client)) === "one,two", await shownOrder(client));
  check("nothing to add, move, hide or remove", await client.ev("!document.querySelector('[data-training-add], [data-training-handle], [data-training-toggle], [data-training-remove], [data-training-edit], [data-training-cat-up]')"));
  await client.go(`/training/${ids.three}`, 3000);
  check("a managers' video: not found", /not found|404|could not be found/i.test(await client.text()));
  await client.go(`/training/${ids.hid}`, 3000);
  check("a hidden one: not found", /not found|404|could not be found/i.test(await client.text()));

  // A streamed one (scripts/stream-training.mjs made its pieces): one of the videos already in Training.
  const streamed = sql(`select id || '|' || stream_path from public.training_videos where stream_path is not null and published
    and 'client' = any (audiences) and title not like 'E2E-%' order by sort_order limit 1`);
  if (!streamed) check("a streamed video to play (run scripts/stream-training.mjs on the local videos first)", false);
  else {
    section("Streamed");
    const [sid, spath] = streamed.split("|");
    await client.go(`/training/${sid}`, 4000);
    const pieces = () => client.ev("performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\\.ts\\?|\\.m3u8/.test(n))");
    check("the player is set to stream it", (await client.ev("document.querySelector('[data-training-player]')?.dataset.trainingMode")) === "stream");
    check("…nothing of the video fetched before Play (only the stream's lists, if that)", !(await pieces()).some((n) => /\.ts\?/.test(n)), JSON.stringify(await pieces()));
    await client.ev("(() => { const v = document.querySelector('[data-training-player]'); v.muted = true; v.play().catch(() => {}); return true; })()");
    const fetched = await until(async () => { const p = await pieces(); return p.some((n) => /\.ts\?/.test(n)) ? p : null; }, { timeout: 15000 });
    check("Play: its lists from the app, its pieces straight from storage", Boolean(fetched) && fetched.some((n) => /\/api\/training\/\d+\/stream\/master\.m3u8$/.test(n))
      && fetched.filter((n) => /\.ts\?/.test(n)).every((n) => /\/storage\/v1\/object\/sign\/training\/streams\//.test(n)), JSON.stringify(fetched));
    const sizes = await client.ev(`fetch('/api/training/${sid}/stream/master.m3u8').then((r) => r.text())`);
    check("…in three sizes", ["480.m3u8", "720.m3u8", "1080.m3u8"].every((n) => sizes.includes(n)), sizes);
    const list = await client.ev(`fetch('/api/training/${sid}/stream/480.m3u8').then((r) => r.text())`);
    check("…each size's pieces as signed links", /#EXT-X-ENDLIST/.test(list) && /\/object\/sign\/training\/streams\/[^\n]+480_000\.ts\?token=/.test(list), list.slice(0, 300));
    const twice = await client.ev(`fetch('/api/training/${sid}/stream/480.m3u8', { cache: 'no-store' }).then((r) => r.text())`);
    check("…the same links the next time (so the browser keeps the pieces)", twice === list);
    const playing = await until(() => client.ev("document.querySelector('[data-training-player]').currentTime > 0.5"), { timeout: 15000 });
    check("…and it plays", Boolean(playing) && (await client.ev("document.querySelector('[data-training-player]').dataset.trainingMode")) === "stream",
      await client.ev("JSON.stringify({ t: document.querySelector('[data-training-player]').currentTime, mode: document.querySelector('[data-training-player]').dataset.trainingMode })"));
    await client.ev("document.querySelector('[data-training-toggle-play]').click(); true");
    check("the big button in the middle pauses it…", Boolean(await until(() => client.ev("document.querySelector('[data-training-player]').paused && document.querySelector('[data-training-toggle-play]')?.dataset.trainingTogglePlay === 'paused'"), { timeout: 4000 })));
    await client.ev("document.querySelector('[data-training-toggle-play]').click(); true");
    check("…and plays it again", Boolean(await until(() => client.ev("!document.querySelector('[data-training-player]').paused"), { timeout: 4000 })));
    await client.ev("(() => { const v = document.querySelector('[data-training-player]'); v.currentTime = v.duration - 0.3; return true; })()");
    check("…at the end: Watch again", Boolean(await until(() => client.ev("document.querySelector('[data-training-toggle-play]')?.getAttribute('aria-label') === 'Watch again'"), { timeout: 8000 })));
    // A stream of a video not theirs: the managers' one given the same pieces.
    sql(`update public.training_videos set stream_path = ${lit(spath)} where id = ${ids.three}`);
    const refused = await client.ev(`fetch('/api/training/${ids.three}/stream/master.m3u8').then((r) => r.status)`);
    check("a managers' video's stream: not found to a client", refused === 404, String(refused));
    check("…nor anything that isn't a list", (await client.ev(`fetch('/api/training/${sid}/stream/480_000.ts').then((r) => r.status)`)) === 404);
    sql(`update public.training_videos set stream_path = null where id = ${ids.three}`);
  }
} finally {
  browser.close();
  cleanup();
  rmSync(dir, { recursive: true, force: true });
}
finish("training");

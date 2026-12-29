/**
 * The Scratchpad (Sean, Dec 2026: "a feature for the callers like a notepad … type notes on (or even write on if using a
 * tablet or touch screen device) … stay up even when changing screens to the next lead … the icon to open at the top
 * right next to the phone button … a notepad with the ruler lines"): opened from the top bar, typed on and drawn on,
 * kept with the account, open from one screen to the next and after a reload; each person's own; not for clients.
 *
 * Removes what it made.
 *
 *   node tests/run.mjs tests/e2e/scratchpad.test.mjs
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { launchBrowser } from "../support/browser.mjs";

const id = (email) => Number(sql(`select id from public.users where email=${lit(email)}`));
const MIKE = id("mike@beacon.test");
const SEAN = id("sean@beacon.test");
const clear = () => sql(`delete from public.scratchpad_pages where user_id in (${MIKE}, ${SEAN})`);
const rows = (user = MIKE) => JSON.parse(sql(`select coalesce(json_agg(json_build_object('body', body, 'strokes', jsonb_array_length(ink), 'position', position) order by position, id), '[]')::text
  from public.scratchpad_pages where user_id = ${user}`) || "[]");
const W = "[data-scratchpad-window]";
clear();

const browser = await launchBrowser();
try {
  const mike = await (await browser.newContext({ as: "mike@beacon.test" })).newPage({ width: 1440, height: 950 });
  await mike.go("/", 5000);

  section("In the top bar, next to the phone");
  check("a Scratchpad button right after the phone's", Boolean(await until(() => mike.ev(`(() => {
    const b = document.querySelector('[data-scratchpad-button]'); return !!b && b.previousElementSibling?.matches('[data-phone-button]'); })()`))));
  await mike.click("[data-scratchpad-button]");
  check("it opens the Scratchpad", Boolean(await until(() => mike.ev(`!!document.querySelector('${W}')`))));
  check("…on a ruled page, with the margin line", await mike.ev(`(() => { const p = document.querySelector('${W} .scratch-paper'); const bg = p && getComputedStyle(p).backgroundImage;
    return !!bg && bg.includes('repeating-linear-gradient') && bg.includes('linear-gradient(to right'); })()`));
  check("…page 1 of 1, ready to type on", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-page]')?.dataset.scratchpadPage === '1/1'
    && document.querySelector('[data-scratchpad-status]')?.dataset.scratchpadStatus === 'saved'`))));
  check("the button shows it's open", (await mike.ev(`document.querySelector('[data-scratchpad-button]').getAttribute('aria-pressed')`)) === "true");

  section("Typing");
  await mike.fill("[data-scratchpad-text]", "Fusion Air: owner out till Monday, renews in March");
  check("kept with the account a moment later", Boolean(await until(() => rows()[0]?.body === "Fusion Air: owner out till Monday, renews in March", { timeout: 8000 })), JSON.stringify(rows()));
  await mike.click("[data-scratchpad-stamp]");
  const stamped = await until(() => mike.ev(`document.querySelector('[data-scratchpad-text]').value`).then((v) => (/\n— (Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{1,2}\/\d{1,2}, \d{1,2}:\d{2} [AP]M\n$/.test(v) ? v : null)));
  check("Time stamp: today's date and time on a line of its own", Boolean(stamped), await mike.ev(`document.querySelector('[data-scratchpad-text]').value`));
  check("…saved too", Boolean(await until(() => rows()[0]?.body.includes("\n— "), { timeout: 8000 })));

  section("It stays up from one screen to the next");
  await mike.ev(`void (window.__pad = document.querySelector('${W}'))`);
  await mike.ev(`document.querySelector('aside a[href="/work"], nav a[href="/work"]').click()`);
  check("another screen opened (Work, where the next lead comes up)", Boolean(await until(() => mike.path().then((p) => p === "/work"))));
  await sleep(800);
  check("…and the same Scratchpad is still open on it, as it was", await mike.ev(`document.querySelector('${W}') === window.__pad
    && document.querySelector('[data-scratchpad-text]').value.startsWith('Fusion Air')`));

  section("Drawing");
  await mike.click("[data-scratchpad-tool]", "Draw");
  check("Draw: the pens, the eraser and undo", Boolean(await until(() => mike.ev(`document.querySelector('${W}').dataset.scratchpadMode === 'draw'
    && document.querySelectorAll('[data-scratchpad-pen]').length === 3 && !!document.querySelector('[data-scratchpad-eraser]')`))));
  const box = await mike.ev(`(() => { const r = document.querySelector('[data-scratchpad-canvas]').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
  const stroke = async (from, to, steps = 12) => {
    const at = (t) => ({ x: box.x + from.x + (to.x - from.x) * t, y: box.y + from.y + (to.y - from.y) * t });
    await mike.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(0) });
    await mike.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at(0), button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= steps; i++) await mike.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(i / steps), button: "left", buttons: 1 });
    await mike.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at(1), button: "left", buttons: 0, clickCount: 1 });
  };
  await stroke({ x: 80, y: 200 }, { x: 260, y: 230 });
  check("a line drawn with the mouse is kept", Boolean(await until(() => rows()[0]?.strokes === 1, { timeout: 8000 })), JSON.stringify(rows()));
  check("…and shows on the page", (await mike.ev(`document.querySelector('[data-scratchpad-canvas]').dataset.strokes`)) === "1");
  await mike.click("[data-scratchpad-pen='red']");
  await stroke({ x: 90, y: 300 }, { x: 240, y: 300 });
  check("a second, in red", Boolean(await until(() => rows()[0]?.strokes === 2, { timeout: 8000 })));
  check("…its colour kept", sql(`select ink->1->>'c' from public.scratchpad_pages where user_id = ${MIKE}`) === "red");
  await mike.click("[data-scratchpad-undo]");
  check("Undo takes the last one back", Boolean(await until(() => rows()[0]?.strokes === 1, { timeout: 8000 })));
  await mike.click("[data-scratchpad-eraser]");
  await stroke({ x: 170, y: 160 }, { x: 170, y: 260 });
  check("the eraser rubs out the line it crosses", Boolean(await until(() => rows()[0]?.strokes === 0, { timeout: 8000 })), JSON.stringify(rows()));
  check("…and leaves the typing alone", rows()[0]?.body.startsWith("Fusion Air"));

  section("Pages");
  await mike.click("[data-scratchpad-tool]", "Type");
  await mike.click("[data-scratchpad-new]");
  check("a new page: 2 of 2, blank", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-page]').dataset.scratchpadPage === '2/2'
    && document.querySelector('[data-scratchpad-text]').value === ''`))));
  await mike.fill("[data-scratchpad-text]", "Page two: call back Desert Plumbing");
  check("kept as a second page, after the first", Boolean(await until(() => rows().length === 2 && rows()[1].body.startsWith("Page two") && rows()[1].position === 1, { timeout: 8000 })), JSON.stringify(rows()));
  await mike.click("[data-scratchpad-prev]");
  check("back to the first page", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-text]').value.startsWith('Fusion Air')`))));

  section("Kept with the account");
  // This computer's copy gone: what shows comes from the account.
  await mike.ev(`localStorage.removeItem('lighthouse-scratchpad:${MIKE}')`);
  await mike.go("/leads", 5000);
  check("after a reload it opens again by itself", Boolean(await until(() => mike.ev(`!!document.querySelector('${W}')`))));
  check("…with both pages, from the account", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-page]')?.dataset.scratchpadPage === '1/2'
    && document.querySelector('[data-scratchpad-text]')?.value.startsWith('Fusion Air')`))));

  section("Deleting a page");
  await mike.click("[data-scratchpad-next]");
  await until(() => mike.ev(`document.querySelector('[data-scratchpad-text]').value.startsWith('Page two')`));
  await mike.click("[data-scratchpad-delete]");
  check("asks first", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-confirm]')?.innerText.includes('Delete page 2?')`))));
  await mike.click("[data-scratchpad-confirm-yes]");
  check("deleted: one page left, the first", Boolean(await until(() => rows().length === 1 && rows()[0].body.startsWith("Fusion Air"), { timeout: 8000 })), JSON.stringify(rows()));
  check("…shown as 1 of 1", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-page]').dataset.scratchpadPage === '1/1'`))));

  section("The lead template (Sean, Dec 2026: the managers' training sheet)");
  const lead = (expr) => sql(`select ${expr} from public.scratchpad_pages where user_id = ${MIKE} order by position, id limit 1`);
  await mike.click("[data-scratchpad-kind='lead']");
  check("the page turns into the template: Business Name, then the training sheet's lines", Boolean(await until(() => mike.ev(`(() => {
    const b = document.querySelector('[data-scratchpad-lead="1"]'); if (!b) return false;
    return [...b.querySelectorAll('label > span')].map((s) => s.textContent).join('|')
      === 'Business Name:|Contact:|Dec Maker:|X-Date:|Carriers:|Agent:|Employees:|Autos:|How Long with Agent:'; })()`))));
  check("…a block for each call, three to begin with", (await mike.ev(`document.querySelectorAll('[data-scratchpad-lead]').length`)) === 3);
  check("…inside the page, nothing cut off at the sides", await mike.ev(`(() => { const p = document.querySelector('[data-scratchpad-paper]'); const f = p.querySelector('[data-scratchpad-lead="1"]').getBoundingClientRect();
    const r = p.getBoundingClientRect(); return p.scrollWidth <= p.clientWidth && f.left >= r.left + 8 && f.right <= r.right; })()`));
  check("…on plain paper, the lines under each label", await mike.ev(`(() => { const p = document.querySelector('${W} .scratch-paper');
    return getComputedStyle(p).backgroundImage === 'none' && parseFloat(getComputedStyle(document.querySelector('[data-scratchpad-field]')).borderBottomWidth) >= 1; })()`));
  await mike.fill(`[data-scratchpad-lead="1"] [data-scratchpad-field="business"]`, "Desert Plumbing");
  await mike.key("Enter");
  check("Enter goes on to the next line", (await mike.ev(`document.activeElement?.dataset.scratchpadField`)) === "contact");
  await mike.fill(`[data-scratchpad-lead="1"] [data-scratchpad-field="contact"]`, "Rosa, owner");
  await mike.fill(`[data-scratchpad-lead="2"] [data-scratchpad-field="xdate"]`, "4/1");
  check("kept with the account, as a template page", Boolean(await until(() => lead("kind") === "lead"
    && lead("lead->'blocks'->0->>'business'") === "Desert Plumbing" && lead("lead->'blocks'->0->>'contact'") === "Rosa, owner"
    && lead("lead->'blocks'->1->>'xdate'") === "4/1", { timeout: 8000 })), lead("lead::text"));
  check("…the lined page's notes left as they were", lead("body").startsWith("Fusion Air"));
  await mike.click("[data-scratchpad-tool]", "Draw");
  await stroke({ x: 200, y: 70 }, { x: 330, y: 74 });
  check("written on with the pen: kept with the template", Boolean(await until(() => lead("jsonb_array_length(lead->'ink')") === "1", { timeout: 8000 })) && lead("jsonb_array_length(ink)") === "0");
  await mike.click("[data-scratchpad-tool]", "Type");
  await mike.click("[data-scratchpad-kind='lines']");
  check("back to lined whenever they like: the notes, without the template's writing", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-text]')?.value.startsWith('Fusion Air')
    && document.querySelector('[data-scratchpad-canvas]').dataset.strokes === '0'`))));
  check("…saved as lined", Boolean(await until(() => lead("kind") === "lines", { timeout: 8000 })));
  await mike.click("[data-scratchpad-kind='lead']");
  check("and the template again, as it was left", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-lead="1"] [data-scratchpad-field="business"]')?.value === 'Desert Plumbing'
    && document.querySelector('[data-scratchpad-canvas]').dataset.strokes === '1'`))));
  await mike.click("[data-scratchpad-add-lead]");
  check("Add another lead: a fourth block", Boolean(await until(() => mike.ev(`document.querySelectorAll('[data-scratchpad-lead]').length === 4`)))
    && Boolean(await until(() => lead("lead->>'n'") === "4", { timeout: 8000 })));
  await mike.click("[data-scratchpad-new]");
  check("a new page from a template page is a template too", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-page]').dataset.scratchpadPage === '2/2'
    && !!document.querySelector('[data-scratchpad-lead="1"]') && document.querySelector('[data-scratchpad-kind="lead"]').getAttribute('aria-checked') === 'true'`))));
  await mike.click("[data-scratchpad-prev]");
  await mike.ev(`localStorage.removeItem('lighthouse-scratchpad:${MIKE}')`);
  await mike.go("/work", 5000);
  check("after a reload, from the account: still the template, with what was typed", Boolean(await until(() => mike.ev(`document.querySelector('[data-scratchpad-lead="1"] [data-scratchpad-field="business"]')?.value === 'Desert Plumbing'
    && document.querySelectorAll('[data-scratchpad-lead]').length === 4`))));
  check("…the blank template page not kept", rows().length === 1);

  section("Closing it");
  await mike.click("[data-scratchpad-close]");
  check("closed, and stays closed after a reload", Boolean(await until(() => mike.ev(`!document.querySelector('${W}')`))));
  await mike.go("/", 4000);
  check("…", !(await mike.ev(`!!document.querySelector('${W}')`)) && (await mike.ev(`document.querySelector('[data-scratchpad-button]')?.getAttribute('aria-pressed')`)) === "false");
  check("its pages kept", rows().length === 1);

  section("Each person's own");
  const sean = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 1440, height: 950 });
  await sean.go("/", 5000);
  await until(() => sean.ev(`!!document.querySelector('[data-scratchpad-button]')`));
  await sean.click("[data-scratchpad-button]");
  check("someone else's Scratchpad starts blank: Mike's notes aren't in it", Boolean(await until(() => sean.ev(`document.querySelector('[data-scratchpad-status]')?.dataset.scratchpadStatus === 'saved'
    && document.querySelector('[data-scratchpad-page]').dataset.scratchpadPage === '1/1' && document.querySelector('[data-scratchpad-text]').value === ''`))));
  await sean.fill("[data-scratchpad-text]", "Sean's own");
  check("…and what they write is theirs", Boolean(await until(() => rows(SEAN)[0]?.body === "Sean's own", { timeout: 8000 })) && rows().length === 1 && rows()[0].body.startsWith("Fusion Air"));

  section("On a phone");
  const small = await (await browser.newContext({ as: "sean@beacon.test" })).newPage({ width: 390, height: 844 });
  await small.ev(`localStorage.removeItem('lighthouse-scratchpad-open:${SEAN}')`);
  await small.go("/", 5000);
  await until(() => small.ev(`!!document.querySelector('[data-chat-button]')`));
  check("no room in the bar beside the title: no button there", !(await small.ev(`[...document.querySelectorAll('[data-scratchpad-button]')].some((b) => b.offsetParent)`)));
  await small.ev(`document.querySelector('[aria-label="Open menu"]').click()`);
  check("…it's in the menu instead", Boolean(await until(() => small.ev(`!!document.querySelector('[data-scratchpad-menu]')`))));
  await small.click("[data-scratchpad-menu]");
  check("…and opens there as a sheet along the bottom", Boolean(await until(() => small.ev(`(() => { const w = document.querySelector('${W}'); if (!w) return false;
    const r = w.getBoundingClientRect(); return r.left <= 10 && r.right >= 380 && r.bottom >= 830; })()`))));

  section("Not for clients");
  const client = await (await browser.newContext({ as: "client@beacon.test" })).newPage({ width: 1440, height: 950 });
  await client.go("/", 5000);
  await until(() => client.ev(`!!document.querySelector('[data-chat-button]')`));
  check("no Scratchpad button for a client", !(await client.ev(`!!document.querySelector('[data-scratchpad-button]')`)));
} finally {
  browser.close();
  clear();
}

finish("scratchpad");

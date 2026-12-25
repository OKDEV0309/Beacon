/**
 * Admin › Appointments (Sean, Dec 2026, "Error in date range and scrolling/speed issue"):
 *   - a range longer than the 7 days it starts with: its first day clicked twice (a slow page), then a day past the
 *     7, gives that range, not the last day alone; Apply with only a first day is that day;
 *   - the wallpaper stops while someone scrolls (the top bar's light and the LIVE dot go on), and draws 30 frames a
 *     second when it runs.
 *
 *   node tests/run.mjs tests/e2e/appointments-range-motion.test.mjs
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { launchBrowser } from "../support/browser.mjs";

const plus = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1440, height: 900 });
  await admin.front();
  await admin.go("/appointments", 6000);
  const picked = () => admin.ev(`[...document.querySelectorAll('[data-iso]')].filter((x) => x.className.includes('bg-primary font-semibold')).map((x) => x.dataset.iso)`);

  section("A range past the 7 days");
  await admin.mouseClick('button[aria-label^="Date range"]');
  await until(() => admin.ev(`!!document.querySelector('[data-iso]')`));
  // From early in the first month shown, so two weeks on is shown too (Dec 2026: from the range picked, today's week,
  // two weeks on fell in a month not shown at the end of a month).
  const shown = await admin.ev(`document.querySelector('[data-iso]').dataset.iso`);
  const first = plus(shown, 2);
  const last = plus(first, 14);
  await admin.mouseClick(`[data-iso="${first}"]`);
  await admin.mouseClick(`[data-iso="${first}"]`);
  check("its first day clicked twice still waits for the last", (await picked()).join() === first && /Now the last day/.test(await admin.text()));
  await admin.mouseClick(`[data-iso="${last}"]`);
  check("…then a day two weeks on: that range, 15 days", (await picked()).join() === `${first},${last}` && /15 days/.test(await admin.text()));
  await admin.click("button", "Apply");
  check("Apply lists it", Boolean(await until(async () => { const q = new URLSearchParams(await admin.ev("location.search")); return q.get("from") === first && q.get("to") === last; }, { timeout: 10000 })), await admin.url());

  // The list as it now is, its picker with it, before it is opened again.
  await until(() => admin.ev(`document.readyState === 'complete' && !document.querySelector('[data-iso]') && /Dec|Jan/.test(document.querySelector('button[aria-label^="Date range"]')?.getAttribute('aria-label') ?? '')`), { timeout: 10000 });
  await sleep(1500);
  await admin.mouseClick('button[aria-label^="Date range"]');
  await until(() => admin.ev(`!!document.querySelector('[data-iso]')`));
  await admin.mouseClick(`[data-iso="${plus(first, 2)}"]`);
  check("one day clicked: Apply is ready for it", await admin.ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Apply'); return Boolean(b) && !b.disabled; })()`));
  await admin.click("button", "Apply");
  check("Apply with only a first day: that day", Boolean(await until(async () => { const q = new URLSearchParams(await admin.ev("location.search")); return q.get("from") === plus(first, 2) && q.get("to") === plus(first, 2); }, { timeout: 10000 })), await admin.url());

  section("Motion gives way");
  await sleep(1500);
  const idle = await admin.ev(`({ busy: document.documentElement.hasAttribute('data-busy'), edge: getComputedStyle(document.querySelector('.topbar-edge-glow')).animationPlayState })`);
  check("left alone: it moves", !idle.busy && idle.edge === "running", JSON.stringify(idle));
  const draws = () => admin.ev(`new Promise((done) => { const c = document.querySelector('[data-snow], [data-live-wallpaper]'); const x = c.getContext('2d'); let n = 0; const orig = x.clearRect.bind(x), fill = x.fillRect.bind(x); x.clearRect = (...a) => { n++; return orig(...a); }; x.fillRect = (...a) => { if (a[0] === 0 && a[1] === 0) n++; return fill(...a); }; setTimeout(() => { x.clearRect = orig; x.fillRect = fill; done(n); }, 1000); })`);
  const perSecond = await draws();
  check("…the wallpaper at about 30 frames a second", perSecond >= 20 && perSecond <= 33, `${perSecond} frames`);
  await admin.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 900, y: 600, deltaX: 0, deltaY: 120 });
  const typing = draws();
  for (let i = 0; i < 8; i++) { await admin.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 900, y: 600, deltaX: 0, deltaY: 60 }); await sleep(100); }
  check("scrolling: the wallpaper stops", (await typing) <= 1);
  // Sean (Dec 2026: "when i move mouse scroll, the animation is stop"): the small ones keep going.
  check("…but the top bar's light and the LIVE dot go on", await admin.ev(`document.documentElement.hasAttribute('data-busy') && getComputedStyle(document.querySelector('.topbar-edge-glow')).animationPlayState === 'running'
    && getComputedStyle(document.querySelector('.animate-lighthouse-pulse'), '::after').animationPlayState === 'running'`));
  await sleep(1600);
  check("a moment after: moving again", (await draws()) >= 20 && !(await admin.ev(`document.documentElement.hasAttribute('data-busy')`)));
} finally {
  browser.close();
}

finish("appointments range and motion");

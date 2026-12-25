/**
 * Motion that gives way (Sean, Dec 2026: "there's like a second delay to where the page has to catch up to what I'm
 * scrolling… I finished typing before it came up on the screen"). The animated wallpapers, the top bar's light and the
 * LIVE dot kept the screen repainting all the time, which a busy computer (and a shared screen) feels as lag. While
 * someone scrolls, the wallpapers (drawn whole, every frame) pause, and go on a moment after; when they run, they draw
 * 30 frames a second, not 60. The top bar's light and the LIVE dot are small and keep going (Sean, Dec 2026: "when i
 * move mouse scroll, the animation is stop"). Not for a click or typing (Dec 2026: the animation stopping at every
 * button press and keystroke looked like a hitch). html[data-busy] marks the scrolling, for anything else to use.
 */

const QUIET_MS = 500;
const FRAME_MS = 1000 / 30;

let busy = false;
let timer = 0;
let watching = false;
const subs = new Set();

function set(value) {
  if (busy === value) return;
  busy = value;
  document.documentElement.toggleAttribute("data-busy", value);
  subs.forEach((fn) => fn(value));
}

function poke() {
  set(true);
  clearTimeout(timer);
  timer = setTimeout(() => set(false), QUIET_MS);
}

/** Starts listening (once) for scrolling anywhere on the page. */
export function watchActivity() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  for (const type of ["wheel", "scroll", "touchmove"]) {
    window.addEventListener(type, poke, { passive: true, capture: true });
  }
}

/** Whether someone is scrolling right now. */
export const isBusy = () => busy;

/**
 * A drawing loop that runs only while the tab is seen and no one is busy on the page, 30 frames a second:
 * `frame(t)` draws one. Returns stop().
 */
export function gatedLoop(frame) {
  watchActivity();
  let raf = 0;
  let last = 0;
  let running = false;
  const tick = (t) => {
    if (!running) return;
    if (t - last >= FRAME_MS - 1) {
      last = t;
      frame(t);
    }
    raf = requestAnimationFrame(tick);
  };
  const sync = () => {
    const want = !busy && !document.hidden;
    if (want && !running) {
      running = true;
      raf = requestAnimationFrame(tick);
    } else if (!want && running) {
      running = false;
      cancelAnimationFrame(raf);
    }
  };
  subs.add(sync);
  document.addEventListener("visibilitychange", sync);
  sync();
  return () => {
    running = false;
    cancelAnimationFrame(raf);
    subs.delete(sync);
    document.removeEventListener("visibilitychange", sync);
  };
}

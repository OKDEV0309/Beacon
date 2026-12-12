// Training's small pieces shared by the server and the browser. Pure.

/** A video's length as a clock: 95 → "1:35", 3725 → "1:02:05". Empty for none. */
export function clockOf(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (!s) return "";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

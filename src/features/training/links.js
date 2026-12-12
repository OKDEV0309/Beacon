import "server-only";

/**
 * Signed links to files in the private 'training' bucket, kept and handed out again while they've time left, so a
 * thumbnail or a stream's piece has the same address from one page to the next and the browser keeps it (a fresh
 * link each time meant fetching every file again). Only for files the caller has been allowed: the client asked
 * is the signed-in person's own, so a file they may not see isn't signed in the first place.
 */

export const BUCKET = "training";
// A link lasts long enough to watch the longest video with time to spare; one with under 2 hours left is renewed.
const LINK_SECONDS = 6 * 3600;
const RENEW_UNDER_MS = 2 * 3600 * 1000;
const kept = new Map(); // path -> { url, until }

/** Signed links for some files: { path: url }. A file that can't be read is left out. */
export async function trainingLinks(supabase, paths, { fresh = false } = {}) {
  const want = [...new Set(paths.filter(Boolean))];
  const now = Date.now();
  const out = {};
  const sign = [];
  for (const p of want) {
    const k = kept.get(p);
    if (!fresh && k && k.until - now > RENEW_UNDER_MS) out[p] = k.url;
    else sign.push(p);
  }
  if (!sign.length) return out;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(sign, LINK_SECONDS);
  if (error) {
    console.warn("[training] links:", error.message);
    return out;
  }
  if (kept.size > 20000) kept.clear();
  for (const d of data ?? []) {
    if (!d.signedUrl || d.error) continue;
    out[d.path] = d.signedUrl;
    kept.set(d.path, { url: d.signedUrl, until: now + LINK_SECONDS * 1000 });
  }
  return out;
}

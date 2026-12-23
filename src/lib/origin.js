/**
 * The address people reach the app at, for links in emails and for redirects.
 *
 * Behind a proxy or hosting platform the request URL the server sees is its
 * own (http://localhost:3000); the public host and scheme arrive in the
 * X-Forwarded-* headers. Takes anything with .get(name): a Headers object or
 * next/headers' headers().
 */
export function publicOrigin(headers) {
  const first = (v) => (v ?? "").split(",")[0].trim();
  const host = first(headers.get("x-forwarded-host")) || first(headers.get("host")) || "localhost:3000";
  const proto =
    first(headers.get("x-forwarded-proto")) || (/^(localhost|127\.|\[::1\])/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

// Where people sign in to Lighthouse (Sean, Dec 2026: a link from a Twilio webhook went to the Vercel address,
// beacon-rosy, whose sign-in is a different site's). APP_URL in the server's environment, if set, wins.
const LIVE_ORIGIN = "https://lighthouse.signaturemktg.net";

/**
 * The address for links people open from an email: APP_URL when set; otherwise the request's own, except a Vercel
 * address (*.vercel.app: what Twilio's webhooks come in on), which is Lighthouse's own.
 */
export function appOrigin(headers) {
  const set = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (set) return set;
  const origin = publicOrigin(headers);
  return /\.vercel\.app$/i.test(new URL(origin).hostname) ? LIVE_ORIGIN : origin;
}

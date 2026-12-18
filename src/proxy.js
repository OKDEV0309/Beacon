import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import { SUPABASE_URL, SUPABASE_ANON_KEY, AUTH_ID_HEADER, supabaseConfigProblem } from "@/lib/supabase/config";
import { supabaseFetch } from "@/lib/supabase/fetch";
import { IDLE_COOKIE, idleCookieValue, idleExpired, idleLimitOf, sessionIdOf } from "@/lib/idle";

// Open without a session: signing in, the browser's push worker (fetched again
// by the browser on its own), and push delivery, which the database calls
// with its own secret (app/api/push/deliver), as it does to clear the leads and
// appointments held in QA (app/api/delivery/flush) and to email the reminders to update an
// appointment (app/api/appointments/nudge) and text the reminders of one
// (app/api/appointments/texts), a manager's own calendar for Outlook to subscribe to, by its private link
// (app/api/calendar-feed/[token]), a lead sheet's private link,
// whose signed token says which lead (app/sheet/[token]), and the private
// link a client fills in their Project Info from (app/client-profile/[token]),
// and Twilio asking what to do with a call, signed with the account's Auth
// Token (app/api/twilio/voice). Email replies come from Resend, signed (app/api/email/inbound).
const PUBLIC_PATHS = ["/login", "/auth", "/setup", "/sw.js", "/api/push/deliver", "/api/delivery/flush", "/api/appointments/nudge", "/api/appointments/texts", "/api/calendar-feed", "/sheet", "/client-profile", "/request", "/api/twilio", "/api/email/inbound", "/privacy", "/terms"];

/**
 * True when the session has cleared two-factor. The assurance level is a
 * claim inside the access token, so this reads the cookie rather than
 * calling Supabase again.
 */
async function atFullAssurance(supabase) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) return false;
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64").toString("utf8"));
    return payload?.aal === "aal2";
  } catch {
    // An unreadable token is not proof of anything; fail closed.
    return false;
  }
}

/**
 * Send the browser to `url`. A plain redirect, except in answer to a server
 * action (Sign out, Save…): its caller expects an action's reply, and a
 * redirect it followed to an ordinary page broke the screen ("An unexpected
 * response was received from the server"): signing out after the session had
 * already ended (it expired, or ended in another tab). Next's own header for
 * an action's redirect opens the page instead.
 */
// What Supabase says of a session that is gone for good (ended by a sign-out, a password change, its login removed or
// made again), as against a moment it couldn't be reached.
const DEAD_SESSION_CODES = new Set(["refresh_token_not_found", "refresh_token_already_used", "session_not_found", "session_expired", "user_not_found", "bad_jwt"]);
const isDeadSession = (error) => Boolean(error) && (DEAD_SESSION_CODES.has(error.code) || error.status === 403);

function goTo(request, url) {
  if (!request.headers.has("next-action")) return NextResponse.redirect(url);
  return new NextResponse(null, {
    status: 200,
    headers: { "x-action-redirect": `${url.pathname}${url.search};replace`, "content-type": "text/plain" },
  });
}

export async function proxy(request) {
  const { pathname } = request.nextUrl;

  // Without a database there is nothing to protect — send everything to the
  // setup screen instead of failing every request with a 500.
  const problem = supabaseConfigProblem();
  if (problem) {
    if (pathname === "/setup") return NextResponse.next({ request });
    const url = request.nextUrl.clone();
    url.pathname = "/setup";
    url.search = `?reason=${problem}`;
    return goTo(request, url);
  }

  let refreshed = [];
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { fetch: supabaseFetch },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        // Update the request so the app sees the fresh token, and remember
        // the cookies for the response built below.
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        refreshed = cookiesToSet;
      },
    },
  });

  // Refreshes the session cookie when it is close to expiring. If Supabase is
  // unreachable, treat the visitor as signed out rather than crashing — the
  // login page will surface the real error on submit.
  let user = null;
  let unreachable = false;
  let dead = false;
  try {
    const { data, error } = await supabase.auth.getUser();
    user = data?.user ?? null;
    // auth-js reports a failed network call as an error rather than throwing.
    unreachable = error?.name === "AuthRetryableFetchError";
    dead = !user && !unreachable && isDeadSession(error);
  } catch (err) {
    unreachable = true;
    console.error("[proxy] Supabase unreachable:", err?.message ?? err);
  }

  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  // A session Supabase has ended (Nov 2026: Sean's, after a sign-out elsewhere, a password reset and his login made
  // again: "Invalid Refresh Token: Refresh Token Not Found" on every request, the sign-in page too): its cookies
  // taken off now, so it is never tried again, and the sign-in page from a page that needs one.
  if (dead) {
    const stale = request.cookies.getAll().map((c) => c.name).filter((n) => n.includes("auth-token") || n === IDLE_COOKIE);
    stale.forEach((n) => request.cookies.delete(n));
    let response;
    if (isPublic) response = NextResponse.next({ request });
    else {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      if (!pathname.startsWith("/api/") && pathname !== "/") url.searchParams.set("next", pathname);
      response = goTo(request, url);
    }
    stale.forEach((n) => response.cookies.delete(n));
    return response;
  }

  // A visitor with a session cookie whose check could not reach Supabase is
  // not signed out — let the request through so the page reports the outage
  // itself. Row Level Security still guards every query.
  if (!user && unreachable && !isPublic && request.cookies.getAll().some((c) => c.name.includes("auth-token"))) {
    console.error("[proxy] session check failed, passing request through");
    const headers = new Headers(request.headers);
    headers.delete(AUTH_ID_HEADER);
    return NextResponse.next({ request: { headers } });
  }

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return goTo(request, url);
  }

  // With an authenticator enrolled, a password alone only reaches aal1. Send
  // those half-finished sessions back to the login page for the code, rather
  // than letting them browse. The factors came back with getUser(), and the
  // level is a claim inside the token it just validated, so this costs
  // nothing extra.
  const needsCode = user && (user.factors ?? []).some((f) => f.status === "verified") && !(await atFullAssurance(supabase));
  if (needsCode && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return goTo(request, url);
  }

  // Left too long without activity (a manager's or client's session, see
  // lib/idle.js): the browser normally signs them out at 30 minutes; this
  // catches a laptop closed or a browser reopened later. Only this session ends.
  const idle = request.cookies.get(IDLE_COOKIE)?.value;
  let stamp = null;
  if (user && idle) {
    const { data: { session } } = await supabase.auth.getSession();
    const sid = sessionIdOf(session?.access_token);
    if (idleExpired(idle, sid)) {
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      url.searchParams.set("error", "idle");
      url.searchParams.set("after", String(idleLimitOf(idle)));
      if (!isPublic && !pathname.startsWith("/api/")) url.searchParams.set("next", pathname);
      const response = goTo(request, url);
      refreshed.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      response.cookies.delete(IDLE_COOKIE);
      return response;
    }
    // A page opened is activity: its time kept now (Dec 2026), so the browser need tell the server only every few
    // minutes between pages (IdleGuard). Not a prefetch, an API call or an action: some of those come by themselves.
    const opened = request.method === "GET" && !pathname.startsWith("/api/") && !request.headers.has("next-action")
      && !request.headers.has("next-router-prefetch") && request.headers.get("purpose") !== "prefetch";
    const at = Number(/^(\d+)\./.exec(idle)?.[1]) || 0;
    if (opened && sid && Date.now() - at > 60_000) stamp = idleCookieValue(sid, Date.now(), idleLimitOf(idle));
  }

  if (user && !needsCode && (pathname === "/login" || pathname === "/setup")) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return goTo(request, url);
  }

  // Snapshot the headers after getUser() so a refreshed session cookie is
  // included, then stamp the verified user id on.
  const headers = new Headers(request.headers);
  if (user) headers.set(AUTH_ID_HEADER, user.id);
  else headers.delete(AUTH_ID_HEADER);

  const response = NextResponse.next({ request: { headers } });
  refreshed.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
  if (stamp) {
    response.cookies.set(IDLE_COOKIE, stamp, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24,
    });
  }
  return response;
}

export const config = {
  matcher: [
    // Everything except static assets and image files (and the PDF viewer's
    // fonts and decoders, public/pdfjs).
    "/((?!_next/static|_next/image|favicon.ico|logo.svg|pdfjs/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
    // And any request that arrives carrying the auth-id header itself (it must
    // be the literal AUTH_ID_HEADER: matchers are read at build time). Then the
    // proxy runs and overwrites it, even on a path the line above skips, such
    // as /anything.png, which the app would still render.
    { source: "/:path*", has: [{ type: "header", key: "x-lighthouse-auth-id" }] },
  ],
};

"use server";

/** Signing in and out, two-factor, and changing your password. */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { check, currentAppUser, fail, logActivity, ok, requestOrigin, s } from "@/lib/server/action-helpers";
import { createAdminClient } from "@/lib/supabase/admin";
import { mailServer, sendMail } from "@/lib/server/mail";
import { mailFailure, oneLine } from "@/lib/email";
import { createClient } from "@/lib/supabase/server";
import { cross, rules, safeInternalPath, schemas } from "@/lib/validate";
import { birthdayOf } from "@/lib/team";

const DISABLED_MESSAGE = "This account has been disabled. Contact an administrator.";
// Said apart from a wrong password (Nov 2026): the form shows it as a notice of its own.
const disabledAccount = () => ({ ...fail(DISABLED_MESSAGE), disabled: true });

/**
 * A disabled account's right password: Supabase refuses a disabled (banned) sign-in before it
 * checks the password, so check it here, on the server, before saying the account is disabled.
 * Anyone without the password still hears "don't match", so it never tells which emails have accounts.
 */
async function disabledWithRightPassword(email, password) {
  const admin = createAdminClient();
  if (!admin) return false;
  const { data, error } = await admin.rpc("disabled_account_password", { p_email: email, p_password: password });
  return !error && data === true;
}

export async function signIn(prevState, formData) {
  const { values, failed } = check(formData, schemas.login);
  if (failed) return failed;
  const { email, password } = values;
  // Only ever back into the app — never off to a host a link put in the URL.
  const next = safeInternalPath(s(formData, "next"));

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    // Supabase reports a disabled (banned) account before it checks the
    // password, which would tell anyone which emails have accounts here.
    const banned = error.code === "user_banned" || /banned/i.test(error.message);
    if (banned && (await disabledWithRightPassword(email, password))) return disabledAccount();
    if (banned || error.code === "invalid_credentials" || /invalid login/i.test(error.message)) {
      return fail("That email and password don't match an active account.");
    }
    return fail(error);
  }

  // With two-factor enrolled the password only gets the user to aal1; the
  // login page then asks for the code.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    revalidatePath("/", "layout");
    return { ...ok({ mfa: true }), mfa: true };
  }

  const { disabled } = await finishSignIn(supabase);
  if (disabled) return disabledAccount();
  redirect(next);
}

/** Second step of signing in: the six-digit code from the authenticator app. */
export async function verifyTwoFactor(prevState, formData) {
  const code = s(formData, "code")?.replace(/\s/g, "") ?? "";
  const next = safeInternalPath(s(formData, "next"));
  if (!/^\d{6}$/.test(code)) return fail("Enter the six-digit code from your authenticator app.", { code: "Six digits, please." });

  const supabase = await createClient();
  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) return fail(listError);

  const factor = (factors?.totp ?? []).find((f) => f.status === "verified");
  if (!factor) return fail("No authenticator is set up for this account.");

  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) return fail(error.message === "Invalid TOTP code entered" ? "That code is not right. Try the current one." : error);

  const { disabled } = await finishSignIn(supabase);
  if (disabled) return disabledAccount();
  redirect(next);
}

/** Stamp the last login and record it, once a sign-in is fully authenticated. */
/**
 * The last step of a sign-in, after any two-factor code. A disabled account
 * is signed straight back out: the database already gives it nothing, this
 * just says so instead of showing an empty workspace.
 */
async function finishSignIn(supabase) {
  const me = await currentAppUser(supabase);
  if (me?.status === "disabled") {
    await supabase.auth.signOut();
    return { disabled: true };
  }
  if (me) {
    // Recorded the way the legacy app's UserMaster.LastLogin did.
    await supabase.from("users").update({ last_login: new Date().toISOString() }).eq("id", me.id);
    await logActivity(supabase, "sign_in", { userId: me.id });
  }
  revalidatePath("/", "layout");
  return { disabled: false };
}

/**
 * Set or change your own password. An invited account becomes active the
 * moment its password is set; administrators are told when anyone who is
 * not an administrator changes theirs.
 */
export async function changePassword(prevState, formData) {
  const { values, failed } = check(formData, schemas.password, cross.password);
  if (failed) return failed;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail("You are signed out.");
  // Their first password (an invitation, or a temporary one from an administrator): Training next (Dec 2026).
  const { data: was } = await supabase.from("users").select("status, must_change_password").eq("auth_id", user.id).maybeSingle();
  const firstTime = was?.status === "invited" || Boolean(was?.must_change_password);

  const { error } = await supabase.auth.updateUser({ password: values.password });
  if (error) {
    return fail(/different from the old/i.test(error.message) ? "Choose a password you haven't used before." : error);
  }

  const { data: activated } = await supabase.rpc("activate_invited_account");
  // A temporary password an administrator gave them is replaced now.
  await supabase.rpc("clear_temporary_password");
  const me = await currentAppUser(supabase);
  await logActivity(supabase, "password.change", { userId: me?.id });
  // Admins hear about it (never for admins, at most once per quarter hour). The
  // notice is raised here, with the service key, only after the password
  // really changed — users cannot raise it themselves.
  if (me && me.role !== "admin") {
    const admin = createAdminClient();
    if (admin) {
      const { error: noticeError } = await admin.rpc("notify_password_changed", { p_auth_id: user.id, p_first_time: Boolean(activated) });
      if (noticeError) console.error("[password] admin notice", noticeError.message);
    }
  }

  revalidatePath("/", "layout");
  // Their first password: on to the training videos, to find their way around (Dec 2026). From here, not the form:
  // the page around the form is rebuilt as the account turns active, and the form with it.
  if (firstTime) redirect("/training?welcome=1");
  return ok({ activated: Boolean(activated) });
}

/**
 * Start setting up an authenticator app: returns the QR code and the secret
 * to type in by hand. The factor stays unverified until confirmTwoFactor().
 */
export async function startTwoFactor() {
  const supabase = await createClient();

  // A half-finished attempt from earlier would block a new one.
  const { data: existing } = await supabase.auth.mfa.listFactors();
  for (const f of existing?.all ?? []) {
    if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}`,
    issuer: "Lighthouse",
  });
  if (error) return fail(error);

  // Supabase hands back an SVG, sometimes already wearing a `data:` prefix.
  // Base64 keeps the markup's own quotes and hashes out of the URL.
  const svg = String(data.totp.qr_code).replace(/^data:image\/svg\+xml;(utf-8|charset=utf-8),/, "");
  const qr = `data:image/svg+xml;base64,${Buffer.from(decodeURIComponent(svg), "utf8").toString("base64")}`;

  return ok({ factorId: data.id, qr, secret: data.totp.secret });
}

/** Confirm the authenticator with its first code, switching two-factor on. */
export async function confirmTwoFactor(prevState, formData) {
  const factorId = s(formData, "factor_id");
  const code = s(formData, "code")?.replace(/\s/g, "") ?? "";
  if (!factorId) return fail("Start the setup again.");
  if (!/^\d{6}$/.test(code)) return fail("Enter the six-digit code from your authenticator app.", { code: "Six digits, please." });

  const supabase = await createClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) return fail(error.message === "Invalid TOTP code entered" ? "That code is not right. Try the current one." : error);

  await logActivity(supabase, "mfa.enable");
  revalidatePath("/security");
  return ok({ enabled: true });
}

/** Switch two-factor off by removing every enrolled authenticator. */
export async function disableTwoFactor() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return fail(error);

  for (const f of data?.all ?? []) {
    const { error: unenrollError } = await supabase.auth.mfa.unenroll({ factorId: f.id });
    if (unenrollError) return fail(unenrollError);
  }

  await logActivity(supabase, "mfa.disable");
  revalidatePath("/security");
  return ok({ enabled: false });
}

// Signing out is a plain form post now, /auth/sign-out (app/auth/sign-out/route.js): it works from a page
// opened before a deploy, which a Server Action's id does not (Nov 2026).

/**
 * "Forgot your password?": email a link that signs the person in and opens My Security to set a new
 * password. The answer is the same whether or not the address has an account, so nobody can find out who
 * has one.
 *
 * The link is made here (Nov 2026: Sean's reset link went to the error page): Supabase's own reset email
 * carried a code that only the browser that asked could finish, so a link opened on a phone, in another
 * browser or by the email app's own failed. This one carries a one-time token that works in any browser,
 * and opens /auth/reset, where a button (not the opening, which an email scanner may do) uses it. Sent from
 * the company's address; at most three an address in fifteen minutes. Without a mail server or a From
 * address set, Supabase sends its own, as before.
 */
export async function requestPasswordReset(prevState, formData) {
  const email = s(formData, "email")?.toLowerCase() ?? "";
  if (!email || rules.email(email)) return fail("Enter the email you sign in with.", { email: "Enter the email you sign in with" }, { email });
  const origin = await requestOrigin();
  const admin = createAdminClient();
  const { data: settings } = admin ? await admin.from("app_settings").select("key, value").in("key", ["mail", "organization"]) : { data: null };
  const setting = (k) => settings?.find((x) => x.key === k)?.value ?? {};
  const from = setting("mail").from;

  if (!admin || !mailServer() || !from) {
    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent("/security?reset=1")}`,
    });
    if (error?.status === 429) return fail("Too many requests. Wait a few minutes, then try again.", null, { email });
    if (error) console.error("[auth] password reset", error.message);
    return ok({ email });
  }

  // Asked for too often (an account or not, the same): wait a while.
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const { count } = await admin.from("activity_log").select("id", { count: "exact", head: true })
    .eq("action", "password.reset_link").eq("detail", email).gte("created_at", since);
  if ((count ?? 0) >= 3) return fail("Too many requests. Wait a few minutes, then try again.", null, { email });

  const { data: link, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  const token = link?.properties?.hashed_token;
  const { data: person } = token ? await admin.from("users").select("id, first_name").eq("auth_id", link.user?.id ?? "").maybeSingle() : { data: null };
  await admin.from("activity_log").insert({ action: "password.reset_link", entity: "user", entity_id: person?.id ?? null, user_id: person?.id ?? null, detail: email });
  // No such account (or not one we could make a link for): said the same as one sent.
  if (error || !token) {
    if (error && !/not found|no user/i.test(error.message ?? "")) console.error("[auth] password reset link", error.message);
    return ok({ email });
  }

  const org = setting("organization").name || "Signature Marketing";
  const url = `${origin}/auth/reset?token_hash=${encodeURIComponent(token)}`;
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const greeting = `Hi${person?.first_name ? ` ${oneLine(person.first_name)}` : ""},`;
  const ask = "Someone asked to reset the password for your Lighthouse account. To choose a new one, open this link and press Set a new password:";
  const after = "The link works once, for a limited time, in any browser. If you didn't ask for this, you can ignore this email: your password stays as it is.";
  const text = `${greeting}\n\n${ask}\n\n${url}\n\n${after}\n\n${org}`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">
<p>${esc(greeting)}</p><p>${esc(ask)}</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#0891b2;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px">Reset your password</a></p>
<p style="color:#374151;font-size:14px">${esc(after)}</p>
<p style="color:#6b7280;font-size:13px">${esc(org)}</p></div>`;
  try {
    await sendMail({ from: { name: org, address: from }, to: email, subject: "Reset your Lighthouse password", text, html });
  } catch (err) {
    console.error("[auth] password reset email", mailFailure(err));
    return fail(`The reset email couldn't be sent: ${mailFailure(err)}`, null, { email });
  }
  return ok({ email });
}

/**
 * Your own contact details (My Security): name, phone and mobile. Your
 * sign-in email, role and client account stay an administrator's to change
 * (the database refuses anything else).
 */
export async function updateMyProfile(prevState, formData) {
  const { values, failed } = check(formData, schemas.profile);
  if (failed) return failed;
  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (!me) return fail("You are signed out.");
  // Staff: their birthday (month and day; the year is never kept), for Meet the Team.
  let birthday;
  try {
    birthday = birthdayOf(s(formData, "birthday_month"), s(formData, "birthday_day"));
  } catch (err) {
    return fail(err.message, { birthday_day: err.message }, values);
  }
  const { data, error } = await supabase
    .from("users")
    .update({ first_name: s(formData, "first_name"), last_name: s(formData, "last_name"), phone: s(formData, "phone"), mobile: s(formData, "mobile"),
      // Staff: a line about themselves and their birthday, for Meet the Team.
      ...(me.role === "client" ? {} : { bio: s(formData, "bio"), ...(formData.has("birthday_month") ? { birthday } : {}) }) })
    .eq("id", me.id)
    .select("id");
  if (error) return fail(error, null, values);
  if (!data?.length) return fail("Your details could not be saved. Sign in again and try once more.", null, values);
  await logActivity(supabase, "profile.update", { entity: "user", entityId: me.id });
  revalidatePath("/security");
  return ok({ id: me.id });
}

/**
 * Your photo (Meet the Team, and beside your name): a picture you put in the
 * public-images bucket under user/<your id>/, or null to take it away.
 */
export async function setMyPhoto(path) {
  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (!me) return fail("You are signed out.");
  const next = path ? String(path) : null;
  if (next && !new RegExp(`^user/${me.id}/[A-Za-z0-9._-]{1,80}$`).test(next)) return fail("That picture is not yours.");
  const { data, error } = await supabase.from("users").update({ photo_path: next }).eq("id", me.id).select("id");
  if (error) return fail(error);
  if (!data?.length) return fail("Your photo could not be saved. Sign in again and try once more.");
  await logActivity(supabase, next ? "profile.photo" : "profile.photo_remove", { entity: "user", entityId: me.id });
  revalidatePath("/security");
  revalidatePath("/team");
  return ok({ path: next });
}

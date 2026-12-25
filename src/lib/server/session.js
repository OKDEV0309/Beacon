/** The signed-in user's profile, read once per request. */

import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { fullName, initialsOf, shortName } from "@/lib/format";
import { one } from "@/lib/server/query-helpers";
import { AUTH_ID_HEADER } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { readViewAs } from "@/lib/server/view-as";

/**
 * The signed-in user's profile, or null when signed out.
 *
 * The proxy has already verified the session for this request and stamped
 * the auth id on a request header, so only the profile query is needed.
 * Falls back to asking Supabase Auth when the header is absent. Cached per
 * request: the layout and the dashboard both call it.
 */
export const getCurrentUser = cache(async function getCurrentUser() {
  const supabase = await createClient();

  let authId = (await headers()).get(AUTH_ID_HEADER);
  if (!authId) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    authId = user?.id ?? null;
  }
  if (!authId) return null;

  const { data } = await supabase
    .from("users")
    .select("*, company:companies!users_company_id_fkey(id, name, logo_path, website, subscription_end)")
    .eq("auth_id", authId)
    .maybeSingle();
  if (!data) return null;

  // A client's Sales Rep (Sean, Nov 2026): an account manager who is one sees Payments Due; one who isn't doesn't.
  // An administrator who is one sees their own clients' on their dashboard's calendar.
  const salesRep = ["manager", "admin"].includes(data.role)
    ? Boolean((await supabase.rpc("is_sales_rep", { p_user: data.id })).data)
    : false;

  // A client's Signature Select (Sean, Nov 2026): the term now and when it ends; `ended` when their access
  // has stopped (their last term over, none since).
  // …and whether they see the invoices sent to them (Sean, Dec 2026: an administrator's switch on their client). Off
  // until migration 20270614100000 is in (the column missing reads as off).
  const [select, clientInvoices] = data.role === "client"
    ? await Promise.all([
      supabase.rpc("my_select").then((r) => r.data?.[0] ?? null),
      data.company_id
        ? supabase.from("companies").select("client_invoices").eq("id", data.company_id).maybeSingle().then((r) => Boolean(r.data?.client_invoices))
        : false,
    ])
    : [null, false];

  // An administrator signed in as them (lib/server/view-as.js): who, for the banner.
  const viewAs = await readViewAs(authId);

  return {
    ...data,
    viewingAs: viewAs ? { adminName: viewAs.admin.name } : null,
    salesRep,
    clientInvoices,
    signatureSelect: select ? { plan: select.plan, startsOn: select.starts_on, endsOn: select.ends_on, ended: Boolean(select.ended) } : null,
    company: one(data.company),
    name: fullName(data),
    short: shortName(data),
    initials: initialsOf(fullName(data)),
  };
});

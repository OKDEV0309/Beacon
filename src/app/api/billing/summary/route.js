import { getOrg, getSummary } from "@/features/billing/invoices";
import { renderSummary } from "@/lib/invoice";
import { getBusinessToday } from "@/lib/server/business-day";
import { getCurrentUser } from "@/lib/server/session";
import { rolesForPath } from "@/lib/nav";

export const dynamic = "force-dynamic";

const page = (status, html) => new Response(html, {
  status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" },
});
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A client's summary invoice for a period (Sean, Dec 2026: "the option of having one summary invoice for the given
 * period"): its invoices dated in the days, each with its lines, and their total; to print or save as a PDF.
 */
export async function GET(request) {
  const me = await getCurrentUser();
  if (!me || !rolesForPath("/billing")?.includes(me.role)) return page(403, "<p>You don't have access to invoices.</p>");
  const sp = new URL(request.url).searchParams;
  const client = sp.get("client") ?? "";
  const from = sp.get("from") ?? "";
  const to = sp.get("to") ?? "";
  if (!/^[1-9]\d{0,17}$/.test(client) || !ISO.test(from) || !ISO.test(to) || from > to) return page(400, "<p>Pick a client and the days.</p>");
  try {
    const [found, org, today] = await Promise.all([getSummary({ clientId: Number(client), from, to }), getOrg(), getBusinessToday()]);
    if (!found) return page(404, "<p>No such client.</p>");
    if (!found.invoices.length) return page(404, "<p>This client has no invoices dated in these days.</p>");
    return page(200, renderSummary({ ...found, from, to, org, today, logo: "/brand/signature-marketing.png", autoPrint: sp.get("print") === "1" }));
  } catch (err) {
    console.error("[invoice summary]", err?.message ?? err);
    return page(502, "<p>The summary could not be opened. Close this tab and try again.</p>");
  }
}

import { getInvoice, getOrg, invoiceSender } from "@/features/billing/invoices";
import { renderInvoice } from "@/lib/invoice";
import { getCurrentUser } from "@/lib/server/session";
import { rolesForPath } from "@/lib/nav";

export const dynamic = "force-dynamic";

const page = (status, html) => new Response(html, {
  status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" },
});

/**
 * An invoice as a page to print or save as a PDF (Sean, Dec 2026), read as the person signed in (an administrator, or
 * the client's Sales Rep, or the client's people once it's sent to them). ?print=1 opens the print dialog by itself.
 */
export async function GET(request, { params }) {
  const { id } = await params;
  const me = await getCurrentUser();
  // Staff who see Billing; a client's people for the invoices sent to them, their switch on (RLS: invoice_client_sees()).
  const client = me?.role === "client" && me.clientInvoices;
  if (!me || !(client || rolesForPath("/billing")?.includes(me.role))) return page(403, "<p>You don't have access to invoices.</p>");
  if (!/^[1-9]\d{0,17}$/.test(id)) return page(404, "<p>No such invoice.</p>");
  try {
    const [found, org] = await Promise.all([getInvoice(Number(id)), getOrg()]);
    if (!found) return page(404, "<p>No such invoice.</p>");
    const { invoice, items, project } = found;
    const sender = await invoiceSender(invoice).catch(() => null);
    return page(200, renderInvoice({
      invoice, items, project: project?.name ?? "", client: project?.client ?? { name: "—" }, org, sender, logo: "/brand/signature-marketing.png",
      autoPrint: new URL(request.url).searchParams.get("print") === "1",
    }));
  } catch (err) {
    console.error("[invoice print]", err?.message ?? err);
    return page(502, "<p>The invoice could not be opened. Close this tab and try again.</p>");
  }
}

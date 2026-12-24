import { getBillingView, getSavedBill } from "@/features/billing/queries";
import { billingFileName, billingWorkbook } from "@/lib/billing";
import { getBusinessToday } from "@/lib/server/business-day";
import { getCurrentUser } from "@/lib/server/session";
import { rolesForPath } from "@/lib/nav";
import { xlsx } from "@/lib/xlsx";

export const dynamic = "force-dynamic";

/**
 * The monthly bill as an Excel spreadsheet (Sean, Dec 2026): "Bill" (production and what's billed) and, for an
 * administrator, "Cost & profit". The bill as Billing shows it for the same address (run as the signed-in person), or
 * with ?saved= one saved, as it was saved.
 */
export async function GET(request) {
  const me = await getCurrentUser();
  if (!me || !rolesForPath("/billing")?.includes(me.role)) return new Response("You don't have access to billing.", { status: 403 });
  const sp = Object.fromEntries(new URL(request.url).searchParams);
  try {
    let bill;
    if (sp.saved) {
      if (me.role !== "admin" || !/^[1-9]\d{0,17}$/.test(sp.saved)) return new Response("No such bill.", { status: 404 });
      bill = await getSavedBill(Number(sp.saved));
      if (!bill) return new Response("No such bill.", { status: 404 });
    } else {
      const view = await getBillingView(sp, me, await getBusinessToday());
      if (view.missing || view.sheetMissing) return new Response("Billing isn't set up on the database yet.", { status: 409 });
      bill = { from: view.from, to: view.to, sheet: view.sheet };
    }
    return new Response(xlsx(billingWorkbook(bill.sheet)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${billingFileName(bill.from, bill.to)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[billing xlsx]", err?.message ?? err);
    return new Response("The bill is unavailable right now.", { status: 502 });
  }
}

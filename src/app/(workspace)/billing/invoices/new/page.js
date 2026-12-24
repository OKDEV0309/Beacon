import { notFound } from "next/navigation";
import Topbar from "@/components/layout/topbar";
import { Card } from "@/components/ui/card";
import InvoiceEditor from "@/features/billing/components/invoice-editor";
import { getInstallmentInvoice, getInvoiceNumbers, getNewInvoice } from "@/features/billing/invoices";
import { quickLines } from "@/lib/invoice";
import { getBusinessToday } from "@/lib/server/business-day";

export const dynamic = "force-dynamic";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[1-9]\d{0,17}$/;

/**
 * A new invoice (Sean, Dec 2026): for a project's days (?project=&from=&to=, from Billing), made from what it produced
 * there; or for an installment due (?payment=, from Payments Due), with a note of the installments paid.
 */
export default async function NewInvoicePage({ searchParams }) {
  const sp = (await searchParams) ?? {};
  const today = await getBusinessToday();
  const numbers = await getInvoiceNumbers();
  if (!numbers) {
    return (
      <>
        <Topbar title="New invoice" />
        <div className="p-6"><Card><p className="p-6 text-sm text-muted-foreground" data-billing-missing>Invoices aren&apos;t set up on the database yet (migration 20270613100000_invoices.sql).</p></Card></div>
      </>
    );
  }
  let made = null;
  let back = "/billing";
  if (ID.test(String(sp.payment ?? ""))) {
    made = await getInstallmentInvoice({ paymentId: Number(sp.payment), today });
    back = "/payments";
  } else if (ID.test(String(sp.project ?? "")) && ISO.test(String(sp.from ?? "")) && ISO.test(String(sp.to ?? "")) && sp.from <= sp.to) {
    made = await getNewInvoice({ projectId: Number(sp.project), from: sp.from, to: sp.to, today });
    back = `/billing?from=${sp.from}&to=${sp.to}`;
  }
  if (!made) notFound();
  return (
    <>
      <Topbar title="New invoice" sub={`${made.project.client?.name ?? "—"} · ${made.project.name} · it will be #${numbers.next}`} />
      <div className="flex-1 p-4 sm:p-6">
        <InvoiceEditor initial={made.draft} project={made.project} quick={quickLines(made.funding ?? {})} cancelHref={back} />
      </div>
    </>
  );
}

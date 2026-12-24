import { notFound, redirect } from "next/navigation";
import Topbar from "@/components/layout/topbar";
import InvoiceEditor from "@/features/billing/components/invoice-editor";
import { getInvoice } from "@/features/billing/invoices";
import { invoiceName, quickLines } from "@/lib/invoice";

export const dynamic = "force-dynamic";

/** Changing an invoice, while it isn't paid or voided (Sean, Dec 2026). */
export default async function EditInvoicePage({ params }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) notFound();
  const found = await getInvoice(Number(id));
  if (!found || !found.canEdit) notFound();
  const { invoice, items, project, funding } = found;
  if (invoice.voided || found.paidAt) redirect(`/billing/invoices/${invoice.id}`);
  const initial = {
    id: invoice.id, number: invoice.number, projectId: invoice.projectId, paymentId: invoice.paymentId,
    invoiceDate: invoice.invoiceDate, dueDate: invoice.dueDate, from: invoice.from, to: invoice.to, showLeads: invoice.showLeads, note: invoice.note,
    lines: invoice.lines.map((l, i) => ({ key: l.key ?? `x${i}`, label: l.label, qty: Number(l.qty), rate: Number(l.rate) })),
    items,
  };
  return (
    <>
      <Topbar title={`Edit ${invoiceName(invoice.number)}`} sub={`${project?.client?.name ?? "—"} · ${project?.name ?? "—"}`} />
      <div className="flex-1 p-4 sm:p-6">
        <InvoiceEditor initial={initial} project={project ?? { name: "—" }} quick={quickLines(funding ?? {})} cancelHref={`/billing/invoices/${invoice.id}`} />
      </div>
    </>
  );
}

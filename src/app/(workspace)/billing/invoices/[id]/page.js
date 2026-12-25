import { notFound } from "next/navigation";
import { Pencil, Printer } from "lucide-react";
import Link from "@/components/shared/intent-link";
import Topbar from "@/components/layout/topbar";
import ToneBadge from "@/components/shared/tone-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import VoidInvoice from "@/features/billing/components/void-invoice";
import ShareInvoice from "@/features/billing/components/share-invoice";
import { getInvoice } from "@/features/billing/invoices";
import { invoiceName } from "@/lib/invoice";
import { usd } from "@/lib/funding";
import { mediumDate } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * An invoice (Sean, Dec 2026): as it prints, with Print (or save it as a PDF from the print dialog), Edit and Void
 * while it isn't paid, and whether it's paid (marked on Payments Due); sent to the client or not (Sean, Dec 2026: they see
 * an invoice only once it's sent, and only while their client's Invoices switch is on).
 */
export default async function InvoicePage({ params }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) notFound();
  const found = await getInvoice(Number(id));
  if (!found) notFound();
  const { invoice, project, paidAt, canEdit, clientSees } = found;
  const name = invoiceName(invoice.number);
  const status = invoice.voided ? <ToneBadge tone="rose">Void</ToneBadge>
    : paidAt ? <ToneBadge tone="emerald">Paid {mediumDate(paidAt.slice(0, 10))}</ToneBadge> : <ToneBadge tone="amber">Unpaid</ToneBadge>;
  return (
    <>
      <Topbar title={name} sub={`${project?.client?.name ?? "—"} · ${project?.name ?? "—"} · ${usd(invoice.total)}`} />
      <div className="flex-1 space-y-4 p-4 sm:p-6" data-invoice-page={invoice.id}>
        <div className="flex flex-wrap items-center gap-2">
          <span data-invoice-status={invoice.voided ? "void" : paidAt ? "paid" : "unpaid"}>{status}</span>
          {!invoice.voided ? (
            <span data-invoice-shared={invoice.sharedAt ? "yes" : "no"}>
              {invoice.sharedAt ? <ToneBadge tone="sky">Sent to client {mediumDate(invoice.sharedAt.slice(0, 10))}</ToneBadge> : <ToneBadge tone="slate">Not sent to client</ToneBadge>}
            </span>
          ) : null}
          {project?.client ? <Link href={`/billing?view=invoices&client=${project.client.id}&rep=all&from=${invoice.invoiceDate.slice(0, 8)}01&to=${invoice.invoiceDate}`}
            className="text-xs text-muted-foreground hover:text-primary hover:underline">All of {project.client.name}&apos;s invoices</Link> : null}
          <div className="ml-auto flex items-center gap-2">
            {canEdit && !invoice.voided && clientSees !== null ? <ShareInvoice id={invoice.id} shared={Boolean(invoice.sharedAt)} /> : null}
            <Button asChild size="sm" variant="outline"><a href={`/api/billing/invoices/${invoice.id}/print?print=1`} target="_blank" rel="noopener" data-invoice-print><Printer /> Print or save PDF</a></Button>
            {canEdit && !invoice.voided && !paidAt ? (
              <>
                <Button asChild size="sm" variant="outline"><Link href={`/billing/invoices/${invoice.id}/edit`} data-invoice-edit><Pencil /> Edit</Link></Button>
                <VoidInvoice id={invoice.id} name={name} />
              </>
            ) : null}
          </div>
        </div>
        <Card className="overflow-hidden p-0">
          <iframe src={`/api/billing/invoices/${invoice.id}/print`} title={name} className="h-[1100px] w-full border-0 bg-white" data-invoice-frame />
        </Card>
        {!invoice.voided && clientSees === false ? (
          <p className="text-xs text-muted-foreground" data-invoice-client-off>
            {project?.client?.name ?? "The client"} doesn&apos;t see invoices on their end yet: an administrator turns that on with Invoices on their client page{invoice.sharedAt ? ". Until then this one stays hidden from them." : "."}
          </p>
        ) : null}
        {paidAt || invoice.voided ? null : (
          <p className="text-xs text-muted-foreground">
            {invoice.paymentId ? "It's for an installment: mark that installment paid on Payments Due." : "Mark it paid on Payments Due once the client pays."}
          </p>
        )}
      </div>
    </>
  );
}

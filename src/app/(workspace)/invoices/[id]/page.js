import { notFound } from "next/navigation";
import { Printer } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import ToneBadge from "@/components/shared/tone-badge";
import { BackLink } from "@/components/layout/screen-trail";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getMyInvoices } from "@/features/billing/invoices";
import { invoiceName } from "@/lib/invoice";
import { usd } from "@/lib/funding";
import { mediumDate } from "@/lib/format";
import { getCurrentUser } from "@/lib/server/session";

export const dynamic = "force-dynamic";

/** One of a client's invoices sent to them (Sean, Dec 2026): as it prints, with Print or save PDF, and whether it's paid. */
export default async function MyInvoicePage({ params }) {
  const { id } = await params;
  const me = await getCurrentUser();
  if (me?.role !== "client" || !me.clientInvoices || !/^[1-9]\d{0,17}$/.test(id)) notFound();
  const invoice = ((await getMyInvoices()) ?? []).find((i) => i.id === Number(id));
  if (!invoice) notFound();
  const name = invoiceName(invoice.number);
  return (
    <>
      <Topbar title={name} sub={`${invoice.project} · ${usd(invoice.total)}`} />
      <div className="flex-1 space-y-4 p-4 sm:p-6" data-my-invoice-page={invoice.id}>
        <div className="flex flex-wrap items-center gap-2">
          <BackLink href="/invoices" label="Invoices" />
          <span data-my-invoice-status={invoice.paidAt ? "paid" : "unpaid"}>
            {invoice.paidAt ? <ToneBadge tone="emerald">Paid {mediumDate(invoice.paidAt.slice(0, 10))}</ToneBadge>
              : <ToneBadge tone="amber">{invoice.dueDate ? `Due ${mediumDate(invoice.dueDate)}` : "Unpaid"}</ToneBadge>}
          </span>
          <div className="ml-auto">
            <Button asChild size="sm" variant="outline"><a href={`/api/billing/invoices/${invoice.id}/print?print=1`} target="_blank" rel="noopener" data-invoice-print><Printer /> Print or save PDF</a></Button>
          </div>
        </div>
        <Card className="overflow-hidden p-0">
          <iframe src={`/api/billing/invoices/${invoice.id}/print`} title={name} className="h-[1100px] w-full border-0 bg-white" data-invoice-frame />
        </Card>
      </div>
    </>
  );
}

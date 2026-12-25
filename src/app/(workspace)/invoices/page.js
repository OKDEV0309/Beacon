import { notFound } from "next/navigation";
import { Receipt } from "lucide-react";
import Link from "@/components/shared/intent-link";
import Topbar from "@/components/layout/topbar";
import ToneBadge from "@/components/shared/tone-badge";
import SectionHeader from "@/components/shared/section-header";
import { Card } from "@/components/ui/card";
import { getMyInvoices } from "@/features/billing/invoices";
import { invoiceName } from "@/lib/invoice";
import { usd } from "@/lib/funding";
import { mediumDate } from "@/lib/format";
import { getCurrentUser } from "@/lib/server/session";

export const dynamic = "force-dynamic";

/**
 * A client's invoices (Sean, Dec 2026): the ones sent to them, while an administrator has their Invoices switch on;
 * each to open and print or save as a PDF, and whether it's paid.
 */
export default async function MyInvoicesPage() {
  const me = await getCurrentUser();
  if (me?.role !== "client" || !me.clientInvoices) notFound();
  const invoices = (await getMyInvoices()) ?? [];
  return (
    <>
      <Topbar title="Invoices" sub="The invoices we've sent you" />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <Card data-my-invoices>
          <SectionHeader label={`Invoices · ${invoices.length}`} icon={Receipt} />
          {invoices.length ? (
            <div className="divide-y divide-[var(--panel-border)]">
              {invoices.map((i) => (
                <Link key={i.id} href={`/invoices/${i.id}`} data-list-row data-my-invoice={i.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-muted/50">
                  <span className="min-w-0">
                    <span className="font-medium">{invoiceName(i.number)}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {i.project} · {mediumDate(i.invoiceDate)}{i.from && i.to ? ` · for ${mediumDate(i.from)} – ${mediumDate(i.to)}` : ""}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    {i.paidAt ? <ToneBadge tone="emerald">Paid</ToneBadge>
                      : <ToneBadge tone="amber">{i.dueDate ? `Due ${mediumDate(i.dueDate)}` : "Unpaid"}</ToneBadge>}
                    <span className="font-semibold tabular-nums">{usd(i.total)}</span>
                  </span>
                </Link>
              ))}
            </div>
          ) : <p className="p-6 text-sm text-muted-foreground" data-my-invoices-none>No invoices yet. They show here once we send them.</p>}
        </Card>
      </div>
    </>
  );
}

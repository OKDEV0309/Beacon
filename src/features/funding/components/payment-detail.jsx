"use client";

import { useState, useTransition } from "react";
import Link from "@/components/shared/intent-link";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { reach } from "@/lib/reach";
import { getPaymentItems } from "@/features/funding/actions";
import { formatIso } from "@/lib/dates";
import { periodEnd, usd } from "@/lib/funding";
import { cn } from "@/lib/utils";

const plural = (n, one) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/**
 * A payment's amount, a green box that opens what it is for (Sean, Dec 2026: "when I click on the green box,
 * it opens a listing of what the $500 is for… the 1 invalid would be a negative amount"). A bill for what was
 * produced lists every lead and appointment of its period; an invalid one is listed at minus its rate, and
 * the total is all of them at their rates less the invalid ones: what the client is charged. An installment shows its parts.
 */
export default function PaymentDetail({ payment: p }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [pending, start] = useTransition();
  const from = p.kind === "installment" ? null : p.period;
  const to = periodEnd(p);
  const produced = Boolean(from && to);

  const onOpen = (o) => {
    setOpen(o);
    if (o && produced && !items && !pending) {
      start(async () => {
        const r = await reach(() => getPaymentItems(p.projectId, from, to));
        if (r.ok) setItems(r.data);
        else setError(r.error);
      });
    }
  };

  const billed = (items ?? []).filter((i) => i.billed);
  const notBilled = (items ?? []).filter((i) => !i.billed);
  const credits = billed.filter((i) => i.invalid);
  const gross = billed.reduce((s, i) => s + i.rate, 0);
  const credit = credits.reduce((s, i) => s + i.rate, 0);
  const count = (kind, list) => list.filter((i) => i.kind === kind).length;
  const other = Math.round((Number(p.amount) - Number(p.fees || 0) - Number(p.select || 0)) * 100) / 100;

  // An invoice's payment: the amount opens the invoice itself (Sean, Dec 2026, Billing phase 2).
  if (p.kind === "invoice" && p.invoiceId) {
    return (
      <Link href={`/billing/invoices/${p.invoiceId}`} data-payment-amount data-payment-detail={p.id} title="Open the invoice"
        className={cn("rounded-md border px-2.5 py-1 text-sm font-semibold tabular-nums transition-colors",
          p.paidAt ? "border-[var(--panel-border)] text-muted-foreground hover:bg-muted"
            : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300")}>
        {usd(p.amount)}
      </Link>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpen}>
      <DialogTrigger asChild>
        <button type="button" data-payment-amount data-payment-detail={p.id ?? `${p.projectId}-${p.period}`}
          title="What this is for"
          className={cn(
            "rounded-md border px-2.5 py-1 text-sm font-semibold tabular-nums transition-colors",
            p.paidAt ? "border-[var(--panel-border)] text-muted-foreground hover:bg-muted"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300",
          )}>
          {usd(p.amount)}
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{usd(p.amount)} · {p.client ? `${p.client} · ` : ""}{p.label}</DialogTitle>
          <DialogDescription>
            {p.project ? `${p.project} · ` : ""}
            {p.kind === "accruing" ? `So far: billed when the period ends, due ${formatIso(p.due, "medium")}.`
              : p.due ? `Due ${formatIso(p.due, "medium")}.` : "No due date."}
          </DialogDescription>
        </DialogHeader>

        {!produced ? (
          <div className="space-y-1 text-sm" data-payment-parts>
            {p.leads ? <Row label={plural(p.leads, "lead")} /> : null}
            {p.appts ? <Row label={plural(p.appts, "appointment")} /> : null}
            {other > 0 ? <Row label={p.leads || p.appts ? "The program's share" : "The program"} value={usd(other)} /> : null}
            {p.fees ? <Row label="Setup and list fees" value={usd(p.fees)} /> : null}
            {p.select ? <Row label="Signature Select" value={usd(p.select)} /> : null}
            <Row label="Total" value={usd(p.amount)} strong />
            <p className="pt-2 text-xs text-muted-foreground">An installment of the program&apos;s plan (set under Edit on the project&apos;s page), not tied to the leads of a period.</p>
          </div>
        ) : error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !items ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="space-y-3 text-sm" data-payment-items>
            <p className="text-muted-foreground">
              {formatIso(from, "medium")} – {formatIso(to, "medium")}: {plural(count("lead", billed), "lead")} and {plural(count("appointment", billed), "appointment")} billed
              {credits.length ? `, ${credits.length} invalid` : ""}.
            </p>
            {billed.length ? (
              <div className="max-h-[50vh] overflow-y-auto rounded-md border border-[var(--panel-border)]">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-[var(--panel)] text-left text-xs text-muted-foreground">
                    <tr><th className="px-3 py-1.5 font-medium">Created</th><th className="px-3 py-1.5 font-medium">Type</th><th className="px-3 py-1.5 font-medium">Lead</th><th className="px-3 py-1.5 text-right font-medium">Amount</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--panel-border)]">
                    {billed.map((i) => (
                      <tr key={`${i.kind}-${i.apptId ?? i.leadId}`} data-item={i.kind} data-item-invalid={i.invalid || undefined}>
                        <td className="whitespace-nowrap px-3 py-1.5">{formatIso(i.at, "medium")}</td>
                        <td className="px-3 py-1.5">{i.kind === "lead" ? "Lead" : "Appointment"}{i.invalid ? <span className="ml-1.5 rounded bg-rose-500/10 px-1.5 py-px text-[0.65rem] font-semibold text-rose-600 dark:text-rose-400">Invalid</span> : null}</td>
                        <td className="px-3 py-1.5">{i.leadId ? <Link href={`/leads/${i.leadId}`} className="hover:text-primary hover:underline">{i.name}</Link> : i.name}</td>
                        <td className={cn("whitespace-nowrap px-3 py-1.5 text-right tabular-nums", i.invalid && "text-rose-600 dark:text-rose-400")}>
                          {i.invalid ? `−${usd(i.rate)}` : usd(i.rate)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="text-muted-foreground">Nothing produced in this period.</p>}
            <div className="space-y-1">
              <Row label={`All ${plural(billed.length, "item")} at their rates`} value={usd(gross)} />
              {credits.length ? <Row label={`Invalid, not charged (${credits.length})`} value={`−${usd(credit)}`} credit /> : null}
              <Row label="Charged" value={usd(gross - credit)} strong />
              {Math.abs(gross - credit - Number(p.amount)) >= 0.01 && p.kind !== "accruing" ? (
                <p className="text-xs text-amber-600 dark:text-amber-400" data-items-changed>
                  {p.paidAt ? `It was paid at ${usd(p.amount)}` : `The bill was ${usd(p.amount)} when this page opened`}; leads or appointments marked or cleared since change what this period comes to now.
                </p>
              ) : null}
            </div>
            {notBilled.length ? (
              <p className="text-xs text-muted-foreground">
                Not on this bill: {[count("lead", notBilled) && plural(count("lead", notBilled), "lead"), count("appointment", notBilled) && plural(count("appointment", notBilled), "appointment")].filter(Boolean).join(" and ")} the program&apos;s installments pay for.
              </p>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value, strong, credit }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", strong && "border-t border-[var(--panel-border)] pt-1 font-semibold")}>
      <span>{label}</span>
      {value ? <span className={cn("tabular-nums", credit && "text-rose-600 dark:text-rose-400")}>{value}</span> : null}
    </div>
  );
}

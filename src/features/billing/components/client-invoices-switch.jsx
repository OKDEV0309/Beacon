"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { reach } from "@/lib/reach";
import { setClientInvoices } from "@/features/billing/invoice-actions";
import { cn } from "@/lib/utils";

/**
 * Whether a client's people see their invoices (Sean, Dec 2026: "an on/off switch at client level on admin side"). On,
 * they have an Invoices page with the invoices sent to them; nothing is shown before an invoice is sent.
 */
export default function ClientInvoicesSwitch({ companyId, on: start }) {
  const [on, setOn] = useState(Boolean(start));
  const [pending, begin] = useTransition();
  const flip = () => {
    const next = !on;
    setOn(next);
    begin(async () => {
      const r = await reach(() => setClientInvoices(companyId, next));
      if (r.ok) toast.success(next ? "Invoices on: their people see the invoices sent to them" : "Invoices off: their people see none");
      else {
        setOn(!next);
        toast.error(r.error);
      }
    });
  };
  return (
    <button type="button" role="switch" aria-checked={on} onClick={flip} disabled={pending} data-client-invoices-switch={on ? "on" : "off"}
      className="group inline-flex items-center gap-2 text-sm">
      <span className={cn("relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors", on ? "bg-primary" : "bg-muted-foreground/30")}>
        <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform", on ? "translate-x-4" : "translate-x-0.5")} />
      </span>
      {on ? "On" : "Off"}
    </button>
  );
}

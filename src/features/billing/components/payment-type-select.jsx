"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { PAYMENT_TYPES } from "@/lib/billing";
import { setPaymentType } from "../actions";

/** How a client pays (ACH, check, card), set right on the monthly bill. */
export default function PaymentTypeSelect({ clientId, value, client }) {
  const [current, setCurrent] = useState(value ?? "");
  const [pending, start] = useTransition();
  const change = (next) => {
    const before = current;
    setCurrent(next);
    start(async () => {
      const res = await setPaymentType(clientId, next || null);
      if (!res?.ok) { setCurrent(before); toast.error(res?.error ?? "Couldn't save how they pay."); }
    });
  };
  return (
    <select value={current} disabled={pending} onChange={(e) => change(e.target.value)} aria-label={`How ${client} pays`}
      data-billing-payment={clientId}
      className="h-7 rounded-md border border-[var(--panel-border)] bg-transparent px-1.5 text-xs disabled:opacity-60">
      <option value="">—</option>
      {PAYMENT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
    </select>
  );
}

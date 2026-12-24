"use client";

import { useActionState, useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { setFirstInvoiceNumber } from "../invoice-actions";

/** The number invoices start from (Sean: "start them from whatever # you want and they'll grow from there"). */
export default function InvoiceNumbers({ first, next }) {
  const [state, action, pending] = useActionState(setFirstInvoiceNumber, null);
  const seen = useRef(null);
  useEffect(() => {
    if (!state || seen.current === state) return;
    seen.current = state;
    if (state.ok) toast.success(`Invoices start at #${state.data.first}.`);
    else toast.error(state.error);
  }, [state]);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 text-sm" data-invoice-numbers>
      <label htmlFor="invoice-first" className="text-xs text-muted-foreground">Invoice numbers start at</label>
      <Input id="invoice-first" name="first" inputMode="numeric" defaultValue={first} className="h-8 w-28" aria-label="First invoice number" />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : null} Save</Button>
      <span className="text-xs text-muted-foreground" data-invoice-next={next}>The next invoice is #{next}.</span>
    </form>
  );
}

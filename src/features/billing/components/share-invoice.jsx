"use client";

import { useTransition } from "react";
import { Send, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { reach } from "@/lib/reach";
import { shareInvoice } from "../invoice-actions";

/** An invoice sent to the client (seen on their Invoices page), or taken back. */
export default function ShareInvoice({ id, shared }) {
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    const r = await reach(() => shareInvoice(id, !shared));
    if (r.ok) toast.success(shared ? "Taken back: the client no longer sees it." : "Sent: the client sees it on their Invoices page.");
    else toast.error(r.error ?? "Couldn't change it.");
  });
  return shared ? (
    <Button type="button" size="sm" variant="outline" onClick={run} disabled={pending} data-invoice-unshare><Undo2 /> Take back from client</Button>
  ) : (
    <Button type="button" size="sm" onClick={run} disabled={pending} data-invoice-share><Send /> Send to client</Button>
  );
}

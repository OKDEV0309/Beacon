"use client";

import { useState, useTransition } from "react";
import { Ban } from "lucide-react";
import { toast } from "sonner";
import ConfirmDialog from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { voidInvoice } from "../invoice-actions";

/** Voiding an invoice, after asking: its payment taken off, the bills it replaced put back. */
export default function VoidInvoice({ id, name }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    const res = await voidInvoice(id);
    if (res?.ok) { toast.success(`${name} voided.`); setOpen(false); }
    else toast.error(res?.error ?? "Couldn't void it.");
  });
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-invoice-void><Ban /> Void</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} pending={pending} onConfirm={run} confirm="Void" icon={<Ban />}
        title={`Void ${name}?`}
        description="It stays on file marked void and is no longer owed. Any monthly bill it replaced on Payments Due comes back, and its leads and appointments can go on another invoice." />
    </>
  );
}

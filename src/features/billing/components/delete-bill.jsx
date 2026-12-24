"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import ConfirmDialog from "@/components/shared/confirm-dialog";
import { deleteBill } from "../actions";

/** Deleting a saved bill, after asking. */
export default function DeleteBill({ id, name }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    const res = await deleteBill(id);
    if (res?.ok) { toast.success("Saved bill deleted."); setOpen(false); }
    else toast.error(res?.error ?? "Couldn't delete it.");
  });
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Delete ${name}`} data-billing-saved-delete={id}
        className="rounded p-1 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-500">
        <Trash2 className="size-4" />
      </button>
      <ConfirmDialog open={open} onOpenChange={setOpen} pending={pending} onConfirm={run}
        title="Delete this saved bill?" description={`${name} will be gone for good. The billing itself isn't touched: the bill can be made again.`} />
    </>
  );
}

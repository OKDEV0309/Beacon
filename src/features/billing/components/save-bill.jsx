"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Archive, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { saveBill } from "../actions";

/** Saving the monthly bill as it stands now, with a label, to Saved bills (Sean: "archived in the system"). */
export default function SaveBill({ params, days }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(saveBill, null);
  const seen = useRef(null);
  useEffect(() => {
    if (!state || seen.current === state) return;
    seen.current = state;
    if (state.ok) { toast.success("Bill saved. Find it under Saved bills."); setOpen(false); }
    else toast.error(state.error);
  }, [state]);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-billing-save
        className="flex items-center gap-1.5 rounded-md border border-[var(--panel-border)] px-2.5 py-1 text-[0.66rem] font-bold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary">
        <Archive className="size-3.5" /> Save bill
      </button>
      <Dialog open={open} onOpenChange={(o) => (o || !pending) && setOpen(o)}>
        <DialogContent className="max-w-md">
          <form action={action} data-billing-save-form>
            <DialogHeader>
              <DialogTitle>Save this bill</DialogTitle>
              <DialogDescription>
                {days}: the bill as it stands now, kept under Saved bills to download again later. Later changes won&apos;t touch it.
              </DialogDescription>
            </DialogHeader>
            {Object.entries(params).map(([k, v]) => (v == null || v === "" ? null : <input key={k} type="hidden" name={k} value={String(v)} />))}
            <label className="mt-4 block text-sm">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">Label (optional)</span>
              <Input name="label" maxLength={200} placeholder="Label" autoComplete="off" />
            </label>
            <DialogFooter className="mt-4">
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
              <Button type="submit" disabled={pending} data-billing-save-confirm>
                {pending ? <Loader2 className="animate-spin" /> : <Archive />} {pending ? "Saving…" : "Save bill"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

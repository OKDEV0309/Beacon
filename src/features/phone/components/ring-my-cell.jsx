"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { lineNumberLabel } from "@/lib/phone-lines";
import { saveMyCell } from "@/features/phone/greeting-actions";

/**
 * Ring my cell (Sean, Dec 2026: "Yes, if we can turn that on/off as needed"): calls to you ring your cell as well as
 * Lighthouse in the browser; you press 1 on the cell to take one (your cell's own voicemail never does, so a call you
 * miss still goes to your Lighthouse voicemail). `me`: { ring_cell, cell_number, mobile }.
 */
export default function RingMyCell({ me }) {
  const [on, setOn] = useState(Boolean(me.ring_cell));
  const [cell, setCell] = useState(me.cell_number ? lineNumberLabel(me.cell_number) : me.mobile ?? "");
  const [pending, start] = useTransition();
  const save = (next, message) => start(async () => {
    const fd = new FormData();
    fd.set("on", String(next));
    fd.set("cell", cell);
    const res = await saveMyCell(fd);
    if (!res?.ok) { toast.error(res?.error ?? "It could not be saved."); return; }
    setOn(next);
    if (res.data.cell) setCell(lineNumberLabel(res.data.cell));
    toast.success(message ?? (next ? "Calls ring your cell too" : "Calls ring Lighthouse only"));
  });
  return (
    <div className="space-y-3 px-5 py-4 text-sm" data-ring-my-cell={on ? "on" : "off"}>
      <div className="flex items-start justify-between gap-4">
        <p className="text-muted-foreground">
          Calls to you (your extension, and lines that ring you) ring your cell as well as Lighthouse. Answer, then press 1
          to take the call. Not taken: it goes to your Lighthouse voicemail, as now.
        </p>
        <button type="button" role="switch" aria-checked={on} aria-label="Ring my cell" disabled={pending} onClick={() => save(!on)} data-ring-cell-switch
          className={cn("relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60",
            on ? "bg-primary" : "bg-muted-foreground/30")}>
          <span className={cn("inline-block size-4 transform rounded-full bg-white shadow transition-transform", on ? "translate-x-4" : "translate-x-0.5")} />
        </button>
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); save(on, "Cell number saved"); }}>
        <label className="min-w-0 flex-1">
          <span className="mb-1 block text-xs text-muted-foreground">My cell number</span>
          <Input name="cell" value={cell} onChange={(e) => setCell(e.target.value)} inputMode="tel" autoComplete="tel" maxLength={20} data-ring-cell-number />
        </label>
        <Button type="submit" size="sm" variant="outline" disabled={pending}>Save</Button>
      </form>
    </div>
  );
}

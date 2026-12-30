"use client";

import { useState } from "react";
import { Menu, NotebookPen } from "lucide-react";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import SidebarNav from "@/components/layout/sidebar-nav";
import { useScratchpad } from "@/features/scratchpad/scratchpad";

export default function MobileNav() {
  const [open, setOpen] = useState(false);
  const pad = useScratchpad();
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          className="flex size-9 items-center justify-center rounded-md border bg-card/80 text-muted-foreground transition-all duration-150 hover:bg-primary/10 hover:text-primary active:scale-95 md:hidden"
          aria-label="Open menu"
        >
          <Menu className="size-4" />
        </button>
      </SheetTrigger>
      <SheetContent side="left" className="p-0">
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        {/* The Scratchpad (Sean, Dec 2026), for those who have it: here on a phone, whose top bar has no room for its button. */}
        {pad ? (
          <button type="button" data-scratchpad-menu onClick={() => { pad.toggle(); setOpen(false); }}
            className="mx-3 mt-14 flex w-[calc(100%-1.5rem)] items-center gap-2 rounded-lg border border-amber-400/60 bg-amber-300/25 px-3 py-2 text-sm font-semibold text-amber-800 transition-colors hover:bg-amber-300/40 dark:text-amber-200">
            <NotebookPen className="size-4" aria-hidden />
            {pad.open ? "Close the Scratchpad" : "Scratchpad"}
          </button>
        ) : null}
        <SidebarNav onNavigate={() => setOpen(false)} forceExpanded />
      </SheetContent>
    </Sheet>
  );
}

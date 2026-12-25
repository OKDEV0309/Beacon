"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { dashboardHref } from "@/features/dashboard/components/period-switch";
import { cn } from "@/lib/utils";

/**
 * A small drop-down on a dashboard tile, as short as its note line (Nov 2026: Conversion's renewal month and
 * year): `options` [[value, label]], the one chosen `current`, kept in the address as `param` with the other
 * tiles' choices (`params`).
 *
 * The pick shows at once, turning while the dashboard is fetched again (its tile's figure and bars dimmed till
 * then, globals.css), and a note says when it's in (Sean, Dec 2026: "no notification to confirm the change …
 * the process takes some time"). `tile` names the tile on that note.
 */
export default function TileMenu({ param, current, options, params = {}, label, tile }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [picked, setPicked] = useState(null); // [value, text] while it loads
  const waiting = useRef(null);

  const choose = (value, text) => {
    if (String(value) === String(current)) return;
    setPicked([value, text]);
    waiting.current = text;
    start(() => router.push(dashboardHref(params, { [param]: value }), { scroll: false }));
  };

  // In: the note, and the address's choice shown again.
  useEffect(() => {
    if (pending || !waiting.current) return;
    toast.success(`${tile ? `${tile}: ` : ""}${label ? `${label.toLowerCase()} ` : ""}${waiting.current}`, { id: `tile-menu-${param}` });
    waiting.current = null;
    setPicked(null);
  }, [pending, tile, label, param]);

  const showing = picked ?? options.find(([v]) => String(v) === String(current)) ?? [current, current];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} data-tile-menu={param} data-tile-pending={pending || undefined} aria-busy={pending || undefined}
          className="-my-0.5 inline-flex items-center gap-0.5 rounded-md border border-[var(--panel-border)] bg-background/40 px-1.5 text-[0.6rem] font-semibold uppercase leading-4 tracking-[0.08em] text-primary transition-colors hover:border-primary/40">
          {showing[1]}
          {pending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <ChevronDown className="size-3" aria-hidden />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-72 min-w-24 overflow-y-auto">
        {options.map(([value, text]) => (
          <DropdownMenuItem key={value} onSelect={() => choose(value, text)} data-tile-option={value}
            className={cn("cursor-pointer text-xs", String(value) === String(showing[0]) && "font-semibold text-primary")}>
            {text}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

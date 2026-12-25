"use client";

import { cn } from "@/lib/utils";

/**
 * Whom a chat or a group is picked from (Sean, Dec 2026: "Default should come up with Signature staff … I don't want
 * someone to accidentally select a client in a group chat"): Signature's people, or a client's (a manager's: the
 * clients on their own projects). Signature to start with; a client is picked from Clients on purpose.
 */
export const SIDES = [["staff", "Signature"], ["clients", "Clients"]];
export const onSide = (p, side) => (side === "clients" ? Boolean(p.client) : !p.client);

export default function PeopleSide({ side, onSide: pick, people = [], picked = [], className }) {
  const count = (k) => people.filter((p) => onSide(p, k)).length;
  const chosen = (k) => people.filter((p) => onSide(p, k) && picked.includes(p.id)).length;
  return (
    <div role="tablist" aria-label="Whom to pick from" className={cn("grid grid-cols-2 gap-1 rounded-lg bg-muted p-1", className)} data-people-side={side}>
      {SIDES.map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={side === k} onClick={() => pick(k)} data-people-side-tab={k}
          className={cn("flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold transition-colors",
            side === k ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {label}
          <span className="tabular-nums font-normal text-muted-foreground">{count(k)}</span>
          {chosen(k) ? (
            <span className={cn("whitespace-nowrap rounded-full px-1.5 text-[0.6rem] font-bold", k === "clients" ? "bg-amber-500/20 text-amber-700 dark:text-amber-300" : "bg-primary/15 text-primary")}>
              {chosen(k)} picked
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

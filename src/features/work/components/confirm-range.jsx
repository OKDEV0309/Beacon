"use client";

import Link from "@/components/shared/intent-link";
import DateRangePicker from "@/components/shared/date-range-picker";
import { addDays } from "@/lib/dates";
import { cn } from "@/lib/utils";

// Looking ahead: the appointments still to confirm are coming up, not past.
const AHEAD = [
  ["Today", (t) => [t, t]],
  ["Tomorrow", (t) => [addDays(t, 1), addDays(t, 1)]],
  ["Next 3 days", (t) => [t, addDays(t, 3)]],
  ["Next 7 days", (t) => [t, addDays(t, 7)]],
  ["Next 14 days", (t) => [t, addDays(t, 14)]],
  ["Next 30 days", (t) => [t, addDays(t, 30)]],
];

const chip = (on) => cn(
  "flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors",
  on ? "border-primary bg-primary/15 text-primary" : "border-[var(--panel-border)] text-muted-foreground hover:border-primary/40 hover:text-primary"
);

/**
 * Which appointments to confirm My Projects lists (Sean, Dec 2026: "the list is too long for managers to scroll
 * through… only include the next 3 days as the default… they can filter the date range if needed"): the next three
 * days (the default), all of them, or days of their own. `view`: "soon" | "all" | "range"; `from`/`to` the days shown.
 */
export default function ConfirmRange({ view, from, to }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5" data-confirm-range={view}>
      <Link href="/work" scroll={false} className={chip(view === "soon")} data-confirm-range-soon>Next 3 days</Link>
      <Link href="/work?ca=1" scroll={false} className={chip(view === "all")} data-confirm-range-all>All</Link>
      <form className="inline-flex" action="/work">
        <DateRangePicker key={`${view}:${from}:${to}`} fromName="cf" toName="ct" quick={AHEAD} ahead maxDays={366}
          defaultFrom={view === "range" ? from : undefined} defaultTo={view === "range" ? to : undefined} active={view === "range"} />
      </form>
    </span>
  );
}

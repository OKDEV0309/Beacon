"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarRange, ChevronDown } from "lucide-react";
import Calendar from "@/components/shared/calendar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { addDays, addMonths, daysBetween, formatIso, formatRange, monthStart, parseTypedDate, todayIso, weekdayOf } from "@/lib/dates";
import { cn } from "@/lib/utils";

/** Ranges one click away, worked out from today. Weeks start on Monday. */
const QUICK = [
  ["Today", (t) => [t, t]],
  ["Yesterday", (t) => [addDays(t, -1), addDays(t, -1)]],
  ["This week", (t) => [addDays(t, -((weekdayOf(t) + 6) % 7)), t]],
  ["Last 7 days", (t) => [addDays(t, -6), t]],
  ["Last 30 days", (t) => [addDays(t, -29), t]],
  ["This month", (t) => [monthStart(t), t]],
  ["Last month", (t) => [monthStart(addMonths(t, -1)), addDays(monthStart(t), -1)]],
  ["This year", (t) => [`${t.slice(0, 4)}-01-01`, t]],
];

/**
 * A day typed in (Sean, Dec 2026: "type in a to and from date instead of having to click back through each
 * month"): 03/14/2025, 3/14/25, Mar 14 2025, 2025-03-14, today… Read when it's left or on Enter.
 */
function TypedDay({ label, value, onCommit, onEnter, max, today, dataKey }) {
  const shown = value ? formatIso(value, "numeric") : "";
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(shown); setBad(false); }, [shown]);
  const commit = () => {
    if (!text.trim()) { setBad(false); return value ?? null; }
    const iso = parseTypedDate(text, { today });
    if (!iso || (max && iso > max)) { setBad(true); return undefined; }
    setBad(false);
    setText(formatIso(iso, "numeric"));
    onCommit(iso);
    return iso;
  };
  return (
    <label className="flex flex-1 flex-col gap-1 text-[0.66rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
      {label}
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={text}
        placeholder="MM/DD/YYYY"
        aria-invalid={bad || undefined}
        data-range-typed={dataKey}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          const iso = commit();
          if (iso !== undefined) onEnter?.(iso);
        }}
        className={cn(
          "h-8 w-full rounded-md border bg-transparent px-2.5 text-sm font-normal normal-case tracking-normal text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          bad ? "border-destructive" : "border-[var(--panel-border)]"
        )}
      />
      {bad ? <span className="font-medium normal-case tracking-normal text-destructive" role="alert">{max && parseTypedDate(text, { today }) > max ? "That's after the last day allowed." : "Not a date we can read."}</span> : null}
    </label>
  );
}

/**
 * Pick a span of days: type the first and last days in (Dec 2026), or on two months side by side (one on a phone), click the
 * first day and the last, or take a quick range from the list. Apply puts
 * the days in hidden inputs (`fromName`, `toName`) and submits the form the
 * picker sits in, so a GET report form needs nothing else.
 *
 *   maxDays   the longest span allowed
 *   max       the last day that can be chosen ("today" for the viewer's today)
 *   active    draws the trigger as the current choice
 *   quick     the one-click ranges, [label, (today) => [from, to]], in place of the usual ones (looking back);
 *             a list looking ahead, say (the appointments to confirm, Dec 2026)
 *   ahead     the calendar opens on this month and the next (the chosen first day's), not the last and this
 */
export default function DateRangePicker({
  fromName = "from", toName = "to", defaultFrom, defaultTo, max, maxDays = 366, active = false, quick = QUICK, ahead = false, className,
}) {
  const today = todayIso();
  const hi = max === "today" ? today : max || null;
  const [range, setRange] = useState({ from: defaultFrom ?? null, to: defaultTo ?? null });
  const [draft, setDraft] = useState(range);
  const [hover, setHover] = useState(null);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => (ahead ? monthStart(defaultFrom ?? today) : monthStart(addMonths(defaultTo ?? today, -1))));
  const [wide, setWide] = useState(true);
  const hiddenFrom = useRef(null);

  // Two months where there is room for them.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 640px)");
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const reopen = (o) => {
    setOpen(o);
    if (o) {
      setDraft(range);
      setHover(null);
      setMonth(ahead ? monthStart(range.from ?? today) : monthStart(wide ? addMonths(range.to ?? today, -1) : range.to ?? today));
    }
  };

  // First click starts a range, the second ends it (in either order). The first day clicked again (twice, on a page
  // slow to answer: Sean, Dec 2026) still waits for the last; Apply with only a first day is that day alone.
  const pick = (iso) => {
    if (!draft.from || draft.to) setDraft({ from: iso, to: null });
    else if (iso === draft.from) return;
    else setDraft(iso < draft.from ? { from: iso, to: draft.from } : { from: draft.from, to: iso });
  };

  // A typed first or last day: the calendar goes to it; typed the wrong way round, the two swap.
  const typedFrom = (iso) => {
    setDraft((d) => (d.to && iso > d.to ? { from: d.to, to: iso } : { from: iso, to: d.to }));
    setMonth(monthStart(iso));
  };
  const typedTo = (iso) => {
    setDraft((d) => (!d.from ? { from: iso, to: null } : iso < d.from ? { from: iso, to: d.from } : { from: d.from, to: iso }));
    setMonth(monthStart(wide ? addMonths(iso, -1) : iso));
  };

  const span = draft.from && draft.to ? daysBetween(draft.from, draft.to) + 1 : 0;
  const tooLong = span > maxDays;

  const apply = (from, to) => {
    setRange({ from, to });
    setOpen(false);
    // Hidden inputs take the new values on the next render; submit after it.
    requestAnimationFrame(() => hiddenFrom.current?.form?.requestSubmit());
  };

  return (
    <Popover open={open} onOpenChange={reopen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={range.from ? `Date range, ${formatRange(range.from, range.to)}. Change` : "Choose a date range"}
          className={cn(
            "flex h-8 cursor-pointer items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors",
            active ? "border-primary bg-primary/15 text-primary" : "border-[var(--panel-border)] text-muted-foreground hover:border-primary/40 hover:text-primary",
            className
          )}
        >
          <CalendarRange className="size-3.5" />
          <span className="tabular-nums">{range.from ? formatRange(range.from, range.to) : "Custom range"}</span>
          <ChevronDown className="size-3.5 opacity-70" />
        </button>
      </PopoverTrigger>
      <input ref={hiddenFrom} type="hidden" name={fromName} value={range.from ?? ""} />
      <input type="hidden" name={toName} value={range.to ?? ""} />

      <PopoverContent className="w-auto max-w-[calc(100vw-1rem)]" aria-label="Choose a date range">
        <div className="flex flex-col gap-4 sm:flex-row">
          <ul className="flex flex-wrap gap-1.5 sm:w-32 sm:flex-col sm:gap-0.5 sm:border-r sm:border-[var(--panel-border)] sm:pr-3">
            {quick.map(([label, make]) => {
              const [from, to] = make(today);
              const current = draft.from === from && draft.to === to;
              return (
                <li key={label}>
                  <button
                    type="button"
                    onClick={() => apply(from, to)}
                    className={cn(
                      "w-full cursor-pointer rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                      current ? "bg-primary/15 font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                </li>
              );
            })}
          </ul>
          <div>
            <div className="mb-3 flex gap-2" data-range-typed-fields>
              <TypedDay label="From" value={draft.from} onCommit={typedFrom} max={hi} today={today} dataKey="from" />
              <TypedDay label="To" value={draft.to} onCommit={typedTo} max={hi} today={today} dataKey="to"
                onEnter={(iso) => {
                  // Enter on the last day applies, when the range is whole and allowed.
                  const from = draft.from && iso && iso < draft.from ? iso : draft.from;
                  const to = draft.from && iso && iso < draft.from ? draft.from : iso;
                  if (from && to && daysBetween(from, to) + 1 <= maxDays) apply(from, to);
                }} />
            </div>
            <Calendar
              range={draft}
              hover={hover}
              onHover={setHover}
              month={month}
              onMonthChange={setMonth}
              onSelect={pick}
              max={hi}
              months={wide ? 2 : 1}
            />
            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[var(--panel-border)] pt-3">
              <span className={cn("text-xs tabular-nums", tooLong ? "font-medium text-destructive" : "text-muted-foreground")} aria-live="polite">
                {!draft.from
                  ? "Type the dates, or click the first day."
                  : !draft.to
                    ? "Now the last day (or Apply for just this one)."
                    : tooLong
                      ? `${span} days: choose ${maxDays} or fewer.`
                      : `${formatRange(draft.from, draft.to)} · ${span} day${span === 1 ? "" : "s"}`}
              </span>
              <span className="ml-auto flex gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
                <Button type="button" size="sm" disabled={!draft.from || tooLong} onClick={() => apply(draft.from, draft.to ?? draft.from)}>
                  Apply
                </Button>
              </span>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

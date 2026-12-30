"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowLeft, Clock, LayoutDashboard, MoreHorizontal, PhoneForwarded, Search, Users, UserRound } from "lucide-react";
import Link from "@/components/shared/intent-link";
import ReportChart from "@/components/shared/report-chart";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import ManagerPeriodBar from "@/features/users/components/manager-period-bar";
import { managerList } from "@/features/users/manager-actions";
import { callLogHref } from "@/lib/call-log";
import { MONTHS } from "@/lib/dates";
import { cn } from "@/lib/utils";
import TableHeadFollow from "@/components/ui/table-head-follow";
import { TABLE_HEAD, TABLE_SCROLL } from "@/components/ui/table";

/** A figure as it reads: hours from minutes ("12.5 h"), else a count. */
const show = (metric, n) => (metric.hours ? `${(Math.round((n / 60) * 10) / 10).toLocaleString()} h` : Number(n).toLocaleString());
/** "11/3/2026". */
const mdy = (iso) => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}/${iso.slice(0, 4)}` : "");
/** "Nov 3", a day on the trend's tooltip. */
const dayLabel = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${Number(iso.slice(8, 10))}`;

const ACCENTS = ["var(--neon-emerald)", "var(--neon-amber)", "var(--neon-cyan)", "var(--neon-violet)", "var(--neon-rose)"];
// Sean's colours (Nov 2026), as on the team's trend: leads green, appointments yellow, calls blue.
const TREND = [
  { key: "developed", label: "Leads developed", color: "var(--neon-emerald)" },
  { key: "called", label: "Leads called", color: "var(--neon-blue)" },
  { key: "appts", label: "Appointments", color: "var(--neon-yellow)" },
  { key: "invalid", label: "Marked invalid", color: "var(--neon-rose)" },
];
// The table's columns: figures of `metrics` by key.
const COLUMNS = [["hours", "Hours"], ["developed", "Leads"], ["called", "Calls"], ["appts", "Appointments"], ["stale", "Not worked 7+ days"]];

/** The card open, in the address (`m`), so it stays open as the days change and comes back on a reload. */
function keepOpen(id) {
  try {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("m", String(id));
    else url.searchParams.delete("m");
    window.history.replaceState(window.history.state, "", url);
  } catch {
    // The card opens all the same.
  }
}

/**
 * Employee Performance (Sean, Nov 2026, the layout he liked): each account manager in a row: region, hours worked,
 * leads developed, leads called, appointments set, projects not worked in 7 days, and a performance bar (their units,
 * 1 a lead developed and 2 an appointment set, against the top performer's; Sean, Dec 2026); narrowed by region, found by name. A number opens the list it
 * counts; a name, that manager's card: the days (changed there too), every figure (each opening its list), their
 * activity a day at a time, and their dashboard, Pay & Hours and Call Log.
 *
 *   metrics  [{ key, label, color, hint, now?, hours? }]
 *   rows     [{ id, name, initials, region, active, units, perf, [metric key]: n, staleProjects, series }]
 *   params, view, today   the address and the days, for the card's date controls; openId: the card open (`m`)
 */
export default function ManagerBoard({ metrics, rows, periodLabel, days, params, view, today, openId }) {
  const [region, setRegion] = useState("");
  const [q, setQ] = useState("");
  const reduced = useReducedMotion();
  const pill = useId();
  // Changing region (Dec 2026: "Add an effect where the water slides off to the side"): the highlight flows to the
  // region picked, and the rows come in from that side.
  const [dir, setDir] = useState(0);
  const pickRegion = (next) => {
    const order = ["", ...regions];
    setDir(Math.sign(order.indexOf(next) - order.indexOf(region)));
    setRegion(next);
  };
  // As tall as with everyone in it, whatever is picked (Dec 2026: "when [there] is only one, the table [gets] small").
  const scroller = useRef(null);
  const [fullHeight, setFullHeight] = useState(0);
  const [open, setOpen] = useState(() => (rows.some((r) => r.id === openId) ? { id: openId, view: "card" } : null));
  const regions = useMemo(() => [...new Set(rows.map((r) => r.region).filter((r) => r && r !== "—"))].sort(), [rows]);
  const shown = rows.filter((r) => (!region || r.region === region) && (!q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase())));
  useLayoutEffect(() => {
    if (region || q.trim() || !scroller.current) return;
    const h = scroller.current.offsetHeight;
    if (h && h !== fullHeight) setFullHeight(h);
  }, [region, q, rows.length, fullHeight]);
  const byKey = Object.fromEntries(metrics.map((m) => [m.key, m]));
  const person = open ? rows.find((r) => r.id === open.id) : null;
  const openCard = (id, v = "card") => {
    setOpen({ id, view: v });
    keepOpen(id);
  };
  const close = () => {
    setOpen(null);
    keepOpen(null);
  };
  const chip = (on) => cn("relative isolate rounded-full border px-3 py-1 text-xs font-semibold transition-colors duration-300",
    on ? "border-primary text-primary-foreground" : "border-[var(--panel-border)] text-muted-foreground hover:border-primary/40 hover:text-primary");
  // The highlight, one shape that flows from chip to chip, stretching on the way like water.
  const highlight = (on) => (on ? (
    <motion.span layoutId={`${pill}-region`} aria-hidden className="absolute inset-0 -z-10 rounded-full bg-primary shadow-[0_0_14px_-2px_var(--primary)]"
      style={{ borderRadius: 999 }}
      transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 24, mass: 0.9 }} />
  ) : null);

  return (
    <Card id="employee-performance" className="scroll-mt-4" data-manager-board>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <h2 className="flex items-center gap-2 text-base font-semibold"><Users className="size-4 text-primary" /> Employee Performance</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={chip(!region)} onClick={() => pickRegion("")} aria-pressed={!region} data-region-chip="">{highlight(!region)}All Regions</button>
          {regions.map((r) => (
            <button key={r} type="button" className={chip(region === r)} onClick={() => pickRegion(r)} aria-pressed={region === r} data-region-chip={r}>
              {highlight(region === r)}{r}
            </button>
          ))}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" aria-label="Search account managers" className="h-8 w-44 pl-8" data-manager-search />
          </div>
        </div>
      </div>
      <div ref={scroller} className={TABLE_SCROLL} style={fullHeight ? { minHeight: fullHeight } : undefined} data-table-scroll>
        <table className="w-full min-w-[58rem] text-sm">
          <thead className={TABLE_HEAD}>
            <tr className="bg-muted/40 text-left text-xs font-semibold text-muted-foreground">
              <th className="px-5 py-2.5 text-foreground">Employee</th>
              <th className="px-3 py-2.5">Region</th>
              {COLUMNS.map(([k, label]) => <th key={k} className="px-3 py-2.5" title={byKey[k].hint}>{label}</th>)}
              <th className="px-3 py-2.5 text-foreground" title="Units: 1 for each lead developed, 2 for each appointment set, against the top performer's (100%)">Performance</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const accent = ACCENTS[rows.indexOf(r) % ACCENTS.length];
              return (
                <motion.tr key={`${region}:${r.id}`} className="border-t border-[var(--panel-border)] transition-colors hover:bg-muted/30" data-manager-row={r.id}
                  initial={reduced || !dir ? false : { opacity: 0, x: dir * 36 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ type: "spring", stiffness: 300, damping: 30, delay: Math.min(i, 8) * 0.025 }}
                  data-held={r.held} data-developed={r.developed} data-called={r.called} data-appts={r.appts} data-invalid-leads={r.invalidLeads}
                  data-invalid-appts={r.invalidAppts} data-hours={r.hours} data-stale={r.stale} data-active={r.active || undefined}>
                  <td className="px-5 py-2">
                    <button type="button" onClick={() => openCard(r.id)} className="group flex items-center gap-3 text-left" data-manager-name={r.id}>
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full border text-[0.7rem] font-bold"
                        style={{ borderColor: `color-mix(in srgb, ${accent} 45%, transparent)`, background: `color-mix(in srgb, ${accent} 14%, transparent)`, color: accent }}>
                        {r.initials}
                      </span>
                      <span className="font-medium group-hover:text-primary group-hover:underline">{r.name}</span>
                    </button>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground" data-cell="region">{r.region}</td>
                  {COLUMNS.map(([k]) => {
                    const n = r[k];
                    return (
                      <td key={k} className="px-3 py-2" data-cell={k}>
                        <button type="button" disabled={!n} onClick={() => openCard(r.id, k)} title={n ? `See the list: ${byKey[k].label.toLowerCase()}` : undefined}
                          className={cn("-mx-1.5 rounded-md px-1.5 py-0.5 tabular-nums transition-colors enabled:hover:bg-muted enabled:hover:text-primary enabled:hover:underline",
                            !n && "text-muted-foreground/50", k === "stale" && n && "font-semibold text-[hsl(20_90%_52%)]")} data-manager-value={k}>
                          {show(byKey[k], n)}
                        </button>
                      </td>
                    );
                  })}
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-3" data-manager-perf={r.perf} data-manager-units={r.units}
                      title={`${r.units.toLocaleString()} unit${r.units === 1 ? "" : "s"}: ${r.developed.toLocaleString()} lead${r.developed === 1 ? "" : "s"} × 1, ${r.appts.toLocaleString()} appointment${r.appts === 1 ? "" : "s"} × 2`}>
                      <span className="h-1.5 min-w-24 flex-1 overflow-hidden rounded-full bg-muted">
                        <span className="block h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${r.perf}%` }} />
                      </span>
                      <span className="w-10 text-right text-xs font-semibold tabular-nums">{r.perf}%</span>
                    </span>
                  </td>
                  <td className="pr-3 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" aria-label={`More for ${r.name}`} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" data-manager-menu={r.id}>
                          <MoreHorizontal className="size-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => openCard(r.id)}><UserRound /> Their card</DropdownMenuItem>
                        {r.active ? <DropdownMenuItem asChild><Link href={`/?view=${r.id}`}><LayoutDashboard /> Their dashboard</Link></DropdownMenuItem> : null}
                        <DropdownMenuItem asChild><Link href={`/reports/pay?user=${r.id}&only=1`}><Clock /> Pay &amp; Hours</Link></DropdownMenuItem>
                        <DropdownMenuItem asChild><Link href={callLogHref({ user: r.id, from: view.range.from, to: view.range.to })}><PhoneForwarded /> Call Log</Link></DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </motion.tr>
              );
            })}
          </tbody>
        </table>
        <TableHeadFollow />
        {shown.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted-foreground">{rows.length ? "No account managers match." : "No account managers yet."}</p> : null}
      </div>

      <Dialog open={Boolean(person)} onOpenChange={(o) => !o && close()}>
        {person ? (
          <DialogContent className="max-w-3xl" data-manager-dialog={person.id}>
            {open.view === "card"
              ? <ManagerCard person={person} metrics={metrics} periodLabel={periodLabel} days={days} params={params} view={view} today={today}
                  onList={(v) => setOpen({ id: person.id, view: v })} />
              : <ManagerList person={person} metric={byKey[open.view]} periodLabel={periodLabel} range={view.range} onBack={() => setOpen({ id: person.id, view: "card" })} />}
          </DialogContent>
        ) : null}
      </Dialog>
    </Card>
  );
}

/** A manager's card: who they are, the days (changed here too), their figures (each opening its list), their days, and where to go next. */
function ManagerCard({ person, metrics, periodLabel, days, params, view, today, onList }) {
  const every = Math.max(1, Math.ceil(days.length / 12));
  const points = days.map((d, i) => ({
    key: d, title: dayLabel(d), label: i % every === 0 ? String(Number(d.slice(8, 10))) : "",
    values: { developed: person.series.developed[i], called: person.series.called[i], appts: person.series.appts[i], invalid: person.series.invalid[i] },
  }));
  const go = "inline-flex items-center gap-1.5 rounded-md border border-[var(--panel-border)] px-3 py-1.5 text-xs font-semibold transition-colors hover:border-primary/40 hover:text-primary";
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">{person.initials}</span>
          <span>
            {person.name}
            <span className="block text-xs font-normal text-muted-foreground">{person.region === "—" ? "No region" : `${person.region} region`} · {periodLabel}</span>
          </span>
        </DialogTitle>
        <DialogDescription className="sr-only">{person.name}&apos;s figures and activity</DialogDescription>
      </DialogHeader>

      {/* The days: changing them here keeps this card open (the address carries it). */}
      <ManagerPeriodBar params={{ ...params, m: String(person.id) }} view={view} today={today} className="justify-start" />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-manager-figures>
        {metrics.map((m) => {
          const n = person[m.key];
          return (
            <button key={m.key} type="button" disabled={!n} onClick={() => onList(m.key)} data-manager-figure={m.key}
              className="rounded-lg border border-[var(--panel-border)] px-3 py-2 text-left transition-colors enabled:hover:border-primary/40 enabled:hover:bg-muted/40">
              <span className={cn("block text-xl font-bold tabular-nums", !n && "text-muted-foreground/50")} style={{ color: n ? m.color : undefined }}>{show(m, n)}</span>
              <span className="block text-[0.7rem] font-medium text-muted-foreground">{m.label}{m.now ? " · now" : ""}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-2" data-manager-trend>
        <p className="mb-1 text-[0.66rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">Activity trend</p>
        {points.length ? <ReportChart id={`manager-trend-${person.id}`} points={points} series={TREND} defaultType="line" height="h-52" looseLabels />
          : <p className="py-10 text-center text-sm text-muted-foreground">No days to show yet.</p>}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {person.active ? <Link href={`/?view=${person.id}`} className={go} data-manager-link><LayoutDashboard className="size-3.5" /> Their dashboard</Link> : null}
        <Link href={`/reports/pay?user=${person.id}&only=1`} className={go}><Clock className="size-3.5" /> Pay &amp; Hours</Link>
        <Link href={callLogHref({ user: person.id, from: view.range.from, to: view.range.to })} className={go}><PhoneForwarded className="size-3.5" /> Call Log</Link>
      </div>
    </>
  );
}

/** What one of a manager's figures counts, a row each: leads, projects, or the days they worked. */
function ManagerList({ person, metric, periodLabel, range, onBack }) {
  const stale = metric.key === "stale";
  const [state, setState] = useState(stale ? { rows: person.staleProjects } : { loading: true });
  useEffect(() => {
    if (stale) return undefined;
    let gone = false;
    managerList({ userId: person.id, kind: metric.key, from: range.from, to: range.to }).then((res) => {
      if (!gone) setState(res.ok ? { rows: res.data.rows } : { error: res.error });
    }, () => !gone && setState({ error: "The list didn't load. Try again." }));
    return () => {
      gone = true;
    };
  }, [stale, person.id, metric.key, range.from, range.to]);

  const cell = "px-3 py-2";
  return (
    <>
      <DialogHeader>
        <button type="button" onClick={onBack} className="mb-1 inline-flex w-fit items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-primary" data-manager-back>
          <ArrowLeft className="size-3.5" /> {person.name}
        </button>
        <DialogTitle>{metric.label}: {show(metric, person[metric.key])}</DialogTitle>
        <DialogDescription>{person.name} · {metric.now ? "now" : periodLabel}</DialogDescription>
      </DialogHeader>
      <div className="max-h-[60vh] overflow-auto rounded-lg border border-[var(--panel-border)]" data-manager-list={metric.key}>
        {state.loading ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">Loading…</p>
          : state.error ? <p className="px-4 py-8 text-center text-sm text-destructive">{state.error}</p>
          : !state.rows.length ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing to list.</p>
          : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
                {stale ? <tr><th className={cell}>Project</th><th className={cell}>Client</th><th className={cell}>Last worked</th></tr>
                  : metric.hours ? <tr><th className={cell}>Day</th><th className={cn(cell, "text-right")}>Hours worked</th></tr>
                  : <tr><th className={cell}>Lead</th><th className={cell}>Project</th><th className={cell}>Date</th>{state.rows.some((r) => r.note) ? <th className={cell}>Result</th> : null}</tr>}
              </thead>
              <tbody>
                {state.rows.map((r, i) => (
                  <tr key={i} className="border-t border-[var(--panel-border)]" data-manager-list-row>
                    {stale ? (
                      <>
                        <td className={cell}><Link href={`/projects/${r.id}`} className="font-medium hover:text-primary hover:underline">{r.name}</Link></td>
                        <td className={cn(cell, "text-muted-foreground")}>{r.client ?? "—"}</td>
                        <td className={cn(cell, "tabular-nums", "text-rose-500")}>{r.lastWorked ? mdy(new Date(r.lastWorked).toLocaleDateString("en-CA")) : "Never"}</td>
                      </>
                    ) : metric.hours ? (
                      <>
                        <td className={cn(cell, "tabular-nums")}>{mdy(r.day)}</td>
                        <td className={cn(cell, "text-right tabular-nums")}>{show(metric, r.minutes)}</td>
                      </>
                    ) : (
                      <>
                        <td className={cell}>{r.leadId ? <Link href={`/leads/${r.leadId}`} className="font-medium hover:text-primary hover:underline">{r.company || "—"}</Link> : (r.company || "—")}</td>
                        <td className={cn(cell, "text-muted-foreground")}>{r.projectId ? <Link href={`/projects/${r.projectId}`} className="hover:text-primary hover:underline">{r.project}</Link> : (r.project ?? "—")}</td>
                        <td className={cn(cell, "tabular-nums text-muted-foreground")}>{mdy(r.day) || "—"}</td>
                        {state.rows.some((x) => x.note) ? <td className={cn(cell, "text-muted-foreground")}>{r.note ?? ""}</td> : null}
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {state.rows?.length === 1000 ? <p className="text-xs text-muted-foreground">The first 1,000 shown.</p> : null}
    </>
  );
}

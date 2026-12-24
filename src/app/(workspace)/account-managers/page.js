import { CalendarCheck, Clock, Medal, Target, TrendingUp, Trophy, Users } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import ReportChart from "@/components/shared/report-chart";
import { Card } from "@/components/ui/card";
import { otherParams, readView } from "@/features/dashboard/views";
import { getPayReport, getPayRules } from "@/features/pay/queries";
import ManagerBoard from "@/features/users/components/manager-board";
import ManagerPeriodBar from "@/features/users/components/manager-period-bar";
import { getAccountManagers, getManagerPeriod, getStaleProjects } from "@/features/users/queries";
import { MONTHS, addDays, daysBetween, formatRange, isIsoDate } from "@/lib/dates";
import { getBusinessToday } from "@/lib/server/business-day";
import { cn } from "@/lib/utils";

// A performance unit for each lead developed, two for each appointment set (Sean, Dec 2026).
const LEAD_UNITS = 1;
const APPT_UNITS = 2;

export const dynamic = "force-dynamic";

// The pay period to begin with (Sean, Oct 2026), or a day, a week or a month.
const KEYS = ["period", "day", "week", "month"];
// A project not worked in more than this many days counts against its manager (Sean, Nov 2026).
const STALE_DAYS = 7;
// The top three's medals: gold, silver, bronze.
const MEDALS = ["hsl(45 93% 47%)", "hsl(215 14% 62%)", "hsl(25 70% 48%)"];

/** A day as the trend's tooltip names it: "Nov 3". */
const dayLabel = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${Number(iso.slice(8, 10))}`;

/** One of the four figures up top: an icon in a coloured circle, the number, what it is, a soft wave behind. */
function TeamStat({ icon: Icon, label, value, note, alert, accent, name, delay }) {
  return (
    <Card className="relative overflow-hidden animate-pop-in" style={{ animationDelay: `${delay}ms` }} data-team-stat={name}>
      <svg viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-10 w-full">
        <path d="M0 38 C30 22 55 50 90 36 S150 18 200 30 V60 H0Z" style={{ fill: `color-mix(in srgb, ${accent} 6%, transparent)` }} />
        <path d="M0 46 C35 34 70 58 110 44 S170 34 200 42 V60 H0Z" style={{ fill: `color-mix(in srgb, ${accent} 9%, transparent)` }} />
      </svg>
      <div className="relative flex items-center gap-4 p-5">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full" style={{ background: `color-mix(in srgb, ${accent} 16%, transparent)`, color: accent }}>
          <Icon className="size-5" />
        </span>
        <div className="min-w-0">
          <div className="text-2xl font-bold tabular-nums leading-tight">{value}</div>
          <div className="text-sm font-medium text-muted-foreground">{label}</div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground/80">
            {note}{alert ? <span className="ml-1 font-semibold text-[var(--neon-rose)]">· {alert}</span> : null}
          </div>
        </div>
      </div>
    </Card>
  );
}

/**
 * The account managers, in one place for administrators (Sean, Oct 2026; laid out as he liked it, Nov 2026): four
 * figures up top (the team, the hours they worked, the leads they hold now, the appointments they set), the team's
 * activity a day at a time beside the top three, and the managers in a table (hours, leads developed, leads called,
 * appointments, projects not worked in 7 days, performance), narrowed by region and found by name; a number opens
 * its list, a name that manager's card. The days: the current pay period to begin with, or a day, a week, a month,
 * or days of one's own; leads held and projects not worked as they stand now.
 */
export default async function AccountManagersPage({ searchParams }) {
  const sp = await searchParams;
  const [today, rules] = await Promise.all([getBusinessToday(), getPayRules()]);
  let view;
  if (sp?.p === "custom" && isIsoDate(sp?.pf) && isIsoDate(sp?.pt)) {
    const to = sp.pt <= today ? sp.pt : today;
    const from = sp.pf > to ? to : daysBetween(sp.pf, to) > 366 ? addDays(to, -366) : sp.pf;
    view = { key: "custom", anchor: to, range: { key: "custom", from, to }, label: formatRange(from, to), today };
  } else {
    view = readView(sp, { keyParam: "p", dateParam: "d", keys: KEYS, today, time: rules.time });
  }
  const custom = view.key === "custom";
  const [managers, period, pay, stale] = await Promise.all([
    getAccountManagers(), getManagerPeriod({ from: view.range.from, to: view.range.to, today }),
    getPayReport({ from: view.range.from, to: view.range.to }), getStaleProjects(STALE_DAYS),
  ]);
  const worked = new Map(pay.map((p) => [p.id, p.workedMinutes]));
  const did = (m) => period.byUser.get(m.id) ?? { developed: 0, appts: 0, called: 0, invalidAppts: 0, invalidLeads: 0 };
  const span = custom ? "in these days" : view.key === "day" ? (view.anchor === today ? "today" : "that day") : `this ${view.key === "period" ? "pay period" : view.key}`;
  const periodLabel = custom ? view.label : view.label.replace(/^Today · /, "Today, ");

  // A manager's days, for their card's trend (invalid leads and appointments as one line).
  const zero = period.days.map(() => 0);
  const seriesOf = (id) => {
    const s = period.seriesByUser[id];
    return s ? { developed: s.developed, called: s.called, appts: s.appts, invalid: s.invalidLeads.map((n, i) => n + s.invalidAppts[i]) }
      : { developed: zero, called: zero, appts: zero, invalid: zero };
  };
  // Performance in units (Sean, Dec 2026: "2 units for an appt & 1 for a lead … easier to get leads, so we double the
  // units for an appt"), against the top performer's (100%).
  const score = (m) => did(m).developed * LEAD_UNITS + did(m).appts * APPT_UNITS;
  const best = Math.max(0, ...managers.map(score));
  const rows = managers.map((m) => {
    const d = did(m);
    return { id: m.id, name: m.name, initials: m.initials, region: m.region, active: m.active, held: m.leads,
      developed: d.developed, called: d.called, appts: d.appts, invalidAppts: d.invalidAppts, invalidLeads: d.invalidLeads,
      hours: worked.get(m.id) ?? 0, stale: stale[m.id]?.length ?? 0, staleProjects: stale[m.id] ?? [], series: seriesOf(m.id),
      units: score(m), perf: best ? Math.round((score(m) / best) * 100) : 0 };
  });
  // The top three by units; even, the one with more appointments first.
  const top = rows.filter((r) => r.units > 0).sort((x, y) => y.units - x.units || y.appts - x.appts).slice(0, 3);
  const total = (key) => rows.reduce((n, r) => n + r[key], 0);
  const hoursOf = (minutes) => `${(Math.round((minutes / 60) * 10) / 10).toLocaleString()}`;

  // Each figure: what it is, its colour, what its list holds (the card shows them all; a number opens its list).
  const metric = (key, label, color, hint, now = false, hours = false) => ({ key, label, color, hint, now, hours });
  const metrics = [
    metric("appts", "Appointments set", "var(--neon-yellow)", `Appointments set ${span}.`),
    metric("developed", "Leads developed", "var(--neon-emerald)", `Leads developed (DB dev) ${span}.`),
    metric("called", "Leads called", "var(--neon-blue)", `Leads at appointment setting called ${span}, each lead once.`),
    metric("invalidAppts", "Invalid appts", "var(--neon-rose)", `Appointments set that were marked invalid ${span}.`),
    metric("invalidLeads", "Invalid leads", "var(--neon-magenta)", `Leads developed that were marked invalid ${span}.`),
    metric("hours", "Hours worked", "var(--primary)", `Hours worked ${span}, as Pay & Hours counts them.`, false, true),
    metric("held", "Leads held", "var(--neon-cyan)", "Leads at appointment setting assigned to them now.", true),
    metric("stale", `Not worked ${STALE_DAYS}+ days`, "hsl(20 90% 52%)", `Active projects of theirs they haven't called on in more than ${STALE_DAYS} days (or ever).`, true),
  ];
  const invalid = total("invalidAppts");
  const stats = [
    { name: "team", label: "Team Members", value: managers.length.toLocaleString(), note: "account managers", icon: Users, accent: "var(--neon-cyan)" },
    { name: "hours", label: "Hours Worked", value: hoursOf(total("hours")), note: `by the team ${span}`, icon: Clock, accent: "var(--neon-emerald)" },
    { name: "leads", label: "Leads Held", value: total("held").toLocaleString(), note: "at appointment setting now", icon: Target, accent: "var(--neon-violet)" },
    { name: "appts", label: "Appointments", value: total("appts").toLocaleString(), note: `set ${span}`, alert: invalid ? `${invalid} invalid` : null, icon: CalendarCheck, accent: "var(--neon-amber)" },
  ];

  // The trend: a point a day, its day of the month along the foot (every few when there are many), the date on its tooltip.
  const every = Math.max(1, Math.ceil(period.days.length / 12));
  const points = period.days.map((d, i) => ({
    key: d, title: dayLabel(d), label: i % every === 0 ? (period.days.length > 10 ? String(Number(d.slice(8, 10))) : dayLabel(d)) : "",
    values: { developed: period.series.developed[i], called: period.series.called[i], appts: period.series.appts[i] },
  }));
  // Sean's colours (Nov 2026): leads green, appointments yellow, calls blue. Calls on a chart of their own (Sean, Dec 2026:
  // on one axis with them, "a large range of 0-100 to start with with hardly any of the leads/appts bars coming up"):
  // leads and appointments counted in fives, as the dashboard's day is.
  const trend = [
    { key: "developed", label: "Leads", color: "var(--neon-emerald)" },
    { key: "appts", label: "Appointments", color: "var(--neon-yellow)" },
  ];
  const calls = [{ key: "called", label: "Calls", color: "var(--neon-blue)" }];
  const sumOf = (key) => period.series[key].reduce((n, v) => n + (Number(v) || 0), 0).toLocaleString();
  // The address's other parameters (the card open, `m`, apart), for the date controls' links.
  const params = otherParams(sp, "m");
  const viewOf = { key: view.key, anchor: view.anchor, label: view.label, prev: view.prev ?? null, next: view.next ?? null,
    today: view.today ?? today, showsToday: Boolean(view.showsToday), range: { from: view.range.from, to: view.range.to } };

  return (
    <>
      <Topbar title="Account Managers" sub="Team performance and book of business" />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <ManagerPeriodBar params={params} view={viewOf} today={today} className="rounded-xl border border-[var(--panel-border)] surface-chip px-4 py-2.5"
          note={<span className="mr-auto text-xs text-muted-foreground">Leads held and projects not worked are as they stand now; the rest count the days chosen.</span>} />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((t, i) => <TeamStat key={t.name} {...t} delay={i * 60} />)}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2" data-team-trend>
            <div className="flex items-center gap-2 px-5 pt-4 text-base font-semibold"><TrendingUp className="size-4 text-primary" /> Team Activity Trend</div>
            <div className="px-4 pb-4 pt-2">
              {points.length ? (
                <>
                  <ReportChart id="team-trend" points={points} series={trend} defaultType="line" height="h-60" looseLabels scale="fives" />
                  <div className="mt-4 mb-1 flex items-center gap-1.5 text-[0.66rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    <span className="size-2 rounded-full" style={{ background: "var(--neon-blue)" }} /> Calls · {sumOf("called")}
                  </div>
                  <ReportChart id="team-calls" points={points} series={calls} defaultType="line" height="h-28" looseLabels data-team-calls />
                </>
              ) : <p className="py-16 text-center text-sm text-muted-foreground">No days to show yet.</p>}
            </div>
          </Card>
          <Card data-top-performers>
            <div className="flex items-center justify-between px-5 pt-4">
              <span className="flex items-center gap-2 text-base font-semibold"><Trophy className="size-4 text-[hsl(45_93%_47%)]" /> Top Performers</span>
              <a href="#employee-performance" className="text-xs font-semibold text-primary hover:underline">View All →</a>
            </div>
            <ol className="divide-y divide-[var(--panel-border)] px-5 pb-3 pt-1">
              {top.map((r, i) => (
                <li key={r.id} className="flex items-center gap-3 py-3" data-top-performer={i + 1}>
                  <Medal className="size-5 shrink-0" style={{ color: MEDALS[i] }} aria-label={["1st", "2nd", "3rd"][i]} />
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full border text-xs font-bold"
                    style={{ borderColor: `color-mix(in srgb, ${MEDALS[i]} 40%, transparent)`, background: `color-mix(in srgb, ${MEDALS[i]} 12%, transparent)` }}>{r.initials}</span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{r.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{r.developed.toLocaleString()} Leads · {r.appts.toLocaleString()} Appts · <span className="font-semibold text-foreground" data-top-units>{r.units.toLocaleString()} units</span></span>
                </li>
              ))}
              {top.length === 0 ? <li className={cn("py-10 text-center text-sm text-muted-foreground")}>No leads or appointments {span} yet.</li> : null}
            </ol>
          </Card>
        </div>

        <ManagerBoard metrics={metrics} rows={rows} periodLabel={periodLabel} days={period.days} params={params} view={viewOf} today={today}
          openId={Number(sp?.m) || null} />
      </div>
    </>
  );
}

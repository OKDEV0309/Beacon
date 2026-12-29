import Link from "@/components/shared/intent-link";
import { BackLink } from "@/components/layout/screen-trail";
import DateRangePicker from "@/components/shared/date-range-picker";
import { otherParams } from "@/features/dashboard/views";
import ParamSelect from "@/components/shared/param-select";
import { UPDATE_STATUSES, lineLabel } from "@/lib/appointment-updates";
import CsvButton from "@/components/shared/csv-button";
import { csvText } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { notFound } from "next/navigation";
import { Target, CalendarCheck, ListChecks, PhoneCall, CalendarSearch, ArrowRight, Percent, Download, ClipboardCheck, ClipboardList, Copy, Pencil, Send, TrendingUp } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import ToneBadge from "@/components/shared/tone-badge";
import ResultBadge from "@/components/shared/result-badge";
import { getCallResults } from "@/features/work/queries";
import StatTile from "@/components/shared/stat-tile";
import SectionHeader from "@/components/shared/section-header";
import FilterTable from "@/components/shared/filter-table";
import { MoveBar, MovePicker, PickAll, PickBox } from "@/features/leads/components/move-names";
import { MarkBar } from "@/features/removals/components/mark-names";
import RenewProject from "@/features/projects/components/renew-project";
import NameFilters from "@/features/leads/components/name-filters";
import ProjectForm from "@/features/projects/components/project-form";
import FundingCard from "@/features/funding/components/funding-card";
import { getProjectFunding } from "@/features/funding/queries";
import ProjectRatesForm from "@/features/projects/components/project-rates-form";
import DecSheetRate from "@/features/projects/components/dec-sheet-rate";
import ProjectTeam from "@/features/projects/components/project-team";
import ProjectGoals from "@/features/projects/components/project-goals";
import { projectDays, projectGoals } from "@/lib/project-goals";
import XdateMonths from "@/features/reports/components/xdate-months";
import PipelineMonths from "@/features/reports/components/pipeline-months";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getCallerIdLines } from "@/features/phone/queries";
import ProjectInfoView from "@/features/project-info/components/project-info-view";
import { ProjectInfoDialog } from "@/features/project-info/components/project-info-form";
import InfoLinkDialog from "@/features/project-info/components/info-link-dialog";
import OwnInfoSwitch from "@/features/project-info/components/own-info-switch";
import CopyInfoDialog from "@/features/project-info/components/copy-info-dialog";
import { getProjectInfo } from "@/features/project-info/queries";
import { getCarrierNames } from "@/features/insurance/queries";
import { TableCell, TableRow } from "@/components/ui/table";
import { clientSlug } from "@/lib/format";
import { pageInfo, readListParams } from "@/lib/paging";
import { NAME_SORTS, listLeads } from "@/features/leads/queries";
import { getProject, getProjectMonthCounts, getProjectOverview, getProjectTeam, getOfficeOptions, getRenewalLinks } from "@/features/projects/queries";
import { getXdatesByMonth } from "@/features/reports/queries";
import { getAssignableStaff } from "@/features/users/queries";
import { getLookups } from "@/lib/server/lookups";
import { getBusinessTimeZone, getBusinessToday } from "@/lib/server/business-day";
import { getClientAppointments } from "@/features/appointments/queries";
import ClientAppointments from "@/features/appointments/components/client-appointments";
import { getPayRules } from "@/features/pay/queries";
import { specialPayLabel } from "@/lib/pay";
import { getCalendarScope, getLeadStats, getResultBreakdown } from "@/features/stats/queries";
import CalendarSection from "@/features/calendar/components/calendar-section";
import ClearList from "@/features/projects/components/clear-list";
import ConversionLines from "@/features/stats/components/conversion-lines";
import ResultBreakdown from "@/features/stats/components/result-breakdown";
import { MONTHS, addDays, formatIso, formatRange, isIsoDate } from "@/lib/dates";
import { pctLabel } from "@/lib/lead-stats";
import { getCurrentUser } from "@/lib/server/session";
import ProjectBestTimes from "@/features/best-times/components/project-best-times";
import { getProjectBestTimes } from "@/features/best-times/queries";

export const dynamic = "force-dynamic";
// Its actions share a project's names out, which on a big list takes a while (Sean, Nov 2026: 9,540 names).
export const maxDuration = 300;

const typeTone = { DBDV: "cyan", APPT: "violet" };
const statusTone = { Active: "emerald", Paused: "amber", Draft: "slate", Completed: "sky" };
const usd = (n) => Number(n ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * One project, as an administrator or account manager watches it: true
 * totals across all of its names, who works it and how much each has left
 * and has done, when its names renew, and every lead on it, a page at a time.
 */
export default async function ProjectDetail({ params, searchParams }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) notFound();
  const sp = await searchParams;
  const list = readListParams(sp, ["result", "rep"]);
  if (list.filters.result && !/^[1-9]\d{0,17}$/.test(list.filters.result)) delete list.filters.result;
  // The names' own data to narrow and sort by (Sean, Oct 2026: to change their call results in bulk).
  const str = (v) => (typeof v === "string" ? v.trim() : "");
  const names = { empMin: str(sp?.emp_min), empMax: str(sp?.emp_max), sic: str(sp?.sic), state: str(sp?.state).toUpperCase() };
  const sort = NAME_SORTS.some(([k]) => k && k === sp?.sort) ? sp.sort : "";
  // Everything at once: what needs only the project's id, and (as soon as the person and the day
  // are known) what depends on them, rather than one round of queries after another.
  const pid = Number(id);
  const meP = getCurrentUser();
  const todayP = getBusinessToday();
  const role = (me) => ({ admin: me?.role === "admin", canManage: me?.role === "admin" || me?.role === "manager", client: me?.role === "client" });
  // Counted by call result, as on the client's page; and the project's calendar (a DB dev
  // project shares the one of the appointment project it promotes to).
  const scopeP = getCalendarScope({ projectId: pid });

  const [me, p, overview, team, leads, options, staff, xdates, today, payRules, callResults, info, carriers, { total: s }, results, scope, monthCounts, funding, bestTimes, callerLines] = await Promise.all([
    meP,
    getProject(id),
    getProjectOverview(id),
    getProjectTeam(id),
    listLeads(list, { projectId: id, names, sort }),
    getLookups().then(async (l) => ({ ...l, ...(await getOfficeOptions()) })),
    meP.then((me) => (role(me).canManage ? getAssignableStaff() : [])),
    getXdatesByMonth({ projectId: pid }),
    todayP,
    meP.then((me) => (role(me).admin ? getPayRules() : null)),
    getCallResults(),
    getProjectInfo(id),
    meP.then((me) => (role(me).admin ? getCarrierNames() : [])),
    getLeadStats({ projectId: pid }),
    getResultBreakdown(pid),
    scopeP,
    // This month's, for a goal a month (managers and administrators read it).
    meP.then((me) => (role(me).canManage ? getProjectMonthCounts([pid]) : {})),
    // Program Funding (client, Nov 2026): the administrators'.
    meP.then((me) => (role(me).admin ? getProjectFunding(pid) : null)),
    // Best Times to Call (Darcy, Nov 2026): administrators and managers; null before its migration.
    Promise.all([meP, todayP]).then(([me, today]) => (role(me).canManage ? getProjectBestTimes(pid, today).catch(() => null) : null)),
    // Project Info's caller-ID badge: whether a local line has its area code (Sean, Dec 2026).
    meP.then((me) => (role(me).canManage ? getCallerIdLines() : null)),
  ]);
  if (!p) notFound();
  // Appointment Updates (Sean, Nov 2026: "sometimes admins need to update the status of the appointments for the
  // client… a section for a project"): an appointment project's, as its client's people see them, for administrators.
  // Appointment Updates' days (Sean, Dec 2026: "pull up this list by date range to go further back… and/or 'all'"):
  // 60 days either side of today to begin with; a range (?af=&at=), or all of them (?aa=all).
  // A business by its name (?aq=, Sean, Dec 2026): on every day, unless a range is picked.
  const apptQ = typeof sp?.aq === "string" ? sp.aq.trim().slice(0, 80) : "";
  const apptRange = sp?.aa !== "all" && isIsoDate(sp?.af) && isIsoDate(sp?.at) && sp.af <= sp.at ? { from: sp.af, to: sp.at } : null;
  const apptAll = sp?.aa === "all" || (Boolean(apptQ) && !apptRange);
  const apptSpan = apptAll ? { from: "2000-01-01", to: "2100-01-01" } : apptRange ?? { from: addDays(today, -60), to: addDays(today, 60) };
  // And by Update Status (Sean, Dec 2026: "if we're looking for just the Sold Accounts or Invalids"): ?au=.
  const apptStatus = UPDATE_STATUSES.some(([k]) => k === sp?.au) ? sp.au : null;
  const apptSpanLabel = apptAll ? "all of them" : apptRange ? formatRange(apptRange.from, apptRange.to) : "60 days either side of today";
  const [apptUpdates, timeZone] = role(me).admin && p.type !== "DBDV"
    ? await Promise.all([getClientAppointments({ ...apptSpan, projectId: pid, status: apptStatus, q: apptQ || null }).catch(() => null), getBusinessTimeZone()])
    : [null, null];
  // A client's people (Sean, Oct 2026): their own project (Row Level Security), without its description (our billing
  // notes), pay, Edit, its reps or the Assigned filter.
  const { admin, canManage, client } = role(me);
  const dbdev = p.type === "DBDV";

  const raw = p.raw ?? {};
  // Renewals (Oct 2026): the project this one carries on from, and those carrying on from it.
  const renewals = await getRenewalLinks(pid, raw.renewed_from_id ?? null);
  // The list's filters, said: what "the names matching the list's filters" are when renewing.
  const resultName = list.filters.result ? callResults.find((c) => String(c.id) === String(list.filters.result))?.name : null;
  const filterLabel = [resultName, names.sic ? `SIC ${names.sic}` : null, names.state || null,
    names.empMin || names.empMax ? `${names.empMin || "0"}–${names.empMax || "any"} employees` : null, list.q ? `“${list.q}”` : null].filter(Boolean).join(" · ");
  const apptProject = raw.appt_project_id ? options.projects.find((x) => x.id === raw.appt_project_id) : null;
  const canOpenLists = admin || team.some((r) => r.id === me?.id);
  const byMonth = (key) => xdates.months.map((m) => m[key]);
  // What the bars are (Sean, Dec 2026: "what do the bars on the graph represent? … no legend"): the names by the month
  // of their X-date, January to December, said under the chart; each bar's tooltip leads with its month ("Jan-Leads 23").
  // The calls, the last 14 days, each with its date ("Nov 18-Calls 3"). A tile is too narrow to name each bar under it.
  const xdateBars = (what) => ({
    seriesNames: MONTHS.map((m) => `${m.slice(0, 3)}-${what}`),
    seriesCaption: "By X-date month, Jan to Dec",
  });
  const callDays = Array.from({ length: overview.calls14d.length }, (_, i) => addDays(today, i - overview.calls14d.length + 1));

  // Who works it is ours: a client's people are not told of reps.
  const waiting = client ? null : overview.unassigned ? `${overview.unassigned.toLocaleString()} waiting for a rep` : `across ${team.length} rep${team.length === 1 ? "" : "s"}`;
  const tiles = [
    // DB dev only: an appointment project's names are leads, counted in the next tile.
    ...(dbdev ? [{ label: "Names Left to Call", value: s.namesLeft.toLocaleString(),
      note: [`of ${s.names.toLocaleString()} names`, overview.pending ? `${overview.pending.toLocaleString()} pending` : null, waiting].filter(Boolean).join(" · "),
      icon: ListChecks, accent: "var(--neon-cyan)", series: byMonth("viable"), ...xdateBars("Names Left") }] : []),
    { label: "Leads", value: s.leads.toLocaleString(),
      note: `${s.leadsActive.toLocaleString()} active · ${s.leadsResolved.toLocaleString()} resolved${dbdev || !waiting ? "" : ` · ${waiting}`}`,
      icon: Target, accent: "var(--neon-emerald)", series: byMonth("total"), ...xdateBars("Leads") },
    { label: "Appointments", value: s.appointments.toLocaleString(),
      note: `${s.invalid.toLocaleString()} invalid · ${overview.apptsMonth} this month${client ? "" : ` · ${overview.qaPending} in QA`}`,
      icon: CalendarCheck, accent: "var(--neon-violet)", series: byMonth("appointment"), ...xdateBars("Appointments") },
    dbdev
      ? { label: "Conversions", value: pctLabel(s.leadRate), note: "of names became leads",
          icon: Percent, accent: "var(--neon-magenta)", children: <ConversionLines s={s} /> }
      : { label: "Conversions", value: pctLabel(s.apptRate === null && s.leads ? Math.round((s.appointmentsSet / s.leads) * 100) : s.apptRate), note: "of leads became appointments",
          icon: Percent, accent: "var(--neon-magenta)",
          children: (
            <div className="mt-2 text-xs tabular-nums text-muted-foreground" data-conversions>
              {s.leads.toLocaleString()} leads · {s.developed.toLocaleString()} from DB dev · {s.appointmentsSet.toLocaleString()} appointments
            </div>
          ) },
    { label: "Calls This Month", value: overview.callsMonth.toLocaleString(), note: `${overview.callsToday} today · last ${overview.lastWorked.toLowerCase()}`,
      icon: PhoneCall, accent: "var(--neon-amber)", series: overview.calls14d,
      seriesNames: callDays.map((d) => `${formatIso(d, "short")}-Calls`),
      seriesCaption: "Calls a day, the last 14 days" },
  ];

  // Its goals for its dates: leads developed and appointments set, against what it has done (lead_stats()).
  const goalDays = projectDays({ start: raw.start_date, end: raw.end_date, today });
  const { leads: leadGoal, appts: apptGoal } = projectGoals({ raw, done: s, month: canManage ? monthCounts[p.id] ?? { leads: 0, appointments: 0 } : null, days: goalDays });

  // X-Dates by Month is the appointment projects' report (Sean, Nov 2026): a DB dev project's month bars are figures only,
  // and its Full report is its appointment project's.
  const xdateHref = dbdev ? null : (m, b) => `/reports/x-dates?project=${p.id}&month=${m}${b ? `&bucket=${b}` : ""}#names`;
  const xdateReport = dbdev ? (raw.appt_project_id ? `/reports/x-dates?project=${raw.appt_project_id}` : null) : `/reports/x-dates?project=${p.id}`;
  const rates = { id: p.id, name: p.name, type: p.type, lead: Number(raw.lead_rate ?? 0), appointment: Number(raw.appointment_rate ?? 0), confirmation: Number(raw.confirmation_rate ?? 0),
    specialGoal: raw.special_goal ?? null, specialRate: Number(raw.special_rate ?? 0) };
  // A DB dev project's Special Pay on its leads; an appointment project's on its appointments (Sean, Nov 2026).
  const special = ["DBDV", "APPT"].includes(p.type) ? specialPayLabel(rates.specialGoal, rates.specialRate, p.type) : null;

  return (
    <>
      <Topbar title="Project" sub={p.name} name={p.name} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <BackLink href="/projects" label="Back to projects" />

        <Card accent="var(--neon-cyan)">
          <div className="p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ background: p.color }}>{p.name.slice(0, 2).toUpperCase()}</span>
                <div className="min-w-0">
                  <h2 className="break-words text-lg font-bold tracking-tight">{p.name}</h2>
                  <p className="text-sm text-muted-foreground">
                    <Link href={`/clients/${clientSlug(p.client)}`} className="transition-colors hover:text-primary hover:underline">{p.client}</Link>
                    {client ? null : team.length ? ` · ${team.map((r) => r.short).join(", ")}` : " · nobody assigned"}
                    {p.salesRep ? <span data-project-sales-rep> · Sales Rep {p.salesRep}</span> : null}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ToneBadge tone={typeTone[p.type] ?? "slate"}>{p.type}</ToneBadge>
                <ToneBadge tone={statusTone[p.status] ?? "slate"}>{p.status}</ToneBadge>
                {admin ? <ProjectRatesForm project={rates} ranges={payRules?.rates} /> : null}
                {/* Dec Sheet Pay (Sean, Nov 2026): an administrator or the client's Sales Rep sets it. */}
                {admin || (p.salesRepId && p.salesRepId === me?.id) ? <DecSheetRate projectId={p.id} rate={raw.dec_sheet_rate ?? 10} /> : null}
                {/* The program's next term (Oct 2026): a new lead project carrying the viable names on. */}
                {admin && dbdev ? <RenewProject project={{ id: p.id, name: p.name }} team={team} staff={staff}
                  filters={{ q: list.q, ...list.filters, ...names }} filterLabel={filterLabel} /> : null}
                {/* A list taken off, the project kept, for a new one (Sean, Dec 2026); an appointment project's with
                    the DB dev projects tied to it. */}
                {admin && (dbdev || p.type === "APPT") ? <ClearList project={{ id: p.id, name: p.name }} appointments={p.type === "APPT"} /> : null}
                {client ? null : <ProjectForm project={p.raw ? { ...p.raw, company: p.raw.company?.[0] ?? p.raw.company, type: p.raw.type?.[0] ?? p.raw.type, status: p.raw.status?.[0] ?? p.raw.status } : p} options={options}
                  funding={funding?.plan ?? null} canFund={admin && Boolean(funding)} />}
              </div>
            </div>
            {p.description && !client ? <p className="mt-4 text-sm text-muted-foreground">{p.description}</p> : null}
            {renewals.from || renewals.to.length ? (
              <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm" data-renewal-links>
                {renewals.from ? <span>Renewal of <Link href={`/projects/${renewals.from.id}`} className="font-medium text-primary hover:underline">{renewals.from.name}</Link></span> : null}
                {renewals.to.map((r) => <span key={r.id}>Renewed as <Link href={`/projects/${r.id}`} className="font-medium text-primary hover:underline">{r.name}</Link></span>)}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[0.66rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              {p.startDate !== "—" || p.endDate !== "—" ? <span data-project-dates>{p.startDate} — {p.endDate}</span> : null}
              {raw.contact_name || raw.city || raw.phone ? (
                // This project's office: its agent, where it is and its time zone (the client's, or its own).
                <span data-project-office>
                  Office: {[raw.contact_name && `${raw.contact_name}${raw.contact_title ? `, ${raw.contact_title}` : ""}`, raw.phone,
                    [raw.address, raw.city, [raw.state, raw.zip].filter(Boolean).join(" ")].filter(Boolean).join(", "),
                    options.timezones?.find((z) => z.id === raw.timezone_id)?.name].filter(Boolean).join(" · ")}
                </span>
              ) : null}
              {apptProject ? (
                <span>Promotes leads to <Link href={`/projects/${apptProject.id}`} className="text-primary hover:underline">{apptProject.name}</Link></span>
              ) : null}
              {admin ? (
                <span data-rates>
                  Pays {usd(rates.lead)} a lead · {usd(rates.appointment)} an appointment · {usd(rates.confirmation)} confirmation pay
                  {special ? <span data-special-pay> · Special Pay {special}</span> : null}
                </span>
              ) : null}
            </div>
          </div>
        </Card>

        <ProjectGoals leads={leadGoal} appts={apptGoal} days={goalDays} hint={admin ? "No goals set. Edit the project to give it a lead or appointment goal." : null} />

        {/* How the client pays for the program, and its payments (client, Nov 2026): administrators. */}
        {admin && funding ? (
          <FundingCard funding={funding} today={today} projectId={pid}
            rates={{ lead: p.raw?.bill_lead_rate ?? null, appt: p.raw?.bill_appointment_rate ?? null }} />
        ) : null}

        {/* The figures in one even row; then the call results beside the calendar, each as tall as the other. */}
        <div className="expand-row grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:flex" data-from="xl">
          {tiles.map((t, i) => (
            <StatTile key={t.label} {...t} className="animate-pop-in" style={{ animationDelay: `${i * 60}ms` }} />
          ))}
        </div>

        <div className="space-y-4" data-project-cards>
        <ResultBreakdown rows={results} type={p.type} />

        {/* The whole calendar (Sean, Dec 2026), in place of a small one that only counted. */}
        <CalendarSection kind="project" label="Project Calendar" base={`/projects/${pid}`} query={`project=${pid}`} ids={scope?.ids ?? [pid]} calendarId={scope?.ids?.[0] ?? pid}
          note={scope?.shared ? `Shared with ${scope.label}, where this project's appointments go.` : "Only this project's appointments."}
          today={today} timeZone={await getBusinessTimeZone()} params={otherParams(sp, "cv", "cd")} cv={sp?.cv} cd={sp?.cd} />
        </div>

        {bestTimes ? <ProjectBestTimes projectId={p.id} data={bestTimes} /> : null}

        {client ? null : <ProjectTeam
          projectId={p.id}
          team={team}
          staff={staff}
          canManage={canManage}
          canOpenLists={canOpenLists}
          unassigned={overview.unassigned}
          namesLeft={overview.viableLeft}
        />}

        {apptUpdates ? (
          <Card id="appointment-updates" data-project-appt-updates>
            <SectionHeader label="Appointment Updates" icon={ClipboardCheck}
              action={(
                <span className="flex items-center gap-3">
                  <span className="text-[0.66rem] font-semibold tracking-[0.1em] text-muted-foreground" data-appt-updates-span>{apptUpdates.length} · {apptSpanLabel}</span>
                  {/* The list as shown, every column and each update (Sean, Dec 2026: Mike sends it to his clients with his billing). */}
                  <CsvButton csv={apptUpdatesCsv(apptUpdates, timeZone)} disabled={!apptUpdates.length} data-appt-updates-csv
                    fileName={`${clientSlug(p.name) || "project"}_appointment_updates_${apptRange ? `${apptRange.from}_${apptRange.to}` : apptAll ? "all" : today}.csv`} />
                </span>
              )} />
            <ApptUpdatesSpan base={`/projects/${p.id}`} params={otherParams(sp, "af", "at", "aa", "aq")} range={apptRange} all={apptAll}>
              <form method="get" action={`/projects/${p.id}#appointment-updates`} className="ml-auto inline-flex" role="search">
                {Object.entries(otherParams(sp, "aq")).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                <input type="search" name="aq" defaultValue={apptQ} aria-label="Search business name" placeholder="Search business name"
                  className="h-8 w-48 rounded-md border border-[var(--panel-border)] bg-background/40 px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50" data-appt-updates-search />
              </form>
              <ParamSelect name="au" label="Update status" placeholder="Any update" value={apptStatus ?? ""} clears={[]}
                options={UPDATE_STATUSES.map(([value, label]) => ({ value, label }))} />
            </ApptUpdatesSpan>
            <p className="border-b border-[var(--panel-border)] px-5 py-2 text-xs text-muted-foreground">
              The client&apos;s list, as they see it: Update Status records how each appointment went for them.
            </p>
            {apptUpdates.length ? (
              <div className="[--table-max:36rem]">
                <ClientAppointments rows={apptUpdates} carriers={carriers} today={today} timeZone={timeZone} back={`/projects/${p.id}#appointment-updates`} />
              </div>
            ) : <p className="p-8 text-center text-sm text-muted-foreground">No {apptStatus ? `${UPDATE_STATUSES.find(([k]) => k === apptStatus)[1]} ` : ""}appointments {apptQ ? `matching “${apptQ}”` : apptAll ? "on this project yet" : apptRange ? `from ${apptSpanLabel}` : "in the 60 days either side of today"}.</p>}
          </Card>
        ) : null}

        <Card>
          <SectionHeader
            label="X-Dates by Month"
            icon={CalendarSearch}
            action={xdateReport ? (
              <Link href={xdateReport} className="flex items-center gap-1 text-[0.66rem] font-bold uppercase tracking-[0.14em] text-primary transition-opacity hover:opacity-75" data-xdate-report>
                {dbdev ? "Appointment project's report" : "Full report"} <ArrowRight className="size-3" />
              </Link>
            ) : null}
          />
          <div className="p-5">
            <XdateMonths data={xdates} href={xdateHref} today={today} compact />
          </div>
        </Card>

        {/* The old system's pipeline sheet (Sean, Nov 2026): the same leads by month, off the list, viable,
            appointments projected at the project's rate (20% unless an administrator sets it) and set. The
            client's people see it too, for each of their projects. */}
        <Card data-pipeline-card>
          <SectionHeader label="Pipeline by Month" icon={TrendingUp} />
          <PipelineMonths data={xdates} rate={p.raw.projected_conversion} today={today} />
        </Card>

        <Card id="leads">
          <SectionHeader
            label="Leads on this Project"
            icon={ListChecks}
            action={admin ? (
              // Administrators only: every lead on the project, in the import template's columns. A plain download link;
              // or with its linked project too, DB Dev and Appt in one file, as the old system exported a project (Sean, Nov 2026).
              <span className="flex flex-wrap gap-2">
                <a
                  href={`/api/projects/${p.id}/export`}
                  download
                  data-export-project
                  title="Every lead on this project with its current data, in the import template's columns"
                  className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--panel-border)] px-2.5 py-1 text-[0.66rem] font-bold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                >
                  <Download className="size-3.5" /> Export CSV
                </a>
                {!dbdev || raw.appt_project_id ? (
                  <a
                    href={`/api/projects/${p.id}/export?both=1`}
                    download
                    data-export-both
                    title={dbdev ? "This DB Dev project's names and its appointment project's, in one file" : "This appointment project's leads and its DB Dev projects' names, in one file"}
                    className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--panel-border)] px-2.5 py-1 text-[0.66rem] font-bold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                  >
                    <Download className="size-3.5" /> {dbdev ? "With Appt project" : "With DB Dev"}
                  </a>
                ) : null}
              </span>
            ) : null}
          />
          {/* Moving names to another project (Sean, Oct 2026): administrators and account managers tick them here. */}
          <MovePicker>
          {/* Narrowed by the names' data, and sorted, in place. */}
          {canManage ? <NameFilters names={names} sort={sort} sorts={NAME_SORTS} /> : null}
          {canManage ? <MoveBar projectId={p.id} type={dbdev ? "DBDV" : "APPT"} total={leads.total} filters={{ q: list.q, ...list.filters, ...names }} results={callResults} /> : null}
          {/* A client's people take names they don't want off their list (Oct 2026), remembered for later lists. */}
          {client ? <MarkBar /> : null}
          <FilterTable
            columns={[...(canManage || client ? [{ label: <PickAll ids={leads.rows.map((l) => l.id)} />, className: "w-8" }] : []), "Company", "Contact",
              ...(canManage ? ["Location", "SIC", { label: "Employees", className: "text-right" }] : []), "Call result", "X-Date", "Assigned"]}
            filters={[
              // A project's names stand on its own kind of project's results.
              { key: "result", label: "Call result", kind: "select", options: callResults.filter((c) => c.project_type === (dbdev ? "DBDV" : "APPT")).map((c) => ({ value: String(c.id), label: c.name })) },
              ...(client ? [] : [{ key: "rep", label: "Assigned", kind: "select", options: team.map((r) => ({ value: String(r.id), label: r.name })) }]),
            ]}
            placeholder="Search this project's leads…"
            empty="No leads on this project yet."
            query={list.q}
            selected={list.filters}
            paging={pageInfo(leads.total, list.page, list.perPage)}
            rows={leads.rows.map((l) => ({
              id: l.id,
              node: (
                <TableRow>
                  {canManage || client ? <TableCell className="w-8"><PickBox id={l.id} name={l.co} /></TableCell> : null}
                  <TableCell className="font-medium"><Link href={`/leads/${l.id}`} className="transition-colors hover:text-primary">{l.co}</Link></TableCell>
                  <TableCell>{l.contact}</TableCell>
                  {canManage ? (
                    <>
                      <TableCell className="text-muted-foreground">{l.city}</TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{l.sic ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums" data-employees>{l.employees ?? "—"}</TableCell>
                    </>
                  ) : null}
                  <TableCell><ResultBadge result={l.result} /></TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">{l.xdate}</TableCell>
                  <TableCell className={l.rep === "Unassigned" ? "text-muted-foreground" : ""}>{l.rep}</TableCell>
                </TableRow>
              ),
            }))}
          />
          </MovePicker>
        </Card>

        {/* The client's profile sheet (Sean, Oct 2026): what managers read on every lead sheet. The client
            fills it in from a private link as they come on board, and from their own sign-in after. At the foot
            of the page (Nov 2026), so its top holds what is looked at most. */}
        {info ? (
          <Card id="project-info" data-project-info-card className="overflow-hidden">
            <SectionHeader wrap label="Project Info" icon={ClipboardList}
              action={admin ? (
                <div className="flex flex-wrap items-center gap-2">
                  {/* Tied to an appointment project: one sheet for them all, or its own (Sean, Oct 2026). */}
                  {info.tied_id ? <OwnInfoSwitch projectId={p.id} own={info.own} tiedName={info.tied_name} /> : null}
                  {/* One client's many projects on the same sheet (Sean, Nov 2026): copied from another, all but the contacts. */}
                  <CopyInfoDialog projectId={info.project_id} projectName={info.project_name}
                    trigger={<Button size="sm" variant="outline" data-copy-project-info><Copy /> Copy from…</Button>} />
                  <InfoLinkDialog projectId={info.project_id} defaultTo={info.agent_email ?? info.client_email ?? ""} defaultName={info.contact_name ?? ""}
                    trigger={<Button size="sm" variant="outline" data-send-project-info><Send /> Send to client</Button>} />
                  <ProjectInfoDialog info={info} carriers={carriers} addCarriers trigger={<Button size="sm" data-edit-project-info><Pencil /> Edit</Button>} />
                </div>
              ) : null} />
            <ProjectInfoView info={info} wide callerLines={callerLines} emptyHint="Send the client their link to fill it in, or fill it in here." />
          </Card>
        ) : null}
      </div>
    </>
  );
}

/**
 * Appointment Updates as a CSV (Sean, Dec 2026: "export in csv with all of the listed data, including the appt status
 * updates"): a row an appointment, each column the list shows and the update's details (premiums, policy lines, when
 * and by whom, the last note).
 */
function apptUpdatesCsv(rows, timeZone) {
  const day = (iso) => (iso ? formatIso(String(iso).slice(0, 10), "numeric") : "");
  const local = (ts) => (ts ? new Date(ts).toLocaleDateString("en-US", { timeZone: timeZone || "America/Phoenix", month: "2-digit", day: "2-digit", year: "numeric" }) : "");
  const money = (n) => (n == null ? "" : Number(n).toFixed(2));
  const lines = (list) => (list ?? []).map((l) => [lineLabel(l.line), l.premium != null && l.premium !== "" ? "$" + Number(l.premium).toFixed(2) : null, l.carrier || null].filter(Boolean).join(" ")).join("; ");
  return csvText([
    ["Business", "Location", "Project", "Agent", "Developed", "Appt date", "Appt time", "Appt status", "X-Date", "Set by",
      "Update status", "Updated on", "Updated by", "Date closed", "Potential premium", "Written premium", "Policy lines", "Update due by", "Last note"],
    ...rows.map((a) => [
      a.co, a.location ?? "", a.project, a.agent === "—" ? "" : a.agent, local(a.developedAt), day(a.date), a.apptTime ?? "",
      String(a.status ?? "").replace(/^Appointment-?/, "") || "Appointment", day(a.xdate), a.manager === "—" ? "" : a.manager,
      a.updateLabel ?? "", local(a.updateAt), a.updateBy ?? "", day(a.soldOn), money(a.potential), money(a.total),
      lines(a.soldLines), day(a.dueOn), a.lastNote ?? "",
    ]),
  ]);
}

/**
 * Appointment Updates' days (Sean, Dec 2026): 60 days either side of today (the start), a range picked, or all of
 * them; kept in the address with the page's other choices, back at the section.
 */
function ApptUpdatesSpan({ base, params, range, all, children }) {
  const href = (extra) => `${base}?${new URLSearchParams({ ...params, ...extra })}#appointment-updates`.replace("?#", "#");
  const pill = (on) => cn("rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
    on ? "border-primary bg-primary/12 text-primary" : "border-[var(--panel-border)] text-muted-foreground hover:bg-muted");
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-[var(--panel-border)] px-5 py-2" data-appt-updates-range>
      <Link href={href({})} className={pill(!range && !all)} data-appt-span="default">60 days either side</Link>
      <form method="get" action={`${base}#appointment-updates`} className="inline-flex">
        {Object.entries(params).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <DateRangePicker fromName="af" toName="at" defaultFrom={range?.from} defaultTo={range?.to} maxDays={3660} active={Boolean(range)} />
      </form>
      <Link href={href({ aa: "all" })} className={pill(all)} data-appt-span="all">All</Link>
      {children}
    </div>
  );
}

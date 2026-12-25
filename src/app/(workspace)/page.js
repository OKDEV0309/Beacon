import Link from "@/components/shared/intent-link";
import {
  Target, CalendarCheck, Users, Percent, FolderOpen, PhoneCall, Eye,
  Activity, CalendarClock, ListChecks, Radio, FolderKanban, PieChart, CheckCheck, UserCheck, CalendarX2,
} from "lucide-react";
import { subscriptionNotice } from "@/lib/subscription";
import { mediumDate } from "@/lib/format";
import Topbar from "@/components/layout/topbar";
import ResultBadge from "@/components/shared/result-badge";
import StatTile from "@/components/shared/stat-tile";
import SectionHeader from "@/components/shared/section-header";
import MetricBar from "@/components/shared/metric-bar";
import { Card } from "@/components/ui/card";
import { TableCell, TableRow } from "@/components/ui/table";
import FilterTable from "@/components/shared/filter-table";
import TipLayer from "@/components/shared/tip-layer";
import ParamSelect from "@/components/shared/param-select";
import { monthBarTips } from "@/lib/chart-tips";
import { dashboardView } from "@/features/dashboard/role-views";
import { getAppointments } from "@/features/appointments/queries";
import LeadVolumeChart from "@/features/dashboard/components/lead-volume-chart";
import ProductionChart from "@/features/dashboard/components/production-chart";
import { chartRange } from "@/lib/production-chart";
import {
  getDashboardStats, getDeveloped, getTeamTiles, getLeadVolume, getManagerDashboard, getManagerUser, getMySchedule, getProduction, getProductionChart,
  getProductionChartOptions, getProductionGoals, getReports, getTeamProduction,
} from "@/features/dashboard/queries";
import DailyProductionCard from "@/features/dashboard/components/daily-production";
import DevelopedCard from "@/features/dashboard/components/developed-card";
import RecentDevelopedCard, { RECENT_KINDS } from "@/features/dashboard/components/recent-developed-card";
import MySchedule from "@/features/dashboard/components/my-schedule";
import PeriodSwitch from "@/features/dashboard/components/period-switch";
import TileMenu from "@/features/dashboard/components/tile-menu";
import ProductionCard from "@/features/dashboard/components/production-card";
import TeamProductionCard from "@/features/dashboard/components/team-production";
import ViewNav from "@/features/dashboard/components/view-nav";
import { otherParams, readView } from "@/features/dashboard/views";
import { getPayRules } from "@/features/pay/queries";
import { addDays, daysBetween, formatIso, formatRange, isIsoDate, monthGrid, monthStart } from "@/lib/dates";
import { hoursLabel, TILE_PERIODS, tileRange, VIEW_PERIODS, viewRange } from "@/lib/pay";
import { getRecentLeads } from "@/features/leads/queries";
import { getProjects } from "@/features/projects/queries";
import { getMyWorkload } from "@/features/users/queries";
import { getCurrentUser } from "@/lib/server/session";
import { getClientActivity, getClientCampaigns, getClientDashboard, getClientPipeline, getClientSales, getRenewalConversion, salesRangeOf } from "@/features/dashboard/queries";
import ClientActivity from "@/features/dashboard/components/client-activity";
import SalePipeline from "@/features/dashboard/components/sale-pipeline";
import { CLIENT_PERIODS, PIPELINE_PERIODS, appointmentsTile, clientPeriod, clientPeriodFrom, leadsTile, pipelineMonths, pipelineTile, resultsTile } from "@/features/dashboard/client-tiles";
import { getBusinessTimeZone, getBusinessToday } from "@/lib/server/business-day";
import CallActivityCard from "@/features/dashboard/components/call-activity";
import { getCallActivity } from "@/features/phone/queries";
import { twilioConfig } from "@/lib/server/twilio";
import { getDashboardLayouts } from "@/features/dashboard/queries";
import DashboardSections from "@/features/dashboard/components/dashboard-sections";
import { resolveLayout } from "@/lib/dashboard-layout";
import Streamed, { SectionSkeleton, TilesSkeleton } from "@/features/dashboard/components/streamed";
import { readCampaign } from "@/features/campaign-types/filter";
import CampaignPicker from "@/features/campaign-types/components/campaign-picker";

export const dynamic = "force-dynamic";

const BAR_COLORS = [
  "var(--neon-cyan)", "var(--neon-emerald)", "var(--neon-amber)",
  "var(--neon-violet)", "var(--neon-magenta)",
];


const PERIOD_KEYS = TILE_PERIODS.map(([k]) => k);
const VIEW_KEYS = VIEW_PERIODS.map(([k]) => k);
// Recent Leads & Appointments: a day, a week or a pay period.
const RECENT_PERIODS = VIEW_PERIODS.filter(([k]) => k !== "month").sort((a, b) => ["day", "week", "period"].indexOf(a[0]) - ["day", "week", "period"].indexOf(b[0]));

/** A card's period switch and day navigator, for the view read from the address. */
function viewControls(sp, v, { keyParam, dateParam, options, name }) {
  return {
    switcher: <PeriodSwitch param={keyParam} current={v.key} params={otherParams(sp, keyParam)} options={options} />,
    nav: (
      <ViewNav params={otherParams(sp, dateParam)} dateParam={dateParam} anchor={v.anchor} label={v.label}
        prev={v.prev} next={v.next} today={v.today} showsToday={v.showsToday} name={v.key === "period" ? "pay period" : v.key} />
    ),
  };
}

/** A read started the first time it's asked for, and only then: a section collapsed or hidden asks for nothing. */
function lazy(read) {
  let p;
  return () => {
    if (!p) {
      const mine = Promise.resolve().then(read);
      p = mine;
      // A read two sections share, one of them failing first, isn't an unhandled rejection; and a failed read is
      // forgotten, so the section's second try (Streamed) reads again rather than getting the same failure back.
      mine.catch(() => { if (p === mine) p = null; });
    }
    return p;
  };
}

// Where each kind of section will be while its figures come in, about its own height.
const SKELETON = { chart: "24rem", schedule: "26rem", production: "16rem", developed: "16rem", recent: "16rem", team: "14rem", calls: "12rem", reps: "12rem", volume: "18rem", pipeline: "16rem", activity: "16rem" };
const skeleton = (id) => <SectionSkeleton height={SKELETON[id]} />;

export default async function Dashboard({ searchParams }) {
  // Cached per request — the layout has usually resolved this already.
  const me = await getCurrentUser();
  const role = me?.role ?? "client";
  const sp = await searchParams;
  // Whose account manager's dashboard this is: their own, or (?view=) the
  // one an administrator opened to see it as that manager does.
  let subject = null;
  if (role === "manager" && me?.id) subject = { id: me.id, first_name: me.first_name, last_name: me.last_name, own: true };
  else if (role === "admin" && /^\d+$/.test(sp?.view ?? "")) {
    const u = await getManagerUser(Number(sp.view));
    if (u) subject = { ...u, own: false };
  }
  const isManager = Boolean(subject);
  const view = dashboardView(isManager ? "manager" : role);
  const client = view.audience === "client";
  const company = view.audience === "company" && !isManager;

  // A customizable dashboard (Sean, Nov 2026): this kind's layout, the administrators' default and the person's own
  // (an administrator viewing a manager's dashboard sees that manager's). Customized from Settings or My Profile.
  const kind = isManager ? "manager" : company ? "admin" : client ? "client" : "agent";

  // The page waits only for the quick reads every section counts by: the business's day, its time zone, the pay rules
  // and the layout. Then it's sent, and each section follows on its own as its figures come in (Dec 2026: the page
  // waited for every read, its slowest included, before showing anything). Only the sections shown are read.
  const [businessToday, rules, tz, layouts] = await Promise.all([
    getBusinessToday(),
    isManager || view.audience === "company" ? getPayRules() : null,
    getBusinessTimeZone(),
    getDashboardLayouts(kind, subject ? subject.id : me?.id),
  ]);
  const sections = resolveLayout(kind, layouts.role, layouts.mine);

  // Call Activity (Nov 2026): every manager's calls on the Lighthouse phone, for administrators and managers,
  // over the day chosen (?ck=, ?cd=; today to begin with). Once the Twilio line is set up: before, there are none.
  // A manager's dashboard (Sean, Nov 2026): their own line to begin with, the team (?cs=team: account
  // managers only, no administrators or Sales Reps) a click away. The company's: everyone on the phone.
  const callScope = isManager ? (sp?.cs === "team" ? "team" : "me") : "all";
  const callNode = (isManager || company) && twilioConfig() ? (() => {
    const v = readView(sp, { keyParam: "ck", dateParam: "cd", keys: VIEW_KEYS, today: businessToday, time: rules.time });
    return (
      <Streamed name="calls" fallback={skeleton("calls")} load={() => getCallActivity(v.range, { scope: callScope, userId: subject?.id ?? null })} render={(rows) => (
        <CallActivityCard rows={rows} view={v} timeZone={tz}
          scope={callScope} userId={subject?.id ?? null} opens={me.role === "admin" ? "all" : me.id}
          scopeLinks={isManager ? Object.fromEntries(["me", "team"].map((c) => [c, `/?${new URLSearchParams({ ...otherParams(sp, "cs"), ...(c === "team" ? { cs: "team" } : {}) })}`])) : null}
          {...viewControls(sp, v, { keyParam: "ck", dateParam: "cd", options: VIEW_PERIODS })} />
      )} />
    );
  })() : null;

  const tilesRow = (tiles) => (
    <div className="expand-row grid grid-cols-1 gap-4 sm:grid-cols-2 xl:flex" data-from="xl">
      {tiles.map((t, i) => (
        <StatTile key={t.label} {...t} trace className="animate-pop-in"
          style={{ animationDelay: `${i * 60}ms` }} />
      ))}
    </div>
  );

  let nodes;
  let teamOf = null;
  if (isManager) {
    // An account manager's own four tiles, each counted over the period chosen on it (the pay period by default).
    const periods = {
      ap: PERIOD_KEYS.includes(sp?.ap) ? sp.ap : "period",
      ld: PERIOD_KEYS.includes(sp?.ld) ? sp.ld : "period",
    };
    const ranges = { appts: tileRange(periods.ap, businessToday, rules.time), leads: tileRange(periods.ld, businessToday, rules.time) };
    // Row two: their production over the day or period chosen, and their own calendar (the month chosen).
    const prod = readView(sp, { keyParam: "dp", dateParam: "dd", keys: VIEW_KEYS, today: businessToday, time: rules.time });
    const cm = typeof sp?.cm === "string" && isIsoDate(`${sp.cm}-01`) ? `${sp.cm}-01` : monthStart(businessToday);
    const grid = monthGrid(cm);
    // Row three: what they developed over the day, week or pay period chosen, and the team's day.
    const recent = readView(sp, { keyParam: "rl", dateParam: "rd", keys: RECENT_PERIODS.map(([k]) => k), today: businessToday, time: rules.time });
    const dash = lazy(() => getManagerDashboard({ userId: subject.id, today: businessToday, ranges }));
    // A day comes with the week up to it, for the card's bars.
    const person = lazy(() => getProduction(prod.key === "day" ? { from: addDays(prod.anchor, -6), to: prod.anchor } : prod.range)
      .then((rows) => rows.find((r) => r.userId === subject.id) ?? null));
    teamOf = lazy(() => getTeamProduction(businessToday));
    const noDay = { leads: 0, appts: 0, workedMinutes: 0, calls: 0, leadsGoal: null, apptsGoal: null, startedAt: null };

    nodes = {
      tiles: <Streamed name="tiles" fallback={<TilesSkeleton />} load={dash} render={(m) => tilesRow(managerTiles(m, { tz, periods, sp }))} />,
      production: (
        <Streamed name="production" fallback={skeleton("production")} load={() => Promise.all([person(), dash()])} render={([p, m]) => (
          <ProductionCard person={p} view={prod} timeZone={tz} readOnly={!subject.own} today={m.today ?? noDay}
            {...viewControls(sp, prod, { keyParam: "dp", dateParam: "dd", options: VIEW_PERIODS })} />
        )} />
      ),
      schedule: (
        <Streamed name="schedule" fallback={skeleton("schedule")}
          load={() => getMySchedule({ userId: subject.id, from: grid[0], to: grid[41], today: businessToday, timeZone: tz, owner: subject.own })}
          render={(schedule) => <MySchedule items={schedule.items} awaiting={schedule.awaiting} month={cm} today={businessToday} params={otherParams(sp, "cm")} />} />
      ),
      developed: (
        <Streamed name="developed" fallback={skeleton("developed")}
          load={() => getDeveloped({ userId: subject.id, from: recent.range.from, to: recent.range.to, timeZone: tz })}
          render={(rows) => (
            <DevelopedCard rows={rows} view={recent} projectLinks={role === "admin"}
              {...viewControls(sp, recent, { keyParam: "rl", dateParam: "rd", options: RECENT_PERIODS })} />
          )} />
      ),
      team: (
        <Streamed name="team" fallback={skeleton("team")} load={teamOf} render={(rows) => (
          <TeamProductionCard rows={rows} meId={subject.id} meLabel={subject.own ? "you" : null} dayLabel={formatIso(businessToday, "long").replace(/, \d{4}$/, "")} />
        )} />
      ),
      calls: callNode,
    };
  } else if (company) {
    // An administrator's view of the team: a day (today to begin with) or a pay period, week or month.
    const v = readView(sp, { keyParam: "dp", dateParam: "dd", keys: VIEW_KEYS, today: businessToday, time: rules.time });
    // And the top tiles: what the managers developed over a day, the pay period (to begin with), a week or a month.
    const tp = { tl: VIEW_KEYS.includes(sp?.tl) ? sp.tl : "period", ta: VIEW_KEYS.includes(sp?.ta) ? sp.ta : "period" };
    // A Sales Rep's clients only (?tr=; Sean, Nov 2026), and Conversion's renewal month and year (?rm=, ?ry=; this month to begin with).
    const tileRep = typeof sp?.tr === "string" && /^[1-9]\d{0,17}$/.test(sp.tr) ? Number(sp.tr) : null;
    const thisYear = Number(businessToday.slice(0, 4));
    const rm = /^(?:[1-9]|1[0-2])$/.test(String(sp?.rm ?? "")) ? Number(sp.rm) : Number(businessToday.slice(5, 7));
    const ry = /^\d{4}$/.test(String(sp?.ry ?? "")) && Math.abs(Number(sp.ry) - thisYear) <= 5 ? Number(sp.ry) : thisYear;
    // The calendar in place of Today's Schedule, as a manager's dashboard has it: every manager's
    // appointments (an administrator who is a Sales Rep, their own clients'), and the administrator's own
    // reminders and messages (Sean, Oct 2026).
    const cm = typeof sp?.cm === "string" && isIsoDate(`${sp.cm}-01`) ? `${sp.cm}-01` : monthStart(businessToday);
    const grid = monthGrid(cm);
    // The administrator's chart of what the team developed: a day (by the hour) to two years, everyone or one manager or project.
    const range = chartRange(typeof sp?.pr === "string" ? sp.pr : "1D", businessToday, { from: sp?.pf, to: sp?.pt });
    const id = (x) => (typeof x === "string" && /^\d{1,18}$/.test(x) ? Number(x) : null);
    const selected = { user: id(sp?.pu), project: id(sp?.pp) };
    // The administrator's Recent Leads & Appointments: what every manager developed on a day (today to begin
    // with), a week, a pay period or days of their own choosing; leads, appointments or both.
    const recentKind = RECENT_KINDS.some(([k]) => k === sp?.rk) ? sp.rk : "both";
    let rv;
    if (sp?.rl === "custom" && isIsoDate(sp?.rf) && isIsoDate(sp?.rt)) {
      const to = sp.rt <= businessToday ? sp.rt : businessToday;
      const from = sp.rf > to ? to : daysBetween(sp.rf, to) > 366 ? addDays(to, -366) : sp.rf;
      rv = { key: "custom", anchor: to, range: { key: "custom", from, to }, label: formatRange(from, to), today: businessToday };
    } else {
      rv = readView(sp, { keyParam: "rl", dateParam: "rd", keys: RECENT_PERIODS.map(([k]) => k), today: businessToday, time: rules.time });
    }
    // The team's production today: Appointments by Rep, and Daily Production on today (one read for both).
    const todays = lazy(() => getProduction({ from: businessToday, to: businessToday }));
    const onToday = v.range.from === businessToday && v.range.to === businessToday;
    // The campaign type the administrator's figures count (Campaign Types phase 4, ?ct=): Insurance to begin with.
    const campaign = lazy(() => readCampaign(sp?.ct));
    const tiles = lazy(async () => {
      const c = await campaign();
      const [t, conversion] = await Promise.all([
        getTeamTiles({ today: businessToday, rep: tileRep, campaign: c, ranges: { leads: viewRange(tp.tl, businessToday, rules.time), appts: viewRange(tp.ta, businessToday, rules.time) } }),
        getRenewalConversion({ year: ry, month: rm, rep: tileRep, campaign: c }),
      ]);
      const team = { ...t, conversion, rep: tileRep, thisYear, periods: tp, campaign: c };
      // Active Clients before its migration: as it was, from the dashboard's stats.
      return { team, s: team.clients ? null : await getDashboardStats() };
    });

    nodes = {
      tiles: <Streamed name="tiles" fallback={<TilesSkeleton />} load={tiles} render={({ team, s }) => (
        <>
          {/* The top tiles for one Sales Rep's clients (Sean, Nov 2026), an administrator's choice; and the campaign type
              the dashboard counts (Campaign Types phase 4: Insurance to begin with). */}
          {team.reps?.length || team.campaign ? (
            <div className="relative z-10 flex flex-wrap justify-end gap-2">
              <CampaignPicker campaign={team.campaign} clears={[]} />
              {team.reps?.length ? (
                <span data-tile-rep>
                  <ParamSelect name="tr" label="Sales Rep" placeholder="Everyone" value={team.rep ? String(team.rep) : ""}
                    options={team.reps.map((r) => ({ value: String(r.id), label: r.name }))} clears={[]} />
                </span>
              ) : null}
            </div>
          ) : null}
          {tilesRow(companyTiles(team, s, sp))}
        </>
      )} />,
      chart: (
        <Streamed name="chart" fallback={skeleton("chart")} load={async () => {
          const c = await campaign();
          return Promise.all([
            getProductionChart({ from: range.from, to: range.to, ...selected, campaign: c }),
            // The months shown, and a year either way for setting goals ahead.
            getProductionGoals(addDays(range.from < businessToday ? range.from : businessToday, -366), addDays(businessToday, 366)),
            getProductionChartOptions(),
          ]);
        }} render={([data, goals, options]) => (
          <ProductionChart data={data} range={range} goals={goals} options={options} selected={selected} params={otherParams(sp)} today={businessToday} />
        )} />
      ),
      recent: (
        <Streamed name="recent" fallback={skeleton("recent")}
          load={async () => getDeveloped({ from: rv.range.from, to: rv.range.to, timeZone: tz, kinds: recentKind === "both" ? ["lead", "appointment"] : [recentKind], campaign: await campaign() })}
          render={(rows) => (
            <RecentDevelopedCard rows={rows} view={rv} kind={recentKind} params={otherParams(sp)}
              kindSwitch={<PeriodSwitch param="rk" current={recentKind} params={otherParams(sp, "rk")} options={RECENT_KINDS} />}
              {...viewControls(sp, rv, { keyParam: "rl", dateParam: "rd", options: RECENT_PERIODS })} />
          )} />
      ),
      // The calendar in place of Today's Schedule (every manager's appointments, the administrator's own reminders).
      // An administrator who is a client's Sales Rep: their own clients' (Sean, Nov 2026).
      schedule: (
        <Streamed name="schedule" fallback={skeleton("schedule")}
          load={() => getMySchedule({ userId: me.id, from: grid[0], to: grid[41], today: businessToday, timeZone: tz, owner: true, everyone: true, salesRep: Boolean(me.salesRep) })}
          render={(schedule) => (
            <MySchedule items={schedule.items} awaiting={schedule.awaiting} month={cm} today={businessToday}
              params={otherParams(sp, "cm")} allHref="/appointments" stacked />
          )} />
      ),
      // Appointments by Rep: those each set today (Sean, Dec 2026: it counted every appointment, the old system's loaded
      // too, with no way to tell when; another day's are on Daily Production), as Daily Production counts them.
      reps: (
        <Streamed name="reps" fallback={skeleton("reps")} load={todays} render={(rows) => (
          <RepsCard today reps={rows.filter((r) => r.appts > 0).sort((a, b) => b.appts - a.appts || a.name.localeCompare(b.name)).map((r) => ({ name: r.name, appts: r.appts }))} />
        )} />
      ),
      // The team's day: every manager's production, then everyone's calls on the Lighthouse phone.
      production: (
        <Streamed name="production" fallback={skeleton("production")} load={() => (onToday ? todays() : getProduction(v.range))} render={(rows) => (
          <DailyProductionCard rows={rows} view={v} timeZone={tz}
            picker={
              // Any manager's dashboard, as they see it.
              <ParamSelect name="view" label="Open a manager's dashboard" placeholder="Choose a manager" value=""
                options={rows.filter((r) => r.role === "manager").map((r) => ({ value: r.userId, label: r.name }))} />
            }
            {...viewControls(sp, v, { keyParam: "dp", dateParam: "dd", options: VIEW_PERIODS })} />
        )} />
      ),
      calls: callNode,
    };
  } else if (client) {
    // A client's top row (Sean, Oct 2026): leads, appointments and their results over the period chosen
    // (?cp=, all time to begin with), and the viable leads renewing over the months ahead (?up=, three).
    const cp = clientPeriod(sp?.cp);
    const up = pipelineMonths(sp?.up);
    const periodSwitch = (param, current, options) => <PeriodSwitch param={param} current={current} params={otherParams(sp, param)} options={options} />;
    // Row three (Sean, Oct 2026): Recent Activity, the last week to begin with (?af=, ?ato=), by project (?ap=) and type (?at=).
    const id = (v) => (typeof v === "string" && /^[1-9]\d{0,17}$/.test(v) ? Number(v) : null);
    const activityChosen = { project: id(sp?.ap), type: sp?.at === "lead" || sp?.at === "appointment" ? sp.at : null };
    const custom = isIsoDate(sp?.af) && isIsoDate(sp?.ato);
    const to = custom && sp.ato <= businessToday ? sp.ato : businessToday;
    const from = custom ? (sp.af > to ? to : daysBetween(sp.af, to) > 366 ? addDays(to, -366) : sp.af) : addDays(businessToday, -6);
    const cm = typeof sp?.cm === "string" && isIsoDate(`${sp.cm}-01`) ? `${sp.cm}-01` : monthStart(businessToday);
    const grid = monthGrid(cm);

    nodes = {
      tiles: (
        <Streamed name="tiles" fallback={<TilesSkeleton />}
          load={() => Promise.all([getClientDashboard({ from: clientPeriodFrom(cp, businessToday) }), getClientPipeline({ months: up })])}
          render={([dash, pipeline]) => tilesRow([
            // Sean, Oct 2026: what was developed and set over the period chosen, how the appointments
            // turned out, and the viable leads coming up for renewal.
            leadsTile(dash, periodSwitch("cp", cp, CLIENT_PERIODS)),
            appointmentsTile(dash, periodSwitch("cp", cp, CLIENT_PERIODS)),
            resultsTile(dash.results),
            pipelineTile(pipeline, periodSwitch("up", String(up), PIPELINE_PERIODS)),
          ])} />
      ),
      // A client's row two: the Sale Pipeline (all their projects, or the one chosen, ?sp=), and their calendar with
      // the month beside the day (Sean, Oct 2026; the month chosen, ?cm=).
      pipeline: (
        <Streamed name="pipeline" fallback={skeleton("pipeline")}
          load={() => getClientSales({ projectId: /^[1-9]\d{0,17}$/.test(sp?.sp ?? "") ? sp.sp : null, ...salesRangeOf(sp) })}
          render={(sales) => <SalePipeline sales={sales} thisMonth={Number(businessToday.slice(5, 7))} params={sp} />} />
      ),
      schedule: (
        <Streamed name="schedule" fallback={skeleton("schedule")}
          load={() => getMySchedule({ userId: me.id, from: grid[0], to: grid[41], today: businessToday, timeZone: tz, client: true })}
          render={(schedule) => (
            <MySchedule items={schedule.items} awaiting={schedule.awaiting} month={cm}
              today={businessToday} params={otherParams(sp, "cm")} allHref="/appointments" />
          )} />
      ),
      // What was developed for them lately. Its project filter by campaign: a DB dev project and the appointment
      // project it promotes to, together.
      activity: (
        <Streamed name="activity" fallback={skeleton("activity")}
          load={() => Promise.all([getClientActivity({ from, to, projectId: activityChosen.project, kind: activityChosen.type }), getClientCampaigns()])}
          render={([rows, campaigns]) => (
            <ClientActivity rows={rows} range={{ from, to, custom }} projects={campaigns}
              chosen={activityChosen} params={otherParams(sp)} timeZone={tz} />
          )} />
      ),
    };
  } else {
    // Anyone else (an agent): the team's eight weeks and their own workload.
    const stats = lazy(getDashboardStats);
    nodes = {
      tiles: (
        <Streamed name="tiles" fallback={<TilesSkeleton />} load={() => Promise.all([stats(), view.myPerformance ? getMyWorkload() : null])}
          render={([s, mine]) => tilesRow(teamWeekTiles(s, mine, view))} />
      ),
      volume: (
        <Streamed name="volume" fallback={skeleton("volume")}
          load={() => Promise.all([stats(), view.trend === "weeks" ? getLeadVolume() : null, view.trend === "months" ? getReports() : null])}
          render={([s, volume, report]) => <VolumeCard view={view} volume={volume} weeks={s.weeks} months={report?.months ?? []} today={businessToday} />} />
      ),
      schedule: (
        <Streamed name="schedule" fallback={skeleton("schedule")} load={() => getAppointments()}
          render={(appointments) => <ScheduleCard today={appointments.today} reps={view.reps} />} />
      ),
      recent: (
        <Streamed name="recent" fallback={skeleton("recent")} load={() => getRecentLeads(6)}
          render={(leads) => <RecentLeadsCard leads={leads} reps={view.reps} />} />
      ),
      reps: (
        <Streamed name="reps" fallback={skeleton("reps")}
          load={() => Promise.all([view.reps ? stats() : null, view.campaigns ? getProjects() : null, view.statusMix ? getReports() : null])}
          render={([s, projects, report]) => <SideCards view={view} role={role} reps={s?.reps ?? []} projects={projects} report={report} />} />
      ),
    };
  }

  // The business's clock, not the server's (which runs on UTC).
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const today = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: tz });

  // Their Signature Select's end (Sean, Nov 2026), not the client's old End date.
  const selectEnds = me?.signatureSelect?.endsOn ?? null;
  const notice = client ? subscriptionNotice(selectEnds, businessToday) : null;

  return (
    <>
      <Topbar
        title="Command Center"
        name="Dashboard"
        tag={view.audience === "client"
          ? [me?.company?.name, "Lighthouse Portal"].filter(Boolean).join(" · ")
          : "Signature Marketing · Lighthouse Platform"}
        sub={`${today} · ${greeting}${me?.first_name ? `, ${me.first_name}` : ""}`}
      />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        {subject && !subject.own ? (
          // An administrator looking at a manager's dashboard, exactly as that manager sees it.
          <div data-viewing-as={subject.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/8 px-4 py-2.5 text-sm">
            <span className="flex items-center gap-2">
              <Eye className="size-4 text-primary" />
              <span>Viewing <strong>{[subject.first_name, subject.last_name].filter(Boolean).join(" ")}</strong>&apos;s dashboard, as they see it</span>
            </span>
            <span className="flex flex-wrap items-center gap-3">
              <Streamed name="managers" fallback={null} load={teamOf} render={(team) => (
                <ParamSelect name="view" label="Manager" placeholder="My dashboard" value={String(subject.id)}
                  options={team.map((r) => ({ value: r.userId, label: r.name }))} />
              )} />
              <Link href="/" className="text-xs font-semibold uppercase tracking-[0.1em] text-primary hover:underline">Back to my dashboard</Link>
            </span>
          </div>
        ) : null}

        {/* A client's subscription near its end, or past it (as the old client bulletin warned, within 30 days). */}
        {client && notice ? (
          <div data-subscription-notice={notice.ended ? "ended" : notice.daysLeft}
            className={`flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2.5 text-sm ${notice.ended ? "border-rose-400/45 bg-rose-400/8" : "border-amber-400/45 bg-amber-400/8"}`}>
            <CalendarX2 className={`size-4 ${notice.ended ? "text-rose-400" : "text-amber-400"}`} />
            <span>Your Signature Select subscription <strong>{notice.text}</strong>{selectEnds ? ` (${mediumDate(selectEnds)})` : ""}. Contact your Sales Rep to renew.</span>
          </div>
        ) : null}

        <DashboardSections kind={kind} sections={sections} nodes={nodes} editable={!subject || subject.own} />
      </div>
    </>
  );
}

/** A manager's own tiles: everything here is theirs. */
function managerTiles(manager, { tz, periods, sp }) {
  const t = manager.today ?? { leads: 0, appts: 0, workedMinutes: 0, calls: 0, leadsGoal: null, apptsGoal: null, startedAt: null };
  const started = t.startedAt
    ? new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(t.startedAt))
    : null;
  const p = manager.projects;
  return [
    // The switch beside the note shows the period, so the note stays short and the switch stays put.
    { label: "Appointments", value: String(manager.appts.total), note: "Developed",
      icon: CalendarCheck, accent: "var(--neon-emerald)", series: manager.appts.series, seriesLabels: manager.appts.labels, seriesTitles: manager.appts.titles,
      action: <PeriodSwitch param="ap" current={periods.ap} params={otherParams(sp, "ap")} /> },
    { label: "Leads", value: String(manager.leads.total), note: "Developed",
      icon: Target, accent: "var(--neon-cyan)", series: manager.leads.series, seriesLabels: manager.leads.labels, seriesTitles: manager.leads.titles,
      action: <PeriodSwitch param="ld" current={periods.ld} params={otherParams(sp, "ld")} /> },
    { label: "Active Projects", value: String(p.total),
      note: `${p.lead} Lead · ${p.appt} Appointment`,
      icon: FolderOpen, accent: "var(--neon-violet)",
      children: (
        <div className="mt-2 text-xs" data-project-change>
          <span className={p.net > 0 ? "text-emerald-400" : p.net < 0 ? "text-destructive" : "text-muted-foreground"}>
            {p.net > 0 ? "+" : ""}{p.net} project{Math.abs(p.net) === 1 ? "" : "s"}
            {p.pct != null && p.net ? ` (${p.pct > 0 ? "+" : ""}${p.pct}%)` : ""}
          </span>
          <span className="text-muted-foreground"> in the last 30 days</span>
        </div>
      ) },
    // Daily Production has the second row to itself.
    // Names Processed (Sean, Nov 2026): the names worked through on a list today (a call result saved for
    // each), not the calls dialed; those are on Call Activity, below.
    { label: "Names Processed", value: String(t.calls),
      note: started ? `Started ${started} · ${hoursLabel(t.workedMinutes)} worked` : "Not started yet today",
      icon: PhoneCall, accent: "var(--neon-amber)", series: manager.calls.series, seriesLabels: manager.calls.labels, seriesTitles: manager.calls.titles },
  ];
}

/** An administrator's tiles: what the managers developed, over the period chosen on each (not the names imported). */
function companyTiles(team, s, sp) {
  return [
    { label: "Leads", value: team.leads.total.toLocaleString(), note: team.rep ? "On their clients" : "By managers",
      icon: Target, accent: "var(--neon-cyan)", series: team.leads.series, seriesLabels: team.leads.labels, seriesTitles: team.leads.titles,
      action: <PeriodSwitch param="tl" current={team.periods.tl} params={otherParams(sp, "tl")} options={VIEW_PERIODS} /> },
    { label: "Appointments", value: team.appts.total.toLocaleString(), note: team.rep ? "On their clients" : "By managers",
      icon: CalendarCheck, accent: "var(--neon-emerald)", series: team.appts.series, seriesLabels: team.appts.labels, seriesTitles: team.appts.titles,
      action: <PeriodSwitch param="ta" current={team.periods.ta} params={otherParams(sp, "ta")} options={VIEW_PERIODS} /> },
    activeClientsTile(team.clients, s, Boolean(team.rep)),
    conversionTile(team, sp),
  ];
}

/** The team's eight weeks (oldest first, "W1" … "Now", along the tiles' foot; client, Nov 2026), and an agent's own workload. */
function teamWeekTiles(s, mine, view) {
  const weekLabels = (s?.weeks ?? []).map((w) => w.label);
  return [
    { label: "Total Leads", value: s.totalLeads.toLocaleString(),
      note: s.leadDelta === null ? `${s.leadsNew.toLocaleString()} new this month` : `${s.leadDelta >= 0 ? "+" : ""}${s.leadDelta}% new vs last month`,
      icon: Target, accent: "var(--neon-cyan)", series: s.series.leads, seriesLabels: weekLabels },
    { label: "Appointments / Week", value: String(s.apptsThisWeek),
      note: `${s.apptDelta >= 0 ? "+" : ""}${s.apptDelta} vs last week`,
      icon: CalendarCheck, accent: "var(--neon-emerald)", series: s.series.appts, seriesLabels: weekLabels },
    // An agent sees their own workload where a manager sees the client count.
    view.myPerformance
      ? { label: "My Appointments", value: String(mine?.appts ?? 0),
          note: `${mine?.leads ?? 0} leads assigned to me`,
          icon: UserCheck, accent: "var(--neon-violet)", series: s.series.appts, seriesLabels: weekLabels }
      : activeClientsTile(null, s, false),
    { label: "Conversion Rate", value: `${s.conversion}%`,
      note: `${s.apptToday} booked today`,
      icon: Percent, accent: "var(--neon-amber)", series: s.series.conversion, seriesLabels: weekLabels },
  ];
}

function ScheduleCard({ today, reps }) {
  return (
    <Card>
      <SectionHeader label="Today's Schedule" icon={CalendarClock} href="/appointments" action="All" />
      <div className="space-y-1 p-4">
        {today.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground">Nothing scheduled today.</p>
        )}
        {today.map((a) => (
          // Opens the appointment on the calendar, highlighted.
          <Link key={a.id} href={`/calendar?view=day&d=${a.date}&a=${a.id}`} data-list-row data-schedule-link={a.id}
            className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted/60">
            <span className={`h-9 w-[3px] rounded-full ${a.bar}`} />
            <div className="w-14 shrink-0 text-sm font-bold tabular-nums">
              {a.time}
              <span className="block text-[0.58rem] font-semibold tracking-[0.1em] text-muted-foreground">{a.ampm}</span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{a.co}</div>
              <div className="truncate text-xs text-muted-foreground">
                {a.detail.split(" · ").slice(0, 2).join(" · ")}
              </div>
            </div>
            {/* Rep initials are internal staffing detail. */}
            {reps ? (
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md text-[0.6rem] font-bold text-white"
                style={{ background: a.repC }} title={a.rep}>
                {a.repI}
              </span>
            ) : null}
          </Link>
        ))}
      </div>
    </Card>
  );
}

function RecentLeadsCard({ leads, reps }) {
  return (
    <Card>
      <SectionHeader label="Recent Leads" icon={ListChecks} href="/leads" action="Open leads" />
      <FilterTable
        columns={["Company", "Contact", "Call result", "X-Date", ...(reps ? ["Assigned"] : [])]}
        filters={[{ key: "result", label: "Call result" }]}
        placeholder="Search recent leads…"
        empty="No leads yet."
        rows={leads.map((l) => {
          const result = l.result?.name ?? "Not called yet";
          return {
            id: l.id,
            search: `${l.co} ${l.city} ${l.contact} ${result} ${l.rep}`,
            facets: { result },
            node: (
              <TableRow>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <span className="flex size-8 items-center justify-center rounded-md text-xs font-bold text-white"
                      style={{ background: l.color }}>
                      {l.initials}
                    </span>
                    <div>
                      <Link href={`/leads/${l.id}`} className="font-medium transition-colors hover:text-primary">
                        {l.co}
                      </Link>
                      <div className="text-xs text-muted-foreground">{l.city}</div>
                    </div>
                  </div>
                </TableCell>
                <TableCell>{l.contact}</TableCell>
                <TableCell><ResultBadge result={l.result} /></TableCell>
                <TableCell className="tabular-nums text-muted-foreground">{l.xdate}</TableCell>
                {reps ? (
                  <TableCell className={l.rep === "Unassigned" ? "text-muted-foreground" : ""}>{l.rep}</TableCell>
                ) : null}
              </TableRow>
            ),
          };
        })}
      />
    </Card>
  );
}

/** Appointments per rep, busiest first: all of them, or (`today`) those set today. */
function RepsCard({ reps, today = false }) {
  return (
    <Card data-reps-card={today ? "today" : "all"}>
      <SectionHeader label={today ? "Appointments by Rep · Today" : "Appointments by Rep"} icon={Radio} />
      <div className="space-y-3 p-4">
        {reps.length === 0 && (
          <p className="text-sm text-muted-foreground">{today ? "No appointments set today yet." : "No appointments recorded yet."}</p>
        )}
        {reps.map((r, i) => (
          <MetricBar key={r.name} label={r.name} value={r.appts}
            max={reps[0]?.appts || 1} color={BAR_COLORS[i % BAR_COLORS.length]} />
        ))}
      </div>
    </Card>
  );
}

function SideCards({ view, role, reps, projects, report }) {
  // Campaign progress: cumulative leads delivered per campaign, biggest first.
  const campaigns = (projects ?? []).slice().sort((a, b) => b.leads - a.leads).slice(0, 6);
  const maxCampaign = Math.max(1, ...campaigns.map((p) => p.leads));
  return (
    <>
      {view.reps ? <RepsCard reps={reps} /> : null}

      {view.campaigns ? (
        <Card>
          <SectionHeader label="Delivery by Campaign" icon={FolderKanban} href={role === "admin" ? "/projects" : undefined} action={role === "admin" ? "All" : undefined} />
          <div className="space-y-3 p-4">
            {campaigns.length === 0 && (
              <p className="text-sm text-muted-foreground">No campaigns yet.</p>
            )}
            {campaigns.map((p, i) => (
              <MetricBar key={p.id} label={p.name} value={p.leads}
                max={maxCampaign} color={BAR_COLORS[i % BAR_COLORS.length]} />
            ))}
          </div>
        </Card>
      ) : null}

      {view.statusMix ? (
        <Card>
          <SectionHeader label="Leads by Call Result" icon={PieChart} href="/reports" action="Reports" />
          <div className="space-y-2.5 p-4">
            {Object.entries(report?.byStatus ?? {}).sort((x, y) => y[1] - x[1]).map(([name, count], i) => (
              <MetricBar key={name} label={name} value={count} max={report?.leads || 1}
                color={BAR_COLORS[i % BAR_COLORS.length]} />
            ))}
            {Object.keys(report?.byStatus ?? {}).length === 0 && (
              <p className="text-sm text-muted-foreground">No leads yet.</p>
            )}
          </div>
        </Card>
      ) : null}
    </>
  );
}

function VolumeCard({ view, volume, weeks, months, today }) {
  const maxMonth = Math.max(1, ...months.map((m) => Math.max(m.leads, m.appts)));
  return (
    <Card className={view.trend === "weeks" ? undefined : "flex flex-col"}>
      {view.trend === "weeks" ? (
        <LeadVolumeChart days={volume} fallback={weeks} today={today} />
      ) : (
        <>
          {/* Monthly totals: quiet weeks in a campaign do not read as a dip. */}
          <SectionHeader label="Delivered — Last 6 Months" icon={Activity} />
          <div className="flex flex-1 flex-col p-5">
            <div className="mb-4 flex items-center gap-4 text-[0.66rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: "var(--neon-cyan)" }} /> Leads
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: "var(--neon-emerald)" }} /> Appointments
              </span>
            </div>
            {/* Hovering a month shows what was delivered, above its taller bar. */}
            <TipLayer tips={monthBarTips(months, { leads: "Leads delivered", appts: "Appointments" })} className="flex min-h-52 flex-1 items-stretch gap-3" data-months-chart>
              {months.map((m, i) => (
                <div key={m.key} data-tip={m.key} role="img" aria-label={`${m.label}: ${m.leads} leads, ${m.appts} appointments`}
                  className="flex min-h-0 flex-1 flex-col items-center gap-2">
                  <div className="flex min-h-0 w-full flex-1 items-end justify-center gap-1.5">
                    <div data-tip-row="leads" data-tip-anchor={m.leads >= m.appts ? "" : undefined}
                      className="animate-grow-height w-1/3 rounded-t transition-[height] duration-500"
                      style={{ height: `${(m.leads / maxMonth) * 100}%`, background: "var(--neon-cyan)", boxShadow: "0 0 12px -3px var(--neon-cyan)", animationDelay: `${i * 70}ms` }} />
                    <div data-tip-row="appts" data-tip-anchor={m.leads < m.appts ? "" : undefined}
                      className="animate-grow-height w-1/3 rounded-t transition-[height] duration-500"
                      style={{ height: `${(m.appts / maxMonth) * 100}%`, background: "var(--neon-emerald)", boxShadow: "0 0 12px -3px var(--neon-emerald)", animationDelay: `${i * 70 + 35}ms` }} />
                  </div>
                  <span className="text-[0.66rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">{m.label}</span>
                </div>
              ))}
              {months.length === 0 && (
                <p className="m-auto text-sm text-muted-foreground">Nothing delivered yet.</p>
              )}
            </TipLayer>
          </div>
        </>
      )}
    </Card>
  );
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The administrator's Conversion Rate (Sean, Nov 2026): by renewal month, this year against last. Of the leads in
 * the pipeline for a renewal month (on appointment projects, renewing that month), the share with an appointment
 * set in its calling window (the four months before, and the month itself); a Sales Rep's clients' when one is chosen.
 */
function conversionTile(team, sp) {
  const c = team.conversion;
  const params = otherParams(sp, "rm");
  const yearParams = otherParams(sp, "ry");
  const pct = (r) => (r == null ? "—" : `${r}%`);
  return {
    label: "Conversion Rate",
    value: pct(c.now.rate),
    // Short, to share its line with the month and year: of the leads renewing then, those set; last year's rate.
    note: `${c.now.appts.toLocaleString()} of ${c.now.leads.toLocaleString()} · ${c.year - 1}: ${pct(c.before.rate)}`,
    icon: Percent, accent: "var(--neon-amber)",
    series: c.series, seriesLabels: MONTH_SHORT,
    // No caption under the bars (the tile would stand taller than the rest): each bar says which it is when pointed at.
    seriesTitles: MONTH_SHORT.map((m, i) => `${m} ${c.year} renewals: ${c.series[i]}%`),
    action: (
      <span className="inline-flex items-center gap-1" data-conversion-pick>
        <TileMenu param="rm" current={c.month} label="Renewal month" tile="Conversion Rate" params={params} options={MONTH_SHORT.map((m, i) => [i + 1, m])} />
        <TileMenu param="ry" current={c.year} label="Year" tile="Conversion Rate" params={yearParams}
          options={[team.thisYear + 1, team.thisYear, team.thisYear - 1, team.thisYear - 2].map((y) => [y, String(y)])} />
      </span>
    ),
  };
}

/**
 * Active Clients (Sean, Dec 2026: "What clients are they?… if I hover over one, it says the name of the client"): how many,
 * and a bar a client, the most names first, each named on hover (a tile is too narrow to name each under it). Before its migration, or for a
 * dashboard without the team's figures: a bar a project, as it was.
 */
function activeClientsTile(clients, s, theirs) {
  const base = { label: "Active Clients", icon: Users, accent: "var(--neon-violet)" };
  if (!clients?.byClient) {
    return { ...base, value: String(clients ? clients.active : s.activeClients), note: clients ? "Their clients · leads per campaign" : "Leads per campaign",
      series: clients ? clients.projectLeads : s.series.clients, seriesCaption: "Each bar: a campaign's leads" };
  }
  const withNames = clients.byClient.filter((c) => c.names > 0);
  const top = withNames.slice(0, 8);
  return {
    ...base, value: String(clients.active),
    note: `${theirs ? "Their clients · " : ""}${withNames.reduce((n, c) => n + c.names, 0).toLocaleString()} names on their campaigns`,
    series: top.map((c) => c.names),
    seriesTitles: top.map((c) => c.name), seriesNames: top.map(() => "Names"),
    seriesCaption: withNames.length > top.length ? `Names loaded, by client · top ${top.length}` : "Names loaded, by client",
  };
}

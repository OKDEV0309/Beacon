import Topbar from "@/components/layout/topbar";
import CalendarView from "@/features/appointments/components/calendar-view";
import { clientProjectIds, getCalendarMonth, getCalendarRange } from "@/features/appointments/queries";
import { ownsClients } from "@/features/clients/queries";
import { getRepFilterOptions } from "@/features/users/queries";
import { addDays, addMonths, isIsoDate, makeIso, monthEnd, monthGrid, monthStart, weekdayOf } from "@/lib/dates";
import { CALENDAR_VIEWS, calendarFrame } from "@/lib/calendar-frame";
import { getBusinessTimeZone, getBusinessToday } from "@/lib/server/business-day";
import Link from "@/components/shared/intent-link";
import { getCalendarScope } from "@/features/stats/queries";
import ParamSelect from "@/components/shared/param-select";
import BlockedTime from "@/features/calendar/components/blocked-time";
import { dayMarks } from "@/lib/project-calendar";
import CalendarSync from "@/features/calendar/components/calendar-sync";
import { getBlocksAcross, getCalendarProjects, getMyBusy, getMyCalendarFeed, getMyCalendarSync, getNotesAcross, getProjectCalendar } from "@/features/calendar/queries";
import MyCalendarSync from "@/features/calendar/components/my-calendar-sync";
import { requestOrigin } from "@/lib/server/action-helpers";
import { AddNoteButton } from "@/features/calendar/components/project-calendar";
import { getCurrentUser } from "@/lib/server/session";
import { getMyReminders } from "@/features/dashboard/queries";

export const dynamic = "force-dynamic";

export default async function CalendarPage({ searchParams }) {
  const sp = await searchParams;
  // The business's today, not the server's: the server runs on UTC, where a
  // US evening is already tomorrow. Every date below is a "YYYY-MM-DD" string.
  const [today, timeZone] = await Promise.all([getBusinessToday(), getBusinessTimeZone()]);

  const view = CALENDAR_VIEWS.includes(sp?.view) ? sp.view : "month";
  // ?d=YYYY-MM-DD anchors every view; ?m=YYYY-MM still works for month links.
  let anchor = isIsoDate(sp?.d) ? sp.d : null;
  if (!anchor && /^\d{4}-\d{2}$/.test(sp?.m ?? "")) {
    const [y, m] = sp.m.split("-").map(Number);
    anchor = makeIso(y, m, 1);
  }
  anchor ||= today;
  // ?a=<appointment id>[,<id>…]: a notification's "Open calendar" — those are highlighted (the first scrolled to).
  const focusIds = String(sp?.a ?? "").split(",").filter((v) => /^\d{1,18}$/.test(v)).map(Number).slice(0, 25);

  // ?client=<id> or ?project=<id>: that client's projects, or that project's calendar alone.
  const id = (v) => (/^[1-9]\d{0,17}$/.test(v ?? "") ? Number(v) : null);
  // Two rounds of queries, not one after another: which calendars (the scope asked for, the ones
  // they can open, who is asking), then everything shown on them at once.
  const [scope, allCalendars, me] = await Promise.all([
    id(sp?.project) || id(sp?.client) ? getCalendarScope({ projectId: id(sp?.project), clientId: id(sp?.project) ? null : id(sp?.client) }) : null,
    getCalendarProjects(),
    getCurrentUser(),
  ]);
  // A Sales Rep's clients (Sean, Nov 2026: "add a sales rep filter… default it to the admin/sales rep signed in";
  // 20+ appointments a day across every client): ?rep=<user id>, ?rep=all for everyone's. Staff only; one starts on
  // their own clients when they have any, as the Projects list does. A project or client chosen is shown whoever's.
  const staff = me && me.role !== "client";
  const [owns, reps] = staff ? await Promise.all([ownsClients(me.id), getRepFilterOptions()]) : [false, []];
  const repId = !staff || scope ? null : sp?.rep === "all" ? null : id(sp?.rep) ?? (owns && sp?.rep === undefined ? me.id : null);
  const repProjects = repId ? await clientProjectIds({ repId }) : null;
  // The rep picked is kept on every link (the one signed in, by default, needs none; All says so).
  const repQ = !staff || scope ? "" : sp?.rep === "all" ? "rep=all&" : id(sp?.rep) ? `rep=${id(sp.rep)}&` : "";
  const only = scope ? (id(sp?.project) ? `project=${id(sp.project)}&` : `client=${id(sp.client)}&`) : repQ;
  const projectIds = scope?.ids ?? (repProjects ? (repProjects.length ? repProjects : [0]) : null);
  // An account manager's or agent's own (Sean, Dec 2026: "only the appointments and reminders and stuff that apply to
  // him… 20 per day… that don't apply to him"): the ones they follow up, until they pick a project's calendar.
  const mineOnly = staff && me.role !== "admin" && !scope;
  // The project calendars to pick from: the rep's, when one is chosen.
  const calendars = repProjects ? allCalendars.filter((c) => repProjects.includes(Number(c.value))) : allCalendars;

  const href = (v, date) => `/calendar?${only}view=${v}&d=${date}`;

  // One project's calendar, with its blocked time, to look at and to block time out on: the one
  // chosen, or the only one there is (a client with a single project).
  const openId = id(sp?.project) ? projectIds?.[0] : calendars.length === 1 ? calendars[0].value : null;
  // Its blocked time: what is still to come (for the toolbar) and the month on show (shaded below).
  const shown = { from: anchor < today ? monthStart(anchor) : today, to: monthEnd(addMonths(monthStart(anchor > today ? anchor : today), 3)) };
  // Several calendars together (a client's projects; for a client, every one of their own): the
  // time blocked out on any of them shows too, each block with its project.
  const togetherIds = openId ? null : scope ? projectIds : me?.role === "client" ? calendars.map((c) => c.value) : null;
  // The days on show: a month, or a week or a day (weeks start on Sunday, matching the month grid's columns).
  const year = Number(anchor.slice(0, 4));
  const month = Number(anchor.slice(5, 7)) - 1;
  const rangeStart = view === "day" ? anchor : addDays(anchor, -weekdayOf(anchor));
  const rangeEnd = addDays(rangeStart, (view === "day" ? 1 : 7) - 1);
  // Their own call-back reminders on the days on show (Sean, Dec 2026), as on their dashboard's calendar.
  const remindersOn = view === "month" ? { from: monthGrid(anchor)[0], to: monthEnd(anchor) } : { from: rangeStart, to: rangeEnd };
  // Their own main calendar (no project's open, nor several together): synced with their own Outlook, each way as
  // they choose (Sean, Dec 2026), with their busy times on it.
  const mainCalendar = staff && !openId && !togetherIds?.length;
  const [projectCalendar, myFeed, together, shownData, notesTogether, reminders, mySync, myBusy] = await Promise.all([
    openId ? getProjectCalendar({ projectId: openId, from: monthGrid(shown.from)[0], to: shown.to }) : null,
    openId ? getMyCalendarFeed(openId) : null,
    togetherIds?.length ? getBlocksAcross({ projectIds: togetherIds, from: monthGrid(shown.from)[0], to: shown.to }) : null,
    view === "month" ? getCalendarMonth(year, month, projectIds, { followedBy: mineOnly ? me.id : null }) : getCalendarRange(rangeStart, rangeEnd, projectIds, { followedBy: mineOnly ? me.id : null }),
    // Notes on the times of several calendars shown together, as their blocked time.
    togetherIds?.length ? getNotesAcross({ projectIds: togetherIds, from: monthGrid(shown.from)[0], to: shown.to }) : null,
    staff ? getMyReminders({ userId: me.id, ...remindersOn, timeZone }) : [],
    mainCalendar ? requestOrigin().then(getMyCalendarSync) : null,
    mainCalendar ? getMyBusy({ userId: me.id, from: monthGrid(shown.from)[0], to: shown.to }) : null,
  ]);
  const notes = projectCalendar?.notes ?? notesTogether;
  const blocks = projectCalendar?.blocks ?? together ?? (myBusy?.length ? myBusy : null);
  const upcoming = (blocks ?? []).filter((b) => b.endsOn >= today).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const blockedDays = blocks
    ? Object.fromEntries(Object.entries(dayMarks({ blocks }, monthGrid(shown.from)[0], shown.to)).map(([d, m]) => [d, m.blocked]))
    : null;

  const data = shownData;
  const frame = calendarFrame({ view, anchor, today, href });
  const { title } = frame;

  return (
    <>
      <Topbar title="Calendar" sub={`${title} · ${data.count} appointment${data.count === 1 ? "" : "s"}`} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        {/* One line: whose calendar this is, its blocked time still to come, and blocking out more. */}
        {calendars.length || scope || staff ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-[var(--panel-border)] surface-chip px-4 py-2.5" data-calendar-picker>
            {staff && !scope ? (
              // The one signed in starts on their own clients; All is "all", so it isn't taken for that default.
              <ParamSelect name="rep" label="Sales Rep" placeholder={owns ? null : "Every Sales Rep"}
                value={sp?.rep === "all" ? "all" : repId ? String(repId) : ""}
                options={[...(owns ? [{ value: "all", label: "All Sales Reps" }] : []), ...reps.map((r) => ({ value: String(r.id), label: r.name }))]}
                clears={["a"]} />
            ) : null}
            {calendars.length ? (
              <ParamSelect name="project" label="Project calendar" placeholder={mineOnly ? "My appointments" : "Every calendar"} value={id(sp?.project) ? String(openId ?? "") : ""} options={calendars} clears={["client", "a"]} />
            ) : null}
            {scope && !id(sp?.project) ? (
              <span className="flex items-center gap-3 text-sm" data-calendar-scope>
                <span>Showing <strong>{scope.label}</strong></span>
                <Link href={`/calendar?view=${view}&d=${anchor}`} className="text-xs font-semibold uppercase tracking-[0.1em] text-primary hover:underline">Show every calendar</Link>
              </span>
            ) : null}
            {scope?.shared ? <span className="text-xs text-muted-foreground" data-calendar-scope>Shared with {scope.shared}</span> : null}
            {projectCalendar ? (
              <BlockedTime projectId={projectCalendar.projectId} blocks={upcoming} today={today}>
                <AddNoteButton projectId={projectCalendar.projectId} day={anchor < today ? today : anchor} />
                <CalendarSync projectId={projectCalendar.projectId} feed={myFeed} />
              </BlockedTime>
            ) : together ? (
              <BlockedTime blocks={upcoming} today={today} />
            ) : mineOnly ? (
              <span className="text-xs text-muted-foreground" data-calendar-mine>The appointments you set, and any handed to you. Choose a project to see all of its.</span>
            ) : calendars.length ? (
              <span className="text-xs text-muted-foreground">Choose a project to see and block out time on its calendar.</span>
            ) : null}
            {mySync ? <span className="ml-auto"><MyCalendarSync sync={mySync} /></span> : null}
          </div>
        ) : null}
        <CalendarView
          {...frame}
          view={view}
          count={data.count}
          rows={data.rows}
          byDate={data.byDate ?? null}
          byDay={data.byDay ?? null}
          today={today}
          timeZone={timeZone}
          dayHrefBase={`/calendar?${only}view=day&d=`}
          monthHrefBase={`/calendar?${only}view=month&d=`}
          focusIds={focusIds}
          blockedDays={blockedDays}
          blocks={blocks}
          notes={notes}
          reminders={reminders}
          // A project's calendar open: drag across its hours to add a note.
          noteProjectId={projectCalendar?.projectId ?? null}
        />
      </div>
    </>
  );
}

import Link from "@/components/shared/intent-link";
import { FolderKanban, PhoneCall, CalendarCheck, ListChecks, ArrowRight } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import StatTile from "@/components/shared/stat-tile";
import SectionHeader from "@/components/shared/section-header";
import ToneBadge from "@/components/shared/tone-badge";
import FilterTable from "@/components/shared/filter-table";
import { Card } from "@/components/ui/card";
import { TableCell, TableRow } from "@/components/ui/table";
import { getWorkProjects, getFollowUps, getMyAssignedProjectIds } from "@/features/work/queries";
import { getCurrentUser } from "@/lib/server/session";
import ProjectInfoGlance from "@/features/project-info/components/project-info-glance";
import ConfirmRange from "@/features/work/components/confirm-range";
import { getBusinessTimeZone } from "@/lib/server/business-day";
import { addDays, formatRange, todayIn } from "@/lib/dates";

export const dynamic = "force-dynamic";

const typeTone = { DBDV: "cyan", APPT: "violet" };
const ISO = /^\d{4}-\d{2}-\d{2}$/;
// The appointments to confirm listed to begin with: today and the next three days (Sean, Dec 2026), so a Friday still
// reaches Monday's.
const SOON_DAYS = 3;

/**
 * My Projects: where an account manager starts the day. Their projects, with
 * how many names they have left and when they last worked each one, filtered
 * by state, time zone, type or last worked; then into a call list. An
 * administrator's too are the projects they are assigned to (Sean, Nov 2026:
 * every project showed, the new ones with no list or manager among them);
 * every project is under Projects.
 */
export default async function WorkPage({ searchParams }) {
  const sp = await searchParams;
  const [me, everyOne, followUps, assigned, tz] = await Promise.all([getCurrentUser(), getWorkProjects(), getFollowUps(), getMyAssignedProjectIds(), getBusinessTimeZone()]);
  const admin = me?.role === "admin";
  // An administrator sees every project in work_projects(): here, only those they are assigned to, as a manager does.
  const projects = admin ? everyOne.filter((p) => assigned.has(p.id)) : everyOne;
  const namesLeft = projects.reduce((s, p) => s + p.namesLeft, 0);
  const workedToday = projects.filter((p) => p.worked === "Today").length;

  // Which appointments to confirm are listed: the next few days to begin with, all of them (?ca=1), or days chosen
  // (?cf=&ct=). The tile still counts every one.
  const today = todayIn(tz);
  const cf = ISO.test(sp?.cf ?? "") ? sp.cf : null;
  const ct = ISO.test(sp?.ct ?? "") ? sp.ct : null;
  const confirmView = sp?.ca === "1" ? "all" : cf ? "range" : "soon";
  const [showFrom, showTo] = confirmView === "range" ? (ct && ct < cf ? [ct, cf] : [cf, ct ?? cf])
    : confirmView === "soon" ? [today, addDays(today, SOON_DAYS)] : [null, null];
  const shown = confirmView === "all" ? followUps : followUps.filter((f) => f.date >= showFrom && f.date <= showTo);

  const tiles = [
    { label: "My Projects", value: String(projects.length), note: "assigned to you",
      icon: FolderKanban, accent: "var(--neon-cyan)", series: projects.map((p) => p.namesLeft) },
    { label: "Names Left", value: namesLeft.toLocaleString(), note: "still to call on your lists",
      icon: ListChecks, accent: "var(--neon-emerald)", series: projects.map((p) => p.namesLeft) },
    { label: "To Confirm", value: String(followUps.length), note: "appointments you set",
      icon: CalendarCheck, accent: "var(--neon-amber)", series: followUps.map((_, i) => i + 1) },
    { label: "Worked Today", value: String(workedToday), note: `of ${projects.length} projects`,
      icon: PhoneCall, accent: "var(--neon-violet)", series: projects.map((p) => (p.worked === "Today" ? 1 : 0)) },
  ];

  // Projects with names to call first; within those, the one worked longest ago.
  const ordered = [...projects].sort((a, b) =>
    Number(b.namesLeft > 0) - Number(a.namesLeft > 0)
    || String(a.lastWorkedAt ?? "").localeCompare(String(b.lastWorkedAt ?? ""))
    || a.name.localeCompare(b.name));

  return (
    <>
      <Topbar title="My Projects" sub="Pick a project to start calling" />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <div className="expand-row grid grid-cols-1 gap-4 sm:grid-cols-2 xl:flex" data-from="xl">
          {tiles.map((t, i) => (
            <StatTile key={t.label} {...t} className="animate-pop-in" style={{ animationDelay: `${i * 60}ms` }} />
          ))}
        </div>

        {followUps.length ? (
          <Card>
            <SectionHeader wrap label="Appointments to Confirm" icon={CalendarCheck}
              action={<ConfirmRange view={confirmView} from={showFrom} to={showTo} />} />
            <p className="px-5 pt-2 text-xs text-muted-foreground" data-confirm-shown>
              Showing {shown.length} of {followUps.length}
              {confirmView === "all" ? " (all of them)" : ` · ${formatRange(showFrom, showTo)}`}
            </p>
            {shown.length ? null : (
              <p className="px-5 py-4 text-sm text-muted-foreground" data-confirm-none>
                None to confirm {confirmView === "soon" ? "in the next 3 days" : "in those days"}. The rest are under All.
              </p>
            )}
            <ul className="divide-y divide-[var(--panel-border)]">
              {shown.map((f) => (
                <li key={f.id} data-list-row>
                  {/* The company and who to call; then the project, its time zone, when it was set and when it is (Sean, Oct 2026). */}
                  <Link href={`/leads/${f.leadId}?project=${f.projectId}`}
                    className="grid grid-cols-1 items-center gap-x-4 gap-y-1 px-5 py-3 transition-colors hover:bg-muted/40 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_6.5rem_6.5rem_minmax(0,1fr)_auto]">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{f.company}</span>
                      <span className="text-xs text-muted-foreground">{f.contact} · <span className="tabular-nums">{f.phone}</span></span>
                    </span>
                    <span className="min-w-0 truncate text-xs" data-follow-up-project title={f.project}>
                      <span className="text-muted-foreground lg:hidden">Project: </span>{f.project}
                    </span>
                    <span className="text-xs text-muted-foreground" data-follow-up-zone>{f.timezone ?? "—"}</span>
                    <span className="text-xs tabular-nums" data-follow-up-set>
                      <span className="block text-[0.66rem] text-muted-foreground">Set</span>{f.setOn ?? "—"}
                    </span>
                    <span className="text-xs tabular-nums" data-follow-up-when>
                      <span className="block text-[0.66rem] text-muted-foreground">Appointment</span>{f.when}
                    </span>
                    <span className="flex items-center gap-3 text-xs lg:justify-end">
                      <ToneBadge tone="amber"><span data-to-confirm>To Confirm</span></ToneBadge>
                      <ArrowRight className="size-3.5 text-muted-foreground" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <Card>
          <SectionHeader label="Projects" icon={FolderKanban} />
          <FilterTable
            columns={["Project", "Client", "Type", "Time zone", "State", "Last worked", "Project Info", { label: "Names left", className: "text-right" }, { label: "", className: "text-right" }]}
            filters={[
              { key: "state", label: "State" },
              { key: "timezone", label: "Time zone" },
              { key: "type", label: "Type" },
              { key: "worked", label: "Last worked" },
              // Whose accounts (Sean, Dec 2026): the client's Sales Rep.
              { key: "rep", label: "Sales rep" },
            ]}
            placeholder="Search projects or clients…"
            empty={admin ? "You aren't assigned to any projects. Every project is under Projects." : "You are not assigned to any projects yet. An administrator assigns them."}
            rows={ordered.map((p) => ({
              id: p.id,
              search: `${p.name} ${p.client}`,
              facets: { state: p.state, timezone: p.timezone, type: p.typeLabel, worked: p.worked, rep: p.salesRep },
              node: (
                <TableRow>
                  <TableCell>
                    <Link href={`/work/${p.id}`} className="font-medium transition-colors hover:text-primary">{p.name}</Link>
                    {p.followUps ? <span className="ml-2 text-[0.66rem] font-semibold text-amber-300">{p.followUps} to confirm</span> : null}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{p.client}</TableCell>
                  <TableCell><ToneBadge tone={typeTone[p.type] ?? "slate"}>{p.type === "DBDV" ? "DBDev" : p.type === "APPT" ? "Appt" : "—"}</ToneBadge></TableCell>
                  <TableCell className="text-muted-foreground">{p.timezone}</TableCell>
                  <TableCell className="text-muted-foreground">{p.state}</TableCell>
                  <TableCell className={p.lastWorkedAt ? "" : "text-muted-foreground"}>{p.lastWorked}</TableCell>
                  {/* A quick look at what the client wants, before filtering the list (Sean, Oct 2026). */}
                  <TableCell><ProjectInfoGlance projectId={p.id} name={p.name} /></TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {p.namesLeft.toLocaleString()}
                  </TableCell>
                  <TableCell className="text-right">
                    <Link
                      href={`/work/${p.id}`}
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-[var(--panel-border)] px-2 py-1 text-[0.62rem] font-bold uppercase tracking-[0.1em] text-primary transition-colors hover:border-primary/40"
                    >
                      Call list <ArrowRight className="size-3" />
                    </Link>
                  </TableCell>
                </TableRow>
              ),
            }))}
          />
        </Card>
      </div>
    </>
  );
}

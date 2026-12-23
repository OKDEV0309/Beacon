import { Goal } from "lucide-react";
import Link from "@/components/shared/intent-link";
import Topbar from "@/components/layout/topbar";
import SectionHeader from "@/components/shared/section-header";
import ToneBadge from "@/components/shared/tone-badge";
import ParamSelect from "@/components/shared/param-select";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { GoalBar } from "@/features/projects/components/project-goals";
import { getProjectMonthCounts, getProjects } from "@/features/projects/queries";
import { getRepFilterOptions } from "@/features/users/queries";
import { getLeadStatsFor } from "@/features/stats/queries";
import { getBusinessToday } from "@/lib/server/business-day";
import { getCurrentUser } from "@/lib/server/session";
import { projectDays, projectGoals } from "@/lib/project-goals";
import { shapeStats } from "@/lib/lead-stats";

export const dynamic = "force-dynamic";

const SHOW = [["open", "Not completed"], ["all", "Every project"], ["behind", "Behind pace"], ["owed", "Still owed"]];
const TYPES = [["DBDV", "DB Dev"], ["APPT", "Appts"]];
// Ordered by what is owed or how complete, leads or appointments, either way (Oct 2026); behind pace first otherwise.
const SORTS = [
  ["leads_owed", "Leads owed: most first", (r) => r.leads?.owed, -1], ["leads_owed_low", "Leads owed: fewest first", (r) => r.leads?.owed, 1],
  ["leads_pct", "Leads % complete: highest first", (r) => r.leads?.pct, -1], ["leads_pct_low", "Leads % complete: lowest first", (r) => r.leads?.pct, 1],
  ["appts_owed", "Appts owed: most first", (r) => r.appts?.owed, -1], ["appts_owed_low", "Appts owed: fewest first", (r) => r.appts?.owed, 1],
  ["appts_pct", "Appts % complete: highest first", (r) => r.appts?.pct, -1], ["appts_pct_low", "Appts % complete: lowest first", (r) => r.appts?.pct, 1],
];
const rank = { behind: 0, "on pace": 1, null: 2, met: 3 };
const statusTone = { behind: "amber", "on pace": "cyan", met: "emerald" };

/**
 * Project Goals (the old backfill report): every project with a lead or
 * appointment goal, how much of it is delivered, what is still owed or was
 * given over, the days to go, and whether it keeps pace. Behind pace first.
 */
export default async function GoalsReport({ searchParams }) {
  const sp = await searchParams;
  const show = SHOW.some(([k]) => k === sp?.show) ? sp.show : "open";
  // Narrowed by the client's Sales Rep and the kind of project (Oct 2026), each with All.
  const type = TYPES.some(([k]) => k === sp?.type) ? sp.type : "";
  const sort = SORTS.find(([k]) => k === sp?.sort) ?? null;
  const [projects, today, reps, me] = await Promise.all([getProjects(), getBusinessToday(), getRepFilterOptions(), getCurrentUser()]);
  // The Sales Rep: as chosen ("all" for everyone's), else the one signed in when they are one (Sean, Dec 2026: "Please
  // set this to default to sales rep instead of all"), as Appointment Updates does.
  const repParam = sp?.rep === "all" ? "all" : reps.some((r) => String(r.id) === sp?.rep) ? sp.rep : null;
  const chosenRep = repParam ?? (projects.some((p) => p.salesRepId === me?.id) ? String(me.id) : "all");
  const rep = chosenRep === "all" ? "" : chosenRep;
  const goaled = projects.filter((p) => !p.raw.deleted_at && (p.raw.lead_goal || p.raw.appt_goal || p.raw.lead_goal_month || p.raw.appt_goal_month)
    && (!type || p.type === type) && (!rep || String(p.salesRepId) === rep));
  // A client and a project to find (Sean, Dec 2026: "List is growing … a lot easier if I can search for the client"):
  // each picked from those the Sales Rep and Type leave, a project from its client's when one is picked.
  const clients = [...new Map(goaled.filter((p) => p.clientId).map((p) => [String(p.clientId), p.client])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }));
  const client = clients.some((c) => c.value === sp?.client) ? sp.client : "";
  const ofClient = client ? goaled.filter((p) => String(p.clientId) === client) : goaled;
  const projectOptions = [...ofClient].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ value: String(p.id), label: p.name }));
  const project = projectOptions.some((o) => o.value === sp?.project) ? sp.project : "";
  const withGoals = project ? ofClient.filter((p) => String(p.id) === project) : ofClient;
  // Counted as on each project's page, every project in one read (Dec 2026: a read for each client, all at once,
  // ran past the time limit and the page never showed).
  const ids = withGoals.map((p) => p.id);
  const [monthCounts, byProject] = await Promise.all([getProjectMonthCounts(ids), getLeadStatsFor(ids)]);

  const rows = withGoals
    .map((p) => {
      const s = byProject[p.id] ?? shapeStats(null);
      const days = projectDays({ start: p.raw.start_date, end: p.raw.end_date, today });
      const { leads, appts } = projectGoals({ raw: p.raw, done: s, month: monthCounts[p.id] ?? { leads: 0, appointments: 0 }, days });
      // The project's standing: behind if either goal is, met when every goal it has is.
      const goals = [leads, appts].filter(Boolean);
      const status = goals.some((g) => g.status === "behind" || g.month?.status === "behind") ? "behind"
        : goals.every((g) => g.status === "met") ? "met"
        : goals.some((g) => g.status === "on pace") ? "on pace" : null;
      return { p, days, leads, appts, status, owed: goals.reduce((n, g) => n + g.owed, 0) };
    })
    .filter((r) => show === "all" ? true
      : show === "behind" ? r.status === "behind"
      : show === "owed" ? r.owed > 0
      : r.p.status !== "Completed")
    .sort((a, b) => {
      // By the figure chosen, those without that goal last; then as before.
      if (sort) {
        const [, , of, dir] = sort;
        const x = of(a);
        const y = of(b);
        if (x == null || y == null) { if (x != null || y != null) return x == null ? 1 : -1; }
        else if (x !== y) return (x - y) * dir;
      }
      return rank[a.status] - rank[b.status] || (a.days.daysLeft ?? 1e9) - (b.days.daysLeft ?? 1e9) || a.p.name.localeCompare(b.p.name);
    });

  const owedLeads = rows.reduce((n, r) => n + (r.leads?.owed ?? 0), 0);
  const owedAppts = rows.reduce((n, r) => n + (r.appts?.owed ?? 0), 0);

  return (
    <>
      <Topbar title="Project Goals" sub={`${rows.length} project${rows.length === 1 ? "" : "s"} · ${owedLeads.toLocaleString()} leads and ${owedAppts.toLocaleString()} appointments still owed`} />
      <div className="flex-1 p-4 sm:p-6">
        <Card>
          <SectionHeader wrap label="Project Goals" icon={Goal}
            action={(
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-goal-filters>
                <ParamSelect name="client" label="Client" value={client} options={clients} clears={["page", "project"]} />
                <ParamSelect name="project" label="Project" value={project} options={projectOptions} />
                <ParamSelect name="rep" label="Sales Rep" value={chosenRep} placeholder={null}
                  options={[{ value: "all", label: "All" }, ...reps.map((r) => ({ value: String(r.id), label: r.id === me?.id ? `${r.name} (me)` : r.name }))]} />
                <ParamSelect name="type" label="Type" value={type} options={TYPES.map(([value, label]) => ({ value, label }))} />
                <ParamSelect name="sort" label="Order" value={sort?.[0] ?? ""} placeholder="Behind pace first" options={SORTS.map(([value, label]) => ({ value, label }))} />
                <ParamSelect name="show" label="Show" value={show} options={SHOW.map(([value, label]) => ({ value, label }))} />
              </div>
            )} />
          {rows.length === 0 ? (
            <p className="p-10 text-center text-sm text-muted-foreground">
              {show === "open" && !rep && !type && !client && !project ? "No project has a goal yet. Edit a project to give it a lead or appointment goal." : "No projects to show."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table data-goals-table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Project</TableHead>
                    <TableHead>Dates</TableHead>
                    <TableHead className="min-w-52">Leads</TableHead>
                    <TableHead className="min-w-52">Appointments</TableHead>
                    <TableHead>Pace</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(({ p, days, leads, appts, status }) => (
                    <TableRow key={p.id} data-goal-row={p.id}>
                      <TableCell>
                        <Link href={`/projects/${p.id}`} className="font-medium hover:text-primary">{p.name}</Link>
                        <div className="text-xs text-muted-foreground">{p.client} · {p.type} · {p.status}</div>
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {p.startDate} – {p.endDate}
                        {days.daysLeft != null ? <div className="font-semibold text-foreground">{days.daysLeft} day{days.daysLeft === 1 ? "" : "s"} to go</div> : null}
                      </TableCell>
                      <TableCell>{leads ? <GoalBar label="Leads" g={leads} compact /> : <span className="text-xs text-muted-foreground">No goal</span>}</TableCell>
                      <TableCell>{appts ? <GoalBar label="Appointments" g={appts} compact /> : <span className="text-xs text-muted-foreground">No goal</span>}</TableCell>
                      <TableCell>{status ? <ToneBadge tone={statusTone[status]}>{status === "met" ? "Met" : status === "behind" ? "Behind" : "On pace"}</ToneBadge> : <span className="text-xs text-muted-foreground">No dates</span>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

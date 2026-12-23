import { FolderKanban, Target, CalendarCheck, DollarSign } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import Link from "@/components/shared/intent-link";
import ToneBadge from "@/components/shared/tone-badge";
import RowActions from "@/components/shared/row-actions";
import ProjectForm from "@/features/projects/components/project-form";
import StatTile from "@/components/shared/stat-tile";
import SectionHeader from "@/components/shared/section-header";
import { Card } from "@/components/ui/card";
import { TableCell, TableRow } from "@/components/ui/table";
import FilterTable from "@/components/shared/filter-table";
import DateRangePicker from "@/components/shared/date-range-picker";
import PeriodSwitch from "@/features/dashboard/components/period-switch";
import { otherParams } from "@/features/dashboard/views";
import { formatRange, isIsoDate, monthStart } from "@/lib/dates";
import { getBusinessTimeZone, getBusinessToday } from "@/lib/server/business-day";
import { getAppointmentsSet, listAllProjects, getFilteredClients, getProjectStats, getOfficeOptions, getSentNames } from "@/features/projects/queries";
import { getClientGroups, ownsClients } from "@/features/clients/queries";
import { getLookups } from "@/lib/server/lookups";
import { readListParams } from "@/lib/paging";
import { deleteProject } from "@/features/projects/actions";
import { getCurrentUser } from "@/lib/server/session";
import { getAssignableStaff, getRepFilterOptions } from "@/features/users/queries";
import ProjectManagerCell from "@/features/projects/components/project-manager-cell";

export const dynamic = "force-dynamic";
// Its actions share a project's names out, which on a big list takes a while (Sean, Nov 2026: 9,540 names).
export const maxDuration = 300;

const typeTone = { DBDV: "cyan", APPT: "violet" };
const statusTone = { Active: "emerald", Paused: "amber", Draft: "slate", Completed: "sky" };

export default async function ProjectsPage({ searchParams }) {
  // 100 to a page to begin with (Sean, Nov 2026): each client has a DB dev and an appointment project, so 10 showed only 5 clients.
  const sp = await searchParams;
  const params = readListParams(sp, ["status", "type", "client", "group", "rep", "state"], { defaultPer: 100 });
  // ?rep=<user id>: the projects of the clients that Sales Rep owns (Sean, Oct 2026); ?rep=all, everyone's.
  const allReps = params.filters.rep === "all";
  if (params.filters.rep && !/^[1-9]\d{0,17}$/.test(params.filters.rep)) delete params.filters.rep;
  // ?group=<insurance company id>: the projects of the clients in that agency group.
  if (params.filters.group && !/^[1-9]\d{0,17}$/.test(params.filters.group)) delete params.filters.group;
  // A client's people see their own projects (Sean, Oct 2026): Row Level Security gives them no others; what is
  // ours to change (new, edit, delete), and the other clients' filters and contract value, is not shown them.
  const me = await getCurrentUser();
  const client = me?.role === "client";
  if (client) {
    delete params.filters.client;
    delete params.filters.group;
    delete params.filters.rep;
  } else if (!allReps && !params.filters.rep && await ownsClients(me?.id)) {
    // A Sales Rep starts on their own clients' projects (Sean, Nov 2026); All is a pick away.
    params.filters.rep = String(me.id);
  }
  // The active projects to begin with (Sean, Nov 2026), not all of them; All is a chip away.
  if (!client && !params.filters.status) params.filters.status = "Active";
  // Administrators and account managers change a project's manager from the list (client, Nov 2026).
  const canManage = ["admin", "manager"].includes(me?.role);
  const [rows, stats, lookups, offices, clientGroups, reps, staff] = await Promise.all([
    // Every project of the clients picked: Status, Type and the search filter it where it is shown (Nov 2026:
    // changing Status reloaded the whole page). The tiles follow the client filters (Oct 2026).
    listAllProjects(params.filters), (client ? Promise.resolve(null) : getFilteredClients(params.filters)).then(getProjectStats), getLookups(), client ? {} : getOfficeOptions(), client ? {} : getClientGroups(), client ? [] : getRepFilterOptions(),
    canManage ? getAssignableStaff() : [],
  ]);
  // Who can manage a project: its account managers and administrators.
  const managerChoices = staff.filter((u) => u.role === "Manager" || u.role === "Administrator")
    .map((u) => ({ id: u.id, name: u.name, role: u.role === "Administrator" ? "admin" : "manager" }));
  // A lead project's names on its appointment project, for its delete box (Sean, Nov 2026).
  const sentNames = client ? {} : await getSentNames(rows);
  const { projects } = stats;
  const statsOf = new Map(projects.map((p) => [p.id, p]));
  const groupOptions = [...new Map(Object.values(clientGroups).map((g) => [g.id, { value: String(g.id), label: g.name }])).values()].sort((a, b) => a.label.localeCompare(b.label));
  const options = { ...lookups, ...offices };
  // The states the projects are in, A to Z, for the State filter (Sean, Nov 2026).
  const stateOptions = [...new Set(rows.map((p) => p.state).filter(Boolean))].sort().map((s) => ({ value: s, label: s }));

  // Tiles describe every project (of the clients picked by Sales Rep, client or Agency Group); the table shows one page of them.
  const repName = params.filters.rep ? reps.find((r) => String(r.id) === params.filters.rep)?.name : null;
  const groupName = params.filters.group ? groupOptions.find((g) => g.value === params.filters.group)?.label : null;
  const whose = [repName ? `${repName}'s clients` : null, params.filters.client, groupName].filter(Boolean).join(" · ");
  const active = projects.filter((p) => p.status === "Active").length;
  // The leads still to work (Sean, Dec 2026: "hopefully it's showing viable leads - total would give us a false look at
  // what we have to work with"): each once, on the appointment project it is on; those resolved left out.
  const viableLeads = stats.total.active;
  // Contract value across active work: the active projects' own (Program Funding's total, else the form's Contract value).
  // In whole dollars (Sean, Dec 2026: "$1,200, but why does the top # only say $1k?").
  const activeProjects = projects.filter((p) => p.status === "Active");
  const contract = activeProjects.reduce((s, p) => s + Number(p.amount ?? 0), 0);

  // What each tile's bars are, named along their foot (client, Nov 2026: "I don't know what the bars represent").
  const short = (name) => (name.length > 8 ? `${name.slice(0, 7)}…` : name);
  const top = (list, key) => list.filter((p) => p[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, 8);
  // The appointment projects alone (Sean, Dec 2026: a client's lead projects all roll up to its one appointment
  // project, so one bar a client), by the viable leads on each.
  const apptProjects = projects.filter((p) => p.type === "APPT");
  const byLeads = top(apptProjects, "toCall");
  const byAmount = top(activeProjects, "amount");
  const statuses = [...projects.reduce((m, p) => m.set(p.status, (m.get(p.status) ?? 0) + 1), new Map())]
    .sort((a, b) => (a[0] === "Active" ? -1 : b[0] === "Active" ? 1 : b[1] - a[1]));
  // Appointments set (Sean, Dec 2026: "what is the time period?… can I filter it by timeline"; the tile counted projects,
  // under the name Appointment Setting): this month to begin with, the year, all, or a range (?af=&at=), by the kind of
  // project each was set on.
  const [today, timeZone] = await Promise.all([getBusinessToday(), getBusinessTimeZone()]);
  const setRange = isIsoDate(sp?.af) && isIsoDate(sp?.at) && sp.af <= sp.at ? { from: sp.af, to: sp.at } : null;
  const setKey = setRange ? "range" : ["year", "all"].includes(sp?.ap) ? sp.ap : "month";
  const setDays = setRange ?? (setKey === "all" ? {} : { from: setKey === "year" ? `${today.slice(0, 4)}-01-01` : monthStart(today), to: today });
  const apptsSet = await getAppointmentsSet(projects, { ...setDays, timeZone });
  const setWhen = setKey === "all" ? "all time" : setRange ? formatRange(setRange.from, setRange.to) : setKey === "year" ? "this year" : "this month";
  const setParams = otherParams(sp, "ap", "af", "at");

  // A client's active campaigns by kind (Sean, Dec 2026: "7 total active projects… but only 1 bar"): its appointment
  // projects and its lead (DB dev) projects, each counted under the total and a bar of its own.
  const activeAppt = activeProjects.filter((p) => p.type === "APPT").length;
  const activeDbdv = activeProjects.filter((p) => p.type === "DBDV").length;

  const tiles = [
    client
      ? { label: "Active Campaigns", value: String(active),
          note: <span data-active-by-type>{activeAppt.toLocaleString()} appt · {activeDbdv.toLocaleString()} DB dev</span>,
          icon: FolderKanban, accent: "var(--neon-cyan)",
          series: [activeAppt, activeDbdv], seriesLabels: ["Appts", "DB Dev"],
          seriesTitles: ["Active appointment projects", "Active database development (lead) projects"],
          seriesCaption: "Active projects by kind" }
      : { label: "Active Campaigns", value: String(active), note: `${projects.length} total${whose ? ` · ${whose}` : ""}`,
          icon: FolderKanban, accent: "var(--neon-cyan)",
          series: statuses.map(([, n]) => n), seriesLabels: statuses.map(([k]) => short(k)), seriesTitles: statuses.map(([k]) => k),
          seriesCaption: "Projects by status" },
    { label: "Leads Across Campaigns", value: viableLeads.toLocaleString(),
      note: `viable, still to work${whose ? ` · ${whose}` : ""}`,
      icon: Target, accent: "var(--neon-emerald)",
      series: byLeads.map((p) => p.toCall), seriesLabels: byLeads.map((p) => short(p.name)), seriesTitles: byLeads.map((p) => p.name),
      seriesNames: byLeads.map(() => "Viable leads"),
      seriesCaption: apptProjects.filter((p) => p.toCall > 0).length > byLeads.length ? `Viable leads by appt project · top ${byLeads.length}` : "Viable leads by appt project" },
    { label: "Appointments Set", value: (apptsSet.appt + apptsSet.dbdev).toLocaleString(), note: <span data-appts-set-when>{setWhen}</span>,
      action: <PeriodSwitch param="ap" current={setKey} params={setParams} options={[["month", "Month"], ["year", "Year"], ["all", "All"]]} base="/projects" />,
      children: (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground" data-appts-set>
          <span>{apptsSet.appt.toLocaleString()} appt · {apptsSet.dbdev.toLocaleString()} DB dev</span>
          <form action="/projects" className="inline-flex">
            {Object.entries(setParams).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <DateRangePicker key={`${setRange?.from}:${setRange?.to}`} fromName="af" toName="at" defaultFrom={setRange?.from} defaultTo={setRange?.to} max="today" maxDays={3660} active={Boolean(setRange)} />
          </form>
        </div>
      ),
      icon: CalendarCheck, accent: "var(--neon-violet)",
      series: [apptsSet.appt, apptsSet.dbdev], seriesLabels: ["Appts", "DB Dev"], seriesTitles: ["Set on appointment projects", "Set on database development projects"],
      seriesCaption: "By the kind of project they were set on" },
    ...(client ? [] : [{ label: "Contract Value", value: contract ? `$${Math.round(contract).toLocaleString("en-US")}` : "—", note: "across active work",
      icon: DollarSign, accent: "var(--neon-amber)",
      series: byAmount.map((p) => p.amount), seriesLabels: byAmount.map((p) => short(p.name)), seriesTitles: byAmount.map((p) => p.name),
      seriesCaption: activeProjects.filter((p) => p.amount > 0).length > byAmount.length ? `By project · top ${byAmount.length}` : "By project" }]),
  ];

  return (
    <>
      <Topbar title="Projects" sub={`${active} active lead-generation and appointment campaigns`} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <div className="expand-row grid grid-cols-1 gap-4 sm:grid-cols-2 xl:flex" data-from="xl">
          {tiles.map((t, i) => (
            <StatTile key={t.label} {...t} className="animate-pop-in" style={{ animationDelay: `${i * 60}ms` }} />
          ))}
        </div>

        <Card>
          <SectionHeader
            label="All Projects"
            icon={FolderKanban}
            // Program Funding filled in as the project is made (Sean, Nov 2026), not only once it is saved.
            action={client ? null : <ProjectForm options={options} canFund={me?.role === "admin"} />}
          />
          <FilterTable
            columns={["Project", "Client", "State", "Type", "Leads", "To call", "Status", ...(client ? [] : ["Manager"]), { label: "Action", className: "text-right" }]}
            filters={[
              { key: "status", label: "Status", kind: "chips", options: options.projectStatuses.map((s) => ({ value: s.name, label: s.name })) },
              { key: "type", label: "Type", kind: "chips", options: options.projectTypes.map((t) => ({ value: t.code, label: t.code })) },
              ...(client ? [] : [{ key: "client", label: "Client", kind: "select", options: options.companies.map((c) => ({ value: c.name, label: c.name })) }]),
              ...(!client && groupOptions.length ? [{ key: "group", label: "Agency group", kind: "select", options: groupOptions }] : []),
              ...(client ? [] : [{ key: "rep", label: "Sales Rep", kind: "select", options: reps.map((r) => ({ value: String(r.id), label: r.name })) }]),
              ...(stateOptions.length ? [{ key: "state", label: "State", kind: "select", options: stateOptions }] : []),
            ]}
            placeholder="Search projects…"
            empty="No projects yet."
            query={params.q}
            // Status (Active to begin with), Type, State and the search filter the list where it is; a Client, Agency group or Sales Rep goes to
            // the address too, as the tiles above follow it.
            selected={params.filters}
            urlFacets={client ? [] : ["client", "group", "rep"]}
            // All picked says so in the URL: without it the list starts on the Sales Rep's own again.
            allValues={client ? {} : { rep: "all" }}
            rows={rows.map((p) => ({
              id: p.id,
              search: [p.name, p.client, p.group, p.manager, p.salesRep].filter((v) => v && v !== "—").join(" "),
              facets: { status: p.status, type: p.type, state: p.state ?? "", client: p.client, group: p.groupId ? String(p.groupId) : "", rep: p.salesRepId ? String(p.salesRepId) : "" },
              node: (
                <TableRow>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <span className="flex size-8 items-center justify-center rounded-md text-xs font-bold text-white" style={{ background: p.color }}>
                        {p.name.slice(0, 2).toUpperCase()}
                      </span>
                      {/* The name opens the project; the menu on the right edits or deletes it. */}
                      <Link href={`/projects/${p.id}`} className="font-medium transition-colors hover:text-primary hover:underline" data-project-link>{p.name}</Link>
                    </div>
                  </TableCell>
                  <TableCell>
                    {p.client}
                    {p.group ? <span className="block text-xs text-muted-foreground" data-project-group>{p.group}</span> : null}
                  </TableCell>
                  <TableCell className="text-muted-foreground" data-project-state>{p.state ?? "—"}</TableCell>
                  <TableCell><ToneBadge tone={typeTone[p.type] ?? "slate"}>{p.type}</ToneBadge></TableCell>
                  {/* An appointment project's leads; a DB dev project's, those it developed. */}
                  <TableCell className="font-semibold tabular-nums text-primary" data-project-leads>{(statsOf.get(p.id)?.leads ?? 0).toLocaleString()}</TableCell>
                  {/* Still to call: names on a DB dev project, leads on an appointment project. */}
                  <TableCell className="tabular-nums text-muted-foreground" data-project-to-call
                    title={p.type === "DBDV" ? "Names still to call" : "Leads still to call for an appointment"}>{(statsOf.get(p.id)?.toCall ?? 0).toLocaleString()}</TableCell>
                  <TableCell><ToneBadge tone={statusTone[p.status] ?? "slate"}>{p.status}</ToneBadge></TableCell>
                  {client ? null : (
                    <TableCell>
                      {canManage
                        ? <ProjectManagerCell projectId={p.id} projectName={p.name} label={p.manager} current={p.managers} people={managerChoices} />
                        : p.manager}
                    </TableCell>
                  )}
                  <TableCell className="text-right">
                    {client ? (
                      <Link href={`/projects/${p.id}`} className="text-xs font-semibold uppercase tracking-[0.1em] text-primary hover:underline">Open</Link>
                    ) : (
                    <RowActions
                      name={p.name}
                      href={`/projects/${p.id}`}
                      id={p.id}
                      edit={
                        <ProjectForm
                          project={{
                            ...p.raw,
                            company: p.raw.company?.[0] ?? p.raw.company,
                            type: p.raw.type?.[0] ?? p.raw.type,
                            status: p.raw.status?.[0] ?? p.raw.status,
                          }}
                          options={options}
                        />
                      }
                      onDelete={deleteProject}
                      deleteOption={sentNames[p.id] ? {
                        name: "with_sent",
                        label: `Also remove the ${sentNames[p.id].sent.toLocaleString()} name${sentNames[p.id].sent === 1 ? "" : "s"} it sent to ${sentNames[p.id].to}`,
                        hint: "Only the names from this lead project, as leads or appointments, with their appointments. Names other lead projects sent there stay. Restoring the project brings them back too.",
                      } : null}
                      warning={`The project comes off Lighthouse for everyone, with its ${Number(p.leads).toLocaleString()} name${Number(p.leads) === 1 ? "" : "s"} and their appointments: no list, call list, calendar or count shows them. Nothing is erased: an administrator can restore all of it under Settings › Deleted records. Calls made and pay earned stay as they are.`}
                    />
                    )}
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

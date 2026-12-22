import Link from "@/components/shared/intent-link";
import { FolderKanban } from "lucide-react";
import { Card } from "@/components/ui/card";
import SectionHeader from "@/components/shared/section-header";
import ParamSelect from "@/components/shared/param-select";
import ToneBadge from "@/components/shared/tone-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatIso, relativeDay } from "@/lib/dates";

/**
 * Hourly Progress, for the administrators (Sean, Dec 2026: "list all of the projects assigned to the manager that is
 * selected … the last worked date, # of leads or appts from the last worked date, dials … When you click on the
 * project name link, it would open the exact report you just built for Jen"): each project the person picked is on,
 * the last day they worked it (on their clock), that day's calls, leads and appointments, and the names they have
 * left; a project opens their call list at The Last Time They Worked It. The reader's own clients to begin with
 * ("Default filter … Admin clients with option for 'all'"). `rows`: getManagerProjectsWorked(), already narrowed.
 */
export default function ManagerProjectsWorked({ rows, userId, who, mine = false, allClients, totalAll }) {
  const whose = mine ? "Your" : `${who}'s`;
  const lastWorked = (r) => (r.day ? (
    <>
      <span className="font-medium">{formatIso(r.day, "long").replace(/, \d{4}$/, "")}</span>
      <span className="text-muted-foreground"> · {r.day === r.today ? "today" : relativeDay(r.day, r.today)}</span>
    </>
  ) : <span className="text-muted-foreground">Never</span>);
  const figure = (n) => <span className={n ? "font-semibold" : "text-muted-foreground"}>{n.toLocaleString()}</span>;

  return (
    <Card data-manager-projects={allClients ? "all" : "mine"}>
      <SectionHeader wrap label={`${whose} Projects · Last Worked`} icon={FolderKanban}
        action={<ParamSelect name="clients" label="Clients" placeholder="My clients" value={allClients ? "all" : ""}
          options={[{ value: "all", label: "All clients" }]} clears={[]} />} />
      {rows.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Project</TableHead>
              <TableHead>Client</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Last worked</TableHead>
              <TableHead className="text-right">Calls</TableHead>
              <TableHead className="text-right">Leads</TableHead>
              <TableHead className="text-right">Appts</TableHead>
              <TableHead className="text-right">Names left</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} data-worked-project={r.id} data-worked-day={r.day ?? ""}>
                <TableCell>
                  <Link href={`/work/${r.id}?rep=${userId}#last-worked`} className="font-medium transition-colors hover:text-primary">{r.name}</Link>
                </TableCell>
                <TableCell className="text-muted-foreground">{r.client}</TableCell>
                <TableCell>{r.type ? <ToneBadge tone={r.type === "APPT" ? "violet" : "cyan"}>{r.type}</ToneBadge> : "—"}</TableCell>
                <TableCell className="whitespace-nowrap">{lastWorked(r)}</TableCell>
                <TableCell className="text-right tabular-nums">{figure(r.calls)}</TableCell>
                <TableCell className="text-right tabular-nums">{figure(r.leads)}</TableCell>
                <TableCell className="text-right tabular-nums">{figure(r.appointments)}</TableCell>
                <TableCell className="text-right tabular-nums">{r.namesLeft.toLocaleString()}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="px-5 py-6 text-sm text-muted-foreground" data-manager-projects-empty>
          {!allClients && totalAll
            ? `${mine ? "You have" : `${who} has`} no projects for your clients. Choose All clients to see all ${totalAll}.`
            : `${mine ? "You aren't" : `${who} isn't`} on any projects.`}
        </p>
      )}
      {rows.length ? (
        <p className="px-5 pb-4 pt-2 text-xs text-muted-foreground">
          Calls, leads and appointments are from the last day worked, on {mine ? "your" : `${who}'s`} clock. A project opens what they did that day.
        </p>
      ) : null}
    </Card>
  );
}

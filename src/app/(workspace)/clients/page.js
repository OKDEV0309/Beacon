import Link from "@/components/shared/intent-link";
import { Building2, CalendarCheck, Globe2, Target } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import StatTile from "@/components/shared/stat-tile";
import CountUp from "@/components/shared/count-up";
import SectionHeader from "@/components/shared/section-header";
import FilterTable from "@/components/shared/filter-table";
import LinkRow from "@/components/shared/link-row";
import ToneBadge from "@/components/shared/tone-badge";
import { Card } from "@/components/ui/card";
import { TableCell } from "@/components/ui/table";
import { clientSlug, mediumDate } from "@/lib/format";
import { selectBrief } from "@/lib/signature-select";
import { chartRange } from "@/lib/production-chart";
import { getBusinessToday } from "@/lib/server/business-day";
import { getAgencyGroups, getClients, getClientsOverview, getTimeZones } from "@/features/clients/queries";
import { getCurrentUser } from "@/lib/server/session";
import ClientForm from "@/features/clients/components/client-form";
import { getCampaignTypes } from "@/features/campaign-types/queries";
import { getSalesReps } from "@/features/users/queries";
import TrendTile from "@/features/clients/components/trend-tile";
import BreakdownTile from "@/features/clients/components/breakdown-tile";
import ClientNoticeDialog from "@/features/clients/components/client-notice-dialog";
import CsvButton from "@/components/shared/csv-button";
import { csvText } from "@/lib/csv";

export const dynamic = "force-dynamic";

const statusTone = { Active: "emerald", Paused: "amber", Completed: "sky" };

// Counted by `key`, the most first; those with none last, as `none`.
function countBy(list, key, none) {
  const counts = new Map();
  for (const c of list) counts.set(c[key] ?? "", (counts.get(c[key] ?? "") ?? 0) + 1);
  return [...counts].map(([label, count]) => ({ label: label || none, count, none: !label }))
    .sort((a, b) => a.none - b.none || b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Clients: how many are active, the active clients' leads and appointments
 * (each with a chart over a range chosen on its tile), where the active
 * clients are and which agency groups they belong to; then every client in
 * a row, to search and filter. A row opens the client's own page.
 */
export default async function ClientsPage({ searchParams }) {
  const sp = await searchParams;
  const today = await getBusinessToday();
  // ?lr= and ?ar=: the range of the Leads chart and of the Appointments chart (a month to begin with).
  const range = (v) => chartRange(typeof v === "string" && v !== "custom" ? v : "1M", today);
  const ranges = { leads: range(sp?.lr), appts: range(sp?.ar) };
  // ?rep=: the Sales Rep picked on the list below (Oct 2026); the tiles count that rep's clients. With none
  // picked, a Sales Rep starts on their own clients (Sean, Nov 2026); ?rep=all is everyone's.
  const asked = typeof sp?.rep === "string" ? sp.rep.trim() : "";
  const [all, groups, zones, reps, me, campaignTypes] = await Promise.all([getClients(), getAgencyGroups(), getTimeZones(), getSalesReps(), getCurrentUser(), getCampaignTypes()]);
  const mine = asked ? null : all.find((c) => me?.id && c.salesRepId === me.id);
  const rep = asked === "all" ? "" : asked || (mine?.salesRep ?? "");
  // The call features' boxes on New client (Dec 2026): once the database has them (any client's row shows it).
  const callFeatures = all.some((c) => c.raw && "call_summaries" in c.raw);
  const hasMobile = all.some((c) => c.raw && "mobile" in c.raw);
  const clients = rep ? all.filter((c) => (c.salesRep ?? "Not set") === rep) : all;
  const overview = await getClientsOverview(ranges, rep ? clients.map((c) => c.id) : undefined);
  const whose = rep ? (rep === "Not set" ? "clients with no Sales Rep" : `${rep}'s clients`) : "active clients";

  const active = clients.filter((c) => c.status === "Active");
  const paused = clients.filter((c) => c.status === "Paused").length;
  const completed = clients.filter((c) => c.status === "Completed").length;
  const params = Object.fromEntries(["lr", "ar", "rep"].filter((k) => typeof sp?.[k] === "string").map((k) => [k, sp[k]]));
  // The master list of clients to export (Sean, Dec 2026): every client, active or not, A to Z.
  const blank = (v) => (v == null || v === "—" ? "" : v);
  const csv = csvText([
    ["Client", "Status", "Contact", "Title", "Phone", "Mobile", "Email", "Address", "City", "State", "ZIP", "Time zone", "Agency group", "Sales Rep", "Account manager", "Client since", "Website"],
    ...[...all].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })).map((c) => [
      c.name, c.status, blank(c.contact), blank(c.raw?.contact_title), blank(c.phone), blank(c.mobile), blank(c.email),
      blank(c.raw?.address), blank(c.raw?.city), blank(c.state), blank(c.raw?.zip), blank(c.zone), blank(c.group),
      blank(c.salesRep), c.manager === "Unassigned" ? "" : c.manager, blank(c.raw?.subscription_start), blank(c.website),
    ]),
  ]);
  // Notify clients (an administrator's): who each status reaches.
  const reachable = all.map((c) => ({ status: c.raw?.status ?? "paused", email: Boolean(blank(c.email)), mobile: Boolean(c.mobile) }));

  return (
    <>
      <Topbar title="Clients" sub={`${active.length} active agency account${active.length === 1 ? "" : "s"}`} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        {/* One row on a desktop, four tiles of one width; whichever is pointed at takes more of the row while it is (.expand-row). */}
        <div className="expand-row grid grid-cols-1 gap-4 md:grid-cols-2 xl:flex" data-from="xl" data-client-tiles>
          <StatTile label="Active Clients" value={String(active.length)} icon={Building2} accent="var(--neon-cyan)"
            note={`${(clients.length - active.length).toLocaleString()} inactive · ${clients.length.toLocaleString()} in all${rep ? ` · ${whose}` : ""}`}
            className="animate-pop-in" style={{ "--min": "11rem", "--grow": 1.8 }}>
            <dl className="mt-3 space-y-1 text-sm" data-client-statuses>
              {[["Active", active.length, "var(--neon-emerald)"], ["Paused", paused, "var(--neon-amber)"], ["Completed", completed, "var(--neon-blue)"]].map(([name, n, color]) => (
                <div key={name} className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-1.5 text-muted-foreground"><span className="size-1.5 rounded-full" style={{ background: color }} />{name}</dt>
                  <dd className="font-semibold tabular-nums"><CountUp value={n.toLocaleString()} /></dd>
                </div>
              ))}
            </dl>
          </StatTile>
          <TrendTile label="Leads" icon={<Target className="size-4" />} accent="var(--neon-emerald)" series="leads" param="lr" params={params}
            value={(overview.leadsActive + overview.leadsResolved).toLocaleString()}
            note={`${overview.leadsActive.toLocaleString()} active · ${overview.leadsResolved.toLocaleString()} resolved · ${whose}`}
            data={overview.leads} range={ranges.leads} developed="developed" className="animate-pop-in" style={{ animationDelay: "60ms", "--min": "14.5rem", "--grow": 1.8 }} />
          <TrendTile label="Appointments" icon={<CalendarCheck className="size-4" />} accent="var(--neon-amber)" series="appts" param="ar" params={params}
            value={overview.appointments.toLocaleString()}
            note={`${overview.invalid.toLocaleString()} invalid · ${whose}`}
            data={overview.appts} range={ranges.appts} developed="set" className="animate-pop-in" style={{ animationDelay: "120ms", "--min": "14.5rem", "--grow": 1.8 }} />
          <BreakdownTile label="Active Clients By" icon={<Globe2 className="size-4" />} accent="var(--neon-violet)"
            groups={[
              { title: "Time zone", rows: countBy(active, "zone", "Not set") },
              { title: "Agency group", rows: countBy(active, "group", "No group") },
            ]}
            className="animate-pop-in" style={{ animationDelay: "180ms", "--min": "11rem", "--grow": 1.8 }} />
        </div>

        <Card>
          <SectionHeader wrap label="Client Accounts" icon={Building2} action={(
            <span className="flex flex-wrap items-center gap-2">
              <CsvButton csv={csv} fileName={`clients_${today}.csv`} disabled={!all.length} data-clients-csv />
              {me?.role === "admin" ? <ClientNoticeDialog clients={reachable} /> : null}
              <ClientForm groups={groups} zones={zones} reps={reps} campaignTypes={campaignTypes} callFeatures={callFeatures} hasMobile={hasMobile} canSelect={me?.role === "admin"} today={today} />
            </span>
          )} />
          <FilterTable
            columns={["Client", "Contact", "State", "Time zone", "Client since", "Signature Select", "Sales Rep", "Status"]}
            filters={[
              { key: "status", label: "Status", kind: "chips" },
              { key: "state", label: "State", kind: "select" },
              { key: "zone", label: "Time zone", kind: "select" },
              { key: "group", label: "Agency group", kind: "select" },
              { key: "manager", label: "Account manager", kind: "select" },
              // Who owns the client (Sean, Oct 2026).
              { key: "rep", label: "Sales Rep", kind: "select" },
            ]}
            placeholder="Search clients, contacts, cities…"
            empty="No client accounts yet. Add the first with New client."
            // The Sales Rep picked is in the URL too, so the tiles above follow it.
            selected={rep ? { rep } : undefined}
            urlFacets={["rep"]}
            // All picked says so in the URL: without it the list starts on the Sales Rep's own again.
            allValues={{ rep: "all" }}
            rows={[...all].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })).map((c) => ({
              id: c.id,
              search: [c.name, c.contact, c.city, c.state, c.zone, c.group, c.manager, c.salesRep, c.email, c.phone, c.mobile].filter((v) => v && v !== "—").join(" "),
              facets: { status: c.status, state: c.state ?? "", zone: c.zone ?? "", group: c.group ?? "", manager: c.manager, rep: c.salesRep ?? "Not set" },
              node: (
                <LinkRow href={`/clients/${clientSlug(c.name)}`} data-client-row={c.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md text-xs font-bold text-white" style={{ background: c.color }}>{c.initials}</span>
                      <div className="min-w-0">
                        <Link href={`/clients/${clientSlug(c.name)}`} className="font-medium transition-colors hover:text-primary hover:underline" data-client-link>{c.name}</Link>
                        {c.group ? <div className="truncate text-xs text-muted-foreground">{c.group}</div> : null}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>{c.contact}</TableCell>
                  <TableCell>{c.state ?? "—"}</TableCell>
                  <TableCell>{c.zone ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">{c.start ?? "—"}</TableCell>
                  {/* Signature Select (Nov 2026): an administrator's and the client's Sales Rep's to see. */}
                  <TableCell className="whitespace-nowrap" data-select-cell>{(() => {
                    const b = selectBrief(c.selectTerms, today);
                    if (!b) return <span className="text-muted-foreground">—</span>;
                    return (
                      <span className="flex flex-col">
                        <ToneBadge tone={b.tone}>{b.label.startsWith("Starts ") ? `Starts ${mediumDate(b.term.starts_on)}` : b.label}</ToneBadge>
                        {b.term?.ends_on && b.tone === "emerald" ? <span className="mt-0.5 text-[11px] text-muted-foreground">ends {mediumDate(b.term.ends_on)}</span> : null}
                      </span>
                    );
                  })()}</TableCell>
                  <TableCell className={c.salesRep ? "whitespace-nowrap" : "text-muted-foreground"} data-sales-rep-cell>{c.salesRep ?? "—"}</TableCell>
                  <TableCell><ToneBadge tone={statusTone[c.status] ?? "slate"}>{c.status}</ToneBadge></TableCell>
                </LinkRow>
              ),
            }))}
          />
        </Card>
      </div>
    </>
  );
}

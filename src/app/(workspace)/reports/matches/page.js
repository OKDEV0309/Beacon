import { notFound } from "next/navigation";
import { after } from "next/server";
import { Combine } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import SectionHeader from "@/components/shared/section-header";
import CsvButton from "@/components/shared/csv-button";
import { Card } from "@/components/ui/card";
import MatchResults from "@/features/matches/components/match-results";
import MatchTable from "@/features/matches/components/match-table";
import { getMatchResults, getMatchSummary, MATCH_COUNTS_FRESH_MS, refreshMatchCounts } from "@/features/matches/queries";
import { goalFigures, matchReportCsv, renewingSoon } from "@/lib/match-report";
import { formatIso } from "@/lib/dates";
import { getBusinessToday } from "@/lib/server/business-day";
import { getCurrentUser } from "@/lib/server/session";

export const dynamic = "force-dynamic";

const day = (iso) => (iso ? formatIso(iso, "medium") : "—");

/**
 * The Match Tool's report (Sean, Nov 2026; the old system's match job): each active project's lead
 * goal, its leads, those owed and the share done, its matches (the names on its list we already
 * have elsewhere with a renewal date), how many renew in the next four months (not this one), the leads our
 * managers developed and the matches added since its start, and how far behind its Due Date it
 * runs. A project's matches open to be brought in. Administrators only.
 *
 * Its matches are as last counted (Dec 2026: counting them all afresh made it slow to open); once
 * they're over 10 minutes old, they're counted again after the page has been sent, for the next look.
 * A project never counted, or with a lead matched since its count, is counted before the page is.
 */
export default async function MatchReport() {
  const me = await getCurrentUser();
  if (me?.role !== "admin") notFound();
  let [rows, today, results] = await Promise.all([getMatchSummary(), getBusinessToday(), getMatchResults()]);
  // Projects never counted, or with a lead matched since: counted now, by the server a few at a time
  // (the database stops each request at 8 seconds, and the first look counts them all), then read.
  const stale = rows.filter((r) => r.stale).map((r) => r.project_id);
  if (stale.length) {
    const failed = await refreshMatchCounts(stale);
    if (failed) console.error("[match-tool] counting the matches:", failed);
    rows = await getMatchSummary(); // those counted kept, even if some weren't
  }
  const { months: soon, label: soonLabel } = renewingSoon(today);
  const counted = Math.min(...rows.map((r) => (r.counted_at ? Date.parse(r.counted_at) : Infinity)));
  const age = Number.isFinite(counted) ? Date.now() - counted : null;
  if (age !== null && age > MATCH_COUNTS_FRESH_MS) {
    after(async () => {
      const failed = await refreshMatchCounts(rows.map((r) => r.project_id));
      if (failed) console.error("[match-tool] counting the matches again:", failed);
    });
  }
  const ago = age === null ? null : age < 90_000 ? "just now" : age < 90 * 60_000 ? `${Math.round(age / 60_000)} minutes ago` : `${Math.round(age / 3_600_000)} hours ago`;

  return (
    <>
      <Topbar title="Match Tool" sub="The names on each project's list we already have elsewhere with a renewal date" />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <Card data-match-report>
          <SectionHeader label="Matches by project" icon={Combine}
            action={<CsvButton csv={matchReportCsv(rows, today)} fileName={`Matches_${today}.csv`} disabled={!rows.length} data-export-matches />} />
          <MatchResults names={results.names} excluded={results.excluded} />
          <MatchTable renewLabel={soonLabel} rows={rows.map((r) => {
            const f = goalFigures({ goal: r.lead_goal, leads: r.leads, start: r.start_date, due: r.due_date, today });
            return {
              id: r.project_id, client: r.client ?? null, project: r.project, rep: r.sales_rep ?? null,
              goal: r.lead_goal ?? null, leads: r.leads, owed: f.owed, pct: f.pct, matches: r.matches,
              renew: soon.reduce((n, m) => n + Number(r.by_month?.[m.key] ?? 0), 0),
              developed: r.developed, matched: r.matched, start: r.start_date ?? null, due: r.due_date ?? null,
              startLabel: day(r.start_date), dueLabel: day(r.due_date), behind: f.behind,
            };
          })} />
          <p className="border-t border-[var(--panel-border)] px-5 py-2.5 text-xs text-muted-foreground">
            Leads: those the project has sent on or been given, matches among them. Developed and Matches added count from the project&apos;s start date. Days behind: against an even pace to its Due Date.
            {ago ? <span data-matches-counted> Matches counted {ago}; once over 10 minutes old, opening this page counts them again.</span> : null}
          </p>
        </Card>
      </div>
    </>
  );
}

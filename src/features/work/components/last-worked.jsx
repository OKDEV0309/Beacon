import Link from "@/components/shared/intent-link";
import { History } from "lucide-react";
import { Card } from "@/components/ui/card";
import SectionHeader from "@/components/shared/section-header";
import { formatIso, relativeDay } from "@/lib/dates";

/**
 * The last time someone worked a project, under Best Times to Call (Sean, Dec 2026, for Jen: "show what happened,
 * what they did on their last time they worked it"): the day and the hours (on their clock, its zone named), how
 * many calls, the results they came to, and each name called, opening its lead sheet. `data`: getLastWorked(); `who` names another rep being looked
 * at ("Jen"), else it's the reader's own; `sheet(leadId)`: a name's link.
 */
export default function LastWorked({ data, who = null, sheet }) {
  const { day, today, first, last, zone, calls } = data;
  const results = [...calls.reduce((m, c) => m.set(c.result, (m.get(c.result) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
  const when = day === today ? "today" : relativeDay(day, today);
  // On the clock of whoever made the calls, said which (Sean, Dec 2026: "the time zone for the manager").
  const hours = [first && last && first !== last ? `${first} – ${last}` : first, first ? zone : null].filter(Boolean).join(" ");

  return (
    // #last-worked: Hourly Progress's projects open here (Sean, Dec 2026).
    <Card id="last-worked" className="scroll-mt-24" data-last-worked={day}>
      <SectionHeader label={who ? `The Last Time ${who} Worked It` : "The Last Time You Worked It"} icon={History} />
      <div className="space-y-3 p-5">
        <p className="text-sm" data-last-worked-summary>
          <span className="font-semibold">{formatIso(day, "long")}</span>
          <span className="text-muted-foreground"> · {when}{hours ? ` · ${hours}` : ""} · </span>
          <span className="font-semibold tabular-nums">{calls.length} call{calls.length === 1 ? "" : "s"}</span>
        </p>
        {results.length ? (
          <ul className="flex flex-wrap gap-2" data-last-worked-results>
            {results.map(([name, n]) => (
              <li key={name} className="rounded-md border border-[var(--panel-border)] px-2 py-1 text-xs">
                {name} <span className="font-bold tabular-nums">{n}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="max-h-80 overflow-y-auto rounded-md border border-[var(--panel-border)]">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-card shadow-[0_1px_0_var(--panel-border)] text-left text-[0.66rem] uppercase tracking-[0.14em] text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-bold">Time</th>
                <th className="px-3 py-2 font-bold">Company</th>
                <th className="px-3 py-2 font-bold">Contact</th>
                <th className="px-3 py-2 font-bold">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--panel-border)]">
              {calls.map((c) => (
                <tr key={c.id} data-last-worked-call={c.leadId}>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">{c.time}</td>
                  <td className="px-3 py-2">
                    {c.leadId ? <Link href={sheet(c.leadId)} className="font-medium transition-colors hover:text-primary">{c.company}</Link> : c.company}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{c.contact || "—"}</td>
                  <td className="px-3 py-2">{c.result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}

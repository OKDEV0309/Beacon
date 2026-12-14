import { BellRing, Send, Clock, ToggleRight, UserCog } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import ToggleSwitch from "@/components/shared/toggle-switch";
import StatTile from "@/components/shared/stat-tile";
import SectionHeader from "@/components/shared/section-header";
import { Card } from "@/components/ui/card";
import ParamSelect from "@/components/shared/param-select";
import { getAlerts, getPersonNotices, PERSON_TOPIC_EXTRA } from "@/features/alerts/queries";
import { setAlertRuleEnabled, setPersonNotice } from "@/features/alerts/actions";
import StopWatchingButton from "@/features/alerts/components/stop-watching-button";

export const dynamic = "force-dynamic";

const dot = { hot: "var(--neon-rose)", appt: "var(--neon-emerald)", survey: "var(--neon-violet)", new: "var(--muted-foreground)" };

export default async function AlertsPage({ searchParams }) {
  const sp = await searchParams;
  const personId = /^[1-9]\d*$/.test(String(sp?.person ?? "")) ? Number(sp.person) : null;
  const [{ alertRules, recentAlerts, sentLastWeek, sentPerDay }, who] = await Promise.all([getAlerts(), getPersonNotices(personId)]);
  const enabled = alertRules.filter((r) => r.on).length;
  const topics = [
    ...alertRules.map((r) => ({ topic: r.trigger, name: r.name, on: r.on })),
    ...PERSON_TOPIC_EXTRA.map((t) => ({ ...t, on: true })),
  ];

  const tiles = [
    { label: "Alert Rules", value: String(alertRules.length), note: "configured",
      icon: BellRing, accent: "var(--neon-cyan)", series: alertRules.map((r) => (r.on ? 1 : 0.4)) },
    { label: "Active", value: String(enabled), note: `${alertRules.length - enabled} paused`,
      icon: ToggleRight, accent: "var(--neon-emerald)", series: alertRules.map((r) => (r.on ? 1 : 0)) },
    { label: "Sent, Last 7 Days", value: sentLastWeek.toLocaleString(), note: "alerts dispatched, per day",
      icon: Send, accent: "var(--neon-amber)", series: sentPerDay },
    { label: "Sent Today", value: String(sentPerDay.at(-1) ?? 0), note: "morning reminders included",
      icon: Clock, accent: "var(--neon-violet)" },
  ];

  return (
    <>
      <Topbar title="Alert Engine" sub={`${enabled} of ${alertRules.length} rules active · automated notifications`} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <div className="expand-row grid grid-cols-1 gap-4 sm:grid-cols-2 xl:flex" data-from="xl">
          {tiles.map((t, i) => (
            <StatTile key={t.label} {...t} className="animate-pop-in" style={{ animationDelay: `${i * 60}ms` }} />
          ))}
        </div>

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <SectionHeader label="Alert Rules" icon={BellRing} />
            <div className="divide-y divide-[var(--panel-border)]">
              {alertRules.map((r) => (
                <div key={r.id} data-list-row className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      {r.name}
                      {r.running ? null : (
                        <span data-not-running className="rounded border border-amber-500/40 px-1.5 py-px text-[0.6rem] font-bold uppercase tracking-[0.1em] text-amber-600 dark:text-amber-400">
                          Not sending yet
                        </span>
                      )}
                    </div>
                    <div className="text-sm text-muted-foreground">{r.desc}</div>
                  </div>
                  <ToggleSwitch id={r.id} defaultChecked={r.on} name={r.name} action={setAlertRuleEnabled} field="enabled" />
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <SectionHeader label="Recent Alerts" icon={Send} />
            <div className="space-y-1 p-4">
              {recentAlerts.map((a, i) => (
                <div key={i} data-list-row className="-mx-2 flex items-start gap-3 rounded-lg px-2 py-2">
                  <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: dot[a.tone] ?? dot.new, boxShadow: `0 0 8px ${dot[a.tone] ?? dot.new}` }} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm">{a.text}</div>
                    <div className="text-[0.66rem] font-semibold tracking-[0.1em] text-muted-foreground">
                      {a.detail ? `${a.detail} · ` : ""}
                      {a.time}
                    </div>
                  </div>
                </div>
              ))}
              {recentAlerts.length === 0 && <p className="text-sm text-muted-foreground">Nothing dispatched yet.</p>}
            </div>
          </Card>
        </div>

        <Card data-person-notices>
          <SectionHeader label="By Person" icon={UserCog} />
          <div className="space-y-4 p-5">
            <div className="flex flex-wrap items-center gap-3">
              <ParamSelect name="person" label="Person" value={who.person ? String(who.person.id) : ""} options={who.options} placeholder="Choose a person" clears={[]} />
              <p className="text-sm text-muted-foreground">What one person is sent, and why. Switch an alert off for them alone; the rules above still apply to everyone.</p>
            </div>
            {who.person && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="space-y-4 text-sm">
                  <div>
                    <div className="mb-1 font-medium">Why they get notices</div>
                    <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                      {who.person.role === "admin" && (
                        <li data-why="admin">
                          Administrator: notices sent to all administrators
                          {who.person.adminNotices === "all" ? ", for every client" : ", for their own clients only"} (set on their user page).
                        </li>
                      )}
                      {who.watching.length > 0 && <li data-why="watcher">Watches {who.watching.length} client{who.watching.length === 1 ? "" : "s"}: their appointments set and updates.</li>}
                      {who.repOf.some((c) => c.hears) && <li data-why="rep">Sales Rep of clients nobody watches: those clients&apos; appointments set and updates.</li>}
                      <li>Their own work: appointments they set or follow up, leads and projects assigned to them, reminders.</li>
                    </ul>
                  </div>
                  <div>
                    <div className="mb-1 font-medium">Clients they watch</div>
                    {who.watching.length ? (
                      <ul className="divide-y divide-[var(--panel-border)] rounded-md border border-[var(--panel-border)]">
                        {who.watching.map((c) => (
                          <li key={c.id} data-watching={c.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                            <span className="truncate">{c.name}{c.byEmail ? <span className="text-muted-foreground"> · by email too</span> : null}</span>
                            <StopWatchingButton userId={who.person.id} companyId={c.id} client={c.name} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-muted-foreground">None.</p>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">A client left with no one watching goes to its Sales Rep. Watchers are chosen on each client&apos;s page.</p>
                  </div>
                  {who.repOf.length > 0 && (
                    <div>
                      <div className="mb-1 font-medium">Sales Rep of</div>
                      <ul className="space-y-0.5">
                        {who.repOf.map((c) => (
                          <li key={c.id} data-rep-of={c.id}>
                            {c.name} <span className="text-muted-foreground">· {c.hears ? "hears of it (no one watches)" : "others watch it"}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between text-sm font-medium">
                    <span>Alerts</span>
                    <span className="text-xs font-normal text-muted-foreground">sent to them, last 30 days</span>
                  </div>
                  <div className="divide-y divide-[var(--panel-border)]">
                    {topics.map((t) => (
                      <div key={`${who.person.id}:${t.topic}`} data-person-topic={t.topic} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0 text-sm">
                          {t.name}
                          {!t.on && <span className="text-muted-foreground"> · rule off for everyone</span>}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="w-12 text-right text-sm tabular-nums text-muted-foreground">{(who.counts[t.topic] ?? 0).toLocaleString()}</span>
                          <ToggleSwitch
                            key={`${who.person.id}:${t.topic}`}
                            id={`${who.person.id}:${t.topic}`}
                            defaultChecked={!who.muted.includes(t.topic)}
                            name={`${t.name} for ${who.person.name}`}
                            action={setPersonNotice}
                            field="enabled"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}

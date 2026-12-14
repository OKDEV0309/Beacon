"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeftRight, CalendarSync as SyncIcon, Copy, EyeOff, Link2, RefreshCw, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, formHelpers } from "@/components/ui/field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import ConfirmDialog from "@/components/shared/confirm-dialog";
import { connectMyCalendar, disconnectMyCalendar, makeMyCalendarLink, stopMyCalendarLink, syncMyCalendarNow } from "@/features/calendar/actions";
import { reach } from "@/lib/reach";

const EMPTY = { ok: false, data: null, error: null, fieldErrors: null, values: null };

// Where each calendar keeps its private link (Outlook → Lighthouse).
const FIND = [
  ["Outlook", "Settings → Calendar → Shared calendars → Publish a calendar → choose “Can view when I'm busy” → copy the ICS link."],
  ["Google Calendar", "Settings → your calendar (on the left) → Integrate calendar → “Secret address in iCal format”."],
  ["iCloud (iPhone, iPad, Mac)", "Calendar → the ⓘ beside your calendar → Public Calendar → Share Link."],
];
// Where each calendar subscribes to a link (Lighthouse → Outlook).
const ADD = [
  ["Outlook (web or new Outlook)", "Calendar → Add calendar → Subscribe from web → paste the link → name it Lighthouse → Import."],
  ["Outlook (classic desktop)", "Calendar → Home → Add Calendar → From Internet → paste the link → OK."],
  ["Google Calendar", "Other calendars → + → From URL → paste the link → Add calendar."],
];
const ago = (iso) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : `${Math.round(m / 1440)} days ago`;
};

function Steps({ title, items }) {
  return (
    <details className="rounded-md border border-[var(--panel-border)] px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <dl className="mt-2 space-y-1.5">
        {items.map(([name, how]) => (
          <div key={name}><dt className="font-semibold">{name}</dt><dd className="text-muted-foreground">{how}</dd></div>
        ))}
      </dl>
    </details>
  );
}

/**
 * "Sync with Outlook" on a manager's or administrator's main calendar (Sean, Dec 2026: "some might only want outlook
 * to Lighthouse and some might want both"). Each way is turned on and off by itself:
 *
 *   Outlook → Lighthouse   their own calendar's private link: when they are busy shows on this calendar (nothing
 *                          else of it is read)
 *   Lighthouse → Outlook   a private link their calendar subscribes to: the appointments they set or follow up and
 *                          their call-back reminders (not the whole team's)
 *
 * `sync`: getMyCalendarSync().
 */
export default function MyCalendarSync({ sync }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(connectMyCalendar, EMPTY);
  const [working, startWork] = useTransition();
  const [asking, setAsking] = useState(null); // "disconnect" | "stop" | "new"
  const { fe, invalid } = formHelpers(state, null);
  const handled = useRef(null);
  const { feed, link } = sync ?? {};
  const on = [feed ? "in" : null, link ? "out" : null].filter(Boolean);

  useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (state?.ok) {
      toast.success(`${state.data.provider} connected: ${state.data.busy} busy time${state.data.busy === 1 ? "" : "s"} on your calendar`);
      router.refresh();
    } else if (state?.error && !state?.fieldErrors) toast.error(state.error);
  }, [state, router]);

  const run = (fn, done) =>
    startWork(async () => {
      const result = await reach(() => fn());
      if (result.ok) {
        toast.success(done(result.data));
        setAsking(null);
        router.refresh();
      } else toast.error(result.error);
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success("Link copied: paste it into your calendar");
    } catch {
      toast.error("Couldn't copy: select the link and copy it");
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="shrink-0" data-my-calendar-sync data-sync-on={on.join(" ") || undefined}>
          <SyncIcon /> {on.length === 2 ? "Synced both ways" : feed ? `${feed.provider} → Lighthouse` : link ? "Lighthouse → Outlook" : "Sync with Outlook"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ArrowLeftRight className="size-4 text-primary" /> Sync my calendar with Outlook</DialogTitle>
          <DialogDescription>Turn on either way, or both. Each is yours alone, and you can turn it off at any time.</DialogDescription>
        </DialogHeader>

        {/* Outlook → Lighthouse */}
        <section className="space-y-3 rounded-lg border border-[var(--panel-border)] p-3" data-sync-in>
          <div>
            <h3 className="text-sm font-semibold">Outlook → Lighthouse</h3>
            <p className="text-xs text-muted-foreground">The times you&apos;re busy on your own calendar show on this calendar, so you see your whole day in one place.</p>
          </div>
          <p className="flex items-start gap-2 rounded-md border border-emerald-400/40 bg-emerald-400/5 px-3 py-2 text-xs">
            <EyeOff className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
            <span>Only <strong>when</strong> you&apos;re busy is read. What an event is, where it is and who it&apos;s with are never read, kept or shown.</span>
          </p>
          {feed ? (
            <div className="space-y-2" data-my-feed-status>
              <div className="rounded-md border border-[var(--panel-border)] px-3 py-2 text-sm">
                <div className="font-semibold">{feed.provider} is connected</div>
                <div className="text-xs text-muted-foreground">
                  {feed.busy} busy time{feed.busy === 1 ? "" : "s"} in the next 90 days{feed.syncedAt ? ` · read ${ago(feed.syncedAt)}` : ""} · read again every 15 minutes while you use this calendar
                </div>
                {feed.error ? <div role="alert" className="mt-1 text-xs font-medium text-destructive">Last time it couldn&apos;t be read: {feed.error}</div> : null}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" size="sm" disabled={working} data-my-sync-now
                  onClick={() => run(syncMyCalendarNow, (d) => `Read again: ${d.busy} busy time${d.busy === 1 ? "" : "s"}`)}><RefreshCw /> Sync now</Button>
                <Button type="button" variant="outline" size="sm" disabled={working} data-my-disconnect onClick={() => setAsking("disconnect")}><Unlink /> Turn off</Button>
              </div>
            </div>
          ) : null}
          <form action={action} noValidate className="flex flex-col gap-3" data-my-sync-form>
            <Field label={feed ? "Use a different calendar: its private link" : "Your calendar's private link"} required error={fe("url")}>
              <Input name="url" type="url" inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={invalid("url")} />
            </Field>
            <Steps title="Where do I find the link?" items={FIND} />
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={pending}><Link2 /> {pending ? "Reading your calendar…" : feed ? "Replace the link" : "Connect"}</Button>
            </div>
          </form>
        </section>

        {/* Lighthouse → Outlook */}
        <section className="space-y-3 rounded-lg border border-[var(--panel-border)] p-3" data-sync-out>
          <div>
            <h3 className="text-sm font-semibold">Lighthouse → Outlook</h3>
            <p className="text-xs text-muted-foreground">
              Your appointments (the ones you set or follow up, not the whole team&apos;s) and your call-back reminders show in your own calendar, kept up to date by themselves.
            </p>
          </div>
          {link ? (
            <div className="space-y-2" data-my-link>
              <div className="flex gap-2">
                <Input readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label="Your private calendar link" className="font-mono text-xs" data-my-link-url />
                <Button type="button" variant="outline" size="sm" onClick={copy} data-my-link-copy><Copy /> Copy</Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {link.fetchedAt ? `Your calendar last read it ${ago(link.fetchedAt)}.` : "Not read by a calendar yet: add it as below."}{" "}
                Outlook reads it again every few hours, so a change can take a while to show there.
              </p>
              <Steps title="How do I add it to my calendar?" items={ADD} />
              <p className="text-xs text-muted-foreground">Keep the link to yourself: anyone with it can see these appointments. A new link stops the old one.</p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" size="sm" disabled={working} onClick={() => setAsking("new")} data-my-link-new><RefreshCw /> New link</Button>
                <Button type="button" variant="outline" size="sm" disabled={working} onClick={() => setAsking("stop")} data-my-link-stop><Unlink /> Turn off</Button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end">
              <Button type="button" size="sm" disabled={working} data-my-link-make
                onClick={() => run(makeMyCalendarLink, () => "Your calendar link is ready: copy it into Outlook")}><Link2 /> Get my calendar link</Button>
            </div>
          )}
        </section>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Close</Button>
        </DialogFooter>

        <ConfirmDialog open={asking === "disconnect"} onOpenChange={(v) => setAsking(v ? "disconnect" : null)} pending={working}
          title={`Turn off ${feed?.provider ?? "your calendar"} → Lighthouse?`}
          description="Your busy times come off this calendar, and the link to your calendar is forgotten. You can connect it again whenever you like."
          confirm="Turn off" icon={<Unlink />} onConfirm={() => run(disconnectMyCalendar, () => "Turned off: your busy times are off this calendar")} />
        <ConfirmDialog open={asking === "stop"} onOpenChange={(v) => setAsking(v ? "stop" : null)} pending={working}
          title="Turn off Lighthouse → Outlook?"
          description="The link stops working, so nothing new goes to your calendar. Remove the Lighthouse calendar from Outlook to clear what it already shows."
          confirm="Turn off" icon={<Unlink />} onConfirm={() => run(stopMyCalendarLink, () => "Turned off: the link no longer works")} />
        <ConfirmDialog open={asking === "new"} onOpenChange={(v) => setAsking(v ? "new" : null)} pending={working}
          title="Make a new link?"
          description="The old link stops working at once: add the new one to your calendar in its place (and remove the old Lighthouse calendar there)."
          confirm="Make a new link" icon={<RefreshCw />} onConfirm={() => run(makeMyCalendarLink, () => "New link ready: add it to your calendar")} />
      </DialogContent>
    </Dialog>
  );
}

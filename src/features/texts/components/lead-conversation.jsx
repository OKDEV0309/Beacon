"use client";

import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlarmClock, AlertCircle, ChevronDown, CircleDot, ClipboardCheck, MessageSquare, PhoneCall, PhoneIncoming, PhoneOutgoing, Send, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/field";
import DatePicker from "@/components/shared/date-picker";
import { RecordingPlayer } from "@/features/notifications/components/call-recording-card";
import { sendLeadText } from "@/features/texts/actions";
import { formatDial } from "@/lib/phone";
import { TEXT_LIMIT, TEXT_STATUS, textParts } from "@/lib/texts";
import CallTranscript, { TranscriptLines } from "@/features/texts/components/call-transcript";
import { conversationThread } from "@/lib/conversation-thread";
import { cn } from "@/lib/utils";
import { LEAD_TEXT_EVENT } from "@/features/texts/components/text-button";
import { usePageVisible, useTopic } from "@/features/notifications/live";

const EMPTY = { ok: false, data: null, error: null, fieldErrors: null, values: null };
// An open Conversation listens on its lead's channel of the live feed (Dec 2026, 20270527100000: in place of asking
// every 15 seconds): a text in or out, its status, a call, a recording or its transcript, and it reads the thread again.
// Several at once (a call's legs) are read once, after this pause.
const SETTLE_MS = 800;
// A transcript on its way is asked after this often until it's done (the server catches it up as it answers).
const TRANSCRIBING_MS = 60_000;

const dial = (n) => (n ? formatDial(n) : "Lighthouse");
const length = (s) => {
  const n = Math.max(0, Number(s) || 0);
  return n >= 60 ? `${Math.floor(n / 60)}m ${n % 60}s` : `${n}s`;
};
const callStatus = (c) =>
  c.dir === "out"
    ? c.answered ? "Completed" : c.ended ? "No answer" : "Calling"
    : c.answered ? "Answered" : c.ended ? "Missed" : "Ringing";

/**
 * A lead's Conversation (Nov 2026): its calls on the phone's Twilio line, with their recordings and
 * the results logged for them, the texts sent and received, and the call-back reminders, oldest
 * first, as one thread (the old Call History folded in); a date filter above it, and a box to text
 * the contact below it (Cmd/Ctrl+Enter sends). Told of replies, calls and statuses as they happen, while it is open.
 *
 * `initial`: getLeadConversation()'s items; `log`: the logged call results and reminders
 * (lib/conversation-thread.js); `numbers`: the lead's numbers a text can go to; `live`: the viewer
 * is staff (calls, texts, the reply box), else only the log; `canText`: may work the name;
 * `ready`: Twilio is connected; `tz`: the business's clock.
 */
export default function LeadConversation({ leadId, initial = [], log = [], numbers = [], live = true, canText = false, ready = false, tz }) {
  const [items, setItems] = useState(initial);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [body, setBody] = useState("");
  const [state, formAction, pending] = useActionState(sendLeadText, EMPTY);
  const [seen, setSeen] = useState(EMPTY);
  const [problem, setProblem] = useState(null);
  const box = useRef(null);
  const list = useRef(null);
  const form = useRef(null);
  const area = useRef(null);
  const atEnd = useRef(true);
  const [toNumber, setToNumber] = useState(numbers[0]?.digits ?? "");

  // A Text button by a number on the lead sheet: that number chosen, the box in view and ready to type in.
  useEffect(() => {
    const onText = (e) => {
      const digits = e.detail?.digits;
      if (digits && numbers.some((n) => n.digits === digits)) setToNumber(digits);
      // After the tab has opened.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        form.current?.scrollIntoView({ behavior: "smooth", block: "end" });
        area.current?.focus({ preventScroll: true });
      }));
    };
    window.addEventListener(LEAD_TEXT_EVENT, onText);
    return () => window.removeEventListener(LEAD_TEXT_EVENT, onText);
  }, [numbers]);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/leads/${leadId}/conversation`, { cache: "no-store" });
      if (res.ok) setItems((await res.json()).items ?? []);
    } catch {
      // Offline for a moment: the next change, or coming back to the tab, asks again.
    }
  }, [leadId]);

  // Something changed on the lead: the thread read again once things settle (a call's start, answer and end come close
  // together). Only while the page is in view; coming back to it asks again, below.
  const pageVisible = usePageVisible();
  const soon = useRef(null);
  const changed = useCallback(() => {
    if (document.visibilityState !== "visible" || soon.current) return;
    soon.current = setTimeout(() => {
      soon.current = null;
      refresh();
    }, SETTLE_MS);
  }, [refresh]);
  useTopic(live ? `lead:${leadId}` : null, changed, live && pageVisible);
  useEffect(() => () => {
    clearTimeout(soon.current);
    soon.current = null;
  }, []);
  // Back to the tab: the channel was left while it was out of sight, so whatever came meanwhile.
  const wasVisible = useRef(pageVisible);
  useEffect(() => {
    if (live && pageVisible && !wasVisible.current) changed();
    wasVisible.current = pageVisible;
  }, [live, pageVisible, changed]);
  // A transcript on its way: asked after now and then until it's done.
  const transcribing = items.some((i) => i.kind === "call" && i.recording?.transcript?.status === "transcribing");
  useEffect(() => {
    if (!live || !transcribing) return;
    const t = setInterval(changed, TRANSCRIBING_MS);
    return () => clearInterval(t);
  }, [live, transcribing, changed]);

  // A text sent, or not: said so, and the thread as it now is.
  useEffect(() => {
    if (state === seen) return;
    setSeen(state);
    setProblem(state.ok ? null : (state.fieldErrors ? Object.values(state.fieldErrors)[0] : null) || state.error);
    if (state.ok) {
      setBody("");
      toast.success(`Text sent to ${formatDial(state.data.to)}`);
    }
    atEnd.current = true;
    refresh();
  }, [state, seen, refresh]);

  const day = useMemo(() => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }), [tz]);
  const thisYear = day.format(new Date()).slice(0, 4);
  const when = (iso) => {
    const d = new Date(iso);
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
      ...(day.format(d).slice(0, 4) !== thisYear ? { year: "numeric" } : {}),
    }).format(d);
  };
  const all = useMemo(() => conversationThread(items, log), [items, log]);
  const shown = all.filter((i) => {
    const d = day.format(new Date(i.at));
    return (!from || d >= from) && (!to || d <= to);
  });

  // Kept at the newest unless they have scrolled back to read.
  useEffect(() => {
    const el = list.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  const parts = textParts(body);
  const why = !ready
    ? "Texting isn't connected yet: the server needs its Twilio keys."
    : !canText
      ? "Only someone working this name can text it."
      : !numbers.length
        ? "There's no mobile number on this lead to text."
        : null;

  return (
    <div ref={box} data-lead-conversation className="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--panel-border)] px-4 py-2.5 text-xs text-muted-foreground">
        <span>Filter by date:</span>
        {/* The app's own date picker (Nov 2026: the browser's own calendar opened here, unlike everywhere else). */}
        <span className="flex items-center gap-1.5">From
          <span data-conversation-from={from || ""}>
            <DatePicker value={from} max={to || undefined} onChange={setFrom} display="numeric" placeholder="Any day" aria-label="From date" className="w-[10.5rem]" />
          </span>
        </span>
        <span className="flex items-center gap-1.5">To
          <span data-conversation-to={to || ""}>
            <DatePicker value={to} min={from || undefined} onChange={setTo} display="numeric" placeholder="Any day" aria-label="To date" className="w-[10.5rem]" />
          </span>
        </span>
        {from || to ? (
          <button type="button" onClick={() => { setFrom(""); setTo(""); }} className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:text-foreground" data-conversation-clear>
            <X className="size-3.5" /> Clear
          </button>
        ) : null}
        <span className="ml-auto tabular-nums">{shown.length} of {all.length}</span>
      </div>

      <div ref={list} onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
        className="flex max-h-[34rem] min-h-44 flex-col gap-3 overflow-y-auto px-4 py-4" data-conversation-thread aria-live="polite">
        {shown.length ? shown.map((i) => (
          i.kind === "call" ? <CallCard key={i.key} c={i} when={when} onChanged={refresh} />
            : i.kind === "result" ? <ResultCard key={i.key} r={i} when={when} />
              : i.kind === "reminder" ? <ReminderCard key={i.key} m={i} when={when} />
                : <TextBubble key={i.key} t={i} when={when} />
        )) : (
          <div className="m-auto flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
            <MessageSquare className="size-6 opacity-60" />
            {all.length ? "Nothing between those dates." : live ? "No calls or texts with this lead yet." : "No calls with this lead yet."}
          </div>
        )}
      </div>

      {live ? <form ref={form} action={formAction} className="border-t border-[var(--panel-border)] p-3" data-conversation-reply>
        <input type="hidden" name="lead_id" value={leadId} />
        {why ? (
          <p className="flex items-center gap-2 rounded-md border border-[var(--panel-border)] bg-muted/40 px-3 py-2 text-xs text-muted-foreground" data-conversation-off>
            <AlertCircle className="size-3.5 shrink-0" /> {why}
          </p>
        ) : (
          <>
            {problem ? <p role="alert" className="mb-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive" data-conversation-error>{problem}</p> : null}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                {numbers.length > 1 ? (
                  <Select name="to" value={numbers.some((n) => n.digits === toNumber) ? toNumber : numbers[0].digits} onChange={(e) => setToNumber(e.target.value)} aria-label="Text to" className="h-8 text-xs sm:max-w-80" data-conversation-to-number>
                    {numbers.map((n) => <option key={n.digits} value={n.digits}>{formatDial(n.digits)} · {n.label}</option>)}
                  </Select>
                ) : (
                  <input type="hidden" name="to" value={numbers[0].digits} />
                )}
                <Textarea
                  ref={area}
                  name="body"
                  rows={2}
                  maxLength={TEXT_LIMIT}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && body.trim() && !pending) {
                      e.preventDefault();
                      form.current?.requestSubmit();
                    }
                  }}
                  placeholder={`Text ${numbers.length === 1 ? formatDial(numbers[0].digits) : "the contact"}… (Cmd/Ctrl+Enter to send)`}
                  className="max-h-40 min-h-[2.75rem] resize-y"
                  data-conversation-body
                />
              </div>
              <Button type="submit" disabled={pending || !body.trim()} className="sm:self-end" data-conversation-send>
                <Send /> {pending ? "Sending…" : "Send"}
              </Button>
            </div>
            <p className="mt-1 text-[0.7rem] tabular-nums text-muted-foreground">
              {body.length.toLocaleString()} / {TEXT_LIMIT.toLocaleString()}{parts > 1 ? ` · goes as ${parts} texts` : ""} · from Lighthouse&apos;s number; replies come back here.
            </p>
          </>
        )}
      </form> : null}
    </div>
  );
}

/** A call on the Lighthouse phone: which way, how long, how it went, the numbers, and its recording. */
function CallCard({ c, when, onChanged }) {
  const Icon = c.dir === "out" ? PhoneOutgoing : PhoneIncoming;
  return (
    <div className="w-full max-w-xl rounded-xl border border-[var(--panel-border)] bg-background/40 p-3" data-conversation-call={c.dir}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <Icon className={cn("size-3.5 shrink-0 self-center", c.answered ? "text-foreground" : "text-amber-500")} aria-hidden />
          <span className="font-medium">{c.dir === "out" ? "Outgoing call" : "Incoming call"}</span>
          {c.answered ? <span className="text-muted-foreground">· {length(c.seconds)}</span> : null}
          <span className={cn(c.answered ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400")}>· {callStatus(c)}</span>
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{when(c.at)}</span>
      </div>
      <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
        {dial(c.from)} → {dial(c.to)}{c.by ? ` · ${c.by}` : ""}
      </p>
      {c.result ? <CallResult r={c.result} /> : null}
      {c.recording?.clientView ? (
        // A client's people: what their client has of the call (Sean, Dec 2026): its recording, its AI summary, its transcript.
        <ClientCall c={c} />
      ) : c.recording ? (
        c.recording.canPlay ? (
          <div data-conversation-recording>
            <RecordingPlayer src={`/api/phone/recordings/${c.recording.sid}`} seconds={c.recording.seconds} />
            {c.recording.transcript ? <CallTranscript sid={c.recording.sid} transcript={c.recording.transcript} ours={c.by} theirs={c.them} onChanged={onChanged} /> : null}
          </div>
        ) : (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground" data-conversation-recording="private">
            <CircleDot className="size-3.5 text-rose-500" /> Recorded: {c.by ?? "whoever recorded it"} and administrators can play it.
          </p>
        )
      ) : null}
    </div>
  );
}

/**
 * A recorded call as a client's people see it (Sean, Dec 2026): each part their client has: the recording to play,
 * the AI summary, and the transcript to read (behind Show transcript). Nothing to ask for: read only.
 */
function ClientCall({ c }) {
  const [open, setOpen] = useState(false);
  const r = c.recording;
  const lines = r.lines ?? [];
  return (
    <>
      {r.canPlay && r.sid ? <div data-conversation-recording><RecordingPlayer src={`/api/phone/recordings/${r.sid}`} seconds={r.seconds} /></div> : null}
      {r.summary ? (
        <div className="mt-2 rounded-lg border border-[var(--panel-border)] bg-muted/30 px-2.5 py-1.5 text-xs" data-conversation-summary>
          <p className="flex items-center gap-1.5 font-semibold text-foreground"><Sparkles className="size-3.5 text-primary" aria-hidden /> AI summary</p>
          {typeof r.summary === "string" ? <p className="mt-1 whitespace-pre-line text-muted-foreground">{r.summary}</p> : (
            <div className="mt-1 text-muted-foreground">
              {r.summary.overview ? <p className="leading-relaxed">{r.summary.overview}</p> : null}
              {r.summary.points?.length ? <ul className="mt-1 list-disc space-y-0.5 pl-4">{r.summary.points.map((p, i) => <li key={i}>{p}</li>)}</ul> : null}
              {r.summary.next_step ? <p className="mt-1"><span className="font-semibold text-foreground">Next step:</span> {r.summary.next_step}</p> : null}
            </div>
          )}
        </div>
      ) : r.summaryComing ? (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground" data-conversation-summary="coming">
          <Sparkles className="size-3.5 text-primary" aria-hidden /> Its AI summary is being written: look again in a minute.
        </p>
      ) : null}
      {lines.length ? (
        <div className="mt-2" data-conversation-client-transcript>
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-call-transcript-toggle
            className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline">
            <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
            {open ? "Hide transcript" : "Show transcript"}
          </button>
          {open ? <TranscriptLines lines={lines} ours={c.by} theirs={c.them} className="mt-1.5" /> : null}
        </div>
      ) : null}
    </>
  );
}

/** The result a caller logged for a call, its stage and what was said (managers and administrators see the notes). */
function CallResult({ r }) {
  return (
    <div className="mt-2 rounded-lg border border-[var(--panel-border)] bg-muted/30 px-2.5 py-1.5 text-xs" data-call-result={r.id}>
      <p className="flex flex-wrap items-center gap-x-1.5">
        <ClipboardCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="font-semibold text-foreground">{r.result}</span>
        {r.stage ? <span className="text-muted-foreground">· {r.stage}</span> : null}
      </p>
      {r.notes ? <p className="mt-1 whitespace-pre-line text-muted-foreground">{r.notes}</p> : null}
    </div>
  );
}

/** A result logged with no call on the Lighthouse phone to go on (called from another phone). */
function ResultCard({ r, when }) {
  return (
    <div className="w-full max-w-xl rounded-xl border border-[var(--panel-border)] bg-background/40 p-3" data-conversation-result data-call-row>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <PhoneCall className="size-3.5 shrink-0 self-center text-muted-foreground" aria-hidden />
          <span className="font-medium">Call logged</span>
          {r.by ? <span className="text-muted-foreground">· {r.by}</span> : null}
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{when(r.at)}</span>
      </div>
      <CallResult r={r} />
    </div>
  );
}

/** A call-back reminder set on the name: when for, by whom, and its note. */
function ReminderCard({ m, when }) {
  return (
    <div className="w-full max-w-xl rounded-xl border border-dashed border-[var(--panel-border)] p-3" data-conversation-reminder data-reminder-row>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <AlarmClock className="size-3.5 shrink-0 self-center text-primary" aria-hidden />
          <span className="font-medium text-primary">Call-back reminder</span>
          <span className="text-muted-foreground">· {m.sent ? "Sent" : "Set"}{m.by ? ` by ${m.by}` : ""}</span>
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{when(m.at)}</span>
      </div>
      <p className="mt-0.5 text-xs font-medium">For {m.forWhen}</p>
      {m.note ? <p className="mt-0.5 whitespace-pre-line text-xs text-muted-foreground">{m.note}</p> : null}
    </div>
  );
}

/** A text: ours along the left in the brand colour, theirs along the right (as the client's mock-up has it). */
function TextBubble({ t, when }) {
  const out = t.dir === "out";
  const bad = ["failed", "undelivered"].includes(t.status);
  return (
    <div className={cn("w-fit max-w-[min(42rem,85%)] rounded-xl px-3.5 py-2.5", out ? "bg-primary text-primary-foreground" : "ml-auto bg-muted text-foreground")}
      data-conversation-text={t.dir} data-text-status={t.status}>
      <div className={cn("flex items-center gap-1.5 text-[0.7rem]", out ? "text-primary-foreground/75" : "text-muted-foreground")}>
        <MessageSquare className="size-3" aria-hidden />
        <span>{out ? "Outgoing text" : "Incoming text"}</span>
        <span>· {when(t.at)}</span>
      </div>
      <p className="mt-1 whitespace-pre-line break-words text-sm">{t.body || (t.media ? "" : "(empty text)")}</p>
      {t.media ? <p className={cn("mt-1 text-xs", out ? "text-primary-foreground/75" : "text-muted-foreground")}>{t.media} photo{t.media === 1 ? "" : "s"} sent with it (not shown here)</p> : null}
      <p className={cn("mt-1 text-[0.7rem] tabular-nums", out ? "text-primary-foreground/75" : "text-muted-foreground")}>
        {dial(t.from)} → {dial(t.to)}{t.by ? ` · ${t.by}` : ""}{out ? ` · ${TEXT_STATUS[t.status] ?? t.status}` : ""}
      </p>
      {bad && t.error ? (
        <p className="mt-1.5 flex items-start gap-1.5 rounded-md bg-background/90 px-2 py-1 text-xs text-destructive" data-text-error>
          <AlertCircle className="mt-px size-3.5 shrink-0" /> {t.error}
        </p>
      ) : null}
    </div>
  );
}

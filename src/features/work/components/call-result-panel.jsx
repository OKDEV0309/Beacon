"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useNavigationRouter } from "@/components/layout/navigation-progress";
import { toast } from "sonner";
import { PhoneCall, CalendarCheck, CheckCircle2, XCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import StampedTextarea from "@/components/shared/stamped-textarea";
import { Card } from "@/components/ui/card";
import SectionHeader from "@/components/shared/section-header";
import TipLayer from "@/components/shared/tip-layer";
import DatePicker from "@/components/shared/date-picker";
import { Field, Select, formHelpers } from "@/components/ui/field";
import { recordCallResult } from "@/features/work/actions";
import { reach } from "@/lib/reach";
import { CLIENT_NOTE_MAX, APPOINTMENT_TIMES, DURATIONS } from "@/lib/validate";
import { cn } from "@/lib/utils";
import { sendsSheet } from "@/lib/delivery";
import SlotWarning, { useSlotControl } from "@/features/calendar/components/slot-warning";

const EMPTY = { ok: false, data: null, error: null, fieldErrors: null, values: null };

// How the buttons are grouped on the sheet.
const GROUPS = [
  { key: "keep", label: "Stays on my list", test: (r) => r.viable && r.callable },
  { key: "win", label: "Lead or appointment", test: (r) => r.effect === "promote" || r.effect === "appointment" },
  { key: "resolve", label: "Takes it off the list", test: (r) => !r.viable || !r.callable },
];

/**
 * The call result buttons on the right of a lead sheet: the results for the
 * lead's project type, and, when the name has an appointment waiting, the
 * confirmation follow-up. Choosing a result asks for what it needs (each
 * button's own description shows on hover): an appointment its date and
 * time (a Lead or an Appointment its Ultimate X-Date too, kept on the Coverage
 * tab, not asked for here: it is pointed to when missing); one that sends the
 * client the lead sheet, the notes written for them ("Client notes",
 * `clientNote` on file to start from), and no internal call notes beside them (Sean, Dec 2026). Saving
 * moves on to the next name when the sheet was opened from a call list, but for
 * an account manager or administrator (`holdOnWin`) a Lead or an Appointment
 * stays on the sheet (Sean, Nov 2026: to email them about it, which needs it
 * saved, or check it over), and Next name on the call list bar moves on.
 */
export default function CallResultPanel({ leadId, listId, projectType, results, followUp, ultimateXdate = null, renewalHint = null, xdateLabel = "Ultimate X-Date", coverageLabel = "Coverage", clientNote = "", currentAppt = null, timeZone = null, calendarProjectId = null, holdOnWin = false, correction = null }) {
  // The slot being chosen for an appointment is told to the warning under it (taken, or blocked out, on the project's calendar).
  const [slotControl, tellSlot] = useSlotControl();
  const router = useNavigationRouter();
  const [state, setState] = useState(EMPTY);
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState(null);
  const notesRef = useRef(null);
  const detailsRef = useRef(null);
  const { fe, invalid, dv } = formHelpers(state, null);

  const onSheet = useMemo(
    () => results.filter((r) => r.project_type === projectType && r.applies_to === "name"),
    [results, projectType]
  );
  const followUpResults = useMemo(() => {
    if (!followUp) return [];
    const type = followUp.setStage === "dbdev" ? "DBDV" : "APPT";
    // One marked invalid can only be set again (Appointment-Rescheduled, Sean, Nov 2026).
    return results.filter((r) => r.applies_to === "appointment" && r.project_type === type
      && (followUp.invalid ? r.effect === "reschedule" : !["confirm", "not_confirmed"].includes(r.effect) || !followUp.confirmed));
  }, [results, followUp]);
  const picked = [...onSheet, ...followUpResults].find((r) => r.id === chosen) ?? null;
  // The appointment the date fields start from: the one an Appointment moves, or the one Appointment-Rescheduled sets again.
  const shownAppt = picked?.effect === "reschedule" ? followUp?.appt ?? null : currentAppt;
  // What each result does, in the client's words: shown over its button on a short hover.
  const descriptions = useMemo(() => Object.fromEntries(results.map((r) => [r.id, r.action])), [results]);

  // The answer is handled where it is awaited, not in an effect: saving can
  // change the sheet under this panel (a promoted name is no longer the
  // caller's), and the move to the next name must not depend on it staying.
  const submit = (event) => {
    event.preventDefault();
    // The note boxes drop a stamped line left empty as the form is read.
    const form = new FormData(event.currentTarget);
    const hold = holdOnWin && (picked?.effect === "promote" || picked?.effect === "appointment");
    startTransition(async () => {
      const result = await reach(() => recordCallResult(null, form));
      if (!result?.ok) {
        setState(result ?? EMPTY);
        if (result?.error && !result.fieldErrors) toast.error(result.error);
        return;
      }
      const d = result.data;
      const where = picked?.effect === "reschedule"
        ? " — moved to the new day, and the client told"
        : d.rescheduled
        ? " — the appointment is moved, not booked twice"
        : d.promoted
          ? " — promoted to the appointment project"
          : d.appointment_id
            ? " — on the calendar, waiting for QA"
            : "";
      toast.success(`${d.result} saved${where}`);
      setState(EMPTY);
      setChosen(null);
      if (d.listId && hold) router.replace(`/leads/${leadId}?project=${d.listId}&saved=1`, { scroll: false });
      else if (d.listId) router.push(d.next ? `/leads/${d.next}?project=${d.listId}` : `/work/${d.listId}?done=1`);
      else router.refresh();
    });
  };

  // Straight to what the result needs (its first field), or to the notes.
  const choose = (id) => {
    setChosen(id);
    setState(EMPTY);
    requestAnimationFrame(() => {
      const first = detailsRef.current?.querySelector("input:not([type=hidden]), select");
      // A result that tells the client: their notes (Sean, Dec 2026: confirmations went in the internal call notes).
      const clientBox = detailsRef.current?.closest("form")?.querySelector("[data-client-note]");
      (first ?? clientBox ?? notesRef.current)?.focus();
    });
  };

  const needsXdate = (r) => r?.effect === "promote" || r?.effect === "appointment";

  const button = (r) => (
    <button
      key={r.id}
      type="button"
      onClick={() => choose(r.id)}
      aria-pressed={chosen === r.id}
      data-tip={r.id}
      className={cn(
        "cursor-pointer rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition-colors",
        chosen === r.id
          ? "border-primary bg-primary/15 text-primary"
          : "border-[var(--panel-border)] bg-muted/30 hover:border-primary/40 hover:text-primary"
      )}
    >
      {r.name}
    </button>
  );

  return (
    <Card>
      <SectionHeader label="Call Result" icon={PhoneCall} />
      <form onSubmit={submit} noValidate className="space-y-4 p-4">
        <input type="hidden" name="lead_id" value={leadId} />
        <input type="hidden" name="result_id" value={chosen ?? ""} />
        {listId ? <input type="hidden" name="project_id" value={listId} /> : null}

        {followUpResults.length ? (
          <div className="rounded-lg border border-amber-400/40 bg-amber-400/5 p-3" data-follow-up>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <CalendarCheck className="size-3.5" /> Appointment {followUp.when}
              {/* Who it's with, as the client has said (or the project's contact): to name when confirming (Sean, Dec 2026). */}
              {followUp.appt?.repName ? <span className="font-normal text-foreground" data-follow-up-with>· with {followUp.appt.repName}</span> : null}
              {followUp.invalid ? <span className="font-normal text-rose-400" data-follow-up-invalid>· marked invalid</span> : null}
              {followUp.qa === "pending" ? <span className="font-normal text-muted-foreground">· waiting for QA</span> : null}
            </div>
            <TipLayer tips={descriptions} delay={500} className="flex flex-wrap gap-1.5">{followUpResults.map(button)}</TipLayer>
          </div>
        ) : null}

        {onSheet.length ? (
          GROUPS.map((g) => {
            const items = onSheet.filter((r) => g.test(r) && !(g.key === "resolve" && GROUPS[1].test(r)));
            return items.length ? (
              <div key={g.key}>
                <div className="eyebrow mb-1.5">{g.label}</div>
                <TipLayer tips={descriptions} delay={500} className="flex flex-wrap gap-1.5">{items.map(button)}</TipLayer>
              </div>
            ) : null;
          })
        ) : (
          <p className="text-sm text-muted-foreground">This name is not in a project yet, so there are no results to record.</p>
        )}

        {picked ? (
          <div className="space-y-3 border-t border-[var(--panel-border)] pt-4">
            <div ref={detailsRef} className="space-y-3">
              {/* No X-Date box here (Sean, Dec 2026: managers typed the appointment's date into it): the Ultimate
                  X-Date is kept on the Coverage tab, and a Lead or an Appointment without one is pointed there. */}
              {needsXdate(picked) && !ultimateXdate ? (
                <p data-xdate-missing className="rounded-md border border-amber-400/40 bg-amber-400/5 px-3 py-2 text-xs">
                  <span className="font-semibold text-amber-300">No {xdateLabel} on file.</span>{" "}
                  <span className="text-muted-foreground">
                    {renewalHint ? `${renewalHint}. ` : ""}Confirm it with the contact and add it on the {coverageLabel} tab before saving.
                  </span>
                </p>
              ) : null}

              {picked.effect === "appointment" || picked.effect === "reschedule" ? (
                <div className="grid grid-cols-2 gap-3" data-appt-fields={picked.effect}>
                  {/* An appointment already set is moved, not booked twice: it starts from where it stands. */}
                  {shownAppt ? (
                    <p data-current-appt className="col-span-2 rounded-md border border-amber-400/40 bg-amber-400/5 px-3 py-2 text-xs">
                      <span className="font-semibold text-amber-300">{followUp?.invalid && picked.effect === "reschedule" ? "Was set for" : "Set for"} {shownAppt.when}.</span>{" "}
                      <span className="text-muted-foreground">{picked.effect === "reschedule" ? "Choose the new date and time." : "Change the date or time to move it."}</span>
                    </p>
                  ) : null}
                  {/* Full width: the panel is narrow, and the date reads in words. Set from a call, so today or later. */}
                  <Field label="Date" required error={fe("appt_date")} className="col-span-2">
                    <DatePicker name="appt_date" required defaultValue={dv("appt_date", picked.effect === "reschedule" ? "" : currentAppt?.date ?? "")} invalid={invalid("appt_date")} aria-label="Appointment date"
                      min="today" presets={["today", "tomorrow", "nextMonday", "nextWeek"]} marks="appointments" calendarProject={calendarProjectId} future onChange={(date) => tellSlot({ date })} />
                  </Field>
                  <Field label="Time" required error={fe("appt_time")}>
                    <Select name="appt_time" defaultValue={dv("appt_time", picked.effect === "reschedule" ? "" : currentAppt?.time ?? "")} aria-invalid={invalid("appt_time")} onChange={(e) => tellSlot({ time: e.target.value })}>
                      <option value="">Choose a time</option>
                      {APPOINTMENT_TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </Select>
                  </Field>
                  <Field label="Duration" error={fe("duration_min")}>
                    <Select name="duration_min" defaultValue={String(dv("duration_min", String(shownAppt?.duration ?? 30)))} aria-invalid={invalid("duration_min")} onChange={(e) => tellSlot({ duration: Number(e.target.value) })}>
                      {DURATIONS.map((d) => <option key={d} value={d}>{d} minutes</option>)}
                    </Select>
                  </Field>
                  <SlotWarning projectId={calendarProjectId} control={slotControl} initial={picked.effect === "reschedule" ? null : currentAppt} exceptId={shownAppt?.id ?? null} className="col-span-2" />
                  {/* No Meeting with (Sean, Dec 2026): the project's contact until the client names the producer taking it. */}
                </div>
              ) : null}

              {picked.effect === "correct_xdate" ? (
                <Field label="Corrected renewal date" required error={fe("corrected_xdate")}>
                  <DatePicker name="corrected_xdate" required defaultValue={dv("corrected_xdate")} invalid={invalid("corrected_xdate")}
                    aria-label="Corrected renewal date" future />
                </Field>
              ) : null}
              {/* Lead-Corrected pay (Sean, Nov 2026): the lead manager who developed it loses its lead pay, the corrector gets it. */}
              {picked.effect === "correct_xdate" && correction ? (
                correction.developer ? (
                  <p data-correction-developer className="col-span-2 text-xs text-muted-foreground">
                    Developed by <span className="font-medium text-foreground">{correction.developer}</span>: their lead pay for it moves to you.
                  </p>
                ) : (
                  <Field label="Lead manager who developed it" required className="col-span-2" error={fe("lead_manager")}
                    hint="Their lead pay for it moves to you. Check the notes for their name or initials. Nobody: you're paid the project's lead rate (Dec 2026).">
                    <Select name="lead_manager" required defaultValue={dv("lead_manager", "")} aria-invalid={invalid("lead_manager")} data-lead-manager>
                      <option value="" disabled>Choose…</option>
                      {correction.managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      <option value="0">Nobody: not a lead we developed</option>
                    </Select>
                  </Field>
                )
              ) : null}
            </div>

            {sendsSheet(picked) ? (
              <Field label="Client notes" error={fe("client_note")}
                hint={picked.effect === "appointment_invalid" ? "The client is emailed the lead sheet, marked CANCELLED, with these: say why. Earlier notes stay, a trail of what took place."
                  : picked.effect === "reschedule" ? "The client is emailed the lead sheet, marked RESCHEDULED, with the new day and these: say why it moved. Earlier notes stay."
                  : picked.effect === "not_confirmed" ? "The client is emailed the lead sheet, marked NOT CONFIRMED, with these: say what you did (message, text, email) and ask them to call the prospect to confirm before heading out. Earlier notes stay."
                  : picked.effect === "confirm" ? "The client is emailed the lead sheet, marked CONFIRMED, with these: add anything they need to know. Earlier notes stay."
                  : "The client sees these, with the lead sheet. Add to them: earlier ones stay, a trail of what took place."}>
                <StampedTextarea dictation name="client_note" rows={4} maxLength={CLIENT_NOTE_MAX} defaultValue={dv("client_note", clientNote ?? "")} aria-invalid={invalid("client_note")} data-client-note />
              </Field>
            ) : null}

            {/* No internal Call notes beside the Client notes (Sean, Dec 2026: "get rid of the call notes box… it defaults
                to opening up client notes"): what is written with a lead, an appointment, a confirmation or a reschedule
                goes to the client. Internal notes stay on the lead's Notes. */}
            {sendsSheet(picked) ? null : (
              <Field label="Notes" error={fe("notes")} hint="Added to the lead's internal notes.">
                <StampedTextarea dictation ref={notesRef} name="notes" rows={2} maxLength={1000} defaultValue={dv("notes")} aria-invalid={invalid("notes")} />
              </Field>
            )}

            {/* What is missing, all at once, as the old system said it. */}
            {state.error && state.fieldErrors ? (
              <p role="alert" className="text-xs font-medium text-destructive">{state.error}</p>
            ) : null}

            {/* Result names run long ("Save: Lead-Not Shopping"). Save sizes to its
                label and Cancel drops below it when both do not fit; a label too
                long for the whole column wraps inside the button. */}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={pending} className="h-auto min-h-9 min-w-0 shrink grow whitespace-normal py-2 text-left leading-snug">
                {pending ? <Loader2 className="animate-spin" /> : picked.viable && picked.callable ? <CheckCircle2 /> : <XCircle />}
                {pending ? "Saving…" : `Save: ${picked.name}`}
              </Button>
              <Button type="button" variant="outline" onClick={() => setChosen(null)} disabled={pending}>Cancel</Button>
            </div>
          </div>
        ) : null}
      </form>
    </Card>
  );
}

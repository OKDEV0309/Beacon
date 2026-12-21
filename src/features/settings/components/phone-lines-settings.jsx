"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2, PhoneForwarded, RefreshCw, Trash2 } from "lucide-react";
import SectionHeader from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DEFAULT_ATTENDANT_GREETING, KIND_LABEL, LINE_KINDS, lineNumberLabel } from "@/lib/phone-lines";
import { addPhoneLine, addTwilioNumbersAsLocal, removePhoneLine, savePhoneLineSettings, twilioNumbers, updatePhoneLine } from "@/features/settings/phone-lines-actions";

const EMPTY = { ok: false, data: null, error: null, fieldErrors: null, values: null };
const SELECT = "h-9 rounded-md border border-[var(--panel-border)] bg-transparent px-2 text-sm";
const name = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email;

/** People to tick: whom a line rings, or whom the general voicemail goes to. */
function People({ staff, field, chosen = [], label }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-muted-foreground">{label}</legend>
      <div className="flex max-h-32 flex-wrap gap-x-4 gap-y-1 overflow-y-auto text-sm">
        {staff.map((u) => (
          <label key={u.id} className="flex items-center gap-1.5">
            <input type="checkbox" name={field} value={u.id} defaultChecked={chosen.includes(u.id)} className="size-4 accent-[var(--primary)]" />
            {name(u)}{u.phone_ext ? <span className="text-muted-foreground">x{u.phone_ext}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * A managers' line's own greeting and people (Sean, Dec 2026: Signature Marketing says its own, and reaches only Sean
 * and Mike, by extension or by name). Blank, and nobody ticked: the shared greeting and every extension, as before.
 */
function AttendantFields({ staff, line = null }) {
  return (
    <div className="space-y-2" data-line-attendant>
      <label className="block">
        <span className="mb-1 block">Its own greeting, in the AI voice (blank: the managers&apos; line greeting below)</span>
        <input type="hidden" name="greeting_was" value={line?.greeting ?? ""} />
        <textarea name="greeting" rows={3} maxLength={600} defaultValue={line?.greeting ?? ""} data-line-greeting
          placeholder="Say who they reached, then: enter an extension, or the first 3 letters of a last name"
          className="w-full rounded-md border border-[var(--panel-border)] bg-transparent px-3 py-2 text-sm text-foreground" />
      </label>
      <People staff={staff} field="ring" chosen={line?.ring_user_ids ?? []}
        label="Only these people, by extension or by the first 3 letters of their last name; nothing dialed, their voicemail (none ticked: every extension)" />
    </div>
  );
}

/** What a line of this kind asks for beside its label: whom it rings, a managers' line's own greeting, or what it does. */
function KindFields({ kind, staff, line = null }) {
  if (kind === "main") return <People staff={staff} field="ring" chosen={line?.ring_user_ids ?? []} label="Rings (then their voicemail)" />;
  if (kind === "attendant") return <AttendantFields staff={staff} line={line} />;
  return LINE_KINDS.find(([k]) => k === kind)?.[2] ?? null;
}

/** One line: what it is for, its label, whom it rings; saved on its own, or taken off. */
function LineRow({ line, staff }) {
  const [state, action, pending] = useActionState(updatePhoneLine, EMPTY);
  const [kind, setKind] = useState(line.kind);
  const [removing, startRemove] = useTransition();
  useEffect(() => {
    if (state.ok) toast.success(`${lineNumberLabel(line.number)} saved`);
    else if (state.error) toast.error(state.error);
  }, [state, line.number]);
  return (
    <form action={action} className="grid gap-3 border-b border-[var(--panel-border)] px-5 py-4 last:border-0 lg:grid-cols-[11rem_12rem_1fr_auto]" data-phone-line={line.number}>
      <input type="hidden" name="id" value={line.id} />
      <div className="font-semibold tabular-nums">{lineNumberLabel(line.number)}<div className="text-xs font-normal text-muted-foreground">Area code {line.area_code}{line.serves ? `, calls for ${line.serves}` : ""}</div></div>
      <div className="space-y-2">
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className={`${SELECT} w-full`} aria-label="What the line is for">
          {LINE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <Input name="label" defaultValue={line.label ?? ""} maxLength={80} aria-label="Label" />
        <input type="hidden" name="serves_was" value={line.serves ?? ""} />
        {kind === "local" ? <Input name="serves" defaultValue={line.serves ?? ""} maxLength={3} inputMode="numeric" aria-label="Also calls for area code"
          placeholder="Also calls for area code" title="An overlay's line (470) calling for its neighbour (770): Auto picks it for projects there" data-line-serves /> : null}
      </div>
      <div className="min-w-0 text-xs text-muted-foreground">
        <KindFields kind={kind} staff={staff} line={line} />
      </div>
      <div className="flex items-start gap-2">
        <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={removing} aria-label={`Take ${lineNumberLabel(line.number)} off`} title="Take off the list"
          onClick={() => startRemove(async () => {
            const res = await removePhoneLine(line.id);
            if (res?.ok) toast.success(`${lineNumberLabel(line.number)} taken off`);
            else toast.error(res?.error ?? "It could not be taken off.");
          })}>
          <Trash2 className="size-4" />
        </Button>
      </div>
    </form>
  );
}

/**
 * What's in the Twilio account (Sean, Dec 2026: "Where can I pull a list of all of the #s we purchased?"): read from
 * Twilio on asking, each number shown as listed here (and as what) or not, with Add to put it in the Add line row;
 * then any line listed that Twilio doesn't have. Only reads Twilio.
 */
function TwilioNumbers({ onAdd }) {
  const [res, setRes] = useState(null);
  const [checking, startCheck] = useTransition();
  const check = () => startCheck(async () => {
    const r = await twilioNumbers();
    if (r?.ok) setRes(r.data);
    else { setRes(null); toast.error(r?.error ?? "Twilio couldn't be reached."); }
  });
  // All of them at once (Sean, Dec 2026: the ~90 bought for local caller IDs, none of them listed).
  const [adding, startAdding] = useTransition();
  const toAdd = res ? res.numbers.filter((n) => !n.kind && n.voice && !n.main).length : 0;
  const addAll = () => startAdding(async () => {
    const r = await addTwilioNumbersAsLocal();
    if (!r?.ok) { toast.error(r?.error ?? "They couldn't be added."); return; }
    toast.success(`${r.data.added} local caller ID${r.data.added === 1 ? "" : "s"} added: managers can call from ${r.data.added === 1 ? "it" : "them"} now`);
    const again = await twilioNumbers();
    if (again?.ok) setRes(again.data);
  });
  return (
    <div className="border-t border-[var(--panel-border)] px-5 py-4" data-twilio-numbers>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {res ? `${res.numbers.length} number${res.numbers.length === 1 ? "" : "s"} in Twilio, ${res.numbers.filter((n) => !n.kind).length} not listed here.`
            : "See every number in the Twilio account, and which are listed here."}
        </p>
        <Button type="button" size="sm" variant="outline" onClick={check} disabled={checking} data-twilio-check>
          {checking ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {res ? "Check again" : "Numbers in Twilio"}
        </Button>
      </div>
      {toAdd ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm" data-twilio-add-all-row>
          <span>
            {toAdd} number{toAdd === 1 ? "" : "s"} in Twilio {toAdd === 1 ? "isn't" : "aren't"} listed, so managers can&apos;t call from {toAdd === 1 ? "it" : "them"} yet.
            <span className="block text-xs text-muted-foreground">Added as local caller IDs, named by their area&apos;s place. The default number stays as it is.</span>
          </span>
          <Button type="button" size="sm" onClick={addAll} disabled={adding} data-twilio-add-all>
            {adding ? <Loader2 className="size-4 animate-spin" /> : null} Add all {toAdd} as local caller IDs
          </Button>
        </div>
      ) : null}
      {res ? (
        <div className="mt-3 space-y-1">
          {res.numbers.map((n) => (
            <div key={n.number} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-sm odd:bg-muted/30" data-twilio-number={n.number}>
              <span className="w-32 font-semibold tabular-nums">{lineNumberLabel(n.number)}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {n.name && n.name !== n.number ? n.name : ""}
                {n.main ? <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">Calls go out from it by default</span> : null}
                {!n.voice ? <span className="ml-2 text-xs">(no calls)</span> : null}
              </span>
              {n.kind ? <span className="text-xs text-muted-foreground" data-twilio-listed>Listed: {KIND_LABEL[n.kind]}</span>
                : <Button type="button" size="sm" variant="ghost" onClick={() => onAdd(n.number)} data-twilio-add>Add</Button>}
            </div>
          ))}
          {!res.numbers.length ? <p className="text-sm text-muted-foreground">No numbers in the Twilio account yet.</p> : null}
          {res.missing.length ? (
            <p className="pt-2 text-sm text-amber-600 dark:text-amber-400" data-twilio-missing>
              Listed here but not in this Twilio account: {res.missing.map(lineNumberLabel).join(", ")}. Calls can&apos;t come in to or go out from {res.missing.length === 1 ? "it" : "them"}.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Phone Lines (Sean, Nov 2026): the account's Twilio numbers and what each is for: the managers' line (the
 * "insurance office" greeting and extensions), a line that rings chosen people (Signature Marketing: Sean and
 * Mike), and local numbers managers' calls go out from by area code. Then the managers' line's greeting and who
 * gets its general voicemail. Extensions are set on each user (Users → Edit).
 */
export default function PhoneLinesSettings({ lines = [], staff = [], value = {} }) {
  const [added, addAction, adding] = useActionState(addPhoneLine, EMPTY);
  const [saved, saveAction, saving] = useActionState(savePhoneLineSettings, EMPTY);
  const [addKind, setAddKind] = useState("local");
  useEffect(() => {
    if (added.ok) toast.success(`${lineNumberLabel(added.data.number)} added`);
    else if (added.error) toast.error(added.error);
  }, [added]);
  useEffect(() => {
    if (saved.ok) toast.success("Managers' line saved");
    else if (saved.error) toast.error(saved.error);
  }, [saved]);
  const numberRef = useRef(null);
  // A number from Twilio, put in the Add line row to choose what it is for.
  const addFromTwilio = (n) => {
    const box = numberRef.current;
    if (!box) return;
    box.value = lineNumberLabel(n);
    box.scrollIntoView({ block: "center", behavior: "smooth" });
    box.focus();
  };
  const counts = Object.fromEntries(LINE_KINDS.map(([k]) => [k, lines.filter((l) => l.kind === k).length]));
  return (
    <Card data-phone-lines-settings>
      <SectionHeader label="Phone Lines" icon={PhoneForwarded} />
      <p className="px-5 pt-3 text-sm text-muted-foreground">
        The Twilio numbers Lighthouse answers and calls from. Buy or port a number in Twilio first; listed here, Lighthouse
        knows what it is for. {counts.local ? `${counts.local} local caller ID${counts.local === 1 ? "" : "s"}` : "No local caller IDs yet"}
        {" "}· managers&apos; extensions are set on each user.
      </p>

      <div className="mt-3 border-t border-[var(--panel-border)]">
        {lines.length ? lines.map((l) => <LineRow key={`${l.id}|${l.kind}|${l.label}|${l.serves}|${l.greeting ?? ""}|${(l.ring_user_ids ?? []).join(",")}`} line={l} staff={staff} />)
          : <p className="px-5 py-4 text-sm text-muted-foreground" data-no-phone-lines>No lines yet: calls go out from, and come in to, the one Twilio number.</p>}
      </div>

      <TwilioNumbers onAdd={addFromTwilio} />

      <form action={addAction} className="grid gap-3 border-t border-[var(--panel-border)] bg-muted/20 px-5 py-4 lg:grid-cols-[11rem_12rem_1fr_auto]" data-add-phone-line>
        <Input ref={numberRef} name="number" inputMode="tel" aria-label="Number" aria-invalid={Boolean(added.fieldErrors?.number)} />
        <div className="space-y-2">
          <select name="kind" value={addKind} onChange={(e) => setAddKind(e.target.value)} className={`${SELECT} w-full`} aria-label="What the line is for">
            {LINE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <Input name="label" maxLength={80} aria-label="Label" />
          {addKind === "local" ? <Input name="serves" maxLength={3} inputMode="numeric" aria-label="Also calls for area code"
            placeholder="Also calls for area code" title="An overlay's line (470) calling for its neighbour (770): Auto picks it for projects there" /> : null}
        </div>
        <div className="min-w-0 text-xs text-muted-foreground">
          <KindFields kind={addKind} staff={staff} />
        </div>
        <div><Button type="submit" size="sm" disabled={adding}>{adding ? "Adding…" : "Add line"}</Button></div>
      </form>

      <form action={saveAction} className="space-y-3 border-t border-[var(--panel-border)] px-5 py-4" data-attendant-settings>
        <label className="block">
          <span className="mb-1 block text-xs text-muted-foreground">The managers&apos; line says, in the AI voice (blank: the usual greeting)</span>
          <textarea name="attendant_greeting" rows={3} maxLength={600} defaultValue={value.attendant_greeting ?? ""} placeholder={DEFAULT_ATTENDANT_GREETING}
            className="w-full rounded-md border border-[var(--panel-border)] bg-transparent px-3 py-2 text-sm" />
        </label>
        <People staff={staff} field="general" chosen={(value.general_voicemail_users ?? []).map(Number)}
          label="No extension dialed: the general voicemail goes to (none ticked: the administrators)" />
        <Button type="submit" size="sm" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
      </form>
    </Card>
  );
}

"use client";

import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2, CalendarX2, Landmark, MessageSquareText, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, Select, formHelpers } from "@/components/ui/field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import PickList from "@/components/shared/pick-list";
import CustomFieldInput from "@/features/campaign-types/components/custom-field-input";
import { saveProjectInfo, saveProjectInfoByLink } from "@/features/project-info/actions";
import { addCarrierByName } from "@/features/insurance/actions";
import { reach } from "@/lib/reach";
import { MAX_PRODUCERS, MIN_EMPLOYEES_MAX, QUOTE_MIN_TIMES, QUOTE_TIMES, US_STATES, WEEKDAYS } from "@/lib/project-info";
import { cn } from "@/lib/utils";
import { campaignView } from "@/lib/campaign-types";
import { ListChecks } from "lucide-react";
import { DELIVERS } from "@/lib/delivers";

// Insurance's own names, to tell a campaign type's renamed part from one it leaves as it is.
const BASE = campaignView(null);

const EMPTY = { ok: false, data: null, error: null, fieldErrors: null, values: null };
const YN = (v) => (v === true ? "yes" : v === false ? "no" : "");
const EMPLOYEE_SIZES = Array.from({ length: MIN_EMPLOYEES_MAX + 1 }, (_, i) => String(i));
const ROWS = Array.from({ length: MAX_PRODUCERS }, (_, i) => i);
const padProducers = (list) => ROWS.map((i) => ({ first: "", last: "", email: "", leads: false, gets: "both", mobile: "", texts: false, ...(list?.[i] ?? {}) }));

/** A part of the form, boxed and titled. */
function Group({ title, icon: Icon, hint, group, children, view }) {
  // The client's campaign type turns a part off, or names it (Nov 2026).
  if (view?.hidden(`info_sec_${group}`)) return null;
  if (view && group !== "custom" && view.label(`info_sec_${group}`) !== BASE.label(`info_sec_${group}`)) title = view.label(`info_sec_${group}`);
  return (
    <fieldset data-info-group={group} className="grid grid-cols-1 gap-3 rounded-lg border border-[var(--panel-border)] p-3 sm:grid-cols-2">
      <legend className="flex items-center gap-1.5 px-1 text-xs font-semibold"><Icon className="size-3.5 text-primary" aria-hidden /> {title}</legend>
      {hint ? <p className="-mt-1 text-xs text-muted-foreground sm:col-span-2">{hint}</p> : null}
      {children}
    </fieldset>
  );
}

/** A yes/no question with the number that goes with a yes: the fewest employees, autos or covered lives. */
function YesWith({ name, label, value, onChange, countName, countLabel, countDefault, fe, invalid }) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-end" data-yes-with={name}>
      <Field label={label} error={fe(name)}>
        <Select name={name} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid(name)}>
          <option value="">—</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </Select>
      </Field>
      <Field label={countLabel} error={fe(countName)}>
        <Input name={countName} inputMode="numeric" defaultValue={countDefault} maxLength={7} disabled={value !== "yes"} aria-invalid={invalid(countName)} />
      </Field>
    </div>
  );
}

/**
 * The Project Info form (Sean, Oct 2026), asked as the client profile
 * questionnaire asks it: the agent and office and the states they are
 * licensed in; up to five producers, each ticked to get leads by email or
 * not; the carriers they write with and those they can't compete with; the
 * days to avoid for appointments and what qualifies one; and about the
 * agency. Saves with `action`: saveProjectInfo when signed in (`info`
 * names the project), saveProjectInfoByLink with the private link's `token`.
 * `onSaved(data)` after each save. In a `dialog` its fields scroll between
 * the title and the buttons; on a page of its own the buttons stay in view,
 * with `status` beside them.
 */
export default function ProjectInfoForm({ info, carriers: carrierNames = [], action, token = null, onSaved, onCancel, submitLabel = "Save", dialog = false, status = null, addCarriers = false }) {
  // The carriers to pick from, and one added here (Sean, Nov 2026: an administrator adds a carrier not on the
  // Insurance Cos. list without leaving the sheet; it goes on the list, and is picked).
  const [carriers, setCarriers] = useState(carrierNames);
  const addCarrier = addCarriers ? async (typed) => {
    const result = await reach(() => addCarrierByName(typed));
    if (!result.ok) {
      toast.error(result.error);
      return null;
    }
    const added = result.data.name;
    setCarriers((list) => (list.includes(added) ? list : [...list, added].sort((a, b) => a.localeCompare(b))));
    toast.success(result.data.existing ? `${added} was already on the Insurance Cos. list` : `${added} added to the Insurance Cos. list`);
    return added;
  } : null;
  const [state, formAction, pending] = useActionState(action, EMPTY);
  // The form's values as text: yes and no as the selects have them, numbers as typed.
  const record = info ? {
    ...info,
    personal_lines: YN(info.personal_lines), wc_mono: YN(info.wc_mono), auto_mono: YN(info.auto_mono), health_only: YN(info.health_only),
    min_employees: info.min_employees ?? "", wc_min_employees: info.wc_min_employees ?? "", auto_min_autos: info.auto_min_autos ?? "",
    health_min_lives: info.health_min_lives ?? "",
  } : null;
  const { fe, invalid, dv } = formHelpers(state, record);
  const form = useRef(null);
  const handled = useRef(null);
  useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (state?.ok) onSaved?.(state.data);
    else if (state?.error && !state?.fieldErrors) toast.error(state.error);
    // A long form: the first field with a problem is brought into view, wherever Save was pressed.
    else if (state?.fieldErrors) requestAnimationFrame(() => form.current?.querySelector('[aria-invalid="true"]')?.scrollIntoView({ block: "center", behavior: "smooth" }));
  }, [state, onSaved]);

  // Kept as they are chosen, so a save sent back with a problem keeps them.
  const [states, setStates] = useState(info?.states_licensed ?? []);
  const [top, setTop] = useState(info?.top_carriers ?? []);
  const [avoid, setAvoid] = useState(info?.avoid_carriers ?? []);
  const [days, setDays] = useState(info?.avoid_days ?? []);
  const [producers, setProducers] = useState(() => padProducers(info?.producers));
  const [wc, setWc] = useState(YN(info?.wc_mono));
  const [auto, setAuto] = useState(YN(info?.auto_mono));
  const [health, setHealth] = useState(YN(info?.health_only));
  const setProducer = (i, key, v) => setProducers((list) => list.map((p, j) => (j === i ? { ...p, [key]: v } : p)));

  const errors = state?.fieldErrors ? Object.keys(state.fieldErrors).length : 0;
  const state2 = dv("state", "") ?? "";
  const stateOptions = state2 && !US_STATES.includes(state2) ? [state2, ...US_STATES] : US_STATES;
  // Laid out by the client's campaign type (Nov 2026): a part it turns off is not on the form (and is kept as it
  // is when saved); one it renames says its name; the rest keep their questions.
  const view = campaignView(info?.campaign);
  const on = (key) => !view.hidden(key);
  const L = (key, question) => (view.label(key) !== BASE.label(key) ? view.label(key) : question);
  const text = (name, label, { hint, rows = 3 } = {}) => (
    <Field key={name} label={label} hint={hint} error={fe(name)} className="sm:col-span-2">
      <Textarea name={name} rows={rows} maxLength={4000} defaultValue={dv(name) ?? ""} aria-invalid={invalid(name)} />
    </Field>
  );

  const fields = (
    <>
      {errors ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
          {errors === 1 ? "One field needs attention." : `${errors} fields need attention.`}
        </p>
      ) : null}

      <Group view={view} title="Agent & office" icon={Building2} group="agent">
        {on("info_agent") ? (
        <Field label={L("info_agent", "Project agent")} error={fe("contact_name")} className="sm:col-span-2">
          <Input name="contact_name" defaultValue={dv("contact_name") ?? ""} maxLength={80} aria-invalid={invalid("contact_name")} placeholder="The agent taking the appointments" />
        </Field>
        ) : null}
        {on("info_office") ? (<>
        <Field label={L("info_office", "Address")} error={fe("address")} className="sm:col-span-2">
          <Input name="address" defaultValue={dv("address") ?? ""} maxLength={120} aria-invalid={invalid("address")} />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_7rem] gap-3 sm:col-span-2">
          <Field label="City" error={fe("city")}>
            <Input name="city" defaultValue={dv("city") ?? ""} maxLength={60} aria-invalid={invalid("city")} />
          </Field>
          <Field label="ST" error={fe("state")}>
            <Select name="state" defaultValue={state2} aria-invalid={invalid("state")}>
              <option value="">—</option>
              {stateOptions.map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </Field>
          <Field label="ZIP" error={fe("zip")}>
            <Input name="zip" inputMode="numeric" defaultValue={dv("zip") ?? ""} maxLength={10} aria-invalid={invalid("zip")} />
          </Field>
        </div>
        </>) : null}
        <div className="grid grid-cols-1 gap-3 sm:col-span-2 sm:grid-cols-3">
          {on("info_phone") ? (
          <Field label={L("info_phone", "Phone")} error={fe("phone")} hint="Our calls for you come from its area code">
            <Input name="phone" type="tel" inputMode="tel" defaultValue={dv("phone") ?? ""} aria-invalid={invalid("phone")} />
          </Field>
          ) : null}
          {on("info_mobile") ? (
          <Field label={L("info_mobile", "Mobile")} error={fe("agent_mobile")}>
            <Input name="agent_mobile" type="tel" inputMode="tel" defaultValue={dv("agent_mobile") ?? ""} aria-invalid={invalid("agent_mobile")} />
          </Field>
          ) : null}
          {on("info_email") ? (
          <Field label={L("info_email", "Agent email")} error={fe("agent_email")}>
            <Input name="agent_email" type="email" data-validate="mailbox" defaultValue={dv("agent_email") ?? ""} maxLength={254} aria-invalid={invalid("agent_email")} />
          </Field>
          ) : null}
        </div>
        {on("info_states") ? (
        <Field label={L("info_states", "States licensed")} error={fe("states_licensed")} className="sm:col-span-2">
          <PickList name="states_licensed" label={L("info_states", "States licensed")} options={US_STATES} value={states} onChange={setStates} sorted columns placeholder="Add a state…" empty="No states chosen yet" />
        </Field>
        ) : null}
      </Group>

      <Group view={view} title="Producers taking appointments" icon={Users} group="producers"
        hint="Up to five. Tick Leads by email for each producer who should be sent every lead and appointment, and Texts for a text to their mobile as an appointment is set, confirmed or rescheduled.">
        <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)_11.5rem] gap-2 text-[0.7rem] font-medium text-muted-foreground sm:col-span-2 sm:grid" aria-hidden>
          <span>First name</span><span>Last name</span><span>Email</span><span>Emailed</span>
        </div>
        {producers.map((p, i) => {
          const n = i + 1;
          return (
            <div key={n} data-producer={n} className="grid grid-cols-2 gap-2 border-t border-[var(--panel-border)] pt-2 first-of-type:border-t-0 sm:col-span-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)_11.5rem] sm:items-start sm:border-t-0 sm:pt-0">
              <Input name={`producer_first_${n}`} value={p.first} onChange={(e) => setProducer(i, "first", e.target.value)} maxLength={40}
                placeholder="First name" aria-label={`Producer ${n}: first name`} aria-invalid={invalid(`producer_first_${n}`)} />
              <Input name={`producer_last_${n}`} value={p.last} onChange={(e) => setProducer(i, "last", e.target.value)} maxLength={40}
                placeholder="Last name" aria-label={`Producer ${n}: last name`} aria-invalid={invalid(`producer_last_${n}`)} />
              <div className="col-span-2 sm:col-span-1">
                <Input name={`producer_email_${n}`} type="email" data-validate="mailbox" value={p.email} onChange={(e) => setProducer(i, "email", e.target.value)} maxLength={254}
                  placeholder="Email" aria-label={`Producer ${n}: email`} aria-invalid={invalid(`producer_email_${n}`)} />
                {fe(`producer_email_${n}`) ? <p role="alert" className="mt-1 text-[0.7rem] font-medium text-destructive">{fe(`producer_email_${n}`)}</p> : null}
              </div>
              <div className="col-span-2 flex h-9 items-center gap-2 sm:col-span-1">
                <label className="relative flex cursor-pointer items-center gap-2 whitespace-nowrap text-xs">
                  <input type="checkbox" checked={p.leads} onChange={(e) => setProducer(i, "leads", e.target.checked)} className="size-4 accent-[var(--primary)]"
                    aria-label={`Producer ${n}: send them leads and appointments by email`} />
                  <span className={p.leads ? "sr-only" : "sm:sr-only"}>Send them leads by email</span>
                  {p.leads ? null : <span aria-hidden className="hidden sm:inline">By email</span>}
                </label>
                {/* Which (Sean, Dec 2026: "some clients only want their producers to get leads and not the appts"). */}
                {p.leads ? (
                  <select value={p.gets ?? "both"} onChange={(e) => setProducer(i, "gets", e.target.value)} data-producer-gets
                    aria-label={`Producer ${n}: which to email them`}
                    className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background/60 px-1.5 text-xs">
                    {DELIVERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                ) : null}
              </div>
              <input type="hidden" name={`producer_leads_${n}`} value={p.leads ? "on" : ""} />
              <input type="hidden" name={`producer_gets_${n}`} value={p.gets ?? "both"} />
              {/* Texts as an appointment is set, confirmed or rescheduled (Sean, Nov 2026). */}
              <div className="col-span-2">
                <Input name={`producer_mobile_${n}`} type="tel" inputMode="tel" value={p.mobile} onChange={(e) => setProducer(i, "mobile", e.target.value)} maxLength={20}
                  placeholder="Mobile, for texts" aria-label={`Producer ${n}: mobile`} aria-invalid={invalid(`producer_mobile_${n}`)} />
                {fe(`producer_mobile_${n}`) ? <p role="alert" className="mt-1 text-[0.7rem] font-medium text-destructive">{fe(`producer_mobile_${n}`)}</p> : null}
              </div>
              <label className="col-span-2 flex h-9 cursor-pointer items-center gap-2 text-xs">
                <input type="checkbox" data-producer-texts checked={p.texts} onChange={(e) => setProducer(i, "texts", e.target.checked)} className="size-4 accent-[var(--primary)]"
                  aria-label={`Producer ${n}: text them new, confirmed and rescheduled appointments`} />
                <span>Texts: new, confirmed &amp; rescheduled appointments</span>
              </label>
              <input type="hidden" name={`producer_texts_${n}`} value={p.texts ? "on" : ""} />
            </div>
          );
        })}
      </Group>

      <Group view={view} title="Carriers" icon={Landmark} group="carriers"
        hint={addCarriers ? "Pick each one from the drop-down, or open the Check list to tick several at once. One not on the list: New carrier adds it to the Insurance Cos. list and picks it."
          : carriers.length ? "Pick each one from the drop-down, or open the Check list to tick several at once." : "The carrier list is empty: an administrator loads it under Insurance Cos."}>
        {on("info_top_carriers") ? (
        <Field label={L("info_top_carriers", "Top carriers you will use")} error={fe("top_carriers")} className="sm:col-span-2">
          <PickList name="top_carriers" label={L("info_top_carriers", "Top carriers you will use")} options={carriers} value={top} onChange={setTop} placeholder="Add a carrier…" invalid={invalid("top_carriers")}
            onAddNew={addCarrier} addLabel="carrier" />
        </Field>
        ) : null}
        {on("info_avoid_carriers") ? (
        <Field label={L("info_avoid_carriers", "Carriers you can't compete with")} error={fe("avoid_carriers")} className="sm:col-span-2">
          <PickList name="avoid_carriers" label={L("info_avoid_carriers", "Carriers you can't compete with")} options={carriers} value={avoid} onChange={setAvoid} placeholder="Add a carrier…" invalid={invalid("avoid_carriers")}
            onAddNew={addCarrier} addLabel="carrier" />
        </Field>
        ) : null}
      </Group>

      <Group view={view} title="Appointments" icon={CalendarX2} group="appointments">
        {on("info_avoid_days") ? (
        <Field label={L("info_avoid_days", "Days to avoid for appointments")} className="sm:col-span-2"
          hint="Blocked out on the project's calendar every week, so no appointments are set on them.">
          <div role="group" aria-label="Days to avoid for appointments" className="flex flex-wrap gap-1.5" data-avoid-days>
            {WEEKDAYS.map(([d, short, long]) => {
              const on = days.includes(d);
              return (
                // Relative: the hidden checkbox is placed in it, not in the dialog, which would then scroll as a whole.
                <label key={d} title={long} data-day={short} className={cn(
                  "relative flex h-8 min-w-12 cursor-pointer select-none items-center justify-center rounded-md border px-2.5 text-xs font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40",
                  on ? "border-amber-400/60 bg-amber-400/15 text-amber-600 dark:text-amber-300" : "border-input text-muted-foreground hover:border-primary/40 hover:text-foreground"
                )}>
                  <input type="checkbox" name="avoid_days" value={d} checked={on} aria-label={long}
                    onChange={() => setDays((list) => (list.includes(d) ? list.filter((x) => x !== d) : [...list, d]))} className="sr-only" />
                  {short}
                </label>
              );
            })}
          </div>
        </Field>
        ) : null}
        {on("info_personal_lines") ? (
        <Field label={L("info_personal_lines", "Will you take appointments for personal home/auto?")} error={fe("personal_lines")} className="sm:col-span-2">
          <Select name="personal_lines" defaultValue={dv("personal_lines", "") ?? ""} aria-invalid={invalid("personal_lines")}>
            <option value="">—</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </Select>
        </Field>
        ) : null}
        {on("info_min_employees") ? (
        <Field label={L("info_min_employees", "Minimum employee size that will qualify")} error={fe("min_employees")} className="sm:col-span-2">
          <Select name="min_employees" defaultValue={String(dv("min_employees", "") ?? "")} aria-invalid={invalid("min_employees")}>
            <option value="">—</option>
            {EMPLOYEE_SIZES.map((v) => <option key={v} value={v}>{v}</option>)}
          </Select>
        </Field>
        ) : null}
        {on("info_quote_time") ? (
        <Field label={L("info_quote_time", "Typical time desired to put a quote together")} error={fe("quote_time")}>
          <Select name="quote_time" defaultValue={dv("quote_time", "") ?? ""} aria-invalid={invalid("quote_time")}>
            <option value="">—</option>
            {QUOTE_TIMES.map((v) => <option key={v} value={v}>{v}</option>)}
          </Select>
        </Field>
        ) : null}
        {on("info_quote_min_time") ? (
        <Field label={L("info_quote_min_time", "Minimum time needed to quote")} error={fe("quote_min_time")}>
          <Select name="quote_min_time" defaultValue={dv("quote_min_time", "") ?? ""} aria-invalid={invalid("quote_min_time")}>
            <option value="">—</option>
            {QUOTE_MIN_TIMES.map((v) => <option key={v} value={v}>{v}</option>)}
          </Select>
        </Field>
        ) : null}
        {on("info_wc_mono") ? <YesWith name="wc_mono" label={L("info_wc_mono", "Will you take a mono-line appointment to only quote Work Comp?")} value={wc} onChange={setWc}
          countName="wc_min_employees" countLabel="Minimum # of employees" countDefault={dv("wc_min_employees") ?? ""} fe={fe} invalid={invalid} /> : null}
        {on("info_auto_mono") ? <YesWith name="auto_mono" label={L("info_auto_mono", "Will you take a mono-line appointment to only quote Commercial Auto?")} value={auto} onChange={setAuto}
          countName="auto_min_autos" countLabel="Minimum # of autos" countDefault={dv("auto_min_autos") ?? ""} fe={fe} invalid={invalid} /> : null}
        {on("info_health_only") ? <YesWith name="health_only" label={L("info_health_only", "Do you provide Group Health, and take appointments for just health insurance?")} value={health} onChange={setHealth}
          countName="health_min_lives" countLabel="Minimum # of covered lives" countDefault={dv("health_min_lives") ?? ""} fe={fe} invalid={invalid} /> : null}
      </Group>

      <Group view={view} title="About the agency" icon={MessageSquareText} group="about">
        {on("info_special_programs") && text("special_programs", L("info_special_programs", "Special programs or services that you offer"), { hint: "A brief overview of your agency: years in business, the types of business you specialize in, references, etc.", rows: 4 })}
        {on("info_value_added") && text("value_added", L("info_value_added", "Any value-added services that set you apart from your competitors?"))}
        {on("info_exclusive_program") && text("exclusive_program", L("info_exclusive_program", "Do you have an exclusive program for the industries we are targeting for you?"))}
        {on("info_industry_notes") && text("industry_notes", L("info_industry_notes", "Going by the SIC codes you targeted, is anything specific going on in the industry?"), { hint: "Rate increases, carriers pulling out, downgraded carrier ratings, etc." })}
      </Group>

      {/* The campaign type's own questions (Nov 2026). */}
      {view.infoCustom.length ? (
        <Group view={view} title={view.name} icon={ListChecks} group="custom">
          {view.infoCustom.map((f) => {
            const name = `info_custom.${f.id}`;
            const was = state?.values && name in state.values ? state.values[name] : info?.custom?.[f.id];
            return (
              <Field key={f.id} label={f.label} error={fe(name)} className={f.type === "text" || f.type === "multi" ? "sm:col-span-2" : undefined}>
                <CustomFieldInput field={f} name={name} value={was} invalid={invalid(name)} data={{ "data-info-custom": f.id }} />
              </Field>
            );
          })}
        </Group>
      ) : null}
    </>
  );

  const buttons = (
    <>
      {onCancel ? <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button> : null}
      <Button type="submit" disabled={pending} data-save-project-info>{pending ? "Saving…" : submitLabel}</Button>
    </>
  );

  return (
    <form ref={form} action={formAction} noValidate data-project-info-form className={dialog ? "flex min-h-0 flex-1 flex-col gap-4" : "space-y-4"}>
      {token ? <input type="hidden" name="token" value={token} /> : <input type="hidden" name="project_id" value={info?.project_id ?? ""} />}
      {dialog ? (
        <>
          {/* One scroll bar: the fields scroll, the title and the buttons stay put. */}
          <div className="-mr-1 min-h-0 space-y-4 overflow-y-auto pr-1">{fields}</div>
          <DialogFooter>{buttons}</DialogFooter>
        </>
      ) : (
        <>
          {fields}
          <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--panel-border)] bg-background/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
            {status ? <div className="mr-auto min-w-0 text-xs">{status}</div> : null}
            {buttons}
          </div>
        </>
      )}
    </form>
  );
}

/**
 * Project Info to change, in a dialog: an administrator's from a project or
 * a lead sheet, a client's from their own Project Info page. `trigger`: the
 * button that opens it.
 */
export function ProjectInfoDialog({ info, carriers, trigger, addCarriers = false }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const saved = useCallback(() => {
    toast.success("Project Info saved");
    setOpen(false);
    router.refresh();
  }, [router]);
  const about = [info.client_name, info.project_name].filter(Boolean).join(" · ");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-3xl overflow-y-hidden">
        <DialogHeader>
          <DialogTitle>Project Info</DialogTitle>
          <DialogDescription>
            {about}{info.shared_with?.length ? ` · also used by ${info.shared_with.join(", ")}` : ""}
          </DialogDescription>
        </DialogHeader>
        <ProjectInfoForm info={info} carriers={carriers} action={saveProjectInfo} onSaved={saved} onCancel={() => setOpen(false)} dialog addCarriers={addCarriers} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Project Info from the private link (app/client-profile/[token]): the whole
 * form on a page of its own, saved as often as the client likes while the
 * link is good, each save said beside the button.
 */
export function LinkInfoForm({ info, carriers, token }) {
  const [savedAt, setSavedAt] = useState(null);
  const saved = useCallback((data) => {
    toast.success("Thank you: your Project Info is saved");
    setSavedAt(data?.savedAt ?? new Date().toISOString());
  }, []);
  return (
    <ProjectInfoForm info={info} carriers={carriers} action={saveProjectInfoByLink} token={token} onSaved={saved} submitLabel="Save Project Info"
      status={savedAt ? (
        <span role="status" data-info-saved className="font-medium text-emerald-600 dark:text-emerald-400">
          Saved at {new Date(savedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. You can keep making changes.
        </span>
      ) : null} />
  );
}

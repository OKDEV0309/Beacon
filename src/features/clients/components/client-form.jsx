"use client";

import { useActionState, useEffect, useState } from "react";
import { useNavigationRouter } from "@/components/layout/navigation-progress";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Select, formHelpers } from "@/components/ui/field";
import DatePicker from "@/components/shared/date-picker";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { saveCompany } from "@/features/clients/actions";
import SelectFields from "@/features/clients/components/select-fields";
import { clientSlug } from "@/lib/format";

const EMPTY = { ok: false, data: null, error: null, fieldErrors: null, values: null };

/**
 * Add a client (an agency account) or change one: its name, primary
 * contact, phone, email, address and website, and whether it is active.
 * Its projects and its users are added after it, on Projects and on Users &
 * Access. `client`: the companies row to edit; none for a new one.
 * `groups`: the insurance companies ([{ id, name }]) its Agency Group is
 * chosen from: the national carrier group it belongs to, for reports.
 * `zones`: the time zones ([{ id, name }]) it can be in. Its start and end
 * dates and its status (Active, Paused, Completed) show on the Clients list.
 * `reps`: the administrators and managers ([{ id, name, role, canRep }]): those
 * with canRep can be its Sales Rep (Sean, Oct and Dec 2026), and all can hear about it: those ticked get the
 * notifications about the client and its projects, by notification or by
 * email too; with nobody ticked, its Sales Rep does.
 */
export default function ClientForm({ client, groups = [], zones = [], reps = [], selectTerms = [], canSelect = false, today = null, campaignTypes = [], callFeatures = false, hasMobile = false }) {
  // Mobile (Sean, Dec 2026): once the database has it (a client's row shows it, or the page says so).
  const mobileField = hasMobile || Boolean(client && "mobile" in client);
  const isEdit = Boolean(client?.id);
  const router = useNavigationRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(saveCompany, EMPTY);
  const { fe, invalid, dv } = formHelpers(state, client ?? { status: "active" });
  const problem = state?.error && !state?.fieldErrors ? state.error : null;
  // Who hears about it, as the form has it: { [userId]: "notification" | "email" }.
  const saved = Object.fromEntries((client?.watchers ?? []).map((w) => [w.id, w.email ? "email" : "notification"]));
  const [watch, setWatch] = useState(saved);
  const [rep, setRep] = useState(String(client?.sales_rep_id ?? ""));
  useEffect(() => {
    if (!open) return;
    setWatch(saved);
    setRep(String(client?.sales_rep_id ?? ""));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const nobody = Object.keys(watch).length === 0;

  useEffect(() => {
    if (!state?.ok) return;
    toast.success(isEdit ? "Client updated" : "Client added: now add its projects and users");
    setOpen(false);
    // A client's page lives at its name: follow a new name there.
    const name = state.data?.name;
    if (isEdit && name && name !== client.name) router.replace(`/clients/${clientSlug(name)}`);
    else router.refresh();
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {isEdit ? <Button size="sm" variant="outline" data-edit-client><Pencil /> Edit</Button>
          : <Button size="sm" data-new-client><Plus /> New client</Button>}
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit ${client.name}` : "New client"}</DialogTitle>
          <DialogDescription>
            {isEdit ? "The agency account's details." : "The agency account. Add its projects on Projects, and its people on Users & Access, once it is here."}
          </DialogDescription>
        </DialogHeader>
        <form action={formAction} noValidate className="flex flex-col gap-4" data-client-form>
          {isEdit ? <input type="hidden" name="id" value={client.id} /> : null}
          {problem ? <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{problem}</p> : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Client name" required error={fe("name")} className="sm:col-span-2">
              <Input name="name" defaultValue={dv("name")} maxLength={120} autoFocus aria-invalid={invalid("name")} />
            </Field>
            <Field label="Primary contact" error={fe("contact_name")}>
              <Input name="contact_name" defaultValue={dv("contact_name")} maxLength={80} aria-invalid={invalid("contact_name")} />
            </Field>
            <Field label="Title" error={fe("contact_title")}>
              <Input name="contact_title" defaultValue={dv("contact_title")} maxLength={60} aria-invalid={invalid("contact_title")} />
            </Field>
            <Field label="Agency Group" error={fe("agency_group_id")} className="sm:col-span-2"
              hint={groups.length ? "The national carrier group this client is part of, from Insurance Cos. Reports can be filtered by it." : "Add insurance companies under Insurance Cos. to choose one here."}>
              <Select name="agency_group_id" defaultValue={dv("agency_group_id", "") ?? ""} aria-invalid={invalid("agency_group_id")} data-agency-group>
                <option value="">None</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            </Field>
            {/* Its leads' layout (Sean, Nov 2026: Campaign Types, from Settings); none is Insurance. */}
            {campaignTypes.length ? (
              <Field label="Campaign type" error={fe("campaign_type_id")} className="sm:col-span-2" hint="How its leads are laid out. Build campaign types in Settings.">
                <Select name="campaign_type_id" defaultValue={String(dv("campaign_type_id", "") ?? "")} aria-invalid={invalid("campaign_type_id")} data-campaign-type-select>
                  <option value="">Insurance</option>
                  {campaignTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>
              </Field>
            ) : null}
            <Field label="Phone" error={fe("phone")}>
              <Input name="phone" type="tel" defaultValue={dv("phone")} aria-invalid={invalid("phone")} />
            </Field>
            {mobileField ? (
              <Field label="Mobile" error={fe("mobile")}>
                <Input name="mobile" type="tel" defaultValue={dv("mobile")} aria-invalid={invalid("mobile")} data-client-mobile />
              </Field>
            ) : null}
            <Field label="Email" error={fe("email")}>
              <Input name="email" type="email" defaultValue={dv("email")} maxLength={120} aria-invalid={invalid("email")} />
            </Field>
            <Field label="Address" error={fe("address")} className="sm:col-span-2">
              <Input name="address" defaultValue={dv("address")} maxLength={120} aria-invalid={invalid("address")} />
            </Field>
            <div className="grid grid-cols-[1fr_5rem_7rem] gap-3 sm:col-span-2">
              <Field label="City" error={fe("city")}>
                <Input name="city" defaultValue={dv("city")} maxLength={60} aria-invalid={invalid("city")} />
              </Field>
              <Field label="State" error={fe("state")}>
                <Input name="state" defaultValue={dv("state")} maxLength={2} aria-invalid={invalid("state")} />
              </Field>
              <Field label="ZIP" error={fe("zip")}>
                <Input name="zip" defaultValue={dv("zip")} maxLength={10} inputMode="numeric" autoComplete="postal-code" aria-invalid={invalid("zip")} />
              </Field>
            </div>
            <Field label="Website" error={fe("website")}>
              <Input name="website" defaultValue={dv("website")} maxLength={120} inputMode="url" aria-invalid={invalid("website")} />
            </Field>
            <Field label="Time zone" error={fe("timezone_id")}>
              <Select name="timezone_id" defaultValue={dv("timezone_id", "") ?? ""} aria-invalid={invalid("timezone_id")}>
                <option value="">Not set</option>
                {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
              </Select>
            </Field>
            {/* When the client started with us (Sean, Nov 2026); Signature Select's terms are below. */}
            <Field label="Client since" error={fe("subscription_start")}>
              <DatePicker name="subscription_start" defaultValue={dv("subscription_start")} invalid={invalid("subscription_start")} aria-label="Client since" presets={["today"]} />
            </Field>
            {/* Who owns the client, and so all its projects (Sean, Oct 2026). */}
            <Field label="Sales Rep" error={fe("sales_rep_id")} className="sm:col-span-2">
              <Select name="sales_rep_id" value={rep} onChange={(e) => setRep(e.target.value)} aria-invalid={invalid("sales_rep_id")} data-sales-rep>
                <option value="">Not set</option>
                {/* Administrators and the managers ticked Sales Rep (Sean, Dec 2026), and whoever it is now. */}
                {reps.filter((r) => r.canRep !== false || String(r.id) === rep).map((r) => <option key={r.id} value={r.id}>{r.name} · {r.role}</option>)}
              </Select>
            </Field>
            <Field label="Status" error={fe("status")} className="sm:col-span-2">
              <Select name="status" defaultValue={dv("status", "active")}>
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="completed">Completed</option>
              </Select>
            </Field>
            {/* What its people see of the calls on its leads (Sean, Dec 2026): each part on or off, for what they pay for. */}
            {/* A new client starts with none of them (Dec 2026), unless ticked here. */}
            {(isEdit ? "call_summaries" in client : callFeatures) ? (
              <fieldset className="rounded-lg border border-[var(--panel-border)] p-3 sm:col-span-2" data-client-call-features>
                <legend className="px-1 text-xs font-medium">Call features for this client&apos;s people</legend>
                <input type="hidden" name="call_features_shown" value="1" />
                <p className="mb-2 text-xs text-muted-foreground">On a lead&apos;s Conversation, for every project and user of this client.</p>
                <div className="flex flex-wrap gap-x-5 gap-y-1.5">
                  {[["call_summaries", "AI summary"], ["call_transcripts", "Transcripts"], ["call_recordings", "Recordings"]].map(([name, label]) => (
                    <label key={name} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name={name} value="1" defaultChecked={Boolean(client?.[name])} className="size-4 accent-[var(--primary)]" data-call-feature={name} />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            {canSelect && today ? <SelectFields terms={selectTerms} today={today} open={open} fe={fe} invalid={invalid} /> : null}
          </div>
          {reps.length ? (
            <fieldset className="rounded-lg border border-[var(--panel-border)] p-3" data-client-watchers>
              <legend className="px-1 text-xs font-medium">Notifications about this client and its projects</legend>
              <input type="hidden" name="watchers_shown" value="1" />
              <p className="mb-2 text-xs text-muted-foreground">
                {nobody ? "Nobody ticked: the Sales Rep gets them, as notifications." : "Those ticked get them: new appointments, the client's appointment updates, feedback and files they add."}
              </p>
              <ul className="space-y-1.5">
                {reps.map((r) => {
                  const on = r.id in watch;
                  return (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2" data-watcher={r.id}>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" name="watch" value={r.id} checked={on} className="size-4 accent-[var(--primary)]"
                          onChange={(e) => setWatch((w) => {
                            const next = { ...w };
                            if (e.target.checked) next[r.id] = "notification";
                            else delete next[r.id];
                            return next;
                          })} />
                        {r.name}
                        <span className="text-xs text-muted-foreground">{r.role}{String(r.id) === rep ? " · Sales Rep" : ""}</span>
                      </label>
                      {on ? (
                        <Select name={`watch_by_${r.id}`} value={watch[r.id]} onChange={(e) => setWatch((w) => ({ ...w, [r.id]: e.target.value }))}
                          className="h-8 w-auto text-xs" aria-label={`How ${r.name} hears of it`} data-watch-by={r.id}>
                          <option value="notification">Notification</option>
                          <option value="email">Notification + email</option>
                        </Select>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving…" : isEdit ? "Save changes" : "Add client"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

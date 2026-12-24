"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck2, Loader2, Plus, Receipt, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import Link from "@/components/shared/intent-link";
import SectionHeader from "@/components/shared/section-header";
import ToneBadge from "@/components/shared/tone-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { invoiceName, invoicePayload, invoiceTotal, lineAmount, syncCounts } from "@/lib/invoice";
import { usd } from "@/lib/funding";
import { saveInvoice } from "../invoice-actions";

let seq = 0;
const newKey = (p) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const fmtDay = (iso) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
};
const label = "mb-1 block text-xs font-medium text-muted-foreground";

/**
 * Making or changing an invoice (Sean, Dec 2026): its dates, its lines (the leads and appointments as many as are
 * ticked, at the project's rates; fees and credits added; any price changed), the appointments and leads on it (ticked
 * to bill; one added by hand, as from the Match Tool), whether the leads are listed by name, and a note.
 */
export default function InvoiceEditor({ initial, project, quick, cancelHref }) {
  const router = useRouter();
  const [inv, setInv] = useState(initial);
  const [pending, start] = useTransition();
  const lines = useMemo(() => syncCounts(inv.lines, inv.items), [inv.lines, inv.items]);
  const total = invoiceTotal(lines);
  const set = (patch) => setInv((v) => ({ ...v, ...patch }));
  const setLine = (key, patch) => setInv((v) => ({ ...v, lines: v.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const setItem = (key, patch) => setInv((v) => ({ ...v, items: v.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) }));
  const addLine = (l) => setInv((v) => ({ ...v, lines: [...v.lines, { key: newKey("x"), label: l.label, qty: l.credit ? -1 : 1, rate: l.rate ?? 0 }] }));
  const appts = inv.items.filter((i) => i.kind === "appointment");
  const leads = inv.items.filter((i) => i.kind === "lead");

  const save = () => start(async () => {
    const res = await saveInvoice(invoicePayload({ ...inv, lines }));
    if (!res?.ok) { toast.error(res?.error ?? "Couldn't save the invoice."); return; }
    toast.success(`${invoiceName(res.data.number)} saved.`);
    router.push(`/billing/invoices/${res.data.id}`);
  });

  return (
    <div className="space-y-4" data-invoice-editor>
      <Card>
        <SectionHeader label={`${invoiceName(inv.number)} · ${project.client?.name ?? "—"} · ${project.name}`} icon={Receipt} />
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-3">
          <label className="text-sm"><span className={label}>Invoice date</span>
            <Input type="date" value={inv.invoiceDate ?? ""} onChange={(e) => set({ invoiceDate: e.target.value })} data-invoice-date /></label>
          <label className="text-sm"><span className={label}>Due date</span>
            <Input type="date" value={inv.dueDate ?? ""} onChange={(e) => set({ dueDate: e.target.value })} data-invoice-due /></label>
          <div className="text-sm"><span className={label}>Days billed</span>
            <p className="py-1.5" data-invoice-days>{inv.from && inv.to ? `${fmtDay(inv.from)} – ${fmtDay(inv.to)}` : inv.paymentId ? "An installment" : "—"}</p></div>
        </div>
      </Card>

      <Card data-invoice-lines>
        <SectionHeader label={`Lines · ${usd(total)}`} icon={Receipt} />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-[var(--panel-border)] text-[0.62rem] font-bold uppercase tracking-[0.12em] text-muted-foreground">
              <tr><th className="px-4 py-2 text-left">Description</th><th className="w-28 px-2 py-2 text-right">Qty</th><th className="w-36 px-2 py-2 text-right">Rate</th>
                <th className="w-32 px-2 py-2 text-right">Amount</th><th className="w-10" /></tr>
            </thead>
            <tbody className="divide-y divide-[var(--panel-border)]">
              {lines.map((l) => {
                const counted = l.key === "leads" || l.key === "appts";
                return (
                  <tr key={l.key} data-invoice-line={l.key}>
                    <td className="px-4 py-1.5"><Input value={l.label} maxLength={200} onChange={(e) => setLine(l.key, { label: e.target.value })} aria-label="Description" placeholder="Description" /></td>
                    <td className="px-2 py-1.5">
                      {counted ? <p className="pr-3 text-right tabular-nums" title="As many as are ticked below" data-invoice-qty>{l.qty}</p>
                        : <Input type="number" step="any" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} className="text-right" aria-label="Quantity" data-invoice-qty />}
                    </td>
                    <td className="px-2 py-1.5"><Input type="number" step="0.01" value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })} className="text-right" aria-label="Rate" data-invoice-rate /></td>
                    <td className="px-2 py-1.5 text-right tabular-nums" data-invoice-amount>{usd(lineAmount(l))}</td>
                    <td className="px-1 py-1.5">
                      <button type="button" onClick={() => set({ lines: inv.lines.filter((x) => x.key !== l.key) })} aria-label={`Remove ${l.label || "line"}`}
                        className="rounded p-1 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-500"><Trash2 className="size-4" /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t-2 border-[var(--panel-border)] font-semibold">
              <tr><td className="px-4 py-2" colSpan={3}>Total</td><td className="px-2 py-2 text-right tabular-nums" data-invoice-total>{usd(total)}</td><td /></tr>
            </tfoot>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--panel-border)] px-5 py-3">
          <span className="text-xs text-muted-foreground">Add:</span>
          {quick.map((q) => (
            <Button key={q.key} type="button" size="sm" variant="outline" onClick={() => addLine(q)} data-invoice-add={q.key}>
              <Plus /> {q.label}{q.rate ? ` ${usd(q.rate)}` : ""}
            </Button>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => addLine({ label: "" })} data-invoice-add="blank"><Plus /> Line</Button>
        </div>
      </Card>

      {inv.paymentId && !appts.length && !leads.length ? null : (
        <div className="grid gap-4 xl:grid-cols-2">
          <ItemList title="Appointments" icon={CalendarCheck2} kind="appointment" items={appts} setItem={setItem}
            onRemove={(key) => set({ items: inv.items.filter((i) => i.key !== key) })}
            onAdd={(item) => set({ items: [...inv.items, { ...item, key: newKey("m"), kind: "appointment", billed: true, manual: true }] })} />
          <ItemList title="Leads" icon={Receipt} kind="lead" items={leads} setItem={setItem}
            onRemove={(key) => set({ items: inv.items.filter((i) => i.key !== key) })}
            onAdd={(item) => set({ items: [...inv.items, { ...item, key: newKey("m"), kind: "lead", billed: true, manual: true }] })}
            extra={(
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={inv.showLeads} onChange={(e) => set({ showLeads: e.target.checked })} data-invoice-show-leads />
                List the leads by name on the invoice
              </label>
            )} />
        </div>
      )}

      <Card>
        <div className="px-5 py-4">
          <label className="text-sm"><span className={label}>Note on the invoice (optional)</span>
            <Textarea rows={inv.note ? Math.min(10, inv.note.split("\n").length + 1) : 3} maxLength={2000} value={inv.note} onChange={(e) => set({ note: e.target.value })}
              placeholder="Note" data-invoice-note /></label>
        </div>
      </Card>

      <div className="flex items-center justify-end gap-3">
        <span className="mr-auto text-sm text-muted-foreground">Total <strong className="text-foreground tabular-nums">{usd(total)}</strong></span>
        <Link href={cancelHref} className="text-sm text-muted-foreground hover:text-primary hover:underline">Cancel</Link>
        <Button type="button" onClick={save} disabled={pending} data-invoice-save>
          {pending ? <Loader2 className="animate-spin" /> : <Save />} {pending ? "Saving…" : inv.id ? "Save changes" : "Save invoice"}
        </Button>
      </div>
    </div>
  );
}

/** The appointments or leads on the invoice: ticked to bill; one on another invoice not to tick; one added by hand. */
function ItemList({ title, icon: Icon, kind, items, setItem, onRemove, onAdd, extra }) {
  const appt = kind === "appointment";
  const blank = { name: "", on: "", status: "", producer: "" };
  const [draft, setDraft] = useState(blank);
  const billed = items.filter((i) => i.billed && !i.elsewhere).length;
  const add = () => {
    if (!draft.name.trim()) { toast.error(`Give the ${appt ? "appointment" : "lead"} a business name.`); return; }
    onAdd({ name: draft.name.trim(), on: draft.on || null, status: draft.status.trim() || null, producer: draft.producer.trim() || null });
    setDraft(blank);
  };
  return (
    <Card data-invoice-items={kind}>
      <SectionHeader label={`${title} · ${billed} to bill`} icon={Icon} action={extra} wrap />
      {items.length ? (
        <ul className="max-h-[28rem] divide-y divide-[var(--panel-border)] overflow-y-auto text-sm">
          {items.map((i) => (
            <li key={i.key} className="flex items-center gap-3 px-5 py-2" data-invoice-item={i.manual ? "manual" : i.elsewhere ? "elsewhere" : i.invalid ? "invalid" : "bill"}>
              <input type="checkbox" checked={i.billed && !i.elsewhere} disabled={i.elsewhere} onChange={(e) => setItem(i.key, { billed: e.target.checked })}
                aria-label={`Bill ${i.name}`} />
              <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{fmtDay(i.on)}</span>
              <span className="min-w-0 flex-1 truncate">{i.name}</span>
              {appt ? <span className="shrink-0 text-xs text-muted-foreground">{[i.status, i.producer].filter(Boolean).join(" · ")}</span> : null}
              {i.match ? <ToneBadge tone="violet">Match</ToneBadge> : null}
              {i.elsewhere ? <ToneBadge tone="slate">On another invoice</ToneBadge> : i.invalid ? <ToneBadge tone="rose">Invalid</ToneBadge> : null}
              {i.manual ? (
                <button type="button" onClick={() => onRemove(i.key)} aria-label={`Remove ${i.name}`} className="rounded p-1 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-500">
                  <Trash2 className="size-4" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : <p className="px-5 py-3 text-sm text-muted-foreground">None in these days.</p>}
      <div className="flex flex-wrap items-end gap-2 border-t border-[var(--panel-border)] px-5 py-3" data-invoice-add-item={kind}>
        <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Business name" maxLength={200} className="min-w-40 flex-1" aria-label="Business name" />
        <Input type="date" value={draft.on} onChange={(e) => setDraft({ ...draft, on: e.target.value })} className="w-40" aria-label="Date" />
        {appt ? (
          <>
            <Input value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })} placeholder="Status" maxLength={80} className="w-32" aria-label="Status" />
            <Input value={draft.producer} onChange={(e) => setDraft({ ...draft, producer: e.target.value })} placeholder="Producer" maxLength={120} className="w-32" aria-label="Producer" />
          </>
        ) : null}
        <Button type="button" size="sm" variant="outline" onClick={add}><Plus /> Add {appt ? "appointment" : "lead"}</Button>
      </div>
    </Card>
  );
}

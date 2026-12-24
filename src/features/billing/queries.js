/** Billing (Sean, Dec 2026): each project's leads developed and appointments held in the days billed (billing_rows). */

import "server-only";
import { createClient } from "@/lib/supabase/server";
import { BILLING_TYPES, SPLITS, billingSheet, defaultRange, ofBillingType, summarizeBilling } from "@/lib/billing";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[1-9]\d*$/;
const MISSING = ["PGRST202", "42883"];

/**
 * The projects the signed-in person bills (an administrator, every client's; a Sales Rep, their clients'), with what
 * each produced from `from` to `to` (ISO dates): its leads (developed, or brought by the Match Tool: `match`) and
 * appointments by name, each saying whether it was invalid, whether a prior invoice billed it and (an administrator's)
 * what it was paid out. Before migration 20270611100000 has run: `missing`.
 */
export async function getBilling(from, to) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("billing_rows", { p_from: from, p_to: to });
  if (error && MISSING.includes(error.code)) return { rows: [], missing: true };
  if (error) throw error;
  const cost = (v) => (v == null ? null : Number(v));
  const rows = (data ?? []).map((r) => ({
    projectId: r.project_id, project: r.project ?? "—", clientId: r.client_id, client: r.client ?? "—",
    salesRepId: r.sales_rep_id ?? null, salesRep: r.sales_rep ?? null,
    plan: r.plan ?? null, billing: r.billing ?? null, stopped: Boolean(r.stopped),
    leadRate: Number(r.lead_rate ?? 0), apptRate: Number(r.appt_rate ?? 0),
    leads: (r.leads ?? []).map((l) => ({
      leadId: l.lead_id, name: l.name, on: l.on, match: Boolean(l.match), invalid: Boolean(l.invalid), invoiced: Boolean(l.invoiced), cost: cost(l.cost),
    })),
    appts: (r.appts ?? []).map((a) => ({
      appointmentId: a.appointment_id, leadId: a.lead_id, name: a.name, on: a.on, time: a.time ?? null,
      invalid: Boolean(a.invalid), status: a.status ?? null, producer: a.producer ?? null, invoiced: Boolean(a.invoiced), cost: cost(a.cost),
    })),
    invoices: (r.invoices ?? []).map((i) => ({ id: i.id, date: i.date, from: i.from, to: i.to, total: Number(i.total ?? 0), emailedAt: i.emailed_at ?? null })),
  }));
  return { rows, missing: false };
}

/**
 * The clients the signed-in person bills, for the monthly bill: contact, payment type, Lighthouse fee (Signature
 * Select) charged from `from` to `to`, and how their projects are billed. Before migration 20270612100000: null.
 */
export async function getBillingClients(from, to) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("billing_clients", { p_from: from, p_to: to });
  if (error && MISSING.includes(error.code)) return null;
  if (error) throw error;
  return (data ?? []).map((c) => ({
    clientId: c.client_id, client: c.client ?? "—", contact: c.contact ?? null, paymentType: c.payment_type ?? null,
    salesRepId: c.sales_rep_id ?? null, salesRep: c.sales_rep ?? null, lighthouse: Number(c.lighthouse ?? 0),
    plans: (c.plans ?? []).map((p) => ({ plan: p.plan ?? null, billing: p.billing ?? null, stopped: Boolean(p.stopped) })),
  }));
}

/**
 * Billing as the address asks for it (the page and its spreadsheet read it alike): the days (the 1st of the month to
 * today, to start with), the Sales Rep (yours, to start with, when you are one), the client, how billed, the split;
 * the projects so filtered, each summed up, and the monthly bill made of them.
 */
export async function getBillingView(sp, me, today) {
  const start = defaultRange(today);
  const from = ISO.test(String(sp.from ?? "")) ? sp.from : start.from;
  const to = ISO.test(String(sp.to ?? "")) && sp.to >= from ? sp.to : from > start.to ? from : start.to;
  const [{ rows: everyone, missing }, allClients] = await Promise.all([getBilling(from, to), getBillingClients(from, to)]);
  const clients = allClients ?? [];
  const admin = me?.role === "admin";
  const rep = clients.some((c) => c.salesRepId === me?.id) || everyone.some((r) => r.salesRepId === me?.id);

  const type = BILLING_TYPES.some((t) => t.value === sp.type) ? sp.type : "production";
  const repPick = sp.rep === "all" || sp.rep === "none" || ID.test(String(sp.rep ?? "")) ? sp.rep : admin && rep ? String(me.id) : "all";
  const clientPick = ID.test(String(sp.client ?? "")) ? Number(sp.client) : null;
  const split = SPLITS.some((s) => s.value === sp.split) ? Number(sp.split) : 50;
  const ofRep = (repId) => !admin || repPick === "all" || (repPick === "none" ? !repId : String(repId) === repPick);
  const byRep = everyone.filter((r) => ofRep(r.salesRepId));
  const clientsByRep = clients.filter((c) => ofRep(c.salesRepId));
  const rows = byRep.filter((r) => ofBillingType(r, type) && (!clientPick || r.clientId === clientPick))
    .map((r) => ({ ...r, sum: summarizeBilling(r) }));
  const sheet = billingSheet({ rows, clients: clientsByRep.filter((c) => !clientPick || c.clientId === clientPick), type, split, costs: admin });
  return {
    from, to, admin, rep, type, repPick, clientPick, split, missing, sheetMissing: !missing && allClients === null,
    everyone, clients, byRep, clientsByRep, rows, sheet,
    defaults: { rep: admin && rep ? String(me.id) : "all" },
  };
}

/** The bills saved, the latest first: their days, label, totals and who saved them. Administrators; null before the table. */
export async function getSavedBills() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("billing_sheets")
    .select("id, period_from, period_to, label, filters, totals:sheet->totals, created_at, by:users!billing_sheets_created_by_fkey(first_name, last_name)")
    .order("period_to", { ascending: false }).order("id", { ascending: false }).limit(200);
  if (error && ["42P01", "PGRST205"].includes(error.code)) return null;
  if (error) throw error;
  return (data ?? []).map((b) => ({
    id: b.id, from: b.period_from, to: b.period_to, label: b.label ?? "", filters: b.filters ?? {}, totals: b.totals ?? {},
    savedAt: b.created_at, savedBy: [b.by?.first_name, b.by?.last_name].filter(Boolean).join(" ") || null,
  }));
}

/** A saved bill, whole: { id, from, to, label, sheet }. */
export async function getSavedBill(id) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("billing_sheets").select("id, period_from, period_to, label, sheet").eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? { id: data.id, from: data.period_from, to: data.period_to, label: data.label ?? "", sheet: data.sheet } : null;
}

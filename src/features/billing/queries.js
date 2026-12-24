/** Billing (Sean, Dec 2026): each project's leads developed and appointments held in the days billed (billing_rows). */

import "server-only";
import { createClient } from "@/lib/supabase/server";

/**
 * The projects the signed-in person bills (an administrator, every client's; a Sales Rep, their clients'), with what
 * each produced from `from` to `to` (ISO dates): its leads and appointments by name, each saying whether it was
 * invalid and whether a prior invoice billed it. Before migration 20270611100000 has run: `missing`.
 */
export async function getBilling(from, to) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("billing_rows", { p_from: from, p_to: to });
  if (error && ["PGRST202", "42883"].includes(error.code)) return { rows: [], missing: true };
  if (error) throw error;
  const rows = (data ?? []).map((r) => ({
    projectId: r.project_id, project: r.project ?? "—", clientId: r.client_id, client: r.client ?? "—",
    salesRepId: r.sales_rep_id ?? null, salesRep: r.sales_rep ?? null,
    plan: r.plan ?? null, billing: r.billing ?? null, stopped: Boolean(r.stopped),
    leadRate: Number(r.lead_rate ?? 0), apptRate: Number(r.appt_rate ?? 0),
    leads: (r.leads ?? []).map((l) => ({ leadId: l.lead_id, name: l.name, on: l.on, invalid: Boolean(l.invalid), invoiced: Boolean(l.invoiced) })),
    appts: (r.appts ?? []).map((a) => ({
      appointmentId: a.appointment_id, leadId: a.lead_id, name: a.name, on: a.on, time: a.time ?? null,
      invalid: Boolean(a.invalid), status: a.status ?? null, producer: a.producer ?? null, invoiced: Boolean(a.invoiced),
    })),
    invoices: (r.invoices ?? []).map((i) => ({ id: i.id, date: i.date, from: i.from, to: i.to, total: Number(i.total ?? 0), emailedAt: i.emailed_at ?? null })),
  }));
  return { rows, missing: false };
}

import "server-only";

/** Program Funding (client, Nov 2026): a project's plan and payments; the payments due across clients. */

import { createClient } from "@/lib/supabase/server";
import { one } from "@/lib/server/query-helpers";

const payment = (r) => ({
  id: r.id, projectId: r.project_id, kind: r.kind, seq: r.seq, period: r.period, label: r.label, due: r.due_date, amount: Number(r.amount),
  leads: r.leads, appts: r.appts, fees: Number(r.fees), select: Number(r.select_fee ?? 0), paidAt: r.paid_at, removedAt: r.removed_at ?? null, repRemindedAt: r.rep_reminded_at, clientRemindedAt: r.client_reminded_at,
  // Its invoice (Sean, Dec 2026, Billing phase 2): an invoice's own payment, or the one made for an installment.
  invoiceId: r.invoice_id ?? null, invoiceNumber: r.invoice_number ?? null,
});

/**
 * Unpaid bills for what was produced, recounted as their listing counts them (Sean, Dec 2026: an appointment marked
 * invalid after its bill was made left the bill at $70 when its listing said $0). A project's, or every one the
 * signed-in person sees. Before its migration (20270604100000), nothing: the bills as they are.
 */
async function refreshBills(supabase, projectId = null) {
  const { error } = await supabase.rpc("refresh_my_bills", { p_project: projectId });
  if (error && error.code !== "PGRST202") console.error("[funding] bills recount", error.message);
}

/**
 * A project's plan (null when none is set), its payments by due date, and its client's reminders
 * switch. Null for someone who can't see them: an administrator who is another client's Sales Rep
 * (client, Nov 2026: funding at the Sales Rep's level).
 */
export async function getProjectFunding(projectId) {
  const supabase = await createClient();
  const { data: sees } = await supabase.rpc("sees_project_funding", { p_project: projectId });
  if (sees !== true) return null;
  await refreshBills(supabase, projectId);
  const [{ data: plan }, { data: rows, error }, { data: project }] = await Promise.all([
    supabase.from("project_funding").select("*").eq("project_id", projectId).maybeSingle(),
    supabase.from("project_payments").select("*").eq("project_id", projectId).order("due_date", { ascending: true, nullsFirst: false }).order("seq"),
    supabase.from("projects").select("company:companies(id, payment_reminders)").eq("id", projectId).maybeSingle(),
  ]);
  if (error) return null;
  // Each payment's invoice: its own (an invoice's payment), or the one made for an installment. None before migration 20270613.
  const { data: invoices } = await supabase.from("invoices").select("id, number, payment_id").eq("project_id", projectId).is("voided_at", null);
  const ofPayment = new Map((invoices ?? []).filter((i) => i.payment_id).map((i) => [i.payment_id, i]));
  const byId = new Map((invoices ?? []).map((i) => [i.id, i]));
  const withInvoice = (rows ?? []).map((r) => {
    const inv = (r.invoice_id && byId.get(r.invoice_id)) || ofPayment.get(r.id) || null;
    return payment({ ...r, invoice_id: inv?.id ?? null, invoice_number: inv?.number ?? null });
  });
  // Whether the client takes payment reminders (its page's switch).
  return { plan: plan ?? null, payments: withInvoice, reminders: Boolean(one(project?.company)?.payment_reminders) };
}

/**
 * Payments Due (Sean, Dec 2026: "all payments that are due instead of just subscriptions"): every
 * payment the signed-in person may see (an administrator, every client's; a Sales Rep, their own):
 * installments and bills for what was produced, unpaid or paid in the last 60 days, and each producing
 * program's period still running (`kind: "accruing"`, billed when it ends). Soonest due first.
 */
export async function getPaymentsDue(today) {
  const supabase = await createClient();
  await refreshBills(supabase);
  const { data, error } = await supabase.rpc("payments_due_rows", { p_today: today });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    ...payment(r),
    plan: r.plan, billing: r.billing, periodTo: r.period_to,
    rates: { lead: Number(r.lead_rate ?? 0), appt: Number(r.appt_rate ?? 0) },
    projectId: r.project_id, project: r.project ?? "—",
    clientId: r.client_id, client: r.client ?? "—",
    reminders: Boolean(r.reminders),
    salesRepId: r.sales_rep_id ?? null,
    salesRep: r.sales_rep ?? null,
  })).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.amount - a.amount);
}

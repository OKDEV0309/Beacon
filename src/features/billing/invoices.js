/** Invoices (Sean, Dec 2026, Billing phase 2): what the pages read, as the person signed in (RLS: sees_project_funding). */

import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { one } from "@/lib/server/query-helpers";
import { statusLabel } from "@/lib/appointment-updates";
import { draftFromBilling, draftFromInstallment } from "@/lib/invoice";
import { usd } from "@/lib/funding";
import { mediumDate } from "@/lib/format";
import { getBilling } from "./queries";

const MISSING = ["PGRST202", "42883", "42703", "PGRST204"];

/** Signature Marketing's name, email and phone (Settings › Organization), for the invoice's header. */
export async function getOrg() {
  const supabase = await createClient();
  const { data } = await supabase.from("app_settings").select("value").eq("key", "organization").maybeSingle();
  const v = data?.value ?? {};
  return { name: v.name || "Signature Marketing", email: v.email || "", phone: v.phone || "" };
}

/** The number invoices start from (set under Billing) and the one the next gets. Null before migration 20270613. */
export async function getInvoiceNumbers() {
  const supabase = await createClient();
  const [{ data: next, error }, { data: setting }] = await Promise.all([
    supabase.rpc("invoice_next_number"),
    supabase.from("app_settings").select("value").eq("key", "invoices").maybeSingle(),
  ]);
  if (error && MISSING.includes(error.code)) return null;
  if (error) throw error;
  return { first: Number(setting?.value?.first_number ?? 1001), next: Number(next) };
}

/** Whether the signed-in person makes this project's invoices (an administrator, or its client's Sales Rep). */
export async function canInvoice(projectId) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("invoices_mine", { p_project: projectId });
  return !error && data === true;
}

async function projectInfo(supabase, projectId) {
  const { data } = await supabase.from("projects")
    .select("id, name, bill_lead_rate, bill_appointment_rate, company:companies(id, name, contact_name, address, city, state, zip)")
    .eq("id", projectId).maybeSingle();
  if (!data) return null;
  const c = one(data.company);
  return {
    id: data.id, name: data.name, leadRate: Number(data.bill_lead_rate ?? 0), apptRate: Number(data.bill_appointment_rate ?? 0),
    client: c ? { id: c.id, name: c.name, contact: c.contact_name, address: c.address, city: c.city, state: c.state, zip: c.zip } : null,
  };
}

async function fundingOf(supabase, projectId) {
  const { data } = await supabase.from("project_funding").select("plan, billing, list_fee, setup_fee, select_fee").eq("project_id", projectId).maybeSingle();
  return data ? { plan: data.plan, billing: data.billing, listFee: Number(data.list_fee ?? 0), setupFee: Number(data.setup_fee ?? 0), selectFee: Number(data.select_fee ?? 0) } : null;
}

/** A new invoice for a project's days: { draft, project, funding }, or null for a project not theirs to invoice. */
export async function getNewInvoice({ projectId, from, to, today }) {
  if (!(await canInvoice(projectId))) return null;
  const supabase = await createClient();
  const [project, funding, { rows }] = await Promise.all([projectInfo(supabase, projectId), fundingOf(supabase, projectId), getBilling(from, to)]);
  if (!project) return null;
  const row = rows.find((r) => r.projectId === projectId) ?? { projectId, leadRate: project.leadRate, apptRate: project.apptRate, leads: [], appts: [] };
  const withStatus = { ...row, appts: row.appts.map((a) => ({ ...a, statusText: a.invalid ? "Invalid" : a.status ? statusLabel(a.status) : null })) };
  return { draft: draftFromBilling(withStatus, { from, to, today }), project, funding };
}

/** A new invoice for an installment due, with a note of the installments paid: { draft, project, funding }, or null. */
export async function getInstallmentInvoice({ paymentId, today }) {
  const supabase = await createClient();
  const { data: payment } = await supabase.from("project_payments").select("id, project_id, kind, label, amount, due_date, seq")
    .eq("id", paymentId).maybeSingle();
  if (!payment || payment.kind !== "installment" || !(await canInvoice(payment.project_id))) return null;
  const [project, funding, { data: paid }, { data: invoices }] = await Promise.all([
    projectInfo(supabase, payment.project_id), fundingOf(supabase, payment.project_id),
    supabase.from("project_payments").select("id, label, amount, paid_at, seq").eq("project_id", payment.project_id).eq("kind", "installment")
      .not("paid_at", "is", null).is("removed_at", null).order("seq"),
    supabase.from("invoices").select("number, payment_id").eq("project_id", payment.project_id).is("voided_at", null).not("payment_id", "is", null),
  ]);
  if (!project) return null;
  const numberOf = new Map((invoices ?? []).map((i) => [i.payment_id, i.number]));
  const draft = draftFromInstallment(
    { id: payment.id, projectId: payment.project_id, label: payment.label, amount: Number(payment.amount), due: payment.due_date },
    (paid ?? []).map((p) => ({ label: p.label, amount: Number(p.amount), paidOn: String(p.paid_at).slice(0, 10), invoiceNumber: numberOf.get(p.id) ?? null })),
    { today, usd, date: mediumDate },
  );
  return { draft, project, funding };
}

const invoiceOf = (r) => ({
  id: r.id, number: r.number, projectId: r.project_id, clientId: r.company_id, paymentId: r.payment_id ?? null,
  invoiceDate: r.invoice_date, dueDate: r.due_date ?? null, from: r.period_from ?? null, to: r.period_to ?? null,
  showLeads: Boolean(r.show_leads), lines: r.lines ?? [], total: Number(r.total ?? 0), note: r.note ?? "",
  voided: Boolean(r.voided_at), createdAt: r.created_at,
  // Sent to the client (Sean, Dec 2026): seen on their Invoices page, their client's switch on. None before 20270614.
  sharedAt: r.shared_at ?? null,
  createdBy: r.created_by ?? null,
});

/**
 * Who the invoice is from, for its header (Sean, Dec 2026: "show the email address for the sales rep sending the
 * invoice"): the client's Sales Rep, or, a client with none, whoever made it. { name, email }, or null. Read with the
 * server's key once the invoice itself was read as the person signed in (a client's people can't read the users),
 * and only the name and email leave.
 */
export async function invoiceSender(invoice) {
  const db = createAdminClient() ?? (await createClient());
  const { data: company } = await db.from("companies").select("sales_rep_id").eq("id", invoice.clientId).maybeSingle();
  const id = company?.sales_rep_id ?? invoice.createdBy;
  if (!id) return null;
  const { data: u } = await db.from("users").select("first_name, last_name, email").eq("id", id).maybeSingle();
  if (!u?.email) return null;
  return { name: [u.first_name, u.last_name].filter(Boolean).join(" ").trim(), email: u.email };
}

/** An invoice whole: its lines, leads and appointments, project, client and whether it's paid. Null when not theirs. */
export async function getInvoice(id) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("invoices").select("*").eq("id", id).maybeSingle();
  if (error && MISSING.includes(error.code)) return null;
  if (error) throw error;
  if (!data) return null;
  const [project, funding, { data: items }, { data: pays }, { data: company }] = await Promise.all([
    projectInfo(supabase, data.project_id), fundingOf(supabase, data.project_id),
    supabase.from("invoice_items").select("*").eq("invoice_id", id).order("sort"),
    supabase.from("project_payments").select("id, kind, paid_at, removed_at, invoice_id").or(`invoice_id.eq.${id}${data.payment_id ? `,id.eq.${data.payment_id}` : ""}`),
    // Whether the client's people see their invoices (the switch on their client page). Null before 20270614.
    supabase.from("companies").select("client_invoices").eq("id", data.company_id).maybeSingle(),
  ]);
  const pay = (pays ?? []).find((p) => p.invoice_id === id) ?? (pays ?? []).find((p) => p.id === data.payment_id) ?? null;
  return {
    invoice: invoiceOf(data),
    items: (items ?? []).map((i) => ({
      key: `i${i.id}`, kind: i.kind, leadId: i.lead_id, appointmentId: i.appointment_id, name: i.name, on: i.on_date, status: i.status,
      producer: i.producer, billed: Boolean(i.billed), manual: Boolean(i.manual),
    })),
    project, funding,
    paidAt: pay?.paid_at ?? null,
    paymentId: pay?.id ?? null,
    clientSees: company?.client_invoices ?? null,
    canEdit: await canInvoice(data.project_id),
  };
}

/** The invoices dated in the days (the Invoices tab), with project, client, Sales Rep and paid or not; latest first. */
export async function getInvoices({ from, to }) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("invoices")
    .select("*, project:projects(name), company:companies(id, name, sales_rep_id)")
    .gte("invoice_date", from).lte("invoice_date", to)
    .order("invoice_date", { ascending: false }).order("number", { ascending: false }).limit(1000);
  if (error && MISSING.includes(error.code)) return null;
  if (error) throw error;
  const ids = (data ?? []).map((r) => r.id);
  const payIds = (data ?? []).map((r) => r.payment_id).filter(Boolean);
  const { data: pays } = ids.length
    ? await supabase.from("project_payments").select("id, invoice_id, paid_at").or(`invoice_id.in.(${ids.join(",")})${payIds.length ? `,id.in.(${payIds.join(",")})` : ""}`)
    : { data: [] };
  return (data ?? []).map((r) => {
    const pay = (pays ?? []).find((p) => p.invoice_id === r.id) ?? (pays ?? []).find((p) => p.id === r.payment_id);
    const c = one(r.company);
    return { ...invoiceOf(r), project: one(r.project)?.name ?? "—", client: c?.name ?? "—", salesRepId: c?.sales_rep_id ?? null, paidAt: pay?.paid_at ?? null };
  });
}

/** A client's invoices, latest first (its page). Null before the migration. */
export async function getClientInvoices(clientId) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("invoices").select("*, project:projects(name)").eq("company_id", clientId)
    .order("invoice_date", { ascending: false }).order("number", { ascending: false }).limit(200);
  if (error && MISSING.includes(error.code)) return null;
  if (error) throw error;
  return (data ?? []).map((r) => ({ ...invoiceOf(r), project: one(r.project)?.name ?? "—" }));
}

/** A client's invoices for the summary: those not voided dated in the days, oldest first, with the client. */
export async function getSummary({ clientId, from, to }) {
  const supabase = await createClient();
  const [{ data: client }, { data, error }] = await Promise.all([
    supabase.from("companies").select("id, name, contact_name, address, city, state, zip").eq("id", clientId).maybeSingle(),
    supabase.from("invoices").select("*, project:projects(name)").eq("company_id", clientId).is("voided_at", null)
      .gte("invoice_date", from).lte("invoice_date", to).order("invoice_date").order("number"),
  ]);
  if (error) throw error;
  if (!client) return null;
  return {
    client: { id: client.id, name: client.name, contact: client.contact_name, address: client.address, city: client.city, state: client.state, zip: client.zip },
    invoices: (data ?? []).map((r) => ({ ...invoiceOf(r), project: one(r.project)?.name ?? "—" })),
  };
}

/**
 * A client's own invoices, those sent to them (their Invoices page; Sean, Dec 2026), latest first, each with whether
 * it's paid. Empty while their switch is off; null before migration 20270614100000.
 */
export async function getMyInvoices() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_invoices");
  if (error && MISSING.includes(error.code)) return null;
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id, number: r.number, project: r.project, invoiceDate: r.invoice_date, dueDate: r.due_date ?? null,
    from: r.period_from ?? null, to: r.period_to ?? null, total: Number(r.total ?? 0), paidAt: r.paid_at ?? null,
  }));
}

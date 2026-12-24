"use server";

/**
 * Invoices' actions (Sean, Dec 2026, Billing phase 2): saving one (invoice_save() checks it's the project's and who
 * may, and numbers it), voiding one, and the number invoices start from (an administrator's).
 */

import { revalidatePath } from "next/cache";
import { fail, logActivity, ok } from "@/lib/server/action-helpers";
import { getCurrentUser } from "@/lib/server/session";
import { viewingAsNow } from "@/lib/server/view-as";
import { createClient } from "@/lib/supabase/server";

const ID = /^[1-9]\d{0,17}$/;

const refresh = () => {
  revalidatePath("/billing", "layout");
  revalidatePath("/payments");
};

async function allowed() {
  const me = await getCurrentUser();
  if (!me || !["admin", "manager"].includes(me.role)) return "You can't make invoices.";
  if (await viewingAsNow()) return "Not while viewing as someone else.";
  return null;
}

export async function saveInvoice(payload) {
  const no = await allowed();
  if (no) return fail(no);
  if (!payload || typeof payload !== "object" || !ID.test(String(payload.project_id ?? ""))) return fail("No such project.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("invoice_save", { p_invoice: payload });
  if (error) return fail(error.message);
  await logActivity(supabase, payload.id ? "invoice.update" : "invoice.create", { entity: "invoice", entityId: data.id, detail: `Invoice #${data.number}` });
  refresh();
  return ok({ id: data.id, number: data.number });
}

export async function voidInvoice(id) {
  const no = await allowed();
  if (no) return fail(no);
  if (!ID.test(String(id))) return fail("No such invoice.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("invoice_void", { p_invoice: Number(id) });
  if (error) return fail(error.message);
  await logActivity(supabase, "invoice.void", { entity: "invoice", entityId: Number(id) });
  refresh();
  return ok();
}

export async function setFirstInvoiceNumber(prevState, formData) {
  const me = await getCurrentUser();
  if (me?.role !== "admin") return fail("Only administrators set invoice numbers.");
  if (await viewingAsNow()) return fail("Not while viewing as someone else.");
  const raw = String(formData.get("first") ?? "").trim();
  if (!/^\d{1,9}$/.test(raw) || Number(raw) < 1) return fail("Enter a whole number, 1 or more.", { first: "A whole number" });
  const supabase = await createClient();
  const { error } = await supabase.from("app_settings").upsert(
    { key: "invoices", value: { first_number: Number(raw) }, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) return fail(error.message);
  refresh();
  return ok({ first: Number(raw) });
}

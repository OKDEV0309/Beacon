"use server";

/**
 * The monthly bill's actions (Sean, Dec 2026: "a report I can pull in a spreadsheet that's archived in the system
 * after I put in all the invoices"): saving the bill as it stands (made again here from the database, not from what
 * the page sent), deleting a saved one, and how a client pays (ACH, check or card, for QuickBooks).
 */

import { revalidatePath } from "next/cache";
import { fail, ok } from "@/lib/server/action-helpers";
import { getBusinessToday } from "@/lib/server/business-day";
import { getCurrentUser } from "@/lib/server/session";
import { viewingAsNow } from "@/lib/server/view-as";
import { createClient } from "@/lib/supabase/server";
import { PAYMENT_TYPES } from "@/lib/billing";
import { getBillingView } from "./queries";

const ID = /^[1-9]\d{0,17}$/;

export async function saveBill(prevState, formData) {
  const me = await getCurrentUser();
  if (me?.role !== "admin") return fail("Only administrators save bills.");
  if (await viewingAsNow()) return fail("Not while viewing as someone else.");
  const sp = Object.fromEntries(["from", "to", "type", "rep", "client", "split"].map((k) => [k, String(formData.get(k) ?? "") || undefined]));
  const label = String(formData.get("label") ?? "").trim().slice(0, 200);
  const view = await getBillingView(sp, me, await getBusinessToday());
  if (view.missing || view.sheetMissing) return fail("Billing isn't set up on the database yet.");
  if (!view.sheet.lines.length) return fail("There's nothing on this bill to save.");

  const supabase = await createClient();
  const { data, error } = await supabase.from("billing_sheets").insert({
    period_from: view.from, period_to: view.to, label,
    filters: { type: view.type, rep: view.repPick, client: view.clientPick, split: view.split },
    sheet: view.sheet, created_by: me.id,
  }).select("id").single();
  if (error) return fail(error.message);
  revalidatePath("/billing");
  return ok({ id: data.id });
}

export async function deleteBill(id) {
  const me = await getCurrentUser();
  if (me?.role !== "admin") return fail("Only administrators delete saved bills.");
  if (await viewingAsNow()) return fail("Not while viewing as someone else.");
  if (!ID.test(String(id))) return fail("No such bill.");
  const supabase = await createClient();
  const { data, error } = await supabase.from("billing_sheets").delete().eq("id", Number(id)).select("id");
  if (error) return fail(error.message);
  if (!data?.length) return fail("That bill was already deleted.");
  revalidatePath("/billing");
  return ok();
}

export async function setPaymentType(clientId, type) {
  const me = await getCurrentUser();
  if (!me || !["admin", "manager"].includes(me.role)) return fail("You can't change how a client pays.");
  if (await viewingAsNow()) return fail("Not while viewing as someone else.");
  if (!ID.test(String(clientId))) return fail("No such client.");
  const value = type ? String(type) : null;
  if (value && !PAYMENT_TYPES.some((t) => t.value === value)) return fail("Pick ACH, check or card.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("billing_set_payment_type", { p_company: Number(clientId), p_type: value });
  if (error) return fail(error.message);
  revalidatePath("/billing");
  return ok();
}

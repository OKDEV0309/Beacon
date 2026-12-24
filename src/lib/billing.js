/**
 * Billing (Sean, Dec 2026): what a project produced in the days billed, for its invoice. The leads developed and the
 * appointments held (by their appointment date, not when they were set) in those days; each one already billed on a
 * prior invoice is left out of what's owed (an invalid one is listed and credited, and billed once it's rescheduled
 * and valid). Pure: the page and its tests share it.
 */

/** How a project is billed, in words: monthly, the 1st & 15th, installments, in advance, or no plan yet. */
export function billingLabel(plan, billing) {
  if (!plan) return "No plan";
  if (plan === "monthly") return billing === "semimonthly" ? "1st & 15th" : "Monthly";
  if (plan === "installments") return "Installments";
  if (plan === "advance") return "Paid in advance";
  return plan;
}

/** The billing-type filter: production (monthly or the 1st & 15th, to start with), installments, in advance, no plan. */
export const BILLING_TYPES = [
  { value: "production", label: "Billed for what we produce" },
  { value: "monthly", label: "Monthly" },
  { value: "semimonthly", label: "1st & 15th" },
  { value: "installments", label: "Installments" },
  { value: "advance", label: "Paid in advance" },
  { value: "none", label: "No plan" },
  { value: "all", label: "Every project" },
];

/** Whether a project ({ plan, billing }) is of a billing type from BILLING_TYPES. */
export function ofBillingType(row, type) {
  const plan = row.plan ?? null;
  switch (type) {
    case "all": return true;
    case "monthly": return plan === "monthly" && row.billing !== "semimonthly";
    case "semimonthly": return plan === "monthly" && row.billing === "semimonthly";
    case "installments": return plan === "installments";
    case "advance": return plan === "advance";
    case "none": return !plan;
    default: return plan === "monthly";
  }
}

/**
 * A project's billing in a range: { leads, appts } each split into to bill (valid, not billed before), invalid and
 * billed already, with what is owed at the project's rates.
 */
export function summarizeBilling(row) {
  const split = (items) => ({
    toBill: items.filter((i) => !i.invalid && !i.invoiced),
    invalid: items.filter((i) => i.invalid && !i.invoiced),
    invoiced: items.filter((i) => i.invoiced),
  });
  const leads = split(row.leads ?? []);
  const appts = split(row.appts ?? []);
  const leadRate = Number(row.leadRate ?? 0);
  const apptRate = Number(row.apptRate ?? 0);
  const amount = round2(leads.toBill.length * leadRate + appts.toBill.length * apptRate);
  return { leads, appts, leadRate, apptRate, amount };
}

const round2 = (n) => Math.round(n * 100) / 100;

/** The first of `today`'s month and `today` (ISO dates): where Billing starts. */
export function defaultRange(today) {
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

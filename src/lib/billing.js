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

/** How a client pays, for QuickBooks (Sean, Dec 2026). */
export const PAYMENT_TYPES = [
  { value: "ach", label: "ACH" },
  { value: "check", label: "Check" },
  { value: "card", label: "Card" },
];
export const paymentTypeLabel = (v) => PAYMENT_TYPES.find((t) => t.value === v)?.label ?? "";

const cents = (n) => Math.round((Number(n) || 0) * 100);
const fromCents = (c) => Math.round(c) / 100;
// One rate when everything was billed at it, else null (shown as mixed).
const oneRate = (rates) => (new Set(rates).size === 1 ? rates[0] : null);

/**
 * The monthly bill (Sean, Dec 2026: his spreadsheet, Sheet1 "the production and what's billed", Sheet2 "the cost
 * breakdown for what we paid out and the profit/split"): one line a client.
 *   rows     the projects as getBilling() gives them, already filtered (Sales Rep, client, how billed)
 *   clients  billing_clients(): each client's contact, payment type, Lighthouse fee (Signature Select) in the days and plans
 *   type     the billing type picked: a client on such a plan (not stopped) is listed with nothing produced too, as on
 *            Sean's sheet; else only those with something to bill
 *   split    the share of the profit that is split (Sean: 50% with Mike), in percent
 *   costs    whether to show the costs (an administrator: billing_rows() gives them no one else)
 * Per client: rep leads (developed by our people), match leads (the Match Tool's), each valid and not billed before,
 * at the projects' lead rates; appointments held, at the appointment rates; the Lighthouse fee; the total. With the
 * costs (an administrator's: what each was paid out; null for anyone else), the total cost and the profit; and what the
 * match leads bill (Sean's FillLeadBill: "MatchLeads x Lead rate… we don't have any 'cost' associated with MatchLeads").
 */
export function billingSheet({ rows = [], clients = [], type = "production", split = 50, costs = true }) {
  const byClient = new Map();
  const line = (id, name) => {
    if (!byClient.has(id)) {
      const c = clients.find((x) => x.clientId === id);
      byClient.set(id, {
        clientId: id, client: c?.client ?? name ?? "—", contact: c?.contact ?? null, paymentType: c?.paymentType ?? null,
        repLeads: 0, matchLeads: 0, leadRates: [], leadBill: 0, matchBill: 0, noRate: [], appts: 0, apptRates: [], apptBill: 0,
        lighthouse: cents(c?.lighthouse), leadCost: 0, apptCost: 0, costKnown: costs,
      });
    }
    return byClient.get(id);
  };
  for (const r of rows) {
    const s = r.sum ?? summarizeBilling(r);
    const l = line(r.clientId, r.client);
    const leads = s.leads.toBill, appts = s.appts.toBill;
    l.repLeads += leads.filter((x) => !x.match).length;
    l.matchLeads += leads.filter((x) => x.match).length;
    if (leads.length) l.leadRates.push(s.leadRate);
    l.leadBill += leads.length * cents(s.leadRate);
    // Sean's FillLeadBill (Dec 2026): the match leads at the lead rate, apart, as they cost nothing.
    l.matchBill += leads.filter((x) => x.match).length * cents(s.leadRate);
    l.appts += appts.length;
    if (appts.length) l.apptRates.push(s.apptRate);
    l.apptBill += appts.length * cents(s.apptRate);
    // Billed at no rate (Sean, Dec 2026: a cost with no billing beside it): the project's billing rate isn't set.
    if (leads.length && !cents(s.leadRate)) l.noRate.push({ projectId: r.projectId, project: r.project, kind: "lead" });
    if (appts.length && !cents(s.apptRate)) l.noRate.push({ projectId: r.projectId, project: r.project, kind: "appointment" });
    for (const x of [...leads, ...appts]) if (x.cost == null) l.costKnown = false;
    l.leadCost += leads.reduce((n, x) => n + cents(x.cost), 0);
    l.apptCost += appts.reduce((n, x) => n + cents(x.cost), 0);
  }
  // On the plan picked and not stopped, with nothing produced: listed all the same (or with only a Lighthouse fee).
  const onPlan = (c) => (c.plans ?? []).some((p) => !p.stopped && p.plan && ofBillingType(p, type));
  for (const c of clients) {
    if (!byClient.has(c.clientId) && (type === "all" || type === "none" ? cents(c.lighthouse) > 0 : onPlan(c))) line(c.clientId, c.client);
  }
  const lines = [...byClient.values()].map((l) => {
    const total = l.leadBill + l.apptBill + l.lighthouse;
    const cost = l.leadCost + l.apptCost;
    return {
      clientId: l.clientId, client: l.client, contact: l.contact, paymentType: l.paymentType,
      repLeads: l.repLeads, matchLeads: l.matchLeads, leads: l.repLeads + l.matchLeads,
      leadRate: oneRate(l.leadRates), leadBill: fromCents(l.leadBill), matchBill: fromCents(l.matchBill), appts: l.appts, apptRate: oneRate(l.apptRates), apptBill: fromCents(l.apptBill),
      lighthouse: fromCents(l.lighthouse), total: fromCents(total), noRate: l.noRate,
      leadCost: l.costKnown ? fromCents(l.leadCost) : null, apptCost: l.costKnown ? fromCents(l.apptCost) : null,
      cost: l.costKnown ? fromCents(cost) : null, profit: l.costKnown ? fromCents(total - cost) : null,
    };
  }).sort((a, b) => a.client.localeCompare(b.client) || a.clientId - b.clientId);
  const sum = (k) => fromCents(lines.reduce((n, l) => n + cents(l[k]), 0));
  const count = (k) => lines.reduce((n, l) => n + l[k], 0);
  const costKnown = costs && lines.every((l) => l.cost != null);
  const pct = Math.min(100, Math.max(0, Number(split) || 0));
  const profit = costKnown ? sum("profit") : null;
  return {
    lines,
    totals: {
      repLeads: count("repLeads"), matchLeads: count("matchLeads"), leads: count("leads"), leadBill: sum("leadBill"), matchBill: sum("matchBill"),
      appts: count("appts"), apptBill: sum("apptBill"), lighthouse: sum("lighthouse"), total: sum("total"),
      leadCost: costKnown ? sum("leadCost") : null, apptCost: costKnown ? sum("apptCost") : null, cost: costKnown ? sum("cost") : null,
      profit, split: pct, splitAmount: profit == null ? null : fromCents(Math.round((cents(profit) * pct) / 100)),
    },
    costs: costKnown,
  };
}

/** The split percentages to pick from: 0% to 100% by 5. */
export const SPLITS = Array.from({ length: 21 }, (_, i) => ({ value: String(i * 5), label: `${i * 5}% split` }));

const usdCell = (v, bold = false) => (v == null ? null : { v: Number(v), fmt: "usd", bold });
const intCell = (v, bold = false) => ({ v: Number(v) || 0, fmt: "int", bold });
const bold = (v) => ({ v, bold: true });

/**
 * The monthly bill as spreadsheet sheets for xlsx(), as Sean keeps it: "Bill" (Sheet1: production and what's billed)
 * and, with the costs, "Cost & profit" (Sheet2: what was paid out, the profit and the split).
 */
export function billingWorkbook(sheet) {
  const { lines, totals } = sheet;
  const bill = {
    name: "Bill",
    widths: [34, 22, 13, 11, 12, 11, 10, 12, 8, 10, 12, 12, 13],
    rows: [
      ["Client", "Contact", "Payment type", "Rep leads", "Match leads", "Total leads", "Lead rate", "Lead bill", "Appts", "Appt rate", "Appt bill", "Lighthouse", "Total"].map(bold),
      ...lines.map((l) => [
        l.client, l.contact, paymentTypeLabel(l.paymentType), intCell(l.repLeads), intCell(l.matchLeads), intCell(l.leads, true),
        l.leadRate == null ? (l.leads ? "Mixed" : null) : usdCell(l.leadRate), usdCell(l.leadBill), intCell(l.appts, true),
        l.apptRate == null ? (l.appts ? "Mixed" : null) : usdCell(l.apptRate), usdCell(l.apptBill), usdCell(l.lighthouse), usdCell(l.total, true),
      ]),
      [],
      [bold("Total"), null, null, intCell(totals.repLeads, true), intCell(totals.matchLeads, true), intCell(totals.leads, true), null,
        usdCell(totals.leadBill, true), intCell(totals.appts, true), null, usdCell(totals.apptBill, true), usdCell(totals.lighthouse, true), usdCell(totals.total, true)],
    ],
  };
  if (!sheet.costs) return [bill];
  const cost = {
    name: "Cost & profit",
    widths: [34, 13, 12, 14, 13, 12, 12, 14, 12, 12],
    rows: [
      ["Client", "Lead billing", "Lead cost", "Match lead billing", "Appt billing", "Appt cost", "Lighthouse", "Total billing", "Total cost", "Profit"].map(bold),
      ...lines.map((l) => [l.client, usdCell(l.leadBill), usdCell(l.leadCost), usdCell(l.matchBill), usdCell(l.apptBill), usdCell(l.apptCost), usdCell(l.lighthouse),
        usdCell(l.total, true), usdCell(l.cost), usdCell(l.profit)]),
      [],
      [bold("Total"), usdCell(totals.leadBill, true), usdCell(totals.leadCost, true), usdCell(totals.matchBill, true), usdCell(totals.apptBill, true), usdCell(totals.apptCost, true),
        usdCell(totals.lighthouse, true), usdCell(totals.total, true), usdCell(totals.cost, true), usdCell(totals.profit, true)],
      [],
      [null, null, null, null, null, null, bold("Total billing"), usdCell(totals.total)],
      [null, null, null, null, null, null, bold("Total cost"), usdCell(totals.cost)],
      [null, null, null, null, null, null, bold("Profit"), usdCell(totals.profit)],
      [null, null, null, null, null, null, bold(`Split (${totals.split}%)`), usdCell(totals.splitAmount, true)],
    ],
  };
  return [bill, cost];
}

/** The spreadsheet's file name: lighthouse-bill-2026-12-01_to_2026-12-31.xlsx. */
export const billingFileName = (from, to) => `lighthouse-bill-${from === to ? from : `${from}_to_${to}`}.xlsx`;

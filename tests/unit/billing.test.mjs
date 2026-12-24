#!/usr/bin/env node
/** Unit tests for Billing's counting (Sean, Dec 2026): what's owed, what's invalid, what a prior invoice billed. */
import { billingLabel, defaultRange, ofBillingType, summarizeBilling } from "../../src/lib/billing.js";

let failures = 0;
const check = (label, cond, detail = "") => {
  if (cond) console.log(`✓ ${label}`);
  else { console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`); failures++; }
};

const row = {
  leadRate: 15, apptRate: 70,
  leads: [{ name: "A" }, { name: "B" }, { name: "C", invalid: true }, { name: "D", invoiced: true }],
  appts: [{ name: "The Diner" }, { name: "Decal Shop" }, { name: "Service Station", invalid: true }, { name: "Billed Before", invoiced: true },
    { name: "Invalid, billed before", invalid: true, invoiced: true }],
};
const s = summarizeBilling(row);
check("leads to bill: valid, not on a prior invoice", s.leads.toBill.length === 2 && s.leads.invalid.length === 1 && s.leads.invoiced.length === 1, JSON.stringify(s.leads));
check("appointments: held and valid to bill; invalid listed apart; billed before apart", s.appts.toBill.length === 2 && s.appts.invalid.length === 1 && s.appts.invoiced.length === 2, JSON.stringify(s.appts));
check("what's owed, at the project's rates: 2 × $15 + 2 × $70", s.amount === 170, String(s.amount));
check("no rates: nothing owed", summarizeBilling({ leads: [{}], appts: [{}] }).amount === 0);

check("how it's billed, in words", billingLabel("monthly", "semimonthly") === "1st & 15th" && billingLabel("monthly", "monthly") === "Monthly"
  && billingLabel("installments") === "Installments" && billingLabel(null) === "No plan");
const monthly = { plan: "monthly", billing: "monthly" }, twice = { plan: "monthly", billing: "semimonthly" }, inst = { plan: "installments" }, none = {};
check("billed for what we produce, to start with: monthly and the 1st & 15th", ofBillingType(monthly, "production") && ofBillingType(twice, "production") && !ofBillingType(inst, "production") && !ofBillingType(none, "production"));
check("…or one kind", ofBillingType(twice, "semimonthly") && !ofBillingType(monthly, "semimonthly") && ofBillingType(monthly, "monthly") && ofBillingType(none, "none") && ofBillingType(inst, "all"));
const r = defaultRange("2026-12-16");
check("it starts on the 1st of the month, to today", r.from === "2026-12-01" && r.to === "2026-12-16", JSON.stringify(r));

console.log(failures ? `\n${failures} billing check(s) failed.\n` : "\nAll billing checks passed.\n");
process.exit(failures ? 1 : 0);

#!/usr/bin/env node
/** Unit tests for Billing's counting (Sean, Dec 2026): what's owed, what's invalid, what a prior invoice billed. */
import { billingFileName, billingLabel, billingSheet, billingWorkbook, defaultRange, ofBillingType, paymentTypeLabel, summarizeBilling } from "../../src/lib/billing.js";
import { colName, xlsx } from "../../src/lib/xlsx.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

// The monthly bill (Sean's spreadsheet): a line a client, its projects added together.
const projects = [
  // A client's DB Dev project: rep leads and match leads at $15; one invalid, one billed before.
  { clientId: 1, client: "Harbor Agency", leadRate: 15, apptRate: 0, leads: [
    { cost: 8 }, { cost: 8 }, { match: true, cost: 0 }, { match: true, cost: 0 }, { match: true, cost: 0 }, { invalid: true, cost: 8 }, { invoiced: true, cost: 8 }], appts: [] },
  // …and its appointment project: 3 held at $75, one invalid.
  { clientId: 1, client: "Harbor Agency", leadRate: 15, apptRate: 75, leads: [], appts: [{ cost: 35 }, { cost: 35 }, { cost: 10 }, { invalid: true, cost: 35 }] },
  // Another client, leads at two rates.
  { clientId: 2, client: "Bravo Insurance", leadRate: 14, apptRate: 70, leads: [{ cost: 8 }], appts: [] },
  { clientId: 2, client: "Bravo Insurance", leadRate: 17, apptRate: 70, leads: [{ cost: 8 }], appts: [] },
];
const clients = [
  { clientId: 1, client: "Harbor Agency", contact: "Pat Contact", paymentType: "ach", lighthouse: 0, plans: [{ plan: "monthly", billing: "monthly" }] },
  { clientId: 2, client: "Bravo Insurance", contact: null, paymentType: "card", lighthouse: 50, plans: [{ plan: "monthly", billing: "monthly" }] },
  // On a monthly plan, nothing produced: listed at $0, as on Sean's sheet.
  { clientId: 3, client: "Quiet Agency", contact: null, paymentType: "check", lighthouse: 0, plans: [{ plan: "monthly", billing: "semimonthly" }] },
  // Stopped, or on installments: not.
  { clientId: 4, client: "Stopped Agency", lighthouse: 0, plans: [{ plan: "monthly", billing: "monthly", stopped: true }] },
  { clientId: 5, client: "Installments Agency", lighthouse: 0, plans: [{ plan: "installments" }] },
];
const sheet = billingSheet({ rows: projects, clients, type: "production", split: 50 });
const cap = sheet.lines.find((l) => l.clientId === 1);
const bravo = sheet.lines.find((l) => l.clientId === 2);
check("a line a client: production clients, the one with nothing produced too, not stopped or installments",
  sheet.lines.map((l) => l.client).join(",") === "Bravo Insurance,Harbor Agency,Quiet Agency", sheet.lines.map((l) => l.client).join(","));
check("rep leads and match leads apart, invalid and billed-before left out", cap.repLeads === 2 && cap.matchLeads === 3 && cap.leads === 5, JSON.stringify(cap));
check("match lead billing (Sean's FillLeadBill): the match leads at the lead rate", cap.matchBill === 45 && sheet.totals.matchBill === 45, `${cap.matchBill} ${sheet.totals.matchBill}`);
check("lead bill: 5 × $15; appointments 3 × $75", cap.leadBill === 75 && cap.leadRate === 15 && cap.appts === 3 && cap.apptBill === 225 && cap.apptRate === 75, JSON.stringify(cap));
check("contact and payment type", cap.contact === "Pat Contact" && paymentTypeLabel(cap.paymentType) === "ACH" && paymentTypeLabel(null) === "");
check("costs: the pay on what's billed only", cap.leadCost === 16 && cap.apptCost === 80 && cap.cost === 96 && cap.total === 300 && cap.profit === 204, JSON.stringify(cap));
check("two lead rates: the rate is mixed, the bill each at its own", bravo.leadRate === null && bravo.leadBill === 31 && bravo.lighthouse === 50 && bravo.total === 81, JSON.stringify(bravo));
check("totals, profit and a 50% split", sheet.totals.total === 381 && sheet.totals.cost === 112 && sheet.totals.profit === 269 && sheet.totals.splitAmount === 134.5
  && sheet.totals.leads === 7 && sheet.totals.matchLeads === 3 && sheet.totals.lighthouse === 50, JSON.stringify(sheet.totals));
// Sean (Dec 2026): a cost with no billing beside it, the project's rate not set: said so on the client's line.
const unrated = billingSheet({ rows: [{ clientId: 9, client: "No Rate Agency", projectId: 90, project: "No Rate DB", leadRate: 0, apptRate: 0, leads: [{ cost: 8 }], appts: [{ cost: 40 }] }], clients: [] });
const nr = unrated.lines[0];
check("billed at no rate: $0 billed, the cost still counted, and the missing rates named",
  nr.leadBill === 0 && nr.leadCost === 8 && nr.apptCost === 40 && nr.noRate.map((n) => `${n.project}:${n.kind}`).join() === "No Rate DB:lead,No Rate DB:appointment", JSON.stringify(nr));
check("…none named when the rates are set", cap.noRate.length === 0 && bravo.noRate.length === 0);
const noCosts = billingSheet({ rows: projects, clients, costs: false });
check("without the costs (not an administrator): none shown, nor profit", noCosts.costs === false && noCosts.lines.every((l) => l.cost === null && l.profit === null) && noCosts.totals.profit === null);
check("…and its spreadsheet has the Bill sheet alone", billingWorkbook(noCosts).length === 1 && billingWorkbook(sheet).length === 2);
const every = billingSheet({ rows: [], clients, type: "all" });
check("every project picked: only clients with a Lighthouse fee, with nothing produced", every.lines.map((l) => l.clientId).join() === "2", JSON.stringify(every.lines));
check("the split: another share", billingSheet({ rows: projects, clients, split: 30 }).totals.splitAmount === 80.7);

// The spreadsheet.
check("column letters", colName(0) === "A" && colName(25) === "Z" && colName(26) === "AA" && colName(51) === "AZ");
check("file name", billingFileName("2026-12-01", "2026-12-31") === "lighthouse-bill-2026-12-01_to_2026-12-31.xlsx");
const book = xlsx(billingWorkbook(sheet));
check("an .xlsx is a zip", book[0] === 0x50 && book[1] === 0x4b && book.length > 1000);
try {
  const dir = mkdtempSync(join(tmpdir(), "bill-"));
  const file = join(dir, "bill.xlsx");
  writeFileSync(file, book);
  const py = `import zipfile,sys,xml.dom.minidom as m
z=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); assert bad is None, bad
for n in z.namelist():
    if n.endswith('.xml') or n.endswith('.rels'): m.parseString(z.read(n))
w=z.read('xl/workbook.xml').decode(); s1=z.read('xl/worksheets/sheet1.xml').decode(); s2=z.read('xl/worksheets/sheet2.xml').decode()
print('Bill' in w and 'Cost &amp; profit' in w, 'Harbor Agency' in s1 and 'Match leads' in s1, 'Split (50%)' in s2 and '<v>134.5</v>' in s2 and 'Match lead billing' in s2)`;
  const out = execFileSync("python3", ["-I", "-c", py, file]).toString().trim();
  check("…whole, its XML well formed, both sheets with the bill and the split", out === "True True True", out);
} catch (err) {
  check("the spreadsheet opens", false, err.message);
}
const tricky = xlsx([{ name: "A/B:C", rows: [["=1+1", "<b>&", 3.5, { v: 2, fmt: "int", bold: true }]] }]);
const text = new TextDecoder().decode(tricky);
check("a value starting with = is text, not a formula; XML escaped; a bad sheet name fixed",
  text.includes('t="inlineStr"><is><t xml:space="preserve">=1+1</t>') && !text.includes("<f>") && text.includes("&lt;b&gt;&amp;") && text.includes('name="A B C"'));

console.log(failures ? `\n${failures} billing check(s) failed.\n` : "\nAll billing checks passed.\n");
process.exit(failures ? 1 : 0);

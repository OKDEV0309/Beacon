#!/usr/bin/env node
/** Unit tests for invoices (Sean, Dec 2026, Billing phase 2): drafts, totals, what's saved, the printed invoice and summary. */
import { draftFromBilling, draftFromInstallment, invoiceName, invoicePayload, invoiceTotal, lineAmount, quickLines, renderInvoice, renderSummary, syncCounts } from "../../src/lib/invoice.js";

let failures = 0;
const check = (label, cond, detail = "") => {
  if (cond) console.log(`✓ ${label}`);
  else { console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`); failures++; }
};

const row = {
  projectId: 7, leadRate: 15, apptRate: 70,
  leads: [{ leadId: 1, name: "Lead One", on: "2026-12-02" }, { leadId: 2, name: "Matched", on: "2026-12-03", match: true },
    { leadId: 3, name: "Bad Lead", invalid: true }, { leadId: 4, name: "Billed Lead", invoiced: true }],
  appts: [{ appointmentId: 11, leadId: 21, name: "Lakeside Diner", on: "2026-12-04", statusText: "Sold", producer: "Pat Producer" },
    { appointmentId: 12, leadId: 22, name: "Service Station", invalid: true, statusText: "Invalid" },
    { appointmentId: 13, leadId: 23, name: "Billed Before", invoiced: true }],
};
const d = draftFromBilling(row, { from: "2026-12-01", to: "2026-12-15", today: "2026-12-16" });
check("a draft from the days: leads and appointments as lines at the project's rates, as many as are ticked",
  d.lines[0].key === "leads" && d.lines[0].qty === 2 && d.lines[0].rate === 15 && d.lines[1].key === "appts" && d.lines[1].qty === 1 && d.lines[1].rate === 70, JSON.stringify(d.lines));
const items = Object.fromEntries(d.items.map((i) => [i.name, i]));
check("valid and not billed before: ticked; invalid: listed, not ticked; on another invoice: listed, not to tick",
  items["Lead One"].billed && items.Matched.billed && items.Matched.match && !items["Bad Lead"].billed && items["Bad Lead"].invalid
  && !items["Billed Lead"].billed && items["Billed Lead"].elsewhere && items["Lakeside Diner"].billed && !items["Service Station"].billed && items["Billed Before"].elsewhere);
check("dated today, the days kept", d.invoiceDate === "2026-12-16" && d.from === "2026-12-01" && d.to === "2026-12-15" && d.projectId === 7);

const ticked = d.items.map((i) => (i.name === "Bad Lead" ? { ...i, billed: true } : i.name === "Lakeside Diner" ? { ...i, billed: false } : i));
const synced = syncCounts(d.lines, ticked);
check("the counts follow the ticks", synced[0].qty === 3 && synced[1].qty === 0, JSON.stringify(synced));

check("a line's amount, to the cent", lineAmount({ qty: 3, rate: 33.33 }) === 99.99 && lineAmount({ qty: -1, rate: 70 }) === -70 && lineAmount({ qty: "2", rate: "15.5" }) === 31);
check("the total, credits less", invoiceTotal([{ qty: 2, rate: 15 }, { qty: 1, rate: 70 }, { qty: -1, rate: 70 }, { qty: 1, rate: 0.1 }, { qty: 1, rate: 0.2 }]) === 30.3);
check("its name", invoiceName(1001) === "Invoice #1001" && invoiceName(null) === "Invoice");
const q = quickLines({ listFee: 250, selectFee: 50, setupFee: 0 });
check("quick lines priced from the plan; a credit", q.find((x) => x.key === "list").rate === 250 && q.find((x) => x.key === "select").rate === 50 && q.find((x) => x.key === "credit").credit);

const payload = invoicePayload({ ...d, lines: synced, items: ticked, note: "Thanks" });
check("what's saved: the lines, and the leads and appointments but one on another invoice",
  payload.project_id === 7 && payload.lines.length === 2 && payload.items.length === 5 && !payload.items.some((i) => i.name === "Billed Lead" || i.name === "Billed Before"), JSON.stringify(payload.items.map((i) => i.name)));
check("…each lead or appointment by its id, billed or not", payload.items.find((i) => i.name === "Lakeside Diner").appointment_id === 11 && payload.items.find((i) => i.name === "Lakeside Diner").billed === false
  && payload.items.find((i) => i.name === "Lead One").lead_id === 1 && payload.items.find((i) => i.name === "Lead One").appointment_id === null);

const inst = draftFromInstallment({ id: 5, projectId: 7, label: "Payment 3 of 6", amount: 1250, due: "2027-01-01" },
  [{ label: "Payment 1 of 6", amount: 1500, paidOn: "2026-11-01", invoiceNumber: 1001 }, { label: "Payment 2 of 6", amount: 1250, paidOn: "2026-12-01", invoiceNumber: null }],
  { today: "2026-12-24" });
check("an installment's invoice: the installment as its line, due when it is", inst.paymentId === 5 && inst.lines.length === 1 && inst.lines[0].rate === 1250 && inst.lines[0].label === "Payment 3 of 6" && inst.dueDate === "2027-01-01");
check("…a note of the installments paid, each with its invoice", /Installments paid/.test(inst.note) && /Payment 1 of 6: \$1500\.00 paid 2026-11-01 \(invoice #1001\)/.test(inst.note) && /Payment 2 of 6: \$1250\.00 paid 2026-12-01$/m.test(inst.note), inst.note);
check("…none paid yet: no note", draftFromInstallment({ id: 5, projectId: 7, label: "Payment 1 of 6", amount: 1, due: null }, [], { today: "2026-12-24" }).note === "");

const html = renderInvoice({
  invoice: { number: 1001, invoiceDate: "2026-12-16", dueDate: "2026-12-31", from: "2026-12-01", to: "2026-12-15", lines: [{ label: "Pre-qualified leads", qty: 2, rate: 15, amount: 30 }, { label: "Appointments <b>", qty: 1, rate: 70, amount: 70 }], total: 100, note: "Pay by ACH", showLeads: false },
  items: [{ kind: "appointment", name: "Lakeside Diner", on: "2026-12-04", status: "Sold", producer: "Pat Producer", billed: true },
    { kind: "appointment", name: "Service Station", status: "Invalid", billed: false }, { kind: "lead", name: "Lead One", billed: true }],
  client: { name: "Harbor Agency", contact: "Pat Contact", address: "1 Main St", city: "Springfield", state: "IL", zip: "62701" },
  project: "Harbor Appts", org: { name: "Signature Marketing", email: "info@example.test", phone: "" }, logo: "/brand/signature-marketing.png",
});
check("the printed invoice: number, dates, client and address, lines and total",
  /INVOICE/.test(html) && /#1001/.test(html) && /Dec 16, 2026/.test(html) && /Dec 1, 2026 – Dec 15, 2026/.test(html) && /Harbor Agency/.test(html) && /Springfield, IL 62701/.test(html)
  && /\$100\.00/.test(html) && /Pre-qualified leads/.test(html));
check("…the appointments by name, status and producer; one not billed said so", /Lakeside Diner<\/td><td>Sold<\/td><td>Pat Producer/.test(html) && /Not billed \(Invalid\)/.test(html));
check("…the leads only when asked, the note, and text escaped", !/Lead One/.test(html) && /Pay by ACH/.test(html) && /Appointments &lt;b&gt;/.test(html) && !/Appointments <b>/.test(html));
const fromRep = renderInvoice({ invoice: { number: 3, invoiceDate: "2026-12-16", lines: [], total: 0 }, client: { name: "X" }, org: { name: "Signature Marketing" }, sender: { name: "Rachel <Rep>", email: "rachel@example.test" } });
check("from its Sales Rep: their name and email, escaped", fromRep.includes('class="from">Rachel &lt;Rep&gt; · <a href="mailto:rachel@example.test">rachel@example.test</a>'));
check("…and no line without one", !html.includes('class="from"'));
check("a new invoice lists its leads by name to begin with", draftFromBilling({ leads: [], appts: [] }, { from: "2026-12-01", to: "2026-12-15", today: "2026-12-16" }).showLeads === true);
const withLeads = renderInvoice({ invoice: { number: 2, invoiceDate: "2026-12-16", lines: [], total: 0, showLeads: true, voided: true }, items: [{ kind: "lead", name: "Lead One", on: "2026-12-02", billed: true }], client: { name: "X" }, org: { name: "Signature Marketing" } });
check("…listed when asked; a voided one says VOID", /Lead One/.test(withLeads) && /VOID/.test(withLeads));

const sum = renderSummary({
  client: { name: "Harbor Agency" }, from: "2026-12-01", to: "2026-12-31", today: "2026-12-31", org: { name: "Signature Marketing" },
  invoices: [{ number: 1001, project: "Harbor Appts", from: "2026-12-01", to: "2026-12-15", lines: [{ label: "Appointments", qty: 2, rate: 70, amount: 140 }], total: 140 },
    { number: 1002, project: "Harbor DB", from: "2026-12-01", to: "2026-12-15", lines: [{ label: "Pre-qualified leads", qty: 3, rate: 15, amount: 45 }], total: 45 }],
});
check("the summary: each invoice with its lines, and the total of them", /SUMMARY/.test(sum) && /#1001 · Harbor Appts/.test(sum) && /#1002 · Harbor DB/.test(sum) && /\$185\.00/.test(sum));

console.log(failures ? `\n${failures} invoice check(s) failed.\n` : "\nAll invoice checks passed.\n");
process.exit(failures ? 1 : 0);

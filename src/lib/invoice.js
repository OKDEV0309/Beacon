/**
 * Invoices (Sean, Dec 2026, Billing phase 2): one per project, made from what it produced in the days billed (or from
 * an installment due), changed by hand (lines, prices, leads and appointments added), numbered, and printed like his
 * sample: the lines and their total, the appointments by name with their date, status and producer, the leads when
 * wanted. Also the summary of a client's invoices for a period. Pure: the pages, the print route and the tests share it.
 */

const cents = (n) => Math.round((Number(n) || 0) * 100);
const fromCents = (c) => Math.round(c) / 100;

/** A line's amount: its quantity at its price, to the cent. */
export const lineAmount = (l) => fromCents(Math.round((Number(l.qty ?? 1) || 0) * cents(l.rate)));

/** What the lines come to. */
export const invoiceTotal = (lines) => fromCents((lines ?? []).reduce((n, l) => n + cents(lineAmount(l)), 0));

/** The invoice's name: "Invoice #1001", or "Invoice" before it has a number. */
export const invoiceName = (number) => (number ? `Invoice #${number}` : "Invoice");

/** The quick lines to add (Sean's sample: List, Signature Select, Project Setup; and a credit), priced from the plan. */
export function quickLines(funding = {}) {
  return [
    { key: "list", label: "List", rate: Number(funding.listFee ?? 0) },
    { key: "select", label: "Signature Select", rate: Number(funding.selectFee ?? 0) },
    { key: "setup", label: "Project setup", rate: Number(funding.setupFee ?? 0) },
    { key: "credit", label: "Credit", rate: 0, credit: true },
  ];
}

/**
 * A new invoice from a project's billing in the days (getBilling()'s row): its pre-qualified leads and appointments as
 * lines (their quantity the leads and appointments ticked), each lead and appointment listed: ticked when it's valid
 * and not billed before; an invalid one listed, not ticked; one on another invoice listed, not to tick.
 */
export function draftFromBilling(row, { from, to, today }) {
  const appts = (row?.appts ?? []).map((a, i) => ({
    key: `a${a.appointmentId ?? i}`, kind: "appointment", appointmentId: a.appointmentId ?? null, leadId: a.leadId ?? null,
    name: a.name, on: a.on ?? null, status: a.statusText ?? null, producer: a.producer ?? null,
    billed: !a.invalid && !a.invoiced, invalid: Boolean(a.invalid), elsewhere: Boolean(a.invoiced), manual: false,
  }));
  const leads = (row?.leads ?? []).map((l, i) => ({
    key: `l${l.leadId ?? i}`, kind: "lead", leadId: l.leadId ?? null, name: l.name, on: l.on ?? null, match: Boolean(l.match),
    billed: !l.invalid && !l.invoiced, invalid: Boolean(l.invalid), elsewhere: Boolean(l.invoiced), manual: false,
  }));
  return {
    id: null, number: null, projectId: row?.projectId ?? null, paymentId: null,
    // The leads listed by name to begin with (Sean, Dec 2026: "show the names of the appts & leads that apply").
    invoiceDate: today, dueDate: today, from, to, showLeads: true, note: "",
    lines: [
      { key: "leads", label: "Pre-qualified leads", qty: leads.filter((x) => x.billed).length, rate: Number(row?.leadRate ?? 0) },
      { key: "appts", label: "Appointments", qty: appts.filter((x) => x.billed).length, rate: Number(row?.apptRate ?? 0) },
    ],
    items: [...appts, ...leads],
  };
}

/**
 * A new invoice for an installment due (Sean: "created based on the upcoming installment that's due (with notes on the
 * invoice for all installments already paid on each invoice)"): the installment as its line, and a note of those paid.
 *   payment    the installment: { id, label, amount, due, seq }
 *   paid       the project's installments paid: { label, amount, paidOn, invoiceNumber }
 */
export function draftFromInstallment(payment, paid, { today, usd = (n) => `$${Number(n).toFixed(2)}`, date = (d) => d }) {
  const lines = paid.length
    ? ["Installments paid:", ...paid.map((p) => `${p.label}: ${usd(p.amount)} paid ${date(p.paidOn)}${p.invoiceNumber ? ` (invoice #${p.invoiceNumber})` : ""}`)]
    : [];
  return {
    id: null, number: null, projectId: payment.projectId, paymentId: payment.id,
    invoiceDate: today, dueDate: payment.due ?? today, from: null, to: null, showLeads: false,
    note: lines.join("\n"),
    lines: [{ key: "installment", label: payment.label, qty: 1, rate: Number(payment.amount) }],
    items: [],
  };
}

/** The lead and appointment lines kept to the ones ticked: their quantity is the count. */
export function syncCounts(lines, items) {
  const count = (kind) => items.filter((i) => i.kind === kind && i.billed).length;
  return lines.map((l) => (l.key === "leads" ? { ...l, qty: count("lead") } : l.key === "appts" ? { ...l, qty: count("appointment") } : l));
}

/** What invoice_save() takes, from the editor's invoice. */
export function invoicePayload(inv) {
  return {
    id: inv.id ?? null, project_id: inv.projectId, payment_id: inv.paymentId ?? null,
    invoice_date: inv.invoiceDate || null, due_date: inv.dueDate || null, period_from: inv.from || null, period_to: inv.to || null,
    show_leads: Boolean(inv.showLeads), note: inv.note ?? "",
    lines: inv.lines.map((l) => ({ key: l.key ?? null, label: String(l.label ?? "").trim(), qty: Number(l.qty ?? 1) || 0, rate: Number(l.rate) || 0 })),
    // One on another invoice is that invoice's: left off this one.
    items: inv.items.filter((i) => !i.elsewhere).map((i) => ({
      kind: i.kind, lead_id: i.kind === "lead" ? i.leadId ?? null : null, appointment_id: i.kind === "appointment" ? i.appointmentId ?? null : null,
      name: String(i.name ?? "").trim(), on_date: i.on || null, status: i.status ?? null, producer: i.producer ?? null, billed: Boolean(i.billed),
    })),
  };
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (n) => Number(n ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const qtyText = (q) => (Number.isInteger(Number(q)) ? Number(q).toLocaleString("en-US") : String(Number(q)));
const day = (iso) => {
  if (!iso) return "";
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
};
const days = (from, to) => (from && to ? (from === to ? day(from) : `${day(from)} – ${day(to)}`) : "");

const STYLE = `
*{box-sizing:border-box}body{margin:0;padding:32px;background:#f3f4f6;font:14px/1.45 Arial,Helvetica,sans-serif;color:#111827}
.sheet{max-width:820px;margin:0 auto;background:#fff;padding:40px 44px;border-radius:8px}
.top{display:flex;justify-content:space-between;gap:24px;align-items:flex-start}
.org img{height:48px}.org p{margin:6px 0 0;color:#4b5563;font-size:12px}.org .from{margin-top:2px}.org .from a{color:#0e7490;text-decoration:none}
h1{margin:0;font-size:26px;letter-spacing:.12em;color:#0e7490;text-align:right}
.meta{margin-top:8px;font-size:13px;text-align:right}.meta div{margin-top:2px}.meta b{display:inline-block;min-width:70px;color:#4b5563;font-weight:600}
.to{margin-top:28px;display:flex;gap:48px}.to h2,.list h2{margin:0 0 4px;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#6b7280}
.to p{margin:0}
table{width:100%;border-collapse:collapse;margin-top:24px}th{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#6b7280;text-align:left;border-bottom:2px solid #e5e7eb;padding:8px 6px}
td{padding:8px 6px;border-bottom:1px solid #f0f1f3;vertical-align:top}.r{text-align:right;white-space:nowrap}
tfoot td{border:0;font-weight:700;font-size:16px;padding-top:14px}
.list{margin-top:28px}.list table{margin-top:6px;font-size:13px}.muted{color:#6b7280}
.note{margin-top:24px;white-space:pre-line;font-size:13px;color:#374151;border-left:3px solid #e5e7eb;padding-left:12px}
.thanks{margin-top:32px;font-size:12px;color:#6b7280;text-align:center}
.inv td{border-bottom:0;padding-top:2px;padding-bottom:2px;font-size:13px;color:#4b5563}.inv td:first-child{padding-left:22px}
.head td{border-top:1px solid #e5e7eb;font-weight:600;padding-top:10px}
@media print{body{padding:0;background:#fff}.sheet{padding:0;border-radius:0;max-width:none}}`;

const page = (title, body, { autoPrint = false } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head>
<body><div class="sheet">${body}</div>${autoPrint ? "<script>addEventListener('load', () => setTimeout(() => print(), 250));</script>" : ""}</body></html>`;

// `sender`: who it's from, the client's Sales Rep (Sean, Dec 2026), their email under the company's line.
const header = (org, logo, title, meta, sender = null) => `<div class="top">
<div class="org">${logo ? `<img src="${esc(logo)}" alt="${esc(org.name)}">` : `<strong>${esc(org.name)}</strong>`}
<p>${[org.name, org.email, org.phone].filter(Boolean).map(esc).join(" · ")}</p>
${sender?.email ? `<p class="from">${sender.name ? `${esc(sender.name)} · ` : ""}<a href="mailto:${esc(sender.email)}">${esc(sender.email)}</a></p>` : ""}</div>
<div><h1>${esc(title)}</h1><div class="meta">${meta.filter(([, v]) => v).map(([k, v]) => `<div><b>${esc(k)}</b> ${esc(v)}</div>`).join("")}</div></div></div>`;

const billTo = (client, project) => {
  const address = [client.address, [client.city, client.state].filter(Boolean).join(", ") + (client.zip ? ` ${client.zip}` : "")].map((s) => String(s ?? "").trim()).filter(Boolean);
  return `<div class="to"><div><h2>Bill to</h2><p><strong>${esc(client.name)}</strong></p>${client.contact ? `<p>${esc(client.contact)}</p>` : ""}
${address.map((a) => `<p>${esc(a)}</p>`).join("")}</div>${project ? `<div><h2>Project</h2><p>${esc(project)}</p></div>` : ""}</div>`;
};

/**
 * One invoice as a page to print (or save as a PDF from the print dialog).
 *   invoice  { number, invoiceDate, dueDate, from, to, lines, total, note, showLeads, voided }
 *   items    { kind, name, on, status, producer, billed }
 *   client   { name, contact, address, city, state, zip }; project its name; org { name, email, phone }; logo a URL
 *   sender   { name, email }: who it's from (invoiceSender()), or null
 */
export function renderInvoice({ invoice, items = [], client, project, org, sender = null, logo, autoPrint = false }) {
  const appts = items.filter((i) => i.kind === "appointment");
  const leads = items.filter((i) => i.kind === "lead" && i.billed);
  const title = invoiceName(invoice.number);
  const body = `${header(org, logo, invoice.voided ? "VOID" : "INVOICE", [
    ["Invoice", invoice.number ? `#${invoice.number}` : ""], ["Date", day(invoice.invoiceDate)], ["Due", day(invoice.dueDate)], ["Period", days(invoice.from, invoice.to)],
  ], sender)}
${billTo(client, project)}
<table><thead><tr><th>Description</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>
${invoice.lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="r">${qtyText(l.qty)}</td><td class="r">${money(l.rate)}</td><td class="r">${money(l.amount ?? lineAmount(l))}</td></tr>`).join("")}
</tbody><tfoot><tr><td colspan="3" class="r">Total</td><td class="r">${money(invoice.total ?? invoiceTotal(invoice.lines))}</td></tr></tfoot></table>
${appts.length ? `<div class="list"><h2>Appointments · ${appts.filter((a) => a.billed).length}</h2><table><thead><tr><th>Date</th><th>Business</th><th>Status</th><th>Producer</th></tr></thead><tbody>
${appts.map((a) => `<tr${a.billed ? "" : ' class="muted"'}><td>${day(a.on)}</td><td>${esc(a.name)}</td><td>${esc(a.billed ? a.status ?? "" : `Not billed${a.status ? ` (${a.status})` : ""}`)}</td><td>${esc(a.producer ?? "")}</td></tr>`).join("")}
</tbody></table></div>` : ""}
${invoice.showLeads && leads.length ? `<div class="list"><h2>Leads · ${leads.length}</h2><table><thead><tr><th>Date</th><th>Business</th></tr></thead><tbody>
${leads.map((l) => `<tr><td>${day(l.on)}</td><td>${esc(l.name)}</td></tr>`).join("")}</tbody></table></div>` : ""}
${invoice.note ? `<div class="note">${esc(invoice.note)}</div>` : ""}
<p class="thanks">Thank you for your business.</p>`;
  return page(`${title} · ${client.name}`, body, { autoPrint });
}

/**
 * A client's invoices for a period on one page (Sean: "the option of having one summary invoice for the given period"):
 * each invoice with its lines, and the total of them all. It bills nothing of its own.
 *   invoices  { number, invoiceDate, from, to, project, lines, total }
 */
export function renderSummary({ client, from, to, invoices, org, logo, today, autoPrint = false }) {
  const total = fromCents(invoices.reduce((n, i) => n + cents(i.total), 0));
  const body = `${header(org, logo, "SUMMARY", [["Date", day(today)], ["Period", days(from, to)], ["Invoices", String(invoices.length)]])}
${billTo(client, null)}
<table><thead><tr><th>Invoice</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>
${invoices.map((i) => `<tr class="head"><td>#${esc(i.number)} · ${esc(i.project)}${i.from ? ` <span class="muted">· ${esc(days(i.from, i.to))}</span>` : ""}</td><td></td><td></td><td class="r">${money(i.total)}</td></tr>
${i.lines.map((l) => `<tr class="inv"><td>${esc(l.label)}</td><td class="r">${qtyText(l.qty)}</td><td class="r">${money(l.rate)}</td><td class="r">${money(l.amount ?? lineAmount(l))}</td></tr>`).join("")}`).join("")}
</tbody><tfoot><tr><td colspan="3" class="r">Total</td><td class="r">${money(total)}</td></tr></tfoot></table>
<p class="thanks">Thank you for your business.</p>`;
  return page(`Summary · ${client.name}`, body, { autoPrint });
}

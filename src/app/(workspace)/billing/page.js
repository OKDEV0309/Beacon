import { Archive, CalendarCheck2, Download, FilePlus2, FileText, Printer, Receipt, Sheet, TrendingUp } from "lucide-react";
import Link from "@/components/shared/intent-link";
import Topbar from "@/components/layout/topbar";
import SectionHeader from "@/components/shared/section-header";
import ParamSelect from "@/components/shared/param-select";
import DateRangePicker from "@/components/shared/date-range-picker";
import ToneBadge from "@/components/shared/tone-badge";
import { Card } from "@/components/ui/card";
import { getBillingView, getSavedBills } from "@/features/billing/queries";
import PaymentTypeSelect from "@/features/billing/components/payment-type-select";
import SaveBill from "@/features/billing/components/save-bill";
import DeleteBill from "@/features/billing/components/delete-bill";
import InvoiceNumbers from "@/features/billing/components/invoice-numbers";
import { getInvoiceNumbers, getInvoices } from "@/features/billing/invoices";
import TableHeadFollow from "@/components/ui/table-head-follow";
import { invoiceName } from "@/lib/invoice";
import { BILLING_TYPES, SPLITS, billingLabel, paymentTypeLabel } from "@/lib/billing";
import { statusLabel } from "@/lib/appointment-updates";
import { usd } from "@/lib/funding";
import { clientSlug, mediumDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getBusinessToday } from "@/lib/server/business-day";
import { getCurrentUser } from "@/lib/server/session";

export const dynamic = "force-dynamic";

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const VIEWS = [
  { value: "projects", label: "By project", icon: Receipt },
  { value: "invoices", label: "Invoices", icon: FileText },
  { value: "bill", label: "Monthly bill", icon: Sheet },
  { value: "saved", label: "Saved bills", icon: Archive, admin: true },
];

/**
 * Billing (Sean, Dec 2026: "If I was running billing for all of my projects on the 16th, I would want to show by
 * project the # of leads that were developed from the 1st through the 16th and the # of appts that were held with appt
 * dates from the 1st through the 16th (not appts set in those dates)… the system would know if they were already added
 * to a prior invoice"): each project's leads developed and appointments held in the days picked (the 1st of the month
 * to today, to start with; any days, for a client billed every couple of months), by name with each appointment's
 * status, at the project's billing rates; what a prior invoice billed already is listed apart and not owed again.
 * By Sales Rep (yours, to start with, when you are one), client and how the project is billed.
 *
 * The monthly bill (Sean, Dec 2026: his spreadsheet, "Sheet1 shows the production and what's billed and Sheet2 shows
 * the cost breakdown for what we paid out and the profit/split… a report I can pull in a spreadsheet that's archived in
 * the system… or automatically updated throughout the billing period… good for projections"): the same, a line a
 * client (rep leads, match leads, appointments, the Lighthouse fee), what it cost an administrator in pay, the profit
 * and the split; downloaded as a spreadsheet, and saved as it stands under Saved bills.
 */
export default async function BillingPage({ searchParams }) {
  const sp = (await searchParams) ?? {};
  const [me, today] = await Promise.all([getCurrentUser(), getBusinessToday()]);
  const v = await getBillingView(sp, me, today);
  const { from, to, admin, type, repPick, clientPick, split, rows, sheet } = v;
  const view = VIEWS.some((x) => x.value === sp.view && (!x.admin || admin)) ? sp.view : "projects";
  const saved = view === "saved" ? await getSavedBills() : null;
  const [invoices, numbers] = view === "invoices" ? await Promise.all([getInvoices({ from, to }), admin ? getInvoiceNumbers() : null]) : [null, null];
  const shownInvoices = (invoices ?? []).filter((i) => (!admin || repPick === "all" || (repPick === "none" ? !i.salesRepId : String(i.salesRepId) === repPick))
    && (!clientPick || i.clientId === clientPick));

  const everyone = [...v.clients, ...v.everyone];
  const reps = [...new Map(everyone.filter((r) => r.salesRepId).map((r) => [r.salesRepId, r.salesRep ?? "Sales Rep"])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const repOptions = [
    { value: "all", label: "All sales reps" },
    ...reps.map(([id, name]) => ({ value: String(id), label: id === me?.id ? `${name} (you)` : name })),
    ...(everyone.some((r) => !r.salesRepId) ? [{ value: "none", label: "No Sales Rep" }] : []),
  ];
  // The clients to pick from: those with something in these days, and on the monthly bill those on a plan too.
  const pickable = view === "bill" ? [...sheetClients(v), ...v.byRep]
    : view === "invoices" ? [...v.byRep, ...(invoices ?? []).filter((i) => !admin || repPick === "all" || String(i.salesRepId) === repPick).map((i) => ({ clientId: i.clientId, client: i.client }))] : v.byRep;
  const clientOptions = [...new Map(pickable.map((r) => [r.clientId, r.client])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => ({ value: String(id), label: name }));
  const filtered = Boolean(sp.from || sp.to || clientPick || type !== "production" || (admin && repPick !== v.defaults.rep) || (sp.split && split !== 50));

  // The address with the filters as they are, and a change.
  const params = { from, to, rep: admin ? repPick : null, client: clientPick, type, split: split !== 50 ? split : null };
  const href = (path, extra = {}) => {
    const q = new URLSearchParams();
    for (const [k, val] of Object.entries({ ...params, ...extra })) if (val != null && val !== "") q.set(k, String(val));
    return `${path}?${q}`;
  };

  const total = rows.reduce((s, r) => s + r.sum.amount, 0);
  const leadsToBill = rows.reduce((s, r) => s + r.sum.leads.toBill.length, 0);
  const apptsToBill = rows.reduce((s, r) => s + r.sum.appts.toBill.length, 0);
  const days = `${mediumDate(from)} – ${mediumDate(to)}`;
  const sub = view === "bill"
    ? `${days} · ${usd(sheet.totals.total)} to bill · ${plural(sheet.lines.length, "client")}`
    : view === "saved" ? plural(saved?.length ?? 0, "saved bill")
      : view === "invoices" ? `${days} · ${plural(shownInvoices.length, "invoice")} · ${usd(shownInvoices.filter((i) => !i.voided).reduce((n, i) => n + i.total, 0))}`
      : `${days} · ${usd(total)} to bill · ${plural(leadsToBill, "lead")} · ${plural(apptsToBill, "appointment")} held`;

  return (
    <>
      <Topbar title="Billing" sub={sub} />
      <div className="flex-1 space-y-4 p-4 sm:p-6" data-billing-page data-billing-view={view}>
        <nav className="flex flex-wrap gap-1" aria-label="Billing views">
          {VIEWS.filter((x) => !x.admin || admin).map((x) => (
            <Link key={x.value} href={href("/billing", { view: x.value === "projects" ? null : x.value })} aria-current={view === x.value ? "page" : undefined}
              data-billing-tab={x.value}
              className={cn("flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors",
                view === x.value ? "border-primary/50 bg-primary/10 text-primary" : "border-[var(--panel-border)] text-muted-foreground hover:border-primary/40 hover:text-primary")}>
              <x.icon className="size-3.5" /> {x.label}
            </Link>
          ))}
        </nav>

        {view !== "saved" ? (
          <div className="flex flex-wrap items-center gap-2" data-billing-filters>
            <DateRangePicker fromName="from" toName="to" defaultFrom={from} defaultTo={to} maxDays={400} active />
            {admin ? <ParamSelect name="rep" label="Sales Rep" value={repPick} options={repOptions} placeholder={null} clears={["client"]} /> : null}
            <ParamSelect name="client" label="Client" value={clientPick ? String(clientPick) : ""} options={clientOptions} placeholder="All clients" clears={[]} />
            <ParamSelect name="type" label="Billed" value={type} options={BILLING_TYPES} placeholder={null} clears={[]} />
            {view === "bill" && admin ? <ParamSelect name="split" label="Split" value={String(split)} options={SPLITS} placeholder={null} clears={[]} /> : null}
            {filtered ? <Link href={view === "projects" ? "/billing" : `/billing?view=${view}`} className="text-xs text-muted-foreground hover:text-primary hover:underline" data-billing-clear>Clear filters</Link> : null}
          </div>
        ) : null}

        {v.missing || (view !== "projects" && v.sheetMissing) ? (
          <Card><p className="p-6 text-sm text-muted-foreground" data-billing-missing>
            Billing isn&apos;t set up on the database yet (migration {v.missing ? "20270611100000_billing.sql" : "20270612100000_billing_sheet.sql"}).
          </p></Card>
        ) : view === "bill" ? (
          <MonthlyBill sheet={sheet} admin={admin} canSetPayment={admin || me?.role === "manager"} days={days} download={href("/api/billing/sheet")} params={params} />
        ) : view === "saved" ? (
          <SavedBills saved={saved} />
        ) : view === "invoices" ? (
          <Invoices invoices={invoices} shown={shownInvoices} numbers={numbers} days={days}
            summary={clientPick ? `/api/billing/summary?client=${clientPick}&from=${from}&to=${to}&print=1` : null} />
        ) : !rows.length ? (
          <Card><p className="p-6 text-sm text-muted-foreground" data-billing-none>
            No leads developed or appointments held on these projects from {days}.
          </p></Card>
        ) : (
          <Card data-billing-projects>
            <SectionHeader label={`By project · ${rows.length} · ${usd(total)}`} icon={Receipt} />
            <ul className="divide-y divide-[var(--panel-border)]">
              {rows.map((r) => <ProjectBilling key={r.projectId} row={r} admin={admin} from={from} to={to} />)}
            </ul>
          </Card>
        )}
        {view !== "saved" && view !== "invoices" ? (
          <p className="text-xs text-muted-foreground">
            Leads count by the day they were developed (match leads, the day the Match Tool brought them); appointments by their appointment date (held), not the day they were set.
            One already billed on an invoice isn&apos;t owed again; an invalid one is listed and credited, and billed once it&apos;s rescheduled and valid.
            {view === "bill" ? " Lighthouse is the client's Signature Select fee charged in these days. Costs are the pay on what's billed: lead pay on the leads, and all pay on the appointments (setting, confirming, dec sheets), less chargebacks." : null}
          </p>
        ) : null}
      </div>
    </>
  );
}

/** The clients the monthly bill can list, before the client is picked. */
const sheetClients = (v) => v.clientsByRep.filter((c) => (c.plans ?? []).some((p) => p.plan && !p.stopped) || c.lighthouse > 0);

const num = "px-3 py-2 text-right tabular-nums";
const head = "px-3 py-2 text-right text-[0.62rem] font-bold uppercase tracking-[0.12em] text-muted-foreground whitespace-nowrap";
const rate = (r, n) => (r == null ? (n ? "Mixed" : "—") : usd(r));

/** The monthly bill: Sean's Sheet1 (what's billed, a line a client) and, an administrator's, Sheet2 (cost, profit, split). */
function MonthlyBill({ sheet, admin, canSetPayment, days, download, params }) {
  const { lines, totals } = sheet;
  if (!lines.length) {
    return <Card><p className="p-6 text-sm text-muted-foreground" data-billing-none>Nothing to bill for these clients from {days}.</p></Card>;
  }
  const actions = (
    <div className="flex items-center gap-2">
      <a href={download} data-billing-download
        className="flex items-center gap-1.5 rounded-md border border-[var(--panel-border)] px-2.5 py-1 text-[0.66rem] font-bold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary">
        <Download className="size-3.5" /> Spreadsheet
      </a>
      {admin ? <SaveBill params={params} days={days} /> : null}
    </div>
  );
  return (
    <>
      <Card data-billing-sheet>
        <SectionHeader label={`Bill · ${plural(lines.length, "client")} · ${usd(totals.total)}`} icon={Sheet} action={actions} />
        <div className="overflow-x-auto">
          <TableHeadFollow />
          <table className="w-full min-w-[1100px] text-sm">
            <thead className="relative z-10 border-b border-[var(--panel-border)] bg-card" data-billing-head="bill">
              <tr>
                <th className={cn(head, "text-left")}>Client</th>
                <th className={cn(head, "text-left")}>Contact</th>
                <th className={cn(head, "text-left")}>Payment</th>
                <th className={head}>Rep leads</th><th className={head}>Match leads</th><th className={head}>Total leads</th>
                <th className={head}>Lead rate</th><th className={head}>Lead bill</th>
                <th className={head}>Appts</th><th className={head}>Appt rate</th><th className={head}>Appt bill</th>
                <th className={head}>Lighthouse</th><th className={head}>Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--panel-border)]">
              {lines.map((l) => (
                <tr key={l.clientId} data-billing-line={l.clientId} className={cn(!l.total && "text-muted-foreground")}>
                  <td className="px-3 py-2 font-medium">
                    {admin ? <Link href={`/clients/${clientSlug(l.client)}`} className="hover:text-primary hover:underline">{l.client}</Link> : l.client}
                    {l.noRate?.length ? (
                      <div className="mt-0.5 text-xs font-normal text-rose-500" data-billing-no-rate>
                        {l.noRate.map((n, i) => (
                          <span key={`${n.projectId}-${n.kind}`}>{i ? "; " : ""}No {n.kind} rate set on {admin ? <Link href={`/projects/${n.projectId}`} className="underline">{n.project}</Link> : n.project}</span>
                        ))}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{l.contact ?? "—"}</td>
                  <td className="px-3 py-1">{canSetPayment ? <PaymentTypeSelect clientId={l.clientId} value={l.paymentType} client={l.client} /> : paymentTypeLabel(l.paymentType) || "—"}</td>
                  <td className={num} data-col="rep">{l.repLeads}</td>
                  <td className={num} data-col="match">{l.matchLeads}</td>
                  <td className={cn(num, "font-semibold")} data-col="leads">{l.leads}</td>
                  <td className={num}>{rate(l.leadRate, l.leads)}</td>
                  <td className={num} data-col="leadBill">{usd(l.leadBill)}</td>
                  <td className={cn(num, "font-semibold")} data-col="appts">{l.appts}</td>
                  <td className={num}>{rate(l.apptRate, l.appts)}</td>
                  <td className={num} data-col="apptBill">{usd(l.apptBill)}</td>
                  <td className={num} data-col="lighthouse">{usd(l.lighthouse)}</td>
                  <td className={cn(num, "font-semibold")} data-col="total">{usd(l.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-[var(--panel-border)] font-semibold" data-billing-totals>
              <tr>
                <td className="px-3 py-2" colSpan={3}>Total</td>
                <td className={num}>{totals.repLeads}</td><td className={num}>{totals.matchLeads}</td><td className={num}>{totals.leads}</td>
                <td /><td className={num}>{usd(totals.leadBill)}</td>
                <td className={num}>{totals.appts}</td><td /><td className={num}>{usd(totals.apptBill)}</td>
                <td className={num}>{usd(totals.lighthouse)}</td><td className={num} data-col="total">{usd(totals.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {sheet.costs ? (
        <Card data-billing-costs>
          <SectionHeader label={`Cost & profit · ${usd(totals.profit)} profit`} icon={TrendingUp} />
          <div className="overflow-x-auto">
            <TableHeadFollow />
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="relative z-10 border-b border-[var(--panel-border)] bg-card" data-billing-head="costs">
                <tr>
                  <th className={cn(head, "text-left")}>Client</th>
                  <th className={head}>Lead billing</th><th className={head}>Lead cost</th><th className={head}>Match lead billing</th>
                  <th className={head}>Appt billing</th><th className={head}>Appt cost</th>
                  <th className={head}>Lighthouse</th><th className={head}>Total billing</th><th className={head}>Total cost</th><th className={head}>Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--panel-border)]">
                {lines.map((l) => (
                  <tr key={l.clientId} data-billing-cost-line={l.clientId} className={cn(!l.total && !l.cost && "text-muted-foreground")}>
                    <td className="px-3 py-2 font-medium">{l.client}</td>
                    <td className={num}>{usd(l.leadBill)}</td><td className={num} data-col="leadCost">{usd(l.leadCost)}</td>
                    <td className={num} data-col="matchBill">{usd(l.matchBill)}</td>
                    <td className={num}>{usd(l.apptBill)}</td><td className={num} data-col="apptCost">{usd(l.apptCost)}</td>
                    <td className={num}>{usd(l.lighthouse)}</td>
                    <td className={cn(num, "font-semibold")}>{usd(l.total)}</td>
                    <td className={num} data-col="cost">{usd(l.cost)}</td>
                    <td className={cn(num, "font-semibold", l.profit < 0 && "text-rose-500")} data-col="profit">{usd(l.profit)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-[var(--panel-border)] font-semibold">
                <tr>
                  <td className="px-3 py-2">Total</td>
                  <td className={num}>{usd(totals.leadBill)}</td><td className={num}>{usd(totals.leadCost)}</td><td className={num}>{usd(totals.matchBill)}</td>
                  <td className={num}>{usd(totals.apptBill)}</td><td className={num}>{usd(totals.apptCost)}</td>
                  <td className={num}>{usd(totals.lighthouse)}</td><td className={num}>{usd(totals.total)}</td>
                  <td className={num}>{usd(totals.cost)}</td><td className={num}>{usd(totals.profit)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <dl className="grid grid-cols-2 gap-px border-t border-[var(--panel-border)] bg-[var(--panel-border)] sm:grid-cols-4" data-billing-summary>
            {[
              ["Total billing", totals.total, "total"], ["Total cost", totals.cost, "cost"], ["Profit", totals.profit, "profit"],
              [`Split (${totals.split}%)`, totals.splitAmount, "split"],
            ].map(([label, value, key]) => (
              <div key={key} className="bg-card px-5 py-3" data-billing-sum={key}>
                <dt className="text-[0.62rem] font-bold uppercase tracking-[0.12em] text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums">{usd(value)}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}
    </>
  );
}

/** The invoices dated in the days (Sean, Dec 2026): each to open, print or change; a client's summary; the numbering. */
function Invoices({ invoices, shown, numbers, days, summary }) {
  if (invoices === null) {
    return <Card><p className="p-6 text-sm text-muted-foreground" data-billing-missing>Invoices aren&apos;t set up on the database yet (migration 20270613100000_invoices.sql).</p></Card>;
  }
  const total = shown.filter((i) => !i.voided).reduce((n, i) => n + i.total, 0);
  const action = summary ? (
    <a href={summary} target="_blank" rel="noopener" data-billing-summary-invoice
      className="flex items-center gap-1.5 rounded-md border border-[var(--panel-border)] px-2.5 py-1 text-[0.66rem] font-bold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary">
      <Printer className="size-3.5" /> Summary invoice
    </a>
  ) : null;
  return (
    <>
      {numbers ? <Card className="px-5 py-3"><InvoiceNumbers first={numbers.first} next={numbers.next} /></Card> : null}
      <Card data-billing-invoices>
        <SectionHeader label={`Invoices · ${shown.length} · ${usd(total)}`} icon={FileText} action={action} />
        {shown.length ? (
          <div className="overflow-x-auto">
            <TableHeadFollow />
            <table className="w-full min-w-[860px] text-sm">
              <thead className="relative z-10 border-b border-[var(--panel-border)] bg-card">
                <tr>
                  <th className={cn(head, "text-left")}>Invoice</th><th className={cn(head, "text-left")}>Date</th><th className={cn(head, "text-left")}>Client</th>
                  <th className={cn(head, "text-left")}>Project</th><th className={cn(head, "text-left")}>Days billed</th><th className={head}>Total</th><th className={cn(head, "text-left")}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--panel-border)]">
                {shown.map((i) => (
                  <tr key={i.id} data-billing-invoice-row={i.id} className={cn(i.voided && "text-muted-foreground line-through decoration-muted-foreground/50")}>
                    <td className="px-3 py-2 font-medium"><Link href={`/billing/invoices/${i.id}`} className="hover:text-primary hover:underline">{invoiceName(i.number)}</Link></td>
                    <td className="whitespace-nowrap px-3 py-2">{mediumDate(i.invoiceDate)}</td>
                    <td className="px-3 py-2">{i.client}</td>
                    <td className="px-3 py-2 text-muted-foreground">{i.project}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{i.from && i.to ? `${mediumDate(i.from)} – ${mediumDate(i.to)}` : i.paymentId ? "Installment" : "—"}</td>
                    <td className={cn(num, "font-semibold")}>{usd(i.total)}</td>
                    <td className="px-3 py-2">{i.voided ? <ToneBadge tone="rose">Void</ToneBadge> : i.paidAt ? <ToneBadge tone="emerald">Paid</ToneBadge> : <ToneBadge tone="amber">Unpaid</ToneBadge>}{!i.voided && i.sharedAt ? <span className="ml-1.5" data-billing-invoice-sent><ToneBadge tone="sky">Sent</ToneBadge></span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="p-6 text-sm text-muted-foreground" data-billing-invoices-none>No invoices dated {days}. Make one from a project under By project.</p>}
        {!summary && shown.length ? <p className="border-t border-[var(--panel-border)] px-5 py-2 text-xs text-muted-foreground">Pick a client for their summary invoice of these days.</p> : null}
      </Card>
    </>
  );
}

/** The bills saved, to download as they were or delete. */
function SavedBills({ saved }) {
  if (saved === null) {
    return <Card><p className="p-6 text-sm text-muted-foreground" data-billing-missing>Saved bills aren&apos;t set up on the database yet (migration 20270612100000_billing_sheet.sql).</p></Card>;
  }
  if (!saved.length) {
    return <Card><p className="p-6 text-sm text-muted-foreground" data-billing-saved-none>No bills saved yet. Open Monthly bill, pick the days and choose Save bill.</p></Card>;
  }
  return (
    <Card data-billing-saved>
      <SectionHeader label={`Saved bills · ${saved.length}`} icon={Archive} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-[var(--panel-border)]">
            <tr>
              <th className={cn(head, "text-left")}>Days</th><th className={cn(head, "text-left")}>Label</th>
              <th className={head}>Total billing</th><th className={head}>Profit</th><th className={head}>Split</th>
              <th className={cn(head, "text-left")}>Saved</th><th className={head}><span className="sr-only">Download or delete</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--panel-border)]">
            {saved.map((b) => {
              const name = `${mediumDate(b.from)} – ${mediumDate(b.to)}`;
              return (
                <tr key={b.id} data-billing-saved-row={b.id}>
                  <td className="whitespace-nowrap px-3 py-2 font-medium">{name}</td>
                  <td className="px-3 py-2">{b.label || <span className="text-muted-foreground">—</span>}</td>
                  <td className={num}>{usd(b.totals.total)}</td>
                  <td className={num}>{b.totals.profit == null ? "—" : usd(b.totals.profit)}</td>
                  <td className={num}>{b.totals.splitAmount == null ? "—" : `${usd(b.totals.splitAmount)} (${b.totals.split}%)`}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{mediumDate(String(b.savedAt).slice(0, 10))}{b.savedBy ? ` · ${b.savedBy}` : ""}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <a href={`/api/billing/sheet?saved=${b.id}`} aria-label={`Download ${name}`} data-billing-saved-download={b.id}
                        className="rounded p-1 text-muted-foreground hover:bg-primary/10 hover:text-primary"><Download className="size-4" /></a>
                      <DeleteBill id={b.id} name={name} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** A project's line: what it comes to, and (opened) its appointments and leads by name. */
function ProjectBilling({ row: r, admin, from, to }) {
  const { leads, appts, amount } = r.sum;
  const matched = leads.toBill.filter((l) => l.match).length;
  return (
    <li data-billing-project={r.projectId}>
      <details className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-muted/40">
          <span className="min-w-56 flex-1">
            <span className="font-medium">{r.client}</span>
            <span className="text-muted-foreground"> · {admin ? <Link href={`/projects/${r.projectId}`} className="hover:text-primary hover:underline">{r.project}</Link> : r.project}</span>
            {admin && r.salesRep ? <span className="ml-2 text-xs text-muted-foreground">{r.salesRep}</span> : null}
          </span>
          <ToneBadge tone={r.plan === "monthly" ? "cyan" : r.plan ? "violet" : "slate"}>{billingLabel(r.plan, r.billing)}{r.stopped ? " · stopped" : ""}</ToneBadge>
          <span className="w-48 text-sm tabular-nums" data-billing-leads={leads.toBill.length}>
            {plural(leads.toBill.length, "lead")}{r.leadRate ? <span className="text-muted-foreground"> × {usd(r.leadRate)}</span> : null}
            {matched ? <span className="text-muted-foreground" data-billing-matched={matched}> · {matched} matched</span> : null}
          </span>
          <span className="w-56 text-sm tabular-nums" data-billing-appts={appts.toBill.length}>
            {plural(appts.toBill.length, "appt")}{r.apptRate ? <span className="text-muted-foreground"> × {usd(r.apptRate)}</span> : null}
            {appts.invalid.length ? <span className="text-rose-500"> · {appts.invalid.length} invalid</span> : null}
          </span>
          <span className="w-36 text-xs text-muted-foreground" data-billing-invoiced={leads.invoiced.length + appts.invoiced.length}>
            {leads.invoiced.length + appts.invoiced.length ? `${leads.invoiced.length + appts.invoiced.length} billed already` : ""}
          </span>
          <span className="w-24 text-right font-semibold tabular-nums" data-billing-amount>{usd(amount)}</span>
        </summary>
        <div className="grid gap-4 px-5 pb-4 lg:grid-cols-2">
          <BillingList title="Appointments held" icon={CalendarCheck2} items={r.appts} empty="No appointments held in these days."
            render={(a) => (
              <>
                <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{mediumDate(a.on)}</span>
                <Link href={`/leads/${a.leadId}`} className="min-w-0 flex-1 truncate hover:text-primary hover:underline">{a.name}</Link>
                <span className="shrink-0 text-xs text-muted-foreground">{[a.invalid ? null : statusLabel(a.status), a.producer].filter(Boolean).join(" · ")}</span>
              </>
            )} />
          <BillingList title="Leads" icon={Receipt} items={r.leads} empty="No leads developed or matched in these days."
            render={(l) => (
              <>
                <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{mediumDate(l.on)}</span>
                <Link href={`/leads/${l.leadId}`} className="min-w-0 flex-1 truncate hover:text-primary hover:underline">{l.name}</Link>
                {l.match ? <ToneBadge tone="violet">Match</ToneBadge> : null}
              </>
            )} />
          <div className="flex flex-wrap items-center gap-3 lg:col-span-2">
            <Link href={`/billing/invoices/new?project=${r.projectId}&from=${from}&to=${to}`} data-billing-invoice={r.projectId}
              className="flex items-center gap-1.5 rounded-md border border-primary/40 px-2.5 py-1 text-xs font-semibold text-primary hover:bg-primary/10">
              <FilePlus2 className="size-3.5" /> Make an invoice for these days
            </Link>
            {r.invoices.length ? (
              <p className="text-xs text-muted-foreground" data-billing-prior>
                Invoiced in these days: {r.invoices.map((i, n) => (
                  <span key={i.id}>{n ? ", " : ""}<Link href={`/billing/invoices/${i.id}`} className="hover:text-primary hover:underline">{mediumDate(i.date)} ({usd(i.total)})</Link></span>
                ))}
              </p>
            ) : null}
          </div>
        </div>
      </details>
    </li>
  );
}

function BillingList({ title, icon: Icon, items, empty, render }) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-1.5 text-[0.66rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">
        <Icon className="size-3.5" /> {title} · {items.length}
      </div>
      {items.length ? (
        <ul className="space-y-1 text-sm">
          {items.map((i) => (
            <li key={i.appointmentId ?? i.leadId} className="flex items-center gap-2" data-billing-item={i.invoiced ? "invoiced" : i.invalid ? "invalid" : "bill"}>
              {render(i)}
              {i.invoiced ? <ToneBadge tone="slate">Billed</ToneBadge> : i.invalid ? <ToneBadge tone="rose">Invalid</ToneBadge> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">{empty}</p>}
    </div>
  );
}

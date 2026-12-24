import { CalendarCheck2, Receipt } from "lucide-react";
import Link from "@/components/shared/intent-link";
import Topbar from "@/components/layout/topbar";
import SectionHeader from "@/components/shared/section-header";
import ParamSelect from "@/components/shared/param-select";
import DateRangePicker from "@/components/shared/date-range-picker";
import ToneBadge from "@/components/shared/tone-badge";
import { Card } from "@/components/ui/card";
import { getBilling } from "@/features/billing/queries";
import { BILLING_TYPES, billingLabel, defaultRange, ofBillingType, summarizeBilling } from "@/lib/billing";
import { statusLabel } from "@/lib/appointment-updates";
import { usd } from "@/lib/funding";
import { mediumDate } from "@/lib/format";
import { getBusinessToday } from "@/lib/server/business-day";
import { getCurrentUser } from "@/lib/server/session";

export const dynamic = "force-dynamic";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[1-9]\d*$/;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * Billing (Sean, Dec 2026: "If I was running billing for all of my projects on the 16th, I would want to show by
 * project the # of leads that were developed from the 1st through the 16th and the # of appts that were held with appt
 * dates from the 1st through the 16th (not appts set in those dates)… the system would know if they were already added
 * to a prior invoice"): each project's leads developed and appointments held in the days picked (the 1st of the month
 * to today, to start with; any days, for a client billed every couple of months), by name with each appointment's
 * status, at the project's billing rates; what a prior invoice billed already is listed apart and not owed again.
 * By Sales Rep (yours, to start with, when you are one), client and how the project is billed.
 */
export default async function BillingPage({ searchParams }) {
  const sp = (await searchParams) ?? {};
  const [me, today] = await Promise.all([getCurrentUser(), getBusinessToday()]);
  const start = defaultRange(today);
  const from = ISO.test(String(sp.from ?? "")) ? sp.from : start.from;
  const to = ISO.test(String(sp.to ?? "")) && sp.to >= from ? sp.to : from > start.to ? from : start.to;
  const { rows: everyone, missing } = await getBilling(from, to);
  const admin = me?.role === "admin";
  const rep = everyone.some((r) => r.salesRepId === me?.id);

  const type = BILLING_TYPES.some((t) => t.value === sp.type) ? sp.type : "production";
  const repPick = sp.rep === "all" || sp.rep === "none" || ID.test(String(sp.rep ?? "")) ? sp.rep : admin && rep ? String(me.id) : "all";
  const clientPick = ID.test(String(sp.client ?? "")) ? Number(sp.client) : null;
  const byRep = everyone.filter((r) => !admin || repPick === "all" || (repPick === "none" ? !r.salesRepId : String(r.salesRepId) === repPick));
  const rows = byRep.filter((r) => ofBillingType(r, type) && (!clientPick || r.clientId === clientPick))
    .map((r) => ({ ...r, sum: summarizeBilling(r) }));

  const reps = [...new Map(everyone.filter((r) => r.salesRepId).map((r) => [r.salesRepId, r.salesRep ?? "Sales Rep"])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const repOptions = [
    { value: "all", label: "All sales reps" },
    ...reps.map(([id, name]) => ({ value: String(id), label: id === me?.id ? `${name} (you)` : name })),
    ...(everyone.some((r) => !r.salesRepId) ? [{ value: "none", label: "No Sales Rep" }] : []),
  ];
  const clientOptions = [...new Map(byRep.map((r) => [r.clientId, r.client])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => ({ value: String(id), label: name }));
  const filtered = Boolean(sp.from || sp.to || clientPick || type !== "production" || (admin && repPick !== (rep ? String(me.id) : "all")));

  const total = rows.reduce((s, r) => s + r.sum.amount, 0);
  const leadsToBill = rows.reduce((s, r) => s + r.sum.leads.toBill.length, 0);
  const apptsToBill = rows.reduce((s, r) => s + r.sum.appts.toBill.length, 0);
  const days = `${mediumDate(from)} – ${mediumDate(to)}`;

  return (
    <>
      <Topbar title="Billing" sub={`${days} · ${usd(total)} to bill · ${plural(leadsToBill, "lead")} · ${plural(apptsToBill, "appointment")} held`} />
      <div className="flex-1 space-y-4 p-4 sm:p-6" data-billing-page>
        <div className="flex flex-wrap items-center gap-2" data-billing-filters>
          <DateRangePicker fromName="from" toName="to" defaultFrom={from} defaultTo={to} maxDays={400} active />
          {admin ? <ParamSelect name="rep" label="Sales Rep" value={repPick} options={repOptions} placeholder={null} clears={["client"]} /> : null}
          <ParamSelect name="client" label="Client" value={clientPick ? String(clientPick) : ""} options={clientOptions} placeholder="All clients" clears={[]} />
          <ParamSelect name="type" label="Billed" value={type} options={BILLING_TYPES} placeholder={null} clears={[]} />
          {filtered ? <Link href="/billing" className="text-xs text-muted-foreground hover:text-primary hover:underline" data-billing-clear>Clear filters</Link> : null}
        </div>

        {missing ? (
          <Card><p className="p-6 text-sm text-muted-foreground" data-billing-missing>
            Billing isn&apos;t set up on the database yet (migration 20270611100000_billing.sql).
          </p></Card>
        ) : !rows.length ? (
          <Card><p className="p-6 text-sm text-muted-foreground" data-billing-none>
            No leads developed or appointments held on these projects from {days}.
          </p></Card>
        ) : (
          <Card data-billing-projects>
            <SectionHeader label={`By project · ${rows.length} · ${usd(total)}`} icon={Receipt} />
            <ul className="divide-y divide-[var(--panel-border)]">
              {rows.map((r) => <ProjectBilling key={r.projectId} row={r} admin={admin} />)}
            </ul>
          </Card>
        )}
        <p className="text-xs text-muted-foreground">
          Leads count by the day they were developed; appointments by their appointment date (held), not the day they were set.
          One already billed on an invoice isn&apos;t owed again; an invalid one is listed and credited, and billed once it&apos;s rescheduled and valid.
        </p>
      </div>
    </>
  );
}

/** A project's line: what it comes to, and (opened) its appointments and leads by name. */
function ProjectBilling({ row: r, admin }) {
  const { leads, appts, amount } = r.sum;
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
          <span className="w-40 text-sm tabular-nums" data-billing-leads={leads.toBill.length}>
            {plural(leads.toBill.length, "lead")}{r.leadRate ? <span className="text-muted-foreground"> × {usd(r.leadRate)}</span> : null}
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
          <BillingList title="Leads developed" icon={Receipt} items={r.leads} empty="No leads developed in these days."
            render={(l) => (
              <>
                <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{mediumDate(l.on)}</span>
                <Link href={`/leads/${l.leadId}`} className="min-w-0 flex-1 truncate hover:text-primary hover:underline">{l.name}</Link>
              </>
            )} />
          {r.invoices.length ? (
            <p className="text-xs text-muted-foreground lg:col-span-2" data-billing-prior>
              Invoiced in these days: {r.invoices.map((i) => `${mediumDate(i.date)} (${usd(i.total)})`).join(", ")}
            </p>
          ) : null}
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

import Link from "@/components/shared/intent-link";
import { AlarmClock, CalendarClock, CheckCheck, Crown, Hourglass, Wallet } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import SectionHeader from "@/components/shared/section-header";
import { Card } from "@/components/ui/card";
import { PaymentList } from "@/features/funding/components/funding-card";
import { getPaymentsDue } from "@/features/funding/queries";
import { fundingTotals, usd } from "@/lib/funding";
import { getBusinessToday } from "@/lib/server/business-day";
import { getCurrentUser } from "@/lib/server/session";
import ToneBadge from "@/components/shared/tone-badge";
import SelectDialog from "@/features/clients/components/select-dialog";
import { getRepSelectClients } from "@/features/clients/select-queries";
import { mediumDate } from "@/lib/format";
import { dollars, selectBrief, termSummary } from "@/lib/signature-select";
import ParamSelect from "@/components/shared/param-select";
import DateRangePicker from "@/components/shared/date-range-picker";

export const dynamic = "force-dynamic";

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[1-9]\d*$/;

// Payment type (Sean, Dec 2026: "a filter for production payments, subscription payments, or all").
const TYPES = [
  { value: "production", label: "Production (billed for what we produce)" },
  { value: "installments", label: "Installments & paid in advance" },
];
const isProduction = (p) => p.kind === "monthly" || p.kind === "accruing" || p.kind === "invoice";

/**
 * Payments Due (client, Nov 2026: Program Funding): the payments of the clients a Sales Rep
 * looks after (an administrator, every client's): overdue, due in the next 30 days, later, and
 * those paid in the last 60 days. Each marked paid here (QuickBooks keeps the money); a client
 * taking payment reminders can be emailed one. The Sales Rep is told 5 days before each is due.
 * An administrator who is a Sales Rep too sees only their own clients' (and those with no Sales
 * Rep yet): the database keeps them to those (client, Nov 2026: "only show the project funding
 * info for us at the sales rep level").
 */
export default async function PaymentsPage({ searchParams }) {
  const sp = (await searchParams) ?? {};
  const [me, today] = await Promise.all([getCurrentUser(), getBusinessToday()]);
  const [everyone, selectClients] = await Promise.all([getPaymentsDue(today), getRepSelectClients(me?.id)]);
  const admin = me?.role === "admin";
  const rep = everyone.some((p) => p.salesRepId === me?.id);

  // Filters (Sean, Dec 2026): by Sales Rep (yours to start with, when you are one; or all), client,
  // payment type and when it is due. Soonest due first.
  const type = TYPES.some((t) => t.value === sp.type) ? sp.type : "";
  const repPick = sp.rep === "all" || sp.rep === "none" || ID.test(String(sp.rep ?? "")) ? sp.rep : admin && rep ? String(me.id) : "all";
  const clientPick = ID.test(String(sp.client ?? "")) ? Number(sp.client) : null;
  const from = ISO.test(String(sp.from ?? "")) ? sp.from : null;
  const to = ISO.test(String(sp.to ?? "")) ? sp.to : null;
  const repOk = (p) => !admin || repPick === "all" || (repPick === "none" ? !p.salesRepId : String(p.salesRepId) === repPick);
  const byRep = everyone.filter(repOk);
  const all = byRep.filter((p) =>
    (!type || (type === "production") === isProduction(p))
    && (!clientPick || p.clientId === clientPick)
    && (!from || (p.due && p.due >= from)) && (!to || (p.due && p.due <= to)));
  const reps = [...new Map(everyone.filter((p) => p.salesRepId).map((p) => [p.salesRepId, p.salesRep ?? "Sales Rep"])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const repOptions = [
    { value: "all", label: "All sales reps" },
    ...reps.map(([id, name]) => ({ value: String(id), label: id === me?.id ? `${name} (you)` : name })),
    ...(everyone.some((p) => !p.salesRepId) ? [{ value: "none", label: "No Sales Rep" }] : []),
  ];
  const clientOptions = [...new Map(byRep.filter((p) => p.clientId).map((p) => [p.clientId, p.client])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => ({ value: String(id), label: name }));
  const filtered = Boolean(type || clientPick || from || to || (admin && repPick !== (rep ? String(me.id) : "all")));

  const soon = addDays(today, 30);
  const building = all.filter((p) => p.kind === "accruing" && p.amount > 0);
  const unpaid = all.filter((p) => !p.paidAt && p.kind !== "accruing");
  const groups = [
    { key: "overdue", label: "Overdue", icon: AlarmClock, rows: unpaid.filter((p) => p.due && p.due < today) },
    { key: "soon", label: "Due in the next 30 days", icon: CalendarClock, rows: unpaid.filter((p) => p.due && p.due >= today && p.due <= soon) },
    { key: "building", label: "Building now · billed when the period ends", icon: Hourglass, rows: building },
    { key: "later", label: "Later", icon: Wallet, rows: unpaid.filter((p) => !p.due || p.due > soon) },
    { key: "paid", label: "Paid in the last 60 days", icon: CheckCheck,
      rows: all.filter((p) => p.paidAt).sort((a, b) => b.paidAt.localeCompare(a.paidAt)) },
  ];
  const owed = fundingTotals(unpaid).billed;
  const overdue = fundingTotals(groups[0].rows).billed;
  // Whose payment it is: the client and project (the project's page, for an administrator), and its Sales Rep.
  const extra = (p) => (
    <span className="ml-2 text-xs font-normal text-muted-foreground">
      {p.client} · {admin ? <Link href={`/projects/${p.projectId}`} className="hover:text-primary hover:underline">{p.project}</Link> : p.project}
      {admin && p.salesRep ? ` · ${p.salesRep}` : ""}
    </span>
  );

  return (
    <>
      <Topbar title="Payments Due" sub={`${usd(owed)} still owed${overdue ? ` · ${usd(overdue)} overdue` : ""}${!admin || repPick === String(me?.id) ? " · your clients" : ""}`} />
      <div className="flex-1 space-y-4 p-4 sm:p-6" data-payments-page>
        {everyone.length ? (
          <div className="flex flex-wrap items-center gap-2" data-payments-filters>
            {admin ? <ParamSelect name="rep" label="Sales Rep" value={repPick} options={repOptions} placeholder={null} clears={["client"]} /> : null}
            <ParamSelect name="client" label="Client" value={clientPick ? String(clientPick) : ""} options={clientOptions} placeholder="All clients" clears={[]} />
            <ParamSelect name="type" label="Payment type" value={type} options={TYPES} placeholder="All payments" clears={[]} />
            <DateRangePicker fromName="from" toName="to" defaultFrom={from} defaultTo={to} maxDays={3660} active={Boolean(from || to)} />
            {filtered ? <Link href="/payments" className="text-xs text-muted-foreground hover:text-primary hover:underline" data-payments-clear>Clear filters</Link> : null}
          </div>
        ) : null}
        {everyone.length && !groups.some((g) => g.rows.length) ? (
          <Card><p className="p-6 text-sm text-muted-foreground" data-payments-none>No payments match these filters.</p></Card>
        ) : null}
        {everyone.length === 0 ? (
          <Card><p className="p-6 text-sm text-muted-foreground">
            No payments yet. They come from each project&apos;s Program Funding{admin ? ", set under Edit on the project's page" : ""}.
          </p></Card>
        ) : null}
        {groups.filter((g) => g.rows.length).map((g) => (
          <Card key={g.key} data-payments-group={g.key}>
            <SectionHeader label={`${g.label} · ${g.rows.length} · ${usd(fundingTotals(g.rows).billed)}`} icon={g.icon} />
            <PaymentList payments={g.rows} today={today} reminders={(p) => p.reminders} extra={extra} />
          </Card>
        ))}
        {/* Their clients' Signature Select (Sean, Nov 2026): the Sales Rep's to keep, and to end when a client stops paying. */}
        {selectClients.length ? (
          <Card id="select" data-select-clients>
            <SectionHeader label={`Signature Select · your clients · ${selectClients.length}`} icon={Crown} />
            <ul className="divide-y divide-[var(--panel-border)] text-sm">
              {selectClients.map((c) => {
                const b = selectBrief(c.terms, today);
                const now = b?.term;
                const sum = now ? termSummary(now, today) : null;
                return (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5" data-select-client={c.id}>
                    <span className="font-medium">{c.name}</span>
                    {b ? <ToneBadge tone={b.tone}>{b.label.startsWith("Starts ") ? `Starts ${mediumDate(now.starts_on)}` : b.label}</ToneBadge> : <span className="text-xs text-muted-foreground">Not on Signature Select</span>}
                    {now?.ends_on && b.tone === "emerald" ? <span className="text-xs text-muted-foreground">ends {mediumDate(now.ends_on)}</span> : null}
                    {sum?.months ? <span className="text-xs text-muted-foreground">{sum.months} month{sum.months === 1 ? "" : "s"} · {dollars(sum.charged)} so far</span> : null}
                    <span className="ml-auto"><SelectDialog client={{ id: c.id, name: c.name }} terms={c.terms} today={today} /></span>
                  </li>
                );
              })}
            </ul>
          </Card>
        ) : null}
      </div>
    </>
  );
}

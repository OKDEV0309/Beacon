import Link from "@/components/shared/intent-link";
import { BackLink } from "@/components/layout/screen-trail";
import { notFound } from "next/navigation";
import { FileText, FolderKanban, Target, CalendarCheck, Percent, Palette, UserX } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import ToneBadge from "@/components/shared/tone-badge";
import StatTile from "@/components/shared/stat-tile";
import SectionHeader from "@/components/shared/section-header";
import { Card } from "@/components/ui/card";
import { clientSlug, mediumDate } from "@/lib/format";
import { getClientBySlug, getAgencyGroups, getTimeZones } from "@/features/clients/queries";
import ClientForm from "@/features/clients/components/client-form";
import { getCampaignTypes } from "@/features/campaign-types/queries";
import RowActions from "@/components/shared/row-actions";
import { deleteCompany } from "@/features/clients/actions";
import { getSalesReps } from "@/features/users/queries";
import { getProjects } from "@/features/projects/queries";
import { getLeadStats } from "@/features/stats/queries";
import CalendarSection from "@/features/calendar/components/calendar-section";
import { otherParams } from "@/features/dashboard/views";
import ConversionLines from "@/features/stats/components/conversion-lines";
import { pctLabel, shapeStats, statsLine } from "@/lib/lead-stats";
import { getBusinessTimeZone, getBusinessToday } from "@/lib/server/business-day";
import { getClientDashboard, getClientPipeline, getClientSales, salesRangeOf } from "@/features/dashboard/queries";
import SalePipeline from "@/features/dashboard/components/sale-pipeline";
import PaymentRemindersSwitch from "@/features/funding/components/payment-reminders-switch";
import { PIPELINE_PERIODS, pipelineMonths, pipelineTile, resultsTile } from "@/features/dashboard/client-tiles";
import PeriodSwitch from "@/features/dashboard/components/period-switch";
import PictureUpload from "@/components/shared/picture-upload";
import WebsiteForm from "@/features/clients/components/website-form";
import { setClientLogo } from "@/features/clients/actions";
import { imageUrl } from "@/lib/images";
import { subscriptionNotice } from "@/lib/subscription";
import { getCurrentUser } from "@/lib/server/session";
import { currentTerm } from "@/lib/signature-select";
import { listClientRemovals } from "@/features/removals/queries";
import RemovalList from "@/features/removals/components/removal-list";
import { getClientInvoices } from "@/features/billing/invoices";
import ClientInvoicesSwitch from "@/features/billing/components/client-invoices-switch";
import { invoiceName } from "@/lib/invoice";
import { usd } from "@/lib/funding";

export const dynamic = "force-dynamic";
// Deleting a client takes its projects' names with it: thousands, on a big list (Dec 2026).
export const maxDuration = 300;

const statusTone = { Active: "emerald", Paused: "amber", Draft: "slate", Completed: "sky" };

function Field({ label, children }) {
  return (
    <div>
      <div className="eyebrow">{label}</div>
      <div className="mt-1 text-sm">{children ?? "—"}</div>
    </div>
  );
}

export default async function ClientProfile({ params, searchParams }) {
  const { slug } = await params;
  const sp = await searchParams;
  const up = pipelineMonths(sp?.up);
  const [c, projects, today, groups, zones, reps, me, campaignTypes] = await Promise.all([getClientBySlug(slug), getProjects(), getBusinessToday(), getAgencyGroups(), getTimeZones(), getSalesReps(), getCurrentUser(), getCampaignTypes()]);
  if (!c) notFound();
  // Signature Select (Sean, Nov 2026): an administrator's and the client's Sales Rep's to see and change.
  const canSelect = me?.role === "admin" || (Boolean(me?.id) && c.salesRepId === me.id);

  const clientProjects = projects.filter((p) => p.clientId === c.id);
  const delivery = `leads-${slug}@signaturemktg.net`;
  // The client calendar: every project's appointments together. A lead project's calendar is its appointment project's:
  // when that leaves one, time is blocked out and noted on it here.
  const calendars = [...new Set(clientProjects.map((p) => p.raw?.appt_project_id ?? p.id))];
  const [stats, results, pipeline, sales, removals, invoices] = await Promise.all([
    getLeadStats({ companyId: c.id }),
    // As the client's own dashboard has them (Sean, Oct 2026): how their appointments turned out, and what is coming up.
    getClientDashboard({ companyId: c.id }).then((d) => d.results),
    getClientPipeline({ months: up, companyId: c.id }),
    // A range of days, ?sf=&st= (Sean, Dec 2026), else the campaign year.
    getClientSales({ companyId: c.id, projectId: /^[1-9]\d{0,17}$/.test(sp?.sp ?? "") ? sp.sp : null, ...salesRangeOf(sp) }),
    // Names left off this client's lists (Oct 2026), kept out of the lists pulled for them later.
    listClientRemovals(c.id),
    // Its invoices (Sean, Dec 2026: "saved on the client record"): those who see its funding (an administrator; its Sales Rep).
    ["admin", "manager"].includes(me?.role) ? getClientInvoices(c.id).catch(() => null) : null,
  ]);
  const s = stats.total;
  // Its Signature Select's end (Sean, Nov 2026), not the old End date.
  const term = currentTerm(c.selectTerms, today);
  const notice = term && !(c.selectTerms.some((t) => t.starts_on > (term.ends_on ?? "9999"))) ? subscriptionNotice(term.ends_on, today) : null;
  const of = (p) => stats.byProject[p.id] ?? shapeStats(null);

  // Each bar a project, named along the foot and in full on hover (client, Nov 2026).
  const named = (caption) => ({
    seriesLabels: clientProjects.map((p) => (p.name.length > 8 ? `${p.name.slice(0, 7)}…` : p.name)),
    seriesTitles: clientProjects.map((p) => p.name), seriesCaption: caption,
  });
  // Counted by call result (lead_stats()): where each name stands, not how many were loaded.
  const tiles = [
    { label: "Leads", value: s.leads.toLocaleString(), note: `${s.leadsActive.toLocaleString()} active · ${s.leadsResolved.toLocaleString()} resolved`,
      icon: Target, accent: "var(--neon-cyan)", series: clientProjects.map((p) => of(p).leads), ...named("Leads by project") },
    { label: "Appointments", value: s.appointments.toLocaleString(), note: `${s.invalid.toLocaleString()} invalid`,
      icon: CalendarCheck, accent: "var(--neon-emerald)", series: clientProjects.map((p) => of(p).appointments), ...named("Appointments by project") },
    { label: "Conversions", value: pctLabel(s.leadRate), note: "of names became leads",
      icon: Percent, accent: "var(--neon-violet)", children: <ConversionLines s={s} /> },
  ];
  // As the client's own dashboard has them (Sean, Oct 2026): how their appointments turned out, and what is coming up.
  const clientTiles = [
    resultsTile(results),
    pipelineTile(pipeline, <PeriodSwitch param="up" current={String(up)} params={otherParams(sp, "up")} options={PIPELINE_PERIODS} base={`/clients/${slug}`} />),
  ];

  return (
    <>
      <Topbar title="Client" sub={c.name} name={c.name} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <BackLink href="/clients" label="Back to clients" />

        <Card accent="var(--neon-cyan)">
          <div className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--panel-border)] pb-5">
              <div className="flex items-center gap-4">
                {c.logoPath ? (
                  <span className="flex h-14 w-24 items-center justify-center rounded-xl bg-white p-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={imageUrl(c.logoPath)} alt={`${c.name} logo`} className="max-h-full max-w-full object-contain" />
                  </span>
                ) : (
                  <span className="flex size-14 items-center justify-center rounded-xl text-base font-bold text-white" style={{ background: c.color }}>{c.initials}</span>
                )}
                <div>
                  <h2 className="text-lg font-bold tracking-tight">{c.name}</h2>
                  <p className="text-sm text-muted-foreground">{c.city}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <ToneBadge tone={{ Active: "emerald", Paused: "amber", Completed: "sky" }[c.status] ?? "slate"}>{c.status}</ToneBadge>
                {/* Its subscription near its end, or past it (the old client bulletin's warning). */}
                {notice ? <span data-subscription-notice><ToneBadge tone={notice.ended ? "rose" : "amber"}>Subscription {notice.text}</ToneBadge></span> : null}
                <ClientForm client={c.raw} groups={groups} zones={zones} reps={reps} campaignTypes={campaignTypes} selectTerms={c.selectTerms} canSelect={canSelect} today={today} />
                {/* Delete the client (Sean, Nov 2026): with its projects, names and its people's logins; restorable. */}
                <RowActions name={c.name} id={c.id} onDelete={deleteCompany} deletedHref="/clients"
                  warning={`The client comes off Lighthouse for everyone, with its ${clientProjects.length.toLocaleString()} project${clientProjects.length === 1 ? "" : "s"}, their names and appointments, and its people's logins (they can no longer sign in). Nothing is erased: an administrator can restore all of it under Settings › Deleted records.`} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-5 pt-5 sm:grid-cols-3">
              <Field label="Sales Rep">{c.salesRep ? <span data-client-sales-rep>{c.salesRep}</span> : null}</Field>
              {/* Program Funding's reminders (client, Nov 2026): per client, for all its projects. */}
              <Field label="Payment reminders"><PaymentRemindersSwitch companyId={c.id} on={c.raw?.payment_reminders} /></Field>
              {/* Their people see the invoices sent to them (Sean, Dec 2026: "an on/off switch at client level"). */}
              {me?.role === "admin" && c.raw && "client_invoices" in c.raw ? (
                <Field label="Invoices on their end"><ClientInvoicesSwitch companyId={c.id} on={c.raw.client_invoices} /></Field>
              ) : null}
              <Field label="Account manager">{c.manager}</Field>
              <Field label="Primary contact">{c.contact}</Field>
              <Field label="Agency group"><span data-agency-group>{c.group}</span></Field>
              <Field label="Phone"><span className="tabular-nums">{c.phone}</span></Field>
              <Field label="Mobile">{c.mobile ? <span className="tabular-nums" data-client-mobile-shown>{c.mobile}</span> : null}</Field>
              <Field label="Email"><span className="break-all">{c.email}</span></Field>
              <Field label="Delivery email"><span className="break-all">{delivery}</span></Field>
              <Field label="Location">{c.city}</Field>
              <Field label="Time zone">{c.zone}</Field>
              <Field label="Client since"><span className="tabular-nums">{c.start}</span></Field>
            </div>
          </div>
        </Card>

        <div className="expand-row grid grid-cols-1 gap-4 sm:grid-cols-2 xl:flex" data-from="xl">
          {tiles.map((t, i) => (
            <StatTile key={t.label} {...t} className="animate-pop-in" style={{ animationDelay: `${i * 60}ms` }} />
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-client-own-tiles>
          {clientTiles.map((t, i) => (
            <StatTile key={t.label} {...t} className="animate-pop-in" style={{ animationDelay: `${240 + i * 60}ms` }} />
          ))}
        </div>
        {/* The whole calendar (Sean, Dec 2026), as a project's page has it. */}
        <CalendarSection kind="client" label="Client Calendar" base={`/clients/${slug}`} query={`client=${c.id}`} ids={clientProjects.map((p) => p.id)} calendarId={calendars.length === 1 ? calendars[0] : null}
          note={clientProjects.length === 1 ? "Its one project's appointments." : "Every project's appointments together."}
          today={today} timeZone={await getBusinessTimeZone()} params={otherParams(sp, "cv", "cd")} cv={sp?.cv} cd={sp?.cd} />
        {/* Its projects near the top, before the Sale Pipeline (client, Nov 2026). */}
        <Card data-client-projects>
          <SectionHeader label="Projects" icon={FolderKanban} href="/projects" action="All projects" />
          <div className="divide-y divide-[var(--panel-border)]">
            {clientProjects.length === 0 && <p className="p-6 text-sm text-muted-foreground">No projects on record.</p>}
            {clientProjects.map((p) => (
              <Link key={p.id} href={`/projects/${p.id}`} data-list-row data-client-project={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md text-xs font-bold text-white" style={{ background: p.color }}>{p.name.slice(0, 2).toUpperCase()}</span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{p.name} <span className="ml-1 text-xs font-normal text-muted-foreground">{p.type} · {p.manager}</span></div>
                    {/* The same figures as the tiles above, for this project. */}
                    <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums text-muted-foreground" data-project-stats>
                      {statsLine(of(p), p.type).map((part) => <span key={part}>{part}</span>)}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {p.raw?.start_date || p.raw?.end_date ? (
                    <span className="text-xs tabular-nums text-muted-foreground" data-project-dates>
                      {p.raw.start_date ? mediumDate(p.raw.start_date) : "—"} – {p.raw.end_date ? mediumDate(p.raw.end_date) : "—"}
                    </span>
                  ) : null}
                  <ToneBadge tone={statusTone[p.status] ?? "slate"}>{p.status}</ToneBadge>
                </div>
              </Link>
            ))}
          </div>
        </Card>

        {invoices?.length ? (
          <Card data-client-invoices>
            <SectionHeader label={`Invoices · ${invoices.length}`} icon={FileText} href={`/billing?view=invoices&client=${c.id}&rep=all`} action="Billing" />
            <div className="divide-y divide-[var(--panel-border)]">
              {invoices.map((i) => (
                <Link key={i.id} href={`/billing/invoices/${i.id}`} data-list-row data-client-invoice={i.id}
                  className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm${i.voided ? " text-muted-foreground line-through" : ""}`}>
                  <span className="font-medium">{invoiceName(i.number)} <span className="ml-1 text-xs font-normal text-muted-foreground">{i.project} · {mediumDate(i.invoiceDate)}{i.voided ? " · void" : ""}</span></span>
                  <span className="font-semibold tabular-nums">{usd(i.total)}</span>
                </Link>
              ))}
            </div>
          </Card>
        ) : null}

        {/* What the client records from our appointments, as they see it (Sean, Oct 2026). */}
        <SalePipeline sales={sales} companyId={c.id} thisMonth={Number(today.slice(5, 7))} params={sp} />

        {/* Its branding, as the client sets it from their own Branding page. */}
        <Card data-client-branding>
          <SectionHeader label="Branding" icon={Palette} />
          <div className="grid grid-cols-1 items-end gap-5 p-5 lg:grid-cols-2">
            <PictureUpload kind="logo" folder={`company/${c.id}`} path={c.logoPath} name={c.name} save={setClientLogo.bind(null, c.id)}
              label="Shown in the client's workspace. They can change it themselves from Branding." />
            <WebsiteForm website={c.website} companyId={c.id} />
          </div>
        </Card>

        <Card data-client-removals>
          <SectionHeader label={`Removal List · ${removals.totals.all.toLocaleString()}`} icon={UserX} />
          <RemovalList rows={removals.rows} totals={removals.totals} />
        </Card>
      </div>
    </>
  );
}

"use client";

import { useState } from "react";
import Link from "@/components/shared/intent-link";
import UpdateStatus from "@/features/appointments/components/update-status";
import { dueLine, money, statusColor } from "@/lib/appointment-updates";
import { formatIso } from "@/lib/dates";
import { leadHref } from "@/lib/back-link";
import TableHeadFollow from "@/components/ui/table-head-follow";
import ProducerPicker from "@/features/appointments/components/producer-picker";

const COLS = ["Company", "Project", "Agent", "Developed", "Appointment", "Status", "X-Date", "Manager", "Update Status", ""];
const GRID = "lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_6rem_7.5rem_7rem_4.5rem_minmax(0,0.9fr)_minmax(0,1.25fr)_9rem]";
const STATUS_TONE = { Appointment: "var(--neon-cyan)", "Appointment-Confirmed": "var(--neon-emerald)", "Appointment-Invalid": "var(--neon-rose)" };
// In the badge, the part after "Appointment-" (the whole word for a plain one).
const shortStatus = (s) => (s?.startsWith("Appointment-") ? s.slice(12) : s);

const day = (iso) => (iso ? formatIso(String(iso).slice(0, 10), "short") : "—");
// The days in the list with their year (Sean, Dec 2026: one imported from the old system "was actually set in Dec 2025
// and I can't tell that by how this list shows").
const fullDay = (iso) => (iso ? formatIso(String(iso).slice(0, 10), "medium") : "—");
const stamp = (iso, tz, year) => (iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) }).format(new Date(iso)) : "—");
const developed = (iso, tz) => stamp(iso, tz, true);

/**
 * A client's appointments (Sean, Oct 2026), as their dashboard's Recent
 * Activity has them, with how each went: the company (opening its lead
 * sheet), project, agent, when it was developed, its day and time, what it
 * is, its X-date, the manager who set it, its Update Status (and the day it
 * is due by), and Update status at the far right. `openId`: an appointment
 * to open the update for at once (from a reminder's link); `back`: this list's
 * address, for the lead sheet's way back.
 */
export default function ClientAppointments({ rows, carriers, today, timeZone, openId = null, back }) {
  const [opened, setOpened] = useState(openId);
  return (
    // In its own scroll, no taller than the screen, its header row pinned, as a table's is (Sean, Dec 2026: "lock the
    // header row so we can scroll through a full list of appts to see what the header is"); and when the page takes
    // the list up past the top bar, the header follows it down (table-head-follow.jsx). A box of its own sets --table-max.
    <div className="relative w-full md:max-h-[var(--table-max,calc(100svh-5rem))] md:overflow-y-auto print:max-h-none print:overflow-visible" data-client-appointments data-table-scroll>
      <div data-client-appts-head
        className={`relative z-10 hidden gap-x-3 border-b border-[var(--panel-border)] bg-card px-5 py-2 text-[0.6rem] font-bold uppercase tracking-[0.12em] text-muted-foreground lg:sticky lg:top-0 lg:grid print:static print:transform-none ${GRID}`}>
        {COLS.map((c, i) => <span key={i}>{c}</span>)}
      </div>
      {rows.map((a) => {
        // Found invalid on our side: no update is asked for, so no due date (Sean, Nov 2026).
        const invalid = a.status === "Appointment-Invalid";
        const due = dueLine({ update: a.update, dueOn: a.dueOn, invalid }, today, day);
        const late = Boolean(due?.late);
        const tone = STATUS_TONE[a.status] ?? "var(--neon-cyan)";
        return (
          <div key={a.id} data-client-appt={a.id} data-update={a.update}
            className={`grid grid-cols-1 items-center gap-x-3 gap-y-1 border-b border-[var(--panel-border)] px-5 py-3 text-sm last:border-0 ${GRID}`}>
            <div className="min-w-0">
              <Link href={leadHref(a.leadId, back)} className="block break-words font-medium hover:text-primary lg:line-clamp-2" data-appt-lead={a.leadId}>{a.co}</Link>
              {a.location ? <div className="truncate text-xs text-muted-foreground">{a.location}</div> : null}
            </div>
            <div className="min-w-0 break-words text-muted-foreground lg:line-clamp-2" title={a.project}><span className="lg:hidden">Project: </span>{a.project}</div>
            {/* Who it's with: the project's contact until they pick the producer taking it (Sean, Dec 2026). */}
            <div className="flex min-w-0 items-center" title={a.agent} data-col="agent"><span className="mr-1 text-muted-foreground lg:hidden">Agent: </span><ProducerPicker appointmentId={a.id} name={a.agent} /></div>
            <div className="tabular-nums text-muted-foreground" data-col="developed"><span className="lg:hidden">Developed </span>{developed(a.developedAt, timeZone)}</div>
            <div className="tabular-nums" data-col="appt">{fullDay(a.date)}<span className="text-muted-foreground lg:block"><span className="lg:hidden"> · </span>{a.apptTime ?? "—"}</span></div>
            <div>
              <span className="inline-flex rounded-full border px-2 py-0.5 text-[0.6rem] font-bold uppercase tracking-[0.08em]" title={a.status} data-appt-status={a.status}
                style={{ borderColor: `color-mix(in srgb, ${tone} 45%, transparent)`, background: `color-mix(in srgb, ${tone} 8%, transparent)`, color: tone }}>
                {shortStatus(a.status)}
              </span>
            </div>
            <div className="tabular-nums text-muted-foreground"><span className="lg:hidden">X-Date </span>{day(a.xdate)}</div>
            <div className="min-w-0 break-words lg:line-clamp-2" title={a.manager} data-col="manager"><span className="text-muted-foreground lg:hidden">Manager: </span>{a.manager}</div>
            <div className="min-w-0" data-col="update">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: statusColor(a.update) }} />{a.updateLabel}
              </span>
              <div className={`text-xs ${late ? "font-semibold text-rose-400" : "text-muted-foreground"}`} data-update-meta>
                {a.update === "sold" && a.total != null ? `${money(a.total)} written · ` : a.update === "valid_quoting" && a.potential != null ? `${money(a.potential)} potential · ` : ""}
                {/* A sale: the day it closed, as given (Dec 2026: the day it was entered read as its date). */}
                {a.update === "sold" && a.soldOn ? <span data-sold-on={a.soldOn}>Closed {fullDay(a.soldOn)}{a.updateBy ? ` · ${a.updateBy}` : ""}</span>
                  : a.update === "valid_not_updated" ? due?.text ?? "Not updated by the due date"
                  : a.updateAt ? `${a.updateBy ?? "Updated"} · ${stamp(a.updateAt, timeZone)}`
                  : a.update === "no_status" ? (invalid ? "Found invalid · no update needed" : due?.text) : "Not yet held"}
              </div>
            </div>
            <div className="lg:text-right">
              <UpdateStatus appt={a} carriers={carriers} open={opened === a.id} onOpenChange={(o) => setOpened(o ? a.id : null)} />
            </div>
          </div>
        );
      })}
      <TableHeadFollow head=":scope > [data-client-appts-head]" />
    </div>
  );
}

/**
 * Lead delivery: email a lead's sheet to its project's delivery addresses
 * (or a private link to it), as the old system did when a call made the
 * name a lead or an appointment. Runs with the server's own role: after a
 * call is saved (recordCallResult, through after()), when someone sends it
 * again by hand, and for a link opened without signing in.
 */

import { readLeadCampaign } from "@/features/campaign-types/queries";
import { campaignView, customText } from "@/lib/campaign-types";
import "server-only";
import { POLICY_LINES } from "@/lib/coverage";
import { isMailbox, mailFailure, isReservedAddress, oneLine } from "@/lib/email";
import { APPOINTMENT_NOTICES, POLICY_FILES, deliverySubject, policyFilesSubject, leadSheetNotes, parseDeliveryAddresses, renderLeadLink, renderLeadSheet, sendsSheet } from "@/lib/delivery";
import { appointmentSpan, calendarLinks, mapLink } from "@/lib/appointment-links";
import { fileSize, fullName, sicLabel } from "@/lib/format";
import { autosLine, employeesLine, locationsLine, subcontractorsLine, xmodText, yesNo } from "@/lib/business";
import { infoProjectOf, producerAddresses } from "@/lib/project-info";
import { deliveryKind, wantsDelivery } from "@/lib/delivers";
import { textProducers } from "@/features/delivery/producer-texts";
import { mailServer, sendMail } from "@/lib/server/mail";
import { LINK_DAYS, sheetToken } from "@/lib/server/sheet-link";
import { createAdminClient } from "@/lib/supabase/admin";
import { sicLookup } from "@/lib/sic";

const one = (v) => (Array.isArray(v) ? v[0] ?? null : v ?? null);

/** A date (YYYY-MM-DD) as "Dec 20, 2027". */
const longDate = (d) =>
  d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : null;

/**
 * Everything on a lead's sheet, read with the server's role: the lead, its
 * coverage, client and project, and the call it is being sent for (the one
 * given, else its latest call with a delivering result). Nothing internal:
 * not the call notes, nor when the lead or appointment was entered. `origin`
 * (the app's address) adds the appointment's .ics file to its calendar links.
 * Also returns the appointment as a calendar `event` (null without one it
 * can time), the whole sheet as its notes, and its `appointmentId`.
 */
export async function loadLeadSheet(admin, leadId, callRecordId = null, { origin = null, policyFiles = null } = {}) {
  const { data: lead, error } = await admin
    .from("leads")
    .select(`id, company_name, contact_name, contact_title, phone, contact_mobile, contact_phone, email,
      decision_maker, dm_title, dm_phone, dm_mobile, dm_email,
      contact2_name, contact2_title, contact2_phone, contact2_mobile, contact2_email,
      address, city, state, zip, website, fax, producer_name, list_source,
      location, employees, autos, sales_volume, ein, years_in_business, sic_code, estimated_annual_premium, description, client_note,
      professionals, covered_employees, location_ownership, building_age, building_stories, building_acres,
      employees_full_time, employees_part_time, subcontractors_pct, auto_types, drivers, travel_radius, xmod, annual_payroll, dot_number, cargo, claims_3yrs,
      project_id, insurance:insurance_details(*),
      assigned:users!leads_assigned_user_id_fkey(first_name, last_name, email),
      developer:users!leads_dbdv_user_id_fkey(first_name, last_name, email, role)`)
    .eq("id", leadId)
    // The server's role reads past the rule that hides a deleted lead: a deleted lead has no sheet.
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!lead) return null;

  let call = null;
  const calls = admin.from("call_records")
    .select("id, project_id, call_result, appointment_id, notes, user:users(first_name, last_name, email), result:call_results(delivers, effect)")
    .eq("lead_id", leadId);
  if (callRecordId) {
    ({ data: call } = await calls.eq("id", callRecordId).maybeSingle());
  } else {
    const { data } = await calls.order("call_date", { ascending: false }).limit(50);
    // Sent again: as the latest call that sent it last (the appointment's confirmation or cancellation, too).
    call = (data ?? []).find((c) => sendsSheet(one(c.result))) ?? null;
  }
  // News of the appointment: confirmed, or cancelled. A cancelled one is no longer the lead's
  // appointment, so it is read by the call that cancelled it.
  // New policy files (POLICY FILES): the sheet with its appointment as it stands, not the news it last went with.
  const notice = policyFiles ? null : APPOINTMENT_NOTICES[one(call?.result)?.effect] ?? null;
  const apptColumns = "id, appt_date, appt_time, duration_min, rep_name, call_record_id, setter:users!appointments_user_id_fkey(first_name, last_name, email, role)";
  const apptQuery = notice === "CANCELLED" && call?.appointment_id
    ? admin.from("appointments").select(apptColumns).eq("id", call.appointment_id).maybeSingle()
    : admin.from("appointments").select(apptColumns).eq("lead_id", leadId).is("invalid_at", null).is("deleted_at", null)
      .order("appt_create_date", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();

  const projectId = call?.project_id ?? lead.project_id;
  const [{ data: project }, { data: appt }, { data: tz }, { data: sic }, { data: docs }, campaign] = await Promise.all([
    projectId
      ? admin.from("projects").select("id, name, email, delivery_link_only, delivers, contact_name, appt_project_id, company:companies(name, sales_rep:users!companies_sales_rep_id_fkey(first_name, last_name, email))").eq("id", projectId).maybeSingle()
      : Promise.resolve({ data: null }),
    apptQuery,
    admin.rpc("business_tz"),
    lead.sic_code
      ? admin.from("sic_codes").select("code, description").in("code", sicLookup(lead.sic_code))
          .then(({ data: rows }) => ({ data: sicLookup(lead.sic_code).map((c) => rows?.find((r) => r.code === c)).find(Boolean) ?? null }))
      : Promise.resolve({ data: null }),
    // The policy files kept with the lead: they go with it, each behind the sheet's own signed link.
    admin.from("documents").select("id, name, file_type, size_bytes").eq("lead_id", leadId).is("deleted_at", null).order("created_at"),
    // Its client's campaign type (Nov 2026): the sheet as its lead page has it.
    readLeadCampaign(admin, leadId),
  ]);
  const view = campaignView(campaign?.type);
  const answers = campaign?.custom ?? {};
  const shown = ([key]) => !key || !view.hidden(key);
  const labelled = ([key, label, value]) => [key ? view.label(key) : label, value];
  const fileToken = origin && docs?.length ? sheetToken(leadId) : null;

  const ins = one(lead.insurance) ?? {};
  // The account manager is whoever did the work (Sean, Dec 2026: "the appointment manager's name is always there from
  // their work and not changed based on who might make a change to the record"): the manager who set its appointment,
  // else who developed the lead; only without either, whoever made the call that sent it, else who holds the name.
  const staffOf = (u) => (u && u.role !== "client" ? u : null);
  let rep = staffOf(one(appt?.setter)) ?? staffOf(one(lead.developer));
  // Neither known (an old list's name not matched to ours): the manager who last worked it, before an administrator
  // who changed the record since.
  if (!rep) {
    const { data: worked } = await admin.from("call_records").select("user:users!inner(first_name, last_name, email, role)")
      .eq("lead_id", leadId).in("user.role", ["manager", "agent"]).order("call_date", { ascending: false }).limit(1);
    rep = one(worked?.[0]?.user) ?? one(call?.user) ?? one(lead.assigned);
  }
  const address = [lead.address, [lead.city, lead.state, lead.zip].filter(Boolean).join(" ")].filter(Boolean);

  const sheet = {
    company: lead.company_name,
    result: call?.call_result ?? "Lead",
    notice,
    banner: policyFiles ? `NEW ${POLICY_FILES} · AT THE BOTTOM` : null,
    // The business's logo, from the app's own address (an email cannot carry the app's drawn one).
    logo: origin ? `${origin}/brand/signature-marketing.png` : null,
    client: one(project?.company)?.name ?? null,
    project: project?.name ?? null,
    // Who its appointment is with when the client has picked one (Sean, Dec 2026), as on the lead's own page.
    producer: appt?.rep_name || lead.producer_name || project?.contact_name || null,
    listSource: lead.list_source,
    rep: fullName(rep) || null,
    // Who it's with: as the client has said, else the project's contact (Sean, Dec 2026).
    appointment: appt ? { date: longDate(appt.appt_date), time: appt.appt_time, with: appt.rep_name || project?.contact_name || null, links: [] } : null,
    people: [
      // The contact's own line when there is one (Oct 2026), else the business's number as before.
      { who: "Contact", name: lead.contact_name, title: lead.contact_title, phone: lead.contact_phone || lead.phone, mobile: lead.contact_mobile, email: lead.email },
      { who: "Decision maker", name: lead.decision_maker, title: lead.dm_title, phone: lead.dm_phone, mobile: lead.dm_mobile, email: lead.dm_email },
      { who: "Secondary contact", name: lead.contact2_name, title: lead.contact2_title, phone: lead.contact2_phone, mobile: lead.contact2_mobile, email: lead.contact2_email },
    ],
    address,
    map: mapLink(address.join(", ")),
    website: lead.website,
    fax: lead.fax,
    // Its Coverage tab (renamed, or left off, by a campaign type), with what it holds.
    coverage: view.hidden("tab_coverage") ? null : {
      title: view.insurance ? null : view.label("tab_coverage"),
      ultimateLabel: view.insurance ? null : view.label("ultimate_xdate"),
      agencyLabel: view.insurance ? null : view.label("agency"),
      ultimate: view.hidden("ultimate_xdate") ? null : longDate(ins.ultimate_xdate),
      agency: view.hidden("agency") ? null
        : ins.agency_name && ins.agency_years != null ? `${ins.agency_name} (${ins.agency_years} year${ins.agency_years === 1 ? "" : "s"})` : ins.agency_name,
      lines: POLICY_LINES.filter((l) => !view.hidden(`line_${l.key}`))
        .map((l) => ({ label: view.label(`line_${l.key}`), xdate: longDate(ins[l.date]), carrier: ins[l.carrier] })),
    },
    profileTitle: view.insurance ? null : view.label("tab_business"),
    filesTitle: view.insurance ? null : "Files",
    profile: [
      // What the Business tab holds, as it reads there (a campaign type's names, without what it turns off).
      ["locations", "Locations", locationsLine(lead)], ["employees", "Employees", employeesLine(lead)], ["subcontractors", "Sub-contractors", subcontractorsLine(lead)],
      ["autos", "Autos", autosLine(lead)], ["dot_number", "DOT#", lead.dot_number], ["cargo", "Cargo", lead.cargo],
      ["xmod", "XMOD", xmodText(lead.xmod)], ["sales_volume", "Sales volume", lead.sales_volume], ["annual_payroll", "Annual payroll", lead.annual_payroll],
      ["ein", "EIN", lead.ein], ["years_in_business", "Years in business", lead.years_in_business], ["sic", "SIC code", sicLabel(lead.sic_code, sic?.description)],
      ["estimated_annual_premium", "Est. premium", lead.estimated_annual_premium], ["claims_3yrs", "Claims last 3 yrs", yesNo(lead.claims_3yrs)],
      ["professionals", "Professionals", lead.professionals], ["covered_employees", "Covered employees", lead.covered_employees],
      // …and the type's own questions, answered.
      ...view.custom.map((f) => [null, f.label, customText(f, answers[f.id])]),
    ].filter(shown).map((row) => (view.insurance && row[0] ? [row[1], row[2]] : labelled(row))),
    // Only what was written for the client: the call notes stay internal.
    notes: [["Client notes", lead.client_note], ["Description", lead.description]],
    files: (docs ?? []).map((d) => ({
      name: d.name,
      about: [d.file_type, d.size_bytes != null ? fileSize(d.size_bytes) : null].filter(Boolean).join(" · ") || "File",
      href: fileToken ? `${origin}/sheet/${fileToken}/files/${d.id}` : null,
      isNew: Boolean(policyFiles?.includes(Number(d.id))),
    })),
  };

  // The calendar event carries the whole sheet as its notes, not only whom to meet and where.
  const event = appt && notice !== "CANCELLED" ? appointmentEvent(lead.company_name, appt, address, tz, leadSheetNotes(sheet)) : null;
  const token = event && origin ? sheetToken(leadId) : null;
  if (event) sheet.appointment.links = calendarLinks(event, token ? `${origin}/sheet/${token}/appointment.ics` : null);

  // What it means for the producers' texts (Sean, Nov 2026): set by this call, moved by it, or confirmed.
  const texting = {
    effect: one(call?.result)?.effect ?? null,
    ownCall: Boolean(appt && call && (appt.call_record_id == null || appt.call_record_id === call.id)),
    moved: /Appointment moved from /.test(String(call?.notes ?? "")),
    apptDate: appt?.appt_date ?? null,
    time: appt?.appt_time ?? null,
    contact: lead.contact_name || lead.decision_maker || null,
    phone: lead.contact_mobile || lead.contact_phone || lead.phone || null,
  };
  return { project, rep, sheet, event, appointmentId: appt?.id ?? null, texting };
}

/**
 * The appointment for a calendar: its title, when (on the business's
 * clock), where, and `details` for its notes. Null when its day or time
 * cannot be read.
 */
export function appointmentEvent(company, appt, address, timeZone, details) {
  const span = appointmentSpan(appt.appt_date, appt.appt_time, appt.duration_min, timeZone || "America/Phoenix");
  if (!span) return null;
  return { ...span, title: `Appointment: ${company}`, location: address.join(", ") || null, details: details || null };
}

/** The producers of a project's Project Info: the appointment project's it is tied to, unless it keeps its own. { producers } or null. */
export async function projectProducers(admin, project) {
  if (!project) return null;
  const { data: rows } = await admin.from("project_profiles").select("project_id, own, producers").in("project_id", [...new Set([project.id, infoProjectOf(project)])]);
  return rows?.find((r) => r.project_id === project.id && (r.own || !project.appt_project_id)) ?? rows?.find((r) => r.project_id === infoProjectOf(project)) ?? null;
}

/**
 * Where a project's leads and appointments go: its delivery addresses (the
 * project form's), and the producers its Project Info ticks to get leads by
 * email (Sean, Oct 2026; a DB dev project's Project Info is the appointment
 * project's); with `kind`, only those set to get it. Each address once:
 * [{ address, linkOnly }].
 */
export async function deliveryAddresses(admin, project, info = undefined, kind = null) {
  if (!project) return [];
  // Only those set to get this kind, leads or appointments (Sean, Dec 2026): the project's own addresses by its
  // setting, each producer by theirs. Without `kind`, all of them.
  const { list: own } = parseDeliveryAddresses(project.email, project.delivery_link_only);
  const list = wantsDelivery(project.delivers, kind) ? own : [];
  if (info === undefined) info = await projectProducers(admin, project);
  // A producer's address as it is: no "_" marks a link for them.
  const seen = new Set(list.map((a) => a.address.toLowerCase()));
  for (const address of producerAddresses(info?.producers, kind)) {
    if (!isMailbox(address) || seen.has(address.toLowerCase())) continue;
    seen.add(address.toLowerCase());
    list.push({ address, linkOnly: Boolean(project.delivery_link_only) });
  }
  return list;
}

/**
 * Send a lead's sheet to its project's delivery addresses (and the
 * producers ticked in its Project Info) and keep a record of each send.
 * `origin`: the app's address, for links. Never throws: what went wrong is
 * kept with the delivery. Returns { sent, failed, addresses }.
 */
export async function deliverLead({ leadId, callRecordId = null, sentBy = null, resent = false, origin, policyFiles = null }) {
  const admin = createAdminClient();
  if (!admin) {
    console.error("[delivery] no service role key; lead", leadId, "not delivered");
    return { sent: 0, failed: 0, addresses: 0, error: "The server's SUPABASE_SERVICE_ROLE_KEY is not set." };
  }
  try {
    const loaded = await loadLeadSheet(admin, leadId, callRecordId, { origin, policyFiles });
    if (!loaded) return { sent: 0, failed: 0, addresses: 0 };
    const { project, rep, sheet } = loaded;
    const info = await projectProducers(admin, project);
    // A lead or an appointment: each address only if it is set to get that kind (Sean, Dec 2026).
    const kind = deliveryKind({ effect: loaded.texting?.effect, appointmentId: loaded.appointmentId });
    const list = await deliveryAddresses(admin, project, info, kind);
    const { data: settings } = await admin.from("app_settings").select("key, value").in("key", ["mail", "organization"]);
    const setting = (k) => settings?.find((s) => s.key === k)?.value ?? {};
    // The producers ticked for texts (Sean, Nov 2026): a text as an appointment is set, confirmed or moved. Not when sent again by hand.
    if (!resent && !policyFiles) {
      await textProducers(admin, { leadId, callRecordId, loaded, producers: info?.producers, from: setting("organization").name || null, origin, emailed: list.length > 0 })
        .catch((err) => console.error("[delivery] producer texts", leadId, err?.message ?? err));
    }
    if (!list.length) return { sent: 0, failed: 0, addresses: 0 };

    const from = setting("mail").from;
    const sender = { name: setting("organization").name || "Customer Service", address: from };
    // A client's reply comes back to their Sales Rep (Sean, Dec 2026: "replies to lead or appt emails from clients need
    // to come back to the sale rep that client is assigned to"); without one, to whoever set it up, as before. Never to
    // the From address, which takes no mail.
    const salesRep = one(one(project?.company)?.sales_rep);
    const replier = [salesRep, rep].find((u) => u?.email && !isReservedAddress(u.email));
    const replyTo = replier ? { name: fullName(replier), address: replier.email } : undefined;
    const full = renderLeadSheet(sheet);
    const token = sheetToken(leadId);
    const link = token ? renderLeadLink(sheet, `${origin}/sheet/${token}`, LINK_DAYS) : null;
    const subject = oneLine(policyFiles ? policyFilesSubject(sheet.company, sheet.appointment) : deliverySubject(sheet.result, sheet.company, sheet.notice));

    let sent = 0;
    let failed = 0;
    for (const { address, linkOnly } of list) {
      let messageId = null;
      let problem = null;
      if (!mailServer()) problem = mailFailure({ code: "ENOCONFIG" });
      else if (!from) problem = "There's no address to send from: set it in Settings › Email.";
      else if (linkOnly && !link) problem = "A link could not be made: the server has no secret to sign it with.";
      else {
        try {
          const body = linkOnly ? link : full;
          ({ messageId } = await sendMail({ from: sender, replyTo, to: address, subject, text: body.text, html: body.html }));
        } catch (err) {
          problem = mailFailure(err);
        }
      }
      const { error: keepError } = await admin.from("lead_deliveries").insert({
        lead_id: leadId, project_id: project?.id ?? null, call_record_id: callRecordId,
        result: policyFiles ? `${sheet.result} (${POLICY_FILES})`.slice(0, 80) : sheet.result,
        to_address: address, link_only: linkOnly, resent, status: problem ? "failed" : "sent",
        error: problem ? problem.slice(0, 500) : null, message_id: messageId ? String(messageId).slice(0, 300) : null, sent_by: sentBy,
      });
      if (keepError) console.error("[delivery] not recorded", leadId, keepError.message);
      if (problem) {
        failed += 1;
        console.error("[delivery] lead", leadId, "to", address, problem);
      } else sent += 1;
    }
    return { sent, failed, addresses: list.length };
  } catch (err) {
    console.error("[delivery] lead", leadId, err?.message ?? err);
    return { sent: 0, failed: 0, addresses: 0, error: err?.message ?? String(err) };
  }
}

/**
 * Leads as a CSV in the import template's columns, with what each lead holds now (its contacts, coverage, call result,
 * appointment and notes), laid out by the client's campaign type: a project's export, and a cleared list's (Sean, Dec
 * 2026: "the ability to open up the list in csv"). Streamed a batch at a time; the first batch read before anything
 * is sent, so a failure is an error and not half a file.
 */

import "server-only";
import { csvLine, currentAppointment } from "@/lib/lead-export";
import { campaignCells, campaignCsv } from "@/lib/campaign-csv";
import { one } from "@/lib/server/query-helpers";
import { getBusinessTimeZone } from "@/lib/server/business-day";

// Leads read per request: no more than the database returns in one page.
const BATCH = 1000;

export const LEAD_COLUMNS = `id, company_name, contact_name, contact_title, phone, contact_mobile, email, fax, website,
  decision_maker, dm_title, dm_phone, dm_mobile, dm_email,
  contact2_name, contact2_title, contact2_phone, contact2_mobile, contact2_email,
  address, city, state, zip, county, territory,
  sic_code, description, employees, autos, drivers, xmod, sales_volume, location, ein, years_in_business, estimated_annual_premium,
  producer_name, list_source, call_result_dbdv, call_result_appt, client_note, promoted_at, qa_date_dbdv, qa_date_appt,
  contact_phone, employees_full_time, employees_part_time, subcontractors_pct, annual_payroll, auto_types, travel_radius, dot_number, cargo,
  location_ownership, building_age, building_stories, building_acres, claims_3yrs, professionals, covered_employees,
  result:call_results(name, project_type),
  insurance:insurance_details(agency_name, agency_years, ultimate_xdate, pkg_xdate, pkg_carrier, wc_xdate, wc_carrier, auto_xdate, auto_carrier,
    health_xdate, health_carrier, dental_xdate, dental_provider, vision_xdate, vision_provider, prof_liab_xdate, prof_liab_carrier,
    do_xdate, do_carrier, eo_xdate, eo_carrier, personal_lines_xdate, personal_lines_carrier),
  note:lead_notes(notes),
  appointments(id, appt_date, appt_time, appt_create_date, invalid_at, client_result, client_result_at, quoted_premium, written_premium, sold_on)`;

/**
 * The CSV's response. `db` reads the leads (and the SIC codes); `which(query)` narrows the leads read; `campaign`: the
 * client's campaign type (readProjectCampaign), or null. Throws when the first batch can't be read.
 */
export async function leadsCsvResponse({ db, which, campaign, fileName, count, label = "leads-csv" }) {
  const layout = campaignCsv(campaign);
  // The days developed and set, as they were where the business is.
  const timeZone = await getBusinessTimeZone();
  // Its own answers only with a type (the column comes with the type's migration).
  const columns = campaign ? `${LEAD_COLUMNS}, custom` : LEAD_COLUMNS;

  // What each SIC code means, for the template's description column.
  const sic = new Map();
  for (let from = 0; ; from += BATCH) {
    const { data, error } = await db.from("sic_codes").select("code, description").order("code").range(from, from + BATCH - 1);
    if (error) throw error;
    for (const r of data ?? []) sic.set(r.code, r.description);
    if (!data?.length) break;
  }

  const batch = async (after) => {
    const { data, error } = await which(db.from("leads").select(columns)).gt("id", after).order("id").limit(BATCH);
    if (error) throw error;
    return data ?? [];
  };
  const line = (lead) => csvLine(campaignCells(layout, {
    lead,
    result: one(lead.result),
    insurance: one(lead.insurance),
    note: one(lead.note)?.notes,
    appointment: currentAppointment(lead.appointments),
    sicDescription: lead.sic_code ? sic.get(lead.sic_code) : null,
    timeZone,
  }));

  const first = await batch(0);
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      try {
        // The byte-order mark has a spreadsheet read the file as UTF-8.
        controller.enqueue(encoder.encode(`﻿${csvLine(layout.columns.map((c) => c.heading))}\r\n`));
        for (let rows = first; rows.length; rows = await batch(rows[rows.length - 1].id)) {
          controller.enqueue(encoder.encode(`${rows.map(line).join("\r\n")}\r\n`));
        }
        controller.close();
      } catch (err) {
        console.error(`[${label}]`, err?.message ?? err);
        controller.error(err);
      }
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "X-Total-Count": String(count ?? 0),
      "Cache-Control": "no-store",
    },
  });
}

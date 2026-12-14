-- Appointments found by the business's name (Sean, Dec 2026: "a search option for the business name… type in a name
-- of the business to pull it up to update the status instead of running a date range"): client_appointments() as
-- before, with p_q, a part of the company's name, matched on any day the call allows. The old six-argument function is
-- dropped first, so a call by name has one function to go to. Safe to run again.

drop function if exists public.client_appointments(date, date, bigint, text, bigint, bigint);

create or replace function public.client_appointments(p_from date, p_to date, p_project_id bigint DEFAULT NULL::bigint, p_status text DEFAULT NULL::text, p_company_id bigint DEFAULT NULL::bigint, p_lead_id bigint DEFAULT NULL::bigint, p_q text DEFAULT NULL::text)
 RETURNS TABLE(id bigint, lead_id bigint, company text, city text, state text, project_id bigint, project text, agent text, developed_at timestamp with time zone, appt_date date, appt_time text, status text, xdate date, manager text, manager_id bigint, update_status text, update_label text, update_at timestamp with time zone, update_by text, potential_premium numeric, total_premium numeric, sold_lines jsonb, due_on date, last_note text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with mine as (
    select p.id from public.projects p
     where p.deleted_at is null
       and (case when (select public.is_staff()) then (p_company_id is null or p.company_id = p_company_id)
                 else p.id in (select public.client_project_ids()) end)
       and (p_project_id is null or p.id = p_project_id)
  ), rows as (
    select ap.*, public.appointment_update_status(ap.client_result, ap.appt_date, ap.appt_time) as shown
      from public.appointments ap
     where (select public.app_user_id()) is not null
       and ap.deleted_at is null
       and coalesce(ap.project_id, ap.set_project_id) in (select id from mine)
       and ((select public.is_staff()) or coalesce(ap.qa_status, 'passed') = 'passed')
       and (ap.lead_id = p_lead_id or (p_lead_id is null and ap.appt_date between p_from and p_to))
  )
  select r.id, l.id, l.company_name, l.city, l.state, pr.id, pr.name,
         coalesce(nullif(btrim(r.rep_name), ''), nullif(btrim(pr.contact_name), '')),
         coalesce((select min(e.created_at) from public.pay_events e where e.appointment_id = r.id and e.kind = 'appointment' and not e.is_chargeback),
                  r.appt_create_date, r.created_at),
         r.appt_date, r.appt_time,
         case when r.invalid_at is not null then 'Appointment-Invalid'
              when r.confirmed_at is not null then 'Appointment-Confirmed' else 'Appointment' end,
         (select min(coalesce(i.ultimate_xdate, least(i.pkg_xdate, i.wc_xdate, i.auto_xdate, i.health_xdate, i.dental_xdate,
                                                      i.vision_xdate, i.prof_liab_xdate, i.do_xdate, i.eo_xdate)))
            from public.insurance_details i where i.lead_id = l.id),
         nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''), u.id,
         r.shown, public.appointment_update_label(r.shown), r.client_result_at,
         nullif(btrim(concat_ws(' ', b.first_name, b.last_name)), ''),
         r.quoted_premium, r.written_premium, r.sold_lines, public.update_due_on(r.appt_date),
         (select x.note from public.appointment_updates x where x.appointment_id = r.id and x.note is not null order by x.created_at desc, x.id desc limit 1)
    from rows r
    join public.leads l on l.id = r.lead_id and l.deleted_at is null
    join public.projects pr on pr.id = coalesce(r.project_id, r.set_project_id)
    left join public.users u on u.id = r.user_id
    left join public.users b on b.id = r.client_result_by
   where (p_status is null or r.shown = p_status)
     -- A business found by its name (Sean, Dec 2026), on any day.
     and (nullif(btrim(p_q), '') is null or l.company_name ilike '%' || btrim(p_q) || '%')
   order by r.appt_date desc, public.appointment_starts_at(r.appt_date, r.appt_time) desc, r.id desc
   limit 2000;
$function$
;
revoke all on function public.client_appointments(date, date, bigint, text, bigint, bigint, text) from public, anon;
grant execute on function public.client_appointments(date, date, bigint, text, bigint, bigint, text) to authenticated;

notify pgrst, 'reload schema';

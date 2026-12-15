-- A sale's Date Closed, saved (Sean, Dec 2026: back-dated corrections to sold accounts all came back as the day they
-- were entered). 20270502100000_sale_date_closed.sql added appointments.sold_on, but gave update_appointment_status()
-- its date-closed argument by editing the function's text; where that text wasn't as it expected (live), it left the
-- function as it was, and the app saved sales without the date, so the database stamped them today.
--
-- Here the function is put in place whole, as it is everywhere it went right: the date closed (not after today),
-- the update's notice naming the client (20270503100000), the carrier optional (20270421100000). Only where it's
-- missing: where it's already there, nothing changes. The one without the date then goes, as 20270502100000 meant.
--
-- Safe to run more than once.

alter table public.appointments add column if not exists sold_on date;
alter table public.appointment_updates add column if not exists closed_on date;

do $mig$
begin
  if to_regprocedure('public.update_appointment_status(bigint,text,text,numeric,jsonb,date)') is null then
    execute $def$
CREATE OR REPLACE FUNCTION public.update_appointment_status(p_appointment_id bigint, p_status text, p_note text DEFAULT NULL::text, p_potential_premium numeric DEFAULT NULL::numeric, p_sold_lines jsonb DEFAULT NULL::jsonb, p_closed_on date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me      public.users;
  a         public.appointments;
  l         public.leads;
  v_company bigint;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_lines   jsonb := '[]'::jsonb;
  v_total   numeric := null;
  v_line    jsonb;
  v_prem    numeric;
  v_carrier text;
  v_prev    text;
  v_label   text;
  v_to      bigint[];
  v_id      bigint;
  v_subject text;
  v_text    text;
begin
  select * into v_me from public.users where id = public.app_user_id();
  if v_me.id is null then
    raise exception 'Sign in to update an appointment' using errcode = '42501';
  end if;
  select * into a from public.appointments where id = p_appointment_id and deleted_at is null;
  if a.id is null then
    raise exception 'That appointment is no longer there' using errcode = '22023';
  end if;
  select company_id into v_company from public.projects where id = coalesce(a.project_id, a.set_project_id);
  if not (public.is_admin()
          or (v_me.role = 'client' and coalesce(a.project_id, a.set_project_id) in (select public.client_project_ids())
              and coalesce(a.qa_status, 'passed') = 'passed')) then
    raise exception 'That appointment is not yours to update' using errcode = '42501';
  end if;
  if p_status not in ('pending_appointment', 'no_status', 'valid', 'valid_quoting', 'valid_not_quoting',
                      'quoted_not_sold', 'sold', 'invalid', 'reschedule') then
    raise exception 'Choose one of the statuses' using errcode = '22023';
  end if;
  if length(coalesce(v_note, '')) > 2000 then
    raise exception 'Keep the note under 2,000 characters' using errcode = '22023';
  end if;
  if p_status = 'valid_quoting' and p_potential_premium is not null and (p_potential_premium < 0 or p_potential_premium > 999999999) then
    raise exception 'Enter the potential premium as an amount' using errcode = '22023';
  end if;
  if p_status = 'sold' then
    if p_sold_lines is null or jsonb_typeof(p_sold_lines) <> 'array' then
      raise exception 'Enter the premium on each policy line sold' using errcode = '22023';
    end if;
    for v_line in select * from jsonb_array_elements(p_sold_lines) loop
      if coalesce(v_line->>'line', '') not in ('liability', 'work_comp', 'auto', 'umbrella', 'eo', 'personal', 'health') then
        raise exception 'That is not one of the policy lines' using errcode = '22023';
      end if;
      begin
        v_prem := nullif(v_line->>'premium', '')::numeric;
      exception when others then
        raise exception 'Enter each premium as an amount' using errcode = '22023';
      end;
      continue when v_prem is null or v_prem = 0;
      if v_prem < 0 or v_prem > 999999999 then
        raise exception 'Enter each premium as an amount' using errcode = '22023';
      end if;
      v_carrier := nullif(btrim(coalesce(v_line->>'carrier', '')), '');
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('line', v_line->>'line', 'premium', round(v_prem, 2), 'carrier', left(v_carrier, 120)));
      v_total := coalesce(v_total, 0) + round(v_prem, 2);
    end loop;
    if v_total is null then
      raise exception 'Enter the premium on at least one policy line' using errcode = '22023';
    end if;
  end if;

  if p_status = 'sold' and p_closed_on is not null
     and (p_closed_on > (now() at time zone public.business_tz())::date + 1 or p_closed_on < date '2000-01-01') then
    raise exception 'The date closed can''t be after today' using errcode = '22023';
  end if;

  v_prev := public.appointment_update_status(a.client_result, a.appt_date, a.appt_time);
  update public.appointments set
    client_result = p_status,
    client_result_at = now(),
    client_result_by = v_me.id,
    quoted_premium = case when p_status = 'valid_quoting' then round(p_potential_premium, 2) else quoted_premium end,
    sold_lines = case when p_status = 'sold' then v_lines else null end,
    written_premium = case when p_status = 'sold' then v_total else null end,
    sold_on = case when p_status = 'sold' then coalesce(p_closed_on, (now() at time zone public.business_tz())::date) end
  where id = a.id;
  insert into public.appointment_updates (appointment_id, lead_id, project_id, company_id, status, previous_status, note,
    potential_premium, sold_lines, total_premium, closed_on, created_by)
  values (a.id, a.lead_id, coalesce(a.project_id, a.set_project_id), v_company, p_status, v_prev, v_note,
    case when p_status = 'valid_quoting' then round(p_potential_premium, 2) end,
    case when p_status = 'sold' then v_lines end, v_total,
    case when p_status = 'sold' then coalesce(p_closed_on, (now() at time zone public.business_tz())::date) end, v_me.id)
  returning id into v_id;

  -- The administrators, and the manager who set it, hear of it.
  select * into l from public.leads where id = a.lead_id;
  v_label := public.appointment_update_label(p_status);
  select array_agg(distinct u.id) into v_to from public.users u
   where u.status = 'active' and u.id <> v_me.id and (u.role = 'admin' or u.id = coalesce(a.follow_up_user_id, a.user_id));
  if v_to is not null then
    v_subject := left('Appointment update: ' || v_label || ' · ' || coalesce(l.company_name, 'an appointment') || coalesce(' - ' || (select c.name from public.companies c where c.id = v_company), ''), 160);
    v_text := left(concat_ws(' · ',
        coalesce(nullif(btrim(concat_ws(' ', v_me.first_name, v_me.last_name)), ''), v_me.email),
        'Appointment ' || to_char(a.appt_date, 'FMMM/FMDD/YYYY'),
        case when p_status = 'valid_quoting' and p_potential_premium is not null then 'Potential premium $' || to_char(p_potential_premium, 'FM999,999,999,990.00') end,
        case when p_status = 'sold' then 'Total premium $' || to_char(v_total, 'FM999,999,999,990.00') end,
        case when p_status = 'sold' then 'Closed ' || to_char(coalesce(p_closed_on, (now() at time zone public.business_tz())::date), 'FMMM/FMDD/YYYY') end,
        v_note), 1000);
    perform public.notify_users(v_to, 'appointment', v_subject, v_text,
      '/leads/' || a.lead_id || '?tab=updates', null, gen_random_uuid(), v_me.id);
    -- And by email (Sean, Oct 2026): to each of them who takes alerts, for the app to send.
    insert into public.email_outbox (kind, user_id, email, subject, body, link)
    select 'appointment_update', u.id, u.email, v_subject, v_text, '/leads/' || a.lead_id || '?tab=updates'
      from public.users u
     where u.id = any(v_to) and coalesce(u.alerts_enabled, true) and nullif(btrim(u.email), '') is not null;
  end if;
  -- The client's watchers (its Sales Rep, or those chosen; Sean, Oct 2026), by email too when they asked.
  perform public.notify_client_watchers(v_company,  'appointment',
    left('Appointment update: ' || v_label || ' · ' || coalesce(l.company_name, 'an appointment') || coalesce(' - ' || (select c.name from public.companies c where c.id = v_company), ''), 160),
    coalesce(v_text, ''), '/leads/' || a.lead_id || '?tab=updates', coalesce(v_to, '{}'), v_me.id);
  return jsonb_build_object('id', v_id, 'status', p_status, 'label', v_label, 'total', v_total);
end $function$

$def$;
  end if;
  if to_regprocedure('public.update_appointment_status(bigint,text,text,numeric,jsonb,date)') is not null
     and to_regprocedure('public.update_appointment_status(bigint,text,text,numeric,jsonb)') is not null then
    drop function public.update_appointment_status(bigint, text, text, numeric, jsonb);
  end if;
end $mig$;

revoke all on function public.update_appointment_status(bigint, text, text, numeric, jsonb, date) from public, anon;
grant execute on function public.update_appointment_status(bigint, text, text, numeric, jsonb, date) to authenticated;

-- An appointment's news in Lighthouse for the client's Sales Rep (Sean, Dec 2026: "I just received a canceled update
-- email for Appointment - OK Saloon & Route 66 Roadkill (CANCELLED), but didn't get the notification? This is for one
-- of my clients").
--
-- A follow-up call's result (Appointment-Confirmed, -Not Confirmed, -Rescheduled, -Invalid) emails the client the lead
-- sheet with the news in its subject. In Lighthouse only the client's people heard, and of a cancelled one nobody did.
-- Now the client's Sales Rep (or those chosen to follow the client) hears of each of the four, and the client's people
-- of a cancelled one too (once QA has let them see it, as the others).
--
-- notify_appointment_news() tells them; record_call_result() calls it, changed where it says so. Safe to run again.

create or replace function public.notify_appointment_news(p_appointment bigint, p_title text, p_rule text default null,
  p_clients boolean default false)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  a record;
begin
  select ap.id, ap.appt_date, ap.appt_time, ap.user_id, l.company_name, co.id as company_id, co.name as company
    into a
    from public.appointments ap
    join public.leads l on l.id = ap.lead_id
    left join public.projects p on p.id = coalesce(ap.project_id, l.project_id)
    left join public.companies co on co.id = p.company_id
   where ap.id = p_appointment;
  if a.company_id is null then return 0; end if;
  return public.notify_users(
    array(select w.user_id from public.client_watchers_of(a.company_id) w
          union
          select u.id from public.users u where p_clients and u.role = 'client' and u.company_id = a.company_id),
    'appointment',
    p_title || coalesce(a.company_name, 'a lead'),
    concat_ws(' · ', to_char(a.appt_date, 'Dy Mon FMDD') || coalesce(' at ' || a.appt_time, ''), a.company),
    '/calendar?view=day&d=' || coalesce(a.appt_date, current_date)::text || '&a=' || a.id,
    p_rule, null, a.user_id, a.company_id);
end $$;
revoke all on function public.notify_appointment_news(bigint, text, text, boolean) from public, anon, authenticated;

do $$
declare
  def text;
  marker text := 'Sales Rep hears of it (Dec 2026)';
  -- The end of each of the four: the rep hears after the client's people would (whether or not QA has let them).
  a_conf text := E'      perform public.notify_client_appointment(v_appt.id, true);\n    end if;\n\n  elsif r.effect = ''not_confirmed'' then\n';
  a_notc text := E'        ''appt_confirmed'', null, v_appt.user_id);\n    end if;\n\n  elsif r.effect = ''reschedule'' then\n';
  a_resc text := E'        ''appt_confirmed'', null, v_appt.user_id);\n    end if;\n\n  elsif r.effect = ''appointment_invalid'' then\n';
  a_inv  text := E'    v_pay := public.charge_back(l.id, v_appt.id, array[''appointment'', ''confirmation''], v_call, ''Appointment invalid'');\n';
  rep    text := E'    -- The client''s Sales Rep hears of it (Dec 2026), or those chosen to follow the client.\n';
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = 'record_call_result' and p.pronamespace = 'public'::regnamespace loop
    if position(marker in def) > 0 then
      continue;
    end if;
    if position(a_conf in def) = 0 or position(a_notc in def) = 0 or position(a_resc in def) = 0 or position(a_inv in def) = 0 then
      raise warning 'appointment news: record_call_result is not as expected; left as it is';
      continue;
    end if;
    def := replace(def, a_conf,
         E'      perform public.notify_client_appointment(v_appt.id, true);\n    end if;\n'
      || rep || E'    perform public.notify_appointment_news(v_appt.id, ''Appointment confirmed: '', ''appt_confirmed'');\n'
      || E'\n  elsif r.effect = ''not_confirmed'' then\n');
    def := replace(def, a_notc,
         E'        ''appt_confirmed'', null, v_appt.user_id);\n    end if;\n'
      || rep || E'    perform public.notify_appointment_news(v_appt.id, ''Appointment not confirmed: '', ''appt_confirmed'');\n'
      || E'\n  elsif r.effect = ''reschedule'' then\n');
    def := replace(def, a_resc,
         E'        ''appt_confirmed'', null, v_appt.user_id);\n    end if;\n'
      || rep || E'    perform public.notify_appointment_news(v_appt.id, ''Appointment rescheduled: '', ''appt_confirmed'');\n'
      || E'\n  elsif r.effect = ''appointment_invalid'' then\n');
    def := replace(def, a_inv, a_inv
      || E'    -- Cancelled: the client is emailed the sheet marked CANCELLED. Their people hear of it in Lighthouse too (once QA\n'
      || E'    -- has let them see it), and the client''s Sales Rep (Dec 2026), or those chosen to follow the client.\n'
      || E'    perform public.notify_appointment_news(v_appt.id, ''Appointment cancelled: '', null,\n'
      || E'      coalesce(v_appt.qa_status, ''passed'') = ''passed'');\n');
    execute def;
    raise notice 'appointment news: record_call_result tells the client''s Sales Rep';
  end loop;
end $$;

notify pgrst, 'reload schema';

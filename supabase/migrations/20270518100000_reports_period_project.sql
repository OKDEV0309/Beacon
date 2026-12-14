-- Reports over a period and for one project (Sean, Dec 2026: "why are they all only showing July-Dec…what if a client
-- started 7/1/25? Can these tiles have filter options for YTD, 3 months, 6 months, custom?… a filter at the top so a
-- client can pick a project…and all the tiles would reflect that project").
--
-- report_stats(from, to, project): as report_stats(), over the days from `from` to `to` and, given one, a project's.
--   Leads Delivered     the leads developed in the period (the day developed, as report_stats() has its month)
--   Appointments Set    the valid appointments set in the period (the day set: the old system's, else made here)
--   Show rate, Appointment Outcomes   those same appointments
--   months              each month of the period, oldest first (at most 36)
--   The call results, states and business classes: every name on the project's (or every) list, as before.
-- A project's: its leads (and those it developed, moved on to the appointment project) and the appointments set on it.
-- Row Level Security keeps each person to what they may see, as before. report_stats() stays as it was.
--
-- Safe to run again.

create or replace function public.report_stats(p_from date, p_to date, p_project bigint default null)
returns jsonb
language sql stable set search_path = public as $$
  with z as (
    select public.business_tz() as tz
  ), l as (
    select state, status_id, result_id, sic_code, stage = 'appt' as delivered,
           coalesce((qa_date_dbdv at time zone 'UTC')::date, (coalesce(promoted_at, lead_date, created_at) at time zone z.tz)::date) as d
      from public.leads, z
     where p_project is null or project_id = p_project or source_project_id = p_project
  ), a as (
    select status_id, appt_date, (coalesce(appt_create_date, created_at) at time zone z.tz)::date as d
      from public.appointments, z
     where invalid_at is null and (p_project is null or project_id = p_project or set_project_id = p_project)
  ), lr as (
    select * from l where delivered and d between p_from and p_to
  ), ar as (
    select * from a where d between p_from and p_to
  ), months as (
    select i, (date_trunc('month', p_from) + (i * interval '1 month'))::date as m
      from generate_series(0, least(35, ((extract(year from p_to) - extract(year from p_from)) * 12
                                          + extract(month from p_to) - extract(month from p_from))::int)) as i
  )
  select jsonb_build_object(
    'leads',          (select count(*) from lr),
    'names',          (select count(*) from l),
    'appts',          (select count(*) from ar),
    'projects',       (select count(*) from public.projects where p_project is null or id = p_project),
    'held',           (select count(*) from ar join public.appointment_statuses s on s.id = ar.status_id
                        where s.name = 'Held' and ar.appt_date < public.business_today()),
    'past',           (select count(*) from ar where ar.appt_date < public.business_today()),
    'by_status',      (select coalesce(jsonb_object_agg(c.name, c.n), '{}'::jsonb)
                         from (select r.name, count(*) as n from l join public.call_results r on r.id = l.result_id group by r.name) c),
    'by_result',      (select coalesce(jsonb_object_agg(t.project_type, t.results), '{}'::jsonb)
                         from (select c.project_type, jsonb_object_agg(c.name, c.n) as results
                                 from (select r.project_type, r.name, count(*) as n
                                         from l join public.call_results r on r.id = l.result_id
                                        group by r.project_type, r.name) c
                                group by c.project_type) t),
    'by_state',       (select coalesce(jsonb_agg(jsonb_build_array(t.state, t.n) order by t.n desc, t.state), '[]'::jsonb)
                         from (select state, count(*) as n from l where state is not null group by state order by n desc, state limit 8) t),
    'by_sic_group',   (select coalesce(jsonb_agg(jsonb_build_array(t.grp, t.n) order by t.n desc, t.grp), '[]'::jsonb)
                         from (select left(sic_code, 2) as grp, count(*) as n from l where sic_code ~ '^[0-9]{2}'
                                group by 1 order by n desc, grp limit 8) t),
    'appt_by_status', (select coalesce(jsonb_object_agg(s.name, c.n), '{}'::jsonb)
                         from (select status_id, count(*) as n from ar group by status_id) c
                         join public.appointment_statuses s on s.id = c.status_id),
    'months',         (select jsonb_agg(jsonb_build_object(
                          'key',   to_char(m.m, 'YYYY-MM'),
                          'label', case when date_trunc('year', p_from) = date_trunc('year', p_to) then to_char(m.m, 'Mon') else to_char(m.m, 'Mon YY') end,
                          'leads', (select count(*) from lr where date_trunc('month', lr.d) = m.m),
                          'appts', (select count(*) from ar where date_trunc('month', ar.d) = m.m)
                        ) order by m.i) from months m)
  )
$$;
grant execute on function public.report_stats(date, date, bigint) to authenticated;

notify pgrst, 'reload schema';

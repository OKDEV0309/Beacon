-- Each project a manager is on, with the last day they worked it and what they did that day (Sean, Dec 2026: on
-- Hourly Progress, "list all of the projects assigned to the manager that is selected … the last worked date,
-- # of leads or appts from the last worked date, dials"), for the administrators.
--
--   last_worked   their last call logged on it (call_records; My Projects' Last worked)
--   worked_day    that day on the manager's own clock (Users › Time zone; the business's when none), as the
--                 call list's The Last Time You Worked It shows it
--   calls         the calls they logged on it that day
--   leads, appointments   the leads and appointments they were credited that day (pay_events, as Hourly
--                 Progress counts them; not charged back)
--   names_left    their names still to call on it (work_projects())
--
-- Staff only; a manager or administrator for anyone, anyone else only themselves (as hourly_progress).
--
-- Safe to run again.

create or replace function public.manager_projects_worked(p_user_id bigint)
returns table (
  project_id bigint, name text, client text, company_id bigint, sales_rep_id bigint, type text, status text,
  last_worked timestamptz, worked_day date, calls bigint, leads bigint, appointments bigint, names_left bigint, tz text
)
language sql stable security definer set search_path = public as $$
  with allowed as (
    select public.app_user_id() is not null and public.is_staff()
           and (public.is_manager() or p_user_id = public.app_user_id()) as ok
  ), zone as (
    select coalesce((select t.iana from public.users u join public.timezones t on t.id = u.timezone_id where u.id = p_user_id),
                    public.business_tz()) as tz
  ), mine as (
    select p.id, p.name, co.name as client, p.company_id, co.sales_rep_id, pt.code as type, ps.name as status,
           (select max(c.call_date) from public.call_records c where c.project_id = p.id and c.user_id = p_user_id) as last_worked
      from public.projects p
      left join public.companies co        on co.id = p.company_id
      left join public.project_types pt    on pt.id = p.project_type_id
      left join public.project_statuses ps on ps.id = p.status_id
     where p.deleted_at is null
       and exists (select 1 from public.project_assignments pa where pa.project_id = p.id and pa.ae_user_id = p_user_id)
       and (select ok from allowed)
  ), d as (
    select m.*, (m.last_worked at time zone z.tz)::date as worked_day,
           ((m.last_worked at time zone z.tz)::date)::timestamp at time zone z.tz as lo,
           ((m.last_worked at time zone z.tz)::date + 1)::timestamp at time zone z.tz as hi,
           z.tz
      from mine m cross join zone z
  )
  select d.id, d.name, d.client, d.company_id, d.sales_rep_id, d.type, d.status, d.last_worked, d.worked_day,
         coalesce((select count(*) from public.call_records c
                    where c.project_id = d.id and c.user_id = p_user_id and c.call_date >= d.lo and c.call_date < d.hi), 0),
         coalesce((select count(*) from public.pay_events e
                    where e.project_id = d.id and e.user_id = p_user_id and e.kind = 'lead' and not e.is_chargeback
                      and e.created_at >= d.lo and e.created_at < d.hi), 0),
         coalesce((select count(*) from public.pay_events e
                    where e.project_id = d.id and e.user_id = p_user_id and e.kind = 'appointment' and not e.is_chargeback
                      and e.created_at >= d.lo and e.created_at < d.hi), 0),
         (select count(*) from public.leads l join public.call_results r on r.id = l.result_id
           where l.project_id = d.id and l.assigned_user_id = p_user_id and r.viable and r.callable
             and (l.call_back_on is null or l.call_back_on <= public.business_today())),
         d.tz
    from d
   order by d.last_worked desc nulls last, d.name;
$$;

revoke execute on function public.manager_projects_worked(bigint) from public, anon;
grant execute on function public.manager_projects_worked(bigint) to authenticated;

notify pgrst, 'reload schema';

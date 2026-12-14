-- Payments Due, everything owed (Sean, Dec 2026: "can it show all payments that are due instead of just
-- subscriptions?… filter this list by client, date range, sales rep… default by sales rep with option to
-- select all… click on [the amount] and it opens a detailed list of what the billing is for").
--
--   payments_due_rows(today)   every payment the signed-in person may see: the installments and the bills
--                              for what was produced, unpaid or paid in the last 60 days, and each producing
--                              program's period still running (kind 'accruing': what it has come to so far,
--                              billed when the period ends). An administrator, every client's (the page
--                              starts on their own as Sales Rep); a Sales Rep, their clients'.
--   payment_items(project, from, to)   the leads and appointments of a project's period: each with its
--                              lead, the day, whether it was invalid, and whether this program bills it.
--
-- Safe to run again.

-- The day of the month a monthly bill is due, kept inside a short month.
create or replace function public.payment_due_day(p_month date, p_day integer)
returns date
language sql immutable as $$
  select make_date(extract(year from p_month)::int, extract(month from p_month)::int,
                   least(greatest(coalesce(p_day, 15), 1), extract(day from (date_trunc('month', p_month) + interval '1 month - 1 day'))::int))
$$;

create or replace function public.payments_due_rows(p_today date)
returns table(
  id bigint, project_id bigint, project text, client_id bigint, client text, sales_rep_id bigint, sales_rep text,
  reminders boolean, kind text, plan text, billing text, seq integer, period date, period_to date, label text,
  due_date date, amount numeric, leads integer, appts integer, fees numeric, select_fee numeric,
  lead_rate numeric, appt_rate numeric, paid_at timestamptz, removed_at timestamptz,
  rep_reminded_at timestamptz, client_reminded_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
  v_admin boolean := public.is_admin();
  v_month date := date_trunc('month', p_today)::date;
  v_late boolean := extract(day from p_today) >= 15;
begin
  if v_me is null then return; end if;
  return query
  with mine as (
    select p.id as pid, p.name as pname, c.id as cid, c.name as cname, c.sales_rep_id as rep,
           nullif(concat_ws(' ', u.first_name, u.last_name), '') as repname, coalesce(c.payment_reminders, false) as rem,
           coalesce(p.bill_lead_rate, 0) as lrate, coalesce(p.bill_appointment_rate, 0) as arate,
           p.start_date, p.end_date
      from public.projects p
      join public.companies c on c.id = p.company_id
      left join public.users u on u.id = c.sales_rep_id
     where p.deleted_at is null and (v_admin or c.sales_rep_id = v_me)
  )
  select pp.id, m.pid, m.pname, m.cid, m.cname, m.rep, m.repname, m.rem, pp.kind, f.plan, f.billing, pp.seq, pp.period,
         case when pp.kind <> 'monthly' then null
              when pp.label like '%–%' and extract(day from pp.period) = 1 then pp.period + 13
              else (date_trunc('month', pp.period) + interval '1 month - 1 day')::date end,
         pp.label, pp.due_date, pp.amount, pp.leads, pp.appts, pp.fees, pp.select_fee, m.lrate, m.arate,
         pp.paid_at, pp.removed_at, pp.rep_reminded_at, pp.client_reminded_at
    from public.project_payments pp
    join mine m on m.pid = pp.project_id
    left join public.project_funding f on f.project_id = pp.project_id
   where pp.removed_at is null
     and (pp.paid_at is null or pp.paid_at >= (p_today - 60)::timestamp)
  union all
  -- The period running now, for a program billing what is produced (not stopped): billed when it ends.
  select null::bigint, m.pid, m.pname, m.cid, m.cname, m.rep, m.repname, m.rem, 'accruing'::text, f.plan, f.billing, null::int,
         x.p_from, x.p_to,
         case when f.billing = 'semimonthly' then format('%s–%s (so far)', to_char(x.p_from, 'FMMon FMDD'), to_char(x.p_to, 'FMDD, YYYY'))
              else to_char(x.p_from, 'FMMonth YYYY') || ' (so far)' end,
         x.p_due,
         (case when f.plan = 'monthly' then coalesce(ev.leads, 0) else 0 end) * m.lrate
           + (case when f.plan = 'monthly' or not f.appts_included then coalesce(ev.appts, 0) else 0 end) * m.arate,
         case when f.plan = 'monthly' then coalesce(ev.leads, 0) else 0 end::int,
         case when f.plan = 'monthly' or not f.appts_included then coalesce(ev.appts, 0) else 0 end::int,
         0::numeric, 0::numeric, m.lrate, m.arate, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz
    from public.project_funding f
    join mine m on m.pid = f.project_id
    cross join lateral (
      select case when f.billing = 'semimonthly' then (case when v_late then v_month + 14 else v_month end) else v_month end as p_from,
             case when f.billing = 'semimonthly' and not v_late then v_month + 13
                  else (v_month + interval '1 month - 1 day')::date end as p_to,
             case when f.billing = 'semimonthly' then (case when v_late then (v_month + interval '1 month')::date else v_month + 14 end)
                  else public.payment_due_day((v_month + interval '1 month')::date, coalesce(f.due_day, extract(day from f.first_due)::int, 15)) end as p_due
    ) x
    left join lateral (
      select count(*) filter (where e.kind = 'lead' and e.invalid is not true) as leads,
             count(*) filter (where e.kind = 'appointment' and e.invalid is not true) as appts
        from public.report_events(x.p_from, least(x.p_to, p_today)) e
       where e.project_id = f.project_id
    ) ev on true
   where f.stopped_at is null
     and (f.plan = 'monthly' or not f.appts_included)
     and x.p_from >= date_trunc('month', coalesce(f.first_due, m.start_date, x.p_from))::date
     and (m.end_date is null or x.p_from <= m.end_date);
end $$;

revoke all on function public.payments_due_rows(date) from public, anon;
grant execute on function public.payments_due_rows(date) to authenticated;

create or replace function public.payment_items(p_project bigint, p_from date, p_to date)
returns table(kind text, at date, lead_id bigint, appointment_id bigint, name text, invalid boolean, billed boolean, rate numeric)
language sql stable security definer set search_path = public as $$
  select e.kind, e.at, e.lead_id, e.appointment_id, coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id),
         coalesce(e.invalid, false),
         case when e.kind = 'lead' then coalesce(f.plan, 'monthly') = 'monthly'
              else coalesce(f.plan, 'monthly') = 'monthly' or not coalesce(f.appts_included, false) end,
         case when e.kind = 'lead' then coalesce(p.bill_lead_rate, 0) else coalesce(p.bill_appointment_rate, 0) end
    from public.projects p
    join public.companies c on c.id = p.company_id
    left join public.project_funding f on f.project_id = p.id
    cross join lateral public.report_events(p_from, p_to) e
    left join public.leads l on l.id = e.lead_id
   where p.id = p_project and e.project_id = p.id
     and p_to - p_from <= 62
     and (public.is_admin() or c.sales_rep_id = public.app_user_id())
   order by e.kind desc, e.at, e.lead_id
$$;
revoke all on function public.payment_items(bigint, date, date) from public, anon;
grant execute on function public.payment_items(bigint, date, date) to authenticated;

notify pgrst, 'reload schema';

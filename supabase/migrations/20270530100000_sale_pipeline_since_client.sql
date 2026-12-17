-- The Sale Pipeline from the client's start, and a close ratio over every appointment held (Sean, Dec 2026: "how the
-- closing ratio is factored … showing 100% 5 of 5 … This client has had 43 appts, 14 invalid"; then "Yes, please. Can
-- you change the starting date to be the start date of the client too?").
--
-- client_sales(company, project, from, to):
--   * No range chosen: from the client's start (Client since, companies.subscription_start; else its first project's
--     start date; else the first of this year; one project chosen, its own start date first) to today, a month at a time (at most 120), in place of the twelve months
--     of the campaign year. A range chosen: as before.
--   * The close ratio: of the appointments held in those days (their dates; already started), not invalidated by us,
--     past QA, and not marked Invalid or Please Reschedule by the client, how many they marked Sold Account. Updated or
--     not: one left without a result counts against it. Before: only those the client had given a result, and all of
--     them whatever the days.
--   * The goal: the year the days end in (this year, to begin with), and written_year, the premium written in it.
--   Premium written (by the day a sale closed) and in the pipe (everything still Valid-Quoting) as they were.
--
-- client_sales(company, project) stays the wrapper it was (20270502100000, run again, reads it). Safe to run twice.

alter table public.appointments add column if not exists sold_on date;

create or replace function public.client_sales(p_company_id bigint, p_project_id bigint, p_from date, p_to date)
returns jsonb
language sql stable set search_path = public as $$
  with z as (
    select public.business_tz() as tz, (now() at time zone public.business_tz())::date as today
  ), co as (
    select coalesce(p_company_id, public.app_company_id()) as id
  ), p as (
    select pr.id, pr.start_date from public.projects pr, co
     where pr.company_id = co.id and pr.deleted_at is null and (p_project_id is null or pr.id = p_project_id)
  ), since as (
    -- The client's start: Client since, else its first project's start date, else the first of this year; one project
    -- chosen, its own start first. Never after today.
    select least(z.today, coalesce(
             case when p_project_id is not null then (select min(start_date) from p) end,
             (select c.subscription_start from public.companies c, co where c.id = co.id),
             (select min(start_date) from p),
             date_trunc('year', z.today)::date)) as day, z.today
      from z
  ), r0 as (
    select date_trunc('month', coalesce(p_from, since.day))::date as first, since.today,
           coalesce(p_from, since.day) as d_from,
           case when p_from is not null then coalesce(p_to, since.today) else since.today end as d_to
      from since
  ), r as (
    select r0.*, least(120, greatest(1, ((extract(year from d_to) - extract(year from first)) * 12
             + extract(month from d_to) - extract(month from first))::int + 1)) as n
      from r0
  ), a as (
    select public.appointment_update_status(ap.client_result, ap.appt_date, ap.appt_time) as result,
           ap.appt_date, ap.quoted_premium, ap.written_premium,
           coalesce(ap.sold_on, (ap.client_result_at at time zone z.tz)::date) as at
      from public.appointments ap, z
     where coalesce(ap.project_id, ap.set_project_id) in (select id from p)
       and ap.deleted_at is null and ap.invalid_at is null and coalesce(ap.qa_status, 'passed') = 'passed'
  ), sold as (
    select a.written_premium, a.at from a, r where a.result = 'sold' and a.at between r.d_from and r.d_to
  ), held as (
    -- The appointments the close ratio is over: held in the days, and not the client's Invalid or Reschedule.
    select a.result from a, r
     where a.appt_date between r.d_from and r.d_to
       and a.result not in ('pending_appointment', 'invalid', 'reschedule')
  )
  select jsonb_build_object(
    'year', (select extract(year from d_to)::int from r),
    'start', (select d_from from r),
    'end', (select d_to from r),
    'ranged', p_from is not null,
    'count', (select n from r),
    'started', (select day from since),
    'written', (select coalesce(sum(written_premium), 0) from sold),
    -- In the goal's year, for how much of the goal is written (the days shown can run over years).
    'written_year', (select coalesce(sum(a.written_premium), 0) from a, r where a.result = 'sold' and extract(year from a.at) = extract(year from r.d_to)),
    'pipe', (select coalesce(sum(quoted_premium), 0) from a where result = 'valid_quoting'),
    'goal', (select g.premium_goal from public.client_goals g, co, r where g.company_id = co.id and g.year = extract(year from r.d_to)::int),
    'sold', (select count(*) from held where result = 'sold'),
    'considered', (select count(*) from held),
    'current', (select ((extract(year from today) - extract(year from first)) * 12 + extract(month from today) - extract(month from first))::int + 1 from r),
    'months', (select jsonb_agg(jsonb_build_object(
                 'month', i, 'key', to_char((r.first + make_interval(months => i - 1))::date, 'YYYY-MM'),
                 -- More than a year: the year too (Jul 25).
                 'label', to_char((r.first + make_interval(months => i - 1))::date, case when r.n > 12 then 'Mon YY' else 'Mon' end),
                 'written', (select coalesce(sum(written_premium), 0) from sold
                              where date_trunc('month', sold.at) = date_trunc('month', r.first + make_interval(months => i - 1)))
               ) order by i) from r, generate_series(1, r.n) i)
  );
$$;
revoke execute on function public.client_sales(bigint, bigint, date, date) from public, anon;
grant execute on function public.client_sales(bigint, bigint, date, date) to authenticated;

-- As it was, through the one above.
create or replace function public.client_sales(p_company_id bigint default null, p_project_id bigint default null)
returns jsonb
language sql stable set search_path = public as $$
  -- The four-argument one dates a sale by ap.sold_on, its date closed (20270502100000 looks for that here).
  select public.client_sales(p_company_id, p_project_id, null::date, null::date);
$$;
revoke execute on function public.client_sales(bigint, bigint) from public, anon;
grant execute on function public.client_sales(bigint, bigint) to authenticated;

notify pgrst, 'reload schema';

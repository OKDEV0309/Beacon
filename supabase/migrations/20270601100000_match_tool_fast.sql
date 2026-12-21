-- The Match Tool opens fast (Dec 2026: "it is too long when i click the match tool").
--
-- Each visit counted every active project's matches afresh: every name on every list looked up by phone and by
-- business name across all leads (project_matches_raw, 88 projects), and counted each project's developed and
-- matched leads with two passes over the leads per project. Now:
--
--   match_counts            each active project's matches and their renewal months, as last counted.
--   match_counts_refresh()  counts them again (all active projects, or those given). For the server, in the
--                           background (service role only): the page asks for it when the counts are over 10
--                           minutes old, after it has been sent.
--   match_summary()         reads the counts kept, so it answers at once. It counts afresh, there and then, only a
--                           project never counted, or with a lead matched since its count (add_matches: its
--                           matches left are then exact); the rest it returns as kept, with when they were counted
--                           (counted_at), however old. Developed, matched and leads: one pass over the leads.
--                           And each project's client's Sales Rep, which the page looked up after it, apart.
--
-- Safe to run more than once.

create table if not exists public.match_counts (
  project_id bigint primary key references public.projects(id) on delete cascade,
  matches    bigint not null default 0,
  by_month   jsonb  not null default '{}',
  counted_on date   not null,
  counted_at timestamptz not null default now()
);
alter table public.match_counts enable row level security;
revoke all on public.match_counts from anon, authenticated;

-- Counts the matches of the active projects in p_projects (null: all of them) and keeps them.
create or replace function public.match_counts_refresh(p_projects bigint[] default null)
returns integer language plpgsql volatile security definer set search_path = public set work_mem = '64MB' as $$
declare
  v_today date := (now() at time zone public.business_tz())::date;
  v_n int;
begin
  with pr as (
    select p.id
      from public.projects p
      join public.project_statuses ps on ps.id = p.status_id and ps.name = 'Active'
      left join public.companies co on co.id = p.company_id
     where p.deleted_at is null and (co.id is null or co.deleted_at is null)
       and (p_projects is null or p.id = any(p_projects))
  ), m as (
    select pr.id, coalesce(sum(x.k), 0)::bigint as n,
           coalesce(jsonb_object_agg(x.mon, x.k) filter (where x.mon is not null), '{}') as by_month
      from pr
      left join lateral (
        select to_char(mm.renewal, 'YYYY-MM') as mon, count(*) as k
          from public.project_matches_raw(pr.id, v_today) mm group by 1
      ) x on true
     group by pr.id
  )
  insert into public.match_counts (project_id, matches, by_month, counted_on, counted_at)
  select m.id, m.n, m.by_month, v_today, now() from m
  on conflict (project_id) do update
    set matches = excluded.matches, by_month = excluded.by_month, counted_on = excluded.counted_on, counted_at = excluded.counted_at;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.match_counts_refresh(bigint[]) from public, anon, authenticated;
grant execute on function public.match_counts_refresh(bigint[]) to service_role;

-- It writes the counts it had to make, so it is no longer stable, and it returns when they were counted.
drop function if exists public.match_summary();
create or replace function public.match_summary()
returns table (project_id bigint, project text, type text, client text, status text, start_date date, due_date date,
               lead_goal int, leads bigint, developed bigint, matched bigint, matches bigint, by_month jsonb, counted_at timestamptz,
               sales_rep text)
language plpgsql volatile security definer set search_path = public set work_mem = '64MB' as $$
declare
  v_stale bigint[];
begin
  if not public.is_admin() then
    raise exception 'The Match Tool is for administrators' using errcode = '42501';
  end if;

  -- Those never counted, or with a lead matched since: counted now.
  select array_agg(p.id) into v_stale
    from public.projects p
    join public.project_statuses ps on ps.id = p.status_id and ps.name = 'Active'
    left join public.companies co on co.id = p.company_id
    left join public.match_counts mc on mc.project_id = p.id
   where p.deleted_at is null and (co.id is null or co.deleted_at is null)
     and (mc.project_id is null
          or exists (select 1 from public.leads l
                      where coalesce(l.source_project_id, l.project_id) = p.id
                        and l.matched_at is not null and l.matched_at > mc.counted_at));
  if v_stale is not null then
    perform public.match_counts_refresh(v_stale);
  end if;

  return query
  with pr as (
    select p.id, p.name, t.code, co.name as client, ps.name as status, p.start_date, p.end_date, p.lead_goal,
           (p.start_date::timestamp at time zone public.business_tz()) as since,
           nullif(btrim(concat_ws(' ', nullif(u.first_name, ''), nullif(u.last_name, ''))), '') as sales_rep
      from public.projects p
      join public.project_statuses ps on ps.id = p.status_id and ps.name = 'Active'
      left join public.project_types t on t.id = p.project_type_id
      left join public.companies co on co.id = p.company_id
      left join public.users u on u.id = co.sales_rep_id
     where p.deleted_at is null and (co.id is null or co.deleted_at is null)
  ), counts as (
    -- A lead counts to the project it was developed on (its DB Dev project once sent on). One pass.
    select pr.id as pid,
           count(*) filter (where l.promoted_at is not null or (l.matched_at is not null and l.stage = 'appt')) as leads,
           count(*) filter (where l.promoted_at is not null and l.matched_at is null and l.dbdv_user_id is not null
                              and (pr.since is null or l.promoted_at >= pr.since)) as developed,
           count(*) filter (where l.matched_at is not null and (pr.since is null or l.matched_at >= pr.since)) as matched
      from public.leads l
      join pr on pr.id = coalesce(l.source_project_id, l.project_id)
     where l.deleted_at is null
     group by pr.id
  )
  select pr.id, pr.name, pr.code, pr.client, pr.status, pr.start_date, pr.end_date, pr.lead_goal,
         coalesce(c.leads, 0), coalesce(c.developed, 0), coalesce(c.matched, 0),
         coalesce(mc.matches, 0), coalesce(mc.by_month, '{}'), mc.counted_at, pr.sales_rep
    from pr
    left join counts c on c.pid = pr.id
    left join public.match_counts mc on mc.project_id = pr.id
   order by pr.client, pr.name;
end $$;
revoke execute on function public.match_summary() from public, anon;
grant execute on function public.match_summary() to authenticated;

-- The Match Tool: "Something went wrong" once 20270601100000 went in (Dec 2026).
--
-- match_summary() counted, there and then, the matches of every project never counted: on the first look after that
-- migration, all of them (88), inside the signed-in person's request, which the database stops at 8 seconds. Stopped,
-- the counts it had made were undone with it, so every look began again and failed again.
--
-- Now it never counts. It says which projects' counts are missing or out of date (stale: never counted, or a lead
-- matched since its count, so its matches left would be wrong) and the page has those counted by the server
-- (match_counts_refresh(), service role), a few projects per request so each ends within the same 8 seconds, then
-- reads them. The rest is as 20270601100000.
--
-- Safe to run more than once.

drop function if exists public.match_summary();
create or replace function public.match_summary()
returns table (project_id bigint, project text, type text, client text, status text, start_date date, due_date date,
               lead_goal int, leads bigint, developed bigint, matched bigint, matches bigint, by_month jsonb, counted_at timestamptz,
               sales_rep text, stale boolean)
language plpgsql stable security definer set search_path = public set work_mem = '64MB' as $$
begin
  if not public.is_admin() then
    raise exception 'The Match Tool is for administrators' using errcode = '42501';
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
           count(*) filter (where l.matched_at is not null and (pr.since is null or l.matched_at >= pr.since)) as matched,
           max(l.matched_at) as last_matched
      from public.leads l
      join pr on pr.id = coalesce(l.source_project_id, l.project_id)
     where l.deleted_at is null
     group by pr.id
  )
  select pr.id, pr.name, pr.code, pr.client, pr.status, pr.start_date, pr.end_date, pr.lead_goal,
         coalesce(c.leads, 0), coalesce(c.developed, 0), coalesce(c.matched, 0),
         coalesce(mc.matches, 0), coalesce(mc.by_month, '{}'), mc.counted_at, pr.sales_rep,
         (mc.project_id is null or coalesce(c.last_matched > mc.counted_at, false))
    from pr
    left join counts c on c.pid = pr.id
    left join public.match_counts mc on mc.project_id = pr.id
   order by pr.client, pr.name;
end $$;
revoke execute on function public.match_summary() from public, anon;
grant execute on function public.match_summary() to authenticated;

notify pgrst, 'reload schema';

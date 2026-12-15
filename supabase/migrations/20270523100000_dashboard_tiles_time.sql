-- The dashboard's top tiles, time enough (Sean, Dec 2026: "This part of the dashboard didn't load" now and then, a
-- reload later fine; kept in client_errors as "[57014] canceling statement due to statement timeout", always the
-- tiles). Everything the app asks of the database as someone signed in stops after 8 seconds (the `authenticated`
-- role's statement_timeout), and the tiles' reads count every name of every active client: on a busy moment, more.
-- As 20270311100000 did for sharing names out, these get a minute of their own (the API applies a function's
-- statement_timeout to its call):
--
--   active_client_names   Active Clients, a bar a client: now one pass over the names, not one a client
--   renewal_conversion    Conversion by renewal month
--   production_report / production_hours / rep_client_stats / dashboard_stats   the other tiles
--
-- Safe to run more than once.

create or replace function public.active_client_names(p_rep bigint default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_cos bigint[] := public.campaign_companies();
begin
  if not public.is_admin() then
    raise exception 'For administrators' using errcode = '42501';
  end if;
  return (
    with co as (
      select co.id, co.name
        from public.companies co
       where co.status = 'active' and co.deleted_at is null
         and (p_rep is null or co.sales_rep_id = p_rep) and (v_cos is null or co.id = any(v_cos))
    ), counted as (
      -- Each active client's names, counted in one pass (a project's, then its client's).
      select p.company_id, sum(n.names) as names
        from public.projects p
        join lateral (select count(*) as names from public.leads l where l.project_id = p.id and l.deleted_at is null) n on true
       where p.deleted_at is null and p.company_id in (select id from co)
       group by p.company_id
    ), c as (
      select co.id, co.name, coalesce(counted.names, 0)::bigint as names
        from co left join counted on counted.company_id = co.id
    )
    select jsonb_build_object('active', count(*),
      'clients', coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'names', c.names) order by c.names desc, c.name), '[]'::jsonb))
      from c);
end $$;
revoke execute on function public.active_client_names(bigint) from public, anon;
grant execute on function public.active_client_names(bigint) to authenticated;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.active_client_names(bigint)',
    'public.renewal_conversion(integer, bigint)',
    'public.production_report(date, date, bigint, bigint)',
    'public.production_hours(date, bigint, bigint)',
    'public.rep_client_stats(bigint)',
    'public.dashboard_stats()'
  ] loop
    if to_regprocedure(f) is not null then
      execute format('alter function %s set statement_timeout = %L', f, '60s');
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

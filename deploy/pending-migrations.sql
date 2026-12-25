-- Lighthouse: the migrations live is missing (20270219 onwards), in order.
-- Built from supabase/migrations on 2026-12-09: 117 migration(s), oldest first, each as written.
-- For LIVE. Each of these is safe to run again (tables and columns only if missing, policies dropped first,
-- functions replaced), so it doesn't matter if some of them already went in.
-- Contents: 20270219100000, 20270220100000, 20270221100000, 20270222100000, 20270223100000, 20270224100000, 20270225100000, 20270226100000, 20270227100000, 20270228100000, 20270301100000, 20270302100000, 20270303100000, 20270304100000, 20270305100000, 20270306100000, 20270307100000, 20270308100000, 20270309100000, 20270310100000, 20270311100000, 20270312100000, 20270313100000, 20270314100000, 20270315100000, 20270316100000, 20270317100000, 20270318100000, 20270319100000, 20270320100000, 20270321100000, 20270322100000, 20270323100000, 20270324100000, 20270325100000, 20270326100000, 20270327100000, 20270328100000, 20270328110000, 20270329100000, 20270330100000, 20270331100000, 20270401100000, 20270402100000, 20270403100000, 20270404100000, 20270405100000, 20270406100000, 20270407100000, 20270408100000, 20270409100000, 20270410100000, 20270411100000, 20270412100000, 20270413100000, 20270414100000, 20270415100000, 20270416100000, 20270417100000, 20270418100000, 20270419100000, 20270420100000, 20270421100000, 20270422100000, 20270423100000, 20270424100000, 20270425100000, 20270426100000, 20270427100000, 20270428100000, 20270429100000, 20270430100000, 20270501100000, 20270502100000, 20270503100000, 20270504100000, 20270505100000, 20270506100000, 20270507100000, 20270508100000, 20270509100000, 20270510100000, 20270511100000, 20270512100000, 20270513100000, 20270514100000, 20270515100000, 20270516100000, 20270517100000, 20270518100000, 20270519100000, 20270520100000, 20270521100000, 20270522100000, 20270523100000, 20270524100000, 20270525100000, 20270526100000, 20270527100000, 20270528100000, 20270529100000, 20270530100000, 20270531100000, 20270601100000, 20270602100000, 20270603100000, 20270604100000, 20270605100000, 20270606100000, 20270607100000, 20270608100000, 20270609100000, 20270610100000, 20270611100000, 20270612100000, 20270613100000, 20270614100000.
-- Run it whole in the Supabase SQL editor. Not one transaction: each migration takes effect as it runs, so if one
-- fails, the ones before it stay in, and its own section header below names where it stopped.

-- ==============================================================================================================
-- 20270219100000_call_summaries.sql
-- ==============================================================================================================

-- A recorded call's AI summary (client, Nov 2026): on "AI summary" under a transcribed call, Claude
-- reads its transcript and writes a short summary, kept with the recording so it's written once.
-- The server writes it with its own key (lib/server/call-summaries.js); it is read with the
-- recording, by whoever may play it.
--
--   summary          { "overview": "…", "points": ["…"], "next_step": "…" | null }
--   summary_at       when it was written
--   summary_model    the Claude model that wrote it
--
-- Safe to run more than once.

alter table public.phone_recordings
  add column if not exists summary       jsonb,
  add column if not exists summary_at    timestamptz,
  add column if not exists summary_model text;

grant update (summary, summary_at, summary_model) on public.phone_recordings to service_role;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270220100000_page_speed.sql
-- ==============================================================================================================

-- Pages faster on a full database (Nov 2026: "sometimes when I load other pages it takes too long").
-- Measured on a local copy with 200,000 names, 500,000 calls, 250,000 phone calls and 20,000
-- appointments; each function returns exactly what it did before (compared row for row).
--
--   projects_lead_stats   the Projects page: names matched to projects with an "or" join, every
--                         name against every project (16 million comparisons); now two plain
--                         matches over the names read once. 1.16 s -> 0.20 s
--   dashboard_stats       the Dashboard: one pass for the totals and windows, and the eight weeks
--                         counted once each (they were counted again for every week). 0.38 s -> 0.16 s
--   lead_explore          Lead Explorer: the employees check only when a range is given (it ran on
--                         every name, half the time), and only what the totals need kept for every
--                         match, the page's rows read in full. 1.2 s -> 0.43 s
--   lead_explore_options  Lead Explorer's pickers: only the columns counted, not every column of every
--                         name, and each carrier name's key worked out once. 1.0 s -> 0.5 s
--   user_workload         Account Managers: each person's names counted in one pass, not four
--                         lookups (one through every name's class) for every person. 0.92 s -> 0.08 s
--   report_stats          Reports: the six months' leads, appointments and ratings counted in one
--                         pass (each month went through every name again). 0.80 s -> 0.30 s
--   work_projects         a lead sheet and a call list: one project of My Projects worked out, not
--                         every one of the person's to find it (p_project_id). 0.30 s -> 0.015 s
--   appointments index    the Pipeline Report's "last appointment set" for each project and manager
--                         read through an index, not the whole table each row
--
-- Safe to run more than once.

create or replace function public.projects_lead_stats(p_companies bigint[] default null)
returns table(project_id bigint, names bigint, names_left bigint, leads bigint, leads_active bigint, developed bigint)
language sql stable set search_path = public as $$
  with ps as (
    select p.id from public.projects p where p_companies is null or p.company_id = any(p_companies)
  ), cls as materialized (
    -- The names, read once (Row Level Security decides whose).
    select c.project_id, c.source_project_id, c.stage, c.viable, c.developed from public.lead_classes c
  ), scoped as (
    -- A project's names: those on it, and those it sent on to another (as lead_stats() has them).
    select cls.project_id as pid, true as here, cls.stage, cls.viable, cls.developed
      from cls where cls.project_id in (select id from ps)
    union all
    select cls.source_project_id, false, cls.stage, cls.viable, cls.developed
      from cls where cls.source_project_id <> cls.project_id and cls.source_project_id in (select id from ps)
  )
  select pid, count(*),
         count(*) filter (where here and stage = 'dbdev' and viable),
         count(*) filter (where stage = 'appt'),
         count(*) filter (where stage = 'appt' and viable),
         count(*) filter (where developed)
    from scoped group by pid
  union all
  -- Every lead once, whichever projects it passed through (of those clients, when given).
  select null, count(*),
         count(*) filter (where stage = 'dbdev' and viable),
         count(*) filter (where stage = 'appt'),
         count(*) filter (where stage = 'appt' and viable),
         count(*) filter (where developed)
    from cls c
   where p_companies is null or c.project_id in (select id from ps);
$$;
revoke execute on function public.projects_lead_stats(bigint[]) from public, anon;
grant execute on function public.projects_lead_stats(bigint[]) to authenticated;

create or replace function public.dashboard_stats()
returns jsonb
language sql stable security invoker set search_path = public as $$
  with z as (
    select (now() at time zone public.business_tz())::date as today, now() as t
  ), per_project as (
    -- One pass over the leads: each project's count, and the dashboard's windows within it.
    select l.project_id, count(*) as n,
           count(*) filter (where coalesce(l.lead_date, l.created_at) >= z.t - interval '30 days') as d30,
           count(*) filter (where coalesce(l.lead_date, l.created_at) >= z.t - interval '60 days'
                              and coalesce(l.lead_date, l.created_at) < z.t - interval '30 days') as d30_60
      from public.leads l, z group by l.project_id
  ), lead_weeks as materialized (
    -- Each of the last eight weeks (0 the oldest; 7 ends now), from the same instants as before.
    select 7 - (ceil(extract(epoch from (z.t - coalesce(l.lead_date, l.created_at))) / 604800)::int - 1) as i, count(*) as n
      from public.leads l, z
     where coalesce(l.lead_date, l.created_at) >= z.t - interval '56 days' and coalesce(l.lead_date, l.created_at) < z.t
     group by 1
  ), ac as (
    select count(*) as total,
           count(*) filter (where a.appt_date = z.today) as today,
           count(*) filter (where a.appt_date between z.today - 6 and z.today) as d7,
           count(*) filter (where a.appt_date between z.today - 13 and z.today - 7) as d7_14
      from public.appointments a, z where a.invalid_at is null
  ), appt_weeks as materialized (
    select 7 - (z.today - a.appt_date) / 7 as i, count(*) as n
      from public.appointments a, z
     where a.invalid_at is null and a.appt_date between z.today - 55 and z.today
     group by 1
  )
  select jsonb_build_object(
    'leads_total',    (select coalesce(sum(n), 0) from per_project),
    'leads_30d',      (select coalesce(sum(d30), 0) from per_project),
    'leads_30_60d',   (select coalesce(sum(d30_60), 0) from per_project),
    'appts_total',    (select total from ac),
    'appts_today',    (select today from ac),
    'appts_7d',       (select d7 from ac),
    'appts_7_14d',    (select d7_14 from ac),
    'active_clients', (select count(*) from public.companies where status = 'active'),
    'weeks',          (select jsonb_agg(jsonb_build_object(
                          'leads', coalesce((select n from lead_weeks lw where lw.i = w.i), 0),
                          'appts', coalesce((select n from appt_weeks aw where aw.i = w.i), 0)
                        ) order by w.i) from generate_series(0, 7) as w(i)),
    'project_leads',  (select coalesce(jsonb_agg(coalesce(c.n, 0) order by p.id), '[]'::jsonb)
                         from public.projects p left join per_project c on c.project_id = p.id),
    'reps',           public.rep_workload()
  );
$$;

CREATE OR REPLACE FUNCTION public.lead_explore(criteria jsonb DEFAULT '{}'::jsonb, page integer DEFAULT 1, per_page integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'extensions'
AS $function$
  with seen as (
    -- A manager sees only the projects they are assigned to, shared ones too (client, Nov 2026); everyone else every project.
    select public.app_role() = 'manager' as limited,
           array(select pa.project_id from public.project_assignments pa where pa.ae_user_id = public.app_user_id()) as ids
  ),
  c as (
    select
      array(select jsonb_array_elements_text(coalesce(criteria->'sic',       '[]'::jsonb)))          as sic,
      array(select jsonb_array_elements_text(coalesce(criteria->'states',    '[]'::jsonb)))          as states,
      array(select jsonb_array_elements_text(coalesce(criteria->'zips',      '[]'::jsonb)))          as zips,
      array(select jsonb_array_elements_text(coalesce(criteria->'counties',  '[]'::jsonb)))          as counties,
      array(select jsonb_array_elements_text(coalesce(criteria->'results',   '[]'::jsonb)))          as results,
      array(select (jsonb_array_elements_text(coalesce(criteria->'months',   '[]'::jsonb)))::int)    as months,
      array(select (jsonb_array_elements_text(coalesce(criteria->'clients',  '[]'::jsonb)))::bigint) as clients,
      array(select (jsonb_array_elements_text(coalesce(criteria->'projects', '[]'::jsonb)))::bigint) as projects,
      array(select (jsonb_array_elements_text(coalesce(criteria->'groups',   '[]'::jsonb)))::bigint) as groups,
      array(select jsonb_array_elements_text(coalesce(criteria->'carriers',  '[]'::jsonb)))          as carriers,
      array(select (jsonb_array_elements_text(coalesce(criteria->'reps',     '[]'::jsonb)))::bigint) as reps,
      case when criteria->>'emp_min' ~ '^\d{1,7}$' then (criteria->>'emp_min')::int end           as emp_min,
      case when criteria->>'emp_max' ~ '^\d{1,7}$' then (criteria->>'emp_max')::int end           as emp_max,
      coalesce(criteria->>'emp_not', '') = '1'                                                  as emp_not,
      public.search_patterns(public.search_words(criteria->>'q'))    as pats,
      public.search_lead_pattern(public.search_words(criteria->>'q')) as first_pat
  ),
  carrier_keys as (
    select coalesce(array_agg(distinct k) filter (where k is not null), '{}') as keys
      from (
        select public.carrier_key(v) as k from c, unnest(c.carriers) v where v !~ '^[0-9]+$'
        union all
        select public.carrier_key(a.name) from public.agencies a, c
         where a.id::text = any(array(select v from unnest(c.carriers) v where v ~ '^[0-9]{1,18}$'))
      ) t
  ),
  m as materialized (
    -- What the totals and breakdowns need, for every name that matches: narrow, so a full list stays quick
    -- (the page's rows are read in full below, not every match).
    select l.id, ins.id as ins_id, l.lead_date, l.state, l.sic_code,
           coalesce(ins.ultimate_xdate, least(ins.pkg_xdate, ins.wc_xdate, ins.auto_xdate, ins.health_xdate, ins.dental_xdate,
                                              ins.vision_xdate, ins.prof_liab_xdate, ins.do_xdate, ins.eo_xdate)) as renewal_date,
           co.id as client_id, co.name as client_name,
           r.name as result_name, r.viable as result_viable
      from public.leads l
      cross join c
      cross join carrier_keys ck
      cross join seen
      left join public.insurance_details ins on ins.lead_id = l.id
      left join public.projects p   on p.id  = l.project_id
      left join public.companies co on co.id = p.company_id
      left join public.agencies ag  on ag.id = l.agency_id
      left join public.call_results r on r.id = l.result_id
     -- Leads that have been promoted to an appointment project: a name still being developed is not one yet,
     -- whatever renewal dates it carries.
     where l.stage = 'appt'
       and (not seen.limited or l.project_id = any(seen.ids))
       and (cardinality(c.sic)      = 0 or l.sic_code         = any(c.sic))
       and (cardinality(c.states)   = 0 or l.state            = any(c.states))
       and (cardinality(c.zips)     = 0 or left(l.zip, 5)     = any(c.zips))
       and (cardinality(c.counties) = 0 or l.county           = any(c.counties))
       and (cardinality(c.results)  = 0 or coalesce(r.name, 'Not called yet') = any(c.results))
       and (cardinality(c.clients)  = 0 or co.id              = any(c.clients))
       and (cardinality(c.projects) = 0 or l.project_id       = any(c.projects))
       and (cardinality(c.groups)   = 0 or co.agency_group_id = any(c.groups))
       and (cardinality(c.carriers) = 0 or public.carrier_key(coalesce(ag.name, ins.agency_name)) = any(ck.keys))
       and (cardinality(c.reps)     = 0 or l.assigned_user_id = any(c.reps))
       -- Employees (the total) in a range, or not in it; a lead with no count is in no range.
       -- (Checked only when a range is given: without one every lead is in, and checking each one was half the search's time.)
       and (c.emp_min is null and c.emp_max is null
            or public.employees_in(jsonb_build_object('min', c.emp_min, 'max', c.emp_max, 'exclude', c.emp_not), l.employees))
       and (cardinality(c.months)   = 0 or extract(month from coalesce(ins.ultimate_xdate, least(ins.pkg_xdate, ins.wc_xdate, ins.auto_xdate,
              ins.health_xdate, ins.dental_xdate, ins.vision_xdate, ins.prof_liab_xdate, ins.do_xdate, ins.eo_xdate)))::int = any(c.months))
       -- The longest word first, which the trigram index can answer; then every word.
       and (cardinality(c.pats)     = 0 or (l.search_text like c.first_pat and l.search_text like all (c.pats)))
  ),
  page as (
    select m.id, m.ins_id, m.lead_date from m
     order by m.lead_date desc nulls last, m.id desc
     limit greatest(least(coalesce(per_page, 10), (select case when limited then 100 else 10000 end from seen)), 1)
    offset least(greatest(coalesce(page, 1) - 1, 0)::bigint * greatest(least(coalesce(per_page, 10), (select case when limited then 100 else 10000 end from seen)), 1), 1000000000)
  ),
  win as (
    -- The page's rows in full, in the same order.
    select l.id, l.company_name, l.contact_name, l.contact_title, l.phone, l.contact_mobile, l.email,
           l.decision_maker, l.dm_title, l.dm_phone, l.dm_mobile, l.dm_email,
           l.contact2_name, l.contact2_title, l.contact2_phone, l.contact2_mobile, l.contact2_email, l.producer_name,
           l.city, l.state, l.zip, l.county, l.sic_code, l.lead_date,
           ins.ultimate_xdate,
           coalesce(ins.ultimate_xdate, least(ins.pkg_xdate, ins.wc_xdate, ins.auto_xdate, ins.health_xdate, ins.dental_xdate,
                                              ins.vision_xdate, ins.prof_liab_xdate, ins.do_xdate, ins.eo_xdate)) as renewal_date,
           co.id as client_id, co.name as client_name, grp.name as agency_group,
           coalesce(ag.name, nullif(btrim(ins.agency_name), '')) as carrier_name,
           r.id as result_id, r.name as result_name, r.viable as result_viable,
           l.project_id, p.name as project_name,
           -- When it was last called or changed.
           l.date_last_worked as last_worked,
           nullif(concat_ws(' ', u.first_name, u.last_name), '') as rep_name
      from page pg
      join public.leads l on l.id = pg.id
      left join public.insurance_details ins on ins.id = pg.ins_id
      left join public.projects p   on p.id  = l.project_id
      left join public.companies co on co.id = p.company_id
      left join public.agencies grp on grp.id = co.agency_group_id
      left join public.agencies ag  on ag.id = l.agency_id
      left join public.call_results r on r.id = l.result_id
      left join public.users u      on u.id  = l.assigned_user_id
     order by pg.lead_date desc nulls last, pg.id desc
  )
  select jsonb_build_object(
    'total',    (select count(*) from m),
    'rows',     (select coalesce(jsonb_agg(to_jsonb(win) order by win.lead_date desc nulls last, win.id desc), '[]'::jsonb) from win),
    'by_client', (select coalesce(jsonb_agg(jsonb_build_object('id', t.client_id, 'label', coalesce(t.client_name, 'Unassigned'), 'count', t.n)
                                            order by t.n desc, coalesce(t.client_name, 'zzz')), '[]'::jsonb)
                    from (select client_id, client_name, count(*) as n from m group by client_id, client_name) t),
    'by_state',  (select coalesce(jsonb_agg(jsonb_build_object('label', coalesce(t.state, '—'), 'count', t.n)
                                            order by t.n desc, coalesce(t.state, 'zz')), '[]'::jsonb)
                    from (select state, count(*) as n from m group by state) t),
    'by_month',  (select coalesce(jsonb_agg(jsonb_build_object('month', t.mon, 'label', to_char(to_date(t.mon::text, 'MM'), 'Mon'), 'count', t.n)
                                            order by t.mon), '[]'::jsonb)
                    from (select extract(month from renewal_date)::int as mon, count(*) as n
                            from m where renewal_date is not null group by 1) t),
    'by_industry', (select coalesce(jsonb_agg(jsonb_build_object('code', t.sic_code, 'label', coalesce(s.description, t.sic_code, '—'), 'count', t.n)
                                              order by t.n desc), '[]'::jsonb)
                      from (select sic_code, count(*) as n from m group by sic_code) t
                      left join public.sic_codes s on s.code = t.sic_code),
    'by_result', (select coalesce(jsonb_agg(jsonb_build_object('label', t.label, 'count', t.n)
                                            order by t.n desc, t.label), '[]'::jsonb)
                    from (select coalesce(result_name, 'Not called yet') as label, count(*) as n from m group by 1) t),
    'clients_touched', (select count(distinct client_id) from m where client_id is not null),
    'with_xdate',      (select count(*) from m where renewal_date is not null),
    -- Still to call for an appointment: a call result that leaves the lead viable (none yet counts).
    'viable',          (select count(*) from m where coalesce(result_viable, true))
  );
$function$;

CREATE OR REPLACE FUNCTION public.lead_explore_options()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with seen as (
    -- A manager sees only the projects they are assigned to, shared ones too (client, Nov 2026); everyone else every project.
    select public.app_role() = 'manager' as limited,
           array(select pa.project_id from public.project_assignments pa where pa.ae_user_id = public.app_user_id()) as ids
  ),
  l as materialized (
    -- Only what the pickers count, read once (every column of every name made this slow on a full list).
    select l.id, l.sic_code, l.state, l.county, l.result_id, l.project_id, l.agency_id
      from public.leads l, seen where l.stage = 'appt' and (not seen.limited or l.project_id = any(seen.ids))
  ),
  co as (
    select c.* from public.companies c, seen
     where not seen.limited or c.id in (select p.company_id from public.projects p where p.id = any(seen.ids))
  )
  select jsonb_build_object(
    'industries', (select coalesce(jsonb_agg(jsonb_build_object('value', t.sic_code, 'label', coalesce(s.description, t.sic_code), 'count', t.n)
                                             order by t.n desc), '[]'::jsonb)
                     from (select sic_code, count(*) as n from l where sic_code is not null group by sic_code) t
                     left join public.sic_codes s on s.code = t.sic_code),
    'states',     (select coalesce(jsonb_agg(jsonb_build_object('value', t.state, 'label', t.state, 'count', t.n)
                                             order by t.state), '[]'::jsonb)
                     from (select state, count(*) as n from l where state is not null group by state) t),
    'counties',   (select coalesce(jsonb_agg(jsonb_build_object('value', t.county, 'label', t.county, 'count', t.n)
                                             order by t.county), '[]'::jsonb)
                     from (select county, count(*) as n from l where county is not null group by county) t),
    'results',    (select coalesce(jsonb_agg(jsonb_build_object('value', t.label, 'label', t.label, 'count', t.n) order by t.n desc, t.label), '[]'::jsonb)
                     from (select coalesce(r.name, 'Not called yet') as label, count(*) as n
                             from l left join public.call_results r on r.id = l.result_id
                            group by 1) t),
    'clients',    (select coalesce(jsonb_agg(jsonb_build_object('value', id, 'label', name) order by name), '[]'::jsonb)
                     from co),
    'projects',   (select coalesce(jsonb_agg(jsonb_build_object('value', p.id, 'label', p.name, 'count', t.n) order by p.name), '[]'::jsonb)
                     from (select project_id, count(*) as n from l where project_id is not null group by 1) t
                     join public.projects p on p.id = t.project_id),
    'groups',     (select coalesce(jsonb_agg(jsonb_build_object('value', g.id, 'label', g.name, 'count', t.n) order by g.name), '[]'::jsonb)
                     from (select agency_group_id, count(*) as n from co where agency_group_id is not null group by 1) t
                     join public.agencies g on g.id = t.agency_group_id),
    'carriers',   (select coalesce(jsonb_agg(jsonb_build_object('value', t.k, 'label', t.label, 'count', t.n) order by t.k), '[]'::jsonb)
                     from (select k, (array_agg(label order by rec desc, label))[1] as label, sum(n)::bigint as n
                             from (select public.carrier_key(a.name) as k, btrim(a.name) as label, true as rec, 0 as n
                                     from public.agencies a
                                   union all
                                   -- The names' carriers counted by name first: each one's key worked out once, not once a lead.
                                   select public.carrier_key(c.name), btrim(c.name), false, c.n
                                     from (select coalesce(ag.name, ins.agency_name) as name, count(*) as n
                                             from l
                                             left join public.agencies ag on ag.id = l.agency_id
                                             left join public.insurance_details ins on ins.lead_id = l.id
                                            group by 1) c) x
                            where k is not null
                            group by k) t),
    'reps',       (select coalesce(jsonb_agg(jsonb_build_object('value', id, 'label', nullif(concat_ws(' ', first_name, last_name), '')) order by first_name, last_name), '[]'::jsonb)
                     from public.users where role in ('admin', 'manager', 'agent'))
  );
$function$;

-- The Pipeline Report's last appointment set, for each project (the one it was set on) and manager.
create index if not exists appointments_set_project on public.appointments ((coalesce(set_project_id, project_id)), user_id)
  where deleted_at is null;

create or replace view public.user_workload with (security_invoker = true) as
 select u.id as user_id,
        coalesce(l.lead_count, 0::bigint) as lead_count,
        coalesce(a.appt_count, 0::bigint) as appt_count,
        coalesce(l.names_left, 0::bigint) as names_left,
        coalesce(l.leads_held, 0::bigint) as leads_held
   from public.users u
   left join (
     -- Each manager's names, counted in one pass (it was four passes for every person).
     select l.assigned_user_id as uid, count(*) as lead_count,
            count(*) filter (where l.stage = 'appt') as leads_held,
            count(*) filter (where l.stage = 'dbdev' and r.viable) as names_left
       from public.leads l join public.call_results r on r.id = l.result_id
      where l.assigned_user_id is not null
      group by 1
   ) l on l.uid = u.id
   left join (
     select ap.user_id as uid, count(*) as appt_count from public.appointments ap
      where ap.invalid_at is null and ap.user_id is not null group by 1
   ) a on a.uid = u.id;

CREATE OR REPLACE FUNCTION public.report_stats()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with z as (
    select public.business_tz() as tz
  ), l as (
    select state, status_id, result_id, to_char(coalesce(lead_date, created_at) at time zone z.tz, 'YYYY-MM') as ym from public.leads, z
  ), a as (
    select status_id, to_char(appt_date, 'YYYY-MM') as ym from public.appointments where invalid_at is null
  ), f as (
    select rating, to_char(created_at at time zone z.tz, 'YYYY-MM') as ym from public.feedback, z where rating is not null
  ), months as (
    select i, date_trunc('month', now() at time zone z.tz) - (i * interval '1 month') as m
      from generate_series(0, 5) as i, z
  ), by_month as materialized (
    -- Each month's leads, appointments and ratings counted once (each month went through every name again).
    select ym, sum(leads)::bigint as leads, sum(appts)::bigint as appts, round(sum(rating_sum) / nullif(sum(ratings), 0), 1) as rating
      from (select ym, 1 as leads, 0 as appts, 0::numeric as rating_sum, 0 as ratings from l
            union all select ym, 0, 1, 0, 0 from a
            union all select ym, 0, 0, rating, 1 from f) x
     group by ym
  )
  select jsonb_build_object(
    'leads',          (select count(*) from l),
    'appts',          (select count(*) from a),
    'projects',       (select count(*) from public.projects),
    'held',           (select count(*) from a join public.appointment_statuses s on s.id = a.status_id where s.name = 'Held'),
    'ratings',        (select jsonb_build_object('count', count(rating), 'avg', coalesce(avg(rating), 0)) from f),
    -- Where the names stand, by call result (by name: the two stages share some).
    'by_status',      (select coalesce(jsonb_object_agg(c.name, c.n), '{}'::jsonb)
                         from (select r.name, count(*) as n from l join public.call_results r on r.id = l.result_id group by r.name) c),
    -- The same, each stage's results apart: { "APPT": {name: n}, "DBDV": {name: n} }.
    'by_result',      (select coalesce(jsonb_object_agg(t.project_type, t.results), '{}'::jsonb)
                         from (select c.project_type, jsonb_object_agg(c.name, c.n) as results
                                 from (select r.project_type, r.name, count(*) as n
                                         from l join public.call_results r on r.id = l.result_id
                                        group by r.project_type, r.name) c
                                group by c.project_type) t),
    'by_state',       (select coalesce(jsonb_agg(jsonb_build_array(t.state, t.n) order by t.n desc, t.state), '[]'::jsonb)
                         from (select state, count(*) as n from l where state is not null group by state order by n desc, state limit 8) t),
    'appt_by_status', (select coalesce(jsonb_object_agg(s.name, c.n), '{}'::jsonb)
                         from (select status_id, count(*) as n from a group by status_id) c
                         join public.appointment_statuses s on s.id = c.status_id),
    'months',         (select jsonb_agg(jsonb_build_object(
                          'key',    to_char(m.m, 'YYYY-MM'),
                          'label',  to_char(m.m, 'Mon'),
                          'leads',  coalesce(bm.leads, 0),
                          'appts',  coalesce(bm.appts, 0),
                          'rating', bm.rating
                        ) order by m.i desc) from months m left join by_month bm on bm.ym = to_char(m.m, 'YYYY-MM'))
  );
$function$;

-- work_projects: a lead sheet and a call list need one project of My Projects; every one of the person's
-- projects was worked out (an administrator's every project, four counts each) to find it.
drop function if exists public.work_projects();
CREATE OR REPLACE FUNCTION public.work_projects(p_project_id bigint DEFAULT NULL::bigint)
 RETURNS TABLE(id bigint, name text, client text, company_id bigint, type text, timezone text, state text, status text, appt_project_id bigint, names_left bigint, names_left_all bigint, follow_ups bigint, last_worked timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with me as materialized (select public.app_user_id() as uid, coalesce(public.is_admin(), false) as admin)
  select p.id, p.name, co.name, p.company_id, t.code, tz.name, p.state, ps.name, p.appt_project_id,
         (select count(*) from public.leads l join public.call_results r on r.id = l.result_id
           where l.project_id = p.id and l.assigned_user_id = me.uid and r.viable and r.callable and (l.call_back_on is null or l.call_back_on <= public.business_today())),
         (select count(*) from public.leads l join public.call_results r on r.id = l.result_id
           where l.project_id = p.id and r.viable and r.callable and (l.call_back_on is null or l.call_back_on <= public.business_today())),
         (select count(*) from public.appointments a
           where a.set_project_id = p.id and coalesce(a.follow_up_user_id, a.user_id) = me.uid and a.confirmed_at is null and a.invalid_at is null
             and a.appt_date >= current_date - 1),
         (select max(c.call_date) from public.call_records c where c.project_id = p.id and c.user_id = me.uid)
    from public.projects p
    cross join me
    left join public.companies co        on co.id = p.company_id
    left join public.project_types t     on t.id = p.project_type_id
    left join public.timezones tz        on tz.id = p.timezone_id
    left join public.project_statuses ps on ps.id = p.status_id
   where me.uid is not null
     -- One project (a lead sheet's, a call list's): only it worked out, not every one of theirs.
     and (p_project_id is null or p.id = p_project_id)
     and (me.admin or exists (select 1 from public.project_assignments pa
                               where pa.project_id = p.id and pa.ae_user_id = me.uid))
   order by p.name;
$function$;
grant execute on function public.work_projects(bigint) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270221100000_document_names.sql
-- ==============================================================================================================

-- Documents keep whose they are (Sean, Nov 2026: "I deleted those lists… can we set it up so the other data
-- will stay there so we know who the files belong to and what project?"). A file kept its lead, project and
-- client only as links, cleared when those are deleted (or hidden from the list when soft-deleted), so the
-- Documents page lost the business, project, agent and client. Now each file keeps their names as well:
--
--   business_name   the lead's business            project_name   its project
--   agent_name      the lead's producer, else the project's agent    client_name   the project's client
--
-- Filled as a file is added (tg_documents_from_lead, as it fills the project and client), and now for the
-- files already kept, from their leads, projects and clients, deleted ones included. The page shows the names
-- as they are now while those are there, these once they are gone, and filters by project and client on them.
--
-- Safe to run more than once.

alter table public.documents
  add column if not exists business_name text,
  add column if not exists project_name  text,
  add column if not exists agent_name    text,
  add column if not exists client_name   text;

create index if not exists documents_project_name on public.documents (project_name) where deleted_at is null;
create index if not exists documents_client_name on public.documents (client_name) where deleted_at is null;

create or replace function public.tg_documents_from_lead()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.lead_id is not null then
    select l.project_id, p.company_id into new.project_id, new.company_id
      from public.leads l left join public.projects p on p.id = l.project_id
     where l.id = new.lead_id;
    -- Whose it is, by name, kept with it (Sean, Nov 2026): it stays should the lead, project or client go.
    select l.company_name, p.name, coalesce(nullif(btrim(l.producer_name), ''), p.contact_name), c.name
      into new.business_name, new.project_name, new.agent_name, new.client_name
      from public.leads l
      left join public.projects p on p.id = l.project_id
      left join public.companies c on c.id = p.company_id
     where l.id = new.lead_id;
  elsif new.project_id is not null then
    select p.name, p.contact_name, c.name into new.project_name, new.agent_name, new.client_name
      from public.projects p left join public.companies c on c.id = p.company_id
     where p.id = new.project_id;
  end if;
  if new.client_name is null and new.company_id is not null then
    select c.name into new.client_name from public.companies c where c.id = new.company_id;
  end if;
  -- Whoever is signed in added it; the server's own role keeps what it was given.
  new.uploaded_by := coalesce(public.app_user_id(), new.uploaded_by);
  return new;
end $$;

-- The files already kept: their names from their leads, projects and clients, deleted (hidden) ones too.
-- Only where a name isn't kept yet.
update public.documents d set
  business_name = coalesce(d.business_name, l.company_name),
  project_name  = coalesce(d.project_name, p.name),
  agent_name    = coalesce(d.agent_name, nullif(btrim(l.producer_name), ''), p.contact_name),
  client_name   = coalesce(d.client_name, c.name)
  from public.documents x
  left join public.leads l on l.id = x.lead_id
  left join public.projects p on p.id = coalesce(x.project_id, l.project_id)
  left join public.companies c on c.id = coalesce(x.company_id, p.company_id)
 where d.id = x.id
   and (d.business_name is null or d.project_name is null or d.agent_name is null or d.client_name is null)
   and (l.id is not null or p.id is not null or c.id is not null);

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270222100000_team_for_clients.sql
-- ==============================================================================================================

-- Meet the Team for a client (Sean, Nov 2026: "only show them the team/managers that are assigned to their
-- projects. I don't want clients to see how many callers we have or see the manager names that aren't
-- associated with their projects"). A client's team_directory() is the people assigned to their projects
-- and their Sales Rep, each with what they do on their projects (and "Sales Rep"); no one else. Their
-- team_spotlight() is empty: it names the team's top people, theirs or not. Staff see what they did before.
-- works_with_client() counts their Sales Rep too, so a client can message and thank the people they see.
--
-- Safe to run more than once.

CREATE OR REPLACE FUNCTION public.team_directory()
 RETURNS TABLE(id bigint, name text, role text, photo_path text, bio text, mine boolean, does text, since date, status text, last_call timestamp with time zone, kudos bigint, birthday_today boolean, gifts_today bigint, leads_month bigint, appts_month bigint, leads_total bigint, appts_total bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (
    select public.app_user_id() as uid, public.app_role() as role, public.business_tz() as tz
  ), day as (
    select (now() at time zone me.tz)::date as today, date_trunc('month', now() at time zone me.tz) as month_start, me.tz from me
  ), staff as (
    select u.* from public.users u, me
     where me.uid is not null and u.role in ('admin', 'manager', 'agent') and u.status = 'active' and u.deleted_at is null
       -- A client sees only their own team (Sean, Nov 2026): those assigned to their projects, and their Sales Rep;
       -- not how many callers there are, nor managers who aren't on their projects.
       and (me.role <> 'client'
            or u.id in (select pa.ae_user_id from public.project_assignments pa
                         where pa.project_id in (select public.client_project_ids()))
            or u.id in (select c.sales_rep_id from public.companies c where c.id = public.app_company_id()))
  ), theirs as (
    select p.id from public.projects p, me where me.role = 'client' and p.id in (select public.client_project_ids())
  ), rep as (
    -- A client's Sales Rep (Sean, Nov 2026): on their team with those on their projects.
    select c.sales_rep_id as uid from public.companies c, me where me.role = 'client' and c.id = public.app_company_id()
  ), kinds as (
    -- What each does: on a client's own projects, for a client (Nov 2026); on any, for staff.
    select pa.ae_user_id as uid, bool_or(t.code = 'DBDV') as dbdv, bool_or(t.code = 'APPT') as appt
      from public.project_assignments pa join public.projects p on p.id = pa.project_id and p.deleted_at is null
      join public.project_types t on t.id = p.project_type_id
      cross join me
     where me.role <> 'client' or p.id in (select id from theirs)
     group by 1
  ), calls as (
    select c.user_id, max(c.call_date) as last_call from public.call_records c, day
     where c.call_date >= (day.today::timestamp at time zone day.tz) group by 1
  ), dev as (
    select e.user_id,
           count(*) filter (where e.kind = 'lead' and e.created_at >= (day.month_start at time zone day.tz)) as leads_month,
           count(*) filter (where e.kind = 'appointment' and e.created_at >= (day.month_start at time zone day.tz)) as appts_month,
           count(*) filter (where e.kind = 'lead') as leads_total,
           count(*) filter (where e.kind = 'appointment') as appts_total
      from public.pay_events e, day, me
     where e.kind in ('lead', 'appointment') and not e.is_chargeback
       and (me.role <> 'client' or e.project_id in (select id from theirs))
       and (me.role = 'client' or e.created_at >= (day.month_start at time zone day.tz))
     group by 1
  ), k as (
    select to_user, count(*) filter (where kind = 'thanks') as thanks,
           count(*) filter (where kind = 'birthday' and created_at >= (day.today::timestamp at time zone day.tz)) as gifts_today
      from public.kudos, day group by 1
  )
  select s.id, nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), ''), s.role, s.photo_path, s.bio,
         me.role = 'client',
         case when me.role = 'client' then
                -- A client's team: what each does on their projects, and their Sales Rep.
                nullif(concat_ws(' · ',
                  case when kd.dbdv and kd.appt then 'Lead development & appointment setting'
                       when kd.appt then 'Appointment setting' when kd.dbdv then 'Lead development' end,
                  case when s.id in (select uid from rep) then 'Sales Rep' end), '')
              when s.role = 'admin' then 'Administration'
              when kd.dbdv and kd.appt then 'Lead development & appointment setting'
              when kd.appt then 'Appointment setting' when kd.dbdv then 'Lead development' end,
         s.created_at::date,
         case when c.last_call > now() - interval '15 minutes' then 'calling'
              when c.last_call is not null or (s.last_login at time zone day.tz)::date = day.today then 'active'
              else 'away' end,
         c.last_call, coalesce(k.thanks, 0), public.birthday_on(s.birthday, day.today), coalesce(k.gifts_today, 0),
         coalesce(d.leads_month, 0), coalesce(d.appts_month, 0),
         case when me.role = 'client' then coalesce(d.leads_total, 0) end,
         case when me.role = 'client' then coalesce(d.appts_total, 0) end
    from staff s cross join me cross join day
    left join kinds kd on kd.uid = s.id
    left join calls c on c.user_id = s.id
    left join dev d on d.user_id = s.id
    left join k on k.to_user = s.id
   order by 6 desc, 12 desc, s.first_name, s.last_name;
$function$;

CREATE OR REPLACE FUNCTION public.team_spotlight()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with z as (
    select public.business_tz() as tz,
           (date_trunc('week', now() at time zone public.business_tz()))::timestamp at time zone public.business_tz() as since
  ), people as (
    select u.id, nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), '') as name, u.photo_path
      from public.users u where u.role in ('admin', 'manager', 'agent') and u.status = 'active' and u.deleted_at is null
  ), ev as (
    select e.user_id, count(*) filter (where e.kind = 'appointment') as appts, count(*) filter (where e.kind = 'lead') as leads
      from public.pay_events e, z where e.created_at >= z.since and not e.is_chargeback and e.kind in ('lead', 'appointment')
     group by 1
  ), ca as (
    select c.user_id, count(*) as calls from public.call_records c, z where c.call_date >= z.since group by 1
  ), top as (
    select 'appointments' as what, p.id, p.name, p.photo_path, ev.appts as n from ev join people p on p.id = ev.user_id where ev.appts > 0
    union all
    select 'leads', p.id, p.name, p.photo_path, ev.leads from ev join people p on p.id = ev.user_id where ev.leads > 0
    union all
    select 'calls', p.id, p.name, p.photo_path, ca.calls from ca join people p on p.id = ca.user_id where ca.calls > 0
  ), best as (
    select distinct on (what) what, id, name, photo_path, n from top order by what, n desc, name
  )
  select case when coalesce((select (value->>'spotlight')::boolean from public.app_settings where key = 'team'), true) is false then null
              when public.app_user_id() is null then null
              -- Not for a client (Sean, Nov 2026): it names the team's top people, theirs or not.
              when public.app_role() = 'client' then null
              else coalesce((select jsonb_object_agg(what, jsonb_build_object('id', id, 'name', name, 'photo', photo_path, 'count', n)) from best), '{}'::jsonb) end;
$function$;

CREATE OR REPLACE FUNCTION public.works_with_client(p_user_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.pay_events e where e.user_id = p_user_id and not e.is_chargeback
                    and e.project_id in (select public.client_project_ids()))
      or exists (select 1 from public.project_assignments pa where pa.ae_user_id = p_user_id
                    and pa.project_id in (select public.client_project_ids()))
      -- Their Sales Rep (Nov 2026): on their team, to message and thank.
      or exists (select 1 from public.companies c where c.id = public.app_company_id() and c.sales_rep_id = p_user_id);
$function$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270223100000_lead_email_replies.sql
-- ==============================================================================================================

-- Email replies on the lead (Sean, Nov 2026: "the reply email is not attaching to this thread"). Each email
-- sent from a lead has a Reply-To address of its own (reply-<reply_token>@ the reply domain); Resend
-- receives the reply and tells Lighthouse (app/api/email/inbound), which keeps it here with the email it
-- answers, tells whoever sent that one, and sends them a copy.
--
--   direction        'out' an email sent from the lead; 'in' a reply to one
--   reply_token      an email sent: the token in its Reply-To address
--   from_address     a reply: who it is from ("Dana Reyes <dana@x.com>")
--   in_reply_to_id   a reply: the email it answers
--   resend_id        a reply: Resend's id for it (each kept once)
--
-- Safe to run more than once.

alter table public.lead_emails
  add column if not exists direction      text not null default 'out',
  add column if not exists reply_token    text,
  add column if not exists from_address   text,
  add column if not exists in_reply_to_id bigint references public.lead_emails(id) on delete set null,
  add column if not exists resend_id      text;

alter table public.lead_emails drop constraint if exists lead_emails_direction_check;
alter table public.lead_emails add constraint lead_emails_direction_check check (direction in ('out', 'in'));
alter table public.lead_emails drop constraint if exists lead_emails_status_check;
alter table public.lead_emails add constraint lead_emails_status_check check (status in ('sent', 'failed', 'received'));
alter table public.lead_emails drop constraint if exists lead_emails_from_address_check;
alter table public.lead_emails add constraint lead_emails_from_address_check check (length(from_address) <= 320);

create unique index if not exists lead_emails_reply_token on public.lead_emails (reply_token) where reply_token is not null;
create unique index if not exists lead_emails_resend_id on public.lead_emails (resend_id) where resend_id is not null;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270224100000_team_spotlight_for_clients.sql
-- ==============================================================================================================

-- Meet the Team's Spotlight for a client, on their own projects (Sean, Nov 2026: "Can it be set to only show
-- the stats for the managers on that specific client? I'd prefer not to show a client totals for a manager
-- across all clients"). For a client, the week's most appointments, leads and calls count only what was done
-- on their projects, by the people on their team (those assigned to their projects, and their Sales Rep);
-- a kind no one has done for them this week says so. Staff see the whole team's week, as before.
--
-- Safe to run more than once.

CREATE OR REPLACE FUNCTION public.team_spotlight()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with z as (
    select public.business_tz() as tz,
           (date_trunc('week', now() at time zone public.business_tz()))::timestamp at time zone public.business_tz() as since,
           public.app_role() = 'client' as client
  ), theirs as (
    -- A client's projects (none for staff: theirs is everyone's).
    select p.id from public.projects p, z where z.client and p.id in (select public.client_project_ids())
  ), people as (
    select u.id, nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), '') as name, u.photo_path
      from public.users u, z
     where u.role in ('admin', 'manager', 'agent') and u.status = 'active' and u.deleted_at is null
       -- A client's team only: those assigned to their projects, and their Sales Rep.
       and (not z.client
            or u.id in (select pa.ae_user_id from public.project_assignments pa where pa.project_id in (select id from theirs))
            or u.id in (select c.sales_rep_id from public.companies c where c.id = public.app_company_id()))
  ), ev as (
    select e.user_id, count(*) filter (where e.kind = 'appointment') as appts, count(*) filter (where e.kind = 'lead') as leads
      from public.pay_events e, z
     where e.created_at >= z.since and not e.is_chargeback and e.kind in ('lead', 'appointment')
       and (not z.client or e.project_id in (select id from theirs))
     group by 1
  ), ca as (
    select c.user_id, count(*) as calls from public.call_records c, z
     where c.call_date >= z.since and (not z.client or c.project_id in (select id from theirs))
     group by 1
  ), top as (
    select 'appointments' as what, p.id, p.name, p.photo_path, ev.appts as n from ev join people p on p.id = ev.user_id where ev.appts > 0
    union all
    select 'leads', p.id, p.name, p.photo_path, ev.leads from ev join people p on p.id = ev.user_id where ev.leads > 0
    union all
    select 'calls', p.id, p.name, p.photo_path, ca.calls from ca join people p on p.id = ca.user_id where ca.calls > 0
  ), best as (
    select distinct on (what) what, id, name, photo_path, n from top order by what, n desc, name
  )
  select case when coalesce((select (value->>'spotlight')::boolean from public.app_settings where key = 'team'), true) is false then null
              when public.app_user_id() is null then null
              else coalesce((select jsonb_object_agg(what, jsonb_build_object('id', id, 'name', name, 'photo', photo_path, 'count', n)) from best), '{}'::jsonb) end;
$function$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270225100000_signature_select.sql
-- ==============================================================================================================

-- Signature Select (Sean, Nov 2026): the fee a client pays for Lighthouse, exclusivity on the leads we call for
-- them and appointment confirmations, one fee for all their projects, monthly or yearly. Kept term by term:
--
--   select_terms   a client's terms: monthly (an amount a month from its start; runs until an end date is put
--                  in, when they stop) or annual (an amount a year, for its start to its end). A renewal or a
--                  new rate is a new term; the earlier ones stay, for what has come in.
--
--   select_access_ended(company)   a client on Signature Select whose last term has ended and that has none
--                  now: its people's access to Lighthouse stops (client_project_ids() gives them nothing; the
--                  app says why). A client never on it is as before.
--   my_select()    a client's own: the term now and when it ends, for their renewal notice.
--   select_charges(from, to, company)   what is charged in a time: each month of a monthly term (on its start
--                  day), each annual term (on its start): the Signature Select report. Administrators.
--   send_select_reminders(day)     the Sales Rep (else the administrators) told two weeks before a term ends,
--                  once, unless a later term follows it already. Daily, with the other alerts.
--
-- Administrators and the client's Sales Rep see and change its terms. Safe to run more than once.

create table if not exists public.select_terms (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references public.companies(id) on delete cascade,
  plan        text not null check (plan in ('monthly', 'annual')),
  amount      numeric(10, 2) not null check (amount > 0 and amount < 1000000),
  starts_on   date not null,
  ends_on     date,
  note        text check (length(note) <= 500),
  reminded_at timestamptz,
  created_by  bigint references public.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint select_terms_annual_end check (plan = 'monthly' or ends_on is not null),
  constraint select_terms_dates check (ends_on is null or ends_on >= starts_on)
);
create index if not exists select_terms_company on public.select_terms (company_id, starts_on desc);

alter table public.select_terms enable row level security;
drop policy if exists select_terms_rw on public.select_terms;
create policy select_terms_rw on public.select_terms for all to authenticated
  using ((select public.is_admin()) or exists (select 1 from public.companies c where c.id = company_id and c.sales_rep_id = (select public.app_user_id())))
  with check ((select public.is_admin()) or exists (select 1 from public.companies c where c.id = company_id and c.sales_rep_id = (select public.app_user_id())));
grant select, insert, update, delete on public.select_terms to authenticated;

create or replace function public.select_access_ended(p_company bigint)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.select_terms t where t.company_id = p_company)
     and not exists (select 1 from public.select_terms t where t.company_id = p_company
                      and (t.ends_on is null or t.ends_on >= public.business_today()));
$$;
grant execute on function public.select_access_ended(bigint) to authenticated;

-- A client's people see their projects only while their Signature Select is on (or they were never on it).
create or replace function public.client_project_ids()
 returns setof bigint
 language sql stable security definer set search_path = public as $$
  select p.id from public.projects p
  where p.company_id = public.app_company_id() and p.deleted_at is null
    and not public.select_access_ended(p.company_id)
  union
  select pa.project_id from public.project_assignments pa
  where pa.cl_user_id = public.app_user_id()
    and exists (select 1 from public.projects p where p.id = pa.project_id and p.deleted_at is null
                 and not public.select_access_ended(p.company_id));
$$;

create or replace function public.my_select()
returns table (plan text, starts_on date, ends_on date, ended boolean)
language sql stable security definer set search_path = public as $$
  with mine as (select public.app_company_id() as company)
  select t.plan, t.starts_on, t.ends_on, public.select_access_ended(mine.company)
    from mine
    left join lateral (
      -- The term on now, else the last one.
      select * from public.select_terms t where t.company_id = mine.company
       order by (t.starts_on <= public.business_today() and (t.ends_on is null or t.ends_on >= public.business_today())) desc,
                t.starts_on desc limit 1
    ) t on true
   where mine.company is not null and t.plan is not null;
$$;
grant execute on function public.my_select() to authenticated;

create or replace function public.select_charges(p_from date, p_to date, p_company bigint default null)
returns table (term_id bigint, company_id bigint, client text, plan text, charged_on date, amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'The Signature Select report is for administrators' using errcode = '42501';
  end if;
  return query
  select t.id, t.company_id, c.name, t.plan, d.day::date, t.amount
    from public.select_terms t
    join public.companies c on c.id = t.company_id
    cross join lateral (
      select (t.starts_on + make_interval(months => m))::date as day
        from generate_series(0, case when t.plan = 'monthly' then 600 else 0 end) m
    ) d
   where (p_company is null or t.company_id = p_company)
     and d.day between p_from and p_to
     and d.day <= coalesce(t.ends_on, d.day)
     and d.day <= public.business_today()
   order by d.day, c.name;
end $$;
revoke execute on function public.select_charges(date, date, bigint) from public, anon;
grant execute on function public.select_charges(date, date, bigint) to authenticated;

create or replace function public.send_select_reminders(p_day date)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := 0;
  v_to bigint[];
  r record;
begin
  for r in
    select t.id, t.plan, t.amount, t.ends_on, c.id as company_id, c.name as client, c.sales_rep_id
      from public.select_terms t join public.companies c on c.id = t.company_id and c.deleted_at is null
     where t.reminded_at is null and t.ends_on between p_day and p_day + 14
       and not exists (select 1 from public.select_terms n where n.company_id = t.company_id and n.id <> t.id and n.starts_on > t.starts_on)
     for update of t skip locked
  loop
    v_to := case when r.sales_rep_id is not null then array[r.sales_rep_id]
                 else array(select u.id from public.users u where u.role = 'admin' and u.status = 'active' and u.deleted_at is null) end;
    perform public.notify_users(
      v_to, 'system',
      left(format('Signature Select ends %s: %s', to_char(r.ends_on, 'FMMon FMDD'), r.client), 160),
      left(format('%s · %s. Their access to Lighthouse stops after %s unless it is renewed.',
        initcap(r.plan), to_char(r.amount, 'FM$999,999,990.00') || case when r.plan = 'monthly' then ' a month' else ' a year' end,
        to_char(r.ends_on, 'FMMonth FMDD, YYYY')), 1000),
      '/payments#select', 'payment_due');
    update public.select_terms set reminded_at = now() where id = r.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

create or replace function public.run_daily_alerts()
 returns integer
 language plpgsql security definer set search_path = public as $$
declare
  v_now timestamp := now() at time zone public.business_tz();
begin
  if extract(hour from v_now) < 7 then
    return 0;
  end if;
  return public.send_xdate_warnings(v_now::date) + public.send_appointment_reminders(v_now::date)
       + public.send_celebrations(v_now::date)
       + public.bill_project_months(v_now::date) + public.send_payment_reminders(v_now::date)
       + public.send_select_reminders(v_now::date);
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270226100000_client_login_projects.sql
-- ==============================================================================================================

-- Which of a client's projects each of its logins sees (Sean, Nov 2026: "A client is the parent account that
-- should view all of the projects the client is paying for. An agent are the child accounts for the projects
-- they are assigned to by the client... so an agent should only see the projects the client is buying for
-- them"). A client login is set, on Users, to see:
--
--   all    every project of its client (as before: the parent account)
--   only   only the projects ticked for it (client_user_projects): a producer of the client's
--
-- client_project_ids() follows it, so everything a client login reaches (projects, their names, appointments,
-- documents, reports) does. Administrators set it. Safe to run more than once.

alter table public.users add column if not exists project_scope text not null default 'all';
do $$ begin
  alter table public.users add constraint users_project_scope check (project_scope in ('all', 'only'));
exception when duplicate_object then null; end $$;
-- The users table grants its columns one by one.
grant update (project_scope) on public.users to authenticated;

create table if not exists public.client_user_projects (
  user_id    bigint not null references public.users(id) on delete cascade,
  project_id bigint not null references public.projects(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, project_id)
);
create index if not exists client_user_projects_project on public.client_user_projects (project_id);
alter table public.client_user_projects enable row level security;
drop policy if exists client_user_projects_admin on public.client_user_projects;
create policy client_user_projects_admin on public.client_user_projects for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists client_user_projects_own on public.client_user_projects;
create policy client_user_projects_own on public.client_user_projects for select to authenticated
  using (user_id = (select public.app_user_id()));
grant select, insert, update, delete on public.client_user_projects to authenticated;

-- Only an administrator changes which projects a login sees (as its role and client account).
CREATE OR REPLACE FUNCTION public.tg_users_guard_protected_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if public.is_admin() then
    return new;
  end if;
  if (new.role, new.status, new.company_id, new.auth_id, new.email, new.user_type_id, new.must_change_password, new.project_scope)
     is distinct from
     (old.role, old.status, old.company_id, old.auth_id, old.email, old.user_type_id, old.must_change_password, old.project_scope) then
    raise exception 'Only an administrator can change a user''s role, status, client account, projects or sign-in identity'
      using errcode = '42501';
  end if;
  return new;
end $function$;

-- A client login's projects: all its client's, or only those ticked for it (of its client's); either way
-- while its Signature Select is on. Projects assigned to it by name (project_assignments) as before.
create or replace function public.client_project_ids()
 returns setof bigint
 language sql stable security definer set search_path = public as $$
  with me as (
    select u.id, coalesce(u.project_scope, 'all') as scope from public.users u where u.id = public.app_user_id()
  )
  select p.id from public.projects p, me
  where me.scope = 'all' and p.company_id = public.app_company_id() and p.deleted_at is null
    and not public.select_access_ended(p.company_id)
  union
  select p.id from public.client_user_projects cup
    join me on me.id = cup.user_id and me.scope = 'only'
    join public.projects p on p.id = cup.project_id
  where p.company_id = public.app_company_id() and p.deleted_at is null
    and not public.select_access_ended(p.company_id)
  union
  select pa.project_id from public.project_assignments pa
  where pa.cl_user_id = public.app_user_id()
    and exists (select 1 from public.projects p where p.id = pa.project_id and p.deleted_at is null
                 and not public.select_access_ended(p.company_id));
$$;

-- What a client login sees beyond its projects (its client's own records: goals, removal requests): only a
-- login that sees all its client's projects.
create or replace function public.client_sees_all()
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select u.project_scope = 'all' from public.users u where u.id = public.app_user_id()), true);
$$;
grant execute on function public.client_sees_all() to authenticated;

-- Appointment updates, documents and removal requests: a login kept to some projects sees those projects' only.
drop policy if exists appointment_updates_read on public.appointment_updates;
create policy appointment_updates_read on public.appointment_updates for select to authenticated
  using ((select public.is_staff())
         or (company_id = (select public.app_company_id()) and ((select public.client_sees_all()) or project_id in (select public.client_project_ids()))));
drop policy if exists documents_read on public.documents;
create policy documents_read on public.documents for select to authenticated
  using ((select public.is_staff())
         or (company_id = (select public.app_company_id()) and (select public.client_sees_all()))
         or project_id in (select public.client_project_ids()));
drop policy if exists client_removals_read on public.client_removals;
create policy client_removals_read on public.client_removals for select
  using ((select public.is_staff())
         or (company_id = (select public.app_company_id())
             and ((select public.client_sees_all())
                  or exists (select 1 from public.leads l where l.id = lead_id and l.project_id in (select public.client_project_ids())))));

create or replace function public.lead_client_updates(p_lead_id bigint)
 RETURNS TABLE(id bigint, appointment_id bigint, status text, previous_status text, note text, potential_premium numeric, sold_lines jsonb, total_premium numeric, created_at timestamp with time zone, by_name text, by_client boolean, appt_date date, appt_time text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select x.id, x.appointment_id, x.status, x.previous_status, x.note, x.potential_premium, x.sold_lines, x.total_premium, x.created_at,
         nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''), u.role = 'client', a.appt_date, a.appt_time
    from public.appointment_updates x
    left join public.users u on u.id = x.created_by
    left join public.appointments a on a.id = x.appointment_id
   where x.lead_id = p_lead_id
     and public.app_user_id() is not null
     and (public.is_staff()
          or (x.company_id = public.app_company_id() and (public.client_sees_all() or x.project_id in (select public.client_project_ids()))))
   order by x.created_at desc, x.id desc
   limit 300;
$function$;

-- Taking names off: a client login, only names on the projects it sees.
CREATE OR REPLACE FUNCTION public.mark_names(p_ids bigint[], p_reason text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role    text := public.app_role();
  v_company bigint := public.app_company_id();
  v_me      bigint := public.app_user_id();
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_label   text := case p_reason when 'deletion' then 'Deletion' when 'dont_call' then 'Don''t call' else 'Current customer' end;
  v_stamp   text := public.note_stamp();
  v_by      text;
  r         public.call_results;
  l         record;
  v_marked  int := 0;
  v_kept    int := 0;
begin
  if v_me is null or v_role not in ('admin', 'manager', 'client') then
    raise exception 'Only a client''s people, administrators and account managers can take names off' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('deletion', 'dont_call', 'current_customer') then
    raise exception 'Choose why these names come off' using errcode = '22023';
  end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then
    raise exception 'Choose the names to take off' using errcode = '22023';
  end if;
  if array_length(p_ids, 1) > 5000 then
    raise exception 'Take off up to 5,000 names at a time' using errcode = '22023';
  end if;
  select coalesce(nullif(btrim(concat_ws(' ', first_name, last_name)), ''), email) into v_by from public.users where id = v_me;

  for l in
    select x.id, x.project_id, x.result_id, p.company_id, public.project_type_code(x.project_id) as kind, cr.effect
      from public.leads x
      join public.projects p on p.id = x.project_id
      join public.call_results cr on cr.id = x.result_id
     where x.id = any(p_ids) and x.deleted_at is null
     order by x.id
       for update of x
  loop
    -- A client login: its client's names, on the projects it sees (Nov 2026: a login kept to some projects).
    if v_role = 'client' and (l.company_id is distinct from v_company or l.project_id not in (select public.client_project_ids())) then
      raise exception 'Those names are not on your lists' using errcode = '42501';
    end if;
    if l.effect not in ('none', 'pending', 'correct_xdate') then
      v_kept := v_kept + 1;
      continue;
    end if;
    select * into r from public.call_results
     where project_type = l.kind and applies_to = 'name' and client_removal = p_reason
     order by sort_order limit 1;
    if not found then
      raise exception 'No call result to mark these names with' using errcode = 'P0002';
    end if;
    if l.result_id is distinct from r.id then
      update public.leads
         set result_id = r.id,
             status_id = coalesce((select s.id from public.lead_statuses s where s.code = r.status_code), status_id),
             resolved_at = coalesce(resolved_at, now())
       where id = l.id;
    end if;
    perform public.add_name_note(l.id, v_stamp || ' Taken off the list by ' || coalesce(v_by, 'the client') || ': ' || v_label
                                      || coalesce(' (' || v_note || ')', '') || '.');
    update public.client_removals
       set reason = p_reason, note = coalesce(v_note, note), removed_by = v_me
     where lead_id = l.id;
    v_marked := v_marked + 1;
  end loop;
  return jsonb_build_object('marked', v_marked, 'kept', v_kept, 'reason', v_label);
end $function$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270227100000_old_result_names.sql
-- ==============================================================================================================

-- The old system's call results, as Sean's test import showed them (Nov 2026):
--
--   "Call 0" … "Call 9"   a name called that many times with no contact: Viable-No Contact (now Viable-CallBack)
--                         on a DB Dev list; "XD-Call 0" … "XD-Call 9", Lead-No Contact on an appointment list.
--   "X-Date-Lead"         a lead: Lead-Hot Lead, as "X-Date Hot Lead" ("should be importing as Lead-Hot Lead").
--
-- Each old name belongs to one result of its kind of list: taken off any other first. Results are found by
-- their name or the old names they already answer to, so one renamed in Settings is still found.
-- Safe to run more than once.

do $$
declare
  v_calls text[] := array(select 'call ' || i from generate_series(0, 9) i)
                 || array(select 'call' || i from generate_series(0, 9) i)
                 || array(select 'call-' || i from generate_series(0, 9) i);
  v_xd_calls text[] := array(select 'xd-call ' || i from generate_series(0, 9) i)
                    || array(select 'xd call ' || i from generate_series(0, 9) i)
                    || array(select 'xd-call' || i from generate_series(0, 9) i);
  v_lead text[] := array['x-date-lead', 'x-date lead', 'xdate lead', 'xdate-lead'];
  v_target bigint;
begin
  -- DB Dev: Call 0–9.
  select id into v_target from public.call_results
   where project_type = 'DBDV' and (name in ('Viable-CallBack', 'Viable-No Contact') or 'viable-no contact' = any (aliases))
   order by (name = 'Viable-CallBack') desc limit 1;
  if v_target is not null then
    update public.call_results set aliases = array(select a from unnest(aliases) a where a <> all (v_calls))
     where project_type = 'DBDV' and id <> v_target and aliases && v_calls;
    update public.call_results set aliases = array(select distinct a from unnest(aliases || v_calls) a order by a) where id = v_target;
  end if;

  -- Appointment lists: XD-Call 0–9.
  select id into v_target from public.call_results
   where project_type = 'APPT' and (name = 'Lead-No Contact' or 'lead no contact' = any (aliases))
   order by (name = 'Lead-No Contact') desc limit 1;
  if v_target is not null then
    update public.call_results set aliases = array(select a from unnest(aliases) a where a <> all (v_xd_calls))
     where project_type = 'APPT' and id <> v_target and aliases && v_xd_calls;
    update public.call_results set aliases = array(select distinct a from unnest(aliases || v_xd_calls) a order by a) where id = v_target;
  end if;

  -- DB Dev: X-Date-Lead is a Lead-Hot Lead.
  select id into v_target from public.call_results
   where project_type = 'DBDV' and (name = 'Lead-Hot Lead' or 'x-date hot lead' = any (aliases))
   order by (name = 'Lead-Hot Lead') desc limit 1;
  if v_target is not null then
    update public.call_results set aliases = array(select a from unnest(aliases) a where a <> all (v_lead))
     where project_type = 'DBDV' and id <> v_target and aliases && v_lead;
    update public.call_results set aliases = array(select distinct a from unnest(aliases || v_lead) a order by a) where id = v_target;
  end if;
end $$;

-- ==============================================================================================================
-- 20270228100000_dashboard_conversion.sql
-- ==============================================================================================================

-- The administrator's dashboard tiles (Sean, Nov 2026):
--
--   A Sales Rep to show: the Leads and Appointments tiles count what the managers developed on that rep's
--   clients' projects (production_hours gains p_rep, for a day by the hour), and Active Clients counts their
--   clients (rep_client_stats).
--
--   Conversion by renewal month (renewal_conversion): "how many appts did we set vs leads that have/had a Jan
--   renewal month … this year vs last year … all or by sales rep clients". For a renewal month M of a year Y:
--     leads         the leads on appointment projects whose renewal month is M (their Ultimate X-date, else
--                   their soonest line's), developed before M/Y was out, and not closed out before its calling
--                   window began (still in the pipeline for that renewal);
--     appointments  those of them with an appointment set in its calling window: the four months before M/Y
--                   and M/Y itself (as the Match Tool's "renew in the next four months").
--   By renewal month, not the date itself: renewal dates are moved on a year as they come round.
--
-- Administrators only. Safe to run more than once.

drop function if exists public.production_hours(date, bigint);
create or replace function public.production_hours(p_day date, p_user bigint default null, p_rep bigint default null)
 returns table(hour integer, leads bigint, appointments bigint)
 language plpgsql
 stable
 set search_path to 'public'
as $function$
declare
  v_tz   text   := public.business_tz();
  v_user bigint := case when public.is_admin() then p_user else public.app_user_id() end;
  v_rep  bigint := case when public.is_admin() then p_rep else null end;
begin
  if p_day is null then
    raise exception 'Choose a day' using errcode = '22023';
  end if;
  return query
  select extract(hour from pe.created_at at time zone v_tz)::integer,
         count(*) filter (where pe.kind = 'lead'),
         count(*) filter (where pe.kind = 'appointment')
    from public.pay_events pe
   where pe.created_at >= (p_day::timestamp at time zone v_tz)
     and pe.created_at <  ((p_day + 1)::timestamp at time zone v_tz)
     and pe.user_id is not null and not pe.is_chargeback
     and pe.kind in ('lead', 'appointment')
     and (v_user is null or pe.user_id = v_user)
     -- A Sales Rep's clients' projects (Nov 2026).
     and (v_rep is null or pe.project_id in (select p.id from public.projects p join public.companies c on c.id = p.company_id where c.sales_rep_id = v_rep))
   group by 1
   order by 1;
end $function$;
grant execute on function public.production_hours(date, bigint, bigint) to authenticated;

-- A Sales Rep's clients for the Active Clients tile: how many are active, and each of their projects' leads.
create or replace function public.rep_client_stats(p_rep bigint)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'For administrators' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'active_clients', (select count(*) from public.companies c where c.status = 'active' and c.deleted_at is null and c.sales_rep_id = p_rep),
    'project_leads', (select coalesce(jsonb_agg(n order by pid), '[]'::jsonb) from (
        select p.id as pid, (select count(*) from public.leads l where l.project_id = p.id and l.deleted_at is null) as n
          from public.projects p join public.companies c on c.id = p.company_id
         where c.sales_rep_id = p_rep and p.deleted_at is null and c.deleted_at is null) x));
end $$;
grant execute on function public.rep_client_stats(bigint) to authenticated;

create or replace function public.renewal_conversion(p_year integer, p_rep bigint default null)
returns table(year integer, month integer, leads bigint, appointments bigint)
language plpgsql stable security definer set search_path = public set work_mem = '64MB' as $$
begin
  if not public.is_admin() then
    raise exception 'For administrators' using errcode = '42501';
  end if;
  if p_year is null or p_year < 2000 or p_year > 2100 then
    raise exception 'Choose a year' using errcode = '22023';
  end if;
  return query
  with cohorts as (
    -- Each renewal month of the year chosen and the year before, with its calling window.
    select y::int as year, m::int as month,
           (make_date(y::int, m::int, 1) - interval '4 months')::date as opens,
           (make_date(y::int, m::int, 1) + interval '1 month')::date as closes
      from generate_series(p_year - 1, p_year) y, generate_series(1, 12) m
  ), pipeline as (
    -- The leads on appointment projects (a Sales Rep's clients' only, when one is chosen), each with its renewal month.
    select l.id, coalesce(l.promoted_at, l.created_at) as developed, l.resolved_at,
           extract(month from r.renewal)::int as month
      from public.leads l
      join public.projects p on p.id = l.project_id and p.deleted_at is null
      join public.project_types t on t.id = p.project_type_id and t.code = 'APPT'
      left join public.companies c on c.id = p.company_id
      cross join lateral (
        select min(coalesce(i.ultimate_xdate, least(i.pkg_xdate, i.wc_xdate, i.auto_xdate, i.health_xdate, i.dental_xdate,
                                                     i.vision_xdate, i.prof_liab_xdate, i.do_xdate, i.eo_xdate))) as renewal
          from public.insurance_details i where i.lead_id = l.id
      ) r
     where l.deleted_at is null and l.stage = 'appt' and r.renewal is not null
       and (p_rep is null or c.sales_rep_id = p_rep)
  ), set_on as (
    -- When each of those leads had an appointment set (not one found invalid).
    select a.lead_id, a.appt_create_date as at
      from public.appointments a
     where a.deleted_at is null and a.invalid_at is null and a.lead_id in (select id from pipeline)
  )
  select k.year, k.month,
         count(pl.id)::bigint,
         count(pl.id) filter (where exists (
           select 1 from set_on s where s.lead_id = pl.id and s.at >= k.opens and s.at < k.closes))::bigint
    from cohorts k
    left join pipeline pl on pl.month = k.month
                         and pl.developed < k.closes
                         and (pl.resolved_at is null or pl.resolved_at >= k.opens)
   group by k.year, k.month
   order by k.year, k.month;
end $$;
revoke execute on function public.renewal_conversion(integer, bigint) from public, anon;
grant execute on function public.renewal_conversion(integer, bigint) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270301100000_campaign_types.sql
-- ==============================================================================================================

-- Campaign Types (Sean, Nov 2026): a lead sheet's layout for an industry other than insurance (IT/MSPs first, and
-- Signature's own calls to agents). An administrator builds one in Settings from the insurance fields (each
-- renamed or turned off: the tabs, the Business details, the key date, the policy lines) and fields of their own;
-- a client is given one, and its leads show that layout, to staff and to the client. A client with none: Insurance,
-- as before. Call results, appointments and everything else stay as they are.
--
--   campaign_types            name, fields: { builtin: { <key>: { label, hidden } }, custom: [{ id, label, type, options }] }
--   companies.campaign_type_id   the client's (none: Insurance)
--   leads.custom              the answers to a campaign type's own fields, by field id
--
-- Everyone signed in reads the types (a client's lead sheet is laid out by its own); administrators change them.
-- Safe to run more than once.

create table if not exists public.campaign_types (
  id         bigint generated always as identity primary key,
  name       text not null check (length(btrim(name)) between 1 and 60),
  fields     jsonb not null default '{}'::jsonb,
  created_by bigint references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists campaign_types_name on public.campaign_types (lower(btrim(name)));

alter table public.campaign_types enable row level security;
drop policy if exists campaign_types_read on public.campaign_types;
create policy campaign_types_read on public.campaign_types for select to authenticated using (true);
drop policy if exists campaign_types_admin on public.campaign_types;
create policy campaign_types_admin on public.campaign_types for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
grant select, insert, update, delete on public.campaign_types to authenticated;

alter table public.companies add column if not exists campaign_type_id bigint references public.campaign_types(id) on delete set null;
alter table public.leads add column if not exists custom jsonb not null default '{}'::jsonb;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270302100000_campaign_project_info.sql
-- ==============================================================================================================

-- Campaign Types, phase 2 (Sean, Nov 2026): a campaign type's own Project Info questions, answered per project.
-- (Its renamed and turned-off parts live on the type itself, campaign_types.fields.) Safe to run more than once.

alter table public.project_profiles add column if not exists custom jsonb not null default '{}'::jsonb;

-- The server's own role reads the campaign types too: a lead sheet emailed to the client, and Project Info saved
-- (from the app or the client's link), are laid out by them.
grant select, insert, update, delete on public.campaign_types to service_role;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270303100000_best_times.sql
-- ==============================================================================================================

-- Best Times to Call (Sean and Darcy, Nov 2026): when calls turn into leads and appointments, by day of the week and
-- hour of the day in the business's own local time (9 AM is 9 AM where the business is), from the calls already
-- recorded. Filtered by days, client, project, manager, industry (SIC, a code or its first digits) and state; and
-- broken down by industry, state, project type or manager.
--
--   us_state_tz(state)   a US state's time zone (the one most of it keeps)
--   best_times(...)      calls, leads and appointments by (breakdown,) day (1 Monday … 7 Sunday) and hour.
--
-- A call counts as a lead when its result makes the name one (effect 'promote'), an appointment when it sets one
-- (effect 'appointment'). Where the business is: its lead's state, else its project's time zone, else the
-- business's own. Administrators only. Safe to run more than once.

create or replace function public.us_state_tz(p_state text)
returns text
language sql immutable parallel safe set search_path = '' as $$
  select case upper(btrim(coalesce(p_state, '')))
    when 'AZ' then 'America/Phoenix'
    when 'HI' then 'Pacific/Honolulu'
    when 'AK' then 'America/Anchorage'
    when 'PR' then 'America/Puerto_Rico'
    else case
      when upper(btrim(coalesce(p_state, ''))) in ('CA', 'NV', 'OR', 'WA') then 'America/Los_Angeles'
      when upper(btrim(coalesce(p_state, ''))) in ('CO', 'ID', 'MT', 'NM', 'UT', 'WY') then 'America/Denver'
      when upper(btrim(coalesce(p_state, ''))) in ('AL', 'AR', 'IL', 'IA', 'KS', 'LA', 'MN', 'MS', 'MO', 'NE', 'ND', 'OK', 'SD', 'TN', 'TX', 'WI') then 'America/Chicago'
      when upper(btrim(coalesce(p_state, ''))) in ('CT', 'DE', 'DC', 'FL', 'GA', 'IN', 'KY', 'ME', 'MD', 'MA', 'MI', 'NH', 'NJ', 'NY', 'NC', 'OH', 'PA', 'RI', 'SC', 'VT', 'VA', 'WV') then 'America/New_York'
    end
  end;
$$;
grant execute on function public.us_state_tz(text) to authenticated;

create or replace function public.best_times(
  p_from date, p_to date,
  p_company bigint default null, p_project bigint default null, p_user bigint default null,
  p_sic text default null, p_state text default null, p_by text default null
)
returns table(dim text, dim_label text, dow integer, hour integer, calls bigint, leads bigint, appts bigint)
language plpgsql stable security definer set search_path = public set work_mem = '64MB' as $$
declare
  v_tz text := public.business_tz();
begin
  if not public.is_admin() then
    raise exception 'Best Times to Call is for administrators' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Choose the days' using errcode = '22023';
  end if;
  return query
  with c as (
    select cr.call_date, cr.user_id, l.state, l.sic_code, t.code as type_code, cres.effect,
           coalesce(public.us_state_tz(l.state), z.iana, v_tz) as tz
      from public.call_records cr
      join public.leads l on l.id = cr.lead_id
      join public.projects p on p.id = coalesce(cr.project_id, l.project_id)
      left join public.project_types t on t.id = p.project_type_id
      left join public.timezones z on z.id = p.timezone_id
      left join public.call_results cres on cres.id = cr.result_id
     where cr.call_date >= (p_from::timestamp at time zone v_tz)
       and cr.call_date < ((p_to + 1)::timestamp at time zone v_tz)
       and (p_company is null or p.company_id = p_company)
       and (p_project is null or p.id = p_project)
       and (p_user is null or cr.user_id = p_user)
       and (p_sic is null or replace(coalesce(l.sic_code, ''), '-', '') like replace(p_sic, '-', '') || '%')
       and (p_state is null or upper(l.state) = upper(p_state))
  ), local as (
    select case p_by
             when 'sic' then coalesce(nullif(left(replace(c.sic_code, '-', ''), 4), ''), '—')
             when 'state' then coalesce(nullif(upper(c.state), ''), '—')
             when 'type' then coalesce(c.type_code, '—')
             when 'manager' then coalesce(c.user_id::text, '—')
             else null end as dim,
           extract(isodow from c.call_date at time zone c.tz)::integer as dow,
           extract(hour from c.call_date at time zone c.tz)::integer as hour,
           c.effect
      from c
  )
  select x.dim,
         case p_by
           when 'sic' then (select s.description from public.sic_codes s where s.code = x.dim limit 1)
           when 'manager' then (select nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), '') from public.users u where u.id::text = x.dim)
           when 'type' then case x.dim when 'APPT' then 'Appointment projects' when 'DBDV' then 'DB Dev projects' else x.dim end
           else x.dim end,
         x.dow, x.hour, count(*)::bigint,
         count(*) filter (where x.effect = 'promote')::bigint,
         count(*) filter (where x.effect = 'appointment')::bigint
    from local x
   group by x.dim, x.dow, x.hour
   order by x.dim nulls first, x.dow, x.hour;
end $$;
revoke execute on function public.best_times(date, date, bigint, bigint, bigint, text, text, text) from public, anon;
grant execute on function public.best_times(date, date, bigint, bigint, bigint, text, text, text) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270304100000_heat_map_managers.sql
-- ==============================================================================================================

-- Best Times to Call is now the Production Heat Map (Sean, Nov 2026: "Can we name it Production Heat Map? … great for
-- Managers to have too (for the projects they are assigned to)"). best_times() as before for an administrator; a
-- manager gets the calls on the projects they're assigned to, every manager's calls on them. Safe to run more than once.

create or replace function public.best_times(
  p_from date, p_to date,
  p_company bigint default null, p_project bigint default null, p_user bigint default null,
  p_sic text default null, p_state text default null, p_by text default null
)
returns table(dim text, dim_label text, dow integer, hour integer, calls bigint, leads bigint, appts bigint)
language plpgsql stable security definer set search_path = public set work_mem = '64MB' as $$
declare
  v_tz text := public.business_tz();
  -- A manager: the projects they're assigned to (an administrator: every project).
  v_mine bigint := case when public.is_admin() then null else public.app_user_id() end;
begin
  if not public.is_admin() and coalesce(public.app_role(), '') <> 'manager' then
    raise exception 'The Production Heat Map is for administrators and managers' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Choose the days' using errcode = '22023';
  end if;
  return query
  with c as (
    select cr.call_date, cr.user_id, l.state, l.sic_code, t.code as type_code, cres.effect,
           coalesce(public.us_state_tz(l.state), z.iana, v_tz) as tz
      from public.call_records cr
      join public.leads l on l.id = cr.lead_id
      join public.projects p on p.id = coalesce(cr.project_id, l.project_id)
      left join public.project_types t on t.id = p.project_type_id
      left join public.timezones z on z.id = p.timezone_id
      left join public.call_results cres on cres.id = cr.result_id
     where cr.call_date >= (p_from::timestamp at time zone v_tz)
       and cr.call_date < ((p_to + 1)::timestamp at time zone v_tz)
       and (p_company is null or p.company_id = p_company)
       and (p_project is null or p.id = p_project)
       and (p_user is null or cr.user_id = p_user)
       and (p_sic is null or replace(coalesce(l.sic_code, ''), '-', '') like replace(p_sic, '-', '') || '%')
       and (p_state is null or upper(l.state) = upper(p_state))
       and (v_mine is null or p.id in (select pa.project_id from public.project_assignments pa where pa.ae_user_id = v_mine))
  ), local as (
    select case p_by
             when 'sic' then coalesce(nullif(left(replace(c.sic_code, '-', ''), 4), ''), '—')
             when 'state' then coalesce(nullif(upper(c.state), ''), '—')
             when 'type' then coalesce(c.type_code, '—')
             when 'manager' then coalesce(c.user_id::text, '—')
             else null end as dim,
           extract(isodow from c.call_date at time zone c.tz)::integer as dow,
           extract(hour from c.call_date at time zone c.tz)::integer as hour,
           c.effect
      from c
  )
  select x.dim,
         case p_by
           when 'sic' then (select s.description from public.sic_codes s where s.code = x.dim limit 1)
           when 'manager' then (select nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), '') from public.users u where u.id::text = x.dim)
           when 'type' then case x.dim when 'APPT' then 'Appointment projects' when 'DBDV' then 'DB Dev projects' else x.dim end
           else x.dim end,
         x.dow, x.hour, count(*)::bigint,
         count(*) filter (where x.effect = 'promote')::bigint,
         count(*) filter (where x.effect = 'appointment')::bigint
    from local x
   group by x.dim, x.dow, x.hour
   order by x.dim nulls first, x.dow, x.hour;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270305100000_early_starts.sql
-- ==============================================================================================================

-- Early Starts (Sean and Darcy, Nov 2026: "their average first-call time in the business's local time, how many calls
-- they make before 9 AM local and how those turn out, and how long from their first call to their first lead. That's
-- the 'paying an hour for no results' piece"). On the Production Heat Map, by manager, with its filters.
--
--   early_starts(...)   for each manager over the days: the days they called; their first call's average time in the
--                       business's local time; their calls before 9 AM local and after, each with the leads and
--                       appointments they made; and, on the days they made a lead, the average minutes from their
--                       first call to their first lead.
--
-- A day is the business's (Lighthouse's) day; a call's hour is its business's local time (its lead's state, else its
-- project's time zone, else Lighthouse's). Administrators: every manager; a manager: their own, on the projects
-- they're assigned to. Safe to run more than once.

create or replace function public.early_starts(
  p_from date, p_to date,
  p_company bigint default null, p_project bigint default null, p_user bigint default null,
  p_sic text default null, p_state text default null
)
returns table(user_id bigint, name text, days bigint, avg_first_minute numeric,
              early_calls bigint, early_leads bigint, early_appts bigint,
              later_calls bigint, later_leads bigint, later_appts bigint,
              lead_days bigint, avg_minutes_to_lead numeric)
language plpgsql stable security definer set search_path = public set work_mem = '64MB' as $$
declare
  v_tz text := public.business_tz();
  v_admin boolean := public.is_admin();
  v_me bigint := public.app_user_id();
begin
  if not v_admin and coalesce(public.app_role(), '') <> 'manager' then
    raise exception 'Early Starts is for administrators and managers' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Choose the days' using errcode = '22023';
  end if;
  return query
  with c as (
    select cr.user_id as uid, cr.call_date,
           (cr.call_date at time zone v_tz)::date as day,
           cr.call_date at time zone coalesce(public.us_state_tz(l.state), z.iana, v_tz) as local_at,
           cres.effect
      from public.call_records cr
      join public.leads l on l.id = cr.lead_id
      join public.projects p on p.id = coalesce(cr.project_id, l.project_id)
      left join public.timezones z on z.id = p.timezone_id
      left join public.call_results cres on cres.id = cr.result_id
     where cr.user_id is not null
       and cr.call_date >= (p_from::timestamp at time zone v_tz)
       and cr.call_date < ((p_to + 1)::timestamp at time zone v_tz)
       and (p_company is null or p.company_id = p_company)
       and (p_project is null or p.id = p_project)
       and (p_user is null or cr.user_id = p_user)
       and (p_sic is null or replace(coalesce(l.sic_code, ''), '-', '') like replace(p_sic, '-', '') || '%')
       and (p_state is null or upper(l.state) = upper(p_state))
       -- A manager: their own calls, on the projects they're assigned to.
       and (v_admin or (cr.user_id = v_me and p.id in (select pa.project_id from public.project_assignments pa where pa.ae_user_id = v_me)))
  ), daily as (
    -- Each manager's day: their first call (and its local time), and their first lead.
    select c.uid, c.day,
           min(c.call_date) as first_call,
           (array_agg(c.local_at order by c.call_date))[1] as first_local,
           min(c.call_date) filter (where c.effect = 'promote') as first_lead
      from c group by c.uid, c.day
  ), per as (
    select d.uid,
           count(*) as days,
           avg(extract(hour from d.first_local) * 60 + extract(minute from d.first_local)) as avg_first_minute,
           count(d.first_lead) as lead_days,
           avg(extract(epoch from (d.first_lead - d.first_call)) / 60) filter (where d.first_lead is not null) as avg_minutes_to_lead
      from daily d group by d.uid
  ), split as (
    select c.uid,
           count(*) filter (where extract(hour from c.local_at) < 9) as early_calls,
           count(*) filter (where extract(hour from c.local_at) < 9 and c.effect = 'promote') as early_leads,
           count(*) filter (where extract(hour from c.local_at) < 9 and c.effect = 'appointment') as early_appts,
           count(*) filter (where extract(hour from c.local_at) >= 9) as later_calls,
           count(*) filter (where extract(hour from c.local_at) >= 9 and c.effect = 'promote') as later_leads,
           count(*) filter (where extract(hour from c.local_at) >= 9 and c.effect = 'appointment') as later_appts
      from c group by c.uid
  )
  select p.uid, coalesce(nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''), u.email),
         p.days, round(p.avg_first_minute, 1),
         s.early_calls, s.early_leads, s.early_appts, s.later_calls, s.later_leads, s.later_appts,
         p.lead_days, round(p.avg_minutes_to_lead, 1)
    from per p
    join split s on s.uid = p.uid
    join public.users u on u.id = p.uid
   order by p.avg_first_minute nulls last;
end $$;
revoke execute on function public.early_starts(date, date, bigint, bigint, bigint, text, text) from public, anon;
grant execute on function public.early_starts(date, date, bigint, bigint, bigint, text, text) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270306100000_dashboard_layouts.sql
-- ==============================================================================================================

-- A customizable dashboard (Sean, Nov 2026: "Is it possible to make the dashboard customizable … so each person can
-- set it up how they like?"). Each person's layout of their dashboard (its sections' order, which are hidden or
-- collapsed, and where each sits: full width, left or right), and an administrator's default for each kind of
-- dashboard (user_id null), which a person's own starts from.
--
--   kind: 'admin', 'manager', 'client', 'agent' (whose dashboard it is: an administrator's, an account manager's…).
--   layout: { order: [section…], hidden: [section…], collapsed: [section…], place: { section: 'full'|'left'|'right' } }.
--
-- A person reads and keeps their own; everyone reads the defaults; administrators set the defaults (and read anyone's,
-- to see a manager's dashboard as they do). Safe to run more than once.

create table if not exists public.dashboard_layouts (
  id bigint generated always as identity primary key,
  user_id bigint references public.users(id) on delete cascade,
  kind text not null check (kind in ('admin', 'manager', 'client', 'agent')),
  layout jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint dashboard_layouts_one unique nulls not distinct (user_id, kind)
);

alter table public.dashboard_layouts enable row level security;
drop policy if exists dashboard_layouts_read on public.dashboard_layouts;
create policy dashboard_layouts_read on public.dashboard_layouts for select to authenticated
  using (user_id is null or user_id = public.app_user_id() or public.is_admin());
drop policy if exists dashboard_layouts_write on public.dashboard_layouts;
create policy dashboard_layouts_write on public.dashboard_layouts for all to authenticated
  using ((user_id is not null and user_id = public.app_user_id()) or (user_id is null and public.is_admin()))
  with check ((user_id is not null and user_id = public.app_user_id()) or (user_id is null and public.is_admin()));
grant select, insert, update, delete on public.dashboard_layouts to authenticated;
grant all on public.dashboard_layouts to service_role;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270307100000_campaign_report_filter.sql
-- ==============================================================================================================

-- Campaign Types phase 4 (Sean, Nov 2026: "dashboards/reports get a campaign-type filter, default Insurance, so IT
-- stats stay separate"). The campaign type a page is showing comes with each request as the X-Campaign-Type header
-- ('insurance', a campaign type's id, or 'all'), and the figures below count only its clients' projects:
--
--   campaign_companies()   the clients of the campaign type chosen (Insurance: those without one), or null for all
--                          (no header: every caller as before).
--
-- The administrator's dashboard (its tiles' hours, Active Clients, Conversion, the production chart) and the
-- Production Heat Map (with Early Starts) read it; the rest filter by client in the app. Each function as installed,
-- with that one condition more. rep_client_stats() takes no Sales Rep too (every client). Safe to run more than once.

create or replace function public.campaign_companies()
returns bigint[] language plpgsql stable security definer set search_path = public as $$
declare
  v text := nullif(btrim(coalesce(current_setting('request.headers', true), '{}')::json ->> 'x-campaign-type'), '');
begin
  if v is null or v = 'all' then return null; end if;
  -- Insurance: the clients without a campaign type (0 for a project without a client).
  if v = 'insurance' then
    return array(select c.id from public.companies c where c.campaign_type_id is null) || array[0::bigint];
  end if;
  if v ~ '^[1-9][0-9]{0,17}$' then
    return array(select c.id from public.companies c where c.campaign_type_id = v::bigint);
  end if;
  return null;
end $$;
revoke execute on function public.campaign_companies() from public, anon;
grant execute on function public.campaign_companies() to authenticated, service_role;

-- production_hours
CREATE OR REPLACE FUNCTION public.production_hours(p_day date, p_user bigint DEFAULT NULL::bigint, p_rep bigint DEFAULT NULL::bigint)
 RETURNS TABLE(hour integer, leads bigint, appointments bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  v_tz   text   := public.business_tz();
  v_user bigint := case when public.is_admin() then p_user else public.app_user_id() end;
  v_rep  bigint := case when public.is_admin() then p_rep else null end;
  v_cos  bigint[] := public.campaign_companies();
begin
  if p_day is null then
    raise exception 'Choose a day' using errcode = '22023';
  end if;
  return query
  select extract(hour from pe.created_at at time zone v_tz)::integer,
         count(*) filter (where pe.kind = 'lead'),
         count(*) filter (where pe.kind = 'appointment')
    from public.pay_events pe
   where pe.created_at >= (p_day::timestamp at time zone v_tz)
     and pe.created_at <  ((p_day + 1)::timestamp at time zone v_tz)
     and pe.user_id is not null and not pe.is_chargeback
     and pe.kind in ('lead', 'appointment')
     and (v_user is null or pe.user_id = v_user)
     -- A Sales Rep's clients' projects (Nov 2026).
     -- The campaign type chosen (Nov 2026).
     and (v_cos is null or pe.project_id in (select p.id from public.projects p where coalesce(p.company_id, 0) = any(v_cos)))
     and (v_rep is null or pe.project_id in (select p.id from public.projects p join public.companies c on c.id = p.company_id where c.sales_rep_id = v_rep))
   group by 1
   order by 1;
end $function$;

-- rep_client_stats
CREATE OR REPLACE FUNCTION public.rep_client_stats(p_rep bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_cos bigint[] := public.campaign_companies();
begin
  if not public.is_admin() then
    raise exception 'For administrators' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'active_clients', (select count(*) from public.companies c where c.status = 'active' and c.deleted_at is null
        and (p_rep is null or c.sales_rep_id = p_rep) and (v_cos is null or c.id = any(v_cos))),
    'project_leads', (select coalesce(jsonb_agg(n order by pid), '[]'::jsonb) from (
        select p.id as pid, (select count(*) from public.leads l where l.project_id = p.id and l.deleted_at is null) as n
          from public.projects p join public.companies c on c.id = p.company_id
         where (p_rep is null or c.sales_rep_id = p_rep) and (v_cos is null or c.id = any(v_cos))
           and p.deleted_at is null and c.deleted_at is null) x));
end $function$;

-- renewal_conversion
CREATE OR REPLACE FUNCTION public.renewal_conversion(p_year integer, p_rep bigint DEFAULT NULL::bigint)
 RETURNS TABLE(year integer, month integer, leads bigint, appointments bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET work_mem TO '64MB'
AS $function$
declare
  v_cos bigint[] := public.campaign_companies();
begin
  if not public.is_admin() then
    raise exception 'For administrators' using errcode = '42501';
  end if;
  if p_year is null or p_year < 2000 or p_year > 2100 then
    raise exception 'Choose a year' using errcode = '22023';
  end if;
  return query
  with cohorts as (
    -- Each renewal month of the year chosen and the year before, with its calling window.
    select y::int as year, m::int as month,
           (make_date(y::int, m::int, 1) - interval '4 months')::date as opens,
           (make_date(y::int, m::int, 1) + interval '1 month')::date as closes
      from generate_series(p_year - 1, p_year) y, generate_series(1, 12) m
  ), pipeline as (
    -- The leads on appointment projects (a Sales Rep's clients' only, when one is chosen), each with its renewal month.
    select l.id, coalesce(l.promoted_at, l.created_at) as developed, l.resolved_at,
           extract(month from r.renewal)::int as month
      from public.leads l
      join public.projects p on p.id = l.project_id and p.deleted_at is null
      join public.project_types t on t.id = p.project_type_id and t.code = 'APPT'
      left join public.companies c on c.id = p.company_id
      cross join lateral (
        select min(coalesce(i.ultimate_xdate, least(i.pkg_xdate, i.wc_xdate, i.auto_xdate, i.health_xdate, i.dental_xdate,
                                                     i.vision_xdate, i.prof_liab_xdate, i.do_xdate, i.eo_xdate))) as renewal
          from public.insurance_details i where i.lead_id = l.id
      ) r
     where l.deleted_at is null and l.stage = 'appt' and r.renewal is not null
       and (p_rep is null or c.sales_rep_id = p_rep)
       and (v_cos is null or coalesce(p.company_id, 0) = any(v_cos))
  ), set_on as (
    -- When each of those leads had an appointment set (not one found invalid).
    select a.lead_id, a.appt_create_date as at
      from public.appointments a
     where a.deleted_at is null and a.invalid_at is null and a.lead_id in (select id from pipeline)
  )
  select k.year, k.month,
         count(pl.id)::bigint,
         count(pl.id) filter (where exists (
           select 1 from set_on s where s.lead_id = pl.id and s.at >= k.opens and s.at < k.closes))::bigint
    from cohorts k
    left join pipeline pl on pl.month = k.month
                         and pl.developed < k.closes
                         and (pl.resolved_at is null or pl.resolved_at >= k.opens)
   group by k.year, k.month
   order by k.year, k.month;
end $function$;

-- production_chart
CREATE OR REPLACE FUNCTION public.production_chart(p_from date, p_to date, p_user bigint DEFAULT NULL::bigint, p_project bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  v_tz  text := public.business_tz();
  v_lo  timestamptz;
  v_hi  timestamptz;
  v     jsonb;
  v_cos bigint[] := public.campaign_companies();
begin
  if not public.is_admin() then
    raise exception 'Only an administrator sees the team''s production' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 731 then
    raise exception 'Choose up to two years' using errcode = '22023';
  end if;
  v_lo := p_from::timestamp at time zone v_tz;
  v_hi := (p_to + 1)::timestamp at time zone v_tz;

  with ev as (
    select (pe.created_at at time zone v_tz)::date as d, extract(hour from pe.created_at at time zone v_tz)::int as h, pe.kind
      from public.pay_events pe
     where pe.kind in ('lead', 'appointment') and not pe.is_chargeback
       and pe.created_at >= v_lo and pe.created_at < v_hi
       and (p_user is null or pe.user_id = p_user)
       and (p_project is null or pe.project_id = p_project)
       and (v_cos is null or pe.project_id in (select p.id from public.projects p where coalesce(p.company_id, 0) = any(v_cos)))
  ), wm as (
    select w.user_id, w.day, sum(w.minutes)::numeric as m
      from public.work_minutes(p_from, p_to, p_user) w
     group by 1, 2
  ), calls as (
    select c.user_id, (c.call_date at time zone v_tz)::date as d, c.project_id, count(*)::numeric as n
      from public.call_records c
     where c.call_date >= v_lo and c.call_date < v_hi and c.project_id is not null
       and (p_user is null or c.user_id = p_user)
     group by 1, 2, 3
  ), kinds as (
    select p.id, t.code from public.projects p join public.project_types t on t.id = p.project_type_id
  ), share as (
    -- Each person-day's minutes, over the projects called that day by their calls…
    select wm.day, c.project_id, wm.m * c.n / sum(c.n) over (partition by wm.user_id, wm.day) as mins
      from wm join calls c on c.user_id = wm.user_id and c.d = wm.day
    union all
    -- …or, with no calls that day, over the projects they are assigned to.
    select wm.day, pa.project_id, wm.m / count(*) over (partition by wm.user_id, wm.day)
      from wm join public.project_assignments pa on pa.ae_user_id = wm.user_id
     where not exists (select 1 from calls c where c.user_id = wm.user_id and c.d = wm.day)
  ), worked as (
    select s.day,
           sum(s.mins) filter (where k.code = 'DBDV') as lead_minutes,
           sum(s.mins) filter (where k.code = 'APPT') as appt_minutes
      from share s join kinds k on k.id = s.project_id
     where (p_project is null or s.project_id = p_project)
       and (v_cos is null or s.project_id in (select p.id from public.projects p where coalesce(p.company_id, 0) = any(v_cos)))
     group by 1
  ), days as (
    select d from ev union select day from worked
  )
  select jsonb_build_object(
    'days', coalesce((
      select jsonb_agg(jsonb_build_object(
               'day', x.d,
               'leads', (select count(*) from ev where ev.d = x.d and ev.kind = 'lead'),
               'appts', (select count(*) from ev where ev.d = x.d and ev.kind = 'appointment'),
               'lead_minutes', round(coalesce(w.lead_minutes, 0)),
               'appt_minutes', round(coalesce(w.appt_minutes, 0))) order by x.d)
        from days x left join worked w on w.day = x.d), '[]'::jsonb),
    'hours', case when p_from = p_to then coalesce((
      select jsonb_agg(jsonb_build_object('hour', h, 'leads', l, 'appts', a) order by h)
        from (select h, count(*) filter (where kind = 'lead') as l, count(*) filter (where kind = 'appointment') as a
                from ev group by h) q), '[]'::jsonb) end)
  into v;
  return v;
end $function$;

-- best_times
CREATE OR REPLACE FUNCTION public.best_times(p_from date, p_to date, p_company bigint DEFAULT NULL::bigint, p_project bigint DEFAULT NULL::bigint, p_user bigint DEFAULT NULL::bigint, p_sic text DEFAULT NULL::text, p_state text DEFAULT NULL::text, p_by text DEFAULT NULL::text)
 RETURNS TABLE(dim text, dim_label text, dow integer, hour integer, calls bigint, leads bigint, appts bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET work_mem TO '64MB'
AS $function$
declare
  v_tz text := public.business_tz();
  v_cos bigint[] := public.campaign_companies();
  -- A manager: the projects they're assigned to (an administrator: every project).
  v_mine bigint := case when public.is_admin() then null else public.app_user_id() end;
begin
  if not public.is_admin() and coalesce(public.app_role(), '') <> 'manager' then
    raise exception 'The Production Heat Map is for administrators and managers' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Choose the days' using errcode = '22023';
  end if;
  return query
  with c as (
    select cr.call_date, cr.user_id, l.state, l.sic_code, t.code as type_code, cres.effect,
           coalesce(public.us_state_tz(l.state), z.iana, v_tz) as tz
      from public.call_records cr
      join public.leads l on l.id = cr.lead_id
      join public.projects p on p.id = coalesce(cr.project_id, l.project_id)
      left join public.project_types t on t.id = p.project_type_id
      left join public.timezones z on z.id = p.timezone_id
      left join public.call_results cres on cres.id = cr.result_id
     where cr.call_date >= (p_from::timestamp at time zone v_tz)
       and cr.call_date < ((p_to + 1)::timestamp at time zone v_tz)
       and (p_company is null or p.company_id = p_company)
       and (p_project is null or p.id = p_project)
       and (p_user is null or cr.user_id = p_user)
       and (p_sic is null or replace(coalesce(l.sic_code, ''), '-', '') like replace(p_sic, '-', '') || '%')
       and (p_state is null or upper(l.state) = upper(p_state))
       and (v_cos is null or coalesce(p.company_id, 0) = any(v_cos))
       and (v_mine is null or p.id in (select pa.project_id from public.project_assignments pa where pa.ae_user_id = v_mine))
  ), local as (
    select case p_by
             when 'sic' then coalesce(nullif(left(replace(c.sic_code, '-', ''), 4), ''), '—')
             when 'state' then coalesce(nullif(upper(c.state), ''), '—')
             when 'type' then coalesce(c.type_code, '—')
             when 'manager' then coalesce(c.user_id::text, '—')
             else null end as dim,
           extract(isodow from c.call_date at time zone c.tz)::integer as dow,
           extract(hour from c.call_date at time zone c.tz)::integer as hour,
           c.effect
      from c
  )
  select x.dim,
         case p_by
           when 'sic' then (select s.description from public.sic_codes s where s.code = x.dim limit 1)
           when 'manager' then (select nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), '') from public.users u where u.id::text = x.dim)
           when 'type' then case x.dim when 'APPT' then 'Appointment projects' when 'DBDV' then 'DB Dev projects' else x.dim end
           else x.dim end,
         x.dow, x.hour, count(*)::bigint,
         count(*) filter (where x.effect = 'promote')::bigint,
         count(*) filter (where x.effect = 'appointment')::bigint
    from local x
   group by x.dim, x.dow, x.hour
   order by x.dim nulls first, x.dow, x.hour;
end $function$;

-- early_starts
CREATE OR REPLACE FUNCTION public.early_starts(p_from date, p_to date, p_company bigint DEFAULT NULL::bigint, p_project bigint DEFAULT NULL::bigint, p_user bigint DEFAULT NULL::bigint, p_sic text DEFAULT NULL::text, p_state text DEFAULT NULL::text)
 RETURNS TABLE(user_id bigint, name text, days bigint, avg_first_minute numeric, early_calls bigint, early_leads bigint, early_appts bigint, later_calls bigint, later_leads bigint, later_appts bigint, lead_days bigint, avg_minutes_to_lead numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET work_mem TO '64MB'
AS $function$
declare
  v_tz text := public.business_tz();
  v_cos bigint[] := public.campaign_companies();
  v_admin boolean := public.is_admin();
  v_me bigint := public.app_user_id();
begin
  if not v_admin and coalesce(public.app_role(), '') <> 'manager' then
    raise exception 'Early Starts is for administrators and managers' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Choose the days' using errcode = '22023';
  end if;
  return query
  with c as (
    select cr.user_id as uid, cr.call_date,
           (cr.call_date at time zone v_tz)::date as day,
           cr.call_date at time zone coalesce(public.us_state_tz(l.state), z.iana, v_tz) as local_at,
           cres.effect
      from public.call_records cr
      join public.leads l on l.id = cr.lead_id
      join public.projects p on p.id = coalesce(cr.project_id, l.project_id)
      left join public.timezones z on z.id = p.timezone_id
      left join public.call_results cres on cres.id = cr.result_id
     where cr.user_id is not null
       and cr.call_date >= (p_from::timestamp at time zone v_tz)
       and cr.call_date < ((p_to + 1)::timestamp at time zone v_tz)
       and (p_company is null or p.company_id = p_company)
       and (p_project is null or p.id = p_project)
       and (p_user is null or cr.user_id = p_user)
       and (p_sic is null or replace(coalesce(l.sic_code, ''), '-', '') like replace(p_sic, '-', '') || '%')
       and (p_state is null or upper(l.state) = upper(p_state))
       and (v_cos is null or coalesce(p.company_id, 0) = any(v_cos))
       -- A manager: their own calls, on the projects they're assigned to.
       and (v_admin or (cr.user_id = v_me and p.id in (select pa.project_id from public.project_assignments pa where pa.ae_user_id = v_me)))
  ), daily as (
    -- Each manager's day: their first call (and its local time), and their first lead.
    select c.uid, c.day,
           min(c.call_date) as first_call,
           (array_agg(c.local_at order by c.call_date))[1] as first_local,
           min(c.call_date) filter (where c.effect = 'promote') as first_lead
      from c group by c.uid, c.day
  ), per as (
    select d.uid,
           count(*) as days,
           avg(extract(hour from d.first_local) * 60 + extract(minute from d.first_local)) as avg_first_minute,
           count(d.first_lead) as lead_days,
           avg(extract(epoch from (d.first_lead - d.first_call)) / 60) filter (where d.first_lead is not null) as avg_minutes_to_lead
      from daily d group by d.uid
  ), split as (
    select c.uid,
           count(*) filter (where extract(hour from c.local_at) < 9) as early_calls,
           count(*) filter (where extract(hour from c.local_at) < 9 and c.effect = 'promote') as early_leads,
           count(*) filter (where extract(hour from c.local_at) < 9 and c.effect = 'appointment') as early_appts,
           count(*) filter (where extract(hour from c.local_at) >= 9) as later_calls,
           count(*) filter (where extract(hour from c.local_at) >= 9 and c.effect = 'promote') as later_leads,
           count(*) filter (where extract(hour from c.local_at) >= 9 and c.effect = 'appointment') as later_appts
      from c group by c.uid
  )
  select p.uid, coalesce(nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''), u.email),
         p.days, round(p.avg_first_minute, 1),
         s.early_calls, s.early_leads, s.early_appts, s.later_calls, s.later_leads, s.later_appts,
         p.lead_days, round(p.avg_minutes_to_lead, 1)
    from per p
    join split s on s.uid = p.uid
    join public.users u on u.id = p.uid
   order by p.avg_first_minute nulls last;
end $function$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270308100000_phone_line_serves.sql
-- ==============================================================================================================

-- A local line's other area code (Sean, Nov 2026: caller IDs by the project's area code). Where Twilio had no number
-- left in an area code, the line was bought in the overlay that shares its map (470 for 770, 929 for 917): `serves`
-- is the area code it calls for besides its own, so Auto picks it for a project there. Its own area code first.
--
-- Safe to run more than once.

alter table public.phone_lines add column if not exists serves text check (serves ~ '^[2-9][0-9]{2}$');
create index if not exists phone_lines_serves on public.phone_lines (serves) where kind = 'local' and serves is not null;

-- ==============================================================================================================
-- 20270309100000_manager_lists.sql
-- ==============================================================================================================

-- The Account Managers page, opened up (Sean, Nov 2026: "for the Leads, Appointments, Projects not worked in 7 days
-- columns… can a list open up for that data by clicking on the #s?"; "a great stat would be the # of projects a
-- manager has that haven't been worked in more than 7 days"). For administrators, read with the server's own rights
-- after checking (as manager_period_stats is).
--
--   manager_stale_projects(p_days)   each manager's active projects (assigned to them, the project Active) they
--                                    haven't called on in more than p_days days, or ever: the last call theirs
--   manager_list(p_user, p_kind, p_from, p_to)
--                                    what one manager's figure counts, a row each, as the page counts it:
--     developed     leads they developed (DB dev): their lead pay events, less chargebacks (production_report)
--     appts         appointments they set: their appointment pay events, less chargebacks (production_report)
--     called        leads at appointment setting they called, each once, on the last day they did
--     invalidAppts  appointments they set marked invalid in the days
--     invalidLeads  leads they developed marked invalid (a Lead-Invalid result) in the days
--     held          leads at appointment setting assigned to them now (user_workload's leads_held)
--   Days are the business's, both ends kept; at most 1,000 rows, newest first.
--
-- Safe to run more than once.

create or replace function public.manager_stale_projects(p_days int default 7)
returns table (user_id bigint, project_id bigint, project text, client text, last_worked timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can see the team''s figures' using errcode = '42501';
  end if;
  return query
  select pa.ae_user_id, p.id, p.name, c.name, w.last_worked
    from public.project_assignments pa
    join public.users u on u.id = pa.ae_user_id and u.role = 'manager' and u.deleted_at is null
    join public.projects p on p.id = pa.project_id
    join public.project_statuses s on s.id = p.status_id and s.name = 'Active'
    left join public.companies c on c.id = p.company_id
    left join lateral (
      select max(cr.call_date) as last_worked from public.call_records cr
       where cr.project_id = p.id and cr.user_id = pa.ae_user_id
    ) w on true
   where w.last_worked is null or w.last_worked < now() - make_interval(days => greatest(coalesce(p_days, 7), 1))
   order by pa.ae_user_id, w.last_worked nulls first, p.name;
end $$;

revoke execute on function public.manager_stale_projects(int) from public, anon;
grant execute on function public.manager_stale_projects(int) to authenticated;

create or replace function public.manager_list(p_user bigint, p_kind text, p_from date, p_to date)
returns table (lead_id bigint, company text, project_id bigint, project text, day date, note text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_tz    text := public.business_tz();
  v_start timestamptz := (p_from::timestamp at time zone v_tz);
  v_end   timestamptz := ((p_to + 1)::timestamp at time zone v_tz);
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can see the team''s figures' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'Choose up to a year of days' using errcode = '22023';
  end if;

  if p_kind in ('developed', 'appts') then
    return query
    select pe.lead_id, l.company_name, pe.project_id, p.name, (pe.created_at at time zone v_tz)::date, null::text
      from public.pay_events pe
      left join public.leads l on l.id = pe.lead_id
      left join public.projects p on p.id = pe.project_id
     where pe.user_id = p_user and pe.kind = case p_kind when 'developed' then 'lead' else 'appointment' end
       and not pe.is_chargeback and pe.created_at >= v_start and pe.created_at < v_end
     order by pe.created_at desc
     limit 1000;
  elsif p_kind = 'called' then
    return query
    select x.lead_id, l.company_name, x.project_id, p.name, (x.last_call at time zone v_tz)::date, r.name
      from (
        select distinct on (c.lead_id) c.lead_id, c.project_id, c.call_date as last_call, c.result_id
          from public.call_records c
         where c.user_id = p_user and c.stage = 'appt' and c.call_date >= v_start and c.call_date < v_end
         order by c.lead_id, c.call_date desc
      ) x
      left join public.leads l on l.id = x.lead_id
      left join public.projects p on p.id = x.project_id
      left join public.call_results r on r.id = x.result_id
     order by x.last_call desc
     limit 1000;
  elsif p_kind = 'invalidAppts' then
    return query
    select a.lead_id, l.company_name, coalesce(a.set_project_id, a.project_id), p.name, (a.invalid_at at time zone v_tz)::date,
           'Appointment ' || to_char(a.appt_date, 'FMMM/FMDD/YYYY')
      from public.appointments a
      left join public.leads l on l.id = a.lead_id
      left join public.projects p on p.id = coalesce(a.set_project_id, a.project_id)
     where a.user_id = p_user and a.deleted_at is null and a.invalid_at >= v_start and a.invalid_at < v_end
     order by a.invalid_at desc
     limit 1000;
  elsif p_kind = 'invalidLeads' then
    return query
    select c.lead_id, l.company_name, c.project_id, p.name, (c.call_date at time zone v_tz)::date, r.name
      from public.call_records c
      join public.call_results r on r.id = c.result_id and r.effect = 'lead_invalid'
      join public.leads l on l.id = c.lead_id
      left join public.projects p on p.id = c.project_id
     where l.dbdv_user_id = p_user and c.call_date >= v_start and c.call_date < v_end
     order by c.call_date desc
     limit 1000;
  elsif p_kind = 'held' then
    return query
    select l.id, l.company_name, l.project_id, p.name, (l.date_last_worked at time zone v_tz)::date, r.name
      from public.leads l
      join public.call_results r on r.id = l.result_id
      left join public.projects p on p.id = l.project_id
     where l.assigned_user_id = p_user and l.stage = 'appt'
     order by l.date_last_worked desc nulls last, l.company_name
     limit 1000;
  else
    raise exception 'Unknown list: %', p_kind using errcode = '22023';
  end if;
end $$;

revoke execute on function public.manager_list(bigint, text, date, date) from public, anon;
grant execute on function public.manager_list(bigint, text, date, date) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270310100000_set_project_reps.sql
-- ==============================================================================================================

-- Several reps on or off a project at once (Sean, Nov 2026: "I can only add one person at a time… imagine if I had to
-- assign 8 people to this project… pick multiple people and just do it one time versus one by one"), as the old
-- system's AE Assignment did: everyone added (p_add) and taken off (p_remove) in one go, then the names still to call
-- shared out evenly once (distribute_names()), not once a person. The same rules as set_project_rep(): administrators
-- and account managers only; only active staff can work a project; a row that also links a client contact keeps it.
--
-- Safe to run more than once.

create or replace function public.set_project_reps(p_project_id bigint, p_add bigint[] default '{}', p_remove bigint[] default '{}')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user public.users;
  v_id   bigint;
begin
  if not public.is_manager() then
    raise exception 'Only administrators and account managers can change who works a project' using errcode = '42501';
  end if;
  perform 1 from public.projects where id = p_project_id for update;
  if not found then
    raise exception 'That project no longer exists' using errcode = 'P0002';
  end if;

  foreach v_id in array coalesce(p_add, '{}') loop
    -- Someone both added and taken off: added.
    select * into v_user from public.users where id = v_id;
    if not found then
      raise exception 'That person no longer has an account' using errcode = 'P0002';
    end if;
    if v_user.role not in ('admin', 'manager', 'agent') then
      raise exception 'Only staff can work a project' using errcode = '22023';
    end if;
    if v_user.status is distinct from 'active' then
      raise exception '% cannot work a project until their account is active',
        coalesce(nullif(concat_ws(' ', v_user.first_name, v_user.last_name), ''), v_user.email) using errcode = '22023';
    end if;
    insert into public.project_assignments (project_id, ae_user_id)
    select p_project_id, v_id
     where not exists (select 1 from public.project_assignments where project_id = p_project_id and ae_user_id = v_id);
  end loop;

  foreach v_id in array coalesce(p_remove, '{}') loop
    continue when v_id = any(coalesce(p_add, '{}'));
    update public.project_assignments set ae_user_id = null
     where project_id = p_project_id and ae_user_id = v_id and cl_user_id is not null;
    delete from public.project_assignments where project_id = p_project_id and ae_user_id = v_id;
  end loop;

  return public.distribute_names(p_project_id);
end $$;

revoke execute on function public.set_project_reps(bigint, bigint[], bigint[]) from public, anon;
grant execute on function public.set_project_reps(bigint, bigint[], bigint[]) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270311100000_long_share_out.sql
-- ==============================================================================================================

-- Time enough to share out a big project's names (Sean, Nov 2026: putting two reps on a project of 9,540 names failed
-- with "canceling statement due to statement timeout"; a smaller one was fine). Everything the app asks of the
-- database as someone signed in stops after 8 seconds (the `authenticated` role's statement_timeout), and sharing
-- out rewrites every name a rep gains or loses: thousands of rows on a big list. These, the ones that share names
-- out, get two minutes of their own: the API (PostgREST) applies a function's statement_timeout to its call.
--
--   set_project_reps / set_project_rep / set_project_manager   reps on or off a project, then shared out
--   distribute_project_names                                   Share names evenly
--   move_names / change_results / renew_project                names moved, results changed, a project renewed
--
-- Each only if it is there (set_project_reps: 20270310). Safe to run more than once.

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.set_project_reps(bigint, bigint[], bigint[])',
    'public.set_project_rep(bigint, bigint, boolean)',
    'public.set_project_manager(bigint, bigint)',
    'public.distribute_project_names(bigint)',
    'public.move_names(bigint[], bigint, bigint)',
    'public.change_results(bigint[], bigint)',
    'public.renew_project(bigint, text, integer, integer, date, date, bigint[], text, bigint[], boolean)'
  ] loop
    if to_regprocedure(f) is not null then
      execute format('alter function %s set statement_timeout = %L', f, '120s');
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270312100000_carrier_optional.sql
-- ==============================================================================================================

-- A sold account's carrier, when the client knows it (Sean, Dec 2026: "it won't let me save it without a carrier…
-- Not all of our clients will put in the carrier they placed it with and there could be situations where the carrier
-- isn't listed on our master list… change this section so carrier isn't required"). update_appointment_status()
-- keeps each sold line's premium and, if given, its carrier (any name, up to 120 characters); none is no longer refused.
--
-- Changed where it says so, in the function as it is now (20261226's hand-over rewrote it the same way). A function
-- not as expected is said, not stopped. Safe to run more than once.

do $$
declare
  def text;
  old_text text := E'      if v_carrier is null then\n        raise exception ''Choose the carrier each line was placed with'' using errcode = ''22023'';\n      end if;\n';
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = 'update_appointment_status' and p.pronamespace = 'public'::regnamespace loop
    if position('Choose the carrier each line was placed with' in def) = 0 then
      continue;
    end if;
    if position(old_text in def) = 0 then
      raise warning 'carrier optional: update_appointment_status does not say what was expected; the carrier is still required';
      continue;
    end if;
    execute replace(def, old_text, '');
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270313100000_long_deletes.sql
-- ==============================================================================================================

-- Time enough to delete a big project (Sean, Dec 2026: deleting a test project of ~9,700 names timed out, as sharing
-- out 9,540 had: 20270311). Everything the app asks of the database as someone signed in stops after 8 seconds (the
-- `authenticated` role's statement_timeout), and deleting a project, or a client, flags every name and appointment in
-- it; restoring one brings them all back. These get two minutes of their own: the API (PostgREST) applies a
-- function's statement_timeout to its call.
--
--   remove_record       a delete: a client, a project, a lead … with everything that goes with it
--   remove_sent_names   with a project, the names it sent on to its appointment project
--   restore_record      Settings → Deleted: Restore
--
-- Each only if it is there. Safe to run more than once.

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.remove_record(text, bigint)',
    'public.remove_sent_names(bigint)',
    'public.restore_record(text, bigint)'
  ] loop
    if to_regprocedure(f) is not null then
      execute format('alter function %s set statement_timeout = %L', f, '120s');
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270314100000_appt_goals_from_lead_projects.sql
-- ==============================================================================================================

-- An appointment project's goals, the total of its lead projects' (Sean, Dec 2026: "4 lead projects that promote to 1
-- appt project… each of the lead projects had their own lead goal. I like to keep the overall lead & appt goal for the
-- appt project reflecting the total goals for the lead projects that are promoting to it… Can you setup the system to
-- where an appt project's lead and appt goals update automatically"). Kept so by the database, so the project's page,
-- Project Goals and the Match report all read the same figures, as they do now.
--
--   An appointment project that lead projects promote to (appt_project_id; deleted ones don't count) has, for leads
--   and for appointments, when any of them has that goal:
--     the goal (total)   the sum of theirs: each one's total, or else its monthly goal × its months (as the app counts
--                        them: start to due date, else 12)
--     the goal a month   the sum of theirs: each one's monthly goal, or else its total over its months (rounded up)
--   A kind none of them has a goal for is left as set on the appointment project itself.
--   Totaled again whenever one of them is added, moved to another appointment project, deleted or restored, or its
--   goals or dates change; and an edit to the appointment project's own goals is put back to the total.
--
-- Safe to run more than once.

-- A goal's months, as goalFromMonthly() counts them (src/lib/project-goals.js).
create or replace function public.goal_months(p_start date, p_end date)
returns integer
language sql immutable as $$
  select case when p_start is not null and p_end is not null and p_end >= p_start
              then greatest(1, round((p_end - p_start + 1) / (365.25 / 12))::int)
              else 12 end;
$$;

/** The lead projects' goals for an appointment project, summed: { lead_goal, lead_goal_month, appt_goal, appt_goal_month, feeders }. */
create or replace function public.appt_goal_totals(p_appt bigint)
returns table (feeders integer, lead_goal integer, lead_goal_month integer, appt_goal integer, appt_goal_month integer)
language sql stable security definer set search_path = public as $$
  with f as (
    select p.lead_goal, p.lead_goal_month, p.appt_goal, p.appt_goal_month,
           public.goal_months(p.start_date, p.end_date) as months,
           (p.start_date is not null and p.end_date is not null and p.end_date >= p.start_date) as dated
      from public.projects p
     where p.appt_project_id = p_appt and p.id <> p_appt and p.deleted_at is null
  ), e as (
    select case when lead_goal > 0 then lead_goal when lead_goal_month > 0 then lead_goal_month * months end as lt,
           case when lead_goal_month > 0 then lead_goal_month when lead_goal > 0 and dated then ceil(lead_goal::numeric / months)::int end as lm,
           case when appt_goal > 0 then appt_goal when appt_goal_month > 0 then appt_goal_month * months end as at,
           case when appt_goal_month > 0 then appt_goal_month when appt_goal > 0 and dated then ceil(appt_goal::numeric / months)::int end as am
      from f
  )
  select count(*)::int, sum(lt)::int, sum(lm)::int, sum(at)::int, sum(am)::int from e;
$$;
revoke execute on function public.appt_goal_totals(bigint) from public, anon;
grant execute on function public.appt_goal_totals(bigint) to authenticated;

-- On the appointment project itself: its goals put to the totals, whenever it is saved.
create or replace function public.tg_projects_appt_goals()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  t record;
begin
  select * into t from public.appt_goal_totals(new.id);
  if t.feeders = 0 then
    return new;
  end if;
  if t.lead_goal is not null or t.lead_goal_month is not null then
    new.lead_goal := t.lead_goal;
    new.lead_goal_month := t.lead_goal_month;
  end if;
  if t.appt_goal is not null or t.appt_goal_month is not null then
    new.appt_goal := t.appt_goal;
    new.appt_goal_month := t.appt_goal_month;
  end if;
  return new;
end $$;
revoke execute on function public.tg_projects_appt_goals() from public, anon, authenticated;

drop trigger if exists projects_appt_goals on public.projects;
-- No loop: an appointment project promotes to none, so its own save totals nothing further.
create trigger projects_appt_goals before update on public.projects
  for each row execute function public.tg_projects_appt_goals();

-- On a lead project: the appointment project it promotes to (and the one it did) totaled again.
create or replace function public.tg_projects_feed_goals()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.projects p set updated_at = p.updated_at
   where p.id in (case when tg_op <> 'INSERT' then old.appt_project_id end, case when tg_op <> 'DELETE' then new.appt_project_id end)
     and p.id <> coalesce(case when tg_op <> 'DELETE' then new.id end, old.id);
  return null;
end $$;
revoke execute on function public.tg_projects_feed_goals() from public, anon, authenticated;

drop trigger if exists projects_feed_goals_ins on public.projects;
create trigger projects_feed_goals_ins after insert on public.projects
  for each row when (new.appt_project_id is not null) execute function public.tg_projects_feed_goals();
drop trigger if exists projects_feed_goals_upd on public.projects;
create trigger projects_feed_goals_upd after update on public.projects
  for each row when (
    (old.appt_project_id is not null or new.appt_project_id is not null) and (
      old.appt_project_id is distinct from new.appt_project_id or old.deleted_at is distinct from new.deleted_at
      or old.lead_goal is distinct from new.lead_goal or old.lead_goal_month is distinct from new.lead_goal_month
      or old.appt_goal is distinct from new.appt_goal or old.appt_goal_month is distinct from new.appt_goal_month
      or old.start_date is distinct from new.start_date or old.end_date is distinct from new.end_date))
  execute function public.tg_projects_feed_goals();
drop trigger if exists projects_feed_goals_del on public.projects;
create trigger projects_feed_goals_del after delete on public.projects
  for each row when (old.appt_project_id is not null) execute function public.tg_projects_feed_goals();

-- The appointment projects there are now, totaled.
update public.projects p set updated_at = p.updated_at
 where exists (select 1 from public.projects f where f.appt_project_id = p.id and f.id <> p.id and f.deleted_at is null);

-- Which project promotes to which, for the project form (it says an appointment project's goals are totaled).
do $$
declare
  def text;
begin
  select pg_get_functiondef('public.get_lookups'::regproc) into def;
  if position('''appt_project_id'', p.appt_project_id' in def) > 0 then
    return;
  end if;
  if position('''type'', t.code)' in def) = 0 then
    raise warning 'appt goals: get_lookups() does not list projects as expected; the project form will not say the goals are totaled';
    return;
  end if;
  execute replace(def, '''type'', t.code)', '''type'', t.code, ''appt_project_id'', p.appt_project_id)');
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270315100000_clear_project_list.sql
-- ==============================================================================================================

-- Clear a lead project's list, keeping the project (Sean, Dec 2026: "the option to delete/extract a list from a current
-- project… I would have to recreate the project to reload a revised and/or new list… That way, all of the original
-- project info/goals/pay structure, etc would be in place and just need to import the new list"). An administrator's.
--
--   clear_list_counts(project)            what a clear would take: the names still to call, and those called and
--                                         closed out (a result that ends them)
--   clear_project_list(project, closed)   the names still to call taken off the project (and, with `closed`, those
--                                         closed out too), as a delete is: hidden, not erased. Never its leads
--                                         developed or appointments (in their own right, or sent on to the
--                                         appointment project); calls made and pay earned stay as they are.
--   list_clears                           each clear, for Settings › Deleted records: restored as one
--                                         (restore_list_clear()), every name it took back on the project.
--
-- Safe to run more than once.

create table if not exists public.list_clears (
  id          bigint generated always as identity primary key,
  project_id  bigint not null references public.projects(id) on delete cascade,
  cleared_by  bigint,
  cleared_at  timestamptz not null default now(),
  names       integer not null default 0,
  with_closed boolean not null default false
);
create index if not exists list_clears_project on public.list_clears (project_id);
-- Read and written only through the functions below.
alter table public.list_clears enable row level security;
revoke all on public.list_clears from anon, authenticated;

/** What clearing a project's list would take: { still_to_call, closed_out }. Administrators. */
create or replace function public.clear_list_counts(p_project_id bigint)
returns table (still_to_call integer, closed_out integer)
language sql stable security definer set search_path = public set statement_timeout = '120s' as $$
  select (count(*) filter (where r.viable))::int, (count(*) filter (where not r.viable))::int
    from public.leads l join public.call_results r on r.id = l.result_id
   where public.is_admin() and l.project_id = p_project_id and l.deleted_at is null and l.stage = 'dbdev';
$$;
revoke execute on function public.clear_list_counts(bigint) from public, anon;
grant execute on function public.clear_list_counts(bigint) to authenticated;

/** Clear a project's list: { id, names }. Administrators; two minutes, for a big list. */
create or replace function public.clear_project_list(p_project_id bigint, p_with_closed boolean default false)
returns jsonb
language plpgsql security definer set search_path = public set statement_timeout = '120s' as $$
declare
  v_me    bigint := public.app_user_id();
  v_id    bigint;
  v_via   text;
  v_n     integer;
begin
  if not (public.is_admin() and public.mfa_satisfied()) then
    raise exception 'Only an administrator can clear a project''s list' using errcode = '42501';
  end if;
  perform 1 from public.projects where id = p_project_id and deleted_at is null for update;
  if not found then
    raise exception 'That project no longer exists' using errcode = 'P0002';
  end if;

  insert into public.list_clears (project_id, cleared_by, with_closed) values (p_project_id, v_me, coalesce(p_with_closed, false))
  returning id into v_id;
  v_via := 'list_clears:' || v_id;

  update public.appointments a set deleted_at = now(), deleted_by = v_me, deleted_via = v_via
   where a.deleted_at is null
     and a.lead_id in (select l.id from public.leads l join public.call_results r on r.id = l.result_id
                        where l.project_id = p_project_id and l.deleted_at is null and l.stage = 'dbdev'
                          and (r.viable or p_with_closed));
  update public.leads l set deleted_at = now(), deleted_by = v_me, deleted_via = v_via
    from public.call_results r
   where r.id = l.result_id and l.project_id = p_project_id and l.deleted_at is null and l.stage = 'dbdev'
     and (r.viable or p_with_closed);
  get diagnostics v_n = row_count;

  if v_n = 0 then
    delete from public.list_clears where id = v_id;
    return jsonb_build_object('id', null, 'names', 0);
  end if;
  update public.list_clears set names = v_n where id = v_id;
  return jsonb_build_object('id', v_id, 'names', v_n);
end $$;
revoke execute on function public.clear_project_list(bigint, boolean) from public, anon;
grant execute on function public.clear_project_list(bigint, boolean) to authenticated;

/** Bring a cleared list back: every name it took (and their appointments). False when nothing was left to restore. */
create or replace function public.restore_list_clear(p_id bigint)
returns boolean
language plpgsql security definer set search_path = public set statement_timeout = '120s' as $$
declare
  v_via  text := 'list_clears:' || p_id;
  v_held text;
  v_n    integer;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can restore a deleted record' using errcode = '42501';
  end if;
  select p.name into v_held from public.list_clears c join public.projects p on p.id = c.project_id
   where c.id = p_id and p.deleted_at is not null;
  if v_held is not null then
    raise exception 'Its project, %, is deleted. Restore the project first.', v_held using errcode = '23503';
  end if;
  update public.leads set deleted_at = null, deleted_by = null, deleted_via = null where deleted_via = v_via;
  get diagnostics v_n = row_count;
  update public.appointments set deleted_at = null, deleted_by = null, deleted_via = null where deleted_via = v_via;
  return v_n > 0;
end $$;
revoke execute on function public.restore_list_clear(bigint) from public, anon;
grant execute on function public.restore_list_clear(bigint) to authenticated;

-- Settings › Deleted records lists each clear not yet restored, as one, its names counted with it.
do $$
declare
  def text;
  anchor text := E'     where u.deleted_at is not null and u.deleted_via is null\n  )';
begin
  select pg_get_functiondef('public.deleted_records'::regproc) into def;
  if position('list_clears' in def) > 0 then
    return;
  end if;
  if position(anchor in def) = 0 then
    raise warning 'clear list: deleted_records() is not as expected; a cleared list will not show under Deleted records';
    return;
  end if;
  execute replace(def, anchor, E'     where u.deleted_at is not null and u.deleted_via is null\n'
    || E'    union all\n'
    || E'    select ''list_clears'', c.id, ''List cleared: '' || p.name,\n'
    || E'           case when c.with_closed then ''Names still to call and those closed out'' else ''Names still to call'' end,\n'
    || E'           c.cleared_at, c.cleared_by\n'
    || E'      from public.list_clears c join public.projects p on p.id = c.project_id\n'
    || E'     where exists (select 1 from public.leads l where l.deleted_via = ''list_clears:'' || c.id)\n'
    || E'  )');
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270316100000_profit_pay.sql
-- ==============================================================================================================

-- What delivering each project cost in pay, for Contracts & Profit (Sean, Dec 2026: "what's been paid out to deliver the
-- work to managers, profitability total and by project… Hourly time too… the managers that are on hourly and not
-- producing will end up killing us and we'll need to see that").
--
--   profit_pay(from, to)   each person's pay over the days, as Pay & Hours works it out (pay_report(), a pay period at a
--                          time, so a hybrid's hourly against commission is weighed per period as they are paid), split
--                          by project:
--     production   the pay earned on that project (pay_events: leads, appointments, confirmations, Special Pay, dec
--                  sheets…), net of any charged back
--     other        the rest of their pay (a hybrid's hourly above their commission, bonuses), shared across the projects
--                  by the calls they made on each; with no calls in the period, on no project (project_id null)
--     minutes      their paid minutes, shared the same way
--     calls        the calls they made on it
--   Administrators only. Two minutes, for a long range.
--
-- Safe to run more than once.

create or replace function public.profit_pay(p_from date, p_to date)
returns table (project_id bigint, user_id bigint, production numeric, other numeric, minutes numeric, calls bigint)
language plpgsql stable security definer set search_path = public set statement_timeout = '120s' as $$
#variable_conflict use_column
declare
  v_tz text := public.business_tz();
  per  record;
  a    date;
  b    date;
begin
  if not public.is_admin() then
    raise exception 'Reports are for administrators' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Choose a start date on or before the end date' using errcode = '22023';
  end if;
  if p_to - p_from > 3660 then
    raise exception 'Choose a range of ten years or less' using errcode = '22023';
  end if;

  for per in select * from public.pay_periods_in(p_from, p_to) loop
    a := greatest(per.s, p_from);
    b := least(per.e, p_to);
    return query
    with pr as (
      select r.user_id as uid, coalesce(r.pay, 0) as pay, coalesce(r.paid_minutes, 0) as mins
        from public.pay_report(a, b) r
    ), ev as (
      select pe.user_id as uid, pe.project_id as pid, sum(pe.amount) as amt
        from public.pay_events pe
       where pe.created_at >= (a::timestamp at time zone v_tz) and pe.created_at < ((b + 1)::timestamp at time zone v_tz)
         and pe.user_id is not null and pe.project_id is not null
       group by 1, 2
    ), cl as (
      select cr.user_id as uid, cr.project_id as pid, count(*) as n
        from public.call_records cr
       where cr.call_date >= (a::timestamp at time zone v_tz) and cr.call_date < ((b + 1)::timestamp at time zone v_tz)
         and cr.user_id is not null and cr.project_id is not null
       group by 1, 2
    ), ct as (
      select cl.uid, sum(cl.n) as tot from cl group by 1
    ), rest as (
      select pr.uid, pr.pay - coalesce((select sum(ev.amt) from ev where ev.uid = pr.uid), 0) as other, pr.mins
        from pr
    ), keys as (
      select ev.uid, ev.pid from ev union select cl.uid, cl.pid from cl
    )
    select k.pid, k.uid,
           round(coalesce(ev.amt, 0), 2),
           coalesce(round(coalesce(r.other, 0) * coalesce(cl.n, 0) / nullif(ct.tot, 0), 2), 0),
           coalesce(round(coalesce(r.mins, 0) * coalesce(cl.n, 0) / nullif(ct.tot, 0), 1), 0),
           coalesce(cl.n, 0)::bigint
      from keys k
      left join ev on ev.uid = k.uid and ev.pid = k.pid
      left join cl on cl.uid = k.uid and cl.pid = k.pid
      left join ct on ct.uid = k.uid
      left join rest r on r.uid = k.uid
    union all
    -- Pay with no calls in the period to share it by: on no project.
    select null::bigint, r.uid, 0::numeric, round(r.other, 2), round(r.mins::numeric, 1), 0::bigint
      from rest r
     where not exists (select 1 from ct where ct.uid = r.uid)
       and (r.other <> 0 or r.mins > 0);
  end loop;
end $$;
revoke execute on function public.profit_pay(date, date) from public, anon;
grant execute on function public.profit_pay(date, date) to authenticated;

/**
 * What was delivered over the days, by project and by who: the leads (not invalid) and appointments (not invalid),
 * counted as billing counts them (report_events()). Administrators only.
 */
create or replace function public.profit_delivered(p_from date, p_to date)
returns table (project_id bigint, user_id bigint, leads bigint, appts bigint)
language sql stable security definer set search_path = public set statement_timeout = '120s' as $$
  select e.project_id, e.user_id,
         count(*) filter (where e.kind = 'lead' and not coalesce(e.invalid, false)),
         count(*) filter (where e.kind = 'appointment' and not coalesce(e.invalid, false))
    from public.report_events(p_from, p_to) e
   where public.is_admin() and e.project_id is not null
   group by 1, 2;
$$;
revoke execute on function public.profit_delivered(date, date) from public, anon;
grant execute on function public.profit_delivered(date, date) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270317100000_dec_sheet_to_its_manager.sql
-- ==============================================================================================================

-- Dec Sheet Pay to the manager whose work it is (Sean, Dec 2026: "it put the $5 confirmation pay for David and gave me
-- the $10 dec sheet pay since I'm the one that uploaded the files… I think the process should be the appointment
-- manager's name is always there from their work and not changed based on who might make a change to the record").
-- An administrator marking a lead's dec sheet (attaching the policy files for them) pays it to the manager who set its
-- appointment, else who developed the lead; a manager or agent marking it, as before, is paid it themselves.
--
-- Safe to run more than once.

create or replace function public.set_dec_sheet(p_lead_id bigint, p_on boolean)
returns jsonb
language plpgsql security definer set search_path = public as $function$
declare
  v_me   bigint := public.app_user_id();
  v_role text   := public.app_role();
  l      public.leads;
  v_doc  bigint;
  v_amt  numeric(10,2);
  v_paid bigint;
  v_pay  jsonb := '[]'::jsonb;
begin
  if v_me is null or v_role not in ('admin', 'manager', 'agent') then
    raise exception 'Only staff mark a dec sheet' using errcode = '42501';
  end if;
  select * into l from public.leads where id = p_lead_id and deleted_at is null for update;
  if not found then
    raise exception 'That lead no longer exists' using errcode = 'P0002';
  end if;

  if p_on then
    if l.dec_sheet_at is not null then
      raise exception 'The dec sheet on this lead is already marked' using errcode = '22023';
    end if;
    select d.id into v_doc from public.documents d where d.lead_id = l.id and d.deleted_at is null order by d.created_at desc, d.id desc limit 1;
    if v_doc is null then
      raise exception 'Attach the policy information to the lead first (Files)' using errcode = '22023';
    end if;
    -- Whose work it is: an administrator's marking pays the manager who set the appointment, else who developed it.
    v_paid := v_me;
    if v_role = 'admin' then
      select coalesce(
               (select a.user_id from public.appointments a join public.users u on u.id = a.user_id and u.role in ('manager', 'agent')
                 where a.lead_id = l.id and a.deleted_at is null
                 order by (a.invalid_at is null) desc, a.appt_create_date desc nulls last, a.id desc limit 1),
               (select u.id from public.users u where u.id = l.dbdv_user_id and u.role in ('manager', 'agent')),
               v_me)
        into v_paid;
    end if;
    update public.leads set dec_sheet_at = now(), dec_sheet_by = v_me, dec_sheet_document_id = v_doc where id = l.id;
    -- Once a lead: a dec sheet paid and not taken back.
    if not exists (select 1 from public.pay_events pe where pe.lead_id = l.id and pe.kind = 'dec_sheet' and not pe.is_chargeback
                    and not exists (select 1 from public.pay_events x where x.reverses_id = pe.id)) then
      select coalesce(dec_sheet_rate, 0) into v_amt from public.projects where id = l.project_id;
      insert into public.pay_events (user_id, project_id, lead_id, kind, amount, note, created_by)
      values (v_paid, l.project_id, l.id, 'dec_sheet', coalesce(v_amt, 0), 'Dec sheet received', v_me);
      v_pay := jsonb_build_array(jsonb_build_object('user_id', v_paid, 'kind', 'dec_sheet', 'amount', coalesce(v_amt, 0)));
    end if;
    perform public.bonus_notify(v_paid);
  else
    if l.dec_sheet_at is null then
      return jsonb_build_object('on', false, 'pay', v_pay);
    end if;
    if l.dec_sheet_by is distinct from v_me and v_role <> 'admin' then
      raise exception 'Only whoever marked the dec sheet, or an administrator, can take it off' using errcode = '42501';
    end if;
    update public.leads set dec_sheet_at = null, dec_sheet_by = null, dec_sheet_document_id = null where id = l.id;
    v_pay := public.charge_back(l.id, null, array['dec_sheet'], null, 'Dec sheet unmarked');
  end if;
  return jsonb_build_object('on', p_on, 'pay', v_pay);
end $function$;

revoke execute on function public.set_dec_sheet(bigint, boolean) from public, anon;
grant execute on function public.set_dec_sheet(bigint, boolean) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270318100000_profit_figures.sql
-- ==============================================================================================================

-- Contracts & Profit, counted from Lighthouse (Sean, Dec 2026: "it has appts going back a couple of years imported. Is
-- there a way we make the baseline from when we import to the new system"). The pay it is set against is only what was
-- paid here, so work done in the old system counted as delivered with no cost.
--
--   profit_figures(from, to, old)   { pay: [...], delivered: [...] }: profit_pay()'s rows added up by project and person,
--                                   and the leads and appointments delivered; without `old`, those that came in with an
--                                   import, already developed or already set, left out:
--     an appointment   made by no call here, and entered as its name was imported (within 15 minutes of it)
--     a lead           its name imported, and never called here on database development since
--   One value rather than rows: the API gives at most 1,000 rows, and a long range of them has more.
--   Administrators only. Safe to run more than once.

create or replace function public.profit_figures(p_from date, p_to date, p_old boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = public set statement_timeout = '120s' as $$
begin
  if not public.is_admin() then
    raise exception 'Reports are for administrators' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'pay', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (
      select p.project_id, p.user_id, sum(p.production) as production, sum(p.other) as other, sum(p.minutes) as minutes, sum(p.calls) as calls
        from public.profit_pay(p_from, p_to) p group by 1, 2) t),
    'delivered', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (
      select e.project_id, e.user_id,
             count(*) filter (where e.kind = 'lead') as leads,
             count(*) filter (where e.kind = 'appointment') as appts
        from public.report_events(p_from, p_to) e
        join public.leads l on l.id = e.lead_id
        left join public.appointments a on a.id = e.appointment_id
       where e.project_id is not null and not coalesce(e.invalid, false)
         and (p_old or l.import_date is null
              or (e.kind = 'appointment' and (a.call_record_id is not null or a.created_at > l.import_date + interval '15 minutes'))
              or (e.kind = 'lead' and exists (select 1 from public.call_records cr
                                               where cr.lead_id = l.id and cr.stage = 'dbdev' and cr.call_date >= l.import_date)))
       group by 1, 2) t));
end $$;
revoke execute on function public.profit_figures(date, date, boolean) from public, anon;
grant execute on function public.profit_figures(date, date, boolean) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270319100000_pay_breakdown.sql
-- ==============================================================================================================

-- What a person's commission is made of (Sean, Dec 2026: "add a column so the confirmation pay is sub-totaled along with
-- Appointment pay so we can see the different totals that will add up to their Total Commission… The manager should be
-- able to see these same totals on their own pay summary").
--
--   pay_breakdown(from, to, user)   each person's lead, appointment and confirmation pay earned in the days, and what
--                                   was charged back of the three (a minus amount, and how many): together, the
--                                   commission Pay & Hours shows. The days as pay_report() counts them.
--   As the signed-in person sees pay_events: an administrator everyone's, anyone else their own.
--   Safe to run more than once.

create or replace function public.pay_breakdown(p_from date, p_to date, p_user bigint default null)
returns table (user_id bigint, lead_pay numeric, appointment_pay numeric, confirmation_pay numeric, chargeback_pay numeric, chargebacks bigint)
language sql stable set search_path = public as $$
  select pe.user_id,
         coalesce(sum(pe.amount) filter (where pe.kind = 'lead' and not pe.is_chargeback), 0),
         coalesce(sum(pe.amount) filter (where pe.kind = 'appointment' and not pe.is_chargeback), 0),
         coalesce(sum(pe.amount) filter (where pe.kind = 'confirmation' and not pe.is_chargeback), 0),
         coalesce(sum(pe.amount) filter (where pe.is_chargeback), 0),
         count(*) filter (where pe.is_chargeback)
    from public.pay_events pe
   where pe.kind in ('lead', 'appointment', 'confirmation') and pe.user_id is not null
     and pe.created_at >= (p_from::timestamp at time zone public.business_tz())
     and pe.created_at <  ((p_to + 1)::timestamp at time zone public.business_tz())
     and (p_user is null or pe.user_id = p_user)
   group by 1;
$$;
revoke execute on function public.pay_breakdown(date, date, bigint) from public, anon;
grant execute on function public.pay_breakdown(date, date, bigint) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270320100000_profit_money.sql
-- ==============================================================================================================

-- Contracts & Profit, every client's funding (Sean, Dec 2026, asked whether he and Mike should see each other's: "Let's
-- have the option for sales rep and all on the funding report"). A Sales Rep's own clients' alone is still what the
-- project's page, Payments Due and the reminders give (sees_project_funding(), Nov 2026); this report reads all of it.
--
--   profit_money()   { funding: [...], payments: [...] }: every project's plan and payments, for the report's figures.
--                    Administrators only. One value, not rows, which the API stops at 1,000.
--
-- Safe to run more than once.

create or replace function public.profit_money()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() and public.mfa_satisfied()) then
    raise exception 'Reports are for administrators' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'funding', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (
      select f.project_id, f.plan, f.leads, f.appts, f.appts_included, f.setup_fee, f.list_fee, f.payments, f.first_leads
        from public.project_funding f join public.projects p on p.id = f.project_id and p.deleted_at is null) t),
    'payments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (
      select pp.id, pp.project_id, pp.kind, pp.amount, pp.fees, pp.due_date, pp.paid_at, pp.removed_at
        from public.project_payments pp join public.projects p on p.id = pp.project_id and p.deleted_at is null) t));
end $$;
revoke execute on function public.profit_money() from public, anon;
grant execute on function public.profit_money() to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270321100000_dec_sheet_to_whoever_is_assigned.sql
-- ==============================================================================================================

-- Dec Sheet Pay to whoever the appointment or lead is assigned to (Sean, Dec 2026: "the dec sheet pay goes to whoever is
-- assigned to that appt or lead at the time the dec sheets were uploaded by someone other than themselves…like an
-- admin"), whoever marks it. In order:
--   the appointment's manager   who follows it up now (handed over), else who set it: the lead's Appt mgr
--   who holds the lead          its assigned manager
--   who developed it, else the last manager or agent who worked it: an imported name may be assigned to no one
--   none of them: a manager or agent marking it is paid themselves; for an administrator's marking nobody is (assign
--   the lead, untick it and tick it again)
-- Says who was paid ({ user_id, name }), for the message.
--
-- Safe to run more than once. After 20270317, which it replaces.

create or replace function public.set_dec_sheet(p_lead_id bigint, p_on boolean)
returns jsonb
language plpgsql security definer set search_path = public as $function$
declare
  v_me   bigint := public.app_user_id();
  v_role text   := public.app_role();
  l      public.leads;
  v_doc  bigint;
  v_amt  numeric(10,2);
  v_paid bigint;
  v_pay  jsonb := '[]'::jsonb;
begin
  if v_me is null or v_role not in ('admin', 'manager', 'agent') then
    raise exception 'Only staff mark a dec sheet' using errcode = '42501';
  end if;
  select * into l from public.leads where id = p_lead_id and deleted_at is null for update;
  if not found then
    raise exception 'That lead no longer exists' using errcode = 'P0002';
  end if;

  if p_on then
    if l.dec_sheet_at is not null then
      raise exception 'The dec sheet on this lead is already marked' using errcode = '22023';
    end if;
    select d.id into v_doc from public.documents d where d.lead_id = l.id and d.deleted_at is null order by d.created_at desc, d.id desc limit 1;
    if v_doc is null then
      raise exception 'Attach the policy information to the lead first (Files)' using errcode = '22023';
    end if;
    select coalesce(
             (select u.id from public.appointments a join public.users u on u.id = coalesce(a.follow_up_user_id, a.user_id)
               where a.lead_id = l.id and a.deleted_at is null and a.invalid_at is null
                 and u.role in ('admin', 'manager', 'agent') and u.deleted_at is null
               order by a.appt_create_date desc nulls last, a.id desc limit 1),
             (select u.id from public.users u where u.id = l.assigned_user_id and u.role in ('admin', 'manager', 'agent') and u.deleted_at is null),
             (select u.id from public.users u where u.id = l.dbdv_user_id and u.role in ('admin', 'manager', 'agent') and u.deleted_at is null),
             (select u.id from public.call_records cr join public.users u on u.id = cr.user_id
               where cr.lead_id = l.id and u.role in ('manager', 'agent') and u.deleted_at is null
               order by cr.call_date desc, cr.id desc limit 1),
             case when v_role <> 'admin' then v_me end)
      into v_paid;
    update public.leads set dec_sheet_at = now(), dec_sheet_by = v_me, dec_sheet_document_id = v_doc where id = l.id;
    -- Once a lead: a dec sheet paid and not taken back.
    if v_paid is not null
       and not exists (select 1 from public.pay_events pe where pe.lead_id = l.id and pe.kind = 'dec_sheet' and not pe.is_chargeback
                        and not exists (select 1 from public.pay_events x where x.reverses_id = pe.id)) then
      select coalesce(dec_sheet_rate, 0) into v_amt from public.projects where id = l.project_id;
      insert into public.pay_events (user_id, project_id, lead_id, kind, amount, note, created_by)
      values (v_paid, l.project_id, l.id, 'dec_sheet', coalesce(v_amt, 0), 'Dec sheet received', v_me);
      v_pay := jsonb_build_array(jsonb_build_object('user_id', v_paid, 'kind', 'dec_sheet', 'amount', coalesce(v_amt, 0),
        'name', (select nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), '') from public.users u where u.id = v_paid)));
    end if;
    if v_paid is not null then
      perform public.bonus_notify(v_paid);
    end if;
  else
    if l.dec_sheet_at is null then
      return jsonb_build_object('on', false, 'pay', v_pay);
    end if;
    if l.dec_sheet_by is distinct from v_me and v_role <> 'admin' then
      raise exception 'Only whoever marked the dec sheet, or an administrator, can take it off' using errcode = '42501';
    end if;
    update public.leads set dec_sheet_at = null, dec_sheet_by = null, dec_sheet_document_id = null where id = l.id;
    v_pay := public.charge_back(l.id, null, array['dec_sheet'], null, 'Dec sheet unmarked');
  end if;
  return jsonb_build_object('on', p_on, 'pay', v_pay, 'me', v_me, 'nobody', p_on and v_paid is null);
end $function$;

revoke execute on function public.set_dec_sheet(bigint, boolean) from public, anon;
grant execute on function public.set_dec_sheet(bigint, boolean) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270322100000_longer_client_notes.sql
-- ==============================================================================================================

-- Longer client notes (Sean, Dec 2026: the old system's NotesClient comes in as the client notes, and can be years of
-- them). A result that sends the client the lead sheet is saved with the notes on file, refused over 2,000 characters:
-- 10,000 now, as the app's own limit (CLIENT_NOTE_MAX).
--
-- Changed where it says so, in the function as it is now. Safe to run more than once.

do $$
declare
  def text;
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = 'record_call_result' and p.pronamespace = 'public'::regnamespace loop
    if position('coalesce(p_client_note, '''')) > 10000' in def) > 0 then
      continue;
    end if;
    if position('coalesce(p_client_note, '''')) > 2000' in def) = 0 then
      raise warning 'client notes: record_call_result is not as expected; its limit is left as it is';
      continue;
    end if;
    execute replace(replace(def, 'coalesce(p_client_note, '''')) > 2000', 'coalesce(p_client_note, '''')) > 10000'),
      'Keep the note for the client under 2,000 characters', 'Keep the note for the client under 10,000 characters');
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270323100000_active_client_names.sql
-- ==============================================================================================================

-- The admin dashboard's Active Clients tile, a bar a client (Sean, Dec 2026: "Active clients 9540… What clients are they?
-- And why are they over here?… if I hover over one, it says the name of the client"). It drew a bar for every project,
-- in the order they were made, with nothing to say whose.
--
--   active_client_names(rep)   { active, clients: [{ id, name, names }] }: the active clients (a Sales Rep's; the campaign
--                              type chosen, as the dashboard's other figures are), each with the names on its projects,
--                              the most first. Administrators only.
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
    with c as (
      select co.id, co.name,
             (select count(*) from public.leads l join public.projects p on p.id = l.project_id
               where p.company_id = co.id and p.deleted_at is null and l.deleted_at is null) as names
        from public.companies co
       where co.status = 'active' and co.deleted_at is null
         and (p_rep is null or co.sales_rep_id = p_rep) and (v_cos is null or co.id = any(v_cos))
    )
    select jsonb_build_object('active', count(*),
      'clients', coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'names', c.names) order by c.names desc, c.name), '[]'::jsonb))
      from c);
end $$;
revoke execute on function public.active_client_names(bigint) from public, anon;
grant execute on function public.active_client_names(bigint) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270324100000_appointment_results_own_manager.sql
-- ==============================================================================================================

-- An appointment's results are its own manager's (Sean, Dec 2026: "David thought he was going to be able to be sneaky
-- and confirm Jen's appts and thought he'd get the pay for it!"). The lead page offers Confirmed, Rescheduled and
-- Invalid only to the manager who follows the appointment up (who set it, or was handed it) and administrators; the
-- database let anyone on the project record them, with the confirmation pay theirs. Now it says no to anyone else too.
--
-- Changed where it says so, in record_call_result() as it is now. Safe to run more than once.

do $$
declare
  def text;
  anchor text := E'  if v_role <> ''admin''\n     and l.assigned_user_id is distinct from v_me';
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = 'record_call_result' and p.pronamespace = 'public'::regnamespace loop
    if position('An appointment''s results are its own manager''s' in def) > 0 then
      continue;
    end if;
    if position(anchor in def) = 0 then
      raise warning 'appointment results: record_call_result is not as expected; left as it is';
      continue;
    end if;
    execute replace(def, anchor, E'  -- An appointment''s results are its own manager''s: who follows it up, or an administrator (Dec 2026).\n'
      || E'  if r.applies_to = ''appointment'' and v_role <> ''admin''\n'
      || E'     and coalesce(v_appt.follow_up_user_id, v_appt.user_id) is distinct from v_me then\n'
      || E'    raise exception ''Only the manager who set this appointment, or was handed it, can confirm, move or mark it invalid'' using errcode = ''42501'';\n'
      || E'  end if;\n\n' || anchor);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270325100000_xdate_lead_is_lead.sql
-- ==============================================================================================================

-- The old system's DB Dev results (Sean, Dec 2026: "X-Date-Lead = Lead, X-Date Hot Lead = Lead-Hot Lead"):
-- X-Date-Lead imports as a plain Lead, not a Lead-Hot Lead (20270227100000_old_result_names.sql had it so).
-- X-Date Hot Lead stays a Lead-Hot Lead. The old names are taken off any other DB Dev result first.
-- Safe to run more than once.

do $$
declare
  v_lead text[] := array['x-date-lead', 'x-date lead', 'xdate lead', 'xdate-lead'];
  v_target bigint;
begin
  select id into v_target from public.call_results
   where project_type = 'DBDV' and name = 'Lead'
   limit 1;
  if v_target is null then
    raise warning 'No DB Dev result named Lead: X-Date-Lead left as it is';
    return;
  end if;
  update public.call_results set aliases = array(select a from unnest(aliases) a where a <> all (v_lead))
   where project_type = 'DBDV' and id <> v_target and aliases && v_lead;
  update public.call_results set aliases = array(select distinct a from unnest(coalesce(aliases, '{}') || v_lead) a order by a)
   where id = v_target;
end $$;

-- ==============================================================================================================
-- 20270326100000_import_report.sql
-- ==============================================================================================================

-- The import review (Sean, Dec 2026: "an import review/report that might help during this migration period… the #
-- of carriers that weren't recognized… if it could kick it out as an export… Same with the names left off, missed,
-- etc… kind of a quick import audit"): what each import left out and why, kept with its batch to open later.
--
--   report   { carriers: [{text, n}], results: [{text, n}], people: [{text, n}], notSaved: [{text, n}],
--              leftOff: [{company, phone, city, state, why, where}], noDate: [{company, phone, said}], blank: n }
--
-- Read and written as the batch is (managers and administrators). Safe to run more than once.

alter table public.import_batches add column if not exists report jsonb;

-- ==============================================================================================================
-- 20270327100000_call_list_per_name.sql
-- ==============================================================================================================

-- The call list, fast however long the list (Dec 2026: Sean, David and Mike got "Something went wrong" on every
-- page for minutes at a time; call_list was the slowest call the app makes, about a second each, up to the
-- statement time limit). With the names' renewal dates, X-dates and carriers read in one pass
-- (20261115100000), the database took the list for a single name and read that pass again for every name on it:
-- 4,000 names, 8 million rows compared, 2.4 seconds for the next two names on a lead sheet. Now each name looks up
-- its own by its id: X-dates and carriers only while a filter asks for them, the renewal date only for the names
-- on the page. Same names, order, counts, filters and columns as before.
--
-- As the local database has it (20261222100000), with only these changes. Safe to run more than once.

CREATE OR REPLACE FUNCTION public.call_list(p_project_id bigint, p_rep bigint DEFAULT NULL::bigint, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_search text DEFAULT NULL::text, p_filtered boolean DEFAULT true)
 RETURNS TABLE(id bigint, company_name text, contact_name text, phone text, city text, state text, result text, call_weight integer, sort_last boolean, date_last_worked timestamp with time zone, renewal_date date, total bigint, renewal_match jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions'
AS $function$
#variable_conflict use_column
declare
  v_rep     bigint := coalesce(p_rep, public.app_user_id());
  v_words   text[] := public.search_words(p_search);
  v_pats    text[] := public.search_patterns(v_words);
  v_first   text   := public.search_lead_pattern(v_words);
  v_c       jsonb;
  v_renew   boolean;
  v_carrier boolean;
  v_line    text;
begin
  if v_rep is distinct from public.app_user_id() and not public.is_manager() then
    raise exception 'You can only open your own call list' using errcode = '42501';
  end if;
  if coalesce(p_filtered, true) then
    -- Today's only: each morning the list starts again in full.
    select f.criteria into v_c from public.call_list_filters f
     where f.user_id = public.app_user_id() and f.project_id = p_project_id
       and (f.updated_at at time zone public.business_tz())::date = (now() at time zone public.business_tz())::date;
  end if;
  v_renew   := coalesce(v_c ? 'renewal', false);
  v_carrier := coalesce(v_c ? 'carrier', false);
  v_line    := nullif(v_c -> 'renewal' ->> 'line', '');
  -- Each name's own X-dates and carriers, looked up by its id, only while a filter asks for them; its
  -- renewal date and the matching X-date only for the names on the page.
  return query
    with mine as (
      select l as lr, r.name as r_name, r.sort_last as r_sort_last
        from public.leads l
        join public.call_results r on r.id = l.result_id
       where l.project_id = p_project_id
         and l.assigned_user_id = v_rep
         and r.viable and r.callable and (l.call_back_on is null or l.call_back_on <= public.business_today())
         and (v_first is null or (l.search_text like v_first and l.search_text like all (v_pats)))
    ), q as (
      select (m.lr).id as q_id, (m.lr).company_name as q_company, (m.lr).contact_name as q_contact, (m.lr).phone as q_phone,
             (m.lr).city as q_city, (m.lr).state as q_state, m.r_name as q_result, (m.lr).call_weight as q_weight,
             m.r_sort_last as q_sort_last, (m.lr).date_last_worked as q_worked,
             count(*) over () as q_total
        from mine m
        left join lateral (
          select array_agg(v.d) as xdates
            from public.insurance_details i,
                 lateral (values ('ultimate', i.ultimate_xdate), ('pkg', i.pkg_xdate), ('wc', i.wc_xdate), ('auto', i.auto_xdate),
                                 ('health', i.health_xdate), ('personal', i.personal_lines_xdate), ('dental', i.dental_xdate),
                                 ('vision', i.vision_xdate), ('prof', i.prof_liab_xdate), ('do', i.do_xdate), ('eo', i.eo_xdate)) as v(line, d)
           where v_renew and i.lead_id = (m.lr).id
             and v.d is not null and (v_line is null or v.line = v_line)
        ) xd on true
        left join lateral (
          select array_agg(distinct s.k) as keys
            from (select public.carrier_key(a.name) as k
                    from public.agencies a
                   where v_carrier and a.id = (m.lr).agency_id
                  union all
                  select public.carrier_key(x)
                    from public.insurance_details i,
                         unnest(array[i.agency_name, i.pkg_carrier, i.wc_carrier, i.auto_carrier, i.health_carrier, i.dental_provider,
                                      i.vision_provider, i.prof_liab_carrier, i.do_carrier, i.eo_carrier, i.homeowner_carrier,
                                      i.personal_auto_carrier, i.personal_lines_carrier]) as x
                   where v_carrier and i.lead_id = (m.lr).id) s
           where s.k is not null
        ) ck on true
       where (v_c is null or v_c = '{}'::jsonb
              or public.call_list_matches(m.lr, coalesce(xd.xdates, '{}'::date[]), coalesce(ck.keys, '{}'::text[]), v_c))
       order by m.r_sort_last, (m.lr).call_weight, (m.lr).date_last_worked nulls first, (m.lr).id
       limit greatest(least(coalesce(p_limit, 50), 500), 1)
      offset greatest(coalesce(p_offset, 0), 0)
    )
    select q.q_id, q.q_company, q.q_contact, q.q_phone, q.q_city, q.q_state, q.q_result, q.q_weight, q.q_sort_last, q.q_worked,
           (select min(coalesce(i.ultimate_xdate, least(i.pkg_xdate, i.wc_xdate, i.auto_xdate, i.health_xdate, i.dental_xdate,
                                                        i.vision_xdate, i.prof_liab_xdate, i.do_xdate, i.eo_xdate)))
              from public.insurance_details i where i.lead_id = q.q_id),
           q.q_total,
           -- With a renewal window (not excluded): the X-date that put the name in it.
           case when v_renew and not coalesce((v_c -> 'renewal' ->> 'exclude')::boolean, false)
                then public.lead_xdate_in(q.q_id, v_c -> 'renewal') end
      from q
     order by q.q_sort_last, q.q_weight, q.q_worked nulls first, q.q_id;
end $function$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270328100000_lead_stats_projects.sql
-- ==============================================================================================================

-- Project Goals in one read (Dec 2026: the page sat on "Taking a moment longer than usual — reconnecting…" and
-- didn't show). It counted each client's projects with lead_stats(), one read a client, all at once: twenty and
-- more reads over the names together, enough on a busy database to run past the time limit. lead_stats_projects()
-- counts every project asked for in one read, each as lead_stats() does (the names on it, and those it sent on to
-- another), its names found by the project and by where they came from, each with its own index.
--
-- Safe to run more than once.

create or replace function public.lead_stats_projects(p_project_ids bigint[])
returns table(project_id bigint, names bigint, names_left bigint, leads_active bigint, leads_resolved bigint, developed bigint,
              appointments bigint, invalid_appointments bigint)
language sql stable set search_path = public as $$
  with ps as (
    select p.id from public.projects p where p.id = any (p_project_ids)
  ), scoped as (
    -- A project's names: those on it, and those it sent on to another.
    select ps.id as pid, true as here, c.stage, c.viable, c.developed, c.effect, c.appt_invalid
      from ps join public.lead_classes c on c.project_id = ps.id
    union all
    select ps.id, false, c.stage, c.viable, c.developed, c.effect, c.appt_invalid
      from ps join public.lead_classes c on c.source_project_id = ps.id and c.project_id <> ps.id
  ), per as (
    select pid,
           count(*) as names,
           count(*) filter (where here and stage = 'dbdev' and viable) as names_left,
           count(*) filter (where stage = 'appt' and viable) as leads_active,
           count(*) filter (where stage = 'appt' and not viable) as leads_resolved,
           count(*) filter (where developed) as developed,
           count(*) filter (where effect in ('appointment', 'confirm')) as appointments,
           count(*) filter (where appt_invalid) as invalid_appointments
      from scoped group by pid
  )
  select ps.id, coalesce(per.names, 0), coalesce(per.names_left, 0), coalesce(per.leads_active, 0), coalesce(per.leads_resolved, 0),
         coalesce(per.developed, 0), coalesce(per.appointments, 0), coalesce(per.invalid_appointments, 0)
    from ps left join per on per.pid = ps.id;
$$;
revoke execute on function public.lead_stats_projects(bigint[]) from public, anon;
grant execute on function public.lead_stats_projects(bigint[]) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270328110000_dashboard_one_pass.sql
-- ==============================================================================================================

-- The dashboard's figures in one pass over the leads, not two (Dec 2026: the dashboard is opened by everyone, many
-- times a day, and on a busy database each pass over every lead counts): each project's count, its last 30 days and
-- the 30 before, and the eight weeks of the chart, read together. Same figures as before.
--
-- As 20270220100000 has it, with only that change. Safe to run more than once.

create or replace function public.dashboard_stats()
returns jsonb
language sql stable security invoker set search_path = public as $$
  with z as (
    select (now() at time zone public.business_tz())::date as today, now() as t
  ), leads_by as materialized (
    -- One pass over the leads: each project's count, by the eight weeks to now (0 the oldest; 7 ends now, from the
    -- same instants as before; null outside them) and whether in the last 30 days or the 30 before.
    select l.project_id,
           case when coalesce(l.lead_date, l.created_at) >= z.t - interval '56 days' and coalesce(l.lead_date, l.created_at) < z.t
                then 7 - (ceil(extract(epoch from (z.t - coalesce(l.lead_date, l.created_at))) / 604800)::int - 1) end as i,
           case when coalesce(l.lead_date, l.created_at) >= z.t - interval '30 days' then 1
                when coalesce(l.lead_date, l.created_at) >= z.t - interval '60 days' then 2 end as span,
           count(*) as n
      from public.leads l, z group by 1, 2, 3
  ), per_project as (
    select project_id, sum(n) as n, coalesce(sum(n) filter (where span = 1), 0) as d30, coalesce(sum(n) filter (where span = 2), 0) as d30_60
      from leads_by group by project_id
  ), lead_weeks as (
    select i, sum(n) as n from leads_by where i is not null group by i
  ), ac as (
    select count(*) as total,
           count(*) filter (where a.appt_date = z.today) as today,
           count(*) filter (where a.appt_date between z.today - 6 and z.today) as d7,
           count(*) filter (where a.appt_date between z.today - 13 and z.today - 7) as d7_14
      from public.appointments a, z where a.invalid_at is null
  ), appt_weeks as materialized (
    select 7 - (z.today - a.appt_date) / 7 as i, count(*) as n
      from public.appointments a, z
     where a.invalid_at is null and a.appt_date between z.today - 55 and z.today
     group by 1
  )
  select jsonb_build_object(
    'leads_total',    (select coalesce(sum(n), 0) from per_project),
    'leads_30d',      (select coalesce(sum(d30), 0) from per_project),
    'leads_30_60d',   (select coalesce(sum(d30_60), 0) from per_project),
    'appts_total',    (select total from ac),
    'appts_today',    (select today from ac),
    'appts_7d',       (select d7 from ac),
    'appts_7_14d',    (select d7_14 from ac),
    'active_clients', (select count(*) from public.companies where status = 'active'),
    'weeks',          (select jsonb_agg(jsonb_build_object(
                          'leads', coalesce((select n from lead_weeks lw where lw.i = w.i), 0),
                          'appts', coalesce((select n from appt_weeks aw where aw.i = w.i), 0)
                        ) order by w.i) from generate_series(0, 7) as w(i)),
    'project_leads',  (select coalesce(jsonb_agg(coalesce(c.n, 0) order by p.id), '[]'::jsonb)
                         from public.projects p left join per_project c on c.project_id = p.id),
    'reps',           public.rep_workload()
  );
$$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270329100000_project_goal_kinds.sql
-- ==============================================================================================================

-- Which goals each project has, for the project form (Sean, Dec 2026: "it won't let me change these… need to be able
-- to change the appointment goals"). An appointment project's goals are its lead projects' added up only for a kind
-- (leads, appointments) one of them has a goal for (20270314); the other kind stays the appointment project's own. The
-- form locked both: it now locks only the kinds its lead projects set, from these.
--
--   get_lookups() projects  + lead_goals, appt_goals: whether the project has that goal (total or a month)
--
-- Safe to run more than once.

do $$
declare
  def text;
begin
  select pg_get_functiondef('public.get_lookups'::regproc) into def;
  if position('''lead_goals''' in def) > 0 then
    return;
  end if;
  if position('''appt_project_id'', p.appt_project_id' in def) = 0 then
    raise warning 'goal kinds: get_lookups() does not list projects as expected (run 20270314 first); the project form locks both goals as before';
    return;
  end if;
  execute replace(def, '''appt_project_id'', p.appt_project_id',
    '''appt_project_id'', p.appt_project_id, '
    || '''lead_goals'', (coalesce(p.lead_goal, 0) > 0 or coalesce(p.lead_goal_month, 0) > 0), '
    || '''appt_goals'', (coalesce(p.appt_goal, 0) > 0 or coalesce(p.appt_goal_month, 0) > 0)');
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270330100000_admin_notices.sql
-- ==============================================================================================================

-- An administrator's notifications: all of them, or only their own clients' (Sean, Dec 2026: "Im logged in as Mike and
-- just noticed he had 37 notifications from all the imports, appointments that were set, confirmations, etc for all of
-- my clients… add a checkmark at the user level for Admins for all or sales rep notifications… default to sales rep
-- only… if/when we hire an actual Admin running everything, I can turn it on for all for that person").
--
--   users.admin_notices   'rep' (default): of what goes to all the administrators, only what is about a client
--                         they are the Sales Rep of or watch, a project they are the account executive on, or a
--                         lead or appointment of their own; 'all': everything, as before
--
-- notify_users() does it, for what it sends to all the administrators at once (appointments set, confirmations,
-- imports, leads waiting, feedback…). What is sent to someone in particular (a message, a lead sent to them, a
-- reminder) and announcements still always go. A notice tied to no client (an invitation accepted, a password
-- changed) goes to every administrator, as before. The client is found from where the notice links to (a lead, an
-- appointment, a project), or given (p_company) where the link doesn't say (an import, feedback, several
-- appointments set at once).
--
-- Safe to run more than once.

alter table public.users add column if not exists admin_notices text not null default 'rep';
do $$ begin
  alter table public.users add constraint users_admin_notices check (admin_notices in ('all', 'rep'));
exception when duplicate_object then null; end $$;
-- The users table grants its columns one by one.
grant select, insert, update (admin_notices) on public.users to authenticated;

-- Whether a notice is about one of p_user's clients, leads or appointments. True when nothing ties it to a client.
create or replace function public.notice_is_theirs(p_user bigint, p_company bigint, p_link text)
returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_company bigint := p_company;
  v_project bigint;
  v_lead    bigint;
  v_appt    bigint;
  v_batch   bigint;
  v_mine    boolean := false;
begin
  if p_link is not null then
    v_appt    := substring(p_link from '[?&]a=([0-9]+)')::bigint;
    v_lead    := substring(p_link from '^/leads/([0-9]+)')::bigint;
    v_batch   := substring(p_link from '^/imports/([0-9]+)')::bigint;
    v_project := coalesce(substring(p_link from '^/(?:projects|work)/([0-9]+)')::bigint,
                          substring(p_link from '[?&]project=([0-9]+)')::bigint);
  end if;

  if v_appt is not null then
    select coalesce(v_lead, a.lead_id), coalesce(v_project, a.project_id), a.user_id = p_user
      into v_lead, v_project, v_mine
      from public.appointments a where a.id = v_appt;
    if coalesce(v_mine, false) then return true; end if;
  end if;
  if v_lead is not null then
    select coalesce(v_project, l.project_id), l.assigned_user_id = p_user
      into v_project, v_mine
      from public.leads l where l.id = v_lead;
    if coalesce(v_mine, false) then return true; end if;
  end if;
  if v_batch is not null and v_project is null then
    select b.project_id into v_project from public.import_batches b where b.id = v_batch;
  end if;
  if v_project is not null then
    if exists (select 1 from public.project_assignments pa where pa.project_id = v_project and pa.ae_user_id = p_user) then
      return true;
    end if;
    if v_company is null then
      select p.company_id into v_company from public.projects p where p.id = v_project;
    end if;
  end if;

  if v_company is null then return true; end if;
  return exists (select 1 from public.companies c where c.id = v_company and c.sales_rep_id = p_user)
      or exists (select 1 from public.client_watchers w where w.company_id = v_company and w.user_id = p_user);
end $$;

revoke all on function public.notice_is_theirs(bigint, bigint, text) from public, anon, authenticated;

-- notify_users(): + p_company, and an administrator set to their own clients' gets only theirs of what goes to all.
drop function if exists public.notify_users(bigint[], text, text, text, text, text, uuid, bigint);
create or replace function public.notify_users(
  p_recipients bigint[], p_kind text, p_title text, p_body text, p_link text,
  p_rule text default null, p_batch uuid default null, p_sender bigint default null, p_company bigint default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_rule_id bigint;
  v_enabled boolean;
  v_actor   bigint := public.app_user_id();
  v_count   int;
  v_admins  bigint[];
  v_to_all  boolean := false;
begin
  if p_rule is not null then
    select id, enabled into v_rule_id, v_enabled
      from public.alert_rules where trigger = p_rule order by id limit 1;
    if v_rule_id is not null and not v_enabled then
      return 0;
    end if;
  end if;

  -- Sent to all the administrators (not to one of them in particular): each set to their own clients' sees only theirs.
  if p_kind not in ('message', 'reminder', 'bulletin') then
    v_admins := array(select id from public.users where role = 'admin' and status = 'active' and deleted_at is null);
    v_to_all := cardinality(v_admins) > 1 and v_admins <@ coalesce(p_recipients, '{}');
  end if;

  insert into public.notifications (user_id, sender_id, batch_id, kind, title, body, link)
  select u.id, coalesce(p_sender, v_actor), p_batch, p_kind, left(p_title, 160), left(p_body, 1000), p_link
    from public.users u
   where u.id = any(p_recipients)
     and u.status = 'active'
     and u.id is distinct from v_actor
     and (not v_to_all or u.role <> 'admin' or u.admin_notices = 'all'
          or public.notice_is_theirs(u.id, p_company, p_link));
  get diagnostics v_count = row_count;

  if v_count > 0 and v_rule_id is not null then
    insert into public.alert_log (rule_id, subject, detail, status)
    values (v_rule_id, left(p_title, 200),
            format('In-app to %s %s', v_count, case when v_count = 1 then 'person' else 'people' end),
            'sent');
  end if;
  return v_count;
end $$;

revoke all on function public.notify_users(bigint[], text, text, text, text, text, uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.notify_users(bigint[], text, text, text, text, text, uuid, bigint, bigint) to service_role;

-- Imports finished: whose client the import was for.
create or replace function public.tg_notify_import()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.notify_users(
    array(select id from public.users where role = 'admin'), 'import',
    case when new.status = 'failed' then 'Import failed: ' else 'Import finished: ' end || new.file_name,
    format('%s of %s rows imported · %s skipped', new.imported_count, new.row_count, new.error_count)
      || coalesce(' · by ' || public.actor_name(), ''),
    '/imports',
    'import_done', null, null,
    (select p.company_id from public.projects p where p.id = new.project_id));
  return null;
end $$;

-- Feedback, and appointments set (several at once link to the month): the client they're for.
do $$
declare
  def text;
begin
  select pg_get_functiondef('public.tg_notify_feedback'::regproc) into def;
  if position('''feedback_new'', null, null, v_company_id)' in def) = 0 then
    if position('''/feedback'', ''feedback_new'')' in def) = 0 then
      raise warning 'admin notices: tg_notify_feedback() not as expected; feedback still goes to every administrator';
    else
      execute replace(def, '''/feedback'', ''feedback_new'')', '''/feedback'', ''feedback_new'', null, null, v_company_id)');
    end if;
  end if;

  select pg_get_functiondef('public.tg_notify_appointments'::regproc) into def;
  if position('''appt_created'', null, null, r.company_id)' in def) = 0 then
    if position('v_link, ''appt_created'')' in def) = 0 then
      raise warning 'admin notices: tg_notify_appointments() not as expected; several set at once still go to every administrator';
    else
      execute replace(def, 'v_link, ''appt_created'')', 'v_link, ''appt_created'', null, null, r.company_id)');
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270331100000_select_deleted_clients.sql
-- ==============================================================================================================

-- A deleted client off the Signature Select report (Sean, Dec 2026: a row with a dash for its name, $450, above
-- Elliott Insurance; "There's a deleted client for Elliott Ins in the deleted records section that has to be it").
-- select_charges() counted every client's terms, deleted ones too; it now leaves out a client that has been deleted,
-- as the renewal reminders already do. Put back from Deleted records, its charges count again.
--
-- Safe to run more than once.

do $$
declare
  def text;
begin
  select pg_get_functiondef('public.select_charges'::regproc) into def;
  if position('c.id = t.company_id and c.deleted_at is null' in def) > 0 then
    return;
  end if;
  if position('join public.companies c on c.id = t.company_id' in def) = 0 then
    raise warning 'select deleted clients: select_charges() not as expected; a deleted client''s charges still count';
    return;
  end if;
  execute replace(def, 'join public.companies c on c.id = t.company_id',
                       'join public.companies c on c.id = t.company_id and c.deleted_at is null');
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270401100000_explore_dates.sql
-- ==============================================================================================================

-- Lead Explorer by date (Sean, Dec 2026: a client of years renewing for a new project; "we need to add a report at the
-- project level that we can run by date range to show us how many leads or appts were developed during that time and
-- be able to export it… similar to the Lead Explorer section, but have a date range and allow to pull db dev or appt
-- projects").
--
--   lead_explore() criteria  + from, to (YYYY-MM-DD, the business's days) and when:
--                              developed  the lead developed in those days: promoted from its DB dev project (an
--                                         imported one: the day the old system had it developed), else its lead date
--                              set        an appointment set for it in those days (when it was made)
--   Project                  a DB dev project now finds the leads it developed: promoted, they are on the
--                            appointment project, the DB dev project still their source. The options list those
--                            projects too.
--
-- Safe to run more than once.

do $$
declare
  def text;
begin
  -- lead_explore()
  select pg_get_functiondef('public.lead_explore(jsonb, integer, integer)'::regprocedure) into def;
  if position('as d_when' in def) = 0 then
    if position('public.search_patterns(public.search_words(criteria->>''q''))    as pats,' in def) = 0
       or position('and (cardinality(c.projects) = 0 or l.project_id       = any(c.projects))' in def) = 0 then
      raise warning 'explore dates: lead_explore() not as expected; Lead Explorer stays without dates';
    else
      def := replace(def, 'public.search_patterns(public.search_words(criteria->>''q''))    as pats,',
        'case when criteria->>''from'' ~ ''^\d{4}-\d{2}-\d{2}$'' then (criteria->>''from'')::date end as d_from,
      case when criteria->>''to''   ~ ''^\d{4}-\d{2}-\d{2}$'' then (criteria->>''to'')::date end   as d_to,
      case when criteria->>''when'' = ''set'' then ''set'' else ''developed'' end                  as d_when,
      public.search_patterns(public.search_words(criteria->>''q''))    as pats,');
      def := replace(def, 'and (cardinality(c.projects) = 0 or l.project_id       = any(c.projects))',
        'and (cardinality(c.projects) = 0 or l.project_id = any(c.projects) or l.source_project_id = any(c.projects))
       -- Developed, or an appointment set, in the days asked (Dec 2026).
       and (c.d_from is null and c.d_to is null
            or case when c.d_when = ''set''
                    then exists (select 1 from public.appointments a
                                  where a.lead_id = l.id and a.deleted_at is null
                                    and (coalesce(a.appt_create_date, a.created_at) at time zone public.business_tz())::date
                                        between coalesce(c.d_from, ''-infinity''::date) and coalesce(c.d_to, ''infinity''::date))
                    else (coalesce(l.promoted_at, l.lead_date) at time zone public.business_tz())::date
                         between coalesce(c.d_from, ''-infinity''::date) and coalesce(c.d_to, ''infinity''::date) end)');
      execute def;
    end if;
  end if;

  -- lead_explore_options(): the DB dev projects leads were developed on, among the projects.
  select pg_get_functiondef('public.lead_explore_options()'::regprocedure) into def;
  if position('source_project_id' in def) = 0 then
    if position('select l.id, l.sic_code, l.state, l.county, l.result_id, l.project_id, l.agency_id' in def) = 0
       or position('from (select project_id, count(*) as n from l where project_id is not null group by 1) t' in def) = 0 then
      raise warning 'explore dates: lead_explore_options() not as expected; its projects stay the appointment projects';
    else
      def := replace(def, 'select l.id, l.sic_code, l.state, l.county, l.result_id, l.project_id, l.agency_id',
                          'select l.id, l.sic_code, l.state, l.county, l.result_id, l.project_id, l.agency_id, l.source_project_id');
      def := replace(def, 'from (select project_id, count(*) as n from l where project_id is not null group by 1) t',
        'from (select pid as project_id, count(*) as n
                             from (select project_id as pid from l
                                   union all select source_project_id from l where source_project_id is distinct from project_id) x
                            where pid is not null group by 1) t');
      execute def;
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270402100000_explore_appts_set.sql
-- ==============================================================================================================

-- Lead Explorer's count for the days asked (Sean, Dec 2026: "can it tell us the # of leads and/or appts for that period
-- somewhere on the screen so we don't have to add them up on the export?"). Asked by when appointments were set
-- (20270401), the matches are leads, and a lead may have more than one set in those days: the appointments are
-- counted too.
--
--   lead_explore()  + appts_set: the appointments set in the days asked on the leads that match (0 unless asked by
--                     when appointments were set)
--
-- Safe to run more than once. Needs 20270401100000.

do $$
declare
  def text;
begin
  select pg_get_functiondef('public.lead_explore(jsonb, integer, integer)'::regprocedure) into def;
  if position('appts_set' in def) > 0 then
    return;
  end if;
  if position('as d_when' in def) = 0
     or position('select l.id, ins.id as ins_id, l.lead_date, l.state, l.sic_code,' in def) = 0
     or position('''total'',    (select count(*) from m),' in def) = 0 then
    raise warning 'explore appts set: lead_explore() not as expected (run 20270401100000 first); no count of appointments';
    return;
  end if;
  def := replace(def, 'select l.id, ins.id as ins_id, l.lead_date, l.state, l.sic_code,',
    'select l.id, ins.id as ins_id, l.lead_date, l.state, l.sic_code,
           -- Its appointments set in the days asked, when that is what is asked (Dec 2026).
           case when c.d_when = ''set'' and (c.d_from is not null or c.d_to is not null)
                then (select count(*) from public.appointments a
                       where a.lead_id = l.id and a.deleted_at is null
                         and (coalesce(a.appt_create_date, a.created_at) at time zone public.business_tz())::date
                             between coalesce(c.d_from, ''-infinity''::date) and coalesce(c.d_to, ''infinity''::date))
                else 0 end as appts_in,');
  def := replace(def, '''total'',    (select count(*) from m),',
    '''total'',    (select count(*) from m),
    ''appts_set'', (select coalesce(sum(m.appts_in), 0) from m),');
  execute def;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270403100000_user_record_calls.sql
-- ==============================================================================================================

-- Each person's calls recorded and transcribed, or not (Sean, Dec 2026: "How can we turn recordings & transcripts
-- on/off for users? Default should be always on, but Mike and I need the ability to turn admin users on/off").
--
--   users.record_calls   true (default): with Settings › Call Recording's "Record every call" on, their calls are
--                        recorded as they are answered, and transcribed; false: not recorded unless they press
--                        Record, and never transcribed
--
-- Set by an administrator on the user's Edit; nobody else may change it, their own included.
--
-- Safe to run more than once.

alter table public.users add column if not exists record_calls boolean not null default true;
-- The users table grants its columns one by one.
grant select, insert, update (record_calls) on public.users to authenticated;

-- Only an administrator changes it (the guard on users' protected columns).
do $$
declare
  def text;
begin
  select pg_get_functiondef('public.tg_users_guard_protected_columns'::regproc) into def;
  if position('record_calls' in def) > 0 then
    return;
  end if;
  if position('old.must_change_password, old.project_scope)' in def) = 0
     or position('new.must_change_password, new.project_scope)' in def) = 0 then
    raise warning 'user record calls: tg_users_guard_protected_columns() not as expected; anyone may change their own';
    return;
  end if;
  def := replace(def, 'new.must_change_password, new.project_scope)', 'new.must_change_password, new.project_scope, new.record_calls)');
  def := replace(def, 'old.must_change_password, old.project_scope)', 'old.must_change_password, old.project_scope, old.record_calls)');
  execute def;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270404100000_promote_on_link.sql
-- ==============================================================================================================

-- Leads loaded onto a DB dev project before it was linked to an appointment project go to it once it is (Sean, Dec
-- 2026, a client of Mike's since 2018: an old list imported onto its 2022-2026 DB dev project, "I told it to promote
-- leads to the new appointment project… It's saying that there's 1,173 hot leads… But they're not coming up on a
-- pipeline anywhere… the appointment project… shows there's 0 leads").
--
-- An import moves a name the old system had made a lead or an appointment onto the DB dev project's appointment
-- project, as a promotion; with none linked yet it stays on the DB dev project, its result the lead (an old, closed
-- project kept for the Match Tool). Linking one afterwards left them there. Now:
--
--   promote_waiting_leads(project)  a DB dev project's names whose result made them a lead or an appointment, still
--                                   on it, moved to its appointment project as the import would have: Lead-No
--                                   Contact there (or the appointment result, or what the old system's appointment
--                                   column says), developed when they were (their lead date), their appointments
--                                   with them; then shared out among that project's appointment managers
--   projects: appt_project_id set or changed  runs it
--   and once now, for every linked DB dev project with names waiting (a call never leaves one behind: it promotes,
--   or is refused while there is no appointment project)
--
-- Safe to run more than once.

create or replace function public.promote_waiting_leads(p_project bigint)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_appt  bigint;
  v_ids   bigint[];
begin
  select p.appt_project_id into v_appt
    from public.projects p
   where p.id = p_project and p.deleted_at is null and public.project_type_code(p.id) = 'DBDV';
  if v_appt is null or v_appt = p_project then
    return 0;
  end if;

  with moved as (
    update public.leads l
       set stage             = 'appt',
           project_id        = v_appt,
           source_project_id = coalesce(l.source_project_id, l.project_id),
           dbdv_user_id      = coalesce(l.dbdv_user_id, l.assigned_user_id),
           assigned_user_id  = null,
           result_id         = coalesce(public.call_result_from_text('APPT', l.call_result_appt),
                                        case r.effect when 'appointment' then public.call_result_from_text('APPT', r.name) end,
                                        public.call_result_from_text('APPT', 'Lead-No Contact')),
           call_weight       = 0,
           promoted_at       = coalesce(l.promoted_at, l.lead_date, l.created_at)
      from public.call_results r
     where r.id = l.result_id and r.effect in ('promote', 'appointment')
       and l.project_id = p_project and l.stage = 'dbdev' and l.deleted_at is null
    returning l.id
  )
  select coalesce(array_agg(id), '{}') into v_ids from moved;

  if cardinality(v_ids) = 0 then
    return 0;
  end if;

  -- Their result's name and whether it is still to work, as the appointment project has it.
  update public.leads l
     set call_result_appt = r.name,
         resolved_at      = case when r.viable then null else coalesce(l.resolved_at, now()) end
    from public.call_results r
   where r.id = l.result_id and l.id = any(v_ids);

  -- Their appointments with them.
  update public.appointments a
     set project_id = v_appt
   where a.lead_id = any(v_ids) and a.project_id = p_project;

  -- Shared out among the appointment project's managers, as an import's are.
  perform public.distribute_names(v_appt);
  return cardinality(v_ids);
end $$;

revoke all on function public.promote_waiting_leads(bigint) from public, anon, authenticated;
grant execute on function public.promote_waiting_leads(bigint) to service_role;

create or replace function public.tg_projects_promote_on_link()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.promote_waiting_leads(new.id);
  return null;
end $$;

drop trigger if exists projects_promote_on_link on public.projects;
create trigger projects_promote_on_link
  after update of appt_project_id on public.projects
  for each row
  when (new.appt_project_id is not null and new.appt_project_id is distinct from old.appt_project_id)
  execute function public.tg_projects_promote_on_link();

-- Those waiting now.
do $$
declare
  p record;
  n integer;
begin
  for p in
    select d.id, d.name from public.projects d
     where d.appt_project_id is not null and d.deleted_at is null and public.project_type_code(d.id) = 'DBDV'
       and exists (select 1 from public.leads l join public.call_results r on r.id = l.result_id
                    where l.project_id = d.id and l.stage = 'dbdev' and l.deleted_at is null and r.effect in ('promote', 'appointment'))
  loop
    n := public.promote_waiting_leads(p.id);
    raise notice 'promote on link: % lead(s) from % moved to its appointment project', n, p.name;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270405100000_funding_split_select.sql
-- ==============================================================================================================

-- Installments split two ways, the client's Signature Select collected in the payments (Sean, Dec 2026: "Mike breaks up
-- installments on his projects several different ways to accommodate the monthly budget his clients have. Most of the
-- time, the list fee, setup, & signature select is paid on the 1st payment and then he will split the balance over a #
-- of installments. Adding even payment option will be good too").
--
--   project_funding.split       'first' (the fees and Signature Select in the first payment, the balance split evenly
--                               over the rest: as before) or 'even' (equal payments)
--   project_funding.select_fee  the Signature Select collected in the payments ($), 0 for none
--   project_payments.select_fee the part of it a payment collects: left out of what came in for the program (the
--                               subscription is counted from its charges)
--   save_project_funding        keeps them
--   profit_money                gives them to Contracts & Profit
--
-- Safe to run more than once.

alter table public.project_funding add column if not exists split text not null default 'first';
alter table public.project_funding add column if not exists select_fee numeric(12,2) not null default 0;
alter table public.project_payments add column if not exists select_fee numeric(12,2) not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'project_funding_split_check') then
    alter table public.project_funding add constraint project_funding_split_check check (split in ('first', 'even'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'project_funding_select_fee_check') then
    alter table public.project_funding add constraint project_funding_select_fee_check check (select_fee >= 0);
  end if;
end $$;

create or replace function public.save_project_funding(p_project bigint, p_funding jsonb, p_payments jsonb)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_me bigint := public.app_user_id();
  v_count integer := 0;
  r jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator sets a program''s funding' using errcode = '42501';
  end if;
  -- An administrator who is a Sales Rep: their own clients' programs (and those with no Sales Rep).
  if not public.sees_project_funding(p_project) then
    raise exception 'Only that client''s Sales Rep sets its program''s funding' using errcode = '42501';
  end if;
  if not exists (select 1 from public.projects where id = p_project) then
    raise exception 'That project no longer exists' using errcode = 'P0002';
  end if;

  insert into public.project_funding as f (project_id, plan, leads, appts, appts_included, setup_fee, list_fee, select_fee, split, payments, first_leads, first_due, due_day, billing, updated_at, updated_by)
  values (p_project, coalesce(p_funding->>'plan', 'monthly'), coalesce((p_funding->>'leads')::int, 0), coalesce((p_funding->>'appts')::int, 0),
          coalesce((p_funding->>'appts_included')::boolean, false), coalesce((p_funding->>'setup_fee')::numeric, 0), coalesce((p_funding->>'list_fee')::numeric, 0),
          greatest(0, coalesce((p_funding->>'select_fee')::numeric, 0)), case when p_funding->>'split' = 'even' then 'even' else 'first' end,
          coalesce((p_funding->>'payments')::int, 1), (p_funding->>'first_leads')::int, (p_funding->>'first_due')::date, (p_funding->>'due_day')::int,
          case when p_funding->>'billing' = 'semimonthly' then 'semimonthly' else 'monthly' end, now(), v_me)
  on conflict (project_id) do update set
    plan = excluded.plan, leads = excluded.leads, appts = excluded.appts, appts_included = excluded.appts_included,
    setup_fee = excluded.setup_fee, list_fee = excluded.list_fee, select_fee = excluded.select_fee, split = excluded.split,
    payments = excluded.payments, first_leads = excluded.first_leads,
    first_due = excluded.first_due, due_day = excluded.due_day, billing = excluded.billing, updated_at = now(), updated_by = v_me;

  for r in select * from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) loop
    insert into public.project_payments as p (project_id, kind, seq, label, due_date, amount, leads, appts, fees, select_fee)
    values (p_project, 'installment', (r->>'seq')::int, left(coalesce(r->>'label', 'Payment'), 80), (r->>'due')::date,
            (r->>'amount')::numeric, coalesce((r->>'leads')::int, 0), coalesce((r->>'appts')::int, 0), coalesce((r->>'fees')::numeric, 0),
            greatest(0, coalesce((r->>'select')::numeric, 0)))
    on conflict (project_id, seq) where kind = 'installment' do update set
      label = excluded.label, due_date = excluded.due_date, amount = excluded.amount, leads = excluded.leads,
      appts = excluded.appts, fees = excluded.fees, select_fee = excluded.select_fee,
      rep_reminded_at = case when p.due_date is not distinct from excluded.due_date and p.amount = excluded.amount then p.rep_reminded_at end,
      client_reminded_at = case when p.due_date is not distinct from excluded.due_date and p.amount = excluded.amount then p.client_reminded_at end
    where p.paid_at is null and p.removed_at is null;
    v_count := v_count + 1;
  end loop;
  delete from public.project_payments
   where project_id = p_project and kind = 'installment' and paid_at is null and removed_at is null
     and seq not in (select (x->>'seq')::int from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) x);
  return v_count;
end $function$;

-- Contracts & Profit: the payments' Signature Select, so what came in for the program leaves it out.
do $$
declare
  v_def text := pg_get_functiondef('public.profit_money()'::regprocedure);
begin
  if position('pp.select_fee' in v_def) = 0 then
    if position('pp.amount, pp.fees,' in v_def) = 0 or position('f.list_fee, f.payments' in v_def) = 0 then
      raise exception 'profit_money() is not as expected';
    end if;
    v_def := replace(v_def, 'pp.amount, pp.fees,', 'pp.amount, pp.fees, pp.select_fee,');
    v_def := replace(v_def, 'f.list_fee, f.payments', 'f.list_fee, f.select_fee, f.split, f.payments');
    execute v_def;
  end if;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270406100000_pipeline_credit.sql
-- ==============================================================================================================

-- The Pipeline Report's "No manager" rows (Sean, Dec 2026: "On the ones that are duplicating and showing 'No Manager', if
-- you look at the far right column, they're showing managers assigned?"). A name nobody holds (an imported list's old
-- results; an appointment once set) was its project's "No manager" row, shared by every manager on it. Now it is
-- credited to whoever worked it there:
--
--   who set its appointment on the project, else who last called it there, else the project's only manager
--
-- and is "No manager" only when none of those says (an imported name never called, on a project with several managers).
-- The Manager filter takes them as credited.
--
-- Safe to run more than once.

CREATE OR REPLACE FUNCTION public.pipeline_report(p_months integer[] DEFAULT NULL::integer[], p_project_ids bigint[] DEFAULT NULL::bigint[], p_company_id bigint DEFAULT NULL::bigint, p_type text DEFAULT NULL::text, p_rep_id bigint DEFAULT NULL::bigint, p_user_ids bigint[] DEFAULT NULL::bigint[])
 RETURNS TABLE(project_id bigint, project text, project_type text, time_zone text, state text, manager_id bigint, manager_first text, manager_last text, last_appt_set date, last_worked timestamp with time zone, calls bigint, months jsonb, total bigint, appts bigint, off_list bigint, viable_left bigint, pay numeric, special_pay numeric, sales_rep_first text, sales_rep_last text, shared_with jsonb, special_goal integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me     bigint := public.app_user_id();
  v_tz     text := public.business_tz();
  v_today  date := (now() at time zone public.business_tz())::date;
  v_months int[] := p_months;
  v_allowed bigint[];
begin
  if v_me is null or not public.is_staff() then
    raise exception 'The Pipeline Report is for staff' using errcode = '42501';
  end if;
  if v_months is null or cardinality(v_months) = 0 then
    v_months := array(select ((extract(month from v_today)::int - 1 + i) % 12) + 1 from generate_series(1, 3) i);
  end if;
  -- The projects this person may read: every one (an administrator), or those they are assigned to.
  if public.is_admin() then
    v_allowed := p_project_ids;
  else
    v_allowed := array(select pa.project_id from public.project_assignments pa where pa.ae_user_id = v_me
                        and (p_project_ids is null or pa.project_id = any(p_project_ids)));
  end if;

  return query
  with raw as (
    -- Every name renewing in the months, a manager's or nobody's (the manager filter applied once each is credited).
    select x.lead_id, x.project_id as pid, x.user_id, x.month as m, x.bucket
      from public.xdate_names(v_allowed, p_company_id, p_type, p_rep_id, null) x
     where x.month = any(v_months)
  ), credited as (
    -- A name nobody holds, credited to whoever worked it on the project: who set its appointment, else who last called
    -- it, else the project's only manager. Nobody's (uid null) only when none of those says.
    select r.pid, r.m, r.bucket,
           coalesce(r.user_id,
             (select a.user_id from public.appointments a
               where a.lead_id = r.lead_id and coalesce(a.set_project_id, a.project_id) = r.pid and a.deleted_at is null and a.user_id is not null
               order by coalesce(a.appt_create_date, a.created_at) desc limit 1),
             (select cr.user_id from public.call_records cr
               where cr.lead_id = r.lead_id and cr.project_id = r.pid and cr.user_id is not null
               order by cr.call_date desc limit 1),
             (select min(pa.ae_user_id) from public.project_assignments pa join public.users o on o.id = pa.ae_user_id
               where pa.project_id = r.pid and o.status = 'active' and o.deleted_at is null
              having count(*) = 1)) as uid
      from raw r
  ), names as (
    select c.pid, c.uid, c.m, c.bucket from credited c
     where p_user_ids is null or c.uid = any(p_user_ids)
  ), per_month as (
    select n.pid, n.uid, n.m, count(*) as c from names n group by 1, 2, 3
  ), per_row as (
    select n.pid, n.uid, count(*) as total,
           count(*) filter (where n.bucket = 'appointment') as appts,
           count(*) filter (where n.bucket = 'off') as off_list,
           count(*) filter (where n.bucket = 'viable') as viable_left
      from names n group by 1, 2
  )
  select pr.id, pr.name, t.code,
         tz.name, coalesce(nullif(pr.state, ''), c.state),
         u.id, u.first_name, u.last_name,
         (select max((coalesce(a.appt_create_date, a.created_at) at time zone v_tz)::date) from public.appointments a
           where (r.uid is null or a.user_id = r.uid) and coalesce(a.set_project_id, a.project_id) = r.pid and a.deleted_at is null),
         (select max(cr.call_date) from public.call_records cr where (r.uid is null or cr.user_id = r.uid) and cr.project_id = r.pid),
         (select count(*) from public.call_records cr where (r.uid is null or cr.user_id = r.uid) and cr.project_id = r.pid
             and cr.call_date >= (date_trunc('month', v_today)::timestamp at time zone v_tz)),
         (select jsonb_object_agg(pm.m, pm.c) from per_month pm where pm.pid = r.pid and pm.uid is not distinct from r.uid),
         r.total, r.appts, r.off_list, r.viable_left,
         case when t.code = 'DBDV' then pr.lead_rate else pr.appointment_rate end,
         case when t.code = 'DBDV' then pr.special_rate else pr.confirmation_rate end,
         sr.first_name, sr.last_name,
         coalesce((select jsonb_agg(jsonb_build_object('first', o.first_name, 'last', o.last_name) order by o.first_name, o.last_name)
                     from public.project_assignments pa join public.users o on o.id = pa.ae_user_id
                    where pa.project_id = r.pid and pa.ae_user_id is distinct from r.uid and o.status = 'active' and o.deleted_at is null), '[]'::jsonb),
         case when t.code = 'DBDV' then pr.special_goal end
    from per_row r
    join public.projects pr on pr.id = r.pid
    left join public.users u on u.id = r.uid
    left join public.project_types t on t.id = pr.project_type_id
    left join public.companies c on c.id = pr.company_id
    left join public.timezones tz on tz.id = pr.timezone_id
    left join public.users sr on sr.id = c.sales_rep_id;
end $function$;

revoke execute on function public.pipeline_report(int[], bigint[], bigint, text, bigint, bigint[]) from public, anon;
grant execute on function public.pipeline_report(int[], bigint[], bigint, text, bigint, bigint[]) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270407100000_realtime_off.sql
-- ==============================================================================================================

-- Realtime's database change feed off (Dec 2026, the live database's own figures: its change-log poll was the heaviest
-- load there was, 5.2 million runs and some seven hours of the database's time, worst while lists were imported, when
-- every name, its details and its notes are changes to read). The bell and the conversations ask every few seconds
-- instead (notification-bell.jsx, notification-thread.jsx), so no table needs to be published to it: each one taken
-- out, whichever were (notifications and message_reactions here; any added since by hand too).
--
-- Safe to run more than once.

do $$
declare
  t record;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;
  if (select puballtables from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'supabase_realtime publishes every table: turn it off under Database -> Publications';
    return;
  end if;
  for t in select schemaname, tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' loop
    execute format('alter publication supabase_realtime drop table %I.%I', t.schemaname, t.tablename);
    raise notice 'realtime: % no longer published', t.tablename;
  end loop;
end $$;

-- ==============================================================================================================
-- 20270408100000_cron_history_cleanup.sql
-- ==============================================================================================================

-- pg_cron's run history kept short (Supabase's Disk IO check on live, Dec 2026: about 100,000 rows written to
-- cron.job_run_details, never cleared, and pg_cron's own update of it read 20 MiB in two calls). Every scheduled job
-- (reminders every minute, texts every five, the hourly ones) logs two writes a run and nothing ever removed them.
--
--   now                      history older than 7 days removed
--   cron-history-cleanup     every night at 03:30 UTC, the same
--
-- Only where pg_cron is installed. Re-running this file replaces the job rather than adding a second.

do $$
begin
  if to_regclass('cron.job_run_details') is null then
    raise notice 'pg_cron is not installed: nothing to clean';
    return;
  end if;

  delete from cron.job_run_details where end_time < now() - interval '7 days';

  perform cron.unschedule(jobid) from cron.job where jobname = 'cron-history-cleanup';
  perform cron.schedule('cron-history-cleanup', '30 3 * * *',
    $job$delete from cron.job_run_details where end_time < now() - interval '7 days'$job$);
end $$;

-- ==============================================================================================================
-- 20270409100000_leads_unused_indexes.sql
-- ==============================================================================================================

-- Fewer indexes on leads (live's Disk IO, Dec 2026). Every name written (an import, a call, names shared out among
-- reps) writes to each of leads' indexes too; these three earn nothing for it (live's use, 25 Aug to 8 Dec 2026):
--
--   leads_newest         the same index as leads_lead_date_idx (lead_date desc nulls last, id desc, not deleted),
--                        made twice (20261120 and 20270107); the search's newest-first walk uses either
--   leads_state_idx      read 3 times
--   leads_status_id_idx  read 9 times
--
-- Kept: the partial ones that look unused (leads_matched_from, leads_call_back_on) cost almost nothing to keep up,
-- as only names they cover are written to them.
--
-- Safe to run more than once.

drop index if exists public.leads_newest;
drop index if exists public.leads_state_idx;
drop index if exists public.leads_status_id_idx;

-- ==============================================================================================================
-- 20270410100000_speed_more.sql
-- ==============================================================================================================

-- More speed (Dec 2026, after live's Disk IO and slow pages, checked against Supabase's performance guidance):
--
--   appointments_lead_idx         the same index as appointments_lead_id_idx (lead_id), made twice: dropped
--   call_records_user_date        (user_id, call_date): call_records_user_date_idx (user_id, call_date desc) serves
--                                 the same reads either way round; every call written kept both up: dropped
--   notifications_poll            (user_id, id): the bell asks every few seconds, on every open tab, for anything
--                                 newer than the last it saw (20270407 took it off Realtime); straight to them
--                                 rather than through everything someone was ever sent
--   policies                      the last ones calling is_admin() / is_staff() / app_user_id() / app_company_id()
--                                 bare, so once a row: as (select …), once a query, like every other table's
--
-- Safe to run more than once.

drop index if exists public.appointments_lead_idx;
drop index if exists public.call_records_user_date;

create index if not exists notifications_poll on public.notifications (user_id, id);

alter policy dashboard_layouts_read on public.dashboard_layouts
  using ((user_id is null) or (user_id = (select public.app_user_id())) or (select public.is_admin()));
alter policy dashboard_layouts_write on public.dashboard_layouts
  using (((user_id is not null) and (user_id = (select public.app_user_id()))) or ((user_id is null) and (select public.is_admin())))
  with check (((user_id is not null) and (user_id = (select public.app_user_id()))) or ((user_id is null) and (select public.is_admin())));

alter policy email_templates_read on public.email_templates
  using ((select public.is_admin()) or ((select public.is_staff()) and active));
alter policy email_templates_write on public.email_templates
  using ((select public.is_admin())) with check ((select public.is_admin()));

alter policy list_request_links_staff on public.list_request_links
  using ((select public.is_admin())) with check ((select public.is_admin()));

alter policy list_requests_delete on public.list_requests
  using ((select public.is_admin()));
alter policy list_requests_insert on public.list_requests
  with check ((select public.is_admin()) or ((source = 'client') and (company_id = (select public.app_company_id()))));
alter policy list_requests_read on public.list_requests
  using ((select public.is_admin()) or ((company_id is not null) and (company_id = (select public.app_company_id()))));
alter policy list_requests_update on public.list_requests
  using ((select public.is_admin()) or ((company_id = (select public.app_company_id())) and (status = 'new')))
  with check ((select public.is_admin()) or ((company_id = (select public.app_company_id())) and (status = 'new')));

alter policy list_sic_write on public.list_sic
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ==============================================================================================================
-- 20270411100000_clear_appt_list.sql
-- ==============================================================================================================

-- Clear an appointment project's list too (Sean, Dec 2026: "I need a way to clear lists from appt projects too (with
-- warning that it will remove all leads from all tied projects)… it loaded the notes columns backwards… having the
-- ability to just wipe out lists will be helpful… in case we make mistakes on importing and won't have to redo
-- projects"). An administrator's, as a DB dev project's clear is (20270315).
--
--   clear_appt_list_counts(project)   what it would take: each project tied to it (itself, and every DB dev
--                                     project whose appointment project it is) with its names, and their
--                                     appointments; { projects: [{ id, name, names }], names, appointments }
--   clear_appt_list(project)          every name on all of them taken off, whatever its stage or result (leads
--                                     developed and appointments too: a wrong import is undone whole), and their
--                                     appointments; as a delete is: hidden, not erased. Calls made and pay earned
--                                     stay as they are. One clear (list_clears, `everything`), restored as one
--                                     under Settings › Deleted records.
--
-- Safe to run more than once.

alter table public.list_clears add column if not exists everything boolean not null default false;

/** An appointment project and the DB dev projects tied to it: [{ id, name, names }], itself first. Administrators. */
create or replace function public.clear_appt_list_counts(p_project_id bigint)
returns jsonb
language plpgsql stable security definer set search_path = public set statement_timeout = '120s' as $$
declare
  v_ids bigint[];
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can clear a project''s list' using errcode = '42501';
  end if;
  if public.project_type_code(p_project_id) is distinct from 'APPT' then
    raise exception 'That isn''t an appointment project' using errcode = '22023';
  end if;
  select array_agg(id order by (id <> p_project_id), name) into v_ids
    from public.projects
   where deleted_at is null and (id = p_project_id or appt_project_id = p_project_id);
  return jsonb_build_object(
    'projects', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
                            'names', (select count(*) from public.leads l where l.project_id = p.id and l.deleted_at is null))
                            order by array_position(v_ids, p.id))
                            from public.projects p where p.id = any(v_ids)), '[]'::jsonb),
    'names', (select count(*) from public.leads l where l.project_id = any(v_ids) and l.deleted_at is null),
    'appointments', (select count(*) from public.appointments a
                      where a.deleted_at is null
                        and (a.project_id = any(v_ids)
                             or a.lead_id in (select l.id from public.leads l where l.project_id = any(v_ids) and l.deleted_at is null))));
end $$;
revoke execute on function public.clear_appt_list_counts(bigint) from public, anon;
grant execute on function public.clear_appt_list_counts(bigint) to authenticated;

/** Clear an appointment project's list and its tied projects': { id, names, appointments }. Administrators. */
create or replace function public.clear_appt_list(p_project_id bigint)
returns jsonb
language plpgsql security definer set search_path = public set statement_timeout = '120s' as $$
declare
  v_me   bigint := public.app_user_id();
  v_ids  bigint[];
  v_id   bigint;
  v_via  text;
  v_n    integer;
  v_a    integer;
begin
  if not (public.is_admin() and public.mfa_satisfied()) then
    raise exception 'Only an administrator can clear a project''s list' using errcode = '42501';
  end if;
  perform 1 from public.projects where id = p_project_id and deleted_at is null for update;
  if not found then
    raise exception 'That project no longer exists' using errcode = 'P0002';
  end if;
  if public.project_type_code(p_project_id) is distinct from 'APPT' then
    raise exception 'That isn''t an appointment project' using errcode = '22023';
  end if;
  select array_agg(id) into v_ids from public.projects
   where deleted_at is null and (id = p_project_id or appt_project_id = p_project_id);

  insert into public.list_clears (project_id, cleared_by, with_closed, everything)
  values (p_project_id, v_me, true, true)
  returning id into v_id;
  v_via := 'list_clears:' || v_id;

  update public.appointments a set deleted_at = now(), deleted_by = v_me, deleted_via = v_via
   where a.deleted_at is null
     and (a.project_id = any(v_ids)
          or a.lead_id in (select l.id from public.leads l where l.project_id = any(v_ids) and l.deleted_at is null));
  get diagnostics v_a = row_count;
  update public.leads l set deleted_at = now(), deleted_by = v_me, deleted_via = v_via
   where l.project_id = any(v_ids) and l.deleted_at is null;
  get diagnostics v_n = row_count;

  if v_n = 0 and v_a = 0 then
    delete from public.list_clears where id = v_id;
    return jsonb_build_object('id', null, 'names', 0, 'appointments', 0);
  end if;
  update public.list_clears set names = v_n where id = v_id;
  return jsonb_build_object('id', v_id, 'names', v_n, 'appointments', v_a);
end $$;
revoke execute on function public.clear_appt_list(bigint) from public, anon;
grant execute on function public.clear_appt_list(bigint) to authenticated;

-- Settings › Deleted records says what such a clear took.
do $$
declare
  def text;
  was text := 'case when c.with_closed then ''Names still to call and those closed out'' else ''Names still to call'' end';
  now_ text := 'case when c.everything then ''Every name and appointment, on the projects tied to it too'' '
            || 'when c.with_closed then ''Names still to call and those closed out'' else ''Names still to call'' end';
begin
  select pg_get_functiondef('public.deleted_records'::regproc) into def;
  if position('c.everything' in def) > 0 then
    return;
  end if;
  if position(was in def) = 0 then
    raise warning 'clear appointment list: deleted_records() is not as expected; such a clear shows as names still to call';
    return;
  end if;
  execute replace(def, was, now_);
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270412100000_project_delivers.sql
-- ==============================================================================================================

-- What a project's delivery emails get (Sean, Dec 2026: "Is there a way to set a project to pick what emails the client
-- gets from QA (leads & appts or just leads or appts)? Most of Mike's clients don't like to get the lead emails and only
-- the appointments"): leads and appointments ('both', as until now), leads only, or appointments only. Its producers
-- each choose for themselves in Project Info (producers[].gets, in the jsonb: no column).
--
-- Safe to run more than once.

alter table public.projects add column if not exists delivers text not null default 'both';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'projects_delivers_check') then
    alter table public.projects add constraint projects_delivers_check check (delivers in ('both', 'leads', 'appointments'));
  end if;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270413100000_chat_window.sql
-- ==============================================================================================================

-- Chat from any page (Dec 2026: a button at the bottom right opens the conversations in a window; until now one was
-- reached only through a notification a person sent). Read only; sending goes through reply_to_notification() and
-- send_notification(), with their rules.
--
--   chat_conversations()   everyone the signed-in person has messages with, the latest first:
--                          [{ person: { id, name, role, active }, last: { body, created_at, mine }, unread, anchor }]
--                          (`anchor`: the latest message they sent, for a reply to go to; null when only sent to)
--   chat_with(person)      the conversation with one person, as notification_thread() gives it:
--                          { person, messages, anchor, anchor_unread }; no messages yet: none, the person still named
--
-- Safe to run more than once.

create or replace function public.chat_conversations(p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  if v_me is null then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(c order by (c -> 'last' ->> 'created_at') desc)
      from (
        select jsonb_build_object(
                 'person', jsonb_build_object(
                    'id', u.id,
                    'name', coalesce(nullif(concat_ws(' ', u.first_name, u.last_name), ''), 'Lighthouse user'),
                    'role', u.role,
                    'active', u.status = 'active'),
                 'last', jsonb_build_object('body', coalesce(nullif(l.body, ''), l.title), 'created_at', l.created_at, 'mine', l.sender_id = v_me),
                 'unread', (select count(*) from public.notifications r
                             where r.user_id = v_me and r.sender_id = p.other and r.kind = 'message' and r.read_at is null),
                 'anchor', (select max(a.id) from public.notifications a
                             where a.user_id = v_me and a.sender_id = p.other and a.kind = 'message')) as c
          from (
            select case when m.user_id = v_me then m.sender_id else m.user_id end as other, max(m.id) as last_id
              from public.notifications m
             where m.kind = 'message' and m.sender_id is not null
               and (m.user_id = v_me or m.sender_id = v_me)
               and m.user_id <> m.sender_id
             group by 1
             order by 2 desc
             limit least(greatest(coalesce(p_limit, 50), 1), 200)
          ) p
          join public.notifications l on l.id = p.last_id
          join public.users u on u.id = p.other
      ) x
  ), '[]'::jsonb);
end $$;
revoke execute on function public.chat_conversations(integer) from public, anon;
grant execute on function public.chat_conversations(integer) to authenticated;

create or replace function public.chat_with(p_person bigint, p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me     bigint := public.app_user_id();
  v_limit  int := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_person jsonb;
  v_anchor public.notifications;
begin
  if v_me is null or p_person is null or p_person = v_me then
    return null;
  end if;
  select jsonb_build_object(
           'id', u.id,
           'name', coalesce(nullif(concat_ws(' ', u.first_name, u.last_name), ''), 'Lighthouse user'),
           'role', u.role,
           'active', u.status = 'active')
    into v_person
    from public.users u where u.id = p_person and u.deleted_at is null;
  if v_person is null then
    return null;
  end if;
  select * into v_anchor from public.notifications a
   where a.user_id = v_me and a.sender_id = p_person and a.kind = 'message'
   order by a.id desc limit 1;

  return jsonb_build_object(
    'person', v_person,
    'anchor', v_anchor.id,
    'anchor_unread', v_anchor.id is not null and v_anchor.read_at is null,
    'messages', coalesce((
      select jsonb_agg(public.message_json(t, v_me) order by t.created_at, t.id)
        from (select m.* from public.notifications m
               where m.kind = 'message'
                 and ((m.user_id = v_me and m.sender_id = p_person) or (m.user_id = p_person and m.sender_id = v_me))
               order by m.created_at desc, m.id desc
               limit v_limit) t), '[]'::jsonb));
end $$;
revoke execute on function public.chat_with(bigint, integer) from public, anon;
grant execute on function public.chat_with(bigint, integer) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270414100000_group_chat.sql
-- ==============================================================================================================

-- Group chats (Dec 2026), in the chat window from the button at the bottom right: a named group of people, every
-- message seen by all of them. Kept apart from notifications (a direct message is one row per person; a group's is one
-- row for all), and reached only through the functions below: the tables have row level security on and no policies.
--
--   chat_group_create(name, user_ids)   a new group, the signed-in person in it; administrators and account managers,
--                                       with the people they may message (send_notification()'s rules)
--   chat_group_add(group, user_ids)     more people, by whoever made it or an administrator, on the same rules
--   chat_group_leave(group)             out of it
--   chat_group_open(group, after)       the group, its people and its messages after `after` (all, up to 300, for 0);
--                                       marks them read
--   chat_group_send(group, body)        a message to it
--   chat_groups()                       the groups the signed-in person is in, the latest first, with unread counts
--   chat_unread_groups()                how many of their groups have messages they haven't read
--
-- Safe to run more than once.

create table if not exists public.chat_groups (
  id          bigint generated always as identity primary key,
  name        text not null check (length(btrim(name)) between 1 and 80),
  created_by  bigint references public.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  last_at     timestamptz not null default now()
);

create table if not exists public.chat_group_members (
  group_id      bigint not null references public.chat_groups (id) on delete cascade,
  user_id       bigint not null references public.users (id) on delete cascade,
  joined_at     timestamptz not null default now(),
  last_read_id  bigint not null default 0,
  primary key (group_id, user_id)
);
create index if not exists chat_group_members_user on public.chat_group_members (user_id);

create table if not exists public.chat_group_messages (
  id          bigint generated always as identity primary key,
  group_id    bigint not null references public.chat_groups (id) on delete cascade,
  sender_id   bigint references public.users (id) on delete set null,
  body        text not null check (length(btrim(body)) between 1 and 1000),
  created_at  timestamptz not null default now()
);
create index if not exists chat_group_messages_group on public.chat_group_messages (group_id, id);

alter table public.chat_groups enable row level security;
alter table public.chat_group_members enable row level security;
alter table public.chat_group_messages enable row level security;
revoke all on public.chat_groups, public.chat_group_members, public.chat_group_messages from anon, authenticated;

/** A person's name as the chat shows it. */
create or replace function public.chat_name(u public.users)
returns text
language sql stable set search_path = public as $$
  select coalesce(nullif(concat_ws(' ', u.first_name, u.last_name), ''), 'Lighthouse user');
$$;

/** Raises unless the signed-in person may put these people in a group: send_notification()'s rules. */
create or replace function public.chat_group_check(p_user_ids bigint[])
returns bigint[]
language plpgsql stable security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_admin boolean := public.app_role() = 'admin';
  v_ids   bigint[];
begin
  if not public.is_manager() then
    raise exception 'Only administrators and account managers can start a group' using errcode = '42501';
  end if;
  v_ids := array(select distinct x from unnest(coalesce(p_user_ids, '{}')) x where x is not null and x <> v_me);
  if exists (select 1 from unnest(v_ids) x
              where not exists (select 1 from public.users u where u.id = x and u.status = 'active' and u.deleted_at is null)) then
    raise exception 'Someone picked can no longer be messaged' using errcode = '22023';
  end if;
  if not v_admin and exists (
       select 1 from public.users u
        where u.id = any(v_ids) and u.role in ('client', 'agent')
          and u.id not in (select public.project_people(pa.project_id) from public.project_assignments pa where pa.ae_user_id = v_me)) then
    raise exception 'You can add the clients and agents on your own projects only' using errcode = '42501';
  end if;
  return v_ids;
end $$;
revoke execute on function public.chat_group_check(bigint[]) from public, anon, authenticated;

create or replace function public.chat_group_create(p_name text, p_user_ids bigint[])
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_me   bigint := public.app_user_id();
  v_ids  bigint[] := public.chat_group_check(p_user_ids);
  v_id   bigint;
begin
  if length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'Give the group a name' using errcode = '22023';
  end if;
  if cardinality(v_ids) < 2 then
    raise exception 'Pick at least two people for a group' using errcode = '22023';
  end if;
  if cardinality(v_ids) > 99 then
    raise exception 'A group holds up to 100 people' using errcode = '22023';
  end if;
  insert into public.chat_groups (name, created_by) values (left(btrim(p_name), 80), v_me) returning id into v_id;
  insert into public.chat_group_members (group_id, user_id) select v_id, x from unnest(v_ids || v_me) x;
  return v_id;
end $$;
revoke execute on function public.chat_group_create(text, bigint[]) from public, anon;
grant execute on function public.chat_group_create(text, bigint[]) to authenticated;

create or replace function public.chat_group_add(p_group bigint, p_user_ids bigint[])
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_me  bigint := public.app_user_id();
  v_ids bigint[];
  v_n   int;
begin
  if not exists (select 1 from public.chat_groups g where g.id = p_group
                  and (g.created_by = v_me or public.app_role() = 'admin')
                  and exists (select 1 from public.chat_group_members m where m.group_id = g.id and m.user_id = v_me)) then
    raise exception 'Only whoever started the group, or an administrator in it, can add people' using errcode = '42501';
  end if;
  v_ids := public.chat_group_check(p_user_ids);
  if (select count(*) from public.chat_group_members where group_id = p_group) + cardinality(v_ids) > 100 then
    raise exception 'A group holds up to 100 people' using errcode = '22023';
  end if;
  insert into public.chat_group_members (group_id, user_id, last_read_id)
  select p_group, x, coalesce((select max(id) from public.chat_group_messages where group_id = p_group), 0) from unnest(v_ids) x
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.chat_group_add(bigint, bigint[]) from public, anon;
grant execute on function public.chat_group_add(bigint, bigint[]) to authenticated;

create or replace function public.chat_group_leave(p_group bigint)
returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.chat_group_members where group_id = p_group and user_id = public.app_user_id();
  -- The last one out: the group goes, its messages with it.
  delete from public.chat_groups g where g.id = p_group and not exists (select 1 from public.chat_group_members m where m.group_id = g.id);
end $$;
revoke execute on function public.chat_group_leave(bigint) from public, anon;
grant execute on function public.chat_group_leave(bigint) to authenticated;

create or replace function public.chat_group_open(p_group bigint, p_after bigint default 0)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me   bigint := public.app_user_id();
  v_msgs jsonb;
  v_max  bigint;
begin
  if v_me is null or not exists (select 1 from public.chat_group_members where group_id = p_group and user_id = v_me) then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'body', t.body, 'created_at', t.created_at, 'mine', t.sender_id = v_me,
           'sender', jsonb_build_object('id', t.sender_id, 'name', case when u.id is null then 'Someone who left' else public.chat_name(u) end))
           order by t.id), '[]'::jsonb),
         max(t.id)
    into v_msgs, v_max
    from (select m.* from public.chat_group_messages m
           where m.group_id = p_group and m.id > coalesce(p_after, 0)
           order by m.id desc limit 300) t
    left join public.users u on u.id = t.sender_id;
  if v_max is not null then
    update public.chat_group_members set last_read_id = v_max
     where group_id = p_group and user_id = v_me and last_read_id < v_max;
  end if;
  return jsonb_build_object(
    'group', (select jsonb_build_object('id', g.id, 'name', g.name,
                       'mayAdd', (g.created_by = v_me or public.app_role() = 'admin') and public.is_manager())
                from public.chat_groups g where g.id = p_group),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', public.chat_name(u), 'active', u.status = 'active')
                                order by u.first_name, u.last_name), '[]'::jsonb)
                  from public.chat_group_members m join public.users u on u.id = m.user_id
                 where m.group_id = p_group and u.deleted_at is null),
    'messages', v_msgs);
end $$;
revoke execute on function public.chat_group_open(bigint, bigint) from public, anon;
grant execute on function public.chat_group_open(bigint, bigint) to authenticated;

create or replace function public.chat_group_send(p_group bigint, p_body text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me   bigint := public.app_user_id();
  v_body text := btrim(coalesce(p_body, ''));
  v_row  public.chat_group_messages;
begin
  if v_me is null or not exists (select 1 from public.chat_group_members where group_id = p_group and user_id = v_me) then
    raise exception 'You are not in this group' using errcode = '42501';
  end if;
  if length(v_body) = 0 then
    raise exception 'Write a message first' using errcode = '22023';
  end if;
  if length(v_body) > 1000 then
    raise exception 'Keep a message under 1,000 characters' using errcode = '22023';
  end if;
  -- The same pace as direct messages: no more than 30 a minute.
  if (select count(*) from public.chat_group_messages where sender_id = v_me and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'That is a lot of messages at once: wait a moment' using errcode = '54000';
  end if;
  insert into public.chat_group_messages (group_id, sender_id, body) values (p_group, v_me, v_body) returning * into v_row;
  update public.chat_groups set last_at = v_row.created_at where id = p_group;
  update public.chat_group_members set last_read_id = v_row.id where group_id = p_group and user_id = v_me;
  return jsonb_build_object('id', v_row.id, 'body', v_row.body, 'created_at', v_row.created_at, 'mine', true,
           'sender', jsonb_build_object('id', v_me, 'name', (select public.chat_name(u) from public.users u where u.id = v_me)));
end $$;
revoke execute on function public.chat_group_send(bigint, text) from public, anon;
grant execute on function public.chat_group_send(bigint, text) to authenticated;

create or replace function public.chat_groups()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'group', jsonb_build_object('id', g.id, 'name', g.name,
                      'members', (select count(*) from public.chat_group_members x where x.group_id = g.id)),
           'last', (select jsonb_build_object('body', l.body, 'created_at', l.created_at, 'mine', l.sender_id = me.id,
                             'sender', (select split_part(public.chat_name(u), ' ', 1) from public.users u where u.id = l.sender_id))
                      from public.chat_group_messages l where l.group_id = g.id order by l.id desc limit 1),
           'created_at', g.created_at,
           'unread', (select count(*) from public.chat_group_messages r
                       where r.group_id = g.id and r.id > m.last_read_id and r.sender_id is distinct from me.id))
           order by g.last_at desc), '[]'::jsonb)
    from (select public.app_user_id() as id) me
    join public.chat_group_members m on m.user_id = me.id
    join public.chat_groups g on g.id = m.group_id;
$$;
revoke execute on function public.chat_groups() from public, anon;
grant execute on function public.chat_groups() to authenticated;

create or replace function public.chat_unread_groups()
returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int
    from public.chat_group_members m
   where m.user_id = public.app_user_id()
     and exists (select 1 from public.chat_group_messages r
                  where r.group_id = m.group_id and r.id > m.last_read_id and r.sender_id is distinct from m.user_id);
$$;
revoke execute on function public.chat_unread_groups() from public, anon;
grant execute on function public.chat_unread_groups() to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270415100000_group_chat_gifs.sql
-- ==============================================================================================================

-- GIFs in group chats (Dec 2026), as the direct messages have them: a message is text, a GIF from GIPHY, or both.
-- Emoji need nothing here (they are text). The GIF's checks are reply_to_notification()'s: GIPHY's own addresses only.
-- And chat_unread(): the unread count on the top bar's chat button, direct and group messages together.
--
-- Safe to run more than once.

alter table public.chat_group_messages add column if not exists attachment jsonb;
alter table public.chat_group_messages drop constraint if exists chat_group_messages_body_check;
alter table public.chat_group_messages drop constraint if exists chat_group_messages_body_or_gif;
alter table public.chat_group_messages add constraint chat_group_messages_body_or_gif
  check (length(body) <= 1000 and (length(btrim(body)) > 0 or attachment is not null));

drop function if exists public.chat_group_send(bigint, text);
create or replace function public.chat_group_send(p_group bigint, p_body text, p_attachment jsonb default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me   bigint := public.app_user_id();
  v_body text := btrim(coalesce(p_body, ''));
  v_att  jsonb;
  v_row  public.chat_group_messages;
begin
  if v_me is null or not exists (select 1 from public.chat_group_members where group_id = p_group and user_id = v_me) then
    raise exception 'You are not in this group' using errcode = '42501';
  end if;
  if p_attachment is not null and jsonb_typeof(p_attachment) <> 'null' then
    if p_attachment ->> 'kind' is distinct from 'gif'
       or length(coalesce(p_attachment ->> 'url', '')) > 500 or length(coalesce(p_attachment ->> 'still', '')) > 500
       or coalesce(p_attachment ->> 'url', '') !~ '^https://(media[0-9]*|i)\.giphy\.com/[A-Za-z0-9/_.?=&-]+$'
       or (p_attachment ->> 'still' is not null and p_attachment ->> 'still' !~ '^https://(media[0-9]*|i)\.giphy\.com/[A-Za-z0-9/_.?=&-]+$') then
      raise exception 'That GIF can''t be sent' using errcode = '22023';
    end if;
    v_att := jsonb_build_object('kind', 'gif', 'url', p_attachment ->> 'url', 'still', p_attachment ->> 'still',
                                'width', least(greatest(coalesce((p_attachment ->> 'width')::int, 200), 1), 2000),
                                'height', least(greatest(coalesce((p_attachment ->> 'height')::int, 200), 1), 2000),
                                'title', left(coalesce(p_attachment ->> 'title', ''), 140));
  end if;
  if length(v_body) = 0 and v_att is null then
    raise exception 'Write a message first' using errcode = '22023';
  end if;
  if length(v_body) > 1000 then
    raise exception 'Keep a message under 1,000 characters' using errcode = '22023';
  end if;
  -- The same pace as direct messages: no more than 30 a minute.
  if (select count(*) from public.chat_group_messages where sender_id = v_me and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'That is a lot of messages at once: wait a moment' using errcode = '54000';
  end if;
  insert into public.chat_group_messages (group_id, sender_id, body, attachment) values (p_group, v_me, v_body, v_att) returning * into v_row;
  update public.chat_groups set last_at = v_row.created_at where id = p_group;
  update public.chat_group_members set last_read_id = v_row.id where group_id = p_group and user_id = v_me;
  return jsonb_build_object('id', v_row.id, 'body', v_row.body, 'attachment', v_row.attachment, 'created_at', v_row.created_at, 'mine', true,
           'sender', jsonb_build_object('id', v_me, 'name', (select public.chat_name(u) from public.users u where u.id = v_me)));
end $$;
revoke execute on function public.chat_group_send(bigint, text, jsonb) from public, anon;
grant execute on function public.chat_group_send(bigint, text, jsonb) to authenticated;

create or replace function public.chat_group_open(p_group bigint, p_after bigint default 0)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me   bigint := public.app_user_id();
  v_msgs jsonb;
  v_max  bigint;
begin
  if v_me is null or not exists (select 1 from public.chat_group_members where group_id = p_group and user_id = v_me) then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'body', t.body, 'attachment', t.attachment, 'created_at', t.created_at, 'mine', t.sender_id = v_me,
           'sender', jsonb_build_object('id', t.sender_id, 'name', case when u.id is null then 'Someone who left' else public.chat_name(u) end))
           order by t.id), '[]'::jsonb),
         max(t.id)
    into v_msgs, v_max
    from (select m.* from public.chat_group_messages m
           where m.group_id = p_group and m.id > coalesce(p_after, 0)
           order by m.id desc limit 300) t
    left join public.users u on u.id = t.sender_id;
  if v_max is not null then
    update public.chat_group_members set last_read_id = v_max
     where group_id = p_group and user_id = v_me and last_read_id < v_max;
  end if;
  return jsonb_build_object(
    'group', (select jsonb_build_object('id', g.id, 'name', g.name,
                       'mayAdd', (g.created_by = v_me or public.app_role() = 'admin') and public.is_manager())
                from public.chat_groups g where g.id = p_group),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', public.chat_name(u), 'active', u.status = 'active')
                                order by u.first_name, u.last_name), '[]'::jsonb)
                  from public.chat_group_members m join public.users u on u.id = m.user_id
                 where m.group_id = p_group and u.deleted_at is null),
    'messages', v_msgs);
end $$;

-- The list's last message: "GIF" for one sent without words.
create or replace function public.chat_groups()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'group', jsonb_build_object('id', g.id, 'name', g.name,
                      'members', (select count(*) from public.chat_group_members x where x.group_id = g.id)),
           'last', (select jsonb_build_object('body', coalesce(nullif(l.body, ''), 'GIF'), 'created_at', l.created_at, 'mine', l.sender_id = me.id,
                             'sender', (select split_part(public.chat_name(u), ' ', 1) from public.users u where u.id = l.sender_id))
                      from public.chat_group_messages l where l.group_id = g.id order by l.id desc limit 1),
           'created_at', g.created_at,
           'unread', (select count(*) from public.chat_group_messages r
                       where r.group_id = g.id and r.id > m.last_read_id and r.sender_id is distinct from me.id))
           order by g.last_at desc), '[]'::jsonb)
    from (select public.app_user_id() as id) me
    join public.chat_group_members m on m.user_id = me.id
    join public.chat_groups g on g.id = m.group_id;
$$;

/** Messages not read yet: direct (the bell counts them too) and in groups, for the chat button's badge. */
create or replace function public.chat_unread()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'direct', (select count(*) from public.notifications n
                where n.user_id = public.app_user_id() and n.kind = 'message' and n.read_at is null),
    'groups', (select count(*) from public.chat_group_members m
                 join public.chat_group_messages r on r.group_id = m.group_id and r.id > m.last_read_id
                where m.user_id = public.app_user_id() and r.sender_id is distinct from m.user_id));
$$;
revoke execute on function public.chat_unread() from public, anon;
grant execute on function public.chat_unread() to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270416100000_live_feed.sql
-- ==============================================================================================================

-- The live feed (Dec 2026): the bell, the conversations, the group chats and the chat button told the moment something
-- happens, over Realtime's websocket, in place of each asking every few seconds. Realtime *Broadcast*, not its database
-- change feed (turned off in 20270407 as the live database's heaviest load: a query polling the change log many times
-- a second): here the database sends one small event per thing that happened (realtime.send(), a row in
-- realtime.messages that Realtime streams out and clears by itself), and nothing at all when nothing happens.
--
-- One private channel per person, "user:<their id>"; the rule below lets only them join it (checked once, on joining).
-- Events, each a pointer (ids only: the page reads the rest with the person's own rights, as before):
--   notification  { id, kind, sender_id }   a notification for them (a direct message is one)
--   read          { ids }                   theirs read or cleared (another tab, another device): the bell recounts
--   receipt       { ids }                   messages they sent, read by whoever they went to
--   reaction      { message_id }            a reaction on a message they sent or got
--   group         { group_id, id }          a message in a group they're in, or them added to one
--
-- Only for what has to reach someone at once (a message, a notification, its being read). What only shows work as it
-- goes (a lead's Conversation, the dashboard's call activity, a transcript under way) still asks now and then, while
-- it's on screen: those change with every call all day, and an event for each would be a write each, watched or not.
--
-- Sending never stops what sent it: a failure is let go (the page catches up when it next loads or reconnects).
--
-- Safe to run more than once.

-- Only the person a channel is for joins it.
drop policy if exists "lighthouse own feed" on realtime.messages;
create policy "lighthouse own feed" on realtime.messages
  for select to authenticated
  using (realtime.topic() = 'user:' || public.app_user_id()::text);

/** An event on a person's channel; quiet on failure. */
create or replace function public.live_send(p_user bigint, p_event text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then
    return;
  end if;
  perform realtime.send(p_payload, p_event, 'user:' || p_user, true);
exception when others then
  null;
end $$;
revoke execute on function public.live_send(bigint, text, jsonb) from public, anon, authenticated;

-- A notification for someone.
create or replace function public.live_notification_added()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.live_send(new.user_id, 'notification', jsonb_build_object('id', new.id, 'kind', new.kind, 'sender_id', new.sender_id));
  return null;
end $$;
drop trigger if exists live_notification_added on public.notifications;
create trigger live_notification_added after insert on public.notifications
  for each row execute function public.live_notification_added();

-- Read or cleared: one event per person whose bell changed, and one per sender whose messages were read (a whole
-- inbox marked read is one statement: a handful of events, not one per notification).
create or replace function public.live_notifications_read()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  for r in
    select n.user_id, array_agg(n.id order by n.id) as ids
      from new_rows n join old_rows o on o.id = n.id
     where n.read_at is distinct from o.read_at or n.cleared_at is distinct from o.cleared_at
     group by n.user_id
  loop
    perform public.live_send(r.user_id, 'read', jsonb_build_object('ids', to_jsonb(r.ids[1:200])));
  end loop;
  for r in
    select n.sender_id, array_agg(n.id order by n.id) as ids
      from new_rows n join old_rows o on o.id = n.id
     where n.kind = 'message' and n.sender_id is not null and n.sender_id <> n.user_id
       and o.read_at is null and n.read_at is not null
     group by n.sender_id
  loop
    perform public.live_send(r.sender_id, 'receipt', jsonb_build_object('ids', to_jsonb(r.ids[1:200])));
  end loop;
  return null;
end $$;
drop trigger if exists live_notifications_read on public.notifications;
create trigger live_notifications_read after update on public.notifications
  referencing new table as new_rows old table as old_rows
  for each statement execute function public.live_notifications_read();

-- A reaction added or taken off: both people in the conversation.
create or replace function public.live_reaction()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_message bigint := coalesce(new.message_id, old.message_id);
  v_to bigint;
  v_from bigint;
begin
  select user_id, sender_id into v_to, v_from from public.notifications where id = v_message;
  perform public.live_send(v_to, 'reaction', jsonb_build_object('message_id', v_message));
  if v_from is distinct from v_to then
    perform public.live_send(v_from, 'reaction', jsonb_build_object('message_id', v_message));
  end if;
  return null;
end $$;
drop trigger if exists live_reaction on public.message_reactions;
create trigger live_reaction after insert or delete on public.message_reactions
  for each row execute function public.live_reaction();

-- A group message: everyone in the group (the sender too, for their other tabs).
create or replace function public.live_group_message()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m record;
begin
  for m in select user_id from public.chat_group_members where group_id = new.group_id loop
    perform public.live_send(m.user_id, 'group', jsonb_build_object('group_id', new.group_id, 'id', new.id));
  end loop;
  return null;
end $$;
drop trigger if exists live_group_message on public.chat_group_messages;
create trigger live_group_message after insert on public.chat_group_messages
  for each row execute function public.live_group_message();

-- Added to a group: it shows in their list.
create or replace function public.live_group_joined()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.live_send(new.user_id, 'group', jsonb_build_object('group_id', new.group_id, 'id', null));
  return null;
end $$;
drop trigger if exists live_group_joined on public.chat_group_members;
create trigger live_group_joined after insert on public.chat_group_members
  for each row execute function public.live_group_joined();

-- ==============================================================================================================
-- 20270417100000_query_speed.sql
-- ==============================================================================================================

-- Query speed: the appointment lists, the client appointment read, and
-- missing foreign-key indexes. No data changes; safe to re-run.

-- 1. business_tz(): it checked the saved zone against pg_timezone_names,
--    which reads the whole time zone list (about 24 ms) on every call, and
--    the appointment lists call it once per row. Now it asks Postgres to use
--    the zone and falls back to America/Phoenix if Postgres refuses it.
create or replace function public.business_tz()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v text;
begin
  select s.value->>'name' into v from public.app_settings s where s.key = 'business_timezone';
  if v is null or v !~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$'
     or v ~ '^(posix|right)/' or v = 'Factory' then
    return 'America/Phoenix';
  end if;
  perform now() at time zone v;
  return v;
exception when others then
  return 'America/Phoenix';
end;
$$;

-- 2. Small per-row helpers: a SET search_path stops Postgres from inlining a
--    SQL function, so every row paid a full function call (about 0.3 ms each
--    on a 2,000-row list). Their bodies name every table and function with
--    public., and none is SECURITY DEFINER, so the setting isn't needed.
alter function public.appointment_starts_at(date, text) reset search_path;
alter function public.appointment_update_status(text, date, text) reset search_path;
alter function public.appointment_update_label(text) reset search_path;
alter function public.update_due_on(date) reset search_path;

-- 3. client_appointments(): is_staff() and app_user_id() ran once per row
--    (now once per call), and the CASE on p_lead_id hid the appt_date index.
CREATE OR REPLACE FUNCTION public.client_appointments(p_from date, p_to date, p_project_id bigint DEFAULT NULL::bigint, p_status text DEFAULT NULL::text, p_company_id bigint DEFAULT NULL::bigint, p_lead_id bigint DEFAULT NULL::bigint)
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
   where p_status is null or r.shown = p_status
   order by r.appt_date desc, public.appointment_starts_at(r.appt_date, r.appt_time) desc, r.id desc
   limit 2000;
$function$

;

-- 4. A client's appointment read: the leads lookup now uses the
--    leads(project_id) index instead of scanning every lead. Same rows.
alter policy appointments_read on public.appointments using (
  (select public.is_staff())
  or (coalesce(qa_status, 'passed') = 'passed' and invalid_at is null
      and lead_id in (select l.id from public.leads l
                       where l.project_id = any (array(select public.client_project_ids())))));

-- 5. Foreign keys and filters with no index.
create index if not exists appointments_project_id_idx on public.appointments (project_id);
create index if not exists appointments_set_project_id_idx on public.appointments (set_project_id);
create index if not exists appointments_status_id_idx on public.appointments (status_id);
create index if not exists appointments_call_record_id_idx on public.appointments (call_record_id);
create index if not exists leads_status_id_idx on public.leads (status_id);
create index if not exists project_assignments_cl_user_idx on public.project_assignments (cl_user_id);

-- ==============================================================================================================
-- 20270418100000_notification_reads.sql
-- ==============================================================================================================

-- The bell's unread list: newest unread first, straight off an index of the unread ones in that order, in place of
-- walking someone's whole inbox and skipping the read ones (3.7 ms -> 1.2 ms for 75,000 notifications, 6,600 unread).
-- It also serves the unread count and chat_unread(), so the old unread index (user_id only) goes. Safe to re-run.
create index if not exists notifications_unread_list on public.notifications (user_id, created_at desc, id desc)
  where read_at is null;
drop index if exists public.notifications_unread;

-- ==============================================================================================================
-- 20270419100000_deleted_records_lists.sql
-- ==============================================================================================================

-- Cleared lists under Settings › Deleted records, for certain (Sean, Dec 2026: "The lists I removed from Underwood about
-- 20 mins ago aren't showing here"). 20270315 and 20270411 added them by editing deleted_records()'s text, and left
-- it as it was (with only a warning) wherever that text wasn't exactly as expected. Here the function is written out
-- whole, as it stands with both: each clear not yet restored, as one, saying what it took, its names counted with it.
--
-- Safe to run more than once.

-- What an appointment project's clear took (20270411), in case that isn't on this database yet.
alter table public.list_clears add column if not exists everything boolean not null default false;

CREATE OR REPLACE FUNCTION public.deleted_records()
 RETURNS TABLE(kind text, id bigint, name text, detail text, deleted_at timestamp with time zone, deleted_by text, also bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with d as (
    select 'companies' as kind, c.id, c.name, null::text as detail, c.deleted_at, c.deleted_by from public.companies c
     where c.deleted_at is not null and c.deleted_via is null
    union all
    select 'projects', p.id, p.name, (select c.name from public.companies c where c.id = p.company_id), p.deleted_at, p.deleted_by from public.projects p
     where p.deleted_at is not null and p.deleted_via is null
    union all
    select 'leads', l.id, l.company_name, (select p.name from public.projects p where p.id = l.project_id), l.deleted_at, l.deleted_by from public.leads l
     where l.deleted_at is not null and l.deleted_via is null
    union all
    select 'appointments', a.id, coalesce((select l.company_name from public.leads l where l.id = a.lead_id), 'Appointment'),
           concat_ws(' at ', to_char(a.appt_date, 'Mon FMDD, YYYY'), a.appt_time), a.deleted_at, a.deleted_by from public.appointments a
     where a.deleted_at is not null and a.deleted_via is null
    union all
    select 'agencies', g.id, g.name, null, g.deleted_at, g.deleted_by from public.agencies g
     where g.deleted_at is not null and g.deleted_via is null
    union all
    select 'documents', f.id, f.name, f.file_type, f.deleted_at, f.deleted_by from public.documents f
     where f.deleted_at is not null and f.deleted_via is null
    union all
    select 'bulletin_board', b.id, left(b.message, 80), b.message_type, b.deleted_at, b.deleted_by from public.bulletin_board b
     where b.deleted_at is not null and b.deleted_via is null
    union all
    select 'users', u.id, nullif(concat_ws(' ', u.first_name, u.last_name), ''), u.email, u.deleted_at, u.deleted_by from public.users u
     where u.deleted_at is not null and u.deleted_via is null
    union all
    select 'list_clears', c.id, 'List cleared: ' || p.name,
           case when c.everything then 'Every name and appointment, on the projects tied to it too' when c.with_closed then 'Names still to call and those closed out' else 'Names still to call' end,
           c.cleared_at, c.cleared_by
      from public.list_clears c join public.projects p on p.id = c.project_id
     where exists (select 1 from public.leads l where l.deleted_via = 'list_clears:' || c.id)
  )
  select d.kind, d.id, d.name, d.detail, d.deleted_at,
         (select nullif(concat_ws(' ', u.first_name, u.last_name), '') from public.users u where u.id = d.deleted_by),
         (select count(*) from public.projects p where p.deleted_via = d.kind || ':' || d.id)
       + (select count(*) from public.leads l where l.deleted_via = d.kind || ':' || d.id)
       + (select count(*) from public.appointments a where a.deleted_via = d.kind || ':' || d.id)
    from d
   where public.is_admin()
   order by d.deleted_at desc, d.kind, d.id
   limit 500;
$function$
;

revoke execute on function public.deleted_records() from public, anon;
grant execute on function public.deleted_records() to authenticated;

-- A cleared list's CSV (Settings › Deleted records) reads which clear it was with the server's own key, after
-- checking the one asking is an administrator (api/list-clears/[id]/export).
grant select on public.list_clears to service_role;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270420100000_appointment_bonus_by_date.sql
-- ==============================================================================================================

-- The appointment managers' bonus by their appointments' dates (Sean, Dec 2026: "The appt bonus plan should be for the
-- # of valid appts that happen (have appt dates) for each week of the given pay period… (appts that already took
-- place)"). David was congratulated on bonuses he hadn't reached: valid appointments were counted by the day their
-- record was made, and every appointment imported from the old system was made on the day it was imported.
--
--   bonus_appointments(user, from, to)   a manager's valid appointments (not invalid, not failed QA, not deleted)
--                                        dated from..to, and only those whose date has come: the count for each
--                                        half of a pay period (its weekly scale) and each month (its tiers)
--   pay_bonuses()                        a month's tiers reached on the date of its Nth appointment dated in it
--   bonus_notify()                       "21 valid appointments 12/5–12/11", not "set"
--
-- And the notices sent under the old count that it no longer reaches are taken back, notification and all, so the
-- congratulations go out when they are reached.
--
-- Safe to run more than once.

create or replace function public.bonus_appointments(p_user bigint, p_from date, p_to date)
returns bigint
language sql stable set search_path = public as $$
  select count(*)
    from public.appointments a
   where a.user_id = p_user and a.deleted_at is null and a.invalid_at is null
     and a.qa_status is distinct from 'failed'
     and a.appt_date between p_from and least(p_to, (now() at time zone public.business_tz())::date);
$$;

create index if not exists appointments_bonus on public.appointments (user_id, appt_date)
  where deleted_at is null and invalid_at is null;

CREATE OR REPLACE FUNCTION public.pay_bonuses(p_from date, p_to date, p_user bigint DEFAULT NULL::bigint)
 RETURNS TABLE(user_id bigint, plan text, label text, from_day date, to_day date, counted numeric, amount numeric, paid_from date, paid_to date)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare
  v_rules  jsonb := public.bonus_rules();
  v_first  int   := greatest(coalesce((v_rules->>'first_days')::int, 5), 1);
  v_tz     text  := public.business_tz();
  v_today  date  := (now() at time zone public.business_tz())::date;
  per      record;
  nxt      record;
  q        record;
  u        record;
  h        record;
  m        date;
  t        record;
  v_n      numeric;
  v_amt    numeric;
  v_was    numeric;
  v_prev   numeric;
  v_at     date;
  v_paid   record;
  v_end    timestamptz;
  v_back   public.pay_period_span[];
  v_q0     timestamptz;
  v_q1     timestamptz;
begin
  for per in select pp.s, pp.e from public.pay_periods_in(p_from - 70, p_to) pp loop
    -- As things stood when the period closed (or now, while it is open).
    v_end := least(now(), (per.e + 1)::timestamp at time zone v_tz);
    for h in
      select per.s as hs, least(per.s + v_first - 1, per.e) as he, 1 as half
      union all
      select per.s + v_first, per.e, 2 where per.s + v_first <= per.e
    loop
      -- A lead manager's units, paid the same period.
      if per.e between p_from and p_to then
        for u in select pp.user_id as uid from public.pay_profiles pp
                  where pp.bonus_plan = 'lead' and (p_user is null or pp.user_id = p_user) loop
          v_n := public.bonus_units(u.uid, h.hs, h.he, v_end);
          if public.bonus_tier(v_rules->'lead_weekly', v_n) > 0 then
            user_id := u.uid; plan := 'lead'; label := 'Units'; from_day := h.hs; to_day := h.he;
            counted := v_n; amount := public.bonus_tier(v_rules->'lead_weekly', v_n); paid_from := per.s; paid_to := per.e;
            return next;
          end if;
        end loop;
      end if;
      -- An appointment manager's half, on the scale, paid the period after.
      select * into nxt from public.pay_period_of(per.e + 1);
      if nxt.ends_on between p_from and p_to then
        for u in select pp.user_id as uid from public.pay_profiles pp
                  where pp.bonus_plan = 'appointment' and (p_user is null or pp.user_id = p_user) loop
          v_n := public.bonus_appointments(u.uid, h.hs, h.he);
          v_amt := public.bonus_scale(v_rules->'appt_weekly_scale', v_n);
          if v_amt > 0 then
            user_id := u.uid; plan := 'appt_weekly'; label := 'Valid appointments'; from_day := h.hs; to_day := h.he;
            counted := v_n; amount := v_amt; paid_from := nxt.starts_on; paid_to := nxt.ends_on;
            return next;
          end if;
        end loop;
      end if;
    end loop;
  end loop;

  -- An earlier half's units bonus taken back: leads found invalid during period q, from a half paid before it.
  -- The periods worked out once (not a lookup a day for every period), and a period q looked into only for
  -- a manager with a lead, appointment or dec sheet taken back during it: nothing else lowers an earlier half.
  v_back := array(select row(pp.s, pp.e)::public.pay_period_span from public.pay_periods_in(p_from - 31 - 180 - 62, p_to) pp);
  for q in select pp.s, pp.e from public.pay_periods_in(p_from - 31, p_to) pp loop
    continue when q.e < p_from or q.e > p_to or q.s > v_today;
    v_q0 := q.s::timestamp at time zone v_tz;
    v_q1 := least(now(), (q.e + 1)::timestamp at time zone v_tz);
    for u in select pp.user_id as uid from public.pay_profiles pp
              where pp.bonus_plan = 'lead' and (p_user is null or pp.user_id = p_user)
                and exists (select 1 from public.pay_events pe
                             where pe.user_id = pp.user_id and pe.kind in ('lead', 'appointment', 'dec_sheet')
                               and (pe.is_chargeback or pe.reverses_id is not null)
                               and pe.created_at > v_q0 and pe.created_at <= v_q1) loop
      for per in
        select b.s, b.e from unnest(v_back) b where b.e < q.s and b.e >= q.s - 180 order by b.s
      loop
        for h in
          select per.s as hs, least(per.s + v_first - 1, per.e) as he
          union all
          select per.s + v_first, per.e where per.s + v_first <= per.e
        loop
          v_was := public.bonus_tier(v_rules->'lead_weekly', public.bonus_units(u.uid, h.hs, h.he, q.s::timestamp at time zone v_tz));
          continue when v_was = 0;
          v_n := public.bonus_units(u.uid, h.hs, h.he, least(now(), (q.e + 1)::timestamp at time zone v_tz));
          v_amt := public.bonus_tier(v_rules->'lead_weekly', v_n);
          if v_amt < v_was then
            user_id := u.uid; plan := 'lead_adjust'; label := 'Units bonus taken back'; from_day := h.hs; to_day := h.he;
            counted := v_n; amount := v_amt - v_was; paid_from := q.s; paid_to := q.e;
            return next;
          end if;
        end loop;
      end loop;
    end loop;
  end loop;

  -- An appointment manager's month (its valid appointments' dates in it): each tier paid in the period its last appointment's date passes.
  for m in select generate_series(date_trunc('month', p_from - 150)::date, date_trunc('month', p_to)::date, interval '1 month')::date loop
    for u in select pp.user_id as uid from public.pay_profiles pp
              where pp.bonus_plan = 'appointment' and (p_user is null or pp.user_id = p_user) loop
      v_n := public.bonus_appointments(u.uid, m, (m + interval '1 month')::date - 1);
      v_prev := 0;
      for t in select (x->>'at')::int as at_n, (x->>'amount')::numeric as amt
                 from jsonb_array_elements(v_rules->'appt_monthly') x order by 1 loop
        exit when v_n < t.at_n;
        -- The date the tier is reached: the month over, and the t.at_n-th appointment's date passed.
        -- Counted by their dates in the month (Dec 2026), as bonus_appointments() counts them.
        select greatest((m + interval '1 month')::date, a.appt_date + 1) into v_at
          from public.appointments a
         where a.user_id = u.uid and a.deleted_at is null and a.invalid_at is null and a.qa_status is distinct from 'failed'
           and a.appt_date between m and (m + interval '1 month')::date - 1
         order by a.appt_date, a.id
         offset t.at_n - 1 limit 1;
        if v_at is not null and v_at <= v_today then
          select * into v_paid from public.pay_period_of(v_at);
          if v_paid.ends_on between p_from and p_to then
            user_id := u.uid; plan := 'appt_monthly'; label := to_char(m, 'FMMonth') || ' valid appointments';
            from_day := m; to_day := (m + interval '1 month')::date - 1; counted := t.at_n;
            amount := case when coalesce((v_rules->>'monthly_total')::boolean, true) then t.amt - v_prev else t.amt end;
            paid_from := v_paid.starts_on; paid_to := v_paid.ends_on;
            if amount > 0 then return next; end if;
          end if;
        end if;
        v_prev := t.amt;
      end loop;
    end loop;
  end loop;
end $function$
;

CREATE OR REPLACE FUNCTION public.bonus_notify(p_user bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rules jsonb := public.bonus_rules();
  v_first int   := greatest(coalesce((v_rules->>'first_days')::int, 5), 1);
  v_today date  := (now() at time zone public.business_tz())::date;
  v_plan  text;
  per     record;
  v_hs    date;
  v_he    date;
  v_n     numeric;
  t       record;
  v_new   boolean;
  v_days  text;
begin
  select bonus_plan into v_plan from public.pay_profiles where user_id = p_user;
  if v_plan is null then return; end if;
  select * into per from public.pay_period_of(v_today);
  if v_today < per.starts_on + v_first then
    v_hs := per.starts_on; v_he := least(per.starts_on + v_first - 1, per.ends_on);
  else
    v_hs := per.starts_on + v_first; v_he := per.ends_on;
  end if;
  v_days := to_char(v_hs, 'FMMM/FMDD') || '–' || to_char(v_he, 'FMMM/FMDD');
  if v_plan = 'lead' then
    v_n := public.bonus_units(p_user, v_hs, v_he);
    for t in select (x->>'at')::numeric as at_n, (x->>'amount')::numeric as amt
               from jsonb_array_elements(v_rules->'lead_weekly') x order by 1 loop
      continue when v_n < t.at_n;
      insert into public.bonus_notices (user_id, key) values (p_user, 'lead:' || v_hs || ':' || t.at_n)
      on conflict do nothing returning true into v_new;
      if v_new then
        -- Written straight in: notify_users() leaves out whoever is acting, and here that is the manager themselves.
        insert into public.notifications (user_id, kind, title, body, link)
        values (p_user, 'system', 'Congrats! You hit your ' || to_char(t.amt, 'FM$999,990') || ' bonus',
          t.at_n || ' units ' || v_days || ' · on this pay period''s check', '/reports/pay');
      end if;
      v_new := null;
    end loop;
  else
    v_n := public.bonus_appointments(p_user, v_hs, v_he);
    for t in select (x->>'from')::numeric as at_n, (x->>'each')::numeric as each_
               from jsonb_array_elements(v_rules->'appt_weekly_scale') x order by 1 loop
      continue when v_n < t.at_n;
      insert into public.bonus_notices (user_id, key) values (p_user, 'appointment:' || v_hs || ':' || t.at_n)
      on conflict do nothing returning true into v_new;
      if v_new then
        insert into public.notifications (user_id, kind, title, body, link)
        values (p_user, 'system',
          'Congrats! You hit your ' || to_char(public.bonus_scale(v_rules->'appt_weekly_scale', t.at_n), 'FM$999,990') || ' bonus',
          t.at_n || ' valid appointments ' || v_days || ' · ' || to_char(t.each_, 'FM$999,990') || ' more for each one after this · on next pay period''s check, if they stay valid',
          '/reports/pay');
      end if;
      v_new := null;
    end loop;
  end if;
end $function$
;

-- Notices sent under the old count that the new one doesn't reach: the notice, and its notification, taken back.
do $$
declare
  v_first int := greatest(coalesce((public.bonus_rules()->>'first_days')::int, 5), 1);
  n record;
  v_hs date;
  v_he date;
  v_at numeric;
  per record;
begin
  for n in select bn.user_id, bn.key from public.bonus_notices bn
            where bn.key like 'appointment:%' and bn.created_at > now() - interval '60 days' loop
    v_hs := split_part(n.key, ':', 2)::date;
    v_at := split_part(n.key, ':', 3)::numeric;
    select * into per from public.pay_period_of(v_hs);
    v_he := case when v_hs = per.starts_on then least(per.starts_on + v_first - 1, per.ends_on) else per.ends_on end;
    continue when public.bonus_appointments(n.user_id, v_hs, v_he) >= v_at;
    delete from public.bonus_notices where user_id = n.user_id and key = n.key;
    delete from public.notifications
     where user_id = n.user_id and kind = 'system' and title like 'Congrats! You hit your%'
       and body like v_at || ' valid appointments set ' || to_char(v_hs, 'FMMM/FMDD') || '–' || to_char(v_he, 'FMMM/FMDD') || '%';
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270421100000_carrier_optional_again.sql
-- ==============================================================================================================

-- The carrier on a sold line, optional for sure (Sean, Dec 2026, again: "Still getting error about having to put in
-- carriers on the sale updates for appts. I need this restriction removed please"). 20270312 took the check out only
-- where the function read exactly as expected, and otherwise warned and left it; on live it is still there. This takes
-- out the same check by its shape, whatever its spacing or line endings, and says so if any is left.
--
-- Safe to run more than once.

do $$
declare
  f record;
  def text;
  fixed text;
begin
  for f in select p.oid, pg_get_functiondef(p.oid) as def from pg_proc p
           where p.proname = 'update_appointment_status' and p.pronamespace = 'public'::regnamespace loop
    def := f.def;
    continue when position('Choose the carrier each line was placed with' in def) = 0;
    fixed := regexp_replace(def,
      '[ \t]*if\s+v_carrier\s+is\s+null\s+then\s+raise\s+exception\s+''Choose the carrier each line was placed with''[^;]*;\s*end\s+if;[ \t]*\r?\n?',
      '', 'gi');
    if position('Choose the carrier each line was placed with' in fixed) > 0 then
      raise warning 'carrier optional: % still asks for a carrier, in a form not expected', f.oid::regprocedure;
      continue;
    end if;
    execute fixed;
    raise notice 'carrier optional: % no longer asks for a carrier', f.oid::regprocedure;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270422100000_policy_files_notice.sql
-- ==============================================================================================================

-- Policy files added on our side, told to the client's people without waiting for QA (Sean, Dec 2026: "when a policy
-- file is attached to a record on our end, it sends a new appt email to the agent without waiting for QA with (POLICY
-- FILES) in the subject line. They can also get a notification to their user"). The email goes from the app
-- (announceLeadFiles); here, the notification: for a lead with an appointment standing, to the client's logins that
-- see its project (a login kept to some projects only hears of those), whether or not the appointment has passed QA.
-- The client's own files still go to the lead's manager and whoever follows up its appointment, as before.
--
-- Safe to run more than once.

create or replace function public.tg_documents_notify()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  l       public.leads;
  a       public.appointments;
  v_role  text;
  v_to    bigint[];
  v_company bigint;
begin
  if new.lead_id is null then
    return null;
  end if;
  select * into l from public.leads where id = new.lead_id;
  select * into a from public.appointments
   where lead_id = new.lead_id and invalid_at is null and deleted_at is null
   order by appt_create_date desc, id desc limit 1;
  select role into v_role from public.users where id = new.uploaded_by;

  if v_role = 'client' then
    v_to := array_remove(array[l.assigned_user_id, coalesce(a.follow_up_user_id, a.user_id)], null);
    perform public.notify_users(v_to, 'lead',
      left('Policy file added: ' || coalesce(l.company_name, 'a lead'), 160),
      left(new.name || ' · from ' || coalesce(public.actor_name(), 'the client'), 1000),
      '/leads/' || l.id || '?tab=files', null);
    select company_id into v_company from public.projects where id = l.project_id;
    perform public.notify_client_watchers(v_company, 'lead',
      left('Policy file added: ' || coalesce(l.company_name, 'a lead'), 160),
      left(new.name || ' · from ' || coalesce(public.actor_name(), 'the client'), 1000),
      '/leads/' || l.id || '?tab=files', v_to, new.uploaded_by);
  elsif a.id is not null then
    select array_agg(u.id) into v_to from public.users u join public.projects p on p.company_id = u.company_id
     where p.id = l.project_id and u.role = 'client' and u.status = 'active' and u.deleted_at is null
       and (u.project_scope is distinct from 'only'
            or exists (select 1 from public.client_user_projects cp where cp.user_id = u.id and cp.project_id = p.id));
    perform public.notify_users(coalesce(v_to, '{}'), 'appointment',
      left('Policy file added: ' || coalesce(l.company_name, 'an appointment'), 160),
      left(new.name || ' · for the appointment on ' || to_char(a.appt_date, 'Dy MM/DD/YYYY') || coalesce(' ' || a.appt_time, '')
           || '. Open the appointment, or its email, for the files.', 1000),
      '/calendar?view=day&d=' || a.appt_date || '&a=' || a.id, null);
  end if;
  return null;
end $$;
revoke execute on function public.tg_documents_notify() from public, anon, authenticated;
drop trigger if exists documents_notify on public.documents;
create trigger documents_notify after insert on public.documents
  for each row execute function public.tg_documents_notify();

-- ==============================================================================================================
-- 20270423100000_client_call_features.sql
-- ==============================================================================================================

-- What a client's people see of the calls made on their leads (Sean, Dec 2026: "turn AI summary, transcripts,
-- & recordings on/off individually" for each client, as part of what they pay for). Set on the client, for all
-- of its projects and people. Every client there now has all three (a month's trial); a client added after starts
-- with none, until they're ticked on its Edit.
alter table public.companies
  add column if not exists call_summaries boolean not null default true,
  add column if not exists call_transcripts boolean not null default true,
  add column if not exists call_recordings boolean not null default true;

-- From now on, off to start with (the clients above keep theirs on).
alter table public.companies
  alter column call_summaries set default false,
  alter column call_transcripts set default false,
  alter column call_recordings set default false;

comment on column public.companies.call_summaries is 'Its people see a call''s AI summary on a lead''s Conversation.';
comment on column public.companies.call_transcripts is 'Its people read a call''s transcript on a lead''s Conversation.';
comment on column public.companies.call_recordings is 'Its people play a call''s recording on a lead''s Conversation.';

-- ==============================================================================================================
-- 20270424100000_correction_pay_nobody.sql
-- ==============================================================================================================

-- Lead-Corrected pay when nobody developed the lead (Sean, Dec 2026: "add that function so appt managers will get the
-- assigned lead pay for that project on corrections"). A lead with no developer on record, corrected with "Nobody:
-- not a lead we developed", paid its corrector nothing (there was no one's lead pay to move). Now the corrector is
-- paid the project's lead rate, taken from nobody; once a lead, as before.
--
-- Changed where it says so, in record_call_result() as it is now. Safe to run more than once.

do $$
declare
  def text;
  anchor text := E'    if v_dev is not null and v_dev <> v_me and not exists (';
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = 'record_call_result' and p.pronamespace = 'public'::regnamespace loop
    if position('Nobody developed it (Dec 2026)' in def) > 0 then
      continue;
    end if;
    if position(anchor in def) = 0 then
      raise warning 'correction pay: record_call_result is not as expected; left as it is';
      continue;
    end if;
    execute replace(def, anchor,
         E'    -- Nobody developed it (Dec 2026): its corrector is paid the project''s lead rate, taken from nobody; once a lead.\n'
      || E'    if v_dev is null and not exists (\n'
      || E'         select 1 from public.pay_events pe\n'
      || E'          where pe.lead_id = l.id and pe.kind = ''corrected'' and not pe.is_chargeback\n'
      || E'            and not exists (select 1 from public.pay_events x where x.reverses_id = pe.id)) then\n'
      || E'      select pr.lead_rate into v_amt from public.projects pr where pr.id = coalesce(l.source_project_id, l.project_id);\n'
      || E'      v_amt := coalesce(v_amt, 0);\n'
      || E'      if v_amt > 0 then\n'
      || E'        insert into public.pay_events (user_id, project_id, lead_id, call_record_id, kind, amount, note, created_by)\n'
      || E'        values (v_me, p.id, l.id, v_call, ''corrected'', v_amt, ''Lead corrected, not one we developed'', v_me);\n'
      || E'        v_pay := v_pay || jsonb_build_array(jsonb_build_object(''user_id'', v_me, ''kind'', ''corrected'', ''amount'', v_amt));\n'
      || E'      end if;\n'
      || E'    end if;\n'
      || anchor);
    raise notice 'correction pay: a lead nobody developed now pays its corrector the lead rate';
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270425100000_chat_files.sql
-- ==============================================================================================================

-- Files in chat (Sean, Dec 2026: "can the chat section support attaching files? … a group chat to Jen & David about
-- how the new minimize phone feature works with a short screen recording"): a picture, a PDF, a document or a short
-- video, in a direct message or a group chat. Kept private, seen only by the people in that conversation.
--
--   storage 'chat-files'     files/<the sender's login>/<a uuid>/<the file's name>; 50 MB at most
--   attachment               { kind: 'file', path, name, size, type }
--   chat_file_attachment()   a file attachment as it is sent, checked: the sender's own, uploaded, its details kept short
--   chat_file_visible()      whether the signed-in person may see a file (the storage rules ask it)
--   reply_to_notification()  a direct message may carry one ("📎 name" when it has no words)
--   chat_group_send()        a group message may carry one too
--   chat_groups()            the list's last message says what it was ("📎 name", "GIF")
--
-- Safe to run more than once. Run it before the code that uses it is pushed (the code before it keeps working).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-files', 'chat-files', false, 52428800, array[
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic', 'image/heif',
  'application/pdf',
  'video/mp4', 'video/webm', 'video/quicktime',
  'text/plain', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip', 'application/x-zip-compressed'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Put in the sender's own folder only.
drop policy if exists chat_files_insert on storage.objects;
create policy chat_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-files' and (storage.foldername(name))[1] = 'files'
              and (storage.foldername(name))[2] = auth.uid()::text);
/**
 * Whether a file in chat is the signed-in person's to see: in a direct message they sent or received, or a group
 * they're in. (The group messages themselves are only read through the chat functions, so this asks for them.)
 */
create or replace function public.chat_file_visible(p_path text)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_user_id() is not null and (
    exists (select 1 from public.notifications n
             where n.attachment ->> 'path' = p_path and public.app_user_id() in (n.user_id, n.sender_id))
    or exists (select 1 from public.chat_group_messages g
                 join public.chat_group_members m on m.group_id = g.group_id and m.user_id = public.app_user_id()
                where g.attachment ->> 'path' = p_path))
$$;
revoke execute on function public.chat_file_visible(text) from public, anon;
grant execute on function public.chat_file_visible(text) to authenticated;

/** Whether a file in chat has been sent (then it stays). */
create or replace function public.chat_file_sent(p_path text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.notifications n where n.attachment ->> 'path' = p_path)
      or exists (select 1 from public.chat_group_messages g where g.attachment ->> 'path' = p_path)
$$;
revoke execute on function public.chat_file_sent(text) from public, anon;
grant execute on function public.chat_file_sent(text) to authenticated;

-- Seen by whoever sent it, the two people in a direct conversation it was sent in, and the people in a group it was sent to.
drop policy if exists chat_files_read on storage.objects;
create policy chat_files_read on storage.objects for select to authenticated
  using (bucket_id = 'chat-files'
         and ((storage.foldername(name))[2] = auth.uid()::text or public.chat_file_visible(name)));
-- One uploaded and not sent is taken away again.
drop policy if exists chat_files_delete on storage.objects;
create policy chat_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'chat-files' and (storage.foldername(name))[2] = auth.uid()::text
         and not public.chat_file_sent(name));

create index if not exists chat_group_messages_file_path on public.chat_group_messages ((attachment ->> 'path')) where attachment is not null;

/** A file attachment as it is sent, checked: in the sender's own folder, uploaded, its name, size and type kept short. */
create or replace function public.chat_file_attachment(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_path text := coalesce(p ->> 'path', '');
begin
  if v_path !~ ('^files/' || auth.uid()::text || '/[0-9a-f-]{36}/[^/]{1,180}$')
     or not exists (select 1 from storage.objects o where o.bucket_id = 'chat-files' and o.name = v_path) then
    raise exception 'That file didn''t upload. Attach it again.' using errcode = '22023';
  end if;
  return jsonb_build_object('kind', 'file', 'path', v_path,
    'name', left(coalesce(nullif(btrim(p ->> 'name'), ''), regexp_replace(v_path, '^.*/', '')), 180),
    'size', greatest(coalesce((p ->> 'size')::bigint, 0), 0),
    'type', left(coalesce(p ->> 'type', ''), 120));
end $$;
revoke execute on function public.chat_file_attachment(jsonb) from public, anon;
grant execute on function public.chat_file_attachment(jsonb) to authenticated;

-- A direct message may carry a file: changed where it says so, in reply_to_notification() as it is now.
do $$
declare
  def text;
  anchor text := E'  elsif p_attachment is not null then\n    raise exception ''That can''''t be sent''';
  stand_in text := E'case v_kind when ''voice'' then ''🎤 Voice message'' when ''gif'' then ''GIF'' end';
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = 'reply_to_notification' and p.pronamespace = 'public'::regnamespace loop
    if position('A file (Dec 2026)' in def) > 0 then
      continue;
    end if;
    if position(anchor in def) = 0 or position(stand_in in def) = 0 then
      raise warning 'chat files: reply_to_notification is not as expected; direct messages left without files';
      continue;
    end if;
    def := replace(def, anchor, E'  -- A file (Dec 2026): a picture, a PDF, a document or a short video.\n'
      || E'  elsif v_kind = ''file'' then\n    v_att := public.chat_file_attachment(p_attachment);\n' || anchor);
    def := replace(def, stand_in, E'case v_kind when ''voice'' then ''🎤 Voice message'' when ''gif'' then ''GIF'' when ''file'' then ''📎 '' || (v_att ->> ''name'') end');
    execute def;
  end loop;
end $$;

-- A group message may carry a file too.
create or replace function public.chat_group_send(p_group bigint, p_body text, p_attachment jsonb default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me   bigint := public.app_user_id();
  v_body text := btrim(coalesce(p_body, ''));
  v_att  jsonb;
  v_row  public.chat_group_messages;
begin
  if v_me is null or not exists (select 1 from public.chat_group_members where group_id = p_group and user_id = v_me) then
    raise exception 'You are not in this group' using errcode = '42501';
  end if;
  if p_attachment is not null and jsonb_typeof(p_attachment) <> 'null' then
    if p_attachment ->> 'kind' = 'file' then
      v_att := public.chat_file_attachment(p_attachment);
    elsif p_attachment ->> 'kind' is distinct from 'gif'
       or length(coalesce(p_attachment ->> 'url', '')) > 500 or length(coalesce(p_attachment ->> 'still', '')) > 500
       or coalesce(p_attachment ->> 'url', '') !~ '^https://(media[0-9]*|i)\.giphy\.com/[A-Za-z0-9/_.?=&-]+$'
       or (p_attachment ->> 'still' is not null and p_attachment ->> 'still' !~ '^https://(media[0-9]*|i)\.giphy\.com/[A-Za-z0-9/_.?=&-]+$') then
      raise exception 'That GIF can''t be sent' using errcode = '22023';
    else
      v_att := jsonb_build_object('kind', 'gif', 'url', p_attachment ->> 'url', 'still', p_attachment ->> 'still',
                                  'width', least(greatest(coalesce((p_attachment ->> 'width')::int, 200), 1), 2000),
                                  'height', least(greatest(coalesce((p_attachment ->> 'height')::int, 200), 1), 2000),
                                  'title', left(coalesce(p_attachment ->> 'title', ''), 140));
    end if;
  end if;
  if length(v_body) = 0 and v_att is null then
    raise exception 'Write a message first' using errcode = '22023';
  end if;
  if length(v_body) > 1000 then
    raise exception 'Keep a message under 1,000 characters' using errcode = '22023';
  end if;
  -- The same pace as direct messages: no more than 30 a minute.
  if (select count(*) from public.chat_group_messages where sender_id = v_me and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'That is a lot of messages at once: wait a moment' using errcode = '54000';
  end if;
  insert into public.chat_group_messages (group_id, sender_id, body, attachment) values (p_group, v_me, v_body, v_att) returning * into v_row;
  update public.chat_groups set last_at = v_row.created_at where id = p_group;
  update public.chat_group_members set last_read_id = v_row.id where group_id = p_group and user_id = v_me;
  return jsonb_build_object('id', v_row.id, 'body', v_row.body, 'attachment', v_row.attachment, 'created_at', v_row.created_at, 'mine', true,
           'sender', jsonb_build_object('id', v_me, 'name', (select public.chat_name(u) from public.users u where u.id = v_me)));
end $$;
revoke execute on function public.chat_group_send(bigint, text, jsonb) from public, anon;
grant execute on function public.chat_group_send(bigint, text, jsonb) to authenticated;

-- The list's last message: "📎 name" for a file, "GIF" for a GIF, sent without words.
create or replace function public.chat_groups()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'group', jsonb_build_object('id', g.id, 'name', g.name,
                      'members', (select count(*) from public.chat_group_members x where x.group_id = g.id)),
           'last', (select jsonb_build_object('body', coalesce(nullif(l.body, ''),
                                                case when l.attachment ->> 'kind' = 'file' then '📎 ' || (l.attachment ->> 'name') else 'GIF' end),
                             'created_at', l.created_at, 'mine', l.sender_id = me.id,
                             'sender', (select split_part(public.chat_name(u), ' ', 1) from public.users u where u.id = l.sender_id))
                      from public.chat_group_messages l where l.group_id = g.id order by l.id desc limit 1),
           'created_at', g.created_at,
           'unread', (select count(*) from public.chat_group_messages r
                       where r.group_id = g.id and r.id > m.last_read_id and r.sender_id is distinct from me.id))
           order by g.last_at desc), '[]'::jsonb)
    from (select public.app_user_id() as id) me
    join public.chat_group_members m on m.user_id = me.id
    join public.chat_groups g on g.id = m.group_id;
$$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270426100000_appointment_not_confirmed.sql
-- ==============================================================================================================

-- Appointment-Not Confirmed (Sean, Dec 2026: "situations where they can't confirm an appt directly with the prospect,
-- but it's not necessarily 'cancelled or invalid' yet … Can we add another option in this box for 'Appointment-Not
-- Confirmed' … notes on the lead page that will go out with the new email to the client (Appointment-Not Confirmed)
-- will be in the subject line. Confirmation pay will still be added for the appt manager … if the appt goes bust, the
-- client can update as invalid and it will just take the pay off for the manager like normal").
--
-- A new follow-up result for an appointment, after Appointment-Confirmed: the appointment's status becomes "Not
-- Confirmed", its manager is paid confirmation as for a confirmed one, and the client is emailed the lead sheet with
-- "(NOT CONFIRMED)" in its subject and the client notes written with it. It can still be confirmed after (not paid
-- twice); marked invalid, the confirmation pay is taken back as before; rescheduled, it is taken back until confirmed.
--
-- Changed where it says so, in record_call_result() as it is now. Safe to run more than once.

alter table public.call_results drop constraint if exists call_results_effect_check;
alter table public.call_results add constraint call_results_effect_check check (effect = any (array[
  'none', 'promote', 'appointment', 'confirm', 'not_confirmed', 'reschedule', 'appointment_invalid', 'lead_invalid',
  'correct_xdate', 'pending']));

insert into public.appointment_statuses (name)
select 'Not Confirmed' where not exists (select 1 from public.appointment_statuses where name = 'Not Confirmed');

-- One for each kind of project, as Appointment-Confirmed is, just after it.
insert into public.call_results (project_type, name, sort_order, viable, callable, sort_last, effect, pay_kind, applies_to, action, aliases, delivers)
select c.project_type, 'Appointment-Not Confirmed', c.sort_order + 2, c.viable, c.callable, c.sort_last, 'not_confirmed', 'confirmation', 'appointment',
       'Could not confirm with the prospect (message, text or email left): the client is emailed the lead sheet marked NOT CONFIRMED with these notes, to try to confirm before heading out. Confirmation pay for the Account Mgr as for a confirmed one; taken back if it is marked invalid',
       array['not confirmed', 'appointment not confirmed', 'unconfirmed'], false
  from public.call_results c
 where c.effect = 'confirm' and c.applies_to = 'appointment'
   and not exists (select 1 from public.call_results x where x.project_type = c.project_type and x.name = 'Appointment-Not Confirmed');

do $$
declare
  def text;
  a_check text := E'    if r.effect = ''confirm'' and v_appt.confirmed_at is not null then';
  a_none  text := E'case r.effect when ''confirm'' then ''confirm'' when';
  a_pay   text := E'    v_pay := v_pay || public.pay(v_me, coalesce(v_appt.set_project_id, p.id), ''confirmation'', l.id, v_appt.id, v_call);\n'
               || E'    -- The client hears now only if QA has already let them see it.\n'
               || E'    if coalesce(v_appt.qa_status, ''passed'') = ''passed'' then\n'
               || E'      perform public.notify_client_appointment(v_appt.id, true);\n'
               || E'    end if;\n';
  a_resch text := E'  elsif r.effect = ''reschedule'' then\n';
  a_back  text := E'    elsif v_was.confirmed_at is not null then\n'
               || E'      v_pay := v_pay || public.charge_back(l.id, v_appt.id, array[''confirmation'']';
  -- Confirmation pay once an appointment: not again for one paid as Not Confirmed.
  paid_once text := E'    if not exists (select 1 from public.pay_events pe\n'
               || E'                    where pe.appointment_id = v_appt.id and pe.kind = ''confirmation'' and pe.reverses_id is null and pe.amount > 0\n'
               || E'                      and not exists (select 1 from public.pay_events x where x.reverses_id = pe.id)) then\n'
               || E'      v_pay := v_pay || public.pay(v_me, coalesce(v_appt.set_project_id, p.id), ''confirmation'', l.id, v_appt.id, v_call);\n'
               || E'    end if;\n';
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = 'record_call_result' and p.pronamespace = 'public'::regnamespace loop
    if position('Appointment-Not Confirmed (Dec 2026)' in def) > 0 then
      continue;
    end if;
    if position(a_check in def) = 0 or position(a_none in def) = 0 or position(a_pay in def) = 0
       or position(a_resch in def) = 0 or position(a_back in def) = 0 then
      raise warning 'not confirmed: record_call_result is not as expected; left as it is';
      continue;
    end if;
    def := replace(def, a_check, E'    if r.effect in (''confirm'', ''not_confirmed'') and v_appt.confirmed_at is not null then');
    def := replace(def, a_none, E'case r.effect when ''confirm'' then ''confirm'' when ''not_confirmed'' then ''follow up'' when');
    def := replace(def, a_pay,
         paid_once
      || E'    -- The client hears now only if QA has already let them see it.\n'
      || E'    if coalesce(v_appt.qa_status, ''passed'') = ''passed'' then\n'
      || E'      perform public.notify_client_appointment(v_appt.id, true);\n'
      || E'    end if;\n');
    def := replace(def, a_resch,
         E'  elsif r.effect = ''not_confirmed'' then\n'
      || E'    -- Appointment-Not Confirmed (Dec 2026): not reached to confirm, though not cancelled either. Paid as\n'
      || E'    -- confirmed (taken back if marked invalid); the client is emailed the sheet marked NOT CONFIRMED.\n'
      || E'    update public.appointments set\n'
      || E'      status_id = coalesce((select id from public.appointment_statuses where name = ''Not Confirmed''), status_id),\n'
      || E'      status_update_date = now()\n'
      || E'    where id = v_appt.id;\n'
      || E'    update public.call_records set appointment_id = v_appt.id where id = v_call;\n'
      || paid_once
      || E'    if coalesce(v_appt.qa_status, ''passed'') = ''passed'' then\n'
      || E'      perform public.notify_users(\n'
      || E'        array(select u.id from public.users u\n'
      || E'               where u.role = ''client'' and u.company_id = (select pr.company_id from public.projects pr where pr.id = coalesce(v_appt.project_id, l.project_id))),\n'
      || E'        ''appointment'',\n'
      || E'        ''Appointment not confirmed: '' || coalesce(l.company_name, ''a lead''),\n'
      || E'        ''Could not confirm with the prospect: please call them to confirm before heading out'',\n'
      || E'        ''/calendar?view=day&d='' || v_appt.appt_date::text || ''&a='' || v_appt.id,\n'
      || E'        ''appt_confirmed'', null, v_appt.user_id);\n'
      || E'    end if;\n\n'
      || a_resch);
    -- Rescheduled: confirmation pay (Confirmed or Not Confirmed) back until it is confirmed again.
    def := replace(def, a_back, E'    else\n      v_pay := v_pay || public.charge_back(l.id, v_appt.id, array[''confirmation'']');
    execute def;
    raise notice 'not confirmed: record_call_result takes Appointment-Not Confirmed';
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270427100000_result_change_no_note.sql
-- ==============================================================================================================

-- Result Change leaves the internal notes alone (Sean, Dec 2026: "12/3/26 seanf: Call result changed from Removed to
-- Viable-Staged … It's also showing in the internal notes on the lead record pages. Can we change it so these call
-- result changes I might do don't populate the internal notes?"). change_results() no longer adds that line to each
-- name's notes; the Activity log still keeps who changed how many, to what.
--
-- Changed where it says so, in change_results() as it is now. Safe to run more than once.

do $$
declare
  def text;
  anchor text := E'    perform public.add_name_note(l.id, v_stamp || '' Call result changed from '' || l.was || '' to '' || v_result.name || ''.'');\n';
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = 'change_results' and p.pronamespace = 'public'::regnamespace loop
    if position(anchor in def) = 0 then
      if position('Call result changed from' in def) > 0 then
        raise warning 'result change: change_results is not as expected; left as it is';
      end if;
      continue;
    end if;
    execute replace(def, anchor, E'    -- No note on the name (Dec 2026): the internal notes are the callers'', not a log of result changes.\n');
    raise notice 'result change: no more notes on the names changed';
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270428100000_pay_schedule_wins.sql
-- ==============================================================================================================

-- The Pay Periods list wins for the days it covers (Sean, Dec 2026: "I have the current pay period set for 11/30 -
-- 12/11 … When a manager got to their Pay & Hours, it's showing Dec 7 - Dec 13 as the pay period"). The schedule only
-- counted with Settings' Pay period on "Custom schedule"; on Weekly, the week was shown though a period was set for
-- the day. Now a day in a scheduled period is in that period, whatever the setting; days the list doesn't cover
-- follow the setting, as before. The app does the same (lib/pay.js payPeriod()).
--
-- Changed where it says so, in pay_period_of() as it is now. Safe to run more than once.

do $$
declare
  def text;
  anchor text := E'  if v_kind = ''custom'' then\n';
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p where p.proname = 'pay_period_of' and p.pronamespace = 'public'::regnamespace loop
    if position('The schedule wins (Dec 2026)' in def) > 0 then
      continue;
    end if;
    if position(anchor in def) = 0 then
      raise warning 'pay schedule: pay_period_of is not as expected; left as it is';
      continue;
    end if;
    execute replace(def, anchor,
         E'  -- The schedule wins (Dec 2026): a day in a scheduled period is in it, whatever the setting.\n'
      || E'  if v_kind <> ''custom'' and exists (select 1 from public.pay_periods p where p.starts_on <= v_day and v_day <= p.ends_on) then\n'
      || E'    v_kind := ''custom'';\n'
      || E'  end if;\n'
      || anchor);
    raise notice 'pay schedule: a scheduled period counts whatever the setting';
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270429100000_appt_notices_not_managers.sql
-- ==============================================================================================================

-- "Appointment set" notices not to every manager on the project (Sean, Dec 2026: "She's getting notifications popping
-- up every time David sets an appt on projects she's assigned to … Same for the project update emails like the ones
-- for BTC that came up when I reloaded the project today. I think only the admin/sales rep for the given project
-- should get stuff like this so it doesn't inundate a managers notification box").
--
-- tg_notify_appointments() told the administrators, the client, the account managers assigned to the project and
-- the leads' reps. Now the administrators (each set to their own clients' sees only theirs, as before), the client
-- and the client's watchers (Sales Rep): no longer the project's managers or the leads' reps. A manager still hears
-- of an appointment handed to them to follow up, as before.
--
-- Changed where it says so, in tg_notify_appointments() as it is now. Safe to run more than once.

do $$
declare
  def text;
  a_mgr  text := E'      union\n      select pa.ae_user_id from public.project_assignments pa\n       where pa.project_id = any(r.project_ids) and pa.ae_user_id is not null\n';
  a_reps text := E'      union\n      select unnest(r.reps)\n';
begin
  select pg_get_functiondef('public.tg_notify_appointments'::regproc) into def;
  if position('Not the project''s managers (Dec 2026)' in def) > 0 then
    return;
  end if;
  if position(a_mgr in def) = 0 or position(a_reps in def) = 0 then
    raise warning 'appointment notices: tg_notify_appointments() is not as expected; left as it is';
    return;
  end if;
  def := replace(def, a_mgr, '');
  def := replace(def, a_reps, '');
  def := replace(def, E'    v_to := array(\n',
    E'    -- Not the project''s managers (Dec 2026): the administrators, the client and (below) its watchers.\n    v_to := array(\n');
  execute def;
  raise notice 'appointment notices: no longer to the project''s managers and the leads'' reps';
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270430100000_import_notices_staff_only.sql
-- ==============================================================================================================

-- An import or reload tells no client or agent (Sean, Dec 2026: "the only notifications they should get are for
-- new appointments, confirms, cancellations, resets…they don't need to get the reload or import summaries").
--
-- A list's appointments go in as rows of the import, and its names are then shared out: the client heard
-- "N appointments set for X" and each agent "N leads assigned to you". The import now marks its requests
-- (x-lighthouse-import), and while it does:
--   tg_notify_appointments    the administrators and the client's Sales Rep/watchers, not the client's users
--   tg_notify_leads_assigned  nobody (the share-out of an import's names)
-- Appointments set, confirmed, cancelled or reset in the app tell them as before.
--
-- Safe to run again.

create or replace function public.is_import_request()
returns boolean
language sql stable set search_path = public as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-lighthouse-import', '') = '1'
$$;

grant execute on function public.is_import_request() to authenticated, service_role;

do $$
declare
  def text;
begin
  select pg_get_functiondef('public.tg_notify_appointments'::regproc) into def;
  if position('public.is_import_request()' in def) = 0 then
    if position('where r.client_may_know and u.role = ''client''' in def) = 0 then
      raise warning 'import notices: tg_notify_appointments() not as expected; an import still tells the client';
    else
      execute replace(def, 'where r.client_may_know and u.role = ''client''',
        'where r.client_may_know and not public.is_import_request() and u.role = ''client''');
    end if;
  end if;

  select pg_get_functiondef('public.tg_notify_leads_assigned'::regproc) into def;
  if position('public.is_import_request()' in def) = 0 then
    if position('if current_setting(''lighthouse.quiet_assign'', true) = ''on'' then' in def) = 0 then
      raise warning 'import notices: tg_notify_leads_assigned() not as expected; an import''s share-out still tells the agents';
    else
      execute replace(def, 'if current_setting(''lighthouse.quiet_assign'', true) = ''on'' then',
        'if current_setting(''lighthouse.quiet_assign'', true) = ''on'' or public.is_import_request() then');
    end if;
  end if;
end $$;

-- ==============================================================================================================
-- 20270501100000_not_confirmed_off_list.sql
-- ==============================================================================================================

-- Appointment-Not Confirmed takes it off the list to confirm (Sean, Dec 2026: "they stayed on my list of
-- appointments to confirm? Can we set this to remove them from the list like they do when they're marked
-- confirmed, rescheduled, or invalid?").
--
-- An appointment marked Not Confirmed (status Not Confirmed, 20270426100000) has been called about; it is no
-- longer one to confirm:
--   work_projects()               My Projects' "N to confirm" leaves it out
--   send_appointment_reminders()  the morning's "to confirm tomorrow" leaves it out
--   appointment_confirm_reminder  no 9:00 AM reminder the day before (and one waiting goes), fired by its status too
-- (My Projects' list and the dashboard's count leave it out in the app.)
--
-- Safe to run again.

create or replace function public.is_not_confirmed_status(p_status bigint)
returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from public.appointment_statuses where id = p_status and name = 'Not Confirmed')
$$;

grant execute on function public.is_not_confirmed_status(bigint) to authenticated, service_role;

do $$
declare
  def text;
  a text;
begin
  -- My Projects' count.
  select pg_get_functiondef('public.work_projects(bigint)'::regprocedure) into def;
  a := 'a.confirmed_at is null and a.invalid_at is null';
  if position('is_not_confirmed_status' in def) = 0 then
    if position(a in def) = 0 then
      raise warning 'not confirmed: work_projects() not as expected; its count to confirm still holds Not Confirmed';
    else
      execute replace(def, a, a || ' and not public.is_not_confirmed_status(a.status_id)');
    end if;
  end if;

  -- The morning reminder's "to confirm tomorrow".
  select pg_get_functiondef('public.send_appointment_reminders(date)'::regprocedure) into def;
  a := 'a.confirmed_at, l.company_name';
  if position('said_not' in def) = 0 then
    if position(a in def) = 0 or position('confirmed_at is null)' in def) = 0 then
      raise warning 'not confirmed: send_appointment_reminders() not as expected; Not Confirmed still reads as to confirm';
    else
      def := replace(def, a, 'a.confirmed_at, coalesce(s.name, '''') = ''Not Confirmed'' as said_not, l.company_name');
      execute replace(def, 'confirmed_at is null)', 'confirmed_at is null and not said_not)');
    end if;
  end if;

  -- The reminder the day before.
  select pg_get_functiondef('public.appointment_confirm_reminder'::regproc) into def;
  a := 'or new.confirmed_at is not null or new.invalid_at is not null';
  if position('is_not_confirmed_status' in def) = 0 then
    if position(a in def) = 0 then
      raise warning 'not confirmed: appointment_confirm_reminder() not as expected; Not Confirmed keeps its reminder';
    else
      execute replace(def, a, a || ' or public.is_not_confirmed_status(new.status_id)');
    end if;
  end if;
end $$;

drop trigger if exists appointment_confirm_reminder on public.appointments;
create trigger appointment_confirm_reminder
  after insert or update of appt_date, appt_time, user_id, lead_id, confirmed_at, invalid_at, deleted_at, status_id
  on public.appointments for each row execute function public.appointment_confirm_reminder();

-- Those already marked Not Confirmed: no reminder left waiting.
delete from public.reminders r
 using public.appointments a
 where r.appointment_id = a.id and r.sent_at is null and public.is_not_confirmed_status(a.status_id);

-- ==============================================================================================================
-- 20270502100000_sale_date_closed.sql
-- ==============================================================================================================

-- A sale's Date Closed (Sean, Dec 2026: "they all show being sold today. Can we add a 'Date Closed' field that agents
-- can put in when they update sales? A lot of them will wait for several months after the sales are actually made
-- to update us … I'd want them to put in the dates to accurately show the yearly graph").
--
--   appointments.sold_on, appointment_updates.closed_on   the day the sale was made, as the client says
--   update_appointment_status(…, p_closed_on)             takes it with Sold Account (today when not given; not ahead of today)
--   client_sales()                                         the Sale Pipeline dates a sale by it (else, as before, by
--                                                          the day it was entered)
--
-- Safe to run again.

alter table public.appointments add column if not exists sold_on date;
alter table public.appointment_updates add column if not exists closed_on date;

do $$
declare
  def text;
  a text;
begin
  -- update_appointment_status(): one more argument, the date closed.
  if to_regprocedure('public.update_appointment_status(bigint,text,text,numeric,jsonb,date)') is null then
    select pg_get_functiondef('public.update_appointment_status(bigint,text,text,numeric,jsonb)'::regprocedure) into def;
    if position('p_sold_lines jsonb DEFAULT NULL::jsonb)' in def) = 0
       or position('written_premium = case when p_status = ''sold'' then v_total else null end' in def) = 0
       or position('sold_lines, total_premium, created_by)' in def) = 0
       or position('case when p_status = ''sold'' then v_lines end, v_total, v_me.id)' in def) = 0
       or position('''Total premium $'' || to_char(v_total, ''FM999,999,999,990.00'') end,' in def) = 0
       or position('  v_prev := public.appointment_update_status(' in def) = 0 then
      raise warning 'date closed: update_appointment_status() not as expected; not changed';
    else
      def := replace(def, 'p_sold_lines jsonb DEFAULT NULL::jsonb)', 'p_sold_lines jsonb DEFAULT NULL::jsonb, p_closed_on date DEFAULT NULL::date)');
      -- The day closed: today when not given, not ahead of today, nor before 2000. Today is the client's own (their
      -- computer's), which late in the evening can be the business's tomorrow: a day's leeway.
      def := replace(def, '  v_prev := public.appointment_update_status(',
        E'  if p_status = ''sold'' and p_closed_on is not null\n'
        || E'     and (p_closed_on > (now() at time zone public.business_tz())::date + 1 or p_closed_on < date ''2000-01-01'') then\n'
        || E'    raise exception ''The date closed can''''t be after today'' using errcode = ''22023'';\n'
        || E'  end if;\n\n'
        || '  v_prev := public.appointment_update_status(');
      def := replace(def, 'written_premium = case when p_status = ''sold'' then v_total else null end',
        'written_premium = case when p_status = ''sold'' then v_total else null end,'
        || E'\n    sold_on = case when p_status = ''sold'' then coalesce(p_closed_on, (now() at time zone public.business_tz())::date) end');
      def := replace(def, 'sold_lines, total_premium, created_by)', 'sold_lines, total_premium, closed_on, created_by)');
      def := replace(def, 'case when p_status = ''sold'' then v_lines end, v_total, v_me.id)',
        'case when p_status = ''sold'' then v_lines end, v_total,'
        || E'\n    case when p_status = ''sold'' then coalesce(p_closed_on, (now() at time zone public.business_tz())::date) end, v_me.id)');
      def := replace(def, '''Total premium $'' || to_char(v_total, ''FM999,999,999,990.00'') end,',
        '''Total premium $'' || to_char(v_total, ''FM999,999,999,990.00'') end,'
        || E'\n        case when p_status = ''sold'' then ''Closed '' || to_char(coalesce(p_closed_on, (now() at time zone public.business_tz())::date), ''FMMM/FMDD/YYYY'') end,');
      execute def;
      drop function public.update_appointment_status(bigint, text, text, numeric, jsonb);
    end if;
  end if;

  -- client_sales(): a sale on the day it closed.
  select pg_get_functiondef('public.client_sales(bigint,bigint)'::regprocedure) into def;
  a := '(ap.client_result_at at time zone z.tz)::date as at';
  if position('ap.sold_on' in def) = 0 then
    if position(a in def) = 0 then
      raise warning 'date closed: client_sales() not as expected; the pipeline still dates a sale by when it was entered';
    else
      execute replace(def, a, 'coalesce(ap.sold_on, (ap.client_result_at at time zone z.tz)::date) as at');
    end if;
  end if;
end $$;

revoke all on function public.update_appointment_status(bigint, text, text, numeric, jsonb, date) from public, anon;
grant execute on function public.update_appointment_status(bigint, text, text, numeric, jsonb, date) to authenticated;

-- ==============================================================================================================
-- 20270503100000_update_subject_client.sql
-- ==============================================================================================================

-- Appointment update notices name the client after the business (Sean, Dec 2026: "can you have the subject line list
-- the name of the client after the name of the business so we know who it's for? This one would be Elite Group -
-- Dark Insurance").
--
--   mark_appointments_not_updated()   "Not updated by the due date · Elite Group, Inc. - Dark Insurance Agency"
--   update_appointment_status()       "Appointment update: Sold Account · Elite Group, Inc. - Dark Insurance Agency"
--
-- Safe to run again.

do $$
declare
  def text;
  fn  regprocedure;
  a   text := 'coalesce(r.company_name, ''an appointment''), 160)';
  b   text := 'coalesce(l.company_name, ''an appointment''), 160)';
begin
  select pg_get_functiondef('public.mark_appointments_not_updated()'::regprocedure) into def;
  if position('from public.companies c where c.id = r.company_id' in def) = 0 then
    if position(a in def) = 0 then
      raise warning 'update subject: mark_appointments_not_updated() not as expected; its subject stays as it was';
    else
      execute replace(def, a, 'coalesce(r.company_name, ''an appointment'')'
        || ' || coalesce('' - '' || (select c.name from public.companies c where c.id = r.company_id), ''''), 160)');
    end if;
  end if;

  -- With the date closed (20270502100000), or before it.
  fn := coalesce(to_regprocedure('public.update_appointment_status(bigint,text,text,numeric,jsonb,date)'),
                 to_regprocedure('public.update_appointment_status(bigint,text,text,numeric,jsonb)'));
  select pg_get_functiondef(fn) into def;
  if position('from public.companies c where c.id = v_company' in def) = 0 then
    if position(b in def) = 0 then
      raise warning 'update subject: update_appointment_status() not as expected; its subject stays as it was';
    else
      execute replace(def, b, 'coalesce(l.company_name, ''an appointment'')'
        || ' || coalesce('' - '' || (select c.name from public.companies c where c.id = v_company), ''''), 160)');
    end if;
  end if;
end $$;

-- ==============================================================================================================
-- 20270504100000_reports_dev_date_sic.sql
-- ==============================================================================================================

-- Reports (Sean, Dec 2026): a client's leads by the month they were developed, not the month their project was
-- imported, and their leads by 2-digit SIC group (Top Business Classes). Safe to run twice.
CREATE OR REPLACE FUNCTION public.report_stats()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with z as (
    select public.business_tz() as tz
  ), l as (
    select state, status_id, result_id, sic_code,
           -- The month it was developed (Sean, Dec 2026: an imported project's leads all fell in the month it was
           -- imported): the old system's QA_DATE_DBDV (a day, kept as midnight UTC), else when it was developed here,
           -- else its lead date.
           coalesce(to_char(qa_date_dbdv at time zone 'UTC', 'YYYY-MM'),
                    to_char(coalesce(promoted_at, lead_date, created_at) at time zone z.tz, 'YYYY-MM')) as ym
      from public.leads, z
  ), a as (
    select status_id, to_char(appt_date, 'YYYY-MM') as ym from public.appointments where invalid_at is null
  ), f as (
    select rating, to_char(created_at at time zone z.tz, 'YYYY-MM') as ym from public.feedback, z where rating is not null
  ), months as (
    select i, date_trunc('month', now() at time zone z.tz) - (i * interval '1 month') as m
      from generate_series(0, 5) as i, z
  ), by_month as materialized (
    -- Each month's leads, appointments and ratings counted once (each month went through every name again).
    select ym, sum(leads)::bigint as leads, sum(appts)::bigint as appts, round(sum(rating_sum) / nullif(sum(ratings), 0), 1) as rating
      from (select ym, 1 as leads, 0 as appts, 0::numeric as rating_sum, 0 as ratings from l
            union all select ym, 0, 1, 0, 0 from a
            union all select ym, 0, 0, rating, 1 from f) x
     group by ym
  )
  select jsonb_build_object(
    'leads',          (select count(*) from l),
    'appts',          (select count(*) from a),
    'projects',       (select count(*) from public.projects),
    'held',           (select count(*) from a join public.appointment_statuses s on s.id = a.status_id where s.name = 'Held'),
    'ratings',        (select jsonb_build_object('count', count(rating), 'avg', coalesce(avg(rating), 0)) from f),
    -- Where the names stand, by call result (by name: the two stages share some).
    'by_status',      (select coalesce(jsonb_object_agg(c.name, c.n), '{}'::jsonb)
                         from (select r.name, count(*) as n from l join public.call_results r on r.id = l.result_id group by r.name) c),
    -- The same, each stage's results apart: { "APPT": {name: n}, "DBDV": {name: n} }.
    'by_result',      (select coalesce(jsonb_object_agg(t.project_type, t.results), '{}'::jsonb)
                         from (select c.project_type, jsonb_object_agg(c.name, c.n) as results
                                 from (select r.project_type, r.name, count(*) as n
                                         from l join public.call_results r on r.id = l.result_id
                                        group by r.project_type, r.name) c
                                group by c.project_type) t),
    'by_state',       (select coalesce(jsonb_agg(jsonb_build_array(t.state, t.n) order by t.n desc, t.state), '[]'::jsonb)
                         from (select state, count(*) as n from l where state is not null group by state order by n desc, state limit 8) t),
    -- Top Business Classes (Sean, Dec 2026): [[2-digit SIC group, count], ...], the top eight, most first.
    'by_sic_group',   (select coalesce(jsonb_agg(jsonb_build_array(t.grp, t.n) order by t.n desc, t.grp), '[]'::jsonb)
                         from (select left(sic_code, 2) as grp, count(*) as n from l where sic_code ~ '^[0-9]{2}'
                                group by 1 order by n desc, grp limit 8) t),
    'appt_by_status', (select coalesce(jsonb_object_agg(s.name, c.n), '{}'::jsonb)
                         from (select status_id, count(*) as n from a group by status_id) c
                         join public.appointment_statuses s on s.id = c.status_id),
    'months',         (select jsonb_agg(jsonb_build_object(
                          'key',    to_char(m.m, 'YYYY-MM'),
                          'label',  to_char(m.m, 'Mon'),
                          'leads',  coalesce(bm.leads, 0),
                          'appts',  coalesce(bm.appts, 0),
                          'rating', bm.rating
                        ) order by m.i desc) from months m left join by_month bm on bm.ym = to_char(m.m, 'YYYY-MM'))
  );
$function$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270505100000_show_rate_past.sql
-- ==============================================================================================================

-- Reports' Show Rate (Sean, Dec 2026): held out of the appointments already past, not out of every one set (upcoming
-- ones made it read low). report_stats() also gives 'past', those appointments. Safe to run twice.
CREATE OR REPLACE FUNCTION public.report_stats()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with z as (
    select public.business_tz() as tz
  ), l as (
    select state, status_id, result_id, sic_code,
           -- The month it was developed (Sean, Dec 2026: an imported project's leads all fell in the month it was
           -- imported): the old system's QA_DATE_DBDV (a day, kept as midnight UTC), else when it was developed here,
           -- else its lead date.
           coalesce(to_char(qa_date_dbdv at time zone 'UTC', 'YYYY-MM'),
                    to_char(coalesce(promoted_at, lead_date, created_at) at time zone z.tz, 'YYYY-MM')) as ym
      from public.leads, z
  ), a as (
    select status_id, appt_date, to_char(appt_date, 'YYYY-MM') as ym from public.appointments where invalid_at is null
  ), f as (
    select rating, to_char(created_at at time zone z.tz, 'YYYY-MM') as ym from public.feedback, z where rating is not null
  ), months as (
    select i, date_trunc('month', now() at time zone z.tz) - (i * interval '1 month') as m
      from generate_series(0, 5) as i, z
  ), by_month as materialized (
    -- Each month's leads, appointments and ratings counted once (each month went through every name again).
    select ym, sum(leads)::bigint as leads, sum(appts)::bigint as appts, round(sum(rating_sum) / nullif(sum(ratings), 0), 1) as rating
      from (select ym, 1 as leads, 0 as appts, 0::numeric as rating_sum, 0 as ratings from l
            union all select ym, 0, 1, 0, 0 from a
            union all select ym, 0, 0, rating, 1 from f) x
     group by ym
  )
  select jsonb_build_object(
    'leads',          (select count(*) from l),
    'appts',          (select count(*) from a),
    'projects',       (select count(*) from public.projects),
    -- Show rate (Sean, Dec 2026): the appointments held of those whose day has come, none still ahead.
    'held',           (select count(*) from a join public.appointment_statuses s on s.id = a.status_id
                        where s.name = 'Held' and a.appt_date < public.business_today()),
    'past',           (select count(*) from a where a.appt_date < public.business_today()),
    'ratings',        (select jsonb_build_object('count', count(rating), 'avg', coalesce(avg(rating), 0)) from f),
    -- Where the names stand, by call result (by name: the two stages share some).
    'by_status',      (select coalesce(jsonb_object_agg(c.name, c.n), '{}'::jsonb)
                         from (select r.name, count(*) as n from l join public.call_results r on r.id = l.result_id group by r.name) c),
    -- The same, each stage's results apart: { "APPT": {name: n}, "DBDV": {name: n} }.
    'by_result',      (select coalesce(jsonb_object_agg(t.project_type, t.results), '{}'::jsonb)
                         from (select c.project_type, jsonb_object_agg(c.name, c.n) as results
                                 from (select r.project_type, r.name, count(*) as n
                                         from l join public.call_results r on r.id = l.result_id
                                        group by r.project_type, r.name) c
                                group by c.project_type) t),
    'by_state',       (select coalesce(jsonb_agg(jsonb_build_array(t.state, t.n) order by t.n desc, t.state), '[]'::jsonb)
                         from (select state, count(*) as n from l where state is not null group by state order by n desc, state limit 8) t),
    -- Top Business Classes (Sean, Dec 2026): [[2-digit SIC group, count], ...], the top eight, most first.
    'by_sic_group',   (select coalesce(jsonb_agg(jsonb_build_array(t.grp, t.n) order by t.n desc, t.grp), '[]'::jsonb)
                         from (select left(sic_code, 2) as grp, count(*) as n from l where sic_code ~ '^[0-9]{2}'
                                group by 1 order by n desc, grp limit 8) t),
    'appt_by_status', (select coalesce(jsonb_object_agg(s.name, c.n), '{}'::jsonb)
                         from (select status_id, count(*) as n from a group by status_id) c
                         join public.appointment_statuses s on s.id = c.status_id),
    'months',         (select jsonb_agg(jsonb_build_object(
                          'key',    to_char(m.m, 'YYYY-MM'),
                          'label',  to_char(m.m, 'Mon'),
                          'leads',  coalesce(bm.leads, 0),
                          'appts',  coalesce(bm.appts, 0),
                          'rating', bm.rating
                        ) order by m.i desc) from months m left join by_month bm on bm.ym = to_char(m.m, 'YYYY-MM'))
  );
$function$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270506100000_client_feedback.sql
-- ==============================================================================================================

-- Client Feedback that works (Sean, Dec 2026: "I don't see anything that is interactive to use"): a client leaves a
-- star rating, a topic and a comment from their Client Feedback page; administrators are told, and mark each one in
-- review, resolved or closed. Looking ahead (Sean: "we can use certain feedback/ratings to promote to our new
-- website"): the client says whether it may be shared, and administrators pick the ones for the website.
-- Safe to run twice.

-- The client it came from (a client's own feedback is about their account, not one lead), whether the client allows
-- it to be shared publicly, and an administrator's pick for the website (only among those allowed).
alter table public.feedback add column if not exists company_id bigint references public.companies(id) on delete set null;
alter table public.feedback add column if not exists share_ok boolean not null default false;
alter table public.feedback add column if not exists featured boolean not null default false;
create index if not exists feedback_company on public.feedback (company_id);
alter table public.feedback drop constraint if exists feedback_featured_shared;
alter table public.feedback add constraint feedback_featured_shared check (not featured or share_ok);

-- Feedback from before: its lead's client.
update public.feedback f set company_id = p.company_id
  from public.leads l join public.projects p on p.id = l.project_id
 where l.id = f.lead_id and f.company_id is null;

-- A client's feedback is theirs: their account, their company, Open, now; and the name they go by when none is given.
CREATE OR REPLACE FUNCTION public.tg_feedback_client_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if current_user = 'authenticated' and not public.is_staff() then
    new.created_at   := now();
    new.fb_status_id := (select id from public.fb_statuses where name = 'Open');
    new.user_id      := public.app_user_id();
    new.company_id   := public.app_company_id();
    new.featured     := false;
    new.submitted_by := coalesce(nullif(btrim(new.submitted_by), ''),
                          (select nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), '') from public.users u where u.id = new.user_id));
  end if;
  if new.company_id is null and new.lead_id is not null then
    new.company_id := (select p.company_id from public.leads l join public.projects p on p.id = l.project_id where l.id = new.lead_id);
  end if;
  return new;
end $function$;

-- Administrators are told whose it is: the client it came from.
CREATE OR REPLACE FUNCTION public.tg_notify_feedback()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_company text;
  v_company_id bigint := new.company_id;
  v_admins bigint[] := array(select id from public.users where role = 'admin');
  v_title text;
  v_body text;
begin
  if v_company_id is null then
    select p.company_id into v_company_id from public.leads l join public.projects p on p.id = l.project_id where l.id = new.lead_id;
  end if;
  select co.name into v_company from public.companies co where co.id = v_company_id;
  v_title := 'New client feedback' || coalesce(' from ' || v_company, '');
  v_body := concat_ws(' · ', case when new.rating is not null then repeat('★', new.rating) || repeat('☆', 5 - new.rating) end, left(new.content, 140));
  perform public.notify_users(v_admins, 'feedback', v_title, v_body, '/feedback', 'feedback_new', null, null, v_company_id);
  perform public.notify_client_watchers(v_company_id, 'feedback', v_title, v_body, '/feedback', v_admins);
  return null;
end $function$;

-- A client reads their own company's feedback (theirs and their colleagues'), as well as that on their leads.
drop policy if exists feedback_read on public.feedback;
create policy feedback_read on public.feedback for select to authenticated
  using ((select public.is_staff())
         or (company_id is not null and company_id = (select public.app_company_id()))
         or lead_id in (select l.id from public.leads l where l.project_id in (select public.client_project_ids())));

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270507100000_imported_appts_set_date.sql
-- ==============================================================================================================

-- Imported appointments dated by when the old system set them, not the day they were imported (Sean, Dec 2026:
-- Projects' Appointments Set "is showing the appts for when I loaded the project"). An appointment the import dated
-- with its own day (its set date is the lead's import date to the instant) takes the old system's appointment set
-- date (QA_DATE_APPT, kept on the lead as a day), else the set date the import kept on the lead, else the day the
-- lead was developed (QA_DATE_DBDV): at noon in Arizona, as the import dates a day. One with none of those keeps
-- the import's day. Safe to run twice: one put right no longer matches its import date.
update public.appointments a
   set appt_create_date = coalesce(
         ((l.qa_date_appt at time zone 'UTC')::date + time '19:00') at time zone 'UTC',
         l.appt_created_date,
         ((l.qa_date_dbdv at time zone 'UTC')::date + time '19:00') at time zone 'UTC')
  from public.leads l
 where l.id = a.lead_id
   and l.import_date is not null
   and a.appt_create_date = l.import_date
   and coalesce(l.qa_date_appt, l.appt_created_date, l.qa_date_dbdv) is not null
   and l.appt_created_date is distinct from l.import_date;

-- ==============================================================================================================
-- 20270508100000_reports_developed_leads.sql
-- ==============================================================================================================

-- Reports' Leads Delivered (Sean, Dec 2026: "still put almost all of the leads as developed in Dec"): only the leads
-- developed (at the appointment stage), by the month developed, not every name on the lists; a DB dev name not yet
-- developed has no developed date, so all of them fell in the month their list was loaded. report_stats() also gives
-- 'names', every name, as 'leads' was. Safe to run twice.
CREATE OR REPLACE FUNCTION public.report_stats()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with z as (
    select public.business_tz() as tz
  ), l as (
    select state, status_id, result_id, sic_code,
           -- Delivered (Sean, Dec 2026): a lead developed, at the appointment stage; a DB dev name still being called
           -- isn't one (BTC's ~5,500 undeveloped names all counted, in the month their list was loaded).
           stage = 'appt' as delivered,
           -- The month it was developed (Sean, Dec 2026: an imported project's leads all fell in the month it was
           -- imported): the old system's QA_DATE_DBDV (a day, kept as midnight UTC), else when it was developed here,
           -- else its lead date.
           coalesce(to_char(qa_date_dbdv at time zone 'UTC', 'YYYY-MM'),
                    to_char(coalesce(promoted_at, lead_date, created_at) at time zone z.tz, 'YYYY-MM')) as ym
      from public.leads, z
  ), a as (
    select status_id, appt_date, to_char(appt_date, 'YYYY-MM') as ym from public.appointments where invalid_at is null
  ), f as (
    select rating, to_char(created_at at time zone z.tz, 'YYYY-MM') as ym from public.feedback, z where rating is not null
  ), months as (
    select i, date_trunc('month', now() at time zone z.tz) - (i * interval '1 month') as m
      from generate_series(0, 5) as i, z
  ), by_month as materialized (
    -- Each month's leads, appointments and ratings counted once (each month went through every name again).
    select ym, sum(leads)::bigint as leads, sum(appts)::bigint as appts, round(sum(rating_sum) / nullif(sum(ratings), 0), 1) as rating
      from (select ym, case when delivered then 1 else 0 end as leads, 0 as appts, 0::numeric as rating_sum, 0 as ratings from l
            union all select ym, 0, 1, 0, 0 from a
            union all select ym, 0, 0, rating, 1 from f) x
     group by ym
  )
  select jsonb_build_object(
    'leads',          (select count(*) from l where delivered),
    -- Every name on the lists, developed or not (an agent's share of the book).
    'names',          (select count(*) from l),
    'appts',          (select count(*) from a),
    'projects',       (select count(*) from public.projects),
    -- Show rate (Sean, Dec 2026): the appointments held of those whose day has come, none still ahead.
    'held',           (select count(*) from a join public.appointment_statuses s on s.id = a.status_id
                        where s.name = 'Held' and a.appt_date < public.business_today()),
    'past',           (select count(*) from a where a.appt_date < public.business_today()),
    'ratings',        (select jsonb_build_object('count', count(rating), 'avg', coalesce(avg(rating), 0)) from f),
    -- Where the names stand, by call result (by name: the two stages share some).
    'by_status',      (select coalesce(jsonb_object_agg(c.name, c.n), '{}'::jsonb)
                         from (select r.name, count(*) as n from l join public.call_results r on r.id = l.result_id group by r.name) c),
    -- The same, each stage's results apart: { "APPT": {name: n}, "DBDV": {name: n} }.
    'by_result',      (select coalesce(jsonb_object_agg(t.project_type, t.results), '{}'::jsonb)
                         from (select c.project_type, jsonb_object_agg(c.name, c.n) as results
                                 from (select r.project_type, r.name, count(*) as n
                                         from l join public.call_results r on r.id = l.result_id
                                        group by r.project_type, r.name) c
                                group by c.project_type) t),
    'by_state',       (select coalesce(jsonb_agg(jsonb_build_array(t.state, t.n) order by t.n desc, t.state), '[]'::jsonb)
                         from (select state, count(*) as n from l where state is not null group by state order by n desc, state limit 8) t),
    -- Top Business Classes (Sean, Dec 2026): [[2-digit SIC group, count], ...], the top eight, most first.
    'by_sic_group',   (select coalesce(jsonb_agg(jsonb_build_array(t.grp, t.n) order by t.n desc, t.grp), '[]'::jsonb)
                         from (select left(sic_code, 2) as grp, count(*) as n from l where sic_code ~ '^[0-9]{2}'
                                group by 1 order by n desc, grp limit 8) t),
    'appt_by_status', (select coalesce(jsonb_object_agg(s.name, c.n), '{}'::jsonb)
                         from (select status_id, count(*) as n from a group by status_id) c
                         join public.appointment_statuses s on s.id = c.status_id),
    'months',         (select jsonb_agg(jsonb_build_object(
                          'key',    to_char(m.m, 'YYYY-MM'),
                          'label',  to_char(m.m, 'Mon'),
                          'leads',  coalesce(bm.leads, 0),
                          'appts',  coalesce(bm.appts, 0),
                          'rating', bm.rating
                        ) order by m.i desc) from months m left join by_month bm on bm.ym = to_char(m.m, 'YYYY-MM'))
  );
$function$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270509100000_sale_pipeline_range.sql
-- ==============================================================================================================

-- The Sale Pipeline over a range of days (Sean, Dec 2026: "add a custom range filter for this - it currently only shows
-- the current year and no way to change it … the full year (eg, July to July) … or year to date since they started with
-- us going back several years").
--
--   client_sales(company, project, from, to)   the pipeline from `from` to `to` (to: today when null): premium written
--                                               on sales closed in those days, a month at a time from from's month to
--                                               to's (at most 120). Also { ranged, end, count }.
--   client_sales(company, project)              as before (twelve months from the campaign's start month, moved on by
--                                               whole years until they hold today), now through the one above.
--
-- The two-argument one stays (a wrapper) so that 20270502100000, run again, still finds it. Safe to run twice.

-- A sale's date closed (20270502100000's column): here too, so this runs on its own, before or after that one.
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
  ), s0 as (
    select coalesce(date_trunc('month', (select min(start_date) from p))::date, date_trunc('year', z.today)::date) as first, z.today from z
  ), s as (
    -- No range: from the campaign's start month, moved on by whole years until it holds today (a start still ahead
    -- stays where it is). A range: from its first day's month.
    select case when p_from is not null then date_trunc('month', p_from)::date
                else (first + make_interval(years => greatest(0, floor(((extract(year from today) - extract(year from first)) * 12
                       + extract(month from today) - extract(month from first)) / 12)::int)))::date end as first,
           today from s0
  ), r0 as (
    -- The days whose sales count: a range's own; else the twelve months.
    select s.first, s.today, coalesce(p_from, s.first) as d_from,
           case when p_from is not null then coalesce(p_to, s.today) else (s.first + interval '12 months')::date - 1 end as d_to
      from s
  ), r as (
    select r0.*, least(120, greatest(1, ((extract(year from d_to) - extract(year from first)) * 12
             + extract(month from d_to) - extract(month from first))::int + 1)) as n
      from r0
  ), a as (
    select public.appointment_update_status(ap.client_result, ap.appt_date, ap.appt_time) as result,
           ap.quoted_premium, ap.written_premium, coalesce(ap.sold_on, (ap.client_result_at at time zone z.tz)::date) as at
      from public.appointments ap, z
     where coalesce(ap.project_id, ap.set_project_id) in (select id from p)
       and ap.deleted_at is null and ap.invalid_at is null and coalesce(ap.qa_status, 'passed') = 'passed'
  ), sold as (
    select a.written_premium, a.at from a, r where a.result = 'sold' and a.at between r.d_from and r.d_to
  )
  select jsonb_build_object(
    'year', (select extract(year from first)::int from r),
    'start', (select d_from from r),
    'end', (select d_to from r),
    'ranged', p_from is not null,
    'count', (select n from r),
    'started', (select min(start_date) from p),
    'written', (select coalesce(sum(written_premium), 0) from sold),
    'pipe', (select coalesce(sum(quoted_premium), 0) from a where result = 'valid_quoting'),
    'goal', (select g.premium_goal from public.client_goals g, co, r where g.company_id = co.id and g.year = extract(year from r.first)::int),
    'sold', (select count(*) from a where result = 'sold'),
    'considered', (select count(*) from a where result in ('valid', 'valid_quoting', 'valid_not_quoting', 'quoted_not_sold', 'sold')),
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

-- ==============================================================================================================
-- 20270510100000_training_videos.sql
-- ==============================================================================================================

-- Training (Sean, Dec 2026: "short videos that are archived by category available in the system - a place they can go
-- to watch how to use different features like a FAQ or training section… easy for new hires and clients that bring on
-- new agents"): how-to videos by category, each for the roles it's made for. Administrators add, change and remove them.
--
--   training_videos          a video: title, category, summary, who it's for (client, manager, agent), its file and
--                            thumbnail in storage, its length, its place in the list (categories in the order of
--                            their first video), and whether it's shown yet (a hidden one: administrators only)
--   training_reorder(items)  an administrator's new order, dragged into place: [{ id, category }] first to last
--   storage 'training'       videos/<uuid>/<name> and thumbs/<uuid>/<name>; private, 50 MB a file
--
-- Safe to run more than once.

create table if not exists public.training_videos (
  id             bigint generated always as identity primary key,
  title          text not null check (length(btrim(title)) between 1 and 120),
  category       text not null check (length(btrim(category)) between 1 and 60),
  summary        text check (summary is null or length(summary) <= 2000),
  audiences      text[] not null default array['client']::text[]
                 check (cardinality(audiences) >= 1 and audiences <@ array['client', 'manager', 'agent']::text[]),
  video_path     text not null,
  thumbnail_path text,
  seconds        integer check (seconds is null or seconds >= 0),
  sort_order     integer not null default 0,
  created_by     bigint references public.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.training_videos add column if not exists published boolean not null default true;
drop index if exists public.training_videos_category;
create index if not exists training_videos_order on public.training_videos (sort_order, id);

alter table public.training_videos enable row level security;
grant select, insert, update, delete on public.training_videos to authenticated;
-- Scripts (scripts/upload-training.mjs) use the service role.
grant all on public.training_videos to service_role;
revoke all on public.training_videos from anon;

-- Seen by the roles it's for once it's shown; administrators see every one.
drop policy if exists training_videos_read on public.training_videos;
create policy training_videos_read on public.training_videos for select to authenticated
  using (public.is_admin() or (published and public.app_role() = any (audiences)));
drop policy if exists training_videos_write on public.training_videos;
create policy training_videos_write on public.training_videos for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create or replace function public.training_videos_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then new.created_by := coalesce(new.created_by, public.app_user_id()); end if;
  return new;
end $$;
drop trigger if exists training_videos_touch on public.training_videos;
create trigger training_videos_touch before insert or update on public.training_videos
  for each row execute function public.training_videos_touch();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('training', 'training', false, 52428800, array['video/mp4', 'video/webm', 'image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

/** Whether a file in 'training' is the signed-in person's to see: a video's or thumbnail of one they're shown. */
create or replace function public.training_file_visible(p_path text)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.training_videos v
     where (v.video_path = p_path or v.thumbnail_path = p_path) and v.published and public.app_role() = any (v.audiences))
$$;
revoke execute on function public.training_file_visible(text) from public, anon;
grant execute on function public.training_file_visible(text) to authenticated;

drop policy if exists training_files_read on storage.objects;
create policy training_files_read on storage.objects for select to authenticated
  using (bucket_id = 'training' and public.training_file_visible(name));
drop policy if exists training_files_insert on storage.objects;
create policy training_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'training' and public.is_admin());
drop policy if exists training_files_update on storage.objects;
create policy training_files_update on storage.objects for update to authenticated
  using (bucket_id = 'training' and public.is_admin());
drop policy if exists training_files_delete on storage.objects;
create policy training_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'training' and public.is_admin());

/**
 * An administrator's new order (Sean, Dec 2026: dragged into place): `p_items` [{ id, category }], first to last.
 * Each video takes its place, and the category it was dropped in (or renamed to). Returns how many moved.
 */
create or replace function public.training_reorder(p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can arrange the training videos' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'The order is a list of videos' using errcode = '22023';
  end if;
  update public.training_videos v
     set sort_order = e.ord::integer * 10,
         category = coalesce(nullif(btrim(e.item ->> 'category'), ''), v.category)
    from jsonb_array_elements(p_items) with ordinality as e(item, ord)
   where v.id = (e.item ->> 'id')::bigint;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.training_reorder(jsonb) from public, anon;
grant execute on function public.training_reorder(jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270511100000_appt_reply_cancel_c.sql
-- ==============================================================================================================

-- Appointment reminder texts (Sean, Dec 2026: "reply Y to confirm, R for need to reschedule, or C for cancel"): a
-- cancel is C now. A reply of C is kept as C (an N, the letter the first reminders asked for, is read as C too; the
-- N kept on older reminders stays). A reminder template saved in Settings that still says "N to cancel" says
-- "C to cancel".
--
-- Safe to run more than once.

alter table public.appointment_texts drop constraint if exists appointment_texts_reply_check;
alter table public.appointment_texts add constraint appointment_texts_reply_check check (reply in ('Y', 'N', 'R', 'C'));

update public.app_settings
   set value = jsonb_set(value, '{body}', to_jsonb(regexp_replace(value ->> 'body', '\mN to cancel', 'C to cancel', 'g')))
 where key = 'appt_texts'
   and value ->> 'body' ~ '\mN to cancel';

-- ==============================================================================================================
-- 20270512100000_training_streaming.sql
-- ==============================================================================================================

-- Training videos streamed (Dec 2026: the single MP4 was slow to start and heavy on a slow connection): each video
-- also kept as HLS, short pieces at 480p, 720p and 1080p, so the player starts at once and picks the size the
-- connection and the screen can take.
--
--   training_videos.stream_path   streams/<uuid>/master.m3u8, beside it each size's list (480.m3u8…) and its
--                                 pieces (480_000.ts…); null until scripts/stream-training.mjs has made them (the
--                                 MP4 plays meanwhile)
--   storage 'training'            takes the lists and pieces too
--
-- Safe to run more than once.

alter table public.training_videos add column if not exists stream_path text
  check (stream_path is null or stream_path ~ '^streams/[0-9a-f-]{36}/master\.m3u8$');

update storage.buckets
   set allowed_mime_types = (select array_agg(distinct t order by t)
                               from unnest(coalesce(allowed_mime_types, '{}') || array['application/vnd.apple.mpegurl', 'video/mp2t']) t)
 where id = 'training';

/** Whether a file in 'training' is the signed-in person's to see: a video's, its thumbnail's or its stream's. */
create or replace function public.training_file_visible(p_path text)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.training_videos v
     where (v.video_path = p_path or v.thumbnail_path = p_path
            or (v.stream_path is not null and left(p_path, length(v.stream_path) - length('master.m3u8')) = left(v.stream_path, length(v.stream_path) - length('master.m3u8'))))
       and v.published and public.app_role() = any (v.audiences))
$$;
revoke execute on function public.training_file_visible(text) from public, anon;
grant execute on function public.training_file_visible(text) to authenticated;

-- ==============================================================================================================
-- 20270513100000_sale_date_closed_fix.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270514100000_my_calendar_sync.sql
-- ==============================================================================================================

-- ---------------------------------------------------------------------------
-- Lighthouse CRM — a manager's or administrator's own calendar, synced with
-- Outlook (Sean, Dec 2026: "setting up calendar sync for managers & admins
-- for their main lighthouse calendar … some might only want outlook to
-- Lighthouse and some might want both"). Each way is turned on by itself:
--
--   Outlook → Lighthouse   personal_calendar_feeds: the private link to their
--                          own calendar (Google, Outlook or iCloud), read by
--                          the server; personal_busy: when they are busy on
--                          it, and nothing else, shown on their main calendar.
--                          Theirs alone: nobody else reads either, an
--                          administrator included.
--   Lighthouse → Outlook   calendar_subscriptions: a private link
--                          (app/api/calendar-feed/[token]) their calendar
--                          subscribes to: the appointments they set or follow
--                          up, and their call-back reminders. A new link ends
--                          the old one; stopping ends it.
--
-- Safe to run more than once.
-- ---------------------------------------------------------------------------

create table if not exists public.personal_calendar_feeds (
  id              bigint generated always as identity primary key,
  user_id         bigint not null unique references public.users(id) on delete cascade,
  url             text not null check (url ~ '^https://' and length(url) <= 1000),
  provider        text not null check (length(provider) <= 40),
  busy_count      int not null default 0,
  last_synced_at  timestamptz,
  last_error      text check (length(last_error) <= 300),
  created_at      timestamptz not null default now()
);

create table if not exists public.personal_busy (
  id          bigint generated always as identity primary key,
  feed_id     bigint not null references public.personal_calendar_feeds(id) on delete cascade,
  user_id     bigint not null references public.users(id) on delete cascade,
  starts_on   date not null,
  ends_on     date not null,
  start_time  time,
  end_time    time,
  check (ends_on >= starts_on and ends_on - starts_on <= 366),
  check ((start_time is null and end_time is null) or (start_time is not null and end_time is not null and end_time > start_time))
);
create index if not exists personal_busy_user on public.personal_busy (user_id, starts_on, ends_on);
create index if not exists personal_busy_feed on public.personal_busy (feed_id);

create table if not exists public.calendar_subscriptions (
  user_id          bigint primary key references public.users(id) on delete cascade,
  token            text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
                     check (token ~ '^[0-9a-f]{64}$'),
  created_at       timestamptz not null default now(),
  last_fetched_at  timestamptz
);

-- Kept as their own: whoever signed in is its owner, and a subscription's link is always made here, never given.
create or replace function public.tg_personal_calendar_own()
returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' then
    new.user_id := public.app_user_id();
    if tg_table_name = 'calendar_subscriptions' then
      new.token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      new.created_at := now();
      new.last_fetched_at := null;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists personal_calendar_feeds_own on public.personal_calendar_feeds;
create trigger personal_calendar_feeds_own before insert or update on public.personal_calendar_feeds
  for each row execute function public.tg_personal_calendar_own();
drop trigger if exists calendar_subscriptions_own on public.calendar_subscriptions;
create trigger calendar_subscriptions_own before insert or update on public.calendar_subscriptions
  for each row execute function public.tg_personal_calendar_own();

alter table public.personal_calendar_feeds enable row level security;
alter table public.personal_busy enable row level security;
alter table public.calendar_subscriptions enable row level security;

-- One's own, and staff only (managers, administrators, agents): clients connect to a project's calendar instead.
drop policy if exists personal_calendar_feeds_own on public.personal_calendar_feeds;
create policy personal_calendar_feeds_own on public.personal_calendar_feeds
  for all to authenticated
  using (user_id = (select public.app_user_id()))
  with check (user_id = (select public.app_user_id()) and (select public.is_staff()));
drop policy if exists personal_busy_own on public.personal_busy;
create policy personal_busy_own on public.personal_busy
  for select to authenticated
  using (user_id = (select public.app_user_id()));
drop policy if exists calendar_subscriptions_own on public.calendar_subscriptions;
create policy calendar_subscriptions_own on public.calendar_subscriptions
  for all to authenticated
  using (user_id = (select public.app_user_id()))
  with check (user_id = (select public.app_user_id()) and (select public.is_staff()));

do $$
declare t text;
begin
  foreach t in array array['personal_calendar_feeds', 'personal_busy', 'calendar_subscriptions'] loop
    execute format('drop policy if exists mfa_required on public.%I', t);
    execute format('create policy mfa_required on public.%I as restrictive for all to authenticated
      using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()))', t);
    execute format('drop policy if exists active_account_required on public.%I', t);
    execute format('create policy active_account_required on public.%I as restrictive for all to authenticated
      using ((select public.app_user_id()) is not null) with check ((select public.app_user_id()) is not null)', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant select, insert, update, delete on public.personal_calendar_feeds to authenticated;
-- The busy times are the server's to write (the service role): read here, never changed.
revoke insert, update, delete on public.personal_busy from authenticated;
grant select on public.personal_busy to authenticated;
grant select, insert, delete on public.calendar_subscriptions to authenticated;
revoke update on public.calendar_subscriptions from authenticated;

-- The subscribe link is read by the server (the service role), with no one signed in: it reads the call-back
-- reminders of the link's owner, which it couldn't before.
grant select on public.reminders to service_role;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270515100000_chat_delete_read.sql
-- ==============================================================================================================

-- Chat: deleting and marking read (Sean, Dec 2026: Jen asked "if there's a way to delete messages from Chat and how
-- to mark 'read'. Some stay showing a 1 … if you haven't replied to the chat, but did open it").
--
--   chat_delete_message(id)        a message I sent, in a conversation, deleted for both of us: "Message deleted" in
--                                  its place (notifications.unsent_at)
--   chat_group_delete_message(id)  the same in a group (chat_group_messages.deleted_at)
--   chat_clear(person | group)     a conversation's or a group's history cleared from my own chat only (the others
--                                  keep theirs): chat_cleared, chat_group_members.cleared_id; what was unread in it, read
--   chat_mark_all_read()           every conversation and group read, whatever it is (a message from someone whose
--                                  account has gone, which couldn't be opened to read it, kept the 1 on the chat button)
--
-- chat_with() now opens a conversation with someone whose account has gone, to read it, and the chat's functions leave
-- out what was cleared and say what was deleted. Safe to run more than once.

alter table public.notifications add column if not exists unsent_at timestamptz;
alter table public.chat_group_messages add column if not exists deleted_at timestamptz;
alter table public.chat_group_members add column if not exists cleared_id bigint not null default 0;

create table if not exists public.chat_cleared (
  user_id     bigint not null references public.users(id) on delete cascade,
  person_id   bigint not null references public.users(id) on delete cascade,
  cleared_id  bigint not null,
  primary key (user_id, person_id)
);
alter table public.chat_cleared enable row level security;
-- Read and written only by the chat's functions (security definer).
revoke all on public.chat_cleared from anon, authenticated;
grant all on public.chat_cleared to service_role;

-- Up to where my conversation with someone is cleared (0: not cleared).
create or replace function public.chat_cleared_id(p_me bigint, p_person bigint)
returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce((select c.cleared_id from public.chat_cleared c where c.user_id = p_me and c.person_id = p_person), 0);
$$;
revoke execute on function public.chat_cleared_id(bigint, bigint) from public, anon, authenticated;

create or replace function public.message_json(m public.notifications, p_me bigint)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', m.id, 'mine', m.sender_id = p_me, 'title', m.title, 'body', m.body, 'link', m.link, 'reply_to', m.reply_to,
    'read_at', m.read_at, 'created_at', m.created_at, 'quote_id', m.quote_id, 'attachment', m.attachment,
    'deleted', m.unsent_at is not null,
    'quote', (select jsonb_build_object('id', q.id, 'mine', q.sender_id = p_me, 'body', q.body, 'title', q.title, 'kind', q.attachment ->> 'kind')
                from public.notifications q where q.id = m.quote_id),
    'reactions', coalesce((select jsonb_agg(jsonb_build_object('emoji', r.emoji, 'user_id', r.user_id) order by r.created_at)
                             from public.message_reactions r where r.message_id = m.id), '[]'::jsonb))
$$;

create or replace function public.chat_conversations(p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  if v_me is null then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(c order by (c -> 'last' ->> 'created_at') desc)
      from (
        select jsonb_build_object(
                 'person', jsonb_build_object(
                    'id', u.id,
                    'name', coalesce(nullif(concat_ws(' ', u.first_name, u.last_name), ''), 'Lighthouse user'),
                    'role', u.role,
                    'active', u.status = 'active' and u.deleted_at is null),
                 'last', jsonb_build_object('body', coalesce(nullif(l.body, ''), l.title), 'created_at', l.created_at, 'mine', l.sender_id = v_me),
                 'unread', (select count(*) from public.notifications r
                             where r.user_id = v_me and r.sender_id = p.other and r.kind = 'message' and r.read_at is null),
                 'anchor', (select max(a.id) from public.notifications a
                             where a.user_id = v_me and a.sender_id = p.other and a.kind = 'message')) as c
          from (
            select case when m.user_id = v_me then m.sender_id else m.user_id end as other, max(m.id) as last_id
              from public.notifications m
             where m.kind = 'message' and m.sender_id is not null
               and (m.user_id = v_me or m.sender_id = v_me)
               and m.user_id <> m.sender_id
               -- Not what I cleared.
               and m.id > public.chat_cleared_id(v_me, case when m.user_id = v_me then m.sender_id else m.user_id end)
             group by 1
             order by 2 desc
             limit least(greatest(coalesce(p_limit, 50), 1), 200)
          ) p
          join public.notifications l on l.id = p.last_id
          join public.users u on u.id = p.other
      ) x
  ), '[]'::jsonb);
end $$;

create or replace function public.chat_with(p_person bigint, p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me      bigint := public.app_user_id();
  v_limit   int := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_person  jsonb;
  v_anchor  public.notifications;
  v_cleared bigint;
begin
  if v_me is null or p_person is null or p_person = v_me then
    return null;
  end if;
  -- Someone whose account has gone too: their messages are still there to read (and to mark read).
  select jsonb_build_object(
           'id', u.id,
           'name', coalesce(nullif(concat_ws(' ', u.first_name, u.last_name), ''), 'Lighthouse user'),
           'role', u.role,
           'active', u.status = 'active' and u.deleted_at is null)
    into v_person
    from public.users u where u.id = p_person;
  if v_person is null then
    return null;
  end if;
  v_cleared := public.chat_cleared_id(v_me, p_person);
  select * into v_anchor from public.notifications a
   where a.user_id = v_me and a.sender_id = p_person and a.kind = 'message'
   order by a.id desc limit 1;

  return jsonb_build_object(
    'person', v_person,
    'anchor', v_anchor.id,
    'anchor_unread', v_anchor.id is not null and v_anchor.read_at is null,
    'messages', coalesce((
      select jsonb_agg(public.message_json(t, v_me) order by t.created_at, t.id)
        from (select m.* from public.notifications m
               where m.kind = 'message' and m.id > v_cleared
                 and ((m.user_id = v_me and m.sender_id = p_person) or (m.user_id = p_person and m.sender_id = v_me))
               order by m.created_at desc, m.id desc
               limit v_limit) t), '[]'::jsonb));
end $$;

create or replace function public.chat_group_open(p_group bigint, p_after bigint default 0)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me      bigint := public.app_user_id();
  v_msgs    jsonb;
  v_max     bigint;
  v_cleared bigint;
begin
  select m.cleared_id into v_cleared from public.chat_group_members m where m.group_id = p_group and m.user_id = v_me;
  if v_me is null or v_cleared is null then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'body', t.body, 'attachment', t.attachment, 'created_at', t.created_at, 'mine', t.sender_id = v_me,
           'deleted', t.deleted_at is not null,
           'sender', jsonb_build_object('id', t.sender_id, 'name', case when u.id is null then 'Someone who left' else public.chat_name(u) end))
           order by t.id), '[]'::jsonb),
         max(t.id)
    into v_msgs, v_max
    from (select m.* from public.chat_group_messages m
           where m.group_id = p_group and m.id > greatest(coalesce(p_after, 0), v_cleared)
           order by m.id desc limit 300) t
    left join public.users u on u.id = t.sender_id;
  if v_max is not null then
    update public.chat_group_members set last_read_id = v_max
     where group_id = p_group and user_id = v_me and last_read_id < v_max;
  end if;
  return jsonb_build_object(
    'group', (select jsonb_build_object('id', g.id, 'name', g.name,
                       'mayAdd', (g.created_by = v_me or public.app_role() = 'admin') and public.is_manager())
                from public.chat_groups g where g.id = p_group),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', public.chat_name(u), 'active', u.status = 'active')
                                order by u.first_name, u.last_name), '[]'::jsonb)
                  from public.chat_group_members m join public.users u on u.id = m.user_id
                 where m.group_id = p_group and u.deleted_at is null),
    'messages', v_msgs);
end $$;

create or replace function public.chat_groups()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'group', jsonb_build_object('id', g.id, 'name', g.name,
                      'members', (select count(*) from public.chat_group_members x where x.group_id = g.id)),
           'last', (select jsonb_build_object('body', case when l.deleted_at is not null then 'Message deleted'
                                                else coalesce(nullif(l.body, ''),
                                                  case when l.attachment ->> 'kind' = 'file' then '📎 ' || (l.attachment ->> 'name') else 'GIF' end) end,
                             'created_at', l.created_at, 'mine', l.sender_id = me.id,
                             'sender', (select split_part(public.chat_name(u), ' ', 1) from public.users u where u.id = l.sender_id))
                      from public.chat_group_messages l where l.group_id = g.id and l.id > m.cleared_id order by l.id desc limit 1),
           'created_at', g.created_at,
           'unread', (select count(*) from public.chat_group_messages r
                       where r.group_id = g.id and r.id > m.last_read_id and r.sender_id is distinct from me.id))
           order by g.last_at desc), '[]'::jsonb)
    from (select public.app_user_id() as id) me
    join public.chat_group_members m on m.user_id = me.id
    join public.chat_groups g on g.id = m.group_id;
$$;

/** A message I sent, deleted for us both: "Message deleted" in its place, its file and reactions gone. */
create or replace function public.chat_delete_message(p_id bigint)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  update public.notifications
     set title = 'Message deleted', body = '', attachment = null, link = null, unsent_at = now(),
         read_at = coalesce(read_at, now())
   where id = p_id and kind = 'message' and sender_id = v_me and v_me is not null and unsent_at is null;
  if not found then
    raise exception 'Only a message you sent can be deleted' using errcode = '42501';
  end if;
  delete from public.message_reactions where message_id = p_id;
  return true;
end $$;

/** A message I sent in a group, deleted for everyone in it. */
create or replace function public.chat_group_delete_message(p_id bigint)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  update public.chat_group_messages
     set body = 'Message deleted', attachment = null, deleted_at = now()
   where id = p_id and sender_id = v_me and v_me is not null and deleted_at is null;
  if not found then
    raise exception 'Only a message you sent can be deleted' using errcode = '42501';
  end if;
  return true;
end $$;

/** A conversation (`p_person`) or a group (`p_group`) cleared from my own chat; the others keep theirs. */
create or replace function public.chat_clear(p_person bigint default null, p_group bigint default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_me  bigint := public.app_user_id();
  v_max bigint;
begin
  if v_me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_group is not null then
    select max(id) into v_max from public.chat_group_messages where group_id = p_group;
    update public.chat_group_members set cleared_id = coalesce(v_max, 0), last_read_id = greatest(last_read_id, coalesce(v_max, 0))
     where group_id = p_group and user_id = v_me;
    if not found then
      raise exception 'That group is not yours' using errcode = '42501';
    end if;
    return true;
  end if;
  if p_person is null or p_person = v_me then
    raise exception 'Pick a conversation' using errcode = '22023';
  end if;
  select max(id) into v_max from public.notifications m
   where m.kind = 'message' and ((m.user_id = v_me and m.sender_id = p_person) or (m.user_id = p_person and m.sender_id = v_me));
  if v_max is null then
    return true;
  end if;
  insert into public.chat_cleared (user_id, person_id, cleared_id) values (v_me, p_person, v_max)
  on conflict (user_id, person_id) do update set cleared_id = greatest(public.chat_cleared.cleared_id, excluded.cleared_id);
  update public.notifications set read_at = now()
   where user_id = v_me and sender_id = p_person and kind = 'message' and read_at is null;
  return true;
end $$;

/** Every conversation and group read. Returns how many were unread. */
create or replace function public.chat_mark_all_read()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
  v_n  integer := 0;
  v_g  integer := 0;
begin
  if v_me is null then
    return 0;
  end if;
  update public.notifications set read_at = now() where user_id = v_me and kind = 'message' and read_at is null;
  get diagnostics v_n = row_count;
  update public.chat_group_members m
     set last_read_id = x.max_id
    from (select group_id, max(id) as max_id from public.chat_group_messages group by group_id) x
   where m.user_id = v_me and x.group_id = m.group_id and m.last_read_id < x.max_id;
  get diagnostics v_g = row_count;
  return v_n + v_g;
end $$;

revoke execute on function public.chat_delete_message(bigint) from public, anon;
revoke execute on function public.chat_group_delete_message(bigint) from public, anon;
revoke execute on function public.chat_clear(bigint, bigint) from public, anon;
revoke execute on function public.chat_mark_all_read() from public, anon;
grant execute on function public.chat_delete_message(bigint) to authenticated;
grant execute on function public.chat_group_delete_message(bigint) to authenticated;
grant execute on function public.chat_clear(bigint, bigint) to authenticated;
grant execute on function public.chat_mark_all_read() to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270516100000_notice_mutes.sql
-- ==============================================================================================================

-- Who gets what, person by person (Sean, Dec 2026: "I need to know what each person is set up to get…
-- turn them on and off… by manager instead of just by groups").
--
-- 1. tg_notify_appointments() installed whole. 20270429100000 and 20270430100000 changed its text in place, and
--    where the live text differed they only warned: a manager kept hearing of every appointment set on the
--    projects they manage, imports included. Now: the administrators, the client's users (not of an import)
--    and the client's watchers / Sales Rep.
-- 2. notice_mutes: an alert type switched off for one person. notify_users() and notify_client_watchers()
--    (its emails too) skip them. notice_topic() names the type of any notice, rule or not.
--
-- Safe to run again.

create or replace function public.tg_notify_appointments()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_to bigint[];
  v_title text;
  v_body text;
  v_link text;
begin
  for r in
    select p.company_id,
           min(co.name) as company,
           count(*) as n,
           min(a.appt_date) as first_date,
           max(a.appt_date) as last_date,
           array_agg(distinct p.id) filter (where p.id is not null) as project_ids,
           array_agg(distinct l.assigned_user_id) filter (where l.assigned_user_id is not null) as reps,
           (array_agg(l.company_name order by a.appt_date, a.id))[1] as lead_name,
           (array_agg(a.appt_time order by a.appt_date, a.id))[1] as first_time,
           (array_agg(a.id order by a.appt_date, a.id))[1] as first_id,
           bool_or(coalesce(a.qa_status, 'passed') = 'passed') as client_may_know
      from new_rows a
      left join public.leads l     on l.id  = a.lead_id
      left join public.projects p  on p.id  = l.project_id
      left join public.companies co on co.id = p.company_id
     group by p.company_id
  loop
    -- Not the project's managers (Dec 2026): the administrators, the client and (below) its watchers.
    v_to := array(
      select id from public.users where role = 'admin'
      union
      select u.id from public.users u
       where r.client_may_know and not public.is_import_request() and u.role = 'client' and r.company_id is not null and u.company_id = r.company_id
    );
    v_title := case when r.n = 1 then 'Appointment set: ' || coalesce(r.lead_name, 'a lead')
                    else r.n || ' appointments set' || coalesce(' for ' || r.company, '') end;
    v_body := case when r.n = 1
                   then concat_ws(' · ', to_char(r.first_date, 'Dy Mon FMDD') || coalesce(' at ' || r.first_time, ''), r.company, 'set by ' || public.actor_name())
                   else concat_ws(' · ', to_char(r.first_date, 'Mon FMDD') || ' – ' || to_char(r.last_date, 'Mon FMDD'), 'set by ' || public.actor_name()) end;
    v_link := '/calendar?view=' || case when r.n = 1 then 'day' else 'month' end
        || '&d=' || coalesce(r.first_date, current_date)::text
        || case when r.n = 1 then '&a=' || r.first_id else '' end;
    perform public.notify_users(v_to, 'appointment', v_title, v_body, v_link, 'appt_created', null, null, r.company_id);
    -- The client's watchers (Sales Rep, or those chosen; Sean, Oct 2026), by email too when they asked.
    perform public.notify_client_watchers(r.company_id, 'appointment', v_title, v_body, v_link, v_to);
  end loop;
  return null;
end $$;

-- The type of a notice: its rule, or for those sent without one, read from its kind and title.
create or replace function public.notice_topic(p_kind text, p_title text, p_rule text default null)
returns text
language sql immutable set search_path = public as $$
  select coalesce(p_rule, case
    when p_kind = 'appointment' and p_title ~* '^(appointment set|[0-9]+ appointments? set)' then 'appt_created'
    when p_kind = 'appointment' and p_title ~* '^appointment update' then 'appt_update'
    when p_kind = 'lead' and p_title ~* 'assigned to you' then 'lead_assigned'
    else p_kind end)
$$;
grant execute on function public.notice_topic(text, text, text) to authenticated, service_role;

create table if not exists public.notice_mutes (
  user_id    bigint not null references public.users(id) on delete cascade,
  topic      text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, topic)
);
alter table public.notice_mutes enable row level security;
grant select, insert, update, delete on public.notice_mutes to authenticated;
grant all on public.notice_mutes to service_role;
drop policy if exists notice_mutes_read on public.notice_mutes;
create policy notice_mutes_read on public.notice_mutes for select to authenticated
  using ((select public.is_admin()) or user_id = (select public.app_user_id()));
drop policy if exists notice_mutes_write on public.notice_mutes;
create policy notice_mutes_write on public.notice_mutes for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists mfa_required on public.notice_mutes;
create policy mfa_required on public.notice_mutes as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
drop policy if exists active_account_required on public.notice_mutes;
create policy active_account_required on public.notice_mutes as restrictive for all to authenticated
  using ((select public.app_user_id()) is not null) with check ((select public.app_user_id()) is not null);

create or replace function public.notify_users(
  p_recipients bigint[], p_kind text, p_title text, p_body text, p_link text,
  p_rule text default null, p_batch uuid default null, p_sender bigint default null, p_company bigint default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_rule_id bigint;
  v_enabled boolean;
  v_actor   bigint := public.app_user_id();
  v_count   int;
  v_admins  bigint[];
  v_to_all  boolean := false;
  v_topic   text := public.notice_topic(p_kind, p_title, p_rule);
begin
  if p_rule is not null then
    select id, enabled into v_rule_id, v_enabled
      from public.alert_rules where trigger = p_rule order by id limit 1;
    if v_rule_id is not null and not v_enabled then
      return 0;
    end if;
  end if;

  -- Sent to all the administrators (not to one of them in particular): each set to their own clients' sees only theirs.
  if p_kind not in ('message', 'reminder', 'bulletin') then
    v_admins := array(select id from public.users where role = 'admin' and status = 'active' and deleted_at is null);
    v_to_all := cardinality(v_admins) > 1 and v_admins <@ coalesce(p_recipients, '{}');
  end if;

  insert into public.notifications (user_id, sender_id, batch_id, kind, title, body, link)
  select u.id, coalesce(p_sender, v_actor), p_batch, p_kind, left(p_title, 160), left(p_body, 1000), p_link
    from public.users u
   where u.id = any(p_recipients)
     and u.status = 'active'
     and u.id is distinct from v_actor
     and (not v_to_all or u.role <> 'admin' or u.admin_notices = 'all'
          or public.notice_is_theirs(u.id, p_company, p_link))
     -- Switched off for this person (Alert Engine, by person). Chat is never muted here.
     and (p_kind = 'message' or not exists (select 1 from public.notice_mutes m where m.user_id = u.id and m.topic = v_topic));
  get diagnostics v_count = row_count;

  if v_count > 0 and v_rule_id is not null then
    insert into public.alert_log (rule_id, subject, detail, status)
    values (v_rule_id, left(p_title, 200),
            format('In-app to %s %s', v_count, case when v_count = 1 then 'person' else 'people' end),
            'sent');
  end if;
  return v_count;
end $$;
revoke all on function public.notify_users(bigint[], text, text, text, text, text, uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.notify_users(bigint[], text, text, text, text, text, uuid, bigint, bigint) to service_role;

create or replace function public.notify_client_watchers(p_company_id bigint, p_kind text, p_title text, p_body text,
  p_link text, p_already bigint[] default '{}', p_sender bigint default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_to bigint[];
  v_topic text := public.notice_topic(p_kind, p_title);
begin
  if p_company_id is null then return; end if;
  select array_agg(w.user_id) into v_to from public.client_watchers_of(p_company_id) w
   where not (w.user_id = any(coalesce(p_already, '{}'))) and w.user_id is distinct from p_sender;
  if v_to is not null then
    perform public.notify_users(v_to, p_kind, p_title, p_body, p_link, null, gen_random_uuid(), p_sender);
  end if;
  -- By email to those who asked, unless the event has emailed them the same already or they switched it off.
  insert into public.email_outbox (kind, user_id, email, subject, body, link)
  select 'client_' || p_kind, u.id, u.email, left(p_title, 200), left(coalesce(p_body, ''), 2000), p_link
    from public.client_watchers_of(p_company_id) w join public.users u on u.id = w.user_id
   where w.by_email and w.user_id is distinct from p_sender and nullif(btrim(u.email), '') is not null
     and not exists (select 1 from public.notice_mutes m where m.user_id = u.id and m.topic = v_topic)
     and not exists (select 1 from public.email_outbox o
                      where o.user_id = u.id and o.subject = left(p_title, 200) and o.link is not distinct from p_link
                        and o.created_at > now() - interval '5 minutes');
end $$;
revoke execute on function public.notify_client_watchers(bigint, text, text, text, text, bigint[], bigint) from public, anon, authenticated;
grant execute on function public.notify_client_watchers(bigint, text, text, text, text, bigint[], bigint) to service_role;

-- What one person was sent in the last 30 days, by type (the Alert Engine's "By person"; administrators).
create or replace function public.notice_counts(p_user bigint)
returns table(topic text, n bigint)
language sql stable security definer set search_path = public as $$
  select public.notice_topic(n.kind, n.title), count(*)
    from public.notifications n
   where public.is_admin() and n.user_id = p_user and n.kind <> 'message'
     and n.created_at > now() - interval '30 days'
   group by 1
$$;
revoke all on function public.notice_counts(bigint) from public, anon;
grant execute on function public.notice_counts(bigint) to authenticated, service_role;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270517100000_payments_due_all.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270518100000_reports_period_project.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270519100000_appointments_search.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270520100000_client_mobile.sql
-- ==============================================================================================================

-- A client's mobile number (Sean, Dec 2026: "we don't have a field for mobile #s on the initial setup of a client…
-- pull the mobile #s that are on the projects associated with the clients and backfill"), and the notices sent to
-- clients in bulk (Clients › Notify clients: "send out a bulk text or email notification if anything ever goes wrong").
--
--   companies.mobile   filled, where it is empty, from its projects' Project Info Mobile (agent_mobile): the one most
--                      recently saved. Running this again fills only those still empty.
--   client_notices     each bulk notice: who sent it, how (email, text or both), what it said, how many it reached.
--                      Administrators only.
--
-- Safe to run again.

alter table public.companies add column if not exists mobile text;
alter table public.companies drop constraint if exists companies_mobile_check;
alter table public.companies add constraint companies_mobile_check check (length(mobile) <= 40);

update public.companies c
   set mobile = x.agent_mobile
  from (
    select distinct on (p.company_id) p.company_id, btrim(pp.agent_mobile) as agent_mobile
      from public.project_profiles pp
      join public.projects p on p.id = pp.project_id and p.deleted_at is null
     where p.company_id is not null and nullif(btrim(pp.agent_mobile), '') is not null
     order by p.company_id, pp.updated_at desc, pp.project_id desc
  ) x
 where x.company_id = c.id and nullif(btrim(c.mobile), '') is null;

create table if not exists public.client_notices (
  id          bigint generated always as identity primary key,
  sent_by     bigint references public.users(id) on delete set null,
  channel     text not null check (channel in ('email', 'text', 'both')),
  subject     text check (length(subject) <= 200),
  body        text not null check (length(body) <= 5000),
  clients     integer not null default 0,
  emails_sent integer not null default 0,
  texts_sent  integer not null default 0,
  failed      jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);
alter table public.client_notices enable row level security;
grant select, insert on public.client_notices to authenticated;
grant all on public.client_notices to service_role;
drop policy if exists client_notices_admin on public.client_notices;
create policy client_notices_admin on public.client_notices for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists mfa_required on public.client_notices;
create policy mfa_required on public.client_notices as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
drop policy if exists active_account_required on public.client_notices;
create policy active_account_required on public.client_notices as restrictive for all to authenticated
  using ((select public.app_user_id()) is not null) with check ((select public.app_user_id()) is not null);

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270521100000_update_closed_on_column.sql
-- ==============================================================================================================

-- The update's Date Closed column (Sean, Dec 2026: Sold Account with a date closed failed, "column "closed_on" of
-- relation "appointment_updates" does not exist"). 20270513100000 put update_appointment_status() in place whole,
-- writing appointment_updates.closed_on, but the column came from 20270502100000, which hadn't gone in on live.
-- Here both of the sale-date columns, only where missing.
--
-- Safe to run more than once.

alter table public.appointments add column if not exists sold_on date;
alter table public.appointment_updates add column if not exists closed_on date;

-- ==============================================================================================================
-- 20270522100000_client_agent_flag.sql
-- ==============================================================================================================

-- A Client login kept to some of its client's projects (Sean, Dec 2026: "Can we have [Projects they see] come up when
-- creating Client users too? … A lot of them only want to see the appt projects and don't bother with the lead
-- projects"). Until now a login kept to some projects (project_scope 'only', 20270226100000) was always one of the
-- client's Agents; a Client may now be kept to some too, so which of the two it is is kept here:
--
--   users.client_agent   true: one of the client's Agents; false: the client's own login (Client)
--
-- What each sees is still project_scope and the projects ticked, as before. When the column is added, the logins kept
-- to some projects then are the Agents. Safe to run more than once.

do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'users' and column_name = 'client_agent') then
    alter table public.users add column client_agent boolean not null default false;
    update public.users set client_agent = true where role = 'client' and project_scope = 'only';
  end if;
end $$;
-- The users table grants its columns one by one.
grant insert (client_agent), update (client_agent) on public.users to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270523100000_dashboard_tiles_time.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270524100000_chat_first_attachment.sql
-- ==============================================================================================================

-- A GIF, voice message or file as the first message to someone (Dec 2026: "I can't send at first": a chat's first
-- message went out as a direct message, which carries text only, so anything else was refused with "Write them a
-- message first; voice messages, GIFs and files can follow once they reply", even after a first text of one's own).
--
--   chat_send_first(p_to, p_body, p_attachment, p_quote)   to someone who hasn't written to you yet: text, an
--                                                           attachment, or both; as send_notification() allows
--                                                           (an administrator or account manager; a manager to the
--                                                           clients and agents on their own projects, a copy to the
--                                                           administrators), the attachment as a reply's is checked
--
-- Safe to run more than once.

create or replace function public.chat_send_first(p_to bigint, p_body text, p_attachment jsonb default null, p_quote bigint default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_admin boolean := public.app_role() = 'admin';
  v_body  text := btrim(coalesce(p_body, ''));
  v_kind  text := p_attachment ->> 'kind';
  v_att   jsonb;
  v_to    public.users;
  v_row   public.notifications;
  v_label text;
begin
  if v_me is null then
    raise exception 'Sign in to send a message' using errcode = '42501';
  end if;
  -- Who may start a conversation, as send_notification() has it.
  if not public.is_manager() then
    raise exception 'Only administrators and account managers can send notifications' using errcode = '42501';
  end if;
  if length(v_body) > 1000 then
    raise exception 'Keep a message under 1,000 characters' using errcode = '22023';
  end if;
  select * into v_to from public.users where id = p_to;
  if not found or v_to.status <> 'active' or v_to.deleted_at is not null then
    raise exception '% can no longer receive messages',
      coalesce(nullif(concat_ws(' ', v_to.first_name, v_to.last_name), ''), 'That person') using errcode = '22023';
  end if;
  if v_to.id = v_me then
    raise exception 'Pick someone else to chat with' using errcode = '22023';
  end if;
  if not v_admin and v_to.role in ('client', 'agent')
     and v_to.id not in (select public.project_people(pa.project_id) from public.project_assignments pa where pa.ae_user_id = v_me) then
    raise exception 'You can message the clients and agents on your own projects only' using errcode = '42501';
  end if;

  -- The attachment, as reply_to_notification() checks it.
  if v_kind = 'voice' then
    if coalesce(p_attachment ->> 'path', '') !~ ('^voice/' || v_me || '/[0-9a-f-]{36}\.(webm|ogg|m4a|mp4|mp3)$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'chat-voice' and o.name = p_attachment ->> 'path') then
      raise exception 'That voice message didn''t upload. Record it again.' using errcode = '22023';
    end if;
    v_att := jsonb_build_object('kind', 'voice', 'path', p_attachment ->> 'path',
                                'seconds', least(greatest(coalesce((p_attachment ->> 'seconds')::numeric, 0), 0), 120));
  elsif v_kind = 'gif' then
    if length(coalesce(p_attachment ->> 'url', '')) > 500 or length(coalesce(p_attachment ->> 'still', '')) > 500
       or coalesce(p_attachment ->> 'url', '') !~ '^https://(media[0-9]*|i)\.giphy\.com/[A-Za-z0-9/_.?=&-]+$'
       or (p_attachment ->> 'still' is not null and p_attachment ->> 'still' !~ '^https://(media[0-9]*|i)\.giphy\.com/[A-Za-z0-9/_.?=&-]+$') then
      raise exception 'That GIF can''t be sent' using errcode = '22023';
    end if;
    v_att := jsonb_build_object('kind', 'gif', 'url', p_attachment ->> 'url', 'still', p_attachment ->> 'still',
                                'width', least(greatest(coalesce((p_attachment ->> 'width')::int, 200), 1), 2000),
                                'height', least(greatest(coalesce((p_attachment ->> 'height')::int, 200), 1), 2000),
                                'title', left(coalesce(p_attachment ->> 'title', ''), 140));
  elsif v_kind = 'file' then
    v_att := public.chat_file_attachment(p_attachment);
  elsif p_attachment is not null then
    raise exception 'That can''t be sent' using errcode = '22023';
  end if;
  if length(v_body) = 0 and v_att is null then
    raise exception 'Write a message first' using errcode = '22023';
  end if;

  -- The message it answers: one in this conversation.
  if p_quote is not null and not exists (
       select 1 from public.notifications q
        where q.id = p_quote and q.kind = 'message'
          and ((q.user_id = v_me and q.sender_id = v_to.id) or (q.user_id = v_to.id and q.sender_id = v_me))) then
    raise exception 'That message isn''t in this conversation' using errcode = '22023';
  end if;

  -- A person typing will not hit this; a script sending in a loop will.
  if (select count(*) from public.notifications
       where sender_id = v_me and kind = 'message' and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You are sending messages too quickly. Wait a moment and try again.' using errcode = '54000';
  end if;

  -- With no text, what it is, for the bell and desktop notifications.
  v_label := coalesce(nullif(v_body, ''), case v_kind when 'voice' then '🎤 Voice message' when 'gif' then 'GIF' when 'file' then '📎 ' || (v_att ->> 'name') end);
  insert into public.notifications (user_id, sender_id, batch_id, kind, title, body, quote_id, attachment)
  values (v_to.id, v_me, gen_random_uuid(), 'message', left(v_label, 80), v_label, p_quote, v_att)
  returning * into v_row;

  -- A manager's message to a client or agent: a copy to each administrator, as send_notification() sends.
  if not v_admin and v_to.role in ('client', 'agent') then
    perform public.notify_users(
      array(select u.id from public.users u where u.role = 'admin' and u.status = 'active' and u.id <> v_to.id),
      'message', left('[Copy] ' || v_row.title, 160),
      left('Sent to ' || coalesce(nullif(concat_ws(' ', v_to.first_name, v_to.last_name), ''), v_to.email) || '.'
           || E'\n\n' || v_label, 1000),
      null, null, null);
  end if;

  return public.message_json(v_row, v_me);
end $$;
revoke execute on function public.chat_send_first(bigint, text, jsonb, bigint) from public, anon;
grant execute on function public.chat_send_first(bigint, text, jsonb, bigint) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270525100000_rep_only_notices.sql
-- ==============================================================================================================

-- An administrator set to their own clients' (users.admin_notices = 'rep', the default) gets only their own clients'
-- notices, whoever did the thing (Sean, Dec 2026: "Please make notifications about project appt updates and all other
-- notifications go to the sales rep assigned to the given client, not all Admins… Mike doesn't need to get
-- notifications about my clients and I don't need to get his").
--
-- 1. notify_users(): a notice was taken as one "to all the administrators" (and so cut down to each one's own clients)
--    only when every administrator was on its list. Whoever does the thing is left off it (they don't hear of their own
--    doing), so when that was an administrator (Sean marking an appointment Sold) the rest weren't "all" any more, and
--    every one of them heard. Now it's every administrator but the one doing it.
-- 2. Appointment update emails (update_appointment_status queues them to the same people) go only to an administrator
--    who'd get the notice: not to one set to their own clients about someone else's.
-- 3. lead_text_notice(), the texts and emails from a lead with nobody to tell but the administrators: through
--    notify_users(), so each hears only of their own clients' (and not of what they've switched off).
--
-- Safe to run more than once.

create or replace function public.notify_users(
  p_recipients bigint[], p_kind text, p_title text, p_body text, p_link text,
  p_rule text default null, p_batch uuid default null, p_sender bigint default null, p_company bigint default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_rule_id bigint;
  v_enabled boolean;
  v_actor   bigint := public.app_user_id();
  v_count   int;
  v_admins  bigint[];
  v_others  bigint[];
  v_to_all  boolean := false;
  v_topic   text := public.notice_topic(p_kind, p_title, p_rule);
begin
  if p_rule is not null then
    select id, enabled into v_rule_id, v_enabled
      from public.alert_rules where trigger = p_rule order by id limit 1;
    if v_rule_id is not null and not v_enabled then
      return 0;
    end if;
  end if;

  -- Sent to all the administrators (not to one of them in particular): each set to their own clients' sees only theirs.
  -- All of them but whoever did it (Dec 2026), who isn't told of their own doing.
  if p_kind not in ('message', 'reminder', 'bulletin') then
    v_admins := array(select id from public.users where role = 'admin' and status = 'active' and deleted_at is null);
    v_others := array(select x from unnest(v_admins) x where x is distinct from v_actor and x is distinct from p_sender);
    v_to_all := cardinality(v_admins) > 1 and cardinality(v_others) > 0 and v_others <@ coalesce(p_recipients, '{}');
  end if;

  insert into public.notifications (user_id, sender_id, batch_id, kind, title, body, link)
  select u.id, coalesce(p_sender, v_actor), p_batch, p_kind, left(p_title, 160), left(p_body, 1000), p_link
    from public.users u
   where u.id = any(p_recipients)
     and u.status = 'active'
     and u.id is distinct from v_actor
     and (not v_to_all or u.role <> 'admin' or u.admin_notices = 'all'
          or public.notice_is_theirs(u.id, p_company, p_link))
     -- Switched off for this person (Alert Engine, by person). Chat is never muted here.
     and (p_kind = 'message' or not exists (select 1 from public.notice_mutes m where m.user_id = u.id and m.topic = v_topic));
  get diagnostics v_count = row_count;

  if v_count > 0 and v_rule_id is not null then
    insert into public.alert_log (rule_id, subject, detail, status)
    values (v_rule_id, left(p_title, 200),
            format('In-app to %s %s', v_count, case when v_count = 1 then 'person' else 'people' end),
            'sent');
  end if;
  return v_count;
end $$;
revoke all on function public.notify_users(bigint[], text, text, text, text, text, uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.notify_users(bigint[], text, text, text, text, text, uuid, bigint, bigint) to service_role;

-- An appointment update's email to an administrator set to their own clients': only about one of theirs. (The only
-- administrator gets them all, as with the notices.)
create or replace function public.tg_email_outbox_own_clients()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'appointment_update' and new.user_id is not null
     and exists (select 1 from public.users u where u.id = new.user_id and u.role = 'admin' and u.admin_notices <> 'all')
     and (select count(*) from public.users where role = 'admin' and status = 'active' and deleted_at is null) > 1
     and not public.notice_is_theirs(new.user_id, null, new.link) then
    return null;
  end if;
  return new;
end $$;
revoke all on function public.tg_email_outbox_own_clients() from public, anon, authenticated;

drop trigger if exists email_outbox_own_clients on public.email_outbox;
create trigger email_outbox_own_clients before insert on public.email_outbox
  for each row execute function public.tg_email_outbox_own_clients();

-- A text or email from a lead, told to whoever's on it, else the administrators: each of them, their own clients'.
create or replace function public.lead_text_notice(p_users bigint[], p_title text, p_body text, p_link text)
returns integer
language plpgsql security definer set search_path = public as $$
begin
  return public.notify_users(p_users, 'lead', p_title, p_body, p_link);
end $$;
revoke execute on function public.lead_text_notice(bigint[], text, text, text) from public, anon, authenticated;
grant execute on function public.lead_text_notice(bigint[], text, text, text) to service_role;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270526100000_appointment_news_to_rep.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270527100000_live_calls_and_conversations.sql
-- ==============================================================================================================

-- The dashboard's Call Activity and a lead's Conversation told over the live feed's websocket, in place of asking every
-- so often (Dec 2026: the hosting plan's CPU went over, most of it those two asking all day from every open tab, whether
-- anything had happened or not; "is there any other way like web socket to solve this?").
--
-- Two more kinds of private channel beside each person's own "user:<id>" (20270416100000_live_feed.sql), each event a
-- bare pointer: the page reads what changed with the viewer's own rights, as before.
--   calls       { user_id }   a call on the phone's line started, was answered or ended: the dashboards showing today's
--                             Call Activity ask again. Administrators and account managers join it (who have the card).
--   lead:<id>   { what }      a text to or from the lead (sent, delivered, failed, received), a call of it, a recording
--                             or its transcript: an open Conversation reads its thread again. Whoever can see the lead
--                             joins it (the leads table's own rules decide, for the person joining).
--
-- Each is a write to realtime.messages, which Realtime streams out and clears by itself: a few per call, one per text
-- and status, whether anyone is watching or not, against the many requests asking in their place.
-- Sending never stops what sent it: a failure is let go (the page catches up when it next loads or reconnects).
--
-- Safe to run more than once.

drop policy if exists "lighthouse calls feed" on realtime.messages;
create policy "lighthouse calls feed" on realtime.messages
  for select to authenticated
  using (realtime.topic() = 'calls'
         and exists (select 1 from public.users u where u.id = public.app_user_id() and u.role in ('admin', 'manager')));

drop policy if exists "lighthouse lead feed" on realtime.messages;
create policy "lighthouse lead feed" on realtime.messages
  for select to authenticated
  -- The cast sits behind a CASE: policies are OR'd and Postgres may run the lookup before the pattern test, so a
  -- bare cast fails ("calls" -> '') and takes every other channel's join down with it.
  using (exists (select 1 from public.leads l
                 where l.id = case when realtime.topic() ~ '^lead:[1-9][0-9]{0,17}$'
                                   then substring(realtime.topic() from 6)::bigint end));

/** An event on a shared channel (calls, lead:<id>); quiet on failure. */
create or replace function public.live_topic_send(p_topic text, p_event text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_topic is null then
    return;
  end if;
  perform realtime.send(p_payload, p_event, p_topic, true);
exception when others then
  null;
end $$;
revoke execute on function public.live_topic_send(text, text, jsonb) from public, anon, authenticated;

-- A call: started, answered or ended (each leg), for the dashboards; and for its lead's Conversation.
create or replace function public.live_phone_call_changed()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE'
     and new.answered_at is not distinct from old.answered_at
     and new.ended_at is not distinct from old.ended_at
     and new.status is not distinct from old.status
     and new.talk_seconds is not distinct from old.talk_seconds
     and new.lead_id is not distinct from old.lead_id then
    return null;
  end if;
  perform public.live_topic_send('calls', 'call', jsonb_build_object('user_id', new.user_id));
  if new.lead_id is not null then
    perform public.live_topic_send('lead:' || new.lead_id, 'lead', jsonb_build_object('what', 'call'));
  end if;
  return null;
end $$;
drop trigger if exists live_phone_call_changed on public.phone_calls;
create trigger live_phone_call_changed after insert or update on public.phone_calls
  for each row execute function public.live_phone_call_changed();

-- A text to or from a lead: kept, or its status (sent, delivered, failed) changed.
create or replace function public.live_lead_text_changed()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.lead_id is not distinct from old.lead_id then
    return null;
  end if;
  if new.lead_id is not null then
    perform public.live_topic_send('lead:' || new.lead_id, 'lead', jsonb_build_object('what', 'text'));
  end if;
  return null;
end $$;
drop trigger if exists live_lead_text_changed on public.lead_texts;
create trigger live_lead_text_changed after insert or update on public.lead_texts
  for each row execute function public.live_lead_text_changed();

-- A call's recording, or its transcript and summary as they're written.
create or replace function public.live_recording_changed()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE'
     and new.transcript_status is not distinct from old.transcript_status
     -- Read by name, so a database without the summary column (its migration not run) is still fine.
     and to_jsonb(new) ->> 'summary' is not distinct from to_jsonb(old) ->> 'summary'
     and new.lead_id is not distinct from old.lead_id then
    return null;
  end if;
  if new.lead_id is not null then
    perform public.live_topic_send('lead:' || new.lead_id, 'lead', jsonb_build_object('what', 'recording'));
  end if;
  return null;
end $$;
drop trigger if exists live_recording_changed on public.phone_recordings;
create trigger live_recording_changed after insert or update on public.phone_recordings
  for each row execute function public.live_recording_changed();

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270528100000_last_seen.sql
-- ==============================================================================================================

-- Who's online in the chat, and when the others were last on ("4h ago") (Dec 2026: "can you display in green mark
-- badged who is online and also show like '4h ago'").
--
-- user_seen: when each person last had Lighthouse open in front of them. The browser says so itself, straight to the
-- database (i_am_here(), not through the app's server, so it costs the hosting plan nothing): on opening, every two
-- minutes while the page is in sight, and on coming back to it. A row of its own, not a column on users, so the users
-- table's own triggers (updated_at, the guard) aren't run every two minutes for everyone.
-- Online: seen in the last five minutes (said by the page, from seen_at).
--
-- seen_of(ids): those people's seen_at. Signature's people see everyone's; a client sees only Signature's people's
-- (never another client's, nor its own agents').
--
-- Safe to run more than once.

create table if not exists public.user_seen (
  user_id bigint primary key references public.users(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.user_seen enable row level security;
-- No policies: only through the two functions below.
revoke all on public.user_seen from anon, authenticated;

-- To begin with, from what's known already (the last 90 days' activity: sign-ins and actions).
insert into public.user_seen (user_id, seen_at)
select a.user_id, max(a.created_at)
  from public.activity_log a
  join public.users u on u.id = a.user_id
 where a.created_at > now() - interval '90 days'
 group by a.user_id
on conflict (user_id) do update set seen_at = greatest(public.user_seen.seen_at, excluded.seen_at);

/** I'm here: the signed-in person's seen_at now (written at most once a minute). */
create or replace function public.i_am_here()
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  if v_me is null then
    return;
  end if;
  insert into public.user_seen (user_id, seen_at) values (v_me, now())
  on conflict (user_id) do update set seen_at = excluded.seen_at
   where public.user_seen.seen_at < now() - interval '1 minute';
end $$;
revoke execute on function public.i_am_here() from public, anon;
grant execute on function public.i_am_here() to authenticated;

/** When these people were last on: { user_id, seen_at } for the ones the caller may know of. */
create or replace function public.seen_of(p_ids bigint[])
returns table (user_id bigint, seen_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.user_id, s.seen_at
    from public.user_seen s
    join public.users u on u.id = s.user_id
   where s.user_id = any (p_ids[1:500])
     and public.app_user_id() is not null
     and (public.app_role() is distinct from 'client' or u.role <> 'client');
$$;
revoke execute on function public.seen_of(bigint[]) from public, anon;
grant execute on function public.seen_of(bigint[]) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270529100000_chat_file_replies.sql
-- ==============================================================================================================

-- Files in a direct-message reply, again (Dec 2026: a screenshot pasted into a reply: "That can't be sent").
--
-- 20270425100000_chat_files.sql taught reply_to_notification() the file attachment by finding its exact text; where
-- the function read even slightly otherwise it only warned and went on, and a reply with a file was refused ("That
-- can't be sent") though the file had uploaded. Group chats and a first message (chat_group_send, chat_send_first) are
-- written out whole and were never affected.
--
-- Here the same change, found by pattern rather than exact text, saying what it found (NOTICE):
--   "chat file replies: already" / "chat file replies: added" / a WARNING if it can't tell where.
--
-- Safe to run more than once.

do $$
declare
  def text;
  fixed text;
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p
              where p.proname = 'reply_to_notification' and p.pronamespace = 'public'::regnamespace loop
    if def ~ 'v_kind\s*=\s*''file''' then
      raise notice 'chat file replies: already';
      continue;
    end if;
    if def !~ 'v_kind' or def !~ 'v_att' or def !~ '\n\s*elsif\s+p_attachment\s+is\s+not\s+null\s+then' then
      raise warning 'chat file replies: reply_to_notification is not as expected (no v_kind / v_att / "elsif p_attachment is not null"); not changed';
      continue;
    end if;
    -- Before the "anything else can't be sent", a file: checked as a file in chat is.
    fixed := regexp_replace(def, '(\n\s*elsif\s+p_attachment\s+is\s+not\s+null\s+then)',
      E'\n  -- A file (Dec 2026): a picture, a PDF, a document or a short video.\n'
      || E'  elsif v_kind = ''file'' then\n    v_att := public.chat_file_attachment(p_attachment);\\1');
    -- What the message says in the bell for a file ("📎 name"), where it says one for a voice message or a GIF.
    fixed := regexp_replace(fixed, '(when\s+''gif''\s+then\s+''GIF'')(\s+end)', E'\\1 when ''file'' then ''📎 '' || (v_att ->> ''name'')\\2');
    execute fixed;
    raise notice 'chat file replies: added';
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270530100000_sale_pipeline_since_client.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270531100000_phone_here.sql
-- ==============================================================================================================

-- The phone says it can take calls straight to the database (Dec 2026: the hosting plan's CPU; "find more way").
--
-- A browser registered with Twilio is counted in (phone_presence, which the voice webhook rings: those seen in the
-- last 12 minutes). It said so through the app's server (POST /api/phone/token) with every new calling token, every
-- 10 minutes, all day, from every open phone, a background tab's too. Now it says so here, every few minutes, without
-- the app's server; the calling token lasts an hour. The server's way stays, for a page opened before.
--
-- phone_here(): the signed-in person counted in now, when they may take calls (an active administrator, account
-- manager or agent: lib/server/twilio.js CALLS_ROLES). Written at most once a minute.
--
-- Safe to run more than once.

create or replace function public.phone_here()
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint;
begin
  select u.id into v_me from public.users u
   where u.id = public.app_user_id() and u.status = 'active' and u.role in ('admin', 'manager', 'agent');
  if v_me is null then
    raise exception 'Calls in aren''t yours to take' using errcode = '42501';
  end if;
  insert into public.phone_presence (user_id, seen_at) values (v_me, now())
  on conflict (user_id) do update set seen_at = excluded.seen_at
   where public.phone_presence.seen_at < now() - interval '1 minute';
end $$;
revoke execute on function public.phone_here() from public, anon;
grant execute on function public.phone_here() to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270601100000_match_tool_fast.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270602100000_match_summary_no_counting.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270603100000_ring_cells_and_line_greetings.sql
-- ==============================================================================================================

-- Cells, and a managers' line of its own for Signature Marketing (Sean, Dec 2026, porting from Panterra).
--
-- "Do you and Mike want your direct lines (and the Signature line) to ring your cell phones too?" — "Yes, if we can
-- turn that on/off as needed." A call to someone (their direct line, a line that rings them, their extension, a call
-- back to a local caller ID) rings their cell as well as Lighthouse while they have it on; the cell hears "press 1"
-- first, so its own voicemail never takes the caller.
--
--   users.ring_cell     on or off, as they like (Profile)
--   users.cell_number   the cell it rings, as Twilio writes it (+17145550100)
--
-- The Signature Marketing toll-free (855): "a separate greeting for Signature Marketing and will only have the option
-- for 2 extensions to ring to for Mike and I", and "for a dial by name directory, please enter the 1st 3 letters of
-- the person's last name". A managers' line may now have its own greeting, and people of its own (ring_user_ids):
-- then only their extensions ring, the directory finds them by name, and a call with nothing dialed goes to their
-- voicemail. A managers' line with neither is as before (the shared greeting, every extension, the general voicemail).
--
--   phone_lines.greeting   what the line says first, in the AI voice (null: the shared managers' greeting)
--
-- Safe to run more than once.

alter table public.users add column if not exists ring_cell boolean not null default false;
alter table public.users add column if not exists cell_number text;
do $$ begin
  alter table public.users add constraint users_cell_number_e164 check (cell_number ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$');
exception when duplicate_object then null;
end $$;

alter table public.phone_lines add column if not exists greeting text;
do $$ begin
  alter table public.phone_lines add constraint phone_lines_greeting_length check (length(greeting) <= 600);
exception when duplicate_object then null;
end $$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270604100000_bills_recount_invalid.sql
-- ==============================================================================================================

-- A bill for what was produced, recounted while it is unpaid (Sean, Dec 2026, Rural-Munson Agency: "this one … should
-- be showing $0 instead of $70 like it shows on his program funding overdue notice. When I clicked on the $70, it
-- shows the correct invalid update and balance owed $0").
--
-- A bill ('monthly': a month's, or half a month's, leads and appointments at the project's rates) was counted once,
-- the day its period ended, and kept: an appointment or lead marked invalid after that still stood on it. Its
-- listing (payment_items) counts the period as it is now, so the two disagreed. Now an unpaid bill is recounted the
-- same way as the listing: on Payments Due and a project's Program Funding (as they open), and each morning before
-- the payment reminders, which no longer go out for a bill that comes to $0. A paid bill, or one removed, is kept
-- as it was.
--
--   recount_monthly_bills(p_projects)   the unpaid bills of these projects (null: every project), recounted;
--                                       how many changed. Internal (the daily run).
--   refresh_my_bills(p_project)         the same, for the projects the signed-in person sees the funding of (an
--                                       administrator, every one; a Sales Rep, their clients'); null: all of them
--
-- Safe to run more than once.

create or replace function public.recount_monthly_bills(p_projects bigint[] default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  with bills as (
    select pp.id, pp.project_id, pp.period as p_from,
           case when pp.label like '%–%' and extract(day from pp.period) = 1 then pp.period + 13
                else (date_trunc('month', pp.period) + interval '1 month - 1 day')::date end as p_to
      from public.project_payments pp
     where pp.kind = 'monthly' and pp.paid_at is null and pp.removed_at is null and pp.period is not null
       and (p_projects is null or pp.project_id = any (p_projects))
  ), periods as (
    select distinct b.p_from, b.p_to from bills b
  ), ev as (
    -- Each period counted once, as the listing and the bill count it (invalid ones left out).
    select pe.p_from, pe.p_to, e.project_id,
           count(*) filter (where e.kind = 'lead' and e.invalid is not true) as leads,
           count(*) filter (where e.kind = 'appointment' and e.invalid is not true) as appts
      from periods pe
      cross join lateral public.report_events(pe.p_from, pe.p_to) e
     where p_projects is null or e.project_id = any (p_projects)
     group by pe.p_from, pe.p_to, e.project_id
  ), now_is as (
    select b.id,
           case when coalesce(f.plan, 'monthly') = 'monthly' then coalesce(ev.leads, 0) else 0 end::int as leads,
           case when coalesce(f.plan, 'monthly') = 'monthly' or not coalesce(f.appts_included, false) then coalesce(ev.appts, 0) else 0 end::int as appts,
           coalesce(p.bill_lead_rate, 0) as lrate, coalesce(p.bill_appointment_rate, 0) as arate
      from bills b
      join public.projects p on p.id = b.project_id
      left join public.project_funding f on f.project_id = b.project_id
      left join ev on ev.project_id = b.project_id and ev.p_from = b.p_from and ev.p_to = b.p_to
  )
  update public.project_payments pp
     set leads = n.leads, appts = n.appts, amount = n.leads * n.lrate + n.appts * n.arate
    from now_is n
   where pp.id = n.id
     and (pp.amount is distinct from n.leads * n.lrate + n.appts * n.arate or pp.leads is distinct from n.leads or pp.appts is distinct from n.appts);
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke execute on function public.recount_monthly_bills(bigint[]) from public, anon, authenticated;

create or replace function public.refresh_my_bills(p_project bigint default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
  v_ids bigint[];
begin
  if v_me is null then return 0; end if;
  select array_agg(p.id) into v_ids
    from public.projects p
    join public.companies c on c.id = p.company_id
   where p.deleted_at is null
     and (p_project is null or p.id = p_project)
     and (public.is_admin() or c.sales_rep_id = v_me)
     and exists (select 1 from public.project_payments pp
                  where pp.project_id = p.id and pp.kind = 'monthly' and pp.paid_at is null and pp.removed_at is null);
  if v_ids is null then return 0; end if;
  return public.recount_monthly_bills(v_ids);
end $$;
revoke execute on function public.refresh_my_bills(bigint) from public, anon;
grant execute on function public.refresh_my_bills(bigint) to authenticated;

-- The Sales Rep's 5 days' notice, as before (20270114100000), the bills recounted first and none for one at $0.
create or replace function public.send_payment_reminders(p_day date)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := 0;
  v_to bigint[];
  v_done record;
  r record;
begin
  perform public.recount_monthly_bills(null);
  for r in
    select pp.id, pp.label, pp.amount, pp.due_date, pp.project_id, p.name as project, c.name as client, c.sales_rep_id,
           f.leads as bought_leads, f.appts as bought_appts
      from public.project_payments pp
      join public.projects p on p.id = pp.project_id and p.deleted_at is null
      join public.companies c on c.id = p.company_id
      left join public.project_funding f on f.project_id = pp.project_id
     where pp.paid_at is null and pp.removed_at is null and pp.rep_reminded_at is null
       and pp.amount > 0
       and pp.due_date between p_day and p_day + 5
     for update of pp skip locked
  loop
    v_to := case when r.sales_rep_id is not null then array[r.sales_rep_id]
                 else array(select u.id from public.users u where u.role = 'admin' and u.status = 'active' and u.deleted_at is null) end;
    select * into v_done from public.project_delivered(r.project_id);
    perform public.notify_users(
      v_to, 'system',
      left(format('Payment due %s: %s · %s', to_char(r.due_date, 'FMMon FMDD'), r.client, to_char(r.amount, 'FM$999,999,990.00')), 160),
      left(concat_ws(' · ', r.project, r.label,
        format('Leads %s%s delivered', v_done.leads, case when coalesce(r.bought_leads, 0) > 0 then format(' of %s', r.bought_leads) else '' end),
        format('appointments %s%s', v_done.appts, case when coalesce(r.bought_appts, 0) > 0 then format(' of %s', r.bought_appts) else '' end)), 1000),
      '/payments', 'payment_due');
    update public.project_payments set rep_reminded_at = now() where id = r.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
revoke execute on function public.send_payment_reminders(date) from public, anon, authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270605100000_import_appt_notices_none.sql
-- ==============================================================================================================

-- An import or reload sends no appointment notices at all (Sean, Dec 2026: "I'm still getting these notifications
-- after loading new clients from the old system"). 20270430100000 stopped telling the client; the administrators
-- and the client's Sales Rep/watchers still heard "N appointments set for X · set by <whoever imported>" for every
-- old appointment a list brought in. Now none of them do: tg_notify_appointments says nothing while the request is
-- the import's (x-lighthouse-import). Appointments set, confirmed, cancelled or reset in the app tell them as before;
-- the importer still gets "Import finished".
--
-- Safe to run again.

do $$
declare
  def text;
begin
  if to_regprocedure('public.is_import_request()') is null then
    raise warning 'import appointment notices: is_import_request() missing (run 20270430100000 first); nothing changed';
    return;
  end if;
  select pg_get_functiondef('public.tg_notify_appointments'::regproc) into def;
  if position('if public.is_import_request() then return null; end if;' in def) > 0 then
    return;
  end if;
  -- Any spacing or line ends (a function pasted into the SQL editor from Windows keeps its \r\n).
  if def !~ '\mbegin\s+for r in' then
    raise warning 'import appointment notices: tg_notify_appointments() not as expected; an import still tells the administrators';
    return;
  end if;
  execute regexp_replace(def, '\mbegin(\s+)for r in',
    'begin\1-- An import''s appointments: nobody told (Sean, Dec 2026).\1if public.is_import_request() then return null; end if;\1for r in');
end $$;

-- ==============================================================================================================
-- 20270606100000_manager_projects_worked.sql
-- ==============================================================================================================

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

-- ==============================================================================================================
-- 20270607100000_voicemail_forward.sql
-- ==============================================================================================================

-- Voicemails forwarded in Lighthouse (Sean, Dec 2026: "I just received a voicemail for Jen. Need a way to forward
-- notifications and voicemails to other managers, admins, clients, & agents"), and the general voicemail's
-- transcript.
--
-- 1. phone_voicemail_forward(sid, users, note): an administrator or manager passes on a voicemail they were left
--    (its notice is theirs): each person picked gets the same notice, from them, with "Forwarded by <name>[: note]"
--    before its transcript, and may play it (phone_voicemail_access). Only to people they may message
--    (getMessageRecipients: an administrator anyone; a manager the administrators, the managers, and the people
--    on their projects). The number sent to.
-- 2. phone_voicemail_transcript: the general voicemail's notice too ("General voicemail from …"; it matched only
--    "Voicemail from …", so a general voicemail never had its words).
--
-- Safe to run again.

create or replace function public.phone_voicemail_transcript(p_recording text, p_text text)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if p_recording !~ '^RE[0-9a-fA-F]{32}$' or nullif(btrim(p_text), '') is null then
    return 0;
  end if;
  update public.notifications
     set body = left(body || E'\nTranscript: ' || btrim(p_text), 6000)
   where kind = 'system'
     and title ~ '^(General v|V)oicemail from '
     and strpos(body, '/api/phone/recordings/' || p_recording) > 0
     and strpos(body, E'\nTranscript: ') = 0;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.phone_voicemail_forward(p_sid text, p_users bigint[], p_note text default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_name  text;
  n       public.notifications;
  v_reach bigint[];
  v_to    bigint[];
  v_note  text := nullif(btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), '');
  v_line  text;
  v_body  text;
  v_at    integer;
begin
  if v_me is null or not public.is_manager() then
    raise exception 'Only administrators and managers forward voicemails' using errcode = '42501';
  end if;
  if coalesce(p_sid, '') !~ '^RE[0-9a-fA-F]{32}$' then
    raise exception 'No such voicemail' using errcode = '22023';
  end if;
  -- Their own notice of it: what they were left (or were forwarded) is theirs to pass on.
  select * into n from public.notifications
   where user_id = v_me and kind = 'system' and title ~ '^(General v|V)oicemail from '
     and strpos(body, '/api/phone/recordings/' || p_sid) > 0
   order by id limit 1;
  if not found then
    raise exception 'That voicemail isn''t yours to forward' using errcode = '42501';
  end if;

  -- Who they may message (as getMessageRecipients).
  if public.is_admin() then
    v_reach := array(select id from public.users where status = 'active' and deleted_at is null);
  else
    v_reach := array(
      select id from public.users where status = 'active' and deleted_at is null and role in ('admin', 'manager')
      union
      select (x)::bigint from jsonb_array_elements(coalesce(public.message_projects(), '[]'::jsonb)) p,
                              jsonb_array_elements_text(coalesce(p -> 'people', '[]'::jsonb)) x);
  end if;
  v_to := array(
    select distinct u.id from public.users u
     where u.id = any(coalesce(p_users, '{}')) and u.id = any(v_reach) and u.id <> v_me
       and u.status = 'active' and u.deleted_at is null);
  if cardinality(v_to) = 0 then
    return 0;
  end if;

  select coalesce(nullif(concat_ws(' ', first_name, last_name), ''), email, 'Lighthouse user') into v_name from public.users where id = v_me;
  v_line := 'Forwarded by ' || v_name || coalesce(': ' || left(v_note, 300), '');
  -- Who passed it on before is replaced; the line goes before the transcript, which stays last.
  v_body := regexp_replace(n.body, E'\\nForwarded by [^\\n]*', '', 'g');
  v_at := strpos(v_body, E'\nTranscript: ');
  v_body := case when v_at > 0 then substr(v_body, 1, v_at - 1) || E'\n' || v_line || substr(v_body, v_at)
                 else v_body || E'\n' || v_line end;

  insert into public.notifications (user_id, sender_id, kind, title, body, link)
  select x, v_me, 'system', n.title, left(v_body, 6000), n.link from unnest(v_to) x;
  insert into public.phone_voicemail_access (recording_sid, user_id)
  select p_sid, x from unnest(v_to) x on conflict do nothing;
  return cardinality(v_to);
end $$;

revoke execute on function public.phone_voicemail_forward(text, bigint[], text) from public, anon;
grant execute on function public.phone_voicemail_forward(text, bigint[], text) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270608100000_qa_hold_manager.sql
-- ==============================================================================================================

-- Quality QA's Manager is whoever did the work (Sean, Dec 2026: "System is still showing me as the manager if I save
-- anything on a given record that's in QA. The actual lead record shows the correct manager name"). A lead or
-- appointment held for QA was put down to whoever saved its result; from now on (holdDelivery) it is who set its
-- appointment, else who developed the lead, as on the lead sheet. This puts right the ones waiting now (held, held
-- back, or being sent), so the right manager sees them, and is told when one is held back.
--
-- Safe to run again.

update public.delivery_holds h
   set user_id = o.owner
  from (
    select w.id,
           coalesce(
             (select u.id from public.appointments a join public.users u on u.id = a.user_id
               where a.id = w.appointment_id and u.role <> 'client'),
             (select u.id from public.leads l join public.users u on u.id = l.dbdv_user_id
               where l.id = w.lead_id and u.role <> 'client')) as owner
      from public.delivery_holds w
     where w.status in ('held', 'failed', 'sending')
  ) o
 where o.id = h.id
   and o.owner is not null
   and h.user_id is distinct from o.owner;

-- ==============================================================================================================
-- 20270609100000_activity_log_relevant.sql
-- ==============================================================================================================

-- The Activity Log kept low and relevant (Sean, Dec 2026: "I don't see why we'd need to keep a log of every
-- process/lead update… What about not logging the recorded a call stuff & just keep the log of when leads/appts are
-- developed, texts/emails sent, etc? That would probably keep the list low and relevant"; Darcy: "If we use for a
-- long time, the pagination number could easily reach 100,000").
--
-- The app no longer records everyday work (logActivity's ROUTINE_ACTIVITY), and a call only when it develops
-- something. This does the same to what is there already, and keeps the log to its last 90 days:
--   1. "Recorded a call" (lead.call): one that developed a lead, set an appointment, or was news of one (confirmed,
--      rescheduled, cancelled) is kept, as lead.developed, appointment.set or appointment.update; the rest go.
--   2. Everyday work goes: lead edits, notes, coverage, call-back reminders, policy files added, failed texts,
--      appointments moved on the calendar, calendar blocks and notes, profile photos, training reordered.
--   3. Anything older than 90 days goes, now and every night at 03:45 UTC (activity-log-cleanup, where pg_cron is
--      installed). Sign-ins this month and the last 30 days' usage are unchanged.
--   4. activity_summary(): Last active is also when they last had Lighthouse open (user_seen, through seen_of()), so
--      someone whose older entries have gone isn't shown as never active.
--
-- Safe to run again.

-- 1. Calls: kept only when they developed something, named for what they did.
with results as (
  select name,
         bool_or(effect = 'appointment') as appt,
         bool_or(effect in ('confirm', 'not_confirmed', 'appointment_invalid', 'reschedule')) as notice,
         bool_or(coalesce(delivers, false)) as delivers
    from public.call_results group by name
)
update public.activity_log a
   set action = case when r.appt then 'appointment.set' when r.notice then 'appointment.update' else 'lead.developed' end
  from results r
 where a.action = 'lead.call' and a.detail = r.name and (r.delivers or r.notice);
delete from public.activity_log where action = 'lead.call';

-- 2. Everyday work.
delete from public.activity_log
 where action in ('lead.update', 'lead.notes', 'lead.coverage', 'lead.reminder', 'lead.call_back', 'lead.file',
                  'lead.text_failed', 'appointment.moved', 'calendar.block', 'calendar.unblock', 'calendar.note',
                  'calendar.note_remove', 'profile.photo', 'profile.photo_remove', 'training.reorder');

-- 3. The last 90 days, kept so every night.
delete from public.activity_log where created_at < now() - interval '90 days';
do $$
begin
  if to_regclass('cron.job') is null then
    raise notice 'pg_cron is not installed: the Activity Log is not cleared each night';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'activity-log-cleanup';
  perform cron.schedule('activity-log-cleanup', '45 3 * * *',
    $job$delete from public.activity_log where created_at < now() - interval '90 days'$job$);
end $$;

-- 4. Last active: their latest entry, or when they last had Lighthouse open, whichever is later.
create or replace function public.activity_summary()
returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'last_active' desc nulls last), '[]'::jsonb)
    from (
      select jsonb_build_object(
               'user_id',        u.id,
               'first_name',     u.first_name,
               'last_name',      u.last_name,
               'email',          u.email,
               'role',           u.role,
               'logins_month',   count(a.id) filter (where a.action = 'sign_in' and a.created_at >= date_trunc('month', now())),
               'logins_30d',     count(a.id) filter (where a.action = 'sign_in' and a.created_at >= now() - interval '30 days'),
               'actions_30d',    count(a.id) filter (where a.action <> 'sign_in' and a.created_at >= now() - interval '30 days'),
               'last_active',    greatest(max(a.created_at), max(s.seen_at))
             ) as x
        from public.users u
        left join public.activity_log a on a.user_id = u.id
        -- Read through seen_of(), as the chat does (user_seen itself is read only through it), one person at a time.
        left join lateral public.seen_of(array[u.id]) s on true
       group by u.id, u.first_name, u.last_name, u.email, u.role
    ) t;
$$;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270610100000_incoming_call_lead.sql
-- ==============================================================================================================

-- A call coming in, on the lead of whoever takes it (Sean, Dec 2026: "if an incoming call comes in for Jen & it was
-- from a lead she called earlier in the day, the system could pop up the name of the business that she could click on
-- to open the lead record. The recording would attach to the lead too").
--
-- Each person a call rings, rings with the lead they last called that number on (the voice webhook's leadForCaller),
-- and their leg of the call is kept on it. When one of them answers, the call in, as a whole, moves to that lead too,
-- so the lead's Conversation shows it answered, with its recording. phone_calls is written only through functions
-- (the server's role reads it): this is that one.
--
-- Safe to run again.

create or replace function public.phone_call_taken_lead(p_parent text, p_lead bigint)
returns void
language sql security definer set search_path = public as $$
  update public.phone_calls
     set lead_id = l.id
    from public.leads l
   where l.id = p_lead and l.deleted_at is null
     and phone_calls.call_sid = p_parent and phone_calls.user_id is null and phone_calls.direction = 'in';
$$;
revoke execute on function public.phone_call_taken_lead(text, bigint) from public, anon, authenticated;
grant execute on function public.phone_call_taken_lead(text, bigint) to service_role;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270611100000_billing.sql
-- ==============================================================================================================

-- Billing, phase 1 (Sean, Dec 2026: "have a way to filter by monthly billing projects (paid monthly or 1st & 15th)…
-- If I was running billing for all of my projects on the 16th, I would want to show by project the # of leads that
-- were developed from the 1st through the 16th and the # of appts that were held with appt dates from the 1st through
-- the 16th (not appts set in those dates)… For the appts, the system would know if they were already added to a prior
-- invoice to show they were already paid for. An invalid appt could show on an invoice… but we reschedule it the
-- following month and it's valid… that would come up on the next invoice").
--
--   invoices        an invoice for a project's billing: its date, the days it covers, its charges as edited (lines),
--                   its total, whether it lists the leads by name, and (phase 3) its PDF and when it was emailed.
--                   Written in phase 2 (the invoice editor); voided, it no longer counts.
--   invoice_items   the leads and appointments on an invoice, by name, with the day, the status and the producer;
--                   billed: paid for on it (an invalid appointment is listed, credited, and billed later when it's
--                   rescheduled and valid). Manual ones (added by hand) have no lead or appointment.
--   billing_rows(from, to)   every project the signed-in person bills (an administrator, every client's; a Sales Rep,
--                   their clients'), with what it produced in those days: the leads developed and the appointments
--                   with their appointment date in them (held, not set), each with its name, status and whether a
--                   prior invoice has billed it already. At the project's billing rates. Up to 400 days.
--
-- Safe to run again.

create table if not exists public.invoices (
  id            bigint generated always as identity primary key,
  project_id    bigint not null references public.projects(id) on delete cascade,
  company_id    bigint references public.companies(id) on delete set null,
  payment_id    bigint references public.project_payments(id) on delete set null,
  invoice_date  date not null,
  period_from   date,
  period_to     date,
  show_leads    boolean not null default true,
  lines         jsonb not null default '[]'::jsonb,
  total         numeric(12, 2) not null default 0,
  note          text check (length(note) <= 2000),
  pdf_path      text,
  emailed_at    timestamptz,
  emailed_to    text,
  voided_at     timestamptz,
  created_by    bigint references public.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (period_from is null or period_to is null or period_from <= period_to)
);
create index if not exists invoices_project on public.invoices (project_id, invoice_date desc);
create index if not exists invoices_company on public.invoices (company_id, invoice_date desc);

create table if not exists public.invoice_items (
  id              bigint generated always as identity primary key,
  invoice_id      bigint not null references public.invoices(id) on delete cascade,
  kind            text not null check (kind in ('lead', 'appointment')),
  lead_id         bigint references public.leads(id) on delete set null,
  appointment_id  bigint references public.appointments(id) on delete set null,
  name            text not null check (length(name) <= 300),
  on_date         date,
  status          text check (length(status) <= 80),
  producer        text check (length(producer) <= 120),
  billed          boolean not null default true,
  manual          boolean not null default false,
  sort            integer not null default 0
);
create unique index if not exists invoice_items_appt on public.invoice_items (invoice_id, appointment_id) where appointment_id is not null;
create unique index if not exists invoice_items_lead on public.invoice_items (invoice_id, lead_id) where lead_id is not null and kind = 'lead';
create index if not exists invoice_items_billed_appt on public.invoice_items (appointment_id) where billed and appointment_id is not null;
create index if not exists invoice_items_billed_lead on public.invoice_items (lead_id) where billed and kind = 'lead' and lead_id is not null;

-- Read by those who see the project's funding (an administrator; the client's Sales Rep); written only through the
-- invoice functions (phase 2).
alter table public.invoices enable row level security;
drop policy if exists invoices_read on public.invoices;
create policy invoices_read on public.invoices for select to authenticated using (public.sees_project_funding(project_id));
revoke all on public.invoices from anon, authenticated;
grant select on public.invoices to authenticated;
grant select on public.invoices to service_role;

alter table public.invoice_items enable row level security;
drop policy if exists invoice_items_read on public.invoice_items;
create policy invoice_items_read on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.sees_project_funding(i.project_id)));
revoke all on public.invoice_items from anon, authenticated;
grant select on public.invoice_items to authenticated;
grant select on public.invoice_items to service_role;

create or replace function public.billing_rows(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_admin boolean := public.is_admin();
  v_tz    text := public.business_tz();
  v_out   jsonb;
begin
  if v_me is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    return '[]'::jsonb;
  end if;
  with mine as (
    select p.id as pid, p.name as pname, c.id as cid, c.name as cname, c.sales_rep_id as rep,
           nullif(concat_ws(' ', u.first_name, u.last_name), '') as repname,
           coalesce(p.bill_lead_rate, 0) as lrate, coalesce(p.bill_appointment_rate, 0) as arate,
           f.plan, f.billing, f.stopped_at
      from public.projects p
      join public.companies c on c.id = p.company_id and c.deleted_at is null
      left join public.users u on u.id = c.sales_rep_id
      left join public.project_funding f on f.project_id = p.id
     where p.deleted_at is null and (v_admin or c.sales_rep_id = v_me)
  ),
  billed_before as (
    select it.kind, it.lead_id, it.appointment_id
      from public.invoice_items it
      join public.invoices i on i.id = it.invoice_id and i.voided_at is null
     where it.billed
  ),
  leads as (
    select coalesce(l.source_project_id, l.project_id) as pid, l.id as lead_id,
           coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id) as name,
           (l.promoted_at at time zone v_tz)::date as on_date,
           (l.call_result_dbdv = 'Lead-Invalid' or r.effect = 'lead_invalid') as invalid,
           exists (select 1 from billed_before b where b.kind = 'lead' and b.lead_id = l.id) as invoiced
      from public.leads l
      -- Developed by Signature's people (as the bills count them): not a client's own.
      join public.users du on du.id = l.dbdv_user_id and du.role in ('admin', 'manager', 'agent')
      left join public.call_results r on r.id = l.result_id
     where l.deleted_at is null and l.promoted_at is not null
       and l.promoted_at >= (p_from::timestamp at time zone v_tz) and l.promoted_at < ((p_to + 1)::timestamp at time zone v_tz)
  ),
  appts as (
    select coalesce(a.set_project_id, a.project_id) as pid, a.id as appointment_id, a.lead_id,
           coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id) as name,
           a.appt_date as on_date, a.appt_time,
           a.invalid_at is not null as invalid,
           public.appointment_update_status(a.client_result, a.appt_date, a.appt_time) as status,
           nullif(btrim(a.rep_name), '') as producer,
           exists (select 1 from billed_before b where b.kind = 'appointment' and b.appointment_id = a.id) as invoiced
      from public.appointments a
      join public.users su on su.id = a.user_id and su.role in ('admin', 'manager', 'agent')
      join public.leads l on l.id = a.lead_id and l.deleted_at is null
     where a.deleted_at is null and a.appt_date between p_from and p_to
  )
  select coalesce(jsonb_agg(row order by row->>'client', row->>'project'), '[]'::jsonb) into v_out
    from (
      select jsonb_build_object(
               'project_id', m.pid, 'project', m.pname, 'client_id', m.cid, 'client', m.cname,
               'sales_rep_id', m.rep, 'sales_rep', m.repname,
               'plan', m.plan, 'billing', m.billing, 'stopped', m.stopped_at is not null,
               'lead_rate', m.lrate, 'appt_rate', m.arate,
               'leads', (select coalesce(jsonb_agg(jsonb_build_object('lead_id', x.lead_id, 'name', x.name, 'on', x.on_date,
                           'invalid', x.invalid, 'invoiced', x.invoiced) order by x.on_date, x.name), '[]'::jsonb) from leads x where x.pid = m.pid),
               'appts', (select coalesce(jsonb_agg(jsonb_build_object('appointment_id', x.appointment_id, 'lead_id', x.lead_id, 'name', x.name,
                           'on', x.on_date, 'time', x.appt_time, 'invalid', x.invalid, 'status', x.status, 'producer', x.producer,
                           'invoiced', x.invoiced) order by x.on_date, x.name), '[]'::jsonb) from appts x where x.pid = m.pid),
               'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'date', i.invoice_date, 'from', i.period_from,
                           'to', i.period_to, 'total', i.total, 'emailed_at', i.emailed_at) order by i.invoice_date desc, i.id desc), '[]'::jsonb)
                              from public.invoices i where i.project_id = m.pid and i.voided_at is null
                               and coalesce(i.period_to, i.invoice_date) >= p_from and coalesce(i.period_from, i.invoice_date) <= p_to)
             ) as row
        from mine m
       where exists (select 1 from leads x where x.pid = m.pid) or exists (select 1 from appts x where x.pid = m.pid)
    ) t;
  return v_out;
end $$;
revoke execute on function public.billing_rows(date, date) from public, anon;
grant execute on function public.billing_rows(date, date) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270612100000_billing_sheet.sql
-- ==============================================================================================================

-- The monthly bill (Sean, Dec 2026: "the report I have to manually do for my monthly bill clients. Sheet1 shows the
-- production and what's billed and Sheet2 shows the cost breakdown for what we paid out and the profit/split… If this
-- could be a report I can pull in a spreadsheet that's archived in the system after I put in all the invoices… or, it
-- could automatically update throughout the billing period… good for projections on upcoming billing").
--
--   billing_rows(from, to)    as before, and also:
--     match leads             leads the Match Tool brought to the appointment project in the days (by when they were
--                             matched; nobody developed them), billed as leads: `match` true
--     cost                    for an administrator, what each lead and appointment was paid out: the pay events on it
--                             (a lead, its lead pay; an appointment, all its pay: setting, confirming, dec sheet…), net
--                             of chargebacks; null for anyone else
--   billing_clients(from, to) each client the caller bills (an administrator, all; a Sales Rep, theirs): its contact,
--                             how it pays (ACH, check, card), its Lighthouse fee (Signature Select) charged in the days,
--                             and how its projects are billed
--   billing_set_payment_type(client, type)   how a client pays: 'ach', 'check', 'card' or null
--   billing_sheets            a bill saved (archived): the days, the filters and the sheet as it was. Administrators.
--
-- Safe to run more than once.

alter table public.companies add column if not exists payment_type text check (payment_type in ('ach', 'check', 'card'));

create table if not exists public.billing_sheets (
  id          bigint generated always as identity primary key,
  period_from date not null,
  period_to   date not null,
  label       text not null default '' check (char_length(label) <= 200),
  filters     jsonb not null default '{}'::jsonb,
  sheet       jsonb not null,
  created_by  bigint references public.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists billing_sheets_period on public.billing_sheets (period_to desc, id desc);

alter table public.billing_sheets enable row level security;
drop policy if exists billing_sheets_admin on public.billing_sheets;
create policy billing_sheets_admin on public.billing_sheets for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.billing_sheets from anon, authenticated;
grant select, insert, delete on public.billing_sheets to authenticated;
grant select on public.billing_sheets to service_role;

create or replace function public.billing_rows(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_admin boolean := public.is_admin();
  v_tz    text := public.business_tz();
  v_out   jsonb;
begin
  if v_me is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    return '[]'::jsonb;
  end if;
  with mine as (
    select p.id as pid, p.name as pname, c.id as cid, c.name as cname, c.sales_rep_id as rep,
           nullif(concat_ws(' ', u.first_name, u.last_name), '') as repname,
           coalesce(p.bill_lead_rate, 0) as lrate, coalesce(p.bill_appointment_rate, 0) as arate,
           f.plan, f.billing, f.stopped_at
      from public.projects p
      join public.companies c on c.id = p.company_id and c.deleted_at is null
      left join public.users u on u.id = c.sales_rep_id
      left join public.project_funding f on f.project_id = p.id
     where p.deleted_at is null and (v_admin or c.sales_rep_id = v_me)
  ),
  billed_before as (
    select it.kind, it.lead_id, it.appointment_id
      from public.invoice_items it
      join public.invoices i on i.id = it.invoice_id and i.voided_at is null
     where it.billed
  ),
  leads as (
    -- Developed by Signature's people (as the bills count them): not a client's own.
    select coalesce(l.source_project_id, l.project_id) as pid, l.id as lead_id,
           coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id) as name,
           (l.promoted_at at time zone v_tz)::date as on_date, false as matched,
           (l.call_result_dbdv = 'Lead-Invalid' or r.effect = 'lead_invalid') as invalid,
           exists (select 1 from billed_before b where b.kind = 'lead' and b.lead_id = l.id) as invoiced
      from public.leads l
      join public.users du on du.id = l.dbdv_user_id and du.role in ('admin', 'manager', 'agent')
      left join public.call_results r on r.id = l.result_id
     where l.deleted_at is null and l.promoted_at is not null
       and l.promoted_at >= (p_from::timestamp at time zone v_tz) and l.promoted_at < ((p_to + 1)::timestamp at time zone v_tz)
    union all
    -- Brought by the Match Tool to the appointment project, as leads nobody developed: on the day they were matched.
    select coalesce(l.source_project_id, l.project_id), l.id,
           coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id),
           (l.matched_at at time zone v_tz)::date, true,
           (l.call_result_dbdv = 'Lead-Invalid' or r.effect = 'lead_invalid'),
           exists (select 1 from billed_before b where b.kind = 'lead' and b.lead_id = l.id)
      from public.leads l
      left join public.call_results r on r.id = l.result_id
     where l.deleted_at is null and l.matched_at is not null and l.stage = 'appt' and l.dbdv_user_id is null
       and l.matched_at >= (p_from::timestamp at time zone v_tz) and l.matched_at < ((p_to + 1)::timestamp at time zone v_tz)
  ),
  appts as (
    select coalesce(a.set_project_id, a.project_id) as pid, a.id as appointment_id, a.lead_id,
           coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id) as name,
           a.appt_date as on_date, a.appt_time,
           a.invalid_at is not null as invalid,
           public.appointment_update_status(a.client_result, a.appt_date, a.appt_time) as status,
           nullif(btrim(a.rep_name), '') as producer,
           exists (select 1 from billed_before b where b.kind = 'appointment' and b.appointment_id = a.id) as invoiced
      from public.appointments a
      join public.users su on su.id = a.user_id and su.role in ('admin', 'manager', 'agent')
      join public.leads l on l.id = a.lead_id and l.deleted_at is null
     where a.deleted_at is null and a.appt_date between p_from and p_to
  ),
  -- What each was paid out, for an administrator only.
  lead_cost as (
    select pe.lead_id, sum(pe.amount) as cost
      from public.pay_events pe
     where v_admin and pe.kind = 'lead' and pe.lead_id in (select x.lead_id from leads x)
     group by 1
  ),
  appt_cost as (
    select pe.appointment_id, sum(pe.amount) as cost
      from public.pay_events pe
     where v_admin and pe.appointment_id in (select x.appointment_id from appts x)
     group by 1
  )
  select coalesce(jsonb_agg(row order by row->>'client', row->>'project'), '[]'::jsonb) into v_out
    from (
      select jsonb_build_object(
               'project_id', m.pid, 'project', m.pname, 'client_id', m.cid, 'client', m.cname,
               'sales_rep_id', m.rep, 'sales_rep', m.repname,
               'plan', m.plan, 'billing', m.billing, 'stopped', m.stopped_at is not null,
               'lead_rate', m.lrate, 'appt_rate', m.arate,
               'leads', (select coalesce(jsonb_agg(jsonb_build_object('lead_id', x.lead_id, 'name', x.name, 'on', x.on_date, 'match', x.matched,
                           'invalid', x.invalid, 'invoiced', x.invoiced,
                           'cost', case when v_admin then coalesce(lc.cost, 0) end) order by x.on_date, x.name), '[]'::jsonb)
                           from leads x left join lead_cost lc on lc.lead_id = x.lead_id where x.pid = m.pid),
               'appts', (select coalesce(jsonb_agg(jsonb_build_object('appointment_id', x.appointment_id, 'lead_id', x.lead_id, 'name', x.name,
                           'on', x.on_date, 'time', x.appt_time, 'invalid', x.invalid, 'status', x.status, 'producer', x.producer,
                           'invoiced', x.invoiced,
                           'cost', case when v_admin then coalesce(ac.cost, 0) end) order by x.on_date, x.name), '[]'::jsonb)
                           from appts x left join appt_cost ac on ac.appointment_id = x.appointment_id where x.pid = m.pid),
               'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'date', i.invoice_date, 'from', i.period_from,
                           'to', i.period_to, 'total', i.total, 'emailed_at', i.emailed_at) order by i.invoice_date desc, i.id desc), '[]'::jsonb)
                              from public.invoices i where i.project_id = m.pid and i.voided_at is null
                               and coalesce(i.period_to, i.invoice_date) >= p_from and coalesce(i.period_from, i.invoice_date) <= p_to)
             ) as row
        from mine m
       where exists (select 1 from leads x where x.pid = m.pid) or exists (select 1 from appts x where x.pid = m.pid)
    ) t;
  return v_out;
end $$;
revoke execute on function public.billing_rows(date, date) from public, anon;
grant execute on function public.billing_rows(date, date) to authenticated;

-- Each client the caller bills, with what the monthly bill shows of it besides its production. The Lighthouse fee is
-- Signature Select's charges in the days, as select_charges() counts them (each month of a monthly term on its start
-- day, an annual term on its start; none after today).
create or replace function public.billing_clients(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_admin boolean := public.is_admin();
  v_out   jsonb;
begin
  if v_me is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'client_id', c.id, 'client', c.name, 'contact', nullif(btrim(c.contact_name), ''), 'payment_type', c.payment_type,
           'sales_rep_id', c.sales_rep_id, 'sales_rep', nullif(concat_ws(' ', u.first_name, u.last_name), ''),
           'lighthouse', (select coalesce(sum(t.amount), 0)
                            from public.select_terms t
                            cross join lateral (
                              select (t.starts_on + make_interval(months => m))::date as day
                                from generate_series(0, case when t.plan = 'monthly' then 600 else 0 end) m
                            ) d
                           where t.company_id = c.id and d.day between p_from and p_to
                             and d.day <= coalesce(t.ends_on, d.day) and d.day <= public.business_today()),
           'plans', (select coalesce(jsonb_agg(jsonb_build_object('plan', f.plan, 'billing', f.billing, 'stopped', f.stopped_at is not null)), '[]'::jsonb)
                       from public.projects p join public.project_funding f on f.project_id = p.id
                      where p.company_id = c.id and p.deleted_at is null)
         ) order by c.name, c.id), '[]'::jsonb) into v_out
    from public.companies c
    left join public.users u on u.id = c.sales_rep_id
   where c.deleted_at is null and (v_admin or c.sales_rep_id = v_me);
  return v_out;
end $$;
revoke execute on function public.billing_clients(date, date) from public, anon;
grant execute on function public.billing_clients(date, date) to authenticated;

create or replace function public.billing_set_payment_type(p_company bigint, p_type text)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  if p_type is not null and p_type not in ('ach', 'check', 'card') then
    raise exception 'Pick ACH, check or card' using errcode = '22023';
  end if;
  update public.companies c set payment_type = p_type, updated_at = now()
   where c.id = p_company and c.deleted_at is null and (public.is_admin() or c.sales_rep_id = v_me);
  if not found then
    raise exception 'That client isn''t yours to bill' using errcode = '42501';
  end if;
end $$;
revoke execute on function public.billing_set_payment_type(bigint, text) from public, anon;
grant execute on function public.billing_set_payment_type(bigint, text) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270613100000_invoices.sql
-- ==============================================================================================================

-- Invoices (Sean, Dec 2026, Billing phase 2): "one per project that can be sent out by a sales rep to their client… the
-- option of having one summary invoice for the given period"; "invoice numbers… you can start them from whatever # you
-- want and they'll grow from there"; "it should replace the payment due for monthly billing that's already setup. For
-- installments, the invoice can be created based on the upcoming installment that's due (with notes on the invoice for
-- all installments already paid on each invoice)".
--
--   invoices.number, due_date      its number (the next one, from the first number set under Billing: app_settings
--                                  'invoices' { first_number }) and when it is due
--   project_payments.invoice_id    a payment that is an invoice's (kind 'invoice')
--   project_payments.replaced_by   a bill for what was produced (kind 'monthly') that an invoice replaced
--   invoice_save(invoice)          saves one (new, or changed while it isn't paid), with its lines and the leads and
--                                  appointments on it, as an administrator or the client's Sales Rep:
--     a project billed monthly or on the 1st & 15th: its unpaid bills for days the invoice covers are replaced (taken
--       off, kept), and the invoice is the payment due in their place
--     an installment (payment_id): the invoice is that installment's; the payment stays as it is
--     any other: the invoice alone
--   invoice_void(id)               voided: its payment taken off, the bills it replaced put back
--   bill_project_months            no bill for days an invoice already covers
--   payments_due_rows              each payment's invoice (and number); no "so far" line for days an invoice covers
--
-- Safe to run more than once.

alter table public.invoices add column if not exists number integer;
alter table public.invoices add column if not exists due_date date;
create unique index if not exists invoices_number on public.invoices (number) where number is not null;
create index if not exists invoices_payment on public.invoices (payment_id) where payment_id is not null;

alter table public.project_payments add column if not exists invoice_id bigint;
-- An invoice's payment goes with it.
alter table public.project_payments drop constraint if exists project_payments_invoice_id_fkey;
alter table public.project_payments add constraint project_payments_invoice_id_fkey foreign key (invoice_id) references public.invoices(id) on delete cascade;
alter table public.project_payments add column if not exists replaced_by bigint references public.invoices(id) on delete set null;
create unique index if not exists project_payments_invoice on public.project_payments (invoice_id) where invoice_id is not null;

alter table public.project_payments drop constraint if exists project_payments_kind_check;
alter table public.project_payments add constraint project_payments_kind_check check (kind in ('installment', 'monthly', 'invoice'));
alter table public.project_payments drop constraint if exists project_payments_check;
alter table public.project_payments add constraint project_payments_check
  check ((kind = 'installment' and seq is not null) or (kind = 'monthly' and period is not null) or (kind = 'invoice' and invoice_id is not null));

-- The number the next invoice gets: one past the highest, and never below the first number set.
create or replace function public.invoice_next_number()
returns integer
language sql stable security definer set search_path = public as $$
  select greatest(coalesce((select max(number) from public.invoices), 0) + 1,
                  coalesce((select (value->>'first_number')::int from public.app_settings where key = 'invoices'), 1001));
$$;
revoke execute on function public.invoice_next_number() from public, anon;
grant execute on function public.invoice_next_number() to authenticated;

-- Who may make and change a project's invoices: an administrator, or its client's Sales Rep.
create or replace function public.invoices_mine(p_project bigint)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.projects p join public.companies c on c.id = p.company_id
     where p.id = p_project and p.deleted_at is null and (public.is_admin() or c.sales_rep_id = public.app_user_id()));
$$;
revoke execute on function public.invoices_mine(bigint) from public, anon;
grant execute on function public.invoices_mine(bigint) to authenticated;

create or replace function public.invoice_save(p_invoice jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_me      bigint := public.app_user_id();
  v_id      bigint := nullif(p_invoice->>'id', '')::bigint;
  v_project bigint := nullif(p_invoice->>'project_id', '')::bigint;
  v_payment bigint := nullif(p_invoice->>'payment_id', '')::bigint;
  v_date    date := coalesce(nullif(p_invoice->>'invoice_date', '')::date, public.business_today());
  v_due     date := nullif(p_invoice->>'due_date', '')::date;
  v_from    date := nullif(p_invoice->>'period_from', '')::date;
  v_to      date := nullif(p_invoice->>'period_to', '')::date;
  v_note    text := nullif(btrim(coalesce(p_invoice->>'note', '')), '');
  v_old     public.invoices%rowtype;
  v_company bigint;
  v_plan    text;
  v_lines   jsonb := '[]'::jsonb;
  v_total   numeric := 0;
  v_number  integer;
  v_leads   integer;
  v_appts   integer;
  v_pay     public.project_payments%rowtype;
  l         jsonb;
  it        jsonb;
  v_qty     numeric;
  v_rate    numeric;
  v_amt     numeric;
  v_n       integer := 0;
  v_clash   text;
begin
  if v_me is null then raise exception 'Sign in again' using errcode = '42501'; end if;
  if v_id is not null then
    select * into v_old from public.invoices where id = v_id for update;
    if v_old.id is null or v_old.voided_at is not null then
      raise exception 'That invoice was voided or no longer exists' using errcode = '22023';
    end if;
    v_project := v_old.project_id;
    v_payment := v_old.payment_id;
    if exists (select 1 from public.project_payments pp where pp.invoice_id = v_id and pp.paid_at is not null)
       or (v_payment is not null and exists (select 1 from public.project_payments pp where pp.id = v_payment and pp.paid_at is not null and pp.kind = 'invoice')) then
      raise exception 'This invoice is marked paid. Mark it unpaid on Payments Due to change it' using errcode = '22023';
    end if;
  end if;
  if v_project is null or not public.invoices_mine(v_project) then
    raise exception 'That project isn''t yours to invoice' using errcode = '42501';
  end if;
  if v_from is not null and v_to is not null and v_from > v_to then
    raise exception 'The days billed end before they start' using errcode = '22023';
  end if;
  if v_note is not null and length(v_note) > 2000 then
    raise exception 'Keep the note to 2,000 characters' using errcode = '22023';
  end if;
  select company_id into v_company from public.projects where id = v_project;
  select plan into v_plan from public.project_funding where project_id = v_project;
  if v_payment is not null and not exists (
    select 1 from public.project_payments pp where pp.id = v_payment and pp.project_id = v_project and pp.kind = 'installment') then
    raise exception 'That installment isn''t this project''s' using errcode = '22023';
  end if;

  -- The lines, each its amount worked out here; the total of them.
  if jsonb_typeof(p_invoice->'lines') <> 'array' or jsonb_array_length(p_invoice->'lines') = 0 then
    raise exception 'Add a line to the invoice' using errcode = '22023';
  end if;
  if jsonb_array_length(p_invoice->'lines') > 50 then
    raise exception 'Keep an invoice to 50 lines' using errcode = '22023';
  end if;
  for l in select * from jsonb_array_elements(p_invoice->'lines') loop
    if nullif(btrim(coalesce(l->>'label', '')), '') is null then
      raise exception 'Every line needs a description' using errcode = '22023';
    end if;
    v_qty := coalesce(nullif(l->>'qty', '')::numeric, 1);
    v_rate := coalesce(nullif(l->>'rate', '')::numeric, 0);
    if abs(v_qty) > 100000 or abs(v_rate) > 1000000 then
      raise exception 'A line''s quantity or price is too large' using errcode = '22023';
    end if;
    v_amt := round(v_qty * v_rate, 2);
    v_total := v_total + v_amt;
    v_lines := v_lines || jsonb_build_object('key', nullif(l->>'key', ''), 'label', left(btrim(l->>'label'), 200), 'qty', v_qty, 'rate', v_rate, 'amount', v_amt);
  end loop;
  if v_total < 0 then
    raise exception 'An invoice can''t come to less than $0' using errcode = '22023';
  end if;

  -- The leads and appointments on it: each of the project's (or manual), none billed on another invoice already.
  if jsonb_typeof(coalesce(p_invoice->'items', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_invoice->'items', '[]'::jsonb)) > 2000 then
    raise exception 'Too many leads and appointments for one invoice' using errcode = '22023';
  end if;
  for it in select * from jsonb_array_elements(coalesce(p_invoice->'items', '[]'::jsonb)) loop
    if it->>'kind' not in ('lead', 'appointment') then
      raise exception 'Each item is a lead or an appointment' using errcode = '22023';
    end if;
    if nullif(btrim(coalesce(it->>'name', '')), '') is null then
      raise exception 'Every lead and appointment needs a name' using errcode = '22023';
    end if;
    if it->>'kind' = 'appointment' and nullif(it->>'appointment_id', '') is not null then
      if not exists (select 1 from public.appointments a where a.id = (it->>'appointment_id')::bigint and coalesce(a.set_project_id, a.project_id) = v_project) then
        raise exception 'An appointment on it isn''t this project''s' using errcode = '22023';
      end if;
      if coalesce((it->>'billed')::boolean, true) then
        select i.number::text into v_clash
          from public.invoice_items x join public.invoices i on i.id = x.invoice_id and i.voided_at is null
         where x.appointment_id = (it->>'appointment_id')::bigint and x.billed and i.id is distinct from v_id limit 1;
        if v_clash is not null then
          raise exception '% is on invoice #% already', it->>'name', v_clash using errcode = '22023';
        end if;
      end if;
    elsif it->>'kind' = 'lead' and nullif(it->>'lead_id', '') is not null then
      if not exists (select 1 from public.leads x where x.id = (it->>'lead_id')::bigint and coalesce(x.source_project_id, x.project_id) = v_project) then
        raise exception 'A lead on it isn''t this project''s' using errcode = '22023';
      end if;
      if coalesce((it->>'billed')::boolean, true) then
        select i.number::text into v_clash
          from public.invoice_items x join public.invoices i on i.id = x.invoice_id and i.voided_at is null
         where x.kind = 'lead' and x.lead_id = (it->>'lead_id')::bigint and x.billed and i.id is distinct from v_id limit 1;
        if v_clash is not null then
          raise exception '% is on invoice #% already', it->>'name', v_clash using errcode = '22023';
        end if;
      end if;
    end if;
  end loop;

  if v_id is null then
    perform pg_advisory_xact_lock(hashtext('invoice_number'));
    v_number := public.invoice_next_number();
    insert into public.invoices (project_id, company_id, payment_id, number, invoice_date, due_date, period_from, period_to, show_leads, lines, total, note, created_by)
    values (v_project, v_company, v_payment, v_number, v_date, v_due, v_from, v_to, coalesce((p_invoice->>'show_leads')::boolean, false), v_lines, v_total, v_note, v_me)
    returning id into v_id;
  else
    v_number := v_old.number;
    update public.invoices set invoice_date = v_date, due_date = v_due, period_from = v_from, period_to = v_to,
           show_leads = coalesce((p_invoice->>'show_leads')::boolean, false), lines = v_lines, total = v_total, note = v_note, updated_at = now()
     where id = v_id;
    delete from public.invoice_items where invoice_id = v_id;
  end if;

  for it in select * from jsonb_array_elements(coalesce(p_invoice->'items', '[]'::jsonb)) loop
    v_n := v_n + 1;
    insert into public.invoice_items (invoice_id, kind, lead_id, appointment_id, name, on_date, status, producer, billed, manual, sort)
    values (v_id, it->>'kind',
            case when it->>'kind' = 'lead' then nullif(it->>'lead_id', '')::bigint
                 else (select a.lead_id from public.appointments a where a.id = nullif(it->>'appointment_id', '')::bigint) end,
            case when it->>'kind' = 'appointment' then nullif(it->>'appointment_id', '')::bigint end,
            left(btrim(it->>'name'), 200), nullif(it->>'on_date', '')::date,
            left(nullif(btrim(coalesce(it->>'status', '')), ''), 80), left(nullif(btrim(coalesce(it->>'producer', '')), ''), 120),
            coalesce((it->>'billed')::boolean, true),
            nullif(it->>'lead_id', '') is null and nullif(it->>'appointment_id', '') is null, v_n)
    on conflict do nothing;
  end loop;
  select count(*) filter (where kind = 'lead' and billed), count(*) filter (where kind = 'appointment' and billed)
    into v_leads, v_appts from public.invoice_items where invoice_id = v_id;

  -- Billed monthly or on the 1st & 15th: the invoice is the payment due, in place of the bills for the days it covers.
  if v_payment is null and v_plan = 'monthly' then
    update public.project_payments set removed_at = null, removed_by = null, replaced_by = null where replaced_by = v_id;
    if v_from is not null and v_to is not null then
      update public.project_payments pp set removed_at = now(), removed_by = v_me, replaced_by = v_id
       where pp.project_id = v_project and pp.kind = 'monthly' and pp.paid_at is null and pp.removed_at is null
         and pp.period <= v_to
         and (case when pp.label like '%–%' and extract(day from pp.period) = 1 then pp.period + 13
                   else (date_trunc('month', pp.period) + interval '1 month - 1 day')::date end) >= v_from;
    end if;
    select * into v_pay from public.project_payments where invoice_id = v_id;
    if v_pay.id is null then
      insert into public.project_payments (project_id, kind, period, label, due_date, amount, leads, appts, invoice_id)
      values (v_project, 'invoice', v_from, format('Invoice #%s', v_number), coalesce(v_due, v_date), v_total, v_leads, v_appts, v_id);
    else
      update public.project_payments set period = v_from, label = format('Invoice #%s', v_number), due_date = coalesce(v_due, v_date),
             amount = v_total, leads = v_leads, appts = v_appts, removed_at = null, removed_by = null
       where id = v_pay.id;
    end if;
  end if;
  return jsonb_build_object('id', v_id, 'number', v_number, 'total', v_total);
end $$;
revoke execute on function public.invoice_save(jsonb) from public, anon;
grant execute on function public.invoice_save(jsonb) to authenticated;

create or replace function public.invoice_void(p_invoice bigint)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  v_me  bigint := public.app_user_id();
  v_inv public.invoices%rowtype;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if v_inv.id is null or not public.invoices_mine(v_inv.project_id) then
    raise exception 'That invoice isn''t yours' using errcode = '42501';
  end if;
  if v_inv.voided_at is not null then return; end if;
  if exists (select 1 from public.project_payments pp where pp.invoice_id = p_invoice and pp.paid_at is not null) then
    raise exception 'This invoice is marked paid. Mark it unpaid on Payments Due to void it' using errcode = '22023';
  end if;
  update public.invoices set voided_at = now(), updated_at = now() where id = p_invoice;
  update public.project_payments set removed_at = now(), removed_by = v_me where invoice_id = p_invoice and removed_at is null;
  update public.project_payments set removed_at = null, removed_by = null, replaced_by = null where replaced_by = p_invoice;
end $$;
revoke execute on function public.invoice_void(bigint) from public, anon;
grant execute on function public.invoice_void(bigint) to authenticated;

-- The bills for what was produced (as 20270114100000), none for days an invoice already covers.
create or replace function public.bill_project_months(p_day date)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_day)::date;
  v_late boolean := extract(day from p_day) >= 15;
  m_from date := (date_trunc('month', p_day) - interval '1 month')::date;
  m_to date := (date_trunc('month', p_day) - interval '1 day')::date;
  s_from date := case when v_late then v_month else m_from + 14 end;
  s_to date := case when v_late then v_month + 13 else m_to end;
  s_due date := case when v_late then v_month + 14 else v_month end;
  v_count integer := 0;
  r record;
begin
  for r in
    with ev as (
      select 'monthly'::text as billing, e.project_id,
             count(*) filter (where e.kind = 'lead' and e.invalid is not true) as leads,
             count(*) filter (where e.kind = 'appointment' and e.invalid is not true) as appts
        from public.report_events(m_from, m_to) e group by e.project_id
      union all
      select 'semimonthly', e.project_id,
             count(*) filter (where e.kind = 'lead' and e.invalid is not true),
             count(*) filter (where e.kind = 'appointment' and e.invalid is not true)
        from public.report_events(s_from, s_to) e
       where exists (select 1 from public.project_funding x where x.billing = 'semimonthly' and x.stopped_at is null)
       group by e.project_id
    ), plans as (
      select f.*, p.start_date, p.end_date,
             coalesce(p.bill_lead_rate, 0) as lead_rate, coalesce(p.bill_appointment_rate, 0) as appt_rate,
             case when f.billing = 'semimonthly' then s_from else m_from end as period_from,
             case when f.billing = 'semimonthly' then s_to else m_to end as period_to
        from public.project_funding f
        join public.projects p on p.id = f.project_id and p.deleted_at is null
       where f.stopped_at is null
    )
    select pl.project_id, pl.billing, pl.period_from, pl.due_day, pl.first_due, pl.lead_rate, pl.appt_rate,
           case when pl.plan = 'monthly' then coalesce(ev.leads, 0) else 0 end as leads,
           case when pl.plan = 'monthly' or not pl.appts_included then coalesce(ev.appts, 0) else 0 end as appts
      from plans pl
      left join ev on ev.project_id = pl.project_id and ev.billing = pl.billing
     where pl.period_from >= date_trunc('month', coalesce(pl.first_due, pl.start_date, pl.period_from))::date
       and (pl.end_date is null or pl.period_from <= pl.end_date)
       -- Invoiced already (Sean, Dec 2026: the invoice replaces the bill).
       and not exists (select 1 from public.invoices i
                        where i.project_id = pl.project_id and i.voided_at is null and i.payment_id is null
                          and i.period_from <= pl.period_to and i.period_to >= pl.period_from)
  loop
    continue when r.leads * r.lead_rate + r.appts * r.appt_rate <= 0;
    insert into public.project_payments (project_id, kind, period, label, due_date, amount, leads, appts)
    values (r.project_id, 'monthly', r.period_from,
            case when r.billing = 'semimonthly' then format('%s–%s', to_char(s_from, 'FMMon FMDD'), to_char(s_to, 'FMDD, YYYY'))
                 else to_char(m_from, 'FMMonth YYYY') end,
            case when r.billing = 'semimonthly' then s_due
                 else make_date(extract(year from p_day)::int, extract(month from p_day)::int, coalesce(r.due_day, extract(day from r.first_due)::int, 15)) end,
            r.leads * r.lead_rate + r.appts * r.appt_rate, r.leads, r.appts)
    on conflict (project_id, period) where kind = 'monthly' do nothing;
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end $$;
revoke execute on function public.bill_project_months(date) from public, anon, authenticated;

-- Payments Due (as 20270517100000), each payment's invoice: an invoice's own, or the one made for an installment.
drop function if exists public.payments_due_rows(date);
create function public.payments_due_rows(p_today date)
returns table(
  id bigint, project_id bigint, project text, client_id bigint, client text, sales_rep_id bigint, sales_rep text,
  reminders boolean, kind text, plan text, billing text, seq integer, period date, period_to date, label text,
  due_date date, amount numeric, leads integer, appts integer, fees numeric, select_fee numeric,
  lead_rate numeric, appt_rate numeric, paid_at timestamptz, removed_at timestamptz,
  rep_reminded_at timestamptz, client_reminded_at timestamptz, invoice_id bigint, invoice_number integer)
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
         case when pp.kind = 'invoice' then inv.period_to
              when pp.kind <> 'monthly' then null
              when pp.label like '%–%' and extract(day from pp.period) = 1 then pp.period + 13
              else (date_trunc('month', pp.period) + interval '1 month - 1 day')::date end,
         pp.label, pp.due_date, pp.amount, pp.leads, pp.appts, pp.fees, pp.select_fee, m.lrate, m.arate,
         pp.paid_at, pp.removed_at, pp.rep_reminded_at, pp.client_reminded_at, inv.id, inv.number
    from public.project_payments pp
    join mine m on m.pid = pp.project_id
    left join public.project_funding f on f.project_id = pp.project_id
    left join lateral (
      select i.id, i.number, i.period_to from public.invoices i
       where i.voided_at is null and (i.id = pp.invoice_id or i.payment_id = pp.id)
       order by i.id desc limit 1
    ) inv on true
   where pp.removed_at is null
     and (pp.paid_at is null or pp.paid_at >= (p_today - 60)::timestamp)
  union all
  -- The period running now, for a program billing what is produced (not stopped): billed when it ends, unless an
  -- invoice covers its days already.
  select null::bigint, m.pid, m.pname, m.cid, m.cname, m.rep, m.repname, m.rem, 'accruing'::text, f.plan, f.billing, null::int,
         x.p_from, x.p_to,
         case when f.billing = 'semimonthly' then format('%s–%s (so far)', to_char(x.p_from, 'FMMon FMDD'), to_char(x.p_to, 'FMDD, YYYY'))
              else to_char(x.p_from, 'FMMonth YYYY') || ' (so far)' end,
         x.p_due,
         (case when f.plan = 'monthly' then coalesce(ev.leads, 0) else 0 end) * m.lrate
           + (case when f.plan = 'monthly' or not f.appts_included then coalesce(ev.appts, 0) else 0 end) * m.arate,
         case when f.plan = 'monthly' then coalesce(ev.leads, 0) else 0 end::int,
         case when f.plan = 'monthly' or not f.appts_included then coalesce(ev.appts, 0) else 0 end::int,
         0::numeric, 0::numeric, m.lrate, m.arate, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz,
         null::bigint, null::integer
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
     and (m.end_date is null or x.p_from <= m.end_date)
     and not exists (select 1 from public.invoices i
                      where i.project_id = f.project_id and i.voided_at is null and i.payment_id is null
                        and i.period_from <= x.p_to and i.period_to >= x.p_from);
end $$;
revoke all on function public.payments_due_rows(date) from public, anon;
grant execute on function public.payments_due_rows(date) to authenticated;

notify pgrst, 'reload schema';

-- ==============================================================================================================
-- 20270614100000_client_invoices.sql
-- ==============================================================================================================

-- A client's invoices on their end (Sean, Dec 2026): "Can we set it up to where clients only have view of the invoices
-- if/when they are sent? Or, an on/off switch at client level on admin side to allow billing info to show on their end?"
-- Both: a client's people see an invoice only when its client's switch is on (an administrator's, off to start with)
-- and the invoice has been sent to them (shared; emailing it will share it too), not voided.
--
--   companies.client_invoices      the switch: the client's people see the invoices sent to them
--   invoices.shared_at, shared_by  sent to the client (when, by whom); null: not seen on their end
--   invoice_share(id, on)          sent, or taken back (an administrator, or the client's Sales Rep)
--   invoices / invoice_items read  as before, and a client's people for their own invoices sent to them
--   my_invoices()                  a client's invoices sent to them, with whether each is paid
--
-- Safe to run more than once.

alter table public.companies add column if not exists client_invoices boolean not null default false;
comment on column public.companies.client_invoices is 'The client''s people see the invoices sent to them (Billing).';

alter table public.invoices add column if not exists shared_at timestamptz;
alter table public.invoices add column if not exists shared_by bigint references public.users(id) on delete set null;

-- Whether the signed-in person is one of the client's people who sees this invoice.
create or replace function public.invoice_client_sees(p_invoice bigint)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.invoices i join public.companies c on c.id = i.company_id
     where i.id = p_invoice and i.shared_at is not null and i.voided_at is null and c.client_invoices
       and public.app_role() = 'client' and c.id = public.app_company_id());
$$;
revoke execute on function public.invoice_client_sees(bigint) from public, anon;
grant execute on function public.invoice_client_sees(bigint) to authenticated;

drop policy if exists invoices_read on public.invoices;
create policy invoices_read on public.invoices for select to authenticated
  using (public.sees_project_funding(project_id) or public.invoice_client_sees(id));

drop policy if exists invoice_items_read on public.invoice_items;
create policy invoice_items_read on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.sees_project_funding(i.project_id))
         or public.invoice_client_sees(invoice_id));

create or replace function public.invoice_share(p_invoice bigint, p_on boolean)
returns timestamptz
language plpgsql volatile security definer set search_path = public as $$
declare
  v_me  bigint := public.app_user_id();
  v_inv public.invoices%rowtype;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if v_inv.id is null or not public.invoices_mine(v_inv.project_id) then
    raise exception 'That invoice isn''t yours' using errcode = '42501';
  end if;
  if p_on and v_inv.voided_at is not null then
    raise exception 'That invoice was voided' using errcode = '22023';
  end if;
  update public.invoices
     set shared_at = case when p_on then coalesce(shared_at, now()) end,
         shared_by = case when p_on then coalesce(shared_by, v_me) end
   where id = p_invoice;
  return case when p_on then coalesce(v_inv.shared_at, now()) end;
end $$;
revoke execute on function public.invoice_share(bigint, boolean) from public, anon;
grant execute on function public.invoice_share(bigint, boolean) to authenticated;

-- A client's invoices sent to them (their Invoices page), latest first, each with its project and whether it's paid.
create or replace function public.my_invoices()
returns table(id bigint, number integer, project text, invoice_date date, due_date date, period_from date, period_to date,
              total numeric, paid_at timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id, i.number, p.name, i.invoice_date, i.due_date, i.period_from, i.period_to, i.total,
         (select pp.paid_at from public.project_payments pp
           where (pp.invoice_id = i.id or pp.id = i.payment_id) and pp.removed_at is null
           order by (pp.invoice_id = i.id) desc limit 1)
    from public.invoices i
    join public.projects p on p.id = i.project_id
   where public.invoice_client_sees(i.id)
   order by i.invoice_date desc, i.number desc
   limit 500;
$$;
revoke execute on function public.my_invoices() from public, anon;
grant execute on function public.my_invoices() to authenticated;

notify pgrst, 'reload schema';

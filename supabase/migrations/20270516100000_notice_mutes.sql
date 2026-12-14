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

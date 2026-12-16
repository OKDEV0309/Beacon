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

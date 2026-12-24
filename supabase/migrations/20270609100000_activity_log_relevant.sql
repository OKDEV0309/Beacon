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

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

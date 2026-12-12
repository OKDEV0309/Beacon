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

-- The update's Date Closed column (Sean, Dec 2026: Sold Account with a date closed failed, "column "closed_on" of
-- relation "appointment_updates" does not exist"). 20270513100000 put update_appointment_status() in place whole,
-- writing appointment_updates.closed_on, but the column came from 20270502100000, which hadn't gone in on live.
-- Here both of the sale-date columns, only where missing.
--
-- Safe to run more than once.

alter table public.appointments add column if not exists sold_on date;
alter table public.appointment_updates add column if not exists closed_on date;

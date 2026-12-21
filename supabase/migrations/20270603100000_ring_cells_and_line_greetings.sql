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

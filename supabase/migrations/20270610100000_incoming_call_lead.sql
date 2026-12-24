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

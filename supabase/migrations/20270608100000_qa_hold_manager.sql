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

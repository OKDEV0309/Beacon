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

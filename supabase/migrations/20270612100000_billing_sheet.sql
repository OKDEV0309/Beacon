-- The monthly bill (Sean, Dec 2026: "the report I have to manually do for my monthly bill clients. Sheet1 shows the
-- production and what's billed and Sheet2 shows the cost breakdown for what we paid out and the profit/split… If this
-- could be a report I can pull in a spreadsheet that's archived in the system after I put in all the invoices… or, it
-- could automatically update throughout the billing period… good for projections on upcoming billing").
--
--   billing_rows(from, to)    as before, and also:
--     match leads             leads the Match Tool brought to the appointment project in the days (by when they were
--                             matched; nobody developed them), billed as leads: `match` true
--     cost                    for an administrator, what each lead and appointment was paid out: the pay events on it
--                             (a lead, its lead pay; an appointment, all its pay: setting, confirming, dec sheet…), net
--                             of chargebacks; null for anyone else
--   billing_clients(from, to) each client the caller bills (an administrator, all; a Sales Rep, theirs): its contact,
--                             how it pays (ACH, check, card), its Lighthouse fee (Signature Select) charged in the days,
--                             and how its projects are billed
--   billing_set_payment_type(client, type)   how a client pays: 'ach', 'check', 'card' or null
--   billing_sheets            a bill saved (archived): the days, the filters and the sheet as it was. Administrators.
--
-- Safe to run more than once.

alter table public.companies add column if not exists payment_type text check (payment_type in ('ach', 'check', 'card'));

create table if not exists public.billing_sheets (
  id          bigint generated always as identity primary key,
  period_from date not null,
  period_to   date not null,
  label       text not null default '' check (char_length(label) <= 200),
  filters     jsonb not null default '{}'::jsonb,
  sheet       jsonb not null,
  created_by  bigint references public.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists billing_sheets_period on public.billing_sheets (period_to desc, id desc);

alter table public.billing_sheets enable row level security;
drop policy if exists billing_sheets_admin on public.billing_sheets;
create policy billing_sheets_admin on public.billing_sheets for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.billing_sheets from anon, authenticated;
grant select, insert, delete on public.billing_sheets to authenticated;
grant select on public.billing_sheets to service_role;

create or replace function public.billing_rows(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_admin boolean := public.is_admin();
  v_tz    text := public.business_tz();
  v_out   jsonb;
begin
  if v_me is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    return '[]'::jsonb;
  end if;
  with mine as (
    select p.id as pid, p.name as pname, c.id as cid, c.name as cname, c.sales_rep_id as rep,
           nullif(concat_ws(' ', u.first_name, u.last_name), '') as repname,
           coalesce(p.bill_lead_rate, 0) as lrate, coalesce(p.bill_appointment_rate, 0) as arate,
           f.plan, f.billing, f.stopped_at
      from public.projects p
      join public.companies c on c.id = p.company_id and c.deleted_at is null
      left join public.users u on u.id = c.sales_rep_id
      left join public.project_funding f on f.project_id = p.id
     where p.deleted_at is null and (v_admin or c.sales_rep_id = v_me)
  ),
  billed_before as (
    select it.kind, it.lead_id, it.appointment_id
      from public.invoice_items it
      join public.invoices i on i.id = it.invoice_id and i.voided_at is null
     where it.billed
  ),
  leads as (
    -- Developed by Signature's people (as the bills count them): not a client's own.
    select coalesce(l.source_project_id, l.project_id) as pid, l.id as lead_id,
           coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id) as name,
           (l.promoted_at at time zone v_tz)::date as on_date, false as matched,
           (l.call_result_dbdv = 'Lead-Invalid' or r.effect = 'lead_invalid') as invalid,
           exists (select 1 from billed_before b where b.kind = 'lead' and b.lead_id = l.id) as invoiced
      from public.leads l
      join public.users du on du.id = l.dbdv_user_id and du.role in ('admin', 'manager', 'agent')
      left join public.call_results r on r.id = l.result_id
     where l.deleted_at is null and l.promoted_at is not null
       and l.promoted_at >= (p_from::timestamp at time zone v_tz) and l.promoted_at < ((p_to + 1)::timestamp at time zone v_tz)
    union all
    -- Brought by the Match Tool to the appointment project, as leads nobody developed: on the day they were matched.
    select coalesce(l.source_project_id, l.project_id), l.id,
           coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id),
           (l.matched_at at time zone v_tz)::date, true,
           (l.call_result_dbdv = 'Lead-Invalid' or r.effect = 'lead_invalid'),
           exists (select 1 from billed_before b where b.kind = 'lead' and b.lead_id = l.id)
      from public.leads l
      left join public.call_results r on r.id = l.result_id
     where l.deleted_at is null and l.matched_at is not null and l.stage = 'appt' and l.dbdv_user_id is null
       and l.matched_at >= (p_from::timestamp at time zone v_tz) and l.matched_at < ((p_to + 1)::timestamp at time zone v_tz)
  ),
  appts as (
    select coalesce(a.set_project_id, a.project_id) as pid, a.id as appointment_id, a.lead_id,
           coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id) as name,
           a.appt_date as on_date, a.appt_time,
           a.invalid_at is not null as invalid,
           public.appointment_update_status(a.client_result, a.appt_date, a.appt_time) as status,
           nullif(btrim(a.rep_name), '') as producer,
           exists (select 1 from billed_before b where b.kind = 'appointment' and b.appointment_id = a.id) as invoiced
      from public.appointments a
      join public.users su on su.id = a.user_id and su.role in ('admin', 'manager', 'agent')
      join public.leads l on l.id = a.lead_id and l.deleted_at is null
     where a.deleted_at is null and a.appt_date between p_from and p_to
  ),
  -- What each was paid out, for an administrator only.
  lead_cost as (
    select pe.lead_id, sum(pe.amount) as cost
      from public.pay_events pe
     where v_admin and pe.kind = 'lead' and pe.lead_id in (select x.lead_id from leads x)
     group by 1
  ),
  appt_cost as (
    select pe.appointment_id, sum(pe.amount) as cost
      from public.pay_events pe
     where v_admin and pe.appointment_id in (select x.appointment_id from appts x)
     group by 1
  )
  select coalesce(jsonb_agg(row order by row->>'client', row->>'project'), '[]'::jsonb) into v_out
    from (
      select jsonb_build_object(
               'project_id', m.pid, 'project', m.pname, 'client_id', m.cid, 'client', m.cname,
               'sales_rep_id', m.rep, 'sales_rep', m.repname,
               'plan', m.plan, 'billing', m.billing, 'stopped', m.stopped_at is not null,
               'lead_rate', m.lrate, 'appt_rate', m.arate,
               'leads', (select coalesce(jsonb_agg(jsonb_build_object('lead_id', x.lead_id, 'name', x.name, 'on', x.on_date, 'match', x.matched,
                           'invalid', x.invalid, 'invoiced', x.invoiced,
                           'cost', case when v_admin then coalesce(lc.cost, 0) end) order by x.on_date, x.name), '[]'::jsonb)
                           from leads x left join lead_cost lc on lc.lead_id = x.lead_id where x.pid = m.pid),
               'appts', (select coalesce(jsonb_agg(jsonb_build_object('appointment_id', x.appointment_id, 'lead_id', x.lead_id, 'name', x.name,
                           'on', x.on_date, 'time', x.appt_time, 'invalid', x.invalid, 'status', x.status, 'producer', x.producer,
                           'invoiced', x.invoiced,
                           'cost', case when v_admin then coalesce(ac.cost, 0) end) order by x.on_date, x.name), '[]'::jsonb)
                           from appts x left join appt_cost ac on ac.appointment_id = x.appointment_id where x.pid = m.pid),
               'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'date', i.invoice_date, 'from', i.period_from,
                           'to', i.period_to, 'total', i.total, 'emailed_at', i.emailed_at) order by i.invoice_date desc, i.id desc), '[]'::jsonb)
                              from public.invoices i where i.project_id = m.pid and i.voided_at is null
                               and coalesce(i.period_to, i.invoice_date) >= p_from and coalesce(i.period_from, i.invoice_date) <= p_to)
             ) as row
        from mine m
       where exists (select 1 from leads x where x.pid = m.pid) or exists (select 1 from appts x where x.pid = m.pid)
    ) t;
  return v_out;
end $$;
revoke execute on function public.billing_rows(date, date) from public, anon;
grant execute on function public.billing_rows(date, date) to authenticated;

-- Each client the caller bills, with what the monthly bill shows of it besides its production. The Lighthouse fee is
-- Signature Select's charges in the days, as select_charges() counts them (each month of a monthly term on its start
-- day, an annual term on its start; none after today).
create or replace function public.billing_clients(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_admin boolean := public.is_admin();
  v_out   jsonb;
begin
  if v_me is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'client_id', c.id, 'client', c.name, 'contact', nullif(btrim(c.contact_name), ''), 'payment_type', c.payment_type,
           'sales_rep_id', c.sales_rep_id, 'sales_rep', nullif(concat_ws(' ', u.first_name, u.last_name), ''),
           'lighthouse', (select coalesce(sum(t.amount), 0)
                            from public.select_terms t
                            cross join lateral (
                              select (t.starts_on + make_interval(months => m))::date as day
                                from generate_series(0, case when t.plan = 'monthly' then 600 else 0 end) m
                            ) d
                           where t.company_id = c.id and d.day between p_from and p_to
                             and d.day <= coalesce(t.ends_on, d.day) and d.day <= public.business_today()),
           'plans', (select coalesce(jsonb_agg(jsonb_build_object('plan', f.plan, 'billing', f.billing, 'stopped', f.stopped_at is not null)), '[]'::jsonb)
                       from public.projects p join public.project_funding f on f.project_id = p.id
                      where p.company_id = c.id and p.deleted_at is null)
         ) order by c.name, c.id), '[]'::jsonb) into v_out
    from public.companies c
    left join public.users u on u.id = c.sales_rep_id
   where c.deleted_at is null and (v_admin or c.sales_rep_id = v_me);
  return v_out;
end $$;
revoke execute on function public.billing_clients(date, date) from public, anon;
grant execute on function public.billing_clients(date, date) to authenticated;

create or replace function public.billing_set_payment_type(p_company bigint, p_type text)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  if p_type is not null and p_type not in ('ach', 'check', 'card') then
    raise exception 'Pick ACH, check or card' using errcode = '22023';
  end if;
  update public.companies c set payment_type = p_type, updated_at = now()
   where c.id = p_company and c.deleted_at is null and (public.is_admin() or c.sales_rep_id = v_me);
  if not found then
    raise exception 'That client isn''t yours to bill' using errcode = '42501';
  end if;
end $$;
revoke execute on function public.billing_set_payment_type(bigint, text) from public, anon;
grant execute on function public.billing_set_payment_type(bigint, text) to authenticated;

notify pgrst, 'reload schema';

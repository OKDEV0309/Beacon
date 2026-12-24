-- Billing, phase 1 (Sean, Dec 2026: "have a way to filter by monthly billing projects (paid monthly or 1st & 15th)…
-- If I was running billing for all of my projects on the 16th, I would want to show by project the # of leads that
-- were developed from the 1st through the 16th and the # of appts that were held with appt dates from the 1st through
-- the 16th (not appts set in those dates)… For the appts, the system would know if they were already added to a prior
-- invoice to show they were already paid for. An invalid appt could show on an invoice… but we reschedule it the
-- following month and it's valid… that would come up on the next invoice").
--
--   invoices        an invoice for a project's billing: its date, the days it covers, its charges as edited (lines),
--                   its total, whether it lists the leads by name, and (phase 3) its PDF and when it was emailed.
--                   Written in phase 2 (the invoice editor); voided, it no longer counts.
--   invoice_items   the leads and appointments on an invoice, by name, with the day, the status and the producer;
--                   billed: paid for on it (an invalid appointment is listed, credited, and billed later when it's
--                   rescheduled and valid). Manual ones (added by hand) have no lead or appointment.
--   billing_rows(from, to)   every project the signed-in person bills (an administrator, every client's; a Sales Rep,
--                   their clients'), with what it produced in those days: the leads developed and the appointments
--                   with their appointment date in them (held, not set), each with its name, status and whether a
--                   prior invoice has billed it already. At the project's billing rates. Up to 400 days.
--
-- Safe to run again.

create table if not exists public.invoices (
  id            bigint generated always as identity primary key,
  project_id    bigint not null references public.projects(id) on delete cascade,
  company_id    bigint references public.companies(id) on delete set null,
  payment_id    bigint references public.project_payments(id) on delete set null,
  invoice_date  date not null,
  period_from   date,
  period_to     date,
  show_leads    boolean not null default true,
  lines         jsonb not null default '[]'::jsonb,
  total         numeric(12, 2) not null default 0,
  note          text check (length(note) <= 2000),
  pdf_path      text,
  emailed_at    timestamptz,
  emailed_to    text,
  voided_at     timestamptz,
  created_by    bigint references public.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (period_from is null or period_to is null or period_from <= period_to)
);
create index if not exists invoices_project on public.invoices (project_id, invoice_date desc);
create index if not exists invoices_company on public.invoices (company_id, invoice_date desc);

create table if not exists public.invoice_items (
  id              bigint generated always as identity primary key,
  invoice_id      bigint not null references public.invoices(id) on delete cascade,
  kind            text not null check (kind in ('lead', 'appointment')),
  lead_id         bigint references public.leads(id) on delete set null,
  appointment_id  bigint references public.appointments(id) on delete set null,
  name            text not null check (length(name) <= 300),
  on_date         date,
  status          text check (length(status) <= 80),
  producer        text check (length(producer) <= 120),
  billed          boolean not null default true,
  manual          boolean not null default false,
  sort            integer not null default 0
);
create unique index if not exists invoice_items_appt on public.invoice_items (invoice_id, appointment_id) where appointment_id is not null;
create unique index if not exists invoice_items_lead on public.invoice_items (invoice_id, lead_id) where lead_id is not null and kind = 'lead';
create index if not exists invoice_items_billed_appt on public.invoice_items (appointment_id) where billed and appointment_id is not null;
create index if not exists invoice_items_billed_lead on public.invoice_items (lead_id) where billed and kind = 'lead' and lead_id is not null;

-- Read by those who see the project's funding (an administrator; the client's Sales Rep); written only through the
-- invoice functions (phase 2).
alter table public.invoices enable row level security;
drop policy if exists invoices_read on public.invoices;
create policy invoices_read on public.invoices for select to authenticated using (public.sees_project_funding(project_id));
revoke all on public.invoices from anon, authenticated;
grant select on public.invoices to authenticated;
grant select on public.invoices to service_role;

alter table public.invoice_items enable row level security;
drop policy if exists invoice_items_read on public.invoice_items;
create policy invoice_items_read on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.sees_project_funding(i.project_id)));
revoke all on public.invoice_items from anon, authenticated;
grant select on public.invoice_items to authenticated;
grant select on public.invoice_items to service_role;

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
    select coalesce(l.source_project_id, l.project_id) as pid, l.id as lead_id,
           coalesce(nullif(btrim(l.company_name), ''), nullif(btrim(l.contact_name), ''), 'Lead #' || l.id) as name,
           (l.promoted_at at time zone v_tz)::date as on_date,
           (l.call_result_dbdv = 'Lead-Invalid' or r.effect = 'lead_invalid') as invalid,
           exists (select 1 from billed_before b where b.kind = 'lead' and b.lead_id = l.id) as invoiced
      from public.leads l
      -- Developed by Signature's people (as the bills count them): not a client's own.
      join public.users du on du.id = l.dbdv_user_id and du.role in ('admin', 'manager', 'agent')
      left join public.call_results r on r.id = l.result_id
     where l.deleted_at is null and l.promoted_at is not null
       and l.promoted_at >= (p_from::timestamp at time zone v_tz) and l.promoted_at < ((p_to + 1)::timestamp at time zone v_tz)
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
  )
  select coalesce(jsonb_agg(row order by row->>'client', row->>'project'), '[]'::jsonb) into v_out
    from (
      select jsonb_build_object(
               'project_id', m.pid, 'project', m.pname, 'client_id', m.cid, 'client', m.cname,
               'sales_rep_id', m.rep, 'sales_rep', m.repname,
               'plan', m.plan, 'billing', m.billing, 'stopped', m.stopped_at is not null,
               'lead_rate', m.lrate, 'appt_rate', m.arate,
               'leads', (select coalesce(jsonb_agg(jsonb_build_object('lead_id', x.lead_id, 'name', x.name, 'on', x.on_date,
                           'invalid', x.invalid, 'invoiced', x.invoiced) order by x.on_date, x.name), '[]'::jsonb) from leads x where x.pid = m.pid),
               'appts', (select coalesce(jsonb_agg(jsonb_build_object('appointment_id', x.appointment_id, 'lead_id', x.lead_id, 'name', x.name,
                           'on', x.on_date, 'time', x.appt_time, 'invalid', x.invalid, 'status', x.status, 'producer', x.producer,
                           'invoiced', x.invoiced) order by x.on_date, x.name), '[]'::jsonb) from appts x where x.pid = m.pid),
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

notify pgrst, 'reload schema';

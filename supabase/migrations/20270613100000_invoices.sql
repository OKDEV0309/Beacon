-- Invoices (Sean, Dec 2026, Billing phase 2): "one per project that can be sent out by a sales rep to their client… the
-- option of having one summary invoice for the given period"; "invoice numbers… you can start them from whatever # you
-- want and they'll grow from there"; "it should replace the payment due for monthly billing that's already setup. For
-- installments, the invoice can be created based on the upcoming installment that's due (with notes on the invoice for
-- all installments already paid on each invoice)".
--
--   invoices.number, due_date      its number (the next one, from the first number set under Billing: app_settings
--                                  'invoices' { first_number }) and when it is due
--   project_payments.invoice_id    a payment that is an invoice's (kind 'invoice')
--   project_payments.replaced_by   a bill for what was produced (kind 'monthly') that an invoice replaced
--   invoice_save(invoice)          saves one (new, or changed while it isn't paid), with its lines and the leads and
--                                  appointments on it, as an administrator or the client's Sales Rep:
--     a project billed monthly or on the 1st & 15th: its unpaid bills for days the invoice covers are replaced (taken
--       off, kept), and the invoice is the payment due in their place
--     an installment (payment_id): the invoice is that installment's; the payment stays as it is
--     any other: the invoice alone
--   invoice_void(id)               voided: its payment taken off, the bills it replaced put back
--   bill_project_months            no bill for days an invoice already covers
--   payments_due_rows              each payment's invoice (and number); no "so far" line for days an invoice covers
--
-- Safe to run more than once.

alter table public.invoices add column if not exists number integer;
alter table public.invoices add column if not exists due_date date;
create unique index if not exists invoices_number on public.invoices (number) where number is not null;
create index if not exists invoices_payment on public.invoices (payment_id) where payment_id is not null;

alter table public.project_payments add column if not exists invoice_id bigint;
-- An invoice's payment goes with it.
alter table public.project_payments drop constraint if exists project_payments_invoice_id_fkey;
alter table public.project_payments add constraint project_payments_invoice_id_fkey foreign key (invoice_id) references public.invoices(id) on delete cascade;
alter table public.project_payments add column if not exists replaced_by bigint references public.invoices(id) on delete set null;
create unique index if not exists project_payments_invoice on public.project_payments (invoice_id) where invoice_id is not null;

alter table public.project_payments drop constraint if exists project_payments_kind_check;
alter table public.project_payments add constraint project_payments_kind_check check (kind in ('installment', 'monthly', 'invoice'));
alter table public.project_payments drop constraint if exists project_payments_check;
alter table public.project_payments add constraint project_payments_check
  check ((kind = 'installment' and seq is not null) or (kind = 'monthly' and period is not null) or (kind = 'invoice' and invoice_id is not null));

-- The number the next invoice gets: one past the highest, and never below the first number set.
create or replace function public.invoice_next_number()
returns integer
language sql stable security definer set search_path = public as $$
  select greatest(coalesce((select max(number) from public.invoices), 0) + 1,
                  coalesce((select (value->>'first_number')::int from public.app_settings where key = 'invoices'), 1001));
$$;
revoke execute on function public.invoice_next_number() from public, anon;
grant execute on function public.invoice_next_number() to authenticated;

-- Who may make and change a project's invoices: an administrator, or its client's Sales Rep.
create or replace function public.invoices_mine(p_project bigint)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.projects p join public.companies c on c.id = p.company_id
     where p.id = p_project and p.deleted_at is null and (public.is_admin() or c.sales_rep_id = public.app_user_id()));
$$;
revoke execute on function public.invoices_mine(bigint) from public, anon;
grant execute on function public.invoices_mine(bigint) to authenticated;

create or replace function public.invoice_save(p_invoice jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_me      bigint := public.app_user_id();
  v_id      bigint := nullif(p_invoice->>'id', '')::bigint;
  v_project bigint := nullif(p_invoice->>'project_id', '')::bigint;
  v_payment bigint := nullif(p_invoice->>'payment_id', '')::bigint;
  v_date    date := coalesce(nullif(p_invoice->>'invoice_date', '')::date, public.business_today());
  v_due     date := nullif(p_invoice->>'due_date', '')::date;
  v_from    date := nullif(p_invoice->>'period_from', '')::date;
  v_to      date := nullif(p_invoice->>'period_to', '')::date;
  v_note    text := nullif(btrim(coalesce(p_invoice->>'note', '')), '');
  v_old     public.invoices%rowtype;
  v_company bigint;
  v_plan    text;
  v_lines   jsonb := '[]'::jsonb;
  v_total   numeric := 0;
  v_number  integer;
  v_leads   integer;
  v_appts   integer;
  v_pay     public.project_payments%rowtype;
  l         jsonb;
  it        jsonb;
  v_qty     numeric;
  v_rate    numeric;
  v_amt     numeric;
  v_n       integer := 0;
  v_clash   text;
begin
  if v_me is null then raise exception 'Sign in again' using errcode = '42501'; end if;
  if v_id is not null then
    select * into v_old from public.invoices where id = v_id for update;
    if v_old.id is null or v_old.voided_at is not null then
      raise exception 'That invoice was voided or no longer exists' using errcode = '22023';
    end if;
    v_project := v_old.project_id;
    v_payment := v_old.payment_id;
    if exists (select 1 from public.project_payments pp where pp.invoice_id = v_id and pp.paid_at is not null)
       or (v_payment is not null and exists (select 1 from public.project_payments pp where pp.id = v_payment and pp.paid_at is not null and pp.kind = 'invoice')) then
      raise exception 'This invoice is marked paid. Mark it unpaid on Payments Due to change it' using errcode = '22023';
    end if;
  end if;
  if v_project is null or not public.invoices_mine(v_project) then
    raise exception 'That project isn''t yours to invoice' using errcode = '42501';
  end if;
  if v_from is not null and v_to is not null and v_from > v_to then
    raise exception 'The days billed end before they start' using errcode = '22023';
  end if;
  if v_note is not null and length(v_note) > 2000 then
    raise exception 'Keep the note to 2,000 characters' using errcode = '22023';
  end if;
  select company_id into v_company from public.projects where id = v_project;
  select plan into v_plan from public.project_funding where project_id = v_project;
  if v_payment is not null and not exists (
    select 1 from public.project_payments pp where pp.id = v_payment and pp.project_id = v_project and pp.kind = 'installment') then
    raise exception 'That installment isn''t this project''s' using errcode = '22023';
  end if;

  -- The lines, each its amount worked out here; the total of them.
  if jsonb_typeof(p_invoice->'lines') <> 'array' or jsonb_array_length(p_invoice->'lines') = 0 then
    raise exception 'Add a line to the invoice' using errcode = '22023';
  end if;
  if jsonb_array_length(p_invoice->'lines') > 50 then
    raise exception 'Keep an invoice to 50 lines' using errcode = '22023';
  end if;
  for l in select * from jsonb_array_elements(p_invoice->'lines') loop
    if nullif(btrim(coalesce(l->>'label', '')), '') is null then
      raise exception 'Every line needs a description' using errcode = '22023';
    end if;
    v_qty := coalesce(nullif(l->>'qty', '')::numeric, 1);
    v_rate := coalesce(nullif(l->>'rate', '')::numeric, 0);
    if abs(v_qty) > 100000 or abs(v_rate) > 1000000 then
      raise exception 'A line''s quantity or price is too large' using errcode = '22023';
    end if;
    v_amt := round(v_qty * v_rate, 2);
    v_total := v_total + v_amt;
    v_lines := v_lines || jsonb_build_object('key', nullif(l->>'key', ''), 'label', left(btrim(l->>'label'), 200), 'qty', v_qty, 'rate', v_rate, 'amount', v_amt);
  end loop;
  if v_total < 0 then
    raise exception 'An invoice can''t come to less than $0' using errcode = '22023';
  end if;

  -- The leads and appointments on it: each of the project's (or manual), none billed on another invoice already.
  if jsonb_typeof(coalesce(p_invoice->'items', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_invoice->'items', '[]'::jsonb)) > 2000 then
    raise exception 'Too many leads and appointments for one invoice' using errcode = '22023';
  end if;
  for it in select * from jsonb_array_elements(coalesce(p_invoice->'items', '[]'::jsonb)) loop
    if it->>'kind' not in ('lead', 'appointment') then
      raise exception 'Each item is a lead or an appointment' using errcode = '22023';
    end if;
    if nullif(btrim(coalesce(it->>'name', '')), '') is null then
      raise exception 'Every lead and appointment needs a name' using errcode = '22023';
    end if;
    if it->>'kind' = 'appointment' and nullif(it->>'appointment_id', '') is not null then
      if not exists (select 1 from public.appointments a where a.id = (it->>'appointment_id')::bigint and coalesce(a.set_project_id, a.project_id) = v_project) then
        raise exception 'An appointment on it isn''t this project''s' using errcode = '22023';
      end if;
      if coalesce((it->>'billed')::boolean, true) then
        select i.number::text into v_clash
          from public.invoice_items x join public.invoices i on i.id = x.invoice_id and i.voided_at is null
         where x.appointment_id = (it->>'appointment_id')::bigint and x.billed and i.id is distinct from v_id limit 1;
        if v_clash is not null then
          raise exception '% is on invoice #% already', it->>'name', v_clash using errcode = '22023';
        end if;
      end if;
    elsif it->>'kind' = 'lead' and nullif(it->>'lead_id', '') is not null then
      if not exists (select 1 from public.leads x where x.id = (it->>'lead_id')::bigint and coalesce(x.source_project_id, x.project_id) = v_project) then
        raise exception 'A lead on it isn''t this project''s' using errcode = '22023';
      end if;
      if coalesce((it->>'billed')::boolean, true) then
        select i.number::text into v_clash
          from public.invoice_items x join public.invoices i on i.id = x.invoice_id and i.voided_at is null
         where x.kind = 'lead' and x.lead_id = (it->>'lead_id')::bigint and x.billed and i.id is distinct from v_id limit 1;
        if v_clash is not null then
          raise exception '% is on invoice #% already', it->>'name', v_clash using errcode = '22023';
        end if;
      end if;
    end if;
  end loop;

  if v_id is null then
    perform pg_advisory_xact_lock(hashtext('invoice_number'));
    v_number := public.invoice_next_number();
    insert into public.invoices (project_id, company_id, payment_id, number, invoice_date, due_date, period_from, period_to, show_leads, lines, total, note, created_by)
    values (v_project, v_company, v_payment, v_number, v_date, v_due, v_from, v_to, coalesce((p_invoice->>'show_leads')::boolean, false), v_lines, v_total, v_note, v_me)
    returning id into v_id;
  else
    v_number := v_old.number;
    update public.invoices set invoice_date = v_date, due_date = v_due, period_from = v_from, period_to = v_to,
           show_leads = coalesce((p_invoice->>'show_leads')::boolean, false), lines = v_lines, total = v_total, note = v_note, updated_at = now()
     where id = v_id;
    delete from public.invoice_items where invoice_id = v_id;
  end if;

  for it in select * from jsonb_array_elements(coalesce(p_invoice->'items', '[]'::jsonb)) loop
    v_n := v_n + 1;
    insert into public.invoice_items (invoice_id, kind, lead_id, appointment_id, name, on_date, status, producer, billed, manual, sort)
    values (v_id, it->>'kind',
            case when it->>'kind' = 'lead' then nullif(it->>'lead_id', '')::bigint
                 else (select a.lead_id from public.appointments a where a.id = nullif(it->>'appointment_id', '')::bigint) end,
            case when it->>'kind' = 'appointment' then nullif(it->>'appointment_id', '')::bigint end,
            left(btrim(it->>'name'), 200), nullif(it->>'on_date', '')::date,
            left(nullif(btrim(coalesce(it->>'status', '')), ''), 80), left(nullif(btrim(coalesce(it->>'producer', '')), ''), 120),
            coalesce((it->>'billed')::boolean, true),
            nullif(it->>'lead_id', '') is null and nullif(it->>'appointment_id', '') is null, v_n)
    on conflict do nothing;
  end loop;
  select count(*) filter (where kind = 'lead' and billed), count(*) filter (where kind = 'appointment' and billed)
    into v_leads, v_appts from public.invoice_items where invoice_id = v_id;

  -- Billed monthly or on the 1st & 15th: the invoice is the payment due, in place of the bills for the days it covers.
  if v_payment is null and v_plan = 'monthly' then
    update public.project_payments set removed_at = null, removed_by = null, replaced_by = null where replaced_by = v_id;
    if v_from is not null and v_to is not null then
      update public.project_payments pp set removed_at = now(), removed_by = v_me, replaced_by = v_id
       where pp.project_id = v_project and pp.kind = 'monthly' and pp.paid_at is null and pp.removed_at is null
         and pp.period <= v_to
         and (case when pp.label like '%–%' and extract(day from pp.period) = 1 then pp.period + 13
                   else (date_trunc('month', pp.period) + interval '1 month - 1 day')::date end) >= v_from;
    end if;
    select * into v_pay from public.project_payments where invoice_id = v_id;
    if v_pay.id is null then
      insert into public.project_payments (project_id, kind, period, label, due_date, amount, leads, appts, invoice_id)
      values (v_project, 'invoice', v_from, format('Invoice #%s', v_number), coalesce(v_due, v_date), v_total, v_leads, v_appts, v_id);
    else
      update public.project_payments set period = v_from, label = format('Invoice #%s', v_number), due_date = coalesce(v_due, v_date),
             amount = v_total, leads = v_leads, appts = v_appts, removed_at = null, removed_by = null
       where id = v_pay.id;
    end if;
  end if;
  return jsonb_build_object('id', v_id, 'number', v_number, 'total', v_total);
end $$;
revoke execute on function public.invoice_save(jsonb) from public, anon;
grant execute on function public.invoice_save(jsonb) to authenticated;

create or replace function public.invoice_void(p_invoice bigint)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  v_me  bigint := public.app_user_id();
  v_inv public.invoices%rowtype;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if v_inv.id is null or not public.invoices_mine(v_inv.project_id) then
    raise exception 'That invoice isn''t yours' using errcode = '42501';
  end if;
  if v_inv.voided_at is not null then return; end if;
  if exists (select 1 from public.project_payments pp where pp.invoice_id = p_invoice and pp.paid_at is not null) then
    raise exception 'This invoice is marked paid. Mark it unpaid on Payments Due to void it' using errcode = '22023';
  end if;
  update public.invoices set voided_at = now(), updated_at = now() where id = p_invoice;
  update public.project_payments set removed_at = now(), removed_by = v_me where invoice_id = p_invoice and removed_at is null;
  update public.project_payments set removed_at = null, removed_by = null, replaced_by = null where replaced_by = p_invoice;
end $$;
revoke execute on function public.invoice_void(bigint) from public, anon;
grant execute on function public.invoice_void(bigint) to authenticated;

-- The bills for what was produced (as 20270114100000), none for days an invoice already covers.
create or replace function public.bill_project_months(p_day date)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_day)::date;
  v_late boolean := extract(day from p_day) >= 15;
  m_from date := (date_trunc('month', p_day) - interval '1 month')::date;
  m_to date := (date_trunc('month', p_day) - interval '1 day')::date;
  s_from date := case when v_late then v_month else m_from + 14 end;
  s_to date := case when v_late then v_month + 13 else m_to end;
  s_due date := case when v_late then v_month + 14 else v_month end;
  v_count integer := 0;
  r record;
begin
  for r in
    with ev as (
      select 'monthly'::text as billing, e.project_id,
             count(*) filter (where e.kind = 'lead' and e.invalid is not true) as leads,
             count(*) filter (where e.kind = 'appointment' and e.invalid is not true) as appts
        from public.report_events(m_from, m_to) e group by e.project_id
      union all
      select 'semimonthly', e.project_id,
             count(*) filter (where e.kind = 'lead' and e.invalid is not true),
             count(*) filter (where e.kind = 'appointment' and e.invalid is not true)
        from public.report_events(s_from, s_to) e
       where exists (select 1 from public.project_funding x where x.billing = 'semimonthly' and x.stopped_at is null)
       group by e.project_id
    ), plans as (
      select f.*, p.start_date, p.end_date,
             coalesce(p.bill_lead_rate, 0) as lead_rate, coalesce(p.bill_appointment_rate, 0) as appt_rate,
             case when f.billing = 'semimonthly' then s_from else m_from end as period_from,
             case when f.billing = 'semimonthly' then s_to else m_to end as period_to
        from public.project_funding f
        join public.projects p on p.id = f.project_id and p.deleted_at is null
       where f.stopped_at is null
    )
    select pl.project_id, pl.billing, pl.period_from, pl.due_day, pl.first_due, pl.lead_rate, pl.appt_rate,
           case when pl.plan = 'monthly' then coalesce(ev.leads, 0) else 0 end as leads,
           case when pl.plan = 'monthly' or not pl.appts_included then coalesce(ev.appts, 0) else 0 end as appts
      from plans pl
      left join ev on ev.project_id = pl.project_id and ev.billing = pl.billing
     where pl.period_from >= date_trunc('month', coalesce(pl.first_due, pl.start_date, pl.period_from))::date
       and (pl.end_date is null or pl.period_from <= pl.end_date)
       -- Invoiced already (Sean, Dec 2026: the invoice replaces the bill).
       and not exists (select 1 from public.invoices i
                        where i.project_id = pl.project_id and i.voided_at is null and i.payment_id is null
                          and i.period_from <= pl.period_to and i.period_to >= pl.period_from)
  loop
    continue when r.leads * r.lead_rate + r.appts * r.appt_rate <= 0;
    insert into public.project_payments (project_id, kind, period, label, due_date, amount, leads, appts)
    values (r.project_id, 'monthly', r.period_from,
            case when r.billing = 'semimonthly' then format('%s–%s', to_char(s_from, 'FMMon FMDD'), to_char(s_to, 'FMDD, YYYY'))
                 else to_char(m_from, 'FMMonth YYYY') end,
            case when r.billing = 'semimonthly' then s_due
                 else make_date(extract(year from p_day)::int, extract(month from p_day)::int, coalesce(r.due_day, extract(day from r.first_due)::int, 15)) end,
            r.leads * r.lead_rate + r.appts * r.appt_rate, r.leads, r.appts)
    on conflict (project_id, period) where kind = 'monthly' do nothing;
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end $$;
revoke execute on function public.bill_project_months(date) from public, anon, authenticated;

-- Payments Due (as 20270517100000), each payment's invoice: an invoice's own, or the one made for an installment.
drop function if exists public.payments_due_rows(date);
create function public.payments_due_rows(p_today date)
returns table(
  id bigint, project_id bigint, project text, client_id bigint, client text, sales_rep_id bigint, sales_rep text,
  reminders boolean, kind text, plan text, billing text, seq integer, period date, period_to date, label text,
  due_date date, amount numeric, leads integer, appts integer, fees numeric, select_fee numeric,
  lead_rate numeric, appt_rate numeric, paid_at timestamptz, removed_at timestamptz,
  rep_reminded_at timestamptz, client_reminded_at timestamptz, invoice_id bigint, invoice_number integer)
language plpgsql stable security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
  v_admin boolean := public.is_admin();
  v_month date := date_trunc('month', p_today)::date;
  v_late boolean := extract(day from p_today) >= 15;
begin
  if v_me is null then return; end if;
  return query
  with mine as (
    select p.id as pid, p.name as pname, c.id as cid, c.name as cname, c.sales_rep_id as rep,
           nullif(concat_ws(' ', u.first_name, u.last_name), '') as repname, coalesce(c.payment_reminders, false) as rem,
           coalesce(p.bill_lead_rate, 0) as lrate, coalesce(p.bill_appointment_rate, 0) as arate,
           p.start_date, p.end_date
      from public.projects p
      join public.companies c on c.id = p.company_id
      left join public.users u on u.id = c.sales_rep_id
     where p.deleted_at is null and (v_admin or c.sales_rep_id = v_me)
  )
  select pp.id, m.pid, m.pname, m.cid, m.cname, m.rep, m.repname, m.rem, pp.kind, f.plan, f.billing, pp.seq, pp.period,
         case when pp.kind = 'invoice' then inv.period_to
              when pp.kind <> 'monthly' then null
              when pp.label like '%–%' and extract(day from pp.period) = 1 then pp.period + 13
              else (date_trunc('month', pp.period) + interval '1 month - 1 day')::date end,
         pp.label, pp.due_date, pp.amount, pp.leads, pp.appts, pp.fees, pp.select_fee, m.lrate, m.arate,
         pp.paid_at, pp.removed_at, pp.rep_reminded_at, pp.client_reminded_at, inv.id, inv.number
    from public.project_payments pp
    join mine m on m.pid = pp.project_id
    left join public.project_funding f on f.project_id = pp.project_id
    left join lateral (
      select i.id, i.number, i.period_to from public.invoices i
       where i.voided_at is null and (i.id = pp.invoice_id or i.payment_id = pp.id)
       order by i.id desc limit 1
    ) inv on true
   where pp.removed_at is null
     and (pp.paid_at is null or pp.paid_at >= (p_today - 60)::timestamp)
  union all
  -- The period running now, for a program billing what is produced (not stopped): billed when it ends, unless an
  -- invoice covers its days already.
  select null::bigint, m.pid, m.pname, m.cid, m.cname, m.rep, m.repname, m.rem, 'accruing'::text, f.plan, f.billing, null::int,
         x.p_from, x.p_to,
         case when f.billing = 'semimonthly' then format('%s–%s (so far)', to_char(x.p_from, 'FMMon FMDD'), to_char(x.p_to, 'FMDD, YYYY'))
              else to_char(x.p_from, 'FMMonth YYYY') || ' (so far)' end,
         x.p_due,
         (case when f.plan = 'monthly' then coalesce(ev.leads, 0) else 0 end) * m.lrate
           + (case when f.plan = 'monthly' or not f.appts_included then coalesce(ev.appts, 0) else 0 end) * m.arate,
         case when f.plan = 'monthly' then coalesce(ev.leads, 0) else 0 end::int,
         case when f.plan = 'monthly' or not f.appts_included then coalesce(ev.appts, 0) else 0 end::int,
         0::numeric, 0::numeric, m.lrate, m.arate, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz,
         null::bigint, null::integer
    from public.project_funding f
    join mine m on m.pid = f.project_id
    cross join lateral (
      select case when f.billing = 'semimonthly' then (case when v_late then v_month + 14 else v_month end) else v_month end as p_from,
             case when f.billing = 'semimonthly' and not v_late then v_month + 13
                  else (v_month + interval '1 month - 1 day')::date end as p_to,
             case when f.billing = 'semimonthly' then (case when v_late then (v_month + interval '1 month')::date else v_month + 14 end)
                  else public.payment_due_day((v_month + interval '1 month')::date, coalesce(f.due_day, extract(day from f.first_due)::int, 15)) end as p_due
    ) x
    left join lateral (
      select count(*) filter (where e.kind = 'lead' and e.invalid is not true) as leads,
             count(*) filter (where e.kind = 'appointment' and e.invalid is not true) as appts
        from public.report_events(x.p_from, least(x.p_to, p_today)) e
       where e.project_id = f.project_id
    ) ev on true
   where f.stopped_at is null
     and (f.plan = 'monthly' or not f.appts_included)
     and x.p_from >= date_trunc('month', coalesce(f.first_due, m.start_date, x.p_from))::date
     and (m.end_date is null or x.p_from <= m.end_date)
     and not exists (select 1 from public.invoices i
                      where i.project_id = f.project_id and i.voided_at is null and i.payment_id is null
                        and i.period_from <= x.p_to and i.period_to >= x.p_from);
end $$;
revoke all on function public.payments_due_rows(date) from public, anon;
grant execute on function public.payments_due_rows(date) to authenticated;

notify pgrst, 'reload schema';

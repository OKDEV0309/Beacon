-- A client's invoices on their end (Sean, Dec 2026): "Can we set it up to where clients only have view of the invoices
-- if/when they are sent? Or, an on/off switch at client level on admin side to allow billing info to show on their end?"
-- Both: a client's people see an invoice only when its client's switch is on (an administrator's, off to start with)
-- and the invoice has been sent to them (shared; emailing it will share it too), not voided.
--
--   companies.client_invoices      the switch: the client's people see the invoices sent to them
--   invoices.shared_at, shared_by  sent to the client (when, by whom); null: not seen on their end
--   invoice_share(id, on)          sent, or taken back (an administrator, or the client's Sales Rep)
--   invoices / invoice_items read  as before, and a client's people for their own invoices sent to them
--   my_invoices()                  a client's invoices sent to them, with whether each is paid
--
-- Safe to run more than once.

alter table public.companies add column if not exists client_invoices boolean not null default false;
comment on column public.companies.client_invoices is 'The client''s people see the invoices sent to them (Billing).';

alter table public.invoices add column if not exists shared_at timestamptz;
alter table public.invoices add column if not exists shared_by bigint references public.users(id) on delete set null;

-- Whether the signed-in person is one of the client's people who sees this invoice.
create or replace function public.invoice_client_sees(p_invoice bigint)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.invoices i join public.companies c on c.id = i.company_id
     where i.id = p_invoice and i.shared_at is not null and i.voided_at is null and c.client_invoices
       and public.app_role() = 'client' and c.id = public.app_company_id());
$$;
revoke execute on function public.invoice_client_sees(bigint) from public, anon;
grant execute on function public.invoice_client_sees(bigint) to authenticated;

drop policy if exists invoices_read on public.invoices;
create policy invoices_read on public.invoices for select to authenticated
  using (public.sees_project_funding(project_id) or public.invoice_client_sees(id));

drop policy if exists invoice_items_read on public.invoice_items;
create policy invoice_items_read on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.sees_project_funding(i.project_id))
         or public.invoice_client_sees(invoice_id));

create or replace function public.invoice_share(p_invoice bigint, p_on boolean)
returns timestamptz
language plpgsql volatile security definer set search_path = public as $$
declare
  v_me  bigint := public.app_user_id();
  v_inv public.invoices%rowtype;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if v_inv.id is null or not public.invoices_mine(v_inv.project_id) then
    raise exception 'That invoice isn''t yours' using errcode = '42501';
  end if;
  if p_on and v_inv.voided_at is not null then
    raise exception 'That invoice was voided' using errcode = '22023';
  end if;
  update public.invoices
     set shared_at = case when p_on then coalesce(shared_at, now()) end,
         shared_by = case when p_on then coalesce(shared_by, v_me) end
   where id = p_invoice;
  return case when p_on then coalesce(v_inv.shared_at, now()) end;
end $$;
revoke execute on function public.invoice_share(bigint, boolean) from public, anon;
grant execute on function public.invoice_share(bigint, boolean) to authenticated;

-- A client's invoices sent to them (their Invoices page), latest first, each with its project and whether it's paid.
create or replace function public.my_invoices()
returns table(id bigint, number integer, project text, invoice_date date, due_date date, period_from date, period_to date,
              total numeric, paid_at timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id, i.number, p.name, i.invoice_date, i.due_date, i.period_from, i.period_to, i.total,
         (select pp.paid_at from public.project_payments pp
           where (pp.invoice_id = i.id or pp.id = i.payment_id) and pp.removed_at is null
           order by (pp.invoice_id = i.id) desc limit 1)
    from public.invoices i
    join public.projects p on p.id = i.project_id
   where public.invoice_client_sees(i.id)
   order by i.invoice_date desc, i.number desc
   limit 500;
$$;
revoke execute on function public.my_invoices() from public, anon;
grant execute on function public.my_invoices() to authenticated;

notify pgrst, 'reload schema';

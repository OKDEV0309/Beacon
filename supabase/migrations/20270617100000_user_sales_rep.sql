-- Who may be a client's Sales Rep (Sean, Dec 2026: "make the 'sales rep' box only show sales reps or Admins and not
-- all the managers").
--
--   users.sales_rep   true: a manager offered as a client's Sales Rep (Clients › Sales Rep, List Builder's links);
--                     false (default): not offered. Administrators are always offered.
--
-- Being a client's Sales Rep is still what opens Payments Due, Billing and the rest to a manager (is_sales_rep());
-- this only decides who is offered. A manager who is already a client's Sales Rep starts ticked.
--
-- Set by an administrator on the user's Edit; nobody else may change it, their own included.
--
-- Safe to run more than once.

alter table public.users add column if not exists sales_rep boolean not null default false;
-- The users table grants its columns one by one.
grant select, insert, update (sales_rep) on public.users to authenticated;

update public.users u set sales_rep = true
 where u.role = 'manager' and not u.sales_rep
   and exists (select 1 from public.companies c where c.sales_rep_id = u.id and c.deleted_at is null);

-- Only an administrator changes it (the guard on users' protected columns).
do $$
declare
  def text;
begin
  select pg_get_functiondef('public.tg_users_guard_protected_columns'::regproc) into def;
  if position('sales_rep' in def) > 0 then
    return;
  end if;
  if position('old.project_scope, old.record_calls)' in def) = 0
     or position('new.project_scope, new.record_calls)' in def) = 0 then
    raise warning 'user sales rep: tg_users_guard_protected_columns() not as expected; anyone may change their own';
    return;
  end if;
  def := replace(def, 'new.project_scope, new.record_calls)', 'new.project_scope, new.record_calls, new.sales_rep)');
  def := replace(def, 'old.project_scope, old.record_calls)', 'old.project_scope, old.record_calls, old.sales_rep)');
  execute def;
end $$;

notify pgrst, 'reload schema';

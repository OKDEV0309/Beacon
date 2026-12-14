-- A client's mobile number (Sean, Dec 2026: "we don't have a field for mobile #s on the initial setup of a client…
-- pull the mobile #s that are on the projects associated with the clients and backfill"), and the notices sent to
-- clients in bulk (Clients › Notify clients: "send out a bulk text or email notification if anything ever goes wrong").
--
--   companies.mobile   filled, where it is empty, from its projects' Project Info Mobile (agent_mobile): the one most
--                      recently saved. Running this again fills only those still empty.
--   client_notices     each bulk notice: who sent it, how (email, text or both), what it said, how many it reached.
--                      Administrators only.
--
-- Safe to run again.

alter table public.companies add column if not exists mobile text;
alter table public.companies drop constraint if exists companies_mobile_check;
alter table public.companies add constraint companies_mobile_check check (length(mobile) <= 40);

update public.companies c
   set mobile = x.agent_mobile
  from (
    select distinct on (p.company_id) p.company_id, btrim(pp.agent_mobile) as agent_mobile
      from public.project_profiles pp
      join public.projects p on p.id = pp.project_id and p.deleted_at is null
     where p.company_id is not null and nullif(btrim(pp.agent_mobile), '') is not null
     order by p.company_id, pp.updated_at desc, pp.project_id desc
  ) x
 where x.company_id = c.id and nullif(btrim(c.mobile), '') is null;

create table if not exists public.client_notices (
  id          bigint generated always as identity primary key,
  sent_by     bigint references public.users(id) on delete set null,
  channel     text not null check (channel in ('email', 'text', 'both')),
  subject     text check (length(subject) <= 200),
  body        text not null check (length(body) <= 5000),
  clients     integer not null default 0,
  emails_sent integer not null default 0,
  texts_sent  integer not null default 0,
  failed      jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);
alter table public.client_notices enable row level security;
grant select, insert on public.client_notices to authenticated;
grant all on public.client_notices to service_role;
drop policy if exists client_notices_admin on public.client_notices;
create policy client_notices_admin on public.client_notices for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists mfa_required on public.client_notices;
create policy mfa_required on public.client_notices as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
drop policy if exists active_account_required on public.client_notices;
create policy active_account_required on public.client_notices as restrictive for all to authenticated
  using ((select public.app_user_id()) is not null) with check ((select public.app_user_id()) is not null);

notify pgrst, 'reload schema';

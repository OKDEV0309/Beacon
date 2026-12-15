-- A Client login kept to some of its client's projects (Sean, Dec 2026: "Can we have [Projects they see] come up when
-- creating Client users too? … A lot of them only want to see the appt projects and don't bother with the lead
-- projects"). Until now a login kept to some projects (project_scope 'only', 20270226100000) was always one of the
-- client's Agents; a Client may now be kept to some too, so which of the two it is is kept here:
--
--   users.client_agent   true: one of the client's Agents; false: the client's own login (Client)
--
-- What each sees is still project_scope and the projects ticked, as before. When the column is added, the logins kept
-- to some projects then are the Agents. Safe to run more than once.

do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'users' and column_name = 'client_agent') then
    alter table public.users add column client_agent boolean not null default false;
    update public.users set client_agent = true where role = 'client' and project_scope = 'only';
  end if;
end $$;
-- The users table grants its columns one by one.
grant insert (client_agent), update (client_agent) on public.users to authenticated;

notify pgrst, 'reload schema';

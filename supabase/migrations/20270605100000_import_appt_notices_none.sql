-- An import or reload sends no appointment notices at all (Sean, Dec 2026: "I'm still getting these notifications
-- after loading new clients from the old system"). 20270430100000 stopped telling the client; the administrators
-- and the client's Sales Rep/watchers still heard "N appointments set for X · set by <whoever imported>" for every
-- old appointment a list brought in. Now none of them do: tg_notify_appointments says nothing while the request is
-- the import's (x-lighthouse-import). Appointments set, confirmed, cancelled or reset in the app tell them as before;
-- the importer still gets "Import finished".
--
-- Safe to run again.

do $$
declare
  def text;
begin
  if to_regprocedure('public.is_import_request()') is null then
    raise warning 'import appointment notices: is_import_request() missing (run 20270430100000 first); nothing changed';
    return;
  end if;
  select pg_get_functiondef('public.tg_notify_appointments'::regproc) into def;
  if position('if public.is_import_request() then return null; end if;' in def) > 0 then
    return;
  end if;
  -- Any spacing or line ends (a function pasted into the SQL editor from Windows keeps its \r\n).
  if def !~ '\mbegin\s+for r in' then
    raise warning 'import appointment notices: tg_notify_appointments() not as expected; an import still tells the administrators';
    return;
  end if;
  execute regexp_replace(def, '\mbegin(\s+)for r in',
    'begin\1-- An import''s appointments: nobody told (Sean, Dec 2026).\1if public.is_import_request() then return null; end if;\1for r in');
end $$;

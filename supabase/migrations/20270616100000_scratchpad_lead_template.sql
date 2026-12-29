-- The Scratchpad's lead template (Sean, Dec 2026: the sheet managers are given in training, "a 'lead template' as an
-- option on the new Scratchpad … then they can revert back to the normal one with lines whenever they want"):
--
--   kind   'lines' (the ruled page) or 'lead' (the template)
--   lead   what is on the template, kept apart from the lined page's: { n: blocks shown, blocks: [{ business, contact,
--          decMaker, xdate, carriers, agent, employees, autos, howLong }, …], ink: [strokes, as scratchpad_pages.ink] }
--
-- Needs 20270615100000_scratchpad. Safe to run again.

alter table public.scratchpad_pages
  add column if not exists kind text not null default 'lines' check (kind in ('lines', 'lead')),
  add column if not exists lead jsonb not null default '{}'::jsonb check (jsonb_typeof(lead) = 'object' and octet_length(lead::text) <= 2000000);

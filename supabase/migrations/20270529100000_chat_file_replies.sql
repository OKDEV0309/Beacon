-- Files in a direct-message reply, again (Dec 2026: a screenshot pasted into a reply: "That can't be sent").
--
-- 20270425100000_chat_files.sql taught reply_to_notification() the file attachment by finding its exact text; where
-- the function read even slightly otherwise it only warned and went on, and a reply with a file was refused ("That
-- can't be sent") though the file had uploaded. Group chats and a first message (chat_group_send, chat_send_first) are
-- written out whole and were never affected.
--
-- Here the same change, found by pattern rather than exact text, saying what it found (NOTICE):
--   "chat file replies: already" / "chat file replies: added" / a WARNING if it can't tell where.
--
-- Safe to run more than once.

do $$
declare
  def text;
  fixed text;
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p
              where p.proname = 'reply_to_notification' and p.pronamespace = 'public'::regnamespace loop
    if def ~ 'v_kind\s*=\s*''file''' then
      raise notice 'chat file replies: already';
      continue;
    end if;
    if def !~ 'v_kind' or def !~ 'v_att' or def !~ '\n\s*elsif\s+p_attachment\s+is\s+not\s+null\s+then' then
      raise warning 'chat file replies: reply_to_notification is not as expected (no v_kind / v_att / "elsif p_attachment is not null"); not changed';
      continue;
    end if;
    -- Before the "anything else can't be sent", a file: checked as a file in chat is.
    fixed := regexp_replace(def, '(\n\s*elsif\s+p_attachment\s+is\s+not\s+null\s+then)',
      E'\n  -- A file (Dec 2026): a picture, a PDF, a document or a short video.\n'
      || E'  elsif v_kind = ''file'' then\n    v_att := public.chat_file_attachment(p_attachment);\\1');
    -- What the message says in the bell for a file ("📎 name"), where it says one for a voice message or a GIF.
    fixed := regexp_replace(fixed, '(when\s+''gif''\s+then\s+''GIF'')(\s+end)', E'\\1 when ''file'' then ''📎 '' || (v_att ->> ''name'')\\2');
    execute fixed;
    raise notice 'chat file replies: added';
  end loop;
end $$;

notify pgrst, 'reload schema';

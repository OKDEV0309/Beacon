"use server";

/**
 * The chat window (Dec 2026): the conversations from any page, through the button at the bottom right. Read with
 * chat_conversations() and chat_with(); a message sent as a reply to their latest (reply_to_notification(), its rules
 * and limits), or, to someone who hasn't written yet, as a direct message (send_notification(), who may write to whom).
 */

import { revalidatePath } from "next/cache";
import { currentAppUser, fail, ok } from "@/lib/server/action-helpers";
import { createClient } from "@/lib/supabase/server";
import { getMessageRecipients } from "@/features/notifications/queries";
import { initialsOf } from "@/lib/format";

const isId = (v) => /^[1-9]\d{0,17}$/.test(String(v ?? ""));

/** The conversations, the latest first, and who a new one can be with. */
export async function chatConversations() {
  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (!me) return fail("You are signed out.");
  // Only administrators and account managers start a conversation or a group (send_notification()'s rule); the
  // others answer the ones they're in.
  const starts = ["admin", "manager"].includes(me.role);
  const [{ data, error }, groups, recipients] = await Promise.all([
    supabase.rpc("chat_conversations", { p_limit: 100 }),
    supabase.rpc("chat_groups"),
    starts ? getMessageRecipients(me).catch(() => ({ people: [] })) : { people: [] },
  ]);
  if (error) return fail(error);
  return ok({
    // Names only, no roles (Dec 2026).
    conversations: (data ?? []).map((c) => ({ ...c, person: { id: c.person.id, name: c.person.name, active: c.person.active, initials: initialsOf(c.person.name) } })),
    groups: groups.data ?? [],
    // Signature's people and a client's apart (Sean, Dec 2026: "I don't want someone to accidentally select a client in a
    // group chat"): a client's with their client's name. A manager's clients are those on their own projects.
    people: (recipients.people ?? []).filter((p) => p.id !== me.id)
      .map((p) => ({ id: p.id, name: p.name, ...(p.role === "client" ? { client: true, company: p.company ?? null } : {}) })),
    starts,
  });
}

/** One conversation: { person, messages, anchor, anchorUnread }. */
export async function chatWith(personId) {
  if (!isId(personId)) return fail("Pick someone to chat with.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("chat_with", { p_person: Number(personId) });
  if (error) return fail(error);
  if (!data) return fail("That person isn't there any more.");
  return ok({
    person: { id: data.person.id, name: data.person.name, active: data.person.active, initials: initialsOf(data.person.name) },
    messages: data.messages ?? [],
    anchor: data.anchor ?? null,
    anchorUnread: Boolean(data.anchor_unread),
  });
}

/** Send to a person: as a reply to their latest message, or the first of a new conversation. */
export async function sendChatMessage(formData) {
  const to = formData.get("to");
  if (!isId(to)) return fail("Pick someone to chat with.");
  const body = String(formData.get("body") ?? "").trim();
  let attachment = null;
  try {
    attachment = formData.get("attachment") ? JSON.parse(String(formData.get("attachment"))) : null;
  } catch {
    return fail("That can't be sent.");
  }
  const quote = isId(formData.get("quote")) ? Number(formData.get("quote")) : null;
  if (body.length > 1000) return fail("Keep a message under 1,000 characters");

  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (!me) return fail("You are signed out.");
  const { data: latest } = await supabase.from("notifications").select("id")
    .eq("user_id", me.id).eq("sender_id", Number(to)).eq("kind", "message").order("id", { ascending: false }).limit(1).maybeSingle();

  if (latest) {
    const { data, error } = await supabase.rpc("reply_to_notification", { p_id: latest.id, p_body: body, p_quote: quote, p_attachment: attachment });
    if (error) return fail(error);
    revalidatePath("/notifications");
    return ok({ message: data });
  }

  // The first message to them with a GIF, voice message or file (Dec 2026: "I can't send at first"): chat_send_first(),
  // the composer's rules on who may write to whom. Before its migration (20270524), as it was: text first.
  if (attachment) {
    const { data, error } = await supabase.rpc("chat_send_first", { p_to: Number(to), p_body: body, p_attachment: attachment, p_quote: quote });
    if (error?.code === "PGRST202") return fail("Write them a message first; voice messages, GIFs and files can follow once they reply.");
    if (error) return fail(error);
    revalidatePath("/notifications");
    return ok({ message: data });
  }
  // A text first message: a direct message, as the composer sends one.
  if (!body) return fail("Write a message first");
  const { data: sent, error } = await supabase.rpc("send_notification", {
    p_user_ids: [Number(to)], p_roles: [], p_title: body.length > 80 ? `${body.slice(0, 79)}…` : body, p_body: body, p_link: null, p_projects: [],
  });
  if (error) return fail(error);
  if (!sent?.sent) return fail("It wasn't sent: they may no longer be active.");
  const { data: row } = await supabase.from("notifications").select("id, title, body, link, reply_to, read_at, created_at, quote_id, attachment")
    .eq("sender_id", me.id).eq("user_id", Number(to)).eq("kind", "message").order("id", { ascending: false }).limit(1).maybeSingle();
  revalidatePath("/notifications");
  return ok({ message: row ? { ...row, mine: true, reactions: [] } : null });
}

/** A new group chat: its name and the people in it (besides the one making it). */
export async function createChatGroup(formData) {
  const name = String(formData.get("name") ?? "").trim();
  const ids = formData.getAll("member").filter(isId).map(Number);
  if (!name) return fail("Give the group a name");
  if (ids.length < 2) return fail("Pick at least two people for a group");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("chat_group_create", { p_name: name, p_user_ids: ids });
  if (error) return fail(error);
  return ok({ id: data });
}

/** More people in a group: by whoever started it, or an administrator in it. */
export async function addToChatGroup(groupId, personIds) {
  if (!isId(groupId)) return fail("That group isn't there any more.");
  const ids = (personIds ?? []).filter(isId).map(Number);
  if (!ids.length) return fail("Pick someone to add");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("chat_group_add", { p_group: Number(groupId), p_user_ids: ids });
  if (error) return fail(error);
  return ok({ added: data });
}

/** Out of a group (the last one out: the group goes). */
export async function leaveChatGroup(groupId) {
  if (!isId(groupId)) return fail("That group isn't there any more.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("chat_group_leave", { p_group: Number(groupId) });
  if (error) return fail(error);
  return ok();
}

/**
 * Every conversation and group marked read (Jen, Dec 2026: "how to mark 'read'": a 1 stayed on the chat button).
 * { count }: how many were unread.
 */
export async function markAllChatRead() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("chat_mark_all_read");
  if (error) return fail(error);
  revalidatePath("/notifications");
  return ok({ count: Number(data) || 0 });
}

/** A message I sent deleted for everyone in the conversation (`group`: a group's message). */
export async function deleteChatMessage(id, { group = false } = {}) {
  if (!isId(id)) return fail("Pick a message.");
  const supabase = await createClient();
  const { error } = await supabase.rpc(group ? "chat_group_delete_message" : "chat_delete_message", { p_id: Number(id) });
  if (error) return fail(/only a message you sent/i.test(error.message ?? "") ? "Only a message you sent can be deleted." : error);
  return ok({ id: Number(id) });
}

/** A conversation (`person`) or a group's messages (`group`) cleared from my own chat; the others keep theirs. */
export async function clearChat({ person = null, group = null } = {}) {
  if (!isId(person) && !isId(group)) return fail("Pick a conversation.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("chat_clear", isId(group) ? { p_group: Number(group) } : { p_person: Number(person) });
  if (error) return fail(error);
  revalidatePath("/notifications");
  return ok({});
}

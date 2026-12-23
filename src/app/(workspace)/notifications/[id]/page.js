import Link from "@/components/shared/intent-link";
import { notFound } from "next/navigation";
import { Bell, ChevronLeft, ArrowUpRight, MessageSquare } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import SectionHeader from "@/components/shared/section-header";
import LocalTime from "@/components/shared/local-time";
import MarkThreadRead from "@/features/notifications/components/mark-thread-read";
import KeepUnread from "@/features/notifications/components/keep-unread";
import NotificationThread from "@/features/notifications/components/notification-thread";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getMessageRecipients, getNotificationThread } from "@/features/notifications/queries";
import ForwardVoicemail from "@/features/notifications/components/forward-voicemail";
import { getCurrentUser } from "@/lib/server/session";
import { KIND_ICONS, KIND_LABELS, ROLE_LABELS, linkLabel } from "@/features/notifications/kinds";
import { colorFor } from "@/lib/format";
import LinkedText from "@/components/shared/linked-text";
import CallRecordingCard from "@/features/notifications/components/call-recording-card";
import { notificationText, recordingOf } from "@/features/notifications/voicemail";

export const dynamic = "force-dynamic";

/**
 * One notification in full: what it says, who sent it and when, and where it
 * points. When a person sent it, the conversation with them sits beside it
 * with a reply box.
 */
export default async function NotificationPage({ params }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) notFound();
  const [thread, me] = await Promise.all([getNotificationThread(Number(id)), getCurrentUser()]);
  if (!thread) notFound();

  const { notification: n, person, messages } = thread;
  const Icon = KIND_ICONS[n.kind] ?? Bell;
  // A voicemail on the Lighthouse phone, or a call recorded on it: its recording to play, rather than a link to it (Nov 2026);
  // one forwarded too, from whoever forwarded it (Dec 2026), with the conversation with them beside it.
  const voicemail = n.kind === "system" ? recordingOf(n) : null;
  // Forwarding it on (Sean, Dec 2026): an administrator or a manager, to anyone they may message.
  const forwardTo = voicemail?.kind === "voicemail" && ["admin", "manager"].includes(me?.role) && !me?.viewingAs
    ? (await getMessageRecipients(me)).people.filter((p) => p.id !== me.id) : null;

  return (
    <>
      <Topbar title="Notification" sub={KIND_LABELS[n.kind] ?? "Notification"} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <Link
          href="/notifications"
          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-primary"
        >
          <ChevronLeft className="size-3.5" /> All notifications
        </Link>

        {/* The conversation takes most of the page, as a chat app does (Oct 2026). */}
        <div className={person ? "grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)] xl:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]" : "grid grid-cols-1 gap-4"}>
          <Card className={person ? "" : "xl:max-w-3xl"}>
            <SectionHeader label={KIND_LABELS[n.kind] ?? "Notification"} icon={Icon} />
            <div className="space-y-5 p-5">
              <h2 className="text-lg font-semibold leading-snug">{voicemail ? notificationText(n).title : n.title}</h2>

              {voicemail ? (
                <CallRecordingCard voicemail={voicemail} at={n.created_at} leadHref={n.link} />
              ) : (
              <>
              <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2.5 text-sm">
                <dt className="eyebrow">From</dt>
                <dd className="flex min-w-0 items-center gap-2">
                  {person ? (
                    <>
                      <span
                        className="flex size-7 shrink-0 items-center justify-center rounded-full text-[0.62rem] font-bold text-white"
                        style={{ background: colorFor(person.name) }}
                      >
                        {person.initials}
                      </span>
                      <span className="min-w-0 break-words">
                        {person.name}
                        <span className="text-muted-foreground"> · {ROLE_LABELS[person.role] ?? person.role}</span>
                      </span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">Lighthouse (automatic)</span>
                  )}
                </dd>
                <dt className="eyebrow">Received</dt>
                <dd><LocalTime iso={n.created_at} /></dd>
              </dl>

              {n.body ? (
                <p className="whitespace-pre-line break-words rounded-lg border border-[var(--panel-border)] bg-muted/30 px-4 py-3 text-sm leading-relaxed">
                  <LinkedText text={n.body} />
                </p>
              ) : null}
              </>
              )}

              <div className="flex flex-wrap gap-2">
                {n.link ? (
                  <Button asChild>
                    <Link href={n.link}>
                      {linkLabel(n.link)} <ArrowUpRight />
                    </Link>
                  </Button>
                ) : null}
                {forwardTo ? <ForwardVoicemail sid={voicemail.recordingSid} people={forwardTo} /> : null}
                {/* Keep it for later (client, Nov 2026). */}
                <KeepUnread id={n.id} />
              </div>
            </div>
          </Card>

          {person ? (
            <Card className="min-w-0">
              <SectionHeader label={`Conversation with ${person.name}`} icon={MessageSquare} />
              <NotificationThread
                anchorId={n.id}
                anchorUnread={!n.read_at}
                person={person}
                messages={messages}
              />
            </Card>
          ) : !n.read_at ? (
            <MarkThreadRead id={n.id} />
          ) : null}
        </div>
      </div>
    </>
  );
}

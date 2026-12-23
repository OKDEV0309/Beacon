import { notFound, redirect } from "next/navigation";
import { PhoneIncoming } from "lucide-react";
import Link from "@/components/shared/intent-link";
import Topbar from "@/components/layout/topbar";
import SectionHeader from "@/components/shared/section-header";
import { Card } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/server/session";

export const dynamic = "force-dynamic";

/**
 * A voicemail from its email (Sean, Dec 2026: "Listen in Lighthouse"): the reader's own notice of it, where it plays;
 * the latest when they have more than one (left, then forwarded). Their notices only: one that isn't theirs says so.
 */
export default async function VoicemailLink({ params }) {
  const { sid } = await params;
  if (!/^RE[0-9a-f]{32}$/i.test(sid)) notFound();
  const [supabase, me] = await Promise.all([createClient(), getCurrentUser()]);
  if (!me) notFound();
  const { data } = await supabase.from("notifications").select("id")
    .eq("user_id", me.id).eq("kind", "system").like("body", `%/api/phone/recordings/${sid}%`)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (data?.id) redirect(`/notifications/${data.id}`);
  return (
    <>
      <Topbar title="Voicemail" />
      <div className="flex-1 p-4 sm:p-6">
        <Card className="max-w-xl">
          <SectionHeader label="Voicemail" icon={PhoneIncoming} />
          <p className="p-5 text-sm text-muted-foreground" data-voicemail-not-yours>
            This voicemail isn&apos;t in your notifications. Whoever it was left for can forward it to you.{" "}
            <Link href="/notifications" className="font-medium text-primary hover:underline">All notifications</Link>
          </p>
        </Card>
      </div>
    </>
  );
}

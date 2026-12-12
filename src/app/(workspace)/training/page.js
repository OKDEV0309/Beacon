import Topbar from "@/components/layout/topbar";
import { getCurrentUser } from "@/lib/server/session";
import { getTrainingVideos } from "@/features/training/queries";
import TrainingLibrary from "@/features/training/components/training-library";

export const dynamic = "force-dynamic";

/**
 * Training (Sean, Dec 2026: "short videos that are archived by category… a place they can go to watch how to use
 * different features"): the how-to videos for the signed-in person's role, by category; an administrator's to add to.
 */
export default async function TrainingPage({ searchParams }) {
  const [videos, me, params] = await Promise.all([getTrainingVideos(), getCurrentUser(), searchParams]);
  // Just set their first password (Dec 2026): sent here to find their way around.
  const welcome = params?.welcome === "1" && videos.length > 0;
  const admin = me?.role === "admin";
  return (
    <>
      <Topbar title="Training" sub={admin ? `${videos.length} video${videos.length === 1 ? "" : "s"} · each shown to the roles it's for` : "Short how-to videos for Lighthouse"} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        {welcome ? (
          <p className="rounded-lg border border-primary/40 bg-primary/10 px-4 py-3 text-sm" data-training-welcome>
            Welcome to Lighthouse! Your account is ready. These short videos show you around, a minute or less each. Start with the first one, or pick any topic.
          </p>
        ) : null}
        <TrainingLibrary videos={videos} admin={admin} />
      </div>
    </>
  );
}

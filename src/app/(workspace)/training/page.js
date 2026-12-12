import Topbar from "@/components/layout/topbar";
import { getCurrentUser } from "@/lib/server/session";
import { getTrainingVideos } from "@/features/training/queries";
import TrainingLibrary from "@/features/training/components/training-library";

export const dynamic = "force-dynamic";

/**
 * Training (Sean, Dec 2026: "short videos that are archived by category… a place they can go to watch how to use
 * different features"): the how-to videos for the signed-in person's role, by category; an administrator's to add to.
 */
export default async function TrainingPage() {
  const [videos, me] = await Promise.all([getTrainingVideos(), getCurrentUser()]);
  const admin = me?.role === "admin";
  return (
    <>
      <Topbar title="Training" sub={admin ? `${videos.length} video${videos.length === 1 ? "" : "s"} · each shown to the roles it's for` : "Short how-to videos for Lighthouse"} />
      <div className="flex-1 p-4 sm:p-6">
        <TrainingLibrary videos={videos} admin={admin} />
      </div>
    </>
  );
}

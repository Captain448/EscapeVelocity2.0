import { Suspense } from "react";
import { MeetingRoomClient } from "./MeetingRoomClient";

async function MeetingPageContent({
  params,
}: {
  params: Promise<{ meetingId: string }>;
}) {
  const { meetingId } = await params;
  return <MeetingRoomClient meetingId={meetingId} />;
}

export default function MeetingPage({
  params,
}: {
  params: Promise<{ meetingId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-6xl px-4 py-12 text-sm text-zinc-500 sm:px-6">
          Loading meeting workspace...
        </div>
      }
    >
      <MeetingPageContent params={params} />
    </Suspense>
  );
}

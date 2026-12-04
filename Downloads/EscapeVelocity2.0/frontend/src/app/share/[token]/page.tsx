import { Suspense } from "react";
import { ShareNotesClient } from "./ShareNotesClient";

async function SharePageContent({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <ShareNotesClient token={token} />;
}

export default function SharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-zinc-500 sm:px-6">
          Loading shared notes...
        </div>
      }
    >
      <SharePageContent params={params} />
    </Suspense>
  );
}

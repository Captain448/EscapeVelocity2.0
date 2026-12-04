"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { PublicMeetingPayload } from "@/contracts";
import { ShieldCheckIcon } from "@/components/Icons";
import { NotesView } from "@/components/NotesView";
import { TranscriptView } from "@/components/TranscriptView";
import { DEMO_MOCK_NOTES } from "@/hooks/useMeetingSocket";
import { getSharedMeeting } from "@/lib/api/meetings";
import { formatTimestamp } from "@/lib/format";

interface ShareNotesClientProps {
  token: string;
}

const DEMO_SHARED_PAYLOAD: PublicMeetingPayload = {
  title: "VOXORA Architecture & Tab Audio Sync (Sample Share)",
  createdAt: "2026-12-04T07:00:00.000Z",
  duration: 185,
  speakers: [
    { speakerId: 0, displayName: "Speaker 1" },
    { speakerId: 1, displayName: "Speaker 2" },
  ],
  segments: [
    {
      id: "sample-seg-1",
      meetingId: "demo",
      speakerId: 0,
      text: "Let's verify tab audio capture first in desktop Chrome and Edge with getDisplayMedia.",
      startTime: 2,
      endTime: 9,
      isFinal: true,
    },
    {
      id: "sample-seg-2",
      meetingId: "demo",
      speakerId: 1,
      text: "Confirmed. We verify audio tracks exist, strip the video track from transmission, and send binary WebSocket chunks.",
      startTime: 10,
      endTime: 18,
      isFinal: true,
    },
  ],
  notes: DEMO_MOCK_NOTES,
};

export function ShareNotesClient({ token }: ShareNotesClientProps) {
  const [data, setData] = useState<PublicMeetingPayload | null>(
    token === "demo-share" ? DEMO_SHARED_PAYLOAD : null
  );
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(token !== "demo-share");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (token === "demo-share") return;

    let cancelled = false;

    getSharedMeeting(token)
      .then((payload) => {
        if (cancelled) return;
        if (!payload) {
          setNotFound(true);
        } else {
          setData(payload);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : "Failed to load shared meeting."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-slate-500 sm:px-6">
        Loading shared meeting notes...
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center sm:px-6">
        <p className="font-mono text-xs font-semibold uppercase tracking-wider text-rose-600">
          404 — Not Found
        </p>
        <h1 className="mt-2 text-2xl font-bold text-slate-900 dark:text-zinc-50">
          Shared meeting link is invalid or expired
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-zinc-400">
          No shared notes were found for this token. Check that you copied the
          complete URL.
        </p>
        <Link
          href="/"
          className="mt-6 inline-block rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900"
        >
          Go to VOXORA Home
        </Link>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <h1 className="text-base font-semibold">
            Could not load shared meeting
          </h1>
          <p className="mt-1">{error || "Unknown error."}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-6 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
            <ShieldCheckIcon className="h-3.5 w-3.5" />
            Read-Only Shared Notes
          </span>
          {token === "demo-share" && (
            <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200">
              Sample Preview
            </span>
          )}
        </div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-50">
          {data.title}
        </h1>
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500 dark:text-zinc-400">
          <span>
            Recorded:{" "}
            {new Date(data.createdAt).toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </span>
          <span>Duration: {formatTimestamp(data.duration)}</span>
          <span>Segments: {data.segments.length}</span>
        </div>
        <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-zinc-800 dark:text-zinc-400">
          This page is strictly read-only. Anyone possessing this URL can view
          these meeting notes and transcript.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          {data.notes ? (
            <NotesView
              notes={data.notes}
              readOnly
              meetingTitle={data.title}
            />
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-950">
              Notes are not available for this meeting.
            </div>
          )}
        </div>
        <div>
          <TranscriptView
            segments={data.segments}
            interimSegment={null}
            speakers={data.speakers}
            allowSpeakerRename={false}
            emptyMessage="No finalized transcript segments were recorded."
          />
        </div>
      </div>
    </div>
  );
}

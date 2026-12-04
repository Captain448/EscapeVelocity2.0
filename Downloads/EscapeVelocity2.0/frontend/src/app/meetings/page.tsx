"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { MeetingListItem, MeetingPlatform } from "@/contracts";
import { deleteMeeting, listMeetings } from "@/lib/api/meetings";
import { formatTimestamp } from "@/lib/format";

export default function MeetingsHistoryPage() {
  const [meetings, setMeetings] = useState<MeetingListItem[]>([]);
  const [search, setSearch] = useState("");
  const [platform, setPlatform] = useState<MeetingPlatform | "">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await listMeetings({
        search: search || undefined,
        platform: platform || undefined,
        dateFrom: dateFrom ? new Date(dateFrom).toISOString() : undefined,
        dateTo: dateTo ? new Date(`${dateTo}T23:59:59Z`).toISOString() : undefined,
      });
      setMeetings(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load meetings.");
    } finally {
      setLoading(false);
    }
  }, [search, platform, dateFrom, dateTo]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const handleDelete = async (meetingId: string) => {
    try {
      await deleteMeeting(meetingId);
      setMeetings((prev) => prev.filter((m) => m.meetingId !== meetingId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete meeting.");
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-50">Meeting History</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
            Search transcripts, summaries, platforms, and dates across your VOXORA meetings.
          </p>
        </div>
        <Link
          href="/"
          className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          + New Meeting
        </Link>
      </div>

      <div className="mb-6 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-900/40">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search title or summary..."
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
        />
        <select
          value={platform}
          onChange={(e) => setPlatform(e.target.value as MeetingPlatform | "")}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none dark:border-zinc-700 dark:bg-zinc-950"
        >
          <option value="">All Platforms</option>
          <option value="google_meet">Google Meet</option>
          <option value="zoom_web">Zoom Web</option>
          <option value="teams_web">Microsoft Teams</option>
          <option value="browser_tab">Browser Tab</option>
          <option value="microphone">Microphone</option>
        </select>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="From date"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none dark:border-zinc-700 dark:bg-zinc-950"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="To date"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none dark:border-zinc-700 dark:bg-zinc-950"
        />
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-950">
          Loading meetings...
        </div>
      ) : meetings.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-950">
          No meetings match your filters.
        </div>
      ) : (
        <div className="space-y-3">
          {meetings.map((m) => (
            <div
              key={m.meetingId}
              className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-900/40"
            >
              <Link href={`/meetings/${encodeURIComponent(m.meetingId)}`} className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                    {m.title}
                  </h2>
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                    {m.platform.replace("_", " ")}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold uppercase text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                    {m.status}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                  {new Date(m.createdAt).toLocaleString()} • Duration: {formatTimestamp(m.durationSeconds)} •{" "}
                  {m.decisionCount} decisions • {m.actionItemCount} action items
                </p>
                {m.summaryPreview && (
                  <p className="mt-2 line-clamp-2 text-sm text-slate-600 dark:text-zinc-300">
                    {m.summaryPreview}
                  </p>
                )}
              </Link>
              <div className="flex shrink-0 items-center gap-2">
                <Link
                  href={`/meetings/${encodeURIComponent(m.meetingId)}`}
                  className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-200"
                >
                  Open Details
                </Link>
                <button
                  type="button"
                  onClick={() => void handleDelete(m.meetingId)}
                  className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-300"
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

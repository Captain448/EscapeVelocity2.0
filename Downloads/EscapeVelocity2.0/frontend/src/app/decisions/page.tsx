"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { TrackedDecision, TrackedDecisionStatus } from "@/contracts";
import { listDecisions, updateDecision } from "@/lib/api/meetings";
import { formatTimestamp } from "@/lib/format";

const STATUSES: TrackedDecisionStatus[] = [
  "proposed",
  "confirmed",
  "conditional",
  "pending",
  "rejected",
];

export default function DecisionsPage() {
  const [decisions, setDecisions] = useState<TrackedDecision[]>([]);
  const [filter, setFilter] = useState<TrackedDecisionStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await listDecisions({ status: filter || undefined });
      setDecisions(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load decisions.");
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const handleStatusUpdate = async (id: string, status: TrackedDecisionStatus) => {
    try {
      const updated = await updateDecision(id, { status });
      setDecisions((prev) => prev.map((d) => (d.id === id ? updated : d)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update decision.");
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-50">
            Decision Tracker
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
            Track proposals, conditional agreements, pending items, confirmed decisions, and audit history.
          </p>
        </div>
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value as TrackedDecisionStatus | "")}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-zinc-700 dark:bg-zinc-950"
        >
          <option value="">All Statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-950">
          Loading decisions...
        </div>
      ) : decisions.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-950">
          No decisions tracked yet.
        </div>
      ) : (
        <div className="space-y-3">
          {decisions.map((d) => (
            <div
              key={d.id}
              className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/40"
            >
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{d.text}</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                    Timestamp: {formatTimestamp(d.timestampSeconds)} •{" "}
                    <Link
                      href={`/meetings/${encodeURIComponent(d.meetingId)}`}
                      className="text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Open Source Meeting
                    </Link>
                  </p>
                </div>
                <select
                  value={d.status}
                  onChange={(e) =>
                    void handleStatusUpdate(d.id, e.target.value as TrackedDecisionStatus)
                  }
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold capitalize dark:border-zinc-700 dark:bg-zinc-950"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              {d.history.length > 0 && (
                <div className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-500 dark:border-zinc-800">
                  History:{" "}
                  {d.history.map((h) => `${h.status} (${new Date(h.changedAt).toLocaleDateString()})`).join(" → ")}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

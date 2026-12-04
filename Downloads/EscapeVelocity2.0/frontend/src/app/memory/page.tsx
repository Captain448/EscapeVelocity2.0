"use client";

import { useState } from "react";
import Link from "next/link";
import type { MemoryQueryResult } from "@/contracts";
import { queryMeetingMemory } from "@/lib/api/meetings";
import { formatTimestamp } from "@/lib/format";

export default function MeetingMemoryPage() {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<MemoryQueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await queryMeetingMemory(question.trim());
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to query meeting memory.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-50">
        Cross-Meeting Memory
      </h1>
      <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
        Ask questions across your past meetings, uncover recurring topics, and check unresolved tasks with source citations.
      </p>

      <form onSubmit={handleAsk} className="mt-6 flex flex-col gap-3 sm:flex-row">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder='e.g., "What did we discuss about the product launch in our last three meetings?"'
          className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {loading ? "Searching Memory..." : "Ask Memory AI"}
        </button>
      </form>

      {error && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          {error}
        </div>
      )}

      {result && (
        <div className="mt-6 space-y-6">
          <section className="rounded-2xl border border-indigo-200/80 bg-white p-6 shadow-xs dark:border-indigo-900/50 dark:bg-zinc-900/40">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
              Memory Synthesis
            </h2>
            <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-zinc-200">
              {result.answer}
            </p>
            {result.recurringTopics.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-500">Recurring topics:</span>
                {result.recurringTopics.map((topic) => (
                  <span
                    key={topic}
                    className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                  >
                    {topic}
                  </span>
                ))}
              </div>
            )}
          </section>

          <div className="grid gap-6 md:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/40">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Source Evidence ({result.sources.length})
              </h3>
              {result.sources.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No matching transcript excerpts.</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {result.sources.map((src, idx) => (
                    <li
                      key={`${src.meetingId}-${idx}`}
                      className="rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Link
                          href={`/meetings/${encodeURIComponent(src.meetingId)}`}
                          className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          {src.meetingTitle}
                        </Link>
                        <span className="font-mono text-slate-500">
                          {src.speakerLabel} @ {formatTimestamp(src.startTime)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-slate-700 dark:text-zinc-300">{src.excerpt}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/40">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Unresolved Tasks ({result.unresolvedTasks.length})
              </h3>
              {result.unresolvedTasks.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No unresolved tasks found.</p>
              ) : (
                <ul className="mt-3 space-y-2.5">
                  {result.unresolvedTasks.map((t) => (
                    <li
                      key={t.id}
                      className="rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    >
                      <p className="font-semibold text-slate-800 dark:text-zinc-200">{t.title}</p>
                      <p className="mt-1 text-slate-500">
                        Assignee: {t.assignee ?? "Unassigned"} • Deadline: {t.deadline ?? "None"}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

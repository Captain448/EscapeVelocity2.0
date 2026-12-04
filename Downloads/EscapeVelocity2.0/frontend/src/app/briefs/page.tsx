"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { MeetingBrief } from "@/contracts";
import { generateBrief, getExportUrl, listBriefs } from "@/lib/api/meetings";

export default function BriefsPage() {
  const [topic, setTopic] = useState("");
  const [briefs, setBriefs] = useState<MeetingBrief[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listBriefs()
      .then(setBriefs)
      .catch(() => {});
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const created = await generateBrief({ topic: topic.trim() });
      setBriefs((prev) => [created, ...prev]);
      setTopic("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate meeting brief.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-50">
        Personalized Meeting Briefs
      </h1>
      <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
        Generate pre-meeting briefings from related past decisions, unresolved tasks, and open questions.
      </p>

      <form onSubmit={handleGenerate} className="mt-6 flex flex-col gap-3 sm:flex-row">
        <input
          type="text"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="e.g., Product Review / Q3 Budget Follow-up"
          className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
        />
        <button
          type="submit"
          disabled={loading || !topic.trim()}
          className="rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {loading ? "Generating Brief..." : "Generate Brief"}
        </button>
      </form>

      {error && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          {error}
        </div>
      )}

      <div className="mt-6 space-y-5">
        {briefs.map((brief) => (
          <section
            key={brief.id}
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
                  {brief.topic}
                </h2>
                <p className="text-xs text-slate-500">
                  Generated {new Date(brief.createdAt).toLocaleString()}
                </p>
              </div>
              <a
                href={getExportUrl(`/api/briefs/${encodeURIComponent(brief.id)}/export.pdf`)}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
              >
                Download Brief PDF
              </a>
            </div>

            <p className="mt-4 text-sm leading-relaxed text-slate-700 dark:text-zinc-300">
              {brief.summary}
            </p>

            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div className="rounded-xl bg-slate-50 p-4 dark:bg-zinc-950">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Previous Decisions ({brief.previousDecisions.length})
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-700 dark:text-zinc-300">
                  {brief.previousDecisions.length === 0 ? (
                    <li>None recorded.</li>
                  ) : (
                    brief.previousDecisions.map((d, i) => (
                      <li key={i}>
                        • <strong>[{d.status}]</strong> {d.text} (
                        <Link
                          href={`/meetings/${encodeURIComponent(d.meetingId)}`}
                          className="text-indigo-600 hover:underline"
                        >
                          {d.meetingTitle}
                        </Link>
                        )
                      </li>
                    ))
                  )}
                </ul>
              </div>

              <div className="rounded-xl bg-slate-50 p-4 dark:bg-zinc-950">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Unresolved Tasks ({brief.unresolvedTasks.length})
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-700 dark:text-zinc-300">
                  {brief.unresolvedTasks.length === 0 ? (
                    <li>No unresolved tasks.</li>
                  ) : (
                    brief.unresolvedTasks.map((t) => (
                      <li key={t.id}>
                        • {t.title} ({t.assignee ?? "Unassigned"})
                      </li>
                    ))
                  )}
                </ul>
              </div>

              <div className="rounded-xl bg-slate-50 p-4 dark:bg-zinc-950">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Open Questions
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-700 dark:text-zinc-300">
                  {brief.openQuestions.length === 0 ? (
                    <li>None.</li>
                  ) : (
                    brief.openQuestions.map((q, i) => <li key={i}>• {q}</li>)
                  )}
                </ul>
              </div>

              <div className="rounded-xl bg-slate-50 p-4 dark:bg-zinc-950">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Suggested Discussion Points
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-700 dark:text-zinc-300">
                  {brief.suggestedTopics.length === 0 ? (
                    <li>None.</li>
                  ) : (
                    brief.suggestedTopics.map((s, i) => <li key={i}>• {s}</li>)
                  )}
                </ul>
              </div>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

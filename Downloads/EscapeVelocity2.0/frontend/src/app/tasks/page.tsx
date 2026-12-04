"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { MeetingTask, TaskStatus } from "@/contracts";
import { getExportUrl, listTasks, updateTask } from "@/lib/api/meetings";

export default function TasksPage() {
  const [tasks, setTasks] = useState<MeetingTask[]>([]);
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await listTasks({
        status: statusFilter || undefined,
      });
      setTasks(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tasks.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const handleStatusChange = async (taskId: string, status: TaskStatus) => {
    try {
      const updated = await updateTask(taskId, { status, isConfirmed: true });
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update task.");
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-50">
            Action Items &amp; Tasks
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
            Confirm live-detected tasks, edit status, and export to CSV or ICS calendar.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as TaskStatus | "")}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-zinc-700 dark:bg-zinc-950"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="dismissed">Dismissed</option>
          </select>
          <a
            href={getExportUrl("/api/tasks/export.csv")}
            className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
          >
            Export CSV
          </a>
          <a
            href={getExportUrl("/api/tasks/export.ics")}
            className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            Export Calendar (.ics)
          </a>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-950">
          Loading tasks...
        </div>
      ) : tasks.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-950">
          No action items recorded yet.
        </div>
      ) : (
        <div className="space-y-3">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-900/40"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    {task.title}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      task.isConfirmed
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                    }`}
                  >
                    {task.isConfirmed ? "Confirmed" : "Potential (Live)"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                  Assignee: <strong>{task.assignee ?? "Unassigned"}</strong> • Deadline:{" "}
                  <strong>{task.deadline ?? "Not specified"}</strong> •{" "}
                  <Link
                    href={`/meetings/${encodeURIComponent(task.meetingId)}`}
                    className="text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    View Meeting
                  </Link>
                </p>
              </div>
              <select
                value={task.status}
                onChange={(e) => void handleStatusChange(task.id, e.target.value as TaskStatus)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-950"
              >
                <option value="pending">Pending</option>
                <option value="in_progress">In Progress</option>
                <option value="completed">Completed</option>
                <option value="dismissed">Dismissed</option>
              </select>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

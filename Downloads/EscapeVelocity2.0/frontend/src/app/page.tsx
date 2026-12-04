"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  DashboardOverview,
  MeetingListItem,
  MeetingPlatform,
  RecordingSourceMode,
} from "@/contracts";
import { BrowserSupportBanner } from "@/components/BrowserSupportBanner";
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  LayersIcon,
  MicIcon,
  MonitorAudioIcon,
  ShareIcon,
  TrashIcon,
} from "@/components/Icons";
import {
  createMeeting,
  getApiBaseUrl,
  getDashboardOverview,
  listMeetings,
} from "@/lib/api/meetings";
import { getStoredAuth } from "@/lib/auth/session";
import { formatTimestamp } from "@/lib/format";
import {
  clearRecentMeetings,
  loadRecentMeetings,
  removeRecentMeeting,
  saveRecentMeeting,
  type RecentMeetingItem,
} from "@/lib/storage/recentMeetings";

const EMPTY_MEETINGS: RecentMeetingItem[] = [];
const subscribeStorage = (callback: () => void) => {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
};
let cachedMeetingsJson = "";
let cachedMeetingsValue: RecentMeetingItem[] = EMPTY_MEETINGS;
function getClientRecentMeetings(): RecentMeetingItem[] {
  const list = loadRecentMeetings();
  const serialized = JSON.stringify(list);
  if (serialized !== cachedMeetingsJson) {
    cachedMeetingsJson = serialized;
    cachedMeetingsValue = list;
  }
  return cachedMeetingsValue;
}

const SOURCE_OPTIONS: Array<{
  id: RecordingSourceMode;
  label: string;
  hint: string;
}> = [
  { id: "tab", label: "Browser Tab", hint: "Google Meet / remote audio" },
  { id: "microphone", label: "Microphone", hint: "Local voice only" },
  { id: "combined", label: "Combined", hint: "Tab + Mic (headphones)" },
];

const PLATFORMS: Array<{ id: MeetingPlatform; label: string }> = [
  { id: "google_meet", label: "Google Meet" },
  { id: "zoom_web", label: "Zoom Web" },
  { id: "teams_web", label: "Microsoft Teams" },
  { id: "browser_tab", label: "Browser Tab" },
  { id: "microphone", label: "Microphone" },
];

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "hi", label: "Hindi" },
  { code: "ja", label: "Japanese" },
  { code: "auto", label: "Auto-detect" },
];

export default function DashboardPage() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [defaultSource, setDefaultSource] =
    useState<RecordingSourceMode>("tab");
  const [platform, setPlatform] = useState<MeetingPlatform>("google_meet");
  const [language, setLanguage] = useState("en");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [backendMeetings, setBackendMeetings] = useState<MeetingListItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [platformFilter, setPlatformFilter] = useState<MeetingPlatform | "">("");
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  const recentMeetings = useSyncExternalStore(
    subscribeStorage,
    getClientRecentMeetings,
    () => EMPTY_MEETINGS
  );

  const loadDashboardData = useCallback(async () => {
    try {
      const [ov, mtgs] = await Promise.all([
        getDashboardOverview(),
        listMeetings({
          search: searchQuery || undefined,
          platform: platformFilter || undefined,
        }),
      ]);
      setOverview(ov);
      setBackendMeetings(mtgs);
    } catch {
      // Backend might be offline; local recent meetings remain available.
    }
  }, [searchQuery, platformFilter]);

  useEffect(() => {
    const syncAuth = () => setIsAuthenticated(Boolean(getStoredAuth()));
    const timer = window.setTimeout(() => {
      syncAuth();
      void loadDashboardData();
    }, 0);
    window.addEventListener("voxora-auth-changed", syncAuth);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("voxora-auth-changed", syncAuth);
    };
  }, [loadDashboardData]);

  const handleCreateMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    const trimmed = title.trim();

    try {
      const created = await createMeeting({
        ...(trimmed ? { title: trimmed } : {}),
        platform: defaultSource === "microphone" ? "microphone" : platform,
        sourceMode: defaultSource,
        language,
      });
      saveRecentMeeting({
        meetingId: created.meetingId,
        title: created.title,
        status: created.status,
        createdAt: new Date().toISOString(),
      });
      router.push(
        `/meetings/${encodeURIComponent(
          created.meetingId
        )}?source=${defaultSource}`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to create meeting on backend."
      );
      setCreating(false);
    }
  };

  const handleStartDemoMeeting = () => {
    const demoId = `demo-${Date.now().toString(36)}`;
    const demoTitle = title.trim() || "Tab Audio & Live Transcript Demo";
    saveRecentMeeting({
      meetingId: demoId,
      title: demoTitle,
      status: "created",
      createdAt: new Date().toISOString(),
      isDemo: true,
    });
    router.push(
      `/meetings/${encodeURIComponent(
        demoId
      )}?demo=1&source=${defaultSource}&title=${encodeURIComponent(demoTitle)}`
    );
  };

  const totalHours = overview
    ? (overview.totalDurationSeconds / 3600).toFixed(1)
    : "0.0";

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <BrowserSupportBanner />

      {/* VOXORA Hero */}
      <div className="mb-6 rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50 via-white to-violet-50/70 p-6 shadow-xs dark:border-indigo-900/60 dark:from-indigo-950/40 dark:via-zinc-950 dark:to-violet-950/20">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-3 py-0.5 text-xs font-semibold text-indigo-800 dark:bg-indigo-900/70 dark:text-indigo-200">
              VOXORA • Every Meeting. Understood. Remembered. Actionable.
            </span>
            <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-zinc-50">
              Your meetings happen anywhere. Your intelligence lives in VOXORA.
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-zinc-400">
              Capture Google Meet, Zoom Web, Microsoft Teams, or microphone audio with our Chrome Extension or web companion — no bots joining your calls.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/extension"
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-500"
            >
              <span>Install Chrome Extension</span>
              <ArrowRightIcon className="h-4 w-4" />
            </Link>
            <Link
              href="/audio-test"
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <MonitorAudioIcon className="h-4 w-4" />
              <span>Tab Audio Test Bench</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Anonymous Quick Mode Banner */}
      {!isAuthenticated && (
        <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/70 px-5 py-3.5 text-xs text-emerald-950 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/50 dark:bg-emerald-950/25 dark:text-emerald-200">
          <div>
            <strong>No-Signup Quick Mode Active:</strong> Try VOXORA immediately. Anonymous sessions persist for 14 days and can be claimed into your account anytime.
          </div>
          <Link
            href="/register"
            className="shrink-0 rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-600"
          >
            Create Account &amp; Claim History
          </Link>
        </div>
      )}

      {/* Smart Dashboard KPI Cards */}
      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
          <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">Total Meetings</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-zinc-50">
            {overview?.totalMeetings ?? backendMeetings.length}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
          <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">Meeting Hours</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-zinc-50">{totalHours}h</p>
        </div>
        <Link
          href="/tasks"
          className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs transition hover:border-indigo-300 dark:border-zinc-800 dark:bg-zinc-900/40"
        >
          <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">Pending Tasks</p>
          <p className="mt-1 text-2xl font-bold text-amber-600 dark:text-amber-400">
            {overview?.pendingActionItems ?? 0}
          </p>
        </Link>
        <Link
          href="/tasks"
          className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs transition hover:border-indigo-300 dark:border-zinc-800 dark:bg-zinc-900/40"
        >
          <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">Completed Tasks</p>
          <p className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {overview?.completedActionItems ?? 0}
          </p>
        </Link>
        <Link
          href="/decisions"
          className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs transition hover:border-indigo-300 dark:border-zinc-800 dark:bg-zinc-900/40"
        >
          <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">Confirmed Decisions</p>
          <p className="mt-1 text-2xl font-bold text-indigo-600 dark:text-indigo-400">
            {overview?.confirmedDecisions ?? 0}
          </p>
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left Column: Create Meeting + Backend Summaries */}
        <div className="space-y-6 lg:col-span-2">
          <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-50">
              Start New Meeting Session
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
              Creates a session via{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                POST {getApiBaseUrl()}/api/meetings
              </code>
              , or launch offline in Demo Simulation mode.
            </p>

            <form onSubmit={handleCreateMeeting} className="mt-5 space-y-5">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="meeting-title"
                    className="block text-sm font-medium text-slate-700 dark:text-zinc-300"
                  >
                    Meeting Title
                  </label>
                  <input
                    id="meeting-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Weekly Product & Engineering Sync"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="meeting-language"
                    className="block text-sm font-medium text-slate-700 dark:text-zinc-300"
                  >
                    Language
                  </label>
                  <select
                    id="meeting-language"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="meeting-platform"
                    className="block text-sm font-medium text-slate-700 dark:text-zinc-300"
                  >
                    Meeting Platform
                  </label>
                  <select
                    id="meeting-platform"
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value as MeetingPlatform)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    {PLATFORMS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <span className="block text-sm font-medium text-slate-700 dark:text-zinc-300">
                  Default Audio Source
                </span>
                <div className="mt-2 grid gap-2.5 sm:grid-cols-3">
                  {SOURCE_OPTIONS.map((opt) => {
                    const active = defaultSource === opt.id;
                    const Icon =
                      opt.id === "tab"
                        ? MonitorAudioIcon
                        : opt.id === "microphone"
                        ? MicIcon
                        : LayersIcon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDefaultSource(opt.id)}
                        className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                          active
                            ? "border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/20 dark:border-indigo-500 dark:bg-indigo-950/40"
                            : "border-slate-200 bg-white hover:border-slate-300 dark:border-zinc-800 dark:bg-zinc-950"
                        }`}
                      >
                        <Icon
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            active
                              ? "text-indigo-600 dark:text-indigo-400"
                              : "text-slate-400"
                          }`}
                        />
                        <div>
                          <p className="text-xs font-semibold text-slate-900 dark:text-zinc-100">
                            {opt.label}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                            {opt.hint}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
                >
                  <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <div>
                    <p className="font-semibold">{error}</p>
                    <p className="mt-1 text-xs opacity-90">
                      If the backend server isn&apos;t running yet, click{" "}
                      <strong>Start Demo Meeting</strong> below to test real
                      browser audio capture + simulated live transcription.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                >
                  <span>
                    {creating ? "Creating Meeting..." : "Create Meeting (Backend)"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleStartDemoMeeting}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  Start Demo Meeting (Offline UI)
                </button>
              </div>
            </form>
          </section>

          {/* Recent Meeting Summaries & Search */}
          <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                Recent Summaries &amp; Meetings
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search meetings..."
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
                />
                <select
                  value={platformFilter}
                  onChange={(e) => setPlatformFilter(e.target.value as MeetingPlatform | "")}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none dark:border-zinc-700 dark:bg-zinc-950"
                >
                  <option value="">All Platforms</option>
                  {PLATFORMS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <Link
                  href="/meetings"
                  className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  View all →
                </Link>
              </div>
            </div>

            {backendMeetings.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500 dark:text-zinc-400">
                No backend meetings recorded yet. Start a meeting above or via the VOXORA Chrome Extension.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {backendMeetings.slice(0, 6).map((m) => (
                  <Link
                    key={m.meetingId}
                    href={`/meetings/${encodeURIComponent(m.meetingId)}`}
                    className="block rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 transition hover:border-indigo-300 dark:border-zinc-800 dark:bg-zinc-950/60"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-zinc-100">
                        {m.title}
                      </span>
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="rounded bg-indigo-100 px-2 py-0.5 font-medium text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">
                          {m.platform.replace("_", " ")}
                        </span>
                        <span className="rounded bg-slate-200 px-2 py-0.5 font-mono text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                          {formatTimestamp(m.durationSeconds)}
                        </span>
                        <span className="rounded bg-emerald-100 px-2 py-0.5 font-semibold uppercase text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                          {m.status}
                        </span>
                      </div>
                    </div>
                    {m.summaryPreview && (
                      <p className="mt-2 line-clamp-2 text-xs text-slate-600 dark:text-zinc-400">
                        {m.summaryPreview}
                      </p>
                    )}
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Sidebar: Quick Intelligence & Recent Browser Sessions */}
        <aside className="space-y-6">
          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              VOXORA Intelligence Shortcuts
            </h2>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <Link
                  href="/memory"
                  className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 font-medium text-slate-800 transition hover:border-indigo-300 dark:border-zinc-800 dark:text-zinc-200"
                >
                  <span>Ask Cross-Meeting Memory</span>
                  <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">Open</span>
                </Link>
              </li>
              <li>
                <Link
                  href="/briefs"
                  className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 font-medium text-slate-800 transition hover:border-indigo-300 dark:border-zinc-800 dark:text-zinc-200"
                >
                  <span>Generate Pre-Meeting Brief</span>
                  <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">Open</span>
                </Link>
              </li>
              <li>
                <Link
                  href="/share/demo-share"
                  className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 font-medium text-slate-800 transition hover:border-indigo-300 dark:border-zinc-800 dark:text-zinc-200"
                >
                  <span className="flex items-center gap-2">
                    <ShareIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Sample Share Page</span>
                  </span>
                  <span className="font-mono text-xs text-slate-500">/share/demo-share</span>
                </Link>
              </li>
            </ul>
          </section>

          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Recent Browser Sessions
              </h2>
              {recentMeetings.length > 0 && (
                <button
                  type="button"
                  onClick={clearRecentMeetings}
                  className="text-[11px] font-medium text-slate-400 hover:text-rose-600 dark:text-zinc-500"
                >
                  Clear all
                </button>
              )}
            </div>

            {recentMeetings.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500 dark:text-zinc-400">
                No recent meetings saved in this browser yet.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {recentMeetings.map((item) => (
                  <li
                    key={item.meetingId}
                    className="group flex items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2 transition hover:border-slate-300 dark:border-zinc-800 dark:bg-zinc-900/60"
                  >
                    <Link
                      href={`/meetings/${encodeURIComponent(item.meetingId)}${
                        item.isDemo
                          ? `?demo=1&title=${encodeURIComponent(item.title)}`
                          : ""
                      }`}
                      className="min-w-0 flex-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium text-slate-900 dark:text-zinc-100">
                          {item.title}
                        </span>
                        <span className="shrink-0 rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                          {item.isDemo ? "Demo" : item.status}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        {item.meetingId}
                      </p>
                    </Link>
                    <button
                      type="button"
                      aria-label={`Remove ${item.title}`}
                      onClick={() => removeRecentMeeting(item.meetingId)}
                      className="rounded p-1 text-slate-400 opacity-70 hover:bg-slate-200 hover:text-rose-600 group-hover:opacity-100 dark:hover:bg-zinc-800"
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

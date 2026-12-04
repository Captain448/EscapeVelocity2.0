"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type {
  EmailTone,
  FollowUpEmail,
  MeetingBrief,
  MeetingChatMessage,
  MeetingPlatform,
  MeetingStatus,
  MeetingTask,
  RecordingSourceMode,
  TaskStatus,
  TrackedDecision,
  TrackedDecisionStatus,
} from "@/contracts";
import { AudioMeter } from "@/components/AudioMeter";
import { BrowserSupportBanner } from "@/components/BrowserSupportBanner";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  CopyIcon,
  DownloadIcon,
  HeadphonesIcon,
  LayersIcon,
  MicIcon,
  MonitorAudioIcon,
  RefreshIcon,
  ShareIcon,
  ShieldCheckIcon,
} from "@/components/Icons";
import { NotesView } from "@/components/NotesView";
import { TranscriptView } from "@/components/TranscriptView";
import { useAudioCapture } from "@/hooks/useAudioCapture";
import { useMeetingSocket } from "@/hooks/useMeetingSocket";
import {
  askMeetingQuestion,
  createDecision,
  createTask,
  generateBrief,
  generateFollowUpEmail,
  getExportUrl,
  getMeeting,
  getMeetingChat,
  getMeetingNotes,
  getMeetingQr,
  getMeetingTranscript,
  getMeetingTranslations,
  listBriefs,
  listDecisions,
  listFollowUpEmails,
  listTasks,
  retryMeetingNotes,
  revokeMeetingShare,
  translateMeeting,
  updateDecision,
  updateFollowUpEmail,
  updateMeeting,
  updateTask,
} from "@/lib/api/meetings";
import { formatTimestamp } from "@/lib/format";

interface MeetingRoomClientProps {
  meetingId: string;
}

type WorkspaceTab =
  | "overview"
  | "transcript"
  | "summary"
  | "decisions"
  | "tasks"
  | "ask"
  | "email"
  | "brief"
  | "share";

const WORKSPACE_TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "transcript", label: "Transcript" },
  { id: "summary", label: "AI Summary" },
  { id: "decisions", label: "Decisions" },
  { id: "tasks", label: "Action Items" },
  { id: "ask", label: "Ask AI" },
  { id: "email", label: "Follow-up Email" },
  { id: "brief", label: "Meeting Brief" },
  { id: "share", label: "Share" },
];

const SOURCE_MODES: Array<{
  id: RecordingSourceMode;
  label: string;
  desc: string;
}> = [
  {
    id: "tab",
    label: "Browser Tab",
    desc: "Capture remote participants (Google Meet, Zoom, Teams)",
  },
  {
    id: "microphone",
    label: "Microphone",
    desc: "Capture your local microphone audio",
  },
  {
    id: "combined",
    label: "Combined (Tab + Mic)",
    desc: "Mix remote tab audio + local mic via AudioContext",
  },
];

const LANGUAGES: Array<{ code: string; label: string }> = [
  { code: "en-US", label: "English (US)" },
  { code: "en-GB", label: "English (UK)" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "hi", label: "Hindi" },
  { code: "ja", label: "Japanese" },
  { code: "pt", label: "Portuguese" },
  { code: "auto", label: "Auto-detect" },
];

const TRANSLATION_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: "", label: "Off (Original only)" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "hi", label: "Hindi" },
  { code: "ja", label: "Japanese" },
  { code: "pt", label: "Portuguese" },
  { code: "en", label: "English" },
];

const PIPELINE_STEPS: Array<{ key: string; label: string }> = [
  { key: "created", label: "Ready" },
  { key: "connecting", label: "Speech Ready" },
  { key: "recording", label: "Recording" },
  { key: "finalizing", label: "Flushing Audio" },
  { key: "generating_notes", label: "AI Notes" },
  { key: "completed", label: "Completed" },
];

function getPipelineIndex(
  meetingStatus: MeetingStatus,
  recordingStatus: string | null
): number {
  if (meetingStatus === "completed") return 5;
  if (
    meetingStatus === "generating_notes" ||
    meetingStatus === "transcript_ready"
  ) {
    return 4;
  }
  if (meetingStatus === "finalizing" || recordingStatus === "finalizing") {
    return 3;
  }
  if (
    meetingStatus === "recording" ||
    recordingStatus === "recording" ||
    recordingStatus === "paused"
  ) {
    return 2;
  }
  if (recordingStatus === "connecting") return 1;
  return 0;
}

export function MeetingRoomClient({ meetingId }: MeetingRoomClientProps) {
  const searchParams = useSearchParams();
  const isDemoQuery = searchParams.get("demo") === "1";
  const queryTitle = searchParams.get("title");
  const querySource = searchParams.get("source");
  const initialSource: RecordingSourceMode =
    querySource === "microphone" || querySource === "combined"
      ? querySource
      : "tab";

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("overview");
  const [demoMode, setDemoMode] = useState(isDemoQuery);
  const [title, setTitle] = useState(queryTitle || `Meeting ${meetingId}`);
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(queryTitle || `Meeting ${meetingId}`);
  const [platform, setPlatform] = useState<MeetingPlatform>("browser_tab");
  const [language, setLanguage] = useState<string>("en-US");
  const [translationTargetLanguage, setTranslationTargetLanguage] = useState<string>("");
  const [sourceMode, setSourceMode] = useState<RecordingSourceMode>(initialSource);
  const [consentChecked, setConsentChecked] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(!isDemoQuery);
  const [restError, setRestError] = useState<string | null>(null);
  const [trackEndedNotice, setTrackEndedNotice] = useState<string | null>(null);
  const [simulateSummaryFailure, setSimulateSummaryFailure] = useState(false);
  const [retryingNotes, setRetryingNotes] = useState(false);

  // Intelligence tabs state
  const [tasks, setTasks] = useState<MeetingTask[]>([]);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskAssignee, setNewTaskAssignee] = useState("");
  const [decisions, setDecisions] = useState<TrackedDecision[]>([]);
  const [newDecisionText, setNewDecisionText] = useState("");
  const [chatMessages, setChatMessages] = useState<MeetingChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [askingAi, setAskingAi] = useState(false);
  const [emails, setEmails] = useState<FollowUpEmail[]>([]);
  const [emailTone, setEmailTone] = useState<EmailTone>("professional");
  const [generatingEmail, setGeneratingEmail] = useState(false);
  const [editingEmailId, setEditingEmailId] = useState<string | null>(null);
  const [emailDraftSubject, setEmailDraftSubject] = useState("");
  const [emailDraftBody, setEmailDraftBody] = useState("");
  const [copiedEmailId, setCopiedEmailId] = useState<string | null>(null);
  const [briefs, setBriefs] = useState<MeetingBrief[]>([]);
  const [briefTopic, setBriefTopic] = useState("");
  const [generatingBrief, setGeneratingBrief] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [translatingFull, setTranslatingFull] = useState(false);
  const [restTranslationsBySegmentId, setRestTranslationsBySegmentId] = useState<
    Record<string, string>
  >({});
  const [tabNotice, setTabNotice] = useState<string | null>(null);
  const [copiedShareLink, setCopiedShareLink] = useState(false);

  const socket = useMeetingSocket(meetingId);
  const isStoppingRef = useRef(false);
  const captureRef = useRef<ReturnType<typeof useAudioCapture> | null>(null);

  const handleStopRecording = useCallback(async () => {
    if (isStoppingRef.current) return;
    isStoppingRef.current = true;
    try {
      await captureRef.current?.stop();
      if (demoMode) {
        socket.stopDemoSimulation(simulateSummaryFailure);
      } else {
        socket.finishStream();
      }
    } finally {
      isStoppingRef.current = false;
    }
  }, [demoMode, simulateSummaryFailure, socket]);

  const capture = useAudioCapture({
    timesliceMs: 250,
    retainChunksForPlayback: false,
    onChunk: (chunk) => {
      if (!demoMode) {
        socket.sendAudioChunk(chunk);
      }
    },
    onTrackEnded: (reason) => {
      setTrackEndedNotice(
        `${reason} Recording stopped automatically and final audio is flushing.`
      );
      void handleStopRecording();
    },
  });

  useEffect(() => {
    captureRef.current = capture;
  }, [capture]);

  useEffect(() => {
    if (capture.isCapturing) {
      document.title = `[REC ${formatTimestamp(capture.elapsedSeconds)}] ${title} — VOXORA`;
    } else {
      document.title = `${title} — VOXORA`;
    }
    return () => {
      document.title = "VOXORA — Meeting Companion";
    };
  }, [capture.isCapturing, capture.elapsedSeconds, title]);

  const loadIntelligenceData = useCallback(async () => {
    if (demoMode) return;
    const [tasksRes, decisionsRes, chatRes, emailsRes, briefsRes] =
      await Promise.allSettled([
        listTasks({ meetingId }),
        listDecisions({ meetingId }),
        getMeetingChat(meetingId),
        listFollowUpEmails(meetingId),
        listBriefs(),
      ]);

    if (tasksRes.status === "fulfilled") setTasks(tasksRes.value);
    if (decisionsRes.status === "fulfilled") setDecisions(decisionsRes.value);
    if (chatRes.status === "fulfilled") setChatMessages(chatRes.value);
    if (emailsRes.status === "fulfilled") setEmails(emailsRes.value);
    if (briefsRes.status === "fulfilled") setBriefs(briefsRes.value);
  }, [demoMode, meetingId]);

  const refreshFromBackend = useCallback(async () => {
    if (demoMode) {
      setLoadingInitial(false);
      return;
    }
    setRestError(null);
    try {
      const meta = await getMeeting(meetingId);
      setTitle(meta.title);
      setDraftTitle(meta.title);
      setBriefTopic(meta.title);
      if (meta.platform) setPlatform(meta.platform);
      if (meta.language) setLanguage(meta.language);
      if (meta.translationTargetLanguage) {
        setTranslationTargetLanguage(meta.translationTargetLanguage);
      }

      const [transcriptRes, notesRes] = await Promise.allSettled([
        getMeetingTranscript(meetingId),
        getMeetingNotes(meetingId),
      ]);

      socket.hydrateFromRest({
        status: meta.status,
        segments:
          transcriptRes.status === "fulfilled"
            ? transcriptRes.value.segments
            : undefined,
        speakers:
          transcriptRes.status === "fulfilled"
            ? transcriptRes.value.speakers
            : undefined,
        notes:
          notesRes.status === "fulfilled" ? notesRes.value.notes : undefined,
        shareUrl:
          notesRes.status === "fulfilled"
            ? notesRes.value.shareUrl
            : meta.shareUrl,
      });

      const activeShare =
        notesRes.status === "fulfilled" ? notesRes.value.shareUrl : meta.shareUrl;
      if (activeShare) {
        getMeetingQr(meetingId)
          .then((res) => setQrDataUrl(res.qrDataUrl))
          .catch(() => {});
      }

      if (meta.translationTargetLanguage) {
        getMeetingTranslations(meetingId, meta.translationTargetLanguage)
          .then((items) => {
            const map: Record<string, string> = {};
            for (const item of items) {
              map[item.segmentId] = item.translatedText;
            }
            setRestTranslationsBySegmentId(map);
          })
          .catch(() => {});
      }

      await loadIntelligenceData();
    } catch (err) {
      setRestError(
        err instanceof Error
          ? err.message
          : "Unable to load meeting state from backend."
      );
    } finally {
      setLoadingInitial(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode, meetingId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshFromBackend();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshFromBackend]);

  // Refresh secondary intelligence + QR once meeting transitions to completed
  useEffect(() => {
    if (socket.meetingStatus !== "completed" || demoMode) return;
    const timer = window.setTimeout(() => {
      void loadIntelligenceData();
      if (socket.shareUrl) {
        getMeetingQr(meetingId)
          .then((res) => setQrDataUrl(res.qrDataUrl))
          .catch(() => {});
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [socket.meetingStatus, socket.shareUrl, demoMode, meetingId, loadIntelligenceData]);

  const mergedTranslationsBySegmentId = useMemo(() => {
    const merged: Record<string, string> = { ...restTranslationsBySegmentId };
    for (const [segId, item] of Object.entries(socket.liveTranslations)) {
      merged[segId] = item.translatedText;
    }
    return merged;
  }, [restTranslationsBySegmentId, socket.liveTranslations]);

  const handleSaveTitle = async () => {
    const trimmed = draftTitle.trim();
    if (!trimmed) return;
    setEditingTitle(false);
    setTitle(trimmed);
    if (!demoMode) {
      try {
        await updateMeeting(meetingId, { title: trimmed });
      } catch (err) {
        setTabNotice(err instanceof Error ? err.message : "Failed to update title.");
      }
    }
  };

  const handleRetryNotes = async () => {
    if (demoMode) {
      socket.stopDemoSimulation(false);
      return;
    }
    setRetryingNotes(true);
    setRestError(null);
    try {
      const retried = await retryMeetingNotes(meetingId);
      socket.hydrateFromRest({
        status: retried.status,
        notes: retried.notes,
        shareUrl: retried.shareUrl,
      });
    } catch (err) {
      setRestError(
        err instanceof Error ? err.message : "Retry notes generation failed."
      );
      await refreshFromBackend();
    } finally {
      setRetryingNotes(false);
    }
  };

  const handleRevokeShare = async () => {
    if (demoMode) return;
    try {
      await revokeMeetingShare(meetingId);
      setQrDataUrl(null);
      socket.hydrateFromRest({
        status: socket.meetingStatus,
        notes: socket.notes ?? undefined,
        shareUrl: null,
      });
      setTabNotice("Share link revoked. External viewers can no longer open it.");
    } catch (err) {
      setTabNotice(err instanceof Error ? err.message : "Failed to revoke share link.");
    }
  };

  const handleStartRecording = async () => {
    if (!consentChecked) return;
    setTrackEndedNotice(null);
    socket.clearError();

    let started;
    try {
      started = await capture.start(sourceMode);
    } catch {
      return;
    }

    if (demoMode) {
      socket.startDemoSimulation();
      return;
    }

    socket.connectAndStart({
      meetingId,
      mimeType: started.mimeType,
      sourceMode,
      sampleRate: started.sampleRate,
      channels: started.channels,
      platform,
      language,
      translationTargetLanguage: translationTargetLanguage || undefined,
      onBufferOverflow: () => {
        void handleStopRecording();
      },
    });
  };

  const handleTogglePause = () => {
    if (capture.isPaused) {
      capture.resume();
      if (!demoMode) socket.resumeStream();
    } else {
      capture.pause();
      if (!demoMode) socket.pauseStream();
    }
  };

  const handleTranslateTranscript = async () => {
    if (!translationTargetLanguage) return;
    setTranslatingFull(true);
    setTabNotice(null);
    try {
      const items = await translateMeeting(meetingId, translationTargetLanguage);
      const map: Record<string, string> = {};
      for (const item of items) {
        map[item.segmentId] = item.translatedText;
      }
      setRestTranslationsBySegmentId(map);
      await updateMeeting(meetingId, {
        translationTargetLanguage,
      }).catch(() => {});
      setTabNotice(`Translated ${items.length} segments to ${translationTargetLanguage}.`);
    } catch (err) {
      setTabNotice(err instanceof Error ? err.message : "Translation failed.");
    } finally {
      setTranslatingFull(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || demoMode) return;
    try {
      const created = await createTask({
        meetingId,
        title: newTaskTitle.trim(),
        assignee: newTaskAssignee.trim() || null,
      });
      setTasks((prev) => [created, ...prev]);
      setNewTaskTitle("");
      setNewTaskAssignee("");
    } catch (err) {
      setTabNotice(err instanceof Error ? err.message : "Failed to create task.");
    }
  };

  const handleUpdateTaskStatus = async (taskId: string, status: TaskStatus) => {
    try {
      const updated = await updateTask(taskId, { status, isConfirmed: true });
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
    } catch (err) {
      setTabNotice(err instanceof Error ? err.message : "Failed to update task.");
    }
  };

  const handleCreateDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDecisionText.trim() || demoMode) return;
    try {
      const created = await createDecision({
        meetingId,
        text: newDecisionText.trim(),
        status: "confirmed",
      });
      setDecisions((prev) => [created, ...prev]);
      setNewDecisionText("");
    } catch (err) {
      setTabNotice(err instanceof Error ? err.message : "Failed to create decision.");
    }
  };

  const handleUpdateDecisionStatus = async (
    decisionId: string,
    status: TrackedDecisionStatus
  ) => {
    try {
      const updated = await updateDecision(decisionId, { status });
      setDecisions((prev) =>
        prev.map((d) => (d.id === decisionId ? updated : d))
      );
    } catch (err) {
      setTabNotice(
        err instanceof Error ? err.message : "Failed to update decision."
      );
    }
  };

  const handleAskQuestion = async (questionText?: string) => {
    const q = (questionText ?? chatInput).trim();
    if (!q || demoMode) return;
    setAskingAi(true);
    setChatInput("");
    setTabNotice(null);
    try {
      const { userMessage, assistantMessage } = await askMeetingQuestion(
        meetingId,
        q
      );
      setChatMessages((prev) => [...prev, userMessage, assistantMessage]);
    } catch (err) {
      setTabNotice(err instanceof Error ? err.message : "Ask AI failed.");
    } finally {
      setAskingAi(false);
    }
  };

  const handleGenerateEmail = async () => {
    if (demoMode) return;
    setGeneratingEmail(true);
    setTabNotice(null);
    try {
      const email = await generateFollowUpEmail(meetingId, emailTone);
      setEmails((prev) => [email, ...prev]);
    } catch (err) {
      setTabNotice(
        err instanceof Error ? err.message : "Failed to generate follow-up email."
      );
    } finally {
      setGeneratingEmail(false);
    }
  };

  const handleSaveEmailEdit = async (emailId: string) => {
    try {
      const updated = await updateFollowUpEmail(emailId, {
        subject: emailDraftSubject,
        body: emailDraftBody,
      });
      setEmails((prev) => prev.map((em) => (em.id === emailId ? updated : em)));
      setEditingEmailId(null);
    } catch (err) {
      setTabNotice(err instanceof Error ? err.message : "Failed to update email.");
    }
  };

  const handleGenerateBrief = async () => {
    if (!briefTopic.trim() || demoMode) return;
    setGeneratingBrief(true);
    setTabNotice(null);
    try {
      const created = await generateBrief({
        topic: briefTopic.trim(),
        meetingId,
      });
      setBriefs((prev) => [created, ...prev]);
    } catch (err) {
      setTabNotice(
        err instanceof Error ? err.message : "Failed to generate brief."
      );
    } finally {
      setGeneratingBrief(false);
    }
  };

  const activeStepIndex = getPipelineIndex(
    socket.meetingStatus,
    socket.recordingStatus
  );

  const statusBadge = (() => {
    switch (socket.meetingStatus) {
      case "recording":
        return "bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200";
      case "finalizing":
      case "transcript_ready":
      case "generating_notes":
        return "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200";
      case "completed":
        return "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200";
      case "summary_failed":
      case "error":
        return "bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200";
      default:
        return "bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300";
    }
  })();

  const fullShareUrl = (() => {
    if (!socket.shareUrl) return null;
    const path = socket.shareUrl.startsWith("http")
      ? socket.shareUrl
      : socket.shareUrl.startsWith("/")
      ? socket.shareUrl
      : `/share/${socket.shareUrl}`;
    if (typeof window !== "undefined" && !path.startsWith("http")) {
      return `${window.location.origin}${path}`;
    }
    return path;
  })();

  const renderCapturePanel = () => (
    <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
          Audio Capture &amp; Live Streaming
        </h2>

        <div className="flex items-center gap-3">
          {capture.isCapturing && (
            <span className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-3 py-1 text-xs font-bold text-white shadow-xs">
              <span className="h-2 w-2 rounded-full bg-white animate-ping" />
              {capture.isPaused ? "PAUSED" : "RECORDING LIVE"}
            </span>
          )}
          <span className="font-mono text-lg font-semibold text-slate-900 dark:text-zinc-100">
            {formatTimestamp(capture.elapsedSeconds)}
          </span>
        </div>
      </div>

      {/* Source Mode Picker */}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {SOURCE_MODES.map((item) => {
          const active = sourceMode === item.id;
          const Icon =
            item.id === "tab"
              ? MonitorAudioIcon
              : item.id === "microphone"
              ? MicIcon
              : LayersIcon;
          return (
            <button
              key={item.id}
              type="button"
              disabled={capture.isCapturing}
              onClick={() => setSourceMode(item.id)}
              className={`rounded-xl border p-3.5 text-left transition ${
                active
                  ? "border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/20 dark:border-indigo-500 dark:bg-indigo-950/40"
                  : "border-slate-200 bg-white hover:border-slate-300 dark:border-zinc-800 dark:bg-zinc-950"
              } disabled:cursor-not-allowed disabled:opacity-60`}
            >
              <Icon
                className={`mb-1.5 h-4 w-4 ${
                  active ? "text-indigo-600 dark:text-indigo-400" : "text-slate-400"
                }`}
              />
              <p className="text-sm font-semibold">{item.label}</p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
                {item.desc}
              </p>
            </button>
          );
        })}
      </div>

      {/* Speech Language & Live Translation Selector */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-zinc-400">
          <span>Meeting Language</span>
          <select
            value={language}
            disabled={capture.isCapturing}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-zinc-400">
          <span>Live Translation Target</span>
          <select
            value={translationTargetLanguage}
            disabled={capture.isCapturing}
            onChange={(e) => setTranslationTargetLanguage(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
          >
            {TRANSLATION_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {sourceMode === "combined" && (
        <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
          <HeadphonesIcon className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
          <span>
            <strong>Headphones recommended:</strong> Wearing headphones reduces
            echo and duplicate speech when mixing shared tab audio with your
            microphone.
          </span>
        </div>
      )}

      {/* Consent Notice */}
      <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
        <input
          type="checkbox"
          checked={consentChecked}
          disabled={capture.isCapturing}
          onChange={(e) => setConsentChecked(e.target.checked)}
          className="mt-0.5 rounded border-slate-300 text-indigo-600"
        />
        <span className="flex items-start gap-1.5 leading-relaxed">
          <ShieldCheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <span>
            I confirm that all meeting participants have been informed and
            consent to audio capture and live transcription.
          </span>
        </span>
      </label>

      {demoMode && (
        <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
          <input
            type="checkbox"
            checked={simulateSummaryFailure}
            disabled={capture.isCapturing}
            onChange={(e) => setSimulateSummaryFailure(e.target.checked)}
            className="rounded border-slate-300"
          />
          <span>
            Test failure recovery: simulate summary failure on stop (transcript
            remains preserved)
          </span>
        </label>
      )}

      {/* Live AI Action Suggestions Alert */}
      {socket.liveActions.length > 0 && (
        <div className="mt-3 rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-xs text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200">
          <p className="font-semibold">
            Live Detected Commitments ({socket.liveActions.length})
          </p>
          <ul className="mt-1 space-y-1">
            {socket.liveActions.slice(-3).map((item, idx) => (
              <li key={idx}>
                • {item.title}
                {item.assignee ? ` (${item.assignee})` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Alerts, Warnings & Errors */}
      {(capture.error ||
        socket.error ||
        trackEndedNotice ||
        socket.queuedChunkCount > 0) && (
        <div className="mt-4 space-y-2.5">
          {socket.queuedChunkCount > 0 && capture.isCapturing && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
              Buffering {socket.queuedChunkCount} audio chunk
              {socket.queuedChunkCount === 1 ? "" : "s"} while waiting for
              speech engine readiness (`recording.status: recording`)...
            </div>
          )}
          {trackEndedNotice && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{trackEndedNotice}</span>
            </div>
          )}
          {capture.error && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <div className="flex items-start gap-2">
                <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>
                  <strong>
                    Audio capture error ({capture.errorCode || "ERROR"}):
                  </strong>{" "}
                  {capture.error}
                </span>
              </div>
              <button
                type="button"
                onClick={capture.clearError}
                className="shrink-0 font-semibold underline"
              >
                Dismiss
              </button>
            </div>
          )}
          {socket.error && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <div className="flex items-start gap-2">
                <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>
                  <strong>WebSocket error:</strong> {socket.error}
                </span>
              </div>
              <button
                type="button"
                onClick={socket.clearError}
                className="shrink-0 font-semibold underline"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Action Buttons & Telemetry */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4 dark:border-zinc-800/80">
        <div className="flex flex-wrap items-center gap-3">
          {!capture.isCapturing ? (
            <button
              type="button"
              disabled={!consentChecked}
              onClick={handleStartRecording}
              className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Start Recording
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleTogglePause}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
              >
                {capture.isPaused ? "Resume" : "Pause"}
              </button>
              <button
                type="button"
                onClick={() => void handleStopRecording()}
                className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-500"
              >
                Stop &amp; Generate Notes
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-500 dark:text-zinc-400">
          <span
            className={`inline-flex items-center gap-1.5 ${
              socket.connectionState === "error"
                ? "text-rose-600 font-semibold"
                : socket.connectionState === "open"
                ? "text-emerald-600"
                : ""
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                socket.connectionState === "open"
                  ? "bg-emerald-500"
                  : socket.connectionState === "error"
                  ? "bg-rose-500"
                  : "bg-slate-400"
              }`}
            />
            WS: {socket.connectionState}
          </span>
          <span>Speech: {socket.recordingStatus ?? "idle"}</span>
          <span>
            Frames: {socket.sentChunkCount}
            {socket.queuedChunkCount > 0
              ? ` (queued: ${socket.queuedChunkCount})`
              : ""}
          </span>
          {capture.actualMimeType && <span>MIME: {capture.actualMimeType}</span>}
        </div>
      </div>
    </section>
  );

  const renderNotesPanel = () => (
    <div className="space-y-6">
      {socket.meetingStatus === "finalizing" ||
      socket.meetingStatus === "transcript_ready" ||
      socket.meetingStatus === "generating_notes" ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-5 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <p className="font-semibold">
            {socket.meetingStatus === "finalizing"
              ? "Flushing final audio & transcript..."
              : socket.meetingStatus === "transcript_ready"
              ? "Transcript finalized. Starting notes..."
              : "Generating structured summary, decisions, and action items..."}
          </p>
          <p className="mt-1 text-xs opacity-85">
            Keeping WebSocket connection open until completion or summary failure
            event arrives.
          </p>
        </div>
      ) : null}

      {socket.meetingStatus === "summary_failed" && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangleIcon className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="font-semibold">Summary Generation Failed</p>
              <p className="mt-1 text-xs leading-relaxed">
                {socket.summaryError ||
                  "Gemini failed to generate notes, but your finalized transcript is safely preserved."}
              </p>
              <button
                type="button"
                disabled={retryingNotes}
                onClick={() => void handleRetryNotes()}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-60"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                <span>
                  {demoMode
                    ? "Retry Demo Summary"
                    : retryingNotes
                    ? "Retrying Notes..."
                    : "Retry Notes Generation"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {socket.notes ? (
        <NotesView
          notes={socket.notes}
          shareUrl={socket.shareUrl}
          meetingTitle={title}
          meetingId={demoMode ? undefined : meetingId}
          qrDataUrl={qrDataUrl}
          onRevokeShare={demoMode ? undefined : () => void handleRevokeShare()}
        />
      ) : (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 text-sm text-slate-500 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-400">
          <div className="flex items-center gap-2">
            <CheckCircleIcon className="h-4 w-4 text-slate-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-zinc-300">
              Meeting Notes
            </h2>
          </div>
          <p className="mt-2.5 leading-relaxed">
            Summary, decisions, action items, and the read-only share URL will
            appear here once recording stops and notes finish generating.
          </p>
        </div>
      )}
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <BrowserSupportBanner />

      {/* Header */}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            {editingTitle ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-lg font-bold text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveTitle()}
                  className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white"
                >
                  Save
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingTitle(true)}
                title="Click to rename meeting"
                className="text-left text-2xl font-bold tracking-tight text-slate-900 hover:text-indigo-700 dark:text-zinc-50 dark:hover:text-indigo-300"
              >
                {title}
              </button>
            )}
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${statusBadge}`}
            >
              {socket.meetingStatus.replace("_", " ")}
            </span>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
              {platform.replace("_", " ")}
            </span>
            {demoMode && (
              <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200">
                Demo Simulation
              </span>
            )}
          </div>
          <p className="mt-1 font-mono text-xs text-slate-500 dark:text-zinc-400">
            Meeting ID: {meetingId}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {!capture.isCapturing && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={demoMode}
                onChange={(e) => setDemoMode(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Demo Simulation Mode</span>
            </label>
          )}
          <Link
            href="/"
            className="text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400"
          >
            ← Dashboard
          </Link>
        </div>
      </div>

      {/* Pipeline Progress Stepper */}
      <div className="mb-4 rounded-2xl border border-slate-200/90 bg-white px-4 py-3 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
        <ol className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {PIPELINE_STEPS.map((step, idx) => {
            const done = idx < activeStepIndex || socket.meetingStatus === "completed";
            const current = idx === activeStepIndex && socket.meetingStatus !== "completed";
            return (
              <li
                key={step.key}
                className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                  done
                    ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : current
                    ? "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-300 dark:bg-indigo-950/50 dark:text-indigo-200 dark:ring-indigo-800"
                    : "text-slate-400 dark:text-zinc-500"
                }`}
              >
                <span
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    done
                      ? "bg-emerald-600 text-white"
                      : current
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-200 text-slate-500 dark:bg-zinc-800"
                  }`}
                >
                  {done ? "✓" : idx + 1}
                </span>
                <span className="truncate">{step.label}</span>
              </li>
            );
          })}
        </ol>
      </div>

      {/* 9-Tab Workspace Switcher */}
      <nav
        aria-label="Meeting Workspace Tabs"
        className="mb-6 flex flex-wrap gap-1.5 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/50"
      >
        {WORKSPACE_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setTabNotice(null);
                setActiveTab(tab.id);
              }}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              }`}
            >
              {tab.label}
              {tab.id === "decisions" && decisions.length > 0
                ? ` (${decisions.length})`
                : tab.id === "tasks" && tasks.length > 0
                ? ` (${tasks.length})`
                : ""}
            </button>
          );
        })}
      </nav>

      {tabNotice && (
        <div className="mb-5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200">
          {tabNotice}
        </div>
      )}

      {restError && !demoMode && (
        <div
          role="alert"
          className="mb-6 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangleIcon className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="font-semibold">Backend unavailable</p>
              <p className="text-xs opacity-90">{restError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDemoMode(true)}
            className="shrink-0 rounded-xl bg-amber-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-800 dark:bg-amber-500 dark:text-zinc-950"
          >
            Switch to Demo Simulation
          </button>
        </div>
      )}

      {loadingInitial ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-950">
          Loading meeting details...
        </div>
      ) : activeTab === "overview" ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            {renderCapturePanel()}
            <AudioMeter
              level={capture.level}
              isActive={capture.isCapturing}
              signalDetected={capture.telemetry.signalDetected}
            />
            <TranscriptView
              segments={socket.finalSegments}
              interimSegment={socket.interimSegment}
              speakers={socket.speakers}
              isRecording={capture.isCapturing}
              allowSpeakerRename={true}
              translationsBySegmentId={mergedTranslationsBySegmentId}
            />
          </div>
          {renderNotesPanel()}
        </div>
      ) : activeTab === "transcript" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={translationTargetLanguage}
                onChange={(e) => setTranslationTargetLanguage(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-950"
              >
                {TRANSLATION_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.code ? `Translate to ${l.label}` : l.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!translationTargetLanguage || translatingFull || demoMode}
                onClick={() => void handleTranslateTranscript()}
                className="rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {translatingFull ? "Translating..." : "Translate Transcript"}
              </button>
            </div>
            {!demoMode && (
              <div className="flex items-center gap-2">
                <a
                  href={getExportUrl(`/api/meetings/${encodeURIComponent(meetingId)}/export/transcript.txt`)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  Export .txt
                </a>
                <a
                  href={getExportUrl(`/api/meetings/${encodeURIComponent(meetingId)}/export/transcript.pdf`)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  Export PDF
                </a>
              </div>
            )}
          </div>
          <TranscriptView
            segments={socket.finalSegments}
            interimSegment={socket.interimSegment}
            speakers={socket.speakers}
            isRecording={capture.isCapturing}
            allowSpeakerRename={true}
            translationsBySegmentId={mergedTranslationsBySegmentId}
          />
        </div>
      ) : activeTab === "summary" ? (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              disabled={retryingNotes}
              onClick={() => void handleRetryNotes()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              Regenerate AI Notes
            </button>
          </div>
          {renderNotesPanel()}
        </div>
      ) : activeTab === "decisions" ? (
        <div className="space-y-5">
          <form
            onSubmit={(e) => void handleCreateDecision(e)}
            className="flex flex-col gap-2 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs sm:flex-row dark:border-zinc-800 dark:bg-zinc-900/40"
          >
            <input
              type="text"
              value={newDecisionText}
              onChange={(e) => setNewDecisionText(e.target.value)}
              placeholder="Record a manual decision from this meeting..."
              className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
            />
            <button
              type="submit"
              disabled={!newDecisionText.trim() || demoMode}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              Add Decision
            </button>
          </form>

          {decisions.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-900/40">
              No tracked decisions recorded for this meeting yet.
            </div>
          ) : (
            <div className="space-y-3">
              {decisions.map((decision) => (
                <div
                  key={decision.id}
                  className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                        {decision.text}
                      </p>
                      {decision.context && (
                        <p className="text-xs text-slate-500 dark:text-zinc-400">
                          {decision.context}
                        </p>
                      )}
                    </div>
                    <select
                      value={decision.status}
                      onChange={(e) =>
                        void handleUpdateDecisionStatus(
                          decision.id,
                          e.target.value as TrackedDecisionStatus
                        )
                      }
                      className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-950"
                    >
                      <option value="confirmed">Confirmed</option>
                      <option value="proposed">Proposed</option>
                      <option value="conditional">Conditional</option>
                      <option value="pending">Pending</option>
                      <option value="rejected">Rejected</option>
                    </select>
                  </div>
                  {decision.history.length > 0 && (
                    <div className="mt-2 border-t border-slate-100 pt-2 text-[11px] text-slate-400 dark:border-zinc-800">
                      History: {decision.history.map((h) => h.status).join(" → ")}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : activeTab === "tasks" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
              Meeting Action Items
            </h2>
            {!demoMode && (
              <div className="flex items-center gap-2">
                <a
                  href={getExportUrl(`/api/meetings/${encodeURIComponent(meetingId)}/export/tasks.csv`)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  Export CSV
                </a>
                <a
                  href={getExportUrl(`/api/meetings/${encodeURIComponent(meetingId)}/export/tasks.ics`)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  Export Calendar .ics
                </a>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => void handleCreateTask(e)}
            className="grid gap-2 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs sm:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-900/40"
          >
            <input
              type="text"
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="New action item..."
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-2 dark:border-zinc-800 dark:bg-zinc-950"
            />
            <input
              type="text"
              value={newTaskAssignee}
              onChange={(e) => setNewTaskAssignee(e.target.value)}
              placeholder="Assignee (optional)"
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
            />
            <button
              type="submit"
              disabled={!newTaskTitle.trim() || demoMode}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              Add Task
            </button>
          </form>

          {tasks.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-900/40">
              No action items extracted for this meeting yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40"
                >
                  <div>
                    <p
                      className={`text-sm font-semibold ${
                        task.status === "completed"
                          ? "line-through text-slate-400"
                          : "text-slate-900 dark:text-zinc-100"
                      }`}
                    >
                      {task.title}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                      Assignee: {task.assignee || "Unassigned"} · Deadline:{" "}
                      {task.deadline || task.dueDate || "No deadline"}
                    </p>
                  </div>
                  <select
                    value={task.status}
                    onChange={(e) =>
                      void handleUpdateTaskStatus(task.id, e.target.value as TaskStatus)
                    }
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-950"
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
      ) : activeTab === "ask" ? (
        <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
          <div className="flex flex-wrap gap-2">
            {[
              "What decisions were made?",
              "Who owns which action items?",
              "What open risks or blockers were discussed?",
            ].map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={askingAi || demoMode}
                onClick={() => void handleAskQuestion(prompt)}
                className="rounded-full border border-indigo-200 bg-indigo-50/60 px-3 py-1 text-xs font-medium text-indigo-800 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200"
              >
                {prompt}
              </button>
            ))}
          </div>

          <div className="max-h-96 space-y-3 overflow-y-auto rounded-xl border border-slate-100 bg-slate-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
            {chatMessages.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-zinc-400">
                Ask any question grounded strictly in this meeting&apos;s
                transcript with speaker &amp; timestamp citations.
              </p>
            ) : (
              chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl p-3 text-sm ${
                    msg.role === "user"
                      ? "ml-8 bg-indigo-600 text-white"
                      : "mr-8 border border-slate-200 bg-white text-slate-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                  {msg.citations && msg.citations.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2 dark:border-zinc-800">
                      {msg.citations.map((c, idx) => (
                        <span
                          key={idx}
                          className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
                        >
                          {c.speakerLabel} @ {formatTimestamp(c.startTime)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAskQuestion();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask AI about this meeting..."
              className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
            />
            <button
              type="submit"
              disabled={!chatInput.trim() || askingAi || demoMode}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {askingAi ? "Thinking..." : "Ask AI"}
            </button>
          </form>
        </div>
      ) : activeTab === "email" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                Tone:
              </span>
              <select
                value={emailTone}
                onChange={(e) => setEmailTone(e.target.value as EmailTone)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-950"
              >
                <option value="professional">Professional</option>
                <option value="concise">Concise</option>
                <option value="friendly">Friendly</option>
                <option value="executive">Executive</option>
              </select>
            </div>
            <button
              type="button"
              disabled={generatingEmail || demoMode}
              onClick={() => void handleGenerateEmail()}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {generatingEmail ? "Generating..." : "Generate Follow-up Email"}
            </button>
          </div>

          {emails.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-900/40">
              No follow-up email drafts generated yet.
            </div>
          ) : (
            <div className="space-y-4">
              {emails.map((email) => (
                <div
                  key={email.id}
                  className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40"
                >
                  {editingEmailId === email.id ? (
                    <div className="space-y-3">
                      <input
                        type="text"
                        value={emailDraftSubject}
                        onChange={(e) => setEmailDraftSubject(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold dark:border-zinc-800 dark:bg-zinc-950"
                      />
                      <textarea
                        rows={8}
                        value={emailDraftBody}
                        onChange={(e) => setEmailDraftBody(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm dark:border-zinc-800 dark:bg-zinc-950"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleSaveEmailEdit(email.id)}
                          className="rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white"
                        >
                          Save Changes
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingEmailId(null)}
                          className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-semibold"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                            {email.tone}
                          </span>
                          <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-zinc-100">
                            {email.subject}
                          </h3>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(
                                `Subject: ${email.subject}\n\n${email.body}`
                              );
                              setCopiedEmailId(email.id);
                              window.setTimeout(() => setCopiedEmailId(null), 2000);
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold dark:border-zinc-800"
                          >
                            <CopyIcon className="h-3.5 w-3.5" />
                            {copiedEmailId === email.id ? "Copied" : "Copy"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEmailId(email.id);
                              setEmailDraftSubject(email.subject);
                              setEmailDraftBody(email.body);
                            }}
                            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold dark:border-zinc-800"
                          >
                            Edit
                          </button>
                          {!demoMode && (
                            <a
                              href={getExportUrl(
                                `/api/emails/${encodeURIComponent(email.id)}/export.txt?meetingId=${encodeURIComponent(meetingId)}`
                              )}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold dark:border-zinc-800"
                            >
                              <DownloadIcon className="h-3.5 w-3.5" />
                              .txt
                            </a>
                          )}
                        </div>
                      </div>
                      <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-700 dark:text-zinc-300">
                        {email.body}
                      </pre>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : activeTab === "brief" ? (
        <div className="space-y-5">
          <div className="flex flex-col gap-2 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs sm:flex-row dark:border-zinc-800 dark:bg-zinc-900/40">
            <input
              type="text"
              value={briefTopic}
              onChange={(e) => setBriefTopic(e.target.value)}
              placeholder="Topic for pre-meeting preparation brief..."
              className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
            />
            <button
              type="button"
              disabled={!briefTopic.trim() || generatingBrief || demoMode}
              onClick={() => void handleGenerateBrief()}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {generatingBrief ? "Building Brief..." : "Generate Meeting Brief"}
            </button>
          </div>

          {briefs.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-zinc-800 dark:bg-zinc-900/40">
              Generate a pre-meeting brief to assemble past decisions, open
              tasks, and suggested discussion topics.
            </div>
          ) : (
            <div className="space-y-4">
              {briefs.map((brief) => (
                <div
                  key={brief.id}
                  className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                      {brief.topic}
                    </h3>
                    {!demoMode && (
                      <a
                        href={getExportUrl(`/api/briefs/${encodeURIComponent(brief.id)}/export.pdf`)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold dark:border-zinc-800"
                      >
                        <DownloadIcon className="h-3.5 w-3.5" />
                        Export Brief PDF
                      </a>
                    )}
                  </div>
                  <p className="mt-2 text-sm text-slate-700 dark:text-zinc-300">
                    {brief.summary}
                  </p>
                  {brief.suggestedTopics.length > 0 && (
                    <div className="mt-3">
                      <p className="text-xs font-semibold uppercase text-slate-500">
                        Suggested Agenda Topics
                      </p>
                      <ul className="mt-1 list-disc pl-5 text-xs text-slate-700 dark:text-zinc-300">
                        {brief.suggestedTopics.map((topic, i) => (
                          <li key={i}>{topic}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Share & Export Tab */
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-zinc-100">
              <ShareIcon className="h-4 w-4 text-indigo-600" />
              Shareable Read-Only Notes URL
            </h2>
            {fullShareUrl ? (
              <div className="mt-4 space-y-4">
                <p className="truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-950">
                  {fullShareUrl}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(fullShareUrl);
                      setCopiedShareLink(true);
                      window.setTimeout(() => setCopiedShareLink(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:border-indigo-700 dark:text-indigo-300"
                  >
                    <CopyIcon className="h-3.5 w-3.5" />
                    {copiedShareLink ? "Link Copied!" : "Copy Link"}
                  </button>
                  <Link
                    href={fullShareUrl}
                    target="_blank"
                    className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Open Share Page
                  </Link>
                  {!demoMode && (
                    <button
                      type="button"
                      onClick={() => void handleRevokeShare()}
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                    >
                      Revoke Share Link
                    </button>
                  )}
                </div>
                {qrDataUrl && (
                  <div className="flex items-center gap-4 pt-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qrDataUrl}
                      alt="Meeting share QR code"
                      className="h-28 w-28 rounded-xl border border-slate-200 bg-white p-1.5"
                    />
                    {!demoMode && (
                      <a
                        href={getExportUrl(`/api/meetings/${encodeURIComponent(meetingId)}/qr?format=png`)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold dark:border-zinc-800"
                      >
                        <DownloadIcon className="h-3.5 w-3.5" />
                        Download QR PNG
                      </a>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="mt-3 text-sm text-slate-500 dark:text-zinc-400">
                Share links are generated automatically once structured AI notes
                complete (or may have been revoked).
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Export Meeting Artifacts
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
              Download sanitized documents directly from VOXORA.
            </p>
            {demoMode ? (
              <p className="mt-4 text-xs text-slate-500">
                Server exports are available for live persisted meetings.
              </p>
            ) : (
              <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                {[
                  { label: "AI Summary PDF", path: `/api/meetings/${encodeURIComponent(meetingId)}/export/summary.pdf` },
                  { label: "Transcript PDF", path: `/api/meetings/${encodeURIComponent(meetingId)}/export/transcript.pdf` },
                  { label: "Transcript TXT", path: `/api/meetings/${encodeURIComponent(meetingId)}/export/transcript.txt` },
                  { label: "Tasks CSV", path: `/api/meetings/${encodeURIComponent(meetingId)}/export/tasks.csv` },
                  { label: "Tasks Calendar .ics", path: `/api/meetings/${encodeURIComponent(meetingId)}/export/tasks.ics` },
                ].map((item) => (
                  <a
                    key={item.path}
                    href={getExportUrl(item.path)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-900"
                  >
                    <span>{item.label}</span>
                    <DownloadIcon className="h-3.5 w-3.5 text-indigo-600" />
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

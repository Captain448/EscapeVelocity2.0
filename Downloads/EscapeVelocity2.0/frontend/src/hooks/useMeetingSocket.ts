"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AudioPauseMessage,
  AudioResumeMessage,
  AudioStartMessage,
  AudioStopMessage,
  MeetingCompletedPayload,
  MeetingErrorPayload,
  MeetingNotes,
  MeetingPlatform,
  MeetingStatus,
  MeetingSummaryFailedPayload,
  MeetingTask,
  MeetingTranscriptReadyPayload,
  MeetingTranslation,
  RecordingLifecycleStatus,
  RecordingSourceMode,
  RecordingStatusPayload,
  ServerEvent,
  Speaker,
  TranscriptEventPayload,
  TranscriptSegment,
} from "@/contracts";
import { getWsUrl } from "@/lib/api/meetings";

export type SocketConnectionState =
  | "idle"
  | "connecting"
  | "open"
  | "closed"
  | "error";

const MAX_PENDING_CHUNKS = 40;
const MAX_PENDING_BYTES = 4 * 1024 * 1024;

export interface ConnectSocketParams {
  meetingId: string;
  mimeType: string;
  sourceMode: RecordingSourceMode;
  sampleRate?: number;
  channels?: number;
  language?: string;
  translationTargetLanguage?: string | null;
  platform?: MeetingPlatform;
  onBufferOverflow?: (message: string) => void;
}

export const DEMO_MOCK_NOTES: MeetingNotes = {
  summary:
    "The team reviewed browser tab audio capture across Chrome and Edge, confirmed binary WebSocket streaming with Deepgram diarization, and finalized the six-hour MVP checklist.",
  decisions: [
    {
      text: "Stream MediaRecorder audio chunks directly as binary WebSocket frames without Base64 encoding.",
      timestamp: 14,
      status: "confirmed",
    },
    {
      text: "Use AudioContext mixing for combined tab + microphone mode and recommend headphones to minimize echo.",
      timestamp: 28,
      status: "confirmed",
    },
    {
      text: "Defer custom speaker renaming until after end-to-end persistence and share links are verified.",
      timestamp: 41,
      status: "proposed",
    },
  ],
  actionItems: [
    {
      task: "Verify tab audio capture with a live Google Meet session in desktop Chrome and Edge.",
      assignee: "Developer 1",
      deadline: "Today",
      timestamp: 19,
    },
    {
      task: "Confirm WebM/Opus chunk compatibility with Deepgram streaming parameters.",
      assignee: "Developer 2",
      deadline: null,
      timestamp: 33,
    },
  ],
};

export function useMeetingSocket(meetingId: string) {
  const [connectionState, setConnectionState] =
    useState<SocketConnectionState>("idle");
  const [recordingStatus, setRecordingStatus] =
    useState<RecordingLifecycleStatus | null>(null);
  const [meetingStatus, setMeetingStatus] = useState<MeetingStatus>("created");
  const [finalSegments, setFinalSegments] = useState<TranscriptSegment[]>([]);
  const [interimSegment, setInterimSegment] =
    useState<TranscriptSegment | null>(null);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [notes, setNotes] = useState<MeetingNotes | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [sentChunkCount, setSentChunkCount] = useState(0);
  const [queuedChunkCount, setQueuedChunkCount] = useState(0);
  const [liveActions, setLiveActions] = useState<MeetingTask[]>([]);
  const [liveTranslations, setLiveTranslations] = useState<Record<string, MeetingTranslation>>({});

  const wsRef = useRef<WebSocket | null>(null);
  const serverReadyRef = useRef(false);
  const pendingQueueRef = useRef<Blob[]>([]);
  const pendingBytesRef = useRef(0);
  const pendingStopRef = useRef(false);
  const overflowCallbackRef = useRef<((message: string) => void) | undefined>(
    undefined
  );
  const demoTimersRef = useRef<number[]>([]);

  const clearDemoTimers = useCallback(() => {
    for (const id of demoTimersRef.current) {
      window.clearTimeout(id);
    }
    demoTimersRef.current = [];
  }, []);

  const closeSocket = useCallback(() => {
    clearDemoTimers();
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close(1000, "Client closed connection");
      }
    }
    serverReadyRef.current = false;
    pendingQueueRef.current = [];
    pendingBytesRef.current = 0;
    pendingStopRef.current = false;
    setQueuedChunkCount(0);
  }, [clearDemoTimers]);

  const sendStopMessage = useCallback(
    (ws: WebSocket) => {
      const stopMsg: AudioStopMessage = {
        type: "audio.stop",
        meetingId,
      };
      ws.send(JSON.stringify(stopMsg));
      setRecordingStatus("finalizing");
      setMeetingStatus("finalizing");
    },
    [meetingId]
  );

  const flushPendingChunks = useCallback((ws: WebSocket) => {
    if (ws.readyState !== WebSocket.OPEN || !serverReadyRef.current) {
      return;
    }

    while (pendingQueueRef.current.length > 0) {
      const nextChunk = pendingQueueRef.current.shift();
      if (!nextChunk) continue;
      pendingBytesRef.current = Math.max(
        0,
        pendingBytesRef.current - nextChunk.size
      );
      if (nextChunk.size > 0) {
        ws.send(nextChunk);
        setSentChunkCount((c) => c + 1);
      }
    }
    setQueuedChunkCount(0);
  }, []);

  const handleServerEvent = useCallback(
    (event: ServerEvent) => {
      switch (event.type) {
        case "recording.status": {
          const payload = event.payload as RecordingStatusPayload | undefined;
          if (!payload) return;
          setRecordingStatus(payload.status);

          if (payload.status === "recording") {
            serverReadyRef.current = true;
            setMeetingStatus("recording");
            const ws = wsRef.current;
            if (ws) {
              flushPendingChunks(ws);
              if (pendingStopRef.current && ws.readyState === WebSocket.OPEN) {
                pendingStopRef.current = false;
                sendStopMessage(ws);
              }
            }
          } else if (payload.status === "finalizing") {
            setMeetingStatus("finalizing");
          } else if (payload.status === "completed") {
            setMeetingStatus("completed");
          } else if (payload.status === "error") {
            setMeetingStatus("error");
          }
          break;
        }

        case "transcript.interim": {
          const payload = event.payload as TranscriptEventPayload | undefined;
          if (payload?.segment) {
            setInterimSegment(payload.segment);
          }
          break;
        }

        case "transcript.final": {
          const payload = event.payload as TranscriptEventPayload | undefined;
          const segment = payload?.segment;
          if (!segment) return;

          setInterimSegment(null);
          setFinalSegments((prev) => {
            if (prev.some((item) => item.id === segment.id)) {
              return prev;
            }
            return [...prev, segment];
          });

          if (segment.speakerId !== null) {
            const sid = segment.speakerId;
            setSpeakers((prev) => {
              if (prev.some((s) => s.speakerId === sid)) return prev;
              const zeroBased =
                sid === 0 || prev.some((s) => s.speakerId === 0);
              return [
                ...prev,
                {
                  speakerId: sid,
                  displayName: `Speaker ${zeroBased ? sid + 1 : sid}`,
                },
              ];
            });
          }
          break;
        }

        case "meeting.action_detected": {
          const payload = event.payload as { action?: MeetingTask } | undefined;
          const action = payload?.action;
          if (!action) return;
          setLiveActions((prev) =>
            prev.some((item) => item.id === action.id) ? prev : [...prev, action]
          );
          break;
        }

        case "transcript.translated": {
          const payload = event.payload as { translation?: MeetingTranslation } | undefined;
          const translation = payload?.translation;
          if (!translation) return;
          setLiveTranslations((prev) => ({
            ...prev,
            [translation.segmentId]: translation,
          }));
          break;
        }

        case "meeting.transcript_ready": {
          const _payload = event.payload as
            | MeetingTranscriptReadyPayload
            | undefined;
          void _payload;
          setInterimSegment(null);
          setMeetingStatus("transcript_ready");
          break;
        }

        case "meeting.notes_generating": {
          setMeetingStatus("generating_notes");
          break;
        }

        case "meeting.completed": {
          const payload = event.payload as MeetingCompletedPayload | undefined;
          if (payload) {
            setNotes(payload.notes);
            setShareUrl(payload.shareUrl);
          }
          setRecordingStatus("completed");
          setMeetingStatus("completed");
          setSummaryError(null);
          closeSocket();
          setConnectionState("closed");
          break;
        }

        case "meeting.summary_failed": {
          const payload = event.payload as
            | MeetingSummaryFailedPayload
            | undefined;
          setMeetingStatus("summary_failed");
          setRecordingStatus("error");
          setSummaryError(
            payload?.message ||
              event.message ||
              "Summary generation failed. Your transcript is preserved."
          );
          closeSocket();
          setConnectionState("closed");
          break;
        }

        case "meeting.error": {
          const payload = event.payload as MeetingErrorPayload | undefined;
          const msg =
            payload?.message ||
            event.message ||
            "An error occurred during transcription.";
          setError(msg);
          if (payload && !payload.recoverable) {
            setRecordingStatus("error");
            setMeetingStatus("error");
            closeSocket();
            setConnectionState("error");
          }
          break;
        }
      }
    },
    [closeSocket, flushPendingChunks, sendStopMessage]
  );

  const connectAndStart = useCallback(
    (params: ConnectSocketParams) => {
      closeSocket();
      setError(null);
      setSummaryError(null);
      setSentChunkCount(0);
      setQueuedChunkCount(0);
      setConnectionState("connecting");
      setRecordingStatus("connecting");
      overflowCallbackRef.current = params.onBufferOverflow;

      const wsUrl = getWsUrl();
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        const msg =
          err instanceof Error
            ? `Failed to open WebSocket (${wsUrl}): ${err.message}`
            : `Failed to open WebSocket (${wsUrl})`;
        setConnectionState("error");
        setRecordingStatus("error");
        setError(msg);
        return;
      }

      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        if (wsRef.current !== ws) return;
        setConnectionState("open");

        const startMessage: AudioStartMessage = {
          type: "audio.start",
          meetingId: params.meetingId,
          audio: {
            mimeType: params.mimeType,
            sourceMode: params.sourceMode,
            ...(params.sampleRate !== undefined
              ? { sampleRate: params.sampleRate }
              : {}),
            ...(params.channels !== undefined
              ? { channels: params.channels }
              : {}),
            ...(params.language !== undefined
              ? { language: params.language }
              : {}),
            ...(params.translationTargetLanguage !== undefined
              ? { translationTargetLanguage: params.translationTargetLanguage }
              : {}),
            ...(params.platform !== undefined
              ? { platform: params.platform }
              : {}),
          },
        };
        ws.send(JSON.stringify(startMessage));
      });

      ws.addEventListener("message", (messageEvent) => {
        if (typeof messageEvent.data !== "string") return;
        try {
          const parsed = JSON.parse(messageEvent.data) as ServerEvent;
          handleServerEvent(parsed);
        } catch {
          setError("Received malformed event payload from transcription server.");
        }
      });

      ws.addEventListener("error", () => {
        if (wsRef.current !== ws) return;
        setConnectionState("error");
        setError(
          `WebSocket connection error (${wsUrl}). Verify the backend server is running, or switch to Demo Simulation mode.`
        );
      });

      ws.addEventListener("close", (closeEvent) => {
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        serverReadyRef.current = false;
        setConnectionState((prev) => (prev === "error" ? "error" : "closed"));
        if (!closeEvent.wasClean) {
          setError((prev) =>
            prev ||
            `WebSocket closed unexpectedly (code ${closeEvent.code}). Check backend connectivity.`
          );
        }
      });
    },
    [closeSocket, handleServerEvent]
  );

  const sendAudioChunk = useCallback(
    (chunk: Blob) => {
      if (!chunk || chunk.size === 0) return;

      const ws = wsRef.current;
      if (!ws) return;

      if (ws.readyState === WebSocket.OPEN && serverReadyRef.current) {
        ws.send(chunk);
        setSentChunkCount((c) => c + 1);
        return;
      }

      if (
        ws.readyState === WebSocket.CONNECTING ||
        (ws.readyState === WebSocket.OPEN && !serverReadyRef.current)
      ) {
        const nextCount = pendingQueueRef.current.length + 1;
        const nextBytes = pendingBytesRef.current + chunk.size;
        if (nextCount > MAX_PENDING_CHUNKS || nextBytes > MAX_PENDING_BYTES) {
          const overflowMsg =
            "Audio buffer exceeded safe memory limit while waiting for speech server readiness. Stopping recording.";
          setError(overflowMsg);
          setConnectionState("error");
          setRecordingStatus("error");
          closeSocket();
          overflowCallbackRef.current?.(overflowMsg);
          return;
        }

        pendingQueueRef.current.push(chunk);
        pendingBytesRef.current = nextBytes;
        setQueuedChunkCount(nextCount);
      }
    },
    [closeSocket]
  );

  const pauseStream = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const msg: AudioPauseMessage = { type: "audio.pause", meetingId };
    ws.send(JSON.stringify(msg));
  }, [meetingId]);

  const resumeStream = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const msg: AudioResumeMessage = { type: "audio.resume", meetingId };
    ws.send(JSON.stringify(msg));
  }, [meetingId]);

  const finishStream = useCallback(() => {
    const ws = wsRef.current;
    if (!ws) return;

    if (ws.readyState === WebSocket.OPEN && serverReadyRef.current) {
      flushPendingChunks(ws);
      sendStopMessage(ws);
      return;
    }

    if (
      ws.readyState === WebSocket.CONNECTING ||
      (ws.readyState === WebSocket.OPEN && !serverReadyRef.current)
    ) {
      pendingStopRef.current = true;
      setRecordingStatus("finalizing");
      setMeetingStatus("finalizing");
    }
  }, [flushPendingChunks, sendStopMessage]);

  const startDemoSimulation = useCallback(() => {
    clearDemoTimers();
    setError(null);
    setSummaryError(null);
    setConnectionState("open");
    setRecordingStatus("connecting");
    setMeetingStatus("created");

    const schedule = (ms: number, fn: () => void) => {
      const id = window.setTimeout(fn, ms);
      demoTimersRef.current.push(id);
    };

    schedule(350, () => {
      handleServerEvent({
        type: "recording.status",
        meetingId,
        payload: { status: "recording" },
      });
    });

    schedule(1400, () => {
      handleServerEvent({
        type: "transcript.interim",
        meetingId,
        payload: {
          segment: {
            id: "demo-interim-1",
            meetingId,
            speakerId: 0,
            text: "Alright, can everyone hear the shared tab audio clearly...",
            startTime: 1,
            endTime: 4,
            isFinal: false,
          },
        },
      });
    });

    schedule(3000, () => {
      handleServerEvent({
        type: "transcript.final",
        meetingId,
        payload: {
          segment: {
            id: "demo-seg-1",
            meetingId,
            speakerId: 0,
            text: "Alright, can everyone hear the shared tab audio clearly in Chrome and Edge?",
            startTime: 1,
            endTime: 5,
            isFinal: true,
          },
        },
      });
    });

    schedule(4400, () => {
      handleServerEvent({
        type: "transcript.interim",
        meetingId,
        payload: {
          segment: {
            id: "demo-interim-2",
            meetingId,
            speakerId: 1,
            text: "Yes, coming through cleanly. Let's confirm we send binary frames...",
            startTime: 6,
            endTime: 9,
            isFinal: false,
          },
        },
      });
    });

    schedule(6200, () => {
      handleServerEvent({
        type: "transcript.final",
        meetingId,
        payload: {
          segment: {
            id: "demo-seg-2",
            meetingId,
            speakerId: 1,
            text: "Yes, coming through cleanly. Let's confirm we send binary WebSocket frames with the detected MIME type.",
            startTime: 6,
            endTime: 12,
            isFinal: true,
          },
        },
      });
    });
  }, [clearDemoTimers, handleServerEvent, meetingId]);

  const stopDemoSimulation = useCallback(
    (simulateFailure = false) => {
      clearDemoTimers();
      setRecordingStatus("finalizing");
      setMeetingStatus("finalizing");

      const schedule = (ms: number, fn: () => void) => {
        const id = window.setTimeout(fn, ms);
        demoTimersRef.current.push(id);
      };

      schedule(500, () => {
        handleServerEvent({
          type: "transcript.final",
          meetingId,
          payload: {
            segment: {
              id: "demo-seg-3",
              meetingId,
              speakerId: 0,
              text: "Great, stopping the recording now so Vinxa can flush the final utterance and generate notes.",
              startTime: 13,
              endTime: 18,
              isFinal: true,
            },
          },
        });
      });

      schedule(1100, () => {
        handleServerEvent({
          type: "meeting.transcript_ready",
          meetingId,
          payload: { segmentCount: 3 },
        });
      });

      schedule(1600, () => {
        handleServerEvent({
          type: "meeting.notes_generating",
          meetingId,
          payload: { status: "generating_notes" },
        });
      });

      schedule(2600, () => {
        if (simulateFailure) {
          handleServerEvent({
            type: "meeting.summary_failed",
            meetingId,
            payload: {
              message:
                "Simulated Gemini timeout. Your finalized transcript is safely preserved.",
              transcriptAvailable: true,
            },
          });
        } else {
          handleServerEvent({
            type: "meeting.completed",
            meetingId,
            payload: {
              shareUrl: `/share/demo-share`,
              notes: DEMO_MOCK_NOTES,
            },
          });
        }
      });
    },
    [clearDemoTimers, handleServerEvent, meetingId]
  );

  const hydrateFromRest = useCallback(
    (data: {
      status?: MeetingStatus;
      segments?: TranscriptSegment[];
      speakers?: Speaker[];
      notes?: MeetingNotes | null;
      shareUrl?: string | null;
    }) => {
      if (data.status) setMeetingStatus(data.status);
      if (data.segments) {
        setFinalSegments((prev) => {
          const map = new Map<string, TranscriptSegment>();
          for (const seg of prev) map.set(seg.id, seg);
          for (const seg of data.segments || []) map.set(seg.id, seg);
          return Array.from(map.values()).sort(
            (a, b) => a.startTime - b.startTime
          );
        });
      }
      if (data.speakers) setSpeakers(data.speakers);
      if (data.notes !== undefined) setNotes(data.notes);
      if (data.shareUrl !== undefined) setShareUrl(data.shareUrl);
    },
    []
  );

  useEffect(() => {
    return () => {
      closeSocket();
    };
  }, [closeSocket]);

  return {
    connectionState,
    recordingStatus,
    meetingStatus,
    finalSegments,
    interimSegment,
    speakers,
    notes,
    shareUrl,
    error,
    summaryError,
    sentChunkCount,
    queuedChunkCount,
    liveActions,
    liveTranslations,
    connectAndStart,
    sendAudioChunk,
    pauseStream,
    resumeStream,
    finishStream,
    closeSocket,
    hydrateFromRest,
    startDemoSimulation,
    stopDemoSimulation,
    clearError: () => setError(null),
  };
}

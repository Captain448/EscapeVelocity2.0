import type { MeetingPlatform, RecordingSourceMode } from "../../../shared/contracts/meeting";
import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { TranscriptSegment } from "../../../shared/contracts/transcript";
import type {
  AudioPauseMessage,
  AudioResumeMessage,
  AudioStartMessage,
  AudioStopMessage,
  RecordingStatus,
  ServerEvent,
} from "../../../shared/contracts/websocket-events";
import type { LiveActionPreview } from "../types/extension";

const MAX_PENDING_CHUNKS = 40;
const MAX_PENDING_BYTES = 4 * 1024 * 1024;

export interface ExtensionWsHandlers {
  onStatus: (status: RecordingStatus) => void;
  onInterim: (segment: TranscriptSegment) => void;
  onFinal: (segment: TranscriptSegment) => void;
  onActionDetected?: (action: LiveActionPreview) => void;
  onCompleted: (payload: { shareUrl: string; notes: MeetingNotes }) => void;
  onSummaryFailed: (message: string) => void;
  onError: (message: string, recoverable: boolean) => void;
  onChunkSent?: (chunkCount: number) => void;
  onClose?: () => void;
}

export function normalizeWsEndpoint(wsUrl: string): string {
  const trimmed = wsUrl.trim().replace(/\/+$/, "");
  return trimmed.endsWith("/ws") ? trimmed : `${trimmed}/ws`;
}

export class ExtensionWebSocketClient {
  private ws: WebSocket | null = null;
  private isReady = false;
  private pendingQueue: Blob[] = [];
  private pendingBytes = 0;
  private pendingStop = false;
  private chunkCount = 0;
  private readonly handlers: ExtensionWsHandlers;
  private meetingId = "";

  constructor(handlers: ExtensionWsHandlers) {
    this.handlers = handlers;
  }

  connect(params: {
    wsUrl: string;
    meetingId: string;
    mimeType: string;
    sourceMode: RecordingSourceMode;
    sampleRate?: number;
    channels?: number;
    language?: string;
    translationTargetLanguage?: string | null;
    platform?: MeetingPlatform;
  }): void {
    this.close();
    this.meetingId = params.meetingId;
    this.isReady = false;
    this.pendingQueue = [];
    this.pendingBytes = 0;
    this.pendingStop = false;
    this.chunkCount = 0;

    const endpoint = normalizeWsEndpoint(params.wsUrl);
    const ws = new WebSocket(endpoint);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    ws.addEventListener("open", () => {
      if (this.ws !== ws) return;
      const startMsg: AudioStartMessage = {
        type: "audio.start",
        meetingId: params.meetingId,
        audio: {
          mimeType: params.mimeType,
          sourceMode: params.sourceMode,
          ...(params.sampleRate !== undefined ? { sampleRate: params.sampleRate } : {}),
          ...(params.channels !== undefined ? { channels: params.channels } : {}),
          ...(params.language !== undefined ? { language: params.language } : {}),
          ...(params.translationTargetLanguage !== undefined
            ? { translationTargetLanguage: params.translationTargetLanguage }
            : {}),
          ...(params.platform !== undefined ? { platform: params.platform } : {}),
        },
      };
      ws.send(JSON.stringify(startMsg));
    });

    ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      let parsed: ServerEvent;
      try {
        parsed = JSON.parse(event.data) as ServerEvent;
      } catch {
        this.handlers.onError("Malformed JSON from VOXORA backend", true);
        return;
      }

      switch (parsed.type) {
        case "recording.status": {
          const payload = parsed.payload as { status?: RecordingStatus } | undefined;
          if (!payload?.status) return;
          this.handlers.onStatus(payload.status);
          if (payload.status === "recording") {
            this.isReady = true;
            this.flushPendingChunks();
            if (this.pendingStop) {
              this.pendingStop = false;
              this.sendStop();
            }
          }
          break;
        }
        case "transcript.interim": {
          const payload = parsed.payload as { segment?: TranscriptSegment } | undefined;
          if (payload?.segment) this.handlers.onInterim(payload.segment);
          break;
        }
        case "transcript.final": {
          const payload = parsed.payload as { segment?: TranscriptSegment } | undefined;
          if (payload?.segment) this.handlers.onFinal(payload.segment);
          break;
        }
        case "meeting.action_detected": {
          const payload = parsed.payload as { action?: LiveActionPreview } | undefined;
          if (payload?.action) this.handlers.onActionDetected?.(payload.action);
          break;
        }
        case "meeting.completed": {
          const payload = parsed.payload as { shareUrl: string; notes: MeetingNotes } | undefined;
          if (payload) this.handlers.onCompleted(payload);
          this.close();
          break;
        }
        case "meeting.summary_failed": {
          const payload = parsed.payload as { message?: string } | undefined;
          this.handlers.onSummaryFailed(
            payload?.message || parsed.message || "Summary generation failed.",
          );
          this.close();
          break;
        }
        case "meeting.error": {
          const payload = parsed.payload as { message?: string; recoverable?: boolean } | undefined;
          const recoverable = payload?.recoverable ?? false;
          this.handlers.onError(
            payload?.message || parsed.message || "Transcription error",
            recoverable,
          );
          if (!recoverable) {
            this.close();
          }
          break;
        }
      }
    });

    ws.addEventListener("error", () => {
      if (this.ws !== ws) return;
      this.handlers.onError("WebSocket connection error with VOXORA backend.", false);
    });

    ws.addEventListener("close", () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.isReady = false;
      this.handlers.onClose?.();
    });
  }

  sendChunk(chunk: Blob): void {
    if (!chunk || chunk.size === 0 || !this.ws) return;

    if (this.ws.readyState === WebSocket.OPEN && this.isReady) {
      this.ws.send(chunk);
      this.chunkCount += 1;
      this.handlers.onChunkSent?.(this.chunkCount);
      return;
    }

    if (
      this.ws.readyState === WebSocket.CONNECTING ||
      (this.ws.readyState === WebSocket.OPEN && !this.isReady)
    ) {
      const nextCount = this.pendingQueue.length + 1;
      const nextBytes = this.pendingBytes + chunk.size;
      if (nextCount > MAX_PENDING_CHUNKS || nextBytes > MAX_PENDING_BYTES) {
        this.handlers.onError("Audio buffer limit exceeded waiting for backend readiness.", false);
        this.close();
        return;
      }
      this.pendingQueue.push(chunk);
      this.pendingBytes = nextBytes;
    }
  }

  pause(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.meetingId) return;
    const msg: AudioPauseMessage = { type: "audio.pause", meetingId: this.meetingId };
    this.ws.send(JSON.stringify(msg));
  }

  resume(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.meetingId) return;
    const msg: AudioResumeMessage = { type: "audio.resume", meetingId: this.meetingId };
    this.ws.send(JSON.stringify(msg));
  }

  finish(): void {
    if (!this.ws) return;
    if (this.ws.readyState === WebSocket.OPEN && this.isReady) {
      this.flushPendingChunks();
      this.sendStop();
    } else if (
      this.ws.readyState === WebSocket.CONNECTING ||
      (this.ws.readyState === WebSocket.OPEN && !this.isReady)
    ) {
      this.pendingStop = true;
    }
  }

  private flushPendingChunks(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isReady) return;
    while (this.pendingQueue.length > 0) {
      const next = this.pendingQueue.shift();
      if (!next) continue;
      this.pendingBytes = Math.max(0, this.pendingBytes - next.size);
      if (next.size > 0) {
        this.ws.send(next);
        this.chunkCount += 1;
        this.handlers.onChunkSent?.(this.chunkCount);
      }
    }
  }

  private sendStop(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.meetingId) return;
    const msg: AudioStopMessage = { type: "audio.stop", meetingId: this.meetingId };
    this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, "Extension closed WebSocket");
      }
    }
    this.isReady = false;
    this.pendingQueue = [];
    this.pendingBytes = 0;
    this.pendingStop = false;
  }
}

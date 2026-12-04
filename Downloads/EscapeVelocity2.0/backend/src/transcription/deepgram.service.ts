import {
  createClient,
  LiveTranscriptionEvents,
  type ListenLiveClient,
  type LiveTranscriptionEvent,
} from "@deepgram/sdk";
import type { AudioStartMessage } from "../../../shared/contracts/websocket-events";
import type { TranscriptSegment } from "../../../shared/contracts/transcript";
import { logger } from "../utils/logger";
import {
  buildDeepgramLiveOptions,
  normalizeDeepgramTranscriptEvent,
} from "./transcript-normalizer";

export type ProviderSessionState = "connecting" | "open" | "finalizing" | "closed";

export interface TranscriptionSessionEvents {
  onReady: () => void;
  onInterimSegment: (segment: TranscriptSegment) => void;
  onFinalSegment: (segment: TranscriptSegment) => void;
  onError: (error: Error) => void;
  onClose: (info: { code?: number; reason?: string }) => void;
}

export interface TranscriptionSession {
  sendAudio(chunk: Buffer): void;
  finalizeAndClose(timeoutMs: number): Promise<{ timedOut: boolean }>;
  abort(): void;
  getState(): ProviderSessionState;
}

export interface TranscriptionProvider {
  createSession(
    meetingId: string,
    audio: AudioStartMessage["audio"],
    handlers: TranscriptionSessionEvents,
  ): TranscriptionSession;
}

export interface DeepgramProviderOptions {
  apiKey: string;
  model: string;
  language: string;
  keepAliveIntervalMs?: number;
}

function toError(err: unknown): Error {
  if (err instanceof Error) {
    return err;
  }
  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    if (record.error instanceof Error) {
      return record.error;
    }
    if (typeof record.message === "string" && record.message.trim().length > 0) {
      return new Error(record.message);
    }
  }
  return new Error("Unknown Deepgram transcription error");
}

function bufferToArrayBuffer(chunk: Buffer): ArrayBuffer {
  const copy = new Uint8Array(chunk.byteLength);
  copy.set(chunk);
  return copy.buffer;
}

export class DeepgramTranscriptionSession implements TranscriptionSession {
  private readonly meetingId: string;
  private readonly liveClient: ListenLiveClient;
  private readonly handlers: TranscriptionSessionEvents;
  private readonly seenFinalKeys = new Set<string>();
  private readonly keepAliveIntervalMs: number;
  private state: ProviderSessionState = "connecting";
  private lastAudioSentAt = 0;
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private closeResolvers: Array<() => void> = [];

  constructor(
    meetingId: string,
    liveClient: ListenLiveClient,
    handlers: TranscriptionSessionEvents,
    keepAliveIntervalMs = 5_000,
  ) {
    this.meetingId = meetingId;
    this.liveClient = liveClient;
    this.handlers = handlers;
    this.keepAliveIntervalMs = keepAliveIntervalMs;
    this.attachListeners();
  }

  private attachListeners(): void {
    this.liveClient.on(LiveTranscriptionEvents.Open, () => {
      if (this.state === "closed") return;
      this.state = "open";
      this.lastAudioSentAt = Date.now();
      this.startKeepAlive();
      logger.info("Deepgram live connection opened", {
        meetingId: this.meetingId,
        providerState: this.state,
      });
      this.handlers.onReady();
    });

    this.liveClient.on(LiveTranscriptionEvents.Transcript, (data: LiveTranscriptionEvent) => {
      const segment = normalizeDeepgramTranscriptEvent(this.meetingId, data);
      if (!segment) {
        return;
      }

      if (segment.isFinal) {
        const dedupKey = `${segment.startTime.toFixed(3)}|${segment.endTime.toFixed(3)}|${segment.text}`;
        if (this.seenFinalKeys.has(dedupKey)) {
          logger.debug("Skipping duplicate final transcript segment", {
            meetingId: this.meetingId,
            startTime: segment.startTime,
            endTime: segment.endTime,
          });
          return;
        }
        this.seenFinalKeys.add(dedupKey);
        this.handlers.onFinalSegment(segment);
      } else if (this.state === "open") {
        // Interim results are provisional; never emit stale interims after stop/finalization starts.
        this.handlers.onInterimSegment(segment);
      }
    });

    this.liveClient.on(LiveTranscriptionEvents.UtteranceEnd, () => {
      // UtteranceEnd signals silence between utterances, not stream completion or a segment.
      logger.debug("Deepgram UtteranceEnd received", {
        meetingId: this.meetingId,
        providerState: this.state,
      });
    });

    this.liveClient.on(LiveTranscriptionEvents.Error, (err: unknown) => {
      const error = toError(err);
      logger.error("Deepgram live connection error", {
        meetingId: this.meetingId,
        providerState: this.state,
        error: error.message,
      });
      this.handlers.onError(error);
    });

    this.liveClient.on(LiveTranscriptionEvents.Close, (event: unknown) => {
      this.stopKeepAlive();
      const prevState = this.state;
      this.state = "closed";
      const closeRecord =
        event && typeof event === "object" ? (event as Record<string, unknown>) : {};
      const code = typeof closeRecord.code === "number" ? closeRecord.code : undefined;
      const reason = typeof closeRecord.reason === "string" ? closeRecord.reason : undefined;

      logger.info("Deepgram live connection closed", {
        meetingId: this.meetingId,
        previousState: prevState,
        code,
        reason,
      });

      this.resolveCloseWaiters();
      this.handlers.onClose({ code, reason });
    });
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      if (this.state !== "open") return;
      if (Date.now() - this.lastAudioSentAt >= this.keepAliveIntervalMs) {
        try {
          this.liveClient.keepAlive();
        } catch (err) {
          logger.warn("Failed to send Deepgram KeepAlive", {
            meetingId: this.meetingId,
            error: toError(err).message,
          });
        }
      }
    }, this.keepAliveIntervalMs);
    this.keepAliveTimer.unref?.();
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private resolveCloseWaiters(): void {
    while (this.closeResolvers.length > 0) {
      const resolve = this.closeResolvers.shift();
      resolve?.();
    }
  }

  sendAudio(chunk: Buffer): void {
    if (this.state !== "open" || chunk.byteLength === 0) {
      return;
    }
    this.lastAudioSentAt = Date.now();
    this.liveClient.send(bufferToArrayBuffer(chunk));
  }

  async finalizeAndClose(timeoutMs: number): Promise<{ timedOut: boolean }> {
    if (this.state === "closed") {
      return { timedOut: false };
    }

    this.stopKeepAlive();
    const wasConnecting = this.state === "connecting";
    this.state = "finalizing";

    if (wasConnecting) {
      this.abort();
      return { timedOut: false };
    }

    const closePromise = new Promise<void>((resolve) => {
      this.closeResolvers.push(resolve);
    });

    try {
      // Flush buffered audio first, then ask Deepgram to close cleanly once final Results are sent.
      this.liveClient.finalize();
      this.liveClient.requestClose();
    } catch (err) {
      logger.warn("Error sending finalize/requestClose to Deepgram", {
        meetingId: this.meetingId,
        error: toError(err).message,
      });
      this.abort();
      return { timedOut: false };
    }

    let timeoutHandle: NodeJS.Timeout | null = null;
    const timeoutPromise = new Promise<"timeout">((resolve) => {
      timeoutHandle = setTimeout(() => resolve("timeout"), timeoutMs);
    });

    const outcome = await Promise.race([
      closePromise.then(() => "closed" as const),
      timeoutPromise,
    ]);

    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }

    if (outcome === "timeout") {
      logger.warn("Deepgram finalization timed out; forcing disconnect", {
        meetingId: this.meetingId,
        timeoutMs,
      });
      this.abort();
      return { timedOut: true };
    }

    return { timedOut: false };
  }

  abort(): void {
    this.stopKeepAlive();
    if (this.state === "closed") {
      return;
    }
    this.state = "closed";
    try {
      this.liveClient.disconnect();
    } catch {
      // Ignore disconnect errors during cleanup.
    }
    this.resolveCloseWaiters();
  }

  getState(): ProviderSessionState {
    return this.state;
  }
}

export class DeepgramTranscriptionProvider implements TranscriptionProvider {
  private readonly options: DeepgramProviderOptions;

  constructor(options: DeepgramProviderOptions) {
    this.options = options;
  }

  createSession(
    meetingId: string,
    audio: AudioStartMessage["audio"],
    handlers: TranscriptionSessionEvents,
  ): TranscriptionSession {
    if (!this.options.apiKey) {
      throw new Error("DEEPGRAM_API_KEY is not configured on the backend");
    }

    const deepgram = createClient(this.options.apiKey);
    const liveOptions = buildDeepgramLiveOptions(audio, {
      model: this.options.model,
      language: this.options.language,
    });

    logger.info("Opening Deepgram live transcription session", {
      meetingId,
      mimeType: audio.mimeType,
      sourceMode: audio.sourceMode,
      model: liveOptions.model,
      encoding: liveOptions.encoding ?? "auto",
      sampleRate: liveOptions.sample_rate,
    });

    const liveClient = deepgram.listen.live(liveOptions);
    return new DeepgramTranscriptionSession(
      meetingId,
      liveClient,
      handlers,
      this.options.keepAliveIntervalMs,
    );
  }
}

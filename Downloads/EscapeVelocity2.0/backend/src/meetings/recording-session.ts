import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";
import type {
  AudioStartMessage,
  ServerEvent,
} from "../../../shared/contracts/websocket-events";
import type {
  TranscriptionProvider,
  TranscriptionSession,
} from "../transcription/deepgram.service";
import { logger } from "../utils/logger";
import type { MeetingPersistenceService } from "./meeting-service.interface";

export type SessionLifecycleState =
  | "idle"
  | "connecting"
  | "recording"
  | "paused"
  | "finalizing"
  | "completed"
  | "error";

export interface SessionLifecycleOptions {
  deepgramConnectTimeoutMs: number;
  finalizationTimeoutMs: number;
  maxRecordingDurationMs: number;
}

export class RecordingSessionRegistry {
  private readonly activeMeetingIds = new Set<string>();

  tryAcquire(meetingId: string): boolean {
    if (this.activeMeetingIds.has(meetingId)) {
      return false;
    }
    this.activeMeetingIds.add(meetingId);
    return true;
  }

  release(meetingId: string): void {
    this.activeMeetingIds.delete(meetingId);
  }

  has(meetingId: string): boolean {
    return this.activeMeetingIds.has(meetingId);
  }
}

export class RecordingSessionCoordinator {
  private readonly meetingService: MeetingPersistenceService;
  private readonly transcriptionProvider: TranscriptionProvider;
  private readonly registry: RecordingSessionRegistry;
  private readonly options: SessionLifecycleOptions;
  private readonly emit: (event: ServerEvent) => void;
  private readonly onFinalSegmentHook?: (segment: TranscriptSegment, emit: (event: ServerEvent) => void) => Promise<void>;

  private state: SessionLifecycleState = "idle";
  private meetingId = "";
  private audioMeta: AudioStartMessage["audio"] | null = null;
  private providerSession: TranscriptionSession | null = null;
  private maxDurationTimer: NodeJS.Timeout | null = null;
  private persistenceQueue: Promise<void> = Promise.resolve();
  private readonly seenSpeakerIds = new Set<number>();

  private chunkCount = 0;
  private bytesReceived = 0;
  private interimCount = 0;
  private finalCount = 0;
  private disconnected = false;
  private stoppedBeforeReady = false;
  private finalizePromise: Promise<void> | null = null;
  private onProviderReadyResolve: (() => void) | null = null;
  private onProviderReadyReject: ((err: Error) => void) | null = null;

  constructor(deps: {
    meetingService: MeetingPersistenceService;
    transcriptionProvider: TranscriptionProvider;
    registry: RecordingSessionRegistry;
    options: SessionLifecycleOptions;
    emit: (event: ServerEvent) => void;
    onFinalSegmentHook?: (segment: TranscriptSegment, emit: (event: ServerEvent) => void) => Promise<void>;
  }) {
    this.meetingService = deps.meetingService;
    this.transcriptionProvider = deps.transcriptionProvider;
    this.registry = deps.registry;
    this.options = deps.options;
    this.emit = deps.emit;
    this.onFinalSegmentHook = deps.onFinalSegmentHook;
  }

  getState(): SessionLifecycleState {
    return this.state;
  }

  getMeetingId(): string {
    return this.meetingId;
  }

  private safeEmit(event: ServerEvent): void {
    if (this.disconnected) return;
    this.emit(event);
  }

  private emitError(
    meetingId: string,
    code: string,
    message: string,
    recoverable: boolean,
  ): void {
    this.safeEmit({
      type: "meeting.error",
      meetingId,
      code,
      message,
      payload: { code, message, recoverable },
    });
  }

  private enqueuePersistence(task: () => Promise<void>): void {
    this.persistenceQueue = this.persistenceQueue
      .then(task)
      .catch((err: unknown) => {
        logger.error("Transcript persistence task failed", {
          meetingId: this.meetingId,
          error: err instanceof Error ? err.message : String(err),
        });
      });
  }

  async start(message: AudioStartMessage): Promise<void> {
    if (this.state !== "idle") {
      this.emitError(
        this.meetingId || message.meetingId,
        "DUPLICATE_AUDIO_START",
        "Recording session has already started on this WebSocket connection",
        false,
      );
      return;
    }

    const { meetingId, audio } = message;

    if (!this.registry.tryAcquire(meetingId)) {
      this.emitError(
        meetingId,
        "MEETING_ALREADY_RECORDING",
        "An active recording session is already running for this meeting",
        false,
      );
      return;
    }

    this.meetingId = meetingId;
    this.audioMeta = audio;
    this.state = "connecting";

    try {
      if (this.meetingService.getMeetingStatus) {
        const currentStatus = await this.meetingService.getMeetingStatus(meetingId);
        if (currentStatus === null) {
          this.state = "error";
          this.registry.release(meetingId);
          this.emitError(meetingId, "MEETING_NOT_FOUND", "Meeting not found", false);
          return;
        }
        if (currentStatus !== "created") {
          this.state = "error";
          this.registry.release(meetingId);
          this.emitError(
            meetingId,
            "INVALID_MEETING_STATE",
            `Meeting cannot start recording from status "${currentStatus}"`,
            false,
          );
          return;
        }
      }

      this.safeEmit({
        type: "recording.status",
        meetingId,
        payload: { status: "connecting" },
      });

      await this.meetingService.setMeetingStatus(meetingId, "recording");

      const readyPromise = new Promise<void>((resolve, reject) => {
        this.onProviderReadyResolve = resolve;
        this.onProviderReadyReject = reject;
      });

      this.providerSession = this.transcriptionProvider.createSession(meetingId, audio, {
        onReady: () => {
          this.onProviderReadyResolve?.();
          this.onProviderReadyResolve = null;
          this.onProviderReadyReject = null;
        },
        onInterimSegment: (segment) => this.handleInterimSegment(segment),
        onFinalSegment: (segment) => this.handleFinalSegment(segment),
        onError: (err) => this.handleProviderError(err),
        onClose: (info) => this.handleProviderClose(info),
      });

      let connectTimer: NodeJS.Timeout | null = null;
      const connectTimeoutPromise = new Promise<never>((_, reject) => {
        connectTimer = setTimeout(() => {
          reject(new Error("Timed out waiting for speech provider connection"));
        }, this.options.deepgramConnectTimeoutMs);
      });

      try {
        await Promise.race([readyPromise, connectTimeoutPromise]);
      } finally {
        if (connectTimer) {
          clearTimeout(connectTimer);
        }
      }

      if (this.stoppedBeforeReady) {
        this.providerSession?.abort();
        return;
      }

      if (this.disconnected || this.state !== "connecting") {
        this.providerSession?.abort();
        await this.markInterrupted();
        return;
      }

      this.state = "recording";
      this.startMaxDurationTimer();
      this.safeEmit({
        type: "recording.status",
        meetingId,
        payload: { status: "recording" },
      });

      logger.info("Recording started", {
        meetingId,
        sourceMode: audio.sourceMode,
        mimeType: audio.mimeType,
      });
    } catch (err) {
      if (this.stoppedBeforeReady) {
        return;
      }
      const errorMessage = err instanceof Error ? err.message : String(err);
      logger.error("Failed to start recording session", {
        meetingId,
        error: errorMessage,
      });
      this.providerSession?.abort();
      this.providerSession = null;
      this.state = "error";
      this.registry.release(meetingId);

      try {
        await this.meetingService.setMeetingStatus(meetingId, "error");
      } catch {
        // Meeting might not exist in DB if setMeetingStatus failed on unknown ID.
      }

      this.emitError(
        meetingId,
        "RECORDING_START_FAILED",
        errorMessage,
        false,
      );
      this.safeEmit({
        type: "recording.status",
        meetingId,
        payload: { status: "error" },
      });
    }
  }

  handleAudioChunk(chunk: Buffer): void {
    if (this.state === "idle") {
      this.emitError(
        "",
        "AUDIO_BEFORE_START",
        "Binary audio frames cannot be sent before audio.start",
        false,
      );
      return;
    }

    if (this.state === "connecting") {
      this.emitError(
        this.meetingId,
        "AUDIO_BEFORE_READY",
        "Binary audio frames sent before speech provider became ready",
        true,
      );
      return;
    }

    if (this.state === "paused") {
      return;
    }

    if (this.state !== "recording" || !this.providerSession) {
      // Stop accepting new audio once finalization or error state has begun.
      return;
    }

    if (chunk.byteLength === 0) {
      return;
    }

    this.chunkCount += 1;
    this.bytesReceived += chunk.byteLength;
    this.providerSession.sendAudio(chunk);
  }

  private handleInterimSegment(segment: TranscriptSegment): void {
    if (this.state !== "recording") return;
    this.interimCount += 1;
    this.safeEmit({
      type: "transcript.interim",
      meetingId: this.meetingId,
      payload: { segment },
    });
  }

  private handleFinalSegment(segment: TranscriptSegment): void {
    if (this.state !== "recording" && this.state !== "finalizing") {
      return;
    }

    this.finalCount += 1;
    this.safeEmit({
      type: "transcript.final",
      meetingId: this.meetingId,
      payload: { segment },
    });

    this.enqueuePersistence(async () => {
      if (segment.speakerId !== null && !this.seenSpeakerIds.has(segment.speakerId)) {
        this.seenSpeakerIds.add(segment.speakerId);
        const speaker: Speaker = {
          speakerId: segment.speakerId,
          displayName: `Speaker ${segment.speakerId + 1}`,
        };
        await this.meetingService.saveSpeaker(this.meetingId, speaker);
      }
      await this.meetingService.saveFinalTranscriptSegment(segment);
      if (this.onFinalSegmentHook) {
        await this.onFinalSegmentHook(segment, (evt) => this.safeEmit(evt));
      }
    });
  }

  pause(requestedMeetingId: string): void {
    if (requestedMeetingId !== this.meetingId || this.state !== "recording") {
      return;
    }
    this.state = "paused";
    this.safeEmit({
      type: "recording.status",
      meetingId: this.meetingId,
      payload: { status: "paused" },
    });
  }

  resume(requestedMeetingId: string): void {
    if (requestedMeetingId !== this.meetingId || this.state !== "paused") {
      return;
    }
    this.state = "recording";
    this.safeEmit({
      type: "recording.status",
      meetingId: this.meetingId,
      payload: { status: "recording" },
    });
  }

  getAudioMeta(): AudioStartMessage["audio"] | null {
    return this.audioMeta;
  }

  private handleProviderError(err: Error): void {
    if (this.state === "connecting") {
      this.onProviderReadyReject?.(err);
      this.onProviderReadyResolve = null;
      this.onProviderReadyReject = null;
      return;
    }

    if (this.state === "finalizing" || this.state === "completed" || this.state === "error") {
      return;
    }

    logger.error("Speech provider failed mid-recording", {
      meetingId: this.meetingId,
      chunkCount: this.chunkCount,
      finalCount: this.finalCount,
      error: err.message,
    });

    void this.abortWithError("PROVIDER_ERROR", err.message);
  }

  private handleProviderClose(info: { code?: number; reason?: string }): void {
    if (this.state === "connecting") {
      this.onProviderReadyReject?.(
        new Error(info.reason || "Speech provider closed before opening"),
      );
      this.onProviderReadyResolve = null;
      this.onProviderReadyReject = null;
      return;
    }

    if (this.state === "recording" || this.state === "paused") {
      logger.warn("Speech provider closed unexpectedly during recording", {
        meetingId: this.meetingId,
        code: info.code,
        reason: info.reason,
        chunkCount: this.chunkCount,
        finalCount: this.finalCount,
      });
      void this.abortWithError(
        "PROVIDER_DISCONNECTED",
        "Speech provider connection closed unexpectedly",
      );
    }
  }

  private async abortWithError(code: string, message: string): Promise<void> {
    this.clearMaxDurationTimer();
    this.state = "error";
    this.providerSession?.abort();
    this.providerSession = null;

    await this.persistenceQueue;

    if (this.meetingId) {
      try {
        await this.meetingService.setMeetingStatus(this.meetingId, "error");
      } catch {
        // Ignore secondary status update failures.
      }
      this.registry.release(this.meetingId);
    }

    this.emitError(this.meetingId, code, message, false);
    this.safeEmit({
      type: "recording.status",
      meetingId: this.meetingId,
      payload: { status: "error" },
    });
  }

  async stop(requestedMeetingId: string): Promise<void> {
    if (this.state === "idle") {
      this.emitError(
        requestedMeetingId,
        "NOT_RECORDING",
        "No active recording session on this WebSocket connection",
        false,
      );
      return;
    }

    if (requestedMeetingId !== this.meetingId) {
      this.emitError(
        requestedMeetingId,
        "MEETING_ID_MISMATCH",
        "audio.stop meetingId does not match the active recording session",
        false,
      );
      return;
    }

    if (this.finalizePromise) {
      return this.finalizePromise;
    }

    if (this.state === "completed" || this.state === "error") {
      return;
    }

    if (this.state === "connecting") {
      this.stoppedBeforeReady = true;
      this.onProviderReadyReject?.(new Error("Recording stopped before provider ready"));
      this.onProviderReadyResolve = null;
      this.onProviderReadyReject = null;
    }

    this.finalizePromise = this.runFinalization();
    return this.finalizePromise;
  }

  private async runFinalization(): Promise<void> {
    const meetingId = this.meetingId;
    this.clearMaxDurationTimer();
    this.state = "finalizing";

    this.safeEmit({
      type: "recording.status",
      meetingId,
      payload: { status: "finalizing" },
    });

    try {
      await this.meetingService.setMeetingStatus(meetingId, "finalizing");

      let timedOut = false;
      if (this.providerSession) {
        const result = await this.providerSession.finalizeAndClose(
          this.options.finalizationTimeoutMs,
        );
        timedOut = result.timedOut;
        this.providerSession = null;
      }

      await this.persistenceQueue;

      const { segments } = await this.meetingService.getFinalTranscript(meetingId);

      if (timedOut && segments.length === 0) {
        await this.meetingService.setMeetingStatus(meetingId, "error");
        this.state = "error";
        this.emitError(
          meetingId,
          "FINALIZATION_TIMEOUT",
          "Speech provider timed out during finalization before any transcript was received",
          false,
        );
        this.safeEmit({
          type: "recording.status",
          meetingId,
          payload: { status: "error" },
        });
        return;
      }

      if (timedOut) {
        this.emitError(
          meetingId,
          "FINALIZATION_TIMEOUT",
          "Speech provider timed out flushing final audio; preserved persisted transcript",
          true,
        );
      }

      await this.meetingService.setMeetingStatus(meetingId, "transcript_ready");
      this.safeEmit({
        type: "meeting.transcript_ready",
        meetingId,
        payload: { segmentCount: segments.length },
      });

      await this.meetingService.setMeetingStatus(meetingId, "generating_notes");
      this.safeEmit({
        type: "meeting.notes_generating",
        meetingId,
        payload: { status: "generating_notes" },
      });

      try {
        const { notes, shareUrl }: { notes: MeetingNotes; shareUrl: string } =
          await this.meetingService.generateAndSaveNotes(meetingId);

        await this.meetingService.setMeetingStatus(meetingId, "completed");
        this.state = "completed";

        this.safeEmit({
          type: "meeting.completed",
          meetingId,
          payload: { shareUrl, notes },
        });
        this.safeEmit({
          type: "recording.status",
          meetingId,
          payload: { status: "completed" },
        });
      } catch (notesErr) {
        const message =
          notesErr instanceof Error
            ? notesErr.message
            : "Failed to generate meeting notes";
        logger.error("Notes generation failed; transcript preserved", {
          meetingId,
          segmentCount: segments.length,
          error: message,
        });

        await this.meetingService.setMeetingStatus(meetingId, "summary_failed");
        this.state = "error";

        this.safeEmit({
          type: "meeting.summary_failed",
          meetingId,
          payload: {
            message,
            transcriptAvailable: true,
          },
        });
      }

      logger.info("Recording finalization finished", {
        meetingId,
        chunkCount: this.chunkCount,
        bytesReceived: this.bytesReceived,
        interimCount: this.interimCount,
        finalCount: this.finalCount,
        persistedSegmentCount: segments.length,
        timedOut,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error("Unexpected error during recording finalization", {
        meetingId,
        error: message,
      });
      this.state = "error";
      try {
        await this.meetingService.setMeetingStatus(meetingId, "error");
      } catch {
        // Ignore secondary error.
      }
      this.emitError(meetingId, "FINALIZATION_FAILED", message, false);
      this.safeEmit({
        type: "recording.status",
        meetingId,
        payload: { status: "error" },
      });
    } finally {
      this.registry.release(meetingId);
    }
  }

  private startMaxDurationTimer(): void {
    this.clearMaxDurationTimer();
    this.maxDurationTimer = setTimeout(() => {
      if (this.state !== "recording") return;
      logger.warn("Maximum recording duration reached; finalizing recording", {
        meetingId: this.meetingId,
        maxRecordingDurationMs: this.options.maxRecordingDurationMs,
      });
      this.emitError(
        this.meetingId,
        "MAX_DURATION_REACHED",
        "Maximum recording duration reached; finalizing transcript",
        true,
      );
      void this.stop(this.meetingId);
    }, this.options.maxRecordingDurationMs);
    this.maxDurationTimer.unref?.();
  }

  private clearMaxDurationTimer(): void {
    if (this.maxDurationTimer) {
      clearTimeout(this.maxDurationTimer);
      this.maxDurationTimer = null;
    }
  }

  private async markInterrupted(): Promise<void> {
    this.clearMaxDurationTimer();
    if (!this.meetingId) return;
    this.state = "error";
    try {
      await this.meetingService.setMeetingStatus(this.meetingId, "error");
    } catch {
      // Ignore secondary error.
    }
    this.registry.release(this.meetingId);
  }

  async handleDisconnect(): Promise<void> {
    this.disconnected = true;
    this.clearMaxDurationTimer();

    if (this.state === "idle" || this.state === "completed" || this.state === "error") {
      if (this.meetingId) {
        this.registry.release(this.meetingId);
      }
      return;
    }

    if (this.state === "finalizing") {
      // Clean stop already triggered; allow finalization and persistence to complete.
      await this.finalizePromise;
      return;
    }

    // Unexpected client disconnect mid-recording: preserve persisted/in-flight segments and mark interruption.
    logger.warn("Client WebSocket disconnected unexpectedly during recording", {
      meetingId: this.meetingId,
      state: this.state,
      chunkCount: this.chunkCount,
      finalCount: this.finalCount,
    });

    const previousState = this.state;
    this.state = "error";

    if (previousState === "connecting") {
      this.onProviderReadyReject?.(new Error("Client disconnected before recording started"));
      this.onProviderReadyResolve = null;
      this.onProviderReadyReject = null;
      this.providerSession?.abort();
    } else if (this.providerSession) {
      await this.providerSession.finalizeAndClose(
        Math.min(2_000, this.options.finalizationTimeoutMs),
      );
    }
    this.providerSession = null;

    await this.persistenceQueue;

    if (this.meetingId) {
      try {
        await this.meetingService.setMeetingStatus(this.meetingId, "error");
      } catch {
        // Ignore secondary error.
      }
      this.registry.release(this.meetingId);
    }
  }
}

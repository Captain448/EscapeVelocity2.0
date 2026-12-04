import type { RecordingSourceMode } from "@/contracts";
import { mixAudioStreams } from "./audioMixer";

export type CaptureMode = RecordingSourceMode;

export type AudioCaptureErrorCode =
  | "UNSUPPORTED_BROWSER"
  | "INSECURE_CONTEXT"
  | "PERMISSION_DENIED"
  | "CANCELLED"
  | "NO_MICROPHONE_FOUND"
  | "MISSING_TAB_AUDIO"
  | "UNSUPPORTED_MIME_TYPE"
  | "CAPTURE_FAILED";

export class AudioCaptureError extends Error {
  readonly code: AudioCaptureErrorCode;

  constructor(code: AudioCaptureErrorCode, message: string) {
    super(message);
    this.name = "AudioCaptureError";
    this.code = code;
  }
}

export interface TrackDiagnostics {
  kind: "audio" | "video";
  label: string;
  readyState: MediaStreamTrackState;
  enabled: boolean;
  muted: boolean;
  sampleRate?: number;
  channelCount?: number;
}

export interface CaptureResult {
  stream: MediaStream;
  mimeType: string;
  sampleRate?: number;
  channels?: number;
  diagnostics: {
    mode: CaptureMode;
    videoTracksStopped: number;
    audioTrackCount: number;
    tracks: TrackDiagnostics[];
    supportedMimeTypes: string[];
  };
  stop: () => void;
}

export interface StartCaptureOptions {
  onTrackEnded?: (reason: string) => void;
}

const MIME_TYPE_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
] as const;

export function getSupportedAudioMimeTypes(): string[] {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
    return [];
  }
  return MIME_TYPE_CANDIDATES.filter((mime) =>
    MediaRecorder.isTypeSupported(mime)
  );
}

export function selectSupportedAudioMimeType(): string {
  const supported = getSupportedAudioMimeTypes();
  if (supported.length === 0) {
    throw new AudioCaptureError(
      "UNSUPPORTED_MIME_TYPE",
      "No supported MediaRecorder audio MIME type is available in this browser. Please use desktop Chrome or Edge."
    );
  }
  return supported[0];
}

function assertCaptureEnvironment(mode: CaptureMode): void {
  if (typeof window === "undefined" || !navigator.mediaDevices) {
    throw new AudioCaptureError(
      "UNSUPPORTED_BROWSER",
      "Browser media capture APIs are unavailable. Please use desktop Chrome or Edge."
    );
  }

  if (!window.isSecureContext) {
    throw new AudioCaptureError(
      "INSECURE_CONTEXT",
      "Audio capture requires a secure context (HTTPS or localhost)."
    );
  }

  if (mode === "microphone" && typeof navigator.mediaDevices.getUserMedia !== "function") {
    throw new AudioCaptureError(
      "UNSUPPORTED_BROWSER",
      "Microphone capture (getUserMedia) is not supported in this browser."
    );
  }

  if (
    (mode === "tab" || mode === "combined") &&
    typeof navigator.mediaDevices.getDisplayMedia !== "function"
  ) {
    throw new AudioCaptureError(
      "UNSUPPORTED_BROWSER",
      "Tab audio sharing (getDisplayMedia) is not supported in this browser. Please use desktop Chrome or Edge."
    );
  }
}

function stopAllTracks(tracks: MediaStreamTrack[]): void {
  for (const track of tracks) {
    try {
      track.stop();
    } catch {
      // Ignore already stopped track errors.
    }
  }
}

function extractTrackDiagnostics(tracks: MediaStreamTrack[]): TrackDiagnostics[] {
  return tracks.map((track) => {
    const settings = track.getSettings();
    return {
      kind: track.kind === "video" ? "video" : "audio",
      label: track.label || `${track.kind} track`,
      readyState: track.readyState,
      enabled: track.enabled,
      muted: track.muted,
      sampleRate: settings.sampleRate,
      channelCount: settings.channelCount,
    };
  });
}

function mapMediaError(error: unknown, context: "microphone" | "tab"): AudioCaptureError {
  if (error instanceof AudioCaptureError) {
    return error;
  }

  const errName = error instanceof DOMException ? error.name : "";
  const errMessage = error instanceof Error ? error.message : String(error);

  if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
    return new AudioCaptureError(
      "PERMISSION_DENIED",
      context === "tab"
        ? "Tab sharing permission was denied or cancelled. Click Start to try again and select a browser tab."
        : "Microphone permission was denied. Please allow microphone access in your browser site settings."
    );
  }

  if (errName === "AbortError") {
    return new AudioCaptureError(
      "CANCELLED",
      context === "tab"
        ? "Tab selection was cancelled before sharing started."
        : "Microphone capture was cancelled."
    );
  }

  if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
    return new AudioCaptureError(
      "NO_MICROPHONE_FOUND",
      context === "microphone"
        ? "No microphone device was found. Please connect a microphone or switch to Browser Tab mode."
        : "No shareable display/tab source was found."
    );
  }

  return new AudioCaptureError(
    "CAPTURE_FAILED",
    `Failed to start ${context} capture: ${errMessage}`
  );
}

async function captureMicrophoneStream(): Promise<MediaStream> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    if (stream.getAudioTracks().length === 0) {
      stopAllTracks(stream.getTracks());
      throw new AudioCaptureError(
        "NO_MICROPHONE_FOUND",
        "Microphone stream opened without any audio tracks."
      );
    }

    return stream;
  } catch (error) {
    throw mapMediaError(error, "microphone");
  }
}

async function captureTabDisplayStream(): Promise<{
  audioStream: MediaStream;
  allTracks: MediaStreamTrack[];
  videoTrackCount: number;
}> {
  let displayStream: MediaStream;
  try {
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
    });
  } catch (error) {
    throw mapMediaError(error, "tab");
  }

  const audioTracks = displayStream.getAudioTracks();
  const videoTracks = displayStream.getVideoTracks();
  const allTracks = [...audioTracks, ...videoTracks];

  if (audioTracks.length === 0) {
    stopAllTracks(allTracks);
    throw new AudioCaptureError(
      "MISSING_TAB_AUDIO",
      "No tab audio track was captured. In the browser picker, select a specific Browser Tab (not Window or Entire Screen) and toggle 'Share tab audio' ON."
    );
  }

  // Never transmit captured video frames; expose only audio tracks for recording/mixing.
  // Keep references to videoTracks so track 'ended' (Stop sharing) and cleanup still work.
  const audioStream = new MediaStream(audioTracks);

  return {
    audioStream,
    allTracks,
    videoTrackCount: videoTracks.length,
  };
}

function attachEndedListeners(
  tracks: MediaStreamTrack[],
  onEnded?: (reason: string) => void
): () => void {
  if (!onEnded) {
    return () => {};
  }

  let notified = false;
  const cleanups: Array<() => void> = [];

  for (const track of tracks) {
    const handler = () => {
      if (notified) return;
      notified = true;
      const sourceLabel = track.label || track.kind;
      onEnded(
        track.kind === "video"
          ? `Screen/tab sharing was stopped (${sourceLabel}).`
          : `Audio source ended (${sourceLabel}).`
      );
    };
    track.addEventListener("ended", handler);
    cleanups.push(() => track.removeEventListener("ended", handler));
  }

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
}

/**
 * Starts browser audio capture for microphone, shared browser tab, or combined mixed audio.
 * Verifies audio tracks exist and registers teardown + track 'ended' handlers.
 */
export async function startCapture(
  mode: CaptureMode,
  options: StartCaptureOptions = {}
): Promise<CaptureResult> {
  assertCaptureEnvironment(mode);

  const supportedMimeTypes = getSupportedAudioMimeTypes();
  const mimeType = selectSupportedAudioMimeType();

  if (mode === "microphone") {
    const micStream = await captureMicrophoneStream();
    const tracks = micStream.getTracks();
    const detachListeners = attachEndedListeners(tracks, options.onTrackEnded);
    const firstSettings = micStream.getAudioTracks()[0]?.getSettings();

    let stopped = false;
    return {
      stream: micStream,
      mimeType,
      sampleRate: firstSettings?.sampleRate,
      channels: firstSettings?.channelCount,
      diagnostics: {
        mode,
        videoTracksStopped: 0,
        audioTrackCount: micStream.getAudioTracks().length,
        tracks: extractTrackDiagnostics(tracks),
        supportedMimeTypes,
      },
      stop: () => {
        if (stopped) return;
        stopped = true;
        detachListeners();
        stopAllTracks(tracks);
      },
    };
  }

  if (mode === "tab") {
    const { audioStream, allTracks, videoTrackCount } =
      await captureTabDisplayStream();
    const detachListeners = attachEndedListeners(allTracks, options.onTrackEnded);
    const firstSettings = audioStream.getAudioTracks()[0]?.getSettings();

    let stopped = false;
    return {
      stream: audioStream,
      mimeType,
      sampleRate: firstSettings?.sampleRate,
      channels: firstSettings?.channelCount,
      diagnostics: {
        mode,
        videoTracksStopped: videoTrackCount,
        audioTrackCount: audioStream.getAudioTracks().length,
        tracks: extractTrackDiagnostics(allTracks),
        supportedMimeTypes,
      },
      stop: () => {
        if (stopped) return;
        stopped = true;
        detachListeners();
        stopAllTracks(allTracks);
      },
    };
  }

  // Combined mode: capture tab first (most likely to be cancelled/missing audio), then mic.
  const tabCapture = await captureTabDisplayStream();
  let micStream: MediaStream;
  try {
    micStream = await captureMicrophoneStream();
  } catch (error) {
    stopAllTracks(tabCapture.allTracks);
    throw error;
  }

  const allSourceTracks = [...tabCapture.allTracks, ...micStream.getTracks()];

  let mixed;
  try {
    mixed = await mixAudioStreams(micStream, tabCapture.audioStream);
  } catch (error) {
    stopAllTracks(allSourceTracks);
    throw mapMediaError(error, "tab");
  }

  const detachListeners = attachEndedListeners(allSourceTracks, options.onTrackEnded);

  let stopped = false;
  return {
    stream: mixed.stream,
    mimeType,
    sampleRate: mixed.sampleRate,
    channels: mixed.channels,
    diagnostics: {
      mode,
      videoTracksStopped: tabCapture.videoTrackCount,
      audioTrackCount: allSourceTracks.filter((t) => t.kind === "audio").length,
      tracks: extractTrackDiagnostics(allSourceTracks),
      supportedMimeTypes,
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      detachListeners();
      mixed.stop();
      stopAllTracks(allSourceTracks);
    },
  };
}

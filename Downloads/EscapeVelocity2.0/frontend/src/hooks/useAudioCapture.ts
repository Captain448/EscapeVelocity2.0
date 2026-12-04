"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioCaptureError,
  startCapture,
  type CaptureMode,
  type CaptureResult,
} from "@/lib/audio/audioCapture";
import {
  startAudioLevelMeter,
  type AudioLevelSnapshot,
  type AudioMeterHandle,
} from "@/lib/audio/audioLevel";

export interface AudioChunkTelemetry {
  chunkCount: number;
  totalBytes: number;
  lastChunkBytes: number;
  avgIntervalMs: number;
  signalDetected: boolean;
}

export interface UseAudioCaptureOptions {
  timesliceMs?: number;
  retainChunksForPlayback?: boolean;
  onChunk?: (chunk: Blob) => void;
  onTrackEnded?: (reason: string) => void;
}

export interface StopCaptureSummary {
  chunkCount: number;
  totalBytes: number;
  playbackUrl: string | null;
  mimeType: string | null;
}

const INITIAL_LEVEL: AudioLevelSnapshot = {
  rms: 0,
  peak: 0,
  bands: Array(16).fill(0),
};

const INITIAL_TELEMETRY: AudioChunkTelemetry = {
  chunkCount: 0,
  totalBytes: 0,
  lastChunkBytes: 0,
  avgIntervalMs: 0,
  signalDetected: false,
};

export function useAudioCapture(options: UseAudioCaptureOptions = {}) {
  const {
    timesliceMs = 250,
    retainChunksForPlayback = false,
    onChunk,
    onTrackEnded,
  } = options;

  const [isCapturing, setIsCapturing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [actualMimeType, setActualMimeType] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<CaptureResult["diagnostics"] | null>(null);
  const [sampleRate, setSampleRate] = useState<number | undefined>(undefined);
  const [channels, setChannels] = useState<number | undefined>(undefined);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [level, setLevel] = useState<AudioLevelSnapshot>(INITIAL_LEVEL);
  const [telemetry, setTelemetry] = useState<AudioChunkTelemetry>(INITIAL_TELEMETRY);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const captureRef = useRef<CaptureResult | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const meterRef = useRef<AudioMeterHandle | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const playbackChunksRef = useRef<Blob[]>([]);
  const playbackUrlRef = useRef<string | null>(null);
  const onChunkRef = useRef(onChunk);
  const onTrackEndedRef = useRef(onTrackEnded);
  const stopPromiseRef = useRef<Promise<StopCaptureSummary> | null>(null);

  const statsRef = useRef({
    chunkCount: 0,
    totalBytes: 0,
    lastChunkTimestamp: 0,
    intervalSumMs: 0,
    signalDetected: false,
  });

  useEffect(() => {
    onChunkRef.current = onChunk;
  }, [onChunk]);

  useEffect(() => {
    onTrackEndedRef.current = onTrackEnded;
  }, [onTrackEnded]);

  const clearPlaybackUrl = useCallback(() => {
    if (playbackUrlRef.current) {
      URL.revokeObjectURL(playbackUrlRef.current);
      playbackUrlRef.current = null;
    }
    setPlaybackUrl(null);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cleanupCaptureResources = useCallback(() => {
    stopTimer();
    if (meterRef.current) {
      meterRef.current.stop();
      meterRef.current = null;
    }
    if (captureRef.current) {
      captureRef.current.stop();
      captureRef.current = null;
    }
    recorderRef.current = null;
    setIsCapturing(false);
    setIsPaused(false);
  }, [stopTimer]);

  const pause = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state === "recording") {
      rec.pause();
      setIsPaused(true);
    }
  }, []);

  const resume = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state === "paused") {
      rec.resume();
      setIsPaused(false);
    }
  }, []);

  const stop = useCallback(async (): Promise<StopCaptureSummary> => {
    if (stopPromiseRef.current) {
      return stopPromiseRef.current;
    }

    const promise = (async (): Promise<StopCaptureSummary> => {
      const recorder = recorderRef.current;
      const mimeType = recorder?.mimeType || captureRef.current?.mimeType || null;

      if (recorder && recorder.state !== "inactive") {
        await new Promise<void>((resolve) => {
          const handleStop = () => {
            recorder.removeEventListener("stop", handleStop);
            resolve();
          };
          recorder.addEventListener("stop", handleStop);
          try {
            recorder.stop();
          } catch {
            recorder.removeEventListener("stop", handleStop);
            resolve();
          }
        });
      }

      let nextPlaybackUrl: string | null = null;
      if (retainChunksForPlayback && playbackChunksRef.current.length > 0) {
        const blob = new Blob(playbackChunksRef.current, {
          type: mimeType || "audio/webm",
        });
        clearPlaybackUrl();
        nextPlaybackUrl = URL.createObjectURL(blob);
        playbackUrlRef.current = nextPlaybackUrl;
        setPlaybackUrl(nextPlaybackUrl);
      }

      const summary: StopCaptureSummary = {
        chunkCount: statsRef.current.chunkCount,
        totalBytes: statsRef.current.totalBytes,
        playbackUrl: nextPlaybackUrl,
        mimeType,
      };

      playbackChunksRef.current = [];
      cleanupCaptureResources();
      stopPromiseRef.current = null;
      return summary;
    })();

    stopPromiseRef.current = promise;
    return promise;
  }, [cleanupCaptureResources, clearPlaybackUrl, retainChunksForPlayback]);

  const start = useCallback(
    async (
      mode: CaptureMode,
      overrideOnChunk?: (chunk: Blob) => void
    ): Promise<{
      mimeType: string;
      sampleRate?: number;
      channels?: number;
      diagnostics: CaptureResult["diagnostics"];
    }> => {
      if (overrideOnChunk) {
        onChunkRef.current = overrideOnChunk;
      }

      // Reset previous recording state cleanly
      if (captureRef.current || recorderRef.current) {
        await stop();
      }
      clearPlaybackUrl();
      setError(null);
      setErrorCode(null);
      setElapsedSeconds(0);
      setTelemetry(INITIAL_TELEMETRY);
      setLevel(INITIAL_LEVEL);
      playbackChunksRef.current = [];
      statsRef.current = {
        chunkCount: 0,
        totalBytes: 0,
        lastChunkTimestamp: 0,
        intervalSumMs: 0,
        signalDetected: false,
      };

      let capture: CaptureResult;
      try {
        capture = await startCapture(mode, {
          onTrackEnded: (reason) => {
            onTrackEndedRef.current?.(reason);
          },
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to start audio capture.";
        const code =
          err instanceof AudioCaptureError ? err.code : "CAPTURE_FAILED";
        setError(message);
        setErrorCode(code);
        throw err;
      }

      captureRef.current = capture;

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(capture.stream, {
          mimeType: capture.mimeType,
        });
      } catch (err) {
        capture.stop();
        captureRef.current = null;
        const message =
          err instanceof Error
            ? `MediaRecorder failed to initialize: ${err.message}`
            : "MediaRecorder failed to initialize.";
        setError(message);
        setErrorCode("CAPTURE_FAILED");
        throw new Error(message);
      }

      recorderRef.current = recorder;
      const reportedMimeType = recorder.mimeType || capture.mimeType;

      setActualMimeType(reportedMimeType);
      setDiagnostics(capture.diagnostics);
      setSampleRate(capture.sampleRate);
      setChannels(capture.channels);

      recorder.addEventListener("dataavailable", (event: BlobEvent) => {
        if (!event.data || event.data.size === 0) {
          return;
        }

        const now = performance.now();
        const stats = statsRef.current;
        if (stats.lastChunkTimestamp > 0) {
          stats.intervalSumMs += now - stats.lastChunkTimestamp;
        }
        stats.lastChunkTimestamp = now;
        stats.chunkCount += 1;
        stats.totalBytes += event.data.size;

        if (retainChunksForPlayback) {
          playbackChunksRef.current.push(event.data);
        }

        const avgIntervalMs =
          stats.chunkCount > 1
            ? Math.round(stats.intervalSumMs / (stats.chunkCount - 1))
            : 0;

        setTelemetry({
          chunkCount: stats.chunkCount,
          totalBytes: stats.totalBytes,
          lastChunkBytes: event.data.size,
          avgIntervalMs,
          signalDetected: stats.signalDetected,
        });

        onChunkRef.current?.(event.data);
      });

      recorder.addEventListener("error", () => {
        setError("MediaRecorder encountered an encoding error during capture.");
        setErrorCode("CAPTURE_FAILED");
      });

      meterRef.current = startAudioLevelMeter(capture.stream, (snapshot) => {
        if (snapshot.peak >= 3 && !statsRef.current.signalDetected) {
          statsRef.current.signalDetected = true;
          setTelemetry((prev) => ({ ...prev, signalDetected: true }));
        }
        setLevel(snapshot);
      });

      startedAtRef.current = Date.now();
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }, 500);

      recorder.start(timesliceMs);
      setIsCapturing(true);

      return {
        mimeType: reportedMimeType,
        sampleRate: capture.sampleRate,
        channels: capture.channels,
        diagnostics: capture.diagnostics,
      };
    },
    [clearPlaybackUrl, retainChunksForPlayback, stop, timesliceMs]
  );

  // Unmount cleanup
  useEffect(() => {
    return () => {
      if (playbackUrlRef.current) {
        URL.revokeObjectURL(playbackUrlRef.current);
      }
      stopTimer();
      meterRef.current?.stop();
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore unmount stop errors.
        }
      }
      captureRef.current?.stop();
    };
  }, [stopTimer]);

  return {
    isCapturing,
    isPaused,
    actualMimeType,
    diagnostics,
    sampleRate,
    channels,
    elapsedSeconds,
    level,
    telemetry,
    playbackUrl,
    error,
    errorCode,
    start,
    pause,
    resume,
    stop,
    clearError: () => {
      setError(null);
      setErrorCode(null);
    },
  };
}

import type { RecordingSourceMode } from "../../../shared/contracts/meeting";
import { prepareMixedAudioStream, type MixedExtensionAudio } from "../recording/audio-mixer";
import { startAudioChunkRecorder, type AudioStreamRecorder } from "../recording/audio-stream";
import { captureMicrophoneAudio, type MicrophoneCaptureHandle } from "../recording/microphone-capture";
import { captureTabAudioFromStreamId, type TabCaptureHandle } from "../recording/tab-capture";
import { ExtensionWebSocketClient } from "../services/websocket-client";
import type { ExtensionRuntimeMessage, OffscreenToBackgroundEvent } from "../types/extension";

let tabHandle: TabCaptureHandle | null = null;
let micHandle: MicrophoneCaptureHandle | null = null;
let mixedHandle: MixedExtensionAudio | null = null;
let recorder: AudioStreamRecorder | null = null;
let wsClient: ExtensionWebSocketClient | null = null;

function emitToBackground(event: OffscreenToBackgroundEvent): void {
  void chrome.runtime.sendMessage({
    type: "OFFSCREEN_EVENT",
    event,
  } satisfies ExtensionRuntimeMessage);
}

async function cleanupMediaOnly(): Promise<void> {
  if (recorder) {
    await recorder.stop();
    recorder = null;
  }
  mixedHandle?.stop();
  mixedHandle = null;
  tabHandle?.stop();
  tabHandle = null;
  micHandle?.stop();
  micHandle = null;
}

async function cleanupAll(): Promise<void> {
  await cleanupMediaOnly();
  wsClient?.close();
  wsClient = null;
}

async function handleStart(msg: Extract<ExtensionRuntimeMessage, { type: "OFFSCREEN_START" }>): Promise<void> {
  await cleanupAll();

  try {
    const mode: RecordingSourceMode = msg.sourceMode;

    if (mode === "tab" || mode === "combined") {
      if (!msg.streamId) {
        throw new Error("Tab capture requires a user-gesture streamId from the VOXORA popup.");
      }
      tabHandle = await captureTabAudioFromStreamId(msg.streamId);
    }

    if (mode === "microphone" || mode === "combined") {
      micHandle = await captureMicrophoneAudio();
    }

    mixedHandle = await prepareMixedAudioStream({
      tabStream: tabHandle?.stream ?? null,
      micStream: micHandle?.stream ?? null,
    });

    wsClient = new ExtensionWebSocketClient({
      onStatus: (recordingStatus) => emitToBackground({ type: "OFFSCREEN_STATUS", recordingStatus }),
      onInterim: (segment) => emitToBackground({ type: "OFFSCREEN_INTERIM", segment }),
      onFinal: (segment) => emitToBackground({ type: "OFFSCREEN_FINAL", segment }),
      onActionDetected: (action) => emitToBackground({ type: "OFFSCREEN_ACTION_DETECTED", action }),
      onCompleted: (payload) => {
        emitToBackground({
          type: "OFFSCREEN_COMPLETED",
          notes: payload.notes,
          shareUrl: payload.shareUrl,
        });
        void cleanupAll();
      },
      onSummaryFailed: (message) => {
        emitToBackground({ type: "OFFSCREEN_SUMMARY_FAILED", message });
        void cleanupAll();
      },
      onError: (message, recoverable) => {
        emitToBackground({ type: "OFFSCREEN_ERROR", message, recoverable });
        if (!recoverable) {
          void cleanupAll();
        }
      },
      onChunkSent: (chunkCount) => {
        emitToBackground({ type: "OFFSCREEN_CHUNK_SENT", chunkCount });
      },
    });

    recorder = startAudioChunkRecorder({
      stream: mixedHandle.stream,
      timesliceMs: 250,
      onChunk: (chunk) => wsClient?.sendChunk(chunk),
      onError: (message) => {
        emitToBackground({ type: "OFFSCREEN_ERROR", message, recoverable: false });
        void cleanupAll();
      },
    });

    wsClient.connect({
      wsUrl: msg.wsUrl,
      meetingId: msg.meetingId,
      mimeType: recorder.mimeType,
      sourceMode: msg.sourceMode,
      sampleRate: mixedHandle.sampleRate,
      channels: mixedHandle.channels,
      language: msg.language,
      translationTargetLanguage: msg.translationTargetLanguage,
      platform: msg.platform,
    });

    emitToBackground({
      type: "OFFSCREEN_RECORDING_STARTED",
      mimeType: recorder.mimeType,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await cleanupAll();
    emitToBackground({ type: "OFFSCREEN_ERROR", message, recoverable: false });
  }
}

async function handleStop(): Promise<void> {
  await cleanupMediaOnly();
  wsClient?.finish();
}

chrome.runtime.onMessage.addListener((message: ExtensionRuntimeMessage) => {
  if (message.type === "OFFSCREEN_START") {
    void handleStart(message);
  } else if (message.type === "OFFSCREEN_PAUSE") {
    recorder?.pause();
    wsClient?.pause();
    emitToBackground({ type: "OFFSCREEN_PAUSED" });
  } else if (message.type === "OFFSCREEN_RESUME") {
    recorder?.resume();
    wsClient?.resume();
    emitToBackground({ type: "OFFSCREEN_RESUMED" });
  } else if (message.type === "OFFSCREEN_STOP") {
    void handleStop();
  }
});

emitToBackground({ type: "OFFSCREEN_READY" });

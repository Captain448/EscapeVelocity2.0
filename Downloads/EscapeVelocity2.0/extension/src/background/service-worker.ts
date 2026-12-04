import { ExtensionApiClient } from "../services/api-client";
import {
  getOrCreateAnonymousSessionHeader,
  INITIAL_RECORDING_STATE,
  loadExtensionSettings,
  loadRecordingState,
  saveExtensionSettings,
  saveRecordingState,
} from "../storage/extension-storage";
import type {
  ExtensionRecordingState,
  ExtensionRuntimeMessage,
  OffscreenToBackgroundEvent,
} from "../types/extension";

let stateCache: ExtensionRecordingState | null = null;
let offscreenCreating: Promise<void> | null = null;

async function getState(): Promise<ExtensionRecordingState> {
  if (!stateCache) {
    stateCache = await loadRecordingState();
  }
  return stateCache;
}

async function setState(patch: Partial<ExtensionRecordingState>): Promise<ExtensionRecordingState> {
  const current = await getState();
  const next: ExtensionRecordingState = { ...current, ...patch };
  stateCache = next;
  await saveRecordingState(next);
  broadcastState(next);
  return next;
}

function broadcastState(state: ExtensionRecordingState): void {
  const msg: ExtensionRuntimeMessage = { type: "VOXORA_STATE_BROADCAST", state };
  void chrome.runtime.sendMessage(msg).catch(() => {});
  if (state.tabId !== null) {
    void chrome.tabs.sendMessage(state.tabId, msg).catch(() => {});
  }
}

async function ensureOffscreenDocument(): Promise<void> {
  const offscreenUrl = chrome.runtime.getURL("offscreen.html");
  if ("getContexts" in chrome.runtime) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) return;
  }

  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = chrome.offscreen
    .createDocument({
      url: "offscreen.html",
      reasons: [chrome.offscreen.Reason.USER_MEDIA],
      justification:
        "Capture and stream browser-tab and microphone audio via WebSocket while recording a meeting.",
    })
    .finally(() => {
      offscreenCreating = null;
    });

  await offscreenCreating;
}

async function handlePopupStartCapture(
  msg: Extract<ExtensionRuntimeMessage, { type: "VOXORA_POPUP_START_CAPTURE" }>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const settings = await loadExtensionSettings();
    const anonSessionId = await getOrCreateAnonymousSessionHeader();
    const api = new ExtensionApiClient(settings.apiUrl, anonSessionId);

    const created = await api.createMeeting({
      title: msg.title || "Live Meeting",
      platform: msg.platform,
      sourceMode: msg.sourceMode,
      language: msg.language,
      translationTargetLanguage: msg.translationTargetLanguage,
    });

    await setState({
      ...INITIAL_RECORDING_STATE,
      phase: "connecting",
      meetingId: created.meetingId,
      meetingTitle: created.title,
      platform: msg.platform,
      sourceMode: msg.sourceMode,
      language: msg.language,
      tabId: msg.tabId,
      startedAt: Date.now(),
      recordingStatus: "connecting",
      meetingStatus: "created",
    });

    await ensureOffscreenDocument();

    await chrome.runtime.sendMessage({
      type: "OFFSCREEN_START",
      meetingId: created.meetingId,
      streamId: msg.streamId,
      sourceMode: msg.sourceMode,
      language: msg.language,
      translationTargetLanguage: msg.translationTargetLanguage,
      platform: msg.platform,
      wsUrl: settings.wsUrl,
    } satisfies ExtensionRuntimeMessage);

    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await setState({ phase: "error", error: message });
    return { ok: false, error: message };
  }
}

async function handleOffscreenEvent(event: OffscreenToBackgroundEvent): Promise<void> {
  const current = await getState();
  switch (event.type) {
    case "OFFSCREEN_STATUS":
      await setState({
        recordingStatus: event.recordingStatus,
        ...(event.recordingStatus === "recording"
          ? { phase: "recording", meetingStatus: "recording" }
          : event.recordingStatus === "paused"
            ? { phase: "paused" }
            : event.recordingStatus === "finalizing"
              ? { phase: "finalizing", meetingStatus: "finalizing" }
              : event.recordingStatus === "error"
                ? { phase: "error", meetingStatus: "error" }
                : {}),
      });
      break;

    case "OFFSCREEN_PAUSED":
      await setState({ phase: "paused", recordingStatus: "paused" });
      break;

    case "OFFSCREEN_RESUMED":
      await setState({ phase: "recording", recordingStatus: "recording" });
      break;

    case "OFFSCREEN_CHUNK_SENT":
      await setState({ chunkCount: event.chunkCount });
      break;

    case "OFFSCREEN_INTERIM":
      await setState({ interimSegment: event.segment });
      break;

    case "OFFSCREEN_FINAL": {
      const exists = current.finalSegments.some((s) => s.id === event.segment.id);
      if (exists) {
        await setState({ interimSegment: null });
      } else {
        await setState({
          interimSegment: null,
          finalSegments: [...current.finalSegments, event.segment],
        });
      }
      break;
    }

    case "OFFSCREEN_ACTION_DETECTED": {
      const dup = current.liveActions.some(
        (a) => a.title.toLowerCase() === event.action.title.toLowerCase(),
      );
      if (!dup) {
        await setState({ liveActions: [...current.liveActions, event.action] });
      }
      break;
    }

    case "OFFSCREEN_COMPLETED":
      await setState({
        phase: "completed",
        recordingStatus: "completed",
        meetingStatus: "completed",
        notes: event.notes,
        shareUrl: event.shareUrl,
        interimSegment: null,
      });
      break;

    case "OFFSCREEN_SUMMARY_FAILED":
      await setState({
        phase: "summary_failed",
        meetingStatus: "summary_failed",
        error: event.message,
      });
      break;

    case "OFFSCREEN_ERROR":
      await setState({
        error: event.message,
        ...(!event.recoverable ? { phase: "error", recordingStatus: "error" } : {}),
      });
      break;
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    const current = await getState();
    if (
      current.tabId === tabId &&
      (current.phase === "recording" ||
        current.phase === "paused" ||
        current.phase === "connecting")
    ) {
      await setState({ phase: "finalizing", recordingStatus: "finalizing" });
      await chrome.runtime.sendMessage({ type: "OFFSCREEN_STOP" } satisfies ExtensionRuntimeMessage);
    }
  })();
});

chrome.runtime.onMessage.addListener(
  (message: ExtensionRuntimeMessage, _sender, sendResponse) => {
    if (message.type === "VOXORA_GET_STATE") {
      void getState().then((state) => sendResponse({ state }));
      return true;
    }

    if (message.type === "VOXORA_UPDATE_SETTINGS") {
      void saveExtensionSettings(message.settings).then((settings) => sendResponse({ settings }));
      return true;
    }

    if (message.type === "VOXORA_WIDGET_START_REQUEST") {
      void (async () => {
        // MV3 chrome.tabCapture requires a user gesture on an extension surface (toolbar popup).
        // Attempt chrome.action.openPopup() when supported; otherwise prompt user clearly in widget.
        try {
          if (typeof chrome.action?.openPopup === "function") {
            await chrome.action.openPopup();
            sendResponse({ ok: true, openedPopup: true });
            return;
          }
        } catch {
          // Fall through to awaiting_gesture prompt in widget.
        }
        await setState({
          phase: "awaiting_gesture",
          ...(message.platform ? { platform: message.platform } : {}),
          ...(message.sourceMode ? { sourceMode: message.sourceMode } : {}),
        });
        sendResponse({ ok: true, openedPopup: false });
      })();
      return true;
    }

    if (message.type === "VOXORA_POPUP_START_CAPTURE") {
      void handlePopupStartCapture(message).then(sendResponse);
      return true;
    }

    if (message.type === "VOXORA_PAUSE_RECORDING") {
      void chrome.runtime.sendMessage({ type: "OFFSCREEN_PAUSE" } satisfies ExtensionRuntimeMessage);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "VOXORA_RESUME_RECORDING") {
      void chrome.runtime.sendMessage({ type: "OFFSCREEN_RESUME" } satisfies ExtensionRuntimeMessage);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "VOXORA_STOP_RECORDING") {
      void setState({ phase: "finalizing", recordingStatus: "finalizing" }).then(() =>
        chrome.runtime.sendMessage({ type: "OFFSCREEN_STOP" } satisfies ExtensionRuntimeMessage),
      );
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "VOXORA_RESET_STATE") {
      void setState({ ...INITIAL_RECORDING_STATE }).then((state) => sendResponse({ state }));
      return true;
    }

    if (message.type === "OFFSCREEN_EVENT") {
      void handleOffscreenEvent(message.event);
      return false;
    }

    return false;
  },
);

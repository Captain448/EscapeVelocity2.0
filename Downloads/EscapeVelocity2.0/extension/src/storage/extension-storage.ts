import type { ExtensionRecordingState, ExtensionSettings } from "../types/extension";

const SETTINGS_KEY = "voxora.extension.settings.v1";
const RECORDING_STATE_KEY = "voxora.extension.state.v1";
const ANON_SESSION_KEY = "voxora.extension.anonSessionId.v1";

export const DEFAULT_SETTINGS: ExtensionSettings = {
  apiUrl: "http://localhost:4000",
  wsUrl: "ws://localhost:4000",
  webUrl: "http://localhost:3000",
  sourceMode: "tab",
  language: "en",
  translationTargetLanguage: null,
  consentConfirmed: false,
};

export const INITIAL_RECORDING_STATE: ExtensionRecordingState = {
  phase: "idle",
  meetingId: null,
  meetingTitle: null,
  platform: "google_meet",
  sourceMode: "tab",
  language: "en",
  tabId: null,
  startedAt: null,
  recordingStatus: null,
  meetingStatus: null,
  interimSegment: null,
  finalSegments: [],
  liveActions: [],
  notes: null,
  shareUrl: null,
  error: null,
  chunkCount: 0,
};

export async function loadExtensionSettings(): Promise<ExtensionSettings> {
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = result[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...(stored ?? {}),
  };
}

export async function saveExtensionSettings(
  patch: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await loadExtensionSettings();
  const next: ExtensionSettings = {
    ...current,
    ...patch,
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export async function loadRecordingState(): Promise<ExtensionRecordingState> {
  const result = await chrome.storage.local.get(RECORDING_STATE_KEY);
  const stored = result[RECORDING_STATE_KEY] as ExtensionRecordingState | undefined;
  return stored ? { ...INITIAL_RECORDING_STATE, ...stored } : { ...INITIAL_RECORDING_STATE };
}

export async function saveRecordingState(state: ExtensionRecordingState): Promise<void> {
  await chrome.storage.local.set({ [RECORDING_STATE_KEY]: state });
}

export async function getOrCreateAnonymousSessionHeader(): Promise<string> {
  const result = await chrome.storage.local.get(ANON_SESSION_KEY);
  const existing = result[ANON_SESSION_KEY] as string | undefined;
  if (existing) return existing;
  const generated = crypto.randomUUID();
  await chrome.storage.local.set({ [ANON_SESSION_KEY]: generated });
  return generated;
}

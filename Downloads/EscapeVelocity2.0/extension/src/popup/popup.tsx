import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { MeetingPlatform, RecordingSourceMode } from "../../../shared/contracts/meeting";
import { DEFAULT_SETTINGS, INITIAL_RECORDING_STATE } from "../storage/extension-storage";
import {
  detectMeetingPlatformFromUrl,
  formatPlatformLabel,
  type ExtensionRecordingState,
  type ExtensionRuntimeMessage,
  type ExtensionSettings,
} from "../types/extension";

function PopupApp() {
  const [state, setState] = useState<ExtensionRecordingState>(INITIAL_RECORDING_STATE);
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [tabInfo, setTabInfo] = useState<{ id: number; title: string; platform: MeetingPlatform } | null>(
    null,
  );
  const [meetingTitle, setMeetingTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    void chrome.runtime.sendMessage(
      { type: "VOXORA_GET_STATE" } satisfies ExtensionRuntimeMessage,
      (res?: { state?: ExtensionRecordingState }) => {
        if (res?.state) setState(res.state);
      },
    );

    void chrome.storage.local.get("voxora.extension.settings.v1").then((res) => {
      const stored = res["voxora.extension.settings.v1"] as Partial<ExtensionSettings> | undefined;
      if (stored) setSettings((prev) => ({ ...prev, ...stored }));
    });

    void chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
      const active = tabs[0];
      if (active?.id !== undefined) {
        const detected = detectMeetingPlatformFromUrl(active.url || "") ?? "browser_tab";
        const title = active.title || `${formatPlatformLabel(detected)} Meeting`;
        setTabInfo({ id: active.id, title, platform: detected });
        setMeetingTitle(title);
      }
    });

    const listener = (msg: ExtensionRuntimeMessage) => {
      if (msg.type === "VOXORA_STATE_BROADCAST") {
        setState(msg.state);
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  const updateSettings = (patch: Partial<ExtensionSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    void chrome.runtime.sendMessage({
      type: "VOXORA_UPDATE_SETTINGS",
      settings: patch,
    } satisfies ExtensionRuntimeMessage);
  };

  const handleStart = async () => {
    if (!settings.consentConfirmed) {
      setLocalError("Confirm participant consent before starting recording.");
      return;
    }
    if (!tabInfo) {
      setLocalError("No active browser tab found.");
      return;
    }

    setBusy(true);
    setLocalError(null);

    try {
      let streamId: string | undefined;
      if (settings.sourceMode === "tab" || settings.sourceMode === "combined") {
        // Executed inside user-gesture click handler on extension popup (MV3 compliant)
        streamId = await new Promise<string>((resolve, reject) => {
          chrome.tabCapture.getMediaStreamId({ targetTabId: tabInfo.id }, (id) => {
            if (chrome.runtime.lastError || !id) {
              reject(
                new Error(
                  chrome.runtime.lastError?.message ||
                    "Failed to acquire browser tab audio permission.",
                ),
              );
              return;
            }
            resolve(id);
          });
        });
      }

      const response = (await chrome.runtime.sendMessage({
        type: "VOXORA_POPUP_START_CAPTURE",
        tabId: tabInfo.id,
        streamId,
        title: meetingTitle.trim() || tabInfo.title,
        platform: tabInfo.platform,
        sourceMode: settings.sourceMode,
        language: settings.language,
        translationTargetLanguage: settings.translationTargetLanguage,
      } satisfies ExtensionRuntimeMessage)) as { ok: boolean; error?: string };

      if (!response?.ok) {
        setLocalError(response?.error || "Failed to start VOXORA recording.");
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const isRunning =
    state.phase === "connecting" || state.phase === "recording" || state.phase === "paused";

  return (
    <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: 8,
              background: "linear-gradient(135deg,#6366f1,#8b5cf6)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontWeight: 800,
              fontSize: 13,
            }}
          >
            V
          </span>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>VOXORA</div>
            <div style={{ fontSize: 10, color: "#94a3b8" }}>
              Every Meeting. Understood. Remembered.
            </div>
          </div>
        </div>
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            textTransform: "uppercase",
            padding: "3px 8px",
            borderRadius: 999,
            background: state.phase === "recording" ? "#e11d48" : "#1e293b",
            color: "#f8fafc",
          }}
        >
          {state.phase.replace("_", " ")}
        </span>
      </div>

      {tabInfo && (
        <div style={{ fontSize: 11, color: "#cbd5e1", background: "#1e293b", padding: "7px 9px", borderRadius: 8 }}>
          Active Tab: <strong>{formatPlatformLabel(tabInfo.platform)}</strong>
        </div>
      )}

      {!isRunning && state.phase !== "finalizing" && (
        <>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
            <span>Meeting Title</span>
            <input
              value={meetingTitle}
              onChange={(e) => setMeetingTitle(e.target.value)}
              style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid #334155", background: "#020617", color: "#fff", fontSize: 12 }}
            />
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
              <span>Audio Source</span>
              <select
                value={settings.sourceMode}
                onChange={(e) => updateSettings({ sourceMode: e.target.value as RecordingSourceMode })}
                style={{ padding: "6px", borderRadius: 7, border: "1px solid #334155", background: "#020617", color: "#fff", fontSize: 11 }}
              >
                <option value="tab">Browser Tab</option>
                <option value="microphone">Microphone</option>
                <option value="combined">Combined (Tab + Mic)</option>
              </select>
            </label>

            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
              <span>Language</span>
              <select
                value={settings.language}
                onChange={(e) => updateSettings({ language: e.target.value })}
                style={{ padding: "6px", borderRadius: 7, border: "1px solid #334155", background: "#020617", color: "#fff", fontSize: 11 }}
              >
                <option value="en">English</option>
                <option value="es">Spanish</option>
                <option value="fr">French</option>
                <option value="de">German</option>
                <option value="hi">Hindi</option>
                <option value="ja">Japanese</option>
                <option value="auto">Auto-detect</option>
              </select>
            </label>
          </div>

          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 11, color: "#cbd5e1", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={settings.consentConfirmed}
              onChange={(e) => updateSettings({ consentConfirmed: e.target.checked })}
            />
            <span>I confirm meeting participants consent to recording and transcription.</span>
          </label>

          <button
            type="button"
            disabled={busy || !settings.consentConfirmed}
            onClick={() => void handleStart()}
            style={{
              padding: "9px 12px",
              borderRadius: 9,
              border: "none",
              background: "#6366f1",
              color: "#fff",
              fontWeight: 700,
              fontSize: 12,
              cursor: busy || !settings.consentConfirmed ? "not-allowed" : "pointer",
              opacity: busy || !settings.consentConfirmed ? 0.55 : 1,
            }}
          >
            {busy ? "Starting Capture..." : "Start Recording Meeting"}
          </button>
        </>
      )}

      {isRunning && (
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={() =>
              void chrome.runtime.sendMessage({
                type: state.phase === "paused" ? "VOXORA_RESUME_RECORDING" : "VOXORA_PAUSE_RECORDING",
              } satisfies ExtensionRuntimeMessage)
            }
            style={{ flex: 1, padding: "8px", borderRadius: 8, border: "1px solid #334155", background: "#1e293b", color: "#fff", fontWeight: 600, cursor: "pointer" }}
          >
            {state.phase === "paused" ? "Resume" : "Pause"}
          </button>
          <button
            type="button"
            onClick={() =>
              void chrome.runtime.sendMessage({
                type: "VOXORA_STOP_RECORDING",
              } satisfies ExtensionRuntimeMessage)
            }
            style={{ flex: 1, padding: "8px", borderRadius: 8, border: "none", background: "#e11d48", color: "#fff", fontWeight: 700, cursor: "pointer" }}
          >
            Stop &amp; Summarize
          </button>
        </div>
      )}

      {(localError || state.error) && (
        <div style={{ fontSize: 11, color: "#fecdd3", background: "rgba(225,29,72,0.2)", padding: "7px 9px", borderRadius: 8 }}>
          {localError || state.error}
        </div>
      )}

      {state.finalSegments.length > 0 && (
        <div style={{ maxHeight: 110, overflowY: "auto", background: "#020617", padding: 8, borderRadius: 8, fontSize: 11 }}>
          {state.finalSegments.slice(-4).map((seg) => (
            <div key={seg.id} style={{ marginBottom: 4 }}>
              <strong>{seg.speakerId !== null ? `Speaker ${seg.speakerId + 1}` : "Speaker"}:</strong>{" "}
              {seg.text}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: "flex", gap: 8 }}>
        <a
          href={
            state.meetingId
              ? `${settings.webUrl.replace(/\/+$/, "")}/meetings/${encodeURIComponent(state.meetingId)}`
              : settings.webUrl
          }
          target="_blank"
          rel="noreferrer"
          style={{
            flex: 1,
            textAlign: "center",
            padding: "7px 10px",
            borderRadius: 8,
            background: "#1e293b",
            color: "#e2e8f0",
            textDecoration: "none",
            fontSize: 11,
            fontWeight: 600,
          }}
        >
          {state.meetingId ? "View Meeting" : "Open VOXORA Dashboard"}
        </a>
        {(state.phase === "completed" || state.phase === "error" || state.phase === "summary_failed") && (
          <button
            type="button"
            onClick={() =>
              void chrome.runtime.sendMessage({
                type: "VOXORA_RESET_STATE",
              } satisfies ExtensionRuntimeMessage)
            }
            style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #334155", background: "transparent", color: "#94a3b8", fontSize: 11, cursor: "pointer" }}
          >
            New
          </button>
        )}
      </div>
    </div>
  );
}

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(<PopupApp />);
}

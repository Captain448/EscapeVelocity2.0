import React, { useEffect, useRef, useState } from "react";
import type { MeetingPlatform, RecordingSourceMode } from "../../../shared/contracts/meeting";
import { INITIAL_RECORDING_STATE } from "../storage/extension-storage";
import {
  formatPlatformLabel,
  type ExtensionRecordingState,
  type ExtensionRuntimeMessage,
  type ExtensionSettings,
} from "../types/extension";

interface FloatingWidgetProps {
  platform: MeetingPlatform;
  onClose: () => void;
}

function formatDuration(startedAt: number | null, now: number): string {
  if (!startedAt) return "00:00";
  const total = Math.max(0, Math.floor((now - startedAt) / 1000));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function FloatingWidget({ platform, onClose }: FloatingWidgetProps) {
  const [state, setState] = useState<ExtensionRecordingState>(INITIAL_RECORDING_STATE);
  const [expanded, setExpanded] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [webUrl, setWebUrl] = useState("http://localhost:3000");
  const [sourceMode, setSourceMode] = useState<RecordingSourceMode>("tab");
  const [language, setLanguage] = useState("en");
  const [now, setNow] = useState(() => Date.now());
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );
  const shellRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void chrome.runtime.sendMessage(
      { type: "VOXORA_GET_STATE" } satisfies ExtensionRuntimeMessage,
      (res?: { state?: ExtensionRecordingState }) => {
        if (res?.state) setState(res.state);
      },
    );

    void chrome.storage.local.get("voxora.extension.settings.v1").then((res) => {
      const s = res["voxora.extension.settings.v1"] as Partial<ExtensionSettings> | undefined;
      if (s?.webUrl) setWebUrl(s.webUrl);
      if (s?.sourceMode) setSourceMode(s.sourceMode);
      if (s?.language) setLanguage(s.language);
    });

    const listener = (msg: ExtensionRuntimeMessage) => {
      if (msg.type === "VOXORA_STATE_BROADCAST") {
        setState(msg.state);
        if (msg.state.phase === "awaiting_gesture") {
          setExpanded(true);
        }
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  useEffect(() => {
    if (state.phase !== "recording" && state.phase !== "paused") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state.phase]);

  const onMouseDownBar = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const host = document.getElementById("voxora-floating-host");
    if (!host) return;
    const rect = host.getBoundingClientRect();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pos?.x ?? rect.left,
      origY: pos?.y ?? rect.top,
    };

    const onMove = (moveEvt: MouseEvent) => {
      if (!dragRef.current || !host) return;
      const dx = moveEvt.clientX - dragRef.current.startX;
      const dy = moveEvt.clientY - dragRef.current.startY;
      const nextX = Math.max(8, Math.min(window.innerWidth - 260, dragRef.current.origX + dx));
      const nextY = Math.max(8, Math.min(window.innerHeight - 60, dragRef.current.origY + dy));
      setPos({ x: nextX, y: nextY });
      host.style.left = `${nextX}px`;
      host.style.top = `${nextY}px`;
      host.style.right = "auto";
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleRecordClick = () => {
    void chrome.runtime.sendMessage({
      type: "VOXORA_WIDGET_START_REQUEST",
      title: document.title || `${formatPlatformLabel(platform)} Meeting`,
      platform,
      sourceMode,
    } satisfies ExtensionRuntimeMessage);
  };

  const handlePauseToggle = () => {
    void chrome.runtime.sendMessage({
      type: state.phase === "paused" ? "VOXORA_RESUME_RECORDING" : "VOXORA_PAUSE_RECORDING",
    } satisfies ExtensionRuntimeMessage);
  };

  const handleStop = () => {
    void chrome.runtime.sendMessage({
      type: "VOXORA_STOP_RECORDING",
    } satisfies ExtensionRuntimeMessage);
  };

  const saveSettings = (patch: Partial<ExtensionSettings>) => {
    void chrome.runtime.sendMessage({
      type: "VOXORA_UPDATE_SETTINGS",
      settings: patch,
    } satisfies ExtensionRuntimeMessage);
  };

  const isActive = state.phase === "recording" || state.phase === "paused" || state.phase === "connecting";

  return (
    <div ref={shellRef} className="vx-shell" role="region" aria-label="VOXORA Meeting Companion">
      <div className="vx-bar" onMouseDown={onMouseDownBar}>
        <div className="vx-brand">
          <span className="vx-logo">V</span>
          <span>VOXORA</span>
          {state.phase === "recording" && <span className="vx-dot vx-dot-pulse" title="Recording active" />}
        </div>

        <div className="vx-actions">
          {!isActive && state.phase !== "finalizing" && (
            <button type="button" className="vx-rec-btn" onClick={handleRecordClick}>
              <span className="vx-dot" />
              <span>Record</span>
            </button>
          )}
          {(state.phase === "recording" || state.phase === "paused") && (
            <>
              <button type="button" className="vx-sec-btn" onClick={handlePauseToggle}>
                {state.phase === "paused" ? "Resume" : "Pause"}
              </button>
              <button type="button" className="vx-stop-btn" onClick={handleStop}>
                Stop
              </button>
            </>
          )}
          {state.phase === "connecting" && <span style={{ fontSize: 11, color: "#a5b4fc" }}>Connecting...</span>}
          {state.phase === "finalizing" && <span style={{ fontSize: 11, color: "#fcd34d" }}>Saving...</span>}

          <button
            type="button"
            className="vx-icon-btn"
            title={expanded ? "Minimize" : "Expand"}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "▾" : "▸"}
          </button>
          <button
            type="button"
            className="vx-icon-btn"
            title="Settings"
            onClick={() => {
              setExpanded(true);
              setShowSettings((v) => !v);
            }}
          >
            ⚙
          </button>
          <button type="button" className="vx-icon-btn" title="Close widget" onClick={onClose}>
            ✕
          </button>
        </div>
      </div>

      {expanded && (
        <div className="vx-panel">
          <div className="vx-status-row">
            <span>
              {formatPlatformLabel(platform)} • <strong>{state.phase.replace("_", " ")}</strong>
            </span>
            <span style={{ fontFamily: "monospace" }}>
              {formatDuration(state.startedAt, now)}
            </span>
          </div>

          {state.phase === "awaiting_gesture" && (
            <div className="vx-notice">
              Click the <strong>VOXORA</strong> icon in your Chrome toolbar to confirm tab audio capture permission for this meeting.
            </div>
          )}

          {state.error && <div className="vx-error">{state.error}</div>}

          {showSettings && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label className="vx-field">
                <span>Audio Source</span>
                <select
                  className="vx-select"
                  value={sourceMode}
                  onChange={(e) => {
                    const next = e.target.value as RecordingSourceMode;
                    setSourceMode(next);
                    saveSettings({ sourceMode: next });
                  }}
                >
                  <option value="tab">Browser Tab Audio</option>
                  <option value="microphone">Microphone Only</option>
                  <option value="combined">Combined (Tab + Mic)</option>
                </select>
              </label>
              <label className="vx-field">
                <span>Transcription Language</span>
                <select
                  className="vx-select"
                  value={language}
                  onChange={(e) => {
                    setLanguage(e.target.value);
                    saveSettings({ language: e.target.value });
                  }}
                >
                  <option value="en">English (en)</option>
                  <option value="es">Spanish (es)</option>
                  <option value="fr">French (fr)</option>
                  <option value="de">German (de)</option>
                  <option value="hi">Hindi (hi)</option>
                  <option value="ja">Japanese (ja)</option>
                  <option value="auto">Auto-detect</option>
                </select>
              </label>
            </div>
          )}

          {(state.finalSegments.length > 0 || state.interimSegment) && (
            <div className="vx-transcript">
              {state.finalSegments.slice(-6).map((seg) => (
                <div key={seg.id} className="vx-line">
                  <strong>
                    {seg.speakerId !== null ? `Speaker ${seg.speakerId + 1}` : "Speaker"}:
                  </strong>{" "}
                  {seg.text}
                </div>
              ))}
              {state.interimSegment && (
                <div className="vx-interim">{state.interimSegment.text}</div>
              )}
            </div>
          )}

          {state.liveActions.length > 0 && (
            <div className="vx-notice">
              <strong>Detected tasks ({state.liveActions.length}):</strong>{" "}
              {state.liveActions[state.liveActions.length - 1].title}
            </div>
          )}

          {state.meetingId && (
            <a
              className="vx-link"
              href={`${webUrl.replace(/\/+$/, "")}/meetings/${encodeURIComponent(state.meetingId)}`}
              target="_blank"
              rel="noreferrer"
            >
              Open Meeting in VOXORA Dashboard
            </a>
          )}
        </div>
      )}
    </div>
  );
}

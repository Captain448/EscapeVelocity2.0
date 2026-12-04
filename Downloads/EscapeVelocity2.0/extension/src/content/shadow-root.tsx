import React from "react";
import { createRoot, type Root } from "react-dom/client";

const WIDGET_STYLES = `
  :host {
    all: initial;
    position: fixed;
    top: 16px;
    right: 16px;
    z-index: 2147483647;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  .vx-shell {
    background: rgba(15, 23, 42, 0.94);
    color: #f8fafc;
    border: 1px solid rgba(148, 163, 184, 0.25);
    border-radius: 14px;
    box-shadow: 0 14px 36px rgba(2, 6, 23, 0.45);
    backdrop-filter: blur(12px);
    min-width: 248px;
    max-width: 360px;
    overflow: hidden;
  }
  .vx-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    cursor: grab;
    user-select: none;
  }
  .vx-bar:active { cursor: grabbing; }
  .vx-brand {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-weight: 700;
    font-size: 12px;
    letter-spacing: 0.04em;
  }
  .vx-logo {
    width: 22px;
    height: 22px;
    border-radius: 7px;
    background: linear-gradient(135deg, #6366f1, #8b5cf6);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 11px;
    color: #fff;
  }
  .vx-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  button {
    font-family: inherit;
    border: none;
    cursor: pointer;
    border-radius: 8px;
    transition: opacity 0.15s, background 0.15s;
  }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .vx-rec-btn {
    background: #ef4444;
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    padding: 5px 10px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .vx-rec-btn:hover { background: #dc2626; }
  .vx-stop-btn {
    background: #e11d48;
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    padding: 5px 9px;
  }
  .vx-sec-btn {
    background: rgba(255,255,255,0.1);
    color: #e2e8f0;
    font-size: 11px;
    font-weight: 600;
    padding: 5px 7px;
  }
  .vx-sec-btn:hover { background: rgba(255,255,255,0.18); }
  .vx-icon-btn {
    background: transparent;
    color: #94a3b8;
    font-size: 13px;
    padding: 3px 6px;
    line-height: 1;
  }
  .vx-icon-btn:hover { color: #f8fafc; background: rgba(255,255,255,0.08); }
  .vx-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: #fff;
    display: inline-block;
  }
  .vx-dot-pulse {
    background: #f43f5e;
    animation: vxPulse 1.1s infinite ease-in-out;
  }
  @keyframes vxPulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.45; transform: scale(0.85); }
  }
  .vx-panel {
    border-top: 1px solid rgba(148, 163, 184, 0.18);
    padding: 10px;
    font-size: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .vx-status-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: #cbd5e1;
  }
  .vx-transcript {
    max-height: 150px;
    overflow-y: auto;
    background: rgba(2, 6, 23, 0.5);
    border-radius: 8px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .vx-line { font-size: 11px; line-height: 1.4; color: #e2e8f0; }
  .vx-interim { font-size: 11px; line-height: 1.4; color: #a5b4fc; font-style: italic; }
  .vx-notice {
    background: rgba(99, 102, 241, 0.18);
    border: 1px solid rgba(129, 140, 248, 0.35);
    border-radius: 8px;
    padding: 7px 9px;
    font-size: 11px;
    line-height: 1.4;
    color: #e0e7ff;
  }
  .vx-error {
    background: rgba(225, 29, 72, 0.2);
    border: 1px solid rgba(251, 113, 133, 0.4);
    border-radius: 8px;
    padding: 7px 9px;
    font-size: 11px;
    color: #fecdd3;
  }
  .vx-field { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: #cbd5e1; }
  .vx-select, .vx-input {
    background: rgba(2, 6, 23, 0.7);
    color: #f8fafc;
    border: 1px solid rgba(148, 163, 184, 0.3);
    border-radius: 7px;
    padding: 5px 7px;
    font-size: 11px;
  }
  .vx-link {
    display: inline-block;
    text-align: center;
    background: #6366f1;
    color: #fff;
    text-decoration: none;
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 11px;
    font-weight: 600;
  }
  .vx-link:hover { background: #4f46e5; }
`;

export function mountShadowWidget(renderNode: React.ReactElement): () => void {
  const existing = document.getElementById("voxora-floating-host");
  if (existing) existing.remove();

  const host = document.createElement("div");
  host.id = "voxora-floating-host";
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = WIDGET_STYLES;
  shadow.appendChild(style);

  const container = document.createElement("div");
  shadow.appendChild(container);

  const root: Root = createRoot(container);
  root.render(renderNode);

  return () => {
    root.unmount();
    host.remove();
  };
}

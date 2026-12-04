"use client";

import { useSyncExternalStore } from "react";
import { AlertTriangleIcon } from "@/components/Icons";

interface BrowserWarningState {
  isSupportedBrowser: boolean;
  isSecureContext: boolean;
  hasDisplayMedia: boolean;
  hasUserMedia: boolean;
}

const subscribeNoop = () => () => {};
let cachedCheck: BrowserWarningState | null = null;

function getBrowserWarningSnapshot(): BrowserWarningState | null {
  if (cachedCheck) return cachedCheck;
  const ua = navigator.userAgent;
  const isChromiumDesktop =
    (/Chrome\//.test(ua) || /Edg\//.test(ua)) && !/Mobile|Android/i.test(ua);
  cachedCheck = {
    isSupportedBrowser: isChromiumDesktop,
    isSecureContext: window.isSecureContext,
    hasDisplayMedia: Boolean(navigator.mediaDevices?.getDisplayMedia),
    hasUserMedia: Boolean(navigator.mediaDevices?.getUserMedia),
  };
  return cachedCheck;
}

export function BrowserSupportBanner() {
  const info = useSyncExternalStore(
    subscribeNoop,
    getBrowserWarningSnapshot,
    () => null
  );

  if (!info) return null;

  const warnings: string[] = [];
  if (!info.isSecureContext) {
    warnings.push(
      "This page is not running in a secure context (HTTPS or localhost). Browser audio capture requires HTTPS in production or localhost during development."
    );
  }
  if (!info.hasDisplayMedia || !info.hasUserMedia) {
    warnings.push(
      "Required media capture APIs (getDisplayMedia / getUserMedia) are unavailable in this browser."
    );
  } else if (!info.isSupportedBrowser) {
    warnings.push(
      "Vinxa is tested and supported on desktop Chrome and Microsoft Edge. Tab audio capture may be unavailable or limited in other browsers."
    );
  }

  if (warnings.length === 0) return null;

  return (
    <div
      role="alert"
      className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <AlertTriangleIcon className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
      <div className="space-y-1">
        <p className="font-semibold">Browser Environment Warning</p>
        {warnings.map((w, idx) => (
          <p key={idx} className="text-xs leading-relaxed opacity-90">
            {w}
          </p>
        ))}
      </div>
    </div>
  );
}

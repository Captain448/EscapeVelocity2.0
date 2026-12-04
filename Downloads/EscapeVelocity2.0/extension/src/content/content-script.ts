import React from "react";
import { detectMeetingPlatformFromUrl } from "../types/extension";
import { FloatingWidget } from "./floating-widget";
import { mountShadowWidget } from "./shadow-root";

const platform = detectMeetingPlatformFromUrl(window.location.href);

if (platform) {
  let unmount: (() => void) | null = null;
  unmount = mountShadowWidget(
    React.createElement(FloatingWidget, {
      platform,
      onClose: () => {
        unmount?.();
        unmount = null;
      },
    }),
  );
}

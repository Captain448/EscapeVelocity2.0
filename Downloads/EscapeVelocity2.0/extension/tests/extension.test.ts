import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { normalizeWsEndpoint } from "../src/services/websocket-client";
import { detectMeetingPlatformFromUrl, formatPlatformLabel } from "../src/types/extension";

describe("VOXORA Chrome Extension (Phase 1B)", () => {
  it("detects supported meeting platforms and ignores unrelated websites", () => {
    assert.equal(detectMeetingPlatformFromUrl("https://meet.google.com/abc-defg-hij"), "google_meet");
    assert.equal(detectMeetingPlatformFromUrl("https://us05web.zoom.us/wc/12345/join"), "zoom_web");
    assert.equal(detectMeetingPlatformFromUrl("https://teams.microsoft.com/l/meetup-join/123"), "teams_web");
    assert.equal(detectMeetingPlatformFromUrl("https://teams.live.com/meet/123"), "teams_web");
    assert.equal(detectMeetingPlatformFromUrl("https://example.com/news"), null);
    assert.equal(detectMeetingPlatformFromUrl("not-a-url"), null);
    assert.equal(formatPlatformLabel("google_meet"), "Google Meet");
  });

  it("normalizes WebSocket endpoint paths cleanly", () => {
    assert.equal(normalizeWsEndpoint("ws://localhost:4000"), "ws://localhost:4000/ws");
    assert.equal(normalizeWsEndpoint("ws://localhost:4000/"), "ws://localhost:4000/ws");
    assert.equal(normalizeWsEndpoint("wss://api.voxora.app/ws"), "wss://api.voxora.app/ws");
  });

  it("uses minimal Manifest V3 permissions without <all_urls> host permissions", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "..", "manifest.json"), "utf8"),
    ) as {
      manifest_version: number;
      permissions: string[];
      host_permissions: string[];
      content_scripts: Array<{ matches: string[] }>;
    };

    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["tabCapture", "offscreen", "storage", "activeTab"]);
    assert.equal(manifest.host_permissions.includes("<all_urls>"), false);
    assert.equal(manifest.content_scripts[0].matches.includes("<all_urls>"), false);
  });
});

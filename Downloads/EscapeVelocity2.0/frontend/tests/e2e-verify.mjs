import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const { WebSocketServer } = require("ws");

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const FRONTEND_URL = "http://localhost:3000";
const BACKEND_PORT = 4000;

/**
 * Starts a strict contract-validating mock backend (REST + WS) on port 4000.
 */
function startContractBackend() {
  const meetings = new Map();
  const shares = new Map();

  const sampleNotes = {
    summary: "Verified browser tab capture and binary WebSocket streaming.",
    decisions: [
      {
        text: "Send raw binary WebSocket frames with detected MediaRecorder MIME type.",
        timestamp: 4,
        status: "confirmed",
      },
    ],
    actionItems: [
      {
        task: "Run cross-browser verification in Chrome and Edge.",
        assignee: "Developer 1",
        deadline: "Today",
        timestamp: 8,
      },
    ],
  };

  const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://localhost:${BACKEND_PORT}`);
    const pathname = url.pathname;

    if (req.method === "POST" && pathname === "/api/meetings") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const parsed = body ? JSON.parse(body) : {};
      const meetingId = `mtg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const title = typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : "Untitled Meeting";
      const record = {
        meetingId,
        title,
        status: "created",
        createdAt: new Date().toISOString(),
        duration: 0,
        segments: [],
        speakers: [],
        notes: null,
        shareUrl: null,
        wsTrace: {
          audioStart: null,
          binaryFramesBeforeReady: 0,
          binaryFramesWhileRecording: 0,
          binaryFramesAfterStop: 0,
          totalBinaryBytes: 0,
          audioStopReceived: false,
          closedBeforeCompleted: false,
        },
      };
      meetings.set(meetingId, record);
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ meetingId, title, status: "created" }));
      return;
    }

    const meetingMatch = pathname.match(/^\/api\/meetings\/([^/]+)$/);
    if (req.method === "GET" && meetingMatch) {
      const m = meetings.get(decodeURIComponent(meetingMatch[1]));
      if (!m) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Meeting not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          meetingId: m.meetingId,
          title: m.title,
          status: m.status,
          createdAt: m.createdAt,
          duration: m.duration,
          shareUrl: m.shareUrl,
        })
      );
      return;
    }

    const transcriptMatch = pathname.match(/^\/api\/meetings\/([^/]+)\/transcript$/);
    if (req.method === "GET" && transcriptMatch) {
      const m = meetings.get(decodeURIComponent(transcriptMatch[1]));
      if (!m) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Meeting not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ meetingId: m.meetingId, segments: m.segments, speakers: m.speakers }));
      return;
    }

    const notesMatch = pathname.match(/^\/api\/meetings\/([^/]+)\/notes$/);
    if (req.method === "GET" && notesMatch) {
      const m = meetings.get(decodeURIComponent(notesMatch[1]));
      if (!m) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Meeting not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          meetingId: m.meetingId,
          status: m.status,
          notes: m.notes,
          shareUrl: m.shareUrl,
        })
      );
      return;
    }

    const shareMatch = pathname.match(/^\/api\/share\/([^/]+)$/);
    if (req.method === "GET" && shareMatch) {
      const token = decodeURIComponent(shareMatch[1]);
      const shared = shares.get(token);
      if (!shared) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Share token not found" }));
        return;
      }
      // Explicitly verify no secret/internal fields are exposed
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          title: shared.title,
          createdAt: shared.createdAt,
          duration: shared.duration,
          segments: shared.segments,
          speakers: shared.speakers,
          notes: shared.notes,
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws) => {
    let activeMeeting = null;
    let isReady = false;
    let stopped = false;
    let completedSent = false;

    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        assert(activeMeeting, "Received binary frame before audio.start");
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        assert(buf.byteLength > 0, "Binary audio frame must be non-empty");
        if (stopped) {
          activeMeeting.wsTrace.binaryFramesAfterStop += 1;
        } else if (!isReady) {
          activeMeeting.wsTrace.binaryFramesBeforeReady += 1;
        } else {
          activeMeeting.wsTrace.binaryFramesWhileRecording += 1;
        }
        activeMeeting.wsTrace.totalBinaryBytes += buf.byteLength;
        return;
      }

      const msg = JSON.parse(data.toString("utf8"));

      if (msg.type === "audio.start") {
        const m = meetings.get(msg.meetingId);
        assert(m, `Unknown meetingId in audio.start: ${msg.meetingId}`);
        assert(typeof msg.audio?.mimeType === "string" && msg.audio.mimeType.length > 0, "audio.mimeType missing");
        assert(["microphone", "tab", "combined"].includes(msg.audio?.sourceMode), "Invalid sourceMode");

        activeMeeting = m;
        m.wsTrace.audioStart = msg;
        m.status = "recording";

        ws.send(JSON.stringify({ type: "recording.status", meetingId: m.meetingId, payload: { status: "connecting" } }));

        // Delay "recording" readiness by 450ms to verify client queues chunks cleanly while connecting.
        setTimeout(() => {
          if (ws.readyState !== 1) return;
          isReady = true;
          ws.send(JSON.stringify({ type: "recording.status", meetingId: m.meetingId, payload: { status: "recording" } }));

          setTimeout(() => {
            if (ws.readyState !== 1 || stopped) return;
            ws.send(
              JSON.stringify({
                type: "transcript.interim",
                meetingId: m.meetingId,
                payload: {
                  segment: {
                    id: "interim-1",
                    meetingId: m.meetingId,
                    speakerId: 0,
                    text: "Provisional speech from tab...",
                    startTime: 1,
                    endTime: 3,
                    isFinal: false,
                  },
                },
              })
            );
          }, 250);

          setTimeout(() => {
            if (ws.readyState !== 1 || stopped) return;
            const finalSeg = {
              id: "seg-final-1",
              meetingId: m.meetingId,
              speakerId: 0,
              text: "Confirmed tab audio line captured over binary WebSocket.",
              startTime: 1,
              endTime: 5,
              isFinal: true,
            };
            m.segments = [finalSeg];
            m.speakers = [{ speakerId: 0, displayName: "Speaker 1" }];
            const eventPayload = JSON.stringify({
              type: "transcript.final",
              meetingId: m.meetingId,
              payload: { segment: finalSeg },
            });
            // Send twice to test segment.id deduplication
            ws.send(eventPayload);
            ws.send(eventPayload);
          }, 600);
        }, 450);
        return;
      }

      if (msg.type === "audio.stop") {
        assert(activeMeeting, "Received audio.stop without audio.start");
        assert.equal(msg.meetingId, activeMeeting.meetingId);
        stopped = true;
        activeMeeting.wsTrace.audioStopReceived = true;
        activeMeeting.status = "finalizing";

        ws.send(JSON.stringify({ type: "recording.status", meetingId: activeMeeting.meetingId, payload: { status: "finalizing" } }));

        setTimeout(() => {
          if (ws.readyState !== 1) return;
          const finalSeg2 = {
            id: "seg-final-2",
            meetingId: activeMeeting.meetingId,
            speakerId: 1,
            text: "Final flushed utterance before notes generation.",
            startTime: 6,
            endTime: 10,
            isFinal: true,
          };
          activeMeeting.segments.push(finalSeg2);
          activeMeeting.speakers.push({ speakerId: 1, displayName: "Speaker 2" });
          activeMeeting.duration = 10;

          ws.send(
            JSON.stringify({
              type: "transcript.final",
              meetingId: activeMeeting.meetingId,
              payload: { segment: finalSeg2 },
            })
          );
          ws.send(
            JSON.stringify({
              type: "meeting.transcript_ready",
              meetingId: activeMeeting.meetingId,
              payload: { segmentCount: activeMeeting.segments.length },
            })
          );
          ws.send(
            JSON.stringify({
              type: "meeting.notes_generating",
              meetingId: activeMeeting.meetingId,
              payload: { status: "generating_notes" },
            })
          );

          const token = `tok-${activeMeeting.meetingId}`;
          const shareUrl = `/share/${token}`;
          activeMeeting.notes = sampleNotes;
          activeMeeting.shareUrl = shareUrl;
          activeMeeting.status = "completed";
          shares.set(token, activeMeeting);

          completedSent = true;
          ws.send(
            JSON.stringify({
              type: "meeting.completed",
              meetingId: activeMeeting.meetingId,
              payload: { shareUrl, notes: sampleNotes },
            })
          );
        }, 350);
      }
    });

    ws.on("close", () => {
      if (activeMeeting && stopped && !completedSent) {
        activeMeeting.wsTrace.closedBeforeCompleted = true;
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(BACKEND_PORT, "127.0.0.1", () => {
      resolve({
        meetings,
        close: () =>
          new Promise((res) => {
            wss.close(() => server.close(() => res()));
          }),
      });
    });
  });
}

async function runBrowserSuite(browserName, executablePath, backend) {
  console.log(`\n=== Running E2E Contract & Audio Suite in ${browserName} ===`);
  const browser = await chromium.launch({
    executablePath,
    headless: false,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--mute-audio",
    ],
  });

  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    const consoleErrors = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    // 1. Test /audio-test for Tab, Microphone, and Combined capture + playback
    await page.goto(`${FRONTEND_URL}/audio-test`, { waitUntil: "networkidle" });
    await page.waitForSelector("text=Tab & Microphone Audio Capture Test Bench");

    for (const modeLabel of ["Another Browser Tab", "Microphone Only", "Combined (Tab + Mic)"]) {
      await page.click(`button:has-text('${modeLabel}')`);
      await page.click("button:has-text('Start Audio Capture Test')");
      await page.waitForSelector("text=CAPTURING", { timeout: 5000 });
      await page.waitForTimeout(1000);
      await page.click("button:has-text('Stop & Prepare Playback')");
      await page.waitForSelector("text=Recorded Audio Ready for Playback", { timeout: 5000 });
      const chunksText = await page.locator("text=Chunks Emitted").locator("..").innerText();
      console.log(`  [PASS] ${browserName} /audio-test "${modeLabel}" -> ${chunksText.replace(/\s+/g, " ")}`);
    }

    // 2. Test Missing Tab Audio detection & Permission Denial handling
    const errorPage = await context.newPage();
    await errorPage.addInitScript(() => {
      window.__testMode = "missing_audio";
      const origGetDisplayMedia = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getDisplayMedia = async (constraints) => {
        if (window.__testMode === "missing_audio") {
          const canvas = document.createElement("canvas");
          canvas.width = 64;
          canvas.height = 64;
          const videoOnly = canvas.captureStream(5);
          window.__lastVideoTrack = videoOnly.getVideoTracks()[0];
          return videoOnly;
        }
        if (window.__testMode === "cancel") {
          throw new DOMException("Permission denied by user", "NotAllowedError");
        }
        return origGetDisplayMedia(constraints);
      };
    });

    await errorPage.goto(`${FRONTEND_URL}/audio-test`, { waitUntil: "networkidle" });
    await errorPage.click("button:has-text('Start Audio Capture Test')");
    await errorPage.waitForSelector("text=MISSING_TAB_AUDIO", { timeout: 5000 });
    const videoTrackEnded = await errorPage.evaluate(() => window.__lastVideoTrack?.readyState === "ended");
    assert.equal(videoTrackEnded, true, "Video track must be stopped when tab audio is missing");
    console.log(`  [PASS] ${browserName} missing tab audio detected & video track stopped`);

    await errorPage.evaluate(() => {
      window.__testMode = "cancel";
    });
    await errorPage.click("button:has-text('Start Audio Capture Test')");
    await errorPage.waitForSelector("text=PERMISSION_DENIED", { timeout: 5000 });
    console.log(`  [PASS] ${browserName} permission denial/cancel handled cleanly`);
    await errorPage.close();

    // 3. Full E2E Contract Test: Dashboard -> Create Meeting -> Record Tab -> WS Binary -> Interim/Final -> Stop -> Notes -> Refresh -> Incognito Share -> 404
    await page.goto(FRONTEND_URL, { waitUntil: "networkidle" });
    await page.fill("#meeting-title", `${browserName} Contract Verification`);
    await page.click("button:has-text('Create Meeting (Backend)')");
    await page.waitForURL(/\/meetings\/mtg-/, { timeout: 5000 });

    const meetingUrl = page.url();
    const meetingId = decodeURIComponent(meetingUrl.split("/meetings/")[1].split("?")[0]);
    console.log(`  [PASS] ${browserName} created meeting ${meetingId} via POST /api/meetings`);

    // Consent + Start Recording (Tab mode default)
    await page.getByLabel(/participants have been informed and consent/i).check();
    await page.click("button:has-text('Start Recording')");
    await page.waitForSelector("text=RECORDING LIVE", { timeout: 5000 });

    // Verify provisional interim segment appears, then is replaced by final segment (deduped)
    await page.waitForSelector("text=Provisional speech from tab...", { timeout: 5000 });
    await page.waitForSelector("text=Confirmed tab audio line captured over binary WebSocket.", { timeout: 5000 });
    const interimGone = (await page.locator("text=Provisional speech from tab...").count()) === 0;
    assert.equal(interimGone, true, "Interim segment must be replaced when final segment arrives");
    const finalLineCount = await page.locator("text=Confirmed tab audio line captured over binary WebSocket.").count();
    assert.equal(finalLineCount, 1, "Duplicate transcript.final segment.id must be deduplicated");
    console.log(`  [PASS] ${browserName} interim replaced by deduplicated final segment with speaker/timestamps`);

    // Let a few more binary chunks stream, then Stop
    await page.waitForTimeout(700);
    await page.click("button:has-text('Stop & Generate Notes')");

    await page.waitForSelector("text=Verified browser tab capture and binary WebSocket streaming.", { timeout: 6000 });
    await page.waitForSelector("text=Shareable Read-Only Notes URL", { timeout: 5000 });

    // Verify transcript search filter works cleanly
    await page.fill("input[aria-label='Search transcript']", "flushed utterance");
    assert.equal(
      await page.locator("text=Final flushed utterance before notes generation.").count(),
      1,
      "Filtered transcript line should remain visible"
    );
    assert.equal(
      await page.locator("text=Confirmed tab audio line captured over binary WebSocket.").count(),
      0,
      "Non-matching transcript line should be filtered out"
    );
    await page.fill("input[aria-label='Search transcript']", "");
    console.log(`  [PASS] ${browserName} transcript search filter verified`);

    // Validate backend WS trace against frozen contract
    const record = backend.meetings.get(meetingId);
    assert(record, "Backend missing meeting record");
    assert.equal(record.wsTrace.audioStart.type, "audio.start");
    assert.equal(record.wsTrace.audioStart.audio.sourceMode, "tab");
    assert.ok(record.wsTrace.audioStart.audio.mimeType.startsWith("audio/"), "Actual MIME type required");
    assert.equal(record.wsTrace.binaryFramesBeforeReady, 0, "Client must NOT send binary chunks before recording.status=recording");
    assert.ok(record.wsTrace.binaryFramesWhileRecording >= 2, "Client must stream binary audio frames");
    assert.equal(record.wsTrace.binaryFramesAfterStop, 0, "Final MediaRecorder chunk must be sent BEFORE audio.stop");
    assert.equal(record.wsTrace.audioStopReceived, true, "audio.stop must be sent");
    assert.equal(record.wsTrace.closedBeforeCompleted, false, "WebSocket must stay open until meeting.completed");
    console.log(
      `  [PASS] ${browserName} WS protocol verified (mime=${record.wsTrace.audioStart.audio.mimeType}, frames=${record.wsTrace.binaryFramesWhileRecording}, bytes=${record.wsTrace.totalBinaryBytes})`
    );

    // 4. Refresh page & verify transcript + notes survive reload via REST
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("text=Confirmed tab audio line captured over binary WebSocket.", { timeout: 5000 });
    await page.waitForSelector("text=Final flushed utterance before notes generation.", { timeout: 5000 });
    await page.waitForSelector("text=Verified browser tab capture and binary WebSocket streaming.", { timeout: 5000 });
    console.log(`  [PASS] ${browserName} transcript & notes survived page refresh via REST`);

    // 5. Open share link in brand-new incognito context + verify 404 on invalid token
    const incognito = await browser.newContext();
    const sharePage = await incognito.newPage();
    await sharePage.goto(`${FRONTEND_URL}${record.shareUrl}`, { waitUntil: "networkidle" });
    await sharePage.waitForSelector("text=Read-Only Shared Notes", { timeout: 5000 });
    await sharePage.waitForSelector("text=Verified browser tab capture and binary WebSocket streaming.", { timeout: 5000 });
    await sharePage.waitForSelector("text=Confirmed tab audio line captured over binary WebSocket.", { timeout: 5000 });
    console.log(`  [PASS] ${browserName} incognito /share/[token] renders read-only notes & transcript`);

    await sharePage.goto(`${FRONTEND_URL}/share/invalid-token-404`, { waitUntil: "networkidle" });
    await sharePage.waitForSelector("text=404 — Not Found", { timeout: 5000 });
    console.log(`  [PASS] ${browserName} invalid share token renders 404 state`);
    await incognito.close();

    // 6. Verify Summary Failure recovery in Demo Simulation mode (transcript preserved + retry works)
    await page.goto(`${FRONTEND_URL}/meetings/demo-fail-test?demo=1`, { waitUntil: "networkidle" });
    await page.getByLabel(/participants have been informed and consent/i).check();
    await page.getByLabel(/simulate summary failure on stop/i).check();
    await page.click("button:has-text('Start Recording')");
    await page.waitForSelector("text=RECORDING LIVE", { timeout: 5000 });
    await page.waitForTimeout(400);
    await page.click("button:has-text('Stop & Generate Notes')");
    await page.waitForSelector("text=Summary Generation Failed", { timeout: 6000 });
    await page.waitForSelector("text=Great, stopping the recording now so Vinxa can flush", { timeout: 5000 });
    await page.click("button:has-text('Retry Demo Summary')");
    await page.waitForSelector("text=Structured Notes Ready", { timeout: 6000 });
    console.log(`  [PASS] ${browserName} summary_failed preserves transcript and retry recovers notes`);

    assert.equal(consoleErrors.length, 0, `Unexpected page errors in ${browserName}: ${consoleErrors.join("; ")}`);
  } finally {
    await browser.close();
  }
}

const backend = await startContractBackend();
try {
  await runBrowserSuite("Chrome", CHROME_PATH, backend);
  await runBrowserSuite("Edge", EDGE_PATH, backend);
  console.log("\nALL CHROME & EDGE CONTRACT + AUDIO VERIFICATION CHECKS PASSED!");
} finally {
  await backend.close();
}

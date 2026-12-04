import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createRequire } from "node:module";
import { setGeminiClientForTesting } from "../src/ai";
import { setSupabaseClientForTesting } from "../src/database";
import { startServer } from "../src/server";
import type {
  ProviderSessionState,
  TranscriptionProvider,
  TranscriptionSession,
  TranscriptionSessionEvents,
} from "../src/transcription/deepgram.service";
import { InMemorySupabaseMock } from "../tests/helpers/mockSupabase";

const require = createRequire(import.meta.url);
const { chromium } = require(path.resolve(
  __dirname,
  "..",
  "..",
  "frontend",
  "node_modules",
  "playwright-core",
));

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const FRONTEND_URL = "http://localhost:3000";

class E2EMockTranscriptionSession implements TranscriptionSession {
  public readonly chunks: Buffer[] = [];
  private state: ProviderSessionState = "connecting";
  private readonly meetingId: string;
  private readonly handlers: TranscriptionSessionEvents;

  constructor(meetingId: string, handlers: TranscriptionSessionEvents) {
    this.meetingId = meetingId;
    this.handlers = handlers;
    setTimeout(() => {
      if (this.state === "closed") return;
      this.state = "open";
      this.handlers.onReady();
    }, 80);
  }

  sendAudio(chunk: Buffer): void {
    if (this.state !== "open") return;
    this.chunks.push(Buffer.from(chunk));
    if (this.chunks.length === 1) {
      this.handlers.onInterimSegment({
        id: `interim-${this.meetingId}-1`,
        meetingId: this.meetingId,
        speakerId: 0,
        text: "Provisional microphone check...",
        startTime: 0.4,
        endTime: 1.5,
        isFinal: false,
      });
    } else if (this.chunks.length === 2) {
      this.handlers.onFinalSegment({
        id: randomUUID(),
        meetingId: this.meetingId,
        speakerId: 0,
        text: "Confirmed microphone line captured through integrated backend.",
        startTime: 0.4,
        endTime: 2.8,
        isFinal: true,
      });
    }
  }

  async finalizeAndClose(): Promise<{ timedOut: boolean }> {
    if (this.state === "closed") return { timedOut: false };
    this.state = "finalizing";
    this.handlers.onFinalSegment({
      id: randomUUID(),
      meetingId: this.meetingId,
      speakerId: 1,
      text: "Final flushed utterance preserved on stop.",
      startTime: 3.0,
      endTime: 6.2,
      isFinal: true,
    });
    this.state = "closed";
    this.handlers.onClose({ code: 1000, reason: "Finalized" });
    return { timedOut: false };
  }

  abort(): void {
    this.state = "closed";
  }

  getState(): ProviderSessionState {
    return this.state;
  }
}

async function waitForHttpReady(url: string, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function startNextFrontend(): ChildProcess {
  const frontendDir = path.resolve(__dirname, "..", "..", "frontend");
  const child = spawn("npm", ["run", "start"], {
    cwd: frontendDir,
    shell: true,
    stdio: "pipe",
  });
  return child;
}

async function verifyBrowserFlow(browserName: string, executablePath: string): Promise<void> {
  console.log(`\n=== Full-Stack Integrated E2E (${browserName}) ===`);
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
    const pageErrors: string[] = [];
    page.on("pageerror", (err: Error) => {
      console.error(`  [pageerror] ${err.message}`);
      pageErrors.push(err.message);
    });
    page.on("console", (msg: { type(): string; text(): string }) => {
      if (msg.type() === "error" || msg.type() === "warning") {
        console.error(`  [console.${msg.type()}] ${msg.text()}`);
      }
    });
    page.on("requestfailed", (req: { method(): string; url(): string; failure(): { errorText?: string } | null }) => {
      console.error(`  [requestfailed] ${req.method()} ${req.url()} -> ${req.failure()?.errorText ?? "unknown"}`);
    });
    page.on("response", (res: { status(): number; url(): string }) => {
      if (res.status() >= 400) {
        console.error(`  [http ${res.status()}] ${res.url()}`);
      }
    });

    // 1. Happy path: Create -> Mic Capture -> Live Interim/Final -> Stop -> Gemini Notes -> Refresh -> Incognito Share -> 404
    let shouldFailGemini = false;
    setGeminiClientForTesting({
      generateNotesJson: async () => {
        if (shouldFailGemini) {
          throw new Error("Simulated Gemini timeout for retry test");
        }
        return JSON.stringify({
          summary: "Full-stack integrated test confirmed microphone capture, WS streaming, and persistence.",
          decisions: [
            {
              text: "Confirmed microphone line captured through integrated backend.",
              timestamp: 0.4,
              status: "confirmed",
            },
          ],
          actionItems: [
            {
              task: "Verify share link in incognito",
              assignee: null,
              deadline: null,
              timestamp: 3.0,
            },
          ],
        });
      },
    });

    await page.goto(FRONTEND_URL, { waitUntil: "networkidle" });
    await page.fill("#meeting-title", `${browserName} Integrated Run`);
    await page.click("button:has-text('Microphone')");
    await page.click("button:has-text('Create Meeting (Backend)')");
    await page.waitForURL(/\/meetings\/[0-9a-f-]{36}/i, { timeout: 8000 });

    const meetingId = page.url().split("/meetings/")[1].split("?")[0];
    console.log(`  [PASS] ${browserName} created meeting ${meetingId} via integrated POST /api/meetings`);

    await page.getByLabel(/participants have been informed and consent/i).check();
    await page.click("button:has-text('Start Recording')");
    await page.waitForSelector("text=RECORDING LIVE", { timeout: 8000 });
    await page.waitForSelector("text=Confirmed microphone line captured through integrated backend.", { timeout: 8000 });
    assert.equal(
      await page.locator("text=Provisional microphone check...").count(),
      0,
      "Interim text must be replaced by final text",
    );

    await page.waitForTimeout(700);
    await page.click("button:has-text('Stop & Generate Notes')");
    await page.waitForSelector("text=Full-stack integrated test confirmed microphone capture", { timeout: 10000 });
    await page.waitForSelector("text=Shareable Read-Only Notes URL", { timeout: 5000 });

    // Refresh & confirm persisted state loads from REST
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("text=Confirmed microphone line captured through integrated backend.", { timeout: 8000 });
    await page.waitForSelector("text=Final flushed utterance preserved on stop.", { timeout: 8000 });
    await page.waitForSelector("text=Full-stack integrated test confirmed microphone capture", { timeout: 8000 });
    console.log(`  [PASS] ${browserName} transcript + notes persisted & survived refresh`);

    // Extract share URL from notes API
    const notesResp = await fetch(`http://127.0.0.1:4000/api/meetings/${meetingId}/notes`);
    const notesJson = (await notesResp.json()) as { shareUrl: string };
    assert.ok(notesJson.shareUrl, "shareUrl must be persisted");

    const incognito = await browser.newContext();
    const sharePage = await incognito.newPage();
    await sharePage.goto(notesJson.shareUrl, { waitUntil: "networkidle" });
    await sharePage.waitForSelector("text=Read-Only Shared Notes", { timeout: 8000 });
    await sharePage.waitForSelector("text=Final flushed utterance preserved on stop.", { timeout: 5000 });
    console.log(`  [PASS] ${browserName} incognito share link renders read-only notes & transcript`);

    await sharePage.goto(`${FRONTEND_URL}/share/invalid-token-404`, { waitUntil: "networkidle" });
    await sharePage.waitForSelector("text=404 — Not Found", { timeout: 8000 });
    console.log(`  [PASS] ${browserName} invalid share token returns 404`);
    await incognito.close();

    // 2. Failure & Retry path: Gemini fails -> summary_failed -> transcript preserved -> Retry Notes Generation succeeds!
    shouldFailGemini = true;
    await page.goto(FRONTEND_URL, { waitUntil: "networkidle" });
    await page.fill("#meeting-title", `${browserName} Retry Recovery`);
    await page.click("button:has-text('Microphone')");
    await page.click("button:has-text('Create Meeting (Backend)')");
    await page.waitForURL(/\/meetings\/[0-9a-f-]{36}/i, { timeout: 8000 });

    await page.getByLabel(/participants have been informed and consent/i).check();
    await page.click("button:has-text('Start Recording')");
    await page.waitForSelector("text=Confirmed microphone line captured through integrated backend.", { timeout: 8000 });
    await page.waitForTimeout(600);
    await page.click("button:has-text('Stop & Generate Notes')");
    await page.waitForSelector("text=Summary Generation Failed", { timeout: 10000 });
    await page.waitForSelector("text=Final flushed utterance preserved on stop.", { timeout: 5000 });

    shouldFailGemini = false;
    await page.click("button:has-text('Retry Notes Generation')");
    await page.waitForSelector("text=Full-stack integrated test confirmed microphone capture", { timeout: 10000 });
    console.log(`  [PASS] ${browserName} summary_failed preserved transcript and REST retry recovered notes`);

    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  process.env.PUBLIC_APP_URL = FRONTEND_URL;
  process.env.CORS_ORIGINS = FRONTEND_URL;

  const mockDb = new InMemorySupabaseMock();
  setSupabaseClientForTesting(mockDb.asClient());

  const provider: TranscriptionProvider = {
    createSession: (meetingId, _audio, handlers) => new E2EMockTranscriptionSession(meetingId, handlers),
  };

  const backend = startServer({
    port: 4000,
    host: "127.0.0.1",
    transcriptionProvider: provider,
  });

  await waitForHttpReady("http://127.0.0.1:4000/health");
  console.log("[e2e] Integrated backend /health ready on port 4000");

  const frontendProc = startNextFrontend();
  try {
    await waitForHttpReady(FRONTEND_URL, 30000);
    console.log("[e2e] Next.js production frontend ready on port 3000");

    await verifyBrowserFlow("Chrome", CHROME_PATH);
    await verifyBrowserFlow("Edge", EDGE_PATH);
    console.log("\nALL FULL-STACK INTEGRATED CHROME & EDGE E2E CHECKS PASSED!");
  } finally {
    await backend.close();
    if (frontendProc.pid) {
      spawn("taskkill", ["/pid", String(frontendProc.pid), "/f", "/t"], { shell: true });
    }
  }
}

main().catch((err) => {
  console.error("[e2e] FAILED:", err);
  process.exit(1);
});

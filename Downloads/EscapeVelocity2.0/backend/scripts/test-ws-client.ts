/**
 * Independent Node streaming test client for Developer 2.
 *
 * Usage:
 *   npm run test:stream -- --file <path-to-audio-file> --mime audio/webm;codecs=opus [--url ws://localhost:4000/ws --meeting <meetingId>]
 *
 * If --url and --meeting are omitted, this script boots an in-process backend server
 * backed by InMemoryMeetingService + DeepgramTranscriptionProvider (requires DEEPGRAM_API_KEY in .env)
 * and streams the audio file in chunks to verify live Deepgram transcription and finalization.
 */
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { WebSocket } from "ws";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config/env";
import { InMemoryMeetingService } from "../src/meetings/mock-meeting.service";
import { DeepgramTranscriptionProvider } from "../src/transcription/deepgram.service";
import { attachWebSocketServer } from "../src/websocket/ws-server";

function parseArgs(argv: string[]) {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--") && i + 1 < argv.length) {
      args[token.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const filePath = args.file;
  const mimeType = args.mime || "audio/webm;codecs=opus";
  const chunkSize = Number.parseInt(args.chunkSize || "4096", 10);
  const intervalMs = Number.parseInt(args.intervalMs || "100", 10);

  if (!filePath) {
    console.error("Missing --file <audio-file-path>");
    process.exit(1);
  }

  const resolvedPath = path.resolve(filePath);
  const audioBuffer = fs.readFileSync(resolvedPath);

  let wsUrl = args.url;
  let meetingId = args.meeting;
  let cleanup: (() => Promise<void>) | null = null;

  if (!wsUrl || !meetingId) {
    const config = loadConfig();
    if (!config.deepgramApiKey) {
      console.error("DEEPGRAM_API_KEY must be set in backend/.env when booting local test server.");
      process.exit(1);
    }

    const meetingService = new InMemoryMeetingService();
    const created = await meetingService.createMeeting({ title: "CLI Stream Test" });
    meetingId = created.meetingId;

    const app = createApp({ corsOrigins: config.corsOrigins });
    const server = http.createServer(app);
    const wss = attachWebSocketServer({
      server,
      meetingService,
      transcriptionProvider: new DeepgramTranscriptionProvider({
        apiKey: config.deepgramApiKey,
        model: config.deepgramModel,
        language: config.deepgramLanguage,
      }),
      lifecycleOptions: {
        deepgramConnectTimeoutMs: config.deepgramConnectTimeoutMs,
        finalizationTimeoutMs: config.finalizationTimeoutMs,
        maxRecordingDurationMs: config.maxRecordingDurationMs,
      },
      heartbeatIntervalMs: config.wsHeartbeatIntervalMs,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    wsUrl = `ws://127.0.0.1:${port}/ws`;
    cleanup = async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
  }

  console.log(`Connecting to ${wsUrl} for meeting ${meetingId}...`);
  const ws = new WebSocket(wsUrl);

  let streamStartedAt = 0;

  ws.on("open", () => {
    ws.send(
      JSON.stringify({
        type: "audio.start",
        meetingId,
        audio: {
          mimeType,
          sourceMode: "microphone",
        },
      }),
    );
  });

  ws.on("message", async (raw) => {
    const event = JSON.parse(raw.toString()) as {
      type: string;
      payload?: Record<string, unknown>;
      message?: string;
      code?: string;
    };

    const elapsedMs = streamStartedAt > 0 ? Date.now() - streamStartedAt : 0;
    console.log(`[+${elapsedMs}ms] ${event.type}`, JSON.stringify(event.payload ?? event));

    if (event.type === "recording.status" && event.payload?.status === "recording") {
      streamStartedAt = Date.now();
      for (let offset = 0; offset < audioBuffer.length; offset += chunkSize) {
        const slice = audioBuffer.subarray(offset, offset + chunkSize);
        ws.send(slice, { binary: true });
        await new Promise((r) => setTimeout(r, intervalMs));
      }
      ws.send(JSON.stringify({ type: "audio.stop", meetingId }));
    }

    if (
      event.type === "meeting.completed" ||
      event.type === "meeting.summary_failed" ||
      (event.type === "meeting.error" &&
        (event.payload as { recoverable?: boolean } | undefined)?.recoverable === false)
    ) {
      ws.close();
      if (cleanup) await cleanup();
    }
  });

  ws.on("error", async (err) => {
    console.error("WebSocket error:", err);
    if (cleanup) await cleanup();
    process.exit(1);
  });
}

void main();

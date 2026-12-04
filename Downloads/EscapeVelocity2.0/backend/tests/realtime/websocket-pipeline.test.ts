import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { WebSocket } from "ws";
import type { AudioStartMessage, ServerEvent } from "../../../shared/contracts/websocket-events";
import { createApp } from "../../src/app";
import { InMemoryMeetingService } from "../../src/meetings/mock-meeting.service";
import type {
  ProviderSessionState,
  TranscriptionProvider,
  TranscriptionSession,
  TranscriptionSessionEvents,
} from "../../src/transcription/deepgram.service";
import { attachWebSocketServer } from "../../src/websocket/ws-server";

interface FakeSessionBehavior {
  readyDelayMs?: number;
  hangFinalize?: boolean;
  emitDuplicateFinal?: boolean;
}

class FakeTranscriptionSession implements TranscriptionSession {
  public readonly chunks: Buffer[] = [];
  private state: ProviderSessionState = "connecting";
  private readonly meetingId: string;
  private readonly handlers: TranscriptionSessionEvents;
  private readonly behavior: FakeSessionBehavior;
  private readonly seenKeys = new Set<string>();

  constructor(
    meetingId: string,
    handlers: TranscriptionSessionEvents,
    behavior: FakeSessionBehavior = {},
  ) {
    this.meetingId = meetingId;
    this.handlers = handlers;
    this.behavior = behavior;

    setTimeout(() => {
      if (this.state === "closed") return;
      this.state = "open";
      this.handlers.onReady();
    }, this.behavior.readyDelayMs ?? 15);
  }

  sendAudio(chunk: Buffer): void {
    if (this.state !== "open") return;
    this.chunks.push(Buffer.from(chunk));

    if (this.chunks.length === 1) {
      this.handlers.onInterimSegment({
        id: `interim-${this.meetingId}-1`,
        meetingId: this.meetingId,
        speakerId: 0,
        text: "Hello",
        startTime: 0.1,
        endTime: 0.5,
        isFinal: false,
      });
    } else if (this.chunks.length === 2) {
      const finalSegment = {
        id: "seg-1",
        meetingId: this.meetingId,
        speakerId: 0,
        text: "Hello everyone.",
        startTime: 0.1,
        endTime: 1.0,
        isFinal: true,
      };
      this.emitFinal(finalSegment);
      if (this.behavior.emitDuplicateFinal) {
        this.emitFinal({ ...finalSegment });
      }
    }
  }

  private emitFinal(segment: {
    id: string;
    meetingId: string;
    speakerId: number | null;
    text: string;
    startTime: number;
    endTime: number;
    isFinal: boolean;
  }): void {
    const key = `${segment.startTime.toFixed(3)}|${segment.endTime.toFixed(3)}|${segment.text}`;
    if (this.seenKeys.has(key)) return;
    this.seenKeys.add(key);
    this.handlers.onFinalSegment(segment);
  }

  async finalizeAndClose(timeoutMs: number): Promise<{ timedOut: boolean }> {
    if (this.state === "closed") return { timedOut: false };
    this.state = "finalizing";

    if (this.behavior.hangFinalize) {
      await new Promise((resolve) => setTimeout(resolve, timeoutMs + 20));
      this.state = "closed";
      return { timedOut: true };
    }

    // Simulate flushing the last utterance on stop.
    if (this.chunks.length > 0) {
      this.emitFinal({
        id: "seg-last",
        meetingId: this.meetingId,
        speakerId: 1,
        text: "Action item: deploy tomorrow.",
        startTime: 1.2,
        endTime: 2.5,
        isFinal: true,
      });
    }

    this.state = "closed";
    this.handlers.onClose({ code: 1000, reason: "Stream closed" });
    return { timedOut: false };
  }

  abort(): void {
    this.state = "closed";
  }

  getState(): ProviderSessionState {
    return this.state;
  }
}

class FakeTranscriptionProvider implements TranscriptionProvider {
  public readonly sessions: FakeTranscriptionSession[] = [];
  private readonly behavior: FakeSessionBehavior;

  constructor(behavior: FakeSessionBehavior = {}) {
    this.behavior = behavior;
  }

  createSession(
    meetingId: string,
    _audio: AudioStartMessage["audio"],
    handlers: TranscriptionSessionEvents,
  ): TranscriptionSession {
    const session = new FakeTranscriptionSession(meetingId, handlers, this.behavior);
    this.sessions.push(session);
    return session;
  }
}

async function startTestServer(options?: {
  behavior?: FakeSessionBehavior;
  finalizationTimeoutMs?: number;
  failNotes?: boolean;
}) {
  const meetingService = new InMemoryMeetingService({
    failNotesGeneration: options?.failNotes ?? false,
  });
  const provider = new FakeTranscriptionProvider(options?.behavior);
  const app = createApp({ corsOrigins: ["http://localhost:3000"] });
  const server = http.createServer(app);
  const wss = attachWebSocketServer({
    server,
    meetingService,
    transcriptionProvider: provider,
    lifecycleOptions: {
      deepgramConnectTimeoutMs: 2_000,
      finalizationTimeoutMs: options?.finalizationTimeoutMs ?? 1_000,
      maxRecordingDurationMs: 60_000,
    },
    heartbeatIntervalMs: 60_000,
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    meetingService,
    provider,
    close: async () => {
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function connectWs(wsUrl: string): Promise<{
  ws: WebSocket;
  events: ServerEvent[];
  waitForEvent: (predicate: (event: ServerEvent) => boolean, timeoutMs?: number) => Promise<ServerEvent>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const events: ServerEvent[] = [];
    const waiters: Array<{
      predicate: (event: ServerEvent) => boolean;
      resolve: (event: ServerEvent) => void;
    }> = [];

    ws.on("message", (data) => {
      const event = JSON.parse(data.toString()) as ServerEvent;
      events.push(event);
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        if (waiters[i].predicate(event)) {
          const waiter = waiters.splice(i, 1)[0];
          waiter.resolve(event);
        }
      }
    });

    const waitForEvent = (
      predicate: (event: ServerEvent) => boolean,
      timeoutMs = 3_000,
    ): Promise<ServerEvent> => {
      const existing = events.find(predicate);
      if (existing) {
        return Promise.resolve(existing);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          rej(new Error(`Timed out waiting for event. Received: ${events.map((e) => e.type).join(", ")}`));
        }, timeoutMs);
        waiters.push({
          predicate,
          resolve: (ev) => {
            clearTimeout(timer);
            res(ev);
          },
        });
      });
    };

    ws.on("open", () => resolve({ ws, events, waitForEvent }));
    ws.on("error", reject);
  });
}

describe("WebSocket & Express backend pipeline", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("responds to /health with 200 OK and CORS headers", async () => {
    const env = await startTestServer();
    cleanups.push(env.close);

    const res = await fetch(`${env.baseUrl}/health`, {
      headers: { Origin: "http://localhost:3000" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "http://localhost:3000");
    const body = (await res.json()) as { status: string; service: string };
    assert.equal(body.status, "ok");
    assert.equal(body.service, "vinxa-backend");
  });

  it("streams binary audio, emits interim/final transcripts, flushes last utterance on stop, and completes notes", async () => {
    const env = await startTestServer({ behavior: { emitDuplicateFinal: true } });
    cleanups.push(env.close);

    const { meetingId } = await env.meetingService.createMeeting({ title: "Sprint Sync" });
    const { ws, events, waitForEvent } = await connectWs(env.wsUrl);

    ws.send(
      JSON.stringify({
        type: "audio.start",
        meetingId,
        audio: { mimeType: "audio/webm;codecs=opus", sourceMode: "microphone" },
      }),
    );

    // Must receive "connecting" first and "recording" only after provider ready.
    await waitForEvent(
      (e) =>
        e.type === "recording.status" &&
        (e.payload as { status?: string })?.status === "recording",
    );

    ws.send(Buffer.from([1, 2, 3, 4]), { binary: true });
    ws.send(Buffer.from([5, 6, 7, 8]), { binary: true });

    await waitForEvent((e) => e.type === "transcript.interim");
    await waitForEvent((e) => e.type === "transcript.final");

    ws.send(JSON.stringify({ type: "audio.stop", meetingId }));

    const completedEvent = await waitForEvent((e) => e.type === "meeting.completed");
    assert.ok((completedEvent.payload as { shareUrl?: string })?.shareUrl);

    // Ensure interim was never persisted, duplicate final was deduplicated, and last utterance survived stop.
    const persisted = await env.meetingService.getFinalTranscript(meetingId);
    assert.equal(persisted.segments.length, 2);
    assert.equal(persisted.segments[0].text, "Hello everyone.");
    assert.equal(persisted.segments[1].text, "Action item: deploy tomorrow.");
    assert.deepEqual(persisted.speakers, [
      { speakerId: 0, displayName: "Speaker 1" },
      { speakerId: 1, displayName: "Speaker 2" },
    ]);
    assert.equal(await env.meetingService.getMeetingStatus(meetingId), "completed");

    const eventTypes = events.map((e) => e.type);
    assert.ok(eventTypes.includes("meeting.transcript_ready"));
    assert.ok(eventTypes.includes("meeting.notes_generating"));
    assert.ok(eventTypes.includes("meeting.completed"));

    ws.close();
  });

  it("preserves persisted transcript when notes generation fails", async () => {
    const env = await startTestServer({ failNotes: true });
    cleanups.push(env.close);

    const { meetingId } = await env.meetingService.createMeeting({ title: "Failure Test" });
    const { ws, waitForEvent } = await connectWs(env.wsUrl);

    ws.send(
      JSON.stringify({
        type: "audio.start",
        meetingId,
        audio: { mimeType: "audio/webm", sourceMode: "tab" },
      }),
    );

    await waitForEvent(
      (e) =>
        e.type === "recording.status" &&
        (e.payload as { status?: string })?.status === "recording",
    );

    ws.send(Buffer.from([1, 2]), { binary: true });
    ws.send(Buffer.from([3, 4]), { binary: true });
    await waitForEvent((e) => e.type === "transcript.final");

    ws.send(JSON.stringify({ type: "audio.stop", meetingId }));
    const failedEvent = await waitForEvent((e) => e.type === "meeting.summary_failed");
    assert.equal(
      (failedEvent.payload as { transcriptAvailable?: boolean })?.transcriptAvailable,
      true,
    );

    assert.equal(await env.meetingService.getMeetingStatus(meetingId), "summary_failed");
    const persisted = await env.meetingService.getFinalTranscript(meetingId);
    assert.equal(persisted.segments.length, 2);

    ws.close();
  });

  it("rejects binary frames before audio.start, duplicate audio.start, and unknown meetings", async () => {
    const env = await startTestServer();
    cleanups.push(env.close);

    // 1. Binary before audio.start
    const c1 = await connectWs(env.wsUrl);
    c1.ws.send(Buffer.from([1, 2, 3]), { binary: true });
    const err1 = await c1.waitForEvent((e) => e.type === "meeting.error");
    assert.equal(err1.code, "AUDIO_BEFORE_START");
    c1.ws.close();

    // 2. Unknown meetingId
    const c2 = await connectWs(env.wsUrl);
    c2.ws.send(
      JSON.stringify({
        type: "audio.start",
        meetingId: "does-not-exist",
        audio: { mimeType: "audio/webm", sourceMode: "microphone" },
      }),
    );
    const err2 = await c2.waitForEvent((e) => e.type === "meeting.error");
    assert.equal(err2.code, "MEETING_NOT_FOUND");
    c2.ws.close();

    // 3. Duplicate audio.start on active socket
    const { meetingId } = await env.meetingService.createMeeting({ title: "Dup Check" });
    const c3 = await connectWs(env.wsUrl);
    c3.ws.send(
      JSON.stringify({
        type: "audio.start",
        meetingId,
        audio: { mimeType: "audio/webm", sourceMode: "microphone" },
      }),
    );
    await c3.waitForEvent(
      (e) =>
        e.type === "recording.status" &&
        (e.payload as { status?: string })?.status === "recording",
    );
    c3.ws.send(
      JSON.stringify({
        type: "audio.start",
        meetingId,
        audio: { mimeType: "audio/webm", sourceMode: "microphone" },
      }),
    );
    const err3 = await c3.waitForEvent((e) => e.type === "meeting.error");
    assert.equal(err3.code, "DUPLICATE_AUDIO_START");
    c3.ws.close();
  });

  it("handles bounded finalization timeout without hanging and preserves persisted segments", async () => {
    const env = await startTestServer({
      behavior: { hangFinalize: true },
      finalizationTimeoutMs: 60,
    });
    cleanups.push(env.close);

    const { meetingId } = await env.meetingService.createMeeting({ title: "Timeout Test" });
    const { ws, waitForEvent } = await connectWs(env.wsUrl);

    ws.send(
      JSON.stringify({
        type: "audio.start",
        meetingId,
        audio: { mimeType: "audio/webm", sourceMode: "microphone" },
      }),
    );
    await waitForEvent(
      (e) =>
        e.type === "recording.status" &&
        (e.payload as { status?: string })?.status === "recording",
    );

    ws.send(Buffer.from([1, 2]), { binary: true });
    ws.send(Buffer.from([3, 4]), { binary: true });
    await waitForEvent((e) => e.type === "transcript.final");

    ws.send(JSON.stringify({ type: "audio.stop", meetingId }));
    const timeoutErr = await waitForEvent(
      (e) => e.type === "meeting.error" && e.code === "FINALIZATION_TIMEOUT",
    );
    assert.equal(
      (timeoutErr.payload as { recoverable?: boolean })?.recoverable,
      true,
    );
    await waitForEvent((e) => e.type === "meeting.completed");

    const persisted = await env.meetingService.getFinalTranscript(meetingId);
    assert.equal(persisted.segments.length, 1);

    ws.close();
  });

  it("marks meeting as error and preserves segments on unexpected disconnect", async () => {
    const env = await startTestServer();
    cleanups.push(env.close);

    const { meetingId } = await env.meetingService.createMeeting({ title: "Disconnect Test" });
    const { ws, waitForEvent } = await connectWs(env.wsUrl);

    ws.send(
      JSON.stringify({
        type: "audio.start",
        meetingId,
        audio: { mimeType: "audio/webm", sourceMode: "microphone" },
      }),
    );
    await waitForEvent(
      (e) =>
        e.type === "recording.status" &&
        (e.payload as { status?: string })?.status === "recording",
    );

    ws.send(Buffer.from([1, 2]), { binary: true });
    ws.send(Buffer.from([3, 4]), { binary: true });
    await waitForEvent((e) => e.type === "transcript.final");

    ws.close();
    await new Promise((resolve) => setTimeout(resolve, 100));

    assert.equal(await env.meetingService.getMeetingStatus(meetingId), "error");
    const persisted = await env.meetingService.getFinalTranscript(meetingId);
    assert.ok(persisted.segments.length >= 1);
  });
});

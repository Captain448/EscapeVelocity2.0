import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { AudioStartMessage, ServerEvent } from "../../shared/contracts/websocket-events";
import { resetGeminiClientCache, setGeminiClientForTesting } from "../src/ai";
import { resetSupabaseClientCache, setSupabaseClientForTesting } from "../src/database";
import { startServer } from "../src/server";
import type {
  ProviderSessionState,
  TranscriptionProvider,
  TranscriptionSession,
  TranscriptionSessionEvents,
} from "../src/transcription/deepgram.service";
import { InMemorySupabaseMock } from "./helpers/mockSupabase";

class MockDeepgramSession implements TranscriptionSession {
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
    }, 10);
  }

  sendAudio(chunk: Buffer): void {
    if (this.state !== "open") return;
    this.chunks.push(Buffer.from(chunk));
    if (this.chunks.length === 1) {
      this.handlers.onInterimSegment({
        id: `interim-${this.meetingId}-1`,
        meetingId: this.meetingId,
        speakerId: 0,
        text: "Testing integrated...",
        startTime: 0.5,
        endTime: 1.0,
        isFinal: false,
      });
    } else if (this.chunks.length === 2) {
      this.handlers.onFinalSegment({
        id: "11111111-1111-4111-8111-111111111111",
        meetingId: this.meetingId,
        speakerId: 0,
        text: "Confirmed: we ship the integrated Vinxa app today.",
        startTime: 0.5,
        endTime: 3.2,
        isFinal: true,
      });
    }
  }

  async finalizeAndClose(): Promise<{ timedOut: boolean }> {
    if (this.state === "closed") return { timedOut: false };
    this.state = "finalizing";
    this.handlers.onFinalSegment({
      id: "22222222-2222-4222-8222-222222222222",
      meetingId: this.meetingId,
      speakerId: 1,
      text: "Action item: Priya will run final Chrome and Edge checks by 5 PM.",
      startTime: 3.5,
      endTime: 7.4,
      isFinal: true,
    });
    this.state = "closed";
    this.handlers.onClose({ code: 1000, reason: "Done" });
    return { timedOut: false };
  }

  abort(): void {
    this.state = "closed";
  }

  getState(): ProviderSessionState {
    return this.state;
  }
}

describe("Integrated End-to-End Backend Pipeline (REST + WS + Supabase + Gemini)", () => {
  let mockDb: InMemorySupabaseMock;
  let activeClose: (() => Promise<void>) | null = null;

  beforeEach(() => {
    resetSupabaseClientCache();
    resetGeminiClientCache();
    mockDb = new InMemorySupabaseMock();
    setSupabaseClientForTesting(mockDb.asClient());
    delete process.env.PUBLIC_APP_URL;
  });

  afterEach(async () => {
    if (activeClose) {
      await activeClose();
      activeClose = null;
    }
  });

  it("connects POST /api/meetings -> WS audio.start -> binary chunks -> audio.stop -> Gemini notes -> GET /api/share/:token", async () => {
    setGeminiClientForTesting({
      generateNotesJson: async ({ userPrompt }) => {
        expect(userPrompt).toContain("Speaker 1: Confirmed: we ship the integrated Vinxa app today.");
        expect(userPrompt).toContain("Speaker 2: Action item: Priya will run final Chrome and Edge checks by 5 PM.");
        return JSON.stringify({
          summary: "Team confirmed shipping the integrated Vinxa app today and assigned browser checks.",
          decisions: [
            {
              text: "Ship the integrated Vinxa app today.",
              timestamp: 0.5,
              status: "confirmed",
            },
          ],
          actionItems: [
            {
              task: "Run final Chrome and Edge checks",
              assignee: "Priya",
              deadline: "5 PM",
              timestamp: 3.5,
            },
          ],
        });
      },
    });

    const provider: TranscriptionProvider = {
      createSession: (meetingId, _audio, handlers) => new MockDeepgramSession(meetingId, handlers),
    };

    const started = startServer({
      port: 0,
      host: "127.0.0.1",
      transcriptionProvider: provider,
    });
    activeClose = started.close;

    await new Promise<void>((resolve) => {
      if (started.server.listening) resolve();
      else started.server.once("listening", () => resolve());
    });

    const port = (started.server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Health endpoint
    const healthRes = await request(baseUrl).get("/health").expect(200);
    expect(healthRes.body.status).toBe("ok");
    expect(healthRes.body.service).toBe("vinxa-backend");

    // 2. Create meeting via REST
    const createRes = await request(baseUrl)
      .post("/api/meetings")
      .send({ title: "Integrated Demo Meeting" })
      .expect(201);
    const { meetingId } = createRes.body as { meetingId: string };

    // 3. Stream over WebSocket
    const events: ServerEvent[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);

    await new Promise<void>((resolve, reject) => {
      ws.on("error", reject);
      ws.on("open", () => {
        const msg: AudioStartMessage = {
          type: "audio.start",
          meetingId,
          audio: {
            mimeType: "audio/webm;codecs=opus",
            sourceMode: "combined",
          },
        };
        ws.send(JSON.stringify(msg));
      });
      ws.on("message", (raw) => {
        const evt = JSON.parse(raw.toString("utf8")) as ServerEvent;
        events.push(evt);
        if (evt.type === "recording.status" && (evt.payload as { status?: string })?.status === "recording") {
          ws.send(Buffer.from([1, 2, 3, 4]));
          ws.send(Buffer.from([5, 6, 7, 8]));
          setTimeout(() => {
            ws.send(JSON.stringify({ type: "audio.stop", meetingId }));
          }, 30);
        }
        if (evt.type === "meeting.completed") {
          resolve();
        }
      });
    });
    ws.close();

    const completedEvent = events.find((e) => e.type === "meeting.completed");
    expect(completedEvent).toBeDefined();
    const completedPayload = completedEvent!.payload as { shareUrl: string; notes: unknown };
    expect(completedPayload.shareUrl).toMatch(/^\/share\/[A-Za-z0-9_-]{32,128}$/);

    // 4. Verify REST persistence endpoints
    const transcriptRes = await request(baseUrl)
      .get(`/api/meetings/${meetingId}/transcript`)
      .expect(200);
    expect(transcriptRes.body.segments).toHaveLength(2);
    expect(transcriptRes.body.speakers).toEqual([
      { speakerId: 0, displayName: "Speaker 1" },
      { speakerId: 1, displayName: "Speaker 2" },
    ]);

    const notesRes = await request(baseUrl)
      .get(`/api/meetings/${meetingId}/notes`)
      .expect(200);
    expect(notesRes.body.status).toBe("completed");
    expect(notesRes.body.shareUrl).toBe(completedPayload.shareUrl);

    // 5. Verify public share endpoint
    const token = completedPayload.shareUrl.split("/").pop()!;
    const shareRes = await request(baseUrl).get(`/api/share/${token}`).expect(200);
    expect(Object.keys(shareRes.body).sort()).toEqual([
      "createdAt",
      "duration",
      "notes",
      "segments",
      "speakers",
      "title",
    ]);
    expect(shareRes.body.title).toBe("Integrated Demo Meeting");
    expect(shareRes.body.segments).toHaveLength(2);
  });

  it("handles Gemini failure over WS by preserving transcript, emitting summary_failed, and allowing REST retry", async () => {
    setGeminiClientForTesting({
      generateNotesJson: async () => {
        throw new Error("Simulated Gemini outage");
      },
    });

    const provider: TranscriptionProvider = {
      createSession: (meetingId, _audio, handlers) => new MockDeepgramSession(meetingId, handlers),
    };

    const started = startServer({
      port: 0,
      host: "127.0.0.1",
      transcriptionProvider: provider,
    });
    activeClose = started.close;

    await new Promise<void>((resolve) => {
      if (started.server.listening) resolve();
      else started.server.once("listening", () => resolve());
    });

    const port = (started.server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const createRes = await request(baseUrl)
      .post("/api/meetings")
      .send({ title: "Recovery Meeting" })
      .expect(201);
    const { meetingId } = createRes.body as { meetingId: string };

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const summaryFailed = await new Promise<ServerEvent>((resolve, reject) => {
      ws.on("error", reject);
      ws.on("open", () => {
        ws.send(
          JSON.stringify({
            type: "audio.start",
            meetingId,
            audio: { mimeType: "audio/webm", sourceMode: "microphone" },
          })
        );
      });
      ws.on("message", (raw) => {
        const evt = JSON.parse(raw.toString("utf8")) as ServerEvent;
        if (evt.type === "recording.status" && (evt.payload as { status?: string })?.status === "recording") {
          ws.send(Buffer.from([1, 2, 3]));
          ws.send(Buffer.from([4, 5, 6]));
          setTimeout(() => ws.send(JSON.stringify({ type: "audio.stop", meetingId })), 25);
        }
        if (evt.type === "meeting.summary_failed") {
          resolve(evt);
        }
      });
    });
    ws.close();

    expect(summaryFailed.payload).toEqual({
      message: expect.any(String),
      transcriptAvailable: true,
    });

    // Transcript must still be persisted
    const transcriptRes = await request(baseUrl)
      .get(`/api/meetings/${meetingId}/transcript`)
      .expect(200);
    expect(transcriptRes.body.segments).toHaveLength(2);

    // Retry succeeds via REST POST /api/meetings/:meetingId/notes/retry
    setGeminiClientForTesting({
      generateNotesJson: async () =>
        JSON.stringify({
          summary: "Recovered notes from preserved transcript.",
          decisions: [],
          actionItems: [],
        }),
    });

    const retryRes = await request(baseUrl)
      .post(`/api/meetings/${meetingId}/notes/retry`)
      .expect(200);
    expect(retryRes.body.status).toBe("completed");
    expect(retryRes.body.notes.summary).toBe("Recovered notes from preserved transcript.");
  });
});

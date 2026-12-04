import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetGeminiClientCache, setGeminiClientForTesting } from "../src/ai";
import { createApp } from "../src/app";
import {
  resetSupabaseClientCache,
  saveFinalTranscriptSegment,
  setMeetingStatus,
  setSupabaseClientForTesting,
} from "../src/database";
import { generateShareToken, getMeetingForShare } from "../src/sharing";
import { InMemorySupabaseMock } from "./helpers/mockSupabase";

describe("Acceptance Tests 14-19, 22, 24: Sharing & REST Routes", () => {
  let mockDb: InMemorySupabaseMock;
  const app = createApp();

  beforeEach(() => {
    resetSupabaseClientCache();
    resetGeminiClientCache();
    mockDb = new InMemorySupabaseMock();
    setSupabaseClientForTesting(mockDb.asClient());
    delete process.env.PUBLIC_APP_URL;
  });

  it("Tests 15-16: generates cryptographically random unique share tokens without Math.random()", () => {
    const tokenSource = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "sharing", "token.ts"),
      "utf8"
    );
    expect(tokenSource).toContain("randomBytes");

    const mathRandomSpy = vi.spyOn(Math, "random");
    const seen = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      const token = generateShareToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
      seen.add(token);
    }
    expect(seen.size).toBe(500);
    expect(mathRandomSpy).not.toHaveBeenCalled();
    mathRandomSpy.mockRestore();
  });

  it("Tests 14, 17, 18, 19, 24: full REST API lifecycle, sanitized read-only share payload, and 404 on invalid/revoked tokens", async () => {
    // POST /api/meetings
    const createRes = await request(app)
      .post("/api/meetings")
      .send({ title: "Sprint Planning" })
      .expect(201);

    expect(createRes.body).toEqual({
      meetingId: expect.any(String),
      title: "Sprint Planning",
      status: "created",
    });
    const { meetingId } = createRes.body as { meetingId: string };

    // Persist transcript segment
    await setMeetingStatus(meetingId, "recording");
    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 0,
      text: "Let's finalize the API contract today.",
      startTime: 1.5,
      endTime: 5.5,
      isFinal: true,
    });
    await setMeetingStatus(meetingId, "transcript_ready");

    // GET /api/meetings/:meetingId/transcript
    const transcriptRes = await request(app)
      .get(`/api/meetings/${meetingId}/transcript`)
      .expect(200);
    expect(transcriptRes.body.meetingId).toBe(meetingId);
    expect(transcriptRes.body.segments).toHaveLength(1);
    expect(transcriptRes.body.speakers).toEqual([{ speakerId: 0, displayName: "Speaker 1" }]);

    // First Gemini attempt fails -> summary_failed, transcript preserved, retry works
    setGeminiClientForTesting({
      generateNotesJson: async () => {
        throw new Error("Temporary Gemini outage");
      },
    });
    await request(app).post(`/api/meetings/${meetingId}/notes/retry`).expect(502);

    const failedNotesRes = await request(app)
      .get(`/api/meetings/${meetingId}/notes`)
      .expect(200);
    expect(failedNotesRes.body).toEqual({
      meetingId,
      status: "summary_failed",
      notes: null,
      shareUrl: null,
    });

    // Retry succeeds
    setGeminiClientForTesting({
      generateNotesJson: async () =>
        JSON.stringify({
          summary: "Team agreed to finalize the API contract.",
          decisions: [
            {
              text: "Finalize the API contract today.",
              timestamp: 1.5,
              status: "confirmed",
            },
          ],
          actionItems: [
            {
              task: "Share finalized API contract",
              assignee: null,
              deadline: null,
              timestamp: 2.0,
            },
          ],
        }),
    });

    const retryRes = await request(app)
      .post(`/api/meetings/${meetingId}/notes/retry`)
      .expect(200);
    expect(retryRes.body.status).toBe("completed");
    expect(retryRes.body.shareUrl).toMatch(/^\/share\/[A-Za-z0-9_-]{32,128}$/);

    // GET /api/meetings/:meetingId
    const metaRes = await request(app).get(`/api/meetings/${meetingId}`).expect(200);
    expect(metaRes.body).toMatchObject({
      meetingId,
      title: "Sprint Planning",
      status: "completed",
      createdAt: expect.any(String),
      endedAt: expect.any(String),
      duration: 5.5,
      durationSeconds: 5.5,
      shareUrl: retryRes.body.shareUrl,
    });

    // GET /api/meetings/:meetingId/notes
    const notesRes = await request(app).get(`/api/meetings/${meetingId}/notes`).expect(200);
    expect(notesRes.body).toEqual({
      meetingId,
      status: "completed",
      notes: retryRes.body.notes,
      shareUrl: retryRes.body.shareUrl,
    });

    const token = (retryRes.body.shareUrl as string).split("/").pop() as string;

    // GET /api/share/:token (Public sanitized payload)
    const shareRes = await request(app).get(`/api/share/${token}`).expect(200);
    expect(Object.keys(shareRes.body).sort()).toEqual([
      "createdAt",
      "duration",
      "notes",
      "segments",
      "speakers",
      "title",
    ]);
    expect(shareRes.body.title).toBe("Sprint Planning");
    expect(shareRes.body.duration).toBe(5.5);
    expect(shareRes.body.segments).toHaveLength(1);
    expect(shareRes.body.speakers).toEqual([{ speakerId: 0, displayName: "Speaker 1" }]);
    expect(shareRes.body.notes).toEqual(retryRes.body.notes);
    expect(shareRes.body.shareToken).toBeUndefined();
    expect(shareRes.body.meetingId).toBeUndefined();
    expect(shareRes.body.status).toBeUndefined();

    // Read-only enforcement on /api/share/:token
    await request(app).post(`/api/share/${token}`).send({ title: "Hacked" }).expect(404);
    await request(app).put(`/api/share/${token}`).send({ title: "Hacked" }).expect(404);
    await request(app).delete(`/api/share/${token}`).expect(404);

    // Invalid & non-existent tokens return 404
    await request(app).get("/api/share/short-bad-token").expect(404);
    await request(app).get(`/api/share/${generateShareToken()}`).expect(404);
    expect(await getMeetingForShare("bad")).toBeNull();

    // Revocation returns 404 on subsequent share reads
    await request(app).post(`/api/meetings/${meetingId}/share/revoke`).expect(200);
    await request(app).get(`/api/share/${token}`).expect(404);

    // Invalid meetingId returns 400; missing meetingId returns 404
    await request(app).get("/api/meetings/not-a-uuid").expect(400);
    await request(app).get(`/api/meetings/${randomUUID()}`).expect(404);
  });
});

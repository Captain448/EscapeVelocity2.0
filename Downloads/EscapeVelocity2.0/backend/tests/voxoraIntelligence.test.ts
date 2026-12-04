import { randomUUID } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { resetGeminiClientCache, setGeminiClientForTesting } from "../src/ai";
import { createApp } from "../src/app";
import {
  resetSupabaseClientCache,
  saveFinalTranscriptSegment,
  setMeetingStatus,
  setSupabaseClientForTesting,
} from "../src/database";
import { detectPotentialTasksFromSegment } from "../src/tasks";
import { InMemorySupabaseMock } from "./helpers/mockSupabase";

describe("VOXORA Phases 2-4 Backend Intelligence, Auth, Exports, and Memory", () => {
  let mockDb: InMemorySupabaseMock;
  const app = createApp();

  beforeEach(() => {
    resetSupabaseClientCache();
    resetGeminiClientCache();
    mockDb = new InMemorySupabaseMock();
    setSupabaseClientForTesting(mockDb.asClient());
  });

  it("supports anonymous quick mode, registration with meeting claim, login, and preferences", async () => {
    // 1. Anonymous session
    const anonRes = await request(app).post("/api/auth/anonymous").expect(201);
    const anonSessionId = anonRes.body.session.sessionId as string;
    const anonToken = anonRes.body.sessionToken as string;
    expect(anonSessionId).toBeTruthy();
    expect(anonToken.length).toBeGreaterThanOrEqual(32);

    // 2. Create meeting under anonymous session
    const mtgRes = await request(app)
      .post("/api/meetings")
      .set("x-voxora-session-token", anonToken)
      .set("x-voxora-session-id", anonSessionId)
      .send({ title: "Quick Mode Meeting", platform: "google_meet", language: "en" })
      .expect(201);
    const meetingId = mtgRes.body.meetingId as string;

    // 3. Register user & claim anonymous meetings
    const regRes = await request(app)
      .post("/api/auth/register")
      .send({
        email: "founder@voxora.ai",
        password: "strong-password-123",
        fullName: "Founder",
        anonymousSessionId: anonSessionId,
      })
      .expect(201);
    expect(regRes.body.claimedMeetings).toBe(1);
    const authToken = regRes.body.token as string;

    // 4. Owned meeting appears under authenticated dashboard list
    const listRes = await request(app)
      .get("/api/meetings")
      .set("Authorization", `Bearer ${authToken}`)
      .expect(200);
    expect(listRes.body.meetings).toHaveLength(1);
    expect(listRes.body.meetings[0].meetingId).toBe(meetingId);

    // 5. Preferences save & reload
    await request(app)
      .put("/api/auth/preferences")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ defaultLanguage: "es", theme: "dark", retentionDays: 60 })
      .expect(200);
    const prefRes = await request(app)
      .get("/api/auth/preferences")
      .set("Authorization", `Bearer ${authToken}`)
      .expect(200);
    expect(prefRes.body.preferences.default_language).toBe("es");
    expect(prefRes.body.preferences.theme).toBe("dark");
  });

  it("handles live action detection, 5-status decisions, Ask AI, translation, email, QR, exports, memory isolation, and briefs", async () => {
    const regA = await request(app)
      .post("/api/auth/register")
      .send({ email: "alice@voxora.ai", password: "password-alice-123", fullName: "Alice" })
      .expect(201);
    const tokenA = regA.body.token as string;

    const regB = await request(app)
      .post("/api/auth/register")
      .send({ email: "bob@voxora.ai", password: "password-bob-123", fullName: "Bob" })
      .expect(201);
    const tokenB = regB.body.token as string;

    // Alice creates a Google Meet meeting
    const createRes = await request(app)
      .post("/api/meetings")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ title: "Q3 Budget & Launch Sync", platform: "google_meet", language: "en" })
      .expect(201);
    const meetingId = createRes.body.meetingId as string;

    await setMeetingStatus(meetingId, "recording");
    const seg1 = {
      id: randomUUID(),
      meetingId,
      speakerId: 0,
      text: "John will send the updated budget proposal by 2026-12-10.",
      startTime: 2.0,
      endTime: 7.0,
      isFinal: true,
    };
    const seg2 = {
      id: randomUUID(),
      meetingId,
      speakerId: 1,
      text: "Confirmed: we approved the $50k Q3 launch budget.",
      startTime: 8.0,
      endTime: 13.5,
      isFinal: true,
    };
    await saveFinalTranscriptSegment(seg1);
    await saveFinalTranscriptSegment(seg2);

    // Live action detection (idempotent)
    const detected1 = await detectPotentialTasksFromSegment(seg1);
    const detectedDup = await detectPotentialTasksFromSegment(seg1);
    expect(detected1).toHaveLength(1);
    expect(detected1[0].isConfirmed).toBe(false);
    expect(detected1[0].assignee).toBe("John");
    expect(detectedDup).toHaveLength(0);

    // Complete notes + sync tasks/decisions/memory via Gemini mock
    setGeminiClientForTesting({
      generateNotesJson: async ({ systemInstruction, userPrompt }) => {
        if (systemInstruction.includes("meeting notes extraction")) {
          return JSON.stringify({
            summary: "Approved $50k Q3 launch budget; John will send updated proposal.",
            decisions: [{ text: "Approved $50k Q3 launch budget.", timestamp: 8.0, status: "confirmed" }],
            actionItems: [
              { task: "Send the updated budget proposal", assignee: "John", deadline: "2026-12-10", timestamp: 2.0 },
            ],
          });
        }
        if (systemInstruction.includes("Ask Meeting AI")) {
          if (userPrompt.includes("mars rover")) {
            return JSON.stringify({
              hasEvidence: false,
              answer: "This was not discussed in the available transcript.",
              citations: [],
            });
          }
          return JSON.stringify({
            hasEvidence: true,
            answer: "The team approved the $50k Q3 launch budget.",
            citations: [
              {
                segmentId: seg2.id,
                speakerLabel: "Speaker 2",
                startTime: 8.0,
                excerpt: seg2.text,
              },
            ],
          });
        }
        if (systemInstruction.includes("Translate the provided")) {
          return JSON.stringify({
            translations: [
              { segmentId: seg1.id, translatedText: "John enviará la propuesta de presupuesto actualizada." },
              { segmentId: seg2.id, translatedText: "Confirmado: aprobamos el presupuesto de lanzamiento de $50k." },
            ],
          });
        }
        if (systemInstruction.includes("follow-up email")) {
          return JSON.stringify({
            subject: "Follow-up: Q3 Budget & Launch Sync",
            body: "Hi team,\n\nWe confirmed the $50k Q3 launch budget. John will send the updated proposal by 2026-12-10.",
          });
        }
        if (systemInstruction.includes("Memory AI")) {
          return JSON.stringify({
            answer: "In Q3 Budget & Launch Sync, the team approved $50k.",
            recurringTopics: ["Q3 budget", "launch"],
          });
        }
        return JSON.stringify({
          summary: "Pre-meeting brief covering $50k budget decision and pending proposal.",
          openQuestions: ["Are enterprise pricing tiers finalized?"],
          suggestedTopics: ["Review John's updated budget proposal"],
        });
      },
    });

    await request(app).post(`/api/meetings/${meetingId}/notes/retry`).expect(200);

    // Tasks & CSV/ICS export
    const tasksRes = await request(app)
      .get(`/api/tasks?meetingId=${meetingId}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .expect(200);
    expect(tasksRes.body.tasks.length).toBeGreaterThanOrEqual(1);
    const firstTaskId = tasksRes.body.tasks[0].id as string;

    await request(app)
      .patch(`/api/tasks/${firstTaskId}`)
      .send({ isConfirmed: true, status: "completed" })
      .expect(200);

    const csvRes = await request(app)
      .get(`/api/meetings/${meetingId}/export/tasks.csv`)
      .expect(200);
    expect(csvRes.text).toContain("ID,Title,Assignee,Deadline,Status");

    const icsRes = await request(app)
      .get(`/api/meetings/${meetingId}/export/tasks.ics`)
      .expect(200);
    expect(icsRes.text).toContain("BEGIN:VCALENDAR");
    expect(icsRes.text).toContain("BEGIN:VEVENT");

    // 5-status Decision tracker & history
    const decRes = await request(app)
      .get(`/api/decisions?meetingId=${meetingId}`)
      .set("Authorization", `Bearer ${tokenA}`)
      .expect(200);
    const decId = decRes.body.decisions[0].id as string;
    const updDec = await request(app)
      .patch(`/api/decisions/${decId}`)
      .send({ status: "pending", note: "Awaiting CFO sign-off" })
      .expect(200);
    expect(updDec.body.decision.status).toBe("pending");
    expect(updDec.body.decision.history.length).toBeGreaterThanOrEqual(2);

    // Ask Your Meeting AI (evidenced + non-discussed guardrail)
    const askOk = await request(app)
      .post(`/api/meetings/${meetingId}/ask`)
      .send({ question: "What did we decide about the budget?" })
      .expect(200);
    expect(askOk.body.assistantMessage.content).toContain("$50k");
    expect(askOk.body.assistantMessage.citations).toHaveLength(1);

    const askNone = await request(app)
      .post(`/api/meetings/${meetingId}/ask`)
      .send({ question: "What did we decide about the mars rover?" })
      .expect(200);
    expect(askNone.body.assistantMessage.content).toBe(
      "This was not discussed in the available transcript.",
    );

    // Translation preserves original transcript segments unchanged
    const transRes = await request(app)
      .post(`/api/meetings/${meetingId}/translate`)
      .send({ targetLanguage: "es" })
      .expect(200);
    expect(transRes.body.translations).toHaveLength(2);

    const origTranscript = await request(app)
      .get(`/api/meetings/${meetingId}/transcript`)
      .expect(200);
    expect(origTranscript.body.segments[0].text).toBe(seg1.text);

    // Follow-up email + edit + TXT export
    const emailRes = await request(app)
      .post(`/api/meetings/${meetingId}/email`)
      .send({ tone: "executive" })
      .expect(201);
    const emailId = emailRes.body.email.id as string;
    await request(app)
      .patch(`/api/emails/${emailId}`)
      .send({ subject: "Edited: Q3 Budget Sync" })
      .expect(200);
    const emailTxt = await request(app)
      .get(`/api/emails/${emailId}/export.txt?meetingId=${meetingId}`)
      .expect(200);
    expect(emailTxt.text).toContain("Edited: Q3 Budget Sync");

    // QR Code + PDF + TXT exports
    const qrJson = await request(app).get(`/api/meetings/${meetingId}/qr`).expect(200);
    expect(qrJson.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    const qrPng = await request(app).get(`/api/meetings/${meetingId}/qr?format=png`).expect(200);
    expect(qrPng.headers["content-type"]).toContain("image/png");

    const summaryPdf = await request(app)
      .get(`/api/meetings/${meetingId}/export/summary.pdf`)
      .expect(200);
    expect(summaryPdf.body.subarray(0, 4).toString()).toBe("%PDF");

    const transcriptPdf = await request(app)
      .get(`/api/meetings/${meetingId}/export/transcript.pdf`)
      .expect(200);
    expect(transcriptPdf.body.subarray(0, 4).toString()).toBe("%PDF");

    const transcriptTxt = await request(app)
      .get(`/api/meetings/${meetingId}/export/transcript.txt`)
      .expect(200);
    expect(transcriptTxt.text).toContain("Speaker 1:");

    // Cross-meeting Memory: Alice finds her meeting; Bob cannot see Alice's private memory!
    const memAlice = await request(app)
      .post("/api/memory/query")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ question: "What did we discuss about Q3 budget?" })
      .expect(200);
    expect(memAlice.body.sources.length).toBeGreaterThan(0);

    const memBob = await request(app)
      .post("/api/memory/query")
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ question: "What did we discuss about Q3 budget?" })
      .expect(200);
    expect(memBob.body.sources).toEqual([]);

    // Personalized Meeting Brief + PDF export
    const briefRes = await request(app)
      .post("/api/briefs")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ topic: "Q3 Budget Follow-up" })
      .expect(201);
    const briefId = briefRes.body.brief.id as string;
    const briefPdf = await request(app)
      .get(`/api/briefs/${briefId}/export.pdf`)
      .set("Authorization", `Bearer ${tokenA}`)
      .expect(200);
    expect(briefPdf.body.subarray(0, 4).toString()).toBe("%PDF");

    // Dashboard overview
    const dashRes = await request(app)
      .get("/api/dashboard/overview")
      .set("Authorization", `Bearer ${tokenA}`)
      .expect(200);
    expect(dashRes.body.totalMeetings).toBe(1);
    expect(dashRes.body.completedActionItems).toBe(1);
  });
});

import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatTranscriptLines,
  generateAndSaveNotes,
  resetGeminiClientCache,
  setGeminiClientForTesting,
  type GeminiJsonGenerator,
} from "../src/ai";
import {
  createMeeting,
  getFinalTranscript,
  getMeetingById,
  resetSupabaseClientCache,
  saveFinalTranscriptSegment,
  setMeetingStatus,
  setSupabaseClientForTesting,
} from "../src/database";
import { AiGenerationError } from "../src/errors";
import { InMemorySupabaseMock } from "./helpers/mockSupabase";

describe("Acceptance Tests 9-13, 20-22: Gemini AI Notes Generation & Failure Handling", () => {
  let mockDb: InMemorySupabaseMock;

  beforeEach(() => {
    resetSupabaseClientCache();
    resetGeminiClientCache();
    mockDb = new InMemorySupabaseMock();
    setSupabaseClientForTesting(mockDb.asClient());
  });

  it("Tests 9-13: generates, validates, classifies decisions, keeps unknown assignee/deadline null, and persists notes", async () => {
    const { meetingId } = await createMeeting({ title: "Product Architecture Review" });
    await setMeetingStatus(meetingId, "recording");

    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 0,
      text: "Confirmed: we will deploy the backend on Render.",
      startTime: 4.0,
      endTime: 9.0,
      isFinal: true,
    });
    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 1,
      text: "I propose we add dark mode later, and if enterprise signs, we prioritize SSO. Someone should update the docs.",
      startTime: 10.0,
      endTime: 18.0,
      isFinal: true,
    });
    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: null,
      text: "Not sure yet whether we keep weekly syncs on Mondays.",
      startTime: 19.0,
      endTime: 24.0,
      isFinal: true,
    });

    const mockGenerator: GeminiJsonGenerator = {
      generateNotesJson: vi.fn(async ({ userPrompt }) => {
        expect(userPrompt).toContain("[4s - 9s] Speaker 1:");
        expect(userPrompt).toContain("[19s - 24s] Unknown speaker:");
        return JSON.stringify({
          summary:
            "Team confirmed Render deployment, discussed dark mode proposal, conditional SSO priority, and unresolved weekly sync schedule.",
          decisions: [
            {
              text: "Deploy the backend on Render.",
              timestamp: 4.0,
              status: "confirmed",
            },
            {
              text: "Add dark mode later.",
              timestamp: 10.0,
              status: "proposed",
            },
            {
              text: "Prioritize SSO if enterprise signs.",
              timestamp: 12.5,
              status: "conditional",
            },
            {
              text: "Weekly sync schedule on Mondays.",
              timestamp: 19.0,
              status: "unclear",
            },
          ],
          actionItems: [
            {
              task: "Update the docs",
              assignee: "",
              deadline: null,
              timestamp: 15.0,
            },
          ],
        });
      }),
    };

    setGeminiClientForTesting(mockGenerator);

    const result = await generateAndSaveNotes(meetingId);

    expect(result.notes.decisions.map((d) => d.status)).toEqual([
      "confirmed",
      "proposed",
      "conditional",
      "unclear",
    ]);
    expect(result.notes.actionItems[0].assignee).toBeNull();
    expect(result.notes.actionItems[0].deadline).toBeNull();
    expect(result.shareUrl).toMatch(/^\/share\/[A-Za-z0-9_-]{32,128}$/);

    const stored = await getMeetingById(meetingId);
    expect(stored?.status).toBe("completed");
    expect(stored?.notes).toEqual(result.notes);
    expect(stored?.shareToken).toBeTruthy();
  });

  it("performs at most one controlled repair attempt when Gemini returns malformed JSON", async () => {
    const { meetingId } = await createMeeting({ title: "Repair Test" });
    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 0,
      text: "No decisions or action items today, just a quick hello.",
      startTime: 1.0,
      endTime: 3.5,
      isFinal: true,
    });

    const generateNotesJson = vi
      .fn()
      .mockResolvedValueOnce("{ invalid json")
      .mockResolvedValueOnce(
        JSON.stringify({
          summary: "Brief check-in with no decisions or action items.",
          decisions: [],
          actionItems: [],
        })
      );

    setGeminiClientForTesting({ generateNotesJson });

    const { notes } = await generateAndSaveNotes(meetingId);
    expect(generateNotesJson).toHaveBeenCalledTimes(2);
    expect(notes.decisions).toEqual([]);
    expect(notes.actionItems).toEqual([]);
  });

  it("Tests 20-22: Gemini failure preserves transcript, marks summary_failed, and supports retry", async () => {
    const { meetingId } = await createMeeting({ title: "Failure & Retry Test" });
    const segmentId = randomUUID();

    await saveFinalTranscriptSegment({
      id: segmentId,
      meetingId,
      speakerId: 0,
      text: "Critical requirement: never lose this transcript if AI fails.",
      startTime: 2.0,
      endTime: 7.0,
      isFinal: true,
    });

    const failingGenerator: GeminiJsonGenerator = {
      generateNotesJson: vi.fn(async () => {
        throw new AiGenerationError("Gemini upstream 503");
      }),
    };
    setGeminiClientForTesting(failingGenerator);

    await expect(generateAndSaveNotes(meetingId)).rejects.toThrow(AiGenerationError);

    const failedMeeting = await getMeetingById(meetingId);
    expect(failedMeeting?.status).toBe("summary_failed");
    expect(failedMeeting?.notes).toBeNull();

    const preserved = await getFinalTranscript(meetingId);
    expect(preserved.segments).toHaveLength(1);
    expect(preserved.segments[0].id).toBe(segmentId);

    // Retry with working Gemini client
    setGeminiClientForTesting({
      generateNotesJson: async () =>
        JSON.stringify({
          summary: "Discussed preserving transcript data on AI failure.",
          decisions: [],
          actionItems: [],
        }),
    });

    const retryResult = await generateAndSaveNotes(meetingId);
    expect(retryResult.notes.summary).toContain("preserving transcript");

    const recoveredMeeting = await getMeetingById(meetingId);
    expect(recoveredMeeting?.status).toBe("completed");
    expect(recoveredMeeting?.notes).toEqual(retryResult.notes);
  });

  it("chunks and consolidates long transcripts without silent truncation", async () => {
    const { meetingId } = await createMeeting({ title: "Long Transcript Chunking" });

    // Create > 28,000 chars of transcript across 120 segments
    for (let i = 0; i < 120; i += 1) {
      await saveFinalTranscriptSegment({
        id: randomUUID(),
        meetingId,
        speakerId: i % 2,
        text: `Segment ${i}: ` + "Detailed architecture discussion point ".repeat(8),
        startTime: i * 5,
        endTime: i * 5 + 4,
        isFinal: true,
      });
    }

    const { segments, speakers } = await getFinalTranscript(meetingId);
    expect(formatTranscriptLines(segments, speakers).length).toBe(120);

    const promptsSeen: string[] = [];
    setGeminiClientForTesting({
      generateNotesJson: async ({ userPrompt }) => {
        promptsSeen.push(userPrompt);
        return JSON.stringify({
          summary: "Chunked or consolidated summary.",
          decisions: [],
          actionItems: [],
        });
      },
    });

    await generateAndSaveNotes(meetingId);

    // Must make > 1 chunk call + 1 consolidation call, and final segment must be included in chunks
    expect(promptsSeen.length).toBeGreaterThanOrEqual(3);
    expect(promptsSeen.some((p) => p.includes("Segment 0:"))).toBe(true);
    expect(promptsSeen.some((p) => p.includes("Segment 119:"))).toBe(true);
    expect(promptsSeen[promptsSeen.length - 1]).toContain("Consolidate");
  });
});

import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createMeeting,
  getFinalTranscript,
  getMeetingById,
  resetSupabaseClientCache,
  saveFinalTranscriptSegment,
  saveSpeaker,
  setMeetingStatus,
  setSupabaseClientForTesting,
} from "../src/database";
import { DatabaseError, NotFoundError, ValidationError } from "../src/errors";
import { InMemorySupabaseMock } from "./helpers/mockSupabase";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe("Acceptance Tests 2-8: Database Persistence Service", () => {
  let mockDb: InMemorySupabaseMock;

  beforeEach(() => {
    resetSupabaseClientCache();
    mockDb = new InMemorySupabaseMock();
    setSupabaseClientForTesting(mockDb.asClient());
  });

  it("Test 2: creates meetings returning UUID and title (with default fallback)", async () => {
    const defaultMeeting = await createMeeting({});
    expect(defaultMeeting.meetingId).toMatch(UUID_REGEX);
    expect(defaultMeeting.title).toBe("Untitled meeting");

    const namedMeeting = await createMeeting({ title: "  Q4 Roadmap Sync  " });
    expect(namedMeeting.meetingId).toMatch(UUID_REGEX);
    expect(namedMeeting.title).toBe("Q4 Roadmap Sync");
    expect(namedMeeting.meetingId).not.toBe(defaultMeeting.meetingId);
  });

  it("Test 3: updates meeting status across lifecycle and rejects invalid IDs or statuses", async () => {
    const { meetingId } = await createMeeting({ title: "Lifecycle Test" });

    await setMeetingStatus(meetingId, "recording");
    expect((await getMeetingById(meetingId))?.status).toBe("recording");

    await setMeetingStatus(meetingId, "finalizing");
    await setMeetingStatus(meetingId, "transcript_ready");
    await setMeetingStatus(meetingId, "generating_notes");
    await setMeetingStatus(meetingId, "completed");

    const updated = await getMeetingById(meetingId);
    expect(updated?.status).toBe("completed");
    expect(updated?.endedAt).not.toBeNull();

    await expect(setMeetingStatus("not-a-uuid", "recording")).rejects.toThrow(ValidationError);
    await expect(
      setMeetingStatus(randomUUID(), "recording")
    ).rejects.toThrow(NotFoundError);
    await expect(
      setMeetingStatus(meetingId, "invalid_status" as never)
    ).rejects.toThrow(ValidationError);
  });

  it("Test 4: persists finalized segments incrementally and rejects interim segments", async () => {
    const { meetingId } = await createMeeting({ title: "Incremental Segments" });

    await expect(
      saveFinalTranscriptSegment({
        id: randomUUID(),
        meetingId,
        speakerId: 0,
        text: "provisional interim text",
        startTime: 1.0,
        endTime: 2.0,
        isFinal: false,
      })
    ).rejects.toThrow(ValidationError);

    expect(mockDb.segments.size).toBe(0);

    const segId = randomUUID();
    await saveFinalTranscriptSegment({
      id: segId,
      meetingId,
      speakerId: 0,
      text: "Finalized sentence.",
      startTime: 1.2,
      endTime: 3.4,
      isFinal: true,
    });

    const { segments } = await getFinalTranscript(meetingId);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toEqual({
      id: segId,
      meetingId,
      speakerId: 0,
      text: "Finalized sentence.",
      startTime: 1.2,
      endTime: 3.4,
      isFinal: true,
    });
  });

  it("Test 5: prevents duplicate segment insertion on idempotent retries", async () => {
    const { meetingId } = await createMeeting({ title: "Idempotency" });
    const segmentId = randomUUID();

    const segment = {
      id: segmentId,
      meetingId,
      speakerId: 0,
      text: "We should launch next Tuesday.",
      startTime: 5.0,
      endTime: 8.2,
      isFinal: true,
    };

    await saveFinalTranscriptSegment(segment);
    await saveFinalTranscriptSegment(segment);
    await saveFinalTranscriptSegment({ ...segment, text: "Different retry text should be ignored" });

    const { segments } = await getFinalTranscript(meetingId);
    expect(segments).toHaveLength(1);
    expect(segments[0].id).toBe(segmentId);
    expect(segments[0].text).toBe("We should launch next Tuesday.");
  });

  it("Test 6: retrieves transcript segments in chronological order by startTime", async () => {
    const { meetingId } = await createMeeting({ title: "Chronological Ordering" });

    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 1,
      text: "Third segment",
      startTime: 25.5,
      endTime: 30.0,
      isFinal: true,
    });
    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 0,
      text: "First segment",
      startTime: 1.0,
      endTime: 4.5,
      isFinal: true,
    });
    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 0,
      text: "Second segment",
      startTime: 10.2,
      endTime: 14.0,
      isFinal: true,
    });

    const { segments } = await getFinalTranscript(meetingId);
    expect(segments.map((s) => s.text)).toEqual([
      "First segment",
      "Second segment",
      "Third segment",
    ]);
  });

  it("Test 7 & 8: creates default speaker labels, supports custom speaker names, and handles null speakerId", async () => {
    const { meetingId } = await createMeeting({ title: "Speakers Test" });

    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 0,
      text: "Hello from speaker zero.",
      startTime: 0.5,
      endTime: 2.0,
      isFinal: true,
    });

    await saveSpeaker(meetingId, { speakerId: 1, displayName: "Alex (Host)" });

    // Subsequent segment for speaker 1 must NOT overwrite custom speaker name
    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 1,
      text: "Hello from Alex.",
      startTime: 2.5,
      endTime: 4.5,
      isFinal: true,
    });

    // Null speakerId should persist cleanly without creating a speaker row
    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: null,
      text: "Unattributed remark.",
      startTime: 5.0,
      endTime: 7.0,
      isFinal: true,
    });

    const { segments, speakers } = await getFinalTranscript(meetingId);
    expect(segments).toHaveLength(3);
    expect(segments[2].speakerId).toBeNull();
    expect(speakers).toEqual([
      { speakerId: 0, displayName: "Speaker 1" },
      { speakerId: 1, displayName: "Alex (Host)" },
    ]);
  });

  it("surfaces Supabase failures as DatabaseError without corrupting existing data", async () => {
    const { meetingId } = await createMeeting({ title: "Failure Safety" });
    await saveFinalTranscriptSegment({
      id: randomUUID(),
      meetingId,
      speakerId: 0,
      text: "Preserved segment",
      startTime: 1.0,
      endTime: 3.0,
      isFinal: true,
    });

    mockDb.failNextOperation = { table: "transcript_segments", message: "Connection timeout" };
    await expect(
      saveFinalTranscriptSegment({
        id: randomUUID(),
        meetingId,
        speakerId: 0,
        text: "Transient fail",
        startTime: 4.0,
        endTime: 6.0,
        isFinal: true,
      })
    ).rejects.toThrow(DatabaseError);

    const { segments } = await getFinalTranscript(meetingId);
    expect(segments).toHaveLength(1);
    expect(segments[0].text).toBe("Preserved segment");
  });
});

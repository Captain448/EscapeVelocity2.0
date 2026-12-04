import "dotenv/config";
import { randomUUID } from "node:crypto";
import {
  createMeeting,
  generateAndSaveNotes,
  getFinalTranscript,
  getMeetingForShare,
  saveFinalTranscriptSegment,
  saveSpeaker,
  setMeetingStatus,
} from "../index";

async function runLiveSmoke(): Promise<void> {
  console.log("[smoke:live] Starting live Supabase + Gemini smoke verification...");

  const created = await createMeeting({ title: `Vinxa Smoke Test ${new Date().toISOString()}` });
  console.log("[smoke:live] Created meeting:", created);

  await setMeetingStatus(created.meetingId, "recording");
  await saveSpeaker(created.meetingId, { speakerId: 0, displayName: "Speaker 1" });

  await saveFinalTranscriptSegment({
    id: randomUUID(),
    meetingId: created.meetingId,
    speakerId: 0,
    text: "Let's confirm we are shipping the REST API on Friday.",
    startTime: 2.0,
    endTime: 6.5,
    isFinal: true,
  });

  await saveFinalTranscriptSegment({
    id: randomUUID(),
    meetingId: created.meetingId,
    speakerId: 1,
    text: "I might look into the dark theme later if we have time, no deadline yet.",
    startTime: 7.0,
    endTime: 12.2,
    isFinal: true,
  });

  await setMeetingStatus(created.meetingId, "finalizing");
  const transcript = await getFinalTranscript(created.meetingId);
  console.log(
    `[smoke:live] Verified transcript count=${transcript.segments.length}, speakers=${transcript.speakers.length}`
  );

  await setMeetingStatus(created.meetingId, "transcript_ready");
  const result = await generateAndSaveNotes(created.meetingId);
  console.log("[smoke:live] Generated notes and shareUrl:", result.shareUrl);
  console.log("[smoke:live] Summary:", result.notes.summary);

  const token = result.shareUrl.split("/").pop() ?? "";
  const shared = await getMeetingForShare(token);
  if (!shared) {
    throw new Error("Expected public share payload to resolve for generated token.");
  }

  console.log("[smoke:live] Public share payload verified. Title:", shared.title);
  console.log("[smoke:live] PASS");
}

runLiveSmoke().catch((err) => {
  console.error("[smoke:live] FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});

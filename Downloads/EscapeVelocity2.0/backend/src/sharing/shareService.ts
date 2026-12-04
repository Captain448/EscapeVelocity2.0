import { getFinalTranscript, getMeetingByShareToken, revokeShareToken } from "../database";
import { isValidShareTokenFormat } from "./token";
import type { PublicMeetingPayload } from "./types";

/**
 * Retrieves sanitized, read-only meeting data for a valid non-revoked share token.
 * Returns null if the token format is invalid, unknown, or revoked.
 */
export async function getMeetingForShare(token: string): Promise<PublicMeetingPayload | null> {
  if (!isValidShareTokenFormat(token)) {
    return null;
  }

  const meeting = await getMeetingByShareToken(token);
  if (!meeting) {
    return null;
  }

  const { segments, speakers } = await getFinalTranscript(meeting.meetingId);

  const computedDuration =
    meeting.durationSeconds !== null
      ? meeting.durationSeconds
      : segments.length > 0
        ? Math.max(...segments.map((segment) => segment.endTime))
        : null;

  return {
    title: meeting.title,
    createdAt: meeting.createdAt,
    duration: computedDuration,
    segments,
    speakers,
    notes: meeting.notes ?? null,
  };
}

export async function revokeMeetingShareLink(meetingId: string): Promise<void> {
  await revokeShareToken(meetingId);
}

export {
  createMeeting,
  deleteMeeting,
  getFinalTranscript,
  getMeetingById,
  getMeetingByShareToken,
  listMeetings,
  revokeShareToken,
  saveFinalTranscriptSegment,
  saveMeetingNotesAndShareToken,
  saveSpeaker,
  setMeetingStatus,
  updateMeetingMetadata,
} from "./meetingRepository";

export {
  getSupabaseClient,
  resetSupabaseClientCache,
  setSupabaseClientForTesting,
} from "./supabaseClient";

export type {
  CreateMeetingExtendedInput,
  ListMeetingsFilter,
  MeetingRecord,
  MeetingRow,
  MeetingTranscriptResult,
  SpeakerRow,
  TranscriptSegmentRow,
} from "./types";

export {
  defaultSpeakerDisplayName,
  MEETING_PLATFORMS,
  MEETING_STATUSES,
  RECORDING_SOURCE_MODES,
  validateCreateMeetingInput,
  validateFinalTranscriptSegment,
  validateMeetingStatus,
  validateSpeaker,
  validateUuid,
} from "./validation";

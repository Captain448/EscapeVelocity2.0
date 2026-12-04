// Unified Vinxa Backend exports (Realtime WebSocket + Persistence + AI + Sharing + REST)
export {
  createMeeting,
  getFinalTranscript,
  getMeetingById,
  saveFinalTranscriptSegment,
  saveSpeaker,
  setMeetingStatus,
} from "./database";

export { generateAndSaveNotes } from "./ai";

export {
  buildShareUrl,
  generateShareToken,
  getMeetingForShare,
  revokeMeetingShareLink,
  type PublicMeetingPayload,
} from "./sharing";

export { apiErrorHandler, createApiRouter } from "./routes";
export { createApp } from "./app";
export { startServer, type StartServerOptions } from "./server";
export { SupabaseMeetingService } from "./meetings/supabase-meeting.service";
export type { MeetingPersistenceService } from "./meetings/meeting-service.interface";
export { attachWebSocketServer } from "./websocket/ws-server";
export { DeepgramTranscriptionProvider } from "./transcription/deepgram.service";

export {
  AiGenerationError,
  AppError,
  ConfigurationError,
  DatabaseError,
  NotFoundError,
  ValidationError,
} from "./errors";

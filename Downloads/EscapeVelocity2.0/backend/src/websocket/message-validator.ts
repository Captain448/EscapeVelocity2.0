import type { MeetingPlatform, RecordingSourceMode } from "../../../shared/contracts/meeting";
import type {
  AudioPauseMessage,
  AudioResumeMessage,
  AudioStartMessage,
  AudioStopMessage,
} from "../../../shared/contracts/websocket-events";

const VALID_SOURCE_MODES = new Set<RecordingSourceMode>([
  "microphone",
  "tab",
  "combined",
]);

const VALID_PLATFORMS = new Set<MeetingPlatform>([
  "google_meet",
  "zoom_web",
  "teams_web",
  "browser_tab",
  "microphone",
  "other",
]);

export type ValidatedClientMessage =
  | {
      ok: true;
      message:
        | AudioStartMessage
        | AudioStopMessage
        | AudioPauseMessage
        | AudioResumeMessage;
    }
  | { ok: false; code: string; message: string; meetingId: string };

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function parseAndValidateClientMessage(rawText: string): ValidatedClientMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      code: "MALFORMED_JSON",
      message: "WebSocket text frame must contain valid JSON",
      meetingId: "",
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      code: "INVALID_MESSAGE",
      message: "WebSocket message must be a JSON object",
      meetingId: "",
    };
  }

  const record = parsed as Record<string, unknown>;
  const meetingId = typeof record.meetingId === "string" ? record.meetingId.trim() : "";

  if (record.type === "audio.start") {
    if (!isNonEmptyString(record.meetingId)) {
      return {
        ok: false,
        code: "INVALID_AUDIO_START",
        message: "audio.start requires a non-empty meetingId",
        meetingId: "",
      };
    }

    const audio = record.audio;
    if (!audio || typeof audio !== "object" || Array.isArray(audio)) {
      return {
        ok: false,
        code: "INVALID_AUDIO_START",
        message: "audio.start requires an audio metadata object",
        meetingId,
      };
    }

    const audioRecord = audio as Record<string, unknown>;
    if (!isNonEmptyString(audioRecord.mimeType)) {
      return {
        ok: false,
        code: "INVALID_AUDIO_START",
        message: "audio.start requires a non-empty audio.mimeType",
        meetingId,
      };
    }

    if (
      typeof audioRecord.sourceMode !== "string" ||
      !VALID_SOURCE_MODES.has(audioRecord.sourceMode as RecordingSourceMode)
    ) {
      return {
        ok: false,
        code: "INVALID_AUDIO_START",
        message: 'audio.start requires audio.sourceMode to be "microphone", "tab", or "combined"',
        meetingId,
      };
    }

    if (audioRecord.sampleRate !== undefined && !isPositiveNumber(audioRecord.sampleRate)) {
      return {
        ok: false,
        code: "INVALID_AUDIO_START",
        message: "audio.sampleRate must be a positive number when provided",
        meetingId,
      };
    }

    if (audioRecord.channels !== undefined && !isPositiveNumber(audioRecord.channels)) {
      return {
        ok: false,
        code: "INVALID_AUDIO_START",
        message: "audio.channels must be a positive number when provided",
        meetingId,
      };
    }

    const language =
      typeof audioRecord.language === "string" && audioRecord.language.trim().length > 0
        ? audioRecord.language.trim()
        : undefined;

    const translationTargetLanguage =
      typeof audioRecord.translationTargetLanguage === "string" &&
      audioRecord.translationTargetLanguage.trim().length > 0
        ? audioRecord.translationTargetLanguage.trim()
        : audioRecord.translationTargetLanguage === null
          ? null
          : undefined;

    const platform =
      typeof audioRecord.platform === "string" &&
      VALID_PLATFORMS.has(audioRecord.platform as MeetingPlatform)
        ? (audioRecord.platform as MeetingPlatform)
        : undefined;

    return {
      ok: true,
      message: {
        type: "audio.start",
        meetingId,
        audio: {
          mimeType: audioRecord.mimeType.trim(),
          sourceMode: audioRecord.sourceMode as RecordingSourceMode,
          ...(audioRecord.sampleRate !== undefined
            ? { sampleRate: audioRecord.sampleRate }
            : {}),
          ...(audioRecord.channels !== undefined
            ? { channels: audioRecord.channels }
            : {}),
          ...(language !== undefined ? { language } : {}),
          ...(translationTargetLanguage !== undefined ? { translationTargetLanguage } : {}),
          ...(platform !== undefined ? { platform } : {}),
        },
      },
    };
  }

  if (record.type === "audio.stop" || record.type === "audio.pause" || record.type === "audio.resume") {
    if (!isNonEmptyString(record.meetingId)) {
      return {
        ok: false,
        code: `INVALID_${record.type.replace(".", "_").toUpperCase()}`,
        message: `${record.type} requires a non-empty meetingId`,
        meetingId: "",
      };
    }

    return {
      ok: true,
      message: {
        type: record.type,
        meetingId,
      },
    };
  }

  return {
    ok: false,
    code: "UNSUPPORTED_MESSAGE_TYPE",
    message: `Unsupported WebSocket message type: ${String(record.type)}`,
    meetingId,
  };
}

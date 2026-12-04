import { randomUUID } from "node:crypto";
import type { LiveSchema, LiveTranscriptionEvent } from "@deepgram/sdk";
import type { AudioStartMessage } from "../../../shared/contracts/websocket-events";
import type { TranscriptSegment } from "../../../shared/contracts/transcript";

export interface DeepgramDefaults {
  model: string;
  language: string;
}

const RAW_PCM_MIME_PREFIXES = ["audio/pcm", "audio/l16", "audio/raw", "linear16"];

/**
 * Builds Deepgram live-streaming options from the client's declared audio metadata.
 * Containerized formats (e.g. audio/webm;codecs=opus, audio/ogg;codecs=opus) let Deepgram
 * detect encoding/sample rate from container headers; explicit encoding/sample_rate is only
 * applied when the client declares raw PCM bytes.
 */
export function buildDeepgramLiveOptions(
  audio: AudioStartMessage["audio"],
  defaults: DeepgramDefaults,
): LiveSchema {
  const requestedLanguage = audio.language?.trim();
  const options: LiveSchema = {
    model: defaults.model,
    interim_results: true,
    diarize: true,
    punctuate: true,
    smart_format: true,
  };

  if (requestedLanguage === "auto") {
    options.detect_language = true;
  } else {
    options.language = requestedLanguage || defaults.language;
  }

  const normalizedMime = audio.mimeType.trim().toLowerCase();
  const isRawPcm = RAW_PCM_MIME_PREFIXES.some((prefix) =>
    normalizedMime.startsWith(prefix) || normalizedMime.includes(prefix),
  );

  if (isRawPcm) {
    options.encoding = "linear16";
    if (typeof audio.sampleRate === "number" && Number.isFinite(audio.sampleRate) && audio.sampleRate > 0) {
      options.sample_rate = audio.sampleRate;
    }
    if (typeof audio.channels === "number" && Number.isFinite(audio.channels) && audio.channels > 0) {
      options.channels = audio.channels;
    }
  }

  return options;
}

type WordWithSpeaker = NonNullable<
  LiveTranscriptionEvent["channel"]["alternatives"][number]["words"]
>[number];

export function extractDominantSpeakerId(words: WordWithSpeaker[] | undefined): number | null {
  if (!words || words.length === 0) {
    return null;
  }

  const counts = new Map<number, number>();
  let dominantSpeaker: number | null = null;
  let maxCount = 0;

  for (const word of words) {
    if (typeof word.speaker !== "number" || !Number.isFinite(word.speaker)) {
      continue;
    }
    const nextCount = (counts.get(word.speaker) ?? 0) + 1;
    counts.set(word.speaker, nextCount);
    if (nextCount > maxCount) {
      maxCount = nextCount;
      dominantSpeaker = word.speaker;
    }
  }

  return dominantSpeaker;
}

export function normalizeDeepgramTranscriptEvent(
  meetingId: string,
  event: LiveTranscriptionEvent,
  generateId: () => string = randomUUID,
): TranscriptSegment | null {
  const alternative = event.channel?.alternatives?.[0];
  const text = (alternative?.transcript ?? "").trim();
  if (!text) {
    return null;
  }

  const isFinal = Boolean(event.is_final);
  const words = alternative?.words;

  const firstWordStart =
    words && words.length > 0 && typeof words[0].start === "number" && Number.isFinite(words[0].start)
      ? words[0].start
      : undefined;
  const lastWordEnd =
    words &&
    words.length > 0 &&
    typeof words[words.length - 1].end === "number" &&
    Number.isFinite(words[words.length - 1].end)
      ? words[words.length - 1].end
      : undefined;

  const eventStart = typeof event.start === "number" && Number.isFinite(event.start) ? event.start : 0;
  const eventDuration =
    typeof event.duration === "number" && Number.isFinite(event.duration) ? event.duration : 0;

  const startTime = Math.max(0, firstWordStart ?? eventStart);
  const endTime = Math.max(startTime, lastWordEnd ?? startTime + Math.max(0, eventDuration));
  const speakerId = extractDominantSpeakerId(words);

  const id = isFinal
    ? generateId()
    : `interim-${meetingId}-${Math.round(startTime * 1000)}`;

  return {
    id,
    meetingId,
    speakerId,
    text,
    startTime,
    endTime,
    isFinal,
  };
}

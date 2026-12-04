import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LiveTranscriptionEvent } from "@deepgram/sdk";
import {
  buildDeepgramLiveOptions,
  normalizeDeepgramTranscriptEvent,
} from "../../src/transcription/transcript-normalizer";

function makeTranscriptEvent(
  overrides: Partial<LiveTranscriptionEvent> = {},
): LiveTranscriptionEvent {
  return {
    type: "Results",
    channel_index: [0, 1],
    duration: 1.5,
    start: 2.0,
    is_final: false,
    speech_final: false,
    channel: {
      alternatives: [
        {
          transcript: "Hello team",
          confidence: 0.98,
          languages: ["en"],
          words: [
            {
              word: "hello",
              start: 2.1,
              end: 2.5,
              confidence: 0.99,
              language: "en",
              punctuated_word: "Hello",
              speaker: 0,
            },
            {
              word: "team",
              start: 2.6,
              end: 3.1,
              confidence: 0.97,
              language: "en",
              punctuated_word: "team",
              speaker: 0,
            },
          ],
        },
      ],
    },
    metadata: {
      request_id: "req-1",
      model_info: { name: "nova-2", version: "1", arch: "base" },
      model_uuid: "uuid-1",
    },
    ...overrides,
  };
}

describe("buildDeepgramLiveOptions", () => {
  it("does not force encoding or sample_rate for containerized MediaRecorder webm/opus", () => {
    const opts = buildDeepgramLiveOptions(
      {
        mimeType: "audio/webm;codecs=opus",
        sourceMode: "combined",
        sampleRate: 48000,
        channels: 1,
      },
      { model: "nova-2", language: "en" },
    );

    assert.equal(opts.model, "nova-2");
    assert.equal(opts.language, "en");
    assert.equal(opts.interim_results, true);
    assert.equal(opts.diarize, true);
    assert.equal(opts.encoding, undefined);
    assert.equal(opts.sample_rate, undefined);
  });

  it("sets linear16 encoding and sample_rate/channels when raw PCM is declared", () => {
    const opts = buildDeepgramLiveOptions(
      {
        mimeType: "audio/pcm;rate=16000",
        sourceMode: "microphone",
        sampleRate: 16000,
        channels: 1,
      },
      { model: "nova-2", language: "en" },
    );

    assert.equal(opts.encoding, "linear16");
    assert.equal(opts.sample_rate, 16000);
    assert.equal(opts.channels, 1);
  });
});

describe("normalizeDeepgramTranscriptEvent", () => {
  it("returns null for empty transcripts", () => {
    const event = makeTranscriptEvent({
      channel: {
        alternatives: [
          {
            transcript: "   ",
            confidence: 0,
            languages: ["en"],
            words: [],
          },
        ],
      },
    });
    assert.equal(normalizeDeepgramTranscriptEvent("m-1", event), null);
  });

  it("normalizes final event with stable UUID, dominant speakerId, and word timestamps", () => {
    const event = makeTranscriptEvent({
      is_final: true,
      channel: {
        alternatives: [
          {
            transcript: "We ship Friday.",
            confidence: 0.95,
            languages: ["en"],
            words: [
              {
                word: "we",
                start: 10.2,
                end: 10.4,
                confidence: 0.9,
                language: "en",
                punctuated_word: "We",
                speaker: 1,
              },
              {
                word: "ship",
                start: 10.5,
                end: 10.8,
                confidence: 0.96,
                language: "en",
                punctuated_word: "ship",
                speaker: 1,
              },
              {
                word: "friday",
                start: 10.9,
                end: 11.4,
                confidence: 0.95,
                language: "en",
                punctuated_word: "Friday.",
                speaker: 0,
              },
            ],
          },
        ],
      },
    });

    const segment = normalizeDeepgramTranscriptEvent("m-1", event, () => "fixed-uuid");
    assert.deepEqual(segment, {
      id: "fixed-uuid",
      meetingId: "m-1",
      speakerId: 1,
      text: "We ship Friday.",
      startTime: 10.2,
      endTime: 11.4,
      isFinal: true,
    });
  });

  it("preserves null speakerId when diarization omits speaker", () => {
    const event = makeTranscriptEvent({
      is_final: false,
      start: 4.0,
      duration: 0.8,
      channel: {
        alternatives: [
          {
            transcript: "Testing",
            confidence: 0.9,
            languages: ["en"],
            words: [],
          },
        ],
      },
    });

    const segment = normalizeDeepgramTranscriptEvent("m-2", event);
    assert.ok(segment);
    assert.equal(segment.isFinal, false);
    assert.equal(segment.speakerId, null);
    assert.equal(segment.startTime, 4.0);
    assert.equal(segment.endTime, 4.8);
  });
});

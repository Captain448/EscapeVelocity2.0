import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { LiveTranscriptionEvents, type ListenLiveClient } from "@deepgram/sdk";
import type { TranscriptSegment } from "../../../shared/contracts/transcript";
import { DeepgramTranscriptionSession } from "../../src/transcription/deepgram.service";

class MockListenLiveClient extends EventEmitter {
  public sentPayloads: Array<ArrayBufferLike | string> = [];
  public finalizeCalls = 0;
  public requestCloseCalls = 0;
  public disconnectCalls = 0;
  public keepAliveCalls = 0;

  send(data: ArrayBufferLike | string): void {
    this.sentPayloads.push(data);
  }

  finalize(): void {
    this.finalizeCalls += 1;
  }

  requestClose(): void {
    this.requestCloseCalls += 1;
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }

  keepAlive(): void {
    this.keepAliveCalls += 1;
  }
}

describe("DeepgramTranscriptionSession", () => {
  it("forwards audio after Open, deduplicates final segments, ignores UtteranceEnd, and flushes on finalizeAndClose", async () => {
    const client = new MockListenLiveClient();
    const interims: TranscriptSegment[] = [];
    const finals: TranscriptSegment[] = [];
    let readyCount = 0;
    let closeCount = 0;

    const session = new DeepgramTranscriptionSession(
      "m-dg-1",
      client as unknown as ListenLiveClient,
      {
        onReady: () => {
          readyCount += 1;
        },
        onInterimSegment: (seg) => interims.push(seg),
        onFinalSegment: (seg) => finals.push(seg),
        onError: () => {
          assert.fail("Unexpected error callback");
        },
        onClose: () => {
          closeCount += 1;
        },
      },
      60_000,
    );

    assert.equal(session.getState(), "connecting");
    // Audio before open must not be sent.
    session.sendAudio(Buffer.from([1, 2, 3]));
    assert.equal(client.sentPayloads.length, 0);

    client.emit(LiveTranscriptionEvents.Open);
    assert.equal(readyCount, 1);
    assert.equal(session.getState(), "open");

    session.sendAudio(Buffer.from([4, 5, 6, 7]));
    assert.equal(client.sentPayloads.length, 1);

    // Interim transcript
    client.emit(LiveTranscriptionEvents.Transcript, {
      type: "Results",
      channel_index: [0, 1],
      start: 0.2,
      duration: 0.4,
      is_final: false,
      channel: {
        alternatives: [{ transcript: "Hel", confidence: 0.8, languages: ["en"], words: [] }],
      },
    });
    assert.equal(interims.length, 1);

    // Duplicate final transcripts (same start, end, text) should be emitted once
    const finalPayload = {
      type: "Results",
      channel_index: [0, 1],
      start: 0.2,
      duration: 0.9,
      is_final: true,
      channel: {
        alternatives: [
          {
            transcript: "Hello world.",
            confidence: 0.99,
            languages: ["en"],
            words: [
              { word: "hello", start: 0.2, end: 0.5, confidence: 0.99, language: "en", punctuated_word: "Hello", speaker: 0 },
              { word: "world", start: 0.6, end: 1.1, confidence: 0.99, language: "en", punctuated_word: "world.", speaker: 0 },
            ],
          },
        ],
      },
    };
    client.emit(LiveTranscriptionEvents.Transcript, finalPayload);
    client.emit(LiveTranscriptionEvents.Transcript, finalPayload);
    client.emit(LiveTranscriptionEvents.UtteranceEnd, { type: "UtteranceEnd" });
    assert.equal(finals.length, 1);

    // Finalize should call finalize() + requestClose() and wait for Close
    const finalizePromise = session.finalizeAndClose(1_000);
    assert.equal(client.finalizeCalls, 1);
    assert.equal(client.requestCloseCalls, 1);

    // Simulate flushed final utterance arriving before Close
    client.emit(LiveTranscriptionEvents.Transcript, {
      type: "Results",
      channel_index: [0, 1],
      start: 1.3,
      duration: 0.6,
      is_final: true,
      from_finalize: true,
      channel: {
        alternatives: [
          {
            transcript: "Goodbye.",
            confidence: 0.98,
            languages: ["en"],
            words: [
              { word: "goodbye", start: 1.3, end: 1.9, confidence: 0.98, language: "en", punctuated_word: "Goodbye.", speaker: 1 },
            ],
          },
        ],
      },
    });
    client.emit(LiveTranscriptionEvents.Close, { code: 1000, reason: "OK" });

    const result = await finalizePromise;
    assert.deepEqual(result, { timedOut: false });
    assert.equal(finals.length, 2);
    assert.equal(finals[1].text, "Goodbye.");
    assert.equal(closeCount, 1);
    assert.equal(session.getState(), "closed");
  });

  it("forces disconnect when finalizeAndClose times out", async () => {
    const client = new MockListenLiveClient();
    const session = new DeepgramTranscriptionSession(
      "m-dg-2",
      client as unknown as ListenLiveClient,
      {
        onReady: () => {},
        onInterimSegment: () => {},
        onFinalSegment: () => {},
        onError: () => {},
        onClose: () => {},
      },
      60_000,
    );

    client.emit(LiveTranscriptionEvents.Open);
    const result = await session.finalizeAndClose(30);
    assert.deepEqual(result, { timedOut: true });
    assert.equal(client.disconnectCalls, 1);
    assert.equal(session.getState(), "closed");
  });
});

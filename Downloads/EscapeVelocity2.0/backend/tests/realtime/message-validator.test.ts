import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAndValidateClientMessage } from "../../src/websocket/message-validator";

describe("parseAndValidateClientMessage", () => {
  it("accepts a valid audio.start message", () => {
    const res = parseAndValidateClientMessage(
      JSON.stringify({
        type: "audio.start",
        meetingId: "meeting-123",
        audio: {
          mimeType: "audio/webm;codecs=opus",
          sourceMode: "combined",
          sampleRate: 48000,
          channels: 1,
        },
      }),
    );

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.message.type, "audio.start");
      assert.equal(res.message.meetingId, "meeting-123");
    }
  });

  it("accepts a valid audio.stop message", () => {
    const res = parseAndValidateClientMessage(
      JSON.stringify({
        type: "audio.stop",
        meetingId: "meeting-123",
      }),
    );
    assert.equal(res.ok, true);
  });

  it("rejects malformed JSON", () => {
    const res = parseAndValidateClientMessage("{not-json");
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, "MALFORMED_JSON");
    }
  });

  it("rejects invalid sourceMode", () => {
    const res = parseAndValidateClientMessage(
      JSON.stringify({
        type: "audio.start",
        meetingId: "meeting-123",
        audio: {
          mimeType: "audio/webm",
          sourceMode: "bluetooth",
        },
      }),
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, "INVALID_AUDIO_START");
    }
  });

  it("accepts audio.pause and audio.resume messages", () => {
    const pauseRes = parseAndValidateClientMessage(
      JSON.stringify({ type: "audio.pause", meetingId: "meeting-123" }),
    );
    assert.equal(pauseRes.ok, true);

    const resumeRes = parseAndValidateClientMessage(
      JSON.stringify({ type: "audio.resume", meetingId: "meeting-123" }),
    );
    assert.equal(resumeRes.ok, true);
  });

  it("rejects unexpected message types", () => {
    const res = parseAndValidateClientMessage(
      JSON.stringify({
        type: "audio.unknown_control",
        meetingId: "meeting-123",
      }),
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, "UNSUPPORTED_MESSAGE_TYPE");
    }
  });
});

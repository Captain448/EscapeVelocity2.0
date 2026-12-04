export interface MixedAudioResult {
  stream: MediaStream;
  sampleRate: number;
  channels: number;
  stop: () => void;
}

/**
 * Mixes microphone and shared tab audio streams into a single MediaStream
 * using Web Audio API. Connects each source exactly once to avoid doubling/echo.
 */
export async function mixAudioStreams(
  micStream: MediaStream,
  tabStream: MediaStream
): Promise<MixedAudioResult> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;

  if (!AudioCtx) {
    throw new Error("Web Audio API (AudioContext) is not supported in this browser.");
  }

  const audioContext = new AudioCtx();
  if (audioContext.state === "suspended") {
    await audioContext.resume();
  }

  const destination = audioContext.createMediaStreamDestination();
  const micSource = audioContext.createMediaStreamSource(micStream);
  const tabSource = audioContext.createMediaStreamSource(tabStream);

  // Connect each source exactly once to the destination node.
  micSource.connect(destination);
  tabSource.connect(destination);

  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;

    try {
      micSource.disconnect();
    } catch {
      // Ignore already disconnected errors during teardown.
    }
    try {
      tabSource.disconnect();
    } catch {
      // Ignore already disconnected errors during teardown.
    }

    for (const track of destination.stream.getTracks()) {
      track.stop();
    }
    for (const track of micStream.getTracks()) {
      track.stop();
    }
    for (const track of tabStream.getTracks()) {
      track.stop();
    }

    if (audioContext.state !== "closed") {
      void audioContext.close().catch(() => {
        // Ignore close errors if context was already closing.
      });
    }
  };

  return {
    stream: destination.stream,
    sampleRate: audioContext.sampleRate,
    channels: destination.channelCount || 2,
    stop,
  };
}

export interface MixedExtensionAudio {
  stream: MediaStream;
  sampleRate: number;
  channels: number;
  stop: () => void;
}

/**
 * Prepares audio routing inside the MV3 offscreen document:
 * - Routes captured tab audio back to speakers (audioContext.destination) so the user
 *   continues to hear the meeting (Chrome mutes tab playback during tabCapture otherwise).
 * - Mixes tab + optional microphone into a single MediaStreamAudioDestinationNode
 *   without routing microphone to speakers (avoiding local echo).
 */
export async function prepareMixedAudioStream(params: {
  tabStream?: MediaStream | null;
  micStream?: MediaStream | null;
}): Promise<MixedExtensionAudio> {
  const { tabStream, micStream } = params;
  if (!tabStream && !micStream) {
    throw new Error("At least one audio stream (tab or microphone) is required.");
  }

  const audioContext = new AudioContext();
  if (audioContext.state === "suspended") {
    await audioContext.resume();
  }

  const destination = audioContext.createMediaStreamDestination();
  const sources: MediaStreamAudioSourceNode[] = [];

  if (tabStream) {
    const tabSource = audioContext.createMediaStreamSource(tabStream);
    sources.push(tabSource);
    tabSource.connect(destination);
    // Keep tab audio audible to the user while captured in MV3 tabCapture.
    tabSource.connect(audioContext.destination);
  }

  if (micStream) {
    const micSource = audioContext.createMediaStreamSource(micStream);
    sources.push(micSource);
    micSource.connect(destination);
  }

  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const src of sources) {
      try {
        src.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    }
    for (const track of destination.stream.getTracks()) {
      track.stop();
    }
    if (audioContext.state !== "closed") {
      void audioContext.close().catch(() => {});
    }
  };

  return {
    stream: destination.stream,
    sampleRate: audioContext.sampleRate,
    channels: destination.channelCount || 2,
    stop,
  };
}

export interface MicrophoneCaptureHandle {
  stream: MediaStream;
  stop: () => void;
}

export async function captureMicrophoneAudio(): Promise<MicrophoneCaptureHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });

  if (stream.getAudioTracks().length === 0) {
    for (const track of stream.getTracks()) track.stop();
    throw new Error("Microphone stream opened without any audio tracks.");
  }

  return {
    stream,
    stop: () => {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore already stopped tracks.
        }
      }
    },
  };
}

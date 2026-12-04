export interface TabCaptureHandle {
  stream: MediaStream;
  stop: () => void;
}

/**
 * Captures browser-tab audio inside an MV3 offscreen document using a streamId
 * obtained from chrome.tabCapture.getMediaStreamId() after a valid user gesture.
 */
export async function captureTabAudioFromStreamId(
  streamId: string,
): Promise<TabCaptureHandle> {
  if (!streamId) {
    throw new Error("Missing tab capture streamId.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: streamId,
      },
    } as unknown as MediaTrackConstraints,
    video: false,
  });

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    for (const track of stream.getTracks()) track.stop();
    throw new Error(
      "No audio track found in the captured browser tab. Ensure the tab is playing or configured for audio.",
    );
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

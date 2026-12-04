const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
] as const;

export function selectExtensionMimeType(): string {
  for (const mime of MIME_CANDIDATES) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  throw new Error("No supported MediaRecorder audio MIME type is available in Chrome.");
}

export interface AudioStreamRecorder {
  mimeType: string;
  pause: () => void;
  resume: () => void;
  stop: () => Promise<void>;
}

export function startAudioChunkRecorder(params: {
  stream: MediaStream;
  timesliceMs?: number;
  onChunk: (chunk: Blob) => void;
  onError: (message: string) => void;
}): AudioStreamRecorder {
  const mimeType = selectExtensionMimeType();
  const recorder = new MediaRecorder(params.stream, { mimeType });
  const reportedMime = recorder.mimeType || mimeType;

  recorder.addEventListener("dataavailable", (event: BlobEvent) => {
    if (event.data && event.data.size > 0) {
      params.onChunk(event.data);
    }
  });

  recorder.addEventListener("error", () => {
    params.onError("MediaRecorder failed while encoding audio chunks.");
  });

  recorder.start(params.timesliceMs ?? 250);

  return {
    mimeType: reportedMime,
    pause: () => {
      if (recorder.state === "recording") {
        recorder.pause();
      }
    },
    resume: () => {
      if (recorder.state === "paused") {
        recorder.resume();
      }
    },
    stop: () =>
      new Promise<void>((resolve) => {
        if (recorder.state === "inactive") {
          resolve();
          return;
        }
        const handleStop = () => {
          recorder.removeEventListener("stop", handleStop);
          resolve();
        };
        recorder.addEventListener("stop", handleStop);
        try {
          recorder.stop();
        } catch {
          recorder.removeEventListener("stop", handleStop);
          resolve();
        }
      }),
  };
}

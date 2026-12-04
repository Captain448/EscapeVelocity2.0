export interface AudioLevelSnapshot {
  rms: number; // 0..100
  peak: number; // 0..100
  bands: number[]; // 16 normalized bars 0..100
}

export interface AudioMeterHandle {
  stop: () => void;
}

const BAND_COUNT = 16;

/**
 * Attaches a non-intrusive AnalyserNode to a MediaStream (never connected to speaker output)
 * and streams normalized RMS/peak/frequency bar levels via requestAnimationFrame.
 */
export function startAudioLevelMeter(
  stream: MediaStream,
  onLevel: (snapshot: AudioLevelSnapshot) => void
): AudioMeterHandle {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;

  if (!AudioCtx || stream.getAudioTracks().length === 0) {
    return { stop: () => {} };
  }

  const audioContext = new AudioCtx();
  if (audioContext.state === "suspended") {
    void audioContext.resume().catch(() => {});
  }

  const source = audioContext.createMediaStreamSource(stream);
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.72;

  // Connect ONLY to analyser (never destination) so we never cause speaker feedback.
  source.connect(analyser);

  const timeDomain = new Uint8Array(analyser.fftSize);
  const freqData = new Uint8Array(analyser.frequencyBinCount);
  let rafId = 0;
  let stopped = false;

  const tick = () => {
    if (stopped) return;

    analyser.getByteTimeDomainData(timeDomain);
    analyser.getByteFrequencyData(freqData);

    let sumSquares = 0;
    let maxDeviation = 0;
    for (let i = 0; i < timeDomain.length; i++) {
      const normalized = (timeDomain[i] - 128) / 128;
      sumSquares += normalized * normalized;
      const abs = Math.abs(normalized);
      if (abs > maxDeviation) {
        maxDeviation = abs;
      }
    }

    const rmsFloat = Math.sqrt(sumSquares / timeDomain.length);
    const rms = Math.min(100, Math.round(rmsFloat * 280));
    const peak = Math.min(100, Math.round(maxDeviation * 125));

    const bands: number[] = [];
    const usableBins = Math.min(freqData.length, 64);
    const binsPerBand = Math.max(1, Math.floor(usableBins / BAND_COUNT));
    for (let b = 0; b < BAND_COUNT; b++) {
      let bandMax = 0;
      const start = b * binsPerBand;
      const end = Math.min(usableBins, start + binsPerBand);
      for (let j = start; j < end; j++) {
        if (freqData[j] > bandMax) {
          bandMax = freqData[j];
        }
      }
      bands.push(Math.round((bandMax / 255) * 100));
    }

    onLevel({ rms, peak, bands });
    rafId = window.requestAnimationFrame(tick);
  };

  rafId = window.requestAnimationFrame(tick);

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      if (audioContext.state !== "closed") {
        void audioContext.close().catch(() => {});
      }
      onLevel({ rms: 0, peak: 0, bands: Array(BAND_COUNT).fill(0) });
    },
  };
}

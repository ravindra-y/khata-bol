// noise.ts — Web Audio AnalyserNode ambient level meter
export interface NoiseSample {
  level: number; // 0..1 RMS
  noisy: boolean;
}

export interface NoiseMeter {
  start: (onSample: (sample: NoiseSample) => void) => Promise<void>;
  stop: () => void;
  isRunning: () => boolean;
}

const HIGH_LEVEL_THRESHOLD = 0.22;
const SUSTAINED_HIGH_COUNT = 8; // 0.8s at 10Hz
const SAMPLE_INTERVAL_MS = 100; // 10 updates/s

export function createNoiseMeter(): NoiseMeter {
  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let timerId: ReturnType<typeof setInterval> | null = null;
  let highStreak = 0;

  function stop(): void {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    if (source) {
      try {
        source.disconnect();
      } catch {
        // ignore
      }
      source = null;
    }
    if (analyser) {
      try {
        analyser.disconnect();
      } catch {
        // ignore
      }
      analyser = null;
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      stream = null;
    }
    highStreak = 0;
  }

  async function start(onSample: (sample: NoiseSample) => void): Promise<void> {
    stop();
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      return;
    }

    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new AudioCtx();
    source = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);

    const buffer = new Uint8Array(analyser.fftSize);
    highStreak = 0;

    timerId = setInterval(() => {
      if (!analyser) return;
      analyser.getByteTimeDomainData(buffer);

      let sumSq = 0;
      for (let i = 0; i < buffer.length; i++) {
        const centered = (buffer[i] - 128) / 128;
        sumSq += centered * centered;
      }
      const rms = Math.sqrt(sumSq / buffer.length);
      const level = Math.min(1, Math.max(0, rms * 2.5));

      if (level >= HIGH_LEVEL_THRESHOLD) {
        highStreak = Math.min(SUSTAINED_HIGH_COUNT + 4, highStreak + 1);
      } else {
        highStreak = Math.max(0, highStreak - 1);
      }

      onSample({
        level,
        noisy: highStreak >= SUSTAINED_HIGH_COUNT,
      });
    }, SAMPLE_INTERVAL_MS);
  }

  function isRunning(): boolean {
    return timerId !== null;
  }

  return { start, stop, isRunning };
}

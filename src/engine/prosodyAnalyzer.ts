// Pure local Web Audio DSP engine for chunk shadowing rhythm & intonation analysis.
// Zero network/API calls, speaker pitch-normalized (semitones relative to median f0)
// so male and female voices are scored fairly against any tutor.

export interface ProsodyTrack {
  durationMs: number;
  energyEnv: number[]; // Length 64, normalized 0..1 syllable loudness envelope
  pitchSt: Array<number | null>; // Length 64, semitones relative to speaker median (-7..+7), null = unvoiced
  stressPeaks: number[]; // Normalized positions (0..1) of detected syllable stress peaks
  medianHz: number;
  voicedRatio: number;
  source: 'audio' | 'estimated';
}

export interface ProsodyScoreResult {
  overallScore: number; // 0..100
  rhythmScore: number; // 0..100
  intonationScore: number; // 0..100
  pacingRatio: number; // learnerDuration / teacherDuration
  grade: 'S' | 'A' | 'B' | 'C';
  pointDiffs: number[]; // Length 64, 0 (exact match) .. 1 (large mismatch)
  feedbackEn: string;
  feedbackZh: string;
  tooQuiet?: boolean;
}

export const PROSODY_BINS = 64;

const MIN_PITCH_HZ = 75;
const MAX_PITCH_HZ = 420;
const PITCH_CLARITY_THRESHOLD = 0.52;
const MAX_SEMITONE_RANGE = 7.5;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

/**
 * Detect fundamental frequency (Hz) from a single mono audio frame using
 * Normalized Square Difference Function (McLeod / YIN-style clarity peak).
 * Fast enough for real-time 60 FPS live mic tracing and offline decoding.
 */
export function detectFramePitchHz(
  frame: Float32Array,
  sampleRate: number,
  minRms = 0.012
): {hz: number | null; rms: number; clarity: number} {
  const n = frame.length;
  if (n < 128 || sampleRate <= 0) {
    return {hz: null, rms: 0, clarity: 0};
  }

  // Remove DC offset and compute RMS
  let mean = 0;
  for (let i = 0; i < n; i++) mean += frame[i];
  mean /= n;

  let energy = 0;
  for (let i = 0; i < n; i++) {
    const x = frame[i] - mean;
    energy += x * x;
  }
  const rms = Math.sqrt(energy / n);
  if (rms < minRms) {
    return {hz: null, rms, clarity: 0};
  }

  const minLag = Math.max(16, Math.floor(sampleRate / MAX_PITCH_HZ));
  const maxLag = Math.min(Math.floor(n * 0.55), Math.ceil(sampleRate / MIN_PITCH_HZ));
  if (maxLag <= minLag + 2) {
    return {hz: null, rms, clarity: 0};
  }

  // Compute NSDF(lag) = 2 * sum(x[i]*x[i+lag]) / (sum(x[i]^2) + sum(x[i+lag]^2))
  const nsdf = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let acf = 0;
    let norm = 0;
    const limit = n - lag;
    // Stride 2 for large frames keeps CPU tiny with negligible pitch error
    const stride = n > 1024 ? 2 : 1;
    for (let i = 0; i < limit; i += stride) {
      const a = frame[i] - mean;
      const b = frame[i + lag] - mean;
      acf += a * b;
      norm += a * a + b * b;
    }
    nsdf[lag] = norm > 1e-9 ? (2 * acf) / norm : 0;
  }

  // Find key local maxima in NSDF; prefer the first strong peak (avoids octave-down errors)
  let globalMax = 0;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (nsdf[lag] > globalMax) globalMax = nsdf[lag];
  }

  if (globalMax < PITCH_CLARITY_THRESHOLD) {
    return {hz: null, rms, clarity: globalMax};
  }

  const pickThreshold = Math.max(PITCH_CLARITY_THRESHOLD, globalMax * 0.84);
  let bestLag = -1;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    const v = nsdf[lag];
    if (v >= pickThreshold && v >= nsdf[lag - 1] && v >= nsdf[lag + 1]) {
      bestLag = lag;
      break;
    }
  }

  if (bestLag < 0) {
    return {hz: null, rms, clarity: globalMax};
  }

  // Parabolic interpolation around bestLag for sub-sample frequency precision
  const y0 = nsdf[bestLag - 1];
  const y1 = nsdf[bestLag];
  const y2 = nsdf[bestLag + 1];
  const denom = 2 * (y0 - 2 * y1 + y2);
  const delta = Math.abs(denom) > 1e-9 ? clamp((y0 - y2) / denom, -0.5, 0.5) : 0;
  const refinedLag = bestLag + delta;
  const hz = sampleRate / refinedLag;

  if (!Number.isFinite(hz) || hz < MIN_PITCH_HZ || hz > MAX_PITCH_HZ) {
    return {hz: null, rms, clarity: y1};
  }

  return {hz, rms, clarity: y1};
}

/**
 * Decode a Blob (from MediaRecorder) or base64 audio string (from Gemini TTS)
 * into mono PCM Float32Array samples.
 */
export async function decodeAudioBlobToMono(
  blob: Blob
): Promise<{samples: Float32Array; sampleRate: number}> {
  const arrayBuffer = await blob.arrayBuffer();
  return decodeArrayBufferToMono(arrayBuffer);
}

export async function decodeBase64AudioToMono(
  base64: string,
  mimeType = 'audio/wav'
): Promise<{samples: Float32Array; sampleRate: number}> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  // Keep mimeType referenced cleanly if needed for blob fallback
  void mimeType;
  return decodeArrayBufferToMono(bytes.buffer);
}

async function decodeArrayBufferToMono(
  buffer: ArrayBuffer
): Promise<{samples: Float32Array; sampleRate: number}> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext})
      .webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is unavailable in this browser.');
  }
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(buffer.slice(0));
    const length = decoded.length;
    const mono = new Float32Array(length);
    const channels = decoded.numberOfChannels;
    for (let ch = 0; ch < channels; ch++) {
      const chData = decoded.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += chData[i] / channels;
      }
    }
    return {samples: mono, sampleRate: decoded.sampleRate};
  } finally {
    void ctx.close().catch(() => {
      // Ignore close error
    });
  }
}

/**
 * Extract normalized 64-bin Rhythm Envelope + Speaker-Normalized Intonation (semitones)
 * from mono PCM audio samples, automatically trimming leading & trailing silence.
 */
export function extractProsodyFromSamples(
  samples: Float32Array,
  sampleRate: number,
  playbackRate = 1.0
): ProsodyTrack {
  const winSize = Math.max(512, Math.round(sampleRate * 0.032)); // ~32ms window
  const hopSize = Math.max(128, Math.round(sampleRate * 0.012)); // ~12ms hop

  const rawRms: number[] = [];
  const rawPitch: Array<number | null> = [];
  const frameBuf = new Float32Array(winSize);

  for (let start = 0; start + winSize <= samples.length; start += hopSize) {
    frameBuf.set(samples.subarray(start, start + winSize));
    const {hz, rms} = detectFramePitchHz(frameBuf, sampleRate, 0.01);
    rawRms.push(rms);
    rawPitch.push(hz);
  }

  if (rawRms.length === 0) {
    return createEmptyProsodyTrack();
  }

  const peakRms = Math.max(...rawRms, 1e-5);
  if (peakRms < 0.012) {
    return createEmptyProsodyTrack();
  }

  // Trim leading and trailing silence so start/end button delay never harms rhythm comparison
  const activeThreshold = Math.max(0.012, peakRms * 0.14);
  let firstActive = 0;
  let lastActive = rawRms.length - 1;
  while (firstActive < rawRms.length && rawRms[firstActive] < activeThreshold) {
    firstActive++;
  }
  while (lastActive > firstActive && rawRms[lastActive] < activeThreshold) {
    lastActive--;
  }

  const padFrames = Math.min(4, Math.floor(rawRms.length * 0.05));
  firstActive = Math.max(0, firstActive - padFrames);
  lastActive = Math.min(rawRms.length - 1, lastActive + padFrames);

  const trimmedRms = rawRms.slice(firstActive, lastActive + 1);
  const trimmedPitch = rawPitch.slice(firstActive, lastActive + 1);

  if (trimmedRms.length < 4) {
    return createEmptyProsodyTrack();
  }

  // 3-frame median filter on raw pitch to strip single-frame octave glitches
  const cleanedPitch: Array<number | null> = trimmedPitch.map((p, idx) => {
    if (p === null) return null;
    const neighbors: number[] = [];
    for (let k = -1; k <= 1; k++) {
      const v = trimmedPitch[idx + k];
      if (v !== null && v !== undefined) neighbors.push(v);
    }
    return neighbors.length >= 2 ? median(neighbors) : p;
  });

  const validPitches = cleanedPitch.filter((p): p is number => p !== null);
  const medianHz = validPitches.length > 0 ? median(validPitches) : 165;

  // Convert pitch Hz to speaker-independent semitones relative to speaker median
  const rawSt: Array<number | null> = cleanedPitch.map((hz) => {
    if (hz === null || medianHz <= 0) return null;
    const st = 12 * Math.log2(hz / medianHz);
    return clamp(st, -MAX_SEMITONE_RANGE, MAX_SEMITONE_RANGE);
  });

  // Normalize energy envelope using 95th percentile so a single pop doesn't crush the curve
  const sortedRms = [...trimmedRms].sort((a, b) => a - b);
  const refPeak = Math.max(
    1e-5,
    sortedRms[Math.min(sortedRms.length - 1, Math.floor(sortedRms.length * 0.96))]
  );
  const normRms = trimmedRms.map((r) => clamp(r / refPeak, 0, 1));

  // Resample both energy and pitch to PROSODY_BINS (64) evenly spaced frames
  const energyEnv: number[] = [];
  const pitchSt: Array<number | null> = [];
  const srcLen = normRms.length;

  for (let b = 0; b < PROSODY_BINS; b++) {
    const t0 = (b / PROSODY_BINS) * srcLen;
    const t1 = ((b + 1) / PROSODY_BINS) * srcLen;
    const i0 = Math.max(0, Math.floor(t0));
    const i1 = Math.min(srcLen - 1, Math.max(i0, Math.ceil(t1) - 1));

    let eSum = 0;
    let eCnt = 0;
    const pVals: number[] = [];
    for (let i = i0; i <= i1; i++) {
      eSum += normRms[i];
      eCnt++;
      const pv = rawSt[i];
      if (pv !== null) pVals.push(pv);
    }

    energyEnv.push(eCnt > 0 ? eSum / eCnt : 0);
    pitchSt.push(pVals.length > 0 ? median(pVals) : null);
  }

  // Smooth energy envelope slightly for clean rhythmic contours
  const smoothedEnergy = energyEnv.map((_, i) => {
    const a = energyEnv[Math.max(0, i - 1)];
    const b = energyEnv[i];
    const c = energyEnv[Math.min(PROSODY_BINS - 1, i + 1)];
    return a * 0.25 + b * 0.5 + c * 0.25;
  });

  // Smooth voiced pitch lightly across adjacent voiced bins
  const smoothedPitch: Array<number | null> = pitchSt.map((v, i) => {
    if (v === null) return null;
    const prev = pitchSt[i - 1];
    const next = pitchSt[i + 1];
    let sum = v * 2;
    let weight = 2;
    if (prev !== null && prev !== undefined) {
      sum += prev;
      weight += 1;
    }
    if (next !== null && next !== undefined) {
      sum += next;
      weight += 1;
    }
    return clamp(sum / weight, -MAX_SEMITONE_RANGE, MAX_SEMITONE_RANGE);
  });

  // Detect syllable stress peaks on smoothedEnergy
  const stressPeaks = detectStressPeaks(smoothedEnergy);

  const rawDurationMs = ((lastActive - firstActive + 1) * hopSize * 1000) / sampleRate;
  const effectiveDurationMs = rawDurationMs / Math.max(0.4, playbackRate);
  const voicedBins = smoothedPitch.filter((p) => p !== null).length;

  return {
    durationMs: Math.round(effectiveDurationMs),
    energyEnv: smoothedEnergy,
    pitchSt: smoothedPitch,
    stressPeaks,
    medianHz: Math.round(medianHz),
    voicedRatio: voicedBins / PROSODY_BINS,
    source: 'audio',
  };
}

function detectStressPeaks(env: number[]): number[] {
  const peaks: number[] = [];
  const minSeparation = 5; // out of 64 bins
  let lastPeakBin = -minSeparation;

  for (let i = 2; i < env.length - 2; i++) {
    const v = env[i];
    if (
      v >= 0.34 &&
      v >= env[i - 1] &&
      v >= env[i + 1] &&
      v > env[i - 2] * 1.03 &&
      v >= env[i + 2]
    ) {
      if (i - lastPeakBin >= minSeparation) {
        peaks.push(i / (env.length - 1));
        lastPeakBin = i;
      } else if (peaks.length > 0) {
        const prevIdx = Math.round(peaks[peaks.length - 1] * (env.length - 1));
        if (v > env[prevIdx]) {
          peaks[peaks.length - 1] = i / (env.length - 1);
          lastPeakBin = i;
        }
      }
    }
  }
  return peaks;
}

function createEmptyProsodyTrack(): ProsodyTrack {
  return {
    durationMs: 0,
    energyEnv: new Array(PROSODY_BINS).fill(0),
    pitchSt: new Array(PROSODY_BINS).fill(null),
    stressPeaks: [],
    medianHz: 0,
    voicedRatio: 0,
    source: 'audio',
  };
}

/**
 * Deterministic fallback prosody reference derived from chunk text + target word
 * whenever Browser TTS is active (which does not expose raw WAV bytes).
 */
export function estimateProsodyFromText(
  chunkText: string,
  targetWord = '',
  playbackRate = 0.85
): ProsodyTrack {
  const words = chunkText
    .replace(/[^a-zA-Z0-9'\-\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) {
    return createEmptyProsodyTrack();
  }

  const targetLower = targetWord.toLowerCase();
  const functionWords = new Set([
    'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from',
    'and', 'or', 'but', 'is', 'are', 'was', 'were', 'be', 'it', 'you', 'your',
    'my', 'his', 'her', 'our', 'their', 'this', 'that', 'as', 'if', 'so',
  ]);

  // Estimate syllables per word for realistic rhythmic beats
  interface Beat {
    pos: number; // 0..1
    stress: number; // 0.3..1.0
    pitchSt: number; // -3..+4
  }

  const beats: Beat[] = [];
  let totalSyllables = 0;
  const wordMeta = words.map((w) => {
    const clean = w.toLowerCase().replace(/[^a-z]/g, '');
    const vowelGroups = clean.match(/[aeiouy]+/g);
    const sylCount = Math.max(1, vowelGroups ? vowelGroups.length : 1);
    const isTarget =
      targetLower.length > 0 &&
      (targetLower.includes(clean) || clean.includes(targetLower));
    const isContent = !functionWords.has(clean) || isTarget;
    totalSyllables += sylCount;
    return {sylCount, isTarget, isContent};
  });

  let cursor = 0;
  const isQuestion = chunkText.trim().endsWith('?');

  for (let wIdx = 0; wIdx < wordMeta.length; wIdx++) {
    const wm = wordMeta[wIdx];
    for (let s = 0; s < wm.sylCount; s++) {
      const progress = (cursor + 0.5) / Math.max(1, totalSyllables);
      const primarySyl = s === 0;
      const baseStress = wm.isTarget && primarySyl
        ? 0.96
        : wm.isContent && primarySyl
          ? 0.78
          : 0.42;

      // Natural English declarative intonation: gentle opening lift, peak on content/target word, smooth terminal fall (or rise for '?')
      let pitch = (wm.isTarget && primarySyl ? 2.8 : wm.isContent && primarySyl ? 1.4 : -0.4);
      if (progress > 0.75) {
        pitch += isQuestion ? 2.6 * ((progress - 0.75) / 0.25) : -2.6 * ((progress - 0.75) / 0.25);
      } else if (progress < 0.2) {
        pitch += 0.5;
      }

      beats.push({
        pos: progress,
        stress: baseStress,
        pitchSt: clamp(pitch, -4.5, 4.5),
      });
      cursor++;
    }
  }

  const energyEnv = new Array(PROSODY_BINS).fill(0);
  const pitchSt: Array<number | null> = new Array(PROSODY_BINS).fill(null);
  const width = Math.max(0.045, 0.42 / Math.max(2, totalSyllables));

  for (let b = 0; b < PROSODY_BINS; b++) {
    const t = b / (PROSODY_BINS - 1);
    let e = 0.08;
    let pNum = 0;
    let pDen = 0;
    for (const beat of beats) {
      const dist = (t - beat.pos) / width;
      const g = Math.exp(-0.5 * dist * dist);
      e = Math.max(e, beat.stress * g);
      pNum += beat.pitchSt * g;
      pDen += g;
    }
    energyEnv[b] = clamp(e, 0.05, 1);
    pitchSt[b] = pDen > 0.14 ? clamp(pNum / pDen, -5, 5) : null;
  }

  const stressPeaks = beats
    .filter((b) => b.stress >= 0.65)
    .map((b) => b.pos);

  const estDurationMs = Math.round(
    (Math.max(900, totalSyllables * 245)) / Math.max(0.45, playbackRate)
  );

  return {
    durationMs: estDurationMs,
    energyEnv,
    pitchSt,
    stressPeaks,
    medianHz: 190,
    voicedRatio: 0.82,
    source: 'estimated',
  };
}

/**
 * Fill short unvoiced gaps via linear interpolation for smooth comparison & rendering,
 * without inventing pitch across huge silent regions.
 */
function interpolateSmallPitchGaps(
  pitchSt: Array<number | null>,
  maxGap = 5
): Array<number | null> {
  const out = [...pitchSt];
  let i = 0;
  while (i < out.length) {
    if (out[i] !== null) {
      i++;
      continue;
    }
    const start = i;
    while (i < out.length && out[i] === null) i++;
    const end = i;
    const gapLen = end - start;
    if (
      gapLen <= maxGap &&
      start > 0 &&
      end < out.length &&
      out[start - 1] !== null &&
      out[end] !== null
    ) {
      const v0 = out[start - 1]!;
      const v1 = out[end]!;
      for (let k = start; k < end; k++) {
        const frac = (k - start + 1) / (gapLen + 1);
        out[k] = v0 + (v1 - v0) * frac;
      }
    }
  }
  return out;
}

/**
 * Compare learner shadowing prosody against the teacher reference track.
 * Scores Rhythm (syllable envelope + beat peaks + pacing) and Intonation
 * (speaker-normalized semitone contour + expressiveness), plus 64-bin pointDiffs
 * to color the dynamic visual difference ribbon.
 */
export function compareProsody(
  teacher: ProsodyTrack,
  learner: ProsodyTrack
): ProsodyScoreResult {
  if (learner.durationMs < 220 || learner.voicedRatio < 0.08) {
    return {
      overallScore: 0,
      rhythmScore: 0,
      intonationScore: 0,
      pacingRatio: 0,
      grade: 'C',
      pointDiffs: new Array(PROSODY_BINS).fill(1),
      feedbackEn:
        'Your voice was too quiet or short to score. Speak clearly into the mic and try again.',
      feedbackZh:
        '未检测到清晰的人声跟读（声音过小或过短），请靠近麦克风完整朗读语块再测一次。',
      tooQuiet: true,
    };
  }

  // 1. Optimal small time-shift alignment (-4..+4 bins) for fair envelope comparison
  let bestShift = 0;
  let bestCorr = -Infinity;
  for (let shift = -4; shift <= 4; shift++) {
    let dot = 0;
    let nA = 0;
    let nB = 0;
    for (let i = 0; i < PROSODY_BINS; i++) {
      const j = clamp(i + shift, 0, PROSODY_BINS - 1);
      const a = teacher.energyEnv[i];
      const b = learner.energyEnv[j];
      dot += a * b;
      nA += a * a;
      nB += b * b;
    }
    const corr = nA > 1e-6 && nB > 1e-6 ? dot / Math.sqrt(nA * nB) : 0;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestShift = shift;
    }
  }

  // Envelope cosine + L1 rhythm match
  let l1Sum = 0;
  for (let i = 0; i < PROSODY_BINS; i++) {
    const j = clamp(i + bestShift, 0, PROSODY_BINS - 1);
    l1Sum += Math.abs(teacher.energyEnv[i] - learner.energyEnv[j]);
  }
  const envL1Sim = clamp(1 - l1Sum / PROSODY_BINS / 0.58, 0, 1);
  const envCosSim = clamp((bestCorr - 0.55) / 0.43, 0, 1);

  // Stress peak alignment
  let peakSim = 0.72;
  if (teacher.stressPeaks.length > 0 && learner.stressPeaks.length > 0) {
    let distSum = 0;
    for (const tp of teacher.stressPeaks) {
      let minDist = 1;
      for (const lp of learner.stressPeaks) {
        minDist = Math.min(minDist, Math.abs(tp - lp));
      }
      distSum += minDist;
    }
    const avgPeakDist = distSum / teacher.stressPeaks.length;
    const countRatio =
      Math.min(teacher.stressPeaks.length, learner.stressPeaks.length) /
      Math.max(teacher.stressPeaks.length, learner.stressPeaks.length);
    peakSim = clamp(1 - avgPeakDist * 3.8, 0, 1) * 0.68 + countRatio * 0.32;
  }

  // Pacing ratio (learner duration vs teacher duration)
  const pacingRatio =
    teacher.durationMs > 0 ? learner.durationMs / teacher.durationMs : 1.0;
  const paceDeviation = Math.abs(Math.log2(clamp(pacingRatio, 0.35, 2.8)));
  const paceSim = clamp(1 - Math.max(0, paceDeviation - 0.12) / 0.82, 0, 1);

  const rawRhythm =
    envCosSim * 0.34 + envL1Sim * 0.24 + peakSim * 0.22 + paceSim * 0.2;
  const rhythmScore = Math.round(clamp(42 + rawRhythm * 57, 35, 99));

  // 2. Intonation comparison (semitones relative to each speaker's median pitch)
  const tPitch = interpolateSmallPitchGaps(teacher.pitchSt, 6);
  const lPitch = interpolateSmallPitchGaps(learner.pitchSt, 6);

  const pairedT: number[] = [];
  const pairedL: number[] = [];
  let absSemitoneErrSum = 0;

  for (let i = 0; i < PROSODY_BINS; i++) {
    const tv = tPitch[i];
    if (tv === null) continue;
    // Allow small elastic +/-2 bin window so minor timing jitter doesn't double-penalize pitch
    let bestLv: number | null = null;
    let bestErr = Infinity;
    for (let d = -2; d <= 2; d++) {
      const idx = clamp(i + bestShift + d, 0, PROSODY_BINS - 1);
      const lv = lPitch[idx];
      if (lv !== null) {
        const err = Math.abs(tv - lv);
        if (err < bestErr) {
          bestErr = err;
          bestLv = lv;
        }
      }
    }
    if (bestLv !== null) {
      pairedT.push(tv);
      pairedL.push(bestLv);
      absSemitoneErrSum += bestErr;
    }
  }

  let pitchShapeSim = 0.55;
  let pitchMagSim = 0.55;
  let pitchRangePenalty = 1.0;

  if (pairedT.length >= 6) {
    const meanT = pairedT.reduce((a, b) => a + b, 0) / pairedT.length;
    const meanL = pairedL.reduce((a, b) => a + b, 0) / pairedL.length;
    let cov = 0;
    let varT = 0;
    let varL = 0;
    for (let k = 0; k < pairedT.length; k++) {
      const dt = pairedT[k] - meanT;
      const dl = pairedL[k] - meanL;
      cov += dt * dl;
      varT += dt * dt;
      varL += dl * dl;
    }
    const pearson =
      varT > 1e-4 && varL > 1e-4 ? cov / Math.sqrt(varT * varL) : 0;
    pitchShapeSim = clamp((pearson + 0.25) / 1.15, 0, 1);

    const meanAbsErr = absSemitoneErrSum / pairedT.length;
    pitchMagSim = clamp(1 - meanAbsErr / 4.2, 0, 1);

    // Gentle penalty if learner is completely flat monotone while teacher has clear pitch sweep
    const stdT = Math.sqrt(varT / pairedT.length);
    const stdL = Math.sqrt(varL / pairedL.length);
    if (stdT > 1.0 && stdL < stdT * 0.28) {
      pitchRangePenalty = 0.82;
    }
  }

  const rawIntonation =
    (pitchShapeSim * 0.52 + pitchMagSim * 0.48) * pitchRangePenalty;
  const intonationScore = Math.round(clamp(40 + rawIntonation * 59, 35, 99));

  // 3. Per-bin difference array (0 = green match, 0.5 = amber mild drift, 1 = red mismatch)
  const pointDiffs: number[] = [];
  for (let i = 0; i < PROSODY_BINS; i++) {
    const j = clamp(i + bestShift, 0, PROSODY_BINS - 1);
    const eDiff = clamp(
      Math.abs(teacher.energyEnv[i] - learner.energyEnv[j]) / 0.55,
      0,
      1
    );
    const tv = tPitch[i];
    const lv = lPitch[j];
    const pDiff =
      tv !== null && lv !== null
        ? clamp(Math.abs(tv - lv) / 4.0, 0, 1)
        : eDiff;
    pointDiffs.push(clamp(pDiff * 0.62 + eDiff * 0.38, 0, 1));
  }

  const overallScore = Math.round(rhythmScore * 0.48 + intonationScore * 0.52);
  const grade: 'S' | 'A' | 'B' | 'C' =
    overallScore >= 90
      ? 'S'
      : overallScore >= 80
        ? 'A'
        : overallScore >= 68
          ? 'B'
          : 'C';

  // Build concrete coaching feedback based on real acoustic diagnostics
  const {feedbackEn, feedbackZh} = buildCoachingFeedback({
    overallScore,
    rhythmScore,
    intonationScore,
    pacingRatio,
    pointDiffs,
  });

  return {
    overallScore,
    rhythmScore,
    intonationScore,
    pacingRatio,
    grade,
    pointDiffs,
    feedbackEn,
    feedbackZh,
  };
}

function buildCoachingFeedback(params: {
  overallScore: number;
  rhythmScore: number;
  intonationScore: number;
  pacingRatio: number;
  pointDiffs: number[];
}): {feedbackEn: string; feedbackZh: string} {
  const {overallScore, rhythmScore, intonationScore, pacingRatio, pointDiffs} =
    params;

  // Locate where the biggest divergence occurred (opening / middle / ending)
  const third = Math.floor(pointDiffs.length / 3);
  const segErr = [
    pointDiffs.slice(0, third).reduce((a, b) => a + b, 0) / third,
    pointDiffs.slice(third, third * 2).reduce((a, b) => a + b, 0) / third,
    pointDiffs.slice(third * 2).reduce((a, b) => a + b, 0) /
      (pointDiffs.length - third * 2),
  ];
  const worstSeg = segErr.indexOf(Math.max(...segErr));
  const segLabelEn =
    worstSeg === 0 ? 'the opening' : worstSeg === 1 ? 'the middle stress' : 'the ending drop';
  const segLabelZh =
    worstSeg === 0 ? '开头起调' : worstSeg === 1 ? '中段重音起伏' : '句尾收音语调';

  if (overallScore >= 90) {
    return {
      feedbackEn:
        'Native-like rhythm and pitch melody! Your stress timing and intonation hug the tutor’s curve closely.',
      feedbackZh:
        '节奏与语调非常贴合老师！重音落点和音高起伏几乎与示范曲线同步。',
    };
  }

  if (pacingRatio < 0.78) {
    return {
      feedbackEn: `A bit rushed (${Math.round(pacingRatio * 100)}% of tutor pace). Stretch the stressed syllables slightly and match ${segLabelEn}.`,
      feedbackZh: `语速偏快（约为老师的 ${Math.round(pacingRatio * 100)}%），放慢一点把重音拉饱满，注意对齐${segLabelZh}。`,
    };
  }

  if (pacingRatio > 1.32) {
    return {
      feedbackEn: `Slightly slow (${Math.round(pacingRatio * 100)}% of tutor pace). Link the words smoothly together to tighten the rhythm.`,
      feedbackZh: `语速稍慢（约为老师的 ${Math.round(pacingRatio * 100)}%），试着把语块连读成一气呵成的节奏。`,
    };
  }

  if (intonationScore + 6 < rhythmScore) {
    return {
      feedbackEn: `Solid rhythm! Focus on pitch melody around ${segLabelEn}—exaggerate the highs and lows slightly more.`,
      feedbackZh: `节奏把握不错！语调还可以更有起伏，重点模仿老师在「${segLabelZh}」处的高低变化。`,
    };
  }

  if (rhythmScore + 6 < intonationScore) {
    return {
      feedbackEn: `Nice pitch flow! Watch the beat spacing around ${segLabelEn} so your stress peaks land with the tutor.`,
      feedbackZh: `语调走势很自然！重点对齐「${segLabelZh}」处的重音停顿与节拍分布。`,
    };
  }

  return {
    feedbackEn: `Good shadowing take! Polish ${segLabelEn} (amber/red zone) on your next pass to break 90+.`,
    feedbackZh: `整体跟读很流畅！下一遍重点微调图中黄/红色差异区的「${segLabelZh}」，就能冲上 90+。`,
  };
}

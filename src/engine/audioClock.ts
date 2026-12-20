import {TUTOR_PRESETS} from '../data/tutorPresets';
import {TutorId, VisemeSegment} from '../types/tutor';
import {
  alignTimelineToAudioEnvelope,
  buildVisemeTimeline,
  rescaleTimeline,
} from './phonetics';

export type AudioSourceKind = 'browser-tts' | 'local-tts' | 'idle';

export interface PlaybackStartOptions {
  text: string;
  tutorId: TutorId;
  playbackRate: number; // 0.5, 0.7, 0.85, 1.0
  audioBase64?: string;
  audioMimeType?: string;
  sourceKind?: 'browser-tts' | 'local-tts';
  browserVoiceUri?: string;
  browserPitch?: number;
  browserVolume?: number;
  browserStartDelayMs?: number;
  browserTempoScale?: number;
  onStart?: (info: {source: AudioSourceKind; durationMs: number}) => void;
  onEnd?: () => void;
  onError?: (msg: string) => void;
}

const FEMALE_VOICE_HINTS = [
  'aria',
  'jenny',
  'samantha',
  'zira',
  'ava',
  'emma',
  'sonia',
  'libby',
  'sara',
  'google us english',
  'google uk english female',
  'female',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'allison',
];

const MALE_VOICE_HINTS = [
  'guy',
  'christopher',
  'andrew',
  'brian',
  'steffan',
  'ryan',
  'daniel',
  'alex',
  'david',
  'mark',
  'george',
  'google uk english male',
  'male',
  'aaron',
  'arthur',
  'oliver',
];

/**
 * Picks the best matching browser SpeechSynthesisVoice for a tutor, honoring an explicit voiceURI first.
 */
export function pickBrowserVoiceForTutor(
  voices: SpeechSynthesisVoice[],
  tutorId: TutorId,
  preferredVoiceUri?: string,
  genderOverride?: 'female' | 'male'
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;

  const trimmedPref = (preferredVoiceUri || '').trim();
  if (trimmedPref) {
    const exact =
      voices.find((v) => v.voiceURI === trimmedPref) ||
      voices.find((v) => v.name === trimmedPref);
    if (exact) return exact;
  }

  const enVoices = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  const pool = enVoices.length > 0 ? enVoices : voices;
  const resolvedGender = genderOverride ?? TUTOR_PRESETS[tutorId]?.gender ?? 'female';
  const hints = resolvedGender === 'male' ? MALE_VOICE_HINTS : FEMALE_VOICE_HINTS;

  let bestVoice: SpeechSynthesisVoice | null = null;
  let bestScore = -Infinity;

  for (const voice of pool) {
    const lowerName = `${voice.name} ${voice.voiceURI}`.toLowerCase();
    const lowerLang = (voice.lang || '').toLowerCase();
    let score = 0;

    if (lowerLang === 'en-us' || lowerLang === 'en_us') score += 25;
    else if (lowerLang.startsWith('en-gb') || lowerLang.startsWith('en_gb')) score += 20;
    else if (lowerLang.startsWith('en')) score += 12;

    if (lowerName.includes('natural') || lowerName.includes('neural')) score += 30;
    if (lowerName.includes('google') || lowerName.includes('microsoft')) score += 10;

    const hintIdx = hints.findIndex((h) => lowerName.includes(h));
    if (hintIdx !== -1) {
      score += 40 - Math.min(20, hintIdx);
    }

    if (voice.default) score += 4;

    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }

  return bestVoice || pool[0] || voices[0] || null;
}

interface AnalyzedAudioEnvelope {
  envelope: Float32Array; // 0..1 normalized RMS loudness per bin
  binMs: number;
  totalDurationMs: number;
  speechStartMs: number;
  speechEndMs: number;
}

const ENVELOPE_BIN_MS = 10;

function computeEnvelopeFromMonoPcm(
  samples: Float32Array,
  sampleRate: number
): AnalyzedAudioEnvelope | null {
  if (samples.length === 0 || sampleRate <= 0) return null;

  const samplesPerBin = Math.max(1, Math.round((sampleRate * ENVELOPE_BIN_MS) / 1000));
  const binCount = Math.max(1, Math.ceil(samples.length / samplesPerBin));
  const rawRms = new Float32Array(binCount);

  for (let b = 0; b < binCount; b++) {
    const start = b * samplesPerBin;
    const end = Math.min(samples.length, start + samplesPerBin);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      sumSq += s * s;
    }
    rawRms[b] = Math.sqrt(sumSq / Math.max(1, end - start));
  }

  // Normalize against 96th percentile so isolated plosive spikes don't crush quiet consonants
  const sorted = Array.from(rawRms).sort((a, b) => a - b);
  const peakRef = Math.max(
    1e-4,
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.96))]
  );
  const maxRaw = sorted[sorted.length - 1] ?? 0;

  const envelope = new Float32Array(binCount);
  for (let b = 0; b < binCount; b++) {
    envelope[b] = Math.min(1, rawRms[b] / peakRef);
  }

  const totalDurationMs = (samples.length / sampleRate) * 1000;
  if (maxRaw < 0.008) {
    return {
      envelope,
      binMs: ENVELOPE_BIN_MS,
      totalDurationMs,
      speechStartMs: 0,
      speechEndMs: totalDurationMs,
    };
  }

  // Locate exact audible speech onset and offset (stripping leading & trailing TTS silence!)
  const speechThreshold = 0.065;
  let firstBin = 0;
  while (firstBin < binCount && envelope[firstBin] < speechThreshold) {
    firstBin++;
  }
  let lastBin = binCount - 1;
  while (lastBin > firstBin && envelope[lastBin] < speechThreshold) {
    lastBin--;
  }

  // Tiny 20ms onset / 30ms release cushion so plosives and final consonants close cleanly
  const speechStartMs = Math.max(0, firstBin * ENVELOPE_BIN_MS - 20);
  const speechEndMs = Math.min(
    totalDurationMs,
    (lastBin + 1) * ENVELOPE_BIN_MS + 30
  );

  return {
    envelope,
    binMs: ENVELOPE_BIN_MS,
    totalDurationMs,
    speechStartMs,
    speechEndMs: Math.max(speechStartMs + 60, speechEndMs),
  };
}

/**
 * Synchronous, zero-latency RIFF/WAVE PCM envelope parser (~1ms on a 24kHz Gemini TTS WAV).
 * Eliminates async race conditions so lip-sync is locked to the exact speech bounds on Frame 0.
 */
function parseWavEnvelopeSync(bytes: Uint8Array): AnalyzedAudioEnvelope | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Check "RIFF" and "WAVE"
  if (
    view.getUint32(0, false) !== 0x52494646 ||
    view.getUint32(8, false) !== 0x57415645
  ) {
    return null;
  }

  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunkId = view.getUint32(offset, false);
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyOffset = offset + 8;

    if (chunkId === 0x666d7420 && bodyOffset + 16 <= bytes.length) {
      // "fmt "
      audioFormat = view.getUint16(bodyOffset, true);
      numChannels = view.getUint16(bodyOffset + 2, true);
      sampleRate = view.getUint32(bodyOffset + 4, true);
      bitsPerSample = view.getUint16(bodyOffset + 14, true);
    } else if (chunkId === 0x64617461) {
      // "data"
      dataOffset = bodyOffset;
      dataSize = Math.min(chunkSize, bytes.length - bodyOffset);
      break;
    }

    offset = bodyOffset + chunkSize + (chunkSize % 2);
  }

  // Only fast-parse standard uncompressed 16-bit PCM WAV here
  if (
    dataOffset < 0 ||
    dataSize < 32 ||
    audioFormat !== 1 ||
    bitsPerSample !== 16 ||
    numChannels < 1 ||
    sampleRate < 8000
  ) {
    return null;
  }

  const bytesPerFrame = numChannels * 2;
  const frameCount = Math.floor(dataSize / bytesPerFrame);
  if (frameCount <= 0) return null;

  const mono = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    const base = dataOffset + i * bytesPerFrame;
    for (let ch = 0; ch < numChannels; ch++) {
      sum += view.getInt16(base + ch * 2, true) / 32768;
    }
    mono[i] = sum / numChannels;
  }

  return computeEnvelopeFromMonoPcm(mono, sampleRate);
}

/**
 * Authoritative Audio Master Clock:
 * Drives all Canvas lip-sync timing strictly from media playback time + actual PCM loudness envelope
 * produced by Browser Built-in TTS (Web Speech API) or Local TTS audio.
 */
export class AudioMasterClock {
  private audioEl: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;

  // Unlocked AudioContext + BufferSource fallback for strict autoplay environments
  private sharedAudioCtx: AudioContext | null = null;
  private webAudioSource: AudioBufferSourceNode | null = null;
  private webAudioStartCtxTime = 0;
  private webAudioStartOffsetSec = 0;
  private webAudioEnded = false;

  private source: AudioSourceKind = 'idle';
  private playing = false;
  private playbackRate = 1.0;
  private durationMs = 0;

  // Real PCM audio envelope for active-speech sync & hard silence gating
  private audioEnvelope: AnalyzedAudioEnvelope | null = null;
  private rawTimeline: VisemeSegment[] = [];

  // Smooth sub-frame interpolation for HTMLAudioElement currentTime
  private lastAudioTimeSec = 0;
  private lastAudioPollPerfMs = 0;

  private timeline: VisemeSegment[] = [];
  private onEndCb: (() => void) | null = null;
  private playSeq = 0;

  // Browser Web Speech API (window.speechSynthesis) state
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private speechAnchorClockMs = 0;
  private speechAnchorPerfMs = 0;
  private speechStartDelayMs = 0;
  private speechTempoScale = 1.0;
  private adaptiveTempoScale = 1.0;
  private lastBoundaryPerfMs = 0;
  private lastBoundaryClockMs = 0;
  private hasReceivedBoundary = false;
  private speechKeepAliveTimer: number | null = null;
  private speechWordCharOffsets: Array<{charStart: number; charEnd: number; startMs: number}> = [];

  /**
   * Call synchronously inside a user click/tap BEFORE awaiting /api/tutor/local-tts
   * so WebAudio remains unlocked even if the network round-trip expires HTMLAudio user activation.
   */
  unlockAudio(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!this.sharedAudioCtx || this.sharedAudioCtx.state === 'closed') {
        this.sharedAudioCtx = new AudioCtx();
      }
      if (this.sharedAudioCtx.state === 'suspended') {
        void this.sharedAudioCtx.resume().catch(() => {});
      }
    } catch {
      // Ignore unlock failures on restricted contexts
    }
  }

  getTimeline(): VisemeSegment[] {
    return this.timeline;
  }

  getSource(): AudioSourceKind {
    return this.source;
  }

  getDurationMs(): number {
    return this.durationMs;
  }

  private isWavSource(): boolean {
    return this.source === 'local-tts';
  }

  isPlaying(): boolean {
    if (!this.playing) return false;

    if (this.isWavSource()) {
      if (this.webAudioSource) {
        if (this.webAudioEnded) {
          this.finishPlayback();
          return false;
        }
        const nowMs = this.getClockMs();
        if (this.audioEnvelope && nowMs > this.audioEnvelope.speechEndMs + 45) {
          return false;
        }
        return this.playing;
      }

      // Hard check: if HTMLAudioElement already ended or paused, close immediately
      if (this.audioEl) {
        if (this.audioEl.ended) {
          this.finishPlayback();
          return false;
        }
        if (this.audioEl.paused && this.audioEl.currentTime > 0) {
          this.finishPlayback();
          return false;
        }
        // Once playback passes the real speech end inside trailing WAV silence, report not actively speaking lips
        if (
          this.audioEnvelope &&
          this.audioEl.currentTime * 1000 > this.audioEnvelope.speechEndMs + 45
        ) {
          return false;
        }
      }
    }

    if (
      this.source === 'browser-tts' &&
      this.speechAnchorClockMs === 0 &&
      performance.now() < this.speechAnchorPerfMs
    ) {
      // Waiting for calibrated acoustic onset delay: keep mouth closed until sound emerges
      return false;
    }

    return this.playing;
  }

  setPlaybackRate(rate: number): void {
    const prevRate = this.playbackRate || 1.0;
    if (this.webAudioSource && this.sharedAudioCtx) {
      const nowCtx = this.sharedAudioCtx.currentTime;
      const playedSec =
        this.webAudioStartOffsetSec + Math.max(0, nowCtx - this.webAudioStartCtxTime) * prevRate;
      this.webAudioStartOffsetSec = playedSec;
      this.webAudioStartCtxTime = nowCtx;
      this.webAudioSource.playbackRate.value = rate;
    }
    if (this.source === 'browser-tts' && this.playing) {
      const nowPerf = performance.now();
      this.speechAnchorClockMs = Math.min(
        this.durationMs || Number.MAX_SAFE_INTEGER,
        this.speechAnchorClockMs +
          Math.max(0, nowPerf - this.speechAnchorPerfMs) * prevRate * this.speechTempoScale
      );
      this.speechAnchorPerfMs = nowPerf;
    }
    this.playbackRate = rate;
    if (this.audioEl) {
      this.audioEl.playbackRate = rate;
      this.applyPreservesPitch(this.audioEl);
    }
  }

  /**
   * Returns exact normalized audio loudness (0..1) at clockMs for real-time silence gating,
   * or null when envelope data is unavailable.
   */
  getAudioEnergyAt(clockMs: number): number | null {
    if (!this.isWavSource() || !this.audioEnvelope) {
      return null;
    }
    const {envelope, binMs, speechStartMs, speechEndMs} = this.audioEnvelope;
    if (clockMs < speechStartMs - 15 || clockMs > speechEndMs + 15) {
      return 0;
    }
    const center = Math.floor(clockMs / binMs);
    if (center < 0 || center >= envelope.length) return 0;

    // 3-bin local max (~30ms window) prevents single brief consonant dips from snapping the mouth shut mid-word,
    // while real pauses (> 50ms) and trailing silence drop cleanly to 0 immediately.
    let localPeak = envelope[center];
    if (center > 0) localPeak = Math.max(localPeak, envelope[center - 1]);
    if (center + 1 < envelope.length) localPeak = Math.max(localPeak, envelope[center + 1]);
    return localPeak;
  }

  /**
   * Returns the authoritative audio playhead in milliseconds.
   */
  getClockMs(): number {
    if (!this.playing) return 0;

    if (this.isWavSource()) {
      if (this.webAudioSource && this.sharedAudioCtx) {
        if (this.webAudioEnded) return this.durationMs;
        const elapsedSec =
          this.webAudioStartOffsetSec +
          Math.max(0, this.sharedAudioCtx.currentTime - this.webAudioStartCtxTime) *
            this.playbackRate;
        return Math.min(this.durationMs || Number.MAX_SAFE_INTEGER, Math.max(0, elapsedSec * 1000));
      }

      if (this.audioEl) {
        if (this.audioEl.ended || this.audioEl.paused) {
          return this.durationMs;
        }
        const now = performance.now();
        const rawSec = this.audioEl.currentTime;
        if (rawSec !== this.lastAudioTimeSec) {
          this.lastAudioTimeSec = rawSec;
          this.lastAudioPollPerfMs = now;
          return rawSec * 1000;
        }
        // Small bounded interpolation between OS audio buffer ticks (max +22ms)
        const deltaMs = Math.min(22, (now - this.lastAudioPollPerfMs) * this.playbackRate);
        return Math.min(this.durationMs || Number.MAX_SAFE_INTEGER, rawSec * 1000 + deltaMs);
      }
    }

    if (this.source === 'browser-tts') {
      const rawDeltaMs = performance.now() - this.speechAnchorPerfMs;
      if (rawDeltaMs <= 0 && this.speechAnchorClockMs === 0) {
        return 0;
      }
      // Once word boundaries arrive, adaptiveTempoScale tracks the live voice speed directly;
      // before boundaries (or on voices without onboundary), apply calibrated speechTempoScale.
      const effectiveScale = this.hasReceivedBoundary
        ? this.adaptiveTempoScale
        : this.playbackRate * this.speechTempoScale;
      const elapsedMs = Math.max(0, rawDeltaMs) * effectiveScale;
      const clockMs = this.speechAnchorClockMs + elapsedMs;
      return Math.min(this.durationMs || Number.MAX_SAFE_INTEGER, Math.max(0, clockMs));
    }

    return 0;
  }

  private clearSpeechKeepAlive(): void {
    if (this.speechKeepAliveTimer !== null) {
      window.clearInterval(this.speechKeepAliveTimer);
      this.speechKeepAliveTimer = null;
    }
  }

  private finishPlayback(): void {
    if (!this.playing && this.source === 'idle') return;
    this.clearSpeechKeepAlive();
    this.activeUtterance = null;
    this.playing = false;
    this.source = 'idle';
    const cb = this.onEndCb;
    this.onEndCb = null;
    cb?.();
  }

  dispose(): void {
    this.stop();
    if (this.sharedAudioCtx) {
      const ctx = this.sharedAudioCtx;
      this.sharedAudioCtx = null;
      void ctx.close().catch(() => {});
    }
  }

  stop(): void {
    this.playSeq += 1;
    this.playing = false;
    this.source = 'idle';
    this.onEndCb = null;
    this.audioEnvelope = null;

    if (this.webAudioSource) {
      this.webAudioSource.onended = null;
      try {
        this.webAudioSource.stop();
      } catch {
        // Ignore already-stopped source
      }
      try {
        this.webAudioSource.disconnect();
      } catch {
        // Ignore
      }
      this.webAudioSource = null;
      this.webAudioEnded = true;
    }

    if (this.audioEl) {
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
      this.audioEl.onloadedmetadata = null;
      this.audioEl.pause();
      this.audioEl.src = '';
      this.audioEl = null;
    }

    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }

    this.clearSpeechKeepAlive();
    if (this.activeUtterance) {
      this.activeUtterance.onstart = null;
      this.activeUtterance.onend = null;
      this.activeUtterance.onerror = null;
      this.activeUtterance.onboundary = null;
      this.activeUtterance = null;
    }
    this.speechWordCharOffsets = [];
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser speechSynthesis cancel error
      }
    }
  }

  async play(opts: PlaybackStartOptions): Promise<AudioSourceKind> {
    this.stop();
    this.playbackRate = opts.playbackRate;
    this.onEndCb = opts.onEnd ?? null;

    // Build initial phonetic timeline from text
    const initial = buildVisemeTimeline(opts.text);
    this.rawTimeline = initial.segments;
    this.timeline = initial.segments;
    this.durationMs = initial.totalDurationMs;

    const requestedKind = opts.sourceKind ?? (opts.audioBase64 ? 'local-tts' : 'browser-tts');

    if (requestedKind === 'browser-tts') {
      try {
        await this.playBrowserSpeechSynthesis(opts, this.playSeq);
        return 'browser-tts';
      } catch (err) {
        this.stop();
        const msg = err instanceof Error ? err.message : 'Browser speech synthesis failed.';
        opts.onError?.(msg);
        return 'idle';
      }
    }

    if (!opts.audioBase64) {
      this.stop();
      opts.onError?.('No synthesized audio available. Configure Local TTS or switch to Browser TTS.');
      return 'idle';
    }

    try {
      await this.playWavAudio(opts.audioBase64, opts.audioMimeType || 'audio/wav', opts);
      return 'local-tts';
    } catch (err) {
      this.stop();
      const msg = err instanceof Error ? err.message : 'Audio playback failed.';
      opts.onError?.(msg);
      return 'idle';
    }
  }

  private applyPreservesPitch(el: HTMLAudioElement): void {
    const anyEl = el as HTMLAudioElement & {
      preservesPitch?: boolean;
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    anyEl.preservesPitch = true;
    anyEl.mozPreservesPitch = true;
    anyEl.webkitPreservesPitch = true;
  }

  private applyAnalyzedEnvelope(env: AnalyzedAudioEnvelope): void {
    this.audioEnvelope = env;
    const aligned = alignTimelineToAudioEnvelope(
      this.rawTimeline,
      env.envelope,
      env.binMs,
      env.totalDurationMs,
      env.speechStartMs,
      env.speechEndMs
    );
    this.timeline = aligned.segments;
    this.durationMs = aligned.totalDurationMs;
  }

  private async playViaUnlockedWebAudio(
    bytes: Uint8Array,
    opts: PlaybackStartOptions,
    seq: number
  ): Promise<void> {
    this.unlockAudio();
    const ctx = this.sharedAudioCtx;
    if (!ctx) {
      throw new Error('Web Audio API unavailable.');
    }
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (seq !== this.playSeq) return;

    const copied = new Uint8Array(bytes.byteLength);
    copied.set(bytes);
    const decoded = await ctx.decodeAudioData(copied.buffer);
    if (seq !== this.playSeq) return;
    if (!this.audioEnvelope) {
      const mono = new Float32Array(decoded.length);
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        const data = decoded.getChannelData(ch);
        for (let i = 0; i < decoded.length; i++) {
          mono[i] += data[i] / decoded.numberOfChannels;
        }
      }
      const env = computeEnvelopeFromMonoPcm(mono, decoded.sampleRate);
      if (env) {
        this.applyAnalyzedEnvelope(env);
      }
    }

    const src = ctx.createBufferSource();
    src.buffer = decoded;
    src.playbackRate.value = this.playbackRate;
    src.connect(ctx.destination);

    const activeSource: 'local-tts' = 'local-tts';
    this.webAudioSource = src;
    this.webAudioEnded = false;
    this.webAudioStartOffsetSec = 0;
    this.webAudioStartCtxTime = ctx.currentTime;
    this.source = activeSource;
    this.playing = true;

    src.onended = () => {
      if (this.webAudioSource !== src) return;
      this.webAudioEnded = true;
      this.webAudioSource = null;
      this.finishPlayback();
    };

    src.start(0);
    opts.onStart?.({source: activeSource, durationMs: this.durationMs});
  }

  private playWavAudio(
    base64: string,
    mimeType: string,
    opts: PlaybackStartOptions
  ): Promise<void> {
    const seq = this.playSeq;
    let fallbackStarted = false;
    return new Promise((resolve, reject) => {
      try {
        const binaryStr = atob(base64);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i);
        }

        // Fast synchronous PCM WAV envelope analysis (< 2ms): strips leading/trailing silence immediately!
        const wavEnvelope = parseWavEnvelopeSync(bytes);
        if (wavEnvelope) {
          this.applyAnalyzedEnvelope(wavEnvelope);
        } else {
          // Non-PCM container (e.g. MP3/OGG): decode asynchronously to refine envelope & silence gate
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as {webkitAudioContext?: typeof AudioContext})
              .webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const copy = bytes.buffer.slice(0);
            void ctx
              .decodeAudioData(copy)
              .then((decoded) => {
                const mono = new Float32Array(decoded.length);
                for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
                  const data = decoded.getChannelData(ch);
                  for (let i = 0; i < decoded.length; i++) {
                    mono[i] += data[i] / decoded.numberOfChannels;
                  }
                }
                const env = computeEnvelopeFromMonoPcm(mono, decoded.sampleRate);
                if (env && seq === this.playSeq && this.isWavSource() && this.audioEl) {
                  this.applyAnalyzedEnvelope(env);
                }
              })
              .catch(() => {
                // Keep metadata-scaled timeline if decode fails
              })
              .finally(() => {
                void ctx.close().catch(() => {});
              });
          }
        }

        const blob = new Blob([bytes], {type: mimeType});
        const url = URL.createObjectURL(blob);
        this.objectUrl = url;

        const audio = new Audio(url);
        this.audioEl = audio;
        this.applyPreservesPitch(audio);
        audio.playbackRate = this.playbackRate;

        audio.onloadedmetadata = () => {
          if (!this.audioEnvelope && Number.isFinite(audio.duration) && audio.duration > 0) {
            const exactDurationMs = audio.duration * 1000;
            const rescaled = rescaleTimeline(this.rawTimeline, exactDurationMs);
            this.timeline = rescaled.segments;
            this.durationMs = rescaled.totalDurationMs;
          }
        };

        audio.onended = () => {
          this.finishPlayback();
        };

        const triggerWebAudioFallback = () => {
          if (fallbackStarted || seq !== this.playSeq) return;
          fallbackStarted = true;
          audio.onended = null;
          audio.onerror = null;
          audio.onloadedmetadata = null;
          if (this.audioEl === audio) {
            this.audioEl = null;
          }
          void this.playViaUnlockedWebAudio(bytes, opts, seq).then(resolve).catch(reject);
        };

        audio.onerror = () => {
          // Try unlocked WebAudio playback before giving up on Network/Local TTS audio
          triggerWebAudioFallback();
        };

        audio
          .play()
          .then(() => {
            if (seq !== this.playSeq || fallbackStarted) {
              audio.pause();
              resolve();
              return;
            }
            const activeSource: 'local-tts' = 'local-tts';
            this.source = activeSource;
            this.playing = true;
            this.lastAudioTimeSec = 0;
            this.lastAudioPollPerfMs = performance.now();
            if (!this.audioEnvelope && Number.isFinite(audio.duration) && audio.duration > 0) {
              const exactDurationMs = audio.duration * 1000;
              const rescaled = rescaleTimeline(this.rawTimeline, exactDurationMs);
              this.timeline = rescaled.segments;
              this.durationMs = rescaled.totalDurationMs;
            }
            opts.onStart?.({source: activeSource, durationMs: this.durationMs});
            resolve();
          })
          .catch(() => {
            // If HTMLAudioElement.play() was blocked (e.g. gesture expired during fetch), use pre-unlocked WebAudio
            triggerWebAudioFallback();
          });
      } catch (err) {
        reject(err);
      }
    });
  }

  private buildSpeechWordCharOffsets(text: string): void {
    const offsets: Array<{charStart: number; charEnd: number; startMs: number}> = [];
    const wordFirstStartMs: Array<{word: string; startMs: number}> = [];
    let lastWord = '';
    for (const seg of this.timeline) {
      const clean = (seg.word || '').trim().toLowerCase();
      if (!clean) continue;
      if (clean !== lastWord || wordFirstStartMs.length === 0) {
        wordFirstStartMs.push({word: clean, startMs: seg.startMs});
        lastWord = clean;
      }
    }

    let timelineCursor = 0;
    const tokenRegex = /[A-Za-z0-9']+/g;
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(text)) !== null) {
      const token = match[0].toLowerCase();
      let matchedStartMs: number | null = null;
      for (let i = timelineCursor; i < Math.min(wordFirstStartMs.length, timelineCursor + 4); i++) {
        if (wordFirstStartMs[i].word.toLowerCase().includes(token) || token.includes(wordFirstStartMs[i].word.toLowerCase())) {
          matchedStartMs = wordFirstStartMs[i].startMs;
          timelineCursor = i + 1;
          break;
        }
      }
      if (matchedStartMs === null && timelineCursor < wordFirstStartMs.length) {
        matchedStartMs = wordFirstStartMs[timelineCursor].startMs;
        timelineCursor += 1;
      }
      if (matchedStartMs !== null) {
        offsets.push({
          charStart: match.index,
          charEnd: match.index + match[0].length,
          startMs: matchedStartMs,
        });
      }
    }
    this.speechWordCharOffsets = offsets;
  }

  private playBrowserSpeechSynthesis(
    opts: PlaybackStartOptions,
    seq: number
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (
        typeof window === 'undefined' ||
        !('speechSynthesis' in window) ||
        typeof SpeechSynthesisUtterance === 'undefined'
      ) {
        reject(new Error('This browser does not support built-in Speech Synthesis (Web Speech API).'));
        return;
      }

      const synth = window.speechSynthesis;
      try {
        synth.cancel();
      } catch {
        // Ignore cancel errors
      }

      this.buildSpeechWordCharOffsets(opts.text);

      const utterance = new SpeechSynthesisUtterance(opts.text);
      utterance.lang = 'en-US';
      utterance.rate = Math.max(0.5, Math.min(1.5, opts.playbackRate || 1.0));
      utterance.pitch =
        typeof opts.browserPitch === 'number' && Number.isFinite(opts.browserPitch)
          ? Math.max(0.5, Math.min(1.5, opts.browserPitch))
          : 1.0;
      utterance.volume =
        typeof opts.browserVolume === 'number' && Number.isFinite(opts.browserVolume)
          ? Math.max(0, Math.min(1, opts.browserVolume))
          : 1.0;

      const voices = synth.getVoices();
      const chosenVoice = pickBrowserVoiceForTutor(voices, opts.tutorId, opts.browserVoiceUri);
      if (chosenVoice) {
        utterance.voice = chosenVoice;
        if (chosenVoice.lang) {
          utterance.lang = chosenVoice.lang;
        }
      }

      this.activeUtterance = utterance;
      let started = false;
      let settled = false;

      this.speechStartDelayMs =
        typeof opts.browserStartDelayMs === 'number' && Number.isFinite(opts.browserStartDelayMs)
          ? Math.max(-400, Math.min(1500, opts.browserStartDelayMs))
          : 0;
      this.speechTempoScale =
        typeof opts.browserTempoScale === 'number' && Number.isFinite(opts.browserTempoScale)
          ? Math.max(0.45, Math.min(1.5, opts.browserTempoScale))
          : 1.0;

      const markStarted = (immediate = false) => {
        if (started || seq !== this.playSeq) return;
        started = true;
        this.source = 'browser-tts';
        this.playing = true;
        this.hasReceivedBoundary = false;
        this.adaptiveTempoScale = this.playbackRate * this.speechTempoScale;
        this.lastBoundaryPerfMs = 0;
        this.lastBoundaryClockMs = 0;
        this.speechAnchorClockMs = 0;
        // Apply calibrated onset delay only at utterance start (never freeze mid-sentence)
        this.speechAnchorPerfMs = performance.now() + (immediate ? 0 : this.speechStartDelayMs);

        // Chromium workaround: keep long utterances alive past ~15s without stuttering short sentences
        this.clearSpeechKeepAlive();
        this.speechKeepAliveTimer = window.setInterval(() => {
          if (seq !== this.playSeq || !this.playing) {
            this.clearSpeechKeepAlive();
            return;
          }
          try {
            if (synth.speaking && !synth.paused) {
              synth.pause();
              synth.resume();
            }
          } catch {
            // Ignore pause/resume errors on browsers that don't support it
          }
        }, 14000);

        opts.onStart?.({source: 'browser-tts', durationMs: this.durationMs});
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      utterance.onstart = () => {
        markStarted(false);
      };

      utterance.onboundary = (event: SpeechSynthesisEvent) => {
        if (seq !== this.playSeq) return;
        if (!started) {
          markStarted(true);
        }
        if (!this.playing) return;
        if (event.name && event.name !== 'word') return;
        const charIdx = event.charIndex;
        if (typeof charIdx !== 'number' || charIdx < 0) return;

        const now = performance.now();
        for (const entry of this.speechWordCharOffsets) {
          if (charIdx >= entry.charStart && charIdx <= entry.charEnd + 1) {
            // Measure live voice cadence between consecutive word boundaries to prevent sluggishness
            if (this.hasReceivedBoundary && this.lastBoundaryPerfMs > 0) {
              const dtReal = now - this.lastBoundaryPerfMs;
              const dtTimeline = entry.startMs - this.lastBoundaryClockMs;
              if (dtReal >= 60 && dtTimeline >= 60) {
                const measuredScale = Math.max(0.65, Math.min(1.65, dtTimeline / dtReal));
                this.adaptiveTempoScale = this.adaptiveTempoScale * 0.55 + measuredScale * 0.45;
              }
            }
            this.hasReceivedBoundary = true;
            this.lastBoundaryPerfMs = now;
            this.lastBoundaryClockMs = entry.startMs;
            // Anchor immediately at now (zero artificial future freeze!)
            this.speechAnchorClockMs = entry.startMs;
            this.speechAnchorPerfMs = now;
            break;
          }
        }
      };

      utterance.onend = () => {
        if (seq !== this.playSeq) return;
        if (!settled) {
          settled = true;
          resolve();
        }
        this.finishPlayback();
      };

      utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
        if (seq !== this.playSeq) {
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }
        const errCode = event.error || 'synthesis-failed';
        if (errCode === 'canceled' || errCode === 'interrupted') {
          if (!settled) {
            settled = true;
            resolve();
          }
          this.finishPlayback();
          return;
        }
        this.clearSpeechKeepAlive();
        this.activeUtterance = null;
        this.playing = false;
        this.source = 'idle';
        if (!settled) {
          settled = true;
          reject(new Error(`Browser TTS error: ${errCode}`));
        } else {
          this.finishPlayback();
        }
      };

      try {
        synth.speak(utterance);
        // Some browsers delay or omit onstart; start viseme clock shortly if speaking
        window.setTimeout(() => {
          if (seq !== this.playSeq || started || settled) return;
          if (synth.speaking || synth.pending) {
            markStarted();
          }
        }, 120);
      } catch (err) {
        if (!settled) {
          settled = true;
          reject(err instanceof Error ? err : new Error('Failed to start browser speech synthesis.'));
        }
      }
    });
  }
}

import {TUTOR_PRESETS} from '../data/tutorPresets';
import {
  BrowserTtsConfig,
  BrowserTtsSyncCalibration,
  TutorId,
} from '../types/tutor';
import {pickBrowserVoiceForTutor} from './audioClock';
import {buildVisemeTimeline} from './phonetics';

export type BrowserTtsCalibrationCaptureMethod = 'mic' | 'system-audio';

export interface BrowserTtsCalibrationProgress {
  phase: 'requesting' | 'noise-floor' | 'speaking' | 'finalizing';
  level: number;
  elapsedSec?: number;
  messageEn: string;
  messageZh: string;
}

export const BROWSER_TTS_CALIBRATION_TEXT =
  'Hello there. Today we are testing clear English speech timing and natural mouth sync.';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export async function runBrowserTtsSyncCalibration(opts: {
  method: BrowserTtsCalibrationCaptureMethod;
  tutorId: TutorId;
  browserTtsConfig: BrowserTtsConfig;
  signal?: AbortSignal;
  onProgress?: (p: BrowserTtsCalibrationProgress) => void;
}): Promise<BrowserTtsSyncCalibration> {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    throw new Error(
      'Browser SpeechSynthesis API is not supported in this browser.'
    );
  }

  if (!navigator.mediaDevices) {
    throw new Error(
      'MediaDevices API is unavailable in this browser context.'
    );
  }

  opts.onProgress?.({
    phase: 'requesting',
    level: 0,
    messageEn:
      opts.method === 'system-audio'
        ? 'In the popup, switch to "Entire Screen", pick your screen, and turn on "Share system audio"...'
        : 'Waiting for microphone permission to listen to speaker output...',
    messageZh:
      opts.method === 'system-audio'
        ? '请在弹窗中切换至「整个屏幕」→ 选中屏幕 → 打开底部「共享系统音频」开关 → 点击「共享(含音频)」...'
        : '请允许麦克风权限，并确保电脑扬声器已开启以便收音测量...',
  });

  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let rafId: number | null = null;
  let safetyTimer: number | null = null;

  const cleanup = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (safetyTimer !== null) {
      window.clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore cancel error
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  };

  try {
    if (opts.method === 'system-audio') {
      if (typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
        throw new Error(
          'System audio capture (getDisplayMedia) is not supported here. Please switch to Microphone mode.'
        );
      }
      stream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: true,
        systemAudio: 'include',
      } as DisplayMediaStreamOptions);
      if (stream.getAudioTracks().length === 0) {
        throw new Error(
          'No system audio track was shared. Please choose "Entire Screen" and turn on "Share system audio" (整个屏幕 + 共享系统音频), or switch to Microphone mode.'
        );
      }
    } else {
      if (typeof navigator.mediaDevices.getUserMedia !== 'function') {
        throw new Error(
          'Microphone capture (getUserMedia) is not supported in this browser.'
        );
      }
      // Disable echoCancellation & autoGainControl so the mic hears the speaker's TTS output clearly
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    }

    if (opts.signal?.aborted) {
      throw new Error('Calibration cancelled.');
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext?: typeof AudioContext})
        .webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Web Audio API is unavailable in this browser.');
    }

    audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }

    const audioOnlyStream = new MediaStream(stream.getAudioTracks());
    const source = audioCtx.createMediaStreamSource(audioOnlyStream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.15;
    source.connect(analyser);
    const timeData = new Float32Array(analyser.fftSize);

    const sampleRms = (): number => {
      analyser.getFloatTimeDomainData(timeData);
      let sumSq = 0;
      for (let i = 0; i < timeData.length; i++) {
        sumSq += timeData[i] * timeData[i];
      }
      return Math.sqrt(sumSq / timeData.length);
    };

    // Phase 1: Measure ambient noise floor for 400ms before speaking
    opts.onProgress?.({
      phase: 'noise-floor',
      level: 0,
      messageEn: 'Sampling ambient noise floor (keep quiet for 0.4s)...',
      messageZh: '正在采样环境底噪（请保持安静约 0.4 秒）...',
    });

    const floorSamples: number[] = [];
    await new Promise<void>((resolve, reject) => {
      const started = performance.now();
      const loop = (now: number) => {
        if (opts.signal?.aborted) {
          reject(new Error('Calibration cancelled.'));
          return;
        }
        const rms = sampleRms();
        floorSamples.push(rms);
        opts.onProgress?.({
          phase: 'noise-floor',
          level: Math.min(1, rms * 10),
          messageEn: 'Sampling ambient noise floor (keep quiet for 0.4s)...',
          messageZh: '正在采样环境底噪（请保持安静约 0.4 秒）...',
        });
        if (now - started >= 400) {
          resolve();
          return;
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    });
    rafId = null;

    floorSamples.sort((a, b) => a - b);
    const medianFloor =
      floorSamples[Math.floor(floorSamples.length * 0.5)] ?? 0.002;
    const p90Floor =
      floorSamples[Math.floor(floorSamples.length * 0.9)] ?? medianFloor;

    const onsetThreshold =
      opts.method === 'system-audio'
        ? Math.max(p90Floor * 2.0, medianFloor + 0.006, 0.006)
        : Math.max(p90Floor * 1.8, medianFloor + 0.015, 0.014);
    const sustainThreshold = Math.max(medianFloor * 1.4, onsetThreshold * 0.6);

    // Phase 2: Play known calibration phrase and measure acoustic onset & duration
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      try {
        synth.cancel();
      } catch {
        // Ignore
      }
      await new Promise((r) => window.setTimeout(r, 80));
    }

    const expectedTimelineMs = buildVisemeTimeline(
      BROWSER_TTS_CALIBRATION_TEXT
    ).totalDurationMs;

    const preferredVoiceUri =
      (TUTOR_PRESETS[opts.tutorId]?.gender ?? 'female') === 'male'
        ? opts.browserTtsConfig.voiceUriTutorB
        : opts.browserTtsConfig.voiceUriTutorA;
    const voices = synth.getVoices();
    const chosenVoice = pickBrowserVoiceForTutor(
      voices,
      opts.tutorId,
      preferredVoiceUri
    );

    const utterance = new SpeechSynthesisUtterance(
      BROWSER_TTS_CALIBRATION_TEXT
    );
    utterance.lang = chosenVoice?.lang || 'en-US';
    if (chosenVoice) {
      utterance.voice = chosenVoice;
    }
    utterance.rate = 1.0;
    utterance.pitch = clamp(opts.browserTtsConfig.pitch || 1.0, 0.5, 1.5);
    utterance.volume = clamp(opts.browserTtsConfig.volume || 1.0, 0.1, 1.0);

    const result = await new Promise<BrowserTtsSyncCalibration>(
      (resolve, reject) => {
        let speakCalledAt = performance.now();
        let onStartAt: number | null = null;
        let onEndAt: number | null = null;
        let boundaryCount = 0;
        let firstAudioAt: number | null = null;
        let lastAudioAt: number | null = null;
        let consecutiveAboveOnset = 0;
        let peakRms = 0;
        let finished = false;

        const finishMeasurement = () => {
          if (finished) return;
          finished = true;
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
          if (safetyTimer !== null) {
            window.clearTimeout(safetyTimer);
            safetyTimer = null;
          }

          const effectiveStartRef = onStartAt ?? speakCalledAt;
          if (
            firstAudioAt === null ||
            lastAudioAt === null ||
            lastAudioAt - firstAudioAt < 500
          ) {
            reject(
              new Error(
                opts.method === 'system-audio'
                  ? '未检测到系统音频信号，请在弹窗中选择「整个屏幕」并打开「共享系统音频」（且系统未静音），或改用麦克风接口测量。'
                  : '未检测到清晰的扬声器语音，请调高电脑音量（避免佩戴耳机）后重试，或切换为“系统音频接口”测量。'
              )
            );
            return;
          }

          // Account for ~24ms confirmation window (2 animation frames) when computing onset
          const rawStartDelay = firstAudioAt - effectiveStartRef - 24;
          const startDelayMs = Math.round(clamp(rawStartDelay, -300, 1500));
          const measuredSpeechMs = Math.round(
            Math.max(600, lastAudioAt - firstAudioAt)
          );
          const rawTempo = expectedTimelineMs / measuredSpeechMs;
          const tempoScale = round2(clamp(rawTempo, 0.45, 1.5));

          resolve({
            startDelayMs,
            tempoScale,
            boundarySupported: boundaryCount >= 2,
            method: opts.method,
            measuredSpeechMs,
            calibratedAt: Date.now(),
            calibratedVoiceName: chosenVoice?.name || 'System default',
          });
        };

        const abortHandler = () => {
          if (!finished) {
            finished = true;
            reject(new Error('Calibration cancelled.'));
          }
        };
        opts.signal?.addEventListener('abort', abortHandler, {once: true});

        utterance.onstart = () => {
          if (onStartAt === null) {
            onStartAt = performance.now();
          }
        };

        utterance.onboundary = () => {
          boundaryCount += 1;
        };

        utterance.onend = () => {
          onEndAt = performance.now();
          opts.onProgress?.({
            phase: 'finalizing',
            level: 0.1,
            messageEn: 'Analyzing acoustic onset delay and speaking tempo...',
            messageZh: '正在计算起播延时与口型语速比例...',
          });
          // Allow 450ms tail window for speaker/OS audio buffer drain
          window.setTimeout(() => {
            opts.signal?.removeEventListener('abort', abortHandler);
            finishMeasurement();
          }, 450);
        };

        utterance.onerror = (ev) => {
          if (finished) return;
          finished = true;
          opts.signal?.removeEventListener('abort', abortHandler);
          reject(
            new Error(
              `Browser TTS playback failed during calibration (${ev.error || 'unknown'}).`
            )
          );
        };

        const primaryAudioTrack = stream?.getAudioTracks()[0];
        if (primaryAudioTrack) {
          primaryAudioTrack.addEventListener(
            'ended',
            () => {
              if (!finished) {
                opts.signal?.removeEventListener('abort', abortHandler);
                finishMeasurement();
              }
            },
            {once: true}
          );
        }

        const monitorLoop = (now: number) => {
          if (finished) return;
          if (opts.signal?.aborted) {
            abortHandler();
            return;
          }
          const rms = sampleRms();
          if (rms > peakRms) peakRms = rms;

          if (firstAudioAt === null) {
            if (rms >= onsetThreshold) {
              consecutiveAboveOnset += 1;
              if (consecutiveAboveOnset >= 2) {
                firstAudioAt = now;
                lastAudioAt = now;
              }
            } else {
              consecutiveAboveOnset = 0;
            }
          } else if (rms >= sustainThreshold) {
            lastAudioAt = now;
          }

          // Auto-finish if speech has played for >= 2.2s and then stayed silent for >= 1.4s
          // (protects against Edge/Chrome occasionally failing to fire utterance.onend)
          if (
            firstAudioAt !== null &&
            lastAudioAt !== null &&
            onEndAt === null &&
            lastAudioAt - firstAudioAt >= 2200 &&
            now - lastAudioAt >= 1400
          ) {
            opts.signal?.removeEventListener('abort', abortHandler);
            finishMeasurement();
            return;
          }

          const elapsedSec = Math.max(0, (now - speakCalledAt) / 1000);
          opts.onProgress?.({
            phase: onEndAt ? 'finalizing' : 'speaking',
            level: Math.min(1, rms * 8),
            elapsedSec,
            messageEn:
              firstAudioAt === null
                ? `Playing calibration voice (${elapsedSec.toFixed(1)}s / ~6s) — waiting for audio...`
                : `Voice captured (${elapsedSec.toFixed(1)}s / ~6s) — auto-finishes when speech ends...`,
            messageZh:
              firstAudioAt === null
                ? `正在播放校准语音（${elapsedSec.toFixed(1)}s / 约 6s），等待捕获首声...`
                : `已捕获语音（${elapsedSec.toFixed(1)}s / 约 6s），播完将自动结束并保存...`,
          });

          rafId = requestAnimationFrame(monitorLoop);
        };

        // Safety timeout (12s) in case browser never fires onend or audio is muted
        safetyTimer = window.setTimeout(() => {
          opts.signal?.removeEventListener('abort', abortHandler);
          finishMeasurement();
        }, 12000);

        speakCalledAt = performance.now();
        rafId = requestAnimationFrame(monitorLoop);
        synth.speak(utterance);
      }
    );

    return result;
  } finally {
    cleanup();
  }
}
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Upload,
  Volume2,
  ZoomIn,
} from 'lucide-react';
import type {
  HandsFreePausePreset,
  LlmModelConfig,
  PracticeMessage,
  PracticeStage,
  SttMode,
  StudyLessonPlan,
  StudyTargetWord,
  TtsVoiceMode,
  TutorId,
} from '../types/tutor';
import {TUTOR_PRESETS} from '../data/tutorPresets';
import {useLanguage} from '../i18n/LanguageContext';
import {
  compareProsody,
  decodeAudioBlobToMono,
  decodeBase64AudioToMono,
  detectFramePitchHz,
  estimateProsodyFromText,
  extractProsodyFromSamples,
  ProsodyScoreResult,
  ProsodyTrack,
} from '../engine/prosodyAnalyzer';
import {
  LiveTraceSample,
  ShadowingProsodyCanvas,
} from './ShadowingProsodyCanvas';

export type PracticeSpeechRate = 0.5 | 0.7 | 0.85 | 1.0;

export interface PracticeSpeakOptions {
  rateOverride?: PracticeSpeechRate;
  forceCloseUp?: boolean;
  cachedBase64?: string;
  cachedMimeType?: string;
  cachedSourceMode?: TtsVoiceMode;
  onAudioFetched?: (
    audioBase64: string,
    mimeType: string,
    sourceMode?: TtsVoiceMode
  ) => void;
  onComplete?: () => void;
  onError?: () => void;
}

interface PracticeStudioPanelProps {
  activeTutorId: TutorId;
  ttsVoiceMode: TtsVoiceMode;
  llmConfig: LlmModelConfig;
  onOpenModelConfig: (section: 'llm' | 'browser' | 'local' | 'stt') => void;
  isSpeaking: boolean;
  closeUpMode: boolean;
  onToggleCloseUp: () => void;
  speakLine: (text: string, opts?: PracticeSpeakOptions) => Promise<void>;
  stopSpeaking: () => void;
  onListeningChange: (listening: boolean) => void;
  // Shared microphone state & controls owned by LiveTutorView
  isRecording: boolean;
  isTranscribing: boolean;
  interimTranscript: string;
  micLevel: number;
  micDurationSec: number;
  micError: string | null;
  onDismissMicError: () => void;
  sttMode: SttMode;
  localSttModel: string;
  silenceCountdownMs: number | null;
  silenceCountdownTotalMs: number;
  onStartMicrophone: (options?: {handsFree?: boolean; silenceTimeoutMs?: number}) => Promise<void>;
  onStopAndSubmitMicrophone: () => void;
  onRestartMicrophone: (options?: {handsFree?: boolean; silenceTimeoutMs?: number}) => Promise<void>;
  onToggleMicrophone: () => void;
  onCancelMicrophone: () => void;
  registerPracticeMicSubmit: (handler: ((spokenText: string) => void) | null) => void;
  // Optional external .md file dropped on the quick drop bar
  incomingFile: File | null;
  onIncomingFileConsumed: () => void;
}

const LESSON_STORAGE_KEY = 'digital-human-tutor-study-lesson-v1';

const SAMPLE_STUDY_MARKDOWN = `# YouTube Notes: How Tiny Habits Rewire Your Focus

## Video Transcript Excerpt
Most people think building focus requires massive willpower, so they burn out within a week.
Instead, productivity researchers recommend starting with a frictionless cue that takes less than two minutes.
When you lower the barrier to entry, your brain stops procrastinating and begins to build momentum naturally.
Over time, those tiny repetitions compound into a reliable daily rhythm.
If you slip up on a busy afternoon, never beat yourself up—just get back on track the very next morning.
Protecting a 25-minute deep work block without notifications can make a world of difference to your mental clarity.

## Saved Vocabulary
- **burn out**: lose energy and motivation from pushing too hard for too long
- **frictionless**: smooth and effortless with almost no obstacles
- **barrier to entry**: something that makes starting an activity feel difficult
- **build momentum**: gain steady forward progress that makes continuing easier
- **compound**: grow stronger over time as small gains add up
- **slip up**: make a small mistake or break a habit briefly
- **get back on track**: return to a good routine after a setback
- **mental clarity**: a calm, sharp state of mind without fog or distraction
`;

function loadSavedLesson(): StudyLessonPlan | null {
  try {
    const raw = localStorage.getItem(LESSON_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StudyLessonPlan;
    if (
      parsed &&
      typeof parsed.topic === 'string' &&
      typeof parsed.micro_script === 'string' &&
      Array.isArray(parsed.target_words) &&
      parsed.target_words.length > 0 &&
      Array.isArray(parsed.questions)
    ) {
      return parsed;
    }
  } catch {
    // Ignore invalid storage payload
  }
  return null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightTermsInText(
  text: string,
  terms: StudyTargetWord[],
  onClickWord?: (item: StudyTargetWord) => void
): React.ReactNode {
  const cleanTerms = terms
    .filter((t) => t.word.trim().length > 0)
    .sort((a, b) => b.word.length - a.word.length);

  if (cleanTerms.length === 0) return text;

  const pattern = new RegExp(
    `(${cleanTerms.map((t) => escapeRegExp(t.word.trim())).join('|')})`,
    'gi'
  );
  const parts = text.split(pattern);

  return parts.map((part, idx) => {
    const match = cleanTerms.find(
      (t) => t.word.trim().toLowerCase() === part.toLowerCase()
    );
    if (!match) {
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    }
    return (
      <button
        key={idx}
        type="button"
        onClick={() => onClickWord?.(match)}
        title={match.definition}
        className="inline px-1.5 py-0.5 mx-0.5 rounded bg-[#0EA5E9]/20 border border-[#0EA5E9]/45 text-[#38BDF8] font-medium hover:bg-[#0EA5E9]/30 transition-colors cursor-pointer"
      >
        {part}
      </button>
    );
  });
}

function highlightWordInChunk(chunk: string, word: string): React.ReactNode {
  const needle = word.trim();
  if (!needle) return chunk;
  const regex = new RegExp(`(${escapeRegExp(needle)})`, 'gi');
  const parts = chunk.split(regex);
  return parts.map((part, idx) =>
    part.toLowerCase() === needle.toLowerCase() ? (
      <span
        key={idx}
        className="text-[#38BDF8] underline decoration-[#0EA5E9]/60 decoration-2 underline-offset-4"
      >
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export function PracticeStudioPanel({
  activeTutorId,
  ttsVoiceMode,
  llmConfig,
  onOpenModelConfig,
  isSpeaking,
  closeUpMode,
  onToggleCloseUp,
  speakLine,
  stopSpeaking,
  onListeningChange,
  isRecording,
  isTranscribing,
  interimTranscript,
  micLevel,
  micDurationSec,
  micError,
  onDismissMicError,
  sttMode,
  localSttModel,
  silenceCountdownMs,
  silenceCountdownTotalMs,
  onStartMicrophone,
  onStopAndSubmitMicrophone,
  onRestartMicrophone,
  onToggleMicrophone,
  onCancelMicrophone,
  registerPracticeMicSubmit,
  incomingFile,
  onIncomingFileConsumed,
}: PracticeStudioPanelProps) {
  const {bi} = useLanguage();
  const preset = TUTOR_PRESETS[activeTutorId];

  // Active lesson & upload/prep state
  const [lesson, setLesson] = useState<StudyLessonPlan | null>(() => loadSavedLesson());
  const [activeStage, setActiveStage] = useState<PracticeStage>('blind');
  const [isDragging, setIsDragging] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [prepError, setPrepError] = useState<string | null>(null);
  const [showUploaderOverlay, setShowUploaderOverlay] = useState(false);

  // Stage 3: Hands-Free continuous voice loop state
  const [handsFreeEnabled, setHandsFreeEnabled] = useState(false);
  const [handsFreePausePreset, setHandsFreePausePreset] =
    useState<HandsFreePausePreset>('standard');
  const handsFreeEnabledRef = useRef(false);
  const handsFreePausePresetRef = useRef<HandsFreePausePreset>('standard');
  const handsFreeListenTimerRef = useRef<number | null>(null);
  const activeStageRef = useRef<PracticeStage>('blind');
  const showUploaderOverlayRef = useRef(false);

  useEffect(() => {
    handsFreeEnabledRef.current = handsFreeEnabled;
  }, [handsFreeEnabled]);

  useEffect(() => {
    handsFreePausePresetRef.current = handsFreePausePreset;
  }, [handsFreePausePreset]);

  useEffect(() => {
    activeStageRef.current = activeStage;
  }, [activeStage]);

  useEffect(() => {
    showUploaderOverlayRef.current = showUploaderOverlay;
  }, [showUploaderOverlay]);

  // Stage 1: Blind Listening state (hidden by default)
  const [showBlindText, setShowBlindText] = useState(false);
  const [blindAudioCache, setBlindAudioCache] = useState<{
    natural?: {base64: string; mimeType: string; tutorId: TutorId; voiceMode: TtsVoiceMode};
    slow?: {base64: string; mimeType: string; tutorId: TutorId; voiceMode: TtsVoiceMode};
  }>({});
  const [activeBlindSpeed, setActiveBlindSpeed] = useState<'natural' | 'slow' | null>(null);

  // Stage 2: Chunk Shadowing & Prosody Scoring state
  const [chunkIndex, setChunkIndex] = useState(0);
  const [pauseSeconds, setPauseSeconds] = useState<3 | 4 | 5>(4);
  const [autoShadowActive, setAutoShadowActive] = useState(false);
  const [pauseRemainingMs, setPauseRemainingMs] = useState(0);
  const [completedChunkIds, setCompletedChunkIds] = useState<Record<string, boolean>>({});
  const [shadowMicEnabled, setShadowMicEnabled] = useState(true);
  const [isShadowRecording, setIsShadowRecording] = useState(false);
  const [isShadowScoring, setIsShadowScoring] = useState(false);
  const [shadowMicLevel, setShadowMicLevel] = useState(0);
  const [shadowMicError, setShadowMicError] = useState<string | null>(null);
  const [teacherProsodyByChunk, setTeacherProsodyByChunk] = useState<
    Record<string, ProsodyTrack>
  >({});
  const [learnerProsodyByChunk, setLearnerProsodyByChunk] = useState<
    Record<string, ProsodyTrack>
  >({});
  const [shadowScoresByChunk, setShadowScoresByChunk] = useState<
    Record<string, ProsodyScoreResult>
  >({});
  const [learnerAudioUrlByChunk, setLearnerAudioUrlByChunk] = useState<
    Record<string, string>
  >({});

  const pauseIntervalRef = useRef<number | null>(null);
  const autoShadowRef = useRef(false);
  const shadowRunTokenRef = useRef(0);
  const shadowMicEnabledRef = useRef(shadowMicEnabled);
  const chunkAudioCacheRef = useRef<
    Record<string, {base64: string; mimeType: string; tutorId: TutorId; voiceMode: TtsVoiceMode}>
  >({});
  const teacherProsodyRef = useRef<Record<string, ProsodyTrack>>({});
  const learnerAudioUrlRef = useRef<Record<string, string>>({});
  const shadowRecorderRef = useRef<MediaRecorder | null>(null);
  const shadowChunksRef = useRef<Blob[]>([]);
  const shadowStreamRef = useRef<MediaStream | null>(null);
  const shadowAudioCtxRef = useRef<AudioContext | null>(null);
  const shadowMeterRafRef = useRef<number | null>(null);
  const shadowDiscardRef = useRef(false);
  const liveTraceRef = useRef<LiveTraceSample[]>([]);

  // Stage 3: Free Practice state
  const [questionIndex, setQuestionIndex] = useState(0);
  const [completedQuestions, setCompletedQuestions] = useState<Record<number, boolean>>({});
  const [practiceMessages, setPracticeMessages] = useState<PracticeMessage[]>([]);
  const [practiceInput, setPracticeInput] = useState('');
  const [isReplying, setIsReplying] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [justCheckedWords, setJustCheckedWords] = useState<string[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const practiceScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const prevPracticeCountRef = useRef<number>(0);
  const prevIsReplyingRef = useRef<boolean>(false);
  const lessonRef = useRef<StudyLessonPlan | null>(lesson);
  const llmConfigRef = useRef<LlmModelConfig>(llmConfig);
  const questionIndexRef = useRef(questionIndex);
  const practiceMessagesRef = useRef(practiceMessages);
  const practiceInputRef = useRef(practiceInput);
  const isReplyingRef = useRef(isReplying);

  useEffect(() => {
    llmConfigRef.current = llmConfig;
  }, [llmConfig]);

  useEffect(() => {
    lessonRef.current = lesson;
    try {
      if (lesson) {
        localStorage.setItem(LESSON_STORAGE_KEY, JSON.stringify(lesson));
      } else {
        localStorage.removeItem(LESSON_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota issues
    }
  }, [lesson]);

  useEffect(() => {
    questionIndexRef.current = questionIndex;
  }, [questionIndex]);

  useEffect(() => {
    practiceMessagesRef.current = practiceMessages;
  }, [practiceMessages]);

  useEffect(() => {
    practiceInputRef.current = practiceInput;
  }, [practiceInput]);

  useEffect(() => {
    isReplyingRef.current = isReplying;
  }, [isReplying]);

  useEffect(() => {
    autoShadowRef.current = autoShadowActive;
  }, [autoShadowActive]);

  useEffect(() => {
    shadowMicEnabledRef.current = shadowMicEnabled;
  }, [shadowMicEnabled]);

  useEffect(() => {
    teacherProsodyRef.current = teacherProsodyByChunk;
  }, [teacherProsodyByChunk]);

  useEffect(() => {
    learnerAudioUrlRef.current = learnerAudioUrlByChunk;
  }, [learnerAudioUrlByChunk]);

  useEffect(() => {
    const countIncreased = practiceMessages.length > prevPracticeCountRef.current;
    const startedReplying = isReplying && !prevIsReplyingRef.current;
    prevPracticeCountRef.current = practiceMessages.length;
    prevIsReplyingRef.current = isReplying;

    if (!countIncreased && !startedReplying) return;
    const container = practiceScrollContainerRef.current;
    if (container) {
      container.scrollTo({
        top: container.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [practiceMessages.length, isReplying]);

  const cleanupShadowMicHandles = useCallback(() => {
    if (shadowMeterRafRef.current !== null) {
      cancelAnimationFrame(shadowMeterRafRef.current);
      shadowMeterRafRef.current = null;
    }
    if (shadowAudioCtxRef.current) {
      void shadowAudioCtxRef.current.close().catch(() => {
        // Ignore close error
      });
      shadowAudioCtxRef.current = null;
    }
    if (shadowStreamRef.current) {
      shadowStreamRef.current.getTracks().forEach((t) => t.stop());
      shadowStreamRef.current = null;
    }
    setShadowMicLevel(0);
  }, []);

  const stopShadowRecording = useCallback(
    (shouldScore: boolean) => {
      shadowDiscardRef.current = !shouldScore;
      const rec = shadowRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          cleanupShadowMicHandles();
          setIsShadowRecording(false);
        }
      } else {
        cleanupShadowMicHandles();
        setIsShadowRecording(false);
      }
    },
    [cleanupShadowMicHandles]
  );

  const clearShadowPause = useCallback(() => {
    if (pauseIntervalRef.current !== null) {
      window.clearInterval(pauseIntervalRef.current);
      pauseIntervalRef.current = null;
    }
    setPauseRemainingMs(0);
    onListeningChange(false);
  }, [onListeningChange]);

  const stopAllStagePlayback = useCallback(() => {
    shadowRunTokenRef.current += 1;
    autoShadowRef.current = false;
    setAutoShadowActive(false);
    setActiveBlindSpeed(null);
    stopShadowRecording(false);
    clearShadowPause();
    stopSpeaking();
  }, [clearShadowPause, stopShadowRecording, stopSpeaking]);

  useEffect(() => {
    return () => {
      if (pauseIntervalRef.current !== null) {
        window.clearInterval(pauseIntervalRef.current);
      }
      shadowDiscardRef.current = true;
      if (shadowRecorderRef.current && shadowRecorderRef.current.state !== 'inactive') {
        try {
          shadowRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      cleanupShadowMicHandles();
      for (const url of Object.values(learnerAudioUrlRef.current)) {
        URL.revokeObjectURL(url);
      }
      onListeningChange(false);
    };
  }, [cleanupShadowMicHandles, onListeningChange]);

  // Reset audio cache if tutor voice or TTS engine changes
  useEffect(() => {
    setBlindAudioCache({});
    chunkAudioCacheRef.current = {};
    setTeacherProsodyByChunk({});
  }, [activeTutorId, ttsVoiceMode]);

  const prepareLessonFromMarkdown = useCallback(
    async (markdownText: string, fileName: string) => {
      stopAllStagePlayback();
      setPrepError(null);
      setIsPreparing(true);

      try {
        const res = await fetch('/api/practice/prepare', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            markdown: markdownText,
            fileName,
            llmConfig: llmConfigRef.current,
          }),
        });
        const data = (await res.json()) as {
          lessonPlan?: StudyLessonPlan;
          error?: string;
          code?: string;
        };
        if (!res.ok || !data.lessonPlan) {
          throw new Error(data.error || 'Could not generate a review lesson from this file.');
        }

        for (const url of Object.values(learnerAudioUrlRef.current)) {
          URL.revokeObjectURL(url);
        }
        chunkAudioCacheRef.current = {};
        setTeacherProsodyByChunk({});
        setLearnerProsodyByChunk({});
        setShadowScoresByChunk({});
        setLearnerAudioUrlByChunk({});
        setShadowMicError(null);

        setLesson(data.lessonPlan);
        setActiveStage('blind');
        setShowBlindText(false);
        setBlindAudioCache({});
        setChunkIndex(0);
        setCompletedChunkIds({});
        setQuestionIndex(0);
        setCompletedQuestions({});
        setPracticeMessages([]);
        setReplyError(null);
        setJustCheckedWords([]);
        setShowUploaderOverlay(false);
      } catch (err) {
        setPrepError(
          err instanceof Error
            ? err.message
            : 'Failed to prepare the Markdown speaking lesson.'
        );
      } finally {
        setIsPreparing(false);
      }
    },
    [stopAllStagePlayback]
  );

  const handleMarkdownFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      if (
        !lower.endsWith('.md') &&
        !lower.endsWith('.markdown') &&
        !lower.endsWith('.txt')
      ) {
        setPrepError(
          bi(
            'Please upload a Markdown (.md) or plain text (.txt) study notes file.',
            '请上传 Markdown (.md) 或纯文本 (.txt) 学习笔记文件。'
          )
        );
        return;
      }

      try {
        const text = await file.text();
        await prepareLessonFromMarkdown(text, file.name);
      } catch {
        setPrepError(
          bi('Could not read the uploaded file.', '无法读取上传的文件。')
        );
      }
    },
    [bi, prepareLessonFromMarkdown]
  );

  // Consume externally dropped .md file from LiveTutorView
  useEffect(() => {
    if (incomingFile) {
      void handleMarkdownFile(incomingFile);
      onIncomingFileConsumed();
    }
  }, [incomingFile, handleMarkdownFile, onIncomingFileConsumed]);

  const handleDropZoneDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleMarkdownFile(file);
    }
  };

  // Stage 1: Blind Listening playback
  const handlePlayBlindScript = async (mode: 'natural' | 'slow') => {
    if (!lesson) return;
    stopAllStagePlayback();
    setActiveBlindSpeed(mode);

    const rateOverride: PracticeSpeechRate = mode === 'slow' ? 0.7 : 1.0;
    const cached =
      mode === 'slow' ? blindAudioCache.slow : blindAudioCache.natural;
    const usableCache =
      cached && cached.tutorId === activeTutorId && cached.voiceMode === ttsVoiceMode
        ? cached
        : undefined;

    await speakLine(lesson.micro_script, {
      rateOverride,
      cachedBase64: usableCache?.base64,
      cachedMimeType: usableCache?.mimeType,
      cachedSourceMode: usableCache?.voiceMode,
      onAudioFetched: (base64, mimeType, sourceMode) => {
        setBlindAudioCache((prev) => ({
          ...prev,
          [mode]: {base64, mimeType, tutorId: activeTutorId, voiceMode: sourceMode ?? ttsVoiceMode},
        }));
      },
      onComplete: () => {
        setActiveBlindSpeed(null);
      },
      onError: () => {
        setActiveBlindSpeed(null);
      },
    });
  };

  // Stage 2: Start microphone recording + live pitch/rhythm trace + local prosody scoring
  const startShadowRecording = useCallback(
    async (item: StudyTargetWord, windowMs: number): Promise<boolean> => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        setShadowMicError(
          bi(
            'Browser microphone recording is unavailable here. You can still listen and shadow along.',
            '当前浏览器不支持录音测分，你仍可正常跟随倒计时开口跟读。'
          )
        );
        return false;
      }

      setShadowMicError(null);
      liveTraceRef.current = [];
      shadowDiscardRef.current = false;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        shadowStreamRef.current = stream;

        const candidateMimes = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/mp4',
          'audio/ogg;codecs=opus',
        ];
        const supportedMime =
          typeof MediaRecorder.isTypeSupported === 'function'
            ? candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) || ''
            : '';
        const recorder = supportedMime
          ? new MediaRecorder(stream, {mimeType: supportedMime})
          : new MediaRecorder(stream);

        shadowChunksRef.current = [];
        shadowRecorderRef.current = recorder;

        const recStartedAt = performance.now();

        // Attach real-time AnalyserNode to stream live pitch & rhythm trace onto Canvas
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as {webkitAudioContext?: typeof AudioContext})
              .webkitAudioContext;
          if (AudioCtx) {
            const audioCtx = new AudioCtx();
            shadowAudioCtxRef.current = audioCtx;
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 2048;
            source.connect(analyser);

            const pcmBuf = new Float32Array(analyser.fftSize);
            const observedHz: number[] = [];
            let lastSampleAt = 0;

            const sampleLoop = (now: number) => {
              if (!shadowAudioCtxRef.current) return;
              shadowMeterRafRef.current = requestAnimationFrame(sampleLoop);
              if (now - lastSampleAt < 45) return;
              lastSampleAt = now;

              analyser.getFloatTimeDomainData(pcmBuf);
              const {hz, rms} = detectFramePitchHz(pcmBuf, audioCtx.sampleRate, 0.012);
              const energy = Math.min(1, rms * 6.5);
              setShadowMicLevel(energy);

              let pitchSt: number | null = null;
              if (hz !== null) {
                observedHz.push(hz);
                const sorted = [...observedHz].sort((a, b) => a - b);
                const med = sorted[Math.floor(sorted.length / 2)] || hz;
                pitchSt = Math.max(-7, Math.min(7, 12 * Math.log2(hz / med)));
              }

              const progress = Math.min(1, (now - recStartedAt) / Math.max(800, windowMs));
              liveTraceRef.current.push({progress, energy, pitchSt});
              if (liveTraceRef.current.length > 180) {
                liveTraceRef.current.shift();
              }
            };
            shadowMeterRafRef.current = requestAnimationFrame(sampleLoop);
          }
        } catch {
          // Live trace is optional; offline scoring still runs onstop
        }

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            shadowChunksRef.current.push(e.data);
          }
        };

        recorder.onstop = async () => {
          const shouldDiscard = shadowDiscardRef.current;
          const actualMime = recorder.mimeType || supportedMime || 'audio/webm';
          const chunks = shadowChunksRef.current;
          shadowChunksRef.current = [];
          shadowRecorderRef.current = null;
          cleanupShadowMicHandles();
          setIsShadowRecording(false);

          if (shouldDiscard || chunks.length === 0) return;

          const blob = new Blob(chunks, {type: actualMime});
          if (blob.size < 80) return;

          setIsShadowScoring(true);
          try {
            const {samples, sampleRate} = await decodeAudioBlobToMono(blob);
            const learnerTrack = extractProsodyFromSamples(samples, sampleRate, 1.0);
            const teacherTrack =
              teacherProsodyRef.current[item.id] ??
              estimateProsodyFromText(item.chunk, item.word, 0.85);

            const score = compareProsody(teacherTrack, learnerTrack);

            // Store playable URL for learner's own voice replay
            const prevUrl = learnerAudioUrlRef.current[item.id];
            if (prevUrl) URL.revokeObjectURL(prevUrl);
            const nextUrl = URL.createObjectURL(blob);

            setLearnerAudioUrlByChunk((prev) => ({...prev, [item.id]: nextUrl}));
            setLearnerProsodyByChunk((prev) => ({...prev, [item.id]: learnerTrack}));
            setShadowScoresByChunk((prev) => ({...prev, [item.id]: score}));
            if (!score.tooQuiet) {
              setCompletedChunkIds((prev) => ({...prev, [item.id]: true}));
            }
          } catch {
            setShadowMicError(
              bi(
                'Could not analyze that recording. Try speaking again clearly.',
                '音频解析失败，请再试一次清晰跟读。'
              )
            );
          } finally {
            setIsShadowScoring(false);
          }
        };

        setIsShadowRecording(true);
        recorder.start(150);
        return true;
      } catch (err) {
        cleanupShadowMicHandles();
        setIsShadowRecording(false);
        const errName = err instanceof DOMException ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setShadowMicError(
            bi(
              'Microphone permission denied — allow mic access in your browser to score rhythm & intonation.',
              '未授予麦克风权限，请在浏览器地址栏允许麦克风以开启节奏与语调打分。'
            )
          );
        } else {
          setShadowMicError(
            bi(
              'Could not access microphone for scoring. You can still shadow along.',
              '无法打开麦克风测分，你仍可正常跟读练习。'
            )
          );
        }
        return false;
      }
    },
    [bi, cleanupShadowMicHandles]
  );

  // Stage 2: Start standalone Record & Score directly (without waiting for teacher to replay)
  const handleRecordShadowDirect = useCallback(async () => {
    const currentLesson = lessonRef.current;
    if (!currentLesson) return;
    const item = currentLesson.target_words[chunkIndex] ?? currentLesson.target_words[0];
    if (!item) return;

    // If already recording, finish immediately & compute score
    if (isShadowRecording) {
      clearShadowPause();
      stopShadowRecording(true);
      return;
    }

    stopAllStagePlayback();
    const runToken = ++shadowRunTokenRef.current;
    const teacherRef =
      teacherProsodyRef.current[item.id] ??
      estimateProsodyFromText(item.chunk, item.word, 0.85);
    if (!teacherProsodyRef.current[item.id]) {
      setTeacherProsodyByChunk((prev) => ({...prev, [item.id]: teacherRef}));
    }

    const totalWindowMs = Math.max(pauseSeconds * 1000, Math.min(7000, teacherRef.durationMs + 2400));
    const started = await startShadowRecording(item, totalWindowMs);
    if (!started || shadowRunTokenRef.current !== runToken) return;

    const startedAt = performance.now();
    setPauseRemainingMs(totalWindowMs);
    onListeningChange(true);

    pauseIntervalRef.current = window.setInterval(() => {
      if (shadowRunTokenRef.current !== runToken) {
        clearShadowPause();
        return;
      }
      const remaining = Math.max(0, totalWindowMs - (performance.now() - startedAt));
      setPauseRemainingMs(remaining);
      if (remaining <= 0) {
        clearShadowPause();
        stopShadowRecording(true);
      }
    }, 80);
  }, [
    chunkIndex,
    clearShadowPause,
    isShadowRecording,
    onListeningChange,
    pauseSeconds,
    startShadowRecording,
    stopAllStagePlayback,
    stopShadowRecording,
  ]);

  // Stage 2: Chunk Shadowing playback + 3–5s attentive listening countdown (+ auto mic scoring)
  const speakChunkAtIndexRef = useRef<
    ((idx: number, continueAuto: boolean) => Promise<void>) | null
  >(null);

  const speakChunkAtIndex = useCallback(
    async (idx: number, continueAuto: boolean) => {
      const currentLesson = lessonRef.current;
      if (!currentLesson || currentLesson.target_words.length === 0) return;

      const clampedIdx = Math.max(
        0,
        Math.min(currentLesson.target_words.length - 1, idx)
      );
      const item = currentLesson.target_words[clampedIdx];
      const runToken = ++shadowRunTokenRef.current;

      stopShadowRecording(false);
      clearShadowPause();
      setChunkIndex(clampedIdx);
      setAutoShadowActive(continueAuto);
      autoShadowRef.current = continueAuto;

      // Seed immediate estimated teacher curve if real WAV hasn't been decoded yet
      if (!teacherProsodyRef.current[item.id]) {
        const est = estimateProsodyFromText(item.chunk, item.word, 0.85);
        setTeacherProsodyByChunk((prev) =>
          prev[item.id] ? prev : {...prev, [item.id]: est}
        );
      }

      const cached = chunkAudioCacheRef.current[item.id];
      const usableCache =
        cached && cached.tutorId === activeTutorId && cached.voiceMode === ttsVoiceMode
          ? cached
          : undefined;

      await speakLine(item.chunk, {
        rateOverride: 0.85,
        cachedBase64: usableCache?.base64,
        cachedMimeType: usableCache?.mimeType,
        cachedSourceMode: usableCache?.voiceMode,
        onAudioFetched: (base64, mimeType, sourceMode) => {
          chunkAudioCacheRef.current[item.id] = {
            base64,
            mimeType,
            tutorId: activeTutorId,
            voiceMode: sourceMode ?? ttsVoiceMode,
          };
          void decodeBase64AudioToMono(base64, mimeType)
            .then(({samples, sampleRate}) => {
              const realTrack = extractProsodyFromSamples(samples, sampleRate, 0.85);
              if (realTrack.durationMs > 200) {
                setTeacherProsodyByChunk((prev) => ({
                  ...prev,
                  [item.id]: realTrack,
                }));
              }
            })
            .catch(() => {
              // Keep phonetic estimate if decode fails
            });
        },
        onComplete: () => {
          if (shadowRunTokenRef.current !== runToken) return;

          // Tutor enters attentive Listening / Nodding state for 3–5 seconds while learner repeats
          const totalPauseMs = pauseSeconds * 1000;
          const startedAt = performance.now();
          setPauseRemainingMs(totalPauseMs);
          onListeningChange(true);

          // Automatically capture learner voice during pause if Mic Scoring is ON
          if (shadowMicEnabledRef.current) {
            void startShadowRecording(item, totalPauseMs);
          }

          pauseIntervalRef.current = window.setInterval(() => {
            if (shadowRunTokenRef.current !== runToken) {
              clearShadowPause();
              return;
            }
            const remaining = Math.max(0, totalPauseMs - (performance.now() - startedAt));
            setPauseRemainingMs(remaining);

            if (remaining <= 0) {
              clearShadowPause();
              if (shadowMicEnabledRef.current) {
                stopShadowRecording(true);
              }
              setCompletedChunkIds((prev) => ({...prev, [item.id]: true}));

              const latestLesson = lessonRef.current;
              if (
                autoShadowRef.current &&
                latestLesson &&
                clampedIdx + 1 < latestLesson.target_words.length
              ) {
                // Give a brief 900ms moment to glance at the score before advancing in Auto-Play
                window.setTimeout(() => {
                  if (shadowRunTokenRef.current === runToken && autoShadowRef.current) {
                    void speakChunkAtIndexRef.current?.(clampedIdx + 1, true);
                  }
                }, 900);
              } else {
                setAutoShadowActive(false);
                autoShadowRef.current = false;
              }
            }
          }, 80);
        },
        onError: () => {
          if (shadowRunTokenRef.current !== runToken) return;
          setAutoShadowActive(false);
          autoShadowRef.current = false;
        },
      });
    },
    [
      activeTutorId,
      clearShadowPause,
      onListeningChange,
      pauseSeconds,
      speakLine,
      startShadowRecording,
      stopShadowRecording,
      ttsVoiceMode,
    ]
  );

  useEffect(() => {
    speakChunkAtIndexRef.current = speakChunkAtIndex;
  }, [speakChunkAtIndex]);

  // Stage 3: Ask a question from the 5-question list
  const clearHandsFreeTimer = useCallback(() => {
    if (handsFreeListenTimerRef.current !== null) {
      window.clearTimeout(handsFreeListenTimerRef.current);
      handsFreeListenTimerRef.current = null;
    }
  }, []);

  const getEffectiveSilenceMs = useCallback((qIdx?: number): number => {
    const presetMs =
      handsFreePausePresetRef.current === 'fast'
        ? 1200
        : handsFreePausePresetRef.current === 'relaxed'
          ? 3000
          : 2000;
    const currentLesson = lessonRef.current;
    const idx = qIdx ?? questionIndexRef.current;
    const q = currentLesson?.questions[idx];
    if (q?.type === 'yes_no') {
      return Math.min(presetMs, 1200);
    }
    return presetMs;
  }, []);

  const scheduleHandsFreeListen = useCallback(
    (qIdx?: number) => {
      clearHandsFreeTimer();
      if (
        !handsFreeEnabledRef.current ||
        activeStageRef.current !== 'freestyle' ||
        showUploaderOverlayRef.current ||
        isReplyingRef.current
      ) {
        return;
      }
      // 400ms speaker reverb cooldown before auto-enabling mic
      handsFreeListenTimerRef.current = window.setTimeout(() => {
        handsFreeListenTimerRef.current = null;
        if (
          !handsFreeEnabledRef.current ||
          activeStageRef.current !== 'freestyle' ||
          showUploaderOverlayRef.current ||
          isReplyingRef.current
        ) {
          return;
        }
        void onStartMicrophone({
          handsFree: true,
          silenceTimeoutMs: getEffectiveSilenceMs(qIdx),
        });
      }, 400);
    },
    [clearHandsFreeTimer, getEffectiveSilenceMs, onStartMicrophone]
  );

  // Clean up hands-free timer & mic on unmount or leaving Stage 3
  useEffect(() => {
    if (activeStage !== 'freestyle' || showUploaderOverlay) {
      clearHandsFreeTimer();
      if (handsFreeEnabledRef.current) {
        handsFreeEnabledRef.current = false;
        setHandsFreeEnabled(false);
        onCancelMicrophone();
      }
    }
  }, [activeStage, showUploaderOverlay, clearHandsFreeTimer, onCancelMicrophone]);

  useEffect(() => {
    return () => {
      clearHandsFreeTimer();
    };
  }, [clearHandsFreeTimer]);

  const handleAskQuestion = useCallback(
    async (idx: number) => {
      const currentLesson = lessonRef.current;
      if (!currentLesson || !currentLesson.questions[idx]) return;

      clearHandsFreeTimer();
      onCancelMicrophone();
      stopAllStagePlayback();
      setQuestionIndex(idx);
      setReplyError(null);

      const q = currentLesson.questions[idx];
      const label =
        q.type === 'yes_no'
          ? `Q${idx + 1} · Yes/No`
          : `Q${idx + 1} · Statement`;

      const tutorMsg: PracticeMessage = {
        id: `pq-${idx}-${Date.now()}`,
        role: 'tutor',
        text: q.prompt,
        timestamp: Date.now(),
        tutorId: activeTutorId,
        questionLabel: label,
      };
      setPracticeMessages((prev) => [...prev, tutorMsg]);

      await speakLine(q.prompt, {
        rateOverride: 1.0,
        onAudioFetched: (audioBase64, audioMimeType, audioSourceMode) => {
          setPracticeMessages((prev) =>
            prev.map((m) =>
              m.id === tutorMsg.id
                ? {...m, audioBase64, audioMimeType, audioSourceMode}
                : m
            )
          );
        },
        onComplete: () => {
          scheduleHandsFreeListen(idx);
        },
      });
    },
    [
      activeTutorId,
      clearHandsFreeTimer,
      onCancelMicrophone,
      scheduleHandsFreeListen,
      speakLine,
      stopAllStagePlayback,
    ]
  );

  // Stage 3: Submit learner spoken/typed response -> dynamic follow-up + Recasting + vocab check-in
  const handleSubmitPracticeAnswer = useCallback(
    async (rawText?: string) => {
      const currentLesson = lessonRef.current;
      if (!currentLesson || isReplyingRef.current) return;

      const trimmed = (rawText ?? practiceInputRef.current).trim();
      if (!trimmed) return;

      const answeredIdx = questionIndexRef.current;
      setPracticeInput('');
      setReplyError(null);
      clearHandsFreeTimer();
      onCancelMicrophone();
      onDismissMicError();
      setJustCheckedWords([]);
      stopAllStagePlayback();

      const userMsg: PracticeMessage = {
        id: `puser-${Date.now()}`,
        role: 'user',
        text: trimmed,
        timestamp: Date.now(),
      };

      const priorHistory = practiceMessagesRef.current
        .slice(-8)
        .map((m) => ({role: m.role, text: m.text}));
      const nextHistory = [...practiceMessagesRef.current, userMsg];
      practiceMessagesRef.current = nextHistory;
      setPracticeMessages(nextHistory);
      setIsReplying(true);
      isReplyingRef.current = true;

      try {
        const res = await fetch('/api/practice/reply', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            tutorName: preset.displayName,
            tutorPersona: preset.roleTitle,
            lessonPlan: currentLesson,
            currentQuestionIndex: answeredIdx,
            userMessage: trimmed,
            history: priorHistory,
            llmConfig: llmConfigRef.current,
          }),
        });

        const data = (await res.json()) as {
          reply?: string;
          recast?: string;
          usedWordIds?: string[];
          advanceQuestion?: boolean;
          error?: string;
        };

        if (!res.ok || !data.reply) {
          throw new Error(
            data.error || 'Could not reach the practice tutor right now.'
          );
        }

        // Update Target Word Check-in Checklist
        const newlyUsedIds = Array.isArray(data.usedWordIds)
          ? data.usedWordIds
          : [];
        if (newlyUsedIds.length > 0) {
          const newlyActivatedLabels: string[] = [];
          setLesson((prev) => {
            if (!prev) return prev;
            const nextWords = prev.target_words.map((tw) => {
              if (newlyUsedIds.includes(tw.id)) {
                if (!tw.used) newlyActivatedLabels.push(tw.word);
                return {...tw, used: true};
              }
              return tw;
            });
            return {...prev, target_words: nextWords};
          });
          if (newlyActivatedLabels.length > 0) {
            setJustCheckedWords(newlyActivatedLabels);
          }
        }

        let nextQIdx = answeredIdx;
        if (data.advanceQuestion) {
          setCompletedQuestions((prev) => ({...prev, [answeredIdx]: true}));
          if (answeredIdx + 1 < currentLesson.questions.length) {
            nextQIdx = Math.min(currentLesson.questions.length - 1, answeredIdx + 1);
            setQuestionIndex(nextQIdx);
          }
        }

        const tutorMsg: PracticeMessage = {
          id: `ptutor-${Date.now()}`,
          role: 'tutor',
          text: data.reply,
          recast: data.recast || undefined,
          timestamp: Date.now(),
          tutorId: activeTutorId,
        };
        setPracticeMessages((prev) => [...prev, tutorMsg]);
        setIsReplying(false);
        isReplyingRef.current = false;

        await speakLine(tutorMsg.text, {
          rateOverride: 1.0,
          onAudioFetched: (audioBase64, audioMimeType, audioSourceMode) => {
            setPracticeMessages((prev) =>
              prev.map((m) =>
                m.id === tutorMsg.id
                  ? {...m, audioBase64, audioMimeType, audioSourceMode}
                  : m
              )
            );
          },
          onComplete: () => {
            scheduleHandsFreeListen(nextQIdx);
          },
        });
      } catch (err) {
        setIsReplying(false);
        isReplyingRef.current = false;
        setReplyError(
          err instanceof Error ? err.message : 'Failed to get practice reply.'
        );
      }
    },
    [
      activeTutorId,
      clearHandsFreeTimer,
      onCancelMicrophone,
      onDismissMicError,
      preset.displayName,
      preset.roleTitle,
      scheduleHandsFreeListen,
      speakLine,
      stopAllStagePlayback,
    ]
  );

  // Register Stage 3 microphone handler with LiveTutorView whenever Stage 3 is active
  useEffect(() => {
    if (lesson && activeStage === 'freestyle' && !showUploaderOverlay) {
      registerPracticeMicSubmit((spokenText) => {
        void handleSubmitPracticeAnswer(spokenText);
      });
    } else {
      registerPracticeMicSubmit(null);
    }
    return () => {
      registerPracticeMicSubmit(null);
    };
  }, [
    lesson,
    activeStage,
    showUploaderOverlay,
    registerPracticeMicSubmit,
    handleSubmitPracticeAnswer,
  ]);

  const toggleWordUsedManual = (wordId: string) => {
    setLesson((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        target_words: prev.target_words.map((tw) =>
          tw.id === wordId ? {...tw, used: !tw.used} : tw
        ),
      };
    });
  };

  const resetWordCheckins = () => {
    setLesson((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        target_words: prev.target_words.map((tw) => ({...tw, used: false})),
      };
    });
    setJustCheckedWords([]);
  };

  const handleStageSwitch = (nextStage: PracticeStage) => {
    if (nextStage === activeStage) return;
    clearHandsFreeTimer();
    if (handsFreeEnabledRef.current) {
      handsFreeEnabledRef.current = false;
      setHandsFreeEnabled(false);
      onCancelMicrophone();
    }
    stopAllStagePlayback();
    setActiveStage(nextStage);
  };

  const handleToggleHandsFree = useCallback(() => {
    if (handsFreeEnabledRef.current) {
      clearHandsFreeTimer();
      handsFreeEnabledRef.current = false;
      setHandsFreeEnabled(false);
      onCancelMicrophone();
      return;
    }

    onDismissMicError();
    setReplyError(null);
    handsFreeEnabledRef.current = true;
    setHandsFreeEnabled(true);

    if (practiceMessagesRef.current.length === 0) {
      void handleAskQuestion(questionIndexRef.current);
      return;
    }

    if (!isSpeaking && !isReplyingRef.current && !isRecording && !isTranscribing) {
      void onStartMicrophone({
        handsFree: true,
        silenceTimeoutMs: getEffectiveSilenceMs(),
      });
    }
  }, [
    clearHandsFreeTimer,
    getEffectiveSilenceMs,
    handleAskQuestion,
    isRecording,
    isSpeaking,
    isTranscribing,
    onCancelMicrophone,
    onDismissMicError,
    onStartMicrophone,
  ]);

  const usedWordCount = useMemo(
    () => (lesson ? lesson.target_words.filter((w) => w.used).length : 0),
    [lesson]
  );

  const microScriptWordCount = useMemo(() => {
    if (!lesson) return 0;
    return lesson.micro_script
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
  }, [lesson]);

  const activeTeacherTrack = useMemo(() => {
    if (!lesson || lesson.target_words.length === 0) return null;
    const item = lesson.target_words[chunkIndex] ?? lesson.target_words[0];
    if (!item) return null;
    return (
      teacherProsodyByChunk[item.id] ??
      estimateProsodyFromText(item.chunk, item.word, 0.85)
    );
  }, [lesson, chunkIndex, teacherProsodyByChunk]);

  // Render Drag-and-Drop Uploader when no lesson is loaded OR user clicks "Upload New .md"
  if (!lesson || showUploaderOverlay) {
    return (
      <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#E8EEF7] font-display flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#0EA5E9]" />
              {bi(
                'Speaking Practice Studio · Upload Study Notes (.md)',
                '口语复习备课室 · 上传 YouTube 字幕与生词笔记 (.md)'
              )}
            </h2>
            <p className="text-xs text-[#98A8BF] mt-1 leading-relaxed">
              {bi(
                'Drop a Markdown file with YouTube subtitles and saved vocabulary. Your tutor will generate a 150-word blind-listening script, chunk shadowing cards, and 5 free-speaking prompts.',
                '拖入包含 YouTube 字幕和生词记录的 Markdown 文件，AI 将先完成备课并生成 3 个可切换的口语训练阶段：盲听输入、语块领读与自由对练。'
              )}
            </p>
          </div>
          {lesson && showUploaderOverlay && (
            <button
              type="button"
              onClick={() => setShowUploaderOverlay(false)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0B0F17] border border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7] whitespace-nowrap shrink-0"
            >
              {bi('Back to Lesson', '返回当前教案')}
            </button>
          )}
        </div>

        {/* Drag-and-Drop .md Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDropZoneDrop}
          onClick={() => {
            if (!isPreparing) fileInputRef.current?.click();
          }}
          className={`relative rounded-xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
            isDragging
              ? 'border-[#0EA5E9] bg-[#0EA5E9]/10'
              : 'border-[#2B3B54] bg-[#0B0F17] hover:border-[#0EA5E9]/60 hover:bg-[#0E1522]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.txt,text/markdown,text/plain"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleMarkdownFile(file);
              e.target.value = '';
            }}
          />

          {isPreparing ? (
            <div className="py-4 space-y-3">
              <Loader2 className="w-8 h-8 text-[#0EA5E9] animate-spin mx-auto" />
              <div className="text-sm font-semibold text-[#E8EEF7]">
                {bi(
                  'Preparing your 3-stage speaking lesson...',
                  '正在备课：提取生词并重组结构化教案...'
                )}
              </div>
              <p className="text-xs text-[#98A8BF] max-w-md mx-auto">
                {bi(
                  'Generating topic summary, target word chunks, 150-word blind-listening micro-script, and 3 Yes/No + 2 Open speaking questions.',
                  '正在生成核心主题、原句语块搭配、150 词盲听微剧本，以及 3 个 Yes/No 引导题 + 2 个开放陈述题。'
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-xl bg-[#131A26] border border-[#233045] flex items-center justify-center mx-auto">
                <Upload className="w-5 h-5 text-[#38BDF8]" />
              </div>
              <div>
                <div className="text-sm font-semibold text-[#E8EEF7]">
                  {bi(
                    'Drag & drop your .md study file here, or click to browse',
                    '将 .md 复习资料拖拽到此处，或点击选择文件'
                  )}
                </div>
                <p className="text-xs text-[#6C7C94] mt-1">
                  {bi(
                    'Supports .md / .markdown / .txt containing YouTube transcripts & vocabulary notes',
                    '支持 .md / .markdown / .txt（包含视频字幕与生词笔记）'
                  )}
                </p>
              </div>
            </div>
          )}
        </div>

        {prepError && (
          <div className="px-4 py-3 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-xs text-[#FCA5A5] flex items-center justify-between gap-3">
            <span>{prepError}</span>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => onOpenModelConfig('llm')}
                className="text-[#38BDF8] hover:underline whitespace-nowrap"
              >
                {bi('Configure LLM', '去配置 LLM')}
              </button>
              <button
                type="button"
                onClick={() => setPrepError(null)}
                className="underline whitespace-nowrap"
              >
                {bi('Dismiss', '关闭')}
              </button>
            </div>
          </div>
        )}

        {/* 3-Stage Preview + One-Click Sample Loader */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="p-3 rounded-lg bg-[#0B0F17] border border-[#1B2536] space-y-1">
            <div className="text-xs font-semibold text-[#38BDF8] flex items-center gap-1.5">
              <Headphones className="w-3.5 h-3.5" />
              {bi('1. Blind Listening', '1. 盲听输入')}
            </div>
            <p className="text-[11px] text-[#98A8BF] leading-relaxed">
              {bi(
                '~150-word natural story hiding text by default, with 0.7× slow replay.',
                '自然语速口播 150 词微剧本，默认隐藏文本，提供慢速重听。'
              )}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-[#0B0F17] border border-[#1B2536] space-y-1">
            <div className="text-xs font-semibold text-[#F59E0B] flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5" />
              {bi('2. Chunk Shadowing', '2. 语块领读')}
            </div>
            <p className="text-[11px] text-[#98A8BF] leading-relaxed">
              {bi(
                'One core phrase at a time with 3–5s pause while the tutor nods for you.',
                '逐条领读核心语块并停顿 3–5 秒等你跟读，单句高亮无干扰。'
              )}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-[#0B0F17] border border-[#1B2536] space-y-1">
            <div className="text-xs font-semibold text-[#34D399] flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5" />
              {bi('3. Free Practice', '3. 自由对练')}
            </div>
            <p className="text-[11px] text-[#98A8BF] leading-relaxed">
              {bi(
                '3 Yes/No + 2 open prompts, natural recasting, and live vocab check-ins.',
                '3 句是非引导 + 2 句陈述问答，自然地道复述并自动打卡生词。'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#1B2536]">
          <span className="text-xs text-[#6C7C94]">
            {bi(
              'Want to test the 3-stage workflow right away?',
              '想先体验一遍完整的 3 阶段复习流程？'
            )}
          </span>
          <button
            type="button"
            disabled={isPreparing}
            onClick={() =>
              void prepareLessonFromMarkdown(
                SAMPLE_STUDY_MARKDOWN,
                'sample-tiny-habits-youtube.md'
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0EA5E9]/15 hover:bg-[#0EA5E9]/25 border border-[#0EA5E9]/45 text-xs font-semibold text-[#38BDF8] transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {bi('Try Sample YouTube Notes (.md)', '加载示例 YouTube 笔记 (.md)')}
          </button>
        </div>
      </div>
    );
  }

  const activeChunk = lesson.target_words[chunkIndex] ?? lesson.target_words[0];
  const activeQuestion = lesson.questions[questionIndex] ?? lesson.questions[0];
  const pauseProgressPct =
    pauseRemainingMs > 0
      ? Math.max(0, Math.min(100, (pauseRemainingMs / (pauseSeconds * 1000)) * 100))
      : 0;

  return (
    <div className="space-y-4">
      {/* Compact Lesson Summary Header */}
      <div className="bg-[#131A26] border border-[#233045] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[11px] font-mono text-[#6C7C94]">
              <FileText className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
              <span className="truncate">{lesson.fileName}</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#34D399] tabular-nums whitespace-nowrap shrink-0">
                {usedWordCount}/{lesson.target_words.length}{' '}
                {bi('words activated', '生词已激活')}
              </span>
            </div>
            <h2 className="text-sm sm:text-[15px] font-semibold text-[#E8EEF7] mt-1 leading-snug">
              {lesson.topic}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => {
              stopAllStagePlayback();
              setShowUploaderOverlay(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5 text-[#0EA5E9]" />
            {bi('New .md', '上传新资料')}
          </button>
        </div>

        {/* 3 Switchable Teaching Stage Tabs */}
        <div
          role="tablist"
          aria-label={bi('Speaking practice stages', '口语复习阶段')}
          className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-[#0B0F17] border border-[#1B2536]"
        >
          {(
            [
              {
                id: 'blind',
                icon: Headphones,
                label: bi('1. Blind Listening', '1. 盲听输入'),
                accent: 'bg-[#0EA5E9] text-[#0B0F17]',
              },
              {
                id: 'shadow',
                icon: Volume2,
                label: bi('2. Chunk Shadowing', '2. 语块领读'),
                accent: 'bg-[#F59E0B] text-[#0B0F17]',
              },
              {
                id: 'freestyle',
                icon: MessageSquare,
                label: bi('3. Free Practice', '3. 自由对练'),
                accent: 'bg-[#10B981] text-[#0B0F17]',
              },
            ] as const
          ).map((stage) => {
            const Icon = stage.icon;
            const active = activeStage === stage.id;
            return (
              <button
                key={stage.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleStageSwitch(stage.id)}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? stage.accent
                    : 'text-[#98A8BF] hover:text-[#E8EEF7] hover:bg-[#131A26]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{stage.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ================= STAGE 1: BLIND LISTENING ================= */}
      {activeStage === 'blind' && (
        <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#E8EEF7] font-display">
                {bi('Stage 1 · Blind Listening Input', '阶段 1 · 盲听输入')}
              </h3>
              <p className="text-xs text-[#98A8BF] mt-0.5">
                {bi(
                  `Listen to ${preset.displayName} speak the ~${microScriptWordCount}-word rewritten story without subtitles first to catch all ${lesson.target_words.length} target words by ear.`,
                  `脱离原视频画面，先听 ${preset.displayName} 用自然语速口播约 ${microScriptWordCount} 词的改写微剧本，用耳朵捕捉全部 ${lesson.target_words.length} 个目标生词。`
                )}
              </p>
            </div>
            <span className="text-[11px] font-mono tabular-nums px-2.5 py-1 rounded bg-[#0B0F17] border border-[#1B2536] text-[#98A8BF] whitespace-nowrap shrink-0">
              {microScriptWordCount} {bi('words', '词')} · {lesson.target_words.length}{' '}
              {bi('targets', '生词')}
            </span>
          </div>

          {/* Primary Listening Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {isSpeaking ? (
              <button
                type="button"
                onClick={stopAllStagePlayback}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border border-[#EF4444]/45 text-xs font-semibold text-[#FCA5A5] transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5" />
                {bi('Stop Listening', '停止播放')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handlePlayBlindScript('natural')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                {bi('Play Natural Speed (1.0×)', '自然语速盲听 (1.0×)')}
              </button>
            )}

            <button
              type="button"
              onClick={() => void handlePlayBlindScript('slow')}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isSpeaking && activeBlindSpeed === 'slow'
                  ? 'bg-[#F59E0B]/20 border-[#F59E0B]/55 text-[#FBBF24]'
                  : 'bg-[#0B0F17] hover:bg-[#192232] border-[#233045] text-[#E8EEF7]'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#F59E0B]" />
              {bi('Slow Replay (0.7×)', '慢速重听 (0.7×)')}
            </button>

            <button
              type="button"
              onClick={() => setShowBlindText((v) => !v)}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-xs font-medium text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
            >
              {showBlindText ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" />
                  {bi('Hide Text', '隐藏文本')}
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5 text-[#38BDF8]" />
                  {bi('Show Text', '显示文本')}
                </>
              )}
            </button>
          </div>

          {/* Blind Curtain OR Highlighted Script */}
          {!showBlindText ? (
            <div className="rounded-xl bg-[#0B0F17] border border-[#1B2536] p-8 text-center space-y-3">
              <div
                className={`w-12 h-12 rounded-full mx-auto flex items-center justify-center border ${
                  isSpeaking
                    ? 'bg-[#0EA5E9]/15 border-[#0EA5E9]/50 text-[#38BDF8]'
                    : 'bg-[#131A26] border-[#233045] text-[#6C7C94]'
                }`}
              >
                <Headphones className="w-5 h-5" />
              </div>
              <div className="text-sm font-medium text-[#E8EEF7]">
                {isSpeaking
                  ? activeBlindSpeed === 'slow'
                    ? bi(
                        'Playing slowly (0.7×) — watch mouth articulation & listen for key phrases',
                        '正在慢速重播 (0.7×) — 观察口型并捕捉核心生词'
                      )
                    : bi(
                        'Listening at natural pace — focus on meaning & catch familiar chunks',
                        '正在自然语速口播 — 专注倾听并辨认语境中的生词'
                      )
                  : bi(
                      'Subtitles hidden for blind listening',
                      '盲听模式：字幕默认隐藏'
                    )}
              </div>
              <p className="text-xs text-[#6C7C94] max-w-md mx-auto">
                {bi(
                  'Try listening once or twice before clicking "Show Text" to verify every target word you caught.',
                  '建议先完整听 1–2 遍，再点击“显示文本”核对听漏的生词搭配。'
                )}
              </p>
            </div>
          ) : (
            <div className="rounded-xl bg-[#0B0F17] border border-[#233045] p-5 space-y-3">
              <div className="flex items-center justify-between text-[11px] text-[#6C7C94]">
                <span>
                  {bi(
                    'Micro-Script (click any highlighted target word to hear its chunk)',
                    '盲听微剧本（点击高亮生词可立即朗读对应语块）'
                  )}
                </span>
                <span className="font-mono text-[#38BDF8]">i+1 Script</span>
              </div>
              <p className="text-[15px] leading-8 text-[#E8EEF7]">
                {highlightTermsInText(
                  lesson.micro_script,
                  lesson.target_words,
                  (wordItem) => {
                    stopAllStagePlayback();
                    void speakLine(wordItem.chunk, {rateOverride: 0.85});
                  }
                )}
              </p>
            </div>
          )}

          {/* Smooth transition to Stage 2 */}
          <div className="flex items-center justify-between pt-2 border-t border-[#1B2536]">
            <span className="text-xs text-[#6C7C94]">
              {bi(
                'Ready to train mouth muscle memory on the core chunks?',
                '听出大概意思后，进入下一阶段逐条跟读核心语块'
              )}
            </span>
            <button
              type="button"
              onClick={() => handleStageSwitch('shadow')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/45 text-xs font-semibold text-[#FBBF24] transition-colors whitespace-nowrap shrink-0"
            >
              {bi('Next: Chunk Shadowing', '进入阶段 2：语块领读')}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ================= STAGE 2: CHUNK SHADOWING ================= */}
      {activeStage === 'shadow' && activeChunk && (
        <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 space-y-4">
          {/* Header, Auto Mic Scoring Toggle & Pause Duration Selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#E8EEF7] font-display">
                {bi('Stage 2 · Chunk Shadowing & Prosody Test', '阶段 2 · 语块领读与节奏语调测分')}
              </h3>
              <p className="text-xs text-[#98A8BF] mt-0.5">
                {bi(
                  'Repeat aloud after the tutor — live waves compare your rhythm & pitch contour and score each take.',
                  '老师领读后大声跟读，动态波形将实时对比你的节奏与语调起伏并打分。'
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShadowMicEnabled((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  shadowMicEnabled
                    ? 'bg-[#10B981]/15 border-[#10B981]/45 text-[#34D399]'
                    : 'bg-[#0B0F17] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                }`}
                title={bi(
                  'Automatically open microphone during the shadowing pause to score rhythm & intonation',
                  '领读停顿期间自动开启麦克风，对比节奏和语调并打分'
                )}
              >
                {shadowMicEnabled ? (
                  <Mic className="w-3 h-3" />
                ) : (
                  <MicOff className="w-3 h-3" />
                )}
                {shadowMicEnabled
                  ? bi('Auto Score: ON', '自动测分：开')
                  : bi('Auto Score: OFF', '自动测分：关')}
              </button>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-[#98A8BF] whitespace-nowrap">
                  {bi('Pause', '停顿')}
                </span>
                <div className="inline-flex items-center p-0.5 rounded-md bg-[#0B0F17] border border-[#233045]">
                  {([3, 4, 5] as const).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setPauseSeconds(sec)}
                      className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded transition-colors whitespace-nowrap ${
                        pauseSeconds === sec
                          ? 'bg-[#F59E0B] text-[#0B0F17] font-semibold'
                          : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Single-Phrase Spotlight Card */}
          <div className="rounded-xl bg-[#0B0F17] border border-[#233045] p-5 sm:p-6 text-center space-y-3">
            <div className="flex items-center justify-between text-[11px] font-mono text-[#6C7C94]">
              <span className="tabular-nums">
                CHUNK {chunkIndex + 1} / {lesson.target_words.length}
              </span>
              <span className="text-[#38BDF8] font-semibold uppercase tracking-wide">
                {activeChunk.word}
              </span>
            </div>

            <div className="py-1.5">
              <p className="text-xl sm:text-2xl font-semibold text-[#E8EEF7] leading-snug tracking-tight">
                “{highlightWordInChunk(activeChunk.chunk, activeChunk.word)}”
              </p>
              <p className="text-xs text-[#98A8BF] mt-2 max-w-lg mx-auto">
                {activeChunk.definition}
              </p>
            </div>

            {/* Live Tutor / Learner Turn Indicator + Pause Countdown Bar */}
            <div className="max-w-md mx-auto space-y-2 pt-1">
              {isShadowScoring ? (
                <div className="inline-flex items-center gap-2 text-xs font-medium text-[#38BDF8]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {bi(
                    'Analyzing your rhythm & pitch contour...',
                    '正在比对你的节奏与语调曲线并打分...'
                  )}
                </div>
              ) : pauseRemainingMs > 0 || isShadowRecording ? (
                <>
                  <div className="flex items-center justify-between text-xs font-medium text-[#34D399]">
                    <span className="inline-flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5" />
                      {isShadowRecording
                        ? bi(
                            'Recording your shadowing — speak aloud!',
                            '正在收音测分 — 请大声跟读语块！'
                          )
                        : bi(
                            'Your turn — speak the phrase aloud!',
                            '轮到你了 — 大声跟读这句语块！'
                          )}
                    </span>
                    <div className="flex items-center gap-2">
                      {pauseRemainingMs > 0 && (
                        <span className="font-mono tabular-nums">
                          {(pauseRemainingMs / 1000).toFixed(1)}s
                        </span>
                      )}
                      {isShadowRecording && (
                        <button
                          type="button"
                          onClick={() => {
                            clearShadowPause();
                            stopShadowRecording(true);
                          }}
                          className="px-2 py-0.5 rounded bg-[#10B981] text-[#0B0F17] text-[11px] font-semibold whitespace-nowrap"
                        >
                          {bi('Score Now', '立即打分')}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="h-2 rounded-full bg-[#131A26] overflow-hidden border border-[#1B2536]">
                    <div
                      className="h-full bg-[#10B981] transition-[width] duration-75"
                      style={{width: `${pauseProgressPct}%`}}
                    />
                  </div>
                </>
              ) : isSpeaking ? (
                <div className="text-xs font-medium text-[#38BDF8]">
                  {bi(
                    `${preset.displayName} is modeling pronunciation — watch the blue melody curve`,
                    `${preset.displayName} 正在领读 — 注意观察下方蓝色语调与节拍曲线`
                  )}
                </div>
              ) : (
                <div className="text-xs text-[#6C7C94]">
                  {bi(
                    'Click "Play & Shadow" to hear & auto-score, or "Record & Score" to test your rhythm immediately.',
                    '点击“领读并测分”听示范后自动录音打分，或点“录音测分”直接对比你的节奏与语调。'
                  )}
                </div>
              )}
            </div>
          </div>

          {shadowMicError && (
            <div className="px-3.5 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-xs text-[#FCA5A5] flex items-center justify-between gap-2">
              <span>{shadowMicError}</span>
              <button
                type="button"
                onClick={() => setShadowMicError(null)}
                className="underline shrink-0"
              >
                {bi('Dismiss', '关闭')}
              </button>
            </div>
          )}

          {/* Dynamic 60 FPS Intonation & Rhythm Visualizer + Score Breakdown */}
          <ShadowingProsodyCanvas
            chunkText={activeChunk.chunk}
            teacherTrack={activeTeacherTrack}
            learnerTrack={learnerProsodyByChunk[activeChunk.id] ?? null}
            scoreResult={shadowScoresByChunk[activeChunk.id] ?? null}
            isTeacherSpeaking={isSpeaking}
            isRecordingShadow={isShadowRecording}
            liveTraceRef={liveTraceRef}
            liveMicLevel={shadowMicLevel}
            learnerAudioUrl={learnerAudioUrlByChunk[activeChunk.id] ?? null}
            onReplayTeacher={() => void speakChunkAtIndex(chunkIndex, false)}
            onRetryShadow={() => void handleRecordShadowDirect()}
          />

          {/* Shadowing Transport Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {isSpeaking || pauseRemainingMs > 0 || autoShadowActive || isShadowRecording ? (
                <>
                  {isShadowRecording && (
                    <button
                      type="button"
                      onClick={() => {
                        clearShadowPause();
                        stopShadowRecording(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#34D399] text-[#0B0F17] text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {bi('Stop & Score', '说完并打分')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={stopAllStagePlayback}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border border-[#EF4444]/45 text-xs font-semibold text-[#FCA5A5] whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3.5 h-3.5" />
                    {bi('Stop', '停止')}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void speakChunkAtIndex(chunkIndex, false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0B0F17] text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {shadowMicEnabled
                      ? bi('Play & Shadow', '领读并测分')
                      : bi('Play & Shadow', '领读本句')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRecordShadowDirect()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/45 text-xs font-semibold text-[#34D399] whitespace-nowrap shrink-0"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    {bi('Record & Score', '录音测分')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void speakChunkAtIndex(chunkIndex, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0EA5E9]/15 hover:bg-[#0EA5E9]/25 border border-[#0EA5E9]/45 text-xs font-semibold text-[#38BDF8] whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    {bi('Auto-Play All', '自动连读')}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={onToggleCloseUp}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 ${
                  closeUpMode
                    ? 'bg-[#F59E0B]/20 border-[#F59E0B]/50 text-[#FBBF24]'
                    : 'bg-[#0B0F17] hover:bg-[#192232] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                }`}
              >
                <ZoomIn className="w-3.5 h-3.5" />
                {bi('Mouth Close-Up', '嘴部特写')}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={chunkIndex === 0}
                onClick={() => {
                  stopAllStagePlayback();
                  setChunkIndex((i) => Math.max(0, i - 1));
                }}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-xs text-[#E8EEF7] disabled:opacity-35 whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                {bi('Prev', '上一条')}
              </button>
              <button
                type="button"
                disabled={chunkIndex >= lesson.target_words.length - 1}
                onClick={() => {
                  stopAllStagePlayback();
                  setChunkIndex((i) =>
                    Math.min(lesson.target_words.length - 1, i + 1)
                  );
                }}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-xs text-[#E8EEF7] disabled:opacity-35 whitespace-nowrap shrink-0"
              >
                {bi('Next', '下一条')}
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Minimal Chunk Progress Bar with Best Score Badges */}
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#1B2536]">
            {lesson.target_words.map((tw, idx) => {
              const isCurrent = idx === chunkIndex;
              const isDone = Boolean(completedChunkIds[tw.id]);
              const chunkScore = shadowScoresByChunk[tw.id];
              const hasScore = Boolean(chunkScore && !chunkScore.tooQuiet);
              return (
                <button
                  key={tw.id}
                  type="button"
                  onClick={() => {
                    stopAllStagePlayback();
                    setChunkIndex(idx);
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono transition-colors whitespace-nowrap ${
                    isCurrent
                      ? 'bg-[#F59E0B] text-[#0B0F17] font-semibold'
                      : isDone
                        ? 'bg-[#10B981]/15 border border-[#10B981]/40 text-[#34D399]'
                        : 'bg-[#0B0F17] border border-[#1B2536] text-[#98A8BF] hover:text-[#E8EEF7]'
                  }`}
                >
                  {isDone ? '✓ ' : ''}
                  {idx + 1}. {tw.word}
                  {hasScore ? ` · ${chunkScore!.overallScore}` : ''}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#1B2536]">
            <span className="text-xs text-[#6C7C94]">
              {bi(
                'Chunks feeling smooth? Activate them in live Q&A next.',
                '读顺之后，进入自由对练把这些生词脱口而出。'
              )}
            </span>
            <button
              type="button"
              onClick={() => handleStageSwitch('freestyle')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/45 text-xs font-semibold text-[#34D399] transition-colors whitespace-nowrap shrink-0"
            >
              {bi('Next: Free Practice', '进入阶段 3：自由对练')}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ================= STAGE 3: FREE PRACTICE + VOCAB CHECK-IN ================= */}
      {activeStage === 'freestyle' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left 8 cols: 5-Question Navigator + Live Q&A with Recasting */}
          <div className="xl:col-span-8 bg-[#131A26] border border-[#233045] rounded-xl flex flex-col h-[560px]">
            {/* 5-Question Progress Strip */}
            <div className="p-3.5 border-b border-[#1B2536] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {lesson.questions.map((q, idx) => {
                    const active = idx === questionIndex;
                    const done = Boolean(completedQuestions[idx]);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => void handleAskQuestion(idx)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors whitespace-nowrap ${
                          active
                            ? q.type === 'yes_no'
                              ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                              : 'bg-[#F59E0B] text-[#0B0F17] font-semibold'
                            : done
                              ? 'bg-[#10B981]/15 border border-[#10B981]/40 text-[#34D399]'
                              : 'bg-[#0B0F17] border border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                        }`}
                      >
                        {done && !active ? '✓ ' : ''}Q{idx + 1} ·{' '}
                        {q.type === 'yes_no' ? 'Y/N' : bi('Open', '陈述')}
                      </button>
                    );
                  })}
                </div>

                {activeQuestion && (
                  <button
                    type="button"
                    onClick={() => void handleAskQuestion(questionIndex)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0EA5E9]/15 hover:bg-[#0EA5E9]/25 border border-[#0EA5E9]/40 text-[11px] font-semibold text-[#38BDF8] whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3 h-3" />
                    {bi('Ask Q', '朗读本题')}
                    {questionIndex + 1}
                  </button>
                )}
              </div>

              {activeQuestion && (
                <div className="rounded-lg bg-[#0B0F17] border border-[#1B2536] px-3.5 py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-mono text-[#6C7C94] flex items-center gap-2">
                      <span
                        className={
                          activeQuestion.type === 'yes_no'
                            ? 'text-[#38BDF8]'
                            : 'text-[#F59E0B]'
                        }
                      >
                        {activeQuestion.type === 'yes_no'
                          ? bi('Warm-Up Yes/No', '热身 Yes/No 引导')
                          : bi('Open Statement', '陈述表达题')}
                      </span>
                      {activeQuestion.targetWords.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">
                            {bi('Try using', '试着用上')}:{' '}
                            <span className="text-[#E8EEF7]">
                              {activeQuestion.targetWords.join(', ')}
                            </span>
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm text-[#E8EEF7] mt-1 leading-snug">
                      {activeQuestion.prompt}
                    </p>
                  </div>
                </div>
              )}

              {/* Hands-Free Automatic Voice Conversation Control Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleToggleHandsFree}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      handsFreeEnabled
                        ? 'bg-[#10B981] hover:bg-[#34D399] text-[#0B0F17] shadow-sm shadow-[#10B981]/25'
                        : 'bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/45 text-[#34D399]'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        handsFreeEnabled ? 'bg-[#0B0F17] animate-pulse' : 'bg-[#34D399]'
                      }`}
                    />
                    {handsFreeEnabled
                      ? bi('Hands-Free On (Click to Pause)', '自动语音对话中（点击暂停）')
                      : bi('Start Hands-Free Voice', '开启自动语音对话')}
                  </button>

                  {/* Silence Pause Preset Selector */}
                  <div className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F17] border border-[#233045] p-0.5">
                    <span className="px-1.5 text-[10px] text-[#6C7C94] whitespace-nowrap">
                      {bi('Pause:', '停顿:')}
                    </span>
                    {(
                      [
                        {id: 'fast', label: bi('1.2s', '快 1.2s')},
                        {id: 'standard', label: bi('2.0s', '标准 2.0s')},
                        {id: 'relaxed', label: bi('3.0s', '宽松 3.0s')},
                      ] as Array<{id: HandsFreePausePreset; label: string}>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setHandsFreePausePreset(opt.id)}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors whitespace-nowrap ${
                          handsFreePausePreset === opt.id
                            ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                            : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Active STT Engine Indicator -> opens STT drawer */}
                <button
                  type="button"
                  onClick={() => onOpenModelConfig('stt')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[10px] font-mono text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap"
                  title={bi(
                    'Click to switch between Browser STT (single language) and Local STT (mixed CN+EN)',
                    '点击切换浏览器 STT（仅单语种）与本地 STT（支持中英混合）'
                  )}
                >
                  <Mic className="w-3 h-3 text-[#A78BFA]" />
                  <span>
                    {sttMode === 'local'
                      ? bi(`Local STT · ${localSttModel}`, `本地 STT · ${localSttModel}`)
                      : bi('Browser STT · EN only', '浏览器 STT · 仅单语')}
                  </span>
                </button>
              </div>
            </div>

            {/* Scrollable Free-Practice Transcript */}
            <div
              ref={practiceScrollContainerRef}
              className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5"
            >
              {practiceMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-3">
                  <div className="w-11 h-11 rounded-full bg-[#10B981]/15 border border-[#10B981]/40 flex items-center justify-center text-[#34D399]">
                    <Mic className="w-5 h-5" />
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <div className="text-sm font-semibold text-[#E8EEF7]">
                      {bi(
                        'Start Free Speaking Practice',
                        '开始自由口语对练'
                      )}
                    </div>
                    <p className="text-xs text-[#98A8BF] leading-relaxed">
                      {bi(
                        `Have ${preset.displayName} ask Question 1, then press the mic to answer. Your tutor will nod while listening, follow up naturally, and recast any hesitant phrasing.`,
                        `点击下方让 ${preset.displayName} 抛出第 1 题，然后点击麦克风回答。收音时老师会点头倾听，并自然追问及地道复述（Recasting）你的句子。`
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleAskQuestion(0)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#34D399] text-[#0B0F17] text-xs font-semibold whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {bi('Start with Question 1', '从第 1 题开始提问')}
                  </button>
                </div>
              ) : (
                practiceMessages.map((msg) => {
                  const isTutor = msg.role === 'tutor';
                  const speaker = isTutor
                    ? TUTOR_PRESETS[msg.tutorId ?? activeTutorId].displayName
                    : bi('You', '你');
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isTutor ? 'items-start' : 'items-end'}`}
                    >
                      <div className="flex items-center gap-2 text-[11px] text-[#6C7C94] mb-1 px-1">
                        <span className="font-medium text-[#98A8BF]">{speaker}</span>
                        {msg.questionLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[#38BDF8]">
                              {msg.questionLabel}
                            </span>
                          </>
                        )}
                      </div>

                      <div
                        className={`max-w-[90%] rounded-xl px-4 py-3 text-sm leading-relaxed space-y-2.5 ${
                          isTutor
                            ? 'bg-[#0B0F17] border border-[#233045] text-[#E8EEF7]'
                            : 'bg-[#0EA5E9] text-[#0B0F17] font-medium'
                        }`}
                      >
                        <p>{msg.text}</p>

                        {/* Natural Recast Highlight Box */}
                        {isTutor && msg.recast && (
                          <div className="rounded-lg bg-[#10B981]/10 border border-[#10B981]/35 px-3 py-2 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-[#34D399] inline-flex items-center gap-1">
                                <Sparkles className="w-3 h-3" />
                                {bi('Natural Recast', '更地道复述 (Recasting)')}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  void speakLine(msg.recast!, {rateOverride: 0.85})
                                }
                                className="inline-flex items-center gap-1 text-[11px] text-[#34D399] hover:underline whitespace-nowrap shrink-0"
                              >
                                <Volume2 className="w-3 h-3" />
                                {bi('Hear', '听一遍')}
                              </button>
                            </div>
                            <p className="text-xs text-[#E8EEF7] italic">
                              “{msg.recast}”
                            </p>
                          </div>
                        )}

                        {isTutor && (
                          <div className="flex items-center gap-3 pt-1.5 border-t border-[#1B2536]">
                            <button
                              type="button"
                              onClick={() =>
                                void speakLine(msg.text, {
                                  cachedBase64:
                                    msg.tutorId === activeTutorId &&
                                    (!msg.audioSourceMode || msg.audioSourceMode === ttsVoiceMode)
                                      ? msg.audioBase64
                                      : undefined,
                                  cachedMimeType: msg.audioMimeType,
                                  cachedSourceMode: msg.audioSourceMode,
                                  onAudioFetched: (audioBase64, audioMimeType, audioSourceMode) => {
                                    setPracticeMessages((prev) =>
                                      prev.map((m) =>
                                        m.id === msg.id
                                          ? {
                                              ...m,
                                              audioBase64,
                                              audioMimeType,
                                              audioSourceMode,
                                              tutorId: activeTutorId,
                                            }
                                          : m
                                      )
                                    );
                                  },
                                })
                              }
                              className="inline-flex items-center gap-1 text-xs text-[#98A8BF] hover:text-[#38BDF8] whitespace-nowrap"
                            >
                              <Play className="w-3 h-3" />
                              {bi('Replay', '重听')}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {isReplying && (
                <div className="flex flex-col items-start">
                  <div className="text-[11px] text-[#98A8BF] mb-1 px-1">
                    {preset.displayName}
                  </div>
                  <div className="rounded-xl px-4 py-2.5 bg-[#0B0F17] border border-[#233045] text-xs text-[#98A8BF]">
                    {bi(
                      'Listening & crafting follow-up + recast...',
                      '正在思考追问与地道复述...'
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Newly Activated Word Toast */}
            {justCheckedWords.length > 0 && (
              <div className="mx-4 mb-2 px-3 py-1.5 rounded-lg bg-[#10B981]/15 border border-[#10B981]/40 text-xs text-[#34D399] flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  {bi('Activated target word(s):', '成功打卡生词：')}{' '}
                  <strong>{justCheckedWords.join(', ')}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setJustCheckedWords([])}
                  className="text-[11px] underline shrink-0"
                >
                  {bi('OK', '知道了')}
                </button>
              </div>
            )}

            {(replyError || micError) && (
              <div className="mx-4 mb-2 px-3 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-xs text-[#FCA5A5] flex items-center justify-between gap-2">
                <span>{micError || replyError}</span>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenModelConfig('llm')}
                    className="text-[#38BDF8] hover:underline whitespace-nowrap"
                  >
                    {bi('Configure LLM', '去配置 LLM')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReplyError(null);
                      onDismissMicError();
                    }}
                    className="underline"
                  >
                    {bi('Dismiss', '关闭')}
                  </button>
                </div>
              </div>
            )}

            {/* Live Mic Listening & Hands-Free State Banner */}
            {(handsFreeEnabled || isRecording || isTranscribing || interimTranscript) && (
              <div className="mx-4 mb-2 px-3.5 py-2 rounded-lg bg-[#10B981]/15 border border-[#10B981]/40 text-xs text-[#34D399] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isRecording && (
                      <span className="inline-flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                        {[0.35, 0.7, 1, 0.65, 0.4].map((scale, idx) => (
                          <span
                            key={idx}
                            className="w-1 rounded-full bg-[#34D399] transition-[height] duration-75"
                            style={{
                              height: `${Math.max(25, Math.round(Math.min(1, micLevel * scale + 0.12) * 100))}%`,
                            }}
                          />
                        ))}
                      </span>
                    )}
                    <span className="truncate">
                      {isTranscribing
                        ? bi(
                            sttMode === 'local'
                              ? `Transcribing with ${localSttModel}...`
                              : 'Transcribing your spoken answer...',
                            sttMode === 'local'
                              ? `正在通过本地 ${localSttModel} 识别语音...`
                              : '正在识别你的语音回答...'
                          )
                        : isReplying
                          ? bi('Tutor is thinking...', '老师思考中，麦克风已静音...')
                          : isSpeaking && handsFreeEnabled
                            ? bi(
                                'Tutor is speaking (mic muted to prevent echo)...',
                                '老师讲话中（麦克风已自动静音防回声，讲完自动倾听）...'
                              )
                            : isRecording && silenceCountdownMs !== null
                              ? `${interimTranscript ? `“${interimTranscript}” · ` : ''}${bi(
                                  `Auto-sending in ${(silenceCountdownMs / 1000).toFixed(1)}s — keep speaking to cancel`,
                                  `${(silenceCountdownMs / 1000).toFixed(1)}s 后自动发送，继续说话可打断`
                                )}`
                              : interimTranscript
                                ? `${bi('Heard', '听到')}: “${interimTranscript}”`
                                : isRecording && handsFreeEnabled
                                  ? bi(
                                      `Listening (${micDurationSec}s) — speak naturally, pauses auto-send`,
                                      `正在自动倾听 (${micDurationSec}s) — 直接开口说话，停顿后自动发送`
                                    )
                                  : isRecording
                                    ? bi(
                                        `Recording (${micDurationSec}s) — speak now (e.g. "Yes"), then click Send`,
                                        `正在收音 (${micDurationSec}s) — 说完回答后点击“说完发送”`
                                      )
                                    : bi(
                                        'Hands-free standby — waiting for next turn...',
                                        '自动语音对话就绪 — 等待开启下一轮倾听...'
                                      )}
                    </span>
                  </div>
                  {isRecording && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          void onRestartMicrophone({
                            handsFree: handsFreeEnabled,
                            silenceTimeoutMs: getEffectiveSilenceMs(),
                          })
                        }
                        className="px-2 py-0.5 rounded bg-[#0B0F17]/70 hover:bg-[#0B0F17] border border-[#233045] text-[#E8EEF7] whitespace-nowrap"
                        title={bi('Clear and speak again', '清空当前内容重新说')}
                      >
                        {bi('Retry', '重说')}
                      </button>
                      {!handsFreeEnabled && (
                        <button
                          type="button"
                          onClick={onCancelMicrophone}
                          className="text-[#98A8BF] hover:text-[#E8EEF7] whitespace-nowrap"
                        >
                          {bi('Cancel', '取消')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onStopAndSubmitMicrophone}
                        className="px-2.5 py-0.5 rounded bg-[#10B981] text-[#0B0F17] font-semibold whitespace-nowrap"
                      >
                        {handsFreeEnabled
                          ? bi('Send Now', '立即发送')
                          : bi('Stop & Send', '说完发送')}
                      </button>
                    </div>
                  )}
                </div>

                {/* Live Silence Auto-Submit Countdown Progress Bar */}
                {isRecording && silenceCountdownMs !== null && silenceCountdownTotalMs > 0 && (
                  <div className="h-1 w-full rounded-full bg-[#0B0F17]/80 overflow-hidden">
                    <div
                      className="h-full bg-[#34D399] transition-[width] duration-100 ease-linear"
                      style={{
                        width: `${Math.max(
                          0,
                          Math.min(100, (silenceCountdownMs / silenceCountdownTotalMs) * 100)
                        )}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Quick Yes/No helper strip on Q1-Q3 alongside Voice & Keyboard */}
            {activeQuestion?.type === 'yes_no' && !isRecording && !isTranscribing && (
              <div className="px-3.5 pt-2 flex items-center justify-between gap-2 border-t border-[#1B2536]/70">
                <span className="text-[11px] text-[#6C7C94] truncate">
                  {bi(
                    'Yes/No warm-up: speak "Yes" / "No" via mic, type, or tap:',
                    '是非热身题：可直接按麦克风说 "Yes" / "No"，或键入 / 点选：'
                  )}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {['Yes', 'No'].map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      disabled={isReplying}
                      onClick={() => void handleSubmitPracticeAnswer(choice)}
                      className="px-2.5 py-1 rounded-md bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] hover:border-[#0EA5E9]/50 text-xs font-medium text-[#E8EEF7] disabled:opacity-45 transition-colors whitespace-nowrap"
                    >
                      {choice}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Voice + Text Answer Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSubmitPracticeAnswer();
              }}
              className="p-3.5 border-t border-[#1B2536] flex items-center gap-2"
            >
              <button
                type="button"
                onClick={onToggleMicrophone}
                disabled={isReplying || isTranscribing}
                className={`inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg border text-xs font-semibold transition-colors shrink-0 whitespace-nowrap ${
                  isRecording
                    ? 'bg-[#EF4444] border-[#EF4444] text-white'
                    : 'bg-[#10B981]/15 hover:bg-[#10B981]/25 border-[#10B981]/45 text-[#34D399]'
                } disabled:opacity-45`}
                title={
                  isRecording
                    ? bi('Stop recording and send answer', '停止收音并发送回答')
                    : bi('Answer with microphone', '点击使用麦克风回答')
                }
              >
                {isTranscribing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isRecording ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
                <span>
                  {isTranscribing
                    ? bi('Transcribing', '识别中')
                    : isRecording
                      ? bi('Send Voice', '说完发送')
                      : bi('Speak', '麦克风')}
                </span>
              </button>

              <input
                type="text"
                value={practiceInput}
                onChange={(e) => setPracticeInput(e.target.value)}
                placeholder={
                  activeQuestion?.type === 'yes_no'
                    ? bi(
                        'Speak or type "Yes" / "No" or a short sentence...',
                        '用麦克风说或键入 "Yes" / "No"，或完整回答...'
                      )
                    : bi(
                        'Speak with mic or type your 1–2 sentence answer...',
                        '按麦克风开口陈述，或用键盘输入 1–2 句英文...'
                      )
                }
                className="flex-1 h-10 px-3.5 rounded-lg bg-[#0B0F17] border border-[#233045] focus:border-[#10B981] focus:outline-none text-sm text-[#E8EEF7] placeholder:text-[#6C7C94]"
              />

              <button
                type="submit"
                disabled={!practiceInput.trim() || isReplying || isTranscribing}
                className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg bg-[#10B981] hover:bg-[#34D399] text-[#0B0F17] text-xs font-semibold transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                {bi('Reply', '回答')}
              </button>
            </form>
          </div>

          {/* Right 4 cols: Target Word Check-in Checklist (生词打卡清单) */}
          <aside className="xl:col-span-4 bg-[#131A26] border border-[#233045] rounded-xl flex flex-col max-h-[560px]">
            <div className="p-3.5 border-b border-[#1B2536] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-[#E8EEF7] font-display">
                  {bi('Target Word Check-in', '生词打卡清单')}
                </h4>
                <span className="text-xs font-mono tabular-nums text-[#34D399] font-semibold">
                  {usedWordCount}/{lesson.target_words.length}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#0B0F17] overflow-hidden">
                <div
                  className="h-full bg-[#10B981] transition-[width] duration-300"
                  style={{
                    width: `${
                      lesson.target_words.length > 0
                        ? Math.round(
                            (usedWordCount / lesson.target_words.length) * 100
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
              <p className="text-[11px] text-[#6C7C94]">
                {bi(
                  'Words auto-check as you use them in speech. Click speaker to hear chunk.',
                  '对练中说出目标生词将自动打卡，点击喇叭可重听语块。'
                )}
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {lesson.target_words.map((tw) => (
                <div
                  key={tw.id}
                  className={`rounded-lg p-2.5 border transition-colors flex items-start gap-2 ${
                    tw.used
                      ? 'bg-[#10B981]/10 border-[#10B981]/35'
                      : 'bg-[#0B0F17] border-[#1B2536]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleWordUsedManual(tw.id)}
                    className="mt-0.5 shrink-0 text-[#34D399] hover:scale-105 transition-transform"
                    title={
                      tw.used
                        ? bi('Marked as used (click to uncheck)', '已打卡（点击取消）')
                        : bi('Click to mark as used manually', '点击手动打卡')
                    }
                  >
                    {tw.used ? (
                      <Check className="w-4 h-4 text-[#34D399]" />
                    ) : (
                      <Circle className="w-4 h-4 text-[#475569]" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-xs font-semibold leading-tight ${
                        tw.used
                          ? 'text-[#34D399] line-through decoration-[#34D399]/60'
                          : 'text-[#E8EEF7]'
                      }`}
                    >
                      {tw.word}
                    </div>
                    <div className="text-[11px] text-[#98A8BF] mt-0.5 leading-snug">
                      {tw.chunk}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void speakLine(tw.chunk, {rateOverride: 0.85})}
                    className="p-1 rounded text-[#6C7C94] hover:text-[#38BDF8] hover:bg-[#131A26] shrink-0"
                    title={bi('Pronounce chunk', '朗读语块')}
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {usedWordCount > 0 && (
              <div className="p-2.5 border-t border-[#1B2536] flex justify-end">
                <button
                  type="button"
                  onClick={resetWordCheckins}
                  className="text-[11px] text-[#6C7C94] hover:text-[#E8EEF7] transition-colors"
                >
                  {bi('Reset Check-ins', '重置打卡')}
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

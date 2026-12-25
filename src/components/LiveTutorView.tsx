import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  BookOpen,
  BrainCircuit,
  Eye,
  Film,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RotateCcw,
  Send,
  Server,
  Settings2,
  SlidersHorizontal,
  Square,
  Upload,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  FRAME_SLOT_IDS,
  VISEME_IDS,
} from '../types/tutor';
import type {
  BrowserTtsConfig,
  ChatMessage,
  LlmModelConfig,
  LocalSttConfig,
  LocalTtsConfig,
  MotionPreset,
  MouthBlendMode,
  PronunciationDrill,
  RuntimeHudState,
  SttMode,
  TtsVoiceMode,
  TutorBundle,
  TutorId,
  VisemeId,
} from '../types/tutor';
import {
  PRONUNCIATION_DRILLS,
  getTutorDisplayMeta,
  TUTOR_PRESETS,
  VISEME_SPEC_MAP,
} from '../data/tutorPresets';
import {
  createNeutralWeightMap,
  evaluateCoarticulatedVisemes,
} from '../engine/phonetics';
import {AudioMasterClock, pickBrowserVoiceForTutor} from '../engine/audioClock';
import {AvatarMotionEngine} from '../engine/motionEngine';
import {
  DigitalHumanCanvasRenderer,
  LoadedImageBank,
} from '../engine/canvasRenderer';
import {AlignmentStats} from '../engine/frameAlignment';
import {LivingVideoPlayer} from '../engine/livingVideoEngine';
import {loadLivingVideoBlob} from '../storage/bundleStorage';
import {
  DEFAULT_BROWSER_TTS_CONFIG,
  DEFAULT_LLM_CONFIG,
  DEFAULT_LOCAL_STT_CONFIG,
  DEFAULT_LOCAL_TTS_CONFIG,
  isBrowserTtsSupported,
  joinApiEndpointUrl,
  loadSavedBrowserTtsConfig,
  loadSavedLlmConfig,
  loadSavedLocalSttConfig,
  loadSavedLocalTtsConfig,
  loadSavedSttMode,
  loadSavedVoiceMode,
  saveBrowserTtsConfig,
  saveLlmConfig,
  saveLocalSttConfig,
  saveLocalTtsConfig,
  saveSttMode,
  saveVoiceMode,
} from '../storage/modelConfigStorage';
import {useLanguage} from '../i18n/LanguageContext';
import {
  PracticeSpeakOptions,
  PracticeStudioPanel,
} from './PracticeStudioPanel';
import {
  AsyncTestStatus,
  ModelConfigDrawer,
  ModelDrawerSection,
} from './ModelConfigDrawer';

interface LiveTutorViewProps {
  activeTutorId: TutorId;
  onSelectTutor: (id: TutorId) => void;
  bundle: TutorBundle;
  availableTutorIds?: TutorId[];
  bundles?: Partial<Record<TutorId, TutorBundle>>;
  useDemoMode: boolean;
  onToggleDemoMode: (val: boolean) => void;
  demoTriggerCount: number;
  onOpenAssetFactory: () => void;
}

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionResultList {
  readonly length: number;
  [index: number]: BrowserSpeechRecognitionResult;
}

interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: BrowserSpeechRecognitionResultList;
}

interface BrowserSpeechRecognitionErrorEvent {
  readonly error: string;
  readonly message?: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onsoundstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

function getBrowserSpeechRecognitionCtor(): BrowserSpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

const LOCAL_TTS_PLAYBACK_CHUNK_CHARS = 120;

function splitTextForLocalTts(rawText: string, maxChars = 280): string[] {
  const normalized = String(rawText || '').replace(/\s+/g, ' ').trim().slice(0, 4000);
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const rawSentences = normalized
    .split(/(?<=[.!?。！？;；])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const pieces: string[] = [];
  for (const sentence of rawSentences) {
    if (sentence.length <= maxChars) {
      pieces.push(sentence);
      continue;
    }
    const subClauses = sentence
      .split(/(?<=[,，:：—–])\s+/)
      .map((c) => c.trim())
      .filter(Boolean);
    for (const clause of subClauses) {
      if (clause.length <= maxChars) {
        pieces.push(clause);
      } else {
        const words = clause.split(/\s+/);
        let cur = '';
        for (const w of words) {
          if (!cur) {
            cur = w;
          } else if (cur.length + 1 + w.length <= maxChars) {
            cur = `${cur} ${w}`;
          } else {
            pieces.push(cur);
            cur = w;
          }
        }
        if (cur) pieces.push(cur);
      }
    }
  }

  const chunks: string[] = [];
  let current = '';
  for (const p of pieces) {
    if (!current) {
      current = p;
    } else if (current.length + 1 + p.length <= maxChars) {
      current = `${current} ${p}`;
    } else {
      chunks.push(current);
      current = p;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [normalized.slice(0, maxChars)];
}

function parseWavPcmChunk(bytes: Uint8Array): {
  audioFormat: number;
  numChannels: number;
  sampleRate: number;
  bitsPerSample: number;
  pcmData: Uint8Array;
} | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    return null;
  }
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let foundFmt = false;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = view.getUint32(offset, false);
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyOffset = offset + 8;
    if (chunkId === 0x666d7420 && bodyOffset + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(bodyOffset, true);
      numChannels = view.getUint16(bodyOffset + 2, true);
      sampleRate = view.getUint32(bodyOffset + 4, true);
      bitsPerSample = view.getUint16(bodyOffset + 14, true);
      foundFmt = true;
    } else if (chunkId === 0x64617461) {
      dataOffset = bodyOffset;
      const available = bytes.byteLength - bodyOffset;
      dataSize = chunkSize > 0 && chunkSize <= available ? chunkSize : available;
      break;
    }
    const step = chunkSize + (chunkSize % 2);
    if (step <= 0) break;
    offset = bodyOffset + step;
  }

  if (!foundFmt || dataOffset < 0 || dataSize <= 0) return null;
  return {
    audioFormat,
    numChannels,
    sampleRate,
    bitsPerSample,
    pcmData: bytes.subarray(dataOffset, dataOffset + dataSize),
  };
}

function concatLocalTtsAudioChunks(chunks: Uint8Array[], mimeType: string): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];

  const isWav = mimeType.includes('wav') || parseWavPcmChunk(chunks[0]) !== null;
  if (isWav) {
    const parsed = chunks.map(parseWavPcmChunk);
    const first = parsed[0];
    if (
      first &&
      parsed.every(
        (p) =>
          p !== null &&
          p.audioFormat === first.audioFormat &&
          p.numChannels === first.numChannels &&
          p.sampleRate === first.sampleRate &&
          p.bitsPerSample === first.bitsPerSample
      )
    ) {
      const bytesPerSample = Math.max(1, Math.floor(first.bitsPerSample / 8));
      const blockAlign = first.numChannels * bytesPerSample;
      const pauseFrames = Math.round(first.sampleRate * 0.12);
      const pauseBytesLen = pauseFrames * blockAlign;

      let totalDataBytes = 0;
      for (let i = 0; i < parsed.length; i++) {
        totalDataBytes += parsed[i]!.pcmData.byteLength;
        if (i < parsed.length - 1) totalDataBytes += pauseBytesLen;
      }

      const out = new Uint8Array(44 + totalDataBytes);
      const view = new DataView(out.buffer);
      const byteRate = first.sampleRate * blockAlign;

      view.setUint32(0, 0x52494646, false); // "RIFF"
      view.setUint32(4, 36 + totalDataBytes, true);
      view.setUint32(8, 0x57415645, false); // "WAVE"
      view.setUint32(12, 0x666d7420, false); // "fmt "
      view.setUint32(16, 16, true);
      view.setUint16(20, first.audioFormat, true);
      view.setUint16(22, first.numChannels, true);
      view.setUint32(24, first.sampleRate, true);
      view.setUint32(28, byteRate, true);
      view.setUint16(32, blockAlign, true);
      view.setUint16(34, first.bitsPerSample, true);
      view.setUint32(36, 0x64617461, false); // "data"
      view.setUint32(40, totalDataBytes, true);

      let cursor = 44;
      for (let i = 0; i < parsed.length; i++) {
        const pcm = parsed[i]!.pcmData;
        out.set(pcm, cursor);
        cursor += pcm.byteLength;
        if (i < parsed.length - 1) {
          cursor += pauseBytesLen; // Already zero-initialized silence
        }
      }
      return out;
    }
  }

  // MP3 / fallback binary concatenation (strip ID3v2 header on chunks after the first)
  const stripped = chunks.map((chunk, idx) => {
    if (
      idx > 0 &&
      chunk.byteLength >= 10 &&
      chunk[0] === 0x49 &&
      chunk[1] === 0x44 &&
      chunk[2] === 0x33
    ) {
      const id3Size =
        ((chunk[6] & 0x7f) << 21) |
        ((chunk[7] & 0x7f) << 14) |
        ((chunk[8] & 0x7f) << 7) |
        (chunk[9] & 0x7f);
      const skip = 10 + id3Size;
      if (skip < chunk.byteLength) return chunk.subarray(skip);
    }
    return chunk;
  });

  const totalLen = stripped.reduce((sum, b) => sum + b.byteLength, 0);
  const combined = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of stripped) {
    combined.set(part, pos);
    pos += part.byteLength;
  }
  return combined;
}

const WELCOME_MESSAGE_A =
  "Hi there! I'm Claire. Try typing a sentence, speaking with the mic, or clicking a pronunciation drill so we can practice together.";
const WELCOME_MESSAGE_B =
  "Hello! I'm David. Let's work on clear, natural English today. Ask me anything or pick a pronunciation drill to watch my mouth articulation up close.";

type SpeechRatePreset = 0.5 | 0.7 | 0.85 | 1.0;

const SPEECH_RATE_PRESETS: Array<{value: SpeechRatePreset; label: string}> = [
  {value: 0.5, label: '0.5×'},
  {value: 0.7, label: '0.7×'},
  {value: 0.85, label: '0.85×'},
  {value: 1.0, label: '1.0×'},
];

function formatSpeechRate(rate: SpeechRatePreset): string {
  return rate === 1 ? '1.0×' : `${rate}×`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function isLoopbackHostUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    const h = u.hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
  } catch {
    return false;
  }
}

const SHORT_ANSWER_WHITELIST =
  /^(yes|no|ok|okay|hi|hey|yeah|yep|nope|sure|right|true|false|maybe|please|thanks|好|好的|是|是的|对|不对|不|不是|嗯|可以|行)[.!?。！？]*$/i;

function isMeaningfulSpokenText(raw: string): boolean {
  const cleaned = raw.trim();
  if (!cleaned) return false;
  if (SHORT_ANSWER_WHITELIST.test(cleaned)) return true;
  // Strip punctuation/spaces to measure actual spoken content length
  const alnumOrCjk = cleaned.replace(/[\s.,!?;:'"()\-—…，。！？；：（）]/g, '');
  return alnumOrCjk.length >= 2;
}

function cleanSttTranscript(raw: string): string {
  return raw
    .replace(/<\|[^|]+\|>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function createSilentWavBlob(durationSec = 0.4, sampleRate = 16000): Blob {
  const numSamples = Math.max(1600, Math.round(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  return new Blob([buffer], {type: 'audio/wav'});
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
    };
    reader.onerror = () => reject(new Error('Failed to encode recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

export interface MicStartOptions {
  handsFree?: boolean;
  silenceTimeoutMs?: number;
}

export function LiveTutorView({
  activeTutorId,
  onSelectTutor,
  bundle,
  availableTutorIds,
  bundles,
  useDemoMode,
  onToggleDemoMode,
  demoTriggerCount,
  onOpenAssetFactory,
}: LiveTutorViewProps) {
  const {bi} = useLanguage();
  const preset = getTutorDisplayMeta(activeTutorId, bundle);
  const switcherTutorIds: TutorId[] =
    availableTutorIds && availableTutorIds.length > 0
      ? availableTutorIds
      : (['tutorA', 'tutorB'] as TutorId[]);
  const bundlesRef = useRef(bundles);
  bundlesRef.current = bundles;
  const uploadedFrameCount = FRAME_SLOT_IDS.filter((id) =>
    Boolean(bundle.frames[id]?.imageDataUrl)
  ).length;

  // Canvas & engine refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<DigitalHumanCanvasRenderer | null>(null);
  const clockRef = useRef<AudioMasterClock | null>(null);
  const motionEngineRef = useRef<AvatarMotionEngine | null>(null);
  const livingPlayerRef = useRef<LivingVideoPlayer | null>(null);
  const imageBankRef = useRef<LoadedImageBank>({baseImage: null, frames: {}});

  // Runtime animation refs (kept out of React state for zero-jank 30 FPS canvas rendering)
  const smoothedWeightsRef = useRef(createNeutralWeightMap());
  const manualVisemeRef = useRef<VisemeId | null>(null);
  const forceBlinkUntilRef = useRef<number>(0);
  const nextBlinkAtRef = useRef<number>(performance.now() + 2800);
  const blinkStartAtRef = useRef<number>(0);
  const closeUpTargetRef = useRef<number>(0);
  const closeUpCurrentRef = useRef<number>(0);
  const showRoiOverlayRef = useRef<boolean>(false);
  const debugOpenRef = useRef<boolean>(false);
  const useDemoModeRef = useRef<boolean>(useDemoMode);
  const bundleRef = useRef<TutorBundle>(bundle);
  const presetRef = useRef(preset);
  const blendModeRef = useRef<MouthBlendMode>('crisp');
  const crispnessRef = useRef<number>(0.86);
  const warpStrengthRef = useRef<number>(0.35);
  const articulationIntensityRef = useRef<number>(0.75);
  const motionPresetRef = useRef<MotionPreset>('natural');
  const isListeningRef = useRef<boolean>(false);
  const autoAlignFramesRef = useRef<boolean>(true);
  const useLivingVideoRef = useRef<boolean>(true);
  const ttsVoiceModeRef = useRef<TtsVoiceMode>('browser');
  const llmConfigRef = useRef<LlmModelConfig>(DEFAULT_LLM_CONFIG);
  const browserTtsConfigRef = useRef<BrowserTtsConfig>(DEFAULT_BROWSER_TTS_CONFIG);
  const localTtsConfigRef = useRef<LocalTtsConfig>(DEFAULT_LOCAL_TTS_CONFIG);
  const sttModeRef = useRef<SttMode>('browser');
  const localSttConfigRef = useRef<LocalSttConfig>(DEFAULT_LOCAL_STT_CONFIG);
  const speechRateRef = useRef<SpeechRatePreset>(1.0);
  const activeTutorIdRef = useRef<TutorId>(activeTutorId);
  const speakRequestSeqRef = useRef<number>(0);

  // UI state
  const [rightPanelMode, setRightPanelMode] = useState<'practice' | 'chat'>('practice');
  const [isPracticeListening, setIsPracticeListening] = useState(false);
  const [incomingMdFile, setIncomingMdFile] = useState<File | null>(null);
  const [quickDropHover, setQuickDropHover] = useState(false);
  const [closeUpMode, setCloseUpMode] = useState(false);
  const [speechRate, setSpeechRate] = useState<SpeechRatePreset>(1.0);
  const [debugOpen, setDebugOpen] = useState(false);
  const [modelDrawerOpen, setModelDrawerOpen] = useState(false);
  const [modelDrawerFocus, setModelDrawerFocus] = useState<ModelDrawerSection | null>(null);
  const [manualViseme, setManualViseme] = useState<VisemeId | null>(null);
  const [showRoiOverlay, setShowRoiOverlay] = useState(false);
  const [blendMode, setBlendMode] = useState<MouthBlendMode>('crisp');
  const [crispness, setCrispness] = useState<number>(0.86);
  const [warpStrength, setWarpStrength] = useState<number>(0.35);
  const [articulationIntensity, setArticulationIntensity] = useState<number>(0.75);
  const [motionPreset, setMotionPreset] = useState<MotionPreset>('natural');
  const [autoAlignFrames, setAutoAlignFrames] = useState<boolean>(true);
  const [useLivingVideo, setUseLivingVideo] = useState<boolean>(true);
  const [livingVideoState, setLivingVideoState] = useState<'none' | 'loading' | 'ready'>('none');
  const [livingLoadPct, setLivingLoadPct] = useState<number>(0);
  const [alignmentStats, setAlignmentStats] = useState<AlignmentStats>({
    alignedCount: 0,
    maxShiftPx: 0,
    blinkEyeAutoDetected: false,
  });
  const [ttsVoiceMode, setTtsVoiceMode] = useState<TtsVoiceMode>(() => {
    const initial = loadSavedVoiceMode();
    ttsVoiceModeRef.current = initial;
    return initial;
  });
  const [llmConfig, setLlmConfig] = useState<LlmModelConfig>(() => {
    const initial = loadSavedLlmConfig();
    llmConfigRef.current = initial;
    return initial;
  });
  const [browserTtsConfig, setBrowserTtsConfig] = useState<BrowserTtsConfig>(() => {
    const initial = loadSavedBrowserTtsConfig();
    browserTtsConfigRef.current = initial;
    return initial;
  });
  const [localTtsConfig, setLocalTtsConfig] = useState<LocalTtsConfig>(() => {
    const initial = loadSavedLocalTtsConfig();
    localTtsConfigRef.current = initial;
    return initial;
  });
  const [llmTestStatus, setLlmTestStatus] = useState<AsyncTestStatus>({
    state: 'idle',
    message: '',
  });
  const [browserTtsTestStatus, setBrowserTtsTestStatus] = useState<AsyncTestStatus>({
    state: 'idle',
    message: '',
  });
  const [localTtsTestStatus, setLocalTtsTestStatus] = useState<AsyncTestStatus>({
    state: 'idle',
    message: '',
  });
  const [sttMode, setSttMode] = useState<SttMode>(() => {
    const initial = loadSavedSttMode();
    sttModeRef.current = initial;
    return initial;
  });
  const [localSttConfig, setLocalSttConfig] = useState<LocalSttConfig>(() => {
    const initial = loadSavedLocalSttConfig();
    localSttConfigRef.current = initial;
    return initial;
  });
  const [localSttTestStatus, setLocalSttTestStatus] = useState<AsyncTestStatus>({
    state: 'idle',
    message: '',
  });
  const [silenceCountdownMs, setSilenceCountdownMs] = useState<number | null>(null);
  const [silenceCountdownTotalMs, setSilenceCountdownTotalMs] = useState<number>(2000);
  const [discoveredLocalVoices, setDiscoveredLocalVoices] = useState<string[]>([]);
  const [isFetchingTts, setIsFetchingTts] = useState(false);
  const [ttsFallbackNotice, setTtsFallbackNotice] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [hud, setHud] = useState<RuntimeHudState>({
    fps: 30,
    audioClockMs: 0,
    durationMs: 0,
    isPlaying: false,
    engineMode: 'demo',
    audioSource: 'idle',
    isBlinking: false,
    breathingOffsetPx: 0,
    rotationDeg: 0,
    activeVisemes: [{id: 'V00', weight: 1}],
    currentWord: '',
    currentPhoneme: '·',
  });

  // Conversation state
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-a',
      role: 'tutor',
      text: WELCOME_MESSAGE_A,
      timestamp: Date.now(),
      tutorId: 'tutorA',
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [micError, setMicError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [micDurationSec, setMicDurationSec] = useState(0);

  const chatScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const prevChatCountRef = useRef<number>(messages.length);
  const prevIsThinkingRef = useRef<boolean>(false);
  const speechRecognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const finalTranscriptRef = useRef<string>('');
  const latestTranscriptRef = useRef<string>('');
  const micSubmittedRef = useRef<boolean>(false);
  const micErrorOccurredRef = useRef<boolean>(false);
  const micSpeechPulseRef = useRef<number>(0);
  const micMeterRafRef = useRef<number | null>(null);
  const micTimerRef = useRef<number | null>(null);
  const micCancelRef = useRef<boolean>(false);
  const messagesRef = useRef<ChatMessage[]>(messages);
  const lastTutorMessageRef = useRef<ChatMessage | null>(messages[0]);
  const practiceMicSubmitRef = useRef<((spokenText: string) => void) | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Keep refs synchronized with latest props/state
  useEffect(() => {
    useDemoModeRef.current = useDemoMode;
  }, [useDemoMode]);

  useEffect(() => {
    bundleRef.current = bundle;
    presetRef.current = preset;
  }, [bundle, preset]);

  useEffect(() => {
    closeUpTargetRef.current = closeUpMode ? 1 : 0;
  }, [closeUpMode]);

  useEffect(() => {
    speechRateRef.current = speechRate;
    clockRef.current?.setPlaybackRate(speechRate);
  }, [speechRate]);

  useEffect(() => {
    ttsVoiceModeRef.current = ttsVoiceMode;
    saveVoiceMode(ttsVoiceMode);
  }, [ttsVoiceMode]);

  useEffect(() => {
    llmConfigRef.current = llmConfig;
    saveLlmConfig(llmConfig);
  }, [llmConfig]);

  useEffect(() => {
    browserTtsConfigRef.current = browserTtsConfig;
    saveBrowserTtsConfig(browserTtsConfig);
  }, [browserTtsConfig]);

  useEffect(() => {
    localTtsConfigRef.current = localTtsConfig;
    saveLocalTtsConfig(localTtsConfig);
  }, [localTtsConfig]);

  useEffect(() => {
    sttModeRef.current = sttMode;
    saveSttMode(sttMode);
  }, [sttMode]);

  useEffect(() => {
    localSttConfigRef.current = localSttConfig;
    saveLocalSttConfig(localSttConfig);
  }, [localSttConfig]);

  useEffect(() => {
    activeTutorIdRef.current = activeTutorId;
  }, [activeTutorId]);

  useEffect(() => {
    manualVisemeRef.current = manualViseme;
  }, [manualViseme]);

  useEffect(() => {
    debugOpenRef.current = debugOpen;
  }, [debugOpen]);

  useEffect(() => {
    if (!debugOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDebugOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [debugOpen]);

  useEffect(() => {
    showRoiOverlayRef.current = showRoiOverlay;
  }, [showRoiOverlay]);

  useEffect(() => {
    blendModeRef.current = blendMode;
  }, [blendMode]);

  useEffect(() => {
    crispnessRef.current = crispness;
  }, [crispness]);

  useEffect(() => {
    warpStrengthRef.current = warpStrength;
  }, [warpStrength]);

  useEffect(() => {
    articulationIntensityRef.current = articulationIntensity;
  }, [articulationIntensity]);

  useEffect(() => {
    motionPresetRef.current = motionPreset;
  }, [motionPreset]);

  useEffect(() => {
    isListeningRef.current = isRecording || isPracticeListening;
  }, [isRecording, isPracticeListening]);

  useEffect(() => {
    autoAlignFramesRef.current = autoAlignFrames;
  }, [autoAlignFrames]);

  useEffect(() => {
    useLivingVideoRef.current = useLivingVideo;
  }, [useLivingVideo]);

  // Hydrate Living Video Base into synchronized ImageBitmap ring buffer when available
  const livingVideoUpdatedAt = bundle.livingVideo?.updatedAt ?? null;
  useEffect(() => {
    let cancelled = false;
    livingPlayerRef.current?.dispose();
    livingPlayerRef.current = null;

    const meta = bundle.livingVideo;
    if (useDemoMode || !meta || !meta.tracks?.length) {
      setLivingVideoState('none');
      setLivingLoadPct(0);
      return;
    }

    setLivingVideoState('loading');
    setLivingLoadPct(0);
    const player = new LivingVideoPlayer();
    livingPlayerRef.current = player;

    void loadLivingVideoBlob(activeTutorId, meta).then(async (record) => {
      if (cancelled || !record) {
        if (!cancelled) setLivingVideoState('none');
        return;
      }
      const ok = await player.load(record.blob, meta, (pct) => {
        if (!cancelled) setLivingLoadPct(pct);
      });
      if (!cancelled) {
        if (ok && imageBankRef.current.baseImage) {
          void player.calibrateAgainstBase(
            imageBankRef.current.baseImage,
            bundleRef.current.mouthRoi,
            presetRef.current.demoEyeCenterY
          );
        }
        setLivingVideoState(ok ? 'ready' : 'none');
      }
    });

    return () => {
      cancelled = true;
      player.dispose();
      if (livingPlayerRef.current === player) {
        livingPlayerRef.current = null;
      }
    };
  }, [activeTutorId, livingVideoUpdatedAt, useDemoMode]);

  useEffect(() => {
    const countIncreased = messages.length > prevChatCountRef.current;
    const startedThinking = isThinking && !prevIsThinkingRef.current;
    prevChatCountRef.current = messages.length;
    prevIsThinkingRef.current = isThinking;

    if (!countIncreased && !startedThinking) return;
    const container = chatScrollContainerRef.current;
    if (container) {
      container.scrollTo({
        top: container.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [messages.length, isThinking]);

  // Preload HTMLImageElement textures into memory whenever bundle or tutor changes
  useEffect(() => {
    let cancelled = false;
    let alignTimer: number | null = null;
    const bank: LoadedImageBank = {baseImage: null, frames: {}};

    const scheduleAlignmentWarmup = () => {
      if (cancelled || useDemoMode) return;
      if (alignTimer !== null) window.clearTimeout(alignTimer);
      alignTimer = window.setTimeout(() => {
        if (cancelled || !rendererRef.current) return;
        const stats = rendererRef.current.inspectAlignmentStats(
          bundleRef.current,
          presetRef.current,
          imageBankRef.current
        );
        if (!cancelled) {
          setAlignmentStats(stats);
        }
      }, 120);
    };

    const baseSrc =
      !useDemoMode && bundle.basePlateDataUrl
        ? bundle.basePlateDataUrl
        : preset.starterPortraitUrl;

    const baseEl = new Image();
    baseEl.onload = () => {
      if (!cancelled) {
        bank.baseImage = baseEl;
        imageBankRef.current = {...bank};
        void livingPlayerRef.current?.calibrateAgainstBase(
          baseEl,
          bundleRef.current.mouthRoi,
          presetRef.current.demoEyeCenterY
        );
        scheduleAlignmentWarmup();
      }
    };
    baseEl.src = baseSrc;

    for (const slotId of FRAME_SLOT_IDS) {
      const dataUrl = bundle.frames[slotId]?.imageDataUrl;
      if (!dataUrl) continue;
      const frameImg = new Image();
      frameImg.onload = () => {
        if (!cancelled) {
          bank.frames[slotId] = frameImg;
          imageBankRef.current = {
            baseImage: bank.baseImage ?? imageBankRef.current.baseImage,
            frames: {...bank.frames},
          };
          scheduleAlignmentWarmup();
        }
      };
      frameImg.src = dataUrl;
    }

    return () => {
      cancelled = true;
      if (alignTimer !== null) window.clearTimeout(alignTimer);
    };
  }, [bundle, preset, useDemoMode]);

  // Stop speech cleanly when switching tutors and update greeting if only welcome exists
  const prevTutorRef = useRef<TutorId>(activeTutorId);
  useEffect(() => {
    if (prevTutorRef.current !== activeTutorId) {
      prevTutorRef.current = activeTutorId;
      speakRequestSeqRef.current += 1;
      setIsFetchingTts(false);
      clockRef.current?.stop();
      setIsSpeaking(false);
      smoothedWeightsRef.current = createNeutralWeightMap();

      setMessages((prev) => {
        if (prev.length === 1 && prev[0].id.startsWith('welcome-')) {
          const nextWelcome: ChatMessage = {
            id: `welcome-${activeTutorId}`,
            role: 'tutor',
            text: getTutorDisplayMeta(activeTutorId, bundle).greeting,
            timestamp: Date.now(),
            tutorId: activeTutorId,
          };
          lastTutorMessageRef.current = nextWelcome;
          return [nextWelcome];
        }
        return prev;
      });
    }
  }, [activeTutorId]);

  // Deterministic 30 FPS HTML5 Canvas rendering loop (zero network/AI calls!)
  useEffect(() => {
    if (!rendererRef.current) {
      rendererRef.current = new DigitalHumanCanvasRenderer();
    }
    if (!clockRef.current) {
      clockRef.current = new AudioMasterClock();
    }
    if (!motionEngineRef.current) {
      motionEngineRef.current = new AvatarMotionEngine();
    }

    let rafId = 0;
    const TARGET_FRAME_MS = 1000 / 45;
    let lastDrawTime = 0;
    let fpsFrames = 0;
    let fpsWindowStart = performance.now();
    let measuredFps = 30;
    let lastHudPublish = 0;
    let lastPublishedWord = '';
    let lastPublishedPhoneme = '·';
    let lastPublishedPlaying = false;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);

      if (now - lastDrawTime < TARGET_FRAME_MS - 1.5) {
        return;
      }
      lastDrawTime = now;
      fpsFrames += 1;
      if (now - fpsWindowStart >= 500) {
        measuredFps = Math.round((fpsFrames * 1000) / (now - fpsWindowStart));
        fpsFrames = 0;
        fpsWindowStart = now;
      }

      const clock = clockRef.current!;
      const isPlaying = clock.isPlaying();
      const audioClockMs = clock.getClockMs();
      const segments = clock.getTimeline();
      const audioEnergy = isPlaying ? clock.getAudioEnergyAt(audioClockMs) : 0;
      const isAudiblySpeaking =
        isPlaying && (audioEnergy === null || audioEnergy >= 0.045);

      // 1. Evaluate tight anticipation + conversational articulation restraint + real-time silence gate
      const evalResult = evaluateCoarticulatedVisemes({
        segments,
        audioClockMs,
        isPlaying,
        prevSmoothed: smoothedWeightsRef.current,
        manualOverride: manualVisemeRef.current,
        blendMode: blendModeRef.current,
        crispness: crispnessRef.current,
        articulationIntensity: articulationIntensityRef.current,
        audioEnergy,
      });
      smoothedWeightsRef.current = evalResult.smoothed;

      // 2. Cheap liveliness: randomized blinking every 2.5-5.0s (150ms hold)
      let blinkAmount = 0;
      if (now < forceBlinkUntilRef.current) {
        blinkAmount = 1;
      } else {
        if (blinkStartAtRef.current === 0 && now >= nextBlinkAtRef.current) {
          blinkStartAtRef.current = now;
        }
        if (blinkStartAtRef.current > 0) {
          const elapsedBlink = now - blinkStartAtRef.current;
          if (elapsedBlink >= 150) {
            blinkStartAtRef.current = 0;
            nextBlinkAtRef.current = now + 2500 + Math.random() * 2500;
            blinkAmount = 0;
          } else if (elapsedBlink < 28) {
            blinkAmount = elapsedBlink / 28;
          } else if (elapsedBlink > 122) {
            blinkAmount = (150 - elapsedBlink) / 28;
          } else {
            blinkAmount = 1;
          }
        }
      }

      // 3. Smooth Pronunciation Close-Up zoom interpolation
      closeUpCurrentRef.current += (closeUpTargetRef.current - closeUpCurrentRef.current) * 0.22;
      if (Math.abs(closeUpCurrentRef.current - closeUpTargetRef.current) < 0.002) {
        closeUpCurrentRef.current = closeUpTargetRef.current;
      }

      // 4. Local 30 FPS organic breathing, gentle idle sway/micro-tilt, spring speech nods, and listening nods
      const motionPose = motionEngineRef.current!.step({
        nowMs: now,
        preset: motionPresetRef.current,
        isPlaying: isAudiblySpeaking && !manualVisemeRef.current,
        isListening: isListeningRef.current && !isPlaying && !manualVisemeRef.current,
        activeVisemes: evalResult.active,
        currentWord: evalResult.currentWord,
        closeUpProgress: closeUpCurrentRef.current,
      });

      // 5. Sample synchronized Living Video Base frame if loaded & enabled
      const livingSample =
        !useDemoModeRef.current &&
        useLivingVideoRef.current &&
        livingPlayerRef.current?.isReady()
          ? livingPlayerRef.current.sampleAt(now)
          : null;

      // 6. Composite frame locally on 1024x1024 high-DPI Canvas
      let engineMode: 'uploaded' | 'demo' | 'hybrid' = 'demo';
      if (canvasRef.current && rendererRef.current) {
        engineMode = rendererRef.current.renderFrame({
          targetCanvas: canvasRef.current,
          bundle: bundleRef.current,
          preset: presetRef.current,
          images: imageBankRef.current,
          activeVisemes: evalResult.active,
          useDemoMode: useDemoModeRef.current,
          blinkAmount,
          breathingOffsetPx: motionPose.breathLiftPx,
          motionPose,
          closeUpProgress: closeUpCurrentRef.current,
          showRoiOverlay: showRoiOverlayRef.current,
          blendMode: blendModeRef.current,
          warpStrength: warpStrengthRef.current,
          articulationIntensity: articulationIntensityRef.current,
          autoAlignFrames: autoAlignFramesRef.current,
          livingVideoFrame: livingSample
            ? {bitmap: livingSample.bitmap, track: livingSample.track}
            : null,
        });
      }

      // Publish throttled Debug HUD telemetry (~15 Hz when Debug panel is open;
      // when closed, only re-render on live caption word/phoneme/playing changes)
      const captionChanged =
        isPlaying !== lastPublishedPlaying ||
        evalResult.currentWord !== lastPublishedWord ||
        evalResult.currentPhoneme !== lastPublishedPhoneme;
      if ((debugOpenRef.current && now - lastHudPublish >= 66) || (!debugOpenRef.current && captionChanged)) {
        lastHudPublish = now;
        lastPublishedPlaying = isPlaying;
        lastPublishedWord = evalResult.currentWord;
        lastPublishedPhoneme = evalResult.currentPhoneme;
        const reportedRotationDeg = livingSample
          ? -(livingSample.track.angleRad * 180) / Math.PI
          : motionPose.rotationDeg;
        setHud({
          fps: measuredFps,
          audioClockMs: Math.round(audioClockMs),
          durationMs: Math.round(clock.getDurationMs()),
          isPlaying,
          engineMode,
          audioSource: clock.getSource(),
          isBlinking: livingSample ? false : blinkAmount > 0.2,
          breathingOffsetPx: motionPose.breathLiftPx,
          rotationDeg: reportedRotationDeg,
          activeVisemes: evalResult.active,
          currentWord: evalResult.currentWord,
          currentPhoneme: evalResult.currentPhoneme,
        });
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      clockRef.current?.dispose();
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    speakRequestSeqRef.current += 1;
    setIsFetchingTts(false);
    clockRef.current?.stop();
    setIsSpeaking(false);
  }, []);

  const handleSelectVoiceMode = useCallback((nextMode: TtsVoiceMode) => {
    ttsVoiceModeRef.current = nextMode;
    setTtsVoiceMode(nextMode);
    speakRequestSeqRef.current += 1;
    setIsFetchingTts(false);
    setTtsFallbackNotice(null);
    clockRef.current?.stop();
    setIsSpeaking(false);
    clockRef.current?.unlockAudio();
  }, []);

  const handleOpenModelConfig = useCallback((section?: ModelDrawerSection) => {
    setModelDrawerFocus(section ?? null);
    setModelDrawerOpen(true);
  }, []);

  const updateLlmConfig = useCallback((patch: Partial<LlmModelConfig>) => {
    setLlmConfig((prev) => {
      const next = {...prev, ...patch};
      llmConfigRef.current = next;
      return next;
    });
  }, []);

  const updateBrowserTtsConfig = useCallback((patch: Partial<BrowserTtsConfig>) => {
    setBrowserTtsConfig((prev) => {
      const next = {...prev, ...patch};
      browserTtsConfigRef.current = next;
      return next;
    });
  }, []);

  const updateLocalTtsConfig = useCallback(
    (patch: Partial<LocalTtsConfig>) => {
      setLocalTtsConfig((prev) => {
        const next = {...prev, ...patch};
        localTtsConfigRef.current = next;
        return next;
      });
    },
    []
  );

  // Synthesize speech via user's local Kokoro-FastAPI / OpenAI-compatible TTS engine
  const synthesizeLocalTts = useCallback(
    async (
      text: string,
      tutorId: TutorId,
      activeRate: number,
      config: LocalTtsConfig
    ): Promise<{
      audioBase64: string;
      mimeType: string;
      latencyMs: number;
      via: 'direct' | 'proxy';
    }> => {
      const tutorGender = getTutorDisplayMeta(tutorId, bundlesRef.current?.[tutorId]).gender;
      const voice =
        tutorGender === 'male'
          ? config.voiceTutorB.trim() || 'am_michael'
          : config.voiceTutorA.trim() || 'af_heart';
      const speedVal = config.sendSpeedParam ? activeRate : 1.0;
      const targetUrl = joinApiEndpointUrl(config.baseUrl, config.speechPath);
      const startedAt = performance.now();

      const attemptDirect = async () => {
        const chunks = splitTextForLocalTts(text, 280);
        const audioParts: Uint8Array[] = [];
        let resolvedMimeType = config.responseFormat === 'mp3' ? 'audio/mpeg' : 'audio/wav';

        for (const chunkText of chunks) {
          const controller = new AbortController();
          const timeout = window.setTimeout(() => controller.abort(), 45000);
          try {
            const directRes = await fetch(targetUrl, {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({
                model: config.model.trim() || 'kokoro',
                input: chunkText,
                voice,
                response_format: config.responseFormat,
                speed: speedVal,
              }),
              signal: controller.signal,
            });
            if (!directRes.ok) {
              const errTxt = await directRes.text().catch(() => '');
              throw new Error(
                `HTTP ${directRes.status}${errTxt ? `: ${errTxt.slice(0, 120)}` : ''}`
              );
            }
            const ctype = (directRes.headers.get('content-type') || '').toLowerCase();
            if (ctype.includes('application/json')) {
              const json = (await directRes.json()) as {
                audioBase64?: string;
                audio?: string;
                mimeType?: string;
                error?: string;
              };
              const b64 = json.audioBase64 || json.audio;
              if (!b64) {
                throw new Error(json.error || 'Local TTS JSON response missing audioBase64.');
              }
              if (json.mimeType) resolvedMimeType = json.mimeType;
              const bin = atob(b64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              audioParts.push(bytes);
            } else {
              const buf = await directRes.arrayBuffer();
              if (!buf || buf.byteLength < 64) {
                throw new Error('Local TTS returned empty audio.');
              }
              resolvedMimeType =
                config.responseFormat === 'mp3' || ctype.includes('mpeg')
                  ? 'audio/mpeg'
                  : 'audio/wav';
              audioParts.push(new Uint8Array(buf));
            }
          } finally {
            window.clearTimeout(timeout);
          }
        }

        const combined = concatLocalTtsAudioChunks(audioParts, resolvedMimeType);
        const exactBuf = combined.buffer.slice(
          combined.byteOffset,
          combined.byteOffset + combined.byteLength
        ) as ArrayBuffer;
        return {
          audioBase64: arrayBufferToBase64(exactBuf),
          mimeType: resolvedMimeType,
          latencyMs: Math.round(performance.now() - startedAt),
          via: 'direct' as const,
        };
      };

      const attemptProxy = async () => {
        const proxyRes = await fetch('/api/tutor/local-tts', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            baseUrl: config.baseUrl,
            speechPath: config.speechPath,
            model: config.model,
            voice,
            text,
            responseFormat: config.responseFormat,
            speed: speedVal,
          }),
        });
        const data = (await proxyRes.json()) as {
          audioBase64?: string;
          mimeType?: string;
          latencyMs?: number;
          error?: string;
        };
        if (!proxyRes.ok || !data.audioBase64) {
          throw new Error(data.error || `Proxy HTTP ${proxyRes.status}`);
        }
        return {
          audioBase64: data.audioBase64,
          mimeType: data.mimeType || 'audio/wav',
          latencyMs: data.latencyMs ?? Math.round(performance.now() - startedAt),
          via: 'proxy' as const,
        };
      };

      if (config.routingMode === 'direct') {
        return attemptDirect();
      }
      if (config.routingMode === 'proxy') {
        return attemptProxy();
      }

      // Auto routing: if running on remote HTTPS/cloud preview and targeting user's localhost/127.0.0.1,
      // try direct browser fetch first so the browser reaches the user's machine; otherwise proxy first.
      const pageHost =
        typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : 'localhost';
      const pageIsLocal =
        pageHost === 'localhost' || pageHost === '127.0.0.1' || pageHost === '::1';
      const targetIsLoopback = isLoopbackHostUrl(config.baseUrl);

      if (!pageIsLocal && targetIsLoopback) {
        try {
          return await attemptDirect();
        } catch (directErr) {
          try {
            return await attemptProxy();
          } catch {
            throw directErr;
          }
        }
      }

      try {
        return await attemptProxy();
      } catch (proxyErr) {
        try {
          return await attemptDirect();
        } catch {
          throw proxyErr;
        }
      }
    },
    []
  );

  const registerPracticeMicSubmit = useCallback(
    (handler: ((spokenText: string) => void) | null) => {
      practiceMicSubmitRef.current = handler;
    },
    []
  );

  // Synthesize & speak a tutor line via Browser Built-in TTS (Web Speech API) or Local TTS
  const speakLine = useCallback(
    async (text: string, opts?: PracticeSpeakOptions) => {
      const clock = clockRef.current;
      if (!clock) return;

      const reqId = ++speakRequestSeqRef.current;
      const voiceMode = ttsVoiceModeRef.current;
      const tutorId = activeTutorIdRef.current;
      const activeRate = opts?.rateOverride ?? speechRateRef.current;

      // Unlock Web Audio synchronously within user gesture before any async fetch
      clock.unlockAudio();
      clock.stop();
      setIsSpeaking(false);
      setIsFetchingTts(false);
      setTtsFallbackNotice(null);
      setManualViseme(null);
      setChatError(null);

      if (opts?.forceCloseUp !== undefined) {
        setCloseUpMode(opts.forceCloseUp);
      }

      if (voiceMode === 'browser') {
        if (!isBrowserTtsSupported()) {
          setTtsFallbackNotice(
            bi(
              'Built-in Browser TTS (Web Speech API) is not supported in this browser. Please switch to Local TTS.',
              '当前浏览器不支持自带 TTS（Web Speech API），请切换至本地 TTS 或更换现代浏览器（Chrome / Edge / Safari）。'
            )
          );
          opts?.onError?.();
          return;
        }

        const browserCfg = browserTtsConfigRef.current;
        const tutorGender = getTutorDisplayMeta(tutorId, bundlesRef.current?.[tutorId]).gender;
        const preferredVoiceUri =
          tutorGender === 'male' ? browserCfg.voiceUriTutorB : browserCfg.voiceUriTutorA;

        let playbackErrorMsg = '';
        const playedSource = await clock.play({
          text,
          tutorId,
          playbackRate: activeRate,
          sourceKind: 'browser-tts',
          browserVoiceUri: preferredVoiceUri,
          browserPitch: browserCfg.pitch,
          browserVolume: browserCfg.volume,
          browserStartDelayMs: browserCfg.syncCalibration?.startDelayMs ?? 0,
          browserTempoScale: browserCfg.syncCalibration?.tempoScale ?? 1.0,
          onStart: () => {
            if (reqId === speakRequestSeqRef.current) {
              setIsSpeaking(true);
            }
          },
          onEnd: () => {
            if (reqId === speakRequestSeqRef.current) {
              setIsSpeaking(false);
              opts?.onComplete?.();
            }
          },
          onError: (msg) => {
            playbackErrorMsg = msg;
          },
        });

        if (reqId !== speakRequestSeqRef.current) {
          clock.stop();
          return;
        }

        if (playedSource === 'browser-tts') {
          setTtsFallbackNotice(null);
        } else {
          setIsSpeaking(false);
          setTtsFallbackNotice(
            bi(
              `Browser TTS playback failed (${playbackErrorMsg || 'speech synthesis unavailable'}). Click Replay to try again.`,
              `浏览器自带 TTS 朗读失败（${playbackErrorMsg || '语音引擎不可用'}），请重试或检查系统语音设置。`
            )
          );
          opts?.onError?.();
        }
        return;
      }

      const cacheMatchesMode =
        Boolean(opts?.cachedBase64) &&
        opts?.cachedSourceMode === 'local';

      let audioBase64 = cacheMatchesMode ? opts?.cachedBase64 : undefined;
      let audioMimeType = opts?.cachedMimeType || 'audio/wav';

      if (voiceMode === 'local' && !audioBase64) {
        const localCfg = localTtsConfigRef.current;
        if (!localCfg.baseUrl.trim() || !localCfg.model.trim()) {
          setTtsFallbackNotice(
            bi(
              'Local TTS is not configured yet (Service Base URL / Model Name empty). Configure it in Models & Voice Config first.',
              '本地 TTS 尚未配置（服务 URL 或模型名称为空），请先点击「检查配置」填写后再试。'
            )
          );
          opts?.onError?.();
          return;
        }

        // Progressive first-chunk playback: use smaller sentence-sized chunks so CPU TTS can start
        // speaking after the first chunk, while remaining chunks are sequentially pre-fetched in
        // the background. The lower threshold also helps normal conversational replies, not only
        // long passages such as Stage 1 Blind Listening.
        const chunks = splitTextForLocalTts(text, LOCAL_TTS_PLAYBACK_CHUNK_CHARS);
        if (chunks.length > 1) {
          type ChunkResult = {audioBase64: string; mimeType: string};
          const chunkResults: Array<ChunkResult | null> = new Array(chunks.length).fill(null);
          let prefetchError: string | null = null;
          const waiter: {idx: number | null; fn: (() => void) | null} = {
            idx: null,
            fn: null,
          };

          const base64ToBytesLocal = (b64: string): Uint8Array => {
            const bin = atob(b64);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
          };

          const playChunk = async (idx: number): Promise<void> => {
            if (reqId !== speakRequestSeqRef.current) {
              clock.stop();
              return;
            }
            const chunk = chunkResults[idx];
            if (!chunk) {
              setIsSpeaking(false);
              setIsFetchingTts(false);
              const detail = prefetchError || 'Local TTS failed';
              setTtsFallbackNotice(
                bi(
                  `Local TTS (${localCfg.baseUrl}) failed (${detail}). Verify your local TTS service is running and configured properly.`,
                  `本地 TTS 服务（${localCfg.baseUrl}）连接失败（${detail}），请确认本地服务已启动并配置正确。`
                )
              );
              opts?.onError?.();
              return;
            }

            let chunkErr = '';
            const src = await clock.play({
              text: chunks[idx],
              tutorId,
              playbackRate: activeRate,
              audioBase64: chunk.audioBase64,
              audioMimeType: chunk.mimeType,
              sourceKind: 'local-tts',
              onStart: () => {
                if (reqId === speakRequestSeqRef.current) {
                  setIsFetchingTts(false);
                  setIsSpeaking(true);
                  setTtsFallbackNotice(null);
                }
              },
              onEnd: () => {
                if (reqId !== speakRequestSeqRef.current) return;
                const nextIdx = idx + 1;
                if (nextIdx >= chunks.length) {
                  setIsSpeaking(false);
                  setIsFetchingTts(false);
                  opts?.onComplete?.();
                  return;
                }
                if (chunkResults[nextIdx]) {
                  void playChunk(nextIdx);
                  return;
                }
                if (prefetchError) {
                  setIsSpeaking(false);
                  setIsFetchingTts(false);
                  setTtsFallbackNotice(
                    bi(
                      `Local TTS (${localCfg.baseUrl}) failed (${prefetchError}).`,
                      `本地 TTS 服务（${localCfg.baseUrl}）分段合成失败（${prefetchError}）。`
                    )
                  );
                  opts?.onError?.();
                  return;
                }
                // Still synthesizing next chunk in background; briefly show fetching state
                setIsSpeaking(false);
                setIsFetchingTts(true);
                waiter.idx = nextIdx;
                waiter.fn = () => {
                  waiter.idx = null;
                  waiter.fn = null;
                  if (reqId !== speakRequestSeqRef.current) return;
                  void playChunk(nextIdx);
                };
              },
              onError: (msg) => {
                chunkErr = msg;
              },
            });

            if (reqId !== speakRequestSeqRef.current) {
              clock.stop();
              return;
            }
            if (src !== 'local-tts') {
              setIsSpeaking(false);
              setIsFetchingTts(false);
              setTtsFallbackNotice(
                bi(
                  `Audio playback could not start (${chunkErr || 'autoplay blocked or invalid audio'}). Click Replay to try again.`,
                  `音频播放失败（${chunkErr || '浏览器拦截了自动播放或音频格式异常'}），请再次点击“重播”或检查 TTS 输出格式。`
                )
              );
              opts?.onError?.();
            }
          };

          // 1) Synthesize chunk 0 immediately and start playback right away
          setIsFetchingTts(true);
          try {
            const firstRes = await synthesizeLocalTts(chunks[0], tutorId, activeRate, localCfg);
            if (reqId !== speakRequestSeqRef.current) return;
            chunkResults[0] = {
              audioBase64: firstRes.audioBase64,
              mimeType: firstRes.mimeType,
            };
          } catch (err) {
            if (reqId !== speakRequestSeqRef.current) return;
            const detail = err instanceof Error ? err.message : 'Local TTS unreachable';
            setIsFetchingTts(false);
            setTtsFallbackNotice(
              bi(
                `Local TTS (${localCfg.baseUrl}) failed (${detail}). Verify your local TTS service is running and configured properly.`,
                `本地 TTS 服务（${localCfg.baseUrl}）连接失败（${detail}），请确认本地服务已启动并配置正确。`
              )
            );
            opts?.onError?.();
            return;
          }

          // 2) Start playing chunk 0 immediately with exact WAV lip-sync
          void playChunk(0);

          // 3) Sequentially pre-fetch chunks 1..N in the background while earlier chunks play
          void (async () => {
            for (let i = 1; i < chunks.length; i++) {
              if (reqId !== speakRequestSeqRef.current) return;
              try {
                const res = await synthesizeLocalTts(chunks[i], tutorId, activeRate, localCfg);
                if (reqId !== speakRequestSeqRef.current) return;
                chunkResults[i] = {
                  audioBase64: res.audioBase64,
                  mimeType: res.mimeType,
                };
                if (waiter.idx === i && waiter.fn) {
                  waiter.fn();
                }
              } catch (err) {
                if (reqId !== speakRequestSeqRef.current) return;
                prefetchError = err instanceof Error ? err.message : 'Local TTS unreachable';
                if (waiter.idx !== null && waiter.fn) {
                  waiter.fn();
                }
                return;
              }
            }

            // All chunks synthesized cleanly: stitch once and cache for instant replays
            if (reqId === speakRequestSeqRef.current && chunkResults.every((c) => c !== null)) {
              try {
                const finalMime = chunkResults[0]!.mimeType || 'audio/wav';
                const parts = chunkResults.map((c) => base64ToBytesLocal(c!.audioBase64));
                const combined = concatLocalTtsAudioChunks(parts, finalMime);
                const exactBuf = combined.buffer.slice(
                  combined.byteOffset,
                  combined.byteOffset + combined.byteLength
                ) as ArrayBuffer;
                opts?.onAudioFetched?.(arrayBufferToBase64(exactBuf), finalMime, 'local');
              } catch {
                // Non-fatal: playback already works per chunk
              }
            }
          })();

          return;
        }

        setIsFetchingTts(true);
        try {
          const localRes = await synthesizeLocalTts(
            text,
            tutorId,
            activeRate,
            localCfg
          );
          if (reqId !== speakRequestSeqRef.current) return;
          audioBase64 = localRes.audioBase64;
          audioMimeType = localRes.mimeType;
          opts?.onAudioFetched?.(audioBase64, audioMimeType, 'local');
        } catch (err) {
          if (reqId !== speakRequestSeqRef.current) return;
          const detail = err instanceof Error ? err.message : 'Local TTS unreachable';
          setTtsFallbackNotice(
            bi(
              `Local TTS (${localCfg.baseUrl}) failed (${detail}). Verify your local TTS service is running and configured properly.`,
              `本地 TTS 服务（${localCfg.baseUrl}）连接失败（${detail}），请确认本地服务已启动并配置正确。`
            )
          );
          opts?.onError?.();
          return;
        } finally {
          if (reqId === speakRequestSeqRef.current) {
            setIsFetchingTts(false);
          }
        }
      }

      if (reqId !== speakRequestSeqRef.current) return;
      if (!audioBase64) {
        opts?.onError?.();
        return;
      }

      let playbackErrorMsg = '';
      const playedSource = await clock.play({
        text,
        tutorId,
        playbackRate: activeRate,
        audioBase64,
        audioMimeType,
        sourceKind: 'local-tts',
        onStart: () => {
          if (reqId === speakRequestSeqRef.current) {
            setIsSpeaking(true);
          }
        },
        onEnd: () => {
          if (reqId === speakRequestSeqRef.current) {
            setIsSpeaking(false);
            opts?.onComplete?.();
          }
        },
        onError: (msg) => {
          playbackErrorMsg = msg;
        },
      });

      if (reqId !== speakRequestSeqRef.current) {
        clock.stop();
        return;
      }

      if (playedSource === 'local-tts') {
        setTtsFallbackNotice(null);
      } else {
        setIsSpeaking(false);
        setTtsFallbackNotice(
          bi(
            `Audio playback could not start (${playbackErrorMsg || 'autoplay blocked or invalid audio'}). Click Replay to try again.`,
            `音频播放失败（${playbackErrorMsg || '浏览器拦截了自动播放或音频格式异常'}），请再次点击“重播”或检查 TTS 输出格式。`
          )
        );
        opts?.onError?.();
      }
    },
    [bi, synthesizeLocalTts]
  );

  const handleTestLlm = useCallback(async () => {
    const cfg = llmConfigRef.current;
    setLlmTestStatus({
      state: 'testing',
      message: bi('Testing backend LLM endpoint...', '正在测试后台 LLM 大模型接口...'),
    });
    const startedAt = performance.now();
    try {
      const res = await fetch('/api/tutor/llm-test', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({llmConfig: cfg}),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        latencyMs?: number;
        reply?: string;
        modelName?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const ms = data.latencyMs ?? Math.round(performance.now() - startedAt);
      setLlmTestStatus({
        state: 'ok',
        latencyMs: ms,
        message: bi(
          `Connected (${data.modelName}) · ${ms} ms · “${data.reply || 'OK'}”`,
          `连接成功（${data.modelName}）· 耗时 ${ms} ms · 返回：“${data.reply || 'OK'}”`
        ),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reach LLM';
      setLlmTestStatus({
        state: 'error',
        message: bi(`LLM test failed: ${msg}`, `LLM 连接失败：${msg}`),
      });
    }
  }, [bi]);

  const handleTestBrowserTts = useCallback(async () => {
    if (!isBrowserTtsSupported()) {
      setBrowserTtsTestStatus({
        state: 'error',
        message: bi(
          'Browser SpeechSynthesis API is not supported in this browser.',
          '当前浏览器不支持内置 SpeechSynthesis 语音合成。'
        ),
      });
      return;
    }
    const cfg = browserTtsConfigRef.current;
    const tutorId = activeTutorIdRef.current;
    const tutorMeta = getTutorDisplayMeta(tutorId, bundlesRef.current?.[tutorId]);
    const preferredVoiceUri =
      tutorMeta.gender === 'male' ? cfg.voiceUriTutorB : cfg.voiceUriTutorA;
    const voices = window.speechSynthesis.getVoices();
    const chosenVoice = pickBrowserVoiceForTutor(voices, tutorId, preferredVoiceUri, tutorMeta.gender);
    const voiceLabel = chosenVoice
      ? `${chosenVoice.name} (${chosenVoice.lang})`
      : bi('System default voice', '系统默认音色');

    setBrowserTtsTestStatus({
      state: 'testing',
      message: bi(`Speaking sample via ${voiceLabel}...`, `正在使用 ${voiceLabel} 试听朗读...`),
    });

    const clock = clockRef.current;
    try {
      const sampleText = `Hello! Browser built-in voice for ${tutorMeta.displayName} is ready for our English practice.`;
      if (!clock) {
        throw new Error('Audio clock not initialized');
      }
      const reqId = ++speakRequestSeqRef.current;
      let errMsg = '';
      const played = await clock.play({
        text: sampleText,
        tutorId,
        playbackRate: speechRateRef.current,
        sourceKind: 'browser-tts',
        browserVoiceUri: preferredVoiceUri,
        browserPitch: cfg.pitch,
        browserVolume: cfg.volume,
        browserStartDelayMs: cfg.syncCalibration?.startDelayMs ?? 0,
        browserTempoScale: cfg.syncCalibration?.tempoScale ?? 1.0,
        onStart: () => {
          if (reqId === speakRequestSeqRef.current) setIsSpeaking(true);
        },
        onEnd: () => {
          if (reqId === speakRequestSeqRef.current) setIsSpeaking(false);
        },
        onError: (msg) => {
          errMsg = msg;
        },
      });
      if (played !== 'browser-tts') {
        throw new Error(errMsg || 'Browser TTS could not start');
      }
      setBrowserTtsTestStatus({
        state: 'ok',
        message: bi(
          `Ready · Using ${voiceLabel}`,
          `试听正常 · 当前音色：${voiceLabel}`
        ),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Browser TTS failed';
      setBrowserTtsTestStatus({
        state: 'error',
        message: bi(`Browser TTS test failed: ${msg}`, `浏览器 TTS 测试失败：${msg}`),
      });
    }
  }, [bi]);

  const handleTestLocalTts = useCallback(async () => {
    const cfg = localTtsConfigRef.current;
    setLocalTtsTestStatus({
      state: 'testing',
      message: bi('Checking voices & synthesizing test sample...', '正在探测音色接口并试听合成...'),
    });

    // Best-effort voices list inspection (direct or via proxy)
    const voicesUrl = joinApiEndpointUrl(cfg.baseUrl, cfg.voicesPath);
    try {
      let foundVoices: string[] = [];
      if (cfg.routingMode === 'direct') {
        const vRes = await fetch(voicesUrl);
        if (vRes.ok) {
          const vData = (await vRes.json()) as {voices?: string[]} | string[];
          foundVoices = Array.isArray(vData)
            ? vData.map(String)
            : Array.isArray(vData?.voices)
              ? vData.voices.map(String)
              : [];
        }
      } else {
        const vpRes = await fetch('/api/tutor/local-tts/voices', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({baseUrl: cfg.baseUrl, voicesPath: cfg.voicesPath}),
        });
        if (vpRes.ok) {
          const vpData = (await vpRes.json()) as {voices?: string[]};
          if (Array.isArray(vpData.voices)) foundVoices = vpData.voices;
        } else if (cfg.routingMode === 'auto') {
          const vRes = await fetch(voicesUrl);
          if (vRes.ok) {
            const vData = (await vRes.json()) as {voices?: string[]} | string[];
            foundVoices = Array.isArray(vData)
              ? vData.map(String)
              : Array.isArray(vData?.voices)
                ? vData.voices.map(String)
                : [];
          }
        }
      }
      if (foundVoices.length > 0) {
        setDiscoveredLocalVoices(foundVoices);
      }
    } catch {
      // Voices listing is optional; /v1/audio/speech still works on minimal OpenAI TTS servers
    }

    const clock = clockRef.current;
    clock?.unlockAudio();
    try {
      const activeMeta = getTutorDisplayMeta(
        activeTutorIdRef.current,
        bundlesRef.current?.[activeTutorIdRef.current]
      );
      const sampleText = `Hello! Local Kokoro voice for ${activeMeta.displayName} is connected and ready.`;
      const res = await synthesizeLocalTts(sampleText, activeTutorIdRef.current, 1.0, cfg);
      setLocalTtsTestStatus({
        state: 'ok',
        latencyMs: res.latencyMs,
        message: bi(
          `Connected (${res.via}) · ${res.latencyMs} ms`,
          `连接成功（${res.via === 'direct' ? '浏览器直连' : '后端代理'}）· 耗时 ${res.latencyMs} ms`
        ),
      });
      if (clock) {
        const reqId = ++speakRequestSeqRef.current;
        await clock.play({
          text: sampleText,
          tutorId: activeTutorIdRef.current,
          playbackRate: speechRateRef.current,
          audioBase64: res.audioBase64,
          audioMimeType: res.mimeType,
          sourceKind: 'local-tts',
          onStart: () => {
            if (reqId === speakRequestSeqRef.current) setIsSpeaking(true);
          },
          onEnd: () => {
            if (reqId === speakRequestSeqRef.current) setIsSpeaking(false);
          },
        });
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Failed to connect';
      setLocalTtsTestStatus({
        state: 'error',
        message: bi(
          `Connection failed: ${rawMsg}. Verify Kokoro-FastAPI is running on ${cfg.baseUrl}.`,
          `连接失败：${rawMsg}。请确认本地 Kokoro-FastAPI 已在 ${cfg.baseUrl} 启动并允许访问。`
        ),
      });
    }
  }, [bi, synthesizeLocalTts]);

  // Trigger instant demo showcase whenever header "Demo Speak" button is clicked
  const lastDemoTriggerRef = useRef(demoTriggerCount);
  useEffect(() => {
    if (demoTriggerCount > lastDemoTriggerRef.current) {
      lastDemoTriggerRef.current = demoTriggerCount;
      const demoLine =
        'Think thoroughly about five very fine violins playing smooth melodies together.';
      const demoMsg: ChatMessage = {
        id: `demo-${Date.now()}`,
        role: 'tutor',
        text: demoLine,
        timestamp: Date.now(),
        tutorId: activeTutorId,
        focusTag: 'Demo Lip-Sync Showcase · /θ/ /f/ /v/ /aɪ/',
      };
      lastTutorMessageRef.current = demoMsg;
      setMessages((prev) => [...prev, demoMsg]);
      void speakLine(demoLine, {
        onAudioFetched: (audioBase64, audioMimeType, audioSourceMode) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === demoMsg.id
                ? {...m, audioBase64, audioMimeType, audioSourceMode}
                : m
            )
          );
          lastTutorMessageRef.current = {
            ...demoMsg,
            audioBase64,
            audioMimeType,
            audioSourceMode,
          };
        },
      });
    }
  }, [demoTriggerCount, activeTutorId, speakLine]);

  async function handleSendMessage(rawText?: string, focusNote?: string) {
    const trimmed = (rawText ?? inputText).trim();
    if (!trimmed || isThinking) return;

    setInputText('');
    setChatError(null);
    clockRef.current?.stop();
    setIsSpeaking(false);

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: Date.now(),
    };

    const priorHistory = messagesRef.current.slice(-8).map((m) => ({role: m.role, text: m.text}));
    const nextHistory = [...messagesRef.current, userMsg];
    messagesRef.current = nextHistory;
    setMessages(nextHistory);
    setIsThinking(true);

    try {
      const res = await fetch('/api/tutor/chat', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          tutorName: preset.displayName,
          tutorPersona: preset.roleTitle,
          message: trimmed,
          history: priorHistory,
          focusNote,
          llmConfig: llmConfigRef.current,
        }),
      });

      const data = (await res.json()) as {reply?: string; error?: string};
      if (!res.ok || !data.reply) {
        throw new Error(data.error || 'Could not reach the English tutor right now.');
      }

      const tutorMsg: ChatMessage = {
        id: `tutor-${Date.now()}`,
        role: 'tutor',
        text: data.reply,
        timestamp: Date.now(),
        tutorId: activeTutorId,
      };
      lastTutorMessageRef.current = tutorMsg;
      setMessages((prev) => [...prev, tutorMsg]);
      setIsThinking(false);

      await speakLine(tutorMsg.text, {
        onAudioFetched: (audioBase64, audioMimeType, audioSourceMode) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tutorMsg.id
                ? {...m, audioBase64, audioMimeType, audioSourceMode}
                : m
            )
          );
          lastTutorMessageRef.current = {
            ...tutorMsg,
            audioBase64,
            audioMimeType,
            audioSourceMode,
          };
        },
      });
    } catch (err) {
      setIsThinking(false);
      setChatError(err instanceof Error ? err.message : 'Failed to get tutor reply.');
    }
  }

  async function handleRunDrill(drill: PronunciationDrill) {
    setChatError(null);
    const tutorMsg: ChatMessage = {
      id: `drill-${Date.now()}`,
      role: 'tutor',
      text: drill.phrase,
      timestamp: Date.now(),
      tutorId: activeTutorId,
      focusTag: `${drill.title} · ${drill.targetIpa}`,
    };
    lastTutorMessageRef.current = tutorMsg;
    setMessages((prev) => [...prev, tutorMsg]);

    await speakLine(drill.phrase, {
      onAudioFetched: (audioBase64, audioMimeType, audioSourceMode) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tutorMsg.id
              ? {...m, audioBase64, audioMimeType, audioSourceMode}
              : m
          )
        );
        lastTutorMessageRef.current = {
          ...tutorMsg,
          audioBase64,
          audioMimeType,
          audioSourceMode,
        };
      },
    });
  }

  // Local STT MediaRecorder + VAD refs & Hands-Free silence countdown refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const vadAudioCtxRef = useRef<AudioContext | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const handsFreeMicRef = useRef<boolean>(false);
  const silenceTimeoutMsRef = useRef<number>(2000);
  const silenceDeadlineRef = useRef<number | null>(null);
  const silenceCheckTimerRef = useRef<number | null>(null);
  const browserReconnectTimerRef = useRef<number | null>(null);
  const localSpeechDetectedRef = useRef<boolean>(false);
  const localSpeechFramesRef = useRef<number>(0);

  const handleSelectSttMode = useCallback((mode: SttMode) => {
    sttModeRef.current = mode;
    setSttMode(mode);
  }, []);

  const updateLocalSttConfig = useCallback((patch: Partial<LocalSttConfig>) => {
    setLocalSttConfig((prev) => {
      const next = {...prev, ...patch};
      localSttConfigRef.current = next;
      return next;
    });
  }, []);

  const transcribeAudioWithLocalStt = useCallback(
    async (
      audioBlob: Blob,
      cfg: LocalSttConfig,
      fileName = 'speech.webm'
    ): Promise<{text: string; latencyMs: number; targetUrl: string}> => {
      const startedAt = Date.now();
      const targetUrl = joinApiEndpointUrl(
        cfg.baseUrl || DEFAULT_LOCAL_STT_CONFIG.baseUrl,
        cfg.transcriptionPath || DEFAULT_LOCAL_STT_CONFIG.transcriptionPath
      );
      const isLocalOrigin =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' ||
          window.location.hostname === '127.0.0.1');
      const preferDirect =
        cfg.routingMode === 'direct' ||
        (cfg.routingMode === 'auto' && isLoopbackUrl(targetUrl) && !isLocalOrigin);

      const callDirect = async () => {
        const formData = new FormData();
        formData.append('file', audioBlob, fileName);
        formData.append('model', cfg.model.trim() || 'SenseVoiceSmall');
        formData.append('response_format', 'json');
        if (cfg.language && cfg.language !== 'auto') {
          formData.append('language', cfg.language);
        }
        const headers: Record<string, string> = {};
        if (cfg.apiKey.trim()) {
          headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
        }
        const res = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: formData,
        });
        const rawText = await res.text();
        if (!res.ok) {
          throw new Error(
            `Local STT HTTP ${res.status}${rawText ? `: ${rawText.slice(0, 180)}` : ''}`
          );
        }
        let parsedText = '';
        try {
          const json = JSON.parse(rawText) as {text?: string; transcript?: string};
          parsedText = String(json.text ?? json.transcript ?? '');
        } catch {
          parsedText = rawText;
        }
        return {
          text: cleanSttTranscript(parsedText),
          latencyMs: Date.now() - startedAt,
          targetUrl,
        };
      };

      const callProxy = async () => {
        const audioBase64 = await blobToBase64(audioBlob);
        const res = await fetch('/api/local-stt/transcribe', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            baseUrl: cfg.baseUrl,
            transcriptionPath: cfg.transcriptionPath,
            model: cfg.model,
            language: cfg.language,
            apiKey: cfg.apiKey,
            audioBase64,
            mimeType: audioBlob.type || 'audio/webm',
            fileName,
          }),
        });
        const data = (await res.json()) as {
          text?: string;
          latencyMs?: number;
          targetUrl?: string;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || `Local STT proxy HTTP ${res.status}`);
        }
        return {
          text: cleanSttTranscript(data.text || ''),
          latencyMs: data.latencyMs ?? Date.now() - startedAt,
          targetUrl: data.targetUrl || targetUrl,
        };
      };

      if (preferDirect) {
        return callDirect();
      }
      try {
        return await callProxy();
      } catch (proxyErr) {
        if (cfg.routingMode === 'auto' && isLoopbackUrl(targetUrl)) {
          return callDirect();
        }
        throw proxyErr;
      }
    },
    []
  );

  const handleTestLocalStt = useCallback(async () => {
    const cfg = localSttConfigRef.current;
    setLocalSttTestStatus({
      state: 'testing',
      message: bi(
        `Testing ${cfg.model || 'SenseVoiceSmall'} at ${joinApiEndpointUrl(cfg.baseUrl, cfg.transcriptionPath)}...`,
        `正在测试 ${cfg.model || 'SenseVoiceSmall'} (${joinApiEndpointUrl(cfg.baseUrl, cfg.transcriptionPath)})...`
      ),
    });
    try {
      const testWav = createSilentWavBlob(0.4, 16000);
      const res = await transcribeAudioWithLocalStt(testWav, cfg, 'ping.wav');
      setLocalSttTestStatus({
        state: 'ok',
        latencyMs: res.latencyMs,
        message: bi(
          `Connected to ${cfg.model || 'SenseVoiceSmall'} in ${res.latencyMs}ms via OpenAI /v1/audio/transcriptions.`,
          `本地 STT 连通成功（模型：${cfg.model || 'SenseVoiceSmall'}，耗时 ${res.latencyMs}ms，标准 OpenAI 接口）。`
        ),
      });
    } catch (err) {
      setLocalSttTestStatus({
        state: 'error',
        message:
          err instanceof Error
            ? err.message
            : bi(
                'Could not reach Local STT service. Check URL, port, and CORS settings.',
                '无法连接本地 STT 服务，请检查服务是否启动、端口地址及 CORS 设置。'
              ),
      });
    }
  }, [bi, transcribeAudioWithLocalStt]);

  const cleanupMicResources = useCallback(() => {
    if (micMeterRafRef.current !== null) {
      cancelAnimationFrame(micMeterRafRef.current);
      micMeterRafRef.current = null;
    }
    if (micTimerRef.current !== null) {
      window.clearInterval(micTimerRef.current);
      micTimerRef.current = null;
    }
    if (silenceCheckTimerRef.current !== null) {
      window.clearInterval(silenceCheckTimerRef.current);
      silenceCheckTimerRef.current = null;
    }
    if (browserReconnectTimerRef.current !== null) {
      window.clearTimeout(browserReconnectTimerRef.current);
      browserReconnectTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      });
      mediaStreamRef.current = null;
    }
    if (vadAudioCtxRef.current) {
      try {
        void vadAudioCtxRef.current.close();
      } catch {
        // Ignore
      }
      vadAudioCtxRef.current = null;
    }
    silenceDeadlineRef.current = null;
    localSpeechDetectedRef.current = false;
    localSpeechFramesRef.current = 0;
    micSpeechPulseRef.current = 0;
    setMicLevel(0);
    setMicDurationSec(0);
    setSilenceCountdownMs(null);
  }, []);

  useEffect(() => {
    return () => {
      micCancelRef.current = true;
      handsFreeMicRef.current = false;
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.abort();
        } catch {
          try {
            speechRecognitionRef.current.stop();
          } catch {
            // Ignore
          }
        }
        speechRecognitionRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      mediaRecorderRef.current = null;
      cleanupMicResources();
    };
  }, [cleanupMicResources]);

  const handleCancelMicrophone = useCallback(() => {
    micCancelRef.current = true;
    handsFreeMicRef.current = false;
    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.abort();
      } catch {
        try {
          speechRecognitionRef.current.stop();
        } catch {
          // Ignore
        }
      }
      speechRecognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    mediaRecorderRef.current = null;
    recordedChunksRef.current = [];
    finalTranscriptRef.current = '';
    latestTranscriptRef.current = '';
    cleanupMicResources();
    setIsRecording(false);
    setIsTranscribing(false);
    setInterimTranscript('');
    setMicError(null);
  }, [cleanupMicResources]);

  const stopAndSubmitMicrophone = useCallback(() => {
    micCancelRef.current = false;
    handsFreeMicRef.current = false;
    silenceDeadlineRef.current = null;
    setSilenceCountdownMs(null);
    if (silenceCheckTimerRef.current !== null) {
      window.clearInterval(silenceCheckTimerRef.current);
      silenceCheckTimerRef.current = null;
    }
    if (browserReconnectTimerRef.current !== null) {
      window.clearTimeout(browserReconnectTimerRef.current);
      browserReconnectTimerRef.current = null;
    }

    const activeRecognition = speechRecognitionRef.current;
    if (activeRecognition) {
      setIsTranscribing(true);
      try {
        activeRecognition.stop();
      } catch {
        cleanupMicResources();
        setIsRecording(false);
        setIsTranscribing(false);
        speechRecognitionRef.current = null;
      }
      return;
    }

    const activeRecorder = mediaRecorderRef.current;
    if (activeRecorder && activeRecorder.state !== 'inactive') {
      setIsTranscribing(true);
      try {
        activeRecorder.stop();
      } catch {
        cleanupMicResources();
        setIsRecording(false);
        setIsTranscribing(false);
        mediaRecorderRef.current = null;
      }
      return;
    }

    cleanupMicResources();
    setIsRecording(false);
  }, [cleanupMicResources]);

  const startMicrophoneWithOptions = useCallback(
    async (options?: MicStartOptions) => {
      setChatError(null);
      setMicError(null);

      // Cancel any stale active capture cleanly before starting fresh
      if (speechRecognitionRef.current || mediaRecorderRef.current) {
        handleCancelMicrophone();
      }

      const handsFree = Boolean(options?.handsFree);
      const silenceTimeoutMs = Math.max(
        800,
        Math.min(6000, options?.silenceTimeoutMs ?? 2000)
      );
      handsFreeMicRef.current = handsFree;
      silenceTimeoutMsRef.current = silenceTimeoutMs;
      setSilenceCountdownTotalMs(silenceTimeoutMs);
      setSilenceCountdownMs(null);

      // Pause tutor playback immediately so the mic never picks up the tutor's own voice
      clockRef.current?.stop();
      setIsSpeaking(false);

      micCancelRef.current = false;
      micSubmittedRef.current = false;
      micErrorOccurredRef.current = false;
      finalTranscriptRef.current = '';
      latestTranscriptRef.current = '';
      setInterimTranscript('');

      // ==================== MODE A: LOCAL STT (MediaRecorder + OpenAI /v1/audio/transcriptions) ====================
      if (sttModeRef.current === 'local') {
        if (
          typeof navigator === 'undefined' ||
          !navigator.mediaDevices?.getUserMedia ||
          typeof MediaRecorder === 'undefined'
        ) {
          const msg = bi(
            'Your browser does not support microphone audio recording (MediaRecorder). Please use Chrome or Edge, or type your reply.',
            '当前浏览器不支持麦克风录音（MediaRecorder）。请使用 Chrome 或 Edge，或直接用键盘输入回答。'
          );
          setMicError(msg);
          setChatError(msg);
          return;
        }

        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          if (micCancelRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          mediaStreamRef.current = stream;

          const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
              ? 'audio/webm'
              : MediaRecorder.isTypeSupported('audio/mp4')
                ? 'audio/mp4'
                : '';
          const recorder = preferredMime
            ? new MediaRecorder(stream, {mimeType: preferredMime})
            : new MediaRecorder(stream);
          mediaRecorderRef.current = recorder;
          recordedChunksRef.current = [];
          localSpeechDetectedRef.current = false;
          localSpeechFramesRef.current = 0;
          silenceDeadlineRef.current = null;

          // Web Audio AnalyserNode for real-time volume meter & hands-free RMS silence VAD
          const AudioCtxCtor =
            window.AudioContext ||
            (window as unknown as {webkitAudioContext?: typeof AudioContext})
              .webkitAudioContext;
          if (AudioCtxCtor) {
            const audioCtx = new AudioCtxCtor();
            vadAudioCtxRef.current = audioCtx;
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 1024;
            source.connect(analyser);
            const pcmBuf = new Float32Array(analyser.fftSize);

            let lastMeterAt = 0;
            const vadLoop = (now: number) => {
              if (mediaRecorderRef.current !== recorder) return;
              micMeterRafRef.current = requestAnimationFrame(vadLoop);
              if (now - lastMeterAt < 65) return;
              lastMeterAt = now;

              analyser.getFloatTimeDomainData(pcmBuf);
              let sumSq = 0;
              for (let i = 0; i < pcmBuf.length; i++) {
                sumSq += pcmBuf[i] * pcmBuf[i];
              }
              const rms = Math.sqrt(sumSq / pcmBuf.length);
              const visualLevel = Math.max(0.06, Math.min(1, rms * 8.5));
              setMicLevel(visualLevel);

              if (handsFreeMicRef.current && recorder.state === 'recording') {
                const SPEECH_ON_RMS = 0.022;
                const SILENCE_RMS = 0.015;
                if (rms >= SPEECH_ON_RMS) {
                  localSpeechFramesRef.current += 1;
                  if (localSpeechFramesRef.current >= 2) {
                    localSpeechDetectedRef.current = true;
                  }
                  if (silenceDeadlineRef.current !== null) {
                    silenceDeadlineRef.current = null;
                    setSilenceCountdownMs(null);
                  }
                } else if (localSpeechDetectedRef.current && rms < SILENCE_RMS) {
                  if (silenceDeadlineRef.current === null) {
                    silenceDeadlineRef.current = Date.now() + silenceTimeoutMsRef.current;
                  }
                  const remaining = Math.max(0, silenceDeadlineRef.current - Date.now());
                  setSilenceCountdownMs(remaining);
                  if (remaining <= 0) {
                    silenceDeadlineRef.current = null;
                    setSilenceCountdownMs(null);
                    setIsTranscribing(true);
                    try {
                      recorder.stop();
                    } catch {
                      // Ignore
                    }
                  }
                }
              }
            };
            micMeterRafRef.current = requestAnimationFrame(vadLoop);
          }

          const startedAt = Date.now();
          setMicDurationSec(0);
          micTimerRef.current = window.setInterval(() => {
            setMicDurationSec(Math.floor((Date.now() - startedAt) / 1000));
          }, 250);

          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              recordedChunksRef.current.push(ev.data);
            }
          };

          recorder.onstop = async () => {
            const wasCancelled = micCancelRef.current;
            const wasHandsFree = handsFreeMicRef.current;
            const chunks = recordedChunksRef.current.slice();
            recordedChunksRef.current = [];
            if (mediaRecorderRef.current === recorder) {
              mediaRecorderRef.current = null;
            }
            cleanupMicResources();
            setIsRecording(false);

            if (wasCancelled) {
              setIsTranscribing(false);
              return;
            }

            const blob = new Blob(chunks, {type: recorder.mimeType || 'audio/webm'});
            if (blob.size < 400) {
              setIsTranscribing(false);
              if (wasHandsFree) {
                window.setTimeout(() => {
                  if (!micCancelRef.current && handsFreeMicRef.current) {
                    void startMicrophoneWithOptions({
                      handsFree: true,
                      silenceTimeoutMs: silenceTimeoutMsRef.current,
                    });
                  }
                }, 250);
              }
              return;
            }

            setIsTranscribing(true);
            try {
              const ext = blob.type.includes('mp4') ? 'm4a' : 'webm';
              const result = await transcribeAudioWithLocalStt(
                blob,
                localSttConfigRef.current,
                `speech.${ext}`
              );
              const spoken = result.text.trim();
              setIsTranscribing(false);

              if (!spoken || !isMeaningfulSpokenText(spoken)) {
                if (wasHandsFree) {
                  // Noise or empty clip in hands-free mode: silently resume listening
                  window.setTimeout(() => {
                    if (!micCancelRef.current && handsFreeMicRef.current) {
                      void startMicrophoneWithOptions({
                        handsFree: true,
                        silenceTimeoutMs: silenceTimeoutMsRef.current,
                      });
                    }
                  }, 250);
                  return;
                }
                setMicError(
                  bi(
                    'No clear speech was recognized by Local STT. Try speaking closer to the mic.',
                    '本地 STT 未识别到有效语音，请靠近麦克风重试或用键盘输入。'
                  )
                );
                return;
              }

              micSubmittedRef.current = true;
              handsFreeMicRef.current = false;
              if (practiceMicSubmitRef.current) {
                practiceMicSubmitRef.current(spoken);
              } else {
                void handleSendMessage(spoken);
              }
            } catch (err) {
              setIsTranscribing(false);
              const msg =
                err instanceof Error
                  ? err.message
                  : bi('Local STT transcription failed.', '本地 STT 转写失败。');
              setMicError(msg);
              setChatError(msg);
            }
          };

          setIsRecording(true);
          recorder.start(250);
        } catch (err) {
          mediaRecorderRef.current = null;
          cleanupMicResources();
          setIsRecording(false);
          setIsTranscribing(false);
          const errName = err instanceof DOMException ? err.name : '';
          const msg =
            errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
              ? bi(
                  'Microphone permission was denied. Allow mic access in your browser address bar, or reply with your keyboard.',
                  '浏览器未授予麦克风权限。请点击地址栏左侧允许麦克风，或直接使用键盘输入回答。'
                )
              : bi(
                  'Could not access microphone for Local STT recording.',
                  '无法打开麦克风进行本地 STT 录音，请检查设备权限。'
                );
          setMicError(msg);
          setChatError(msg);
        }
        return;
      }

      // ==================== MODE B: BROWSER BUILT-IN STT (Web Speech API) ====================
      const SpeechRecognitionCtor = getBrowserSpeechRecognitionCtor();
      if (!SpeechRecognitionCtor) {
        const unsupportedMsg = bi(
          'Your browser does not support built-in speech recognition (Web Speech API). Please use Chrome, Edge, or Safari, switch to Local STT, or reply with your keyboard.',
          '当前浏览器不支持自带语音识别（Web Speech API）。建议使用 Chrome、Edge 或 Safari，或切换至本地 STT / 键盘输入。'
        );
        setMicError(unsupportedMsg);
        setChatError(unsupportedMsg);
        return;
      }

      try {
        const recognition = new SpeechRecognitionCtor();
        recognition.lang = 'en-US';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        speechRecognitionRef.current = recognition;

        micSpeechPulseRef.current = 0.25;
        let lastLevelAt = 0;
        const meterLoop = (now: number) => {
          if (speechRecognitionRef.current !== recognition) return;
          micMeterRafRef.current = requestAnimationFrame(meterLoop);
          if (now - lastLevelAt < 65) return;
          lastLevelAt = now;
          micSpeechPulseRef.current = Math.max(0.14, micSpeechPulseRef.current * 0.88);
          const wave = 0.08 * Math.sin(now * 0.012);
          setMicLevel(Math.max(0.08, Math.min(1, micSpeechPulseRef.current + wave)));
        };
        micMeterRafRef.current = requestAnimationFrame(meterLoop);

        const startedAt = Date.now();
        setMicDurationSec(0);
        micTimerRef.current = window.setInterval(() => {
          setMicDurationSec(Math.floor((Date.now() - startedAt) / 1000));
        }, 250);

        if (handsFree) {
          silenceCheckTimerRef.current = window.setInterval(() => {
            if (speechRecognitionRef.current !== recognition || !handsFreeMicRef.current) {
              return;
            }
            const deadline = silenceDeadlineRef.current;
            if (deadline === null) return;
            const remaining = Math.max(0, deadline - Date.now());
            setSilenceCountdownMs(remaining);
            if (remaining <= 0) {
              silenceDeadlineRef.current = null;
              setSilenceCountdownMs(null);
              if (silenceCheckTimerRef.current !== null) {
                window.clearInterval(silenceCheckTimerRef.current);
                silenceCheckTimerRef.current = null;
              }
              setIsTranscribing(true);
              try {
                recognition.stop();
              } catch {
                // Ignore
              }
            }
          }, 100);
        }

        recognition.onsoundstart = () => {
          micSpeechPulseRef.current = Math.max(micSpeechPulseRef.current, 0.55);
        };

        recognition.onspeechstart = () => {
          micSpeechPulseRef.current = 0.92;
          // User resumed speaking: pause/reset countdown immediately
          if (handsFreeMicRef.current && silenceDeadlineRef.current !== null) {
            silenceDeadlineRef.current = Date.now() + silenceTimeoutMsRef.current;
            setSilenceCountdownMs(silenceTimeoutMsRef.current);
          }
        };

        recognition.onspeechend = () => {
          micSpeechPulseRef.current = 0.22;
          if (
            handsFreeMicRef.current &&
            isMeaningfulSpokenText(latestTranscriptRef.current)
          ) {
            silenceDeadlineRef.current = Date.now() + silenceTimeoutMsRef.current;
            setSilenceCountdownMs(silenceTimeoutMsRef.current);
          }
        };

        recognition.onresult = (event) => {
          let finalText = '';
          let interimText = '';
          for (let i = 0; i < event.results.length; i++) {
            const result = event.results[i];
            const piece = result?.[0]?.transcript || '';
            if (result?.isFinal) {
              finalText += piece;
            } else {
              interimText += piece;
            }
          }
          finalTranscriptRef.current = finalText.replace(/\s+/g, ' ').trim();
          const combined = `${finalText} ${interimText}`.replace(/\s+/g, ' ').trim();
          const changed = combined !== latestTranscriptRef.current;
          latestTranscriptRef.current = combined;
          setInterimTranscript(combined);
          micSpeechPulseRef.current = 0.88;

          if (handsFreeMicRef.current && changed && isMeaningfulSpokenText(combined)) {
            silenceDeadlineRef.current = Date.now() + silenceTimeoutMsRef.current;
            setSilenceCountdownMs(silenceTimeoutMsRef.current);
          }
        };

        recognition.onerror = (event) => {
          if (micCancelRef.current || event.error === 'aborted') {
            return;
          }
          if (event.error === 'no-speech') {
            if (latestTranscriptRef.current.trim() || handsFreeMicRef.current) {
              // Hands-free mode will silently reconnect in onend; or submit already captured speech
              return;
            }
          }
          micErrorOccurredRef.current = true;
          handsFreeMicRef.current = false;
          let msg = bi(
            'Browser speech recognition failed. Please try again or reply with your keyboard.',
            '浏览器语音识别暂时失败，请重试或直接使用键盘输入回答。'
          );
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            msg = bi(
              'Microphone permission was denied. Allow mic access in your browser address bar (or open in a new tab), or reply with your keyboard.',
              '浏览器未授予麦克风权限。请点击地址栏左侧允许麦克风（或在右上角新标签页打开后授权），也可以直接使用键盘输入回答。'
            );
          } else if (event.error === 'audio-capture') {
            msg = bi(
              'No microphone device was found or it is busy in another app. Check your audio input or type your reply.',
              '未检测到可用的麦克风设备，或麦克风正被其他程序占用，请检查设置或直接用键盘输入回答。'
            );
          } else if (event.error === 'no-speech') {
            msg = bi(
              'No clear English speech was heard. Try speaking closer to the mic or type your reply.',
              '未听清你的英语回答，请靠近麦克风再试一次，或直接用键盘输入回答。'
            );
          } else if (event.error === 'network') {
            msg = bi(
              'Browser built-in speech recognition encountered a network error. Please check your browser connection or type your reply.',
              '浏览器自带语音识别遇到网络异常，请检查网络连接后重试，或直接使用键盘输入回答。'
            );
          }
          setMicError(msg);
          setChatError(msg);
        };

        recognition.onend = () => {
          const wasCancelled = micCancelRef.current;
          const hadError = micErrorOccurredRef.current;
          const alreadySubmitted = micSubmittedRef.current;
          const wasHandsFree = handsFreeMicRef.current;
          const spoken = (finalTranscriptRef.current || latestTranscriptRef.current).trim();

          if (speechRecognitionRef.current === recognition) {
            speechRecognitionRef.current = null;
          }
          cleanupMicResources();
          setIsRecording(false);
          setIsTranscribing(false);
          setInterimTranscript('');

          if (wasCancelled || hadError || alreadySubmitted) {
            return;
          }

          if (!spoken || !isMeaningfulSpokenText(spoken)) {
            if (wasHandsFree) {
              // Silent auto-reconnect when Chrome's SpeechRecognition times out on silence
              browserReconnectTimerRef.current = window.setTimeout(() => {
                if (!micCancelRef.current && handsFreeMicRef.current) {
                  void startMicrophoneWithOptions({
                    handsFree: true,
                    silenceTimeoutMs: silenceTimeoutMsRef.current,
                  });
                }
              }, 260);
              return;
            }
            setMicError(
              bi(
                'No clear English speech was heard. Try speaking closer to the mic or type your reply.',
                '未听清你的英语回答，请靠近麦克风再试一次，或直接用键盘输入回答。'
              )
            );
            return;
          }

          micSubmittedRef.current = true;
          handsFreeMicRef.current = false;
          if (practiceMicSubmitRef.current) {
            practiceMicSubmitRef.current(spoken);
          } else {
            void handleSendMessage(spoken);
          }
        };

        setIsRecording(true);
        recognition.start();
      } catch (err) {
        speechRecognitionRef.current = null;
        cleanupMicResources();
        setIsRecording(false);
        setIsTranscribing(false);
        const errName = err instanceof DOMException ? err.name : '';
        const msg =
          errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
            ? bi(
                'Microphone permission was denied. Allow mic access in your browser address bar (or open in a new tab), or reply with your keyboard.',
                '浏览器未授予麦克风权限。请点击地址栏左侧允许麦克风（或在右上角新标签页打开后授权），也可以直接使用键盘输入回答。'
              )
            : bi(
                'Could not start browser built-in speech recognition. Please check microphone permissions or reply with your keyboard.',
                '无法启动浏览器自带语音识别，请检查浏览器麦克风权限设置或直接使用键盘输入回答。'
              );
        setMicError(msg);
        setChatError(msg);
      }
    },
    [bi, cleanupMicResources, handleCancelMicrophone, transcribeAudioWithLocalStt]
  );

  const handleRestartMicrophone = useCallback(
    async (options?: MicStartOptions) => {
      handleCancelMicrophone();
      await new Promise((r) => window.setTimeout(r, 120));
      await startMicrophoneWithOptions(options);
    },
    [handleCancelMicrophone, startMicrophoneWithOptions]
  );

  async function handleToggleMicrophone() {
    if (isRecording) {
      stopAndSubmitMicrophone();
      return;
    }
    await startMicrophoneWithOptions({handsFree: false});
  }

  return (
    <div
      className={`${
        debugOpen ? 'max-w-[1680px]' : 'max-w-[1440px]'
      } mx-auto px-4 sm:px-6 py-6 transition-[max-width] duration-200`}
    >
      {/* Mobile / small-screen backdrop when left pop-out debug drawer is open */}
      {debugOpen && (
        <div
          aria-hidden="true"
          onClick={() => setDebugOpen(false)}
          className="fixed inset-0 top-16 z-30 bg-black/50 backdrop-blur-[1px] lg:hidden"
        />
      )}

      <div className="flex flex-col lg:flex-row gap-5 xl:gap-6 items-start">
        {/* LEFT POP-OUT PANEL: Runtime Debug HUD & Manual Viseme Scrubber (to the left of the Digital Human) */}
        {debugOpen ? (
          <aside
            aria-label={bi(
              'Runtime Debug HUD & Manual Viseme Scrubber',
              '实时参数面板与手动口型调试'
            )}
            className="fixed top-16 bottom-0 left-0 z-40 w-[348px] max-w-[92vw] bg-[#101723]/98 backdrop-blur-md border-r border-[#233045] shadow-2xl flex flex-col xl:sticky xl:top-20 xl:bottom-auto xl:left-auto xl:z-10 xl:w-[336px] 2xl:w-[364px] xl:max-w-none xl:shrink-0 xl:max-h-[calc(100vh-6rem)] xl:rounded-xl xl:border xl:bg-[#131A26] xl:shadow-none xl:backdrop-blur-none overflow-hidden"
          >
            {/* Panel Header with Close / Collapse Action */}
            <div className="px-4 py-3 border-b border-[#1B2536] flex items-center justify-between gap-2 shrink-0 bg-[#131A26]">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#E8EEF7] font-display">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#0EA5E9] shrink-0" />
                  <span className="truncate">
                    {bi('Runtime Debug & Visemes', '实时参数面板与手动口型调试')}
                  </span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#6C7C94] mt-0.5">
                  {hud.fps} FPS · {hud.audioClockMs} ms
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDebugOpen(false)}
                aria-label={bi('Close debug panel', '关闭参数面板')}
                title={bi('Close panel (Esc)', '收起面板 (Esc)')}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7] text-xs transition-colors shrink-0"
              >
                <PanelLeftClose className="w-3.5 h-3.5 hidden xl:block" />
                <X className="w-3.5 h-3.5 xl:hidden" />
                <span>{bi('Close', '收起')}</span>
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {/* Telemetry Row */}
              <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div className="bg-[#0B0F17] rounded-lg px-2.5 py-2 border border-[#1B2536] min-w-0">
                  <div className="text-[10px] text-[#6C7C94] truncate">
                    {bi('Render Rate', '渲染帧率')}
                  </div>
                  <div className="text-xs text-[#E8EEF7] mt-0.5 whitespace-nowrap truncate">
                    {hud.fps} FPS
                  </div>
                </div>
                <div className="bg-[#0B0F17] rounded-lg px-2.5 py-2 border border-[#1B2536] min-w-0">
                  <div className="text-[10px] text-[#6C7C94] truncate">
                    {bi('Audio Clock', '音频时钟')}
                  </div>
                  <div className="text-xs text-[#38BDF8] mt-0.5 whitespace-nowrap truncate">
                    {hud.audioClockMs}
                    <span className="text-[10px] text-[#6C7C94]">
                      /{hud.durationMs || 0}
                    </span>
                  </div>
                </div>
                <div className="bg-[#0B0F17] rounded-lg px-2.5 py-2 border border-[#1B2536] min-w-0">
                  <div className="text-[10px] text-[#6C7C94] truncate">
                    {bi('Motion / Blink', '微动作/眨眼')}
                  </div>
                  <div className="text-xs text-[#E8EEF7] mt-0.5 whitespace-nowrap truncate">
                    {hud.rotationDeg >= 0 ? '+' : ''}
                    {hud.rotationDeg.toFixed(1)}°{' '}
                    <span className={hud.isBlinking ? 'text-[#F59E0B]' : 'text-[#6C7C94]'}>
                      {hud.isBlinking ? bi('Blink', '眨') : bi('Open', '睁')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Active Viseme Weights (fixed 3-channel height to prevent vertical layout shift) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#98A8BF]">
                  <span className="truncate whitespace-nowrap">
                    {bi('Active Visemes', '当前口型通道')} ·{' '}
                    {hud.activeVisemes.length === 1
                      ? bi('1 frame', '单帧高清')
                      : `${hud.activeVisemes.length}-${bi('way', '通道混合')}`}
                  </span>
                  <span className="font-mono text-[10px] text-[#6C7C94] whitespace-nowrap shrink-0">
                    {hud.engineMode} · {hud.audioSource}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {[0, 1, 2].map((slotIdx) => {
                    const entry = hud.activeVisemes[slotIdx];
                    const pct = entry ? Math.round(entry.weight * 100) : 0;
                    return (
                      <div
                        key={slotIdx}
                        className={`flex items-center gap-2 h-4 text-xs font-mono tabular-nums ${
                          entry ? '' : 'opacity-35'
                        }`}
                      >
                        <span
                          className={`w-7 font-semibold shrink-0 ${
                            entry ? 'text-[#38BDF8]' : 'text-[#475569]'
                          }`}
                        >
                          {entry ? entry.id : '—'}
                        </span>
                        <span className="w-20 text-[#98A8BF] truncate shrink-0">
                          {entry ? VISEME_SPEC_MAP[entry.id].ipa : 'idle'}
                        </span>
                        <div className="flex-1 h-2 bg-[#0B0F17] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#0EA5E9] transition-[width] duration-75"
                            style={{width: `${pct}%`}}
                          />
                        </div>
                        <span className="w-9 text-right text-[#E8EEF7] shrink-0">
                          {pct}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Live Mouth Sharpness & Articulation Controls */}
              <div className="space-y-3 pt-3 border-t border-[#1B2536]">
                {/* Body & Head Natural Movement Preset */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-medium text-[#E8EEF7] block">
                    {bi('Body & Head Motion', '头部与呼吸微动作')}
                  </span>
                  <div
                    role="group"
                    aria-label={bi('Body and head motion intensity', '头部与呼吸微动作强度')}
                    className="grid grid-cols-4 gap-0.5 p-0.5 rounded-md bg-[#0B0F17] border border-[#233045]"
                  >
                    {(
                      [
                        {id: 'off', label: bi('Off', '关闭')},
                        {id: 'subtle', label: bi('Subtle', '轻微')},
                        {id: 'natural', label: bi('Natural', '自然')},
                        {id: 'expressive', label: bi('Expressive', '灵动')},
                      ] as Array<{id: MotionPreset; label: string}>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={motionPreset === opt.id}
                        onClick={() => setMotionPreset(opt.id)}
                        className={`px-1.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap text-center ${
                          motionPreset === opt.id
                            ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                            : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Automatic Rigid Face Alignment & Eye-Only Blink Stabilization */}
                {!useDemoMode && uploadedFrameCount > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium text-[#E8EEF7] block">
                        {bi('Auto Frame Stabilization', '自动头部防抖对齐')}
                      </span>
                      <span className="text-[10px] font-mono text-[#6C7C94] block truncate">
                        {autoAlignFrames
                          ? alignmentStats.alignedCount > 0
                            ? bi(
                                `Aligned ${alignmentStats.alignedCount} frames · max ${alignmentStats.maxShiftPx}px`,
                                `已校正 ${alignmentStats.alignedCount} 帧 · 最大偏移 ${alignmentStats.maxShiftPx}px`
                              )
                            : bi(
                                'Eye-only soft blink mask active',
                                '已启用双眼柔边眨眼与刚性对齐'
                              )
                          : bi('Raw unaligned frames', '原始未对齐帧')}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-pressed={autoAlignFrames}
                      onClick={() => setAutoAlignFrames((v) => !v)}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                        autoAlignFrames
                          ? 'bg-[#10B981]/20 border-[#10B981]/50 text-[#34D399]'
                          : 'bg-[#0B0F17] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                      }`}
                    >
                      {autoAlignFrames ? bi('ON', '已开启') : bi('OFF', '已关闭')}
                    </button>
                  </div>
                )}

                {/* Mouth Sharpness & Blend Mode */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-medium text-[#E8EEF7] block">
                    {bi('Mouth Sharpness & Articulation', '口型清晰度与融合模式')}
                  </span>
                  <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-[#0B0F17] border border-[#233045]">
                    {(
                      [
                        {id: 'crisp', label: bi('Crisp Blend', '清晰混合')},
                        {id: 'warp', label: bi('Warp + Blend', '网格形变')},
                        {id: 'snap', label: bi('Snap Crisp', '锐利切换')},
                      ] as Array<{id: MouthBlendMode; label: string}>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBlendMode(opt.id)}
                        className={`px-1.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap text-center ${
                          blendMode === opt.id
                            ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                            : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Articulation Subtlety / Intensity Slider */}
                <label className="space-y-1 block">
                  <div className="flex items-center justify-between text-[11px] gap-2">
                    <span className="text-[#98A8BF]">
                      {bi('Articulation Intensity', '口型幅度强度')}
                    </span>
                    <span className="font-mono tabular-nums text-[#E8EEF7] whitespace-nowrap">
                      {Math.round(articulationIntensity * 100)}% ·{' '}
                      <span className="text-[#38BDF8]">
                        {articulationIntensity <= 0.58
                          ? bi('Calm', '柔和')
                          : articulationIntensity <= 0.85
                            ? bi('Natural', '自然')
                            : bi('Enunciated', '清晰夸张')}
                      </span>
                    </span>
                  </div>
                  <input
                    type="range"
                    min={40}
                    max={100}
                    value={Math.round(articulationIntensity * 100)}
                    onChange={(e) => setArticulationIntensity(Number(e.target.value) / 100)}
                    className="w-full accent-[#0EA5E9]"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3">
                  <label className="space-y-1 block">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#98A8BF]">
                        {bi('Speech Crispness', '口型响应锐度')}
                      </span>
                      <span className="font-mono tabular-nums text-[#E8EEF7]">
                        {Math.round(crispness * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={40}
                      max={95}
                      value={Math.round(crispness * 100)}
                      onChange={(e) => setCrispness(Number(e.target.value) / 100)}
                      disabled={blendMode === 'snap'}
                      className="w-full accent-[#0EA5E9] disabled:opacity-40"
                    />
                  </label>

                  <label className="space-y-1 block">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#98A8BF]">
                        {bi('Mesh Warp Strength', '网格变形强度')}
                      </span>
                      <span className="font-mono tabular-nums text-[#E8EEF7]">
                        {blendMode === 'warp'
                          ? `${Math.round(warpStrength * 100)}%`
                          : bi('Off', '关闭')}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(warpStrength * 100)}
                      onChange={(e) => setWarpStrength(Number(e.target.value) / 100)}
                      disabled={blendMode !== 'warp'}
                      className="w-full accent-[#F59E0B] disabled:opacity-35"
                    />
                  </label>
                </div>
              </div>

              {/* Manual Viseme Scrubber */}
              <div className="space-y-2.5 pt-3 border-t border-[#1B2536]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#E8EEF7]">
                    {bi(
                      'Manual Viseme Scrubber',
                      '手动口型测试（点击固定）'
                    )}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        forceBlinkUntilRef.current = performance.now() + 180;
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded bg-[#0B0F17] border border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7] whitespace-nowrap shrink-0"
                    >
                      <Eye className="w-3 h-3" />
                      {bi('Blink', '眨眼')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRoiOverlay((v) => !v)}
                      className={`px-2 py-1 text-[11px] font-mono rounded border whitespace-nowrap shrink-0 ${
                        showRoiOverlay
                          ? 'bg-[#0EA5E9]/20 border-[#0EA5E9]/50 text-[#38BDF8]'
                          : 'bg-[#0B0F17] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                      }`}
                    >
                      {bi('ROI Box', '嘴部框')}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setManualViseme(null)}
                    className={`px-2 py-1.5 text-[11px] font-mono rounded border transition-colors ${
                      manualViseme === null
                        ? 'bg-[#0EA5E9] border-[#0EA5E9] text-[#0B0F17] font-semibold'
                        : 'bg-[#0B0F17] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                    }`}
                  >
                    {bi('LIVE', '实时')}
                  </button>
                  {VISEME_IDS.map((vid) => (
                    <button
                      key={vid}
                      type="button"
                      onClick={() => setManualViseme(vid)}
                      title={`${vid}: ${VISEME_SPEC_MAP[vid].name} (${VISEME_SPEC_MAP[vid].ipa})`}
                      className={`px-2 py-1.5 text-[11px] font-mono rounded border transition-colors ${
                        manualViseme === vid
                          ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0B0F17] font-semibold'
                          : 'bg-[#0B0F17] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                      }`}
                    >
                      {vid}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        ) : (
          /* Collapsed Left-Edge Vertical Handles: 1) Lip-Sync Debug, 2) Model & Voice Configuration */
          <div className="hidden lg:flex flex-col gap-2.5 sticky top-20 shrink-0">
            <button
              type="button"
              onClick={() => setDebugOpen(true)}
              title={bi(
                'Open Runtime Debug HUD & Manual Viseme Scrubber',
                '展开实时参数面板与手动口型调试'
              )}
              className="flex flex-col items-center justify-center gap-2.5 w-10 py-4 px-1.5 rounded-xl bg-[#131A26] hover:bg-[#192232] border border-[#233045] hover:border-[#0EA5E9]/50 text-[#98A8BF] hover:text-[#E8EEF7] transition-colors"
            >
              <PanelLeftOpen className="w-4 h-4 text-[#0EA5E9] shrink-0" />
              <span className="text-[11px] font-medium tracking-wider [writing-mode:vertical-rl] select-none">
                {bi('Debug & Visemes', '实时参数与口型调试')}
              </span>
              {manualViseme && (
                <span className="px-1 py-0.5 rounded bg-[#F59E0B]/20 text-[#FBBF24] text-[10px] font-mono font-semibold">
                  {manualViseme}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleOpenModelConfig()}
              title={bi(
                'Open Backend LLM, Browser TTS & Local TTS Configuration Drawer',
                '打开大模型与语音模型配置抽屉（LLM / 浏览器 TTS / 本地 TTS）'
              )}
              className="flex flex-col items-center justify-center gap-2.5 w-10 py-4 px-1.5 rounded-xl bg-[#131A26] hover:bg-[#192232] border border-[#233045] hover:border-[#10B981]/50 text-[#98A8BF] hover:text-[#E8EEF7] transition-colors"
            >
              <BrainCircuit className="w-4 h-4 text-[#10B981] shrink-0" />
              <span className="text-[11px] font-medium tracking-wider [writing-mode:vertical-rl] select-none">
                {bi('Models & Voice', '模型与语音配置')}
              </span>
            </button>
          </div>
        )}

        {/* DIGITAL HUMAN VIEWPORT + CONTROLS */}
        <section
          className={`w-full shrink-0 space-y-4 lg:sticky lg:top-20 ${
            debugOpen
              ? 'lg:w-[440px] xl:w-[420px] 2xl:w-[480px]'
              : 'lg:w-[460px] xl:w-[512px]'
          }`}
        >
          {/* Tutor Selector & Engine Mode Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              {/* Pop-out Drawer Buttons for < lg screens (where left vertical rail is hidden) */}
              <button
                type="button"
                onClick={() => setDebugOpen((v) => !v)}
                className={`lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  debugOpen
                    ? 'bg-[#0EA5E9]/15 border-[#0EA5E9]/50 text-[#38BDF8]'
                    : 'bg-[#131A26] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                }`}
                title={bi(
                  'Toggle Runtime Debug HUD & Manual Viseme Scrubber',
                  '打开或关闭实时参数面板与手动口型调试'
                )}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#0EA5E9]" />
                <span>{bi('Debug Panel', '口型调试')}</span>
                {manualViseme && (
                  <span className="text-[10px] font-mono text-[#FBBF24]">
                    {manualViseme}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => handleOpenModelConfig()}
                className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border bg-[#131A26] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
                title={bi(
                  'Open Backend LLM & TTS Model Configuration',
                  '打开模型与语音配置抽屉'
                )}
              >
                <BrainCircuit className="w-3.5 h-3.5 text-[#10B981]" />
                <span>{bi('Models', '模型配置')}</span>
              </button>

              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#131A26] border border-[#233045] max-w-full overflow-x-auto">
                {switcherTutorIds.map((tid) => {
                  const p = getTutorDisplayMeta(tid, bundles?.[tid]);
                  const active = activeTutorId === tid;
                  return (
                    <button
                      key={tid}
                      type="button"
                      onClick={() => onSelectTutor(tid)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#0EA5E9] text-[#0B0F17]'
                          : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                      }`}
                    >
                      {p.displayName} ·{' '}
                      {p.gender === 'female' ? bi('Female', '女') : bi('Male', '男')}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={onOpenAssetFactory}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-md text-[#38BDF8] hover:bg-[#1B2536] transition-colors whitespace-nowrap shrink-0"
                  title={bi('Browse and install more virtual tutors', '浏览并安装更多虚拟外教')}
                >
                  + {bi('More Tutors', '选择外教')}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {!useDemoMode && bundle.livingVideo && (
                <button
                  type="button"
                  onClick={() => setUseLivingVideo((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    useLivingVideo && livingVideoState === 'ready'
                      ? 'bg-[#10B981]/15 border-[#10B981]/45 text-[#6EE7B7]'
                      : 'bg-[#131A26] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                  }`}
                  title={bi(
                    'Toggle real-video Living Video Base loop with dynamic tracked mouth anchoring',
                    '开关动态真人视频底片（真实呼吸眨眼 + 实时追踪贴嘴）'
                  )}
                >
                  <Film className="w-3.5 h-3.5" />
                  {livingVideoState === 'loading'
                    ? bi(`Loading Video ${livingLoadPct}%`, `加载底片 ${livingLoadPct}%`)
                    : useLivingVideo
                      ? bi('Living Video: ON', '动态底片：开启')
                      : bi('Living Video: OFF', '动态底片：关闭')}
                </button>
              )}

              <button
                type="button"
                onClick={() => onToggleDemoMode(!useDemoMode)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  useDemoMode
                    ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#FBBF24]'
                    : 'bg-[#131A26] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                }`}
                title={bi(
                  'Toggle between built-in photorealistic Demo Rig and your uploaded viseme library',
                  '在内置演示数字人与你上传的口型素材库之间切换'
                )}
              >
                {useDemoMode
                  ? bi('Demo Rig: Active', '演示模式：开启')
                  : `${bi('Uploaded Rig', '已上传素材')} (${uploadedFrameCount}/${FRAME_SLOT_IDS.length})`}
              </button>
            </div>
          </div>

          {/* 1024x1024 High-DPI Deterministic HTML5 Canvas Viewport */}
          <div className="relative aspect-square w-full max-w-[512px] mx-auto rounded-xl overflow-hidden border border-[#233045] bg-[#111722]">
            <canvas
              ref={canvasRef}
              width={1024}
              height={1024}
              className="w-full h-full block"
            />

            {/* Measured bottom contrast scrim for live spoken phoneme caption */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/80 via-black/35 to-transparent flex items-end justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs text-[#98A8BF] flex items-center gap-2">
                  <span className="font-semibold text-[#E8EEF7]">{preset.displayName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatSpeechRate(speechRate)}{' '}
                    {closeUpMode
                      ? bi('Mouth Close-Up', '嘴部特写')
                      : !useDemoMode && useLivingVideo && livingVideoState === 'ready'
                        ? bi('Living Video', '真人动态底片')
                        : bi('Studio View', '演播室视角')}
                  </span>
                </div>
                <div className="text-sm font-mono text-[#E8EEF7] mt-0.5 truncate">
                  {manualViseme ? (
                    <span className="text-[#F59E0B]">
                      {bi('Scrub', '手动口型')}: {manualViseme} · {VISEME_SPEC_MAP[manualViseme].ipa}
                    </span>
                  ) : isSpeaking && hud.currentWord ? (
                    <>
                      <span>{hud.currentWord}</span>
                      <span className="text-[#38BDF8] ml-2">{hud.currentPhoneme}</span>
                    </>
                  ) : isRecording || isPracticeListening ? (
                    <span className="text-[#34D399]">
                      {bi('Listening & Nodding...', '倾听点头中...')}
                    </span>
                  ) : (
                    <span className="text-[#98A8BF]">{bi('Ready · V00 Rest', '就绪 · V00 静息')}</span>
                  )}
                </div>
              </div>

              {!useDemoMode && uploadedFrameCount === 0 && (
                <button
                  type="button"
                  onClick={onOpenAssetFactory}
                  className="pointer-events-auto text-xs font-medium text-[#38BDF8] hover:underline whitespace-nowrap shrink-0"
                >
                  {bi('Choose Virtual Tutor', '选择虚拟外教')}
                </button>
              )}
            </div>
          </div>

          {/* Playback, Zoom & Talking Speed Transport Bar */}
          <div className="max-w-[512px] mx-auto space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCloseUpMode((v) => !v)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    closeUpMode
                      ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0B0F17]'
                      : 'bg-[#131A26] hover:bg-[#192232] border-[#233045] text-[#E8EEF7]'
                  }`}
                >
                  {closeUpMode ? (
                    <ZoomOut className="w-3.5 h-3.5" />
                  ) : (
                    <ZoomIn className="w-3.5 h-3.5 text-[#F59E0B]" />
                  )}
                  {bi('Pronunciation Close-Up', '发音嘴部特写')}
                </button>

                {isSpeaking ? (
                  <button
                    type="button"
                    onClick={stopSpeaking}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border border-[#EF4444]/40 text-[#FCA5A5] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3.5 h-3.5" />
                    {bi('Stop', '停止')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const last = lastTutorMessageRef.current;
                      if (last) {
                        const usableCache =
                          last.tutorId === activeTutorId &&
                          (!last.audioSourceMode || last.audioSourceMode === ttsVoiceMode)
                            ? last.audioBase64
                            : undefined;
                        void speakLine(last.text, {
                          cachedBase64: usableCache,
                          cachedMimeType: last.audioMimeType,
                          cachedSourceMode: last.audioSourceMode,
                          onAudioFetched: (audioBase64, audioMimeType, audioSourceMode) => {
                            setMessages((prev) =>
                              prev.map((m) =>
                                m.id === last.id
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
                            if (lastTutorMessageRef.current?.id === last.id) {
                              lastTutorMessageRef.current = {
                                ...last,
                                tutorId: activeTutorId,
                                audioBase64,
                                audioMimeType,
                                audioSourceMode,
                              };
                            }
                          },
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#131A26] hover:bg-[#192232] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#0EA5E9]" />
                    {bi('Replay', '重播')}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label={bi('Voice synthesis engine', '语音合成引擎')}
                  className="inline-flex items-center p-0.5 rounded-lg bg-[#131A26] border border-[#233045]"
                >
                  {(
                    [
                      {id: 'browser', label: bi('Browser TTS', '浏览器 TTS')},
                      {id: 'local', label: bi('Local TTS', '本地 TTS')},
                    ] as Array<{id: TtsVoiceMode; label: string}>
                  ).map((opt) => {
                    const active = ttsVoiceMode === opt.id;
                    const fetchingThis = isFetchingTts && active;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleSelectVoiceMode(opt.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? opt.id === 'local'
                              ? 'bg-[#10B981] text-[#0B0F17] font-semibold'
                              : 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                            : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                        }`}
                        title={
                          opt.id === 'browser'
                            ? bi(
                                'Browser Built-in TTS (Web Speech API, zero config)',
                                '浏览器自带 TTS（Web Speech API，无需配置开箱即用）'
                              )
                            : bi(
                                `Local TTS (${localTtsConfig.baseUrl})`,
                                `本地 TTS 服务（${localTtsConfig.baseUrl}）`
                              )
                        }
                      >
                        {fetchingThis ? (
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        ) : opt.id === 'local' ? (
                          <Server className="w-3 h-3 shrink-0" />
                        ) : (
                          <Volume2 className="w-3 h-3 shrink-0" />
                        )}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    handleOpenModelConfig(
                      ttsVoiceMode === 'local' ? 'local' : 'browser'
                    )
                  }
                  title={bi(
                    'Open Models & Voice Configuration Drawer (LLM, Browser TTS, Local TTS)',
                    '打开大模型与语音模型配置抽屉（LLM / 浏览器 TTS / 本地 TTS）'
                  )}
                  aria-label={bi('Model & Voice Config', '模型与语音配置')}
                  className={`inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    ttsVoiceMode === 'local'
                      ? 'bg-[#10B981]/15 border-[#10B981]/45 text-[#34D399] hover:bg-[#10B981]/25'
                      : 'bg-[#0EA5E9]/15 border-[#0EA5E9]/45 text-[#38BDF8] hover:bg-[#0EA5E9]/25'
                  }`}
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{bi('Models', '模型配置')}</span>
                </button>
              </div>
            </div>

            {/* Notice whenever TTS is unconfigured or fails */}
            {ttsFallbackNotice && (
              <div
                role="status"
                className="flex items-start justify-between gap-2.5 px-3 py-2 rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/35 text-[11px] leading-relaxed text-[#FDE68A]"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5" />
                  <span>{ttsFallbackNotice}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      handleOpenModelConfig(
                        ttsVoiceMode === 'local' ? 'local' : 'browser'
                      )
                    }
                    className="text-[11px] text-[#38BDF8] hover:underline whitespace-nowrap"
                  >
                    {bi('Check Settings', '检查配置')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTtsFallbackNotice(null)}
                    className="text-[11px] text-[#FCD34D] hover:underline whitespace-nowrap"
                  >
                    {bi('Dismiss', '关闭')}
                  </button>
                </div>
              </div>
            )}

            {/* Quick Talking Speed Presets */}
            <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-[#131A26] border border-[#233045]">
              <span className="text-xs font-medium text-[#98A8BF] whitespace-nowrap shrink-0">
                {bi('Talking Speed', '语速调节')}
              </span>
              <div
                role="group"
                aria-label={bi('Talking speed presets', '语速预设')}
                className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#0B0F17] border border-[#1B2536]"
              >
                {SPEECH_RATE_PRESETS.map((presetOpt) => {
                  const active = speechRate === presetOpt.value;
                  return (
                    <button
                      key={presetOpt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSpeechRate(presetOpt.value)}
                      className={`px-3 py-1 text-xs font-mono tabular-nums rounded transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                          : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                      }`}
                    >
                      {presetOpt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT PANEL: 3-Stage Markdown Practice Studio OR Quick Drills & Chat */}
        <section className="flex-1 min-w-0 w-full flex flex-col gap-5">
          {/* Workspace Mode Switcher + Always-Available .md Quick Drop Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center p-1 rounded-lg bg-[#131A26] border border-[#233045]">
              <button
                type="button"
                onClick={() => setRightPanelMode('practice')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  rightPanelMode === 'practice'
                    ? 'bg-[#0EA5E9] text-[#0B0F17]'
                    : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                {bi('Study Practice (.md)', '资料口语练习 (.md)')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPracticeListening(false);
                  setRightPanelMode('chat');
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  rightPanelMode === 'chat'
                    ? 'bg-[#0EA5E9] text-[#0B0F17]'
                    : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                {bi('Drills & Free Chat', '快速发音与自由对话')}
              </button>
            </div>

            {rightPanelMode === 'chat' && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setQuickDropHover(true);
                }}
                onDragLeave={() => setQuickDropHover(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setQuickDropHover(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) {
                    setIncomingMdFile(file);
                    setRightPanelMode('practice');
                  }
                }}
                onClick={() => setRightPanelMode('practice')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed text-xs cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  quickDropHover
                    ? 'border-[#0EA5E9] bg-[#0EA5E9]/15 text-[#38BDF8]'
                    : 'border-[#2B3B54] bg-[#131A26] text-[#98A8BF] hover:border-[#0EA5E9]/60 hover:text-[#E8EEF7]'
                }`}
              >
                <Upload className="w-3.5 h-3.5 text-[#38BDF8]" />
                {bi('Drop .md Notes Here', '拖入 .md 笔记生成练习')}
              </div>
            )}
          </div>

          {rightPanelMode === 'practice' ? (
            <PracticeStudioPanel
              activeTutorId={activeTutorId}
              ttsVoiceMode={ttsVoiceMode}
              llmConfig={llmConfig}
              onOpenModelConfig={(sec) => handleOpenModelConfig(sec)}
              isSpeaking={isSpeaking}
              closeUpMode={closeUpMode}
              onToggleCloseUp={() => setCloseUpMode((v) => !v)}
              speakLine={speakLine}
              stopSpeaking={stopSpeaking}
              onListeningChange={setIsPracticeListening}
              isRecording={isRecording}
              isTranscribing={isTranscribing}
              interimTranscript={interimTranscript}
              micLevel={micLevel}
              micDurationSec={micDurationSec}
              micError={micError}
              onDismissMicError={() => setMicError(null)}
              sttMode={sttMode}
              localSttModel={localSttConfig.model}
              silenceCountdownMs={silenceCountdownMs}
              silenceCountdownTotalMs={silenceCountdownTotalMs}
              onStartMicrophone={startMicrophoneWithOptions}
              onStopAndSubmitMicrophone={stopAndSubmitMicrophone}
              onRestartMicrophone={handleRestartMicrophone}
              onToggleMicrophone={() => void handleToggleMicrophone()}
              onCancelMicrophone={handleCancelMicrophone}
              registerPracticeMicSubmit={registerPracticeMicSubmit}
              incomingFile={incomingMdFile}
              onIncomingFileConsumed={() => setIncomingMdFile(null)}
            />
          ) : (
            <>
              {/* Quick Pronunciation Drills */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#E8EEF7] font-display">
                {bi('Quick Pronunciation Drills', '快速发音口型练习')}
              </h2>
              <span className="text-xs text-[#6C7C94]">
                {bi(
                  'Click any drill to hear and watch mouth articulation immediately',
                  '点击任意练习立即播放并观察口型变化'
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {PRONUNCIATION_DRILLS.map((drill) => (
                <button
                  key={drill.id}
                  type="button"
                  onClick={() => void handleRunDrill(drill)}
                  className="text-left p-3 rounded-xl bg-[#131A26] hover:bg-[#192232] border border-[#233045] hover:border-[#0EA5E9]/50 transition-colors group space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#E8EEF7] group-hover:text-[#38BDF8] transition-colors truncate">
                      {drill.title}
                    </span>
                    <Play className="w-3 h-3 text-[#6C7C94] group-hover:text-[#0EA5E9] shrink-0" />
                  </div>
                  <div className="text-[11px] font-mono text-[#F59E0B]">
                    {drill.targetIpa} · {drill.targetVisemes.join(' → ')}
                  </div>
                  <p className="text-xs text-[#98A8BF] line-clamp-2 leading-snug">
                    “{drill.phrase}”
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* Conversation Panel */}
          <div className="bg-[#131A26] border border-[#233045] rounded-xl flex flex-col h-[540px] lg:h-[600px]">
            {/* Chat Header */}
            <div className="px-5 py-3.5 border-b border-[#1B2536] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#E8EEF7] font-display">
                  {bi('English Practice Conversation', '英语口语对话练习')} · {preset.displayName}
                </h2>
                <p className="text-xs text-[#98A8BF]">
                  {bi(
                    'Short, natural 1–3 sentence coaching replies synced to local Canvas lip-sync',
                    '自然简短的 1–3 句英语回复，实时驱动本地 Canvas 口型同步'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  clockRef.current?.stop();
                  setIsSpeaking(false);
                  const fresh: ChatMessage = {
                    id: `welcome-${activeTutorId}-${Date.now()}`,
                    role: 'tutor',
                    text: getTutorDisplayMeta(activeTutorId, bundle).greeting,
                    timestamp: Date.now(),
                    tutorId: activeTutorId,
                  };
                  lastTutorMessageRef.current = fresh;
                  setMessages([fresh]);
                }}
                className="text-xs text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
              >
                {bi('New Session', '新对话')}
              </button>
            </div>

            {/* Scrollable Messages */}
            <div
              ref={chatScrollContainerRef}
              className="flex-1 overflow-y-auto px-5 py-4 space-y-4"
            >
              {messages.map((msg) => {
                const isTutor = msg.role === 'tutor';
                const speakerName = isTutor
                  ? getTutorDisplayMeta(msg.tutorId ?? activeTutorId, bundles?.[msg.tutorId ?? activeTutorId]).displayName
                  : bi('You', '你');

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isTutor ? 'items-start' : 'items-end'}`}
                  >
                    <div className="flex items-center gap-2 text-[11px] text-[#6C7C94] mb-1 px-1">
                      <span className="font-medium text-[#98A8BF]">{speakerName}</span>
                      {msg.focusTag && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[#F59E0B]">{msg.focusTag}</span>
                        </>
                      )}
                    </div>

                    <div
                      className={`max-w-[88%] rounded-xl px-4 py-3 text-[15px] leading-relaxed ${
                        isTutor
                          ? 'bg-[#0B0F17] border border-[#233045] text-[#E8EEF7]'
                          : 'bg-[#0EA5E9] text-[#0B0F17] font-medium'
                      }`}
                    >
                      <p>{msg.text}</p>

                      {isTutor && (
                        <div className="flex items-center gap-3 mt-2.5 pt-2 border-t border-[#1B2536]">
                          <button
                            type="button"
                            onClick={() =>
                              void speakLine(msg.text, {
                                forceCloseUp: false,
                                cachedBase64:
                                  msg.tutorId === activeTutorId &&
                                  (!msg.audioSourceMode || msg.audioSourceMode === ttsVoiceMode)
                                    ? msg.audioBase64
                                    : undefined,
                                cachedMimeType: msg.audioMimeType,
                                cachedSourceMode: msg.audioSourceMode,
                                onAudioFetched: (audioBase64, audioMimeType, audioSourceMode) => {
                                  setMessages((prev) =>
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
                                  if (lastTutorMessageRef.current?.id === msg.id) {
                                    lastTutorMessageRef.current = {
                                      ...msg,
                                      tutorId: activeTutorId,
                                      audioBase64,
                                      audioMimeType,
                                      audioSourceMode,
                                    };
                                  }
                                },
                              })
                            }
                            className="inline-flex items-center gap-1 text-xs text-[#98A8BF] hover:text-[#38BDF8] transition-colors whitespace-nowrap shrink-0"
                          >
                            <Play className="w-3 h-3" />
                            {bi('Speak', '朗读')} ({formatSpeechRate(speechRate)})
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void speakLine(msg.text, {
                                forceCloseUp: true,
                                cachedBase64:
                                  msg.tutorId === activeTutorId &&
                                  (!msg.audioSourceMode || msg.audioSourceMode === ttsVoiceMode)
                                    ? msg.audioBase64
                                    : undefined,
                                cachedMimeType: msg.audioMimeType,
                                cachedSourceMode: msg.audioSourceMode,
                                onAudioFetched: (audioBase64, audioMimeType, audioSourceMode) => {
                                  setMessages((prev) =>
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
                                  if (lastTutorMessageRef.current?.id === msg.id) {
                                    lastTutorMessageRef.current = {
                                      ...msg,
                                      tutorId: activeTutorId,
                                      audioBase64,
                                      audioMimeType,
                                      audioSourceMode,
                                    };
                                  }
                                },
                              })
                            }
                            className="inline-flex items-center gap-1 text-xs text-[#98A8BF] hover:text-[#F59E0B] transition-colors whitespace-nowrap shrink-0"
                          >
                            <ZoomIn className="w-3 h-3" />
                            {bi('Close-Up', '特写')} ({formatSpeechRate(speechRate)})
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {isThinking && (
                <div className="flex flex-col items-start">
                  <div className="text-[11px] text-[#98A8BF] mb-1 px-1">
                    {preset.displayName}
                  </div>
                  <div className="rounded-xl px-4 py-3 bg-[#0B0F17] border border-[#233045] text-xs text-[#98A8BF]">
                    {bi('Thinking of a response...', '正在组织回复...')}
                  </div>
                </div>
              )}
            </div>

            {/* Inline Error Notice */}
            {chatError && (
              <div className="mx-5 mb-2 px-3.5 py-2.5 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-xs text-[#FCA5A5] flex items-center justify-between gap-3">
                <span>{chatError}</span>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleOpenModelConfig('llm')}
                    className="text-[#38BDF8] hover:underline whitespace-nowrap"
                  >
                    {bi('Configure LLM', '去配置 LLM')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatError(null)}
                    className="underline underline-offset-2 whitespace-nowrap"
                  >
                    {bi('Dismiss', '关闭')}
                  </button>
                </div>
              </div>
            )}

            {/* Live Interim Mic Transcript / Volume Meter */}
            {(isRecording || isTranscribing || interimTranscript) && (
              <div className="mx-5 mb-2 px-3.5 py-2 rounded-lg bg-[#0EA5E9]/10 border border-[#0EA5E9]/35 text-xs text-[#38BDF8] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {isRecording && (
                    <span className="inline-flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                      {[0.35, 0.7, 1, 0.65, 0.4].map((scale, idx) => (
                        <span
                          key={idx}
                          className="w-1 rounded-full bg-[#38BDF8] transition-[height] duration-75"
                          style={{
                            height: `${Math.max(25, Math.round(Math.min(1, micLevel * scale + 0.12) * 100))}%`,
                          }}
                        />
                      ))}
                    </span>
                  )}
                  <span className="truncate">
                    {isTranscribing
                      ? bi('Transcribing your English recording...', '正在识别你的英语语音...')
                      : interimTranscript
                        ? `${bi('Heard', '已识别')}: “${interimTranscript}”`
                        : bi(
                            `Recording (${micDurationSec}s) — speak in English, then click Send`,
                            `正在录音 (${micDurationSec}s) — 说完请点击“说完发送”`
                          )}
                  </span>
                </div>
                {isRecording && (
                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleCancelMicrophone}
                      className="text-[#98A8BF] hover:text-[#E8EEF7] whitespace-nowrap"
                    >
                      {bi('Cancel', '取消')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleMicrophone()}
                      className="px-2.5 py-1 rounded bg-[#0EA5E9] text-[#0B0F17] font-semibold whitespace-nowrap"
                    >
                      {bi('Stop & Send', '说完发送')}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Text & Microphone Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendMessage();
              }}
              className="p-4 border-t border-[#1B2536] flex items-center gap-2.5"
            >
              <button
                type="button"
                onClick={() => void handleToggleMicrophone()}
                disabled={isThinking || isTranscribing}
                className={`inline-flex items-center justify-center w-11 h-11 rounded-lg border transition-colors shrink-0 ${
                  isRecording
                    ? 'bg-[#EF4444] border-[#EF4444] text-white'
                    : 'bg-[#0B0F17] hover:bg-[#192232] border-[#233045] text-[#E8EEF7]'
                }`}
                title={
                  isRecording
                    ? bi('Stop microphone recording', '停止录音')
                    : bi('Speak with microphone', '按住/点击麦克风说话')
                }
                aria-label={
                  isRecording
                    ? bi('Stop microphone recording', '停止录音')
                    : bi('Speak with microphone', '使用麦克风说话')
                }
              >
                {isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={bi(
                  `Say something in English to ${preset.displayName}...`,
                  `用英语和 ${preset.displayName} 说点什么...`
                )}
                className="flex-1 h-11 px-4 rounded-lg bg-[#0B0F17] border border-[#233045] focus:border-[#0EA5E9] focus:outline-none text-sm text-[#E8EEF7] placeholder:text-[#6C7C94]"
              />

              <button
                type="submit"
                disabled={!inputText.trim() || isThinking}
                className="inline-flex items-center gap-2 h-11 px-4 rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] text-sm font-semibold transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4" />
                {bi('Send', '发送')}
              </button>
            </form>
          </div>
            </>
          )}
        </section>
      </div>

      {/* Dedicated Model & Voice Configuration Drawer (LLM + Browser TTS + Local TTS) */}
      <ModelConfigDrawer
        open={modelDrawerOpen}
        onClose={() => setModelDrawerOpen(false)}
        focusSection={modelDrawerFocus}
        activeTutorId={activeTutorId}
        ttsVoiceMode={ttsVoiceMode}
        onSelectVoiceMode={handleSelectVoiceMode}
        speechRate={speechRate}
        llmConfig={llmConfig}
        onUpdateLlmConfig={updateLlmConfig}
        onTestLlm={handleTestLlm}
        llmTestStatus={llmTestStatus}
        browserTtsConfig={browserTtsConfig}
        onUpdateBrowserTtsConfig={updateBrowserTtsConfig}
        onTestBrowserTts={handleTestBrowserTts}
        browserTtsTestStatus={browserTtsTestStatus}
        localTtsConfig={localTtsConfig}
        onUpdateLocalTtsConfig={updateLocalTtsConfig}
        onTestLocalTts={handleTestLocalTts}
        localTtsTestStatus={localTtsTestStatus}
        discoveredLocalVoices={discoveredLocalVoices}
        sttMode={sttMode}
        onSelectSttMode={handleSelectSttMode}
        localSttConfig={localSttConfig}
        onUpdateLocalSttConfig={updateLocalSttConfig}
        onTestLocalStt={handleTestLocalStt}
        localSttTestStatus={localSttTestStatus}
      />
    </div>
  );
}

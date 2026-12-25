export const MAX_TUTOR_SLOTS = 10;

export const TUTOR_IDS = [
  'tutorA',
  'tutorB',
  'tutorC',
  'tutorD',
  'tutorE',
  'tutorF',
  'tutorG',
  'tutorH',
  'tutorI',
  'tutorJ',
] as const;

export type TutorId = (typeof TUTOR_IDS)[number];

export interface TutorProfileMeta {
  displayName: string;
  shortLabel?: string;
  roleTitle: string;
  gender: 'female' | 'male';
  age: number;
  accent?: string;
  tags?: string[];
  greeting?: string;
  published?: boolean;
}

export interface SiteTutorCatalogItem extends TutorProfileMeta {
  id: TutorId;
  avatarUrl?: string;
  hasLivingVideo?: boolean;
  visemeCount?: number;
  updatedAt?: number;
}

export interface SiteTutorCatalog {
  version: number;
  updatedAt: number;
  tutors: SiteTutorCatalogItem[];
}

export type VisemeId =
  | 'V00'
  | 'V01'
  | 'V02'
  | 'V03'
  | 'V04'
  | 'V05'
  | 'V06'
  | 'V07'
  | 'V08'
  | 'V09'
  | 'V10';

export type CoreFrameSlotId = VisemeId | 'BLINK';

export type NaturalVisemeSlotId =
  | 'V02_natural'
  | 'V03_natural'
  | 'V04_natural'
  | 'V05_natural'
  | 'V06_natural'
  | 'V10_natural';

export type FrameSlotId = CoreFrameSlotId | NaturalVisemeSlotId;

export const VISEME_IDS: VisemeId[] = [
  'V00',
  'V01',
  'V02',
  'V03',
  'V04',
  'V05',
  'V06',
  'V07',
  'V08',
  'V09',
  'V10',
];

export const CORE_FRAME_SLOT_IDS: CoreFrameSlotId[] = [...VISEME_IDS, 'BLINK'];

export const NATURAL_KEY_SLOT_IDS: NaturalVisemeSlotId[] = [
  'V02_natural',
  'V03_natural',
  'V04_natural',
  'V05_natural',
  'V06_natural',
  'V10_natural',
];

export const NATURAL_KEY_VISEME_MAP: Partial<Record<VisemeId, NaturalVisemeSlotId>> = {
  V02: 'V02_natural',
  V03: 'V03_natural',
  V04: 'V04_natural',
  V05: 'V05_natural',
  V06: 'V06_natural',
  V10: 'V10_natural',
};

/** 18 total viseme & blink slots: 12 core frames + 6 dedicated natural key frames */
export const FRAME_SLOT_IDS: FrameSlotId[] = [
  ...CORE_FRAME_SLOT_IDS,
  ...NATURAL_KEY_SLOT_IDS,
];

export interface Point2D {
  x: number;
  y: number;
}

/** 6 lip/mouth control points in local ROI coordinates (0..200 x 0..160) */
export interface LipLandmarks {
  leftCorner: Point2D;
  rightCorner: Point2D;
  upperLip: Point2D;
  lowerLip: Point2D;
  philtrum: Point2D;
  chin: Point2D;
}

export interface MouthRoi {
  x: number;
  y: number;
  width: number;
  height: number;
  featherPx: number;
}

export interface FrameSlotAsset {
  id: FrameSlotId;
  imageDataUrl: string | null;
  uploadedAt: number | null;
  fileName?: string;
}

export interface LivingVideoTrackFrame {
  /** Timestamp in milliseconds inside the source video */
  tMs: number;
  /** Rigid alignment shift X (canonical 512px) mapping video frame -> BASE */
  dx: number;
  /** Rigid alignment shift Y (canonical 512px) mapping video frame -> BASE */
  dy: number;
  /** In-plane head roll angle (radians) mapping video frame -> BASE */
  angleRad: number;
  /** Optional uniform scale ratio (videoFace / baseFace); defaults to 1.0 */
  scale?: number;
  /** Rotation pivot X (canonical 512px) */
  pivotX: number;
  /** Rotation pivot Y (canonical 512px) */
  pivotY: number;
  /** Perimeter brightness ratio (base / frame) for seamless lighting matching */
  brightnessGain: number;
}

export interface LivingVideoMeta {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Clamped loop duration used for playback (ms) */
  durationMs: number;
  /** Original full source video duration (ms) */
  sourceDurationMs: number;
  fps: number;
  width: number;
  height: number;
  /** Max tracked head shift across the loop in canonical 512px units */
  maxShiftPx: number;
  /** Max tracked head roll across the loop in degrees */
  maxRollDeg: number;
  /** Detected face scale ratio (videoFace / baseFace) relative to base.png */
  baseScale?: number;
  /** Pre-tracked rigid face motion curve aligned to BASE */
  tracks: LivingVideoTrackFrame[];
  updatedAt: number;
  /** Optional static site asset URL (e.g. /tutors/tutorA/living.mp4) when loaded from website defaults */
  sourceUrl?: string;
}

export type BundleAssetSource = 'site-default' | 'browser-db' | 'empty';

export interface TutorBundle {
  id: TutorId;
  version: number;
  updatedAt: number;
  basePlateDataUrl: string | null;
  basePlateFileName?: string;
  baseLocked: boolean;
  customBasePrompt?: string;
  mouthRoi: MouthRoi;
  lipLandmarks: LipLandmarks;
  frames: Record<FrameSlotId, FrameSlotAsset>;
  /** Optional real-video idle/breathing/blinking loop base stored in IndexedDB or website defaults */
  livingVideo?: LivingVideoMeta | null;
  /** Tracks whether this bundle came from website static defaults or user's browser IndexedDB */
  assetSource?: BundleAssetSource;
  /** True once the user modifies any asset/landmark and persists to browser IndexedDB */
  userModified?: boolean;
  /** Optional admin-customized tutor profile metadata (name, gender, accent, tags, greeting, published) */
  profile?: Partial<TutorProfileMeta>;
}

export type PromptStyle = 'natural' | 'teaching';

export interface VisemeSpec {
  id: FrameSlotId;
  name: string;
  ipa: string;
  examples: string;
  articulation: string;
  flowEditInstruction: string;
  naturalFlowEditInstruction: string;
  exaggerationProne?: boolean;
  isNaturalKeyVariant?: boolean;
  baseVisemeId?: VisemeId;
  naturalReplacementTip?: string;
}

export interface TutorPreset {
  id: TutorId;
  displayName: string;
  shortLabel: string;
  roleTitle: string;
  age: number;
  gender: 'female' | 'male';
  starterPortraitUrl: string;
  basePortraitPrompt: string;
  defaultMouthRoi: MouthRoi;
  defaultLipLandmarks: LipLandmarks;
  demoEyeCenterY: number;
  demoSkinTone: string;
  demoLipTone: string;
  demoLipShadow: string;
}

export interface VisemeSegment {
  startMs: number;
  endMs: number;
  visemeId: VisemeId;
  phoneme: string;
  word: string;
  charIndex: number;
}

export type VisemeWeightMap = Record<VisemeId, number>;

export interface ActiveVisemeWeight {
  id: VisemeId;
  weight: number;
}

export type MouthBlendMode = 'crisp' | 'warp' | 'snap';

export type MotionPreset = 'off' | 'subtle' | 'natural' | 'expressive';

export interface AvatarMotionPose {
  /** Horizontal head/body sway in canonical 512px units */
  offsetX: number;
  /** Vertical breathing + speech-nod offset in canonical 512px units */
  offsetY: number;
  /** Shoulder-pivoted head micro-tilt in degrees */
  rotationDeg: number;
  /** Subtle horizontal chest breathing scale (1.000..1.007) */
  scaleX: number;
  /** Subtle vertical chest breathing scale (1.000..1.014) */
  scaleY: number;
  /** Isolated vertical breath lift for HUD telemetry */
  breathLiftPx: number;
  /** Isolated speech-nod offset for telemetry */
  nodOffsetPx: number;
  /** Smooth 0..1 overscan blend factor so canvas edges never reveal black borders */
  overscanFactor: number;
}

export interface CompositingSettings {
  blendMode: MouthBlendMode;
  /** Responsiveness of EMA smoothing (0.40 = smooth glide, 0.95 = instant crisp snap) */
  crispness: number;
  /** Piecewise-affine mesh warp strength (0..1, active in 'warp' mode) */
  warpStrength: number;
}

export type TtsVoiceMode = 'browser' | 'local';

export type LlmProviderType = 'openai-compatible' | 'gemini';

export interface LlmModelConfig {
  providerType: LlmProviderType;
  baseUrl: string;
  chatPath: string;
  modelName: string;
  apiKey: string;
  temperature: number;
}

export interface BrowserTtsSyncCalibration {
  /** Acoustic onset delay (ms) between SpeechSynthesis start and audible output; positive delays mouth start */
  startDelayMs: number;
  /** Tempo scale = expectedTimelineMs / measuredSpeechDurationMs (e.g. 0.80 slows mouth to match slower voice) */
  tempoScale: number;
  /** Whether the calibrated voice emitted SpeechSynthesis onboundary word events */
  boundarySupported: boolean;
  /** How this calibration was obtained */
  method: 'none' | 'mic' | 'system-audio' | 'manual';
  /** Measured acoustic speech duration (ms) of calibration phrase */
  measuredSpeechMs?: number;
  /** Timestamp (ms) when calibration was saved */
  calibratedAt?: number;
  /** Voice name that was calibrated */
  calibratedVoiceName?: string;
}

export interface BrowserTtsConfig {
  /** Selected SpeechSynthesisVoice.voiceURI for Tutor A (empty = auto-pick best English female voice) */
  voiceUriTutorA: string;
  /** Selected SpeechSynthesisVoice.voiceURI for Tutor B (empty = auto-pick best English male voice) */
  voiceUriTutorB: string;
  /** Pitch multiplier (0.5..1.5, default 1.0) */
  pitch: number;
  /** Volume level (0..1, default 1.0) */
  volume: number;
  /** Persisted acoustic lip-sync calibration for Browser Built-in TTS */
  syncCalibration: BrowserTtsSyncCalibration;
}

export type LocalTtsRoutingMode = 'auto' | 'direct' | 'proxy';

export interface LocalTtsConfig {
  baseUrl: string;
  speechPath: string;
  voicesPath: string;
  model: string;
  voiceTutorA: string;
  voiceTutorB: string;
  responseFormat: 'wav' | 'mp3';
  routingMode: LocalTtsRoutingMode;
  sendSpeedParam: boolean;
}

export type SttMode = 'browser' | 'local';

export type LocalSttRoutingMode = 'auto' | 'direct' | 'proxy';

export interface LocalSttConfig {
  /** Base URL of local OpenAI-compatible STT server (e.g. http://127.0.0.1:8000) */
  baseUrl: string;
  /** Standard OpenAI transcription endpoint path (default: /v1/audio/transcriptions) */
  transcriptionPath: string;
  /** Model ID: defaults to SenseVoiceSmall; GPU users can set faster-whisper models */
  model: string;
  /** Language hint: 'auto' for mixed Chinese+English, or 'en' / 'zh' */
  language: 'auto' | 'en' | 'zh';
  /** Optional API key if endpoint requires Bearer auth */
  apiKey: string;
  /** Routing mode: auto | direct | proxy */
  routingMode: LocalSttRoutingMode;
}

export type HandsFreePausePreset = 'fast' | 'standard' | 'relaxed';

export interface RuntimeHudState {
  fps: number;
  audioClockMs: number;
  durationMs: number;
  isPlaying: boolean;
  engineMode: 'uploaded' | 'demo' | 'hybrid';
  audioSource: 'browser-tts' | 'local-tts' | 'idle';
  isBlinking: boolean;
  breathingOffsetPx: number;
  rotationDeg: number;
  activeVisemes: ActiveVisemeWeight[];
  currentWord: string;
  currentPhoneme: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'tutor';
  text: string;
  timestamp: number;
  tutorId?: TutorId;
  audioBase64?: string;
  audioMimeType?: string;
  audioSourceMode?: TtsVoiceMode;
  focusTag?: string;
}

export interface PronunciationDrill {
  id: string;
  title: string;
  targetIpa: string;
  targetVisemes: VisemeId[];
  phrase: string;
  tip: string;
}

export type VideoSlotId = 'BASE' | FrameSlotId;

export type VideoMatchConfidence = 'high' | 'medium' | 'low';

export interface VideoSlotSelection {
  slotId: VideoSlotId;
  timestampMs: number;
  matchedWord: string;
  matchedPhoneme: string;
  confidence: VideoMatchConfidence;
  reason: string;
}

export interface VideoAnalysisResponse {
  transcript: string;
  durationMs: number;
  selections: VideoSlotSelection[];
}

export interface ExtractedVideoFrame extends VideoSlotSelection {
  imageDataUrl: string;
  included: boolean;
}

export interface StudyTargetWord {
  id: string;
  word: string;
  chunk: string;
  definition: string;
  used: boolean;
}

export type StudyQuestionType = 'yes_no' | 'open';

export interface StudyQuestion {
  id: string;
  type: StudyQuestionType;
  prompt: string;
  targetWords: string[];
}

export interface StudyLessonPlan {
  id: string;
  fileName: string;
  createdAt: number;
  topic: string;
  target_words: StudyTargetWord[];
  micro_script: string;
  questions: StudyQuestion[];
}

export type PracticeStage = 'blind' | 'shadow' | 'freestyle';

export interface PracticeMessage {
  id: string;
  role: 'user' | 'tutor';
  text: string;
  recast?: string;
  timestamp: number;
  tutorId?: TutorId;
  audioBase64?: string;
  audioMimeType?: string;
  audioSourceMode?: TtsVoiceMode;
  questionLabel?: string;
}



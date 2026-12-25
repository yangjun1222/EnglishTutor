import type {
  BrowserTtsConfig,
  BrowserTtsSyncCalibration,
  LlmModelConfig,
  LocalSttConfig,
  LocalTtsConfig,
  SttMode,
  TtsVoiceMode,
} from '../types/tutor';

export const TTS_VOICE_MODE_KEY = 'digital-human-tutor-voice-mode-v1';
export const LLM_CONFIG_KEY = 'digital-human-tutor-llm-config-v1';
export const BROWSER_TTS_CONFIG_KEY = 'digital-human-tutor-browser-tts-v1';
export const LOCAL_TTS_CONFIG_KEY = 'digital-human-tutor-local-tts-v1';
export const STT_MODE_KEY = 'digital-human-tutor-stt-mode-v1';
export const LOCAL_STT_CONFIG_KEY = 'digital-human-tutor-local-stt-v1';

export const DEFAULT_LLM_CONFIG: LlmModelConfig = {
  providerType: 'openai-compatible',
  baseUrl: '',
  chatPath: '/chat/completions',
  modelName: '',
  apiKey: '',
  temperature: 0.6,
};

export const DEFAULT_BROWSER_TTS_SYNC_CALIBRATION: BrowserTtsSyncCalibration = {
  startDelayMs: 0,
  tempoScale: 1.0,
  boundarySupported: false,
  method: 'none',
};

export const DEFAULT_BROWSER_TTS_CONFIG: BrowserTtsConfig = {
  voiceUriTutorA: '',
  voiceUriTutorB: '',
  pitch: 1.0,
  volume: 1.0,
  syncCalibration: DEFAULT_BROWSER_TTS_SYNC_CALIBRATION,
};

export const DEFAULT_LOCAL_TTS_CONFIG: LocalTtsConfig = {
  baseUrl: 'http://127.0.0.1:8880',
  speechPath: '/v1/audio/speech',
  voicesPath: '/v1/audio/voices',
  model: 'kokoro',
  voiceTutorA: 'af_heart',
  voiceTutorB: 'am_michael',
  responseFormat: 'wav',
  routingMode: 'auto',
  sendSpeedParam: false,
};

export const DEFAULT_LOCAL_STT_CONFIG: LocalSttConfig = {
  baseUrl: 'http://127.0.0.1:8000',
  transcriptionPath: '/v1/audio/transcriptions',
  model: 'SenseVoiceSmall',
  language: 'auto',
  apiKey: '',
  routingMode: 'auto',
};

export function loadSavedVoiceMode(): TtsVoiceMode {
  try {
    const raw = localStorage.getItem(TTS_VOICE_MODE_KEY);
    if (raw === 'local') return 'local';
    if (raw === 'browser' || raw === 'network' || raw === 'gemini') return 'browser';
  } catch {
    // Ignore storage error
  }
  return 'browser';
}

export function saveVoiceMode(mode: TtsVoiceMode): void {
  try {
    localStorage.setItem(TTS_VOICE_MODE_KEY, mode);
  } catch {
    // Ignore storage error
  }
}

export function loadSavedLlmConfig(): LlmModelConfig {
  try {
    const raw = localStorage.getItem(LLM_CONFIG_KEY);
    if (!raw) return DEFAULT_LLM_CONFIG;
    const parsed = JSON.parse(raw) as Partial<LlmModelConfig>;
    return {
      providerType: parsed.providerType === 'gemini' ? 'gemini' : 'openai-compatible',
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl.trim() : '',
      chatPath:
        typeof parsed.chatPath === 'string' && parsed.chatPath.trim()
          ? parsed.chatPath.trim()
          : DEFAULT_LLM_CONFIG.chatPath,
      modelName: typeof parsed.modelName === 'string' ? parsed.modelName.trim() : '',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      temperature:
        typeof parsed.temperature === 'number' && Number.isFinite(parsed.temperature)
          ? Math.max(0, Math.min(2, parsed.temperature))
          : DEFAULT_LLM_CONFIG.temperature,
    };
  } catch {
    return DEFAULT_LLM_CONFIG;
  }
}

export function saveLlmConfig(config: LlmModelConfig): void {
  try {
    localStorage.setItem(LLM_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage error
  }
}

export function loadSavedBrowserTtsConfig(): BrowserTtsConfig {
  try {
    const raw = localStorage.getItem(BROWSER_TTS_CONFIG_KEY);
    if (!raw) return DEFAULT_BROWSER_TTS_CONFIG;
    const parsed = JSON.parse(raw) as Partial<BrowserTtsConfig>;
    return {
      voiceUriTutorA:
        typeof parsed.voiceUriTutorA === 'string' ? parsed.voiceUriTutorA.trim() : '',
      voiceUriTutorB:
        typeof parsed.voiceUriTutorB === 'string' ? parsed.voiceUriTutorB.trim() : '',
      pitch:
        typeof parsed.pitch === 'number' && Number.isFinite(parsed.pitch)
          ? Math.max(0.5, Math.min(1.5, parsed.pitch))
          : DEFAULT_BROWSER_TTS_CONFIG.pitch,
      volume:
        typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
          ? Math.max(0, Math.min(1, parsed.volume))
          : DEFAULT_BROWSER_TTS_CONFIG.volume,
      syncCalibration: (() => {
        const rawCal = parsed.syncCalibration;
        if (!rawCal || typeof rawCal !== 'object') {
          return DEFAULT_BROWSER_TTS_SYNC_CALIBRATION;
        }
        const startDelayMs =
          typeof rawCal.startDelayMs === 'number' && Number.isFinite(rawCal.startDelayMs)
            ? Math.round(Math.max(-400, Math.min(1500, rawCal.startDelayMs)))
            : DEFAULT_BROWSER_TTS_SYNC_CALIBRATION.startDelayMs;
        const tempoScale =
          typeof rawCal.tempoScale === 'number' && Number.isFinite(rawCal.tempoScale)
            ? Math.round(Math.max(0.45, Math.min(1.5, rawCal.tempoScale)) * 100) / 100
            : DEFAULT_BROWSER_TTS_SYNC_CALIBRATION.tempoScale;
        const method =
          rawCal.method === 'mic' ||
          rawCal.method === 'system-audio' ||
          rawCal.method === 'manual' ||
          rawCal.method === 'none'
            ? rawCal.method
            : 'none';
        return {
          startDelayMs,
          tempoScale,
          boundarySupported: Boolean(rawCal.boundarySupported),
          method,
          measuredSpeechMs:
            typeof rawCal.measuredSpeechMs === 'number' && Number.isFinite(rawCal.measuredSpeechMs)
              ? Math.round(rawCal.measuredSpeechMs)
              : undefined,
          calibratedAt:
            typeof rawCal.calibratedAt === 'number' && Number.isFinite(rawCal.calibratedAt)
              ? rawCal.calibratedAt
              : undefined,
          calibratedVoiceName:
            typeof rawCal.calibratedVoiceName === 'string' && rawCal.calibratedVoiceName.trim()
              ? rawCal.calibratedVoiceName.trim()
              : undefined,
        };
      })(),
    };
  } catch {
    return DEFAULT_BROWSER_TTS_CONFIG;
  }
}

export function saveBrowserTtsConfig(config: BrowserTtsConfig): void {
  try {
    localStorage.setItem(BROWSER_TTS_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage error
  }
}

export function isBrowserTtsSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function loadSavedLocalTtsConfig(): LocalTtsConfig {
  try {
    const raw = localStorage.getItem(LOCAL_TTS_CONFIG_KEY);
    if (!raw) return DEFAULT_LOCAL_TTS_CONFIG;
    const parsed = JSON.parse(raw) as Partial<LocalTtsConfig>;
    return {
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
          ? parsed.baseUrl.trim()
          : DEFAULT_LOCAL_TTS_CONFIG.baseUrl,
      speechPath:
        typeof parsed.speechPath === 'string' && parsed.speechPath.trim()
          ? parsed.speechPath.trim()
          : DEFAULT_LOCAL_TTS_CONFIG.speechPath,
      voicesPath:
        typeof parsed.voicesPath === 'string' && parsed.voicesPath.trim()
          ? parsed.voicesPath.trim()
          : DEFAULT_LOCAL_TTS_CONFIG.voicesPath,
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model.trim()
          : DEFAULT_LOCAL_TTS_CONFIG.model,
      voiceTutorA:
        typeof parsed.voiceTutorA === 'string' && parsed.voiceTutorA.trim()
          ? parsed.voiceTutorA.trim()
          : DEFAULT_LOCAL_TTS_CONFIG.voiceTutorA,
      voiceTutorB:
        typeof parsed.voiceTutorB === 'string' && parsed.voiceTutorB.trim()
          ? parsed.voiceTutorB.trim()
          : DEFAULT_LOCAL_TTS_CONFIG.voiceTutorB,
      responseFormat: parsed.responseFormat === 'mp3' ? 'mp3' : 'wav',
      routingMode:
        parsed.routingMode === 'direct' ||
        parsed.routingMode === 'proxy' ||
        parsed.routingMode === 'auto'
          ? parsed.routingMode
          : 'auto',
      sendSpeedParam: Boolean(parsed.sendSpeedParam),
    };
  } catch {
    return DEFAULT_LOCAL_TTS_CONFIG;
  }
}

export function saveLocalTtsConfig(config: LocalTtsConfig): void {
  try {
    localStorage.setItem(LOCAL_TTS_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage error
  }
}

export function isLlmConfigured(cfg: LlmModelConfig): boolean {
  return Boolean(cfg.baseUrl.trim() && cfg.modelName.trim());
}

export function joinApiEndpointUrl(baseUrl: string, path: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  if (!cleanBase) return path.trim();
  const cleanPath = path.trim().startsWith('/') ? path.trim() : `/${path.trim()}`;
  if (cleanBase.endsWith(cleanPath)) return cleanBase;
  if (cleanBase.endsWith('/v1') && cleanPath.startsWith('/v1/')) {
    return `${cleanBase}${cleanPath.slice(3)}`;
  }
  return `${cleanBase}${cleanPath}`;
}

export function loadSavedSttMode(): SttMode {
  try {
    const raw = localStorage.getItem(STT_MODE_KEY);
    if (raw === 'local') return 'local';
  } catch {
    // Ignore storage error
  }
  return 'browser';
}

export function saveSttMode(mode: SttMode): void {
  try {
    localStorage.setItem(STT_MODE_KEY, mode);
  } catch {
    // Ignore storage error
  }
}

export function loadSavedLocalSttConfig(): LocalSttConfig {
  try {
    const raw = localStorage.getItem(LOCAL_STT_CONFIG_KEY);
    if (!raw) return DEFAULT_LOCAL_STT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<LocalSttConfig>;
    return {
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
          ? parsed.baseUrl.trim()
          : DEFAULT_LOCAL_STT_CONFIG.baseUrl,
      transcriptionPath:
        typeof parsed.transcriptionPath === 'string' && parsed.transcriptionPath.trim()
          ? parsed.transcriptionPath.trim()
          : DEFAULT_LOCAL_STT_CONFIG.transcriptionPath,
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model.trim()
          : DEFAULT_LOCAL_STT_CONFIG.model,
      language:
        parsed.language === 'en' || parsed.language === 'zh' || parsed.language === 'auto'
          ? parsed.language
          : 'auto',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      routingMode:
        parsed.routingMode === 'direct' ||
        parsed.routingMode === 'proxy' ||
        parsed.routingMode === 'auto'
          ? parsed.routingMode
          : 'auto',
    };
  } catch {
    return DEFAULT_LOCAL_STT_CONFIG;
  }
}

export function saveLocalSttConfig(config: LocalSttConfig): void {
  try {
    localStorage.setItem(LOCAL_STT_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage error
  }
}

import {TUTOR_PRESETS} from '../data/tutorPresets';
import React, {useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Activity,
  Loader2,
  Mic,
  MonitorSpeaker,
  RefreshCw,
  RotateCcw,
  Server,
  Volume2,
  X,
} from 'lucide-react';
import {
  BrowserTtsConfig,
  LlmModelConfig,
  LlmProviderType,
  LocalTtsConfig,
  LocalTtsRoutingMode,
  TtsVoiceMode,
  TutorId,
} from '../types/tutor';
import {
  DEFAULT_BROWSER_TTS_CONFIG,
  DEFAULT_BROWSER_TTS_SYNC_CALIBRATION,
  DEFAULT_LLM_CONFIG,
  DEFAULT_LOCAL_TTS_CONFIG,
  isBrowserTtsSupported,
  isLlmConfigured,
  joinApiEndpointUrl,
} from '../storage/modelConfigStorage';
import {pickBrowserVoiceForTutor} from '../engine/audioClock';
import {
  BrowserTtsCalibrationCaptureMethod,
  BrowserTtsCalibrationProgress,
  runBrowserTtsSyncCalibration,
} from '../engine/browserTtsCalibrator';
import {useLanguage} from '../i18n/LanguageContext';

export type ModelDrawerSection = 'llm' | 'browser' | 'local';

export interface AsyncTestStatus {
  state: 'idle' | 'testing' | 'ok' | 'error';
  message: string;
  latencyMs?: number;
}

interface ModelConfigDrawerProps {
  open: boolean;
  onClose: () => void;
  focusSection: ModelDrawerSection | null;
  activeTutorId: TutorId;
  ttsVoiceMode: TtsVoiceMode;
  onSelectVoiceMode: (mode: TtsVoiceMode) => void;
  speechRate: number;
  // LLM config
  llmConfig: LlmModelConfig;
  onUpdateLlmConfig: (patch: Partial<LlmModelConfig>) => void;
  onTestLlm: () => Promise<void>;
  llmTestStatus: AsyncTestStatus;
  // Browser TTS config
  browserTtsConfig: BrowserTtsConfig;
  onUpdateBrowserTtsConfig: (patch: Partial<BrowserTtsConfig>) => void;
  onTestBrowserTts: () => Promise<void>;
  browserTtsTestStatus: AsyncTestStatus;
  // Local TTS config
  localTtsConfig: LocalTtsConfig;
  onUpdateLocalTtsConfig: (patch: Partial<LocalTtsConfig>) => void;
  onTestLocalTts: () => Promise<void>;
  localTtsTestStatus: AsyncTestStatus;
  discoveredLocalVoices: string[];
}

export function ModelConfigDrawer({
  open,
  onClose,
  focusSection,
  activeTutorId,
  ttsVoiceMode,
  onSelectVoiceMode,
  speechRate,
  llmConfig,
  onUpdateLlmConfig,
  onTestLlm,
  llmTestStatus,
  browserTtsConfig,
  onUpdateBrowserTtsConfig,
  onTestBrowserTts,
  browserTtsTestStatus,
  localTtsConfig,
  onUpdateLocalTtsConfig,
  onTestLocalTts,
  localTtsTestStatus,
  discoveredLocalVoices,
}: ModelConfigDrawerProps) {
  const {bi} = useLanguage();
  const [activeTab, setActiveTab] = useState<'all' | ModelDrawerSection>('all');
  const [expanded, setExpanded] = useState<Record<ModelDrawerSection, boolean>>({
    llm: true,
    browser: true,
    local: true,
  });
  const [showLlmKey, setShowLlmKey] = useState(false);
  const [showLocalTtsContract, setShowLocalTtsContract] = useState(false);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [calMethod, setCalMethod] = useState<BrowserTtsCalibrationCaptureMethod>('mic');
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [calProgress, setCalProgress] = useState<BrowserTtsCalibrationProgress | null>(null);
  const [calError, setCalError] = useState<string | null>(null);
  const calAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      calAbortRef.current?.abort();
      calAbortRef.current = null;
    };
  }, []);

  const handleRunBrowserSyncCalibration = async () => {
    if (isCalibrating) {
      calAbortRef.current?.abort();
      calAbortRef.current = null;
      setIsCalibrating(false);
      setCalProgress(null);
      return;
    }
    setCalError(null);
    setIsCalibrating(true);
    const controller = new AbortController();
    calAbortRef.current = controller;
    try {
      const result = await runBrowserTtsSyncCalibration({
        method: calMethod,
        tutorId: activeTutorId,
        browserTtsConfig,
        signal: controller.signal,
        onProgress: (p) => setCalProgress(p),
      });
      onUpdateBrowserTtsConfig({syncCalibration: result});
      setCalProgress(null);
    } catch (err) {
      if (!controller.signal.aborted) {
        setCalError(
          err instanceof Error
            ? err.message
            : bi('Calibration failed. Please try again.', '校准失败，请重试。')
        );
      }
      setCalProgress(null);
    } finally {
      if (calAbortRef.current === controller) {
        calAbortRef.current = null;
      }
      setIsCalibrating(false);
    }
  };

  const llmRef = useRef<HTMLDivElement | null>(null);
  const browserRef = useRef<HTMLDivElement | null>(null);
  const localRef = useRef<HTMLDivElement | null>(null);

  const refreshBrowserVoices = () => {
    if (!isBrowserTtsSupported()) {
      setBrowserVoices([]);
      return;
    }
    const list = window.speechSynthesis.getVoices();
    const sorted = [...list].sort((a, b) => {
      const aEn = /^en([-_]|$)/i.test(a.lang) ? 0 : 1;
      const bEn = /^en([-_]|$)/i.test(b.lang) ? 0 : 1;
      if (aEn !== bEn) return aEn - bEn;
      return a.name.localeCompare(b.name);
    });
    setBrowserVoices(sorted);
  };

  useEffect(() => {
    if (!open || !isBrowserTtsSupported()) return;
    refreshBrowserVoices();
    const synth = window.speechSynthesis;
    const onVoicesChanged = () => refreshBrowserVoices();
    synth.addEventListener?.('voiceschanged', onVoicesChanged);
    return () => {
      synth.removeEventListener?.('voiceschanged', onVoicesChanged);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !focusSection) return;
    setActiveTab('all');
    setExpanded((prev) => ({...prev, [focusSection]: true}));
    const targetMap = {
      llm: llmRef,
      browser: browserRef,
      local: localRef,
    };
    const timer = window.setTimeout(() => {
      targetMap[focusSection].current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, focusSection]);

  if (!open) return null;

  const llmReady = isLlmConfigured(llmConfig);
  const browserTtsReady = isBrowserTtsSupported();
  const englishBrowserVoices = browserVoices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  const autoTutorAVoice = pickBrowserVoiceForTutor(browserVoices, 'tutorA');
  const autoTutorBVoice = pickBrowserVoiceForTutor(browserVoices, 'tutorB');

  const showSection = (sec: ModelDrawerSection) =>
    activeTab === 'all' || activeTab === sec;

  const toggleExpand = (sec: ModelDrawerSection) =>
    setExpanded((prev) => ({...prev, [sec]: !prev[sec]}));

  return (
    <>
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 top-16 z-40 bg-black/55 backdrop-blur-[1px]"
      />

      {/* Dedicated Model & Voice Configuration Drawer */}
      <aside
        aria-label={bi(
          'Model & Voice Configuration Drawer',
          '大模型与语音模型配置抽屉'
        )}
        className="fixed top-16 bottom-0 left-0 z-50 w-[440px] max-w-[95vw] bg-[#101723] border-r border-[#233045] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#1B2536] flex items-center justify-between gap-2 shrink-0 bg-[#131A26]">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#E8EEF7] font-display">
              <BrainCircuit className="w-4 h-4 text-[#0EA5E9] shrink-0" />
              <span className="truncate">
                {bi('Models & Voice Configuration', '大模型与语音模型配置')}
              </span>
            </div>
            <div className="text-[11px] font-mono text-[#6C7C94] mt-0.5 truncate">
              {llmReady
                ? `LLM: ${llmConfig.modelName}`
                : bi('LLM: Not configured', 'LLM: 未配置')}
              {' · '}
              {ttsVoiceMode === 'local'
                ? bi('Voice: Local TTS', '语音: 本地 TTS')
                : bi('Voice: Browser TTS', '语音: 浏览器 TTS')}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={bi('Close model configuration drawer', '关闭配置抽屉')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7] text-xs transition-colors shrink-0 whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            <span>{bi('Close', '收起')}</span>
          </button>
        </div>

        {/* Section Filter Bar */}
        <div className="px-4 py-2.5 border-b border-[#1B2536] bg-[#0E141F] shrink-0">
          <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-[#0B0F17] border border-[#233045]">
            {(
              [
                {id: 'all', label: bi('All (3)', '全部')},
                {id: 'llm', label: bi('LLM', 'LLM 大模型')},
                {id: 'browser', label: bi('Browser TTS', '浏览器 TTS')},
                {id: 'local', label: bi('Local TTS', '本地 TTS')},
              ] as Array<{id: 'all' | ModelDrawerSection; label: string}>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id !== 'all') {
                    setExpanded((prev) => ({...prev, [tab.id]: true}));
                  }
                }}
                className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap text-center ${
                  activeTab === tab.id
                    ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                    : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {/* 1. BACKGROUND LLM MODEL CONFIGURATION */}
          {showSection('llm') && (
            <div
              ref={llmRef}
              className="rounded-xl bg-[#131A26] border border-[#233045] p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => toggleExpand('llm')}
                  className="flex items-center gap-2 text-left min-w-0 group"
                >
                  <BrainCircuit className="w-4 h-4 text-[#0EA5E9] shrink-0" />
                  <span className="text-xs font-semibold text-[#E8EEF7] group-hover:text-[#38BDF8] transition-colors truncate">
                    {bi('Backend LLM Configuration', '后台 LLM 大模型配置')}
                  </span>
                  {activeTab === 'all' &&
                    (expanded.llm ? (
                      <ChevronUp className="w-3.5 h-3.5 text-[#6C7C94] shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-[#6C7C94] shrink-0" />
                    ))}
                </button>

                <span
                  className={`text-[10px] font-mono whitespace-nowrap shrink-0 ${
                    llmReady ? 'text-[#34D399]' : 'text-[#F59E0B]'
                  }`}
                >
                  {llmReady
                    ? bi('Configured', '已配置')
                    : bi('Required', '需先配置')}
                </span>
              </div>

              {(activeTab !== 'all' || expanded.llm) && (
                <div className="space-y-3 text-[11px] pt-1 border-t border-[#1B2536]">
                  <p className="text-[11px] text-[#98A8BF] leading-relaxed">
                    {bi(
                      'Used for Tutor Chat, .md lesson prep, and Stage 3 free practice replies (microphone STT uses your browser’s built-in Web Speech API). No default model is preset—enter your own endpoint URL and model name.',
                      '用于英语自由对话、.md 教案生成与 Stage 3 对练反馈（麦克风语音识别统一使用浏览器自带 Web Speech API，无需外部 STT）。系统不默认绑定 Gemini，请自行填写模型 URL 与模型名称（或点击下方快捷模板填入）。'
                    )}
                  </p>

                  {/* Optional Quick Templates */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-[#6C7C94]">
                      <span>{bi('Quick Fill Templates:', '快捷模板（按需点击填入）：')}</span>
                      <button
                        type="button"
                        onClick={() => onUpdateLlmConfig(DEFAULT_LLM_CONFIG)}
                        className="text-[#98A8BF] hover:text-[#E8EEF7] underline"
                      >
                        {bi('Clear', '清空')}
                      </button>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateLlmConfig({
                            providerType: 'openai-compatible',
                            baseUrl: 'https://api.openai.com/v1',
                            chatPath: '/chat/completions',
                            modelName: 'gpt-4o-mini',
                          })
                        }
                        className="px-1.5 py-1 rounded bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[10px] text-[#CBD5E1] whitespace-nowrap"
                      >
                        OpenAI
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateLlmConfig({
                            providerType: 'openai-compatible',
                            baseUrl: 'https://api.deepseek.com/v1',
                            chatPath: '/chat/completions',
                            modelName: 'deepseek-chat',
                          })
                        }
                        className="px-1.5 py-1 rounded bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[10px] text-[#CBD5E1] whitespace-nowrap"
                      >
                        DeepSeek
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateLlmConfig({
                            providerType: 'openai-compatible',
                            baseUrl: 'http://127.0.0.1:11434/v1',
                            chatPath: '/chat/completions',
                            modelName: 'qwen2.5:7b',
                          })
                        }
                        className="px-1.5 py-1 rounded bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[10px] text-[#CBD5E1] whitespace-nowrap"
                      >
                        Ollama
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateLlmConfig({
                            providerType: 'gemini',
                            baseUrl: 'https://generativelanguage.googleapis.com',
                            modelName: 'gemini-2.5-flash',
                          })
                        }
                        className="px-1.5 py-1 rounded bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[10px] text-[#CBD5E1] whitespace-nowrap"
                      >
                        Gemini
                      </button>
                    </div>
                  </div>

                  {/* Provider Protocol */}
                  <div className="space-y-1">
                    <span className="text-[#98A8BF] block">
                      {bi('API Protocol', '接口协议')}
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-[#0B0F17] border border-[#233045]">
                      {(
                        [
                          {
                            id: 'openai-compatible',
                            label: bi('OpenAI Compatible', 'OpenAI 兼容格式'),
                          },
                          {
                            id: 'gemini',
                            label: bi('Gemini REST API', 'Gemini 原生协议'),
                          },
                        ] as Array<{id: LlmProviderType; label: string}>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateLlmConfig({providerType: opt.id})}
                          className={`py-1.5 px-2 text-[10px] rounded transition-colors whitespace-nowrap ${
                            llmConfig.providerType === opt.id
                              ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                              : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Model URL */}
                  <label className="space-y-1 block">
                    <span className="text-[#98A8BF] block">
                      {bi('Model URL (Base URL)', '模型 URL（接口地址）')}
                    </span>
                    <input
                      type="url"
                      value={llmConfig.baseUrl}
                      onChange={(e) => onUpdateLlmConfig({baseUrl: e.target.value})}
                      placeholder={
                        llmConfig.providerType === 'gemini'
                          ? 'https://generativelanguage.googleapis.com'
                          : 'https://api.openai.com/v1  或  http://127.0.0.1:11434/v1'
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#0EA5E9] focus:outline-none text-xs font-mono text-[#E8EEF7]"
                    />
                  </label>

                  {/* Model Name & Chat Path */}
                  <div
                    className={`grid gap-2 ${
                      llmConfig.providerType === 'openai-compatible'
                        ? 'grid-cols-2'
                        : 'grid-cols-1'
                    }`}
                  >
                    <label className="space-y-1 block">
                      <span className="text-[#98A8BF] block">
                        {bi('Model Name', '模型名称')}
                      </span>
                      <input
                        type="text"
                        value={llmConfig.modelName}
                        onChange={(e) => onUpdateLlmConfig({modelName: e.target.value})}
                        placeholder={
                          llmConfig.providerType === 'gemini'
                            ? 'gemini-2.5-flash'
                            : 'gpt-4o-mini / deepseek-chat'
                        }
                        className="w-full h-8 px-2.5 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#0EA5E9] focus:outline-none text-[11px] font-mono text-[#E8EEF7]"
                      />
                    </label>

                    {llmConfig.providerType === 'openai-compatible' && (
                      <label className="space-y-1 block">
                        <span className="text-[#98A8BF] block">
                          {bi('Chat Path', '对话路径')}
                        </span>
                        <input
                          type="text"
                          value={llmConfig.chatPath}
                          onChange={(e) => onUpdateLlmConfig({chatPath: e.target.value})}
                          placeholder="/chat/completions"
                          className="w-full h-8 px-2.5 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#0EA5E9] focus:outline-none text-[11px] font-mono text-[#E8EEF7]"
                        />
                      </label>
                    )}
                  </div>

                  {/* API Key */}
                  <label className="space-y-1 block">
                    <span className="text-[#98A8BF] block">
                      {bi('API Key (Optional for Ollama / local)', 'API Key（本地模型可留空）')}
                    </span>
                    <div className="relative">
                      <input
                        type={showLlmKey ? 'text' : 'password'}
                        value={llmConfig.apiKey}
                        onChange={(e) => onUpdateLlmConfig({apiKey: e.target.value})}
                        placeholder="sk-..."
                        autoComplete="off"
                        className="w-full h-8 pl-2.5 pr-9 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#0EA5E9] focus:outline-none text-[11px] font-mono text-[#E8EEF7]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLlmKey((v) => !v)}
                        aria-label={bi('Toggle API Key visibility', '显示或隐藏 API Key')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6C7C94] hover:text-[#E8EEF7]"
                      >
                        {showLlmKey ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </label>

                  {/* Endpoint Preview */}
                  {llmConfig.baseUrl.trim() && (
                    <div className="rounded-md bg-[#0B0F17] border border-[#1B2536] px-2.5 py-1.5 text-[10px] font-mono text-[#98A8BF] break-all">
                      <span className="text-[#38BDF8]">POST</span>{' '}
                      {llmConfig.providerType === 'gemini'
                        ? `${llmConfig.baseUrl.trim().replace(/\/+$/, '')}/v1beta/models/${llmConfig.modelName || '<model>'}:generateContent`
                        : joinApiEndpointUrl(llmConfig.baseUrl, llmConfig.chatPath)}
                    </div>
                  )}

                  {/* Test LLM Connection */}
                  <button
                    type="button"
                    onClick={() => void onTestLlm()}
                    disabled={llmTestStatus.state === 'testing'}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0EA5E9]/15 hover:bg-[#0EA5E9]/25 border border-[#0EA5E9]/45 text-[#38BDF8] text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {llmTestStatus.state === 'testing' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {llmTestStatus.state === 'testing'
                      ? bi('Testing LLM Endpoint...', '正在测试 LLM 接口...')
                      : bi('Test LLM Connection', '测试 LLM 连接')}
                  </button>

                  {llmTestStatus.state !== 'idle' && (
                    <div
                      className={`px-2.5 py-2 rounded-md border text-[10px] leading-relaxed flex items-start gap-1.5 ${
                        llmTestStatus.state === 'ok'
                          ? 'bg-[#10B981]/10 border-[#10B981]/35 text-[#6EE7B7]'
                          : llmTestStatus.state === 'error'
                            ? 'bg-[#EF4444]/10 border-[#EF4444]/35 text-[#FCA5A5]'
                            : 'bg-[#0EA5E9]/10 border-[#0EA5E9]/35 text-[#7DD3FC]'
                      }`}
                    >
                      {llmTestStatus.state === 'ok' && (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      {llmTestStatus.state === 'error' && (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <span className="break-words">{llmTestStatus.message}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 2. NETWORK TTS VOICE MODEL CONFIGURATION */}
          {/* 2. BROWSER BUILT-IN TTS SETTINGS (Web Speech API) */}
          {showSection('browser') && (
            <div
              ref={browserRef}
              className="rounded-xl bg-[#131A26] border border-[#233045] p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => toggleExpand('browser')}
                  className="flex items-center gap-2 text-left min-w-0 group"
                >
                  <Volume2 className="w-4 h-4 text-[#38BDF8] shrink-0" />
                  <span className="text-xs font-semibold text-[#E8EEF7] group-hover:text-[#38BDF8] transition-colors truncate">
                    {bi('Browser Built-in TTS Settings', '浏览器自带 TTS 语音配置')}
                  </span>
                  {activeTab === 'all' &&
                    (expanded.browser ? (
                      <ChevronUp className="w-3.5 h-3.5 text-[#6C7C94] shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-[#6C7C94] shrink-0" />
                    ))}
                </button>

                {ttsVoiceMode === 'browser' ? (
                  <span className="text-[10px] font-mono text-[#38BDF8] whitespace-nowrap shrink-0">
                    {bi('Active', '当前启用')}
                    {!browserTtsReady ? ` · ${bi('Unsupported', '不支持')}` : ''}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectVoiceMode('browser')}
                    className="text-[10px] font-mono text-[#38BDF8] hover:underline whitespace-nowrap shrink-0"
                  >
                    {bi('Use Browser TTS', '切换启用')}
                  </button>
                )}
              </div>

              {(activeTab !== 'all' || expanded.browser) && (
                <div className="space-y-3 text-[11px] pt-1 border-t border-[#1B2536]">
                  <p className="text-[11px] text-[#98A8BF] leading-relaxed">
                    {bi(
                      'Uses your browser’s built-in Web Speech API (zero setup, zero API key). You can keep Auto voice matching or pick specific system voices for Claire and David.',
                      '直接调用浏览器内置语音合成（Web Speech API），零配置、免 API Key；支持自动匹配英文男女声或手动指定系统音色。'
                    )}
                  </p>

                  {/* Browser recommendation & latency notice */}
                  <div className="px-2.5 py-2 rounded-lg bg-[#0EA5E9]/10 border border-[#0EA5E9]/30 text-[10px] text-[#BAE6FD] leading-relaxed">
                    {bi(
                      'Tip: Browser TTS startup latency and speaking pace depend on each browser’s speech engine. Microsoft Edge is strongly recommended for the best built-in neural English voices — run Sync Calibration below after picking your voice.',
                      '提示：浏览器 TTS 的起播延时与实际语速取决于具体浏览器的语音实现方式。本应用推荐使用微软 Edge 浏览器，其内置英语神经音色效果最好；选定音色后建议执行下方「同步校准」。'
                    )}
                  </div>

                  {/* Detected voices bar */}
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0B0F17] border border-[#1B2536] text-[10px]">
                    <span className="text-[#98A8BF]">
                      {browserTtsReady
                        ? bi(
                            `Detected ${englishBrowserVoices.length} English voices (${browserVoices.length} total)`,
                            `已检测到 ${englishBrowserVoices.length} 个英语音色（共 ${browserVoices.length} 个系统音色）`
                          )
                        : bi(
                            'SpeechSynthesis API is not supported in this browser.',
                            '当前浏览器不支持内置 SpeechSynthesis 语音合成接口。'
                          )}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={refreshBrowserVoices}
                        className="text-[#38BDF8] hover:underline"
                      >
                        {bi('Refresh', '刷新')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateBrowserTtsConfig(DEFAULT_BROWSER_TTS_CONFIG)}
                        className="text-[#98A8BF] hover:text-[#E8EEF7] underline"
                      >
                        {bi('Reset', '重置')}
                      </button>
                    </div>
                  </div>

                  {/* Claire (Tutor A) Voice */}
                  <label className="space-y-1 block">
                    <span className="text-[#98A8BF] block">
                      {bi('Claire (Female) System Voice', 'Claire 女声（系统音色）')}
                    </span>
                    <select
                      value={browserTtsConfig.voiceUriTutorA}
                      onChange={(e) =>
                        onUpdateBrowserTtsConfig({voiceUriTutorA: e.target.value})
                      }
                      disabled={!browserTtsReady}
                      className="w-full h-8 px-2 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#0EA5E9] focus:outline-none text-[11px] text-[#E8EEF7]"
                    >
                      <option value="">
                        {bi(
                          `Auto (${autoTutorAVoice ? autoTutorAVoice.name : 'System default'})`,
                          `自动选择（${autoTutorAVoice ? autoTutorAVoice.name : '系统默认'}）`
                        )}
                      </option>
                      {browserVoices.map((v) => (
                        <option key={`a-${v.voiceURI}`} value={v.voiceURI}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                    </select>
                  </label>

                  {/* David (Tutor B) Voice */}
                  <label className="space-y-1 block">
                    <span className="text-[#98A8BF] block">
                      {bi('David (Male) System Voice', 'David 男声（系统音色）')}
                    </span>
                    <select
                      value={browserTtsConfig.voiceUriTutorB}
                      onChange={(e) =>
                        onUpdateBrowserTtsConfig({voiceUriTutorB: e.target.value})
                      }
                      disabled={!browserTtsReady}
                      className="w-full h-8 px-2 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#0EA5E9] focus:outline-none text-[11px] text-[#E8EEF7]"
                    >
                      <option value="">
                        {bi(
                          `Auto (${autoTutorBVoice ? autoTutorBVoice.name : 'System default'})`,
                          `自动选择（${autoTutorBVoice ? autoTutorBVoice.name : '系统默认'}）`
                        )}
                      </option>
                      {browserVoices.map((v) => (
                        <option key={`b-${v.voiceURI}`} value={v.voiceURI}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                    </select>
                  </label>

                  {/* Pitch & Volume */}
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1 block">
                      <div className="flex items-center justify-between text-[#98A8BF]">
                        <span>{bi('Pitch', '音调')}</span>
                        <span className="font-mono text-[#E8EEF7]">
                          {browserTtsConfig.pitch.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.6}
                        max={1.4}
                        step={0.05}
                        value={browserTtsConfig.pitch}
                        onChange={(e) =>
                          onUpdateBrowserTtsConfig({pitch: Number(e.target.value)})
                        }
                        className="w-full accent-[#0EA5E9]"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <div className="flex items-center justify-between text-[#98A8BF]">
                        <span>{bi('Volume', '音量')}</span>
                        <span className="font-mono text-[#E8EEF7]">
                          {Math.round(browserTtsConfig.volume * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={1.0}
                        step={0.05}
                        value={browserTtsConfig.volume}
                        onChange={(e) =>
                          onUpdateBrowserTtsConfig({volume: Number(e.target.value)})
                        }
                        className="w-full accent-[#0EA5E9]"
                      />
                    </label>
                  </div>

                  {/* Browser TTS Lip-Sync Calibration */}
                  <div className="rounded-lg bg-[#0B0F17] border border-[#233045] p-2.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#E8EEF7]">
                        <Activity className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                        <span>{bi('Browser TTS Sync Calibration', '浏览器 TTS 同步校准')}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCalError(null);
                          onUpdateBrowserTtsConfig({
                            syncCalibration: DEFAULT_BROWSER_TTS_SYNC_CALIBRATION,
                          });
                        }}
                        disabled={isCalibrating}
                        className="inline-flex items-center gap-1 text-[10px] text-[#98A8BF] hover:text-[#E8EEF7] disabled:opacity-45"
                        title={bi('Reset sync calibration', '重置校准参数')}
                      >
                        <RotateCcw className="w-3 h-3" />
                        {bi('Reset', '重置')}
                      </button>
                    </div>

                    <p className="text-[10px] text-[#98A8BF] leading-relaxed">
                      {bi(
                        'Plays a ~5–7s English calibration phrase via browser TTS to measure real acoustic onset delay & speaking pace via mic or system audio, then auto-stops and saves locally.',
                        '通过浏览器 TTS 播放一段约 5–7 秒的预知英文语音，利用麦克风接口或系统音频接口实测起播延时与真实语速倍率；播完后会自动结束并保存到本地浏览器存储，无需手动点击取消。'
                      )}
                    </p>

                    {/* Capture interface toggle */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={isCalibrating}
                        onClick={() => setCalMethod('mic')}
                        className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md border text-[10px] font-medium transition-colors ${
                          calMethod === 'mic'
                            ? 'bg-[#0EA5E9]/20 border-[#0EA5E9]/60 text-[#38BDF8]'
                            : 'bg-[#131A26] border-[#1B2536] text-[#98A8BF] hover:text-[#E8EEF7]'
                        }`}
                      >
                        <Mic className="w-3 h-3 shrink-0" />
                        <span>{bi('Microphone', '麦克风接口')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isCalibrating}
                        onClick={() => setCalMethod('system-audio')}
                        className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md border text-[10px] font-medium transition-colors ${
                          calMethod === 'system-audio'
                            ? 'bg-[#0EA5E9]/20 border-[#0EA5E9]/60 text-[#38BDF8]'
                            : 'bg-[#131A26] border-[#1B2536] text-[#98A8BF] hover:text-[#E8EEF7]'
                        }`}
                      >
                        <MonitorSpeaker className="w-3 h-3 shrink-0" />
                        <span>{bi('System Audio', '系统音频接口')}</span>
                      </button>
                    </div>

                    {calMethod === 'system-audio' && (
                      <div className="px-2 py-1.5 rounded bg-[#0EA5E9]/10 border border-[#0EA5E9]/25 text-[10px] text-[#7DD3FC] leading-relaxed">
                        {bi(
                          'Popup guide: click "Entire Screen" → select your screen → turn on "Share system audio" (ignore the other two tabs).',
                          '弹窗指引：直接点「整个屏幕」→ 选中屏幕 → 打开底部「共享系统音频」开关即可（无需理会前两个选项卡）。'
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleRunBrowserSyncCalibration()}
                      disabled={!browserTtsReady}
                      className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md border text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                        isCalibrating
                          ? 'bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border-[#EF4444]/50 text-[#FCA5A5]'
                          : 'bg-[#10B981]/15 hover:bg-[#10B981]/25 border-[#10B981]/45 text-[#34D399]'
                      }`}
                    >
                      {isCalibrating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Activity className="w-3.5 h-3.5" />
                      )}
                      {isCalibrating
                        ? bi('Calibrating... (Click to Cancel)', '正在测量延时与语速...（点击取消）')
                        : bi('Run Sync Calibration', '开始同步校准')}
                    </button>

                    {calProgress && (
                      <div className="space-y-1.5 px-2 py-1.5 rounded bg-[#131A26] border border-[#1B2536]">
                        <div className="text-[10px] text-[#7DD3FC]">
                          {bi(calProgress.messageEn, calProgress.messageZh)}
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#0B0F17] overflow-hidden">
                          <div
                            className="h-full bg-[#34D399] transition-[width] duration-75"
                            style={{width: `${Math.max(4, Math.round(calProgress.level * 100))}%`}}
                          />
                        </div>
                      </div>
                    )}

                    {calError && (
                      <div className="px-2 py-1.5 rounded bg-[#EF4444]/10 border border-[#EF4444]/35 text-[10px] text-[#FCA5A5] leading-relaxed">
                        {calError}
                      </div>
                    )}

                    {/* Saved calibration summary */}
                    <div className="px-2 py-1.5 rounded bg-[#131A26] border border-[#1B2536] text-[10px] text-[#98A8BF] space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span>{bi('Calibration Status:', '当前校准状态：')}</span>
                        <span
                          className={`font-mono ${
                            browserTtsConfig.syncCalibration.method !== 'none'
                              ? 'text-[#34D399]'
                              : 'text-[#6C7C94]'
                          }`}
                        >
                          {browserTtsConfig.syncCalibration.method === 'mic'
                            ? bi('Calibrated (Mic)', '已校准（麦克风）')
                            : browserTtsConfig.syncCalibration.method === 'system-audio'
                              ? bi('Calibrated (System)', '已校准（系统音频）')
                              : browserTtsConfig.syncCalibration.method === 'manual'
                                ? bi('Manual', '手动微调')
                                : bi('Not calibrated', '未校准（默认）')}
                        </span>
                      </div>
                      <div className="flex items-center justify-between font-mono text-[#CBD5E1]">
                        <span>
                          {bi('Delay', '起播延时')}:{' '}
                          {browserTtsConfig.syncCalibration.startDelayMs >= 0 ? '+' : ''}
                          {browserTtsConfig.syncCalibration.startDelayMs} ms
                        </span>
                        <span>
                          {bi('Tempo', '口型倍率')}:{' '}
                          {browserTtsConfig.syncCalibration.tempoScale.toFixed(2)}x
                        </span>
                      </div>
                      {browserTtsConfig.syncCalibration.calibratedVoiceName && (
                        <div className="text-[9px] text-[#6C7C94] truncate">
                          {bi('Voice', '已校准音色')}: {browserTtsConfig.syncCalibration.calibratedVoiceName}
                          {browserTtsConfig.syncCalibration.measuredSpeechMs
                            ? ` · ${(browserTtsConfig.syncCalibration.measuredSpeechMs / 1000).toFixed(2)}s`
                            : ''}
                        </div>
                      )}
                    </div>

                    {/* Manual fine-tune sliders (auto-saved to localStorage) */}
                    <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                      <label className="space-y-1 block">
                        <div className="flex items-center justify-between text-[10px] text-[#98A8BF]">
                          <span>{bi('Onset Delay', '起播延时补偿')}</span>
                          <span className="font-mono text-[#E8EEF7]">
                            {browserTtsConfig.syncCalibration.startDelayMs}ms
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-300}
                          max={1200}
                          step={20}
                          value={browserTtsConfig.syncCalibration.startDelayMs}
                          onChange={(e) =>
                            onUpdateBrowserTtsConfig({
                              syncCalibration: {
                                ...browserTtsConfig.syncCalibration,
                                startDelayMs: Number(e.target.value),
                                method:
                                  browserTtsConfig.syncCalibration.method === 'none'
                                    ? 'manual'
                                    : browserTtsConfig.syncCalibration.method,
                              },
                            })
                          }
                          className="w-full accent-[#10B981]"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <div className="flex items-center justify-between text-[10px] text-[#98A8BF]">
                          <span>{bi('Lip Tempo', '口型语速倍率')}</span>
                          <span className="font-mono text-[#E8EEF7]">
                            {browserTtsConfig.syncCalibration.tempoScale.toFixed(2)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={1.4}
                          step={0.02}
                          value={browserTtsConfig.syncCalibration.tempoScale}
                          onChange={(e) =>
                            onUpdateBrowserTtsConfig({
                              syncCalibration: {
                                ...browserTtsConfig.syncCalibration,
                                tempoScale: Number(e.target.value),
                                method:
                                  browserTtsConfig.syncCalibration.method === 'none'
                                    ? 'manual'
                                    : browserTtsConfig.syncCalibration.method,
                              },
                            })
                          }
                          className="w-full accent-[#10B981]"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Test Browser TTS */}
                  <button
                    type="button"
                    onClick={() => void onTestBrowserTts()}
                    disabled={!browserTtsReady || browserTtsTestStatus.state === 'testing'}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0EA5E9]/15 hover:bg-[#0EA5E9]/25 border border-[#0EA5E9]/45 text-[#38BDF8] text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {browserTtsTestStatus.state === 'testing' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    {browserTtsTestStatus.state === 'testing'
                      ? bi('Speaking test sample...', '正在通过浏览器语音试听...')
                      : bi('Test Browser TTS & Speak', '测试浏览器 TTS 并试听')}
                  </button>

                  {browserTtsTestStatus.state !== 'idle' && (
                    <div
                      className={`px-2.5 py-2 rounded-md border text-[10px] leading-relaxed flex items-start gap-1.5 ${
                        browserTtsTestStatus.state === 'ok'
                          ? 'bg-[#10B981]/10 border-[#10B981]/35 text-[#6EE7B7]'
                          : browserTtsTestStatus.state === 'error'
                            ? 'bg-[#EF4444]/10 border-[#EF4444]/35 text-[#FCA5A5]'
                            : 'bg-[#0EA5E9]/10 border-[#0EA5E9]/35 text-[#7DD3FC]'
                      }`}
                    >
                      {browserTtsTestStatus.state === 'ok' && (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      {browserTtsTestStatus.state === 'error' && (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <span className="break-words">{browserTtsTestStatus.message}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3. LOCAL TTS MODEL SETTINGS (Kokoro-82M / OpenAI-Compatible) */}
          {showSection('local') && (
            <div
              ref={localRef}
              className="rounded-xl bg-[#131A26] border border-[#233045] p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => toggleExpand('local')}
                  className="flex items-center gap-2 text-left min-w-0 group"
                >
                  <Server className="w-4 h-4 text-[#10B981] shrink-0" />
                  <span className="text-xs font-semibold text-[#E8EEF7] group-hover:text-[#34D399] transition-colors truncate">
                    {bi('Local Audio TTS Settings', '本地 TTS 语音模型配置')}
                  </span>
                  {activeTab === 'all' &&
                    (expanded.local ? (
                      <ChevronUp className="w-3.5 h-3.5 text-[#6C7C94] shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-[#6C7C94] shrink-0" />
                    ))}
                </button>

                {ttsVoiceMode === 'local' ? (
                  <span className="text-[10px] font-mono text-[#34D399] whitespace-nowrap shrink-0">
                    {bi('Active', '当前启用')}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectVoiceMode('local')}
                    className="text-[10px] font-mono text-[#34D399] hover:underline whitespace-nowrap shrink-0"
                  >
                    {bi('Use Local TTS', '切换启用')}
                  </button>
                )}
              </div>

              {(activeTab !== 'all' || expanded.local) && (
                <div className="space-y-3 text-[11px] pt-1 border-t border-[#1B2536]">
                  <div className="flex items-center justify-between gap-2 text-[10px] text-[#6C7C94]">
                    <span>
                      {bi(
                        'Preset: Kokoro-FastAPI (OpenAI API)',
                        '默认适配 Kokoro-FastAPI 接口'
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => onUpdateLocalTtsConfig(DEFAULT_LOCAL_TTS_CONFIG)}
                      className="text-[#98A8BF] hover:text-[#E8EEF7] underline whitespace-nowrap"
                    >
                      {bi('Reset Defaults', '恢复默认')}
                    </button>
                  </div>

                  {/* Base URL */}
                  <label className="space-y-1 block">
                    <span className="text-[#98A8BF] block">
                      {bi('Service Base URL', '本地服务 URL (Base URL)')}
                    </span>
                    <input
                      type="url"
                      value={localTtsConfig.baseUrl}
                      onChange={(e) => onUpdateLocalTtsConfig({baseUrl: e.target.value})}
                      placeholder="http://127.0.0.1:8880"
                      className="w-full h-8 px-2.5 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#10B981] focus:outline-none text-xs font-mono text-[#E8EEF7]"
                    />
                  </label>

                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1 block">
                      <span className="text-[#98A8BF] block truncate">
                        {bi('Model Name', '模型名称')}
                      </span>
                      <input
                        type="text"
                        value={localTtsConfig.model}
                        onChange={(e) => onUpdateLocalTtsConfig({model: e.target.value})}
                        placeholder="kokoro"
                        className="w-full h-8 px-2 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#10B981] focus:outline-none text-[11px] font-mono text-[#E8EEF7]"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="text-[#98A8BF] block truncate">
                        {bi('Speech Path', '合成路径')}
                      </span>
                      <input
                        type="text"
                        value={localTtsConfig.speechPath}
                        onChange={(e) =>
                          onUpdateLocalTtsConfig({speechPath: e.target.value})
                        }
                        placeholder="/v1/audio/speech"
                        className="w-full h-8 px-2 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#10B981] focus:outline-none text-[11px] font-mono text-[#E8EEF7]"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="text-[#98A8BF] block truncate">
                        {bi('Voices Path', '音色路径')}
                      </span>
                      <input
                        type="text"
                        value={localTtsConfig.voicesPath}
                        onChange={(e) =>
                          onUpdateLocalTtsConfig({voicesPath: e.target.value})
                        }
                        placeholder="/v1/audio/voices"
                        className="w-full h-8 px-2 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#10B981] focus:outline-none text-[11px] font-mono text-[#E8EEF7]"
                      />
                    </label>
                  </div>

                  {/* Claire & David Voice IDs */}
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 block">
                      <span className="text-[#98A8BF] block">
                        {bi('Claire Voice (Female)', 'Claire 女声音色')}
                      </span>
                      <input
                        type="text"
                        list="kokoro-female-voices"
                        value={localTtsConfig.voiceTutorA}
                        onChange={(e) =>
                          onUpdateLocalTtsConfig({voiceTutorA: e.target.value})
                        }
                        placeholder="af_heart"
                        className="w-full h-8 px-2 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#10B981] focus:outline-none text-[11px] font-mono text-[#E8EEF7]"
                      />
                    </label>

                    <label className="space-y-1 block">
                      <span className="text-[#98A8BF] block">
                        {bi('David Voice (Male)', 'David 男声音色')}
                      </span>
                      <input
                        type="text"
                        list="kokoro-male-voices"
                        value={localTtsConfig.voiceTutorB}
                        onChange={(e) =>
                          onUpdateLocalTtsConfig({voiceTutorB: e.target.value})
                        }
                        placeholder="am_michael"
                        className="w-full h-8 px-2 rounded-md bg-[#0B0F17] border border-[#233045] focus:border-[#10B981] focus:outline-none text-[11px] font-mono text-[#E8EEF7]"
                      />
                    </label>

                    <datalist id="kokoro-female-voices">
                      {Array.from(
                        new Set([
                          'af_heart',
                          'af_bella',
                          'af_nicole',
                          'af_sky',
                          'bf_emma',
                          ...discoveredLocalVoices.filter((v) => /^[ab]f_/.test(v)),
                        ])
                      ).map((v) => (
                        <option key={v} value={v} />
                      ))}
                    </datalist>
                    <datalist id="kokoro-male-voices">
                      {Array.from(
                        new Set([
                          'am_michael',
                          'am_adam',
                          'am_echo',
                          'bm_george',
                          'bm_lewis',
                          ...discoveredLocalVoices.filter((v) => /^[ab]m_/.test(v)),
                        ])
                      ).map((v) => (
                        <option key={v} value={v} />
                      ))}
                    </datalist>
                  </div>

                  {/* Format & Routing Mode */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <span className="text-[#98A8BF] block">
                        {bi('Audio Format', '音频格式')}
                      </span>
                      <div className="grid grid-cols-2 gap-0.5 p-0.5 rounded-md bg-[#0B0F17] border border-[#233045]">
                        {(['wav', 'mp3'] as const).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() =>
                              onUpdateLocalTtsConfig({responseFormat: fmt})
                            }
                            className={`py-1 text-[10px] font-mono uppercase rounded transition-colors ${
                              localTtsConfig.responseFormat === fmt
                                ? 'bg-[#10B981] text-[#0B0F17] font-semibold'
                                : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                            }`}
                          >
                            {fmt}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[#98A8BF] block">
                        {bi('Request Route', '请求链路')}
                      </span>
                      <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-[#0B0F17] border border-[#233045]">
                        {(
                          [
                            {id: 'auto', label: bi('Auto', '自动')},
                            {id: 'direct', label: bi('Direct', '直连')},
                            {id: 'proxy', label: bi('Proxy', '代理')},
                          ] as Array<{id: LocalTtsRoutingMode; label: string}>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onUpdateLocalTtsConfig({routingMode: opt.id})}
                            className={`py-1 text-[10px] rounded transition-colors whitespace-nowrap ${
                              localTtsConfig.routingMode === opt.id
                                ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                                : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Exact API Contract Inspection */}
                  <div className="rounded-lg bg-[#0B0F17] border border-[#1B2536] p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold text-[#E8EEF7]">
                        {bi('HTTP API Contract', '具体接口信息')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowLocalTtsContract((v) => !v)}
                        className="text-[10px] text-[#38BDF8] hover:underline whitespace-nowrap"
                      >
                        {showLocalTtsContract
                          ? bi('Hide JSON', '收起报文')
                          : bi('Inspect JSON', '查看请求报文')}
                      </button>
                    </div>

                    <div className="text-[10px] font-mono text-[#98A8BF] space-y-1 break-all">
                      <div>
                        <span className="text-[#34D399]">POST</span>{' '}
                        <span className="text-[#E8EEF7]">
                          {joinApiEndpointUrl(
                            localTtsConfig.baseUrl,
                            localTtsConfig.speechPath
                          )}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#38BDF8]">GET</span>{' '}
                        <span className="text-[#98A8BF]">
                          {joinApiEndpointUrl(
                            localTtsConfig.baseUrl,
                            localTtsConfig.voicesPath
                          )}
                        </span>
                      </div>
                    </div>

                    {showLocalTtsContract && (
                      <div className="space-y-1.5 pt-1 border-t border-[#1B2536]">
                        <pre className="text-[10px] font-mono leading-relaxed text-[#CBD5E1] bg-[#070A0F] rounded p-2 overflow-x-auto">{`POST ${joinApiEndpointUrl(localTtsConfig.baseUrl, localTtsConfig.speechPath)}
Content-Type: application/json

${JSON.stringify(
  {
    model: localTtsConfig.model || 'kokoro',
    input: 'Hello! Let us practice English together.',
    voice:
      (TUTOR_PRESETS[activeTutorId]?.gender ?? 'female') === 'male'
        ? localTtsConfig.voiceTutorB || 'am_michael'
        : localTtsConfig.voiceTutorA || 'af_heart',
    response_format: localTtsConfig.responseFormat,
    speed: localTtsConfig.sendSpeedParam ? speechRate : 1.0,
  },
  null,
  2
)}

→ 200 OK (audio/${localTtsConfig.responseFormat === 'mp3' ? 'mpeg' : 'wav'} binary)`}</pre>
                        <label className="flex items-center gap-2 text-[10px] text-[#98A8BF] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={localTtsConfig.sendSpeedParam}
                            onChange={(e) =>
                              onUpdateLocalTtsConfig({sendSpeedParam: e.target.checked})
                            }
                            className="accent-[#10B981]"
                          />
                          <span>
                            {bi(
                              'Pass speed param in request (off = browser scales cached WAV across 0.5×–1.0×)',
                              '将语速倍速直接发给服务端（关闭时浏览器本地变速，缓存可复用）'
                            )}
                          </span>
                        </label>
                      </div>
                    )}
                  </div>

                  {/* Test Connection & Audition */}
                  <button
                    type="button"
                    onClick={() => void onTestLocalTts()}
                    disabled={localTtsTestStatus.state === 'testing'}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/45 text-[#34D399] text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {localTtsTestStatus.state === 'testing' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {localTtsTestStatus.state === 'testing'
                      ? bi('Testing Local TTS...', '正在测试本地接口...')
                      : bi('Test Connection & Speak', '测试接口连通并试听')}
                  </button>

                  {localTtsTestStatus.state !== 'idle' && (
                    <div
                      className={`px-2.5 py-2 rounded-md border text-[10px] leading-relaxed flex items-start gap-1.5 ${
                        localTtsTestStatus.state === 'ok'
                          ? 'bg-[#10B981]/10 border-[#10B981]/35 text-[#6EE7B7]'
                          : localTtsTestStatus.state === 'error'
                            ? 'bg-[#EF4444]/10 border-[#EF4444]/35 text-[#FCA5A5]'
                            : 'bg-[#0EA5E9]/10 border-[#0EA5E9]/35 text-[#7DD3FC]'
                      }`}
                    >
                      {localTtsTestStatus.state === 'ok' && (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      {localTtsTestStatus.state === 'error' && (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <span className="break-words">{localTtsTestStatus.message}</span>
                    </div>
                  )}

                  {discoveredLocalVoices.length > 0 && (
                    <div className="text-[10px] text-[#6C7C94] leading-relaxed">
                      {bi('Detected voices:', '探测到的音色：')}{' '}
                      <span className="font-mono text-[#98A8BF]">
                        {discoveredLocalVoices.slice(0, 12).join(', ')}
                        {discoveredLocalVoices.length > 12
                          ? ` (+${discoveredLocalVoices.length - 12})`
                          : ''}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
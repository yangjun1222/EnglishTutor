import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Film,
  Play,
  RotateCcw,
  Save,
  Sliders,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  CORE_FRAME_SLOT_IDS,
  ExtractedVideoFrame,
  FrameSlotId,
  NATURAL_KEY_SLOT_IDS,
  TutorBundle,
  TutorId,
  VideoAnalysisResponse,
  VideoSlotId,
} from '../types/tutor';
import {TUTOR_PRESETS, VISEME_SPECS} from '../data/tutorPresets';
import {
  DEFAULT_VIDEO_CALIBRATION_SCRIPT,
  VIDEO_PHONETIC_COVERAGE,
  buildGoogleFlowVideoPrompt,
} from '../data/videoCalibration';
import {
  VideoMetadata,
  captureAllVideoSlots,
  captureSingleVideoFrame,
  readVideoMetadata,
} from '../engine/videoFrameExtractor';
import {formatBytes} from '../storage/bundleStorage';
import {loadSavedLlmConfig} from '../storage/modelConfigStorage';
import {useLanguage} from '../i18n/LanguageContext';

interface VideoAssetExtractorProps {
  activeTutorId: TutorId;
  bundle: TutorBundle;
  onApplyExtractedFrames: (payload: {
    baseFrame: ExtractedVideoFrame | null;
    frames: ExtractedVideoFrame[];
    videoFileName: string;
  }) => void;
  onGoToRoi: () => void;
  onGoToLiveTutor: () => void;
}

type AnalysisStage = 'idle' | 'uploading' | 'analyzing' | 'capturing' | 'ready' | 'error';
type ReviewFilter = 'all' | 'core' | 'natural';

const FRAME_STEP_MS = 33; // ~1 frame at 30fps
const MAX_VIDEO_BYTES = 40 * 1024 * 1024;

function formatSec(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

export function VideoAssetExtractor({
  activeTutorId,
  bundle,
  onApplyExtractedFrames,
  onGoToRoi,
  onGoToLiveTutor,
}: VideoAssetExtractorProps) {
  const {bi} = useLanguage();
  const preset = TUTOR_PRESETS[activeTutorId];

  const [calibrationScript, setCalibrationScript] = useState<string>(
    DEFAULT_VIDEO_CALIBRATION_SCRIPT
  );
  const [showCoverageMap, setShowCoverageMap] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [videoMeta, setVideoMeta] = useState<VideoMetadata | null>(null);

  const [stage, setStage] = useState<AnalysisStage>('idle');
  const [captureProgress, setCaptureProgress] = useState<{done: number; total: number}>({
    done: 0,
    total: 19,
  });
  const [transcript, setTranscript] = useState<string>('');
  const [extractedFrames, setExtractedFrames] = useState<ExtractedVideoFrame[]>([]);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  const [includeBaseFromVideo, setIncludeBaseFromVideo] = useState<boolean>(true);
  const [busySlotId, setBusySlotId] = useState<VideoSlotId | null>(null);
  const [playingSlotId, setPlayingSlotId] = useState<VideoSlotId | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [appliedMessage, setAppliedMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const snippetTimerRef = useRef<number | null>(null);

  const videoPrompt = useMemo(
    () => buildGoogleFlowVideoPrompt(activeTutorId, calibrationScript),
    [activeTutorId, calibrationScript]
  );

  const specLabelById = useMemo(() => {
    const map = new Map<string, string>();
    map.set('BASE', bi('Base Portrait (Opening Silence)', '基础人像（片头静音）'));
    for (const s of VISEME_SPECS) {
      map.set(s.id, s.name);
    }
    return map;
  }, [bi]);

  // Cleanup object URL and snippet timer on unmount or video replacement
  useEffect(() => {
    return () => {
      if (snippetTimerRef.current) {
        window.clearTimeout(snippetTimerRef.current);
      }
      if (videoObjectUrl) {
        URL.revokeObjectURL(videoObjectUrl);
      }
    };
  }, [videoObjectUrl]);

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1800);
    } catch {
      setErrorMessage(
        bi(
          'Clipboard access was blocked by the browser. Please copy manually.',
          '浏览器拦截了剪贴板访问，请手动复制。'
        )
      );
    }
  }

  function handleDownloadVideoPrompt() {
    const content = [
      `GOOGLE FLOW 8-SECOND VIDEO PROMPT — ${preset.displayName.toUpperCase()}`,
      '========================================================================',
      '',
      'SPOKEN CALIBRATION SENTENCE (11 words · ~8.0s total):',
      `"${calibrationScript.trim() || DEFAULT_VIDEO_CALIBRATION_SCRIPT}"`,
      '',
      'PASTE THIS PROMPT INTO GOOGLE FLOW (VEO):',
      videoPrompt,
      '',
      'PHONETIC COVERAGE CHECKLIST (BASE + 12 CORE + 6 NATURAL KEY = 19 FRAMES):',
      ...VIDEO_PHONETIC_COVERAGE.map(
        (t) => `- ${t.slotId.padEnd(12)} | ${t.targetWord} (${t.targetIpa}) — ${t.note}`
      ),
      '',
    ].join('\n');

    const blob = new Blob([content], {type: 'text/plain;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${preset.displayName.toLowerCase()}-google-flow-8s-video-prompt.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleSelectVideo(file: File | undefined) {
    if (!file) return;
    setErrorMessage(null);
    setAppliedMessage(null);

    if (!file.type.startsWith('video/') && !/\.(mp4|webm|mov|m4v)$/i.test(file.name)) {
      setErrorMessage(
        bi(
          'Please upload a supported video file (.mp4, .webm, or .mov).',
          '请上传支持的视频文件（.mp4、.webm 或 .mov）。'
        )
      );
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setErrorMessage(
        bi(
          `Video is ${formatBytes(file.size)}, which exceeds the 40 MB limit. Please upload a shorter ~8-second clip.`,
          `视频大小为 ${formatBytes(file.size)}，超出 40 MB 上限，请上传更短的约 8 秒片段。`
        )
      );
      return;
    }

    const nextUrl = URL.createObjectURL(file);
    try {
      const meta = await readVideoMetadata(nextUrl);
      if (videoObjectUrl) {
        URL.revokeObjectURL(videoObjectUrl);
      }
      setVideoFile(file);
      setVideoObjectUrl(nextUrl);
      setVideoMeta(meta);
      setExtractedFrames([]);
      setTranscript('');
      setStage('idle');
    } catch (err) {
      URL.revokeObjectURL(nextUrl);
      setErrorMessage(
        err instanceof Error ? err.message : bi('Unable to read video file.', '无法读取该视频文件。')
      );
    }
  }

  async function handleAnalyzeVideo() {
    if (!videoFile || !videoObjectUrl || !videoMeta) return;
    setErrorMessage(null);
    setAppliedMessage(null);
    setStage('uploading');

    try {
      const contentType = videoFile.type || 'video/mp4';
      setStage('analyzing');

      const llmCfg = loadSavedLlmConfig();
      const bytes = new TextEncoder().encode(JSON.stringify(llmCfg));
      let bin = '';
      for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
      }
      const llmHeaderB64 = btoa(bin);

      const response = await fetch('/api/factory/analyze-video', {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          'x-video-duration-ms': String(videoMeta.durationMs),
          'x-expected-script': encodeURIComponent(
            calibrationScript.trim() || DEFAULT_VIDEO_CALIBRATION_SCRIPT
          ),
          'x-llm-config': llmHeaderB64,
        },
        body: videoFile,
      });

      const payload = (await response.json()) as Partial<VideoAnalysisResponse> & {
        error?: string;
      };

      if (!response.ok || !Array.isArray(payload.selections)) {
        throw new Error(
          payload.error ||
            bi('Backend failed to analyze video sound.', '后端音频分析失败。')
        );
      }

      setTranscript(payload.transcript || '');
      setStage('capturing');
      setCaptureProgress({done: 0, total: payload.selections.length});

      const captured = await captureAllVideoSlots(
        videoObjectUrl,
        payload.selections,
        (done, total) => setCaptureProgress({done, total})
      );

      setExtractedFrames(captured);
      setStage('ready');
    } catch (err) {
      setStage('error');
      setErrorMessage(
        err instanceof Error
          ? err.message
          : bi('Failed to analyze video and extract frames.', '分析视频并提取帧失败。')
      );
    }
  }

  async function handleUpdateSlotTimestamp(slotId: VideoSlotId, nextMs: number) {
    if (!videoObjectUrl || !videoMeta) return;
    const clampedMs = Math.max(0, Math.min(Math.max(0, videoMeta.durationMs - 30), Math.round(nextMs)));
    setBusySlotId(slotId);
    try {
      const nextDataUrl = await captureSingleVideoFrame(videoObjectUrl, clampedMs);
      setExtractedFrames((prev) =>
        prev.map((frame) =>
          frame.slotId === slotId
            ? {
                ...frame,
                timestampMs: clampedMs,
                imageDataUrl: nextDataUrl,
                confidence: frame.confidence === 'low' ? 'medium' : frame.confidence,
              }
            : frame
        )
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : bi(
              `Could not recapture ${slotId} at ${formatSec(clampedMs)}.`,
              `无法在 ${formatSec(clampedMs)} 重新截取 ${slotId}。`
            )
      );
    } finally {
      setBusySlotId(null);
    }
  }

  function handlePlayAudioSnippet(slotId: VideoSlotId, timestampMs: number) {
    const videoEl = previewVideoRef.current;
    if (!videoEl || !videoMeta) return;

    if (snippetTimerRef.current) {
      window.clearTimeout(snippetTimerRef.current);
      snippetTimerRef.current = null;
    }

    const startSec = Math.max(0, (timestampMs - 250) / 1000);
    videoEl.muted = false;
    videoEl.currentTime = startSec;
    setPlayingSlotId(slotId);

    void videoEl.play().catch(() => {
      setPlayingSlotId(null);
    });

    snippetTimerRef.current = window.setTimeout(() => {
      videoEl.pause();
      setPlayingSlotId(null);
      snippetTimerRef.current = null;
    }, 550);
  }

  function handleToggleInclude(slotId: VideoSlotId) {
    setExtractedFrames((prev) =>
      prev.map((item) =>
        item.slotId === slotId ? {...item, included: !item.included} : item
      )
    );
  }

  function handleApplyAll() {
    if (extractedFrames.length === 0) return;

    const baseFrame =
      includeBaseFromVideo
        ? extractedFrames.find((f) => f.slotId === 'BASE' && f.included) ?? null
        : null;
    const visemeFrames = extractedFrames.filter(
      (f) => f.slotId !== 'BASE' && f.included
    );

    onApplyExtractedFrames({
      baseFrame,
      frames: visemeFrames,
      videoFileName: videoFile?.name || 'calibration-video.mp4',
    });

    setAppliedMessage(
      bi(
        `Applied ${visemeFrames.length} viseme/blink frames${
          baseFrame ? ' + Base Portrait' : ''
        } to ${preset.displayName} and auto-saved to local browser storage.`,
        `已为 ${preset.displayName} 应用 ${visemeFrames.length} 张口型/眨眼帧${
          baseFrame ? ' + 基础人像' : ''
        }，并自动保存至浏览器本地存储。`
      )
    );
  }

  const visibleFrames = useMemo(() => {
    const coreSet = new Set<string>(CORE_FRAME_SLOT_IDS);
    const naturalSet = new Set<string>(NATURAL_KEY_SLOT_IDS);
    if (reviewFilter === 'core') {
      return extractedFrames.filter((f) => f.slotId === 'BASE' || coreSet.has(f.slotId));
    }
    if (reviewFilter === 'natural') {
      return extractedFrames.filter((f) => naturalSet.has(f.slotId));
    }
    return extractedFrames;
  }, [extractedFrames, reviewFilter]);

  const highCount = extractedFrames.filter((f) => f.confidence === 'high').length;
  const checkCount = extractedFrames.filter((f) => f.confidence === 'low').length;
  const includedVisemeCount = extractedFrames.filter(
    (f) => f.slotId !== 'BASE' && f.included
  ).length;
  const isWorking = stage === 'uploading' || stage === 'analyzing' || stage === 'capturing';

  return (
    <div className="space-y-8">
      {/* STAGE 1: 8-Second Google Flow Video Prompt & Calibration Sentence */}
      <section className="bg-[#131A26] border border-[#233045] rounded-xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 text-xs text-[#98A8BF]">
              <span className="font-semibold text-[#38BDF8]">{bi('Step 01', '步骤 01')}</span>
              <span aria-hidden="true">·</span>
              <span>{bi('8-Second Single Clip', '8 秒单段视频')}</span>
              <span aria-hidden="true">·</span>
              <span>
                {bi(
                  'Covers All 18 Visemes + Blink + Base Pause',
                  '完整覆盖全部 18 个口型帧 + 眨眼 + 静音基准帧'
                )}
              </span>
            </div>
            <h2 className="text-lg font-semibold text-[#E8EEF7]">
              {bi(
                `Google Flow Calibration Video Prompt (${preset.displayName})`,
                `Google Flow 校准短视频提示词（${preset.displayName}）`
              )}
            </h2>
            <p className="text-xs text-[#98A8BF] leading-relaxed">
              {bi(
                'Generate one locked-camera 8-second talking video in Google Flow using the slow-spoken phonetic sentence below. The opening pause supplies your Base Portrait and blink, and the 11 slow words cover all 12 core mouth shapes plus all 6 softer natural key frames.',
                '使用下方慢速朗读的音素校准句，在 Google Flow 中生成一段 8 秒固定机位讲话视频。片头静音停顿用于提取基础人像和眨眼，11 个慢速英文单词覆盖全部 12 个核心口型及 6 个柔和自然关键帧。'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void copyText(videoPrompt, 'VIDEO_PROMPT')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
            >
              {copiedKey === 'VIDEO_PROMPT' ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedKey === 'VIDEO_PROMPT'
                ? bi('Copied Video Prompt', '已复制视频提示词')
                : bi('Copy Video Prompt', '复制视频提示词')}
            </button>

            <button
              type="button"
              onClick={handleDownloadVideoPrompt}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5 text-[#98A8BF]" />
              {bi('Download (.txt)', '下载提示词 (.txt)')}
            </button>
          </div>
        </div>

        {/* Editable Calibration Script */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="video-calibration-script"
                className="text-xs font-semibold text-[#E8EEF7]"
              >
                {bi(
                  'Spoken Calibration Sentence (Read Slowly ~6.4s)',
                  '口播校准英文句子（慢速朗读约 6.4 秒）'
                )}
              </label>
              <button
                type="button"
                onClick={() => setCalibrationScript(DEFAULT_VIDEO_CALIBRATION_SCRIPT)}
                className="inline-flex items-center gap-1 text-[11px] text-[#98A8BF] hover:text-[#38BDF8] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                {bi('Reset Default', '恢复默认')}
              </button>
            </div>
            <textarea
              id="video-calibration-script"
              rows={3}
              value={calibrationScript}
              onChange={(e) => setCalibrationScript(e.target.value)}
              className="w-full rounded-lg bg-[#0B0F17] border border-[#233045] px-3.5 py-2.5 text-sm text-[#E8EEF7] leading-relaxed focus:outline-none focus:border-[#0EA5E9]"
            />
            <div className="flex items-center justify-between text-[11px] text-[#98A8BF]">
              <span className="font-mono tabular-nums">
                {bi(
                  `${calibrationScript.trim().split(/\s+/).filter(Boolean).length} words · Target 8.0s (0.8s pause + 6.4s speech + 0.8s pause)`,
                  `${calibrationScript.trim().split(/\s+/).filter(Boolean).length} 个单词 · 目标 8.0 秒（0.8s 静音 + 6.4s 朗读 + 0.8s 静音）`
                )}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowCoverageMap((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#38BDF8] hover:text-[#7DD3FC] transition-colors"
            >
              {showCoverageMap ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
              {showCoverageMap
                ? bi('Hide 18-Frame Phonetic Coverage Guide', '收起 18 帧音素覆盖对照表')
                : bi(
                    'View How This Sentence Covers All 18 Frames + Blink',
                    '查看该句如何覆盖全部 18 个口型帧 + 眨眼'
                  )}
            </button>
          </div>

          <div className="lg:col-span-7 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#E8EEF7]">
                {bi(
                  'Ready-to-Paste Google Flow (Veo) Video Prompt',
                  '可直接粘贴至 Google Flow (Veo) 的英文视频提示词'
                )}
              </span>
              <span className="text-[11px] text-[#6C7C94]">
                {bi(
                  'Head-immobilized · Tripod-locked · Dry studio voice',
                  '头部完全静止锁定 · 三脚架固定 · 棚拍干声'
                )}
              </span>
            </div>
            <pre className="w-full max-h-[210px] overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-[#C8D4E6] bg-[#0B0F17] border border-[#233045] rounded-lg p-3.5">
              {videoPrompt}
            </pre>
          </div>
        </div>

        {/* Collapsible Phonetic Coverage Table */}
        {showCoverageMap && (
          <div className="pt-4 border-t border-[#1B2536]">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {VIDEO_PHONETIC_COVERAGE.map((target) => (
                <div
                  key={target.slotId}
                  className="bg-[#0B0F17] border border-[#1B2536] rounded-lg px-3 py-2 text-xs space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#38BDF8]">
                      {target.slotId}
                    </span>
                    <span className="font-mono text-[11px] text-[#98A8BF]">{target.targetIpa}</span>
                  </div>
                  <div className="text-[#E8EEF7] font-medium truncate">{target.targetWord}</div>
                  <div className="text-[11px] text-[#6C7C94] truncate">{target.note}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* STAGE 2: Upload Short Video & Sound-Guided Backend Analysis */}
      <section className="bg-[#131A26] border border-[#233045] rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-[#98A8BF]">
              <span className="font-semibold text-[#38BDF8]">{bi('Step 02', '步骤 02')}</span>
              <span aria-hidden="true">·</span>
              <span>{bi('Sound + Visual Viseme Alignment', '音画口型自动对齐')}</span>
            </div>
            <h2 className="text-lg font-semibold text-[#E8EEF7]">
              {bi(
                'Upload Short Video & Extract All 18 Frames From Sound',
                '上传短视频并根据语音自动提取全部 18 帧'
              )}
            </h2>
            <p className="text-xs text-[#98A8BF]">
              {bi(
                'The backend listens to the spoken soundtrack and inspects each mouth and eye moment to locate exact millisecond timestamps for all 18 viseme/blink slots plus the silent Base Portrait.',
                '后端将分析视频人声与嘴型/眼部画面，精准定位全部 18 个口型/眨眼槽位以及静音基础人像的毫秒级时间戳。'
              )}
            </p>
          </div>

          {videoFile && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isWorking}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5 text-[#0EA5E9]" />
              {bi('Replace Video', '更换视频')}
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v"
          className="hidden"
          onChange={(e) => {
            void handleSelectVideo(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {!videoFile || !videoObjectUrl ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void handleSelectVideo(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className="border border-dashed border-[#2F4260] hover:border-[#0EA5E9] bg-[#0B0F17]/70 rounded-xl px-6 py-12 text-center cursor-pointer transition-colors space-y-3"
          >
            <div className="w-11 h-11 rounded-xl bg-[#131A26] border border-[#233045] flex items-center justify-center mx-auto">
              <Film className="w-5 h-5 text-[#0EA5E9]" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#E8EEF7]">
                {bi(
                  'Drop your 8-second Google Flow video here or click to browse',
                  '将 8 秒 Google Flow 视频拖放到此处，或点击选择文件'
                )}
              </p>
              <p className="text-xs text-[#98A8BF]">
                {bi(
                  'Supports MP4, WebM, and MOV with audio track (up to 40 MB)',
                  '支持含音轨的 MP4、WebM、MOV 格式（最大 40 MB）'
                )}
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5">
              <div className="rounded-xl overflow-hidden border border-[#233045] bg-[#0B0F17]">
                <video
                  ref={previewVideoRef}
                  src={videoObjectUrl}
                  controls
                  playsInline
                  className="w-full max-h-[320px] object-contain bg-black"
                />
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#E8EEF7] truncate">{videoFile.name}</span>
                  <span className="font-mono tabular-nums text-[#98A8BF]">
                    {formatBytes(videoFile.size)}
                  </span>
                </div>
                {videoMeta && (
                  <div className="flex flex-wrap items-center gap-3 text-[#98A8BF] font-mono tabular-nums text-[11px]">
                    <span>
                      {bi('Duration', '时长')}: {formatSec(videoMeta.durationMs)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {bi('Resolution', '分辨率')}: {videoMeta.width}×{videoMeta.height}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{bi('Target Output: 1024×1024 Square Frames', '输出规格：1024×1024 正方形帧')}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleAnalyzeVideo()}
                  disabled={isWorking}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  <Wand2 className="w-4 h-4" />
                  {stage === 'uploading' || stage === 'analyzing'
                    ? bi('Analyzing Sound & Mouth Timings...', '正在分析语音与口型时间点...')
                    : stage === 'capturing'
                      ? bi(
                          `Capturing Frames (${captureProgress.done}/${captureProgress.total})...`,
                          `正在截取画面 (${captureProgress.done}/${captureProgress.total})...`
                        )
                      : extractedFrames.length > 0
                        ? bi('Re-Analyze Video Sound', '重新分析视频语音')
                        : bi('Analyze Sound & Extract 18 Frames', '分析语音并提取 18 个口型帧')}
                </button>

                {stage === 'capturing' && (
                  <div className="flex-1 min-w-[160px] space-y-1">
                    <div className="w-full h-1.5 bg-[#0B0F17] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0EA5E9] transition-all duration-150"
                        style={{
                          width: `${Math.round(
                            (captureProgress.done / Math.max(1, captureProgress.total)) * 100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {transcript && (
                <div className="bg-[#0B0F17] border border-[#1B2536] rounded-lg px-4 py-3 space-y-1">
                  <div className="text-[11px] font-medium text-[#98A8BF]">
                    {bi('Detected Spoken Audio Transcript', '识别到的口播语音文本')}
                  </div>
                  <p className="text-xs text-[#E8EEF7] leading-relaxed">“{transcript}”</p>
                </div>
              )}

              {errorMessage && (
                <div className="px-4 py-3 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 text-xs text-[#FCA5A5] flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* STAGE 3: Interactive 19-Frame Review, Audio Snippet & Nudge Studio */}
      {extractedFrames.length > 0 && (
        <section className="space-y-5">
          <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 space-y-4">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#98A8BF]">
                  <span className="font-semibold text-[#38BDF8]">{bi('Step 03', '步骤 03')}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-[#E8EEF7]">
                    {bi(
                      `${includedVisemeCount} / 18 Viseme & Blink Frames Selected`,
                      `已选 ${includedVisemeCount} / 18 个口型与眨眼帧`
                    )}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#6EE7B7] font-mono tabular-nums">
                    {bi(`${highCount} High Confidence`, `${highCount} 项高置信度`)}
                  </span>
                  {checkCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#F59E0B] font-mono tabular-nums">
                        {bi(`${checkCount} Recommended to Check`, `${checkCount} 项建议复核微调`)}
                      </span>
                    </>
                  )}
                </div>
                <h2 className="text-lg font-semibold text-[#E8EEF7]">
                  {bi(
                    'Review, Hear & Fine-Nudge Extracted Frames',
                    '复核、试听并逐帧微调提取结果'
                  )}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {/* Filter Segmented Control */}
                <div className="inline-flex items-center p-1 rounded-lg bg-[#0B0F17] border border-[#233045]">
                  {(
                    [
                      {
                        id: 'all' as ReviewFilter,
                        label: bi(`All (${extractedFrames.length})`, `全部 (${extractedFrames.length})`),
                      },
                      {id: 'core' as ReviewFilter, label: bi('Core (12 + Base)', '核心 (12 + 基础)')},
                      {id: 'natural' as ReviewFilter, label: bi('Natural Key (6)', '自然关键帧 (6)')},
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setReviewFilter(item.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        reviewFilter === item.id
                          ? 'bg-[#192232] text-[#E8EEF7]'
                          : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleApplyAll}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
                >
                  <Save className="w-3.5 h-3.5" />
                  {bi('Apply & Auto-Save to Local Storage', '应用并自动保存到本地存储')}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#1B2536] text-xs">
              <label className="inline-flex items-center gap-2.5 text-[#C8D4E6] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeBaseFromVideo}
                  onChange={(e) => setIncludeBaseFromVideo(e.target.checked)}
                  className="accent-[#0EA5E9] w-4 h-4 rounded"
                />
                <span>
                  {bi(
                    'Extract and lock Base Portrait (base.png) from the opening silent pause',
                    '从片头静音帧提取并锁定基础人像 (base.png)'
                  )}
                  {bundle.basePlateDataUrl
                    ? bi(' (replaces current Base Portrait)', '（将替换当前基础人像）')
                    : ''}
                </span>
              </label>

              <span className="text-[11px] text-[#6C7C94]">
                {bi(
                  'Use -2f / -1f / +1f / +2f to nudge any mouth shape locally in 33ms steps — no re-upload needed.',
                  '使用 -2f / -1f / +1f / +2f 按 33ms 步长在本地微调任意口型帧，无需重新上传视频。'
                )}
              </span>
            </div>

            {appliedMessage && (
              <div className="px-4 py-3 rounded-lg border border-[#10B981]/35 bg-[#10B981]/10 text-xs text-[#6EE7B7] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  {appliedMessage}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onGoToRoi}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#131A26] hover:bg-[#192232] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Sliders className="w-3.5 h-3.5 text-[#0EA5E9]" />
                    {bi('Calibrate Mouth ROI', '校准嘴部区域与锚点')}
                  </button>
                  <button
                    type="button"
                    onClick={onGoToLiveTutor}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {bi('Test in Live Tutor', '前往实时导师测试')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 19-Slot Frame Review Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleFrames.map((frame) => {
              const isBase = frame.slotId === 'BASE';
              const isDisabledByBaseToggle = isBase && !includeBaseFromVideo;
              const isBusySlot = busySlotId === frame.slotId;
              const isPlayingSlot = playingSlotId === frame.slotId;
              const maxMs = Math.max(100, (videoMeta?.durationMs || 8000) - 30);

              return (
                <div
                  key={frame.slotId}
                  className={`bg-[#131A26] border rounded-xl p-4 space-y-3 transition-opacity ${
                    frame.confidence === 'low'
                      ? 'border-[#F59E0B]/45'
                      : 'border-[#233045]'
                  } ${!frame.included || isDisabledByBaseToggle ? 'opacity-55' : ''}`}
                >
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-[#38BDF8]">{frame.slotId}</span>
                        <span aria-hidden="true" className="text-[#4B5B73]">
                          ·
                        </span>
                        <span className="font-semibold text-[#E8EEF7] truncate">
                          {specLabelById.get(frame.slotId) || frame.slotId}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-[#98A8BF] mt-0.5">
                        <span className="truncate">“{frame.matchedWord}”</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[#C8D4E6]">{frame.matchedPhoneme}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[#E8EEF7]">
                          {formatSec(frame.timestampMs)}
                        </span>
                      </div>
                    </div>

                    <label
                      className="inline-flex items-center gap-1.5 text-[11px] text-[#98A8BF] shrink-0 cursor-pointer"
                      title={bi('Include this slot when applying', '应用时包含此槽位')}
                    >
                      <input
                        type="checkbox"
                        checked={frame.included && !isDisabledByBaseToggle}
                        disabled={isDisabledByBaseToggle}
                        onChange={() => handleToggleInclude(frame.slotId)}
                        className="accent-[#0EA5E9] w-3.5 h-3.5"
                      />
                      <span>{bi('Use', '采用')}</span>
                    </label>
                  </div>

                  {/* Preview Thumbnail + Reason */}
                  <div className="flex items-start gap-3.5">
                    <div className="relative w-24 h-24 rounded-lg overflow-hidden border border-[#233045] bg-[#0B0F17] shrink-0">
                      <img
                        src={frame.imageDataUrl}
                        alt={`${frame.slotId} frame at ${formatSec(frame.timestampMs)}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      {isBusySlot && (
                        <div className="absolute inset-0 bg-[#0B0F17]/70 flex items-center justify-center text-[10px] font-mono text-[#38BDF8]">
                          {bi('Updating...', '更新中...')}
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-center gap-1.5 text-[11px]">
                        {frame.confidence === 'high' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                            <span className="text-[#6EE7B7] font-medium">
                              {bi('High match', '高匹配度')}
                            </span>
                          </>
                        ) : frame.confidence === 'medium' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#0EA5E9] shrink-0" />
                            <span className="text-[#7DD3FC] font-medium">
                              {bi('Medium match', '中等匹配')}
                            </span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                            <span className="text-[#FCD34D] font-medium">
                              {bi('Check & nudge', '建议微调')}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-[11px] text-[#98A8BF] leading-snug line-clamp-3">
                        {frame.reason}
                      </p>
                      <button
                        type="button"
                        onClick={() => handlePlayAudioSnippet(frame.slotId, frame.timestampMs)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                          isPlayingSlot
                            ? 'bg-[#0EA5E9]/20 border-[#0EA5E9]/60 text-[#38BDF8]'
                            : 'bg-[#0B0F17] hover:bg-[#192232] border-[#233045] text-[#C8D4E6]'
                        }`}
                      >
                        <Volume2 className="w-3 h-3 text-[#0EA5E9]" />
                        {isPlayingSlot
                          ? bi('Playing...', '播放中...')
                          : bi('Hear (±0.25s)', '试听 (±0.25s)')}
                      </button>
                    </div>
                  </div>

                  {/* Fine Frame Nudge & Scrubber */}
                  <div className="pt-2 border-t border-[#1B2536] space-y-2">
                    <input
                      type="range"
                      min={0}
                      max={maxMs}
                      step={FRAME_STEP_MS}
                      value={frame.timestampMs}
                      disabled={isBusySlot}
                      onChange={(e) =>
                        void handleUpdateSlotTimestamp(frame.slotId, Number(e.target.value))
                      }
                      aria-label={`Timestamp scrubber for ${frame.slotId}`}
                      className="w-full accent-[#0EA5E9] h-1.5 cursor-pointer"
                    />
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        {[
                          {label: '-2f', delta: -FRAME_STEP_MS * 2},
                          {label: '-1f', delta: -FRAME_STEP_MS},
                          {label: '+1f', delta: FRAME_STEP_MS},
                          {label: '+2f', delta: FRAME_STEP_MS * 2},
                        ].map((btn) => (
                          <button
                            key={btn.label}
                            type="button"
                            disabled={isBusySlot}
                            onClick={() =>
                              void handleUpdateSlotTimestamp(
                                frame.slotId,
                                frame.timestampMs + btn.delta
                              )
                            }
                            className="px-2 py-1 text-[11px] font-mono tabular-nums rounded bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[#C8D4E6] transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-[#6C7C94]">
                        {frame.timestampMs} ms
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

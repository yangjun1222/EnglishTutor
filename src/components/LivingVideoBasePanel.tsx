import React, {useRef, useState} from 'react';
import {
  Check,
  Copy,
  Download,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {LivingVideoMeta, TutorBundle, TutorId} from '../types/tutor';
import {TUTOR_PRESETS} from '../data/tutorPresets';
import {buildGoogleFlowLivingLoopPrompt} from '../data/videoCalibration';
import {analyzeLivingVideoFile} from '../engine/livingVideoEngine';
import {
  deleteLivingVideoBlob,
  formatBytes,
  loadLivingVideoBlob,
  saveLivingVideoBlob,
} from '../storage/bundleStorage';
import {useLanguage} from '../i18n/LanguageContext';

interface LivingVideoBasePanelProps {
  activeTutorId: TutorId;
  bundle: TutorBundle;
  onUpdateBundle: (tutorId: TutorId, updater: (prev: TutorBundle) => TutorBundle) => void;
  onStatusMessage: (msg: string) => void;
  onErrorMessage: (msg: string) => void;
  onGoToLiveTutor: () => void;
}

export function LivingVideoBasePanel({
  activeTutorId,
  bundle,
  onUpdateBundle,
  onStatusMessage,
  onErrorMessage,
  onGoToLiveTutor,
}: LivingVideoBasePanelProps) {
  const {bi} = useLanguage();
  const preset = TUTOR_PRESETS[activeTutorId];
  const promptText = buildGoogleFlowLivingLoopPrompt(activeTutorId);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState<'decoding' | 'tracking'>('decoding');
  const [lockFrame0AsBase, setLockFrame0AsBase] = useState(!bundle.basePlateDataUrl);
  const [showPrompt, setShowPrompt] = useState(!bundle.livingVideo);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [lastFrame0Url, setLastFrame0Url] = useState<string | null>(null);

  const livingVideo: LivingVideoMeta | null | undefined = bundle.livingVideo;

  async function handleCopyPrompt() {
    try {
      await navigator.clipboard.writeText(promptText);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      onErrorMessage(
        bi(
          'Clipboard access was blocked. Please copy the prompt manually.',
          '剪贴板访问被拦截，请手动复制提示词。'
        )
      );
    }
  }

  async function processVideoFile(file: File, forceUseFrame0AsRef?: boolean) {
    if (!file.type.startsWith('video/') && !/\.(mp4|webm|mov|m4v)$/i.test(file.name)) {
      onErrorMessage(
        bi(
          'Please upload a video file (.mp4, .webm, or .mov).',
          '请上传视频文件（支持 .mp4、.webm 或 .mov）。'
        )
      );
      return;
    }

    setIsAnalyzing(true);
    setProgressPct(2);
    setProgressStage('decoding');

    try {
      const shouldSetBase = forceUseFrame0AsRef ?? (lockFrame0AsBase || !bundle.basePlateDataUrl);
      const {meta, frame0DataUrl} = await analyzeLivingVideoFile({
        file,
        baseImageDataUrl: bundle.basePlateDataUrl,
        useFrame0AsReference: shouldSetBase,
        roi: bundle.mouthRoi,
        defaultEyeY: preset.demoEyeCenterY,
        onProgress: (pct, stage) => {
          setProgressPct(pct);
          setProgressStage(stage);
        },
      });

      // Store raw video Blob in dedicated IndexedDB `tutor_videos` store
      await saveLivingVideoBlob(activeTutorId, file, file.name);
      setLastFrame0Url(frame0DataUrl);

      onUpdateBundle(activeTutorId, (prev) => ({
        ...prev,
        basePlateDataUrl: shouldSetBase ? frame0DataUrl : prev.basePlateDataUrl,
        basePlateFileName: shouldSetBase
          ? `base.png (Frame 0 · ${file.name})`
          : prev.basePlateFileName,
        baseLocked: shouldSetBase ? true : prev.baseLocked,
        livingVideo: meta,
        updatedAt: Date.now(),
      }));

      setShowPrompt(false);
      onStatusMessage(
        bi(
          `Living Video Base ready! Tracked ${meta.tracks.length} frames (±${meta.maxShiftPx}px max sway) and saved locally.`,
          `动态真人视频底片已就绪！已在本地追踪 ${meta.tracks.length} 帧（最大头部摆动 ±${meta.maxShiftPx}px）并保存。`
        )
      );
    } catch (err) {
      onErrorMessage(
        err instanceof Error
          ? err.message
          : bi('Failed to analyze living video clip.', '分析动态视频底片失败。')
      );
    } finally {
      setIsAnalyzing(false);
      setProgressPct(0);
    }
  }

  async function handleRetrackAgainstCurrentBase() {
    if (!livingVideo) return;
    setIsAnalyzing(true);
    setProgressPct(2);
    setProgressStage('decoding');
    try {
      const stored = await loadLivingVideoBlob(activeTutorId, livingVideo);
      if (!stored) {
        throw new Error(
          bi(
            'Video file not found in local IndexedDB. Please re-upload the MP4/WebM file.',
            '本地缓存中未找到视频原文件，请重新上传 MP4/WebM 视频。'
          )
        );
      }
      const reconstructedFile = new File([stored.blob], stored.fileName, {
        type: stored.mimeType,
      });
      await processVideoFile(reconstructedFile, false);
    } catch (err) {
      onErrorMessage(
        err instanceof Error
          ? err.message
          : bi('Failed to re-track video against Base Portrait.', '重新对齐基础人像失败。')
      );
      setIsAnalyzing(false);
    }
  }

  async function handleRemoveLivingVideo() {
    await deleteLivingVideoBlob(activeTutorId);
    onUpdateBundle(activeTutorId, (prev) => ({
      ...prev,
      livingVideo: null,
      updatedAt: Date.now(),
    }));
    onStatusMessage(
      bi(
        'Removed Living Video Base. Live Tutor will use the static Base Portrait.',
        '已移除动态真人视频底片，实时导师将切回静态基础人像模式。'
      )
    );
  }

  function handleDownloadFrame0() {
    const src = lastFrame0Url || bundle.basePlateDataUrl;
    if (!src) return;
    const a = document.createElement('a');
    a.href = src;
    a.download = `${activeTutorId}-base-frame0.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  return (
    <div className="bg-[#131A26] border border-[#0EA5E9]/35 rounded-xl p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Film className="w-4 h-4 text-[#0EA5E9]" />
            <h2 className="text-base font-semibold text-[#E8EEF7] font-display">
              {bi(
                'Living Video Base · Real Breathing, Blinking & Head Sway',
                '动态真人视频底片 · 真实呼吸、眨眼与自然头部微动'
              )}
            </h2>
            {livingVideo && (
              <span className="text-[11px] font-mono font-semibold text-[#6EE7B7] bg-[#10B981]/15 border border-[#10B981]/30 rounded px-2 py-0.5">
                {bi('Active · Local Ping-Pong', '已启用 · 本地无缝循环')}
              </span>
            )}
          </div>
          <p className="text-xs text-[#98A8BF] leading-relaxed max-w-3xl">
            {bi(
              'Upgrade from a static photo to a 6–8s silent closed-mouth Google Flow video loop. The browser pre-tracks every frame’s head position locally (zero GPU, zero server) and anchors your speaking viseme mouths seamlessly onto the moving face.',
              '将静态底图升级为 6–8 秒闭口静默的 Google Flow 真人呼吸眨眼短视频。浏览器在本地自动预追踪每一帧头部轨迹（无需 GPU、无需云端），待机时呈现 100% 真人视频，开口时自动将口型平滑贴合在移动的脸部上。'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowPrompt((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
          >
            {showPrompt
              ? bi('Hide Flow Prompt', '收起视频提示词')
              : bi('Show Flow Prompt', '查看视频提示词')}
          </button>
          {livingVideo && (
            <button
              type="button"
              onClick={onGoToLiveTutor}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {bi('Preview Live', '实时预览')}
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Google Flow Silent Living Loop Prompt */}
      {showPrompt && (
        <div className="bg-[#0B0F17] border border-[#233045] rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-[#E8EEF7]">
                {bi(
                  'Step A · Google Flow Silent Living Loop Prompt (6–8s Closed Mouth)',
                  '步骤 A · Google Flow 闭口自然微动底片提示词（6–8 秒无声）'
                )}
              </div>
              <p className="text-[11px] text-[#98A8BF]">
                {bi(
                  'Tip: Attach your locked base.png as the Start Frame in Google Flow so lighting, hair, and skin match your 11 viseme images 100%.',
                  '建议：在 Google Flow 中把已锁定的 base.png 作为首帧参考图，可确保光照、发型与肤色和 11 张口型图 100% 一致；也可直接文生视频，再勾选下方“提取首帧作为 base.png”。'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
            >
              {copiedPrompt ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  {bi('Copied', '已复制')}
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  {bi('Copy Living Loop Prompt', '复制底片视频提示词')}
                </>
              )}
            </button>
          </div>
          <pre className="text-[11px] font-mono text-[#C7D4E5] whitespace-pre-wrap leading-relaxed bg-[#131A26]/70 border border-[#1B2536] rounded-md p-3 max-h-44 overflow-y-auto">
            {promptText}
          </pre>
        </div>
      )}

      {/* Upload Dropzone / Active Video Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f && !isAnalyzing) void processVideoFile(f);
          }}
          className="lg:col-span-7 bg-[#0B0F17] border border-dashed border-[#334563] hover:border-[#0EA5E9] rounded-xl p-4 transition-colors"
        >
          {isAnalyzing ? (
            <div className="space-y-3 py-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-2 text-[#E8EEF7] font-medium">
                  <Loader2 className="w-4 h-4 text-[#0EA5E9] animate-spin" />
                  {progressStage === 'decoding'
                    ? bi('Decoding video & extracting Frame 0...', '正在解码视频并提取首帧...')
                    : bi(
                        'Pre-tracking rigid head & mouth motion locally...',
                        '正在本地预追踪逐帧头部与嘴部轨迹...'
                      )}
                </span>
                <span className="font-mono tabular-nums text-[#38BDF8]">{progressPct}%</span>
              </div>
              <div className="w-full h-2 bg-[#131A26] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0EA5E9] transition-all duration-150"
                  style={{width: `${progressPct}%`}}
                />
              </div>
              <p className="text-[11px] text-[#6C7C94]">
                {bi(
                  'Runs 100% in your browser — one-time analysis (~3s) enables zero-cost real-time tracking during lessons.',
                  '完全在浏览器本地计算，仅上传时分析一次（约 3 秒），上课时实时贴嘴零追踪开销。'
                )}
              </p>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-[#E8EEF7]">
                  {livingVideo
                    ? bi('Loaded Living Video Loop', '已加载动态真人底片')
                    : bi('Step B · Upload 5–8s Silent Closed-Mouth Video', '步骤 B · 上传 5–8 秒闭口静默短视频')}
                </div>
                {livingVideo ? (
                  <div className="text-[11px] text-[#98A8BF] space-y-0.5">
                    <div className="text-[#E8EEF7] font-mono truncate max-w-md">
                      {livingVideo.fileName} ({formatBytes(livingVideo.sizeBytes)})
                    </div>
                    <div className="font-mono tabular-nums text-[#98A8BF]">
                      {bi(
                        `${(livingVideo.durationMs / 1000).toFixed(1)}s loop · ${livingVideo.tracks.length} tracked frames · max sway ±${livingVideo.maxShiftPx}px / ${livingVideo.maxRollDeg}°`,
                        `${(livingVideo.durationMs / 1000).toFixed(1)} 秒循环 · 已追踪 ${livingVideo.tracks.length} 帧 · 最大微动 ±${livingVideo.maxShiftPx}px / ${livingVideo.maxRollDeg}°`
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-[#98A8BF]">
                    {bi(
                      'Drag & drop an MP4/WebM/MOV clip here (first 6.0s is sampled into a seamless Ping-Pong loop).',
                      '拖拽 MP4 / WebM / MOV 到此处（自动采样前 6.0 秒构建往返无缝循环底片）。'
                    )}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {livingVideo
                    ? bi('Replace Video', '替换视频')
                    : bi('Upload Living Video', '上传动态视频')}
                </button>
                {livingVideo && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveLivingVideo()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#98A8BF] hover:text-[#EF4444] transition-colors whitespace-nowrap shrink-0"
                    title={bi('Remove living video', '移除动态视频底片')}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {bi('Remove', '移除')}
                  </button>
                )}
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void processVideoFile(f);
              e.target.value = '';
            }}
          />
        </div>

        {/* Right: Sync Frame 0 & Base Alignment Controls */}
        <div className="lg:col-span-5 bg-[#0B0F17] border border-[#233045] rounded-xl p-4 space-y-3">
          <label className="flex items-start gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={lockFrame0AsBase}
              onChange={(e) => setLockFrame0AsBase(e.target.checked)}
              className="mt-0.5 rounded border-[#334563] bg-[#131A26] text-[#0EA5E9] focus:ring-[#0EA5E9]"
            />
            <span className="text-xs text-[#E8EEF7] leading-snug">
              {bi(
                'Auto-lock Video Frame 0 as Base Portrait (base.png)',
                '上传时自动将视频首帧锁定为基础人像（base.png）'
              )}
              <span className="block text-[11px] text-[#98A8BF] mt-0.5">
                {bi(
                  'Uncheck if you already generated the video from your existing base.png.',
                  '如果你是用现有 base.png 作为首帧生成的视频，可取消勾选以直接对齐现有底图。'
                )}
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#1B2536]">
            {(lastFrame0Url || bundle.basePlateDataUrl) && (
              <button
                type="button"
                onClick={handleDownloadFrame0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium rounded-md bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-[#0EA5E9]" />
                {bi('Download base.png (for Flow Visemes)', '下载 base.png（用于生成口型图）')}
              </button>
            )}
            {livingVideo && bundle.basePlateDataUrl && (
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => void handleRetrackAgainstCurrentBase()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium rounded-md bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                {bi('Re-track to Base', '重新对齐基准图')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

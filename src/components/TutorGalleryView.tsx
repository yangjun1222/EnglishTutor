import {useEffect, useMemo, useRef, useState} from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  Film,
  HardDrive,
  Loader2,
  Play,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import {
  FRAME_SLOT_IDS,
  type SiteTutorCatalogItem,
  type TutorBundle,
  type TutorId,
} from '../types/tutor';
import {getTutorDisplayMeta} from '../data/tutorPresets';
import {
  type BrowserStorageHealth,
  formatBytes,
  hasBundleAssets,
  loadSiteDefaultBundle,
} from '../storage/bundleStorage';
import {
  DigitalHumanCanvasRenderer,
  type LoadedImageBank,
} from '../engine/canvasRenderer';
import {AudioMasterClock, pickBrowserVoiceForTutor} from '../engine/audioClock';
import {loadSavedBrowserTtsConfig} from '../storage/modelConfigStorage';
import {AvatarMotionEngine} from '../engine/motionEngine';
import {
  createNeutralWeightMap,
  evaluateCoarticulatedVisemes,
} from '../engine/phonetics';
import {useLanguage} from '../i18n/LanguageContext';

interface TutorGalleryViewProps {
  catalog: SiteTutorCatalogItem[];
  activeTutorId: TutorId;
  installedTutorIds: TutorId[];
  bundles: Record<TutorId, TutorBundle>;
  storageHealth: BrowserStorageHealth;
  onSelectTutor: (id: TutorId) => void;
  onInstallTutor: (
    id: TutorId,
    catalogItem: SiteTutorCatalogItem,
    onProgress?: (pct: number, label: string) => void
  ) => Promise<void>;
  onUninstallTutor: (id: TutorId) => Promise<void>;
  onGoToLiveTutor: () => void;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

interface PreviewModalProps {
  item: SiteTutorCatalogItem;
  isInstalled: boolean;
  existingBundle?: TutorBundle;
  installingPct: number | null;
  onClose: () => void;
  onInstallAndUse: () => Promise<void>;
  onUseInstalled: () => void;
}

function TutorPreviewModal({
  item,
  isInstalled,
  existingBundle,
  installingPct,
  onClose,
  onInstallAndUse,
  onUseInstalled,
}: PreviewModalProps) {
  const {bi} = useLanguage();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [previewBundle, setPreviewBundle] = useState<TutorBundle | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<DigitalHumanCanvasRenderer | null>(null);
  const clockRef = useRef<AudioMasterClock | null>(null);
  const motionRef = useRef<AvatarMotionEngine | null>(null);
  const imageBankRef = useRef<LoadedImageBank>({baseImage: null, frames: {}});
  const bundleRef = useRef<TutorBundle | null>(null);
  const smoothedRef = useRef(createNeutralWeightMap());
  const blinkStartRef = useRef(0);
  const nextBlinkRef = useRef(performance.now() + 2200);

  const meta = useMemo(
    () => getTutorDisplayMeta(item.id, previewBundle ?? existingBundle, item),
    [item, previewBundle, existingBundle]
  );

  // Load bundle + decode images for live canvas preview
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);

    (async () => {
      try {
        const resolved =
          existingBundle && hasBundleAssets(existingBundle)
            ? existingBundle
            : await loadSiteDefaultBundle(item.id);

        if (!active) return;
        if (!resolved) {
          setLoadError(
            bi(
              'Could not load preview assets for this tutor.',
              '未能加载该虚拟外教的预览素材。'
            )
          );
          setLoading(false);
          return;
        }

        bundleRef.current = resolved;
        setPreviewBundle(resolved);

        const bank: LoadedImageBank = {baseImage: null, frames: {}};
        if (resolved.basePlateDataUrl) {
          bank.baseImage = await loadHtmlImage(resolved.basePlateDataUrl);
        }
        await Promise.all(
          FRAME_SLOT_IDS.map(async (slotId) => {
            const url = resolved.frames[slotId]?.imageDataUrl;
            if (!url) return;
            const img = await loadHtmlImage(url);
            if (img) bank.frames[slotId] = img;
          })
        );
        if (!active) return;
        imageBankRef.current = bank;
        setLoading(false);
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Preview failed');
        setLoading(false);
      }
    })();

    return () => {
      active = false;
      clockRef.current?.stop();
    };
  }, [item.id, existingBundle, bi]);

  // 30 FPS preview animation loop
  useEffect(() => {
    if (!rendererRef.current) rendererRef.current = new DigitalHumanCanvasRenderer();
    if (!clockRef.current) clockRef.current = new AudioMasterClock();
    if (!motionRef.current) motionRef.current = new AvatarMotionEngine();

    let rafId = 0;
    let lastDraw = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastDraw < 21) return;
      lastDraw = now;

      const bundle = bundleRef.current;
      const canvas = canvasRef.current;
      if (!bundle || !canvas || !rendererRef.current || !clockRef.current || !motionRef.current) {
        return;
      }

      const clock = clockRef.current;
      const playing = clock.isPlaying();
      const clockMs = clock.getClockMs();
      const segments = clock.getTimeline();
      const audioEnergy = playing ? clock.getAudioEnergyAt(clockMs) : 0;

      const evalResult = evaluateCoarticulatedVisemes({
        segments,
        audioClockMs: clockMs,
        isPlaying: playing,
        prevSmoothed: smoothedRef.current,
        manualOverride: null,
        blendMode: 'crisp',
        crispness: 0.86,
        articulationIntensity: 0.85,
        audioEnergy,
      });
      smoothedRef.current = evalResult.smoothed;

      let blinkAmount = 0;
      if (blinkStartRef.current === 0 && now >= nextBlinkRef.current) {
        blinkStartRef.current = now;
      }
      if (blinkStartRef.current > 0) {
        const elapsed = now - blinkStartRef.current;
        if (elapsed >= 150) {
          blinkStartRef.current = 0;
          nextBlinkRef.current = now + 2400 + Math.random() * 2400;
        } else if (elapsed < 28) {
          blinkAmount = elapsed / 28;
        } else if (elapsed > 122) {
          blinkAmount = (150 - elapsed) / 28;
        } else {
          blinkAmount = 1;
        }
      }

      const motionPose = motionRef.current.step({
        nowMs: now,
        preset: 'natural',
        isPlaying: playing,
        isListening: false,
        activeVisemes: evalResult.active,
        currentWord: evalResult.currentWord,
        closeUpProgress: 0,
      });

      rendererRef.current.renderFrame({
        targetCanvas: canvas,
        bundle,
        preset: meta,
        images: imageBankRef.current,
        activeVisemes: evalResult.active,
        useDemoMode: !hasBundleAssets(bundle),
        blinkAmount,
        breathingOffsetPx: motionPose.breathLiftPx,
        motionPose,
        closeUpProgress: 0,
        showRoiOverlay: false,
        blendMode: 'crisp',
        warpStrength: 0.5,
        articulationIntensity: 0.85,
        autoAlignFrames: true,
        livingVideoFrame: null,
      });
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      clockRef.current?.stop();
    };
  }, [meta]);

  async function handleTogglePreviewSpeech() {
    const clock = clockRef.current;
    if (!clock) return;
    if (isSpeaking) {
      clock.stop();
      setIsSpeaking(false);
      return;
    }

    clock.unlockAudio();
    setIsSpeaking(true);
    const browserCfg = loadSavedBrowserTtsConfig();
    const preferredUri =
      meta.gender === 'male' ? browserCfg.voiceUriTutorB : browserCfg.voiceUriTutorA;
    const voices =
      typeof window !== 'undefined' && 'speechSynthesis' in window
        ? window.speechSynthesis.getVoices()
        : [];
    const chosenVoice = pickBrowserVoiceForTutor(voices, item.id, preferredUri, meta.gender);

    try {
      await clock.play({
        text: meta.greeting,
        tutorId: item.id,
        playbackRate: 1.0,
        sourceKind: 'browser-tts',
        browserVoiceUri: chosenVoice?.voiceURI || preferredUri,
        browserPitch: browserCfg.pitch,
        browserVolume: browserCfg.volume,
        browserStartDelayMs: browserCfg.syncCalibration?.startDelayMs ?? 0,
        browserTempoScale: browserCfg.syncCalibration?.tempoScale ?? 1.0,
        onEnd: () => setIsSpeaking(false),
        onError: () => setIsSpeaking(false),
      });
    } catch {
      setIsSpeaking(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#111722] border border-[#233045] rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#1B2536]">
          <div className="flex items-center gap-3 min-w-0">
            <h3 className="text-base font-bold text-[#E8EEF7] truncate">
              {meta.displayName}
            </h3>
            <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-[#192232] text-[#98A8BF]">
              {meta.gender === 'female' ? bi('Female', '女') : bi('Male', '男')} · {meta.age}
            </span>
            <span className="hidden sm:inline-block px-2 py-0.5 text-[11px] font-medium rounded-full bg-[#0EA5E9]/15 text-[#38BDF8]">
              {meta.accent}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              clockRef.current?.stop();
              onClose();
            }}
            className="p-1.5 rounded-lg text-[#98A8BF] hover:text-white hover:bg-[#1B2536] transition-colors"
            aria-label="Close preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
          <div className="relative aspect-square w-full max-w-[320px] mx-auto rounded-xl overflow-hidden border border-[#233045] bg-[#0B0F17]">
            <canvas
              ref={canvasRef}
              width={512}
              height={512}
              className="w-full h-full block"
            />
            {loading && (
              <div className="absolute inset-0 bg-[#0B0F17]/80 flex flex-col items-center justify-center gap-2 text-xs text-[#98A8BF]">
                <Loader2 className="w-5 h-5 animate-spin text-[#0EA5E9]" />
                <span>{bi('Loading live preview...', '正在加载预览素材...')}</span>
              </div>
            )}
            {loadError && (
              <div className="absolute inset-0 bg-[#0B0F17]/90 flex items-center justify-center p-4 text-center text-xs text-rose-300">
                {loadError}
              </div>
            )}
          </div>

          <div className="space-y-4">
            <p className="text-sm text-[#C8D4E6] leading-relaxed">{meta.roleTitle}</p>

            <div className="flex flex-wrap gap-1.5">
              {meta.tags.map((tag) => (
                <span
                  key={tag}
                  className="px-2.5 py-1 text-[11px] rounded-md bg-[#192232] border border-[#233045] text-[#98A8BF]"
                >
                  {tag}
                </span>
              ))}
              {item.hasLivingVideo && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-md bg-[#10B981]/15 border border-[#10B981]/30 text-[#6EE7B7]">
                  <Film className="w-3 h-3" />
                  {bi('Living Video', '动态真人底片')}
                </span>
              )}
            </div>

            <div className="p-3 rounded-xl bg-[#0B0F17] border border-[#1B2536] space-y-2">
              <div className="text-[11px] font-medium text-[#8496B0] flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-[#0EA5E9]" />
                {bi('Sample Greeting', '试听台词')}
              </div>
              <p className="text-xs text-[#E8EEF7] italic leading-relaxed">
                “{meta.greeting}”
              </p>
              <button
                type="button"
                disabled={loading || Boolean(loadError)}
                onClick={handleTogglePreviewSpeech}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-[#192232] hover:bg-[#233045] disabled:opacity-50 border border-[#233045] text-[#E8EEF7] transition-colors"
              >
                {isSpeaking ? (
                  <>
                    <Square className="w-3.5 h-3.5 text-rose-400" />
                    {bi('Stop Preview', '停止试听')}
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 text-[#0EA5E9]" />
                    {bi('Play Voice & Lip-Sync Preview', '试听语音与口型动画')}
                  </>
                )}
              </button>
            </div>

            {installingPct !== null ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[#38BDF8]">
                  <span>{bi('Saving to local browser storage...', '正在保存到本地浏览器...')}</span>
                  <span className="font-mono">{installingPct}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#192232] overflow-hidden">
                  <div
                    className="h-full bg-[#0EA5E9] transition-all duration-200"
                    style={{width: `${installingPct}%`}}
                  />
                </div>
              </div>
            ) : isInstalled ? (
              <button
                type="button"
                onClick={() => {
                  clockRef.current?.stop();
                  onUseInstalled();
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-[#10B981] hover:bg-[#34D399] text-[#0B0F17] transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" />
                {bi('Already Saved · Use This Tutor', '已保存到本地 · 立即使用')}
              </button>
            ) : (
              <button
                type="button"
                disabled={loading || Boolean(loadError)}
                onClick={() => {
                  clockRef.current?.stop();
                  void onInstallAndUse();
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-[#0EA5E9] hover:bg-[#38BDF8] disabled:opacity-50 text-[#0B0F17] transition-colors"
              >
                <Download className="w-4 h-4" />
                {bi('Satisfied · Save to Local Browser & Use', '满意，保存到本地浏览器并使用')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function TutorGalleryView({
  catalog,
  activeTutorId,
  installedTutorIds,
  bundles,
  storageHealth,
  onSelectTutor,
  onInstallTutor,
  onUninstallTutor,
  onGoToLiveTutor,
}: TutorGalleryViewProps) {
  const {bi} = useLanguage();
  const [filter, setFilter] = useState<'all' | 'installed'>('all');
  const [previewItem, setPreviewItem] = useState<SiteTutorCatalogItem | null>(null);
  const [installingMap, setInstallingMap] = useState<Partial<Record<TutorId, number>>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const publishedCatalog = useMemo(
    () => catalog.filter((item) => item.published !== false),
    [catalog]
  );

  const visibleItems = useMemo(() => {
    if (filter === 'installed') {
      return publishedCatalog.filter((item) => installedTutorIds.includes(item.id));
    }
    return publishedCatalog;
  }, [publishedCatalog, filter, installedTutorIds]);

  async function handleInstall(item: SiteTutorCatalogItem, openLiveAfter = false) {
    setErrorMsg(null);
    setStatusMsg(null);
    setInstallingMap((prev) => ({...prev, [item.id]: 5}));
    try {
      await onInstallTutor(item.id, item, (pct) => {
        setInstallingMap((prev) => ({...prev, [item.id]: pct}));
      });
      setStatusMsg(
        bi(
          `${item.displayName} has been saved to your local browser storage.`,
          `已将「${item.displayName}」安装并保存到你的本地浏览器存储。`
        )
      );
      if (openLiveAfter) {
        setPreviewItem(null);
        onSelectTutor(item.id);
        onGoToLiveTutor();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : bi('Failed to install tutor assets.', '安装虚拟外教素材失败，请稍后重试。')
      );
    } finally {
      setInstallingMap((prev) => {
        const next = {...prev};
        delete next[item.id];
        return next;
      });
    }
  }

  async function handleUninstall(item: SiteTutorCatalogItem) {
    setErrorMsg(null);
    await onUninstallTutor(item.id);
    setStatusMsg(
      bi(
        `Removed local cached copy of ${item.displayName}.`,
        `已清除「${item.displayName}」的本地浏览器缓存。`
      )
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-8 space-y-6">
      {/* Header & Storage Summary */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0EA5E9]/10 border border-[#0EA5E9]/30 text-xs font-medium text-[#38BDF8]">
            <Sparkles className="w-3.5 h-3.5" />
            {bi('Virtual English Tutor Gallery', '虚拟英语外教库')}
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#E8EEF7]">
            {bi('Choose & Install Your Virtual Tutor', '选择并安装你的虚拟英语外教')}
          </h1>
          <p className="text-sm text-[#98A8BF] max-w-2xl">
            {bi(
              'Preview any tutor’s real-time lip-sync and voice first. When you find one you like, save it to your browser’s local storage for instant offline-ready practice.',
              '先点击「预览效果」试听语音与实时口型动画；如果满意，点击「保存到本地」即可持久化缓存在你的浏览器中，随时秒开练习。'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#111722] border border-[#233045] text-xs text-[#98A8BF]">
            <HardDrive className="w-4 h-4 text-[#0EA5E9]" />
            <span>
              {bi(
                `${installedTutorIds.length} installed locally`,
                `本地已安装 ${installedTutorIds.length} 位外教`
              )}
            </span>
            {storageHealth.usageBytes !== null && (
              <span className="text-[#6E819E] font-mono">
                · {formatBytes(storageHealth.usageBytes)}
              </span>
            )}
          </div>

          <div className="inline-flex items-center p-1 rounded-xl bg-[#111722] border border-[#233045]">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                filter === 'all'
                  ? 'bg-[#0EA5E9] text-[#0B0F17]'
                  : 'text-[#98A8BF] hover:text-[#E8EEF7]'
              }`}
            >
              {bi(`All (${publishedCatalog.length})`, `全部外教 (${publishedCatalog.length})`)}
            </button>
            <button
              type="button"
              onClick={() => setFilter('installed')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                filter === 'installed'
                  ? 'bg-[#0EA5E9] text-[#0B0F17]'
                  : 'text-[#98A8BF] hover:text-[#E8EEF7]'
              }`}
            >
              {bi(
                `Saved Locally (${installedTutorIds.length})`,
                `本地已保存 (${installedTutorIds.length})`
              )}
            </button>
          </div>
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-3 rounded-xl bg-[#10B981]/10 border border-[#10B981]/35 text-xs text-[#6EE7B7] flex items-center justify-between gap-3">
          <span>{statusMsg}</span>
          <button
            type="button"
            onClick={() => setStatusMsg(null)}
            className="text-[#6EE7B7]/80 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-300 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-300/80 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Tutor Cards Grid */}
      {visibleItems.length === 0 ? (
        <div className="bg-[#111722] border border-[#233045] rounded-2xl px-6 py-16 text-center space-y-3">
          <p className="text-sm font-semibold text-[#E8EEF7]">
            {filter === 'installed'
              ? bi('No tutors saved locally yet.', '你还没有在本地保存任何虚拟外教。')
              : bi('No virtual tutors published yet.', '当前暂无已发布的虚拟外教。')}
          </p>
          {filter === 'installed' && (
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#0B0F17] hover:bg-[#38BDF8] transition-colors"
            >
              {bi('Browse All Tutors', '浏览全部外教')}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {visibleItems.map((item) => {
            const isInstalled = installedTutorIds.includes(item.id);
            const isActive = activeTutorId === item.id;
            const installingPct = installingMap[item.id] ?? null;
            const bundle = bundles[item.id];
            const meta = getTutorDisplayMeta(item.id, bundle, item);
            const avatarSrc =
              bundle?.basePlateDataUrl || item.avatarUrl || meta.starterPortraitUrl;

            return (
              <div
                key={item.id}
                className={`group bg-[#111722] rounded-2xl border overflow-hidden flex flex-col transition-all ${
                  isActive
                    ? 'border-[#0EA5E9] ring-1 ring-[#0EA5E9]/40'
                    : 'border-[#233045] hover:border-[#344766]'
                }`}
              >
                {/* Avatar Square */}
                <div className="relative aspect-square bg-[#0B0F17] overflow-hidden">
                  <img
                    src={avatarSrc}
                    alt={meta.displayName}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                    loading="lazy"
                  />

                  <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
                    {isActive && (
                      <span className="px-2.5 py-1 text-[11px] font-semibold rounded-full bg-[#0EA5E9] text-[#0B0F17] shadow">
                        {bi('Active', '当前使用')}
                      </span>
                    )}
                    {isInstalled && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-full bg-[#10B981]/90 text-[#0B0F17] shadow">
                        <CheckCircle2 className="w-3 h-3" />
                        {bi('Saved Locally', '已存本地')}
                      </span>
                    )}
                  </div>

                  {item.hasLivingVideo && (
                    <span className="absolute top-3 right-3 inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded-full bg-black/65 text-[#E8EEF7] backdrop-blur-sm">
                      <Film className="w-3 h-3 text-[#34D399]" />
                      {bi('Video', '动态底片')}
                    </span>
                  )}
                </div>

                {/* Details */}
                <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-base font-bold text-[#E8EEF7] truncate">
                        {meta.displayName}
                      </h2>
                      <span className="text-[11px] text-[#98A8BF] shrink-0">
                        {meta.gender === 'female' ? bi('Female', '女') : bi('Male', '男')} ·{' '}
                        {meta.age}
                      </span>
                    </div>
                    <div className="text-[11px] font-medium text-[#38BDF8]">{meta.accent}</div>
                    <p className="text-xs text-[#98A8BF] line-clamp-2 leading-relaxed">
                      {meta.roleTitle}
                    </p>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {meta.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 text-[10px] rounded bg-[#192232] text-[#98A8BF]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="space-y-2 pt-2 border-t border-[#1B2536]">
                    {installingPct !== null ? (
                      <div className="space-y-1.5 py-1">
                        <div className="flex items-center justify-between text-[11px] text-[#38BDF8]">
                          <span>{bi('Installing...', '正在保存到本地...')}</span>
                          <span className="font-mono">{installingPct}%</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[#192232] overflow-hidden">
                          <div
                            className="h-full bg-[#0EA5E9] transition-all duration-200"
                            style={{width: `${installingPct}%`}}
                          />
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewItem(item)}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#38BDF8]" />
                            {bi('Preview', '预览效果')}
                          </button>

                          {isInstalled ? (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectTutor(item.id);
                                onGoToLiveTutor();
                              }}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#10B981] hover:bg-[#34D399] text-[#0B0F17] transition-colors"
                            >
                              <Play className="w-3.5 h-3.5" />
                              {isActive ? bi('Open Live', '进入课堂') : bi('Use Tutor', '使用外教')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleInstall(item, false)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                              {bi('Install', '存到本地')}
                            </button>
                          )}
                        </div>

                        {isInstalled && (
                          <button
                            type="button"
                            onClick={() => void handleUninstall(item)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg text-[#8496B0] hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                          >
                            <Trash2 className="w-3 h-3" />
                            {bi('Remove Local Copy', '移除本地缓存')}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Interactive Live Preview Modal */}
      {previewItem && (
        <TutorPreviewModal
          item={previewItem}
          isInstalled={installedTutorIds.includes(previewItem.id)}
          existingBundle={bundles[previewItem.id]}
          installingPct={installingMap[previewItem.id] ?? null}
          onClose={() => setPreviewItem(null)}
          onInstallAndUse={() => handleInstall(previewItem, true)}
          onUseInstalled={() => {
            onSelectTutor(previewItem.id);
            setPreviewItem(null);
            onGoToLiveTutor();
          }}
        />
      )}
    </div>
  );
}

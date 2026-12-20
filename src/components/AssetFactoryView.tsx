import React, {useRef, useState} from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Database,
  Download,
  FileArchive,
  FileJson,
  FileText,
  Film,
  FolderUp,
  HardDrive,
  Image as ImageIcon,
  Lock,
  Play,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  CORE_FRAME_SLOT_IDS,
  ExtractedVideoFrame,
  FRAME_SLOT_IDS,
  FrameSlotId,
  LipLandmarks,
  MouthRoi,
  NATURAL_KEY_SLOT_IDS,
  PromptStyle,
  TutorBundle,
  TUTOR_IDS,
  TutorId,
} from '../types/tutor';
import {
  CORE_VISEME_SPECS,
  NATURAL_KEY_VISEME_SPECS,
  getTutorDisplayMeta,
  TUTOR_PRESETS,
  VISEME_SPECS,
  buildGoogleFlowPromptSheet,
  getVisemePrompt,
} from '../data/tutorPresets';
import {
  BrowserStorageHealth,
  DB_NAME,
  STORE_NAME,
  StoredAssetRecord,
  downloadStoredAsset,
  exportBundleAsJson,
  exportBundleAsZip,
  formatBytes,
  getBundleTotalBytes,
  importBundleFromFile,
  listStoredBundleAssets,
  matchFilenameToSlot,
  normalizeImageTo512,
} from '../storage/bundleStorage';
import type {AutoSaveState} from '../App';
import {RoiLandmarkEditor} from './RoiLandmarkEditor';
import {VideoAssetExtractor} from './VideoAssetExtractor';
import {LivingVideoBasePanel} from './LivingVideoBasePanel';
import {useLanguage} from '../i18n/LanguageContext';

interface AssetFactoryViewProps {
  activeTutorId: TutorId;
  onSelectTutor: (id: TutorId) => void;
  bundles: Record<TutorId, TutorBundle>;
  onUpdateBundle: (tutorId: TutorId, updater: (prev: TutorBundle) => TutorBundle) => void;
  onSaveBundle: (tutorId: TutorId) => Promise<void>;
  onResetBundle: (tutorId: TutorId) => Promise<void>;
  onGoToLiveTutor: () => void;
  autoSaveState: AutoSaveState;
  lastSavedAt: number | null;
  storageError: string | null;
  storageHealth: BrowserStorageHealth;
  onRequestPersistentStorage: () => Promise<BrowserStorageHealth>;
}

type AssetSourceMode = 'pictures' | 'video';
type FactoryStep = 'base' | 'visemes' | 'roi' | 'storage';

function formatSavedTime(ts: number | null): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function AssetFactoryView({
  activeTutorId,
  onSelectTutor,
  bundles,
  onUpdateBundle,
  onSaveBundle,
  onResetBundle,
  onGoToLiveTutor,
  autoSaveState,
  lastSavedAt,
  storageError,
  storageHealth,
  onRequestPersistentStorage,
}: AssetFactoryViewProps) {
  const {bi} = useLanguage();
  const [sourceMode, setSourceMode] = useState<AssetSourceMode>('pictures');
  const [step, setStep] = useState<FactoryStep>('base');
  const [videoSubView, setVideoSubView] = useState<'extract' | 'roi' | 'storage'>('extract');
  const [promptStyle, setPromptStyle] = useState<PromptStyle>('natural');
  const [frameFilter, setFrameFilter] = useState<'all' | 'core' | 'key'>('core');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bulkSummary, setBulkSummary] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const baseFileRef = useRef<HTMLInputElement | null>(null);
  const bulkFileRef = useRef<HTMLInputElement | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const bundle = bundles[activeTutorId];
  const preset = getTutorDisplayMeta(activeTutorId, bundle);
  const basePrompt = bundle.customBasePrompt ?? preset.basePortraitPrompt;

  const uploadedCoreCount = CORE_FRAME_SLOT_IDS.filter((id) =>
    Boolean(bundle.frames[id]?.imageDataUrl)
  ).length;
  const uploadedNaturalCount = NATURAL_KEY_SLOT_IDS.filter((id) =>
    Boolean(bundle.frames[id]?.imageDataUrl)
  ).length;
  const uploadedVisemeCount = uploadedCoreCount + uploadedNaturalCount;
  const progressPct = Math.round((uploadedVisemeCount / FRAME_SLOT_IDS.length) * 100);

  const storedAssets = listStoredBundleAssets(bundle);
  const activeBundleBytes = getBundleTotalBytes(bundle);
  const allTutorStorageStats = TUTOR_IDS.map((tid) => ({
    id: tid,
    count: listStoredBundleAssets(bundles[tid]).length,
    bytes: getBundleTotalBytes(bundles[tid]),
  }));

  const specLabelById = new Map<string, string>(
    VISEME_SPECS.map((s) => [s.id, s.name])
  );

  function flashStatus(msg: string) {
    setErrorMessage(null);
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage((curr) => (curr === msg ? null : curr));
    }, 3500);
  }

  async function copyToClipboard(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 1800);
    } catch {
      setErrorMessage(
        bi(
          'Clipboard access was blocked by the browser. Select and copy manually.',
          '浏览器拦截了剪贴板访问，请手动选中复制。'
        )
      );
    }
  }

  function handleDownloadPromptSheet(onlyKeyFrames = false) {
    const content = buildGoogleFlowPromptSheet(activeTutorId, basePrompt, {
      promptStyle,
      onlyKeyFrames,
    });
    const blob = new Blob([content], {type: 'text/plain;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const suffix = onlyKeyFrames ? '6-key-natural-prompts' : `${promptStyle}-prompts`;
    a.download = `${preset.displayName.toLowerCase()}-google-flow-${suffix}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    flashStatus(
      bi(
        `Downloaded ${promptStyle === 'natural' ? 'Natural Conversation' : 'Clear Teaching'} prompt sheet for ${preset.displayName}.`,
        `已下载 ${preset.displayName} 的${promptStyle === 'natural' ? '自然对话' : '清晰教学'}提示词清单。`
      )
    );
  }

  async function handleCopyAllPrompts(onlyKeyFrames = false) {
    const content = buildGoogleFlowPromptSheet(activeTutorId, basePrompt, {
      promptStyle,
      onlyKeyFrames,
    });
    const copyKey = onlyKeyFrames ? 'KEY_PROMPTS' : 'ALL_PROMPTS';
    await copyToClipboard(content, copyKey);
    flashStatus(
      onlyKeyFrames
        ? bi(
            `Copied 6 Natural Key prompts (V02_natural.png–V10_natural.png) for ${preset.displayName}.`,
            `已复制 ${preset.displayName} 的 6 个自然关键帧提示词（V02_natural.png–V10_natural.png）。`
          )
        : bi(
            `Copied ${promptStyle === 'natural' ? '12 Natural Conversation' : '18 Dual-Track (12 Teaching + 6 Natural)'} prompts + base prompt for ${preset.displayName}.`,
            `已复制 ${preset.displayName} 的 ${promptStyle === 'natural' ? '12 个纯自然对话' : '18 个双轨（12 清晰教学 + 6 自然关键）'}提示词及基础人像提示词。`
          )
    );
  }

  async function handleBasePortraitUpload(file: File | undefined) {
    if (!file) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const normalizedUrl = await normalizeImageTo512(file);
      onUpdateBundle(activeTutorId, (prev) => ({
        ...prev,
        basePlateDataUrl: normalizedUrl,
        basePlateFileName: file.name,
        baseLocked: false,
        updatedAt: Date.now(),
      }));
      flashStatus(
        bi(
          `Uploaded "${file.name}" and auto-saved to local browser storage (IndexedDB).`,
          `已上传 “${file.name}” 并自动保存至浏览器本地存储（IndexedDB）。`
        )
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : bi('Failed to read portrait image.', '读取人像图片失败。')
      );
    } finally {
      setIsBusy(false);
    }
  }

  async function handleVisemeSlotUpload(slotId: FrameSlotId, file: File | undefined) {
    if (!file) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const normalizedUrl = await normalizeImageTo512(file);
      onUpdateBundle(activeTutorId, (prev) => ({
        ...prev,
        updatedAt: Date.now(),
        frames: {
          ...prev.frames,
          [slotId]: {
            id: slotId,
            imageDataUrl: normalizedUrl,
            uploadedAt: Date.now(),
            fileName: file.name,
          },
        },
      }));
      flashStatus(
        bi(
          `Assigned "${file.name}" to ${slotId} and auto-saved to browser storage.`,
          `已将 “${file.name}” 分配至 ${slotId} 并自动保存至浏览器本地存储。`
        )
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : bi(`Failed to load ${slotId} image.`, `加载 ${slotId} 图片失败。`)
      );
    } finally {
      setIsBusy(false);
    }
  }

  async function handleBulkFiles(files: FileList | File[]) {
    const fileArray = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (fileArray.length === 0) {
      setErrorMessage(bi('No image files detected in selection.', '所选文件中未检测到图片。'));
      return;
    }

    setIsBusy(true);
    setErrorMessage(null);
    const matchedNames: string[] = [];
    const unmatchedNames: string[] = [];

    let nextBase: {url: string; name: string} | null = null;
    const nextFrames: Partial<Record<FrameSlotId, {url: string; name: string}>> = {};

    try {
      for (const file of fileArray) {
        const slot = matchFilenameToSlot(file.name);
        if (!slot) {
          unmatchedNames.push(file.name);
          continue;
        }
        const normalizedUrl = await normalizeImageTo512(file);
        if (slot === 'BASE') {
          nextBase = {url: normalizedUrl, name: file.name};
          matchedNames.push(`BASE ← ${file.name}`);
        } else {
          nextFrames[slot] = {url: normalizedUrl, name: file.name};
          matchedNames.push(`${slot} ← ${file.name}`);
        }
      }

      onUpdateBundle(activeTutorId, (prev) => {
        const updatedFrames = {...prev.frames};
        for (const [slotKey, payload] of Object.entries(nextFrames)) {
          if (!payload) continue;
          const sid = slotKey as FrameSlotId;
          updatedFrames[sid] = {
            id: sid,
            imageDataUrl: payload.url,
            uploadedAt: Date.now(),
            fileName: payload.name,
          };
        }
        return {
          ...prev,
          basePlateDataUrl: nextBase ? nextBase.url : prev.basePlateDataUrl,
          basePlateFileName: nextBase ? nextBase.name : prev.basePlateFileName,
          baseLocked: nextBase ? true : prev.baseLocked,
          frames: updatedFrames,
          updatedAt: Date.now(),
        };
      });

      const summaryParts: string[] = [];
      if (matchedNames.length > 0) {
        summaryParts.push(
          bi(
            `Mapped ${matchedNames.length} file${matchedNames.length === 1 ? '' : 's'} and auto-saved to local browser storage.`,
            `已自动匹配 ${matchedNames.length} 个文件并保存至浏览器本地存储。`
          )
        );
      }
      if (unmatchedNames.length > 0) {
        summaryParts.push(
          bi(
            `Skipped ${unmatchedNames.length} unrecognized filename(s): ${unmatchedNames.slice(0, 4).join(', ')} (name files V00.png–V10.png, BLINK.png, V02_natural.png–V10_natural.png, or base.png).`,
            `已跳过 ${unmatchedNames.length} 个未识别文件名：${unmatchedNames.slice(0, 4).join(', ')}（请命名为 V00.png–V10.png、BLINK.png、V02_natural.png–V10_natural.png 或 base.png）。`
          )
        );
      }
      setBulkSummary(summaryParts.join(' '));
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : bi('Bulk image upload failed.', '批量上传图片失败。')
      );
    } finally {
      setIsBusy(false);
    }
  }

  function handleUseBaseAsV00() {
    if (!bundle.basePlateDataUrl) {
      setErrorMessage(
        bi(
          'Upload a Base Portrait in Step 1 first to copy it into V00.',
          '请先在步骤 1 上传基础人像，再复制到 V00。'
        )
      );
      return;
    }
    onUpdateBundle(activeTutorId, (prev) => ({
      ...prev,
      updatedAt: Date.now(),
      frames: {
        ...prev.frames,
        V00: {
          id: 'V00',
          imageDataUrl: prev.basePlateDataUrl,
          uploadedAt: Date.now(),
          fileName: prev.basePlateFileName ? `${prev.basePlateFileName} (copied)` : 'base.png',
        },
      },
    }));
    flashStatus(
      bi(
        'Copied locked Base Portrait into V00 (Rest / Silence).',
        '已将基础人像复制到 V00（静默闭口）。'
      )
    );
  }

  async function handleSaveClick() {
    setIsBusy(true);
    try {
      await onSaveBundle(activeTutorId);
      flashStatus(
        bi(
          `Saved ${preset.displayName}'s bundle to IndexedDB.`,
          `已将 ${preset.displayName} 的素材包保存至本地 IndexedDB。`
        )
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : bi('Failed to save to IndexedDB.', '保存到本地 IndexedDB 失败。')
      );
    } finally {
      setIsBusy(false);
    }
  }

  async function handleExportZip() {
    setIsBusy(true);
    try {
      await exportBundleAsZip(bundle);
      flashStatus(
        bi(
          `Exported ${bundle.id}-viseme-bundle.zip.`,
          `已导出 ${bundle.id}-viseme-bundle.zip。`
        )
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : bi('Failed to create ZIP archive.', '创建 ZIP 备份失败。')
      );
    } finally {
      setIsBusy(false);
    }
  }

  function handleExportJson() {
    exportBundleAsJson(bundle);
    flashStatus(
      bi(
        `Exported ${bundle.id}-viseme-bundle.json.`,
        `已导出 ${bundle.id}-viseme-bundle.json。`
      )
    );
  }

  async function handleImportBundle(file: File | undefined) {
    if (!file) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const imported = await importBundleFromFile(file, activeTutorId);
      onUpdateBundle(activeTutorId, () => imported);
      await onSaveBundle(activeTutorId);
      flashStatus(
        bi(
          `Imported "${file.name}" into ${preset.displayName} and saved to local browser storage.`,
          `已将 “${file.name}” 导入至 ${preset.displayName} 并保存至浏览器本地存储。`
        )
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : bi('Failed to import bundle file.', '导入素材包失败。')
      );
    } finally {
      setIsBusy(false);
    }
  }

  function handleRemoveStoredAsset(record: StoredAssetRecord) {
    if (record.slotId === 'BASE') {
      onUpdateBundle(activeTutorId, (prev) => ({
        ...prev,
        basePlateDataUrl: null,
        basePlateFileName: undefined,
        baseLocked: false,
        updatedAt: Date.now(),
      }));
      flashStatus(
        bi(
          'Removed Base Portrait from local browser storage.',
          '已从浏览器本地存储移除基础人像。'
        )
      );
      return;
    }

    const slotId = record.slotId;
    onUpdateBundle(activeTutorId, (prev) => ({
      ...prev,
      updatedAt: Date.now(),
      frames: {
        ...prev.frames,
        [slotId]: {
          id: slotId,
          imageDataUrl: null,
          uploadedAt: null,
        },
      },
    }));
    flashStatus(
      bi(
        `Removed ${slotId} from local browser storage.`,
        `已从浏览器本地存储移除 ${slotId}。`
      )
    );
  }

  async function handleEnablePersistentStorage() {
    const result = await onRequestPersistentStorage();
    if (result.persisted) {
      flashStatus(
        bi(
          'Browser persistent storage enabled — uploaded files are protected from automatic eviction.',
          '已开启浏览器持久化存储保护，已上传素材不易被系统自动清理。'
        )
      );
    } else {
      flashStatus(
        bi(
          'Browser kept standard storage mode. Use Export ZIP anytime to save an offline backup.',
          '浏览器保持标准存储模式。建议随时使用“导出 ZIP”保存本地备份。'
        )
      );
    }
  }

  function handleUpdateRoi(roi: MouthRoi) {
    onUpdateBundle(activeTutorId, (prev) => ({
      ...prev,
      mouthRoi: roi,
      updatedAt: Date.now(),
    }));
  }

  function handleUpdateLandmarks(landmarks: LipLandmarks) {
    onUpdateBundle(activeTutorId, (prev) => ({
      ...prev,
      lipLandmarks: landmarks,
      updatedAt: Date.now(),
    }));
  }

  function handleResetAlignment() {
    onUpdateBundle(activeTutorId, (prev) => ({
      ...prev,
      mouthRoi: {...preset.defaultMouthRoi},
      lipLandmarks: {
        leftCorner: {...preset.defaultLipLandmarks.leftCorner},
        rightCorner: {...preset.defaultLipLandmarks.rightCorner},
        upperLip: {...preset.defaultLipLandmarks.upperLip},
        lowerLip: {...preset.defaultLipLandmarks.lowerLip},
        philtrum: {...preset.defaultLipLandmarks.philtrum},
        chin: {...preset.defaultLipLandmarks.chin},
      },
      updatedAt: Date.now(),
    }));
    flashStatus(
      bi(
        'Restored default 200×160 ROI and lip landmarks.',
        '已恢复默认 200×160 嘴部区域与 6 个唇部锚点。'
      )
    );
  }

  function handleApplyExtractedVideoFrames({
    baseFrame,
    frames,
    videoFileName,
  }: {
    baseFrame: ExtractedVideoFrame | null;
    frames: ExtractedVideoFrame[];
    videoFileName: string;
  }) {
    const now = Date.now();
    onUpdateBundle(activeTutorId, (prev) => {
      const nextFrames = {...prev.frames};
      for (const item of frames) {
        if (item.slotId === 'BASE') continue;
        const sid = item.slotId as FrameSlotId;
        nextFrames[sid] = {
          id: sid,
          imageDataUrl: item.imageDataUrl,
          uploadedAt: now,
          fileName: `${sid}.png (${videoFileName} @ ${(item.timestampMs / 1000).toFixed(2)}s)`,
        };
      }
      return {
        ...prev,
        basePlateDataUrl: baseFrame ? baseFrame.imageDataUrl : prev.basePlateDataUrl,
        basePlateFileName: baseFrame
          ? `base.png (${videoFileName} @ ${(baseFrame.timestampMs / 1000).toFixed(2)}s)`
          : prev.basePlateFileName,
        baseLocked: baseFrame ? true : prev.baseLocked,
        frames: nextFrames,
        updatedAt: now,
      };
    });

    flashStatus(
      bi(
        `Saved ${frames.length} extracted video frames${
          baseFrame ? ' + Base Portrait' : ''
        } for ${preset.displayName} to local browser storage.`,
        `已为 ${preset.displayName} 保存 ${frames.length} 张视频提取帧${
          baseFrame ? ' + 基础人像' : ''
        }至浏览器本地存储。`
      )
    );
  }

  return (
    <div className="max-w-[1380px] mx-auto px-6 py-8 space-y-8">
      {/* Top Studio Header & Tutor Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-6 border-b border-[#1B2536]">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2 text-xs text-[#98A8BF]">
            <span>{bi('Asset Factory Mode', '素材工厂模式')}</span>
            <span aria-hidden="true">·</span>
            <span>{bi('From Pictures or 8s Short Video', '支持静帧图片或 8 秒短视频')}</span>
            <span aria-hidden="true">·</span>
            <span>{bi('Auto-Saved Locally', '自动保存至本地')}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#E8EEF7] font-display">
            {bi('Character & Phonetic Viseme Authoring', '数字人形象与音素口型制作')}
          </h1>
          <p className="text-sm text-[#98A8BF] leading-relaxed">
            {bi(
              'Build your 18-frame local 30 FPS Canvas rig either from individual Google Flow still images or by extracting all 18 viseme and blink frames directly from one 8-second slow-spoken Google Flow video.',
              '通过上传单张 Google Flow 静帧图片，或从一段 8 秒慢速朗读的 Google Flow 短视频中自动提取全部 18 个口型与眨眼帧，构建本地 30 FPS 数字人。'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* 10-Slot Tutor Switcher */}
          <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-[#131A26] border border-[#233045]">
            {TUTOR_IDS.map((tid, idx) => {
              const b = bundles[tid];
              const p = getTutorDisplayMeta(tid, b);
              const active = activeTutorId === tid;
              const assetCount = listStoredBundleAssets(b).length;
              const hasAssets = assetCount > 0 || Boolean(b.livingVideo);
              return (
                <button
                  key={tid}
                  type="button"
                  onClick={() => onSelectTutor(tid)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#0EA5E9] text-[#0B0F17]'
                      : hasAssets
                        ? 'bg-[#192232] text-[#E8EEF7] hover:bg-[#233045]'
                        : 'text-[#8496B0] hover:text-[#E8EEF7]'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      hasAssets
                        ? p.published
                          ? 'bg-[#10B981]'
                          : 'bg-[#F59E0B]'
                        : 'bg-[#3A4A63]'
                    }`}
                  />
                  <span>
                    {idx + 1}. {p.displayName}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onGoToLiveTutor}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 text-[#0EA5E9]" />
            {bi('Test in Live Tutor', '前往实时导师测试')}
          </button>
        </div>
      </div>

      {/* Admin Tutor Profile & Publishing Metadata Card */}
      <div className="bg-[#111722] border border-[#233045] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#E8EEF7]">
              {bi(
                `Virtual Tutor Profile (${activeTutorId})`,
                `虚拟教师基础资料与上架状态（槽位 ${TUTOR_IDS.indexOf(activeTutorId) + 1} / ${activeTutorId}）`
              )}
            </h2>
            <p className="text-xs text-[#8496B0] mt-0.5">
              {bi(
                'Users see this name, accent, bio, and tags in the Tutor Selection Gallery.',
                '以下名称、口音、简介与标签会展示在用户前台的「选择外教」页面中。'
              )}
            </p>
          </div>
          <label className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#131A26] border border-[#233045] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={preset.published}
              onChange={(e) =>
                onUpdateBundle(activeTutorId, (prev) => ({
                  ...prev,
                  profile: {
                    ...prev.profile,
                    published: e.target.checked,
                  },
                }))
              }
              className="accent-[#10B981] w-4 h-4"
            />
            <span className="text-xs font-medium text-[#E8EEF7]">
              {preset.published
                ? bi('Published (Visible to Users)', '已上架（用户可见）')
                : bi('Draft (Hidden from Users)', '草稿（前台隐藏）')}
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#98A8BF]">
              {bi('Display Name', '外教名称')}
            </span>
            <input
              type="text"
              value={preset.displayName}
              onChange={(e) =>
                onUpdateBundle(activeTutorId, (prev) => ({
                  ...prev,
                  profile: {...prev.profile, displayName: e.target.value},
                }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B0F17] border border-[#233045] text-[#E8EEF7] focus:outline-none focus:border-[#0EA5E9]"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#98A8BF]">
              {bi('Voice Gender', '性别 / 语音声线')}
            </span>
            <select
              value={preset.gender}
              onChange={(e) =>
                onUpdateBundle(activeTutorId, (prev) => ({
                  ...prev,
                  profile: {
                    ...prev.profile,
                    gender: e.target.value === 'male' ? 'male' : 'female',
                  },
                }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B0F17] border border-[#233045] text-[#E8EEF7] focus:outline-none focus:border-[#0EA5E9]"
            >
              <option value="female">{bi('Female (女声)', '女 (Female)')}</option>
              <option value="male">{bi('Male (男声)', '男 (Male)')}</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#98A8BF]">
              {bi('Age', '年龄')}
            </span>
            <input
              type="number"
              min={18}
              max={80}
              value={preset.age}
              onChange={(e) =>
                onUpdateBundle(activeTutorId, (prev) => ({
                  ...prev,
                  profile: {
                    ...prev.profile,
                    age: Number(e.target.value) || preset.age,
                  },
                }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B0F17] border border-[#233045] text-[#E8EEF7] focus:outline-none focus:border-[#0EA5E9]"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#98A8BF]">
              {bi('Accent / Style', '口音风格')}
            </span>
            <input
              type="text"
              value={preset.accent}
              placeholder="General American / British RP"
              onChange={(e) =>
                onUpdateBundle(activeTutorId, (prev) => ({
                  ...prev,
                  profile: {...prev.profile, accent: e.target.value},
                }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B0F17] border border-[#233045] text-[#E8EEF7] focus:outline-none focus:border-[#0EA5E9]"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#98A8BF]">
              {bi('Short Bio / Role Title', '角色简介')}
            </span>
            <input
              type="text"
              value={preset.roleTitle}
              onChange={(e) =>
                onUpdateBundle(activeTutorId, (prev) => ({
                  ...prev,
                  profile: {...prev.profile, roleTitle: e.target.value},
                }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B0F17] border border-[#233045] text-[#E8EEF7] focus:outline-none focus:border-[#0EA5E9]"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[#98A8BF]">
              {bi('Tags (comma-separated)', '标签（英文逗号分隔）')}
            </span>
            <input
              type="text"
              value={preset.tags.join(', ')}
              onChange={(e) =>
                onUpdateBundle(activeTutorId, (prev) => ({
                  ...prev,
                  profile: {
                    ...prev.profile,
                    tags: e.target.value
                      .split(/[,，]/)
                      .map((s) => s.trim())
                      .filter(Boolean),
                  },
                }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B0F17] border border-[#233045] text-[#E8EEF7] focus:outline-none focus:border-[#0EA5E9]"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-[#98A8BF]">
            {bi('Preview & Welcome Greeting (English)', '预览试听台词 / 欢迎语（英文）')}
          </span>
          <input
            type="text"
            value={preset.greeting}
            onChange={(e) =>
              onUpdateBundle(activeTutorId, (prev) => ({
                ...prev,
                profile: {...prev.profile, greeting: e.target.value},
              }))
            }
            className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B0F17] border border-[#233045] text-[#E8EEF7] focus:outline-none focus:border-[#0EA5E9]"
          />
        </label>
      </div>

      {/* Progress & Local Browser Storage Utility Strip */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 bg-[#131A26] border border-[#233045] rounded-xl px-5 py-4">
        <div className="space-y-2 flex-1 min-w-[260px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#98A8BF]">
            <span className="font-semibold text-[#E8EEF7]">{preset.shortLabel}</span>
            <span aria-hidden="true">·</span>
            <span>
              {bi('Base Portrait', '基础人像')}:{' '}
              <strong className={bundle.basePlateDataUrl ? 'text-[#10B981]' : 'text-[#F59E0B]'}>
                {bundle.basePlateDataUrl
                  ? bundle.baseLocked
                    ? bi('Locked (High-Res)', '已锁定（高清）')
                    : bi('Uploaded (Unlocked)', '已上传（未锁定）')
                  : bi('Not Uploaded', '未上传')}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-[#E8EEF7]">
              {bi(
                `${uploadedVisemeCount} / ${FRAME_SLOT_IDS.length} Frames (${uploadedCoreCount}/12 Core · ${uploadedNaturalCount}/6 Natural Key)`,
                `${uploadedVisemeCount} / ${FRAME_SLOT_IDS.length} 帧（${uploadedCoreCount}/12 核心 · ${uploadedNaturalCount}/6 自然关键）`
              )}
            </span>
            {bundle.livingVideo && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[#38BDF8]">
                  {bi(
                    `Living Video (${bundle.livingVideo.tracks.length}f)`,
                    `动态视频底片 (${bundle.livingVideo.tracks.length} 帧)`
                  )}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              {autoSaveState === 'error' ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-[#EF4444]" />
                  <span className="text-[#FCA5A5] font-medium">{bi('Save Error', '保存失败')}</span>
                </>
              ) : autoSaveState === 'saving' ? (
                <>
                  <HardDrive className="w-3.5 h-3.5 text-[#0EA5E9]" />
                  <span className="text-[#38BDF8] font-medium">
                    {bi('Saving to Browser...', '正在保存至浏览器...')}
                  </span>
                </>
              ) : bundle.assetSource === 'site-default' ? (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span className="text-[#7DD3FC] font-medium">
                    {bi(
                      `Site Default (/tutors/${activeTutorId} · ${storedAssets.length} files)`,
                      `网站默认形象 (/tutors/${activeTutorId} · ${storedAssets.length} 个文件)`
                    )}
                  </span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5 text-[#10B981]" />
                  <span className="text-[#6EE7B7] font-medium">
                    {bi(
                      `Browser Cache (${storedAssets.length} file${storedAssets.length === 1 ? '' : 's'} · ${formatBytes(activeBundleBytes)})`,
                      `浏览器本地库 (${storedAssets.length} 个文件 · ${formatBytes(activeBundleBytes)})`
                    )}
                  </span>
                </>
              )}
            </span>
          </div>
          <div className="w-full h-1.5 bg-[#0B0F17] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#0EA5E9] transition-all duration-200"
              style={{width: `${progressPct}%`}}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (sourceMode === 'video') {
                setVideoSubView('storage');
              } else {
                setStep('storage');
              }
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              (sourceMode === 'pictures' && step === 'storage') ||
              (sourceMode === 'video' && videoSubView === 'storage')
                ? 'bg-[#0EA5E9]/15 border-[#0EA5E9]/60 text-[#38BDF8]'
                : 'bg-[#192232] hover:bg-[#233045] border-[#233045] text-[#E8EEF7]'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5 text-[#0EA5E9]" />
            {bi(`Saved Files (${storedAssets.length})`, `本地文件 (${storedAssets.length})`)}
          </button>

          <button
            type="button"
            onClick={() => void handleCopyAllPrompts(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
          >
            {copiedId === 'ALL_PROMPTS' ? (
              <Check className="w-3.5 h-3.5 text-[#10B981]" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-[#0EA5E9]" />
            )}
            {copiedId === 'ALL_PROMPTS'
              ? bi('Copied All', '已全部复制')
              : bi('Copy All Prompts', '复制全部提示词')}
          </button>

          <button
            type="button"
            onClick={() => handleDownloadPromptSheet(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5 text-[#98A8BF]" />
            {bi('Prompt Sheet (.txt)', '提示词表 (.txt)')}
          </button>

          <div className="h-5 w-px bg-[#233045] hidden sm:block mx-0.5" />

          <button
            type="button"
            onClick={handleSaveClick}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {bi('Save Now', '立即保存')}
          </button>

          <button
            type="button"
            onClick={handleExportZip}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
          >
            <FileArchive className="w-3.5 h-3.5 text-[#98A8BF]" />
            {bi('Export ZIP', '导出 ZIP')}
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
          >
            <FileJson className="w-3.5 h-3.5 text-[#98A8BF]" />
            {bi('Export JSON', '导出 JSON')}
          </button>

          <button
            type="button"
            onClick={() => importFileRef.current?.click()}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 rotate-180 text-[#98A8BF]" />
            {bi('Import', '导入')}
          </button>
          <input
            ref={importFileRef}
            type="file"
            accept=".zip,.json"
            className="hidden"
            onChange={(e) => {
              void handleImportBundle(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => {
              void onResetBundle(activeTutorId).then(() =>
                flashStatus(
                  bi(
                    `Cleared browser overrides for ${preset.displayName} (reverted to site default if installed).`,
                    `已清除 ${preset.displayName} 的浏览器本地修改（如站点已内置默认形象则自动恢复默认）。`
                  )
                )
              );
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg text-[#98A8BF] hover:text-[#EF4444] transition-colors whitespace-nowrap shrink-0"
            title={bi('Clear browser edits & restore website default if available', '清除浏览器修改并恢复网站默认形象（如有）')}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {bundle.assetSource === 'browser-db'
              ? bi('Restore Default', '恢复默认')
              : bi('Reset', '清空')}
          </button>
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {(statusMessage || errorMessage || storageError) && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs flex items-center justify-between gap-4 ${
            errorMessage || storageError
              ? 'bg-[#EF4444]/10 border-[#EF4444]/40 text-[#FCA5A5]'
              : 'bg-[#10B981]/10 border-[#10B981]/35 text-[#6EE7B7]'
          }`}
        >
          <span>{errorMessage || storageError || statusMessage}</span>
          <button
            type="button"
            onClick={() => {
              setErrorMessage(null);
              setStatusMessage(null);
            }}
            className="text-xs underline underline-offset-2 opacity-80 hover:opacity-100 whitespace-nowrap shrink-0"
          >
            {bi('Dismiss', '关闭')}
          </button>
        </div>
      )}

      {/* Two-Mode Authoring Source Switcher (From Pictures vs From Short Video) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#131A26] border border-[#233045] rounded-xl px-5 py-3.5">
        <div className="space-y-0.5">
          <div className="text-xs font-semibold text-[#E8EEF7]">
            {bi('Authoring Source', '素材制作方式')}
          </div>
          <p className="text-xs text-[#98A8BF]">
            {sourceMode === 'pictures'
              ? bi(
                  'Generate individual still frames in Google Flow and upload 18 picture slots.',
                  '在 Google Flow 中逐张生成静帧并上传至 18 个口型图片槽位。'
                )
              : bi(
                  'Generate one 8-second slow-spoken Google Flow video and extract all 18 frames from sound.',
                  '在 Google Flow 中生成一段 8 秒慢速朗读短视频，并按语音自动提取全部 18 帧。'
                )}
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-lg bg-[#0B0F17] border border-[#233045] shrink-0">
          <button
            type="button"
            onClick={() => setSourceMode('pictures')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              sourceMode === 'pictures'
                ? 'bg-[#0EA5E9] text-[#0B0F17]'
                : 'text-[#98A8BF] hover:text-[#E8EEF7]'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            {bi('From Pictures', '图片模式')}
          </button>
          <button
            type="button"
            onClick={() => setSourceMode('video')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              sourceMode === 'video'
                ? 'bg-[#0EA5E9] text-[#0B0F17]'
                : 'text-[#98A8BF] hover:text-[#E8EEF7]'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            {bi('From Short Video (8s)', '8 秒短视频模式')}
          </button>
        </div>
      </div>

      {/* Step Navigation Tabs — Adapts to Selected Source Mode */}
      {sourceMode === 'pictures' ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-[#1B2536] pb-4">
          {[
            {
              id: 'base' as FactoryStep,
              title: bi('01. Base Portrait Prompt & Upload', '01. 基础人像提示词与上传'),
              meta: bundle.baseLocked
                ? bi('Locked', '已锁定')
                : bundle.basePlateDataUrl
                  ? bi('Uploaded', '已上传')
                  : bi('Pending', '待上传'),
            },
            {
              id: 'visemes' as FactoryStep,
              title: bi('02. Viseme Prompt Pack & Upload', '02. 18 帧口型提示词与上传'),
              meta: `${uploadedVisemeCount}/${FRAME_SLOT_IDS.length}`,
            },
            {
              id: 'roi' as FactoryStep,
              title: bi('03. Mouth ROI, Landmarks & Cache', '03. 嘴部区域、锚点与缓存'),
              meta: `${bundle.mouthRoi.width}×${bundle.mouthRoi.height}`,
            },
            {
              id: 'storage' as FactoryStep,
              title: bi('04. Saved Local Files', '04. 已保存本地文件'),
              meta: `${storedAssets.length} · ${formatBytes(activeBundleBytes)}`,
            },
          ].map((tab) => {
            const active = step === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStep(tab.id)}
                className={`px-4 py-2.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-2.5 whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#192232] text-[#E8EEF7] border border-[#0EA5E9]/60'
                    : 'text-[#98A8BF] hover:text-[#E8EEF7] border border-transparent hover:bg-[#131A26]'
                }`}
              >
                <span>{tab.title}</span>
                <span className="text-xs font-mono tabular-nums text-[#6C7C94]">{tab.meta}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 border-b border-[#1B2536] pb-4">
          {[
            {
              id: 'extract' as const,
              title: bi('01. 8s Video Prompt & Sound Extraction', '01. 8 秒视频提示词与语音提取'),
              meta: bi('18 Frames + Base', '18 帧 + 基础人像'),
            },
            {
              id: 'roi' as const,
              title: bi('02. Mouth ROI, Landmarks & Cache', '02. 嘴部区域、锚点与缓存'),
              meta: `${bundle.mouthRoi.width}×${bundle.mouthRoi.height}`,
            },
            {
              id: 'storage' as const,
              title: bi('03. Saved Local Files', '03. 已保存本地文件'),
              meta: `${storedAssets.length} · ${formatBytes(activeBundleBytes)}`,
            },
          ].map((tab) => {
            const active = videoSubView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setVideoSubView(tab.id)}
                className={`px-4 py-2.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-2.5 whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#192232] text-[#E8EEF7] border border-[#0EA5E9]/60'
                    : 'text-[#98A8BF] hover:text-[#E8EEF7] border border-transparent hover:bg-[#131A26]'
                }`}
              >
                <span>{tab.title}</span>
                <span className="text-xs font-mono tabular-nums text-[#6C7C94]">{tab.meta}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* SHORT VIDEO MODE: 8s Prompt + Backend Sound Analysis + 19-Frame Nudge Studio */}
      {sourceMode === 'video' && videoSubView === 'extract' && (
        <VideoAssetExtractor
          activeTutorId={activeTutorId}
          bundle={bundle}
          onApplyExtractedFrames={handleApplyExtractedVideoFrames}
          onGoToRoi={() => setVideoSubView('roi')}
          onGoToLiveTutor={onGoToLiveTutor}
        />
      )}

      {/* STEP 1 (Pictures Mode): Living Video Base Upgrade + Base Plate Prompt & Manual Upload */}
      {sourceMode === 'pictures' && step === 'base' && (
        <div className="space-y-6">
          <LivingVideoBasePanel
            activeTutorId={activeTutorId}
            bundle={bundle}
            onUpdateBundle={onUpdateBundle}
            onStatusMessage={flashStatus}
            onErrorMessage={setErrorMessage}
            onGoToLiveTutor={onGoToLiveTutor}
          />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: 512x512 Base Plate Preview & Upload Dropzone */}
          <div className="lg:col-span-5 space-y-4">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleBasePortraitUpload(e.dataTransfer.files?.[0]);
              }}
              className="relative aspect-square w-full max-w-[480px] mx-auto rounded-xl overflow-hidden border border-[#233045] bg-[#131A26] flex flex-col items-center justify-center"
            >
              {bundle.basePlateDataUrl ? (
                <>
                  <img
                    src={bundle.basePlateDataUrl}
                    alt={`${preset.displayName} canonical 512x512 base portrait`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2">
                    <div className="text-xs text-[#E8EEF7] truncate">
                      {bundle.basePlateFileName || 'base.png'} · 512×512
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateBundle(activeTutorId, (prev) => ({
                            ...prev,
                            baseLocked: !prev.baseLocked,
                          }))
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          bundle.baseLocked
                            ? 'bg-[#10B981] text-[#0B0F17]'
                            : 'bg-[#0EA5E9] text-[#0B0F17]'
                        }`}
                      >
                        {bundle.baseLocked ? (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            {bi('Locked', '已锁定')}
                          </>
                        ) : (
                          <>
                            <Unlock className="w-3.5 h-3.5" />
                            {bi('Lock Portrait', '锁定人像')}
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="p-8 text-center space-y-4">
                  <div className="w-24 h-24 mx-auto rounded-full overflow-hidden border border-[#233045] opacity-80">
                    <img
                      src={preset.starterPortraitUrl}
                      alt={`Starter reference portrait for ${preset.displayName}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-[#E8EEF7]">
                      {bi(
                        `Upload ${preset.displayName}'s Google Flow Base Portrait`,
                        `上传 ${preset.displayName} 的 Google Flow 基础人像`
                      )}
                    </p>
                    <p className="text-xs text-[#98A8BF] max-w-xs mx-auto leading-relaxed">
                      {bi(
                        'Drag and drop a PNG, JPG, or WebP portrait here. Images are automatically center-cropped and preserved at up to 1024×1024 square resolution.',
                        '拖拽 PNG、JPG 或 WebP 人像到此处，系统将自动居中裁切并保留最高 1024×1024 正方形分辨率。'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => baseFileRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-4 h-4" />
                    {bi('Choose Base Portrait File', '选择基础人像文件')}
                  </button>
                </div>
              )}
            </div>

            <input
              ref={baseFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                void handleBasePortraitUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            {bundle.basePlateDataUrl && (
              <div className="flex items-center justify-between max-w-[480px] mx-auto gap-3">
                <button
                  type="button"
                  disabled={bundle.baseLocked}
                  onClick={() => baseFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#131A26] hover:bg-[#192232] border border-[#233045] text-[#E8EEF7] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {bi('Replace Portrait', '替换人像')}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={bundle.baseLocked}
                    onClick={() =>
                      onUpdateBundle(activeTutorId, (prev) => ({
                        ...prev,
                        basePlateDataUrl: null,
                        basePlateFileName: undefined,
                        baseLocked: false,
                      }))
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#98A8BF] hover:text-[#EF4444] disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {bi('Clear', '清除')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep('visemes')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
                  >
                    {bi('Continue to Step 2', '继续下一步')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right: Google Flow Base Portrait Prompt Card */}
          <div className="lg:col-span-7 space-y-5">
            <div className="bg-[#131A26] border border-[#233045] rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#E8EEF7] font-display">
                    {bi(
                      `Google Flow Prompt · ${preset.shortLabel}`,
                      `Google Flow 基础提示词 · ${preset.shortLabel}`
                    )}
                  </h2>
                  <p className="text-xs text-[#98A8BF] mt-0.5">
                    {bi(
                      'Generate at 1:1 square aspect ratio in Google Flow, save as ',
                      '在 Google Flow 中按 1:1 正方形比例生成，保存为 '
                    )}
                    <code className="text-[#E8EEF7]">base.png</code>
                    {bi(', and upload on the left.', ' 后在左侧上传。')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyToClipboard(basePrompt, 'BASE_PROMPT')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedId === 'BASE_PROMPT' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      {bi('Copied Prompt', '已复制提示词')}
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      {bi('Copy Prompt', '复制提示词')}
                    </>
                  )}
                </button>
              </div>

              <textarea
                value={basePrompt}
                onChange={(e) =>
                  onUpdateBundle(activeTutorId, (prev) => ({
                    ...prev,
                    customBasePrompt: e.target.value,
                  }))
                }
                rows={5}
                className="w-full rounded-lg bg-[#0B0F17] border border-[#233045] focus:border-[#0EA5E9] focus:outline-none p-4 text-sm font-mono text-[#E8EEF7] leading-relaxed resize-y"
              />

              <div className="flex items-center justify-between text-xs text-[#6C7C94]">
                <span>
                  {bi(
                    'You can customize age, clothing, or hair details before copying to Google Flow.',
                    '复制到 Google Flow 前可按需微调年龄、服饰或发型描述。'
                  )}
                </span>
                {bundle.customBasePrompt && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateBundle(activeTutorId, (prev) => ({
                        ...prev,
                        customBasePrompt: undefined,
                      }))
                    }
                    className="text-[#98A8BF] hover:text-[#E8EEF7] underline underline-offset-2 whitespace-nowrap shrink-0"
                  >
                    {bi('Restore Default Prompt', '恢复默认提示词')}
                  </button>
                )}
              </div>
            </div>

            <div className="bg-[#131A26] border border-[#233045] rounded-xl p-6 space-y-3">
              <h3 className="text-sm font-semibold text-[#E8EEF7] font-display">
                {bi('Recommended Google Flow Authoring Checklist', 'Google Flow 推荐制作步骤')}
              </h3>
              <ol className="space-y-2 text-xs text-[#98A8BF] leading-relaxed list-decimal list-inside">
                <li>
                  {bi(
                    'Generate the base headshot at 1:1 square with directly front-facing eye contact and a neutral, gently closed mouth.',
                    '以 1:1 正方形生成正面直视镜头、嘴部自然轻闭的基准人像。'
                  )}
                </li>
                <li>
                  {bi(
                    'Upload that portrait here and click Lock Portrait to establish your canonical plate.',
                    '在左侧上传该人像，并点击“锁定人像”确立基准底图。'
                  )}
                </li>
                <li>
                  {bi(
                    'Keep the exact same saved portrait attached as the reference image inside Google Flow for every viseme prompt in Step 2 so eyes, nose, lighting, and background stay pixel-aligned.',
                    '在步骤 2 中生成每个口型图时，都请把同一张基准人像作为参考图附在 Google Flow 中，以确保五官、光照与背景严格对齐。'
                  )}
                </li>
              </ol>
            </div>
          </div>
          </div>
        </div>
      )}

      {/* STEP 2 (Pictures Mode): 18 Viseme & Blink Frames (12 Core + 6 Natural Key) */}
      {sourceMode === 'pictures' && step === 'visemes' && (
        <div className="space-y-6">
          {/* Bulk Auto-Matched Multi-File Dropzone (18 Files Total + Optional base.png) */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void handleBulkFiles(e.dataTransfer.files);
            }}
            className="bg-[#131A26] border border-dashed border-[#334563] hover:border-[#0EA5E9] rounded-xl p-5 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#E8EEF7] font-display">
                <FolderUp className="w-4 h-4 text-[#0EA5E9]" />
                <span>
                  {bi(
                    'Bulk Multi-File Upload · 18 Files Total (Auto-Matched by Filename)',
                    '批量上传 · 共 18 个文件（按文件名自动匹配槽位）'
                  )}
                </span>
              </div>
              <div className="space-y-1 text-xs text-[#98A8BF] leading-relaxed">
                <p>
                  <strong className="text-[#E8EEF7]">{bi('12 Core frames:', '12 个核心帧：')}</strong>{' '}
                  <code className="text-[#E8EEF7]">V00.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V01.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V02.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V03.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V04.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V05.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V06.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V07.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V08.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V09.png</code>,{' '}
                  <code className="text-[#E8EEF7]">V10.png</code>,{' '}
                  <code className="text-[#E8EEF7]">BLINK.png</code>
                </p>
                <p>
                  <strong className="text-[#FBBF24]">
                    {bi('6 Natural key frames (to tone down):', '6 个柔和自然关键帧：')}
                  </strong>{' '}
                  <code className="text-[#FBBF24]">V02_natural.png</code>,{' '}
                  <code className="text-[#FBBF24]">V03_natural.png</code>,{' '}
                  <code className="text-[#FBBF24]">V04_natural.png</code>,{' '}
                  <code className="text-[#FBBF24]">V05_natural.png</code>,{' '}
                  <code className="text-[#FBBF24]">V06_natural.png</code>,{' '}
                  <code className="text-[#FBBF24]">V10_natural.png</code>{' '}
                  <span className="text-[#6C7C94]">
                    ({bi('plus optional ', '另可选 ')}
                    <code className="text-[#98A8BF]">base.png</code> ·{' '}
                    {bi('center-cropped up to 1024×1024', '自动居中裁切，最高 1024×1024')})
                  </span>
                </p>
              </div>
              {bulkSummary && (
                <p className="text-xs text-[#38BDF8] pt-1">{bulkSummary}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleUseBaseAsV00}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
              >
                {bi('Use Base Portrait as V00', '将基础人像设为 V00')}
              </button>
              <button
                type="button"
                onClick={() => bulkFileRef.current?.click()}
                disabled={isBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                {bi('Select Multiple Files', '批量选择图片')}
              </button>
              <input
                ref={bulkFileRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void handleBulkFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {/* Prompt Calibration & Frame Mode Toolbar */}
          <div className="bg-[#131A26] border border-[#233045] rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[#98A8BF] whitespace-nowrap">
                  {bi('Pack Mode', '素材方案')}
                </span>
                <div
                  role="group"
                  aria-label="Google Flow prompt pack mode"
                  className="inline-flex items-center p-0.5 rounded-lg bg-[#0B0F17] border border-[#233045]"
                >
                  <button
                    type="button"
                    aria-pressed={promptStyle === 'natural'}
                    onClick={() => {
                      setPromptStyle('natural');
                      setFrameFilter('core');
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      promptStyle === 'natural'
                        ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                        : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                    }`}
                  >
                    {bi('Natural Only (12 Frames)', '纯自然对话（精简 12 帧）')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={promptStyle === 'teaching'}
                    onClick={() => {
                      setPromptStyle('teaching');
                      setFrameFilter('all');
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      promptStyle === 'teaching'
                        ? 'bg-[#0EA5E9] text-[#0B0F17] font-semibold'
                        : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                    }`}
                  >
                    {bi('Teaching + Natural (18 Frames)', '清晰教学 + 自然双轨（18 帧）')}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[#98A8BF] whitespace-nowrap">
                  {bi('Show', '筛选')}
                </span>
                <div
                  role="group"
                  aria-label="Filter viseme frames"
                  className="inline-flex items-center p-0.5 rounded-lg bg-[#0B0F17] border border-[#233045]"
                >
                  <button
                    type="button"
                    aria-pressed={frameFilter === 'all'}
                    onClick={() => setFrameFilter('all')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      frameFilter === 'all'
                        ? 'bg-[#192232] text-[#E8EEF7] font-semibold'
                        : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                    }`}
                  >
                    {bi('All 18 Slots', '全部 18 槽位')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={frameFilter === 'core'}
                    onClick={() => setFrameFilter('core')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      frameFilter === 'core'
                        ? 'bg-[#192232] text-[#E8EEF7] font-semibold'
                        : 'text-[#98A8BF] hover:text-[#E8EEF7]'
                    }`}
                  >
                    {bi(`12 Core (${uploadedCoreCount}/12)`, `12 核心 (${uploadedCoreCount}/12)`)}
                  </button>
                  <button
                    type="button"
                    aria-pressed={frameFilter === 'key'}
                    onClick={() => setFrameFilter('key')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      frameFilter === 'key'
                        ? 'bg-[#F59E0B] text-[#0B0F17] font-semibold'
                        : 'text-[#F59E0B] hover:text-[#FBBF24]'
                    }`}
                  >
                    {bi(
                      `6 Natural Key (${uploadedNaturalCount}/6)`,
                      `6 自然变体 (${uploadedNaturalCount}/6)`
                    )}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {promptStyle === 'teaching' && (
                <button
                  type="button"
                  onClick={() => void handleCopyAllPrompts(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/40 text-[#FBBF24] transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedId === 'KEY_PROMPTS' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      {bi('Copied 6 Natural Key Prompts', '已复制 6 个自然变体提示词')}
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      {bi('Copy 6 Natural Key Prompts', '复制 6 个自然变体提示词')}
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          <p className="text-xs text-[#98A8BF] leading-relaxed">
            {promptStyle === 'natural' ? (
              bi(
                'Natural Only (12 Frames): Core slots V00–V10 already use relaxed natural-conversation prompts directly—you do NOT need to generate the 6 separate *_natural files! (When using a Living Video Base loop, V00 and BLINK are also optional, so only 10 frames V01–V10 are needed.)',
                '纯自然对话方案（精简 12 帧）：V00–V10 核心槽位已直接使用柔和自然提示词，无需再重复生成 6 张 *_natural 自然变体！（若已上传动态真人视频底片，V00 与 BLINK 也可跳过，实际只需 V01–V10 共 10 张。）'
              )
            ) : (
              <>
                {bi(
                  'Dual-Track (18 Frames): Generate the 12 Core frames in Clear Teaching style (for Enunciated > 85% pronunciation close-ups) AND the 6 calm variants (',
                  '清晰教学 + 自然双轨方案（18 帧）：12 个核心帧用“清晰教学”提示词（用于“强调发音 > 85%”和嘴部特写演示），另外 6 个自然变体（'
                )}
                <code className="text-[#FBBF24]">V02_natural.png</code>–
                <code className="text-[#FBBF24]">V10_natural.png</code>
                {bi(
                  ') for relaxed everyday speech (≤ 85%). Live Tutor automatically switches between them based on Articulation Intensity.',
                  '）用于日常柔和对话（≤ 85%）。实时导师会根据口型幅度自动切换两套素材。'
                )}
              </>
            )}
          </p>

          {/* Viseme & Blink Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {(frameFilter === 'key'
              ? NATURAL_KEY_VISEME_SPECS
              : frameFilter === 'core'
                ? CORE_VISEME_SPECS
                : VISEME_SPECS
            ).map((spec) => {
              const slotAsset = bundle.frames[spec.id];
              const isUploaded = Boolean(slotAsset?.imageDataUrl);
              const isCopied = copiedId === spec.id;
              const activePrompt = getVisemePrompt(spec, promptStyle);
              const isNaturalSlot = Boolean(spec.isNaturalKeyVariant);
              const isOptionalWithLivingVideo =
                Boolean(bundle.livingVideo) && (spec.id === 'V00' || spec.id === 'BLINK');
              const isRedundantNaturalSlot = isNaturalSlot && promptStyle === 'natural';
              const highlightKey = isNaturalSlot || Boolean(spec.exaggerationProne);

              return (
                <div
                  key={spec.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleVisemeSlotUpload(spec.id, e.dataTransfer.files?.[0]);
                  }}
                  className={`bg-[#131A26] rounded-xl p-4 flex flex-col justify-between gap-4 border ${
                    isNaturalSlot
                      ? 'border-[#F59E0B]/50'
                      : highlightKey
                        ? 'border-[#233045]'
                        : 'border-[#233045]'
                  }`}
                >
                  <div className="space-y-3">
                    {/* Top Row: Thumbnail + Metadata */}
                    <div className="flex items-start gap-3.5">
                      <label className="relative w-20 h-20 rounded-lg overflow-hidden border border-[#233045] bg-[#0B0F17] shrink-0 cursor-pointer group flex items-center justify-center">
                        {slotAsset?.imageDataUrl ? (
                          <img
                            src={slotAsset.imageDataUrl}
                            alt={`${preset.displayName} ${spec.id} ${spec.name}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="text-center p-1">
                            <Upload className="w-4 h-4 text-[#6C7C94] group-hover:text-[#0EA5E9] mx-auto transition-colors" />
                            <span className="block text-[9px] font-mono text-[#6C7C94] mt-1 leading-tight break-all">
                              {spec.id}
                            </span>
                          </div>
                        )}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            void handleVisemeSlotUpload(spec.id, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-[#E8EEF7] font-display truncate">
                            <span
                              className={`font-mono mr-1.5 ${
                                isNaturalSlot ? 'text-[#FBBF24]' : 'text-[#0EA5E9]'
                              }`}
                            >
                              {spec.id}
                            </span>
                            {spec.name}
                          </h3>
                          <span
                            className={`text-[11px] font-mono whitespace-nowrap shrink-0 ${
                              isUploaded ? 'text-[#10B981]' : 'text-[#6C7C94]'
                            }`}
                          >
                            {isUploaded ? bi('Ready', '已就绪') : bi('Pending', '待上传')}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-mono text-[#F59E0B]">{spec.ipa}</span>
                          {isOptionalWithLivingVideo && (
                            <>
                              <span aria-hidden="true" className="text-[#475569]">
                                ·
                              </span>
                              <span className="text-[11px] text-[#34D399]">
                                {bi('Optional (handled by Living Video)', '动态底片已接管（可跳过）')}
                              </span>
                            </>
                          )}
                          {isNaturalSlot && (
                            <>
                              <span aria-hidden="true" className="text-[#475569]">
                                ·
                              </span>
                              <span className="text-[11px] text-[#FBBF24]">
                                {isRedundantNaturalSlot
                                  ? bi(
                                      'Optional (Core already uses Natural)',
                                      '当前可省略（核心帧已是自然风格）'
                                    )
                                  : bi('Natural key frame (≤ 85%)', '自然关键帧 (≤ 85%)')}
                              </span>
                            </>
                          )}
                          {!isNaturalSlot && spec.exaggerationProne && promptStyle === 'teaching' && (
                            <>
                              <span aria-hidden="true" className="text-[#475569]">
                                ·
                              </span>
                              <span className="text-[11px] text-[#98A8BF]">
                                {bi(`Has ${spec.id}_natural pair`, `配对 ${spec.id}_natural`)}
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-xs text-[#98A8BF] leading-snug">
                          {(isNaturalSlot || promptStyle === 'natural') &&
                          spec.naturalReplacementTip
                            ? spec.naturalReplacementTip
                            : spec.articulation}
                        </p>
                      </div>
                    </div>

                    {/* Google Flow Prompt Box */}
                    <div className="rounded-lg bg-[#0B0F17] border border-[#1B2536] p-3">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-[11px] text-[#6C7C94]">
                          {isNaturalSlot || promptStyle === 'natural'
                            ? bi('Natural Flow Prompt', '自然风格提示词')
                            : bi('Teaching Flow Prompt', '清晰教学提示词')}{' '}
                          · {bi('Save as', '保存为')}{' '}
                          <code className={isNaturalSlot ? 'text-[#FBBF24]' : 'text-[#98A8BF]'}>
                            {spec.id}.png
                          </code>
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-[#CBD5E1] leading-relaxed select-all line-clamp-4">
                        {activePrompt}
                      </p>
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#1B2536]">
                    <button
                      type="button"
                      onClick={() => copyToClipboard(activePrompt, spec.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#10B981]" />
                          {bi('Copied', '已复制')}
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-[#0EA5E9]" />
                          {bi('Copy Prompt', '复制提示词')}
                        </>
                      )}
                    </button>

                    <div className="flex items-center gap-1.5">
                      {isUploaded && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateBundle(activeTutorId, (prev) => ({
                              ...prev,
                              frames: {
                                ...prev.frames,
                                [spec.id]: {
                                  id: spec.id,
                                  imageDataUrl: null,
                                  uploadedAt: null,
                                },
                              },
                            }))
                          }
                          className="p-1.5 rounded-md text-[#6C7C94] hover:text-[#EF4444] transition-colors"
                          title={bi(`Remove ${spec.id} image`, `移除 ${spec.id} 图片`)}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#0EA5E9]/15 hover:bg-[#0EA5E9]/25 border border-[#0EA5E9]/40 text-[#38BDF8] cursor-pointer transition-colors whitespace-nowrap shrink-0">
                        <Upload className="w-3.5 h-3.5" />
                        {isUploaded ? bi('Replace', '替换') : bi('Upload', '上传')}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            void handleVisemeSlotUpload(spec.id, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SHARED: Mouth ROI, Feathering & Landmark Editor */}
      {((sourceMode === 'pictures' && step === 'roi') ||
        (sourceMode === 'video' && videoSubView === 'roi')) && (
        <RoiLandmarkEditor
          bundle={bundle}
          preset={preset}
          onUpdateRoi={handleUpdateRoi}
          onUpdateLandmarks={handleUpdateLandmarks}
          onResetAlignment={handleResetAlignment}
          onSaveToDb={handleSaveClick}
          saveFeedback={statusMessage}
        />
      )}

      {/* SHARED: Local Browser Storage & Saved Files Manager */}
      {((sourceMode === 'pictures' && step === 'storage') ||
        (sourceMode === 'video' && videoSubView === 'storage')) && (
        <div className="space-y-6">
          {/* Storage Location & Health Overview */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs text-[#98A8BF]">
                <Database className="w-4 h-4 text-[#0EA5E9]" />
                <span className="font-semibold text-[#E8EEF7]">
                  {bi('Storage Location', '本地存储位置')}
                </span>
              </div>
              <div className="space-y-1 text-xs text-[#98A8BF]">
                <p>
                  {bi('Engine:', '引擎：')}{' '}
                  <strong className="text-[#E8EEF7]">Browser IndexedDB</strong>{' '}
                  {bi('(auto-saved on every upload)', '（每次上传立即自动保存）')}
                </p>
                <p className="font-mono text-[11px] text-[#C8D4E6] break-all">
                  {DB_NAME} / {STORE_NAME}
                </p>
                <p className="text-[11px] text-[#6C7C94] break-all">
                  {bi('Site origin:', '站点来源：')}{' '}
                  {storageHealth.origin || bi('Current browser tab', '当前浏览器标签页')}
                </p>
              </div>
            </div>

            <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-[#98A8BF]">
                  <ShieldCheck
                    className={`w-4 h-4 ${
                      storageHealth.persisted ? 'text-[#10B981]' : 'text-[#F59E0B]'
                    }`}
                  />
                  <span className="font-semibold text-[#E8EEF7]">
                    {bi('Browser Persistence', '持久化存储保护')}
                  </span>
                </div>
                {!storageHealth.persisted && storageHealth.supported && (
                  <button
                    type="button"
                    onClick={() => void handleEnablePersistentStorage()}
                    className="text-[11px] font-semibold text-[#38BDF8] hover:text-[#7DD3FC] whitespace-nowrap shrink-0"
                  >
                    {bi('Protect Storage', '开启保护')}
                  </button>
                )}
              </div>
              <div className="space-y-1 text-xs text-[#98A8BF]">
                <p>
                  {bi('Mode:', '状态：')}{' '}
                  <strong
                    className={storageHealth.persisted ? 'text-[#10B981]' : 'text-[#F59E0B]'}
                  >
                    {storageHealth.persisted
                      ? bi('Persistent (Protected)', '持久化已保护')
                      : bi('Standard Browser Storage', '标准浏览器存储')}
                  </strong>
                </p>
                <p className="font-mono tabular-nums text-[11px] text-[#C8D4E6]">
                  {bi('Last saved:', '上次保存：')} {formatSavedTime(lastSavedAt)}
                </p>
                {storageHealth.usageBytes !== null && storageHealth.quotaBytes !== null && (
                  <p className="font-mono tabular-nums text-[11px] text-[#6C7C94]">
                    {bi('Origin usage:', '已用空间：')} {formatBytes(storageHealth.usageBytes)} /{' '}
                    {formatBytes(storageHealth.quotaBytes)}
                  </p>
                )}
              </div>
            </div>

            <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs text-[#98A8BF]">
                <HardDrive className="w-4 h-4 text-[#0EA5E9]" />
                <span className="font-semibold text-[#E8EEF7]">
                  {bi('Saved Tutors in This Browser', '本浏览器中已保存的导师')}
                </span>
              </div>
              <div className="space-y-2">
                {allTutorStorageStats
                  .filter((item) => item.count > 0 || item.id === activeTutorId)
                  .map((item) => {
                  const p = getTutorDisplayMeta(item.id, bundles[item.id]);
                  const isCurrent = activeTutorId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectTutor(item.id)}
                        className={`text-left transition-colors ${
                          isCurrent
                            ? 'text-[#E8EEF7] font-semibold'
                            : 'text-[#98A8BF] hover:text-[#38BDF8]'
                        }`}
                      >
                        {p.shortLabel}
                        {isCurrent ? bi(' (Active)', '（当前）') : ''}
                      </button>
                      <span className="font-mono tabular-nums text-[#C8D4E6]">
                        {bundles[item.id].assetSource === 'site-default'
                          ? bi(
                              `${item.count} files · Site Default`,
                              `${item.count} 个文件 · 网站默认`
                            )
                          : bi(
                              `${item.count} file${item.count === 1 ? '' : 's'} · ${formatBytes(item.bytes)}`,
                              `${item.count} 个文件 · ${formatBytes(item.bytes)}`
                            )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Portable Backup Note & Quick Actions */}
          <div className="bg-[#131A26] border border-[#233045] rounded-xl px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <p className="text-xs text-[#98A8BF] leading-relaxed">
              {bi(
                'Default avatars are loaded from /tutors/tutorA and /tutors/tutorB when available. Any modification (photos, MP4, or lip landmarks) auto-saves to this browser’s IndexedDB for ',
                '首次访问优先加载网站默认目录 /tutors/tutorA 与 /tutors/tutorB；一旦你在页面中修改照片、MP4 或唇部关键点，修改将自动保存在当前浏览器的 IndexedDB（站点 '
              )}
              <span className="font-mono text-[#E8EEF7]">
                {storageHealth.origin || bi('this URL', '当前网址')}
              </span>
              {bi(
                ') and overrides the site default. Export ZIP now packs base, visemes, living.mp4, and manifest.json (landmarks) so you can drop them directly into public/tutors/.',
                '）并覆盖默认形象。点击「导出 ZIP 备份」会完整打包 base、全部口型帧、living.mp4 与关键点 manifest.json，可直接解压放入 public/tutors/ 目录作为全站默认形象。'
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportZip}
                disabled={isBusy || storedAssets.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                <FileArchive className="w-3.5 h-3.5" />
                {bi('Export ZIP (Full Pack)', '导出完整 ZIP 包')}
              </button>
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
              >
                <FolderUp className="w-3.5 h-3.5 text-[#0EA5E9]" />
                {bi('Restore ZIP / JSON', '恢复 ZIP / JSON')}
              </button>
            </div>
          </div>

          {/* Stored Files Table for Active Tutor */}
          <div className="bg-[#131A26] border border-[#233045] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#1B2536] flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h2 className="text-sm font-semibold text-[#E8EEF7]">
                  {bi(`Stored Files for ${preset.shortLabel}`, `${preset.shortLabel} 已保存的本地文件`)}
                </h2>
                <p className="text-xs text-[#98A8BF] font-mono tabular-nums">
                  {bi(
                    `${storedAssets.length} / ${FRAME_SLOT_IDS.length + 1} slots filled · ${formatBytes(activeBundleBytes)} in IndexedDB`,
                    `已填充 ${storedAssets.length} / ${FRAME_SLOT_IDS.length + 1} 个槽位 · IndexedDB 占用 ${formatBytes(activeBundleBytes)}`
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (sourceMode === 'video') {
                      setVideoSubView('extract');
                    } else {
                      setStep('visemes');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5 text-[#0EA5E9]" />
                  {sourceMode === 'video'
                    ? bi('Extract From Video', '从视频提取')
                    : bi('Upload / Replace Frames', '上传 / 替换帧')}
                </button>
              </div>
            </div>

            {storedAssets.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-4">
                <p className="text-sm font-medium text-[#E8EEF7]">
                  {bi(
                    `No files are stored in this browser for ${preset.shortLabel} yet.`,
                    `当前浏览器中尚未为 ${preset.shortLabel} 保存任何文件。`
                  )}
                </p>
                <p className="text-xs text-[#98A8BF] max-w-lg mx-auto leading-relaxed">
                  {bi(
                    `Upload a Base Portrait, drop 18 viseme pictures, or extract all 18 frames from an 8-second video—everything auto-saves immediately to IndexedDB. Switch between the 10 tutor slots above to inspect or edit other avatars.`,
                    `上传基础人像、拖入 18 张口型图，或从 8 秒短视频中提取全部 18 帧，系统都会立即自动保存到 IndexedDB。你可以在上方 10 个槽位间切换查看或编辑其他虚拟外教。`
                  )}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSourceMode('video');
                      setVideoSubView('extract');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Film className="w-3.5 h-3.5" />
                    {bi('Extract From 8s Video', '从 8 秒视频提取')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSourceMode('pictures');
                      setStep('base');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#0EA5E9]" />
                    {bi('Upload Base Portrait', '上传基础人像')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSourceMode('pictures');
                      setStep('visemes');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
                  >
                    <FolderUp className="w-3.5 h-3.5 text-[#0EA5E9]" />
                    {bi('Bulk Upload 18 Frames', '批量上传 18 帧')}
                  </button>
                  <button
                    type="button"
                    onClick={() => importFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
                  >
                    <FileArchive className="w-3.5 h-3.5 text-[#98A8BF]" />
                    {bi('Import ZIP / JSON', '导入 ZIP / JSON')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[#1B2536]">
                {storedAssets.map((record) => {
                  const roleLabel =
                    record.slotId === 'BASE'
                      ? bi('Canonical Base Portrait', '基准人像底图')
                      : specLabelById.get(record.slotId) || record.slotId;
                  return (
                    <div
                      key={record.slotId}
                      className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-[#192232]/50 transition-colors"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <img
                          src={record.imageDataUrl}
                          alt={`${record.slotId} stored preview`}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded-lg object-cover border border-[#233045] bg-[#0B0F17] shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-[#38BDF8]">
                              {record.slotId}
                            </span>
                            <span aria-hidden="true" className="text-[#4B5B73]">
                              ·
                            </span>
                            <span className="font-medium text-[#E8EEF7] truncate">
                              {record.fileName}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#98A8BF] mt-0.5">
                            <span>{roleLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatBytes(record.sizeBytes)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-[#6C7C94]">
                              {bi('Saved', '保存于')} {formatSavedTime(record.uploadedAt)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => downloadStoredAsset(record)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
                          title={bi(`Download ${record.fileName}`, `下载 ${record.fileName}`)}
                        >
                          <Download className="w-3.5 h-3.5 text-[#0EA5E9]" />
                          {bi('Download', '下载')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveStoredAsset(record)}
                          className="p-1.5 rounded-md text-[#6C7C94] hover:text-[#EF4444] transition-colors"
                          title={bi(
                            `Delete ${record.slotId} from local browser storage`,
                            `从本地存储删除 ${record.slotId}`
                          )}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

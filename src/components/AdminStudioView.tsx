import {useMemo, useState} from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Languages,
  Loader2,
  Lock,
  PackageCheck,
  ShieldCheck,
} from 'lucide-react';
import {MAX_TUTOR_SLOTS, TUTOR_IDS, type TutorBundle, type TutorId} from '../types/tutor';
import {getTutorDisplayMeta} from '../data/tutorPresets';
import {
  type BrowserStorageHealth,
  exportSitePackAsZip,
  hasBundleAssets,
} from '../storage/bundleStorage';
import type {AutoSaveState} from '../App';
import {AssetFactoryView} from './AssetFactoryView';
import {useLanguage} from '../i18n/LanguageContext';

interface AdminStudioViewProps {
  activeTutorId: TutorId;
  onSelectTutor: (id: TutorId) => void;
  bundles: Record<TutorId, TutorBundle>;
  onUpdateBundle: (tutorId: TutorId, updater: (prev: TutorBundle) => TutorBundle) => void;
  onSaveBundle: (tutorId: TutorId) => Promise<void>;
  onResetBundle: (tutorId: TutorId) => Promise<void>;
  onExitAdmin: () => void;
  autoSaveState: AutoSaveState;
  lastSavedAt: number | null;
  storageError: string | null;
  storageHealth: BrowserStorageHealth;
  onRequestPersistentStorage: () => Promise<BrowserStorageHealth>;
}

const ADMIN_SESSION_KEY = 'dhet_admin_unlocked_v1';

function isLocalDevHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.local')
  );
}

export function AdminStudioView({
  activeTutorId,
  onSelectTutor,
  bundles,
  onUpdateBundle,
  onSaveBundle,
  onResetBundle,
  onExitAdmin,
  autoSaveState,
  lastSavedAt,
  storageError,
  storageHealth,
  onRequestPersistentStorage,
}: AdminStudioViewProps) {
  const {lang, toggleLang, bi} = useLanguage();
  const isLocal = useMemo(() => isLocalDevHost(), []);
  const configuredPasscode = (
    (import.meta.env?.VITE_ADMIN_PASSCODE as string | undefined) || ''
  ).trim();

  const [unlocked, setUnlocked] = useState<boolean>(() => {
    if (isLocalDevHost()) return true;
    try {
      return sessionStorage.getItem(ADMIN_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeError, setPasscodeError] = useState<string | null>(null);

  const [exportingSitePack, setExportingSitePack] = useState(false);
  const [exportSummary, setExportSummary] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const populatedCount = useMemo(
    () => TUTOR_IDS.filter((tid) => hasBundleAssets(bundles[tid])).length,
    [bundles]
  );
  const publishedCount = useMemo(
    () =>
      TUTOR_IDS.filter(
        (tid) => hasBundleAssets(bundles[tid]) && getTutorDisplayMeta(tid, bundles[tid]).published
      ).length,
    [bundles]
  );

  async function handleExportSitePack() {
    setExportError(null);
    setExportSummary(null);
    setExportingSitePack(true);
    try {
      const result = await exportSitePackAsZip(bundles);
      if (result.exportedCount === 0) {
        setExportError(
          bi(
            'No tutors have assets yet. Upload assets to at least 1 slot before exporting.',
            '当前还没有任何已上传素材的虚拟外教，请先至少配置 1 个槽位再导出。'
          )
        );
      } else {
        setExportSummary(
          bi(
            `Exported tutors-site-pack.zip (${result.exportedCount} tutors, ${result.publishedCount} published). Unzip into public/tutors/ and push to GitHub.`,
            `已导出 tutors-site-pack.zip（共 ${result.exportedCount} 位外教，其中 ${result.publishedCount} 位已上架）。解压到项目 public/tutors/ 目录后提交 GitHub 即可生效。`
          )
        );
      }
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : bi('Failed to export site pack ZIP.', '导出全站发布包失败。')
      );
    } finally {
      setExportingSitePack(false);
    }
  }

  function handleUnlockSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!configuredPasscode) return;
    if (passcodeInput.trim() === configuredPasscode) {
      try {
        sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
      } catch {
        // Ignore sessionStorage restrictions
      }
      setUnlocked(true);
      setPasscodeError(null);
    } else {
      setPasscodeError(bi('Incorrect admin passcode.', '管理员口令不正确。'));
    }
  }

  // On public production domains: keep /admin hidden behind local-only guard or VITE_ADMIN_PASSCODE
  if (!unlocked) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-[#E8EEF7] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111722] border border-[#233045] rounded-2xl p-6 space-y-5 shadow-2xl">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 flex items-center justify-center text-[#38BDF8]">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-[#E8EEF7]">
                {bi('Admin Studio Restricted', '管理员后台受限')}
              </h1>
              <p className="text-xs text-[#8496B0]">
                {bi('Static Publishing Mode (Plan B)', '本地编辑 + GitHub 静态发布模式')}
              </p>
            </div>
          </div>

          {configuredPasscode ? (
            <form onSubmit={handleUnlockSubmit} className="space-y-3">
              <p className="text-xs text-[#98A8BF] leading-relaxed">
                {bi(
                  'Enter the admin passcode to access the virtual tutor editor.',
                  '请输入管理员口令以进入虚拟外教素材工坊后台。'
                )}
              </p>
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder={bi('Admin passcode', '输入管理员口令')}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-[#0B0F17] border border-[#233045] text-[#E8EEF7] focus:outline-none focus:border-[#0EA5E9]"
              />
              {passcodeError && <p className="text-xs text-rose-400">{passcodeError}</p>}
              <button
                type="submit"
                className="w-full py-2.5 text-xs font-semibold rounded-xl bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors"
              >
                {bi('Unlock Admin Studio', '解锁管理员后台')}
              </button>
            </form>
          ) : (
            <div className="space-y-3 text-xs text-[#98A8BF] leading-relaxed">
              <p>
                {bi(
                  'For security, the Admin Studio is only open directly in local development (localhost).',
                  '为防止普通用户误入，管理员后台默认仅在本地开发环境（localhost）直接开放。'
                )}
              </p>
              <div className="p-3 rounded-xl bg-[#0B0F17] border border-[#1B2536] font-mono text-[11px] text-[#C8D4E6] space-y-1">
                <div>1. npm run dev</div>
                <div>2. Open http://localhost:3000/admin</div>
                <div>3. Export tutors-site-pack.zip → public/tutors/</div>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onExitAdmin}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold rounded-xl bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {bi('Back to User Frontend', '返回用户前台')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#E8EEF7] flex flex-col">
      {/* Dedicated Admin Header */}
      <header className="sticky top-0 z-30 bg-[#0D131F]/95 backdrop-blur-md border-b border-[#233045]">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/35 text-xs font-semibold text-[#FBBF24] shrink-0">
              <ShieldCheck className="w-3.5 h-3.5" />
              {bi('Admin Studio', '管理员后台')}
            </span>
            <span className="text-xs text-[#98A8BF] truncate hidden sm:inline">
              {bi(
                `${populatedCount}/${MAX_TUTOR_SLOTS} slots configured · ${publishedCount} published`,
                `已配置 ${populatedCount}/${MAX_TUTOR_SLOTS} 个虚拟形象 · ${publishedCount} 个已上架`
              )}
            </span>
            {!isLocal && (
              <span className="hidden md:inline-block px-2 py-0.5 text-[10px] rounded bg-[#192232] text-[#8496B0]">
                {bi('Remote Preview', '线上只读/导出模式')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg text-[#98A8BF] hover:text-[#E8EEF7] hover:bg-[#192232] transition-colors"
            >
              <Languages className="w-3.5 h-3.5 text-[#0EA5E9]" />
              <span>{lang === 'zh' ? 'EN / 中文' : '中文 / EN'}</span>
            </button>

            <button
              type="button"
              disabled={exportingSitePack}
              onClick={() => void handleExportSitePack()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#10B981] hover:bg-[#34D399] disabled:opacity-60 text-[#0B0F17] transition-colors whitespace-nowrap"
            >
              {exportingSitePack ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <PackageCheck className="w-3.5 h-3.5" />
              )}
              {bi('Export Site Pack ZIP', '一键导出全站发布包')}
            </button>

            <button
              type="button"
              onClick={onExitAdmin}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#192232] hover:bg-[#233045] border border-[#233045] text-[#E8EEF7] transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {bi('User Frontend', '返回前台')}
            </button>
          </div>
        </div>
      </header>

      {/* Plan B Publishing Banner */}
      <div className="max-w-[1440px] w-full mx-auto px-6 pt-5 space-y-3">
        <div className="px-4 py-3 rounded-xl bg-[#111722] border border-[#233045] text-xs text-[#98A8BF] flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div>
            <span className="font-semibold text-[#E8EEF7]">
              {bi('Publishing Workflow: ', '发布流程：')}
            </span>
            {bi(
              'Edit up to 10 virtual tutors below → Click "Export Site Pack ZIP" → Unzip into public/tutors/ (includes catalog.json) → git push to Cloudflare Pages.',
              '在下方编辑最多 10 个虚拟外教形象 → 点击右上角「一键导出全站发布包」→ 解压覆盖到项目 public/tutors/ 目录（含 catalog.json）→ git push 自动部署到 Cloudflare Pages。'
            )}
          </div>
        </div>

        {exportSummary && (
          <div className="px-4 py-3 rounded-xl bg-[#10B981]/10 border border-[#10B981]/35 text-xs text-[#6EE7B7] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{exportSummary}</span>
          </div>
        )}
        {exportError && (
          <div className="px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-300">
            {exportError}
          </div>
        )}
      </div>

      {/* Existing Asset Factory (10-Slot Admin Mode) */}
      <main className="flex-1">
        <AssetFactoryView
          activeTutorId={activeTutorId}
          onSelectTutor={onSelectTutor}
          bundles={bundles}
          onUpdateBundle={onUpdateBundle}
          onSaveBundle={onSaveBundle}
          onResetBundle={onResetBundle}
          onGoToLiveTutor={onExitAdmin}
          autoSaveState={autoSaveState}
          lastSavedAt={lastSavedAt}
          storageError={storageError}
          storageHealth={storageHealth}
          onRequestPersistentStorage={onRequestPersistentStorage}
        />
      </main>
    </div>
  );
}

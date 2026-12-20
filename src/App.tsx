import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Languages, Play} from 'lucide-react';
import {
  SiteTutorCatalogItem,
  TUTOR_IDS,
  TutorBundle,
  TutorId,
} from './types/tutor';
import {createEmptyTutorBundle, isValidTutorId} from './data/tutorPresets';
import {
  BrowserStorageHealth,
  clearTutorBundle,
  hasBundleAssets,
  inspectAndPersistBrowserStorage,
  installSiteTutorToBrowser,
  loadInstalledTutorIds,
  loadSiteCatalog,
  loadSiteDefaultBundle,
  loadTutorBundleWithSource,
  saveTutorBundle,
  uninstallBrowserTutor,
} from './storage/bundleStorage';
import {LanguageProvider, useLanguage} from './i18n/LanguageContext';
import {LiveTutorView} from './components/LiveTutorView';
import {TutorGalleryView} from './components/TutorGalleryView';
import {AdminStudioView} from './components/AdminStudioView';
import {HelpGuideView} from './components/HelpGuideView';

type AppMode = 'live' | 'gallery' | 'help';
export type AutoSaveState = 'idle' | 'saving' | 'saved' | 'error';

const ACTIVE_TUTOR_STORAGE_KEY = 'dhet_active_tutor_id_v1';

function hasUploadedAssets(bundle: TutorBundle): boolean {
  return hasBundleAssets(bundle);
}

function createInitialBundlesMap(): Record<TutorId, TutorBundle> {
  return TUTOR_IDS.reduce((acc, tid) => {
    acc[tid] = createEmptyTutorBundle(tid);
    return acc;
  }, {} as Record<TutorId, TutorBundle>);
}

function detectAdminRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const cleanPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const cleanHash = window.location.hash.replace(/\/+$/, '').toLowerCase();
  return cleanPath === '/admin' || cleanHash === '#/admin';
}

export default function App() {
  return (
    <LanguageProvider>
      <AppShell />
    </LanguageProvider>
  );
}

function AppShell() {
  const {lang, toggleLang, bi} = useLanguage();
  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => detectAdminRoute());
  const [mode, setMode] = useState<AppMode>('live');
  const [activeTutorId, setActiveTutorId] = useState<TutorId>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem(ACTIVE_TUTOR_STORAGE_KEY);
        if (saved && isValidTutorId(saved)) return saved;
      } catch {
        // Ignore storage errors
      }
    }
    return 'tutorA';
  });
  const [useDemoMode, setUseDemoMode] = useState<boolean>(true);
  const [demoTriggerCount, setDemoTriggerCount] = useState<number>(0);

  const [catalog, setCatalog] = useState<SiteTutorCatalogItem[]>([]);
  const [installedTutorIds, setInstalledTutorIds] = useState<TutorId[]>([]);
  const [bundles, setBundles] = useState<Record<TutorId, TutorBundle>>(() =>
    createInitialBundlesMap()
  );
  const bundlesRef = useRef<Record<TutorId, TutorBundle>>(bundles);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveDebounceTimersRef = useRef<Partial<Record<TutorId, number>>>({});
  const activeTutorRef = useRef<TutorId>(activeTutorId);
  activeTutorRef.current = activeTutorId;

  const [isStorageHydrated, setIsStorageHydrated] = useState(false);
  const [autoSaveState, setAutoSaveState] = useState<AutoSaveState>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [storageHealth, setStorageHealth] = useState<BrowserStorageHealth>(() => ({
    supported: false,
    persisted: false,
    usageBytes: null,
    quotaBytes: null,
    origin: typeof window !== 'undefined' ? window.location.origin : '',
  }));

  // Listen to browser navigation between / and /admin
  useEffect(() => {
    const syncRoute = () => setIsAdminRoute(detectAdminRoute());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  const refreshStorageHealth = useCallback(async (requestPersist = false) => {
    const health = await inspectAndPersistBrowserStorage(requestPersist);
    setStorageHealth(health);
    return health;
  }, []);

  const persistBundleSnapshot = useCallback(
    (snapshot: TutorBundle): Promise<void> => {
      setAutoSaveState('saving');
      setStorageError(null);

      const nextTask = saveQueueRef.current
        .catch(() => {
          // Keep queue flowing even if an earlier write failed
        })
        .then(async () => {
          await saveTutorBundle(snapshot);
          const now = Date.now();
          setLastSavedAt(now);
          setAutoSaveState('saved');
          setStorageError(null);
          void refreshStorageHealth(false);
        })
        .catch((err) => {
          const msg =
            err instanceof Error
              ? err.message
              : 'Browser storage rejected the save (quota may be full).';
          setAutoSaveState('error');
          setStorageError(msg);
          throw err;
        });

      saveQueueRef.current = nextTask;
      return nextTask;
    },
    [refreshStorageHealth]
  );

  // Hydrate catalog, installed local tutors, and bundles on startup or route switch
  useEffect(() => {
    let active = true;
    (async () => {
      const [siteCatalog, installedIds, health] = await Promise.all([
        loadSiteCatalog(),
        loadInstalledTutorIds(),
        inspectAndPersistBrowserStorage(true),
      ]);
      if (!active) return;

      // In admin mode hydrate all 10 slots; in user mode hydrate published + installed slots
      const idsToHydrate: TutorId[] = isAdminRoute
        ? [...TUTOR_IDS]
        : Array.from(
            new Set<TutorId>([
              ...installedIds,
              ...siteCatalog.tutors.filter((t) => t.published !== false).map((t) => t.id),
              'tutorA',
            ])
          );

      const results = await Promise.all(
        idsToHydrate.map(async (tid) => {
          const res = await loadTutorBundleWithSource(tid);
          // Merge catalog profile metadata if bundle has no explicit profile override yet
          const catItem = siteCatalog.tutors.find((t) => t.id === tid);
          if (catItem && !res.bundle.profile) {
            res.bundle = {
              ...res.bundle,
              profile: {
                displayName: catItem.displayName,
                shortLabel: catItem.shortLabel,
                roleTitle: catItem.roleTitle,
                gender: catItem.gender,
                age: catItem.age,
                accent: catItem.accent,
                tags: catItem.tags,
                greeting: catItem.greeting,
                published: catItem.published,
              },
            };
          }
          return {tid, ...res};
        })
      );
      if (!active) return;

      const loaded = createInitialBundlesMap();
      let latestSavedTs = 0;
      let anyBrowserSaved = false;

      for (const r of results) {
        loaded[r.tid] = r.bundle;
        if (r.source === 'browser-db') {
          anyBrowserSaved = true;
          latestSavedTs = Math.max(latestSavedTs, r.bundle.updatedAt || 0);
        }
      }

      bundlesRef.current = loaded;
      setBundles(loaded);
      setCatalog(siteCatalog.tutors);
      setInstalledTutorIds(installedIds);
      setStorageHealth(health);

      // Resolve best active tutor for the user
      let resolvedActive = activeTutorRef.current;
      if (!hasUploadedAssets(loaded[resolvedActive])) {
        const firstReady =
          installedIds.find((id) => hasUploadedAssets(loaded[id])) ||
          siteCatalog.tutors.find((t) => t.published !== false && hasUploadedAssets(loaded[t.id]))
            ?.id ||
          idsToHydrate.find((id) => hasUploadedAssets(loaded[id]));
        if (firstReady) {
          resolvedActive = firstReady;
        }
      }
      setActiveTutorId(resolvedActive);
      setUseDemoMode(!hasUploadedAssets(loaded[resolvedActive]));

      if (anyBrowserSaved) {
        setAutoSaveState('saved');
        setLastSavedAt(latestSavedTs || null);
      }
      setIsStorageHydrated(true);
    })();

    return () => {
      active = false;
    };
  }, [isAdminRoute]);

  const handleSelectTutor = useCallback((tutorId: TutorId) => {
    setActiveTutorId(tutorId);
    setUseDemoMode(!hasUploadedAssets(bundlesRef.current[tutorId]));
    try {
      window.localStorage.setItem(ACTIVE_TUTOR_STORAGE_KEY, tutorId);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleUpdateBundle = useCallback(
    (tutorId: TutorId, updater: (prev: TutorBundle) => TutorBundle) => {
      const updated = updater(bundlesRef.current[tutorId]);
      const nextBundle: TutorBundle = {
        ...updated,
        assetSource: 'browser-db',
        userModified: true,
      };
      const nextAll: Record<TutorId, TutorBundle> = {
        ...bundlesRef.current,
        [tutorId]: nextBundle,
      };
      bundlesRef.current = nextAll;
      setBundles(nextAll);

      if (tutorId === activeTutorRef.current && hasUploadedAssets(nextBundle)) {
        setUseDemoMode(false);
      }

      const existingTimer = saveDebounceTimersRef.current[tutorId];
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }
      setAutoSaveState('saving');
      saveDebounceTimersRef.current[tutorId] = window.setTimeout(() => {
        delete saveDebounceTimersRef.current[tutorId];
        void persistBundleSnapshot(bundlesRef.current[tutorId]).catch(() => {
          // Error state already surfaced via storageError
        });
      }, 450);
    },
    [persistBundleSnapshot]
  );

  useEffect(() => {
    return () => {
      for (const timer of Object.values(saveDebounceTimersRef.current)) {
        if (timer !== undefined) window.clearTimeout(timer);
      }
      saveDebounceTimersRef.current = {};
    };
  }, []);

  const handleSaveBundle = useCallback(
    async (tutorId: TutorId) => {
      const pendingTimer = saveDebounceTimersRef.current[tutorId];
      if (pendingTimer !== undefined) {
        window.clearTimeout(pendingTimer);
        delete saveDebounceTimersRef.current[tutorId];
      }
      const target: TutorBundle = {
        ...bundlesRef.current[tutorId],
        assetSource: 'browser-db',
        userModified: true,
      };
      bundlesRef.current = {
        ...bundlesRef.current,
        [tutorId]: target,
      };
      setBundles(bundlesRef.current);
      await persistBundleSnapshot(target);
      if (hasUploadedAssets(target)) {
        setUseDemoMode(false);
      }
    },
    [persistBundleSnapshot]
  );

  const handleResetBundle = useCallback(
    async (tutorId: TutorId) => {
      const pendingTimer = saveDebounceTimersRef.current[tutorId];
      if (pendingTimer !== undefined) {
        window.clearTimeout(pendingTimer);
        delete saveDebounceTimersRef.current[tutorId];
      }
      const {bundle: restored} = await clearTutorBundle(tutorId);
      const nextAll: Record<TutorId, TutorBundle> = {
        ...bundlesRef.current,
        [tutorId]: restored,
      };
      bundlesRef.current = nextAll;
      setBundles(nextAll);
      if (tutorId === activeTutorRef.current) {
        setUseDemoMode(!hasUploadedAssets(restored));
      }
      setAutoSaveState(restored.assetSource === 'site-default' ? 'idle' : 'saved');
      setLastSavedAt(restored.assetSource === 'site-default' ? null : Date.now());
      void refreshStorageHealth(false);
    },
    [refreshStorageHealth]
  );

  const handleInstallTutor = useCallback(
    async (
      tutorId: TutorId,
      catalogItem: SiteTutorCatalogItem,
      onProgress?: (pct: number, label: string) => void
    ) => {
      const installed = await installSiteTutorToBrowser(tutorId, catalogItem, onProgress);
      const nextAll: Record<TutorId, TutorBundle> = {
        ...bundlesRef.current,
        [tutorId]: installed,
      };
      bundlesRef.current = nextAll;
      setBundles(nextAll);
      setInstalledTutorIds((prev) => (prev.includes(tutorId) ? prev : [...prev, tutorId]));
      if (tutorId === activeTutorRef.current) {
        setUseDemoMode(false);
      }
      void refreshStorageHealth(false);
    },
    [refreshStorageHealth]
  );

  const handleUninstallTutor = useCallback(
    async (tutorId: TutorId) => {
      await uninstallBrowserTutor(tutorId);
      const siteFallback = await loadSiteDefaultBundle(tutorId);
      const restored = siteFallback ?? createEmptyTutorBundle(tutorId);
      const nextAll: Record<TutorId, TutorBundle> = {
        ...bundlesRef.current,
        [tutorId]: restored,
      };
      bundlesRef.current = nextAll;
      setBundles(nextAll);
      setInstalledTutorIds((prev) => prev.filter((id) => id !== tutorId));
      if (tutorId === activeTutorRef.current) {
        setUseDemoMode(!hasUploadedAssets(restored));
      }
      void refreshStorageHealth(false);
    },
    [refreshStorageHealth]
  );

  const handleGoToLiveTutor = useCallback(() => {
    const tutorId = activeTutorRef.current;
    const current = bundlesRef.current[tutorId];
    if (hasUploadedAssets(current)) {
      setUseDemoMode(false);
    }
    setMode('live');
  }, []);

  const handleExitAdmin = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/');
    }
    setIsAdminRoute(false);
    setMode('live');
  }, []);

  function handleRunShowcase() {
    const current = bundlesRef.current[activeTutorId];
    setUseDemoMode(!hasUploadedAssets(current));
    setMode('live');
    setDemoTriggerCount((c) => c + 1);
  }

  // Tutors shown in LiveTutorView quick switcher: installed tutors first, or published defaults
  const liveSwitcherTutorIds = useMemo<TutorId[]>(() => {
    const publishedIds = catalog.filter((t) => t.published !== false).map((t) => t.id);
    if (installedTutorIds.length > 0) {
      return installedTutorIds.includes(activeTutorId)
        ? installedTutorIds
        : [activeTutorId, ...installedTutorIds];
    }
    if (publishedIds.length > 0) {
      return publishedIds.slice(0, 4);
    }
    return ['tutorA', 'tutorB'];
  }, [catalog, installedTutorIds, activeTutorId]);

  // Hidden Admin Backend (/admin)
  if (isAdminRoute) {
    if (!isStorageHydrated) {
      return (
        <div className="min-h-screen bg-[#0B0F17] text-[#98A8BF] flex items-center justify-center text-sm">
          {bi('Loading Admin Studio (10 tutor slots)...', '正在加载管理员后台（10 个虚拟形象槽位）...')}
        </div>
      );
    }
    return (
      <AdminStudioView
        activeTutorId={activeTutorId}
        onSelectTutor={handleSelectTutor}
        bundles={bundles}
        onUpdateBundle={handleUpdateBundle}
        onSaveBundle={handleSaveBundle}
        onResetBundle={handleResetBundle}
        onExitAdmin={handleExitAdmin}
        autoSaveState={autoSaveState}
        lastSavedAt={lastSavedAt}
        storageError={storageError}
        storageHealth={storageHealth}
        onRequestPersistentStorage={() => refreshStorageHealth(true)}
      />
    );
  }

  // User-Facing Frontend (/) — Clean, zero Asset Factory complexity
  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#E8EEF7] flex flex-col">
      <header className="sticky top-0 z-30 bg-[#0B0F17]/92 backdrop-blur-md border-b border-[#1B2536]">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setMode('live')}
            className="text-base sm:text-lg font-bold tracking-tight text-[#E8EEF7] font-display whitespace-nowrap shrink-0 hover:text-white transition-colors"
          >
            {bi('Digital Human Tutor', '数字人英语外教')}
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={handleGoToLiveTutor}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                mode === 'live'
                  ? 'border-[#0EA5E9] text-[#E8EEF7]'
                  : 'border-transparent text-[#98A8BF] hover:text-[#E8EEF7]'
              }`}
            >
              {bi('Live Tutor', '实时外教')}
            </button>
            <button
              type="button"
              onClick={() => setMode('gallery')}
              className={`inline-flex items-center gap-1.5 py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                mode === 'gallery'
                  ? 'border-[#0EA5E9] text-[#E8EEF7]'
                  : 'border-transparent text-[#98A8BF] hover:text-[#E8EEF7]'
              }`}
            >
              <span>{bi('Choose Tutor', '选择外教')}</span>
              {catalog.filter((t) => t.published !== false).length > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono rounded-full bg-[#192232] text-[#38BDF8]">
                  {catalog.filter((t) => t.published !== false).length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setMode('help')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                mode === 'help'
                  ? 'border-[#0EA5E9] text-[#E8EEF7]'
                  : 'border-transparent text-[#98A8BF] hover:text-[#E8EEF7]'
              }`}
            >
              {bi('Help', '帮助')}
            </button>
            <button
              type="button"
              onClick={toggleLang}
              title={bi('Switch interface to Chinese', '切换界面为英文')}
              className="inline-flex items-center gap-1.5 py-1 border-b-2 border-transparent text-[#98A8BF] hover:text-[#38BDF8] transition-colors whitespace-nowrap shrink-0"
            >
              <Languages className="w-3.5 h-3.5 text-[#0EA5E9]" />
              <span>{lang === 'zh' ? 'EN / 中文' : '中文 / EN'}</span>
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleRunShowcase}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {bi('Test Lip-Sync', '测试口型')}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {!isStorageHydrated ? (
          <div className="max-w-[1440px] mx-auto px-6 py-16 text-sm text-[#98A8BF]">
            {bi(
              'Loading virtual tutors from local storage...',
              '正在从本地浏览器加载虚拟外教...'
            )}
          </div>
        ) : mode === 'live' ? (
          <LiveTutorView
            activeTutorId={activeTutorId}
            onSelectTutor={handleSelectTutor}
            bundle={bundles[activeTutorId]}
            availableTutorIds={liveSwitcherTutorIds}
            bundles={bundles}
            useDemoMode={useDemoMode}
            onToggleDemoMode={setUseDemoMode}
            demoTriggerCount={demoTriggerCount}
            onOpenAssetFactory={() => setMode('gallery')}
          />
        ) : mode === 'gallery' ? (
          <TutorGalleryView
            catalog={catalog}
            activeTutorId={activeTutorId}
            installedTutorIds={installedTutorIds}
            bundles={bundles}
            storageHealth={storageHealth}
            onSelectTutor={handleSelectTutor}
            onInstallTutor={handleInstallTutor}
            onUninstallTutor={handleUninstallTutor}
            onGoToLiveTutor={handleGoToLiveTutor}
          />
        ) : (
          <HelpGuideView
            onOpenLiveTutor={handleGoToLiveTutor}
            onOpenAssetFactory={() => setMode('gallery')}
          />
        )}
      </main>
    </div>
  );
}

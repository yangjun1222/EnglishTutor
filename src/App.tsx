import {useCallback, useEffect, useRef, useState} from 'react';
import {Languages, Play} from 'lucide-react';
import {TutorBundle, TutorId} from './types/tutor';
import {createEmptyTutorBundle} from './data/tutorPresets';
import {
  BrowserStorageHealth,
  clearTutorBundle,
  hasBundleAssets,
  inspectAndPersistBrowserStorage,
  loadTutorBundleWithSource,
  saveTutorBundle,
} from './storage/bundleStorage';
import {LanguageProvider, useLanguage} from './i18n/LanguageContext';
import {LiveTutorView} from './components/LiveTutorView';
import {AssetFactoryView} from './components/AssetFactoryView';
import {HelpGuideView} from './components/HelpGuideView';

type AppMode = 'live' | 'factory' | 'help';
export type AutoSaveState = 'idle' | 'saving' | 'saved' | 'error';

function hasUploadedAssets(bundle: TutorBundle): boolean {
  return hasBundleAssets(bundle);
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
  const [mode, setMode] = useState<AppMode>('live');
  const [activeTutorId, setActiveTutorId] = useState<TutorId>('tutorA');
  const [useDemoMode, setUseDemoMode] = useState<boolean>(true);
  const [demoTriggerCount, setDemoTriggerCount] = useState<number>(0);

  const [bundles, setBundles] = useState<Record<TutorId, TutorBundle>>(() => ({
    tutorA: createEmptyTutorBundle('tutorA'),
    tutorB: createEmptyTutorBundle('tutorB'),
  }));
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

  // Hydrate browser IndexedDB overrides or fallback to website default tutor resources on startup
  useEffect(() => {
    let active = true;
    Promise.all([
      loadTutorBundleWithSource('tutorA'),
      loadTutorBundleWithSource('tutorB'),
      inspectAndPersistBrowserStorage(true),
    ]).then(([resA, resB, health]) => {
      if (!active) return;
      const bundleA = resA.bundle;
      const bundleB = resB.bundle;
      const loaded = {tutorA: bundleA, tutorB: bundleB};
      bundlesRef.current = loaded;
      setBundles(loaded);
      setStorageHealth(health);

      const hasA = hasUploadedAssets(bundleA);
      const hasB = hasUploadedAssets(bundleB);
      if (hasA) {
        setActiveTutorId('tutorA');
        setUseDemoMode(false);
      } else if (hasB) {
        setActiveTutorId('tutorB');
        setUseDemoMode(false);
      }
      if (resA.source === 'browser-db' || resB.source === 'browser-db') {
        setAutoSaveState('saved');
        setLastSavedAt(Math.max(bundleA.updatedAt || 0, bundleB.updatedAt || 0) || null);
      }
      setIsStorageHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSelectTutor = useCallback((tutorId: TutorId) => {
    setActiveTutorId(tutorId);
    setUseDemoMode(!hasUploadedAssets(bundlesRef.current[tutorId]));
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

      // Debounce IndexedDB writes so dragging ROI/landmarks never triggers a multi-MB write storm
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

  const handleGoToLiveTutor = useCallback(() => {
    const tutorId = activeTutorRef.current;
    const pendingTimer = saveDebounceTimersRef.current[tutorId];
    if (pendingTimer !== undefined) {
      window.clearTimeout(pendingTimer);
      delete saveDebounceTimersRef.current[tutorId];
    }
    const current = bundlesRef.current[tutorId];
    if (hasUploadedAssets(current) && (pendingTimer !== undefined || current.userModified)) {
      void persistBundleSnapshot(current).catch(() => {
        // Handled by storageError state
      });
      setUseDemoMode(false);
    } else if (hasUploadedAssets(current)) {
      setUseDemoMode(false);
    }
    setMode('live');
  }, [persistBundleSnapshot]);

  function handleRunShowcase() {
    const current = bundlesRef.current[activeTutorId];
    if (hasUploadedAssets(current)) {
      setUseDemoMode(false);
    } else {
      setUseDemoMode(true);
    }
    setMode('live');
    setDemoTriggerCount((c) => c + 1);
  }

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#E8EEF7] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#0B0F17]/92 backdrop-blur-md border-b border-[#1B2536]">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setMode('live')}
            className="text-base sm:text-lg font-bold tracking-tight text-[#E8EEF7] font-display whitespace-nowrap shrink-0 hover:text-white transition-colors"
          >
            {bi('Digital Human Tutor', '数字人英语外教')}
          </button>

          {/* Zone 2: Clean Single-Line Text Navigation Links (5 items incl. EN/中文 toggle) */}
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
              onClick={() => setMode('factory')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                mode === 'factory'
                  ? 'border-[#0EA5E9] text-[#E8EEF7]'
                  : 'border-transparent text-[#98A8BF] hover:text-[#E8EEF7]'
              }`}
            >
              {bi('Asset Factory', '素材工坊')}
            </button>
            <button
              type="button"
              onClick={() => {
                handleSelectTutor('tutorA');
                setMode('live');
              }}
              className="hidden md:inline-block py-1 border-b-2 border-transparent text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
            >
              {bi('Tutor A', '外教 A')}
            </button>
            <button
              type="button"
              onClick={() => {
                handleSelectTutor('tutorB');
                setMode('live');
              }}
              className="hidden md:inline-block py-1 border-b-2 border-transparent text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
            >
              {bi('Tutor B', '外教 B')}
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

          {/* Zone 3: Single Primary Action */}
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

      {/* Active Workspace */}
      <main className="flex-1">
        {!isStorageHydrated ? (
          <div className="max-w-[1440px] mx-auto px-6 py-16 text-sm text-[#98A8BF]">
            {bi(
              'Loading cached character bundles from IndexedDB...',
              '正在从本地浏览器 IndexedDB 加载角色素材...'
            )}
          </div>
        ) : mode === 'live' ? (
          <LiveTutorView
            activeTutorId={activeTutorId}
            onSelectTutor={handleSelectTutor}
            bundle={bundles[activeTutorId]}
            useDemoMode={useDemoMode}
            onToggleDemoMode={setUseDemoMode}
            demoTriggerCount={demoTriggerCount}
            onOpenAssetFactory={() => setMode('factory')}
          />
        ) : mode === 'factory' ? (
          <AssetFactoryView
            activeTutorId={activeTutorId}
            onSelectTutor={handleSelectTutor}
            bundles={bundles}
            onUpdateBundle={handleUpdateBundle}
            onSaveBundle={handleSaveBundle}
            onResetBundle={handleResetBundle}
            onGoToLiveTutor={handleGoToLiveTutor}
            autoSaveState={autoSaveState}
            lastSavedAt={lastSavedAt}
            storageError={storageError}
            storageHealth={storageHealth}
            onRequestPersistentStorage={() => refreshStorageHealth(true)}
          />
        ) : (
          <HelpGuideView
            onOpenLiveTutor={handleGoToLiveTutor}
            onOpenAssetFactory={() => setMode('factory')}
          />
        )}
      </main>
    </div>
  );
}

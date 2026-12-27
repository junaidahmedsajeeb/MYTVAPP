import { ArrowLeft, Bookmark, Globe, Home, Search, Tv } from 'lucide-react';
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FanTaLogo } from './components/FanTaLogo.tsx';
import { FanTaPlayer } from './components/FanTaPlayer.tsx';
import { FtpHubView } from './components/FtpHubView.tsx';
import { GlobalSearchModal } from './components/GlobalSearchModal.tsx';
import { LiveTvView } from './components/LiveTvView.tsx';
import { MediaPlayerModal } from './components/MediaPlayerModal.tsx';
import { PortalViewerModal } from './components/PortalViewerModal.tsx';
import { SavedAndApkView } from './components/SavedAndApkView.tsx';

const AdminPanel = lazy(() =>
  import('./components/AdminPanel.tsx').then((m) => ({ default: m.AdminPanel }))
);
import { DEFAULT_FEATURES, INITIAL_DATABASE } from './data/seedData.ts';
import { useOnlineStatus } from './hooks/usePWAInstall.ts';
import { useTvRemote } from './hooks/useTvRemote.ts';
import type {
  ActiveTab,
  ApkReleaseConfig,
  AppSettings,
  BdixSite,
  FeaturedLineup,
  M3uPlaylistSource,
  MediaCatalogItem,
  PlayerMode,
  ReachabilityResult,
  TVChannel,
} from './types.ts';
import { isSmartTvBrowser, safeScrollToTop } from './utils/compat.ts';
import { runSmartNetworkScan, sortChannelsSmart, sortSitesSmart } from './utils/networkProbe.ts';

const FAVORITES_STORAGE_KEY = 'fanta-favorites-v1';
const TV_MODE_STORAGE_KEY = 'fanta-tv-mode-v1';
const BOOTSTRAP_POLL_MS = 120_000; // Auto-refresh server sites/channels every 2 min

function isAdminRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname.toLowerCase();
  const h = window.location.hash.toLowerCase();
  return p === '/admin' || p.startsWith('/admin/') || h === '#/admin' || h.startsWith('#/admin/');
}

export default function App() {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => (isAdminRoute() ? 'admin' : 'tv'));
  const [tvMode, setTvMode] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(TV_MODE_STORAGE_KEY);
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch {
      // ignore
    }
    return isSmartTvBrowser();
  });

  const toggleTvMode = useCallback(() => {
    setTvMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(TV_MODE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const [channels, setChannels] = useState<TVChannel[]>(INITIAL_DATABASE.channels);
  const [sites, setSites] = useState<BdixSite[]>(INITIAL_DATABASE.sites);
  const [playlists, setPlaylists] = useState<M3uPlaylistSource[]>(INITIAL_DATABASE.playlists || []);
  const [apkRelease, setApkRelease] = useState<ApkReleaseConfig>(INITIAL_DATABASE.apkRelease);
  const [settings, setSettings] = useState<AppSettings>(INITIAL_DATABASE.settings);

  const features = useMemo(
    () => ({ ...DEFAULT_FEATURES, ...(settings.features || {}) }),
    [settings.features]
  );

  const [autoSortReachable, setAutoSortReachable] = useState(true);
  const [reachability, setReachability] = useState<Record<string, ReachabilityResult>>({});
  const [featured, setFeatured] = useState<FeaturedLineup | null>(null);
  const [isScanning, setIsScanning] = useState(false);

  const [activeChannelId, setActiveChannelId] = useState<string>(
    INITIAL_DATABASE.channels.find((c) => c.id === 'ch-stc-102')?.id ||
      INITIAL_DATABASE.channels[0].id
  );
  const [playerMode, setPlayerMode] = useState<PlayerMode>('inline');
  const [openPortal, setOpenPortal] = useState<{ site: BdixSite; initialUrl?: string } | null>(null);
  const [activeMedia, setActiveMedia] = useState<MediaCatalogItem | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  // Admin auth token held strictly in memory (never stored in localStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try {
      const saved = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
      if (saved) return new Set(JSON.parse(saved) as string[]);
    } catch {
      // ignore
    }
    return new Set(['ch-stc-102', 'ch-stc-109']);
  });

  const isScanningRef = useRef(false);
  const autoSkipFailedRef = useRef<Set<string>>(new Set());
  const hasAutoSelectedOnlineRef = useRef(false);
  const sitesRef = useRef(sites);
  const channelsRef = useRef(channels);
  const reachabilityRef = useRef(reachability);

  useEffect(() => {
    sitesRef.current = sites;
    channelsRef.current = channels;
  }, [sites, channels]);

  useEffect(() => {
    reachabilityRef.current = reachability;
  }, [reachability]);

  const toggleFavorite = useCallback((id: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(Array.from(next)));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const fetchBootstrap = useCallback(async () => {
    try {
      const res = await fetch('/api/bootstrap', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.channels)) setChannels(data.channels);
      if (Array.isArray(data.sites)) setSites(data.sites);
      if (Array.isArray(data.playlists)) setPlaylists(data.playlists);
      if (data.apkRelease) setApkRelease(data.apkRelease);
      if (data.settings) {
        setSettings(data.settings);
        setAutoSortReachable(Boolean(data.settings.autoSortReachable));
      }
      if (data.featured && typeof data.featured === 'object') {
        setFeatured(data.featured as FeaturedLineup);
      }
      if (data.reachability && typeof data.reachability === 'object') {
        const nextReach = data.reachability as Record<string, ReachabilityResult>;
        setReachability((prev) => {
          const merged: Record<string, ReachabilityResult> = { ...prev };
          for (const [url, incoming] of Object.entries(nextReach)) {
            const existing = merged[url];
            if (!existing || (incoming.checkedAt || 0) >= (existing.checkedAt || 0)) {
              merged[url] = incoming;
            }
          }
          return merged;
        });

        if (!hasAutoSelectedOnlineRef.current) {
          const list: TVChannel[] = Array.isArray(data.channels) ? data.channels : channelsRef.current;
          const activeList = list.filter((c) => c.isActive);
          const firstHealthy =
            activeList.find((c) => {
              const r = nextReach[c.streamUrl];
              return r?.status === 'working' && r?.healthyLongtime;
            }) ||
            activeList.find((c) => nextReach[c.streamUrl]?.status === 'working') ||
            activeList.find((c) => nextReach[c.streamUrl]?.status === 'slow');
          if (firstHealthy) {
            hasAutoSelectedOnlineRef.current = true;
            setActiveChannelId((currentId) => {
              const cur = activeList.find((c) => c.id === currentId);
              const curStatus = cur ? nextReach[cur.streamUrl]?.status : undefined;
              if (!cur || curStatus === 'unreachable' || curStatus === 'slow') {
                return firstHealthy.id;
              }
              return currentId;
            });
          } else if (
            activeList.length > 0 &&
            activeList.every((c) => Boolean(nextReach[c.streamUrl]?.status))
          ) {
            hasAutoSelectedOnlineRef.current = true;
          }
        }
      }
    } catch {
      // Keep bundled seed catalog visible offline
    }
  }, []);

  useEffect(() => {
    void fetchBootstrap();
    // Automatic background updates for channels, FTP sites & APK links
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchBootstrap();
      }
    }, BOOTSTRAP_POLL_MS);

    // Quick follow-up polls right after load so incremental server reachability
    // replaces "Checking" with real Online/Offline statuses within seconds.
    const t1 = window.setTimeout(() => void fetchBootstrap(), 4_000);
    const t2 = window.setTimeout(() => void fetchBootstrap(), 10_000);
    const t3 = window.setTimeout(() => void fetchBootstrap(), 18_000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void fetchBootstrap();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearInterval(pollTimer);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchBootstrap]);

  useEffect(() => {
    const syncRoute = () => {
      if (isAdminRoute()) {
        setActiveTab('admin');
      } else {
        setActiveTab((cur) => (cur === 'admin' ? 'tv' : cur));
      }
    };
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'ftp' && !features.showFtpTab) {
      setActiveTab('tv');
    } else if (activeTab === 'saved' && !features.showDownloadsTab) {
      setActiveTab('tv');
    }
  }, [activeTab, features.showFtpTab, features.showDownloadsTab]);

  const sortedChannels = useMemo(
    () => sortChannelsSmart(channels, reachability, autoSortReachable),
    [channels, reachability, autoSortReachable]
  );

  const sortedSites = useMemo(
    () => sortSitesSmart(sites, reachability, autoSortReachable),
    [sites, reachability, autoSortReachable]
  );

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || sortedChannels[0] || null,
    [channels, activeChannelId, sortedChannels]
  );

  const runScan = useCallback(async () => {
    if (isScanningRef.current) return;
    isScanningRef.current = true;
    setIsScanning(true);
    const urls = [
      ...sitesRef.current.filter((s) => s.isActive).map((s) => s.url),
      ...channelsRef.current.filter((c) => c.isActive).map((c) => c.streamUrl),
    ];
    try {
      await runSmartNetworkScan(urls, (url, result) => {
        setReachability((prev) => ({ ...prev, [url]: result }));
      });
    } finally {
      isScanningRef.current = false;
      setIsScanning(false);
    }
  }, []);

  // Reachability is pre-computed in the background on the server and delivered via /api/bootstrap,
  // so initial browsing is instant with zero competing browser probe requests.

  const playableList = useMemo(
    () => sortedChannels.filter((c) => c.isActive),
    [sortedChannels]
  );
  const playableListRef = useRef<TVChannel[]>(playableList);
  useEffect(() => {
    playableListRef.current = playableList;
  }, [playableList]);

  const handleNextChannel = useCallback(() => {
    if (playableList.length === 0) return;
    autoSkipFailedRef.current.clear();
    const idx = playableList.findIndex((c) => c.id === activeChannelId);
    const next = playableList[(idx + 1) % playableList.length];
    if (next) setActiveChannelId(next.id);
  }, [playableList, activeChannelId]);

  const handlePrevChannel = useCallback(() => {
    if (playableList.length === 0) return;
    autoSkipFailedRef.current.clear();
    const idx = playableList.findIndex((c) => c.id === activeChannelId);
    const prev = playableList[(idx - 1 + playableList.length) % playableList.length];
    if (prev) setActiveChannelId(prev.id);
  }, [playableList, activeChannelId]);

  const handleJumpChannelNumber = useCallback(
    (num: number) => {
      const target = channels.find((c) => c.isActive && c.number === num);
      if (target) {
        autoSkipFailedRef.current.clear();
        setActiveChannelId(target.id);
        setActiveTab('tv');
        if (playerMode === 'hidden') setPlayerMode('inline');
      }
    },
    [channels, playerMode]
  );

  const handleStreamErrorReport = useCallback((url: string) => {
    setReachability((prev) => ({
      ...prev,
      [url]: { status: 'unreachable', checkedAt: Date.now(), source: 'browser' },
    }));
  }, []);

  const handleStreamLatencyReport = useCallback((url: string, latencyMs: number) => {
    setReachability((prev) => ({
      ...prev,
      [url]: {
        status: latencyMs > 1800 ? 'slow' : 'working',
        latencyMs,
        checkedAt: Date.now(),
        source: 'browser',
      },
    }));
  }, []);

  const handleAutoNextOffline = useCallback((failedChannelId: string) => {
    autoSkipFailedRef.current.add(failedChannelId);
    const list = playableListRef.current;
    if (list.length <= 1) return;

    const failedIdx = Math.max(
      0,
      list.findIndex((c) => c.id === failedChannelId)
    );
    const reach = reachabilityRef.current;
    const orderedCandidates: TVChannel[] = [];
    for (let i = 1; i < list.length; i++) {
      orderedCandidates.push(list[(failedIdx + i) % list.length]);
    }

    const untried = orderedCandidates.filter((c) => !autoSkipFailedRef.current.has(c.id));
    if (untried.length === 0) return;

    // Strictly prefer longtime healthy channels, then working, then unverified (skipping delayed/offline)
    const nextHealthyLong = untried.find((c) => {
      const r = reach[c.streamUrl];
      return r?.status === 'working' && r?.healthyLongtime;
    });
    const nextWorking = untried.find((c) => reach[c.streamUrl]?.status === 'working');
    const nextUnverified = untried.find((c) => {
      const st = reach[c.streamUrl]?.status;
      return st !== 'unreachable' && st !== 'slow';
    });
    const next = nextHealthyLong || nextWorking || nextUnverified;
    if (next) {
      setActiveChannelId(next.id);
    }
  }, []);

  // Lock background page scroll while inside-app portal viewer is open
  useEffect(() => {
    if (!openPortal) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [openPortal]);

  // Global minimal search shortcut (Ctrl+K / Cmd+K or "/")
  useEffect(() => {
    if (activeTab === 'admin') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === '/' && !inField && !openPortal && !activeMedia) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, openPortal, activeMedia]);

  const { digitsBuffer } = useTvRemote({
    enabled: tvMode,
    onNextChannel: handleNextChannel,
    onPrevChannel: handlePrevChannel,
    onJumpChannelNumber: handleJumpChannelNumber,
    onExitMax: () => {
      if (openPortal) {
        setOpenPortal(null);
      } else if (playerMode === 'max') {
        setPlayerMode('inline');
      }
    },
  });

  // Switch tab seamlessly while keeping active video playing in floating Mini Player
  const switchTab = (nextTab: ActiveTab) => {
    if (
      features.showMiniPlayer &&
      activeTab === 'tv' &&
      nextTab !== 'tv' &&
      playerMode === 'inline' &&
      activeChannel &&
      activeChannel.kind !== 'embed'
    ) {
      setPlayerMode('mini');
    } else if (!features.showMiniPlayer && nextTab !== 'tv' && playerMode === 'mini') {
      setPlayerMode('hidden');
    } else if (nextTab === 'tv' && playerMode === 'mini') {
      setPlayerMode('inline');
    }
    setActiveTab(nextTab);
    safeScrollToTop(true);
  };

  const handleSelectChannel = (ch: TVChannel) => {
    autoSkipFailedRef.current.clear();
    setActiveChannelId(ch.id);
    if (activeTab !== 'tv') {
      setActiveTab('tv');
      safeScrollToTop(true);
    }
    setPlayerMode('inline');
  };

  // Exit private /admin URL back to the public site
  const exitAdminRoute = () => {
    if (window.location.pathname.toLowerCase().startsWith('/admin') || window.location.hash.toLowerCase().startsWith('#/admin')) {
      window.history.pushState({}, '', '/');
    }
    setActiveTab('tv');
    safeScrollToTop(true);
  };

  // Public navigation NEVER exposes Admin or APK/upload internals (strictly via hidden /admin)
  const navItems: { id: ActiveTab; label: string; shortLabel: string; mobileLabel: string; icon: React.ReactNode }[] = [
    { id: 'tv', label: 'Live TV', shortLabel: 'TV', mobileLabel: 'Home', icon: <Tv className="w-5 h-5" /> },
    ...(features.showFtpTab
      ? [{ id: 'ftp' as ActiveTab, label: 'FTP Sites', shortLabel: 'FTP', mobileLabel: 'FTP', icon: <Globe className="w-5 h-5" /> }]
      : []),
    ...(features.showDownloadsTab
      ? [{ id: 'saved' as ActiveTab, label: 'Saved', shortLabel: 'Saved', mobileLabel: 'Saved', icon: <Bookmark className="w-5 h-5" /> }]
      : []),
  ];

  const accentHex = settings.accentColor || '#F97316';

  return (
    <div
      className={`min-h-dvh text-[#F4F6F9] flex flex-col ${tvMode ? 'tv-mode' : ''}`}
      style={{ '--fanta-accent': accentHex } as React.CSSProperties}
    >
      {/* Optional Admin Announcement Bar */}
      {features.showAnnouncement && settings.announcementText && (
        <div
          className="px-4 py-2 text-center text-xs font-medium text-white"
          style={{ backgroundColor: accentHex }}
        >
          {settings.announcementText}
        </div>
      )}

      {/* Ultra-Compact Dynamic Header for Phone, Tablet, Laptop, Desktop & Smart TV */}
      <header className={`sticky top-0 z-30 h-13 sm:h-14 bg-[#080A0F] border-b border-white/10 ${tvMode ? 'border-white/15' : ''}`}>
        <div className={`${tvMode ? 'max-w-[1640px] px-5 lg:px-10' : 'max-w-[1440px] px-3 sm:px-5 lg:px-8'} mx-auto h-full flex items-center justify-between gap-3 sm:gap-6`}>
          {/* Zone 1: Compact Brand Wordmark */}
          <button
            onClick={() => (activeTab === 'admin' ? exitAdminRoute() : switchTab('tv'))}
            aria-label="FanTa Home"
            className="whitespace-nowrap shrink-0 flex items-center"
          >
            <FanTaLogo size="sm" />
          </button>

          {/* Zone 2: Dynamic Single-Line Nav (tablet/laptop/desktop/TV) */}
          {activeTab !== 'admin' ? (
            <nav className="hidden sm:flex items-center gap-1 md:gap-2 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06] text-xs md:text-[13px] font-medium">
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => switchTab(item.id)}
                    className={`relative px-3 md:px-4 py-1.5 rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#F97316] text-white shadow-[0_4px_14px_-6px_rgba(249,115,22,0.8)]'
                        : 'text-slate-300 hover:text-white hover:bg-white/6'
                    }`}
                    style={active ? { backgroundColor: accentHex } : undefined}
                  >
                    <span className="md:hidden">{item.shortLabel}</span>
                    <span className="hidden md:inline">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          ) : (
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Admin Console
            </span>
          )}

          {/* Zone 3: Minimal Global Search + Home shortcut on sub-tabs + Compact TV Mode Toggle */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {activeTab !== 'admin' && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                title="Search channels, movies & FTP sites (/)"
                aria-label="Search channels, movies and FTP sites"
                className="inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-white/8 hover:bg-white/14 text-slate-100 transition-colors shrink-0"
              >
                <Search className="w-4 h-4 text-[#F97316]" />
              </button>
            )}
            {activeTab !== 'admin' && activeTab !== 'tv' && (
              <button
                onClick={() => switchTab('tv')}
                title="Go to Home"
                aria-label="Go to Home"
                className="inline-flex items-center gap-1 h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg text-xs font-medium bg-white/8 hover:bg-white/14 text-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <Home className="w-3.5 h-3.5 text-[#F97316]" />
                <span className="hidden md:inline">Home</span>
              </button>
            )}
            {activeTab === 'admin' ? (
              <button
                onClick={exitAdminRoute}
                className="inline-flex items-center gap-1.5 h-8 sm:h-9 px-3 rounded-lg text-xs font-medium bg-white/8 hover:bg-white/14 text-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Site
              </button>
            ) : features.showTvModeButton ? (
              <button
                onClick={toggleTvMode}
                aria-label={tvMode ? 'Turn off TV Mode' : 'Turn on TV Mode'}
                className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-xl text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 border border-white/10"
                style={
                  tvMode
                    ? { backgroundColor: accentHex, color: '#ffffff', borderColor: 'transparent' }
                    : { backgroundColor: 'rgba(255,255,255,0.08)', color: '#f1f5f9' }
                }
              >
                <Tv className="w-3.5 h-3.5 shrink-0" />
                <span>{tvMode ? 'TV On' : 'TV Mode'}</span>
              </button>
            ) : (
              <span className="w-8" />
            )}
          </div>
        </div>
      </header>

      {/* Main Content with Smooth Compositor View Transition */}
      <main
        key={activeTab}
        className={`fanta-view-enter flex-1 w-full mx-auto py-3 sm:py-4 lg:py-5 pb-24 sm:pb-12 ${
          tvMode ? 'max-w-[1640px] px-5 lg:px-10 sm:pb-16' : 'max-w-[1440px] px-3 sm:px-5 lg:px-8'
        }`}
      >
        {activeTab === 'tv' && (
          <LiveTvView
            channels={sortedChannels}
            sites={sortedSites}
            activeChannel={activeChannel}
            playerMode={playerMode}
            onSelectChannel={handleSelectChannel}
            onOpenPortalModal={(site, initialUrl) => setOpenPortal({ site, initialUrl })}
            onPlayerModeChange={setPlayerMode}
            onPrevChannel={handlePrevChannel}
            onNextChannel={handleNextChannel}
            favorites={favorites}
            onToggleFavorite={toggleFavorite}
            reachability={reachability}
            isScanning={isScanning}
            onScanNow={() => void runScan()}
            autoSortReachable={autoSortReachable}
            onToggleAutoSort={() => setAutoSortReachable((v) => !v)}
            defaultZoom={settings.defaultPlayerZoom}
            onStreamErrorReport={handleStreamErrorReport}
            onStreamLatencyReport={handleStreamLatencyReport}
            onAutoNextOffline={handleAutoNextOffline}
            settings={settings}
            featured={featured}
            isPlayerSuspended={Boolean(openPortal) || Boolean(activeMedia)}
            onOpenFtpTab={() => switchTab('ftp')}
            onPlayDirect={(item) => setActiveMedia(item)}
          />
        )}

        {activeTab === 'ftp' && (
          <FtpHubView
            sites={sortedSites}
            reachability={reachability}
            isScanning={isScanning}
            onScanNow={() => void runScan()}
            onOpenInside={(site, initialUrl) =>
              setOpenPortal({ site, initialUrl: initialUrl || site.url })
            }
            onPlayDirect={(item) => setActiveMedia(item)}
            autoSortReachable={autoSortReachable}
            onToggleAutoSort={() => setAutoSortReachable((v) => !v)}
          />
        )}

        {activeTab === 'saved' && (
          <SavedAndApkView
            channels={channels}
            favorites={favorites}
            onToggleFavorite={toggleFavorite}
            onSelectChannel={handleSelectChannel}
            apkRelease={apkRelease}
          />
        )}

        {activeTab === 'admin' && (
          <Suspense
            fallback={
              <div className="max-w-md mx-auto py-16 text-center text-sm text-slate-400">
                Loading Admin Console...
              </div>
            }
          >
            <AdminPanel
              token={adminToken}
              onTokenChange={setAdminToken}
              channels={channels}
              sites={sites}
              playlists={playlists}
              apkRelease={apkRelease}
              settings={settings}
              onDataRefresh={fetchBootstrap}
            />
          </Suspense>
        )}
      </main>

      {/* Persistent Floating Mini / Max Player */}
      {(playerMode === 'mini' || playerMode === 'max') && activeChannel && (
        <FanTaPlayer
          channel={activeChannel}
          reachability={reachability[activeChannel.streamUrl]}
          mode={playerMode}
          onModeChange={(nextMode) => {
            setPlayerMode(nextMode);
            if (nextMode === 'inline') setActiveTab('tv');
          }}
          onPrevChannel={handlePrevChannel}
          onNextChannel={handleNextChannel}
          isFavorite={favorites.has(activeChannel.id)}
          onToggleFavorite={toggleFavorite}
          defaultZoom={settings.defaultPlayerZoom}
          onStreamErrorReport={handleStreamErrorReport}
          onStreamLatencyReport={handleStreamLatencyReport}
          onAutoNextOffline={handleAutoNextOffline}
          isSuspended={Boolean(openPortal) || Boolean(activeMedia)}
        />
      )}

      {/* Direct In-App Movie & FTP Video Player + Downloader */}
      <MediaPlayerModal
        item={activeMedia}
        site={activeMedia ? sites.find((s) => s.id === activeMedia.siteId) || null : null}
        onClose={() => setActiveMedia(null)}
        onOpenPortalFallback={(site, initialUrl) => setOpenPortal({ site, initialUrl })}
      />

      {/* Inside-App BDIX Portal & Movie Viewer */}
      <PortalViewerModal
        site={openPortal?.site || null}
        initialUrl={openPortal?.initialUrl}
        reachability={openPortal ? reachability[openPortal.site.url] : undefined}
        onClose={() => setOpenPortal(null)}
        onGoHome={() => {
          setOpenPortal(null);
          setActiveTab('tv');
          safeScrollToTop(true);
        }}
      />

      {/* Minimal Global Search Overlay (Channels + Movies + FTP Sites) */}
      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        channels={sortedChannels}
        sites={sortedSites}
        onSelectChannel={handleSelectChannel}
        onPlayMovie={(item) => setActiveMedia(item)}
        onOpenSite={(site) => setOpenPortal({ site, initialUrl: site.url })}
      />

      {/* Smart TV Numeric Channel Jump OSD */}
      {digitsBuffer && (
        <div className="fixed top-20 right-6 z-50 px-5 py-3 rounded-xl bg-black/90 border border-[#F97316] font-mono text-3xl font-semibold text-white tabular-nums fanta-modal-enter">
          CH {digitsBuffer}
        </div>
      )}

      {/* Offline Mode Indicator */}
      {!isOnline && (
        <div className="fixed bottom-20 left-4 md:bottom-6 z-50 px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium shadow-lg">
          Offline — Showing cached channel list
        </div>
      )}

      {/* Quiet Centralized Footer (no public admin/dev downloads exposed) */}
      {features.showFooter && activeTab !== 'admin' && (
        <footer className="hidden sm:block border-t border-white/8 bg-[#080A0F]/80">
          <div className="max-w-[1440px] mx-auto px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <FanTaLogo size="sm" />
            <div className="flex items-center gap-5">
              <a
                href="http://stctvbd.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-slate-300 transition-colors"
              >
                stctvbd.com
              </a>
              <a
                href="https://stcfunbd.blogspot.com/?m=1"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-slate-300 transition-colors"
              >
                stcfunbd.blogspot.com
              </a>
            </div>
          </div>
        </footer>
      )}

      {/* Smart TV Remote Hint Strip (only visible when TV Mode is active on larger screens) */}
      {tvMode && activeTab !== 'admin' && (
        <div
          aria-hidden="true"
          className="hidden sm:flex fixed bottom-3 left-1/2 -translate-x-1/2 z-30 items-center gap-4 px-5 py-2 rounded-full bg-[#0E121B] border border-white/15 text-xs text-slate-300 shadow-xl"
        >
          <span><strong className="text-white">Arrows</strong> Navigate</span>
          <span className="text-white/20">·</span>
          <span><strong className="text-white">OK</strong> Watch</span>
          <span className="text-white/20">·</span>
          <span><strong className="text-white">CH±</strong> Switch</span>
          <span className="text-white/20">·</span>
          <span><strong className="text-white">0–9</strong> Channel</span>
          <span className="text-white/20">·</span>
          <span><strong className="text-white">Back</strong> Close</span>
        </div>
      )}

      {/* Android Material-3 Style Bottom Navigation Bar (phones only) */}
      {activeTab !== 'admin' && (
        <nav
          aria-label="Primary navigation"
          className="sm:hidden fixed bottom-0 inset-x-0 z-40 min-h-[60px] pb-safe bg-[#0B0E14] border-t border-white/10 flex items-stretch justify-around"
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => switchTab(item.id)}
                className={`flex-1 flex flex-col items-center justify-center gap-1 py-2 transition-colors active:scale-95 ${
                  active ? 'text-white' : 'text-slate-400'
                }`}
              >
                <span
                  className="inline-flex items-center justify-center px-5 py-1 rounded-full transition-colors"
                  style={
                    active
                      ? { backgroundColor: `${accentHex}30`, color: accentHex }
                      : undefined
                  }
                >
                  {item.icon}
                </span>
                <span
                  className="text-[11px] font-medium leading-none"
                  style={active ? { color: accentHex } : undefined}
                >
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}

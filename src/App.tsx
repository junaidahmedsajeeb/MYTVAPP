import { Bookmark, Globe, ShieldCheck, Tv } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminPanel } from './components/AdminPanel.tsx';
import { FanTaLogo } from './components/FanTaLogo.tsx';
import { FanTaPlayer } from './components/FanTaPlayer.tsx';
import { FtpHubView } from './components/FtpHubView.tsx';
import { LiveTvView } from './components/LiveTvView.tsx';
import { PortalViewerModal } from './components/PortalViewerModal.tsx';
import { SavedAndApkView } from './components/SavedAndApkView.tsx';
import { DEFAULT_FEATURES, INITIAL_DATABASE } from './data/seedData.ts';
import { useOnlineStatus } from './hooks/usePWAInstall.ts';
import { useTvRemote } from './hooks/useTvRemote.ts';
import type {
  ActiveTab,
  ApkReleaseConfig,
  AppSettings,
  BdixSite,
  M3uPlaylistSource,
  PlayerMode,
  ReachabilityResult,
  TVChannel,
} from './types.ts';
import { runSmartNetworkScan, sortChannelsSmart, sortSitesSmart } from './utils/networkProbe.ts';

const FAVORITES_STORAGE_KEY = 'fanta-favorites-v1';
const BOOTSTRAP_POLL_MS = 120_000; // Auto-refresh server sites/channels every 2 min
const SCAN_REFRESH_MS = 300_000; // Re-probe network reachability every 5 min

export default function App() {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<ActiveTab>('tv');
  const [tvMode, setTvMode] = useState(false);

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
  const [isScanning, setIsScanning] = useState(false);

  const [activeChannelId, setActiveChannelId] = useState<string>(
    INITIAL_DATABASE.channels.find((c) => c.id === 'ch-mux-test')?.id ||
      INITIAL_DATABASE.channels[0].id
  );
  const [playerMode, setPlayerMode] = useState<PlayerMode>('inline');
  const [openPortalSite, setOpenPortalSite] = useState<BdixSite | null>(null);

  // Admin auth token held strictly in memory (never stored in localStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try {
      const saved = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
      if (saved) return new Set(JSON.parse(saved) as string[]);
    } catch {
      // ignore
    }
    return new Set(['ch-stctvbd', 'ch-stcfunbd']);
  });

  const hasAutoScannedRef = useRef(false);
  const isScanningRef = useRef(false);
  const sitesRef = useRef(sites);
  const channelsRef = useRef(channels);

  useEffect(() => {
    sitesRef.current = sites;
    channelsRef.current = channels;
  }, [sites, channels]);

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

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void fetchBootstrap();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchBootstrap]);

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

  // Automatic initial + periodic reachability re-scan so working sites stay first
  useEffect(() => {
    if (!settings.autoCheckOnLaunch) return;
    if (!hasAutoScannedRef.current) {
      hasAutoScannedRef.current = true;
      const bootTimer = window.setTimeout(() => {
        void runScan();
      }, 650);
      const scanTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          void runScan();
        }
      }, SCAN_REFRESH_MS);
      return () => {
        window.clearTimeout(bootTimer);
        window.clearInterval(scanTimer);
      };
    }
  }, [runScan, settings.autoCheckOnLaunch]);

  const playableList = useMemo(
    () => sortedChannels.filter((c) => c.isActive),
    [sortedChannels]
  );

  const handleNextChannel = useCallback(() => {
    if (playableList.length === 0) return;
    const idx = playableList.findIndex((c) => c.id === activeChannelId);
    const next = playableList[(idx + 1) % playableList.length];
    if (next) setActiveChannelId(next.id);
  }, [playableList, activeChannelId]);

  const handlePrevChannel = useCallback(() => {
    if (playableList.length === 0) return;
    const idx = playableList.findIndex((c) => c.id === activeChannelId);
    const prev = playableList[(idx - 1 + playableList.length) % playableList.length];
    if (prev) setActiveChannelId(prev.id);
  }, [playableList, activeChannelId]);

  const handleJumpChannelNumber = useCallback(
    (num: number) => {
      const target = channels.find((c) => c.isActive && c.number === num);
      if (target) {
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

  const { digitsBuffer } = useTvRemote({
    enabled: tvMode,
    onNextChannel: handleNextChannel,
    onPrevChannel: handlePrevChannel,
    onJumpChannelNumber: handleJumpChannelNumber,
    onExitMax: () => {
      if (openPortalSite) {
        setOpenPortalSite(null);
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
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectChannel = (ch: TVChannel) => {
    setActiveChannelId(ch.id);
    if (activeTab !== 'tv') {
      setActiveTab('tv');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setPlayerMode('inline');
  };

  const navItems: { id: ActiveTab; label: string; mobileLabel: string; icon: React.ReactNode }[] = [
    { id: 'tv', label: 'Live TV', mobileLabel: 'Live TV', icon: <Tv className="w-5 h-5" /> },
    ...(features.showFtpTab
      ? [{ id: 'ftp' as ActiveTab, label: 'FTP Sites', mobileLabel: 'FTP', icon: <Globe className="w-5 h-5" /> }]
      : []),
    ...(features.showDownloadsTab
      ? [{ id: 'saved' as ActiveTab, label: 'Downloads', mobileLabel: 'Saved', icon: <Bookmark className="w-5 h-5" /> }]
      : []),
    { id: 'admin', label: 'Admin', mobileLabel: 'Admin', icon: <ShieldCheck className="w-5 h-5" /> },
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

      {/* Clean 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 sm:h-16 bg-[#080A0F]/88 backdrop-blur-lg border-b border-white/8">
        <div className="max-w-[1440px] mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Bespoke FanTa wordmark */}
          <button
            onClick={() => switchTab('tv')}
            aria-label="FanTa Home"
            className="whitespace-nowrap shrink-0"
          >
            <FanTaLogo size="sm" />
          </button>

          {/* Zone 2: Clean Single-Line Nav Links (desktop) */}
          <nav className="hidden md:flex items-center gap-8 text-sm font-medium">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => switchTab(item.id)}
                className={`relative py-1 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id ? 'text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
                {activeTab === item.id && (
                  <span
                    className="absolute inset-x-0 -bottom-[17px] h-[2px]"
                    style={{ backgroundColor: accentHex }}
                  />
                )}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            {features.showTvModeButton ? (
              <button
                onClick={() => setTvMode((v) => !v)}
                className="px-4 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                style={
                  tvMode
                    ? { backgroundColor: accentHex, color: '#ffffff' }
                    : { backgroundColor: 'rgba(255,255,255,0.08)', color: '#f1f5f9' }
                }
              >
                {tvMode ? 'TV Mode On' : 'TV Mode'}
              </button>
            ) : (
              <span className="w-12" />
            )}
          </div>
        </div>
      </header>

      {/* Main Content with Smooth Compositor View Transition */}
      <main
        key={activeTab}
        className="fanta-view-enter flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 md:pb-14"
      >
        {activeTab === 'tv' && (
          <LiveTvView
            channels={sortedChannels}
            sites={sortedSites}
            activeChannel={activeChannel}
            playerMode={playerMode}
            onSelectChannel={handleSelectChannel}
            onOpenPortalModal={(site) => setOpenPortalSite(site)}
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
            settings={settings}
          />
        )}

        {activeTab === 'ftp' && (
          <FtpHubView
            sites={sortedSites}
            reachability={reachability}
            isScanning={isScanning}
            onScanNow={() => void runScan()}
            onOpenInside={(site) => setOpenPortalSite(site)}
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
        />
      )}

      {/* Inside-App BDIX Portal Modal */}
      <PortalViewerModal
        site={openPortalSite}
        reachability={openPortalSite ? reachability[openPortalSite.url] : undefined}
        onClose={() => setOpenPortalSite(null)}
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

      {/* Quiet Centralized Footer */}
      {features.showFooter && (
        <footer className="hidden md:block border-t border-white/8 bg-[#080A0F]/80">
          <div className="max-w-[1440px] mx-auto px-6 lg:px-8 py-6 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-500">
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
              <a
                href="/api/export/playlist.m3u8"
                download="fanta-bdix-channels.m3u8"
                className="hover:text-slate-300 transition-colors"
              >
                M3U8 Playlist
              </a>
            </div>
          </div>
        </footer>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 pb-safe bg-[#0B0E14]/95 backdrop-blur-lg border-t border-white/10 grid items-center"
        style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => switchTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 h-full transition-colors ${
                active ? 'text-[#F97316]' : 'text-slate-400'
              }`}
              style={active ? { color: accentHex } : undefined}
            >
              {item.icon}
              <span className="text-[10px] font-medium leading-none">{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

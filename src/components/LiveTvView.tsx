import { ExternalLink, Heart, Play, RefreshCw, Search } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import heroBroadcastImg from '../assets/images/fanta_hero_broadcast_1798019305831.jpg';
import moviesCardImg from '../assets/images/fanta_movies_card_1798019303800.jpg';
import newsCardImg from '../assets/images/fanta_news_card_1798019303648.jpg';
import sportsCardImg from '../assets/images/fanta_sports_card_1798019304870.jpg';
import { DEFAULT_FEATURES, DEFAULT_HOME_SECTIONS } from '../data/seedData.ts';
import type {
  AppSettings,
  BdixSite,
  ChannelCategory,
  FeaturedLineup,
  HomeSectionConfig,
  MediaCatalogItem,
  PlayerMode,
  ReachabilityResult,
  TVChannel,
} from '../types.ts';
import { FanTaPlayer } from './FanTaPlayer.tsx';
import { ServerContentShowcase } from './ServerContentShowcase.tsx';

interface LiveTvViewProps {
  channels: TVChannel[];
  sites: BdixSite[];
  activeChannel: TVChannel | null;
  playerMode: PlayerMode;
  onSelectChannel: (channel: TVChannel) => void;
  onOpenPortalModal: (site: BdixSite, initialUrl?: string) => void;
  onPlayerModeChange: (mode: PlayerMode) => void;
  onPrevChannel: () => void;
  onNextChannel: () => void;
  favorites: Set<string>;
  onToggleFavorite: (id: string) => void;
  reachability: Record<string, ReachabilityResult>;
  isScanning: boolean;
  onScanNow: () => void;
  autoSortReachable: boolean;
  onToggleAutoSort: () => void;
  defaultZoom: 'fit' | 'cover' | 'zoom125' | 'zoom150';
  onStreamErrorReport: (url: string) => void;
  onStreamLatencyReport?: (url: string, latencyMs: number) => void;
  onAutoNextOffline?: (failedChannelId: string) => void;
  settings: AppSettings;
  featured?: FeaturedLineup | null;
  isPlayerSuspended?: boolean;
  onOpenFtpTab?: () => void;
  onPlayDirect?: (item: MediaCatalogItem) => void;
}

function isSafeExternalUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

type TvFilterTab = 'All' | 'Featured' | 'Working' | 'Indian' | ChannelCategory;

const CATEGORIES: TvFilterTab[] = [
  'All',
  'Featured',
  'Working',
  'Bangla',
  'Sports',
  'Indian',
  'Movies',
  'Kids',
  'Documentary',
  'Islamic',
  'News',
  'Entertainment',
  'International',
];

function isIndianEntertainmentChannel(ch: TVChannel): boolean {
  const n = ch.name.toLowerCase();
  return /(star jalsha|jalsha movies|zee bangla|colors bangla|star plus|colors|sony tv|star gold|zee cinema|colors cineplex|and picture|sony aath|sun bangla|enterr10)/.test(
    n
  );
}

function isStcPriority(ch: TVChannel): boolean {
  const src = (ch.sourceName || '').toLowerCase();
  const u = (ch.streamUrl || '').toLowerCase();
  return ch.id.startsWith('ch-stc-') || src.includes('stc') || u.includes('stctvbd.com');
}

const SPOTLIGHT_CARDS: {
  title: string;
  subtitle: string;
  category: ChannelCategory;
  image: string;
}[] = [
  {
    title: 'Live News Desks',
    subtitle: 'Somoy, Jamuna, Independent, Ekattor & global feeds',
    category: 'News',
    image: newsCardImg,
  },
  {
    title: 'Matchday & Sports',
    subtitle: 'BDIX sports portals ready for cricket & football nights',
    category: 'Sports',
    image: sportsCardImg,
  },
  {
    title: 'Cinema & Streams',
    subtitle: 'HD movie channels, direct MP4 playback & downloads',
    category: 'Movies',
    image: moviesCardImg,
  },
];

const ChannelThumb: React.FC<{
  channel: TVChannel;
  hasSnapshot: boolean;
  hasCachedLogo: boolean;
  preferLogo?: boolean;
  sizeClass: string;
  textClass: string;
}> = ({ channel, hasSnapshot, hasCachedLogo, preferLogo = false, sizeClass, textClass }) => {
  const [snapFailed, setSnapFailed] = useState(false);
  const [logoStage, setLogoStage] = useState<0 | 1 | 2>(0);

  const cachedLogoSrc = hasCachedLogo ? `/api/tv/logo/${encodeURIComponent(channel.id)}` : '';
  const remoteLogoSrc =
    channel.logoUrl && /^https?:\/\//i.test(channel.logoUrl) ? channel.logoUrl : '';
  const activeLogoSrc =
    logoStage === 0 ? cachedLogoSrc || remoteLogoSrc : logoStage === 1 ? remoteLogoSrc : '';

  useEffect(() => {
    setSnapFailed(false);
    setLogoStage(0);
  }, [channel.id, hasSnapshot, hasCachedLogo, channel.logoUrl]);

  const handleLogoError = () => {
    if (logoStage === 0 && cachedLogoSrc && remoteLogoSrc && cachedLogoSrc !== remoteLogoSrc) {
      setLogoStage(1);
    } else {
      setLogoStage(2);
    }
  };

  const showLogoMain = Boolean(activeLogoSrc && logoStage < 2) && (preferLogo || !hasSnapshot || snapFailed);
  const showSnapMain = hasSnapshot && !snapFailed && !showLogoMain;
  const showCornerLogo = showSnapMain && Boolean(activeLogoSrc && logoStage < 2);

  return (
    <div
      className={`relative rounded-lg overflow-hidden flex items-center justify-center font-display font-bold text-white shrink-0 border border-white/10 ${sizeClass} ${textClass}`}
      style={{
        backgroundColor: showLogoMain ? '#0B0F17' : `${channel.accentHex || '#F97316'}36`,
      }}
    >
      {showLogoMain ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.16),transparent_72%)]"
          />
          <img
            src={activeLogoSrc}
            alt={channel.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={handleLogoError}
            className="relative w-full h-full object-contain p-1"
          />
        </>
      ) : showSnapMain ? (
        <>
          <img
            src={`/api/tv/snapshot/${encodeURIComponent(channel.id)}`}
            alt={channel.name}
            loading="lazy"
            onError={() => setSnapFailed(true)}
            className="w-full h-full object-cover"
          />
          {showCornerLogo && (
            <span className="absolute bottom-1 left-1 w-5 h-5 rounded-md bg-[#0B0F17]/90 border border-white/15 p-0.5 flex items-center justify-center overflow-hidden shadow">
              <img
                src={activeLogoSrc}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={handleLogoError}
                className="w-full h-full object-contain"
              />
            </span>
          )}
        </>
      ) : (
        channel.logoText || channel.name.slice(0, 2).toUpperCase()
      )}
    </div>
  );
};

function statusCopy(result?: ReachabilityResult): { label: string; colorClass: string } {
  if (!result || result.status === 'unknown' || result.status === 'checking') {
    return { label: 'Checking', colorClass: 'text-slate-400' };
  }
  if (result.status === 'working') {
    const tag = result.healthyLongtime ? 'Healthy' : 'Online';
    return {
      label: result.latencyMs ? `${tag} · ${result.latencyMs} ms` : tag,
      colorClass: result.healthyLongtime ? 'text-emerald-300' : 'text-emerald-400',
    };
  }
  if (result.status === 'slow') {
    return {
      label: result.latencyMs ? `Delayed · ${result.latencyMs} ms` : 'Delayed',
      colorClass: 'text-amber-400',
    };
  }
  return { label: 'Offline', colorClass: 'text-rose-400' };
}

export const LiveTvView: React.FC<LiveTvViewProps> = ({
  channels,
  sites,
  activeChannel,
  playerMode,
  onSelectChannel,
  onOpenPortalModal,
  onPlayerModeChange,
  onPrevChannel,
  onNextChannel,
  favorites,
  onToggleFavorite,
  reachability,
  isScanning,
  onScanNow,
  autoSortReachable,
  onToggleAutoSort,
  defaultZoom,
  onStreamErrorReport,
  onStreamLatencyReport,
  onAutoNextOffline,
  settings,
  featured,
  isPlayerSuspended = false,
  onOpenFtpTab,
  onPlayDirect,
}) => {
  const features = { ...DEFAULT_FEATURES, ...(settings.features || {}) };
  const orderedSections = useMemo(() => {
    const list =
      settings.homeSections && settings.homeSections.length > 0
        ? settings.homeSections
        : DEFAULT_HOME_SECTIONS;
    return [...list].sort((a, b) => a.order - b.order);
  }, [settings.homeSections]);
  const [selectedCategory, setSelectedCategory] = useState<TvFilterTab>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [showOffline, setShowOffline] = useState(false);
  const [snapshotIds, setSnapshotIds] = useState<Set<string>>(new Set());
  const [logoIds, setLogoIds] = useState<Set<string>>(new Set());
  const [siteIconIds, setSiteIconIds] = useState<Set<string>>(new Set());
  const channelGridRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true;
    const loadSnapshots = async () => {
      try {
        const res = await fetch('/api/tv/snapshots', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { ids?: string[] };
        if (active && Array.isArray(data.ids)) {
          setSnapshotIds(new Set(data.ids));
        }
      } catch {
        // ignore
      }
    };
    const loadLogos = async () => {
      try {
        const res = await fetch('/api/tv/logos', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { ids?: string[] };
        if (active && Array.isArray(data.ids)) {
          setLogoIds(new Set(data.ids));
        }
      } catch {
        // ignore
      }
    };
    const loadSiteIcons = async () => {
      try {
        const res = await fetch('/api/site/icons', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { ids?: string[] };
        if (active && Array.isArray(data.ids)) {
          setSiteIconIds(new Set(data.ids));
        }
      } catch {
        // ignore
      }
    };
    void loadSnapshots();
    void loadLogos();
    void loadSiteIcons();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadSnapshots();
        void loadLogos();
      }
    }, 25_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Deduplicate exact duplicate stream URLs (keeping highest-ranked STC-first copy)
  const uniqueActiveChannels = useMemo(() => {
    const seen = new Set<string>();
    const out: TVChannel[] = [];
    for (const ch of channels) {
      if (!ch.isActive) continue;
      if (seen.has(ch.streamUrl)) continue;
      seen.add(ch.streamUrl);
      out.push(ch);
    }
    return out;
  }, [channels]);

  const channelById = useMemo(() => {
    const map = new Map<string, TVChannel>();
    for (const ch of uniqueActiveChannels) map.set(ch.id, ch);
    return map;
  }, [uniqueActiveChannels]);

  // Server-computed verified-online minimum-latency Featured lineup (with STC-first live fallback)
  const featuredGroups = useMemo(() => {
    const resolveIds = (ids?: string[]) =>
      (ids || []).map((id) => channelById.get(id)).filter((c): c is TVChannel => Boolean(c));

    const onlineOnly = (pred: (c: TVChannel) => boolean, limit: number) =>
      uniqueActiveChannels
        .filter((c) => {
          const st = reachability[c.streamUrl]?.status;
          return (st === 'working' || st === 'slow') && pred(c);
        })
        .slice(0, limit);

    const sportsFromServer = resolveIds(featured?.sports);
    const indianFromServer = resolveIds(featured?.indian);
    const kidsFromServer = resolveIds(featured?.kids);
    const docFromServer = resolveIds(featured?.documentary);
    const islamicFromServer = resolveIds(featured?.islamic);

    const sports =
      sportsFromServer.length > 0
        ? sportsFromServer
        : onlineOnly((c) => c.category === 'Sports', 12);
    const indian =
      indianFromServer.length > 0 ? indianFromServer : onlineOnly((c) => isIndianEntertainmentChannel(c), 2);
    const kids =
      kidsFromServer.length > 0 ? kidsFromServer : onlineOnly((c) => c.category === 'Kids', 2);
    const documentary =
      docFromServer.length > 0
        ? docFromServer
        : onlineOnly(
            (c) =>
              c.category === 'Documentary' ||
              /(discovery|nat geo|bbc earth|history|documentary|cgtn doc)/i.test(c.name),
            2
          );
    const islamic =
      islamicFromServer.length > 0
        ? islamicFromServer
        : onlineOnly(
            (c) =>
              c.category === 'Islamic' ||
              /(azan|quran|iqraa|madani|peace tv|makkah|islamic)/i.test(c.name),
            2
          );
    const adminFeaturedIds = uniqueActiveChannels.filter((c) => c.isFeatured).map((c) => c.id);
    const idSet = new Set(
      [...adminFeaturedIds, ...sports, ...indian, ...kids, ...documentary, ...islamic].map((x) =>
        typeof x === 'string' ? x : x.id
      )
    );
    return {
      sports,
      indian,
      kids,
      documentary,
      islamic,
      idSet,
      hasAny: idSet.size > 0,
    };
  }, [featured, channelById, uniqueActiveChannels, reachability]);

  const workingCount = useMemo(
    () =>
      uniqueActiveChannels.filter((c) => {
        const st = reachability[c.streamUrl]?.status;
        return st === 'working' || st === 'slow';
      }).length,
    [uniqueActiveChannels, reachability]
  );

  const offlineCount = useMemo(
    () =>
      uniqueActiveChannels.filter((c) => {
        const r = reachability[c.streamUrl];
        return r?.status === 'unreachable' || r?.autoOff;
      }).length,
    [uniqueActiveChannels, reachability]
  );

  const shouldAutoHideOffline = !showOffline && workingCount > 0;

  const matchesCategory = (ch: TVChannel, cat: TvFilterTab): boolean => {
    if (cat === 'All') return true;
    if (cat === 'Featured') return featuredGroups.idSet.has(ch.id);
    if (cat === 'Working') {
      const st = reachability[ch.streamUrl]?.status;
      return st === 'working' || st === 'slow';
    }
    if (cat === 'Indian') return isIndianEntertainmentChannel(ch);
    return ch.category === cat;
  };

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return uniqueActiveChannels.filter((ch) => {
      const r = reachability[ch.streamUrl];
      const isOff = r?.status === 'unreachable' || r?.autoOff;
      if (selectedCategory === 'Working') {
        if (r?.status !== 'working' && r?.status !== 'slow') return false;
      } else {
        if (shouldAutoHideOffline && isOff && !q) return false;
        if (!matchesCategory(ch, selectedCategory)) return false;
      }
      if (!q) return true;
      return (
        ch.name.toLowerCase().includes(q) ||
        ch.category.toLowerCase().includes(q) ||
        ch.sourceName.toLowerCase().includes(q) ||
        String(ch.number).includes(q)
      );
    });
  }, [uniqueActiveChannels, selectedCategory, searchQuery, reachability, shouldAutoHideOffline, featuredGroups.idSet]);

  const railChannels = useMemo(
    () =>
      uniqueActiveChannels
        .filter((c) => {
          const r = reachability[c.streamUrl];
          if (shouldAutoHideOffline && (r?.status === 'unreachable' || r?.autoOff)) return false;
          return matchesCategory(c, selectedCategory);
        })
        .slice(0, 18),
    [uniqueActiveChannels, reachability, shouldAutoHideOffline, selectedCategory, featuredGroups.idSet]
  );

  const renderThumbnail = (
    ch: TVChannel,
    sizeClass: string,
    textClass: string,
    preferLogo = false
  ) => {
    const slug = ch.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    return (
      <ChannelThumb
        channel={ch}
        hasSnapshot={snapshotIds.has(slug)}
        hasCachedLogo={logoIds.has(slug)}
        preferLogo={preferLogo}
        sizeClass={sizeClass}
        textClass={textClass}
      />
    );
  };

  const renderSection = (section: HomeSectionConfig) => {
    if (!section.enabled) return null;

    switch (section.type) {
      case 'hero':
        return null;

      case 'player':
        return (
          <section
            key={section.id}
            className="sticky top-12 z-20 -mx-3 sm:mx-0 sm:static sm:z-auto w-auto sm:w-full max-w-4xl lg:max-w-[980px] xl:max-w-[1080px] 2xl:max-w-[1260px] sm:mx-auto space-y-4"
          >
            <div
              key={activeChannel?.id || 'hero-empty'}
              className="fanta-channel-swap rounded-none sm:rounded-2xl shadow-[0_18px_48px_-20px_rgba(0,0,0,0.9)] sm:shadow-[0_28px_80px_-24px_rgba(249,115,22,0.18)]"
            >
              {activeChannel && playerMode === 'inline' ? (
                <FanTaPlayer
                  channel={activeChannel}
                  reachability={reachability[activeChannel.streamUrl]}
                  mode={playerMode}
                  onModeChange={onPlayerModeChange}
                  onPrevChannel={onPrevChannel}
                  onNextChannel={onNextChannel}
                  isFavorite={favorites.has(activeChannel.id)}
                  onToggleFavorite={onToggleFavorite}
                  defaultZoom={defaultZoom}
                  onStreamErrorReport={onStreamErrorReport}
                  onStreamLatencyReport={onStreamLatencyReport}
                  onAutoNextOffline={onAutoNextOffline}
                  isSuspended={isPlayerSuspended}
                />
              ) : (
                <div className="relative aspect-video w-full rounded-none sm:rounded-2xl overflow-hidden bg-[#11151B] border-y sm:border border-white/10">
                  <img
                    src={heroBroadcastImg}
                    alt="FanTa broadcast theater"
                    className="w-full h-full object-cover opacity-55"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#080A0F] via-[#080A0F]/45 to-transparent flex flex-col items-center justify-center text-center p-6 sm:p-10">
                    <h1 className="font-display text-2xl sm:text-4xl font-semibold text-white max-w-xl [text-wrap:balance]">
                      Every reachable channel, ready on any screen.
                    </h1>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                      <button
                        onClick={() => {
                          const target = activeChannel || channels[0];
                          if (target) {
                            onSelectChannel(target);
                            onPlayerModeChange('inline');
                          }
                        }}
                        className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-sm font-medium text-white transition-colors"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        Resume Playback
                      </button>
                      {features.showNetworkScanner && (
                        <button
                          onClick={onScanNow}
                          disabled={isScanning}
                          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-medium text-white transition-colors disabled:opacity-60"
                        >
                          <RefreshCw className={`w-4 h-4 ${isScanning ? 'animate-spin' : ''}`} />
                          {isScanning ? 'Scanning Network...' : 'Scan Working Channels'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        );

      case 'quickSwitch':
        if (!features.showQuickSwitchRail) return null;
        return (
          <section key={section.id} className="max-w-[1380px] mx-auto space-y-4 sm:space-y-6">
            {/* Easy-Access Category Tabs RIGHT BELOW THE PLAYER */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll pb-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[38px] ${
                    selectedCategory === cat
                      ? 'bg-[#F97316] text-white shadow-[0_8px_22px_-8px_rgba(249,115,22,0.7)]'
                      : 'bg-[#131822] text-slate-300 hover:text-white hover:bg-[#1C2332]'
                  }`}
                >
                  {cat === 'Working' ? 'Healthy' : cat}
                </button>
              ))}
            </div>

            {/* Smooth Wider Quick Switch Rail (STC-first, synced with selected category) */}
            <div className="space-y-2.5 sm:space-y-3">
              <div className="flex items-center justify-between gap-3 px-0.5">
                <p className="text-xs text-slate-400 tabular-nums">
                  {selectedCategory === 'All'
                    ? 'Quick Switch'
                    : selectedCategory === 'Working'
                      ? 'Healthy Channels'
                      : selectedCategory}{' '}
                  · {workingCount > 0 ? `${workingCount} online · ` : ''}
                  {uniqueActiveChannels.length} channels
                </p>
                {features.showNetworkScanner && (
                  <button
                    onClick={onScanNow}
                    disabled={isScanning}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#F97316] hover:text-[#FDBA74] disabled:opacity-60 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                    {isScanning ? 'Updating...' : 'Refresh Health'}
                  </button>
                )}
              </div>
              <div className="flex items-stretch gap-2 sm:gap-2.5 overflow-x-auto no-scrollbar touch-scroll pb-1.5 snap-x">
                {railChannels.map((ch) => {
                  const isSelected = activeChannel?.id === ch.id;
                  const reach = reachability[ch.streamUrl];
                  const st = statusCopy(reach);
                  const dotColor =
                    reach?.status === 'working'
                      ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.85)]'
                      : reach?.status === 'slow'
                        ? 'bg-amber-400'
                        : reach?.status === 'unreachable'
                          ? 'bg-rose-500'
                          : 'bg-slate-500';
                  return (
                    <button
                      key={ch.id}
                      onClick={() => onSelectChannel(ch)}
                      className={`snap-start fanta-card-lift shrink-0 w-[92px] sm:w-[106px] lg:w-[116px] rounded-2xl p-1.5 sm:p-2 border flex flex-col items-center gap-1.5 text-center transition-all ${
                        isSelected
                          ? 'bg-[#1A1F2B] border-[#F97316] shadow-[0_0_16px_-6px_rgba(249,115,22,0.55)]'
                          : 'bg-[#11151D] border-white/8 hover:border-white/24 hover:bg-[#161C27]'
                      }`}
                    >
                      <div className="relative w-full aspect-[16/11] rounded-xl overflow-hidden">
                        {renderThumbnail(ch, 'w-full h-full !rounded-xl', 'text-[11px]', true)}
                        <span
                          aria-hidden="true"
                          className={`absolute top-1 right-1 w-2 h-2 rounded-full ring-2 ring-[#0D1117] ${dotColor}`}
                        />
                      </div>
                      <div className="w-full min-w-0 space-y-0.5 px-0.5 pb-0.5">
                        <p
                          className={`text-[11px] font-semibold leading-tight truncate ${
                            isSelected ? 'text-[#FDBA74]' : 'text-white'
                          }`}
                        >
                          {ch.name}
                        </p>
                        <p className={`text-[9.5px] leading-tight truncate tabular-nums ${st.colorClass}`}>
                          {reach?.latencyMs ? `${reach.latencyMs} ms` : `CH ${String(ch.number).padStart(2, '0')}`}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Dynamic Server-Verified Featured Showcase (Mini-Square Smooth Box Tiles) */}
            {featuredGroups.hasAny &&
              (selectedCategory === 'All' || selectedCategory === 'Featured') && (
                <div className="space-y-4 pt-0.5">
                  {featuredGroups.sports.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between px-0.5">
                        <h3 className="font-display text-sm sm:text-base font-semibold text-white">
                          Featured Sports · Live Football & Cricket
                        </h3>
                        <button
                          onClick={() => setSelectedCategory('Sports')}
                          className="text-xs font-medium text-[#F97316] hover:text-[#FDBA74] whitespace-nowrap"
                        >
                          All Sports
                        </button>
                      </div>
                      <div className="flex items-stretch gap-2 sm:gap-2.5 overflow-x-auto no-scrollbar touch-scroll pb-1 snap-x">
                        {featuredGroups.sports.map((ch) => {
                          const reach = reachability[ch.streamUrl];
                          const st = statusCopy(reach);
                          const isSelected = activeChannel?.id === ch.id;
                          const dotColor =
                            reach?.status === 'working'
                              ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.85)]'
                              : reach?.status === 'slow'
                                ? 'bg-amber-400'
                                : reach?.status === 'unreachable'
                                  ? 'bg-rose-500'
                                  : 'bg-slate-500';
                          return (
                            <button
                              key={`feat-sp-${ch.id}`}
                              onClick={() => onSelectChannel(ch)}
                              className={`snap-start fanta-card-lift shrink-0 w-[92px] sm:w-[106px] lg:w-[116px] rounded-2xl p-1.5 sm:p-2 border flex flex-col items-center gap-1.5 text-center transition-all ${
                                isSelected
                                  ? 'bg-[#1A1F2B] border-[#F97316] shadow-[0_0_16px_-6px_rgba(249,115,22,0.55)]'
                                  : 'bg-[#11151D] border-white/8 hover:border-white/24 hover:bg-[#161C27]'
                              }`}
                            >
                              <div className="relative w-full aspect-[16/11] rounded-xl overflow-hidden">
                                {renderThumbnail(ch, 'w-full h-full !rounded-xl', 'text-[11px]', true)}
                                <span
                                  aria-hidden="true"
                                  className={`absolute top-1 right-1 w-2 h-2 rounded-full ring-2 ring-[#0D1117] ${dotColor}`}
                                />
                              </div>
                              <div className="w-full min-w-0 space-y-0.5 px-0.5 pb-0.5">
                                <p
                                  className={`text-[11px] font-semibold leading-tight truncate ${
                                    isSelected ? 'text-[#FDBA74]' : 'text-white'
                                  }`}
                                >
                                  {ch.name}
                                </p>
                                <p className={`text-[9.5px] leading-tight truncate tabular-nums ${st.colorClass}`}>
                                  {reach?.latencyMs ? `${reach.latencyMs} ms` : st.label}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
                    {[
                      { label: 'Top Indian', cat: 'Indian' as TvFilterTab, items: featuredGroups.indian },
                      { label: 'Top Kids', cat: 'Kids' as TvFilterTab, items: featuredGroups.kids },
                      {
                        label: 'Documentary',
                        cat: 'Documentary' as TvFilterTab,
                        items: featuredGroups.documentary,
                      },
                      { label: 'Islamic', cat: 'Islamic' as TvFilterTab, items: featuredGroups.islamic },
                    ]
                      .filter((grp) => grp.items.length > 0)
                      .map((grp) => (
                        <div
                          key={grp.label}
                          className="rounded-2xl bg-[#10141C] border border-white/8 p-2.5 sm:p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-1 px-0.5">
                            <h3 className="font-display text-[11px] sm:text-xs font-semibold uppercase tracking-wide text-slate-200 truncate">
                              {grp.label}
                            </h3>
                            <button
                              onClick={() => setSelectedCategory(grp.cat)}
                              className="text-[10.5px] font-medium text-[#F97316] hover:text-[#FDBA74] shrink-0"
                            >
                              View
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                            {grp.items.map((ch) => {
                              const reach = reachability[ch.streamUrl];
                              const st = statusCopy(reach);
                              const isSelected = activeChannel?.id === ch.id;
                              const dotColor =
                                reach?.status === 'working'
                                  ? 'bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.8)]'
                                  : reach?.status === 'slow'
                                    ? 'bg-amber-400'
                                    : reach?.status === 'unreachable'
                                      ? 'bg-rose-500'
                                      : 'bg-slate-500';
                              return (
                                <button
                                  key={`feat-${grp.label}-${ch.id}`}
                                  onClick={() => onSelectChannel(ch)}
                                  className={`fanta-card-lift w-full rounded-xl p-1.5 border flex flex-col items-center gap-1 text-center transition-all ${
                                    isSelected
                                      ? 'bg-[#1A1F2B] border-[#F97316]'
                                      : 'bg-[#151A24] border-white/6 hover:border-white/20 hover:bg-[#1B2230]'
                                  }`}
                                >
                                  <div className="relative w-full aspect-[16/11] rounded-lg overflow-hidden">
                                    {renderThumbnail(ch, 'w-full h-full !rounded-lg', 'text-[10px]', true)}
                                    <span
                                      aria-hidden="true"
                                      className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ring-1 ring-[#0D1117] ${dotColor}`}
                                    />
                                  </div>
                                  <div className="w-full min-w-0 px-0.5">
                                    <p
                                      className={`text-[10px] sm:text-[11px] font-semibold leading-tight truncate ${
                                        isSelected ? 'text-[#FDBA74]' : 'text-white'
                                      }`}
                                    >
                                      {ch.name}
                                    </p>
                                    <p className={`text-[9px] leading-tight truncate tabular-nums ${st.colorClass}`}>
                                      {reach?.latencyMs ? `${reach.latencyMs} ms` : st.label}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
          </section>
        );

      case 'serverShowcase': {
        if (!features.showServerShowcase) return null;
        const activeMediaSites = sites.filter(
          (s) => s.isActive && s.category !== 'IPTV Playlist'
        );
        const liveMediaCount = activeMediaSites.filter((s) => {
          const st = reachability[s.url]?.status;
          return st === 'working' || st === 'slow';
        }).length;
        const visibleStripSites = (
          liveMediaCount > 0
            ? activeMediaSites.filter(
                (s) =>
                  s.isPrimary ||
                  reachability[s.url]?.status === 'working' ||
                  reachability[s.url]?.status === 'slow'
              )
            : activeMediaSites
        ).slice(0, 14);
        return (
          <section key={section.id} className="space-y-4 sm:space-y-5 pt-2 border-t border-white/8">
            {/* Compact FTP Media Portals Strip (right below the TV section on the main front page) */}
            {visibleStripSites.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <div className="min-w-0 flex items-center gap-2">
                    <h2 className="font-display text-base sm:text-xl font-semibold text-white truncate">
                      FTP Media & Movies
                    </h2>
                    {liveMediaCount > 0 && (
                      <span className="text-[11px] font-medium text-emerald-400 tabular-nums shrink-0">
                        · {liveMediaCount} live
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {onOpenFtpTab && features.showFtpTab && (
                      <button
                        type="button"
                        onClick={onOpenFtpTab}
                        className="text-xs font-medium text-[#F97316] hover:text-[#FDBA74] whitespace-nowrap"
                      >
                        All FTP
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-stretch gap-2 sm:gap-2.5 overflow-x-auto no-scrollbar touch-scroll pb-1 snap-x">
                  {visibleStripSites.map((site) => {
                    const reach = reachability[site.url];
                    const slug = site.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
                    const hasIcon = siteIconIds.has(slug);
                    const iconSrc = hasIcon
                      ? `/api/site/icon/${encodeURIComponent(site.id)}`
                      : site.logoUrl && /^https?:\/\//i.test(site.logoUrl)
                        ? site.logoUrl
                        : '';
                    const initials =
                      site.name
                        .replace(/[^a-zA-Z0-9\s]/g, '')
                        .split(/\s+/)
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((w) => w[0])
                        .join('')
                        .toUpperCase() || 'FT';
                    const dotColor =
                      reach?.status === 'working'
                        ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.85)]'
                        : reach?.status === 'slow'
                          ? 'bg-amber-400'
                          : reach?.status === 'unreachable'
                            ? 'bg-rose-500'
                            : 'bg-slate-500';
                    return (
                      <button
                        key={`home-site-${site.id}`}
                        type="button"
                        onClick={() => onOpenPortalModal(site, site.url)}
                        className="snap-start fanta-card-lift shrink-0 w-[92px] sm:w-[106px] lg:w-[116px] rounded-2xl p-1.5 sm:p-2 border border-white/8 hover:border-[#F97316]/55 bg-[#11151D] hover:bg-[#161C27] flex flex-col items-center gap-1.5 text-center transition-all"
                      >
                        <div className="relative w-full aspect-[16/11] rounded-xl bg-[#0B0F17] border border-white/8 overflow-hidden flex items-center justify-center">
                          {iconSrc ? (
                            <img
                              src={iconSrc}
                              alt={site.name}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                              className="w-full h-full object-contain p-1.5"
                            />
                          ) : (
                            <span className="font-display text-xs font-bold text-[#FDBA74]">
                              {initials}
                            </span>
                          )}
                          <span
                            aria-hidden="true"
                            className={`absolute top-1 right-1 w-2 h-2 rounded-full ring-2 ring-[#0D1117] ${dotColor}`}
                          />
                        </div>
                        <div className="w-full min-w-0 space-y-0.5 px-0.5 pb-0.5">
                          <p className="text-[11px] font-semibold leading-tight text-white truncate">
                            {site.name}
                          </p>
                          <p
                            className={`text-[9.5px] leading-tight truncate tabular-nums ${
                              reach?.status === 'working'
                                ? 'text-emerald-400'
                                : reach?.status === 'slow'
                                  ? 'text-amber-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {reach?.latencyMs
                              ? `${reach.latencyMs} ms`
                              : site.isPrimary
                                ? 'Primary'
                                : site.category.split(' ')[0]}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Live Movies & Series Poster Showcase */}
            <ServerContentShowcase
              sites={sites}
              reachability={reachability}
              onOpenPortalModal={onOpenPortalModal}
              onPlayDirect={onPlayDirect}
            />
          </section>
        );
      }

      case 'channelGrid':
        return (
          <section key={section.id} ref={channelGridRef} className="space-y-4 sm:space-y-6 scroll-mt-20">
            <div className="flex flex-col items-center gap-4">
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <h2 className="font-display text-xl sm:text-2xl font-semibold text-white text-center">
                  {selectedCategory === 'All'
                    ? section.title || 'All Channels'
                    : selectedCategory === 'Working'
                      ? 'Healthy Channels'
                      : `${selectedCategory} Channels`}
                </h2>
                <span className="text-xs text-slate-400 tabular-nums">
                  ({filteredChannels.length})
                </span>
                {(selectedCategory !== 'All' || searchQuery.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategory('All');
                      setSearchQuery('');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/8 hover:bg-white/14 text-[11px] font-medium text-[#FDBA74] transition-colors"
                  >
                    Show All
                  </button>
                )}
              </div>

              {features.showSearchBar && (
                <div className="w-full max-w-xl flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search channel, category, or number..."
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#131822] border border-white/10 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:border-[#F97316] focus:outline-none"
                    />
                  </div>
                  <button
                    onClick={onToggleAutoSort}
                    className={`px-4 py-2.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap shrink-0 min-h-[40px] ${
                      autoSortReachable
                        ? 'border-[#F97316]/50 bg-[#F97316]/12 text-[#FDBA74]'
                        : 'border-white/10 bg-[#131822] text-slate-300 hover:text-white'
                    }`}
                  >
                    Working First: {autoSortReachable ? 'On' : 'Off'}
                  </button>
                  {offlineCount > 0 && workingCount > 0 && (
                    <button
                      onClick={() => setShowOffline((v) => !v)}
                      className={`px-3.5 py-2.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap shrink-0 min-h-[40px] tabular-nums ${
                        showOffline
                          ? 'border-rose-500/45 bg-rose-500/12 text-rose-300'
                          : 'border-white/10 bg-[#131822] text-slate-400 hover:text-white'
                      }`}
                    >
                      {showOffline ? 'Hide' : 'Show'} Offline ({offlineCount})
                    </button>
                  )}
                </div>
              )}
            </div>

            {filteredChannels.length === 0 ? (
              <div className="max-w-lg mx-auto rounded-2xl bg-[#11151D] border border-white/8 p-10 text-center space-y-3">
                <p className="font-display text-lg font-medium text-white">
                  No channels match your filter
                </p>
                <p className="text-sm text-slate-400">
                  Try clearing your search or switch to All channels.
                </p>
                <button
                  onClick={() => {
                    setSelectedCategory('All');
                    setSearchQuery('');
                  }}
                  className="px-4 py-2 rounded-lg bg-[#F97316] text-xs font-medium text-white hover:bg-[#EA580C] transition-colors"
                >
                  Show All Channels
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4">
                {filteredChannels.map((ch) => {
                  const isSelected = activeChannel?.id === ch.id;
                  const st = statusCopy(reachability[ch.streamUrl]);
                  const fav = favorites.has(ch.id);

                  return (
                    <div
                      key={ch.id}
                      className={`fanta-card-lift rounded-xl sm:rounded-2xl border flex flex-col justify-between p-2.5 sm:p-4 ${
                        isSelected
                          ? 'bg-[#181D28] border-[#F97316]/65'
                          : 'bg-[#11151D] border-white/8 hover:border-white/22 hover:bg-[#151B25]'
                      }`}
                    >
                      <button
                        onClick={() => onSelectChannel(ch)}
                        className="w-full text-left flex flex-col sm:flex-row items-stretch sm:items-start gap-2 sm:gap-3.5"
                      >
                        {renderThumbnail(
                          ch,
                          'w-full aspect-video sm:aspect-auto sm:w-14 sm:h-12',
                          'text-sm'
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5 sm:space-y-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-mono text-[10px] sm:text-[11px] text-slate-400 tabular-nums shrink-0">
                              CH {String(ch.number).padStart(2, '0')}
                            </span>
                            <span
                              className={`text-[10px] sm:text-[11px] font-medium tabular-nums truncate ${st.colorClass}`}
                            >
                              {st.label}
                            </span>
                          </div>
                          <h3 className="font-display text-[13px] sm:text-base font-semibold text-white truncate">
                            {ch.name}
                          </h3>
                          <p className="text-[11px] sm:text-xs text-slate-400 truncate">
                            {ch.category} · {ch.quality}
                            <span className="hidden sm:inline"> · {ch.sourceName}</span>
                          </p>
                        </div>
                      </button>

                      <div className="mt-2 sm:mt-4 pt-2 sm:pt-3 border-t border-white/6 flex items-center justify-between">
                        <button
                          onClick={() => onSelectChannel(ch)}
                          className="inline-flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-medium text-[#F97316] hover:text-[#FDBA74] transition-colors"
                        >
                          <Play className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current" />
                          {ch.kind === 'embed' ? 'Open' : 'Watch'}
                        </button>
                        <button
                          onClick={() => onToggleFavorite(ch.id)}
                          aria-label={fav ? 'Remove favorite' : 'Save favorite'}
                          className={`p-1 sm:p-1.5 rounded-lg transition-colors ${
                            fav ? 'text-[#F97316]' : 'text-slate-500 hover:text-slate-200'
                          }`}
                        >
                          <Heart className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${fav ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );

      case 'spotlights':
        if (!features.showSpotlights) return null;
        return (
          <section key={section.id} className="space-y-5 pt-2">
            <h2 className="font-display text-2xl font-semibold text-white text-center">
              {section.title || 'Explore Entertainment'}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {SPOTLIGHT_CARDS.map((card) => (
                <button
                  key={card.category}
                  onClick={() => {
                    setSelectedCategory(card.category);
                    channelGridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="group fanta-card-lift relative aspect-[16/9] rounded-2xl overflow-hidden text-left border border-white/10"
                >
                  <img
                    src={card.image}
                    alt={card.title}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/88 via-black/42 to-transparent flex flex-col justify-end p-5">
                    <h3 className="font-display text-lg font-semibold text-white">{card.title}</h3>
                    <p className="mt-0.5 text-xs text-slate-300">{card.subtitle}</p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        );

      case 'custom':
        return (
          <section
            key={section.id}
            className="max-w-5xl mx-auto rounded-2xl border border-white/10 bg-[#11151D] p-6 sm:p-8 flex flex-wrap items-center justify-between gap-5"
            style={{
              borderLeftWidth: '4px',
              borderLeftColor: section.customAccentHex || '#F97316',
            }}
          >
            <div className="space-y-1.5 max-w-2xl">
              <h2 className="font-display text-xl sm:text-2xl font-semibold text-white">
                {section.title}
              </h2>
              {section.subtitle && (
                <p className="text-xs font-medium text-slate-300">{section.subtitle}</p>
              )}
              {section.customBody && (
                <p className="text-sm text-slate-400 leading-relaxed">{section.customBody}</p>
              )}
            </div>
            {section.customActionLabel && isSafeExternalUrl(section.customActionUrl) && (
              <a
                href={section.customActionUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-medium text-white transition-opacity hover:opacity-90 shrink-0"
                style={{ backgroundColor: section.customAccentHex || '#F97316' }}
              >
                {section.customActionLabel}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </section>
        );

      default:
        return null;
    }
  };

  return <div className="space-y-4 sm:space-y-6 lg:space-y-8">{orderedSections.map(renderSection)}</div>;
};

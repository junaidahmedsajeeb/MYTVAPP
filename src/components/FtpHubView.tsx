import { ChevronLeft, ChevronRight, ExternalLink, Film, Globe, Play, RefreshCw, Search, Server } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BdixSite, MediaCatalogItem, ReachabilityResult, SiteCategory } from '../types.ts';
import { getHostnameLabel, isSafeHttpUrl } from '../utils/networkProbe.ts';
import { ServerContentShowcase } from './ServerContentShowcase.tsx';

interface FtpHubViewProps {
  sites: BdixSite[];
  reachability: Record<string, ReachabilityResult>;
  isScanning: boolean;
  onScanNow: () => void;
  onOpenInside: (site: BdixSite, initialUrl?: string) => void;
  onPlayDirect: (item: MediaCatalogItem) => void;
  autoSortReachable: boolean;
  onToggleAutoSort: () => void;
}

const SITE_CATEGORIES: ('All' | 'Reachable' | SiteCategory)[] = [
  'All',
  'Reachable',
  'Primary Portal',
  'Movies & Series',
  'Live TV',
  'FTP Storage',
  'Emby / Jellyfin',
  'IPTV Playlist',
  'Directory',
];

function siteStatusMeta(r?: ReachabilityResult): { text: string; className: string; dotClass: string } {
  if (!r || r.status === 'unknown') {
    return { text: 'Not checked', className: 'text-slate-400', dotClass: 'bg-slate-600' };
  }
  if (r.status === 'checking') {
    return { text: 'Checking...', className: 'text-slate-400', dotClass: 'bg-slate-400 animate-pulse' };
  }
  if (r.status === 'working') {
    return {
      text: r.latencyMs ? `${r.latencyMs} ms` : 'Online',
      className: 'text-emerald-400',
      dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]',
    };
  }
  if (r.status === 'slow') {
    return {
      text: r.latencyMs ? `Slow · ${r.latencyMs} ms` : 'Slow',
      className: 'text-amber-400',
      dotClass: 'bg-amber-400',
    };
  }
  return { text: 'Offline', className: 'text-rose-400', dotClass: 'bg-rose-500/80' };
}

const SiteLogoTile: React.FC<{
  site: BdixSite;
  hasCachedIcon: boolean;
  sizeClass?: string;
}> = ({ site, hasCachedIcon, sizeClass = 'w-9 h-9' }) => {
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  const cachedSrc = hasCachedIcon ? `/api/site/icon/${encodeURIComponent(site.id)}` : '';
  const remoteSrc = site.logoUrl && /^https?:\/\//i.test(site.logoUrl) ? site.logoUrl : '';
  const src = stage === 0 ? cachedSrc || remoteSrc : stage === 1 ? remoteSrc : '';

  useEffect(() => {
    setStage(0);
  }, [site.id, hasCachedIcon, site.logoUrl]);

  const initials =
    site.name
      .replace(/[^a-zA-Z0-9\s]/g, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join('')
      .toUpperCase() || 'FT';

  return (
    <div
      className={`${sizeClass} rounded-xl bg-[#0B0F17] border border-white/10 overflow-hidden flex items-center justify-center shrink-0`}
    >
      {src && stage < 2 ? (
        <img
          src={src}
          alt={site.name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => {
            if (stage === 0 && cachedSrc && remoteSrc && cachedSrc !== remoteSrc) {
              setStage(1);
            } else {
              setStage(2);
            }
          }}
          className="w-full h-full object-contain p-1"
        />
      ) : (
        <span className="font-display text-[11px] font-bold text-[#FDBA74]">{initials}</span>
      )}
    </div>
  );
};

function getFeaturedPortalRank(site: BdixSite): number {
  const name = site.name.toLowerCase();
  const url = site.url.toLowerCase();
  if (site.id === 'site-discovery' || url.includes('discoveryftp.net') || name.includes('discovery')) return 0;
  if (site.id === 'site-circleftp' || url.includes('circleftp.net') || name.includes('circle')) return 1;
  if (site.id === 'site-showtime' || url.includes('showtimebd.com') || name.includes('showtime')) return 2;
  if (site.id === 'site-dhakaflix-1' || url.includes('172.16.50.') || name.includes('dhakaflix')) return 3;
  if (site.id === 'site-moviehaat' || name.includes('moviehaat')) return 4;
  if (url.includes('ftpbd.net') || name.includes('ftpbd')) return 5;
  if (site.id === 'site-khulnaflix' || name.includes('khulnaflix')) return 6;
  if (site.id === 'site-stctvbd' || name.includes('stc tv')) return 7;
  if (site.id === 'site-stcfunbd' || name.includes('stc fun')) return 8;
  return site.isPrimary ? 9 : 20;
}

function getFeaturedCardTheme(site: BdixSite): {
  surface: string;
  accentText: string;
  tag: string;
} {
  const id = site.id;
  const name = site.name.toLowerCase();
  if (id === 'site-discovery' || name.includes('discovery')) {
    return {
      surface: 'from-violet-600/28 via-[#18162C]/95 to-[#121420] border-violet-400/35 hover:border-violet-300/65',
      accentText: 'text-violet-300',
      tag: 'Discovery FTP · DFlix',
    };
  }
  if (id === 'site-circleftp' || name.includes('circle')) {
    return {
      surface: 'from-orange-500/26 via-[#231919]/95 to-[#121420] border-orange-400/35 hover:border-orange-300/65',
      accentText: 'text-orange-300',
      tag: 'Circle FTP Hub',
    };
  }
  if (id === 'site-showtime' || name.includes('showtime')) {
    return {
      surface: 'from-rose-600/26 via-[#24161F]/95 to-[#121420] border-rose-400/35 hover:border-rose-300/65',
      accentText: 'text-rose-300',
      tag: 'New Releases · HD',
    };
  }
  if (id === 'site-dhakaflix-1' || name.includes('dhakaflix')) {
    return {
      surface: 'from-sky-500/25 via-[#131E2B]/95 to-[#121420] border-sky-400/35 hover:border-sky-300/65',
      accentText: 'text-sky-300',
      tag: 'DhakaFlix Archive',
    };
  }
  return {
    surface: 'from-white/[0.11] via-[#171A26]/95 to-[#11151E] border-white/15 hover:border-[#F97316]/50',
    accentText: 'text-[#FDBA74]',
    tag: site.category,
  };
}

function getCatalogFilterKeyForSite(site: BdixSite, counts: Record<string, number>): string | null {
  const candidates = [site.name];
  if (site.id === 'site-showtime' || /showtimebd/i.test(site.url)) candidates.unshift('Showtime BD');
  if (site.id === 'site-discovery' || /discoveryftp/i.test(site.url)) candidates.unshift('Discovery FTP');
  if (site.id === 'site-circleftp' || /circleftp/i.test(site.url)) candidates.unshift('Circle FTP');
  if (site.id === 'site-dhakaflix-1' || /172\.16\.50\./.test(site.url)) candidates.unshift('DhakaFlix');
  if (/ftpbd\.net/i.test(site.url) || /ftpbd/i.test(site.name)) candidates.unshift('FTPBD');
  for (const key of candidates) {
    if (counts[key] && counts[key] > 0) return key;
  }
  return null;
}

export const FtpHubView: React.FC<FtpHubViewProps> = ({
  sites,
  reachability,
  isScanning,
  onScanNow,
  onOpenInside,
  onPlayDirect,
  autoSortReachable,
  onToggleAutoSort,
}) => {
  const [category, setCategory] = useState<'All' | 'Reachable' | SiteCategory>('All');
  const [query, setQuery] = useState('');
  const [showOffline, setShowOffline] = useState(false);
  const [iconIds, setIconIds] = useState<Set<string>>(new Set());
  const [serverFilter, setServerFilter] = useState<string>('All');
  const [catalogCounts, setCatalogCounts] = useState<Record<string, number>>({});
  const [showAllServers, setShowAllServers] = useState(false);
  const featuredTrackRef = useRef<HTMLDivElement>(null);
  const showcaseRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/site/icons', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ids?: string[] } | null) => {
        if (active && data && Array.isArray(data.ids)) {
          setIconIds(new Set(data.ids));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const reachableCount = useMemo(
    () =>
      sites.filter((s) => {
        const st = reachability[s.url]?.status;
        return s.isActive && (st === 'working' || st === 'slow');
      }).length,
    [sites, reachability]
  );

  const offlineThirdPartyCount = useMemo(
    () =>
      sites.filter((s) => {
        if (!s.isActive || s.isPrimary) return false;
        return reachability[s.url]?.status === 'unreachable';
      }).length,
    [sites, reachability]
  );

  const shouldHideOfflineSites = !showOffline && reachableCount > 0;

  const featuredPortals = useMemo(() => {
    return sites
      .filter((s) => s.isActive && s.category !== 'IPTV Playlist')
      .sort((a, b) => {
        const rankDiff = getFeaturedPortalRank(a) - getFeaturedPortalRank(b);
        if (rankDiff !== 0) return rankDiff;
        const aOnline = reachability[a.url]?.status === 'working' ? 1 : 0;
        const bOnline = reachability[b.url]?.status === 'working' ? 1 : 0;
        return bOnline - aOnline;
      })
      .slice(0, 18);
  }, [sites, reachability]);

  const scrollFeatured = (dir: -1 | 1) => {
    const el = featuredTrackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(el.clientWidth * 0.78, 280), behavior: 'smooth' });
  };

  const handleFilterToServer = (serverKey: string) => {
    setServerFilter((prev) => (prev === serverKey ? 'All' : serverKey));
    window.setTimeout(() => {
      showcaseRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const filteredSites = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sites.filter((s) => {
      if (!s.isActive) return false;
      // Keep IPTV .m3u playlist feeds hidden from the default All FTP view unless explicitly filtered or searched
      if (category === 'All' && s.category === 'IPTV Playlist' && !q) return false;
      const st = reachability[s.url]?.status;
      if (category === 'Reachable') {
        if (st !== 'working' && st !== 'slow') return false;
      } else {
        if (shouldHideOfflineSites && !s.isPrimary && st === 'unreachable' && !q) return false;
        if (category !== 'All' && s.category !== category) return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.isp.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.url.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [sites, category, query, reachability, shouldHideOfflineSites]);

  return (
    <div className="space-y-6">
      {/* Compact Showcase Header */}
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="space-y-0.5 min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white truncate">
            Movies & Series
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 truncate">
            Today&apos;s uploads, trending & latest releases — play or download directly.
          </p>
        </div>
        <button
          type="button"
          onClick={onScanNow}
          disabled={isScanning}
          title="Refresh servers in background"
          aria-label="Refresh servers in background"
          className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-slate-200 transition-colors disabled:opacity-60 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${isScanning ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Featured FTP Portals Slide Box Strip (Discovery, Circle, Showtime BD, DhakaFlix FIRST) */}
      {featuredPortals.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-sm sm:text-base font-semibold text-white">
              Featured FTP Portals
            </h2>
            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollFeatured(-1)}
                aria-label="Scroll featured portals left"
                className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/10 text-white flex items-center justify-center transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollFeatured(1)}
                aria-label="Scroll featured portals right"
                className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/10 text-white flex items-center justify-center transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            ref={featuredTrackRef}
            className="flex items-stretch gap-3 overflow-x-auto no-scrollbar touch-scroll snap-x snap-mandatory pb-1"
          >
            {featuredPortals.map((site) => {
              const st = siteStatusMeta(reachability[site.url]);
              const theme = getFeaturedCardTheme(site);
              const safeUrl = isSafeHttpUrl(site.url) ? site.url : '';
              const mirrorCount = site.backupUrls?.length || 0;
              const catalogKey = getCatalogFilterKeyForSite(site, catalogCounts);
              const movieCount = catalogKey ? catalogCounts[catalogKey] : 0;
              const isSelected = catalogKey !== null && serverFilter === catalogKey;

              return (
                <div
                  key={site.id}
                  className={`snap-start shrink-0 w-[76vw] sm:w-[270px] lg:w-[260px] rounded-2xl bg-gradient-to-br border p-4 flex flex-col justify-between gap-3 transition-all shadow-[0_14px_34px_-18px_rgba(0,0,0,0.85)] ${theme.surface} ${
                    isSelected ? 'ring-2 ring-[#F97316]/70' : ''
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <SiteLogoTile
                        site={site}
                        hasCachedIcon={iconIds.has(site.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80))}
                        sizeClass="w-11 h-11"
                      />
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium shrink-0 tabular-nums px-2 py-0.5 rounded-full bg-black/35 border border-white/10 ${st.className}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                        {st.text}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <h3 className="font-display text-sm sm:text-[15px] font-semibold text-white truncate">
                        {site.name}
                      </h3>
                      <p className={`text-[11px] font-medium truncate ${theme.accentText}`}>
                        {theme.tag}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-slate-300/85 tabular-nums">
                      <span className="truncate font-mono">{getHostnameLabel(site.url)}</span>
                      {mirrorCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">+{mirrorCount}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-white/10 flex items-center justify-between gap-2">
                    {!site.supportsEmbed && safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-white hover:text-[#FDBA74] transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-[#F97316]" />
                        Open Direct
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenInside(site)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-white hover:text-[#FDBA74] transition-colors"
                      >
                        <Play className="w-3.5 h-3.5 text-[#F97316] fill-current" />
                        Browse
                      </button>
                    )}

                    {catalogKey && movieCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => handleFilterToServer(catalogKey)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors tabular-nums ${
                          isSelected
                            ? 'bg-[#F97316] text-white'
                            : 'bg-white/10 hover:bg-white/20 text-slate-100'
                        }`}
                      >
                        <Film className="w-3 h-3" />
                        {movieCount}
                      </button>
                    ) : safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-medium text-slate-300 hover:text-white transition-colors"
                      >
                        Browser
                      </a>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Primary Animated Direct FTP Content Dashboard (Hero + Showtime New Releases + Category Slide Boxes) */}
      <div ref={showcaseRef} className="scroll-mt-20">
        <ServerContentShowcase
          sites={sites}
          reachability={reachability}
          onOpenPortalModal={onOpenInside}
          onPlayDirect={onPlayDirect}
          dashboardMode
          externalServerFilter={serverFilter}
          onExternalServerFilterChange={setServerFilter}
          onCatalogCountsChange={setCatalogCounts}
        />
      </div>

      {/* Collapsible Full Server Directory — keeps the main view focused strictly on the movie showcase */}
      <section className="space-y-4 pt-2 border-t border-white/8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowAllServers((v) => !v)}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs sm:text-sm font-semibold text-white transition-colors"
          >
            <Server className="w-4 h-4 text-[#F97316]" />
            {showAllServers ? 'Hide FTP Server List' : 'Browse All FTP Servers'}
          </button>

          {showAllServers && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleAutoSort}
                className={`h-9 px-3 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap ${
                  autoSortReachable
                    ? 'border-[#F97316]/45 bg-[#F97316]/12 text-[#FDBA74]'
                    : 'border-white/10 bg-[#131822] text-slate-300'
                }`}
              >
                Auto-Sort: {autoSortReachable ? 'On' : 'Off'}
              </button>
              {offlineThirdPartyCount > 0 && reachableCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowOffline((v) => !v)}
                  className={`h-9 px-3.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap tabular-nums ${
                    showOffline
                      ? 'border-rose-500/45 bg-rose-500/12 text-rose-300'
                      : 'border-white/10 bg-[#131822] text-slate-400 hover:text-white'
                  }`}
                >
                  {showOffline ? 'Hide' : 'Show'} Offline ({offlineThirdPartyCount})
                </button>
              )}
            </div>
          )}
        </div>

        {showAllServers && (
          <div className="space-y-4">

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll max-w-full pb-0.5">
            {SITE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                  category === cat
                    ? 'bg-[#F97316] text-white'
                    : 'bg-[#131822] text-slate-300 hover:text-white hover:bg-[#1C2332]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64 shrink-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter servers..."
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#131822] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:border-[#F97316] focus:outline-none"
            />
          </div>
        </div>

        {filteredSites.length === 0 ? (
          <div className="max-w-lg mx-auto rounded-2xl bg-[#11151D] border border-white/8 p-8 text-center space-y-2">
            <p className="font-display text-base font-medium text-white">No servers found</p>
            <p className="text-xs text-slate-400">
              Try a different category or tap the Live button to refresh reachability.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            {filteredSites.map((site) => {
              const st = siteStatusMeta(reachability[site.url]);
              const safeUrl = isSafeHttpUrl(site.url) ? site.url : '';
              return (
                <div
                  key={site.id}
                  className="fanta-card-lift rounded-2xl bg-[#11151D] border border-white/8 hover:border-[#F97316]/45 transition-all p-4 flex flex-col justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onOpenInside(site)}
                    className="space-y-2 text-left w-full"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <SiteLogoTile
                          site={site}
                          hasCachedIcon={iconIds.has(site.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80))}
                          sizeClass="w-10 h-10"
                        />
                        <div className="min-w-0">
                          <h3 className="font-display text-sm font-semibold text-white truncate">
                            {site.name}
                          </h3>
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 min-w-0">
                            {site.isBdixOnly ? (
                              <Server className="w-3 h-3 text-slate-500 shrink-0" />
                            ) : (
                              <Globe className="w-3 h-3 text-slate-500 shrink-0" />
                            )}
                            <span className="truncate">{site.isp}</span>
                          </div>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium shrink-0 tabular-nums pt-0.5 ${st.className}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                        {st.text}
                      </span>
                    </div>

                    <p className="text-xs text-slate-400 leading-relaxed line-clamp-2">
                      {site.description}
                    </p>

                    <div className="pt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                      <span>{site.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono truncate max-w-[170px]">
                        {getHostnameLabel(site.url)}
                      </span>
                      {site.backupUrls && site.backupUrls.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">+{site.backupUrls.length} mirrors</span>
                        </>
                      )}
                    </div>
                  </button>

                  <div className="pt-2.5 border-t border-white/6 flex items-center justify-between gap-2">
                    {!site.supportsEmbed && safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F97316] hover:text-[#FDBA74] transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open Direct
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenInside(site)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F97316] hover:text-[#FDBA74] transition-colors"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Browse Portal
                      </button>
                    )}
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open in external browser"
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-white transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Browser</span>
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
          </div>
        )}
      </section>
    </div>
  );
};

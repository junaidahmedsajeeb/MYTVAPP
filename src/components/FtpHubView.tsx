import { ExternalLink, Globe, Play, RefreshCw, Search, Server } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import type { BdixSite, ReachabilityResult, SiteCategory } from '../types.ts';
import { getHostnameLabel, isSafeHttpUrl } from '../utils/networkProbe.ts';

interface FtpHubViewProps {
  sites: BdixSite[];
  reachability: Record<string, ReachabilityResult>;
  isScanning: boolean;
  onScanNow: () => void;
  onOpenInside: (site: BdixSite) => void;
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

  const initials = site.name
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

export const FtpHubView: React.FC<FtpHubViewProps> = ({
  sites,
  reachability,
  isScanning,
  onScanNow,
  onOpenInside,
  autoSortReachable,
  onToggleAutoSort,
}) => {
  const [category, setCategory] = useState<'All' | 'Reachable' | SiteCategory>('All');
  const [query, setQuery] = useState('');
  const [showOffline, setShowOffline] = useState(false);
  const [iconIds, setIconIds] = useState<Set<string>>(new Set());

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

  const primarySites = useMemo(
    () => sites.filter((s) => s.isActive && s.isPrimary),
    [sites]
  );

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

  const isPrivateHttpHost =
    typeof window !== 'undefined' && window.location.protocol === 'http:';

  const filteredSites = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sites.filter((s) => {
      if (!s.isActive) return false;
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
    <div className="space-y-10">
      {/* Minimal Header & Network Scan Actions */}
      <section className="text-center max-w-2xl mx-auto space-y-3 pt-1">
        <h1 className="font-display text-2xl sm:text-4xl font-semibold text-white [text-wrap:balance]">
          BDIX FTP & Movie Portals
        </h1>
        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
          Tap any server to browse inside FanTa first — reachable servers always appear on top.
          {isPrivateHttpHost && ' Direct HTTP playback active.'}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            onClick={onToggleAutoSort}
            className={`px-4 py-2.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap ${
              autoSortReachable
                ? 'border-[#F97316]/50 bg-[#F97316]/12 text-[#FDBA74]'
                : 'border-white/10 bg-[#131822] text-slate-300'
            }`}
          >
            Auto-Sort Reachable: {autoSortReachable ? 'On' : 'Off'}
          </button>
          <button
            onClick={onScanNow}
            disabled={isScanning}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            {isScanning ? 'Checking Servers...' : `Check Network (${reachableCount} Live)`}
          </button>
          {offlineThirdPartyCount > 0 && reachableCount > 0 && (
            <button
              onClick={() => setShowOffline((v) => !v)}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap tabular-nums ${
                showOffline
                  ? 'border-rose-500/45 bg-rose-500/12 text-rose-300'
                  : 'border-white/10 bg-[#131822] text-slate-400 hover:text-white'
              }`}
            >
              {showOffline ? 'Hide' : 'Show'} Offline ({offlineThirdPartyCount})
            </button>
          )}
        </div>
      </section>

      {/* Primary Admin-Pinned Portals */}
      {primarySites.length > 0 && (
        <section className="max-w-5xl mx-auto space-y-4">
          <h2 className="font-display text-xl font-semibold text-white text-center">
            Primary Portals
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {primarySites.map((site) => {
              const st = siteStatusMeta(reachability[site.url]);
              const safeUrl = isSafeHttpUrl(site.url) ? site.url : '';
              return (
                <div
                  key={site.id}
                  className="fanta-card-lift rounded-2xl bg-gradient-to-br from-[#161B26] to-[#11151D] border border-[#F97316]/40 p-5 sm:p-6 flex flex-col justify-between gap-4"
                >
                  <button
                    type="button"
                    onClick={() => onOpenInside(site)}
                    className="space-y-2 text-left w-full"
                  >
                    <div className="flex items-start gap-3">
                      <SiteLogoTile
                        site={site}
                        hasCachedIcon={iconIds.has(site.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80))}
                        sizeClass="w-11 h-11"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#F97316]">
                            Primary · {getHostnameLabel(site.url)}
                          </span>
                          <span className={`inline-flex items-center gap-1.5 text-xs font-medium tabular-nums ${st.className}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                            {st.text}
                          </span>
                        </div>
                        <h3 className="font-display text-xl font-semibold text-white truncate">{site.name}</h3>
                      </div>
                    </div>
                    <p className="text-sm text-slate-300 leading-relaxed">{site.description}</p>
                  </button>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      onClick={() => onOpenInside(site)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Open Inside
                    </button>
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/6 hover:bg-white/12 text-xs font-medium text-slate-300 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Browser
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Centered Filter & Search */}
      <section className="space-y-5">
        <div className="flex flex-col items-center gap-4">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll max-w-full w-full sm:w-auto sm:flex-wrap sm:justify-center pb-1">
            {SITE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                onClick={() => setCategory(cat)}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[38px] ${
                  category === cat
                    ? 'bg-[#F97316] text-white shadow-[0_8px_22px_-8px_rgba(249,115,22,0.65)]'
                    : 'bg-[#131822] text-slate-300 hover:text-white hover:bg-[#1C2332]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
          <div className="relative w-full max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ISP, server, movie portal..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#131822] border border-white/10 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:border-[#F97316] focus:outline-none"
            />
          </div>
        </div>

        {/* Sites Grid */}
        {filteredSites.length === 0 ? (
          <div className="max-w-lg mx-auto rounded-2xl bg-[#11151D] border border-white/8 p-10 text-center space-y-2">
            <p className="font-display text-lg font-medium text-white">No servers found</p>
            <p className="text-sm text-slate-400">
              Try a different category or tap Check Network to refresh reachability.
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
                  className="fanta-card-lift rounded-2xl bg-[#11151D] border border-white/8 hover:border-[#F97316]/45 transition-all p-4 sm:p-5 flex flex-col justify-between gap-3.5"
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
                          sizeClass="w-9 h-9"
                        />
                        <div className="min-w-0">
                          <h3 className="font-display text-sm sm:text-base font-semibold text-white truncate">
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
                      <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium shrink-0 tabular-nums pt-0.5 ${st.className}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                        {st.text}
                      </span>
                    </div>

                    <p className="text-xs text-slate-400 leading-relaxed line-clamp-2">
                      {site.description}
                    </p>

                    <div className="pt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                      <span>{site.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono truncate max-w-[180px]">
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

                  <div className="pt-3 border-t border-white/6 flex items-center justify-between gap-2">
                    <button
                      onClick={() => onOpenInside(site)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F97316] hover:text-[#FDBA74] transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Open Inside
                    </button>
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open in browser"
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-200 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

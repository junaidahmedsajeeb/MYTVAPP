import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Flame,
  Heart,
  Home,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BdixSite,
  MediaCatalogCategory,
  MediaCatalogItem,
  ReachabilityResult,
} from '../types.ts';
import { getHostnameLabel, isSafeHttpUrl } from '../utils/networkProbe.ts';

interface ServerContentShowcaseProps {
  sites: BdixSite[];
  reachability: Record<string, ReachabilityResult>;
  onOpenPortalModal: (site: BdixSite, initialUrl?: string) => void;
}

const SHELF_ORDER: { key: string; title: string; category: MediaCatalogCategory | 'Trending' }[] = [
  { key: 'trending', title: 'Trending & Newly Added', category: 'Trending' },
  { key: 'english', title: 'Latest English Movies', category: 'English Movies' },
  { key: 'indian', title: 'Latest Indian Movies', category: 'Indian Movies' },
  { key: 'south', title: 'South Indian Dubbed', category: 'South Indian' },
  { key: 'bangla', title: 'Latest Bangla & Natok', category: 'Bangla & Natok' },
  { key: 'series', title: 'Web Series', category: 'Web Series' },
  { key: 'anime', title: 'Anime & Kids', category: 'Anime & Kids' },
  { key: 'sports', title: 'Sports & Live TV', category: 'Sports' },
];

const AUTO_REFRESH_MS = 5 * 60 * 1000;

function isValidPosterSrc(src?: string): boolean {
  if (!src) return false;
  if (src.startsWith('/api/catalog/poster?url=')) return true;
  return isSafeHttpUrl(src);
}

function getPosterCandidates(rawSrc?: string): string[] {
  if (!rawSrc || !isValidPosterSrc(rawSrc)) return [];
  const isHttpPage = typeof window !== 'undefined' && window.location.protocol === 'http:';
  if (rawSrc.startsWith('/api/catalog/poster?url=')) {
    try {
      const qs = rawSrc.slice(rawSrc.indexOf('?') + 1);
      const original = new URLSearchParams(qs).get('url') || '';
      if (isHttpPage && isSafeHttpUrl(original)) {
        return [original, rawSrc];
      }
      return [rawSrc];
    } catch {
      return [rawSrc];
    }
  }
  if (isHttpPage && isSafeHttpUrl(rawSrc)) {
    return [rawSrc, `/api/catalog/poster?url=${encodeURIComponent(rawSrc)}`];
  }
  return [rawSrc];
}

function isAdOrBannerItem(item: MediaCatalogItem): boolean {
  const title = (item.title || '').trim();
  const poster = (item.posterUrl || '').trim();
  if (
    /^(logo|main|new|live|old|ftp|tv|advertisement)$/i.test(title) ||
    /\b(new server fast searching|hd server hd movies only|advertisement|sponsored|discount)\b/i.test(
      title
    )
  ) {
    return true;
  }
  if (/\/image\/(circle|main|logo|new|hd|ads-?image)\b/i.test(poster)) {
    return true;
  }
  return false;
}

interface PosterCardProps {
  item: MediaCatalogItem;
  idx: number;
  eager?: boolean;
  onSelect: (item: MediaCatalogItem) => void;
  onLoaded?: (id: string) => void;
  onBroken?: (id: string) => void;
}

function cleanDisplayTitle(raw: string): string {
  return (
    raw
      .replace(/&amp;/gi, '&')
      .replace(/\b\d[\d,.]*[KM]?\s*views?\b/gi, '')
      .replace(/\bdownload\b/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim() || raw
  );
}

const PosterCard: React.FC<PosterCardProps> = ({
  item,
  idx,
  eager = false,
  onSelect,
  onLoaded,
  onBroken,
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const candidates = useMemo(() => getPosterCandidates(item.posterUrl), [item.posterUrl]);
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const activeSrc = candidates[candidateIdx] || '';

  useEffect(() => {
    setCandidateIdx(0);
    setImgFailed(false);
    setImgLoaded(false);
  }, [item.id, item.posterUrl]);

  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setImgLoaded(true);
      onLoaded?.(item.id);
    }
  }, [item.id, activeSrc, onLoaded]);

  // Stall guard: if a poster route hangs silently (common on slow/blocked BDIX routes),
  // switch automatically to the next route (direct <-> server proxy) or hide cleanly.
  useEffect(() => {
    if (imgLoaded || imgFailed || !activeSrc) return;
    const timer = window.setTimeout(() => {
      const img = imgRef.current;
      if (img && img.complete && img.naturalWidth > 0) {
        setImgLoaded(true);
        onLoaded?.(item.id);
        return;
      }
      if (candidateIdx + 1 < candidates.length) {
        setCandidateIdx((prev) => prev + 1);
      } else {
        setImgFailed(true);
        onBroken?.(item.id);
      }
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [imgLoaded, imgFailed, activeSrc, candidateIdx, candidates.length, item.id, onLoaded, onBroken]);

  if (!activeSrc || imgFailed) {
    return null;
  }

  const handleImgError = () => {
    if (candidateIdx + 1 < candidates.length) {
      setImgLoaded(false);
      setCandidateIdx((prev) => prev + 1);
    } else {
      setImgFailed(true);
      onBroken?.(item.id);
    }
  };

  const displayTitle = cleanDisplayTitle(item.title);
  const viewsFromTitle = item.title.match(/\b(\d[\d,.]*[KM]?\s*views?)\b/i)?.[1];
  const rightMeta = item.views || viewsFromTitle || item.serverName.replace('DiscoveryFTP', 'DFlix');

  return (
    <button
      type="button"
      onClick={() => onSelect({ ...item, title: displayTitle })}
      style={{ animationDelay: `${Math.min(idx * 20, 120)}ms` }}
      className="fanta-stagger-card fanta-card-lift group relative aspect-[2/3] w-full rounded-xl overflow-hidden text-left border border-white/10 hover:border-[var(--fanta-accent,#F97316)]/75 bg-[#121721]"
    >
      {/* Smooth loading shimmer until real poster finishes loading */}
      {!imgLoaded && (
        <div className="absolute inset-0 bg-gradient-to-br from-[#1A202C] via-[#131823] to-[#0D111A] animate-pulse" />
      )}

      {/* Real Original 2:3 Movie Poster Thumbnail (direct-first on HTTP, proxy fallback) */}
      <img
        ref={imgRef}
        src={activeSrc}
        alt={displayTitle}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => {
          setImgLoaded(true);
          onLoaded?.(item.id);
        }}
        onError={handleImgError}
        className={`w-full h-full object-cover transition-all duration-300 ease-out group-hover:scale-105 ${
          imgLoaded ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Smooth Dark Bottom Gradient (DiscoveryFTP / MovieHaat Look) */}
      <div className="absolute inset-0 bg-gradient-to-t from-[#080A0F] via-[#080A0F]/28 to-transparent pointer-events-none" />

      {/* Top Row: Subtle NEW badge (left) & Quality badge (right) */}
      <div className="absolute top-2 left-2 right-2 flex items-start justify-between gap-1.5 pointer-events-none">
        {item.isNew ? (
          <span
            className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide text-white shadow"
            style={{ backgroundColor: 'var(--fanta-accent, #F97316)' }}
          >
            New
          </span>
        ) : (
          <span />
        )}
        {item.quality && (
          <span className="px-1.5 py-0.5 rounded bg-black/72 backdrop-blur-sm border border-white/15 text-[10px] font-semibold tracking-tight text-white/95 uppercase max-w-[70%] truncate">
            {item.quality}
          </span>
        )}
      </div>

      {/* Hover / Smart TV Focus Play Button */}
      <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-200 pointer-events-none">
        <div
          className="w-11 h-11 rounded-full text-white flex items-center justify-center shadow-2xl"
          style={{ backgroundColor: 'var(--fanta-accent, #F97316)' }}
        >
          <Play className="w-5 h-5 fill-current ml-0.5" />
        </div>
      </div>

      {/* Bottom Title + Year (left) / Size or Views (right) */}
      <div className="absolute inset-x-0 bottom-0 p-2.5 sm:p-3 space-y-1.5">
        <h4 className="font-display text-[13px] sm:text-sm font-semibold text-white leading-snug line-clamp-2 drop-shadow">
          {displayTitle}
        </h4>
        <div className="pt-1 border-t border-white/12 flex items-center justify-between gap-2 text-[11px] font-medium tabular-nums">
          <span className="text-lime-400">{item.year || '2026'}</span>
          <span className="text-slate-200 truncate">{rightMeta}</span>
        </div>
      </div>
    </button>
  );
};

interface PosterShelfRowProps {
  title: string;
  items: MediaCatalogItem[];
  isTrending?: boolean;
  isFirstShelf?: boolean;
  onSelectCard: (item: MediaCatalogItem) => void;
  onViewAll: () => void;
  onLoaded: (id: string) => void;
  onBroken: (id: string) => void;
}

const PosterShelfRow: React.FC<PosterShelfRowProps> = ({
  title,
  items,
  isTrending,
  isFirstShelf = false,
  onSelectCard,
  onViewAll,
  onLoaded,
  onBroken,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);

  const scrollBy = (dir: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(el.clientWidth * 0.78, 280), behavior: 'smooth' });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 px-0.5">
        <h3 className="font-display text-lg sm:text-xl font-semibold text-white flex items-center gap-2">
          {isTrending && (
            <Flame
              className="w-5 h-5 shrink-0"
              style={{ color: 'var(--fanta-accent, #F97316)' }}
            />
          )}
          {title}
        </h3>
        <button
          type="button"
          onClick={onViewAll}
          className="text-xs sm:text-sm font-semibold transition-opacity hover:opacity-80 whitespace-nowrap shrink-0"
          style={{ color: 'var(--fanta-accent, #F97316)' }}
        >
          View All
        </button>
      </div>

      <div className="relative group/row">
        <button
          type="button"
          onClick={() => scrollBy(-1)}
          aria-label={`Scroll ${title} left`}
          className="hidden md:flex absolute left-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/75 border border-white/20 text-white items-center justify-center opacity-0 group-hover/row:opacity-100 hover:bg-black transition-opacity"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div
          ref={trackRef}
          className="flex items-stretch gap-2.5 sm:gap-4 overflow-x-auto no-scrollbar touch-scroll snap-x snap-mandatory pb-2"
        >
          {items.map((item, idx) => (
            <div
              key={item.id}
              className="snap-start shrink-0 w-[44vw] sm:w-[180px] md:w-[192px] lg:w-[200px]"
            >
              <PosterCard
                item={item}
                idx={idx}
                eager={isFirstShelf && idx < 6}
                onSelect={onSelectCard}
                onLoaded={onLoaded}
                onBroken={onBroken}
              />
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => scrollBy(1)}
          aria-label={`Scroll ${title} right`}
          className="hidden md:flex absolute right-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/75 border border-white/20 text-white items-center justify-center opacity-0 group-hover/row:opacity-100 hover:bg-black transition-opacity"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};

export const ServerContentShowcase: React.FC<ServerContentShowcaseProps> = ({
  sites,
  reachability,
  onOpenPortalModal,
}) => {
  const [liveItems, setLiveItems] = useState<MediaCatalogItem[]>([]);
  const [loadedIds, setLoadedIds] = useState<Set<string>>(new Set());
  const [brokenIds, setBrokenIds] = useState<Set<string>>(new Set());
  const [initialLoading, setInitialLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [viewAllShelf, setViewAllShelf] = useState<{
    title: string;
    category: MediaCatalogCategory | 'Trending';
  } | null>(null);
  const [selectedServer, setSelectedServer] = useState<string>('All');
  const [movieQuery, setMovieQuery] = useState('');
  const [activeCard, setActiveCard] = useState<MediaCatalogItem | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [savedCards, setSavedCards] = useState<Set<string>>(new Set());

  const handleLoaded = useCallback((id: string) => {
    setLoadedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const handleBroken = useCallback((id: string) => {
    setBrokenIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const fetchLiveCatalog = useCallback(async (force = false) => {
    setSyncing(true);
    try {
      const res = await fetch(
        force ? '/api/catalog/live-items?force=1' : '/api/catalog/live-items',
        { cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.items)) {
        setLiveItems(data.items as MediaCatalogItem[]);
        if (force) setBrokenIds(new Set());
      }
    } catch {
      // Leave current real posters intact if network blips
    } finally {
      setSyncing(false);
      setInitialLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchLiveCatalog(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchLiveCatalog(false);
      }
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [fetchLiveCatalog]);

  // ONLY real live items with real original thumbnails; loaded thumbnails always sorted FIRST!
  const realItems = useMemo(() => {
    const seen = new Set<string>();
    const valid: MediaCatalogItem[] = [];
    const sorted = [...liveItems].sort((a, b) => {
      const aLoaded = loadedIds.has(a.id) ? 1 : 0;
      const bLoaded = loadedIds.has(b.id) ? 1 : 0;
      if (aLoaded !== bLoaded) return bLoaded - aLoaded;
      return (b.firstSeenAt || 0) - (a.firstSeenAt || 0);
    });
    for (const item of sorted) {
      if (!isValidPosterSrc(item.posterUrl) || brokenIds.has(item.id) || isAdOrBannerItem(item)) {
        continue;
      }
      const key = `${item.serverName}:${item.title.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      valid.push(item);
    }
    return valid;
  }, [liveItems, loadedIds, brokenIds]);

  const serverTabs = useMemo(() => {
    const set = new Set<string>();
    for (const item of realItems) set.add(item.serverName);
    return ['All', ...Array.from(set)];
  }, [realItems]);

  const serverFiltered = useMemo(() => {
    const q = movieQuery.trim().toLowerCase();
    return realItems.filter((item) => {
      if (selectedServer !== 'All' && item.serverName !== selectedServer) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.year || '').includes(q) ||
        item.serverName.toLowerCase().includes(q)
      );
    });
  }, [realItems, selectedServer, movieQuery]);

  const activeShelves = useMemo(() => {
    const rows: {
      key: string;
      title: string;
      category: MediaCatalogCategory | 'Trending';
      items: MediaCatalogItem[];
    }[] = [];

    for (const shelf of SHELF_ORDER) {
      let items: MediaCatalogItem[] = [];
      if (shelf.category === 'Trending') {
        items = [...serverFiltered]
          .sort((a, b) => {
            const aLoaded = loadedIds.has(a.id) ? 1 : 0;
            const bLoaded = loadedIds.has(b.id) ? 1 : 0;
            if (aLoaded !== bLoaded) return bLoaded - aLoaded;
            const newDiff = Number(Boolean(b.isNew)) - Number(Boolean(a.isNew));
            if (newDiff !== 0) return newDiff;
            return (b.firstSeenAt || 0) - (a.firstSeenAt || 0);
          })
          .slice(0, 18);
      } else if (shelf.category === 'Sports') {
        items = serverFiltered.filter((i) => i.category === 'Sports' || i.category === 'Live TV');
      } else {
        items = serverFiltered.filter((i) => i.category === shelf.category);
      }
      if (items.length > 0) {
        rows.push({ ...shelf, items });
      }
    }
    return rows;
  }, [serverFiltered, loadedIds]);

  const viewAllItems = useMemo(() => {
    if (!viewAllShelf) return [];
    const match = activeShelves.find((s) => s.category === viewAllShelf.category);
    return match ? match.items : serverFiltered;
  }, [viewAllShelf, activeShelves, serverFiltered]);

  const toggleSaveCard = (id: string) => {
    setSavedCards((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const activeSiteObj = activeCard ? sites.find((s) => s.id === activeCard.siteId) || null : null;
  const activeReach = activeSiteObj ? reachability[activeSiteObj.url] : undefined;
  const activeMirrors = activeCard
    ? Array.from(
        new Set(
          [
            activeCard.url,
            activeCard.downloadUrl,
            ...(activeSiteObj?.backupUrls || []),
          ].filter((u): u is string => Boolean(u) && isSafeHttpUrl(u!))
        )
      )
    : [];

  // Hide the movie poster showcase completely when no live BDIX movie thumbnails are reachable right now
  if (!initialLoading && realItems.length === 0) {
    return null;
  }

  return (
    <section className="space-y-7">
      {/* Smart Minimal Source Tabs + Quick Movie Search + Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll max-w-full">
          {serverTabs.map((srv) => (
            <button
              key={srv}
              type="button"
              onClick={() => setSelectedServer(srv)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                selectedServer === srv
                  ? 'border-[var(--fanta-accent,#F97316)]/60 bg-[var(--fanta-accent,#F97316)]/15 text-white'
                  : 'border-white/8 bg-[#0E1219] text-slate-400 hover:text-white hover:border-white/20'
              }`}
            >
              {srv}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {realItems.length > 6 && (
            <div className="relative flex-1 sm:w-52">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={movieQuery}
                onChange={(e) => setMovieQuery(e.target.value)}
                placeholder="Search movies..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0E1219] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:border-[#F97316]/60 focus:outline-none"
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => void fetchLiveCatalog(true)}
            disabled={syncing}
            title="Refresh movie posters"
            aria-label="Refresh movie posters"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/8 hover:bg-white/14 text-slate-100 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{syncing ? 'Syncing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Loading Skeleton */}
      {initialLoading && realItems.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="aspect-[2/3] w-full rounded-xl bg-white/[0.04] border border-white/8 animate-pulse"
            />
          ))}
        </div>
      ) : viewAllShelf ? (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setViewAllShelf(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium text-white shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewAllShelf(null);
                  setMovieQuery('');
                  setSelectedServer('All');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F97316]/18 hover:bg-[#F97316]/28 text-xs font-medium text-[#FDBA74] shrink-0"
              >
                <Home className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Home</span>
              </button>
              <h3 className="font-display text-base sm:text-2xl font-semibold text-white truncate pl-1">
                {viewAllShelf.title}
              </h3>
            </div>
            <span className="text-xs text-slate-400 tabular-nums shrink-0">
              {viewAllItems.length} titles
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
            {viewAllItems.map((item, idx) => (
              <PosterCard
                key={item.id}
                item={item}
                idx={idx}
                onSelect={setActiveCard}
                onLoaded={handleLoaded}
                onBroken={handleBroken}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-9">
          {activeShelves.map((shelf, shelfIdx) => (
            <PosterShelfRow
              key={shelf.key}
              title={shelf.title}
              items={shelf.items}
              isTrending={shelf.category === 'Trending'}
              isFirstShelf={shelfIdx === 0}
              onSelectCard={setActiveCard}
              onViewAll={() =>
                setViewAllShelf({ title: shelf.title, category: shelf.category })
              }
              onLoaded={handleLoaded}
              onBroken={handleBroken}
            />
          ))}
        </div>
      )}

      {/* In-App Content Details & Launch Modal (GPU-smooth scrim, native bottom-sheet on mobile) */}
      {activeCard && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/84 p-0 sm:p-4"
          onClick={() => setActiveCard(null)}
        >
          <div
            className="fanta-modal-enter w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl bg-[#11151D] border border-white/12 shadow-2xl pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden flex justify-center pt-2 pb-1 bg-[#0B0E14]" aria-hidden="true">
              <span className="w-10 h-1 rounded-full bg-white/25" />
            </div>
            <div className="relative h-52 sm:h-64 bg-[#0B0E14] overflow-hidden">
              {isValidPosterSrc(activeCard.posterUrl) && (
                <img
                  src={getPosterCandidates(activeCard.posterUrl)[0]}
                  alt={activeCard.title}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    const fallback = getPosterCandidates(activeCard.posterUrl)[1];
                    if (fallback && e.currentTarget.src !== fallback) {
                      e.currentTarget.src = fallback;
                    } else {
                      e.currentTarget.style.display = 'none';
                    }
                  }}
                  className="w-full h-full object-cover"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#11151D] via-black/40 to-transparent" />
              <button
                type="button"
                onClick={() => setActiveCard(null)}
                aria-label="Close details"
                className="absolute top-3 right-3 p-2 rounded-full bg-black/60 text-white hover:bg-black/85 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="absolute bottom-3 left-5 right-5 space-y-1">
                <p
                  className="text-xs font-semibold"
                  style={{ color: 'var(--fanta-accent, #F97316)' }}
                >
                  {activeCard.serverName} · {activeCard.category}
                  {activeCard.year ? ` · ${activeCard.year}` : ''}
                </p>
                <h3 className="font-display text-xl font-semibold text-white">
                  {activeCard.title}
                </h3>
              </div>
            </div>

            <div className="p-5 sm:p-6 space-y-5">
              <p className="text-sm text-slate-300 leading-relaxed">{activeCard.subtitle}</p>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 tabular-nums">
                {activeCard.quality && <span>{activeCard.quality}</span>}
                {activeCard.views && <span>· {activeCard.views}</span>}
                {activeCard.language && <span>· {activeCard.language}</span>}
                {activeReach?.latencyMs && (
                  <span className="text-emerald-400">· {activeReach.latencyMs} ms</span>
                )}
                <span className="font-mono">· {getHostnameLabel(activeCard.url)}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeSiteObj && isSafeHttpUrl(activeCard.url) ? (
                  <button
                    type="button"
                    onClick={() => {
                      const targetSite = activeSiteObj;
                      const targetUrl = activeCard.url;
                      setActiveCard(null);
                      onOpenPortalModal(targetSite, targetUrl);
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold text-white transition-opacity hover:opacity-90 active:scale-[0.98]"
                    style={{ backgroundColor: 'var(--fanta-accent, #F97316)' }}
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Play Inside
                  </button>
                ) : (
                  isSafeHttpUrl(activeCard.url) && (
                    <a
                      href={activeCard.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold text-white transition-opacity hover:opacity-90"
                      style={{ backgroundColor: 'var(--fanta-accent, #F97316)' }}
                    >
                      <ExternalLink className="w-4 h-4" />
                      Open {activeCard.serverName}
                    </a>
                  )
                )}

                {activeCard.downloadUrl && isSafeHttpUrl(activeCard.downloadUrl) && (
                  <a
                    href={activeCard.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/16 text-xs font-medium text-white transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => toggleSaveCard(activeCard.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
                >
                  <Heart
                    className={`w-3.5 h-3.5 ${
                      savedCards.has(activeCard.id) ? 'fill-current text-[#F97316]' : ''
                    }`}
                  />
                  {savedCards.has(activeCard.id) ? 'Saved' : 'Save'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(activeCard.url).catch(() => {});
                    setCopiedUrl(true);
                    window.setTimeout(() => setCopiedUrl(false), 1600);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
                >
                  {copiedUrl ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>

                {activeSiteObj && isSafeHttpUrl(activeCard.url) && (
                  <a
                    href={activeCard.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/5 hover:bg-white/12 text-xs font-medium text-slate-400 hover:text-white transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Browser
                  </a>
                )}
              </div>

              {activeMirrors.length > 1 && (
                <div className="pt-3 border-t border-white/8 space-y-2">
                  <p className="text-xs text-slate-400">Mirrors (open inside first)</p>
                  <div className="flex flex-wrap gap-2">
                    {activeMirrors.map((m, idx) =>
                      activeSiteObj ? (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            const targetSite = activeSiteObj;
                            setActiveCard(null);
                            onOpenPortalModal(targetSite, m);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-[11px] font-mono text-slate-300 transition-colors"
                        >
                          {idx === 0 ? 'Main' : `Mirror ${idx + 1}`} · {getHostnameLabel(m)}
                        </button>
                      ) : (
                        <a
                          key={m}
                          href={m}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-[11px] font-mono text-slate-300 transition-colors"
                        >
                          {idx === 0 ? 'Main' : `Mirror ${idx + 1}`} · {getHostnameLabel(m)}
                        </a>
                      )
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

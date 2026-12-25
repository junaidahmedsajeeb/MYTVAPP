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
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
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
  onPlayDirect?: (item: MediaCatalogItem) => void;
  dashboardMode?: boolean;
}

const SHELF_ORDER: { key: string; chip: string; title: string; category: MediaCatalogCategory | 'Trending' }[] = [
  { key: 'trending', chip: 'Trending', title: 'Trending & Newly Added', category: 'Trending' },
  { key: 'movies', chip: 'Movies', title: 'Latest Movies', category: 'Movies' },
  { key: 'english', chip: 'English', title: 'Hollywood & English', category: 'English Movies' },
  { key: 'indian', chip: 'Indian', title: 'Bollywood & Hindi', category: 'Indian Movies' },
  { key: 'south', chip: 'South Indian', title: 'South Indian Dubbed', category: 'South Indian' },
  { key: 'bangla', chip: 'Bangla', title: 'Bangla & Natok', category: 'Bangla & Natok' },
  { key: 'series', chip: 'Series', title: 'Web Series', category: 'Web Series' },
  { key: 'anime', chip: 'Anime', title: 'Anime & Kids', category: 'Anime & Kids' },
  { key: 'sports', chip: 'Sports', title: 'Sports & Live TV', category: 'Sports' },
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

async function resolveBestDownloadUrl(item: MediaCatalogItem): Promise<string> {
  if (item.downloadUrl && isSafeHttpUrl(item.downloadUrl)) {
    return item.downloadUrl;
  }
  if (isSafeHttpUrl(item.url) && /\.(mp4|m4v|webm|mkv|m3u8|avi|mov)(\?|$|#)/i.test(item.url)) {
    return item.url;
  }
  const resp = await fetch(`/api/catalog/resolve-media?url=${encodeURIComponent(item.url)}`, {
    cache: 'no-store',
  });
  if (!resp.ok) return item.url;
  const data = (await resp.json()) as {
    downloadUrl?: string;
    sources?: { url: string }[];
    pageUrl?: string;
  };
  const candidate = data.downloadUrl || data.sources?.[0]?.url || data.pageUrl || item.url;
  return isSafeHttpUrl(candidate) ? candidate : item.url;
}

interface PosterCardProps {
  item: MediaCatalogItem;
  idx: number;
  eager?: boolean;
  isDownloading?: boolean;
  onSelect: (item: MediaCatalogItem) => void;
  onPlayDirect?: (item: MediaCatalogItem) => void;
  onDownload?: (item: MediaCatalogItem) => void;
  onLoaded?: (id: string) => void;
  onBroken?: (id: string) => void;
}

const PosterCard: React.FC<PosterCardProps> = ({
  item,
  idx,
  eager = false,
  isDownloading = false,
  onSelect,
  onPlayDirect,
  onDownload,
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

  // Stall guard: switch direct <-> proxy route or hide broken card cleanly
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
  const cleanedItem = { ...item, title: displayTitle };

  return (
    <div
      style={{ animationDelay: `${Math.min(idx * 24, 160)}ms` }}
      className="fanta-stagger-card fanta-card-lift group relative aspect-[2/3] w-full rounded-xl overflow-hidden text-left border border-white/10 hover:border-[var(--fanta-accent,#F97316)]/75 bg-[#121721]"
    >
      <button
        type="button"
        onClick={() => onSelect(cleanedItem)}
        className="w-full h-full block text-left"
        aria-label={displayTitle}
      >
        {!imgLoaded && (
          <div className="absolute inset-0 bg-gradient-to-br from-[#1A202C] via-[#131823] to-[#0D111A] animate-pulse" />
        )}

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

        <div className="absolute inset-0 bg-gradient-to-t from-[#080A0F] via-[#080A0F]/28 to-transparent pointer-events-none" />

        {/* Quiet Top Meta */}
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
            <span className="px-1.5 py-0.5 rounded bg-black/75 border border-white/15 text-[10px] font-semibold tracking-tight text-white/95 uppercase max-w-[70%] truncate">
              {item.quality}
            </span>
          )}
        </div>

        {/* Bottom Title + Year / Size */}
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

      {/* Instant Hover / Focus Play & Download Actions */}
      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 flex items-center justify-center gap-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200 pointer-events-none">
        {onPlayDirect && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPlayDirect(cleanedItem);
            }}
            title="Play directly"
            aria-label={`Play ${displayTitle}`}
            className="pointer-events-auto w-11 h-11 rounded-full text-white flex items-center justify-center shadow-2xl hover:scale-105 active:scale-95 transition-transform"
            style={{ backgroundColor: 'var(--fanta-accent, #F97316)' }}
          >
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </button>
        )}
        {onDownload && (
          <button
            type="button"
            disabled={isDownloading}
            onClick={(e) => {
              e.stopPropagation();
              onDownload(cleanedItem);
            }}
            title="Download directly"
            aria-label={`Download ${displayTitle}`}
            className="pointer-events-auto w-10 h-10 rounded-full bg-black/82 border border-white/25 text-white flex items-center justify-center shadow-xl hover:bg-black hover:scale-105 active:scale-95 transition-transform disabled:opacity-60"
          >
            {isDownloading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
          </button>
        )}
      </div>
    </div>
  );
};

interface PosterShelfRowProps {
  title: string;
  items: MediaCatalogItem[];
  isTrending?: boolean;
  isFirstShelf?: boolean;
  downloadingId: string | null;
  onSelectCard: (item: MediaCatalogItem) => void;
  onPlayDirect?: (item: MediaCatalogItem) => void;
  onDownload: (item: MediaCatalogItem) => void;
  onViewAll: () => void;
  onLoaded: (id: string) => void;
  onBroken: (id: string) => void;
}

const PosterShelfRow: React.FC<PosterShelfRowProps> = ({
  title,
  items,
  isTrending,
  isFirstShelf = false,
  downloadingId,
  onSelectCard,
  onPlayDirect,
  onDownload,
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
          View All ({items.length})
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
              className="snap-start shrink-0 w-[44vw] sm:w-[178px] md:w-[190px] lg:w-[198px]"
            >
              <PosterCard
                item={item}
                idx={idx}
                eager={isFirstShelf && idx < 6}
                isDownloading={downloadingId === item.id}
                onSelect={onSelectCard}
                onPlayDirect={onPlayDirect}
                onDownload={onDownload}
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
  onPlayDirect,
  dashboardMode = false,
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
  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string>('all');
  const [movieQuery, setMovieQuery] = useState('');
  const [activeCard, setActiveCard] = useState<MediaCatalogItem | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [savedCards, setSavedCards] = useState<Set<string>>(new Set());
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadFeedback, setDownloadFeedback] = useState<{ id: string; url: string; label: string } | null>(null);
  const [heroIndex, setHeroIndex] = useState(0);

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

  const heroItems = useMemo(() => {
    if (!dashboardMode) return [];
    return realItems.filter((i) => i.isNew).slice(0, 6).length > 0
      ? realItems.filter((i) => i.isNew).slice(0, 6)
      : realItems.slice(0, 6);
  }, [dashboardMode, realItems]);

  useEffect(() => {
    if (heroItems.length <= 1) return;
    const t = window.setInterval(() => {
      setHeroIndex((i) => (i + 1) % heroItems.length);
    }, 6500);
    return () => window.clearInterval(t);
  }, [heroItems.length]);

  useEffect(() => {
    if (heroIndex >= heroItems.length) setHeroIndex(0);
  }, [heroIndex, heroItems.length]);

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
      chip: string;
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

  const visibleShelves = useMemo(() => {
    if (selectedCategoryKey === 'all') return activeShelves;
    return activeShelves.filter((s) => s.key === selectedCategoryKey);
  }, [activeShelves, selectedCategoryKey]);

  const viewAllItems = useMemo(() => {
    if (!viewAllShelf) return [];
    const match = activeShelves.find((s) => s.category === viewAllShelf.category);
    return match ? match.items : serverFiltered;
  }, [viewAllShelf, activeShelves, serverFiltered]);

  const handleQuickDownload = useCallback(async (item: MediaCatalogItem) => {
    setDownloadingId(item.id);
    try {
      const targetUrl = await resolveBestDownloadUrl(item);
      setDownloadFeedback({
        id: item.id,
        url: targetUrl,
        label: cleanDisplayTitle(item.title),
      });
      // Programmatically trigger direct download anchor (keeps users inside FanTa cleanly)
      const a = document.createElement('a');
      a.href = targetUrl;
      a.download = '';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      setDownloadFeedback({
        id: item.id,
        url: item.url,
        label: cleanDisplayTitle(item.title),
      });
    } finally {
      setDownloadingId(null);
    }
  }, []);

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

  const activeHero = heroItems[heroIndex] || null;
  const activeHeroTitle = activeHero ? cleanDisplayTitle(activeHero.title) : '';
  const activeHeroPoster = activeHero ? getPosterCandidates(activeHero.posterUrl)[0] || '' : '';

  if (!initialLoading && realItems.length === 0) {
    return null;
  }

  return (
    <section className="space-y-6">
      {/* Animated Featured Spotlight Hero Carousel (FTP Dashboard Mode) */}
      {dashboardMode && activeHero && (
        <div className="relative rounded-2xl overflow-hidden border border-white/10 bg-[#0D1119] min-h-[260px] sm:min-h-[320px] flex items-end">
          <img
            key={activeHero.id}
            src={activeHeroPoster}
            alt={activeHeroTitle}
            referrerPolicy="no-referrer"
            className="fanta-hero-kenburns absolute inset-0 w-full h-full object-cover object-center opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#080A0F] via-[#080A0F]/82 to-[#080A0F]/35" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#080A0F] via-transparent to-[#080A0F]/45" />

          <div className="relative z-10 w-full p-5 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-5">
            <div key={activeHero.id} className="fanta-hero-fade flex items-end gap-4 sm:gap-5 max-w-2xl">
              <img
                src={activeHeroPoster}
                alt={activeHeroTitle}
                referrerPolicy="no-referrer"
                className="hidden sm:block w-28 md:w-32 aspect-[2/3] rounded-xl object-cover border border-white/20 shadow-2xl shrink-0"
              />
              <div className="space-y-2.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#F97316]">
                    <Sparkles className="w-3.5 h-3.5" />
                    Featured Release
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{activeHero.category}</span>
                  {activeHero.year && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{activeHero.year}</span>
                    </>
                  )}
                  {activeHero.quality && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="uppercase">{activeHero.quality}</span>
                    </>
                  )}
                </div>

                <h2 className="font-display text-2xl sm:text-4xl font-semibold text-white leading-tight [text-wrap:balance]">
                  {activeHeroTitle}
                </h2>

                <p className="text-xs sm:text-sm text-slate-300 line-clamp-2">
                  {activeHero.serverName} · Play or download directly inside FanTa with no external site clutter.
                </p>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onPlayDirect
                        ? onPlayDirect({ ...activeHero, title: activeHeroTitle })
                        : setActiveCard({ ...activeHero, title: activeHeroTitle })
                    }
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs sm:text-sm font-semibold text-white shadow-[0_10px_28px_-10px_rgba(249,115,22,0.8)] active:scale-[0.98]"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Play Now
                  </button>
                  <button
                    type="button"
                    disabled={downloadingId === activeHero.id}
                    onClick={() => void handleQuickDownload(activeHero)}
                    className="inline-flex items-center gap-2 h-11 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs sm:text-sm font-medium text-white transition-colors disabled:opacity-60"
                  >
                    {downloadingId === activeHero.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    Download
                  </button>
                </div>
              </div>
            </div>

            {heroItems.length > 1 && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setHeroIndex((i) => (i - 1 + heroItems.length) % heroItems.length)}
                  aria-label="Previous featured movie"
                  className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-1.5">
                  {heroItems.map((h, i) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setHeroIndex(i)}
                      aria-label={`Show featured item ${i + 1}`}
                      className={`h-1.5 rounded-full transition-all ${
                        i === heroIndex ? 'w-6 bg-[#F97316]' : 'w-1.5 bg-white/35 hover:bg-white/60'
                      }`}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setHeroIndex((i) => (i + 1) % heroItems.length)}
                  aria-label="Next featured movie"
                  className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Quick Download Ready Notice */}
      {downloadFeedback && (
        <div className="fanta-modal-enter flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-[#111826] border border-[#F97316]/35 text-xs text-slate-200">
          <span className="truncate">
            Download link ready for <strong className="text-white">{downloadFeedback.label}</strong>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={downloadFeedback.url}
              download
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-[#F97316] hover:bg-[#EA580C] font-semibold text-white whitespace-nowrap"
            >
              Download Now
            </a>
            <button
              type="button"
              onClick={() => setDownloadFeedback(null)}
              aria-label="Dismiss download bar"
              className="p-1 text-slate-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Smart Minimal Category Chips + Source Filter + Search + Refresh */}
      <div className="space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll max-w-full pb-0.5">
            <button
              type="button"
              onClick={() => {
                setSelectedCategoryKey('all');
                setViewAllShelf(null);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                selectedCategoryKey === 'all'
                  ? 'bg-[#F97316] text-white shadow-[0_6px_18px_-6px_rgba(249,115,22,0.7)]'
                  : 'bg-[#121721] text-slate-300 hover:text-white hover:bg-[#1B2230]'
              }`}
            >
              All ({serverFiltered.length})
            </button>
            {activeShelves.map((shelf) => (
              <button
                key={shelf.key}
                type="button"
                onClick={() => {
                  setSelectedCategoryKey(shelf.key);
                  setViewAllShelf(null);
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                  selectedCategoryKey === shelf.key
                    ? 'bg-[#F97316] text-white shadow-[0_6px_18px_-6px_rgba(249,115,22,0.7)]'
                    : 'bg-[#121721] text-slate-300 hover:text-white hover:bg-[#1B2230]'
                }`}
              >
                {shelf.chip}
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
                  placeholder="Search movies & series..."
                  className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#0E1219] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:border-[#F97316]/60 focus:outline-none"
                />
              </div>
            )}
            <button
              type="button"
              onClick={() => void fetchLiveCatalog(true)}
              disabled={syncing}
              title="Refresh movie catalog"
              aria-label="Refresh movie catalog"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium bg-white/8 hover:bg-white/14 text-slate-100 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{syncing ? 'Syncing...' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Source tabs only when multiple servers contribute live items */}
        {serverTabs.length > 2 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll">
            {serverTabs.map((srv) => (
              <button
                key={srv}
                type="button"
                onClick={() => setSelectedServer(srv)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  selectedServer === srv
                    ? 'border-[#F97316]/60 bg-[#F97316]/15 text-white'
                    : 'border-white/8 bg-[#0E1219] text-slate-400 hover:text-white'
                }`}
              >
                {srv}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Loading Skeleton */}
      {initialLoading && realItems.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
          {Array.from({ length: 12 }).map((_, idx) => (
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
                  setSelectedCategoryKey('all');
                  setMovieQuery('');
                  setSelectedServer('All');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F97316]/18 hover:bg-[#F97316]/28 text-xs font-medium text-[#FDBA74] shrink-0"
              >
                <Home className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Top</span>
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
                isDownloading={downloadingId === item.id}
                onSelect={setActiveCard}
                onPlayDirect={onPlayDirect}
                onDownload={(it) => void handleQuickDownload(it)}
                onLoaded={handleLoaded}
                onBroken={handleBroken}
              />
            ))}
          </div>
        </div>
      ) : selectedCategoryKey !== 'all' && visibleShelves.length === 1 ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-xl font-semibold text-white">
              {visibleShelves[0].title}
            </h3>
            <span className="text-xs text-slate-400 tabular-nums">
              {visibleShelves[0].items.length} titles
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
            {visibleShelves[0].items.map((item, idx) => (
              <PosterCard
                key={item.id}
                item={item}
                idx={idx}
                eager={idx < 8}
                isDownloading={downloadingId === item.id}
                onSelect={setActiveCard}
                onPlayDirect={onPlayDirect}
                onDownload={(it) => void handleQuickDownload(it)}
                onLoaded={handleLoaded}
                onBroken={handleBroken}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {visibleShelves.map((shelf, shelfIdx) => (
            <PosterShelfRow
              key={shelf.key}
              title={shelf.title}
              items={shelf.items}
              isTrending={shelf.category === 'Trending'}
              isFirstShelf={shelfIdx === 0}
              downloadingId={downloadingId}
              onSelectCard={setActiveCard}
              onPlayDirect={onPlayDirect}
              onDownload={(it) => void handleQuickDownload(it)}
              onViewAll={() =>
                setViewAllShelf({ title: shelf.title, category: shelf.category })
              }
              onLoaded={handleLoaded}
              onBroken={handleBroken}
            />
          ))}
        </div>
      )}

      {/* In-App Content Details Bottom-Sheet / Modal */}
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
                <button
                  type="button"
                  onClick={() => {
                    const selected = activeCard;
                    const targetSite = activeSiteObj;
                    setActiveCard(null);
                    if (onPlayDirect) {
                      onPlayDirect(selected);
                    } else if (targetSite && isSafeHttpUrl(selected.url)) {
                      onOpenPortalModal(targetSite, selected.url);
                    }
                  }}
                  className="inline-flex items-center gap-2 h-11 px-5 rounded-xl text-xs font-semibold text-white transition-opacity hover:opacity-90 active:scale-[0.98]"
                  style={{ backgroundColor: 'var(--fanta-accent, #F97316)' }}
                >
                  <Play className="w-4 h-4 fill-current" />
                  Play Now
                </button>

                <button
                  type="button"
                  disabled={downloadingId === activeCard.id}
                  onClick={() => void handleQuickDownload(activeCard)}
                  className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-medium text-white transition-colors disabled:opacity-60"
                >
                  {downloadingId === activeCard.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  Download
                </button>

                <button
                  type="button"
                  onClick={() => toggleSaveCard(activeCard.id)}
                  className="inline-flex items-center gap-1.5 h-11 px-3.5 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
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
                  className="inline-flex items-center gap-1.5 h-11 px-3 py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
                >
                  {copiedUrl ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>

                {isSafeHttpUrl(activeCard.url) && (
                  <a
                    href={activeCard.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 h-11 px-3 rounded-xl bg-white/5 hover:bg-white/12 text-xs font-medium text-slate-400 hover:text-white transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Browser
                  </a>
                )}
              </div>

              {activeMirrors.length > 1 && (
                <div className="pt-3 border-t border-white/8 space-y-2">
                  <p className="text-xs text-slate-400">Portal Mirrors</p>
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

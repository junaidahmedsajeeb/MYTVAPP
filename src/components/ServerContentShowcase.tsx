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
  externalServerFilter?: string;
  onExternalServerFilterChange?: (server: string) => void;
  onCatalogCountsChange?: (counts: Record<string, number>) => void;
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

function decodePosterSrc(raw?: string): string {
  const src = (raw || '').trim();
  if (!src) return '';
  if (src.startsWith('/api/catalog/poster?url=')) {
    try {
      const qs = src.slice(src.indexOf('?') + 1);
      return decodeURIComponent(new URLSearchParams(qs).get('url') || src);
    } catch {
      return src;
    }
  }
  try {
    return decodeURIComponent(src);
  } catch {
    return src;
  }
}

function isAdOrBannerItem(item: MediaCatalogItem): boolean {
  const title = (item.title || '').trim();
  const poster = decodePosterSrc(item.posterUrl);
  const href = (item.url || '').trim();
  const hrefPath = href.split(/[?#]/)[0].toLowerCase();
  const posterPath = poster.split(/[?#]/)[0].toLowerCase();

  if (!title || title.length < 2 || title.includes('⚠️') || /[\u26a0\u274c\u2705]/.test(title)) {
    return true;
  }
  if (
    /^(logo|main|new|live|old|ftp|tv|file|ip\.php|online-tv|cam-?rip|attention|advertisement|file--server|parent directory|movies|series|anime|games|bangla|hindi|english|dual|korean|tamil|telugu|dflix|discovery)$/i.test(
      title
    ) ||
    /\.(txt|php|html?|jpe?g|png|gif|webp|css|js|json|xml|zip|rar|nfo|srt|ico|svg)$/i.test(title) ||
    /^[a-f0-9]{16,}(?:[._-]|$)/i.test(title) ||
    /^img[_-]?\d{6,}/i.test(title) ||
    /index\.nginx|debian\.html|powered by h5ai|user[-_]?avatar|profile[-_]?png/i.test(title) ||
    /\b(new server fast searching|hd server hd movies only|advertisement|sponsored|discount)\b/i.test(
      title
    )
  ) {
    return true;
  }
  const isDirectVideo = /\.(mp4|mkv|webm|m3u8|m4v|avi|mov)$/i.test(hrefPath);
  if (
    !isDirectVideo &&
    (/\.(php|txt|html?|jpe?g|png|gif|webp|css|js|json|xml|zip|rar|apk|exe|iso|nfo|srt|cgi|svg|ico)$/i.test(
      hrefPath
    ) ||
      /\/(_h5ai|icons)(\/|$)/i.test(hrefPath) ||
      /ip\.php|nginx|debian|apache/i.test(hrefPath))
  ) {
    return true;
  }
  if (
    !poster ||
    /\.(gif|svg|ico)$/i.test(posterPath) ||
    /\/(icons|_h5ai|svg|favicons?|avatars?|ads?-?image|placeholders?|badges?)(\/|$)/i.test(poster) ||
    /\/image\/(circle|main|logo|new|hd|ads?-?image)\b/i.test(poster) ||
    /(no[-_]?image|no[-_]?poster|folder|blank|back|unknown|cam[-_]?rip|film[-_]?reel|movie[-_]?icon|default[-_]?thumb|avatar|user[-_]?avatar)\.(png|jpe?g|webp|gif|svg|ico)/i.test(
      poster
    ) ||
    /\/(logo|favicon|icon|avatar|cam-?rip)\b/i.test(posterPath)
  ) {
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

function splitQualityBadges(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[|,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2);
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
    }, 6500);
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
  const qualityBadges = splitQualityBadges(item.quality);
  const cleanedItem = { ...item, title: displayTitle };

  return (
    <div
      style={{ animationDelay: `${Math.min(idx * 24, 160)}ms` }}
      className="fanta-stagger-card fanta-card-lift group relative aspect-[2/3] w-full rounded-xl overflow-hidden text-left border border-white/15 hover:border-white/40 bg-[#141724] shadow-[0_14px_30px_-14px_rgba(0,0,0,0.8)]"
    >
      <button
        type="button"
        onClick={() => onSelect(cleanedItem)}
        className="w-full h-full block text-left"
        aria-label={displayTitle}
      >
        {!imgLoaded && (
          <div className="absolute inset-0 bg-gradient-to-br from-[#28243D] via-[#1A1C2D] to-[#111320] animate-pulse" />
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
          className={`w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-105 ${
            imgLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {/* Cinema bottom scrim matching DiscoveryFTP movie card look */}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0A0C14]/95 via-[#0A0C14]/25 to-transparent pointer-events-none" />

        {/* Top Row: subtle NEW badge (left) + stacked frosted quality badges (right) */}
        <div className="absolute top-2 left-2 right-2 flex items-start justify-between gap-1.5 pointer-events-none">
          {item.isNew ? (
            <span className="px-1.5 py-0.5 rounded bg-[#F97316] text-[9.5px] font-bold uppercase tracking-wide text-white shadow">
              New
            </span>
          ) : (
            <span />
          )}
          {qualityBadges.length > 0 && (
            <div className="flex flex-col items-end gap-1 max-w-[78%]">
              {qualityBadges.map((q) => (
                <span
                  key={q}
                  className="px-1.5 py-0.5 rounded bg-[#141720]/82 border border-white/20 text-[9.5px] font-bold tracking-tight text-white uppercase truncate max-w-full shadow"
                >
                  {q}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Bottom Title + Lime Year (left) & Views / Size (right) */}
        <div className="absolute inset-x-0 bottom-0 p-2.5 sm:p-3 space-y-1.5">
          <h4 className="font-display text-[13px] sm:text-[13.5px] font-semibold text-white leading-snug line-clamp-2 drop-shadow">
            {displayTitle}
          </h4>
          <div className="pt-1.5 border-t border-white/15 flex items-center justify-between gap-2 text-[11px] font-semibold tabular-nums">
            <span className="text-lime-400">{item.year || '2026'}</span>
            <span className="text-white/95 truncate">{rightMeta}</span>
          </div>
        </div>
      </button>

      {/* Center Hover / Focus Quick Play & Download Controls */}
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
            className="pointer-events-auto w-11 h-11 rounded-full bg-[#F97316] text-white flex items-center justify-center shadow-2xl hover:scale-105 active:scale-95 transition-transform"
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
            className="pointer-events-auto w-10 h-10 rounded-full bg-black/82 border border-white/30 text-white flex items-center justify-center shadow-xl hover:bg-black hover:scale-105 active:scale-95 transition-transform disabled:opacity-60"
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

interface GlassShelfProps {
  title: string;
  items: MediaCatalogItem[];
  variant: 'carousel' | 'grid';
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

const GlassShelf: React.FC<GlassShelfProps> = ({
  title,
  items,
  variant,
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
    el.scrollBy({ left: dir * Math.max(el.clientWidth * 0.8, 300), behavior: 'smooth' });
  };

  return (
    <div className="rounded-2xl sm:rounded-3xl bg-white/[0.065] border border-white/[0.12] p-3.5 sm:p-5 shadow-[0_18px_48px_-24px_rgba(0,0,0,0.85)] space-y-3.5">
      <div className="flex items-center justify-between gap-3 px-0.5">
        <h3 className="font-display text-base sm:text-lg font-semibold text-white flex items-center gap-2">
          {isTrending && <Flame className="w-4 h-4 sm:w-5 sm:h-5 text-[#F97316] shrink-0" />}
          {title}
        </h3>
        <button
          type="button"
          onClick={onViewAll}
          className="text-xs font-semibold text-white/80 hover:text-[#FDBA74] transition-colors whitespace-nowrap shrink-0"
        >
          View All ({items.length})
        </button>
      </div>

      {variant === 'carousel' ? (
        <div className="relative group/row">
          <button
            type="button"
            onClick={() => scrollBy(-1)}
            aria-label={`Scroll ${title} left`}
            className="hidden sm:flex absolute left-1.5 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/20 text-white items-center justify-center transition-colors shadow-lg"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>

          <div
            ref={trackRef}
            className="flex items-stretch gap-3 sm:gap-4 overflow-x-auto no-scrollbar touch-scroll snap-x snap-mandatory pb-1"
          >
            {items.map((item, idx) => (
              <div
                key={item.id}
                className="snap-start shrink-0 w-[42vw] sm:w-[30%] md:w-[23.2%] lg:w-[calc((100%-64px)/5)]"
              >
                <PosterCard
                  item={item}
                  idx={idx}
                  eager={isFirstShelf && idx < 5}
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
            className="hidden sm:flex absolute right-1.5 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/20 text-white items-center justify-center transition-colors shadow-lg"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
          {items.slice(0, 10).map((item, idx) => (
            <PosterCard
              key={item.id}
              item={item}
              idx={idx}
              eager={isFirstShelf && idx < 5}
              isDownloading={downloadingId === item.id}
              onSelect={onSelectCard}
              onPlayDirect={onPlayDirect}
              onDownload={onDownload}
              onLoaded={onLoaded}
              onBroken={onBroken}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const ServerContentShowcase: React.FC<ServerContentShowcaseProps> = ({
  sites,
  reachability,
  onOpenPortalModal,
  onPlayDirect,
  dashboardMode = false,
  externalServerFilter,
  onExternalServerFilterChange,
  onCatalogCountsChange,
}) => {
  const [liveItems, setLiveItems] = useState<MediaCatalogItem[]>([]);
  const [loadedIds, setLoadedIds] = useState<Set<string>>(new Set());
  const [brokenIds, setBrokenIds] = useState<Set<string>>(new Set());
  const [initialLoading, setInitialLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [pollAttempts, setPollAttempts] = useState(0);
  const [viewAllShelf, setViewAllShelf] = useState<{
    title: string;
    category: MediaCatalogCategory | 'Trending' | 'ShowtimeNew';
  } | null>(null);
  const [internalSelectedServer, setInternalSelectedServer] = useState<string>('All');
  const selectedServer = externalServerFilter ?? internalSelectedServer;
  const setSelectedServer = useCallback(
    (srv: string) => {
      setInternalSelectedServer(srv);
      onExternalServerFilterChange?.(srv);
    },
    [onExternalServerFilterChange]
  );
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
      // keep existing items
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

  // Smart retry polling right after cold start / partial cache so dashboard populates completely
  useEffect(() => {
    if (liveItems.length >= 10 || initialLoading || pollAttempts >= 6) return;
    const t = window.setTimeout(() => {
      setPollAttempts((n) => n + 1);
      void fetchLiveCatalog(false);
    }, 3200);
    return () => window.clearTimeout(t);
  }, [liveItems.length, initialLoading, pollAttempts, fetchLiveCatalog]);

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

  useEffect(() => {
    if (!onCatalogCountsChange) return;
    const counts: Record<string, number> = {};
    for (const item of realItems) {
      counts[item.serverName] = (counts[item.serverName] || 0) + 1;
    }
    onCatalogCountsChange(counts);
  }, [realItems, onCatalogCountsChange]);

  const heroItems = useMemo(() => {
    if (!dashboardMode) return [];
    const verified = realItems.filter((i) => loadedIds.has(i.id));
    const pool = verified.length >= 3 ? verified : realItems;
    const fresh = pool.filter((i) => i.isNew);
    return (fresh.length > 0 ? fresh : pool).slice(0, 6);
  }, [dashboardMode, realItems, loadedIds]);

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
      category: MediaCatalogCategory | 'Trending' | 'ShowtimeNew';
      items: MediaCatalogItem[];
    }[] = [];

    // Dedicated featured slide box for New Releases from Showtime BD when present
    const showtimeNewItems = serverFiltered
      .filter((i) => /showtime/i.test(i.serverName))
      .sort((a, b) => {
        const newDiff = Number(Boolean(b.isNew)) - Number(Boolean(a.isNew));
        if (newDiff !== 0) return newDiff;
        return (b.firstSeenAt || 0) - (a.firstSeenAt || 0);
      })
      .slice(0, 20);

    if (showtimeNewItems.length >= 3 && (selectedServer === 'All' || /showtime/i.test(selectedServer))) {
      rows.push({
        key: 'showtime-new',
        chip: 'Showtime New',
        title: 'New Releases · Showtime BD',
        category: 'ShowtimeNew',
        items: showtimeNewItems,
      });
    }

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
          .slice(0, 20);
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
  }, [serverFiltered, loadedIds, selectedServer]);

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

  // Live movie portals for helpful empty fallback (never vanish silently!)
  const quickMoviePortals = useMemo(
    () =>
      sites
        .filter((s) => s.isActive && (s.category === 'Movies & Series' || s.isPrimary))
        .slice(0, 4),
    [sites]
  );

  // On Home tab only, stay compact when genuinely empty; on FTP Dashboard ALWAYS show sleek state
  if (!dashboardMode && !initialLoading && realItems.length === 0) {
    return null;
  }

  return (
    <section
      className={
        dashboardMode
          ? 'relative rounded-3xl overflow-hidden bg-gradient-to-br from-[#302447]/72 via-[#191B30]/90 to-[#111521]/95 border border-white/[0.12] p-3.5 sm:p-5 lg:p-6 space-y-5 shadow-[0_24px_70px_-28px_rgba(0,0,0,0.92)]'
          : 'space-y-5'
      }
    >
      {/* Subtle Ambient Cinema Radial Glow behind glass shelves (Screenshot 3 feel) */}
      {dashboardMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-16 w-80 h-80 rounded-full bg-violet-500/20 blur-3xl"
        />
      )}
      {dashboardMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/3 -right-20 w-80 h-80 rounded-full bg-amber-400/10 blur-3xl"
        />
      )}

      {/* Animated Featured Hero Spotlight (Compact & Cinematic) */}
      {dashboardMode && activeHero && (
        <div className="relative z-10 rounded-2xl sm:rounded-3xl overflow-hidden border border-white/15 bg-[#121322] min-h-[240px] sm:min-h-[290px] flex items-end shadow-xl">
          <img
            key={activeHero.id}
            src={activeHeroPoster}
            alt={activeHeroTitle}
            referrerPolicy="no-referrer"
            className="fanta-hero-kenburns absolute inset-0 w-full h-full object-cover object-center opacity-50"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0E0D1B]/95 via-[#131225]/78 to-[#131225]/30" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0E0D1B]/95 via-transparent to-transparent" />

          <div className="relative z-10 w-full p-4 sm:p-7 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div key={activeHero.id} className="fanta-hero-fade flex items-end gap-4 max-w-2xl">
              <img
                src={activeHeroPoster}
                alt={activeHeroTitle}
                referrerPolicy="no-referrer"
                className="hidden sm:block w-24 md:w-28 aspect-[2/3] rounded-xl object-cover border border-white/25 shadow-2xl shrink-0"
              />
              <div className="space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-200/90">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#FDBA74]">
                    <Sparkles className="w-3.5 h-3.5" />
                    Trending Now
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{activeHero.category}</span>
                  {activeHero.year && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-lime-400 font-semibold tabular-nums">{activeHero.year}</span>
                    </>
                  )}
                  {activeHero.views && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{activeHero.views}</span>
                    </>
                  )}
                </div>

                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white leading-tight [text-wrap:balance]">
                  {activeHeroTitle}
                </h2>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onPlayDirect
                        ? onPlayDirect({ ...activeHero, title: activeHeroTitle })
                        : setActiveCard({ ...activeHero, title: activeHeroTitle })
                    }
                    className="inline-flex items-center gap-2 h-10 px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white shadow-lg active:scale-[0.98]"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Play Now
                  </button>
                  <button
                    type="button"
                    disabled={downloadingId === activeHero.id}
                    onClick={() => void handleQuickDownload(activeHero)}
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-white/14 hover:bg-white/24 border border-white/15 text-xs font-medium text-white transition-colors disabled:opacity-60"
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
                  className="w-9 h-9 rounded-full bg-white/12 hover:bg-white/22 text-white flex items-center justify-center"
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
                  className="w-9 h-9 rounded-full bg-white/12 hover:bg-white/22 text-white flex items-center justify-center"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Quick Download Bar */}
      {downloadFeedback && (
        <div className="relative z-10 fanta-modal-enter flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-black/55 border border-[#F97316]/40 text-xs text-slate-200">
          <span className="truncate">
            Ready to download: <strong className="text-white">{downloadFeedback.label}</strong>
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

      {/* Category Filter Chips + Search + Refresh */}
      <div className="relative z-10 space-y-2.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll max-w-full pb-0.5">
            <button
              type="button"
              onClick={() => {
                setSelectedCategoryKey('all');
                setViewAllShelf(null);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                selectedCategoryKey === 'all'
                  ? 'bg-[#F97316] text-white shadow-md'
                  : 'bg-white/[0.08] text-slate-200 hover:bg-white/[0.14]'
              }`}
            >
              All{serverFiltered.length > 0 ? ` (${serverFiltered.length})` : ''}
            </button>
            {activeShelves.map((shelf) => (
              <button
                key={shelf.key}
                type="button"
                onClick={() => {
                  setSelectedCategoryKey(shelf.key);
                  setViewAllShelf(null);
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                  selectedCategoryKey === shelf.key
                    ? 'bg-[#F97316] text-white shadow-md'
                    : 'bg-white/[0.08] text-slate-200 hover:bg-white/[0.14]'
                }`}
              >
                {shelf.chip}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {realItems.length > 6 && (
              <div className="relative flex-1 sm:w-52">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={movieQuery}
                  onChange={(e) => setMovieQuery(e.target.value)}
                  placeholder="Search movies..."
                  className="w-full h-9 pl-8 pr-3 rounded-xl bg-white/[0.08] border border-white/15 text-xs text-white placeholder:text-slate-400 focus:border-[#F97316] focus:outline-none"
                />
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setPollAttempts(0);
                void fetchLiveCatalog(true);
              }}
              disabled={syncing}
              title="Refresh movie posters"
              aria-label="Refresh movie posters"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium bg-white/[0.10] hover:bg-white/[0.18] text-white transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{syncing ? 'Syncing...' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {serverTabs.length > 2 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll">
            {serverTabs.map((srv) => (
              <button
                key={srv}
                type="button"
                onClick={() => setSelectedServer(srv)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  selectedServer === srv
                    ? 'border-[#F97316]/70 bg-[#F97316]/20 text-white'
                    : 'border-white/10 bg-white/[0.05] text-slate-300 hover:text-white'
                }`}
              >
                {srv}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Loading Skeleton (5-column Frosted Glass Shelf) */}
      {(initialLoading || (syncing && pollAttempts < 2)) && realItems.length === 0 ? (
        <div className="relative z-10 rounded-2xl sm:rounded-3xl bg-white/[0.06] border border-white/[0.12] p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F97316]" />
            Loading live movie & series posters from your FTP servers...
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div
                key={idx}
                className="aspect-[2/3] w-full rounded-xl bg-white/[0.07] border border-white/10 animate-pulse"
              />
            ))}
          </div>
        </div>
      ) : realItems.length === 0 ? (
        /* Helpful Empty Fallback Card — Never a blank void! */
        <div className="relative z-10 rounded-2xl sm:rounded-3xl bg-white/[0.06] border border-white/[0.12] p-6 sm:p-8 text-center space-y-4">
          <div className="max-w-lg mx-auto space-y-1.5">
            <h3 className="font-display text-lg sm:text-xl font-semibold text-white">
              Movie Shelves Are Syncing
            </h3>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              No live posters were pulled from your connected servers yet. Tap Retry Sync below, or launch your live Discovery FTP movie library directly.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={syncing}
              onClick={() => {
                setPollAttempts(0);
                void fetchLiveCatalog(true);
              }}
              className="inline-flex items-center gap-2 h-10 px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing...' : 'Retry Sync'}
            </button>
            <a
              href="https://movies.discoveryftp.net/m"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-white/12 hover:bg-white/20 border border-white/15 text-xs font-medium text-white transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open Discovery FTP Movies
            </a>
            {quickMoviePortals.map((p) =>
              isSafeHttpUrl(p.url) && p.id !== 'site-discovery' ? (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenPortalModal(p, p.url)}
                  className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
                >
                  {p.name}
                </button>
              ) : null
            )}
          </div>
        </div>
      ) : viewAllShelf ? (
        <div className="relative z-10 rounded-2xl sm:rounded-3xl bg-white/[0.065] border border-white/[0.12] p-4 sm:p-5 space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-white/12 pb-3">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setViewAllShelf(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 text-xs font-medium text-white shrink-0"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F97316]/25 hover:bg-[#F97316]/35 text-xs font-medium text-[#FDBA74] shrink-0"
              >
                <Home className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Top</span>
              </button>
              <h3 className="font-display text-base sm:text-xl font-semibold text-white truncate pl-1">
                {viewAllShelf.title}
              </h3>
            </div>
            <span className="text-xs text-slate-300 tabular-nums shrink-0">
              {viewAllItems.length} titles
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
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
        <div className="relative z-10 rounded-2xl sm:rounded-3xl bg-white/[0.065] border border-white/[0.12] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-lg sm:text-xl font-semibold text-white">
              {visibleShelves[0].title}
            </h3>
            <span className="text-xs text-slate-300 tabular-nums">
              {visibleShelves[0].items.length} titles
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {visibleShelves[0].items.map((item, idx) => (
              <PosterCard
                key={item.id}
                item={item}
                idx={idx}
                eager={idx < 10}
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
        <div className="relative z-10 space-y-5">
          {visibleShelves.map((shelf, shelfIdx) => (
            <GlassShelf
              key={shelf.key}
              title={shelf.title}
              items={shelf.items}
              variant={dashboardMode || shelfIdx === 0 ? 'carousel' : 'grid'}
              isTrending={shelf.category === 'Trending' || shelf.category === 'ShowtimeNew'}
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

      {/* Content Details Bottom-Sheet / Modal */}
      {activeCard && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/84 p-0 sm:p-4"
          onClick={() => setActiveCard(null)}
        >
          <div
            className="fanta-modal-enter w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl bg-[#141724] border border-white/15 shadow-2xl pb-safe"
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
              <div className="absolute inset-0 bg-gradient-to-t from-[#141724] via-black/40 to-transparent" />
              <button
                type="button"
                onClick={() => setActiveCard(null)}
                aria-label="Close details"
                className="absolute top-3 right-3 p-2 rounded-full bg-black/60 text-white hover:bg-black/85 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="absolute bottom-3 left-5 right-5 space-y-1">
                <p className="text-xs font-semibold text-[#FDBA74]">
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
                {activeCard.quality && <span>{activeCard.quality.replace(/\|/g, ' · ')}</span>}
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
                  className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white active:scale-[0.98]"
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
                    className="inline-flex items-center gap-1.5 h-11 px-3 rounded-xl bg-white/5 hover:bg-white/12 text-xs font-medium text-slate-300 hover:text-white transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Browser
                  </a>
                )}
              </div>

              {activeMirrors.length > 1 && (
                <div className="pt-3 border-t border-white/10 space-y-2">
                  <p className="text-xs text-slate-400">Portal Mirrors</p>
                  <div className="flex flex-wrap gap-2">
                    {activeMirrors.map((m, idx) => (
                      <a
                        key={m}
                        href={m}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-[11px] font-mono text-slate-200 transition-colors"
                      >
                        {idx === 0 ? 'Main' : `Mirror ${idx + 1}`} · {getHostnameLabel(m)}
                      </a>
                    ))}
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

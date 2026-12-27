import { Globe, Play, Search, Tv, X } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BdixSite, MediaCatalogItem, TVChannel } from '../types.ts';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  channels: TVChannel[];
  sites: BdixSite[];
  onSelectChannel: (channel: TVChannel) => void;
  onPlayMovie: (item: MediaCatalogItem) => void;
  onOpenSite: (site: BdixSite) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  onClose,
  channels,
  sites,
  onSelectChannel,
  onPlayMovie,
  onOpenSite,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [movies, setMovies] = useState<MediaCatalogItem[]>([]);
  const fetchedMoviesRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 40);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    if (!fetchedMoviesRef.current) {
      fetchedMoviesRef.current = true;
      fetch('/api/catalog/live-items', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { items?: MediaCatalogItem[] } | null) => {
          if (data && Array.isArray(data.items)) {
            setMovies(data.items);
          }
        })
        .catch(() => {
          fetchedMoviesRef.current = false;
        });
    }

    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const q = query.trim().toLowerCase();

  const matchedChannels = useMemo(() => {
    const active = channels.filter((c) => c.isActive);
    if (!q) return active.slice(0, 5);
    return active
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q) ||
          String(c.number).includes(q)
      )
      .slice(0, 6);
  }, [channels, q]);

  const matchedMovies = useMemo(() => {
    if (!q) return movies.slice(0, 4);
    return movies
      .filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.category.toLowerCase().includes(q) ||
          m.serverName.toLowerCase().includes(q) ||
          (m.year || '').includes(q)
      )
      .slice(0, 6);
  }, [movies, q]);

  const matchedSites = useMemo(() => {
    const active = sites.filter((s) => s.isActive && s.category !== 'IPTV Playlist');
    if (!q) return active.filter((s) => s.isPrimary).slice(0, 4);
    return active
      .filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          s.url.toLowerCase().includes(q) ||
          s.tags.some((t) => t.toLowerCase().includes(q))
      )
      .slice(0, 5);
  }, [sites, q]);

  if (!open) return null;

  const totalMatches = matchedChannels.length + matchedMovies.length + matchedSites.length;

  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-start justify-center bg-black/80 px-3 pt-14 sm:pt-20 pb-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="fanta-modal-enter w-full max-w-xl max-h-[80vh] max-h-[80dvh] flex flex-col overflow-hidden rounded-2xl bg-[#111520] border border-white/15 shadow-2xl"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/10 shrink-0">
          <Search className="w-4 h-4 text-[#F97316] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search channels, movies, FTP sites..."
            className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-400 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="p-1 text-slate-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="px-2 py-1 rounded-md bg-white/8 hover:bg-white/14 text-[11px] font-medium text-slate-300"
          >
            Esc
          </button>
        </div>

        <div className="overflow-y-auto overscroll-contain p-3 space-y-4">
          {totalMatches === 0 && (
            <p className="py-10 text-center text-sm text-slate-400">
              No channels, movies, or sites match &ldquo;{query.trim()}&rdquo;.
            </p>
          )}

          {matchedChannels.length > 0 && (
            <div className="space-y-1">
              <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Tv className="w-3 h-3 text-[#F97316]" />
                Channels
              </p>
              {matchedChannels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    onSelectChannel(ch);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl hover:bg-white/8 text-left transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-lg bg-white/6 border border-white/10 flex items-center justify-center text-[11px] font-mono text-slate-300 shrink-0 tabular-nums">
                      {ch.number}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{ch.name}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {ch.category} · {ch.quality}
                      </p>
                    </div>
                  </div>
                  <Play className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
                </button>
              ))}
            </div>
          )}

          {matchedMovies.length > 0 && (
            <div className="space-y-1">
              <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Play className="w-3 h-3 text-[#F97316]" />
                Movies
              </p>
              {matchedMovies.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onPlayMovie(m);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl hover:bg-white/8 text-left transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {m.posterUrl ? (
                      <img
                        src={m.posterUrl}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                        className="w-8 h-11 rounded-md object-cover bg-white/5 shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-11 rounded-md bg-white/6 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{m.title}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {m.serverName}
                        {m.year ? ` · ${m.year}` : ''}
                        {m.category ? ` · ${m.category}` : ''}
                      </p>
                    </div>
                  </div>
                  <Play className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
                </button>
              ))}
            </div>
          )}

          {matchedSites.length > 0 && (
            <div className="space-y-1">
              <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Globe className="w-3 h-3 text-[#F97316]" />
                FTP Sites
              </p>
              {matchedSites.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    onOpenSite(s);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl hover:bg-white/8 text-left transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">{s.name}</p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {s.category} · {s.isp}
                    </p>
                  </div>
                  <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

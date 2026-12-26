import Hls from 'hls.js';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BdixSite, MediaCatalogItem } from '../types.ts';
import { getHostnameLabel, isSafeHttpUrl } from '../utils/networkProbe.ts';

interface ResolvedMediaSource {
  url: string;
  label: string;
  format: string;
  kind: 'video' | 'hls' | 'download';
  size?: string;
  isBrowserFriendly: boolean;
}

interface ResolvedMediaPayload {
  ok: boolean;
  pageUrl: string;
  title?: string;
  posterUrl?: string;
  size?: string;
  sources: ResolvedMediaSource[];
  downloadUrl?: string;
  trailerEmbedUrl?: string;
  blockedEmbed?: boolean;
  note?: string;
}

interface MediaPlayerModalProps {
  item: MediaCatalogItem | null;
  site?: BdixSite | null;
  onClose: () => void;
  onOpenPortalFallback?: (site: BdixSite, initialUrl?: string) => void;
}

type AspectFit = 'contain' | 'cover' | 'fill';
const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = s < 10 ? `0${s}` : `${s}`;
  if (h > 0) return `${h}:${m < 10 ? `0${m}` : m}:${ss}`;
  return `${m}:${ss}`;
}

function isDirectVideoFile(rawUrl: string): boolean {
  return /\.(mp4|m4v|webm|mkv|m3u8|avi|mov)(\?|$|#)/i.test(rawUrl);
}

function buildVlcIntentUrl(videoUrl: string): string {
  try {
    const parsed = new URL(videoUrl);
    const scheme = parsed.protocol.replace(':', '');
    if (scheme !== 'http' && scheme !== 'https') return videoUrl;
    const isAndroid = typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
    if (!isAndroid) return videoUrl;
    const withoutScheme = videoUrl.slice(scheme.length + 3);
    return `intent://${withoutScheme}#Intent;scheme=${scheme};type=video/*;package=org.videolan.vlc;S.browser_fallback_url=${encodeURIComponent(
      videoUrl
    )};end`;
  } catch {
    return videoUrl;
  }
}

export const MediaPlayerModal: React.FC<MediaPlayerModalProps> = ({
  item,
  site,
  onClose,
  onOpenPortalFallback,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [resolved, setResolved] = useState<ResolvedMediaPayload | null>(null);
  const [selectedSourceIdx, setSelectedSourceIdx] = useState(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [aspectFit, setAspectFit] = useState<AspectFit>('contain');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCssLandscape, setIsCssLandscape] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const sources = useMemo(() => resolved?.sources || [], [resolved]);
  const activeSource = sources[selectedSourceIdx] || sources[0] || null;

  const downloadUrl = useMemo(() => {
    const candidate = activeSource?.url || resolved?.downloadUrl || item?.downloadUrl || '';
    return candidate && isSafeHttpUrl(candidate) ? candidate : '';
  }, [activeSource, resolved, item]);

  const vlcUrl = useMemo(() => {
    const target = activeSource?.url || downloadUrl;
    return target ? buildVlcIntentUrl(target) : '';
  }, [activeSource, downloadUrl]);

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      const v = videoRef.current;
      if (v && !v.paused && !v.ended) {
        setControlsVisible(false);
      }
    }, 2800);
  }, []);

  // Resolve direct playable video & download links on open
  useEffect(() => {
    if (!item) {
      setResolved(null);
      setPlaybackError(null);
      setSelectedSourceIdx(0);
      setIsCssLandscape(false);
      return;
    }

    let cancelled = false;
    setPlaybackError(null);
    setSelectedSourceIdx(0);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    setIsCssLandscape(false);
    setControlsVisible(true);

    const directCandidate =
      (item.downloadUrl && isSafeHttpUrl(item.downloadUrl) && isDirectVideoFile(item.downloadUrl)
        ? item.downloadUrl
        : '') ||
      (isSafeHttpUrl(item.url) && isDirectVideoFile(item.url) ? item.url : '');

    if (directCandidate) {
      const extMatch = directCandidate.match(/\.(mp4|m4v|webm|mkv|m3u8|avi|mov)(\?|$|#)/i);
      const fmt = extMatch ? extMatch[1].toUpperCase() : 'MP4';
      setResolved({
        ok: true,
        pageUrl: item.url,
        title: item.title,
        posterUrl: item.posterUrl,
        sources: [
          {
            url: directCandidate,
            label: `${item.quality ? `${item.quality} · ` : ''}${fmt}`,
            format: fmt,
            kind: fmt === 'M3U8' ? 'hls' : 'video',
            isBrowserFriendly: fmt === 'MP4' || fmt === 'M4V' || fmt === 'WEBM' || fmt === 'M3U8',
          },
        ],
        downloadUrl: directCandidate,
      });
      setLoading(false);
      return;
    }

    setLoading(true);
    setResolved(null);
    fetch(`/api/catalog/resolve-media?url=${encodeURIComponent(item.url)}`, {
      cache: 'no-store',
    })
      .then((r) => r.json())
      .then((data: ResolvedMediaPayload) => {
        if (cancelled) return;
        setResolved(data);
        setSelectedSourceIdx(0);
      })
      .catch(() => {
        if (cancelled) return;
        setResolved({
          ok: false,
          pageUrl: item.url,
          sources: [],
          downloadUrl: item.url,
          note: 'Could not extract a direct video link right now. Use Download or Open Portal below.',
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item]);

  // Attach video source (HLS.js or native HTML5 video)
  useEffect(() => {
    const video = videoRef.current;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (!item || !video || !activeSource || !isSafeHttpUrl(activeSource.url)) {
      return;
    }

    setPlaybackError(null);
    setIsBuffering(true);
    setCurrentTime(0);
    setDuration(0);

    const srcUrl = activeSource.url;
    const isHls = activeSource.kind === 'hls' || /\.m3u8(\?|$|#)/i.test(srcUrl);

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
      });
      hlsRef.current = hls;
      hls.loadSource(srcUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setIsBuffering(false);
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) {
          setIsBuffering(false);
          setPlaybackError(
            'Browser could not stream this source directly. Try Download or Open in VLC.'
          );
        }
      });
      return () => {
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
      };
    }

    video.src = srcUrl;
    video.load();
    video.play().catch(() => {
      // Autoplay blocked or codec unsupported — user can tap Play or Open in VLC
      setIsBuffering(false);
    });
  }, [item, activeSource]);

  // Apply playback rate
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = SPEEDS[speedIdx];
    }
  }, [speedIdx]);

  // Fullscreen & orientation lock synchronization
  useEffect(() => {
    const onFsChange = () => {
      const fsEl = document.fullscreenElement || (document as unknown as { webkitFullscreenElement?: Element }).webkitFullscreenElement;
      const nowFs = Boolean(fsEl);
      setIsFullscreen(nowFs);
      if (nowFs) {
        setAspectFit('cover');
      } else {
        setAspectFit('contain');
        try {
          const orient = screen.orientation as ScreenOrientation & { unlock?: () => void };
          orient?.unlock?.();
        } catch {
          // ignore
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  // Body scroll lock & Escape handler
  useEffect(() => {
    if (!item) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        if (isCssLandscape) setIsCssLandscape(false);
        else onClose();
      } else if (e.key === ' ' && activeSource) {
        e.preventDefault();
        const v = videoRef.current;
        if (v) {
          if (v.paused) v.play().catch(() => {});
          else v.pause();
        }
        wakeControls();
      } else if (e.key === 'ArrowRight' && activeSource) {
        e.preventDefault();
        const v = videoRef.current;
        if (v && Number.isFinite(v.duration)) {
          v.currentTime = Math.min(v.duration, v.currentTime + 10);
          wakeControls();
        }
      } else if (e.key === 'ArrowLeft' && activeSource) {
        e.preventDefault();
        const v = videoRef.current;
        if (v) {
          v.currentTime = Math.max(0, v.currentTime - 10);
          wakeControls();
        }
      } else if ((e.key === 'm' || e.key === 'M') && activeSource) {
        const v = videoRef.current;
        if (v) {
          v.muted = !v.muted;
          setIsMuted(v.muted);
          wakeControls();
        }
      } else if ((e.key === 'f' || e.key === 'F') && activeSource) {
        e.preventDefault();
        const vp = viewportRef.current;
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else if (vp?.requestFullscreen) {
          vp.requestFullscreen().catch(() => setIsCssLandscape((v) => !v));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [item, onClose, isCssLandscape, activeSource, wakeControls]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v || !activeSource) return;
    if (v.paused || v.ended) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
    wakeControls();
  };

  const skipBy = (delta: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta));
    wakeControls();
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
    wakeControls();
  };

  const cycleAspect = () => {
    setAspectFit((prev) => (prev === 'contain' ? 'cover' : prev === 'cover' ? 'fill' : 'contain'));
    wakeControls();
  };

  const toggleFullscreen = async () => {
    const vp = viewportRef.current;
    const video = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!vp) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    try {
      if (vp.requestFullscreen) {
        await vp.requestFullscreen();
        const orient = screen.orientation as ScreenOrientation & {
          lock?: (mode: string) => Promise<void>;
        };
        await orient?.lock?.('landscape').catch(() => {});
      } else if (video?.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      } else {
        setIsCssLandscape((v) => !v);
      }
    } catch {
      setIsCssLandscape((v) => !v);
    }
    wakeControls();
  };

  const handleCopy = () => {
    const target = activeSource?.url || downloadUrl || item?.url || '';
    if (!target) return;
    navigator.clipboard?.writeText(target).catch(() => {});
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 1600);
  };

  if (!item) return null;

  const isExpanded = isFullscreen || isCssLandscape;
  const aspectLabel = aspectFit === 'cover' ? 'Full' : aspectFit === 'fill' ? 'Stretch' : 'Fit';
  const fitClass =
    aspectFit === 'cover'
      ? 'object-cover'
      : aspectFit === 'fill'
        ? 'object-fill'
        : 'object-contain';

  const cssRotateStyle: React.CSSProperties | undefined = isCssLandscape
    ? {
        position: 'fixed',
        top: '50%',
        left: '50%',
        width: '100dvh',
        height: '100vw',
        transform: 'translate(-50%, -50%) rotate(90deg)',
        zIndex: 80,
      }
    : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/92 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="fanta-modal-enter w-full max-w-4xl max-h-[96dvh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl bg-[#0D1118] border border-white/12 shadow-2xl pb-safe"
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/8 bg-[#0A0E14]">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-[#F97316] truncate">
              {item.serverName} · {item.category}
              {item.year ? ` · ${item.year}` : ''}
            </p>
            <h2 className="font-display text-sm sm:text-base font-semibold text-white truncate">
              {resolved?.title || item.title}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {downloadUrl && (
              <a
                href={downloadUrl}
                download
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Download</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close player"
              className="w-9 h-9 rounded-lg bg-white/8 hover:bg-white/16 text-slate-200 flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Video Viewport */}
        <div
          ref={viewportRef}
          style={cssRotateStyle}
          onMouseMove={wakeControls}
          onClick={activeSource && !playbackError ? wakeControls : undefined}
          onDoubleClick={(e) => {
            if (!activeSource || playbackError) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = (e.clientX - rect.left) / rect.width;
            if (relX < 0.35) skipBy(-10);
            else if (relX > 0.65) skipBy(10);
            else void toggleFullscreen();
          }}
          className={`fanta-fullscreen-viewport relative w-full bg-black overflow-hidden select-none ${
            isExpanded ? '' : 'aspect-video'
          }`}
        >
          {/* Loading State */}
          {loading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080B10] px-6 text-center">
              <div className="flex items-end gap-1 h-7" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span
                    key={i}
                    style={{ animationDelay: `${i * 0.12}s` }}
                    className="fanta-signal-bar w-1.5 h-full rounded-full bg-[#F97316]"
                  />
                ))}
              </div>
              <p className="text-sm font-medium text-white">Finding direct stream & download link...</p>
              <p className="text-xs text-slate-400">{getHostnameLabel(item.url)}</p>
            </div>
          )}

          {/* Direct Video Player */}
          {!loading && activeSource && (
            <>
              <video
                ref={videoRef}
                playsInline
                preload="metadata"
                poster={item.posterUrl || resolved?.posterUrl}
                onPlay={() => {
                  setIsPlaying(true);
                  setIsBuffering(false);
                  wakeControls();
                }}
                onPause={() => {
                  setIsPlaying(false);
                  setControlsVisible(true);
                }}
                onWaiting={() => setIsBuffering(true)}
                onCanPlay={() => setIsBuffering(false)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onDurationChange={(e) => setDuration(e.currentTarget.duration || 0)}
                onError={() => {
                  setIsBuffering(false);
                  const isMkv = activeSource.format === 'MKV' || activeSource.format === 'AVI';
                  setPlaybackError(
                    isMkv
                      ? 'This MKV file uses a video or audio codec your browser cannot play inline. Tap Download or Open in VLC to watch smoothly in full HD.'
                      : 'Could not play this file directly in the browser. Try Download or Open in VLC.'
                  );
                }}
                className={`w-full h-full ${fitClass}`}
              />

              {/* Subtle Buffering Spinner */}
              {isBuffering && !playbackError && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/30 pointer-events-none">
                  <div className="flex items-end gap-1 h-7" aria-hidden="true">
                    {[0, 1, 2, 3].map((i) => (
                      <span
                        key={i}
                        style={{ animationDelay: `${i * 0.14}s` }}
                        className="fanta-signal-bar w-1.5 h-full rounded-full bg-[#F97316]"
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Minimal Touch-Friendly Overlay Controls */}
              {!playbackError && (
                <div
                  className={`absolute inset-x-0 bottom-0 p-3 sm:p-4 bg-gradient-to-t from-black/82 via-black/35 to-transparent transition-opacity duration-200 ${
                    controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Seek Timeline */}
                  <div className="flex items-center gap-2.5 mb-2">
                    <span className="text-[11px] font-mono text-white/90 tabular-nums w-11 text-right shrink-0">
                      {formatTime(currentTime)}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={duration > 0 ? duration : 100}
                      step={0.5}
                      value={Math.min(currentTime, duration > 0 ? duration : 100)}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (videoRef.current) videoRef.current.currentTime = next;
                        setCurrentTime(next);
                        wakeControls();
                      }}
                      aria-label="Seek video"
                      className="flex-1 h-1.5 accent-[#F97316] cursor-pointer"
                    />
                    <span className="text-[11px] font-mono text-white/75 tabular-nums w-11 shrink-0">
                      {formatTime(duration)}
                    </span>
                  </div>

                  {/* Single Compact Control Row */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 sm:gap-2">
                      <button
                        type="button"
                        onClick={() => skipBy(-10)}
                        aria-label="Back 10 seconds"
                        className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={togglePlay}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                        className="w-10 h-10 rounded-full bg-[#F97316] hover:bg-[#EA580C] text-white flex items-center justify-center shadow-lg"
                      >
                        {isPlaying ? (
                          <Pause className="w-4 h-4 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => skipBy(10)}
                        aria-label="Forward 10 seconds"
                        className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                      >
                        <RotateCw className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={toggleMute}
                        aria-label={isMuted ? 'Unmute' : 'Mute'}
                        className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                      >
                        {isMuted ? (
                          <VolumeX className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
                        className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-mono text-white tabular-nums"
                      >
                        {SPEEDS[speedIdx]}x
                      </button>
                      <button
                        type="button"
                        onClick={cycleAspect}
                        className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-medium text-white"
                      >
                        {aspectLabel}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsCssLandscape((v) => !v)}
                        title="Rotate landscape"
                        aria-label="Rotate landscape"
                        className="sm:hidden w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        aria-label={isExpanded ? 'Exit fullscreen' : 'Fullscreen'}
                        className="w-9 h-9 rounded-lg bg-white/14 hover:bg-white/24 text-white flex items-center justify-center"
                      >
                        {isExpanded ? (
                          <Minimize2 className="w-4 h-4" />
                        ) : (
                          <Maximize2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Friendly Direct-Download / VLC Fallback (Zero sad-page icons!) */}
          {!loading && (!activeSource || playbackError) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-5 sm:p-8 text-center bg-gradient-to-b from-[#0E131D] to-[#080B10] gap-4">
              <div className="w-12 h-12 rounded-2xl bg-[#F97316]/15 border border-[#F97316]/35 flex items-center justify-center">
                <AlertCircle className="w-6 h-6 text-[#F97316]" />
              </div>
              <div className="max-w-md space-y-1.5">
                <h3 className="font-display text-base sm:text-lg font-semibold text-white">
                  {playbackError
                    ? 'Ready in VLC or Direct Download'
                    : resolved?.blockedEmbed
                      ? 'Direct Link Ready'
                      : 'Open Movie Source'}
                </h3>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  {playbackError ||
                    resolved?.note ||
                    'Tap below to download directly or open this movie in VLC or your browser.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {vlcUrl && activeSource && (
                  <a
                    href={vlcUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white transition-colors"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Play in VLC
                  </a>
                )}
                {downloadUrl && (
                  <a
                    href={downloadUrl}
                    download
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-2 h-10 px-4 rounded-xl text-xs font-semibold transition-colors ${
                      vlcUrl && activeSource
                        ? 'bg-white/12 hover:bg-white/20 text-white'
                        : 'bg-[#F97316] hover:bg-[#EA580C] text-white'
                    }`}
                  >
                    <Download className="w-4 h-4" />
                    Download Movie
                  </a>
                )}
                {isSafeHttpUrl(item.url) && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-white/8 hover:bg-white/16 text-xs font-medium text-slate-200 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in Browser
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Details, Source Switcher & Direct Actions */}
        <div className="p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
            <div className="flex flex-wrap items-center gap-2">
              {item.quality && (
                <span className="text-slate-100 font-medium">
                  {item.quality.replace(/\|/g, ' · ')}
                </span>
              )}
              {resolved?.size && <span>· {resolved.size}</span>}
              {!resolved?.size && item.views && <span>· {item.views}</span>}
              {item.language && <span>· {item.language}</span>}
              <span className="font-mono">· {getHostnameLabel(activeSource?.url || item.url)}</span>
            </div>
            {activeSource && !activeSource.isBrowserFriendly && (
              <span className="text-amber-300 font-medium">
                {activeSource.format} · Best in VLC / Download
              </span>
            )}
          </div>

          {sources.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {sources.map((src, idx) => (
                <button
                  key={src.url}
                  type="button"
                  onClick={() => {
                    setSelectedSourceIdx(idx);
                    setPlaybackError(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                    idx === selectedSourceIdx
                      ? 'border-[#F97316] bg-[#F97316]/18 text-white'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:text-white'
                  }`}
                >
                  Source {idx + 1} · {src.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {downloadUrl && (
              <a
                href={downloadUrl}
                download
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white transition-colors"
              >
                <Download className="w-4 h-4" />
                Download Direct
              </a>
            )}
            {vlcUrl && (
              <a
                href={vlcUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-white/10 hover:bg-white/16 text-xs font-medium text-white transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Open in VLC
              </a>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
            >
              {copiedUrl ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedUrl ? 'Copied' : 'Copy Link'}
            </button>
            {site && onOpenPortalFallback && !resolved?.blockedEmbed && (
              <button
                type="button"
                onClick={() => {
                  const targetUrl = item.url;
                  onClose();
                  onOpenPortalFallback(site, targetUrl);
                }}
                className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-white/5 hover:bg-white/12 text-xs font-medium text-slate-300 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Portal Page
              </button>
            )}
            {isSafeHttpUrl(item.url) && (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-white/5 hover:bg-white/12 text-xs font-medium text-slate-400 hover:text-white transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Browser
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

import Hls from 'hls.js';
import {
  AlertCircle,
  Download,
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
import { createPortal } from 'react-dom';
import type { BdixSite, MediaCatalogItem } from '../types.ts';
import { getHostnameLabel, isPrivateOrBdixIp, isSafeHttpUrl } from '../utils/networkProbe.ts';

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

type StreamMode = 'direct' | 'proxy' | 'transcode';

function toStreamProxyUrl(rawUrl: string, download = false): string {
  return `/api/catalog/stream?url=${encodeURIComponent(rawUrl)}${download ? '&download=1' : ''}`;
}

function toTranscodeUrl(rawUrl: string, startSec = 0): string {
  const offset = Number.isFinite(startSec) && startSec > 0 ? Math.floor(startSec) : 0;
  return `/api/catalog/stream?url=${encodeURIComponent(rawUrl)}&transcode=1${offset > 0 ? `&t=${offset}` : ''}`;
}

function isAviFormat(rawUrl: string): boolean {
  return /\.avi(\?|$|#)/i.test(rawUrl);
}

const PREFER_PROXY_KEY = 'fanta-prefer-proxy-private';

function getInitialStreamMode(rawUrl: string): StreamMode {
  if (isAviFormat(rawUrl)) return 'transcode';
  if (typeof window !== 'undefined') {
    if (window.location.protocol === 'https:' && rawUrl.startsWith('http://')) {
      return 'proxy';
    }
    try {
      if (isPrivateOrBdixIp(rawUrl) && window.sessionStorage.getItem(PREFER_PROXY_KEY) === '1') {
        return 'proxy';
      }
    } catch {
      // ignore storage errors
    }
  }
  return 'direct';
}

export const MediaPlayerModal: React.FC<MediaPlayerModalProps> = ({
  item,
  onClose,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const skipByRef = useRef<(delta: number) => void>(() => {});

  const [loading, setLoading] = useState(false);
  const [resolved, setResolved] = useState<ResolvedMediaPayload | null>(null);
  const [selectedSourceIdx, setSelectedSourceIdx] = useState(0);
  const [streamMode, setStreamMode] = useState<StreamMode>('direct');
  const [transcodeOffsetSec, setTranscodeOffsetSec] = useState(0);
  const [probedDurationSec, setProbedDurationSec] = useState(0);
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

  const sources = useMemo(() => resolved?.sources || [], [resolved]);
  const activeSource = sources[selectedSourceIdx] || sources[0] || null;
  const effectiveDuration = duration > 0 && Number.isFinite(duration) ? duration : probedDurationSec;

  const activePlaybackUrl = useMemo(() => {
    if (!activeSource || !isSafeHttpUrl(activeSource.url)) return '';
    if (streamMode === 'transcode') return toTranscodeUrl(activeSource.url, transcodeOffsetSec);
    if (streamMode === 'proxy') return toStreamProxyUrl(activeSource.url, false);
    return activeSource.url;
  }, [activeSource, streamMode, transcodeOffsetSec]);

  const directDownloadHref = useMemo(() => {
    const candidate = activeSource?.url || resolved?.downloadUrl || item?.downloadUrl || '';
    return candidate && isSafeHttpUrl(candidate) ? candidate : '';
  }, [activeSource, resolved, item]);

  const proxyDownloadHref = useMemo(() => {
    if (!directDownloadHref) return '';
    return toStreamProxyUrl(directDownloadHref, true);
  }, [directDownloadHref]);

  // Never send a phone on 4G straight to a private 10.x / 172.16-31.x / 192.168.x IP
  const safeDownloadHref = useMemo(() => {
    if (!directDownloadHref) return '';
    const isMixed =
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      directDownloadHref.startsWith('http://');
    if (streamMode !== 'direct' || isPrivateOrBdixIp(directDownloadHref) || isMixed) {
      return proxyDownloadHref;
    }
    return directDownloadHref;
  }, [directDownloadHref, proxyDownloadHref, streamMode]);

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

  // Resolve real playable video link immediately (zero server roundtrip if already known!)
  useEffect(() => {
    if (!item) {
      setResolved(null);
      setPlaybackError(null);
      setSelectedSourceIdx(0);
      setStreamMode('direct');
      setTranscodeOffsetSec(0);
      setProbedDurationSec(0);
      setIsCssLandscape(false);
      return;
    }

    let cancelled = false;
    setPlaybackError(null);
    setSelectedSourceIdx(0);
    setStreamMode('direct');
    setTranscodeOffsetSec(0);
    setProbedDurationSec(0);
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
            label: `${item.quality ? `${item.quality.replace(/\|/g, ' · ')} · ` : ''}${fmt}`,
            format: fmt,
            kind: fmt === 'M3U8' ? 'hls' : 'video',
            isBrowserFriendly: fmt === 'MP4' || fmt === 'M4V' || fmt === 'WEBM' || fmt === 'M3U8',
          },
        ],
        downloadUrl: directCandidate,
      });
      setStreamMode(getInitialStreamMode(directCandidate));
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
        const firstSrc = data.sources?.[0]?.url;
        if (firstSrc) {
          setStreamMode(getInitialStreamMode(firstSrc));
        }
      })
      .catch(() => {
        if (cancelled) return;
        setResolved({
          ok: false,
          pageUrl: item.url,
          sources: [],
          downloadUrl: item.downloadUrl || item.url,
          note: 'Stream link could not be loaded right now. Use Download below or try again.',
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item]);

  // Fetch real media duration when live-transcoding so the seek bar stays accurate
  useEffect(() => {
    if (!item || !activeSource || streamMode !== 'transcode' || !isSafeHttpUrl(activeSource.url)) {
      return;
    }
    let cancelled = false;
    fetch(`/api/catalog/stream-info?url=${encodeURIComponent(activeSource.url)}`, {
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { durationSec?: number } | null) => {
        if (!cancelled && data?.durationSec && data.durationSec > 0) {
          setProbedDurationSec(data.durationSec);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [item, activeSource, streamMode]);

  // Attach video source (HLS.js or native HTML5 video — Direct -> Range Proxy -> Live FFmpeg MP4)
  useEffect(() => {
    const video = videoRef.current;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (!item || !video || !activeSource || !activePlaybackUrl) {
      return;
    }

    setPlaybackError(null);
    setIsBuffering(true);
    if (streamMode !== 'transcode') {
      setCurrentTime(0);
      setDuration(0);
    }

    const isHls = activeSource.kind === 'hls' || /\.m3u8(\?|$|#)/i.test(activeSource.url);

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
      });
      hlsRef.current = hls;
      hls.loadSource(activePlaybackUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setIsBuffering(false);
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) {
          if (streamMode === 'direct') {
            if (isPrivateOrBdixIp(activeSource.url)) {
              try {
                window.sessionStorage.setItem(PREFER_PROXY_KEY, '1');
              } catch {
                // ignore
              }
            }
            setStreamMode('proxy');
            return;
          }
          setIsBuffering(false);
          setPlaybackError('This stream could not play on this network right now.');
          window.dispatchEvent(new CustomEvent('fanta:media-unplayable', { detail: item.id }));
        }
      });
      return () => {
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
      };
    }

    video.src = activePlaybackUrl;
    video.load();
    video.play().catch(() => {
      setIsBuffering(false);
    });
  }, [item, activeSource, activePlaybackUrl, streamMode]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = SPEEDS[speedIdx];
    }
  }, [speedIdx]);

  useEffect(() => {
    const onFsChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as unknown as { webkitFullscreenElement?: Element }).webkitFullscreenElement;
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
        skipByRef.current(10);
      } else if (e.key === 'ArrowLeft' && activeSource) {
        e.preventDefault();
        skipByRef.current(-10);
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
    if (playbackError) {
      setPlaybackError(null);
      setTranscodeOffsetSec(0);
      setStreamMode(isAviFormat(activeSource.url) ? 'transcode' : 'direct');
      v.load();
    }
    if (v.paused || v.ended) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
    wakeControls();
  };

  const seekToTime = (nextRaw: number) => {
    const maxDur = effectiveDuration > 0 ? effectiveDuration : 0;
    const target = Math.max(0, maxDur > 0 ? Math.min(maxDur, nextRaw) : nextRaw);
    if (streamMode === 'transcode') {
      setTranscodeOffsetSec(Math.floor(target));
      setCurrentTime(target);
      setIsBuffering(true);
    } else if (videoRef.current) {
      videoRef.current.currentTime = target;
      setCurrentTime(target);
    }
    wakeControls();
  };

  const skipBy = (delta: number) => {
    if (effectiveDuration <= 0 && streamMode !== 'transcode') {
      const v = videoRef.current;
      if (!v || !Number.isFinite(v.duration)) return;
      seekToTime(v.currentTime + delta);
      return;
    }
    seekToTime(currentTime + delta);
  };
  skipByRef.current = skipBy;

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

  const cleanQuality = item.quality ? item.quality.replace(/\|/g, ' · ') : '';

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/92 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="fanta-modal-enter w-full max-w-4xl max-h-[95dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-[#0D1118] border border-white/12 shadow-2xl pb-safe"
      >
        {/* Minimal Header: Title + Download + Close */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/8 bg-[#0A0E14] shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-[#F97316] truncate">
              {item.serverName}
              {item.year ? ` · ${item.year}` : ''}
              {cleanQuality ? ` · ${cleanQuality}` : ''}
            </p>
            <h2 className="font-display text-sm sm:text-base font-semibold text-white truncate">
              {resolved?.title || item.title}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {safeDownloadHref && (
              <a
                href={safeDownloadHref}
                download
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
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

        {/* Built-In HTML5 / HLS Video Player Viewport */}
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
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#080B10]">
              <div className="flex items-end gap-1 h-7" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span
                    key={i}
                    style={{ animationDelay: `${i * 0.12}s` }}
                    className="fanta-signal-bar w-1.5 h-full rounded-full bg-[#F97316]"
                  />
                ))}
              </div>
            </div>
          )}

          {!loading && activeSource && (
            <>
              <video
                ref={videoRef}
                playsInline
                preload="auto"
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
                onTimeUpdate={(e) => {
                  const raw = e.currentTarget.currentTime || 0;
                  setCurrentTime(streamMode === 'transcode' ? transcodeOffsetSec + raw : raw);
                }}
                onDurationChange={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) setDuration(d);
                }}
                onError={() => {
                  // 3-step real fallback: Direct -> Range Proxy -> Live FFmpeg MP4 remux/transcode
                  if (activeSource && isSafeHttpUrl(activeSource.url)) {
                    if (streamMode === 'direct') {
                      if (isPrivateOrBdixIp(activeSource.url)) {
                        try {
                          window.sessionStorage.setItem(PREFER_PROXY_KEY, '1');
                        } catch {
                          // ignore
                        }
                      }
                      setStreamMode('proxy');
                      setIsBuffering(true);
                      return;
                    }
                    if (streamMode === 'proxy' && activeSource.kind !== 'hls') {
                      setTranscodeOffsetSec(0);
                      setStreamMode('transcode');
                      setIsBuffering(true);
                      return;
                    }
                  }
                  setIsBuffering(false);
                  setPlaybackError(
                    activeSource.format === 'MKV' || activeSource.format === 'AVI'
                      ? 'Could not stream this MKV/AVI video right now. It will be hidden from the list for this session.'
                      : 'This video is unreachable from this network right now.'
                  );
                  if (item) {
                    window.dispatchEvent(new CustomEvent('fanta:media-unplayable', { detail: item.id }));
                  }
                }}
                className={`w-full h-full ${fitClass}`}
              />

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

              {!playbackError && (
                <div
                  className={`absolute inset-x-0 bottom-0 p-3 sm:p-4 bg-gradient-to-t from-black/84 via-black/35 to-transparent transition-opacity duration-200 ${
                    controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-2.5 mb-2">
                    <span className="text-[11px] font-mono text-white/90 tabular-nums w-11 text-right shrink-0">
                      {formatTime(currentTime)}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={effectiveDuration > 0 ? effectiveDuration : 100}
                      step={0.5}
                      value={Math.min(currentTime, effectiveDuration > 0 ? effectiveDuration : 100)}
                      onChange={(e) => seekToTime(Number(e.target.value))}
                      aria-label="Seek video"
                      className="flex-1 h-1.5 accent-[#F97316] cursor-pointer"
                    />
                    <span className="text-[11px] font-mono text-white/75 tabular-nums w-11 shrink-0">
                      {formatTime(effectiveDuration)}
                    </span>
                  </div>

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

          {/* Clean Play/Download Fallback — ZERO external VLC/Browser spam */}
          {!loading && (!activeSource || playbackError) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-5 sm:p-8 text-center bg-gradient-to-b from-[#0E131D] to-[#080B10] gap-4">
              <div className="w-12 h-12 rounded-2xl bg-[#F97316]/15 border border-[#F97316]/35 flex items-center justify-center">
                <AlertCircle className="w-6 h-6 text-[#F97316]" />
              </div>
              <p className="max-w-md text-xs sm:text-sm text-slate-200 leading-relaxed">
                {playbackError || resolved?.note || 'Tap Download below to save this movie directly.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {activeSource && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlaybackError(null);
                      setTranscodeOffsetSec(0);
                      setStreamMode(getInitialStreamMode(activeSource.url));
                      videoRef.current?.load();
                      videoRef.current?.play().catch(() => {});
                    }}
                    className="inline-flex items-center gap-2 h-10 px-5 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white transition-colors"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Retry Play
                  </button>
                )}
                {directDownloadHref && (
                  <a
                    href={proxyDownloadHref}
                    download
                    className="inline-flex items-center gap-2 h-10 px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    Download
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Minimal Footer: Play & Download ONLY */}
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-[#0A0E14] border-t border-white/8 shrink-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums min-w-0">
            {cleanQuality && <span className="text-slate-100 font-medium">{cleanQuality}</span>}
            {(resolved?.size || item.views) && <span>· {resolved?.size || item.views}</span>}
            {activeSource && (
              <span className="font-mono text-slate-500 truncate max-w-[180px]">
                · {getHostnameLabel(activeSource.url)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {sources.length > 1 &&
              sources.map((src, idx) => (
                <button
                  key={src.url}
                  type="button"
                  onClick={() => {
                    setSelectedSourceIdx(idx);
                    setTranscodeOffsetSec(0);
                    setProbedDurationSec(0);
                    setStreamMode(isAviFormat(src.url) ? 'transcode' : 'direct');
                    setPlaybackError(null);
                  }}
                  className={`h-9 px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                    idx === selectedSourceIdx
                      ? 'border-[#F97316] bg-[#F97316]/18 text-white'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:text-white'
                  }`}
                >
                  {src.format}
                </button>
              ))}
            <button
              type="button"
              onClick={togglePlay}
              disabled={!activeSource}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white transition-colors disabled:opacity-40"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            {safeDownloadHref && (
              <a
                href={safeDownloadHref}
                download
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-semibold text-white transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </a>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

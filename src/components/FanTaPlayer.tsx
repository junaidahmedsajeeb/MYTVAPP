import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Heart,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerMode, ReachabilityResult, TVChannel, ZoomMode } from '../types.ts';
import { isSafeHttpUrl } from '../utils/networkProbe.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

// Silence internal mpegts.js console error dumps (offline streams are handled cleanly in UI)
if (typeof window !== 'undefined' && mpegts.LoggingControl) {
  mpegts.LoggingControl.enableAll = false;
  mpegts.LoggingControl.enableError = false;
  mpegts.LoggingControl.enableWarn = false;
  mpegts.LoggingControl.enableInfo = false;
  mpegts.LoggingControl.enableDebug = false;
  mpegts.LoggingControl.enableVerbose = false;
}

interface FanTaPlayerProps {
  channel: TVChannel | null;
  reachability?: ReachabilityResult;
  mode: PlayerMode;
  onModeChange: (mode: PlayerMode) => void;
  onPrevChannel: () => void;
  onNextChannel: () => void;
  isFavorite: boolean;
  onToggleFavorite: (id: string) => void;
  defaultZoom?: 'fit' | 'cover' | 'zoom125' | 'zoom150';
  onStreamErrorReport?: (url: string) => void;
  onStreamLatencyReport?: (url: string, latencyMs: number) => void;
  onAutoNextOffline?: (failedChannelId: string) => void;
  isSuspended?: boolean;
}

const ZOOM_OPTIONS: { id: ZoomMode; label: string }[] = [
  { id: 'cover', label: 'Full' },
  { id: '16:9', label: 'Stretch' },
  { id: 'fit', label: 'Fit' },
  { id: '4:3', label: '4:3' },
  { id: 'zoom125', label: '1.25×' },
  { id: 'zoom150', label: '1.5×' },
];

const SPEEDS = [0.5, 1, 1.25, 1.5, 2];

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return 'LIVE';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const FanTaPlayer: React.FC<FanTaPlayerProps> = ({
  channel,
  reachability,
  mode,
  onModeChange,
  onPrevChannel,
  onNextChannel,
  isFavorite,
  onToggleFavorite,
  defaultZoom = 'fit',
  onStreamErrorReport,
  onStreamLatencyReport,
  onAutoNextOffline,
  isSuspended = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const orientationLockedRef = useRef(false);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<mpegts.Player | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const autoNextTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const streamLoadStartRef = useRef<number>(0);
  const reportedLatencyUrlRef = useRef<string | null>(null);
  const reachabilityStatusRef = useRef(reachability?.status);
  const reachabilityAutoOffRef = useRef(Boolean(reachability?.autoOff));
  const reachabilitySourceRef = useRef(reachability?.source);
  const onStreamErrorReportRef = useRef(onStreamErrorReport);
  const onStreamLatencyReportRef = useRef(onStreamLatencyReport);
  const onAutoNextOfflineRef = useRef(onAutoNextOffline);
  const showFeedbackRef = useRef<(label: string) => void>(() => {});
  const snapshotSentRef = useRef<Set<string>>(new Set());
  const snapshotTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastTapRef = useRef<{ side: 'left' | 'right'; time: number } | null>(null);

  useEffect(() => {
    reachabilityStatusRef.current = reachability?.status;
    reachabilityAutoOffRef.current = Boolean(reachability?.autoOff);
    reachabilitySourceRef.current = reachability?.source;
  }, [reachability?.status, reachability?.autoOff, reachability?.source]);

  useEffect(() => {
    onStreamErrorReportRef.current = onStreamErrorReport;
    onStreamLatencyReportRef.current = onStreamLatencyReport;
    onAutoNextOfflineRef.current = onAutoNextOffline;
  }, [onStreamErrorReport, onStreamLatencyReport, onAutoNextOffline]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [usedBackup, setUsedBackup] = useState(false);
  const [usedProxy, setUsedProxy] = useState(false);
  const [overrideStreamUrl, setOverrideStreamUrl] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const triedUrlsRef = useRef<Set<string>>(new Set());
  const smartResolveInFlightRef = useRef(false);
  const activeChannelIdRef = useRef<string | null>(channel?.id || null);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isLive, setIsLive] = useState(false);
  const [zoomMode, setZoomMode] = useState<ZoomMode>(defaultZoom);
  const [fsZoomOverride, setFsZoomOverride] = useState<ZoomMode | null>(null);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [swipeFeedback, setSwipeFeedback] = useState<string | null>(null);
  const [iframeKey, setIframeKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [forceLandscape, setForceLandscape] = useState(false);
  const [isPortraitViewport, setIsPortraitViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const [useNativeControls, setUseNativeControls] = useState(false);
  const [isScrolledMobile, setIsScrolledMobile] = useState(false);
  const wasPlayingBeforeSuspendRef = useRef(false);
  const proxyOriginsRef = useRef<Set<string>>(
    (() => {
      const s = new Set<string>();
      if (typeof window !== 'undefined') {
        try {
          const raw = window.sessionStorage.getItem('fanta-proxy-origins');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              for (const item of parsed) {
                if (typeof item === 'string' && item) s.add(item);
              }
            }
          }
        } catch {
          // ignore storage errors
        }
      }
      return s;
    })()
  );

  // Collapse inline metadata row on small phones while scrolling down so movies/channels get more room
  useEffect(() => {
    if (mode !== 'inline') {
      setIsScrolledMobile(false);
      return;
    }
    const onScroll = () => {
      setIsScrolledMobile(window.scrollY > 110);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [mode]);

  const activeUrl =
    overrideStreamUrl && isSafeHttpUrl(overrideStreamUrl)
      ? overrideStreamUrl
      : channel && usedBackup && channel.backupUrl && isSafeHttpUrl(channel.backupUrl)
        ? channel.backupUrl
        : channel?.streamUrl || '';

  const isEmbed = channel?.kind === 'embed';

  // Auto-pause Live TV audio whenever an inside-app portal/movie modal opens
  useEffect(() => {
    const v = videoRef.current;
    if (!v || isEmbed) return;
    if (isSuspended) {
      wasPlayingBeforeSuspendRef.current = !v.paused;
      v.pause();
      setIsPlaying(false);
    } else if (wasPlayingBeforeSuspendRef.current) {
      wasPlayingBeforeSuspendRef.current = false;
      v.play()
        .then(() => setIsPlaying(true))
        .catch(() => {});
    }
  }, [isSuspended, isEmbed]);
  const safeActiveUrl = isSafeHttpUrl(activeUrl) ? activeUrl : '';
  const activeOrigin = (() => {
    if (!safeActiveUrl) return '';
    try {
      return new URL(safeActiveUrl).origin;
    } catch {
      return '';
    }
  })();
  const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';
  // On HTTP origins (like http://172.10.10.30:3000), try direct playback first
  // and silently switch to /api/tv/proxy if CORS or network blocks it.
  // Once an origin requires relay, remember it for the session so channel switches start instantly with zero stutter.
  const needsHttpsProxy = isHttpsPage && safeActiveUrl.startsWith('http://');
  const originPrefersProxy = Boolean(activeOrigin) && proxyOriginsRef.current.has(activeOrigin);
  const shouldUseProxy = !isEmbed && Boolean(safeActiveUrl) && (usedProxy || needsHttpsProxy || originPrefersProxy);
  const effectivePlayUrl = shouldUseProxy
    ? `/api/tv/proxy?url=${encodeURIComponent(safeActiveUrl)}`
    : safeActiveUrl;
  const isMixedContentBlocked = isHttpsPage && safeActiveUrl.startsWith('http://') && !shouldUseProxy;

  const showControlsTemporarily = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (isPlaying && !isEmbed) {
        setControlsVisible(false);
      }
    }, 2400);
  }, [isPlaying, isEmbed]);

  const showFeedback = useCallback((label: string) => {
    setSwipeFeedback(label);
    window.setTimeout(() => {
      setSwipeFeedback((cur) => (cur === label ? null : cur));
    }, 950);
  }, []);

  useEffect(() => {
    showFeedbackRef.current = showFeedback;
  }, [showFeedback]);

  // Reset state on channel switch
  useEffect(() => {
    activeChannelIdRef.current = channel?.id || null;
    smartResolveInFlightRef.current = false;
    triedUrlsRef.current.clear();
    if (autoNextTimerRef.current) {
      window.clearTimeout(autoNextTimerRef.current);
      autoNextTimerRef.current = null;
    }
    setErrorMsg(null);
    setUsedBackup(false);
    setUsedProxy(false);
    setOverrideStreamUrl(null);
    setRetryNonce(0);
    setCurrentTime(0);
    setDuration(0);
    setIsLive(false);
    setControlsVisible(true);
    setIframeKey((k) => k + 1);
  }, [channel?.id]);

  // Attach HLS / MPEG-TS / direct video stream with instant offline detection & auto-skip
  useEffect(() => {
    const video = videoRef.current;
    if (!channel || isEmbed || mode === 'hidden' || !video || !safeActiveUrl) {
      return;
    }

    const cleanupPlayers = () => {
      if (stallTimerRef.current) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
      if (autoNextTimerRef.current) {
        window.clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
      if (snapshotTimerRef.current) {
        window.clearTimeout(snapshotTimerRef.current);
        snapshotTimerRef.current = null;
      }
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (mpegtsRef.current) {
        try {
          mpegtsRef.current.pause();
          mpegtsRef.current.unload();
          mpegtsRef.current.detachMediaElement();
          mpegtsRef.current.destroy();
        } catch {
          // ignore
        }
        mpegtsRef.current = null;
      }
    };
    cleanupPlayers();

    // Skip doomed auto-load ONLY when the browser itself already failed or the server confirmed
    // multiple consecutive failures (autoOff) on an HTTPS/proxied page. On plain HTTP LAN pages,
    // still try direct browser playback once in case the browser has BDIX peering (e.g. 172.16.18.18).
    const confirmedOffline =
      reachabilityStatusRef.current === 'unreachable' &&
      (reachabilitySourceRef.current === 'browser' ||
        (reachabilityAutoOffRef.current && isHttpsPage));
    if (confirmedOffline && retryNonce === 0 && !usedBackup && !usedProxy && !overrideStreamUrl) {
      setIsBuffering(true);
      setIsPlaying(false);
      setErrorMsg(null);
      triedUrlsRef.current.add(safeActiveUrl);
      if (!smartResolveInFlightRef.current) {
        smartResolveInFlightRef.current = true;
        const excludeCsv = Array.from(triedUrlsRef.current).join(',');
        fetch(
          `/api/channels/smart-resolve?id=${encodeURIComponent(channel.id)}&exclude=${encodeURIComponent(excludeCsv)}`,
          { cache: 'no-store' }
        )
          .then((r) => (r.ok ? r.json() : null))
          .then(
            (data: { found?: boolean; url?: string; channelName?: string } | null) => {
              smartResolveInFlightRef.current = false;
              if (activeChannelIdRef.current !== channel.id) return;
              if (data?.found && data.url && isSafeHttpUrl(data.url) && !triedUrlsRef.current.has(data.url)) {
                setUsedProxy(false);
                setOverrideStreamUrl(data.url);
                setErrorMsg(null);
                return;
              }
              setIsBuffering(false);
              setErrorMsg('Channel is currently offline or unreachable on this network.');
              if (onAutoNextOfflineRef.current) {
                autoNextTimerRef.current = window.setTimeout(() => {
                  onAutoNextOfflineRef.current?.(channel.id);
                }, 400);
              }
            }
          )
          .catch(() => {
            smartResolveInFlightRef.current = false;
            if (activeChannelIdRef.current !== channel.id) return;
            setIsBuffering(false);
            setErrorMsg('Channel is currently offline or unreachable on this network.');
            if (onAutoNextOfflineRef.current) {
              autoNextTimerRef.current = window.setTimeout(() => {
                onAutoNextOfflineRef.current?.(channel.id);
              }, 400);
            }
          });
      }
      return cleanupPlayers;
    }

    setErrorMsg(null);
    setIsBuffering(true);
    let handledFailure = false;
    let startedPlaying = false;
    streamLoadStartRef.current = performance.now();
    reportedLatencyUrlRef.current = null;

    const captureAndSaveSnapshot = () => {
      if (snapshotSentRef.current.has(channel.id)) return;
      if (!video || video.videoWidth < 80 || video.videoHeight < 60 || video.paused) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 180;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, 320, 180);
        const imageDataUrl = canvas.toDataURL('image/jpeg', 0.72);
        if (!imageDataUrl.startsWith('data:image/jpeg;base64,')) return;
        snapshotSentRef.current.add(channel.id);
        void fetch(`/api/tv/snapshot/${encodeURIComponent(channel.id)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageDataUrl }),
        }).catch(() => {});
      } catch {
        // Cross-origin canvas taint — ignore quietly
      }
    };

    const reportActualLatency = () => {
      if (reportedLatencyUrlRef.current === safeActiveUrl || streamLoadStartRef.current <= 0) return;
      if (!video || video.videoWidth <= 0 || video.readyState < 2) return;
      reportedLatencyUrlRef.current = safeActiveUrl;
      const ms = Math.max(1, Math.round(performance.now() - streamLoadStartRef.current));
      onStreamLatencyReportRef.current?.(safeActiveUrl, ms);
    };

    const onRealPlaybackStarted = () => {
      if (stallTimerRef.current) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
      startedPlaying = true;
      setIsPlaying(true);
      setIsBuffering(false);
      setSwipeFeedback(null);
      reportActualLatency();
      if (!snapshotSentRef.current.has(channel.id) && !snapshotTimerRef.current) {
        snapshotTimerRef.current = window.setTimeout(() => {
          snapshotTimerRef.current = null;
          captureAndSaveSnapshot();
        }, 1800);
      }
    };

    video.addEventListener('playing', onRealPlaybackStarted, { once: true });

    // Frozen/black-screen watchdog: if video plays with 0x0 frames or frozen time for 10s, try fallback/skip
    let lastCheckedTime = -1;
    let stuckTicks = 0;
    const stuckWatch = window.setInterval(() => {
      if (!video || video.paused || handledFailure) return;
      const noFrames = video.videoWidth === 0 || video.readyState < 2;
      const frozenTime = lastCheckedTime >= 0 && Math.abs(video.currentTime - lastCheckedTime) < 0.05;
      lastCheckedTime = video.currentTime;
      if (noFrames || frozenTime) {
        stuckTicks += 1;
        if (noFrames && startedPlaying) setIsBuffering(true);
        if (stuckTicks >= 4) {
          handleFatalFailure('Channel stalled or has no video signal right now.', true);
        }
      } else {
        stuckTicks = 0;
        reportActualLatency();
      }
    }, 2500);

    const tryAutoplay = () => {
      video
        .play()
        .then(() => {
          setIsPlaying(true);
        })
        .catch(() => {
          // Retry muted autoplay so online live TV starts immediately under browser policies
          video.muted = true;
          setIsMuted(true);
          video
            .play()
            .then(() => setIsPlaying(true))
            .catch(() => setIsPlaying(false));
        });
    };

    const isSameOriginBackup = (() => {
      if (!channel.backupUrl || !isSafeHttpUrl(channel.backupUrl)) return false;
      try {
        return new URL(channel.backupUrl).origin === new URL(safeActiveUrl).origin;
      } catch {
        return false;
      }
    })();

    const handleFatalFailure = (reason: string, isNetworkUnreachable = false) => {
      if (handledFailure) return;
      handledFailure = true;
      if (stallTimerRef.current) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
      if (!shouldUseProxy && !needsHttpsProxy) {
        if (activeOrigin) {
          proxyOriginsRef.current.add(activeOrigin);
          try {
            window.sessionStorage.setItem(
              'fanta-proxy-origins',
              JSON.stringify(Array.from(proxyOriginsRef.current).slice(-24))
            );
          } catch {
            // ignore storage errors
          }
        }
        setUsedProxy(true);
        return;
      }

      // Mark this exact stream URL as failed for this channel session
      triedUrlsRef.current.add(safeActiveUrl);

      const finishOffline = () => {
        if (activeChannelIdRef.current !== channel.id) return;
        setIsBuffering(false);
        setIsPlaying(false);
        setErrorMsg(reason);
        onStreamErrorReportRef.current?.(safeActiveUrl);
        if (onAutoNextOfflineRef.current) {
          autoNextTimerRef.current = window.setTimeout(() => {
            onAutoNextOfflineRef.current?.(channel.id);
          }, 850);
        }
      };

      // Ask backend smart failover engine for ANY verified working backup stream of this SAME channel
      // (e.g. if T-Sports drops mid-match, switch smoothly to another working T-Sports stream!)
      if (!smartResolveInFlightRef.current) {
        smartResolveInFlightRef.current = true;
        const excludeCsv = Array.from(triedUrlsRef.current).join(',');
        fetch(
          `/api/channels/smart-resolve?id=${encodeURIComponent(channel.id)}&exclude=${encodeURIComponent(excludeCsv)}`,
          { cache: 'no-store' }
        )
          .then((r) => (r.ok ? r.json() : null))
          .then(
            (
              data: {
                found?: boolean;
                url?: string;
                channelName?: string;
                sourceName?: string;
              } | null
            ) => {
              smartResolveInFlightRef.current = false;
              if (activeChannelIdRef.current !== channel.id) return;
              if (data?.found && data.url && isSafeHttpUrl(data.url) && !triedUrlsRef.current.has(data.url)) {
                setUsedProxy(false);
                setOverrideStreamUrl(data.url);
                setErrorMsg(null);
                return;
              }
              if (
                !usedBackup &&
                channel.backupUrl &&
                isSafeHttpUrl(channel.backupUrl) &&
                !triedUrlsRef.current.has(channel.backupUrl) &&
                !(isNetworkUnreachable && isSameOriginBackup)
              ) {
                setUsedBackup(true);
                setUsedProxy(false);
                return;
              }
              finishOffline();
            }
          )
          .catch(() => {
            smartResolveInFlightRef.current = false;
            if (activeChannelIdRef.current !== channel.id) return;
            if (
              !usedBackup &&
              channel.backupUrl &&
              isSafeHttpUrl(channel.backupUrl) &&
              !triedUrlsRef.current.has(channel.backupUrl) &&
              !(isNetworkUnreachable && isSameOriginBackup)
            ) {
              setUsedBackup(true);
              setUsedProxy(false);
              return;
            }
            finishOffline();
          });
        return;
      }

      finishOffline();
    };

    // Generous startup guard: only trigger if no manifest/frame arrives within 14s
    stallTimerRef.current = window.setTimeout(() => {
      if (!startedPlaying) {
        handleFatalFailure('Channel did not respond in time (offline or unreachable).', true);
      }
    }, 14000);

    const lowerRaw = safeActiveUrl.toLowerCase();
    const isRawMpegTs =
      lowerRaw.includes('/mpegts') ||
      lowerRaw.endsWith('.ts') ||
      lowerRaw.includes('.ts?') ||
      (channel.sourceName !== 'STC Flussonic' && /:\d+\/[^/]+\/[^/]+\/\d+$/.test(lowerRaw));
    const looksLikeHls = lowerRaw.includes('.m3u8') || (channel.kind === 'hls' && !isRawMpegTs);

    if (isRawMpegTs && mpegts.isSupported()) {
      const player = mpegts.createPlayer(
        { type: 'mpegts', isLive: true, url: effectivePlayUrl },
        {
          enableWorker: false,
          lazyLoad: false,
          stashInitialSize: 256 * 1024,
          liveBufferLatencyChasing: true,
          liveBufferLatencyMaxLatency: 5.5,
          liveBufferLatencyMinRemain: 3.0,
        }
      );
      mpegtsRef.current = player;
      player.attachMediaElement(video);
      player.on(mpegts.Events.ERROR, (_errType, _errDetail, info) => {
        const code = Number((info as { code?: number } | undefined)?.code || 0);
        handleFatalFailure(
          code >= 500
            ? 'Stream server is offline or unreachable right now.'
            : 'MPEG-TS stream is offline or unreachable.',
          code === 502 || code === 504 || code === 0
        );
      });
      video.addEventListener('canplay', tryAutoplay, { once: true });
      try {
        player.load();
      } catch {
        handleFatalFailure('MPEG-TS stream failed to start.', true);
      }
    } else if (looksLikeHls && Hls.isSupported()) {
      // Optimized HD Live TV configuration:
      // - lowLatencyMode: false prevents micro-stuttering on BD/ISP routes
      // - abrEwmaDefaultEstimate: 3 Mbps launches crisp HD immediately
      // - 3-segment live sync cushion + 28s forward buffer eliminates mid-match loading
      // - capLevelToPlayerSize avoids wasting bandwidth on oversized streams on small phones
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startLevel: -1,
        capLevelToPlayerSize: true,
        abrEwmaDefaultEstimate: 3_000_000,
        abrBandWidthFactor: 0.85,
        abrBandWidthUpFactor: 0.7,
        backBufferLength: 20,
        maxBufferLength: 28,
        maxMaxBufferLength: 56,
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 2,
        nudgeOffset: 0.15,
        nudgeMaxRetry: 6,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 8,
        startFragPrefetch: true,
        manifestLoadingTimeOut: 10000,
        manifestLoadingMaxRetry: 4,
        manifestLoadingRetryDelay: 400,
        levelLoadingTimeOut: 10000,
        levelLoadingMaxRetry: 4,
        fragLoadingTimeOut: 14000,
        fragLoadingMaxRetry: 4,
        fragLoadingRetryDelay: 350,
      });
      hlsRef.current = hls;
      hls.attachMedia(video);

      let mediaRecoveryAttempts = 0;
      let netRecoveryAttempts = 0;

      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        hls.loadSource(effectivePlayUrl);
      });

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (stallTimerRef.current) {
          window.clearTimeout(stallTimerRef.current);
          stallTimerRef.current = null;
        }
        tryAutoplay();
      });

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        mediaRecoveryAttempts = 0;
        netRecoveryAttempts = 0;
        setIsBuffering(false);
        if (stallTimerRef.current) {
          window.clearTimeout(stallTimerRef.current);
          stallTimerRef.current = null;
        }
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR: {
              const httpCode = Number(data.response?.code || 0);
              // Retry once silently on transient packet loss when already playing
              if (startedPlaying && netRecoveryAttempts < 2 && (httpCode === 0 || httpCode >= 500)) {
                netRecoveryAttempts += 1;
                hls.startLoad();
                return;
              }
              const detail =
                httpCode === 0
                  ? 'Stream is currently unavailable on this network.'
                  : `Stream is currently unavailable (${httpCode}).`;
              handleFatalFailure(
                detail,
                httpCode === 0 || httpCode === 502 || httpCode === 504
              );
              break;
            }
            case Hls.ErrorTypes.MEDIA_ERROR:
              mediaRecoveryAttempts += 1;
              if (mediaRecoveryAttempts === 1) {
                hls.recoverMediaError();
              } else if (mediaRecoveryAttempts === 2) {
                hls.swapAudioCodec();
                hls.recoverMediaError();
              } else {
                hls.destroy();
                handleFatalFailure('Stream format could not be decoded smoothly.');
              }
              break;
            default:
              hls.destroy();
              handleFatalFailure('Playback format is unsupported or stream is offline.');
              break;
          }
        }
      });
    } else {
      video.src = effectivePlayUrl;
      video.addEventListener('canplay', tryAutoplay, { once: true });
      video.addEventListener(
        'error',
        () => {
          handleFatalFailure('Stream is offline or unreachable.', true);
        },
        { once: true }
      );
      video
        .play()
        .then(() => {
          setIsPlaying(true);
        })
        .catch(() => {
          video.muted = true;
          setIsMuted(true);
          video.play().catch(() => {});
        });
    }

    return () => {
      window.clearInterval(stuckWatch);
      video.removeEventListener('playing', onRealPlaybackStarted);
      cleanupPlayers();
    };
  }, [
    channel?.id,
    channel?.kind,
    channel?.backupUrl,
    channel?.sourceName,
    isEmbed,
    mode,
    safeActiveUrl,
    effectivePlayUrl,
    usedBackup,
    usedProxy,
    retryNonce,
    needsHttpsProxy,
    shouldUseProxy,
    activeOrigin,
  ]);

  // Configure Media Session API for background playback & lockscreen controls on Android/iOS/Desktop
  useEffect(() => {
    if (!channel || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: channel.name,
        artist: `${channel.category} · ${channel.sourceName}`,
        album: 'FanTa Live',
      });
      navigator.mediaSession.setActionHandler('play', () => {
        videoRef.current?.play().catch(() => {});
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        videoRef.current?.pause();
      });
      navigator.mediaSession.setActionHandler('previoustrack', onPrevChannel);
      navigator.mediaSession.setActionHandler('nexttrack', onNextChannel);
      navigator.mediaSession.setActionHandler('seekbackward', () => seekBy(-10));
      navigator.mediaSession.setActionHandler('seekforward', () => seekBy(10));
    } catch {
      // Ignore on unsupported webviews
    }
  }, [channel, onPrevChannel, onNextChannel]);

  const lockLandscape = useCallback(async () => {
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientation && typeof orientation.lock === 'function') {
        await orientation.lock('landscape');
        orientationLockedRef.current = true;
        setForceLandscape(false);
        return true;
      }
    } catch {
      // Blocked on HTTP LAN / desktop / OS rotation-lock; caller may offer CSS rotate fallback
    }
    return false;
  }, []);

  const unlockOrientation = useCallback(() => {
    try {
      if (orientationLockedRef.current) {
        const orientation = screen.orientation as ScreenOrientation & {
          unlock?: () => void;
        };
        orientation?.unlock?.();
        orientationLockedRef.current = false;
      }
    } catch {
      // Ignore on unsupported webviews
    }
  }, []);

  // Track viewport portrait/landscape orientation for mobile rotate affordance
  useEffect(() => {
    const updateOrientation = () => {
      setIsPortraitViewport(window.innerHeight > window.innerWidth);
    };
    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
    };
  }, []);

  // Track native fullscreen changes (standard + WebKit + iOS Safari video fullscreen)
  useEffect(() => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      msFullscreenElement?: Element | null;
    };
    const onFsChange = () => {
      const active = Boolean(
        doc.fullscreenElement || doc.webkitFullscreenElement || doc.msFullscreenElement
      );
      setIsFullscreen(active);
      if (active) {
        void lockLandscape();
      } else {
        unlockOrientation();
        setForceLandscape(false);
      }
    };
    const onIosFsBegin = () => setIsFullscreen(true);
    const onIosFsEnd = () => {
      setIsFullscreen(false);
      unlockOrientation();
      setForceLandscape(false);
    };

    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    const videoEl = videoRef.current;
    videoEl?.addEventListener('webkitbeginfullscreen', onIosFsBegin);
    videoEl?.addEventListener('webkitendfullscreen', onIosFsEnd);

    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      videoEl?.removeEventListener('webkitbeginfullscreen', onIosFsBegin);
      videoEl?.removeEventListener('webkitendfullscreen', onIosFsEnd);
    };
  }, [channel?.id, lockLandscape, unlockOrientation]);

  // Handle Escape key & orientation lock lifecycle in Max fallback mode
  useEffect(() => {
    if (mode === 'max') {
      void lockLandscape();
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          unlockOrientation();
          setForceLandscape(false);
          onModeChange('inline');
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
      };
    }
    if (!isFullscreen) {
      unlockOrientation();
      setForceLandscape(false);
    }
    return undefined;
  }, [mode, isFullscreen, lockLandscape, unlockOrientation, onModeChange]);

  // Ensure orientation lock is always released when player unmounts
  useEffect(() => {
    return () => {
      unlockOrientation();
    };
  }, [unlockOrientation]);

  const togglePlayPause = () => {
    const v = videoRef.current;
    if (!v || isEmbed) return;
    if (v.paused) {
      v.play()
        .then(() => {
          setIsPlaying(true);
          showFeedback('Play');
        })
        .catch(() => {});
    } else {
      v.pause();
      setIsPlaying(false);
      showFeedback('Pause');
    }
    showControlsTemporarily();
  };

  const seekBy = (delta: number) => {
    const v = videoRef.current;
    if (!v || isEmbed || !Number.isFinite(v.duration) || v.duration <= 0) return;
    v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta));
    showFeedback(delta > 0 ? `+${delta}s` : `${delta}s`);
    showControlsTemporarily();
  };

  const handleSeekBar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = videoRef.current;
    if (!v) return;
    const target = Number(e.target.value);
    v.currentTime = target;
    setCurrentTime(target);
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    const nextMuted = !v.muted;
    v.muted = nextMuted;
    setIsMuted(nextMuted);
    showFeedback(nextMuted ? 'Muted' : 'Sound on');
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setVolume(val);
    if (videoRef.current) {
      videoRef.current.volume = val;
      videoRef.current.muted = val === 0;
    }
    setIsMuted(val === 0);
  };

  const cycleZoom = () => {
    const activeZoom = isExpanded ? fsZoomOverride ?? 'cover' : zoomMode;
    const idx = ZOOM_OPTIONS.findIndex((z) => z.id === activeZoom);
    const next = ZOOM_OPTIONS[(idx + 1) % ZOOM_OPTIONS.length];
    if (isExpanded) {
      setFsZoomOverride(next.id);
    } else {
      setZoomMode(next.id);
    }
    showFeedback(`View: ${next.label}`);
  };

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(nextIdx);
    const rate = SPEEDS[nextIdx];
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
    showFeedback(`Speed ${rate}×`);
  };

  const toggleNativePiP = async () => {
    const v = videoRef.current;
    if (!v || isEmbed) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if ('requestPictureInPicture' in v) {
        await v.requestPictureInPicture();
      } else {
        onModeChange('mini');
      }
    } catch {
      onModeChange('mini');
    }
  };

  const toggleFullscreen = async () => {
    const target = viewportRef.current || containerRef.current;
    const videoEl = videoRef.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
      webkitExitFullscreen?: () => void;
      webkitDisplayingFullscreen?: boolean;
    }) | null;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
      msFullscreenElement?: Element | null;
      msExitFullscreen?: () => Promise<void> | void;
    };
    const fsTarget = target as (HTMLDivElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
      msRequestFullscreen?: () => Promise<void> | void;
    }) | null;

    const currentlyFs = Boolean(
      doc.fullscreenElement ||
        doc.webkitFullscreenElement ||
        doc.msFullscreenElement ||
        videoEl?.webkitDisplayingFullscreen
    );

    if (currentlyFs) {
      try {
        if (doc.fullscreenElement) {
          await doc.exitFullscreen();
        } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        } else if (doc.msFullscreenElement && doc.msExitFullscreen) {
          await doc.msExitFullscreen();
        } else if (videoEl?.webkitDisplayingFullscreen && videoEl.webkitExitFullscreen) {
          videoEl.webkitExitFullscreen();
        }
      } catch {
        // Ignore exit errors
      }
      unlockOrientation();
      setForceLandscape(false);
      return;
    }

    if (mode === 'max') {
      unlockOrientation();
      setForceLandscape(false);
      onModeChange('inline');
      return;
    }

    // Try native fullscreen on the media viewport first (triggers Android WebView landscape rotation + immersive UI)
    try {
      if (fsTarget?.requestFullscreen) {
        try {
          await fsTarget.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        } catch {
          await fsTarget.requestFullscreen();
        }
        await lockLandscape();
        return;
      }
      if (fsTarget?.webkitRequestFullscreen) {
        await fsTarget.webkitRequestFullscreen();
        await lockLandscape();
        return;
      }
      if (fsTarget?.msRequestFullscreen) {
        await fsTarget.msRequestFullscreen();
        await lockLandscape();
        return;
      }
      // iOS Safari fallback (does not support div.requestFullscreen)
      if (!isEmbed && videoEl?.webkitEnterFullscreen) {
        videoEl.webkitEnterFullscreen();
        return;
      }
    } catch {
      // Fall through to full-viewport max theater mode
    }

    onModeChange('max');
    const locked = await lockLandscape();
    // If orientation lock is blocked on a portrait phone (e.g. HTTP LAN), auto-enable CSS landscape? No—keep user in control with Rotate button
    if (!locked && window.innerHeight > window.innerWidth) {
      showFeedback('Tap Rotate for landscape');
    }
  };

  // Touch swipe left/right to switch channels + double-tap seek
  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
    showControlsTemporarily();
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    const end = e.changedTouches[0];
    touchStartRef.current = null;
    if (!start || !end) return;

    const dx = end.clientX - start.x;
    const dy = end.clientY - start.y;
    const elapsed = Date.now() - start.time;

    // Horizontal swipe >= 60px changes channels smoothly
    if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.4 && elapsed < 500) {
      if (dx < 0) {
        onNextChannel();
        showFeedback('Next channel');
      } else {
        onPrevChannel();
        showFeedback('Previous channel');
      }
      return;
    }

    // Double-tap left/right seeks -10s / +10s
    const tapTarget = viewportRef.current || containerRef.current;
    if (!isEmbed && Math.abs(dx) < 16 && Math.abs(dy) < 16 && tapTarget) {
      const rect = tapTarget.getBoundingClientRect();
      const side = end.clientX - rect.left < rect.width / 2 ? 'left' : 'right';
      const now = Date.now();
      if (lastTapRef.current && lastTapRef.current.side === side && now - lastTapRef.current.time < 300) {
        seekBy(side === 'left' ? -10 : 10);
        lastTapRef.current = null;
      } else {
        lastTapRef.current = { side, time: now };
      }
    }
  };

  if (!channel || mode === 'hidden') return null;

  const isMini = mode === 'mini';
  const isMax = mode === 'max';
  const isExpanded = isMax || isFullscreen;
  const applyCssLandscape = isExpanded && forceLandscape && isPortraitViewport;
  // Default fullscreen to edge-to-edge Cover (zero black bars); allow manual override via Full/Stretch/Fit button
  const effectiveZoom: ZoomMode = isExpanded ? fsZoomOverride ?? 'cover' : zoomMode;

  const videoTransformClass = (() => {
    switch (effectiveZoom) {
      case 'cover':
        return 'object-cover scale-100';
      case '16:9':
        return 'object-fill scale-100';
      case '4:3':
        return 'object-contain scale-x-75';
      case 'zoom125':
        return 'object-contain scale-125';
      case 'zoom150':
        return 'object-contain scale-150';
      default:
        return 'object-contain scale-100';
    }
  })();

  const wrapperClasses = isMini
    ? 'fixed bottom-[72px] right-3 lg:bottom-6 lg:right-6 z-50 w-[280px] sm:w-[340px] rounded-2xl overflow-hidden bg-[#0D1117] border border-white/15 shadow-2xl shadow-black/80'
    : isMax
      ? 'fixed inset-0 w-screen h-screen h-[100dvh] z-[100] bg-black flex flex-col overflow-hidden'
      : 'relative w-full rounded-none sm:rounded-2xl overflow-hidden bg-[#0D1117] border-y sm:border border-white/10';

  const viewportClasses = applyCssLandscape
    ? 'fanta-fullscreen-viewport fixed left-1/2 top-1/2 w-[100vh] w-[100dvh] h-[100vw] -translate-x-1/2 -translate-y-1/2 rotate-90 bg-black overflow-hidden z-[110]'
    : `fanta-fullscreen-viewport relative bg-black overflow-hidden ${
        isExpanded ? 'flex-1 min-h-0 w-full h-full' : 'aspect-video w-full'
      }`;

  return (
    <div
      ref={containerRef}
      className={wrapperClasses}
      onMouseMove={showControlsTemporarily}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Mini Player Top Header */}
      {isMini && (
        <div className="bg-[#0D1117]/95 border-b border-white/10 flex items-center justify-between gap-2 px-3 py-2">
          <div className="min-w-0 flex items-center gap-2">
            <span className="font-mono text-xs text-[#F97316] tabular-nums shrink-0">
              {String(channel.number).padStart(2, '0')}
            </span>
            <span className="text-sm font-medium text-white truncate">{channel.name}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => onModeChange('inline')}
              title="Expand player"
              aria-label="Expand player"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                unlockOrientation();
                setForceLandscape(false);
                onModeChange('hidden');
              }}
              title="Close player"
              aria-label="Close player"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Media Viewport */}
      <div
        ref={viewportRef}
        className={viewportClasses}
      >
        {/* Auto-hiding Fullscreen / Expanded Top Bar (subtle gradient, safe-area inset aware) */}
        {isExpanded && (
          <div
            className={`absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] py-2 sm:py-2.5 bg-gradient-to-b from-black/60 via-black/20 to-transparent transition-opacity duration-200 ${
              controlsVisible || !isPlaying || isEmbed
                ? 'opacity-100'
                : 'opacity-0 pointer-events-none'
            }`}
          >
            <div className="min-w-0 flex items-center gap-2">
              <span className="font-mono text-xs text-[#F97316] tabular-nums shrink-0">
                CH {String(channel.number).padStart(2, '0')}
              </span>
              <span className="text-sm sm:text-base font-medium text-white truncate">
                {channel.name}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={toggleFullscreen}
                title="Exit fullscreen"
                aria-label="Exit fullscreen"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/55 hover:bg-black/80 text-xs font-medium text-white border border-white/15 backdrop-blur-sm transition-colors"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Exit</span>
              </button>
              {isMax && !isFullscreen && (
                <button
                  onClick={() => {
                    unlockOrientation();
                    setForceLandscape(false);
                    onModeChange('hidden');
                  }}
                  title="Close player"
                  aria-label="Close player"
                  className="p-1.5 rounded-lg bg-black/55 hover:bg-black/80 text-slate-200 hover:text-white border border-white/15 backdrop-blur-sm transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}
        {isEmbed ? (
          isMixedContentBlocked ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0B0F14]">
              <div className="max-w-md space-y-3">
                <p className="font-display text-lg font-semibold text-white">{channel.name}</p>
                <p className="text-sm text-slate-300 leading-relaxed">
                  This BDIX portal uses plain HTTP, so modern HTTPS browsers pause embedding it inside a secure frame. Open it directly in your browser or Android TV APK player.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <a
                    href={safeActiveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#F97316] text-white text-sm font-medium hover:bg-[#EA580C] transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Open Portal
                  </a>
                  <button
                    onClick={onNextChannel}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/10 text-white text-sm font-medium hover:bg-white/15 transition-colors"
                  >
                    Next Channel
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <iframe
              key={iframeKey}
              src={safeActiveUrl}
              title={channel.name}
              className="w-full h-full border-0 bg-black"
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
              sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
              referrerPolicy="no-referrer-when-downgrade"
            />
          )
        ) : (
          <video
            ref={videoRef}
            className={`absolute inset-0 w-full h-full transition-transform duration-200 ${videoTransformClass}`}
            autoPlay
            playsInline
            preload="auto"
            controls={useNativeControls}
            onClick={useNativeControls ? undefined : togglePlayPause}
            onPlay={(e) => {
              if (e.currentTarget.readyState >= 2) {
                setIsPlaying(true);
                setIsBuffering(false);
              }
            }}
            onPause={() => setIsPlaying(false)}
            onWaiting={() => setIsBuffering(true)}
            onCanPlay={() => setIsBuffering(false)}
            onPlaying={() => {
              setIsPlaying(true);
              setIsBuffering(false);
              setSwipeFeedback(null);
            }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (!v.paused && v.readyState >= 3) {
                setIsBuffering(false);
              }
              setCurrentTime(v.currentTime);
              if (Number.isFinite(v.duration) && v.duration > 0) {
                setDuration(v.duration);
                setIsLive(false);
              } else {
                setIsLive(true);
              }
            }}
            onError={() => {
              // Let HLS.js / mpegts.js handle their own errors when attached
              if (hlsRef.current || mpegtsRef.current) return;
              if (!usedBackup && channel.backupUrl && isSafeHttpUrl(channel.backupUrl)) {
                setUsedBackup(true);
              } else {
                setIsBuffering(false);
                setIsPlaying(false);
                setErrorMsg(
                  'Unable to play stream on this network. Switch to an Online channel or open directly.'
                );
                onStreamErrorReportRef.current?.(safeActiveUrl);
              }
            }}
          />
        )}

        {/* Quick exit pill so users are never trapped when Native HTML5 controls are enabled */}
        {!isEmbed && useNativeControls && !errorMsg && (
          <button
            type="button"
            onClick={() => setUseNativeControls(false)}
            className="absolute top-3 right-3 z-20 px-3 py-1.5 rounded-lg bg-black/75 hover:bg-black/90 border border-white/15 text-[11px] font-medium text-white backdrop-blur-sm"
          >
            FanTa Controls
          </button>
        )}

        {/* Modern Broadcast Signal Waveform Loader (hidden in native HTML5 controls mode) */}
        {!isEmbed && !useNativeControls && isBuffering && !errorMsg && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#080A0F]/72 backdrop-blur-[2px] gap-4 overflow-hidden">
            <div className="flex items-end gap-1.5 h-10" aria-hidden="true">
              {[0, 120, 240, 160, 40].map((delay, i) => (
                <span
                  key={i}
                  className="fanta-signal-bar w-1.5 rounded-full bg-gradient-to-t from-[#EA580C] via-[#F97316] to-[#FDBA74] shadow-[0_0_12px_rgba(249,115,22,0.55)]"
                  style={{
                    height: i === 2 ? '38px' : i === 1 || i === 3 ? '28px' : '20px',
                    animationDelay: `${delay}ms`,
                  }}
                />
              ))}
            </div>
            <div className="text-center space-y-1 px-4">
              <p className="font-display text-sm sm:text-base font-semibold text-white tracking-tight">
                {channel.name}
              </p>
            </div>
            <div className="w-36 h-0.5 rounded-full bg-white/10 overflow-hidden">
              <div className="fanta-scan-sweep h-full w-1/2 rounded-full bg-gradient-to-r from-transparent via-[#F97316] to-transparent" />
            </div>
          </div>
        )}

        {/* Action feedback toast — never shown while buffering or playing blocking text */}
        {swipeFeedback && !isBuffering && (
          <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 px-3 py-1 rounded-lg bg-black/75 text-white text-xs font-medium border border-white/10 backdrop-blur-sm">
            {swipeFeedback}
          </div>
        )}

        {/* Stream Error State */}
        {!isEmbed && errorMsg && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#090B0E]/95">
            <p className="font-display text-base font-semibold text-white">{channel.name}</p>
            <p className="mt-2 max-w-md text-xs sm:text-sm text-slate-300 leading-relaxed">
              {errorMsg}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                onClick={() => {
                  setErrorMsg(null);
                  setUsedBackup(false);
                  setUsedProxy(false);
                  setRetryNonce((n) => n + 1);
                  setIframeKey((k) => k + 1);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F97316] text-white text-xs font-medium hover:bg-[#EA580C] transition-colors"
              >
                <RotateCw className="w-3.5 h-3.5" />
                Retry
              </button>
              <button
                onClick={onNextChannel}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 text-white text-xs font-medium hover:bg-white/15 transition-colors"
              >
                Next Online
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => {
                  setUseNativeControls(true);
                  setErrorMsg(null);
                  setUsedBackup(false);
                  setUsedProxy(false);
                  setRetryNonce((n) => n + 1);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 text-white text-xs font-medium hover:bg-white/15 transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                Native Player
              </button>
              {safeActiveUrl && (
                <a
                  href={safeActiveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 text-slate-200 text-xs font-medium hover:bg-white/15 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open External
                </a>
              )}
            </div>
          </div>
        )}

        {/* Controls Overlay (clean, non-overlapping row on phones & subtle gradient in fullscreen) */}
        {!isMini && !isEmbed && !useNativeControls && !errorMsg && (
          <div
            className={`absolute inset-x-0 bottom-0 z-30 transition-opacity duration-200 ${
              isExpanded
                ? 'bg-gradient-to-t from-black/75 via-black/30 to-transparent px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-8 pb-[max(0.625rem,env(safe-area-inset-bottom))]'
                : 'bg-gradient-to-t from-black/85 via-black/35 to-transparent px-3 sm:px-4 pt-8 pb-2.5'
            } ${controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
          >
            {/* Seek Timeline (only for seekable VOD files — hidden on live HLS/MPEG-TS TV) */}
            {!isLive && channel.kind === 'video' && duration > 90 && (
              <div className="mb-2 flex items-center gap-2">
                <span className="font-mono text-[11px] text-slate-200 tabular-nums shrink-0">
                  {formatTime(currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={duration}
                  step={0.5}
                  value={Math.min(currentTime, duration)}
                  onChange={handleSeekBar}
                  aria-label="Seek timeline"
                  className="w-full h-1.5 accent-[#F97316] bg-white/25 rounded-full cursor-pointer"
                />
                <span className="font-mono text-[11px] text-slate-300 tabular-nums shrink-0">
                  {formatTime(duration)}
                </span>
              </div>
            )}

            {/* Main Control Row — spacious & zero overlap at 360px */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                <button
                  onClick={onPrevChannel}
                  title="Previous channel"
                  aria-label="Previous channel"
                  className="h-9 w-9 flex items-center justify-center rounded-full text-white/90 hover:text-white hover:bg-white/15 transition-colors shrink-0"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                {!isLive && channel.kind === 'video' && (
                  <button
                    onClick={() => seekBy(-10)}
                    title="Rewind 10 seconds"
                    aria-label="Rewind 10 seconds"
                    className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full text-white/90 hover:text-white hover:bg-white/15 transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={togglePlayPause}
                  title={isPlaying ? 'Pause' : 'Play'}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="h-9 w-9 sm:h-10 sm:w-10 flex items-center justify-center rounded-full bg-white text-black hover:bg-slate-100 transition-colors shrink-0 shadow-md"
                >
                  {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
                </button>
                {!isLive && channel.kind === 'video' && (
                  <button
                    onClick={() => seekBy(10)}
                    title="Forward 10 seconds"
                    aria-label="Forward 10 seconds"
                    className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full text-white/90 hover:text-white hover:bg-white/15 transition-colors"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={onNextChannel}
                  title="Next channel"
                  aria-label="Next channel"
                  className="h-9 w-9 flex items-center justify-center rounded-full text-white/90 hover:text-white hover:bg-white/15 transition-colors shrink-0"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
                <button
                  onClick={toggleMute}
                  title={isMuted ? 'Unmute' : 'Mute'}
                  aria-label={isMuted ? 'Unmute' : 'Mute'}
                  className="h-9 w-9 flex items-center justify-center rounded-full text-white/90 hover:text-white hover:bg-white/15 transition-colors shrink-0"
                >
                  {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  aria-label="Volume"
                  className="hidden sm:block w-16 accent-[#F97316] cursor-pointer"
                />
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={cycleSpeed}
                  title="Playback speed"
                  className="hidden md:inline-flex items-center px-2 h-8 rounded-lg text-xs font-mono text-white/90 hover:text-white hover:bg-white/15 transition-colors whitespace-nowrap"
                >
                  {SPEEDS[speedIdx]}×
                </button>
                {!isExpanded && (
                  <button
                    onClick={() => setUseNativeControls((v) => !v)}
                    title="Switch to native browser player controls"
                    className={`hidden md:inline-flex items-center px-2.5 h-8 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      useNativeControls
                        ? 'bg-[#F97316] text-white'
                        : 'text-white/90 hover:text-white hover:bg-white/15'
                    }`}
                  >
                    Native
                  </button>
                )}
                <button
                  onClick={cycleZoom}
                  title="Full / Stretch / Fit"
                  className={`${
                    isExpanded ? 'inline-flex' : 'hidden sm:inline-flex'
                  } items-center gap-1 px-2 h-8 rounded-lg text-xs font-medium text-white/95 hover:text-white bg-black/30 hover:bg-white/15 transition-colors whitespace-nowrap`}
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                  <span>{ZOOM_OPTIONS.find((z) => z.id === effectiveZoom)?.label}</span>
                </button>
                <button
                  onClick={toggleNativePiP}
                  title="Picture-in-Picture / Background"
                  aria-label="Picture in Picture"
                  className={`${
                    isExpanded ? 'flex' : 'hidden sm:flex'
                  } h-9 w-9 items-center justify-center rounded-full text-white/90 hover:text-white hover:bg-white/15 transition-colors`}
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
                {!isExpanded && (
                  <button
                    onClick={() => onModeChange('mini')}
                    title="In-app mini player"
                    className="hidden sm:inline-flex items-center px-2.5 h-8 rounded-lg text-xs font-medium text-white/90 hover:text-white hover:bg-white/15 transition-colors whitespace-nowrap"
                  >
                    Mini
                  </button>
                )}
                {isExpanded && isPortraitViewport && (
                  <button
                    onClick={() => {
                      setForceLandscape((prev) => {
                        const next = !prev;
                        showFeedback(next ? 'Landscape view' : 'Portrait view');
                        return next;
                      });
                    }}
                    title="Rotate landscape"
                    aria-label="Rotate landscape"
                    className={`h-9 w-9 flex items-center justify-center rounded-full transition-colors ${
                      forceLandscape
                        ? 'bg-[#F97316] text-white'
                        : 'text-white/90 hover:text-white hover:bg-white/15'
                    }`}
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={toggleFullscreen}
                  title={isExpanded ? 'Exit fullscreen' : 'Fullscreen (landscape)'}
                  aria-label={isExpanded ? 'Exit fullscreen' : 'Fullscreen'}
                  className="h-9 w-9 flex items-center justify-center rounded-full text-white hover:bg-white/15 transition-colors shrink-0"
                >
                  {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mini Player quick play/next bar */}
        {isMini && !isEmbed && (
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between px-2.5 py-2 bg-gradient-to-t from-black/90 to-transparent">
            <div className="flex items-center gap-1">
              <button
                onClick={onPrevChannel}
                aria-label="Previous channel"
                className="p-1.5 rounded-lg text-white/90 hover:bg-white/15"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={togglePlayPause}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="p-1.5 rounded-full bg-white text-black hover:bg-slate-100"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              </button>
              <button
                onClick={onNextChannel}
                aria-label="Next channel"
                className="p-1.5 rounded-lg text-white/90 hover:bg-white/15"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <button
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className="p-1.5 rounded-lg text-white/90 hover:bg-white/15"
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
        )}
      </div>

      {/* Inline Metadata & Clean Action Bar */}
      {!isMini && !isExpanded && (
        <div
          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 px-3 sm:px-5 bg-[#0D1017] border-t border-white/[0.06] transition-all duration-200 overflow-hidden ${
            isScrolledMobile
              ? 'max-h-0 py-0 opacity-0 border-t-0 sm:max-h-none sm:py-3.5 sm:opacity-100 sm:border-t'
              : 'max-h-40 py-3 sm:py-3.5 opacity-100'
          }`}
        >
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <h2 className="font-display text-[15px] sm:text-lg font-semibold text-white truncate leading-snug">
                {channel.name}
              </h2>
              <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-slate-400">
                <span className="font-mono text-slate-500 tabular-nums">
                  {String(channel.number).padStart(2, '0')}
                </span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{channel.category}</span>
                {reachability?.status === 'working' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      Live
                    </span>
                  </>
                )}
                {reachability?.status === 'slow' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-400 font-medium">Slow</span>
                  </>
                )}
                {reachability?.status === 'unreachable' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-rose-400 font-medium">Offline</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto">
            <div className="inline-flex items-center rounded-xl bg-white/[0.06] border border-white/[0.06] overflow-hidden shrink-0">
              <button
                onClick={onPrevChannel}
                className="inline-flex items-center gap-1 h-9 px-3 hover:bg-white/10 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="w-px h-4 bg-white/10" aria-hidden="true" />
              <button
                onClick={onNextChannel}
                className="inline-flex items-center gap-1 h-9 px-3 hover:bg-white/10 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <button
              onClick={() => onToggleFavorite(channel.id)}
              title={isFavorite ? 'Remove from saved' : 'Save channel'}
              aria-label={isFavorite ? 'Remove from saved' : 'Save channel'}
              className={`h-9 w-9 flex items-center justify-center rounded-xl border transition-colors shrink-0 ${
                isFavorite
                  ? 'bg-[#F97316]/16 border-[#F97316]/35 text-[#F97316]'
                  : 'bg-white/[0.06] border-white/[0.06] text-slate-300 hover:text-white hover:bg-white/12'
              }`}
            >
              <Heart className={`w-4 h-4 ${isFavorite ? 'fill-current' : ''}`} />
            </button>
            {isEmbed && (
              <button
                onClick={() => onModeChange('max')}
                className="inline-flex items-center gap-1 h-9 px-2.5 rounded-xl bg-white/[0.06] border border-white/[0.06] hover:bg-white/12 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                Max
              </button>
            )}
            {channel.downloadable && safeActiveUrl && (
              <a
                href={safeActiveUrl}
                download
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-xl bg-white/[0.06] border border-white/[0.06] hover:bg-white/12 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Download</span>
              </a>
            )}
            {safeActiveUrl && (
              <a
                href={safeActiveUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open stream URL externally"
                aria-label="Open stream externally"
                className="h-9 w-9 sm:w-auto sm:px-2.5 inline-flex items-center justify-center gap-1 rounded-xl bg-white/[0.06] border border-white/[0.06] hover:bg-white/12 text-xs font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Open</span>
              </a>
            )}
            <div className="ml-auto">
              <PWAInstallButton variant="inline" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

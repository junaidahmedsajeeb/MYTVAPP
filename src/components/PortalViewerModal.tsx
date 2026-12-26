import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Home,
  LayoutGrid,
  RefreshCw,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BdixSite, ReachabilityResult } from '../types.ts';
import { getHostnameLabel, isSafeHttpUrl } from '../utils/networkProbe.ts';

interface PortalViewerModalProps {
  site: BdixSite | null;
  initialUrl?: string;
  reachability?: ReachabilityResult;
  onClose: () => void;
  onGoHome: () => void;
}

export const PortalViewerModal: React.FC<PortalViewerModalProps> = ({
  site,
  initialUrl,
  reachability,
  onClose,
  onGoHome,
}) => {
  const [activeUrl, setActiveUrl] = useState<string>('');
  const [reloadTick, setReloadTick] = useState(0);
  const [copied, setCopied] = useState(false);
  const [frameLoading, setFrameLoading] = useState(true);
  const [showCodecTip, setShowCodecTip] = useState(true);
  const [viewerMode, setViewerMode] = useState<'direct' | 'proxy'>('direct');
  const [manualMode, setManualMode] = useState(false);
  const [embedStatus, setEmbedStatus] = useState<{
    checking: boolean;
    allowed: boolean;
    reason?: string;
  }>({ checking: false, allowed: true });

  useEffect(() => {
    if (!site) {
      setActiveUrl('');
      setViewerMode('direct');
      setManualMode(false);
      setEmbedStatus({ checking: false, allowed: true });
      return;
    }
    const startUrl = initialUrl && isSafeHttpUrl(initialUrl) ? initialUrl : site.url;
    setActiveUrl(startUrl);
    setManualMode(false);
    setFrameLoading(true);
    setShowCodecTip(true);
  }, [site?.id, initialUrl, site?.url]);

  useEffect(() => {
    if (!site) return;
    if (manualMode) return;
    const target = activeUrl && isSafeHttpUrl(activeUrl) ? activeUrl : site.url;
    const isMixed =
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      target.startsWith('http://');
    if (isMixed || !site.supportsEmbed || /discoveryftp\.net|stctvbd\.com|showtimebd\.com/i.test(target)) {
      // Automatically route through FanTa's frame-header-stripping reverse proxy — no dead ends!
      setViewerMode('proxy');
      setEmbedStatus({ checking: false, allowed: true });
      setFrameLoading(true);
      return;
    }

    let cancelled = false;
    setEmbedStatus({ checking: true, allowed: true });
    fetch(`/api/site/embed-check?url=${encodeURIComponent(target)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { embedAllowed?: boolean; reason?: string } | null) => {
        if (cancelled) return;
        if (data && data.embedAllowed === false) {
          setViewerMode('proxy');
          setEmbedStatus({ checking: false, allowed: true, reason: data.reason });
          setFrameLoading(true);
        } else {
          setViewerMode('direct');
          setEmbedStatus({ checking: false, allowed: true });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setViewerMode('proxy');
          setEmbedStatus({ checking: false, allowed: true });
          setFrameLoading(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [site, activeUrl, manualMode]);

  useEffect(() => {
    if (!site) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [site, onClose]);

  if (!site) return null;

  const urlToOpen = activeUrl && isSafeHttpUrl(activeUrl) ? activeUrl : site.url;
  const isSafe = isSafeHttpUrl(urlToOpen);
  const isMixedContent =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    urlToOpen.startsWith('http://');
  const effectiveMode: 'direct' | 'proxy' = isMixedContent ? 'proxy' : viewerMode;
  const frameSrc =
    effectiveMode === 'proxy'
      ? `/api/portal/proxy?url=${encodeURIComponent(urlToOpen)}`
      : urlToOpen;
  const cannotEmbed = !isSafe;

  const isOnPortalRoot = urlToOpen === site.url;
  const allMirrors = Array.from(
    new Set([site.url, ...(site.backupUrls || [])].filter(isSafeHttpUrl))
  );

  const handleCopy = () => {
    navigator.clipboard?.writeText(urlToOpen).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const handleReload = () => {
    setFrameLoading(true);
    setReloadTick((n) => n + 1);
  };

  const handleToggleMode = () => {
    if (isMixedContent) return;
    setManualMode(true);
    setFrameLoading(true);
    setViewerMode((m) => (m === 'proxy' ? 'direct' : 'proxy'));
    setReloadTick((n) => n + 1);
  };

  const handlePortalHome = () => {
    setActiveUrl(site.url);
    setFrameLoading(true);
    setReloadTick((n) => n + 1);
  };

  return createPortal(
    <div className="fixed inset-0 z-[75] flex flex-col bg-[#06080C] fanta-modal-enter">
      {/* Smart Minimal Top Navigation Bar with Always-Visible Home & Back */}
      <header className="relative flex items-center justify-between gap-2 px-2.5 sm:px-4 h-12 sm:h-13 bg-[#0C0F16] border-b border-white/10 shrink-0">
        {/* Left: Home + Back + Site Identity */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onGoHome}
            title="Go to FanTa Home"
            aria-label="Go to FanTa Home"
            className="inline-flex items-center gap-1.5 h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold transition-colors shrink-0 active:scale-95"
          >
            <Home className="w-3.5 h-3.5" />
            <span>Home</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Back"
            aria-label="Back"
            className="inline-flex items-center justify-center h-8 w-8 sm:h-9 sm:w-9 rounded-lg bg-white/6 hover:bg-white/12 text-slate-200 transition-colors shrink-0 active:scale-95"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="min-w-0 pl-0.5 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display text-[13px] sm:text-sm font-semibold text-white truncate">
                {site.name}
              </span>
              {reachability?.status === 'working' && (
                <span
                  className="hidden sm:inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                  title={reachability.latencyMs ? `${reachability.latencyMs} ms` : 'Reachable'}
                />
              )}
              <span className="hidden md:inline text-[11px] font-mono text-slate-500 truncate max-w-[200px]">
                {getHostnameLabel(urlToOpen)}
              </span>
            </div>
            {reachability?.latencyMs && reachability.status === 'working' && (
              <p className="hidden sm:block text-[10px] text-emerald-400/90 leading-none tabular-nums">
                {reachability.latencyMs} ms
              </p>
            )}
          </div>
        </div>

        {/* Right: Minimal Utility Controls */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {!isOnPortalRoot && (
            <button
              type="button"
              onClick={handlePortalHome}
              title={`Back to ${site.name} Home`}
              aria-label={`Back to ${site.name} Home`}
              className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-200 text-xs font-medium transition-colors"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Portal Home</span>
            </button>
          )}
          {!isMixedContent && (
            <button
              type="button"
              onClick={handleToggleMode}
              title={effectiveMode === 'proxy' ? 'Switch to Direct frame' : 'Switch to FanTa Proxy frame'}
              aria-label="Toggle proxy or direct view"
              className={`inline-flex items-center h-9 px-2.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                effectiveMode === 'proxy'
                  ? 'bg-[#F97316]/18 text-[#FDBA74] border border-[#F97316]/40 hover:bg-[#F97316]/28'
                  : 'bg-white/6 hover:bg-white/12 text-slate-300 border border-transparent'
              }`}
            >
              {effectiveMode === 'proxy' ? 'Proxy' : 'Direct'}
            </button>
          )}
          <button
            type="button"
            onClick={handleReload}
            title="Reload"
            aria-label="Reload"
            className="inline-flex items-center justify-center h-9 w-9 rounded-lg bg-white/6 hover:bg-white/12 text-slate-200 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${frameLoading && !cannotEmbed ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            title="Copy link"
            aria-label="Copy link"
            className="hidden sm:inline-flex items-center justify-center h-9 w-9 rounded-lg bg-white/6 hover:bg-white/12 text-slate-200 transition-colors"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
          {isSafe && (
            <a
              href={urlToOpen}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in browser tab"
              aria-label="Open in browser tab"
              className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-200 text-xs font-medium transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Browser</span>
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Close"
            aria-label="Close portal viewer"
            className="inline-flex items-center justify-center h-9 w-9 rounded-lg bg-white/6 hover:bg-white/12 text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Subtle loading sweep bar at the bottom edge of toolbar */}
        {(frameLoading || embedStatus.checking) && !cannotEmbed && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-white/5">
            <div className="fanta-scan-sweep h-full w-1/2 bg-gradient-to-r from-transparent via-[#F97316] to-transparent" />
          </div>
        )}
      </header>

      {/* Compact Mirror Switcher (only shown if multiple mirrors exist) */}
      {allMirrors.length > 1 && (
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#090C12] border-b border-white/8 overflow-x-auto no-scrollbar touch-scroll shrink-0">
          <span className="text-[11px] text-slate-500 shrink-0 pr-1">Mirrors</span>
          {allMirrors.map((mirror, idx) => {
            const mirrorLabel = (() => {
              try {
                const u = new URL(mirror);
                return u.port ? `${u.hostname}:${u.port}` : u.hostname;
              } catch {
                return getHostnameLabel(mirror);
              }
            })();
            return (
              <button
                key={mirror}
                type="button"
                onClick={() => {
                  setActiveUrl(mirror);
                  setFrameLoading(true);
                  setReloadTick((n) => n + 1);
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  urlToOpen === mirror
                    ? 'bg-[#F97316]/20 text-[#FDBA74] border border-[#F97316]/45'
                    : 'bg-white/5 text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                {idx === 0 ? 'Main' : `M${idx + 1}`} · {mirrorLabel}
              </button>
            );
          })}
        </div>
      )}

      {/* Embedded Frame or Clean Open Fallback */}
      <div className="relative flex-1 bg-[#07090E] min-h-0">
        {cannotEmbed ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-[#231B38]/60 via-[#0E121D] to-[#080A0F]">
            <div className="max-w-md space-y-4 rounded-3xl bg-white/[0.05] border border-white/12 p-7 sm:p-8 shadow-2xl">
              <h4 className="font-display text-2xl font-semibold text-white">{site.name}</h4>
              <p className="text-sm text-slate-300 leading-relaxed">
                {isMixedContent
                  ? 'This HTTP BDIX portal cannot be framed inside HTTPS pages by browsers. Open it in a full tab, or use FanTa on your local HTTP address for inside-app browsing.'
                  : embedStatus.reason || 'This portal blocks embedded viewing. Open it directly in your browser for full movie streaming and fast downloads.'}
              </p>
              <div className="font-mono text-xs text-slate-400 break-all px-3 py-2 rounded-xl bg-black/35 border border-white/10">
                {urlToOpen}
              </div>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                {isSafe && (
                  <a
                    href={urlToOpen}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-sm font-semibold text-white transition-colors shadow-lg"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Open {site.name}
                  </a>
                )}
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/18 text-sm font-medium text-slate-100 transition-colors"
                >
                  {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  {copied ? 'Copied' : 'Copy Link'}
                </button>
                <button
                  type="button"
                  onClick={onGoHome}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-sm font-medium text-slate-200 transition-colors"
                >
                  <Home className="w-4 h-4" />
                  Back Home
                </button>
              </div>
            </div>
          </div>
        ) : embedStatus.checking ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 bg-[#080A0F]">
            <div className="w-7 h-7 rounded-full border-2 border-white/15 border-t-[#F97316] animate-spin" />
            <p className="text-xs text-slate-400">Checking {site.name}...</p>
          </div>
        ) : (
          <>
            {frameLoading && (
              <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#080A0F]">
                <div className="w-7 h-7 rounded-full border-2 border-white/15 border-t-[#F97316] animate-spin" />
                <p className="text-xs text-slate-400">Opening {site.name}...</p>
              </div>
            )}
            <iframe
              key={`${effectiveMode}-${urlToOpen}-${reloadTick}`}
              src={frameSrc}
              title={site.name}
              onLoad={() => setFrameLoading(false)}
              className={`w-full h-full border-0 bg-[#080A0F] transition-opacity duration-200 ${
                frameLoading ? 'opacity-0' : 'opacity-100'
              }`}
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
              sandbox={
                effectiveMode === 'proxy'
                  ? 'allow-scripts allow-forms allow-downloads allow-popups allow-presentation'
                  : 'allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-presentation'
              }
              referrerPolicy="no-referrer"
            />
            {showCodecTip && isSafe && !frameLoading && (
              <div className="absolute bottom-3 inset-x-3 sm:inset-x-auto sm:right-4 z-20 flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl bg-[#0D1117]/95 border border-white/12 shadow-xl max-w-md sm:max-w-sm">
                <p className="text-[11px] text-slate-300 leading-snug">
                  MKV / codec blocked? Open directly or download for VLC.
                </p>
                <div className="flex items-center gap-1.5 shrink-0">
                  <a
                    href={urlToOpen}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-[11px] font-semibold text-white whitespace-nowrap"
                  >
                    Open
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowCodecTip(false)}
                    aria-label="Dismiss tip"
                    className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>,
    document.body
  );
};

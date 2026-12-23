import { Copy, Check, ExternalLink, RefreshCw, X } from 'lucide-react';
import React, { useState } from 'react';
import type { BdixSite, ReachabilityResult } from '../types.ts';
import { getHostnameLabel, isSafeHttpUrl } from '../utils/networkProbe.ts';

interface PortalViewerModalProps {
  site: BdixSite | null;
  reachability?: ReachabilityResult;
  onClose: () => void;
}

export const PortalViewerModal: React.FC<PortalViewerModalProps> = ({
  site,
  reachability,
  onClose,
}) => {
  const [activeUrl, setActiveUrl] = useState<string>('');
  const [reloadTick, setReloadTick] = useState(0);
  const [copied, setCopied] = useState(false);

  if (!site) return null;

  const urlToOpen = activeUrl && isSafeHttpUrl(activeUrl) ? activeUrl : site.url;
  const isSafe = isSafeHttpUrl(urlToOpen);
  const isMixedContent =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    urlToOpen.startsWith('http://');

  const allMirrors = [site.url, ...(site.backupUrls || [])].filter(isSafeHttpUrl);

  const handleCopy = () => {
    navigator.clipboard?.writeText(urlToOpen).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#07090C] fanta-modal-enter">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#11151B] border-b border-white/10">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h3 className="font-display text-base font-semibold text-white truncate">
              {site.name}
            </h3>
            <span className="hidden sm:inline text-xs text-slate-400">
              {getHostnameLabel(urlToOpen)}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span>{site.isp}</span>
            {reachability?.status === 'working' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-400 tabular-nums">
                  Reachable{reachability.latencyMs ? ` · ${reachability.latencyMs} ms` : ''}
                </span>
              </>
            )}
            {reachability?.status === 'slow' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-400 tabular-nums">Slow response</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Link'}
          </button>
          <button
            onClick={() => setReloadTick((n) => n + 1)}
            title="Reload inside viewer"
            aria-label="Reload"
            className="p-2 rounded-lg bg-white/8 hover:bg-white/14 text-slate-200 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          {isSafe && (
            <a
              href={urlToOpen}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open Full Browser
            </a>
          )}
          <button
            onClick={() => {
              setActiveUrl('');
              onClose();
            }}
            aria-label="Close portal viewer"
            className="p-2 rounded-lg bg-white/8 hover:bg-white/14 text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Mirror Switcher if multiple backup URLs exist */}
      {allMirrors.length > 1 && (
        <div className="flex items-center gap-2 px-4 py-2 bg-[#0D1117] border-b border-white/8 overflow-x-auto no-scrollbar">
          <span className="text-xs text-slate-400 shrink-0">Mirrors:</span>
          {allMirrors.map((mirror, idx) => (
            <button
              key={mirror}
              onClick={() => {
                setActiveUrl(mirror);
                setReloadTick((n) => n + 1);
              }}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                urlToOpen === mirror
                  ? 'bg-[#F97316] text-white'
                  : 'bg-white/6 text-slate-300 hover:bg-white/12'
              }`}
            >
              {idx === 0 ? 'Main' : `Mirror ${idx + 1}`} · {getHostnameLabel(mirror)}
            </button>
          ))}
        </div>
      )}

      {/* Embedded Frame or Clean Open Fallback */}
      <div className="relative flex-1 bg-[#090B0E]">
        {!site.supportsEmbed || isMixedContent ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center">
            <div className="max-w-lg space-y-4">
              <h4 className="font-display text-2xl font-semibold text-white">{site.name}</h4>
              <p className="text-sm text-slate-300 leading-relaxed">
                {isMixedContent
                  ? 'This BDIX server runs over plain HTTP while FanTa is served securely over HTTPS. Browsers prevent embedding HTTP frames inside HTTPS pages, so launch it directly for full-speed download & streaming.'
                  : 'This portal opens best in its own window for full browsing and direct file downloads.'}
              </p>
              <div className="font-mono text-xs text-slate-400 break-all">{urlToOpen}</div>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                {isSafe && (
                  <a
                    href={urlToOpen}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-sm font-medium text-white transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Launch {site.name}
                  </a>
                )}
                <button
                  onClick={handleCopy}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white/8 hover:bg-white/14 text-sm font-medium text-slate-200 transition-colors"
                >
                  <Copy className="w-4 h-4" />
                  Copy URL for Download Manager
                </button>
              </div>
            </div>
          </div>
        ) : (
          <iframe
            key={`${urlToOpen}-${reloadTick}`}
            src={urlToOpen}
            title={site.name}
            className="w-full h-full border-0 bg-white"
            allow="autoplay; fullscreen; picture-in-picture"
            sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups"
            referrerPolicy="no-referrer-when-downgrade"
          />
        )}
      </div>
    </div>
  );
};

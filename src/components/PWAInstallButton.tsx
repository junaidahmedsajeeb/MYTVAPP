import { Download, Monitor, Share, Smartphone, X } from 'lucide-react';
import React, { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'banner' | 'compact' | 'inline';
}

const DISMISS_KEY = 'fanta-install-banner-dismissed';

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'compact' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return window.sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (isInstalled) return null;
  if (variant === 'banner' && dismissed) return null;

  const handleClick = () => {
    if (isInstallable) {
      void install();
      return;
    }
    setShowGuide(true);
  };

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore
    }
  };

  return (
    <>
      {variant === 'banner' ? (
        <div className="flex items-center justify-center px-3 pt-2 pb-1 sm:pt-0 sm:pb-0">
          <div className="relative inline-flex items-center max-w-full rounded-full bg-gradient-to-r from-[#EA580C] via-[#F97316] to-[#FB923C] p-[1px] shadow-[0_6px_22px_-8px_rgba(249,115,22,0.65)]">
            <button
              type="button"
              onClick={handleClick}
              className="inline-flex items-center gap-2 pl-3.5 pr-3 py-1.5 rounded-full bg-[#130D09]/85 hover:bg-[#130D09]/65 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5 text-[#FDBA74] shrink-0" />
              <span>Install App · Add to Home Screen</span>
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss install button"
              className="pr-2.5 pl-1 py-1.5 rounded-r-full bg-[#130D09]/85 hover:bg-[#130D09]/65 text-white/60 hover:text-white transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      ) : variant === 'inline' ? (
        <button
          type="button"
          onClick={handleClick}
          title="Install App — Add to Home Screen"
          aria-label="Install App — Add to Home Screen"
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.06] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 active:scale-95"
        >
          {isInstallable ? (
            <Download className="w-3.5 h-3.5 shrink-0 text-[#F97316]" />
          ) : (
            <Smartphone className="w-3.5 h-3.5 shrink-0 text-[#F97316]" />
          )}
          <span className="hidden sm:inline">Add to Home</span>
          <span className="sm:hidden">Install</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F97316]/15 hover:bg-[#F97316]/25 border border-[#F97316]/40 text-xs font-medium text-[#FDBA74] transition-colors whitespace-nowrap shrink-0"
        >
          {isInstallable ? (
            <Download className="w-3.5 h-3.5" />
          ) : (
            <Smartphone className="w-3.5 h-3.5" />
          )}
          <span>Install App</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="fanta-modal-enter w-full max-w-sm rounded-t-2xl sm:rounded-2xl bg-[#11151D] border border-white/12 p-5 sm:p-6 space-y-4 pb-safe shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="font-display text-lg font-semibold text-white">
                  Add FanTa to Home Screen
                </h3>
                <p className="text-xs text-slate-400">
                  Launch like a fast native app on any device.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close"
                className="p-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
              {isIOS ? (
                <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3.5 space-y-1.5">
                  <p className="font-semibold text-white flex items-center gap-1.5">
                    <Share className="w-3.5 h-3.5 text-[#F97316]" />
                    iPhone &amp; iPad (Safari)
                  </p>
                  <p className="text-xs text-slate-300">
                    1. Tap the <strong className="text-white">Share</strong> button at the bottom.<br />
                    2. Tap <strong className="text-white">Add to Home Screen</strong> → <strong className="text-white">Add</strong>.
                  </p>
                </div>
              ) : (
                <>
                  <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3.5 space-y-1.5">
                    <p className="font-semibold text-white flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-[#F97316]" />
                      Android Phone / Tablet (Chrome)
                    </p>
                    <p className="text-xs text-slate-300">
                      Tap the <strong className="text-white">⋮ menu</strong> → <strong className="text-white">Add to Home screen</strong> / <strong className="text-white">Install app</strong>.
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3.5 space-y-1.5">
                    <p className="font-semibold text-white flex items-center gap-1.5">
                      <Monitor className="w-3.5 h-3.5 text-[#F97316]" />
                      Laptop / Desktop / Smart TV
                    </p>
                    <p className="text-xs text-slate-300">
                      Click <strong className="text-white">⋮ menu</strong> → <strong className="text-white">Cast, save, and share</strong> → <strong className="text-white">Create shortcut / Install</strong>.
                    </p>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

import { Heart, Play, Tv } from 'lucide-react';
import React from 'react';
import type { ApkReleaseConfig, TVChannel } from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface SavedAndApkViewProps {
  channels: TVChannel[];
  favorites: Set<string>;
  onToggleFavorite: (id: string) => void;
  onSelectChannel: (channel: TVChannel) => void;
  apkRelease: ApkReleaseConfig;
}

export const SavedAndApkView: React.FC<SavedAndApkViewProps> = ({
  channels,
  favorites,
  onToggleFavorite,
  onSelectChannel,
}) => {
  const savedChannels = channels.filter((c) => favorites.has(c.id));

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/8 pb-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white">
            Saved Channels
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Your favorite live channels — tap any card to start watching right away.
          </p>
        </div>
        <PWAInstallButton variant="compact" />
      </div>

      {savedChannels.length === 0 ? (
        <div className="rounded-2xl bg-[#11151B] border border-white/8 p-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-[#F97316]/12 border border-[#F97316]/25 flex items-center justify-center mx-auto text-[#F97316]">
            <Tv className="w-5 h-5" />
          </div>
          <p className="font-display text-base font-semibold text-white">
            No saved channels yet
          </p>
          <p className="text-xs sm:text-sm text-slate-400 max-w-sm mx-auto">
            Tap the heart icon on any Live TV channel to keep it here for quick 1-tap access across phone, tablet, laptop, and Smart TV.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4">
          {savedChannels.map((ch) => (
            <div
              key={ch.id}
              className="fanta-card-lift rounded-xl sm:rounded-2xl bg-[#11151B] border border-white/8 hover:border-white/20 p-3 sm:p-4 flex flex-col justify-between gap-3"
            >
              <button
                onClick={() => onSelectChannel(ch)}
                className="flex flex-col sm:flex-row items-start sm:items-center gap-2.5 sm:gap-3 min-w-0 text-left w-full"
              >
                <div
                  className="w-11 h-10 rounded-lg flex items-center justify-center text-xs font-display font-bold text-white shrink-0 border border-white/10"
                  style={{ backgroundColor: `${ch.accentHex || '#F97316'}33` }}
                >
                  {ch.logoText || ch.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 w-full">
                  <p className="font-medium text-[13px] sm:text-sm text-white truncate">{ch.name}</p>
                  <p className="text-[11px] text-slate-400 truncate tabular-nums">
                    CH {String(ch.number).padStart(2, '0')} · {ch.category}
                  </p>
                </div>
              </button>
              <div className="pt-2 border-t border-white/6 flex items-center justify-between">
                <button
                  onClick={() => onSelectChannel(ch)}
                  aria-label={`Play ${ch.name}`}
                  className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-semibold text-[#F97316] hover:text-[#FDBA74]"
                >
                  <Play className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current" />
                  Watch
                </button>
                <button
                  onClick={() => onToggleFavorite(ch.id)}
                  aria-label={`Remove ${ch.name}`}
                  className="p-1 rounded-lg text-[#F97316] hover:bg-white/8"
                >
                  <Heart className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

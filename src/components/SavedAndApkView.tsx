import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Heart,
  Play,
  Smartphone,
  Tv,
} from 'lucide-react';
import React, { useState } from 'react';
import type { ApkReleaseConfig, TVChannel } from '../types.ts';
import { isSafeHttpUrl } from '../utils/networkProbe.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface SavedAndApkViewProps {
  channels: TVChannel[];
  favorites: Set<string>;
  onToggleFavorite: (id: string) => void;
  onSelectChannel: (channel: TVChannel) => void;
  apkRelease: ApkReleaseConfig;
}

const GITHUB_WORKFLOW_SNIPPET = `name: Build FanTa Auto-Update APK
on:
  workflow_dispatch:
    inputs:
      server_url:
        default: 'http://172.10.10.30:3000'
jobs:
  build-apk:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: android-app
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'
      - uses: android-actions/setup-android@v3
      - uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.7'
      - run: gradle assembleDebug -PfantaServerUrl="\${{ github.event.inputs.server_url || 'http://172.10.10.30:3000' }}" --no-daemon
      - uses: actions/upload-artifact@v4
        with:
          name: FanTa-AutoUpdate-APK
          path: android-app/app/build/outputs/apk/debug/app-debug.apk`;

export const SavedAndApkView: React.FC<SavedAndApkViewProps> = ({
  channels,
  favorites,
  onToggleFavorite,
  onSelectChannel,
  apkRelease,
}) => {
  const [copiedWorkflow, setCopiedWorkflow] = useState(false);

  const savedChannels = channels.filter((c) => favorites.has(c.id));

  const handleCopyWorkflow = () => {
    navigator.clipboard?.writeText(GITHUB_WORKFLOW_SNIPPET).catch(() => {});
    setCopiedWorkflow(true);
    window.setTimeout(() => setCopiedWorkflow(false), 1800);
  };

  return (
    <div className="space-y-10">
      {/* Saved Channels */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 border-b border-white/8 pb-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white">
              Saved & Downloads
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Quick favorites, VLC/TiviMate M3U8 export, Android APK links, and GitHub release setup.
            </p>
          </div>
          <a
            href="/api/export/playlist.m3u8"
            download="fanta-bdix-channels.m3u8"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Download className="w-4 h-4" />
            Export M3U8 Playlist
          </a>
        </div>

        <div className="space-y-3">
          <h2 className="font-display text-lg font-semibold text-white">
            Favorite Channels ({savedChannels.length})
          </h2>
          {savedChannels.length === 0 ? (
            <div className="rounded-2xl bg-[#11151B] border border-white/8 p-8 text-center">
              <p className="text-sm text-slate-300">
                Tap the heart icon on any Live TV channel to keep it here for instant access on mobile and Smart TV.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {savedChannels.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-2xl bg-[#11151B] border border-white/8 p-4 flex items-center justify-between gap-3"
                >
                  <button
                    onClick={() => onSelectChannel(ch)}
                    className="flex items-center gap-3 min-w-0 text-left flex-1"
                  >
                    <div
                      className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-display font-bold text-white shrink-0 border border-white/10"
                      style={{ backgroundColor: `${ch.accentHex || '#F97316'}33` }}
                    >
                      {ch.logoText || ch.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="font-medium text-sm text-white truncate">{ch.name}</p>
                      <p className="text-xs text-slate-400 truncate">
                        CH {String(ch.number).padStart(2, '0')} · {ch.category}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => onSelectChannel(ch)}
                      aria-label={`Play ${ch.name}`}
                      className="p-2 rounded-lg text-[#F97316] hover:bg-white/8"
                    >
                      <Play className="w-4 h-4 fill-current" />
                    </button>
                    <button
                      onClick={() => onToggleFavorite(ch.id)}
                      aria-label={`Remove ${ch.name}`}
                      className="p-2 rounded-lg text-[#F97316] hover:bg-white/8"
                    >
                      <Heart className="w-4 h-4 fill-current" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* APK, Reference Google Drive Folder & Multi-Device Download Hub */}
      <section className="space-y-4">
        <h2 className="font-display text-xl font-semibold text-white">
          Android, Smart TV & APK Hub
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* App Release Card */}
          <div className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h3 className="font-display text-xl font-semibold text-white">
                  {apkRelease.appName}
                </h3>
                <p className="text-xs text-slate-400 tabular-nums">
                  Version {apkRelease.versionName} (Build {apkRelease.versionCode}) · {apkRelease.minAndroid}
                </p>
              </div>
              <PWAInstallButton />
            </div>

            <p className="text-sm text-slate-300 leading-relaxed">{apkRelease.changelog}</p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {apkRelease.apkDownloadUrl && isSafeHttpUrl(apkRelease.apkDownloadUrl) ? (
                <a
                  href={apkRelease.apkDownloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors"
                >
                  <Smartphone className="w-4 h-4" />
                  Download Android APK
                </a>
              ) : (
                <div className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/5 text-xs text-slate-400 border border-white/8">
                  <Smartphone className="w-4 h-4" />
                  Installable Web App Ready
                </div>
              )}

              {apkRelease.tvApkDownloadUrl && isSafeHttpUrl(apkRelease.tvApkDownloadUrl) ? (
                <a
                  href={apkRelease.tvApkDownloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/10 hover:bg-white/16 text-xs font-medium text-white transition-colors"
                >
                  <Tv className="w-4 h-4" />
                  Download Smart TV APK
                </a>
              ) : (
                <div className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/5 text-xs text-slate-400 border border-white/8">
                  <Tv className="w-4 h-4" />
                  Smart TV D-Pad Mode Built-In
                </div>
              )}
            </div>

            {/* Provided Reference APK Google Drive Folder */}
            {apkRelease.referenceApkFolderUrl && isSafeHttpUrl(apkRelease.referenceApkFolderUrl) && (
              <div className="pt-4 border-t border-white/8 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">Reference APK Archive (Google Drive)</p>
                  <p className="text-xs text-slate-400 truncate max-w-xs">
                    {apkRelease.referenceApkFolderUrl}
                  </p>
                </div>
                <a
                  href={apkRelease.referenceApkFolderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-100 transition-colors whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#F97316]" />
                  Open Drive Folder
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}

            {apkRelease.githubRepoUrl && isSafeHttpUrl(apkRelease.githubRepoUrl) && (
              <div className="pt-2 flex items-center justify-between gap-3 text-xs text-slate-400">
                <span className="truncate">GitHub Repo: {apkRelease.githubRepoUrl}</span>
                <a
                  href={apkRelease.githubRepoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#F97316] hover:text-[#FDBA74] font-medium whitespace-nowrap"
                >
                  View Releases
                </a>
              </div>
            )}
          </div>

          {/* GitHub APK Workflow Snippet */}
          <div className="rounded-2xl bg-[#11151B] border border-white/10 p-6 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-white">
                  Host APK on GitHub Releases
                </h3>
                <button
                  onClick={handleCopyWorkflow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
                >
                  {copiedWorkflow ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedWorkflow ? 'Copied' : 'Copy YAML'}
                </button>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Drop this workflow into <span className="font-mono text-slate-300">.github/workflows/build-apk.yml</span> inside your Android WebView/Leanback wrapper repository to build and publish a standalone APK release.
              </p>
            </div>
            <pre className="rounded-xl bg-[#090B0E] border border-white/8 p-4 text-[11px] font-mono text-slate-300 overflow-x-auto leading-relaxed">
              {GITHUB_WORKFLOW_SNIPPET}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
};

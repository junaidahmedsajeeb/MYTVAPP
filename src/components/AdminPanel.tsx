import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronsUp,
  Download,
  GripVertical,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type {
  ApkReleaseConfig,
  AppSettings,
  BdixSite,
  ChannelCategory,
  M3uPlaylistSource,
  SiteCategory,
  StreamKind,
  TVChannel,
} from '../types.ts';
import { AdminCustomizer } from './AdminCustomizer.tsx';
import { ApkChannelImporter } from './ApkChannelImporter.tsx';
import { M3uUploadManager } from './M3uUploadManager.tsx';

interface AdminPanelProps {
  token: string | null;
  onTokenChange: (token: string | null) => void;
  channels: TVChannel[];
  sites: BdixSite[];
  playlists: M3uPlaylistSource[];
  apkRelease: ApkReleaseConfig;
  settings: AppSettings;
  onDataRefresh: () => Promise<void>;
}

const CHANNEL_CATEGORIES: ChannelCategory[] = [
  'Bangla',
  'News',
  'Sports',
  'Movies',
  'Entertainment',
  'Kids',
  'Documentary',
  'Islamic',
  'Music',
  'International',
];

const SITE_CATEGORIES: SiteCategory[] = [
  'Primary Portal',
  'Live TV',
  'Movies & Series',
  'FTP Storage',
  'Emby / Jellyfin',
  'IPTV Playlist',
  'Directory',
];

type AdminSubTab = 'channels' | 'sites' | 'm3u' | 'customize' | 'apk';

export const AdminPanel: React.FC<AdminPanelProps> = ({
  token,
  onTokenChange,
  channels,
  sites,
  playlists,
  apkRelease,
  settings,
  onDataRefresh,
}) => {
  const [authStatus, setAuthStatus] = useState<{
    configured: boolean;
    usesEnvPasscode: boolean;
    authenticated: boolean;
    loading: boolean;
  }>({ configured: true, usesEnvPasscode: false, authenticated: false, loading: true });

  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [subTab, setSubTab] = useState<AdminSubTab>('channels');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Channel form state
  const [chName, setChName] = useState('');
  const [chNumber, setChNumber] = useState('');
  const [chCategory, setChCategory] = useState<ChannelCategory>('Bangla');
  const [chKind, setChKind] = useState<StreamKind>('hls');
  const [chStreamUrl, setChStreamUrl] = useState('');
  const [chBackupUrl, setChBackupUrl] = useState('');
  const [chSourceName, setChSourceName] = useState('STC / BDIX');
  const [chDownloadable, setChDownloadable] = useState(false);
  const [chPrimary, setChPrimary] = useState(false);
  const [chFeatured, setChFeatured] = useState(false);

  // Site form state
  const [sName, setSName] = useState('');
  const [sUrl, setSUrl] = useState('');
  const [sBackups, setSBackups] = useState('');
  const [sCategory, setSCategory] = useState<SiteCategory>('Movies & Series');
  const [sIsp, setSIsp] = useState('');
  const [sDesc, setSDesc] = useState('');
  const [sPrimary, setSPrimary] = useState(false);
  const [sEmbed, setSEmbed] = useState(true);
  const [sBdixOnly, setSBdixOnly] = useState(true);

  // M3U import state
  const [m3uUrl, setM3uUrl] = useState('https://iptv-org.github.io/iptv/countries/bd.m3u');
  const [m3uLabel, setM3uLabel] = useState('IPTV-Org BD');
  const [m3uText, setM3uText] = useState('');
  const [importing, setImporting] = useState(false);

  // STC Panel REST API sync state (discovered in STC_Phone.apk)
  const [stcStatus, setStcStatus] = useState<{ panelUrl: string; keyConfigured: boolean }>({
    panelUrl: 'https://panel.stctvbd.com/rest-api',
    keyConfigured: false,
  });
  const [stcSyncing, setStcSyncing] = useState(false);

  // APK & Settings state
  const [apkForm, setApkForm] = useState<ApkReleaseConfig>(apkRelease);
  const [settingsForm, setSettingsForm] = useState<AppSettings>(settings);
  const [savingApk, setSavingApk] = useState(false);

  // Drag-and-drop row reordering state (+ optimistic lists for instant feel)
  const [localChannels, setLocalChannels] = useState<TVChannel[]>(channels);
  const [localSites, setLocalSites] = useState<BdixSite[]>(sites);
  const [chFilter, setChFilter] = useState<'all' | 'featured' | 'primary' | 'hidden'>('all');
  const [chSearch, setChSearch] = useState('');
  const [siteSearch, setSiteSearch] = useState('');
  const [syncingLogos, setSyncingLogos] = useState(false);
  const [dragChId, setDragChId] = useState<string | null>(null);
  const [dragOverChId, setDragOverChId] = useState<string | null>(null);
  const [dragSiteId, setDragSiteId] = useState<string | null>(null);
  const [dragOverSiteId, setDragOverSiteId] = useState<string | null>(null);

  useEffect(() => {
    setLocalChannels([...channels].sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999) || a.number - b.number));
  }, [channels]);

  useEffect(() => {
    setLocalSites([...sites].sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999)));
  }, [sites]);

  useEffect(() => {
    setApkForm(apkRelease);
  }, [apkRelease]);

  useEffect(() => {
    setSettingsForm(settings);
  }, [settings]);

  const flashNotice = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  };

  useEffect(() => {
    let active = true;
    const checkStatus = async () => {
      try {
        const res = await fetch('/api/admin/status', {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const data = await res.json();
        if (!active) return;
        setAuthStatus({
          configured: Boolean(data.configured),
          usesEnvPasscode: Boolean(data.usesEnvPasscode),
          authenticated: Boolean(data.authenticated),
          loading: false,
        });
        if (!data.authenticated && token) {
          onTokenChange(null);
        }
      } catch {
        if (active) setAuthStatus((p) => ({ ...p, loading: false }));
      }
    };
    void checkStatus();
    return () => {
      active = false;
    };
  }, [token, onTokenChange]);

  useEffect(() => {
    if (!authStatus.authenticated || !token) return;
    let active = true;
    const loadStcStatus = async () => {
      try {
        const res = await fetch('/api/admin/stc-panel-status', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;
        setStcStatus({
          panelUrl: data.panelUrl || 'https://panel.stctvbd.com/rest-api',
          keyConfigured: Boolean(data.keyConfigured),
        });
      } catch {
        // Ignore offline status check
      }
    };
    void loadStcStatus();
    return () => {
      active = false;
    };
  }, [authStatus.authenticated, token]);

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  });

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const endpoint = authStatus.configured ? '/api/admin/login' : '/api/admin/claim';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Authentication failed.');
        return;
      }
      onTokenChange(data.token);
      setPasswordInput('');
      setAuthStatus((prev) => ({ ...prev, configured: true, authenticated: true }));
    } catch {
      setAuthError('Network error while connecting to server.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/admin/logout', { method: 'POST', headers: authHeaders() });
    } catch {
      // ignore
    }
    onTokenChange(null);
    setAuthStatus((prev) => ({ ...prev, authenticated: false }));
  };

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/admin/channels', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          name: chName,
          number: chNumber ? Number(chNumber) : undefined,
          category: chCategory,
          kind: chKind,
          streamUrl: chStreamUrl,
          backupUrl: chBackupUrl,
          sourceName: chSourceName,
          downloadable: chDownloadable,
          isPrimary: chPrimary,
          isFeatured: chFeatured,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flashNotice('err', data.error || 'Could not add channel.');
        return;
      }
      setChName('');
      setChNumber('');
      setChStreamUrl('');
      setChBackupUrl('');
      setChPrimary(false);
      setChFeatured(false);
      setChDownloadable(false);
      await onDataRefresh();
      flashNotice('ok', `Added channel "${data.channel.name}".`);
    } catch {
      flashNotice('err', 'Failed to reach server.');
    }
  };

  const handleDeleteChannel = async (id: string, name: string) => {
    try {
      const res = await fetch(`/api/admin/channels/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (!res.ok) {
        flashNotice('err', 'Failed to delete channel.');
        return;
      }
      await onDataRefresh();
      flashNotice('ok', `Removed "${name}".`);
    } catch {
      flashNotice('err', 'Failed to reach server.');
    }
  };

  const handleToggleChannelFlag = async (
    ch: TVChannel,
    key: 'isPrimary' | 'isFeatured' | 'isActive'
  ) => {
    const nextVal = !ch[key];
    setLocalChannels((prev) => prev.map((item) => (item.id === ch.id ? { ...item, [key]: nextVal } : item)));
    try {
      const res = await fetch(`/api/admin/channels/${encodeURIComponent(ch.id)}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ [key]: nextVal }),
      });
      if (!res.ok) {
        flashNotice('err', 'Update failed.');
        setLocalChannels(channels);
        return;
      }
      await onDataRefresh();
      if (key === 'isFeatured') {
        flashNotice('ok', nextVal ? `Marked "${ch.name}" as Featured.` : `Removed "${ch.name}" from Featured.`);
      }
    } catch {
      setLocalChannels(channels);
      flashNotice('err', 'Failed to reach server.');
    }
  };

  const handleToggleSiteFlag = async (site: BdixSite, key: 'isPrimary' | 'isActive') => {
    const nextVal = !site[key];
    setLocalSites((prev) => prev.map((item) => (item.id === site.id ? { ...item, [key]: nextVal } : item)));
    try {
      const res = await fetch(`/api/admin/sites/${encodeURIComponent(site.id)}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ [key]: nextVal }),
      });
      if (!res.ok) {
        flashNotice('err', 'Site update failed.');
        setLocalSites(sites);
        return;
      }
      await onDataRefresh();
    } catch {
      setLocalSites(sites);
      flashNotice('err', 'Failed to reach server.');
    }
  };

  const handleAddSite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const backupUrls = sBackups
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      const res = await fetch('/api/admin/sites', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          name: sName,
          url: sUrl,
          backupUrls,
          category: sCategory,
          isp: sIsp || 'BDIX Network',
          description: sDesc,
          isPrimary: sPrimary,
          supportsEmbed: sEmbed,
          isBdixOnly: sBdixOnly,
          tags: [sCategory],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flashNotice('err', data.error || 'Could not add FTP site.');
        return;
      }
      setSName('');
      setSUrl('');
      setSBackups('');
      setSIsp('');
      setSDesc('');
      setSPrimary(false);
      await onDataRefresh();
      flashNotice('ok', `Added site "${data.site.name}".`);
    } catch {
      flashNotice('err', 'Failed to reach server.');
    }
  };

  const handleDeleteSite = async (id: string, name: string) => {
    try {
      const res = await fetch(`/api/admin/sites/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (!res.ok) {
        flashNotice('err', 'Could not delete site.');
        return;
      }
      await onDataRefresh();
      flashNotice('ok', `Removed "${name}".`);
    } catch {
      flashNotice('err', 'Failed to reach server.');
    }
  };

  const handleImportM3u = async (e: React.FormEvent) => {
    e.preventDefault();
    setImporting(true);
    try {
      const res = await fetch('/api/admin/import-m3u', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          sourceUrl: m3uText.trim() ? '' : m3uUrl,
          m3uText,
          sourceLabel: m3uLabel || 'M3U Import',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flashNotice('err', data.error || 'Import failed.');
        return;
      }
      setM3uText('');
      await onDataRefresh();
      flashNotice('ok', `Imported ${data.added} new channels (parsed ${data.totalParsed} streams).`);
    } catch {
      flashNotice('err', 'Import request failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleSyncStcPanel = async () => {
    setStcSyncing(true);
    try {
      const res = await fetch('/api/admin/sync-stc-panel', {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) {
        flashNotice('err', data.error || 'STC Panel sync failed.');
        return;
      }
      await onDataRefresh();
      flashNotice('ok', `Synced ${data.added} new channels from panel.stctvbd.com (fetched ${data.fetched}).`);
    } catch {
      flashNotice('err', 'Failed to reach STC Panel sync endpoint.');
    } finally {
      setStcSyncing(false);
    }
  };

  const persistChannelOrder = async (nextList: TVChannel[]) => {
    const stamped = nextList.map((ch, i) => ({ ...ch, order: i + 1 }));
    setLocalChannels(stamped);
    try {
      const res = await fetch('/api/admin/channels/reorder', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ orderedIds: stamped.map((c) => c.id) }),
      });
      if (!res.ok) {
        flashNotice('err', 'Could not save channel priority.');
        return;
      }
      await onDataRefresh();
      flashNotice('ok', 'Channel priority saved.');
    } catch {
      flashNotice('err', 'Network error reordering channels.');
    }
  };

  const handleSyncLogos = async () => {
    setSyncingLogos(true);
    try {
      const res = await fetch('/api/admin/logos/sync', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ force: false }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        channelsCached?: number;
        channelsMatched?: number;
        sitesCached?: number;
      } | null;
      if (!res.ok || !data?.ok) {
        flashNotice('err', 'Logo sync failed.');
        return;
      }
      await onDataRefresh();
      flashNotice(
        'ok',
        `Logos synced: ${data.channelsCached ?? 0}/${data.channelsMatched ?? 0} TVs, ${data.sitesCached ?? 0} sites cached.`
      );
    } catch {
      flashNotice('err', 'Network error syncing logos.');
    } finally {
      setSyncingLogos(false);
    }
  };

  const handleReorderChannels = async (fromId: string, toId: string) => {
    if (fromId === toId) return;
    const list = [...localChannels];
    const fromIdx = list.findIndex((c) => c.id === fromId);
    const toIdx = list.findIndex((c) => c.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    await persistChannelOrder(list);
  };

  const handleMoveChannel = async (id: string, target: 'up' | 'down' | 'top') => {
    const list = [...localChannels];
    const idx = list.findIndex((c) => c.id === id);
    if (idx === -1) return;
    const toIdx = target === 'top' ? 0 : target === 'up' ? Math.max(0, idx - 1) : Math.min(list.length - 1, idx + 1);
    if (toIdx === idx) return;
    const [moved] = list.splice(idx, 1);
    list.splice(toIdx, 0, moved);
    await persistChannelOrder(list);
  };

  const persistSiteOrder = async (nextList: BdixSite[]) => {
    const stamped = nextList.map((s, i) => ({ ...s, order: i + 1 }));
    setLocalSites(stamped);
    try {
      const res = await fetch('/api/admin/sites/reorder', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ orderedIds: stamped.map((s) => s.id) }),
      });
      if (!res.ok) {
        flashNotice('err', 'Could not save site priority.');
        return;
      }
      await onDataRefresh();
      flashNotice('ok', 'Site priority saved.');
    } catch {
      flashNotice('err', 'Network error reordering sites.');
    }
  };

  const handleReorderSites = async (fromId: string, toId: string) => {
    if (fromId === toId) return;
    const list = [...localSites];
    const fromIdx = list.findIndex((s) => s.id === fromId);
    const toIdx = list.findIndex((s) => s.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    await persistSiteOrder(list);
  };

  const handleMoveSite = async (id: string, target: 'up' | 'down' | 'top') => {
    const list = [...localSites];
    const idx = list.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const toIdx = target === 'top' ? 0 : target === 'up' ? Math.max(0, idx - 1) : Math.min(list.length - 1, idx + 1);
    if (toIdx === idx) return;
    const [moved] = list.splice(idx, 1);
    list.splice(toIdx, 0, moved);
    await persistSiteOrder(list);
  };

  const handleSaveApkAndSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingApk(true);
    try {
      const [r1, r2] = await Promise.all([
        fetch('/api/admin/apk-release', {
          method: 'PUT',
          headers: authHeaders(),
          body: JSON.stringify(apkForm),
        }),
        fetch('/api/admin/settings', {
          method: 'PUT',
          headers: authHeaders(),
          body: JSON.stringify(settingsForm),
        }),
      ]);
      if (!r1.ok || !r2.ok) {
        const d = !r1.ok ? await r1.json() : await r2.json();
        flashNotice('err', d.error || 'Save failed.');
        return;
      }
      await onDataRefresh();
      flashNotice('ok', 'APK release links & server settings saved.');
    } catch {
      flashNotice('err', 'Failed to save settings.');
    } finally {
      setSavingApk(false);
    }
  };

  const handleResetSeed = async () => {
    try {
      const res = await fetch('/api/admin/reset-seed', {
        method: 'POST',
        headers: authHeaders(),
      });
      if (!res.ok) {
        flashNotice('err', 'Could not reset seed data.');
        return;
      }
      await onDataRefresh();
      flashNotice('ok', 'Restored default Bangladesh BDIX catalog.');
    } catch {
      flashNotice('err', 'Reset request failed.');
    }
  };

  if (authStatus.loading) {
    return (
      <div className="rounded-2xl bg-[#11151B] border border-white/8 p-10 text-center text-sm text-slate-400">
        Loading admin access status...
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <div className="max-w-md mx-auto py-8">
        <form
          onSubmit={handleAuthSubmit}
          className="rounded-2xl bg-[#11151B] border border-white/10 p-6 sm:p-8 space-y-5"
        >
          <div className="space-y-2">
            <div className="w-11 h-11 rounded-xl bg-[#F97316]/15 text-[#F97316] flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="font-display text-2xl font-semibold text-white">
              {authStatus.configured ? 'FanTa Admin Sign In' : 'Claim FanTa Admin Password'}
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              {authStatus.configured
                ? 'Enter your server admin password to manage Live TV channels, BDIX FTP servers, M3U playlists, and APK release links.'
                : 'First-run setup: create an admin password (at least 6 characters). It is hashed on the server with scrypt and locks once claimed.'}
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="admin-pw" className="block text-xs font-medium text-slate-300">
              {authStatus.configured ? 'Admin Password' : 'New Admin Password'}
            </label>
            <input
              id="admin-pw"
              type="password"
              required
              minLength={authStatus.configured ? 1 : 6}
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Enter password"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B0E] border border-white/12 text-sm text-white placeholder:text-slate-500 focus:border-[#F97316] focus:outline-none"
            />
          </div>

          {authError && (
            <p className="text-xs text-rose-400 font-medium">{authError}</p>
          )}

          <button
            type="submit"
            disabled={authBusy}
            className="w-full py-3 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-sm font-medium text-white transition-colors disabled:opacity-60"
          >
            {authBusy
              ? 'Verifying...'
              : authStatus.configured
                ? 'Sign In to Admin'
                : 'Save Password & Enter Admin'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/8">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white">
            FanTa Admin Panel
          </h1>
          <p className="text-xs text-slate-400 mt-1 tabular-nums">
            {channels.length} channels · {sites.length} BDIX sites · Persisted on server
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="/api/export/playlist.m3u8"
            download="fanta-bdix-channels.m3u8"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export M3U8
          </a>
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {notice && (
        <div
          className={`px-4 py-3 rounded-xl text-xs font-medium border ${
            notice.kind === 'ok'
              ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/12 border-rose-500/30 text-rose-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'channels', label: `Channels (${channels.length})` },
            { id: 'sites', label: `FTP Sites (${sites.length})` },
            { id: 'm3u', label: 'M3U Upload & Sync' },
            { id: 'customize', label: 'Customize & Layout' },
            { id: 'apk', label: 'APK & Settings' },
          ] as { id: AdminSubTab; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSubTab(tab.id)}
            className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              subTab === tab.id
                ? 'bg-[#F97316] text-white'
                : 'bg-[#141922] text-slate-300 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab: Channels */}
      {subTab === 'channels' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddChannel}
            className="rounded-2xl bg-[#11151B] border border-white/10 p-5 space-y-4"
          >
            <h2 className="font-display text-base font-semibold text-white">Add TV Channel</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                required
                placeholder="Channel name (e.g. T Sports HD)"
                value={chName}
                onChange={(e) => setChName(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="number"
                placeholder="Channel # (auto)"
                value={chNumber}
                onChange={(e) => setChNumber(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
              <select
                value={chCategory}
                onChange={(e) => setChCategory(e.target.value as ChannelCategory)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white"
              >
                {CHANNEL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={chKind}
                onChange={(e) => setChKind(e.target.value as StreamKind)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white"
              >
                <option value="hls">HLS Stream (.m3u8)</option>
                <option value="video">Direct Video (.mp4 / .mkv)</option>
                <option value="embed">Web Portal (Inside Frame)</option>
              </select>
              <input
                type="url"
                required
                placeholder="Stream or Portal URL (http/https)"
                value={chStreamUrl}
                onChange={(e) => setChStreamUrl(e.target.value)}
                className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="url"
                placeholder="Backup stream URL (optional)"
                value={chBackupUrl}
                onChange={(e) => setChBackupUrl(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="text"
                placeholder="Source label"
                value={chSourceName}
                onChange={(e) => setChSourceName(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={chFeatured}
                    onChange={(e) => setChFeatured(e.target.checked)}
                    className="accent-[#F97316]"
                  />
                  Mark as Featured
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={chPrimary}
                    onChange={(e) => setChPrimary(e.target.checked)}
                    className="accent-[#F97316]"
                  />
                  Pin as Primary
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={chDownloadable}
                    onChange={(e) => setChDownloadable(e.target.checked)}
                    className="accent-[#F97316]"
                  />
                  Show Download Button
                </label>
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Channel
              </button>
            </div>
          </form>

          {/* Filter & Search Bar for Drag-and-Drop Channel Priority */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'all', label: `All (${localChannels.length})` },
                  { id: 'featured', label: `Featured (${localChannels.filter((c) => c.isFeatured).length})` },
                  { id: 'primary', label: `Primary (${localChannels.filter((c) => c.isPrimary).length})` },
                  { id: 'hidden', label: `Hidden (${localChannels.filter((c) => !c.isActive).length})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setChFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    chFilter === f.id
                      ? 'bg-[#F97316] text-white'
                      : 'bg-[#141922] text-slate-300 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSyncLogos()}
                disabled={syncingLogos}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141922] hover:bg-[#1C2332] border border-white/10 text-xs font-medium text-[#FDBA74] whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingLogos ? 'animate-spin' : ''}`} />
                {syncingLogos ? 'Syncing...' : 'Sync Logos'}
              </button>
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={chSearch}
                  onChange={(e) => setChSearch(e.target.value)}
                  placeholder="Filter channels..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500 focus:border-[#F97316] focus:outline-none"
                />
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-400">
            Drag rows by the handle (or use Top / Up / Down on mobile) to set channel priority. Star any channel to feature it first.
          </p>

          <div className="rounded-2xl bg-[#11151B] border border-white/10 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-slate-400">
                <tr>
                  <th className="py-3 px-4 font-medium">Priority / #</th>
                  <th className="py-3 px-4 font-medium">Channel</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">URL</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {localChannels
                  .filter((ch) => {
                    if (chFilter === 'featured' && !ch.isFeatured) return false;
                    if (chFilter === 'primary' && !ch.isPrimary) return false;
                    if (chFilter === 'hidden' && ch.isActive) return false;
                    const q = chSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      ch.name.toLowerCase().includes(q) ||
                      ch.category.toLowerCase().includes(q) ||
                      String(ch.number).includes(q)
                    );
                  })
                  .map((ch) => {
                    const realIdx = localChannels.findIndex((x) => x.id === ch.id);
                    return (
                      <tr
                        key={ch.id}
                        draggable
                        onDragStart={() => setDragChId(ch.id)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverChId !== ch.id) setDragOverChId(ch.id);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragChId) void handleReorderChannels(dragChId, ch.id);
                          setDragChId(null);
                          setDragOverChId(null);
                        }}
                        onDragEnd={() => {
                          setDragChId(null);
                          setDragOverChId(null);
                        }}
                        className={`transition-colors ${
                          dragOverChId === ch.id
                            ? 'bg-[#F97316]/18'
                            : dragChId === ch.id
                              ? 'opacity-45'
                              : !ch.isActive
                                ? 'opacity-55 hover:bg-white/[0.03]'
                                : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <td className="py-2.5 px-4 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className="inline-flex items-center gap-1 cursor-grab active:cursor-grabbing"
                              title="Drag to set priority"
                            >
                              <GripVertical className="w-3.5 h-3.5 text-slate-500" />
                              <span className="text-[11px] text-slate-500">#{realIdx + 1}</span>
                            </span>
                            <span className="text-slate-600">·</span>
                            <span>{ch.number}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-white font-medium whitespace-nowrap">
                          {ch.name}
                          {ch.isFeatured && (
                            <span className="ml-2 text-[10px] font-semibold uppercase text-amber-300">
                              Featured
                            </span>
                          )}
                          {ch.isPrimary && (
                            <span className="ml-2 text-[10px] font-semibold uppercase text-[#F97316]">
                              Primary
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-slate-300">{ch.category}</td>
                        <td className="py-2.5 px-4 text-slate-400 font-mono max-w-[200px] truncate">
                          {ch.streamUrl}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleToggleChannelFlag(ch, 'isFeatured')}
                              title={ch.isFeatured ? 'Remove from Featured' : 'Mark as Featured'}
                              aria-label={ch.isFeatured ? 'Remove from Featured' : 'Mark as Featured'}
                              className={`p-1.5 rounded-lg transition-colors ${
                                ch.isFeatured
                                  ? 'bg-amber-400/20 text-amber-300'
                                  : 'text-slate-500 hover:text-amber-300 hover:bg-white/6'
                              }`}
                            >
                              <Star className={`w-3.5 h-3.5 ${ch.isFeatured ? 'fill-current' : ''}`} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleMoveChannel(ch.id, 'top')}
                              disabled={realIdx === 0}
                              title="Move to top"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/6 disabled:opacity-25"
                            >
                              <ChevronsUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleMoveChannel(ch.id, 'up')}
                              disabled={realIdx === 0}
                              title="Move up"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/6 disabled:opacity-25"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleMoveChannel(ch.id, 'down')}
                              disabled={realIdx === localChannels.length - 1}
                              title="Move down"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/6 disabled:opacity-25"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleChannelFlag(ch, 'isPrimary')}
                              className="px-2 py-1 rounded-lg text-[11px] text-slate-300 hover:text-[#F97316] hover:bg-white/6 transition-colors"
                            >
                              {ch.isPrimary ? 'Unpin' : 'Pin'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleChannelFlag(ch, 'isActive')}
                              className="px-2 py-1 rounded-lg text-[11px] text-slate-300 hover:text-white hover:bg-white/6 transition-colors"
                            >
                              {ch.isActive ? 'Hide' : 'Show'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteChannel(ch.id, ch.name)}
                              aria-label={`Delete ${ch.name}`}
                              className="p-1.5 rounded-lg text-rose-400 hover:text-rose-300 hover:bg-white/6"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: FTP Sites */}
      {subTab === 'sites' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddSite}
            className="rounded-2xl bg-[#11151B] border border-white/10 p-5 space-y-4"
          >
            <h2 className="font-display text-base font-semibold text-white">
              Add BDIX FTP or Entertainment Site
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <input
                type="text"
                required
                placeholder="Site name"
                value={sName}
                onChange={(e) => setSName(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="url"
                required
                placeholder="Primary URL (http://... or https://...)"
                value={sUrl}
                onChange={(e) => setSUrl(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
              <select
                value={sCategory}
                onChange={(e) => setSCategory(e.target.value as SiteCategory)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white"
              >
                {SITE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="ISP / Network (e.g. Sam Online)"
                value={sIsp}
                onChange={(e) => setSIsp(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="text"
                placeholder="Mirror URLs (comma separated)"
                value={sBackups}
                onChange={(e) => setSBackups(e.target.value)}
                className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="text"
                placeholder="Short description"
                value={sDesc}
                onChange={(e) => setSDesc(e.target.value)}
                className="sm:col-span-2 lg:col-span-3 px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sPrimary}
                    onChange={(e) => setSPrimary(e.target.checked)}
                    className="accent-[#F97316]"
                  />
                  Pin as Primary
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sEmbed}
                    onChange={(e) => setSEmbed(e.target.checked)}
                    className="accent-[#F97316]"
                  />
                  Inside-App Frame
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sBdixOnly}
                    onChange={(e) => setSBdixOnly(e.target.checked)}
                    className="accent-[#F97316]"
                  />
                  BDIX ISP Network
                </label>
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Site
              </button>
            </div>
          </form>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="text-[11px] text-slate-400">
              Drag rows (or use Top / Up / Down) to prioritize which FTP & media portals appear first.
            </p>
            <div className="relative sm:w-60">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={siteSearch}
                onChange={(e) => setSiteSearch(e.target.value)}
                placeholder="Filter sites..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500 focus:border-[#F97316] focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-2xl bg-[#11151B] border border-white/10 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-slate-400">
                <tr>
                  <th className="py-3 px-4 font-medium">Priority / Name</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">ISP</th>
                  <th className="py-3 px-4 font-medium">URL</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {localSites
                  .filter((site) => {
                    const q = siteSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      site.name.toLowerCase().includes(q) ||
                      site.category.toLowerCase().includes(q) ||
                      site.isp.toLowerCase().includes(q)
                    );
                  })
                  .map((site) => {
                    const realIdx = localSites.findIndex((x) => x.id === site.id);
                    return (
                      <tr
                        key={site.id}
                        draggable
                        onDragStart={() => setDragSiteId(site.id)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverSiteId !== site.id) setDragOverSiteId(site.id);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragSiteId) void handleReorderSites(dragSiteId, site.id);
                          setDragSiteId(null);
                          setDragOverSiteId(null);
                        }}
                        onDragEnd={() => {
                          setDragSiteId(null);
                          setDragOverSiteId(null);
                        }}
                        className={`transition-colors ${
                          dragOverSiteId === site.id
                            ? 'bg-[#F97316]/18'
                            : dragSiteId === site.id
                              ? 'opacity-45'
                              : !site.isActive
                                ? 'opacity-55 hover:bg-white/[0.03]'
                                : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <td className="py-2.5 px-4 text-white font-medium whitespace-nowrap">
                          <span
                            className="inline-flex items-center gap-1.5 cursor-grab active:cursor-grabbing"
                            title="Drag to set priority"
                          >
                            <GripVertical className="w-3.5 h-3.5 text-slate-500" />
                            <span className="font-mono text-[11px] text-slate-500">#{realIdx + 1}</span>
                            <span>{site.name}</span>
                          </span>
                          {site.isPrimary && (
                            <span className="ml-2 text-[10px] font-semibold uppercase text-[#F97316]">
                              Primary
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-slate-300">{site.category}</td>
                        <td className="py-2.5 px-4 text-slate-400">{site.isp}</td>
                        <td className="py-2.5 px-4 text-slate-400 font-mono max-w-[200px] truncate">
                          {site.url}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleMoveSite(site.id, 'top')}
                              disabled={realIdx === 0}
                              title="Move to top"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/6 disabled:opacity-25"
                            >
                              <ChevronsUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleMoveSite(site.id, 'up')}
                              disabled={realIdx === 0}
                              title="Move up"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/6 disabled:opacity-25"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleMoveSite(site.id, 'down')}
                              disabled={realIdx === localSites.length - 1}
                              title="Move down"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/6 disabled:opacity-25"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleSiteFlag(site, 'isPrimary')}
                              className="px-2 py-1 rounded-lg text-[11px] text-slate-300 hover:text-[#F97316] hover:bg-white/6 transition-colors"
                            >
                              {site.isPrimary ? 'Unpin' : 'Pin'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleSiteFlag(site, 'isActive')}
                              className="px-2 py-1 rounded-lg text-[11px] text-slate-300 hover:text-white hover:bg-white/6 transition-colors"
                            >
                              {site.isActive ? 'Hide' : 'Show'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteSite(site.id, site.name)}
                              aria-label={`Delete ${site.name}`}
                              className="p-1.5 rounded-lg text-rose-400 hover:text-rose-300 hover:bg-white/6"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: APK & Bulk M3U Upload / Import */}
      {subTab === 'm3u' && (
        <div className="space-y-6">
          <M3uUploadManager
            token={token}
            playlists={playlists}
            onDataRefresh={onDataRefresh}
            onNotice={flashNotice}
          />
          <div className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-4 max-w-3xl">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 className="font-display text-lg font-semibold text-white">
                  STC TV BD Panel Live Sync
                </h2>
                <p className="text-xs text-slate-400">
                  Detected from <span className="font-mono text-slate-200">STC_Phone.apk</span> (<span className="font-mono text-slate-200">com.foysaltechtv.stctv</span>). Channels load dynamically from <span className="font-mono text-slate-200">{stcStatus.panelUrl}/v130/all_tv_channel_by_category</span>.
                </p>
              </div>
              <span
                className={`text-xs font-medium ${
                  stcStatus.keyConfigured ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {stcStatus.keyConfigured ? 'API Key Ready' : 'Set STC_PANEL_API_KEY in .env'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleSyncStcPanel()}
              disabled={stcSyncing || !stcStatus.keyConfigured}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${stcSyncing ? 'animate-spin' : ''}`} />
              {stcSyncing ? 'Syncing STC Panel...' : 'Sync Channels from panel.stctvbd.com'}
            </button>
          </div>
          <ApkChannelImporter
            token={token}
            onImported={onDataRefresh}
            onNotice={flashNotice}
          />
          <form
            onSubmit={handleImportM3u}
            className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-5 max-w-3xl"
          >
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-white">
              Sync Public IPTV / BDIX M3U8 Playlist
            </h2>
            <p className="text-xs text-slate-400">
              Import channels from a public GitHub/IPTV-Org playlist URL or paste any raw M3U file directly from your local BDIX portal.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setM3uUrl('https://iptv-org.github.io/iptv/countries/bd.m3u');
                setM3uLabel('IPTV-Org BD');
              }}
              className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs text-slate-200"
            >
              Preset: Bangladesh (iptv-org)
            </button>
            <button
              type="button"
              onClick={() => {
                setM3uUrl('https://iptv-org.github.io/iptv/languages/ben.m3u');
                setM3uLabel('IPTV-Org Bangla');
              }}
              className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs text-slate-200"
            >
              Preset: Bengali Language
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="url"
              value={m3uUrl}
              onChange={(e) => setM3uUrl(e.target.value)}
              placeholder="https://.../playlist.m3u"
              className="sm:col-span-2 px-3 py-2.5 rounded-xl bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
            />
            <input
              type="text"
              value={m3uLabel}
              onChange={(e) => setM3uLabel(e.target.value)}
              placeholder="Source label"
              className="px-3 py-2.5 rounded-xl bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs text-slate-400">
              Or paste raw M3U text (overrides URL above)
            </label>
            <textarea
              rows={7}
              value={m3uText}
              onChange={(e) => setM3uText(e.target.value)}
              placeholder={`#EXTM3U\n#EXTINF:-1 group-title="News",Somoy News\nhttps://example.com/somoy.m3u8`}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B0E] border border-white/12 text-xs font-mono text-white placeholder:text-slate-600"
            />
          </div>

          <button
            type="submit"
            disabled={importing}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors disabled:opacity-60"
          >
            {importing ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            {importing ? 'Importing...' : 'Import Channels'}
          </button>
          </form>
        </div>
      )}

      {/* Tab: Customize & Drag-Drop Layout */}
      {subTab === 'customize' && (
        <AdminCustomizer
          token={token}
          settings={settings}
          onDataRefresh={onDataRefresh}
          onNotice={flashNotice}
        />
      )}

      {/* Tab: APK & Settings */}
      {subTab === 'apk' && (
        <form
          onSubmit={handleSaveApkAndSettings}
          className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-6 max-w-3xl"
        >
          <div className="space-y-4">
            <h2 className="font-display text-lg font-semibold text-white">
              APK Release & Reference Links
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1.5 text-xs text-slate-300">
                <span>App Name</span>
                <input
                  type="text"
                  value={apkForm.appName}
                  onChange={(e) => setApkForm({ ...apkForm, appName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-white"
                />
              </label>
              <label className="space-y-1.5 text-xs text-slate-300">
                <span>Version Name / Code</span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={apkForm.versionName}
                    onChange={(e) => setApkForm({ ...apkForm, versionName: e.target.value })}
                    className="flex-1 px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-white"
                  />
                  <input
                    type="number"
                    value={apkForm.versionCode}
                    onChange={(e) =>
                      setApkForm({ ...apkForm, versionCode: Number(e.target.value) || 1 })
                    }
                    className="w-24 px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-white font-mono"
                  />
                </div>
              </label>
              <label className="sm:col-span-2 space-y-1.5 text-xs text-slate-300">
                <span>Reference APK Folder (Google Drive)</span>
                <input
                  type="url"
                  value={apkForm.referenceApkFolderUrl}
                  onChange={(e) =>
                    setApkForm({ ...apkForm, referenceApkFolderUrl: e.target.value })
                  }
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-white font-mono"
                />
              </label>
              <label className="sm:col-span-2 space-y-1.5 text-xs text-slate-300">
                <span>GitHub Repository URL</span>
                <input
                  type="url"
                  value={apkForm.githubRepoUrl}
                  onChange={(e) => setApkForm({ ...apkForm, githubRepoUrl: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-white font-mono"
                />
              </label>
              <label className="space-y-1.5 text-xs text-slate-300">
                <span>Mobile APK Direct Download URL</span>
                <input
                  type="url"
                  value={apkForm.apkDownloadUrl}
                  onChange={(e) => setApkForm({ ...apkForm, apkDownloadUrl: e.target.value })}
                  placeholder="https://github.com/.../releases/download/.../fanta.apk"
                  className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-white font-mono"
                />
              </label>
              <label className="space-y-1.5 text-xs text-slate-300">
                <span>Smart TV APK Direct Download URL</span>
                <input
                  type="url"
                  value={apkForm.tvApkDownloadUrl}
                  onChange={(e) => setApkForm({ ...apkForm, tvApkDownloadUrl: e.target.value })}
                  placeholder="Optional Leanback TV APK URL"
                  className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-white font-mono"
                />
              </label>
              <label className="sm:col-span-2 space-y-1.5 text-xs text-slate-300">
                <span>Release Notes</span>
                <textarea
                  rows={3}
                  value={apkForm.changelog}
                  onChange={(e) => setApkForm({ ...apkForm, changelog: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-white"
                />
              </label>
            </div>
          </div>

          <div className="pt-4 border-t border-white/8 space-y-3">
            <h3 className="font-display text-base font-semibold text-white">Default Behavior</h3>
            <div className="flex flex-wrap gap-6 text-xs text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settingsForm.autoSortReachable}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, autoSortReachable: e.target.checked })
                  }
                  className="accent-[#F97316]"
                />
                Always sort working sites first
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settingsForm.autoCheckOnLaunch}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, autoCheckOnLaunch: e.target.checked })
                  }
                  className="accent-[#F97316]"
                />
                Auto-probe network on launch
              </label>
            </div>
            <label className="block max-w-xs space-y-1.5 text-xs text-slate-300">
              <span>Default Player Zoom</span>
              <select
                value={settingsForm.defaultPlayerZoom}
                onChange={(e) =>
                  setSettingsForm({
                    ...settingsForm,
                    defaultPlayerZoom: e.target.value as AppSettings['defaultPlayerZoom'],
                  })
                }
                className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-white"
              >
                <option value="fit">Fit Screen</option>
                <option value="cover">Fill / Crop</option>
                <option value="zoom125">Zoom 1.25×</option>
                <option value="zoom150">Zoom 1.5×</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={handleResetSeed}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/6 hover:bg-white/12 text-xs font-medium text-slate-300 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore Default Catalog
            </button>
            <button
              type="submit"
              disabled={savingApk}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors disabled:opacity-60"
            >
              <Check className="w-4 h-4" />
              {savingApk ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};

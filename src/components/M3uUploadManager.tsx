import { FileAudio, Power, RefreshCw, Trash2, UploadCloud } from 'lucide-react';
import React, { useRef, useState } from 'react';
import type { M3uPlaylistSource } from '../types.ts';

interface M3uUploadManagerProps {
  token: string | null;
  playlists: M3uPlaylistSource[];
  onDataRefresh: () => Promise<void>;
  onNotice: (kind: 'ok' | 'err', text: string) => void;
}

function countStreamsPreview(text: string): number {
  const flussonicMatches = text.match(/^\s*stream\s+[^\s{]+\s*\{/gim);
  if (flussonicMatches && flussonicMatches.length > 0) {
    return flussonicMatches.length;
  }
  const lines = text.split(/\r?\n/);
  let count = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (line && !line.startsWith('#') && /^(ts)?https?:\/\//i.test(line)) {
      count++;
    }
  }
  return count;
}

export const M3uUploadManager: React.FC<M3uUploadManagerProps> = ({
  token,
  playlists,
  onDataRefresh,
  onNotice,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const [playlistLabel, setPlaylistLabel] = useState('');
  const [rawContent, setRawContent] = useState('');
  const [previewCount, setPreviewCount] = useState(0);
  const [replacePrevious, setReplacePrevious] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  });

  const handleFile = async (file: File) => {
    if (file.size > 4 * 1024 * 1024) {
      onNotice('err', 'File is too large (max 4 MB).');
      return;
    }
    try {
      const text = await file.text();
      const count = countStreamsPreview(text);
      if (count === 0) {
        onNotice('err', 'No stream links or Flussonic blocks found in that file.');
        return;
      }
      setFileName(file.name);
      setPlaylistLabel(file.name.replace(/\.(m3u8?|txt|conf)$/i, '').slice(0, 48));
      setRawContent(text);
      setPreviewCount(count);
    } catch {
      onNotice('err', 'Could not read the selected file.');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawContent.trim()) {
      onNotice('err', 'Choose or drop an .m3u / .m3u8 file first.');
      return;
    }
    setUploading(true);
    try {
      const res = await fetch('/api/admin/upload-m3u', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          fileName: fileName || 'playlist.m3u',
          sourceLabel: playlistLabel || fileName || 'Uploaded M3U',
          m3uText: rawContent,
          replacePrevious,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotice('err', data.error || 'Upload failed.');
        return;
      }
      setFileName('');
      setPlaylistLabel('');
      setRawContent('');
      setPreviewCount(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await onDataRefresh();
      onNotice(
        'ok',
        `Uploaded "${data.playlist.name}" — added ${data.added} channels (parsed ${data.totalParsed}).`
      );
    } catch {
      onNotice('err', 'Network error during M3U upload.');
    } finally {
      setUploading(false);
    }
  };

  const handleTogglePlaylist = async (pl: M3uPlaylistSource) => {
    setBusyId(pl.id);
    try {
      const res = await fetch(`/api/admin/playlists/${encodeURIComponent(pl.id)}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ enabled: !pl.enabled }),
      });
      if (!res.ok) {
        onNotice('err', 'Could not update playlist state.');
        return;
      }
      await onDataRefresh();
      onNotice('ok', `"${pl.name}" ${!pl.enabled ? 'enabled' : 'disabled'}.`);
    } catch {
      onNotice('err', 'Failed to reach server.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePlaylist = async (pl: M3uPlaylistSource) => {
    setBusyId(pl.id);
    try {
      const res = await fetch(`/api/admin/playlists/${encodeURIComponent(pl.id)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (!res.ok) {
        onNotice('err', 'Could not delete playlist.');
        return;
      }
      await onDataRefresh();
      onNotice('ok', `Deleted playlist "${pl.name}" and its channels.`);
    } catch {
      onNotice('err', 'Failed to reach server.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <form
        onSubmit={handleUpload}
        className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-5"
      >
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold text-white">
            Upload M3U / M3U8 File
          </h2>
          <p className="text-xs text-slate-400">
            Upload any <span className="font-mono text-slate-200">.m3u</span>,{' '}
            <span className="font-mono text-slate-200">.m3u8</span>, or{' '}
            <span className="font-mono text-slate-200">.txt</span> playlist file directly from your device. Channels are saved on your server and grouped so you can turn the whole list on or off anytime.
          </p>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`rounded-xl border-2 border-dashed p-6 sm:p-8 text-center cursor-pointer transition-colors ${
            dragging
              ? 'border-[#F97316] bg-[#F97316]/10'
              : 'border-white/15 bg-[#090B0E] hover:border-[#F97316]/60'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".m3u,.m3u8,.txt,.conf,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
            }}
          />
          <UploadCloud className="w-8 h-8 text-[#F97316] mx-auto mb-2.5" />
          {fileName ? (
            <div className="space-y-1">
              <p className="text-sm font-medium text-white font-mono truncate">{fileName}</p>
              <p className="text-xs text-emerald-400 tabular-nums">
                Ready to upload · {previewCount} stream links detected
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-sm font-medium text-white">
                Drag & drop your M3U / Flussonic config here, or click to browse
              </p>
              <p className="text-xs text-slate-500">Supports .m3u, .m3u8, .txt, .conf (up to 500 channels)</p>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="block text-[11px] font-medium text-slate-400">
            Or paste M3U / Flussonic / raw stream URLs (including tshttp://)
          </label>
          <textarea
            value={rawContent}
            onChange={(e) => {
              const text = e.target.value;
              setRawContent(text);
              setPreviewCount(countStreamsPreview(text));
              if (!playlistLabel && text.trim()) setPlaylistLabel('Custom IPTV List');
            }}
            rows={4}
            placeholder={'#EXTM3U\n#EXTINF:-1,My Channel\nhttp://example.com:80/live/stream.ts'}
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B0E] border border-white/12 text-xs font-mono text-white placeholder:text-slate-600 focus:border-[#F97316] focus:outline-none"
          />
          {rawContent && previewCount > 0 && (
            <p className="text-[11px] text-emerald-400 tabular-nums">
              {previewCount} stream{previewCount === 1 ? '' : 's'} detected locally
            </p>
          )}
        </div>

        {rawContent && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <input
              type="text"
              value={playlistLabel}
              onChange={(e) => setPlaylistLabel(e.target.value)}
              placeholder="Playlist name (e.g. My Local TV)"
              className="px-3.5 py-2.5 rounded-xl bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
            />
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={replacePrevious}
                onChange={(e) => setReplacePrevious(e.target.checked)}
                className="accent-[#F97316]"
              />
              Replace older channels if same playlist name
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={uploading || !rawContent}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors disabled:opacity-50"
          >
            {uploading ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileAudio className="w-3.5 h-3.5" />
            )}
            {uploading ? 'Uploading...' : 'Upload & Activate Playlist'}
          </button>
          {rawContent && (
            <button
              type="button"
              onClick={() => {
                setFileName('');
                setPlaylistLabel('');
                setRawContent('');
                setPreviewCount(0);
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
              className="px-4 py-2.5 rounded-xl bg-white/6 hover:bg-white/12 text-xs text-slate-300"
            >
              Clear
            </button>
          )}
        </div>
      </form>

      {/* Active Playlists Manager */}
      <div className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-white">
            Saved Playlists ({playlists.length})
          </h3>
          <span className="text-[11px] text-slate-400">
            Toggle any playlist ON / OFF live
          </span>
        </div>

        {playlists.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">
            No uploaded playlists yet. Drop an .m3u file above to manage it here.
          </p>
        ) : (
          <div className="divide-y divide-white/8">
            {playlists.map((pl) => (
              <div
                key={pl.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-white truncate">
                    {pl.name}{' '}
                    <span
                      className={`ml-2 text-[11px] font-normal ${
                        pl.enabled ? 'text-emerald-400' : 'text-slate-500'
                      }`}
                    >
                      {pl.enabled ? 'Active' : 'Hidden'}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-400 truncate tabular-nums">
                    {pl.channelCount} channels · {pl.kind === 'upload' ? pl.fileName || 'File Upload' : 'URL Sync'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === pl.id}
                    onClick={() => void handleTogglePlaylist(pl)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      pl.enabled
                        ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                        : 'bg-white/8 text-slate-300 hover:bg-white/15'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    {pl.enabled ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === pl.id}
                    onClick={() => void handleDeletePlaylist(pl)}
                    aria-label={`Delete ${pl.name}`}
                    className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/12 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

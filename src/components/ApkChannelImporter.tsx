import { Check, FileArchive, RefreshCw, Upload } from 'lucide-react';
import React, { useRef, useState } from 'react';
import {
  extractChannelsFromApkFile,
  type ExtractedChannel,
} from '../utils/apkChannelExtractor.ts';

interface ApkChannelImporterProps {
  token: string | null;
  onImported: () => Promise<void>;
  onNotice: (kind: 'ok' | 'err', text: string) => void;
}

export const ApkChannelImporter: React.FC<ApkChannelImporterProps> = ({
  token,
  onImported,
  onNotice,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [fileName, setFileName] = useState('');
  const [scannedFiles, setScannedFiles] = useState<string[]>([]);
  const [foundChannels, setFoundChannels] = useState<ExtractedChannel[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setScanning(true);
    setFileName(file.name);
    setFoundChannels([]);
    setScannedFiles([]);
    try {
      const result = await extractChannelsFromApkFile(file);
      setScannedFiles(result.scannedFiles);
      setFoundChannels(result.channels);
      setSelectedUrls(new Set(result.channels.map((c) => c.streamUrl)));
      if (result.channels.length === 0) {
        onNotice(
          'err',
          `Scanned ${result.scannedFiles.length} text files inside "${file.name}" but no plain stream URLs were found. If channels are encrypted or loaded from a remote API, paste the raw list or API URL below.`
        );
      } else {
        onNotice(
          'ok',
          `Found ${result.channels.length} TV streams inside "${file.name}" — ready to import.`
        );
      }
    } catch {
      onNotice('err', 'Could not read that file. Upload a valid .apk, .zip, .m3u, .m3u8, .json, or .txt file.');
    } finally {
      setScanning(false);
    }
  };

  const toggleUrl = (url: string) => {
    setSelectedUrls((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  const handleImportSelected = async () => {
    const chosen = foundChannels.filter((c) => selectedUrls.has(c.streamUrl));
    if (chosen.length === 0) return;
    setImporting(true);
    try {
      const res = await fetch('/api/admin/channels-bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ channels: chosen }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotice('err', data.error || 'Import failed.');
        return;
      }
      await onImported();
      onNotice('ok', `Imported ${data.added} local TV channels into FanTa.`);
      setFoundChannels([]);
      setSelectedUrls(new Set());
      setFileName('');
    } catch {
      onNotice('err', 'Failed to reach server during import.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="rounded-2xl bg-[#11151B] border border-[#F97316]/30 p-6 space-y-5 max-w-3xl">
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <FileArchive className="w-5 h-5 text-[#F97316]" />
          <h2 className="font-display text-lg font-semibold text-white">
            Extract TV Channels Directly from Your APK
          </h2>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          Drop your <span className="font-mono text-slate-200">.apk</span> (from your Google Drive folder), <span className="font-mono text-slate-200">.m3u/.m3u8</span>, <span className="font-mono text-slate-200">.json</span>, or <span className="font-mono text-slate-200">.txt</span> TV file here. FanTa scans it locally inside your browser — keeping all local BDIX IPs intact — and lets you import every working channel in one click.
        </p>
      </div>

      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void handleFile(e.dataTransfer.files?.[0]);
        }}
        className="rounded-xl border border-dashed border-white/20 bg-[#090B0E] p-6 text-center space-y-3"
      >
        <input
          ref={inputRef}
          type="file"
          accept=".apk,.zip,.m3u,.m3u8,.json,.txt,.xml,.csv"
          onChange={(e) => void handleFile(e.target.files?.[0])}
          className="hidden"
        />
        <p className="text-sm text-slate-300">
          {scanning
            ? `Scanning ${fileName}...`
            : fileName
              ? `Scanned: ${fileName} (${scannedFiles.length} entries)`
              : 'Drag & drop your APK or local TV playlist file here'}
        </p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={scanning}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/16 text-xs font-medium text-white transition-colors disabled:opacity-60"
        >
          {scanning ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          {scanning ? 'Extracting Channels...' : 'Choose APK / TV File'}
        </button>
      </div>

      {foundChannels.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-300 tabular-nums">
              Selected {selectedUrls.size} of {foundChannels.length} discovered streams
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSelectedUrls(
                    selectedUrls.size === foundChannels.length
                      ? new Set()
                      : new Set(foundChannels.map((c) => c.streamUrl))
                  )
                }
                className="text-xs text-slate-400 hover:text-white"
              >
                {selectedUrls.size === foundChannels.length ? 'Clear All' : 'Select All'}
              </button>
              <button
                type="button"
                disabled={importing || selectedUrls.size === 0}
                onClick={() => void handleImportSelected()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors disabled:opacity-60"
              >
                {importing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                Import {selectedUrls.size} Channels
              </button>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto rounded-xl border border-white/8 divide-y divide-white/6 bg-[#090B0E]">
            {foundChannels.map((ch) => {
              const checked = selectedUrls.has(ch.streamUrl);
              return (
                <label
                  key={ch.streamUrl}
                  className="flex items-center gap-3 px-3.5 py-2.5 text-xs hover:bg-white/[0.04] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleUrl(ch.streamUrl)}
                    className="accent-[#F97316] shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-white truncate">{ch.name}</p>
                    <p className="font-mono text-[11px] text-slate-400 truncate">
                      {ch.streamUrl}
                    </p>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0">{ch.category}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { DEFAULT_FEATURES, DEFAULT_HOME_SECTIONS } from '../data/seedData.ts';
import type { AppSettings, FeatureFlags, HomeSectionConfig } from '../types.ts';

interface AdminCustomizerProps {
  token: string | null;
  settings: AppSettings;
  onDataRefresh: () => Promise<void>;
  onNotice: (kind: 'ok' | 'err', text: string) => void;
}

const ACCENT_PRESETS = [
  { label: 'FanTa Orange', hex: '#F97316' },
  { label: 'Cinema Red', hex: '#EF4444' },
  { label: 'Emerald', hex: '#10B981' },
  { label: 'Electric Blue', hex: '#3B82F6' },
  { label: 'Violet', hex: '#8B5CF6' },
  { label: 'Rose Pink', hex: '#EC4899' },
];

const FEATURE_META: { key: keyof FeatureFlags; label: string; hint: string }[] = [
  { key: 'showAnnouncement', label: 'Announcement Banner', hint: 'Top notice bar across the app' },
  { key: 'showTvModeButton', label: 'TV Mode Button', hint: 'Smart TV remote D-pad toggle in top bar' },
  { key: 'showFtpTab', label: 'FTP Sites Tab', hint: 'Show or hide the BDIX FTP hub navigation tab' },
  { key: 'showDownloadsTab', label: 'Downloads / Saved Tab', hint: 'Show or hide APK download & favorites tab' },
  { key: 'showQuickSwitchRail', label: 'Quick Switch Rail', hint: 'Horizontal swipe channel strip below player' },
  { key: 'showServerShowcase', label: 'BDIX Content Cards', hint: 'Category-wise DiscoveryFTP / CircleFTP showcase' },
  { key: 'showSearchBar', label: 'Channel Search Bar', hint: 'Allow users to search channels by name or number' },
  { key: 'showNetworkScanner', label: 'Network Scanner', hint: 'Allow manual & auto reachability scanning' },
  { key: 'showMiniPlayer', label: 'Floating Mini Player', hint: 'Keep live TV playing when switching tabs' },
  { key: 'showSpotlights', label: 'Explore Spotlights', hint: 'Editorial News / Sports / Cinema cards' },
  { key: 'showFooter', label: 'App Footer', hint: 'Show bottom links and M3U8 export link' },
];

export const AdminCustomizer: React.FC<AdminCustomizerProps> = ({
  token,
  settings,
  onDataRefresh,
  onNotice,
}) => {
  const [sections, setSections] = useState<HomeSectionConfig[]>(
    settings.homeSections && settings.homeSections.length > 0
      ? settings.homeSections
      : DEFAULT_HOME_SECTIONS
  );
  const [features, setFeatures] = useState<FeatureFlags>({
    ...DEFAULT_FEATURES,
    ...(settings.features || {}),
  });
  const [appTagline, setAppTagline] = useState(settings.appTagline || '');
  const [announcementText, setAnnouncementText] = useState(settings.announcementText || '');
  const [accentColor, setAccentColor] = useState(settings.accentColor || '#F97316');

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  // Add custom section form
  const [customTitle, setCustomTitle] = useState('');
  const [customSubtitle, setCustomSubtitle] = useState('');
  const [customBody, setCustomBody] = useState('');
  const [customActionLabel, setCustomActionLabel] = useState('');
  const [customActionUrl, setCustomActionUrl] = useState('');
  const [customAccent, setCustomAccent] = useState('#F97316');

  useEffect(() => {
    setSections(
      settings.homeSections && settings.homeSections.length > 0
        ? [...settings.homeSections].sort((a, b) => a.order - b.order)
        : DEFAULT_HOME_SECTIONS.map((s) => ({ ...s }))
    );
    setFeatures({ ...DEFAULT_FEATURES, ...(settings.features || {}) });
    setAppTagline(settings.appTagline || '');
    setAnnouncementText(settings.announcementText || '');
    setAccentColor(settings.accentColor || '#F97316');
  }, [settings]);

  const moveSection = (from: number, to: number) => {
    if (to < 0 || to >= sections.length || from === to) return;
    setSections((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next.map((item, idx) => ({ ...item, order: idx }));
    });
  };

  const handleDrop = (targetIdx: number) => {
    if (dragIndex !== null && dragIndex !== targetIdx) {
      moveSection(dragIndex, targetIdx);
    }
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const updateSection = (id: string, patch: Partial<HomeSectionConfig>) => {
    setSections((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const deleteSection = (id: string) => {
    setSections((prev) =>
      prev.filter((s) => s.id !== id).map((s, idx) => ({ ...s, order: idx }))
    );
  };

  const handleAddCustomSection = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customTitle.trim()) {
      onNotice('err', 'Please enter a section title.');
      return;
    }
    const newSec: HomeSectionConfig = {
      id: `sec-custom-${Date.now().toString(36)}`,
      type: 'custom',
      title: customTitle.trim(),
      subtitle: customSubtitle.trim() || undefined,
      customBody: customBody.trim() || undefined,
      customActionLabel: customActionLabel.trim() || undefined,
      customActionUrl: customActionUrl.trim() || undefined,
      customAccentHex: customAccent,
      enabled: true,
      order: sections.length,
    };
    setSections((prev) => [...prev, newSec]);
    setCustomTitle('');
    setCustomSubtitle('');
    setCustomBody('');
    setCustomActionLabel('');
    setCustomActionUrl('');
    onNotice('ok', `Added "${newSec.title}". Drag to arrange, then click Save & Publish.`);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          appTagline,
          announcementText,
          accentColor,
          features,
          homeSections: sections.map((s, idx) => ({ ...s, order: idx })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotice('err', data.error || 'Could not save layout.');
        return;
      }
      await onDataRefresh();
      onNotice('ok', 'Layout, features & theme published live.');
    } catch {
      onNotice('err', 'Failed to save customization.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetLayout = () => {
    setSections(DEFAULT_HOME_SECTIONS.map((s) => ({ ...s })));
    setFeatures({ ...DEFAULT_FEATURES });
    setAccentColor('#F97316');
    onNotice('ok', 'Loaded default layout. Click Save & Publish to apply.');
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Top Save Bar */}
      <div className="rounded-2xl bg-[#11151B] border border-white/10 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-white">
            Full App Customizer
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Drag & drop sections, turn features on or off, add custom blocks, and change theme color live.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetLayout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-slate-200 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-medium text-white transition-colors disabled:opacity-60"
          >
            <Check className="w-4 h-4" />
            {saving ? 'Publishing...' : 'Save & Publish'}
          </button>
        </div>
      </div>

      {/* Drag-and-Drop Homepage Sections */}
      <div className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-base font-semibold text-white">
            Homepage Sections (Drag & Drop)
          </h3>
          <span className="text-[11px] text-slate-400">
            Drag grip icon or use arrows to reorder
          </span>
        </div>

        <div className="space-y-2.5">
          {sections.map((sec, idx) => (
            <div
              key={sec.id}
              draggable
              onDragStart={() => setDragIndex(idx)}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverIndex !== idx) setDragOverIndex(idx);
              }}
              onDragLeave={() => {
                if (dragOverIndex === idx) setDragOverIndex(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                handleDrop(idx);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setDragOverIndex(null);
              }}
              className={`rounded-xl border p-3.5 transition-all ${
                dragOverIndex === idx
                  ? 'border-[#F97316] bg-[#F97316]/10'
                  : dragIndex === idx
                    ? 'border-white/30 bg-[#1B2230] opacity-70'
                    : sec.enabled
                      ? 'border-white/10 bg-[#0B0E14]'
                      : 'border-white/6 bg-[#090B0E] opacity-60'
              }`}
            >
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className="cursor-grab active:cursor-grabbing text-slate-500 hover:text-slate-200 p-1"
                  title="Drag to reorder"
                >
                  <GripVertical className="w-4 h-4" />
                </span>

                <div className="flex-1 min-w-[180px] grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={sec.title}
                    onChange={(e) => updateSection(sec.id, { title: e.target.value })}
                    className="px-2.5 py-1.5 rounded-lg bg-[#141922] border border-white/10 text-xs font-medium text-white"
                  />
                  <input
                    type="text"
                    value={sec.subtitle || ''}
                    placeholder="Optional subtitle"
                    onChange={(e) => updateSection(sec.id, { subtitle: e.target.value })}
                    className="px-2.5 py-1.5 rounded-lg bg-[#141922] border border-white/10 text-xs text-slate-300 placeholder:text-slate-500"
                  />
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveSection(idx, idx - 1)}
                    aria-label="Move up"
                    className="p-1.5 rounded-lg bg-white/6 hover:bg-white/14 text-slate-300 disabled:opacity-30"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === sections.length - 1}
                    onClick={() => moveSection(idx, idx + 1)}
                    aria-label="Move down"
                    className="p-1.5 rounded-lg bg-white/6 hover:bg-white/14 text-slate-300 disabled:opacity-30"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSection(sec.id, { enabled: !sec.enabled })}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-medium transition-colors min-w-[46px] ${
                      sec.enabled
                        ? 'bg-emerald-500/18 text-emerald-300 hover:bg-emerald-500/28'
                        : 'bg-white/8 text-slate-400 hover:bg-white/15'
                    }`}
                  >
                    {sec.enabled ? 'On' : 'Off'}
                  </button>
                  {sec.type === 'custom' && (
                    <button
                      type="button"
                      onClick={() => deleteSection(sec.id)}
                      aria-label="Remove custom section"
                      className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/12"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {sec.type === 'custom' && (
                <div className="mt-2.5 pl-8 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={sec.customBody || ''}
                    placeholder="Body text"
                    onChange={(e) => updateSection(sec.id, { customBody: e.target.value })}
                    className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-[#141922] border border-white/10 text-xs text-slate-200"
                  />
                  <input
                    type="url"
                    value={sec.customActionUrl || ''}
                    placeholder="Button URL (https://...)"
                    onChange={(e) => updateSection(sec.id, { customActionUrl: e.target.value })}
                    className="px-2.5 py-1.5 rounded-lg bg-[#141922] border border-white/10 text-xs font-mono text-slate-200"
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Add Custom Section */}
      <form
        onSubmit={handleAddCustomSection}
        className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-4"
      >
        <h3 className="font-display text-base font-semibold text-white">
          Add Custom Section
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            type="text"
            required
            placeholder="Section Title (e.g. Weekend Cricket Live)"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
          />
          <input
            type="text"
            placeholder="Subtitle (optional)"
            value={customSubtitle}
            onChange={(e) => setCustomSubtitle(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
          />
          <textarea
            rows={2}
            placeholder="Description / announcement text"
            value={customBody}
            onChange={(e) => setCustomBody(e.target.value)}
            className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
          />
          <input
            type="text"
            placeholder="Button label (optional, e.g. Open Link)"
            value={customActionLabel}
            onChange={(e) => setCustomActionLabel(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs text-white placeholder:text-slate-500"
          />
          <div className="flex items-center gap-2">
            <input
              type="url"
              placeholder="Button URL (http:// or https://)"
              value={customActionUrl}
              onChange={(e) => setCustomActionUrl(e.target.value)}
              className="flex-1 px-3 py-2 rounded-lg bg-[#090B0E] border border-white/12 text-xs font-mono text-white placeholder:text-slate-500"
            />
            <input
              type="color"
              value={customAccent}
              onChange={(e) => setCustomAccent(e.target.value)}
              aria-label="Custom section accent color"
              className="w-10 h-9 rounded-lg bg-transparent border border-white/15 cursor-pointer"
            />
          </div>
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/16 text-xs font-medium text-white transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Section to Homepage
        </button>
      </form>

      {/* Feature ON/OFF Switches */}
      <div className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-4">
        <h3 className="font-display text-base font-semibold text-white">
          App Features (On / Off)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {FEATURE_META.map((item) => {
            const on = Boolean(features[item.key]);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  setFeatures((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                }
                className={`p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                  on
                    ? 'bg-[#151A24] border-[#F97316]/40'
                    : 'bg-[#090B0E] border-white/8 opacity-70'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{item.label}</p>
                  <p className="text-[11px] text-slate-400 truncate">{item.hint}</p>
                </div>
                <span
                  className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                    on ? 'bg-[#F97316]' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white transition-transform mt-0.5 ${
                      on ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Branding, Announcement & Theme Accent */}
      <div className="rounded-2xl bg-[#11151B] border border-white/10 p-6 space-y-5">
        <h3 className="font-display text-base font-semibold text-white">
          Branding, Notice Bar & Theme Color
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="space-y-1.5 text-xs text-slate-300 sm:col-span-2">
            <span>Homepage Tagline</span>
            <input
              type="text"
              value={appTagline}
              onChange={(e) => setAppTagline(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B0E] border border-white/12 text-white"
            />
          </label>
          <label className="space-y-1.5 text-xs text-slate-300 sm:col-span-2">
            <span>Announcement Banner Text (turn on "Announcement Banner" above to show)</span>
            <input
              type="text"
              value={announcementText}
              onChange={(e) => setAnnouncementText(e.target.value)}
              placeholder="e.g. Live match tonight at 7:30 PM — check T Sports HD!"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B0E] border border-white/12 text-white placeholder:text-slate-500"
            />
          </label>
        </div>
        <div className="space-y-2.5">
          <span className="block text-xs text-slate-300">Theme Accent Color</span>
          <div className="flex flex-wrap items-center gap-2.5">
            {ACCENT_PRESETS.map((preset) => (
              <button
                key={preset.hex}
                type="button"
                onClick={() => setAccentColor(preset.hex)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                  accentColor.toUpperCase() === preset.hex.toUpperCase()
                    ? 'border-white bg-white/12 text-white'
                    : 'border-white/10 bg-[#090B0E] text-slate-300 hover:border-white/25'
                }`}
              >
                <span
                  className="w-3 h-3 rounded-full"
                  style={{ backgroundColor: preset.hex }}
                />
                {preset.label}
              </button>
            ))}
            <input
              type="color"
              value={accentColor}
              onChange={(e) => setAccentColor(e.target.value)}
              aria-label="Custom theme accent color"
              className="w-9 h-8 rounded-lg bg-transparent border border-white/15 cursor-pointer"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

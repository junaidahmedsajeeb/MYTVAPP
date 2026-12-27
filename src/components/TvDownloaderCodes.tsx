import { Check, Copy, Search, Tv } from 'lucide-react';
import React, { useMemo, useState } from 'react';

type CodeCategory = 'All' | 'Movies & Series' | 'Sports & TV' | 'Video & Tools' | 'Strong 8K';

interface DownloaderCodeEntry {
  name: string;
  code: string;
  category: Exclude<CodeCategory, 'All'>;
  note: string;
}

const DOWNLOADER_CODES: DownloaderCodeEntry[] = [
  { name: 'SportzX TV', code: '5699355', category: 'Sports & TV', note: 'Live sports channels' },
  { name: 'Streamfire', code: '6647940', category: 'Sports & TV', note: 'Global live TV' },
  { name: 'Sportsfire', code: '1047903', category: 'Sports & TV', note: 'Live matches & sports' },
  { name: 'Bee TV', code: '9973102', category: 'Movies & Series', note: 'Movies & shows' },
  { name: 'Streamflix', code: '6551265', category: 'Movies & Series', note: 'Movies & series' },
  { name: 'HDO Box', code: '863280', category: 'Movies & Series', note: 'Cinema library' },
  { name: 'Onstream', code: '597576', category: 'Movies & Series', note: 'Direct HD movies' },
  { name: 'Stremio', code: '3864889', category: 'Movies & Series', note: 'Addon media hub' },
  { name: 'Kodi', code: '79952', category: 'Video & Tools', note: 'Media center' },
  { name: 'Tizentube', code: '6366500', category: 'Video & Tools', note: 'TV video client' },
  { name: 'Smartube', code: '28544', category: 'Video & Tools', note: 'Android TV video player' },
  { name: 'Appstore', code: '730116', category: 'Video & Tools', note: 'TV app catalog' },
  { name: '8k Tivimate', code: '6762447', category: 'Strong 8K', note: 'Strong 8K update' },
  { name: '8k Prime', code: '1050263', category: 'Strong 8K', note: 'Strong 8K update' },
  { name: '8k Plus', code: '1240456', category: 'Strong 8K', note: 'Strong 8K update' },
  { name: '8k Vip+', code: '6883465', category: 'Strong 8K', note: 'Strong 8K update' },
];

const CATEGORIES: CodeCategory[] = ['All', 'Movies & Series', 'Sports & TV', 'Video & Tools', 'Strong 8K'];

export const TvDownloaderCodes: React.FC = () => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CodeCategory>('All');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DOWNLOADER_CODES.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.code.includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [query, category]);

  const handleCopy = (code: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(code).catch(() => {});
    }
    setCopiedCode(code);
    window.setTimeout(() => {
      setCopiedCode((prev) => (prev === code ? null : prev));
    }, 1500);
  };

  return (
    <section className="rounded-2xl sm:rounded-3xl bg-[#11151D] border border-white/10 p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <h2 className="font-display text-base sm:text-lg font-semibold text-white flex items-center gap-2">
            <Tv className="w-4 h-4 text-[#F97316] shrink-0" />
            Firestick &amp; Android TV Downloader Codes
          </h2>
          <p className="text-xs text-slate-400">
            Enter any code inside the Downloader app on your TV or Firestick.
          </p>
        </div>

        <div className="relative w-full sm:w-56 shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find app or code..."
            className="w-full h-9 pl-8 pr-3 rounded-xl bg-white/[0.06] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:border-[#F97316] focus:outline-none"
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll pb-0.5">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
              category === cat
                ? 'bg-[#F97316] text-white'
                : 'bg-white/[0.06] text-slate-300 hover:text-white hover:bg-white/[0.12]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p className="text-xs text-slate-400 py-4 text-center">No matching Downloader codes found.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {filtered.map((entry) => {
            const isCopied = copiedCode === entry.code;
            return (
              <button
                key={entry.code}
                type="button"
                onClick={() => handleCopy(entry.code)}
                className="group flex items-center justify-between gap-3 rounded-xl bg-[#0B0F17] hover:bg-[#141A26] border border-white/8 hover:border-[#F97316]/45 px-3.5 py-3 text-left transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white truncate">{entry.name}</p>
                  <p className="text-[11px] text-slate-400 truncate">{entry.note}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-xs font-semibold text-[#FDBA74] tabular-nums tracking-wider bg-[#F97316]/12 border border-[#F97316]/25 px-2 py-1 rounded-lg">
                    {entry.code}
                  </span>
                  <span className="text-slate-400 group-hover:text-white transition-colors">
                    {isCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};

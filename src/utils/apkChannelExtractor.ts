import JSZip from 'jszip';
import type { ChannelCategory, StreamKind } from '../types.ts';

export interface ExtractedChannel {
  name: string;
  streamUrl: string;
  category: ChannelCategory;
  kind: StreamKind;
  sourceName: string;
  filePath: string;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function guessCategory(text: string): ChannelCategory {
  const s = text.toLowerCase();
  if (/news|somoy|jamuna|ekattor|independent|dbc|atn|71|24/.test(s)) return 'News';
  if (/sport|cricket|football|t-sport|tsport|gtv|sony ten|star sport|ptv/.test(s)) return 'Sports';
  if (/movie|cinema|flix|hbo|zee cinema|star gold|sony max/.test(s)) return 'Movies';
  if (/kid|cartoon|nick|disney|pogo|duronto|sony yay/.test(s)) return 'Kids';
  if (/islam|madani|peace|makkah|madina|quran/.test(s)) return 'Islamic';
  if (/music|gaan|mtv|9xm|b4u/.test(s)) return 'Music';
  if (/bangla|btv|ntv|rtv|channel i|maasranga|deepto|boishakhi|desh|nagorik|banglavision/.test(s)) {
    return 'Bangla';
  }
  if (/drama|natok|ent|star jalsha|zee bangla|colors|sony|star plus/.test(s)) {
    return 'Entertainment';
  }
  return 'International';
}

function guessKind(url: string): StreamKind {
  const lower = url.toLowerCase();
  if (lower.includes('.m3u8') || lower.includes('.m3u') || lower.includes('/live/')) return 'hls';
  if (/\.(mp4|mkv|webm|mov|ts)(\?|$)/.test(lower)) return 'video';
  return 'hls';
}

function labelFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1] || u.hostname;
    const cleaned = last
      .replace(/\.(m3u8|m3u|mp4|mkv|ts|php|html)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    if (cleaned && cleaned.toLowerCase() !== 'chunks' && cleaned.toLowerCase() !== 'index') {
      return cleaned.slice(0, 48);
    }
    const prev = parts[parts.length - 2];
    if (prev) return prev.replace(/[_-]+/g, ' ').slice(0, 48);
    return u.hostname;
  } catch {
    return 'Local TV Channel';
  }
}

export function extractChannelsFromText(
  content: string,
  filePath: string,
  sourceName = 'Local APK'
): ExtractedChannel[] {
  const found: ExtractedChannel[] = [];
  const seen = new Set<string>();

  const pushItem = (name: string, streamUrl: string, group = '') => {
    const trimmedUrl = streamUrl.trim().replace(/[",';)}\]]+$/, '');
    if (!isValidHttpUrl(trimmedUrl) || seen.has(trimmedUrl)) return;
    // Skip obvious non-stream asset/schema URLs inside APK metadata
    if (
      /schemas\.android\.com|w3\.org|google\.com\/|googleapis\.com|fonts\.g|gstatic\.com|apache\.org|xmlns|github\.com\/.*\.md|play\.google\.com|facebook\.com|youtube\.com\/channel|\.png$|\.jpg$|\.jpeg$|\.webp$|\.svg$|\.css$|\.js$/i.test(
        trimmedUrl
      )
    ) {
      return;
    }
    seen.add(trimmedUrl);
    const safeName = (name || labelFromUrl(trimmedUrl)).replace(/\s+/g, ' ').trim().slice(0, 60);
    found.push({
      name: safeName,
      streamUrl: trimmedUrl,
      category: guessCategory(`${group} ${safeName}`),
      kind: guessKind(trimmedUrl),
      sourceName,
      filePath,
    });
  };

  // 1) Try JSON parsing first (handles Android TV channel list JSON files cleanly)
  const trimmed = content.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const walk = (node: unknown, parentGroup = '') => {
        if (Array.isArray(node)) {
          for (const item of node) walk(item, parentGroup);
          return;
        }
        if (node && typeof node === 'object') {
          const obj = node as Record<string, unknown>;
          const group =
            String(obj.category || obj.group || obj.groupTitle || obj.type || parentGroup || '');
          const name = String(obj.name || obj.title || obj.channel || obj.channelName || obj.label || '');
          const possibleUrl =
            obj.streamUrl ||
            obj.stream_url ||
            obj.url ||
            obj.link ||
            obj.src ||
            obj.m3u8 ||
            obj.stream ||
            obj.videoUrl ||
            obj.hls;
          if (typeof possibleUrl === 'string' && isValidHttpUrl(possibleUrl)) {
            pushItem(name, possibleUrl, group);
          }
          for (const v of Object.values(obj)) {
            if (v && typeof v === 'object') walk(v, group);
          }
        }
      };
      walk(parsed);
      if (found.length > 0) return found;
    } catch {
      // Fall through to line/regex parsing
    }
  }

  // 2) M3U / M3U8 parsing
  if (content.includes('#EXTINF')) {
    const lines = content.split(/\r?\n/);
    let pendingName = '';
    let pendingGroup = '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF')) {
        const gMatch = line.match(/group-title="([^"]*)"/i);
        pendingGroup = gMatch ? gMatch[1] : '';
        const comma = line.lastIndexOf(',');
        pendingName = comma >= 0 ? line.slice(comma + 1).trim() : '';
      } else if (!line.startsWith('#') && isValidHttpUrl(line)) {
        pushItem(pendingName, line, pendingGroup);
        pendingName = '';
        pendingGroup = '';
      }
    }
    if (found.length > 0) return found;
  }

  // 3) Fallback regex scan for raw http(s) stream URLs inside TXT / XML / config files
  const urlMatches = content.match(/https?:\/\/[^\s"'<>\\)]+/gi) || [];
  for (const rawUrl of urlMatches) {
    if (
      /\.m3u8|\.m3u|\.mp4|\.mkv|\.ts|\/live\/|\/stream|:\d{2,5}\/|^(https?:\/\/(10\.|12\.|172\.|192\.168\.|103\.))/i.test(
        rawUrl
      )
    ) {
      pushItem('', rawUrl);
    }
  }

  return found;
}

/**
 * Reads an Android APK (or ZIP) completely inside the browser,
 * extracts local TV playlists from assets/ and res/raw/, and returns discovered channels.
 */
export async function extractChannelsFromApkFile(file: File): Promise<{
  scannedFiles: string[];
  channels: ExtractedChannel[];
}> {
  const lowerName = file.name.toLowerCase();

  // Direct text/playlist upload (.m3u, .m3u8, .json, .txt, .xml)
  if (!lowerName.endsWith('.apk') && !lowerName.endsWith('.zip')) {
    const text = await file.text();
    const channels = extractChannelsFromText(text, file.name, file.name.slice(0, 32));
    return { scannedFiles: [file.name], channels };
  }

  const zip = await JSZip.loadAsync(file);
  const scannedFiles: string[] = [];
  const allChannels: ExtractedChannel[] = [];
  const seen = new Set<string>();

  const candidates = Object.keys(zip.files).filter((path) => {
    const entry = zip.files[path];
    if (entry.dir) return false;
    const p = path.toLowerCase();
    const inInterestingDir =
      p.startsWith('assets/') || p.startsWith('res/raw/') || p.endsWith('.m3u') || p.endsWith('.m3u8');
    const isTextLike = /\.(m3u8|m3u|json|txt|xml|csv|cfg|conf|ini|js|html)$/i.test(p);
    return inInterestingDir && isTextLike;
  });

  // Limit huge binary scans cleanly
  for (const path of candidates.slice(0, 120)) {
    try {
      const content = await zip.files[path].async('string');
      if (!content || content.length > 2_000_000) continue;
      scannedFiles.push(path);
      const extracted = extractChannelsFromText(
        content,
        path,
        file.name.replace(/\.(apk|zip)$/i, '').slice(0, 28) || 'APK Local TV'
      );
      for (const ch of extracted) {
        if (!seen.has(ch.streamUrl)) {
          seen.add(ch.streamUrl);
          allChannels.push(ch);
        }
      }
    } catch {
      // Skip unreadable entries
    }
  }

  return { scannedFiles, channels: allChannels };
}

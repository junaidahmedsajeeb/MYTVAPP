import { execFile, spawn } from 'child_process';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import type { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_FEATURES,
  DEFAULT_HOME_SECTIONS,
  INITIAL_DATABASE,
} from './src/data/seedData.ts';
import type {
  ApkReleaseConfig,
  AppSettings,
  BdixSite,
  ChannelCategory,
  FanTaDatabase,
  FeatureFlags,
  HomeSectionConfig,
  HomeSectionType,
  M3uPlaylistSource,
  SiteCategory,
  StreamKind,
  TVChannel,
} from './src/types.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.resolve(DATA_DIR, 'fanta-db.json');

// Session store held strictly in server memory (12-hour TTL)
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const sessions = new Map<string, number>();

const VALID_CHANNEL_CATEGORIES: Set<ChannelCategory> = new Set([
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
]);

const VALID_STREAM_KINDS: Set<StreamKind> = new Set(['hls', 'video', 'embed']);

const VALID_SITE_CATEGORIES: Set<SiteCategory> = new Set([
  'Primary Portal',
  'Live TV',
  'Movies & Series',
  'FTP Storage',
  'Emby / Jellyfin',
  'IPTV Playlist',
  'Directory',
]);

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadDatabase(): FanTaDatabase {
  ensureDataDir();
  if (!fs.existsSync(DB_FILE)) {
    const seeded: FanTaDatabase = JSON.parse(JSON.stringify(INITIAL_DATABASE));
    saveDatabase(seeded);
    return seeded;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<FanTaDatabase>;
    const rawSettings: Partial<AppSettings> = parsed.settings || {};
    const mergedSettings: AppSettings = {
      ...INITIAL_DATABASE.settings,
      ...rawSettings,
      features: {
        ...DEFAULT_FEATURES,
        ...(rawSettings.features || {}),
      },
      homeSections:
        Array.isArray(rawSettings.homeSections) && rawSettings.homeSections.length > 0
          ? rawSettings.homeSections
          : DEFAULT_HOME_SECTIONS.map((s) => ({ ...s })),
    };
    let didMigrate = false;
    const removedDeadSeedSites = new Set([
      'site-ctgmovies',
      'site-beeflix',
      'site-ftpserverbd',
      'site-github-bdix-iptv',
    ]);
    const rawLoadedSites = Array.isArray(parsed.sites) ? parsed.sites : INITIAL_DATABASE.sites;
    const loadedSites = rawLoadedSites.filter((s) => !removedDeadSeedSites.has(s.id));
    if (loadedSites.length !== rawLoadedSites.length) {
      didMigrate = true;
    }
    if (!loadedSites.some((s) => s.id === 'site-moviehaat' || s.url.includes('moviehaat.net'))) {
      const movieHaatSeed = INITIAL_DATABASE.sites.find((s) => s.id === 'site-moviehaat');
      if (movieHaatSeed) {
        loadedSites.splice(2, 0, { ...movieHaatSeed });
        didMigrate = true;
      }
    }
    for (const s of loadedSites) {
      if (s.id === 'site-showtime' || s.url.includes('showtimebd.com')) {
        if (!s.isPrimary) {
          s.isPrimary = true;
          didMigrate = true;
        }
      }
      if (s.id === 'site-stctvbd' || s.url.includes('stctvbd.com')) {
        const backups = Array.isArray(s.backupUrls) ? [...s.backupUrls] : [];
        if (!backups.includes('http://stream.stctvbd.com:8080')) {
          backups.unshift('http://stream.stctvbd.com:8080');
          s.backupUrls = backups;
          didMigrate = true;
        }
      }
    }
    const legacySeedIds = new Set([
      'ch-stctvbd',
      'ch-stcfunbd',
      'ch-somoy-news',
      'ch-jamuna-tv',
      'ch-independent-tv',
      'ch-ntv',
      'ch-channel-i',
      'ch-ekattor',
      'ch-atn-news',
      'ch-news24',
      'ch-maasranga',
      'ch-rtv',
      'ch-banglavision',
      'ch-btv',
      'ch-tsports',
      'ch-gtv-portal',
      'ch-mux-test',
      'ch-sintel-demo',
      'ch-al-jazeera',
      'ch-dw-english',
    ]);
    let loadedChannels = Array.isArray(parsed.channels)
      ? parsed.channels
      : INITIAL_DATABASE.channels.map((c) => ({ ...c }));
    if (!loadedChannels.some((c) => c.id.startsWith('ch-stc-'))) {
      const customChannels = loadedChannels.filter(
        (c) => !legacySeedIds.has(c.id) || Boolean(c.playlistId),
      );
      loadedChannels = [
        ...INITIAL_DATABASE.channels.map((c) => ({ ...c })),
        ...customChannels.map((c, idx) => ({
          ...c,
          order: INITIAL_DATABASE.channels.length + idx + 1,
        })),
      ];
      didMigrate = true;
    }

    // Add verified-online official/public BD live streams once if not already present
    if (!loadedChannels.some((c) => c.id.startsWith('ch-bd-'))) {
      const officialBdSeeds = INITIAL_DATABASE.channels.filter((c) => c.id.startsWith('ch-bd-'));
      if (officialBdSeeds.length > 0) {
        loadedChannels = [
          ...loadedChannels,
          ...officialBdSeeds.map((c, idx) => ({
            ...c,
            order: loadedChannels.length + idx + 1,
          })),
        ];
        didMigrate = true;
      }
    }

    // Add verified-online Documentary / Kids / Islamic / Sports channels from user-shared playlists
    const existingChannelIds = new Set(loadedChannels.map((c) => c.id));
    const pubSeeds = INITIAL_DATABASE.channels.filter(
      (c) => c.id.startsWith('ch-pub-') && !existingChannelIds.has(c.id)
    );
    if (pubSeeds.length > 0) {
      loadedChannels = [
        ...loadedChannels,
        ...pubSeeds.map((c, idx) => ({
          ...c,
          order: loadedChannels.length + idx + 1,
        })),
      ];
      didMigrate = true;
    }

    // Add user-shared playlist sources if missing
    const existingSiteIds = new Set(loadedSites.map((s) => s.id));
    for (const seedSite of INITIAL_DATABASE.sites) {
      if (
        (seedSite.id === 'site-free-tv-iptv' ||
          seedSite.id === 'site-nexonic-iptv' ||
          seedSite.id === 'site-shovo-iptv') &&
        !existingSiteIds.has(seedSite.id)
      ) {
        loadedSites.push({ ...seedSite });
        didMigrate = true;
      }
    }

    // Ensure Discovery Bangla is categorized under Documentary
    for (const ch of loadedChannels) {
      if (ch.id === 'ch-stc-131' && ch.category === 'International') {
        ch.category = 'Documentary';
        didMigrate = true;
      }
    }

    const rawFlussonicBase = (process.env.FLUSSONIC_BASE_URL || '').trim().replace(/\/+$/, '');
    if (rawFlussonicBase && /^https?:\/\//i.test(rawFlussonicBase)) {
      for (const ch of loadedChannels) {
        if (!ch.id.startsWith('ch-stc-')) continue;
        const streamKey = ch.id.slice('ch-stc-'.length);
        if (!/^\d+$/.test(streamKey)) continue;
        ch.streamUrl = `${rawFlussonicBase}/${streamKey}/index.m3u8`;
        ch.backupUrl = `${rawFlussonicBase}/${streamKey}/mpegts`;
      }
    }

    const resultDb: FanTaDatabase = {
      channels: loadedChannels,
      sites: loadedSites,
      playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
      apkRelease: parsed.apkRelease
        ? { ...INITIAL_DATABASE.apkRelease, ...parsed.apkRelease }
        : INITIAL_DATABASE.apkRelease,
      settings: mergedSettings,
      adminAuth: parsed.adminAuth,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
    if (didMigrate) {
      saveDatabase(resultDb);
    }
    return resultDb;
  } catch {
    return JSON.parse(JSON.stringify(INITIAL_DATABASE));
  }
}

function saveDatabase(db: FanTaDatabase): void {
  ensureDataDir();
  db.updatedAt = new Date().toISOString();
  const tempPath = path.resolve(DATA_DIR, `fanta-db.${process.pid}.${Date.now()}.tmp`);
  if (!tempPath.startsWith(DATA_DIR + path.sep) || !DB_FILE.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid database path');
  }
  fs.writeFileSync(tempPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tempPath, DB_FILE);
}

let db: FanTaDatabase = loadDatabase();

function hashWithSha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function hashPasswordScrypt(password: string, saltHex: string): string {
  return crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

function verifyPasswordScrypt(password: string, saltHex: string, expectedHashHex: string): boolean {
  const actual = Buffer.from(hashPasswordScrypt(password, saltHex), 'hex');
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

function isAdminConfigured(): boolean {
  return getEnvPasscode().length > 0 || Boolean(db.adminAuth?.passwordHash);
}

function verifyAdminPassword(candidate: string): boolean {
  if (!candidate || typeof candidate !== 'string') return false;
  const envPass = getEnvPasscode();
  if (envPass.length > 0) {
    return crypto.timingSafeEqual(hashWithSha256(candidate), hashWithSha256(envPass));
  }
  if (db.adminAuth?.passwordHash && db.adminAuth?.salt) {
    return verifyPasswordScrypt(candidate, db.adminAuth.salt, db.adminAuth.passwordHash);
  }
  return false;
}

function issueSessionToken(): string {
  const now = Date.now();
  for (const [tok, exp] of sessions.entries()) {
    if (exp <= now) sessions.delete(tok);
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, now + SESSION_TTL_MS);
  return token;
}

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim() || null;
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const expiresAt = sessions.get(token);
  if (!expiresAt || expiresAt <= Date.now()) {
    if (token) sessions.delete(token);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }
  next();
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (ipVersion === 6) {
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80') || lower === '::1') {
      return true;
    }
  }
  return false;
}

function sanitizeText(val: unknown, maxLen = 240): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function guessChannelCategory(groupTitle: string, name: string): ChannelCategory {
  const combined = `${groupTitle} ${name}`.toLowerCase();
  if (combined.includes('news') || combined.includes('somoy') || combined.includes('jamuna') || combined.includes('ekattor') || combined.includes('dbc')) return 'News';
  if (combined.includes('sport') || combined.includes('cricket') || combined.includes('football') || combined.includes('t-sport') || combined.includes('gtv')) return 'Sports';
  if (combined.includes('movie') || combined.includes('cinema') || combined.includes('flix')) return 'Movies';
  if (combined.includes('kid') || combined.includes('cartoon') || combined.includes('nick') || combined.includes('disney')) return 'Kids';
  if (combined.includes('islam') || combined.includes('madani') || combined.includes('peace')) return 'Islamic';
  if (combined.includes('music') || combined.includes('gaan') || combined.includes('mtv')) return 'Music';
  if (combined.includes('bangla') || combined.includes('bd') || combined.includes('btv')) return 'Bangla';
  if (combined.includes('ent') || combined.includes('drama') || combined.includes('natok')) return 'Entertainment';
  return 'International';
}

function normalizeStreamUrl(raw: string): string {
  return raw.trim().replace(/^tshttp:\/\//i, 'http://').replace(/^tshttps:\/\//i, 'https://');
}

function parseM3uPlaylist(m3uText: string, sourceLabel: string): Omit<TVChannel, 'id' | 'number'>[] {
  const parsed: Omit<TVChannel, 'id' | 'number'>[] = [];
  const makeInitials = (name: string) =>
    name
      .replace(/[^a-zA-Z0-9 ]/g, '')
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('')
      .slice(0, 3) || 'TV';

  const pushEntry = (name: string, group: string, rawUrl: string, backup?: string) => {
    const cleanUrl = normalizeStreamUrl(rawUrl);
    if (!isSafeHttpUrl(cleanUrl)) return;
    const cleanBackup = backup ? normalizeStreamUrl(backup) : undefined;
    const lower = cleanUrl.toLowerCase();
    const isRawTs = lower.endsWith('.ts') || lower.includes('/mpegts') || /^tshttps?:\/\//i.test(rawUrl.trim());
    const kind: StreamKind = lower.includes('.m3u8')
      ? 'hls'
      : lower.match(/\.(mp4|webm|mkv|mov)(\?|$)/)
        ? 'video'
        : isRawTs
          ? 'video'
          : 'hls';
    const finalName = name.trim() || new URL(cleanUrl).hostname;
    parsed.push({
      name: finalName.slice(0, 64),
      category: guessChannelCategory(group, finalName),
      streamUrl: cleanUrl,
      ...(cleanBackup && isSafeHttpUrl(cleanBackup) ? { backupUrl: cleanBackup } : {}),
      kind,
      quality: finalName.toLowerCase().includes('fhd') || finalName.toLowerCase().includes('1080') ? 'FHD' : 'HD',
      language:
        group.toLowerCase().includes('bangla') ||
        group.toLowerCase().includes('bd') ||
        /bangla|somoy|jamuna|ekattor|btv|atn|dbc|channel i|deepto|nagorik|duronto|jalsha/i.test(finalName)
          ? 'Bangla'
          : 'Multi',
      sourceName: sourceLabel.slice(0, 40),
      isActive: true,
      logoText: makeInitials(finalName),
      accentHex: '#F97316',
      description: `Imported from ${sourceLabel}.`,
    });
  };

  // Support Flussonic config blocks: stream <id> { input ...; title "..."; }
  if (/^\s*stream\s+\S+\s*\{/m.test(m3uText)) {
    const blockRegex = /stream\s+([^\s{]+)\s*\{([\s\S]*?)\}/gi;
    let m: RegExpExecArray | null;
    while ((m = blockRegex.exec(m3uText)) !== null && parsed.length < 500) {
      const streamKey = m[1].trim();
      const body = m[2];
      const inputs = Array.from(body.matchAll(/input\s+((?:ts)?https?:\/\/[^\s;]+)/gi)).map((x) => x[1].trim());
      if (inputs.length === 0) continue;
      const titleMatch = body.match(/title\s+(?:"([^"]+)"|'([^']+)'|([^\s;]+))/i);
      const title = (titleMatch?.[1] || titleMatch?.[2] || titleMatch?.[3] || `Channel ${streamKey}`).trim();
      pushEntry(title, '', inputs[0], inputs[1]);
    }
    if (parsed.length > 0) return parsed;
  }

  // Standard M3U / M3U8 or plain URL list (also supports tshttp://)
  const lines = m3uText.split(/\r?\n/);
  let pendingName = '';
  let pendingGroup = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      pendingGroup = groupMatch ? groupMatch[1].trim() : '';
      const commaIdx = line.lastIndexOf(',');
      pendingName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      continue;
    }
    if (line.startsWith('#')) continue;
    const normalized = normalizeStreamUrl(line);
    if (isSafeHttpUrl(normalized)) {
      pushEntry(pendingName, pendingGroup, line);
      pendingName = '';
      pendingGroup = '';
      if (parsed.length >= 500) break;
    }
  }
  return parsed;
}

const VALID_SECTION_TYPES: Set<HomeSectionType> = new Set([
  'hero',
  'player',
  'quickSwitch',
  'serverShowcase',
  'channelGrid',
  'spotlights',
  'custom',
]);

function sanitizeHexColor(val: unknown, fallback = '#F97316'): string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim())
    ? val.trim().toUpperCase()
    : fallback;
}

function buildM3uOutput(channels: TVChannel[]): string {
  const out = ['#EXTM3U'];
  for (const ch of channels) {
    if (!ch.isActive || ch.kind === 'embed' || !isSafeHttpUrl(ch.streamUrl)) continue;
    const safeName = ch.name.replace(/[\r\n,]/g, ' ');
    const safeCat = ch.category.replace(/[\r\n"]/g, '');
    out.push(`#EXTINF:-1 tvg-chno="${ch.number}" group-title="${safeCat}",${safeName}`);
    out.push(ch.streamUrl);
  }
  return out.join('\n') + '\n';
}

function stripSecrets(data: FanTaDatabase) {
  return {
    channels: data.channels,
    sites: data.sites,
    playlists: data.playlists || [],
    apkRelease: data.apkRelease,
    settings: data.settings,
    updatedAt: data.updatedAt,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  // Basic security headers (no X-Frame-Options so AI Studio preview iframe works)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Public bootstrap payload + Realtime sliding health tracker
  type ServerReachabilityEntry = {
    status: 'working' | 'slow' | 'unreachable';
    latencyMs?: number;
    segmentMs?: number;
    consecutiveOk?: number;
    consecutiveFail?: number;
    uptimePct?: number;
    healthyLongtime?: boolean;
    autoOff?: boolean;
    checkedAt: number;
    source: 'server';
  };
  type ChannelHealthStats = {
    consecutiveOk: number;
    consecutiveFail: number;
    history: boolean[];
    samplesMs: number[];
  };
  const HEALTH_FILE = path.resolve(DATA_DIR, 'channel-health.json');
  const loadPersistedHealth = (): {
    health: Map<string, ChannelHealthStats>;
    reachability: Record<string, ServerReachabilityEntry>;
  } => {
    const health = new Map<string, ChannelHealthStats>();
    let reachability: Record<string, ServerReachabilityEntry> = {};
    try {
      if (fs.existsSync(HEALTH_FILE)) {
        const raw = JSON.parse(fs.readFileSync(HEALTH_FILE, 'utf8')) as {
          stats?: Record<string, ChannelHealthStats>;
          reachability?: Record<string, ServerReachabilityEntry>;
        };
        if (raw.stats && typeof raw.stats === 'object') {
          for (const [k, v] of Object.entries(raw.stats)) {
            if (v && Array.isArray(v.history) && Array.isArray(v.samplesMs)) {
              health.set(k, v);
            }
          }
        }
        if (raw.reachability && typeof raw.reachability === 'object') {
          reachability = raw.reachability;
        }
      }
    } catch {
      // ignore corrupted cache file
    }
    return { health, reachability };
  };
  const persistedHealth = loadPersistedHealth();
  let serverReachability: Record<string, ServerReachabilityEntry> = persistedHealth.reachability;
  const channelHealthMap = persistedHealth.health;
  let serverReachabilityRunning = false;

  const savePersistedHealth = () => {
    try {
      ensureDataDir();
      const statsObj: Record<string, ChannelHealthStats> = {};
      for (const [k, v] of channelHealthMap.entries()) {
        statsObj[k] = v;
      }
      const tmp = path.resolve(DATA_DIR, `channel-health.${process.pid}.tmp`);
      if (!tmp.startsWith(DATA_DIR + path.sep) || !HEALTH_FILE.startsWith(DATA_DIR + path.sep)) return;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ stats: statsObj, reachability: serverReachability, updatedAt: Date.now() }),
        'utf8'
      );
      fs.renameSync(tmp, HEALTH_FILE);
    } catch {
      // ignore disk write failure
    }
  };

  const isStcServerChannel = (ch: TVChannel): boolean => {
    const src = (ch.sourceName || '').toLowerCase();
    const u = (ch.streamUrl || '').toLowerCase();
    return ch.id.startsWith('ch-stc-') || src.includes('stc') || u.includes('stctvbd.com');
  };

  const isIndianChannel = (ch: TVChannel): boolean => {
    const n = ch.name.toLowerCase();
    return /(star jalsha|jalsha movies|zee bangla|colors bangla|star plus|colors|sony tv|star gold|zee cinema|colors cineplex|and picture|sony aath|sun bangla|enterr10)/.test(
      n
    );
  };

  const buildFeaturedLineup = () => {
    const activeUnique: TVChannel[] = [];
    const seenStream = new Set<string>();
    for (const ch of db.channels) {
      if (!ch.isActive || ch.kind === 'embed') continue;
      if (seenStream.has(ch.streamUrl)) continue;
      seenStream.add(ch.streamUrl);
      activeUnique.push(ch);
    }
    const rank = (ch: TVChannel): number => {
      const r = serverReachability[ch.streamUrl];
      if (r?.status === 'working' && r.healthyLongtime) return 0;
      if (r?.status === 'working') return 1;
      if (r?.status === 'slow') return 2;
      return 3;
    };
    const pickTop = (predicate: (ch: TVChannel) => boolean, limit: number): string[] => {
      const candidates = activeUnique
        .filter((ch) => predicate(ch) && rank(ch) <= 2)
        .sort((a, b) => {
          const ra = rank(a);
          const rb = rank(b);
          if (ra !== rb) return ra - rb;
          // Admin-featured channels always lead inside each online health tier
          if (Boolean(a.isFeatured) !== Boolean(b.isFeatured)) return a.isFeatured ? -1 : 1;
          // Prefer STC Flussonic channels first, then admin priority order, uptime, and latency
          const sa = isStcServerChannel(a);
          const sb = isStcServerChannel(b);
          if (sa !== sb) return sa ? -1 : 1;
          const oa = a.order ?? 9999;
          const ob = b.order ?? 9999;
          if (oa !== ob) return oa - ob;
          const ua = serverReachability[a.streamUrl]?.uptimePct ?? 0;
          const ub = serverReachability[b.streamUrl]?.uptimePct ?? 0;
          if (ua !== ub) return ub - ua;
          const la = serverReachability[a.streamUrl]?.latencyMs ?? 99999;
          const lb = serverReachability[b.streamUrl]?.latencyMs ?? 99999;
          if (la !== lb) return la - lb;
          return a.number - b.number;
        });
      return candidates.slice(0, limit).map((c) => c.id);
    };
    return {
      sports: pickTop((c) => c.category === 'Sports', 12),
      indian: pickTop((c) => isIndianChannel(c), 2),
      kids: pickTop((c) => c.category === 'Kids', 2),
      documentary: pickTop(
        (c) =>
          c.category === 'Documentary' ||
          /(discovery|nat geo|bbc earth|history|documentary|cgtn doc)/i.test(c.name),
        2
      ),
      islamic: pickTop(
        (c) =>
          c.category === 'Islamic' || /(azan|quran|iqraa|madani|peace tv|makkah|islamic)/i.test(c.name),
        2
      ),
      updatedAt: Date.now(),
    };
  };

  const extractLastPlaylistEntry = (playlistText: string, baseUrl: string): string | null => {
    const lines = playlistText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let candidate: string | null = null;
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      try {
        const abs = new URL(line, baseUrl).toString();
        if (isSafeHttpUrl(abs)) candidate = abs;
      } catch {
        // skip invalid line
      }
    }
    return candidate;
  };

  const buildStreamHeaders = (targetUrl: URL, rangeHeader?: string): Record<string, string> => {
    const host = targetUrl.hostname.toLowerCase();
    const isStc = host === 'stctvbd.com' || host.endsWith('.stctvbd.com');
    const origin = isStc ? 'http://stctvbd.com' : targetUrl.origin;
    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
      Accept: '*/*',
      Referer: `${origin}/`,
      Origin: origin,
    };
    if (rangeHeader) headers.Range = rangeHeader;
    return headers;
  };

  async function probeRealStreamUrl(rawUrl: string, allowPrivate: boolean): Promise<{
    status: 'working' | 'slow' | 'unreachable';
    latencyMs?: number;
    segmentMs?: number;
  }> {
    const cleanUrl = normalizeStreamUrl(rawUrl);
    if (!isSafeHttpUrl(cleanUrl)) return { status: 'unreachable' };
    let parsed: URL;
    try {
      parsed = new URL(cleanUrl);
    } catch {
      return { status: 'unreachable' };
    }
    if (!allowPrivate && isPrivateOrLocalHostname(parsed.hostname)) {
      return { status: 'unreachable' };
    }

    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3800);
    try {
      const resp = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: buildStreamHeaders(parsed),
      });
      const manifestMs = Math.max(1, Date.now() - start);
      if (!resp.ok) return { status: 'unreachable' };

      const ctype = (resp.headers.get('content-type') || '').toLowerCase();
      const lowerPath = parsed.pathname.toLowerCase();
      const looksLikePlaylist =
        ctype.includes('mpegurl') || ctype.includes('x-mpegurl') || lowerPath.endsWith('.m3u8');

      if (looksLikePlaylist) {
        const text = await resp.text();
        if (!text.includes('#EXTM3U')) return { status: 'unreachable' };
        let finalBase = resp.url || parsed.toString();
        let targetSeg = extractLastPlaylistEntry(text, finalBase);
        if (!targetSeg) return { status: 'unreachable' };

        // Follow one level of master playlist if it points to a variant .m3u8
        if (/\.m3u8(\?|$)/i.test(targetSeg)) {
          const vResp = await fetch(targetSeg, {
            method: 'GET',
            redirect: 'follow',
            signal: controller.signal,
            headers: buildStreamHeaders(new URL(targetSeg)),
          });
          if (!vResp.ok) return { status: 'unreachable' };
          const vText = await vResp.text();
          if (!vText.includes('#EXTM3U')) return { status: 'unreachable' };
          finalBase = vResp.url || targetSeg;
          targetSeg = extractLastPlaylistEntry(vText, finalBase);
          if (!targetSeg) return { status: 'unreachable' };
        }

        // REAL end-to-end check: fetch actual media segment bytes & measure real delay
        const segStart = Date.now();
        const segResp = await fetch(targetSeg, {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
          headers: buildStreamHeaders(new URL(targetSeg)),
        });
        if (!segResp.ok) return { status: 'unreachable' };
        if (segResp.body) {
          const reader = segResp.body.getReader();
          const chunk = await reader.read();
          await reader.cancel().catch(() => {});
          if (chunk.done || !chunk.value || chunk.value.byteLength === 0) {
            return { status: 'unreachable' };
          }
        }
        const segmentMs = Math.max(1, Date.now() - segStart);
        const totalMs = Math.max(manifestMs, segmentMs);
        return {
          status: totalMs > 1200 ? 'slow' : 'working',
          latencyMs: totalMs,
          segmentMs,
        };
      }

      // Raw MPEG-TS / direct video: confirm real video chunk arrives
      if (resp.body) {
        const reader = resp.body.getReader();
        const chunk = await reader.read();
        await reader.cancel().catch(() => {});
        if (chunk.done || !chunk.value || chunk.value.byteLength === 0) {
          return { status: 'unreachable' };
        }
      }
      const realMs = Math.max(1, Date.now() - start);
      return {
        status: realMs > 1200 ? 'slow' : 'working',
        latencyMs: realMs,
        segmentMs: realMs,
      };
    } catch {
      return { status: 'unreachable' };
    } finally {
      clearTimeout(timer);
    }
  }

  function recordChannelHealth(
    url: string,
    probe: { status: 'working' | 'slow' | 'unreachable'; latencyMs?: number; segmentMs?: number }
  ): ServerReachabilityEntry {
    const prev = channelHealthMap.get(url) || {
      consecutiveOk: 0,
      consecutiveFail: 0,
      history: [],
      samplesMs: [],
    };
    const isOk = probe.status === 'working';
    const isReachable = probe.status === 'working' || probe.status === 'slow';

    if (isOk) {
      prev.consecutiveOk += 1;
      prev.consecutiveFail = 0;
    } else if (probe.status === 'slow') {
      prev.consecutiveOk = Math.max(0, prev.consecutiveOk - 1);
      prev.consecutiveFail = 0;
    } else {
      prev.consecutiveFail += 1;
      prev.consecutiveOk = 0;
    }

    prev.history.push(isReachable);
    if (prev.history.length > 10) prev.history.shift();
    if (typeof probe.latencyMs === 'number' && Number.isFinite(probe.latencyMs)) {
      prev.samplesMs.push(probe.latencyMs);
      if (prev.samplesMs.length > 5) prev.samplesMs.shift();
    }
    channelHealthMap.set(url, prev);

    const okCount = prev.history.filter(Boolean).length;
    const uptimePct = Math.round((okCount / prev.history.length) * 100);
    const avgLatencyMs =
      prev.samplesMs.length > 0
        ? Math.round(prev.samplesMs.reduce((a, b) => a + b, 0) / prev.samplesMs.length)
        : probe.latencyMs;

    // Only promote a channel as "healthyLongtime" when it stays fast across multiple real segment checks.
    // Auto-flag "autoOff" after 3 consecutive real failures so unplaying channels stay hidden automatically.
    const healthyLongtime = prev.consecutiveOk >= 2 && uptimePct >= 80 && (avgLatencyMs ?? 9999) <= 1200;
    const autoOff = prev.consecutiveFail >= 3;

    return {
      status: probe.status,
      latencyMs: avgLatencyMs,
      segmentMs: probe.segmentMs,
      consecutiveOk: prev.consecutiveOk,
      consecutiveFail: prev.consecutiveFail,
      uptimePct,
      healthyLongtime,
      autoOff,
      checkedAt: Date.now(),
      source: 'server',
    };
  }

  async function refreshServerReachability(): Promise<void> {
    if (serverReachabilityRunning) return;
    serverReachabilityRunning = true;
    try {
      const allowPrivate = process.env.ALLOW_BDIX_SCRAPE === 'true';
      const channelUrls = Array.from(
        new Set(db.channels.filter((c) => c.isActive).map((c) => c.streamUrl).filter(isSafeHttpUrl))
      );

      // Probe every active TV channel end-to-end (manifest + real TS segment) and publish incrementally
      const seenUrls = new Set<string>();
      const chQueue = [...channelUrls];
      const chWorkers = Array.from({ length: Math.min(4, chQueue.length) }, async () => {
        while (chQueue.length > 0) {
          const url = chQueue.shift();
          if (!url) break;
          seenUrls.add(url);
          const probe = await probeRealStreamUrl(url, allowPrivate);
          const entry = recordChannelHealth(url, probe);
          serverReachability = { ...serverReachability, [url]: entry };
        }
      });

      // Probe FTP sites by origin (fast headers-only TTFB check with backup mirror fallback)
      const siteGroups: { urls: string[]; probeCandidates: string[]; hasLiveMovies: boolean }[] = [];
      const seenOrigins = new Set<string>();
      for (const s of db.sites) {
        if (!s.isActive || !isSafeHttpUrl(s.url)) continue;
        try {
          const parsed = new URL(s.url);
          if (!allowPrivate && isPrivateOrLocalHostname(parsed.hostname)) continue;
          const allUrls = Array.from(
            new Set([s.url, ...(s.backupUrls || [])].filter((u) => {
              if (!isSafeHttpUrl(u)) return false;
              try {
                const p = new URL(u);
                return allowPrivate || !isPrivateOrLocalHostname(p.hostname);
              } catch {
                return false;
              }
            }))
          ).slice(0, 3);
          const groupKey = parsed.origin;
          if (seenOrigins.has(groupKey)) {
            const existing = siteGroups.find((g) => {
              try { return new URL(g.urls[0]).origin === groupKey; } catch { return false; }
            });
            if (existing) existing.urls.push(s.url);
            continue;
          }
          seenOrigins.add(groupKey);
          const hasLiveMovies = lastLiveCatalog.some(
            (m) => m.siteId === s.id || m.serverName.toLowerCase() === s.name.toLowerCase()
          );
          siteGroups.push({ urls: [s.url], probeCandidates: allUrls, hasLiveMovies });
        } catch {
          // ignore
        }
      }
      const siteWorkers = Array.from({ length: Math.min(4, siteGroups.length) }, async () => {
        while (siteGroups.length > 0) {
          const group = siteGroups.shift();
          if (!group) break;
          let entry: ServerReachabilityEntry = {
            status: 'unreachable',
            checkedAt: Date.now(),
            source: 'server',
          };
          for (const candidate of group.probeCandidates) {
            const start = Date.now();
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 7000);
            try {
              const resp = await fetch(candidate, {
                method: 'GET',
                redirect: 'follow',
                signal: controller.signal,
                headers: {
                  'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                  Accept: 'text/html,application/json,*/*;q=0.8',
                },
              });
              const latencyMs = Math.max(1, Date.now() - start);
              try {
                await resp.body?.cancel();
              } catch {
                // ignore
              }
              if (resp.ok || resp.status === 401 || resp.status === 403 || resp.status === 405) {
                entry = {
                  status: latencyMs > 2500 ? 'slow' : 'working',
                  latencyMs,
                  checkedAt: Date.now(),
                  source: 'server',
                };
                break;
              }
            } catch {
              // try next mirror
            } finally {
              clearTimeout(timer);
            }
          }
          if (entry.status === 'unreachable' && group.hasLiveMovies) {
            entry = { status: 'slow', checkedAt: Date.now(), source: 'server' };
          }
          const patch: Record<string, ServerReachabilityEntry> = {};
          for (const u of group.urls) {
            seenUrls.add(u);
            patch[u] = entry;
          }
          serverReachability = { ...serverReachability, ...patch };
        }
      });

      await Promise.all([...chWorkers, ...siteWorkers]);
      // Clean out removed channels/sites so reachability stays compact
      const pruned: Record<string, ServerReachabilityEntry> = {};
      for (const u of seenUrls) {
        if (serverReachability[u]) pruned[u] = serverReachability[u];
      }
      serverReachability = pruned;
      savePersistedHealth();
    } finally {
      serverReachabilityRunning = false;
    }
  }

  const sanitizePublicSite = (site: BdixSite): BdixSite => {
    const out: BdixSite = { ...site };
    if (/panel\.stctvbd|STC_Phone\.apk|REST API/i.test(out.description || '')) {
      out.description = 'Fast local live TV portal with Bangla, Sports, News, Indian & Entertainment channels.';
    }
    if (out.backupUrls) {
      out.backupUrls = out.backupUrls.filter((u) => !/panel\.stctvbd\.com\/login/i.test(u));
    }
    if (/stctvbd\.com/i.test(out.url) || out.id === 'site-stctvbd') {
      out.supportsEmbed = false;
    }
    if (/circleftp\.net/i.test(out.url) || out.id === 'site-circleftp') {
      const merged = Array.from(
        new Set(['http://hd.circleftp.net', out.url, ...(out.backupUrls || [])])
      ).filter((u) => isSafeHttpUrl(u) && !/index2\.circleftp\.net/i.test(u));
      out.backupUrls = merged.filter((u) => u !== out.url);
    }
    if (/discoveryftp\.net/i.test(out.url) || out.id === 'site-discovery') {
      out.supportsEmbed = false;
      const merged = Array.from(
        new Set([
          'https://movies.discoveryftp.net/m',
          'http://movies.discoveryftp.net/m',
          ...(out.backupUrls || []),
          out.url,
        ])
      ).filter(isSafeHttpUrl);
      out.backupUrls = merged.filter((u) => u !== out.url);
    }
    return out;
  };

  // ---- Smart Server-Side Alternate Channel Backup & Failover Engine ----
  const getCanonicalChannelKey = (rawName: string): string => {
    let s = (rawName || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, ' ') // strip (1080p), (public), (বি টি ভি), [hd]
      .replace(/\b(fhd|uhd|hd|sd|4k|1080p|720p|480p|360p|live|backup|alt|alternate|server|link|bd|bangladesh|public|feed|stream|mpegts|hls|hq|lq|multi|dual)\b/gi, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    // Collapse redundant trailing "tv" only when base name is still meaningful (keep "atn news", "btv", "gtv", "ntv")
    const compact = s.replace(/\s+/g, '');
    if (compact === 'gazitv' || compact === 'gazi' || compact === 'gtv') return 'gtv';
    if (compact === 'tsport' || compact === 'tsports' || compact === 'tsportstv') return 'tsports';
    if (compact === 'btv' || compact === 'btvworld' || compact === 'bangladeshtelevision') return 'btv';
    if (compact === 'starjalsha' || compact === 'starjalshatv') return 'starjalsha';
    if (compact === 'zeebangla' || compact === 'zeebanglatv') return 'zeebangla';
    if (compact === 'jamunatv' || compact === 'jamuna') return 'jamunatv';
    if (compact === 'somoytv' || compact === 'somoynews' || compact === 'somoy') return 'somoytv';
    if (compact === 'ekattortv' || compact === 'ekattor' || compact === '71tv') return 'ekattortv';
    if (compact === 'atnnews') return 'atnnews';
    if (compact === 'atnbangla') return 'atnbangla';
    if (compact === 'dbcnews') return 'dbcnews';
    if (compact === 'ptvsports' || compact === 'ptvsport') return 'ptvsports';
    if (compact === 'asports' || compact === 'asport') return 'asports';
    if (compact === 'beinsports' || compact === 'beinsport') return 'beinsports';
    if (compact === 'cartoonnetwork' || compact === 'cn') return 'cartoonnetwork';
    return compact;
  };

  interface AlternateCandidate {
    url: string;
    channelId?: string;
    channelName: string;
    sourceName: string;
    status: 'working' | 'slow' | 'unreachable' | 'unknown';
    healthyLongtime?: boolean;
    latencyMs?: number;
  }

  const playlistAlternatesMap = new Map<string, { url: string; name: string; sourceName: string }[]>();
  const alternateProbeCache = new Map<string, { ok: boolean; latencyMs?: number; checkedAt: number }>();
  let playlistHarvestRunning = false;

  const refreshAlternateStreamsFromPlaylists = async () => {
    if (playlistHarvestRunning) return;
    playlistHarvestRunning = true;
    try {
      const targetKeys = new Set<string>();
      for (const ch of db.channels) {
        if (!ch.isActive) continue;
        const k = getCanonicalChannelKey(ch.name);
        if (k.length >= 2) targetKeys.add(k);
      }
      if (targetKeys.size === 0) return;

      const playlistUrls = Array.from(
        new Set(
          [
            ...db.sites
              .filter((s) => s.isActive && s.category === 'IPTV Playlist' && isSafeHttpUrl(s.url))
              .map((s) => ({ url: s.url, name: s.name })),
            ...(db.playlists || [])
              .filter((p) => p.enabled && p.url && isSafeHttpUrl(p.url))
              .map((p) => ({ url: p.url!, name: p.name })),
          ].map((x) => `${x.url}||${x.name}`)
        )
      )
        .slice(0, 6)
        .map((pair) => {
          const [url, name] = pair.split('||');
          return { url, name };
        });

      const nextMap = new Map<string, { url: string; name: string; sourceName: string }[]>();
      const seenUrl = new Set<string>();

      await Promise.all(
        playlistUrls.map(async ({ url, name }) => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 7000);
          try {
            const resp = await fetch(url, {
              signal: ctrl.signal,
              headers: { 'User-Agent': 'Mozilla/5.0 FanTaBackupEngine/1.0' },
            });
            if (!resp.ok) return;
            const text = (await resp.text()).slice(0, 1_500_000);
            const lines = text.split(/\r?\n/);
            let pendingName = '';
            for (let i = 0; i < lines.length; i++) {
              const line = lines[i].trim();
              if (!line) continue;
              if (line.startsWith('#EXTINF:')) {
                const commaIdx = line.lastIndexOf(',');
                pendingName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
              } else if (!line.startsWith('#') && isSafeHttpUrl(line)) {
                if (pendingName) {
                  const key = getCanonicalChannelKey(pendingName);
                  if (key && targetKeys.has(key) && !seenUrl.has(line)) {
                    try {
                      const h = new URL(line).hostname.toLowerCase();
                      if (!isLoopbackOrMetadataHost(h)) {
                        seenUrl.add(line);
                        const list = nextMap.get(key) || [];
                        if (list.length < 8) {
                          list.push({ url: line, name: pendingName, sourceName: name });
                          nextMap.set(key, list);
                        }
                      }
                    } catch {
                      // ignore invalid URL
                    }
                  }
                }
                pendingName = '';
              }
            }
          } catch {
            // Silently ignore unreachable playlist
          } finally {
            clearTimeout(timer);
          }
        })
      );

      if (nextMap.size > 0) {
        playlistAlternatesMap.clear();
        for (const [k, list] of nextMap.entries()) {
          playlistAlternatesMap.set(k, list);
        }
      }
    } finally {
      playlistHarvestRunning = false;
    }
  };

  setTimeout(() => {
    void refreshAlternateStreamsFromPlaylists();
  }, 4500);
  setInterval(() => {
    void refreshAlternateStreamsFromPlaylists();
  }, 30 * 60 * 1000);

  const getRankedChannelAlternates = (
    ch: TVChannel,
    excludeUrls: Set<string> = new Set()
  ): AlternateCandidate[] => {
    const key = getCanonicalChannelKey(ch.name);
    const seen = new Set<string>([ch.streamUrl, ...excludeUrls]);
    const raw: AlternateCandidate[] = [];

    const pushCandidate = (url: string, channelName: string, sourceName: string, channelId?: string) => {
      if (!url || !isSafeHttpUrl(url) || seen.has(url)) return;
      seen.add(url);
      const r = serverReachability[url];
      const probe = alternateProbeCache.get(url);
      let status: AlternateCandidate['status'] =
        r?.status === 'working' || r?.status === 'slow' || r?.status === 'unreachable'
          ? r.status
          : 'unknown';
      let latencyMs = r?.latencyMs;
      if (probe && Date.now() - probe.checkedAt < 3 * 60 * 1000) {
        status = probe.ok ? (probe.latencyMs && probe.latencyMs > 1800 ? 'slow' : 'working') : 'unreachable';
        if (probe.latencyMs) latencyMs = probe.latencyMs;
      }
      raw.push({
        url,
        channelId,
        channelName,
        sourceName,
        status,
        healthyLongtime: Boolean(r?.healthyLongtime),
        latencyMs,
      });
    };

    if (ch.backupUrl) {
      pushCandidate(ch.backupUrl, ch.name, `${ch.sourceName} Backup`, ch.id);
    }
    if (key.length >= 2) {
      for (const other of db.channels) {
        if (!other.isActive || other.id === ch.id) continue;
        if (getCanonicalChannelKey(other.name) === key) {
          pushCandidate(other.streamUrl, other.name, other.sourceName, other.id);
          if (other.backupUrl) {
            pushCandidate(other.backupUrl, other.name, `${other.sourceName} Backup`, other.id);
          }
        }
      }
      const plItems = playlistAlternatesMap.get(key) || [];
      for (const pl of plItems) {
        pushCandidate(pl.url, pl.name, pl.sourceName);
      }
    }

    const score = (c: AlternateCandidate): number => {
      if (c.status === 'working' && c.healthyLongtime) return 0;
      if (c.status === 'working') return 1;
      if (c.status === 'slow') return 2;
      if (c.status === 'unknown') return 3;
      return 4;
    };

    return raw.sort((a, b) => {
      const ds = score(a) - score(b);
      if (ds !== 0) return ds;
      return (a.latencyMs || 9999) - (b.latencyMs || 9999);
    });
  };

  const probeLiveStreamQuick = async (url: string): Promise<{ ok: boolean; latencyMs?: number }> => {
    const cached = alternateProbeCache.get(url);
    if (cached && Date.now() - cached.checkedAt < 90 * 1000) {
      return { ok: cached.ok, latencyMs: cached.latencyMs };
    }
    if (!isSafeHttpUrl(url)) return { ok: false };
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false };
    }
    if (isLoopbackOrMetadataHost(parsed.hostname)) return { ok: false };
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3200);
    try {
      const resp = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0',
          Referer: `${parsed.origin}/`,
        },
      });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      let isOk = false;
      if (resp.ok) {
        if (
          ct.includes('mpegurl') ||
          ct.includes('video/') ||
          ct.includes('mp2t')
        ) {
          isOk = true;
          try {
            await resp.body?.cancel();
          } catch {
            // ignore cancel error
          }
        } else if (resp.body) {
          const reader = resp.body.getReader();
          const decoder = new TextDecoder('utf-8', { fatal: false });
          let snippet = '';
          try {
            const chunk = await reader.read();
            if (!chunk.done && chunk.value) {
              snippet = decoder.decode(chunk.value.slice(0, 512), { stream: true });
            }
          } finally {
            try {
              await reader.cancel();
            } catch {
              // ignore cancel error
            }
          }
          isOk = snippet.includes('#EXTM3U');
        }
      } else {
        try {
          await resp.body?.cancel();
        } catch {
          // ignore
        }
      }
      const latencyMs = Math.max(1, Date.now() - t0);
      alternateProbeCache.set(url, { ok: isOk, latencyMs, checkedAt: Date.now() });
      return { ok: isOk, latencyMs };
    } catch {
      alternateProbeCache.set(url, { ok: false, checkedAt: Date.now() });
      return { ok: false };
    } finally {
      clearTimeout(timer);
    }
  };

  app.get('/api/channels/:id/alternates', (req, res) => {
    const ch = db.channels.find((c) => c.id === req.params.id);
    if (!ch) {
      res.status(404).json({ ok: false, error: 'Channel not found' });
      return;
    }
    const alternates = getRankedChannelAlternates(ch);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, channelId: ch.id, key: getCanonicalChannelKey(ch.name), alternates });
  });

  // Smart seamless failover endpoint: returns the healthiest working backup stream for the SAME channel
  app.get('/api/channels/smart-resolve', async (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const excludeRaw = typeof req.query.exclude === 'string' ? req.query.exclude : '';
    const excludeSet = new Set(
      excludeRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12)
    );
    const ch = db.channels.find((c) => c.id === id);
    if (!ch) {
      res.status(404).json({ ok: false, found: false, error: 'Channel not found' });
      return;
    }
    const candidates = getRankedChannelAlternates(ch, excludeSet).filter(
      (c) => c.status !== 'unreachable'
    );
    for (const candidate of candidates.slice(0, 4)) {
      const check = await probeLiveStreamQuick(candidate.url);
      if (check.ok) {
        learnStreamHost(candidate.url);
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: true,
          found: true,
          url: candidate.url,
          channelId: candidate.channelId || ch.id,
          channelName: candidate.channelName,
          sourceName: candidate.sourceName,
          latencyMs: check.latencyMs || candidate.latencyMs,
          verified: true,
        });
        return;
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, found: false, channelId: ch.id });
  });

  app.get('/api/bootstrap', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clean = stripSecrets(db);
    const cleanApk = { ...clean.apkRelease };
    if (/STC_Phone\.apk|panel\.stctvbd/i.test(cleanApk.changelog || '')) {
      cleanApk.changelog =
        'Unified FanTa streaming player with live TV, direct movie & FTP shelves, swipe channel switching, Smart TV remote mode, fullscreen landscape rotation, and smart online-first sorting.';
    }
    // Auto-populate missing backupUrl from same-channel verified alternates so every channel has failover ready
    const enrichedChannels = (clean.channels || []).map((ch) => {
      if (ch.backupUrl && isSafeHttpUrl(ch.backupUrl)) return ch;
      const bestAlt = getRankedChannelAlternates(ch).find((a) => a.status !== 'unreachable');
      if (bestAlt) {
        learnStreamHost(bestAlt.url);
        return { ...ch, backupUrl: bestAlt.url };
      }
      return ch;
    });
    res.json({
      ...clean,
      channels: enrichedChannels,
      sites: (clean.sites || []).map(sanitizePublicSite),
      apkRelease: cleanApk,
      reachability: serverReachability,
      featured: buildFeaturedLineup(),
    });
  });

  app.get('/api/tv/featured', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildFeaturedLineup());
  });

  // Export working playable channels as standard M3U8 playlist for VLC / TiviMate / Android TV
  app.get('/api/export/playlist.m3u8', (_req, res) => {
    const content = buildM3uOutput(db.channels);
    res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fanta-bdix-channels.m3u8"');
    res.send(content);
  });

  // Live Blogger JSON feed from primary STC Fun BD portal
  app.get('/api/feeds/stcfunbd', async (_req, res) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(
        'https://stcfunbd.blogspot.com/feeds/posts/default?alt=json&max-results=12',
        { signal: controller.signal }
      );
      if (!resp.ok) {
        res.json({ posts: [] });
        return;
      }
      const data = (await resp.json()) as {
        feed?: {
          entry?: Array<{
            title?: { $t?: string };
            published?: { $t?: string };
            link?: Array<{ rel?: string; href?: string }>;
            media$thumbnail?: { url?: string };
          }>;
        };
      };
      const entries = Array.isArray(data?.feed?.entry) ? data.feed.entry : [];
      const posts = entries
        .map((entry) => {
          const altLink = entry.link?.find((l) => l.rel === 'alternate')?.href || '';
          const thumb = entry.media$thumbnail?.url || '';
          return {
            title: sanitizeText(entry.title?.$t || '', 120),
            url: isSafeHttpUrl(altLink) ? altLink : '',
            thumbnail: isSafeHttpUrl(thumb) ? thumb : undefined,
            published: sanitizeText(entry.published?.$t || '', 32),
          };
        })
        .filter((p) => p.title && p.url);
      res.json({ posts });
    } catch {
      res.json({ posts: [] });
    } finally {
      clearTimeout(timer);
    }
  });

  // Persistent catalog cache so newly added movies/posts always float to the top of Trending
  interface LiveCatalogRecord {
    id: string;
    title: string;
    subtitle: string;
    category: string;
    siteId: string;
    serverName: string;
    url: string;
    downloadUrl?: string;
    posterUrl?: string;
    year?: string;
    views?: string;
    quality?: string;
    language?: string;
    accentHex: string;
    playableDirect?: boolean;
    isLiveFetched: boolean;
    isNew?: boolean;
    firstSeenAt: number;
  }

  const decodeCatalogPosterUrl = (raw?: string): string => {
    const src = (raw || '').trim();
    if (!src) return '';
    if (src.startsWith('/api/catalog/poster?url=')) {
      try {
        return decodeURIComponent(src.slice('/api/catalog/poster?url='.length));
      } catch {
        return src;
      }
    }
    try {
      return decodeURIComponent(src);
    } catch {
      return src;
    }
  };

  const isDirectoryIndexHtml = (html: string): boolean => {
    const sample = html.slice(0, 40_000);
    return (
      /powered\s+by\s+h5ai|content=["']h5ai|\/_h5ai\//i.test(sample) ||
      /<title>\s*Index of\s+\//i.test(sample) ||
      /Welcome to nginx!|index\.nginx-debian\.html/i.test(sample) ||
      (/<h1>\s*Index of\s+\//i.test(sample) && /Parent Directory/i.test(sample))
    );
  };

  const isIndexOnlyScrapeHost = (urlStr: string): boolean => {
    try {
      const host = new URL(urlStr).hostname.toLowerCase();
      return (
        host === 'index.circleftp.net' ||
        host === 'index1.circleftp.net' ||
        host === 'index2.circleftp.net' ||
        host === 'media.ftpbd.net' ||
        host === 'server2.ftpbd.net' ||
        host === 'server3.ftpbd.net' ||
        host === 'server4.ftpbd.net'
      );
    } catch {
      return false;
    }
  };

  const isGarbageCatalogItem = (
    titleInput: string,
    rawHrefInput: string,
    rawPosterInput?: string
  ): boolean => {
    const title = (titleInput || '').trim();
    const rawHref = (rawHrefInput || '').trim();
    const rawPoster = decodeCatalogPosterUrl(rawPosterInput);
    const hrefPath = rawHref.split(/[?#]/)[0].toLowerCase();
    const posterPath = rawPoster.split(/[?#]/)[0].toLowerCase();

    if (!title || title.length < 2 || title.length > 96) return true;
    if (title.includes('⚠️') || /[\u26a0\u274c\u2705]/.test(title)) return true;

    // Reject raw file extensions & placeholder titles
    if (
      /^(file|file--server|ip\.php|online-tv|parent directory|cam-?rip|hd|4k|web-?dl|hdrip|movies|series|anime|games|bangla|hindi|english|dual|korean|tamil|telugu|attention|home|login|register|contact|about|menu|search|privacy|terms|view all|name|last modified|size|description|next|prev|previous|circleftp\.net|logo|main|new|live|old|ftp|tv|advertisement|dflix|discovery|software)$/i.test(
        title
      ) ||
      /^(page\s+\d+|server\s+\d+)$/i.test(title) ||
      /\.(txt|php|html?|jpe?g|png|gif|webp|css|js|json|xml|zip|rar|nfo|srt|ico|svg)$/i.test(title) ||
      /^[a-f0-9]{16,}(?:[._-]|$)/i.test(title) ||
      /^img[_-]?\d{6,}/i.test(title) ||
      /user[-_]?avatar|profile[-_]?png|index\.nginx|debian\.html|powered by h5ai/i.test(title) ||
      /\b(new server fast searching|hd server hd movies only|advertisement|sponsored|discount)\b/i.test(title)
    ) {
      return true;
    }

    // Reject raw directory / script / image hrefs (allow movie detail pages & direct video files)
    const isDirectVideo = /\.(mp4|mkv|webm|m3u8|m4v|avi|mov)$/i.test(hrefPath);
    if (
      !isDirectVideo &&
      (/\.(php|txt|html?|jpe?g|png|gif|webp|css|js|json|xml|zip|rar|apk|exe|iso|nfo|srt|cgi|svg|ico)$/i.test(
        hrefPath
      ) ||
        /\/(_h5ai|icons|wp-content\/uploads\/.*\.(gif|svg))(\/|$)/i.test(hrefPath) ||
        /nginx|debian|apache|ip\.php/i.test(hrefPath))
    ) {
      return true;
    }

    // Reject icon/gif/svg/placeholder posters (checked on RAW decoded URL, never %2F-encoded!)
    if (!rawPoster || !/^https?:\/\//i.test(rawPoster)) return true;
    if (
      /\.(gif|svg|ico)$/i.test(posterPath) ||
      /\/(icons|_h5ai|svg|favicons?|avatars?|ads?-?image|placeholders?|badges?)(\/|$)/i.test(
        rawPoster
      ) ||
      /\/image\/(circle|main|logo|new|hd|ads?-?image)\b/i.test(rawPoster) ||
      /(no[-_]?image|no[-_]?poster|folder|blank|back|unknown|cam[-_]?rip|film[-_]?reel|movie[-_]?icon|default[-_]?thumb|avatar|user[-_]?avatar|spinner|loader)\.(png|jpe?g|webp|gif|svg|ico)/i.test(
        rawPoster
      ) ||
      /\/(logo|favicon|icon|avatar|cam-?rip)\b/i.test(posterPath)
    ) {
      return true;
    }

    return false;
  };

  const normalizeCatalogServerName = (site: BdixSite): string => {
    if (site.id === 'site-showtime' || /showtimebd\.com/i.test(site.url)) return 'Showtime BD';
    if (site.id === 'site-discovery' || /discoveryftp\.net/i.test(site.url)) return 'Discovery FTP';
    if (site.id === 'site-circleftp' || /circleftp\.net/i.test(site.url)) return 'Circle FTP';
    if (site.id === 'site-ftpbd' || /ftpbd\.net/i.test(site.url)) return 'FTPBD';
    if (site.id === 'site-dhakaflix-1' || /172\.16\.50\./.test(site.url)) return 'DhakaFlix';
    return site.name;
  };

  const CATALOG_CACHE_FILE = path.resolve(DATA_DIR, 'catalog-cache.json');
  const CATALOG_SEED_FILE = path.resolve(DATA_DIR, 'catalog-seed.json');
  let catalogFirstSeen = new Map<string, number>();
  let lastLiveCatalog: LiveCatalogRecord[] = [];
  let lastCatalogSyncAt = 0;

  // Always block loopback, metadata & link-local SSRF targets
  const isBlockedSsrfHost = (rawHost: string): boolean => {
    const h = rawHost.toLowerCase().replace(/^www\./, '');
    return (
      !h ||
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h === '0.0.0.0' ||
      h.startsWith('169.254.') ||
      h.startsWith('127.')
    );
  };

  // Persistent maps so background HTML refreshes NEVER wipe already-resolved direct MP4/MKV URLs
  // or drop verified streaming node IPs (e.g. 10.100.100.10:89) from the stream proxy allowlist.
  const allowedResolvedMediaHosts = new Set<string>();
  const knownDownloadUrls = new Map<string, string>();
  interface PlayabilityEntry {
    status: 'playable' | 'unplayable';
    checkedAt: number;
    httpStatus?: number;
    reason?: string;
  }
  const playabilityCache = new Map<string, PlayabilityEntry>();
  let playabilityChecked = false;
  let playabilityJobRunning = false;

  const registerResolvedMediaUrl = (pageUrl: string | undefined, downloadUrl: string | undefined) => {
    if (!downloadUrl || !isSafeHttpUrl(downloadUrl)) return;
    try {
      const h = new URL(downloadUrl).hostname.toLowerCase().replace(/^www\./, '');
      if (isBlockedSsrfHost(h)) return;
      allowedResolvedMediaHosts.add(h);
      if (pageUrl && isSafeHttpUrl(pageUrl)) {
        knownDownloadUrls.set(pageUrl, downloadUrl);
      }
    } catch {
      // ignore invalid URL
    }
  };

  try {
    if (fs.existsSync(CATALOG_CACHE_FILE)) {
      const parsedCache = JSON.parse(fs.readFileSync(CATALOG_CACHE_FILE, 'utf8')) as {
        firstSeen?: Record<string, number>;
        items?: LiveCatalogRecord[];
        syncedAt?: number;
      };
      if (parsedCache.firstSeen && typeof parsedCache.firstSeen === 'object') {
        catalogFirstSeen = new Map(Object.entries(parsedCache.firstSeen));
      }
      if (Array.isArray(parsedCache.items)) {
        // Purge any legacy garbage entries (e.g. /icons/*.gif, ip.php, FILE, CAM-RIP) on boot
        lastLiveCatalog = parsedCache.items.filter(
          (item) => !isGarbageCatalogItem(item.title, item.url, item.posterUrl)
        );
        for (const item of lastLiveCatalog) {
          registerResolvedMediaUrl(item.url, item.downloadUrl);
        }
      }
      if (typeof parsedCache.syncedAt === 'number' && lastLiveCatalog.length >= 10) {
        lastCatalogSyncAt = parsedCache.syncedAt;
      }
    }
  } catch {
    // Ignore corrupted cache
  }

  // Always seed known resolved download URLs & stream hosts from bundled catalog-seed.json
  // even when catalog-cache.json already exists, and use seed items if cache is missing/small.
  try {
    if (fs.existsSync(CATALOG_SEED_FILE)) {
      const seedJson = JSON.parse(fs.readFileSync(CATALOG_SEED_FILE, 'utf8')) as {
        items?: LiveCatalogRecord[];
      };
      if (Array.isArray(seedJson.items)) {
        const seedClean = seedJson.items.filter(
          (item) => !isGarbageCatalogItem(item.title, item.url, item.posterUrl)
        );
        for (const item of seedClean) {
          registerResolvedMediaUrl(item.url, item.downloadUrl);
        }
        if (lastLiveCatalog.length < 10 && seedClean.length > lastLiveCatalog.length) {
          lastLiveCatalog = seedClean;
        }
      }
    }
  } catch {
    // Ignore missing seed snapshot
  }

  const saveCatalogCache = () => {
    try {
      ensureDataDir();
      const firstSeenObj: Record<string, number> = {};
      // Keep newest 500 URL timestamps
      const entries = Array.from(catalogFirstSeen.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 500);
      for (const [k, v] of entries) firstSeenObj[k] = v;
      const tmp = path.resolve(DATA_DIR, `catalog-cache.${process.pid}.${Date.now()}.tmp`);
      if (!tmp.startsWith(DATA_DIR + path.sep) || !CATALOG_CACHE_FILE.startsWith(DATA_DIR + path.sep)) return;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ firstSeen: firstSeenObj, items: lastLiveCatalog.slice(0, 420), syncedAt: lastCatalogSyncAt }),
        'utf8'
      );
      fs.renameSync(tmp, CATALOG_CACHE_FILE);
    } catch {
      // Quietly ignore cache write errors
    }
  };

  const guessMediaCategory = (text: string): string => {
    const s = text.toLowerCase();
    if (/series|season|episode|s0\d|e0\d|web series|tv show|k-drama|kdrama/.test(s)) return 'Web Series';
    if (/bangla|natok|dhallywood|kolkata|telefilm|bengali/.test(s)) return 'Bangla & Natok';
    if (/south|tamil|telugu|malayalam|kannada|dubbed/.test(s)) return 'South Indian';
    if (/anime|cartoon|animation|kids|gintama|demon/.test(s)) return 'Anime & Kids';
    if (/hindi|bollywood|indian|pun?jabi|marathi|desi/.test(s)) return 'Indian Movies';
    if (/english|hollywood|american|british|usa|netflix|concert/.test(s)) return 'English Movies';
    if (/sport|cricket|football|match|ipl|bpl/.test(s)) return 'Sports';
    if (/live|tv|channel|news/.test(s)) return 'Live TV';
    if (/game|software|app|iso|pc /.test(s)) return 'Software & Games';
    return 'Movies';
  };

  const extractQualityTag = (text: string): string | undefined => {
    const q = text.match(/\b(4K\s*WEB-?DL|2160P\s*WEB-?DL|1080P\s*WEB-?DL|720P\s*WEB-?DL|4K|2160P|1080P|720P|WEB-?DL|BLURAY|HDRIP|FHD|HD)\b/i);
    return q ? q[1].toUpperCase().replace(/\s+/g, ' ') : undefined;
  };

  const extractYearTag = (text: string): string | undefined => {
    const m = text.match(/\b(202[0-9]|201[0-9]|200[0-9]|19[89][0-9])\b/);
    return m ? m[1] : undefined;
  };

  const stampFirstSeen = (url: string, fallbackNow: number): { firstSeenAt: number; isNew: boolean } => {
    const existing = catalogFirstSeen.get(url);
    if (existing) {
      return {
        firstSeenAt: existing,
        isNew: fallbackNow - existing < 72 * 60 * 60 * 1000,
      };
    }
    catalogFirstSeen.set(url, fallbackNow);
    return { firstSeenAt: fallbackNow, isNew: true };
  };

  // Helper: allowlist poster proxy hosts strictly from registered db.sites (+ Blogger CDNs)
  const isAllowedPosterHost = (hostname: string): boolean => {
    const h = hostname.toLowerCase().replace(/^www\./, '');
    if (
      h.endsWith('googleusercontent.com') ||
      h.endsWith('blogspot.com') ||
      h.endsWith('tmdb.org') ||
      h === 'images.metahub.space'
    ) {
      return true;
    }
    for (const site of db.sites) {
      const urls = [site.url, ...(site.backupUrls || [])];
      for (const u of urls) {
        try {
          const baseHost = new URL(u).hostname.toLowerCase().replace(/^www\./, '');
          if (h === baseHost || h.endsWith('.' + baseHost)) return true;
        } catch {
          // ignore
        }
      }
    }
    return false;
  };

  const toProxiedPosterUrl = (rawUrl: string): string => {
    if (!rawUrl || !isSafeHttpUrl(rawUrl)) return '';
    // Proxy http:// posters (and cross-origin BDIX posters) through our server so HTTPS previews never block them
    if (rawUrl.startsWith('http://')) {
      return `/api/catalog/poster?url=${encodeURIComponent(rawUrl)}`;
    }
    return rawUrl;
  };

  // Safe image proxy strictly for allowlisted BDIX/registered site poster URLs,
  // with RAM LRU cache + disk cache + 12s timeout so posters load in < 1ms after first fetch.
  const POSTER_CACHE_DIR = path.resolve(DATA_DIR, 'poster-cache');
  const POSTER_MEM_MAX_ITEMS = 80;
  const posterMemCache = new Map<string, { buf: Buffer; ctype: string }>();
  const setPosterMemCache = (key: string, val: { buf: Buffer; ctype: string }) => {
    if (posterMemCache.has(key)) posterMemCache.delete(key);
    posterMemCache.set(key, val);
    while (posterMemCache.size > POSTER_MEM_MAX_ITEMS) {
      const oldest = posterMemCache.keys().next().value;
      if (oldest) posterMemCache.delete(oldest);
      else break;
    }
  };
  const posterInFlight = new Map<string, Promise<{ buf: Buffer; ctype: string } | { status: number }>>();
  const ensurePosterCacheDir = () => {
    if (!fs.existsSync(POSTER_CACHE_DIR)) {
      fs.mkdirSync(POSTER_CACHE_DIR, { recursive: true });
    }
  };

  app.get('/api/catalog/poster', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || !isSafeHttpUrl(rawUrl)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).end();
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).end();
      return;
    }
    const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
    if (!isAllowedPosterHost(parsed.hostname)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).end();
      return;
    }
    if (!allowBdixScrape && isPrivateOrLocalHostname(parsed.hostname)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).end();
      return;
    }

    const hash = crypto.createHash('sha256').update(parsed.toString()).digest('hex');
    const memHit = posterMemCache.get(hash);
    if (memHit) {
      setPosterMemCache(hash, memHit); // refresh LRU
      res.setHeader('Content-Type', memHit.ctype);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      res.send(memHit.buf);
      return;
    }

    const dataPath = path.resolve(POSTER_CACHE_DIR, `${hash}.bin`);
    const metaPath = path.resolve(POSTER_CACHE_DIR, `${hash}.type`);

    try {
      ensurePosterCacheDir();
      if (fs.existsSync(dataPath) && fs.existsSync(metaPath)) {
        const stat = fs.statSync(dataPath);
        if (stat.size > 0 && Date.now() - stat.mtimeMs < 30 * 24 * 60 * 60 * 1000) {
          const cachedType = fs.readFileSync(metaPath, 'utf8').trim() || 'image/jpeg';
          const buf = fs.readFileSync(dataPath);
          setPosterMemCache(hash, { buf, ctype: cachedType });
          res.setHeader('Content-Type', cachedType);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
          res.send(buf);
          return;
        }
      }
    } catch {
      // Proceed to live fetch
    }

    let job = posterInFlight.get(hash);
    if (!job) {
      job = (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const resp = await fetch(parsed.toString(), {
            redirect: 'follow',
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
              Referer: `${parsed.origin}/`,
              Origin: parsed.origin,
            },
          });
          if (!resp.ok) return { status: 404 };
          const ctype = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (!ctype.startsWith('image/')) return { status: 415 };
          const buf = Buffer.from(await resp.arrayBuffer());
          if (buf.length === 0 || buf.length > 8 * 1024 * 1024) return { status: 413 };
          setPosterMemCache(hash, { buf, ctype });
          try {
            ensurePosterCacheDir();
            fs.writeFileSync(dataPath, buf);
            fs.writeFileSync(metaPath, ctype, 'utf8');
          } catch {
            // ignore cache write error
          }
          return { buf, ctype };
        } catch {
          return { status: 502 };
        } finally {
          clearTimeout(timer);
          posterInFlight.delete(hash);
        }
      })();
      posterInFlight.set(hash, job);
    }

    const result = await job;
    if ('status' in result) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(result.status).end();
      return;
    }
    res.setHeader('Content-Type', result.ctype);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.send(result.buf);
  });

  // Allowlist helper for live TV HLS proxy (prevents SSRF while fixing Flussonic CORS & CDN redirects)
  const learnedStreamHosts = new Set<string>();
  const isLoopbackOrMetadataHost = (hostname: string): boolean => {
    const h = hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '::1' ||
      h.startsWith('127.') ||
      h.startsWith('169.254.') ||
      h === 'metadata.google.internal' ||
      h === '0.0.0.0'
    );
  };
  const learnStreamHost = (rawUrl: string) => {
    try {
      const h = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
      if (h && !isLoopbackOrMetadataHost(h) && learnedStreamHosts.size < 250) {
        learnedStreamHosts.add(h);
      }
    } catch {
      // ignore
    }
  };

  const isAllowedStreamHost = (hostname: string): boolean => {
    const h = hostname.toLowerCase().replace(/^www\./, '');
    if (isLoopbackOrMetadataHost(h)) return false;
    if (learnedStreamHosts.has(h)) return true;
    const envFlussonicBases = [
      (process.env.FLUSSONIC_BASE_URL || '').trim(),
      (process.env.FLUSSONIC_BACKUP_BASE_URL || '').trim(),
    ].filter(Boolean);
    for (const base of envFlussonicBases) {
      try {
        const fh = new URL(base).hostname.toLowerCase().replace(/^www\./, '');
        if (h === fh || h.endsWith('.' + fh)) return true;
      } catch {
        // ignore
      }
    }
    if (h === 'stctvbd.com' || h === 'stream.stctvbd.com' || h.endsWith('.stctvbd.com')) return true;
    for (const ch of db.channels) {
      for (const u of [ch.streamUrl, ch.backupUrl]) {
        if (!u) continue;
        try {
          const chHost = new URL(u).hostname.toLowerCase().replace(/^www\./, '');
          if (h === chHost || h.endsWith('.' + chHost)) return true;
        } catch {
          // ignore
        }
      }
    }
    return isAllowedPosterHost(hostname);
  };

  // Lightweight read-only diagnostic endpoint so admins can verify exact upstream HTTP / CORS behavior.
  app.get('/api/tv/diagnose', async (req, res) => {
    const rawInput = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawUrl = normalizeStreamUrl(rawInput);
    if (!rawUrl || !isSafeHttpUrl(rawUrl)) {
      res.status(400).json({ ok: false, error: 'Invalid stream URL' });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ ok: false, error: 'Malformed stream URL' });
      return;
    }
    if (!isAllowedStreamHost(parsed.hostname)) {
      res.status(403).json({ ok: false, error: 'Stream host not allowlisted' });
      return;
    }
    const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
    const isLearnedHost = learnedStreamHosts.has(parsed.hostname.toLowerCase().replace(/^www\./, ''));
    if (!allowBdixScrape && !isLearnedHost && isPrivateOrLocalHostname(parsed.hostname)) {
      res.status(403).json({ ok: false, error: 'ALLOW_BDIX_SCRAPE is not enabled for private hosts' });
      return;
    }
    const t0 = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(parsed.toString(), {
        redirect: 'follow',
        signal: controller.signal,
        headers: buildStreamHeaders(parsed),
      });
      const ms = Date.now() - t0;
      const acao = resp.headers.get('access-control-allow-origin') || null;
      const contentType = resp.headers.get('content-type') || null;
      const sample = (await resp.text()).slice(0, 220);
      res.json({
        ok: resp.ok,
        status: resp.status,
        latencyMs: ms,
        finalUrl: resp.url || parsed.toString(),
        contentType,
        accessControlAllowOrigin: acao,
        hasExtM3u: sample.includes('#EXTM3U'),
        allowBdixScrape,
      });
    } catch (err) {
      const e = err as { name?: string; message?: string; cause?: { code?: string } };
      res.status(502).json({
        ok: false,
        latencyMs: Date.now() - t0,
        error: e?.cause?.code || e?.name || e?.message || 'Fetch failed',
        allowBdixScrape,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // Zero-buffer HD Live TV proxy acceleration:
  // - 1.8s HLS manifest micro-cache (coalesces burst requests & channel previews)
  // - 28s LRU RAM segment cache (80 MB cap, max 4 MB per segment) with in-flight deduplication
  // - Background lookahead prefetch of latest 2 segments right after serving any .m3u8 playlist
  interface CachedTvManifest {
    body: string;
    ts: number;
  }
  interface CachedTvSegment {
    buf: Buffer;
    ctype: string;
    ts: number;
  }
  const TV_MANIFEST_TTL_MS = 1800;
  const TV_MANIFEST_MAX = 64;
  const TV_SEGMENT_TTL_MS = 28_000;
  const TV_SEGMENT_MAX_ITEM_BYTES = 4 * 1024 * 1024;
  const TV_SEGMENT_MAX_TOTAL_BYTES = 80 * 1024 * 1024;
  const tvManifestCache = new Map<string, CachedTvManifest>();
  const tvSegmentCache = new Map<string, CachedTvSegment>();
  const tvSegmentInFlight = new Map<string, Promise<CachedTvSegment | null>>();
  let tvSegmentTotalBytes = 0;

  const setTvManifestCache = (key: string, body: string) => {
    if (tvManifestCache.has(key)) tvManifestCache.delete(key);
    tvManifestCache.set(key, { body, ts: Date.now() });
    while (tvManifestCache.size > TV_MANIFEST_MAX) {
      const oldest = tvManifestCache.keys().next().value;
      if (oldest) tvManifestCache.delete(oldest);
      else break;
    }
  };

  const setTvSegmentCache = (key: string, buf: Buffer, ctype: string) => {
    if (buf.byteLength === 0 || buf.byteLength > TV_SEGMENT_MAX_ITEM_BYTES) return;
    const prev = tvSegmentCache.get(key);
    if (prev) {
      tvSegmentTotalBytes -= prev.buf.byteLength;
      tvSegmentCache.delete(key);
    }
    tvSegmentCache.set(key, { buf, ctype, ts: Date.now() });
    tvSegmentTotalBytes += buf.byteLength;
    while (tvSegmentTotalBytes > TV_SEGMENT_MAX_TOTAL_BYTES || tvSegmentCache.size > 160) {
      const oldestKey = tvSegmentCache.keys().next().value;
      if (!oldestKey) break;
      const oldestVal = tvSegmentCache.get(oldestKey);
      if (oldestVal) tvSegmentTotalBytes -= oldestVal.buf.byteLength;
      tvSegmentCache.delete(oldestKey);
    }
  };

  const fetchAndCacheTvSegment = (absUrl: string): Promise<CachedTvSegment | null> => {
    const existing = tvSegmentCache.get(absUrl);
    if (existing && Date.now() - existing.ts < TV_SEGMENT_TTL_MS) {
      return Promise.resolve(existing);
    }
    const inflight = tvSegmentInFlight.get(absUrl);
    if (inflight) return inflight;

    let parsed: URL;
    try {
      parsed = new URL(absUrl);
    } catch {
      return Promise.resolve(null);
    }
    if (!isSafeHttpUrl(absUrl) || !isAllowedStreamHost(parsed.hostname)) {
      return Promise.resolve(null);
    }
    const allowBdix = process.env.ALLOW_BDIX_SCRAPE === 'true';
    const isLearned = learnedStreamHosts.has(parsed.hostname.toLowerCase().replace(/^www\./, ''));
    if (!allowBdix && !isLearned && isPrivateOrLocalHostname(parsed.hostname)) {
      return Promise.resolve(null);
    }

    const promise = (async (): Promise<CachedTvSegment | null> => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 9000);
      try {
        const up = await fetch(parsed.toString(), {
          redirect: 'follow',
          signal: ctrl.signal,
          headers: buildStreamHeaders(parsed),
        });
        if (!up.ok) return null;
        if (up.url) learnStreamHost(up.url);
        const ctypeRaw = (up.headers.get('content-type') || '').toLowerCase();
        const lowerPath = parsed.pathname.toLowerCase();
        const ctype =
          ctypeRaw && ctypeRaw !== 'application/octet-stream'
            ? ctypeRaw
            : lowerPath.endsWith('.ts')
              ? 'video/mp2t'
              : lowerPath.endsWith('.m4s') || lowerPath.endsWith('.mp4')
                ? 'video/mp4'
                : 'video/mp2t';
        const cl = Number(up.headers.get('content-length') || 0);
        if (cl > TV_SEGMENT_MAX_ITEM_BYTES) return null;
        const arr = await up.arrayBuffer();
        const buf = Buffer.from(arr);
        if (buf.byteLength === 0 || buf.byteLength > TV_SEGMENT_MAX_ITEM_BYTES) return null;
        setTvSegmentCache(absUrl, buf, ctype);
        return { buf, ctype, ts: Date.now() };
      } catch {
        return null;
      } finally {
        clearTimeout(t);
        tvSegmentInFlight.delete(absUrl);
      }
    })();

    tvSegmentInFlight.set(absUrl, promise);
    return promise;
  };

  const rewriteAndCacheHlsPlaylist = (text: string, finalBase: string, cacheKey: string): string => {
    const segUrls: string[] = [];
    const rewritten = text
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/gi, (_m, uri: string) => {
            try {
              const abs = new URL(uri, finalBase).toString();
              if (!isSafeHttpUrl(abs)) return `URI="${uri}"`;
              learnStreamHost(abs);
              return `URI="/api/tv/proxy?url=${encodeURIComponent(abs)}"`;
            } catch {
              return `URI="${uri}"`;
            }
          });
        }
        try {
          const abs = new URL(trimmed, finalBase).toString();
          if (!isSafeHttpUrl(abs)) return line;
          learnStreamHost(abs);
          if (/\.(ts|m4s|mp4|aac)(\?|$)/i.test(abs)) segUrls.push(abs);
          return `/api/tv/proxy?url=${encodeURIComponent(abs)}`;
        } catch {
          return line;
        }
      })
      .join('\n');

    setTvManifestCache(cacheKey, rewritten);
    // Lookahead prefetch latest 2 media segments silently into RAM for <2ms delivery
    if (segUrls.length > 0) {
      for (const seg of segUrls.slice(-2)) {
        void fetchAndCacheTvSegment(seg);
      }
    }
    return rewritten;
  };

  // Pre-warm a channel's playlist + latest segments in RAM (used silently for instant zero-lag channel switches)
  app.get('/api/tv/warmup', async (req, res) => {
    const rawUrl = normalizeStreamUrl(typeof req.query.url === 'string' ? req.query.url.trim() : '');
    if (!rawUrl || !isSafeHttpUrl(rawUrl)) {
      res.status(400).json({ ok: false });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ ok: false });
      return;
    }
    if (!isAllowedStreamHost(parsed.hostname)) {
      res.status(403).json({ ok: false });
      return;
    }
    const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
    const isLearnedHost = learnedStreamHosts.has(parsed.hostname.toLowerCase().replace(/^www\./, ''));
    if (!allowBdixScrape && !isLearnedHost && isPrivateOrLocalHostname(parsed.hostname)) {
      res.status(403).json({ ok: false });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
    // Run async warm-up after returning immediately
    void (async () => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      try {
        const up = await fetch(parsed.toString(), {
          redirect: 'follow',
          signal: ctrl.signal,
          headers: buildStreamHeaders(parsed),
        });
        if (!up.ok) return;
        const ctype = (up.headers.get('content-type') || '').toLowerCase();
        if (!ctype.includes('mpegurl') && !parsed.pathname.toLowerCase().endsWith('.m3u8')) return;
        const text = await up.text();
        if (text.includes('#EXTM3U')) {
          rewriteAndCacheHlsPlaylist(text, up.url || parsed.toString(), parsed.toString());
        }
      } catch {
        // ignore warmup failure
      } finally {
        clearTimeout(t);
      }
    })();
  });

  // High-speed CORS-free HLS / MPEG-TS proxy for Flussonic & registered TV streams.
  // Uses res.on('close') (NOT req.on('close')) so Node 22 never aborts GET streams early.
  app.get('/api/tv/proxy', async (req, res) => {
    const rawInput = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawUrl = normalizeStreamUrl(rawInput);
    if (!rawUrl || !isSafeHttpUrl(rawUrl)) {
      res.status(400).send('Invalid stream URL');
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).send('Malformed stream URL');
      return;
    }
    if (!isAllowedStreamHost(parsed.hostname)) {
      res.status(403).send('Stream host not allowlisted');
      return;
    }
    const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
    const isLearnedHost = learnedStreamHosts.has(parsed.hostname.toLowerCase().replace(/^www\./, ''));
    if (!allowBdixScrape && !isLearnedHost && isPrivateOrLocalHostname(parsed.hostname)) {
      res.status(403).send('Private stream host disabled');
      return;
    }

    const normalizedKey = parsed.toString();
    const lowerPath = parsed.pathname.toLowerCase();
    const hasRange = Boolean(req.headers.range);

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range');
    res.setHeader('X-Accel-Buffering', 'no');

    // Fast path 1: Serve fresh cached HLS playlist straight from RAM (<1ms)
    if (!hasRange && lowerPath.endsWith('.m3u8')) {
      const hit = tvManifestCache.get(normalizedKey);
      if (hit && Date.now() - hit.ts < TV_MANIFEST_TTL_MS) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.status(200).send(hit.body);
        return;
      }
    }

    // Fast path 2: Serve prefetched/cached HLS media segment straight from RAM (<2ms)
    if (!hasRange && /\.(ts|m4s|aac)$/i.test(lowerPath)) {
      const segHit = tvSegmentCache.get(normalizedKey);
      if (segHit && Date.now() - segHit.ts < TV_SEGMENT_TTL_MS) {
        res.setHeader('Cache-Control', 'public, max-age=20');
        res.setHeader('Content-Type', segHit.ctype);
        res.setHeader('Content-Length', String(segHit.buf.byteLength));
        res.status(200).send(segHit.buf);
        return;
      }
      const inFlight = tvSegmentInFlight.get(normalizedKey);
      if (inFlight) {
        const awaited = await inFlight;
        if (awaited) {
          res.setHeader('Cache-Control', 'public, max-age=20');
          res.setHeader('Content-Type', awaited.ctype);
          res.setHeader('Content-Length', String(awaited.buf.byteLength));
          res.status(200).send(awaited.buf);
          return;
        }
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    // CRITICAL: Listen on `res` close (client disconnect), NOT `req` close (request body EOF in Node 18+/22)!
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const upstream = await fetch(normalizedKey, {
        redirect: 'follow',
        signal: controller.signal,
        headers: buildStreamHeaders(
          parsed,
          req.headers.range ? String(req.headers.range) : undefined
        ),
      });
      clearTimeout(timer);

      if (!upstream.ok) {
        res.status(upstream.status).send(`Upstream HTTP ${upstream.status}`);
        return;
      }

      const finalBase = upstream.url || normalizedKey;
      if (upstream.url) learnStreamHost(upstream.url);

      const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
      const isPlaylist =
        ctype.includes('mpegurl') ||
        ctype.includes('x-mpegurl') ||
        lowerPath.endsWith('.m3u8');

      if (isPlaylist) {
        const text = await upstream.text();
        if (!text.includes('#EXTM3U')) {
          res.status(502).send('Invalid HLS playlist');
          return;
        }
        const rewritten = rewriteAndCacheHlsPlaylist(text, finalBase, normalizedKey);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.status(200).send(rewritten);
        return;
      }

      const outType =
        ctype && ctype !== 'application/octet-stream'
          ? ctype
          : lowerPath.endsWith('.ts') || lowerPath.includes('/mpegts')
            ? 'video/mp2t'
            : lowerPath.endsWith('.m4s') || lowerPath.endsWith('.mp4')
              ? 'video/mp4'
              : ctype || 'video/mp2t';
      res.setHeader('Content-Type', outType);
      res.setHeader('Cache-Control', /\.(ts|m4s|aac)$/i.test(lowerPath) ? 'public, max-age=20' : 'no-store');
      const contentLen = upstream.headers.get('content-length');
      if (contentLen && !upstream.headers.get('content-encoding')) {
        res.setHeader('Content-Length', contentLen);
      }
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      res.status(upstream.status);

      const canBufferSegment =
        !hasRange &&
        /\.(ts|m4s|aac)$/i.test(lowerPath) &&
        Number(contentLen || 0) <= TV_SEGMENT_MAX_ITEM_BYTES;

      if (upstream.body) {
        const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
        const chunks: Buffer[] = [];
        let collected = 0;
        nodeStream.on('data', (chunk: Buffer) => {
          if (canBufferSegment && collected + chunk.byteLength <= TV_SEGMENT_MAX_ITEM_BYTES) {
            chunks.push(chunk);
            collected += chunk.byteLength;
          }
        });
        nodeStream.on('end', () => {
          if (canBufferSegment && collected > 0 && collected <= TV_SEGMENT_MAX_ITEM_BYTES) {
            setTvSegmentCache(normalizedKey, Buffer.concat(chunks), outType);
          }
        });
        nodeStream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
      } else {
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (canBufferSegment) setTvSegmentCache(normalizedKey, buf, outType);
        res.send(buf);
      }
    } catch {
      clearTimeout(timer);
      if (!res.headersSent) res.status(502).send('Stream unreachable');
      else res.end();
    }
  });

  // Persistent Live TV snapshot storage (saved once to disk — no repeated live checks needed)
  const TV_SNAPSHOT_DIR = path.resolve(DATA_DIR, 'tv-snapshots');
  const TV_SNAPSHOT_TTL_MS = 6 * 60 * 60 * 1000;
  const ensureTvSnapshotDir = () => {
    if (!fs.existsSync(TV_SNAPSHOT_DIR)) {
      fs.mkdirSync(TV_SNAPSHOT_DIR, { recursive: true });
    }
  };
  const safeChannelIdSlug = (raw: string): string => raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);

  let ffmpegAvailable: boolean | null = null;
  let tvSnapshotJobRunning = false;
  const checkFfmpegAvailable = (): Promise<boolean> => {
    if (ffmpegAvailable !== null) return Promise.resolve(ffmpegAvailable);
    return new Promise((resolve) => {
      execFile('ffmpeg', ['-version'], { timeout: 2000 }, (err) => {
        ffmpegAvailable = !err;
        resolve(ffmpegAvailable);
      });
    });
  };

  async function captureTvSnapshotWithFfmpeg(channel: TVChannel): Promise<boolean> {
    if (!(await checkFfmpegAvailable())) return false;
    const allowPrivate = process.env.ALLOW_BDIX_SCRAPE === 'true';
    const streamUrl = normalizeStreamUrl(channel.streamUrl);
    if (!isSafeHttpUrl(streamUrl)) return false;
    try {
      const parsed = new URL(streamUrl);
      if (!allowPrivate && isPrivateOrLocalHostname(parsed.hostname)) return false;
    } catch {
      return false;
    }
    const slug = safeChannelIdSlug(channel.id);
    if (!slug) return false;
    ensureTvSnapshotDir();
    const outPath = path.resolve(TV_SNAPSHOT_DIR, `${slug}.jpg`);
    if (!outPath.startsWith(TV_SNAPSHOT_DIR + path.sep)) return false;
    const tmpPath = path.resolve(TV_SNAPSHOT_DIR, `${slug}.${process.pid}.tmp.jpg`);

    return new Promise((resolve) => {
      execFile(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-rw_timeout',
          '4000000',
          '-i',
          streamUrl,
          '-frames:v',
          '1',
          '-vf',
          'scale=320:180:force_original_aspect_ratio=increase,crop=320:180',
          '-q:v',
          '5',
          tmpPath,
        ],
        { timeout: 7000 },
        (err) => {
          if (err || !fs.existsSync(tmpPath)) {
            try {
              if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
            } catch {
              // ignore
            }
            resolve(false);
            return;
          }
          try {
            const stat = fs.statSync(tmpPath);
            if (stat.size > 1024 && stat.size < 300 * 1024) {
              fs.renameSync(tmpPath, outPath);
              resolve(true);
            } else {
              fs.unlinkSync(tmpPath);
              resolve(false);
            }
          } catch {
            resolve(false);
          }
        }
      );
    });
  }

  async function refreshTvSnapshotsInBackground(): Promise<void> {
    if (tvSnapshotJobRunning) return;
    if (!(await checkFfmpegAvailable())) return;
    tvSnapshotJobRunning = true;
    try {
      ensureTvSnapshotDir();
      const now = Date.now();
      const onlineChannels = db.channels.filter((c) => {
        if (!c.isActive || c.kind === 'embed') return false;
        const st = serverReachability[c.streamUrl]?.status;
        if (st !== 'working' && st !== 'slow') return false;
        const slug = safeChannelIdSlug(c.id);
        if (!slug) return false;
        const snapPath = path.resolve(TV_SNAPSHOT_DIR, `${slug}.jpg`);
        if (fs.existsSync(snapPath)) {
          try {
            if (now - fs.statSync(snapPath).mtimeMs < TV_SNAPSHOT_TTL_MS) return false;
          } catch {
            // re-capture
          }
        }
        return true;
      });
      // Prioritize STC Flussonic healthy channels first so the main grid gets live broadcast thumbnails rapidly
      onlineChannels.sort((a, b) => {
        const sa = isStcServerChannel(a);
        const sb = isStcServerChannel(b);
        if (sa !== sb) return sa ? -1 : 1;
        const la = serverReachability[a.streamUrl]?.latencyMs ?? 99999;
        const lb = serverReachability[b.streamUrl]?.latencyMs ?? 99999;
        return la - lb;
      });
      // Capture sequentially / low impact (up to 30 per pass) so streaming CPU stays near 0%
      for (const ch of onlineChannels.slice(0, 30)) {
        await captureTvSnapshotWithFfmpeg(ch);
      }
    } finally {
      tvSnapshotJobRunning = false;
    }
  }

  app.get('/api/tv/snapshot/:channelId', (req, res) => {
    const slug = safeChannelIdSlug(String(req.params.channelId || ''));
    if (!slug) {
      res.status(400).end();
      return;
    }
    const snapPath = path.resolve(TV_SNAPSHOT_DIR, `${slug}.jpg`);
    if (!snapPath.startsWith(TV_SNAPSHOT_DIR + path.sep) || !fs.existsSync(snapPath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=21600');
    res.sendFile(snapPath);
  });

  app.post('/api/tv/snapshot/:channelId', (req, res) => {
    const slug = safeChannelIdSlug(String(req.params.channelId || ''));
    if (!slug || !db.channels.some((c) => safeChannelIdSlug(c.id) === slug && c.isActive)) {
      res.status(404).json({ ok: false });
      return;
    }
    const dataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl : '';
    const match = dataUrl.match(/^data:image\/(jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ ok: false });
      return;
    }
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length < 800 || buf.length > 260 * 1024) {
      res.status(400).json({ ok: false });
      return;
    }
    ensureTvSnapshotDir();
    const outPath = path.resolve(TV_SNAPSHOT_DIR, `${slug}.jpg`);
    if (!outPath.startsWith(TV_SNAPSHOT_DIR + path.sep)) {
      res.status(400).json({ ok: false });
      return;
    }
    // Only overwrite if snapshot is missing or older than 1 hour
    try {
      if (fs.existsSync(outPath) && Date.now() - fs.statSync(outPath).mtimeMs < 60 * 60 * 1000) {
        res.json({ ok: true, skipped: true });
        return;
      }
      fs.writeFileSync(outPath, buf);
      res.json({ ok: true, saved: true });
    } catch {
      res.status(500).json({ ok: false });
    }
  });

  // Expose list of channels that already have a saved snapshot so UI doesn't spam 404 requests
  app.get('/api/tv/snapshots', (_req, res) => {
    try {
      ensureTvSnapshotDir();
      const files = fs.readdirSync(TV_SNAPSHOT_DIR);
      const ids = files
        .filter((f) => f.endsWith('.jpg'))
        .map((f) => f.slice(0, -4));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ids });
    } catch {
      res.json({ ids: [] });
    }
  });

  // Persistent Official TV Logo & Site Icon local disk cache (fast LAN serving, zero broken CDN links)
  const TV_LOGO_DIR = path.resolve(DATA_DIR, 'tv-logos');
  const SITE_ICON_DIR = path.resolve(DATA_DIR, 'site-icons');
  let logoSyncRunning = false;

  const ensureLogoDirs = () => {
    if (!fs.existsSync(TV_LOGO_DIR)) fs.mkdirSync(TV_LOGO_DIR, { recursive: true });
    if (!fs.existsSync(SITE_ICON_DIR)) fs.mkdirSync(SITE_ICON_DIR, { recursive: true });
  };

  const LOGO_EXT_MIME: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
  };

  const findCachedAsset = (dir: string, slug: string): { filePath: string; mime: string } | null => {
    for (const [ext, mime] of Object.entries(LOGO_EXT_MIME)) {
      const candidate = path.resolve(dir, `${slug}${ext}`);
      if (candidate.startsWith(dir + path.sep) && fs.existsSync(candidate)) {
        return { filePath: candidate, mime };
      }
    }
    return null;
  };

  const extFromContentType = (ct: string, urlStr: string): string | null => {
    const clean = ct.toLowerCase().split(';')[0].trim();
    if (clean === 'image/png') return '.png';
    if (clean === 'image/webp') return '.webp';
    if (clean === 'image/jpeg' || clean === 'image/jpg') return '.jpg';
    if (clean === 'image/svg+xml') return '.svg';
    if (clean === 'image/x-icon' || clean === 'image/vnd.microsoft.icon') return '.ico';
    const pathLower = urlStr.toLowerCase().split('?')[0];
    if (pathLower.endsWith('.png')) return '.png';
    if (pathLower.endsWith('.webp')) return '.webp';
    if (pathLower.endsWith('.jpg') || pathLower.endsWith('.jpeg')) return '.jpg';
    if (pathLower.endsWith('.svg')) return '.svg';
    if (pathLower.endsWith('.ico')) return '.ico';
    return null;
  };

  const CHANNEL_LOGO_ID_ALIASES: Record<string, string> = {
    somoytv: 'SomoyNewsTV.bd',
    andpicture: 'Andpictures.in',
    colorsbangla: 'ColorsBangla.in',
    colorsbanglahd: 'ColorsBangla.in',
    discoverybangla: 'Discovery.de',
    iqraatv: 'IqraaArabic.sa',
    holyquranlive: 'AlMajdHolyQuran.sa',
    makkahlive: 'MakkahLive.bd',
    tsportshd: 'TSports.bd',
    gazitvhd: 'GTV.bd',
    btv: 'BTV.bd',
  };

  const downloadImageToCache = async (
    rawUrl: string,
    targetDir: string,
    slug: string,
    allowLocalLan = false
  ): Promise<boolean> => {
    if (!isSafeHttpUrl(rawUrl)) return false;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return false;
    }
    if (!allowLocalLan && isPrivateOrLocalHostname(parsed.hostname)) return false;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(parsed.toString(), {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/svg+xml,image/*;q=0.8,*/*;q=0.2',
        },
      });
      if (!resp.ok) return false;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) return false;
      const ext = extFromContentType(ct, resp.url || rawUrl);
      if (!ext) return false;
      const arr = await resp.arrayBuffer();
      if (arr.byteLength < 120 || arr.byteLength > 1.5 * 1024 * 1024) return false;
      const outPath = path.resolve(targetDir, `${slug}${ext}`);
      if (!outPath.startsWith(targetDir + path.sep)) return false;
      // Remove any stale extension for same slug
      for (const oldExt of Object.keys(LOGO_EXT_MIME)) {
        const oldPath = path.resolve(targetDir, `${slug}${oldExt}`);
        if (oldPath !== outPath && oldPath.startsWith(targetDir + path.sep) && fs.existsSync(oldPath)) {
          fs.unlinkSync(oldPath);
        }
      }
      fs.writeFileSync(outPath, Buffer.from(arr));
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };

  async function syncAllLogosAndIcons(forceRefresh = false): Promise<{
    channelsMatched: number;
    channelsCached: number;
    sitesCached: number;
  }> {
    if (logoSyncRunning) {
      return { channelsMatched: 0, channelsCached: 0, sitesCached: 0 };
    }
    logoSyncRunning = true;
    ensureLogoDirs();
    let channelsMatched = 0;
    let channelsCached = 0;
    let sitesCached = 0;
    let dbDirty = false;

    try {
      // Load iptv-org logo index only if at least one channel lacks logoUrl or forceRefresh is true
      const needsIndex =
        forceRefresh || db.channels.some((c) => !c.logoUrl || !findCachedAsset(TV_LOGO_DIR, safeChannelIdSlug(c.id)));
      const logoById = new Map<string, string>();
      const exactMap = new Map<string, string>();
      const looseMap = new Map<string, string>();
      const normFull = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '').trim();
      const normLoose = (s: string) =>
        (s || '')
          .toLowerCase()
          .replace(/\b(hd|fhd|sd|4k|uhd|tv|live|public|bangla|bd|in|uk)\b/g, '')
          .replace(/[^a-z0-9]+/g, '')
          .trim();

      if (needsIndex) {
        try {
          const [chResp, logoResp] = await Promise.all([
            fetch('https://iptv-org.github.io/api/channels.json'),
            fetch('https://iptv-org.github.io/api/logos.json'),
          ]);
          if (chResp.ok && logoResp.ok) {
            const apiChannels = (await chResp.json()) as { id: string; name: string; alt_names?: string[] }[];
            const apiLogos = (await logoResp.json()) as { channel: string; url: string; format?: string }[];
            const bestLogo = new Map<string, { url: string; good: boolean }>();
            for (const l of apiLogos) {
              if (!l.channel || !l.url || !isSafeHttpUrl(l.url)) continue;
              const fmt = (l.format || '').toUpperCase();
              const good =
                fmt === 'PNG' || fmt === 'WEBP' || fmt === 'JPEG' || fmt === 'JPG' || /\.(png|webp|jpg|jpeg)(\?|$)/i.test(l.url);
              const prev = bestLogo.get(l.channel);
              if (!prev || (good && !prev.good)) {
                bestLogo.set(l.channel, { url: l.url, good });
              }
            }
            for (const [id, entry] of bestLogo.entries()) {
              logoById.set(id, entry.url);
            }
            for (const c of apiChannels) {
              const url = logoById.get(c.id);
              if (!url) continue;
              for (const n of [c.name, ...(c.alt_names || [])]) {
                const k1 = normFull(n);
                if (k1 && !exactMap.has(k1)) exactMap.set(k1, url);
                const k2 = normLoose(n);
                if (k2 && !looseMap.has(k2)) looseMap.set(k2, url);
              }
            }
          }
        } catch {
          // Offline or rate-limited — continue using existing logoUrl fields
        }
      }

      // Match & cache channel logos (concurrency 6)
      const queue = [...db.channels];
      const workers = Array.from({ length: 6 }, async () => {
        while (queue.length > 0) {
          const ch = queue.shift();
          if (!ch) break;
          const slug = safeChannelIdSlug(ch.id);
          if (!slug) continue;

          const baseName = ch.name.replace(/\(.*?\)/g, '').trim();
          const k1 = normFull(baseName);
          const k2 = normLoose(baseName);
          const aliasId = CHANNEL_LOGO_ID_ALIASES[k1] || CHANNEL_LOGO_ID_ALIASES[k2];
          let resolvedUrl = ch.logoUrl && isSafeHttpUrl(ch.logoUrl) ? ch.logoUrl : '';
          if (!resolvedUrl || forceRefresh) {
            const apiHit = (aliasId && logoById.get(aliasId)) || exactMap.get(k1) || looseMap.get(k2);
            if (apiHit) {
              resolvedUrl = apiHit;
              if (ch.logoUrl !== apiHit) {
                ch.logoUrl = apiHit;
                dbDirty = true;
              }
            }
          }
          if (resolvedUrl) {
            channelsMatched++;
            if (forceRefresh || !findCachedAsset(TV_LOGO_DIR, slug)) {
              const saved = await downloadImageToCache(resolvedUrl, TV_LOGO_DIR, slug, false);
              if (saved) channelsCached++;
            } else {
              channelsCached++;
            }
          }
        }
      });
      await Promise.all(workers);

      // Cache site favicons / icons for active sites
      for (const site of db.sites) {
        const slug = safeChannelIdSlug(site.id);
        if (!slug) continue;
        if (!forceRefresh && findCachedAsset(SITE_ICON_DIR, slug)) {
          sitesCached++;
          continue;
        }
        const candidates: string[] = [];
        if (site.logoUrl && isSafeHttpUrl(site.logoUrl)) candidates.push(site.logoUrl);
        try {
          const origin = new URL(site.url).origin;
          if (/^https?:\/\//i.test(origin) && !/\.m3u8?(\?|$)/i.test(site.url)) {
            candidates.push(`${origin}/apple-touch-icon.png`, `${origin}/favicon.png`, `${origin}/favicon.ico`);
          }
        } catch {
          // Skip invalid URLs
        }
        for (const cand of candidates) {
          const saved = await downloadImageToCache(cand, SITE_ICON_DIR, slug, false);
          if (saved) {
            if (!site.logoUrl) {
              site.logoUrl = cand;
              dbDirty = true;
            }
            sitesCached++;
            break;
          }
        }
      }

      if (dbDirty) {
        saveDatabase(db);
      }
      return { channelsMatched, channelsCached, sitesCached };
    } finally {
      logoSyncRunning = false;
    }
  }

  app.get('/api/tv/logos', (_req, res) => {
    try {
      ensureLogoDirs();
      const ids = Array.from(
        new Set(
          fs
            .readdirSync(TV_LOGO_DIR)
            .map((f) => {
              const dot = f.lastIndexOf('.');
              return dot > 0 && LOGO_EXT_MIME[f.slice(dot).toLowerCase()] ? f.slice(0, dot) : '';
            })
            .filter(Boolean)
        )
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ids });
    } catch {
      res.json({ ids: [] });
    }
  });

  app.get('/api/tv/logo/:channelId', (req, res) => {
    const slug = safeChannelIdSlug(String(req.params.channelId || ''));
    if (!slug) {
      res.status(400).end();
      return;
    }
    ensureLogoDirs();
    const asset = findCachedAsset(TV_LOGO_DIR, slug);
    if (!asset) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', asset.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(asset.filePath);
  });

  app.get('/api/site/icons', (_req, res) => {
    try {
      ensureLogoDirs();
      const ids = Array.from(
        new Set(
          fs
            .readdirSync(SITE_ICON_DIR)
            .map((f) => {
              const dot = f.lastIndexOf('.');
              return dot > 0 && LOGO_EXT_MIME[f.slice(dot).toLowerCase()] ? f.slice(0, dot) : '';
            })
            .filter(Boolean)
        )
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ids });
    } catch {
      res.json({ ids: [] });
    }
  });

  app.get('/api/site/icon/:siteId', (req, res) => {
    const slug = safeChannelIdSlug(String(req.params.siteId || ''));
    if (!slug) {
      res.status(400).end();
      return;
    }
    ensureLogoDirs();
    const asset = findCachedAsset(SITE_ICON_DIR, slug);
    if (!asset) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', asset.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(asset.filePath);
  });

  app.post('/api/admin/logos/sync', requireAdmin, async (req, res) => {
    try {
      const force = Boolean(req.body?.force);
      const result = await syncAllLogosAndIcons(force);
      res.json({ ok: true, ...result });
    } catch {
      res.status(500).json({ ok: false, error: 'Logo sync failed.' });
    }
  });

  // Dedicated parser for Showtime BD Today Uploaded grid (IMDb rating, size, views, direct Download link)
  const parseShowTimeTodayUpload = (html: string, baseUrl: string, site: BdixSite): LiveCatalogRecord[] => {
    const out: LiveCatalogRecord[] = [];
    const seen = new Set<string>();
    const now = Date.now();
    const decodeEnt = (s: string) =>
      (s || '')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&#8217;|&#x27;/gi, "'")
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const parts = html.split(/<div\s+class="single_movie/i).slice(1);
    for (const part of parts) {
      if (out.length >= 24) break;
      const hrefM = part.match(/href=["']([^"']*\/SingleMovie\/\d+[^"']*)["']/i);
      const imgM = part.match(/<img[^>]+(?:data-src|src)=["']([^"']+)["']/i);
      const capM = part.match(/<figcaption>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i);
      const ratingM = part.match(/<h5>[\s\S]*?(\d\.\d)/i);
      const sizeM = part.match(/<h6>\s*([^<]+?)\s*<\/h6>/i);
      const viewsM = part.match(/movie-card-views[\s\S]*?(\d[\d,.]*[KM]?)\s*<span/i);
      const dlM = part.match(/class="movie-card-download"[^>]*href=["']([^"']+)["']/i);
      if (!hrefM?.[1] || !imgM?.[1]) continue;

      let absUrl = '';
      let absPoster = '';
      let dlUrl: string | undefined;
      try {
        absUrl = new URL(hrefM[1].trim(), baseUrl).toString();
        absPoster = new URL(imgM[1].trim(), baseUrl).toString();
        if (dlM?.[1]) dlUrl = new URL(dlM[1].trim(), baseUrl).toString();
      } catch {
        continue;
      }
      if (!isSafeHttpUrl(absUrl) || !isSafeHttpUrl(absPoster) || seen.has(absUrl)) continue;
      const rawTitle = decodeEnt((capM?.[1] || '').replace(/<[^>]+>/g, ' '));
      if (!rawTitle || rawTitle.length < 2) continue;

      const year = extractYearTag(rawTitle) || '2026';
      const qual = extractQualityTag(rawTitle) || 'HD';
      const rating = ratingM?.[1]?.trim();
      const size = sizeM?.[1]?.replace(/<[^>]+>/g, '').trim();
      const viewsLabel = viewsM?.[1] ? `${viewsM[1]} views` : undefined;
      const cleanTitle =
        rawTitle
          .replace(/\(\d{4}\)/g, '')
          .replace(/\b(4K|2160P|1080P|720P|WEB-?DL|WEBRIP|HDTC|CAMRIP|HDRIP|BLURAY|WEBHD)\b/gi, '')
          .replace(/\s{2,}/g, ' ')
          .trim() || rawTitle;
      if (isGarbageCatalogItem(cleanTitle, absUrl, absPoster)) continue;

      seen.add(absUrl);
      const { firstSeenAt } = stampFirstSeen(absUrl, now - out.length * 1000);
      out.push({
        id: `live-${site.id}-${crypto.createHash('md5').update(absUrl).digest('hex').slice(0, 8)}`,
        title: cleanTitle,
        subtitle: [rating ? `IMDb ${rating}` : '', size || '', 'Showtime Today'].filter(Boolean).join(' · '),
        category: guessMediaCategory(rawTitle),
        siteId: site.id,
        serverName: 'Showtime BD',
        url: absUrl,
        downloadUrl: dlUrl && isSafeHttpUrl(dlUrl) ? dlUrl : undefined,
        posterUrl: toProxiedPosterUrl(absPoster),
        year,
        views: size || viewsLabel,
        quality: [qual, rating ? `★ ${rating}` : ''].filter(Boolean).join('|'),
        language: /hindi/i.test(rawTitle) ? 'Hindi Dubbed' : 'HD Stream',
        accentHex: '#E11D48',
        isLiveFetched: true,
        isNew: true,
        firstSeenAt,
      });
    }
    return out;
  };

  // Dedicated section-aware parser for Showtime BD (real 2026 Hollywood/Bollywood/South/Bangla/Trending posters)
  const parseShowTimeSections = (html: string, baseUrl: string, site: BdixSite): LiveCatalogRecord[] => {
    const out: LiveCatalogRecord[] = [];
    const seen = new Set<string>();
    const now = Date.now();

    const mapSectionCategory = (heading: string): { category: string; isTrending: boolean } => {
      const h = heading.toLowerCase();
      if (h.includes('trending') || h.includes('must watch') || h.includes('popular')) {
        return { category: 'Movies', isTrending: true };
      }
      if (h.includes('hollywood') || h.includes('english')) return { category: 'English Movies', isTrending: false };
      if (h.includes('bollywood') || h.includes('hindi') || h.includes('indian')) return { category: 'Indian Movies', isTrending: false };
      if (h.includes('tamil') || h.includes('telugu') || h.includes('south')) return { category: 'South Indian', isTrending: false };
      if (h.includes('bangla') || h.includes('natok')) return { category: 'Bangla & Natok', isTrending: false };
      if (h.includes('animation') || h.includes('anime') || h.includes('kids')) return { category: 'Anime & Kids', isTrending: false };
      if (h.includes('series') || h.includes('tv show')) return { category: 'Web Series', isTrending: false };
      return { category: 'Movies', isTrending: false };
    };

    // Parse `<article class="featured-card">` carousel items first (Must Watch / Trending)
    const featuredRegex = /<article\s+class="featured-card"[^>]*>([\s\S]*?)<\/article>/gi;
    let fm: RegExpExecArray | null;
    while ((fm = featuredRegex.exec(html)) !== null && out.length < 18) {
      const block = fm[1];
      const hrefM = block.match(/href=["']([^"']+)["']/i);
      const imgM = block.match(/<img[^>]+src=["']([^"']+)["']/i);
      const titleM = block.match(/class="featured-title"[^>]*>([\s\S]*?)<\/a>/i) || block.match(/alt=["']([^"']+)["']/i);
      if (!hrefM?.[1] || !imgM?.[1] || !titleM?.[1]) continue;
      let absUrl = '';
      let absPoster = '';
      try {
        absUrl = new URL(hrefM[1].trim(), baseUrl).toString();
        absPoster = new URL(imgM[1].trim(), baseUrl).toString();
      } catch {
        continue;
      }
      if (!isSafeHttpUrl(absUrl) || !isSafeHttpUrl(absPoster) || seen.has(absUrl)) continue;
      seen.add(absUrl);
      const rawTitle = titleM[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
      const year = extractYearTag(rawTitle) || '2026';
      const quality = extractQualityTag(rawTitle) || 'HD';
      const cleanTitle = rawTitle.replace(/\(\d{4}\)/g, '').replace(/\b(WEB-?DL|HDTC|CAMRIP|HDRIP|BLURAY|4K|1080P|720P)\b/gi, '').replace(/\s{2,}/g, ' ').trim();
      const finalTitle = cleanTitle || rawTitle;
      if (isGarbageCatalogItem(finalTitle, absUrl, absPoster)) continue;
      const { firstSeenAt, isNew } = stampFirstSeen(absUrl, now - out.length * 1000);
      out.push({
        id: `live-${site.id}-${crypto.createHash('md5').update(absUrl).digest('hex').slice(0, 8)}`,
        title: finalTitle,
        subtitle: `Trending now on ${normalizeCatalogServerName(site)}`,
        category: guessMediaCategory(rawTitle),
        siteId: site.id,
        serverName: normalizeCatalogServerName(site),
        url: absUrl,
        posterUrl: toProxiedPosterUrl(absPoster),
        year,
        quality,
        language: /hindi/i.test(rawTitle) ? 'Hindi Dubbed' : 'HD Stream',
        accentHex: '#F97316',
        isLiveFetched: true,
        isNew: isNew || out.length < 8,
        firstSeenAt,
      });
    }

    const decodeEntities = (s: string): string =>
      s
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&#8217;|&#x27;/gi, "'")
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    // Split by `<span class="h33">Section Title</span>` to categorize every real poster accurately
    const sectionParts = html.split(/<span\s+class="h33">([^<]+)<\/span>/i);
    for (let i = 1; i < sectionParts.length; i += 2) {
      const heading = decodeEntities(sectionParts[i]);
      const body = sectionParts[i + 1] || '';
      const { category, isTrending } = mapSectionCategory(heading);
      const cardRegex = /<div\s+class="single_movie[\s\S]*?<figcaption>([\s\S]*?)<\/figcaption>/gi;
      const figRegex = /<div\s+class="single_movie[\s\S]*?<\/div>\s*<\/li>/gi;
      const blocks = body.match(figRegex) || body.match(cardRegex) || [];
      let countInSec = 0;
      for (const blk of blocks) {
        if (countInSec >= 10) break;
        const hrefM = blk.match(/href=["']([^"']+\/SingleMovie\/\d+[^"']*)["']/i) || blk.match(/href=["']([^"']+)["']/i);
        const imgM = blk.match(/<img[^>]+(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i);
        const capM = blk.match(/<figcaption>([\s\S]*?)<\/figcaption>/i);
        if (!hrefM?.[1] || !imgM?.[1]) continue;
        let absUrl = '';
        let absPoster = '';
        try {
          absUrl = new URL(hrefM[1].trim(), baseUrl).toString();
          absPoster = new URL(imgM[1].trim(), baseUrl).toString();
        } catch {
          continue;
        }
        if (!isSafeHttpUrl(absUrl) || !isSafeHttpUrl(absPoster) || seen.has(absUrl)) continue;
        const rawCap = decodeEntities((capM?.[1] || '').replace(/<[^>]+>/g, ' '));
        const fileFallback = decodeURIComponent(absPoster.split('/').pop() || '')
          .replace(/\.(jpg|jpeg|png|webp)$/i, '')
          .replace(/_/g, ' ')
          .trim();
        const rawTitle = rawCap.length >= 3 ? rawCap : fileFallback;
        if (!rawTitle || rawTitle.length < 2) continue;

        const year = extractYearTag(rawTitle) || extractYearTag(absPoster) || '2026';
        const quality = extractQualityTag(rawTitle) || extractQualityTag(absPoster) || 'HD';
        const sizeM = blk.match(/<h6>\s*([^<]+?)\s*<\/h6>/i);
        const capViewsM = rawTitle.match(/\b(\d[\d,.]*[KM]?\s*views?)\b/i);
        const views =
          sizeM?.[1]?.replace(/<[^>]+>/g, '').trim() ||
          (capViewsM ? capViewsM[1].replace(/\s+/g, ' ').trim() : undefined);
        const cleanTitle =
          rawTitle
            .replace(/\(\d{4}\)/g, '')
            .replace(/\b\d[\d,.]*[KM]?\s*views?\b/gi, '')
            .replace(/\bdownload\b/gi, '')
            .replace(/\b(4K|2160P|1080P|720P|WEB-?DL|WEBRIP|HDTC|CAMRIP|HDRIP|BLURAY|WEBHD)\b/gi, '')
            .replace(/\s{2,}/g, ' ')
            .trim() || rawTitle;

        if (isGarbageCatalogItem(cleanTitle, absUrl, absPoster)) continue;

        seen.add(absUrl);
        const srvName = normalizeCatalogServerName(site);
        const { firstSeenAt, isNew } = stampFirstSeen(absUrl, now - (out.length + 1) * 1000);
        out.push({
          id: `live-${site.id}-${crypto.createHash('md5').update(absUrl).digest('hex').slice(0, 8)}`,
          title: cleanTitle,
          subtitle: `${heading} · Live from ${srvName}`,
          category: isTrending ? guessMediaCategory(rawTitle) : category,
          siteId: site.id,
          serverName: srvName,
          url: absUrl,
          posterUrl: toProxiedPosterUrl(absPoster),
          year,
          views,
          quality,
          language: heading.includes('Bollywood') ? 'Hindi' : heading.includes('Tamil') ? 'South / Dubbed' : heading.includes('Bangla') ? 'Bangla' : heading.includes('Hollywood') ? 'English' : 'HD',
          accentHex: heading.includes('Bollywood') ? '#DC2626' : '#F97316',
          isLiveFetched: true,
          isNew: isTrending || isNew,
          firstSeenAt,
        });
        countInSec++;
      }
    }
    return out;
  };

  // Dedicated parser for Showtime BD category & NewMovie grids (60 real cards per page!)
  const parseShowTimeCategoryGrid = (
    html: string,
    baseUrl: string,
    site: BdixSite,
    categoryOverride?: string,
    sectionLabel?: string
  ): LiveCatalogRecord[] => {
    const out: LiveCatalogRecord[] = [];
    const seen = new Set<string>();
    const now = Date.now();
    const decodeEnt = (s: string) =>
      (s || '')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&#8217;|&#x27;/gi, "'")
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const parts = html.split(/<div\s+class="single_movie/i).slice(1);
    for (const part of parts) {
      if (out.length >= 24) break;
      const hrefM = part.match(/href=["']([^"']*\/SingleMovie\/\d+[^"']*)["']/i);
      const imgM = part.match(/<img[^>]+(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i);
      const capM = part.match(/<figcaption>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i);
      const ratingM = part.match(/<h5>[\s\S]*?(\d\.\d)/i);
      const sizeM = part.match(/<h6>\s*([^<]+?)\s*<\/h6>/i);
      const dlM = part.match(/class="movie-card-download"[^>]*href=["']([^"']+)["']/i);
      if (!hrefM?.[1] || !imgM?.[1]) continue;

      let absUrl = '';
      let absPoster = '';
      let dlUrl: string | undefined;
      try {
        absUrl = new URL(hrefM[1].trim(), baseUrl).toString();
        absPoster = new URL(imgM[1].trim(), baseUrl).toString();
        if (dlM?.[1]) dlUrl = new URL(dlM[1].trim(), baseUrl).toString();
      } catch {
        continue;
      }
      if (!isSafeHttpUrl(absUrl) || !isSafeHttpUrl(absPoster) || seen.has(absUrl)) continue;
      const rawTitle = decodeEnt((capM?.[1] || '').replace(/<[^>]+>/g, ' '));
      if (!rawTitle || rawTitle.length < 2) continue;

      const year = extractYearTag(rawTitle) || '2026';
      const qual = extractQualityTag(rawTitle) || 'HD';
      const rating = ratingM?.[1]?.trim();
      const size = sizeM?.[1]?.replace(/<[^>]+>/g, '').trim();
      const cleanTitle =
        rawTitle
          .replace(/\(\d{4}\)/g, '')
          .replace(/\b(4K|2160P|1080P|720P|WEB-?DL|WEBRIP|HDTC|CAMRIP|HDRIP|BLURAY|WEBHD)\b/gi, '')
          .replace(/\s{2,}/g, ' ')
          .trim() || rawTitle;
      if (isGarbageCatalogItem(cleanTitle, absUrl, absPoster)) continue;

      seen.add(absUrl);
      const { firstSeenAt, isNew } = stampFirstSeen(absUrl, now - out.length * 1000);
      const finalCategory = categoryOverride || guessMediaCategory(`${rawTitle} ${sectionLabel || ''}`);
      out.push({
        id: `live-${site.id}-${crypto.createHash('md5').update(absUrl).digest('hex').slice(0, 8)}`,
        title: cleanTitle,
        subtitle: [rating ? `IMDb ${rating}` : '', size || '', sectionLabel || 'Showtime BD'].filter(Boolean).join(' · '),
        category: finalCategory,
        siteId: site.id,
        serverName: 'Showtime BD',
        url: absUrl,
        downloadUrl: dlUrl && isSafeHttpUrl(dlUrl) ? dlUrl : undefined,
        posterUrl: toProxiedPosterUrl(absPoster),
        year,
        views: size,
        quality: [qual, rating ? `★ ${rating}` : ''].filter(Boolean).join('|'),
        language: /hindi|bollywood/i.test(`${rawTitle} ${sectionLabel || ''}`)
          ? 'Hindi'
          : /bangla/i.test(`${rawTitle} ${sectionLabel || ''}`)
            ? 'Bangla'
            : /tamil|telugu|south/i.test(`${rawTitle} ${sectionLabel || ''}`)
              ? 'South / Dubbed'
              : /english|hollywood/i.test(`${rawTitle} ${sectionLabel || ''}`)
                ? 'English'
                : 'HD Stream',
        accentHex: finalCategory === 'Indian Movies' ? '#DC2626' : finalCategory === 'Web Series' ? '#8B5CF6' : '#F97316',
        isLiveFetched: true,
        isNew: sectionLabel === 'New Releases' || isNew,
        firstSeenAt,
      });
    }
    return out;
  };

  const parsePosterHtmlCards = (html: string, baseUrl: string, site: BdixSite): LiveCatalogRecord[] => {
    if (isDirectoryIndexHtml(html)) return [];
    if (baseUrl.includes('showtimebd.com') && html.includes('single_movie')) {
      return html.includes('class="h33"')
        ? parseShowTimeSections(html, baseUrl, site)
        : parseShowTimeCategoryGrid(html, baseUrl, site);
    }
    const out: LiveCatalogRecord[] = [];
    const seen = new Set<string>();
    const now = Date.now();
    const srvName = normalizeCatalogServerName(site);
    // Match anchor cards (works for MovieHaat, DFlix/DiscoveryFTP, CircleFTP & modern movie portals)
    const anchorRegex = /<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match: RegExpExecArray | null;
    while ((match = anchorRegex.exec(html)) !== null && out.length < 36) {
      const rawHref = match[1].trim();
      const innerHtml = match[2];
      const surrounding = html.slice(Math.max(0, match.index - 220), Math.min(html.length, match.index + match[0].length + 220));
      if (!rawHref || rawHref === '../' || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) continue;
      let absUrl = '';
      try {
        absUrl = new URL(rawHref, baseUrl).toString();
      } catch {
        continue;
      }
      if (!isSafeHttpUrl(absUrl) || seen.has(absUrl)) continue;

      // Support lazy-loaded posters (data-src, data-lazy-src, data-original, src, CSS background-image)
      const imgMatch =
        innerHtml.match(/<img[^>]+(?:data-src|data-lazy-src|data-original|src)=["']([^"']+)["']/i) ||
        surrounding.match(/<img[^>]+(?:data-src|data-lazy-src|data-original|src)=["']([^"']+)["']/i) ||
        innerHtml.match(/url\(["']?([^"')]+)["']?\)/i) ||
        surrounding.match(/url\(["']?([^"')]+)["']?\)/i);

      let rawPosterUrl = '';
      if (imgMatch?.[1] && !imgMatch[1].startsWith('data:')) {
        try {
          const pAbs = new URL(imgMatch[1].trim(), baseUrl).toString();
          if (isSafeHttpUrl(pAbs)) rawPosterUrl = pAbs;
        } catch {
          // ignore
        }
      }
      if (!rawPosterUrl) continue;

      const altMatch = innerHtml.match(/alt=["']([^"']{3,90})["']/i);
      const rawText = innerHtml
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&nbsp;/g, ' ')
        .replace(/&#8217;/g, "'")
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\/$/, '');

      const titleCandidate = (rawText.length >= 3 ? rawText : altMatch?.[1] || '').trim();
      const plainContext = surrounding.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const year = extractYearTag(titleCandidate) || extractYearTag(plainContext);
      const quality = extractQualityTag(titleCandidate) || extractQualityTag(plainContext);
      const viewsMatch = plainContext.match(/\b(\d+(?:\.\d+)?[KM])\b|\bview[s]?\s*:?\s*(\d{2,6})\b/i);
      const views = viewsMatch ? (viewsMatch[1] || viewsMatch[2]) : undefined;
      const cleanTitle = titleCandidate
        .replace(/\b(4K|2160P|1080P|720P)\s*(WEB-?DL|BLURAY|HDRIP)?\b/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim() || titleCandidate;

      // CRITICAL: Validate RAW decoded href & poster URL BEFORE wrapping in /api/catalog/poster?url=
      if (isGarbageCatalogItem(cleanTitle, absUrl, rawPosterUrl)) continue;

      const isPlayable = /\.(mp4|mkv|webm|m3u8)(\?|$)/i.test(absUrl);
      const { firstSeenAt, isNew } = stampFirstSeen(absUrl, now);
      seen.add(absUrl);
      out.push({
        id: `live-${site.id}-${crypto.createHash('md5').update(absUrl).digest('hex').slice(0, 8)}`,
        title: cleanTitle,
        subtitle: isPlayable ? 'Direct stream or download ready' : `Newly pulled from ${srvName}`,
        category: guessMediaCategory(`${cleanTitle} ${absUrl} ${plainContext.slice(0, 120)}`),
        siteId: site.id,
        serverName: srvName,
        url: absUrl,
        downloadUrl: isPlayable ? absUrl : undefined,
        posterUrl: toProxiedPosterUrl(rawPosterUrl),
        year,
        views,
        quality,
        language: site.isBdixOnly ? 'BDIX Direct' : 'Online',
        accentHex: site.id === 'site-moviehaat' ? '#DC2626' : '#F97316',
        playableDirect: isPlayable,
        isLiveFetched: true,
        isNew,
        firstSeenAt,
      });
    }
    return out;
  };

  const parseDiscoveryFtpCards = (html: string, baseUrl: string, site: BdixSite): LiveCatalogRecord[] => {
    if (isDirectoryIndexHtml(html)) return [];
    const out: LiveCatalogRecord[] = [];
    const seen = new Set<string>();
    const now = Date.now();
    const decodeEnt = (s: string) =>
      s
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&#8217;|&#x27;/gi, "'")
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    // Match modern movies.discoveryftp.net/m & DFlix card anchors with real poster images
    const anchorRe = /<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = anchorRe.exec(html)) !== null && out.length < 48) {
      const rawHref = m[1].trim();
      const inner = m[2];
      if (
        !rawHref ||
        rawHref === '/' ||
        rawHref === '../' ||
        /^(javascript:|mailto:)/i.test(rawHref) ||
        /\/(login|register|logout|search|faq|dmca|contact|about|category|genre|year)(\/|$|\?)/i.test(rawHref)
      ) {
        continue;
      }
      let absUrl = '';
      try {
        absUrl = new URL(rawHref, baseUrl).toString();
      } catch {
        continue;
      }
      if (!isSafeHttpUrl(absUrl) || seen.has(absUrl)) continue;

      const context = html.slice(
        Math.max(0, m.index - 180),
        Math.min(html.length, m.index + m[0].length + 220)
      );
      const imgM =
        inner.match(/<img[^>]+(?:data-src|data-lazy-src|data-original|src)=["']([^"']+)["']/i) ||
        inner.match(/background-image\s*:\s*url\(["']?([^"')]+)["']?\)/i) ||
        context.match(/<img[^>]+(?:data-src|data-lazy-src|data-original|src)=["']([^"']+)["']/i);
      if (!imgM?.[1] || imgM[1].startsWith('data:')) continue;

      let absPoster = '';
      try {
        absPoster = new URL(imgM[1].trim(), baseUrl).toString();
      } catch {
        continue;
      }
      if (!isSafeHttpUrl(absPoster)) continue;

      const altM = inner.match(/alt=["']([^"']{2,100})["']/i);
      const headingM = inner.match(/<(?:h[1-6]|div|p|span)[^>]*class=["'][^"']*(?:title|name|caption)[^"']*["'][^>]*>([\s\S]*?)<\/(?:h[1-6]|div|p|span)>/i);
      const plainText = decodeEnt(inner.replace(/<[^>]+>/g, ' '));
      const plainCtx = decodeEnt(context.replace(/<[^>]+>/g, ' '));

      let rawTitle = decodeEnt((headingM?.[1] || '').replace(/<[^>]+>/g, ' ')) || decodeEnt(altM?.[1] || '') || plainText;
      rawTitle = rawTitle
        .replace(/\b(4K|2160P|1080P|720P|480P)\b/gi, '')
        .replace(/\b(WEB-?DL|WEBRIP|BLURAY|HDRIP|HDTC|CAMRIP|DUAL|AUDIO|HINDI|ENGLISH)\b/gi, '')
        .replace(/\b\d+(?:\.\d+)?[KM]\b/gi, '')
        .replace(/\b(19|20)\d{2}\b/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();

      if (isGarbageCatalogItem(rawTitle, absUrl, absPoster)) continue;

      // Capture stacked quality badges (e.g. "1080P WEB-DL DUAL|4K WEB-DL")
      const qualTokens = Array.from(
        new Set(
          (plainText + ' ' + plainCtx.slice(0, 140)).match(
            /\b(?:4K|2160P|1080P|720P)(?:\s+(?:WEB-?DL|BLURAY|HDRIP|WEBRIP))?(?:\s+DUAL)?\b/gi
          ) || []
        )
      )
        .map((q) => q.replace(/\s+/g, ' ').toUpperCase())
        .slice(0, 2);
      const quality = qualTokens.join('|') || extractQualityTag(plainCtx) || '1080P';
      const year = extractYearTag(plainText) || extractYearTag(plainCtx) || '2026';
      const viewM =
        plainText.match(/\b(\d+(?:\.\d+)?[KM])\b/) ||
        plainCtx.match(/\b(\d+(?:\.\d+)?[KM])\b/);
      const views = viewM?.[1];

      const isPlayable = /\.(mp4|mkv|webm|m3u8)(\?|$)/i.test(absUrl);
      const { firstSeenAt, isNew } = stampFirstSeen(absUrl, now - out.length * 1000);
      seen.add(absUrl);
      out.push({
        id: `live-${site.id}-${crypto.createHash('md5').update(absUrl).digest('hex').slice(0, 8)}`,
        title: rawTitle,
        subtitle: `Live from ${site.name}`,
        category: guessMediaCategory(`${rawTitle} ${absUrl} ${plainCtx.slice(0, 80)}`),
        siteId: site.id,
        serverName: 'Discovery FTP',
        url: absUrl,
        downloadUrl: isPlayable ? absUrl : undefined,
        posterUrl: toProxiedPosterUrl(absPoster),
        year,
        views,
        quality,
        language: /dual/i.test(quality) ? 'Dual Audio' : 'HD Stream',
        accentHex: '#A855F7',
        playableDirect: isPlayable,
        isLiveFetched: true,
        isNew: isNew || out.length < 10,
        firstSeenAt,
      });
    }
    return out;
  };

  // Extract catalog items from modern SPA JSON payloads (__NEXT_DATA__, JSON-LD, REST APIs)
  const extractItemsFromJsonValue = (
    root: unknown,
    baseUrl: string,
    site: BdixSite,
    out: LiveCatalogRecord[],
    seen: Set<string>,
    depth = 0
  ): void => {
    if (!root || depth > 5 || out.length >= 42) return;
    if (Array.isArray(root)) {
      for (const el of root) {
        if (out.length >= 42) break;
        extractItemsFromJsonValue(el, baseUrl, site, out, seen, depth + 1);
      }
      return;
    }
    if (typeof root !== 'object') return;
    const obj = root as Record<string, unknown>;
    const rawTitle =
      typeof obj.title === 'string'
        ? obj.title
        : typeof obj.name === 'string'
          ? obj.name
          : typeof obj.movie_name === 'string'
            ? obj.movie_name
            : '';
    const rawPoster =
      typeof obj.poster === 'string'
        ? obj.poster
        : typeof obj.posterUrl === 'string'
          ? obj.posterUrl
          : typeof obj.poster_path === 'string'
            ? obj.poster_path
            : typeof obj.image === 'string'
              ? obj.image
              : typeof obj.cover === 'string'
                ? obj.cover
                : typeof obj.thumbnail === 'string'
                  ? obj.thumbnail
                  : typeof obj.thumb === 'string'
                    ? obj.thumb
                    : '';
    const rawLink =
      typeof obj.url === 'string'
        ? obj.url
        : typeof obj.link === 'string'
          ? obj.link
          : typeof obj.href === 'string'
            ? obj.href
            : typeof obj.slug === 'string'
              ? obj.slug
              : typeof obj.content === 'string' && /^https?:\/\//i.test(obj.content)
                ? obj.content
                : '';

    if (rawTitle && rawPoster && (rawLink || typeof obj.id === 'number' || typeof obj.id === 'string')) {
      try {
        const pageCandidate = rawLink
          ? new URL(rawLink, baseUrl).toString()
          : new URL(`/content/${encodeURIComponent(String(obj.id))}`, baseUrl).toString();
        const posterCandidate =
          rawPoster.startsWith('/') && !rawPoster.startsWith('//')
            ? new URL(rawPoster, baseUrl).toString()
            : rawPoster.startsWith('http')
              ? rawPoster
              : new URL(rawPoster, baseUrl).toString();
        if (
          isSafeHttpUrl(pageCandidate) &&
          isSafeHttpUrl(posterCandidate) &&
          !seen.has(pageCandidate) &&
          !isGarbageCatalogItem(rawTitle, pageCandidate, posterCandidate)
        ) {
          const srvName = normalizeCatalogServerName(site);
          const cleanTitle = sanitizeText(rawTitle.replace(/<[^>]+>/g, ''), 96);
          const directFile =
            typeof obj.content === 'string' && /\.(mp4|mkv|webm|m3u8|avi)(\?|$)/i.test(obj.content)
              ? obj.content
              : /\.(mp4|mkv|webm|m3u8|avi)(\?|$)/i.test(pageCandidate)
                ? pageCandidate
                : undefined;
          if (directFile && isSafeHttpUrl(directFile)) {
            registerResolvedMediaUrl(pageCandidate, directFile);
          }
          const yearRaw = obj.year ?? obj.release_year ?? cleanTitle;
          const qualRaw = typeof obj.quality === 'string' ? obj.quality : cleanTitle;
          const { firstSeenAt, isNew } = stampFirstSeen(pageCandidate, Date.now() - out.length * 1000);
          seen.add(pageCandidate);
          out.push({
            id: `live-${site.id}-${crypto.createHash('md5').update(pageCandidate).digest('hex').slice(0, 8)}`,
            title: cleanTitle,
            subtitle: `Latest on ${srvName}`,
            category: guessMediaCategory(
              `${cleanTitle} ${typeof obj.type === 'string' ? obj.type : ''} ${typeof obj.category === 'string' ? obj.category : ''}`
            ),
            siteId: site.id,
            serverName: srvName,
            url: pageCandidate,
            downloadUrl: directFile && isSafeHttpUrl(directFile) ? directFile : undefined,
            posterUrl: toProxiedPosterUrl(posterCandidate),
            year: extractYearTag(String(yearRaw || '')) || '2026',
            quality: extractQualityTag(qualRaw) || '1080P',
            language: site.isBdixOnly ? 'BDIX Direct' : 'HD Stream',
            accentHex: site.id === 'site-discovery' ? '#A855F7' : '#F97316',
            playableDirect: Boolean(directFile),
            isLiveFetched: true,
            isNew: isNew || out.length < 10,
            firstSeenAt,
          });
        }
      } catch {
        // ignore invalid entry
      }
    }

    for (const val of Object.values(obj)) {
      if (out.length >= 42) break;
      if (val && typeof val === 'object') {
        extractItemsFromJsonValue(val, baseUrl, site, out, seen, depth + 1);
      }
    }
  };

  const parseEmbeddedJsonCatalog = (html: string, baseUrl: string, site: BdixSite): LiveCatalogRecord[] => {
    const out: LiveCatalogRecord[] = [];
    const seen = new Set<string>();
    const scriptRe = /<script[^>]*?(?:id=["']__NEXT_DATA__["']|type=["']application\/ld\+json["'])[^>]*>([\s\S]*?)<\/script>/gi;
    let m: RegExpExecArray | null;
    while ((m = scriptRe.exec(html)) !== null && out.length < 42) {
      try {
        const parsed = JSON.parse(m[1].trim());
        extractItemsFromJsonValue(parsed, baseUrl, site, out, seen, 0);
      } catch {
        // ignore invalid JSON script block
      }
    }
    return out;
  };

  const tryFetchPortalApiCatalog = async (
    origin: string,
    site: BdixSite,
    baseUrl: string
  ): Promise<LiveCatalogRecord[]> => {
    const endpoints = [
      `${origin}/api/posts?limit=24`,
      `${origin}/api/movies?limit=24`,
      `${origin}/api/home`,
      `${origin}/api/latest`,
      `${origin}/api/v1/movies`,
    ];
    const out: LiveCatalogRecord[] = [];
    const seen = new Set<string>();
    for (const ep of endpoints) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3200);
      try {
        const resp = await fetch(ep, {
          signal: ctrl.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0',
            Accept: 'application/json',
          },
        });
        if (!resp.ok) continue;
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('json')) {
          try { await resp.body?.cancel(); } catch { /* ignore */ }
          continue;
        }
        const json = await resp.json();
        extractItemsFromJsonValue(json, baseUrl, site, out, seen, 0);
        if (out.length >= 6) return out;
      } catch {
        // try next endpoint
      } finally {
        clearTimeout(t);
      }
    }
    return out;
  };

  // Free, zero-key official movie/series poster lookup (Cinemeta / IMDb Metahub)
  // Enables real vertical cinema posters for direct-playable FTPBD / DhakaFlix / LAN directory items.
  const cinemetaPosterCache = new Map<string, string>();
  const lookupCinemetaPoster = async (
    title: string,
    year?: string,
    isSeries = false
  ): Promise<string | null> => {
    const clean = title
      .replace(/[_.-]+/g, ' ')
      .replace(/\(\s*(19|20)\d{2}\s*\)/g, '')
      .replace(/\b(19|20)\d{2}\b/g, '')
      .replace(/\b(1080p|720p|2160p|4k|web-?dl|bluray|hdrip|reencoded|hindi|english|bangla|tamil|telugu|dual|audio)\b/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (clean.length < 2) return null;
    const key = `${isSeries ? 's' : 'm'}:${clean.toLowerCase()}`;
    if (cinemetaPosterCache.has(key)) {
      const cached = cinemetaPosterCache.get(key) || '';
      return cached || null;
    }

    const type = isSeries ? 'series' : 'movie';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const resp = await fetch(
        `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(clean)}.json`,
        { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 FanTaMedia/1.0' } }
      );
      if (!resp.ok) {
        return null;
      }
      const data = (await resp.json()) as {
        metas?: Array<{ name?: string; releaseInfo?: string; year?: string | number; poster?: string; id?: string }>;
      };
      const metas = Array.isArray(data?.metas) ? data.metas : [];
      if (metas.length === 0) {
        cinemetaPosterCache.set(key, '');
        return null;
      }
      // Prefer exact year match if available
      const matched =
        (year && metas.find((m) => String(m.year || m.releaseInfo || '').includes(year) && m.poster)) ||
        metas.find((m) => m.poster);
      const rawPoster = matched?.poster || (matched?.id?.startsWith('tt') ? `https://images.metahub.space/poster/medium/${matched.id}/img` : '');
      const poster = rawPoster && isSafeHttpUrl(rawPoster) ? rawPoster : '';
      cinemetaPosterCache.set(key, poster);
      return poster || null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // Universal real h5ai / Apache / Nginx directory catalog crawler (FTPBD server2/3/5, DhakaFlix, Circle FTP, ICC)
  async function crawlDirectoryCatalog(
    targets: Array<{ url: string; category: string; label: string; isSeries?: boolean; maxItems: number }>,
    site: BdixSite,
    serverName: string,
    onBatch?: (batchItems: LiveCatalogRecord[]) => void
  ): Promise<LiveCatalogRecord[]> {
    const out: LiveCatalogRecord[] = [];
    const seen = new Set<string>();
    const now = Date.now();
    const allowBdix = process.env.ALLOW_BDIX_SCRAPE === 'true';

    const fetchTextSafe = async (url: string, timeoutMs = 8000, retries = 1): Promise<string | null> => {
      try {
        const p = new URL(url);
        if (!isSafeHttpUrl(url) || (!allowBdix && isPrivateOrLocalHostname(p.hostname))) return null;
      } catch {
        return null;
      }
      for (let attempt = 0; attempt <= retries; attempt++) {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const resp = await fetch(url, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0' },
          });
          if (!resp.ok) return null;
          return (await resp.text()).slice(0, 450_000);
        } catch {
          if (attempt >= retries) return null;
        } finally {
          clearTimeout(t);
        }
      }
      return null;
    };

    const parseFolderTitle = (rawFolder: string): { title: string; year: string } => {
      let decoded = rawFolder;
      try {
        decoded = decodeURIComponent(rawFolder);
      } catch {
        // keep raw
      }
      decoded = decoded.replace(/\/+$/, '').split('/').pop() || rawFolder;
      decoded = decoded.replace(/&amp;/gi, '&').replace(/[_-]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
      const yearM = decoded.match(/\b((?:19|20)\d{2})\b/);
      const year = yearM?.[1] || '2026';
      const title = decoded
        .replace(/\(\s*(?:19|20)\d{2}(?:\s*-\s*(?:19|20)\d{2})?\s*\)/g, '')
        .replace(/\b(?:19|20)\d{2}(?:\s*-\s*(?:19|20)\d{2})?\b/g, '')
        .replace(/\b(?:1080p|720p|2160p|4k|web-?dl|bluray|hdrip|reencoded)\b/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      return { title: title || decoded, year };
    };

    // Group targets by hostname so each server sees only 1 category at a time (prevents server3 throttling/timeouts)
    const byHost = new Map<string, typeof targets>();
    for (const tgt of targets) {
      let hostKey = 'default';
      try {
        hostKey = new URL(tgt.url).hostname.toLowerCase();
      } catch {
        // ignore
      }
      const list = byHost.get(hostKey) || [];
      list.push(tgt);
      byHost.set(hostKey, list);
    }

    await Promise.all(
      Array.from(byHost.values()).map(async (hostTargets) => {
        for (const tgt of hostTargets) {
          const html = await fetchTextSafe(tgt.url, 9000, 1);
          if (!html) continue;
          const base = tgt.url;
          const hrefRe = /href=["']([^"'?#]+)["']/gi;
          const folderUrls: string[] = [];
          const localSeen = new Set<string>();
          let m: RegExpExecArray | null;
          while ((m = hrefRe.exec(html)) !== null) {
            const raw = m[1].trim();
            if (
              !raw ||
              raw === '/' ||
              raw === '../' ||
              raw === '..' ||
              raw.startsWith('/_h5ai') ||
              raw.startsWith('javascript:') ||
              raw.startsWith('mailto:') ||
              /\.(css|js|png|jpe?g|gif|ico|txt|html?|php|py|svg)$/i.test(raw)
            ) {
              continue;
            }
            let abs = '';
            try {
              abs = new URL(raw, base).toString();
            } catch {
              continue;
            }
            // Stay inside the target directory tree (skip parent/root backlinks)
            if (!abs.startsWith(base) || abs === base || localSeen.has(abs)) continue;
            localSeen.add(abs);
            if (abs.endsWith('/')) folderUrls.push(abs);
          }

          const picked = folderUrls.slice(0, tgt.maxItems);
          const targetOut: LiveCatalogRecord[] = [];
          // Gentle batch of 3 per host avoids h5ai connection drops while running different hosts in parallel
          for (let i = 0; i < picked.length; i += 3) {
            const batch = picked.slice(i, i + 3);
            await Promise.all(
              batch.map(async (folderUrl) => {
                if (seen.has(folderUrl)) return;
                const { title, year } = parseFolderTitle(folderUrl);
                if (!title || title.length < 2 || /^(parent directory|file server|\d{4})$/i.test(title)) return;

                // Look up real official cinema poster in parallel with scanning folder for direct MP4/MKV
                const [folderHtml, cinemetaPoster] = await Promise.all([
                  fetchTextSafe(folderUrl, 6000, 1),
                  lookupCinemetaPoster(title, year, Boolean(tgt.isSeries)),
                ]);

                let directVideoUrl: string | undefined;
                let folderPosterUrl: string | undefined;
                let firstSeasonUrl: string | undefined;
                if (folderHtml) {
                  const innerRe = /href=["']([^"'?#]+)["']/gi;
                  let fm: RegExpExecArray | null;
                  while ((fm = innerRe.exec(folderHtml)) !== null) {
                    const fRaw = fm[1].trim();
                    if (!fRaw || fRaw.startsWith('/_h5ai') || fRaw === '../' || fRaw === '..') continue;
                    try {
                      const fAbs = new URL(fRaw, folderUrl).toString();
                      if (!directVideoUrl && /\.(mp4|mkv|webm|m4v|avi)(\?|$)/i.test(fAbs)) {
                        directVideoUrl = fAbs;
                      } else if (
                        !folderPosterUrl &&
                        /(poster|cover|folder|thumb).*\.(jpe?g|png|webp)$/i.test(fAbs)
                      ) {
                        folderPosterUrl = fAbs;
                      } else if (
                        !firstSeasonUrl &&
                        tgt.isSeries &&
                        fAbs.startsWith(folderUrl) &&
                        fAbs !== folderUrl &&
                        /season[-_% ]*0?1\/?$/i.test(fAbs)
                      ) {
                        firstSeasonUrl = fAbs.endsWith('/') ? fAbs : `${fAbs}/`;
                      }
                    } catch {
                      // ignore
                    }
                  }
                }

                // For TV/Anime series folders without root episodes, peek 1 level into Season 1 so Play launches Episode 1 directly (zero loops)
                if (!directVideoUrl && firstSeasonUrl) {
                  const seasonHtml = await fetchTextSafe(firstSeasonUrl, 5000, 0);
                  if (seasonHtml) {
                    const epRe = /href=["']([^"'?#]+\.(?:mp4|mkv|webm|m4v|avi))["']/gi;
                    const em = epRe.exec(seasonHtml);
                    if (em?.[1]) {
                      try {
                        const epAbs = new URL(em[1].trim(), firstSeasonUrl).toString();
                        if (isSafeHttpUrl(epAbs)) directVideoUrl = epAbs;
                      } catch {
                        // ignore
                      }
                    }
                  }
                }

                const finalPoster = folderPosterUrl || cinemetaPoster;
                if (!finalPoster || !isSafeHttpUrl(finalPoster)) return;
                if (isGarbageCatalogItem(title, directVideoUrl || folderUrl, finalPoster)) return;

                if (directVideoUrl && isSafeHttpUrl(directVideoUrl)) {
                  registerResolvedMediaUrl(folderUrl, directVideoUrl);
                }
                seen.add(folderUrl);
                const qual = extractQualityTag(directVideoUrl || title) || (tgt.label.includes('4K') ? '4K' : '1080P');
                const { firstSeenAt, isNew } = stampFirstSeen(folderUrl, now - (out.length + targetOut.length) * 1000);
                const rec: LiveCatalogRecord = {
                  id: `live-${site.id}-${crypto.createHash('md5').update(folderUrl).digest('hex').slice(0, 8)}`,
                  title: title.slice(0, 88),
                  subtitle: `${tgt.label} · ${serverName}`,
                  category: tgt.category,
                  siteId: site.id,
                  serverName,
                  url: folderUrl,
                  downloadUrl: directVideoUrl && isSafeHttpUrl(directVideoUrl) ? directVideoUrl : undefined,
                  posterUrl: toProxiedPosterUrl(finalPoster),
                  year,
                  quality: qual,
                  language: tgt.category === 'Indian Movies' ? 'Hindi' : tgt.category === 'Bangla & Natok' ? 'Bangla' : tgt.category === 'South Indian' ? 'South / Dubbed' : 'HD Direct',
                  accentHex: serverName === 'FTPBD' ? '#0EA5E9' : '#10B981',
                  playableDirect: Boolean(directVideoUrl),
                  isLiveFetched: true,
                  isNew: isNew || year === '2026',
                  firstSeenAt,
                };
                out.push(rec);
                targetOut.push(rec);
              })
            );
          }
          if (targetOut.length > 0 && onBatch) onBatch(targetOut);
        }
      })
    );
    return out;
  }

  let catalogRefreshRunning = false;

  async function refreshLiveCatalog(force = false): Promise<LiveCatalogRecord[]> {
    const now = Date.now();
    const uniqueServers = new Set(lastLiveCatalog.map((i) => i.serverName)).size;
    if (catalogRefreshRunning) return lastLiveCatalog;
    // Reuse recent healthy multi-site cache for 2 minutes unless forced
    if (!force && lastLiveCatalog.length >= 20 && uniqueServers >= 2 && now - lastCatalogSyncAt < 2 * 60 * 1000) {
      return lastLiveCatalog;
    }

    catalogRefreshRunning = true;
    const pulled: LiveCatalogRecord[] = [];
    const prevByUrl = new Map<string, LiveCatalogRecord>();
    for (const prev of lastLiveCatalog) prevByUrl.set(prev.url, prev);

    const buildBalancedCatalog = (): LiveCatalogRecord[] => {
      const dedup = new Map<string, LiveCatalogRecord>();
      for (const item of pulled) {
        if (isGarbageCatalogItem(item.title, item.url, item.posterUrl)) continue;
        if (dedup.has(item.url)) continue;
        const existingDl =
          item.downloadUrl ||
          knownDownloadUrls.get(item.url) ||
          prevByUrl.get(item.url)?.downloadUrl;
        if (existingDl && isSafeHttpUrl(existingDl)) {
          registerResolvedMediaUrl(item.url, existingDl);
          dedup.set(item.url, {
            ...item,
            downloadUrl: existingDl,
            playableDirect: /\.(mp4|m4v|webm|mkv|m3u8|avi|mov)(\?|$|#)/i.test(existingDl) || item.playableDirect,
          });
        } else {
          dedup.set(item.url, item);
        }
      }
      // Retain valid cached items (e.g., from FTPBD/DhakaFlix) not yet refreshed in this cycle so UI never drops servers mid-sync
      for (const prev of prevByUrl.values()) {
        if (dedup.has(prev.url)) continue;
        if (isGarbageCatalogItem(prev.title, prev.url, prev.posterUrl)) continue;
        dedup.set(prev.url, prev);
      }
      const byServer = new Map<string, LiveCatalogRecord[]>();
      for (const item of dedup.values()) {
        const list = byServer.get(item.serverName) || [];
        list.push(item);
        byServer.set(item.serverName, list);
      }
      const serverBuckets = Array.from(byServer.values()).map((list) =>
        list
          .sort((a, b) => {
            const pDiff = Number(Boolean(b.playableDirect)) - Number(Boolean(a.playableDirect));
            if (pDiff !== 0) return pDiff;
            return b.firstSeenAt - a.firstSeenAt;
          })
          .slice(0, 200)
      );
      const sorted: LiveCatalogRecord[] = [];
      let round = 0;
      while (sorted.length < 420) {
        let pushed = false;
        for (const bucket of serverBuckets) {
          if (round < bucket.length && sorted.length < 420) {
            sorted.push(bucket[round]);
            pushed = true;
          }
        }
        if (!pushed) break;
        round += 1;
      }
      return sorted;
    };

    const flushPulled = () => {
      const sorted = buildBalancedCatalog();
      if (sorted.length > 0 && (sorted.length >= 10 || lastLiveCatalog.length < 10)) {
        lastLiveCatalog = sorted;
        lastCatalogSyncAt = Date.now();
        saveCatalogCache();
      }
    };

    try {
      const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
    // Scrape ALL active movie/portal/emby/storage portals (never pure raw index-only hosts)
    const targetSites = db.sites
      .filter(
        (s) =>
          s.isActive &&
          s.category !== 'IPTV Playlist' &&
          s.category !== 'Live TV' &&
          (s.isPrimary ||
            s.category === 'Movies & Series' ||
            s.category === 'Emby / Jellyfin' ||
            s.category === 'FTP Storage')
      )
      .sort((a, b) => {
        const rank = (s: BdixSite) => {
          if (s.id === 'site-discovery' || /discoveryftp\.net/i.test(s.url)) return 0;
          if (s.id === 'site-circleftp' || /circleftp\.net/i.test(s.url)) return 1;
          if (s.id === 'site-showtime' || /showtimebd\.com/i.test(s.url)) return 2;
          if (s.id === 'site-dhakaflix-1' || /172\.16\.50\./.test(s.url)) return 3;
          if (s.id === 'site-moviehaat') return 4;
          if (s.id === 'site-khulnaflix') return 5;
          if (s.id === 'site-ftpbd') return 6;
          return 10;
        };
        return rank(a) - rank(b);
      })
      .slice(0, 18);

    // Rich Showtime BD category map (all verified real live category URLs)
    const showtimeCategoryTargets: Array<{ url: string; category?: string; label: string }> = [
      { url: 'http://showtimebd.com/movie/today_upload', label: 'Today Upload' },
      { url: 'http://showtimebd.com/movie/NewMovie', label: 'New Releases' },
      { url: 'http://showtimebd.com', label: 'Featured' },
      { url: 'http://showtimebd.com/movie/category_movie/1', category: 'English Movies', label: 'Hollywood' },
      { url: 'http://showtimebd.com/movie/category_movie/3', category: 'Indian Movies', label: 'Bollywood' },
      { url: 'http://showtimebd.com/movie/category_movie/6', category: 'South Indian', label: 'South Indian' },
      { url: 'http://showtimebd.com/movie/category_movie/27', category: 'Bangla & Natok', label: 'Bangla' },
      { url: 'http://showtimebd.com/movie/category_movie/5', category: 'Anime & Kids', label: 'Animation' },
      { url: 'http://showtimebd.com/movie/hindi_dubbed', category: 'South Indian', label: 'Hindi Dubbed' },
      { url: 'http://showtimebd.com/movie/SubCategoryMovie/7', category: 'Web Series', label: 'English Series' },
      { url: 'http://showtimebd.com/movie/SubCategoryMovie/8', category: 'Web Series', label: 'Hindi Series' },
      { url: 'http://showtimebd.com/movie/SubCategoryMovie/15', category: 'Web Series', label: 'Bangla Series' },
    ];

    await Promise.all(
      targetSites.map(async (site) => {
        const isShowtime = site.id === 'site-showtime' || /showtimebd\.com/i.test(site.url);
        const isCircle = site.id === 'site-circleftp' || /circleftp\.net/i.test(site.url);
        const isDiscovery = site.id === 'site-discovery' || /discoveryftp\.net/i.test(site.url);
        const isFtpbd = site.id === 'site-ftpbd' || /ftpbd\.net/i.test(site.url);

        // Fetch all real Showtime BD categories in gentle batches of 3 so the server never drops requests
        if (isShowtime) {
          for (let i = 0; i < showtimeCategoryTargets.length; i += 3) {
            const batch = showtimeCategoryTargets.slice(i, i + 3);
            await Promise.all(
              batch.map(async (tgt) => {
                const ctrl = new AbortController();
                const timer = setTimeout(() => ctrl.abort(), 9500);
                try {
                  const resp = await fetch(tgt.url, {
                    signal: ctrl.signal,
                    headers: {
                      'User-Agent':
                        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                      'Accept-Language': 'en-US,en;q=0.9',
                    },
                  });
                  if (!resp.ok) return;
                  const html = (await resp.text()).slice(0, 450_000);
                  if (isDirectoryIndexHtml(html) || /<title>\s*site maintenance|on maintenance/i.test(html)) return;
                  let parsedCards: LiveCatalogRecord[] = [];
                  if (tgt.url.includes('today_upload')) {
                    parsedCards = parseShowTimeTodayUpload(html, resp.url || tgt.url, site);
                  } else if (html.includes('class="h33"')) {
                    parsedCards = parseShowTimeSections(html, resp.url || tgt.url, site);
                  } else {
                    parsedCards = parseShowTimeCategoryGrid(html, resp.url || tgt.url, site, tgt.category, tgt.label);
                  }
                  if (parsedCards.length > 0) pulled.push(...parsedCards);
                } catch {
                  // ignore transient category failure
                } finally {
                  clearTimeout(timer);
                }
              })
            );
          }
          flushPulled();
          return;
        }

        // Real multi-category h5ai / Apache FTP directory crawler (FTPBD server2/3/5 + DhakaFlix + LAN peers)
        const ftpbdDirectoryTargets: Array<{ url: string; category: string; label: string; isSeries?: boolean; maxItems: number }> = [
          { url: 'http://server2.ftpbd.net/FILE--SERVER/FTP-2/English-Movies/2026/', category: 'English Movies', label: 'Hollywood 2026', maxItems: 22 },
          { url: 'http://server2.ftpbd.net/FILE--SERVER/FTP-2/English-Movies/2025/', category: 'English Movies', label: 'Hollywood 2025', maxItems: 14 },
          { url: 'http://server2.ftpbd.net/FILE--SERVER/FTP-2/English-Movies/English-Movies-4K/%282025%29/', category: 'English Movies', label: 'Hollywood 4K', maxItems: 12 },
          { url: 'http://server3.ftpbd.net/FTP-3/South-Indian-Movies/2026/', category: 'South Indian', label: 'South 2026', maxItems: 16 },
          { url: 'http://server3.ftpbd.net/FTP-3/Bangla-Collection/BANGLA/Kolkata-Bangla-Movies/%282026%29/', category: 'Bangla & Natok', label: 'Bangla 2026', maxItems: 14 },
          { url: 'http://server3.ftpbd.net/FTP-3/Bangla-Collection/BANGLA/Kolkata-Bangla-Movies/%282025%29/', category: 'Bangla & Natok', label: 'Bangla 2025', maxItems: 10 },
          { url: 'http://server3.ftpbd.net/FTP-3/Bangla-Collection/BANGLA/Web-Series/', category: 'Web Series', label: 'Bangla Series', isSeries: true, maxItems: 16 },
          { url: 'http://server3.ftpbd.net/FTP-3/Hindi-TV-Series/', category: 'Web Series', label: 'Hindi Series', isSeries: true, maxItems: 14 },
          { url: 'http://server3.ftpbd.net/FTP-3/Hindi-Movies/2026/', category: 'Indian Movies', label: 'Bollywood 2026', maxItems: 18 },
          { url: 'http://server5.ftpbd.net/FILE--SERVER/FTP-5/Animation-Movies/%282026%29/', category: 'Anime & Kids', label: 'Animation 2026', maxItems: 14 },
          { url: 'http://server5.ftpbd.net/FILE--SERVER/FTP-5/Animation-Movies/%282025%29/', category: 'Anime & Kids', label: 'Animation 2025', maxItems: 10 },
          { url: 'http://server5.ftpbd.net/FILE--SERVER/FTP-5/Anime-Cartoon-TV-Series/', category: 'Anime & Kids', label: 'Anime Series', isSeries: true, maxItems: 18 },
        ];

        const extraUrls = isDiscovery
          ? [
              'https://movies.discoveryftp.net/m',
              'http://movies.discoveryftp.net/m',
              'https://dflix.discoveryftp.net',
              'https://dflix.discoveryftp.net/m',
            ]
          : isCircle
            ? [
                'http://hd.circleftp.net',
                'http://main.circleftp.net',
                'http://new.circleftp.net',
                'http://circleftp.net:5000',
              ]
            : isFtpbd
              ? []
              : [];

        if (isFtpbd) {
          await crawlDirectoryCatalog(ftpbdDirectoryTargets, site, 'FTPBD', (batch) => {
            pulled.push(...batch);
            flushPulled();
          });
          return;
        }

        const isDhakaFlix = site.id === 'site-dhakaflix-1' || /172\.16\.50\./.test(site.url);
        if (isDhakaFlix && allowBdixScrape) {
          const dfTargets = [
            { url: 'http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/', category: 'Indian Movies', label: 'DhakaFlix Hindi', maxItems: 16 },
            { url: 'http://172.16.50.14/DHAKA-FLIX-14/SOUTH%20INDIAN%20MOVIES/', category: 'South Indian', label: 'DhakaFlix South', maxItems: 14 },
            { url: 'http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/', category: 'English Movies', label: 'DhakaFlix English', maxItems: 16 },
            { url: 'http://172.16.50.9/DHAKA-FLIX-9/Anime%20%26%20Cartoon%20TV%20Series/', category: 'Anime & Kids', label: 'DhakaFlix Anime', isSeries: true, maxItems: 12 },
            { url: 'http://172.16.50.4/DHAKA-FLIX-4/TV-WEB-Series/', category: 'Web Series', label: 'DhakaFlix Series', isSeries: true, maxItems: 12 },
          ];
          const dfItems = await crawlDirectoryCatalog(dfTargets, site, 'DhakaFlix', (batch) => {
            pulled.push(...batch);
            flushPulled();
          });
          if (dfItems.length > 0) return;
        }
        const urlsToTry = Array.from(
          new Set(
            [...extraUrls, site.url, ...(site.backupUrls || [])].filter(
              (u) => isSafeHttpUrl(u) && !isIndexOnlyScrapeHost(u)
            )
          )
        ).slice(0, 4);

        for (const targetUrl of urlsToTry) {
          let parsed: URL;
          try {
            parsed = new URL(targetUrl);
          } catch {
            continue;
          }
          if (!allowBdixScrape && isPrivateOrLocalHostname(parsed.hostname)) continue;

          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3800);
          try {
            if (parsed.hostname.includes('blogspot.com')) {
              const feedResp = await fetch(
                `https://${parsed.hostname}/feeds/posts/default?alt=json&max-results=14`,
                { signal: controller.signal }
              );
              if (!feedResp.ok) continue;
              const json = (await feedResp.json()) as {
                feed?: {
                  entry?: Array<{
                    title?: { $t?: string };
                    published?: { $t?: string };
                    link?: Array<{ rel?: string; href?: string }>;
                    media$thumbnail?: { url?: string };
                    category?: Array<{ term?: string }>;
                  }>;
                };
              };
              const entries = Array.isArray(json?.feed?.entry) ? json.feed.entry : [];
              for (const e of entries) {
                const title = sanitizeText(e.title?.$t || '', 90);
                const alt = e.link?.find((l) => l.rel === 'alternate')?.href || '';
                if (!title || !isSafeHttpUrl(alt)) continue;
                const thumb = e.media$thumbnail?.url?.replace('/s72-c/', '/w400-h600-c/');
                if (!thumb || !isSafeHttpUrl(thumb)) continue;
                const term = e.category?.[0]?.term || '';
                const publishedMs = e.published?.$t ? Date.parse(e.published.$t) : now;
                const { firstSeenAt, isNew } = stampFirstSeen(
                  alt,
                  Number.isFinite(publishedMs) ? publishedMs : now
                );
                pulled.push({
                  id: `live-${site.id}-${crypto.createHash('md5').update(alt).digest('hex').slice(0, 8)}`,
                  title,
                  subtitle: term ? `${term} · Live from ${site.name}` : `Latest post on ${site.name}`,
                  category: guessMediaCategory(`${term} ${title}`),
                  siteId: site.id,
                  serverName: site.name,
                  url: alt,
                  posterUrl: toProxiedPosterUrl(thumb),
                  year: extractYearTag(e.published?.$t || title) || '2026',
                  quality: extractQualityTag(title) || 'HD',
                  language: 'Bangla',
                  accentHex: '#F97316',
                  isLiveFetched: true,
                  isNew,
                  firstSeenAt,
                });
              }
              break;
            }

            // Skip WP probe for Showtime BD (dedicated parser) and ftpbd.net (its WP blog feed serves spam posts)
            if (!parsed.hostname.includes('showtimebd.com') && !parsed.hostname.includes('ftpbd.net')) {
              const wpController = new AbortController();
              const wpTimer = setTimeout(() => wpController.abort(), 2200);
              let wpFound = false;
              try {
                const wpResp = await fetch(
                  `${parsed.origin}/wp-json/wp/v2/posts?_embed=1&per_page=16&orderby=date&order=desc`,
                  { signal: wpController.signal, headers: { 'User-Agent': 'Mozilla/5.0 FanTaMediaBot/1.0' } }
                );
                if (wpResp.ok) {
                  const posts = (await wpResp.json()) as Array<{
                    link?: string;
                    date?: string;
                    title?: { rendered?: string };
                    _embedded?: { 'wp:featuredmedia'?: Array<{ source_url?: string }> };
                  }>;
                  if (Array.isArray(posts) && posts.length > 0) {
                    for (const post of posts) {
                      const pUrl = post.link || '';
                      const pTitle = sanitizeText(
                        (post.title?.rendered || '').replace(/<[^>]+>/g, '').replace(/&#8217;/g, "'").replace(/&amp;/g, '&'),
                        90
                      );
                      const poster = post._embedded?.['wp:featuredmedia']?.[0]?.source_url;
                      if (!pTitle || !isSafeHttpUrl(pUrl) || !poster || !isSafeHttpUrl(poster)) continue;
                      const pubMs = post.date ? Date.parse(post.date) : now;
                      const { firstSeenAt, isNew } = stampFirstSeen(
                        pUrl,
                        Number.isFinite(pubMs) ? pubMs : now
                      );
                      pulled.push({
                        id: `live-${site.id}-${crypto.createHash('md5').update(pUrl).digest('hex').slice(0, 8)}`,
                        title: pTitle,
                        subtitle: `Latest on ${site.name}`,
                        category: guessMediaCategory(`${pTitle} ${pUrl}`),
                        siteId: site.id,
                        serverName: site.name,
                        url: pUrl,
                        posterUrl: toProxiedPosterUrl(poster),
                        year: extractYearTag(post.date || pTitle) || '2026',
                        quality: extractQualityTag(pTitle) || 'HD',
                        language: site.isBdixOnly ? 'BDIX Direct' : 'Online',
                        accentHex: site.id === 'site-moviehaat' ? '#DC2626' : '#F97316',
                        isLiveFetched: true,
                        isNew,
                        firstSeenAt,
                      });
                    }
                    wpFound = true;
                  }
                }
              } catch {
                // Fall through to HTML poster scraping
              } finally {
                clearTimeout(wpTimer);
              }
              if (wpFound) break;
            }

            const resp = await fetch(parsed.toString(), {
              signal: controller.signal,
              headers: {
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
              },
            });
            if (!resp.ok) continue;
            const html = (await resp.text()).slice(0, 450_000);
            if (isDirectoryIndexHtml(html) || /<title>\s*site maintenance|on maintenance/i.test(html)) continue;
            const isTodayUpload = parsed.hostname.includes('showtimebd.com') && parsed.pathname.includes('today_upload');
            let parsedCards = isTodayUpload
              ? parseShowTimeTodayUpload(html, resp.url || parsed.toString(), site)
              : parsed.hostname.includes('discoveryftp.net')
                ? parseDiscoveryFtpCards(html, resp.url || parsed.toString(), site)
                : parsePosterHtmlCards(html, resp.url || parsed.toString(), site);
            if (parsedCards.length < 4) {
              const embedded = parseEmbeddedJsonCatalog(html, resp.url || parsed.toString(), site);
              if (embedded.length > parsedCards.length) parsedCards = embedded;
            }
            if (parsedCards.length < 4 && !parsed.hostname.includes('showtimebd.com')) {
              const apiCards = await tryFetchPortalApiCatalog(parsed.origin, site, resp.url || parsed.toString());
              if (apiCards.length > 0) parsedCards = [...parsedCards, ...apiCards];
            }
            if (parsedCards.length > 0) {
              pulled.push(...parsedCards);
              // Keep going for Showtime BD so we merge both Today Uploaded AND full category shelves
              if (!isTodayUpload) break;
            }
          } catch {
            // Silently skip unreachable sites and try next mirror
          } finally {
            clearTimeout(timer);
          }
        }
      })
    );

    const sorted = buildBalancedCatalog();

    // Preserve a healthy existing cache if a transient scrape returned fewer items
    if (sorted.length > 0 && (sorted.length >= 10 || lastLiveCatalog.length < 10)) {
      lastLiveCatalog = sorted;
      lastCatalogSyncAt = sorted.length >= 10 ? now : 0;
      saveCatalogCache();
      void prewarmPosterCache(sorted);
      void resolveMissingShowtimeLinks(sorted).then(() => verifyCatalogPlayability(lastLiveCatalog));
    } else {
      void verifyCatalogPlayability(lastLiveCatalog);
    }
    return lastLiveCatalog;
    } finally {
      catalogRefreshRunning = false;
    }
  }

  // Silently resolve Showtime BD /movie/Download/<id> redirects (manual redirect only — never hangs)
  async function resolveMissingShowtimeLinks(items: LiveCatalogRecord[]): Promise<void> {
    const missing = items
      .filter(
        (i) =>
          !i.downloadUrl &&
          /showtimebd\.com\/movie\/SingleMovie\/(\d+)/i.test(i.url)
      )
      .slice(0, 64);
    if (missing.length === 0) return;

    let idx = 0;
    const workerCount = Math.min(4, missing.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (idx < missing.length) {
        const item = missing[idx++];
        const m = item.url.match(/\/movie\/SingleMovie\/(\d+)/i);
        if (!m) continue;
        const dlProbe = `http://showtimebd.com/movie/Download/${m[1]}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 4000);
        try {
          const resp = await fetch(dlProbe, {
            method: 'GET',
            redirect: 'manual',
            signal: ctrl.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Referer: 'http://showtimebd.com/',
            },
          });
          const loc = resp.headers.get('location');
          try {
            await resp.body?.cancel();
          } catch {
            // ignore
          }
          if (loc && resp.status >= 300 && resp.status < 400) {
            const absLoc = new URL(loc, dlProbe).toString();
            if (isSafeHttpUrl(absLoc) && /\.(mp4|m4v|webm|mkv|m3u8|avi|mov)(\?|$|#)/i.test(absLoc)) {
              registerResolvedMediaUrl(item.url, absLoc);
              item.downloadUrl = absLoc;
              item.playableDirect = true;
            }
          }
        } catch {
          // ignore transient failures
        } finally {
          clearTimeout(timer);
        }
      }
    });
    await Promise.all(workers);
    saveCatalogCache();
  }

  // Silently probe resolved video files so confirmed dead/refused/404 videos are NEVER shown in the UI
  async function probePlayableVideoUrl(rawUrl: string): Promise<PlayabilityEntry> {
    const now = Date.now();
    if (!isSafeHttpUrl(rawUrl)) {
      return { status: 'unplayable', checkedAt: now, reason: 'invalid_url' };
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return { status: 'unplayable', checkedAt: now, reason: 'invalid_url' };
    }
    if (isBlockedSsrfHost(parsed.hostname)) {
      return { status: 'unplayable', checkedAt: now, reason: 'blocked_host' };
    }

    const doProbe = async (method: 'HEAD' | 'GET', range?: string) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3200);
      try {
        const headers: Record<string, string> = {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Referer: `${parsed.origin}/`,
        };
        if (range) headers.Range = range;
        const resp = await fetch(parsed.toString(), {
          method,
          redirect: 'follow',
          signal: ctrl.signal,
          headers,
        });
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        const status = resp.status;
        try {
          await resp.body?.cancel();
        } catch {
          // ignore
        }
        return { ok: true as const, status, ct };
      } catch {
        return { ok: false as const, status: 0, ct: '' };
      } finally {
        clearTimeout(timer);
      }
    };

    let result = await doProbe('HEAD');
    if (result.ok && (result.status === 403 || result.status === 405 || result.status === 501)) {
      result = await doProbe('GET', 'bytes=0-1023');
    }
    if (!result.ok) {
      return { status: 'unplayable', checkedAt: now, httpStatus: 0, reason: 'unreachable' };
    }
    if ((result.status === 200 || result.status === 206) && !result.ct.includes('text/html')) {
      return { status: 'playable', checkedAt: now, httpStatus: result.status };
    }
    return {
      status: 'unplayable',
      checkedAt: now,
      httpStatus: result.status,
      reason: result.ct.includes('text/html') ? 'html_response' : `http_${result.status}`,
    };
  }

  async function verifyCatalogPlayability(items: LiveCatalogRecord[], force = false): Promise<void> {
    if (playabilityJobRunning) return;
    playabilityJobRunning = true;
    try {
      const now = Date.now();
      const PLAYABLE_TTL = 8 * 60 * 1000;
      const UNPLAYABLE_TTL = 4 * 60 * 1000;
      const uniqueTargets: { url: string; hostKey: string }[] = [];
      const seen = new Set<string>();

      for (const item of items) {
        const dl = item.downloadUrl || knownDownloadUrls.get(item.url);
        if (!dl || !isSafeHttpUrl(dl) || seen.has(dl)) continue;
        seen.add(dl);
        const cached = playabilityCache.get(dl);
        if (!force && cached) {
          const ttl = cached.status === 'playable' ? PLAYABLE_TTL : UNPLAYABLE_TTL;
          if (now - cached.checkedAt < ttl) continue;
        }
        try {
          const hostKey = new URL(dl).host.toLowerCase();
          uniqueTargets.push({ url: dl, hostKey });
        } catch {
          // ignore
        }
      }

      if (uniqueTargets.length === 0) {
        playabilityChecked = true;
        return;
      }

      // Fast-fail per dead host:port so 30 unreachable items on 10.100.100.10:89 settle in ~4s
      const hostFailures = new Map<string, number>();
      const hostSuccesses = new Map<string, number>();
      let cursor = 0;
      const workers = Array.from({ length: Math.min(4, uniqueTargets.length) }, async () => {
        while (cursor < uniqueTargets.length) {
          const { url, hostKey } = uniqueTargets[cursor++];
          const fails = hostFailures.get(hostKey) || 0;
          const okCount = hostSuccesses.get(hostKey) || 0;
          if (okCount === 0 && fails >= 2) {
            playabilityCache.set(url, {
              status: 'unplayable',
              checkedAt: Date.now(),
              reason: 'host_unreachable',
            });
            continue;
          }
          const entry = await probePlayableVideoUrl(url);
          playabilityCache.set(url, entry);
          if (entry.status === 'playable') {
            hostSuccesses.set(hostKey, okCount + 1);
          } else {
            hostFailures.set(hostKey, fails + 1);
          }
        }
      });
      await Promise.all(workers);
      playabilityChecked = true;
    } finally {
      playabilityJobRunning = false;
    }
  }

  let posterPrewarmRunning = false;
  async function prewarmPosterCache(items: LiveCatalogRecord[]): Promise<void> {
    if (posterPrewarmRunning) return;
    posterPrewarmRunning = true;
    try {
      ensurePosterCacheDir();
      const targets: string[] = [];
      for (const item of items) {
        if (!item.posterUrl) continue;
        let rawUrl = item.posterUrl;
        if (rawUrl.startsWith('/api/catalog/poster?url=')) {
          try {
            rawUrl = decodeURIComponent(rawUrl.slice('/api/catalog/poster?url='.length));
          } catch {
            continue;
          }
        }
        if (!isSafeHttpUrl(rawUrl)) continue;
        const hash = crypto.createHash('sha256').update(rawUrl).digest('hex');
        const dataPath = path.resolve(POSTER_CACHE_DIR, `${hash}.bin`);
        if (fs.existsSync(dataPath)) continue;
        targets.push(rawUrl);
      }

      const workers = Array.from({ length: Math.min(6, targets.length) }, async () => {
        while (targets.length > 0) {
          const nextUrl = targets.shift();
          if (!nextUrl) break;
          let parsed: URL;
          try {
            parsed = new URL(nextUrl);
          } catch {
            continue;
          }
          if (!isAllowedPosterHost(parsed.hostname)) continue;
          const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
          if (!allowBdixScrape && isPrivateOrLocalHostname(parsed.hostname)) continue;
          const hash = crypto.createHash('sha256').update(parsed.toString()).digest('hex');
          const dataPath = path.resolve(POSTER_CACHE_DIR, `${hash}.bin`);
          const metaPath = path.resolve(POSTER_CACHE_DIR, `${hash}.type`);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 12000);
          try {
            const resp = await fetch(parsed.toString(), {
              signal: controller.signal,
              headers: {
                'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 FanTaMediaBot/1.0',
                Referer: `${parsed.origin}/`,
              },
            });
            if (!resp.ok) continue;
            const ctype = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
            if (!ctype.startsWith('image/')) continue;
            const buf = Buffer.from(await resp.arrayBuffer());
            if (buf.length === 0 || buf.length > 8 * 1024 * 1024) continue;
            setPosterMemCache(hash, { buf, ctype });
            fs.writeFileSync(dataPath, buf);
            fs.writeFileSync(metaPath, ctype, 'utf8');
          } catch {
            // Skip unreachable posters quietly in background
          } finally {
            clearTimeout(timer);
          }
        }
      });
      await Promise.all(workers);
    } finally {
      posterPrewarmRunning = false;
    }
  }

  // Trigger silent background refresh + playability verification shortly after startup
  setTimeout(() => {
    void refreshLiveCatalog(false);
    void verifyCatalogPlayability(lastLiveCatalog);
  }, 2000);

  // Re-verify stream playability silently every 5 minutes so recovered BDIX servers return automatically
  setInterval(() => {
    void verifyCatalogPlayability(lastLiveCatalog);
  }, 5 * 60 * 1000);

  // Auto-pull fresh posters & newly added movies every 15 minutes silently in the background
  setInterval(() => {
    void refreshLiveCatalog(true);
  }, 15 * 60 * 1000);

  // Live catalog endpoint: ALWAYS instant (<10ms) from cache/seed — all scraping & playability checks happen in the background.
  // Confirmed unplayable videos (404 / 502 / connection refused / HTML error pages) are NEVER returned to the UI.
  app.get('/api/catalog/live-items', (req, res) => {
    const force = req.query.force === '1';
    const cleanOut = lastLiveCatalog
      .filter((item) => !isGarbageCatalogItem(item.title, item.url, item.posterUrl))
      .map((item) => {
        const knownDl = item.downloadUrl || knownDownloadUrls.get(item.url);
        if (knownDl && knownDl !== item.downloadUrl) {
          return {
            ...item,
            downloadUrl: knownDl,
            playableDirect: /\.(mp4|m4v|webm|mkv|m3u8|avi|mov)(\?|$|#)/i.test(knownDl) || item.playableDirect,
          };
        }
        return item;
      });
    if (cleanOut.length !== lastLiveCatalog.length) {
      lastLiveCatalog = cleanOut;
    }

    if (force) {
      playabilityCache.clear();
      playabilityChecked = false;
      void refreshLiveCatalog(true);
      void verifyCatalogPlayability(lastLiveCatalog, true);
    } else if (cleanOut.length < 10 || Date.now() - lastCatalogSyncAt > 15 * 60 * 1000) {
      void refreshLiveCatalog(false);
    }

    let hiddenUnplayableCount = 0;
    const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
    const playableItems = cleanOut.filter((item) => {
      if (!item.downloadUrl) return true;
      const check = playabilityCache.get(item.downloadUrl);
      if (!check || check.status !== 'unplayable') return true;
      // Only permanently hide confirmed dead files (404 / 410 / HTML error page).
      // When ALLOW_BDIX_SCRAPE is not enabled on cloud hosts, do NOT wipe out valid BDIX-LAN movie cards just because the cloud container timed out.
      const isConfirmedDead =
        check.reason === 'http_404' ||
        check.reason === 'http_410' ||
        check.reason === 'html_response';
      if (isConfirmedDead || allowBdixScrape) {
        hiddenUnplayableCount += 1;
        return false;
      }
      return true;
    });
    const finalItems = playableItems.length > 0 ? playableItems : cleanOut;

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      items: finalItems,
      syncing: false,
      playabilityChecked,
      hiddenUnplayableCount: playableItems.length > 0 ? hiddenUnplayableCount : 0,
      checkedAt: lastCatalogSyncAt ? new Date(lastCatalogSyncAt).toISOString() : new Date().toISOString(),
    });
  });

  // SSRF-safe iframe embed capability detector (prevents grey sad-page icons in PortalViewerModal)
  const embedCheckCache = new Map<string, { embedAllowed: boolean; reason?: string; checkedAt: number }>();
  app.get('/api/site/embed-check', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || !isSafeHttpUrl(rawUrl)) {
      res.status(400).json({ ok: false, embedAllowed: false, error: 'Valid http(s) URL required.' });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ ok: false, embedAllowed: false, error: 'Invalid URL.' });
      return;
    }
    if (!isAllowedCatalogPageHost(parsed.hostname)) {
      res.status(403).json({ ok: false, embedAllowed: false, error: 'Host not in registered server list.' });
      return;
    }
    // Known portals that refuse iframe embedding in Chrome/Android WebView
    if (/discoveryftp\.net$/i.test(parsed.hostname) || parsed.hostname.toLowerCase().endsWith('.discoveryftp.net')) {
      res.json({
        ok: true,
        embedAllowed: false,
        reason: 'Discovery FTP blocks embedded viewing. Tap Open to launch directly in your browser.',
      });
      return;
    }
    if (/stctvbd\.com$/i.test(parsed.hostname) || parsed.hostname.toLowerCase().endsWith('.stctvbd.com')) {
      res.json({
        ok: true,
        embedAllowed: false,
        reason: 'STC TV BD blocks inside-app frames. Tap Open STC TV BD below to launch it directly in your browser.',
      });
      return;
    }
    const cached = embedCheckCache.get(parsed.origin);
    const cacheTtl = cached?.embedAllowed === false && /verify/i.test(cached.reason || '') ? 60 * 1000 : 10 * 60 * 1000;
    if (cached && Date.now() - cached.checkedAt < cacheTtl) {
      res.json({ ok: true, embedAllowed: cached.embedAllowed, proxyAvailable: true, reason: cached.reason });
      return;
    }
    const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
    if (!allowBdixScrape && isPrivateOrLocalHostname(parsed.hostname)) {
      res.json({ ok: true, embedAllowed: true, proxyAvailable: true });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const resp = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
      });
      const xfo = (resp.headers.get('x-frame-options') || '').toLowerCase();
      const csp = (resp.headers.get('content-security-policy') || '').toLowerCase();
      try {
        await resp.body?.cancel();
      } catch {
        // ignore
      }
      const hasFrameAncestorsBlock = /frame-ancestors\s+(?:'none'|'self'|https?:)/i.test(csp);
      const headerBlocked =
        xfo.includes('deny') ||
        xfo.includes('sameorigin') ||
        xfo.includes('allow-from') ||
        hasFrameAncestorsBlock;
      const statusBlocked = resp.status >= 400;
      const blocked = headerBlocked || statusBlocked;
      const entry = {
        embedAllowed: !blocked,
        reason: headerBlocked
          ? 'This portal restricts direct iframe headers — opening through FanTa proxy.'
          : statusBlocked
            ? `Portal returned HTTP ${resp.status} — trying FanTa proxy.`
            : undefined,
        checkedAt: Date.now(),
      };
      embedCheckCache.set(parsed.origin, entry);
      res.json({ ok: true, embedAllowed: entry.embedAllowed, proxyAvailable: true, reason: entry.reason });
    } catch {
      const entry = {
        embedAllowed: false,
        reason: 'Direct frame check timed out — switching to FanTa proxy automatically.',
        checkedAt: Date.now(),
      };
      embedCheckCache.set(parsed.origin, entry);
      res.json({ ok: true, embedAllowed: false, proxyAvailable: true, reason: entry.reason });
    } finally {
      clearTimeout(timer);
    }
  });

  // SSRF-safe server-side portal reverse proxy: strips X-Frame-Options / CSP frame-ancestors
  // and bypasses HTTP-on-HTTPS mixed-content blocks so registered FTP portals open seamlessly inside FanTa.
  const isAllowedPortalProxyHost = (hostname: string): boolean => {
    const h = hostname.toLowerCase().replace(/^www\./, '');
    if (isBlockedSsrfHost(h)) return false;
    if (isAllowedCatalogPageHost(h)) return true;
    if (allowedResolvedMediaHosts.has(h)) return true;
    if (h.endsWith('.tmdb.org') || h === 'tmdb.org' || h.endsWith('.themoviedb.org')) return true;
    return false;
  };

  const toPortalProxyUrl = (absUrl: string): string => {
    if (/\.(mp4|m4v|webm|mkv|m3u8|avi|mov|flv)(\?|$|#)/i.test(absUrl)) {
      return `/api/catalog/stream?url=${encodeURIComponent(absUrl)}`;
    }
    return `/api/portal/proxy?url=${encodeURIComponent(absUrl)}`;
  };

  const rewriteProxiedAttrUrl = (rawVal: string, baseUrl: string): string => {
    const trimmed = rawVal.trim();
    if (
      !trimmed ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('/api/portal/proxy') ||
      trimmed.startsWith('/api/catalog/stream') ||
      /^(javascript:|mailto:|tel:|data:|blob:|about:)/i.test(trimmed)
    ) {
      return rawVal;
    }
    let abs: URL;
    try {
      abs = new URL(trimmed, baseUrl);
    } catch {
      return rawVal;
    }
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return rawVal;
    if (isBlockedSsrfHost(abs.hostname)) return '#';
    // Only proxy registered portal/media hosts; leave external public CDNs direct
    if (isAllowedPortalProxyHost(abs.hostname)) {
      return toPortalProxyUrl(abs.toString());
    }
    return abs.toString();
  };

  app.get('/api/portal/proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || !isSafeHttpUrl(rawUrl)) {
      res.status(400).send('Invalid URL.');
      return;
    }
    let currentUrl: URL;
    try {
      currentUrl = new URL(rawUrl);
    } catch {
      res.status(400).send('Invalid URL.');
      return;
    }
    if (isBlockedSsrfHost(currentUrl.hostname) || !isAllowedPortalProxyHost(currentUrl.hostname)) {
      res.status(403).send('Host not allowed by portal proxy.');
      return;
    }
    const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
    if (!allowBdixScrape && isPrivateOrLocalHostname(currentUrl.hostname)) {
      res.status(403).send('Private BDIX addresses require ALLOW_BDIX_SCRAPE=true on your LAN server.');
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      let upstream: globalThis.Response | null = null;
      let finalUrl = currentUrl.toString();
      const baseHost = currentUrl.hostname.toLowerCase().replace(/^www\./, '');
      const baseParts = baseHost.split('.');
      const rootDomain = baseParts.length >= 2 ? baseParts.slice(-2).join('.') : baseHost;

      for (let hop = 0; hop < 4; hop++) {
        const parsedHop = new URL(finalUrl);
        if (isBlockedSsrfHost(parsedHop.hostname)) {
          res.status(403).send('Blocked redirect target.');
          return;
        }
        if (!allowBdixScrape && isPrivateOrLocalHostname(parsedHop.hostname)) {
          res.status(403).send('Private redirect target blocked.');
          return;
        }
        const headers: Record<string, string> = {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: String(req.headers.accept || '*/*'),
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: `${parsedHop.origin}/`,
        };
        if (typeof req.headers.range === 'string') {
          headers.Range = req.headers.range;
        }
        upstream = await fetch(finalUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers,
        });
        if (upstream.status >= 300 && upstream.status < 400) {
          const loc = upstream.headers.get('location');
          if (!loc) break;
          const next = new URL(loc, finalUrl);
          if (isBlockedSsrfHost(next.hostname)) {
            res.status(403).send('Blocked redirect host.');
            return;
          }
          const nextClean = next.hostname.toLowerCase().replace(/^www\./, '');
          if (nextClean === rootDomain || nextClean.endsWith('.' + rootDomain)) {
            allowedResolvedMediaHosts.add(nextClean);
          } else if (!isAllowedPortalProxyHost(nextClean)) {
            res.status(403).send('Cross-domain redirect not allowed.');
            return;
          }
          try { await upstream.body?.cancel(); } catch { /* ignore */ }
          finalUrl = next.toString();
          continue;
        }
        break;
      }

      if (!upstream) {
        res.status(502).send('Portal unreachable.');
        return;
      }

      const ct = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
      // Never pass framing-restriction headers through
      res.removeHeader('X-Frame-Options');
      res.removeHeader('Content-Security-Policy');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');

      if (ct.includes('text/html')) {
        const html = (await upstream.text()).slice(0, 2_000_000);
        // Strip meta X-Frame-Options / CSP frame-ancestors tags
        let rewritten = html
          .replace(/<meta[^>]+http-equiv=["']?(?:content-security-policy|x-frame-options)["']?[^>]*>/gi, '')
          .replace(
            /\b(href|src|action|data-src|poster)=["']([^"']+)["']/gi,
            (_m, attr: string, val: string) => `${attr}="${rewriteProxiedAttrUrl(val, finalUrl)}"`
          )
          .replace(
            /\b(href|src|action|data-src|poster)=([^\s>"']+)/gi,
            (match, attr: string, val: string) => {
              if (val.startsWith('"') || val.startsWith("'")) return match;
              return `${attr}="${rewriteProxiedAttrUrl(val, finalUrl)}"`;
            }
          );

        const navShim = `<script>(function(){try{var B=${JSON.stringify(finalUrl).replace(/</g, '\\u003c')};function px(u){try{if(!u||typeof u!=='string')return u;if(u.indexOf('/api/portal/proxy')===0||u.indexOf('/api/catalog/stream')===0)return u;if(/^(data:|blob:|javascript:|mailto:|#)/i.test(u))return u;var a=new URL(u,B);if(a.protocol!=='http:'&&a.protocol!=='https:')return u;if(/\\.(mp4|m4v|webm|mkv|m3u8|avi|mov)(\\?|$|#)/i.test(a.pathname))return '/api/catalog/stream?url='+encodeURIComponent(a.href);return '/api/portal/proxy?url='+encodeURIComponent(a.href);}catch(e){return u;}}var origOpen=window.open;window.open=function(u){return origOpen?origOpen.call(window,px(String(u||'')),'_blank','noopener'):null;};document.addEventListener('click',function(ev){var el=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;if(!el)return;var h=el.getAttribute('href')||'';if(!h||h.indexOf('/api/portal/proxy')===0||h.indexOf('/api/catalog/stream')===0||/^(#|javascript:|mailto:)/i.test(h))return;ev.preventDefault();location.href=px(h);},true);}catch(e){}})();</script>`;
        if (/<head[^>]*>/i.test(rewritten)) {
          rewritten = rewritten.replace(/<head[^>]*>/i, (tag) => `${tag}${navShim}`);
        } else {
          rewritten = `${navShim}${rewritten}`;
        }
        res.status(upstream.status).setHeader('Content-Type', 'text/html; charset=utf-8').send(rewritten);
        return;
      }

      if (ct.includes('text/css')) {
        const css = (await upstream.text()).slice(0, 1_000_000);
        const rewrittenCss = css.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (_m, u: string) => {
          return `url("${rewriteProxiedAttrUrl(u, finalUrl)}")`;
        });
        res.status(upstream.status).setHeader('Content-Type', 'text/css; charset=utf-8').send(rewrittenCss);
        return;
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
      const acceptRanges = upstream.headers.get('accept-ranges');
      const contentRange = upstream.headers.get('content-range');
      const contentLength = upstream.headers.get('content-length');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (contentLength) res.setHeader('Content-Length', contentLength);
      if (upstream.body) {
        const { Readable } = await import('node:stream');
        Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>).pipe(res);
      } else {
        res.end();
      }
    } catch {
      if (!res.headersSent) {
        res.status(502).send('Portal temporarily unreachable through FanTa proxy.');
      }
    } finally {
      clearTimeout(timer);
    }
  });

  // SSRF-safe Direct Media Stream & Download URL Resolver for FTP / Movie Detail Pages
  interface ResolvedMediaSource {
    url: string;
    label: string;
    format: string;
    kind: 'video' | 'hls' | 'download';
    size?: string;
    isBrowserFriendly: boolean;
  }

  interface ResolvedMediaPayload {
    ok: boolean;
    pageUrl: string;
    title?: string;
    posterUrl?: string;
    size?: string;
    sources: ResolvedMediaSource[];
    downloadUrl?: string;
    trailerEmbedUrl?: string;
    blockedEmbed?: boolean;
    note?: string;
    resolvedAt: number;
  }

  const resolveMediaCache = new Map<string, ResolvedMediaPayload>();
  const RESOLVE_MEDIA_TTL_MS = 5 * 60 * 1000;
  const MEDIA_FILE_EXT_RE = /\.(mp4|m4v|webm|mkv|m3u8|avi|mov|flv)(\?|$|#)/i;

  const isAllowedCatalogPageHost = (hostname: string): boolean => {
    const h = hostname.toLowerCase().replace(/^www\./, '');
    for (const site of db.sites) {
      if (!site.isActive) continue;
      const urls = [site.url, ...(site.backupUrls || [])];
      for (const u of urls) {
        try {
          const baseHost = new URL(u).hostname.toLowerCase().replace(/^www\./, '');
          if (h === baseHost || h.endsWith('.' + baseHost)) return true;
        } catch {
          // ignore
        }
      }
    }
    return false;
  };

  const extractFormatFromUrl = (rawUrl: string): string => {
    const match = rawUrl.match(/\.(mp4|m4v|webm|mkv|m3u8|avi|mov|flv)(\?|$|#)/i);
    return match ? match[1].toUpperCase() : 'FILE';
  };

  const isBrowserFriendlyFormat = (fmt: string): boolean => {
    const f = fmt.toUpperCase();
    return f === 'MP4' || f === 'M4V' || f === 'WEBM' || f === 'M3U8';
  };

  const normalizeMediaAbsUrl = (raw: string, baseUrl: string): string | null => {
    const cleaned = raw
      .replace(/&amp;/gi, '&')
      .replace(/\\\//g, '/')
      .replace(/\\u0026/gi, '&')
      .trim();
    if (!cleaned || cleaned.startsWith('javascript:') || cleaned.startsWith('mailto:') || cleaned.startsWith('#')) {
      return null;
    }
    try {
      const abs = new URL(cleaned, baseUrl).toString();
      return isSafeHttpUrl(abs) ? abs : null;
    } catch {
      return null;
    }
  };

  const labelForMediaUrl = (rawUrl: string, fmt: string, rawSize?: string): string => {
    const decoded = (() => {
      try {
        return decodeURIComponent(rawUrl);
      } catch {
        return rawUrl;
      }
    })();
    const qual = extractQualityTag(decoded);
    const parts: string[] = [];
    if (qual) parts.push(qual);
    parts.push(fmt);
    if (rawSize) parts.push(rawSize);
    return parts.join(' · ') || `${fmt} Stream`;
  };

  app.get('/api/catalog/resolve-media', async (req, res) => {
    const rawTarget = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawTarget || !isSafeHttpUrl(rawTarget)) {
      res.status(400).json({ ok: false, error: 'Valid http(s) URL is required.' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawTarget);
    } catch {
      res.status(400).json({ ok: false, error: 'Invalid URL.' });
      return;
    }

    if (!isAllowedCatalogPageHost(parsed.hostname)) {
      res.status(403).json({ ok: false, error: 'Host is not in the registered FTP server list.' });
      return;
    }

    const allowBdixScrape = process.env.ALLOW_BDIX_SCRAPE === 'true';
    const directFileMatch = parsed.pathname.match(MEDIA_FILE_EXT_RE);

    // If URL is already a direct video file on a registered server, return immediately
    if (directFileMatch) {
      const fmt = directFileMatch[1].toUpperCase();
      const kind: 'video' | 'hls' = fmt === 'M3U8' ? 'hls' : 'video';
      const directPayload: ResolvedMediaPayload = {
        ok: true,
        pageUrl: parsed.toString(),
        sources: [
          {
            url: parsed.toString(),
            label: labelForMediaUrl(parsed.toString(), fmt),
            format: fmt,
            kind,
            isBrowserFriendly: isBrowserFriendlyFormat(fmt),
          },
        ],
        downloadUrl: parsed.toString(),
        resolvedAt: Date.now(),
      };
      res.json(directPayload);
      return;
    }

    const cacheKey = parsed.toString();
    const cached = resolveMediaCache.get(cacheKey);
    if (cached && cached.ok && Date.now() - cached.resolvedAt < RESOLVE_MEDIA_TTL_MS && req.query.force !== '1') {
      res.json(cached);
      return;
    }

    if (!allowBdixScrape && isPrivateOrLocalHostname(parsed.hostname)) {
      res.json({
        ok: true,
        pageUrl: cacheKey,
        sources: [],
        downloadUrl: cacheKey,
        note: 'This is a private BDIX LAN server. Open it directly from your home/ISP network to play or download.',
        resolvedAt: Date.now(),
      } satisfies ResolvedMediaPayload);
      return;
    }

    // Helper: follow one redirect hop manually to capture the real MP4/MKV Location URL without hanging on LAN video IPs
    const probeManualRedirect = async (probeUrl: string, refererOrigin: string): Promise<string | null> => {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 5000);
      try {
        const r = await fetch(probeUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: c.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Referer: `${refererOrigin}/`,
          },
        });
        const loc = r.headers.get('location');
        try {
          await r.body?.cancel();
        } catch {
          // ignore
        }
        if (loc && r.status >= 300 && r.status < 400) {
          const absLoc = normalizeMediaAbsUrl(loc, probeUrl);
          if (absLoc) return absLoc;
        }
        return null;
      } catch {
        return null;
      } finally {
        clearTimeout(t);
      }
    };

    // FAST PATH: Showtime BD movie pages serve their real direct MP4/MKV via 302 redirect on /movie/Download/<id>
    const showtimeIdMatch =
      /showtimebd\.com$/i.test(parsed.hostname) &&
      parsed.pathname.match(/\/movie\/(?:SingleMovie|Download)\/(\d+)/i);
    if (showtimeIdMatch) {
      const movieId = showtimeIdMatch[1];
      const showtimeDlUrl = `http://showtimebd.com/movie/Download/${movieId}`;
      const redirected = await probeManualRedirect(showtimeDlUrl, parsed.origin);
      if (redirected) {
        const fmt = extractFormatFromUrl(redirected);
        const kind: 'video' | 'hls' = fmt === 'M3U8' ? 'hls' : 'video';
        const payload: ResolvedMediaPayload = {
          ok: true,
          pageUrl: cacheKey,
          sources: [
            {
              url: redirected,
              label: labelForMediaUrl(redirected, fmt),
              format: fmt,
              kind,
              isBrowserFriendly: isBrowserFriendlyFormat(fmt),
            },
          ],
          downloadUrl: redirected,
          blockedEmbed: true,
          resolvedAt: Date.now(),
        };
        resolveMediaCache.set(cacheKey, payload);
        registerResolvedMediaUrl(cacheKey, redirected);
        res.json(payload);
        return;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    try {
      const resp = await fetch(parsed.toString(), {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          Referer: `${parsed.origin}/`,
        },
      });

      // Handle 3xx redirect straight to a real video file (never hang connecting to private LAN storage!)
      const locHeader = resp.headers.get('location');
      if (locHeader && resp.status >= 300 && resp.status < 400) {
        try {
          await resp.body?.cancel();
        } catch {
          // ignore
        }
        const absRedirect = normalizeMediaAbsUrl(locHeader, parsed.toString());
        if (absRedirect && MEDIA_FILE_EXT_RE.test(absRedirect)) {
          const fmt = extractFormatFromUrl(absRedirect);
          const payload: ResolvedMediaPayload = {
            ok: true,
            pageUrl: cacheKey,
            sources: [
              {
                url: absRedirect,
                label: labelForMediaUrl(absRedirect, fmt),
                format: fmt,
                kind: fmt === 'M3U8' ? 'hls' : 'video',
                isBrowserFriendly: isBrowserFriendlyFormat(fmt),
              },
            ],
            downloadUrl: absRedirect,
            blockedEmbed: true,
            resolvedAt: Date.now(),
          };
          resolveMediaCache.set(cacheKey, payload);
          registerResolvedMediaUrl(cacheKey, absRedirect);
          res.json(payload);
          return;
        }
        // If redirected to another public HTML page on an allowed host, follow once
        if (absRedirect && isAllowedCatalogPageHost(new URL(absRedirect).hostname)) {
          const redirResp = await fetch(absRedirect, {
            redirect: 'follow',
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Referer: `${parsed.origin}/`,
            },
          });
          if (!redirResp.ok) {
            res.json({
              ok: false,
              pageUrl: cacheKey,
              sources: [],
              downloadUrl: absRedirect,
              note: 'Open directly in your browser to play or download.',
              resolvedAt: Date.now(),
            } satisfies ResolvedMediaPayload);
            return;
          }
          // Replace response flow with followed HTML
          const html2 = (await redirResp.text()).slice(0, 450_000);
          const found = html2.match(/https?:\/\/[^"'\s<>]+\.(?:mp4|m4v|webm|mkv|m3u8|avi|mov)(\?[^"'\s<>]*)?/gi) || [];
          const uniq = Array.from(new Set(found.filter(isSafeHttpUrl)));
          if (uniq.length > 0) {
            const firstFmt = extractFormatFromUrl(uniq[0]);
            const payload: ResolvedMediaPayload = {
              ok: true,
              pageUrl: cacheKey,
              sources: uniq.slice(0, 6).map((u) => {
                const f = extractFormatFromUrl(u);
                return {
                  url: u,
                  label: labelForMediaUrl(u, f),
                  format: f,
                  kind: f === 'M3U8' ? 'hls' : 'video',
                  isBrowserFriendly: isBrowserFriendlyFormat(f),
                };
              }),
              downloadUrl: uniq[0],
              resolvedAt: Date.now(),
            };
            if (isBrowserFriendlyFormat(firstFmt) || uniq.length > 0) {
              resolveMediaCache.set(cacheKey, payload);
            }
            res.json(payload);
            return;
          }
        }
      }

      const xfo = (resp.headers.get('x-frame-options') || '').toLowerCase();
      const csp = (resp.headers.get('content-security-policy') || '').toLowerCase();
      const blockedEmbed =
        xfo.includes('deny') || xfo.includes('sameorigin') || csp.includes('frame-ancestors');

      // Handle server returning a binary video stream directly
      const ctype = (resp.headers.get('content-type') || '').toLowerCase();
      if (ctype.startsWith('video/') || ctype.includes('mpegurl')) {
        const finalUrl = resp.url || cacheKey;
        const fmt = ctype.includes('mpegurl') ? 'M3U8' : extractFormatFromUrl(finalUrl);
        const payload: ResolvedMediaPayload = {
          ok: true,
          pageUrl: cacheKey,
          sources: [
            {
              url: finalUrl,
              label: labelForMediaUrl(finalUrl, fmt),
              format: fmt,
              kind: fmt === 'M3U8' ? 'hls' : 'video',
              isBrowserFriendly: isBrowserFriendlyFormat(fmt),
            },
          ],
          downloadUrl: finalUrl,
          blockedEmbed,
          resolvedAt: Date.now(),
        };
        resolveMediaCache.set(cacheKey, payload);
        res.json(payload);
        return;
      }

      if (!resp.ok) {
        res.json({
          ok: false,
          pageUrl: cacheKey,
          sources: [],
          blockedEmbed,
          note: `Server returned status ${resp.status}. Try opening in your browser or switching mirrors.`,
          resolvedAt: Date.now(),
        } satisfies ResolvedMediaPayload);
        return;
      }

      const finalPageUrl = resp.url || cacheKey;
      const html = (await resp.text()).slice(0, 450_000);
      const seenSources = new Set<string>();
      const sources: ResolvedMediaSource[] = [];
      let downloadEndpointUrl: string | undefined;

      // Extract primary page title, poster & first movie size label
      const titleMatch =
        html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) ||
        html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
        html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const pageTitle = titleMatch?.[1]
        ? sanitizeText(
            titleMatch[1]
              .replace(/<[^>]+>/g, ' ')
              .replace(/&amp;/gi, '&')
              .replace(/&#39;|&#8217;/gi, "'"),
            120
          )
        : undefined;

      const posterMatch =
        html.match(/<video[^>]+poster=["']([^"']+)["']/i) ||
        html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
      const absPoster = posterMatch?.[1] ? normalizeMediaAbsUrl(posterMatch[1], finalPageUrl) : null;
      const sizeMatch = html.match(/\b(\d+(?:\.\d{1,2})?\s*(?:GB|MB))\b/i);
      const detectedSize = sizeMatch?.[1]?.toUpperCase();

      const addSource = (rawUrl: string, forceKind?: 'video' | 'hls' | 'download', customLabel?: string) => {
        const abs = normalizeMediaAbsUrl(rawUrl, finalPageUrl);
        if (!abs || seenSources.has(abs)) return;
        const fmt = extractFormatFromUrl(abs);
        if (forceKind === 'download') {
          if (!downloadEndpointUrl) downloadEndpointUrl = abs;
          return;
        }
        if (!MEDIA_FILE_EXT_RE.test(abs)) return;
        // Skip tiny trailer/promo assets when direct movie links exist
        const kind: 'video' | 'hls' = fmt === 'M3U8' ? 'hls' : 'video';
        seenSources.add(abs);
        sources.push({
          url: abs,
          label: customLabel || labelForMediaUrl(abs, fmt, sources.length === 0 ? detectedSize : undefined),
          format: fmt,
          kind,
          size: sources.length === 0 ? detectedSize : undefined,
          isBrowserFriendly: isBrowserFriendlyFormat(fmt),
        });
      };

      // 1) <video src="..."> and <source src="...">
      const videoSrcRe = /<(?:video|source)[^>]+src=["']([^"']+)["'][^>]*>/gi;
      let vm: RegExpExecArray | null;
      while ((vm = videoSrcRe.exec(html)) !== null) {
        addSource(vm[1]);
      }

      // 2) Direct anchor links to media files or dedicated /Download/ endpoints
      const hrefRe = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let hm: RegExpExecArray | null;
      while ((hm = hrefRe.exec(html)) !== null) {
        const rawHref = hm[1];
        const innerText = hm[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (MEDIA_FILE_EXT_RE.test(rawHref)) {
          addSource(rawHref);
        } else if (
          /\/movie\/download\/\d+|class=["'][^"']*download-button/i.test(hm[0]) ||
          (/^download(\s+movie|\s+now|\s+file)?$/i.test(innerText) && !/app|apk/i.test(innerText))
        ) {
          addSource(rawHref, 'download');
        }
      }

      // 3) Inline script URLs (handles JS players & JSON configs)
      if (sources.length === 0) {
        const scriptUrlRe = /["'](https?:\/\/[^"'\s<>]+\.(?:mp4|m4v|webm|mkv|m3u8)(?:\?[^"'\s<>]*)?)["']/gi;
        let sm: RegExpExecArray | null;
        while ((sm = scriptUrlRe.exec(html)) !== null && sources.length < 8) {
          addSource(sm[1]);
        }
      }

      // 4) Optional trailer embed (YouTube only, safe allowlist)
      let trailerEmbedUrl: string | undefined;
      const iframeRe = /<iframe[^>]+src=["']([^"']+)["']/gi;
      let im: RegExpExecArray | null;
      while ((im = iframeRe.exec(html)) !== null) {
        const abs = normalizeMediaAbsUrl(im[1], finalPageUrl);
        if (abs && /^https:\/\/(www\.)?(youtube\.com|youtube-nocookie\.com)\/embed\//i.test(abs)) {
          trailerEmbedUrl = abs;
          break;
        }
      }

      // Sort browser-friendly formats (MP4/M3U8/WEBM) before MKV/AVI so inline playback succeeds first!
      sources.sort((a, b) => Number(b.isBrowserFriendly) - Number(a.isBrowserFriendly));

      const primaryDownload =
        sources.find((s) => s.kind === 'video')?.url || downloadEndpointUrl || undefined;

      const payload: ResolvedMediaPayload = {
        ok: true,
        pageUrl: finalPageUrl,
        title: pageTitle,
        posterUrl: absPoster ? toProxiedPosterUrl(absPoster) : undefined,
        size: detectedSize,
        sources: sources.slice(0, 8),
        downloadUrl: primaryDownload,
        trailerEmbedUrl,
        blockedEmbed,
        note:
          sources.length === 0
            ? blockedEmbed
              ? 'This portal blocks embedded viewing. Open it directly in your browser to watch or download.'
              : 'No direct video file link was found on this page. Open the portal page to choose a server or download.'
            : undefined,
        resolvedAt: Date.now(),
      };

      if (resolveMediaCache.size > 200) {
        const firstKey = resolveMediaCache.keys().next().value;
        if (firstKey) resolveMediaCache.delete(firstKey);
      }
      resolveMediaCache.set(cacheKey, payload);
      if (primaryDownload) registerResolvedMediaUrl(cacheKey, primaryDownload);
      res.json(payload);
    } catch {
      res.json({
        ok: false,
        pageUrl: cacheKey,
        sources: [],
        downloadUrl: cacheKey,
        note: 'Could not reach the movie page right now. Try opening directly in your browser or check your BDIX connection.',
        resolvedAt: Date.now(),
      } satisfies ResolvedMediaPayload);
    } finally {
      clearTimeout(timer);
    }
  });

  // SSRF-safe allowlist for direct FTP video streaming proxy (registered sites + verified resolved stream nodes)
  const isAllowedMediaStreamHost = (hostname: string): boolean => {
    const h = hostname.toLowerCase().replace(/^www\./, '');
    if (isBlockedSsrfHost(h)) return false;
    if (isAllowedCatalogPageHost(h)) return true;
    if (allowedResolvedMediaHosts.has(h)) return true;
    for (const item of lastLiveCatalog) {
      if (!item.downloadUrl) continue;
      try {
        const dlHost = new URL(item.downloadUrl).hostname.toLowerCase().replace(/^www\./, '');
        if (h === dlHost) return true;
      } catch {
        // ignore
      }
    }
    return false;
  };

  const inferVideoContentType = (rawUrl: string, upstream?: string | null): string => {
    const u = (upstream || '').split(';')[0].trim().toLowerCase();
    if (u.startsWith('video/') || u.includes('mpegurl')) return u;
    const p = rawUrl.split(/[?#]/)[0].toLowerCase();
    if (p.endsWith('.mp4') || p.endsWith('.m4v')) return 'video/mp4';
    if (p.endsWith('.webm')) return 'video/webm';
    if (p.endsWith('.mkv')) return 'video/x-matroska';
    if (p.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
    if (p.endsWith('.mov')) return 'video/quicktime';
    if (p.endsWith('.avi')) return 'video/x-msvideo';
    if (p.endsWith('.ts')) return 'video/mp2t';
    if (p.endsWith('.flv')) return 'video/x-flv';
    return 'application/octet-stream';
  };

  const MAX_TRANSCODE_JOBS = 3;
  let activeTranscodeJobs = 0;

  // Follow up to 3 HTTP redirects manually while enforcing the SSRF host allowlist on every hop
  const resolveSafeMediaRedirect = async (initialUrl: string, maxHops = 3): Promise<string | null> => {
    let current = initialUrl;
    for (let i = 0; i <= maxHops; i++) {
      let parsedCur: URL;
      try {
        parsedCur = new URL(current);
      } catch {
        return null;
      }
      if (!isSafeHttpUrl(current) || !isAllowedMediaStreamHost(parsedCur.hostname)) {
        return null;
      }
      if (i === maxHops) return current;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const resp = await fetch(current, {
          method: 'HEAD',
          redirect: 'manual',
          signal: ctrl.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Referer: `${parsedCur.origin}/`,
          },
        });
        const loc = resp.headers.get('location');
        try {
          await resp.body?.cancel();
        } catch {
          // ignore
        }
        if (loc && resp.status >= 300 && resp.status < 400) {
          const next = new URL(loc, current).toString();
          if (!isSafeHttpUrl(next)) return null;
          current = next;
          continue;
        }
        return current;
      } catch {
        // Upstream may reject HEAD or be momentarily slow; return validated current URL
        return current;
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  };

  interface MediaProbeInfo {
    durationSec: number;
    videoCodec: string;
    pixFmt: string;
    audioCodec: string;
    audioChannels: number;
  }

  const probeMediaStreams = (safeUrl: string): Promise<MediaProbeInfo | null> =>
    new Promise((resolve) => {
      execFile(
        'ffprobe',
        [
          '-v',
          'error',
          '-rw_timeout',
          '5000000',
          '-show_entries',
          'format=duration:stream=codec_type,codec_name,pix_fmt,channels',
          '-of',
          'json',
          safeUrl,
        ],
        { timeout: 5500, maxBuffer: 512 * 1024 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(null);
            return;
          }
          try {
            const parsed = JSON.parse(stdout) as {
              format?: { duration?: string };
              streams?: {
                codec_type?: string;
                codec_name?: string;
                pix_fmt?: string;
                channels?: number;
              }[];
            };
            const v = parsed.streams?.find((s) => s.codec_type === 'video');
            const a = parsed.streams?.find((s) => s.codec_type === 'audio');
            const dur = Number(parsed.format?.duration || 0);
            resolve({
              durationSec: Number.isFinite(dur) && dur > 0 ? dur : 0,
              videoCodec: (v?.codec_name || '').toLowerCase(),
              pixFmt: (v?.pix_fmt || '').toLowerCase(),
              audioCodec: (a?.codec_name || '').toLowerCase(),
              audioChannels: Number(a?.channels || 0),
            });
          } catch {
            resolve(null);
          }
        }
      );
    });

  // Lightweight ffprobe endpoint for duration & transcode capability
  app.get('/api/catalog/stream-info', async (req, res) => {
    const rawTarget = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawTarget || !isSafeHttpUrl(rawTarget)) {
      res.status(400).json({ ok: false, error: 'Valid http(s) media URL required.' });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawTarget);
    } catch {
      res.status(400).json({ ok: false, error: 'Invalid media URL.' });
      return;
    }
    if (!isAllowedMediaStreamHost(parsed.hostname)) {
      res.status(403).json({ ok: false, error: 'Media host is not allowed.' });
      return;
    }
    const hasFfmpeg = await checkFfmpegAvailable();
    if (!hasFfmpeg) {
      res.json({ ok: true, ffmpeg: false, durationSec: 0 });
      return;
    }
    const safeUrl = await resolveSafeMediaRedirect(parsed.toString());
    if (!safeUrl) {
      res.status(403).json({ ok: false, error: 'Redirect target not allowed.' });
      return;
    }
    const probe = await probeMediaStreams(safeUrl);
    res.json({
      ok: true,
      ffmpeg: true,
      durationSec: probe?.durationSec || 0,
      videoCodec: probe?.videoCodec || '',
      audioCodec: probe?.audioCodec || '',
      canCopyVideo: probe?.videoCodec === 'h264' && probe?.pixFmt === 'yuv420p',
    });
  });

  // Real HTTP 206 Range Streaming, Download Proxy & Live FFmpeg MP4 Remux/Transcode
  // so ANY registered FTP/movie file (including MKV, HEVC, AC3/EAC3/DTS, AVI) plays inside FanTa's player
  app.get('/api/catalog/stream', async (req, res) => {
    const rawTarget = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const forceDownload = req.query.download === '1';
    const wantTranscode = req.query.transcode === '1' && !forceDownload;
    if (!rawTarget || !isSafeHttpUrl(rawTarget)) {
      res.status(400).json({ ok: false, error: 'Valid http(s) media URL required.' });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawTarget);
    } catch {
      res.status(400).json({ ok: false, error: 'Invalid media URL.' });
      return;
    }
    if (!isAllowedMediaStreamHost(parsed.hostname)) {
      res.status(403).json({ ok: false, error: 'Media host is not allowed.' });
      return;
    }

    if (wantTranscode) {
      const hasFfmpeg = await checkFfmpegAvailable();
      if (!hasFfmpeg) {
        res.status(503).json({ ok: false, error: 'Live transcoding requires ffmpeg on the server.' });
        return;
      }
      if (activeTranscodeJobs >= MAX_TRANSCODE_JOBS) {
        res.status(503).json({ ok: false, error: 'Server transcoding queue is busy. Try again shortly.' });
        return;
      }
      const safeUrl = await resolveSafeMediaRedirect(parsed.toString());
      if (!safeUrl) {
        res.status(403).json({ ok: false, error: 'Redirect target not allowed.' });
        return;
      }

      const rawStart = typeof req.query.t === 'string' ? Number(req.query.t) : 0;
      const startSec = Number.isFinite(rawStart) && rawStart > 0 && rawStart <= 86400 ? Math.floor(rawStart) : 0;
      const probe = await probeMediaStreams(safeUrl);
      const canCopyVideo = probe?.videoCodec === 'h264' && probe?.pixFmt === 'yuv420p';
      const canCopyAudio = probe?.audioCodec === 'aac' && probe.audioChannels > 0 && probe.audioChannels <= 2;

      const args: string[] = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-reconnect',
        '1',
        '-reconnect_streamed',
        '1',
        '-reconnect_delay_max',
        '2',
        '-rw_timeout',
        '12000000',
      ];
      if (startSec > 0) {
        args.push('-ss', String(startSec));
      }
      args.push('-i', safeUrl, '-map', '0:v:0', '-map', '0:a:0?');

      if (canCopyVideo) {
        args.push('-c:v', 'copy');
      } else {
        args.push(
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-tune',
          'zerolatency',
          '-pix_fmt',
          'yuv420p',
          '-profile:v',
          'main',
          '-level',
          '4.0',
          '-crf',
          '24',
          '-vf',
          "scale='min(1280,iw)':-2"
        );
      }

      if (canCopyAudio) {
        args.push('-c:a', 'copy');
      } else {
        args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
      }

      args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');

      activeTranscodeJobs += 1;
      let released = false;
      let started = false;
      const releaseJob = () => {
        if (!released) {
          released = true;
          activeTranscodeJobs = Math.max(0, activeTranscodeJobs - 1);
        }
      };

      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const startupTimer = setTimeout(() => {
        if (!started) {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
          releaseJob();
          if (!res.headersSent) {
            res.status(504).json({ ok: false, error: 'Stream transcode timed out.' });
          }
        }
      }, 15000);

      const killProc = () => {
        clearTimeout(startupTimer);
        if (!res.writableEnded) {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
        releaseJob();
      };
      res.on('close', killProc);
      res.on('error', killProc);

      proc.stdout.on('data', (chunk: Buffer) => {
        if (!started) {
          started = true;
          clearTimeout(startupTimer);
          if (!res.headersSent) {
            res.status(200);
            res.setHeader('Content-Type', 'video/mp4');
            res.setHeader('Content-Disposition', 'inline');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Accept-Ranges', 'none');
            res.setHeader('X-FanTa-Transcode', canCopyVideo ? 'remux' : 'h264');
          }
        }
        if (!res.writableEnded) {
          res.write(chunk);
        }
      });

      proc.stderr.on('data', () => {
        // Consume stderr so pipe buffer never blocks ffmpeg
      });

      proc.on('error', () => {
        clearTimeout(startupTimer);
        releaseJob();
        if (!res.headersSent) {
          res.status(502).json({ ok: false, error: 'Could not start stream transcoder.' });
        } else if (!res.writableEnded) {
          res.end();
        }
      });

      proc.on('close', () => {
        clearTimeout(startupTimer);
        releaseJob();
        if (!started && !res.headersSent) {
          res.status(502).json({ ok: false, error: 'Unable to transcode this media source.' });
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      return;
    }

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    };
    res.on('close', onClose);
    const connectTimer = setTimeout(() => controller.abort(), 12000);

    try {
      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Referer: `${parsed.origin}/`,
      };
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
        headers.Range = rangeHeader.trim();
      }

      const upstream = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers,
      });
      clearTimeout(connectTimer);

      // Re-verify final redirected host against SSRF allowlist
      if (upstream.url) {
        try {
          const finalHost = new URL(upstream.url).hostname;
          if (!isAllowedMediaStreamHost(finalHost)) {
            try {
              await upstream.body?.cancel();
            } catch {
              // ignore
            }
            res.status(403).json({ ok: false, error: 'Redirect target not allowed.' });
            return;
          }
        } catch {
          // ignore
        }
      }

      if (!upstream.ok && upstream.status !== 206) {
        try {
          await upstream.body?.cancel();
        } catch {
          // ignore
        }
        res.status(upstream.status >= 400 ? upstream.status : 502).end();
        return;
      }

      const contentType = inferVideoContentType(upstream.url || parsed.toString(), upstream.headers.get('content-type'));
      res.status(upstream.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
      res.setHeader('Cache-Control', 'no-store');
      const len = upstream.headers.get('content-length');
      if (len) res.setHeader('Content-Length', len);
      const cRange = upstream.headers.get('content-range');
      if (cRange) res.setHeader('Content-Range', cRange);

      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (forceDownload) {
        const rawName = decodeURIComponent(parsed.pathname.split('/').pop() || 'fanta-movie.mp4')
          .replace(/["\\\r\n]/g, '')
          .slice(0, 120) || 'fanta-movie.mp4';
        res.setHeader('Content-Disposition', `attachment; filename="${rawName}"`);
      } else {
        res.setHeader('Content-Disposition', 'inline');
      }

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502);
        res.end();
      });
      nodeStream.pipe(res);
    } catch {
      clearTimeout(connectTimer);
      if (!res.headersSent) {
        res.status(502).json({ ok: false, error: 'Stream unreachable from server.' });
      }
    } finally {
      res.off('close', onClose);
    }
  });

  // Server-side reachability check strictly for PUBLIC hosts (private BDIX IPs checked by browser directly)
  app.post('/api/check-public-urls', async (req, res) => {
    const urls = Array.isArray(req.body?.urls) ? req.body.urls.slice(0, 30) : [];
    const results: Record<string, { status: 'working' | 'slow' | 'unreachable'; latencyMs?: number }> = {};

    await Promise.all(
      urls.map(async (raw: unknown) => {
        if (typeof raw !== 'string' || !isSafeHttpUrl(raw)) return;
        let parsed: URL;
        try {
          parsed = new URL(raw);
        } catch {
          return;
        }
        if (isPrivateOrLocalHostname(parsed.hostname)) {
          return;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const start = Date.now();
        try {
          const response = await fetch(parsed.toString(), {
            method: 'HEAD',
            signal: controller.signal,
            redirect: 'manual',
          });
          const elapsed = Date.now() - start;
          if (response.status < 500 && response.status !== 404) {
            results[raw] = { status: elapsed > 1200 ? 'slow' : 'working', latencyMs: elapsed };
          } else {
            results[raw] = { status: 'unreachable', latencyMs: elapsed };
          }
        } catch {
          results[raw] = { status: 'unreachable' };
        } finally {
          clearTimeout(timer);
        }
      })
    );

    res.json({ results });
  });

  // Admin auth status
  app.get('/api/admin/status', (req, res) => {
    const token = extractBearerToken(req);
    const expiresAt = token ? sessions.get(token) : undefined;
    const authenticated = Boolean(expiresAt && expiresAt > Date.now());
    res.json({
      configured: isAdminConfigured(),
      usesEnvPasscode: getEnvPasscode().length > 0,
      authenticated,
    });
  });

  // First-run one-time admin claim (locked once claimed or when ADMIN_PASSCODE is set)
  app.post('/api/admin/claim', (req, res) => {
    if (getEnvPasscode().length > 0 || Boolean(db.adminAuth?.passwordHash)) {
      res.status(409).json({ error: 'Admin password is already configured. Please sign in.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Choose a password between 6 and 128 characters.' });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPasswordScrypt(password, salt);
    db.adminAuth = {
      passwordHash,
      salt,
      claimedAt: new Date().toISOString(),
    };
    saveDatabase(db);
    const token = issueSessionToken();
    res.status(201).json({ token, configured: true });
  });

  app.post('/api/admin/login', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (!isAdminConfigured()) {
      res.status(400).json({ error: 'Admin password has not been set up yet.' });
      return;
    }
    if (!verifyAdminPassword(password)) {
      res.status(401).json({ error: 'Incorrect admin password.' });
      return;
    }
    const token = issueSessionToken();
    res.json({ token });
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) sessions.delete(token);
    res.json({ ok: true });
  });

  // Admin CRUD: Channels
  app.post('/api/admin/channels', requireAdmin, (req, res) => {
    const body = req.body || {};
    const name = sanitizeText(body.name, 64);
    const streamUrl = sanitizeText(body.streamUrl, 500);
    if (!name || !isSafeHttpUrl(streamUrl)) {
      res.status(400).json({ error: 'Valid channel name and http(s) stream URL are required.' });
      return;
    }
    const category: ChannelCategory = VALID_CHANNEL_CATEGORIES.has(body.category)
      ? body.category
      : 'Bangla';
    const kind: StreamKind = VALID_STREAM_KINDS.has(body.kind) ? body.kind : 'hls';
    const backupUrl = sanitizeText(body.backupUrl, 500);
    const nextNumber =
      Number.isFinite(Number(body.number)) && Number(body.number) > 0
        ? Math.floor(Number(body.number))
        : db.channels.reduce((max, c) => Math.max(max, c.number), 0) + 1;

    const channel: TVChannel = {
      id: `ch-${crypto.randomBytes(6).toString('hex')}`,
      number: nextNumber,
      name,
      category,
      streamUrl,
      backupUrl: backupUrl && isSafeHttpUrl(backupUrl) ? backupUrl : undefined,
      kind,
      quality: ['HD', 'FHD', 'SD', '4K'].includes(body.quality) ? body.quality : 'HD',
      language: sanitizeText(body.language, 32) || 'Bangla',
      sourceName: sanitizeText(body.sourceName, 48) || 'Admin Source',
      isPrimary: Boolean(body.isPrimary),
      isFeatured: Boolean(body.isFeatured),
      isActive: body.isActive !== false,
      logoText: (sanitizeText(body.logoText, 4) || name.slice(0, 3)).toUpperCase(),
      logoUrl: body.logoUrl && isSafeHttpUrl(sanitizeText(body.logoUrl, 500)) ? sanitizeText(body.logoUrl, 500) : undefined,
      accentHex: /^#[0-9a-fA-F]{6}$/.test(body.accentHex || '') ? body.accentHex : '#F97316',
      downloadable: Boolean(body.downloadable),
      description: sanitizeText(body.description, 240),
      order: db.channels.length + 1,
    };

    db.channels.push(channel);
    saveDatabase(db);
    res.status(201).json({ channel });
  });

  app.put('/api/admin/channels/:id', requireAdmin, (req, res) => {
    const idx = db.channels.findIndex((c) => c.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    const existing = db.channels[idx];
    const body = req.body || {};
    const streamUrl = body.streamUrl !== undefined ? sanitizeText(body.streamUrl, 500) : existing.streamUrl;
    if (!isSafeHttpUrl(streamUrl)) {
      res.status(400).json({ error: 'Valid http(s) stream URL is required.' });
      return;
    }
    const backupUrl =
      body.backupUrl !== undefined ? sanitizeText(body.backupUrl, 500) : existing.backupUrl || '';

    const updated: TVChannel = {
      ...existing,
      number:
        body.number !== undefined && Number(body.number) > 0
          ? Math.floor(Number(body.number))
          : existing.number,
      name: body.name !== undefined ? sanitizeText(body.name, 64) || existing.name : existing.name,
      category: VALID_CHANNEL_CATEGORIES.has(body.category) ? body.category : existing.category,
      streamUrl,
      backupUrl: backupUrl && isSafeHttpUrl(backupUrl) ? backupUrl : undefined,
      kind: VALID_STREAM_KINDS.has(body.kind) ? body.kind : existing.kind,
      quality: ['HD', 'FHD', 'SD', '4K'].includes(body.quality) ? body.quality : existing.quality,
      language: body.language !== undefined ? sanitizeText(body.language, 32) : existing.language,
      sourceName: body.sourceName !== undefined ? sanitizeText(body.sourceName, 48) : existing.sourceName,
      isPrimary: body.isPrimary !== undefined ? Boolean(body.isPrimary) : existing.isPrimary,
      isFeatured: body.isFeatured !== undefined ? Boolean(body.isFeatured) : existing.isFeatured,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
      logoText: body.logoText !== undefined ? sanitizeText(body.logoText, 4).toUpperCase() : existing.logoText,
      logoUrl:
        body.logoUrl !== undefined
          ? isSafeHttpUrl(sanitizeText(body.logoUrl, 500))
            ? sanitizeText(body.logoUrl, 500)
            : undefined
          : existing.logoUrl,
      accentHex:
        body.accentHex && /^#[0-9a-fA-F]{6}$/.test(body.accentHex) ? body.accentHex : existing.accentHex,
      downloadable: body.downloadable !== undefined ? Boolean(body.downloadable) : existing.downloadable,
      description:
        body.description !== undefined ? sanitizeText(body.description, 240) : existing.description,
    };

    db.channels[idx] = updated;
    saveDatabase(db);
    res.json({ channel: updated });
  });

  app.put('/api/admin/channels/reorder', requireAdmin, (req, res) => {
    const orderedIds: string[] = Array.isArray(req.body?.orderedIds)
      ? req.body.orderedIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    if (orderedIds.length === 0) {
      res.status(400).json({ error: 'orderedIds array is required.' });
      return;
    }
    const orderMap = new Map<string, number>();
    orderedIds.forEach((id: string, i: number) => orderMap.set(id, i + 1));
    let tail = orderedIds.length + 1;
    db.channels = db.channels
      .map((ch) => ({
        ...ch,
        order: orderMap.get(ch.id) ?? tail++,
      }))
      .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999));
    saveDatabase(db);
    res.json({ channels: db.channels });
  });

  app.delete('/api/admin/channels/:id', requireAdmin, (req, res) => {
    const before = db.channels.length;
    db.channels = db.channels.filter((c) => c.id !== req.params.id);
    if (db.channels.length === before) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    saveDatabase(db);
    res.json({ ok: true });
  });

  // Admin CRUD: BDIX FTP / Entertainment Sites
  app.post('/api/admin/sites', requireAdmin, (req, res) => {
    const body = req.body || {};
    const name = sanitizeText(body.name, 72);
    const url = sanitizeText(body.url, 500);
    if (!name || !isSafeHttpUrl(url)) {
      res.status(400).json({ error: 'Valid site name and http(s) URL are required.' });
      return;
    }
    const category: SiteCategory = VALID_SITE_CATEGORIES.has(body.category)
      ? body.category
      : 'Movies & Series';
    const rawBackups = Array.isArray(body.backupUrls) ? body.backupUrls : [];
    const backupUrls = rawBackups
      .map((u: unknown) => sanitizeText(u, 500))
      .filter((u: string) => isSafeHttpUrl(u))
      .slice(0, 6);
    const rawTags = Array.isArray(body.tags)
      ? body.tags
      : typeof body.tags === 'string'
        ? body.tags.split(',')
        : [];
    const tags = rawTags
      .map((t: unknown) => sanitizeText(t, 24))
      .filter(Boolean)
      .slice(0, 6);

    const site: BdixSite = {
      id: `site-${crypto.randomBytes(6).toString('hex')}`,
      name,
      url,
      backupUrls,
      category,
      isp: sanitizeText(body.isp, 48) || 'BDIX Network',
      isPrimary: Boolean(body.isPrimary),
      supportsEmbed: body.supportsEmbed !== false,
      isBdixOnly: body.isBdixOnly !== false,
      description: sanitizeText(body.description, 260),
      tags,
      logoUrl: body.logoUrl && isSafeHttpUrl(sanitizeText(body.logoUrl, 500)) ? sanitizeText(body.logoUrl, 500) : undefined,
      isActive: body.isActive !== false,
      order: db.sites.length + 1,
    };

    db.sites.push(site);
    saveDatabase(db);
    res.status(201).json({ site });
  });

  app.put('/api/admin/sites/:id', requireAdmin, (req, res) => {
    const idx = db.sites.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Site not found' });
      return;
    }
    const existing = db.sites[idx];
    const body = req.body || {};
    const url = body.url !== undefined ? sanitizeText(body.url, 500) : existing.url;
    if (!isSafeHttpUrl(url)) {
      res.status(400).json({ error: 'Valid http(s) URL is required.' });
      return;
    }
    const rawBackups = Array.isArray(body.backupUrls) ? body.backupUrls : existing.backupUrls || [];
    const backupUrls = rawBackups
      .map((u: unknown) => sanitizeText(u, 500))
      .filter((u: string) => isSafeHttpUrl(u))
      .slice(0, 6);
    const rawTags = Array.isArray(body.tags)
      ? body.tags
      : typeof body.tags === 'string'
        ? body.tags.split(',')
        : existing.tags;
    const tags = rawTags
      .map((t: unknown) => sanitizeText(t, 24))
      .filter(Boolean)
      .slice(0, 6);

    const updated: BdixSite = {
      ...existing,
      name: body.name !== undefined ? sanitizeText(body.name, 72) || existing.name : existing.name,
      url,
      backupUrls,
      category: VALID_SITE_CATEGORIES.has(body.category) ? body.category : existing.category,
      isp: body.isp !== undefined ? sanitizeText(body.isp, 48) : existing.isp,
      isPrimary: body.isPrimary !== undefined ? Boolean(body.isPrimary) : existing.isPrimary,
      supportsEmbed: body.supportsEmbed !== undefined ? Boolean(body.supportsEmbed) : existing.supportsEmbed,
      isBdixOnly: body.isBdixOnly !== undefined ? Boolean(body.isBdixOnly) : existing.isBdixOnly,
      description: body.description !== undefined ? sanitizeText(body.description, 260) : existing.description,
      tags,
      logoUrl:
        body.logoUrl !== undefined
          ? isSafeHttpUrl(sanitizeText(body.logoUrl, 500))
            ? sanitizeText(body.logoUrl, 500)
            : undefined
          : existing.logoUrl,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
    };

    db.sites[idx] = updated;
    saveDatabase(db);
    res.json({ site: updated });
  });

  app.put('/api/admin/sites/reorder', requireAdmin, (req, res) => {
    const orderedIds: string[] = Array.isArray(req.body?.orderedIds)
      ? req.body.orderedIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    if (orderedIds.length === 0) {
      res.status(400).json({ error: 'orderedIds array is required.' });
      return;
    }
    const orderMap = new Map<string, number>();
    orderedIds.forEach((id: string, i: number) => orderMap.set(id, i + 1));
    let tail = orderedIds.length + 1;
    db.sites = db.sites
      .map((s) => ({
        ...s,
        order: orderMap.get(s.id) ?? tail++,
      }))
      .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999));
    saveDatabase(db);
    res.json({ sites: db.sites });
  });

  app.delete('/api/admin/sites/:id', requireAdmin, (req, res) => {
    const before = db.sites.length;
    db.sites = db.sites.filter((s) => s.id !== req.params.id);
    if (db.sites.length === before) {
      res.status(404).json({ error: 'Site not found' });
      return;
    }
    saveDatabase(db);
    res.json({ ok: true });
  });

  // Bulk M3U import (either raw text paste or safe public URL fetch)
  app.post('/api/admin/import-m3u', requireAdmin, async (req, res) => {
    const rawText = typeof req.body?.m3uText === 'string' ? req.body.m3uText : '';
    const sourceUrl = typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl.trim() : '';
    const sourceLabel = sanitizeText(req.body?.sourceLabel, 40) || 'M3U Import';

    let content = rawText;
    if (!content && sourceUrl) {
      let parsed: URL;
      try {
        parsed = new URL(sourceUrl);
      } catch {
        res.status(400).json({ error: 'Invalid playlist URL.' });
        return;
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        res.status(400).json({ error: 'Only http(s) playlist URLs are allowed.' });
        return;
      }
      if (isPrivateOrLocalHostname(parsed.hostname)) {
        res.status(400).json({ error: 'Private or local network URLs cannot be fetched from the server. Paste the M3U text directly instead.' });
        return;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const resp = await fetch(parsed.toString(), { signal: controller.signal });
        if (!resp.ok) {
          res.status(502).json({ error: `Could not fetch playlist (HTTP ${resp.status}).` });
          return;
        }
        content = (await resp.text()).slice(0, 600_000);
      } catch {
        res.status(502).json({ error: 'Timed out or failed fetching remote playlist.' });
        return;
      } finally {
        clearTimeout(timer);
      }
    }

    if (!content.trim()) {
      res.status(400).json({ error: 'Provide either a playlist URL or raw M3U content.' });
      return;
    }

    const imported = parseM3uPlaylist(content, sourceLabel);
    if (imported.length === 0) {
      res.status(400).json({ error: 'No valid http(s) streams found in that playlist.' });
      return;
    }

    const playlistId = `pl-${crypto.randomBytes(5).toString('hex')}`;
    const existingUrls = new Set(db.channels.map((c) => c.streamUrl));
    let nextNum = db.channels.reduce((max, c) => Math.max(max, c.number), 0) + 1;
    let added = 0;

    for (const item of imported) {
      if (existingUrls.has(item.streamUrl)) continue;
      existingUrls.add(item.streamUrl);
      db.channels.push({
        ...item,
        id: `ch-${crypto.randomBytes(6).toString('hex')}`,
        number: nextNum++,
        order: db.channels.length + 1,
        playlistId,
      });
      added++;
    }

    if (added > 0) {
      db.playlists = db.playlists || [];
      db.playlists.unshift({
        id: playlistId,
        name: sourceLabel,
        kind: rawText.trim() ? 'upload' : 'url',
        url: !rawText.trim() && isSafeHttpUrl(sourceUrl) ? sourceUrl : undefined,
        channelCount: added,
        enabled: true,
        lastSyncedAt: new Date().toISOString(),
      });
    }

    saveDatabase(db);
    res.json({ added, totalParsed: imported.length, channels: db.channels, playlists: db.playlists });
  });

  // Upload M3U / M3U8 file directly from Admin Panel with playlist tracking
  app.post('/api/admin/upload-m3u', requireAdmin, (req, res) => {
    const rawText = typeof req.body?.m3uText === 'string' ? req.body.m3uText : '';
    const fileName = sanitizeText(req.body?.fileName, 96) || 'playlist.m3u';
    const sourceLabel = sanitizeText(req.body?.sourceLabel, 48) || fileName.replace(/\.(m3u8?|txt)$/i, '') || 'Uploaded M3U';
    const replacePrevious = Boolean(req.body?.replacePrevious);

    if (!rawText.trim()) {
      res.status(400).json({ error: 'Uploaded file is empty.' });
      return;
    }

    const imported = parseM3uPlaylist(rawText.slice(0, 2_500_000), sourceLabel);
    if (imported.length === 0) {
      res.status(400).json({ error: 'No valid http(s) stream URLs found inside that M3U file.' });
      return;
    }

    db.playlists = db.playlists || [];
    let playlist = db.playlists.find(
      (p) => p.name.toLowerCase() === sourceLabel.toLowerCase() && p.kind === 'upload'
    );

    if (playlist && replacePrevious) {
      db.channels = db.channels.filter((c) => c.playlistId !== playlist!.id);
    }

    const playlistId = playlist?.id || `pl-${crypto.randomBytes(5).toString('hex')}`;
    const existingUrls = new Set(db.channels.map((c) => c.streamUrl));
    let nextNum = db.channels.reduce((max, c) => Math.max(max, c.number), 0) + 1;
    let added = 0;

    for (const item of imported) {
      if (existingUrls.has(item.streamUrl)) continue;
      existingUrls.add(item.streamUrl);
      db.channels.push({
        ...item,
        id: `ch-${crypto.randomBytes(6).toString('hex')}`,
        number: nextNum++,
        order: db.channels.length + 1,
        playlistId,
      });
      added++;
    }

    const totalForPlaylist = db.channels.filter((c) => c.playlistId === playlistId).length;
    if (playlist) {
      playlist.fileName = fileName;
      playlist.channelCount = totalForPlaylist;
      playlist.enabled = true;
      playlist.lastSyncedAt = new Date().toISOString();
    } else {
      playlist = {
        id: playlistId,
        name: sourceLabel,
        kind: 'upload',
        fileName,
        channelCount: totalForPlaylist,
        enabled: true,
        lastSyncedAt: new Date().toISOString(),
      };
      db.playlists.unshift(playlist);
    }

    saveDatabase(db);
    res.json({
      playlist,
      added,
      totalParsed: imported.length,
      playlists: db.playlists,
    });
  });

  // Manage uploaded/synced playlists (toggle ON/OFF or delete)
  app.get('/api/admin/playlists', requireAdmin, (_req, res) => {
    const playlists = (db.playlists || []).map((p) => ({
      ...p,
      channelCount: db.channels.filter((c) => c.playlistId === p.id).length,
    }));
    res.json({ playlists });
  });

  app.put('/api/admin/playlists/:id', requireAdmin, (req, res) => {
    db.playlists = db.playlists || [];
    const idx = db.playlists.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Playlist not found.' });
      return;
    }
    const existing = db.playlists[idx];
    const nextEnabled =
      req.body?.enabled !== undefined ? Boolean(req.body.enabled) : existing.enabled;
    const nextName =
      req.body?.name !== undefined ? sanitizeText(req.body.name, 48) || existing.name : existing.name;

    db.playlists[idx] = {
      ...existing,
      name: nextName,
      enabled: nextEnabled,
    };

    if (req.body?.enabled !== undefined) {
      db.channels = db.channels.map((ch) =>
        ch.playlistId === existing.id ? { ...ch, isActive: nextEnabled } : ch
      );
    }

    saveDatabase(db);
    res.json({ playlist: db.playlists[idx], playlists: db.playlists });
  });

  app.delete('/api/admin/playlists/:id', requireAdmin, (req, res) => {
    db.playlists = db.playlists || [];
    const target = db.playlists.find((p) => p.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Playlist not found.' });
      return;
    }
    const removeChannels = req.query.keepChannels !== 'true';
    db.playlists = db.playlists.filter((p) => p.id !== target.id);
    if (removeChannels) {
      db.channels = db.channels.filter((ch) => ch.playlistId !== target.id);
    } else {
      db.channels = db.channels.map((ch) =>
        ch.playlistId === target.id ? { ...ch, playlistId: undefined } : ch
      );
    }
    saveDatabase(db);
    res.json({ ok: true, playlists: db.playlists });
  });

  // Bulk save channels extracted client-side from user's APK / JSON / M3U file
  app.post('/api/admin/channels-bulk', requireAdmin, (req, res) => {
    const items = Array.isArray(req.body?.channels) ? req.body.channels.slice(0, 300) : [];
    if (items.length === 0) {
      res.status(400).json({ error: 'No channels provided.' });
      return;
    }

    const existingUrls = new Set(db.channels.map((c) => c.streamUrl));
    let nextNum = db.channels.reduce((max, c) => Math.max(max, c.number), 0) + 1;
    let added = 0;

    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const streamUrl = sanitizeText(raw.streamUrl, 500);
      const name = sanitizeText(raw.name, 64);
      if (!name || !isSafeHttpUrl(streamUrl) || existingUrls.has(streamUrl)) continue;
      existingUrls.add(streamUrl);
      const category: ChannelCategory = VALID_CHANNEL_CATEGORIES.has(raw.category)
        ? raw.category
        : 'Bangla';
      const kind: StreamKind = VALID_STREAM_KINDS.has(raw.kind) ? raw.kind : 'hls';
      db.channels.push({
        id: `ch-${crypto.randomBytes(6).toString('hex')}`,
        number: nextNum++,
        name,
        category,
        streamUrl,
        kind,
        quality: 'HD',
        language: category === 'International' ? 'Multi' : 'Bangla',
        sourceName: sanitizeText(raw.sourceName, 40) || 'Local APK',
        isActive: true,
        logoText: name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'TV',
        accentHex: '#F97316',
        description: `Imported from ${sanitizeText(raw.sourceName, 40) || 'Local APK'}.`,
        order: db.channels.length + 1,
      });
      added++;
    }

    saveDatabase(db);
    res.json({ added, total: db.channels.length });
  });

  // Helper to sync live TV channels from STC Panel REST API (OXOO/OVOO v130 format discovered in STC_Phone.apk)
  async function syncFromStcPanel(): Promise<{ added: number; fetched: number; error?: string }> {
    const baseUrl = (process.env.STC_PANEL_API_URL || 'https://panel.stctvbd.com/rest-api')
      .trim()
      .replace(/\/+$/, '');
    const apiKey = (process.env.STC_PANEL_API_KEY || '').trim();
    if (!apiKey) {
      return {
        added: 0,
        fetched: 0,
        error: 'STC_PANEL_API_KEY is not set in server .env / Secrets.',
      };
    }
    if (!isSafeHttpUrl(baseUrl)) {
      return { added: 0, fetched: 0, error: 'Invalid STC_PANEL_API_URL.' };
    }

    const endpoints = [
      `${baseUrl}/v130/all_tv_channel_by_category`,
      `${baseUrl}/v100/all_tv_channel_by_category`,
      `${baseUrl}/v130/all_tv_channel`,
    ];

    let payload: unknown = null;
    let lastStatus = 0;

    for (const ep of endpoints) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const resp = await fetch(ep, {
          headers: {
            'API-KEY': apiKey,
            Accept: 'application/json',
            'User-Agent': 'FanTa/1.0',
          },
          signal: controller.signal,
        });
        lastStatus = resp.status;
        if (!resp.ok) continue;
        const json = await resp.json();
        if (json && (Array.isArray(json) || typeof json === 'object')) {
          payload = json;
          break;
        }
      } catch {
        // Try next version path
      } finally {
        clearTimeout(timer);
      }
    }

    if (!payload) {
      return {
        added: 0,
        fetched: 0,
        error: `Could not fetch channels from panel.stctvbd.com (last HTTP ${lastStatus || 'timeout'}). Verify STC_PANEL_API_KEY.`,
      };
    }

    const discovered: Array<{ name: string; streamUrl: string; category: string; kind: StreamKind }> = [];
    const seen = new Set<string>();

    const walkChannel = (node: unknown, groupTitle = '') => {
      if (Array.isArray(node)) {
        for (const item of node) walkChannel(item, groupTitle);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      const nextGroup =
        typeof obj.title === 'string' && Array.isArray(obj.channels)
          ? obj.title
          : typeof obj.live_tv_category === 'string'
            ? obj.live_tv_category
            : groupTitle;

      const rawStream = obj.stream_url || obj.streamUrl || obj.url;
      const rawName = obj.tv_name || obj.name || obj.title;
      if (typeof rawStream === 'string' && isSafeHttpUrl(rawStream) && typeof rawName === 'string' && rawName.trim()) {
        const url = rawStream.trim();
        if (!seen.has(url)) {
          seen.add(url);
          const streamFrom = String(obj.stream_from || '').toLowerCase();
          const kind: StreamKind =
            streamFrom === 'embed' || streamFrom === 'youtube' || streamFrom === 'webview'
              ? 'embed'
              : /\.(mp4|mkv|webm)(\?|$)/i.test(url)
                ? 'video'
                : 'hls';
          discovered.push({
            name: sanitizeText(rawName, 64),
            streamUrl: url,
            category: guessChannelCategory(nextGroup, rawName),
            kind,
          });
        }
      }
      if (Array.isArray(obj.channels)) walkChannel(obj.channels, nextGroup);
      if (Array.isArray(obj.all_tv_channel)) walkChannel(obj.all_tv_channel, nextGroup);
      if (Array.isArray(obj.featured_tv_channel)) walkChannel(obj.featured_tv_channel, nextGroup);
    };

    walkChannel(payload);

    if (discovered.length === 0) {
      return { added: 0, fetched: 0, error: 'Connected to STC Panel, but no valid stream URLs were returned.' };
    }

    const existingUrls = new Set(db.channels.map((c) => c.streamUrl));
    let nextNum = db.channels.reduce((max, c) => Math.max(max, c.number), 0) + 1;
    let added = 0;

    for (const item of discovered) {
      if (existingUrls.has(item.streamUrl)) continue;
      existingUrls.add(item.streamUrl);
      db.channels.push({
        id: `ch-stc-${crypto.createHash('md5').update(item.streamUrl).digest('hex').slice(0, 8)}`,
        number: nextNum++,
        name: item.name,
        category: VALID_CHANNEL_CATEGORIES.has(item.category as ChannelCategory)
          ? (item.category as ChannelCategory)
          : 'Bangla',
        streamUrl: item.streamUrl,
        kind: item.kind,
        quality: 'HD',
        language: 'Bangla',
        sourceName: 'panel.stctvbd.com',
        isPrimary: true,
        isActive: true,
        logoText: item.name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'STC',
        accentHex: '#F97316',
        description: 'Synced directly from your STC TV BD panel API.',
        order: db.channels.length + 1,
      });
      added++;
    }

    if (added > 0) saveDatabase(db);
    return { added, fetched: discovered.length };
  }

  app.get('/api/admin/stc-panel-status', requireAdmin, (_req, res) => {
    res.json({
      panelUrl: process.env.STC_PANEL_API_URL || 'https://panel.stctvbd.com/rest-api',
      keyConfigured: Boolean((process.env.STC_PANEL_API_KEY || '').trim()),
    });
  });

  app.post('/api/admin/sync-stc-panel', requireAdmin, async (_req, res) => {
    const result = await syncFromStcPanel();
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  // Admin APK & GitHub Release config
  app.put('/api/admin/apk-release', requireAdmin, (req, res) => {
    const body = req.body || {};
    const apkUrl = body.apkDownloadUrl !== undefined ? sanitizeText(body.apkDownloadUrl, 500) : db.apkRelease.apkDownloadUrl;
    const tvApkUrl = body.tvApkDownloadUrl !== undefined ? sanitizeText(body.tvApkDownloadUrl, 500) : db.apkRelease.tvApkDownloadUrl;
    const repoUrl = body.githubRepoUrl !== undefined ? sanitizeText(body.githubRepoUrl, 500) : db.apkRelease.githubRepoUrl;
    const refFolderUrl =
      body.referenceApkFolderUrl !== undefined
        ? sanitizeText(body.referenceApkFolderUrl, 500)
        : db.apkRelease.referenceApkFolderUrl;

    if (
      (apkUrl && !isSafeHttpUrl(apkUrl)) ||
      (tvApkUrl && !isSafeHttpUrl(tvApkUrl)) ||
      (repoUrl && !isSafeHttpUrl(repoUrl)) ||
      (refFolderUrl && !isSafeHttpUrl(refFolderUrl))
    ) {
      res.status(400).json({ error: 'URLs must start with http:// or https://.' });
      return;
    }

    const updated: ApkReleaseConfig = {
      appName: sanitizeText(body.appName, 48) || db.apkRelease.appName,
      versionName: sanitizeText(body.versionName, 24) || db.apkRelease.versionName,
      versionCode: Number.isFinite(Number(body.versionCode)) ? Math.max(1, Math.floor(Number(body.versionCode))) : db.apkRelease.versionCode,
      minAndroid: sanitizeText(body.minAndroid, 64) || db.apkRelease.minAndroid,
      githubRepoUrl: repoUrl,
      apkDownloadUrl: apkUrl,
      tvApkDownloadUrl: tvApkUrl,
      referenceApkFolderUrl: refFolderUrl,
      changelog: sanitizeText(body.changelog, 1200),
      supportsLeanbackTv: body.supportsLeanbackTv !== false,
      updatedAt: new Date().toISOString(),
    };

    db.apkRelease = updated;
    saveDatabase(db);
    res.json({ apkRelease: updated });
  });

  // Admin App Settings & Full Customization (features, drag-drop sections, branding)
  app.put('/api/admin/settings', requireAdmin, (req, res) => {
    const body = req.body || {};
    const m3uUrl = body.m3uAutoSyncUrl !== undefined ? sanitizeText(body.m3uAutoSyncUrl, 500) : db.settings.m3uAutoSyncUrl;
    if (m3uUrl && !isSafeHttpUrl(m3uUrl)) {
      res.status(400).json({ error: 'Sync URL must start with http:// or https://.' });
      return;
    }

    let nextFeatures: FeatureFlags = {
      ...DEFAULT_FEATURES,
      ...(db.settings.features || {}),
    };
    if (body.features && typeof body.features === 'object') {
      const incoming = body.features as Partial<Record<keyof FeatureFlags, unknown>>;
      nextFeatures = {
        showTvModeButton: incoming.showTvModeButton !== undefined ? Boolean(incoming.showTvModeButton) : nextFeatures.showTvModeButton,
        showQuickSwitchRail: incoming.showQuickSwitchRail !== undefined ? Boolean(incoming.showQuickSwitchRail) : nextFeatures.showQuickSwitchRail,
        showServerShowcase: incoming.showServerShowcase !== undefined ? Boolean(incoming.showServerShowcase) : nextFeatures.showServerShowcase,
        showSpotlights: incoming.showSpotlights !== undefined ? Boolean(incoming.showSpotlights) : nextFeatures.showSpotlights,
        showFtpTab: incoming.showFtpTab !== undefined ? Boolean(incoming.showFtpTab) : nextFeatures.showFtpTab,
        showDownloadsTab: incoming.showDownloadsTab !== undefined ? Boolean(incoming.showDownloadsTab) : nextFeatures.showDownloadsTab,
        showSearchBar: incoming.showSearchBar !== undefined ? Boolean(incoming.showSearchBar) : nextFeatures.showSearchBar,
        showNetworkScanner: incoming.showNetworkScanner !== undefined ? Boolean(incoming.showNetworkScanner) : nextFeatures.showNetworkScanner,
        showMiniPlayer: incoming.showMiniPlayer !== undefined ? Boolean(incoming.showMiniPlayer) : nextFeatures.showMiniPlayer,
        showFooter: incoming.showFooter !== undefined ? Boolean(incoming.showFooter) : nextFeatures.showFooter,
        showAnnouncement: incoming.showAnnouncement !== undefined ? Boolean(incoming.showAnnouncement) : nextFeatures.showAnnouncement,
      };
    }

    let nextSections: HomeSectionConfig[] = Array.isArray(db.settings.homeSections)
      ? db.settings.homeSections
      : DEFAULT_HOME_SECTIONS.map((s) => ({ ...s }));
    if (Array.isArray(body.homeSections)) {
      const sanitized: HomeSectionConfig[] = [];
      const seenIds = new Set<string>();
      for (let i = 0; i < Math.min(body.homeSections.length, 30); i++) {
        const raw = body.homeSections[i];
        if (!raw || typeof raw !== 'object') continue;
        const type: HomeSectionType = VALID_SECTION_TYPES.has(raw.type) ? raw.type : 'custom';
        const rawId = sanitizeText(raw.id, 48).replace(/[^a-zA-Z0-9_-]/g, '');
        const id = rawId && !seenIds.has(rawId) ? rawId : `sec-${crypto.randomBytes(4).toString('hex')}`;
        seenIds.add(id);
        const actionUrl = sanitizeText(raw.customActionUrl, 500);
        sanitized.push({
          id,
          type,
          title: sanitizeText(raw.title, 80) || 'Section',
          subtitle: sanitizeText(raw.subtitle, 220) || undefined,
          enabled: raw.enabled !== false,
          order: i,
          customBody: type === 'custom' ? sanitizeText(raw.customBody, 600) || undefined : undefined,
          customActionLabel: type === 'custom' ? sanitizeText(raw.customActionLabel, 40) || undefined : undefined,
          customActionUrl: type === 'custom' && actionUrl && isSafeHttpUrl(actionUrl) ? actionUrl : undefined,
          customAccentHex: type === 'custom' ? sanitizeHexColor(raw.customAccentHex, '#F97316') : undefined,
        });
      }
      if (sanitized.length > 0) nextSections = sanitized;
    }

    const updated: AppSettings = {
      primaryPortalName: sanitizeText(body.primaryPortalName, 64) || db.settings.primaryPortalName,
      autoSortReachable: body.autoSortReachable !== undefined ? Boolean(body.autoSortReachable) : db.settings.autoSortReachable,
      autoCheckOnLaunch: body.autoCheckOnLaunch !== undefined ? Boolean(body.autoCheckOnLaunch) : db.settings.autoCheckOnLaunch,
      defaultPlayerZoom: ['fit', 'cover', 'zoom125', 'zoom150'].includes(body.defaultPlayerZoom)
        ? body.defaultPlayerZoom
        : db.settings.defaultPlayerZoom,
      m3uAutoSyncUrl: m3uUrl,
      appTagline:
        body.appTagline !== undefined ? sanitizeText(body.appTagline, 220) : db.settings.appTagline,
      announcementText:
        body.announcementText !== undefined
          ? sanitizeText(body.announcementText, 220)
          : db.settings.announcementText,
      accentColor:
        body.accentColor !== undefined
          ? sanitizeHexColor(body.accentColor, db.settings.accentColor || '#F97316')
          : db.settings.accentColor || '#F97316',
      features: nextFeatures,
      homeSections: nextSections,
    };
    db.settings = updated;
    saveDatabase(db);
    res.json({ settings: updated });
  });

  // Reset seed database
  app.post('/api/admin/reset-seed', requireAdmin, (_req, res) => {
    const keepAuth = db.adminAuth;
    db = JSON.parse(JSON.stringify(INITIAL_DATABASE));
    db.adminAuth = keepAuth;
    saveDatabase(db);
    res.json(stripSecrets(db));
  });

  // Mount Vite middleware in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    // Vite 8's /@vite/client still attempts a WebSocket connection on port 24678
    // even when hmr: false and ws: false. Swap its WebSocket transport calls for
    // no-ops while letting transport.connect resolve so plugins like
    // vite-plugin-pwa never throw "WebSocket closed without opened." or
    // "SendBeforeConnectError: send was called before connect".
    app.get('/@vite/client', async (req, res, next) => {
      try {
        const result = await vite.transformRequest(req.originalUrl || '/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'let wsTransport = createWebSocketModuleRunnerTransport({',
            'let wsTransport = { async connect() {}, async disconnect() {}, send() {} }; void ({',
          )
          .replaceAll(
            'await wsTransport.connect(handlers);',
            'return;',
          )
          .replaceAll(
            'await wsTransport.disconnect();',
            'return;',
          )
          .replaceAll(
            'wsTransport.send(data);',
            'return;',
          );
        res
          .status(200)
          .set('Content-Type', 'application/javascript; charset=utf-8')
          .set('Cache-Control', 'no-store')
          .send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.resolve(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.use((_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FanTa server running on http://localhost:${PORT}`);
    setTimeout(() => {
      void refreshLiveCatalog(true);
    }, 1000);
    setTimeout(() => {
      void refreshServerReachability().then(() => refreshTvSnapshotsInBackground());
    }, 1500);
    setTimeout(() => {
      void syncAllLogosAndIcons(false);
    }, 3500);
    if ((process.env.STC_PANEL_API_KEY || '').trim()) {
      setTimeout(() => {
        void syncFromStcPanel();
      }, 4000);
    }
  });

  // Realtime background channel health monitor every 45 seconds (pushes delayed/offline channels down automatically)
  setInterval(() => {
    void refreshServerReachability().then(() => refreshTvSnapshotsInBackground());
  }, 45 * 1000);

  // Optional automatic periodic public M3U & STC Panel refresh (every 6 hours)
  const AUTO_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
  setInterval(async () => {
    if ((process.env.STC_PANEL_API_KEY || '').trim()) {
      void syncFromStcPanel();
    }
    const syncUrl = db.settings.m3uAutoSyncUrl?.trim();
    if (!syncUrl || !isSafeHttpUrl(syncUrl)) return;
    try {
      const parsed = new URL(syncUrl);
      if (isPrivateOrLocalHostname(parsed.hostname)) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const resp = await fetch(parsed.toString(), { signal: controller.signal });
        if (!resp.ok) return;
        const text = (await resp.text()).slice(0, 600_000);
        const imported = parseM3uPlaylist(text, 'Auto Sync');
        const existingUrls = new Set(db.channels.map((c) => c.streamUrl));
        let nextNum = db.channels.reduce((max, c) => Math.max(max, c.number), 0) + 1;
        let added = 0;
        for (const item of imported) {
          if (existingUrls.has(item.streamUrl)) continue;
          existingUrls.add(item.streamUrl);
          db.channels.push({
            ...item,
            id: `ch-${crypto.randomBytes(6).toString('hex')}`,
            number: nextNum++,
            order: db.channels.length + 1,
          });
          added++;
        }
        if (added > 0) saveDatabase(db);
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Quietly retry on next cycle
    }
  }, AUTO_SYNC_INTERVAL_MS);
}

startServer().catch((err) => {
  console.error('Failed to start FanTa server:', err);
  process.exit(1);
});

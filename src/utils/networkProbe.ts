import type { BdixSite, ReachabilityResult, TVChannel } from '../types.ts';

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isPrivateOrBdixIp(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return /^(10\.|12\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|103\.106\.)/.test(host);
  } catch {
    return false;
  }
}

export function getHostnameLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * Probes a single URL directly from the user's current device/ISP network.
 * Because BDIX servers are reachable only from local Bangladeshi ISP peering,
 * browser-side probing accurately detects which FTP/TV sites work right now!
 */
export async function probeUrlFromBrowser(url: string, timeoutMs = 3000): Promise<ReachabilityResult> {
  if (!isSafeHttpUrl(url)) {
    return { status: 'unreachable', checkedAt: Date.now(), source: 'browser' };
  }
  const now = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  const start = now();
  const hasAbort = typeof AbortController !== 'undefined';
  const controller = hasAbort ? new AbortController() : null;
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    if (controller) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
    }
  }, timeoutMs);

  try {
    const fetchOpts: RequestInit = {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
    };
    if (controller) fetchOpts.signal = controller.signal;
    await fetch(url, fetchOpts);
    if (timedOut) {
      return { status: 'unreachable', checkedAt: Date.now(), source: 'browser' };
    }
    const latencyMs = Math.max(1, Math.round(now() - start));
    return {
      status: latencyMs > 1200 ? 'slow' : 'working',
      latencyMs,
      checkedAt: Date.now(),
      source: 'browser',
    };
  } catch {
    return {
      status: 'unreachable',
      checkedAt: Date.now(),
      source: 'browser',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function runSmartNetworkScan(
  urls: string[],
  onProgress: (url: string, result: ReachabilityResult) => void
): Promise<void> {
  const uniqueUrls = Array.from(new Set(urls.filter(isSafeHttpUrl)));
  const byOrigin = new Map<string, string[]>();
  for (const u of uniqueUrls) {
    try {
      const origin = new URL(u).origin;
      const list = byOrigin.get(origin) || [];
      list.push(u);
      byOrigin.set(origin, list);
    } catch {
      // ignore invalid
    }
  }

  const originGroups = Array.from(byOrigin.values());
  const samplePublicUrls = originGroups
    .map((group) => group[0])
    .filter((u) => !isPrivateOrBdixIp(u));

  // Mark all as checking immediately
  for (const u of uniqueUrls) {
    onProgress(u, { status: 'checking', checkedAt: Date.now() });
  }

  // Kick off server-side probe for public origins in parallel as a CORS/mixed-content helper
  const serverPromise =
    samplePublicUrls.length > 0
      ? fetch('/api/check-public-urls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls: samplePublicUrls.slice(0, 30) }),
        })
          .then((r) => (r.ok ? r.json() : { results: {} }))
          .catch(() => ({ results: {} }))
      : Promise.resolve({ results: {} });

  const serverDataPromise = serverPromise as Promise<{
    results: Record<string, { status: 'working' | 'slow' | 'unreachable'; latencyMs?: number }>;
  }>;

  // Probe ONE sample URL per origin in gentle batches of 4 so playback & thumbnails never stall
  const batchSize = 4;
  for (let i = 0; i < originGroups.length; i += batchSize) {
    const batch = originGroups.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (group) => {
        const sampleUrl = group[0];
        const res = await probeUrlFromBrowser(sampleUrl, isPrivateOrBdixIp(sampleUrl) ? 2000 : 2800);
        let finalRes = res;
        if (res.status !== 'working' && res.status !== 'slow') {
          const serverData = await serverDataPromise;
          const serverHit = serverData?.results?.[sampleUrl];
          if (serverHit && (serverHit.status === 'working' || serverHit.status === 'slow')) {
            finalRes = {
              status: serverHit.status,
              latencyMs: serverHit.latencyMs,
              checkedAt: Date.now(),
              source: 'server',
            };
          }
        }
        for (const u of group) {
          onProgress(u, finalRes);
        }
      })
    );
  }
}

function statusRank(r?: ReachabilityResult): number {
  if (!r) return 3;
  switch (r.status) {
    case 'working':
      return r.healthyLongtime ? 0 : 1;
    case 'slow':
      return 2;
    case 'checking':
    case 'unknown':
      return 3;
    case 'unreachable':
      return 4;
    default:
      return 3;
  }
}

function isStcChannel(ch: TVChannel): boolean {
  const src = (ch.sourceName || '').toLowerCase();
  const url = (ch.streamUrl || '').toLowerCase();
  return ch.id.startsWith('ch-stc-') || src.includes('stc') || url.includes('stctvbd.com');
}

export function sortChannelsSmart(
  channels: TVChannel[],
  reachability: Record<string, ReachabilityResult>,
  autoSortReachable: boolean
): TVChannel[] {
  return [...channels].sort((a, b) => {
    if (autoSortReachable) {
      const rA = reachability[a.streamUrl];
      const rB = reachability[b.streamUrl];
      const ra = statusRank(rA);
      const rb = statusRank(rB);
      if (ra !== rb) return ra - rb;
      // Admin-featured and pinned channels lead within each health tier
      if (Boolean(a.isFeatured) !== Boolean(b.isFeatured)) return a.isFeatured ? -1 : 1;
      if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
      // Always keep user's primary STC Flussonic (stctvbd.com) channels ahead of external backups
      const stcA = isStcChannel(a);
      const stcB = isStcChannel(b);
      if (stcA !== stcB) return stcA ? -1 : 1;
      // Respect explicit admin drag-and-drop priority order when set
      const oa = a.order;
      const ob = b.order;
      if (oa !== undefined && ob !== undefined && oa !== ob) return oa - ob;
      // Otherwise higher uptime first, then lowest real segment latency
      const ua = rA?.uptimePct ?? 0;
      const ub = rB?.uptimePct ?? 0;
      if (ra <= 1 && ua !== ub) return ub - ua;
      const la = rA?.latencyMs ?? 99999;
      const lb = rB?.latencyMs ?? 99999;
      if (ra <= 2 && la !== lb) return la - lb;
    } else {
      if (Boolean(a.isFeatured) !== Boolean(b.isFeatured)) return a.isFeatured ? -1 : 1;
      if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
      const oa = a.order;
      const ob = b.order;
      if (oa !== undefined && ob !== undefined && oa !== ob) return oa - ob;
      const stcA = isStcChannel(a);
      const stcB = isStcChannel(b);
      if (stcA !== stcB) return stcA ? -1 : 1;
    }
    return a.number - b.number;
  });
}

export function sortSitesSmart(
  sites: BdixSite[],
  reachability: Record<string, ReachabilityResult>,
  autoSortReachable: boolean
): BdixSite[] {
  return [...sites].sort((a, b) => {
    if (autoSortReachable) {
      const ra = statusRank(reachability[a.url]);
      const rb = statusRank(reachability[b.url]);
      if (ra !== rb) return ra - rb;
      if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
      const oa = a.order;
      const ob = b.order;
      if (oa !== undefined && ob !== undefined && oa !== ob) return oa - ob;
      const la = reachability[a.url]?.latencyMs ?? 99999;
      const lb = reachability[b.url]?.latencyMs ?? 99999;
      if (ra <= 1 && la !== lb) return la - lb;
    } else {
      if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
      const oa = a.order;
      const ob = b.order;
      if (oa !== undefined && ob !== undefined && oa !== ob) return oa - ob;
    }
    return (a.order ?? 999) - (b.order ?? 999);
  });
}

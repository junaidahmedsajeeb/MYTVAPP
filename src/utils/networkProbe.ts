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
  const start = performance.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    await fetch(url, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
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
  const publicUrls = uniqueUrls.filter((u) => !isPrivateOrBdixIp(u));

  // Mark all as checking immediately
  for (const u of uniqueUrls) {
    onProgress(u, { status: 'checking', checkedAt: Date.now() });
  }

  // Kick off server-side HEAD probe for public URLs in parallel as a CORS/mixed-content helper
  const serverPromise =
    publicUrls.length > 0
      ? fetch('/api/check-public-urls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls: publicUrls.slice(0, 30) }),
        })
          .then((r) => (r.ok ? r.json() : { results: {} }))
          .catch(() => ({ results: {} }))
      : Promise.resolve({ results: {} });

  // Run browser-side probes in gentle batches of 6 so mobile & TV WebViews stay silky smooth
  const serverDataPromise = serverPromise as Promise<{
    results: Record<string, { status: 'working' | 'slow' | 'unreachable'; latencyMs?: number }>;
  }>;

  const batchSize = 6;
  for (let i = 0; i < uniqueUrls.length; i += batchSize) {
    const batch = uniqueUrls.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (url) => {
        const res = await probeUrlFromBrowser(url, isPrivateOrBdixIp(url) ? 2200 : 3200);
        if (res.status === 'working' || res.status === 'slow') {
          onProgress(url, res);
          return;
        }
        // Fallback to server probe result for public non-BDIX URLs (e.g. mixed-content HTTPS->HTTP blocks)
        const serverData = await serverDataPromise;
        const serverHit = serverData?.results?.[url];
        if (serverHit && (serverHit.status === 'working' || serverHit.status === 'slow')) {
          onProgress(url, {
            status: serverHit.status,
            latencyMs: serverHit.latencyMs,
            checkedAt: Date.now(),
            source: 'server',
          });
        } else {
          onProgress(url, res);
        }
      })
    );
  }
}

function statusRank(r?: ReachabilityResult): number {
  if (!r) return 2;
  switch (r.status) {
    case 'working':
      return 0;
    case 'slow':
      return 1;
    case 'checking':
    case 'unknown':
      return 2;
    case 'unreachable':
      return 3;
    default:
      return 2;
  }
}

export function sortChannelsSmart(
  channels: TVChannel[],
  reachability: Record<string, ReachabilityResult>,
  autoSortReachable: boolean
): TVChannel[] {
  return [...channels].sort((a, b) => {
    if (autoSortReachable) {
      const ra = statusRank(reachability[a.streamUrl]);
      const rb = statusRank(reachability[b.streamUrl]);
      if (ra !== rb) return ra - rb;
      // Within working/slow, primary sources stay first, then lowest latency
      if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
      const la = reachability[a.streamUrl]?.latencyMs ?? 99999;
      const lb = reachability[b.streamUrl]?.latencyMs ?? 99999;
      if (ra <= 1 && la !== lb) return la - lb;
    } else if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) {
      return a.isPrimary ? -1 : 1;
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
      const la = reachability[a.url]?.latencyMs ?? 99999;
      const lb = reachability[b.url]?.latencyMs ?? 99999;
      if (ra <= 1 && la !== lb) return la - lb;
    } else if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) {
      return a.isPrimary ? -1 : 1;
    }
    return (a.order ?? 999) - (b.order ?? 999);
  });
}

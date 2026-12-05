interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
  staleUntilMs: number;
  cachedAtIso: string;
}

export interface CachedResult<T> {
  data: T;
  fromCache: boolean;
  staleFallback: boolean;
  cachedAtIso: string;
}

const MAX_CACHE_ENTRIES = 500;
const MAX_IP_BUCKETS = 1_000;

const memoryStore = new Map<string, CacheEntry<unknown>>();
const inflightStore = new Map<string, Promise<CachedResult<unknown>>>();

function pruneMemoryStore(now: number): void {
  if (memoryStore.size < MAX_CACHE_ENTRIES) return;
  for (const [k, v] of memoryStore.entries()) {
    if (now >= v.staleUntilMs) {
      memoryStore.delete(k);
    }
  }
  while (memoryStore.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = memoryStore.keys().next().value;
    if (oldestKey === undefined) break;
    memoryStore.delete(oldestKey);
  }
}

/**
 * Institutional server-side TTL + Stale-While-Revalidate + In-Flight Coalescing cache.
 * Protects CoinGecko Pro API monthly quota and shields external US equity feeds from HTTP 429 bans.
 */
export async function fetchWithCache<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  maxStaleMs: number = 30 * 60 * 1000,
  shouldCache?: (value: T) => boolean
): Promise<CachedResult<T>> {
  const now = Date.now();
  const existing = memoryStore.get(key) as CacheEntry<T> | undefined;

  if (existing && now < existing.expiresAtMs) {
    return {
      data: existing.value,
      fromCache: true,
      staleFallback: false,
      cachedAtIso: existing.cachedAtIso,
    };
  }

  const inflight = inflightStore.get(key) as Promise<CachedResult<T>> | undefined;
  if (inflight) {
    return inflight;
  }

  const promise = (async (): Promise<CachedResult<T>> => {
    try {
      const fresh = await fetcher();
      const completedNow = Date.now();
      const cachedAtIso = new Date(completedNow).toISOString();
      if (!shouldCache || shouldCache(fresh)) {
        pruneMemoryStore(completedNow);
        memoryStore.set(key, {
          value: fresh,
          expiresAtMs: completedNow + ttlMs,
          staleUntilMs: completedNow + ttlMs + maxStaleMs,
          cachedAtIso,
        });
      }
      return {
        data: fresh,
        fromCache: false,
        staleFallback: false,
        cachedAtIso,
      };
    } catch (err) {
      if (existing && Date.now() < existing.staleUntilMs) {
        return {
          data: existing.value,
          fromCache: true,
          staleFallback: true,
          cachedAtIso: existing.cachedAtIso,
        };
      }
      throw err;
    } finally {
      inflightStore.delete(key);
    }
  })();

  inflightStore.set(key, promise as Promise<CachedResult<unknown>>);
  return promise;
}

interface RateBucket {
  count: number;
  resetAtMs: number;
}

const ipBuckets = new Map<string, RateBucket>();

export function checkIpRateLimit(
  ip: string,
  maxRequestsPerMinute: number = 90
): { allowed: boolean; remaining: number; resetInSeconds: number } {
  const now = Date.now();
  const windowMs = 60_000;
  const bucket = ipBuckets.get(ip);

  if (!bucket || now >= bucket.resetAtMs) {
    if (ipBuckets.size >= MAX_IP_BUCKETS) {
      for (const [k, b] of ipBuckets.entries()) {
        if (now >= b.resetAtMs) ipBuckets.delete(k);
      }
      if (ipBuckets.size >= MAX_IP_BUCKETS) {
        const oldestIp = ipBuckets.keys().next().value;
        if (oldestIp !== undefined) ipBuckets.delete(oldestIp);
      }
    }
    ipBuckets.set(ip, { count: 1, resetAtMs: now + windowMs });
    return {
      allowed: true,
      remaining: maxRequestsPerMinute - 1,
      resetInSeconds: 60,
    };
  }

  if (bucket.count >= maxRequestsPerMinute) {
    return {
      allowed: false,
      remaining: 0,
      resetInSeconds: Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000)),
    };
  }

  bucket.count += 1;
  return {
    allowed: true,
    remaining: maxRequestsPerMinute - bucket.count,
    resetInSeconds: Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000)),
  };
}

export function clearCacheForTests(): void {
  memoryStore.clear();
  inflightStore.clear();
  ipBuckets.clear();
}

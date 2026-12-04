import { CachedResult, fetchWithCache } from './cache';

function getCoinGeckoConfig() {
  const apiKey = process.env.COINGECKO_PRO_API_KEY?.trim();
  const baseUrl = (
    process.env.COINGECKO_PRO_BASE_URL || 'https://pro-api.coingecko.com/api/v3'
  ).replace(/\/+$/, '');

  if (!apiKey || apiKey === 'your_coingecko_pro_api_key_here') {
    throw new Error(
      'Missing COINGECKO_PRO_API_KEY in server environment (.env.local).'
    );
  }
  return { apiKey, baseUrl };
}

async function cgFetchJson<T>(pathWithQuery: string, timeoutMs: number = 8000): Promise<T> {
  const { apiKey, baseUrl } = getCoinGeckoConfig();
  let lastErr: Error | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${baseUrl}${pathWithQuery}`, {
        method: 'GET',
        headers: {
          'x-cg-pro-api-key': apiKey,
          accept: 'application/json',
        },
        signal: controller.signal,
        cache: 'no-store',
      });

      if (!res.ok) {
        const statusErr = new Error(`CoinGecko Pro HTTP ${res.status} on ${pathWithQuery}`);
        if ((res.status === 429 || res.status >= 500) && attempt === 0) {
          lastErr = statusErr;
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
        throw statusErr;
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      throw lastErr;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastErr ?? new Error(`CoinGecko Pro request failed: ${pathWithQuery}`);
}

export interface CgMarketCoin {
  id: string;
  symbol: string;
  name: string;
  current_price: number | null;
  total_volume: number | null;
  price_change_percentage_24h: number | null;
  last_updated: string | null;
}

export async function getXStocksMarketSnapshot(
  coinIds: string[]
): Promise<CachedResult<CgMarketCoin[]>> {
  const joined = [...coinIds].sort().join(',');
  return fetchWithCache(
    `cg:markets:${joined}`,
    30_000,
    () =>
      cgFetchJson<CgMarketCoin[]>(
        `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(joined)}&per_page=50&page=1`
      )
  );
}

export interface GeckoMultiTokenEntry {
  id: string;
  attributes: {
    address: string;
    symbol: string;
    name: string;
    price_usd: string | null;
    total_reserve_in_usd: string | null;
    volume_usd?: {
      h24?: string | null;
    };
  };
  relationships?: {
    top_pools?: {
      data?: Array<{ id: string; type: string }>;
    };
  };
}

export interface GeckoMultiTokenResponse {
  data: GeckoMultiTokenEntry[];
}

export async function getSolanaOnchainMultiTokens(
  mints: string[]
): Promise<CachedResult<GeckoMultiTokenResponse>> {
  const key = mints.join(',');
  return fetchWithCache(
    `cg:onchain:multi:${key}`,
    30_000,
    () =>
      cgFetchJson<GeckoMultiTokenResponse>(
        `/onchain/networks/solana/tokens/multi/${encodeURIComponent(key)}?include=top_pools`
      )
  );
}

export interface CgDerivativeTicker {
  base: string;
  target: string;
  symbol: string;
  last: number;
  index: number | null;
  index_basis_percentage: number | null;
  funding_rate: number | null;
  open_interest_usd: number | null;
  bid_ask_spread: number | null;
  converted_volume?: { usd?: number };
  rwa_id?: string | null;
  last_traded?: number;
}

export interface CgDerivativeExchangeResponse {
  name: string;
  tickers: CgDerivativeTicker[];
}

export async function getDerivativesExchangeTickers(
  exchangeId: 'backpack-futures' | 'hyperliquid'
): Promise<CachedResult<CgDerivativeExchangeResponse>> {
  return fetchWithCache(
    `cg:deriv:${exchangeId}`,
    35_000,
    () =>
      cgFetchJson<CgDerivativeExchangeResponse>(
        `/derivatives/exchanges/${exchangeId}?include_tickers=all`,
        10_000
      )
  );
}

export interface CgRwaTicker {
  base: string;
  target: string;
  market?: {
    name?: string;
    identifier?: string;
  };
  converted_last?: {
    usd?: number;
  };
  converted_volume?: {
    usd?: number;
  };
  bid_ask_spread_percentage?: number | null;
  is_stale?: boolean;
  is_anomaly?: boolean;
  last_traded_at?: string | null;
}

export interface CgRwaTickersResponse {
  name?: string;
  tickers?: CgRwaTicker[];
}

export async function getRwaCrossVenueTickers(
  rwaId: string
): Promise<CachedResult<CgRwaTickersResponse>> {
  return fetchWithCache(
    `cg:rwa:tickers:${rwaId}`,
    45_000,
    () => cgFetchJson<CgRwaTickersResponse>(`/rwas/${encodeURIComponent(rwaId)}/tickers`)
  );
}

export interface GeckoPoolOhlcvResponse {
  data?: {
    attributes?: {
      ohlcv_list?: Array<[number, number, number, number, number, number]>;
    };
  };
}

export async function getSolanaPoolHourlyOhlcv(
  poolAddress: string
): Promise<CachedResult<GeckoPoolOhlcvResponse>> {
  const cleanPool = poolAddress.replace(/^solana_/, '');
  return fetchWithCache(
    `cg:onchain:ohlcv:hour:${cleanPool}`,
    60_000,
    () =>
      cgFetchJson<GeckoPoolOhlcvResponse>(
        `/onchain/networks/solana/pools/${encodeURIComponent(cleanPool)}/ohlcv/hour?limit=72&currency=usd`
      )
  );
}

export async function getSolSpotPriceUsd(): Promise<number> {
  try {
    const res = await fetchWithCache(
      'cg:simple:solana',
      60_000,
      () => cgFetchJson<{ solana?: { usd?: number } }>('/simple/price?ids=solana&vs_currencies=usd')
    );
    return res.data?.solana?.usd && res.data.solana.usd > 0 ? res.data.solana.usd : 65;
  } catch {
    return 65;
  }
}

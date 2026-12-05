import { classifyUsEquitySession } from '../math/parityEngine';
import {
  BenchmarkQuote,
  MarketSessionType,
  PerpVenueQuote,
  XStockAssetConfig,
} from '../types';
import { fetchWithCache } from './cache';
import { CgRwaTicker, getRwaCrossVenueTickers } from './coingecko';

interface CnbcRawQuote {
  symbol?: string;
  last?: string;
  last_time?: string;
  previous_day_closing?: string;
  ExtendedMktQuote?: {
    last?: string;
    last_time?: string;
    type?: string;
  };
}

interface CnbcBatchResponse {
  FormattedQuoteResult?: {
    FormattedQuote?: CnbcRawQuote | CnbcRawQuote[];
  };
}

function parseCleanPrice(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const cleaned = String(val).replace(/,/g, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function parseQuoteIsoTimestamp(
  raw: string | number | undefined | null,
  fallbackIso: string,
  options?: { dateOnlyCloseHourEt?: 16 | 20 }
): string {
  if (!raw) return fallbackIso;
  if (typeof raw === 'number') {
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? fallbackIso : d.toISOString();
  }
  const str = String(raw).trim();
  // If date-only YYYY-MM-DD, interpret as 16:00 ET regular close (or 20:00 ET extended-hours close for POST_MKT)
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const probeEdt = new Date(`${str}T20:00:00.000Z`);
    if (Number.isNaN(probeEdt.getTime())) return fallbackIso;
    const nyHour = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: '2-digit',
      hour12: false,
    }).format(probeEdt);
    const regCloseDate =
      nyHour === '16' ? probeEdt : new Date(`${str}T21:00:00.000Z`);
    if (Number.isNaN(regCloseDate.getTime())) return fallbackIso;
    const targetDate =
      options?.dateOnlyCloseHourEt === 20
        ? new Date(regCloseDate.getTime() + 4 * 3600_000)
        : regCloseDate;
    return targetDate.toISOString();
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? fallbackIso : parsed.toISOString();
}

export type WeekdayShort = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri';

export type UsTapeSessionLabel =
  | 'Pre-Mkt'
  | 'Ext-Hrs'
  | 'Reg-Live'
  | 'Reg-Close'
  | `${WeekdayShort} Ext-Hrs`
  | `${WeekdayShort} Close`;

export interface UsTapeSelectionResult {
  priceUsd: number;
  regularCloseUsd: number | null;
  quoteTimestampIso: string;
  sessionLabel: UsTapeSessionLabel;
}

interface NyCalendarParts {
  ymd: string;
  weekday: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';
  hour: number;
  minute: number;
  second: number;
  secondsOfDay: number;
}

const NY_PARTS_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function getNyCalendarParts(date: Date): NyCalendarParts {
  const parts = NY_PARTS_FORMATTER.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = get('year') || '1970';
  const month = get('month') || '01';
  const day = get('day') || '01';
  const rawWeekday = get('weekday');
  const weekday = (
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].includes(rawWeekday)
      ? rawWeekday
      : 'Fri'
  ) as NyCalendarParts['weekday'];
  const hourRaw = Number(get('hour') || 0);
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(get('minute') || 0);
  const second = Number(get('second') || 0);
  return {
    ymd: `${year}-${month}-${day}`,
    weekday,
    hour,
    minute,
    second,
    secondsOfDay: hour * 3600 + minute * 60 + second,
  };
}

function isNyTradingWeekday(
  weekday: NyCalendarParts['weekday']
): weekday is WeekdayShort {
  return weekday !== 'Sat' && weekday !== 'Sun';
}

function previousTradingWeekday(
  weekday: NyCalendarParts['weekday']
): WeekdayShort {
  switch (weekday) {
    case 'Tue':
      return 'Mon';
    case 'Wed':
      return 'Tue';
    case 'Thu':
      return 'Wed';
    case 'Fri':
      return 'Thu';
    case 'Mon':
    case 'Sat':
    case 'Sun':
    default:
      return 'Fri';
  }
}

function isValidNyExtendedTimestamp(params: {
  extType: string;
  rawExtTime: string | number | undefined | null;
  extTsIso: string;
  extTsMs: number;
  regTsMs: number;
  usSession: MarketSessionType;
  preMarketBeforeOpenCross: boolean;
  referenceNowMs: number;
  nowNy: NyCalendarParts;
}): boolean {
  const {
    extType,
    rawExtTime,
    extTsIso,
    extTsMs,
    regTsMs,
    usSession,
    preMarketBeforeOpenCross,
    referenceNowMs,
    nowNy,
  } = params;

  if (!rawExtTime || !Number.isFinite(extTsMs)) {
    return false;
  }

  const rawStr = typeof rawExtTime === 'string' ? rawExtTime.trim() : '';
  const isDateOnlyExt = /^\d{4}-\d{2}-\d{2}$/.test(rawStr);
  const extNy = getNyCalendarParts(new Date(extTsIso));
  const maxAgeMs = 6 * 24 * 3600 * 1000;

  if (extType === 'PRE_MKT') {
    // Reject all PRE_MKT quotes during weekend closure, after-hours/overnight, or date-only strings
    if (
      usSession === 'WEEKEND_CLOSED' ||
      usSession === 'AFTER_HOURS' ||
      isDateOnlyExt
    ) {
      return false;
    }
    if (!isNyTradingWeekday(extNy.weekday)) {
      return false;
    }
    // Valid US Pre-Market window: Mon–Fri 04:00:00 through 09:30:59 ET (up to 09:35:00 ET if primary opening auction is still uncrossed)
    const maxPreMktSeconds = preMarketBeforeOpenCross
      ? 9 * 3600 + 35 * 60
      : 9 * 3600 + 30 * 60 + 59;
    const inPreMktWindow =
      extNy.secondsOfDay >= 4 * 3600 &&
      extNy.secondsOfDay <= maxPreMktSeconds;
    if (!inPreMktWindow) {
      return false;
    }
    if (extNy.ymd !== nowNy.ymd || extTsMs > referenceNowMs + 5 * 60_000) {
      return false;
    }
    return extTsMs >= regTsMs;
  }

  if (extType === 'POST_MKT') {
    if (!isNyTradingWeekday(extNy.weekday)) {
      return false;
    }
    if (isDateOnlyExt) {
      // CNBC rolls valid prior-session after-hours quotes to date-only YYYY-MM-DD (e.g. Friday POST_MKT over the weekend)
      return (
        rawStr <= nowNy.ymd &&
        referenceNowMs - extTsMs <= maxAgeMs &&
        extTsMs >= regTsMs
      );
    }
    // Intraday timestamped POST_MKT: strictly Mon–Fri 16:00:00 through 20:05:00 ET
    const inPostMktWindow =
      extNy.secondsOfDay >= 16 * 3600 &&
      extNy.secondsOfDay <= 20 * 3600 + 5 * 60;
    if (!inPostMktWindow) {
      return false;
    }
    if (
      extTsMs > referenceNowMs + 5 * 60_000 ||
      referenceNowMs - extTsMs > maxAgeMs
    ) {
      return false;
    }
    return extTsMs >= regTsMs;
  }

  return false;
}

/**
 * Selects the freshest, collar-validated US equity print across Pre-Market, Regular Hours, and After-Hours.
 * - Strictly enforces America/New_York exchange session windows on `ExtendedMktQuote` (`PRE_MKT` Mon–Fri 04:00–09:30 ET;
 *   `POST_MKT` Mon–Fri 16:00–20:05 ET or valid recent trading-day date roll) so weekend/overnight NASDAQ disaster-recovery
 *   test prints (e.g. Saturday 00:13–01:59 ET fake `PRE_MKT` quotes) are rejected in favor of authentic Friday Post-Mkt / Close.
 * - Handles the 09:30:00 ET market-open boundary smoothly: if `usSession === 'REGULAR_HOURS'` has just started
 *   and `cnbc.last_time` still reflects yesterday's close (`isDateOnlyReg` or older than today's Pre-Market print),
 *   retains today's fresh Pre-Market quote until the opening cross prints.
 */
export function selectValidatedUsTapeQuote(
  cnbc: CnbcRawQuote,
  usSession: MarketSessionType,
  fallbackIso: string,
  cgRefPriceUsd?: number | null,
  now?: Date
): UsTapeSelectionResult | null {
  const fallbackDate = new Date(fallbackIso);
  const referenceNow =
    now && !Number.isNaN(now.getTime())
      ? now
      : !Number.isNaN(fallbackDate.getTime())
      ? fallbackDate
      : new Date();
  const referenceNowMs = referenceNow.getTime();
  const nowNy = getNyCalendarParts(referenceNow);

  const regLast = parseCleanPrice(cnbc.last);
  const extLast = parseCleanPrice(cnbc.ExtendedMktQuote?.last);
  const extType = (cnbc.ExtendedMktQuote?.type || '').trim().toUpperCase();
  const isDateOnlyReg =
    typeof cnbc.last_time === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(cnbc.last_time.trim());
  const regTsIso = parseQuoteIsoTimestamp(cnbc.last_time, fallbackIso);
  const rawExtTimeStr =
    typeof cnbc.ExtendedMktQuote?.last_time === 'string'
      ? cnbc.ExtendedMktQuote.last_time.trim()
      : '';
  const isDateOnlyExt = /^\d{4}-\d{2}-\d{2}$/.test(rawExtTimeStr);
  const rawExtTsIso = parseQuoteIsoTimestamp(
    cnbc.ExtendedMktQuote?.last_time,
    regTsIso,
    { dateOnlyCloseHourEt: extType === 'POST_MKT' ? 20 : 16 }
  );
  const regTsMs = new Date(regTsIso).getTime();
  const rawExtTsMs = new Date(rawExtTsIso).getTime();
  const extTsMs =
    isDateOnlyExt && Number.isFinite(rawExtTsMs) && rawExtTsMs > referenceNowMs
      ? referenceNowMs
      : rawExtTsMs;
  const extTsIso =
    extTsMs !== rawExtTsMs ? new Date(extTsMs).toISOString() : rawExtTsIso;

  // Guard against corrupt ECN Pre/Post-Market stub prints (e.g. 100x decimal/stub anomalies)
  const extWithinRegCollar =
    extLast !== null &&
    (regLast === null || (extLast / regLast >= 0.5 && extLast / regLast <= 1.5));
  const extWithinRefCollar =
    extLast !== null &&
    (!cgRefPriceUsd ||
      (extLast / cgRefPriceUsd >= 0.4 && extLast / cgRefPriceUsd <= 2.5));

  const preMarketNewerBeforeOpenCross =
    usSession === 'REGULAR_HOURS' &&
    extType === 'PRE_MKT' &&
    Boolean(cnbc.ExtendedMktQuote?.last_time) &&
    (isDateOnlyReg || extTsMs > regTsMs + 30_000);

  const extCalendarValid = isValidNyExtendedTimestamp({
    extType,
    rawExtTime: cnbc.ExtendedMktQuote?.last_time,
    extTsIso,
    extTsMs,
    regTsMs,
    usSession,
    preMarketBeforeOpenCross: preMarketNewerBeforeOpenCross,
    referenceNowMs,
    nowNy,
  });

  const useExtended =
    (usSession !== 'REGULAR_HOURS' || preMarketNewerBeforeOpenCross) &&
    extCalendarValid &&
    extWithinRegCollar &&
    extWithinRefCollar &&
    extTsMs >= regTsMs;

  const candidatePrice = useExtended ? extLast : regLast;
  const candidateValid =
    candidatePrice !== null &&
    candidatePrice > 0 &&
    (!cgRefPriceUsd ||
      (candidatePrice / cgRefPriceUsd >= 0.35 &&
        candidatePrice / cgRefPriceUsd <= 2.85));

  if (!candidateValid || !candidatePrice) {
    return null;
  }

  const chosenTsIso = useExtended ? extTsIso : regTsIso;
  const isOvernightClosed =
    usSession === 'AFTER_HOURS' &&
    (nowNy.secondsOfDay >= 20 * 3600 + 5 * 60 ||
      nowNy.secondsOfDay < 4 * 3600);
  const isWeekendOrOvernightClosed =
    usSession === 'WEEKEND_CLOSED' || isOvernightClosed;

  let sessionLabel: UsTapeSessionLabel;
  if (isWeekendOrOvernightClosed) {
    const chosenNy = getNyCalendarParts(new Date(chosenTsIso));
    const hasExplicitQuoteTime = Boolean(
      useExtended ? cnbc.ExtendedMktQuote?.last_time : cnbc.last_time
    );
    let tradingDayShort: WeekdayShort;
    if (
      !hasExplicitQuoteTime ||
      (chosenNy.ymd === nowNy.ymd && nowNy.secondsOfDay < 4 * 3600) ||
      !isNyTradingWeekday(chosenNy.weekday)
    ) {
      tradingDayShort =
        nowNy.secondsOfDay < 4 * 3600 || !isNyTradingWeekday(nowNy.weekday)
          ? previousTradingWeekday(nowNy.weekday)
          : (nowNy.weekday as WeekdayShort);
    } else {
      tradingDayShort = chosenNy.weekday;
    }
    sessionLabel = useExtended
      ? `${tradingDayShort} Ext-Hrs`
      : `${tradingDayShort} Close`;
  } else {
    sessionLabel = useExtended
      ? extType === 'PRE_MKT'
        ? 'Pre-Mkt'
        : 'Ext-Hrs'
      : usSession === 'REGULAR_HOURS' && !isDateOnlyReg
      ? 'Reg-Live'
      : 'Reg-Close';
  }

  return {
    priceUsd: candidatePrice,
    regularCloseUsd: regLast,
    quoteTimestampIso: chosenTsIso,
    sessionLabel,
  };
}

async function fetchCnbcBatchQuotes(
  symbols: string[]
): Promise<{ map: Map<string, CnbcRawQuote>; staleFallback: boolean; cachedAtIso: string }> {
  const unique = [...new Set(symbols.filter(Boolean))].sort();
  if (unique.length === 0) {
    return { map: new Map(), staleFallback: false, cachedAtIso: new Date().toISOString() };
  }

  const res = await fetchWithCache(
    `eq:cnbc:${unique.join('|')}`,
    30_000,
    async () => {
      const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
        unique.join('|')
      )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      try {
        const resp = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; ParityX-Institutional-Desk/1.0)',
            accept: 'application/json',
          },
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!resp.ok) {
          throw new Error(`CNBC quote HTTP ${resp.status}`);
        }
        return (await resp.json()) as CnbcBatchResponse;
      } finally {
        clearTimeout(timer);
      }
    }
  );

  const rawList = res.data?.FormattedQuoteResult?.FormattedQuote;
  const arr = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
  const map = new Map<string, CnbcRawQuote>();
  for (const item of arr) {
    if (item?.symbol) {
      map.set(item.symbol.toUpperCase(), item);
    }
  }
  return { map, staleFallback: res.staleFallback, cachedAtIso: res.cachedAtIso };
}

interface YahooChartFallback {
  priceUsd: number;
  regularCloseUsd: number | null;
  timestampIso: string;
}

async function fetchYahooSingleFallback(
  symbol: string,
  cgRefPriceUsd?: number | null
): Promise<YahooChartFallback | null> {
  try {
    const res = await fetchWithCache(
      `eq:yahoo:${symbol}`,
      45_000,
      async () => {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
          symbol
        )}?interval=5m&range=1d&includePrePost=true`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        try {
          const resp = await fetch(url, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
              accept: 'application/json',
            },
            signal: controller.signal,
            cache: 'no-store',
          });
          if (!resp.ok) throw new Error(`Yahoo HTTP ${resp.status}`);
          return await resp.json();
        } finally {
          clearTimeout(timer);
        }
      }
    );

    const result = res.data?.chart?.result?.[0];
    const meta = result?.meta;
    if (!meta) return null;

    const regPrice = parseCleanPrice(meta.regularMarketPrice);
    const closes: Array<number | null> = result?.indicators?.quote?.[0]?.close ?? [];
    const timestamps: number[] = result?.timestamp ?? [];
    let latestCandlePrice: number | null = null;
    let latestCandleTs: number | null = null;
    const regMarketTimeSec =
      typeof meta.regularMarketTime === 'number' &&
      Number.isFinite(meta.regularMarketTime)
        ? meta.regularMarketTime
        : 0;
    for (let i = closes.length - 1; i >= 0; i--) {
      const c = closes[i];
      const rawTsSec = timestamps[i];
      if (
        typeof c === 'number' &&
        Number.isFinite(c) &&
        c > 0 &&
        typeof rawTsSec === 'number' &&
        Number.isFinite(rawTsSec)
      ) {
        if (regMarketTimeSec > 0 && rawTsSec < regMarketTimeSec) {
          break;
        }
        const candleNy = getNyCalendarParts(new Date(rawTsSec * 1000));
        const inValidUsWindow =
          isNyTradingWeekday(candleNy.weekday) &&
          candleNy.secondsOfDay >= 4 * 3600 &&
          candleNy.secondsOfDay <= 20 * 3600 + 5 * 60;
        if (!inValidUsWindow) {
          continue;
        }
        const withinReg =
          regPrice === null || (c / regPrice >= 0.5 && c / regPrice <= 1.5);
        const withinRef =
          !cgRefPriceUsd || (c / cgRefPriceUsd >= 0.4 && c / cgRefPriceUsd <= 2.5);
        if (withinReg && withinRef) {
          latestCandlePrice = c;
          latestCandleTs = rawTsSec;
          break;
        }
      }
    }

    const regValid =
      regPrice !== null &&
      (!cgRefPriceUsd ||
        (regPrice / cgRefPriceUsd >= 0.35 && regPrice / cgRefPriceUsd <= 2.85));
    const chosenPrice = latestCandlePrice ?? (regValid ? regPrice : null);
    if (!chosenPrice) return null;

    const tsIso = parseQuoteIsoTimestamp(
      latestCandlePrice !== null ? latestCandleTs : meta.regularMarketTime,
      res.cachedAtIso
    );
    return {
      priceUsd: chosenPrice,
      regularCloseUsd: regPrice,
      timestampIso: tsIso,
    };
  } catch {
    return null;
  }
}

function isSolanaSelfDexVenue(ticker: CgRwaTicker): boolean {
  const mkt = (ticker.market?.name || '').toLowerCase();
  const id = (ticker.market?.identifier || '').toLowerCase();
  return (
    mkt.includes('raydium') ||
    mkt.includes('orca') ||
    mkt.includes('meteora') ||
    mkt.includes('jupiter') ||
    id.includes('solana')
  );
}

/**
 * Formats an off-chain exchange name concisely for the Stage 1 benchmark badge,
 * stripping verbose suffixes and bounding length before wrapping in `(...)` so
 * parentheses are never left unclosed by CSS truncation.
 */
export function formatCompactVenueLabel(
  rawMarketName: string | undefined | null,
  extraVenuesCount: number = 0
): string {
  const cleaned = (rawMarketName || 'Institutional')
    .replace(
      /(?:\s+(?:International|Institutional|Global|Markets|Spot|Exchange|Pro))+$/gi,
      ''
    )
    .trim();
  const baseName =
    cleaned.length > 18 ? `${cleaned.slice(0, 16).trimEnd()}..` : cleaned || 'Institutional';
  return extraVenuesCount > 0 ? `${baseName} +${extraVenuesCount}` : baseName;
}

/**
 * Resolves authoritative benchmark prices for all tracked xStocks with 4-tier anti-429 resilience:
 * - Public US Equities/ETFs: Tier 1 CNBC Extended-Hours Batch -> Tier 2 Yahoo Intraday Pre/Post -> Tier 4 Perp Oracle / CoinGecko Reference
 * - Pre-IPO Unicorns (SpaceX, Anthropic): Tier 3 CoinGecko `/rwas/{id}/tickers` off-chain CEX institutional composite (excluding Solana self-pools)
 */
export async function resolveAllBenchmarks(
  assets: XStockAssetConfig[],
  perpBySymbol: Map<string, PerpVenueQuote[]>,
  cgPriceBySymbol: Map<string, { price: number; updatedIso: string }>
): Promise<Map<string, BenchmarkQuote>> {
  const now = new Date();
  const nowMs = now.getTime();
  const usSession: MarketSessionType = classifyUsEquitySession(now);

  const equitySymbols = assets
    .map((a) => a.equitySymbol)
    .filter((s): s is string => Boolean(s));

  let cnbcMap = new Map<string, CnbcRawQuote>();
  let cnbcStale = false;
  let cnbcError: string | null = null;
  let cnbcCachedIso = now.toISOString();

  try {
    const batch = await fetchCnbcBatchQuotes(equitySymbols);
    cnbcMap = batch.map;
    cnbcStale = batch.staleFallback;
    cnbcCachedIso = batch.cachedAtIso;
  } catch (err) {
    cnbcError = err instanceof Error ? err.message : 'Primary US quote feed unavailable';
  }

  // Fetch RWA cross-venue tickers for Pre-IPO unicorns (and spread enrichment)
  const rwaMap = new Map<string, CgRwaTicker[]>();
  await Promise.all(
    assets
      .filter((a) => a.rwaId && (a.category === 'Pre-IPO Unicorn' || !a.equitySymbol))
      .map(async (a) => {
        try {
          const r = await getRwaCrossVenueTickers(a.rwaId!);
          rwaMap.set(a.symbol, r.data.tickers ?? []);
        } catch {
          rwaMap.set(a.symbol, []);
        }
      })
  );

  const output = new Map<string, BenchmarkQuote>();
  const cnbcSelectionBySymbol = new Map<string, UsTapeSelectionResult>();
  const symbolsNeedingYahoo: XStockAssetConfig[] = [];

  for (const asset of assets) {
    if (!asset.equitySymbol) continue;
    const cnbc = cnbcMap.get(asset.equitySymbol.toUpperCase());
    const cgRef = cgPriceBySymbol.get(asset.symbol);
    const selected = cnbc
      ? selectValidatedUsTapeQuote(
          cnbc,
          usSession,
          cnbcCachedIso,
          cgRef?.price,
          now
        )
      : null;
    if (selected) {
      cnbcSelectionBySymbol.set(asset.symbol, selected);
    } else {
      symbolsNeedingYahoo.push(asset);
    }
  }

  // Parallelize Tier-2 Yahoo chart fallbacks if Tier-1 CNBC omitted or timed out
  const yahooBySymbol = new Map<string, YahooChartFallback | null>();
  if (symbolsNeedingYahoo.length > 0) {
    await Promise.all(
      symbolsNeedingYahoo.map(async (asset) => {
        const cgRef = cgPriceBySymbol.get(asset.symbol);
        const yf = await fetchYahooSingleFallback(asset.equitySymbol!, cgRef?.price);
        yahooBySymbol.set(asset.symbol, yf);
      })
    );
  }

  for (const asset of assets) {
    const perps = perpBySymbol.get(asset.symbol) ?? [];
    const bestPerp = perps.find((p) => p.isLiquidEnough) ?? perps[0] ?? null;
    const cgRef = cgPriceBySymbol.get(asset.symbol);

    // Case A: Pre-IPO Unicorn (SpaceX, Anthropic) -> Tier 3 Institutional CEX / RWA Composite
    if (!asset.equitySymbol) {
      const rwaTickers = (rwaMap.get(asset.symbol) ?? []).filter(
        (t) =>
          !t.is_stale &&
          !t.is_anomaly &&
          !isSolanaSelfDexVenue(t) &&
          typeof t.converted_last?.usd === 'number' &&
          t.converted_last.usd > 0 &&
          (t.converted_volume?.usd ?? 0) >= 50_000
      );

      if (rwaTickers.length > 0) {
        // Sort by 24h USD volume descending and compute top-3 volume-weighted composite
        const topVenues = [...rwaTickers]
          .sort((a, b) => (b.converted_volume?.usd ?? 0) - (a.converted_volume?.usd ?? 0))
          .slice(0, 3);
        const totalVol = topVenues.reduce((s, t) => s + (t.converted_volume?.usd ?? 0), 0);
        const vwapUsd =
          totalVol > 0
            ? topVenues.reduce(
                (s, t) => s + (t.converted_last?.usd ?? 0) * (t.converted_volume?.usd ?? 0),
                0
              ) / totalVol
            : topVenues[0].converted_last!.usd!;

        const lead = topVenues[0];
        const tsIso = parseQuoteIsoTimestamp(lead.last_traded_at, now.toISOString());
        const ageSeconds = Math.max(0, Math.round((nowMs - new Date(tsIso).getTime()) / 1000));
        const extraVenuesCount = Math.max(0, topVenues.length - 1);
        const venueSummary = formatCompactVenueLabel(
          lead.market?.name,
          extraVenuesCount
        );

        output.set(asset.symbol, {
          priceUsd: vwapUsd,
          regularCloseUsd: null,
          sourceName: `CoinGecko CEX VWAP (${venueSummary})`,
          tier: 'TIER_3_RWA_INSTITUTIONAL_COMPOSITE',
          session: 'CONTINUOUS_24_7',
          quoteTimestampIso: tsIso,
          ageSeconds,
          isFallback: false,
          fallbackReason: null,
          bidAskSpreadPct:
            typeof lead.bid_ask_spread_percentage === 'number'
              ? lead.bid_ask_spread_percentage
              : 0.04,
        });
        continue;
      }

      // Fallback to Perp Oracle Index or CoinGecko Reference
      const fallbackPrice = bestPerp?.indexPriceUsd || bestPerp?.lastPriceUsd || cgRef?.price || 0;
      const tsIso = cgRef?.updatedIso || now.toISOString();
      output.set(asset.symbol, {
        priceUsd: fallbackPrice,
        regularCloseUsd: null,
        sourceName: bestPerp
          ? `${bestPerp.venue} RWA Index Oracle`
          : 'CoinGecko RWA Reference',
        tier: 'TIER_4_ORACLE_FALLBACK',
        session: 'CONTINUOUS_24_7',
        quoteTimestampIso: tsIso,
        ageSeconds: Math.max(0, Math.round((nowMs - new Date(tsIso).getTime()) / 1000)),
        isFallback: true,
        fallbackReason: 'Cross-venue RWA ticker feed empty; anchored to verified RWA index oracle.',
        bidAskSpreadPct: 0.08,
      });
      continue;
    }

    // Case B: Public US Equity / ETF / Preferred
    const selectedCnbc = cnbcSelectionBySymbol.get(asset.symbol);
    if (selectedCnbc) {
      const ageSeconds = Math.max(
        0,
        Math.round((nowMs - new Date(selectedCnbc.quoteTimestampIso).getTime()) / 1000)
      );
      output.set(asset.symbol, {
        priceUsd: selectedCnbc.priceUsd,
        regularCloseUsd: selectedCnbc.regularCloseUsd,
        sourceName: `US Tape (${asset.equitySymbol} ${selectedCnbc.sessionLabel})`,
        tier: 'TIER_1_CNBC_EXTENDED',
        session: usSession,
        quoteTimestampIso: selectedCnbc.quoteTimestampIso,
        ageSeconds,
        isFallback: cnbcStale,
        fallbackReason: cnbcStale
          ? 'Serving cached US equity quote (SWR shield active).'
          : null,
        bidAskSpreadPct:
          selectedCnbc.sessionLabel === 'Reg-Live' ? 0.02 : 0.06,
      });
      continue;
    }

    // Tier 2 Fallback: Yahoo Intraday Pre/Post Chart (parallel-fetched + collar-validated)
    const yf = yahooBySymbol.get(asset.symbol) ?? null;
    if (yf && yf.priceUsd > 0) {
      const ageSeconds = Math.max(
        0,
        Math.round((nowMs - new Date(yf.timestampIso).getTime()) / 1000)
      );
      output.set(asset.symbol, {
        priceUsd: yf.priceUsd,
        regularCloseUsd: yf.regularCloseUsd,
        sourceName: `Yahoo US Equity Feed (${asset.equitySymbol})`,
        tier: 'TIER_2_YAHOO_CHART',
        session: usSession,
        quoteTimestampIso: yf.timestampIso,
        ageSeconds,
        isFallback: true,
        fallbackReason:
          cnbcError || 'Primary batch US tape omitted ticker; degraded cleanly to Tier-2 chart feed.',
        bidAskSpreadPct: 0.05,
      });
      continue;
    }

    // Tier 4 Last-Resort Fallback: Perp Oracle Index or CoinGecko RWA Reference
    const oraclePrice = bestPerp?.indexPriceUsd || cgRef?.price || 0;
    const tsIso = cgRef?.updatedIso || now.toISOString();
    const compactPerpVenue =
      bestPerp?.venue === 'Backpack Futures' ? 'Backpack' : bestPerp?.venue;
    output.set(asset.symbol, {
      priceUsd: oraclePrice,
      regularCloseUsd: null,
      sourceName: bestPerp
        ? `${compactPerpVenue} Index Oracle (${asset.equitySymbol})`
        : `CoinGecko Reference (${asset.symbol})`,
      tier: 'TIER_4_ORACLE_FALLBACK',
      session: usSession,
      quoteTimestampIso: tsIso,
      ageSeconds: Math.max(0, Math.round((nowMs - new Date(tsIso).getTime()) / 1000)),
      isFallback: true,
      fallbackReason:
        'External US equity quote feeds rate-limited/unreachable; degraded safely to 24/7 RWA Oracle.',
      bidAskSpreadPct: 0.08,
    });
  }

  return output;
}

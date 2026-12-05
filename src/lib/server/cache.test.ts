import { beforeEach, describe, expect, it } from 'vitest';
import { getAssetBySymbol } from '../assets';
import { computeParityMetrics } from '../math/parityEngine';
import { matchPerpVenuesForAsset } from '../math/perpMatcher';
import { ParityAssetRow } from '../types';
import { buildDynamicScenarioPresets } from '../../components/ScenarioPresetBar';
import {
  checkIpRateLimit,
  clearCacheForTests,
  fetchWithCache,
} from './cache';
import {
  formatCompactVenueLabel,
  parseQuoteIsoTimestamp,
  selectValidatedUsTapeQuote,
} from './equityBenchmark';
import {
  detectRevertingDexFromBpfLogs,
  extractRouteSummary,
} from './solanaRpc';

describe('Server Quota Shield Cache & Derivative Isomorphism Matcher', () => {
  beforeEach(() => {
    clearCacheForTests();
  });

  it('serves cached responses within TTL and coalesces concurrent in-flight calls into 1 upstream request', async () => {
    let upstreamCalls = 0;
    const fetcher = async () => {
      upstreamCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return { price: 147.65 };
    };

    const [r1, r2, r3] = await Promise.all([
      fetchWithCache('test:nvda', 30_000, fetcher),
      fetchWithCache('test:nvda', 30_000, fetcher),
      fetchWithCache('test:nvda', 30_000, fetcher),
    ]);

    expect(upstreamCalls).toBe(1);
    expect(r1.data.price).toBe(147.65);
    expect(r2.data.price).toBe(147.65);
    expect(r3.data.price).toBe(147.65);

    const cachedHit = await fetchWithCache('test:nvda', 30_000, fetcher);
    expect(cachedHit.fromCache).toBe(true);
    expect(cachedHit.staleFallback).toBe(false);
    expect(upstreamCalls).toBe(1);
  });

  it('falls back to Stale-While-Revalidate snapshot when upstream throws HTTP 429 after TTL expiry', async () => {
    let shouldFail = false;
    const fetcher = async () => {
      if (shouldFail) throw new Error('HTTP 429 Too Many Requests');
      return { quote: 277.61 };
    };

    const initial = await fetchWithCache('test:mcd', 10, fetcher, 60_000);
    expect(initial.fromCache).toBe(false);

    await new Promise((r) => setTimeout(r, 20));
    shouldFail = true;

    const degraded = await fetchWithCache('test:mcd', 10, fetcher, 60_000);
    expect(degraded.data.quote).toBe(277.61);
    expect(degraded.fromCache).toBe(true);
    expect(degraded.staleFallback).toBe(true);
  });

  it('enforces per-IP sliding window rate limits cleanly', () => {
    expect(checkIpRateLimit('192.0.2.10', 2).allowed).toBe(true);
    expect(checkIpRateLimit('192.0.2.10', 2).allowed).toBe(true);
    const blocked = checkIpRateLimit('192.0.2.10', 2);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
  });

  it('blocks non-isomorphic IO:ANTH-USD ($2,049.60 anthropic-pre-ipo) and $0 OI contracts while selecting valid liquid perps', () => {
    const antx = getAssetBySymbol('ANTx')!;
    const result = matchPerpVenuesForAsset(antx, 114.5, [
      {
        venue: 'Hyperliquid',
        symbol: 'IO:ANTH-USD',
        base: 'IO:ANTH',
        target: 'USD',
        last: 2049.6,
        index: 2015.3,
        index_basis_percentage: -1.67,
        funding_rate: 0.001,
        open_interest_usd: 24_296_312,
        bid_ask_spread: 0.05,
        rwa_id: 'anthropic-pre-ipo',
      },
      {
        venue: 'Backpack Futures',
        symbol: 'ANT.US_USDC_PERP',
        base: 'ANT.US',
        target: 'USDC',
        last: 114.83,
        index: 114.46,
        index_basis_percentage: -0.32,
        funding_rate: 0.001,
        open_interest_usd: 0,
        bid_ask_spread: 0.1,
        rwa_id: 'anthropic',
      },
      {
        venue: 'Hyperliquid',
        symbol: 'PARA:ANTH-USD',
        base: 'PARA:ANTH',
        target: 'USD',
        last: 115.4,
        index: 114.7,
        index_basis_percentage: -0.61,
        funding_rate: 0.0015,
        open_interest_usd: 185_000,
        bid_ask_spread: 0.04,
        rwa_id: 'anthropic',
      },
    ]);

    const ioTrap = result.blockedTraps.find((b) => b.symbol === 'IO:ANTH-USD');
    expect(ioTrap?.reason).toBe('NON_ISOMORPHIC_SHARE_CLASS');
    expect(ioTrap?.detail).toContain('$2,049.60');
    expect(result.blockedTraps.some((b) => b.symbol === 'ANT.US_USDC_PERP' && b.reason === 'INSUFFICIENT_OPEN_INTEREST')).toBe(true);
    expect(result.bestPerp?.symbol).toBe('PARA:ANTH-USD');
    expect(result.bestPerp?.contractKey).toBe('Hyperliquid:PARA:ANTH-USD');
    expect(result.bestPerp?.basisPct).toBeCloseTo(((115.4 - 114.5) / 114.5) * 100, 3);
  });

  it('assigns distinct contractKeys when Hyperliquid lists multiple isomorphic contracts (XYZ vs IO)', () => {
    const nvda = getAssetBySymbol('NVDAx')!;
    const res = matchPerpVenuesForAsset(nvda, 146.3, [
      {
        venue: 'Hyperliquid',
        symbol: 'XYZ:NVDA-USD',
        base: 'XYZ:NVDA',
        target: 'USD',
        last: 146.57,
        index: 146.3,
        index_basis_percentage: -0.18,
        funding_rate: 0.001,
        open_interest_usd: 148_000_000,
        bid_ask_spread: 0.00027,
        rwa_id: 'nvidia',
      },
      {
        venue: 'Hyperliquid',
        symbol: 'IO:NVDA-USD',
        base: 'IO:NVDA',
        target: 'USD',
        last: 146.54,
        index: 146.29,
        index_basis_percentage: -0.17,
        funding_rate: 0.001,
        open_interest_usd: 3_700_000,
        bid_ask_spread: 0.00007,
        rwa_id: 'nvidia',
      },
    ]);
    expect(res.validPerps.map((p) => p.contractKey)).toEqual([
      'Hyperliquid:XYZ:NVDA-USD',
      'Hyperliquid:IO:NVDA-USD',
    ]);
    expect(res.validPerps[0].bidAskSpreadBps).toBeCloseTo(2.7, 2);
  });

  it('smoothly handles 09:30:00 ET US market-open boundary without jumping backward to prior-day close and rejects 100x ECN stubs', () => {
    // DST check: July EDT close is 20:00Z, Dec EST close is 21:00Z
    expect(parseQuoteIsoTimestamp('2026-07-15', '2026-07-15T00:00:00.000Z')).toBe(
      '2026-07-15T20:00:00.000Z'
    );
    expect(parseQuoteIsoTimestamp('2026-12-02', '2026-12-02T00:00:00.000Z')).toBe(
      '2026-12-02T21:00:00.000Z'
    );

    // At 09:30:02 ET (REGULAR_HOURS), cnbc.last is still yesterday's close ($50.39 on 2026-12-02),
    // while Pre-Market just traded at $43.89 at 09:29:55 ET -> must retain $43.89 Pre-Mkt!
    const preOpenCross = selectValidatedUsTapeQuote(
      {
        symbol: 'CRCL',
        last: '50.39',
        last_time: '2026-12-02',
        ExtendedMktQuote: {
          type: 'PRE_MKT',
          last: '43.89',
          last_time: '2026-12-03T09:29:55.000-0500',
        },
      },
      'REGULAR_HOURS',
      '2026-12-03T14:30:02.000Z',
      43.9
    );
    expect(preOpenCross?.priceUsd).toBe(43.89);
    expect(preOpenCross?.sessionLabel).toBe('Pre-Mkt');

    // Once opening cross prints at 09:30:04 ET, switches cleanly to live regular print ('Reg-Live')
    const postOpenCross = selectValidatedUsTapeQuote(
      {
        symbol: 'CRCL',
        last: '44.02',
        last_time: '2026-12-03T09:30:04.100-0500',
        ExtendedMktQuote: {
          type: 'PRE_MKT',
          last: '43.89',
          last_time: '2026-12-03T09:29:55.000-0500',
        },
      },
      'REGULAR_HOURS',
      '2026-12-03T14:30:05.000Z',
      43.9
    );
    expect(postOpenCross?.priceUsd).toBe(44.02);
    expect(postOpenCross?.sessionLabel).toBe('Reg-Live');

    // Corrupt 100x ECN stub ($14,660 on $146 NVDA) in Pre-Market is rejected in favor of regular close
    const stubRejected = selectValidatedUsTapeQuote(
      {
        symbol: 'NVDA',
        last: '151.72',
        last_time: '2026-12-02',
        ExtendedMktQuote: {
          type: 'PRE_MKT',
          last: '14660.00',
          last_time: '2026-12-03T07:10:00.000-0500',
        },
      },
      'PRE_MARKET',
      '2026-12-03T12:15:00.000Z',
      146.5
    );
    expect(stubRejected?.priceUsd).toBe(151.72);
    expect(stubRejected?.sessionLabel).toBe('Reg-Close');
  });

  it('extracts multi-hop parallel Jupiter route summaries without inflating hop percentages to 200%', () => {
    const summary = extractRouteSummary({
      inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      outputMint: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
      inAmount: '50000000000',
      outAmount: '42873380000',
      otherAmountThreshold: '42000000000',
      swapMode: 'ExactIn',
      slippageBps: 200,
      priceImpactPct: '0.0079',
      routePlan: [
        {
          swapInfo: {
            label: 'Scorch',
            inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
            outputMint: 'So11111111111111111111111111111111111111112',
          },
          percent: 45,
        },
        {
          swapInfo: {
            label: 'GoonFi V2',
            inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
            outputMint: 'So11111111111111111111111111111111111111112',
          },
          percent: 55,
        },
        {
          swapInfo: {
            label: 'Raydium CLMM',
            inputMint: 'So11111111111111111111111111111111111111112',
            outputMint: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
          },
          percent: 73,
        },
        {
          swapInfo: {
            label: 'Whirlpool',
            inputMint: 'So11111111111111111111111111111111111111112',
            outputMint: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
          },
          percent: 27,
        },
      ],
    });

    expect(summary.hopStages).toEqual([
      'GoonFi V2 (55%) + Scorch (45%)',
      'Raydium CLMM (73%) + Whirlpool (27%)',
    ]);
    expect(summary.dominantVenue).toBe(
      'GoonFi V2 (55%) + Scorch (45%) → Raydium CLMM (73%) + Whirlpool (27%)'
    );
  });

  it('normalizes verbose >20-char off-chain RWA exchange names without breaking closing parentheses', () => {
    expect(formatCompactVenueLabel('Binance Spot', 2)).toBe('Binance +2');
    expect(
      formatCompactVenueLabel('Coinbase International Exchange', 2)
    ).toBe('Coinbase +2');
    const veryLong = `CoinGecko CEX VWAP (${formatCompactVenueLabel(
      'HyperInstitutionalDerivativesVenueName',
      1
    )})`;
    expect(veryLong.endsWith(')')).toBe(true);
    expect(veryLong.length).toBeLessThanOrEqual(42);
  });

  it('detects reverting inner DEX pools from Solana BPF CPI failure logs for automatic rerouting', () => {
    const revertingVenue = detectRevertingDexFromBpfLogs(
      [
        'Program log: Instruction: SwapV2',
        'Program log: AnchorError occurred. Error Code: TickArraySequenceInvalidIndex. Error Number: 6038.',
        'Program whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc failed: custom program error: 0x1796',
        'Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: custom program error: 0x1796',
      ],
      {
        inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        outputMint: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
        inAmount: '50000000000',
        outAmount: '42900000000',
        otherAmountThreshold: '42000000000',
        swapMode: 'ExactIn',
        slippageBps: 300,
        priceImpactPct: '0.0067',
        routePlan: [
          { swapInfo: { label: 'GoonFi V2' }, percent: 76 },
          { swapInfo: { label: 'Whirlpool' }, percent: 24 },
        ],
      }
    );
    expect(revertingVenue).toBe('Whirlpool');
  });

  it('rejects weekend and overnight NASDAQ disaster-recovery PRE_MKT test quotes and restores MCDx DIVIDEND_SIGN_FLIP', () => {
    const satEarlyMorning = new Date('2026-12-05T06:35:00.000Z'); // Saturday 01:35 EST

    // 1. MCD Saturday 00:13 EST bogus PRE_MKT ($247.63 vs Friday close $284.64) -> rejected -> 'Fri Close'
    const mcdWeekend = selectValidatedUsTapeQuote(
      {
        symbol: 'MCD',
        last: '284.64',
        last_time: '2026-12-04',
        ExtendedMktQuote: {
          type: 'PRE_MKT',
          last: '247.63',
          last_time: '2026-12-05T00:13:32.147-0500',
        },
      },
      'WEEKEND_CLOSED',
      satEarlyMorning.toISOString(),
      281.0,
      satEarlyMorning
    );
    expect(mcdWeekend?.priceUsd).toBe(284.64);
    expect(mcdWeekend?.regularCloseUsd).toBe(284.64);
    expect(mcdWeekend?.sessionLabel).toBe('Fri Close');

    // Verify MCDx parity flips from apparent +1.21% raw premium to -1.37% true discount (DIVIDEND_SIGN_FLIP)
    const mcdParity = computeParityMetrics({
      rawPoolPriceUsd: 288.09,
      activeMultiplier: 1.02613586,
      benchmarkPriceUsd: mcdWeekend!.priceUsd,
    });
    expect(mcdParity.uncalibratedSpreadPct).toBeGreaterThan(1.2);
    expect(mcdParity.trueSpreadPct).toBeLessThan(-1.3);
    expect(mcdParity.anomalyType).toBe('DIVIDEND_SIGN_FLIP');

    // 2. TSLA Saturday 01:46 EST bogus PRE_MKT ($330.33 vs Friday close $410.65) -> rejected -> 'Fri Close'
    const tslaWeekend = selectValidatedUsTapeQuote(
      {
        symbol: 'TSLA',
        last: '410.65',
        last_time: '2026-12-04',
        ExtendedMktQuote: {
          type: 'PRE_MKT',
          last: '330.33',
          last_time: '2026-12-05T01:46:10.000-0500',
        },
      },
      'WEEKEND_CLOSED',
      satEarlyMorning.toISOString(),
      409.3,
      satEarlyMorning
    );
    expect(tslaWeekend?.priceUsd).toBe(410.65);
    expect(tslaWeekend?.sessionLabel).toBe('Fri Close');

    // 3. SPY valid Friday POST_MKT date-only roll ('2026-12-04') over the weekend -> retained -> 'Fri Ext-Hrs'
    const spyWeekendPost = selectValidatedUsTapeQuote(
      {
        symbol: 'SPY',
        last: '728.08',
        last_time: '2026-12-04',
        ExtendedMktQuote: {
          type: 'POST_MKT',
          last: '723.30',
          last_time: '2026-12-04',
        },
      },
      'WEEKEND_CLOSED',
      satEarlyMorning.toISOString(),
      724.2,
      satEarlyMorning
    );
    expect(spyWeekendPost?.priceUsd).toBe(723.3);
    expect(spyWeekendPost?.sessionLabel).toBe('Fri Ext-Hrs');

    // 4. Holiday Friday case (Thursday close '2026-12-03' viewed on Saturday) -> 'Thu Close'
    const holidayThuClose = selectValidatedUsTapeQuote(
      {
        symbol: 'MCD',
        last: '283.10',
        last_time: '2026-12-03',
        ExtendedMktQuote: {
          type: 'PRE_MKT',
          last: '250.00',
          last_time: '2026-12-05T00:20:00.000-0500',
        },
      },
      'WEEKEND_CLOSED',
      satEarlyMorning.toISOString(),
      283.0,
      satEarlyMorning
    );
    expect(holidayThuClose?.priceUsd).toBe(283.1);
    expect(holidayThuClose?.sessionLabel).toBe('Thu Close');

    // 5. Weekday overnight (Tuesday 01:20 EST, AFTER_HOURS): rejects 01:15 EST PRE_MKT test & 22:30 EST POST_MKT test -> 'Mon Close'
    const tueOvernight = new Date('2026-12-08T06:20:00.000Z'); // Tuesday 01:20 EST
    const overnightPreRejected = selectValidatedUsTapeQuote(
      {
        symbol: 'AAPL',
        last: '345.87',
        last_time: '2026-12-07',
        ExtendedMktQuote: {
          type: 'PRE_MKT',
          last: '310.00',
          last_time: '2026-12-08T01:15:00.000-0500',
        },
      },
      'AFTER_HOURS',
      tueOvernight.toISOString(),
      346.0,
      tueOvernight
    );
    expect(overnightPreRejected?.priceUsd).toBe(345.87);
    expect(overnightPreRejected?.sessionLabel).toBe('Mon Close');

    const validMonPostOvernight = selectValidatedUsTapeQuote(
      {
        symbol: 'AAPL',
        last: '345.87',
        last_time: '2026-12-07',
        ExtendedMktQuote: {
          type: 'POST_MKT',
          last: '346.50',
          last_time: '2026-12-07T19:58:30.000-0500',
        },
      },
      'AFTER_HOURS',
      tueOvernight.toISOString(),
      346.0,
      tueOvernight
    );
    expect(validMonPostOvernight?.priceUsd).toBe(346.5);
    expect(validMonPostOvernight?.sessionLabel).toBe('Mon Ext-Hrs');

    // Boundary check: 20:06 EST POST_MKT is rejected (>20:05 ET cutoff)
    const latePostRejected = selectValidatedUsTapeQuote(
      {
        symbol: 'AAPL',
        last: '345.87',
        last_time: '2026-12-07',
        ExtendedMktQuote: {
          type: 'POST_MKT',
          last: '339.00',
          last_time: '2026-12-07T20:06:10.000-0500',
        },
      },
      'AFTER_HOURS',
      tueOvernight.toISOString(),
      346.0,
      tueOvernight
    );
    expect(latePostRejected?.priceUsd).toBe(345.87);
    expect(latePostRejected?.sessionLabel).toBe('Mon Close');

    // 6. Date-only POST_MKT ('2026-12-04' = 20:00 EST) must NOT be falsely rejected when regular close has a 16:00:02 EST cross timestamp
    const closingCrossVsDateRollPost = selectValidatedUsTapeQuote(
      {
        symbol: 'NVDA',
        last: '138.81',
        last_time: '2026-12-04T16:00:02.000-0500',
        ExtendedMktQuote: {
          type: 'POST_MKT',
          last: '133.62',
          last_time: '2026-12-04',
        },
      },
      'WEEKEND_CLOSED',
      satEarlyMorning.toISOString(),
      134.0,
      satEarlyMorning
    );
    expect(closingCrossVsDateRollPost?.priceUsd).toBe(133.62);
    expect(closingCrossVsDateRollPost?.sessionLabel).toBe('Fri Ext-Hrs');
    expect(closingCrossVsDateRollPost?.quoteTimestampIso).toBe(
      '2026-12-05T01:00:00.000Z'
    );

    // 7. Monday 01:30 EST overnight with missing last_time fallback must resolve to 'Fri Close' (never 'Mon Close' before Monday opens)
    const monOvernight = new Date('2026-12-07T06:30:00.000Z'); // Monday 01:30 EST
    const monFallbackClose = selectValidatedUsTapeQuote(
      {
        symbol: 'MCD',
        last: '284.64',
      },
      'AFTER_HOURS',
      monOvernight.toISOString(),
      284.5,
      monOvernight
    );
    expect(monFallbackClose?.priceUsd).toBe(284.64);
    expect(monFallbackClose?.sessionLabel).toBe('Fri Close');

    // 8. Monday 03:59 EST -> 04:01 EST transition & US DST spring/fall boundaries
    const mon0359 = new Date('2026-12-07T08:59:30.000Z'); // Monday 03:59:30 EST (AFTER_HOURS)
    const mon0401 = new Date('2026-12-07T09:01:10.000Z'); // Monday 04:01:10 EST (PRE_MARKET)
    const friPostBeforeMonOpen = selectValidatedUsTapeQuote(
      {
        symbol: 'SPY',
        last: '728.08',
        last_time: '2026-12-04',
        ExtendedMktQuote: {
          type: 'POST_MKT',
          last: '723.30',
          last_time: '2026-12-04',
        },
      },
      'AFTER_HOURS',
      mon0359.toISOString(),
      724.0,
      mon0359
    );
    expect(friPostBeforeMonOpen?.priceUsd).toBe(723.3);
    expect(friPostBeforeMonOpen?.sessionLabel).toBe('Fri Ext-Hrs');

    const firstMonPreMkt = selectValidatedUsTapeQuote(
      {
        symbol: 'SPY',
        last: '728.08',
        last_time: '2026-12-04',
        ExtendedMktQuote: {
          type: 'PRE_MKT',
          last: '725.10',
          last_time: '2026-12-07T04:00:12.000-0500',
        },
      },
      'PRE_MARKET',
      mon0401.toISOString(),
      725.0,
      mon0401
    );
    expect(firstMonPreMkt?.priceUsd).toBe(725.1);
    expect(firstMonPreMkt?.sessionLabel).toBe('Pre-Mkt');

    // Delayed NYSE opening cross at 09:30:05 EDT on Monday after US Spring DST (2026-03-09, EDT = UTC-4)
    const dstMonOpen = new Date('2026-03-09T13:30:05.000Z'); // 09:30:05 EDT
    const delayedOpenEcnPre = selectValidatedUsTapeQuote(
      {
        symbol: 'MCD',
        last: '280.00',
        last_time: '2026-03-06',
        ExtendedMktQuote: {
          type: 'PRE_MKT',
          last: '282.40',
          last_time: '2026-03-09T09:30:03.000-0400',
        },
      },
      'REGULAR_HOURS',
      dstMonOpen.toISOString(),
      282.0,
      dstMonOpen
    );
    expect(delayedOpenEcnPre?.priceUsd).toBe(282.4);
    expect(delayedOpenEcnPre?.sessionLabel).toBe('Pre-Mkt');

    // US Fall DST transition weekend (Sunday 2026-11-01, EST resumes): Friday EDT POST_MKT ('2026-10-30') = 2026-10-31T00:00:00.000Z
    const fallDstSun = new Date('2026-11-01T15:00:00.000Z');
    const fallDstWeekend = selectValidatedUsTapeQuote(
      {
        symbol: 'SPY',
        last: '700.00',
        last_time: '2026-10-30',
        ExtendedMktQuote: {
          type: 'POST_MKT',
          last: '701.25',
          last_time: '2026-10-30',
        },
      },
      'WEEKEND_CLOSED',
      fallDstSun.toISOString(),
      701.0,
      fallDstSun
    );
    expect(fallDstWeekend?.priceUsd).toBe(701.25);
    expect(fallDstWeekend?.sessionLabel).toBe('Fri Ext-Hrs');
    expect(fallDstWeekend?.quoteTimestampIso).toBe('2026-10-31T00:00:00.000Z');
  });

  it('skips storing degraded partial responses when shouldCache predicate returns false', async () => {
    let calls = 0;
    const r1 = await fetchWithCache(
      'test:partial-depth',
      45_000,
      async () => {
        calls += 1;
        return { rungs: calls === 1 ? 4 : 6 };
      },
      60_000,
      (val) => val.rungs === 6
    );
    expect(r1.data.rungs).toBe(4);
    expect(r1.fromCache).toBe(false);

    const r2 = await fetchWithCache(
      'test:partial-depth',
      45_000,
      async () => {
        calls += 1;
        return { rungs: 6 };
      },
      60_000,
      (val) => val.rungs === 6
    );
    expect(r2.data.rungs).toBe(6);
    expect(calls).toBe(2);

    const r3 = await fetchWithCache(
      'test:partial-depth',
      45_000,
      async () => {
        calls += 1;
        return { rungs: 6 };
      },
      60_000,
      (val) => val.rungs === 6
    );
    expect(r3.fromCache).toBe(true);
    expect(calls).toBe(2);
  });

  it('dynamically adapts Scenario Presets #2, #3, and #4 without hardcoded stale prices or negative-edge AAPLx lock-in', () => {
    const makeMockRow = (
      symbol: string,
      overrides: Partial<ParityAssetRow>
    ): ParityAssetRow => {
      const asset = getAssetBySymbol(symbol)!;
      return {
        asset,
        token2022: {
          mint: asset.solanaMint,
          decimals: 8,
          rawMultiplier: 1,
          newMultiplier: 1,
          newMultiplierEffectiveTimestamp: 0,
          activeMultiplier: 1,
          pendingSchedule: null,
          isPaused: false,
          hasPermanentDelegate: true,
          permanentDelegateAddress: 'Delegate111',
          hasTransferHook: false,
          rpcEndpointUsed: 'https://solana-rpc.publicnode.com',
          fetchedAtIso: '2026-12-05T06:35:00.000Z',
        },
        rawPoolPriceUsd: 100,
        calibratedDexPriceUsd: 100,
        cgMarketPriceUsd: 100,
        poolVolume24hUsd: 1_500_000,
        poolReserveUsd: 1_800_000,
        topPoolAddress: 'Pool111',
        benchmark: {
          priceUsd: 100,
          regularCloseUsd: 100,
          sourceName: 'US Tape',
          tier: 'TIER_1_CNBC_EXTENDED',
          session: 'WEEKEND_CLOSED',
          quoteTimestampIso: '2026-12-04T21:00:00.000Z',
          ageSeconds: 3600,
          isFallback: false,
          fallbackReason: null,
          bidAskSpreadPct: 0.04,
        },
        uncalibratedSpreadPct: 0,
        trueSpreadPct: 0,
        trueSpreadBps: 0,
        illusionDeltaBps: 0,
        anomalyType: 'NONE',
        bestPerp: null,
        allPerps: [],
        blockedTraps: [],
        ...overrides,
      };
    };

    const mcdSignFlipRow = makeMockRow('MCDx', {
      token2022: {
        ...makeMockRow('MCDx', {}).token2022,
        activeMultiplier: 1.02613586,
      },
      rawPoolPriceUsd: 288.09,
      calibratedDexPriceUsd: 280.75,
      uncalibratedSpreadPct: 1.21,
      trueSpreadPct: -1.37,
      anomalyType: 'DIVIDEND_SIGN_FLIP',
    });

    const antRow = makeMockRow('ANTx', {
      poolReserveUsd: 44_000,
      blockedTraps: [
        {
          venue: 'Hyperliquid',
          symbol: 'IO:ANTH-USD',
          lastPriceUsd: 2248.4,
          rwaId: 'anthropic-pre-ipo',
          openInterestUsd: 24_000_000,
          reason: 'NON_ISOMORPHIC_SHARE_CLASS',
          detail: 'Share-class mismatch',
        },
      ],
    });

    const aaplFlatRow = makeMockRow('AAPLx', {
      calibratedDexPriceUsd: 346.1,
      cgMarketPriceUsd: 346.2,
      poolReserveUsd: 440_000,
      poolVolume24hUsd: 350_000,
      allPerps: [
        {
          contractKey: 'Hyperliquid:XYZ:AAPL-USD',
          venue: 'Hyperliquid',
          symbol: 'XYZ:AAPL-USD',
          lastPriceUsd: 345.87,
          indexPriceUsd: 345.87,
          basisPct: -0.066,
          bidAskSpreadBps: 1.2,
          fundingRateIntervalPct: 0.001,
          fundingIntervalsPerDay: 24,
          annualizedFundingPct: 8.76,
          openInterestUsd: 50_000_000,
          rwaId: 'apple',
          isLiquidEnough: true,
          takerFeeBps: 4.5,
        },
      ],
    });
    aaplFlatRow.bestPerp = aaplFlatRow.allPerps[0];

    const spcxRichCarryRow = makeMockRow('SPCXx', {
      calibratedDexPriceUsd: 129.73,
      cgMarketPriceUsd: 131.35,
      poolReserveUsd: 1_880_000,
      poolVolume24hUsd: 1_840_000,
      allPerps: [
        {
          contractKey: 'Hyperliquid:XYZ:SPCX-USD',
          venue: 'Hyperliquid',
          symbol: 'XYZ:SPCX-USD',
          lastPriceUsd: 131.25,
          indexPriceUsd: 131.2,
          basisPct: 1.17,
          bidAskSpreadBps: 0.8,
          fundingRateIntervalPct: 0.003,
          fundingIntervalsPerDay: 24,
          annualizedFundingPct: 26.28,
          openInterestUsd: 58_000_000,
          rwaId: 'spacex',
          isLiquidEnough: true,
          takerFeeBps: 4.5,
        },
        {
          contractKey: 'Backpack Futures:SPCX.US_USDC_PERP',
          venue: 'Backpack Futures',
          symbol: 'SPCX.US_USDC_PERP',
          lastPriceUsd: 131.69,
          indexPriceUsd: 131.4,
          basisPct: 1.51,
          bidAskSpreadBps: 0.8,
          fundingRateIntervalPct: 0.012,
          fundingIntervalsPerDay: 24,
          annualizedFundingPct: 105.12,
          openInterestUsd: 1_580_000,
          rwaId: 'spacex',
          isLiquidEnough: true,
          takerFeeBps: 5.0,
        },
      ],
    });
    spcxRichCarryRow.bestPerp = spcxRichCarryRow.allPerps[0];

    const presetsWithSignFlip = buildDynamicScenarioPresets([
      mcdSignFlipRow,
      antRow,
      aaplFlatRow,
      spcxRichCarryRow,
    ]);

    // Preset #2 binds MCDx Sign-Flip
    expect(presetsWithSignFlip[1].symbol).toBe('MCDx');
    expect(presetsWithSignFlip[1].title).toBe('Dividend Sign-Flip Audit');
    expect(presetsWithSignFlip[1].subtitle).toContain('1.0261x');

    // Preset #3 dynamically reflects $2,248 IO:ANTH trap price (never hardcoded $2,050)
    expect(presetsWithSignFlip[2].subtitle).toContain('$2,248 IO:ANTH');
    expect(presetsWithSignFlip[2].subtitle).not.toContain('2,050');

    // Preset #4 picks SPCXx + Backpack SPCX.US_USDC_PERP with 10m cooldown (not negative-edge AAPLx)
    expect(presetsWithSignFlip[3].symbol).toBe('SPCXx');
    expect(presetsWithSignFlip[3].preferredPerpKey).toBe(
      'Backpack Futures:SPCX.US_USDC_PERP'
    );
    expect(presetsWithSignFlip[3].cooldownMinutes).toBe(10);
    expect(presetsWithSignFlip[3].notionalUsd).toBe(25_000);

    // Fallback check when NO row triggers DIVIDEND_SIGN_FLIP -> honest 'Dividend Accrual Calibration'
    const mcdDriftOnly = {
      ...mcdSignFlipRow,
      uncalibratedSpreadPct: 2.1,
      trueSpreadPct: 0.8,
      anomalyType: 'DIVIDEND_DRIFT' as const,
    };
    const presetsNoFlip = buildDynamicScenarioPresets([
      mcdDriftOnly,
      antRow,
      aaplFlatRow,
    ]);
    expect(presetsNoFlip[1].symbol).toBe('MCDx');
    expect(presetsNoFlip[1].title).toBe('Dividend Accrual Calibration');
    expect(presetsNoFlip[1].subtitle).not.toContain('flips apparent');

    // Reverse Cash-and-Carry SELL fallback when all BUY perps have negative basis + negative funding
    const backwardatedCrcl = makeMockRow('CRCLx', {
      calibratedDexPriceUsd: 44.5,
      cgMarketPriceUsd: 44.45,
      poolReserveUsd: 2_200_000,
      poolVolume24hUsd: 5_000_000,
      allPerps: [
        {
          contractKey: 'Hyperliquid:XYZ:CRCL-USD',
          venue: 'Hyperliquid',
          symbol: 'XYZ:CRCL-USD',
          lastPriceUsd: 43.9,
          indexPriceUsd: 44.4,
          basisPct: -1.35,
          bidAskSpreadBps: 1.5,
          fundingRateIntervalPct: -0.005,
          fundingIntervalsPerDay: 24,
          annualizedFundingPct: -43.8,
          openInterestUsd: 22_000_000,
          rwaId: 'circle-internet-group',
          isLiquidEnough: true,
          takerFeeBps: 4.5,
        },
      ],
    });
    backwardatedCrcl.bestPerp = backwardatedCrcl.allPerps[0];

    const presetsBackwardated = buildDynamicScenarioPresets([
      mcdDriftOnly,
      antRow,
      aaplFlatRow,
      backwardatedCrcl,
    ]);
    expect(presetsBackwardated[3].symbol).toBe('CRCLx');
    expect(presetsBackwardated[3].side).toBe('SELL');
    expect(presetsBackwardated[3].preferredPerpKey).toBe(
      'Hyperliquid:XYZ:CRCL-USD'
    );
  });
});

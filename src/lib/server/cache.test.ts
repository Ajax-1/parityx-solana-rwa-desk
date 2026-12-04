import { beforeEach, describe, expect, it } from 'vitest';
import { getAssetBySymbol } from '../assets';
import { matchPerpVenuesForAsset } from '../math/perpMatcher';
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
});

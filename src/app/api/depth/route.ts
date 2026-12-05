import { NextRequest, NextResponse } from 'next/server';
import {
  getAssetBySymbol,
  SOLANA_USDC_DECIMALS,
  SOLANA_USDC_MINT,
  XSTOCK_ASSETS,
} from '@/lib/assets';
import {
  computeHourlyLogReturnVolatility,
  computeJupiterExecutionMetrics,
  detectLiquidityCliff,
  estimateNaiveConstantProductSlippagePct,
  usdNotionalToRawSellUnits,
} from '@/lib/math/parityEngine';
import { checkIpRateLimit, fetchWithCache } from '@/lib/server/cache';
import {
  getSolanaOnchainMultiTokens,
  getSolanaPoolHourlyOhlcv,
} from '@/lib/server/coingecko';
import {
  extractRouteSummary,
  fetchJupiterQuote,
  getToken2022MintTelemetryMap,
} from '@/lib/server/solanaRpc';
import {
  DepthApiResponse,
  HourlyChartPoint,
  QuoteLadderRung,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

const STANDARD_LADDER_USD = [100, 1_000, 5_000, 10_000, 25_000, 50_000];

export async function GET(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rl = checkIpRateLimit(`depth:${ip}`, 90);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${rl.resetInSeconds}s.` },
      { status: 429 }
    );
  }

  const symbolParam = req.nextUrl.searchParams.get('symbol') || 'NVDAx';
  const sideParam =
    req.nextUrl.searchParams.get('side')?.toUpperCase() === 'SELL'
      ? 'SELL'
      : 'BUY';
  const customNotionalRaw = Number(
    req.nextUrl.searchParams.get('notional') || 10_000
  );
  const customNotional =
    Number.isFinite(customNotionalRaw) && customNotionalRaw >= 50
      ? Math.min(250_000, Math.round(customNotionalRaw))
      : 10_000;

  const asset = getAssetBySymbol(symbolParam);
  if (!asset) {
    return NextResponse.json(
      { error: `Unknown xStock symbol: ${symbolParam}` },
      { status: 400 }
    );
  }

  try {
    const isStandardNotional = STANDARD_LADDER_USD.includes(customNotional);
    const cacheKey = isStandardNotional
      ? `api:depth:std:${asset.symbol}:${sideParam}`
      : `api:depth:${asset.symbol}:${sideParam}:${customNotional}`;

    const cached = await fetchWithCache<DepthApiResponse>(
      cacheKey,
      45_000,
      async () => {
        const allMints = XSTOCK_ASSETS.map((a) => a.solanaMint);
        const [t22Map, onchainMulti] = await Promise.all([
          getToken2022MintTelemetryMap(XSTOCK_ASSETS),
          getSolanaOnchainMultiTokens(allMints),
        ]);

        const t22 = t22Map.get(asset.solanaMint)!;
        const mult = t22.activeMultiplier;
        const ocEntry = (onchainMulti.data.data ?? []).find(
          (entry) => entry.attributes.address === asset.solanaMint
        );
        const poolReserveUsd = Number(
          ocEntry?.attributes?.total_reserve_in_usd ?? 0
        );
        const rawPoolPrice = Number(ocEntry?.attributes?.price_usd ?? 0);
        const approxCalibratedRef =
          rawPoolPrice > 0 && mult > 0 ? rawPoolPrice / mult : 100;
        const topPoolId =
          ocEntry?.relationships?.top_pools?.data?.[0]?.id?.replace(
            /^solana_/,
            ''
          ) ?? null;

        const allNotionals = isStandardNotional
          ? [...STANDARD_LADDER_USD]
          : [...STANDARD_LADDER_USD, customNotional].sort((a, b) => a - b);

        const inputMint =
          sideParam === 'BUY' ? SOLANA_USDC_MINT : asset.solanaMint;
        const outputMint =
          sideParam === 'BUY' ? asset.solanaMint : SOLANA_USDC_MINT;

        // Sliding 3-worker concurrency pool + targeted missing-rung recovery so a single 429 never stalls 20-30s or drops a rung
        const quoteSingleRung = async (
          notional: number,
          isAnchorOrTarget: boolean,
          maxAttempts: number
        ) => {
          const amountRaw =
            sideParam === 'BUY'
              ? String(
                  Math.round(notional * Math.pow(10, SOLANA_USDC_DECIMALS))
                )
              : usdNotionalToRawSellUnits(
                  notional,
                  approxCalibratedRef,
                  mult,
                  asset.decimals
                );
          return fetchJupiterQuote({
            inputMint,
            outputMint,
            amountRaw,
            slippageBps: notional >= 25_000 ? 300 : 150,
            timeoutMs: isAnchorOrTarget ? 3_200 : 2_800,
            maxAttempts,
            ttlMs: 45_000,
          });
        };

        const quoteAllRungs = async () => {
          const results = new Array<{
            notional: number;
            q: Awaited<ReturnType<typeof fetchJupiterQuote>> | null;
          }>(allNotionals.length);
          let cursor = 0;
          const workerCount = Math.min(3, allNotionals.length);

          await Promise.all(
            Array.from({ length: workerCount }, async (_, workerIdx) => {
              if (workerIdx > 0) {
                await new Promise((r) => setTimeout(r, workerIdx * 60));
              }
              while (true) {
                const idx = cursor++;
                if (idx >= allNotionals.length) break;
                const notional = allNotionals[idx];
                const isAnchorOrTarget =
                  idx === 0 || notional === customNotional;
                try {
                  const q = await quoteSingleRung(notional, isAnchorOrTarget, 2);
                  results[idx] = { notional, q };
                } catch {
                  results[idx] = { notional, q: null };
                }
              }
            })
          );

          // If 1–2 rungs missed due to a momentary burst 429 while others succeeded, recover them after a 480ms cooldown
          const missingIndices = results
            .map((item, idx) => (item?.q === null ? idx : -1))
            .filter((idx) => idx >= 0);
          if (
            missingIndices.length > 0 &&
            missingIndices.length < allNotionals.length
          ) {
            await new Promise((r) => setTimeout(r, 480));
            for (const idx of missingIndices) {
              const notional = allNotionals[idx];
              try {
                const q = await quoteSingleRung(notional, true, 1);
                results[idx] = { notional, q };
              } catch {
                // Keep null if upstream genuinely has no route at this size
              }
            }
          }

          return results;
        };

        const [rawQuotes, ohlcvRes] = await Promise.all([
          quoteAllRungs(),
          topPoolId
            ? getSolanaPoolHourlyOhlcv(topPoolId).catch(() => null)
            : Promise.resolve(null),
        ]);

        const validQuotes = rawQuotes.filter(
          (item): item is { notional: number; q: NonNullable<typeof item.q> } =>
            item.q !== null
        );

        if (validQuotes.length === 0) {
          throw new Error(
            `No executable Jupiter liquidity routes returned for ${asset.symbol}`
          );
        }

        // Micro rung ($100 / <=$1,000) establishes calibrated top-of-book mid reference; never anchor mid to a slipped >=$5k rung
        const firstItem = validQuotes[0];
        const firstMetrics = computeJupiterExecutionMetrics({
          side: sideParam,
          notionalUsd: firstItem.notional,
          inAmountRaw: firstItem.q.inAmount,
          outAmountRaw: firstItem.q.outAmount,
          tokenDecimals: asset.decimals,
          usdcDecimals: SOLANA_USDC_DECIMALS,
          activeMultiplier: mult,
          jupPriceImpactDecimal: firstItem.q.priceImpactPct,
          topOfBookCalibratedPriceUsd: 0,
        });
        const topOfBookPriceUsd =
          firstItem.notional <= 1_000
            ? firstMetrics.calibratedExecPriceUsd
            : approxCalibratedRef;

        let prevImpact: number | null = null;
        let cliffDetectedAtUsd: number | null = null;

        const builtRungs: QuoteLadderRung[] = validQuotes.map((item) => {
          const metrics = computeJupiterExecutionMetrics({
            side: sideParam,
            notionalUsd: item.notional,
            inAmountRaw: item.q.inAmount,
            outAmountRaw: item.q.outAmount,
            tokenDecimals: asset.decimals,
            usdcDecimals: SOLANA_USDC_DECIMALS,
            activeMultiplier: mult,
            jupPriceImpactDecimal: item.q.priceImpactPct,
            topOfBookCalibratedPriceUsd: topOfBookPriceUsd,
          });
          const naiveImpact = estimateNaiveConstantProductSlippagePct(
            item.notional,
            poolReserveUsd
          );
          const isCliff = detectLiquidityCliff(
            metrics.effectiveImpactPct,
            prevImpact
          );
          if (isCliff && cliffDetectedAtUsd === null) {
            cliffDetectedAtUsd = item.notional;
          }
          prevImpact = metrics.effectiveImpactPct;

          const { hops, dominantVenue } = extractRouteSummary(item.q);

          return {
            notionalUsd: item.notional,
            inAmountRaw: item.q.inAmount,
            outAmountRaw: item.q.outAmount,
            rawTokensOut: metrics.rawTokens,
            calibratedSharesOut: metrics.calibratedShares,
            uncalibratedExecPriceUsd: metrics.uncalibratedExecPriceUsd,
            calibratedExecPriceUsd: metrics.calibratedExecPriceUsd,
            jupiterRouteImpactPct: metrics.jupiterRouteImpactPct,
            empiricalSlippagePct: metrics.empiricalSlippagePct,
            effectiveImpactPct: metrics.effectiveImpactPct,
            naiveConstantProductImpactPct: naiveImpact,
            isLiquidityCliff: isCliff,
            routeSummary: hops,
            dominantVenue,
          };
        });

        const standardLadder = builtRungs.filter((r) =>
          STANDARD_LADDER_USD.includes(r.notionalUsd)
        );
        const customQuote =
          builtRungs.find((r) => r.notionalUsd === customNotional) ?? null;

        // Parse hourly OHLCV candles [timestamp, open, high, low, close, volume]
        const rawOhlcv = ohlcvRes?.data?.data?.attributes?.ohlcv_list ?? [];
        const sortedOhlcv = [...rawOhlcv].sort((a, b) => a[0] - b[0]);

        const hourlySeries: HourlyChartPoint[] = sortedOhlcv
          .filter((c) => Number.isFinite(c[4]) && c[4] > 0)
          .map((c) => ({
            timestampUnix: c[0],
            isoTime: new Date(c[0] * 1000).toISOString(),
            rawPoolCloseUsd: c[4],
            calibratedPoolCloseUsd: mult > 0 ? c[4] / mult : c[4],
            volumeUsd: Number.isFinite(c[5]) ? c[5] : 0,
          }));

        const volStats = computeHourlyLogReturnVolatility(
          hourlySeries.map((p) => p.calibratedPoolCloseUsd)
        );

        return {
          symbol: asset.symbol,
          side: sideParam,
          activeMultiplier: mult,
          poolReserveUsd,
          topOfBookPriceUsd,
          ladder: standardLadder,
          customQuote,
          cliffDetectedAtUsd,
          hourlySeries,
          empiricalHourlyVolPct: volStats.hourlyVolPct,
          annualizedVolPct: volStats.annualizedVolPct,
          insufficientVolSample: volStats.insufficientSample,
          fetchedAtIso: new Date().toISOString(),
        };
      },
      30 * 60 * 1000,
      (res) =>
        res.ladder.length === STANDARD_LADDER_USD.length &&
        (isStandardNotional || res.customQuote !== null)
    );

    const resolvedCustomQuote = isStandardNotional
      ? cached.data.ladder.find((r) => r.notionalUsd === customNotional) ?? null
      : cached.data.customQuote;
    const isCompleteLadder =
      cached.data.ladder.length === STANDARD_LADDER_USD.length &&
      resolvedCustomQuote !== null;

    return NextResponse.json(
      {
        ...cached.data,
        customQuote: resolvedCustomQuote,
      },
      {
        headers: {
          'Cache-Control': isCompleteLadder
            ? 'public, s-maxage=45, stale-while-revalidate=120'
            : 'no-store',
        },
      }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to compute liquidity depth';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

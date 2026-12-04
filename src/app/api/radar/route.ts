import { NextRequest, NextResponse } from 'next/server';
import { XSTOCK_ASSETS } from '@/lib/assets';
import {
  classifyUsEquitySession,
  computeParityMetrics,
} from '@/lib/math/parityEngine';
import {
  matchPerpVenuesForAsset,
  TaggedDerivativeTicker,
} from '@/lib/math/perpMatcher';
import { checkIpRateLimit, fetchWithCache } from '@/lib/server/cache';
import {
  getDerivativesExchangeTickers,
  getSolanaOnchainMultiTokens,
  getSolSpotPriceUsd,
  getXStocksMarketSnapshot,
} from '@/lib/server/coingecko';
import { resolveAllBenchmarks } from '@/lib/server/equityBenchmark';
import {
  getSolanaNetworkPulse,
  getToken2022MintTelemetryMap,
} from '@/lib/server/solanaRpc';
import { ParityAssetRow, PerpVenueQuote, RadarApiResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

function getClientIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'local'
  );
}

export async function GET(req: NextRequest) {
  const rl = checkIpRateLimit(`radar:${getClientIp(req)}`, 90);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${rl.resetInSeconds}s.` },
      { status: 429 }
    );
  }

  try {
    const radarCached = await fetchWithCache<Omit<RadarApiResponse, 'cacheMeta'>>(
      'api:radar:v1',
      30_000,
      async () => {
        const mints = XSTOCK_ASSETS.map((a) => a.solanaMint);
        const coinIds = XSTOCK_ASSETS.map((a) => a.coinId);

        const [
          onchainRes,
          marketsRes,
          bpRes,
          hlRes,
          token2022Map,
          networkPulse,
          solPriceUsd,
        ] = await Promise.all([
          getSolanaOnchainMultiTokens(mints),
          getXStocksMarketSnapshot(coinIds),
          getDerivativesExchangeTickers('backpack-futures').catch(() => ({
            data: { name: 'Backpack', tickers: [] },
            fromCache: false,
            staleFallback: true,
            cachedAtIso: new Date().toISOString(),
          })),
          getDerivativesExchangeTickers('hyperliquid').catch(() => ({
            data: { name: 'Hyperliquid', tickers: [] },
            fromCache: false,
            staleFallback: true,
            cachedAtIso: new Date().toISOString(),
          })),
          getToken2022MintTelemetryMap(XSTOCK_ASSETS),
          getSolanaNetworkPulse(),
          getSolSpotPriceUsd(),
        ]);

        const onchainByMint = new Map(
          (onchainRes.data.data ?? []).map((entry) => [
            entry.attributes.address,
            entry,
          ])
        );
        const cgByCoinId = new Map(
          (marketsRes.data ?? []).map((coin) => [coin.id, coin])
        );

        const taggedDerivs: TaggedDerivativeTicker[] = [
          ...(bpRes.data.tickers ?? []).map((t) => ({
            ...t,
            venue: 'Backpack Futures' as const,
          })),
          ...(hlRes.data.tickers ?? []).map((t) => ({
            ...t,
            venue: 'Hyperliquid' as const,
          })),
        ];

        // First pass: compute calibrated spot and match perp venues per asset
        const perpBySymbol = new Map<string, PerpVenueQuote[]>();
        const cgPriceBySymbol = new Map<
          string,
          { price: number; updatedIso: string }
        >();
        const prelimMap = new Map<
          string,
          {
            rawPoolPriceUsd: number;
            calibratedSpotUsd: number;
            cgMarketPriceUsd: number | null;
            vol24hUsd: number;
            reserveUsd: number;
            topPoolAddress: string | null;
            perpMatch: ReturnType<typeof matchPerpVenuesForAsset>;
          }
        >();

        for (const asset of XSTOCK_ASSETS) {
          const oc = onchainByMint.get(asset.solanaMint);
          const cg = cgByCoinId.get(asset.coinId);
          const t22 = token2022Map.get(asset.solanaMint)!;

          const cgPrice =
            typeof cg?.current_price === 'number' && cg.current_price > 0
              ? cg.current_price
              : null;

          if (cgPrice) {
            cgPriceBySymbol.set(asset.symbol, {
              price: cgPrice,
              updatedIso: cg?.last_updated || new Date().toISOString(),
            });
          }

          const rawPool = Number(oc?.attributes?.price_usd ?? 0);
          const effectiveRawPool =
            Number.isFinite(rawPool) && rawPool > 0
              ? rawPool
              : cgPrice
              ? cgPrice * t22.activeMultiplier
              : 0;
          const calibratedSpotUsd =
            t22.activeMultiplier > 0
              ? effectiveRawPool / t22.activeMultiplier
              : effectiveRawPool;

          const perpMatch = matchPerpVenuesForAsset(
            asset,
            calibratedSpotUsd,
            taggedDerivs
          );
          perpBySymbol.set(asset.symbol, perpMatch.validPerps);

          const rawTopPool = oc?.relationships?.top_pools?.data?.[0]?.id ?? null;
          prelimMap.set(asset.symbol, {
            rawPoolPriceUsd: effectiveRawPool,
            calibratedSpotUsd,
            cgMarketPriceUsd: cgPrice,
            vol24hUsd:
              Number(oc?.attributes?.volume_usd?.h24 ?? 0) ||
              Number(cg?.total_volume ?? 0),
            reserveUsd: Number(oc?.attributes?.total_reserve_in_usd ?? 0),
            topPoolAddress: rawTopPool ? rawTopPool.replace(/^solana_/, '') : null,
            perpMatch,
          });
        }

        const benchmarkBySymbol = await resolveAllBenchmarks(
          XSTOCK_ASSETS,
          perpBySymbol,
          cgPriceBySymbol
        );

        const rows: ParityAssetRow[] = XSTOCK_ASSETS.map((asset) => {
          const t22 = token2022Map.get(asset.solanaMint)!;
          const prelim = prelimMap.get(asset.symbol)!;
          const benchmark = benchmarkBySymbol.get(asset.symbol)!;

          const parity = computeParityMetrics({
            rawPoolPriceUsd: prelim.rawPoolPriceUsd,
            activeMultiplier: t22.activeMultiplier,
            benchmarkPriceUsd: benchmark.priceUsd,
          });

          return {
            asset,
            token2022: t22,
            rawPoolPriceUsd: prelim.rawPoolPriceUsd,
            calibratedDexPriceUsd: parity.calibratedDexPriceUsd,
            cgMarketPriceUsd: prelim.cgMarketPriceUsd,
            poolVolume24hUsd: prelim.vol24hUsd,
            poolReserveUsd: prelim.reserveUsd,
            topPoolAddress: prelim.topPoolAddress,
            benchmark,
            uncalibratedSpreadPct: parity.uncalibratedSpreadPct,
            trueSpreadPct: parity.trueSpreadPct,
            trueSpreadBps: parity.trueSpreadBps,
            illusionDeltaBps: parity.illusionDeltaBps,
            anomalyType: parity.anomalyType,
            bestPerp: prelim.perpMatch.bestPerp,
            allPerps: prelim.perpMatch.validPerps,
            blockedTraps: prelim.perpMatch.blockedTraps,
          };
        });

        const estimatedTxFeeUsd =
          (networkPulse.estimatedTxFeeLamports / 1e9) * solPriceUsd;

        return {
          rows,
          network: {
            slot: networkPulse.slot,
            blockhash: networkPulse.blockhash,
            medianPriorityFeeMicroLamports:
              networkPulse.medianPriorityFeeMicroLamports,
            estimatedTxFeeUsd,
            solPriceUsd,
            rpcEndpoint: networkPulse.rpcEndpoint,
          },
          usMarketSession: classifyUsEquitySession(new Date()),
        };
      }
    );

    const nowMs = Date.now();
    const freshRows = radarCached.data.rows.map((r) => {
      const tsMs = new Date(r.benchmark.quoteTimestampIso).getTime();
      const liveAgeSeconds = Number.isFinite(tsMs)
        ? Math.max(0, Math.round((nowMs - tsMs) / 1000))
        : r.benchmark.ageSeconds;
      return {
        ...r,
        benchmark: {
          ...r.benchmark,
          ageSeconds: liveAgeSeconds,
        },
      };
    });

    const payload: RadarApiResponse = {
      ...radarCached.data,
      rows: freshRows,
      usMarketSession: classifyUsEquitySession(new Date(nowMs)),
      cacheMeta: {
        cachedAtIso: radarCached.cachedAtIso,
        ttlSeconds: 30,
        fromCache: radarCached.fromCache,
        staleFallback: radarCached.staleFallback,
      },
    };

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to build ParityX radar snapshot';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

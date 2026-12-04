import {
  BlockedPerpTrap,
  PerpVenueQuote,
  XStockAssetConfig,
} from '../types';
import { CgDerivativeTicker } from '../server/coingecko';
import { formatUnsignedUsd } from './parityEngine';

export interface TaggedDerivativeTicker extends CgDerivativeTicker {
  venue: 'Backpack Futures' | 'Hyperliquid';
}

const MIN_INSTITUTIONAL_OI_USD = 10_000;

function extractUnderlyingCode(rawSymbol: string, rawBase: string): string {
  const cleanSym = (rawSymbol || rawBase || '').toUpperCase();
  // Backpack: AAPL.US_USDC_PERP -> AAPL
  if (cleanSym.includes('.US')) {
    return cleanSym.split('.US')[0].replace(/[^A-Z0-9]/g, '');
  }
  // Hyperliquid: IO:NVDA-USD, PARA:ANTH-USD, XYZ:SPCX-USD -> NVDA, ANTH, SPCX
  const afterColon = cleanSym.includes(':') ? cleanSym.split(':')[1] : cleanSym;
  return afterColon.split(/[-_]/)[0].replace(/[^A-Z0-9]/g, '');
}

function tickerMatchesUnderlyingSymbol(
  asset: XStockAssetConfig,
  code: string
): boolean {
  const target = asset.underlyingTicker.toUpperCase();
  if (code === target) return true;
  if (target === 'ANT' && code === 'ANTH') return true;
  if (target === 'SPCX' && (code === 'SPACEX' || code === 'SPCX')) return true;
  return false;
}

/**
 * Matches Backpack Futures & Hyperliquid perpetual contracts to an xStock asset using strict
 * `rwa_id` foreign-key isomorphism, share-class unit sanity checks, and a $10,000 Open Interest floor.
 */
export function matchPerpVenuesForAsset(
  asset: XStockAssetConfig,
  calibratedSpotUsd: number,
  tickers: TaggedDerivativeTicker[]
): {
  validPerps: PerpVenueQuote[];
  bestPerp: PerpVenueQuote | null;
  blockedTraps: BlockedPerpTrap[];
} {
  const validPerps: PerpVenueQuote[] = [];
  const blockedTraps: BlockedPerpTrap[] = [];

  for (const t of tickers) {
    if (!Number.isFinite(t.last) || t.last <= 0) continue;

    const code = extractUnderlyingCode(t.symbol, t.base);
    const rwaMatch = Boolean(asset.rwaId && t.rwa_id && t.rwa_id === asset.rwaId);
    const trapRwaMatch = Boolean(
      asset.trapRwaIds && t.rwa_id && asset.trapRwaIds.includes(t.rwa_id)
    );
    const symbolMatch = tickerMatchesUnderlyingSymbol(asset, code);

    if (!rwaMatch && !trapRwaMatch && !symbolMatch) {
      continue;
    }

    const oiUsd = Number.isFinite(t.open_interest_usd) ? Number(t.open_interest_usd) : 0;

    // 1. Explicit non-isomorphic RWA ID trap (e.g. `anthropic-pre-ipo` $2,050 vs `anthropic` $114)
    if (trapRwaMatch) {
      blockedTraps.push({
        venue: t.venue,
        symbol: t.symbol,
        lastPriceUsd: t.last,
        rwaId: t.rwa_id ?? null,
        openInterestUsd: oiUsd,
        reason: 'NON_ISOMORPHIC_SHARE_CLASS',
        detail: `Share-class mismatch (${t.rwa_id} quotes ${formatUnsignedUsd(t.last)} vs ${formatUnsignedUsd(calibratedSpotUsd)} xStock unit)`,
      });
      continue;
    }

    // 2. If rwa_id is different and non-null, skip or flag if symbol collided
    if (asset.rwaId && t.rwa_id && t.rwa_id !== asset.rwaId) {
      blockedTraps.push({
        venue: t.venue,
        symbol: t.symbol,
        lastPriceUsd: t.last,
        rwaId: t.rwa_id,
        openInterestUsd: oiUsd,
        reason: 'NON_ISOMORPHIC_SHARE_CLASS',
        detail: `Foreign rwa_id=${t.rwa_id} does not match ${asset.rwaId}`,
      });
      continue;
    }

    // 3. Unit dimension sanity check (>85% divergence from calibrated spot indicates different share lot)
    if (calibratedSpotUsd > 0) {
      const ratio = t.last / calibratedSpotUsd;
      if (ratio > 1.85 || ratio < 0.45) {
        blockedTraps.push({
          venue: t.venue,
          symbol: t.symbol,
          lastPriceUsd: t.last,
          rwaId: t.rwa_id ?? null,
          openInterestUsd: oiUsd,
          reason: 'NON_ISOMORPHIC_SHARE_CLASS',
          detail: `Non-isomorphic lot price (${formatUnsignedUsd(t.last)} vs ${formatUnsignedUsd(calibratedSpotUsd)} spot)`,
        });
        continue;
      }
    }

    const isLiquidEnough = oiUsd >= MIN_INSTITUTIONAL_OI_USD;
    if (!isLiquidEnough) {
      blockedTraps.push({
        venue: t.venue,
        symbol: t.symbol,
        lastPriceUsd: t.last,
        rwaId: t.rwa_id ?? null,
        openInterestUsd: oiUsd,
        reason: 'INSUFFICIENT_OPEN_INTEREST',
        detail: `Open Interest $${Math.round(oiUsd).toLocaleString('en-US')} below $${MIN_INSTITUTIONAL_OI_USD.toLocaleString('en-US')} floor`,
      });
    }

    const indexPriceUsd =
      typeof t.index === 'number' && t.index > 0 ? t.index : calibratedSpotUsd || t.last;
    // Direct basis vs calibrated Solana spot: positive when Perp trades at a premium to Solana xStock
    const basisPct =
      calibratedSpotUsd > 0
        ? ((t.last - calibratedSpotUsd) / calibratedSpotUsd) * 100
        : typeof t.index_basis_percentage === 'number'
        ? -t.index_basis_percentage
        : 0;

    // Both Hyperliquid and Backpack Futures settle funding hourly (24 intervals/day)
    const fundingRateIntervalPct =
      typeof t.funding_rate === 'number' && Number.isFinite(t.funding_rate)
        ? t.funding_rate
        : 0;
    const fundingIntervalsPerDay = 24;
    const annualizedFundingPct = fundingRateIntervalPct * fundingIntervalsPerDay * 365;

    // CoinGecko `/derivatives/exchanges` `bid_ask_spread` is decimal fraction `(ask - bid) / ask`
    const rawSpread = Number(t.bid_ask_spread);
    const bidAskSpreadBps =
      Number.isFinite(rawSpread) && rawSpread > 0 && rawSpread < 0.25
        ? rawSpread * 10_000
        : 4.0;

    validPerps.push({
      contractKey: `${t.venue}:${t.symbol}`,
      venue: t.venue,
      symbol: t.symbol,
      lastPriceUsd: t.last,
      indexPriceUsd,
      basisPct,
      bidAskSpreadBps,
      fundingRateIntervalPct,
      fundingIntervalsPerDay,
      annualizedFundingPct,
      openInterestUsd: oiUsd,
      rwaId: t.rwa_id ?? null,
      isLiquidEnough,
      takerFeeBps: t.venue === 'Hyperliquid' ? 4.5 : 5.0,
    });
  }

  validPerps.sort((a, b) => {
    if (a.isLiquidEnough !== b.isLiquidEnough) return a.isLiquidEnough ? -1 : 1;
    return b.openInterestUsd - a.openInterestUsd;
  });

  const bestPerp = validPerps.find((p) => p.isLiquidEnough) ?? null;

  return { validPerps, bestPerp, blockedTraps };
}

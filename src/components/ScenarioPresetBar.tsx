'use client';

import React from 'react';
import {
  GitDiff,
  Lightning,
  Scales,
  WarningDiamond,
} from '@phosphor-icons/react';
import {
  estimateNaiveConstantProductSlippagePct,
  formatSignedPct,
  formatUnsignedUsd,
} from '@/lib/math/parityEngine';
import { HedgeMode, ParityAssetRow, PerpVenueQuote } from '@/lib/types';

export interface ScenarioPreset {
  id: string;
  title: string;
  subtitle: string;
  symbol: string;
  side?: 'BUY' | 'SELL';
  notionalUsd: number;
  hedgeMode: HedgeMode;
  cooldownMinutes: number;
  preferredPerpKey?: string;
}

interface CarryPresetCandidate {
  row: ParityAssetRow;
  perp: PerpVenueQuote;
  side: 'BUY' | 'SELL';
  conservativeNetEdgeBps: number;
  rankingScore: number;
}

function selectBestCashAndCarryCandidate(
  rows: ParityAssetRow[]
): CarryPresetCandidate | null {
  if (rows.length === 0) return null;

  const nonDedicatedRows = rows.filter(
    (r) =>
      r.asset.symbol !== 'SNDKx' &&
      r.asset.symbol !== 'ANTx' &&
      !r.token2022.isPaused
  );

  const deepLiquidRows = nonDedicatedRows.filter(
    (r) =>
      r.poolReserveUsd >= 150_000 &&
      r.poolVolume24hUsd >= 100_000 &&
      r.allPerps.some((p) => p.isLiquidEnough)
  );
  const midLiquidRows =
    deepLiquidRows.length > 0
      ? deepLiquidRows
      : nonDedicatedRows.filter(
          (r) =>
            (r.poolReserveUsd >= 50_000 || r.poolVolume24hUsd >= 50_000) &&
            r.allPerps.some((p) => p.isLiquidEnough)
        );
  const candidateRows =
    midLiquidRows.length > 0
      ? midLiquidRows
      : rows.filter(
          (r) =>
            !r.token2022.isPaused && r.allPerps.some((p) => p.isLiquidEnough)
        );

  const evaluateDirection = (
    side: 'BUY' | 'SELL'
  ): CarryPresetCandidate | null => {
    let bestDir: CarryPresetCandidate | null = null;

    for (const row of candidateRows) {
      if (row.calibratedDexPriceUsd <= 0) continue;
      const hasAlignedCgRef =
        typeof row.cgMarketPriceUsd === 'number' &&
        row.cgMarketPriceUsd > 0 &&
        Math.abs(row.cgMarketPriceUsd - row.calibratedDexPriceUsd) /
          row.calibratedDexPriceUsd <
          0.08;

      const estDexSlip10kBps = Math.max(
        8,
        Math.min(
          55,
          estimateNaiveConstantProductSlippagePct(10_000, row.poolReserveUsd) *
            15
        )
      );

      for (const perp of row.allPerps) {
        if (!perp.isLiquidEnough || perp.lastPriceUsd <= 0) continue;

        if (side === 'BUY') {
          const boundedCgAsk =
            hasAlignedCgRef && row.cgMarketPriceUsd
              ? perp.indexPriceUsd > 0
                ? Math.min(row.cgMarketPriceUsd, perp.indexPriceUsd * 1.003)
                : row.cgMarketPriceUsd
              : row.calibratedDexPriceUsd;
          const conservativeSpotUsd = Math.max(
            row.calibratedDexPriceUsd,
            boundedCgAsk
          );
          const rawBasisBps = perp.basisPct * 100;
          const conservativeBasisBps =
            ((perp.lastPriceUsd - conservativeSpotUsd) / conservativeSpotUsd) *
            10_000;
          const fundingCarry7dBps = perp.fundingRateIntervalPct * 24 * 7 * 100;
          const perpFrictionBps =
            perp.takerFeeBps * 2 + perp.bidAskSpreadBps / 2;

          const conservativeNetEdgeBps =
            conservativeBasisBps +
            fundingCarry7dBps -
            perpFrictionBps -
            estDexSlip10kBps;

          const dualPositiveBasisBonus =
            conservativeBasisBps >= 0 && rawBasisBps >= 0 ? 15 : 0;
          const oiDepthBonus = perp.openInterestUsd >= 100_000 ? 4 : 0;
          const rankingScore =
            conservativeNetEdgeBps + dualPositiveBasisBonus + oiDepthBonus;

          if (!bestDir || rankingScore > bestDir.rankingScore) {
            bestDir = {
              row,
              perp,
              side: 'BUY',
              conservativeNetEdgeBps,
              rankingScore,
            };
          }
        } else {
          // Reverse Cash-and-Carry fallback: Sell overpriced Solana xStock + Long discounted Perp
          const boundedCgBid =
            hasAlignedCgRef && row.cgMarketPriceUsd
              ? perp.indexPriceUsd > 0
                ? Math.max(row.cgMarketPriceUsd, perp.indexPriceUsd * 0.997)
                : row.cgMarketPriceUsd
              : row.calibratedDexPriceUsd;
          const conservativeSpotBidUsd = Math.min(
            row.calibratedDexPriceUsd,
            boundedCgBid
          );
          const rawReverseBasisBps = -perp.basisPct * 100;
          const conservativeBasisBps =
            ((conservativeSpotBidUsd - perp.lastPriceUsd) /
              conservativeSpotBidUsd) *
            10_000;
          const fundingCarry7dBps = -perp.fundingRateIntervalPct * 24 * 7 * 100;
          const perpFrictionBps =
            perp.takerFeeBps * 2 + perp.bidAskSpreadBps / 2;

          const conservativeNetEdgeBps =
            conservativeBasisBps +
            fundingCarry7dBps -
            perpFrictionBps -
            estDexSlip10kBps;

          const dualPositiveBasisBonus =
            conservativeBasisBps >= 0 && rawReverseBasisBps >= 0 ? 15 : 0;
          const oiDepthBonus = perp.openInterestUsd >= 100_000 ? 4 : 0;
          const rankingScore =
            conservativeNetEdgeBps + dualPositiveBasisBonus + oiDepthBonus;

          if (!bestDir || rankingScore > bestDir.rankingScore) {
            bestDir = {
              row,
              perp,
              side: 'SELL',
              conservativeNetEdgeBps,
              rankingScore,
            };
          }
        }
      }
    }

    return bestDir;
  };

  const bestBuy = evaluateDirection('BUY');
  if (bestBuy && bestBuy.conservativeNetEdgeBps > 0) {
    return bestBuy;
  }

  const bestSell = evaluateDirection('SELL');
  if (bestSell && bestSell.conservativeNetEdgeBps >= 20) {
    return bestSell;
  }

  return bestBuy ?? bestSell;
}

/**
 * Builds the 4 live scenario presets dynamically from real-time Stage 1 telemetry rows
 * so card copy, corporate-action state, trap prices, and Cash-and-Carry targets stay 100%
 * synchronized with live market conditions without stale hardcoded figures.
 */
export function buildDynamicScenarioPresets(
  rows: ParityAssetRow[]
): ScenarioPreset[] {
  // Preset #1: 8.0x Stock Split Illusion (SNDKx)
  const splitRow =
    rows.find((r) => r.asset.symbol === 'SNDKx') ??
    rows.find((r) => r.token2022.activeMultiplier >= 1.5);
  const splitMultLabel = splitRow
    ? splitRow.token2022.activeMultiplier.toFixed(1)
    : '8.0';
  const splitSymbol = splitRow?.asset.symbol ?? 'SNDKx';

  // Preset #2: Dividend Sign-Flip Audit (or honest Dividend Accrual Calibration when no row sign-flips)
  const signFlipRows = rows
    .filter((r) => r.anomalyType === 'DIVIDEND_SIGN_FLIP')
    .sort(
      (a, b) =>
        Math.abs(b.uncalibratedSpreadPct - b.trueSpreadPct) -
        Math.abs(a.uncalibratedSpreadPct - a.trueSpreadPct)
    );

  let preset2Symbol = 'MCDx';
  let preset2Title = 'Dividend Accrual Calibration';
  let preset2Subtitle =
    'Token-2022 scaledUiAmount dividend factor vs raw pool parity';

  if (signFlipRows.length > 0) {
    const flipRow = signFlipRows[0];
    const multStr = flipRow.token2022.activeMultiplier.toFixed(4);
    const flipDirection =
      flipRow.uncalibratedSpreadPct > 0 && flipRow.trueSpreadPct < 0
        ? 'flips apparent premium into true discount'
        : 'flips apparent discount into true premium';
    preset2Symbol = flipRow.asset.symbol;
    preset2Title = 'Dividend Sign-Flip Audit';
    preset2Subtitle = `${flipRow.asset.symbol} ${multStr}x accrual ${flipDirection}`;
  } else if (rows.length > 0) {
    const pureDividendRows = rows
      .filter(
        (r) =>
          r.token2022.activeMultiplier > 1.0005 &&
          r.token2022.activeMultiplier < 1.5 &&
          r.anomalyType !== 'SPLIT_ILLUSION'
      )
      .sort(
        (a, b) =>
          b.token2022.activeMultiplier - a.token2022.activeMultiplier
      );
    const anyAccrualRows =
      pureDividendRows.length > 0
        ? pureDividendRows
        : rows
            .filter(
              (r) =>
                r.token2022.activeMultiplier > 1.0005 &&
                r.token2022.activeMultiplier < 1.5
            )
            .sort(
              (a, b) =>
                b.token2022.activeMultiplier - a.token2022.activeMultiplier
            );
    const accrualRow =
      anyAccrualRows[0] ??
      rows.find((r) => r.asset.symbol === 'MCDx') ??
      rows[0];
    preset2Symbol = accrualRow.asset.symbol;
    preset2Title = 'Dividend Accrual Calibration';
    preset2Subtitle = `${accrualRow.asset.symbol} ${accrualRow.token2022.activeMultiplier.toFixed(4)}x on-chain dividend factor calibrates raw pool parity`;
  }

  // Preset #3: Unicorn $50k Depth & Trap Filter (dynamic IO:ANTH price without hardcoded $2,050)
  const antRow = rows.find((r) => r.asset.symbol === 'ANTx');
  const antHasLiquidPerp = antRow
    ? antRow.allPerps.some((p) => p.isLiquidEnough)
    : true;
  const shareClassTrap = antRow?.blockedTraps.find(
    (t) => t.reason === 'NON_ISOMORPHIC_SHARE_CLASS' && t.lastPriceUsd > 0
  );
  const preset3Subtitle = shareClassTrap
    ? `ANTx Prop-AMM routing + blocks ${formatUnsignedUsd(
        shareClassTrap.lastPriceUsd,
        0
      )} ${shareClassTrap.symbol.replace(/-USD$/i, '')} share-class trap`
    : 'ANTx Prop-AMM routing + blocks mismatched IO:ANTH share-class trap';

  // Preset #4: 24/7 Perp Cash-and-Carry (dynamically picks liquid asset + perp with highest positive net edge)
  const bestCarry = selectBestCashAndCarryCandidate(rows);
  const preset4Symbol = bestCarry?.row.asset.symbol ?? 'SPCXx';
  const preset4Side: 'BUY' | 'SELL' = bestCarry?.side ?? 'BUY';
  const preset4HasLiquidPerp = bestCarry
    ? true
    : rows.length === 0 ||
      Boolean(
        rows
          .find((r) => r.asset.symbol === preset4Symbol)
          ?.allPerps.some((p) => p.isLiquidEnough)
      );
  const preset4Notional =
    bestCarry &&
    bestCarry.conservativeNetEdgeBps >= 80 &&
    bestCarry.row.poolReserveUsd >= 1_500_000
      ? 25_000
      : 10_000;
  const preset4VenueShort = bestCarry
    ? bestCarry.perp.venue === 'Backpack Futures'
      ? 'Backpack'
      : bestCarry.perp.venue
    : 'CLOB';
  const preset4Subtitle = bestCarry
    ? `${bestCarry.row.asset.symbol} vs ${preset4VenueShort} ${bestCarry.perp.symbol} live basis & 7d carry`
    : 'Dynamic highest net-edge xStock vs 24/7 CLOB Perp basis & carry';

  return [
    {
      id: 'split-illusion',
      title: `${splitMultLabel}x Stock Split Illusion`,
      subtitle: `${splitSymbol} raw pool vs Token-2022 scaledUiAmount calibration`,
      symbol: splitSymbol,
      side: 'BUY',
      notionalUsd: 5_000,
      hedgeMode: 'SPOT_PARITY_CONVERGENCE',
      cooldownMinutes: 2,
    },
    {
      id: 'dividend-sign-flip',
      title: preset2Title,
      subtitle: preset2Subtitle,
      symbol: preset2Symbol,
      side: 'BUY',
      notionalUsd: 10_000,
      hedgeMode: 'SPOT_PARITY_CONVERGENCE',
      cooldownMinutes: 2,
    },
    {
      id: 'unicorn-cliff-stress',
      title: 'Unicorn $50k Depth & Trap Filter',
      subtitle: preset3Subtitle,
      symbol: 'ANTx',
      side: 'BUY',
      notionalUsd: 50_000,
      hedgeMode: antHasLiquidPerp
        ? 'PERP_CASH_AND_CARRY'
        : 'SPOT_PARITY_CONVERGENCE',
      cooldownMinutes: 3,
      preferredPerpKey: antRow?.bestPerp?.contractKey,
    },
    {
      id: 'bluechip-carry',
      title: '24/7 Perp Cash-and-Carry',
      subtitle: preset4Subtitle,
      symbol: preset4Symbol,
      side: preset4Side,
      notionalUsd: preset4Notional,
      hedgeMode: preset4HasLiquidPerp
        ? 'PERP_CASH_AND_CARRY'
        : 'SPOT_PARITY_CONVERGENCE',
      cooldownMinutes: 10,
      preferredPerpKey: bestCarry?.perp.contractKey,
    },
  ];
}

export const LIVE_SCENARIO_PRESETS: ScenarioPreset[] =
  buildDynamicScenarioPresets([]);

interface ScenarioPresetBarProps {
  rows: ParityAssetRow[];
  presets?: ScenarioPreset[];
  activeSymbol: string;
  activeNotional: number;
  activeOrderSide?: 'BUY' | 'SELL';
  activeHedgeMode?: HedgeMode;
  activePerpKey?: string;
  onSelectPreset: (preset: ScenarioPreset) => void;
}

export function ScenarioPresetBar({
  rows,
  presets,
  activeSymbol,
  activeNotional,
  activeOrderSide,
  activeHedgeMode,
  activePerpKey,
  onSelectPreset,
}: ScenarioPresetBarProps) {
  const rowMap = new Map(rows.map((r) => [r.asset.symbol, r]));
  const activePresets = React.useMemo(
    () => presets ?? buildDynamicScenarioPresets(rows),
    [presets, rows]
  );

  const getIcon = (id: string) => {
    switch (id) {
      case 'split-illusion':
        return <WarningDiamond size={14} className="text-desk-warn shrink-0" />;
      case 'dividend-sign-flip':
        return <GitDiff size={14} className="text-desk-accent shrink-0" />;
      case 'unicorn-cliff-stress':
        return <Lightning size={14} className="text-desk-down shrink-0" />;
      default:
        return <Scales size={14} className="text-desk-up shrink-0" />;
    }
  };

  return (
    <section
      aria-label="Live Market Verification Presets"
      className="w-full min-w-0 border-b border-desk-border bg-desk-bg"
    >
      <div className="mx-auto max-w-[1600px] px-4 py-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {activePresets.map((preset) => {
            const liveRow = rowMap.get(preset.symbol);
            const expectedSide = preset.side ?? 'BUY';
            const perpMatches =
              preset.hedgeMode !== 'PERP_CASH_AND_CARRY' ||
              !preset.preferredPerpKey ||
              !activePerpKey ||
              activePerpKey === preset.preferredPerpKey;
            const isSelected =
              activeSymbol === preset.symbol &&
              activeNotional === preset.notionalUsd &&
              (!activeOrderSide || activeOrderSide === expectedSide) &&
              (!activeHedgeMode || activeHedgeMode === preset.hedgeMode) &&
              perpMatches;

            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectPreset(preset)}
                className={`flex min-w-0 flex-col justify-between border px-3 py-2 text-left transition-colors active:translate-y-[1px] ${
                  isSelected
                    ? 'border-desk-accent bg-desk-elevated'
                    : 'border-desk-border bg-desk-panel hover:border-desk-borderStrong hover:bg-desk-hover'
                }`}
              >
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {getIcon(preset.id)}
                    <span className="truncate text-xs font-semibold text-desk-text">
                      {preset.title}
                    </span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap border border-desk-borderStrong bg-desk-bg px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-desk-muted">
                    {preset.symbol} · ${(preset.notionalUsd / 1000).toFixed(0)}k
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-desk-muted">
                  {preset.subtitle}
                </p>
                {liveRow && (
                  <div className="mt-1.5 flex items-center justify-between border-t border-desk-border/70 pt-1 font-mono text-[10px] tabular-nums">
                    <span className="text-desk-dim">
                      Mult:{' '}
                      <strong className="text-desk-text">
                        {liveRow.token2022.activeMultiplier.toFixed(4)}x
                      </strong>
                    </span>
                    <span>
                      True Spread:{' '}
                      <strong
                        className={
                          Math.round(liveRow.trueSpreadPct * 100) <= 0
                            ? 'text-desk-up'
                            : 'text-desk-warn'
                        }
                      >
                        {formatSignedPct(liveRow.trueSpreadPct)}
                      </strong>
                    </span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

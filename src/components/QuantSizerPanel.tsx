'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Calculator,
  CheckCircle,
  GitBranch,
} from '@phosphor-icons/react';
import {
  formatCompactNotionalUsd,
  formatDeductionUsd,
  formatSignedBps,
  formatSignedPct,
  formatSignedUsd,
  formatUnsignedUsd,
} from '@/lib/math/parityEngine';
import {
  CashAndCarryBreakdown,
  HedgeMode,
  ParityAssetRow,
  PerpVenueQuote,
  SplitOptimizationResult,
} from '@/lib/types';

const QUICK_SIZES = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000];
const HORIZON_OPTIONS = [1, 7, 14, 30];

interface QuantSizerPanelProps {
  selectedRow: ParityAssetRow | null;
  orderSide: 'BUY' | 'SELL';
  onChangeOrderSide: (side: 'BUY' | 'SELL') => void;
  notionalUsd: number;
  onChangeNotional: (val: number) => void;
  hedgeMode: HedgeMode;
  onChangeHedgeMode: (mode: HedgeMode) => void;
  selectedPerp: PerpVenueQuote | null;
  onSelectPerpKey: (contractKey: string) => void;
  horizonDays: number;
  onChangeHorizonDays: (days: number) => void;
  cooldownMinutes: number;
  onChangeCooldownMinutes: (mins: number) => void;
  selectedTranches: number;
  onSelectTranches: (k: number) => void;
  waterfall: CashAndCarryBreakdown;
  splitResult: SplitOptimizationResult;
  depthLoading: boolean;
  depthReady: boolean;
}

export function QuantSizerPanel({
  selectedRow,
  orderSide,
  onChangeOrderSide,
  notionalUsd,
  onChangeNotional,
  hedgeMode,
  onChangeHedgeMode,
  selectedPerp,
  onSelectPerpKey,
  horizonDays,
  onChangeHorizonDays,
  cooldownMinutes,
  onChangeCooldownMinutes,
  selectedTranches,
  onSelectTranches,
  waterfall,
  splitResult,
  depthLoading,
  depthReady,
}: QuantSizerPanelProps) {
  const [rawInput, setRawInput] = useState<string>(String(notionalUsd));
  const [boundsHint, setBoundsHint] = useState<string | null>(null);
  const lastInternalNotionalRef = useRef<number>(notionalUsd);

  useEffect(() => {
    if (notionalUsd !== lastInternalNotionalRef.current) {
      lastInternalNotionalRef.current = notionalUsd;
      setRawInput(String(notionalUsd));
      setBoundsHint(null);
    }
  }, [notionalUsd]);

  const liquidPerps = (selectedRow?.allPerps ?? []).filter(
    (p) => p.isLiquidEnough
  );
  const isSpotOnly = liquidPerps.length === 0;

  return (
    <section className="w-full min-w-0 overflow-hidden border border-desk-border bg-desk-panel">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-desk-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-desk-text">
            Stage 3 · Cash-and-Carry Hedge Sizer &amp; Almgren-Chriss Split Optimizer
          </h2>
          <p className="text-[11px] text-desk-muted">
            Penny-additive post-friction PnL waterfall paired with discrete inventory-variance (<code className="font-mono text-desk-text">95% VaR</code>) TWAP tranche optimization.
          </p>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2 font-mono text-[11px]">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeOrderSide('BUY')}
              className={`border px-2.5 py-1 transition-colors ${
                orderSide === 'BUY'
                  ? 'border-desk-up bg-desk-up/15 text-desk-up'
                  : 'border-desk-border bg-desk-bg text-desk-muted hover:text-desk-text'
              }`}
            >
              BUY xStock (Long)
            </button>
            <button
              type="button"
              onClick={() => onChangeOrderSide('SELL')}
              className={`border px-2.5 py-1 transition-colors ${
                orderSide === 'SELL'
                  ? 'border-desk-warn bg-desk-warn/15 text-desk-warn'
                  : 'border-desk-border bg-desk-bg text-desk-muted hover:text-desk-text'
              }`}
            >
              SELL xStock (Short / Unwind)
            </button>
          </div>
          <span className="hidden text-desk-dim sm:inline">|</span>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              disabled={isSpotOnly}
              title={
                !selectedRow
                  ? 'Loading market telemetry...'
                  : isSpotOnly
                  ? `${selectedRow.asset.symbol} is Spot Only (no liquid >=$10k OI isomorphic perp contract)`
                  : 'Hedge on-chain xStock leg with 24/7 perpetual futures'
              }
              onClick={() => {
                if (!isSpotOnly) {
                  onChangeHedgeMode('PERP_CASH_AND_CARRY');
                }
              }}
              className={`border px-2.5 py-1 transition-colors ${
                isSpotOnly
                  ? 'cursor-not-allowed border-desk-border/60 bg-desk-bg/60 text-desk-dim opacity-60'
                  : hedgeMode === 'PERP_CASH_AND_CARRY'
                  ? 'border-desk-accent bg-desk-accent/15 text-desk-accent'
                  : 'border-desk-border bg-desk-bg text-desk-muted hover:text-desk-text'
              }`}
            >
              Perp Cash-and-Carry Hedge{isSpotOnly && selectedRow ? ' (Spot Only)' : ''}
            </button>
            <button
              type="button"
              onClick={() => onChangeHedgeMode('SPOT_PARITY_CONVERGENCE')}
              className={`border px-2.5 py-1 transition-colors ${
                hedgeMode === 'SPOT_PARITY_CONVERGENCE'
                  ? 'border-desk-accent bg-desk-accent/15 text-desk-accent'
                  : 'border-desk-border bg-desk-bg text-desk-muted hover:text-desk-text'
              }`}
            >
              Spot Parity Convergence
            </button>
          </div>
        </div>
      </div>

      {/* Parameter Control Strip */}
      <div className="grid grid-cols-1 gap-4 border-b border-desk-border bg-desk-bg px-4 py-3 md:grid-cols-2 xl:grid-cols-12">
        {/* Notional Input */}
        <div className="flex min-w-0 flex-col gap-1.5 xl:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="order-notional-input"
              className="font-mono text-[11px] font-medium text-desk-text"
            >
              Position Notional (USDC)
            </label>
            {boundsHint && (
              <span className="font-mono text-[10px] text-desk-warn">
                {boundsHint}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              id="order-notional-input"
              type="number"
              min={50}
              max={250000}
              step={500}
              value={rawInput}
              onChange={(e) => {
                const text = e.target.value;
                setRawInput(text);
                if (text.trim() === '') return;
                const v = Number(text);
                if (!Number.isFinite(v)) return;
                if (v < 50) {
                  setBoundsHint('Min $50 applied');
                  lastInternalNotionalRef.current = 50;
                  onChangeNotional(50);
                } else if (v > 250_000) {
                  setBoundsHint('Max $250k applied');
                  lastInternalNotionalRef.current = 250_000;
                  onChangeNotional(250_000);
                } else {
                  const rounded = Math.round(v);
                  setBoundsHint(null);
                  lastInternalNotionalRef.current = rounded;
                  onChangeNotional(rounded);
                }
              }}
              onBlur={() => {
                setRawInput(String(notionalUsd));
              }}
              className="w-24 border border-desk-borderStrong bg-desk-panel px-2 py-1 font-mono text-xs tabular-nums text-desk-text focus:border-desk-accent focus:outline-none"
            />
            <div className="flex flex-wrap gap-1">
              {QUICK_SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => {
                    lastInternalNotionalRef.current = sz;
                    setRawInput(String(sz));
                    setBoundsHint(null);
                    onChangeNotional(sz);
                  }}
                  className={`border px-1.5 py-1 font-mono text-[10px] tabular-nums transition-colors ${
                    notionalUsd === sz
                      ? 'border-desk-accent bg-desk-accent/15 text-desk-accent'
                      : 'border-desk-border bg-desk-panel text-desk-muted hover:text-desk-text'
                  }`}
                >
                  ${sz >= 1000 ? `${sz / 1000}k` : sz}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Hedge Venue Selection */}
        <div className="flex min-w-0 flex-col gap-1.5 xl:col-span-4">
          <label
            htmlFor="perp-venue-select"
            className="font-mono text-[11px] font-medium text-desk-text"
          >
            Hedge / Reference Leg
          </label>
          {hedgeMode === 'PERP_CASH_AND_CARRY' ? (
            liquidPerps.length > 0 ? (
              <select
                id="perp-venue-select"
                value={selectedPerp?.contractKey || ''}
                title={
                  selectedPerp
                    ? `${selectedPerp.venue} · ${selectedPerp.symbol} (${formatUnsignedUsd(selectedPerp.lastPriceUsd)} | OI ${formatCompactNotionalUsd(selectedPerp.openInterestUsd)})`
                    : undefined
                }
                onChange={(e) => onSelectPerpKey(e.target.value)}
                className="w-full border border-desk-borderStrong bg-desk-panel px-2 py-1 font-mono text-[11px] text-desk-text focus:border-desk-accent focus:outline-none"
              >
                {liquidPerps.map((p) => (
                  <option key={p.contractKey} value={p.contractKey}>
                    {p.venue === 'Backpack Futures' ? 'Backpack' : p.venue} ·{' '}
                    {p.symbol} ({formatUnsignedUsd(p.lastPriceUsd)} | OI{' '}
                    {formatCompactNotionalUsd(p.openInterestUsd)})
                  </option>
                ))}
              </select>
            ) : (
              <div className="border border-desk-down/50 bg-desk-down/10 px-2.5 py-1 font-mono text-[11px] text-desk-down">
                No &gt;$10k OI Isomorphic Perp Available
              </div>
            )
          ) : (
            <div
              className="truncate border border-desk-border bg-desk-panel px-2.5 py-1 font-mono text-[11px] text-desk-muted"
              title={
                selectedRow
                  ? `${selectedRow.benchmark.sourceName} (${formatUnsignedUsd(selectedRow.benchmark.priceUsd)})`
                  : undefined
              }
            >
              {selectedRow?.benchmark.sourceName ?? 'Off-Chain Benchmark'} (
              {selectedRow
                ? formatUnsignedUsd(selectedRow.benchmark.priceUsd)
                : '---'}
              )
            </div>
          )}
        </div>

        {/* Holding Horizon */}
        <div className="flex min-w-0 flex-col gap-1.5 xl:col-span-2">
          <label className="font-mono text-[11px] font-medium text-desk-text">
            Carry / Convergence Horizon
          </label>
          <div className="flex items-center gap-1">
            {HORIZON_OPTIONS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => onChangeHorizonDays(d)}
                className={`flex-1 border py-1 font-mono text-xs tabular-nums transition-colors ${
                  horizonDays === d
                    ? 'border-desk-accent bg-desk-accent/15 text-desk-accent'
                    : 'border-desk-border bg-desk-panel text-desk-muted hover:text-desk-text'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>

        {/* MM Quote Replenishment Cooldown */}
        <div className="flex min-w-0 flex-col gap-1.5 xl:col-span-2">
          <div className="flex items-center justify-between gap-1">
            <label
              htmlFor="mm-cooldown-range"
              className="font-mono text-[11px] font-medium text-desk-text"
            >
              MM Cooldown (Δt)
            </label>
            <span className="font-mono text-xs font-semibold tabular-nums text-desk-accent">
              {cooldownMinutes} min
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              id="mm-cooldown-range"
              type="range"
              min={1}
              max={15}
              step={1}
              value={cooldownMinutes}
              onChange={(e) => onChangeCooldownMinutes(Number(e.target.value))}
              className="min-w-[100px] flex-1 accent-[#22B8CF]"
            />
            <div className="flex gap-1 font-mono text-[10px]">
              {[
                { label: '1m', title: 'Regular session (1 min)', v: 1 },
                { label: '3m', title: 'Extended hours (3 min)', v: 3 },
                { label: '10m', title: 'Weekend cooldown (10 min)', v: 10 },
              ].map((p) => (
                <button
                  key={p.v}
                  type="button"
                  title={p.title}
                  onClick={() => onChangeCooldownMinutes(p.v)}
                  className={`whitespace-nowrap border px-1.5 py-0.5 transition-colors ${
                    cooldownMinutes === p.v
                      ? 'border-desk-accent bg-desk-accent/15 text-desk-accent'
                      : 'border-desk-border bg-desk-panel text-desk-muted hover:text-desk-text'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Two-Column Body: Waterfall (Left) + Almgren-Chriss Split Matrix (Right) */}
      <div className="grid grid-cols-1 divide-y divide-desk-border xl:grid-cols-12 xl:divide-x xl:divide-y-0">
        {/* Left 6 cols: Cash-and-Carry Waterfall & Funding Stress */}
        <div className="min-w-0 p-4 xl:col-span-6">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-desk-text">
              <Calculator size={14} className="shrink-0 text-desk-accent" />
              <span>Net Arbitrage &amp; Basis Capture Waterfall</span>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-desk-muted">
              Shares:{' '}
              <strong className="text-desk-text">
                {depthReady ? waterfall.calibratedShares.toFixed(4) : '---'}
              </strong>
            </span>
          </div>

          <div className="divide-y divide-desk-border border border-desk-border bg-desk-bg font-mono text-xs tabular-nums">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0 font-sans text-desk-muted">
                1. Gross Spread / Basis at Mid (
                {formatUnsignedUsd(waterfall.entryMidPriceUsd)} →{' '}
                {formatUnsignedUsd(waterfall.targetReferencePriceUsd)})
              </span>
              <span
                className={`ml-auto shrink-0 whitespace-nowrap ${
                  Math.round(waterfall.grossEdgeUsd * 100) >= 0
                    ? 'text-desk-up'
                    : 'text-desk-down'
                }`}
              >
                {formatSignedUsd(waterfall.grossEdgeUsd)} (
                {formatSignedBps(waterfall.grossEdgeBps)})
              </span>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0 font-sans text-desk-muted">
                2. Solana DEX Route Slippage ({selectedTranches}x $
                {Math.round(notionalUsd / selectedTranches).toLocaleString('en-US')} clip)
              </span>
              {depthReady ? (
                <span className="ml-auto shrink-0 whitespace-nowrap text-desk-down">
                  {formatDeductionUsd(waterfall.dexSlippageCostUsd)} (
                  {Math.round(waterfall.dexSlippageBps * 10) === 0
                    ? '0.0'
                    : `-${Math.abs(waterfall.dexSlippageBps).toFixed(1)}`}{' '}
                  bps)
                </span>
              ) : (
                <span className="ml-auto shrink-0 whitespace-nowrap text-desk-muted">
                  {depthLoading ? 'Calculating...' : 'Quote Unavailable'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0 font-sans text-desk-muted">
                3. {hedgeMode === 'PERP_CASH_AND_CARRY' ? 'Perp Round-Trip Taker Fee + Half-Spread' : 'Off-Chain Reference Half-Spread'}
              </span>
              <span className="ml-auto shrink-0 whitespace-nowrap text-desk-down">
                {formatDeductionUsd(waterfall.hedgeLegFeeAndSpreadUsd)} (
                {Math.round(waterfall.hedgeLegCostBps * 10) === 0
                  ? '0.0'
                  : `-${Math.abs(waterfall.hedgeLegCostBps).toFixed(1)}`}{' '}
                bps)
              </span>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0 font-sans text-desk-muted">
                4. Solana Base + Priority Fee ({selectedTranches} tx)
              </span>
              <span className="ml-auto shrink-0 whitespace-nowrap text-desk-muted">
                {formatDeductionUsd(waterfall.solanaGasCostUsd, 4)}
              </span>
            </div>

            {hedgeMode === 'PERP_CASH_AND_CARRY' && (
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2">
                <span className="min-w-0 font-sans text-desk-muted">
                  5. Projected {orderSide === 'BUY' ? 'Short-Perp' : 'Long-Perp'} Funding ({horizonDays}d @ live 1h snapshot)
                </span>
                <span
                  className={`ml-auto shrink-0 whitespace-nowrap ${
                    Math.round(waterfall.expectedFundingUsd * 100) >= 0
                      ? 'text-desk-up'
                      : 'text-desk-down'
                  }`}
                >
                  {formatSignedUsd(waterfall.expectedFundingUsd)} (
                  {formatSignedBps(waterfall.expectedFundingBps)})
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 bg-desk-elevated px-3 py-2.5 font-semibold">
              <span className="min-w-0 font-sans text-desk-text">
                Post-Friction Net Expected Edge
              </span>
              {depthReady ? (
                <span
                  className={`ml-auto shrink-0 whitespace-nowrap ${
                    Math.round(waterfall.netExpectedPnLUsd * 100) >= 0
                      ? 'text-desk-up'
                      : 'text-desk-down'
                  }`}
                >
                  {formatSignedUsd(waterfall.netExpectedPnLUsd)} (
                  {formatSignedBps(waterfall.netExpectedEdgeBps)})
                </span>
              ) : (
                <span className="ml-auto shrink-0 whitespace-nowrap text-desk-muted">
                  {depthLoading ? 'Calculating...' : 'Pending Quote'}
                </span>
              )}
            </div>
          </div>

          {/* Funding Sensitivity Stress Table */}
          {hedgeMode === 'PERP_CASH_AND_CARRY' &&
            waterfall.fundingScenarios.length > 0 && (
              <div className="mt-3 min-w-0">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px] text-desk-muted">
                  <span className="font-medium text-desk-text">
                    Funding Rate Regime Stress Test ({horizonDays}d Horizon)
                  </span>
                  <span className="font-mono text-[10px] text-desk-dim">
                    Live snapshot sensitivity (no synthetic history)
                  </span>
                </div>
                <div className="w-full max-w-full overflow-x-auto border border-desk-border bg-desk-bg">
                  <table className="w-full min-w-[420px] border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-desk-border font-mono text-[10px] text-desk-muted">
                        <th className="px-2 py-1 text-left font-medium">
                          Funding Scenario
                        </th>
                        <th className="px-2 py-1 text-right font-medium">
                          Implied APR
                        </th>
                        <th className="px-2 py-1 text-right font-medium">
                          Carry ($)
                        </th>
                        <th className="px-2 py-1 text-right font-medium">
                          Net PnL ($)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-desk-border font-mono tabular-nums">
                      {waterfall.fundingScenarios.map((sc) => (
                        <tr key={sc.label}>
                          <td className="px-2 py-1.5 font-sans text-desk-muted">
                            {sc.label}
                          </td>
                          <td className="px-2 py-1.5 text-right text-desk-text">
                            {formatSignedPct(sc.annualizedPct)}
                          </td>
                          <td
                            className={`px-2 py-1.5 text-right ${
                              Math.round(sc.horizonFundingUsd * 100) >= 0
                                ? 'text-desk-up'
                                : 'text-desk-down'
                            }`}
                          >
                            {formatSignedUsd(sc.horizonFundingUsd)}
                          </td>
                          <td
                            className={`px-2 py-1.5 text-right font-semibold ${
                              !depthReady
                                ? 'text-desk-muted'
                                : Math.round(sc.horizonNetPnLUsd * 100) >= 0
                                ? 'text-desk-up'
                                : 'text-desk-down'
                            }`}
                          >
                            {depthReady
                              ? formatSignedUsd(sc.horizonNetPnLUsd)
                              : '---'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
        </div>

        {/* Right 6 cols: Almgren-Chriss Smart Order Split Matrix */}
        <div className="min-w-0 p-4 xl:col-span-6">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-desk-text">
              <GitBranch size={14} className="shrink-0 text-desk-accent" />
              <span>Almgren-Chriss TWAP Split vs. 95% Timing VaR</span>
            </div>
            {!depthReady ? (
              <span className="border border-desk-border bg-desk-bg px-2 py-0.5 font-mono text-[10px] text-desk-muted">
                {depthLoading
                  ? 'Syncing Jupiter Swap v1 Ladder...'
                  : 'Depth Ladder Unavailable'}
              </span>
            ) : splitResult.recommendSplit ? (
              <span className="inline-flex items-center gap-1 border border-desk-up/50 bg-desk-up/10 px-2 py-0.5 font-mono text-[10px] text-desk-up">
                <CheckCircle size={12} />
                Optimal {splitResult.optimal.tranches}x Split Saves{' '}
                {formatUnsignedUsd(splitResult.netRiskAdjustedSavedUsd)}
              </span>
            ) : (
              <span className="border border-desk-border bg-desk-bg px-2 py-0.5 font-mono text-[10px] text-desk-muted">
                Single Clip Optimal (Shallow Slippage Slope)
              </span>
            )}
          </div>

          <div className="w-full max-w-full overflow-x-auto border border-desk-border bg-desk-bg">
            <table className="w-full min-w-[460px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-desk-border font-mono text-[10px] uppercase text-desk-muted">
                  <th className="px-2.5 py-2 text-left font-medium">
                    Schedule (K)
                  </th>
                  <th className="px-2.5 py-2 text-right font-medium">
                    Clip Size
                  </th>
                  <th className="px-2.5 py-2 text-right font-medium">
                    Duration
                  </th>
                  <th className="px-2.5 py-2 text-right font-medium">
                    Slippage ($)
                  </th>
                  <th className="px-2.5 py-2 text-right font-medium">
                    95% Timing VaR
                  </th>
                  <th className="px-2.5 py-2 text-right font-medium">
                    Risk-Adj Cost
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-desk-border font-mono tabular-nums">
                {splitResult.candidates.map((cand) => {
                  const isOptimal =
                    depthReady && cand.tranches === splitResult.optimal.tranches;
                  const isSelected = cand.tranches === selectedTranches;

                  return (
                    <tr
                      key={cand.tranches}
                      onClick={() => onSelectTranches(cand.tranches)}
                      className={`cursor-pointer select-none transition-colors ${
                        isSelected
                          ? 'bg-desk-accent/15'
                          : 'hover:bg-desk-hover'
                      }`}
                    >
                      <td className="px-2.5 py-2 text-left">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-desk-text">
                            {cand.tranches}x{' '}
                            {cand.tranches === 1 ? 'Sweep' : 'TWAP'}
                          </span>
                          {isOptimal && (
                            <span className="border border-desk-up/50 bg-desk-up/15 px-1 text-[9px] text-desk-up">
                              OPTIMAL
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2.5 py-2 text-right text-desk-muted">
                        ${Math.round(cand.trancheNotionalUsd).toLocaleString()}
                      </td>
                      <td className="px-2.5 py-2 text-right text-desk-muted">
                        {cand.totalDurationMinutes === 0
                          ? 'Immediate'
                          : `${cand.totalDurationMinutes}m`}
                      </td>
                      <td className="px-2.5 py-2 text-right text-desk-down">
                        {depthReady ? (
                          <>
                            {formatUnsignedUsd(cand.immediateSlippageUsd)} (
                            {cand.interpolatedSlippagePct.toFixed(2)}%)
                          </>
                        ) : (
                          <span className="text-desk-muted">
                            {depthLoading ? 'Calculating...' : '---'}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right text-desk-warn">
                        {depthReady ? (
                          formatUnsignedUsd(cand.timingVar95Usd)
                        ) : (
                          <span className="text-desk-muted">---</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right font-semibold text-desk-text">
                        {depthReady ? (
                          <>
                            {formatUnsignedUsd(cand.riskAdjustedTotalCostUsd)} (
                            {cand.riskAdjustedCostBps.toFixed(0)} bps)
                          </>
                        ) : (
                          <span className="font-normal text-desk-muted">
                            {depthLoading ? 'Pending' : '---'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-2.5 text-[11px] leading-relaxed text-desk-muted">
            Click any schedule row above to bind tranche count <code className="font-mono text-desk-text">K</code> into the Net Waterfall, Pre-Trade Risk Guardrails, and Solana Mainnet BPF Transaction Simulator below.
          </p>
        </div>
      </div>
    </section>
  );
}

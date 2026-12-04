'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowSquareOut,
  CheckCircle,
  Clock,
  ShieldWarning,
  Warning,
} from '@phosphor-icons/react';
import {
  formatSignedBps,
  formatSignedPct,
  formatUnsignedUsd,
} from '@/lib/math/parityEngine';
import { ParityAssetRow } from '@/lib/types';

type RadarFilter = 'ALL' | 'REBASED' | 'PERP_READY' | 'UNICORNS';

function formatCompactUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '$0';
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

function formatAgeBadge(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return 'live';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  const hrs = (seconds / 3600).toFixed(1);
  return `${hrs}h ago`;
}

interface ParityRadarTableProps {
  rows: ParityAssetRow[];
  loading: boolean;
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
}

export function ParityRadarTable({
  rows,
  loading,
  selectedSymbol,
  onSelectSymbol,
}: ParityRadarTableProps) {
  const [filter, setFilter] = useState<RadarFilter>('ALL');

  const filteredRows = useMemo(() => {
    switch (filter) {
      case 'REBASED':
        return rows.filter(
          (r) => Math.abs(r.token2022.activeMultiplier - 1) > 0.0005
        );
      case 'PERP_READY':
        return rows.filter((r) => r.bestPerp !== null);
      case 'UNICORNS':
        return rows.filter((r) => r.asset.category === 'Pre-IPO Unicorn');
      default:
        return rows;
    }
  }, [rows, filter]);

  return (
    <section className="w-full min-w-0 overflow-hidden border border-desk-border bg-desk-panel">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-desk-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-desk-text">
            Stage 1 · Corporate-Action Parity &amp; Cross-Market Basis Matrix
          </h2>
          <p className="text-[11px] text-desk-muted">
            Decodes live Solana SPL Token-2022 <code className="font-mono text-desk-text">scaledUiAmountConfig</code> multipliers to separate split/dividend illusions from executable parity.
          </p>
        </div>

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1 font-mono text-[11px]">
          {(
            [
              { id: 'ALL', label: `All (${rows.length})` },
              {
                id: 'REBASED',
                label: `Mult ≠ 1.0x (${
                  rows.filter(
                    (r) => Math.abs(r.token2022.activeMultiplier - 1) > 0.0005
                  ).length
                })`,
              },
              {
                id: 'PERP_READY',
                label: `Perp Hedgeable (${
                  rows.filter((r) => r.bestPerp !== null).length
                })`,
              },
              {
                id: 'UNICORNS',
                label: `Pre-IPO Unicorns (${
                  rows.filter((r) => r.asset.category === 'Pre-IPO Unicorn')
                    .length
                })`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`border px-2.5 py-1 transition-colors ${
                filter === tab.id
                  ? 'border-desk-accent bg-desk-accent/15 text-desk-accent'
                  : 'border-desk-border bg-desk-bg text-desk-muted hover:text-desk-text'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="w-full max-w-full overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-desk-border bg-desk-bg font-mono text-[10px] uppercase tracking-wider text-desk-muted">
              <th className="px-3 py-2 font-medium">Asset / Mint</th>
              <th className="px-3 py-2 text-right font-medium">
                Token-2022 Mult
              </th>
              <th className="px-3 py-2 text-right font-medium">
                Raw Pool (Unadj)
              </th>
              <th className="px-3 py-2 text-right font-medium">
                Calibrated Spot
              </th>
              <th className="px-3 py-2 text-right font-medium">
                Benchmark &amp; Source Timestamp
              </th>
              <th className="px-3 py-2 text-right font-medium">
                Uncalib Illusion
              </th>
              <th className="px-3 py-2 text-right font-medium">
                True Parity Spread
              </th>
              <th className="px-3 py-2 text-right font-medium">
                24/7 Perp Basis / Carry
              </th>
              <th className="px-3 py-2 text-right font-medium">
                24h Pool Vol / TVL
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-desk-border">
            {loading && rows.length === 0
              ? Array.from({ length: 8 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td colSpan={9} className="px-3 py-3">
                      <div className="h-5 w-full bg-desk-elevated" />
                    </td>
                  </tr>
                ))
              : filteredRows.map((row) => {
                  const isSelected = row.asset.symbol === selectedSymbol;
                  const multChanged =
                    Math.abs(row.token2022.activeMultiplier - 1) > 0.0005;

                  return (
                    <tr
                      key={row.asset.symbol}
                      data-symbol={row.asset.symbol}
                      aria-selected={isSelected}
                      tabIndex={0}
                      onClick={() => onSelectSymbol(row.asset.symbol)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectSymbol(row.asset.symbol);
                        }
                      }}
                      className={`group cursor-pointer select-none transition-colors active:bg-desk-accent/20 focus:outline-none focus-visible:bg-desk-accent/15 ${
                        isSelected
                          ? 'bg-desk-accent/10'
                          : 'hover:bg-desk-hover'
                      }`}
                    >
                      {/* Asset & Mint */}
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-1 shrink-0 self-stretch ${
                              isSelected ? 'bg-desk-accent' : 'bg-transparent'
                            }`}
                          />
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`font-mono text-xs font-semibold transition-colors ${
                                  isSelected
                                    ? 'text-desk-accent'
                                    : 'text-desk-text group-hover:text-desk-accent'
                                }`}
                              >
                                {row.asset.symbol}
                              </span>
                              <span className="border border-desk-border bg-desk-bg px-1 py-0.2 text-[10px] text-desk-muted">
                                {row.asset.category === 'Pre-IPO Unicorn'
                                  ? 'PRE-IPO'
                                  : row.asset.underlyingTicker}
                              </span>
                              <a
                                href={`https://solscan.io/token/${row.asset.solanaMint}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                onPointerDown={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                                title={`Inspect Token-2022 Mint ${row.asset.solanaMint} on Solscan`}
                                className="ml-0.5 inline-flex p-0.5 text-desk-dim hover:text-desk-accent"
                              >
                                <ArrowSquareOut size={11} />
                              </a>
                            </div>
                            <div className="text-[11px] text-desk-muted">
                              {row.asset.underlyingName}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Token-2022 Multiplier */}
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-xs ${
                            row.token2022.activeMultiplier >= 1.5
                              ? 'border border-desk-warn/50 bg-desk-warn/10 font-semibold text-desk-warn'
                              : multChanged
                              ? 'border border-desk-accent/40 bg-desk-accent/10 text-desk-accent'
                              : 'text-desk-muted'
                          }`}
                        >
                          <span>
                            {row.token2022.activeMultiplier.toFixed(4)}x
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-desk-dim">
                          {row.token2022.activeMultiplier >= 1.5
                            ? 'Split Factor'
                            : multChanged
                            ? 'Div Accrual'
                            : '1:1 Parity'}
                        </div>
                      </td>

                      {/* Raw Unadjusted Pool Price */}
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div
                          className={
                            multChanged
                              ? 'text-desk-muted line-through decoration-desk-warn/70'
                              : 'text-desk-text'
                          }
                        >
                          {formatUnsignedUsd(row.rawPoolPriceUsd)}
                        </div>
                        <div className="text-[10px] text-desk-dim">
                          /onchain raw
                        </div>
                      </td>

                      {/* Calibrated On-Chain Spot */}
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-semibold text-desk-text">
                          {formatUnsignedUsd(row.calibratedDexPriceUsd)}
                        </div>
                        {row.cgMarketPriceUsd && (
                          <div className="text-[10px] text-desk-dim">
                            CG {formatUnsignedUsd(row.cgMarketPriceUsd)}
                          </div>
                        )}
                      </td>

                      {/* Benchmark & Timestamp Disclosure */}
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="flex items-center justify-end gap-1.5">
                          {row.benchmark.isFallback && (
                            <span
                              title={
                                row.benchmark.fallbackReason ||
                                'Fallback benchmark active'
                              }
                              className="border border-desk-warn/60 bg-desk-warn/15 px-1 text-[9px] text-desk-warn"
                            >
                              FALLBACK
                            </span>
                          )}
                          <span className="font-medium text-desk-text">
                            {formatUnsignedUsd(row.benchmark.priceUsd)}
                          </span>
                        </div>
                        <div
                          className="mt-0.5 flex items-center justify-end gap-1 whitespace-nowrap text-[10px] text-desk-muted"
                          title={`${row.benchmark.sourceName} · Quote timestamp: ${row.benchmark.quoteTimestampIso}`}
                        >
                          <Clock size={10} className="shrink-0 text-desk-dim" />
                          <span>{row.benchmark.sourceName}</span>
                          <span className="shrink-0 text-desk-dim">
                            ({formatAgeBadge(row.benchmark.ageSeconds)})
                          </span>
                        </div>
                      </td>

                      {/* Uncalibrated Illusion */}
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div
                          className={
                            row.anomalyType === 'SPLIT_ILLUSION'
                              ? 'font-semibold text-desk-warn'
                              : row.anomalyType === 'DIVIDEND_SIGN_FLIP'
                              ? 'text-desk-warn'
                              : 'text-desk-muted'
                          }
                        >
                          {formatSignedPct(row.uncalibratedSpreadPct)}
                        </div>
                        {row.anomalyType === 'SPLIT_ILLUSION' && (
                          <span className="inline-block border border-desk-warn/50 bg-desk-warn/10 px-1 text-[9px] text-desk-warn">
                            SPLIT ILLUSION
                          </span>
                        )}
                        {row.anomalyType === 'DIVIDEND_SIGN_FLIP' && (
                          <span className="inline-block border border-desk-accent/50 bg-desk-accent/10 px-1 text-[9px] text-desk-accent">
                            SIGN FLIP
                          </span>
                        )}
                      </td>

                      {/* True Parity Spread */}
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div
                          className={`font-semibold ${
                            Math.abs(row.trueSpreadPct) < 0.25
                              ? 'text-desk-text'
                              : row.trueSpreadPct < 0
                              ? 'text-desk-up'
                              : 'text-desk-down'
                          }`}
                        >
                          {formatSignedPct(row.trueSpreadPct)}
                        </div>
                        <div className="text-[10px] text-desk-muted">
                          {formatSignedBps(row.trueSpreadBps, 0)}{' '}
                          {row.trueSpreadPct < -0.15
                            ? '(Disc)'
                            : row.trueSpreadPct > 0.15
                            ? '(Prem)'
                            : '(Par)'}
                        </div>
                      </td>

                      {/* 24/7 Perp Basis & Trap Status */}
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {row.bestPerp ? (
                          <>
                            <div className="flex items-center justify-end gap-1">
                              <CheckCircle
                                size={11}
                                className="text-desk-up shrink-0"
                              />
                              <span
                                className={
                                  Math.round(row.bestPerp.basisPct * 100) >= 0
                                    ? 'font-medium text-desk-up'
                                    : 'text-desk-muted'
                                }
                              >
                                {formatSignedBps(row.bestPerp.basisPct * 100, 0)}
                              </span>
                            </div>
                            <div className="text-[10px] text-desk-muted">
                              {row.bestPerp.venue === 'Backpack Futures'
                                ? 'BP'
                                : 'HL'}{' '}
                              ·{' '}
                              {Math.round(row.bestPerp.annualizedFundingPct * 10) <
                              0
                                ? '-'
                                : '+'}
                              {Math.abs(
                                row.bestPerp.annualizedFundingPct
                              ).toFixed(1)}
                              % APR
                            </div>
                          </>
                        ) : row.blockedTraps.length > 0 ? (
                          <div
                            title={row.blockedTraps
                              .map((t) => `${t.symbol}: ${t.detail}`)
                              .join(' | ')}
                          >
                            <div className="inline-flex items-center gap-1 border border-desk-down/50 bg-desk-down/10 px-1.5 py-0.5 text-[10px] text-desk-down">
                              <ShieldWarning size={11} />
                              <span>TRAP BLOCKED</span>
                            </div>
                            <div className="mt-0.5 text-[10px] text-desk-dim">
                              {row.blockedTraps[0].symbol}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] text-desk-dim">
                            Spot Only
                          </span>
                        )}
                      </td>

                      {/* 24h Pool Vol & TVL */}
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="text-desk-text">
                          {formatCompactUsd(row.poolVolume24hUsd)}
                        </div>
                        <div className="text-[10px] text-desk-muted">
                          TVL {formatCompactUsd(row.poolReserveUsd)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
          </tbody>
        </table>
      </div>

      {/* Attribution & Provenance Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-desk-border bg-desk-bg px-4 py-1.5 text-[11px] text-desk-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <Warning size={12} className="text-desk-accent" />
            <span>
              Click any row to load live Jupiter multi-size liquidity ladder, hourly pool volatility, and Almgren-Chriss execution sizer.
            </span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[10px]">
          <a
            href="https://www.coingecko.com/en/api"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-desk-accent underline underline-offset-2"
          >
            Powered by CoinGecko API
          </a>
          <span className="text-desk-dim">·</span>
          <a
            href="https://www.geckoterminal.com"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-desk-accent underline underline-offset-2"
          >
            On-chain data provided by GeckoTerminal
          </a>
          <span className="text-desk-dim">·</span>
          <span className="text-desk-dim">
            Adjusted Parity &amp; Spreads computed by ParityX Engine
          </span>
        </div>
      </div>
    </section>
  );
}

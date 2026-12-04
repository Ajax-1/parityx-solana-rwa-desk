'use client';

import React, { useMemo, useState } from 'react';
import {
  ChartBar,
  ChartLine,
  WarningOctagon,
} from '@phosphor-icons/react';
import { formatUnsignedUsd } from '@/lib/math/parityEngine';
import { DepthApiResponse, ParityAssetRow } from '@/lib/types';

interface DepthAndChartPanelProps {
  selectedRow: ParityAssetRow | null;
  orderSide: 'BUY' | 'SELL';
  depth: DepthApiResponse | null;
  depthLoading: boolean;
  depthError: string | null;
  onRetryDepth?: () => void;
  activeNotionalUsd: number;
  onSelectNotional: (notional: number) => void;
}

export function DepthAndChartPanel({
  selectedRow,
  orderSide,
  depth,
  depthLoading,
  depthError,
  onRetryDepth,
  activeNotionalUsd,
  onSelectNotional,
}: DepthAndChartPanelProps) {
  const [hoverCandleIdx, setHoverCandleIdx] = useState<number | null>(null);

  const displayRungs = useMemo(() => {
    if (!depth) return [];
    const list = [...depth.ladder];
    if (
      depth.customQuote &&
      !list.some((r) => r.notionalUsd === depth.customQuote!.notionalUsd)
    ) {
      list.push(depth.customQuote);
      list.sort((a, b) => a.notionalUsd - b.notionalUsd);
    }
    return list;
  }, [depth]);

  // SVG Chart Geometry for 72h Calibrated Hourly Pool Price vs Benchmark
  const chartGeom = useMemo(() => {
    const pts = depth?.hourlySeries ?? [];
    if (pts.length < 2) return null;

    const benchPrice = selectedRow?.benchmark.priceUsd ?? 0;
    const values = pts.map((p) => p.calibratedPoolCloseUsd);
    if (benchPrice > 0) values.push(benchPrice);

    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const pad = Math.max((maxVal - minVal) * 0.12, minVal * 0.002);
    const lo = minVal - pad;
    const hi = maxVal + pad;
    const span = Math.max(1e-6, hi - lo);

    const width = 640;
    const height = 168;

    const toX = (i: number) =>
      (i / Math.max(1, pts.length - 1)) * (width - 16) + 8;
    const toY = (v: number) =>
      height - 14 - ((v - lo) / span) * (height - 28);

    const pathD = pts
      .map(
        (p, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(
            p.calibratedPoolCloseUsd
          ).toFixed(1)}`
      )
      .join(' ');

    const benchY =
      benchPrice >= lo && benchPrice <= hi ? toY(benchPrice) : null;

    return { pts, width, height, lo, hi, toX, toY, pathD, benchY, benchPrice };
  }, [depth?.hourlySeries, selectedRow?.benchmark.priceUsd]);

  const hoveredCandle =
    chartGeom && hoverCandleIdx !== null
      ? chartGeom.pts[hoverCandleIdx] ?? null
      : chartGeom
      ? chartGeom.pts[chartGeom.pts.length - 1]
      : null;

  return (
    <section className="w-full min-w-0 overflow-hidden border border-desk-border bg-desk-panel">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-desk-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-desk-text">
            Stage 2 · Real Pool Impact vs. Naive AMM &amp; Hourly Volatility ({selectedRow?.asset.symbol ?? '---'} · {orderSide})
          </h2>
          <p className="text-[11px] text-desk-muted">
            Live multi-size Jupiter Swap v1 executable quotes calibrated by Token-2022 multiplier vs. exact constant-product <code className="font-mono text-desk-text">x·y=k</code> reserve haircut.
          </p>
        </div>

        {depth && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums sm:gap-3">
            <span className="border border-desk-border bg-desk-bg px-2 py-0.5 text-desk-muted">
              1h Vol:{' '}
              <strong className="text-desk-text">
                {depth.insufficientVolSample
                  ? 'N/A'
                  : `${depth.empiricalHourlyVolPct.toFixed(2)}%`}
              </strong>
            </span>
            <span className="border border-desk-border bg-desk-bg px-2 py-0.5 text-desk-muted">
              Ann Vol:{' '}
              <strong className="text-desk-text">
                {depth.insufficientVolSample
                  ? 'N/A'
                  : `${depth.annualizedVolPct.toFixed(1)}%`}
              </strong>
            </span>
          </div>
        )}
      </div>

      {depthError && (
        <div className="flex flex-wrap items-center justify-between gap-2 break-words border-b border-desk-down/40 bg-desk-down/10 px-4 py-2.5 font-mono text-xs text-desk-down">
          <span className="min-w-0 break-words">
            Liquidity Quote Error: {depthError}
          </span>
          {onRetryDepth && (
            <button
              type="button"
              onClick={onRetryDepth}
              className="shrink-0 border border-desk-down/60 bg-desk-panel px-2 py-0.5 text-[11px] text-desk-text transition-colors hover:border-desk-accent hover:text-desk-accent"
            >
              Retry Quote
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 divide-y divide-desk-border xl:grid-cols-12 xl:divide-x xl:divide-y-0">
        {/* Left 7 cols: Multi-Size Jupiter Execution Ladder */}
        <div className="min-w-0 p-4 xl:col-span-7">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-desk-text">
              <ChartBar size={14} className="shrink-0 text-desk-accent" />
              <span>Executable Slippage Ladder (Click Size to Load Sizer)</span>
            </div>
            {depth?.cliffDetectedAtUsd && (
              <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 border border-desk-down/60 bg-desk-down/10 px-2 py-0.5 font-mono text-[10px] text-desk-down">
                <WarningOctagon size={12} />
                CLIFF @ ${depth.cliffDetectedAtUsd.toLocaleString()}
              </span>
            )}
          </div>

          {depthLoading && !depth ? (
            <div className="space-y-2 py-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-7 w-full animate-pulse bg-desk-elevated"
                />
              ))}
            </div>
          ) : (
            <div className="w-full max-w-full overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-xs">
                <thead>
                  <tr className="border-b border-desk-border bg-desk-bg font-mono text-[10px] uppercase text-desk-muted">
                    <th className="px-2.5 py-1.5 text-left font-medium">
                      Order Size
                    </th>
                    <th className="px-2.5 py-1.5 text-right font-medium">
                      Calib Exec Px
                    </th>
                    <th className="px-2.5 py-1.5 text-right font-medium">
                      Real Impact
                    </th>
                    <th className="px-2.5 py-1.5 text-right font-medium">
                      Naive x·y=k
                    </th>
                    <th className="px-2.5 py-1.5 text-left font-medium">
                      Solana Venue Route (Prop-AMM / CLMM)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-desk-border font-mono tabular-nums">
                  {displayRungs.map((rung) => {
                    const isCurrent = rung.notionalUsd === activeNotionalUsd;
                    const barWidthPct = Math.min(
                      100,
                      Math.max(2, (rung.effectiveImpactPct / 5) * 100)
                    );

                    return (
                      <tr
                        key={rung.notionalUsd}
                        onClick={() => onSelectNotional(rung.notionalUsd)}
                        className={`cursor-pointer select-none transition-colors ${
                          isCurrent
                            ? 'bg-desk-accent/15'
                            : 'hover:bg-desk-hover'
                        }`}
                      >
                        <td className="px-2.5 py-2 text-left">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-desk-text">
                              ${rung.notionalUsd.toLocaleString('en-US')}
                            </span>
                            {rung.isLiquidityCliff && (
                              <span className="border border-desk-down/50 bg-desk-down/15 px-1 text-[9px] text-desk-down">
                                CLIFF
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 text-right text-desk-text">
                          {formatUnsignedUsd(rung.calibratedExecPriceUsd)}
                        </td>
                        <td className="px-2.5 py-2 text-right">
                          <div className="flex flex-col items-end gap-0.5">
                            <span
                              className={`font-semibold ${
                                rung.effectiveImpactPct >= 2.5
                                  ? 'text-desk-down'
                                  : rung.effectiveImpactPct >= 0.8
                                  ? 'text-desk-warn'
                                  : 'text-desk-up'
                              }`}
                            >
                              {rung.effectiveImpactPct.toFixed(2)}%
                            </span>
                            <div className="h-1 w-16 bg-desk-bg">
                              <div
                                className={`h-full ${
                                  rung.effectiveImpactPct >= 2.5
                                    ? 'bg-desk-down'
                                    : rung.effectiveImpactPct >= 0.8
                                    ? 'bg-desk-warn'
                                    : 'bg-desk-up'
                                }`}
                                style={{ width: `${barWidthPct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="px-2.5 py-2 text-right text-desk-muted">
                          {rung.naiveConstantProductImpactPct >= 99.9
                            ? '>99%'
                            : `${rung.naiveConstantProductImpactPct.toFixed(2)}%`}
                        </td>
                        <td className="px-2.5 py-2 font-sans text-[11px] text-desk-muted">
                          <span
                            className="line-clamp-1"
                            title={rung.dominantVenue}
                          >
                            {rung.dominantVenue}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right 5 cols: 72h Calibrated Hourly Pool Price vs Benchmark Chart */}
        <div className="flex min-w-0 flex-col justify-between p-4 xl:col-span-5">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-desk-text">
                <ChartLine size={14} className="shrink-0 text-desk-accent" />
                <span>72h Calibrated Pool Price vs. Benchmark</span>
              </div>
              {hoveredCandle && (
                <div className="font-mono text-[11px] tabular-nums text-desk-muted">
                  <span className="text-desk-text">
                    {formatUnsignedUsd(hoveredCandle.calibratedPoolCloseUsd)}
                  </span>{' '}
                  <span className="text-desk-dim">
                    ({hoveredCandle.isoTime.slice(5, 16).replace('T', ' ')} UTC)
                  </span>
                </div>
              )}
            </div>

            {chartGeom ? (
              <div className="relative w-full overflow-hidden border border-desk-border bg-desk-bg p-2">
                <svg
                  viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
                  className="h-[168px] w-full overflow-visible"
                  onMouseLeave={() => setHoverCandleIdx(null)}
                >
                  {/* Horizontal Grid Lines */}
                  {[0.2, 0.5, 0.8].map((ratio) => {
                    const y = 14 + ratio * (chartGeom.height - 28);
                    return (
                      <line
                        key={ratio}
                        x1={8}
                        x2={chartGeom.width - 8}
                        y1={y}
                        y2={y}
                        stroke="#1E2532"
                        strokeDasharray="2 3"
                        strokeWidth="1"
                      />
                    );
                  })}

                  {/* Benchmark Reference Dashed Line */}
                  {chartGeom.benchY !== null && (
                    <line
                      x1={8}
                      x2={chartGeom.width - 8}
                      y1={chartGeom.benchY}
                      y2={chartGeom.benchY}
                      stroke="#F59E0B"
                      strokeDasharray="4 4"
                      strokeWidth="1.2"
                    />
                  )}

                  {/* Calibrated Pool Close Line */}
                  <path
                    d={chartGeom.pathD}
                    fill="none"
                    stroke="#22B8CF"
                    strokeWidth="1.75"
                  />

                  {/* Active Hover Crosshair Guide Line (behind Benchmark pill so text is never crossed) */}
                  {hoverCandleIdx !== null &&
                    chartGeom.pts[hoverCandleIdx] && (
                      <line
                        pointerEvents="none"
                        x1={chartGeom.toX(hoverCandleIdx)}
                        x2={chartGeom.toX(hoverCandleIdx)}
                        y1={8}
                        y2={chartGeom.height - 8}
                        stroke="#596375"
                        strokeWidth="1"
                      />
                    )}

                  {/* Benchmark Reference Badge (rendered above price path & guide lines with collision-aware placement) */}
                  {chartGeom.benchY !== null &&
                    (() => {
                      const benchLabel = `Bench ${formatUnsignedUsd(
                        chartGeom.benchPrice
                      )}`;
                      const badgeWidth = Math.max(
                        98,
                        Math.ceil(benchLabel.length * 6.3 + 12)
                      );
                      const badgeHeight = 15;

                      const yCandidates: number[] = [];
                      if (chartGeom.benchY >= 21) {
                        yCandidates.push(chartGeom.benchY - 17);
                      }
                      if (chartGeom.benchY <= chartGeom.height - 21) {
                        yCandidates.push(chartGeom.benchY + 3);
                      }
                      if (yCandidates.length === 0) {
                        yCandidates.push(
                          Math.max(
                            4,
                            Math.min(
                              chartGeom.height - 19,
                              chartGeom.benchY - 17
                            )
                          )
                        );
                      }

                      const xCandidates = [
                        12,
                        chartGeom.width - 8 - badgeWidth,
                      ];

                      let bestBox = { x: xCandidates[0], y: yCandidates[0] };
                      let bestClearance = -Infinity;

                      for (const candX of xCandidates) {
                        for (const candY of yCandidates) {
                          let minVertDist = 999;
                          for (let i = 0; i < chartGeom.pts.length; i++) {
                            const px = chartGeom.toX(i);
                            const py = chartGeom.toY(
                              chartGeom.pts[i].calibratedPoolCloseUsd
                            );
                            if (
                              px >= candX - 6 &&
                              px <= candX + badgeWidth + 6
                            ) {
                              const gap =
                                py < candY
                                  ? candY - py
                                  : py > candY + badgeHeight
                                  ? py - (candY + badgeHeight)
                                  : -Math.min(
                                      py - candY,
                                      candY + badgeHeight - py
                                    );
                              if (gap < minVertDist) {
                                minVertDist = gap;
                              }
                            }
                            if (i > 0) {
                              const prevX = chartGeom.toX(i - 1);
                              const prevY = chartGeom.toY(
                                chartGeom.pts[i - 1].calibratedPoolCloseUsd
                              );
                              if (
                                Math.max(prevX, px) >= candX - 4 &&
                                Math.min(prevX, px) <= candX + badgeWidth + 4
                              ) {
                                const midY = (prevY + py) / 2;
                                const segGap =
                                  midY < candY
                                    ? candY - midY
                                    : midY > candY + badgeHeight
                                    ? midY - (candY + badgeHeight)
                                    : -Math.min(
                                        midY - candY,
                                        candY + badgeHeight - midY
                                      );
                                if (segGap < minVertDist) {
                                  minVertDist = segGap;
                                }
                              }
                            }
                          }
                          if (minVertDist > bestClearance + 2) {
                            bestClearance = minVertDist;
                            bestBox = { x: candX, y: candY };
                          }
                        }
                      }

                      return (
                        <g pointerEvents="none">
                          <rect
                            x={bestBox.x}
                            y={bestBox.y}
                            width={badgeWidth}
                            height={badgeHeight}
                            fill="#080A0D"
                            fillOpacity="1"
                            stroke="#F59E0B"
                            strokeOpacity="0.45"
                            strokeWidth="0.75"
                          />
                          <text
                            x={bestBox.x + badgeWidth / 2}
                            y={bestBox.y + 10.5}
                            textAnchor="middle"
                            fill="#F59E0B"
                            fontSize="10"
                            fontFamily="monospace"
                          >
                            {benchLabel}
                          </text>
                        </g>
                      );
                    })()}

                  {/* Active Hover Marker Dot */}
                  {hoverCandleIdx !== null &&
                    chartGeom.pts[hoverCandleIdx] && (
                      <circle
                        pointerEvents="none"
                        cx={chartGeom.toX(hoverCandleIdx)}
                        cy={chartGeom.toY(
                          chartGeom.pts[hoverCandleIdx].calibratedPoolCloseUsd
                        )}
                        r={3.5}
                        fill="#22B8CF"
                        stroke="#080A0D"
                        strokeWidth="1.5"
                      />
                    )}

                  {/* Interactive Hover Columns */}
                  {chartGeom.pts.map((pt, idx) => {
                    const x = chartGeom.toX(idx);
                    const colWidth =
                      chartGeom.width / Math.max(1, chartGeom.pts.length);
                    return (
                      <rect
                        key={pt.timestampUnix}
                        x={x - colWidth / 2}
                        y={0}
                        width={colWidth}
                        height={chartGeom.height}
                        fill="transparent"
                        onMouseEnter={() => setHoverCandleIdx(idx)}
                      />
                    );
                  })}
                </svg>

                <div className="mt-1 flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] tabular-nums text-desk-dim">
                  <span>Low {formatUnsignedUsd(chartGeom.lo)}</span>
                  <span>
                    Divided by {depth?.activeMultiplier.toFixed(4)}x Token-2022 Factor
                  </span>
                  <span>High {formatUnsignedUsd(chartGeom.hi)}</span>
                </div>
              </div>
            ) : (
              <div className="flex h-[180px] items-center justify-center border border-desk-border bg-desk-bg px-3 text-center font-mono text-xs text-desk-muted">
                {depthLoading
                  ? 'Loading GeckoTerminal hourly pool OHLCV...'
                  : 'Insufficient hourly OHLCV candles for this pool'}
              </div>
            )}
          </div>

          {/* Blocked Perp Traps Notice if present */}
          {selectedRow && selectedRow.blockedTraps.length > 0 && (
            <div className="mt-3 min-w-0 break-words border border-desk-down/40 bg-desk-down/10 px-3 py-2 text-[11px]">
              <div className="font-mono font-semibold text-desk-down">
                Share-Class &amp; Liquidity Trap Filter Active ({selectedRow.blockedTraps.length} Blocked)
              </div>
              <ul className="mt-1 space-y-0.5 font-mono text-[10px] text-desk-muted">
                {selectedRow.blockedTraps.map((t) => (
                  <li key={`${t.venue}-${t.symbol}`}>
                    · {t.venue} <strong className="text-desk-text">{t.symbol}</strong>:{' '}
                    {t.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

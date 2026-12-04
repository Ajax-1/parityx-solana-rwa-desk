'use client';

import React from 'react';
import {
  GitDiff,
  Lightning,
  Scales,
  WarningDiamond,
} from '@phosphor-icons/react';
import { formatSignedPct } from '@/lib/math/parityEngine';
import { HedgeMode, ParityAssetRow } from '@/lib/types';

export interface ScenarioPreset {
  id: string;
  title: string;
  subtitle: string;
  symbol: string;
  notionalUsd: number;
  hedgeMode: HedgeMode;
  cooldownMinutes: number;
}

export const LIVE_SCENARIO_PRESETS: ScenarioPreset[] = [
  {
    id: 'split-illusion',
    title: '8.0x Stock Split Illusion',
    subtitle: 'SNDKx raw pool vs Token-2022 scaledUiAmount calibration',
    symbol: 'SNDKx',
    notionalUsd: 5_000,
    hedgeMode: 'SPOT_PARITY_CONVERGENCE',
    cooldownMinutes: 2,
  },
  {
    id: 'dividend-sign-flip',
    title: 'Dividend Sign-Flip Audit',
    subtitle: 'SPYx 1.0075x accrual flips apparent premium into true discount',
    symbol: 'SPYx',
    notionalUsd: 10_000,
    hedgeMode: 'SPOT_PARITY_CONVERGENCE',
    cooldownMinutes: 2,
  },
  {
    id: 'unicorn-cliff-stress',
    title: 'Unicorn $50k Depth & Trap Filter',
    subtitle: 'ANTx Prop-AMM routing + blocks $2,050 IO:ANTH share-class trap',
    symbol: 'ANTx',
    notionalUsd: 50_000,
    hedgeMode: 'PERP_CASH_AND_CARRY',
    cooldownMinutes: 3,
  },
  {
    id: 'bluechip-carry',
    title: '24/7 Perp Cash-and-Carry',
    subtitle: 'AAPLx / NVDAx live US tape vs CLOB Perp basis & funding stress',
    symbol: 'AAPLx',
    notionalUsd: 25_000,
    hedgeMode: 'PERP_CASH_AND_CARRY',
    cooldownMinutes: 1,
  },
];

interface ScenarioPresetBarProps {
  rows: ParityAssetRow[];
  activeSymbol: string;
  activeNotional: number;
  onSelectPreset: (preset: ScenarioPreset) => void;
}

export function ScenarioPresetBar({
  rows,
  activeSymbol,
  activeNotional,
  onSelectPreset,
}: ScenarioPresetBarProps) {
  const rowMap = new Map(rows.map((r) => [r.asset.symbol, r]));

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
          {LIVE_SCENARIO_PRESETS.map((preset) => {
            const liveRow = rowMap.get(preset.symbol);
            const isSelected =
              activeSymbol === preset.symbol &&
              activeNotional === preset.notionalUsd;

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

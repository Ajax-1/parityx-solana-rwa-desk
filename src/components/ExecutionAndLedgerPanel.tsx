'use client';

import React, { useEffect, useState } from 'react';
import {
  CheckCircle,
  Cpu,
  DownloadSimple,
  Play,
  Prohibit,
  Trash,
  Warning,
} from '@phosphor-icons/react';
import { formatSignedUsd, formatUnsignedUsd } from '@/lib/math/parityEngine';
import {
  CashAndCarryBreakdown,
  HedgeMode,
  MainnetSimulationReceipt,
  PaperPosition,
  ParityAssetRow,
  PerpVenueQuote,
  RiskGuardrailCheck,
  SplitOptimizationResult,
} from '@/lib/types';

interface ExecutionAndLedgerPanelProps {
  selectedRow: ParityAssetRow | null;
  allRows: ParityAssetRow[];
  orderSide: 'BUY' | 'SELL';
  notionalUsd: number;
  selectedTranches: number;
  onApplyOptimalSplit: () => void;
  hedgeMode: HedgeMode;
  selectedPerp: PerpVenueQuote | null;
  waterfall: CashAndCarryBreakdown;
  splitResult: SplitOptimizationResult;
  guardrails: RiskGuardrailCheck[];
  overrideRiskBlocks: boolean;
  onToggleOverrideRiskBlocks: (checked: boolean) => void;
  depthLoading: boolean;
  depthReady: boolean;
  simReceipt: MainnetSimulationReceipt | null;
  simLoading: boolean;
  simError: string | null;
  onRunMainnetSimulation: () => Promise<MainnetSimulationReceipt | null>;
  positions: PaperPosition[];
  onRecordPaperPosition: (receipt: MainnetSimulationReceipt) => void;
  onClosePosition: (id: string) => void;
  onClearAllPositions: () => void;
}

export function ExecutionAndLedgerPanel({
  selectedRow,
  allRows,
  orderSide,
  notionalUsd,
  selectedTranches,
  onApplyOptimalSplit,
  hedgeMode,
  selectedPerp,
  waterfall,
  splitResult,
  guardrails,
  overrideRiskBlocks,
  onToggleOverrideRiskBlocks,
  depthLoading,
  depthReady,
  simReceipt,
  simLoading,
  simError,
  onRunMainnetSimulation,
  positions,
  onRecordPaperPosition,
  onClosePosition,
  onClearAllPositions,
}: ExecutionAndLedgerPanelProps) {
  const [executingPaper, setExecutingPaper] = useState(false);
  const [showRawLogs, setShowRawLogs] = useState(false);
  const [commitBlockNotice, setCommitBlockNotice] = useState<string | null>(
    null
  );

  useEffect(() => {
    setCommitBlockNotice(null);
  }, [selectedRow?.asset.symbol, orderSide, notionalUsd, selectedTranches]);

  const activeSimReceipt =
    simReceipt &&
    simReceipt.symbol === selectedRow?.asset.symbol &&
    simReceipt.side === orderSide &&
    Math.abs(simReceipt.notionalUsd - notionalUsd) < 1 &&
    simReceipt.tranchesCount === selectedTranches
      ? simReceipt
      : null;

  const passChecks = guardrails.filter((g) => g.severity === 'PASS');
  const warnChecks = guardrails.filter((g) => g.severity === 'WARN');
  const blockingChecks = guardrails.filter((g) => g.severity === 'BLOCK');
  const isBlocked = blockingChecks.length > 0;
  const canRemediateWithSplit = blockingChecks.some(
    (g) => g.remediationAction === 'APPLY_OPTIMAL_SPLIT'
  );

  const handlePaperCommit = async () => {
    if (!depthReady || isBlocked) return;
    setExecutingPaper(true);
    setCommitBlockNotice(null);
    try {
      let receipt = activeSimReceipt;
      if (!receipt) {
        receipt = await onRunMainnetSimulation();
      }
      if (receipt) {
        if (!receipt.simulationPassed) {
          setCommitBlockNotice(
            `Paper booking halted: Solana Mainnet BPF VM simulation reverted (${
              receipt.vmResult.err || 'Program execution failed'
            }).`
          );
          return;
        }
        onRecordPaperPosition(receipt);
      }
    } finally {
      setExecutingPaper(false);
    }
  };

  const handleExportAuditJson = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAtIso: new Date().toISOString(),
            desk: 'ParityX Institutional Solana RWA Execution Desk',
            openPaperPositions: positions,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `parityx-paper-ledger-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const rowMap = new Map(allRows.map((r) => [r.asset.symbol, r]));

  return (
    <section className="w-full min-w-0 overflow-hidden border border-desk-border bg-desk-panel">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-desk-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-desk-text">
            Stage 4 · Pre-Trade Risk Guardrails, Solana Mainnet BPF Preview &amp; Paper Ledger
          </h2>
          <p className="text-[11px] text-desk-muted">
            Constructs real Jupiter Swap v1 <code className="font-mono text-desk-text">VersionedTransaction</code> payloads and runs zero-fund Solana Mainnet <code className="font-mono text-desk-text">simulateTransaction</code> (<code className="font-mono text-desk-text">sigVerify: false</code>) before booking paper positions.
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 border border-desk-border bg-desk-bg px-2.5 py-1 text-[11px] text-desk-muted hover:border-desk-borderStrong">
          <input
            type="checkbox"
            checked={overrideRiskBlocks}
            onChange={(e) => onToggleOverrideRiskBlocks(e.target.checked)}
            className="accent-[#F59E0B]"
          />
          <span>Override Risk Blocks (Stress-Test Mode)</span>
        </label>
      </div>

      <div className="grid grid-cols-1 divide-y divide-desk-border xl:grid-cols-12 xl:divide-x xl:divide-y-0">
        {/* Left 5 cols: 5 Pre-Trade Institutional Risk Guardrails */}
        <div className="min-w-0 p-4 xl:col-span-5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-desk-text">
                Pre-Trade Institutional Risk Gate
              </span>
              <span className="font-mono text-[10px] tabular-nums text-desk-muted">
                (
                <span
                  className={
                    passChecks.length > 0 ? 'text-desk-up' : 'text-desk-muted'
                  }
                >
                  {passChecks.length} PASS
                </span>
                {' / '}
                <span
                  className={
                    warnChecks.length > 0 ? 'text-desk-warn' : 'text-desk-muted'
                  }
                >
                  {warnChecks.length} WARN
                </span>
                {' / '}
                <span
                  className={
                    blockingChecks.length > 0
                      ? 'font-semibold text-desk-down'
                      : 'text-desk-muted'
                  }
                >
                  {blockingChecks.length} BLOCK
                </span>
                )
              </span>
            </div>
            {canRemediateWithSplit && (
              <button
                type="button"
                onClick={onApplyOptimalSplit}
                className="border border-desk-accent bg-desk-accent/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-desk-accent hover:bg-desk-accent/25"
              >
                Apply {splitResult.optimal.tranches}x Optimal Split
              </button>
            )}
          </div>

          <div className="divide-y divide-desk-border border border-desk-border bg-desk-bg">
            {guardrails.map((check) => {
              const icon =
                check.severity === 'PASS' ? (
                  <CheckCircle size={14} className="text-desk-up shrink-0" />
                ) : check.severity === 'WARN' ? (
                  <Warning size={14} className="text-desk-warn shrink-0" />
                ) : (
                  <Prohibit size={14} className="text-desk-down shrink-0" />
                );

              return (
                <div key={check.id} className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {icon}
                      <span className="text-xs font-medium text-desk-text">
                        {check.title}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 whitespace-nowrap border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                        check.severity === 'PASS'
                          ? 'border-desk-up/40 bg-desk-up/10 text-desk-up'
                          : check.severity === 'WARN'
                          ? 'border-desk-warn/40 bg-desk-warn/10 text-desk-warn'
                          : 'border-desk-down/50 bg-desk-down/15 font-semibold text-desk-down'
                      }`}
                    >
                      {check.metricValue}
                    </span>
                  </div>
                  <p className="mt-1 pl-5 text-[11px] leading-snug text-desk-muted">
                    {check.explanation}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right 7 cols: Mainnet BPF Simulator + Execution Controls */}
        <div className="flex min-w-0 flex-col justify-between p-4 xl:col-span-7">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-desk-text">
                <Cpu size={14} className="shrink-0 text-desk-accent" />
                <span>
                  Solana Mainnet Transaction Assembly &amp; BPF VM Execution Receipt
                </span>
              </div>

              <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    if (depthReady) onRunMainnetSimulation();
                  }}
                  disabled={!depthReady || simLoading || !selectedRow}
                  className="flex w-full max-w-full items-center justify-center gap-1.5 whitespace-normal border border-desk-borderStrong bg-desk-elevated px-3 py-1.5 text-center font-mono text-xs font-medium text-desk-text transition-colors hover:border-desk-accent hover:text-desk-accent active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-55 sm:w-auto"
                >
                  <Play size={12} weight="fill" className="shrink-0" />
                  <span>
                    {simLoading
                      ? 'Simulating on Mainnet...'
                      : depthLoading
                      ? 'Syncing Depth Ladder...'
                      : !depthReady
                      ? 'Depth Quote Required'
                      : 'Simulate Mainnet Tx (0 Gas)'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handlePaperCommit}
                  disabled={
                    !depthReady ||
                    isBlocked ||
                    simLoading ||
                    executingPaper ||
                    !selectedRow
                  }
                  className={`flex w-full max-w-full items-center justify-center gap-1.5 whitespace-normal border px-3.5 py-1.5 text-center font-mono text-xs font-semibold transition-colors active:translate-y-[1px] sm:w-auto ${
                    !depthReady
                      ? 'cursor-not-allowed border-desk-borderStrong bg-desk-elevated text-desk-muted opacity-70'
                      : isBlocked
                      ? 'cursor-not-allowed border-desk-down/50 bg-desk-down/15 text-desk-down'
                      : 'border-desk-accent bg-desk-accent text-desk-bg hover:bg-desk-accent/90'
                  }`}
                >
                  <span>
                    {depthLoading
                      ? 'Calculating Slippage...'
                      : !depthReady
                      ? 'Awaiting Depth Quote'
                      : isBlocked
                      ? `Execution Intercepted (${blockingChecks.length} Risk ${
                          blockingChecks.length === 1 ? 'Block' : 'Blocks'
                        })`
                      : executingPaper
                      ? 'Verifying BPF & Booking...'
                      : 'Execute Paper Position'}
                  </span>
                </button>
              </div>
            </div>

            {(simError || commitBlockNotice) && (
              <div className="mb-3 break-words border border-desk-down/50 bg-desk-down/10 px-3 py-2 font-mono text-xs text-desk-down">
                {simError ? `Simulation Error: ${simError}` : commitBlockNotice}
              </div>
            )}

            {activeSimReceipt ? (
              <div className="min-w-0 border border-desk-border bg-desk-bg p-3 font-mono text-xs">
                <div className="grid grid-cols-2 gap-3 border-b border-desk-border pb-2.5 sm:grid-cols-4">
                  <div className="min-w-0">
                    <div className="text-[10px] text-desk-muted">VM STATUS</div>
                    <div
                      className={`mt-0.5 font-semibold ${
                        activeSimReceipt.simulationPassed
                          ? 'text-desk-up'
                          : 'text-desk-down'
                      }`}
                    >
                      {activeSimReceipt.simulationPassed
                        ? 'BPF SUCCESS (err: null)'
                        : 'VM REVERTED'}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] text-desk-muted">
                      COMPUTE UNITS
                    </div>
                    <div className="mt-0.5 font-semibold tabular-nums text-desk-text">
                      {activeSimReceipt.vmResult.unitsConsumed.toLocaleString('en-US')} CU
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] text-desk-muted">
                      TX PAYLOAD (V{activeSimReceipt.txInspection.version})
                    </div>
                    <div className="mt-0.5 tabular-nums text-desk-text">
                      {activeSimReceipt.txInspection.serializedBytes} / 1232 bytes
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] text-desk-muted">
                      MAINNET SLOT
                    </div>
                    <div className="mt-0.5 tabular-nums text-desk-text">
                      #{activeSimReceipt.vmResult.slot.toLocaleString('en-US')}
                    </div>
                  </div>
                </div>

                <div className="mt-2.5 grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-2">
                  <div className="min-w-0 break-words text-desk-muted">
                    Authority:{' '}
                    <span className="text-desk-text">
                      {activeSimReceipt.executionAuthority.slice(0, 6)}...
                      {activeSimReceipt.executionAuthority.slice(-6)}
                    </span>{' '}
                    <span className="border border-desk-border px-1 text-[9px] text-desk-accent">
                      {activeSimReceipt.authorityMode === 'CONNECTED_WALLET'
                        ? 'WALLET'
                        : 'SANDBOX EOA'}
                    </span>
                  </div>
                  <div className="min-w-0 break-words text-desk-muted sm:text-right">
                    Instructions:{' '}
                    <strong className="text-desk-text">
                      {activeSimReceipt.txInspection.compiledInstructionsCount}
                    </strong>{' '}
                    · ALTs:{' '}
                    <strong className="text-desk-text">
                      {activeSimReceipt.txInspection.addressLookupTables}
                    </strong>{' '}
                    · Keys:{' '}
                    <strong className="text-desk-text">
                      {activeSimReceipt.txInspection.staticAccountKeys}
                    </strong>
                  </div>
                  <div className="min-w-0 break-words text-desk-muted sm:col-span-2">
                    CPI Route:{' '}
                    <span className="text-desk-text">
                      {activeSimReceipt.routeLabels.join(' → ') || 'Direct Swap'}
                    </span>{' '}
                    | Calibrated Fill:{' '}
                    <strong className="text-desk-up">
                      {activeSimReceipt.totalCalibratedShares.toFixed(4)}{' '}
                      {activeSimReceipt.symbol} @{' '}
                      {formatUnsignedUsd(activeSimReceipt.calibratedExecPriceUsd)}
                    </strong>
                  </div>
                </div>

                <div className="mt-2 border-t border-desk-border pt-2">
                  <button
                    type="button"
                    onClick={() => setShowRawLogs((v) => !v)}
                    className="text-[10px] text-desk-accent hover:underline"
                  >
                    {showRawLogs
                      ? 'Hide Solana BPF Program Logs'
                      : `Inspect Solana BPF Program Logs (${activeSimReceipt.vmResult.logs.length} lines)`}
                  </button>
                  {showRawLogs && (
                    <pre className="mt-1.5 max-h-36 w-full max-w-full overflow-x-auto overflow-y-auto border border-desk-border bg-desk-panel p-2 text-[10px] leading-relaxed text-desk-muted">
                      {activeSimReceipt.vmResult.logs.join('\n')}
                    </pre>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex min-h-[160px] flex-col items-center justify-center border border-desk-border bg-desk-bg px-4 py-4 text-center">
                <p className="font-mono text-xs text-desk-text">
                  No Mainnet BPF simulation run for current order ticket yet
                </p>
                <p className="mt-1 max-w-md text-[11px] text-desk-muted">
                  Click &ldquo;Simulate Mainnet Tx (0 Gas)&rdquo; to assemble a live Jupiter Swap v1 VersionedTransaction and execute it inside Solana Mainnet&apos;s BPF runtime using your wallet or our funded EOA sandbox pool.
                </p>
              </div>
            )}
          </div>

          {/* Paper Cash-and-Carry Execution Ledger */}
          <div className="mt-4 min-w-0 border-t border-desk-border pt-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-desk-text">
                Live Paper Cash-and-Carry Ledger ({positions.length} Open)
              </span>
              {positions.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                  <button
                    type="button"
                    onClick={handleExportAuditJson}
                    className="flex items-center gap-1 border border-desk-border bg-desk-bg px-2 py-0.5 text-desk-muted hover:text-desk-text"
                  >
                    <DownloadSimple size={11} />
                    <span>Export Audit JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClearAllPositions}
                    className="flex items-center gap-1 border border-desk-border bg-desk-bg px-2 py-0.5 text-desk-muted hover:text-desk-down"
                  >
                    <Trash size={11} />
                    <span>Clear All</span>
                  </button>
                </div>
              )}
            </div>

            {positions.length === 0 ? (
              <div className="border border-desk-border bg-desk-bg px-3 py-3 text-[11px] text-desk-muted">
                Zero-fund paper ledger is empty. Pass pre-trade risk guardrails (or apply optimal split) and click <strong className="text-desk-text">Execute Paper Position</strong> to book a live mark-to-market hedged position with its Mainnet BPF compute-unit receipt.
              </div>
            ) : (
              <div className="w-full max-w-full overflow-x-auto border border-desk-border bg-desk-bg">
                <table className="w-full min-w-[580px] border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-desk-border font-mono text-[10px] text-desk-muted">
                      <th className="px-2.5 py-1.5 text-left font-medium">
                        Position / Hedge
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Notional / Shares
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Entry vs Live Mark
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Live MTM PnL
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        BPF Receipt
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-desk-border font-mono tabular-nums">
                    {positions.map((pos) => {
                      const liveRow = rowMap.get(pos.symbol);
                      const isLongOnchain =
                        pos.side === 'LONG_ONCHAIN_SHORT_HEDGE' ||
                        pos.side === 'LONG_ONCHAIN_SPOT_PARITY';
                      const hasPerpHedge =
                        pos.side === 'LONG_ONCHAIN_SHORT_HEDGE' ||
                        pos.side === 'SHORT_ONCHAIN_LONG_HEDGE';

                      const liveSpot =
                        liveRow?.calibratedDexPriceUsd ?? pos.entryExecPriceUsd;
                      const matchedPerp =
                        pos.perpVenue && pos.perpSymbol
                          ? liveRow?.allPerps.find(
                              (p) =>
                                p.venue === pos.perpVenue &&
                                p.symbol === pos.perpSymbol
                            ) ?? liveRow?.bestPerp
                          : liveRow?.bestPerp;
                      const liveRef = hasPerpHedge
                        ? matchedPerp?.lastPriceUsd ??
                          pos.entryBenchmarkOrPerpUsd
                        : liveRow?.benchmark.priceUsd ??
                          pos.entryBenchmarkOrPerpUsd;

                      const onchainLegPnl = isLongOnchain
                        ? pos.calibratedShares *
                          (liveSpot - pos.entryExecPriceUsd)
                        : pos.calibratedShares *
                          (pos.entryExecPriceUsd - liveSpot);
                      const perpLegPnl = !hasPerpHedge
                        ? 0
                        : isLongOnchain
                        ? pos.calibratedShares *
                          (pos.entryBenchmarkOrPerpUsd - liveRef)
                        : pos.calibratedShares *
                          (liveRef - pos.entryBenchmarkOrPerpUsd);
                      const hoursHeld = Math.max(
                        0,
                        (Date.now() - new Date(pos.openedAtIso).getTime()) /
                          3_600_000
                      );
                      const accruedFunding = hasPerpHedge
                        ? pos.notionalUsd *
                          ((isLongOnchain ? 1 : -1) *
                            (pos.hourlyFundingPct / 100)) *
                          hoursHeld
                        : 0;

                      const totalMtmUsd =
                        onchainLegPnl + perpLegPnl + accruedFunding;

                      return (
                        <tr key={pos.id}>
                          <td className="px-2.5 py-2 font-sans">
                            <div className="font-mono font-semibold text-desk-text">
                              {isLongOnchain ? 'LONG' : 'SELL'} {pos.symbol} (
                              {pos.tranchesExecuted}x clip)
                            </div>
                            <div className="text-[10px] text-desk-muted">
                              {pos.perpVenue
                                ? `${
                                    isLongOnchain ? 'Short' : 'Long'
                                  } ${pos.perpVenue}${
                                    pos.perpSymbol ? ` · ${pos.perpSymbol}` : ''
                                  }`
                                : 'Spot Parity Leg'}
                            </div>
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <div className="text-desk-text">
                              ${pos.notionalUsd.toLocaleString('en-US')}
                            </div>
                            <div className="text-[10px] text-desk-muted">
                              {pos.calibratedShares.toFixed(3)} sh
                            </div>
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <div className="text-desk-text">
                              {formatUnsignedUsd(pos.entryExecPriceUsd)} →{' '}
                              {formatUnsignedUsd(liveSpot)}
                            </div>
                            <div className="text-[10px] text-desk-muted">
                              Mult {pos.entryMultiplier.toFixed(4)}x
                            </div>
                          </td>
                          <td
                            className={`px-2.5 py-2 text-right font-semibold ${
                              Math.round(totalMtmUsd * 100) >= 0
                                ? 'text-desk-up'
                                : 'text-desk-down'
                            }`}
                          >
                            {formatSignedUsd(totalMtmUsd)}
                          </td>
                          <td className="px-2.5 py-2 text-right text-[10px] text-desk-muted">
                            <div>
                              {pos.bpfReceipt.unitsConsumed.toLocaleString('en-US')} CU
                            </div>
                            <div className="text-desk-dim">
                              #{pos.bpfReceipt.slot.toLocaleString('en-US')}
                            </div>
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => onClosePosition(pos.id)}
                              className="border border-desk-border px-2 py-0.5 text-[10px] text-desk-muted hover:border-desk-down hover:text-desk-down"
                            >
                              Unwind
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

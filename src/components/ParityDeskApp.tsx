'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWallet } from '@solana/wallet-adapter-react';
import { ArrowSquareOut } from '@phosphor-icons/react';
import {
  computeCashAndCarryWaterfall,
  evaluateRiskGuardrails,
  execPriceFromImpactPct,
  optimizeAlmgrenChrissSplit,
} from '@/lib/math/parityEngine';
import {
  DepthApiResponse,
  HedgeMode,
  MainnetSimulationReceipt,
  PaperPosition,
  ParityAssetRow,
  RadarApiResponse,
} from '@/lib/types';
import { DepthAndChartPanel } from './DepthAndChartPanel';
import { ExecutionAndLedgerPanel } from './ExecutionAndLedgerPanel';
import { ParityRadarTable } from './ParityRadarTable';
import { QuantSizerPanel } from './QuantSizerPanel';
import {
  buildDynamicScenarioPresets,
  ScenarioPreset,
  ScenarioPresetBar,
} from './ScenarioPresetBar';
import { TopTelemetryBar } from './TopTelemetryBar';
import { WalletInspectorDrawer } from './WalletInspectorDrawer';

const PAPER_LEDGER_STORAGE_KEY = 'parityx_paper_ledger_v1';
const CLIENT_DEPTH_TTL_MS = 45_000;
const STANDARD_DEPTH_NOTIONALS = new Set([
  100, 1_000, 5_000, 10_000, 25_000, 50_000,
]);

export function ParityDeskApp() {
  const { publicKey } = useWallet();

  // Radar state
  const [radar, setRadar] = useState<RadarApiResponse | null>(null);
  const [radarLoading, setRadarLoading] = useState<boolean>(true);
  const [radarError, setRadarError] = useState<string | null>(null);

  // Active Desk Selection
  const [selectedSymbol, setSelectedSymbol] = useState<string>('MCDx');
  const [orderSide, setOrderSide] = useState<'BUY' | 'SELL'>('BUY');
  const [notionalUsd, setNotionalUsd] = useState<number>(10_000);
  const [debouncedNotional, setDebouncedNotional] = useState<number>(10_000);
  const [hedgeMode, setHedgeMode] = useState<HedgeMode>(
    'SPOT_PARITY_CONVERGENCE'
  );
  const [preferredPerpKey, setPreferredPerpKey] = useState<string>('');
  const [horizonDays, setHorizonDays] = useState<number>(7);
  const [cooldownMinutes, setCooldownMinutes] = useState<number>(2);
  const [selectedTranches, setSelectedTranches] = useState<number>(1);
  const [overrideRiskBlocks, setOverrideRiskBlocks] = useState<boolean>(false);

  // Depth & Hourly Chart state + 45s client cache & in-flight coalescing
  const [depth, setDepth] = useState<DepthApiResponse | null>(null);
  const [depthRefreshNonce, setDepthRefreshNonce] = useState<number>(0);
  const [depthFetchStatus, setDepthFetchStatus] = useState<{
    key: string;
    phase: 'loading' | 'loaded' | 'error';
    error: string | null;
  }>({
    key: '',
    phase: 'loading',
    error: null,
  });
  const depthCacheRef = useRef<
    Map<string, { data: DepthApiResponse; expiresAtMs: number }>
  >(new Map());
  const depthInflightRef = useRef<Map<string, Promise<DepthApiResponse>>>(
    new Map()
  );

  const getCachedDepth = useCallback(
    (
      sym: string,
      side: 'BUY' | 'SELL',
      notional: number
    ): DepthApiResponse | null => {
      const now = Date.now();
      const exact = depthCacheRef.current.get(`${sym}:${side}:${notional}`);
      if (exact && now < exact.expiresAtMs) {
        return exact.data;
      }
      if (STANDARD_DEPTH_NOTIONALS.has(notional)) {
        const std = depthCacheRef.current.get(`${sym}:${side}:std`);
        if (std && now < std.expiresAtMs) {
          return {
            ...std.data,
            customQuote:
              std.data.ladder.find((r) => r.notionalUsd === notional) ?? null,
          };
        }
      }
      return null;
    },
    []
  );

  const storeCachedDepth = useCallback(
    (data: DepthApiResponse, requestedNotional: number) => {
      const hasFullStandardLadder =
        data.ladder.length >= STANDARD_DEPTH_NOTIONALS.size;
      const ttlMs = hasFullStandardLadder ? CLIENT_DEPTH_TTL_MS : 5_000;
      const expiresAtMs = Date.now() + ttlMs;
      depthCacheRef.current.set(
        `${data.symbol}:${data.side}:${requestedNotional}`,
        { data, expiresAtMs }
      );
      if (hasFullStandardLadder) {
        depthCacheRef.current.set(`${data.symbol}:${data.side}:std`, {
          data,
          expiresAtMs,
        });
      }
    },
    []
  );

  const fetchDepthShared = useCallback(
    async (
      sym: string,
      side: 'BUY' | 'SELL',
      notional: number,
      lowPriority: boolean = false
    ): Promise<DepthApiResponse> => {
      const cached = getCachedDepth(sym, side, notional);
      if (cached) return cached;

      const isStd = STANDARD_DEPTH_NOTIONALS.has(notional);
      const inflightKey = isStd
        ? `${sym}:${side}:std`
        : `${sym}:${side}:${notional}`;
      const existing = depthInflightRef.current.get(inflightKey);
      if (existing) {
        const base = await existing;
        return isStd
          ? {
              ...base,
              customQuote:
                base.ladder.find((r) => r.notionalUsd === notional) ?? null,
            }
          : base;
      }

      const reqPromise = (async (): Promise<DepthApiResponse> => {
        const init: RequestInit & { priority?: 'low' | 'high' | 'auto' } =
          lowPriority ? { priority: 'low' } : {};
        const res = await fetch(
          `/api/depth?symbol=${encodeURIComponent(
            sym
          )}&side=${side}&notional=${notional}`,
          init
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Depth HTTP ${res.status}`);
        }
        const typed = data as DepthApiResponse;
        storeCachedDepth(typed, notional);
        return typed;
      })();

      depthInflightRef.current.set(inflightKey, reqPromise);
      try {
        const base = await reqPromise;
        return isStd
          ? {
              ...base,
              customQuote:
                base.ladder.find((r) => r.notionalUsd === notional) ?? null,
            }
          : base;
      } finally {
        depthInflightRef.current.delete(inflightKey);
      }
    },
    [getCachedDepth, storeCachedDepth]
  );

  // Mainnet BPF Simulation state
  const [simReceipt, setSimReceipt] =
    useState<MainnetSimulationReceipt | null>(null);
  const [simLoading, setSimLoading] = useState<boolean>(false);
  const [simError, setSimError] = useState<string | null>(null);
  const simRequestSeqRef = useRef<number>(0);
  const simAbortRef = useRef<AbortController | null>(null);

  // Wallet Inspector & Paper Ledger state
  const [walletInspectorOpen, setWalletInspectorOpen] =
    useState<boolean>(false);
  const [positions, setPositions] = useState<PaperPosition[]>([]);

  // Hydrate Paper Ledger from localStorage
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(PAPER_LEDGER_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setPositions(parsed);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const persistPositions = useCallback(
    (
      updater:
        | PaperPosition[]
        | ((prev: PaperPosition[]) => PaperPosition[])
    ) => {
      setPositions((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        try {
          window.localStorage.setItem(
            PAPER_LEDGER_STORAGE_KEY,
            JSON.stringify(next)
          );
        } catch {
          // Ignore storage errors
        }
        return next;
      });
    },
    []
  );

  // Debounce notional input before hitting `/api/depth`
  useEffect(() => {
    const timer = setTimeout(() => {
      const clamped = Math.max(50, Math.min(250_000, Math.round(notionalUsd || 1000)));
      setDebouncedNotional(clamped);
    }, 260);
    return () => clearTimeout(timer);
  }, [notionalUsd]);

  const fetchRadar = useCallback(async () => {
    setRadarLoading(true);
    setRadarError(null);
    try {
      const res = await fetch('/api/radar');
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Radar HTTP ${res.status}`);
      }
      setRadar(data as RadarApiResponse);
    } catch (err) {
      setRadarError(
        err instanceof Error ? err.message : 'Unable to fetch ParityX radar'
      );
    } finally {
      setRadarLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRadar();
    const interval = setInterval(fetchRadar, 45_000);
    return () => clearInterval(interval);
  }, [fetchRadar]);

  const invalidateActiveSimulation = useCallback(() => {
    simRequestSeqRef.current += 1;
    if (simAbortRef.current) {
      simAbortRef.current.abort();
      simAbortRef.current = null;
    }
    setSimLoading(false);
    setSimReceipt(null);
    setSimError(null);
  }, []);

  useEffect(() => {
    return () => {
      if (simAbortRef.current) {
        simAbortRef.current.abort();
      }
    };
  }, []);

  const handleManualRefresh = useCallback(() => {
    depthCacheRef.current.clear();
    fetchRadar();
    setDepthRefreshNonce((n) => n + 1);
  }, [fetchRadar]);

  const rows: ParityAssetRow[] = useMemo(() => radar?.rows ?? [], [radar]);

  const scenarioPresets: ScenarioPreset[] = useMemo(
    () => buildDynamicScenarioPresets(rows),
    [rows]
  );

  const selectedRow: ParityAssetRow | null = useMemo(() => {
    return (
      rows.find((r) => r.asset.symbol === selectedSymbol) ?? rows[0] ?? null
    );
  }, [rows, selectedSymbol]);

  const targetSymbol = selectedRow?.asset.symbol ?? selectedSymbol;

  // Fetch multi-size Jupiter depth + hourly volatility for active symbol, side & notional
  useEffect(() => {
    let cancelled = false;
    const reqKey = `${targetSymbol}:${orderSide}:${debouncedNotional}:${depthRefreshNonce}`;
    const cachedHit = getCachedDepth(
      targetSymbol,
      orderSide,
      debouncedNotional
    );
    if (cachedHit) {
      setDepth(cachedHit);
      setDepthFetchStatus({
        key: reqKey,
        phase: 'loaded',
        error: null,
      });
      return;
    }

    setDepthFetchStatus({
      key: reqKey,
      phase: 'loading',
      error: null,
    });

    (async () => {
      try {
        const data = await fetchDepthShared(
          targetSymbol,
          orderSide,
          debouncedNotional,
          false
        );
        if (!cancelled) {
          setDepth(data);
          setDepthFetchStatus({
            key: reqKey,
            phase: 'loaded',
            error: null,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setDepthFetchStatus({
            key: reqKey,
            phase: 'error',
            error:
              err instanceof Error
                ? err.message
                : 'Liquidity ladder unavailable',
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    targetSymbol,
    orderSide,
    debouncedNotional,
    depthRefreshNonce,
    getCachedDepth,
    fetchDepthShared,
  ]);

  // Low-priority silent background warmup for the 4 dynamic presets after initial /api/radar + foreground depth settle
  useEffect(() => {
    if (radarLoading || rows.length === 0) return;
    let cancelled = false;

    const timer = setTimeout(() => {
      (async () => {
        // Yield until any active foreground depth fetch finishes so visible symbol never competes for Jupiter quota
        const activeForeground = Array.from(depthInflightRef.current.values());
        if (activeForeground.length > 0) {
          await Promise.allSettled(activeForeground);
        }
        for (const preset of scenarioPresets) {
          if (cancelled) break;
          const presetSide = preset.side ?? 'BUY';
          if (getCachedDepth(preset.symbol, presetSide, preset.notionalUsd)) {
            continue;
          }
          try {
            await fetchDepthShared(
              preset.symbol,
              presetSide,
              preset.notionalUsd,
              true
            );
          } catch {
            // Silent background warmup — ignore transient errors
          }
          if (!cancelled) {
            await new Promise((r) => setTimeout(r, 380));
          }
        }
      })();
    }, 320);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    radarLoading,
    rows.length,
    scenarioPresets,
    depthRefreshNonce,
    getCachedDepth,
    fetchDepthShared,
  ]);

  // Strict symbol + side match prevents cross-symbol ladder/chart/volatility contamination during async fetches
  const activeDepth: DepthApiResponse | null = useMemo(() => {
    if (!depth || !selectedRow) return null;
    if (
      depth.symbol !== selectedRow.asset.symbol ||
      depth.side !== orderSide
    ) {
      return null;
    }
    return depth;
  }, [depth, selectedRow, orderSide]);

  const desiredDepthKey = `${targetSymbol}:${orderSide}:${notionalUsd}:${depthRefreshNonce}`;
  const depthReady =
    Boolean(activeDepth) &&
    notionalUsd === debouncedNotional &&
    depthFetchStatus.key === desiredDepthKey &&
    depthFetchStatus.phase === 'loaded';
  const hasCurrentDepthFailed =
    notionalUsd === debouncedNotional &&
    depthFetchStatus.key === desiredDepthKey &&
    depthFetchStatus.phase === 'error';
  const activeDepthError = hasCurrentDepthFailed
    ? depthFetchStatus.error
    : null;
  const canResolveDepth = radarLoading || Boolean(selectedRow);
  const effectiveDepthLoading =
    !depthReady && !hasCurrentDepthFailed && canResolveDepth;

  const liquidPerps = useMemo(
    () => (selectedRow?.allPerps ?? []).filter((p) => p.isLiquidEnough),
    [selectedRow]
  );

  useEffect(() => {
    if (
      selectedRow &&
      liquidPerps.length === 0 &&
      hedgeMode === 'PERP_CASH_AND_CARRY'
    ) {
      setHedgeMode('SPOT_PARITY_CONVERGENCE');
      setPreferredPerpKey('');
    }
  }, [selectedRow, liquidPerps.length, hedgeMode]);

  const selectedPerp = useMemo(() => {
    if (!selectedRow || liquidPerps.length === 0) return null;
    if (preferredPerpKey) {
      const exact = liquidPerps.find((p) => p.contractKey === preferredPerpKey);
      if (exact) return exact;
    }
    return liquidPerps[0] ?? selectedRow.bestPerp;
  }, [selectedRow, liquidPerps, preferredPerpKey]);

  const effectiveHedgeMode: HedgeMode =
    hedgeMode === 'PERP_CASH_AND_CARRY' && liquidPerps.length > 0 && selectedPerp
      ? 'PERP_CASH_AND_CARRY'
      : 'SPOT_PARITY_CONVERGENCE';

  const handleSelectSymbol = useCallback(
    (sym: string) => {
      invalidateActiveSimulation();
      setSelectedSymbol(sym);
      setOrderSide('BUY');
      setSelectedTranches(1);
      setOverrideRiskBlocks(false);
      const cachedHit = getCachedDepth(sym, 'BUY', debouncedNotional);
      if (cachedHit) {
        setDepth(cachedHit);
        setDepthFetchStatus({
          key: `${sym}:BUY:${debouncedNotional}:${depthRefreshNonce}`,
          phase: 'loaded',
          error: null,
        });
      }
      const targetRow = rows.find((r) => r.asset.symbol === sym);
      if (targetRow) {
        const targetLiquidPerps = targetRow.allPerps.filter(
          (p) => p.isLiquidEnough
        );
        const bestLiquid = targetLiquidPerps[0] ?? targetRow.bestPerp;
        setHedgeMode(
          bestLiquid ? 'PERP_CASH_AND_CARRY' : 'SPOT_PARITY_CONVERGENCE'
        );
        setPreferredPerpKey(bestLiquid?.contractKey || '');
      } else {
        setPreferredPerpKey('');
      }
    },
    [
      rows,
      invalidateActiveSimulation,
      getCachedDepth,
      debouncedNotional,
      depthRefreshNonce,
    ]
  );

  const handleSelectPreset = useCallback(
    (preset: ScenarioPreset) => {
      const presetSide = preset.side ?? 'BUY';
      invalidateActiveSimulation();
      setSelectedSymbol(preset.symbol);
      setOrderSide(presetSide);
      setNotionalUsd(preset.notionalUsd);
      setDebouncedNotional(preset.notionalUsd);
      setHorizonDays(7);
      setCooldownMinutes(preset.cooldownMinutes);
      const cachedHit = getCachedDepth(
        preset.symbol,
        presetSide,
        preset.notionalUsd
      );
      if (cachedHit) {
        setDepth(cachedHit);
        setDepthFetchStatus({
          key: `${preset.symbol}:${presetSide}:${preset.notionalUsd}:${depthRefreshNonce}`,
          phase: 'loaded',
          error: null,
        });
      }
      const targetRow = rows.find((r) => r.asset.symbol === preset.symbol);
      const hasLiquidPerp = targetRow
        ? targetRow.allPerps.some((p) => p.isLiquidEnough)
        : true;
      setHedgeMode(
        preset.hedgeMode === 'PERP_CASH_AND_CARRY' && !hasLiquidPerp
          ? 'SPOT_PARITY_CONVERGENCE'
          : preset.hedgeMode
      );
      setPreferredPerpKey(
        preset.preferredPerpKey || targetRow?.bestPerp?.contractKey || ''
      );
      setSelectedTranches(1);
      setOverrideRiskBlocks(false);
    },
    [rows, invalidateActiveSimulation, getCachedDepth, depthRefreshNonce]
  );

  const gasPerTxUsd = radar?.network.estimatedTxFeeUsd ?? 0.0025;

  // Stage 3 Quant Computations (100% derived from live API responses for the exact active symbol & side)
  const splitResult = useMemo(() => {
    const ladderInput = (activeDepth?.ladder ?? []).map((r) => ({
      notionalUsd: r.notionalUsd,
      effectiveImpactPct: r.effectiveImpactPct,
    }));
    if (
      activeDepth?.customQuote &&
      !ladderInput.some(
        (x) => x.notionalUsd === activeDepth.customQuote!.notionalUsd
      )
    ) {
      ladderInput.push({
        notionalUsd: activeDepth.customQuote.notionalUsd,
        effectiveImpactPct: activeDepth.customQuote.effectiveImpactPct,
      });
    }

    return optimizeAlmgrenChrissSplit({
      notionalUsd,
      ladder: ladderInput,
      hourlyVolatilityPct: activeDepth?.empiricalHourlyVolPct ?? 0.6,
      cooldownMinutes,
      solanaGasPerTxUsd: gasPerTxUsd,
    });
  }, [activeDepth, notionalUsd, cooldownMinutes, gasPerTxUsd]);

  const activeSplitCandidate = useMemo(() => {
    return (
      splitResult.candidates.find((c) => c.tranches === selectedTranches) ??
      splitResult.singleClip
    );
  }, [splitResult, selectedTranches]);

  const waterfall = useMemo(() => {
    const midPrice = activeDepth
      ? activeDepth.topOfBookPriceUsd
      : selectedRow?.calibratedDexPriceUsd ?? 0;
    const execPrice = execPriceFromImpactPct(
      midPrice,
      depthReady ? activeSplitCandidate.interpolatedSlippagePct : 0,
      orderSide
    );
    const targetPrice =
      effectiveHedgeMode === 'PERP_CASH_AND_CARRY' && selectedPerp
        ? selectedPerp.lastPriceUsd
        : selectedRow?.benchmark.priceUsd ?? midPrice;

    const halfSpreadBps =
      effectiveHedgeMode === 'PERP_CASH_AND_CARRY' && selectedPerp
        ? selectedPerp.bidAskSpreadBps / 2
        : ((selectedRow?.benchmark.bidAskSpreadPct ?? 0.04) / 2) * 100;

    return computeCashAndCarryWaterfall({
      mode: effectiveHedgeMode,
      hasPerpContract: Boolean(selectedPerp),
      orderSide,
      notionalUsd,
      entryMidPriceUsd: midPrice,
      entryExecPriceUsd: execPrice,
      targetReferencePriceUsd: targetPrice,
      offchainHalfSpreadBps: halfSpreadBps,
      perpTakerFeeBps:
        effectiveHedgeMode === 'PERP_CASH_AND_CARRY' && selectedPerp
          ? selectedPerp.takerFeeBps
          : 0,
      solanaGasPerTxUsd: gasPerTxUsd,
      tranchesCount: selectedTranches,
      horizonDays,
      hourlyFundingRatePct:
        effectiveHedgeMode === 'PERP_CASH_AND_CARRY' && selectedPerp
          ? selectedPerp.fundingRateIntervalPct
          : 0,
    });
  }, [
    activeDepth,
    depthReady,
    selectedRow,
    activeSplitCandidate,
    orderSide,
    effectiveHedgeMode,
    selectedPerp,
    notionalUsd,
    gasPerTxUsd,
    selectedTranches,
    horizonDays,
  ]);

  const guardrails = useMemo(() => {
    if (!selectedRow) return [];
    return evaluateRiskGuardrails({
      token2022: selectedRow.token2022,
      selectedTranches,
      selectedImpactPct: activeSplitCandidate.interpolatedSlippagePct,
      optimalSplit: splitResult,
      waterfall,
      hedgeMode: effectiveHedgeMode,
      selectedPerp,
      blockedTraps: selectedRow.blockedTraps,
      overrideRiskBlocks,
      depthLoading: effectiveDepthLoading,
      depthAvailable: depthReady,
    });
  }, [
    selectedRow,
    selectedTranches,
    activeSplitCandidate,
    splitResult,
    waterfall,
    effectiveHedgeMode,
    selectedPerp,
    overrideRiskBlocks,
    effectiveDepthLoading,
    depthReady,
  ]);

  const runMainnetSimulation =
    useCallback(async (): Promise<MainnetSimulationReceipt | null> => {
      if (!selectedRow || !depthReady) return null;
      const reqSeq = ++simRequestSeqRef.current;
      if (simAbortRef.current) {
        simAbortRef.current.abort();
      }
      const controller = new AbortController();
      simAbortRef.current = controller;

      setSimLoading(true);
      setSimError(null);
      try {
        const res = await fetch('/api/execution/simulate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            symbol: selectedRow.asset.symbol,
            side: orderSide,
            notionalUsd,
            tranchesCount: selectedTranches,
            connectedWallet: publicKey ? publicKey.toBase58() : null,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Simulation HTTP ${res.status}`);
        }
        if (reqSeq !== simRequestSeqRef.current || controller.signal.aborted) {
          return null;
        }
        const receipt = data as MainnetSimulationReceipt;
        setSimReceipt(receipt);
        return receipt;
      } catch (err) {
        if (reqSeq !== simRequestSeqRef.current || controller.signal.aborted) {
          return null;
        }
        setSimError(
          err instanceof Error
            ? err.message
            : 'Failed to simulate Jupiter swap on Solana Mainnet'
        );
        return null;
      } finally {
        if (reqSeq === simRequestSeqRef.current) {
          setSimLoading(false);
        }
      }
    }, [selectedRow, depthReady, orderSide, notionalUsd, selectedTranches, publicKey]);

  const latestBookingContextRef = useRef({
    selectedRow,
    orderSide,
    notionalUsd,
    selectedTranches,
    effectiveHedgeMode,
    selectedPerp,
    netExpectedPnLUsd: waterfall.netExpectedPnLUsd,
  });
  latestBookingContextRef.current = {
    selectedRow,
    orderSide,
    notionalUsd,
    selectedTranches,
    effectiveHedgeMode,
    selectedPerp,
    netExpectedPnLUsd: waterfall.netExpectedPnLUsd,
  };

  const handleRecordPaperPosition = useCallback(
    (receipt: MainnetSimulationReceipt) => {
      const ctx = latestBookingContextRef.current;
      if (
        !ctx.selectedRow ||
        !receipt.simulationPassed ||
        receipt.symbol !== ctx.selectedRow.asset.symbol ||
        receipt.side !== ctx.orderSide ||
        Math.abs(receipt.notionalUsd - ctx.notionalUsd) >= 1 ||
        receipt.tranchesCount !== ctx.selectedTranches
      ) {
        return;
      }
      const isBuy = receipt.side === 'BUY';
      const hasPerp =
        ctx.effectiveHedgeMode === 'PERP_CASH_AND_CARRY' && Boolean(ctx.selectedPerp);
      const newPos: PaperPosition = {
        id: `px-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        openedAtIso: new Date().toISOString(),
        symbol: ctx.selectedRow.asset.symbol,
        underlyingTicker: ctx.selectedRow.asset.underlyingTicker,
        side: isBuy
          ? hasPerp
            ? 'LONG_ONCHAIN_SHORT_HEDGE'
            : 'LONG_ONCHAIN_SPOT_PARITY'
          : hasPerp
          ? 'SHORT_ONCHAIN_LONG_HEDGE'
          : 'SHORT_ONCHAIN_SPOT_PARITY',
        notionalUsd: receipt.notionalUsd,
        tranchesExecuted: receipt.tranchesCount,
        calibratedShares: receipt.totalCalibratedShares,
        entryExecPriceUsd: receipt.calibratedExecPriceUsd,
        entryMultiplier: receipt.activeMultiplier,
        entryBenchmarkOrPerpUsd:
          hasPerp && ctx.selectedPerp
            ? ctx.selectedPerp.lastPriceUsd
            : ctx.selectedRow.benchmark.priceUsd,
        perpVenue: hasPerp && ctx.selectedPerp ? ctx.selectedPerp.venue : null,
        perpSymbol: hasPerp && ctx.selectedPerp ? ctx.selectedPerp.symbol : null,
        hourlyFundingPct:
          hasPerp && ctx.selectedPerp ? ctx.selectedPerp.fundingRateIntervalPct : 0,
        expectedNetEdgeUsdAtEntry: ctx.netExpectedPnLUsd,
        bpfReceipt: {
          slot: receipt.vmResult.slot,
          unitsConsumed: receipt.vmResult.unitsConsumed,
          authority: receipt.executionAuthority,
          authorityMode: receipt.authorityMode,
          serializedBytes: receipt.txInspection.serializedBytes,
          routeSummary: receipt.routeLabels.join(' → ') || 'Direct Swap',
        },
      };
      persistPositions((prev) => [newPos, ...prev]);
    },
    [persistPositions]
  );

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-clip flex flex-col bg-desk-bg text-desk-text">
      <TopTelemetryBar
        radar={radar}
        loading={radarLoading}
        onRefresh={handleManualRefresh}
        onToggleWalletInspector={() => setWalletInspectorOpen((v) => !v)}
        walletInspectorOpen={walletInspectorOpen}
      />

      <WalletInspectorDrawer
        open={walletInspectorOpen}
        onClose={() => setWalletInspectorOpen(false)}
      />

      <ScenarioPresetBar
        rows={rows}
        presets={scenarioPresets}
        activeSymbol={selectedSymbol}
        activeNotional={notionalUsd}
        activeOrderSide={orderSide}
        activeHedgeMode={effectiveHedgeMode}
        activePerpKey={selectedPerp?.contractKey}
        onSelectPreset={handleSelectPreset}
      />

      <main className="mx-auto flex w-full min-w-0 max-w-[1600px] flex-1 flex-col gap-4 px-4 py-4">
        {radarError && (
          <div className="min-w-0 break-words border border-desk-down/60 bg-desk-down/10 px-4 py-3 font-mono text-xs text-desk-down">
            Radar Telemetry Error: {radarError}
          </div>
        )}

        {/* Stage 1: Corporate-Action Parity Radar */}
        <ParityRadarTable
          rows={rows}
          loading={radarLoading}
          selectedSymbol={selectedSymbol}
          onSelectSymbol={handleSelectSymbol}
        />

        {/* Stage 2: Real Pool Depth, Slippage Cliff & Hourly Volatility */}
        <DepthAndChartPanel
          selectedRow={selectedRow}
          orderSide={orderSide}
          depth={activeDepth}
          depthLoading={effectiveDepthLoading}
          depthError={activeDepthError}
          onRetryDepth={() => {
            depthCacheRef.current.clear();
            setDepthRefreshNonce((n) => n + 1);
          }}
          activeNotionalUsd={notionalUsd}
          onSelectNotional={(sz) => {
            invalidateActiveSimulation();
            setNotionalUsd(sz);
            setDebouncedNotional(sz);
            const cachedHit = getCachedDepth(targetSymbol, orderSide, sz);
            if (cachedHit) {
              setDepth(cachedHit);
              setDepthFetchStatus({
                key: `${targetSymbol}:${orderSide}:${sz}:${depthRefreshNonce}`,
                phase: 'loaded',
                error: null,
              });
            }
          }}
        />

        {/* Stage 3: Cash-and-Carry Waterfall & Almgren-Chriss Split Sizer */}
        <QuantSizerPanel
          selectedRow={selectedRow}
          orderSide={orderSide}
          onChangeOrderSide={(side) => {
            invalidateActiveSimulation();
            setOrderSide(side);
            const cachedHit = getCachedDepth(
              targetSymbol,
              side,
              debouncedNotional
            );
            if (cachedHit) {
              setDepth(cachedHit);
              setDepthFetchStatus({
                key: `${targetSymbol}:${side}:${debouncedNotional}:${depthRefreshNonce}`,
                phase: 'loaded',
                error: null,
              });
            }
          }}
          notionalUsd={notionalUsd}
          onChangeNotional={(val) => {
            const clamped = Math.max(50, Math.min(250_000, Math.round(val)));
            invalidateActiveSimulation();
            setNotionalUsd(clamped);
            const cachedHit = getCachedDepth(targetSymbol, orderSide, clamped);
            if (cachedHit) {
              setDebouncedNotional(clamped);
              setDepth(cachedHit);
              setDepthFetchStatus({
                key: `${targetSymbol}:${orderSide}:${clamped}:${depthRefreshNonce}`,
                phase: 'loaded',
                error: null,
              });
            }
          }}
          hedgeMode={effectiveHedgeMode}
          onChangeHedgeMode={(mode) => {
            if (mode === 'PERP_CASH_AND_CARRY' && liquidPerps.length === 0) {
              return;
            }
            setHedgeMode(mode);
          }}
          selectedPerp={selectedPerp}
          onSelectPerpKey={(key) => setPreferredPerpKey(key)}
          horizonDays={horizonDays}
          onChangeHorizonDays={(d) => setHorizonDays(d)}
          cooldownMinutes={cooldownMinutes}
          onChangeCooldownMinutes={(m) => setCooldownMinutes(m)}
          selectedTranches={selectedTranches}
          onSelectTranches={(k) => {
            invalidateActiveSimulation();
            setSelectedTranches(k);
          }}
          waterfall={waterfall}
          splitResult={splitResult}
          depthLoading={effectiveDepthLoading}
          depthReady={depthReady}
        />

        {/* Stage 4: Pre-Trade Risk Guardrails, Mainnet BPF Simulator & Paper Ledger */}
        <ExecutionAndLedgerPanel
          selectedRow={selectedRow}
          allRows={rows}
          orderSide={orderSide}
          notionalUsd={notionalUsd}
          selectedTranches={selectedTranches}
          onApplyOptimalSplit={() => {
            invalidateActiveSimulation();
            setSelectedTranches(splitResult.optimal.tranches);
          }}
          hedgeMode={effectiveHedgeMode}
          selectedPerp={selectedPerp}
          waterfall={waterfall}
          splitResult={splitResult}
          guardrails={guardrails}
          overrideRiskBlocks={overrideRiskBlocks}
          onToggleOverrideRiskBlocks={setOverrideRiskBlocks}
          depthLoading={effectiveDepthLoading}
          depthReady={depthReady}
          simReceipt={simReceipt}
          simLoading={simLoading}
          simError={simError}
          onRunMainnetSimulation={runMainnetSimulation}
          positions={positions}
          onRecordPaperPosition={handleRecordPaperPosition}
          onClosePosition={(id) =>
            persistPositions((prev) => prev.filter((p) => p.id !== id))
          }
          onClearAllPositions={() => persistPositions([])}
        />
      </main>

      {/* Institutional Compliance & Attribution Footer */}
      <footer className="w-full min-w-0 border-t border-desk-border bg-desk-panel">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 text-[11px] text-desk-muted">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <a
              href="https://www.coingecko.com/en/api"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono font-medium text-desk-text hover:text-desk-accent"
            >
              <span>Data by CoinGecko API</span>
              <ArrowSquareOut size={12} />
            </a>
            <span className="text-desk-dim">|</span>
            <a
              href="https://www.geckoterminal.com"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-desk-accent"
            >
              On-chain data provided by GeckoTerminal
            </a>
            <span className="text-desk-dim">|</span>
            <span className="min-w-0 break-words">
              Executable routing &amp; BPF VM receipts via Jupiter Swap v1 + Solana Mainnet RPC
            </span>
          </div>

          <div className="min-w-0 break-words text-[11px] text-desk-dim">
            Model Disclosure: Token-2022 parity calibration, net basis waterfalls, and Almgren-Chriss VaR splits are proprietary ParityX quant calculations (not native CoinGecko fields). For research &amp; paper execution only.
          </div>
        </div>
      </footer>
    </div>
  );
}

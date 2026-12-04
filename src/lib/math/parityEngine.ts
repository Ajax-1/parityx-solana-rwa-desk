import {
  BlockedPerpTrap,
  CashAndCarryBreakdown,
  FundingScenarioRow,
  HedgeMode,
  MarketSessionType,
  ParityAnomalyType,
  PendingMultiplierSchedule,
  PerpVenueQuote,
  QuoteLadderRung,
  RiskGuardrailCheck,
  RouteHopSummary,
  SplitCandidate,
  SplitOptimizationResult,
  Token2022Telemetry,
} from '../types';

const Z_95_ONE_SIDED = 1.6448536269514722;

/**
 * Formats an unsigned USD amount with thousand separators and fixed decimals (e.g. `$1,205.84`).
 */
export function formatUnsignedUsd(
  value: number,
  fractionDigits: number = 2
): string {
  const digits = Math.max(0, Math.min(8, Math.floor(fractionDigits)));
  if (!Number.isFinite(value)) {
    return `$${(0).toFixed(digits)}`;
  }
  const factor = Math.pow(10, digits);
  const absRounded = Math.round(Math.abs(value) * factor) / factor;
  return `$${absRounded.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

/**
 * Formats a signed USD amount strictly with leading sign before `$` and thousand separators:
 * `+$1,205.84`, `-$1,205.84`, `+$0.00` (never `$-1205.84` or `-$0.00`).
 */
export function formatSignedUsd(
  value: number,
  fractionDigits: number = 2
): string {
  const digits = Math.max(0, Math.min(8, Math.floor(fractionDigits)));
  if (!Number.isFinite(value)) {
    return `+$${(0).toFixed(digits)}`;
  }
  const factor = Math.pow(10, digits);
  const rounded = Math.round(value * factor) / factor;
  const sign = rounded < 0 ? '-' : '+';
  const absFormatted = Math.abs(rounded).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${sign}$${absFormatted}`;
}

/**
 * Formats a positive cost/deduction in USD (`-$336.29`), normalizing rounded-zero costs to `$0.00`
 * (never `-$0.00` or `$-336.29`).
 */
export function formatDeductionUsd(
  costUsd: number,
  fractionDigits: number = 2
): string {
  const digits = Math.max(0, Math.min(8, Math.floor(fractionDigits)));
  if (!Number.isFinite(costUsd)) {
    return `$${(0).toFixed(digits)}`;
  }
  const factor = Math.pow(10, digits);
  const rounded = Math.round(costUsd * factor) / factor;
  if (rounded === 0) {
    return `$${(0).toFixed(digits)}`;
  }
  const sign = rounded > 0 ? '-' : '+';
  const absFormatted = Math.abs(rounded).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${sign}$${absFormatted}`;
}

/**
 * Formats a signed percentage (`+0.20%`, `-0.46%`, `+0.00%`, never `-0.00%`).
 */
export function formatSignedPct(
  pct: number,
  fractionDigits: number = 2
): string {
  const digits = Math.max(0, Math.min(6, Math.floor(fractionDigits)));
  if (!Number.isFinite(pct)) {
    return `+${(0).toFixed(digits)}%`;
  }
  const factor = Math.pow(10, digits);
  const rounded = Math.round(pct * factor) / factor;
  const sign = rounded < 0 ? '-' : '+';
  return `${sign}${Math.abs(rounded).toFixed(digits)}%`;
}

/**
 * Formats compact institutional notional/OI values (`$223.2M`, `$98k`, `$850`).
 */
export function formatCompactNotionalUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0';
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${Math.round(value / 1_000)}k`;
  return `$${Math.round(value)}`;
}

/**
 * Formats signed basis points cleanly (`+59 bps`, `-180.3 bps`, `+0.0 bps`, never `-0 bps`).
 */
export function formatSignedBps(
  bps: number,
  fractionDigits: number = 1
): string {
  const digits = Math.max(0, Math.min(4, Math.floor(fractionDigits)));
  if (!Number.isFinite(bps)) {
    return `+${(0).toFixed(digits)} bps`;
  }
  const factor = Math.pow(10, digits);
  const rounded = Math.round(bps * factor) / factor;
  const sign = rounded < 0 ? '-' : '+';
  return `${sign}${Math.abs(rounded).toFixed(digits)} bps`;
}

/**
 * Groups Jupiter `routePlan` legs by `(inputMint, outputMint)` so parallel splits on the same
 * token hop are joined with ` + ` (summing to 100% per hop) while sequential cross-token hops
 * are joined with ` → `. Uses series-parallel post-dominator decomposition so mixed-depth branches,
 * hop-2+ splits, and diamond reconvergence DAGs (`A → {B, C} → D → E`) factor cleanly.
 */
export function formatJupiterRoutePlan(hops: RouteHopSummary[]): {
  hopStages: string[];
  formattedRoute: string;
} {
  if (!hops || hops.length === 0) {
    return { hopStages: [], formattedRoute: 'Direct Pool' };
  }

  const hasPositiveLeg = hops.some(
    (h) =>
      typeof h.percent !== 'number' ||
      !Number.isFinite(h.percent) ||
      h.percent > 0
  );

  interface AggregatedEdge {
    key: string;
    inputMint: string;
    outputMint: string;
    venues: Map<string, number>;
    totalPct: number;
  }

  const edgeMap = new Map<string, AggregatedEdge>();
  for (const h of hops) {
    const rawPct =
      typeof h.percent === 'number' && Number.isFinite(h.percent)
        ? h.percent
        : 100;
    if (hasPositiveLeg && rawPct <= 0) {
      continue; // Skip 0%-weight router dust legs rather than inflating to 100%
    }
    const effectivePct = rawPct > 0 ? rawPct : 100;

    const inMint = h.inputMint || 'IN';
    const outMint = h.outputMint || 'OUT';
    const key = `${inMint}->${outMint}`;
    let edge = edgeMap.get(key);
    if (!edge) {
      edge = {
        key,
        inputMint: inMint,
        outputMint: outMint,
        venues: new Map<string, number>(),
        totalPct: 0,
      };
      edgeMap.set(key, edge);
    }
    const label = (h.label || 'Solana DEX').trim() || 'Solana DEX';
    edge.venues.set(label, (edge.venues.get(label) ?? 0) + effectivePct);
    edge.totalPct += effectivePct;
  }

  interface BuiltEdge {
    key: string;
    inputMint: string;
    outputMint: string;
    stageLabel: string;
    totalPct: number;
  }

  const builtEdges: BuiltEdge[] = Array.from(edgeMap.values()).map((edge) => {
    const sortedVenues = Array.from(edge.venues.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    );
    const stageLabel = sortedVenues
      .map(([venue, pct]) => `${venue} (${Math.min(100, Math.max(1, Math.round(pct)))}%)`)
      .join(' + ');
    return {
      key: edge.key,
      inputMint: edge.inputMint,
      outputMint: edge.outputMint,
      stageLabel,
      totalPct: edge.totalPct,
    };
  });

  if (builtEdges.length === 0) {
    return { hopStages: [], formattedRoute: 'Direct Pool' };
  }

  if (builtEdges.length === 1) {
    return {
      hopStages: [builtEdges[0].stageLabel],
      formattedRoute: builtEdges[0].stageLabel,
    };
  }

  const outByMint = new Map<string, BuiltEdge[]>();
  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();
  for (const e of builtEdges) {
    const list = outByMint.get(e.inputMint) ?? [];
    list.push(e);
    outByMint.set(e.inputMint, list);
    outDegree.set(e.inputMint, (outDegree.get(e.inputMint) ?? 0) + 1);
    inDegree.set(e.outputMint, (inDegree.get(e.outputMint) ?? 0) + 1);
    if (!inDegree.has(e.inputMint)) inDegree.set(e.inputMint, 0);
    if (!outDegree.has(e.outputMint)) outDegree.set(e.outputMint, 0);
  }

  // Sort parallel outgoing edges deterministically by allocation share descending
  for (const list of outByMint.values()) {
    list.sort(
      (a, b) => b.totalPct - a.totalPct || a.stageLabel.localeCompare(b.stageLabel)
    );
  }

  const sourceMint =
    builtEdges.find((e) => (inDegree.get(e.inputMint) ?? 0) === 0)?.inputMint ??
    builtEdges[0].inputMint;
  const sinkMint =
    builtEdges.find((e) => (outDegree.get(e.outputMint) ?? 0) === 0)
      ?.outputMint ?? builtEdges[builtEdges.length - 1].outputMint;

  const getReachableOrdered = (
    startMint: string,
    stopMint: string | null
  ): string[] => {
    const seen = new Set<string>([startMint]);
    const queue: string[] = [startMint];
    const order: string[] = [];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      order.push(curr);
      if (curr === stopMint) continue;
      for (const edge of outByMint.get(curr) ?? []) {
        if (!seen.has(edge.outputMint)) {
          seen.add(edge.outputMint);
          queue.push(edge.outputMint);
        }
      }
    }
    return order;
  };

  const usedEdges = new Set<string>();

  const decompose = (
    u: string,
    stopMint: string | null,
    ancestors: Set<string>,
    isRootStart: boolean
  ): string[] => {
    if (u === stopMint || ancestors.has(u)) return [];
    const outgoing = (outByMint.get(u) ?? []).filter(
      (e) => !usedEdges.has(e.key)
    );
    if (outgoing.length === 0) return [];

    const nextAncestors = new Set(ancestors);
    nextAncestors.add(u);

    if (outgoing.length === 1) {
      const edge = outgoing[0];
      usedEdges.add(edge.key);
      const tail =
        edge.outputMint === stopMint
          ? []
          : decompose(edge.outputMint, stopMint, nextAncestors, false);
      return [edge.stageLabel, ...tail];
    }

    // Multiple parallel branches from u: find earliest common reconvergence mint
    for (const e of outgoing) {
      usedEdges.add(e.key);
    }

    const reachLists = outgoing.map((e) =>
      getReachableOrdered(e.outputMint, stopMint)
    );
    const reachSets = reachLists.map((list) => new Set(list));
    const mergeMint =
      reachLists[0].find((candidate) =>
        reachSets.every((s) => s.has(candidate))
      ) ?? stopMint;

    const branchExprs = outgoing.map((edge) => {
      const subStages =
        edge.outputMint === mergeMint
          ? []
          : decompose(edge.outputMint, mergeMint, nextAncestors, false);
      const fullChain = [edge.stageLabel, ...subStages];
      return fullChain.length > 1 ? `[${fullChain.join(' → ')}]` : fullChain[0];
    });

    const afterStages =
      mergeMint && mergeMint !== stopMint
        ? decompose(mergeMint, stopMint, nextAncestors, false)
        : [];

    const parallelCore = branchExprs.join(' + ');
    const needsOuterGroup = !isRootStart || afterStages.length > 0;
    const groupedStage = needsOuterGroup ? `(${parallelCore})` : parallelCore;

    return [groupedStage, ...afterStages];
  };

  const hopStages = decompose(sourceMint, sinkMint, new Set<string>(), true);

  for (const leftover of builtEdges) {
    if (!usedEdges.has(leftover.key)) {
      usedEdges.add(leftover.key);
      hopStages.push(leftover.stageLabel);
    }
  }

  return {
    hopStages,
    formattedRoute: hopStages.join(' → '),
  };
}

function toPositiveFinite(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return num;
}

export interface RawScaledUiConfig {
  multiplier?: string | number | null;
  newMultiplier?: string | number | null;
  newMultiplierEffectiveTimestamp?: string | number | null;
}

export interface ResolvedMultiplierResult {
  rawMultiplier: number;
  newMultiplier: number;
  newMultiplierEffectiveTimestamp: number;
  activeMultiplier: number;
  pendingSchedule: PendingMultiplierSchedule | null;
}

/**
 * Resolves SPL Token-2022 `scaledUiAmountConfig` active multiplier according to on-chain clock rules:
 * When `nowUnixSec >= newMultiplierEffectiveTimestamp` (and timestamp > 0 with positive newMultiplier),
 * the protocol has already transitioned to `newMultiplier`. Otherwise `multiplier` remains active
 * and `newMultiplier` is surfaced as an upcoming corporate-action schedule.
 */
export function resolveToken2022Multiplier(
  config: RawScaledUiConfig | null | undefined,
  nowUnixSec: number
): ResolvedMultiplierResult {
  if (!config) {
    return {
      rawMultiplier: 1,
      newMultiplier: 1,
      newMultiplierEffectiveTimestamp: 0,
      activeMultiplier: 1,
      pendingSchedule: null,
    };
  }

  const rawMultiplier = toPositiveFinite(config.multiplier, 1);
  const newMultiplier = toPositiveFinite(config.newMultiplier, rawMultiplier);
  const rawTs = Number(config.newMultiplierEffectiveTimestamp ?? 0);
  const effectiveTs = Number.isFinite(rawTs) && rawTs > 0 ? Math.floor(rawTs) : 0;

  if (effectiveTs > 0 && nowUnixSec >= effectiveTs) {
    return {
      rawMultiplier,
      newMultiplier,
      newMultiplierEffectiveTimestamp: effectiveTs,
      activeMultiplier: newMultiplier,
      pendingSchedule: null,
    };
  }

  if (
    effectiveTs > 0 &&
    nowUnixSec < effectiveTs &&
    Math.abs(newMultiplier - rawMultiplier) > 1e-9
  ) {
    return {
      rawMultiplier,
      newMultiplier,
      newMultiplierEffectiveTimestamp: effectiveTs,
      activeMultiplier: rawMultiplier,
      pendingSchedule: {
        value: newMultiplier,
        effectiveTimestamp: effectiveTs,
        secondsRemaining: Math.max(0, effectiveTs - Math.floor(nowUnixSec)),
      },
    };
  }

  return {
    rawMultiplier,
    newMultiplier,
    newMultiplierEffectiveTimestamp: effectiveTs,
    activeMultiplier: rawMultiplier,
    pendingSchedule: null,
  };
}

export interface ParityCalculationInput {
  rawPoolPriceUsd: number;
  activeMultiplier: number;
  benchmarkPriceUsd: number;
}

export interface ParityCalculationOutput {
  calibratedDexPriceUsd: number;
  uncalibratedSpreadPct: number;
  trueSpreadPct: number;
  trueSpreadBps: number;
  illusionDeltaBps: number;
  anomalyType: ParityAnomalyType;
}

/**
 * Computes true corporate-action-adjusted parity vs off-chain / institutional RWA benchmark
 * and classifies split illusions (e.g. 8x stock split) and dividend sign-flips (e.g. raw premium -> true discount).
 */
export function computeParityMetrics(input: ParityCalculationInput): ParityCalculationOutput {
  const mult = toPositiveFinite(input.activeMultiplier, 1);
  const rawPrice = Number.isFinite(input.rawPoolPriceUsd) && input.rawPoolPriceUsd > 0 ? input.rawPoolPriceUsd : 0;
  const bench = Number.isFinite(input.benchmarkPriceUsd) && input.benchmarkPriceUsd > 0 ? input.benchmarkPriceUsd : 0;

  if (rawPrice <= 0 || bench <= 0) {
    return {
      calibratedDexPriceUsd: rawPrice > 0 ? rawPrice / mult : 0,
      uncalibratedSpreadPct: 0,
      trueSpreadPct: 0,
      trueSpreadBps: 0,
      illusionDeltaBps: 0,
      anomalyType: 'NONE',
    };
  }

  const calibratedDexPriceUsd = rawPrice / mult;
  const uncalibratedSpreadPct = ((rawPrice - bench) / bench) * 100;
  const trueSpreadPct = ((calibratedDexPriceUsd - bench) / bench) * 100;
  const trueSpreadBps = trueSpreadPct * 100;
  const illusionDeltaBps = (uncalibratedSpreadPct - trueSpreadPct) * 100;

  let anomalyType: ParityAnomalyType = 'NONE';
  if (mult >= 1.5 || Math.abs(uncalibratedSpreadPct - trueSpreadPct) >= 5.0) {
    anomalyType = 'SPLIT_ILLUSION';
  } else if (
    Math.abs(mult - 1) > 0.0005 &&
    Math.sign(uncalibratedSpreadPct) !== Math.sign(trueSpreadPct) &&
    Math.abs(uncalibratedSpreadPct) >= 0.05 &&
    Math.abs(trueSpreadPct) >= 0.05
  ) {
    anomalyType = 'DIVIDEND_SIGN_FLIP';
  } else if (Math.abs(mult - 1) > 0.0005) {
    anomalyType = 'DIVIDEND_DRIFT';
  }

  return {
    calibratedDexPriceUsd,
    uncalibratedSpreadPct,
    trueSpreadPct,
    trueSpreadBps,
    illusionDeltaBps,
    anomalyType,
  };
}

export interface JupiterQuoteMathInput {
  side: 'BUY' | 'SELL';
  notionalUsd: number;
  inAmountRaw: string | number;
  outAmountRaw: string | number;
  tokenDecimals: number;
  usdcDecimals?: number;
  activeMultiplier: number;
  jupPriceImpactDecimal: string | number | null | undefined;
  topOfBookCalibratedPriceUsd: number;
}

export interface JupiterQuoteMathOutput {
  rawTokens: number;
  calibratedShares: number;
  uncalibratedExecPriceUsd: number;
  calibratedExecPriceUsd: number;
  jupiterRouteImpactPct: number;
  empiricalSlippagePct: number;
  effectiveImpactPct: number;
}

/**
 * Converts raw Jupiter Swap v1 `/quote` base-unit integers and decimal-fraction `priceImpactPct`
 * into Token-2022 multiplier-calibrated shares, true execution price per share, and bounded
 * notional value slippage % in `[0, 100)`.
 */
export function computeJupiterExecutionMetrics(
  input: JupiterQuoteMathInput
): JupiterQuoteMathOutput {
  const usdcDecimals = input.usdcDecimals ?? 6;
  const mult = toPositiveFinite(input.activeMultiplier, 1);
  const inRaw = Number(input.inAmountRaw);
  const outRaw = Number(input.outAmountRaw);
  const jupDecimal = Math.abs(Number(input.jupPriceImpactDecimal ?? 0));
  const jupiterRouteImpactPct = Number.isFinite(jupDecimal)
    ? Math.min(99.99, jupDecimal * 100)
    : 0;

  if (!Number.isFinite(inRaw) || !Number.isFinite(outRaw) || inRaw <= 0 || outRaw <= 0) {
    return {
      rawTokens: 0,
      calibratedShares: 0,
      uncalibratedExecPriceUsd: 0,
      calibratedExecPriceUsd: 0,
      jupiterRouteImpactPct,
      empiricalSlippagePct: 0,
      effectiveImpactPct: jupiterRouteImpactPct,
    };
  }

  if (input.side === 'BUY') {
    const usdcSpent = inRaw / Math.pow(10, usdcDecimals);
    const rawTokens = outRaw / Math.pow(10, input.tokenDecimals);
    const calibratedShares = rawTokens * mult;
    const uncalibratedExecPriceUsd = rawTokens > 0 ? usdcSpent / rawTokens : 0;
    const calibratedExecPriceUsd = calibratedShares > 0 ? usdcSpent / calibratedShares : 0;
    // Exact notional value haircut: (N - Q_exec * P_mid) / N = (P_exec - P_mid) / P_exec in [0, 100%)
    const empiricalSlippagePct =
      input.topOfBookCalibratedPriceUsd > 0 && calibratedExecPriceUsd > 0
        ? Math.min(
            99.99,
            Math.max(
              0,
              ((calibratedExecPriceUsd - input.topOfBookCalibratedPriceUsd) /
                calibratedExecPriceUsd) *
                100
            )
          )
        : 0;
    return {
      rawTokens,
      calibratedShares,
      uncalibratedExecPriceUsd,
      calibratedExecPriceUsd,
      jupiterRouteImpactPct,
      empiricalSlippagePct,
      effectiveImpactPct: Math.min(
        99.99,
        Math.max(jupiterRouteImpactPct, empiricalSlippagePct)
      ),
    };
  } else {
    const rawTokens = inRaw / Math.pow(10, input.tokenDecimals);
    const calibratedShares = rawTokens * mult;
    const usdcReceived = outRaw / Math.pow(10, usdcDecimals);
    const uncalibratedExecPriceUsd = rawTokens > 0 ? usdcReceived / rawTokens : 0;
    const calibratedExecPriceUsd = calibratedShares > 0 ? usdcReceived / calibratedShares : 0;
    // Exact notional value haircut on SELL: (Q * P_mid - Q * P_exec) / (Q * P_mid) = (P_mid - P_exec) / P_mid
    const empiricalSlippagePct =
      input.topOfBookCalibratedPriceUsd > 0 && calibratedExecPriceUsd > 0
        ? Math.min(
            99.99,
            Math.max(
              0,
              ((input.topOfBookCalibratedPriceUsd - calibratedExecPriceUsd) /
                input.topOfBookCalibratedPriceUsd) *
                100
            )
          )
        : 0;
    return {
      rawTokens,
      calibratedShares,
      uncalibratedExecPriceUsd,
      calibratedExecPriceUsd,
      jupiterRouteImpactPct,
      empiricalSlippagePct,
      effectiveImpactPct: Math.min(
        99.99,
        Math.max(jupiterRouteImpactPct, empiricalSlippagePct)
      ),
    };
  }
}

/**
 * Maps a notional slippage haircut percentage `impactPct` in `[0, 100)` back into exact execution price
 * per calibrated share so `dexSlippageCostUsd === notionalUsd * (impactPct / 100)` holds identically.
 */
export function execPriceFromImpactPct(
  midPriceUsd: number,
  impactPct: number,
  side: 'BUY' | 'SELL' = 'BUY'
): number {
  if (!Number.isFinite(midPriceUsd) || midPriceUsd <= 0) return 0;
  const delta = Math.max(
    0,
    Math.min(0.9999, (Number.isFinite(impactPct) ? impactPct : 0) / 100)
  );
  return side === 'BUY' ? midPriceUsd / (1 - delta) : midPriceUsd * (1 - delta);
}

/**
 * Converts a target USD sell notional into exact raw Token-2022 base units for Jupiter `/quote`.
 * Since 1 raw token represents `activeMultiplier` UI shares, selling `shares = notionalUsd / refPriceUsd`
 * requires `rawTokens = shares / activeMultiplier`.
 */
export function usdNotionalToRawSellUnits(
  notionalUsd: number,
  calibratedRefPriceUsd: number,
  activeMultiplier: number,
  tokenDecimals: number
): string {
  if (
    !Number.isFinite(notionalUsd) ||
    notionalUsd <= 0 ||
    !Number.isFinite(calibratedRefPriceUsd) ||
    calibratedRefPriceUsd <= 0
  ) {
    return '0';
  }
  const mult = toPositiveFinite(activeMultiplier, 1);
  const calibratedShares = notionalUsd / calibratedRefPriceUsd;
  const rawTokens = calibratedShares / mult;
  const baseUnits = Math.max(1, Math.floor(rawTokens * Math.pow(10, tokenDecimals)));
  return String(baseUnits);
}

/**
 * Estimates exact constant-product (`x * y = k`, 50/50 pool TVL) execution haircut %
 * `N / (Y + N)` where `Y = poolReserveUsd / 2`, contrasting naive AMM formulas against real
 * Solana CLMM + Prop-AMM (Scorch/GoonFi/Meteora) routing.
 */
export function estimateNaiveConstantProductSlippagePct(
  notionalUsd: number,
  poolReserveUsd: number
): number {
  if (!Number.isFinite(notionalUsd) || notionalUsd <= 0) return 0;
  if (!Number.isFinite(poolReserveUsd) || poolReserveUsd <= 0) return 99.99;
  const singleSideDepth = poolReserveUsd / 2;
  const impactPct = (notionalUsd / (singleSideDepth + notionalUsd)) * 100;
  return Math.min(99.99, impactPct);
}

/**
 * Detects whether a rung on the execution ladder exhibits a Prop-AMM / CLMM liquidity cliff:
 * triggered when effective price impact exceeds 2.50% OR jumps >= 2.5x and >= +80 bps vs prior rung.
 */
export function detectLiquidityCliff(
  currentImpactPct: number,
  previousImpactPct: number | null
): boolean {
  if (!Number.isFinite(currentImpactPct) || currentImpactPct <= 0) return false;
  if (currentImpactPct >= 2.5) return true;
  if (
    previousImpactPct !== null &&
    previousImpactPct >= 0.05 &&
    currentImpactPct - previousImpactPct >= 0.8 &&
    currentImpactPct / previousImpactPct >= 2.5
  ) {
    return true;
  }
  return false;
}

/**
 * Computes empirical hourly log-return volatility from real pool OHLCV closing prices.
 */
export function computeHourlyLogReturnVolatility(closes: number[]): {
  hourlyVolFraction: number;
  hourlyVolPct: number;
  annualizedVolPct: number;
  insufficientSample: boolean;
} {
  const valid = closes.filter((c) => Number.isFinite(c) && c > 0);
  if (valid.length < 3) {
    return {
      hourlyVolFraction: 0,
      hourlyVolPct: 0,
      annualizedVolPct: 0,
      insufficientSample: true,
    };
  }

  const logReturns: number[] = [];
  for (let i = 1; i < valid.length; i++) {
    logReturns.push(Math.log(valid[i] / valid[i - 1]));
  }

  const n = logReturns.length;
  const mean = logReturns.reduce((acc, r) => acc + r, 0) / n;
  const variance =
    logReturns.reduce((acc, r) => acc + Math.pow(r - mean, 2), 0) / Math.max(1, n - 1);
  const hourlyVolFraction = Math.sqrt(Math.max(0, variance));
  const hourlyVolPct = hourlyVolFraction * 100;
  const annualizedVolPct = hourlyVolFraction * Math.sqrt(24 * 365) * 100;

  return {
    hourlyVolFraction,
    hourlyVolPct,
    annualizedVolPct,
    insufficientSample: false,
  };
}

export interface CashAndCarryInput {
  mode: HedgeMode;
  hasPerpContract?: boolean;
  orderSide?: 'BUY' | 'SELL';
  notionalUsd: number;
  entryMidPriceUsd: number;
  entryExecPriceUsd: number;
  targetReferencePriceUsd: number;
  offchainHalfSpreadBps: number;
  perpTakerFeeBps: number;
  solanaGasPerTxUsd: number;
  tranchesCount: number;
  horizonDays: number;
  hourlyFundingRatePct: number;
}

/**
 * Computes an exact, penny-additive Cash-and-Carry / Spot Parity net arbitrage waterfall:
 * `grossEdgeUsd - dexSlippageCostUsd - hedgeLegFeeAndSpreadUsd - solanaGasCostUsd + expectedFundingUsd === netExpectedPnLUsd`
 * Supports both `BUY` (Long Solana xStock + Short Perp / Off-Chain Convergence) and
 * `SELL` (Sell Overpriced Solana xStock + Long Perp / Off-Chain Replenishment).
 */
export function computeCashAndCarryWaterfall(
  input: CashAndCarryInput
): CashAndCarryBreakdown {
  const orderSide = input.orderSide ?? 'BUY';
  const effectiveMode: HedgeMode =
    input.mode === 'PERP_CASH_AND_CARRY' && input.hasPerpContract !== false
      ? 'PERP_CASH_AND_CARRY'
      : 'SPOT_PARITY_CONVERGENCE';
  const notional = Math.max(0, Number.isFinite(input.notionalUsd) ? input.notionalUsd : 0);
  const midPrice = toPositiveFinite(input.entryMidPriceUsd, 0);
  const execPrice = toPositiveFinite(input.entryExecPriceUsd, midPrice);
  const targetPrice = toPositiveFinite(input.targetReferencePriceUsd, midPrice);
  const tranches = Math.max(1, Math.floor(input.tranchesCount || 1));
  const horizonDays = Math.max(0, Number.isFinite(input.horizonDays) ? input.horizonDays : 0);

  if (notional <= 0 || midPrice <= 0 || execPrice <= 0 || targetPrice <= 0) {
    return {
      mode: effectiveMode,
      orderSide,
      directionLabel: 'Invalid Market Quote',
      notionalUsd: notional,
      calibratedShares: 0,
      entryMidPriceUsd: midPrice,
      entryExecPriceUsd: execPrice,
      targetReferencePriceUsd: targetPrice,
      grossEdgeUsd: 0,
      grossEdgeBps: 0,
      dexSlippageCostUsd: 0,
      dexSlippageBps: 0,
      hedgeLegFeeAndSpreadUsd: 0,
      hedgeLegCostBps: 0,
      solanaGasCostUsd: 0,
      horizonDays,
      expectedFundingUsd: 0,
      expectedFundingBps: 0,
      netExpectedPnLUsd: 0,
      netExpectedEdgeBps: 0,
      fundingScenarios: [],
    };
  }

  const isBuy = orderSide === 'BUY';
  const calibratedShares = isBuy ? notional / execPrice : notional / midPrice;
  const grossEdgeUsd = isBuy
    ? calibratedShares * (targetPrice - midPrice)
    : calibratedShares * (midPrice - targetPrice);
  const dexSlippageCostUsd = isBuy
    ? calibratedShares * (execPrice - midPrice)
    : calibratedShares * (midPrice - execPrice);
  const targetNotionalUsd = calibratedShares * targetPrice;

  // Entry + exit taker fees on perp hedge (or single convergence friction on spot reference) + half spread
  const roundTripFeeBps =
    effectiveMode === 'PERP_CASH_AND_CARRY'
      ? Math.max(0, input.perpTakerFeeBps) * 2 + Math.max(0, input.offchainHalfSpreadBps)
      : Math.max(0, input.offchainHalfSpreadBps);

  const hedgeLegFeeAndSpreadUsd = targetNotionalUsd * (roundTripFeeBps / 10_000);
  const solanaGasCostUsd = Math.max(0, input.solanaGasPerTxUsd) * tranches;

  // BUY on-chain -> Short Perp (earns when funding > 0); SELL on-chain -> Long Perp (earns when funding < 0)
  const carrySign = isBuy ? 1 : -1;
  const hourlyRatePct =
    effectiveMode === 'PERP_CASH_AND_CARRY' && Number.isFinite(input.hourlyFundingRatePct)
      ? input.hourlyFundingRatePct
      : 0;

  const computeFundingUsd = (marketRatePctPerHour: number) =>
    effectiveMode === 'PERP_CASH_AND_CARRY'
      ? targetNotionalUsd * (carrySign * (marketRatePctPerHour / 100)) * 24 * horizonDays
      : 0;

  const expectedFundingUsd = computeFundingUsd(hourlyRatePct);
  const baseNetBeforeFunding =
    grossEdgeUsd - dexSlippageCostUsd - hedgeLegFeeAndSpreadUsd - solanaGasCostUsd;
  const netExpectedPnLUsd = baseNetBeforeFunding + expectedFundingUsd;

  const toBps = (usd: number) => (notional > 0 ? (usd / notional) * 10_000 : 0);

  const adverseRate = isBuy
    ? hourlyRatePct > 0
      ? -Math.max(0.002, Math.abs(hourlyRatePct))
      : hourlyRatePct - 0.002
    : hourlyRatePct < 0
    ? Math.max(0.002, Math.abs(hourlyRatePct))
    : hourlyRatePct + 0.002;

  const scenarioDefs: Array<{ label: string; rate: number }> =
    effectiveMode === 'PERP_CASH_AND_CARRY'
      ? [
          { label: 'Live Snapshot Carry (Current 1h Rate)', rate: hourlyRatePct },
          { label: 'Mean-Reverted Carry (50% Compression)', rate: hourlyRatePct * 0.5 },
          { label: 'Zero-Carry Neutral (0.000% / hr)', rate: 0 },
          {
            label: isBuy
              ? 'Adverse Regime Flip (-0.002% / hr Short Pays)'
              : 'Adverse Regime Flip (+0.002% / hr Long Pays)',
            rate: adverseRate,
          },
        ]
      : [{ label: 'Spot Parity Convergence (No Perp Carry)', rate: 0 }];

  const fundingScenarios: FundingScenarioRow[] = scenarioDefs.map((s) => {
    const fUsd = computeFundingUsd(s.rate);
    const netUsd = baseNetBeforeFunding + fUsd;
    const positionHourlyCarry = carrySign * s.rate;
    return {
      label: s.label,
      hourlyRatePct: positionHourlyCarry,
      annualizedPct: positionHourlyCarry * 24 * 365,
      horizonFundingUsd: fUsd,
      horizonNetPnLUsd: netUsd,
      horizonNetEdgeBps: toBps(netUsd),
    };
  });

  return {
    mode: effectiveMode,
    orderSide,
    directionLabel:
      effectiveMode === 'PERP_CASH_AND_CARRY'
        ? isBuy
          ? 'Long Solana xStock + Short Perp Hedge'
          : 'Sell Solana xStock + Long Perp Hedge'
        : isBuy
        ? 'Long Solana xStock vs. Off-Chain Parity'
        : 'Sell Solana xStock vs. Off-Chain Parity',
    notionalUsd: notional,
    calibratedShares,
    entryMidPriceUsd: midPrice,
    entryExecPriceUsd: execPrice,
    targetReferencePriceUsd: targetPrice,
    grossEdgeUsd,
    grossEdgeBps: toBps(grossEdgeUsd),
    dexSlippageCostUsd,
    dexSlippageBps: toBps(dexSlippageCostUsd),
    hedgeLegFeeAndSpreadUsd,
    hedgeLegCostBps: toBps(hedgeLegFeeAndSpreadUsd),
    solanaGasCostUsd,
    horizonDays,
    expectedFundingUsd,
    expectedFundingBps: toBps(expectedFundingUsd),
    netExpectedPnLUsd,
    netExpectedEdgeBps: toBps(netExpectedPnLUsd),
    fundingScenarios,
  };
}

/**
 * Log-linear interpolation of execution slippage % across real Jupiter ladder quotes.
 */
export function interpolateLadderSlippagePct(
  targetNotionalUsd: number,
  ladder: Array<{ notionalUsd: number; effectiveImpactPct: number }>
): number {
  const sorted = [...ladder]
    .filter((r) => r.notionalUsd > 0 && Number.isFinite(r.effectiveImpactPct))
    .sort((a, b) => a.notionalUsd - b.notionalUsd);

  if (sorted.length === 0 || targetNotionalUsd <= 0) return 0;
  if (targetNotionalUsd <= sorted[0].notionalUsd) {
    return sorted[0].effectiveImpactPct * (targetNotionalUsd / sorted[0].notionalUsd);
  }
  const last = sorted[sorted.length - 1];
  if (targetNotionalUsd >= last.notionalUsd) {
    // Conservative linear extrapolation above largest sampled rung
    if (sorted.length >= 2) {
      const prev = sorted[sorted.length - 2];
      const slopePerDollar =
        (last.effectiveImpactPct - prev.effectiveImpactPct) /
        Math.max(1, last.notionalUsd - prev.notionalUsd);
      return Math.min(
        99.99,
        Math.max(
          last.effectiveImpactPct,
          last.effectiveImpactPct + slopePerDollar * (targetNotionalUsd - last.notionalUsd)
        )
      );
    }
    return Math.min(99.99, last.effectiveImpactPct * (targetNotionalUsd / last.notionalUsd));
  }

  for (let i = 1; i < sorted.length; i++) {
    const lo = sorted[i - 1];
    const hi = sorted[i];
    if (targetNotionalUsd >= lo.notionalUsd && targetNotionalUsd <= hi.notionalUsd) {
      const logSpan = Math.log(hi.notionalUsd) - Math.log(lo.notionalUsd);
      const w = logSpan > 0 ? (Math.log(targetNotionalUsd) - Math.log(lo.notionalUsd)) / logSpan : 0;
      return lo.effectiveImpactPct + w * (hi.effectiveImpactPct - lo.effectiveImpactPct);
    }
  }

  return last.effectiveImpactPct;
}

export interface SplitOptimizerInput {
  notionalUsd: number;
  ladder: Array<{ notionalUsd: number; effectiveImpactPct: number }>;
  hourlyVolatilityPct: number;
  cooldownMinutes: number;
  solanaGasPerTxUsd: number;
  riskAversionWeight?: number;
  candidateTranches?: number[];
}

/**
 * Discrete Almgren-Chriss Execution Trajectory Optimizer:
 * Balances immediate market impact on Solana Prop-AMMs/CLMMs against unexecuted inventory
 * price-drift risk (95% VaR) during market-maker quote replenishment intervals `cooldownMinutes`.
 *
 * Exact discrete remaining-inventory variance across K uniform clips at t = 0, dt, ..., (K-1)dt:
 * Var(Shortfall) = sigma_hour^2 * (dt / 60) * N^2 * [(K - 1)(2K - 1) / (6K)]
 */
export function optimizeAlmgrenChrissSplit(
  input: SplitOptimizerInput
): SplitOptimizationResult {
  const notional = Math.max(0, Number.isFinite(input.notionalUsd) ? input.notionalUsd : 0);
  const cooldownMin = Math.max(0.25, Number.isFinite(input.cooldownMinutes) ? input.cooldownMinutes : 2);
  const sigmaHour = Math.max(0, (Number.isFinite(input.hourlyVolatilityPct) ? input.hourlyVolatilityPct : 0) / 100);
  const gasPerTx = Math.max(0, Number.isFinite(input.solanaGasPerTxUsd) ? input.solanaGasPerTxUsd : 0.002);
  const lambda = input.riskAversionWeight ?? 0.5;
  const trancheOptions = input.candidateTranches ?? [1, 2, 4, 5, 8, 10];

  const tauHours = cooldownMin / 60;

  const candidates: SplitCandidate[] = trancheOptions
    .filter((k) => Number.isInteger(k) && k >= 1)
    .map((k) => {
      const trancheNotionalUsd = notional / k;
      const totalDurationMinutes = (k - 1) * cooldownMin;
      const interpolatedSlippagePct = interpolateLadderSlippagePct(trancheNotionalUsd, input.ladder);
      const immediateSlippageUsd = notional * (interpolatedSlippagePct / 100);
      const networkFeesUsd = k * gasPerTx;

      const inventoryFactor = k === 1 ? 0 : ((k - 1) * (2 * k - 1)) / (6 * k);
      const shortfallVariance =
        Math.pow(sigmaHour, 2) * tauHours * Math.pow(notional, 2) * inventoryFactor;
      const timingStdUsd = Math.sqrt(Math.max(0, shortfallVariance));
      const timingVar95Usd = Z_95_ONE_SIDED * timingStdUsd;

      const riskAdjustedTotalCostUsd =
        immediateSlippageUsd + networkFeesUsd + lambda * timingVar95Usd;
      const riskAdjustedCostBps =
        notional > 0 ? (riskAdjustedTotalCostUsd / notional) * 10_000 : 0;

      return {
        tranches: k,
        trancheNotionalUsd,
        totalDurationMinutes,
        interpolatedSlippagePct,
        immediateSlippageUsd,
        networkFeesUsd,
        timingStdUsd,
        timingVar95Usd,
        riskAdjustedTotalCostUsd,
        riskAdjustedCostBps,
      };
    });

  const singleClip = candidates.find((c) => c.tranches === 1) ?? candidates[0];
  const optimal = candidates.reduce((best, curr) =>
    curr.riskAdjustedTotalCostUsd < best.riskAdjustedTotalCostUsd - 0.01 ? curr : best
  , singleClip);

  const immediateSlippageSavedUsd = Math.max(
    0,
    singleClip.immediateSlippageUsd - optimal.immediateSlippageUsd
  );
  const netRiskAdjustedSavedUsd = Math.max(
    0,
    singleClip.riskAdjustedTotalCostUsd - optimal.riskAdjustedTotalCostUsd
  );

  return {
    notionalUsd: notional,
    cooldownMinutes: cooldownMin,
    hourlyVolatilityPct: input.hourlyVolatilityPct,
    candidates,
    optimal,
    singleClip,
    immediateSlippageSavedUsd,
    netRiskAdjustedSavedUsd,
    recommendSplit: optimal.tranches > 1 && netRiskAdjustedSavedUsd >= 1.0,
  };
}

/**
 * Classifies US Equity market session accurately in `America/New_York` Eastern Time.
 * - Weekend: Saturday / Sunday -> `WEEKEND_CLOSED`
 * - Pre-Market: 04:00 <= ET < 09:30 -> `PRE_MARKET`
 * - Regular Hours: 09:30 <= ET < 16:00 -> `REGULAR_HOURS`
 * - After-Hours: 16:00 <= ET < 20:00 -> `AFTER_HOURS`
 * - Overnight: 20:00 <= ET or < 04:00 -> `AFTER_HOURS`
 */
export function classifyUsEquitySession(now: Date = new Date()): MarketSessionType {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);

  if (weekday === 'Sat' || weekday === 'Sun') {
    return 'WEEKEND_CLOSED';
  }

  const totalMinutes = hour * 60 + minute;
  if (totalMinutes >= 4 * 60 && totalMinutes < 9 * 60 + 30) {
    return 'PRE_MARKET';
  }
  if (totalMinutes >= 9 * 60 + 30 && totalMinutes < 16 * 60) {
    return 'REGULAR_HOURS';
  }
  return 'AFTER_HOURS';
}

export interface GuardrailEvalInput {
  token2022: Token2022Telemetry;
  selectedTranches: number;
  selectedImpactPct: number;
  optimalSplit: SplitOptimizationResult;
  waterfall: CashAndCarryBreakdown;
  hedgeMode: HedgeMode;
  selectedPerp: PerpVenueQuote | null;
  blockedTraps: BlockedPerpTrap[];
  overrideRiskBlocks: boolean;
  depthLoading?: boolean;
  depthAvailable?: boolean;
}

/**
 * Evaluates 5 pre-trade institutional risk guardrails. Returns `BLOCK` when an unsafe condition
 * (e.g. >2.50% single-clip slippage cliff, negative net edge without explicit override, or illiquid perp leg)
 * should intercept blind execution.
 */
export function evaluateRiskGuardrails(input: GuardrailEvalInput): RiskGuardrailCheck[] {
  const checks: RiskGuardrailCheck[] = [];

  // 1. Corporate-Action Multiplier & Pending Schedule Check
  if (input.token2022.isPaused) {
    checks.push({
      id: 'CORPORATE_ACTION_MULTIPLIER',
      title: 'Token-2022 Mint Pausable State',
      severity: 'BLOCK',
      metricValue: 'PAUSED',
      explanation: 'On-chain Token-2022 pausableConfig indicates transfers are currently halted by issuer.',
    });
  } else if (input.token2022.pendingSchedule) {
    const mins = Math.ceil(input.token2022.pendingSchedule.secondsRemaining / 60);
    checks.push({
      id: 'CORPORATE_ACTION_MULTIPLIER',
      title: 'Corporate-Action Rebase Window',
      severity: 'WARN',
      metricValue: `${input.token2022.activeMultiplier.toFixed(4)}x → ${input.token2022.pendingSchedule.value.toFixed(4)}x (${mins}m)`,
      explanation: 'Scheduled Token-2022 scaledUiAmount transition detected on-chain; parity priced with active factor.',
    });
  } else {
    checks.push({
      id: 'CORPORATE_ACTION_MULTIPLIER',
      title: 'Token-2022 Split / Dividend Calibration',
      severity: 'PASS',
      metricValue: `${input.token2022.activeMultiplier.toFixed(4)}x Active`,
      explanation:
        Math.abs(input.token2022.activeMultiplier - 1) > 0.0005
          ? 'Raw DEX pool quote automatically divided by live Token-2022 activeMultiplier to eliminate phantom spread.'
          : '1:1 share parity confirmed directly from Solana Mint scaledUiAmountConfig.',
    });
  }

  const isDepthPending = Boolean(input.depthLoading);
  const isDepthMissing = input.depthAvailable === false;

  // 2. Slippage Cliff Guard
  if (isDepthPending || isDepthMissing) {
    checks.push({
      id: 'SLIPPAGE_CLIFF_GUARD',
      title: 'Prop-AMM / CLMM Liquidity Cliff Guard',
      severity: 'BLOCK',
      metricValue: isDepthPending ? 'Calculating...' : 'Quote Unavailable',
      explanation: isDepthPending
        ? 'Fetching live multi-size Jupiter Swap v1 executable quotes; slippage cliff verification is locked until route depth resolves.'
        : 'Executable Jupiter Swap v1 liquidity ladder is unavailable; cannot clear slippage cliff gate with unquoted $0 slippage.',
    });
  } else if (input.selectedImpactPct >= 2.5 && !input.overrideRiskBlocks) {
    checks.push({
      id: 'SLIPPAGE_CLIFF_GUARD',
      title: 'Prop-AMM / CLMM Liquidity Cliff Guard',
      severity: 'BLOCK',
      metricValue: `${input.selectedImpactPct.toFixed(2)}% Impact`,
      explanation:
        input.optimalSplit.recommendSplit && input.selectedTranches === 1
          ? `Single-clip sweep pierces market-maker depth (>2.50% cap). Splitting into ${input.optimalSplit.optimal.tranches} tranches saves ${formatUnsignedUsd(input.optimalSplit.immediateSlippageSavedUsd)} immediate slippage.`
          : 'Execution price impact exceeds 2.50% institutional guardrail threshold.',
      remediationAction:
        input.optimalSplit.recommendSplit && input.selectedTranches === 1
          ? 'APPLY_OPTIMAL_SPLIT'
          : 'REQUIRE_OVERRIDE',
    });
  } else if (input.selectedImpactPct >= 1.0) {
    checks.push({
      id: 'SLIPPAGE_CLIFF_GUARD',
      title: 'Prop-AMM / CLMM Liquidity Cliff Guard',
      severity: 'WARN',
      metricValue: `${input.selectedImpactPct.toFixed(2)}% Impact`,
      explanation: 'Moderate DEX route price impact (1.00%–2.50%); inspect multi-tranche split savings.',
      remediationAction:
        input.optimalSplit.recommendSplit && input.selectedTranches === 1
          ? 'APPLY_OPTIMAL_SPLIT'
          : undefined,
    });
  } else {
    checks.push({
      id: 'SLIPPAGE_CLIFF_GUARD',
      title: 'Prop-AMM / CLMM Liquidity Cliff Guard',
      severity: 'PASS',
      metricValue: `${input.selectedImpactPct.toFixed(2)}% Impact`,
      explanation: 'Order size stays within tight Prop-AMM / CLMM liquidity band (<1.00% impact).',
    });
  }

  // 3. Net Edge Viability Guard
  const formattedNetEdgeMetric = `${formatSignedUsd(input.waterfall.netExpectedPnLUsd)} (${formatSignedBps(input.waterfall.netExpectedEdgeBps)})`;
  if (isDepthPending || isDepthMissing) {
    checks.push({
      id: 'NET_EDGE_VIABILITY',
      title: 'Post-Friction Net Arbitrage Edge',
      severity: 'BLOCK',
      metricValue: isDepthPending ? 'Pending Depth...' : 'Quote Unavailable',
      explanation: isDepthPending
        ? 'Post-friction net arbitrage edge requires live DEX slippage deduction; awaiting Jupiter Swap v1 ladder.'
        : 'Post-friction net arbitrage edge cannot be verified without live DEX route quotes.',
    });
  } else if (input.waterfall.netExpectedPnLUsd < 0 && !input.overrideRiskBlocks) {
    const splitRestoresPositiveEdge =
      input.selectedTranches === 1 &&
      input.optimalSplit.recommendSplit &&
      input.waterfall.netExpectedPnLUsd +
        input.optimalSplit.immediateSlippageSavedUsd >
        0;

    checks.push({
      id: 'NET_EDGE_VIABILITY',
      title: 'Post-Friction Net Arbitrage Edge',
      severity: 'BLOCK',
      metricValue: formattedNetEdgeMetric,
      explanation: splitRestoresPositiveEdge
        ? `Single-clip slippage turns positive gross basis into a net loss. Applying ${input.optimalSplit.optimal.tranches}x Optimal Split saves ${formatUnsignedUsd(input.optimalSplit.immediateSlippageSavedUsd)} slippage and flips net edge positive.`
        : 'Expected net PnL after DEX slippage, off-chain fees/spread, gas, and funding carry is negative. Execution blocked unless stress-test override is enabled.',
      remediationAction: splitRestoresPositiveEdge
        ? 'APPLY_OPTIMAL_SPLIT'
        : 'REQUIRE_OVERRIDE',
    });
  } else if (input.waterfall.netExpectedPnLUsd < 0 && input.overrideRiskBlocks) {
    checks.push({
      id: 'NET_EDGE_VIABILITY',
      title: 'Post-Friction Net Arbitrage Edge (Override Active)',
      severity: 'WARN',
      metricValue: formattedNetEdgeMetric,
      explanation: 'Negative net expected edge manually overridden for simulation / execution testing.',
    });
  } else {
    checks.push({
      id: 'NET_EDGE_VIABILITY',
      title: 'Post-Friction Net Arbitrage Edge',
      severity: 'PASS',
      metricValue: formattedNetEdgeMetric,
      explanation: 'Positive expected net capture after deducting real route impact, hedge leg fees, and gas.',
    });
  }

  // 4. Perp Share-Class Isomorphism & Open Interest Guard
  if (input.hedgeMode === 'PERP_CASH_AND_CARRY') {
    if (!input.selectedPerp) {
      checks.push({
        id: 'PERP_ISOMORPHISM_AND_OI',
        title: 'Perp Hedge Isomorphism & Open Interest',
        severity: input.overrideRiskBlocks ? 'WARN' : 'BLOCK',
        metricValue: 'No Valid Perp Leg',
        explanation:
          input.blockedTraps.length > 0
            ? `Rejected ${input.blockedTraps.length} non-isomorphic or <$10k OI contract(s) (${input.blockedTraps[0].symbol}: ${input.blockedTraps[0].detail}). Switch to Spot Parity mode.`
            : 'No liquid isomorphic perpetual contract available for this underlying.',
        remediationAction: 'REQUIRE_OVERRIDE',
      });
    } else if (!input.selectedPerp.isLiquidEnough && !input.overrideRiskBlocks) {
      checks.push({
        id: 'PERP_ISOMORPHISM_AND_OI',
        title: 'Perp Hedge Isomorphism & Open Interest',
        severity: 'BLOCK',
        metricValue: `OI $${Math.round(input.selectedPerp.openInterestUsd).toLocaleString('en-US')}`,
        explanation: `${input.selectedPerp.venue} ${input.selectedPerp.symbol} Open Interest is below $10,000 minimum institutional threshold.`,
        remediationAction: 'REQUIRE_OVERRIDE',
      });
    } else {
      const trapNote =
        input.blockedTraps.length > 0
          ? ` (Auto-blocked trap: ${input.blockedTraps[0].symbol})`
          : '';
      checks.push({
        id: 'PERP_ISOMORPHISM_AND_OI',
        title: 'Perp Hedge Isomorphism & Open Interest',
        severity: 'PASS',
        metricValue: `${input.selectedPerp.venue} · OI ${formatCompactNotionalUsd(input.selectedPerp.openInterestUsd)}`,
        explanation: `Exact rwa_id foreign-key isomorphism verified with sufficient CLOB open interest${trapNote}.`,
      });
    }
  } else {
    checks.push({
      id: 'PERP_ISOMORPHISM_AND_OI',
      title: 'Benchmark Reference Integrity',
      severity: input.blockedTraps.length > 0 ? 'PASS' : 'PASS',
      metricValue:
        input.blockedTraps.length > 0
          ? `${input.blockedTraps.length} Trap(s) Filtered`
          : 'Spot Parity Mode',
      explanation:
        input.blockedTraps.length > 0
          ? `Filtered non-isomorphic derivative ${input.blockedTraps[0].symbol} (${input.blockedTraps[0].detail}).`
          : 'Evaluating direct spot parity convergence without perpetual derivative leg.',
    });
  }

  // 5. Token-2022 Issuer Compliance Extensions Disclosure
  checks.push({
    id: 'ISSUER_TOKEN2022_HOOKS',
    title: 'Token-2022 Custody & Extension Audit',
    severity: input.token2022.hasPermanentDelegate ? 'WARN' : 'PASS',
    metricValue: input.token2022.hasPermanentDelegate ? 'PermDelegate Present' : 'Standard Mint',
    explanation: input.token2022.hasPermanentDelegate
      ? 'Regulated RWA Mint includes SPL Token-2022 permanentDelegate authority (standard for backed xStocks issuer compliance; disclosed for custody risk awareness).'
      : 'No permanentDelegate or active transfer-blocking hooks detected.',
  });

  return checks;
}

export type { QuoteLadderRung };

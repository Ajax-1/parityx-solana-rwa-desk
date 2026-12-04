export type AssetCategory =
  | 'Public Equity'
  | 'Pre-IPO Unicorn'
  | 'Index ETF'
  | 'Preferred Equity';

export interface XStockAssetConfig {
  symbol: string;
  name: string;
  underlyingTicker: string;
  underlyingName: string;
  coinId: string;
  solanaMint: string;
  decimals: number;
  rwaId: string | null;
  equitySymbol: string | null;
  category: AssetCategory;
  trapRwaIds?: string[];
  venueNote: string;
}

export interface PendingMultiplierSchedule {
  value: number;
  effectiveTimestamp: number;
  secondsRemaining: number;
}

export interface Token2022Telemetry {
  mint: string;
  decimals: number;
  rawMultiplier: number;
  newMultiplier: number;
  newMultiplierEffectiveTimestamp: number;
  activeMultiplier: number;
  pendingSchedule: PendingMultiplierSchedule | null;
  isPaused: boolean;
  hasPermanentDelegate: boolean;
  permanentDelegateAddress: string | null;
  hasTransferHook: boolean;
  rpcEndpointUsed: string;
  fetchedAtIso: string;
}

export type MarketSessionType =
  | 'PRE_MARKET'
  | 'REGULAR_HOURS'
  | 'AFTER_HOURS'
  | 'WEEKEND_CLOSED'
  | 'CONTINUOUS_24_7';

export type BenchmarkTier =
  | 'TIER_1_CNBC_EXTENDED'
  | 'TIER_2_YAHOO_CHART'
  | 'TIER_3_RWA_INSTITUTIONAL_COMPOSITE'
  | 'TIER_4_ORACLE_FALLBACK';

export interface BenchmarkQuote {
  priceUsd: number;
  regularCloseUsd: number | null;
  sourceName: string;
  tier: BenchmarkTier;
  session: MarketSessionType;
  quoteTimestampIso: string;
  ageSeconds: number;
  isFallback: boolean;
  fallbackReason: string | null;
  bidAskSpreadPct: number | null;
}

export interface PerpVenueQuote {
  contractKey: string;
  venue: 'Backpack Futures' | 'Hyperliquid';
  symbol: string;
  lastPriceUsd: number;
  indexPriceUsd: number;
  basisPct: number;
  bidAskSpreadBps: number;
  fundingRateIntervalPct: number;
  fundingIntervalsPerDay: number;
  annualizedFundingPct: number;
  openInterestUsd: number;
  rwaId: string | null;
  isLiquidEnough: boolean;
  takerFeeBps: number;
}

export interface BlockedPerpTrap {
  venue: string;
  symbol: string;
  lastPriceUsd: number;
  rwaId: string | null;
  openInterestUsd: number;
  reason: 'NON_ISOMORPHIC_SHARE_CLASS' | 'INSUFFICIENT_OPEN_INTEREST';
  detail: string;
}

export type ParityAnomalyType =
  | 'SPLIT_ILLUSION'
  | 'DIVIDEND_SIGN_FLIP'
  | 'DIVIDEND_DRIFT'
  | 'NONE';

export interface ParityAssetRow {
  asset: XStockAssetConfig;
  token2022: Token2022Telemetry;
  rawPoolPriceUsd: number;
  calibratedDexPriceUsd: number;
  cgMarketPriceUsd: number | null;
  poolVolume24hUsd: number;
  poolReserveUsd: number;
  topPoolAddress: string | null;
  benchmark: BenchmarkQuote;
  uncalibratedSpreadPct: number;
  trueSpreadPct: number;
  trueSpreadBps: number;
  illusionDeltaBps: number;
  anomalyType: ParityAnomalyType;
  bestPerp: PerpVenueQuote | null;
  allPerps: PerpVenueQuote[];
  blockedTraps: BlockedPerpTrap[];
}

export interface RadarApiResponse {
  rows: ParityAssetRow[];
  network: {
    slot: number;
    blockhash: string;
    medianPriorityFeeMicroLamports: number;
    estimatedTxFeeUsd: number;
    solPriceUsd: number;
    rpcEndpoint: string;
  };
  usMarketSession: MarketSessionType;
  cacheMeta: {
    cachedAtIso: string;
    ttlSeconds: number;
    fromCache: boolean;
    staleFallback: boolean;
  };
}

export interface RouteHopSummary {
  label: string;
  percent: number;
  inputMint: string;
  outputMint: string;
}

export interface QuoteLadderRung {
  notionalUsd: number;
  inAmountRaw: string;
  outAmountRaw: string;
  rawTokensOut: number;
  calibratedSharesOut: number;
  uncalibratedExecPriceUsd: number;
  calibratedExecPriceUsd: number;
  jupiterRouteImpactPct: number;
  empiricalSlippagePct: number;
  effectiveImpactPct: number;
  naiveConstantProductImpactPct: number;
  isLiquidityCliff: boolean;
  routeSummary: RouteHopSummary[];
  dominantVenue: string;
}

export interface HourlyChartPoint {
  timestampUnix: number;
  isoTime: string;
  calibratedPoolCloseUsd: number;
  rawPoolCloseUsd: number;
  volumeUsd: number;
}

export interface DepthApiResponse {
  symbol: string;
  side: 'BUY' | 'SELL';
  activeMultiplier: number;
  poolReserveUsd: number;
  topOfBookPriceUsd: number;
  ladder: QuoteLadderRung[];
  customQuote: QuoteLadderRung | null;
  cliffDetectedAtUsd: number | null;
  hourlySeries: HourlyChartPoint[];
  empiricalHourlyVolPct: number;
  annualizedVolPct: number;
  insufficientVolSample: boolean;
  fetchedAtIso: string;
}

export type HedgeMode = 'PERP_CASH_AND_CARRY' | 'SPOT_PARITY_CONVERGENCE';

export interface FundingScenarioRow {
  label: string;
  hourlyRatePct: number;
  annualizedPct: number;
  horizonFundingUsd: number;
  horizonNetPnLUsd: number;
  horizonNetEdgeBps: number;
}

export interface CashAndCarryBreakdown {
  mode: HedgeMode;
  orderSide: 'BUY' | 'SELL';
  directionLabel: string;
  notionalUsd: number;
  calibratedShares: number;
  entryMidPriceUsd: number;
  entryExecPriceUsd: number;
  targetReferencePriceUsd: number;
  grossEdgeUsd: number;
  grossEdgeBps: number;
  dexSlippageCostUsd: number;
  dexSlippageBps: number;
  hedgeLegFeeAndSpreadUsd: number;
  hedgeLegCostBps: number;
  solanaGasCostUsd: number;
  horizonDays: number;
  expectedFundingUsd: number;
  expectedFundingBps: number;
  netExpectedPnLUsd: number;
  netExpectedEdgeBps: number;
  fundingScenarios: FundingScenarioRow[];
}

export interface SplitCandidate {
  tranches: number;
  trancheNotionalUsd: number;
  totalDurationMinutes: number;
  interpolatedSlippagePct: number;
  immediateSlippageUsd: number;
  networkFeesUsd: number;
  timingStdUsd: number;
  timingVar95Usd: number;
  riskAdjustedTotalCostUsd: number;
  riskAdjustedCostBps: number;
}

export interface SplitOptimizationResult {
  notionalUsd: number;
  cooldownMinutes: number;
  hourlyVolatilityPct: number;
  candidates: SplitCandidate[];
  optimal: SplitCandidate;
  singleClip: SplitCandidate;
  immediateSlippageSavedUsd: number;
  netRiskAdjustedSavedUsd: number;
  recommendSplit: boolean;
}

export type GuardrailSeverity = 'PASS' | 'WARN' | 'BLOCK';

export interface RiskGuardrailCheck {
  id:
    | 'CORPORATE_ACTION_MULTIPLIER'
    | 'SLIPPAGE_CLIFF_GUARD'
    | 'NET_EDGE_VIABILITY'
    | 'PERP_ISOMORPHISM_AND_OI'
    | 'ISSUER_TOKEN2022_HOOKS';
  title: string;
  severity: GuardrailSeverity;
  metricValue: string;
  explanation: string;
  remediationAction?: 'APPLY_OPTIMAL_SPLIT' | 'REQUIRE_OVERRIDE';
}

export interface MainnetSimulationReceipt {
  ok: boolean;
  simulationPassed: boolean;
  executionAuthority: string;
  authorityMode: 'CONNECTED_WALLET' | 'MAINNET_SANDBOX_EOA';
  symbol: string;
  side: 'BUY' | 'SELL';
  notionalUsd: number;
  tranchesCount: number;
  perTrancheNotionalUsd: number;
  activeMultiplier: number;
  calibratedSharesPerTranche: number;
  totalCalibratedShares: number;
  calibratedExecPriceUsd: number;
  effectiveImpactPct: number;
  routeLabels: string[];
  txInspection: {
    version: string;
    serializedBytes: number;
    staticAccountKeys: number;
    addressLookupTables: number;
    compiledInstructionsCount: number;
    programIds: string[];
  };
  vmResult: {
    slot: number;
    unitsConsumed: number;
    err: string | null;
    logs: string[];
    rpcEndpoint: string;
  };
  simulatedAtIso: string;
}

export interface PaperPosition {
  id: string;
  openedAtIso: string;
  symbol: string;
  underlyingTicker: string;
  side:
    | 'LONG_ONCHAIN_SHORT_HEDGE'
    | 'LONG_ONCHAIN_SPOT_PARITY'
    | 'SHORT_ONCHAIN_LONG_HEDGE'
    | 'SHORT_ONCHAIN_SPOT_PARITY';
  notionalUsd: number;
  tranchesExecuted: number;
  calibratedShares: number;
  entryExecPriceUsd: number;
  entryMultiplier: number;
  entryBenchmarkOrPerpUsd: number;
  perpVenue: string | null;
  perpSymbol: string | null;
  hourlyFundingPct: number;
  expectedNetEdgeUsdAtEntry: number;
  bpfReceipt: {
    slot: number;
    unitsConsumed: number;
    authority: string;
    authorityMode: 'CONNECTED_WALLET' | 'MAINNET_SANDBOX_EOA';
    serializedBytes: number;
    routeSummary: string;
  };
}

export interface WalletAuditHolding {
  symbol: string;
  name: string;
  mint: string;
  rawBalance: number;
  activeMultiplier: number;
  calibratedShares: number;
  calibratedValueUsd: number;
  uncalibratedIllusionUsd: number;
}

export interface WalletAuditResponse {
  address: string;
  solBalance: number;
  usdcBalance: number;
  xStockHoldings: WalletAuditHolding[];
  totalPortfolioScanUsd: number;
  fetchedAtIso: string;
}

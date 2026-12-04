import { describe, expect, it } from 'vitest';
import {
  classifyUsEquitySession,
  computeCashAndCarryWaterfall,
  computeHourlyLogReturnVolatility,
  computeJupiterExecutionMetrics,
  computeParityMetrics,
  detectLiquidityCliff,
  estimateNaiveConstantProductSlippagePct,
  evaluateRiskGuardrails,
  execPriceFromImpactPct,
  formatCompactNotionalUsd,
  formatDeductionUsd,
  formatJupiterRoutePlan,
  formatSignedBps,
  formatSignedPct,
  formatSignedUsd,
  formatUnsignedUsd,
  interpolateLadderSlippagePct,
  optimizeAlmgrenChrissSplit,
  resolveToken2022Multiplier,
  usdNotionalToRawSellUnits,
} from './parityEngine';
import { Token2022Telemetry } from '../types';

describe('ParityX Core Quantitative Financial Engine', () => {
  describe('resolveToken2022Multiplier', () => {
    it('activates newMultiplier when current Unix timestamp >= newMultiplierEffectiveTimestamp (SNDKx 8x split case)', () => {
      const res = resolveToken2022Multiplier(
        {
          multiplier: '1',
          newMultiplier: '8',
          newMultiplierEffectiveTimestamp: 1795167000,
        },
        1796298300
      );
      expect(res.activeMultiplier).toBe(8);
      expect(res.pendingSchedule).toBeNull();
    });

    it('keeps current multiplier active and surfaces pendingSchedule when timestamp is in the future', () => {
      const res = resolveToken2022Multiplier(
        {
          multiplier: '1.0211807',
          newMultiplier: '1.0261358',
          newMultiplierEffectiveTimestamp: 1800000000,
        },
        1799996400
      );
      expect(res.activeMultiplier).toBeCloseTo(1.0211807, 6);
      expect(res.pendingSchedule).not.toBeNull();
      expect(res.pendingSchedule?.value).toBeCloseTo(1.0261358, 6);
      expect(res.pendingSchedule?.secondsRemaining).toBe(3600);
    });

    it('handles null, missing, zero, or malformed configs gracefully with 1.0 fallback', () => {
      expect(resolveToken2022Multiplier(null, 1796298300).activeMultiplier).toBe(1);
      expect(
        resolveToken2022Multiplier(
          { multiplier: 'NaN', newMultiplier: '-5', newMultiplierEffectiveTimestamp: 0 },
          1796298300
        ).activeMultiplier
      ).toBe(1);
    });
  });

  describe('computeParityMetrics', () => {
    it('eliminates +699% phantom split illusion on 8x stock split (SNDKx)', () => {
      const out = computeParityMetrics({
        rawPoolPriceUsd: 726.08,
        activeMultiplier: 8,
        benchmarkPriceUsd: 90.4,
      });
      expect(out.calibratedDexPriceUsd).toBeCloseTo(90.76, 2);
      expect(out.uncalibratedSpreadPct).toBeGreaterThan(700);
      expect(out.trueSpreadPct).toBeCloseTo(0.398, 2);
      expect(out.anomalyType).toBe('SPLIT_ILLUSION');
    });

    it('detects DIVIDEND_SIGN_FLIP when raw pool price looks like a premium but calibrated price is a true discount (MCDx)', () => {
      const out = computeParityMetrics({
        rawPoolPriceUsd: 281.0,
        activeMultiplier: 1.02613586,
        benchmarkPriceUsd: 277.61,
      });
      expect(out.uncalibratedSpreadPct).toBeGreaterThan(1.2); // +1.22% fake premium
      expect(out.calibratedDexPriceUsd).toBeCloseTo(273.84, 2);
      expect(out.trueSpreadPct).toBeLessThan(-1.3); // -1.36% true discount!
      expect(out.anomalyType).toBe('DIVIDEND_SIGN_FLIP');
    });

    it('handles zero or negative inputs safely without NaN or Infinity', () => {
      const out = computeParityMetrics({
        rawPoolPriceUsd: 0,
        activeMultiplier: 1.05,
        benchmarkPriceUsd: 100,
      });
      expect(out.trueSpreadPct).toBe(0);
      expect(Number.isFinite(out.trueSpreadBps)).toBe(true);
    });
  });

  describe('computeJupiterExecutionMetrics & usdNotionalToRawSellUnits', () => {
    it('correctly converts Jupiter decimal-fraction priceImpactPct and Token-2022 scaled shares on BUY', () => {
      // Buying $1,000 USDC of 8x split SNDKx where raw outAmount = 1.359390 * 1e8 = 135939000
      const res = computeJupiterExecutionMetrics({
        side: 'BUY',
        notionalUsd: 1000,
        inAmountRaw: '1000000000',
        outAmountRaw: '135939000',
        tokenDecimals: 8,
        usdcDecimals: 6,
        activeMultiplier: 8,
        jupPriceImpactDecimal: '0.014277', // 1.4277% in Jupiter Swap v1 decimal format
        topOfBookCalibratedPriceUsd: 90.76,
      });
      expect(res.rawTokens).toBeCloseTo(1.35939, 5);
      expect(res.calibratedShares).toBeCloseTo(10.87512, 5);
      expect(res.uncalibratedExecPriceUsd).toBeCloseTo(735.62, 1);
      expect(res.calibratedExecPriceUsd).toBeCloseTo(91.95, 2);
      expect(res.jupiterRouteImpactPct).toBeCloseTo(1.4277, 4);
      expect(res.empiricalSlippagePct).toBeCloseTo(((91.953 - 90.76) / 91.953) * 100, 1);
      expect(res.effectiveImpactPct).toBeCloseTo(1.4277, 3);
    });

    it('bounds extreme liquidity cliff BUY notional haircut strictly below 100% (never >100% of principal)', () => {
      // ANTx $50,000 piercing into shallow AMM at $300.31/sh vs $113.93 mid -> 62.06% haircut (not 163.6%!)
      const antCliff = computeJupiterExecutionMetrics({
        side: 'BUY',
        notionalUsd: 50_000,
        inAmountRaw: '50000000000',
        outAmountRaw: '16649462222', // 166.4946 shares -> $300.31/sh
        tokenDecimals: 8,
        usdcDecimals: 6,
        activeMultiplier: 1,
        jupPriceImpactDecimal: '0.6206',
        topOfBookCalibratedPriceUsd: 113.93,
      });
      expect(antCliff.empiricalSlippagePct).toBeCloseTo(62.06, 1);
      expect(antCliff.effectiveImpactPct).toBeCloseTo(62.06, 1);
      expect(antCliff.effectiveImpactPct).toBeLessThan(100);

      // SNDKx $50,000 extreme exhaustion at $5,949.97/sh vs $90.64 mid -> 98.48% haircut (not 6,462%!)
      const sndkCliff = computeJupiterExecutionMetrics({
        side: 'BUY',
        notionalUsd: 50_000,
        inAmountRaw: '50000000000',
        outAmountRaw: '105042609', // 1.0504 raw * 8 = 8.4034 shares -> $5,949.97/sh
        tokenDecimals: 8,
        usdcDecimals: 6,
        activeMultiplier: 8,
        jupPriceImpactDecimal: '0.98484',
        topOfBookCalibratedPriceUsd: 90.64,
      });
      expect(sndkCliff.empiricalSlippagePct).toBeCloseTo(98.48, 1);
      expect(sndkCliff.effectiveImpactPct).toBeCloseTo(98.48, 1);
      expect(sndkCliff.effectiveImpactPct).toBeLessThan(100);
    });

    it('computes inverse multiplier scaling accurately for SELL quotes', () => {
      // Selling $1,000 of 8x split asset at $100/share = 10 UI shares = 1.25 raw tokens = 125_000_000 base units
      const rawUnits = usdNotionalToRawSellUnits(1000, 100, 8, 8);
      expect(rawUnits).toBe('125000000');

      const sellMetrics = computeJupiterExecutionMetrics({
        side: 'SELL',
        notionalUsd: 1000,
        inAmountRaw: rawUnits,
        outAmountRaw: '990000000', // $990 USDC received -> $99/share (1% slippage)
        tokenDecimals: 8,
        usdcDecimals: 6,
        activeMultiplier: 8,
        jupPriceImpactDecimal: '0.008',
        topOfBookCalibratedPriceUsd: 100,
      });
      expect(sellMetrics.calibratedShares).toBeCloseTo(10, 6);
      expect(sellMetrics.calibratedExecPriceUsd).toBeCloseTo(99, 6);
      expect(sellMetrics.empiricalSlippagePct).toBeCloseTo(1.0, 4);
      expect(sellMetrics.effectiveImpactPct).toBeCloseTo(1.0, 4);
    });
  });

  describe('Liquidity Cliff & Naive Constant-Product Comparison', () => {
    it('flags Prop-AMM inventory exhaustion cliffs while passing smooth shallow increments', () => {
      expect(detectLiquidityCliff(0.45, 0.25)).toBe(false);
      // Jump from 0.49% at $10k to 1.85% at $25k (+136 bps and >2.5x jump)
      expect(detectLiquidityCliff(1.85, 0.49)).toBe(true);
      // Absolute >2.5% cliff (e.g. 62% slippage cliff)
      expect(detectLiquidityCliff(62.06, 1.34)).toBe(true);
    });

    it('contrasts exact constant-product TVL haircut N / (Y + N) against Prop-AMM quotes', () => {
      // $50k trade in a $78.5k TVL pool ($39.25k per side) -> 50k / 89.25k = 56.02% exact x*y=k haircut
      expect(estimateNaiveConstantProductSlippagePct(50_000, 78_500)).toBeCloseTo(
        (50_000 / (39_250 + 50_000)) * 100,
        4
      );
      // $10k trade in a $4M TVL pool ($2M per side) -> 10k / 2.01M = 0.4975%
      expect(estimateNaiveConstantProductSlippagePct(10_000, 4_000_000)).toBeCloseTo(
        (10_000 / 2_010_000) * 100,
        4
      );
    });
  });

  describe('Cash-and-Carry Waterfall Exact Additivity & Funding Stress', () => {
    it('maintains exact penny-level additivity across gross basis, DEX slippage, perp fees, gas, and funding', () => {
      const wf = computeCashAndCarryWaterfall({
        mode: 'PERP_CASH_AND_CARRY',
        notionalUsd: 25_000,
        entryMidPriceUsd: 114.0,
        entryExecPriceUsd: 114.57, // 50 bps slippage
        targetReferencePriceUsd: 115.2, // Perp trading above spot
        offchainHalfSpreadBps: 3,
        perpTakerFeeBps: 5, // round-trip 10 bps + 3 bps spread = 13 bps
        solanaGasPerTxUsd: 0.005,
        tranchesCount: 4,
        horizonDays: 7,
        hourlyFundingRatePct: 0.001, // 0.001% / hr -> +0.168% over 7 days
      });

      const summedNet =
        wf.grossEdgeUsd -
        wf.dexSlippageCostUsd -
        wf.hedgeLegFeeAndSpreadUsd -
        wf.solanaGasCostUsd +
        wf.expectedFundingUsd;

      expect(wf.netExpectedPnLUsd).toBeCloseTo(summedNet, 8);
      // Verify share identity: grossEdge - dexSlippage === Q * target - notional
      expect(wf.grossEdgeUsd - wf.dexSlippageCostUsd).toBeCloseTo(
        wf.calibratedShares * 115.2 - 25_000,
        8
      );
      expect(wf.fundingScenarios.length).toBe(4);
      expect(wf.fundingScenarios[0].annualizedPct).toBeCloseTo(8.76, 2);
    });

    it('guarantees exact $0.00 discrepancy between Waterfall dexSlippageCostUsd and Almgren-Chriss immediateSlippageUsd on both BUY and SELL', () => {
      const notional = 50_000;
      const mid = 114.0;
      const slipPct = 2.46;

      for (const side of ['BUY', 'SELL'] as const) {
        const execPx = execPriceFromImpactPct(mid, slipPct, side);
        const wf = computeCashAndCarryWaterfall({
          mode: 'PERP_CASH_AND_CARRY',
          orderSide: side,
          notionalUsd: notional,
          entryMidPriceUsd: mid,
          entryExecPriceUsd: execPx,
          targetReferencePriceUsd: side === 'BUY' ? 115.2 : 112.8,
          offchainHalfSpreadBps: 2,
          perpTakerFeeBps: 4.5,
          solanaGasPerTxUsd: 0.002,
          tranchesCount: 1,
          horizonDays: 7,
          hourlyFundingRatePct: side === 'BUY' ? 0.001 : -0.003,
        });

        const acSlippageUsd = notional * (slipPct / 100);
        expect(wf.dexSlippageCostUsd).toBeCloseTo(acSlippageUsd, 8);
        expect(wf.expectedFundingUsd).toBeGreaterThan(0); // SELL + Long Perp earns when funding < 0
        const summedNet =
          wf.grossEdgeUsd -
          wf.dexSlippageCostUsd -
          wf.hedgeLegFeeAndSpreadUsd -
          wf.solanaGasCostUsd +
          wf.expectedFundingUsd;
        expect(wf.netExpectedPnLUsd).toBeCloseTo(summedNet, 8);
      }
    });

    it('falls back to Spot Parity and never deducts Perp Taker Fee when hasPerpContract is false (Spot-Only MCDx safeguard)', () => {
      const wf = computeCashAndCarryWaterfall({
        mode: 'PERP_CASH_AND_CARRY',
        hasPerpContract: false,
        notionalUsd: 10_000,
        entryMidPriceUsd: 273.84,
        entryExecPriceUsd: 274.11,
        targetReferencePriceUsd: 277.61,
        offchainHalfSpreadBps: 2, // 2 bps spot reference half-spread only
        perpTakerFeeBps: 5, // must NOT be charged when hasPerpContract === false
        solanaGasPerTxUsd: 0.002,
        tranchesCount: 1,
        horizonDays: 7,
        hourlyFundingRatePct: 0.004,
      });

      expect(wf.mode).toBe('SPOT_PARITY_CONVERGENCE');
      expect(wf.expectedFundingUsd).toBe(0);
      expect(wf.fundingScenarios).toHaveLength(1);
      // Target notional = shares * 277.61; hedgeLegFeeAndSpreadUsd must equal 2 bps (not 2 + 2*5 = 12 bps)
      const expectedSpotFrictionUsd = wf.calibratedShares * 277.61 * (2 / 10_000);
      expect(wf.hedgeLegFeeAndSpreadUsd).toBeCloseTo(expectedSpotFrictionUsd, 8);
    });
  });

  describe('Almgren-Chriss Discrete Trajectory Split Optimizer', () => {
    it('recommends multi-tranche split when single-clip pierces a steep liquidity cliff', () => {
      const ladder = [
        { notionalUsd: 100, effectiveImpactPct: 0.05 },
        { notionalUsd: 1_000, effectiveImpactPct: 0.12 },
        { notionalUsd: 5_000, effectiveImpactPct: 0.35 },
        { notionalUsd: 10_000, effectiveImpactPct: 0.65 },
        { notionalUsd: 25_000, effectiveImpactPct: 1.45 },
        { notionalUsd: 50_000, effectiveImpactPct: 8.5 }, // steep Prop-AMM overflow cliff!
      ];

      const res = optimizeAlmgrenChrissSplit({
        notionalUsd: 50_000,
        ladder,
        hourlyVolatilityPct: 1.2, // 1.2% hourly vol
        cooldownMinutes: 2,
        solanaGasPerTxUsd: 0.004,
      });

      expect(res.singleClip.timingVar95Usd).toBe(0);
      expect(res.singleClip.immediateSlippageUsd).toBeCloseTo(4_250, 1); // 8.5% of $50k
      expect(res.optimal.tranches).toBeGreaterThan(1);
      expect(res.recommendSplit).toBe(true);
      expect(res.immediateSlippageSavedUsd).toBeGreaterThan(3_500);
      expect(res.netRiskAdjustedSavedUsd).toBeGreaterThan(3_000);
    });

    it('prefers single clip (K=1) when slippage curve is flat and volatility/cooldown risk dominates', () => {
      const flatLadder = [
        { notionalUsd: 1_000, effectiveImpactPct: 0.08 },
        { notionalUsd: 10_000, effectiveImpactPct: 0.09 },
        { notionalUsd: 50_000, effectiveImpactPct: 0.1 },
      ];
      const res = optimizeAlmgrenChrissSplit({
        notionalUsd: 10_000,
        ladder: flatLadder,
        hourlyVolatilityPct: 4.5, // high volatility
        cooldownMinutes: 15, // slow weekend replenishment
        solanaGasPerTxUsd: 0.01,
      });
      expect(res.optimal.tranches).toBe(1);
      expect(res.recommendSplit).toBe(false);
    });

    it('interpolates ladder slippage monotonically across intermediate sizes', () => {
      const ladder = [
        { notionalUsd: 1_000, effectiveImpactPct: 0.2 },
        { notionalUsd: 10_000, effectiveImpactPct: 1.0 },
      ];
      const mid = interpolateLadderSlippagePct(3_162.277, ladder); // geometric midpoint sqrt(1k * 10k)
      expect(mid).toBeCloseTo(0.6, 2);
    });
  });

  describe('Volatility, US Market Session & Risk Guardrails', () => {
    it('computes hourly log-return volatility and flags insufficient samples (<3 candles)', () => {
      expect(computeHourlyLogReturnVolatility([100, 101]).insufficientSample).toBe(true);
      const vol = computeHourlyLogReturnVolatility([100, 101, 99.5, 100.8, 100.2]);
      expect(vol.insufficientSample).toBe(false);
      expect(vol.hourlyVolPct).toBeGreaterThan(0.5);
      expect(vol.annualizedVolPct).toBeGreaterThan(vol.hourlyVolPct * 90);
    });

    it('classifies US Eastern Time market sessions accurately (Pre-Market, Regular, After-Hours, Weekend)', () => {
      // 2026-12-03 11:45 UTC = 06:45 EST (Thursday Pre-Market)
      expect(classifyUsEquitySession(new Date('2026-12-03T11:45:00Z'))).toBe('PRE_MARKET');
      // 2026-12-03 15:00 UTC = 10:00 EST (Thursday Regular Hours)
      expect(classifyUsEquitySession(new Date('2026-12-03T15:00:00Z'))).toBe('REGULAR_HOURS');
      // 2026-12-03 22:00 UTC = 17:00 EST (Thursday After-Hours)
      expect(classifyUsEquitySession(new Date('2026-12-03T22:00:00Z'))).toBe('AFTER_HOURS');
      // 2026-12-05 15:00 UTC = Saturday
      expect(classifyUsEquitySession(new Date('2026-12-05T15:00:00Z'))).toBe('WEEKEND_CLOSED');
    });

    it('blocks execution when slippage exceeds 2.5% or net edge is negative unless overridden', () => {
      const dummyToken2022: Token2022Telemetry = {
        mint: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
        decimals: 8,
        rawMultiplier: 1,
        newMultiplier: 1,
        newMultiplierEffectiveTimestamp: 0,
        activeMultiplier: 1,
        pendingSchedule: null,
        isPaused: false,
        hasPermanentDelegate: true,
        permanentDelegateAddress: 'Delegate111',
        hasTransferHook: false,
        rpcEndpointUsed: 'https://solana-rpc.publicnode.com',
        fetchedAtIso: new Date().toISOString(),
      };
      const ladder = [
        { notionalUsd: 10_000, effectiveImpactPct: 0.5 },
        { notionalUsd: 50_000, effectiveImpactPct: 6.0 },
      ];
      const split = optimizeAlmgrenChrissSplit({
        notionalUsd: 50_000,
        ladder,
        hourlyVolatilityPct: 1.0,
        cooldownMinutes: 2,
        solanaGasPerTxUsd: 0.005,
      });
      const wf = computeCashAndCarryWaterfall({
        mode: 'SPOT_PARITY_CONVERGENCE',
        notionalUsd: 50_000,
        entryMidPriceUsd: 100,
        entryExecPriceUsd: 106,
        targetReferencePriceUsd: 101,
        offchainHalfSpreadBps: 5,
        perpTakerFeeBps: 0,
        solanaGasPerTxUsd: 0.005,
        tranchesCount: 1,
        horizonDays: 1,
        hourlyFundingRatePct: 0,
      });

      const blocked = evaluateRiskGuardrails({
        token2022: dummyToken2022,
        selectedTranches: 1,
        selectedImpactPct: 6.0,
        optimalSplit: split,
        waterfall: wf,
        hedgeMode: 'SPOT_PARITY_CONVERGENCE',
        selectedPerp: null,
        blockedTraps: [],
        overrideRiskBlocks: false,
      });
      expect(blocked.some((c) => c.id === 'SLIPPAGE_CLIFF_GUARD' && c.severity === 'BLOCK')).toBe(
        true
      );
      expect(blocked.some((c) => c.id === 'NET_EDGE_VIABILITY' && c.severity === 'BLOCK')).toBe(
        true
      );

      const overridden = evaluateRiskGuardrails({
        token2022: dummyToken2022,
        selectedTranches: 1,
        selectedImpactPct: 6.0,
        optimalSplit: split,
        waterfall: wf,
        hedgeMode: 'SPOT_PARITY_CONVERGENCE',
        selectedPerp: null,
        blockedTraps: [],
        overrideRiskBlocks: true,
      });
      expect(overridden.every((c) => c.severity !== 'BLOCK')).toBe(true);
    });

    it('recommends APPLY_OPTIMAL_SPLIT on NET_EDGE_VIABILITY when multi-tranche split flips negative net edge positive', () => {
      const dummyToken2022: Token2022Telemetry = {
        mint: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
        decimals: 8,
        rawMultiplier: 1,
        newMultiplier: 1,
        newMultiplierEffectiveTimestamp: 0,
        activeMultiplier: 1,
        pendingSchedule: null,
        isPaused: false,
        hasPermanentDelegate: false,
        permanentDelegateAddress: null,
        hasTransferHook: false,
        rpcEndpointUsed: 'https://solana-rpc.publicnode.com',
        fetchedAtIso: new Date().toISOString(),
      };
      const ladder = [
        { notionalUsd: 25_000, effectiveImpactPct: 0.16 },
        { notionalUsd: 50_000, effectiveImpactPct: 0.71 },
      ];
      const split = optimizeAlmgrenChrissSplit({
        notionalUsd: 50_000,
        ladder,
        hourlyVolatilityPct: 1.0,
        cooldownMinutes: 2,
        solanaGasPerTxUsd: 0.001,
      });
      const wf = computeCashAndCarryWaterfall({
        mode: 'PERP_CASH_AND_CARRY',
        notionalUsd: 50_000,
        entryMidPriceUsd: 114.01,
        entryExecPriceUsd: 114.82,
        targetReferencePriceUsd: 114.72,
        offchainHalfSpreadBps: 2,
        perpTakerFeeBps: 4.5,
        solanaGasPerTxUsd: 0.001,
        tranchesCount: 1,
        horizonDays: 7,
        hourlyFundingRatePct: 0,
      });

      const checks = evaluateRiskGuardrails({
        token2022: dummyToken2022,
        selectedTranches: 1,
        selectedImpactPct: 0.71,
        optimalSplit: split,
        waterfall: wf,
        hedgeMode: 'PERP_CASH_AND_CARRY',
        selectedPerp: {
          contractKey: 'Hyperliquid:XYZ:ANT-USD',
          venue: 'Hyperliquid',
          symbol: 'XYZ:ANT-USD',
          lastPriceUsd: 114.72,
          indexPriceUsd: 114.2,
          basisPct: 0.62,
          bidAskSpreadBps: 0.88,
          fundingRateIntervalPct: 0,
          fundingIntervalsPerDay: 24,
          annualizedFundingPct: 0,
          openInterestUsd: 250_000,
          rwaId: 'anthropic',
          isLiquidEnough: true,
          takerFeeBps: 4.5,
        },
        blockedTraps: [],
        overrideRiskBlocks: false,
      });

      const netCheck = checks.find((c) => c.id === 'NET_EDGE_VIABILITY');
      expect(netCheck?.severity).toBe('BLOCK');
      expect(netCheck?.remediationAction).toBe('APPLY_OPTIMAL_SPLIT');
      expect(netCheck?.metricValue.startsWith('-$')).toBe(true);
    });

    it('formats negative and positive Risk Guardrail NET_EDGE_VIABILITY metrics strictly as +/-$X,XXX.XX (never $-XXXX.XX)', () => {
      const dummyToken2022: Token2022Telemetry = {
        mint: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
        decimals: 8,
        rawMultiplier: 1,
        newMultiplier: 1,
        newMultiplierEffectiveTimestamp: 0,
        activeMultiplier: 1,
        pendingSchedule: null,
        isPaused: false,
        hasPermanentDelegate: true,
        permanentDelegateAddress: 'Delegate111',
        hasTransferHook: false,
        rpcEndpointUsed: 'https://solana-rpc.publicnode.com',
        fetchedAtIso: new Date().toISOString(),
      };
      const ladder = [{ notionalUsd: 50_000, effectiveImpactPct: 0.79 }];
      const split = optimizeAlmgrenChrissSplit({
        notionalUsd: 50_000,
        ladder,
        hourlyVolatilityPct: 1.26,
        cooldownMinutes: 3,
        solanaGasPerTxUsd: 0.0004,
      });
      const negWf = computeCashAndCarryWaterfall({
        mode: 'PERP_CASH_AND_CARRY',
        notionalUsd: 50_000,
        entryMidPriceUsd: 115.73,
        entryExecPriceUsd: 116.65,
        targetReferencePriceUsd: 113.63,
        offchainHalfSpreadBps: 2,
        perpTakerFeeBps: 4.5,
        solanaGasPerTxUsd: 0.0004,
        tranchesCount: 1,
        horizonDays: 7,
        hourlyFundingRatePct: 0,
      });

      const blockedChecks = evaluateRiskGuardrails({
        token2022: dummyToken2022,
        selectedTranches: 1,
        selectedImpactPct: 0.79,
        optimalSplit: split,
        waterfall: negWf,
        hedgeMode: 'PERP_CASH_AND_CARRY',
        selectedPerp: null,
        blockedTraps: [],
        overrideRiskBlocks: false,
      });
      const blockedNet = blockedChecks.find((c) => c.id === 'NET_EDGE_VIABILITY');
      expect(blockedNet?.metricValue).toMatch(/^-\$1,\d{3}\.\d{2} \(-\d+\.\d bps\)$/);
      expect(blockedChecks.filter((c) => c.severity === 'PASS')).toHaveLength(2);
      expect(blockedChecks.filter((c) => c.severity === 'WARN')).toHaveLength(1);
      expect(blockedChecks.filter((c) => c.severity === 'BLOCK')).toHaveLength(2);

      const overriddenChecks = evaluateRiskGuardrails({
        token2022: dummyToken2022,
        selectedTranches: 1,
        selectedImpactPct: 0.79,
        optimalSplit: split,
        waterfall: negWf,
        hedgeMode: 'PERP_CASH_AND_CARRY',
        selectedPerp: null,
        blockedTraps: [],
        overrideRiskBlocks: true,
      });
      const warnNet = overriddenChecks.find((c) => c.id === 'NET_EDGE_VIABILITY');
      expect(warnNet?.severity).toBe('WARN');
      expect(warnNet?.metricValue).toMatch(/^-\$1,\d{3}\.\d{2} \(-\d+\.\d bps\)$/);
      expect(overriddenChecks.filter((c) => c.severity === 'PASS')).toHaveLength(2);
      expect(overriddenChecks.filter((c) => c.severity === 'WARN')).toHaveLength(3);
      expect(overriddenChecks.filter((c) => c.severity === 'BLOCK')).toHaveLength(0);
    });

    it('blocks SLIPPAGE_CLIFF_GUARD and NET_EDGE_VIABILITY during /api/depth loading or missing ladder even with 0.00% empty-ladder slippage or override enabled', () => {
      const dummyToken2022: Token2022Telemetry = {
        mint: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
        decimals: 8,
        rawMultiplier: 1,
        newMultiplier: 1,
        newMultiplierEffectiveTimestamp: 0,
        activeMultiplier: 1,
        pendingSchedule: null,
        isPaused: false,
        hasPermanentDelegate: false,
        permanentDelegateAddress: null,
        hasTransferHook: false,
        rpcEndpointUsed: 'https://solana-rpc.publicnode.com',
        fetchedAtIso: new Date().toISOString(),
      };
      const emptySplit = optimizeAlmgrenChrissSplit({
        notionalUsd: 50_000,
        ladder: [],
        hourlyVolatilityPct: 0.6,
        cooldownMinutes: 2,
        solanaGasPerTxUsd: 0.002,
      });
      // Empty ladder produces 0% slippage — risk gate MUST still block while depthLoading / !depthAvailable
      expect(emptySplit.singleClip.interpolatedSlippagePct).toBe(0);

      const zeroSlipWf = computeCashAndCarryWaterfall({
        mode: 'SPOT_PARITY_CONVERGENCE',
        notionalUsd: 50_000,
        entryMidPriceUsd: 114.0,
        entryExecPriceUsd: 114.0,
        targetReferencePriceUsd: 116.0,
        offchainHalfSpreadBps: 2,
        perpTakerFeeBps: 0,
        solanaGasPerTxUsd: 0.002,
        tranchesCount: 1,
        horizonDays: 7,
        hourlyFundingRatePct: 0,
      });

      const loadingChecks = evaluateRiskGuardrails({
        token2022: dummyToken2022,
        selectedTranches: 1,
        selectedImpactPct: 0,
        optimalSplit: emptySplit,
        waterfall: zeroSlipWf,
        hedgeMode: 'SPOT_PARITY_CONVERGENCE',
        selectedPerp: null,
        blockedTraps: [],
        overrideRiskBlocks: true,
        depthLoading: true,
        depthAvailable: false,
      });
      const cliffLoading = loadingChecks.find((c) => c.id === 'SLIPPAGE_CLIFF_GUARD');
      const netLoading = loadingChecks.find((c) => c.id === 'NET_EDGE_VIABILITY');
      expect(cliffLoading?.severity).toBe('BLOCK');
      expect(cliffLoading?.metricValue).toBe('Calculating...');
      expect(netLoading?.severity).toBe('BLOCK');
      expect(netLoading?.metricValue).toBe('Pending Depth...');

      const missingChecks = evaluateRiskGuardrails({
        token2022: dummyToken2022,
        selectedTranches: 1,
        selectedImpactPct: 0,
        optimalSplit: emptySplit,
        waterfall: zeroSlipWf,
        hedgeMode: 'SPOT_PARITY_CONVERGENCE',
        selectedPerp: null,
        blockedTraps: [],
        overrideRiskBlocks: true,
        depthLoading: false,
        depthAvailable: false,
      });
      expect(missingChecks.find((c) => c.id === 'SLIPPAGE_CLIFF_GUARD')?.severity).toBe('BLOCK');
      expect(missingChecks.find((c) => c.id === 'SLIPPAGE_CLIFF_GUARD')?.metricValue).toBe(
        'Quote Unavailable'
      );
    });
  });

  describe('formatSignedUsd, formatUnsignedUsd, formatDeductionUsd, formatSignedPct & formatSignedBps', () => {
    it('formats signed USD values with sign strictly preceding $ and thousand separators', () => {
      expect(formatSignedUsd(1205.84)).toBe('+$1,205.84');
      expect(formatSignedUsd(-1205.84)).toBe('-$1,205.84');
      expect(formatSignedUsd(-901.31)).toBe('-$901.31');
      expect(formatSignedUsd(-775.45)).toBe('-$775.45');
      expect(formatSignedUsd(1234567.891)).toBe('+$1,234,567.89');
      expect(formatSignedUsd(-0.0004, 4)).toBe('-$0.0004');
    });

    it('normalizes 0, -0, sub-cent noise, deduction costs, percentages, and non-finite inputs cleanly', () => {
      expect(formatSignedUsd(0)).toBe('+$0.00');
      expect(formatSignedUsd(-0)).toBe('+$0.00');
      expect(formatSignedUsd(-0.001)).toBe('+$0.00');
      expect(formatSignedUsd(-0.006)).toBe('-$0.01');
      expect(formatSignedUsd(Number.NaN)).toBe('+$0.00');
      expect(formatSignedUsd(Number.POSITIVE_INFINITY)).toBe('+$0.00');
      expect(formatUnsignedUsd(4250.5)).toBe('$4,250.50');
      expect(formatUnsignedUsd(Number.NaN)).toBe('$0.00');
      expect(formatDeductionUsd(0)).toBe('$0.00');
      expect(formatDeductionUsd(0.001)).toBe('$0.00');
      expect(formatDeductionUsd(1336.29)).toBe('-$1,336.29');
      expect(formatSignedPct(-0.002)).toBe('+0.00%');
      expect(formatSignedPct(-0.46)).toBe('-0.46%');
      expect(formatSignedPct(696.291)).toBe('+696.29%');
      expect(formatSignedBps(-0.2, 0)).toBe('+0 bps');
      expect(formatSignedBps(-241.24, 1)).toBe('-241.2 bps');
      expect(formatSignedBps(58.7, 0)).toBe('+59 bps');
      expect(formatCompactNotionalUsd(223_194_000)).toBe('$223.2M');
      expect(formatCompactNotionalUsd(98_400)).toBe('$98k');
    });
  });

  describe('formatJupiterRoutePlan (Parallel Split vs Multi-Hop & Diamond DAG Disambiguation)', () => {
    it('joins same-hop parallel splits with " + " and cross-token sequential hops with " → "', () => {
      const twoHopParallel = formatJupiterRoutePlan([
        { label: 'Scorch', percent: 45, inputMint: 'USDC', outputMint: 'WSOL' },
        { label: 'GoonFi V2', percent: 55, inputMint: 'USDC', outputMint: 'WSOL' },
        { label: 'Raydium CLMM', percent: 73, inputMint: 'WSOL', outputMint: 'ANTx' },
        { label: 'Whirlpool', percent: 27, inputMint: 'WSOL', outputMint: 'ANTx' },
      ]);

      expect(twoHopParallel.hopStages).toEqual([
        'GoonFi V2 (55%) + Scorch (45%)',
        'Raydium CLMM (73%) + Whirlpool (27%)',
      ]);
      expect(twoHopParallel.formattedRoute).toBe(
        'GoonFi V2 (55%) + Scorch (45%) → Raydium CLMM (73%) + Whirlpool (27%)'
      );
    });

    it('handles interleaved sub-route legs, single-hop splits, same-venue pool aggregation, and empty routes', () => {
      expect(formatJupiterRoutePlan([]).formattedRoute).toBe('Direct Pool');

      // Interleaved order from router still groups by (inputMint, outputMint) and chains sequentially
      const interleaved = formatJupiterRoutePlan([
        { label: 'Scorch', percent: 45, inputMint: 'USDC', outputMint: 'WSOL' },
        { label: 'Raydium CLMM', percent: 73, inputMint: 'WSOL', outputMint: 'ANTx' },
        { label: 'GoonFi V2', percent: 55, inputMint: 'USDC', outputMint: 'WSOL' },
        { label: 'Whirlpool', percent: 27, inputMint: 'WSOL', outputMint: 'ANTx' },
      ]);
      expect(interleaved.formattedRoute).toBe(
        'GoonFi V2 (55%) + Scorch (45%) → Raydium CLMM (73%) + Whirlpool (27%)'
      );

      // Two pools of the same DEX protocol on the same hop aggregate before rounding
      const sameProtocolPools = formatJupiterRoutePlan([
        { label: 'Meteora DLMM', percent: 33.4, inputMint: 'USDC', outputMint: 'ANTx' },
        { label: 'Meteora DLMM', percent: 33.4, inputMint: 'USDC', outputMint: 'ANTx' },
        { label: 'GoonFi V2', percent: 33.2, inputMint: 'USDC', outputMint: 'ANTx' },
      ]);
      expect(sameProtocolPools.formattedRoute).toBe(
        'Meteora DLMM (67%) + GoonFi V2 (33%)'
      );

      // Mixed-depth split: 60% direct USDC->ANTx in parallel with 40% 2-hop USDC->WSOL->ANTx
      const mixedDepth = formatJupiterRoutePlan([
        { label: 'GoonFi V2', percent: 60, inputMint: 'USDC', outputMint: 'ANTx' },
        { label: 'Raydium CLMM', percent: 40, inputMint: 'USDC', outputMint: 'WSOL' },
        { label: 'Whirlpool', percent: 100, inputMint: 'WSOL', outputMint: 'ANTx' },
      ]);
      expect(mixedDepth.formattedRoute).toBe(
        'GoonFi V2 (60%) + [Raydium CLMM (40%) → Whirlpool (100%)]'
      );
    });

    it('factors hop-2 branching, 3-hop diamond reconvergence DAGs, deterministic branch order, and 0% dust legs accurately', () => {
      // 1. Hop-2 branching after shared first hop: USDC -> WSOL (100%), then WSOL -> ANTx (60%) + WSOL -> USDT -> ANTx (40%)
      const hop2Branch = formatJupiterRoutePlan([
        { label: 'Scorch', percent: 100, inputMint: 'USDC', outputMint: 'WSOL' },
        { label: 'Raydium CLMM', percent: 60, inputMint: 'WSOL', outputMint: 'ANTx' },
        { label: 'Meteora DLMM', percent: 40, inputMint: 'WSOL', outputMint: 'USDT' },
        { label: 'Whirlpool', percent: 100, inputMint: 'USDT', outputMint: 'ANTx' },
      ]);
      expect(hop2Branch.hopStages).toEqual([
        'Scorch (100%)',
        '(Raydium CLMM (60%) + [Meteora DLMM (40%) → Whirlpool (100%)])',
      ]);
      expect(hop2Branch.formattedRoute).toBe(
        'Scorch (100%) → (Raydium CLMM (60%) + [Meteora DLMM (40%) → Whirlpool (100%)])'
      );

      // 2. 3-hop diamond convergence DAG: A -> B -> D -> E (60%) + A -> C -> D -> E (40%)
      const diamondDag = formatJupiterRoutePlan([
        { label: 'Scorch', percent: 60, inputMint: 'USDC', outputMint: 'WSOL' },
        { label: 'GoonFi V2', percent: 40, inputMint: 'USDC', outputMint: 'USDT' },
        { label: 'Raydium CLMM', percent: 100, inputMint: 'WSOL', outputMint: 'JITOSOL' },
        { label: 'Meteora DLMM', percent: 100, inputMint: 'USDT', outputMint: 'JITOSOL' },
        { label: 'Whirlpool', percent: 70, inputMint: 'JITOSOL', outputMint: 'ANTx' },
        { label: 'Orca', percent: 30, inputMint: 'JITOSOL', outputMint: 'ANTx' },
      ]);
      expect(diamondDag.hopStages).toEqual([
        '([Scorch (60%) → Raydium CLMM (100%)] + [GoonFi V2 (40%) → Meteora DLMM (100%)])',
        'Whirlpool (70%) + Orca (30%)',
      ]);
      expect(diamondDag.formattedRoute).toBe(
        '([Scorch (60%) → Raydium CLMM (100%)] + [GoonFi V2 (40%) → Meteora DLMM (100%)]) → Whirlpool (70%) + Orca (30%)'
      );

      // 3. Deterministic branch ordering regardless of router JSON array order + ignores 0% dust leg
      const reversedWithDust = formatJupiterRoutePlan([
        { label: 'Scorch', percent: 38, inputMint: 'USDC', outputMint: 'ANTx' },
        { label: 'DustPool', percent: 0, inputMint: 'USDC', outputMint: 'ANTx' },
        { label: 'GoonFi V2', percent: 62, inputMint: 'USDC', outputMint: 'WSOL' },
        { label: 'Whirlpool', percent: 24, inputMint: 'WSOL', outputMint: 'ANTx' },
        { label: 'Raydium CLMM', percent: 76, inputMint: 'WSOL', outputMint: 'ANTx' },
      ]);
      expect(reversedWithDust.formattedRoute).toBe(
        '[GoonFi V2 (62%) → Raydium CLMM (76%) + Whirlpool (24%)] + Scorch (38%)'
      );
    });
  });
});

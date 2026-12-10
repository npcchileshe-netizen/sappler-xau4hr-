import type { CandleStick, MarketProviderName, TimeframeCode } from '../../types/argon';
import { calculateWilderAtrSeries, partitionCandlesByCompletion } from './indicatorCore';
import {
  resolveInstrumentPrecision,
  resolveLiquidityParameters,
} from './instrumentPrecision';
import {
  computeCausalLiquidityThresholds,
  DEFAULT_LIQUIDITY_PARAMS,
  hasInterveningClosedBreakout,
  type CausalLiquidityThresholds,
  type ClusterablePoolView,
} from './liquidityStateMachine';
import type {
  ConfirmedSwingPivot,
  ContributingSwingRef,
  InstrumentPrecisionConfig,
  LiquidityClusteringStats,
  LiquidityLifecycleStatus,
  LiquidityParameters,
  LiquiditySide,
  RejectedAdjacentSwingReason,
  RejectedAdjacentSwingRecord,
} from './types';

export type {
  LiquidityClusteringStats,
  RejectedAdjacentSwingReason,
  RejectedAdjacentSwingRecord,
};

export interface LiquidityClusteringConfig {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly displayDecimalPlaces?: number;
  readonly providerTickSize?: number | null;
  readonly providerPipSize?: number | null;
  readonly params?: Partial<LiquidityParameters>;
  /**
   * Maximum total cluster price spread (`maxPrice - minPrice`) expressed as a multiple of
   * the current causal `eqTolerance`. Prevents gradual drift chaining across distant levels.
   * Defaults to `2.0`.
   */
  readonly maxClusterSpanToleranceMult?: number;
  /**
   * When true (default), immediately adjacent candles (`barGap <= 1`) on the same swing side
   * are strictly rejected as independent liquidity sources even if their prices differ.
   */
  readonly rejectImmediatelyAdjacentSameSide?: boolean;
}

export type ClusterDecisionOutcome =
  | 'MERGE_EQ_CLUSTER'
  | 'ADJACENT_CANDLE_REJECTED'
  | 'CREATE_NEW_POOL';

export type ClusterDecisionReason =
  | 'ATR_TOLERANCE_CLUSTER_MATCH'
  | 'ADJACENT_CANDLE_BAR_GAP'
  | 'IMMEDIATELY_ADJACENT_SAME_SIDE_CANDLE'
  | 'DUPLICATE_PIVOT_ID'
  | 'NO_MATCHING_INTACT_POOL';

export type ClusterSkipReason =
  | 'NON_INTACT_STATUS'
  | 'OUTSIDE_EQ_TOLERANCE'
  | 'ADJACENT_BAR_GAP'
  | 'INTERVENING_CLOSED_BREAKOUT'
  | 'CLUSTER_SPAN_EXCEEDED'
  | 'DUPLICATE_PIVOT_ID';

export interface ClusterCandidateDiagnostic {
  readonly poolId: string;
  readonly reason: ClusterSkipReason;
  readonly priceDiff: number;
  readonly barGap: number | null;
}

export interface LiquidityClusterDecision<T extends ClusterablePoolView> {
  readonly outcome: ClusterDecisionOutcome;
  readonly reason: ClusterDecisionReason;
  readonly matchedPool: T | null;
  readonly eqToleranceUsed: number;
  readonly breakoutBufferUsed: number;
  readonly priceDiff: number | null;
  readonly barGap: number | null;
  readonly diagnostics: ReadonlyArray<ClusterCandidateDiagnostic>;
}

export interface EvaluateClusterCandidateInput<T extends ClusterablePoolView> {
  readonly swing: ConfirmedSwingPivot;
  readonly side: LiquiditySide;
  readonly existingPools: ReadonlyArray<T>;
  readonly confirmedCandles: ReadonlyArray<CandleStick>;
  readonly barAtr: number;
  readonly referencePrice: number;
}

export interface LiquidityClusterRecord {
  readonly id: string;
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly side: LiquiditySide;
  readonly kind: 'BSL' | 'SSL' | 'EQH' | 'EQL';
  readonly price: number;
  readonly anchorPrice: number;
  readonly minPrice: number;
  readonly maxPrice: number;
  readonly priceSpread: number;
  readonly toleranceUsed: number;
  readonly status: LiquidityLifecycleStatus;
  readonly originatingSwings: ReadonlyArray<ContributingSwingRef>;
  readonly createdAtIndex: number;
  readonly createdAtUtc: string;
  readonly lastUpdatedIndex: number;
  readonly lastUpdatedUtc: string;
  readonly availableAtGenerationTime: true;
}

export interface LiquidityClusteringBatchInput {
  readonly swings: ReadonlyArray<ConfirmedSwingPivot>;
  readonly candles: ReadonlyArray<CandleStick>;
  readonly provider?: MarketProviderName;
  readonly atrPeriod?: number;
}

export interface LiquidityClusteringBatchResult {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly precisionConfig: InstrumentPrecisionConfig;
  readonly parameters: LiquidityParameters;
  readonly confirmedCandleCount: number;
  readonly unconfirmedCandleCount: number;
  readonly lastAtrUsed: number | null;
  readonly lastEqToleranceUsed: number | null;
  readonly clusters: ReadonlyArray<LiquidityClusterRecord>;
  readonly eqhClusters: ReadonlyArray<LiquidityClusterRecord>;
  readonly eqlClusters: ReadonlyArray<LiquidityClusterRecord>;
  readonly singleSwingPools: ReadonlyArray<LiquidityClusterRecord>;
  readonly rejectedAdjacentSwings: ReadonlyArray<RejectedAdjacentSwingRecord>;
  readonly clusteringStats: LiquidityClusteringStats;
}

interface MutableClusterState {
  id: string;
  symbol: string;
  timeframe: TimeframeCode;
  side: LiquiditySide;
  kind: 'BSL' | 'SSL' | 'EQH' | 'EQL';
  price: number;
  minPrice: number;
  maxPrice: number;
  toleranceUsed: number;
  status: LiquidityLifecycleStatus;
  originatingSwings: ContributingSwingRef[];
  createdAtIndex: number;
  createdAtUtc: string;
  lastUpdatedIndex: number;
  lastUpdatedUtc: string;
}

function roundToPrecision(val: number, decimalPlaces: number): number {
  const factor = Math.pow(10, Math.max(0, Math.min(8, decimalPlaces)));
  return Math.round(val * factor) / factor;
}

function toUtcString(c: CandleStick): string {
  if (c.datetimeUtc && c.datetimeUtc.trim().length > 0) return c.datetimeUtc;
  return new Date(c.timestamp).toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * Strictly causal ATR-adjusted liquidity clustering engine for EQH / EQL identification.
 *
 * Guarantees:
 * - Zero look-ahead: tolerances at bar `t` derive strictly from causal Wilder ATR up to bar `t`,
 *   verified instrument tick size, and configurable instrument/timeframe percentage caps.
 * - Adjacent-candle rejection: immediately adjacent candles (`barGap <= 1`) are NEVER accepted as
 *   independent liquidity sources, and nearby same-side swings with `barGap < minSwingBarGap`
 *   (minimum 2, default 3) are rejected from forming EQH/EQL clusters or spawning duplicate markers.
 * - Structural integrity: pairs separated by an intervening closed-candle breakout beyond the
 *   cluster boundary or exceeding `maxClusterSpanToleranceMult * eqTolerance` are never merged.
 * - Lifecycle integrity: only intact (`ACTIVE` or `TESTED`) pools can accept additional swings.
 */
export class LiquidityClusteringEngine {
  public readonly symbol: string;
  public readonly timeframe: TimeframeCode;
  public readonly precisionConfig: InstrumentPrecisionConfig;
  public readonly parameters: LiquidityParameters;
  public readonly tickSize: number;
  public readonly displayDecimalPlaces: number;
  public readonly maxClusterSpanToleranceMult: number;
  public readonly rejectImmediatelyAdjacentSameSide: boolean;
  public readonly effectiveMinSwingBarGap: number;

  constructor(config: LiquidityClusteringConfig) {
    this.symbol = config.symbol.trim().toUpperCase();
    this.timeframe = config.timeframe;
    this.precisionConfig = resolveInstrumentPrecision({
      symbol: this.symbol,
      displayDecimalPlaces: config.displayDecimalPlaces,
      providerTickSize: config.providerTickSize,
      providerPipSize: config.providerPipSize,
    });
    this.parameters = resolveLiquidityParameters(
      this.symbol,
      this.timeframe,
      DEFAULT_LIQUIDITY_PARAMS,
      config.params
    );
    this.tickSize = this.precisionConfig.tickSize;
    this.displayDecimalPlaces = this.precisionConfig.displayDecimalPlaces;
    this.maxClusterSpanToleranceMult =
      typeof config.maxClusterSpanToleranceMult === 'number' &&
      Number.isFinite(config.maxClusterSpanToleranceMult) &&
      config.maxClusterSpanToleranceMult >= 1
        ? config.maxClusterSpanToleranceMult
        : 2.0;
    this.rejectImmediatelyAdjacentSameSide = config.rejectImmediatelyAdjacentSameSide ?? true;
    // Hard floor of 3 bars enforces >= 3 bars separation for EQH/EQL clustering while barGap <= 1 is unconditionally rejected
    this.effectiveMinSwingBarGap = Math.max(3, Math.floor(this.parameters.minSwingBarGap));
  }

  /**
   * Computes causal ATR-adjusted and instrument-tick-aware tolerances at bar `t`.
   */
  public computeThresholds(params: {
    readonly barAtr: number;
    readonly referencePrice: number;
  }): CausalLiquidityThresholds {
    return computeCausalLiquidityThresholds({
      barAtr: params.barAtr,
      referencePrice: params.referencePrice,
      tickSize: this.tickSize,
      liqParams: this.parameters,
    });
  }

  /**
   * Evaluates a single newly confirmed swing pivot against existing pools at confirmation bar `t`.
   * Pure and strictly causal — never inspects candles beyond `swing.candleIndex` / `t`.
   */
  public evaluateCandidate<T extends ClusterablePoolView>(
    input: EvaluateClusterCandidateInput<T>
  ): LiquidityClusterDecision<T> {
    const { swing, side, existingPools, confirmedCandles, barAtr, referencePrice } = input;
    const thresholds = this.computeThresholds({ barAtr, referencePrice });
    const { eqTolerance, breakoutBuffer } = thresholds;
    const maxClusterSpan = eqTolerance * this.maxClusterSpanToleranceMult;

    const diagnostics: ClusterCandidateDiagnostic[] = [];
    let bestMatch: T | null = null;
    let bestDiff = Infinity;
    let bestGap: number | null = null;
    let bestLastSwingIndex = -1;

    let adjacentOverlap: T | null = null;
    let adjacentOverlapGap: number | null = null;
    let adjacentOverlapDiff: number | null = null;

    let immediatelyAdjacentPool: T | null = null;
    let immediatelyAdjacentGap: number | null = null;
    let immediatelyAdjacentDiff: number | null = null;

    let duplicatePool: T | null = null;

    for (const existing of existingPools) {
      if (existing.side !== side) continue;
      if (existing.originatingSwings.length === 0) continue;

      const priceDiff = Math.abs(swing.price - existing.price);

      // Unconditional duplicate pivot ID guard across ALL pool statuses
      if (existing.originatingSwings.some((s) => s.pivotId === swing.id)) {
        duplicatePool = existing;
        diagnostics.push(
          Object.freeze({
            poolId: existing.id,
            reason: 'DUPLICATE_PIVOT_ID',
            priceDiff,
            barGap: 0,
          })
        );
        break;
      }

      // Compute minimum bar separation against ALL contributing swings in the pool
      let minGapToPool = Infinity;
      let existingMinPrice = Infinity;
      let existingMaxPrice = -Infinity;
      let latestSwing = existing.originatingSwings[0];

      for (const s of existing.originatingSwings) {
        const gap = Math.abs(swing.candleIndex - s.candleIndex);
        if (gap < minGapToPool) minGapToPool = gap;
        if (s.price < existingMinPrice) existingMinPrice = s.price;
        if (s.price > existingMaxPrice) existingMaxPrice = s.price;
        if (s.candleIndex >= latestSwing.candleIndex) {
          latestSwing = s;
        }
      }

      // Unconditionally reject immediately adjacent candles (`barGap <= 1`) on the same side across ALL pool statuses
      if (this.rejectImmediatelyAdjacentSameSide && minGapToPool <= 1) {
        if (
          !immediatelyAdjacentPool ||
          minGapToPool < (immediatelyAdjacentGap ?? Infinity) ||
          (minGapToPool === immediatelyAdjacentGap &&
            priceDiff < (immediatelyAdjacentDiff ?? Infinity))
        ) {
          immediatelyAdjacentPool = existing;
          immediatelyAdjacentGap = minGapToPool;
          immediatelyAdjacentDiff = priceDiff;
        }
        diagnostics.push(
          Object.freeze({
            poolId: existing.id,
            reason: 'ADJACENT_BAR_GAP',
            priceDiff,
            barGap: minGapToPool,
          })
        );
        continue;
      }

      if (existing.status !== 'ACTIVE' && existing.status !== 'TESTED') {
        diagnostics.push(
          Object.freeze({
            poolId: existing.id,
            reason: 'NON_INTACT_STATUS',
            priceDiff,
            barGap: minGapToPool,
          })
        );
        continue;
      }

      if (priceDiff > eqTolerance) {
        diagnostics.push(
          Object.freeze({
            poolId: existing.id,
            reason: 'OUTSIDE_EQ_TOLERANCE',
            priceDiff,
            barGap: minGapToPool,
          })
        );
        continue;
      }

      // Within ATR-adjusted tolerance, enforce minimum swing bar gap (`effectiveMinSwingBarGap >= 3`)
      if (minGapToPool < this.effectiveMinSwingBarGap) {
        if (!adjacentOverlap || priceDiff < (adjacentOverlapDiff ?? Infinity)) {
          adjacentOverlap = existing;
          adjacentOverlapGap = minGapToPool;
          adjacentOverlapDiff = priceDiff;
        }
        diagnostics.push(
          Object.freeze({
            poolId: existing.id,
            reason: 'ADJACENT_BAR_GAP',
            priceDiff,
            barGap: minGapToPool,
          })
        );
        continue;
      }

      // Guard against runaway cluster drift chaining across sequential merges
      const candidateSpread =
        Math.max(existingMaxPrice, swing.price) - Math.min(existingMinPrice, swing.price);
      if (candidateSpread > maxClusterSpan) {
        diagnostics.push(
          Object.freeze({
            poolId: existing.id,
            reason: 'CLUSTER_SPAN_EXCEEDED',
            priceDiff,
            barGap: minGapToPool,
          })
        );
        continue;
      }

      const startIdx = Math.min(latestSwing.candleIndex, swing.candleIndex);
      const endIdx = Math.min(
        Math.max(latestSwing.candleIndex, swing.candleIndex),
        confirmedCandles.length - 1
      );
      const boundaryPrice =
        side === 'BSL'
          ? Math.max(existing.price, swing.price)
          : Math.min(existing.price, swing.price);

      if (
        hasInterveningClosedBreakout(
          confirmedCandles,
          startIdx,
          endIdx,
          side,
          boundaryPrice,
          breakoutBuffer
        )
      ) {
        diagnostics.push(
          Object.freeze({
            poolId: existing.id,
            reason: 'INTERVENING_CLOSED_BREAKOUT',
            priceDiff,
            barGap: minGapToPool,
          })
        );
        continue;
      }

      const isBetter =
        priceDiff < bestDiff ||
        (priceDiff === bestDiff && latestSwing.candleIndex > bestLastSwingIndex);
      if (isBetter) {
        bestDiff = priceDiff;
        bestMatch = existing;
        bestGap = minGapToPool;
        bestLastSwingIndex = latestSwing.candleIndex;
      }
    }

    if (duplicatePool) {
      return Object.freeze({
        outcome: 'ADJACENT_CANDLE_REJECTED',
        reason: 'DUPLICATE_PIVOT_ID',
        matchedPool: duplicatePool,
        eqToleranceUsed: eqTolerance,
        breakoutBufferUsed: breakoutBuffer,
        priceDiff: Math.abs(swing.price - duplicatePool.price),
        barGap: 0,
        diagnostics: Object.freeze(diagnostics),
      });
    }

    if (immediatelyAdjacentPool) {
      return Object.freeze({
        outcome: 'ADJACENT_CANDLE_REJECTED',
        reason: 'IMMEDIATELY_ADJACENT_SAME_SIDE_CANDLE',
        matchedPool: immediatelyAdjacentPool,
        eqToleranceUsed: eqTolerance,
        breakoutBufferUsed: breakoutBuffer,
        priceDiff: immediatelyAdjacentDiff,
        barGap: immediatelyAdjacentGap,
        diagnostics: Object.freeze(diagnostics),
      });
    }

    if (bestMatch) {
      return Object.freeze({
        outcome: 'MERGE_EQ_CLUSTER',
        reason: 'ATR_TOLERANCE_CLUSTER_MATCH',
        matchedPool: bestMatch,
        eqToleranceUsed: eqTolerance,
        breakoutBufferUsed: breakoutBuffer,
        priceDiff: bestDiff,
        barGap: bestGap,
        diagnostics: Object.freeze(diagnostics),
      });
    }

    if (adjacentOverlap) {
      return Object.freeze({
        outcome: 'ADJACENT_CANDLE_REJECTED',
        reason: 'ADJACENT_CANDLE_BAR_GAP',
        matchedPool: adjacentOverlap,
        eqToleranceUsed: eqTolerance,
        breakoutBufferUsed: breakoutBuffer,
        priceDiff: adjacentOverlapDiff,
        barGap: adjacentOverlapGap,
        diagnostics: Object.freeze(diagnostics),
      });
    }

    return Object.freeze({
      outcome: 'CREATE_NEW_POOL',
      reason: 'NO_MATCHING_INTACT_POOL',
      matchedPool: null,
      eqToleranceUsed: eqTolerance,
      breakoutBufferUsed: breakoutBuffer,
      priceDiff: null,
      barGap: null,
      diagnostics: Object.freeze(diagnostics),
    });
  }

  /**
   * Standalone strictly causal chronological clustering processor.
   * Walks completed candles bar-by-bar using causal Wilder ATR up to bar `t`,
   * introduces each confirmed swing strictly at `confirmedAtIndex === t`,
   * marks decisively broken pools as `CONSUMED` before evaluating new swings,
   * and returns immutable EQH/EQL clusters plus rejected adjacent-candle records.
   */
  public clusterSwings(input: LiquidityClusteringBatchInput): LiquidityClusteringBatchResult {
    const atrPeriod = Math.max(2, Math.floor(input.atrPeriod ?? 14));
    const { confirmedCandles, unconfirmedCandles, providerValid } =
      partitionCandlesByCompletion(input.candles, input.provider);

    if (!providerValid || confirmedCandles.length === 0) {
      return Object.freeze({
        symbol: this.symbol,
        timeframe: this.timeframe,
        precisionConfig: this.precisionConfig,
        parameters: this.parameters,
        confirmedCandleCount: confirmedCandles.length,
        unconfirmedCandleCount: unconfirmedCandles.length,
        lastAtrUsed: null,
        lastEqToleranceUsed: null,
        clusters: Object.freeze([]),
        eqhClusters: Object.freeze([]),
        eqlClusters: Object.freeze([]),
        singleSwingPools: Object.freeze([]),
        rejectedAdjacentSwings: Object.freeze([]),
        clusteringStats: Object.freeze({
          totalSwingsEvaluated: 0,
          mergedIntoEqCount: 0,
          newPoolsCreatedCount: 0,
          rejectedAdjacentCount: 0,
          eqhClusterCount: 0,
          eqlClusterCount: 0,
        }),
      });
    }

    const swingsByConfirmBar = new Map<number, ConfirmedSwingPivot[]>();
    for (const sw of input.swings) {
      if (!Number.isFinite(sw.price)) continue;
      if (sw.confirmedAtIndex < sw.candleIndex) continue;
      if (sw.confirmedAtIndex < 0 || sw.confirmedAtIndex >= confirmedCandles.length) continue;
      const list = swingsByConfirmBar.get(sw.confirmedAtIndex) ?? [];
      list.push(sw);
      swingsByConfirmBar.set(sw.confirmedAtIndex, list);
    }

    const atrCalc = calculateWilderAtrSeries(confirmedCandles, atrPeriod);
    const mutableClusters: MutableClusterState[] = [];
    const rejectedAdjacentSwings: RejectedAdjacentSwingRecord[] = [];
    const dp = this.displayDecimalPlaces;

    let totalSwingsEvaluated = 0;
    let mergedIntoEqCount = 0;
    let newPoolsCreatedCount = 0;
    let runningTrSum = 0;
    let lastAtrUsed: number | null = null;
    let lastEqTolUsed: number | null = null;

    for (let t = 0; t < confirmedCandles.length; t++) {
      const bar = confirmedCandles[t];
      const barUtc = toUtcString(bar);
      runningTrSum += atrCalc.trueRanges[t] ?? Math.max(this.tickSize, bar.high - bar.low);
      const causalMeanTr = runningTrSum / (t + 1);
      const barAtr =
        atrCalc.atrSeries[t] !== null && Number.isFinite(atrCalc.atrSeries[t])
          ? (atrCalc.atrSeries[t] as number)
          : Math.max(this.tickSize, causalMeanTr);

      const thresholds = this.computeThresholds({
        barAtr,
        referencePrice: bar.close,
      });

      lastAtrUsed = barAtr;
      lastEqTolUsed = thresholds.eqTolerance;

      // Causally mark intact clusters as CONSUMED if bar `t` closes decisively beyond them
      for (const cluster of mutableClusters) {
        if (cluster.status !== 'ACTIVE' && cluster.status !== 'TESTED') continue;
        const broke =
          cluster.side === 'BSL'
            ? bar.close > cluster.price + thresholds.breakoutBuffer
            : bar.close < cluster.price - thresholds.breakoutBuffer;
        if (broke) {
          cluster.status = 'CONSUMED';
          cluster.lastUpdatedIndex = t;
          cluster.lastUpdatedUtc = barUtc;
        }
      }

      // Introduce confirmed swings strictly at their confirmation bar `t` in deterministic order
      const newlyConfirmed = swingsByConfirmBar.get(t);
      if (!newlyConfirmed || newlyConfirmed.length === 0) continue;

      const orderedConfirmed = [...newlyConfirmed].sort(
        (a, b) => a.candleIndex - b.candleIndex || a.id.localeCompare(b.id)
      );

      for (const sw of orderedConfirmed) {
        totalSwingsEvaluated += 1;
        const side: LiquiditySide = sw.side === 'HIGH' ? 'BSL' : 'SSL';
        const swingRef: ContributingSwingRef = Object.freeze({
          pivotId: sw.id,
          price: sw.price,
          candleIndex: sw.candleIndex,
          confirmedAtIndex: sw.confirmedAtIndex,
          timestamp: sw.timestamp,
          datetimeUtc: sw.datetimeUtc,
        });

        const decision = this.evaluateCandidate({
          swing: sw,
          side,
          existingPools: mutableClusters,
          confirmedCandles,
          barAtr,
          referencePrice: bar.close,
        });

        if (decision.outcome === 'MERGE_EQ_CLUSTER' && decision.matchedPool) {
          mergedIntoEqCount += 1;
          const matched = decision.matchedPool;
          matched.originatingSwings.push(swingRef);
          matched.kind = side === 'BSL' ? 'EQH' : 'EQL';
          matched.price =
            side === 'BSL'
              ? Math.max(matched.price, sw.price)
              : Math.min(matched.price, sw.price);
          matched.minPrice = Math.min(matched.minPrice, sw.price);
          matched.maxPrice = Math.max(matched.maxPrice, sw.price);
          matched.toleranceUsed = roundToPrecision(decision.eqToleranceUsed, dp + 2);
          matched.lastUpdatedIndex = t;
          matched.lastUpdatedUtc = barUtc;
        } else if (decision.outcome === 'ADJACENT_CANDLE_REJECTED' && decision.matchedPool) {
          const rejectReason: RejectedAdjacentSwingReason =
            decision.reason === 'DUPLICATE_PIVOT_ID' ||
            decision.reason === 'IMMEDIATELY_ADJACENT_SAME_SIDE_CANDLE'
              ? decision.reason
              : 'ADJACENT_CANDLE_BAR_GAP';
          rejectedAdjacentSwings.push(
            Object.freeze({
              pivotId: sw.id,
              side,
              price: sw.price,
              candleIndex: sw.candleIndex,
              confirmedAtIndex: sw.confirmedAtIndex,
              matchedPoolId: decision.matchedPool.id,
              barGap: decision.barGap ?? 0,
              priceDiff: roundToPrecision(decision.priceDiff ?? 0, dp + 2),
              reason: rejectReason,
            })
          );
        } else {
          newPoolsCreatedCount += 1;
          mutableClusters.push({
            id: `liq_${side}_${this.timeframe}_${sw.id}`,
            symbol: this.symbol,
            timeframe: this.timeframe,
            side,
            kind: side,
            price: sw.price,
            minPrice: sw.price,
            maxPrice: sw.price,
            toleranceUsed: roundToPrecision(decision.eqToleranceUsed, dp + 2),
            status: 'ACTIVE',
            originatingSwings: [swingRef],
            createdAtIndex: t,
            createdAtUtc: barUtc,
            lastUpdatedIndex: t,
            lastUpdatedUtc: barUtc,
          });
        }
      }
    }

    const frozenClusters: LiquidityClusterRecord[] = mutableClusters.map((c) => {
      const meanPrice =
        c.originatingSwings.reduce((acc, s) => acc + s.price, 0) /
        Math.max(1, c.originatingSwings.length);
      return Object.freeze({
        id: c.id,
        symbol: c.symbol,
        timeframe: c.timeframe,
        side: c.side,
        kind: c.kind,
        price: c.price,
        anchorPrice: roundToPrecision(meanPrice, dp + 2),
        minPrice: c.minPrice,
        maxPrice: c.maxPrice,
        priceSpread: roundToPrecision(c.maxPrice - c.minPrice, dp + 2),
        toleranceUsed: c.toleranceUsed,
        status: c.status,
        originatingSwings: Object.freeze([...c.originatingSwings]),
        createdAtIndex: c.createdAtIndex,
        createdAtUtc: c.createdAtUtc,
        lastUpdatedIndex: c.lastUpdatedIndex,
        lastUpdatedUtc: c.lastUpdatedUtc,
        availableAtGenerationTime: true as const,
      });
    });

    const eqhClusters = frozenClusters.filter((c) => c.kind === 'EQH');
    const eqlClusters = frozenClusters.filter((c) => c.kind === 'EQL');
    const singleSwingPools = frozenClusters.filter((c) => c.kind === 'BSL' || c.kind === 'SSL');

    return Object.freeze({
      symbol: this.symbol,
      timeframe: this.timeframe,
      precisionConfig: this.precisionConfig,
      parameters: this.parameters,
      confirmedCandleCount: confirmedCandles.length,
      unconfirmedCandleCount: unconfirmedCandles.length,
      lastAtrUsed: lastAtrUsed !== null ? roundToPrecision(lastAtrUsed, dp + 2) : null,
      lastEqToleranceUsed:
        lastEqTolUsed !== null ? roundToPrecision(lastEqTolUsed, dp + 2) : null,
      clusters: Object.freeze(frozenClusters),
      eqhClusters: Object.freeze(eqhClusters),
      eqlClusters: Object.freeze(eqlClusters),
      singleSwingPools: Object.freeze(singleSwingPools),
      rejectedAdjacentSwings: Object.freeze(rejectedAdjacentSwings),
      clusteringStats: Object.freeze({
        totalSwingsEvaluated,
        mergedIntoEqCount,
        newPoolsCreatedCount,
        rejectedAdjacentCount: rejectedAdjacentSwings.length,
        eqhClusterCount: eqhClusters.length,
        eqlClusterCount: eqlClusters.length,
      }),
    });
  }
}

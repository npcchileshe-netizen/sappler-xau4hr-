import type { CandleStick, MarketProviderName, TimeframeCode } from '../../types/argon';
import { calculateWilderAtrSeries, partitionCandlesByCompletion } from './indicatorCore';
import {
  resolveInstrumentPrecision,
  resolveLiquidityParameters,
} from './instrumentPrecision';
import {
  LiquidityClusteringEngine,
  type ClusterCandidateDiagnostic,
  type ClusterDecisionOutcome,
  type ClusterDecisionReason,
  type ClusterSkipReason,
  type EvaluateClusterCandidateInput,
  type LiquidityClusterDecision,
  type LiquidityClusteringBatchInput,
  type LiquidityClusteringBatchResult,
  type LiquidityClusteringConfig,
  type LiquidityClusterRecord,
  type RejectedAdjacentSwingRecord,
} from './liquidityClusteringEngine';
import {
  computeCausalLiquidityThresholds,
  DEFAULT_LIQUIDITY_PARAMS,
  evaluateClosedBarTransition,
  evaluateUnconfirmedBarTransition,
  findAtrAdjustedClusterMatch,
  isValidLiquidityTransition,
  LIQUIDITY_STATE_TRANSITIONS,
  LIQUIDITY_TERMINAL_STATES,
} from './liquidityStateMachine';
import { analyzeMarketStructure } from './marketStructureEngine';
import {
  ANALYTICAL_PARAMETER_VERSION,
  type ConfirmedSwingPivot,
  type ContributingSwingRef,
  type EvidenceItem,
  type LiquidityAnalysis,
  type LiquidityClusteringStats,
  type LiquidityHorizonTier,
  type LiquidityKind,
  type LiquidityLifecycleStatus,
  type LiquidityParameters,
  type LiquidityPool,
  type LiquiditySide,
  type LiquidityStateTransition,
  type LiquiditySweepEvent,
  type PeriodReferenceLevels,
  type RejectedAdjacentSwingReason,
  type SessionReferenceLevel,
  type TimeframeLiquiditySnapshot,
  type TradingSessionName,
} from './types';

export {
  computeCausalLiquidityThresholds,
  DEFAULT_LIQUIDITY_PARAMS,
  evaluateClosedBarTransition,
  evaluateUnconfirmedBarTransition,
  findAtrAdjustedClusterMatch,
  isValidLiquidityTransition,
  LIQUIDITY_STATE_TRANSITIONS,
  LIQUIDITY_TERMINAL_STATES,
  LiquidityClusteringEngine,
  type ClusterCandidateDiagnostic,
  type ClusterDecisionOutcome,
  type ClusterDecisionReason,
  type ClusterSkipReason,
  type EvaluateClusterCandidateInput,
  type LiquidityClusterDecision,
  type LiquidityClusteringBatchInput,
  type LiquidityClusteringBatchResult,
  type LiquidityClusteringConfig,
  type LiquidityClusterRecord,
  type RejectedAdjacentSwingRecord,
};

export const SPOT_OTC_LIQUIDITY_DISCLAIMER =
  'Inferred Potential Stop-Liquidity (Spot OTC): Spot XAU/USD and OTC FX have no centralized exchange order book. BSL, SSL, EQH, and EQL represent structural areas where stop orders commonly cluster — not verified institutional resting orders. A confirmed liquidity sweep is a structural observation, not an automatic trade entry signal.';

export const SWEEP_NOT_ENTRY_DISCLAIMER =
  'A confirmed liquidity sweep is NOT automatically a trade entry signal; require structural alignment, invalidation discipline, and risk validation.';

const SESSION_DST_DISCLAIMER =
  'Fixed UTC session windows do not automatically shift for UK (BST/GMT) or US (EDT/EST) Daylight Saving Time transitions and are therefore not permanently identical to local exchange hours.';

interface SessionSpec {
  readonly session: TradingSessionName;
  readonly startHourUtc: number;
  readonly endHourUtc: number;
  readonly utcWindowLabel: string;
  readonly overlapNote: string;
}

const UTC_SESSION_SPECS: ReadonlyArray<SessionSpec> = [
  {
    session: 'ASIA',
    startHourUtc: 0,
    endHourUtc: 8,
    utcWindowLabel: '00:00–08:00 UTC',
    overlapNote: 'Overlaps London open window during 07:00–08:00 UTC.',
  },
  {
    session: 'LONDON',
    startHourUtc: 7,
    endHourUtc: 16,
    utcWindowLabel: '07:00–16:00 UTC',
    overlapNote: 'Overlaps Asia close (07:00–08:00 UTC) and New York open (12:00–16:00 UTC).',
  },
  {
    session: 'NEW_YORK',
    startHourUtc: 12,
    endHourUtc: 21,
    utcWindowLabel: '12:00–21:00 UTC',
    overlapNote: 'Overlaps London afternoon session during 12:00–16:00 UTC.',
  },
];

function toUtcString(c: CandleStick): string {
  if (c.datetimeUtc && c.datetimeUtc.trim().length > 0) return c.datetimeUtc;
  return new Date(c.timestamp).toISOString().replace('T', ' ').slice(0, 19);
}

function toUtcDateKey(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

function toIsoWeekKey(timestampMs: number): string {
  const d = new Date(timestampMs);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function getLiquidityHorizonTier(tf: TimeframeCode): LiquidityHorizonTier {
  if (tf === 'W1' || tf === 'D1' || tf === 'H4') return 'HTF';
  if (tf === 'H1' || tf === 'M30') return 'ITF';
  return 'LTF';
}

function roundToPrecision(val: number, decimalPlaces: number): number {
  const factor = Math.pow(10, Math.max(0, Math.min(8, decimalPlaces)));
  return Math.round(val * factor) / factor;
}

interface MutablePoolState {
  id: string;
  symbol: string;
  timeframe: TimeframeCode;
  horizonTier: LiquidityHorizonTier;
  provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  side: LiquiditySide;
  kind: LiquidityKind;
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
  lastTouchBarIndex: number;
  touchCount: number;
  transitions: LiquidityStateTransition[];
  explanation: string;
  // Unresolved BREAK_CANDIDATE tracking (marginal closed candle beyond pool below decisive breakout buffer)
  breakCandidateBar: CandleStick | null;
  breakCandidateIndex: number | null;
  breakCandidateAtr: number;
  breakCandidateExtreme: number | null;
}

function formatPriceLabel(price: number, dp: number): string {
  return Number.isFinite(price) ? price.toFixed(Math.max(0, Math.min(6, dp))) : '—';
}

function buildPoolExplanation(pool: MutablePoolState, dp: number): string {
  const priceStr = formatPriceLabel(pool.price, dp);
  const swingCount = pool.originatingSwings.length;
  const dirDesc =
    pool.side === 'BSL'
      ? 'above confirmed swing high(s) (inferred potential buy-stop liquidity)'
      : 'below confirmed swing low(s) (inferred potential sell-stop liquidity)';

  if (pool.kind === 'EQH' || pool.kind === 'EQL') {
    const bandStr = `${formatPriceLabel(pool.minPrice, dp)}–${formatPriceLabel(pool.maxPrice, dp)}`;
    return `${pool.kind} cluster (${swingCount} distinct ${pool.timeframe} swings, band ${bandStr}, trigger ${priceStr}, tol ±${formatPriceLabel(pool.toleranceUsed, dp)}) ${dirDesc}. State: ${pool.status}.`;
  }
  return `${pool.kind} structural level at ${priceStr} ${dirDesc}. State: ${pool.status}.`;
}

export interface SingleTimeframeLiquidityInput {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly candles: ReadonlyArray<CandleStick>;
  readonly provider?: MarketProviderName;
  readonly decimalPlaces?: number;
  readonly providerTickSize?: number | null;
  readonly swings?: ReadonlyArray<ConfirmedSwingPivot>;
  readonly params?: Partial<LiquidityParameters>;
}

/**
 * Strictly causal single-timeframe liquidity engine with COMPLETE 7-state lifecycle:
 *   ACTIVE -> TESTED -> SWEEP_CANDIDATE (unconfirmed) / BREAK_CANDIDATE (marginal close)
 *          -> CONFIRMED_SWEEP / CONSUMED / EXPIRED (terminal immutable states)
 *
 * Lifecycle Resolution Guarantees:
 * - Unconfirmed candle (`isComplete !== true`) piercing beyond pool enters `SWEEP_CANDIDATE` ONLY.
 *   When that candle later closes (`isComplete === true`), the causal walk deterministically resolves it to:
 *   (a) `CONSUMED` if closed decisively beyond `breakoutBuffer`,
 *   (b) `BREAK_CANDIDATE` if closed marginally beyond `pool.price` within `breakoutBuffer`,
 *   (c) `CONFIRMED_SWEEP` if pierced >= `sweepMinDepth` and closed back inside `pool.price`,
 *   (d) `TESTED` if closed inside without qualifying sweep depth while entering `testBuffer`, or
 *   (e) `ACTIVE` if price retreated before entering `testBuffer`.
 * - A pool in `BREAK_CANDIDATE` resolves on the subsequent closed bar:
 *   - Holding another close beyond `pool.price` (or decisive breakout) -> `CONSUMED`.
 *   - Closing back inside `pool.price` -> `CONFIRMED_SWEEP` (failed marginal breakout reclaimed).
 * - Terminal states (`CONFIRMED_SWEEP`, `CONSUMED`, `EXPIRED`) and `sweepEvents` are strictly
 *   immutable once emitted, preserving 100% chronological prefix invariance (0 repainting).
 */
export function analyzeSingleTimeframeLiquidity(
  input: SingleTimeframeLiquidityInput
): TimeframeLiquiditySnapshot {
  const clusteringEngine = new LiquidityClusteringEngine({
    symbol: input.symbol,
    timeframe: input.timeframe,
    displayDecimalPlaces: input.decimalPlaces,
    providerTickSize: input.providerTickSize,
    params: input.params,
  });
  const params = clusteringEngine.parameters;
  const precisionConfig = clusteringEngine.precisionConfig;
  const dp = clusteringEngine.displayDecimalPlaces;
  const tickSize = clusteringEngine.tickSize;
  const horizonTier = getLiquidityHorizonTier(input.timeframe);

  const emptyClusteringStats: LiquidityClusteringStats = Object.freeze({
    totalSwingsEvaluated: 0,
    mergedIntoEqCount: 0,
    newPoolsCreatedCount: 0,
    rejectedAdjacentCount: 0,
    eqhClusterCount: 0,
    eqlClusterCount: 0,
  });

  if (!input.candles || input.candles.length === 0) {
    return {
      timeframe: input.timeframe,
      horizonTier,
      status: 'UNLOADED',
      provider: input.provider ?? 'UNKNOWN',
      confirmedCandleCount: 0,
      unconfirmedCandleCount: 0,
      atr14Used: null,
      eqToleranceUsed: null,
      precisionConfig,
      pools: [],
      sweepEvents: [],
      breakCandidates: [],
      developingCandidates: [],
      nearestOverheadBsl: null,
      nearestUnderlyingSsl: null,
      rejectedAdjacentSwings: [],
      clusteringStats: emptyClusteringStats,
    };
  }

  const { confirmedCandles, unconfirmedCandles, provider, providerValid } =
    partitionCandlesByCompletion(input.candles, input.provider);

  if (!providerValid || confirmedCandles.length < params.minConfirmedBars) {
    return {
      timeframe: input.timeframe,
      horizonTier,
      status: !providerValid ? 'UNLOADED' : 'INSUFFICIENT_HISTORY',
      provider,
      confirmedCandleCount: confirmedCandles.length,
      unconfirmedCandleCount: unconfirmedCandles.length,
      atr14Used: null,
      eqToleranceUsed: null,
      precisionConfig,
      pools: [],
      sweepEvents: [],
      breakCandidates: [],
      developingCandidates: [],
      nearestOverheadBsl: null,
      nearestUnderlyingSsl: null,
      rejectedAdjacentSwings: [],
      clusteringStats: emptyClusteringStats,
    };
  }

  const safeProvider: MarketProviderName | undefined =
    provider === 'UNKNOWN' || provider === 'MIXED_REJECTED' ? undefined : provider;

  // Obtain immutable confirmed swings from Module 1 if not already provided
  const swings: ReadonlyArray<ConfirmedSwingPivot> =
    input.swings ??
    analyzeMarketStructure({
      symbol: input.symbol,
      timeframe: input.timeframe,
      candles: confirmedCandles,
      provider: safeProvider,
    }).swings;

  // Group swings strictly by `confirmedAtIndex` so they enter causally on their confirmation bar
  const swingsByConfirmationBar = new Map<number, ConfirmedSwingPivot[]>();
  for (const sw of swings) {
    if (sw.confirmedAtIndex < 0 || sw.confirmedAtIndex >= confirmedCandles.length) continue;
    const list = swingsByConfirmationBar.get(sw.confirmedAtIndex) ?? [];
    list.push(sw);
    swingsByConfirmationBar.set(sw.confirmedAtIndex, list);
  }

  const atrCalc = calculateWilderAtrSeries(confirmedCandles, 14);
  const pools: MutablePoolState[] = [];
  const sweepEvents: LiquiditySweepEvent[] = [];
  const rejectedAdjacentSwings: RejectedAdjacentSwingRecord[] = [];

  let totalSwingsEvaluated = 0;
  let mergedIntoEqCount = 0;
  let newPoolsCreatedCount = 0;
  let runningTrSum = 0;
  let lastAtrUsed = 0;
  let lastEqTolUsed = 0;

  // Strictly causal chronological bar-by-bar walk across confirmed closed bars
  for (let t = 0; t < confirmedCandles.length; t++) {
    const bar = confirmedCandles[t];
    const barUtc = toUtcString(bar);
    runningTrSum += atrCalc.trueRanges[t] ?? Math.max(tickSize, bar.high - bar.low);
    const causalMeanTr = runningTrSum / (t + 1);
    const barAtr =
      atrCalc.atrSeries[t] !== null && Number.isFinite(atrCalc.atrSeries[t])
        ? (atrCalc.atrSeries[t] as number)
        : Math.max(tickSize, causalMeanTr);

    const thresholds = computeCausalLiquidityThresholds({
      barAtr,
      referencePrice: bar.close,
      tickSize,
      liqParams: params,
    });

    lastAtrUsed = barAtr;
    lastEqTolUsed = thresholds.eqTolerance;

    // 1. Evaluate all non-terminal pools (`ACTIVE`, `TESTED`, `BREAK_CANDIDATE`) via the formal 7-state machine
    for (const pool of pools) {
      if (LIQUIDITY_TERMINAL_STATES.has(pool.status)) {
        continue; // Terminal states (`CONFIRMED_SWEEP`, `CONSUMED`, `EXPIRED`) are strictly immutable
      }

      const decision = evaluateClosedBarTransition({
        currentStatus: pool.status,
        side: pool.side,
        poolPrice: pool.price,
        bar,
        barIndex: t,
        lastUpdatedIndex: pool.lastUpdatedIndex,
        barAtr,
        tickSize,
        thresholds,
        liqParams: params,
        breakCandidateExtreme: pool.breakCandidateExtreme,
        enableExpiry: true,
      });

      if (decision.reason === 'NO_CHANGE' || decision.reason === 'TERMINAL_IMMUTABLE') {
        continue;
      }

      if (decision.changed) {
        pool.transitions.push(
          Object.freeze({
            fromStatus: decision.fromStatus,
            toStatus: decision.toStatus,
            reason: decision.reason,
            candleIndex: t,
            candleTimestampUtc: barUtc,
            isClosedCandle: true,
            barAtrUsed: roundToPrecision(barAtr, dp + 2),
          })
        );
      }

      pool.status = decision.toStatus;
      pool.lastUpdatedIndex = t;
      pool.lastUpdatedUtc = barUtc;

      if (decision.touched && pool.lastTouchBarIndex !== t) {
        pool.touchCount += 1;
        pool.lastTouchBarIndex = t;
      }

      if (decision.clearsBreakCandidate) {
        pool.breakCandidateBar = null;
        pool.breakCandidateIndex = null;
        pool.breakCandidateExtreme = null;
      } else if (decision.entersBreakCandidate) {
        pool.breakCandidateBar = bar;
        pool.breakCandidateIndex = t;
        pool.breakCandidateAtr = barAtr;
        pool.breakCandidateExtreme = decision.resolvedExtreme;
      }

      pool.explanation = buildPoolExplanation(pool, dp);

      if (decision.emitsEvent === 'CONSUMED_BREAKOUT') {
        const isBsl = pool.side === 'BSL';
        const dirWord = isBsl ? 'above' : 'below';
        const moveWord = isBsl ? 'directional breakout' : 'directional breakdown';
        const eventExplanation =
          decision.reason === 'BREAK_CANDIDATE_FOLLOW_THROUGH'
            ? `${input.timeframe} held a follow-up close ${dirWord} ${pool.kind} (${formatPriceLabel(pool.price, dp)}) at ${formatPriceLabel(bar.close, dp)}, resolving BREAK_CANDIDATE into CONSUMED ${moveWord}.`
            : `${input.timeframe} closed decisively ${dirWord} ${pool.kind} (${formatPriceLabel(pool.price, dp)}) at ${formatPriceLabel(bar.close, dp)} — liquidity consumed as a ${moveWord}.`;

        sweepEvents.push(
          Object.freeze({
            id: `liq_evt_${input.timeframe}_${pool.id}_CONSUMED_${t}`,
            poolId: pool.id,
            symbol: input.symbol,
            timeframe: input.timeframe,
            horizonTier,
            provider,
            side: pool.side,
            kind: pool.kind,
            directionCandidate: 'DIRECTIONAL_BREAKOUT',
            classification: 'CONSUMED_BREAKOUT',
            originalLiquidityPrice: pool.price,
            sweepCandleHigh: isBsl ? decision.resolvedExtreme : bar.high,
            sweepCandleLow: isBsl ? bar.low : decision.resolvedExtreme,
            sweepDepth: roundToPrecision(decision.sweepDepth, dp + 2),
            sweepDepthAtr: barAtr > 0 ? Number((decision.sweepDepth / barAtr).toFixed(3)) : 0,
            reclaimPrice: null,
            candleClose: bar.close,
            candleIndex: t,
            candleTimestamp: bar.timestamp,
            candleTimestampUtc: barUtc,
            confirmationStatus: 'CONFIRMED_CLOSED_BAR',
            invalidationLevel: pool.price,
            availableAtGenerationTime: true,
            disclaimer: SWEEP_NOT_ENTRY_DISCLAIMER,
            explanation: eventExplanation,
          })
        );
      } else if (decision.emitsEvent === 'CONFIRMED_SWEEP') {
        const isBsl = pool.side === 'BSL';
        const invLevel = roundToPrecision(decision.invalidationLevel, dp + 1);
        const eventExplanation =
          decision.reason === 'BREAK_CANDIDATE_RECLAIMED_SWEEP'
            ? isBsl
              ? `Marginal ${pool.kind} BREAK_CANDIDATE failed and closed back inside at ${formatPriceLabel(bar.close, dp)} (peak ${formatPriceLabel(decision.resolvedExtreme, dp)}), resolving into CONFIRMED_SWEEP (bearish reversal candidate).`
              : `Marginal ${pool.kind} BREAK_CANDIDATE failed and closed back above at ${formatPriceLabel(bar.close, dp)} (trough ${formatPriceLabel(decision.resolvedExtreme, dp)}), resolving into CONFIRMED_SWEEP (bullish reversal candidate).`
            : isBsl
              ? `Confirmed ${pool.kind} sweep on ${input.timeframe}: high penetrated ${formatPriceLabel(pool.price, dp)} to ${formatPriceLabel(bar.high, dp)} (+${formatPriceLabel(decision.sweepDepth, dp)}) and closed back inside at ${formatPriceLabel(bar.close, dp)} (bearish reversal candidate; invalidation above ${formatPriceLabel(invLevel, dp)}).`
              : `Confirmed ${pool.kind} sweep on ${input.timeframe}: low penetrated ${formatPriceLabel(pool.price, dp)} to ${formatPriceLabel(bar.low, dp)} (-${formatPriceLabel(decision.sweepDepth, dp)}) and closed back above at ${formatPriceLabel(bar.close, dp)} (bullish reversal candidate; invalidation below ${formatPriceLabel(invLevel, dp)}).`;

        sweepEvents.push(
          Object.freeze({
            id: `liq_evt_${input.timeframe}_${pool.id}_SWEEP_${t}`,
            poolId: pool.id,
            symbol: input.symbol,
            timeframe: input.timeframe,
            horizonTier,
            provider,
            side: pool.side,
            kind: pool.kind,
            directionCandidate: isBsl
              ? 'BEARISH_REVERSAL_CANDIDATE'
              : 'BULLISH_REVERSAL_CANDIDATE',
            classification: 'CONFIRMED_SWEEP',
            originalLiquidityPrice: pool.price,
            sweepCandleHigh: isBsl ? decision.resolvedExtreme : bar.high,
            sweepCandleLow: isBsl ? bar.low : decision.resolvedExtreme,
            sweepDepth: roundToPrecision(decision.sweepDepth, dp + 2),
            sweepDepthAtr: barAtr > 0 ? Number((decision.sweepDepth / barAtr).toFixed(3)) : 0,
            reclaimPrice: decision.reclaimPrice,
            candleClose: bar.close,
            candleIndex: t,
            candleTimestamp: bar.timestamp,
            candleTimestampUtc: barUtc,
            confirmationStatus: 'CONFIRMED_CLOSED_BAR',
            invalidationLevel: invLevel,
            availableAtGenerationTime: true,
            disclaimer: SWEEP_NOT_ENTRY_DISCLAIMER,
            explanation: eventExplanation,
          })
        );
      }
    }

    // 2. Introduce any confirmed swings whose right-hand confirmation completed on bar `t`
    //    using causal ATR-adjusted clustering (`LiquidityClusteringEngine`)
    const newlyConfirmedSwings = swingsByConfirmationBar.get(t);
    if (newlyConfirmedSwings && newlyConfirmedSwings.length > 0) {
      const orderedConfirmed = [...newlyConfirmedSwings].sort(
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

        const clusterDecision = clusteringEngine.evaluateCandidate({
          swing: sw,
          side,
          existingPools: pools,
          confirmedCandles,
          barAtr,
          referencePrice: bar.close,
        });

        if (clusterDecision.outcome === 'MERGE_EQ_CLUSTER' && clusterDecision.matchedPool) {
          mergedIntoEqCount += 1;
          const matchedEqPool = clusterDecision.matchedPool;
          matchedEqPool.originatingSwings.push(swingRef);
          matchedEqPool.kind = side === 'BSL' ? 'EQH' : 'EQL';
          matchedEqPool.price =
            side === 'BSL'
              ? Math.max(matchedEqPool.price, sw.price)
              : Math.min(matchedEqPool.price, sw.price);
          matchedEqPool.minPrice = Math.min(matchedEqPool.minPrice, sw.price);
          matchedEqPool.maxPrice = Math.max(matchedEqPool.maxPrice, sw.price);
          matchedEqPool.toleranceUsed = roundToPrecision(clusterDecision.eqToleranceUsed, dp + 2);
          matchedEqPool.lastUpdatedIndex = t;
          matchedEqPool.lastUpdatedUtc = barUtc;
          matchedEqPool.explanation = buildPoolExplanation(matchedEqPool, dp);
        } else if (clusterDecision.outcome === 'ADJACENT_CANDLE_REJECTED' && clusterDecision.matchedPool) {
          const rejectReason: RejectedAdjacentSwingReason =
            clusterDecision.reason === 'DUPLICATE_PIVOT_ID' ||
            clusterDecision.reason === 'IMMEDIATELY_ADJACENT_SAME_SIDE_CANDLE'
              ? clusterDecision.reason
              : 'ADJACENT_CANDLE_BAR_GAP';
          rejectedAdjacentSwings.push(
            Object.freeze({
              pivotId: sw.id,
              side,
              price: sw.price,
              candleIndex: sw.candleIndex,
              confirmedAtIndex: sw.confirmedAtIndex,
              matchedPoolId: clusterDecision.matchedPool.id,
              barGap: clusterDecision.barGap ?? 0,
              priceDiff: roundToPrecision(clusterDecision.priceDiff ?? 0, dp + 2),
              reason: rejectReason,
            })
          );
          continue;
        } else {
          newPoolsCreatedCount += 1;
          const newPool: MutablePoolState = {
            id: `liq_${side}_${input.timeframe}_${sw.id}`,
            symbol: input.symbol,
            timeframe: input.timeframe,
            horizonTier,
            provider,
            side,
            kind: side,
            price: sw.price,
            minPrice: sw.price,
            maxPrice: sw.price,
            toleranceUsed: roundToPrecision(thresholds.eqTolerance, dp + 2),
            status: 'ACTIVE',
            originatingSwings: [swingRef],
            createdAtIndex: t,
            createdAtUtc: barUtc,
            lastUpdatedIndex: t,
            lastUpdatedUtc: barUtc,
            lastTouchBarIndex: -1,
            touchCount: 0,
            transitions: [],
            explanation: '',
            breakCandidateBar: null,
            breakCandidateIndex: null,
            breakCandidateAtr: barAtr,
            breakCandidateExtreme: null,
          };
          newPool.explanation = buildPoolExplanation(newPool, dp);
          pools.push(newPool);
        }
      }
    }
  }

  // Collect active unresolved `BREAK_CANDIDATE` snapshots (strictly closed bars below decisive breakout buffer)
  const breakCandidates: LiquiditySweepEvent[] = [];
  for (const pool of pools) {
    if (pool.status !== 'BREAK_CANDIDATE' || !pool.breakCandidateBar || pool.breakCandidateIndex === null) {
      continue;
    }
    const bBar = pool.breakCandidateBar;
    const bUtc = toUtcString(bBar);
    const depth =
      pool.side === 'BSL'
        ? Math.max(0, bBar.high - pool.price)
        : Math.max(0, pool.price - bBar.low);
    breakCandidates.push(
      Object.freeze({
        id: `liq_brk_${input.timeframe}_${pool.id}_${pool.breakCandidateIndex}`,
        poolId: pool.id,
        symbol: input.symbol,
        timeframe: input.timeframe,
        horizonTier,
        provider,
        side: pool.side,
        kind: pool.kind,
        directionCandidate: 'DIRECTIONAL_BREAKOUT',
        classification: 'BREAK_CANDIDATE',
        originalLiquidityPrice: pool.price,
        sweepCandleHigh: bBar.high,
        sweepCandleLow: bBar.low,
        sweepDepth: roundToPrecision(depth, dp + 2),
        sweepDepthAtr:
          pool.breakCandidateAtr > 0 ? Number((depth / pool.breakCandidateAtr).toFixed(3)) : 0,
        reclaimPrice: null,
        candleClose: bBar.close,
        candleIndex: pool.breakCandidateIndex,
        candleTimestamp: bBar.timestamp,
        candleTimestampUtc: bUtc,
        confirmationStatus: 'CONFIRMED_CLOSED_BAR',
        invalidationLevel: pool.price,
        availableAtGenerationTime: true,
        disclaimer: SWEEP_NOT_ENTRY_DISCLAIMER,
        explanation: `Unresolved BREAK_CANDIDATE on ${input.timeframe}: closed marginally beyond ${pool.kind} (${formatPriceLabel(pool.price, dp)}) at ${formatPriceLabel(bBar.close, dp)} without meeting the decisive breakout buffer. Next closed bar resolves to CONSUMED or CONFIRMED_SWEEP.`,
      })
    );
  }

  // 3. Evaluate developing/unconfirmed tail candle(s) ONLY for `SWEEP_CANDIDATE` (NEVER `CONFIRMED_SWEEP` or `CONSUMED`)
  const developingCandidates: LiquiditySweepEvent[] = [];
  const lastConfirmed = confirmedCandles[confirmedCandles.length - 1];
  const referencePrice =
    unconfirmedCandles.length > 0
      ? unconfirmedCandles[unconfirmedCandles.length - 1].close
      : lastConfirmed.close;
  const tailSweepMinDepth = Math.max(tickSize, lastAtrUsed * params.minSweepDepthAtrMult);

  if (unconfirmedCandles.length > 0) {
    const tailBar = unconfirmedCandles[unconfirmedCandles.length - 1];
    const tailUtc = toUtcString(tailBar);
    const tailIndex = confirmedCandles.length;

    for (const pool of pools) {
      const liveDecision = evaluateUnconfirmedBarTransition({
        currentStatus: pool.status,
        side: pool.side,
        poolPrice: pool.price,
        tailBar,
        sweepMinDepth: tailSweepMinDepth,
      });

      if (!liveDecision.isSweepCandidate) continue;

      const isBsl = pool.side === 'BSL';
      pool.transitions.push(
        Object.freeze({
          fromStatus: liveDecision.fromStatus,
          toStatus: 'SWEEP_CANDIDATE',
          reason: liveDecision.reason,
          candleIndex: tailIndex,
          candleTimestampUtc: tailUtc,
          isClosedCandle: false,
          barAtrUsed: roundToPrecision(lastAtrUsed, dp + 2),
        })
      );
      pool.status = 'SWEEP_CANDIDATE';
      pool.explanation = buildPoolExplanation(pool, dp);

      const extremePrice = isBsl ? tailBar.high : tailBar.low;
      developingCandidates.push(
        Object.freeze({
          id: `liq_cand_${input.timeframe}_${pool.id}_${tailBar.timestamp}`,
          poolId: pool.id,
          symbol: input.symbol,
          timeframe: input.timeframe,
          horizonTier,
          provider,
          side: pool.side,
          kind: pool.kind,
          directionCandidate: liveDecision.reclaimedSoFar
            ? isBsl
              ? 'BEARISH_REVERSAL_CANDIDATE'
              : 'BULLISH_REVERSAL_CANDIDATE'
            : 'DIRECTIONAL_BREAKOUT',
          classification: 'SWEEP_CANDIDATE',
          originalLiquidityPrice: pool.price,
          sweepCandleHigh: tailBar.high,
          sweepCandleLow: tailBar.low,
          sweepDepth: roundToPrecision(liveDecision.depth, dp + 2),
          sweepDepthAtr: lastAtrUsed > 0 ? Number((liveDecision.depth / lastAtrUsed).toFixed(3)) : 0,
          reclaimPrice: liveDecision.reclaimedSoFar ? tailBar.close : null,
          candleClose: tailBar.close,
          candleIndex: tailIndex,
          candleTimestamp: tailBar.timestamp,
          candleTimestampUtc: tailUtc,
          confirmationStatus: 'UNCONFIRMED_CANDIDATE',
          invalidationLevel: isBsl
            ? roundToPrecision(tailBar.high + tickSize, dp + 1)
            : roundToPrecision(Math.max(tickSize, tailBar.low - tickSize), dp + 1),
          availableAtGenerationTime: true,
          disclaimer: SWEEP_NOT_ENTRY_DISCLAIMER,
          explanation: `Developing (unconfirmed) ${input.timeframe} bar penetrated ${pool.kind} (${formatPriceLabel(pool.price, dp)}) to ${formatPriceLabel(extremePrice, dp)}. Awaiting candle close to resolve into CONFIRMED_SWEEP, BREAK_CANDIDATE, CONSUMED, or TESTED.`,
        })
      );
    }
  }

  // Freeze final pool snapshots (outer-extreme trigger price + full bounded cluster band)
  const frozenPools: LiquidityPool[] = pools.map((p) => {
    const meanPrice =
      p.originatingSwings.reduce((acc, s) => acc + s.price, 0) /
      Math.max(1, p.originatingSwings.length);
    return Object.freeze({
      id: p.id,
      symbol: p.symbol,
      timeframe: p.timeframe,
      horizonTier: p.horizonTier,
      provider: p.provider,
      side: p.side,
      kind: p.kind,
      price: p.price,
      clusterMinPrice: p.minPrice,
      clusterMaxPrice: p.maxPrice,
      clusterAnchorPrice: roundToPrecision(meanPrice, dp + 2),
      clusterSpread: roundToPrecision(p.maxPrice - p.minPrice, dp + 2),
      toleranceUsed: p.toleranceUsed,
      status: p.status,
      originatingSwings: Object.freeze([...p.originatingSwings]),
      createdAtIndex: p.createdAtIndex,
      createdAtUtc: p.createdAtUtc,
      lastUpdatedIndex: p.lastUpdatedIndex,
      lastUpdatedUtc: p.lastUpdatedUtc,
      touchCount: p.touchCount,
      distanceAtr:
        lastAtrUsed > 0 ? Number((Math.abs(p.price - referencePrice) / lastAtrUsed).toFixed(3)) : 0,
      transitions: Object.freeze([...p.transitions]),
      availableAtGenerationTime: true as const,
      explanation: p.explanation,
    });
  });

  const liveStatuses = new Set<LiquidityLifecycleStatus>([
    'ACTIVE',
    'TESTED',
    'SWEEP_CANDIDATE',
    'BREAK_CANDIDATE',
  ]);

  const overheadBslCandidates = frozenPools
    .filter((p) => p.side === 'BSL' && liveStatuses.has(p.status) && p.price >= referencePrice)
    .sort((a, b) => a.price - b.price);

  const underlyingSslCandidates = frozenPools
    .filter((p) => p.side === 'SSL' && liveStatuses.has(p.status) && p.price <= referencePrice)
    .sort((a, b) => b.price - a.price);

  const clusteringStats: LiquidityClusteringStats = Object.freeze({
    totalSwingsEvaluated,
    mergedIntoEqCount,
    newPoolsCreatedCount,
    rejectedAdjacentCount: rejectedAdjacentSwings.length,
    eqhClusterCount: frozenPools.filter((p) => p.kind === 'EQH').length,
    eqlClusterCount: frozenPools.filter((p) => p.kind === 'EQL').length,
  });

  return {
    timeframe: input.timeframe,
    horizonTier,
    status: 'LOADED',
    provider,
    confirmedCandleCount: confirmedCandles.length,
    unconfirmedCandleCount: unconfirmedCandles.length,
    atr14Used: Number.isFinite(lastAtrUsed) ? roundToPrecision(lastAtrUsed, dp + 2) : null,
    eqToleranceUsed: Number.isFinite(lastEqTolUsed) ? roundToPrecision(lastEqTolUsed, dp + 2) : null,
    precisionConfig,
    pools: frozenPools,
    sweepEvents,
    breakCandidates,
    developingCandidates,
    nearestOverheadBsl: overheadBslCandidates[0] ?? null,
    nearestUnderlyingSsl: underlyingSslCandidates[0] ?? null,
    rejectedAdjacentSwings: Object.freeze(rejectedAdjacentSwings),
    clusteringStats,
  };
}

/**
 * Evaluates a single reference price boundary (e.g., PDH, PDL, PWH, PWL, Session High/Low)
 * causally across subsequent closed candles plus optional unconfirmed tail bar,
 * including explicit `BREAK_CANDIDATE` marginal close handling.
 */
function evaluateReferenceLevelLifecycle(params: {
  levelPrice: number;
  side: LiquiditySide;
  subsequentClosedBars: ReadonlyArray<CandleStick>;
  latestUnconfirmedBar: CandleStick | null;
  referenceAtr: number;
  tickSize: number;
  liqParams: LiquidityParameters;
}): LiquidityLifecycleStatus {
  const {
    levelPrice,
    side,
    subsequentClosedBars,
    latestUnconfirmedBar,
    referenceAtr,
    tickSize,
    liqParams,
  } = params;

  const thresholds = computeCausalLiquidityThresholds({
    barAtr: referenceAtr,
    referencePrice: levelPrice,
    tickSize,
    liqParams,
  });

  let status: LiquidityLifecycleStatus = 'ACTIVE';
  let breakCandidateExtreme: number | null = null;

  for (let i = 0; i < subsequentClosedBars.length; i++) {
    const bar = subsequentClosedBars[i];
    const decision = evaluateClosedBarTransition({
      currentStatus: status,
      side,
      poolPrice: levelPrice,
      bar,
      barIndex: i,
      lastUpdatedIndex: 0,
      barAtr: referenceAtr,
      tickSize,
      thresholds,
      liqParams,
      breakCandidateExtreme,
      enableExpiry: false,
    });

    status = decision.toStatus;
    if (decision.clearsBreakCandidate) {
      breakCandidateExtreme = null;
    } else if (decision.entersBreakCandidate) {
      breakCandidateExtreme = decision.resolvedExtreme;
    }

    if (LIQUIDITY_TERMINAL_STATES.has(status)) {
      return status;
    }
  }

  if (latestUnconfirmedBar) {
    const liveDecision = evaluateUnconfirmedBarTransition({
      currentStatus: status,
      side,
      poolPrice: levelPrice,
      tailBar: latestUnconfirmedBar,
      sweepMinDepth: thresholds.sweepMinDepth,
    });
    return liveDecision.toStatus;
  }

  return status;
}

export function computePeriodReferenceLevels(params: {
  period: 'PREVIOUS_DAY' | 'PREVIOUS_WEEK';
  periodCandles: ReadonlyArray<CandleStick> | undefined;
  evaluationClosedBars: ReadonlyArray<CandleStick>;
  latestUnconfirmedBar: CandleStick | null;
  referenceAtr: number;
  tickSize: number;
  fallbackProvider?: MarketProviderName;
  liqParams?: LiquidityParameters;
}): PeriodReferenceLevels {
  const liqParams = params.liqParams ?? DEFAULT_LIQUIDITY_PARAMS;
  const label = params.period === 'PREVIOUS_DAY' ? 'D1 (Previous Day)' : 'W1 (Previous Week)';

  if (!params.periodCandles || params.periodCandles.length === 0) {
    return Object.freeze({
      period: params.period,
      status: 'UNLOADED',
      provider: params.fallbackProvider ?? 'UNKNOWN',
      high: null,
      low: null,
      open: null,
      close: null,
      candleTimestampUtc: null,
      highStatus: null,
      lowStatus: null,
      note: `${label} historical candles are not loaded in cache. Switch to ${params.period === 'PREVIOUS_DAY' ? 'D1' : 'W1'} once if needed (no extra API call made).`,
    });
  }

  const partitioned = partitionCandlesByCompletion(params.periodCandles, params.fallbackProvider);
  if (!partitioned.providerValid) {
    return Object.freeze({
      period: params.period,
      status: 'UNLOADED',
      provider: 'MIXED_REJECTED',
      high: null,
      low: null,
      open: null,
      close: null,
      candleTimestampUtc: null,
      highStatus: null,
      lowStatus: null,
      note: `${label} candles rejected due to mixed-provider attribution.`,
    });
  }

  if (partitioned.confirmedCandles.length === 0) {
    return Object.freeze({
      period: params.period,
      status: 'INSUFFICIENT_COMPLETED_BARS',
      provider: partitioned.provider,
      high: null,
      low: null,
      open: null,
      close: null,
      candleTimestampUtc: null,
      highStatus: null,
      lowStatus: null,
      note: `No completed ${label} candles available (only unconfirmed/in-progress bar present).`,
    });
  }

  let selectedBar = partitioned.confirmedCandles[partitioned.confirmedCandles.length - 1];
  const latestEvalBar =
    params.latestUnconfirmedBar ??
    params.evaluationClosedBars[params.evaluationClosedBars.length - 1] ??
    null;

  if (
    partitioned.unconfirmedCandles.length === 0 &&
    latestEvalBar !== null &&
    partitioned.confirmedCandles.length >= 2
  ) {
    const samePeriod =
      params.period === 'PREVIOUS_DAY'
        ? toUtcDateKey(selectedBar.timestamp) === toUtcDateKey(latestEvalBar.timestamp)
        : toIsoWeekKey(selectedBar.timestamp) === toIsoWeekKey(latestEvalBar.timestamp);
    if (samePeriod) {
      selectedBar = partitioned.confirmedCandles[partitioned.confirmedCandles.length - 2];
    }
  }

  const periodDurationMs =
    params.period === 'PREVIOUS_DAY' ? 86_400_000 : 7 * 86_400_000;
  const periodEndMs = selectedBar.timestamp + periodDurationMs;

  const safeEvaluationClosedBars = Array.isArray(params?.evaluationClosedBars)
    ? params.evaluationClosedBars
    : [];
  const subsequentClosed = safeEvaluationClosedBars.filter((c) => c.timestamp >= periodEndMs);
  const validTail =
    params.latestUnconfirmedBar && params.latestUnconfirmedBar.timestamp >= periodEndMs
      ? params.latestUnconfirmedBar
      : null;

  const highStatus = evaluateReferenceLevelLifecycle({
    levelPrice: selectedBar.high,
    side: 'BSL',
    subsequentClosedBars: subsequentClosed,
    latestUnconfirmedBar: validTail,
    referenceAtr: params.referenceAtr,
    tickSize: params.tickSize,
    liqParams,
  });

  const lowStatus = evaluateReferenceLevelLifecycle({
    levelPrice: selectedBar.low,
    side: 'SSL',
    subsequentClosedBars: subsequentClosed,
    latestUnconfirmedBar: validTail,
    referenceAtr: params.referenceAtr,
    tickSize: params.tickSize,
    liqParams,
  });

  const barUtc = toUtcString(selectedBar);
  const excludedCount = partitioned.unconfirmedCandles.length;
  const note =
    excludedCount > 0
      ? `Derived strictly from completed ${label} candle (${barUtc} UTC); ${excludedCount} incomplete/rolled-over candle excluded.`
      : `Derived strictly from completed ${label} candle (${barUtc} UTC).`;

  return Object.freeze({
    period: params.period,
    status: 'LOADED',
    provider: partitioned.provider,
    high: selectedBar.high,
    low: selectedBar.low,
    open: selectedBar.open,
    close: selectedBar.close,
    candleTimestampUtc: barUtc,
    highStatus,
    lowStatus,
    note,
  });
}

export function computeUtcSessionLevels(params: {
  m15Candles?: ReadonlyArray<CandleStick>;
  m30Candles?: ReadonlyArray<CandleStick>;
  h1Candles?: ReadonlyArray<CandleStick>;
  referenceAtr: number;
  tickSize: number;
  liqParams?: LiquidityParameters;
}): ReadonlyArray<SessionReferenceLevel> {
  const liqParams = params.liqParams ?? DEFAULT_LIQUIDITY_PARAMS;

  const candidates: Array<{
    tf: TimeframeCode;
    candles: ReadonlyArray<CandleStick> | undefined;
    minRequiredBars: number;
  }> = [
    { tf: 'M15', candles: params.m15Candles, minRequiredBars: 10 },
    { tf: 'M30', candles: params.m30Candles, minRequiredBars: 6 },
    { tf: 'H1', candles: params.h1Candles, minRequiredBars: 4 },
  ];

  let chosenTf: TimeframeCode | null = null;
  let chosenMinBars = 4;
  let confirmedBars: ReadonlyArray<CandleStick> = [];
  let unconfirmedTail: CandleStick | null = null;

  for (const cand of candidates) {
    if (!cand.candles || cand.candles.length === 0) continue;
    const part = partitionCandlesByCompletion(cand.candles);
    if (!part.providerValid || part.confirmedCandles.length === 0) continue;
    chosenTf = cand.tf;
    chosenMinBars = cand.minRequiredBars;
    confirmedBars = part.confirmedCandles;
    unconfirmedTail =
      part.unconfirmedCandles.length > 0
        ? part.unconfirmedCandles[part.unconfirmedCandles.length - 1]
        : null;
    break;
  }

  if (!chosenTf || confirmedBars.length === 0) {
    return UTC_SESSION_SPECS.map((spec) =>
      Object.freeze({
        session: spec.session,
        utcWindowLabel: spec.utcWindowLabel,
        status: 'UNLOADED' as const,
        sourceTimeframe: null,
        sessionDateUtc: null,
        completedBarsCovered: 0,
        minRequiredBars: 4,
        high: null,
        low: null,
        highTimestampUtc: null,
        lowTimestampUtc: null,
        highStatus: null,
        lowStatus: null,
        overlapNote: spec.overlapNote,
        dstDisclaimer: SESSION_DST_DISCLAIMER,
      })
    );
  }

  return UTC_SESSION_SPECS.map((spec) => {
    const buckets = new Map<string, CandleStick[]>();
    for (const bar of confirmedBars) {
      const d = new Date(bar.timestamp);
      const hourUtc = d.getUTCHours();
      if (hourUtc >= spec.startHourUtc && hourUtc < spec.endHourUtc) {
        const dateKey = toUtcDateKey(bar.timestamp);
        const list = buckets.get(dateKey) ?? [];
        list.push(bar);
        buckets.set(dateKey, list);
      }
    }

    const sortedDates = Array.from(buckets.keys()).sort((a, b) => (a < b ? 1 : -1));
    let selectedDate: string | null = null;
    let selectedBars: CandleStick[] = [];
    let bestPartialCount = 0;
    let bestPartialDate: string | null = null;

    for (const dateKey of sortedDates) {
      const bars = buckets.get(dateKey) ?? [];
      if (bars.length > bestPartialCount) {
        bestPartialCount = bars.length;
        bestPartialDate = dateKey;
      }
      if (bars.length >= chosenMinBars) {
        selectedDate = dateKey;
        selectedBars = bars;
        break;
      }
    }

    if (!selectedDate || selectedBars.length < chosenMinBars) {
      return Object.freeze({
        session: spec.session,
        utcWindowLabel: spec.utcWindowLabel,
        status: 'INSUFFICIENT_COVERAGE' as const,
        sourceTimeframe: chosenTf,
        sessionDateUtc: bestPartialDate,
        completedBarsCovered: bestPartialCount,
        minRequiredBars: chosenMinBars,
        high: null,
        low: null,
        highTimestampUtc: null,
        lowTimestampUtc: null,
        highStatus: null,
        lowStatus: null,
        overlapNote: spec.overlapNote,
        dstDisclaimer: SESSION_DST_DISCLAIMER,
      });
    }

    let highBar = selectedBars[0];
    let lowBar = selectedBars[0];
    for (const bar of selectedBars) {
      if (bar.high > highBar.high) highBar = bar;
      if (bar.low < lowBar.low) lowBar = bar;
    }

    const lastSessionBarTs = selectedBars[selectedBars.length - 1].timestamp;
    const safeConfirmedBars = Array.isArray(confirmedBars) ? confirmedBars : [];
    const subsequentClosed = safeConfirmedBars.filter((c) => c.timestamp > lastSessionBarTs);
    const validTail =
      unconfirmedTail && unconfirmedTail.timestamp > lastSessionBarTs ? unconfirmedTail : null;

    const highStatus = evaluateReferenceLevelLifecycle({
      levelPrice: highBar.high,
      side: 'BSL',
      subsequentClosedBars: subsequentClosed,
      latestUnconfirmedBar: validTail,
      referenceAtr: params.referenceAtr,
      tickSize: params.tickSize,
      liqParams,
    });

    const lowStatus = evaluateReferenceLevelLifecycle({
      levelPrice: lowBar.low,
      side: 'SSL',
      subsequentClosedBars: subsequentClosed,
      latestUnconfirmedBar: validTail,
      referenceAtr: params.referenceAtr,
      tickSize: params.tickSize,
      liqParams,
    });

    return Object.freeze({
      session: spec.session,
      utcWindowLabel: spec.utcWindowLabel,
      status: 'AVAILABLE' as const,
      sourceTimeframe: chosenTf,
      sessionDateUtc: selectedDate,
      completedBarsCovered: selectedBars.length,
      minRequiredBars: chosenMinBars,
      high: highBar.high,
      low: lowBar.low,
      highTimestampUtc: toUtcString(highBar),
      lowTimestampUtc: toUtcString(lowBar),
      highStatus,
      lowStatus,
      overlapNote: spec.overlapNote,
      dstDisclaimer: SESSION_DST_DISCLAIMER,
    });
  });
}

export interface MultiTimeframeLiquidityInput {
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly primaryCandles: ReadonlyArray<CandleStick>;
  readonly primaryProvider?: MarketProviderName;
  readonly primarySwings?: ReadonlyArray<ConfirmedSwingPivot>;
  readonly decimalPlaces?: number;
  readonly providerTickSize?: number | null;
  readonly h4Candles?: ReadonlyArray<CandleStick>;
  readonly h1Candles?: ReadonlyArray<CandleStick>;
  readonly m30Candles?: ReadonlyArray<CandleStick>;
  readonly m15Candles?: ReadonlyArray<CandleStick>;
  readonly m5Candles?: ReadonlyArray<CandleStick>;
  readonly d1Candles?: ReadonlyArray<CandleStick>;
  readonly w1Candles?: ReadonlyArray<CandleStick>;
  readonly params?: Partial<LiquidityParameters>;
}

export function analyzeLiquidity(input: MultiTimeframeLiquidityInput): LiquidityAnalysis {
  const params = resolveLiquidityParameters(
    input.symbol,
    input.primaryTimeframe,
    DEFAULT_LIQUIDITY_PARAMS,
    input.params
  );
  const precisionConfig = resolveInstrumentPrecision({
    symbol: input.symbol,
    displayDecimalPlaces: input.decimalPlaces,
    providerTickSize: input.providerTickSize,
  });
  const dp = precisionConfig.displayDecimalPlaces;
  const tickSize = precisionConfig.tickSize;

  const primaryPart = partitionCandlesByCompletion(input.primaryCandles, input.primaryProvider);
  const primarySafeProvider: MarketProviderName | undefined =
    primaryPart.provider === 'UNKNOWN' || primaryPart.provider === 'MIXED_REJECTED'
      ? undefined
      : primaryPart.provider;

  const primarySnap = analyzeSingleTimeframeLiquidity({
    symbol: input.symbol,
    timeframe: input.primaryTimeframe,
    candles: input.primaryCandles,
    provider: primarySafeProvider,
    decimalPlaces: dp,
    providerTickSize: input.providerTickSize,
    swings: input.primarySwings,
    params: input.params,
  });

  const byTimeframe: Partial<Record<TimeframeCode, TimeframeLiquiditySnapshot>> = {
    [input.primaryTimeframe]: primarySnap,
  };

  const extraSeries: Array<{ tf: TimeframeCode; candles: ReadonlyArray<CandleStick> | undefined }> = [
    { tf: 'H4', candles: input.h4Candles },
    { tf: 'H1', candles: input.h1Candles },
    { tf: 'M15', candles: input.m15Candles },
    { tf: 'M5', candles: input.m5Candles },
  ];

  for (const item of extraSeries) {
    if (item.tf === input.primaryTimeframe) continue;
    byTimeframe[item.tf] = analyzeSingleTimeframeLiquidity({
      symbol: input.symbol,
      timeframe: item.tf,
      candles: item.candles ?? [],
      decimalPlaces: dp,
      providerTickSize: input.providerTickSize,
      params: input.params,
    });
  }

  const allSnapshots = Object.values(byTimeframe).filter(
    (s): s is TimeframeLiquiditySnapshot => Boolean(s)
  );

  const htfPools: LiquidityPool[] = [];
  const ltfPools: LiquidityPool[] = [];
  for (const snap of allSnapshots) {
    if (snap.status !== 'LOADED') continue;
    if (snap.horizonTier === 'HTF') {
      htfPools.push(...snap.pools);
    } else {
      ltfPools.push(...snap.pools);
    }
  }

  const lastConfirmedPrimary =
    primaryPart.confirmedCandles[primaryPart.confirmedCandles.length - 1] ?? null;
  const latestUnconfirmedPrimary =
    primaryPart.unconfirmedCandles.length > 0
      ? primaryPart.unconfirmedCandles[primaryPart.unconfirmedCandles.length - 1]
      : null;
  const referencePrice =
    latestUnconfirmedPrimary?.close ?? lastConfirmedPrimary?.close ?? null;
  const referenceAtr = primarySnap.atr14Used ?? Math.max(tickSize * 10, (referencePrice ?? 1) * 0.005);

  const d1Source =
    input.d1Candles && input.d1Candles.length > 0
      ? input.d1Candles
      : input.primaryTimeframe === 'D1'
        ? input.primaryCandles
        : undefined;

  const previousDay = computePeriodReferenceLevels({
    period: 'PREVIOUS_DAY',
    periodCandles: d1Source,
    evaluationClosedBars: primaryPart.confirmedCandles,
    latestUnconfirmedBar: latestUnconfirmedPrimary,
    referenceAtr,
    tickSize,
    liqParams: params,
  });

  const previousWeek = computePeriodReferenceLevels({
    period: 'PREVIOUS_WEEK',
    periodCandles: input.w1Candles,
    evaluationClosedBars: primaryPart.confirmedCandles,
    latestUnconfirmedBar: latestUnconfirmedPrimary,
    referenceAtr,
    tickSize,
    liqParams: params,
  });

  const sessions = computeUtcSessionLevels({
    m15Candles: input.m15Candles,
    m30Candles: input.m30Candles,
    h1Candles: input.h1Candles,
    referenceAtr,
    tickSize,
    liqParams: params,
  });

  const primaryPools = Array.isArray(primarySnap?.pools) ? primarySnap.pools : [];
  const eqhPools = primaryPools.filter((p) => p.kind === 'EQH');
  const eqlPools = primaryPools.filter((p) => p.kind === 'EQL');

  const evidence: EvidenceItem[] = [];
  const limitations: string[] = [];

  if (!primaryPart.providerValid) {
    limitations.push('Primary timeframe candles contain mixed providers and were rejected.');
  }
  if (precisionConfig.source === 'FALLBACK_DISPLAY_DECIMAL') {
    limitations.push(precisionConfig.note);
  }
  if (primaryPart.unconfirmedCandles.length > 0) {
    limitations.push(
      `${primaryPart.unconfirmedCandles.length} unconfirmed/in-progress ${input.primaryTimeframe} candle(s) excluded from confirmed sweeps (evaluated strictly as SWEEP_CANDIDATE only).`
    );
  }
  if (previousDay.status !== 'LOADED') {
    limitations.push(`PDH/PDL unavailable (${previousDay.status}): ${previousDay.note}`);
  }
  if (previousWeek.status !== 'LOADED') {
    limitations.push(`PWH/PWL unavailable (${previousWeek.status}): ${previousWeek.note}`);
  }
  const safeSessions = Array.isArray(sessions) ? sessions : [];
  const availableSessions = safeSessions.filter((s) => s.status === 'AVAILABLE');
  if (availableSessions.length === 0) {
    limitations.push(
      'UTC session highs/lows require loaded intraday M15/M30/H1 candles with sufficient completed bar coverage.'
    );
  }
  limitations.push(
    'Spot OTC markets lack centralized order-book depth; all BSL/SSL/EQH/EQL zones are inferred from price structure.'
  );

  if (primarySnap.nearestOverheadBsl) {
    evidence.push(
      Object.freeze({
        id: `ev_liq_bsl_${primarySnap.nearestOverheadBsl.id}`,
        module: 'LIQUIDITY',
        polarity: 'NEUTRAL',
        factor: `OVERHEAD_${primarySnap.nearestOverheadBsl.kind}`,
        detail: `Nearest overhead ${primarySnap.nearestOverheadBsl.kind} (${input.primaryTimeframe}) at ${formatPriceLabel(primarySnap.nearestOverheadBsl.price, dp)} [${primarySnap.nearestOverheadBsl.status}].`,
        price: primarySnap.nearestOverheadBsl.price,
        timestampUtc: primarySnap.nearestOverheadBsl.lastUpdatedUtc,
      })
    );
  }
  if (primarySnap.nearestUnderlyingSsl) {
    evidence.push(
      Object.freeze({
        id: `ev_liq_ssl_${primarySnap.nearestUnderlyingSsl.id}`,
        module: 'LIQUIDITY',
        polarity: 'NEUTRAL',
        factor: `UNDERLYING_${primarySnap.nearestUnderlyingSsl.kind}`,
        detail: `Nearest underlying ${primarySnap.nearestUnderlyingSsl.kind} (${input.primaryTimeframe}) at ${formatPriceLabel(primarySnap.nearestUnderlyingSsl.price, dp)} [${primarySnap.nearestUnderlyingSsl.status}].`,
        price: primarySnap.nearestUnderlyingSsl.price,
        timestampUtc: primarySnap.nearestUnderlyingSsl.lastUpdatedUtc,
      })
    );
  }

  for (const brk of primarySnap.breakCandidates.slice(-2)) {
    evidence.push(
      Object.freeze({
        id: `ev_liq_brk_${brk.id}`,
        module: 'LIQUIDITY',
        polarity: 'WARNING',
        factor: 'BREAK_CANDIDATE',
        detail: brk.explanation,
        price: brk.originalLiquidityPrice,
        timestampUtc: brk.candleTimestampUtc,
      })
    );
  }

  const latestConfirmedSweep = primarySnap.sweepEvents[primarySnap.sweepEvents.length - 1];
  if (latestConfirmedSweep) {
    evidence.push(
      Object.freeze({
        id: `ev_liq_evt_${latestConfirmedSweep.id}`,
        module: 'LIQUIDITY',
        polarity:
          latestConfirmedSweep.classification === 'CONFIRMED_SWEEP' ? 'WARNING' : 'SUPPORTING',
        factor: latestConfirmedSweep.classification,
        detail: latestConfirmedSweep.explanation,
        price: latestConfirmedSweep.originalLiquidityPrice,
        timestampUtc: latestConfirmedSweep.candleTimestampUtc,
      })
    );
  }

  return Object.freeze({
    symbol: input.symbol,
    primaryTimeframe: input.primaryTimeframe,
    provider: primaryPart.provider,
    providerValid: primaryPart.providerValid,
    parameterVersion: ANALYTICAL_PARAMETER_VERSION,
    parameters: params,
    precisionConfig,
    referencePrice,
    confirmedCandleCount: primaryPart.confirmedCandles.length,
    unconfirmedCandleCount: primaryPart.unconfirmedCandles.length,
    pools: primarySnap.pools,
    htfPools,
    ltfPools,
    byTimeframe,
    nearestOverheadBsl: primarySnap.nearestOverheadBsl,
    nearestUnderlyingSsl: primarySnap.nearestUnderlyingSsl,
    eqhPools,
    eqlPools,
    sweepEvents: primarySnap.sweepEvents,
    breakCandidates: primarySnap.breakCandidates,
    developingCandidates: primarySnap.developingCandidates,
    rejectedAdjacentSwings: primarySnap.rejectedAdjacentSwings,
    clusteringStats: primarySnap.clusteringStats,
    previousDay,
    previousWeek,
    sessions,
    inferredLiquidityDisclaimer: SPOT_OTC_LIQUIDITY_DISCLAIMER,
    evidence,
    limitations,
  });
}

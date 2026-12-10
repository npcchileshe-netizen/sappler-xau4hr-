import type { CandleStick } from '../../types/argon';
import type {
  ConfirmedSwingPivot,
  ContributingSwingRef,
  LiquidityLifecycleStatus,
  LiquidityParameters,
  LiquiditySide,
  LiquidityTransitionReason,
} from './types';

/**
 * Terminal immutable states in the 7-state liquidity lifecycle.
 * Once a pool enters any terminal state on a confirmed closed candle,
 * no subsequent closed or unconfirmed candle may ever mutate its status.
 */
export const LIQUIDITY_TERMINAL_STATES: ReadonlySet<LiquidityLifecycleStatus> = new Set([
  'CONFIRMED_SWEEP',
  'CONSUMED',
  'EXPIRED',
]);

export const DEFAULT_LIQUIDITY_PARAMS: LiquidityParameters = Object.freeze({
  eqToleranceAtrMult: 0.15,
  eqTolerancePricePct: 0.0012,
  minSwingBarGap: 3,
  minSweepDepthAtrMult: 0.10,
  breakoutBufferAtrMult: 0.08,
  testApproachAtrMult: 0.15,
  maxPoolAgeBars: 80,
  expireDistanceAtrMult: 5.0,
  minConfirmedBars: 15,
});

/**
 * Authoritative 7-state liquidity lifecycle transition graph.
 *
 * States:
 *   1. ACTIVE           — Pool intact; price has not yet approached within testBuffer.
 *   2. TESTED           — Price approached within testBuffer (or marginal noise poke reclaimed) without sweeping/breaking.
 *   3. SWEEP_CANDIDATE  — Ephemeral unconfirmed candle (`isComplete !== true`) penetrating beyond pool;
 *                         resolves deterministically once that bar closes (`isComplete === true`).
 *   4. BREAK_CANDIDATE  — Unresolved completed candle that closed marginally beyond pool (`0 < closeBeyond <= breakoutBuffer`);
 *                         next completed bar resolves into CONSUMED, CONFIRMED_SWEEP, or TESTED (or EXPIRED if stale).
 *   5. CONFIRMED_SWEEP  — Terminal: completed candle(s) penetrated >= sweepMinDepth and closed back inside pool.
 *   6. CONSUMED         — Terminal: decisive closed breakout (> breakoutBuffer) or follow-up closed acceptance beyond pool.
 *   7. EXPIRED          — Terminal: pool exceeded maxPoolAgeBars while trading >= expireDistanceAtrMult * ATR away.
 */
export const LIQUIDITY_STATE_TRANSITIONS: Readonly<
  Record<LiquidityLifecycleStatus, ReadonlyArray<LiquidityLifecycleStatus>>
> = Object.freeze({
  ACTIVE: Object.freeze<readonly LiquidityLifecycleStatus[]>([
    'TESTED',
    'SWEEP_CANDIDATE',
    'BREAK_CANDIDATE',
    'CONFIRMED_SWEEP',
    'CONSUMED',
    'EXPIRED',
  ]),
  TESTED: Object.freeze<readonly LiquidityLifecycleStatus[]>([
    'TESTED',
    'SWEEP_CANDIDATE',
    'BREAK_CANDIDATE',
    'CONFIRMED_SWEEP',
    'CONSUMED',
    'EXPIRED',
  ]),
  SWEEP_CANDIDATE: Object.freeze<readonly LiquidityLifecycleStatus[]>([
    'ACTIVE',
    'TESTED',
    'BREAK_CANDIDATE',
    'CONFIRMED_SWEEP',
    'CONSUMED',
    'EXPIRED',
  ]),
  BREAK_CANDIDATE: Object.freeze<readonly LiquidityLifecycleStatus[]>([
    'CONSUMED',
    'CONFIRMED_SWEEP',
    'TESTED',
    'EXPIRED',
  ]),
  CONFIRMED_SWEEP: Object.freeze<readonly LiquidityLifecycleStatus[]>([]),
  CONSUMED: Object.freeze<readonly LiquidityLifecycleStatus[]>([]),
  EXPIRED: Object.freeze<readonly LiquidityLifecycleStatus[]>([]),
});

export function isValidLiquidityTransition(
  from: LiquidityLifecycleStatus,
  to: LiquidityLifecycleStatus
): boolean {
  if (from === to && !LIQUIDITY_TERMINAL_STATES.has(from)) {
    return true;
  }
  return LIQUIDITY_STATE_TRANSITIONS[from].includes(to);
}

export interface CausalLiquidityThresholds {
  readonly eqTolerance: number;
  readonly sweepMinDepth: number;
  readonly breakoutBuffer: number;
  readonly testBuffer: number;
}

/**
 * Computes strictly causal ATR-adjusted and instrument-tick-aware tolerances at bar `t`.
 * Uses ONLY causal `barAtr` (Wilder ATR up to bar `t`) and `referencePrice` at bar `t`.
 */
export function computeCausalLiquidityThresholds(params: {
  readonly barAtr: number;
  readonly referencePrice: number;
  readonly tickSize: number;
  readonly liqParams: LiquidityParameters;
}): CausalLiquidityThresholds {
  const { barAtr, referencePrice, tickSize, liqParams } = params;
  const safeTick = Math.max(1e-8, tickSize);
  const safeAtr = Math.max(safeTick, Number.isFinite(barAtr) ? barAtr : safeTick);

  const atrBound = safeAtr * liqParams.eqToleranceAtrMult;
  const pctBound = Math.max(safeTick, Math.abs(referencePrice) * liqParams.eqTolerancePricePct);
  const eqTolerance = Math.max(3 * safeTick, Math.min(atrBound, pctBound));

  const sweepMinDepth = Math.max(safeTick, safeAtr * liqParams.minSweepDepthAtrMult);
  const breakoutBuffer = Math.max(safeTick, safeAtr * liqParams.breakoutBufferAtrMult);
  const testBuffer = Math.max(2 * safeTick, safeAtr * liqParams.testApproachAtrMult);

  return Object.freeze({
    eqTolerance,
    sweepMinDepth,
    breakoutBuffer,
    testBuffer,
  });
}

export interface ClosedBarTransitionInput {
  readonly currentStatus: LiquidityLifecycleStatus;
  readonly side: LiquiditySide;
  readonly poolPrice: number;
  readonly bar: CandleStick;
  readonly barIndex: number;
  readonly lastUpdatedIndex: number;
  readonly barAtr: number;
  readonly tickSize: number;
  readonly thresholds: CausalLiquidityThresholds;
  readonly liqParams: LiquidityParameters;
  readonly breakCandidateExtreme: number | null;
  readonly enableExpiry?: boolean;
}

export interface ClosedBarTransitionDecision {
  readonly fromStatus: LiquidityLifecycleStatus;
  readonly toStatus: LiquidityLifecycleStatus;
  readonly changed: boolean;
  readonly touched: boolean;
  readonly reason: LiquidityTransitionReason;
  readonly emitsEvent: 'CONFIRMED_SWEEP' | 'CONSUMED_BREAKOUT' | null;
  readonly clearsBreakCandidate: boolean;
  readonly entersBreakCandidate: boolean;
  readonly resolvedExtreme: number;
  readonly sweepDepth: number;
  readonly reclaimPrice: number | null;
  readonly invalidationLevel: number;
}

/**
 * Pure deterministic 7-state transition function for a single COMPLETED candle (`bar.isComplete === true`).
 * Zero look-ahead: inspects ONLY `bar`, `currentStatus`, `breakCandidateExtreme`, and causal `thresholds`.
 */
export function evaluateClosedBarTransition(
  input: ClosedBarTransitionInput
): ClosedBarTransitionDecision {
  const {
    currentStatus,
    side,
    poolPrice,
    bar,
    barIndex,
    lastUpdatedIndex,
    barAtr,
    tickSize,
    thresholds,
    liqParams,
    breakCandidateExtreme,
    enableExpiry = true,
  } = input;

  const baseNoOp = (
    reason: LiquidityTransitionReason,
    toStatus: LiquidityLifecycleStatus = currentStatus
  ): ClosedBarTransitionDecision =>
    Object.freeze({
      fromStatus: currentStatus,
      toStatus,
      changed: toStatus !== currentStatus,
      touched: false,
      reason,
      emitsEvent: null,
      clearsBreakCandidate: false,
      entersBreakCandidate: false,
      resolvedExtreme: side === 'BSL' ? bar.high : bar.low,
      sweepDepth: 0,
      reclaimPrice: null,
      invalidationLevel: poolPrice,
    });

  // Strict completion gate: incomplete or unknown-completion candles are NEVER evaluated as closed transitions
  if (bar.isComplete !== true) {
    return baseNoOp('UNCONFIRMED_BAR_GUARDED');
  }

  // Terminal states are strictly immutable
  if (LIQUIDITY_TERMINAL_STATES.has(currentStatus)) {
    return baseNoOp('TERMINAL_IMMUTABLE');
  }

  const { sweepMinDepth, breakoutBuffer, testBuffer } = thresholds;
  const isBsl = side === 'BSL';

  // --------------------------------------------------------------------------
  // 1. Resolve an existing unresolved `BREAK_CANDIDATE` on the next closed bar
  // --------------------------------------------------------------------------
  if (currentStatus === 'BREAK_CANDIDATE') {
    const heldBeyond = isBsl ? bar.close > poolPrice : bar.close < poolPrice;
    const combinedExtreme = isBsl
      ? Math.max(breakCandidateExtreme ?? bar.high, bar.high)
      : Math.min(breakCandidateExtreme ?? bar.low, bar.low);
    const peakDepth = isBsl
      ? Math.max(0, combinedExtreme - poolPrice)
      : Math.max(0, poolPrice - combinedExtreme);

    if (heldBeyond) {
      return Object.freeze({
        fromStatus: currentStatus,
        toStatus: 'CONSUMED',
        changed: true,
        touched: true,
        reason: 'BREAK_CANDIDATE_FOLLOW_THROUGH',
        emitsEvent: 'CONSUMED_BREAKOUT',
        clearsBreakCandidate: true,
        entersBreakCandidate: false,
        resolvedExtreme: combinedExtreme,
        sweepDepth: peakDepth,
        reclaimPrice: null,
        invalidationLevel: poolPrice,
      });
    }

    // Closed back inside the pool boundary
    if (peakDepth >= sweepMinDepth) {
      return Object.freeze({
        fromStatus: currentStatus,
        toStatus: 'CONFIRMED_SWEEP',
        changed: true,
        touched: true,
        reason: 'BREAK_CANDIDATE_RECLAIMED_SWEEP',
        emitsEvent: 'CONFIRMED_SWEEP',
        clearsBreakCandidate: true,
        entersBreakCandidate: false,
        resolvedExtreme: combinedExtreme,
        sweepDepth: peakDepth,
        reclaimPrice: bar.close,
        invalidationLevel: isBsl
          ? combinedExtreme + tickSize
          : Math.max(tickSize, combinedExtreme - tickSize),
      });
    }

    // Marginal noise poke (< sweepMinDepth) closed back inside -> downgrade cleanly to TESTED
    return Object.freeze({
      fromStatus: currentStatus,
      toStatus: 'TESTED',
      changed: true,
      touched: true,
      reason: 'BREAK_CANDIDATE_RECLAIMED_NOISE_TO_TESTED',
      emitsEvent: null,
      clearsBreakCandidate: true,
      entersBreakCandidate: false,
      resolvedExtreme: combinedExtreme,
      sweepDepth: peakDepth,
      reclaimPrice: bar.close,
      invalidationLevel: poolPrice,
    });
  }

  // --------------------------------------------------------------------------
  // 2. Standard closed-bar evaluation for ACTIVE / TESTED (or closing SWEEP_CANDIDATE)
  // --------------------------------------------------------------------------
  const decisiveBreak = isBsl
    ? bar.close > poolPrice + breakoutBuffer
    : bar.close < poolPrice - breakoutBuffer;

  if (decisiveBreak) {
    const extreme = isBsl ? bar.high : bar.low;
    const depth = isBsl ? Math.max(0, extreme - poolPrice) : Math.max(0, poolPrice - extreme);
    return Object.freeze({
      fromStatus: currentStatus,
      toStatus: 'CONSUMED',
      changed: true,
      touched: true,
      reason: 'DECISIVE_CLOSED_BREAKOUT',
      emitsEvent: 'CONSUMED_BREAKOUT',
      clearsBreakCandidate: false,
      entersBreakCandidate: false,
      resolvedExtreme: extreme,
      sweepDepth: depth,
      reclaimPrice: null,
      invalidationLevel: poolPrice,
    });
  }

  const marginalBreak = isBsl ? bar.close > poolPrice : bar.close < poolPrice;
  if (marginalBreak) {
    const extreme = isBsl ? bar.high : bar.low;
    const depth = isBsl ? Math.max(0, extreme - poolPrice) : Math.max(0, poolPrice - extreme);
    return Object.freeze({
      fromStatus: currentStatus,
      toStatus: 'BREAK_CANDIDATE',
      changed: true,
      touched: true,
      reason: 'MARGINAL_CLOSED_BREAK',
      emitsEvent: null,
      clearsBreakCandidate: false,
      entersBreakCandidate: true,
      resolvedExtreme: extreme,
      sweepDepth: depth,
      reclaimPrice: null,
      invalidationLevel: poolPrice,
    });
  }

  const confirmedSweep = isBsl
    ? bar.high >= poolPrice + sweepMinDepth && bar.close <= poolPrice
    : bar.low <= poolPrice - sweepMinDepth && bar.close >= poolPrice;

  if (confirmedSweep) {
    const extreme = isBsl ? bar.high : bar.low;
    const depth = isBsl ? extreme - poolPrice : poolPrice - extreme;
    return Object.freeze({
      fromStatus: currentStatus,
      toStatus: 'CONFIRMED_SWEEP',
      changed: true,
      touched: true,
      reason: 'CLOSED_BAR_SWEEP_RECLAIM',
      emitsEvent: 'CONFIRMED_SWEEP',
      clearsBreakCandidate: false,
      entersBreakCandidate: false,
      resolvedExtreme: extreme,
      sweepDepth: depth,
      reclaimPrice: bar.close,
      invalidationLevel: isBsl ? extreme + tickSize : Math.max(tickSize, extreme - tickSize),
    });
  }

  const approached = isBsl
    ? bar.high >= poolPrice - testBuffer
    : bar.low <= poolPrice + testBuffer;

  if (approached) {
    return Object.freeze({
      fromStatus: currentStatus,
      toStatus: 'TESTED',
      changed: currentStatus !== 'TESTED',
      touched: true,
      reason: 'APPROACH_TEST',
      emitsEvent: null,
      clearsBreakCandidate: false,
      entersBreakCandidate: false,
      resolvedExtreme: isBsl ? bar.high : bar.low,
      sweepDepth: 0,
      reclaimPrice: null,
      invalidationLevel: poolPrice,
    });
  }

  // 3. Causal expiration check when pool is aged and far from current price
  if (enableExpiry) {
    const age = barIndex - lastUpdatedIndex;
    const dist = Math.abs(bar.close - poolPrice);
    if (age >= liqParams.maxPoolAgeBars && dist >= liqParams.expireDistanceAtrMult * barAtr) {
      return Object.freeze({
        fromStatus: currentStatus,
        toStatus: 'EXPIRED',
        changed: true,
        touched: false,
        reason: 'AGED_AND_DISTANT_EXPIRY',
        emitsEvent: null,
        clearsBreakCandidate: false,
        entersBreakCandidate: false,
        resolvedExtreme: isBsl ? bar.high : bar.low,
        sweepDepth: 0,
        reclaimPrice: null,
        invalidationLevel: poolPrice,
      });
    }
  }

  // If a prior unconfirmed SWEEP_CANDIDATE closed without penetrating or approaching, it resolves cleanly to ACTIVE
  const resolvedFallbackStatus: LiquidityLifecycleStatus =
    currentStatus === 'SWEEP_CANDIDATE' ? 'ACTIVE' : currentStatus;
  return baseNoOp('NO_CHANGE', resolvedFallbackStatus);
}

export interface UnconfirmedBarTransitionInput {
  readonly currentStatus: LiquidityLifecycleStatus;
  readonly side: LiquiditySide;
  readonly poolPrice: number;
  readonly tailBar: CandleStick;
  readonly sweepMinDepth: number;
}

export interface UnconfirmedBarTransitionDecision {
  readonly fromStatus: LiquidityLifecycleStatus;
  readonly toStatus: LiquidityLifecycleStatus;
  readonly isSweepCandidate: boolean;
  readonly reason: LiquidityTransitionReason;
  readonly depth: number;
  readonly reclaimedSoFar: boolean;
}

/**
 * Pure evaluator for an incomplete / unknown-completion tail candle (`isComplete !== true`).
 * Strictly enforces:
 * - NEVER mutates terminal states (`CONFIRMED_SWEEP`, `CONSUMED`, `EXPIRED`).
 * - NEVER overwrites an already-closed unresolved `BREAK_CANDIDATE`.
 * - Can ONLY elevate `ACTIVE` or `TESTED` pools to `SWEEP_CANDIDATE`.
 */
export function evaluateUnconfirmedBarTransition(
  input: UnconfirmedBarTransitionInput
): UnconfirmedBarTransitionDecision {
  const { currentStatus, side, poolPrice, tailBar, sweepMinDepth } = input;

  if (currentStatus !== 'ACTIVE' && currentStatus !== 'TESTED') {
    return Object.freeze({
      fromStatus: currentStatus,
      toStatus: currentStatus,
      isSweepCandidate: false,
      reason: LIQUIDITY_TERMINAL_STATES.has(currentStatus) ? 'TERMINAL_IMMUTABLE' : 'NO_CHANGE',
      depth: 0,
      reclaimedSoFar: false,
    });
  }

  if (side === 'BSL' && tailBar.high >= poolPrice + sweepMinDepth) {
    return Object.freeze({
      fromStatus: currentStatus,
      toStatus: 'SWEEP_CANDIDATE',
      isSweepCandidate: true,
      reason: 'UNCONFIRMED_PENETRATION',
      depth: tailBar.high - poolPrice,
      reclaimedSoFar: tailBar.close <= poolPrice,
    });
  }

  if (side === 'SSL' && tailBar.low <= poolPrice - sweepMinDepth) {
    return Object.freeze({
      fromStatus: currentStatus,
      toStatus: 'SWEEP_CANDIDATE',
      isSweepCandidate: true,
      reason: 'UNCONFIRMED_PENETRATION',
      depth: poolPrice - tailBar.low,
      reclaimedSoFar: tailBar.close >= poolPrice,
    });
  }

  return Object.freeze({
    fromStatus: currentStatus,
    toStatus: currentStatus,
    isSweepCandidate: false,
    reason: 'NO_CHANGE',
    depth: 0,
    reclaimedSoFar: false,
  });
}

export interface ClusterablePoolView {
  readonly id: string;
  readonly side: LiquiditySide;
  readonly status: LiquidityLifecycleStatus;
  readonly price: number;
  readonly originatingSwings: ReadonlyArray<ContributingSwingRef>;
}

export interface AtrAdjustedClusterMatchResult<T extends ClusterablePoolView> {
  readonly outcome: 'MERGE_EQ_CLUSTER' | 'ADJACENT_OVERLAP_SUPPRESSED' | 'CREATE_NEW_POOL';
  readonly matchedPool: T | null;
  readonly priceDiff: number | null;
  readonly barGap: number | null;
}

/**
 * Checks whether any closed candle strictly between two confirmed swings already broke
 * decisively beyond the cluster boundary (only inspects bars strictly <= sw.candleIndex <= t).
 */
export function hasInterveningClosedBreakout(
  confirmedCandles: ReadonlyArray<CandleStick>,
  startIndexExclusive: number,
  endIndexExclusive: number,
  side: LiquiditySide,
  boundaryPrice: number,
  breakoutBuffer: number
): boolean {
  for (let i = startIndexExclusive + 1; i < endIndexExclusive; i++) {
    const bar = confirmedCandles[i];
    if (!bar) continue;
    if (side === 'BSL' && bar.close > boundaryPrice + breakoutBuffer) return true;
    if (side === 'SSL' && bar.close < boundaryPrice - breakoutBuffer) return true;
  }
  return false;
}

/**
 * Strictly causal ATR-adjusted clustering for EQH / EQL liquidity pools.
 * - Matches a newly confirmed swing (introduced at `sw.confirmedAtIndex === t`) against
 *   existing intact pools (`ACTIVE` or `TESTED` ONLY — never terminal or `BREAK_CANDIDATE`).
 * - Uses causal `eqTolerance` derived from Wilder ATR at bar `t` and instrument tick/price caps.
 * - Rejects immediately adjacent swings (`barGap < minSwingBarGap`) from forming false EQH/EQL.
 * - Rejects pairs separated by an intervening closed breakout beyond the boundary.
 */
export function findAtrAdjustedClusterMatch<T extends ClusterablePoolView>(params: {
  readonly swing: ConfirmedSwingPivot;
  readonly side: LiquiditySide;
  readonly existingPools: ReadonlyArray<T>;
  readonly confirmedCandles: ReadonlyArray<CandleStick>;
  readonly eqTolerance: number;
  readonly breakoutBuffer: number;
  readonly minSwingBarGap: number;
  readonly maxClusterSpanToleranceMult?: number;
}): AtrAdjustedClusterMatchResult<T> {
  const {
    swing,
    side,
    existingPools,
    confirmedCandles,
    eqTolerance,
    breakoutBuffer,
    minSwingBarGap,
    maxClusterSpanToleranceMult = 2.0,
  } = params;

  const effectiveMinGap = Math.max(3, Math.floor(minSwingBarGap));
  const maxClusterSpan = eqTolerance * Math.max(1, maxClusterSpanToleranceMult);

  let bestMatch: T | null = null;
  let bestDiff = Infinity;
  let bestGap: number | null = null;
  let bestLastSwingIndex = -1;

  let adjacentOverlap: T | null = null;
  let adjacentGap: number | null = null;
  let adjacentDiff: number | null = null;

  let immediatelyAdjacent: T | null = null;
  let immediatelyAdjacentGap: number | null = null;
  let immediatelyAdjacentDiff: number | null = null;

  let duplicatePool: T | null = null;

  for (const existing of existingPools) {
    if (existing.side !== side) continue;
    if (existing.originatingSwings.length === 0) continue;

    const priceDiff = Math.abs(swing.price - existing.price);

    // Unconditional duplicate pivot & immediately adjacent candle guard (across ALL pool statuses)
    if (existing.originatingSwings.some((s) => s.pivotId === swing.id)) {
      duplicatePool = existing;
      break;
    }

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

    if (minGapToPool <= 1) {
      if (
        !immediatelyAdjacent ||
        minGapToPool < (immediatelyAdjacentGap ?? Infinity) ||
        (minGapToPool === immediatelyAdjacentGap && priceDiff < (immediatelyAdjacentDiff ?? Infinity))
      ) {
        immediatelyAdjacent = existing;
        immediatelyAdjacentGap = minGapToPool;
        immediatelyAdjacentDiff = priceDiff;
      }
      continue;
    }

    if (existing.status !== 'ACTIVE' && existing.status !== 'TESTED') continue;
    if (priceDiff > eqTolerance) continue;

    if (minGapToPool < effectiveMinGap) {
      if (!adjacentOverlap || priceDiff < (adjacentDiff ?? Infinity)) {
        adjacentOverlap = existing;
        adjacentGap = minGapToPool;
        adjacentDiff = priceDiff;
      }
      continue;
    }

    const candidateSpread =
      Math.max(existingMaxPrice, swing.price) - Math.min(existingMinPrice, swing.price);
    if (candidateSpread > maxClusterSpan) continue;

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
      outcome: 'ADJACENT_OVERLAP_SUPPRESSED',
      matchedPool: duplicatePool,
      priceDiff: Math.abs(swing.price - duplicatePool.price),
      barGap: 0,
    });
  }

  if (immediatelyAdjacent) {
    return Object.freeze({
      outcome: 'ADJACENT_OVERLAP_SUPPRESSED',
      matchedPool: immediatelyAdjacent,
      priceDiff: immediatelyAdjacentDiff,
      barGap: immediatelyAdjacentGap,
    });
  }

  if (bestMatch) {
    return Object.freeze({
      outcome: 'MERGE_EQ_CLUSTER',
      matchedPool: bestMatch,
      priceDiff: bestDiff,
      barGap: bestGap,
    });
  }

  if (adjacentOverlap) {
    return Object.freeze({
      outcome: 'ADJACENT_OVERLAP_SUPPRESSED',
      matchedPool: adjacentOverlap,
      priceDiff: adjacentDiff,
      barGap: adjacentGap,
    });
  }

  return Object.freeze({
    outcome: 'CREATE_NEW_POOL',
    matchedPool: null,
    priceDiff: null,
    barGap: null,
  });
}

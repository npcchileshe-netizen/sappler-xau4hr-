import type {
  CandleStick,
  MarketBias,
  MarketProviderName,
  TimeframeCode,
} from '../../types/argon';
import {
  calculateWilderAtrSeries,
  computeIndicatorReadinessSnapshot,
  partitionCandlesByCompletion,
} from './indicatorCore';
import {
  ANALYTICAL_PARAMETER_VERSION,
  type ConfirmedStructureEvent,
  type ConfirmedSwingPivot,
  type DevelopingStructureObservation,
  type EvidenceItem,
  type MarketStructureAnalysis,
  type MarketStructureParameters,
  type StructuralReferenceLevel,
  type StructureEventType,
  type StructureRegime,
  type SwingClassification,
} from './types';

export const DEFAULT_MARKET_STRUCTURE_PARAMS: MarketStructureParameters = Object.freeze({
  leftBars: 2,
  rightBars: 2,
  equalBandAtrMult: 0.10,
  minProminenceAtrMult: 0.20,
  minConfirmedBars: 15,
});

export interface MarketStructureInput {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly candles: ReadonlyArray<CandleStick>;
  readonly provider?: MarketProviderName;
  readonly decimalPlaces?: number;
  readonly hasReliableVolumeHint?: boolean;
  readonly instrumentType?: string;
  readonly parameters?: Partial<MarketStructureParameters>;
}

interface MutableLevelState {
  readonly levelId: string;
  readonly pivotId: string;
  readonly side: 'HIGH' | 'LOW';
  readonly price: number;
  readonly candleIndex: number;
  readonly candleTimestampUtc: string;
  consumed: boolean;
  consumedByEventId: string | null;
  consumedAtUtc: string | null;
}

function freezeLevel(lvl: MutableLevelState | null): StructuralReferenceLevel | null {
  if (!lvl) return null;
  return Object.freeze({
    levelId: lvl.levelId,
    pivotId: lvl.pivotId,
    side: lvl.side,
    price: lvl.price,
    candleIndex: lvl.candleIndex,
    candleTimestampUtc: lvl.candleTimestampUtc,
    consumed: lvl.consumed,
    consumedByEventId: lvl.consumedByEventId,
    consumedAtUtc: lvl.consumedAtUtc,
  });
}

function getCandleUtc(c: CandleStick): string {
  if (typeof c.datetimeUtc === 'string' && c.datetimeUtc.trim().length > 0) {
    return c.datetimeUtc.trim();
  }
  return new Date(c.timestamp).toISOString().replace('T', ' ').slice(0, 19);
}

function formatNum(v: number, dp: number): string {
  return Number.isFinite(v) ? v.toFixed(dp) : '—';
}

/**
 * Pure, strictly causal, non-repainting Market Structure Engine (Module 1).
 *
 * Architectural invariants enforced:
 * 1. Confirmed historical swing pivots are immutable & append-only (never removed or rewritten).
 * 2. Same-side superseding extremes are appended with `isExtension: true` and `supersedesPivotId`.
 * 3. Every BOS / CHoCH event has a deterministic unique ID and permanently marks its broken level `consumed`,
 *    preventing duplicate firing when price stays beyond an already-broken structural level.
 * 4. After a CHoCH, regime enters `TRANSITIONAL` until a post-CHoCH swing forms and is broken by a confirming BOS.
 * 5. Candles with unknown or false `isComplete` are strictly excluded from confirmed history (`isComplete === true` only).
 * 6. Zero look-ahead: causal loop at step `t` reads strictly `confirmedCandles[0..t]`, guaranteeing prefix invariance.
 */
export function analyzeMarketStructure(input: MarketStructureInput): MarketStructureAnalysis {
  const dp = input.decimalPlaces ?? 2;
  const symClean = input.symbol.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const params: MarketStructureParameters = Object.freeze({
    ...DEFAULT_MARKET_STRUCTURE_PARAMS,
    ...(input.parameters ?? {}),
  });

  const partitioned = partitionCandlesByCompletion(input.candles, input.provider);
  const { confirmedCandles, unconfirmedCandles, provider, providerValid } = partitioned;

  const indicatorReadiness = computeIndicatorReadinessSnapshot({
    confirmedCandles,
    unconfirmedCandleCount: unconfirmedCandles.length,
    hasReliableVolumeHint: input.hasReliableVolumeHint,
    instrumentType: input.instrumentType,
  });

  const limitations: string[] = [
    `Confirmed swings require ${params.rightBars} completed candles after the pivot bar to prevent repainting (${params.rightBars}-bar causal confirmation latency).`,
  ];

  if (indicatorReadiness.volume.classification === 'UNAVAILABLE') {
    limitations.push('Provider volume is unavailable on this spot/FX feed; market structure is derived purely from verified OHLC price action.');
  }
  if (indicatorReadiness.atr14.readiness !== 'READY') {
    limitations.push(
      `ATR(14) status is ${indicatorReadiness.atr14.readiness} (${confirmedCandles.length}/${indicatorReadiness.atr14.fullWarmupBars} closed bars for full Wilder warm-up).`
    );
  }

  if (!providerValid) {
    return {
      symbol: input.symbol,
      timeframe: input.timeframe,
      provider,
      providerValid: false,
      parameterVersion: ANALYTICAL_PARAMETER_VERSION,
      parameters: params,
      confirmedCandleCount: 0,
      unconfirmedCandleCount: input.candles.length,
      regime: 'INSUFFICIENT_DATA',
      confirmedBias: 'NEUTRAL',
      transitionalDirection: null,
      summaryLabel: 'Mixed-Provider Series Rejected',
      reasoning:
        'Candles from multiple data providers were detected in a single series. Cross-provider mixing is blocked to preserve analytical integrity.',
      swings: Object.freeze([]),
      events: Object.freeze([]),
      latestEvent: null,
      activeHighLevel: null,
      activeLowLevel: null,
      protectedHigh: null,
      protectedLow: null,
      developing: Object.freeze({
        status: 'NONE',
        price: null,
        referencePrice: null,
        candleTimestampUtc: null,
        reason: 'Cross-provider candles rejected.',
        unconfirmedCandleCount: input.candles.length,
      }),
      indicatorReadiness,
      evidence: Object.freeze([
        {
          id: `ev_mix_${symClean}_${input.timeframe}`,
          module: 'MARKET_STRUCTURE',
          polarity: 'WARNING',
          factor: 'Single-Provider Integrity Violation',
          detail: 'Series contains candles from multiple providers; structure calculation halted.',
        },
      ]),
      limitations: Object.freeze(limitations),
    };
  }

  if (confirmedCandles.length < params.minConfirmedBars) {
    return {
      symbol: input.symbol,
      timeframe: input.timeframe,
      provider,
      providerValid: true,
      parameterVersion: ANALYTICAL_PARAMETER_VERSION,
      parameters: params,
      confirmedCandleCount: confirmedCandles.length,
      unconfirmedCandleCount: unconfirmedCandles.length,
      regime: 'INSUFFICIENT_DATA',
      confirmedBias: 'NEUTRAL',
      transitionalDirection: null,
      summaryLabel: `Insufficient Confirmed Bars (${confirmedCandles.length}/${params.minConfirmedBars})`,
      reasoning: `At least ${params.minConfirmedBars} completed candles (isComplete === true) are required before classifying confirmed ${input.timeframe} market structure.`,
      swings: Object.freeze([]),
      events: Object.freeze([]),
      latestEvent: null,
      activeHighLevel: null,
      activeLowLevel: null,
      protectedHigh: null,
      protectedLow: null,
      developing: Object.freeze({
        status: 'NONE',
        price: null,
        referencePrice: null,
        candleTimestampUtc:
          unconfirmedCandles.length > 0
            ? getCandleUtc(unconfirmedCandles[unconfirmedCandles.length - 1])
            : null,
        reason: `Awaiting ${params.minConfirmedBars - confirmedCandles.length} additional completed ${input.timeframe} candles.`,
        unconfirmedCandleCount: unconfirmedCandles.length,
      }),
      indicatorReadiness,
      evidence: Object.freeze([
        {
          id: `ev_insuff_${symClean}_${input.timeframe}`,
          module: 'MARKET_STRUCTURE',
          polarity: 'WARNING',
          factor: 'Insufficient Confirmed History',
          detail: `${confirmedCandles.length} completed candles loaded (${unconfirmedCandles.length} unconfirmed excluded). Need >= ${params.minConfirmedBars}.`,
        },
      ]),
      limitations: Object.freeze(limitations),
    };
  }

  // Strictly causal Wilder ATR(14) & True Range arrays aligned 1-to-1 with confirmedCandles[0..N-1]
  const atrResult = calculateWilderAtrSeries(confirmedCandles, 14);
  const { trueRanges, atrSeries } = atrResult;

  // Helper: strictly causal local volatility scale at index `t` (uses only indices <= t)
  const getCausalVolAt = (t: number): number => {
    const atrAtT = atrSeries[t];
    if (atrAtT !== null && atrAtT > 0) return atrAtT;
    const start = Math.max(0, t - 13);
    let sum = 0;
    let count = 0;
    for (let j = start; j <= t; j++) {
      sum += trueRanges[j];
      count += 1;
    }
    const avgTr = count > 0 ? sum / count : 0;
    return Math.max(avgTr, confirmedCandles[t].close * 0.0005, 1e-6);
  };

  // Append-only immutable historical arrays
  const swings: ConfirmedSwingPivot[] = [];
  const events: ConfirmedStructureEvent[] = [];
  const consumedLevelIds = new Set<string>();

  // Causal state-machine pointers
  let regime: StructureRegime = 'RANGING';
  let transitionalDirection: 'BULLISH' | 'BEARISH' | null = null;
  let lastChochIndex = -1;

  let lastConfirmedHigh: ConfirmedSwingPivot | null = null;
  let lastConfirmedLow: ConfirmedSwingPivot | null = null;

  let activeHighLevel: MutableLevelState | null = null;
  let activeLowLevel: MutableLevelState | null = null;
  let protectedHigh: MutableLevelState | null = null;
  let protectedLow: MutableLevelState | null = null;

  // Track deepest confirmed low since latest confirmed high (and highest high since latest low)
  // used strictly to anchor protected swings when a trend leg extends
  let lowestLowSinceLastHigh: MutableLevelState | null = null;
  let highestHighSinceLastLow: MutableLevelState | null = null;

  const { leftBars, rightBars, equalBandAtrMult, minProminenceAtrMult } = params;

  // Strictly causal single forward pass: at index `t`, ONLY confirmedCandles[0..t] exist.
  for (let t = 0; t < confirmedCandles.length; t++) {
    const bar = confirmedCandles[t];
    const barUtc = getCandleUtc(bar);
    const volAtT = getCausalVolAt(t);
    const equalTol = equalBandAtrMult * volAtT;
    const minProminence = minProminenceAtrMult * volAtT;

    // ------------------------------------------------------------------------
    // STEP 1: CAUSAL PIVOT CONFIRMATION AT CANDIDATE INDEX p = t - rightBars
    // ------------------------------------------------------------------------
    if (t >= leftBars + rightBars) {
      const p = t - rightBars;
      const cand = confirmedCandles[p];
      const candUtc = getCandleUtc(cand);

      let isLocalHigh = true;
      let isLocalLow = true;
      let windowMinLow = cand.low;
      let windowMaxHigh = cand.high;

      for (let j = p - leftBars; j <= p + rightBars; j++) {
        const ref = confirmedCandles[j];
        if (ref.low < windowMinLow) windowMinLow = ref.low;
        if (ref.high > windowMaxHigh) windowMaxHigh = ref.high;
        if (j === p) continue;
        if (j < p) {
          if (ref.high > cand.high) isLocalHigh = false;
          if (ref.low < cand.low) isLocalLow = false;
        } else {
          // Strict right-side inequality breaks equal-bar ties deterministically on the rightmost extreme
          if (ref.high >= cand.high) isLocalHigh = false;
          if (ref.low <= cand.low) isLocalLow = false;
        }
      }

      // Check Swing High confirmation
      if (isLocalHigh) {
        const refOppositePrice = lastConfirmedLow ? lastConfirmedLow.price : windowMinLow;
        const prominence = Math.max(0, cand.high - refOppositePrice);
        if (prominence >= minProminence) {
          let classification: SwingClassification = 'INITIAL_HIGH';
          if (lastConfirmedHigh) {
            if (cand.high > lastConfirmedHigh.price + equalTol) classification = 'HH';
            else if (cand.high < lastConfirmedHigh.price - equalTol) classification = 'LH';
            else classification = 'EH';
          }

          const lastAnySwing = swings.length > 0 ? swings[swings.length - 1] : null;
          const isExtension = lastAnySwing !== null && lastAnySwing.side === 'HIGH';
          const supersedesPivotId =
            isExtension && activeHighLevel && cand.high > activeHighLevel.price
              ? activeHighLevel.pivotId
              : null;

          const pivotId = `sw_${symClean}_${input.timeframe}_${cand.timestamp}_H`;
          const frozenPivot: ConfirmedSwingPivot = Object.freeze({
            id: pivotId,
            side: 'HIGH',
            classification,
            price: cand.high,
            candleIndex: p,
            confirmedAtIndex: t,
            timestamp: cand.timestamp,
            datetimeUtc: candUtc,
            confirmedAtUtc: barUtc,
            isExtension,
            supersedesPivotId,
            prominenceAtr: Number((prominence / Math.max(volAtT, 1e-6)).toFixed(2)),
            availableAtGenerationTime: true,
          });

          // IMMUTABLE APPEND ONLY — never mutates or deletes any earlier swing pivot
          swings.push(frozenPivot);
          lastConfirmedHigh = frozenPivot;

          const newHighLevel: MutableLevelState = {
            levelId: `lvl_${pivotId}`,
            pivotId,
            side: 'HIGH',
            price: cand.high,
            candleIndex: p,
            candleTimestampUtc: candUtc,
            consumed: false,
            consumedByEventId: null,
            consumedAtUtc: null,
          };

          // Update active high level:
          // - If alternating (not extension) or no active high yet or active high was consumed -> adopt new level.
          // - If same-side extension -> only supersede active high pointer when new high exceeds active high
          //   (preserving prior pivot immutably in swings[]).
          if (!isExtension || !activeHighLevel || activeHighLevel.consumed || cand.high > activeHighLevel.price) {
            activeHighLevel = newHighLevel;
          }

          if (!highestHighSinceLastLow || cand.high > highestHighSinceLastLow.price) {
            highestHighSinceLastLow = newHighLevel;
          }

          // If in BEARISH trend and a clean Lower High prints after a Low, it becomes the protected high
          if (regime === 'BEARISH' && !isExtension && classification === 'LH') {
            protectedHigh = newHighLevel;
          }
          // If no protectedHigh exists yet while bearish, seed it
          if (regime === 'BEARISH' && !protectedHigh) {
            protectedHigh = newHighLevel;
          }

          // Reset lowest-low tracker for the upcoming pullback leg
          lowestLowSinceLastHigh = null;
        }
      }

      // Check Swing Low confirmation
      if (isLocalLow) {
        const refOppositePrice = lastConfirmedHigh ? lastConfirmedHigh.price : windowMaxHigh;
        const prominence = Math.max(0, refOppositePrice - cand.low);
        if (prominence >= minProminence) {
          let classification: SwingClassification = 'INITIAL_LOW';
          if (lastConfirmedLow) {
            if (cand.low > lastConfirmedLow.price + equalTol) classification = 'HL';
            else if (cand.low < lastConfirmedLow.price - equalTol) classification = 'LL';
            else classification = 'EL';
          }

          const lastAnySwing = swings.length > 0 ? swings[swings.length - 1] : null;
          const isExtension = lastAnySwing !== null && lastAnySwing.side === 'LOW';
          const supersedesPivotId =
            isExtension && activeLowLevel && cand.low < activeLowLevel.price
              ? activeLowLevel.pivotId
              : null;

          const pivotId = `sw_${symClean}_${input.timeframe}_${cand.timestamp}_L`;
          const frozenPivot: ConfirmedSwingPivot = Object.freeze({
            id: pivotId,
            side: 'LOW',
            classification,
            price: cand.low,
            candleIndex: p,
            confirmedAtIndex: t,
            timestamp: cand.timestamp,
            datetimeUtc: candUtc,
            confirmedAtUtc: barUtc,
            isExtension,
            supersedesPivotId,
            prominenceAtr: Number((prominence / Math.max(volAtT, 1e-6)).toFixed(2)),
            availableAtGenerationTime: true,
          });

          // IMMUTABLE APPEND ONLY — never mutates or deletes any earlier swing pivot
          swings.push(frozenPivot);
          lastConfirmedLow = frozenPivot;

          const newLowLevel: MutableLevelState = {
            levelId: `lvl_${pivotId}`,
            pivotId,
            side: 'LOW',
            price: cand.low,
            candleIndex: p,
            candleTimestampUtc: candUtc,
            consumed: false,
            consumedByEventId: null,
            consumedAtUtc: null,
          };

          if (!isExtension || !activeLowLevel || activeLowLevel.consumed || cand.low < activeLowLevel.price) {
            activeLowLevel = newLowLevel;
          }

          if (!lowestLowSinceLastHigh || cand.low < lowestLowSinceLastHigh.price) {
            lowestLowSinceLastHigh = newLowLevel;
          }

          // If in BULLISH trend and a clean Higher Low prints after a High, it becomes the protected low
          if (regime === 'BULLISH' && !isExtension && classification === 'HL') {
            protectedLow = newLowLevel;
          }
          if (regime === 'BULLISH' && !protectedLow) {
            protectedLow = newLowLevel;
          }

          // Reset highest-high tracker for the upcoming rally leg
          highestHighSinceLastLow = null;
        }
      }
    }

    // ------------------------------------------------------------------------
    // STEP 2: CAUSAL BOS / CHOCH EVALUATION ON CLOSED BAR `t`
    // Consumed-level tracking prevents repeated firing when price stays beyond a broken level.
    // ------------------------------------------------------------------------
    const emitEvent = (
      type: StructureEventType,
      targetLevel: MutableLevelState,
      nextRegime: StructureRegime,
      explanation: string
    ) => {
      const eventId = `ev_${symClean}_${input.timeframe}_${bar.timestamp}_${type}`;
      const prevRegime = regime;

      targetLevel.consumed = true;
      targetLevel.consumedByEventId = eventId;
      targetLevel.consumedAtUtc = barUtc;
      consumedLevelIds.add(targetLevel.levelId);

      // Keep active/protected mirrors synchronized if they reference the same levelId
      if (activeHighLevel && activeHighLevel.levelId === targetLevel.levelId) {
        activeHighLevel.consumed = true;
        activeHighLevel.consumedByEventId = eventId;
        activeHighLevel.consumedAtUtc = barUtc;
      }
      if (activeLowLevel && activeLowLevel.levelId === targetLevel.levelId) {
        activeLowLevel.consumed = true;
        activeLowLevel.consumedByEventId = eventId;
        activeLowLevel.consumedAtUtc = barUtc;
      }
      if (protectedHigh && protectedHigh.levelId === targetLevel.levelId) {
        protectedHigh.consumed = true;
        protectedHigh.consumedByEventId = eventId;
        protectedHigh.consumedAtUtc = barUtc;
      }
      if (protectedLow && protectedLow.levelId === targetLevel.levelId) {
        protectedLow.consumed = true;
        protectedLow.consumedByEventId = eventId;
        protectedLow.consumedAtUtc = barUtc;
      }

      regime = nextRegime;

      events.push(
        Object.freeze({
          id: eventId,
          type,
          brokenLevelId: targetLevel.levelId,
          brokenPivotId: targetLevel.pivotId,
          brokenPrice: targetLevel.price,
          breakClosePrice: bar.close,
          candleIndex: t,
          timestamp: bar.timestamp,
          datetimeUtc: barUtc,
          regimeBefore: prevRegime,
          regimeAfter: nextRegime,
          availableAtGenerationTime: true,
          explanation,
        })
      );
      return nextRegime;
    };

    // 2A & 2B. Mutually exclusive per-bar closed-candle structural transition
    // Prevents same-bar fall-through from CHoCH into post-CHoCH confirmation
    let emittedThisBar = false;

    if (regime === 'BEARISH') {
      const upsideChochTarget = protectedHigh ?? activeHighLevel;
      if (
        upsideChochTarget &&
        !upsideChochTarget.consumed &&
        !consumedLevelIds.has(upsideChochTarget.levelId) &&
        bar.close > upsideChochTarget.price
      ) {
        // Requirement 1.6: CHoCH enters TRANSITIONAL until follow-up structural evidence confirms new direction
        transitionalDirection = 'BULLISH';
        lastChochIndex = t;
        regime = emitEvent(
          'CHOCH_BULLISH',
          upsideChochTarget,
          'TRANSITIONAL',
          `Confirmed ${input.timeframe} close (${formatNum(bar.close, dp)}) broke protected bearish swing high ${formatNum(upsideChochTarget.price, dp)} (${upsideChochTarget.candleTimestampUtc} UTC). Regime transitioned to TRANSITIONAL (bullish shift candidate awaiting follow-up BOS).`
        );
        if (lowestLowSinceLastHigh) {
          protectedLow = lowestLowSinceLastHigh;
        } else if (activeLowLevel) {
          protectedLow = activeLowLevel;
        }
        emittedThisBar = true;
      } else if (
        activeLowLevel &&
        !activeLowLevel.consumed &&
        !consumedLevelIds.has(activeLowLevel.levelId) &&
        bar.close < activeLowLevel.price
      ) {
        regime = emitEvent(
          'BOS_BEARISH',
          activeLowLevel,
          'BEARISH',
          `Confirmed ${input.timeframe} close (${formatNum(bar.close, dp)}) broke unconsumed swing low ${formatNum(activeLowLevel.price, dp)} (${activeLowLevel.candleTimestampUtc} UTC), continuing BEARISH structure.`
        );
        if (highestHighSinceLastLow) {
          protectedHigh = highestHighSinceLastLow;
        } else if (activeHighLevel) {
          protectedHigh = activeHighLevel;
        }
        emittedThisBar = true;
      }
    } else if (regime === 'BULLISH') {
      const downsideChochTarget = protectedLow ?? activeLowLevel;
      if (
        downsideChochTarget &&
        !downsideChochTarget.consumed &&
        !consumedLevelIds.has(downsideChochTarget.levelId) &&
        bar.close < downsideChochTarget.price
      ) {
        // Requirement 1.6: CHoCH enters TRANSITIONAL until follow-up structural evidence confirms new direction
        transitionalDirection = 'BEARISH';
        lastChochIndex = t;
        regime = emitEvent(
          'CHOCH_BEARISH',
          downsideChochTarget,
          'TRANSITIONAL',
          `Confirmed ${input.timeframe} close (${formatNum(bar.close, dp)}) broke protected bullish swing low ${formatNum(downsideChochTarget.price, dp)} (${downsideChochTarget.candleTimestampUtc} UTC). Regime transitioned to TRANSITIONAL (bearish shift candidate awaiting follow-up BOS).`
        );
        if (highestHighSinceLastLow) {
          protectedHigh = highestHighSinceLastLow;
        } else if (activeHighLevel) {
          protectedHigh = activeHighLevel;
        }
        emittedThisBar = true;
      } else if (
        activeHighLevel &&
        !activeHighLevel.consumed &&
        !consumedLevelIds.has(activeHighLevel.levelId) &&
        bar.close > activeHighLevel.price
      ) {
        regime = emitEvent(
          'BOS_BULLISH',
          activeHighLevel,
          'BULLISH',
          `Confirmed ${input.timeframe} close (${formatNum(bar.close, dp)}) broke unconsumed swing high ${formatNum(activeHighLevel.price, dp)} (${activeHighLevel.candleTimestampUtc} UTC), continuing BULLISH structure.`
        );
        if (lowestLowSinceLastHigh) {
          protectedLow = lowestLowSinceLastHigh;
        } else if (activeLowLevel) {
          protectedLow = activeLowLevel;
        }
        emittedThisBar = true;
      }
    } else if (regime === 'TRANSITIONAL' && transitionalDirection === 'BULLISH') {
      // Confirm new BULLISH trend ONLY when a fresh post-CHoCH swing high (>= lastChochIndex) is confirmed and broken
      if (
        activeHighLevel &&
        !activeHighLevel.consumed &&
        !consumedLevelIds.has(activeHighLevel.levelId) &&
        activeHighLevel.candleIndex >= lastChochIndex &&
        bar.close > activeHighLevel.price
      ) {
        transitionalDirection = null;
        regime = emitEvent(
          'BOS_BULLISH',
          activeHighLevel,
          'BULLISH',
          `Confirmed follow-up ${input.timeframe} BOS close (${formatNum(bar.close, dp)}) above post-CHoCH swing high ${formatNum(activeHighLevel.price, dp)} establishes BULLISH market structure.`
        );
        if (lowestLowSinceLastHigh) {
          protectedLow = lowestLowSinceLastHigh;
        } else if (activeLowLevel) {
          protectedLow = activeLowLevel;
        }
        emittedThisBar = true;
      } else {
        const failTarget = protectedLow ?? activeLowLevel;
        if (
          failTarget &&
          !failTarget.consumed &&
          !consumedLevelIds.has(failTarget.levelId) &&
          bar.close < failTarget.price
        ) {
          transitionalDirection = null;
          regime = emitEvent(
            'BOS_BEARISH',
            failTarget,
            'BEARISH',
            `Confirmed ${input.timeframe} close (${formatNum(bar.close, dp)}) broke ${formatNum(failTarget.price, dp)}, invalidating bullish transition and resuming BEARISH structure.`
          );
          if (highestHighSinceLastLow) {
            protectedHigh = highestHighSinceLastLow;
          } else if (activeHighLevel) {
            protectedHigh = activeHighLevel;
          }
          emittedThisBar = true;
        }
      }
    } else if (regime === 'TRANSITIONAL' && transitionalDirection === 'BEARISH') {
      // Confirm new BEARISH trend ONLY when a fresh post-CHoCH swing low (>= lastChochIndex) is confirmed and broken
      if (
        activeLowLevel &&
        !activeLowLevel.consumed &&
        !consumedLevelIds.has(activeLowLevel.levelId) &&
        activeLowLevel.candleIndex >= lastChochIndex &&
        bar.close < activeLowLevel.price
      ) {
        transitionalDirection = null;
        regime = emitEvent(
          'BOS_BEARISH',
          activeLowLevel,
          'BEARISH',
          `Confirmed follow-up ${input.timeframe} BOS close (${formatNum(bar.close, dp)}) below post-CHoCH swing low ${formatNum(activeLowLevel.price, dp)} establishes BEARISH market structure.`
        );
        if (highestHighSinceLastLow) {
          protectedHigh = highestHighSinceLastLow;
        } else if (activeHighLevel) {
          protectedHigh = activeHighLevel;
        }
        emittedThisBar = true;
      } else {
        const failTarget = protectedHigh ?? activeHighLevel;
        if (
          failTarget &&
          !failTarget.consumed &&
          !consumedLevelIds.has(failTarget.levelId) &&
          bar.close > failTarget.price
        ) {
          transitionalDirection = null;
          regime = emitEvent(
            'BOS_BULLISH',
            failTarget,
            'BULLISH',
            `Confirmed ${input.timeframe} close (${formatNum(bar.close, dp)}) broke ${formatNum(failTarget.price, dp)}, invalidating bearish transition and resuming BULLISH structure.`
          );
          if (lowestLowSinceLastHigh) {
            protectedLow = lowestLowSinceLastHigh;
          } else if (activeLowLevel) {
            protectedLow = activeLowLevel;
          }
          emittedThisBar = true;
        }
      }
    } else if (regime === 'RANGING') {
      if (
        activeHighLevel &&
        !activeHighLevel.consumed &&
        !consumedLevelIds.has(activeHighLevel.levelId) &&
        bar.close > activeHighLevel.price
      ) {
        regime = emitEvent(
          'BOS_BULLISH',
          activeHighLevel,
          'BULLISH',
          `Confirmed ${input.timeframe} close (${formatNum(bar.close, dp)}) broke unconsumed swing high ${formatNum(activeHighLevel.price, dp)} (${activeHighLevel.candleTimestampUtc} UTC), establishing BULLISH structure.`
        );
        if (lowestLowSinceLastHigh) {
          protectedLow = lowestLowSinceLastHigh;
        } else if (activeLowLevel) {
          protectedLow = activeLowLevel;
        }
        emittedThisBar = true;
      } else if (
        activeLowLevel &&
        !activeLowLevel.consumed &&
        !consumedLevelIds.has(activeLowLevel.levelId) &&
        bar.close < activeLowLevel.price
      ) {
        regime = emitEvent(
          'BOS_BEARISH',
          activeLowLevel,
          'BEARISH',
          `Confirmed ${input.timeframe} close (${formatNum(bar.close, dp)}) broke unconsumed swing low ${formatNum(activeLowLevel.price, dp)} (${activeLowLevel.candleTimestampUtc} UTC), establishing BEARISH structure.`
        );
        if (highestHighSinceLastLow) {
          protectedHigh = highestHighSinceLastLow;
        } else if (activeHighLevel) {
          protectedHigh = activeHighLevel;
        }
        emittedThisBar = true;
      }
    }

    void emittedThisBar;
  }

  // --------------------------------------------------------------------------
  // STEP 3: DEVELOPING (UNCONFIRMED) STRUCTURE OBSERVATION — STRICTLY SEPARATE
  // --------------------------------------------------------------------------
  const latestClosed = confirmedCandles[confirmedCandles.length - 1];
  const latestUnconfirmed =
    unconfirmedCandles.length > 0 ? unconfirmedCandles[unconfirmedCandles.length - 1] : null;

  let developing: DevelopingStructureObservation = Object.freeze({
    status: 'NONE',
    price: null,
    referencePrice: null,
    candleTimestampUtc: latestUnconfirmed ? getCandleUtc(latestUnconfirmed) : null,
    reason:
      unconfirmedCandles.length > 0
        ? `${unconfirmedCandles.length} unconfirmed/forming candle(s) isolated from confirmed structure; no structural boundary breach developing.`
        : 'All evaluated candles are confirmed; no pending developing breach.',
    unconfirmedCandleCount: unconfirmedCandles.length,
  });

  if (latestUnconfirmed) {
    const uncUtc = getCandleUtc(latestUnconfirmed);
    if (activeHighLevel && !activeHighLevel.consumed && latestUnconfirmed.close > activeHighLevel.price) {
      developing = Object.freeze({
        status: 'PROBING_HIGH_UNCONFIRMED',
        price: latestUnconfirmed.close,
        referencePrice: activeHighLevel.price,
        candleTimestampUtc: uncUtc,
        reason: `Unconfirmed/forming candle (${formatNum(latestUnconfirmed.close, dp)}) is trading above structural high ${formatNum(activeHighLevel.price, dp)} — NOT confirmed until candle closes.`,
        unconfirmedCandleCount: unconfirmedCandles.length,
      });
    } else if (activeLowLevel && !activeLowLevel.consumed && latestUnconfirmed.close < activeLowLevel.price) {
      developing = Object.freeze({
        status: 'PROBING_LOW_UNCONFIRMED',
        price: latestUnconfirmed.close,
        referencePrice: activeLowLevel.price,
        candleTimestampUtc: uncUtc,
        reason: `Unconfirmed/forming candle (${formatNum(latestUnconfirmed.close, dp)}) is trading below structural low ${formatNum(activeLowLevel.price, dp)} — NOT confirmed until candle closes.`,
        unconfirmedCandleCount: unconfirmedCandles.length,
      });
    }
  }

  // Check if latest closed candle wicked past an unconsumed structural level without a body close
  if (developing.status === 'NONE' && latestClosed) {
    const lcUtc = getCandleUtc(latestClosed);
    if (
      activeHighLevel &&
      !activeHighLevel.consumed &&
      latestClosed.high > activeHighLevel.price &&
      latestClosed.close <= activeHighLevel.price
    ) {
      developing = Object.freeze({
        status: 'WICK_TEST_NO_CLOSE',
        price: latestClosed.high,
        referencePrice: activeHighLevel.price,
        candleTimestampUtc: lcUtc,
        reason: `Latest closed candle wicked above structural high ${formatNum(activeHighLevel.price, dp)} (high ${formatNum(latestClosed.high, dp)}) but closed inside (${formatNum(latestClosed.close, dp)}) — NOT a confirmed BOS.`,
        unconfirmedCandleCount: unconfirmedCandles.length,
      });
    } else if (
      activeLowLevel &&
      !activeLowLevel.consumed &&
      latestClosed.low < activeLowLevel.price &&
      latestClosed.close >= activeLowLevel.price
    ) {
      developing = Object.freeze({
        status: 'WICK_TEST_NO_CLOSE',
        price: latestClosed.low,
        referencePrice: activeLowLevel.price,
        candleTimestampUtc: lcUtc,
        reason: `Latest closed candle wicked below structural low ${formatNum(activeLowLevel.price, dp)} (low ${formatNum(latestClosed.low, dp)}) but closed inside (${formatNum(latestClosed.close, dp)}) — NOT a confirmed BOS.`,
        unconfirmedCandleCount: unconfirmedCandles.length,
      });
    } else if (confirmedCandles.length > rightBars) {
      // Check trailing unconfirmed right-side window for a developing swing candidate
      const tailStart = Math.max(0, confirmedCandles.length - rightBars);
      const tail = confirmedCandles.slice(tailStart);
      const maxTail = tail.reduce((best, c) => (c.high > best.high ? c : best), tail[0]);
      const minTail = tail.reduce((best, c) => (c.low < best.low ? c : best), tail[0]);
      if (lastConfirmedHigh && maxTail.high > lastConfirmedHigh.price) {
        developing = Object.freeze({
          status: 'POTENTIAL_SWING_HIGH',
          price: maxTail.high,
          referencePrice: lastConfirmedHigh.price,
          candleTimestampUtc: getCandleUtc(maxTail),
          reason: `Potential new swing high at ${formatNum(maxTail.high, dp)} requires ${rightBars} subsequent closed bars to confirm.`,
          unconfirmedCandleCount: unconfirmedCandles.length,
        });
      } else if (lastConfirmedLow && minTail.low < lastConfirmedLow.price) {
        developing = Object.freeze({
          status: 'POTENTIAL_SWING_LOW',
          price: minTail.low,
          referencePrice: lastConfirmedLow.price,
          candleTimestampUtc: getCandleUtc(minTail),
          reason: `Potential new swing low at ${formatNum(minTail.low, dp)} requires ${rightBars} subsequent closed bars to confirm.`,
          unconfirmedCandleCount: unconfirmedCandles.length,
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // STEP 4: SUMMARY, CONFIRMED BIAS & TRANSPARENT EVIDENCE ARRAY
  // --------------------------------------------------------------------------
  const latestEvent = events.length > 0 ? events[events.length - 1] : null;
  const confirmedBias: MarketBias =
    regime === 'BULLISH' ? 'BULLISH' : regime === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';

  const recentFourClasses = swings.slice(-4).map((s) => s.classification).join(' → ');

  let summaryLabel = 'Sideways / Ranging Structure';
  let reasoning = `Evaluated ${confirmedCandles.length} confirmed ${input.timeframe} candles (${swings.length} immutable pivots). No unconsumed structural breakout has established a directional trend.`;

  if (regime === 'BULLISH') {
    summaryLabel = `Confirmed Bullish (${recentFourClasses || 'HH + HL'})`;
    reasoning = latestEvent
      ? `${latestEvent.explanation}${protectedLow ? ` Protected bullish low sits at ${formatNum(protectedLow.price, dp)}.` : ''}`
      : `Confirmed bullish swing sequence (${recentFourClasses}) with protected low at ${protectedLow ? formatNum(protectedLow.price, dp) : '—'}.`;
  } else if (regime === 'BEARISH') {
    summaryLabel = `Confirmed Bearish (${recentFourClasses || 'LH + LL'})`;
    reasoning = latestEvent
      ? `${latestEvent.explanation}${protectedHigh ? ` Protected bearish high sits at ${formatNum(protectedHigh.price, dp)}.` : ''}`
      : `Confirmed bearish swing sequence (${recentFourClasses}) with protected high at ${protectedHigh ? formatNum(protectedHigh.price, dp) : '—'}.`;
  } else if (regime === 'TRANSITIONAL') {
    summaryLabel = `Transitional (${transitionalDirection === 'BULLISH' ? 'Post-Bullish CHoCH' : 'Post-Bearish CHoCH'})`;
    reasoning = latestEvent
      ? `${latestEvent.explanation} Market remains TRANSITIONAL until a new post-CHoCH swing forms and breaks cleanly by candle close.`
      : 'Structure shifted via CHoCH and remains TRANSITIONAL pending follow-up BOS confirmation.';
  }

  const evidence: EvidenceItem[] = [];

  if (latestEvent) {
    evidence.push({
      id: `ms_ev_${latestEvent.id}`,
      module: 'MARKET_STRUCTURE',
      polarity:
        latestEvent.type.startsWith('CHOCH')
          ? 'WARNING'
          : 'SUPPORTING',
      factor: `Latest Structural Event: ${latestEvent.type.replace(/_/g, ' ')}`,
      detail: latestEvent.explanation,
      price: latestEvent.brokenPrice,
      timestampUtc: latestEvent.datetimeUtc,
    });
  }

  if (swings.length > 0) {
    const latestSwing = swings[swings.length - 1];
    evidence.push({
      id: `ms_sw_${latestSwing.id}`,
      module: 'MARKET_STRUCTURE',
      polarity: 'NEUTRAL',
      factor: `Recent Immutable Swing Chain (${swings.length} pivots)`,
      detail: `Sequence: ${recentFourClasses || latestSwing.classification}. Latest confirmed ${latestSwing.side.toLowerCase()} at ${formatNum(latestSwing.price, dp)} (${latestSwing.datetimeUtc} UTC)${latestSwing.isExtension ? ' [same-side extension preserving prior pivot]' : ''}.`,
      price: latestSwing.price,
      timestampUtc: latestSwing.datetimeUtc,
    });
  }

  if (regime === 'BULLISH' && protectedLow) {
    evidence.push({
      id: `ms_prot_low_${protectedLow.levelId}`,
      module: 'MARKET_STRUCTURE',
      polarity: 'SUPPORTING',
      factor: 'Protected Bullish Structure Floor',
      detail: `Bullish structure remains intact while confirmed ${input.timeframe} closes hold above protected low ${formatNum(protectedLow.price, dp)} (${protectedLow.candleTimestampUtc} UTC).`,
      price: protectedLow.price,
      timestampUtc: protectedLow.candleTimestampUtc,
    });
  } else if (regime === 'BEARISH' && protectedHigh) {
    evidence.push({
      id: `ms_prot_high_${protectedHigh.levelId}`,
      module: 'MARKET_STRUCTURE',
      polarity: 'SUPPORTING',
      factor: 'Protected Bearish Structure Ceiling',
      detail: `Bearish structure remains intact while confirmed ${input.timeframe} closes stay below protected high ${formatNum(protectedHigh.price, dp)} (${protectedHigh.candleTimestampUtc} UTC).`,
      price: protectedHigh.price,
      timestampUtc: protectedHigh.candleTimestampUtc,
    });
  }

  if (developing.status !== 'NONE') {
    evidence.push({
      id: `ms_dev_${symClean}_${input.timeframe}`,
      module: 'MARKET_STRUCTURE',
      polarity: 'WARNING',
      factor: `Developing (Unconfirmed): ${developing.status.replace(/_/g, ' ')}`,
      detail: developing.reason,
      price: developing.price ?? undefined,
      timestampUtc: developing.candleTimestampUtc,
    });
  }

  return Object.freeze({
    symbol: input.symbol,
    timeframe: input.timeframe,
    provider,
    providerValid: true,
    parameterVersion: ANALYTICAL_PARAMETER_VERSION,
    parameters: params,
    confirmedCandleCount: confirmedCandles.length,
    unconfirmedCandleCount: unconfirmedCandles.length,
    regime,
    confirmedBias,
    transitionalDirection,
    summaryLabel,
    reasoning,
    swings: Object.freeze(swings),
    events: Object.freeze(events),
    latestEvent,
    activeHighLevel: freezeLevel(activeHighLevel),
    activeLowLevel: freezeLevel(activeLowLevel),
    protectedHigh: freezeLevel(protectedHigh),
    protectedLow: freezeLevel(protectedLow),
    developing,
    indicatorReadiness,
    evidence: Object.freeze(evidence),
    limitations: Object.freeze(limitations),
  });
}

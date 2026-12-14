import type { CandleStick, MarketBias, MarketProviderName, TimeframeCode } from '../../types/argon';
import { calculateWilderAtrSeries, partitionCandlesByCompletion } from './indicatorCore';
import { resolveInstrumentPrecision } from './instrumentPrecision';
import {
  ANALYTICAL_PARAMETER_VERSION,
  type AmdAnalysis,
  type AmdClassification,
  type AmdEvidenceQuality,
  type AmdInvolvedLiquidityEvent,
  type AmdRangeBounds,
  type EvidenceItem,
  type LiquidityAnalysis,
  type LiquiditySweepEvent,
  type MarketStructureAnalysis,
  type SupportResistanceAnalysis,
} from './types';

export const AMD_HYPOTHESIS_DISCLAIMER =
  'AMD (Accumulation, Manipulation, Distribution) is an evidence-based price-action hypothesis derived from confirmed structure, bounded S&R zones, and inferred OTC liquidity events — never a guaranteed institutional order-flow footprint.';

export interface AmdAnalysisInput {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly candles: ReadonlyArray<CandleStick>;
  readonly provider?: MarketProviderName;
  readonly decimalPlaces?: number;
  readonly marketStructure: MarketStructureAnalysis;
  readonly supportResistance?: SupportResistanceAnalysis;
  readonly liquidity?: LiquidityAnalysis;
}

function roundTo(val: number, dp: number): number {
  const f = Math.pow(10, Math.max(0, Math.min(6, dp)));
  return Math.round(val * f) / f;
}

function fmt(val: number, dp: number): string {
  return Number.isFinite(val) ? val.toFixed(Math.max(0, Math.min(6, dp))) : '—';
}

function toInvolvedLiquidityEvent(evt: LiquiditySweepEvent): AmdInvolvedLiquidityEvent {
  return Object.freeze({
    eventId: evt.id,
    poolId: evt.poolId,
    kind: evt.kind,
    side: evt.side,
    classification: evt.classification,
    price: evt.originalLiquidityPrice,
    sweepDepthAtr: evt.sweepDepthAtr,
    candleTimestampUtc: evt.candleTimestampUtc,
    explanation: evt.explanation,
  });
}

/**
 * Strictly causal Module 4: Accumulation–Manipulation–Distribution (AMD) Engine.
 *
 * Consumes Module 1 (Market Structure), Module 2 (Support & Resistance), and
 * Module 3 (7-State Liquidity) strictly on confirmed closed candles (quarantining
 * developing tail candles into POTENTIAL_MANIPULATION only).
 *
 * Never forces the market into an AMD stage when price action is ambiguous;
 * returns `NO_CLEAR_AMD_PATTERN` honestly whenever evidence is weak or conflicting.
 */
export function analyzeAmd(input: AmdAnalysisInput): AmdAnalysis {
  const precision = resolveInstrumentPrecision({
    symbol: input.symbol,
    displayDecimalPlaces: input.decimalPlaces,
  });
  const dp = precision.displayDecimalPlaces;

  const { confirmedCandles, unconfirmedCandles, provider, providerValid } =
    partitionCandlesByCompletion(input.candles, input.provider);

  if (!providerValid || confirmedCandles.length < 15) {
    return Object.freeze({
      symbol: input.symbol,
      timeframe: input.timeframe,
      provider,
      providerValid,
      parameterVersion: ANALYTICAL_PARAMETER_VERSION,
      confirmedCandleCount: confirmedCandles.length,
      unconfirmedCandleCount: unconfirmedCandles.length,
      classification: 'NO_CLEAR_AMD_PATTERN',
      evidenceQuality: 'WEAK',
      directionalInterpretation: 'NEUTRAL',
      rangeBounds: null,
      involvedLiquidityEvent: null,
      summary: !providerValid
        ? 'AMD analysis rejected due to mixed-provider candle series.'
        : `Insufficient confirmed ${input.timeframe} history (${confirmedCandles.length}/15 closed bars) to evaluate Accumulation, Manipulation, or Distribution.`,
      supportingEvidence: Object.freeze([]),
      invalidatingConditions: Object.freeze([
        'Requires at least 15 completed single-provider candles before AMD range or expansion hypotheses can be evaluated.',
      ]),
      nextEventToWatch: `Wait for at least 15 confirmed ${input.timeframe} candles to establish structural swings and ATR baseline.`,
      hypothesisDisclaimer: AMD_HYPOTHESIS_DISCLAIMER,
      evidence: Object.freeze([]),
      limitations: Object.freeze([
        !providerValid
          ? 'Mixed-provider candle input rejected.'
          : `Only ${confirmedCandles.length} confirmed candles available (minimum 15 required).`,
      ]),
      availableAtGenerationTime: true,
    });
  }

  const atrCalc = calculateWilderAtrSeries(confirmedCandles, 14);
  const lastIdx = confirmedCandles.length - 1;
  const lastClosed = confirmedCandles[lastIdx];
  const lastAtr =
    atrCalc.latest !== null && Number.isFinite(atrCalc.latest) && atrCalc.latest > 0
      ? atrCalc.latest
      : Math.max(
          precision.tickSize,
          confirmedCandles
            .slice(-14)
            .reduce((acc, c) => acc + Math.max(precision.tickSize, c.high - c.low), 0) /
            Math.min(14, confirmedCandles.length)
        );

  const ms = input.marketStructure;
  const sr = input.supportResistance;
  const liq = input.liquidity;

  // ---------------------------------------------------------------------------
  // 1. Causal Range / Compression Assessment (strictly confirmed bars)
  // ---------------------------------------------------------------------------
  // Evaluate a baseline consolidation window ending either at `lastIdx` (current range)
  // or just before a recent breakout/expansion (lookback shift 1..6 bars).
  const evaluateWindow = (startIdx: number, endIdx: number): AmdRangeBounds | null => {
    const slice = confirmedCandles.slice(startIdx, endIdx + 1);
    if (slice.length < 8) return null;
    let hi = -Infinity;
    let lo = Infinity;
    for (const c of slice) {
      if (c.high > hi) hi = c.high;
      if (c.low < lo) lo = c.low;
    }
    const width = Math.max(precision.tickSize, hi - lo);
    const widthAtr = Number((width / Math.max(precision.tickSize, lastAtr)).toFixed(2));
    const netMove = Math.abs(slice[slice.length - 1].close - slice[0].open);
    let pathLen = 0;
    for (let i = 1; i < slice.length; i++) {
      pathLen += Math.abs(slice[i].close - slice[i - 1].close);
    }
    const efficiencyRatio =
      pathLen > precision.tickSize ? Number((netMove / pathLen).toFixed(3)) : 0;

    const reactionBand = Math.max(precision.tickSize * 3, Math.min(width * 0.22, lastAtr * 0.35));
    let upperReactionCount = 0;
    let lowerReactionCount = 0;
    let lastUpperBar = -10;
    let lastLowerBar = -10;
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      if (hi - c.high <= reactionBand && i - lastUpperBar >= 2) {
        upperReactionCount += 1;
        lastUpperBar = i;
      }
      if (c.low - lo <= reactionBand && i - lastLowerBar >= 2) {
        lowerReactionCount += 1;
        lastLowerBar = i;
      }
    }

    const pools = liq?.pools ?? [];
    const hasBslNearTop = pools.some(
      (p) =>
        p.side === 'BSL' &&
        Math.abs(p.price - hi) <= lastAtr * 0.75 &&
        (p.status === 'ACTIVE' || p.status === 'TESTED' || p.kind === 'EQH')
    );
    const hasSslNearBottom = pools.some(
      (p) =>
        p.side === 'SSL' &&
        Math.abs(p.price - lo) <= lastAtr * 0.75 &&
        (p.status === 'ACTIVE' || p.status === 'TESTED' || p.kind === 'EQL')
    );

    const compressed = widthAtr <= 4.2 && efficiencyRatio <= 0.38;
    const repeatedBoundaries = upperReactionCount >= 2 && lowerReactionCount >= 2;

    let classificationBasis: 'ACCUMULATION_HYPOTHESIS' | 'SIMPLE_RANGE' | 'NONE' = 'NONE';
    let rationale = 'Price action shows directional progress rather than compressed range behaviour.';

    if (compressed && repeatedBoundaries && (hasBslNearTop || hasSslNearBottom)) {
      classificationBasis = 'ACCUMULATION_HYPOTHESIS';
      rationale = `Compressed ${slice.length}-bar range (${fmt(lo, dp)}–${fmt(hi, dp)}, ${widthAtr.toFixed(2)}x ATR, efficiency ${efficiencyRatio.toFixed(2)}) with ${upperReactionCount} upper and ${lowerReactionCount} lower reactions plus resting liquidity near range boundaries.`;
    } else if (compressed && (repeatedBoundaries || (upperReactionCount >= 2 || lowerReactionCount >= 2))) {
      classificationBasis = 'SIMPLE_RANGE';
      rationale = `Sideways ${slice.length}-bar range (${fmt(lo, dp)}–${fmt(hi, dp)}, ${widthAtr.toFixed(2)}x ATR, efficiency ${efficiencyRatio.toFixed(2)}) without balanced liquidity clustering on both sides — treated as a simple range rather than confirmed institutional accumulation.`;
    }

    return Object.freeze({
      high: roundTo(hi, dp),
      low: roundTo(lo, dp),
      midpoint: roundTo((hi + lo) / 2, dp),
      width: roundTo(width, dp),
      widthAtr,
      startIndex: startIdx,
      endIndex: endIdx,
      barCount: slice.length,
      upperReactionCount,
      lowerReactionCount,
      efficiencyRatio,
      classificationBasis,
      rationale,
    });
  };

  const currentWindowLen = Math.min(20, Math.max(10, Math.floor(confirmedCandles.length * 0.4)));
  const currentRange = evaluateWindow(Math.max(0, lastIdx - currentWindowLen + 1), lastIdx);

  // Also check a pre-expansion consolidation window ending 4..7 bars earlier (for Distribution detection)
  const preExpansionEnd = Math.max(10, lastIdx - 4);
  const preExpansionStart = Math.max(0, preExpansionEnd - 15);
  const priorRange =
    lastIdx >= 16 ? evaluateWindow(preExpansionStart, preExpansionEnd) : null;

  // ---------------------------------------------------------------------------
  // 2. Recent Liquidity Events & Structural Events (strictly causal)
  // ---------------------------------------------------------------------------
  const recentSweepWindow = 10;
  const safeSweepEvents = Array.isArray(liq?.sweepEvents) ? liq.sweepEvents : [];
  const confirmedSweeps = safeSweepEvents.filter(
    (e) =>
      e.classification === 'CONFIRMED_SWEEP' &&
      lastIdx - e.candleIndex <= recentSweepWindow
  );
  const latestConfirmedSweep =
    confirmedSweeps.length > 0 ? confirmedSweeps[confirmedSweeps.length - 1] : null;

  const recentConsumedBreakouts = safeSweepEvents.filter(
    (e) =>
      e.classification === 'CONSUMED_BREAKOUT' &&
      lastIdx - e.candleIndex <= recentSweepWindow
  );
  const latestConsumedBreakout =
    recentConsumedBreakouts.length > 0
      ? recentConsumedBreakouts[recentConsumedBreakouts.length - 1]
      : null;

  const safeBreakCandidates = Array.isArray(liq?.breakCandidates) ? liq.breakCandidates : [];
  const latestBreakCandidate =
    safeBreakCandidates.length > 0
      ? safeBreakCandidates[safeBreakCandidates.length - 1]
      : null;

  const safeDevelopingCandidates = Array.isArray(liq?.developingCandidates)
    ? liq.developingCandidates
    : [];
  const latestDevelopingSweep =
    safeDevelopingCandidates.length > 0
      ? safeDevelopingCandidates[safeDevelopingCandidates.length - 1]
      : null;

  const latestStructEvent = ms.latestEvent;
  const structEventRecency = latestStructEvent ? lastIdx - latestStructEvent.candleIndex : Infinity;
  const latestStructDirection: MarketBias | null = latestStructEvent
    ? latestStructEvent.type === 'BOS_BULLISH' || latestStructEvent.type === 'CHOCH_BULLISH'
      ? 'BULLISH'
      : 'BEARISH'
    : null;

  // Check if recent 3-6 closed bars show strong directional expansion beyond prior range or structural break
  const recentBars = confirmedCandles.slice(Math.max(0, lastIdx - 5));
  const bullishClosesCount = recentBars.filter((c) => c.close > c.open).length;
  const bearishClosesCount = recentBars.filter((c) => c.close < c.open).length;
  const recentDisplacement = lastClosed.close - recentBars[0].open;
  const recentDisplacementAtr = Number(
    (Math.abs(recentDisplacement) / Math.max(precision.tickSize, lastAtr)).toFixed(2)
  );

  // Check failed breakout / rejection against S&R or range boundary on last 3 closed bars
  const last3 = confirmedCandles.slice(-3);
  const hadRangeFalseBreakUp =
    priorRange !== null &&
    last3.some(
      (c) =>
        c.high > priorRange.high + lastAtr * 0.08 &&
        c.close <= priorRange.high
    );
  const hadRangeFalseBreakDown =
    priorRange !== null &&
    last3.some(
      (c) =>
        c.low < priorRange.low - lastAtr * 0.08 &&
        c.close >= priorRange.low
    );

  // ---------------------------------------------------------------------------
  // 3. Causal AMD Classification Decision Logic (Evidence-Based — Never Forced)
  // ---------------------------------------------------------------------------
  let classification: AmdClassification = 'NO_CLEAR_AMD_PATTERN';
  let evidenceQuality: AmdEvidenceQuality = 'WEAK';
  let directionalInterpretation: MarketBias = 'NEUTRAL';
  let activeRange: AmdRangeBounds | null = currentRange;
  let involvedEvent: AmdInvolvedLiquidityEvent | null = null;
  const supportingEvidence: string[] = [];
  const invalidatingConditions: string[] = [];
  let nextEventToWatch = '';
  let summary = '';

  // Check A: BULLISH or BEARISH DISTRIBUTION (directional expansion after BOS/CHoCH / range breakout / sweep)
  const bullExpansionConfirmed =
    (ms.confirmedBias === 'BULLISH' ||
      (latestStructDirection === 'BULLISH' && structEventRecency <= 12)) &&
    recentDisplacement > lastAtr * 0.85 &&
    bullishClosesCount >= 3 &&
    (priorRange !== null
      ? lastClosed.close > priorRange.high
      : latestConsumedBreakout?.side === 'BSL' ||
        (latestStructDirection === 'BULLISH' && structEventRecency <= 8));

  const bearExpansionConfirmed =
    (ms.confirmedBias === 'BEARISH' ||
      (latestStructDirection === 'BEARISH' && structEventRecency <= 12)) &&
    recentDisplacement < -lastAtr * 0.85 &&
    bearishClosesCount >= 3 &&
    (priorRange !== null
      ? lastClosed.close < priorRange.low
      : latestConsumedBreakout?.side === 'SSL' ||
        (latestStructDirection === 'BEARISH' && structEventRecency <= 8));

  // Verify whether a very recent CONFIRMED_SWEEP contradicts distribution (i.e. price just swept and reversed!)
  const freshSweepAge = latestConfirmedSweep ? lastIdx - latestConfirmedSweep.candleIndex : Infinity;
  const freshSweepOpposesBull =
    latestConfirmedSweep !== null &&
    freshSweepAge <= 4 &&
    latestConfirmedSweep.side === 'BSL' &&
    lastClosed.close < latestConfirmedSweep.originalLiquidityPrice;
  const freshSweepOpposesBear =
    latestConfirmedSweep !== null &&
    freshSweepAge <= 4 &&
    latestConfirmedSweep.side === 'SSL' &&
    lastClosed.close > latestConfirmedSweep.originalLiquidityPrice;

  if (bullExpansionConfirmed && !freshSweepOpposesBull) {
    classification = 'BULLISH_DISTRIBUTION';
    directionalInterpretation = 'BULLISH';
    activeRange = priorRange ?? currentRange;
    involvedEvent = latestConfirmedSweep?.side === 'SSL'
      ? toInvolvedLiquidityEvent(latestConfirmedSweep)
      : latestConsumedBreakout?.side === 'BSL'
        ? toInvolvedLiquidityEvent(latestConsumedBreakout)
        : null;

    supportingEvidence.push(
      `Confirmed bullish expansion of +${recentDisplacementAtr.toFixed(2)}x ATR across recent closed ${input.timeframe} bars (${bullishClosesCount}/${recentBars.length} bullish closes).`
    );
    if (latestStructEvent && latestStructDirection === 'BULLISH') {
      supportingEvidence.push(
        `Backed by confirmed bullish ${latestStructEvent.type} above ${fmt(latestStructEvent.brokenPrice, dp)} at ${latestStructEvent.datetimeUtc} UTC.`
      );
    }
    if (priorRange && lastClosed.close > priorRange.high) {
      supportingEvidence.push(
        `Closed decisively above the prior consolidation upper boundary (${fmt(priorRange.high, dp)}).`
      );
    }
    if (involvedEvent) {
      supportingEvidence.push(involvedEvent.explanation);
    }

    evidenceQuality =
      supportingEvidence.length >= 3 && ms.confirmedBias === 'BULLISH' ? 'STRONG' : 'MODERATE';

    const invPrice =
      ms.protectedLow?.price ?? priorRange?.low ?? sr?.nearestSupport?.zoneLow ?? lastClosed.low;
    invalidatingConditions.push(
      `Closed ${input.timeframe} candle back below structural support / prior range invalidation (${fmt(invPrice, dp)}) negates the bullish distribution hypothesis.`
    );
    if (sr?.nearestResistance) {
      invalidatingConditions.push(
        `Aggressive rejection or BSL sweep at overhead resistance (${fmt(sr.nearestResistance.zoneLow, dp)}–${fmt(sr.nearestResistance.zoneHigh, dp)}) could stall expansion.`
      );
    }
    nextEventToWatch = sr?.nearestResistance
      ? `Watch for controlled pullback/retest above ${fmt(priorRange?.high ?? sr?.nearestSupport?.zoneHigh ?? lastClosed.close - lastAtr * 0.5, dp)} or continuation toward resistance near ${fmt(sr.nearestResistance.centerPrice, dp)}.`
      : `Watch for a healthy retest holding above ${fmt(priorRange?.high ?? ms.protectedLow?.price ?? lastClosed.low, dp)} to confirm sustained bullish distribution.`;
    summary = `Price shows evidence of Bullish Distribution on ${input.timeframe}: directional upside expansion (+${recentDisplacementAtr.toFixed(2)}x ATR) supported by confirmed bullish structure${priorRange ? ` above the ${fmt(priorRange.low, dp)}–${fmt(priorRange.high, dp)} range` : ''}.`;
  } else if (bearExpansionConfirmed && !freshSweepOpposesBear) {
    classification = 'BEARISH_DISTRIBUTION';
    directionalInterpretation = 'BEARISH';
    activeRange = priorRange ?? currentRange;
    involvedEvent = latestConfirmedSweep?.side === 'BSL'
      ? toInvolvedLiquidityEvent(latestConfirmedSweep)
      : latestConsumedBreakout?.side === 'SSL'
        ? toInvolvedLiquidityEvent(latestConsumedBreakout)
        : null;

    supportingEvidence.push(
      `Confirmed bearish expansion of -${recentDisplacementAtr.toFixed(2)}x ATR across recent closed ${input.timeframe} bars (${bearishClosesCount}/${recentBars.length} bearish closes).`
    );
    if (latestStructEvent && latestStructDirection === 'BEARISH') {
      supportingEvidence.push(
        `Backed by confirmed bearish ${latestStructEvent.type} below ${fmt(latestStructEvent.brokenPrice, dp)} at ${latestStructEvent.datetimeUtc} UTC.`
      );
    }
    if (priorRange && lastClosed.close < priorRange.low) {
      supportingEvidence.push(
        `Closed decisively below the prior consolidation lower boundary (${fmt(priorRange.low, dp)}).`
      );
    }
    if (involvedEvent) {
      supportingEvidence.push(involvedEvent.explanation);
    }

    evidenceQuality =
      supportingEvidence.length >= 3 && ms.confirmedBias === 'BEARISH' ? 'STRONG' : 'MODERATE';

    const invPrice =
      ms.protectedHigh?.price ?? priorRange?.high ?? sr?.nearestResistance?.zoneHigh ?? lastClosed.high;
    invalidatingConditions.push(
      `Closed ${input.timeframe} candle back above structural resistance / prior range invalidation (${fmt(invPrice, dp)}) negates the bearish distribution hypothesis.`
    );
    if (sr?.nearestSupport) {
      invalidatingConditions.push(
        `Strong SSL sweep and reclaim at underlying support (${fmt(sr.nearestSupport.zoneLow, dp)}–${fmt(sr.nearestSupport.zoneHigh, dp)}) could exhaust downside distribution.`
      );
    }
    nextEventToWatch = sr?.nearestSupport
      ? `Watch for a failed relief retest beneath ${fmt(priorRange?.low ?? sr?.nearestResistance?.zoneLow ?? lastClosed.close + lastAtr * 0.5, dp)} or continuation toward support near ${fmt(sr.nearestSupport.centerPrice, dp)}.`
      : `Watch for bearish follow-through or retest rejection below ${fmt(priorRange?.low ?? ms.protectedHigh?.price ?? lastClosed.high, dp)}.`;
    summary = `Price shows evidence of Bearish Distribution on ${input.timeframe}: directional downside expansion (-${recentDisplacementAtr.toFixed(2)}x ATR) aligned with confirmed bearish structure${priorRange ? ` below the ${fmt(priorRange.low, dp)}–${fmt(priorRange.high, dp)} range` : ''}.`;
  } else if (latestConfirmedSweep) {
    // Check B: CONFIRMED MANIPULATION (completed-candle liquidity sweep + reclaim)
    classification = 'CONFIRMED_MANIPULATION';
    involvedEvent = toInvolvedLiquidityEvent(latestConfirmedSweep);
    directionalInterpretation =
      latestConfirmedSweep.side === 'SSL' ? 'BULLISH' : 'BEARISH';
    activeRange = priorRange ?? currentRange;

    const isSslSweep = latestConfirmedSweep.side === 'SSL';
    supportingEvidence.push(
      `Completed ${input.timeframe} candle swept ${latestConfirmedSweep.kind} (${fmt(latestConfirmedSweep.originalLiquidityPrice, dp)}) by ${latestConfirmedSweep.sweepDepthAtr.toFixed(2)}x ATR and reclaimed back ${isSslSweep ? 'above' : 'below'} at ${fmt(latestConfirmedSweep.candleClose, dp)}.`
    );
    if (latestConfirmedSweep.kind === 'EQH' || latestConfirmedSweep.kind === 'EQL') {
      supportingEvidence.push(
        `Sweep targeted clustered equal ${latestConfirmedSweep.kind === 'EQH' ? 'highs' : 'lows'} — elevated inferred stop-liquidity concentration.`
      );
    }
    if (isSslSweep && hadRangeFalseBreakDown) {
      supportingEvidence.push('Range lower boundary was reclaimed after failed downside breakout.');
    } else if (!isSslSweep && hadRangeFalseBreakUp) {
      supportingEvidence.push('Range upper boundary was reclaimed after failed upside breakout.');
    }

    evidenceQuality =
      latestConfirmedSweep.sweepDepthAtr >= 0.18 ||
      latestConfirmedSweep.kind === 'EQH' ||
      latestConfirmedSweep.kind === 'EQL'
        ? 'STRONG'
        : 'MODERATE';

    invalidatingConditions.push(
      `A closed ${input.timeframe} candle beyond the sweep extreme (${fmt(latestConfirmedSweep.invalidationLevel, dp)}) converts this manipulation hypothesis into directional acceptance.`,
      'Liquidity sweep alone is NOT confirmed distribution until a subsequent closed-candle BOS/CHoCH and displacement follow-through occur.'
    );
    nextEventToWatch = isSslSweep
      ? `Watch for bullish displacement and a confirmed BOS/CHoCH above nearby structure to confirm transition into Bullish Distribution.`
      : `Watch for bearish displacement and a confirmed BOS/CHoCH below nearby structure to confirm transition into Bearish Distribution.`;
    summary = `Confirmed Manipulation hypothesis on ${input.timeframe}: ${latestConfirmedSweep.kind} at ${fmt(latestConfirmedSweep.originalLiquidityPrice, dp)} was swept and reclaimed on a closed bar, leaning ${directionalInterpretation.toLowerCase()} — NOT confirmed distribution until structural follow-through completes.`;
  } else if (
    latestDevelopingSweep ||
    latestBreakCandidate ||
    hadRangeFalseBreakUp ||
    hadRangeFalseBreakDown
  ) {
    // Check C: POTENTIAL MANIPULATION (unconfirmed tail sweep, marginal BREAK_CANDIDATE, or unconfirmed range rejection)
    classification = 'POTENTIAL_MANIPULATION';
    activeRange = priorRange ?? currentRange;
    evidenceQuality = 'MODERATE';

    if (latestDevelopingSweep) {
      involvedEvent = toInvolvedLiquidityEvent(latestDevelopingSweep);
      directionalInterpretation =
        latestDevelopingSweep.side === 'SSL' ? 'BULLISH' : 'BEARISH';
      supportingEvidence.push(
        `Developing (unconfirmed) ${input.timeframe} candle has pierced ${latestDevelopingSweep.kind} at ${fmt(latestDevelopingSweep.originalLiquidityPrice, dp)} (${latestDevelopingSweep.sweepDepthAtr.toFixed(2)}x ATR).`
      );
      invalidatingConditions.push(
        `If the live candle closes decisively beyond ${fmt(latestDevelopingSweep.originalLiquidityPrice, dp)}, this resolves as a breakout rather than manipulation.`
      );
      nextEventToWatch = `Wait for the current ${input.timeframe} candle to close to verify whether price reclaims inside ${fmt(latestDevelopingSweep.originalLiquidityPrice, dp)} (CONFIRMED_MANIPULATION) or accepts beyond it.`;
      summary = `Potential Manipulation developing on ${input.timeframe}: an incomplete candle is probing ${latestDevelopingSweep.kind} (${fmt(latestDevelopingSweep.originalLiquidityPrice, dp)}). Awaiting candle close before confirmation.`;
    } else if (latestBreakCandidate) {
      involvedEvent = toInvolvedLiquidityEvent(latestBreakCandidate);
      directionalInterpretation = 'NEUTRAL';
      supportingEvidence.push(
        `Unresolved BREAK_CANDIDATE at ${latestBreakCandidate.kind} (${fmt(latestBreakCandidate.originalLiquidityPrice, dp)}): closed marginally beyond the level without decisive breakout buffer.`
      );
      invalidatingConditions.push(
        `A follow-up closed candle holding beyond ${fmt(latestBreakCandidate.originalLiquidityPrice, dp)} resolves this as a CONSUMED breakout.`
      );
      nextEventToWatch = `Watch the next completed ${input.timeframe} candle: closing back inside ${fmt(latestBreakCandidate.originalLiquidityPrice, dp)} confirms manipulation, while holding outside confirms breakout.`;
      summary = `Potential Manipulation (marginal close) on ${input.timeframe} around ${latestBreakCandidate.kind} (${fmt(latestBreakCandidate.originalLiquidityPrice, dp)}): awaiting next closed bar to separate a false break from genuine continuation.`;
    } else {
      const up = hadRangeFalseBreakUp && !hadRangeFalseBreakDown;
      directionalInterpretation = up ? 'BEARISH' : 'BULLISH';
      const bound = up ? priorRange!.high : priorRange!.low;
      supportingEvidence.push(
        `Recent closed ${input.timeframe} bar probed beyond the range ${up ? 'high' : 'low'} (${fmt(bound, dp)}) and closed back inside the range without a full M3 confirmed liquidity sweep.`
      );
      invalidatingConditions.push(
        `Closed acceptance beyond ${fmt(bound, dp)} invalidates this failed-breakout hypothesis.`
      );
      nextEventToWatch = `Watch for displacement back across the range midpoint (${fmt(priorRange!.midpoint, dp)}) and a confirmed structural break.`;
      summary = `Potential Manipulation on ${input.timeframe}: price probed beyond the ${fmt(priorRange!.low, dp)}–${fmt(priorRange!.high, dp)} range boundary and snapped back inside, though full liquidity sweep confirmation is still developing.`;
    }
  } else if (
    currentRange &&
    (currentRange.classificationBasis === 'ACCUMULATION_HYPOTHESIS' ||
      (currentRange.classificationBasis === 'SIMPLE_RANGE' && ms.regime === 'RANGING'))
  ) {
    // Check D: ACCUMULATION (distinguishing structured accumulation hypothesis vs simple range)
    const isStrongAccum = currentRange.classificationBasis === 'ACCUMULATION_HYPOTHESIS';
    if (isStrongAccum) {
      classification = 'ACCUMULATION';
      evidenceQuality =
        currentRange.upperReactionCount >= 3 && currentRange.lowerReactionCount >= 3
          ? 'STRONG'
          : 'MODERATE';
      directionalInterpretation = ms.confirmedBias;
      supportingEvidence.push(currentRange.rationale);
      supportingEvidence.push(
        `Range width is compressed to ${currentRange.widthAtr.toFixed(2)}x ATR with low net efficiency (${currentRange.efficiencyRatio.toFixed(2)}), indicating balanced two-way absorption.`
      );
      if ((liq?.eqhPools.length ?? 0) > 0 || (liq?.eqlPools.length ?? 0) > 0) {
        supportingEvidence.push(
          `Resting liquidity clusters detected (${liq?.eqhPools.length ?? 0} EQH / ${liq?.eqlPools.length ?? 0} EQL), creating clear sweep magnets outside the range.`
        );
      }
      invalidatingConditions.push(
        `Decisive closed candle acceptance above ${fmt(currentRange.high, dp)} or below ${fmt(currentRange.low, dp)} ends the Accumulation phase.`
      );
      nextEventToWatch = `Watch for either a liquidity sweep beyond ${fmt(currentRange.high, dp)} / ${fmt(currentRange.low, dp)} (Manipulation) or a decisive structural breakout with follow-through.`;
      summary = `Accumulation hypothesis on ${input.timeframe}: price is compressing inside ${fmt(currentRange.low, dp)}–${fmt(currentRange.high, dp)} (${currentRange.widthAtr.toFixed(2)}x ATR) with repeated boundary reactions and resting liquidity overhead/underneath.`;
    } else {
      // Honest separation: simple ranging market without liquidity build-up -> NO_CLEAR_AMD_PATTERN
      classification = 'NO_CLEAR_AMD_PATTERN';
      evidenceQuality = 'WEAK';
      directionalInterpretation = 'NEUTRAL';
      supportingEvidence.push(currentRange.rationale);
      supportingEvidence.push(
        'Market is currently ranging without sufficient dual-sided liquidity compression or sweep evidence to classify as institutional Accumulation.'
      );
      invalidatingConditions.push(
        `A clean structural breakout beyond ${fmt(currentRange.high, dp)} or ${fmt(currentRange.low, dp)} establishes new directional context.`
      );
      nextEventToWatch = `Wait for price to either build cleaner boundary liquidity or break decisively outside ${fmt(currentRange.low, dp)}–${fmt(currentRange.high, dp)}.`;
      summary = `No clear AMD pattern on ${input.timeframe}: price is trading in a simple sideways range (${fmt(currentRange.low, dp)}–${fmt(currentRange.high, dp)}) without clear manipulation or distribution evidence.`;
    }
  } else {
    // Honest fallback: NO_CLEAR_AMD_PATTERN (never force a stage!)
    classification = 'NO_CLEAR_AMD_PATTERN';
    evidenceQuality = 'WEAK';
    directionalInterpretation = ms.confirmedBias;
    supportingEvidence.push(
      `Current ${input.timeframe} price action (${ms.regime.toLowerCase()}, bias ${ms.confirmedBias}) lacks a well-defined compressed range, confirmed sweep-reclaim, or post-range expansion.`
    );
    if (latestStructEvent) {
      supportingEvidence.push(
        `Most recent structural event was ${latestStructDirection ?? ''} ${latestStructEvent.type} at ${fmt(latestStructEvent.brokenPrice, dp)} (${structEventRecency} bars ago).`
      );
    }
    invalidatingConditions.push(
      'Formation of a compressed multi-swing range, confirmed liquidity sweep-reclaim, or decisive BOS with follow-through will update the AMD classification.'
    );
    nextEventToWatch =
      liq?.nearestOverheadBsl && liq?.nearestUnderlyingSsl
        ? `Monitor reactions at nearest BSL (${fmt(liq.nearestOverheadBsl.price, dp)}) and SSL (${fmt(liq.nearestUnderlyingSsl.price, dp)}) for a sweep-reclaim or expansion break.`
        : `Wait for a clearer consolidation range or structural break on ${input.timeframe} before applying an AMD framework.`;
    summary = `No clear AMD pattern on ${input.timeframe}: price action does not satisfy strict Accumulation, Manipulation, or Distribution criteria and is not forced into a label.`;
  }

  const evidence: EvidenceItem[] = [
    Object.freeze({
      id: `ev_amd_${input.timeframe}_${classification}`,
      module: 'AMD',
      polarity:
        classification === 'NO_CLEAR_AMD_PATTERN'
          ? 'NEUTRAL'
          : classification === 'POTENTIAL_MANIPULATION'
            ? 'WARNING'
            : 'SUPPORTING',
      factor: classification,
      detail: summary,
      price: activeRange?.midpoint ?? lastClosed.close,
      timestampUtc: lastClosed.datetimeUtc,
    }),
  ];

  const limitations: string[] = [
    AMD_HYPOTHESIS_DISCLAIMER,
  ];
  if (unconfirmedCandles.length > 0) {
    limitations.push(
      `${unconfirmedCandles.length} incomplete ${input.timeframe} candle(s) excluded from confirmed Accumulation/Distribution/Confirmed Manipulation states.`
    );
  }
  if (!liq) {
    limitations.push('Module 3 Liquidity input was absent; sweep-based Manipulation sensitivity is reduced.');
  }

  return Object.freeze({
    symbol: input.symbol,
    timeframe: input.timeframe,
    provider,
    providerValid,
    parameterVersion: ANALYTICAL_PARAMETER_VERSION,
    confirmedCandleCount: confirmedCandles.length,
    unconfirmedCandleCount: unconfirmedCandles.length,
    classification,
    evidenceQuality,
    directionalInterpretation,
    rangeBounds: activeRange,
    involvedLiquidityEvent: involvedEvent,
    summary,
    supportingEvidence: Object.freeze(supportingEvidence),
    invalidatingConditions: Object.freeze(invalidatingConditions),
    nextEventToWatch,
    hypothesisDisclaimer: AMD_HYPOTHESIS_DISCLAIMER,
    evidence: Object.freeze(evidence),
    limitations: Object.freeze(limitations),
    availableAtGenerationTime: true,
  });
}

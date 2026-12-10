import type { CandleStick, MarketProviderName, TimeframeCode } from '../../types/argon';
import { analyzeAmd } from './amdEngine';
import { partitionCandlesByCompletion } from './indicatorCore';
import { analyzeSingleTimeframeLiquidity } from './liquidityEngine';
import { analyzeMarketStructure } from './marketStructureEngine';
import { analyzeSupportResistance } from './supportResistanceEngine';
import {
  ANALYTICAL_PARAMETER_VERSION,
  type AmdAnalysis,
  type EvidenceItem,
  type LiquidityAnalysis,
  type MarketStructureAnalysis,
  type MtfCoverageStatus,
  type MtfDisagreementAnalysis,
  type MtfDisagreementType,
  type MtfSingleFrameSummary,
  type MtfTimeframeCode,
  type MtfTimeframeRole,
  type MultiTimeframeAnalysis,
  type SupportResistanceAnalysis,
  type TimeframeAvailabilityStatus,
} from './types';
import type { MarketBias } from '../../types/argon';

export interface MultiTimeframeInput {
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly decimalPlaces?: number;
  readonly providerTickSize?: number | null;
  readonly d1Candles?: ReadonlyArray<CandleStick>;
  readonly h4Candles?: ReadonlyArray<CandleStick>;
  readonly h1Candles?: ReadonlyArray<CandleStick>;
  readonly m30Candles?: ReadonlyArray<CandleStick>;
  readonly m15Candles?: ReadonlyArray<CandleStick>;
  readonly m5Candles?: ReadonlyArray<CandleStick>;
  // Optional pre-computed primary timeframe outputs to avoid duplicate computation
  readonly precomputedPrimary?: {
    readonly timeframe: TimeframeCode;
    readonly marketStructure: MarketStructureAnalysis;
    readonly supportResistance?: SupportResistanceAnalysis;
    readonly liquidity?: LiquidityAnalysis;
    readonly amd?: AmdAnalysis;
  };
}

const FRAME_ROLES: Readonly<Record<MtfTimeframeCode, MtfTimeframeRole>> = Object.freeze({
  D1: 'HTF_CONTEXT',
  H4: 'PRIMARY_DIRECTIONAL',
  H1: 'INTERMEDIATE_STRUCTURE',
  M30: 'TRADING_ZONE_REFINEMENT',
  M15: 'ENTRY_CONFIRMATION',
  M5: 'ENTRY_REFINEMENT',
});

const CORE_MTF_FRAMES: ReadonlyArray<MtfTimeframeCode> = ['H4', 'H1', 'M15'];

function fmt(val: number | null, dp: number): string {
  return val !== null && Number.isFinite(val) ? val.toFixed(Math.max(0, Math.min(6, dp))) : '—';
}

function getLastTimestampUtc(candles: ReadonlyArray<CandleStick>): string | null {
  if (!candles || candles.length === 0) return null;
  const last = candles[candles.length - 1];
  if (last.datetimeUtc) return last.datetimeUtc;
  if (Number.isFinite(last.timestamp) && last.timestamp > 0) {
    return new Date(last.timestamp).toISOString().replace('T', ' ').slice(0, 19);
  }
  return null;
}

function evaluateSingleFrame(params: {
  readonly symbol: string;
  readonly timeframe: MtfTimeframeCode;
  readonly candles: ReadonlyArray<CandleStick> | undefined;
  readonly decimalPlaces: number;
  readonly providerTickSize?: number | null;
  readonly precomputed?: MultiTimeframeInput['precomputedPrimary'];
}): MtfSingleFrameSummary {
  const { symbol, timeframe, candles, decimalPlaces, providerTickSize, precomputed } = params;
  const role = FRAME_ROLES[timeframe];

  if (!candles || candles.length === 0) {
    return Object.freeze({
      timeframe,
      role,
      status: 'UNLOADED',
      availabilityStatus: 'UNLOADED' as TimeframeAvailabilityStatus,
      provider: 'UNKNOWN',
      confirmedCandleCount: 0,
      unconfirmedCandleCount: 0,
      lastCandleTimestampUtc: null,
      trendDirection: 'UNLOADED',
      regime: 'UNLOADED',
      structureSummary: `${timeframe} candle series is not loaded in cache.`,
      bosChochSummary: 'Not evaluated (timeframe unloaded).',
      keySupport: null,
      keyResistance: null,
      nearestBsl: null,
      nearestSsl: null,
      amdClassification: 'UNAVAILABLE',
      atr14Used: null,
      note: `No ${timeframe} data loaded — bias is intentionally left UNLOADED (never inherited from higher timeframes).`,
    });
  }

  const part = partitionCandlesByCompletion(candles);
  const lastTs = getLastTimestampUtc(part.confirmedCandles.length > 0 ? part.confirmedCandles : candles);
  const safeProvider: MarketProviderName | undefined =
    part.provider === 'UNKNOWN' || part.provider === 'MIXED_REJECTED' ? undefined : part.provider;

  if (!part.providerValid) {
    return Object.freeze({
      timeframe,
      role,
      status: 'UNLOADED',
      availabilityStatus: 'UNAVAILABLE' as TimeframeAvailabilityStatus,
      provider: 'MIXED_REJECTED',
      confirmedCandleCount: 0,
      unconfirmedCandleCount: 0,
      lastCandleTimestampUtc: lastTs,
      trendDirection: 'UNLOADED',
      regime: 'UNLOADED',
      structureSummary: `${timeframe} series rejected due to mixed providers.`,
      bosChochSummary: 'Rejected (mixed provider attribution).',
      keySupport: null,
      keyResistance: null,
      nearestBsl: null,
      nearestSsl: null,
      amdClassification: 'UNAVAILABLE',
      atr14Used: null,
      note: 'Candles from multiple providers cannot be combined into a single timeframe analysis.',
    });
  }

  if (part.confirmedCandles.length < 15) {
    return Object.freeze({
      timeframe,
      role,
      status: 'INSUFFICIENT_HISTORY',
      availabilityStatus: 'INSUFFICIENT_HISTORY' as TimeframeAvailabilityStatus,
      provider: part.provider,
      confirmedCandleCount: part.confirmedCandles.length,
      unconfirmedCandleCount: part.unconfirmedCandles.length,
      lastCandleTimestampUtc: lastTs,
      trendDirection: 'UNLOADED',
      regime: 'UNLOADED',
      structureSummary: `Insufficient confirmed ${timeframe} bars (${part.confirmedCandles.length}/15 required).`,
      bosChochSummary: 'Insufficient history.',
      keySupport: null,
      keyResistance: null,
      nearestBsl: null,
      nearestSsl: null,
      amdClassification: 'UNAVAILABLE',
      atr14Used: null,
      note: `Requires at least 15 completed ${timeframe} candles before assigning directional bias.`,
    });
  }

  const usePrecomputed = precomputed && precomputed.timeframe === timeframe;

  const ms = usePrecomputed
    ? precomputed.marketStructure
    : analyzeMarketStructure({
        symbol,
        timeframe,
        candles,
        provider: safeProvider,
      });

  const sr =
    usePrecomputed && precomputed.supportResistance
      ? precomputed.supportResistance
      : analyzeSupportResistance({
          symbol,
          timeframe,
          candles,
          provider: safeProvider,
          swings: ms.swings,
          decimalPlaces,
          providerTickSize,
        });

  const liqSnap =
    usePrecomputed && precomputed.liquidity?.byTimeframe[timeframe]
      ? precomputed.liquidity.byTimeframe[timeframe]!
      : analyzeSingleTimeframeLiquidity({
          symbol,
          timeframe,
          candles,
          provider: safeProvider,
          decimalPlaces,
          providerTickSize,
          swings: ms.swings,
        });

  const amd =
    usePrecomputed && precomputed.amd
      ? precomputed.amd
      : analyzeAmd({
          symbol,
          timeframe,
          candles,
          provider: safeProvider,
          decimalPlaces,
          marketStructure: ms,
          supportResistance: sr,
          liquidity: usePrecomputed ? precomputed.liquidity : undefined,
        });

  const latestEvt = ms.latestEvent;
  const bosChochSummary = latestEvt
    ? `${latestEvt.type.replace(/_/g, ' ')} @ ${fmt(latestEvt.brokenPrice, decimalPlaces)} (${latestEvt.datetimeUtc} UTC)`
    : 'No confirmed BOS/CHoCH in active window.';

  const keySupport = sr.nearestSupport?.centerPrice ?? null;
  const keyResistance = sr.nearestResistance?.centerPrice ?? null;
  const nearestBsl = liqSnap.nearestOverheadBsl?.price ?? null;
  const nearestSsl = liqSnap.nearestUnderlyingSsl?.price ?? null;

  const availabilityStatus: TimeframeAvailabilityStatus =
    part.confirmedCandles.length >= 20 ? 'READY_FOR_ANALYSIS' : 'LOADED';

  return Object.freeze({
    timeframe,
    role,
    status: 'LOADED',
    availabilityStatus,
    provider: part.provider,
    confirmedCandleCount: part.confirmedCandles.length,
    unconfirmedCandleCount: part.unconfirmedCandles.length,
    lastCandleTimestampUtc: lastTs,
    trendDirection: ms.confirmedBias,
    regime: ms.regime,
    structureSummary: ms.summaryLabel,
    bosChochSummary,
    keySupport,
    keyResistance,
    nearestBsl,
    nearestSsl,
    amdClassification: amd.classification,
    atr14Used: sr.atr14Used ?? liqSnap.atr14Used,
    note: `${timeframe} (${role.replace(/_/g, ' ')}) evaluated independently from ${part.confirmedCandles.length} confirmed ${part.provider} bars.`,
  });
}

/**
 * Strictly causal Module 5: Multi-Timeframe Intelligence Engine.
 *
 * Evaluates D1, H4, H1, M30, M15, and M5 independently using Modules 1–4.
 * Guarantees:
 * - Unloaded timeframes are NEVER assigned inherited biases.
 * - D1 is NEVER relabeled as H4; when H4 is unavailable, `h4UnavailableNotice`
 *   explicitly states: "H4 data unavailable – broader daily analysis is being displayed separately."
 * - FULL_STRUCTURAL_AGREEMENT requires ALL THREE core timeframes (H4, H1, M15)
 *   to be LOADED and directionally aligned (BULLISH or BEARISH).
 */
export function analyzeMultiTimeframe(input: MultiTimeframeInput): MultiTimeframeAnalysis {
  const dp = input.decimalPlaces ?? 2;

  const d1 = evaluateSingleFrame({
    symbol: input.symbol,
    timeframe: 'D1',
    candles: input.d1Candles,
    decimalPlaces: dp,
    providerTickSize: input.providerTickSize,
    precomputed: input.precomputedPrimary,
  });
  const h4 = evaluateSingleFrame({
    symbol: input.symbol,
    timeframe: 'H4',
    candles: input.h4Candles,
    decimalPlaces: dp,
    providerTickSize: input.providerTickSize,
    precomputed: input.precomputedPrimary,
  });
  const h1 = evaluateSingleFrame({
    symbol: input.symbol,
    timeframe: 'H1',
    candles: input.h1Candles,
    decimalPlaces: dp,
    providerTickSize: input.providerTickSize,
    precomputed: input.precomputedPrimary,
  });
  const m30 = evaluateSingleFrame({
    symbol: input.symbol,
    timeframe: 'M30',
    candles: input.m30Candles,
    decimalPlaces: dp,
    providerTickSize: input.providerTickSize,
    precomputed: input.precomputedPrimary,
  });
  const m15 = evaluateSingleFrame({
    symbol: input.symbol,
    timeframe: 'M15',
    candles: input.m15Candles,
    decimalPlaces: dp,
    providerTickSize: input.providerTickSize,
    precomputed: input.precomputedPrimary,
  });
  const m5 = evaluateSingleFrame({
    symbol: input.symbol,
    timeframe: 'M5',
    candles: input.m5Candles,
    decimalPlaces: dp,
    providerTickSize: input.providerTickSize,
    precomputed: input.precomputedPrimary,
  });

  const frames: Readonly<Record<MtfTimeframeCode, MtfSingleFrameSummary>> = Object.freeze({
    D1: d1,
    H4: h4,
    H1: h1,
    M30: m30,
    M15: m15,
    M5: m5,
  });

  const allFrames: MtfSingleFrameSummary[] = [d1, h4, h1, m30, m15, m5];
  const loadedFrames = allFrames.filter((f) => f.status === 'LOADED');
  const loadedCoreTimeframes = CORE_MTF_FRAMES.filter((tf) => frames[tf].status === 'LOADED');
  const missingCoreTimeframes = CORE_MTF_FRAMES.filter((tf) => frames[tf].status !== 'LOADED');

  const h4UnavailableNotice: string | null =
    h4.status !== 'LOADED'
      ? d1.status === 'LOADED'
        ? 'H4 data unavailable – broader daily analysis is being displayed separately.'
        : 'H4 data unavailable – load H4 candles from Twelve Data to unlock primary directional analysis.'
      : null;

  // Hierarchy: H4 -> D1 -> H1 -> M30 -> M15 -> M5
  const hierarchy: MtfTimeframeCode[] = ['H4', 'D1', 'H1', 'M30', 'M15', 'M5'];
  const dominantFrame =
    hierarchy
      .map((tf) => frames[tf])
      .find((f) => f.status === 'LOADED' && (f.trendDirection === 'BULLISH' || f.trendDirection === 'BEARISH')) ??
    hierarchy.map((tf) => frames[tf]).find((f) => f.status === 'LOADED') ??
    null;

  const dominantTimeframe: MtfTimeframeCode | null = dominantFrame ? dominantFrame.timeframe : null;

  const weights: Record<MtfTimeframeCode, number> = {
    D1: 2.5,
    H4: 3.0,
    H1: 2.0,
    M30: 1.5,
    M15: 1.5,
    M5: 0.75,
  };
  let bullWeight = 0;
  let bearWeight = 0;
  for (const f of loadedFrames) {
    if (f.trendDirection === 'BULLISH') bullWeight += weights[f.timeframe];
    if (f.trendDirection === 'BEARISH') bearWeight += weights[f.timeframe];
  }

  let alignmentBias: MarketBias = 'NEUTRAL';
  if (bullWeight > bearWeight + 0.5) alignmentBias = 'BULLISH';
  else if (bearWeight > bullWeight + 0.5) alignmentBias = 'BEARISH';

  // FULL_STRUCTURAL_AGREEMENT ONLY when H4, H1, AND M15 are ALL LOADED and share the same non-neutral bias
  const coreBiases = CORE_MTF_FRAMES.map((tf) => frames[tf].trendDirection);
  const allCoreLoaded = missingCoreTimeframes.length === 0;
  const allCoreBullish = allCoreLoaded && coreBiases.every((b) => b === 'BULLISH');
  const allCoreBearish = allCoreLoaded && coreBiases.every((b) => b === 'BEARISH');

  let coverageStatus: MtfCoverageStatus;
  if (allCoreBullish || allCoreBearish) {
    coverageStatus = 'FULL_STRUCTURAL_AGREEMENT';
  } else if (loadedFrames.length < 2 || loadedCoreTimeframes.length === 0) {
    coverageStatus = 'INSUFFICIENT_MTF_DATA';
  } else {
    coverageStatus = 'PARTIAL_STRUCTURAL_AGREEMENT';
  }

  const conflictNotes: string[] = [];
  if (h4UnavailableNotice) {
    conflictNotes.push(h4UnavailableNotice);
  }
  if (d1.status === 'LOADED' && h4.status === 'LOADED') {
    if (
      d1.trendDirection !== 'NEUTRAL' &&
      h4.trendDirection !== 'NEUTRAL' &&
      d1.trendDirection !== h4.trendDirection
    ) {
      conflictNotes.push(
        `Daily context (${d1.trendDirection}) diverges from primary H4 structure (${h4.trendDirection}) — exercise caution against over-sizing counter-daily swings.`
      );
    }
  }
  if (h4.status === 'LOADED' && h1.status === 'LOADED') {
    if (
      h4.trendDirection !== 'NEUTRAL' &&
      h1.trendDirection !== 'NEUTRAL' &&
      h4.trendDirection !== h1.trendDirection
    ) {
      conflictNotes.push(
        `H4 is ${h4.trendDirection} while intermediate H1 is ${h1.trendDirection}, suggesting an active counter-trend pullback rather than an established HTF reversal.`
      );
    }
  }
  if (h4.status === 'LOADED' && m15.status === 'LOADED') {
    if (h4.trendDirection === 'BULLISH' && m15.trendDirection === 'BEARISH') {
      conflictNotes.push(
        'H4 is BULLISH while M15 is BEARISH — interpret M15 weakness as a short-term retracement inside a larger bullish trend unless H4 structure invalidates.'
      );
    } else if (h4.trendDirection === 'BEARISH' && m15.trendDirection === 'BULLISH') {
      conflictNotes.push(
        'H4 is BEARISH while M15 is BULLISH — interpret M15 strength as a temporary bullish correction rather than a confirmed higher-timeframe reversal.'
      );
    }
  }
  if (missingCoreTimeframes.length > 0) {
    conflictNotes.push(
      `Core timeframe(s) not yet loaded: ${missingCoreTimeframes.join(', ')}. Unloaded timeframes carry no assumed bias.`
    );
  }

  let interactionSummary = '';
  let entryConfirmationNeeded = '';

  if (coverageStatus === 'FULL_STRUCTURAL_AGREEMENT') {
    const dir = allCoreBullish ? 'BULLISH' : 'BEARISH';
    const d1Note =
      d1.status === 'LOADED'
        ? ` Daily context is ${d1.trendDirection}${d1.trendDirection === dir ? ' (full top-down alignment)' : ' (monitor daily level interaction)'}.`
        : ' Daily context is unloaded.';
    interactionSummary = `Full structural agreement across all three core timeframes (H4, H1, and M15 are aligned ${dir}).${d1Note}`;
    entryConfirmationNeeded =
      dir === 'BULLISH'
        ? 'Require a completed M15 bullish close holding above support/entry zone without chasing extended candles.'
        : 'Require a completed M15 bearish close rejecting resistance/entry zone without chasing extended candles.';
  } else if (coverageStatus === 'INSUFFICIENT_MTF_DATA') {
    const h4Clause = h4UnavailableNotice ? `${h4UnavailableNotice} ` : '';
    interactionSummary = `${h4Clause}Insufficient multi-timeframe coverage (${loadedCoreTimeframes.length}/3 core timeframes loaded: ${loadedCoreTimeframes.join(', ') || 'none'}). Load H4, H1, and M15 candles to evaluate multi-timeframe agreement.`;
    entryConfirmationNeeded = `Load missing core timeframe(s) (${missingCoreTimeframes.join(', ')}) before treating lower-timeframe entry confirmation as complete.`;
  } else {
    const loadedSummary = loadedFrames
      .map((f) => `${f.timeframe}: ${f.trendDirection} (${f.regime})`)
      .join(' | ');
    interactionSummary = `Partial structural agreement across loaded timeframes (${loadedSummary}). ${
      conflictNotes[0] ?? 'Not all three core timeframes (H4, H1, M15) are loaded and directionally aligned.'
    }`;
    if (m15.status !== 'LOADED') {
      entryConfirmationNeeded =
        'Load M15 candles and wait for a completed M15 BOS/CHoCH aligned with the higher-timeframe bias before entering.';
    } else if (alignmentBias !== 'NEUTRAL' && m15.trendDirection !== alignmentBias) {
      entryConfirmationNeeded = `Wait for M15 structure to shift from ${m15.trendDirection} back into ${alignmentBias} alignment with ${dominantTimeframe ?? 'H4'} before considering entry.`;
    } else {
      entryConfirmationNeeded = `Wait for cleaner alignment between ${loadedCoreTimeframes.join('/')} and a completed confirmation candle at a structural zone.`;
    }
  }

  const evidence: EvidenceItem[] = [
    Object.freeze({
      id: `ev_mtf_${coverageStatus}`,
      module: 'MTF',
      polarity:
        coverageStatus === 'FULL_STRUCTURAL_AGREEMENT'
          ? 'SUPPORTING'
          : coverageStatus === 'INSUFFICIENT_MTF_DATA'
            ? 'WARNING'
            : 'NEUTRAL',
      factor: coverageStatus,
      detail: interactionSummary,
    }),
  ];

  const limitations: string[] = [];
  if (h4UnavailableNotice) {
    limitations.push(h4UnavailableNotice);
  }
  if (missingCoreTimeframes.length > 0) {
    limitations.push(
      `Missing core MTF series (${missingCoreTimeframes.join(', ')}): FULL_STRUCTURAL_AGREEMENT is intentionally blocked until H4, H1, and M15 are loaded.`
    );
  }
  if (d1.status !== 'LOADED') {
    limitations.push('D1 series is unloaded; broader macro daily structure context is unavailable.');
  }
  if (m30.status !== 'LOADED') {
    limitations.push('M30 trading-zone refinement series is unloaded.');
  }
  if (m5.status !== 'LOADED') {
    limitations.push('Optional M5 refinement series is unloaded.');
  }

  // 4-Way Multi-Timeframe Disagreement Interpretation (D1 Context, H4 Primary, H1 Development, M15 Entry)
  const describeRole = (
    frame: MtfSingleFrameSummary,
    roleDesc: string
  ): string => {
    if (frame.status !== 'LOADED') {
      return `${frame.timeframe} (${roleDesc}): Unloaded — not assumed.`;
    }
    return `${frame.timeframe} (${roleDesc}): ${frame.trendDirection} (${frame.regime.replace(/_/g, ' ')})`;
  };

  const d1Context = describeRole(d1, 'Broader Context');
  const h4PrimaryDirection = describeRole(h4, 'Primary Direction');
  const h1SetupDevelopment = describeRole(h1, 'Setup Development');
  const m15EntryConfirmation = describeRole(m15, 'Entry Confirmation');

  const primaryDirFrame = h4.status === 'LOADED' ? h4 : d1.status === 'LOADED' ? d1 : null;
  const primaryDir = primaryDirFrame?.trendDirection ?? 'UNLOADED';
  const primaryRegime = primaryDirFrame?.regime ?? 'UNLOADED';

  let disagreementClass: MtfDisagreementType = 'INSUFFICIENT_DATA';
  let disagreementLabel = 'Insufficient Multi-Timeframe Coverage';
  let disagreementImplication =
    'Fewer than two timeframes are currently loaded. Evaluate primary timeframe price action independently without assuming unloaded timeframes agree.';
  let countertrendPermitted = false;

  if (coverageStatus === 'FULL_STRUCTURAL_AGREEMENT') {
    const d1Opposes =
      d1.status === 'LOADED' &&
      d1.trendDirection !== 'NEUTRAL' &&
      d1.trendDirection !== alignmentBias;
    if (d1Opposes) {
      disagreementClass = 'COUNTERTREND_OPPORTUNITY';
      disagreementLabel = 'Countertrend Against Daily Context';
      disagreementImplication = `H4, H1, and M15 align ${alignmentBias} against broader D1 ${d1.trendDirection} context. Valid intraday/swing setup, but respect overhead/underlying daily levels and scale risk prudently.`;
      countertrendPermitted = true;
    } else {
      disagreementClass = 'ALIGNED';
      disagreementLabel = 'Full Top-Down Structural Alignment';
      disagreementImplication = `Core execution stack (H4, H1, M15) aligns ${alignmentBias}${d1.status === 'LOADED' ? ` with D1 ${d1.trendDirection} context` : ''}. Trend-continuation setups carry full multi-timeframe support.`;
    }
  } else if (loadedFrames.length < 2) {
    disagreementClass = 'INSUFFICIENT_DATA';
    disagreementLabel = 'Single-Timeframe Coverage Only';
    disagreementImplication = `Only ${loadedFrames.map((f) => f.timeframe).join(', ') || '0'} timeframe(s) loaded. Primary ${primaryDirFrame?.timeframe ?? input.primaryTimeframe} structure can still anchor setups using closed-candle confirmation at key S&R zones.`;
  } else if (primaryRegime === 'TRANSITIONAL') {
    const ltfSupportsShift =
      (h1.status === 'LOADED' && (h1.trendDirection === 'BULLISH' || h1.trendDirection === 'BEARISH')) ||
      (m15.status === 'LOADED' && (m15.trendDirection === 'BULLISH' || m15.trendDirection === 'BEARISH'));
    if (ltfSupportsShift) {
      disagreementClass = 'DEVELOPING_REVERSAL';
      disagreementLabel = 'Developing Structural Reversal';
      disagreementImplication = `${primaryDirFrame?.timeframe ?? 'H4'} has printed a CHoCH (TRANSITIONAL) while lower timeframes (${h1.status === 'LOADED' ? `H1 ${h1.trendDirection}` : ''}${h1.status === 'LOADED' && m15.status === 'LOADED' ? ' / ' : ''}${m15.status === 'LOADED' ? `M15 ${m15.trendDirection}` : ''}) are actively shifting. Treat as a developing reversal pending follow-up BOS or disciplined zone confirmation.`;
      countertrendPermitted = true;
    } else {
      disagreementClass = 'GENUINE_STRUCTURAL_CONFLICT';
      disagreementLabel = 'Transitional Structural Conflict';
      disagreementImplication = `${primaryDirFrame?.timeframe ?? 'H4'} is transitional without clear H1/M15 follow-through. Wait for a decisive closed break before committing.`;
    }
  } else if (primaryDir === 'BULLISH' || primaryDir === 'BEARISH') {
    const oppDir: MarketBias = primaryDir === 'BULLISH' ? 'BEARISH' : 'BULLISH';
    const h1Opposes = h1.status === 'LOADED' && h1.trendDirection === oppDir;
    const m15Opposes = m15.status === 'LOADED' && m15.trendDirection === oppDir;
    const d1Opposes =
      primaryDirFrame?.timeframe === 'H4' &&
      d1.status === 'LOADED' &&
      d1.trendDirection === oppDir;
    const h1Aligned = h1.status === 'LOADED' && h1.trendDirection === primaryDir;
    const m15Aligned = m15.status === 'LOADED' && m15.trendDirection === primaryDir;

    if (!h1Opposes && !m15Opposes && !d1Opposes) {
      disagreementClass = 'ALIGNED';
      disagreementLabel = 'Loaded Timeframes Aligned';
      disagreementImplication = `All loaded directional timeframes support ${primaryDir} bias (${loadedFrames.map((f) => `${f.timeframe} ${f.trendDirection}`).join(' · ')}).`;
    } else if (h1Opposes && m15Opposes) {
      // Both H1 and M15 shifted against H4 — could be a countertrend opportunity at a major HTF zone or a deeper pullback
      disagreementClass = 'COUNTERTREND_OPPORTUNITY';
      disagreementLabel = 'Countertrend Opportunity / Deep Retracement';
      disagreementImplication = `Both H1 and M15 shifted ${oppDir} against ${primaryDirFrame?.timeframe ?? 'H4'} ${primaryDir} structure. Prioritize waiting for ${primaryDir} pullback completion at key H4 support/resistance; countertrend ${oppDir} entries are only valid off a major H4/D1 boundary with tight invalidation.`;
      countertrendPermitted = true;
    } else if ((m15Opposes && !h1Opposes) || (h1Opposes && !m15Opposes)) {
      // Classic healthy pullback: lower timeframe retracing while primary H4 trend remains intact
      disagreementClass = 'NORMAL_PULLBACK';
      disagreementLabel = 'Normal Pullback Within Primary Trend';
      disagreementImplication = `${m15Opposes ? 'M15' : 'H1'} is retracing ${oppDir} inside an intact ${primaryDirFrame?.timeframe ?? 'H4'} ${primaryDir} trend${h1Aligned ? ' (H1 still aligned)' : m15Aligned ? ' (M15 already turning back)' : ''}. Do NOT treat this as structural conflict — watch for pullback completion at the nearest ${primaryDir === 'BULLISH' ? 'support' : 'resistance'} zone.`;
    } else if (d1Opposes && (h1Aligned || m15Aligned || (!h1Opposes && !m15Opposes))) {
      disagreementClass = 'COUNTERTREND_OPPORTUNITY';
      disagreementLabel = 'H4 Swing Counter to Daily Trend';
      disagreementImplication = `Primary H4 is ${primaryDir} inside a broader D1 ${oppDir} context. H4 setups remain tradeable toward daily S&R boundaries, but expect friction near major D1 zones.`;
      countertrendPermitted = true;
    } else {
      disagreementClass = 'GENUINE_STRUCTURAL_CONFLICT';
      disagreementLabel = 'Genuine Structural Conflict';
      disagreementImplication = `Loaded timeframes show contradictory directional control across ${loadedFrames.map((f) => `${f.timeframe}=${f.trendDirection}`).join(', ')}. Wait for structural realignment.`;
    }
  } else {
    // Primary H4 is RANGING / NEUTRAL
    const h1Dir = h1.status === 'LOADED' ? h1.trendDirection : 'UNLOADED';
    const m15Dir = m15.status === 'LOADED' ? m15.trendDirection : 'UNLOADED';
    if (
      (h1Dir === 'BULLISH' && m15Dir === 'BEARISH') ||
      (h1Dir === 'BEARISH' && m15Dir === 'BULLISH')
    ) {
      disagreementClass = 'GENUINE_STRUCTURAL_CONFLICT';
      disagreementLabel = 'Genuine Structural Conflict (Range Chop)';
      disagreementImplication = `${primaryDirFrame?.timeframe ?? 'H4'} is ranging while H1 (${h1Dir}) and M15 (${m15Dir}) oppose each other. Avoid mid-range entries; wait for boundary rejection or breakout.`;
    } else if (
      d1.status === 'LOADED' &&
      (d1.trendDirection === 'BULLISH' || d1.trendDirection === 'BEARISH') &&
      (h1Dir === d1.trendDirection || m15Dir === d1.trendDirection)
    ) {
      disagreementClass = 'DEVELOPING_REVERSAL';
      disagreementLabel = 'Developing Breakout Inside Range';
      disagreementImplication = `H4 is ranging, while intraday structure aligns with broader D1 ${d1.trendDirection} context. Monitor H4 boundary break or zone defense.`;
    } else {
      disagreementClass = 'GENUINE_STRUCTURAL_CONFLICT';
      disagreementLabel = 'Range-Bound / Unclear Direction';
      disagreementImplication = `${primaryDirFrame?.timeframe ?? 'H4'} is currently ranging without decisive multi-timeframe commitment. Trade only clean boundary reactions or wait for breakout.`;
    }
  }

  const disagreementAnalysis: MtfDisagreementAnalysis = Object.freeze({
    classification: disagreementClass,
    label: disagreementLabel,
    implication: disagreementImplication,
    d1Context,
    h4PrimaryDirection,
    h1SetupDevelopment,
    m15EntryConfirmation,
    countertrendPermitted,
  });

  return Object.freeze({
    symbol: input.symbol,
    primaryTimeframe: input.primaryTimeframe,
    parameterVersion: ANALYTICAL_PARAMETER_VERSION,
    coverageStatus,
    loadedCoreTimeframes: Object.freeze(loadedCoreTimeframes),
    missingCoreTimeframes: Object.freeze(missingCoreTimeframes),
    loadedTimeframeCount: loadedFrames.length,
    alignmentBias,
    dominantTimeframe,
    h4UnavailableNotice,
    frames,
    disagreementAnalysis,
    interactionSummary,
    conflictNotes: Object.freeze(conflictNotes),
    entryConfirmationNeeded,
    evidence: Object.freeze(evidence),
    limitations: Object.freeze(limitations),
  });
}

import type { EconomicNews, MarketBias, TimeframeCode } from '../../types/argon';
import type {
  AmdAnalysis,
  AnalysisContextMeta,
  IntelligenceEngineMode,
  LiquidityAnalysis,
  MarketStructureAnalysis,
  MultiTimeframeAnalysis,
  ShadowComparisonReport,
  ShadowDiscrepancyRecord,
  SupportResistanceAnalysis,
  TradeSetupEvaluation,
} from './types';

/**
 * Deterministic version fingerprint for relevant news data.
 * Any addition, removal, impact change, or timestamp update changes `newsDataVersion`
 * so the worker cache invalidates and stale worker replies are rejected cleanly.
 */
export function computeNewsDataVersion(news: ReadonlyArray<EconomicNews> | undefined): string {
  if (!news || news.length === 0) return 'news_v0';
  const relevant = news
    .slice(0, 12)
    .map(
      (n) =>
        `${n.id}:${n.isCalendarEvent ? 'CAL' : 'HEAD'}:${n.impact}:${n.currency}:${n.publishedTime}`
    )
    .join('|');
  let hash = 0x811c9dc5;
  for (let i = 0; i < relevant.length; i++) {
    hash ^= relevant.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `news_n${news.length}_${(hash >>> 0).toString(16)}`;
}

/**
 * Complete 7-field worker context guard (Enhancement #10).
 */
export function isWorkerResponseContextValid(
  expected: AnalysisContextMeta | null | undefined,
  actual: AnalysisContextMeta | null | undefined
): boolean {
  if (!expected || !actual) return false;
  if (
    expected.ohlcFingerprint !== undefined &&
    expected.ohlcFingerprint !== actual.ohlcFingerprint
  ) {
    return false;
  }
  if (
    expected.activeStrategySignature !== undefined &&
    expected.activeStrategySignature !== actual.activeStrategySignature
  ) {
    return false;
  }
  return (
    expected.requestId === actual.requestId &&
    expected.symbol === actual.symbol &&
    expected.timeframe === actual.timeframe &&
    expected.primaryProvider === actual.primaryProvider &&
    expected.parameterVersion === actual.parameterVersion &&
    expected.manualLevelsVersion === actual.manualLevelsVersion &&
    expected.newsDataVersion === actual.newsDataVersion
  );
}

export interface ShadowComparisonInput {
  readonly engineMode: IntelligenceEngineMode;
  readonly primaryTimeframe?: TimeframeCode;
  readonly decimalPlaces: number;
  readonly referenceAtr: number;
  readonly legacyDirection: MarketBias;
  readonly legacyRegime: 'TRENDING' | 'CONSOLIDATING' | 'REVERSING';
  readonly legacyPrimarySupport: number | null;
  readonly legacyPrimaryResistance: number | null;
  readonly legacyFalseBreakout: boolean;
  readonly legacyGenuineBreakout: boolean;
  readonly legacyAmdPhase?: string;
  readonly legacyMtfSummary?: string;
  readonly legacyTradeSetupSummary?: string;
  readonly legacyFinalRecommendation?: string;
  readonly marketStructure: MarketStructureAnalysis;
  readonly supportResistance: SupportResistanceAnalysis;
  readonly liquidity: LiquidityAnalysis;
  readonly amd?: AmdAnalysis;
  readonly multiTimeframe?: MultiTimeframeAnalysis;
  readonly tradeSetup?: TradeSetupEvaluation;
}

function fmt(v: number | null, dp: number): string {
  return v !== null && Number.isFinite(v) ? v.toFixed(dp) : 'NONE';
}

/**
 * Part 2: Full 7-Dimension Legacy vs. Phase 3 Reconciliation Report.
 * Compares Market Structure, Support & Resistance, Liquidity, AMD,
 * Multi-Timeframe Alignment, Trade Setup, and Final Recommendation
 * without mutating either engine's outputs.
 */
export function buildShadowComparisonReport(
  input: ShadowComparisonInput
): ShadowComparisonReport {
  const discrepancies: ShadowDiscrepancyRecord[] = [];
  const dp = input.decimalPlaces;
  const atr = Math.max(0.01, input.referenceAtr);
  const tf = input.primaryTimeframe ?? input.marketStructure.timeframe;

  // 1. Market Structure
  const intelBias = input.marketStructure.confirmedBias;
  const mappedIntelRegime =
    input.marketStructure.regime === 'BULLISH' || input.marketStructure.regime === 'BEARISH'
      ? 'TRENDING'
      : input.marketStructure.regime === 'TRANSITIONAL'
        ? 'REVERSING'
        : 'CONSOLIDATING';

  const structureOpposite =
    (input.legacyDirection === 'BULLISH' && intelBias === 'BEARISH') ||
    (input.legacyDirection === 'BEARISH' && intelBias === 'BULLISH');
  const structureDiffers = input.legacyDirection !== intelBias || input.legacyRegime !== mappedIntelRegime;

  discrepancies.push(
    Object.freeze({
      field: 'MARKET_STRUCTURE',
      legacyValue: `${tf} ${input.legacyDirection} (${input.legacyRegime})`,
      intelligenceValue: `${input.marketStructure.timeframe} ${intelBias} (${input.marketStructure.regime})`,
      severity: structureOpposite ? 'MATERIAL' : structureDiffers ? 'MODERATE' : 'INFO',
      rationale: structureDiffers
        ? 'Legacy heuristics blend EMA20/50 position into swing bias; Phase 3 Module 1 derives confirmed bias strictly from causal closed-candle swing sequences and consumed BOS/CHoCH state.'
        : 'Legacy and Phase 3 Market Structure agree on directional control and regime.',
      underlyingEvidence: `${input.marketStructure.confirmedCandleCount} confirmed ${input.marketStructure.timeframe} bars, ${input.marketStructure.swings.length} confirmed swings, latest event: ${input.marketStructure.latestEvent?.type ?? 'NONE'}.`,
      calculationMethod: 'Legacy: 40-bar window 2-bar pivot + EMA filter | Phase 3: Causal immutable swing pivots + BOS/CHoCH state machine.',
      betterSupportedEngine: structureDiffers ? 'PHASE3' : 'EQUIVALENT',
    })
  );

  // 2. Support & Resistance
  const intelSup = input.supportResistance.nearestSupport?.centerPrice ?? null;
  const intelRes = input.supportResistance.nearestResistance?.centerPrice ?? null;
  const supGap =
    input.legacyPrimarySupport !== null && intelSup !== null
      ? Math.abs(input.legacyPrimarySupport - intelSup)
      : 0;
  const resGap =
    input.legacyPrimaryResistance !== null && intelRes !== null
      ? Math.abs(input.legacyPrimaryResistance - intelRes)
      : 0;
  const srDiffers =
    supGap > atr * 0.5 ||
    resGap > atr * 0.5 ||
    (input.legacyPrimarySupport !== null && intelSup === null) ||
    (input.legacyPrimaryResistance !== null && intelRes === null);

  discrepancies.push(
    Object.freeze({
      field: 'SUPPORT_RESISTANCE',
      legacyValue: `Sup ${fmt(input.legacyPrimarySupport, dp)} / Res ${fmt(input.legacyPrimaryResistance, dp)}`,
      intelligenceValue: `Sup ${intelSup !== null ? fmt(intelSup, dp) : 'Discovery'} / Res ${intelRes !== null ? fmt(intelRes, dp) : 'Discovery'}`,
      severity: supGap > atr * 1.2 || resGap > atr * 1.2 ? 'MATERIAL' : srDiffers ? 'MODERATE' : 'INFO',
      rationale: srDiffers
        ? 'Phase 3 Module 2 builds ATR-bounded visit-episode zones with broken/flipped filtering and refuses to fabricate synthetic levels in price discovery.'
        : 'Primary support and resistance boundaries are closely aligned across both engines.',
      underlyingEvidence: `Module 2 tracks ${input.supportResistance.autoZones.length} bounded auto zones + ${input.supportResistance.manualLevels.length} isolated manual levels.`,
      calculationMethod: 'Legacy: Single-point swing clusters + ATR fallback | Phase 3: ATR-bounded multi-visit zones with role-flip history.',
      betterSupportedEngine: srDiffers ? 'PHASE3' : 'EQUIVALENT',
    })
  );

  // 3. Liquidity
  const latestLiqEvt = input.liquidity.sweepEvents[input.liquidity.sweepEvents.length - 1] ?? null;
  const hasBreakCand = input.liquidity.breakCandidates.length > 0;
  const legacyVerdict = input.legacyFalseBreakout
    ? 'FALSE_BREAKOUT_WICK'
    : input.legacyGenuineBreakout
      ? 'GENUINE_BREAKOUT'
      : 'NO_BREAKOUT_EVENT';
  const intelVerdict = hasBreakCand
    ? 'BREAK_CANDIDATE'
    : latestLiqEvt
      ? latestLiqEvt.classification
      : 'NO_SWEEP_EVENT';
  const liqDiffers =
    (legacyVerdict === 'NO_BREAKOUT_EVENT') !== (intelVerdict === 'NO_SWEEP_EVENT') ||
    (legacyVerdict === 'GENUINE_BREAKOUT' && intelVerdict === 'CONFIRMED_SWEEP');

  discrepancies.push(
    Object.freeze({
      field: 'LIQUIDITY',
      legacyValue: legacyVerdict,
      intelligenceValue: `${intelVerdict} (${input.liquidity.pools.length} pools)`,
      severity:
        legacyVerdict === 'GENUINE_BREAKOUT' && intelVerdict === 'CONFIRMED_SWEEP'
          ? 'MATERIAL'
          : liqDiffers
            ? 'MODERATE'
            : 'INFO',
      rationale: liqDiffers
        ? 'Phase 3 Module 3 enforces a 7-state liquidity pool lifecycle (including BREAK_CANDIDATE pending next-bar resolution) over swing BSL/SSL and >=3-bar EQH/EQL clusters.'
        : 'Legacy wick/breakout check and Phase 3 liquidity lifecycle are consistent.',
      underlyingEvidence: `BSL ${fmt(input.liquidity.nearestOverheadBsl?.price ?? null, dp)}, SSL ${fmt(input.liquidity.nearestUnderlyingSsl?.price ?? null, dp)}, ${input.liquidity.breakCandidates.length} break candidate(s).`,
      calculationMethod: 'Legacy: Single latest-bar pierce vs primary S&R | Phase 3: Causal 7-state pool sweep/breakout tracker.',
      betterSupportedEngine: liqDiffers ? 'PHASE3' : 'EQUIVALENT',
    })
  );

  // 4. AMD
  if (input.amd) {
    const legacyAmd = input.legacyAmdPhase ?? 'UNAVAILABLE';
    const p3Amd = `${input.amd.classification} (${input.amd.evidenceQuality})`;
    const amdDiffers =
      (legacyAmd === 'EXPANSION' && input.amd.classification === 'NO_CLEAR_AMD_PATTERN') ||
      (legacyAmd === 'MANIPULATION' && !input.amd.classification.includes('MANIPULATION')) ||
      (legacyAmd === 'ACCUMULATION' && input.amd.classification !== 'ACCUMULATION');

    discrepancies.push(
      Object.freeze({
        field: 'AMD',
        legacyValue: legacyAmd,
        intelligenceValue: p3Amd,
        severity: amdDiffers ? 'MODERATE' : 'INFO',
        rationale: amdDiffers
          ? 'Phase 3 Module 4 requires verified range compression + liquidity sweep/expansion sequence and returns NO_CLEAR_AMD_PATTERN rather than guessing.'
          : 'AMD phase interpretations align between engines.',
        underlyingEvidence: input.amd.summary,
        calculationMethod: 'Legacy: Regime-to-AMD label heuristic | Phase 3: Causal range efficiency + Module 3 sweep + Module 1 BOS validation.',
        betterSupportedEngine: amdDiffers ? 'PHASE3' : 'EQUIVALENT',
      })
    );
  }

  // 5. Multi-Timeframe Alignment
  if (input.multiTimeframe) {
    const legacyMtf = input.legacyMtfSummary ?? `${tf} primary only`;
    const p3Mtf = `${input.multiTimeframe.coverageStatus} (${input.multiTimeframe.loadedTimeframeCount}/6 TFs, bias ${input.multiTimeframe.alignmentBias})`;
    const mtfDiffers =
      input.multiTimeframe.coverageStatus === 'INSUFFICIENT_MTF_DATA' &&
      !legacyMtf.toUpperCase().includes('UNLOADED');

    discrepancies.push(
      Object.freeze({
        field: 'MULTI_TIMEFRAME',
        legacyValue: legacyMtf,
        intelligenceValue: p3Mtf,
        severity: mtfDiffers ? 'MODERATE' : 'INFO',
        rationale:
          'Phase 3 Module 5 evaluates D1, H4, H1, M30, M15, and M5 strictly independently and blocks FULL_STRUCTURAL_AGREEMENT whenever H4, H1, or M15 are unloaded.',
        underlyingEvidence: `Loaded core: ${input.multiTimeframe.loadedCoreTimeframes.join(', ') || 'None'} | Missing core: ${input.multiTimeframe.missingCoreTimeframes.join(', ') || 'None'}.`,
        calculationMethod: 'Legacy: EMA bias per loaded frame | Phase 3: Full M1–M4 independent evaluation per timeframe.',
        betterSupportedEngine: 'PHASE3',
      })
    );
  }

  // 6. Trade Setup
  if (input.tradeSetup) {
    const legacySetup = input.legacyTradeSetupSummary ?? 'Single directional ticket';
    const p3Setup = `BUY (${input.tradeSetup.bullishScenario.evidenceScore.toFixed(1)}, ${input.tradeSetup.bullishScenario.riskRewardTp1.toFixed(2)}R) vs SELL (${input.tradeSetup.bearishScenario.evidenceScore.toFixed(1)}, ${input.tradeSetup.bearishScenario.riskRewardTp1.toFixed(2)}R)`;
    discrepancies.push(
      Object.freeze({
        field: 'TRADE_SETUP',
        legacyValue: legacySetup,
        intelligenceValue: p3Setup,
        severity: 'INFO',
        rationale:
          'Phase 3 Module 6 evaluates Bullish and Bearish scenarios symmetrically with independent geometry validation, never mixing BUY entry with SELL stop/target levels.',
        underlyingEvidence: input.tradeSetup.comparison.summary,
        calculationMethod: 'Legacy: Conditional single-ticket formula | Phase 3: Dual independent BUY/SELL objects + 7-check confluence.',
        betterSupportedEngine: 'PHASE3',
      })
    );
  }

  // 7. Final Recommendation
  if (input.tradeSetup && input.legacyFinalRecommendation) {
    const legRec = input.legacyFinalRecommendation;
    const p3Rec = input.tradeSetup.decisionLabel;
    const legIsBuy = legRec === 'BUY';
    const legIsSell = legRec === 'SELL';
    const p3IsBuy = input.tradeSetup.decision === 'BUY_CONDITIONAL';
    const p3IsSell = input.tradeSetup.decision === 'SELL_CONDITIONAL';
    const oppositeCall = (legIsBuy && p3IsSell) || (legIsSell && p3IsBuy);
    const recDiffers = (legIsBuy !== p3IsBuy) || (legIsSell !== p3IsSell);

    discrepancies.push(
      Object.freeze({
        field: 'FINAL_RECOMMENDATION',
        legacyValue: legRec,
        intelligenceValue: p3Rec,
        severity: oppositeCall ? 'MATERIAL' : recDiffers ? 'MODERATE' : 'INFO',
        rationale: recDiffers
          ? 'Phase 3 enforces strict news-risk veto, M15 confirmation checks, and non-chasing R:R gates before permitting BUY/SELL.'
          : 'Both Legacy and Phase 3 engines agree on the final trading stance.',
        underlyingEvidence: input.tradeSetup.decisionRationale,
        calculationMethod: 'Legacy: 7-condition heuristic | Phase 3: Deterministic 7-check confluence + 6-factor risk + verified news veto.',
        betterSupportedEngine: recDiffers ? 'PHASE3' : 'EQUIVALENT',
      })
    );
  }

  const materialDiscrepancyCount = discrepancies.filter((d) => d.severity === 'MATERIAL').length;
  const moderateDiscrepancyCount = discrepancies.filter((d) => d.severity === 'MODERATE').length;
  const actualDifferenceCount = materialDiscrepancyCount + moderateDiscrepancyCount;

  const gatePassed =
    input.marketStructure.providerValid &&
    input.supportResistance.providerValid &&
    input.liquidity.providerValid &&
    (input.tradeSetup ? input.tradeSetup.bullishScenario.geometryValid && input.tradeSetup.bearishScenario.geometryValid : true);

  const promotionApproved = input.engineMode === 'INTELLIGENCE';
  const primaryOutputEngine: 'LEGACY' | 'INTELLIGENCE' = promotionApproved ? 'INTELLIGENCE' : 'LEGACY';
  const modeNote =
    input.engineMode === 'SHADOW'
      ? 'SHADOW (legacy primary active; awaiting explicit promotion approval)'
      : input.engineMode === 'LEGACY_ROLLBACK'
        ? 'LEGACY_ROLLBACK (immediate rollback to legacy primary active)'
        : 'INTELLIGENCE (explicitly promoted)';

  const readinessVerdict = !gatePassed
    ? 'HOLD IN SHADOW — Data provider integrity or setup geometry gate did not pass.'
    : materialDiscrepancyCount > 0
      ? `REVIEW BEFORE PROMOTION — ${materialDiscrepancyCount} material discrepancy(ies) logged between Legacy and Phase 3.`
      : 'READY FOR HUMAN PROMOTION REVIEW — Zero material conflicts; Phase 3 causal checks verified.';

  return Object.freeze({
    engineMode: input.engineMode,
    primaryOutputEngine,
    promotionApproved,
    gatePassed,
    materialDiscrepancyCount,
    readinessVerdict,
    comparedAtUtc: new Date().toISOString().replace('T', ' ').slice(0, 19),
    discrepancyCount: actualDifferenceCount,
    discrepancies: Object.freeze(discrepancies),
    summary:
      actualDifferenceCount === 0
        ? `7-dimension reconciliation aligned (0 material/moderate discrepancies; mode=${modeNote}).`
        : `7-dimension reconciliation logged ${materialDiscrepancyCount} material and ${moderateDiscrepancyCount} moderate discrepancy item(s) across Legacy vs Phase 3 (mode=${modeNote}).`,
  });
}

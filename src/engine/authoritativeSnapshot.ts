import type {
  Instrument,
  MarketBias,
  MarketConnectionState,
  MarketProviderName,
  RealTimeAtrReport,
  TimeframeCode,
  XauTechnicalAnalysisReport,
} from '../types/argon';
import type {
  AmdClassification,
  AmdEvidenceQuality,
  ConfluenceCheckItem,
  DirectionalSetupScenario,
  IntelligenceEngineMode,
  MtfDisagreementAnalysis,
  NewsExecutionPosture,
  NewsRiskRegime,
  OpportunityClassification,
  StructureRegime,
  StructuredElevenPointRecommendation,
  TradeSetupEvaluation,
  UnifiedSRTierLevel,
  WaitDiagnosis,
} from './intelligence/types';
import type {
  MarketSnapshotReport,
  OperationalMarketDataLabel,
  OperationalMarketDataStatus,
} from './marketSnapshot';
import { ensureArray } from '../utils/safeData';

export type AuthoritativeDecision = 'BUY' | 'SELL' | 'WAIT';

export type AuthoritativeNewsRiskLevel = 'LOW' | 'ELEVATED' | 'HIGH' | 'UNAVAILABLE';

export interface AuthoritativeLevelItem {
  readonly tier: 'MAJOR_RESISTANCE' | 'NEAREST_RESISTANCE' | 'NEAREST_SUPPORT' | 'MAJOR_SUPPORT';
  readonly side: 'RESISTANCE' | 'SUPPORT';
  readonly label: string;
  readonly price: number | null;
  readonly zoneLow: number | null;
  readonly zoneHigh: number | null;
  readonly source: UnifiedSRTierLevel['source'];
  readonly timeframe: TimeframeCode;
  readonly strengthLabel: string;
  readonly status: string;
  readonly distancePrice: number | null;
  readonly distancePct: number | null;
  readonly note: string;
}

export interface ModuleDisagreementItem {
  readonly id: string;
  readonly category: 'BIAS_VS_EXECUTION' | 'MTF_CONFLICT' | 'AMD_DIVERGENCE' | 'ENGINE_AUDIT';
  readonly severity: 'INFO' | 'MODERATE' | 'MATERIAL';
  readonly title: string;
  readonly explanation: string;
}

export interface AuthoritativeVolatilityWarning {
  readonly level: 'LOW' | 'NORMAL' | 'HIGH' | 'EXTREME' | 'UNAVAILABLE';
  readonly isWarning: boolean;
  readonly label: string;
  readonly detail: string;
  readonly atrValue: number | null;
  readonly atrPctOfPrice: number | null;
  readonly barExhaustionPct: number | null;
  readonly recommendedStopMultiplier: number | null;
}

export interface AuthoritativeDashboardState {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly decimalPlaces: number;
  readonly sourceEngine: 'PHASE3' | 'LEGACY' | 'STANDBY';
  readonly isDataReliable: boolean;
  readonly dataStatusLabel: string;
  readonly providerLabel: string;
  readonly freshnessLabel: string;
  readonly operationalStatus: OperationalMarketDataStatus;
  readonly operationalStatusLabel: OperationalMarketDataLabel;
  readonly retrievedAtUtc: string | null;
  readonly retrievedAtCat: string | null;
  readonly latestCandleIsComplete: boolean | null;
  readonly bidAskAvailable: boolean;
  readonly bidAskNote: string;
  readonly lastCandleUtc: string | null;
  readonly confirmedCandleCount: number | null;

  // 1. Market Status Header
  readonly price: number | null;
  readonly priceStatus: 'FRESH' | 'CACHED' | 'STALE' | 'UNAVAILABLE';
  readonly dailyChangePct: number | null;
  readonly dailyChangeAbs: number | null;
  readonly dailyChangeAvailable: boolean;
  readonly volatility: AuthoritativeVolatilityWarning;

  // 2. Trading Decision Card (Single Authoritative Source)
  readonly decision: AuthoritativeDecision;
  readonly decisionLabel: string;
  readonly executionStatusLabel: string;
  readonly opportunityClassification: OpportunityClassification;
  readonly opportunityLabel: string;
  readonly underlyingTechnicalDecision: AuthoritativeDecision;
  readonly directionalBias: MarketBias;
  readonly marketRegime: StructureRegime;
  readonly structureSummary: string;
  readonly biasMatchesExecution: boolean;
  readonly biasVsExecutionNote: string | null;

  readonly confluence: {
    readonly passedCount: number;
    readonly totalChecks: number;
    readonly availableChecks: number;
    readonly essentialPassed: number;
    readonly essentialTotal: number;
    readonly supportingPassed: number;
    readonly supportingTotal: number;
    readonly tier: 'STRONG' | 'MODERATE' | 'WEAK' | 'UNAVAILABLE';
    readonly checks: ReadonlyArray<ConfluenceCheckItem>;
    readonly blockingChecks: ReadonlyArray<ConfluenceCheckItem>;
    readonly supportingChecks: ReadonlyArray<ConfluenceCheckItem>;
  };

  readonly amd: {
    readonly classification: AmdClassification | 'UNAVAILABLE';
    readonly label: string;
    readonly evidenceQuality: AmdEvidenceQuality | 'NONE';
    readonly directionalInterpretation: MarketBias;
    readonly summary: string;
    readonly nextEventToWatch: string | null;
  };

  readonly newsRisk: {
    readonly level: AuthoritativeNewsRiskLevel;
    readonly label: string;
    readonly regime: NewsRiskRegime | 'UNAVAILABLE';
    readonly regimeLabel: string;
    readonly executionPosture: NewsExecutionPosture | 'UNAVAILABLE';
    readonly executionGuidance: string;
    readonly vetoApplied: boolean;
    readonly vetoReason: string | null;
    readonly summary: string;
    readonly scheduledCount: number;
    readonly breakingCount: number;
    readonly isUnavailable: boolean;
    readonly hasStructuredCalendar: boolean;
    readonly calendarStatusMessage: string | null;
    readonly freshnessLabel: string;
  };

  // Progressive disclosure narrative & setup details
  readonly decisionRationale: string;
  readonly mainRisk: string;
  readonly invalidationSummary: string;
  readonly nextMoveToWatch: string;
  readonly decisionReadiness: NonNullable<TradeSetupEvaluation['decisionReadiness']> | null;
  readonly mtfDisagreement: MtfDisagreementAnalysis | null;
  readonly waitDiagnosis: WaitDiagnosis | null;
  readonly elevenPoint: StructuredElevenPointRecommendation | null;
  readonly activeScenario: DirectionalSetupScenario | null;
  readonly bullishScenario: DirectionalSetupScenario | null;
  readonly bearishScenario: DirectionalSetupScenario | null;

  // 3. Authoritative Key Support & Resistance Levels
  readonly keyLevels: {
    readonly majorResistance: AuthoritativeLevelItem;
    readonly nearestResistance: AuthoritativeLevelItem;
    readonly nearestSupport: AuthoritativeLevelItem;
    readonly majorSupport: AuthoritativeLevelItem;
    readonly orderedLadder: ReadonlyArray<AuthoritativeLevelItem>;
    readonly sourceTimeframe: TimeframeCode;
    readonly isOverheadDiscovery: boolean;
    readonly isUnderneathDiscovery: boolean;
    readonly minorZoneCount: number;
    readonly manualLevelCount: number;
    readonly reconciliationNote: string | null;
  };

  // Module disagreements transparently disclosed without suppressing module findings
  readonly disagreements: ReadonlyArray<ModuleDisagreementItem>;
}

export interface AuthoritativeStateInput {
  readonly instrument: Instrument;
  readonly selectedTimeframe: TimeframeCode;
  readonly report: XauTechnicalAnalysisReport | null;
  readonly snapshot: MarketSnapshotReport;
  readonly atrReport: RealTimeAtrReport | null;
  readonly connectionState?: MarketConnectionState | null;
  readonly intelligenceEngineMode?: IntelligenceEngineMode;
}

function formatAmdLabel(classification: AmdClassification | 'UNAVAILABLE'): string {
  switch (classification) {
    case 'ACCUMULATION':
      return 'Accumulation';
    case 'POTENTIAL_MANIPULATION':
      return 'Potential Manipulation';
    case 'CONFIRMED_MANIPULATION':
      return 'Confirmed Manipulation';
    case 'BULLISH_DISTRIBUTION':
      return 'Bullish Distribution';
    case 'BEARISH_DISTRIBUTION':
      return 'Bearish Distribution';
    case 'NO_CLEAR_AMD_PATTERN':
      return 'No Clear AMD';
    default:
      return 'Unavailable';
  }
}

function formatProviderName(provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN' | null | undefined): string {
  if (!provider) return 'Feed Standby';
  if (provider === 'Twelve Data') return 'Twelve Data';
  if (provider === 'MetalflowAPI') return 'Metalflow API';
  if (provider === 'MIXED_REJECTED') return 'Mixed Feed Blocked';
  return 'Feed Standby';
}

function formatOpportunityLabel(cls: OpportunityClassification): string {
  switch (cls) {
    case 'CONFIRMED_SETUP':
      return 'Confirmed Setup';
    case 'DEVELOPING_SETUP':
      return 'Developing Setup';
    default:
      return 'No Valid Setup';
  }
}

function mapDecision(
  rawDecision: string | undefined,
  isReliable: boolean,
  vetoApplied: boolean,
  opportunityClassification?: OpportunityClassification,
  underlyingTechnical?: AuthoritativeDecision
): { decision: AuthoritativeDecision; label: string; executionStatusLabel: string } {
  if (!isReliable) {
    return {
      decision: 'WAIT',
      label: 'WAIT',
      executionStatusLabel: 'Data verification required',
    };
  }
  if (vetoApplied) {
    return {
      decision: 'WAIT',
      label: 'WAIT',
      executionStatusLabel:
        underlyingTechnical && underlyingTechnical !== 'WAIT'
          ? `Active news event restriction (${underlyingTechnical} technical setup held)`
          : 'Active news event restriction — temporarily avoid execution',
    };
  }
  if (rawDecision === 'BUY_CONDITIONAL' || rawDecision === 'BUY') {
    return {
      decision: 'BUY',
      label: 'BUY',
      executionStatusLabel: 'Confirmed conditional long setup',
    };
  }
  if (rawDecision === 'SELL_CONDITIONAL' || rawDecision === 'SELL') {
    return {
      decision: 'SELL',
      label: 'SELL',
      executionStatusLabel: 'Confirmed conditional short setup',
    };
  }
  if (
    rawDecision === 'WAIT_AWAITING_CONFIRMATION' ||
    opportunityClassification === 'DEVELOPING_SETUP'
  ) {
    return {
      decision: 'WAIT',
      label: 'WAIT',
      executionStatusLabel: 'Developing setup — awaiting confirmation',
    };
  }
  return {
    decision: 'WAIT',
    label: 'WAIT',
    executionStatusLabel: 'No valid trading setup',
  };
}

function buildLevelFromUnified(
  tierLevel: UnifiedSRTierLevel,
  side: 'RESISTANCE' | 'SUPPORT',
  spotPrice: number | null
): AuthoritativeLevelItem {
  const validPrice =
    tierLevel.price !== null &&
    Number.isFinite(tierLevel.price) &&
    tierLevel.source !== 'PRICE_DISCOVERY' &&
    tierLevel.source !== 'NONE'
      ? tierLevel.price
      : null;

  const distancePrice =
    validPrice !== null && spotPrice !== null && spotPrice > 0 ? validPrice - spotPrice : null;
  const distancePct =
    distancePrice !== null && spotPrice !== null && spotPrice > 0
      ? (distancePrice / spotPrice) * 100
      : null;

  return {
    tier: tierLevel.tier,
    side,
    label: tierLevel.label,
    price: validPrice,
    zoneLow: validPrice !== null ? tierLevel.zoneLow : null,
    zoneHigh: validPrice !== null ? tierLevel.zoneHigh : null,
    source: tierLevel.source,
    timeframe: tierLevel.timeframe,
    strengthLabel: tierLevel.strengthLabel,
    status: tierLevel.status,
    distancePrice,
    distancePct,
    note: tierLevel.note,
  };
}

function buildFallbackLevel(
  tier: AuthoritativeLevelItem['tier'],
  side: 'RESISTANCE' | 'SUPPORT',
  label: string,
  price: number | null,
  timeframe: TimeframeCode,
  spotPrice: number | null,
  isDiscoveryEmpty: boolean
): AuthoritativeLevelItem {
  const validPrice =
    !isDiscoveryEmpty && price !== null && Number.isFinite(price) && price > 0 ? price : null;
  const distancePrice =
    validPrice !== null && spotPrice !== null && spotPrice > 0 ? validPrice - spotPrice : null;
  const distancePct =
    distancePrice !== null && spotPrice !== null && spotPrice > 0
      ? (distancePrice / spotPrice) * 100
      : null;

  return {
    tier,
    side,
    label,
    price: validPrice,
    zoneLow: null,
    zoneHigh: null,
    source: isDiscoveryEmpty ? 'PRICE_DISCOVERY' : validPrice !== null ? 'LEGACY_SWING' : 'NONE',
    timeframe,
    strengthLabel: validPrice !== null ? 'STRUCTURAL' : 'NONE',
    status: isDiscoveryEmpty ? 'PRICE_DISCOVERY' : validPrice !== null ? 'ACTIVE' : 'UNAVAILABLE',
    distancePrice,
    distancePct,
    note: isDiscoveryEmpty
      ? 'Price discovery — no verified historical swing in window'
      : validPrice !== null
        ? 'Derived from swing structure'
        : 'Awaiting verified candle history',
  };
}

function buildVolatilityWarning(
  atrReport: RealTimeAtrReport | null
): AuthoritativeVolatilityWarning {
  if (!atrReport || atrReport.isFallback || !Number.isFinite(atrReport.currentAtr) || atrReport.currentAtr <= 0) {
    return {
      level: 'UNAVAILABLE',
      isWarning: false,
      label: 'Volatility Standby',
      detail: 'Awaiting verified ATR bars',
      atrValue: null,
      atrPctOfPrice: null,
      barExhaustionPct: null,
      recommendedStopMultiplier: null,
    };
  }

  const atrPct = Number.isFinite(atrReport.atrPctOfPrice) ? atrReport.atrPctOfPrice : 0;
  const exhaustionPct = Number.isFinite(atrReport.currentBarExhaustionPct)
    ? atrReport.currentBarExhaustionPct
    : 0;
  const stopMult = Number.isFinite(atrReport.recommendedMultiplier)
    ? atrReport.recommendedMultiplier
    : 1.5;

  const exhausted = exhaustionPct >= 85;
  const isExtreme = atrReport.regime === 'EXTREME_VOLATILITY';
  const isHigh = atrReport.regime === 'ELEVATED_EXPANDING';
  const isLow = atrReport.regime === 'LOW_COMPRESSED';
  const isWarning = isExtreme || isHigh || exhausted;

  const level: AuthoritativeVolatilityWarning['level'] = isExtreme
    ? 'EXTREME'
    : isHigh
      ? 'HIGH'
      : isLow
        ? 'LOW'
        : 'NORMAL';

  const label = isExtreme
    ? 'Extreme Volatility Warning'
    : isHigh
      ? 'High Volatility Warning'
      : exhausted
        ? 'Bar Range Exhausted'
        : isLow
          ? 'Low Volatility'
          : 'Normal Volatility';

  const detail = `ATR(14) ${atrPct.toFixed(2)}% of spot · Bar ${Math.round(
    exhaustionPct
  )}% exhausted · ${stopMult.toFixed(1)}x SL buffer`;

  return {
    level,
    isWarning,
    label,
    detail,
    atrValue: atrReport.currentAtr,
    atrPctOfPrice: atrPct,
    barExhaustionPct: exhaustionPct,
    recommendedStopMultiplier: stopMult,
  };
}

/**
 * Single authoritative analytical state resolver shared across Dashboard & Analytics.
 * Read-only over existing analytical engine outputs: never fabricates prices or
 * promotes an unconfirmed directional bias into a BUY/SELL recommendation.
 */
export function buildAuthoritativeDashboardState(
  input: AuthoritativeStateInput
): AuthoritativeDashboardState {
  const {
    instrument,
    selectedTimeframe,
    report,
    snapshot,
    atrReport,
    connectionState,
    intelligenceEngineMode = 'SHADOW',
  } = input;

  const dp = instrument.decimalPlaces;
  const spotPrice =
    snapshot.price.status !== 'UNAVAILABLE' && snapshot.price.price !== null
      ? snapshot.price.price
      : report && report.isDataReliable && Number.isFinite(report.currentPrice) && report.currentPrice > 0
        ? report.currentPrice
        : null;

  const dailyChangeAvailable =
    snapshot.dailyChange.status !== 'UNAVAILABLE' &&
    snapshot.dailyChange.percentChange !== null &&
    Number.isFinite(snapshot.dailyChange.percentChange);

  const volatility = buildVolatilityWarning(atrReport);

  const intel = report?.intelligence;
  const usePhase3 =
    Boolean(report && intel?.tradeSetup && intel?.marketStructure) &&
    intelligenceEngineMode !== 'LEGACY_ROLLBACK';

  const activeTimeframe: TimeframeCode =
    intel?.provenance?.sourceTimeframe ?? report?.primaryTimeframe ?? selectedTimeframe;

  const providerLabel = formatProviderName(
    snapshot.price.provider ?? intel?.provenance?.provider ?? report?.primarySourceProvider
  );

  const freshnessLabel = snapshot.price.operationalStatusLabel;

  if (usePhase3 && report && intel && intel.tradeSetup && intel.marketStructure) {
    const ts = intel.tradeSetup;
    const ms = intel.marketStructure;
    const amd = intel.amd;
    const mtf = intel.multiTimeframe;
    const unifiedSR = intel.unifiedSR;
    const shadow = intel.shadowComparison;

    const isReliable = Boolean(report.isDataReliable) && Boolean(ms.providerValid);
    const newsRisk = ts.newsRisk;
    const opportunityClassification: OpportunityClassification =
      ts.opportunityClassification ??
      (ts.opportunityStatus === 'READY'
        ? 'CONFIRMED_SETUP'
        : ts.opportunityStatus === 'DEVELOPING'
          ? 'DEVELOPING_SETUP'
          : 'NO_VALID_SETUP');
    const opportunityLabel =
      ts.opportunityClassificationLabel ?? formatOpportunityLabel(opportunityClassification);

    const underlyingTechnicalDecision: AuthoritativeDecision =
      ts.underlyingTechnicalDecision ??
      (ts.decision === 'BUY_CONDITIONAL'
        ? 'BUY'
        : ts.decision === 'SELL_CONDITIONAL'
          ? 'SELL'
          : 'WAIT');

    const mappedDecision = mapDecision(
      ts.decision,
      isReliable,
      Boolean(newsRisk?.vetoApplied),
      opportunityClassification,
      underlyingTechnicalDecision
    );

    // Authoritative directional bias strictly from causal Market Structure
    const directionalBias: MarketBias = ms.confirmedBias ?? 'NEUTRAL';
    const marketRegime: StructureRegime = ms.regime ?? 'INSUFFICIENT_DATA';

    const biasMatchesExecution =
      (directionalBias === 'BULLISH' && mappedDecision.decision === 'BUY') ||
      (directionalBias === 'BEARISH' && mappedDecision.decision === 'SELL') ||
      (directionalBias === 'NEUTRAL' && mappedDecision.decision === 'WAIT');

    const safeChecks = ensureArray(ts.confluence?.checks);
    const blockingChecks = safeChecks.filter(
      (c) => c.status === 'FAILED' || c.status === 'DEVELOPING' || c.status === 'UNAVAILABLE'
    );
    const supportingChecks = safeChecks.filter((c) => c.status === 'PASSED');

    const essentialChecks = safeChecks.filter((c) => c.tier === 'ESSENTIAL');
    const supportingTierChecks = safeChecks.filter((c) => c.tier === 'SUPPORTING');
    const essentialPassed =
      ts.confluence?.essentialPassed ??
      essentialChecks.filter((c) => c.status === 'PASSED').length;
    const essentialTotal = ts.confluence?.essentialTotal ?? (essentialChecks.length || 4);
    const supportingPassed =
      ts.confluence?.supportingPassed ??
      supportingTierChecks.filter((c) => c.status === 'PASSED').length;
    const supportingTotal = ts.confluence?.supportingTotal ?? (supportingTierChecks.length || 3);

    // Explicit bias vs. execution reconciliation note
    let biasVsExecutionNote: string | null = null;
    if (!biasMatchesExecution) {
      if (mappedDecision.decision === 'WAIT' && directionalBias !== 'NEUTRAL') {
        const failedLabels = blockingChecks
          .filter((c) => c.tier === 'ESSENTIAL' || c.status === 'FAILED')
          .slice(0, 2)
          .map((c) => c.label)
          .join(' & ');
        if (newsRisk?.vetoApplied) {
          biasVsExecutionNote =
            underlyingTechnicalDecision !== 'WAIT'
              ? `${directionalBias} structural bias with a confirmed ${underlyingTechnicalDecision} technical setup, but execution is temporarily held (WAIT) due to active event trading restriction.`
              : `${directionalBias} structural bias, but WAIT is enforced due to active high-impact news restriction.`;
        } else if (ts.waitDiagnosis?.isWait && ts.waitDiagnosis.primaryReason) {
          biasVsExecutionNote = `${directionalBias} directional bias does not trigger execution yet — ${ts.waitDiagnosis.primaryReason}`;
        } else if (failedLabels) {
          biasVsExecutionNote = `${directionalBias} directional bias does not trigger execution yet — WAIT enforced until ${failedLabels} confirm.`;
        } else {
          biasVsExecutionNote = `${directionalBias} directional bias is present, but execution remains WAIT pending confirmation.`;
        }
      } else if (mappedDecision.decision !== 'WAIT' && directionalBias === 'NEUTRAL') {
        biasVsExecutionNote = `Conditional ${mappedDecision.decision} setup is evaluated inside a ${String(marketRegime).toLowerCase()} regime — verify breakout/retest confirmation before acting.`;
      } else if (
        (mappedDecision.decision === 'BUY' && directionalBias === 'BEARISH') ||
        (mappedDecision.decision === 'SELL' && directionalBias === 'BULLISH')
      ) {
        biasVsExecutionNote = `Counter-trend conditional ${mappedDecision.decision} setup at a major structural zone against ${directionalBias} primary structure — disciplined invalidation and reduced exposure advised.`;
      }
    }

    // Authoritative S&R from Unified 4-Tier Hierarchy
    const majorResistance = unifiedSR?.majorResistance
      ? buildLevelFromUnified(unifiedSR.majorResistance, 'RESISTANCE', spotPrice)
      : buildFallbackLevel(
          'MAJOR_RESISTANCE',
          'RESISTANCE',
          'Major Resistance',
          report.nextResistance,
          activeTimeframe,
          spotPrice,
          report.hasHistoricalOverheadResistance === false
        );
    const nearestResistance = unifiedSR?.nearestResistance
      ? buildLevelFromUnified(unifiedSR.nearestResistance, 'RESISTANCE', spotPrice)
      : buildFallbackLevel(
          'NEAREST_RESISTANCE',
          'RESISTANCE',
          'Nearest Resistance',
          report.primaryResistance,
          activeTimeframe,
          spotPrice,
          report.hasHistoricalOverheadResistance === false
        );
    const nearestSupport = unifiedSR?.nearestSupport
      ? buildLevelFromUnified(unifiedSR.nearestSupport, 'SUPPORT', spotPrice)
      : buildFallbackLevel(
          'NEAREST_SUPPORT',
          'SUPPORT',
          'Nearest Support',
          report.primarySupport,
          activeTimeframe,
          spotPrice,
          report.hasHistoricalUnderneathSupport === false
        );
    const majorSupport = unifiedSR?.majorSupport
      ? buildLevelFromUnified(unifiedSR.majorSupport, 'SUPPORT', spotPrice)
      : buildFallbackLevel(
          'MAJOR_SUPPORT',
          'SUPPORT',
          'Major Support',
          report.nextSupport,
          activeTimeframe,
          spotPrice,
          report.hasHistoricalUnderneathSupport === false
        );

    // Authoritative News Risk (4-tier non-destructive)
    const newsLevel: AuthoritativeNewsRiskLevel =
      !newsRisk || newsRisk.newsUnavailableBanner ? 'UNAVAILABLE' : newsRisk.riskLevel;
    const newsRegime: NewsRiskRegime | 'UNAVAILABLE' =
      !newsRisk || newsRisk.newsUnavailableBanner
        ? 'UNAVAILABLE'
        : (newsRisk.regime ??
          (newsRisk.vetoApplied
            ? 'ACTIVE_RESTRICTION'
            : newsRisk.riskLevel === 'HIGH'
              ? 'HIGH_IMPACT_APPROACHING'
              : newsRisk.riskLevel === 'ELEVATED'
                ? 'ELEVATED_VOLATILITY'
                : 'NORMAL'));
    const newsRegimeLabel =
      !newsRisk || newsRisk.newsUnavailableBanner
        ? 'Unavailable'
        : (newsRisk.regimeLabel ??
          (newsRegime === 'ACTIVE_RESTRICTION'
            ? 'Active Event Restriction'
            : newsRegime === 'HIGH_IMPACT_APPROACHING'
              ? 'High-Impact Approaching'
              : newsRegime === 'ELEVATED_VOLATILITY'
                ? 'Elevated Volatility'
                : 'Normal News Conditions'));
    const newsExecutionPosture: NewsExecutionPosture | 'UNAVAILABLE' =
      !newsRisk || newsRisk.newsUnavailableBanner
        ? 'UNAVAILABLE'
        : (newsRisk.executionPosture ??
          (newsRegime === 'ACTIVE_RESTRICTION'
            ? 'AVOID_EXECUTION'
            : newsRegime === 'HIGH_IMPACT_APPROACHING'
              ? 'REDUCE_EXPOSURE'
              : newsRegime === 'ELEVATED_VOLATILITY'
                ? 'CAUTION'
                : 'PROCEED_NORMAL'));
    const newsExecutionGuidance =
      !newsRisk || newsRisk.newsUnavailableBanner
        ? 'Verify scheduled USD macro calendar externally before executing.'
        : (newsRisk.executionGuidance ??
          (newsExecutionPosture === 'AVOID_EXECUTION'
            ? 'Temporarily avoid new execution during active release; technical structure remains tracked.'
            : newsExecutionPosture === 'REDUCE_EXPOSURE'
              ? 'Reduce position exposure and tighten risk management ahead of high-impact event.'
              : newsExecutionPosture === 'CAUTION'
                ? 'Proceed with caution and account for elevated spread/volatility.'
                : 'Normal news conditions — proceed per standard risk plan.'));
    const newsLabel =
      newsLevel === 'UNAVAILABLE'
        ? 'Unavailable'
        : newsRegime === 'ACTIVE_RESTRICTION'
          ? 'Active Restriction'
          : newsRegime === 'HIGH_IMPACT_APPROACHING'
            ? 'High Approaching'
            : newsRegime === 'ELEVATED_VOLATILITY'
              ? 'Elevated Vol'
              : 'Normal';

    // Collect transparent module disagreements
    const disagreements: ModuleDisagreementItem[] = [];

    if (biasVsExecutionNote) {
      disagreements.push({
        id: 'bias-vs-execution',
        category: 'BIAS_VS_EXECUTION',
        severity: 'MODERATE',
        title: `Directional Bias (${directionalBias}) vs Execution (${mappedDecision.decision})`,
        explanation: biasVsExecutionNote,
      });
    }

    if (
      amd &&
      amd.classification !== 'NO_CLEAR_AMD_PATTERN' &&
      amd.directionalInterpretation !== 'NEUTRAL' &&
      directionalBias !== 'NEUTRAL' &&
      amd.directionalInterpretation !== directionalBias
    ) {
      disagreements.push({
        id: 'amd-vs-structure',
        category: 'AMD_DIVERGENCE',
        severity: 'MODERATE',
        title: `AMD (${amd.directionalInterpretation}) diverges from Structure (${directionalBias})`,
        explanation: `AMD hypothesis (${formatAmdLabel(amd.classification)}) leans ${amd.directionalInterpretation}, while primary market structure remains ${directionalBias}.`,
      });
    }

    if (mtf) {
      if (
        mtf.disagreementAnalysis &&
        mtf.disagreementAnalysis.classification !== 'ALIGNED' &&
        mtf.disagreementAnalysis.classification !== 'INSUFFICIENT_DATA'
      ) {
        disagreements.push({
          id: 'mtf-disagreement-classified',
          category: 'MTF_CONFLICT',
          severity:
            mtf.disagreementAnalysis.classification === 'GENUINE_STRUCTURAL_CONFLICT'
              ? 'MATERIAL'
              : 'INFO',
          title: `MTF Regime: ${mtf.disagreementAnalysis.label}`,
          explanation: mtf.disagreementAnalysis.implication,
        });
      } else {
        ensureArray(mtf.conflictNotes)
          .slice(0, 2)
          .forEach((note, idx) => {
            disagreements.push({
              id: `mtf-conflict-${idx}`,
              category: 'MTF_CONFLICT',
              severity: 'MODERATE',
              title: 'Multi-Timeframe Divergence',
              explanation: note,
            });
          });
      }
    }

    if (shadow) {
      ensureArray(shadow.discrepancies)
        .filter((d) => d.severity === 'MATERIAL' || d.severity === 'MODERATE')
        .slice(0, 3)
        .forEach((d, idx) => {
          disagreements.push({
            id: `shadow-${d.field}-${idx}`,
            category: 'ENGINE_AUDIT',
            severity: d.severity,
            title: `Legacy vs Phase 3: ${String(d.field).replace(/_/g, ' ')}`,
            explanation: `Phase 3 reports ${d.intelligenceValue} while legacy module reported ${d.legacyValue}. ${d.rationale}`,
          });
        });
    }

    const activeScenario =
      mappedDecision.decision === 'SELL'
        ? ts.bearishScenario ?? null
        : mappedDecision.decision === 'BUY'
          ? ts.bullishScenario ?? null
          : ts.preferredDirection === 'BEARISH'
            ? ts.bearishScenario ?? null
            : ts.bullishScenario ?? null;

    return {
      symbol: instrument.symbol,
      timeframe: activeTimeframe,
      decimalPlaces: dp,
      sourceEngine: 'PHASE3',
      isDataReliable: isReliable,
      dataStatusLabel: isReliable ? 'Verified Analysis' : 'Data Limited',
      providerLabel,
      freshnessLabel,
      operationalStatus: snapshot.price.operationalStatus,
      operationalStatusLabel: snapshot.price.operationalStatusLabel,
      retrievedAtUtc: snapshot.price.retrievedAtUtc,
      retrievedAtCat: snapshot.price.retrievedAtCat,
      latestCandleIsComplete: snapshot.price.latestCandleIsComplete,
      bidAskAvailable: snapshot.price.bidAskAvailable,
      bidAskNote: snapshot.price.bidAskNote,
      lastCandleUtc: intel.provenance?.lastCandleTimestampUtc ?? snapshot.price.latestCandleUtc,
      confirmedCandleCount: intel.provenance?.confirmedCandleCount ?? ms.confirmedCandleCount,

      price: spotPrice,
      priceStatus: snapshot.price.status,
      dailyChangePct: dailyChangeAvailable ? snapshot.dailyChange.percentChange : null,
      dailyChangeAbs: dailyChangeAvailable ? snapshot.dailyChange.absoluteChange : null,
      dailyChangeAvailable,
      volatility,

      decision: mappedDecision.decision,
      decisionLabel: mappedDecision.label,
      executionStatusLabel: mappedDecision.executionStatusLabel,
      opportunityClassification,
      opportunityLabel,
      underlyingTechnicalDecision,
      directionalBias,
      marketRegime,
      structureSummary: ms.summaryLabel,
      biasMatchesExecution,
      biasVsExecutionNote,

      confluence: {
        passedCount: ts.confluence?.passedCount ?? supportingChecks.length,
        totalChecks: ts.confluence?.totalChecks ?? 7,
        availableChecks: ts.confluence?.availableChecks ?? safeChecks.length,
        essentialPassed,
        essentialTotal,
        supportingPassed,
        supportingTotal,
        tier: ts.confluence?.tier ?? 'WEAK',
        checks: safeChecks,
        blockingChecks,
        supportingChecks,
      },

      amd: {
        classification: amd?.classification ?? 'UNAVAILABLE',
        label: formatAmdLabel(amd?.classification ?? 'UNAVAILABLE'),
        evidenceQuality: amd?.evidenceQuality ?? 'NONE',
        directionalInterpretation: amd?.directionalInterpretation ?? 'NEUTRAL',
        summary: amd?.summary ?? 'AMD classification unavailable for current history.',
        nextEventToWatch: amd?.nextEventToWatch ?? null,
      },

      newsRisk: {
        level: newsLevel,
        label: newsLabel,
        regime: newsRegime,
        regimeLabel: newsRegimeLabel,
        executionPosture: newsExecutionPosture,
        executionGuidance: newsExecutionGuidance,
        vetoApplied: Boolean(newsRisk?.vetoApplied),
        vetoReason: newsRisk?.vetoReason ?? null,
        summary: newsRisk?.goldImpactSummary ?? 'Verified macro feed unavailable.',
        scheduledCount: ensureArray(newsRisk?.scheduledEvents).length,
        breakingCount: ensureArray(newsRisk?.breakingNews).length,
        isUnavailable: !newsRisk || Boolean(newsRisk.newsUnavailableBanner),
        hasStructuredCalendar: Boolean(newsRisk?.hasStructuredCalendar),
        calendarStatusMessage:
          newsRisk?.calendarStatusMessage ??
          'Structured high-impact calendar is unverified (RSS headlines only).',
        freshnessLabel: newsRisk?.freshnessLabel ?? 'Unavailable',
      },

      decisionRationale: ts.decisionRationale ?? 'Awaiting verified setup conditions.',
      mainRisk: ts.riskAssessment?.mainRisk ?? 'Exercise standard risk discipline.',
      invalidationSummary: ts.invalidationSummary ?? 'See structural invalidation level.',
      nextMoveToWatch: ts.nextMoveToWatch ?? 'Await closed-candle confirmation.',
      decisionReadiness: ts.decisionReadiness ?? null,
      mtfDisagreement: mtf?.disagreementAnalysis ?? null,
      waitDiagnosis: ts.waitDiagnosis ?? null,
      elevenPoint: ts.elevenPointRecommendation ?? null,
      activeScenario,
      bullishScenario: ts.bullishScenario ?? null,
      bearishScenario: ts.bearishScenario ?? null,

      keyLevels: {
        majorResistance,
        nearestResistance,
        nearestSupport,
        majorSupport,
        orderedLadder: [majorResistance, nearestResistance, nearestSupport, majorSupport],
        sourceTimeframe: unifiedSR?.sourceTimeframe ?? activeTimeframe,
        isOverheadDiscovery: unifiedSR?.isOverheadDiscovery ?? false,
        isUnderneathDiscovery: unifiedSR?.isUnderneathDiscovery ?? false,
        minorZoneCount: unifiedSR?.minorZoneCount ?? 0,
        manualLevelCount: unifiedSR?.manualLevelCount ?? 0,
        reconciliationNote: unifiedSR?.reconciliationNote ?? null,
      },

      disagreements,
    };
  }

  // Fallback path: Legacy report (e.g., LEGACY_ROLLBACK mode) or Standby when report not yet ready
  if (report) {
    const fo = report.finalOutlook;
    const mappedDecision = mapDecision(fo.primaryDecision, report.isDataReliable, false);
    const directionalBias = fo.marketBias;
    const biasMatchesExecution =
      (directionalBias === 'BULLISH' && mappedDecision.decision === 'BUY') ||
      (directionalBias === 'BEARISH' && mappedDecision.decision === 'SELL') ||
      (directionalBias === 'NEUTRAL' && mappedDecision.decision === 'WAIT');

    const biasVsExecutionNote =
      !biasMatchesExecution && mappedDecision.decision === 'WAIT' && directionalBias !== 'NEUTRAL'
        ? `${directionalBias} directional bias is present, but WAIT is enforced (${fo.setupStatusLabel}).`
        : null;

    const checks: ConfluenceCheckItem[] = ensureArray(fo?.conditions).map((c, idx) => ({
      id: (
        [
          'MARKET_STRUCTURE',
          'MTF_AGREEMENT',
          'SR_POSITIONING',
          'LIQUIDITY_CONFIRMATION',
          'AMD_ALIGNMENT',
          'ENTRY_CONFIRMATION',
          'RISK_REWARD',
        ] as const
      )[idx % 7],
      label: c.label,
      status: c.met ? 'PASSED' : 'FAILED',
      detail: c.detail,
    }));

    const majorResistance = buildFallbackLevel(
      'MAJOR_RESISTANCE',
      'RESISTANCE',
      'Major Resistance',
      report.nextResistance,
      activeTimeframe,
      spotPrice,
      report.hasHistoricalOverheadResistance === false
    );
    const nearestResistance = buildFallbackLevel(
      'NEAREST_RESISTANCE',
      'RESISTANCE',
      'Nearest Resistance',
      report.primaryResistance,
      activeTimeframe,
      spotPrice,
      report.hasHistoricalOverheadResistance === false
    );
    const nearestSupport = buildFallbackLevel(
      'NEAREST_SUPPORT',
      'SUPPORT',
      'Nearest Support',
      report.primarySupport,
      activeTimeframe,
      spotPrice,
      report.hasHistoricalUnderneathSupport === false
    );
    const majorSupport = buildFallbackLevel(
      'MAJOR_SUPPORT',
      'SUPPORT',
      'Major Support',
      report.nextSupport,
      activeTimeframe,
      spotPrice,
      report.hasHistoricalUnderneathSupport === false
    );

    const legacyAmdPhase = report.amdAnalysis?.phase ?? 'UNCLEAR';
    const legacyAmdLabel =
      legacyAmdPhase === 'ACCUMULATION'
        ? 'Accumulation'
        : legacyAmdPhase === 'MANIPULATION'
          ? 'Potential Manipulation'
          : legacyAmdPhase === 'DISTRIBUTION' || legacyAmdPhase === 'EXPANSION'
            ? 'Distribution'
            : 'No Clear AMD';

    const disagreements: ModuleDisagreementItem[] = [];
    if (biasVsExecutionNote) {
      disagreements.push({
        id: 'legacy-bias-vs-execution',
        category: 'BIAS_VS_EXECUTION',
        severity: 'MODERATE',
        title: `Directional Bias (${directionalBias}) vs Execution (${mappedDecision.decision})`,
        explanation: biasVsExecutionNote,
      });
    }

    return {
      symbol: instrument.symbol,
      timeframe: activeTimeframe,
      decimalPlaces: dp,
      sourceEngine: 'LEGACY',
      isDataReliable: report.isDataReliable,
      dataStatusLabel: report.isDataReliable ? 'Legacy Engine Active' : 'Data Limited',
      providerLabel,
      freshnessLabel,
      operationalStatus: snapshot.price.operationalStatus,
      operationalStatusLabel: snapshot.price.operationalStatusLabel,
      retrievedAtUtc: snapshot.price.retrievedAtUtc,
      retrievedAtCat: snapshot.price.retrievedAtCat,
      latestCandleIsComplete: snapshot.price.latestCandleIsComplete,
      bidAskAvailable: snapshot.price.bidAskAvailable,
      bidAskNote: snapshot.price.bidAskNote,
      lastCandleUtc: snapshot.price.latestCandleUtc,
      confirmedCandleCount: null,

      price: spotPrice,
      priceStatus: snapshot.price.status,
      dailyChangePct: dailyChangeAvailable ? snapshot.dailyChange.percentChange : null,
      dailyChangeAbs: dailyChangeAvailable ? snapshot.dailyChange.absoluteChange : null,
      dailyChangeAvailable,
      volatility,

      decision: mappedDecision.decision,
      decisionLabel: mappedDecision.label,
      executionStatusLabel: fo.setupStatusLabel || mappedDecision.executionStatusLabel,
      opportunityClassification:
        mappedDecision.decision !== 'WAIT'
          ? 'CONFIRMED_SETUP'
          : directionalBias !== 'NEUTRAL'
            ? 'DEVELOPING_SETUP'
            : 'NO_VALID_SETUP',
      opportunityLabel:
        mappedDecision.decision !== 'WAIT'
          ? 'Confirmed Setup'
          : directionalBias !== 'NEUTRAL'
            ? 'Developing Setup'
            : 'No Valid Setup',
      underlyingTechnicalDecision: mappedDecision.decision,
      directionalBias,
      marketRegime:
        report.marketRegime === 'TRENDING'
          ? directionalBias === 'BULLISH'
            ? 'BULLISH'
            : directionalBias === 'BEARISH'
              ? 'BEARISH'
              : 'TRANSITIONAL'
          : report.marketRegime === 'CONSOLIDATING'
            ? 'RANGING'
            : 'TRANSITIONAL',
      structureSummary: report.multiCandleStructureLabel,
      biasMatchesExecution,
      biasVsExecutionNote,

      confluence: {
        passedCount: fo.confluenceScore,
        totalChecks: fo.confluenceTotal,
        availableChecks: fo.confluenceTotal,
        essentialPassed: Math.min(4, fo.confluenceScore),
        essentialTotal: 4,
        supportingPassed: Math.max(0, fo.confluenceScore - 4),
        supportingTotal: 3,
        tier: fo.setupStrength,
        checks,
        blockingChecks: checks.filter((c) => c.status !== 'PASSED'),
        supportingChecks: checks.filter((c) => c.status === 'PASSED'),
      },

      amd: {
        classification: 'NO_CLEAR_AMD_PATTERN',
        label: legacyAmdLabel,
        evidenceQuality: 'MODERATE',
        directionalInterpretation: directionalBias,
        summary: report.amdAnalysis?.hypothesis ?? 'Legacy AMD phase reading.',
        nextEventToWatch: null,
      },

      newsRisk: {
        level: 'UNAVAILABLE',
        label: 'Check News Desk',
        regime: 'UNAVAILABLE',
        regimeLabel: 'Unavailable',
        executionPosture: 'UNAVAILABLE',
        executionGuidance: 'Inspect Macro Calendar for upcoming USD catalysts.',
        vetoApplied: false,
        vetoReason: null,
        summary: report.macroDrivers[0] ?? 'Inspect Macro Calendar for upcoming USD catalysts.',
        scheduledCount: 0,
        breakingCount: 0,
        isUnavailable: true,
        hasStructuredCalendar: false,
        calendarStatusMessage:
          'Structured economic calendar is unavailable in legacy fallback mode.',
        freshnessLabel: 'Legacy mode — inspect News screen',
      },

      decisionRationale: fo.decisionRationale,
      mainRisk: report.tradeIdea.keyRisks,
      invalidationSummary: fo.invalidationCondition,
      nextMoveToWatch: fo.finalInstructionOneSentence,
      decisionReadiness: null,
      mtfDisagreement: null,
      waitDiagnosis: null,
      elevenPoint: null,
      activeScenario: null,
      bullishScenario: null,
      bearishScenario: null,

      keyLevels: {
        majorResistance,
        nearestResistance,
        nearestSupport,
        majorSupport,
        orderedLadder: [majorResistance, nearestResistance, nearestSupport, majorSupport],
        sourceTimeframe: activeTimeframe,
        isOverheadDiscovery: report.hasHistoricalOverheadResistance === false,
        isUnderneathDiscovery: report.hasHistoricalUnderneathSupport === false,
        minorZoneCount: 0,
        manualLevelCount: 0,
        reconciliationNote: null,
      },

      disagreements,
    };
  }

  // Standby (initial load before candles/analysis complete)
  const emptyLevel = (
    tier: AuthoritativeLevelItem['tier'],
    side: 'RESISTANCE' | 'SUPPORT',
    label: string
  ): AuthoritativeLevelItem => ({
    tier,
    side,
    label,
    price: null,
    zoneLow: null,
    zoneHigh: null,
    source: 'NONE',
    timeframe: selectedTimeframe,
    strengthLabel: 'NONE',
    status: 'UNAVAILABLE',
    distancePrice: null,
    distancePct: null,
    note: 'Awaiting verified candle history',
  });

  const majorResistance = emptyLevel('MAJOR_RESISTANCE', 'RESISTANCE', 'Major Resistance');
  const nearestResistance = emptyLevel('NEAREST_RESISTANCE', 'RESISTANCE', 'Nearest Resistance');
  const nearestSupport = emptyLevel('NEAREST_SUPPORT', 'SUPPORT', 'Nearest Support');
  const majorSupport = emptyLevel('MAJOR_SUPPORT', 'SUPPORT', 'Major Support');

  return {
    symbol: instrument.symbol,
    timeframe: selectedTimeframe,
    decimalPlaces: dp,
    sourceEngine: 'STANDBY',
    isDataReliable: false,
    dataStatusLabel: 'Awaiting Data',
    providerLabel,
    freshnessLabel,
    operationalStatus: snapshot.price.operationalStatus,
    operationalStatusLabel: snapshot.price.operationalStatusLabel,
    retrievedAtUtc: snapshot.price.retrievedAtUtc,
    retrievedAtCat: snapshot.price.retrievedAtCat,
    latestCandleIsComplete: snapshot.price.latestCandleIsComplete,
    bidAskAvailable: snapshot.price.bidAskAvailable,
    bidAskNote: snapshot.price.bidAskNote,
    lastCandleUtc: snapshot.price.latestCandleUtc,
    confirmedCandleCount: null,

    price: spotPrice,
    priceStatus: snapshot.price.status,
    dailyChangePct: dailyChangeAvailable ? snapshot.dailyChange.percentChange : null,
    dailyChangeAbs: dailyChangeAvailable ? snapshot.dailyChange.absoluteChange : null,
    dailyChangeAvailable,
    volatility,

    decision: 'WAIT',
    decisionLabel: 'WAIT',
    executionStatusLabel: 'Awaiting verified market history',
    opportunityClassification: 'NO_VALID_SETUP',
    opportunityLabel: 'No Valid Setup',
    underlyingTechnicalDecision: 'WAIT',
    directionalBias: 'NEUTRAL',
    marketRegime: 'INSUFFICIENT_DATA',
    structureSummary: 'Loading verified candle series',
    biasMatchesExecution: true,
    biasVsExecutionNote: null,

    confluence: {
      passedCount: 0,
      totalChecks: 7,
      availableChecks: 0,
      essentialPassed: 0,
      essentialTotal: 4,
      supportingPassed: 0,
      supportingTotal: 3,
      tier: 'UNAVAILABLE',
      checks: [],
      blockingChecks: [],
      supportingChecks: [],
    },

    amd: {
      classification: 'UNAVAILABLE',
      label: 'Standby',
      evidenceQuality: 'NONE',
      directionalInterpretation: 'NEUTRAL',
      summary: 'Awaiting verified candle series.',
      nextEventToWatch: null,
    },

    newsRisk: {
      level: 'UNAVAILABLE',
      label: 'Standby',
      regime: 'UNAVAILABLE',
      regimeLabel: 'Standby',
      executionPosture: 'UNAVAILABLE',
      executionGuidance: 'Awaiting verified macro feed.',
      vetoApplied: false,
      vetoReason: null,
      summary: 'Awaiting verified macro feed.',
      scheduledCount: 0,
      breakingCount: 0,
      isUnavailable: true,
      hasStructuredCalendar: false,
      calendarStatusMessage:
        'Structured economic calendar is unavailable until candle and news feeds finish loading.',
      freshnessLabel: 'Standby',
    },

    decisionRationale: `Fetching verified ${instrument.symbol} candle history before issuing a trading decision.`,
    mainRisk: 'Do not enter positions without verified price history.',
    invalidationSummary: 'Standby until structure completes.',
    nextMoveToWatch: 'Wait for candle history to finish loading.',
    decisionReadiness: null,
    mtfDisagreement: null,
    waitDiagnosis: null,
    elevenPoint: null,
    activeScenario: null,
    bullishScenario: null,
    bearishScenario: null,

    keyLevels: {
      majorResistance,
      nearestResistance,
      nearestSupport,
      majorSupport,
      orderedLadder: [majorResistance, nearestResistance, nearestSupport, majorSupport],
      sourceTimeframe: selectedTimeframe,
      isOverheadDiscovery: false,
      isUnderneathDiscovery: false,
      minorZoneCount: 0,
      manualLevelCount: 0,
      reconciliationNote: null,
    },

    disagreements: [],
  };
}

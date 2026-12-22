import type {
  MarketBias,
  MarketProviderName,
  TimeframeCode,
} from '../../types/argon';

export const ANALYTICAL_PARAMETER_VERSION = '3.3.1-safeguards';

export type IndicatorReadinessState = 'INSUFFICIENT_HISTORY' | 'WARMING_UP' | 'READY';

export type VolumeClassification = 'EXCHANGE_VOLUME' | 'TICK_VOLUME' | 'UNAVAILABLE';

export interface IndicatorReadinessConfig {
  /** Maximum remaining initial-seed influence (0 < maxSeedWeight < 1). Default 0.05 (5%). */
  readonly maxSeedWeight: number;
}

export interface IndicatorMetricSnapshot {
  readonly value: number | null;
  readonly readiness: IndicatorReadinessState;
  readonly closedBarsUsed: number;
  readonly minSeedBars: number;
  readonly fullWarmupBars: number;
  readonly remainingSeedWeight: number | null;
  readonly maxSeedWeightThreshold: number;
  readonly convergenceCriterion: string;
  readonly method: string;
}

export type InstrumentPrecisionSource =
  | 'PROVIDER_VERIFIED'
  | 'INSTRUMENT_REGISTRY'
  | 'FALLBACK_DISPLAY_DECIMAL';

export interface InstrumentPrecisionConfig {
  readonly symbol: string;
  readonly tickSize: number;
  readonly pipSize: number;
  readonly displayDecimalPlaces: number;
  readonly source: InstrumentPrecisionSource;
  readonly note: string;
}

export interface VolumeMetricSnapshot {
  readonly classification: VolumeClassification;
  readonly latestClosedVolume: number | null;
  readonly averageSixBarVolume: number | null;
  readonly note: string;
}

export interface IndicatorReadinessSnapshot {
  readonly ema20: IndicatorMetricSnapshot;
  readonly ema50: IndicatorMetricSnapshot;
  readonly atr14: IndicatorMetricSnapshot;
  readonly volume: VolumeMetricSnapshot;
  readonly confirmedCandleCount: number;
  readonly unconfirmedCandleCount: number;
}

export type IntelligenceModuleKey =
  | 'INDICATORS'
  | 'MARKET_STRUCTURE'
  | 'SUPPORT_RESISTANCE'
  | 'LIQUIDITY'
  | 'AMD'
  | 'MTF'
  | 'TRADE_SETUP'
  | 'NEWS_RISK';

export type EvidencePolarity = 'SUPPORTING' | 'OPPOSING' | 'NEUTRAL' | 'WARNING';

export interface EvidenceItem {
  readonly id: string;
  readonly module: IntelligenceModuleKey;
  readonly polarity: EvidencePolarity;
  readonly factor: string;
  readonly detail: string;
  readonly price?: number;
  readonly timestampUtc?: string | null;
}

// ============================================================================
// MODULE 1: MARKET STRUCTURE (IMMUTABLE, CAUSAL, NON-REPAINTING)
// ============================================================================

export type SwingSide = 'HIGH' | 'LOW';

export type SwingClassification =
  | 'INITIAL_HIGH'
  | 'INITIAL_LOW'
  | 'HH'
  | 'HL'
  | 'LH'
  | 'LL'
  | 'EH'
  | 'EL';

export type StructureRegime =
  | 'BULLISH'
  | 'BEARISH'
  | 'RANGING'
  | 'TRANSITIONAL'
  | 'INSUFFICIENT_DATA';

export type StructureEventType =
  | 'BOS_BULLISH'
  | 'BOS_BEARISH'
  | 'CHOCH_BULLISH'
  | 'CHOCH_BEARISH';

export interface ConfirmedSwingPivot {
  readonly id: string;
  readonly side: SwingSide;
  readonly classification: SwingClassification;
  readonly price: number;
  readonly candleIndex: number;
  readonly confirmedAtIndex: number;
  readonly timestamp: number;
  readonly datetimeUtc: string;
  readonly confirmedAtUtc: string;
  readonly isExtension: boolean;
  readonly supersedesPivotId: string | null;
  readonly prominenceAtr: number;
  readonly availableAtGenerationTime: true;
}

export interface StructuralReferenceLevel {
  readonly levelId: string;
  readonly pivotId: string;
  readonly side: SwingSide;
  readonly price: number;
  readonly candleIndex: number;
  readonly candleTimestampUtc: string;
  readonly consumed: boolean;
  readonly consumedByEventId: string | null;
  readonly consumedAtUtc: string | null;
}

export interface ConfirmedStructureEvent {
  readonly id: string;
  readonly type: StructureEventType;
  readonly brokenLevelId: string;
  readonly brokenPivotId: string;
  readonly brokenPrice: number;
  readonly breakClosePrice: number;
  readonly candleIndex: number;
  readonly timestamp: number;
  readonly datetimeUtc: string;
  readonly regimeBefore: StructureRegime;
  readonly regimeAfter: StructureRegime;
  readonly availableAtGenerationTime: true;
  readonly explanation: string;
}

export type DevelopingStructureStatus =
  | 'NONE'
  | 'POTENTIAL_SWING_HIGH'
  | 'POTENTIAL_SWING_LOW'
  | 'PROBING_HIGH_UNCONFIRMED'
  | 'PROBING_LOW_UNCONFIRMED'
  | 'WICK_TEST_NO_CLOSE';

export interface DevelopingStructureObservation {
  readonly status: DevelopingStructureStatus;
  readonly price: number | null;
  readonly referencePrice: number | null;
  readonly candleTimestampUtc: string | null;
  readonly reason: string;
  readonly unconfirmedCandleCount: number;
}

export interface MarketStructureParameters {
  readonly leftBars: number;
  readonly rightBars: number;
  readonly equalBandAtrMult: number;
  readonly minProminenceAtrMult: number;
  readonly minConfirmedBars: number;
}

export interface MarketStructureAnalysis {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly providerValid: boolean;
  readonly parameterVersion: string;
  readonly parameters: MarketStructureParameters;
  readonly confirmedCandleCount: number;
  readonly unconfirmedCandleCount: number;
  readonly regime: StructureRegime;
  readonly confirmedBias: MarketBias;
  readonly transitionalDirection: 'BULLISH' | 'BEARISH' | null;
  readonly summaryLabel: string;
  readonly reasoning: string;
  readonly swings: ReadonlyArray<ConfirmedSwingPivot>;
  readonly events: ReadonlyArray<ConfirmedStructureEvent>;
  readonly latestEvent: ConfirmedStructureEvent | null;
  readonly activeHighLevel: StructuralReferenceLevel | null;
  readonly activeLowLevel: StructuralReferenceLevel | null;
  readonly protectedHigh: StructuralReferenceLevel | null;
  readonly protectedLow: StructuralReferenceLevel | null;
  readonly developing: DevelopingStructureObservation;
  readonly indicatorReadiness: IndicatorReadinessSnapshot;
  readonly evidence: ReadonlyArray<EvidenceItem>;
  readonly limitations: ReadonlyArray<string>;
}

// ============================================================================
// MODULE 2: ADVANCED SUPPORT & RESISTANCE (BOUNDED ZONES + ISOLATED MANUAL)
// ============================================================================

export type SRZoneType = 'SUPPORT' | 'RESISTANCE';

export type SRZoneStatus = 'ACTIVE' | 'RETESTING' | 'BROKEN' | 'FLIPPED';

export type SRStrengthLabel = 'MINOR' | 'MODERATE' | 'MAJOR' | 'KEY_STRUCTURAL';

export interface ManualSRLevel {
  readonly id: string;
  readonly symbol: string;
  readonly price: number;
  readonly type: SRZoneType;
  readonly label: string;
  readonly note?: string;
  readonly createdAtUtc: string;
  readonly updatedAtUtc: string;
}

export interface ManualSRStorageEnvelope {
  schemaVersion: 1;
  bySymbol: Record<string, ManualSRLevel[]>;
}

export interface AutoSRZone {
  readonly id: string;
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly initialType: SRZoneType;
  readonly currentType: SRZoneType;
  readonly zoneLow: number;
  readonly zoneHigh: number;
  readonly centerPrice: number;
  readonly thickness: number;
  readonly thicknessAtr: number;
  readonly status: SRZoneStatus;
  readonly historicalStrength: number;
  readonly currentRelevance: number;
  readonly strengthLabel: SRStrengthLabel;
  readonly visitCount: number;
  readonly retestCount: number;
  readonly rejectionCount: number;
  readonly flippedCount: number;
  readonly distanceAtr: number;
  readonly createdAtIndex: number;
  readonly createdAtUtc: string;
  readonly lastInteractionIndex: number;
  readonly lastInteractionUtc: string;
  readonly brokenAtIndex: number | null;
  readonly brokenAtUtc: string | null;
  readonly flippedAtIndex: number | null;
  readonly flippedAtUtc: string | null;
  readonly seedPivotIds: ReadonlyArray<string>;
  readonly availableAtGenerationTime: true;
  readonly explanation: string;
}

export interface SupportResistanceParameters {
  readonly maxThicknessAtrMult: number;
  readonly maxThicknessPricePct: number;
  readonly singlePivotHalfBandAtrMult: number;
  readonly clusterToleranceAtrMult: number;
  readonly mergeGapAtrMult: number;
  readonly departureAtrMult: number;
  readonly breakBufferAtrMult: number;
  readonly rejectionWickRatioMin: number;
  readonly minConfirmedBars: number;
}

export interface SupportResistanceAnalysis {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly providerValid: boolean;
  readonly parameterVersion: string;
  readonly parameters: SupportResistanceParameters;
  readonly precisionConfig: InstrumentPrecisionConfig;
  readonly confirmedCandleCount: number;
  readonly unconfirmedCandleCount: number;
  readonly atr14Used: number | null;
  readonly maxPermittedThickness: number | null;
  readonly referencePrice: number | null;
  readonly autoZones: ReadonlyArray<AutoSRZone>;
  readonly manualLevels: ReadonlyArray<ManualSRLevel>;
  readonly nearestSupport: AutoSRZone | null;
  readonly nearestResistance: AutoSRZone | null;
  readonly overheadDiscoveryEmpty: boolean;
  readonly downsideDiscoveryEmpty: boolean;
  readonly evidence: ReadonlyArray<EvidenceItem>;
  readonly limitations: ReadonlyArray<string>;
}

// ============================================================================
// MODULE 3: ADVANCED LIQUIDITY ANALYSIS (7-STATE LIFECYCLE, CAUSAL, INFERRED)
// ============================================================================

export type LiquiditySide = 'BSL' | 'SSL';

export type LiquidityKind = 'BSL' | 'SSL' | 'EQH' | 'EQL';

export type LiquidityLifecycleStatus =
  | 'ACTIVE'
  | 'TESTED'
  | 'SWEEP_CANDIDATE'
  | 'BREAK_CANDIDATE'
  | 'CONFIRMED_SWEEP'
  | 'CONSUMED'
  | 'EXPIRED';

export type LiquidityTransitionReason =
  | 'NO_CHANGE'
  | 'TERMINAL_IMMUTABLE'
  | 'UNCONFIRMED_BAR_GUARDED'
  | 'APPROACH_TEST'
  | 'UNCONFIRMED_PENETRATION'
  | 'MARGINAL_CLOSED_BREAK'
  | 'DECISIVE_CLOSED_BREAKOUT'
  | 'CLOSED_BAR_SWEEP_RECLAIM'
  | 'BREAK_CANDIDATE_FOLLOW_THROUGH'
  | 'BREAK_CANDIDATE_RECLAIMED_SWEEP'
  | 'BREAK_CANDIDATE_RECLAIMED_NOISE_TO_TESTED'
  | 'AGED_AND_DISTANT_EXPIRY';

export interface LiquidityStateTransition {
  readonly fromStatus: LiquidityLifecycleStatus;
  readonly toStatus: LiquidityLifecycleStatus;
  readonly reason: LiquidityTransitionReason;
  readonly candleIndex: number;
  readonly candleTimestampUtc: string;
  readonly isClosedCandle: boolean;
  readonly barAtrUsed: number;
}

export type LiquidityHorizonTier = 'HTF' | 'ITF' | 'LTF';

export interface ContributingSwingRef {
  readonly pivotId: string;
  readonly price: number;
  readonly candleIndex: number;
  readonly confirmedAtIndex: number;
  readonly timestamp: number;
  readonly datetimeUtc: string;
}

export type RejectedAdjacentSwingReason =
  | 'ADJACENT_CANDLE_BAR_GAP'
  | 'IMMEDIATELY_ADJACENT_SAME_SIDE_CANDLE'
  | 'DUPLICATE_PIVOT_ID';

export interface RejectedAdjacentSwingRecord {
  readonly pivotId: string;
  readonly side: LiquiditySide;
  readonly price: number;
  readonly candleIndex: number;
  readonly confirmedAtIndex: number;
  readonly matchedPoolId: string;
  readonly barGap: number;
  readonly priceDiff: number;
  readonly reason: RejectedAdjacentSwingReason;
}

export interface LiquidityClusteringStats {
  readonly totalSwingsEvaluated: number;
  readonly mergedIntoEqCount: number;
  readonly newPoolsCreatedCount: number;
  readonly rejectedAdjacentCount: number;
  readonly eqhClusterCount: number;
  readonly eqlClusterCount: number;
}

export interface LiquidityPool {
  readonly id: string;
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly horizonTier: LiquidityHorizonTier;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly side: LiquiditySide;
  readonly kind: LiquidityKind;
  readonly price: number;
  readonly clusterMinPrice: number;
  readonly clusterMaxPrice: number;
  readonly clusterAnchorPrice: number;
  readonly clusterSpread: number;
  readonly toleranceUsed: number;
  readonly status: LiquidityLifecycleStatus;
  readonly originatingSwings: ReadonlyArray<ContributingSwingRef>;
  readonly createdAtIndex: number;
  readonly createdAtUtc: string;
  readonly lastUpdatedIndex: number;
  readonly lastUpdatedUtc: string;
  readonly touchCount: number;
  readonly distanceAtr: number;
  readonly transitions?: ReadonlyArray<LiquidityStateTransition>;
  readonly availableAtGenerationTime: true;
  readonly explanation: string;
}

export type SweepDirectionCandidate =
  | 'BULLISH_REVERSAL_CANDIDATE'
  | 'BEARISH_REVERSAL_CANDIDATE'
  | 'DIRECTIONAL_BREAKOUT';

export type SweepEventClassification =
  | 'SWEEP_CANDIDATE'
  | 'BREAK_CANDIDATE'
  | 'CONFIRMED_SWEEP'
  | 'CONSUMED_BREAKOUT';

export interface LiquiditySweepEvent {
  readonly id: string;
  readonly poolId: string;
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly horizonTier: LiquidityHorizonTier;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly side: LiquiditySide;
  readonly kind: LiquidityKind;
  readonly directionCandidate: SweepDirectionCandidate;
  readonly classification: SweepEventClassification;
  readonly originalLiquidityPrice: number;
  readonly sweepCandleHigh: number;
  readonly sweepCandleLow: number;
  readonly sweepDepth: number;
  readonly sweepDepthAtr: number;
  readonly reclaimPrice: number | null;
  readonly candleClose: number;
  readonly candleIndex: number;
  readonly candleTimestamp: number;
  readonly candleTimestampUtc: string;
  readonly confirmationStatus: 'UNCONFIRMED_CANDIDATE' | 'CONFIRMED_CLOSED_BAR';
  readonly invalidationLevel: number;
  readonly availableAtGenerationTime: true;
  readonly disclaimer: string;
  readonly explanation: string;
}

export interface PeriodReferenceLevels {
  readonly period: 'PREVIOUS_DAY' | 'PREVIOUS_WEEK';
  readonly status: 'LOADED' | 'UNLOADED' | 'INSUFFICIENT_COMPLETED_BARS';
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly high: number | null;
  readonly low: number | null;
  readonly open: number | null;
  readonly close: number | null;
  readonly candleTimestampUtc: string | null;
  readonly highStatus: LiquidityLifecycleStatus | null;
  readonly lowStatus: LiquidityLifecycleStatus | null;
  readonly note: string;
}

export type TradingSessionName = 'ASIA' | 'LONDON' | 'NEW_YORK';

export interface SessionReferenceLevel {
  readonly session: TradingSessionName;
  readonly utcWindowLabel: string;
  readonly status: 'AVAILABLE' | 'INSUFFICIENT_COVERAGE' | 'UNLOADED';
  readonly sourceTimeframe: TimeframeCode | null;
  readonly sessionDateUtc: string | null;
  readonly completedBarsCovered: number;
  readonly minRequiredBars: number;
  readonly high: number | null;
  readonly low: number | null;
  readonly highTimestampUtc: string | null;
  readonly lowTimestampUtc: string | null;
  readonly highStatus: LiquidityLifecycleStatus | null;
  readonly lowStatus: LiquidityLifecycleStatus | null;
  readonly overlapNote: string;
  readonly dstDisclaimer: string;
}

export interface LiquidityParameters {
  readonly eqToleranceAtrMult: number;
  readonly eqTolerancePricePct: number;
  readonly minSwingBarGap: number;
  readonly minSweepDepthAtrMult: number;
  readonly breakoutBufferAtrMult: number;
  readonly testApproachAtrMult: number;
  readonly maxPoolAgeBars: number;
  readonly expireDistanceAtrMult: number;
  readonly minConfirmedBars: number;
}

export interface TimeframeLiquiditySnapshot {
  readonly timeframe: TimeframeCode;
  readonly horizonTier: LiquidityHorizonTier;
  readonly status: 'LOADED' | 'UNLOADED' | 'INSUFFICIENT_HISTORY';
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly confirmedCandleCount: number;
  readonly unconfirmedCandleCount: number;
  readonly atr14Used: number | null;
  readonly eqToleranceUsed: number | null;
  readonly precisionConfig: InstrumentPrecisionConfig;
  readonly pools: ReadonlyArray<LiquidityPool>;
  readonly sweepEvents: ReadonlyArray<LiquiditySweepEvent>;
  readonly breakCandidates: ReadonlyArray<LiquiditySweepEvent>;
  readonly developingCandidates: ReadonlyArray<LiquiditySweepEvent>;
  readonly nearestOverheadBsl: LiquidityPool | null;
  readonly nearestUnderlyingSsl: LiquidityPool | null;
  readonly rejectedAdjacentSwings: ReadonlyArray<RejectedAdjacentSwingRecord>;
  readonly clusteringStats: LiquidityClusteringStats;
}

export interface LiquidityAnalysis {
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly providerValid: boolean;
  readonly parameterVersion: string;
  readonly parameters: LiquidityParameters;
  readonly precisionConfig: InstrumentPrecisionConfig;
  readonly referencePrice: number | null;
  readonly confirmedCandleCount: number;
  readonly unconfirmedCandleCount: number;
  readonly pools: ReadonlyArray<LiquidityPool>;
  readonly htfPools: ReadonlyArray<LiquidityPool>;
  readonly ltfPools: ReadonlyArray<LiquidityPool>;
  readonly byTimeframe: Partial<Record<TimeframeCode, TimeframeLiquiditySnapshot>>;
  readonly nearestOverheadBsl: LiquidityPool | null;
  readonly nearestUnderlyingSsl: LiquidityPool | null;
  readonly eqhPools: ReadonlyArray<LiquidityPool>;
  readonly eqlPools: ReadonlyArray<LiquidityPool>;
  readonly sweepEvents: ReadonlyArray<LiquiditySweepEvent>;
  readonly breakCandidates: ReadonlyArray<LiquiditySweepEvent>;
  readonly developingCandidates: ReadonlyArray<LiquiditySweepEvent>;
  readonly rejectedAdjacentSwings: ReadonlyArray<RejectedAdjacentSwingRecord>;
  readonly clusteringStats: LiquidityClusteringStats;
  readonly previousDay: PeriodReferenceLevels;
  readonly previousWeek: PeriodReferenceLevels;
  readonly sessions: ReadonlyArray<SessionReferenceLevel>;
  readonly inferredLiquidityDisclaimer: string;
  readonly evidence: ReadonlyArray<EvidenceItem>;
  readonly limitations: ReadonlyArray<string>;
}

// ============================================================================
// MODULE 4: ACCUMULATION, MANIPULATION & DISTRIBUTION (AMD) — CAUSAL HYPOTHESIS
// ============================================================================

export type AmdClassification =
  | 'ACCUMULATION'
  | 'POTENTIAL_MANIPULATION'
  | 'CONFIRMED_MANIPULATION'
  | 'BULLISH_DISTRIBUTION'
  | 'BEARISH_DISTRIBUTION'
  | 'NO_CLEAR_AMD_PATTERN';

export type AmdEvidenceQuality = 'STRONG' | 'MODERATE' | 'WEAK';

export interface AmdRangeBounds {
  readonly high: number;
  readonly low: number;
  readonly midpoint: number;
  readonly width: number;
  readonly widthAtr: number;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly barCount: number;
  readonly upperReactionCount: number;
  readonly lowerReactionCount: number;
  readonly efficiencyRatio: number;
  readonly classificationBasis: 'ACCUMULATION_HYPOTHESIS' | 'SIMPLE_RANGE' | 'NONE';
  readonly rationale: string;
}

export interface AmdInvolvedLiquidityEvent {
  readonly eventId: string;
  readonly poolId: string;
  readonly kind: LiquidityKind;
  readonly side: LiquiditySide;
  readonly classification: SweepEventClassification;
  readonly price: number;
  readonly sweepDepthAtr: number;
  readonly candleTimestampUtc: string;
  readonly explanation: string;
}

export interface AmdAnalysis {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly providerValid: boolean;
  readonly parameterVersion: string;
  readonly confirmedCandleCount: number;
  readonly unconfirmedCandleCount: number;
  readonly classification: AmdClassification;
  readonly evidenceQuality: AmdEvidenceQuality;
  readonly directionalInterpretation: MarketBias;
  readonly rangeBounds: AmdRangeBounds | null;
  readonly involvedLiquidityEvent: AmdInvolvedLiquidityEvent | null;
  readonly summary: string;
  readonly supportingEvidence: ReadonlyArray<string>;
  readonly invalidatingConditions: ReadonlyArray<string>;
  readonly nextEventToWatch: string;
  readonly hypothesisDisclaimer: string;
  readonly evidence: ReadonlyArray<EvidenceItem>;
  readonly limitations: ReadonlyArray<string>;
  readonly availableAtGenerationTime: true;
}

// ============================================================================
// MODULE 5: MULTI-TIMEFRAME INTELLIGENCE (INDEPENDENT PER-TF EVALUATION)
// ============================================================================

export type TimeframeAvailabilityStatus =
  | 'LOADED'
  | 'LOADING'
  | 'UNLOADED'
  | 'INSUFFICIENT_HISTORY'
  | 'STALE'
  | 'UNAVAILABLE'
  | 'READY_FOR_ANALYSIS';

export interface ModuleProvenance {
  readonly symbol: string;
  readonly sourceTimeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly lastCandleTimestampUtc: string | null;
  readonly confirmedCandleCount: number;
  readonly availabilityStatus: TimeframeAvailabilityStatus;
  readonly dataReadiness: 'READY' | 'PARTIAL' | 'INSUFFICIENT' | 'UNAVAILABLE';
  readonly generatedAtUtc: string;
}

export interface PrimaryIndicatorDetail {
  readonly name: 'EMA20' | 'EMA50' | 'ATR14' | 'VOLUME';
  readonly value: number | null;
  readonly timeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly completedCandlesUsed: number;
  readonly minRequiredBars: number;
  readonly readiness: 'INSUFFICIENT_HISTORY' | 'WARMING_UP' | 'READY' | 'UNAVAILABLE';
  readonly lastUpdateTimestampUtc: string | null;
  readonly note: string;
}

export interface PrimaryIndicatorsReadinessReport {
  readonly sourceTimeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly completedCandlesUsed: number;
  readonly lastUpdateTimestampUtc: string | null;
  readonly ema20: PrimaryIndicatorDetail;
  readonly ema50: PrimaryIndicatorDetail;
  readonly atr14: PrimaryIndicatorDetail;
  readonly volume: PrimaryIndicatorDetail;
  readonly emaAlignmentConfirmed: boolean;
  readonly emaAlignmentCaveat: string | null;
  readonly volumeConfirmationDisabled: boolean;
}

export interface UnifiedSRTierLevel {
  readonly tier: 'NEAREST_SUPPORT' | 'MAJOR_SUPPORT' | 'NEAREST_RESISTANCE' | 'MAJOR_RESISTANCE';
  readonly label: string;
  readonly price: number | null;
  readonly zoneLow: number | null;
  readonly zoneHigh: number | null;
  readonly timeframe: TimeframeCode;
  readonly source: 'PHASE3_AUTO' | 'LEGACY_SWING' | 'MANUAL' | 'PRICE_DISCOVERY' | 'NONE';
  readonly strengthLabel: string;
  readonly historicalRelevance: number | null;
  readonly currentRelevance: number | null;
  readonly status: string;
  readonly note: string;
}

export interface UnifiedSRHierarchy {
  readonly sourceTimeframe: TimeframeCode;
  readonly nearestSupport: UnifiedSRTierLevel;
  readonly majorSupport: UnifiedSRTierLevel;
  readonly nearestResistance: UnifiedSRTierLevel;
  readonly majorResistance: UnifiedSRTierLevel;
  readonly minorZoneCount: number;
  readonly manualLevelCount: number;
  readonly isOverheadDiscovery: boolean;
  readonly isUnderneathDiscovery: boolean;
  readonly reconciliationNote: string;
}

export type MtfCoverageStatus =
  | 'INSUFFICIENT_MTF_DATA'
  | 'PARTIAL_STRUCTURAL_AGREEMENT'
  | 'FULL_STRUCTURAL_AGREEMENT';

export type MtfTimeframeRole =
  | 'HTF_CONTEXT'
  | 'PRIMARY_DIRECTIONAL'
  | 'INTERMEDIATE_STRUCTURE'
  | 'TRADING_ZONE_REFINEMENT'
  | 'ENTRY_CONFIRMATION'
  | 'ENTRY_REFINEMENT';

export type MtfTimeframeCode = 'D1' | 'H4' | 'H1' | 'M30' | 'M15' | 'M5';

export interface MtfSingleFrameSummary {
  readonly timeframe: MtfTimeframeCode;
  readonly role: MtfTimeframeRole;
  readonly status: 'LOADED' | 'UNLOADED' | 'INSUFFICIENT_HISTORY';
  readonly availabilityStatus: TimeframeAvailabilityStatus;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly confirmedCandleCount: number;
  readonly unconfirmedCandleCount: number;
  readonly lastCandleTimestampUtc: string | null;
  readonly trendDirection: MarketBias | 'UNLOADED';
  readonly regime: StructureRegime | 'UNLOADED';
  readonly structureSummary: string;
  readonly bosChochSummary: string;
  readonly keySupport: number | null;
  readonly keyResistance: number | null;
  readonly nearestBsl: number | null;
  readonly nearestSsl: number | null;
  readonly amdClassification: AmdClassification | 'UNAVAILABLE';
  readonly atr14Used: number | null;
  readonly note: string;
}

export type MtfDisagreementType =
  | 'ALIGNED'
  | 'NORMAL_PULLBACK'
  | 'COUNTERTREND_OPPORTUNITY'
  | 'DEVELOPING_REVERSAL'
  | 'GENUINE_STRUCTURAL_CONFLICT'
  | 'INSUFFICIENT_DATA';

export interface MtfDisagreementAnalysis {
  readonly classification: MtfDisagreementType;
  readonly label: string;
  readonly implication: string;
  readonly d1Context: string;
  readonly h4PrimaryDirection: string;
  readonly h1SetupDevelopment: string;
  readonly m15EntryConfirmation: string;
  readonly countertrendPermitted: boolean;
}

export interface MultiTimeframeAnalysis {
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly parameterVersion: string;
  readonly coverageStatus: MtfCoverageStatus;
  readonly loadedCoreTimeframes: ReadonlyArray<MtfTimeframeCode>;
  readonly missingCoreTimeframes: ReadonlyArray<MtfTimeframeCode>;
  readonly loadedTimeframeCount: number;
  readonly alignmentBias: MarketBias;
  readonly dominantTimeframe: MtfTimeframeCode | null;
  readonly h4UnavailableNotice: string | null;
  readonly frames: Readonly<Record<MtfTimeframeCode, MtfSingleFrameSummary>>;
  readonly disagreementAnalysis?: MtfDisagreementAnalysis;
  readonly interactionSummary: string;
  readonly conflictNotes: ReadonlyArray<string>;
  readonly entryConfirmationNeeded: string;
  readonly evidence: ReadonlyArray<EvidenceItem>;
  readonly limitations: ReadonlyArray<string>;
}

// ============================================================================
// MODULE 6: TRADE SETUP EVALUATION, 7-CHECK CONFLUENCE & NEWS RISK
// ============================================================================

export type TradeDecisionClassification =
  | 'BUY_CONDITIONAL'
  | 'SELL_CONDITIONAL'
  | 'WAIT_AWAITING_CONFIRMATION'
  | 'NO_TRADE_UNCLEAR_MARKET';

export type SetupOpportunityStatus = 'READY' | 'DEVELOPING' | 'INVALIDATED';

export type ConfluenceCheckId =
  | 'MARKET_STRUCTURE'
  | 'MTF_AGREEMENT'
  | 'SR_POSITIONING'
  | 'LIQUIDITY_CONFIRMATION'
  | 'AMD_ALIGNMENT'
  | 'ENTRY_CONFIRMATION'
  | 'RISK_REWARD';

export type ConfluenceCheckStatus = 'PASSED' | 'FAILED' | 'DEVELOPING' | 'UNAVAILABLE';

export type OpportunityClassification =
  | 'CONFIRMED_SETUP'
  | 'DEVELOPING_SETUP'
  | 'NO_VALID_SETUP';

export type ConfluenceTier = 'ESSENTIAL' | 'SUPPORTING';

export interface ConfluenceCheckItem {
  readonly id: ConfluenceCheckId;
  readonly label: string;
  readonly tier?: ConfluenceTier;
  readonly status: ConfluenceCheckStatus;
  readonly detail: string;
  readonly decorrelatedNote?: string | null;
}

export interface DirectionalSetupScenario {
  readonly direction: 'BUY' | 'SELL';
  readonly sourceTimeframe: TimeframeCode;
  readonly evidenceScore: number;
  readonly htfAligned: boolean;
  readonly structureConfirmed: boolean;
  readonly keyZonePrice: number | null;
  readonly keyZoneLabel: string;
  readonly keyZoneSource: 'HISTORICAL' | 'MANUAL' | 'PRICE_DISCOVERY' | 'NONE';
  readonly liquiditySweepStatus: string;
  readonly amdAlignmentNote: string;
  readonly m15ConfirmationStatus: 'CONFIRMED' | 'DEVELOPING' | 'CONFLICTING' | 'UNLOADED';
  readonly entryZoneMin: number;
  readonly entryZoneMax: number;
  readonly entryReferencePrice: number;
  readonly stopLoss: number;
  readonly tp1: number;
  readonly tp2: number;
  readonly tp3: number | null;
  readonly riskDistancePrice: number;
  readonly rewardTp1DistancePrice: number;
  readonly rewardTp2DistancePrice: number;
  readonly riskRewardTp1: number;
  readonly riskRewardTp2: number;
  readonly riskRewardTp3: number | null;
  readonly riskRewardAtSpot?: number | null;
  readonly invalidationRiskRewardAtSpot?: number | null;
  readonly obstructingZoneWarning?: string | null;
  readonly invalidationLevel: number;
  readonly invalidationReason: string;
  readonly isExtendedOrLate: boolean;
  readonly opportunityPassedReason: string | null;
  readonly confirmationRequired: string;
  readonly supportingReasons: ReadonlyArray<string>;
  readonly opposingReasons: ReadonlyArray<string>;
  readonly proposedLotSize: number | null;
  readonly estimatedRiskUsd: number | null;
  readonly potentialRewardTp1Usd: number | null;
  readonly potentialRewardTp2Usd: number | null;
  readonly setupCreatedAtUtc: string;
  readonly setupExpiryUtc: string;
  readonly geometryValid: boolean;
  readonly geometryErrors: ReadonlyArray<string>;
}

export type VerifiedNewsCategory =
  | 'SCHEDULED_ECONOMIC'
  | 'RELEASED_DATA'
  | 'BREAKING_NEWS'
  | 'GENERAL_COMMENTARY';

export interface VerifiedNewsRiskItem {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly publishedAt: string;
  readonly eventDateLabel: string | null;
  readonly impact: 'HIGH' | 'MEDIUM' | 'LOW';
  readonly category: VerifiedNewsCategory;
  readonly currencyOrAsset: string;
  readonly goldRelevance: string;
  readonly freshnessLabel: string;
  readonly url?: string;
}

export type NewsRiskRegime =
  | 'NORMAL'
  | 'ELEVATED_VOLATILITY'
  | 'HIGH_IMPACT_APPROACHING'
  | 'ACTIVE_RESTRICTION';

export type NewsExecutionPosture =
  | 'PROCEED_NORMAL'
  | 'CAUTION'
  | 'REDUCE_EXPOSURE'
  | 'AVOID_EXECUTION';

export type NewsCalendarStatus =
  | 'VERIFIED_CALENDAR'
  | 'RSS_ONLY_UNVERIFIED_CALENDAR'
  | 'UNAVAILABLE';

export interface NewsRiskAssessment {
  readonly hasVerifiedData: boolean;
  readonly newsUnavailableBanner: boolean;
  readonly calendarStatus?: NewsCalendarStatus;
  readonly hasStructuredCalendar?: boolean;
  readonly calendarStatusMessage?: string;
  readonly filteredOutCount: number;
  readonly freshnessLabel: string;
  readonly riskLevel: 'LOW' | 'ELEVATED' | 'HIGH';
  readonly regime?: NewsRiskRegime;
  readonly regimeLabel?: string;
  readonly executionPosture?: NewsExecutionPosture;
  readonly executionGuidance?: string;
  readonly underlyingTechnicalDecision?: 'BUY' | 'SELL' | 'WAIT' | null;
  readonly vetoApplied: boolean;
  readonly vetoReason: string | null;
  readonly scheduledEvents: ReadonlyArray<VerifiedNewsRiskItem>;
  readonly releasedData: ReadonlyArray<VerifiedNewsRiskItem>;
  readonly breakingNews: ReadonlyArray<VerifiedNewsRiskItem>;
  readonly generalCommentary: ReadonlyArray<VerifiedNewsRiskItem>;
  readonly goldImpactSummary: string;
  readonly disclaimer: string;
}

export interface TradeRiskCheckItem {
  readonly id:
    | 'STOP_BEYOND_STRUCTURE'
    | 'REALISTIC_TARGETS'
    | 'ACCEPTABLE_RR'
    | 'NOT_EXTENDED'
    | 'MACRO_NEWS_RISK'
    | 'NOT_INVALIDATED';
  readonly label: string;
  readonly status: 'PASS' | 'CAUTION' | 'FAIL';
  readonly detail: string;
}

export interface StageBriefItem {
  readonly stageNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  readonly id:
    | 'OVERALL_CONDITIONS'
    | 'MARKET_STRUCTURE'
    | 'SUPPORT_RESISTANCE'
    | 'LIQUIDITY'
    | 'AMD'
    | 'MULTI_TIMEFRAME'
    | 'TRADE_SETUP'
    | 'NEWS_RISK';
  readonly title: string;
  readonly status: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE';
  readonly directionalLean: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNCLEAR';
  readonly headline: string;
  readonly structuredSummary: string;
  readonly supportingEvidence: ReadonlyArray<string>;
  readonly invalidationNote: string;
  readonly watchNext: string;
}

export type WaitRejectionReasonCode =
  | 'INSUFFICIENT_DATA'
  | 'UNCLEAR_STRUCTURE'
  | 'GENUINE_MTF_CONFLICT'
  | 'MISSING_ENTRY_CONFIRMATION'
  | 'EXTENDED_OR_NO_ZONE'
  | 'POOR_RISK_REWARD'
  | 'SETUP_INVALIDATED'
  | 'ACTIVE_NEWS_RESTRICTION'
  | 'BALANCED_TWO_WAY_EVIDENCE';

export interface WaitDiagnosis {
  readonly isWait: boolean;
  readonly primaryReasonCode: WaitRejectionReasonCode | null;
  readonly primaryReasonLabel: string;
  readonly primaryReason: string;
  readonly failedConfirmationFactors: ReadonlyArray<{
    readonly id: ConfluenceCheckId;
    readonly label: string;
    readonly tier: ConfluenceTier;
    readonly status: ConfluenceCheckStatus;
    readonly detail: string;
  }>;
  readonly nearestOpportunityZone: {
    readonly side: 'BUY' | 'SELL' | 'BOTH' | 'NONE';
    readonly label: string;
    readonly zoneLow: number | null;
    readonly zoneHigh: number | null;
    readonly distanceAtr: number | null;
  };
  readonly buyActivationCondition: string;
  readonly sellActivationCondition: string;
  readonly dualInvalidationCondition: string;
}

export interface ElevenPointScenarioBrief {
  readonly valid: boolean;
  readonly status: 'CONFIRMED' | 'DEVELOPING' | 'INVALID';
  readonly isCountertrend: boolean;
  readonly summary: string;
  readonly entryZone: string;
  readonly stopLoss: string;
  readonly targetsAndRr: string;
  readonly invalidation: string;
  readonly confirmationRequired: string;
}

export interface StructuredElevenPointRecommendation {
  readonly overallMarketDirection: string;
  readonly directionalBias: MarketBias;
  readonly currentMarketStructure: string;
  readonly opportunityClassification: OpportunityClassification;
  readonly opportunityLabel: string;
  readonly preferredBuyScenario: ElevenPointScenarioBrief;
  readonly preferredSellScenario: ElevenPointScenarioBrief;
  readonly bothScenariosConditionallyValid: boolean;
  readonly entryConfirmationRequirements: string;
  readonly stopLossLogic: string;
  readonly targetsAndRiskReward: string;
  readonly waitReason: string | null;
}

export interface CalibrationRejectionBreakdownItem {
  readonly reasonCode: WaitRejectionReasonCode;
  readonly label: string;
  readonly count: number;
  readonly pctOfWaits: number;
}

export interface CalibrationEngineMetrics {
  readonly engineLabel: 'BASELINE' | 'CALIBRATED';
  readonly barsEvaluated: number;
  readonly waitCount: number;
  readonly waitPct: number;
  readonly buyCount: number;
  readonly sellCount: number;
  readonly confirmedSetupCount: number;
  readonly developingSetupCount: number;
  readonly noValidSetupCount: number;
  readonly rejectionBreakdown: ReadonlyArray<CalibrationRejectionBreakdownItem>;
  readonly simulatedTrades: number;
  readonly validSetupsDetected: number;
  readonly winningTrades: number;
  readonly losingTrades: number;
  readonly expiredUnresolvedTrades: number;
  readonly falseSignals: number;
  readonly falseSignalRatePct: number | null;
  readonly winRatePct: number | null;
  readonly avgRealizedR: number | null;
  readonly avgPlannedRr: number | null;
  readonly maxDrawdownR: number;
  readonly netExpectancyR: number | null;
}

export interface PaperJournalValidationSummary {
  readonly closedTradeCount: number;
  readonly winningCount: number;
  readonly losingCount: number;
  readonly winRatePct: number | null;
  readonly avgRealizedR: number | null;
  readonly netPnlUsd: number;
  readonly maxDrawdownUsd: number;
}

export interface CalibrationBacktestReport {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly generatedAtUtc: string;
  readonly totalCandlesAvailable: number;
  readonly evaluatedBarRange: {
    readonly fromUtc: string | null;
    readonly toUtc: string | null;
    readonly count: number;
  };
  readonly mtfFramesIncluded: ReadonlyArray<MtfTimeframeCode>;
  readonly baseline: CalibrationEngineMetrics;
  readonly calibrated: CalibrationEngineMetrics;
  readonly deltaWaitPct: number;
  readonly deltaValidSetups: number;
  readonly deltaFalseSignals: number;
  readonly paperJournal: PaperJournalValidationSummary;
  readonly sampleDisclosure: string;
}

export interface TradeSetupEvaluation {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly parameterVersion: string;
  readonly snapshotFingerprint: string;
  readonly decision: TradeDecisionClassification;
  readonly decisionLabel: string;
  readonly opportunityStatus: SetupOpportunityStatus;
  readonly opportunityClassification?: OpportunityClassification;
  readonly opportunityClassificationLabel?: string;
  readonly underlyingTechnicalDecision?: 'BUY' | 'SELL' | 'WAIT';
  readonly preferredDirection: MarketBias;
  readonly bullishScenario: DirectionalSetupScenario;
  readonly bearishScenario: DirectionalSetupScenario;
  readonly comparison: {
    readonly bullishEvidence: ReadonlyArray<string>;
    readonly bearishEvidence: ReadonlyArray<string>;
    readonly conflictingEvidence: ReadonlyArray<string>;
    readonly missingConfirmation: ReadonlyArray<string>;
    readonly riskFactors: ReadonlyArray<string>;
    readonly strongerSide: MarketBias;
    readonly summary: string;
  };
  readonly confluence: {
    readonly passedCount: number;
    readonly totalChecks: 7;
    readonly availableChecks: number;
    readonly essentialPassed?: number;
    readonly essentialTotal?: number;
    readonly supportingPassed?: number;
    readonly supportingTotal?: number;
    readonly tier: 'STRONG' | 'MODERATE' | 'WEAK';
    readonly checks: ReadonlyArray<ConfluenceCheckItem>;
    readonly nonProbabilityDisclaimer: string;
  };
  readonly riskAssessment: {
    readonly overallStatus: 'ACCEPTABLE' | 'CAUTION' | 'BLOCKED';
    readonly checks: ReadonlyArray<TradeRiskCheckItem>;
    readonly mainRisk: string;
  };
  readonly newsRisk: NewsRiskAssessment;
  readonly waitDiagnosis?: WaitDiagnosis;
  readonly elevenPointRecommendation?: StructuredElevenPointRecommendation;
  readonly decisionRationale: string;
  readonly dominantStages: ReadonlyArray<string>;
  readonly nextRequiredEvent: string;
  readonly invalidationSummary: string;
  readonly nextMoveToWatch: string;
  readonly secondaryWatchItems: ReadonlyArray<string>;
  readonly nonExecutionDisclaimer: string;
  readonly decisionReadiness?: {
    readonly directionalBias: MarketBias;
    readonly setupFormation: 'READY' | 'FORMING' | 'NONE';
    readonly entryConfirmation: 'CONFIRMED' | 'PENDING' | 'CONFLICTING' | 'UNLOADED';
    readonly executionReadiness:
      | 'EXECUTABLE_BUY'
      | 'EXECUTABLE_SELL'
      | 'WAIT_CONFIRMATION_INCOMPLETE'
      | 'WAIT_BLOCKED';
    readonly summary: string;
    readonly blockers: ReadonlyArray<string>;
  };
  readonly stageBriefs: ReadonlyArray<StageBriefItem>;
  readonly evidence: ReadonlyArray<EvidenceItem>;
  readonly limitations: ReadonlyArray<string>;
}

// ============================================================================
// MODULE 7: ZERO-COST RULE-BASED MARKET NARRATIVE RESPONSE
// ============================================================================

export interface NarrativeIntegrityReport {
  readonly isValid: boolean;
  readonly symbol: string;
  readonly sourceTimeframe: TimeframeCode;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly dataFreshness: string;
  readonly isDataReliable: boolean;
  readonly analysisTimestampUtc: string;
  readonly confirmedCandleCount: number;
  readonly availabilityStatus: TimeframeAvailabilityStatus;
  readonly ema20Readiness: IndicatorReadinessState | 'UNAVAILABLE';
  readonly ema50Readiness: IndicatorReadinessState | 'UNAVAILABLE';
  readonly atr14Readiness: IndicatorReadinessState | 'UNAVAILABLE';
  readonly volumeReadiness: VolumeClassification;
  readonly unloadedTimeframes: ReadonlyArray<MtfTimeframeCode>;
  readonly developingModules: ReadonlyArray<string>;
  readonly engineDisagreements: ReadonlyArray<string>;
  readonly limitations: ReadonlyArray<string>;
}

export interface UnifiedTenPointSummary {
  readonly currentMarketActivity: string;
  readonly marketControl: string;
  readonly marketStructureSummary: string;
  readonly keyLevelsSummary: string;
  readonly liquidityFindings: string;
  readonly amdInterpretation: string;
  readonly timeframeAgreement: string;
  readonly strongerDirection: string;
  readonly recommendationRationale: string;
  readonly watchNext: string;
}

export interface AiStageNarrative {
  readonly stageNumber: number;
  readonly id: string;
  readonly title: string;
  readonly status: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE';
  readonly directionalLean: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNCLEAR';
  /** Level 1 brief narrative (2–4 concise sentences: what is happening, why it matters, what to watch next). */
  readonly briefNarrative?: string;
  /** Level 2 detailed institutional narrative (~150–180 words adding supporting/conflicting evidence, implications, confirmation & invalidation). */
  readonly detailedNarrative?: string;
  /** Primary display narrative (defaults to detailedNarrative for Level 2 compatibility). */
  readonly narrative: string;
  readonly evidenceSummary: string;
  readonly conflictingEvidence?: string;
  readonly confirmationRequirements?: string;
  readonly invalidationNote: string;
  readonly watchNext: string;
  readonly conceptNote: string;
}

export interface AiLearningNote {
  readonly concept: string;
  readonly meaningInCurrentMarket: string;
  readonly whyItMatters: string;
}

export interface AiMarketCommentaryResponse {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly fingerprint: string;
  readonly inputVersionKey?: string;
  readonly narrativeVersion?: string;
  readonly model: string;
  readonly generatedAtUtc: string;
  readonly cached: boolean;
  readonly integrity?: NarrativeIntegrityReport;
  readonly unifiedBrief?: string;
  readonly tenPointSummary?: UnifiedTenPointSummary;
  readonly overallMarketNarrative: string;
  readonly stages: ReadonlyArray<AiStageNarrative>;
  readonly part6Narratives: {
    readonly bullishNarrative: string;
    readonly bearishNarrative: string;
    readonly comparisonNarrative: string;
    readonly recommendationNarrative: string;
  };
  readonly consolidatedNarrative: string;
  readonly nextMoveSummary: string;
  readonly learningNotes: ReadonlyArray<AiLearningNote>;
  readonly isDeterministicFallback?: boolean;
  readonly fallbackNotice?: string | null;
}

export type IntelligenceEngineMode = 'SHADOW' | 'INTELLIGENCE' | 'LEGACY_ROLLBACK';

export type ShadowDiscrepancyDimension =
  | 'MARKET_STRUCTURE'
  | 'SUPPORT_RESISTANCE'
  | 'LIQUIDITY'
  | 'AMD'
  | 'MULTI_TIMEFRAME'
  | 'TRADE_SETUP'
  | 'FINAL_RECOMMENDATION'
  | 'MARKET_BIAS'
  | 'MARKET_REGIME'
  | 'PRIMARY_SUPPORT'
  | 'PRIMARY_RESISTANCE'
  | 'SWEEP_BREAKOUT';

export interface ShadowDiscrepancyRecord {
  readonly field: ShadowDiscrepancyDimension;
  readonly legacyValue: string;
  readonly intelligenceValue: string;
  readonly severity: 'INFO' | 'MODERATE' | 'MATERIAL';
  readonly rationale: string;
  readonly underlyingEvidence?: string;
  readonly calculationMethod?: string;
  readonly betterSupportedEngine?: 'LEGACY' | 'PHASE3' | 'EQUIVALENT';
}

export interface ShadowComparisonReport {
  readonly engineMode: IntelligenceEngineMode;
  readonly primaryOutputEngine: 'LEGACY' | 'INTELLIGENCE';
  readonly promotionApproved: boolean;
  readonly gatePassed: boolean;
  readonly materialDiscrepancyCount?: number;
  readonly readinessVerdict?: string;
  readonly comparedAtUtc: string;
  readonly discrepancyCount: number;
  readonly discrepancies: ReadonlyArray<ShadowDiscrepancyRecord>;
  readonly summary: string;
}

export interface AnalysisContextMeta {
  readonly requestId: number;
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly primaryProvider: MarketProviderName;
  readonly parameterVersion: string;
  readonly manualLevelsVersion: string;
  readonly newsDataVersion: string;
  readonly ohlcFingerprint?: string;
  readonly activeStrategySignature?: string;
}

// ============================================================================
// PART 6: TRADING SCENARIOS ENGINE (SELL, BUY, WAIT, BREAKOUT & RETEST, RISK)
// ============================================================================

export type ScenarioLifecycleStatus =
  | 'WAITING'
  | 'DEVELOPING'
  | 'CONFIRMED'
  | 'INVALIDATED';

export type BreakoutRetestClassification =
  | 'CONFIRMED_BREAKOUT'
  | 'POTENTIAL_BREAKOUT'
  | 'FALSE_BREAKOUT'
  | 'LIQUIDITY_SWEEP'
  | 'FAILED_RETEST'
  | 'SUCCESSFUL_RETEST'
  | 'NO_ACTIVE_BREAK';

export interface BreakoutRetestAnalysis {
  readonly classification: BreakoutRetestClassification;
  readonly statusLabel: string;
  readonly direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  readonly levelPrice: number | null;
  readonly levelLabel: string | null;
  readonly candleCloseBeyond: boolean;
  readonly displacementConfirmed: boolean;
  readonly structureAligned: boolean;
  readonly retestOccurred: boolean;
  readonly retestHeld: boolean | null;
  readonly followThroughConfirmed: boolean;
  readonly sourceTimeframe: TimeframeCode;
  readonly triggerTimestampUtc: string | null;
  readonly explanation: string;
}

export interface ScenarioEvaluationCriterion {
  readonly id: string;
  readonly question: string;
  readonly met: boolean;
  readonly status: 'MET' | 'PENDING' | 'FAILED' | 'UNAVAILABLE';
  readonly evidence: string;
}

export interface ScenarioAmdLiquidityDetail {
  readonly accumulationZone: string;
  readonly liquiditySwept: boolean;
  readonly targetedLiquidityPool: string;
  readonly displacementDetected: boolean;
  readonly displacementDetail: string;
  readonly distributionConfirmed: boolean;
  readonly hypothesisNote: string;
}

export type EntryEligibilityStatus =
  | 'PRICE_INSIDE_ENTRY_ZONE'
  | 'ENTRY_ZONE_NOT_REACHED'
  | 'ENTRY_ZONE_PASSED'
  | 'RETEST_REQUIRED'
  | 'SETUP_INVALIDATED';

export interface Part6EntryEligibility {
  readonly status: EntryEligibilityStatus;
  readonly label: string;
  readonly isImmediatelyExecutable: boolean;
  readonly currentPrice: number;
  readonly distanceFromZonePrice: number;
  readonly distanceFromZoneAtr: number;
  readonly explanation: string;
  readonly requiredAction: string;
}

export interface TimeframeFreshnessCheck {
  readonly timeframe: 'D1' | 'H4' | 'H1' | 'M15';
  readonly status: 'FRESH' | 'STALE' | 'MISSING' | 'INCOMPLETE_BAR_PRESENT' | 'UNLOADED';
  readonly closedCount: number;
  readonly incompleteCount: number;
  readonly missingGapCount: number;
  readonly latestClosedUtc: string | null;
  readonly latestBarUtc: string | null;
  readonly ageHours: number | null;
  readonly note: string;
}

export interface Part6DataFreshnessAudit {
  readonly isReliable: boolean;
  readonly isStaleOrMissing: boolean;
  readonly operationalLabel: string;
  readonly hasConflictingTimestamps: boolean;
  readonly hasHistoricalStructureSignal: boolean;
  readonly h4SignalAgeHours: number | null;
  readonly h4SignalTimestampUtc: string | null;
  readonly h4SignalAgeLabel: string | null;
  readonly timeframeChecks: ReadonlyArray<TimeframeFreshnessCheck>;
  readonly flags: ReadonlyArray<string>;
  readonly warning: string | null;
}

export interface ScenarioPositionCalculation {
  readonly isCalculable: boolean;
  readonly isSafeToTrade: boolean;
  readonly safetyStatusLabel: 'VERIFIED_SAFE' | 'UNVERIFIED_SPEC' | 'OVER_RISK' | 'BLOCKED';
  readonly brokerLabel: string;
  readonly isBrokerVerified: boolean;
  readonly estimatedSizingOnly: boolean;
  readonly requiresBrokerConfirmation: boolean;
  readonly approvedTradeSizeLots: number | null;
  readonly accountCurrency: string;
  readonly accountBalance: number;
  readonly riskPercent: number;
  readonly maxDailyDrawdownPercent: number;
  readonly stopLossDistancePrice: number;
  readonly stopLossDistancePips: number;
  readonly monetaryRisk: number;
  readonly actualRiskAtRoundedLot: number;
  readonly actualRiskPercent: number;
  readonly positionSizeLots: number;
  readonly potentialProfitTp1: number;
  readonly potentialProfitTp2: number | null;
  readonly potentialProfitTp3: number | null;
  readonly riskRewardTp1: number;
  readonly riskRewardTp2: number | null;
  readonly riskRewardTp3: number | null;
  readonly rrCalculationBasis: string;
  readonly exceedsRiskLimit: boolean;
  readonly existingOpenPositionsCount: number;
  readonly combinedRiskPercent: number;
  readonly warning: string | null;
}

export interface Part6DirectionalScenario {
  readonly id: 'SELL' | 'BUY';
  readonly title: 'SCENARIO A — SELL OPPORTUNITY' | 'SCENARIO B — BUY OPPORTUNITY';
  readonly direction: 'SELL' | 'BUY';
  readonly status: ScenarioLifecycleStatus;
  readonly confidence: 'HIGH' | 'MODERATE' | 'LOW' | 'BLOCKED';
  readonly directionalBias: 'BEARISH' | 'BULLISH';
  readonly isCountertrend: boolean;
  readonly countertrendLabel: string | null;
  readonly entryEligibility: Part6EntryEligibility;
  readonly matchedTriggerTypes: ReadonlyArray<string>;
  readonly explanation: string;
  readonly relevantZoneLabel: string;
  readonly relevantZoneRange: { readonly low: number; readonly high: number } | null;
  readonly targetedLiquidityLevel: string;
  readonly criteriaChecks: ReadonlyArray<ScenarioEvaluationCriterion>;
  readonly criteriaMetCount: number;
  readonly confirmationRequired: string;
  readonly entryZone: {
    readonly min: number;
    readonly max: number;
    readonly reference: number;
  };
  readonly stopLoss: {
    readonly price: number;
    readonly protectedSwingLevel: number | null;
    readonly atrBufferPrice: number;
    readonly calculationFormula: string;
    readonly reasoning: string;
    readonly distancePrice: number;
    readonly distanceAtr: number;
    readonly excessiveDistance: boolean;
    readonly isConsistent: boolean;
    readonly validationError: string | null;
  };
  readonly takeProfits: {
    readonly executableEntryPrice: number;
    readonly tp1: number;
    readonly tp2: number;
    readonly tp3: number | null;
    readonly rr1: number;
    readonly rr2: number;
    readonly rr3: number | null;
    readonly spotRr1: number | null;
    readonly calculationFormula: string;
  };
  readonly invalidation: {
    readonly level: number;
    readonly condition: string;
    readonly breached: boolean;
  };
  readonly breakoutRetest: BreakoutRetestAnalysis;
  readonly amdLiquidity: ScenarioAmdLiquidityDetail;
  readonly positionCalculation: ScenarioPositionCalculation;
  readonly score: number;
  readonly timeframeAlignment: {
    readonly d1: string;
    readonly h4: string;
    readonly h1: string;
    readonly m15: string;
  };
  readonly blockingReasons: ReadonlyArray<string>;
  readonly sourceScenario: DirectionalSetupScenario;
}

export type Part6WaitConditionCode =
  | 'CONSOLIDATING_BETWEEN_SR'
  | 'CONFLICTING_STRUCTURE'
  | 'MISSING_LIQUIDITY'
  | 'UNCONFIRMED_BREAKOUT'
  | 'INCOMPLETE_RETEST'
  | 'EXCESSIVE_SL_DISTANCE'
  | 'INSUFFICIENT_RR'
  | 'HIGH_IMPACT_NEWS'
  | 'INSUFFICIENT_OR_STALE_DATA';

export interface Part6WaitConditionItem {
  readonly code: Part6WaitConditionCode;
  readonly label: string;
  readonly active: boolean;
  readonly detail: string;
}

export interface Part6WaitScenario {
  readonly status: ScenarioLifecycleStatus;
  readonly isActiveWait: boolean;
  readonly whyNoTrade: string;
  readonly levelToBreakOrDefend: string;
  readonly missingConfirmation: ReadonlyArray<string>;
  readonly buyActivationTrigger: string;
  readonly sellActivationTrigger: string;
  readonly waitConditions: ReadonlyArray<Part6WaitConditionItem>;
}

export interface Part6ScenarioComparisonRow {
  readonly criteria:
    | 'D1 alignment'
    | 'H4 structure'
    | 'H1 confirmation'
    | 'M15 confirmation'
    | 'Entry zone'
    | 'Stop loss'
    | 'Targets'
    | 'Risk-to-reward'
    | 'Setup status';
  readonly buyValue: string;
  readonly sellValue: string;
  readonly edge: 'BUY' | 'SELL' | 'TIE';
}

export interface Part6EconomicNewsFilter {
  readonly exposureStatus: 'BLOCKED_HIGH_RISK' | 'CAUTION' | 'UNVERIFIED_CALENDAR' | 'CLEAR';
  readonly exposureLabel: string;
  readonly calendarStatus: NewsCalendarStatus;
  readonly upcomingEvents: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly timeCat: string;
    readonly currency: string;
    readonly impact: 'HIGH' | 'MEDIUM' | 'LOW';
    readonly category: string;
    readonly goldEffect: string;
    readonly imminent: boolean;
  }>;
  readonly warningMessage: string;
  readonly confirmationUnreliableReason: string | null;
}

export interface Part6FinalConclusion {
  readonly overallMarketDirection: 'Bullish' | 'Bearish' | 'Neutral';
  readonly strongerScenario: 'BUY' | 'SELL' | 'WAIT';
  readonly why: string;
  readonly buyTrigger: string;
  readonly sellTrigger: string;
  readonly invalidation: string;
  readonly riskWarning: string;
  readonly finalAction: 'BUY SETUP CONFIRMED' | 'SELL SETUP CONFIRMED' | 'WAIT FOR CONFIRMATION';
  readonly preferredScenarioSummary?: string;
  readonly entryZoneSummary?: string;
  readonly stopLossSummary?: string;
  readonly targetsSummary?: string;
  readonly riskRewardSummary?: string;
}

export interface Part6TradingScenariosReport {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly generatedAtUtc: string;
  readonly generatedAtCat: string;
  readonly snapshotFingerprint: string;
  readonly dataState: {
    readonly isReliable: boolean;
    readonly isStaleOrMissing: boolean;
    readonly operationalLabel: string;
    readonly warning: string | null;
    readonly audit: Part6DataFreshnessAudit;
  };
  readonly sellScenario: Part6DirectionalScenario;
  readonly buyScenario: Part6DirectionalScenario;
  readonly waitScenario: Part6WaitScenario;
  readonly comparisonTable: ReadonlyArray<Part6ScenarioComparisonRow>;
  readonly strongerScenario: 'BUY' | 'SELL' | 'NEUTRAL';
  readonly comparisonSummary: string;
  readonly breakoutRetestOverview: {
    readonly bullish: BreakoutRetestAnalysis;
    readonly bearish: BreakoutRetestAnalysis;
  };
  readonly economicNewsFilter: Part6EconomicNewsFilter;
  readonly finalConclusion: Part6FinalConclusion;
}

export interface ScenarioHistoryTransitionRecord {
  readonly id: string;
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly direction: 'BUY' | 'SELL';
  readonly previousStatus: ScenarioLifecycleStatus;
  readonly newStatus: ScenarioLifecycleStatus;
  readonly recordedAtUtc: string;
  readonly recordedAtCat: string;
  readonly referencePrice: number;
  readonly entryZoneLabel: string;
  readonly invalidationLevel: number;
  readonly note: string;
}

export interface ActiveStrategyRuntimeInfo {
  readonly deploymentId: string;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly strategyVersion: string;
  readonly activatedAtUtc: string;
  readonly isDefaultV0Control: boolean;
  readonly minRiskReward: number;
  readonly targetRMultiple: number;
  readonly emaFastPeriod: number;
  readonly emaSlowPeriod: number;
  readonly emaEnforcement: string;
  readonly stopLossAtrBuffer: number;
  readonly liquiditySweepMode: string;
  readonly entryConfirmation: string;
  readonly srMode: string;
  readonly srProximityAtr: number;
  readonly newsRestriction: string;
  readonly parameterSummary: string;
}

export interface Phase3IntelligenceSnapshot {
  readonly parameterVersion: string;
  readonly generatedAtUtc: string;
  readonly provenance?: ModuleProvenance;
  readonly indicatorReadiness?: PrimaryIndicatorsReadinessReport;
  readonly unifiedSR?: UnifiedSRHierarchy;
  readonly context: AnalysisContextMeta;
  readonly activeStrategy?: ActiveStrategyRuntimeInfo;
  readonly marketStructure: MarketStructureAnalysis;
  readonly supportResistance?: SupportResistanceAnalysis;
  readonly liquidity?: LiquidityAnalysis;
  readonly amd?: AmdAnalysis;
  readonly multiTimeframe?: MultiTimeframeAnalysis;
  readonly tradeSetup?: TradeSetupEvaluation;
  readonly tradingScenarios?: Part6TradingScenariosReport;
  readonly marketMechanics?: MultiTimeframeMarketMechanics;
  readonly orderGenerator?: IntelligentOrderGeneratorReport;
  readonly shadowComparison?: ShadowComparisonReport;
}

// ============================================================================
// PARTS 6, 7, 8: SURVEILLANCE LIFECYCLE, BROKER SPECS & ACCURACY CENTRE
// ============================================================================

export type SurveillanceSetupState =
  | 'CREATED'
  | 'MONITORING'
  | 'APPROACHING_ZONE'
  | 'ZONE_REACHED'
  | 'AWAITING_CONFIRMATION'
  | 'CONFIRMED'
  | 'INVALIDATED'
  | 'EXPIRED';

export type SurveillanceEventType =
  | 'APPROACHING_ZONE'
  | 'ZONE_ENTERED'
  | 'LIQUIDITY_SWEEP_DETECTED'
  | 'ENTRY_CONFIRMATION_DETECTED'
  | 'SETUP_INVALIDATED'
  | 'SETUP_EXPIRED';

export interface SurveillanceLifecycleEvent {
  readonly id: string;
  readonly type: SurveillanceEventType;
  readonly price: number;
  readonly timestamp: number;
  readonly timestampUtc: string;
  readonly note: string;
}

export interface MonitoredSurveillanceSetup {
  readonly id: string;
  readonly symbol: string;
  readonly direction: 'BUY' | 'SELL';
  readonly sourceTimeframe: TimeframeCode;
  readonly entryZoneMin: number;
  readonly entryZoneMax: number;
  readonly confirmationCondition: string;
  readonly stopLoss: number;
  readonly tp1: number;
  readonly tp2: number;
  readonly tp3: number | null;
  readonly invalidationLevel: number;
  readonly invalidationCondition: string;
  readonly evidenceSummary: string;
  readonly createdAt: number;
  readonly createdAtUtc: string;
  readonly expiresAt: number;
  readonly expiresAtUtc: string;
  readonly state: SurveillanceSetupState;
  readonly lastCheckedPrice: number | null;
  readonly lastNotifiedAt: number | null;
  readonly events: ReadonlyArray<SurveillanceLifecycleEvent>;
}

export interface BrokerSpecificationProfile {
  readonly symbol: string;
  readonly brokerLabel: string;
  readonly accountCurrency: string;
  readonly contractSize: number | null;
  readonly tickSize: number | null;
  readonly tickValue: number | null;
  readonly volumeMin: number | null;
  readonly volumeMax: number | null;
  readonly lotStep: number | null;
  readonly conversionRate: number | null;
  readonly verifiedByUser: boolean;
  readonly updatedAtUtc: string;
}

export interface RiskDeskTransferPayload {
  readonly transferId: string;
  readonly symbol: string;
  readonly direction: 'BUY' | 'SELL';
  readonly sourceTimeframe: TimeframeCode;
  readonly entryZoneMin: number;
  readonly entryZoneMax: number;
  readonly entryPrice: number;
  readonly stopLoss: number;
  readonly tp1: number;
  readonly tp2: number;
  readonly tp3: number | null;
  readonly riskRewardTp1: number;
  readonly riskRewardTp2: number;
  readonly setupStatus: SetupOpportunityStatus;
  readonly decisionLabel: string;
  readonly invalidationLevel: number;
  readonly invalidationCondition: string;
  readonly confirmationCondition: string;
  readonly transferredAtUtc: string;
  readonly geometryValid: boolean;
  readonly geometryErrors: ReadonlyArray<string>;
  readonly brokerVerified?: boolean;
  readonly lotSizeApproved?: boolean;
  readonly approvedLotSize?: number | null;
  readonly estimatedUnverifiedLots?: number | null;
  readonly entryEligibilityStatus?: EntryEligibilityStatus;
  readonly rrCalculationFormula?: string;
  readonly verificationWarning?: string | null;
}

export interface ImmutableAlertSnapshotRecord {
  readonly id: string;
  readonly alertId: string;
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly alertType: string;
  readonly direction: 'BUY' | 'SELL' | 'NEUTRAL';
  readonly triggeringPrice: number;
  readonly zoneMin: number;
  readonly zoneMax: number;
  readonly marketStructureSummary: string;
  readonly liquiditySummary: string;
  readonly amdClassification: string;
  readonly mtfCoverageStatus: string;
  readonly recommendationAtTrigger: string;
  readonly entryCondition: string;
  readonly stopLoss: number | null;
  readonly tp1: number | null;
  readonly tp2: number | null;
  readonly invalidationLevel: number | null;
  readonly provider: string;
  readonly triggeredAt: number;
  readonly analysisTimestampUtc: string;
  readonly isSimulated?: boolean;
}

export type AlertOutcomeTag =
  | 'TP_REACHED'
  | 'SL_HIT'
  | 'ZONE_RESPECTED'
  | 'FALSE_ALERT'
  | 'INVALIDATED'
  | 'MISSED_OPPORTUNITY'
  | 'WAIT_VALIDATED'
  | 'PENDING_WINDOW';

export interface AlertOutcomeEvaluation {
  readonly snapshotId: string;
  readonly evaluatedAtUtc: string;
  readonly windowHours: number;
  readonly windowBars: number;
  readonly barsEvaluated: number;
  readonly respectedZone: boolean;
  readonly confirmationOccurred: boolean;
  readonly invalidated: boolean;
  readonly entryTriggerable: boolean;
  readonly tp1Hit: boolean;
  readonly slHit: boolean;
  readonly mfePrice: number;
  readonly maePrice: number;
  readonly mfeR: number | null;
  readonly maeR: number | null;
  readonly outcomeTag: AlertOutcomeTag;
  readonly summary: string;
}

export interface ProposedParameterImprovement {
  readonly id: string;
  readonly module: string;
  readonly observation: string;
  readonly proposal: string;
  readonly status: 'PENDING_REVIEW';
}

export interface AccuracyCentreSummary {
  readonly totalRecords: number;
  readonly simulatedExcludedCount: number;
  readonly evaluatedRecords: number;
  readonly pendingRecords: number;
  readonly alertRelevancePct: number;
  readonly falseAlertCount: number;
  readonly missedOpportunityCount: number;
  readonly confirmationAccuracyPct: number;
  readonly zoneReactionQualityPct: number;
  readonly buyCount: number;
  readonly buyFavorablePct: number;
  readonly sellCount: number;
  readonly sellFavorablePct: number;
  readonly waitCount: number;
  readonly waitValidatedPct: number;
  readonly windowHours: number;
  readonly windowBars: number;
  readonly evaluationsBySnapshotId: Readonly<Record<string, AlertOutcomeEvaluation>>;
  readonly proposedImprovements: ReadonlyArray<ProposedParameterImprovement>;
}

// ============================================================================
// NOTIFICATION & SURVEILLANCE DIAGNOSTICS (7-PART CHANNEL & ZONE AUDIT)
// ============================================================================

export type NotificationPermissionStatus = 'GRANTED' | 'DENIED' | 'DEFAULT' | 'UNSUPPORTED';

export type NotificationChannelStatus = 'WORKING' | 'BLOCKED' | 'UNSUPPORTED' | 'FAILED' | 'UNTESTED';

export type NotificationEventAudioType =
  | 'APPROACHING_ZONE'
  | 'ZONE_ENTERED'
  | 'LIQUIDITY_SWEEP_DETECTED'
  | 'ENTRY_CONFIRMATION_DETECTED'
  | 'SETUP_INVALIDATED'
  | 'SETUP_EXPIRED'
  | 'TEST';

export interface NotificationChannelTestResult {
  readonly channel: 'DESKTOP' | 'IN_APP' | 'AUDIO' | 'HAPTIC';
  readonly label: string;
  readonly status: NotificationChannelStatus;
  readonly detail: string;
  readonly testedAtUtc: string | null;
}

export interface BackgroundDeliveryCapability {
  readonly scenario: 'APP_OPEN' | 'ANOTHER_TAB' | 'WINDOW_MINIMIZED' | 'BROWSER_CLOSED';
  readonly label: string;
  readonly status: 'SUPPORTED' | 'CONDITIONAL' | 'NOT_IMPLEMENTED';
  readonly detail: string;
}

export interface NotificationDiagnosticsSnapshot {
  readonly permission: NotificationPermissionStatus;
  readonly notificationApiSupported: boolean;
  readonly isSecureContext: boolean;
  readonly isEmbeddedIframe: boolean;
  readonly audioApiSupported: boolean;
  readonly audioUnlocked: boolean;
  readonly audioMuted: boolean;
  readonly hapticSupported: boolean;
  readonly channels: Readonly<Record<'DESKTOP' | 'IN_APP' | 'AUDIO' | 'HAPTIC', NotificationChannelTestResult>>;
  readonly backgroundCapabilities: ReadonlyArray<BackgroundDeliveryCapability>;
  readonly lastSuccessAtUtc: string | null;
  readonly lastSuccessSummary: string | null;
  readonly lastFailureAtUtc: string | null;
  readonly lastFailureReason: string | null;
  readonly updatedAtUtc: string;
}

export interface SurveillanceZoneDiagnostics {
  readonly surveillanceActive: boolean;
  readonly selectedSymbol: string;
  readonly isXauUsd: boolean;
  readonly reportAvailable: boolean;
  readonly reportSymbol: string | null;
  readonly reportTimeframe: TimeframeCode | null;
  readonly dataReliable: boolean;
  readonly reportGeneratedAtUtc: string | null;
  readonly analyticalZoneCount: number;
  readonly manualMonitoredSetupCount: number;
  readonly totalLiveMonitoredCount: number;
  readonly status: 'READY' | 'LOADING_CANDLES' | 'SYMBOL_MISMATCH' | 'NO_VALID_ZONES' | 'DATA_UNRELIABLE';
  readonly diagnosticMessage: string;
  readonly errorDetail: string | null;
}

// ============================================================================
// PART 7B: MARKET MECHANICS (5 QUESTIONS H4/H1/M15), 22 DEC 2026 RULES A–E,
// EXTERNAL PENDING ORDER MONITORING & INTELLIGENT TRADE ORDER GENERATOR
// ============================================================================

export type OpportunityDetectionMode = 'AGGRESSIVE' | 'BALANCED' | 'SELECTIVE';

export type PendingOrderType = 'BUY_STOP' | 'BUY_LIMIT' | 'SELL_STOP' | 'SELL_LIMIT';

export type OrderGeneratorStage = 'BUY' | 'SELL' | 'WAIT';

export type OrderSetupClassification =
  | 'CONFIRMED_SETUP'
  | 'DEVELOPING_SETUP'
  | 'CONDITIONAL_SETUP'
  | 'INVALIDATED_SETUP';

export type MarketPriceState = 'EXPANDING' | 'PULLING_BACK' | 'CONSOLIDATING' | 'UNAVAILABLE';
export type MarketControlParty = 'BUYERS' | 'SELLERS' | 'BALANCED' | 'UNAVAILABLE';
export type MarketContinuationState =
  | 'CONTINUING'
  | 'PREPARING_TO_SHIFT'
  | 'SHIFTED_BULLISH'
  | 'SHIFTED_BEARISH'
  | 'CONSOLIDATING'
  | 'UNAVAILABLE';

export interface TimeframeMarketMechanics {
  readonly timeframe: 'H4' | 'H1' | 'M15';
  readonly dataAvailable: boolean;
  readonly closedBarCount: number;
  readonly lastClosedBarUtc: string | null;
  readonly priceState: MarketPriceState;
  readonly priceStateAnswer: string;
  readonly control: MarketControlParty;
  readonly controlAnswer: string;
  readonly obviousHigh: number | null;
  readonly obviousLow: number | null;
  readonly equalHighs: ReadonlyArray<number>;
  readonly equalLows: ReadonlyArray<number>;
  readonly obviousLevelsAnswer: string;
  readonly likelyDrawDirection: 'UPWARD' | 'DOWNWARD' | 'TWO_WAY' | 'UNCLEAR';
  readonly likelyDrawPrice: number | null;
  readonly likelyDrawLabel: string;
  readonly likelyDrawAnswer: string;
  readonly continuationOrShift: MarketContinuationState;
  readonly continuationOrShiftAnswer: string;
  readonly failedBreakoutSide: 'BEARISH_FAILED_BREAKOUT' | 'BULLISH_FAILED_BREAKOUT' | 'NONE';
  readonly reclaimDetected: boolean;
  readonly reclaimedLevel: number | null;
  readonly postSweepDisplacement: 'BULLISH' | 'BEARISH' | 'NONE';
  readonly chochDetected: 'BULLISH' | 'BEARISH' | 'NONE';
  readonly higherLowDeveloping: boolean;
  readonly lowerHighDeveloping: boolean;
}

export interface BreakoutLessonTelemetry {
  readonly evaluatedBarsCount: number;
  readonly evaluatedTimeframe: TimeframeCode;
  readonly totalBreakoutAttempts: number;
  readonly falseBreakoutCount: number;
  readonly falseBreakoutFrequencyPct: number | null;
  readonly liquiditySweepCount: number;
  readonly liquiditySweepFrequencyPct: number | null;
  readonly successfulRetestCount: number;
  readonly successfulRetestRatePct: number | null;
  readonly stopLossEffectivenessNote: string;
  readonly lessonReferenceEvent: {
    readonly dateUtc: string;
    readonly label: string;
    readonly summary: string;
    readonly realizedLossUsd: number;
    readonly entryPrice: number;
    readonly stopLoss: number;
    readonly takeProfits: ReadonlyArray<number>;
    readonly orderCount: number;
    readonly lotSizeEach: number;
    readonly keySequence: ReadonlyArray<string>;
    readonly classification: 'FAILED_BEARISH_BREAKOUT_SSL_SWEEP_RECLAIM';
  };
}

export interface MultiTimeframeMarketMechanics {
  readonly symbol: string;
  readonly generatedAtUtc: string;
  readonly frames: Readonly<{
    readonly H4: TimeframeMarketMechanics;
    readonly H1: TimeframeMarketMechanics;
    readonly M15: TimeframeMarketMechanics;
  }>;
  readonly failedBreakoutReclaimDetected: boolean;
  readonly failedBreakoutSide: 'BEARISH_FAILED_BREAKOUT' | 'BULLISH_FAILED_BREAKOUT' | 'NONE';
  readonly reclaimedLevel: number | null;
  readonly reassessedBias: 'BULLISH_SHIFT_WATCH' | 'BEARISH_SHIFT_WATCH' | 'NEUTRAL_REASSESS' | 'TREND_INTACT';
  readonly reassessmentSummary: string;
  readonly crossTimeframeSummary: string;
  readonly telemetry: BreakoutLessonTelemetry;
}

export interface RuleABreakoutAudit {
  readonly applicable: boolean;
  readonly passed: boolean;
  readonly candleCloseBeyond: boolean;
  readonly displacementEvidence: boolean;
  readonly retestOrFailedReclaim: boolean;
  readonly noImmediateReversal: boolean;
  readonly statusLabel: string;
  readonly detail: string;
}

export interface RuleBLiquiditySweepAudit {
  readonly passed: boolean;
  readonly obviousPoolsChecked: ReadonlyArray<{ readonly label: string; readonly price: number }>;
  readonly sweepDetected: boolean;
  readonly postSweepDisplacementDetected: boolean;
  readonly brokenLevelReclaimed: boolean;
  readonly blocksBreakoutStopOrder: boolean;
  readonly detail: string;
}

export interface RuleCMarketStructureShiftAudit {
  readonly triggered: boolean;
  readonly failedBreakoutSide: 'BEARISH_FAILED_BREAKOUT' | 'BULLISH_FAILED_BREAKOUT' | 'NONE';
  readonly chochDetected: 'BULLISH' | 'BEARISH' | 'NONE';
  readonly structurePivotDeveloping: boolean;
  readonly h1ConfirmationStatus: 'CONFIRMED' | 'DEVELOPING' | 'PENDING' | 'NOT_APPLICABLE';
  readonly autoReverseBlocked: boolean;
  readonly reassessmentNote: string;
}

export interface RuleDDuplicateExposureAudit {
  readonly passed: boolean;
  readonly duplicateDetected: boolean;
  readonly matchingExternalOrderIds: ReadonlyArray<string>;
  readonly existingOpenPositionsCount: number;
  readonly existingPendingOrdersCount: number;
  readonly proposedOrdersCount: number;
  readonly existingOpenRiskUsd: number;
  readonly estimatedPendingRiskUsd: number;
  readonly proposedOrderRiskUsd: number;
  readonly combinedRiskUsd: number;
  readonly combinedRiskPercent: number;
  readonly unverifiedExternalPendingLotsCount: number;
  readonly exceedsCombinedCap: boolean;
  readonly detail: string;
}

export interface RuleEStopLossPlacementAudit {
  readonly passed: boolean;
  readonly anchorLevel: number | null;
  readonly anchorDescription: string;
  readonly isBeyondTechnicalInvalidation: boolean;
  readonly placedAtObviousLiquidityPool: boolean;
  readonly isArbitraryFixedDistance: boolean;
  readonly warning: string | null;
  readonly detail: string;
}

export interface BreakoutAndLiquidityGuardAudit {
  readonly ruleA: RuleABreakoutAudit;
  readonly ruleB: RuleBLiquiditySweepAudit;
  readonly ruleC: RuleCMarketStructureShiftAudit;
  readonly ruleD: RuleDDuplicateExposureAudit;
  readonly ruleE: RuleEStopLossPlacementAudit;
  readonly allCriticalGuardsPassed: boolean;
  readonly summary: string;
}

export interface OrderQualityCriterion {
  readonly id:
    | 'H4_DIRECTION'
    | 'H1_STRUCTURE'
    | 'M15_CONFIRMATION'
    | 'ENTRY_LOCATION'
    | 'LIQUIDITY_CONDITIONS'
    | 'SL_PLACEMENT'
    | 'RISK_REWARD'
    | 'NEWS_EXPOSURE'
    | 'OVEREXTENSION'
    | 'SPREAD_CONDITION'
    | 'DATA_FRESHNESS';
  readonly label: string;
  readonly status: 'SATISFIED' | 'PARTIAL' | 'MISSING' | 'BLOCKED';
  readonly confidenceImpact: string;
  readonly detail: string;
}

export interface ExternalPendingOrder {
  readonly id: string;
  readonly symbol: string;
  readonly orderType: PendingOrderType;
  readonly entryPrice: number;
  readonly stopLoss: number;
  readonly takeProfit: number | null;
  readonly takeProfitStatus: 'CONFIRMED' | 'UNCONFIRMED';
  readonly lotSize: number | null;
  readonly lotSizeVerified: boolean;
  readonly resistanceBandMin?: number | null;
  readonly resistanceBandMax?: number | null;
  readonly source: 'USER_CONFIRMED_MT5' | 'MANUAL_ENTRY';
  readonly createdAtUtc: string;
  readonly notes: string;
  readonly active: boolean;
}

export interface ExternalPendingOrderEvaluation {
  readonly order: ExternalPendingOrder;
  readonly currentPrice: number;
  readonly distanceToEntryPrice: number;
  readonly distanceToEntryAtr: number;
  readonly stopDistancePrice: number;
  readonly proximityState:
    | 'TRIGGERED_OR_ABOVE'
    | 'APPROACHING_ENTRY'
    | 'MONITORING_BELOW'
    | 'AT_OR_BELOW_STOP_INVALIDATED';
  readonly proximityLabel: string;
  readonly h1StructureStatus: string;
  readonly m15StructureStatus: string;
  readonly resistanceZoneStatus: string;
  readonly breakoutStrengthLabel: 'STRONG' | 'DEVELOPING' | 'WEAK_OR_CONSOLIDATING' | 'FAILED_REJECTED';
  readonly newsRiskSummary: string;
  readonly thesisStatus: 'INTACT' | 'CAUTION_RESISTANCE' | 'DEGRADED' | 'INVALIDATED';
  readonly alertSeverity: 'INFO' | 'WARNING' | 'CRITICAL';
  readonly alertMessage: string;
  readonly duplicateOrderSuppressed: boolean;
  readonly estimatedRiskUsdIfFilled: number | null;
  readonly lotVerificationNotice: string;
  readonly executionControlNotice: string;
}

export interface OrderMonitoringAlertTrigger {
  readonly id:
    | 'PRICE_APPROACHING_ENTRY'
    | 'M15_CONFIRMATION'
    | 'BREAKOUT_RETEST_DEVELOPING'
    | 'LIQUIDITY_SWEEP_CHANGE'
    | 'MARKET_STRUCTURE_SHIFT'
    | 'NEWS_RISK_INCREASE'
    | 'SETUP_INVALIDATED'
    | 'EXPIRY_APPROACHING';
  readonly label: string;
  readonly active: boolean;
  readonly severity: 'INFO' | 'WARNING' | 'CRITICAL' | 'READY';
  readonly detail: string;
}

export interface IntelligentTradeOrderPlan {
  readonly id: string;
  readonly instrument: string;
  readonly direction: 'BUY' | 'SELL';
  readonly orderType: PendingOrderType;
  readonly orderTypeLabel: 'BUY STOP' | 'BUY LIMIT' | 'SELL STOP' | 'SELL LIMIT';
  readonly orderTypeReason: string;
  readonly setupClassification: OrderSetupClassification;
  readonly setupClassificationLabel: string;
  readonly opportunityMode: OpportunityDetectionMode;
  readonly currentMarketPrice: number;
  readonly entryPrice: number;
  readonly entryZoneMin: number;
  readonly entryZoneMax: number;
  readonly stopLoss: number;
  readonly invalidationLevel: number;
  readonly tp1: number;
  readonly tp2: number;
  readonly tp3: number | null;
  readonly tp3Justification: string;
  readonly rrTp1: number;
  readonly rrTp2: number;
  readonly rrTp3: number | null;
  readonly configuredMinRr: number;
  readonly configuredTargetRr: number;
  readonly meetsConfiguredMinRr: boolean;
  readonly lotSizeLots: number;
  readonly approvedLotSizeLots: number | null;
  readonly accountBalance: number;
  readonly configuredRiskPercent: number;
  readonly monetaryRiskUsd: number;
  readonly actualRiskPercent: number;
  readonly accountCurrency: string;
  readonly isBrokerVerified: boolean;
  readonly isSizingApproved: boolean;
  readonly sizingStatusLabel: string;
  readonly sizingVerificationNote: string;
  readonly potentialProfitTp1Usd: number;
  readonly potentialProfitTp2Usd: number;
  readonly potentialProfitTp3Usd: number | null;
  readonly proposedExpiryUtc: string;
  readonly proposedExpiryCat: string;
  readonly expiryRationale: string;
  readonly confidenceScore: number;
  readonly confidenceBand: 'LOW' | 'MODERATE' | 'HIGH' | 'BLOCKED';
  readonly technicalJustification: string;
  readonly confirmationRequired: string;
  readonly invalidationCondition: string;
  readonly activationConditions: ReadonlyArray<string>;
  readonly satisfiedConditionsCount: number;
  readonly totalConditionsCount: number;
  readonly qualityChecklist: ReadonlyArray<OrderQualityCriterion>;
  readonly ruleAudit: BreakoutAndLiquidityGuardAudit;
  readonly isTechnicallyValid: boolean;
  readonly isActionableInCurrentMode: boolean;
  readonly isBlockedByDuplicate: boolean;
  readonly isBlockedByRiskLimit: boolean;
  readonly blockingReasons: ReadonlyArray<string>;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly strategyVersion: string;
  readonly deploymentId: string;
  readonly isExperimentalPreview: boolean;
  readonly manualMt5OrderTicket: string;
}

export interface IntelligentOrderGeneratorReport {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly generatedAtUtc: string;
  readonly generatedAtCat: string;
  readonly recommendationHash: string;
  readonly stage: OrderGeneratorStage;
  readonly stageHeadline: string;
  readonly stageSubtext: string;
  readonly opportunityMode: OpportunityDetectionMode;
  readonly dataFreshness: {
    readonly isReliable: boolean;
    readonly operationalLabel: string;
    readonly h4TimestampUtc: string | null;
    readonly h1TimestampUtc: string | null;
    readonly m15TimestampUtc: string | null;
    readonly warning: string | null;
  };
  readonly strategyContext: {
    readonly strategyId: string;
    readonly strategyName: string;
    readonly strategyVersion: string;
    readonly deploymentId: string;
    readonly isExperimentalPreview: boolean;
    readonly minRiskReward: number;
    readonly targetRMultiple: number;
  };
  readonly buyPlan: IntelligentTradeOrderPlan | null;
  readonly sellPlan: IntelligentTradeOrderPlan | null;
  readonly comparisonSummary: {
    readonly bothPlansValid: boolean;
    readonly favoredDirection: 'BUY' | 'SELL' | 'NEUTRAL';
    readonly reason: string;
  };
  readonly waitBrief: {
    readonly bannerText: string;
    readonly whyWait: string;
    readonly buyActivationSummary: string;
    readonly sellActivationSummary: string;
    readonly cannotCalculateLevelsReason: string | null;
  };
  readonly marketMechanics: MultiTimeframeMarketMechanics;
  readonly externalPendingEvaluations: ReadonlyArray<ExternalPendingOrderEvaluation>;
  readonly monitoringTriggers: ReadonlyArray<OrderMonitoringAlertTrigger>;
  readonly combinedRiskSummary: {
    readonly existingOpenPositionsCount: number;
    readonly existingPendingOrdersCount: number;
    readonly unverifiedPendingLotsCount: number;
    readonly openRiskUsd: number;
    readonly proposedRiskUsd: number;
    readonly combinedRiskUsd: number;
    readonly combinedRiskPercent: number;
    readonly maxDailyDrawdownPercent: number;
    readonly exceedsDailyCap: boolean;
    readonly summary: string;
  };
  readonly nonAutonomousNotice: string;
}

export type OrderJournalUserDecision = 'PENDING_REVIEW' | 'ACCEPTED' | 'REJECTED';
export type OrderJournalOutcome =
  | 'UNRESOLVED'
  | 'WIN'
  | 'LOSS'
  | 'BREAKEVEN'
  | 'INVALIDATED'
  | 'EXPIRED'
  | 'NOT_TAKEN';

export interface OrderRecommendationJournalEntry {
  readonly id: string;
  readonly recommendationHash: string;
  readonly recordedAtUtc: string;
  readonly recordedAtCat: string;
  readonly symbol: string;
  readonly stage: OrderGeneratorStage;
  readonly opportunityMode: OpportunityDetectionMode;
  readonly setupClassification: OrderSetupClassification;
  readonly orderType: PendingOrderType | 'CONDITIONAL_BOTH' | 'NONE';
  readonly direction: 'BUY' | 'SELL' | 'WAIT';
  readonly currentPrice: number;
  readonly entryPrice: number | null;
  readonly stopLoss: number | null;
  readonly tp1: number | null;
  readonly tp2: number | null;
  readonly tp3: number | null;
  readonly lotSizeLots: number | null;
  readonly monetaryRiskUsd: number | null;
  readonly isBrokerVerified: boolean;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly strategyVersion: string;
  readonly isExperimentalPreview: boolean;
  readonly confidenceScore: number;
  readonly marketConditionsSummary: string;
  readonly technicalJustification: string;
  readonly whatChangedFromPrevious: string | null;
  readonly userDecision: OrderJournalUserDecision;
  readonly outcome: OrderJournalOutcome;
  readonly realizedPnlUsd: number | null;
  readonly outcomeNotes: string | null;
  readonly isHistoricalLessonSeed?: boolean;
  readonly lessonTag?: string;
}



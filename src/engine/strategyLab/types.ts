import type { CandleStick, MarketBias, MarketProviderName, TimeframeCode } from '../../types/argon';

// ============================================================================
// STRATEGY LAB CORE TYPES (ISOLATED FROM EXISTING ANALYTICAL ENGINE)
// ============================================================================

export type ResultEnvironment =
  | 'HYPOTHETICAL_BACKTEST'
  | 'PAPER_TRADING'
  | 'ACTUAL_LIVE';

export type StrategyLifecycleStatus =
  | 'DRAFT'
  | 'BACKTESTED'
  | 'PAPER_TESTING'
  | 'ARCHIVED';

export type StrategyPromotionStatus =
  | 'RESEARCH'
  | 'FAILED'
  | 'AWAITING_APPROVAL'
  | 'PAPER_TRADING'
  | 'REJECTED'
  | 'LIVE_ELIGIBLE';

export interface StrategyPromotionRecord {
  readonly status: StrategyPromotionStatus;
  readonly updatedAtUtc: string;
  readonly updatedBy: 'VALIDATION_GATE' | 'OWNER_MANUAL';
  readonly gatePassed: boolean;
  readonly blockedReasons: ReadonlyArray<string>;
  readonly decisionNote: string;
  readonly approvedForPaperAtUtc?: string | null;
  readonly approvedForLiveAtUtc?: string | null;
  readonly evaluatedRunId?: string | null;
}

export type TradingSessionBucket = 'ASIA' | 'LONDON' | 'NEW_YORK' | 'OFF_HOURS';

export type StrategyMarketRegime =
  | 'TRENDING_BULLISH'
  | 'TRENDING_BEARISH'
  | 'RANGING'
  | 'TRANSITIONAL';

export type RuleEnforcementMode = 'REQUIRED' | 'SUPPORTING' | 'DISABLED';

export type StructureRequirementMode =
  | 'HTF_TREND_ALIGNED'
  | 'ANY_CONFIRMED_TREND'
  | 'BREAKOUT_OR_REVERSAL';

export type SRConditionMode =
  | 'NEAR_KEY_ZONE'
  | 'RETEST_OF_BROKEN_LEVEL'
  | 'ANY_STRUCTURAL_SPACE';

export type LiquiditySweepMode =
  | 'H1_SWEEP_REQUIRED'
  | 'H1_OR_PRIMARY_SWEEP'
  | 'SUPPORTING_ONLY'
  | 'DISABLED';

export type AmdConditionMode =
  | 'MANIPULATION_OR_DISTRIBUTION'
  | 'NO_COUNTER_DISTRIBUTION'
  | 'SUPPORTING_ONLY'
  | 'DISABLED';

export type EmaConditionMode =
  | 'PRICE_AND_STACK_ALIGNED'
  | 'EMA20_ABOVE_EMA50_SUPPORTING'
  | 'PRICE_SIDE_OF_EMA50'
  | 'DISABLED';

export type EntryConfirmationMode =
  | 'M15_BOS_RETEST'
  | 'BOS_CLOSE'
  | 'REJECTION_ENGULFING'
  | 'SWEEP_RECLAIM_CLOSE';

export type StopLossMethodology =
  | 'STRUCTURAL_INVALIDATION'
  | 'ATR_MULTIPLE'
  | 'SWING_EXTREME';

export type TakeProfitMethodology =
  | 'FIXED_R_MULTIPLE'
  | 'NEXT_KEY_SR_OR_R';

export type NewsRestrictionPolicy =
  | 'BLOCK_HIGH_IMPACT'
  | 'CAUTION_ONLY'
  | 'IGNORE_NEWS';

export interface StrategyRulesConfig {
  readonly structureMode: StructureRequirementMode;
  readonly structureTimeframe: TimeframeCode;
  readonly srMode: SRConditionMode;
  readonly srProximityAtr: number;
  readonly liquiditySweepMode: LiquiditySweepMode;
  readonly liquidityLookbackBars: number;
  readonly amdMode: AmdConditionMode;
  readonly emaMode: EmaConditionMode;
  readonly emaFastPeriod: number;
  readonly emaSlowPeriod: number;
  readonly emaEnforcement: RuleEnforcementMode;
  readonly entryConfirmation: EntryConfirmationMode;
  readonly stopLossMethod: StopLossMethodology;
  readonly stopLossAtrBuffer: number;
  readonly takeProfitMethod: TakeProfitMethodology;
  readonly targetRMultiple: number;
  readonly minRiskReward: number;
  readonly newsRestriction: NewsRestrictionPolicy;
  readonly cooldownBarsAfterExit: number;
  /** Optional 22 Dec 2026 lesson filter: require closed-bar displacement + no immediate reclaim/sweep reversal on breakout entries. Default false preserves V0 unchanged. */
  readonly enforceBreakoutReclaimRules?: boolean;
}

export interface StrategyVersion {
  readonly id: string;
  readonly strategyFamilyId: string;
  readonly name: string;
  readonly version: string;
  readonly isPreset: boolean;
  readonly status?: StrategyLifecycleStatus;
  readonly hypothesis: string;
  readonly changelog: string;
  readonly instrument: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly supportingTimeframes: ReadonlyArray<TimeframeCode>;
  readonly rules: StrategyRulesConfig;
  readonly createdAtUtc: string;
  readonly updatedAtUtc: string;
  readonly promotionStatus?: StrategyPromotionStatus;
  readonly promotionAudit?: StrategyPromotionRecord;
  readonly optimizationRole?:
    | 'BASELINE'
    | 'OPT_A_M15'
    | 'OPT_B_SR'
    | 'OPT_C_COMBINED'
    | 'OPT_D_SWEEP'
    | 'STRICT'
    | 'CUSTOM';
}

export interface ExecutionCostProfile {
  readonly profileName: string;
  readonly spreadDollars: number;
  readonly slippageDollarsPerSide: number;
  readonly commissionPerLotRoundTurn: number;
  readonly accountEquity: number;
  readonly riskPerTradePct: number;
  readonly intrabarTieBreak: 'STOP_LOSS_FIRST';
}

export interface TimeframeProvenance {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly interval: string;
  readonly provider: MarketProviderName | 'UNAVAILABLE';
  readonly barCount: number;
  readonly closedBarCount: number;
  readonly incompleteBarCount: number;
  readonly oldestBarUtc: string | null;
  readonly newestBarUtc: string | null;
  readonly coverageHours: number;
  readonly coverageDays: number;
  readonly fetchedAtUtc: string | null;
  readonly fetchedAtEpochMs: number | null;
  readonly ageMinutes: number | null;
  readonly isStale: boolean;
  readonly fromCache: boolean;
  readonly missingCandlesCount: number;
  readonly gapSamples: ReadonlyArray<string>;
  readonly pagesFetched: number;
  readonly warning: string | null;
}

export interface DataProvenanceBundle {
  readonly symbol: string;
  readonly evaluatedAtUtc: string;
  readonly timeframes: Readonly<Partial<Record<TimeframeCode, TimeframeProvenance>>>;
  readonly overlappingStartUtc: string | null;
  readonly overlappingEndUtc: string | null;
  readonly overlappingPrimaryBars: number;
  readonly overlappingCoverageDays: number;
  readonly hasMissingData: boolean;
  readonly warnings: ReadonlyArray<string>;
}

export interface BacktestDateRangeRequest {
  readonly startDateUtc?: string | null;
  readonly endDateUtc?: string | null;
}

export interface TimeframeCoverageItem {
  readonly timeframe: TimeframeCode;
  readonly barCount: number;
  readonly incompleteBarsExcluded: number;
  readonly missingGapsCount: number;
  readonly gapSamples: ReadonlyArray<string>;
  readonly oldestUtc: string | null;
  readonly newestUtc: string | null;
  readonly coverageDays: number;
  readonly coversRequestedRange: boolean;
}

export type DataSufficiencyLevel =
  | 'INSUFFICIENT'
  | 'INITIAL_SAMPLE'
  | 'MODERATE'
  | 'ROBUST';

export interface BacktestCoverageCheck {
  readonly requestedStartUtc: string | null;
  readonly requestedEndUtc: string | null;
  readonly effectiveStartUtc: string | null;
  readonly effectiveEndUtc: string | null;
  readonly requestedExceedsAvailable: boolean;
  readonly truncationWarning: string | null;
  readonly timeframeCoverage: ReadonlyArray<TimeframeCoverageItem>;
  readonly sessionsRepresented: ReadonlyArray<TradingSessionBucket>;
  readonly sessionCount: number;
  readonly dataSufficiencyLevel: DataSufficiencyLevel;
  readonly dataSufficiencyMessage: string;
}

export interface StrategyRuleCheck {
  readonly id: string;
  readonly label: string;
  readonly enforcement: RuleEnforcementMode;
  readonly passed: boolean;
  readonly detail: string;
}

export interface StrategyEvaluationOutput {
  readonly decision: 'BUY' | 'SELL' | 'WAIT';
  readonly candidateDirection: 'BUY' | 'SELL' | null;
  readonly signalTimestamp: number;
  readonly signalTimestampUtc: string;
  readonly referencePrice: number;
  readonly entryPrice: number | null;
  readonly stopLoss: number | null;
  readonly takeProfit: number | null;
  readonly plannedRR: number | null;
  readonly riskDistance: number | null;
  readonly atrUsed: number;
  readonly session: TradingSessionBucket;
  readonly marketRegime: StrategyMarketRegime;
  readonly h4Bias: MarketBias | 'UNLOADED';
  readonly h1SweepDetected: boolean;
  readonly m15ConfirmationDetected: boolean;
  readonly emaSupportive: boolean;
  readonly allConditionsSatisfied: boolean;
  readonly anchorLevel: number | null;
  readonly ruleChecklist: ReadonlyArray<StrategyRuleCheck>;
  readonly rejectionReasons: ReadonlyArray<string>;
  readonly primaryRejectionCode: string | null;
  readonly entryReason: string;
  readonly narrativeSnapshot: string;
}

export type TradeExitReason =
  | 'TAKE_PROFIT_HIT'
  | 'STOP_LOSS_HIT'
  | 'STOP_LOSS_INTRABAR_CONSERVATIVE'
  | 'END_OF_HISTORICAL_WINDOW'
  | 'MANUAL_PAPER_CLOSE';

export interface StrategyTradeRecord {
  readonly id: string;
  readonly opportunityId?: string | null;
  readonly environment: ResultEnvironment;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly strategyVersion: string;
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly direction: 'BUY' | 'SELL';
  readonly status: 'OPEN' | 'CLOSED';
  readonly signalTimestamp: number;
  readonly signalTimestampUtc: string;
  readonly entryTimestamp: number;
  readonly entryTimestampUtc: string;
  readonly entryPrice: number;
  readonly stopLoss: number;
  readonly takeProfit: number;
  readonly plannedRR: number;
  readonly positionSizeLots: number;
  readonly riskUsd: number;
  readonly exitTimestamp: number | null;
  readonly exitTimestampUtc: string | null;
  readonly exitPrice: number | null;
  readonly grossR: number | null;
  readonly costImpactR: number;
  readonly netR: number | null;
  readonly netPnlUsd: number | null;
  readonly mfeR: number;
  readonly maeR: number;
  readonly holdingBars: number;
  readonly session: TradingSessionBucket;
  readonly marketRegime: StrategyMarketRegime;
  readonly entryReason: string;
  readonly exitReason: TradeExitReason | null;
  readonly exitDetail: string | null;
  readonly intrabarAmbiguity: boolean;
  readonly allConditionsSatisfied?: boolean;
  readonly ruleChecklist: ReadonlyArray<StrategyRuleCheck>;
  readonly narrativeSnapshot: string;
  readonly entryBarIndex: number;
  readonly exitBarIndex: number | null;
  readonly contextCandles: ReadonlyArray<CandleStick>;
}

export interface RejectedOpportunityRecord {
  readonly id: string;
  readonly opportunityId?: string;
  readonly environment: ResultEnvironment;
  readonly strategyId: string;
  readonly strategyVersion: string;
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly barIndex: number;
  readonly timestamp: number;
  readonly timestampUtc: string;
  readonly price: number;
  readonly candidateDirection: 'BUY' | 'SELL' | null;
  readonly plannedEntry: number | null;
  readonly plannedStopLoss: number | null;
  readonly plannedTakeProfit: number | null;
  readonly plannedRR: number | null;
  readonly primaryRejectionCode: string;
  readonly rejectionReasons: ReadonlyArray<string>;
  readonly ruleChecklist: ReadonlyArray<StrategyRuleCheck>;
  readonly session: TradingSessionBucket;
  readonly marketRegime: StrategyMarketRegime;
  readonly narrativeSnapshot: string;
}

export type OpportunityLifecycleStatus =
  | 'APPROVED_TRADE'
  | 'REJECTED_TRADE'
  | 'EXPIRED_OPPORTUNITY'
  | 'COMPLETED_TRADE';

export type OpportunityExpiryReason =
  | 'DIRECTION_FLIP'
  | 'LEVEL_BREAK_INVALIDATION'
  | 'BAR_WINDOW_EXPIRED'
  | 'CONVERTED_TO_TRADE'
  | 'END_OF_WINDOW';

export interface OpportunityLifecycleRecord {
  readonly id: string;
  readonly environment: ResultEnvironment;
  readonly strategyId: string;
  readonly strategyVersion: string;
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly direction: 'BUY' | 'SELL' | null;
  readonly status: OpportunityLifecycleStatus;
  readonly expiryReason: OpportunityExpiryReason | null;
  readonly firstDetectedBarIndex: number;
  readonly lastEvaluatedBarIndex: number;
  readonly firstDetectedTimestamp: number;
  readonly firstDetectedUtc: string;
  readonly lastEvaluatedTimestamp: number;
  readonly lastEvaluatedUtc: string;
  readonly evaluationCount: number;
  readonly repeatedEvaluationCount: number;
  readonly anchorLevel: number | null;
  readonly invalidationLevel: number | null;
  readonly firstPrice: number;
  readonly lastPrice: number;
  readonly plannedEntry: number | null;
  readonly plannedStopLoss: number | null;
  readonly plannedTakeProfit: number | null;
  readonly plannedRR: number | null;
  readonly primaryRejectionCode: string | null;
  readonly plainEnglishReason: string;
  readonly rejectionReasons: ReadonlyArray<string>;
  readonly ruleChecklist: ReadonlyArray<StrategyRuleCheck>;
  readonly session: TradingSessionBucket;
  readonly marketRegime: StrategyMarketRegime;
  readonly linkedTradeId: string | null;
  readonly linkedTradeNetR: number | null;
  readonly linkedTradeExitReason: TradeExitReason | null;
  readonly narrativeSnapshot: string;
}

export interface RejectionCodeBreakdownRow {
  readonly code: string;
  readonly label: string;
  readonly count: number;
  readonly pctOfRejected: number;
}

export interface OpportunityLifecycleSummary {
  readonly totalRawBarEvaluations: number;
  readonly uniqueOpportunitiesCount: number;
  readonly repeatedEvaluationsCollapsed: number;
  readonly approvedTradesCount: number;
  readonly completedTradesCount: number;
  readonly rejectedOpportunitiesCount: number;
  readonly expiredOpportunitiesCount: number;
  readonly byRejectionCode: ReadonlyArray<RejectionCodeBreakdownRow>;
}

export interface EquityPoint {
  readonly index: number;
  readonly timestamp: number;
  readonly timestampUtc: string;
  readonly cumulativeR: number;
  readonly equityUsd: number;
  readonly drawdownR: number;
  readonly drawdownPct: number;
  readonly tradeId: string;
}

export interface SegmentedPerformanceRow {
  readonly key: string;
  readonly label: string;
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly winRatePct: number | null;
  readonly totalNetR: number;
  readonly expectancyR: number | null;
  readonly profitFactor: number | null;
}

export interface MonthlyPerformanceRow {
  readonly monthKey: string; // YYYY-MM
  readonly label: string;
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly winRatePct: number | null;
  readonly totalNetR: number;
  readonly totalNetPnlUsd: number;
  readonly expectancyR: number | null;
}

export interface PerformanceMetrics {
  readonly environment: ResultEnvironment;
  readonly totalClosedTrades: number;
  readonly openTradesCount: number;
  readonly wins: number;
  readonly losses: number;
  readonly breakevens: number;
  readonly winRatePct: number | null;
  readonly avgWinR: number | null;
  readonly avgLossR: number | null;
  readonly avgWinUsd: number | null;
  readonly avgLossUsd: number | null;
  readonly grossProfitR: number;
  readonly grossLossR: number;
  readonly grossProfitUsd: number;
  readonly grossLossUsd: number;
  readonly avgAchievedRR: number | null;
  readonly avgPlannedRR: number | null;
  readonly expectancyR: number | null;
  readonly profitFactor: number | null;
  readonly maxDrawdownR: number;
  readonly maxDrawdownPct: number;
  readonly totalGrossR: number;
  readonly totalCostR: number;
  readonly totalNetR: number;
  readonly totalNetPnlUsd: number;
  readonly netReturnPct: number;
  readonly maxConsecutiveWins: number;
  readonly maxConsecutiveLosses: number;
  readonly tradesPerWeek: number | null;
  readonly tradesPerMonth: number | null;
  readonly avgHoldingBars: number | null;
  readonly intrabarAmbiguousCount: number;
  readonly rejectedOpportunitiesCount: number;
  readonly bySession: ReadonlyArray<SegmentedPerformanceRow>;
  readonly byRegime: ReadonlyArray<SegmentedPerformanceRow>;
  readonly byDirection: ReadonlyArray<SegmentedPerformanceRow>;
  readonly byMonth: ReadonlyArray<MonthlyPerformanceRow>;
  readonly sampleSizeWarning: string | null;
}

export type WaitAuditClassification =
  | 'CORRECTLY_AVOIDED'
  | 'MISSED_VALID_OPPORTUNITY'
  | 'NEVER_CONFIRMED'
  | 'INVALIDATED_SETUP';

export interface WaitAuditItem {
  readonly id: string;
  readonly rejectedOpportunityId: string;
  readonly timestamp: number;
  readonly timestampUtc: string;
  readonly price: number;
  readonly candidateDirection: 'BUY' | 'SELL' | null;
  readonly primaryRejectionCode: string;
  readonly rejectionSummary: string;
  readonly classification: WaitAuditClassification;
  readonly horizonBarsEvaluated: number;
  readonly maxFavorableMoveR: number | null;
  readonly maxAdverseMoveR: number | null;
  readonly explanation: string;
  readonly session: TradingSessionBucket;
  readonly marketRegime: StrategyMarketRegime;
}

export interface WaitEffectivenessReport {
  readonly horizonBars: number;
  readonly totalWaitEvaluated: number;
  readonly correctlyAvoidedCount: number;
  readonly missedValidCount: number;
  readonly neverConfirmedCount: number;
  readonly invalidatedSetupCount: number;
  readonly correctlyAvoidedPct: number | null;
  readonly missedValidPct: number | null;
  readonly neverConfirmedPct: number | null;
  readonly invalidatedSetupPct: number | null;
  readonly filterQualityNote: string;
  readonly items: ReadonlyArray<WaitAuditItem>;
}

export type RuleCounterfactualKey =
  | 'H1_LIQUIDITY_SWEEP'
  | 'SR_PROXIMITY'
  | 'EMA_ALIGNMENT'
  | 'M15_BOS_CONFIRMATION'
  | 'MIN_RISK_REWARD'
  | 'HIGH_IMPACT_NEWS';

export interface RuleEffectivenessRow {
  readonly ruleKey: RuleCounterfactualKey;
  readonly ruleLabel: string;
  readonly ruleSettingSummary: string;
  readonly relaxedSettingSummary: string;
  readonly isRuleCurrentlyActive: boolean;
  readonly baselineUniqueRejectionsByRule: number;
  readonly pctOfAllRejected: number | null;
  readonly baselineTrades: number;
  readonly counterfactualTrades: number;
  readonly tradeFrequencyDelta: number;
  readonly baselineWinRatePct: number | null;
  readonly counterfactualWinRatePct: number | null;
  readonly baselineExpectancyR: number | null;
  readonly counterfactualExpectancyR: number | null;
  readonly expectancyDeltaR: number | null;
  readonly baselineNetR: number;
  readonly counterfactualNetR: number;
  readonly netRDelta: number;
  readonly baselineMaxDrawdownR: number;
  readonly counterfactualMaxDrawdownR: number;
  readonly drawdownDeltaR: number;
  readonly assessment: 'PROTECTIVE' | 'OVER_RESTRICTIVE' | 'NEUTRAL' | 'NOT_ACTIVE_OR_NO_DATA';
  readonly interpretation: string;
}

export interface RuleEffectivenessReport {
  readonly generatedAtUtc: string;
  readonly strategyId: string;
  readonly strategyVersion: string;
  readonly barsEvaluated: number;
  readonly dateRangeStartUtc: string | null;
  readonly dateRangeEndUtc: string | null;
  readonly costProfile: ExecutionCostProfile;
  readonly baselineMetrics: PerformanceMetrics;
  readonly baselineUniqueRejected: number;
  readonly rows: ReadonlyArray<RuleEffectivenessRow>;
  readonly researchNote: string;
}

export type ValidationCheckStatus = 'PASS' | 'FAIL' | 'INSUFFICIENT_DATA';

export interface ValidationStageResult {
  readonly stageKey:
    | 'IN_SAMPLE'
    | 'OUT_OF_SAMPLE'
    | 'WALK_FORWARD'
    | 'DRAWDOWN'
    | 'CONSISTENCY';
  readonly stageNumber: 1 | 2 | 3 | 4 | 5;
  readonly title: string;
  readonly scope: 'TRAINING' | 'VALIDATION';
  readonly status: ValidationCheckStatus;
  readonly summary: string;
  readonly detail: string;
}

export interface MultiFactorScorePenalty {
  readonly code: string;
  readonly label: string;
  readonly points: number;
  readonly reason: string;
}

export interface MultiFactorScoreBreakdown {
  readonly compositeScore: number;
  readonly netReturnRank?: number;
  readonly qualityRank?: number;
  readonly rawEdgeScore: number;
  readonly riskAdjustedScore: number;
  readonly rewardToRiskScore: number;
  readonly sampleSizeScore: number;
  readonly oosValidationScore: number;
  readonly walkForwardScore: number;
  readonly consistencyScore: number;
  readonly penalties: ReadonlyArray<MultiFactorScorePenalty>;
  readonly totalPenaltyPoints: number;
  readonly disqualifiedReason: string | null;
}

export interface ValidationSuiteResult {
  readonly passedValidation: boolean;
  readonly recommendedGateStatus: StrategyPromotionStatus;
  readonly hardDisqualified: boolean;
  readonly blockingReasons: ReadonlyArray<string>;
  readonly stages: ReadonlyArray<ValidationStageResult>;
  readonly trainingSummary: string;
  readonly validationSummary: string;
  readonly score: MultiFactorScoreBreakdown;
}

export type FailureRootDriver =
  | 'POOR_ENTRY_TIMING'
  | 'PREMATURE_STOP_LOSS'
  | 'WEAK_REWARD_TO_RISK_OR_COSTS'
  | 'ADVERSE_MARKET_CONDITIONS'
  | 'OVERTRADING_LOW_QUALITY'
  | 'SMALL_SAMPLE_NOISE'
  | 'NO_NET_LOSS';

export interface ParameterDiagnosticFinding {
  readonly parameter: string;
  readonly currentValue: string;
  readonly impact: 'NEGATIVE' | 'MIXED' | 'INSUFFICIENT_DATA';
  readonly evidence: string;
}

export interface StrategyDiagnosisReport {
  readonly generatedAtUtc: string;
  readonly strategyId: string;
  readonly strategyVersion: string;
  readonly isFailedOrUnprofitable: boolean;
  readonly primaryLossDriver: FailureRootDriver;
  readonly whyLostMoney: string;
  readonly lossBreakdown: {
    readonly totalClosedTrades: number;
    readonly totalLosses: number;
    readonly quickAdverseStopsCount: number;
    readonly quickAdverseStopsPct: number | null;
    readonly reachedFavorableThenStoppedCount: number;
    readonly reachedFavorableThenStoppedPct: number | null;
    readonly reached1RBeforeStopCount: number;
    readonly totalGrossR: number;
    readonly totalCostR: number;
    readonly costShareOfNetLossPct: number | null;
    readonly avgPlannedRR: number | null;
    readonly avgAchievedRR: number | null;
    readonly actualWinRatePct: number | null;
    readonly requiredBreakevenWinRatePct: number | null;
    readonly winRateShortfallPct: number | null;
  };
  readonly marketConditionsDiagnosis: {
    readonly trendingTrades: number;
    readonly trendingNetR: number;
    readonly trendingExpectancyR: number | null;
    readonly rangingTrades: number;
    readonly rangingNetR: number;
    readonly rangingExpectancyR: number | null;
    readonly transitionalTrades: number;
    readonly transitionalNetR: number;
    readonly transitionalExpectancyR: number | null;
    readonly betterMarketType: 'TRENDING' | 'RANGING' | 'TRANSITIONAL' | 'INCONCLUSIVE';
    readonly summary: string;
  };
  readonly sessionDiagnosis: {
    readonly weakestSession: string | null;
    readonly weakestSessionNetR: number | null;
    readonly weakestSessionExpectancyR: number | null;
    readonly strongestSession: string | null;
    readonly strongestSessionNetR: number | null;
    readonly summary: string;
  };
  readonly economicNewsConcentration: {
    readonly status: 'UNAVAILABLE_IN_BACKTEST' | 'EVALUATED_FROM_LIVE_PAPER';
    readonly londonNyOverlapStopCount: number;
    readonly londonNyOverlapStopPct: number | null;
    readonly summary: string;
  };
  readonly entryFrequencyDiagnosis: {
    readonly tradesPerMonth: number | null;
    readonly tradesPerWeek: number | null;
    readonly avgHoldingBars: number | null;
    readonly baselineTradesPerMonth: number | null;
    readonly overtradingFlag: boolean;
    readonly summary: string;
  };
  readonly contributingParameters: ReadonlyArray<ParameterDiagnosticFinding>;
}

export type StrategyOverallVerdict = 'PROFITABLE' | 'UNPROFITABLE' | 'INCONCLUSIVE';

export interface FinalStrategyConclusion {
  readonly overallVerdict: StrategyOverallVerdict;
  readonly performance: string;
  readonly mainWeakness: string;
  readonly improvementRequired: string;
  readonly validationStatus: string;
  readonly recommendedAction: string;
  readonly actionCategory: 'CONTINUE_RESEARCH' | 'REJECT' | 'PROCEED_TO_PAPER';
}

export interface BacktestRunResult {
  readonly runId: string;
  readonly environment: 'HYPOTHETICAL_BACKTEST';
  readonly strategy: StrategyVersion;
  readonly costProfile: ExecutionCostProfile;
  readonly provenance: DataProvenanceBundle;
  readonly coverageCheck: BacktestCoverageCheck;
  readonly barsReplayed: number;
  readonly dateRangeStartUtc: string | null;
  readonly dateRangeEndUtc: string | null;
  readonly trades: ReadonlyArray<StrategyTradeRecord>;
  readonly rejectedOpportunities: ReadonlyArray<RejectedOpportunityRecord>;
  readonly opportunityLifecycle: ReadonlyArray<OpportunityLifecycleRecord>;
  readonly opportunitySummary: OpportunityLifecycleSummary;
  readonly equityCurve: ReadonlyArray<EquityPoint>;
  readonly metrics: PerformanceMetrics;
  readonly waitAudit: WaitEffectivenessReport;
  readonly diagnosis?: StrategyDiagnosisReport;
  readonly validationAudit?: ValidationSuiteResult;
  readonly finalConclusion?: FinalStrategyConclusion;
  readonly executedAtUtc: string;
  readonly newsLimitationNote?: string;
  readonly disclaimer: string;
}

export interface ArchivedBacktestSnapshot {
  readonly runId: string;
  readonly executedAtUtc: string;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly strategyVersion: string;
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly barsReplayed: number;
  readonly dateRangeStartUtc: string | null;
  readonly dateRangeEndUtc: string | null;
  readonly costProfile: ExecutionCostProfile;
  readonly metrics: PerformanceMetrics;
  readonly opportunitySummary: OpportunityLifecycleSummary;
  readonly coverageCheck: BacktestCoverageCheck;
  readonly equityCurve: ReadonlyArray<EquityPoint>;
  readonly finalConclusion?: FinalStrategyConclusion;
  readonly passedValidation?: boolean;
}

export interface WalkForwardFoldResult {
  readonly foldIndex: number;
  readonly trainStartUtc: string | null;
  readonly trainEndUtc: string | null;
  readonly testStartUtc: string | null;
  readonly testEndUtc: string | null;
  readonly trainTrades: number;
  readonly trainExpectancyR: number | null;
  readonly trainNetR: number;
  readonly testTrades: number;
  readonly testExpectancyR: number | null;
  readonly testNetR: number;
  readonly testWinRatePct: number | null;
}

export type ResearchVerdictDecision =
  | 'RETAIN'
  | 'INVESTIGATE'
  | 'REJECT'
  | 'INSUFFICIENT DATA';

export interface StrategyVersionResearchVerdict {
  readonly keyFinding: string;
  readonly supportingEvidence: string;
  readonly mainRisk: string;
  readonly tradingImplication: string;
  readonly nextAction: string;
  readonly finalVerdict: ResearchVerdictDecision;
}

export interface BaselineComparisonDelta {
  readonly baselineStrategyId: string;
  readonly baselineVersion: string;
  readonly tradesDelta: number;
  readonly winRateDeltaPct: number | null;
  readonly netRDelta: number;
  readonly netReturnDeltaPct: number;
  readonly expectancyDeltaR: number | null;
  readonly profitFactorDelta: number | null;
  readonly maxDrawdownDeltaR: number;
  readonly oosExpectancyDeltaR: number | null;
}

export type ResearchWarningCode =
  | 'INSUFFICIENT_TRADE_SAMPLE'
  | 'INSUFFICIENT_OOS_SAMPLE'
  | 'INCOMPLETE_HISTORICAL_COVERAGE'
  | 'MISSING_CANDLES_OR_GAPS'
  | 'UNVERIFIED_OR_CACHED_DATA'
  | 'UNAVAILABLE_HISTORICAL_NEWS'
  | 'EXCESSIVE_OPTIMISATION_RISK'
  | 'WEAK_OOS_PERFORMANCE';

export interface ResearchWarningItem {
  readonly code: ResearchWarningCode;
  readonly severity: 'WARNING' | 'CRITICAL' | 'INFO';
  readonly title: string;
  readonly detail: string;
}

export interface StrategyComparisonRow {
  readonly strategy: StrategyVersion;
  readonly fullMetrics: PerformanceMetrics;
  readonly inSampleMetrics: PerformanceMetrics;
  readonly outOfSampleMetrics: PerformanceMetrics;
  readonly walkForwardFolds: ReadonlyArray<WalkForwardFoldResult>;
  readonly walkForwardAvgOosExpectancyR: number | null;
  readonly oosRetentionPct: number | null;
  readonly overfittingRisk: 'LOW' | 'MODERATE' | 'HIGH' | 'INSUFFICIENT_SAMPLE';
  readonly overfittingNote: string;
  readonly isMinimumSampleMet: boolean;
  readonly isOosMinimumMet: boolean;
  readonly deltaVsBaseline: BaselineComparisonDelta | null;
  readonly researchVerdict: StrategyVersionResearchVerdict;
  readonly diagnosis: StrategyDiagnosisReport;
  readonly validationAudit: ValidationSuiteResult;
  readonly finalConclusion: FinalStrategyConclusion;
  readonly improvesOnV0: boolean;
  readonly improvementNote: string;
  readonly equityCurve: ReadonlyArray<EquityPoint>;
}

export interface StrategyComparisonReport {
  readonly generatedAtUtc: string;
  readonly environment: 'HYPOTHETICAL_BACKTEST';
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly baselineStrategyId: string | null;
  readonly commonWindowStartUtc: string | null;
  readonly commonWindowEndUtc: string | null;
  readonly requestedStartDateUtc: string | null;
  readonly requestedEndDateUtc: string | null;
  readonly requestedExceedsAvailable: boolean;
  readonly coverageWarning: string | null;
  readonly totalCommonBars: number;
  readonly incompleteBarsExcluded: number;
  readonly inSamplePct: number;
  readonly outOfSamplePct: number;
  readonly walkForwardFoldCount: number;
  readonly costProfile: ExecutionCostProfile;
  readonly provenance: DataProvenanceBundle;
  readonly rows: ReadonlyArray<StrategyComparisonRow>;
  readonly warnings: ReadonlyArray<ResearchWarningItem>;
  readonly overallFinalConclusion: FinalStrategyConclusion;
  readonly newsLimitationNote: string;
  readonly disclaimer: string;
}

export interface OptimizerCandidateResult {
  readonly candidateKey: string;
  readonly label: string;
  readonly parameterDeltaSummary: string;
  readonly comparisonRow: StrategyComparisonRow;
  readonly compositeScore: number;
  readonly qualityRank: number;
  readonly netReturnRank: number;
  readonly improvedOverV0: boolean;
  readonly improvementSummary: string;
}

export interface StrategyOptimizationReport {
  readonly generatedAtUtc: string;
  readonly symbol: string;
  readonly primaryTimeframe: TimeframeCode;
  readonly baseStrategyId: string;
  readonly baseStrategyVersion: string;
  readonly commonWindowStartUtc: string | null;
  readonly commonWindowEndUtc: string | null;
  readonly totalCommonBars: number;
  readonly incompleteBarsExcluded: number;
  readonly inSamplePct: number;
  readonly outOfSamplePct: number;
  readonly walkForwardFoldCount: number;
  readonly costProfile: ExecutionCostProfile;
  readonly baselineRow: StrategyComparisonRow;
  readonly candidates: ReadonlyArray<OptimizerCandidateResult>;
  readonly bestQualityCandidateKey: string | null;
  readonly highestNetReturnCandidateKey: string | null;
  readonly anyCandidatePassedGate: boolean;
  readonly summaryNote: string;
  readonly finalConclusion: FinalStrategyConclusion;
  readonly warnings: ReadonlyArray<ResearchWarningItem>;
}

export interface PaperSignalLogEntry {
  readonly id: string;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly strategyVersion: string;
  readonly timestamp: number;
  readonly timestampUtc: string;
  readonly decision: 'BUY' | 'SELL' | 'WAIT';
  readonly price: number;
  readonly allConditionsSatisfied?: boolean;
  readonly summary: string;
  readonly rejectionReasons: ReadonlyArray<string>;
}

export interface PaperTradingState {
  readonly enabledStrategyIds: ReadonlyArray<string>;
  readonly costProfile: ExecutionCostProfile;
  readonly startingEquity: number;
  readonly currentEquity: number;
  readonly openPositions: ReadonlyArray<StrategyTradeRecord>;
  readonly closedTrades: ReadonlyArray<StrategyTradeRecord>;
  readonly rejectedSignals: ReadonlyArray<RejectedOpportunityRecord>;
  readonly signalLog: ReadonlyArray<PaperSignalLogEntry>;
  readonly lastEvaluatedBarTsByStrategy: Readonly<Record<string, number>>;
  readonly lastUpdatedUtc: string | null;
}

export interface JournalScreenshot {
  readonly id: string;
  readonly name: string;
  readonly dataUrl: string;
  readonly addedAtUtc: string;
  readonly sizeKb: number;
}

export interface JournalEntry {
  readonly id: string;
  readonly createdAtUtc: string;
  readonly updatedAtUtc: string;
  readonly environment: ResultEnvironment;
  readonly strategyId: string | null;
  readonly strategyName: string;
  readonly strategyVersion: string;
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly decision: 'BUY' | 'SELL' | 'WAIT';
  readonly netR: number | null;
  readonly linkedTradeId: string | null;
  readonly title: string;
  readonly moduleNarrative: string;
  readonly observations: string;
  readonly lessonsLearned: string;
  readonly executionGrade: 'A' | 'B' | 'C' | 'REVIEW';
  readonly tags: ReadonlyArray<string>;
  readonly screenshots: ReadonlyArray<JournalScreenshot>;
}

export type StrategyGovernanceStage =
  | 'EXPERIMENTAL'
  | 'BACKTESTED'
  | 'VALIDATED'
  | 'APPROVED'
  | 'ACTIVE_DEPLOYED'
  | 'FAILED_RESEARCH_ONLY'
  | 'REJECTED';

export interface ActiveStrategyValidationSummary {
  readonly oosExpectancyR: number | null;
  readonly oosProfitFactor: number | null;
  readonly oosTradesCount: number | null;
  readonly maxDrawdownPct: number | null;
  readonly walkForwardPositiveFolds: number | null;
  readonly walkForwardTotalFolds: number | null;
  readonly paperClosedTrades: number | null;
  readonly paperExpectancyR: number | null;
}

export interface ActiveStrategyDeploymentRecord {
  readonly deploymentId: string;
  readonly strategyId: string;
  readonly strategyFamilyId: string;
  readonly strategyName: string;
  readonly strategyVersion: string;
  readonly rulesSnapshot: StrategyRulesConfig;
  readonly activatedAtUtc: string;
  readonly activatedBy:
    | 'SYSTEM_DEFAULT_CONTROL'
    | 'MANUAL_USER_CONFIRMATION'
    | 'MANUAL_ROLLBACK';
  readonly activationNote: string;
  readonly isDefaultV0Control: boolean;
  readonly validationPassed: boolean;
  readonly validationSummary: ActiveStrategyValidationSummary;
  readonly previousDeploymentId: string | null;
}

export interface ActiveStrategyHistoryEntry {
  readonly deployment: ActiveStrategyDeploymentRecord;
  readonly supersededAtUtc: string;
  readonly supersededByDeploymentId: string | null;
  readonly supersededByName: string | null;
  readonly supersededReason: string;
}

export interface StrategyLabBackupEnvelope {
  readonly schemaVersion: 1 | 2 | 3;
  readonly exportedAtUtc: string;
  readonly app: 'XAU4HR_STRATEGY_LAB';
  readonly strategies: ReadonlyArray<StrategyVersion>;
  readonly paperState: PaperTradingState;
  readonly journalEntries: ReadonlyArray<JournalEntry>;
  readonly defaultCostProfile: ExecutionCostProfile;
  readonly backtestArchive?: ReadonlyArray<ArchivedBacktestSnapshot>;
  readonly activeDeployment?: ActiveStrategyDeploymentRecord | null;
  readonly deploymentHistory?: ReadonlyArray<ActiveStrategyHistoryEntry>;
}

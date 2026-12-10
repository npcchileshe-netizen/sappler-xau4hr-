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
  readonly oldestBarUtc: string | null;
  readonly newestBarUtc: string | null;
  readonly fetchedAtUtc: string | null;
  readonly fetchedAtEpochMs: number | null;
  readonly ageMinutes: number | null;
  readonly isStale: boolean;
  readonly fromCache: boolean;
  readonly missingCandlesCount: number;
  readonly warning: string | null;
}

export interface DataProvenanceBundle {
  readonly symbol: string;
  readonly evaluatedAtUtc: string;
  readonly timeframes: Readonly<Partial<Record<TimeframeCode, TimeframeProvenance>>>;
  readonly overlappingStartUtc: string | null;
  readonly overlappingEndUtc: string | null;
  readonly overlappingPrimaryBars: number;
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
  readonly oldestUtc: string | null;
  readonly newestUtc: string | null;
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
  readonly expectancyR: number | null;
  readonly profitFactor: number | null;
  readonly maxDrawdownR: number;
  readonly maxDrawdownPct: number;
  readonly totalGrossR: number;
  readonly totalCostR: number;
  readonly totalNetR: number;
  readonly totalNetPnlUsd: number;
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
  readonly executedAtUtc: string;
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
  readonly equityCurve: ReadonlyArray<EquityPoint>;
}

export interface StrategyComparisonReport {
  readonly generatedAtUtc: string;
  readonly environment: 'HYPOTHETICAL_BACKTEST';
  readonly symbol: string;
  readonly commonWindowStartUtc: string | null;
  readonly commonWindowEndUtc: string | null;
  readonly totalCommonBars: number;
  readonly inSamplePct: number;
  readonly outOfSamplePct: number;
  readonly walkForwardFoldCount: number;
  readonly costProfile: ExecutionCostProfile;
  readonly provenance: DataProvenanceBundle;
  readonly rows: ReadonlyArray<StrategyComparisonRow>;
  readonly disclaimer: string;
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

export interface StrategyLabBackupEnvelope {
  readonly schemaVersion: 1 | 2;
  readonly exportedAtUtc: string;
  readonly app: 'XAU4HR_STRATEGY_LAB';
  readonly strategies: ReadonlyArray<StrategyVersion>;
  readonly paperState: PaperTradingState;
  readonly journalEntries: ReadonlyArray<JournalEntry>;
  readonly defaultCostProfile: ExecutionCostProfile;
  readonly backtestArchive?: ReadonlyArray<ArchivedBacktestSnapshot>;
}

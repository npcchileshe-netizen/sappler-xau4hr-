import { TIMEFRAME_SPECS, type CachedSeries, type CandleStick, type TimeframeCode } from '../../types/argon';
import {
  buildEquityCurve,
  computePerformanceMetrics,
  evaluateWaitEffectiveness,
} from './analytics';
import { REJECTION_CODE_PLAIN_ENGLISH } from './builderHelp';
import {
  buildCausalSeriesPrecompute,
  buildDataProvenanceBundle,
  classifyUtcSession,
  evaluateStrategyAtBar,
  extractCausalTimeframeFeaturesAt,
  filterClosedCandles,
  formatUtcIsoShort,
  getTimeframeMs,
  type CausalSeriesPrecompute,
  type CausalTimeframeFeatures,
} from './evaluator';
import {
  EXPERIMENT_001_STRATEGY_ID,
  HISTORICAL_NEWS_UNAVAILABLE_NOTE,
  HYPOTHETICAL_BACKTEST_DISCLAIMER,
} from './presets';
import {
  buildControlledOptimizerCandidates,
  buildFinalStrategyConclusion,
  buildOverallComparisonConclusion,
  buildStrategyOptimizationReport,
  diagnoseStrategyPerformance,
  evaluateMultiFactorValidation,
  resolveEffectivePromotionStatus,
} from './validationEngine';
import type {
  ArchivedBacktestSnapshot,
  BacktestCoverageCheck,
  BacktestDateRangeRequest,
  BacktestRunResult,
  BaselineComparisonDelta,
  DataProvenanceBundle,
  DataSufficiencyLevel,
  ExecutionCostProfile,
  OpportunityExpiryReason,
  OpportunityLifecycleRecord,
  OpportunityLifecycleStatus,
  OpportunityLifecycleSummary,
  PaperSignalLogEntry,
  PaperTradingState,
  PerformanceMetrics,
  RejectedOpportunityRecord,
  RejectionCodeBreakdownRow,
  ResearchVerdictDecision,
  ResearchWarningItem,
  StrategyComparisonReport,
  StrategyComparisonRow,
  StrategyEvaluationOutput,
  StrategyOptimizationReport,
  StrategyTradeRecord,
  StrategyVersion,
  StrategyVersionResearchVerdict,
  TimeframeCoverageItem,
  TradeExitReason,
  TradingSessionBucket,
  WalkForwardFoldResult,
} from './types';

export const OPPORTUNITY_MAX_BAR_WINDOW = 12;

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

function parseUtcDateBoundary(dateStr: string | null | undefined, endOfDay: boolean): number | null {
  if (!dateStr || !dateStr.trim()) return null;
  const trimmed = dateStr.trim();
  // Pure YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z';
    const ms = Date.parse(`${trimmed}${suffix}`);
    return Number.isFinite(ms) ? ms : null;
  }
  const normalized = trimmed.includes('T')
    ? trimmed.endsWith('Z')
      ? trimmed
      : `${trimmed}Z`
    : `${trimmed.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Standard XAU/USD (100 oz/lot) ECN cost and position sizing model.
 * Spread + 2x slippage + commission per lot are translated transparently into price & R friction.
 */
export function computeEcnSizingAndCost(params: {
  entryPrice: number;
  stopLoss: number;
  costProfile: ExecutionCostProfile;
  currentEquity: number;
}): {
  riskDistance: number;
  riskUsd: number;
  positionSizeLots: number;
  costImpactDollars: number;
  costImpactR: number;
} {
  const riskDistance = Math.max(0.25, Math.abs(params.entryPrice - params.stopLoss));
  const safeEquity = Math.max(100, params.currentEquity);
  const riskUsd = round2(safeEquity * (Math.max(0.1, params.costProfile.riskPerTradePct) / 100));
  // 1 standard XAU/USD lot = 100 oz -> $1 move = $100/lot
  const rawLots = riskUsd / (riskDistance * 100);
  const positionSizeLots = Math.max(0.01, round2(rawLots));
  // Commission per lot round-turn ($7/lot) expressed in $/oz = $7 / 100 = $0.07
  const commissionPerOz = Math.max(0, params.costProfile.commissionPerLotRoundTurn) / 100;
  const costImpactDollars =
    Math.max(0, params.costProfile.spreadDollars) +
    Math.max(0, params.costProfile.slippageDollarsPerSide) * 2 +
    commissionPerOz;
  const costImpactR = round3(costImpactDollars / riskDistance);

  return {
    riskDistance,
    riskUsd,
    positionSizeLots,
    costImpactDollars: round3(costImpactDollars),
    costImpactR,
  };
}

function resolveBarExit(
  trade: StrategyTradeRecord,
  bar: CandleStick,
  barIndex: number
): {
  exited: boolean;
  exitPrice: number;
  exitReason: TradeExitReason;
  exitDetail: string;
  intrabarAmbiguity: boolean;
  mfeR: number;
  maeR: number;
} {
  const riskDist = Math.max(0.25, Math.abs(trade.entryPrice - trade.stopLoss));
  let mfeR = trade.mfeR;
  let maeR = trade.maeR;

  if (trade.direction === 'BUY') {
    const barFav = (bar.high - trade.entryPrice) / riskDist;
    const barAdv = (trade.entryPrice - bar.low) / riskDist;
    if (barFav > mfeR) mfeR = round2(barFav);
    if (barAdv > maeR) maeR = round2(barAdv);

    const hitSl = bar.low <= trade.stopLoss;
    const hitTp = bar.high >= trade.takeProfit;
    if (hitSl && hitTp) {
      return {
        exited: true,
        exitPrice: trade.stopLoss,
        exitReason: 'STOP_LOSS_INTRABAR_CONSERVATIVE',
        exitDetail: `Both SL (${trade.stopLoss.toFixed(2)}) and TP (${trade.takeProfit.toFixed(2)}) touched inside bar #${barIndex}; resolved conservatively SL-first.`,
        intrabarAmbiguity: true,
        mfeR,
        maeR,
      };
    }
    if (hitSl) {
      return {
        exited: true,
        exitPrice: trade.stopLoss,
        exitReason: 'STOP_LOSS_HIT',
        exitDetail: `Low ${bar.low.toFixed(2)} breached structural stop loss ${trade.stopLoss.toFixed(2)}.`,
        intrabarAmbiguity: false,
        mfeR,
        maeR,
      };
    }
    if (hitTp) {
      return {
        exited: true,
        exitPrice: trade.takeProfit,
        exitReason: 'TAKE_PROFIT_HIT',
        exitDetail: `High ${bar.high.toFixed(2)} reached target ${trade.takeProfit.toFixed(2)} (+${trade.plannedRR.toFixed(2)}R gross).`,
        intrabarAmbiguity: false,
        mfeR,
        maeR,
      };
    }
  } else {
    const barFav = (trade.entryPrice - bar.low) / riskDist;
    const barAdv = (bar.high - trade.entryPrice) / riskDist;
    if (barFav > mfeR) mfeR = round2(barFav);
    if (barAdv > maeR) maeR = round2(barAdv);

    const hitSl = bar.high >= trade.stopLoss;
    const hitTp = bar.low <= trade.takeProfit;
    if (hitSl && hitTp) {
      return {
        exited: true,
        exitPrice: trade.stopLoss,
        exitReason: 'STOP_LOSS_INTRABAR_CONSERVATIVE',
        exitDetail: `Both SL (${trade.stopLoss.toFixed(2)}) and TP (${trade.takeProfit.toFixed(2)}) touched inside bar #${barIndex}; resolved conservatively SL-first.`,
        intrabarAmbiguity: true,
        mfeR,
        maeR,
      };
    }
    if (hitSl) {
      return {
        exited: true,
        exitPrice: trade.stopLoss,
        exitReason: 'STOP_LOSS_HIT',
        exitDetail: `High ${bar.high.toFixed(2)} breached structural stop loss ${trade.stopLoss.toFixed(2)}.`,
        intrabarAmbiguity: false,
        mfeR,
        maeR,
      };
    }
    if (hitTp) {
      return {
        exited: true,
        exitPrice: trade.takeProfit,
        exitReason: 'TAKE_PROFIT_HIT',
        exitDetail: `Low ${bar.low.toFixed(2)} reached target ${trade.takeProfit.toFixed(2)} (+${trade.plannedRR.toFixed(2)}R gross).`,
        intrabarAmbiguity: false,
        mfeR,
        maeR,
      };
    }
  }

  return {
    exited: false,
    exitPrice: bar.close,
    exitReason: 'END_OF_HISTORICAL_WINDOW',
    exitDetail: '',
    intrabarAmbiguity: false,
    mfeR,
    maeR,
  };
}

function finalizeClosedTrade(
  openTrade: StrategyTradeRecord,
  exitPrice: number,
  exitTimestamp: number,
  exitTimestampUtc: string,
  exitBarIndex: number,
  exitReason: TradeExitReason,
  exitDetail: string,
  intrabarAmbiguity: boolean,
  mfeR: number,
  maeR: number,
  contextCandles: ReadonlyArray<CandleStick>
): StrategyTradeRecord {
  const riskDist = Math.max(0.25, Math.abs(openTrade.entryPrice - openTrade.stopLoss));
  const rawPriceDiff =
    openTrade.direction === 'BUY'
      ? exitPrice - openTrade.entryPrice
      : openTrade.entryPrice - exitPrice;
  const grossR = round3(rawPriceDiff / riskDist);
  const netR = round3(grossR - openTrade.costImpactR);
  const netPnlUsd = round2(netR * openTrade.riskUsd);

  return {
    ...openTrade,
    status: 'CLOSED',
    exitTimestamp,
    exitTimestampUtc,
    exitPrice: round2(exitPrice),
    grossR,
    netR,
    netPnlUsd,
    mfeR,
    maeR,
    holdingBars: Math.max(1, exitBarIndex - openTrade.entryBarIndex),
    exitReason,
    exitDetail,
    intrabarAmbiguity,
    exitBarIndex,
    contextCandles,
  };
}

function buildPlainEnglishRejection(
  code: string | null,
  reasons: ReadonlyArray<string>,
  expiryReason: OpportunityExpiryReason | null
): string {
  const base =
    (code && REJECTION_CODE_PLAIN_ENGLISH[code]) ||
    reasons[0] ||
    'Required confirmation criteria were not satisfied.';
  if (expiryReason === 'BAR_WINDOW_EXPIRED') {
    return `${base} Setup expired after ${OPPORTUNITY_MAX_BAR_WINDOW} bars without confirmation.`;
  }
  if (expiryReason === 'LEVEL_BREAK_INVALIDATION') {
    return `${base} Setup expired after price broke its structural invalidation level.`;
  }
  if (expiryReason === 'DIRECTION_FLIP') {
    return `${base} Setup closed when higher-timeframe directional bias shifted.`;
  }
  return base;
}

interface PendingOpportunityTracker {
  id: string;
  direction: 'BUY' | 'SELL' | null;
  firstDetectedBarIndex: number;
  lastEvaluatedBarIndex: number;
  firstDetectedTimestamp: number;
  firstDetectedUtc: string;
  lastEvaluatedTimestamp: number;
  lastEvaluatedUtc: string;
  evaluationCount: number;
  anchorLevel: number | null;
  invalidationLevel: number | null;
  firstPrice: number;
  lastPrice: number;
  latestEval: StrategyEvaluationOutput;
}

function buildCoverageCheck(params: {
  strategy: StrategyVersion;
  seriesCache: Record<string, CachedSeries>;
  provenance: DataProvenanceBundle;
  primaryClosed: ReadonlyArray<CandleStick>;
  startIdx: number;
  endIdx: number;
  dateRange?: BacktestDateRangeRequest;
  closedTradesCount: number;
}): BacktestCoverageCheck {
  const requiredTfs: TimeframeCode[] = Array.from(
    new Set<TimeframeCode>(['H4', 'H1', params.strategy.primaryTimeframe, ...params.strategy.supportingTimeframes])
  );

  const reqStartMs = parseUtcDateBoundary(params.dateRange?.startDateUtc, false);
  const reqEndMs = parseUtcDateBoundary(params.dateRange?.endDateUtc, true);

  const timeframeCoverage: TimeframeCoverageItem[] = requiredTfs.map((tf) => {
    const provTf = params.provenance.timeframes[tf];
    const interval = TIMEFRAME_SPECS[tf]?.apiInterval ?? '15min';
    const rawArr = params.seriesCache[`${params.strategy.instrument}_${interval}`]?.candles ?? [];
    const closed = filterClosedCandles(rawArr);
    const oldest = closed[0];
    const newest = closed[closed.length - 1];
    const oldestMs = oldest?.timestamp ?? null;
    const newestMs = newest?.timestamp ?? null;
    const coversStart = reqStartMs === null || (oldestMs !== null && oldestMs <= reqStartMs + 24 * 3600_000);
    const coversEnd = reqEndMs === null || (newestMs !== null && newestMs >= reqEndMs - 24 * 3600_000);

    return {
      timeframe: tf,
      barCount: closed.length,
      incompleteBarsExcluded: provTf?.incompleteBarCount ?? Math.max(0, rawArr.length - closed.length),
      missingGapsCount: provTf?.missingCandlesCount ?? 0,
      gapSamples: provTf?.gapSamples ?? [],
      oldestUtc: oldest ? oldest.datetimeUtc ?? formatUtcIsoShort(oldest.timestamp) : null,
      newestUtc: newest ? newest.datetimeUtc ?? formatUtcIsoShort(newest.timestamp) : null,
      coverageDays: provTf?.coverageDays ?? 0,
      coversRequestedRange: closed.length > 0 && coversStart && coversEnd,
    };
  });

  const effectiveStartBar =
    params.primaryClosed.length > 0 && params.startIdx <= params.endIdx
      ? params.primaryClosed[params.startIdx]
      : null;
  const effectiveEndBar =
    params.primaryClosed.length > 0 && params.startIdx <= params.endIdx
      ? params.primaryClosed[params.endIdx]
      : null;

  let requestedExceedsAvailable = false;
  const warningParts: string[] = [];

  if (params.primaryClosed.length > 0) {
    const availStart = params.primaryClosed[0].timestamp;
    const availEnd = params.primaryClosed[params.primaryClosed.length - 1].timestamp;
    if (reqStartMs !== null && reqStartMs < availStart - 60_000) {
      requestedExceedsAvailable = true;
      warningParts.push(
        `Requested start (${params.dateRange?.startDateUtc}) predates earliest verified ${params.strategy.primaryTimeframe} bar (${formatUtcIsoShort(availStart).slice(0, 10)}); replay bounded strictly to available verified candles.`
      );
    }
    if (reqEndMs !== null && reqEndMs > availEnd + 24 * 3600_000) {
      requestedExceedsAvailable = true;
      warningParts.push(
        `Requested end (${params.dateRange?.endDateUtc}) extends beyond newest verified ${params.strategy.primaryTimeframe} bar (${formatUtcIsoShort(availEnd).slice(0, 10)}).`
      );
    }
  }

  for (const cov of timeframeCoverage) {
    if (cov.barCount === 0) {
      requestedExceedsAvailable = true;
      warningParts.push(`${cov.timeframe} has 0 cached bars; run Extended Historical Fetch to load verified Twelve Data history.`);
    } else if (cov.missingGapsCount > 0) {
      warningParts.push(`${cov.timeframe} has ${cov.missingGapsCount} non-weekend missing bar(s)${cov.gapSamples[0] ? ` (${cov.gapSamples[0]})` : ''}.`);
    }
  }

  // Sessions represented in the replayed window
  const sessionSet = new Set<TradingSessionBucket>();
  if (params.primaryClosed.length > 0 && params.startIdx <= params.endIdx) {
    for (let i = params.startIdx; i <= params.endIdx; i++) {
      sessionSet.add(classifyUtcSession(params.primaryClosed[i].timestamp));
    }
  }
  const sessionsRepresented = Array.from(sessionSet);

  let dataSufficiencyLevel: DataSufficiencyLevel = 'INSUFFICIENT';
  let dataSufficiencyMessage =
    '0 closed trades in this verified range. Expand historical coverage or run Rule Effectiveness before drawing conclusions.';
  if (params.closedTradesCount >= 50) {
    dataSufficiencyLevel = 'ROBUST';
    dataSufficiencyMessage = `${params.closedTradesCount} closed trades across ${sessionsRepresented.length} trading session(s) — meets the 50–100+ trade reliability target.`;
  } else if (params.closedTradesCount >= 30) {
    dataSufficiencyLevel = 'MODERATE';
    dataSufficiencyMessage = `${params.closedTradesCount} closed trades reached the 30-trade minimum threshold (note: 30 trades alone does not guarantee reliability — expand to 50–100+ trades & check OOS).`;
  } else if (params.closedTradesCount > 0) {
    dataSufficiencyLevel = 'INITIAL_SAMPLE';
    dataSufficiencyMessage = `Only ${params.closedTradesCount} closed trade(s) — below the 30-trade minimum research threshold (statistically unreliable).`;
  }

  return {
    requestedStartUtc: params.dateRange?.startDateUtc ?? null,
    requestedEndUtc: params.dateRange?.endDateUtc ?? null,
    effectiveStartUtc: effectiveStartBar
      ? effectiveStartBar.datetimeUtc ?? formatUtcIsoShort(effectiveStartBar.timestamp)
      : null,
    effectiveEndUtc: effectiveEndBar
      ? effectiveEndBar.datetimeUtc ?? formatUtcIsoShort(effectiveEndBar.timestamp)
      : null,
    requestedExceedsAvailable,
    truncationWarning: warningParts.length > 0 ? warningParts.join(' ') : null,
    timeframeCoverage,
    sessionsRepresented,
    sessionCount: sessionsRepresented.length,
    dataSufficiencyLevel,
    dataSufficiencyMessage,
  };
}

export function buildArchivedBacktestSnapshot(result: BacktestRunResult): ArchivedBacktestSnapshot {
  return {
    runId: result.runId,
    executedAtUtc: result.executedAtUtc,
    strategyId: result.strategy.id,
    strategyName: result.strategy.name,
    strategyVersion: result.strategy.version,
    symbol: result.strategy.instrument,
    primaryTimeframe: result.strategy.primaryTimeframe,
    barsReplayed: result.barsReplayed,
    dateRangeStartUtc: result.dateRangeStartUtc,
    dateRangeEndUtc: result.dateRangeEndUtc,
    costProfile: { ...result.costProfile },
    metrics: result.metrics,
    opportunitySummary: result.opportunitySummary,
    coverageCheck: result.coverageCheck,
    equityCurve: result.equityCurve,
    finalConclusion: result.finalConclusion,
    passedValidation: result.validationAudit?.passedValidation,
  };
}

export interface RunBacktestInput {
  readonly strategy: StrategyVersion;
  readonly seriesCache: Record<string, CachedSeries>;
  readonly costProfile: ExecutionCostProfile;
  readonly dateRange?: BacktestDateRangeRequest;
  readonly startIndexOverride?: number;
  readonly endIndexOverride?: number;
  readonly waitHorizonBars?: number;
  readonly precomputedCache?: Map<string, CausalSeriesPrecompute>;
  readonly skipDiagnostics?: boolean;
}

/**
 * Chronological Historical Replay & Backtesting Engine
 * - Strict zero look-ahead bias (evaluates only primaryClosed[0..i] and fully closed HTF bars)
 * - Explicit UTC date-range selection & per-timeframe coverage validation
 * - Deduplicated Opportunity Lifecycle tracking (unique ID per setup; expiry on direction flip,
 *   level break invalidation, or 12 elapsed bars)
 * - ECN friction model & conservative SL-first intrabar conflict resolution
 */
export function runHistoricalBacktest(input: RunBacktestInput): BacktestRunResult {
  const { strategy, seriesCache, costProfile } = input;
  const primaryInterval = TIMEFRAME_SPECS[strategy.primaryTimeframe]?.apiInterval ?? '15min';
  const primaryClosed = filterClosedCandles(
    seriesCache[`${strategy.instrument}_${primaryInterval}`]?.candles ?? []
  );
  const h4Closed = filterClosedCandles(seriesCache[`${strategy.instrument}_4h`]?.candles ?? []);
  const h1Closed = filterClosedCandles(seriesCache[`${strategy.instrument}_1h`]?.candles ?? []);

  const provenance = buildDataProvenanceBundle({
    symbol: strategy.instrument,
    primaryTimeframe: strategy.primaryTimeframe,
    requiredTimeframes: strategy.supportingTimeframes,
    seriesCache,
  });

  const executedAtUtc = new Date().toISOString();
  const runId = `bt_${strategy.id}_${Date.now().toString(36)}`;

  const emptySummary: OpportunityLifecycleSummary = {
    totalRawBarEvaluations: 0,
    uniqueOpportunitiesCount: 0,
    repeatedEvaluationsCollapsed: 0,
    approvedTradesCount: 0,
    completedTradesCount: 0,
    rejectedOpportunitiesCount: 0,
    expiredOpportunitiesCount: 0,
    byRejectionCode: [],
  };

  if (primaryClosed.length < 25) {
    const emptyCoverage = buildCoverageCheck({
      strategy,
      seriesCache,
      provenance,
      primaryClosed,
      startIdx: 0,
      endIdx: -1,
      dateRange: input.dateRange,
      closedTradesCount: 0,
    });
    const emptyMetrics = computePerformanceMetrics({
      trades: [],
      environment: 'HYPOTHETICAL_BACKTEST',
      costProfile,
      rejectedOpportunitiesCount: 0,
    });
    const emptyWait = evaluateWaitEffectiveness({
      rejectedOpportunities: [],
      primaryCandles: primaryClosed,
      horizonBars: input.waitHorizonBars ?? 16,
    });
    return {
      runId,
      environment: 'HYPOTHETICAL_BACKTEST',
      strategy,
      costProfile,
      provenance,
      coverageCheck: emptyCoverage,
      barsReplayed: 0,
      dateRangeStartUtc: provenance.overlappingStartUtc,
      dateRangeEndUtc: provenance.overlappingEndUtc,
      trades: [],
      rejectedOpportunities: [],
      opportunityLifecycle: [],
      opportunitySummary: emptySummary,
      equityCurve: [],
      metrics: emptyMetrics,
      waitAudit: emptyWait,
      executedAtUtc,
      newsLimitationNote: HISTORICAL_NEWS_UNAVAILABLE_NOTE,
      disclaimer: HYPOTHETICAL_BACKTEST_DISCLAIMER,
    };
  }

  const defaultWarmup = Math.min(35, Math.max(20, Math.floor(primaryClosed.length * 0.12)));

  let computedStartIdx = defaultWarmup;
  let computedEndIdx = primaryClosed.length - 1;

  if (input.startIndexOverride !== undefined) {
    computedStartIdx = Math.max(defaultWarmup, input.startIndexOverride);
  } else if (input.dateRange?.startDateUtc) {
    const reqStartMs = parseUtcDateBoundary(input.dateRange.startDateUtc, false);
    if (reqStartMs !== null) {
      const idx = primaryClosed.findIndex((c) => c.timestamp >= reqStartMs);
      if (idx >= 0) {
        computedStartIdx = Math.max(defaultWarmup, idx);
      } else {
        computedStartIdx = primaryClosed.length; // empty range
      }
    }
  }

  if (input.endIndexOverride !== undefined) {
    computedEndIdx = Math.min(primaryClosed.length - 1, input.endIndexOverride);
  } else if (input.dateRange?.endDateUtc) {
    const reqEndMs = parseUtcDateBoundary(input.dateRange.endDateUtc, true);
    if (reqEndMs !== null) {
      let lastValid = -1;
      for (let k = primaryClosed.length - 1; k >= 0; k--) {
        if (primaryClosed[k].timestamp <= reqEndMs) {
          lastValid = k;
          break;
        }
      }
      computedEndIdx = lastValid;
    }
  }

  const startIdx = computedStartIdx;
  const endIdx = computedEndIdx;

  if (startIdx > endIdx || startIdx >= primaryClosed.length || endIdx < 0) {
    const coverageCheck = buildCoverageCheck({
      strategy,
      seriesCache,
      provenance,
      primaryClosed,
      startIdx: 0,
      endIdx: -1,
      dateRange: input.dateRange,
      closedTradesCount: 0,
    });
    const emptyMetrics = computePerformanceMetrics({
      trades: [],
      environment: 'HYPOTHETICAL_BACKTEST',
      costProfile,
      rejectedOpportunitiesCount: 0,
    });
    const emptyWait = evaluateWaitEffectiveness({
      rejectedOpportunities: [],
      primaryCandles: primaryClosed,
      horizonBars: input.waitHorizonBars ?? 16,
    });
    return {
      runId,
      environment: 'HYPOTHETICAL_BACKTEST',
      strategy,
      costProfile,
      provenance,
      coverageCheck: {
        ...coverageCheck,
        requestedExceedsAvailable: true,
        truncationWarning:
          coverageCheck.truncationWarning ??
          'Selected UTC date range does not overlap any testable verified candles after warmup.',
      },
      barsReplayed: 0,
      dateRangeStartUtc: null,
      dateRangeEndUtc: null,
      trades: [],
      rejectedOpportunities: [],
      opportunityLifecycle: [],
      opportunitySummary: emptySummary,
      equityCurve: [],
      metrics: emptyMetrics,
      waitAudit: emptyWait,
      executedAtUtc,
      newsLimitationNote: HISTORICAL_NEWS_UNAVAILABLE_NOTE,
      disclaimer: HYPOTHETICAL_BACKTEST_DISCLAIMER,
    };
  }

  const trades: StrategyTradeRecord[] = [];
  const rejectedOpportunities: RejectedOpportunityRecord[] = [];
  const opportunityLifecycle: OpportunityLifecycleRecord[] = [];
  const opportunityIndexById = new Map<string, number>();

  let activeTrade: StrategyTradeRecord | null = null;
  let pendingOpp: PendingOpportunityTracker | null = null;
  let oppSequence = 0;
  let totalRawBarEvaluations = 0;
  let currentEquity = costProfile.accountEquity;
  let cooldownUntilIndex = -1;

  const nextOppId = () => {
    oppSequence += 1;
    return `opp_${strategy.version}_${String(oppSequence).padStart(4, '0')}`;
  };

  const finalizePendingOpportunity = (
    opp: PendingOpportunityTracker,
    expiryReason: OpportunityExpiryReason
  ) => {
    const status: OpportunityLifecycleStatus =
      expiryReason === 'BAR_WINDOW_EXPIRED' || expiryReason === 'LEVEL_BREAK_INVALIDATION'
        ? 'EXPIRED_OPPORTUNITY'
        : 'REJECTED_TRADE';

    const code = opp.latestEval.primaryRejectionCode ?? 'RULES_UNMET';
    const record: OpportunityLifecycleRecord = {
      id: opp.id,
      environment: 'HYPOTHETICAL_BACKTEST',
      strategyId: strategy.id,
      strategyVersion: strategy.version,
      symbol: strategy.instrument,
      primaryTimeframe: strategy.primaryTimeframe,
      direction: opp.direction,
      status,
      expiryReason,
      firstDetectedBarIndex: opp.firstDetectedBarIndex,
      lastEvaluatedBarIndex: opp.lastEvaluatedBarIndex,
      firstDetectedTimestamp: opp.firstDetectedTimestamp,
      firstDetectedUtc: opp.firstDetectedUtc,
      lastEvaluatedTimestamp: opp.lastEvaluatedTimestamp,
      lastEvaluatedUtc: opp.lastEvaluatedUtc,
      evaluationCount: opp.evaluationCount,
      repeatedEvaluationCount: Math.max(0, opp.evaluationCount - 1),
      anchorLevel: opp.anchorLevel,
      invalidationLevel: opp.invalidationLevel,
      firstPrice: opp.firstPrice,
      lastPrice: opp.lastPrice,
      plannedEntry: opp.latestEval.entryPrice,
      plannedStopLoss: opp.latestEval.stopLoss,
      plannedTakeProfit: opp.latestEval.takeProfit,
      plannedRR: opp.latestEval.plannedRR,
      primaryRejectionCode: code,
      plainEnglishReason: buildPlainEnglishRejection(
        code,
        opp.latestEval.rejectionReasons,
        expiryReason
      ),
      rejectionReasons: opp.latestEval.rejectionReasons,
      ruleChecklist: opp.latestEval.ruleChecklist,
      session: opp.latestEval.session,
      marketRegime: opp.latestEval.marketRegime,
      linkedTradeId: null,
      linkedTradeNetR: null,
      linkedTradeExitReason: null,
      narrativeSnapshot: opp.latestEval.narrativeSnapshot,
    };

    opportunityIndexById.set(record.id, opportunityLifecycle.length);
    opportunityLifecycle.push(record);

    // Emit ONE deduplicated rejected opportunity record per unique non-approved setup
    rejectedOpportunities.push({
      id: `rej_${opp.id}`,
      opportunityId: opp.id,
      environment: 'HYPOTHETICAL_BACKTEST',
      strategyId: strategy.id,
      strategyVersion: strategy.version,
      symbol: strategy.instrument,
      primaryTimeframe: strategy.primaryTimeframe,
      barIndex: opp.firstDetectedBarIndex,
      timestamp: opp.firstDetectedTimestamp,
      timestampUtc: opp.firstDetectedUtc,
      price: opp.firstPrice,
      candidateDirection: opp.direction,
      plannedEntry: opp.latestEval.entryPrice,
      plannedStopLoss: opp.latestEval.stopLoss,
      plannedTakeProfit: opp.latestEval.takeProfit,
      plannedRR: opp.latestEval.plannedRR,
      primaryRejectionCode: code,
      rejectionReasons: opp.latestEval.rejectionReasons,
      ruleChecklist: opp.latestEval.ruleChecklist,
      session: opp.latestEval.session,
      marketRegime: opp.latestEval.marketRegime,
      narrativeSnapshot: opp.latestEval.narrativeSnapshot,
    });
  };

  const markOpportunityCompleted = (closedTrade: StrategyTradeRecord) => {
    const oppId = closedTrade.opportunityId;
    if (!oppId) return;
    const idx = opportunityIndexById.get(oppId);
    if (idx === undefined) return;
    const existing = opportunityLifecycle[idx];
    opportunityLifecycle[idx] = {
      ...existing,
      status: 'COMPLETED_TRADE',
      linkedTradeId: closedTrade.id,
      linkedTradeNetR: closedTrade.netR,
      linkedTradeExitReason: closedTrade.exitReason,
      plainEnglishReason: `${closedTrade.direction} trade completed (${closedTrade.exitReason?.replace(/_/g, ' ') ?? 'CLOSED'}, ${closedTrade.netR !== null ? `${closedTrade.netR >= 0 ? '+' : ''}${closedTrade.netR.toFixed(2)}R` : '—'}).`,
    };
  };

  const primaryTfMs = getTimeframeMs(strategy.primaryTimeframe);
  const h4TfMs = getTimeframeMs('H4');
  const h1TfMs = getTimeframeMs('H1');
  const fastEma = strategy.rules.emaFastPeriod;
  const slowEma = strategy.rules.emaSlowPeriod;
  const preCache = input.precomputedCache;

  const getOrBuildPrecompute = (
    cacheId: string,
    bars: ReadonlyArray<CandleStick>,
    tf: TimeframeCode
  ): CausalSeriesPrecompute => {
    const cached = preCache?.get(cacheId);
    if (cached && cached.closedBars.length === bars.length) {
      return cached;
    }
    const built = buildCausalSeriesPrecompute(bars, tf, fastEma, slowEma);
    preCache?.set(cacheId, built);
    return built;
  };

  const primaryPre = getOrBuildPrecompute(
    `${strategy.instrument}_${primaryInterval}_${fastEma}_${slowEma}`,
    primaryClosed,
    strategy.primaryTimeframe
  );
  const h4Pre =
    h4Closed.length >= 15
      ? getOrBuildPrecompute(`${strategy.instrument}_4h_${fastEma}_${slowEma}`, h4Closed, 'H4')
      : null;
  const h1Pre =
    h1Closed.length >= 15
      ? getOrBuildPrecompute(`${strategy.instrument}_1h_${fastEma}_${slowEma}`, h1Closed, 'H1')
      : null;

  let h4Cursor = -1;
  let lastH4FeatCursor = -2;
  let cachedH4Feat: CausalTimeframeFeatures | null = null;

  let h1Cursor = -1;
  let lastH1FeatCursor = -2;
  let cachedH1Feat: CausalTimeframeFeatures | null = null;

  for (let i = startIdx; i <= endIdx; i++) {
    const bar = primaryClosed[i];
    const barUtc = bar.datetimeUtc ?? formatUtcIsoShort(bar.timestamp);

    // 1. Manage existing open position on bar i FIRST (strict chronological order)
    if (activeTrade !== null) {
      const openTrade: StrategyTradeRecord = activeTrade;
      const check = resolveBarExit(openTrade, bar, i);
      if (check.exited) {
        const ctxStart = Math.max(0, openTrade.entryBarIndex - 12);
        const ctxEnd = Math.min(primaryClosed.length, i + 5);
        const closedTrade = finalizeClosedTrade(
          openTrade,
          check.exitPrice,
          bar.timestamp,
          barUtc,
          i,
          check.exitReason,
          check.exitDetail,
          check.intrabarAmbiguity,
          check.mfeR,
          check.maeR,
          primaryClosed.slice(ctxStart, ctxEnd)
        );
        trades.push(closedTrade);
        markOpportunityCompleted(closedTrade);
        currentEquity = Math.max(100, currentEquity + (closedTrade.netPnlUsd ?? 0));
        activeTrade = null;
        cooldownUntilIndex = i + Math.max(0, strategy.rules.cooldownBarsAfterExit);
        continue;
      } else {
        activeTrade = {
          ...openTrade,
          mfeR: check.mfeR,
          maeR: check.maeR,
          holdingBars: Math.max(1, i - openTrade.entryBarIndex),
        };
        continue;
      }
    }

    if (i < cooldownUntilIndex) continue;

    // 2. Strictly causal evaluation using precomputed prefix features [0..i] & fully closed HTF bars
    const decisionCloseMs = bar.timestamp + primaryTfMs;
    while (h4Cursor + 1 < h4Closed.length && h4Closed[h4Cursor + 1].timestamp + h4TfMs <= decisionCloseMs) {
      h4Cursor++;
    }
    while (h1Cursor + 1 < h1Closed.length && h1Closed[h1Cursor + 1].timestamp + h1TfMs <= decisionCloseMs) {
      h1Cursor++;
    }
    if (h4Cursor !== lastH4FeatCursor) {
      cachedH4Feat =
        h4Pre && h4Cursor >= 14
          ? extractCausalTimeframeFeaturesAt(h4Pre, h4Cursor, 12)
          : null;
      lastH4FeatCursor = h4Cursor;
    }
    if (h1Cursor !== lastH1FeatCursor) {
      cachedH1Feat =
        h1Pre && h1Cursor >= 14
          ? extractCausalTimeframeFeaturesAt(h1Pre, h1Cursor, strategy.rules.liquidityLookbackBars)
          : null;
      lastH1FeatCursor = h1Cursor;
    }

    const primaryFeat = extractCausalTimeframeFeaturesAt(
      primaryPre,
      i,
      strategy.rules.liquidityLookbackBars
    );

    totalRawBarEvaluations += 1;
    const evaluation = evaluateStrategyAtBar({
      strategy,
      primaryCandles: i >= 1 ? [primaryClosed[i - 1], bar] : [bar],
      precomputedPrimaryFeat: primaryFeat,
      precomputedH4Feat: cachedH4Feat,
      precomputedH1Feat: cachedH1Feat,
      newsReplayMode: 'HISTORICAL_UNAVAILABLE',
      highImpactNewsActive: false, // Historical news timestamps are never fabricated
    });

    // 3. Check expiry rules on any currently tracked pending opportunity:
    //    (a) Direction flip, (b) Key level break / structural invalidation, or (c) 12 elapsed bars
    if (pendingOpp !== null) {
      const elapsedBars = i - pendingOpp.firstDetectedBarIndex;
      const directionFlipped = pendingOpp.direction !== evaluation.candidateDirection;
      const levelBroken =
        (pendingOpp.direction === 'BUY' &&
          pendingOpp.invalidationLevel !== null &&
          bar.low <= pendingOpp.invalidationLevel) ||
        (pendingOpp.direction === 'SELL' &&
          pendingOpp.invalidationLevel !== null &&
          bar.high >= pendingOpp.invalidationLevel);

      if (levelBroken) {
        finalizePendingOpportunity(pendingOpp, 'LEVEL_BREAK_INVALIDATION');
        pendingOpp = null;
      } else if (directionFlipped) {
        finalizePendingOpportunity(pendingOpp, 'DIRECTION_FLIP');
        pendingOpp = null;
      } else if (elapsedBars >= OPPORTUNITY_MAX_BAR_WINDOW) {
        finalizePendingOpportunity(pendingOpp, 'BAR_WINDOW_EXPIRED');
        pendingOpp = null;
      }
    }

    if (
      (evaluation.decision === 'BUY' || evaluation.decision === 'SELL') &&
      evaluation.entryPrice !== null &&
      evaluation.stopLoss !== null &&
      evaluation.takeProfit !== null &&
      evaluation.plannedRR !== null
    ) {
      // Do not open a brand new trade on the very last bar with zero forward bars to resolve
      if (i === endIdx) continue;

      const sizing = computeEcnSizingAndCost({
        entryPrice: evaluation.entryPrice,
        stopLoss: evaluation.stopLoss,
        costProfile,
        currentEquity,
      });

      const oppId = pendingOpp && pendingOpp.direction === evaluation.decision ? pendingOpp.id : nextOppId();
      const firstBarIdx = pendingOpp && pendingOpp.direction === evaluation.decision ? pendingOpp.firstDetectedBarIndex : i;
      const firstTs = pendingOpp && pendingOpp.direction === evaluation.decision ? pendingOpp.firstDetectedTimestamp : bar.timestamp;
      const firstUtc = pendingOpp && pendingOpp.direction === evaluation.decision ? pendingOpp.firstDetectedUtc : barUtc;
      const firstPrice = pendingOpp && pendingOpp.direction === evaluation.decision ? pendingOpp.firstPrice : bar.close;
      const evalCount = pendingOpp && pendingOpp.direction === evaluation.decision ? pendingOpp.evaluationCount + 1 : 1;

      if (pendingOpp && pendingOpp.direction !== evaluation.decision) {
        finalizePendingOpportunity(pendingOpp, 'DIRECTION_FLIP');
      }
      pendingOpp = null;

      const tradeId = `tr_${strategy.version}_${i}_${bar.timestamp}`;

      activeTrade = {
        id: tradeId,
        opportunityId: oppId,
        environment: 'HYPOTHETICAL_BACKTEST',
        strategyId: strategy.id,
        strategyName: strategy.name,
        strategyVersion: strategy.version,
        symbol: strategy.instrument,
        primaryTimeframe: strategy.primaryTimeframe,
        direction: evaluation.decision,
        status: 'OPEN',
        signalTimestamp: bar.timestamp,
        signalTimestampUtc: barUtc,
        entryTimestamp: bar.timestamp,
        entryTimestampUtc: barUtc,
        entryPrice: evaluation.entryPrice,
        stopLoss: evaluation.stopLoss,
        takeProfit: evaluation.takeProfit,
        plannedRR: evaluation.plannedRR,
        positionSizeLots: sizing.positionSizeLots,
        riskUsd: sizing.riskUsd,
        exitTimestamp: null,
        exitTimestampUtc: null,
        exitPrice: null,
        grossR: null,
        costImpactR: sizing.costImpactR,
        netR: null,
        netPnlUsd: null,
        mfeR: 0,
        maeR: 0,
        holdingBars: 0,
        session: evaluation.session,
        marketRegime: evaluation.marketRegime,
        entryReason: evaluation.entryReason,
        exitReason: null,
        exitDetail: null,
        intrabarAmbiguity: false,
        allConditionsSatisfied: evaluation.allConditionsSatisfied,
        ruleChecklist: evaluation.ruleChecklist,
        narrativeSnapshot: evaluation.narrativeSnapshot,
        entryBarIndex: i,
        exitBarIndex: null,
        contextCandles: primaryClosed.slice(Math.max(0, i - 12), Math.min(primaryClosed.length, i + 12)),
      };

      const approvedRecord: OpportunityLifecycleRecord = {
        id: oppId,
        environment: 'HYPOTHETICAL_BACKTEST',
        strategyId: strategy.id,
        strategyVersion: strategy.version,
        symbol: strategy.instrument,
        primaryTimeframe: strategy.primaryTimeframe,
        direction: evaluation.decision,
        status: 'APPROVED_TRADE',
        expiryReason: 'CONVERTED_TO_TRADE',
        firstDetectedBarIndex: firstBarIdx,
        lastEvaluatedBarIndex: i,
        firstDetectedTimestamp: firstTs,
        firstDetectedUtc: firstUtc,
        lastEvaluatedTimestamp: bar.timestamp,
        lastEvaluatedUtc: barUtc,
        evaluationCount: evalCount,
        repeatedEvaluationCount: Math.max(0, evalCount - 1),
        anchorLevel: evaluation.anchorLevel,
        invalidationLevel: evaluation.stopLoss,
        firstPrice,
        lastPrice: bar.close,
        plannedEntry: evaluation.entryPrice,
        plannedStopLoss: evaluation.stopLoss,
        plannedTakeProfit: evaluation.takeProfit,
        plannedRR: evaluation.plannedRR,
        primaryRejectionCode: null,
        plainEnglishReason: `All required conditions satisfied. Approved ${evaluation.decision} at ${evaluation.entryPrice.toFixed(2)} (SL ${evaluation.stopLoss.toFixed(2)}, TP ${evaluation.takeProfit.toFixed(2)}, 1:${evaluation.plannedRR.toFixed(2)}).`,
        rejectionReasons: [],
        ruleChecklist: evaluation.ruleChecklist,
        session: evaluation.session,
        marketRegime: evaluation.marketRegime,
        linkedTradeId: tradeId,
        linkedTradeNetR: null,
        linkedTradeExitReason: null,
        narrativeSnapshot: evaluation.narrativeSnapshot,
      };
      opportunityIndexById.set(approvedRecord.id, opportunityLifecycle.length);
      opportunityLifecycle.push(approvedRecord);
    } else {
      // Track or deduplicate pending rejected opportunity
      if (pendingOpp !== null) {
        pendingOpp.lastEvaluatedBarIndex = i;
        pendingOpp.lastEvaluatedTimestamp = bar.timestamp;
        pendingOpp.lastEvaluatedUtc = barUtc;
        pendingOpp.lastPrice = bar.close;
        pendingOpp.evaluationCount += 1;
        pendingOpp.latestEval = evaluation;
      } else {
        const invLevel =
          evaluation.stopLoss ??
          (evaluation.candidateDirection === 'BUY'
            ? round2(bar.low - evaluation.atrUsed * 1.2)
            : evaluation.candidateDirection === 'SELL'
              ? round2(bar.high + evaluation.atrUsed * 1.2)
              : null);
        pendingOpp = {
          id: nextOppId(),
          direction: evaluation.candidateDirection,
          firstDetectedBarIndex: i,
          lastEvaluatedBarIndex: i,
          firstDetectedTimestamp: bar.timestamp,
          firstDetectedUtc: barUtc,
          lastEvaluatedTimestamp: bar.timestamp,
          lastEvaluatedUtc: barUtc,
          evaluationCount: 1,
          anchorLevel: evaluation.anchorLevel,
          invalidationLevel: invLevel,
          firstPrice: bar.close,
          lastPrice: bar.close,
          latestEval: evaluation,
        };
      }
    }
  }

  // Finalize any trailing pending opportunity cleanly at end of historical window
  if (pendingOpp !== null) {
    finalizePendingOpportunity(pendingOpp, 'END_OF_WINDOW');
    pendingOpp = null;
  }

  // Close any open position cleanly at end of historical window with transparent label
  if (activeTrade) {
    const finalBar = primaryClosed[endIdx];
    const finalUtc = finalBar.datetimeUtc ?? formatUtcIsoShort(finalBar.timestamp);
    const ctxStart = Math.max(0, activeTrade.entryBarIndex - 12);
    const closedAtEnd = finalizeClosedTrade(
      activeTrade,
      finalBar.close,
      finalBar.timestamp,
      finalUtc,
      endIdx,
      'END_OF_HISTORICAL_WINDOW',
      `Marked to market at final historical bar close (${finalBar.close.toFixed(2)}).`,
      false,
      activeTrade.mfeR,
      activeTrade.maeR,
      primaryClosed.slice(ctxStart, endIdx + 1)
    );
    trades.push(closedAtEnd);
    markOpportunityCompleted(closedAtEnd);
  }

  const windowStartBar = primaryClosed[startIdx];
  const windowEndBar = primaryClosed[endIdx];
  const windowDurationMs = Math.max(0, windowEndBar.timestamp - windowStartBar.timestamp);

  // Build Deduplicated Opportunity Summary
  const rejectedCount = opportunityLifecycle.filter((o) => o.status === 'REJECTED_TRADE').length;
  const expiredCount = opportunityLifecycle.filter((o) => o.status === 'EXPIRED_OPPORTUNITY').length;
  const completedCount = opportunityLifecycle.filter((o) => o.status === 'COMPLETED_TRADE').length;
  const approvedCount =
    opportunityLifecycle.filter((o) => o.status === 'APPROVED_TRADE').length + completedCount;
  const repeatedCollapsed = opportunityLifecycle.reduce(
    (acc, o) => acc + o.repeatedEvaluationCount,
    0
  );

  const nonApproved = opportunityLifecycle.filter(
    (o) => o.status === 'REJECTED_TRADE' || o.status === 'EXPIRED_OPPORTUNITY'
  );
  const codeCounts = new Map<string, number>();
  for (const opp of nonApproved) {
    const code = opp.primaryRejectionCode ?? 'RULES_UNMET';
    codeCounts.set(code, (codeCounts.get(code) ?? 0) + 1);
  }
  const byRejectionCode: RejectionCodeBreakdownRow[] = Array.from(codeCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([code, count]) => ({
      code,
      label: REJECTION_CODE_PLAIN_ENGLISH[code] ?? code.replace(/_/g, ' '),
      count,
      pctOfRejected: nonApproved.length > 0 ? round2((count / nonApproved.length) * 100) : 0,
    }));

  const opportunitySummary: OpportunityLifecycleSummary = {
    totalRawBarEvaluations,
    uniqueOpportunitiesCount: opportunityLifecycle.length,
    repeatedEvaluationsCollapsed: repeatedCollapsed,
    approvedTradesCount: approvedCount,
    completedTradesCount: completedCount,
    rejectedOpportunitiesCount: rejectedCount,
    expiredOpportunitiesCount: expiredCount,
    byRejectionCode,
  };

  const equityCurve = buildEquityCurve(trades, costProfile.accountEquity);
  const metrics = computePerformanceMetrics({
    trades,
    environment: 'HYPOTHETICAL_BACKTEST',
    costProfile,
    windowDurationMs,
    rejectedOpportunitiesCount: rejectedCount + expiredCount,
  });
  const waitAudit = evaluateWaitEffectiveness({
    rejectedOpportunities,
    primaryCandles: primaryClosed,
    horizonBars: input.waitHorizonBars ?? 16,
  });

  const coverageCheck = buildCoverageCheck({
    strategy,
    seriesCache,
    provenance,
    primaryClosed,
    startIdx,
    endIdx,
    dateRange: input.dateRange,
    closedTradesCount: metrics.totalClosedTrades,
  });

  const barsReplayed = Math.max(0, endIdx - startIdx + 1);
  let diagnosis = undefined;
  let validationAudit = undefined;
  let finalConclusion = undefined;
  if (!input.skipDiagnostics) {
    diagnosis = diagnoseStrategyPerformance({
      strategy,
      trades,
      metrics,
      rejectedOpportunities,
      environment: 'HYPOTHETICAL_BACKTEST',
    });
    validationAudit = evaluateMultiFactorValidation({
      strategy,
      fullMetrics: metrics,
      inSampleMetrics: metrics,
      outOfSampleMetrics: metrics,
      walkForwardFolds: [],
      walkForwardAvgOosExpectancyR: null,
      oosRetentionPct: null,
      overfittingRisk: 'INSUFFICIENT_SAMPLE',
      diagnosis,
      hasSeparateIsOosSplit: false,
    });
    const effStatus = resolveEffectivePromotionStatus(strategy);
    finalConclusion = buildFinalStrategyConclusion({
      strategy,
      fullMetrics: metrics,
      outOfSampleMetrics: null,
      inSampleMetrics: null,
      diagnosis,
      validationAudit,
      promotionStatus: effStatus,
    });
  }

  return {
    runId,
    environment: 'HYPOTHETICAL_BACKTEST',
    strategy,
    costProfile,
    provenance,
    coverageCheck,
    barsReplayed,
    dateRangeStartUtc: windowStartBar.datetimeUtc ?? formatUtcIsoShort(windowStartBar.timestamp),
    dateRangeEndUtc: windowEndBar.datetimeUtc ?? formatUtcIsoShort(windowEndBar.timestamp),
    trades,
    rejectedOpportunities,
    opportunityLifecycle,
    opportunitySummary,
    equityCurve,
    metrics,
    waitAudit,
    diagnosis,
    validationAudit,
    finalConclusion,
    executedAtUtc,
    newsLimitationNote: HISTORICAL_NEWS_UNAVAILABLE_NOTE,
    disclaimer: HYPOTHETICAL_BACKTEST_DISCLAIMER,
  };
}

function buildResearchVerdictForRow(params: {
  rowStrategy: StrategyVersion;
  isBaseline: boolean;
  fullMetrics: PerformanceMetrics;
  inSampleMetrics: PerformanceMetrics;
  outOfSampleMetrics: PerformanceMetrics;
  walkForwardFolds: ReadonlyArray<WalkForwardFoldResult>;
  walkForwardAvgOosExpectancyR: number | null;
  overfittingRisk: 'LOW' | 'MODERATE' | 'HIGH' | 'INSUFFICIENT_SAMPLE';
  deltaVsBaseline: BaselineComparisonDelta | null;
  isMinimumSampleMet: boolean;
  isOosMinimumMet: boolean;
  baselineFullMetrics: PerformanceMetrics | null;
  baselineOosMetrics: PerformanceMetrics | null;
}): StrategyVersionResearchVerdict {
  const {
    rowStrategy,
    isBaseline,
    fullMetrics,
    outOfSampleMetrics,
    walkForwardFolds,
    walkForwardAvgOosExpectancyR,
    overfittingRisk,
    deltaVsBaseline,
    isMinimumSampleMet,
    isOosMinimumMet,
    baselineFullMetrics,
    baselineOosMetrics,
  } = params;

  const fullExp = fullMetrics.expectancyR;
  const oosExp = outOfSampleMetrics.expectancyR;
  const oosTrades = outOfSampleMetrics.totalClosedTrades;
  const wrStr = fullMetrics.winRatePct !== null ? `${fullMetrics.winRatePct.toFixed(1)}%` : 'N/A';
  const pfStr = fullMetrics.profitFactor !== null ? fullMetrics.profitFactor.toFixed(2) : 'N/A';
  const oosExpStr = oosExp !== null ? `${oosExp >= 0 ? '+' : ''}${oosExp.toFixed(2)}R` : 'N/A';
  const fullExpStr = fullExp !== null ? `${fullExp >= 0 ? '+' : ''}${fullExp.toFixed(2)}R` : 'N/A';

  if (!isMinimumSampleMet) {
    return {
      keyFinding: `${rowStrategy.name} (${rowStrategy.version}) generated ${fullMetrics.totalClosedTrades} completed trade(s), below the 30-trade minimum research threshold.`,
      supportingEvidence: `${fullMetrics.totalClosedTrades} trade(s), Win Rate ${wrStr}, Net ${fullMetrics.totalNetR >= 0 ? '+' : ''}${fullMetrics.totalNetR.toFixed(2)}R, Expectancy ${fullExpStr}, OOS ${oosTrades} trade(s) (${oosExpStr}).`,
      mainRisk: 'Tiny historical sample makes win rate, profit factor, and expectancy statistically unstable; random clustering can invert real-world performance.',
      tradingImplication: 'Do not promote, tune, or change live decision rules from an underpowered sample.',
      nextAction: 'Load full paginated M15/H1/H4 history (or accumulate Paper Desk forward trades) until at least 30–50+ completed trades and >=30 OOS trades exist.',
      finalVerdict: 'INSUFFICIENT DATA',
    };
  }

  const deltaText = deltaVsBaseline
    ? ` vs Baseline: ${deltaVsBaseline.tradesDelta >= 0 ? '+' : ''}${deltaVsBaseline.tradesDelta} trades, ${deltaVsBaseline.netRDelta >= 0 ? '+' : ''}${deltaVsBaseline.netRDelta.toFixed(2)}R net, OOS delta ${deltaVsBaseline.oosExpectancyDeltaR !== null ? `${deltaVsBaseline.oosExpectancyDeltaR >= 0 ? '+' : ''}${deltaVsBaseline.oosExpectancyDeltaR.toFixed(2)}R` : 'N/A'}.`
    : '.';

  if (isBaseline) {
    const constructive = (fullExp ?? -1) > 0 && oosTrades >= 30 && (oosExp ?? -1) >= 0;
    return {
      keyFinding: constructive
        ? `Version 0 Baseline maintains positive edge across ${fullMetrics.totalClosedTrades} completed trades (Expectancy ${fullExpStr}, OOS ${oosExpStr}).`
        : `Version 0 Baseline reached ${fullMetrics.totalClosedTrades} trades but showed soft/negative net expectancy (${fullExpStr}, OOS ${oosExpStr}).`,
      supportingEvidence: `Win Rate ${wrStr}, Net ${fullMetrics.totalNetR >= 0 ? '+' : ''}${fullMetrics.totalNetR.toFixed(2)}R, PF ${pfStr}, Max DD ${fullMetrics.maxDrawdownR.toFixed(2)}R, OOS ${oosTrades} trade(s) (${oosExpStr}).`,
      mainRisk: fullMetrics.totalClosedTrades < 50
        ? 'Reaching 30+ trades meets the minimum research threshold but does not alone guarantee robustness across shifting macro/volatility regimes; historical macro news is also unverified.'
        : 'Edge remains regime-dependent and historical macro release spikes are excluded because historical news calendar data is unavailable.',
      tradingImplication: 'Preserve Version 0 Baseline unmodified as the production/control reference.',
      nextAction: constructive
        ? 'Retain Version 0 unchanged and monitor live Paper Desk forward expectancy against backtested ECN assumptions.'
        : 'Keep Version 0 intact while investigating whether regime or session filters improve OOS resilience before altering any rules.',
      finalVerdict: constructive ? 'RETAIN' : 'INVESTIGATE',
    };
  }

  const baseOosExp = baselineOosMetrics?.expectancyR ?? null;
  const baseFullExp = baselineFullMetrics?.expectancyR ?? null;
  const baseNetR = baselineFullMetrics?.totalNetR ?? 0;
  const baseMaxDd = baselineFullMetrics?.maxDrawdownR ?? Infinity;
  const basePf = baselineFullMetrics?.profitFactor ?? 0;
  const baseOosPf = baselineOosMetrics?.profitFactor ?? 0;

  const improvedOos = baseOosExp !== null ? (oosExp ?? -99) > baseOosExp + 0.02 : (oosExp ?? -99) > 0.02;
  const improvedFull = baseFullExp !== null ? (fullExp ?? -99) > baseFullExp : (fullExp ?? -99) > 0.02;

  const clearlyFailed =
    oosTrades >= 10 &&
    ((oosExp ?? -1) <= 0 || (fullExp ?? -1) <= 0 || (!improvedOos && fullMetrics.totalNetR <= baseNetR));

  // Require >= 30 OOS trades before any positive research recommendation (or >=10 OOS trades even to score failure cleanly)
  if (!clearlyFailed && (!isOosMinimumMet || oosTrades < 30)) {
    return {
      keyFinding: `${rowStrategy.name} cleared ${fullMetrics.totalClosedTrades} total trades, but Out-of-Sample has ${oosTrades} trade(s) (< 30 OOS minimum required before a positive recommendation).`,
      supportingEvidence: `Full Net ${fullMetrics.totalNetR >= 0 ? '+' : ''}${fullMetrics.totalNetR.toFixed(2)}R, PF ${pfStr}, OOS ${oosTrades} trade(s) (${oosExpStr})${deltaText}`,
      mainRisk: 'Fewer than 30 unseen Out-of-Sample trades leaves forward expectancy statistically unreliable and vulnerable to single-regime selection bias.',
      tradingImplication: 'Do NOT recommend or promote this variant until at least 30 Out-of-Sample trades confirm positive durability.',
      nextAction: 'Accumulate longer verified historical data or forward Paper Desk samples until OOS reaches >= 30 closed trades.',
      finalVerdict: 'INSUFFICIENT DATA',
    };
  }

  if (clearlyFailed || (oosExp ?? -1) <= 0 || (fullExp ?? -1) <= 0 || (!improvedOos && fullMetrics.totalNetR <= baseNetR)) {
    return {
      keyFinding: `Relaxing rule(s) in ${rowStrategy.name} failed to produce durable positive edge (Full ${fullExpStr}, OOS ${oosExpStr}).`,
      supportingEvidence: `${fullMetrics.totalClosedTrades} trades, WR ${wrStr}, Net ${fullMetrics.totalNetR >= 0 ? '+' : ''}${fullMetrics.totalNetR.toFixed(2)}R, PF ${pfStr}, Max DD ${fullMetrics.maxDrawdownR.toFixed(2)}R${deltaText}`,
      mainRisk:
        deltaVsBaseline && deltaVsBaseline.tradesDelta <= 0
          ? 'Rule change reduced qualifying setups without rescuing per-trade expectancy or Out-of-Sample stability (and historical macro releases remain untested).'
          : 'Extra trade frequency increases ECN spread/commission drag and drawdown exposure without compensating out-of-sample expectancy.',
      tradingImplication: 'Rule relaxation degraded signal quality or failed out-of-sample validation; original baseline filter appears protective.',
      nextAction: 'REJECT this relaxation for live/production promotion and preserve Version 0 Baseline unchanged.',
      finalVerdict: 'REJECT',
    };
  }

  const positiveWf = walkForwardAvgOosExpectancyR !== null && walkForwardAvgOosExpectancyR > 0;
  const allWfFoldsPositive =
    walkForwardFolds.length >= 3 &&
    walkForwardFolds.every((f) => f.testTrades > 0 && (f.testExpectancyR ?? -1) > 0);
  const ddContained =
    (baselineFullMetrics !== null
      ? fullMetrics.maxDrawdownR <= Math.max(baseMaxDd * 1.15, baseMaxDd + 1.5)
      : true) && fullMetrics.maxDrawdownPct <= 25;
  const noRiskAdjDeterioration =
    (fullMetrics.profitFactor ?? 0) >= Math.max(1.05, basePf) &&
    (outOfSampleMetrics.profitFactor ?? 0) >= Math.max(1.05, baseOosPf);

  const sessionMaxR = Math.max(0, ...fullMetrics.bySession.map((b) => b.totalNetR));
  const regimeMaxR = Math.max(0, ...fullMetrics.byRegime.map((b) => b.totalNetR));
  const dominatedSingleSession =
    fullMetrics.totalNetR > 0 && sessionMaxR / Math.max(0.01, fullMetrics.totalNetR) > 0.8;
  const dominatedSingleRegime =
    fullMetrics.totalNetR > 0 && regimeMaxR / Math.max(0.01, fullMetrics.totalNetR) > 0.85;
  const wellDiversified = !dominatedSingleSession && !dominatedSingleRegime;

  if (
    fullMetrics.totalClosedTrades >= 50 &&
    oosTrades >= 30 &&
    improvedOos &&
    improvedFull &&
    positiveWf &&
    allWfFoldsPositive &&
    overfittingRisk === 'LOW' &&
    ddContained &&
    noRiskAdjDeterioration &&
    wellDiversified
  ) {
    return {
      keyFinding: `${rowStrategy.name} improved full-sample (${fullExpStr}), unseen OOS (${oosExpStr} across ${oosTrades} OOS trades), and all 3 Walk-Forward folds without single-session dependence.`,
      supportingEvidence: `WR ${wrStr}, Net ${fullMetrics.totalNetR >= 0 ? '+' : ''}${fullMetrics.totalNetR.toFixed(2)}R, PF ${pfStr}, WF Avg OOS ${walkForwardAvgOosExpectancyR !== null ? `${walkForwardAvgOosExpectancyR >= 0 ? '+' : ''}${walkForwardAvgOosExpectancyR.toFixed(2)}R` : 'N/A'}, Max DD ${fullMetrics.maxDrawdownR.toFixed(2)}R${deltaText}`,
      mainRisk: 'Selecting a parameter variant after comparative backtesting carries selection/data-snooping bias; historical macro news risk was also untested.',
      tradingImplication: 'Warrants retention in Paper Desk forward evaluation alongside Version 0 — never auto-activate or overwrite Baseline based on backtest return alone.',
      nextAction: 'Retain Version 0 unmodified as primary control and run parallel Paper Desk forward tracking on this variant before any live rule decision.',
      finalVerdict: 'RETAIN',
    };
  }

  const failingStabilityGates: string[] = [];
  if (!allWfFoldsPositive) failingStabilityGates.push('mixed Walk-Forward folds');
  if (!ddContained) failingStabilityGates.push('drawdown above limit');
  if (!noRiskAdjDeterioration) failingStabilityGates.push('PF/risk-adjusted margin soft');
  if (!wellDiversified) failingStabilityGates.push('single-session or single-regime concentration');

  return {
    keyFinding: `${rowStrategy.name} reached positive OOS (${oosExpStr} across ${oosTrades} OOS trades) but requires further scrutiny (${failingStabilityGates.join(', ') || 'moderate overfit risk'}).`,
    supportingEvidence: `WR ${wrStr}, Net ${fullMetrics.totalNetR >= 0 ? '+' : ''}${fullMetrics.totalNetR.toFixed(2)}R, PF ${pfStr}, Overfit Risk ${overfittingRisk}${deltaText}`,
    mainRisk: `${failingStabilityGates.length > 0 ? `Failed full durability checks: ${failingStabilityGates.join('; ')}; ` : ''}macro release timing is also unavailable in replay.`,
    tradingImplication: 'Do NOT promote or change the active Version 0 strategy from positive OOS return alone.',
    nextAction: 'Investigate session/regime robustness and monitor forward trades on Paper Desk while keeping Version 0 unchanged.',
    finalVerdict: 'INVESTIGATE',
  };
}

/**
 * Strategy Comparison + Chronological In-Sample / Out-of-Sample + Multi-Fold Walk-Forward
 * Runs every selected strategy version over the exact same verified historical candles,
 * execution assumptions, and modeled ECN costs.
 */
export function runStrategyComparisonAndWalkForward(params: {
  strategies: ReadonlyArray<StrategyVersion>;
  seriesCache: Record<string, CachedSeries>;
  costProfile: ExecutionCostProfile;
  dateRange?: BacktestDateRangeRequest;
  baselineStrategyId?: string;
  inSamplePct?: number;
  walkForwardFoldCount?: number;
}): StrategyComparisonReport {
  const inSamplePct = Math.max(50, Math.min(85, params.inSamplePct ?? 70));
  const outOfSamplePct = 100 - inSamplePct;
  const walkForwardFoldCount = Math.max(2, Math.min(5, params.walkForwardFoldCount ?? 3));

  const primaryStrategy = params.strategies[0];
  const symbol = primaryStrategy?.instrument ?? 'XAU/USD';
  const primaryTf: TimeframeCode = primaryStrategy?.primaryTimeframe ?? 'M15';
  const primaryInterval = TIMEFRAME_SPECS[primaryTf]?.apiInterval ?? '15min';
  const primaryClosed = filterClosedCandles(
    params.seriesCache[`${symbol}_${primaryInterval}`]?.candles ?? []
  );

  const provenance = buildDataProvenanceBundle({
    symbol,
    primaryTimeframe: primaryTf,
    requiredTimeframes: ['H4', 'H1', primaryTf],
    seriesCache: params.seriesCache,
  });

  const incompleteBarsExcluded = Object.values(provenance.timeframes).reduce(
    (acc, item) => acc + (item?.incompleteBarCount ?? 0),
    0
  );

  const n = primaryClosed.length;
  const warmup = Math.min(35, Math.max(20, Math.floor(n * 0.12)));

  let commonStartIdx = warmup;
  let commonEndIdx = n - 1;
  let requestedExceedsAvailable = false;
  const coverageNotes: string[] = [];

  const reqStartMs = parseUtcDateBoundary(params.dateRange?.startDateUtc, false);
  const reqEndMs = parseUtcDateBoundary(params.dateRange?.endDateUtc, true);

  if (n > 0) {
    const availStart = primaryClosed[0].timestamp;
    const availEnd = primaryClosed[n - 1].timestamp;
    if (reqStartMs !== null) {
      if (reqStartMs < availStart - 60_000) {
        requestedExceedsAvailable = true;
        coverageNotes.push(
          `Requested start (${params.dateRange?.startDateUtc}) predates earliest verified ${primaryTf} bar (${formatUtcIsoShort(availStart).slice(0, 10)}); comparison bounded strictly to verified available candles.`
        );
      }
      const idx = primaryClosed.findIndex((c) => c.timestamp >= reqStartMs);
      commonStartIdx = idx >= 0 ? Math.max(warmup, idx) : n;
    }
    if (reqEndMs !== null) {
      if (reqEndMs > availEnd + 24 * 3600_000) {
        requestedExceedsAvailable = true;
        coverageNotes.push(
          `Requested end (${params.dateRange?.endDateUtc}) extends beyond newest verified ${primaryTf} bar (${formatUtcIsoShort(availEnd).slice(0, 10)}).`
        );
      }
      let lastValid = -1;
      for (let k = n - 1; k >= 0; k--) {
        if (primaryClosed[k].timestamp <= reqEndMs) {
          lastValid = k;
          break;
        }
      }
      commonEndIdx = lastValid;
    }
  } else {
    requestedExceedsAvailable = Boolean(reqStartMs || reqEndMs);
    coverageNotes.push(`No closed ${primaryTf} bars loaded in series cache.`);
  }

  const hasValidRange = n >= 25 && commonStartIdx <= commonEndIdx && commonStartIdx < n && commonEndIdx >= 0;
  const usableBars = hasValidRange ? commonEndIdx - commonStartIdx + 1 : 0;
  const splitIdx = commonStartIdx + Math.floor(usableBars * (inSamplePct / 100));

  const sharedPrecomputeCache = new Map<string, CausalSeriesPrecompute>();

  const baselineId =
    params.baselineStrategyId ??
    params.strategies.find((s) => s.id === EXPERIMENT_001_STRATEGY_ID)?.id ??
    params.strategies.find((s) => s.optimizationRole === 'BASELINE')?.id ??
    params.strategies[0]?.id ??
    null;

  const rawRows = params.strategies.map((strategy) => {
    const fullRun = hasValidRange
      ? runHistoricalBacktest({
          strategy,
          seriesCache: params.seriesCache,
          costProfile: params.costProfile,
          startIndexOverride: commonStartIdx,
          endIndexOverride: commonEndIdx,
          precomputedCache: sharedPrecomputeCache,
          skipDiagnostics: true,
        })
      : runHistoricalBacktest({
          strategy,
          seriesCache: params.seriesCache,
          costProfile: params.costProfile,
          dateRange: params.dateRange,
          precomputedCache: sharedPrecomputeCache,
          skipDiagnostics: true,
        });

    const isRun =
      hasValidRange && splitIdx > commonStartIdx + 8
        ? runHistoricalBacktest({
            strategy,
            seriesCache: params.seriesCache,
            costProfile: params.costProfile,
            startIndexOverride: commonStartIdx,
            endIndexOverride: splitIdx - 1,
            precomputedCache: sharedPrecomputeCache,
            skipDiagnostics: true,
          })
        : fullRun;

    const oosRun =
      hasValidRange && commonEndIdx - splitIdx + 1 > 8
        ? runHistoricalBacktest({
            strategy,
            seriesCache: params.seriesCache,
            costProfile: params.costProfile,
            startIndexOverride: splitIdx,
            endIndexOverride: commonEndIdx,
            precomputedCache: sharedPrecomputeCache,
            skipDiagnostics: true,
          })
        : runHistoricalBacktest({
            strategy,
            seriesCache: params.seriesCache,
            costProfile: params.costProfile,
            startIndexOverride: hasValidRange ? Math.max(commonStartIdx, commonEndIdx - 4) : 0,
            endIndexOverride: hasValidRange ? commonEndIdx : -1,
            precomputedCache: sharedPrecomputeCache,
            skipDiagnostics: true,
          });

    const walkForwardFolds: WalkForwardFoldResult[] = [];
    const blockSize = Math.floor(usableBars / (walkForwardFoldCount + 1));

    if (hasValidRange && blockSize >= 10) {
      for (let f = 0; f < walkForwardFoldCount; f++) {
        const trainStart = commonStartIdx;
        const trainEnd = commonStartIdx + blockSize * (f + 1) - 1;
        const testStart = trainEnd + 1;
        const testEnd =
          f === walkForwardFoldCount - 1
            ? commonEndIdx
            : Math.min(commonEndIdx, testStart + blockSize - 1);

        const trainRes = runHistoricalBacktest({
          strategy,
          seriesCache: params.seriesCache,
          costProfile: params.costProfile,
          startIndexOverride: trainStart,
          endIndexOverride: trainEnd,
          precomputedCache: sharedPrecomputeCache,
          skipDiagnostics: true,
        });
        const testRes = runHistoricalBacktest({
          strategy,
          seriesCache: params.seriesCache,
          costProfile: params.costProfile,
          startIndexOverride: testStart,
          endIndexOverride: testEnd,
          precomputedCache: sharedPrecomputeCache,
          skipDiagnostics: true,
        });

        walkForwardFolds.push({
          foldIndex: f + 1,
          trainStartUtc: trainRes.dateRangeStartUtc,
          trainEndUtc: trainRes.dateRangeEndUtc,
          testStartUtc: testRes.dateRangeStartUtc,
          testEndUtc: testRes.dateRangeEndUtc,
          trainTrades: trainRes.metrics.totalClosedTrades,
          trainExpectancyR: trainRes.metrics.expectancyR,
          trainNetR: trainRes.metrics.totalNetR,
          testTrades: testRes.metrics.totalClosedTrades,
          testExpectancyR: testRes.metrics.expectancyR,
          testNetR: testRes.metrics.totalNetR,
          testWinRatePct: testRes.metrics.winRatePct,
        });
      }
    }

    const foldsWithTrades = walkForwardFolds.filter((f) => f.testExpectancyR !== null);
    const walkForwardAvgOosExpectancyR =
      foldsWithTrades.length > 0
        ? round3(
            foldsWithTrades.reduce((acc, f) => acc + (f.testExpectancyR ?? 0), 0) /
              foldsWithTrades.length
          )
        : null;

    const isExp = isRun.metrics.expectancyR;
    const oosExp = oosRun.metrics.expectancyR;
    let oosRetentionPct: number | null = null;
    if (isExp !== null && oosExp !== null && Math.abs(isExp) > 0.02) {
      oosRetentionPct = round2((oosExp / isExp) * 100);
    }

    let overfittingRisk: StrategyComparisonRow['overfittingRisk'] = 'INSUFFICIENT_SAMPLE';
    let overfittingNote =
      'Too few in-sample or out-of-sample trades to score overfitting risk reliably. Load extended verified history before drawing conclusions.';

    if (isRun.metrics.totalClosedTrades >= 5 && oosRun.metrics.totalClosedTrades >= 3) {
      if (isExp !== null && oosExp !== null) {
        if (isExp > 0.1 && oosExp < -0.1) {
          overfittingRisk = 'HIGH';
          overfittingNote = `Positive In-Sample expectancy (${isExp.toFixed(2)}R) flipped negative Out-of-Sample (${oosExp.toFixed(2)}R) — strong sign of regime dependence or curve-fitting.`;
        } else if (oosExp >= 0 && (oosRetentionPct === null || oosRetentionPct >= 60)) {
          overfittingRisk = 'LOW';
          overfittingNote = `Out-of-Sample expectancy (${oosExp.toFixed(2)}R) remained constructive relative to In-Sample (${isExp.toFixed(2)}R). Continue forward paper validation.`;
        } else {
          overfittingRisk = 'MODERATE';
          overfittingNote = `Out-of-Sample expectancy (${oosExp.toFixed(2)}R) softened compared to In-Sample (${isExp.toFixed(2)}R); validate across more sessions before trusting edge.`;
        }
      }
    }

    return {
      strategy,
      fullTrades: fullRun.trades,
      fullRejected: fullRun.rejectedOpportunities,
      fullMetrics: fullRun.metrics,
      inSampleMetrics: isRun.metrics,
      outOfSampleMetrics: oosRun.metrics,
      walkForwardFolds,
      walkForwardAvgOosExpectancyR,
      oosRetentionPct,
      overfittingRisk,
      overfittingNote,
      equityCurve: fullRun.equityCurve,
    };
  });

  const baselineRow = rawRows.find((r) => r.strategy.id === baselineId) ?? null;

  const rows: StrategyComparisonRow[] = rawRows.map((row) => {
    const isBaseline = row.strategy.id === baselineId;
    const isMinimumSampleMet = row.fullMetrics.totalClosedTrades >= 30;
    const isOosMinimumMet = row.outOfSampleMetrics.totalClosedTrades >= 30;

    let deltaVsBaseline: BaselineComparisonDelta | null = null;
    if (baselineRow && !isBaseline) {
      const bf = baselineRow.fullMetrics;
      const cf = row.fullMetrics;
      const bo = baselineRow.outOfSampleMetrics;
      const co = row.outOfSampleMetrics;
      deltaVsBaseline = {
        baselineStrategyId: baselineRow.strategy.id,
        baselineVersion: baselineRow.strategy.version,
        tradesDelta: cf.totalClosedTrades - bf.totalClosedTrades,
        winRateDeltaPct:
          cf.winRatePct !== null && bf.winRatePct !== null
            ? round2(cf.winRatePct - bf.winRatePct)
            : null,
        netRDelta: round2(cf.totalNetR - bf.totalNetR),
        netReturnDeltaPct: round2(cf.netReturnPct - bf.netReturnPct),
        expectancyDeltaR:
          cf.expectancyR !== null && bf.expectancyR !== null
            ? round3(cf.expectancyR - bf.expectancyR)
            : null,
        profitFactorDelta:
          cf.profitFactor !== null && bf.profitFactor !== null
            ? round2(cf.profitFactor - bf.profitFactor)
            : null,
        maxDrawdownDeltaR: round2(cf.maxDrawdownR - bf.maxDrawdownR),
        oosExpectancyDeltaR:
          co.expectancyR !== null && bo.expectancyR !== null
            ? round3(co.expectancyR - bo.expectancyR)
            : null,
      };
    }

    const researchVerdict = buildResearchVerdictForRow({
      rowStrategy: row.strategy,
      isBaseline,
      fullMetrics: row.fullMetrics,
      inSampleMetrics: row.inSampleMetrics,
      outOfSampleMetrics: row.outOfSampleMetrics,
      walkForwardFolds: row.walkForwardFolds,
      walkForwardAvgOosExpectancyR: row.walkForwardAvgOosExpectancyR,
      overfittingRisk: row.overfittingRisk,
      deltaVsBaseline,
      isMinimumSampleMet,
      isOosMinimumMet,
      baselineFullMetrics: baselineRow?.fullMetrics ?? null,
      baselineOosMetrics: baselineRow?.outOfSampleMetrics ?? null,
    });

    const diagnosis = diagnoseStrategyPerformance({
      strategy: row.strategy,
      trades: row.fullTrades,
      metrics: row.fullMetrics,
      baselineMetrics: isBaseline ? null : baselineRow?.fullMetrics ?? null,
      rejectedOpportunities: row.fullRejected,
      environment: 'HYPOTHETICAL_BACKTEST',
    });

    const validationAudit = evaluateMultiFactorValidation({
      strategy: row.strategy,
      fullMetrics: row.fullMetrics,
      inSampleMetrics: row.inSampleMetrics,
      outOfSampleMetrics: row.outOfSampleMetrics,
      walkForwardFolds: row.walkForwardFolds,
      walkForwardAvgOosExpectancyR: row.walkForwardAvgOosExpectancyR,
      oosRetentionPct: row.oosRetentionPct,
      overfittingRisk: row.overfittingRisk,
      diagnosis,
      hasSeparateIsOosSplit: hasValidRange && splitIdx > commonStartIdx + 8 && commonEndIdx - splitIdx + 1 > 8,
    });

    const baseStatus = resolveEffectivePromotionStatus(row.strategy);
    const derivedPromotionStatus = isBaseline
      ? baseStatus
      : baseStatus === 'REJECTED'
        ? 'REJECTED'
        : baseStatus === 'PAPER_TRADING' || baseStatus === 'LIVE_ELIGIBLE'
          ? validationAudit.passedValidation
            ? baseStatus
            : validationAudit.recommendedGateStatus
          : validationAudit.recommendedGateStatus;

    const finalConclusion = buildFinalStrategyConclusion({
      strategy: row.strategy,
      fullMetrics: row.fullMetrics,
      inSampleMetrics: row.inSampleMetrics,
      outOfSampleMetrics: row.outOfSampleMetrics,
      diagnosis,
      validationAudit,
      promotionStatus: derivedPromotionStatus,
      baselineStrategyId: baselineId,
    });

    const candidatePositive =
      (row.fullMetrics.expectancyR ?? -1) > 0 &&
      (row.fullMetrics.profitFactor ?? 0) >= 1.0 &&
      (row.outOfSampleMetrics.expectancyR ?? -1) > 0 &&
      (row.outOfSampleMetrics.profitFactor ?? 0) >= 1.0;
    const beatsV0Exp =
      (deltaVsBaseline?.expectancyDeltaR ?? -1) > 0 &&
      (deltaVsBaseline?.oosExpectancyDeltaR ?? -1) > 0;
    const improvesOnV0 =
      !isBaseline && candidatePositive && beatsV0Exp && validationAudit.passedValidation;

    let improvementNote = 'Baseline control reference (Version 0).';
    if (!isBaseline) {
      if (improvesOnV0) {
        improvementNote = `Genuine improvement over V0 (${deltaVsBaseline!.expectancyDeltaR! >= 0 ? '+' : ''}${deltaVsBaseline!.expectancyDeltaR!.toFixed(2)}R exp, PF ${row.fullMetrics.profitFactor?.toFixed(2) ?? '—'}, OOS +${deltaVsBaseline!.oosExpectancyDeltaR!.toFixed(2)}R) — cleared all validation gates.`;
      } else if (
        deltaVsBaseline &&
        (deltaVsBaseline.netRDelta > 0 || (deltaVsBaseline.expectancyDeltaR ?? -1) > 0) &&
        !candidatePositive
      ) {
        improvementNote = `Reduced loss vs V0 (${deltaVsBaseline.netRDelta >= 0 ? '+' : ''}${deltaVsBaseline.netRDelta.toFixed(2)}R delta), but remains net unprofitable (${row.fullMetrics.expectancyR?.toFixed(2) ?? '—'}R, PF ${row.fullMetrics.profitFactor?.toFixed(2) ?? '—'}) — NOT a genuine edge improvement.`;
      } else if (row.fullMetrics.totalClosedTrades < 30 || row.outOfSampleMetrics.totalClosedTrades < 30) {
        improvementNote = `Inconclusive vs V0 (${row.fullMetrics.totalClosedTrades} full / ${row.outOfSampleMetrics.totalClosedTrades} OOS trades < 30 minimum).`;
      } else {
        improvementNote = `Does not improve on V0 (${deltaVsBaseline ? `${deltaVsBaseline.netRDelta >= 0 ? '+' : ''}${deltaVsBaseline.netRDelta.toFixed(2)}R delta, PF ${row.fullMetrics.profitFactor?.toFixed(2) ?? '—'}` : 'unprofitable'}).`;
      }
    }

    return {
      strategy: row.strategy,
      fullMetrics: row.fullMetrics,
      inSampleMetrics: row.inSampleMetrics,
      outOfSampleMetrics: row.outOfSampleMetrics,
      walkForwardFolds: row.walkForwardFolds,
      walkForwardAvgOosExpectancyR: row.walkForwardAvgOosExpectancyR,
      oosRetentionPct: row.oosRetentionPct,
      overfittingRisk: row.overfittingRisk,
      overfittingNote: row.overfittingNote,
      isMinimumSampleMet,
      isOosMinimumMet,
      deltaVsBaseline,
      researchVerdict,
      diagnosis,
      validationAudit,
      finalConclusion,
      improvesOnV0,
      improvementNote,
      equityCurve: row.equityCurve,
    };
  });

  // Build explicit Data Quality & Research Warnings
  const warnings: ResearchWarningItem[] = [];
  const lowSampleRows = rows.filter((r) => !r.isMinimumSampleMet);
  if (lowSampleRows.length > 0) {
    warnings.push({
      code: 'INSUFFICIENT_TRADE_SAMPLE',
      severity: 'CRITICAL',
      title: `Insufficient Sample (< 30 Trades) on ${lowSampleRows.length}/${rows.length} Version(s)`,
      detail: `${lowSampleRows.map((r) => `${r.strategy.version}: ${r.fullMetrics.totalClosedTrades}`).join(', ')}. Minimum 30 completed trades is required for research screening, and 30 alone does not guarantee statistical reliability.`,
    });
  } else if (rows.some((r) => r.fullMetrics.totalClosedTrades < 50)) {
    warnings.push({
      code: 'INSUFFICIENT_TRADE_SAMPLE',
      severity: 'WARNING',
      title: 'Borderline Research Sample (30–49 Trades)',
      detail:
        'At least one version is between 30 and 49 trades. Passing 30 trades clears initial research screening only — it does not guarantee reliability without 50–100+ trades and Out-of-Sample stability.',
    });
  }

  const lowOosRows = rows.filter((r) => !r.isOosMinimumMet);
  if (lowOosRows.length > 0) {
    warnings.push({
      code: 'INSUFFICIENT_OOS_SAMPLE',
      severity: 'WARNING',
      title: `Insufficient Out-of-Sample Window (< 30 OOS Trades) on ${lowOosRows.length}/${rows.length} Version(s)`,
      detail: `${lowOosRows.map((r) => `${r.strategy.version}: ${r.outOfSampleMetrics.totalClosedTrades} OOS`).join(', ')}. At least 30 Out-of-Sample trades are required before making any positive research recommendation.`,
    });
  }

  const tfValues = Object.values(provenance.timeframes).filter(
    (t): t is NonNullable<typeof t> => Boolean(t)
  );
  const totalGaps = tfValues.reduce((acc, t) => acc + t.missingCandlesCount, 0);
  if (requestedExceedsAvailable || incompleteBarsExcluded > 0 || tfValues.some((t) => t.coverageDays < 21)) {
    warnings.push({
      code: 'INCOMPLETE_HISTORICAL_COVERAGE',
      severity: requestedExceedsAvailable ? 'WARNING' : 'INFO',
      title: 'Historical Coverage & Candle Boundary Disclosure',
      detail: `${coverageNotes.join(' ') || `Overlapping common coverage spans ${provenance.overlappingCoverageDays.toFixed(1)} days.`} ${incompleteBarsExcluded} incomplete bar(s) excluded from closed-bar replay.`.trim(),
    });
  }

  if (totalGaps > 0) {
    const gapDetails = tfValues
      .filter((t) => t.missingCandlesCount > 0)
      .map((t) => `${t.timeframe}: ${t.missingCandlesCount} missing`)
      .join('; ');
    warnings.push({
      code: 'MISSING_CANDLES_OR_GAPS',
      severity: 'WARNING',
      title: `Detected ${totalGaps} Non-Weekend Missing Candle Gap(s)`,
      detail: `${gapDetails}. Indicators and swings step only across verified closed candles retrieved from Twelve Data; gaps are not interpolated or fabricated.`,
    });
  }

  if (tfValues.some((t) => t.fromCache || t.provider !== 'Twelve Data')) {
    warnings.push({
      code: 'UNVERIFIED_OR_CACHED_DATA',
      severity: tfValues.some((t) => t.provider !== 'Twelve Data') ? 'WARNING' : 'INFO',
      title: tfValues.some((t) => t.provider !== 'Twelve Data')
        ? 'Unverified or Alternate Provider Data Present'
        : 'Restored / Cached Market Series In Use',
      detail:
        'At least one timeframe reflects locally cached candles or a non-Twelve Data source. Reload extended Twelve Data history cleanly to ensure live verified timestamps.',
    });
  }

  if (rows.some((r) => r.overfittingRisk === 'HIGH' || (r.outOfSampleMetrics.expectancyR !== null && r.outOfSampleMetrics.expectancyR < 0))) {
    warnings.push({
      code: 'WEAK_OOS_PERFORMANCE',
      severity: 'WARNING',
      title: 'Weak or Negative Out-of-Sample Expectancy Detected',
      detail:
        'One or more tested versions delivered negative or sharply lower Out-of-Sample expectancy relative to In-Sample. Do not select a rule relaxation from full-sample metrics alone.',
    });
  }

  if (rows.length >= 2) {
    warnings.push({
      code: 'EXCESSIVE_OPTIMISATION_RISK',
      severity: 'INFO',
      title: 'Multiple-Testing / Optimisation Discipline',
      detail:
        'Comparing multiple versions in parallel increases multiple-testing bias. Preserve Version 0 Baseline unchanged; never deploy an experimental rule change to live trading without sustained Paper Desk forward validation.',
    });
  }

  warnings.push({
    code: 'UNAVAILABLE_HISTORICAL_NEWS',
    severity: 'INFO',
    title: 'Historical Macroeconomic Calendar Unavailable',
    detail: HISTORICAL_NEWS_UNAVAILABLE_NOTE,
  });

  const commonStart = hasValidRange ? primaryClosed[commonStartIdx] : null;
  const commonEnd = hasValidRange ? primaryClosed[commonEndIdx] : null;

  const overallFinalConclusion = buildOverallComparisonConclusion({
    rows,
    commonBars: usableBars,
    inSamplePct,
    outOfSamplePct,
    foldCount: walkForwardFoldCount,
    baselineStrategyId: baselineId,
  });

  return {
    generatedAtUtc: new Date().toISOString(),
    environment: 'HYPOTHETICAL_BACKTEST',
    symbol,
    primaryTimeframe: primaryTf,
    baselineStrategyId: baselineId,
    commonWindowStartUtc: commonStart
      ? commonStart.datetimeUtc ?? formatUtcIsoShort(commonStart.timestamp)
      : null,
    commonWindowEndUtc: commonEnd
      ? commonEnd.datetimeUtc ?? formatUtcIsoShort(commonEnd.timestamp)
      : null,
    requestedStartDateUtc: params.dateRange?.startDateUtc ?? null,
    requestedEndDateUtc: params.dateRange?.endDateUtc ?? null,
    requestedExceedsAvailable,
    coverageWarning: coverageNotes.length > 0 ? coverageNotes.join(' ') : null,
    totalCommonBars: usableBars,
    incompleteBarsExcluded,
    inSamplePct,
    outOfSamplePct,
    walkForwardFoldCount,
    costProfile: params.costProfile,
    provenance,
    rows,
    warnings,
    overallFinalConclusion,
    newsLimitationNote: HISTORICAL_NEWS_UNAVAILABLE_NOTE,
    disclaimer: HYPOTHETICAL_BACKTEST_DISCLAIMER,
  };
}

/**
 * Controlled Multi-Factor Optimizer
 * Evaluates controlled baseline variations + existing experimental drafts over IDENTICAL verified
 * candles, ECN friction, 70/30 IS/OOS, and 3-Fold Walk-Forward — ranking by Composite Quality
 * rather than raw net return, while hard-penalizing overfitting, small samples, and negative edge.
 */
export function runControlledMultiFactorOptimizer(params: {
  baseStrategy: StrategyVersion;
  existingVariants?: ReadonlyArray<StrategyVersion>;
  seriesCache: Record<string, CachedSeries>;
  costProfile: ExecutionCostProfile;
  dateRange?: BacktestDateRangeRequest;
  inSamplePct?: number;
  walkForwardFoldCount?: number;
}): StrategyOptimizationReport {
  const existingSpecs = (params.existingVariants ?? [])
    .filter((v) => v.id !== params.baseStrategy.id)
    .map((v) => ({
      candidateKey: v.optimizationRole ?? v.id,
      label: `${v.name} (${v.version})`,
      parameterDeltaSummary: v.changelog || `Existing variant ${v.version}`,
      strategy: v,
    }));

  const gridSpecs = buildControlledOptimizerCandidates(params.baseStrategy);
  const allCandidateSpecs = [...existingSpecs, ...gridSpecs];

  const cmpReport = runStrategyComparisonAndWalkForward({
    strategies: [params.baseStrategy, ...allCandidateSpecs.map((c) => c.strategy)],
    seriesCache: params.seriesCache,
    costProfile: params.costProfile,
    dateRange: params.dateRange,
    baselineStrategyId: params.baseStrategy.id,
    inSamplePct: params.inSamplePct ?? 70,
    walkForwardFoldCount: params.walkForwardFoldCount ?? 3,
  });

  const baselineRow = cmpReport.rows[0];
  const candidateRows = cmpReport.rows.slice(1);

  return buildStrategyOptimizationReport({
    baseStrategy: params.baseStrategy,
    symbol: cmpReport.symbol,
    primaryTimeframe: cmpReport.primaryTimeframe,
    commonWindowStartUtc: cmpReport.commonWindowStartUtc,
    commonWindowEndUtc: cmpReport.commonWindowEndUtc,
    totalCommonBars: cmpReport.totalCommonBars,
    incompleteBarsExcluded: cmpReport.incompleteBarsExcluded,
    inSamplePct: cmpReport.inSamplePct,
    outOfSamplePct: cmpReport.outOfSamplePct,
    walkForwardFoldCount: cmpReport.walkForwardFoldCount,
    costProfile: cmpReport.costProfile,
    baselineRow,
    candidateSpecs: allCandidateSpecs,
    candidateRows,
    warnings: cmpReport.warnings,
  });
}

/**
 * Paper Trading Forward-Testing Stepper
 * Runs active strategies against newly arrived verified Twelve Data candles using the EXACT same
 * causal evaluation engine (`evaluateStrategyAtBar`) with zero live brokerage execution.
 */
export function stepPaperTradingForwardTest(params: {
  paperState: PaperTradingState;
  strategies: ReadonlyArray<StrategyVersion>;
  seriesCache: Record<string, CachedSeries>;
  highImpactNewsActive?: boolean;
  highImpactNewsHeadline?: string | null;
}): {
  nextState: PaperTradingState;
  eventsCount: number;
} {
  const { paperState, strategies, seriesCache } = params;
  const enabledSet = new Set(paperState.enabledStrategyIds);
  const activeStrategies = strategies.filter((s) => enabledSet.has(s.id));

  if (activeStrategies.length === 0) {
    return { nextState: paperState, eventsCount: 0 };
  }

  let openPositions = [...paperState.openPositions];
  const closedTrades = [...paperState.closedTrades];
  const rejectedSignals = [...paperState.rejectedSignals];
  const signalLog: PaperSignalLogEntry[] = [...paperState.signalLog];
  const lastEvalMap: Record<string, number> = { ...paperState.lastEvaluatedBarTsByStrategy };
  let currentEquity = paperState.currentEquity;
  let eventsCount = 0;

  for (const strategy of activeStrategies) {
    const primaryInterval = TIMEFRAME_SPECS[strategy.primaryTimeframe]?.apiInterval ?? '15min';
    const primaryClosed = filterClosedCandles(
      seriesCache[`${strategy.instrument}_${primaryInterval}`]?.candles ?? []
    );
    if (primaryClosed.length < 20) continue;

    const h4Closed = filterClosedCandles(seriesCache[`${strategy.instrument}_4h`]?.candles ?? []);
    const h1Closed = filterClosedCandles(seriesCache[`${strategy.instrument}_1h`]?.candles ?? []);
    const latestBar = primaryClosed[primaryClosed.length - 1];
    const latestBarIdx = primaryClosed.length - 1;
    const latestUtc = latestBar.datetimeUtc ?? formatUtcIsoShort(latestBar.timestamp);

    // 1. Check any open paper position for this strategy against bars after entryTimestamp
    const posIdx = openPositions.findIndex((p) => p.strategyId === strategy.id && p.status === 'OPEN');
    if (posIdx >= 0) {
      let pos = openPositions[posIdx];
      const subsequentBars = primaryClosed.filter((c) => c.timestamp > pos.entryTimestamp);
      let closedNow: StrategyTradeRecord | null = null;
      for (const b of subsequentBars) {
        const bIdx = primaryClosed.findIndex((c) => c.timestamp === b.timestamp);
        const check = resolveBarExit(pos, b, bIdx >= 0 ? bIdx : latestBarIdx);
        if (check.exited) {
          closedNow = finalizeClosedTrade(
            pos,
            check.exitPrice,
            b.timestamp,
            b.datetimeUtc ?? formatUtcIsoShort(b.timestamp),
            bIdx >= 0 ? bIdx : latestBarIdx,
            check.exitReason,
            check.exitDetail,
            check.intrabarAmbiguity,
            check.mfeR,
            check.maeR,
            primaryClosed.slice(Math.max(0, latestBarIdx - 20))
          );
          break;
        } else {
          pos = {
            ...pos,
            mfeR: check.mfeR,
            maeR: check.maeR,
            holdingBars: Math.max(pos.holdingBars, subsequentBars.length),
          };
        }
      }

      if (closedNow) {
        openPositions.splice(posIdx, 1);
        closedTrades.unshift(closedNow);
        currentEquity = Math.max(100, round2(currentEquity + (closedNow.netPnlUsd ?? 0)));
        eventsCount += 1;
        signalLog.unshift({
          id: `plog_exit_${closedNow.id}`,
          strategyId: strategy.id,
          strategyName: strategy.name,
          strategyVersion: strategy.version,
          timestamp: closedNow.exitTimestamp ?? latestBar.timestamp,
          timestampUtc: closedNow.exitTimestampUtc ?? latestUtc,
          decision: closedNow.direction,
          price: closedNow.exitPrice ?? latestBar.close,
          allConditionsSatisfied: closedNow.allConditionsSatisfied ?? true,
          summary: `PAPER EXIT (${closedNow.exitReason}): ${(closedNow.netR ?? 0) >= 0 ? '+' : ''}${(closedNow.netR ?? 0).toFixed(2)}R (${closedNow.exitDetail ?? ''})`,
          rejectionReasons: [],
        });
      } else {
        openPositions[posIdx] = pos;
      }
    }

    // 2. Avoid duplicate evaluation of the exact same closed bar timestamp
    const lastEvaluatedTs = lastEvalMap[strategy.id] ?? 0;
    if (latestBar.timestamp <= lastEvaluatedTs) continue;
    lastEvalMap[strategy.id] = latestBar.timestamp;

    const hasOpen = openPositions.some((p) => p.strategyId === strategy.id && p.status === 'OPEN');
    if (hasOpen) continue;

    const evaluation = evaluateStrategyAtBar({
      strategy,
      primaryCandles: primaryClosed,
      h4Candles: h4Closed,
      h1Candles: h1Closed,
      highImpactNewsActive: params.highImpactNewsActive,
      highImpactNewsHeadline: params.highImpactNewsHeadline,
    });

    eventsCount += 1;

    if (
      (evaluation.decision === 'BUY' || evaluation.decision === 'SELL') &&
      evaluation.entryPrice !== null &&
      evaluation.stopLoss !== null &&
      evaluation.takeProfit !== null &&
      evaluation.plannedRR !== null
    ) {
      const sizing = computeEcnSizingAndCost({
        entryPrice: evaluation.entryPrice,
        stopLoss: evaluation.stopLoss,
        costProfile: paperState.costProfile,
        currentEquity,
      });

      const newPaperPos: StrategyTradeRecord = {
        id: `paper_${strategy.version}_${latestBar.timestamp}`,
        opportunityId: `popp_${strategy.version}_${latestBar.timestamp}`,
        environment: 'PAPER_TRADING',
        strategyId: strategy.id,
        strategyName: strategy.name,
        strategyVersion: strategy.version,
        symbol: strategy.instrument,
        primaryTimeframe: strategy.primaryTimeframe,
        direction: evaluation.decision,
        status: 'OPEN',
        signalTimestamp: latestBar.timestamp,
        signalTimestampUtc: latestUtc,
        entryTimestamp: latestBar.timestamp,
        entryTimestampUtc: latestUtc,
        entryPrice: evaluation.entryPrice,
        stopLoss: evaluation.stopLoss,
        takeProfit: evaluation.takeProfit,
        plannedRR: evaluation.plannedRR,
        positionSizeLots: sizing.positionSizeLots,
        riskUsd: sizing.riskUsd,
        exitTimestamp: null,
        exitTimestampUtc: null,
        exitPrice: null,
        grossR: null,
        costImpactR: sizing.costImpactR,
        netR: null,
        netPnlUsd: null,
        mfeR: 0,
        maeR: 0,
        holdingBars: 0,
        session: evaluation.session,
        marketRegime: evaluation.marketRegime,
        entryReason: evaluation.entryReason,
        exitReason: null,
        exitDetail: null,
        intrabarAmbiguity: false,
        allConditionsSatisfied: evaluation.allConditionsSatisfied,
        ruleChecklist: evaluation.ruleChecklist,
        narrativeSnapshot: evaluation.narrativeSnapshot,
        entryBarIndex: latestBarIdx,
        exitBarIndex: null,
        contextCandles: primaryClosed.slice(Math.max(0, latestBarIdx - 20)),
      };

      openPositions.unshift(newPaperPos);
      signalLog.unshift({
        id: `plog_entry_${newPaperPos.id}`,
        strategyId: strategy.id,
        strategyName: strategy.name,
        strategyVersion: strategy.version,
        timestamp: latestBar.timestamp,
        timestampUtc: latestUtc,
        decision: evaluation.decision,
        price: evaluation.entryPrice,
        allConditionsSatisfied: evaluation.allConditionsSatisfied,
        summary: `PAPER ENTRY ${evaluation.decision} @ ${evaluation.entryPrice.toFixed(2)} · SL ${evaluation.stopLoss.toFixed(2)} · TP ${evaluation.takeProfit.toFixed(2)} (${sizing.positionSizeLots.toFixed(2)} lots)`,
        rejectionReasons: [],
      });
    } else {
      rejectedSignals.unshift({
        id: `prej_${strategy.version}_${latestBar.timestamp}`,
        opportunityId: `popp_${strategy.version}_${latestBar.timestamp}`,
        environment: 'PAPER_TRADING',
        strategyId: strategy.id,
        strategyVersion: strategy.version,
        symbol: strategy.instrument,
        primaryTimeframe: strategy.primaryTimeframe,
        barIndex: latestBarIdx,
        timestamp: latestBar.timestamp,
        timestampUtc: latestUtc,
        price: latestBar.close,
        candidateDirection: evaluation.candidateDirection,
        plannedEntry: evaluation.entryPrice,
        plannedStopLoss: evaluation.stopLoss,
        plannedTakeProfit: evaluation.takeProfit,
        plannedRR: evaluation.plannedRR,
        primaryRejectionCode: evaluation.primaryRejectionCode ?? 'RULES_UNMET',
        rejectionReasons: evaluation.rejectionReasons,
        ruleChecklist: evaluation.ruleChecklist,
        session: evaluation.session,
        marketRegime: evaluation.marketRegime,
        narrativeSnapshot: evaluation.narrativeSnapshot,
      });

      signalLog.unshift({
        id: `plog_wait_${strategy.id}_${latestBar.timestamp}`,
        strategyId: strategy.id,
        strategyName: strategy.name,
        strategyVersion: strategy.version,
        timestamp: latestBar.timestamp,
        timestampUtc: latestUtc,
        decision: 'WAIT',
        price: latestBar.close,
        allConditionsSatisfied: false,
        summary: evaluation.entryReason,
        rejectionReasons: evaluation.rejectionReasons,
      });
    }
  }

  return {
    eventsCount,
    nextState: {
      ...paperState,
      currentEquity: round2(currentEquity),
      openPositions: openPositions.slice(0, 40),
      closedTrades: closedTrades.slice(0, 200),
      rejectedSignals: rejectedSignals.slice(0, 200),
      signalLog: signalLog.slice(0, 120),
      lastEvaluatedBarTsByStrategy: lastEvalMap,
      lastUpdatedUtc: new Date().toISOString(),
    },
  };
}

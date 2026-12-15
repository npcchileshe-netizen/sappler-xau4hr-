import type { TimeframeCode } from '../../types/argon';
import { EXPERIMENT_001_STRATEGY_ID } from './presets';
import type {
  BaselineComparisonDelta,
  ExecutionCostProfile,
  FailureRootDriver,
  FinalStrategyConclusion,
  MultiFactorScoreBreakdown,
  MultiFactorScorePenalty,
  OptimizerCandidateResult,
  ParameterDiagnosticFinding,
  PerformanceMetrics,
  RejectedOpportunityRecord,
  ResearchWarningItem,
  ResultEnvironment,
  StrategyComparisonRow,
  StrategyDiagnosisReport,
  StrategyOptimizationReport,
  StrategyPromotionRecord,
  StrategyPromotionStatus,
  StrategyTradeRecord,
  StrategyVersion,
  ValidationCheckStatus,
  ValidationStageResult,
  ValidationSuiteResult,
  WalkForwardFoldResult,
} from './types';

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export const PROMOTION_STATUS_META: Record<
  StrategyPromotionStatus,
  { label: string; shortLabel: string; description: string; badgeClass: string }
> = {
  RESEARCH: {
    label: 'Research',
    shortLabel: 'RESEARCH',
    description: 'Strategy is being tested and has not yet cleared full validation.',
    badgeClass: 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/40',
  },
  FAILED: {
    label: 'Failed',
    shortLabel: 'FAILED',
    description:
      'Strategy failed required validation standards (negative expectancy, PF < 1.0, OOS decay, or risk limits). Blocked from promotion.',
    badgeClass: 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45',
  },
  AWAITING_APPROVAL: {
    label: 'Awaiting Approval',
    shortLabel: 'AWAITING APPROVAL',
    description:
      'Strategy passed all 5 validation checks and is queued for manual owner review before Paper Trading.',
    badgeClass: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45',
  },
  PAPER_TRADING: {
    label: 'Paper Trading',
    shortLabel: 'PAPER TRADING',
    description: 'Strategy is approved for forward Paper Desk testing without live execution.',
    badgeClass: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45',
  },
  REJECTED: {
    label: 'Rejected',
    shortLabel: 'REJECTED',
    description: 'Strategy was rejected by validation or manual review; unpromoted.',
    badgeClass: 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45',
  },
  LIVE_ELIGIBLE: {
    label: 'Live Eligible',
    shortLabel: 'LIVE ELIGIBLE',
    description:
      'Passed 5-stage validation and positive Paper Trading review. Advisory only — automatic live brokerage activation remains disabled.',
    badgeClass: 'bg-[#A78BFA]/15 text-[#A78BFA] border-[#A78BFA]/45',
  },
};

export function resolveEffectivePromotionStatus(
  strategy: StrategyVersion,
  enabledPaperIds: ReadonlyArray<string> = []
): StrategyPromotionStatus {
  if (strategy.promotionStatus) {
    return strategy.promotionStatus;
  }
  if (
    strategy.id === EXPERIMENT_001_STRATEGY_ID ||
    strategy.status === 'PAPER_TESTING' ||
    enabledPaperIds.includes(strategy.id)
  ) {
    return 'PAPER_TRADING';
  }
  if (strategy.status === 'ARCHIVED') {
    return 'REJECTED';
  }
  return 'RESEARCH';
}

// ============================================================================
// 1. STRATEGY FAILURE & TELEMETRY DIAGNOSIS ENGINE
// ============================================================================

export function diagnoseStrategyPerformance(params: {
  strategy: StrategyVersion;
  trades: ReadonlyArray<StrategyTradeRecord>;
  metrics: PerformanceMetrics;
  baselineMetrics?: PerformanceMetrics | null;
  rejectedOpportunities?: ReadonlyArray<RejectedOpportunityRecord>;
  environment?: ResultEnvironment;
}): StrategyDiagnosisReport {
  const { strategy, trades, metrics, baselineMetrics } = params;
  const generatedAtUtc = new Date().toISOString();
  const env = params.environment ?? metrics.environment;
  const closed = trades.filter((t) => t.status === 'CLOSED' && t.netR !== null);
  const wins = closed.filter((t) => (t.netR ?? 0) > 0.001);
  const losses = closed.filter((t) => (t.netR ?? 0) < -0.001);

  const quickAdverseStopsCount = losses.filter(
    (t) => t.mfeR < 0.25 && t.holdingBars <= 4
  ).length;
  const reachedFavorableThenStoppedCount = losses.filter((t) => t.mfeR >= 0.75).length;
  const reached1RBeforeStopCount = losses.filter((t) => t.mfeR >= 1.0).length;

  const quickAdverseStopsPct =
    losses.length > 0 ? round2((quickAdverseStopsCount / losses.length) * 100) : null;
  const reachedFavorableThenStoppedPct =
    losses.length > 0 ? round2((reachedFavorableThenStoppedCount / losses.length) * 100) : null;

  const requiredBreakevenWinRatePct =
    metrics.avgAchievedRR !== null && metrics.avgAchievedRR > 0
      ? round2(100 / (1 + metrics.avgAchievedRR))
      : null;
  const winRateShortfallPct =
    metrics.winRatePct !== null && requiredBreakevenWinRatePct !== null
      ? round2(metrics.winRatePct - requiredBreakevenWinRatePct)
      : null;

  const costShareOfNetLossPct =
    metrics.totalNetR < 0 && metrics.totalCostR > 0
      ? round2(Math.min(100, (metrics.totalCostR / Math.abs(metrics.totalNetR)) * 100))
      : null;

  // Trending vs Ranging vs Transitional breakdown from actual closed trades
  const bullRow = metrics.byRegime.find((r) => r.key === 'TRENDING_BULLISH');
  const bearRow = metrics.byRegime.find((r) => r.key === 'TRENDING_BEARISH');
  const rangeRow = metrics.byRegime.find((r) => r.key === 'RANGING');
  const transRow = metrics.byRegime.find((r) => r.key === 'TRANSITIONAL');

  const trendingTrades = (bullRow?.trades ?? 0) + (bearRow?.trades ?? 0);
  const trendingNetR = round2((bullRow?.totalNetR ?? 0) + (bearRow?.totalNetR ?? 0));
  const trendingExpectancyR =
    trendingTrades > 0 ? round3(trendingNetR / trendingTrades) : null;

  const rangingTrades = rangeRow?.trades ?? 0;
  const rangingNetR = round2(rangeRow?.totalNetR ?? 0);
  const rangingExpectancyR = rangeRow?.expectancyR ?? null;

  const transitionalTrades = transRow?.trades ?? 0;
  const transitionalNetR = round2(transRow?.totalNetR ?? 0);
  const transitionalExpectancyR = transRow?.expectancyR ?? null;

  const regimeCandidates: Array<{
    type: 'TRENDING' | 'RANGING' | 'TRANSITIONAL';
    trades: number;
    exp: number;
  }> = [];
  if (trendingTrades >= 5 && trendingExpectancyR !== null) {
    regimeCandidates.push({ type: 'TRENDING', trades: trendingTrades, exp: trendingExpectancyR });
  }
  if (rangingTrades >= 5 && rangingExpectancyR !== null) {
    regimeCandidates.push({ type: 'RANGING', trades: rangingTrades, exp: rangingExpectancyR });
  }
  if (transitionalTrades >= 5 && transitionalExpectancyR !== null) {
    regimeCandidates.push({
      type: 'TRANSITIONAL',
      trades: transitionalTrades,
      exp: transitionalExpectancyR,
    });
  }
  regimeCandidates.sort((a, b) => b.exp - a.exp);
  const betterMarketType: StrategyDiagnosisReport['marketConditionsDiagnosis']['betterMarketType'] =
    regimeCandidates.length >= 1 ? regimeCandidates[0].type : 'INCONCLUSIVE';

  const marketSummary =
    closed.length === 0
      ? 'No closed trades occurred to compare trending vs. ranging market conditions.'
      : `Trending markets (${trendingTrades}t) produced ${trendingNetR >= 0 ? '+' : ''}${trendingNetR.toFixed(2)}R (${trendingExpectancyR !== null ? `${trendingExpectancyR >= 0 ? '+' : ''}${trendingExpectancyR.toFixed(2)}R/trade` : '—'}); ` +
        (rangingTrades === 0
          ? `Ranging conditions logged 0 trades (structure filter excluded neutral compression); `
          : `Ranging (${rangingTrades}t) produced ${rangingNetR >= 0 ? '+' : ''}${rangingNetR.toFixed(2)}R; `) +
        `Transitional / regime-shift bars (${transitionalTrades}t) produced ${transitionalNetR >= 0 ? '+' : ''}${transitionalNetR.toFixed(2)}R.`;

  // Sessions sorted by expectancy & Net R
  const activeSessions = metrics.bySession.filter((s) => s.trades > 0);
  const byWorstSession = [...activeSessions].sort((a, b) => a.totalNetR - b.totalNetR);
  const byBestSession = [...activeSessions].sort((a, b) => b.totalNetR - a.totalNetR);
  const weakestSess = byWorstSession[0] ?? null;
  const strongestSess = byBestSession[0] ?? null;

  const sessionSummary =
    activeSessions.length === 0
      ? 'No completed trades to attribute performance across Asia, London, New York, or Off-Hours sessions.'
      : `Weakest session: ${weakestSess!.label} at ${weakestSess!.totalNetR >= 0 ? '+' : ''}${weakestSess!.totalNetR.toFixed(2)}R across ${weakestSess!.trades} trade(s) (${weakestSess!.expectancyR !== null ? `${weakestSess!.expectancyR >= 0 ? '+' : ''}${weakestSess!.expectancyR.toFixed(2)}R/trade` : '—'}).` +
        (strongestSess && strongestSess.key !== weakestSess?.key
          ? ` Relative strongest: ${strongestSess.label} (${strongestSess.totalNetR >= 0 ? '+' : ''}${strongestSess.totalNetR.toFixed(2)}R, ${strongestSess.trades}t).`
          : '');

  // Economic announcement honesty check
  const londonNyOverlapStopCount = losses.filter((t) => {
    const hhStr = (t.entryTimestampUtc || t.signalTimestampUtc || '').slice(11, 13);
    const hh = Number(hhStr);
    return Number.isFinite(hh) && hh >= 12 && hh <= 16;
  }).length;
  const londonNyOverlapStopPct =
    losses.length > 0 ? round2((londonNyOverlapStopCount / losses.length) * 100) : null;

  const liveNewsBlockedCount =
    params.rejectedOpportunities?.filter((r) => r.primaryRejectionCode === 'NEWS_FILTER').length ?? 0;

  const economicNewsConcentration =
    env === 'PAPER_TRADING' && liveNewsBlockedCount > 0
      ? {
          status: 'EVALUATED_FROM_LIVE_PAPER' as const,
          londonNyOverlapStopCount,
          londonNyOverlapStopPct,
          summary: `Paper Desk news guard logged ${liveNewsBlockedCount} live macro-blocked setup(s). ${losses.length > 0 ? `${londonNyOverlapStopCount}/${losses.length} losses (${londonNyOverlapStopPct?.toFixed(0)}%) entered during 12:00–16:59 UTC.` : ''}`,
        }
      : {
          status: 'UNAVAILABLE_IN_BACKTEST' as const,
          londonNyOverlapStopCount,
          londonNyOverlapStopPct,
          summary:
            losses.length === 0
              ? 'Historical macro release calendar is unavailable during historical replay (never fabricated), so announcement clustering cannot be tested without closed losing trades.'
              : `Cannot establish whether losses clustered around major economic releases: verified historical macro timestamps are unavailable in historical replay (never fabricated). Factually, ${londonNyOverlapStopCount}/${losses.length} loss(es) (${londonNyOverlapStopPct?.toFixed(0)}%) entered during 12:00–16:59 UTC when US macro releases commonly occur.`,
        };

  // Entry frequency / over-trading assessment
  const freqMo = metrics.tradesPerMonth;
  const baseFreqMo = baselineMetrics?.tradesPerMonth ?? null;
  const freqJump =
    freqMo !== null && baseFreqMo !== null && baseFreqMo > 0 ? (freqMo - baseFreqMo) / baseFreqMo : 0;
  const overtradingFlag =
    ((freqMo !== null && freqMo > 28) || freqJump >= 0.25) &&
    ((metrics.expectancyR ?? 0) <= 0 || (metrics.profitFactor ?? 0) < 1.0);

  const entryFreqSummary =
    closed.length === 0
      ? '0 entries generated under current filters.'
      : overtradingFlag
        ? `Elevated entry frequency (${freqMo?.toFixed(1) ?? '—'} trades/mo, avg hold ${metrics.avgHoldingBars?.toFixed(1) ?? '—'} bars) combined with negative/flat expectancy indicates marginal setups and ECN friction (${metrics.totalCostR.toFixed(2)}R cost) are eroding capital.`
        : `Entry cadence is ${freqMo !== null ? `${freqMo.toFixed(1)} trades/mo` : `${closed.length} trades`} (avg hold ${metrics.avgHoldingBars?.toFixed(1) ?? '—'} bars)${baseFreqMo !== null && freqMo !== null ? ` vs Baseline ${baseFreqMo.toFixed(1)}/mo` : ''}. Losses stem more from trade quality / filter selectivity than sheer frequency alone.`;

  // Parameter attribution directly from strategy.rules and tradeChecklist subsets
  const contributingParameters: ParameterDiagnosticFinding[] = [];

  if (losses.length > 0) {
    // 1. Structure mode / transitional whipsaws
    if (transitionalTrades > 0 && transitionalNetR < -1.0) {
      contributingParameters.push({
        parameter: `structureMode / structureTimeframe (${strategy.rules.structureMode} · ${strategy.rules.structureTimeframe})`,
        currentValue: `${strategy.rules.structureMode} on ${strategy.rules.structureTimeframe}`,
        impact: 'NEGATIVE',
        evidence: `${transitionalTrades} trades executed in TRANSITIONAL regime conditions lost ${transitionalNetR.toFixed(2)}R (${transRow?.winRatePct?.toFixed(1) ?? '—'}% win rate).`,
      });
    }

    // 2. Liquidity sweep mode audit using actual ruleChecklist breakdown
    const withSweep = closed.filter((t) =>
      t.ruleChecklist.some((c) => c.id === 'LIQUIDITY_SWEEP' && c.passed)
    );
    const withoutSweep = closed.filter((t) =>
      t.ruleChecklist.some((c) => c.id === 'LIQUIDITY_SWEEP' && !c.passed)
    );
    if (
      (strategy.rules.liquiditySweepMode === 'SUPPORTING_ONLY' ||
        strategy.rules.liquiditySweepMode === 'DISABLED') &&
      withoutSweep.length > 0
    ) {
      const noSweepNetR = round2(withoutSweep.reduce((a, t) => a + (t.netR ?? 0), 0));
      const sweepNetR = round2(withSweep.reduce((a, t) => a + (t.netR ?? 0), 0));
      contributingParameters.push({
        parameter: `liquiditySweepMode (${strategy.rules.liquiditySweepMode})`,
        currentValue: strategy.rules.liquiditySweepMode,
        impact: noSweepNetR < 0 ? 'NEGATIVE' : 'MIXED',
        evidence: `${withoutSweep.length} entries without an aligned liquidity sweep netted ${noSweepNetR >= 0 ? '+' : ''}${noSweepNetR.toFixed(2)}R vs ${withSweep.length} swept entries at ${sweepNetR >= 0 ? '+' : ''}${sweepNetR.toFixed(2)}R.`,
      });
    } else if (withSweep.length > 0 && (metrics.expectancyR ?? 0) < 0) {
      const sweepNetR = round2(withSweep.reduce((a, t) => a + (t.netR ?? 0), 0));
      contributingParameters.push({
        parameter: `liquiditySweepMode (${strategy.rules.liquiditySweepMode})`,
        currentValue: `${strategy.rules.liquiditySweepMode} (${strategy.rules.liquidityLookbackBars} bars)`,
        impact: 'MIXED',
        evidence: `All ${withSweep.length} qualifying swept trades still finished ${sweepNetR >= 0 ? '+' : ''}${sweepNetR.toFixed(2)}R, showing sweep confirmation alone is not isolating profitable setups.`,
      });
    }

    // 3. Entry confirmation / S&R proximity -> immediate adverse stops
    if ((quickAdverseStopsPct ?? 0) >= 35) {
      contributingParameters.push({
        parameter: `entryConfirmation (${strategy.rules.entryConfirmation}) & srMode (${strategy.rules.srMode})`,
        currentValue: `${strategy.rules.entryConfirmation} / ${strategy.rules.srMode}`,
        impact: 'NEGATIVE',
        evidence: `${quickAdverseStopsCount}/${losses.length} losing trades (${quickAdverseStopsPct?.toFixed(0)}%) failed rapidly with MFE < 0.25R inside <=4 bars, indicating weak immediate entry timing.`,
      });
    }

    // 4. Take-profit target / SL reversal -> reached >= 0.75R or >= 1.0R before stopping out
    if (reached1RBeforeStopCount >= 3 || (reachedFavorableThenStoppedPct ?? 0) >= 25) {
      contributingParameters.push({
        parameter: `takeProfitMethod (${strategy.rules.takeProfitMethod} · ${strategy.rules.targetRMultiple.toFixed(1)}R) / stopLossMethod`,
        currentValue: `${strategy.rules.targetRMultiple.toFixed(1)}R target · ${strategy.rules.stopLossMethod}`,
        impact: 'NEGATIVE',
        evidence: `${reachedFavorableThenStoppedCount}/${losses.length} losses reached >=0.75R favorable excursion (${reached1RBeforeStopCount} reached >=1.0R) before reversing to full stop-out.`,
      });
    }

    // 5. No session restriction vs weakest session
    if (weakestSess && weakestSess.totalNetR < -3.0) {
      contributingParameters.push({
        parameter: 'Session Filtering (Unfiltered 24h Window)',
        currentValue: 'All sessions active',
        impact: 'NEGATIVE',
        evidence: `${weakestSess.label} alone lost ${weakestSess.totalNetR.toFixed(2)}R across ${weakestSess.trades} trades (${weakestSess.winRatePct?.toFixed(0) ?? '—'}% win rate).`,
      });
    }

    // 6. EMA enforcement if SUPPORTING allowed counter-EMA entries
    const counterEmaLosses = losses.filter((t) =>
      t.ruleChecklist.some((c) => c.id === 'EMA_CONFLUENCE' && !c.passed)
    );
    if (counterEmaLosses.length >= 3) {
      const emaLossR = round2(counterEmaLosses.reduce((a, t) => a + (t.netR ?? 0), 0));
      contributingParameters.push({
        parameter: `emaEnforcement (${strategy.rules.emaEnforcement} · EMA${strategy.rules.emaFastPeriod}/${strategy.rules.emaSlowPeriod})`,
        currentValue: `${strategy.rules.emaEnforcement}`,
        impact: 'NEGATIVE',
        evidence: `${counterEmaLosses.length} counter-EMA losing entries accounted for ${emaLossR.toFixed(2)}R of drawdown.`,
      });
    }
  } else if (closed.length < 15) {
    contributingParameters.push({
      parameter: 'Sample Coverage',
      currentValue: `${closed.length} closed trades`,
      impact: 'INSUFFICIENT_DATA',
      evidence: 'Too few closed trades to isolate individual rule parameters with statistical confidence.',
    });
  }

  // Primary Root Cause classification from quantitative trade behavior
  const isUnprofitable =
    closed.length > 0 && ((metrics.expectancyR ?? 0) <= 0 || (metrics.profitFactor ?? 0) < 1.0 || metrics.totalNetR <= 0);

  let primaryLossDriver: FailureRootDriver = 'NO_NET_LOSS';
  if (!isUnprofitable && closed.length >= 30) {
    primaryLossDriver = 'NO_NET_LOSS';
  } else if (closed.length < 30 && !isUnprofitable) {
    primaryLossDriver = 'SMALL_SAMPLE_NOISE';
  } else if (closed.length === 0) {
    primaryLossDriver = 'SMALL_SAMPLE_NOISE';
  } else if (overtradingFlag) {
    primaryLossDriver = 'OVERTRADING_LOW_QUALITY';
  } else if (
    transitionalTrades >= closed.length * 0.25 &&
    transitionalNetR <= metrics.totalNetR * 0.45 &&
    transitionalNetR < -2.0
  ) {
    primaryLossDriver = 'ADVERSE_MARKET_CONDITIONS';
  } else if ((reachedFavorableThenStoppedPct ?? 0) >= 35) {
    primaryLossDriver = 'PREMATURE_STOP_LOSS';
  } else if ((quickAdverseStopsPct ?? 0) >= 40) {
    primaryLossDriver = 'POOR_ENTRY_TIMING';
  } else if (
    (costShareOfNetLossPct !== null && costShareOfNetLossPct >= 30) ||
    (metrics.avgAchievedRR !== null && metrics.avgPlannedRR !== null && metrics.avgAchievedRR < metrics.avgPlannedRR * 0.8)
  ) {
    primaryLossDriver = 'WEAK_REWARD_TO_RISK_OR_COSTS';
  } else {
    primaryLossDriver = 'POOR_ENTRY_TIMING';
  }

  const wrPart =
    metrics.winRatePct !== null && requiredBreakevenWinRatePct !== null
      ? `Actual win rate (${metrics.winRatePct.toFixed(1)}%) trailed the ~${requiredBreakevenWinRatePct.toFixed(1)}% breakeven rate required at achieved 1:${metrics.avgAchievedRR?.toFixed(2) ?? '—'} R:R.`
      : '';
  const whyLostMoney =
    closed.length === 0
      ? '0 closed trades triggered under the current strategy rules, preventing expectancy or edge calculation.'
      : !isUnprofitable
        ? `Strategy finished net positive (${metrics.totalNetR >= 0 ? '+' : ''}${metrics.totalNetR.toFixed(2)}R, ${wins.length}W/${losses.length}L, PF ${metrics.profitFactor?.toFixed(2) ?? '—'}) after ${metrics.totalCostR.toFixed(2)}R ECN costs.`
        : `Across ${closed.length} closed trades (${wins.length}W/${losses.length}L), gross profit (+${metrics.grossProfitR.toFixed(2)}R) was outweighed by gross losses (-${metrics.grossLossR.toFixed(2)}R) and ${metrics.totalCostR.toFixed(2)}R modeled ECN friction, yielding ${metrics.totalNetR.toFixed(2)}R (${metrics.netReturnPct.toFixed(2)}%). ${wrPart} ` +
          `${quickAdverseStopsCount}/${losses.length} losses stalled immediately (MFE < 0.25R within 4 bars), while ${reached1RBeforeStopCount} reached >= +1.0R before stopping out.`;

  return {
    generatedAtUtc,
    strategyId: strategy.id,
    strategyVersion: strategy.version,
    isFailedOrUnprofitable: isUnprofitable,
    primaryLossDriver,
    whyLostMoney: whyLostMoney.trim(),
    lossBreakdown: {
      totalClosedTrades: closed.length,
      totalLosses: losses.length,
      quickAdverseStopsCount,
      quickAdverseStopsPct,
      reachedFavorableThenStoppedCount,
      reachedFavorableThenStoppedPct,
      reached1RBeforeStopCount,
      totalGrossR: metrics.totalGrossR,
      totalCostR: metrics.totalCostR,
      costShareOfNetLossPct,
      avgPlannedRR: metrics.avgPlannedRR,
      avgAchievedRR: metrics.avgAchievedRR,
      actualWinRatePct: metrics.winRatePct,
      requiredBreakevenWinRatePct,
      winRateShortfallPct,
    },
    marketConditionsDiagnosis: {
      trendingTrades,
      trendingNetR,
      trendingExpectancyR,
      rangingTrades,
      rangingNetR,
      rangingExpectancyR,
      transitionalTrades,
      transitionalNetR,
      transitionalExpectancyR,
      betterMarketType,
      summary: marketSummary,
    },
    sessionDiagnosis: {
      weakestSession: weakestSess?.label ?? null,
      weakestSessionNetR: weakestSess?.totalNetR ?? null,
      weakestSessionExpectancyR: weakestSess?.expectancyR ?? null,
      strongestSession: strongestSess?.label ?? null,
      strongestSessionNetR: strongestSess?.totalNetR ?? null,
      summary: sessionSummary,
    },
    economicNewsConcentration,
    entryFrequencyDiagnosis: {
      tradesPerMonth: metrics.tradesPerMonth,
      tradesPerWeek: metrics.tradesPerWeek,
      avgHoldingBars: metrics.avgHoldingBars,
      baselineTradesPerMonth: baseFreqMo,
      overtradingFlag,
      summary: entryFreqSummary,
    },
    contributingParameters,
  };
}

// ============================================================================
// 2. MULTI-FACTOR OPTIMIZER SCORING & 5-STAGE VALIDATION GATE
// ============================================================================

export function evaluateMultiFactorValidation(params: {
  strategy: StrategyVersion;
  fullMetrics: PerformanceMetrics;
  inSampleMetrics: PerformanceMetrics;
  outOfSampleMetrics: PerformanceMetrics;
  walkForwardFolds: ReadonlyArray<WalkForwardFoldResult>;
  walkForwardAvgOosExpectancyR: number | null;
  oosRetentionPct: number | null;
  overfittingRisk: StrategyComparisonRow['overfittingRisk'];
  diagnosis: StrategyDiagnosisReport;
  hasSeparateIsOosSplit?: boolean;
}): ValidationSuiteResult {
  const {
    fullMetrics,
    inSampleMetrics,
    outOfSampleMetrics,
    walkForwardFolds,
    walkForwardAvgOosExpectancyR,
    oosRetentionPct,
    overfittingRisk,
    diagnosis,
    hasSeparateIsOosSplit = true,
  } = params;

  const fullTrades = fullMetrics.totalClosedTrades;
  const fullExp = fullMetrics.expectancyR ?? -99;
  const fullPf = fullMetrics.profitFactor ?? 0;
  const isTrades = inSampleMetrics.totalClosedTrades;
  const isExp = inSampleMetrics.expectancyR ?? 0;
  const isPf = inSampleMetrics.profitFactor ?? 0;
  const oosTrades = outOfSampleMetrics.totalClosedTrades;
  const oosExp = outOfSampleMetrics.expectancyR ?? -99;
  const oosPf = outOfSampleMetrics.profitFactor ?? 0;

  // STAGE 1: In-Sample Testing (Training Scope Only — NEVER passes strategy alone)
  const inSamplePositive =
    hasSeparateIsOosSplit && isTrades >= 15 && isExp > 0 && isPf >= 1.05;
  const stage1Status: ValidationCheckStatus = !hasSeparateIsOosSplit || isTrades < 15
    ? 'INSUFFICIENT_DATA'
    : inSamplePositive
      ? 'PASS'
      : 'FAIL';
  const stage1: ValidationStageResult = {
    stageKey: 'IN_SAMPLE',
    stageNumber: 1,
    title: 'In-Sample Training Performance',
    scope: 'TRAINING',
    status: stage1Status,
    summary: hasSeparateIsOosSplit
      ? `IS: ${isTrades} trades · PF ${inSampleMetrics.profitFactor?.toFixed(2) ?? '—'} · Exp ${inSampleMetrics.expectancyR !== null ? `${inSampleMetrics.expectancyR >= 0 ? '+' : ''}${inSampleMetrics.expectancyR.toFixed(2)}R` : '—'} · Net ${inSampleMetrics.totalNetR >= 0 ? '+' : ''}${inSampleMetrics.totalNetR.toFixed(2)}R`
      : 'Run in Compare & WF to separate 70% training vs 30% out-of-sample bars.',
    detail:
      'Training window only: profitable In-Sample numbers alone cannot pass validation or approve a strategy.',
  };

  // STAGE 2: Out-of-Sample Testing (>= 30 OOS trades, OOS Exp > 0, OOS PF >= 1.0, retention >= 50%)
  let stage2Status: ValidationCheckStatus = 'INSUFFICIENT_DATA';
  if (!hasSeparateIsOosSplit) {
    stage2Status = 'INSUFFICIENT_DATA';
  } else if (oosTrades >= 10 && (oosExp <= 0 || oosPf < 1.0 || overfittingRisk === 'HIGH')) {
    stage2Status = 'FAIL';
  } else if (oosTrades < 30) {
    stage2Status = 'INSUFFICIENT_DATA';
  } else if (oosExp > 0 && oosPf >= 1.0 && overfittingRisk !== 'HIGH') {
    stage2Status = 'PASS';
  } else {
    stage2Status = 'FAIL';
  }
  const stage2: ValidationStageResult = {
    stageKey: 'OUT_OF_SAMPLE',
    stageNumber: 2,
    title: 'Out-of-Sample Validation (>= 30 OOS Trades)',
    scope: 'VALIDATION',
    status: stage2Status,
    summary: hasSeparateIsOosSplit
      ? `OOS: ${oosTrades} trades · PF ${outOfSampleMetrics.profitFactor?.toFixed(2) ?? '—'} · Exp ${outOfSampleMetrics.expectancyR !== null ? `${outOfSampleMetrics.expectancyR >= 0 ? '+' : ''}${outOfSampleMetrics.expectancyR.toFixed(2)}R` : '—'} · Retention ${oosRetentionPct !== null ? `${oosRetentionPct.toFixed(0)}%` : '—'}`
      : 'Standalone replay did not split Out-of-Sample validation bars.',
    detail:
      stage2Status === 'PASS'
        ? 'Unseen validation split retained positive expectancy and profit factor >= 1.0 across >= 30 OOS trades.'
        : oosTrades < 30 && stage2Status === 'INSUFFICIENT_DATA'
          ? `Only ${oosTrades} unseen OOS trade(s) captured (< 30 OOS threshold required before validation can pass).`
          : 'Unseen validation split failed to hold positive expectancy / PF >= 1.0.',
  };

  // STAGE 3: Walk-Forward Validation (Chronological Folds)
  const validFolds = walkForwardFolds.filter((f) => f.testTrades > 0);
  const positiveFolds = validFolds.filter((f) => (f.testExpectancyR ?? -1) > 0);
  const worstFoldExp =
    validFolds.length > 0
      ? Math.min(...validFolds.map((f) => f.testExpectancyR ?? -99))
      : null;
  let stage3Status: ValidationCheckStatus = 'INSUFFICIENT_DATA';
  if (!hasSeparateIsOosSplit || walkForwardFolds.length < 3 || validFolds.length < 2) {
    stage3Status = 'INSUFFICIENT_DATA';
  } else if (
    positiveFolds.length >= Math.ceil(validFolds.length * 0.66) &&
    (walkForwardAvgOosExpectancyR ?? -1) > 0 &&
    (worstFoldExp ?? -99) >= -0.2
  ) {
    stage3Status = 'PASS';
  } else {
    stage3Status = 'FAIL';
  }
  const stage3: ValidationStageResult = {
    stageKey: 'WALK_FORWARD',
    stageNumber: 3,
    title: 'Walk-Forward Stability',
    scope: 'VALIDATION',
    status: stage3Status,
    summary:
      walkForwardFolds.length > 0
        ? `${positiveFolds.length}/${validFolds.length} folds positive · Avg OOS ${walkForwardAvgOosExpectancyR !== null ? `${walkForwardAvgOosExpectancyR >= 0 ? '+' : ''}${walkForwardAvgOosExpectancyR.toFixed(2)}R` : '—'} · Worst ${worstFoldExp !== null ? `${worstFoldExp >= 0 ? '+' : ''}${worstFoldExp.toFixed(2)}R` : '—'}`
        : 'Walk-forward folds not computed.',
    detail:
      stage3Status === 'PASS'
        ? 'Majority of chronological walk-forward folds stayed constructive with controlled worst-fold dip.'
        : 'Walk-forward test folds were negative or unstable across rolling historical regimes.',
  };

  // STAGE 4: Drawdown Analysis
  const ddContained =
    fullTrades > 0 &&
    fullMetrics.maxDrawdownPct <= 20.0 &&
    fullMetrics.maxDrawdownR <= 15.0 &&
    fullMetrics.maxConsecutiveLosses <= 12;
  const stage4Status: ValidationCheckStatus =
    fullTrades === 0
      ? 'INSUFFICIENT_DATA'
      : ddContained
        ? 'PASS'
        : 'FAIL';
  const stage4: ValidationStageResult = {
    stageKey: 'DRAWDOWN',
    stageNumber: 4,
    title: 'Drawdown & Streak Risk Audit',
    scope: 'VALIDATION',
    status: stage4Status,
    summary:
      fullTrades > 0
        ? `Max DD -${fullMetrics.maxDrawdownR.toFixed(2)}R (-${fullMetrics.maxDrawdownPct.toFixed(1)}%) · Worst Streak ${fullMetrics.maxConsecutiveLosses}L`
        : 'No trades executed to bound drawdown.',
    detail:
      stage4Status === 'PASS'
        ? 'Drawdown depth (<= 20% & <= 15R) and losing streak remained within acceptable risk bounds.'
        : 'Excessive peak-to-trough drawdown or severe losing streak risk exceeded thresholds.',
  };

  // STAGE 5: Performance Consistency Checks (PF >= 1.05, Exp > 0, sample >= 30, regime/session balance)
  const sessionPosMax = Math.max(0, ...fullMetrics.bySession.map((s) => s.totalNetR));
  const regimePosMax = Math.max(0, ...fullMetrics.byRegime.map((r) => r.totalNetR));
  const singleSessionReliant =
    fullMetrics.totalNetR > 0 && sessionPosMax / Math.max(0.01, fullMetrics.totalNetR) > 0.8;
  const singleRegimeReliant =
    fullMetrics.totalNetR > 0 && regimePosMax / Math.max(0.01, fullMetrics.totalNetR) > 0.85;

  let stage5Status: ValidationCheckStatus = 'INSUFFICIENT_DATA';
  if (fullTrades === 0) {
    stage5Status = 'INSUFFICIENT_DATA';
  } else if (fullExp <= 0 || fullPf < 1.0 || fullMetrics.totalNetR <= 0) {
    stage5Status = 'FAIL';
  } else if (fullTrades < 30) {
    stage5Status = 'INSUFFICIENT_DATA';
  } else if (!singleSessionReliant && !singleRegimeReliant && fullPf >= 1.05) {
    stage5Status = 'PASS';
  } else {
    stage5Status = 'FAIL';
  }
  const stage5: ValidationStageResult = {
    stageKey: 'CONSISTENCY',
    stageNumber: 5,
    title: 'Edge, Profit Factor & Condition Consistency',
    scope: 'VALIDATION',
    status: stage5Status,
    summary:
      fullTrades > 0
        ? `Trades ${fullTrades} · PF ${fullMetrics.profitFactor?.toFixed(2) ?? '—'} · Exp ${fullMetrics.expectancyR !== null ? `${fullMetrics.expectancyR >= 0 ? '+' : ''}${fullMetrics.expectancyR.toFixed(2)}R` : '—'} · Req WR ${diagnosis.lossBreakdown.requiredBreakevenWinRatePct?.toFixed(1) ?? '—'}% vs ${fullMetrics.winRatePct?.toFixed(1) ?? '—'}%`
        : 'No closed trades.',
    detail:
      stage5Status === 'PASS'
        ? 'Positive expectancy (> 0R), PF >= 1.05, >= 30 trades, and diversified session/regime returns.'
        : fullTrades < 30 && fullExp > 0
          ? `Fewer than 30 completed trades (${fullTrades}) — consistency unproven.`
          : 'Failed profitability/consistency criteria (expectancy <= 0, PF < 1.0, or single-condition concentration).',
  };

  const stages = [stage1, stage2, stage3, stage4, stage5];

  // Multi-Factor Composite Quality Score (0..100) — NEVER ranks solely on highest net return!
  const rawEdgeScore =
    fullTrades === 0
      ? 0
      : round2(
          clamp(
            (fullPf >= 1 ? Math.min(2.2, fullPf) - 0.8 : Math.max(0, fullPf * 0.5)) * 10 +
              clamp((fullExp + 0.3) * 15, 0, 12),
            0,
            25
          )
        );
  const oosValidationScore =
    !hasSeparateIsOosSplit || oosTrades === 0
      ? 0
      : round2(
          clamp(
            (oosPf >= 1 ? Math.min(2.2, oosPf) - 0.8 : Math.max(0, oosPf * 0.45)) * 10 +
              clamp((oosExp + 0.3) * 15, 0, 12),
            0,
            25
          )
        );
  const wfRatio = validFolds.length > 0 ? positiveFolds.length / validFolds.length : 0;
  const walkForwardScore =
    validFolds.length === 0
      ? 0
      : round2(
          clamp(
            wfRatio * 10 + clamp(((walkForwardAvgOosExpectancyR ?? -0.5) + 0.3) * 8, 0, 5),
            0,
            15
          )
        );
  const ddPenaltyRatio =
    fullTrades === 0 ? 1 : clamp(fullMetrics.maxDrawdownPct / 30, 0, 1);
  const recoveryFactor =
    fullMetrics.maxDrawdownR > 0
      ? clamp(fullMetrics.totalNetR / fullMetrics.maxDrawdownR, 0, 2) / 2
      : 0;
  const riskAdjustedScore =
    fullTrades === 0
      ? 0
      : round2(clamp((1 - ddPenaltyRatio) * 10 + recoveryFactor * 5, 0, 15));
  const consistencyScore =
    fullTrades === 0
      ? 0
      : round2(
          clamp(
            (diagnosis.marketConditionsDiagnosis.trendingNetR > 0 ? 4 : 1) +
              (!singleSessionReliant && !singleRegimeReliant ? 4 : 1) +
              (metricsBalancedDirection(fullMetrics) ? 2 : 0),
            0,
            10
          )
        );
  const wrMargin = diagnosis.lossBreakdown.winRateShortfallPct ?? -15;
  const rewardToRiskScore =
    fullTrades === 0
      ? 0
      : round2(clamp((fullMetrics.avgAchievedRR ?? 0) * 1.8 + clamp(wrMargin + 5, 0, 4), 0, 6));
  const sampleSizeScore = round2(
    clamp((Math.min(fullTrades, 60) / 60) * 2 + (Math.min(oosTrades, 30) / 30) * 2, 0, 4)
  );

  // Explicit Penalties against risk, low trades, or overfitting
  const penalties: MultiFactorScorePenalty[] = [];
  let hardDisqualified = false;
  let disqualifiedReason: string | null = null;

  if (fullTrades > 0 && (fullExp <= 0 || fullPf < 1.0)) {
    hardDisqualified = true;
    disqualifiedReason = 'Negative expectancy or Profit Factor below 1.0.';
    penalties.push({
      code: 'NEGATIVE_EXPECTANCY_OR_PF',
      label: 'Negative Edge / PF < 1.0',
      points: 35,
      reason: `Full expectancy ${fullExp.toFixed(2)}R and PF ${fullPf.toFixed(2)} fail profitability gate.`,
    });
  }
  if (hasSeparateIsOosSplit && oosTrades >= 10 && (oosExp <= 0 || oosPf < 1.0)) {
    hardDisqualified = true;
    disqualifiedReason =
      disqualifiedReason ?? 'Out-of-sample expectancy <= 0 or OOS Profit Factor < 1.0.';
    penalties.push({
      code: 'OOS_FAILURE',
      label: 'Out-of-Sample Failure',
      points: 25,
      reason: `OOS expectancy (${oosExp.toFixed(2)}R) or OOS PF (${oosPf.toFixed(2)}) failed unseen validation.`,
    });
  }
  if (hasSeparateIsOosSplit && isExp > 0.05 && oosExp <= 0 && oosTrades > 0) {
    hardDisqualified = true;
    penalties.push({
      code: 'IS_OVERFITTING',
      label: 'In-Sample Overfit Decay',
      points: 20,
      reason: `Positive In-Sample (${isExp.toFixed(2)}R) turned negative Out-of-Sample (${oosExp.toFixed(2)}R).`,
    });
  }
  if (fullTrades < 30 || (hasSeparateIsOosSplit && oosTrades < 30)) {
    penalties.push({
      code: 'SMALL_SAMPLE',
      label: 'Insufficient Sample Size',
      points: 18,
      reason: `Sample is ${fullTrades} full / ${oosTrades} OOS trades (requires >= 30 full & >= 30 OOS).`,
    });
  }
  if (fullTrades > 0 && (fullMetrics.maxDrawdownPct > 20 || fullMetrics.maxDrawdownR > 15)) {
    penalties.push({
      code: 'EXCESSIVE_RISK',
      label: 'Excessive Drawdown Risk',
      points: 15,
      reason: `Drawdown reached -${fullMetrics.maxDrawdownR.toFixed(2)}R (-${fullMetrics.maxDrawdownPct.toFixed(1)}%).`,
    });
  }
  if (singleSessionReliant || singleRegimeReliant) {
    penalties.push({
      code: 'CONDITION_CONCENTRATION',
      label: 'Single-Condition Reliance',
      points: 10,
      reason: 'Returns rely disproportionately on a single session or market regime.',
    });
  }
  if (
    hasSeparateIsOosSplit &&
    validFolds.length >= 2 &&
    (positiveFolds.length < Math.ceil(validFolds.length * 0.66) ||
      (walkForwardAvgOosExpectancyR ?? -1) <= 0)
  ) {
    penalties.push({
      code: 'WALK_FORWARD_INSTABILITY',
      label: 'Walk-Forward Instability',
      points: 12,
      reason: `Only ${positiveFolds.length}/${validFolds.length} WF test folds stayed positive.`,
    });
  }

  const rawTotal =
    rawEdgeScore +
    oosValidationScore +
    walkForwardScore +
    riskAdjustedScore +
    consistencyScore +
    rewardToRiskScore +
    sampleSizeScore;
  const totalPenaltyPoints = penalties.reduce((acc, p) => acc + p.points, 0);
  let compositeScore = round2(clamp(rawTotal - totalPenaltyPoints, 0, 100));
  if (hardDisqualified) {
    compositeScore = Math.min(compositeScore, 39.0);
  } else if (fullTrades < 30 || (hasSeparateIsOosSplit && oosTrades < 30)) {
    compositeScore = Math.min(compositeScore, 49.0);
  }

  const blockingReasons: string[] = [];
  if (fullTrades === 0) blockingReasons.push('0 completed trades recorded');
  if (fullTrades > 0 && fullExp <= 0) blockingReasons.push(`Negative/zero expectancy (${fullExp.toFixed(2)}R)`);
  if (fullTrades > 0 && fullPf < 1.0) blockingReasons.push(`Profit Factor below 1.0 (${fullPf.toFixed(2)})`);
  if (stage2Status === 'FAIL') blockingReasons.push('Out-of-Sample validation failed');
  if (stage2Status === 'INSUFFICIENT_DATA') blockingReasons.push(`OOS sample < 30 trades (${oosTrades})`);
  if (stage3Status === 'FAIL') blockingReasons.push('Walk-Forward stability failed');
  if (stage4Status === 'FAIL') blockingReasons.push(`Excessive drawdown (-${fullMetrics.maxDrawdownPct.toFixed(1)}%)`);
  if (stage5Status === 'FAIL' && fullExp > 0 && fullPf >= 1.0) {
    blockingReasons.push('Failed consistency / diversification check');
  }
  if (fullTrades > 0 && fullTrades < 30) blockingReasons.push(`Total trades < 30 (${fullTrades})`);

  const validationStagesPassed =
    stage2Status === 'PASS' &&
    stage3Status === 'PASS' &&
    stage4Status === 'PASS' &&
    stage5Status === 'PASS' &&
    !hardDisqualified &&
    fullExp > 0 &&
    fullPf >= 1.0 &&
    oosExp > 0 &&
    oosPf >= 1.0;

  let recommendedGateStatus: StrategyPromotionStatus = 'RESEARCH';
  if (validationStagesPassed) {
    recommendedGateStatus = 'AWAITING_APPROVAL';
  } else if (
    hardDisqualified ||
    stage2Status === 'FAIL' ||
    stage3Status === 'FAIL' ||
    stage4Status === 'FAIL' ||
    (stage5Status === 'FAIL' && fullTrades >= 10)
  ) {
    recommendedGateStatus = 'FAILED';
  } else {
    recommendedGateStatus = 'RESEARCH';
  }

  return {
    passedValidation: validationStagesPassed,
    recommendedGateStatus,
    hardDisqualified,
    blockingReasons,
    stages,
    trainingSummary: stage1.summary,
    validationSummary: validationStagesPassed
      ? `Passed all 4 post-IS validation gates (OOS, WF, Drawdown, Consistency) with Multi-Factor Score ${compositeScore.toFixed(1)}/100.`
      : `Failed/Blocked (${blockingReasons.slice(0, 3).join('; ') || 'Insufficient validation evidence'}).`,
    score: {
      compositeScore,
      rawEdgeScore,
      riskAdjustedScore,
      rewardToRiskScore,
      sampleSizeScore,
      oosValidationScore,
      walkForwardScore,
      consistencyScore,
      penalties,
      totalPenaltyPoints,
      disqualifiedReason,
    },
  };
}

function metricsBalancedDirection(m: PerformanceMetrics): boolean {
  const buy = m.byDirection.find((d) => d.key === 'BUY');
  const sell = m.byDirection.find((d) => d.key === 'SELL');
  if (!buy || !sell) return true;
  if (buy.trades >= 5 && (buy.totalNetR ?? 0) < -10) return false;
  if (sell.trades >= 5 && (sell.totalNetR ?? 0) < -10) return false;
  return true;
}

// ============================================================================
// 3. FINAL STRUCTURED STRATEGY CONCLUSION (EXACT 6 REQUIRED FIELDS)
// ============================================================================

export function buildFinalStrategyConclusion(params: {
  strategy: StrategyVersion;
  fullMetrics: PerformanceMetrics;
  outOfSampleMetrics?: PerformanceMetrics | null;
  inSampleMetrics?: PerformanceMetrics | null;
  diagnosis: StrategyDiagnosisReport;
  validationAudit: ValidationSuiteResult;
  promotionStatus: StrategyPromotionStatus;
  baselineStrategyId?: string | null;
}): FinalStrategyConclusion {
  const {
    strategy,
    fullMetrics,
    outOfSampleMetrics,
    inSampleMetrics,
    diagnosis,
    validationAudit,
    promotionStatus,
    baselineStrategyId,
  } = params;

  const isBaseline =
    strategy.id === baselineStrategyId ||
    strategy.id === EXPERIMENT_001_STRATEGY_ID ||
    strategy.optimizationRole === 'BASELINE';

  const trades = fullMetrics.totalClosedTrades;
  const pf = fullMetrics.profitFactor;
  const exp = fullMetrics.expectancyR;
  const oosTrades = outOfSampleMetrics?.totalClosedTrades ?? 0;
  const oosExp = outOfSampleMetrics?.expectancyR ?? null;
  const oosPf = outOfSampleMetrics?.profitFactor ?? null;

  const clearlyUnprofitable =
    trades >= 10 &&
    ((exp !== null && exp <= 0) ||
      (pf !== null && pf < 1.0) ||
      fullMetrics.totalNetR <= 0 ||
      (oosTrades >= 10 && oosExp !== null && oosExp <= 0) ||
      (oosTrades >= 10 && oosPf !== null && oosPf < 1.0));

  const overallVerdict: FinalStrategyConclusion['overallVerdict'] =
    validationAudit.passedValidation && exp !== null && exp > 0 && pf !== null && pf >= 1.0
      ? 'PROFITABLE'
      : clearlyUnprofitable
        ? 'UNPROFITABLE'
        : trades < 30 || (outOfSampleMetrics ? oosTrades < 30 : true)
          ? 'INCONCLUSIVE'
          : 'UNPROFITABLE';

  const performance =
    trades === 0
      ? `${strategy.name} (${strategy.version}) generated 0 completed trades across the evaluated window; no return or profit factor was achieved.`
      : `${strategy.name} (${strategy.version}): ${trades} trades, ${fullMetrics.winRatePct?.toFixed(2) ?? '—'}% win rate, profit factor ${pf?.toFixed(2) ?? '—'}, expectancy ${exp !== null ? `${exp >= 0 ? '+' : ''}${exp.toFixed(2)}R` : '—'}, net return ${fullMetrics.netReturnPct >= 0 ? '+' : ''}${fullMetrics.netReturnPct.toFixed(2)}% (${fullMetrics.totalNetR >= 0 ? '+' : ''}${fullMetrics.totalNetR.toFixed(2)}R), max drawdown -${fullMetrics.maxDrawdownPct.toFixed(2)}% (-${fullMetrics.maxDrawdownR.toFixed(2)}R)` +
        (outOfSampleMetrics && inSampleMetrics
          ? `. Training IS: ${inSampleMetrics.expectancyR !== null ? `${inSampleMetrics.expectancyR >= 0 ? '+' : ''}${inSampleMetrics.expectancyR.toFixed(2)}R` : '—'} (${inSampleMetrics.totalClosedTrades}t) vs Validation OOS: ${oosExp !== null ? `${oosExp >= 0 ? '+' : ''}${oosExp.toFixed(2)}R` : '—'} (${oosTrades}t, PF ${oosPf?.toFixed(2) ?? '—'}).`
          : '.');

  let mainWeakness = diagnosis.whyLostMoney;
  if (overallVerdict === 'INCONCLUSIVE' && trades < 30) {
    mainWeakness = `Insufficient trade sample (${trades} trades; minimum 30 completed trades required for reliable validation) — cannot confirm repeatability.`;
  } else if (diagnosis.contributingParameters.length > 0 && overallVerdict === 'UNPROFITABLE') {
    mainWeakness = `${diagnosis.contributingParameters[0].evidence} ${diagnosis.sessionDiagnosis.weakestSession ? `Weakest session: ${diagnosis.sessionDiagnosis.weakestSession} (${diagnosis.sessionDiagnosis.weakestSessionNetR?.toFixed(2) ?? '0.00'}R).` : ''}`.trim();
  } else if (overallVerdict === 'PROFITABLE') {
    mainWeakness =
      'Historical replay omits verified macro news timestamps and must prove live parity on forward Paper Desk bars without overfitting.';
  }

  let improvementRequired = '';
  if (overallVerdict === 'PROFITABLE') {
    improvementRequired =
      'Run forward Paper Desk validation to confirm real-time fill slippage and spread parity before any live eligibility review.';
  } else if (trades < 30) {
    improvementRequired =
      'Expand verified historical bar coverage or test less restrictive rule combinations without degrading structural alignment or risk-to-reward.';
  } else {
    const parts: string[] = [];
    if (diagnosis.marketConditionsDiagnosis.transitionalNetR < -2.0) {
      parts.push(
        `block or tighten entry confirmation during Transitional / choppy regimes (${diagnosis.marketConditionsDiagnosis.transitionalNetR.toFixed(2)}R loss)`
      );
    }
    if (
      diagnosis.sessionDiagnosis.weakestSession &&
      (diagnosis.sessionDiagnosis.weakestSessionNetR ?? 0) < -3.0
    ) {
      parts.push(
        `investigate session filtering around ${diagnosis.sessionDiagnosis.weakestSession} (${diagnosis.sessionDiagnosis.weakestSessionNetR?.toFixed(2)}R)`
      );
    }
    if (diagnosis.lossBreakdown.reached1RBeforeStopCount >= 3) {
      parts.push(
        `test breakeven / partial management after +1.0R (${diagnosis.lossBreakdown.reached1RBeforeStopCount} losing trades hit >=+1.0R before stopping out)`
      );
    }
    if (
      diagnosis.lossBreakdown.quickAdverseStopsPct !== null &&
      diagnosis.lossBreakdown.quickAdverseStopsPct >= 35
    ) {
      parts.push(
        `tighten immediate entry confirmation timing (${diagnosis.lossBreakdown.quickAdverseStopsPct.toFixed(0)}% of losses reversed within <=4 bars with <0.25R MFE)`
      );
    }
    improvementRequired =
      parts.length > 0
        ? `Investigate hypotheses that ${parts.join('; ')}. Verify against >=30 unseen OOS trades.`
        : 'Investigate entry trigger precision, trend/regime separation, and stop-loss placement across unseen OOS splits.';
  }

  const statusMeta = PROMOTION_STATUS_META[promotionStatus];
  const validationStatus = validationAudit.passedValidation
    ? `PASSED all validation gates (Score ${validationAudit.score.compositeScore.toFixed(1)}/100) — Status: ${statusMeta.label}`
    : `FAILED promotion gate (${validationAudit.blockingReasons.slice(0, 3).join('; ') || 'Validation requirements unmet'}) — Status: ${statusMeta.label}`;

  let recommendedAction: FinalStrategyConclusion['recommendedAction'] = 'Continue research';
  let actionCategory: FinalStrategyConclusion['actionCategory'] = 'CONTINUE_RESEARCH';

  if (validationAudit.passedValidation && overallVerdict === 'PROFITABLE') {
    recommendedAction = 'Proceed to paper testing (manual approval required)';
    actionCategory = 'PROCEED_TO_PAPER';
  } else if (overallVerdict === 'UNPROFITABLE' && !isBaseline) {
    recommendedAction = 'Reject — keep unpromoted and preserve V0 Baseline unchanged';
    actionCategory = 'REJECT';
  } else {
    recommendedAction = isBaseline
      ? 'Continue research — keep V0 unmodified as Paper Desk control while investigating filters'
      : 'Continue research — insufficient or unvalidated sample';
    actionCategory = 'CONTINUE_RESEARCH';
  }

  return {
    overallVerdict,
    performance,
    mainWeakness,
    improvementRequired,
    validationStatus,
    recommendedAction,
    actionCategory,
  };
}

export function buildOverallComparisonConclusion(params: {
  rows: ReadonlyArray<StrategyComparisonRow>;
  commonBars: number;
  inSamplePct: number;
  outOfSamplePct: number;
  foldCount: number;
  baselineStrategyId: string | null;
}): FinalStrategyConclusion {
  const { rows, commonBars, inSamplePct, outOfSamplePct, foldCount, baselineStrategyId } = params;
  if (rows.length === 0) {
    return {
      overallVerdict: 'INCONCLUSIVE',
      performance: 'No strategies have been compared yet.',
      mainWeakness: 'Comparison matrix has not been executed.',
      improvementRequired: 'Load verified historical data and run Comparison & Walk-Forward.',
      validationStatus: 'FAILED / NOT RUN',
      recommendedAction: 'Continue research',
      actionCategory: 'CONTINUE_RESEARCH',
    };
  }

  const rankedByQuality = [...rows].sort(
    (a, b) =>
      b.validationAudit.score.compositeScore - a.validationAudit.score.compositeScore
  );
  const top = rankedByQuality[0];
  const baseline =
    rows.find((r) => r.strategy.id === baselineStrategyId || r.strategy.optimizationRole === 'BASELINE') ??
    rows[0];
  const anyValidatedCandidate = rows.some(
    (r) => r.strategy.id !== baseline.strategy.id && r.validationAudit.passedValidation
  );
  const allUnprofitable = rows.every(
    (r) =>
      r.fullMetrics.totalClosedTrades >= 10 &&
      ((r.fullMetrics.expectancyR ?? -1) <= 0 ||
        (r.fullMetrics.profitFactor ?? 0) < 1.0 ||
        (r.outOfSampleMetrics.totalClosedTrades >= 10 &&
          ((r.outOfSampleMetrics.expectancyR ?? -1) <= 0 ||
            (r.outOfSampleMetrics.profitFactor ?? 0) < 1.0)))
  );

  const overallVerdict: FinalStrategyConclusion['overallVerdict'] = anyValidatedCandidate
    ? 'PROFITABLE'
    : allUnprofitable
      ? 'UNPROFITABLE'
      : 'INCONCLUSIVE';

  const summaryBits = rows.map(
    (r) =>
      `${r.strategy.version}: ${r.fullMetrics.totalClosedTrades}t, WR ${r.fullMetrics.winRatePct?.toFixed(2) ?? '—'}%, PF ${r.fullMetrics.profitFactor?.toFixed(2) ?? '—'}, Exp ${r.fullMetrics.expectancyR !== null ? `${r.fullMetrics.expectancyR >= 0 ? '+' : ''}${r.fullMetrics.expectancyR.toFixed(2)}R` : '—'}, Net ${r.fullMetrics.netReturnPct >= 0 ? '+' : ''}${r.fullMetrics.netReturnPct.toFixed(2)}%`
  );

  const performance = `Evaluated ${rows.length} version(s) identically over ${commonBars.toLocaleString()} closed bars (${inSamplePct}% IS / ${outOfSamplePct}% OOS, ${foldCount} WF folds): ${summaryBits.join(' | ')}.`;

  const mainWeakness = anyValidatedCandidate
    ? top.finalConclusion.mainWeakness
    : `Neither ${baseline.strategy.version} nor the tested candidate(s) achieved positive expectancy with Profit Factor >= 1.0 across unseen Out-of-Sample and Walk-Forward validation. ${top.diagnosis.whyLostMoney}`;

  const improvementRequired = anyValidatedCandidate
    ? `Manually review top candidate ${top.strategy.version} in Promotion Gate and run parallel Paper Desk forward evaluation while keeping V0 unchanged.`
    : top.finalConclusion.improvementRequired;

  const validationStatus = anyValidatedCandidate
    ? `PASSED for ${rows
        .filter((r) => r.strategy.id !== baseline.strategy.id && r.validationAudit.passedValidation)
        .map((r) => r.strategy.version)
        .join(', ')} (Awaiting Approval); V0 remains unmodified Paper Desk baseline.`
    : `FAILED — All candidates failed the validation gate; V0 remains the active Paper Desk baseline and candidates remain unpromoted.`;

  const recommendedAction = anyValidatedCandidate
    ? 'Proceed to paper testing (manual owner approval required)'
    : 'Continue research — do NOT promote failing candidates to Paper Desk';

  return {
    overallVerdict,
    performance,
    mainWeakness,
    improvementRequired,
    validationStatus,
    recommendedAction,
    actionCategory: anyValidatedCandidate ? 'PROCEED_TO_PAPER' : 'CONTINUE_RESEARCH',
  };
}

// ============================================================================
// 4. INTELLIGENT FAIL-CLOSED PROMOTION GATE ENGINE
// ============================================================================

export function evaluatePromotionTransition(params: {
  strategy: StrategyVersion;
  targetStatus: StrategyPromotionStatus;
  latestComparisonRow?: StrategyComparisonRow | null;
  latestBacktest?: {
    runId: string;
    metrics: PerformanceMetrics;
    validationAudit?: ValidationSuiteResult;
  } | null;
  paperClosedCountForStrategy?: number;
  paperExpectancyR?: number | null;
  paperProfitFactor?: number | null;
  note?: string;
}): {
  allowed: boolean;
  nextStatus: StrategyPromotionStatus;
  audit: StrategyPromotionRecord;
  errorReason: string | null;
} {
  const {
    strategy,
    targetStatus,
    latestComparisonRow,
    latestBacktest,
    paperClosedCountForStrategy = 0,
    paperExpectancyR = null,
    paperProfitFactor = null,
    note,
  } = params;

  const nowUtc = new Date().toISOString();
  const currentStatus = resolveEffectivePromotionStatus(strategy);
  const auditData = latestComparisonRow?.validationAudit ?? latestBacktest?.validationAudit ?? null;
  const fullMetrics = latestComparisonRow?.fullMetrics ?? latestBacktest?.metrics ?? null;
  const oosMetrics = latestComparisonRow?.outOfSampleMetrics ?? null;

  const blockedReasons: string[] = [];

  if (targetStatus === 'RESEARCH') {
    const audit: StrategyPromotionRecord = {
      status: 'RESEARCH',
      updatedAtUtc: nowUtc,
      updatedBy: 'OWNER_MANUAL',
      gatePassed: false,
      blockedReasons: ['Returned to Research; requires fresh 5-stage validation before approval.'],
      decisionNote: note?.trim() || 'Reset to Research for rule iteration.',
      approvedForPaperAtUtc: null,
      approvedForLiveAtUtc: null,
      evaluatedRunId: latestBacktest?.runId ?? null,
    };
    return { allowed: true, nextStatus: 'RESEARCH', audit, errorReason: null };
  }

  if (targetStatus === 'REJECTED') {
    if (strategy.id === EXPERIMENT_001_STRATEGY_ID || strategy.optimizationRole === 'BASELINE') {
      return {
        allowed: false,
        nextStatus: currentStatus,
        audit: strategy.promotionAudit ?? {
          status: currentStatus,
          updatedAtUtc: nowUtc,
          updatedBy: 'VALIDATION_GATE',
          gatePassed: false,
          blockedReasons: ['V0 Baseline cannot be rejected while serving as Paper Desk control.'],
          decisionNote: 'Baseline preservation rule blocked rejecting V0.',
        },
        errorReason: 'Version 0 Baseline must remain preserved as the active control strategy.',
      };
    }
    const audit: StrategyPromotionRecord = {
      status: 'REJECTED',
      updatedAtUtc: nowUtc,
      updatedBy: 'OWNER_MANUAL',
      gatePassed: false,
      blockedReasons: ['Explicitly rejected; barred from Paper Trading and Live Eligibility.'],
      decisionNote: note?.trim() || 'Candidate manually rejected after validation audit.',
      approvedForPaperAtUtc: null,
      approvedForLiveAtUtc: null,
      evaluatedRunId: latestBacktest?.runId ?? null,
    };
    return { allowed: true, nextStatus: 'REJECTED', audit, errorReason: null };
  }

  if (targetStatus === 'FAILED') {
    const audit: StrategyPromotionRecord = {
      status: 'FAILED',
      updatedAtUtc: nowUtc,
      updatedBy: 'VALIDATION_GATE',
      gatePassed: false,
      blockedReasons: auditData?.blockingReasons ?? ['Failed validation standards.'],
      decisionNote: note?.trim() || 'Failed quantitative validation gate.',
      approvedForPaperAtUtc: null,
      approvedForLiveAtUtc: null,
      evaluatedRunId: latestBacktest?.runId ?? null,
    };
    return { allowed: true, nextStatus: 'FAILED', audit, errorReason: null };
  }

  // Attempting promotion to AWAITING_APPROVAL, PAPER_TRADING, or LIVE_ELIGIBLE must strictly validate!
  if (!auditData || !fullMetrics) {
    blockedReasons.push('No completed full + Out-of-Sample / Walk-Forward validation run found.');
  } else {
    if (!auditData.passedValidation) {
      blockedReasons.push(...auditData.blockingReasons);
    }
    if ((fullMetrics.expectancyR ?? -1) <= 0) {
      blockedReasons.push(
        `Strategy has non-positive expectancy (${fullMetrics.expectancyR?.toFixed(2) ?? 'N/A'}R).`
      );
    }
    if ((fullMetrics.profitFactor ?? 0) < 1.0) {
      blockedReasons.push(
        `Profit Factor is below 1.0 (${fullMetrics.profitFactor?.toFixed(2) ?? 'N/A'}).`
      );
    }
    if (!oosMetrics || oosMetrics.totalClosedTrades < 30) {
      blockedReasons.push(
        `Requires >= 30 Out-of-Sample validation trades (found ${oosMetrics?.totalClosedTrades ?? 0}).`
      );
    } else {
      if ((oosMetrics.expectancyR ?? -1) <= 0) {
        blockedReasons.push(
          `Out-of-Sample expectancy is non-positive (${oosMetrics.expectancyR?.toFixed(2) ?? 'N/A'}R).`
        );
      }
      if ((oosMetrics.profitFactor ?? 0) < 1.0) {
        blockedReasons.push(
          `Out-of-Sample Profit Factor is below 1.0 (${oosMetrics.profitFactor?.toFixed(2) ?? 'N/A'}).`
        );
      }
    }
  }

  if (targetStatus === 'PAPER_TRADING' && currentStatus === 'REJECTED') {
    blockedReasons.push('Rejected strategy cannot bypass directly into Paper Trading; return to Research and re-validate first.');
  }

  if (targetStatus === 'LIVE_ELIGIBLE') {
    if (paperClosedCountForStrategy < 10) {
      blockedReasons.push(
        `Requires >= 10 closed forward Paper Desk trades before Live Eligible status (${paperClosedCountForStrategy} closed).`
      );
    } else if ((paperExpectancyR ?? -1) <= 0 || (paperProfitFactor ?? 0) < 1.0) {
      blockedReasons.push('Forward Paper Trading performance must be positive (Exp > 0R, PF >= 1.0).');
    }
  }

  if (blockedReasons.length > 0) {
    const dedup = Array.from(new Set(blockedReasons));
    const deniedStatus: StrategyPromotionStatus =
      currentStatus === 'REJECTED'
        ? 'REJECTED'
        : currentStatus === 'PAPER_TRADING' && strategy.id === EXPERIMENT_001_STRATEGY_ID
          ? 'PAPER_TRADING'
          : auditData?.recommendedGateStatus === 'FAILED' ||
              (fullMetrics && ((fullMetrics.expectancyR ?? 0) <= 0 || (fullMetrics.profitFactor ?? 0) < 1.0))
            ? 'FAILED'
            : currentStatus;

    return {
      allowed: false,
      nextStatus: deniedStatus,
      audit: {
        status: deniedStatus,
        updatedAtUtc: nowUtc,
        updatedBy: 'VALIDATION_GATE',
        gatePassed: false,
        blockedReasons: dedup,
        decisionNote: `Promotion to ${PROMOTION_STATUS_META[targetStatus].label} BLOCKED: ${dedup.join(' | ')}`,
        approvedForPaperAtUtc: strategy.promotionAudit?.approvedForPaperAtUtc ?? null,
        approvedForLiveAtUtc: strategy.promotionAudit?.approvedForLiveAtUtc ?? null,
        evaluatedRunId: latestBacktest?.runId ?? null,
      },
      errorReason: `Promotion Gate Blocked (${PROMOTION_STATUS_META[targetStatus].label}): ${dedup[0]}`,
    };
  }

  const audit: StrategyPromotionRecord = {
    status: targetStatus,
    updatedAtUtc: nowUtc,
    updatedBy: targetStatus === 'AWAITING_APPROVAL' ? 'VALIDATION_GATE' : 'OWNER_MANUAL',
    gatePassed: true,
    blockedReasons: [],
    decisionNote:
      note?.trim() ||
      (targetStatus === 'LIVE_ELIGIBLE'
        ? 'Manually marked Live Eligible after passing 5-stage validation and positive Paper Desk review (automated live brokerage remains disabled).'
        : targetStatus === 'PAPER_TRADING'
          ? 'Manually approved for Paper Trading after clearing 5-stage validation gate.'
          : 'Passed 5-stage validation gate; awaiting manual owner approval.'),
    approvedForPaperAtUtc:
      targetStatus === 'PAPER_TRADING' || targetStatus === 'LIVE_ELIGIBLE'
        ? strategy.promotionAudit?.approvedForPaperAtUtc ?? nowUtc
        : strategy.promotionAudit?.approvedForPaperAtUtc ?? null,
    approvedForLiveAtUtc: targetStatus === 'LIVE_ELIGIBLE' ? nowUtc : null,
    evaluatedRunId: latestBacktest?.runId ?? null,
  };
  return { allowed: true, nextStatus: targetStatus, audit, errorReason: null };
}

// ============================================================================
// 5. CONTROLLED MULTI-FACTOR OPTIMIZER CANDIDATE SUITE & RANKER
// ============================================================================

export function buildControlledOptimizerCandidates(
  baseStrategy: StrategyVersion
): ReadonlyArray<{
  candidateKey: string;
  label: string;
  parameterDeltaSummary: string;
  strategy: StrategyVersion;
}> {
  const ts = baseStrategy.createdAtUtc;
  const mk = (
    candidateKey: string,
    label: string,
    versionSuffix: string,
    parameterDeltaSummary: string,
    hypothesis: string,
    rulesPatch: Partial<StrategyVersion['rules']>
  ): {
    candidateKey: string;
    label: string;
    parameterDeltaSummary: string;
    strategy: StrategyVersion;
  } => ({
    candidateKey,
    label,
    parameterDeltaSummary,
    strategy: {
      ...baseStrategy,
      id: `opt_grid_${baseStrategy.id}_${candidateKey}`,
      version: `${baseStrategy.version}-${versionSuffix}`,
      name: `${label}`,
      isPreset: false,
      status: 'DRAFT',
      promotionStatus: 'RESEARCH',
      optimizationRole: 'CUSTOM',
      hypothesis,
      changelog: parameterDeltaSummary,
      rules: {
        ...baseStrategy.rules,
        ...rulesPatch,
      },
      createdAtUtc: ts,
      updatedAtUtc: ts,
    },
  });

  return [
    mk(
      'opt_c1_strict_ema_h1',
      'Strict H1 Sweep + Required EMA20/50 Stack',
      'grid-1',
      'liquiditySweepMode=H1_SWEEP_REQUIRED, emaEnforcement=REQUIRED, srProximityAtr=1.35, target=2.2R',
      'Tests tighter institutional trend & sweep alignment to filter low-quality transitional entries.',
      {
        liquiditySweepMode: 'H1_SWEEP_REQUIRED',
        emaEnforcement: 'REQUIRED',
        emaMode: 'PRICE_AND_STACK_ALIGNED',
        srProximityAtr: 1.35,
        targetRMultiple: 2.2,
        minRiskReward: 2.0,
      }
    ),
    mk(
      'opt_c2_no_counter_dist_ema',
      'Block Counter-Distribution AMD + Required EMA Stack',
      'grid-2',
      'amdMode=NO_COUNTER_DISTRIBUTION, emaEnforcement=REQUIRED, emaMode=PRICE_AND_STACK_ALIGNED',
      'Tests blocking entries against active H1/M15 distribution while keeping H4 + M15 BOS intact.',
      {
        amdMode: 'NO_COUNTER_DISTRIBUTION',
        emaEnforcement: 'REQUIRED',
        emaMode: 'PRICE_AND_STACK_ALIGNED',
      }
    ),
    mk(
      'opt_c3_sweep_supporting_ema_req',
      'H1 Sweep Supporting + Required EMA Stack',
      'grid-3',
      'liquiditySweepMode=SUPPORTING_ONLY, emaEnforcement=REQUIRED, emaMode=PRICE_AND_STACK_ALIGNED',
      'Tests whether pairing Opt-D sweep relaxation with mandatory EMA20/50 trend stack prevents counter-trend losses.',
      {
        liquiditySweepMode: 'SUPPORTING_ONLY',
        emaEnforcement: 'REQUIRED',
        emaMode: 'PRICE_AND_STACK_ALIGNED',
      }
    ),
    mk(
      'opt_c4_sweep_supporting_bos_close',
      'H1 Sweep Supporting + BOS Close + Required EMA',
      'grid-4',
      'liquiditySweepMode=SUPPORTING_ONLY, entryConfirmation=BOS_CLOSE, emaEnforcement=REQUIRED',
      'Tests primary BOS close confirmation without mandatory sweep under strict EMA stack.',
      {
        liquiditySweepMode: 'SUPPORTING_ONLY',
        entryConfirmation: 'BOS_CLOSE',
        emaEnforcement: 'REQUIRED',
        emaMode: 'PRICE_AND_STACK_ALIGNED',
      }
    ),
    mk(
      'opt_c5_sweep_reclaim_close',
      'H1 Sweep + Sweep Reclaim Close Trigger (1.8R)',
      'grid-5',
      'entryConfirmation=SWEEP_RECLAIM_CLOSE, targetRMultiple=1.8, minRiskReward=1.6',
      'Tests tightening entries directly onto H1/M15 sweep-reclaim rejection bars with slightly tighter 1.8R target.',
      {
        entryConfirmation: 'SWEEP_RECLAIM_CLOSE',
        targetRMultiple: 1.8,
        minRiskReward: 1.6,
      }
    ),
    mk(
      'opt_c6_retest_broken_sr',
      'Retest of Broken S&R Level + Required EMA',
      'grid-6',
      'srMode=RETEST_OF_BROKEN_LEVEL, emaEnforcement=REQUIRED, emaMode=PRICE_SIDE_OF_EMA50',
      'Tests strict retest-of-broken-level confirmation rather than general S&R zone proximity.',
      {
        srMode: 'RETEST_OF_BROKEN_LEVEL',
        emaEnforcement: 'REQUIRED',
        emaMode: 'PRICE_SIDE_OF_EMA50',
      }
    ),
    mk(
      'opt_c7_tight_atr_sl_1_8r',
      'Sweep Supporting + 1.8R Target + 0.35 ATR Buffer',
      'grid-7',
      'liquiditySweepMode=SUPPORTING_ONLY, stopLossAtrBuffer=0.35, targetRMultiple=1.8, minRiskReward=1.6',
      'Tests widening SL wick buffer to 0.35 ATR and moderating target to 1.8R to cut premature stop-outs.',
      {
        liquiditySweepMode: 'SUPPORTING_ONLY',
        stopLossAtrBuffer: 0.35,
        targetRMultiple: 1.8,
        minRiskReward: 1.6,
      }
    ),
    mk(
      'opt_c8_next_sr_target',
      'Dynamic Next Opposing S&R Target (>= 1.8R)',
      'grid-8',
      'takeProfitMethod=NEXT_KEY_SR_OR_R, liquiditySweepMode=SUPPORTING_ONLY, cooldownBarsAfterExit=4',
      'Tests structural S&R target placement with extended post-exit cooldown to curb losing streaks.',
      {
        takeProfitMethod: 'NEXT_KEY_SR_OR_R',
        liquiditySweepMode: 'SUPPORTING_ONLY',
        cooldownBarsAfterExit: 4,
      }
    ),
  ];
}

export function buildStrategyOptimizationReport(params: {
  baseStrategy: StrategyVersion;
  symbol: string;
  primaryTimeframe: TimeframeCode;
  commonWindowStartUtc: string | null;
  commonWindowEndUtc: string | null;
  totalCommonBars: number;
  incompleteBarsExcluded: number;
  inSamplePct: number;
  outOfSamplePct: number;
  walkForwardFoldCount: number;
  costProfile: ExecutionCostProfile;
  baselineRow: StrategyComparisonRow;
  candidateSpecs: ReadonlyArray<{
    candidateKey: string;
    label: string;
    parameterDeltaSummary: string;
  }>;
  candidateRows: ReadonlyArray<StrategyComparisonRow>;
  warnings: ReadonlyArray<ResearchWarningItem>;
}): StrategyOptimizationReport {
  const {
    baseStrategy,
    baselineRow,
    candidateSpecs,
    candidateRows,
  } = params;

  const byNetReturnDesc = [...candidateRows].sort(
    (a, b) => b.fullMetrics.totalNetR - a.fullMetrics.totalNetR
  );
  const byQualityDesc = [...candidateRows].sort(
    (a, b) =>
      b.validationAudit.score.compositeScore - a.validationAudit.score.compositeScore
  );

  const netReturnRankById = new Map<string, number>();
  byNetReturnDesc.forEach((r, idx) => netReturnRankById.set(r.strategy.id, idx + 1));

  const qualityRankById = new Map<string, number>();
  byQualityDesc.forEach((r, idx) => qualityRankById.set(r.strategy.id, idx + 1));

  const candidates: OptimizerCandidateResult[] = candidateRows
    .map((row, idx) => {
      const spec = candidateSpecs[idx];
      return {
        candidateKey: spec?.candidateKey ?? row.strategy.id,
        label: spec?.label ?? row.strategy.name,
        parameterDeltaSummary: spec?.parameterDeltaSummary ?? row.strategy.changelog,
        comparisonRow: {
          ...row,
          validationAudit: {
            ...row.validationAudit,
            score: {
              ...row.validationAudit.score,
              qualityRank: qualityRankById.get(row.strategy.id),
              netReturnRank: netReturnRankById.get(row.strategy.id),
            },
          },
        },
        compositeScore: row.validationAudit.score.compositeScore,
        qualityRank: qualityRankById.get(row.strategy.id) ?? idx + 1,
        netReturnRank: netReturnRankById.get(row.strategy.id) ?? idx + 1,
        improvedOverV0: row.improvesOnV0,
        improvementSummary: row.improvementNote,
      };
    })
    .sort((a, b) => a.qualityRank - b.qualityRank);

  const bestQuality = candidates[0] ?? null;
  const bestNetReturn =
    [...candidates].sort((a, b) => a.netReturnRank - b.netReturnRank)[0] ?? null;
  const anyCandidatePassedGate = candidates.some(
    (c) => c.comparisonRow.validationAudit.passedValidation
  );

  const overallConclusion = buildOverallComparisonConclusion({
    rows: [baselineRow, ...candidates.map((c) => c.comparisonRow)],
    commonBars: params.commonWindowStartUtc ? params.totalCommonBars : 0,
    inSamplePct: params.inSamplePct,
    outOfSamplePct: params.outOfSamplePct,
    foldCount: params.walkForwardFoldCount,
    baselineStrategyId: baseStrategy.id,
  });

  const summaryNote = anyCandidatePassedGate
    ? `Multi-factor optimizer evaluated ${candidates.length} candidates against ${baseStrategy.version}; ${candidates.filter((c) => c.comparisonRow.validationAudit.passedValidation).length} cleared all 5 validation gates and moved to Awaiting Approval (manual review required; never auto-promoted).`
    : `Multi-factor optimizer evaluated ${candidates.length} rule hypotheses across identical verified bars. No candidate cleared the mandatory profitability + Out-of-Sample + Walk-Forward + Drawdown gates; all failed candidates remain blocked from Paper Desk.`;

  return {
    generatedAtUtc: new Date().toISOString(),
    symbol: params.symbol,
    primaryTimeframe: params.primaryTimeframe,
    baseStrategyId: baseStrategy.id,
    baseStrategyVersion: baseStrategy.version,
    commonWindowStartUtc: params.commonWindowStartUtc,
    commonWindowEndUtc: params.commonWindowEndUtc,
    totalCommonBars: params.totalCommonBars,
    incompleteBarsExcluded: params.incompleteBarsExcluded,
    inSamplePct: params.inSamplePct,
    outOfSamplePct: params.outOfSamplePct,
    walkForwardFoldCount: params.walkForwardFoldCount,
    costProfile: params.costProfile,
    baselineRow,
    candidates,
    bestQualityCandidateKey: bestQuality?.candidateKey ?? null,
    highestNetReturnCandidateKey: bestNetReturn?.candidateKey ?? null,
    anyCandidatePassedGate,
    summaryNote,
    finalConclusion: overallConclusion,
    warnings: params.warnings,
  };
}

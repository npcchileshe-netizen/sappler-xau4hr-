import type { CachedSeries } from '../../types/argon';
import { runHistoricalBacktest } from './backtestEngine';
import type {
  BacktestDateRangeRequest,
  BacktestRunResult,
  ExecutionCostProfile,
  RuleCounterfactualKey,
  RuleEffectivenessReport,
  RuleEffectivenessRow,
  StrategyVersion,
} from './types';

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

interface CounterfactualSpec {
  readonly key: RuleCounterfactualKey;
  readonly label: string;
  readonly rejectionCode: string;
  readonly isActive: (s: StrategyVersion) => boolean;
  readonly describeCurrent: (s: StrategyVersion) => string;
  readonly describeRelaxed: (s: StrategyVersion) => string;
  readonly buildRelaxedStrategy: (s: StrategyVersion) => StrategyVersion;
}

const RULE_COUNTERFACTUAL_SPECS: ReadonlyArray<CounterfactualSpec> = [
  {
    key: 'H1_LIQUIDITY_SWEEP',
    label: 'H1 / Primary Liquidity Sweep',
    rejectionCode: 'LIQUIDITY_SWEEP',
    isActive: (s) =>
      s.rules.liquiditySweepMode === 'H1_SWEEP_REQUIRED' ||
      s.rules.liquiditySweepMode === 'H1_OR_PRIMARY_SWEEP',
    describeCurrent: (s) =>
      `${s.rules.liquiditySweepMode.replace(/_/g, ' ')} (${s.rules.liquidityLookbackBars} bars)`,
    describeRelaxed: () => 'Liquidity sweep disabled (non-blocking)',
    buildRelaxedStrategy: (s) => ({
      ...s,
      id: `${s.id}_cf_sweep`,
      rules: { ...s.rules, liquiditySweepMode: 'DISABLED' },
    }),
  },
  {
    key: 'SR_PROXIMITY',
    label: 'Support & Resistance Proximity',
    rejectionCode: 'SUPPORT_RESISTANCE',
    isActive: (s) => s.rules.srMode !== 'ANY_STRUCTURAL_SPACE',
    describeCurrent: (s) =>
      `${s.rules.srMode.replace(/_/g, ' ')} (${s.rules.srProximityAtr.toFixed(2)} ATR)`,
    describeRelaxed: () => 'Any open structural space accepted',
    buildRelaxedStrategy: (s) => ({
      ...s,
      id: `${s.id}_cf_sr`,
      rules: { ...s.rules, srMode: 'ANY_STRUCTURAL_SPACE' },
    }),
  },
  {
    key: 'EMA_ALIGNMENT',
    label: 'EMA20 / EMA50 Alignment',
    rejectionCode: 'EMA_CONFLUENCE',
    isActive: (s) =>
      s.rules.emaEnforcement === 'REQUIRED' && s.rules.emaMode !== 'DISABLED',
    describeCurrent: (s) =>
      `${s.rules.emaEnforcement} · ${s.rules.emaMode.replace(/_/g, ' ')}`,
    describeRelaxed: () => 'EMA gate set to Disabled',
    buildRelaxedStrategy: (s) => ({
      ...s,
      id: `${s.id}_cf_ema`,
      rules: { ...s.rules, emaEnforcement: 'DISABLED', emaMode: 'DISABLED' },
    }),
  },
  {
    key: 'M15_BOS_CONFIRMATION',
    label: 'M15 BOS / Entry Confirmation',
    rejectionCode: 'ENTRY_CONFIRMATION',
    isActive: (s) =>
      s.rules.entryConfirmation === 'M15_BOS_RETEST' ||
      s.rules.entryConfirmation === 'BOS_CLOSE',
    describeCurrent: (s) => s.rules.entryConfirmation.replace(/_/g, ' '),
    describeRelaxed: () => 'Relaxed to Rejection / Engulfing candle close',
    buildRelaxedStrategy: (s) => ({
      ...s,
      id: `${s.id}_cf_bos`,
      rules: { ...s.rules, entryConfirmation: 'REJECTION_ENGULFING' },
    }),
  },
  {
    key: 'MIN_RISK_REWARD',
    label: 'Minimum Risk-to-Reward',
    rejectionCode: 'RISK_REWARD',
    isActive: (s) => s.rules.minRiskReward > 1.0,
    describeCurrent: (s) => `Min 1:${s.rules.minRiskReward.toFixed(2)}`,
    describeRelaxed: () => 'Min R:R relaxed to 1:1.00',
    buildRelaxedStrategy: (s) => ({
      ...s,
      id: `${s.id}_cf_rr`,
      rules: { ...s.rules, minRiskReward: 1.0 },
    }),
  },
  {
    key: 'HIGH_IMPACT_NEWS',
    label: 'High-Impact News Restriction',
    rejectionCode: 'NEWS_FILTER',
    isActive: (s) => s.rules.newsRestriction === 'BLOCK_HIGH_IMPACT',
    describeCurrent: (s) => s.rules.newsRestriction.replace(/_/g, ' '),
    describeRelaxed: () => 'Ignore Macro News (historical replay never fabricates past news)',
    buildRelaxedStrategy: (s) => ({
      ...s,
      id: `${s.id}_cf_news`,
      rules: { ...s.rules, newsRestriction: 'IGNORE_NEWS' },
    }),
  },
];

/**
 * On-Demand Rule Effectiveness Counterfactual Engine
 * Compares the baseline strategy against controlled single-rule relaxations over the EXACT same
 * verified Twelve Data candle window and ECN cost profile.
 * Produces pure research evidence without automatically modifying or removing any strategy rule.
 */
export function runRuleEffectivenessReport(params: {
  strategy: StrategyVersion;
  seriesCache: Record<string, CachedSeries>;
  costProfile: ExecutionCostProfile;
  dateRange?: BacktestDateRangeRequest;
  baselineResult?: BacktestRunResult;
}): RuleEffectivenessReport {
  const baseline =
    params.baselineResult ??
    runHistoricalBacktest({
      strategy: params.strategy,
      seriesCache: params.seriesCache,
      costProfile: params.costProfile,
      dateRange: params.dateRange,
    });

  const nonApprovedOpps = baseline.opportunityLifecycle.filter(
    (o) => o.status === 'REJECTED_TRADE' || o.status === 'EXPIRED_OPPORTUNITY'
  );
  const totalUniqueRejected = nonApprovedOpps.length;

  const rows: RuleEffectivenessRow[] = RULE_COUNTERFACTUAL_SPECS.map((spec) => {
    const isActive = spec.isActive(params.strategy);
    const rejectionsByRule = nonApprovedOpps.filter((o) =>
      o.ruleChecklist.some(
        (chk) => chk.id === spec.rejectionCode && chk.enforcement === 'REQUIRED' && !chk.passed
      )
    ).length;
    const pctOfAllRejected =
      totalUniqueRejected > 0 ? round2((rejectionsByRule / totalUniqueRejected) * 100) : null;

    if (!isActive || spec.key === 'HIGH_IMPACT_NEWS') {
      const note =
        spec.key === 'HIGH_IMPACT_NEWS'
          ? 'Historical news timestamps are never fabricated in backtesting; this gate is evaluated strictly on live verified macro risk during Paper Trading.'
          : 'This rule is currently set to Supporting or Disabled in the baseline strategy, so relaxing it produces zero counterfactual difference.';

      return {
        ruleKey: spec.key,
        ruleLabel: spec.label,
        ruleSettingSummary: spec.describeCurrent(params.strategy),
        relaxedSettingSummary: spec.describeRelaxed(params.strategy),
        isRuleCurrentlyActive: isActive,
        baselineUniqueRejectionsByRule: rejectionsByRule,
        pctOfAllRejected,
        baselineTrades: baseline.metrics.totalClosedTrades,
        counterfactualTrades: baseline.metrics.totalClosedTrades,
        tradeFrequencyDelta: 0,
        baselineWinRatePct: baseline.metrics.winRatePct,
        counterfactualWinRatePct: baseline.metrics.winRatePct,
        baselineExpectancyR: baseline.metrics.expectancyR,
        counterfactualExpectancyR: baseline.metrics.expectancyR,
        expectancyDeltaR: 0,
        baselineNetR: baseline.metrics.totalNetR,
        counterfactualNetR: baseline.metrics.totalNetR,
        netRDelta: 0,
        baselineMaxDrawdownR: baseline.metrics.maxDrawdownR,
        counterfactualMaxDrawdownR: baseline.metrics.maxDrawdownR,
        drawdownDeltaR: 0,
        assessment: 'NOT_ACTIVE_OR_NO_DATA',
        interpretation: note,
      };
    }

    const relaxedStrategy = spec.buildRelaxedStrategy(params.strategy);
    const cfRun = runHistoricalBacktest({
      strategy: relaxedStrategy,
      seriesCache: params.seriesCache,
      costProfile: params.costProfile,
      dateRange: params.dateRange,
    });

    const baseTrades = baseline.metrics.totalClosedTrades;
    const cfTrades = cfRun.metrics.totalClosedTrades;
    const tradeFrequencyDelta = cfTrades - baseTrades;

    const baseExp = baseline.metrics.expectancyR;
    const cfExp = cfRun.metrics.expectancyR;
    const expectancyDeltaR =
      baseExp !== null && cfExp !== null ? round3(cfExp - baseExp) : null;

    const netRDelta = round2(cfRun.metrics.totalNetR - baseline.metrics.totalNetR);
    const drawdownDeltaR = round2(
      cfRun.metrics.maxDrawdownR - baseline.metrics.maxDrawdownR
    );

    let assessment: RuleEffectivenessRow['assessment'] = 'NEUTRAL';
    let interpretation = '';

    if (tradeFrequencyDelta === 0) {
      assessment = 'NEUTRAL';
      interpretation = `Relaxing ${spec.label} alone did not unlock additional trades because other required gates still blocked entry.`;
    } else if (
      (expectancyDeltaR !== null && expectancyDeltaR < -0.05) ||
      (netRDelta < -0.25 && drawdownDeltaR > 0.25) ||
      (baseTrades === 0 && cfRun.metrics.totalNetR < 0)
    ) {
      assessment = 'PROTECTIVE';
      interpretation = `Keeping ${spec.label} protected performance: relaxing it added ${tradeFrequencyDelta} trade(s) but shifted Net R by ${netRDelta >= 0 ? '+' : ''}${netRDelta.toFixed(2)}R and Max DD by ${drawdownDeltaR >= 0 ? '+' : ''}${drawdownDeltaR.toFixed(2)}R.`;
    } else if (
      (expectancyDeltaR !== null && expectancyDeltaR > 0.05 && drawdownDeltaR <= 0.5) ||
      (baseTrades === 0 && cfTrades > 0 && cfRun.metrics.totalNetR > 0) ||
      (netRDelta > 0.5 && drawdownDeltaR <= 0.5)
    ) {
      assessment = 'OVER_RESTRICTIVE';
      interpretation = `Relaxing ${spec.label} unlocked ${tradeFrequencyDelta} additional trade(s) and improved Net R by +${netRDelta.toFixed(2)}R without materially worsening drawdown (${drawdownDeltaR >= 0 ? '+' : ''}${drawdownDeltaR.toFixed(2)}R). Consider testing as a new saved version out-of-sample.`;
    } else {
      assessment = 'NEUTRAL';
      interpretation = `Relaxing ${spec.label} changed closed trades by ${tradeFrequencyDelta >= 0 ? '+' : ''}${tradeFrequencyDelta} (Net R ${netRDelta >= 0 ? '+' : ''}${netRDelta.toFixed(2)}R, Max DD ${drawdownDeltaR >= 0 ? '+' : ''}${drawdownDeltaR.toFixed(2)}R).`;
    }

    return {
      ruleKey: spec.key,
      ruleLabel: spec.label,
      ruleSettingSummary: spec.describeCurrent(params.strategy),
      relaxedSettingSummary: spec.describeRelaxed(params.strategy),
      isRuleCurrentlyActive: isActive,
      baselineUniqueRejectionsByRule: rejectionsByRule,
      pctOfAllRejected,
      baselineTrades: baseTrades,
      counterfactualTrades: cfTrades,
      tradeFrequencyDelta,
      baselineWinRatePct: baseline.metrics.winRatePct,
      counterfactualWinRatePct: cfRun.metrics.winRatePct,
      baselineExpectancyR: baseExp,
      counterfactualExpectancyR: cfExp,
      expectancyDeltaR,
      baselineNetR: baseline.metrics.totalNetR,
      counterfactualNetR: cfRun.metrics.totalNetR,
      netRDelta,
      baselineMaxDrawdownR: baseline.metrics.maxDrawdownR,
      counterfactualMaxDrawdownR: cfRun.metrics.maxDrawdownR,
      drawdownDeltaR,
      assessment,
      interpretation,
    };
  });

  const mostFrequentBlocker = rows
    .slice()
    .sort((a, b) => b.baselineUniqueRejectionsByRule - a.baselineUniqueRejectionsByRule)[0];

  const researchNote =
    mostFrequentBlocker && mostFrequentBlocker.baselineUniqueRejectionsByRule > 0
      ? `Most frequent blocking gate: ${mostFrequentBlocker.ruleLabel} (${mostFrequentBlocker.baselineUniqueRejectionsByRule} unique rejections, ${mostFrequentBlocker.pctOfAllRejected?.toFixed(1) ?? '0'}% of rejected setups). Rules are never removed automatically — create a new Strategy Version and validate out-of-sample before adopting changes.`
      : 'Controlled counterfactuals evaluated over identical verified historical bars and ECN costs. No rules were modified automatically.';

  return {
    generatedAtUtc: new Date().toISOString(),
    strategyId: params.strategy.id,
    strategyVersion: params.strategy.version,
    barsEvaluated: baseline.barsReplayed,
    dateRangeStartUtc: baseline.dateRangeStartUtc,
    dateRangeEndUtc: baseline.dateRangeEndUtc,
    costProfile: baseline.costProfile,
    baselineMetrics: baseline.metrics,
    baselineUniqueRejected: totalUniqueRejected,
    rows,
    researchNote,
  };
}

import type { CachedSeries } from '../../types/argon';
import { buildMultiTimeframeMarketMechanics } from '../intelligence/marketMechanicsEngine';
import type { BreakoutLessonTelemetry } from '../intelligence/types';
import { runStrategyComparisonAndWalkForward } from './backtestEngine';
import type {
  BacktestDateRangeRequest,
  ExecutionCostProfile,
  StrategyComparisonRow,
  StrategyVersion,
} from './types';

export interface BreakoutRulesBeforeAfterReport {
  readonly generatedAtUtc: string;
  readonly symbol: string;
  readonly baselineStrategyId: string;
  readonly baselineStrategyName: string;
  readonly totalCommonBars: number;
  readonly beforeRow: StrategyComparisonRow;
  readonly afterRow: StrategyComparisonRow;
  readonly deltaTrades: number;
  readonly deltaWinRatePct: number | null;
  readonly deltaExpectancyR: number | null;
  readonly deltaNetR: number;
  readonly deltaMaxDrawdownR: number;
  readonly deltaOosExpectancyR: number | null;
  readonly telemetry: BreakoutLessonTelemetry;
  readonly sampleSufficiencyWarning: string;
  readonly verdictSummary: string;
}

/**
 * Controlled Before vs. After validation of the 22 Dec 2026 breakout/sweep/reclaim
 * confirmation rules (Rules A–C) over identical verified historical candles.
 * Never mutates V0 Baseline or promotes any candidate automatically.
 */
export function runBreakoutRulesBeforeAfterComparison(params: {
  readonly baselineStrategy: StrategyVersion;
  readonly seriesCache: Record<string, CachedSeries>;
  readonly costProfile: ExecutionCostProfile;
  readonly dateRange?: BacktestDateRangeRequest;
}): BreakoutRulesBeforeAfterReport {
  const baselineBefore: StrategyVersion = {
    ...params.baselineStrategy,
    rules: {
      ...params.baselineStrategy.rules,
      enforceBreakoutReclaimRules: false,
    },
  };
  const candidateAfter: StrategyVersion = {
    ...params.baselineStrategy,
    id: `${params.baselineStrategy.id}_breakout_reclaim_after`,
    name: `${params.baselineStrategy.name} + Rules A–C Breakout/Reclaim Filter`,
    version: `${params.baselineStrategy.version}-rules-ac`,
    isPreset: false,
    promotionStatus: 'RESEARCH',
    hypothesis:
      'Test whether enforcing 22 Dec 2026 Rules A–C (closed-bar breakout displacement, retest hold, and opposing liquidity-sweep reclaim block) improves OOS expectancy and drawdown over identical verified candles.',
    rules: {
      ...params.baselineStrategy.rules,
      enforceBreakoutReclaimRules: true,
    },
  };

  const report = runStrategyComparisonAndWalkForward({
    strategies: [baselineBefore, candidateAfter],
    seriesCache: params.seriesCache,
    costProfile: params.costProfile,
    dateRange: params.dateRange,
    baselineStrategyId: baselineBefore.id,
    inSamplePct: 70,
    walkForwardFoldCount: 3,
  });

  const beforeRow = report.rows[0];
  const afterRow = report.rows[1];
  const sym = params.baselineStrategy.instrument;

  const mechanics = buildMultiTimeframeMarketMechanics({
    symbol: sym,
    decimalPlaces: 2,
    h4Candles: params.seriesCache[`${sym}_4h`]?.candles,
    h1Candles: params.seriesCache[`${sym}_1h`]?.candles,
    m15Candles: params.seriesCache[`${sym}_15min`]?.candles,
  });

  const deltaTrades = afterRow.fullMetrics.totalClosedTrades - beforeRow.fullMetrics.totalClosedTrades;
  const deltaWinRatePct =
    afterRow.fullMetrics.winRatePct !== null && beforeRow.fullMetrics.winRatePct !== null
      ? Number((afterRow.fullMetrics.winRatePct - beforeRow.fullMetrics.winRatePct).toFixed(2))
      : null;
  const deltaExpectancyR =
    afterRow.fullMetrics.expectancyR !== null && beforeRow.fullMetrics.expectancyR !== null
      ? Number((afterRow.fullMetrics.expectancyR - beforeRow.fullMetrics.expectancyR).toFixed(3))
      : null;
  const deltaNetR = Number((afterRow.fullMetrics.totalNetR - beforeRow.fullMetrics.totalNetR).toFixed(2));
  const deltaMaxDrawdownR = Number(
    (afterRow.fullMetrics.maxDrawdownR - beforeRow.fullMetrics.maxDrawdownR).toFixed(2)
  );
  const deltaOosExpectancyR =
    afterRow.outOfSampleMetrics?.expectancyR !== null &&
    afterRow.outOfSampleMetrics?.expectancyR !== undefined &&
    beforeRow.outOfSampleMetrics?.expectancyR !== null &&
    beforeRow.outOfSampleMetrics?.expectancyR !== undefined
      ? Number(
          (afterRow.outOfSampleMetrics.expectancyR - beforeRow.outOfSampleMetrics.expectancyR).toFixed(3)
        )
      : null;

  const oosTradesAfter = afterRow.outOfSampleMetrics?.totalClosedTrades ?? 0;
  const sampleSufficiencyWarning =
    oosTradesAfter < 30
      ? `INSUFFICIENT OOS SAMPLE (${oosTradesAfter}/30 unseen OOS trades): Never optimize or promote from the single 22 Dec 2026 trade alone. Expand verified historical bars until >=30 OOS trades confirm stability.`
      : `OOS sample threshold met (${oosTradesAfter} unseen OOS trades), evaluated strictly on chronological out-of-sample split without look-ahead bias.`;

  const verdictSummary =
    oosTradesAfter < 30
      ? `Before (${beforeRow.fullMetrics.totalClosedTrades}t, ${beforeRow.fullMetrics.totalNetR.toFixed(2)}R) vs After Rules A–C (${afterRow.fullMetrics.totalClosedTrades}t, ${afterRow.fullMetrics.totalNetR.toFixed(2)}R): OOS sample < 30 trades — keep in research without modifying V0.`
      : (deltaOosExpectancyR ?? 0) > 0 && (afterRow.outOfSampleMetrics?.expectancyR ?? -1) > 0
        ? `Rules A–C improved OOS expectancy by +${(deltaOosExpectancyR ?? 0).toFixed(3)}R (${afterRow.outOfSampleMetrics?.totalClosedTrades ?? 0} OOS trades) and changed max DD by ${deltaMaxDrawdownR >= 0 ? '+' : ''}${deltaMaxDrawdownR.toFixed(2)}R. Subject to full 5-stage Strategy Manager approval before any promotion.`
        : `Rules A–C filtered ${Math.abs(deltaTrades)} trade(s) (Net Δ ${deltaNetR >= 0 ? '+' : ''}${deltaNetR.toFixed(2)}R, OOS Exp Δ ${deltaOosExpectancyR !== null ? `${deltaOosExpectancyR >= 0 ? '+' : ''}${deltaOosExpectancyR.toFixed(3)}R` : 'N/A'}) — no verified positive OOS edge yet; V0 Baseline preserved unchanged.`;

  return Object.freeze({
    generatedAtUtc: report.generatedAtUtc,
    symbol: sym,
    baselineStrategyId: params.baselineStrategy.id,
    baselineStrategyName: params.baselineStrategy.name,
    totalCommonBars: report.totalCommonBars,
    beforeRow,
    afterRow,
    deltaTrades,
    deltaWinRatePct,
    deltaExpectancyR,
    deltaNetR,
    deltaMaxDrawdownR,
    deltaOosExpectancyR,
    telemetry: mechanics.telemetry,
    sampleSufficiencyWarning,
    verdictSummary,
  });
}

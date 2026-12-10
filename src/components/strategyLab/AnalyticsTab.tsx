import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Info,
  ShieldAlert,
} from 'lucide-react';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import {
  buildEquityCurve,
  computePerformanceMetrics,
} from '../../engine/strategyLab/analytics';
import {
  ACTUAL_LIVE_RESULTS_NOTE,
  HYPOTHETICAL_BACKTEST_DISCLAIMER,
  PAPER_TRADING_DISCLAIMER,
} from '../../engine/strategyLab/presets';
import {
  DrawdownDepthChart,
  EquityDrawdownChart,
  MonthlyPerformanceChart,
  SegmentedNetRChart,
  VersionArchiveComparisonChart,
} from './StrategyCharts';
import { TradingJournalTab, WaitEffectivenessTab } from './WaitAndJournalTabs';
import {
  InlineInsightCaption,
  ModuleConclusionBar,
} from '../conclusions/ModuleConclusionBar';
import {
  buildStrategyAnalyticsConclusion,
  buildStrategyChartInsights,
} from '../../engine/conclusions/strategyLabConclusions';
import type { InlineInsight } from '../../engine/conclusions/types';
import type {
  EquityPoint,
  PerformanceMetrics,
  SegmentedPerformanceRow,
} from '../../engine/strategyLab/types';

function renderSegmentedTable(
  title: string,
  rows: ReadonlyArray<SegmentedPerformanceRow>,
  insight?: InlineInsight
) {
  return (
    <div className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
      <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
        {title}
      </h3>
      <SegmentedNetRChart rows={rows} />
      <div className="overflow-x-auto pt-2 border-t border-[#1E293B]">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
            <tr>
              <th className="py-1.5 pr-2">Segment</th>
              <th className="py-1.5 px-2 text-right">Trades</th>
              <th className="py-1.5 px-2 text-right">Win Rate</th>
              <th className="py-1.5 px-2 text-right">Expectancy</th>
              <th className="py-1.5 px-2 text-right">PF</th>
              <th className="py-1.5 pl-2 text-right">Net R</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-1.5 pr-2 font-sans font-semibold text-[#CBD5E1]">
                  {r.label}
                </td>
                <td className="py-1.5 px-2 text-right text-[#94A3B8]">
                  {r.trades} ({r.wins}W/{r.losses}L)
                </td>
                <td className="py-1.5 px-2 text-right text-[#F8FAFC]">
                  {r.winRatePct !== null ? `${r.winRatePct.toFixed(1)}%` : '—'}
                </td>
                <td
                  className={`py-1.5 px-2 text-right font-bold ${
                    r.expectancyR === null
                      ? 'text-[#64748B]'
                      : r.expectancyR >= 0
                        ? 'text-[#00E676]'
                        : 'text-[#FF3366]'
                  }`}
                >
                  {r.expectancyR !== null
                    ? `${r.expectancyR >= 0 ? '+' : ''}${r.expectancyR.toFixed(2)}R`
                    : '—'}
                </td>
                <td className="py-1.5 px-2 text-right text-[#CBD5E1]">
                  {r.profitFactor !== null ? r.profitFactor.toFixed(2) : '—'}
                </td>
                <td
                  className={`py-1.5 pl-2 text-right font-bold ${
                    r.totalNetR >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                  }`}
                >
                  {r.totalNetR >= 0 ? '+' : ''}
                  {r.totalNetR.toFixed(2)}R
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {insight && <InlineInsightCaption insight={insight} />}
    </div>
  );
}

export function AnalyticsTab() {
  const {
    analyticsSubView,
    setAnalyticsSubView,
    lastBacktestResult,
    backtestArchive,
    paperState,
    journalEntries,
    setActiveTab,
  } = useStrategyLabStore();

  const [source, setSource] = useState<
    'HYPOTHETICAL_BACKTEST' | 'PAPER_TRADING' | 'ACTUAL_LIVE'
  >('HYPOTHETICAL_BACKTEST');

  const paperMetrics = useMemo(
    () =>
      computePerformanceMetrics({
        trades: [...paperState.openPositions, ...paperState.closedTrades],
        environment: 'PAPER_TRADING',
        costProfile: paperState.costProfile,
        rejectedOpportunitiesCount: paperState.rejectedSignals.length,
      }),
    [paperState]
  );

  const paperCurve = useMemo(
    () => buildEquityCurve(paperState.closedTrades, paperState.startingEquity),
    [paperState.closedTrades, paperState.startingEquity]
  );

  const activeMetrics: PerformanceMetrics | null =
    source === 'HYPOTHETICAL_BACKTEST'
      ? lastBacktestResult?.metrics ?? null
      : source === 'PAPER_TRADING'
        ? paperMetrics
        : null;

  const activeCurve: ReadonlyArray<EquityPoint> =
    source === 'HYPOTHETICAL_BACKTEST'
      ? lastBacktestResult?.equityCurve ?? []
      : source === 'PAPER_TRADING'
        ? paperCurve
        : [];

  const analyticsConclusion = useMemo(
    () =>
      buildStrategyAnalyticsConclusion(
        activeMetrics,
        source === 'PAPER_TRADING' ? 'Forward Paper Trading' : 'Hypothetical Backtest'
      ),
    [activeMetrics, source]
  );

  const chartInsights = useMemo(
    () =>
      activeMetrics
        ? buildStrategyChartInsights(activeMetrics, activeCurve, backtestArchive)
        : null,
    [activeMetrics, activeCurve, backtestArchive]
  );

  return (
    <div className="space-y-4">
      {/* Analytics Sub-View Navigation (Performance Overview | WAIT Audit | Research Journal) */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#1E293B] pb-2">
        <button
          type="button"
          onClick={() => setAnalyticsSubView('OVERVIEW')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
            analyticsSubView === 'OVERVIEW'
              ? 'bg-[#5E72E4]/20 text-[#F8FAFC] border border-[#5E72E4]/60'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5" />
          <span>Performance Overview</span>
        </button>

        <button
          type="button"
          onClick={() => setAnalyticsSubView('WAIT_AUDIT')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
            analyticsSubView === 'WAIT_AUDIT'
              ? 'bg-[#FFD700]/15 text-[#FFD700] border border-[#FFD700]/45'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>
            WAIT Audit
            {lastBacktestResult
              ? ` (${lastBacktestResult.waitAudit.totalWaitEvaluated})`
              : ''}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setAnalyticsSubView('JOURNAL')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
            analyticsSubView === 'JOURNAL'
              ? 'bg-[#11CDEF]/15 text-[#11CDEF] border border-[#11CDEF]/45'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Research Journal ({journalEntries.length})</span>
        </button>
      </div>

      {analyticsSubView === 'WAIT_AUDIT' ? (
        <WaitEffectivenessTab />
      ) : analyticsSubView === 'JOURNAL' ? (
        <TradingJournalTab />
      ) : (
        <>
          {/* Strict Provenance Environment Selector */}
          <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-[#F8FAFC]">
                  Reconciled Performance Analytics &amp; 7-Chart Diagnostics
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Every metric reconciles mathematically from closed trade records with strict separation across environments.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSource('HYPOTHETICAL_BACKTEST')}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                    source === 'HYPOTHETICAL_BACKTEST'
                      ? 'bg-[#FFD700]/15 border-[#FFD700]/50 text-[#FFD700]'
                      : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  Hypothetical Backtest
                </button>
                <button
                  type="button"
                  onClick={() => setSource('PAPER_TRADING')}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                    source === 'PAPER_TRADING'
                      ? 'bg-[#11CDEF]/15 border-[#11CDEF]/50 text-[#11CDEF]'
                      : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  Paper Trading ({paperState.closedTrades.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSource('ACTUAL_LIVE')}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                    source === 'ACTUAL_LIVE'
                      ? 'bg-[#00E676]/15 border-[#00E676]/50 text-[#00E676]'
                      : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  Actual Live Results
                </button>
              </div>
            </div>

            <div className="text-[11px] font-mono text-[#94A3B8] pt-2 border-t border-[#1E293B]">
              {source === 'HYPOTHETICAL_BACKTEST'
                ? HYPOTHETICAL_BACKTEST_DISCLAIMER
                : source === 'PAPER_TRADING'
                  ? PAPER_TRADING_DISCLAIMER
                  : ACTUAL_LIVE_RESULTS_NOTE}
            </div>
          </section>

          {source === 'ACTUAL_LIVE' ? (
            <section className="bg-[#111827] border border-[#283548] rounded-xl p-6 space-y-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[#00E676]">
                <Info className="w-4 h-4" />
                <span>ACTUAL LIVE RESULTS — NO AUTOMATIC BROKERAGE EXECUTION</span>
              </div>
              <p className="text-xs text-[#CBD5E1] leading-relaxed max-w-2xl">
                SAPPler XAU4HR Strategy Lab operates strictly as a decision-support and testing workspace without live brokerage routing. Log real discretionary executions manually in the{' '}
                <button
                  type="button"
                  onClick={() => setAnalyticsSubView('JOURNAL')}
                  className="text-[#11CDEF] font-bold hover:underline cursor-pointer"
                >
                  Research Journal
                </button>{' '}
                under environment <span className="font-mono text-[#F8FAFC]">ACTUAL_LIVE</span>.
              </p>
            </section>
          ) : !activeMetrics ? (
            <section className="bg-[#111827] border border-[#283548] rounded-xl p-8 text-center space-y-2">
              <div className="text-sm font-extrabold text-[#F8FAFC]">
                No Backtest Run Loaded Yet
              </div>
              <p className="text-xs text-[#94A3B8]">
                Run a historical backtest first to populate reconciled performance KPIs and all 7 analytical visualizations.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('BACKTEST')}
                className="mt-2 px-4 py-2 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white cursor-pointer"
              >
                Go to Backtest Engine →
              </button>
            </section>
          ) : (
            <>
              {/* Overall Performance Analytics Conclusion */}
              <ModuleConclusionBar conclusion={analyticsConclusion} />

              {activeMetrics.sampleSizeWarning && (
                <div className="rounded-xl bg-[#111827] border border-[#FFD700]/35 px-4 py-2.5 flex items-start gap-2 text-xs text-[#FFD700]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{activeMetrics.sampleSizeWarning}</span>
                </div>
              )}

              {/* Complete Reconciled Performance Metrics Grid */}
              <section className="bg-[#111827] border border-[#283548] rounded-xl p-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 font-mono tabular-nums">
                  <div className="space-y-0.5">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Closed Trades
                    </div>
                    <div className="text-lg font-extrabold text-[#F8FAFC]">
                      {activeMetrics.totalClosedTrades}
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">
                      {activeMetrics.wins}W · {activeMetrics.losses}L · {activeMetrics.breakevens}BE
                    </div>
                  </div>

                  <div className="space-y-0.5">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Win Rate
                    </div>
                    <div className="text-lg font-extrabold text-[#F8FAFC]">
                      {activeMetrics.winRatePct !== null
                        ? `${activeMetrics.winRatePct.toFixed(1)}%`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Streak {activeMetrics.maxConsecutiveWins}W / {activeMetrics.maxConsecutiveLosses}L
                    </div>
                  </div>

                  <div className="space-y-0.5">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Avg Win / Loss
                    </div>
                    <div className="text-base font-extrabold">
                      <span className="text-[#00E676]">
                        {activeMetrics.avgWinR !== null ? `+${activeMetrics.avgWinR.toFixed(2)}R` : '—'}
                      </span>
                      <span className="text-[#64748B] mx-1">/</span>
                      <span className="text-[#FF3366]">
                        {activeMetrics.avgLossR !== null ? `${activeMetrics.avgLossR.toFixed(2)}R` : '—'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Achieved R:R{' '}
                      {activeMetrics.avgAchievedRR !== null
                        ? `1:${activeMetrics.avgAchievedRR.toFixed(2)}`
                        : '—'}
                    </div>
                  </div>

                  <div className="space-y-0.5">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Gross Profit / Loss
                    </div>
                    <div className="text-base font-extrabold">
                      <span className="text-[#00E676]">
                        +{activeMetrics.grossProfitR.toFixed(2)}R
                      </span>
                      <span className="text-[#64748B] mx-1">/</span>
                      <span className="text-[#FF3366]">
                        -{activeMetrics.grossLossR.toFixed(2)}R
                      </span>
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">
                      +${activeMetrics.grossProfitUsd.toFixed(0)} / -$
                      {activeMetrics.grossLossUsd.toFixed(0)}
                    </div>
                  </div>

                  <div className="space-y-0.5">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Expectancy &amp; PF
                    </div>
                    <div
                      className={`text-lg font-extrabold ${
                        (activeMetrics.expectancyR ?? 0) >= 0
                          ? 'text-[#11CDEF]'
                          : 'text-[#FF3366]'
                      }`}
                    >
                      {activeMetrics.expectancyR !== null
                        ? `${activeMetrics.expectancyR >= 0 ? '+' : ''}${activeMetrics.expectancyR.toFixed(2)}R`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Profit Factor:{' '}
                      {activeMetrics.profitFactor !== null
                        ? activeMetrics.profitFactor.toFixed(2)
                        : '—'}
                    </div>
                  </div>

                  <div className="space-y-0.5">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Total Net R &amp; DD
                    </div>
                    <div
                      className={`text-lg font-extrabold ${
                        activeMetrics.totalNetR >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                      }`}
                    >
                      {activeMetrics.totalNetR >= 0 ? '+' : ''}
                      {activeMetrics.totalNetR.toFixed(2)}R
                    </div>
                    <div className="text-[11px] text-[#FF3366]">
                      Max DD -{activeMetrics.maxDrawdownR.toFixed(2)}R (-
                      {activeMetrics.maxDrawdownPct.toFixed(1)}%)
                    </div>
                  </div>

                  <div className="space-y-0.5 pt-3 border-t border-[#1E293B]">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Net PnL (USD)
                    </div>
                    <div
                      className={`text-sm font-bold ${
                        activeMetrics.totalNetPnlUsd >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                      }`}
                    >
                      {activeMetrics.totalNetPnlUsd >= 0 ? '+' : ''}$
                      {activeMetrics.totalNetPnlUsd.toFixed(2)}
                    </div>
                    <div className="text-[10px] text-[#94A3B8]">
                      ECN friction -{activeMetrics.totalCostR.toFixed(2)}R
                    </div>
                  </div>

                  <div className="space-y-0.5 pt-3 border-t border-[#1E293B]">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Rejected Opps
                    </div>
                    <div className="text-sm font-bold text-[#FFD700]">
                      {activeMetrics.rejectedOpportunitiesCount}
                    </div>
                    <div className="text-[10px] text-[#94A3B8]">Deduplicated setups</div>
                  </div>

                  <div className="space-y-0.5 pt-3 border-t border-[#1E293B]">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Trade Frequency
                    </div>
                    <div className="text-sm font-bold text-[#F8FAFC]">
                      {activeMetrics.tradesPerWeek !== null
                        ? `${activeMetrics.tradesPerWeek.toFixed(1)}/wk`
                        : '—'}
                    </div>
                    <div className="text-[10px] text-[#94A3B8]">
                      {activeMetrics.tradesPerMonth !== null
                        ? `~${activeMetrics.tradesPerMonth.toFixed(1)}/mo`
                        : 'Span short'}
                    </div>
                  </div>

                  <div className="space-y-0.5 pt-3 border-t border-[#1E293B]">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Avg Holding
                    </div>
                    <div className="text-sm font-bold text-[#F8FAFC]">
                      {activeMetrics.avgHoldingBars !== null
                        ? `${activeMetrics.avgHoldingBars.toFixed(1)} bars`
                        : '—'}
                    </div>
                    <div className="text-[10px] text-[#94A3B8]">Primary TF bars</div>
                  </div>

                  <div className="space-y-0.5 pt-3 border-t border-[#1E293B]">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Intrabar Conflicts
                    </div>
                    <div className="text-sm font-bold text-[#FFD700]">
                      {activeMetrics.intrabarAmbiguousCount}
                    </div>
                    <div className="text-[10px] text-[#94A3B8]">Resolved SL-first</div>
                  </div>

                  <div className="space-y-0.5 pt-3 border-t border-[#1E293B]">
                    <div className="text-[10px] font-sans uppercase tracking-wider text-[#64748B] font-bold">
                      Open Trades
                    </div>
                    <div className="text-sm font-bold text-[#11CDEF]">
                      {activeMetrics.openTradesCount}
                    </div>
                    <div className="text-[10px] text-[#94A3B8]">Active positions</div>
                  </div>
                </div>
              </section>

              {/* Charts 1 & 2: Equity Curve + Dedicated Underwater Drawdown Chart */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <section className="lg:col-span-7 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-2.5">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                    1. Cumulative Equity Curve
                  </h3>
                  <EquityDrawdownChart
                    points={activeCurve}
                    environment={source}
                    height={195}
                  />
                  {chartInsights && <InlineInsightCaption insight={chartInsights.equityCurve} />}
                </section>
                <section className="lg:col-span-5 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-2.5">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                    2. Underwater Drawdown Chart
                  </h3>
                  <DrawdownDepthChart points={activeCurve} height={195} />
                  {chartInsights && <InlineInsightCaption insight={chartInsights.drawdownDepth} />}
                </section>
              </div>

              {/* Charts 3 & 4: Monthly Performance + BUY vs SELL Performance */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                    3. Monthly Performance
                  </h3>
                  <MonthlyPerformanceChart rows={activeMetrics.byMonth} />
                  {chartInsights && <InlineInsightCaption insight={chartInsights.monthlyPerformance} />}
                </section>
                {renderSegmentedTable(
                  '4. BUY vs. SELL Performance',
                  activeMetrics.byDirection,
                  chartInsights?.directionBreakdown
                )}
              </div>

              {/* Charts 5 & 6: Trading Session + Market Direction / Regime */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {renderSegmentedTable(
                  '5. Performance by Trading Session (UTC)',
                  activeMetrics.bySession,
                  chartInsights?.sessionBreakdown
                )}
                {renderSegmentedTable(
                  '6. Performance by Market Direction / Regime',
                  activeMetrics.byRegime,
                  chartInsights?.regimeBreakdown
                )}
              </div>

              {/* Chart 7: Performance by Strategy Version (Immutable Archive) */}
              <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                    7. Performance by Strategy Version (Immutable Backtest Archive)
                  </h3>
                  <span className="text-[11px] font-mono text-[#64748B]">
                    {backtestArchive.length} archived run(s) preserved
                  </span>
                </div>
                <VersionArchiveComparisonChart archive={backtestArchive} />
                {chartInsights && <InlineInsightCaption insight={chartInsights.versionComparison} />}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}

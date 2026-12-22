import React, { useMemo } from 'react';
import {
  BookOpen,
  CheckCircle2,
  GitCompareArrows,
  Play,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import { useArgonStore } from '../../store/useArgonStore';
import { PAPER_TRADING_DISCLAIMER } from '../../engine/strategyLab/presets';
import {
  buildEquityCurve,
  computePerformanceMetrics,
} from '../../engine/strategyLab/analytics';
import { EquityDrawdownChart } from './StrategyCharts';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import { buildPaperTradingLabConclusion } from '../../engine/conclusions/strategyLabConclusions';
import {
  PROMOTION_STATUS_META,
  resolveEffectivePromotionStatus,
} from '../../engine/strategyLab/validationEngine';

export function PaperTradingTab() {
  const {
    strategies,
    selectedStrategyId,
    activeDeployment,
    paperState,
    lastBacktestResult,
    backtestArchive,
    togglePaperStrategyEnabled,
    evaluatePaperTradingNow,
    closePaperPositionManually,
    resetPaperTradingDesk,
    promoteTradeToJournal,
    setActiveTab,
  } = useStrategyLabStore();

  const instruments = useArgonStore((s) => s.instruments);
  const xauPrice =
    instruments.find((i) => i.symbol === 'XAU/USD')?.currentPrice ?? null;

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

  // Reference Historical Backtest for side-by-side comparison (strictly separate, never mixed!)
  const referenceBacktestMetrics = useMemo(() => {
    if (lastBacktestResult) {
      return {
        label: `${lastBacktestResult.strategy.name.slice(0, 26)} (${lastBacktestResult.strategy.version})`,
        metrics: lastBacktestResult.metrics,
      };
    }
    const latestSnap =
      backtestArchive.find((a) => a.strategyId === selectedStrategyId) ??
      backtestArchive[0];
    if (latestSnap) {
      return {
        label: `${latestSnap.strategyName.slice(0, 26)} (${latestSnap.strategyVersion})`,
        metrics: latestSnap.metrics,
      };
    }
    return null;
  }, [lastBacktestResult, backtestArchive, selectedStrategyId]);

  const paperConclusion = useMemo(
    () =>
      buildPaperTradingLabConclusion({
        openPositions: paperState.openPositions,
        closedTrades: paperState.closedTrades,
        lastBacktest: lastBacktestResult,
      }),
    [paperState.openPositions, paperState.closedTrades, lastBacktestResult]
  );

  const fmtR = (v: number | null) =>
    v !== null ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}R` : '—';

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#11CDEF] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>PAPER TRADING FORWARD-TEST · ZERO LIVE BROKERAGE EXECUTION</span>
            </div>
            <h2 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
              Live Verified Market Data Forward Testing
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">{PAPER_TRADING_DISCLAIMER}</p>
            <div className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-lg border border-[#00E676]/45 bg-[#00E676]/10 px-2.5 py-1 text-[11px] font-mono text-[#CBD5E1]">
              <span className="font-extrabold text-[#00E676]">ACTIVE PAPER CONTROL:</span>
              <strong className="text-[#F8FAFC]">
                {activeDeployment.strategyName} ({activeDeployment.strategyVersion})
              </strong>
              <span className="text-[#94A3B8]">
                · Min {activeDeployment.rulesSnapshot.minRiskReward.toFixed(2)}R / Target {activeDeployment.rulesSnapshot.targetRMultiple.toFixed(2)}R
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('MANAGER')}
                className="text-[#11CDEF] hover:underline font-bold cursor-pointer"
              >
                Manage Deployment →
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={resetPaperTradingDesk}
              className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-xs font-bold text-[#CBD5E1] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Ledger</span>
            </button>
            <button
              type="button"
              onClick={() => {
                evaluatePaperTradingNow();
              }}
              className="px-4 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Evaluate Verified Bars</span>
            </button>
          </div>
        </div>

        {/* Active Paper Strategies Selector */}
        <div className="pt-2.5 border-t border-[#1E293B] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Armed Forward-Test Strategies ({paperState.enabledStrategyIds.length} active · Promotion Gate Enforced)
            </span>
            <span className="text-[10px] font-mono text-[#94A3B8]">
              Failed / negative-expectancy candidates are blocked from bypassing into Paper Desk
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {strategies.map((s) => {
              const enabled = paperState.enabledStrategyIds.includes(s.id);
              const promoStatus = resolveEffectivePromotionStatus(s, paperState.enabledStrategyIds);
              const promoMeta = PROMOTION_STATUS_META[promoStatus];
              const isLocked =
                !enabled && promoStatus !== 'PAPER_TRADING' && promoStatus !== 'LIVE_ELIGIBLE';
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => togglePaperStrategyEnabled(s.id)}
                  title={
                    isLocked
                      ? `Promotion Gate Locked (${promoMeta.label}): ${s.promotionAudit?.decisionNote ?? 'Must clear Compare & WF validation first.'}`
                      : undefined
                  }
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    enabled
                      ? 'bg-[#11CDEF]/15 border-[#11CDEF]/50 text-[#F8FAFC]'
                      : isLocked
                        ? 'bg-[#090D1A] border-[#1E293B] text-[#64748B] hover:border-[#FF3366]/45'
                        : 'bg-[#090D1A] border-[#1E293B] text-[#CBD5E1] hover:text-[#F8FAFC]'
                  }`}
                >
                  <span>
                    {enabled ? 'ARMED · ' : ''}
                    {s.name} ({s.version})
                  </span>
                  <span
                    className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${promoMeta.badgeClass}`}
                  >
                    {promoMeta.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2.5 border-t border-[#1E293B] font-mono tabular-nums">
          <div>
            <div className="text-[10px] uppercase text-[#64748B] font-bold">Paper Equity</div>
            <div className="text-base font-extrabold text-[#F8FAFC]">
              $
              {paperState.currentEquity.toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-[#64748B] font-bold">Open Paper</div>
            <div className="text-base font-extrabold text-[#11CDEF]">
              {paperState.openPositions.length}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-[#64748B] font-bold">Closed Paper</div>
            <div className="text-base font-extrabold text-[#F8FAFC]">
              {paperState.closedTrades.length}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-[#64748B] font-bold">Paper Net R</div>
            <div
              className={`text-base font-extrabold ${
                paperMetrics.totalNetR >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
              }`}
            >
              {paperMetrics.totalNetR >= 0 ? '+' : ''}
              {paperMetrics.totalNetR.toFixed(2)}R
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-[#64748B] font-bold">Last Evaluated</div>
            <div className="text-xs font-bold text-[#CBD5E1] mt-1">
              {paperState.lastUpdatedUtc
                ? paperState.lastUpdatedUtc.slice(0, 19).replace('T', ' ')
                : 'Not evaluated'}
            </div>
          </div>
        </div>
      </section>

      {/* Forward Paper Trading Conclusion */}
      <ModuleConclusionBar conclusion={paperConclusion} />

      {/* Side-by-Side Historical Backtest vs. Forward Paper Comparison (Strictly Unblended) */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B]">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="w-4 h-4 text-[#11CDEF]" />
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              Historical Backtest vs. Forward Paper Comparison (Strictly Separated Datasets)
            </h3>
          </div>
          <span className="text-[11px] font-mono text-[#64748B]">
            {referenceBacktestMetrics
              ? `Baseline: ${referenceBacktestMetrics.label}`
              : 'Run a backtest to populate baseline column'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
              <tr>
                <th className="py-2 pr-2">Metric</th>
                <th className="py-2 px-3 text-right text-[#FFD700]">Historical Backtest</th>
                <th className="py-2 px-3 text-right text-[#11CDEF]">Forward Paper Trading</th>
                <th className="py-2 pl-3">Comparison Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
              <tr>
                <td className="py-2 pr-2 font-sans font-semibold text-[#CBD5E1]">Closed Trades</td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {referenceBacktestMetrics ? referenceBacktestMetrics.metrics.totalClosedTrades : '—'}
                </td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {paperMetrics.totalClosedTrades}
                </td>
                <td className="py-2 pl-3 font-sans text-[11px] text-[#94A3B8]">
                  Datasets never combined; compare once paper reaches 20–30+ closed trades.
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-2 font-sans font-semibold text-[#CBD5E1]">Win Rate</td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {referenceBacktestMetrics?.metrics.winRatePct !== null &&
                  referenceBacktestMetrics?.metrics.winRatePct !== undefined
                    ? `${referenceBacktestMetrics.metrics.winRatePct.toFixed(1)}%`
                    : '—'}
                </td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {paperMetrics.winRatePct !== null ? `${paperMetrics.winRatePct.toFixed(1)}%` : '—'}
                </td>
                <td className="py-2 pl-3 font-sans text-[11px] text-[#94A3B8]">
                  Checks whether live forward hit-rate holds near historical levels.
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-2 font-sans font-semibold text-[#CBD5E1]">Expectancy (R)</td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {referenceBacktestMetrics ? fmtR(referenceBacktestMetrics.metrics.expectancyR) : '—'}
                </td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {fmtR(paperMetrics.expectancyR)}
                </td>
                <td className="py-2 pl-3 font-sans text-[11px] text-[#94A3B8]">
                  Average net R per closed trade after modeled ECN friction.
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-2 font-sans font-semibold text-[#CBD5E1]">Profit Factor</td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {referenceBacktestMetrics?.metrics.profitFactor !== null &&
                  referenceBacktestMetrics?.metrics.profitFactor !== undefined
                    ? referenceBacktestMetrics.metrics.profitFactor.toFixed(2)
                    : '—'}
                </td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {paperMetrics.profitFactor !== null ? paperMetrics.profitFactor.toFixed(2) : '—'}
                </td>
                <td className="py-2 pl-3 font-sans text-[11px] text-[#94A3B8]">
                  Gross profit R divided by gross loss R.
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-2 font-sans font-semibold text-[#CBD5E1]">Total Net R</td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {referenceBacktestMetrics ? fmtR(referenceBacktestMetrics.metrics.totalNetR) : '—'}
                </td>
                <td className="py-2 px-3 text-right text-[#F8FAFC]">
                  {fmtR(paperMetrics.totalNetR)}
                </td>
                <td className="py-2 pl-3 font-sans text-[11px] text-[#94A3B8]">
                  Cumulative net R across separate evaluation windows.
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-2 font-sans font-semibold text-[#CBD5E1]">Max Drawdown</td>
                <td className="py-2 px-3 text-right text-[#FF3366]">
                  {referenceBacktestMetrics
                    ? `-${referenceBacktestMetrics.metrics.maxDrawdownR.toFixed(2)}R`
                    : '—'}
                </td>
                <td className="py-2 px-3 text-right text-[#FF3366]">
                  -{paperMetrics.maxDrawdownR.toFixed(2)}R
                </td>
                <td className="py-2 pl-3 font-sans text-[11px] text-[#94A3B8]">
                  Monitors whether forward drawdown stays within historical risk bounds.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Open Paper Positions */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
          Open Paper Positions ({paperState.openPositions.length})
        </h3>

        {paperState.openPositions.length === 0 ? (
          <div className="py-6 text-center text-xs text-[#94A3B8]">
            No open paper positions. Click{' '}
            <span className="text-[#F8FAFC] font-semibold">Evaluate Verified Bars</span> after
            fetching fresh Twelve Data candles to check armed strategies for qualifying entries.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                <tr>
                  <th className="py-2 pr-2">Version</th>
                  <th className="py-2 px-2">Signal UTC</th>
                  <th className="py-2 px-2">Side</th>
                  <th className="py-2 px-2 text-right">Entry</th>
                  <th className="py-2 px-2 text-right">SL / TP</th>
                  <th className="py-2 px-2 text-center">All Rules</th>
                  <th className="py-2 px-2">Entry Reason</th>
                  <th className="py-2 pl-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
                {paperState.openPositions.map((pos) => (
                  <tr key={pos.id}>
                    <td className="py-2.5 pr-2 text-[#11CDEF] font-semibold whitespace-nowrap">
                      {pos.strategyVersion}
                    </td>
                    <td className="py-2.5 px-2 text-[#CBD5E1] whitespace-nowrap">
                      {pos.signalTimestampUtc.slice(5, 16)}
                    </td>
                    <td
                      className={`py-2.5 px-2 font-bold ${
                        pos.direction === 'BUY' ? 'text-[#00E676]' : 'text-[#FF3366]'
                      }`}
                    >
                      {pos.direction}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[#F8FAFC]">
                      {pos.entryPrice.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-2 text-right whitespace-nowrap">
                      <span className="text-[#FF3366]">{pos.stopLoss.toFixed(2)}</span> /{' '}
                      <span className="text-[#00E676]">{pos.takeProfit.toFixed(2)}</span>
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      {pos.allConditionsSatisfied !== false ? (
                        <span className="inline-flex items-center gap-1 text-[#00E676] font-bold text-[10px]">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          YES
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#FF3366] font-bold text-[10px]">
                          <XCircle className="w-3.5 h-3.5" />
                          NO
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-[#94A3B8] font-sans text-[11px] max-w-[240px] truncate">
                      {pos.entryReason}
                    </td>
                    <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          closePaperPositionManually(pos.id, xauPrice ?? pos.entryPrice)
                        }
                        className="px-2.5 py-1 rounded bg-[#1E293B] hover:bg-[#FF3366]/20 hover:text-[#FF3366] text-[11px] font-bold text-[#CBD5E1] cursor-pointer"
                      >
                        Close Paper
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Closed Paper Trades Ledger + Chronological Forward Evaluation Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-8 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
            Closed Paper Trade Record ({paperState.closedTrades.length})
          </h3>
          {paperCurve.length > 0 && (
            <EquityDrawdownChart points={paperCurve} environment="PAPER_TRADING" height={170} />
          )}
          {paperState.closedTrades.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#94A3B8]">
              Closed paper trades will appear here with signal timestamp, version, entry, SL, TP, simulated exit, net R, entry reason, and all-conditions audit status.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#111827] text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                  <tr>
                    <th className="py-2 pr-2">Version</th>
                    <th className="py-2 px-2">Signal UTC</th>
                    <th className="py-2 px-2">Side</th>
                    <th className="py-2 px-2 text-right">Entry → Exit</th>
                    <th className="py-2 px-2 text-center">Rules</th>
                    <th className="py-2 px-2 text-right">Net R</th>
                    <th className="py-2 px-2">Exit Reason</th>
                    <th className="py-2 pl-2 text-right">Journal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
                  {paperState.closedTrades.map((tr) => (
                    <tr key={tr.id}>
                      <td className="py-2 pr-2 text-[#11CDEF]">{tr.strategyVersion}</td>
                      <td className="py-2 px-2 text-[#CBD5E1] whitespace-nowrap">
                        {tr.signalTimestampUtc.slice(5, 16)}
                      </td>
                      <td
                        className={`py-2 px-2 font-bold ${
                          tr.direction === 'BUY' ? 'text-[#00E676]' : 'text-[#FF3366]'
                        }`}
                      >
                        {tr.direction}
                      </td>
                      <td className="py-2 px-2 text-right text-[#CBD5E1] whitespace-nowrap">
                        {tr.entryPrice.toFixed(2)} → {tr.exitPrice?.toFixed(2) ?? '—'}
                      </td>
                      <td className="py-2 px-2 text-center">
                        <span
                          className={`text-[10px] font-bold ${
                            tr.allConditionsSatisfied !== false
                              ? 'text-[#00E676]'
                              : 'text-[#FF3366]'
                          }`}
                        >
                          {tr.allConditionsSatisfied !== false ? 'PASS' : 'UNMET'}
                        </span>
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-bold ${
                          (tr.netR ?? 0) >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                        }`}
                      >
                        {tr.netR !== null
                          ? `${tr.netR >= 0 ? '+' : ''}${tr.netR.toFixed(2)}R`
                          : '—'}
                      </td>
                      <td className="py-2 px-2 text-[#94A3B8] text-[10px]">
                        {tr.exitReason?.replace(/_/g, ' ') ?? '—'}
                      </td>
                      <td className="py-2 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            promoteTradeToJournal(tr);
                            setActiveTab('JOURNAL');
                          }}
                          className="text-[#11CDEF] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <BookOpen className="w-3 h-3" />
                          <span>Log</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Chronological Evaluation Log */}
        <aside className="lg:col-span-4 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
            Forward Evaluation Log ({paperState.signalLog.length})
          </h3>
          {paperState.signalLog.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#64748B]">
              No forward bar evaluations recorded yet.
            </div>
          ) : (
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {paperState.signalLog.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2 font-mono">
                    <span
                      className={`font-bold ${
                        entry.decision === 'BUY'
                          ? 'text-[#00E676]'
                          : entry.decision === 'SELL'
                            ? 'text-[#FF3366]'
                            : 'text-[#FFD700]'
                      }`}
                    >
                      {entry.decision} · {entry.strategyVersion}
                    </span>
                    <span
                      className={`text-[10px] font-bold ${
                        entry.allConditionsSatisfied ? 'text-[#00E676]' : 'text-[#94A3B8]'
                      }`}
                    >
                      {entry.allConditionsSatisfied ? 'ALL RULES PASS' : 'WAIT / UNMET'}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-[#64748B]">
                    {entry.timestampUtc.slice(0, 16)} UTC @ {entry.price.toFixed(2)}
                  </div>
                  <p className="text-[#CBD5E1] leading-snug">{entry.summary}</p>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

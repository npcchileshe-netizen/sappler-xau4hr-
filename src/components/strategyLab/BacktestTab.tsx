import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  FlaskConical,
  ListFilter,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import { useArgonStore } from '../../store/useArgonStore';
import { buildDataProvenanceBundle } from '../../engine/strategyLab/evaluator';
import { EquityDrawdownChart, TradeAnatomyChart } from './StrategyCharts';
import { FinalStrategyConclusionCard } from './FinalStrategyConclusionCard';
import { StrategyDiagnosisPanel } from './StrategyDiagnosisPanel';
import { PROMOTION_STATUS_META, resolveEffectivePromotionStatus } from '../../engine/strategyLab/validationEngine';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import {
  buildBacktestSummaryConclusion,
  buildOpportunityAuditConclusion,
  buildRuleEffectivenessConclusion,
} from '../../engine/conclusions/strategyLabConclusions';
import type {
  ExecutionCostProfile,
  OpportunityLifecycleRecord,
  OpportunityLifecycleStatus,
  StrategyTradeRecord,
  TradingSessionBucket,
} from '../../engine/strategyLab/types';

const STATUS_DISPLAY: Record<
  OpportunityLifecycleStatus,
  { label: string; color: string }
> = {
  COMPLETED_TRADE: { label: 'Completed Trade', color: 'text-[#00E676]' },
  APPROVED_TRADE: { label: 'Approved Trade', color: 'text-[#11CDEF]' },
  REJECTED_TRADE: { label: 'Rejected Trade', color: 'text-[#FF3366]' },
  EXPIRED_OPPORTUNITY: { label: 'Expired', color: 'text-[#FFD700]' },
};

export function BacktestTab() {
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const {
    strategies,
    selectedStrategyId,
    setSelectedStrategyId,
    activeDeployment,
    defaultCostProfile,
    setDefaultCostProfile,
    backtestDateRange,
    setBacktestDateRange,
    backtestSubView,
    setBacktestSubView,
    lastBacktestResult,
    lastRuleEffectivenessReport,
    runBacktestForStrategy,
    runRuleEffectivenessForLastBacktest,
    runFourVersionOptimizationStudy,
    promoteTradeToJournal,
    promoteRejectedToJournal,
    setActiveTab,
  } = useStrategyLabStore();

  const [costDraft, setCostDraft] = useState<ExecutionCostProfile>({ ...defaultCostProfile });
  const [startDateDraft, setStartDateDraft] = useState<string>(
    backtestDateRange.startDateUtc ?? ''
  );
  const [endDateDraft, setEndDateDraft] = useState<string>(
    backtestDateRange.endDateUtc ?? ''
  );
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [selectedOppId, setSelectedOppId] = useState<string | null>(null);

  // Opportunity Audit filters
  const [oppDirFilter, setOppDirFilter] = useState<'ALL' | 'BUY' | 'SELL' | 'NONE'>('ALL');
  const [oppStatusFilter, setOppStatusFilter] = useState<'ALL' | OpportunityLifecycleStatus>('ALL');
  const [oppReasonFilter, setOppReasonFilter] = useState<string>('ALL');
  const [oppSessionFilter, setOppSessionFilter] = useState<'ALL' | TradingSessionBucket>('ALL');

  const inspectedStrategy =
    strategies.find((s) => s.id === selectedStrategyId) ?? strategies[0];

  const liveProvenance = useMemo(
    () =>
      buildDataProvenanceBundle({
        symbol: inspectedStrategy.instrument,
        primaryTimeframe: inspectedStrategy.primaryTimeframe,
        requiredTimeframes: ['H4', 'H1', ...inspectedStrategy.supportingTimeframes],
        seriesCache: seriesCache ?? {},
      }),
    [inspectedStrategy, seriesCache]
  );

  const applyQuickRange = (daysBack: number | null) => {
    if (daysBack === null) {
      setStartDateDraft('');
      setEndDateDraft('');
      setBacktestDateRange({ startDateUtc: null, endDateUtc: null });
      return;
    }
    const newestIso = liveProvenance.overlappingEndUtc?.slice(0, 10);
    const endMs = newestIso ? Date.parse(`${newestIso}T23:59:59Z`) : Date.now();
    const startMs = endMs - daysBack * 24 * 3600_000;
    const sStr = new Date(startMs).toISOString().slice(0, 10);
    const eStr = new Date(endMs).toISOString().slice(0, 10);
    setStartDateDraft(sStr);
    setEndDateDraft(eStr);
    setBacktestDateRange({ startDateUtc: sStr, endDateUtc: eStr });
  };

  const handleRunBacktest = () => {
    setDefaultCostProfile(costDraft);
    const range = {
      startDateUtc: startDateDraft.trim() || null,
      endDateUtc: endDateDraft.trim() || null,
    };
    setBacktestDateRange(range);
    const res = runBacktestForStrategy(inspectedStrategy.id, costDraft, range);
    setSelectedTradeId(res?.trades[0]?.id ?? null);
    setSelectedOppId(res?.opportunityLifecycle[0]?.id ?? null);
  };

  const result = lastBacktestResult;

  const inspectedTrade: StrategyTradeRecord | null = useMemo(() => {
    if (!result || result.trades.length === 0) return null;
    return result.trades.find((t) => t.id === selectedTradeId) ?? result.trades[0];
  }, [result, selectedTradeId]);

  const filteredOpportunities: ReadonlyArray<OpportunityLifecycleRecord> = useMemo(() => {
    if (!result) return [];
    return result.opportunityLifecycle.filter((opp) => {
      if (oppDirFilter === 'NONE' && opp.direction !== null) return false;
      if ((oppDirFilter === 'BUY' || oppDirFilter === 'SELL') && opp.direction !== oppDirFilter) {
        return false;
      }
      if (oppStatusFilter !== 'ALL' && opp.status !== oppStatusFilter) return false;
      if (oppReasonFilter !== 'ALL' && opp.primaryRejectionCode !== oppReasonFilter) return false;
      if (oppSessionFilter !== 'ALL' && opp.session !== oppSessionFilter) return false;
      return true;
    });
  }, [result, oppDirFilter, oppStatusFilter, oppReasonFilter, oppSessionFilter]);

  const inspectedOpportunity = useMemo(() => {
    if (filteredOpportunities.length === 0) return null;
    return (
      filteredOpportunities.find((o) => o.id === selectedOppId) ??
      filteredOpportunities[0]
    );
  }, [filteredOpportunities, selectedOppId]);

  const backtestConclusion = useMemo(
    () => buildBacktestSummaryConclusion(result),
    [result]
  );

  const opportunityAuditConclusion = useMemo(
    () => buildOpportunityAuditConclusion(result),
    [result]
  );

  const ruleEffectivenessConclusion = useMemo(
    () => buildRuleEffectivenessConclusion(lastRuleEffectivenessReport),
    [lastRuleEffectivenessReport]
  );

  const inputClass =
    'w-full rounded-lg bg-[#090D1A] border border-[#283548] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]';

  return (
    <div className="space-y-4">
      {/* Replay Controls, Date Range Selection & ECN Cost Profile */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#FFD700]">
              HYPOTHETICAL SIMULATION · ZERO LOOK-AHEAD · CONSERVATIVE SL-FIRST TIE-BREAK
            </div>
            <h2 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
              Chronological Historical Backtest &amp; Period Controls
            </h2>
            <p className="text-[11px] font-mono text-[#94A3B8] mt-0.5">
              Research Backtest Selector only — Active Strategy remains{' '}
              <strong className="text-[#00E676]">
                {activeDeployment.strategyName} ({activeDeployment.strategyVersion})
              </strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0 max-w-full">
            <select
              value={inspectedStrategy.id}
              onChange={(e) => setSelectedStrategyId(e.target.value)}
              className="rounded-lg bg-[#090D1A] border border-[#283548] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] w-full sm:w-auto sm:max-w-[340px] max-w-full min-w-0 truncate"
            >
              {strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.version})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleRunBacktest}
              className="px-4 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run Backtest</span>
            </button>
          </div>
        </div>

        {/* User-Selectable UTC Date Range + Quick Presets */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2.5 border-t border-[#1E293B] items-end">
          <div className="md:col-span-3">
            <label className="block text-[10px] font-semibold text-[#94A3B8] mb-1 inline-flex items-center gap-1">
              <Calendar className="w-3 h-3 text-[#11CDEF]" />
              <span>Start Date (UTC)</span>
            </label>
            <input
              type="date"
              value={startDateDraft}
              onChange={(e) => setStartDateDraft(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[10px] font-semibold text-[#94A3B8] mb-1 inline-flex items-center gap-1">
              <Calendar className="w-3 h-3 text-[#11CDEF]" />
              <span>End Date (UTC)</span>
            </label>
            <input
              type="date"
              value={endDateDraft}
              onChange={(e) => setEndDateDraft(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="md:col-span-6 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => applyQuickRange(null)}
              className="px-2.5 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[11px] font-mono text-[#CBD5E1] cursor-pointer"
            >
              Max Verified
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(90)}
              className="px-2.5 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[11px] font-mono text-[#CBD5E1] cursor-pointer"
            >
              Last 90D
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(60)}
              className="px-2.5 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[11px] font-mono text-[#CBD5E1] cursor-pointer"
            >
              Last 60D
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(30)}
              className="px-2.5 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[11px] font-mono text-[#CBD5E1] cursor-pointer"
            >
              Last 30D
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange(7)}
              className="px-2.5 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[11px] font-mono text-[#CBD5E1] cursor-pointer"
            >
              Last 7D
            </button>
            <span className="text-[10px] font-mono text-[#64748B] ml-auto">
              Verified: {liveProvenance.overlappingStartUtc?.slice(0, 10) ?? '—'} →{' '}
              {liveProvenance.overlappingEndUtc?.slice(0, 10) ?? '—'}
            </span>
          </div>
        </div>

        {/* Standard ECN Execution Cost Inputs */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2.5 border-t border-[#1E293B]">
          <div>
            <label className="block text-[10px] font-semibold text-[#94A3B8] mb-1">
              Spread ($/oz)
            </label>
            <input
              type="number"
              step={0.05}
              min={0}
              value={costDraft.spreadDollars}
              onChange={(e) =>
                setCostDraft((c) => ({ ...c, spreadDollars: Math.max(0, Number(e.target.value) || 0) }))
              }
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-[#94A3B8] mb-1">
              Slippage ($/side)
            </label>
            <input
              type="number"
              step={0.05}
              min={0}
              value={costDraft.slippageDollarsPerSide}
              onChange={(e) =>
                setCostDraft((c) => ({
                  ...c,
                  slippageDollarsPerSide: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-[#94A3B8] mb-1">
              Commission ($/lot RT)
            </label>
            <input
              type="number"
              step={0.5}
              min={0}
              value={costDraft.commissionPerLotRoundTurn}
              onChange={(e) =>
                setCostDraft((c) => ({
                  ...c,
                  commissionPerLotRoundTurn: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-[#94A3B8] mb-1">
              Starting Equity ($)
            </label>
            <input
              type="number"
              step={500}
              min={500}
              value={costDraft.accountEquity}
              onChange={(e) =>
                setCostDraft((c) => ({
                  ...c,
                  accountEquity: Math.max(500, Number(e.target.value) || 10000),
                }))
              }
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-[#94A3B8] mb-1">
              Risk / Trade (%)
            </label>
            <input
              type="number"
              step={0.25}
              min={0.1}
              max={5}
              value={costDraft.riskPerTradePct}
              onChange={(e) =>
                setCostDraft((c) => ({
                  ...c,
                  riskPerTradePct: Math.min(5, Math.max(0.1, Number(e.target.value) || 1)),
                }))
              }
              className={inputClass}
            />
          </div>
        </div>
      </section>

      {/* Backtest Sub-View Switcher (Replay & Trades | Opportunity Audit | Rule Effectiveness) */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#1E293B] pb-2">
        <button
          type="button"
          onClick={() => setBacktestSubView('REPLAY')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
            backtestSubView === 'REPLAY'
              ? 'bg-[#5E72E4]/20 text-[#F8FAFC] border border-[#5E72E4]/60'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <Play className="w-3.5 h-3.5" />
          <span>Replay &amp; Trades{result ? ` (${result.trades.length})` : ''}</span>
        </button>

        <button
          type="button"
          onClick={() => setBacktestSubView('OPPORTUNITIES')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
            backtestSubView === 'OPPORTUNITIES'
              ? 'bg-[#FFD700]/15 text-[#FFD700] border border-[#FFD700]/45'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <ListFilter className="w-3.5 h-3.5" />
          <span>
            Opportunity Audit
            {result ? ` (${result.opportunitySummary.uniqueOpportunitiesCount} unique)` : ''}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setBacktestSubView('RULE_EFFECTIVENESS')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
            backtestSubView === 'RULE_EFFECTIVENESS'
              ? 'bg-[#11CDEF]/15 text-[#11CDEF] border border-[#11CDEF]/45'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <FlaskConical className="w-3.5 h-3.5" />
          <span>Rule Effectiveness</span>
        </button>
      </div>

      {!result ? (
        <div className="space-y-4">
          <ModuleConclusionBar conclusion={backtestConclusion} />
          <div className="bg-[#111827] border border-[#283548] rounded-xl p-8 text-center space-y-3">
            <SlidersHorizontal className="w-7 h-7 text-[#5E72E4] mx-auto" />
            <div className="text-sm font-extrabold text-[#F8FAFC]">
              Ready to Replay Verified Twelve Data Candles
            </div>
            <p className="text-xs text-[#94A3B8] max-w-xl mx-auto leading-relaxed">
              Click <span className="text-[#F8FAFC] font-semibold">Run Backtest</span> above to evaluate{' '}
              <span className="font-mono text-[#11CDEF]">
                {inspectedStrategy.name} ({inspectedStrategy.version})
              </span>{' '}
              chronologically with zero look-ahead bias, deduplicated opportunity tracking, and Standard ECN execution costs.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Data Sufficiency & Coverage Integrity Banner */}
          <section className="bg-[#111827] border border-[#283548] rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
              <div className="flex items-center gap-2 text-[#CBD5E1]">
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 ${
                    result.coverageCheck.dataSufficiencyLevel === 'ROBUST'
                      ? 'text-[#00E676]'
                      : result.coverageCheck.dataSufficiencyLevel === 'MODERATE'
                        ? 'text-[#11CDEF]'
                        : 'text-[#FFD700]'
                  }`}
                />
                <span className="font-bold text-[#F8FAFC]">DATA SUFFICIENCY:</span>
                <span className="text-[#94A3B8]">{result.coverageCheck.dataSufficiencyMessage}</span>
              </div>
              <span className="text-[#94A3B8]">
                Window: <strong className="text-[#CBD5E1]">{result.dateRangeStartUtc?.slice(0, 16) ?? '—'}</strong> →{' '}
                <strong className="text-[#CBD5E1]">{result.dateRangeEndUtc?.slice(0, 16) ?? '—'} UTC</strong> ·{' '}
                {result.barsReplayed.toLocaleString()} bars · {result.coverageCheck.sessionCount}/4 sessions
              </span>
            </div>

            <div className="flex flex-wrap gap-2 text-[10px] font-mono tabular-nums">
              {result.coverageCheck.timeframeCoverage.map((cov) => (
                <span
                  key={cov.timeframe}
                  className="px-2 py-1 rounded bg-[#090D1A] border border-[#1E293B] text-[#94A3B8]"
                >
                  <strong className="text-[#F8FAFC]">{cov.timeframe}:</strong>{' '}
                  {cov.barCount.toLocaleString()} closed ({cov.coverageDays.toFixed(1)}d)
                  {cov.incompleteBarsExcluded > 0
                    ? ` · ${cov.incompleteBarsExcluded} forming excl.`
                    : ''}
                  {cov.missingGapsCount > 0 ? ` · ${cov.missingGapsCount} gap(s)` : ''}
                </span>
              ))}
            </div>

            {result.newsLimitationNote && (
              <div className="text-[11px] font-mono text-[#94A3B8]">
                Macro News: {result.newsLimitationNote}
              </div>
            )}

            {result.coverageCheck.truncationWarning && (
              <div className="rounded-lg bg-[#090D1A] border border-[#FFD700]/40 px-3 py-2 flex items-start gap-2 text-xs text-[#FFD700]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{result.coverageCheck.truncationWarning}</span>
              </div>
            )}
          </section>

          {/* SUB-VIEW 1: REPLAY & TRADES */}
          {backtestSubView === 'REPLAY' && (
            <>
              <ModuleConclusionBar conclusion={backtestConclusion} />
              <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <div className="border-r border-[#1E293B] pr-3 last:border-r-0">
                    <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-bold">
                      Total Net R / Return
                    </div>
                    <div
                      className={`text-lg font-mono font-extrabold tabular-nums mt-0.5 ${
                        result.metrics.totalNetR >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                      }`}
                    >
                      {result.metrics.totalNetR >= 0 ? '+' : ''}
                      {result.metrics.totalNetR.toFixed(2)}R{' '}
                      <span className="text-xs font-bold">
                        ({result.metrics.netReturnPct >= 0 ? '+' : ''}
                        {result.metrics.netReturnPct.toFixed(2)}%)
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-[#94A3B8]">
                      Gross {result.metrics.totalGrossR.toFixed(2)}R · Cost -{result.metrics.totalCostR.toFixed(2)}R
                    </div>
                  </div>

                  <div className="border-r border-[#1E293B] pr-3">
                    <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-bold">
                      Expectancy
                    </div>
                    <div
                      className={`text-lg font-mono font-extrabold tabular-nums mt-0.5 ${
                        (result.metrics.expectancyR ?? 0) >= 0 ? 'text-[#11CDEF]' : 'text-[#FF3366]'
                      }`}
                    >
                      {result.metrics.expectancyR !== null
                        ? `${result.metrics.expectancyR >= 0 ? '+' : ''}${result.metrics.expectancyR.toFixed(2)}R`
                        : '—'}
                    </div>
                    <div className="text-[10px] font-mono text-[#94A3B8]">Per closed trade</div>
                  </div>

                  <div className="border-r border-[#1E293B] pr-3">
                    <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-bold">
                      Win Rate
                    </div>
                    <div className="text-lg font-mono font-extrabold tabular-nums text-[#F8FAFC] mt-0.5">
                      {result.metrics.winRatePct !== null ? `${result.metrics.winRatePct.toFixed(1)}%` : '—'}
                    </div>
                    <div className="text-[10px] font-mono text-[#94A3B8]">
                      {result.metrics.wins}W / {result.metrics.losses}L ({result.metrics.totalClosedTrades} closed)
                    </div>
                  </div>

                  <div className="border-r border-[#1E293B] pr-3">
                    <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-bold">
                      Profit Factor
                    </div>
                    <div className="text-lg font-mono font-extrabold tabular-nums text-[#F8FAFC] mt-0.5">
                      {result.metrics.profitFactor !== null ? result.metrics.profitFactor.toFixed(2) : '—'}
                    </div>
                    <div className="text-[10px] font-mono text-[#94A3B8]">
                      Avg R:R {result.metrics.avgAchievedRR !== null ? `1:${result.metrics.avgAchievedRR.toFixed(2)}` : '—'}
                    </div>
                  </div>

                  <div className="border-r border-[#1E293B] pr-3">
                    <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-bold">
                      Max Drawdown
                    </div>
                    <div className="text-lg font-mono font-extrabold tabular-nums text-[#FF3366] mt-0.5">
                      -{result.metrics.maxDrawdownR.toFixed(2)}R
                    </div>
                    <div className="text-[10px] font-mono text-[#94A3B8]">
                      -{result.metrics.maxDrawdownPct.toFixed(2)}% peak-to-trough
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-bold">
                      Unique Opps
                    </div>
                    <div className="text-lg font-mono font-extrabold tabular-nums text-[#FFD700] mt-0.5">
                      {result.opportunitySummary.uniqueOpportunitiesCount}
                    </div>
                    <div className="text-[10px] font-mono text-[#94A3B8]">
                      {result.opportunitySummary.repeatedEvaluationsCollapsed} repeat bars collapsed
                    </div>
                  </div>
                </div>

                <EquityDrawdownChart
                  points={result.equityCurve}
                  environment="HYPOTHETICAL_BACKTEST"
                />
              </section>

              {result.finalConclusion && (
                <FinalStrategyConclusionCard
                  title={`${result.strategy.name} (${result.strategy.version})`}
                  subtitle={`Replayed ${result.barsReplayed.toLocaleString()} closed bars · ${result.dateRangeStartUtc?.slice(0, 10) ?? '—'} → ${result.dateRangeEndUtc?.slice(0, 10) ?? '—'} UTC`}
                  conclusion={result.finalConclusion}
                  promotionStatus={
                    strategies.find((s) => s.id === result.strategy.id)?.promotionStatus ??
                    resolveEffectivePromotionStatus(result.strategy)
                  }
                />
              )}

              {result.diagnosis && result.validationAudit && (
                <StrategyDiagnosisPanel
                  strategyLabel={`${result.strategy.name} (${result.strategy.version}) · Gate Status: ${
                    PROMOTION_STATUS_META[
                      strategies.find((s) => s.id === result.strategy.id)?.promotionStatus ??
                        resolveEffectivePromotionStatus(result.strategy)
                    ].label
                  }`}
                  diagnosis={result.diagnosis}
                  validationAudit={result.validationAudit}
                />
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <section className="lg:col-span-7 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#1E293B]">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                      Qualifying Closed Trades ({result.trades.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setBacktestSubView('OPPORTUNITIES')}
                      className="text-[11px] font-mono text-[#11CDEF] hover:underline cursor-pointer"
                    >
                      Inspect {result.opportunitySummary.uniqueOpportunitiesCount} Unique Opportunities →
                    </button>
                  </div>

                  {result.trades.length === 0 ? (
                    <div className="py-10 text-center space-y-2 text-xs text-[#94A3B8]">
                      <div>No bars satisfied all required rules in this verified historical window.</div>
                      <button
                        type="button"
                        onClick={() => setBacktestSubView('RULE_EFFECTIVENESS')}
                        className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[#11CDEF] font-bold cursor-pointer"
                      >
                        Open Rule Effectiveness Report →
                      </button>
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-[#111827] text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                          <tr>
                            <th className="py-2 pr-2">Signal UTC</th>
                            <th className="py-2 px-2">Side</th>
                            <th className="py-2 px-2 text-right">Entry</th>
                            <th className="py-2 px-2 text-right">Exit</th>
                            <th className="py-2 px-2 text-right">Net R</th>
                            <th className="py-2 px-2">Session</th>
                            <th className="py-2 pl-2">Exit Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
                          {result.trades.map((tr) => {
                            const isSelected = inspectedTrade?.id === tr.id;
                            return (
                              <tr
                                key={tr.id}
                                onClick={() => setSelectedTradeId(tr.id)}
                                className={`cursor-pointer transition-colors ${
                                  isSelected ? 'bg-[#161F33]' : 'hover:bg-[#090D1A]'
                                }`}
                              >
                                <td className="py-2 pr-2 text-[#CBD5E1] whitespace-nowrap">
                                  {tr.signalTimestampUtc.slice(5, 16)}
                                </td>
                                <td
                                  className={`py-2 px-2 font-bold ${
                                    tr.direction === 'BUY' ? 'text-[#00E676]' : 'text-[#FF3366]'
                                  }`}
                                >
                                  {tr.direction}
                                </td>
                                <td className="py-2 px-2 text-right text-[#F8FAFC]">
                                  {tr.entryPrice.toFixed(2)}
                                </td>
                                <td className="py-2 px-2 text-right text-[#CBD5E1]">
                                  {tr.exitPrice !== null ? tr.exitPrice.toFixed(2) : '—'}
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
                                <td className="py-2 px-2 text-[#94A3B8] text-[11px]">{tr.session}</td>
                                <td className="py-2 pl-2 text-[10px] text-[#94A3B8]">
                                  {tr.exitReason?.replace(/_/g, ' ') ?? 'OPEN'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <aside className="lg:col-span-5 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
                  {inspectedTrade ? (
                    <>
                      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
                        <div>
                          <div className="text-[10px] font-mono uppercase text-[#11CDEF] font-bold">
                            INDIVIDUAL TRADE INSPECTOR
                          </div>
                          <h3 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
                            {inspectedTrade.direction} {inspectedTrade.symbol} @{' '}
                            {inspectedTrade.entryPrice.toFixed(2)}
                          </h3>
                          <div className="text-[11px] font-mono text-[#94A3B8]">
                            {inspectedTrade.signalTimestampUtc} UTC · {inspectedTrade.session} ·{' '}
                            {inspectedTrade.marketRegime.replace(/_/g, ' ')}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            promoteTradeToJournal(inspectedTrade);
                            setActiveTab('JOURNAL');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-bold text-[#11CDEF] inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Journal</span>
                        </button>
                      </div>

                      <TradeAnatomyChart trade={inspectedTrade} />

                      <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums bg-[#090D1A] border border-[#1E293B] rounded-lg p-2.5">
                        <div>
                          <span className="text-[#64748B] block text-[10px]">SL / TP</span>
                          <span className="text-[#FF3366]">{inspectedTrade.stopLoss.toFixed(2)}</span> /{' '}
                          <span className="text-[#00E676]">{inspectedTrade.takeProfit.toFixed(2)}</span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block text-[10px]">Gross / Cost / Net</span>
                          <span className="text-[#F8FAFC]">
                            {inspectedTrade.grossR?.toFixed(2) ?? '—'}R / -{inspectedTrade.costImpactR.toFixed(2)}R /{' '}
                            <strong
                              className={
                                (inspectedTrade.netR ?? 0) >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                              }
                            >
                              {inspectedTrade.netR?.toFixed(2) ?? '—'}R
                            </strong>
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block text-[10px]">MFE / MAE / Bars</span>
                          <span className="text-[#CBD5E1]">
                            +{inspectedTrade.mfeR.toFixed(2)}R / -{inspectedTrade.maeR.toFixed(2)}R ·{' '}
                            {inspectedTrade.holdingBars}b
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1 text-xs">
                        <div className="text-[11px] text-[#CBD5E1]">
                          <span className="font-bold text-[#94A3B8]">Entry: </span>
                          {inspectedTrade.entryReason}
                        </div>
                        {inspectedTrade.exitDetail && (
                          <div className="text-[11px] text-[#CBD5E1]">
                            <span className="font-bold text-[#94A3B8]">Exit: </span>
                            {inspectedTrade.exitDetail}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1 pt-2 border-t border-[#1E293B]">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                          Rule Verification Checklist
                        </div>
                        {inspectedTrade.ruleChecklist.map((chk) => (
                          <div
                            key={chk.id}
                            className="flex items-start gap-2 text-[11px] py-1 border-b border-[#1E293B]/60 last:border-b-0"
                          >
                            {chk.passed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#00E676] shrink-0 mt-0.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-[#FFD700] shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0">
                              <span className="font-semibold text-[#F8FAFC]">{chk.label}</span>{' '}
                              <span className="text-[10px] font-mono text-[#64748B]">
                                ({chk.enforcement})
                              </span>
                              <div className="text-[#94A3B8]">{chk.detail}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="py-12 text-center text-xs text-[#64748B]">
                      Select any qualifying trade to inspect its OHLC anatomy and rule checklist.
                    </div>
                  )}
                </aside>
              </div>
            </>
          )}

          {/* SUB-VIEW 2: DEDUPLICATED OPPORTUNITY AUDIT */}
          {backtestSubView === 'OPPORTUNITIES' && (
            <div className="space-y-4">
              <ModuleConclusionBar conclusion={opportunityAuditConclusion} />
              {/* Deduplication Reconciliation Strip */}
              <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B]">
                  <div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                      Deduplicated Opportunity Lifecycle Audit
                    </h3>
                    <p className="text-[11px] text-[#94A3B8]">
                      Unique setup IDs collapse repeated bar evaluations until expiry (direction flip, level break, or 12 elapsed bars).
                    </p>
                  </div>
                  <div className="text-[11px] font-mono text-[#11CDEF]">
                    {result.opportunitySummary.totalRawBarEvaluations} raw bars →{' '}
                    <strong>{result.opportunitySummary.uniqueOpportunitiesCount}</strong> unique setups
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] uppercase text-[#64748B] font-bold">Unique Opps</div>
                    <div className="text-base font-extrabold text-[#F8FAFC]">
                      {result.opportunitySummary.uniqueOpportunitiesCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#64748B] font-bold">Repeated Collapsed</div>
                    <div className="text-base font-extrabold text-[#94A3B8]">
                      {result.opportunitySummary.repeatedEvaluationsCollapsed}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#64748B] font-bold">Completed Trades</div>
                    <div className="text-base font-extrabold text-[#00E676]">
                      {result.opportunitySummary.completedTradesCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#64748B] font-bold">Rejected</div>
                    <div className="text-base font-extrabold text-[#FF3366]">
                      {result.opportunitySummary.rejectedOpportunitiesCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#64748B] font-bold">Expired (12b / Break)</div>
                    <div className="text-base font-extrabold text-[#FFD700]">
                      {result.opportunitySummary.expiredOpportunitiesCount}
                    </div>
                  </div>
                </div>

                {/* Filters */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2.5 border-t border-[#1E293B]">
                  <select
                    value={oppDirFilter}
                    onChange={(e) => setOppDirFilter(e.target.value as 'ALL' | 'BUY' | 'SELL' | 'NONE')}
                    className={inputClass}
                  >
                    <option value="ALL">Direction: All</option>
                    <option value="BUY">BUY Only</option>
                    <option value="SELL">SELL Only</option>
                    <option value="NONE">Neutral / No Direction</option>
                  </select>
                  <select
                    value={oppStatusFilter}
                    onChange={(e) => setOppStatusFilter(e.target.value as 'ALL' | OpportunityLifecycleStatus)}
                    className={inputClass}
                  >
                    <option value="ALL">Status: All</option>
                    <option value="COMPLETED_TRADE">Completed Trade</option>
                    <option value="APPROVED_TRADE">Approved Trade</option>
                    <option value="REJECTED_TRADE">Rejected Trade</option>
                    <option value="EXPIRED_OPPORTUNITY">Expired Opportunity</option>
                  </select>
                  <select
                    value={oppReasonFilter}
                    onChange={(e) => setOppReasonFilter(e.target.value)}
                    className={inputClass}
                  >
                    <option value="ALL">Blocking Rule: All</option>
                    {result.opportunitySummary.byRejectionCode.map((row) => (
                      <option key={row.code} value={row.code}>
                        {row.code} ({row.count} · {row.pctOfRejected.toFixed(0)}%)
                      </option>
                    ))}
                  </select>
                  <select
                    value={oppSessionFilter}
                    onChange={(e) => setOppSessionFilter(e.target.value as 'ALL' | TradingSessionBucket)}
                    className={inputClass}
                  >
                    <option value="ALL">Session: All</option>
                    <option value="ASIA">Asia</option>
                    <option value="LONDON">London</option>
                    <option value="NEW_YORK">New York</option>
                    <option value="OFF_HOURS">Off-Hours</option>
                  </select>
                </div>
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <section className="lg:col-span-7 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-2.5">
                  <div className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                    Matching Unique Opportunities ({filteredOpportunities.length})
                  </div>
                  <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-[#111827] text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                        <tr>
                          <th className="py-2 pr-2">Opp ID / First UTC</th>
                          <th className="py-2 px-2">Side</th>
                          <th className="py-2 px-2">Status</th>
                          <th className="py-2 px-2 text-right">Evals</th>
                          <th className="py-2 px-2">Session</th>
                          <th className="py-2 pl-2">Primary Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
                        {filteredOpportunities.slice(0, 150).map((opp) => {
                          const meta = STATUS_DISPLAY[opp.status];
                          const isSelected = inspectedOpportunity?.id === opp.id;
                          return (
                            <tr
                              key={opp.id}
                              onClick={() => setSelectedOppId(opp.id)}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-[#161F33]' : 'hover:bg-[#090D1A]'
                              }`}
                            >
                              <td className="py-2 pr-2 whitespace-nowrap">
                                <div className="text-[#CBD5E1] font-semibold">{opp.id}</div>
                                <div className="text-[10px] text-[#64748B]">
                                  {opp.firstDetectedUtc.slice(5, 16)}
                                </div>
                              </td>
                              <td
                                className={`py-2 px-2 font-bold ${
                                  opp.direction === 'BUY'
                                    ? 'text-[#00E676]'
                                    : opp.direction === 'SELL'
                                      ? 'text-[#FF3366]'
                                      : 'text-[#64748B]'
                                }`}
                              >
                                {opp.direction ?? 'NONE'}
                              </td>
                              <td className={`py-2 px-2 font-bold text-[11px] whitespace-nowrap ${meta.color}`}>
                                {meta.label}
                              </td>
                              <td className="py-2 px-2 text-right text-[#94A3B8]">
                                {opp.evaluationCount}x
                              </td>
                              <td className="py-2 px-2 text-[#94A3B8] text-[11px]">{opp.session}</td>
                              <td className="py-2 pl-2 font-sans text-[11px] text-[#CBD5E1] max-w-[210px] truncate">
                                {opp.primaryRejectionCode
                                  ? opp.primaryRejectionCode.replace(/_/g, ' ')
                                  : opp.linkedTradeNetR !== null
                                    ? `${opp.linkedTradeNetR >= 0 ? '+' : ''}${opp.linkedTradeNetR.toFixed(2)}R`
                                    : 'Approved'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>

                <aside className="lg:col-span-5 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
                  {inspectedOpportunity ? (
                    <>
                      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
                        <div>
                          <div className="text-[10px] font-mono uppercase font-bold text-[#FFD700]">
                            OPPORTUNITY LIFECYCLE INSPECTOR · {inspectedOpportunity.id}
                          </div>
                          <h4 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
                            {inspectedOpportunity.direction ?? 'NEUTRAL'} ·{' '}
                            {STATUS_DISPLAY[inspectedOpportunity.status].label}
                          </h4>
                          <div className="text-[11px] font-mono text-[#94A3B8]">
                            First: {inspectedOpportunity.firstDetectedUtc.slice(0, 16)} · Last:{' '}
                            {inspectedOpportunity.lastEvaluatedUtc.slice(5, 16)} ·{' '}
                            {inspectedOpportunity.evaluationCount} eval(s) ({inspectedOpportunity.repeatedEvaluationCount} repeated)
                          </div>
                        </div>
                        {inspectedOpportunity.primaryRejectionCode && (
                          <button
                            type="button"
                            onClick={() => {
                              const match = result.rejectedOpportunities.find(
                                (r) => r.opportunityId === inspectedOpportunity.id
                              );
                              if (match) {
                                promoteRejectedToJournal(match, result.strategy);
                                setActiveTab('JOURNAL');
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-bold text-[#11CDEF] inline-flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>Journal</span>
                          </button>
                        )}
                      </div>

                      <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 text-xs text-[#CBD5E1] leading-relaxed">
                        <strong className="text-[#F8FAFC]">Plain-English Audit: </strong>
                        {inspectedOpportunity.plainEnglishReason}
                      </div>

                      <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-0.5">
                        {inspectedOpportunity.ruleChecklist.map((chk) => (
                          <div
                            key={chk.id}
                            className="flex items-start gap-2 text-[11px] py-1.5 border-b border-[#1E293B]/60 last:border-b-0"
                          >
                            {chk.passed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#00E676] shrink-0 mt-0.5" />
                            ) : (
                              <XCircle
                                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                  chk.enforcement === 'REQUIRED' ? 'text-[#FF3366]' : 'text-[#FFD700]'
                                }`}
                              />
                            )}
                            <div className="min-w-0">
                              <span className="font-semibold text-[#F8FAFC]">{chk.label}</span>{' '}
                              <span className="text-[10px] font-mono text-[#64748B]">
                                ({chk.enforcement})
                              </span>
                              <div className="text-[#94A3B8]">{chk.detail}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="py-12 text-center text-xs text-[#64748B]">
                      Select any opportunity row to view its deduplicated evaluation history and rule checklist.
                    </div>
                  )}
                </aside>
              </div>
            </div>
          )}

          {/* SUB-VIEW 3: ON-DEMAND RULE EFFECTIVENESS COUNTERFACTUAL REPORT */}
          {backtestSubView === 'RULE_EFFECTIVENESS' && (
            <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#1E293B]">
                <div>
                  <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#11CDEF]">
                    CONTROLLED COUNTERFACTUAL SIMULATION · IDENTICAL BARS &amp; ECN COSTS
                  </div>
                  <h3 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
                    Rule Effectiveness Report ({result.strategy.version})
                  </h3>
                  <p className="text-xs text-[#94A3B8] mt-0.5">
                    Tests relaxing one rule at a time over the exact same verified period ({result.barsReplayed} bars) without automatically changing your strategy.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      runRuleEffectivenessForLastBacktest();
                    }}
                    className="px-4 py-2 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    <span>
                      {lastRuleEffectivenessReport
                        ? 'Re-Run Counterfactual Analysis'
                        : 'Run Rule Effectiveness Analysis'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      runFourVersionOptimizationStudy({ dateRangeOverride: backtestDateRange });
                      setActiveTab('COMPARE');
                    }}
                    className="px-3.5 py-2 rounded-lg bg-[#00E676] hover:bg-[#00C864] text-xs font-extrabold text-[#060913] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <span>Compare 4 Versions (0 · A · B · C)</span>
                  </button>
                </div>
              </div>

              <ModuleConclusionBar conclusion={ruleEffectivenessConclusion} compact />

              {!lastRuleEffectivenessReport ? (
                <div className="py-10 text-center space-y-2 text-xs text-[#94A3B8] max-w-xl mx-auto">
                  <div className="text-sm font-bold text-[#F8FAFC]">
                    On-Demand Single-Rule Ablation Ready
                  </div>
                  <p>
                    Click <strong className="text-[#F8FAFC]">Run Rule Effectiveness Analysis</strong> to measure the isolated impact of H1 Liquidity Sweep, S&amp;R Proximity, EMA20/50 Alignment, M15 BOS Confirmation, Minimum R:R, and High-Impact News on rejection counts, trade frequency, expectancy, and drawdown.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] px-3 py-2 text-xs text-[#CBD5E1]">
                    {lastRuleEffectivenessReport.researchNote}
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                        <tr>
                          <th className="py-2 pr-2">Rule Tested</th>
                          <th className="py-2 px-2 text-right">Unique Rejections</th>
                          <th className="py-2 px-2 text-right">Trades (Base → Relaxed)</th>
                          <th className="py-2 px-2 text-right">Exp Δ (R)</th>
                          <th className="py-2 px-2 text-right">Net R Δ</th>
                          <th className="py-2 px-2 text-right">Max DD Δ</th>
                          <th className="py-2 pl-2">Research Assessment</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
                        {lastRuleEffectivenessReport.rows.map((row) => {
                          const assessColor =
                            row.assessment === 'PROTECTIVE'
                              ? 'text-[#00E676]'
                              : row.assessment === 'OVER_RESTRICTIVE'
                                ? 'text-[#FFD700]'
                                : 'text-[#94A3B8]';
                          return (
                            <tr key={row.ruleKey} className="align-top">
                              <td className="py-2.5 pr-2 font-sans">
                                <div className="font-bold text-[#F8FAFC]">{row.ruleLabel}</div>
                                <div className="text-[10px] font-mono text-[#64748B]">
                                  Base: {row.ruleSettingSummary}
                                </div>
                                <div className="text-[10px] font-mono text-[#11CDEF]">
                                  Test: {row.relaxedSettingSummary}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 text-right text-[#CBD5E1] whitespace-nowrap">
                                {row.baselineUniqueRejectionsByRule}
                                {row.pctOfAllRejected !== null && (
                                  <span className="text-[#64748B] ml-1">
                                    ({row.pctOfAllRejected.toFixed(0)}%)
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-right text-[#F8FAFC] whitespace-nowrap">
                                {row.baselineTrades} → {row.counterfactualTrades}{' '}
                                <span
                                  className={
                                    row.tradeFrequencyDelta > 0 ? 'text-[#11CDEF]' : 'text-[#64748B]'
                                  }
                                >
                                  ({row.tradeFrequencyDelta >= 0 ? '+' : ''}
                                  {row.tradeFrequencyDelta})
                                </span>
                              </td>
                              <td
                                className={`py-2.5 px-2 text-right font-bold whitespace-nowrap ${
                                  row.expectancyDeltaR === null
                                    ? 'text-[#64748B]'
                                    : row.expectancyDeltaR >= 0
                                      ? 'text-[#00E676]'
                                      : 'text-[#FF3366]'
                                }`}
                              >
                                {row.expectancyDeltaR !== null
                                  ? `${row.expectancyDeltaR >= 0 ? '+' : ''}${row.expectancyDeltaR.toFixed(2)}R`
                                  : '—'}
                              </td>
                              <td
                                className={`py-2.5 px-2 text-right font-bold whitespace-nowrap ${
                                  row.netRDelta >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                                }`}
                              >
                                {row.netRDelta >= 0 ? '+' : ''}
                                {row.netRDelta.toFixed(2)}R
                              </td>
                              <td
                                className={`py-2.5 px-2 text-right whitespace-nowrap ${
                                  row.drawdownDeltaR <= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                                }`}
                              >
                                {row.drawdownDeltaR >= 0 ? '+' : ''}
                                {row.drawdownDeltaR.toFixed(2)}R
                              </td>
                              <td className="py-2.5 pl-2 font-sans max-w-[260px]">
                                <div className={`text-[10px] font-mono font-bold ${assessColor}`}>
                                  {row.assessment.replace(/_/g, ' ')}
                                </div>
                                <p className="text-[11px] text-[#94A3B8] leading-snug mt-0.5">
                                  {row.interpretation}
                                </p>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          )}

          <p className="text-[11px] text-[#64748B] font-mono">{result.disclaimer}</p>
        </>
      )}
    </div>
  );
}

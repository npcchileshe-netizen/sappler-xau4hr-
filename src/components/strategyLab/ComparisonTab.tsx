import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Ban,
  Calendar,
  CheckCircle2,
  FlaskConical,
  GitCompareArrows,
  Info,
  Play,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import { WalkForwardBarChart } from './StrategyCharts';
import { FinalStrategyConclusionCard } from './FinalStrategyConclusionCard';
import { StrategyDiagnosisPanel } from './StrategyDiagnosisPanel';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import { buildComparisonAndOosConclusion } from '../../engine/conclusions/strategyLabConclusions';
import { buildDataProvenanceBundle } from '../../engine/strategyLab/evaluator';
import {
  runBreakoutRulesBeforeAfterComparison,
  type BreakoutRulesBeforeAfterReport,
} from '../../engine/strategyLab/breakoutRulesAudit';
import {
  PROMOTION_STATUS_META,
  resolveEffectivePromotionStatus,
} from '../../engine/strategyLab/validationEngine';
import type {
  ResearchVerdictDecision,
  SegmentedPerformanceRow,
  StrategyComparisonRow,
} from '../../engine/strategyLab/types';

function roleShortBadge(role: StrategyComparisonRow['strategy']['optimizationRole']) {
  switch (role) {
    case 'BASELINE':
      return { label: 'V0 BASELINE', cls: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35' };
    case 'OPT_A_M15':
      return { label: 'OPT-A · M15 REJ/ENGULF', cls: 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/35' };
    case 'OPT_B_SR':
      return { label: 'OPT-B · STRUCTURAL SPACE', cls: 'bg-[#A78BFA]/15 text-[#A78BFA] border-[#A78BFA]/35' };
    case 'OPT_C_COMBINED':
      return { label: 'OPT-C · COMBINED A+B', cls: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35' };
    case 'OPT_D_SWEEP':
      return { label: 'OPT-D · H1 SWEEP RELAXED', cls: 'bg-[#F97316]/15 text-[#F97316] border-[#F97316]/35' };
    case 'STRICT':
      return { label: 'STRICT VARIANT', cls: 'bg-[#94A3B8]/15 text-[#CBD5E1] border-[#94A3B8]/35' };
    default:
      return null;
  }
}

function verdictPillMeta(verdict: ResearchVerdictDecision) {
  switch (verdict) {
    case 'RETAIN':
      return {
        cls: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45',
        Icon: CheckCircle2,
      };
    case 'INVESTIGATE':
      return {
        cls: 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/45',
        Icon: FlaskConical,
      };
    case 'REJECT':
      return {
        cls: 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45',
        Icon: XCircle,
      };
    default:
      return {
        cls: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45',
        Icon: AlertTriangle,
      };
  }
}

function fmtSigned(val: number | null | undefined, suffix = '', decimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val >= 0 ? '+' : ''}${val.toFixed(decimals)}${suffix}`;
}

function SegmentMiniTable({
  title,
  rows,
}: {
  title: string;
  rows: ReadonlyArray<SegmentedPerformanceRow>;
}) {
  return (
    <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-2">
      <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
        {title}
      </div>
      {rows.length === 0 ? (
        <div className="text-[11px] font-mono text-[#64748B] py-2">No closed trades</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
            <thead className="text-[10px] text-[#64748B] border-b border-[#1E293B]">
              <tr>
                <th className="py-1 pr-2">Bucket</th>
                <th className="py-1 px-1.5 text-right">Trades</th>
                <th className="py-1 px-1.5 text-right">WR</th>
                <th className="py-1 px-1.5 text-right">Net R</th>
                <th className="py-1 pl-1.5 text-right">Exp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="py-1 pr-2 font-sans text-[#CBD5E1]">{r.label}</td>
                  <td className="py-1 px-1.5 text-right text-[#F8FAFC]">{r.trades}</td>
                  <td className="py-1 px-1.5 text-right text-[#94A3B8]">
                    {r.winRatePct !== null ? `${r.winRatePct.toFixed(0)}%` : '—'}
                  </td>
                  <td
                    className={`py-1 px-1.5 text-right font-bold ${
                      r.totalNetR >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                    }`}
                  >
                    {fmtSigned(r.totalNetR, 'R')}
                  </td>
                  <td className="py-1 pl-1.5 text-right text-[#11CDEF]">
                    {fmtSigned(r.expectancyR, 'R')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ComparisonTab() {
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const {
    strategies,
    paperState,
    defaultCostProfile,
    backtestDateRange,
    setBacktestDateRange,
    lastComparisonReport,
    lastOptimizationReport,
    ensureControlledOptimizationSuite,
    ensureOptDVariant,
    runComparisonForStrategies,
    runFourVersionOptimizationStudy,
    runOptDComparisonStudy,
    runControlledOptimizer,
    saveOptimizerCandidateAsResearch,
    approveStrategyForPaperTrading,
    rejectCandidateStrategy,
    markStrategyLiveEligible,
    returnStrategyToResearch,
  } = useStrategyLabStore();

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    strategies.slice(0, Math.min(4, strategies.length)).map((s) => s.id)
  );
  const [inSamplePct, setInSamplePct] = useState<number>(70);
  const [walkForwardFolds, setWalkForwardFolds] = useState<number>(3);
  const [startDateDraft, setStartDateDraft] = useState<string>(
    backtestDateRange.startDateUtc ?? ''
  );
  const [endDateDraft, setEndDateDraft] = useState<string>(
    backtestDateRange.endDateUtc ?? ''
  );
  const [inspectedRowId, setInspectedRowId] = useState<string | null>(null);
  const [gateFeedback, setGateFeedback] = useState<string | null>(null);
  const [beforeAfterReport, setBeforeAfterReport] =
    useState<BreakoutRulesBeforeAfterReport | null>(null);

  const primaryStrategy = strategies[0];
  const liveProvenance = useMemo(
    () =>
      buildDataProvenanceBundle({
        symbol: primaryStrategy?.instrument ?? 'XAU/USD',
        primaryTimeframe: primaryStrategy?.primaryTimeframe ?? 'M15',
        requiredTimeframes: ['H4', 'H1', primaryStrategy?.primaryTimeframe ?? 'M15'],
        seriesCache: seriesCache ?? {},
      }),
    [primaryStrategy, seriesCache]
  );

  const toggleStrategy = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((item) => item !== id) : prev;
      }
      if (prev.length >= 5) return prev;
      return [...prev, id];
    });
  };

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

  const currentRange = {
    startDateUtc: startDateDraft.trim() || null,
    endDateUtc: endDateDraft.trim() || null,
  };

  const handleRunSelectedComparison = () => {
    setGateFeedback(null);
    setBacktestDateRange(currentRange);
    const res = runComparisonForStrategies({
      strategyIds: selectedIds,
      inSamplePct,
      walkForwardFoldCount: walkForwardFolds,
      dateRangeOverride: currentRange,
    });
    if (res?.rows[0]) {
      setInspectedRowId(res.rows[0].strategy.id);
    }
  };

  const handleRunOptDVsV0Study = () => {
    setGateFeedback(null);
    setBacktestDateRange(currentRange);
    const pair = ensureOptDVariant();
    setSelectedIds(pair.map((s) => s.id));
    const res = runOptDComparisonStudy({
      inSamplePct,
      walkForwardFoldCount: walkForwardFolds,
      dateRangeOverride: currentRange,
    });
    if (res?.rows[1]) {
      setInspectedRowId(res.rows[1].strategy.id);
    } else if (res?.rows[0]) {
      setInspectedRowId(res.rows[0].strategy.id);
    }
  };

  const handleRunControlledFourVersionStudy = () => {
    setGateFeedback(null);
    setBacktestDateRange(currentRange);
    const suite = ensureControlledOptimizationSuite();
    setSelectedIds(suite.map((s) => s.id));
    const res = runFourVersionOptimizationStudy({
      inSamplePct,
      walkForwardFoldCount: walkForwardFolds,
      dateRangeOverride: currentRange,
    });
    if (res?.rows[0]) {
      setInspectedRowId(res.rows[0].strategy.id);
    }
  };

  const handleRunMultiFactorOptimizer = () => {
    setGateFeedback(null);
    setBacktestDateRange(currentRange);
    const optRes = runControlledOptimizer({
      inSamplePct,
      walkForwardFoldCount: walkForwardFolds,
      dateRangeOverride: currentRange,
    });
    const pair = ensureOptDVariant();
    setSelectedIds(pair.map((s) => s.id));
    runOptDComparisonStudy({
      inSamplePct,
      walkForwardFoldCount: walkForwardFolds,
      dateRangeOverride: currentRange,
    });
    if (optRes?.candidates[0]) {
      setInspectedRowId(optRes.baselineRow.strategy.id);
    }
  };

  const report = lastComparisonReport;

  const comparisonConclusion = useMemo(
    () => buildComparisonAndOosConclusion(report),
    [report]
  );

  const inspectedRow = useMemo(() => {
    if (!report || report.rows.length === 0) return null;
    return report.rows.find((r) => r.strategy.id === inspectedRowId) ?? report.rows[0];
  }, [report, inspectedRowId]);

  const inputClass =
    'w-full rounded-lg bg-[#090D1A] border border-[#283548] px-2.5 py-1.5 text-xs font-mono text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]';

  return (
    <div className="space-y-4">
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#FFD700]">
              CONTROLLED OPTIMIZATION · MULTI-FACTOR VALIDATION · PROMOTION GATE
            </div>
            <h2 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
              Compare Version 0 Baseline vs. Controlled Rule Variants (A / B / C / D &amp; Optimizer)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRunMultiFactorOptimizer}
              className="px-4 py-2 rounded-lg bg-[#11CDEF] hover:bg-[#06B6D4] text-xs font-extrabold text-[#060913] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Run Multi-Factor Optimizer</span>
            </button>
            <button
              type="button"
              onClick={handleRunOptDVsV0Study}
              className="px-4 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-xs font-extrabold text-[#060913] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>Run Opt-D vs V0 Study</span>
            </button>
            <button
              type="button"
              onClick={handleRunControlledFourVersionStudy}
              className="px-4 py-2 rounded-lg bg-[#00E676] hover:bg-[#00C864] text-xs font-extrabold text-[#060913] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>Run 4-Version Study (0 · A · B · C)</span>
            </button>
            <button
              type="button"
              onClick={handleRunSelectedComparison}
              className="px-3.5 py-2 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run Selected</span>
            </button>
          </div>
        </div>

        {/* Date Window Controls */}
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
            <span className="text-[10px] font-mono text-[#64748B] ml-auto">
              Verified Span: {liveProvenance.overlappingStartUtc?.slice(0, 10) ?? '—'} →{' '}
              {liveProvenance.overlappingEndUtc?.slice(0, 10) ?? '—'}
            </span>
          </div>
        </div>

        {/* Version Selection + Split Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-[#1E293B]">
          <div className="lg:col-span-8 space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Select Strategy Versions to Compare (up to 5)
            </div>
            <div className="flex flex-wrap gap-2">
              {strategies.map((s) => {
                const active = selectedIds.includes(s.id);
                const roleBadge = roleShortBadge(s.optimizationRole);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleStrategy(s.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                        : 'bg-[#090D1A] border-[#1E293B] text-[#64748B] hover:text-[#CBD5E1]'
                    }`}
                  >
                    <span>
                      {s.name.slice(0, 26)} ({s.version})
                    </span>
                    {roleBadge && (
                      <span
                        className={`text-[9px] font-mono px-1 py-0.5 rounded border ${roleBadge.cls}`}
                      >
                        {roleBadge.label.split(' · ')[0]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-4 grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
                In-Sample / OOS Split
              </label>
              <select
                value={inSamplePct}
                onChange={(e) => setInSamplePct(Number(e.target.value))}
                className={inputClass}
              >
                <option value={70}>70% IS / 30% OOS (Default)</option>
                <option value={65}>65% IS / 35% OOS</option>
                <option value={75}>75% IS / 25% OOS</option>
                <option value={80}>80% IS / 20% OOS</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
                Walk-Forward Folds
              </label>
              <select
                value={walkForwardFolds}
                onChange={(e) => setWalkForwardFolds(Number(e.target.value))}
                className={inputClass}
              >
                <option value={3}>3-Fold Rolling (Default)</option>
                <option value={2}>2-Fold Rolling</option>
                <option value={4}>4-Fold Rolling</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      {/* Out-of-Sample & Overfitting Audit Conclusion */}
      <ModuleConclusionBar conclusion={comparisonConclusion} />

      {!report ? (
        <div className="bg-[#111827] border border-[#283548] rounded-xl p-8 text-center space-y-2.5">
          <GitCompareArrows className="w-7 h-7 text-[#5E72E4] mx-auto" />
          <div className="text-sm font-extrabold text-[#F8FAFC]">
            Compare Baseline vs. Controlled Rule Alternatives Over Extended History
          </div>
          <p className="text-xs text-[#94A3B8] max-w-2xl mx-auto leading-relaxed">
            First load verified history via <span className="font-mono text-[#11CDEF]">Load Max History (15k M15)</span> in the Strategy Lab header, then click{' '}
            <span className="font-mono text-[#F97316]">Run Opt-D vs V0 Study</span> or{' '}
            <span className="font-mono text-[#00E676]">Run 4-Version Study (0 · A · B · C)</span> to evaluate controlled alternatives with chronological{' '}
            <span className="font-mono text-[#F8FAFC]">{inSamplePct}/{100 - inSamplePct}</span> In-Sample / Out-of-Sample and {walkForwardFolds}-fold Walk-Forward checks.
          </p>
        </div>
      ) : (
        <>
          {/* Data Quality & Research Integrity Warnings */}
          {report.warnings.length > 0 && (
            <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#FFD700] inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" />
                  <span>DATA QUALITY &amp; RESEARCH RELIABILITY DISCLOSURES</span>
                </div>
                <span className="text-[10px] font-mono text-[#64748B]">
                  Min threshold: 30 trades (30 alone does not guarantee reliability)
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {report.warnings.map((w, idx) => {
                  const border =
                    w.severity === 'CRITICAL'
                      ? 'border-[#FF3366]/50 text-[#FF3366]'
                      : w.severity === 'WARNING'
                        ? 'border-[#FFD700]/45 text-[#FFD700]'
                        : 'border-[#11CDEF]/35 text-[#11CDEF]';
                  const Icon = w.severity === 'INFO' ? Info : AlertTriangle;
                  return (
                    <div
                      key={`${w.code}_${idx}`}
                      className={`rounded-lg bg-[#090D1A] border ${border} px-3 py-2 space-y-0.5 text-xs`}
                    >
                      <div className="font-bold flex items-center gap-1.5">
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{w.title}</span>
                      </div>
                      <p className="text-[11px] text-[#CBD5E1] leading-snug">{w.detail}</p>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Full Comparative Performance Matrix */}
          <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B] text-[11px] font-mono text-[#94A3B8]">
              <span>
                Verified Window:{' '}
                <strong className="text-[#F8FAFC]">
                  {report.commonWindowStartUtc?.slice(0, 16) ?? '—'} →{' '}
                  {report.commonWindowEndUtc?.slice(0, 16) ?? '—'} UTC
                </strong>{' '}
                ({report.totalCommonBars.toLocaleString()} closed bars · {report.incompleteBarsExcluded} forming excl.)
              </span>
              <span>
                Split: {report.inSamplePct}% IS / {report.outOfSamplePct}% OOS · {report.walkForwardFoldCount} WF Folds
              </span>
            </div>

            {report.requestedExceedsAvailable && report.coverageWarning && (
              <div className="rounded-lg bg-[#090D1A] border border-[#FFD700]/45 px-3 py-2 text-xs text-[#FFD700] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{report.coverageWarning}</span>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                  <tr>
                    <th className="py-2 pr-2">Version · Gate · Improves V0?</th>
                    <th className="py-2 px-2 text-right">Trades (W/L)</th>
                    <th className="py-2 px-2 text-right">Win Rate</th>
                    <th className="py-2 px-2 text-right">PF</th>
                    <th className="py-2 px-2 text-right">Expectancy</th>
                    <th className="py-2 px-2 text-right">Net Return</th>
                    <th className="py-2 px-2 text-right">Max DD / Strk</th>
                    <th className="py-2 px-2 text-right">Avg R:R</th>
                    <th className="py-2 px-2 text-right">Freq (/mo)</th>
                    <th className="py-2 px-2 text-right">Train (IS) → Val (OOS)</th>
                    <th className="py-2 px-2 text-right">WF Stability</th>
                    <th className="py-2 pl-2 text-right">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
                  {report.rows.map((row) => {
                    const roleBadge = roleShortBadge(row.strategy.optimizationRole);
                    const vMeta = verdictPillMeta(row.researchVerdict.finalVerdict);
                    const VerdictIcon = vMeta.Icon;
                    const delta = row.deltaVsBaseline;
                    const m = row.fullMetrics;
                    const liveStrategy =
                      strategies.find((s) => s.id === row.strategy.id) ?? row.strategy;
                    const promoStatus = resolveEffectivePromotionStatus(
                      liveStrategy,
                      paperState.enabledStrategyIds
                    );
                    const promoMeta = PROMOTION_STATUS_META[promoStatus];
                    const isBaseline = row.strategy.id === report.baselineStrategyId;
                    const wfTotal = row.walkForwardFolds.length;
                    const wfPos = row.walkForwardFolds.filter(
                      (f) => f.testExpectancyR !== null && f.testExpectancyR > 0
                    ).length;

                    return (
                      <tr key={row.strategy.id} className="align-top">
                        <td className="py-2.5 pr-2 font-sans min-w-[230px]">
                          <div className="font-bold text-[#F8FAFC]">{row.strategy.name}</div>
                          <div className="flex flex-wrap items-center gap-1 mt-1">
                            <span className="text-[10px] font-mono text-[#11CDEF]">
                              {row.strategy.version}
                            </span>
                            {roleBadge && (
                              <span
                                className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${roleBadge.cls}`}
                              >
                                {roleBadge.label}
                              </span>
                            )}
                            <span
                              className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${promoMeta.badgeClass}`}
                              title={promoMeta.description}
                            >
                              {promoMeta.shortLabel}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${vMeta.cls}`}
                            >
                              <VerdictIcon className="w-2.5 h-2.5" />
                              {row.researchVerdict.finalVerdict}
                            </span>
                            {isBaseline ? (
                              <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border bg-[#1E293B] text-[#CBD5E1] border-[#334155]">
                                V0 CONTROL
                              </span>
                            ) : row.improvesOnV0 ? (
                              <span
                                className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45"
                                title={row.improvementNote}
                              >
                                IMPROVES V0: YES
                              </span>
                            ) : (
                              <span
                                className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border bg-[#FF3366]/10 text-[#FF3366] border-[#FF3366]/35"
                                title={row.improvementNote}
                              >
                                IMPROVES V0: NO
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#F8FAFC] whitespace-nowrap">
                          <div>
                            {m.totalClosedTrades}{' '}
                            <span className="text-[#94A3B8]">
                              ({m.wins}/{m.losses})
                            </span>
                          </div>
                          {delta ? (
                            <div className="text-[10px] text-[#11CDEF]">
                              {delta.tradesDelta >= 0 ? '+' : ''}
                              {delta.tradesDelta} vs V0
                            </div>
                          ) : (
                            <div className="text-[10px] text-[#00E676]">Baseline</div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#CBD5E1] whitespace-nowrap">
                          <div>{m.winRatePct !== null ? `${m.winRatePct.toFixed(1)}%` : '—'}</div>
                          {delta && delta.winRateDeltaPct !== null && (
                            <div
                              className={`text-[10px] ${
                                delta.winRateDeltaPct >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                              }`}
                            >
                              {fmtSigned(delta.winRateDeltaPct, '%', 1)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#F8FAFC] whitespace-nowrap">
                          <div
                            className={`font-bold ${
                              (m.profitFactor ?? 0) >= 1 ? 'text-[#00E676]' : 'text-[#FF3366]'
                            }`}
                          >
                            {m.profitFactor !== null ? m.profitFactor.toFixed(2) : '—'}
                          </div>
                          {delta && delta.profitFactorDelta !== null && (
                            <div
                              className={`text-[10px] ${
                                delta.profitFactorDelta >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                              }`}
                            >
                              {fmtSigned(delta.profitFactorDelta)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right whitespace-nowrap">
                          <div
                            className={`font-bold ${
                              (m.expectancyR ?? 0) > 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                            }`}
                          >
                            {fmtSigned(m.expectancyR, 'R')}
                          </div>
                          {delta && delta.expectancyDeltaR !== null && (
                            <div
                              className={`text-[10px] ${
                                delta.expectancyDeltaR >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                              }`}
                            >
                              {fmtSigned(delta.expectancyDeltaR, 'R')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right whitespace-nowrap">
                          <div
                            className={`font-bold ${
                              m.netReturnPct >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                            }`}
                          >
                            {fmtSigned(m.netReturnPct, '%')}
                          </div>
                          <div className="text-[10px] text-[#94A3B8]">
                            {fmtSigned(m.totalNetR, 'R')}
                            {delta ? ` (${fmtSigned(delta.netReturnDeltaPct, '%')})` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#FF3366] whitespace-nowrap">
                          <div>
                            -{m.maxDrawdownR.toFixed(2)}R (-{m.maxDrawdownPct.toFixed(1)}%)
                          </div>
                          <div className="text-[10px] text-[#94A3B8]">
                            Max streak: {m.maxConsecutiveLosses}L
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#CBD5E1] whitespace-nowrap">
                          <div>
                            {m.avgAchievedRR !== null ? `1:${m.avgAchievedRR.toFixed(2)}` : '—'}
                          </div>
                          {m.avgPlannedRR !== null && (
                            <div className="text-[10px] text-[#64748B]">
                              plan 1:{m.avgPlannedRR.toFixed(2)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#94A3B8] whitespace-nowrap">
                          <div>{m.tradesPerMonth !== null ? `${m.tradesPerMonth.toFixed(1)}/m` : '—'}</div>
                          <div className="text-[10px] text-[#64748B]">
                            {m.tradesPerWeek !== null ? `${m.tradesPerWeek.toFixed(1)}/w` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right whitespace-nowrap">
                          <div className="text-[#CBD5E1]">
                            IS {fmtSigned(row.inSampleMetrics.expectancyR, 'R')} → OOS{' '}
                            <span
                              className={`font-bold ${
                                (row.outOfSampleMetrics.expectancyR ?? -1) > 0
                                  ? 'text-[#00E676]'
                                  : 'text-[#FF3366]'
                              }`}
                            >
                              {fmtSigned(row.outOfSampleMetrics.expectancyR, 'R')}
                            </span>
                          </div>
                          <div className="text-[10px] text-[#64748B]">
                            OOS {row.outOfSampleMetrics.totalClosedTrades}t · PF{' '}
                            {row.outOfSampleMetrics.profitFactor !== null
                              ? row.outOfSampleMetrics.profitFactor.toFixed(2)
                              : '—'}{' '}
                            · {fmtSigned(row.outOfSampleMetrics.netReturnPct, '%')}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right whitespace-nowrap">
                          <div className="text-[#11CDEF] font-bold">
                            {fmtSigned(row.walkForwardAvgOosExpectancyR, 'R')}
                          </div>
                          <div className="text-[10px] text-[#64748B]">
                            {wfPos}/{wfTotal} folds+ · {row.overfittingRisk.replace(/_/g, ' ')}
                          </div>
                        </td>
                        <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                          <div
                            className={`font-extrabold ${
                              (row.validationAudit?.score.compositeScore ?? 0) >= 65
                                ? 'text-[#00E676]'
                                : (row.validationAudit?.score.compositeScore ?? 0) >= 45
                                  ? 'text-[#FFD700]'
                                  : 'text-[#FF3366]'
                            }`}
                          >
                            {row.validationAudit
                              ? `${row.validationAudit.score.compositeScore.toFixed(1)}/100`
                              : '—'}
                          </div>
                          <div className="text-[10px] text-[#64748B]">
                            {row.validationAudit?.passedValidation ? 'GATE PASS' : 'GATE BLOCKED'}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Intelligent 6-State Promotion Gate & Manual Approval Console */}
          <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
              <div>
                <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FFD700]">
                  INTELLIGENT PROMOTION GATE · FAIL-CLOSED PAPER &amp; LIVE GOVERNANCE
                </div>
                <h3 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
                  Manual Approval &amp; Paper Desk Protection Controls
                </h3>
              </div>
              <span className="text-[11px] font-mono text-[#94A3B8]">
                Negative expectancy or PF &lt; 1.00 is blocked from Paper Trading and Live Eligibility
              </span>
            </div>

            {gateFeedback && (
              <div className="rounded-lg border border-[#FFD700]/45 bg-[#FFD700]/10 px-3 py-2 flex items-start justify-between gap-2 text-xs text-[#F8FAFC]">
                <span>{gateFeedback}</span>
                <button
                  type="button"
                  onClick={() => setGateFeedback(null)}
                  className="text-[11px] font-mono font-bold text-[#FFD700] hover:underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {report.rows.map((row) => {
                const liveStrategy =
                  strategies.find((s) => s.id === row.strategy.id) ?? row.strategy;
                const promoStatus = resolveEffectivePromotionStatus(
                  liveStrategy,
                  paperState.enabledStrategyIds
                );
                const promoMeta = PROMOTION_STATUS_META[promoStatus];
                const isPaperArmed = paperState.enabledStrategyIds.includes(liveStrategy.id);
                const isBaseline = liveStrategy.id === report.baselineStrategyId;
                const gateAudit = row.validationAudit;

                return (
                  <div
                    key={liveStrategy.id}
                    className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-[#F8FAFC] truncate">
                          {liveStrategy.name} ({liveStrategy.version})
                        </div>
                        <div className="text-[11px] font-mono text-[#94A3B8]">
                          Exp {fmtSigned(row.fullMetrics.expectancyR, 'R')} · PF{' '}
                          {row.fullMetrics.profitFactor !== null
                            ? row.fullMetrics.profitFactor.toFixed(2)
                            : '—'}{' '}
                          · Score {gateAudit?.score.compositeScore.toFixed(1) ?? '—'}/100
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isPaperArmed && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-[#00E676]/15 text-[#00E676] border border-[#00E676]/45">
                            PAPER DESK ACTIVE
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${promoMeta.badgeClass}`}
                        >
                          {promoMeta.label}
                        </span>
                      </div>
                    </div>

                    <p className="text-[11px] text-[#CBD5E1] leading-snug">
                      {isBaseline
                        ? 'Baseline V0 remains active on Paper Desk as the locked reference control while research variants are tested.'
                        : gateAudit?.blockingReasons.length
                          ? gateAudit.blockingReasons[0]
                          : promoMeta.description}
                    </p>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const res = approveStrategyForPaperTrading(
                            liveStrategy.id,
                            'Manual approval from Compare & Validation Gate'
                          );
                          setGateFeedback(
                            res.ok
                              ? `${liveStrategy.name} (${liveStrategy.version}) approved for Paper Trading alongside V0.`
                              : (res.error ?? `${liveStrategy.version} blocked by Promotion Gate.`)
                          );
                        }}
                        className={`px-2.5 py-1 rounded text-[11px] font-mono font-bold inline-flex items-center gap-1 border cursor-pointer ${
                          gateAudit?.passedValidation
                            ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45 hover:bg-[#00E676]/25'
                            : 'bg-[#111827] text-[#94A3B8] border-[#283548] hover:text-[#F8FAFC]'
                        }`}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Approve Paper Trading</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const res = markStrategyLiveEligible(
                            liveStrategy.id,
                            'Manual Live-Eligible advisory check'
                          );
                          setGateFeedback(
                            res.ok
                              ? `${liveStrategy.name} (${liveStrategy.version}) marked Live Eligible (advisory only — automated brokerage remains disabled).`
                              : (res.error ?? `${liveStrategy.version} does not qualify for Live Eligibility.`)
                          );
                        }}
                        className="px-2.5 py-1 rounded text-[11px] font-mono font-bold inline-flex items-center gap-1 bg-[#111827] text-[#A78BFA] border border-[#A78BFA]/35 hover:bg-[#A78BFA]/15 cursor-pointer"
                      >
                        <Award className="w-3.5 h-3.5" />
                        <span>Mark Live Eligible</span>
                      </button>

                      {!isBaseline && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const res = rejectCandidateStrategy(
                                liveStrategy.id,
                                'Rejected after multi-factor validation audit'
                              );
                              setGateFeedback(
                                res.ok
                                  ? `${liveStrategy.name} (${liveStrategy.version}) marked Rejected and excluded from Paper Desk.`
                                  : (res.error ?? 'Could not reject strategy.')
                              );
                            }}
                            className="px-2.5 py-1 rounded text-[11px] font-mono font-bold inline-flex items-center gap-1 bg-[#FF3366]/10 text-[#FF3366] border border-[#FF3366]/35 hover:bg-[#FF3366]/20 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              returnStrategyToResearch(liveStrategy.id);
                              setGateFeedback(
                                `${liveStrategy.name} (${liveStrategy.version}) returned to Research status and disarmed from Paper Desk.`
                              );
                            }}
                            className="px-2.5 py-1 rounded text-[11px] font-mono font-bold inline-flex items-center gap-1 bg-[#111827] text-[#CBD5E1] border border-[#283548] hover:text-white cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Return to Research</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Overall Final Strategy Conclusion for Comparative Study */}
          {report.overallFinalConclusion && (
            <FinalStrategyConclusionCard
              title="Overall Comparative & Validation Verdict vs. V0 Baseline"
              subtitle={`${report.totalCommonBars} verified ${report.primaryTimeframe} bars · Train (IS) ${report.inSamplePct}% / Val (OOS) ${report.outOfSamplePct}% · ${report.walkForwardFoldCount}-Fold Walk-Forward`}
              conclusion={report.overallFinalConclusion}
            />
          )}

          {/* Condition / Session / Direction Breakdown Explorer + Failure Diagnosis + Final Conclusion */}
          {inspectedRow && (
            <>
              <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
                  <div>
                    <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#11CDEF]">
                      SEGMENTED BREAKDOWN · CONDITION, SESSION &amp; DIRECTION
                    </div>
                    <h3 className="text-xs font-extrabold text-[#F8FAFC] mt-0.5">
                      Inspecting {inspectedRow.strategy.name} ({inspectedRow.strategy.version})
                    </h3>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {report.rows.map((r) => (
                      <button
                        key={r.strategy.id}
                        type="button"
                        onClick={() => setInspectedRowId(r.strategy.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-bold cursor-pointer ${
                          inspectedRow.strategy.id === r.strategy.id
                            ? 'bg-[#5E72E4] text-white'
                            : 'bg-[#090D1A] text-[#94A3B8] border border-[#283548] hover:text-[#F8FAFC]'
                        }`}
                      >
                        {r.strategy.version}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <SegmentMiniTable
                    title="By Market Condition"
                    rows={inspectedRow.fullMetrics.byRegime}
                  />
                  <SegmentMiniTable
                    title="By Trading Session (UTC)"
                    rows={inspectedRow.fullMetrics.bySession}
                  />
                  <SegmentMiniTable
                    title="By Direction (BUY vs SELL)"
                    rows={inspectedRow.fullMetrics.byDirection}
                  />
                </div>
              </section>

              {inspectedRow.diagnosis && inspectedRow.validationAudit && (
                <StrategyDiagnosisPanel
                  strategyLabel={`${inspectedRow.strategy.name} (${inspectedRow.strategy.version})`}
                  diagnosis={inspectedRow.diagnosis}
                  validationAudit={inspectedRow.validationAudit}
                />
              )}

              {inspectedRow.finalConclusion && (
                <FinalStrategyConclusionCard
                  title={`Strategy Conclusion — ${inspectedRow.strategy.name} (${inspectedRow.strategy.version})`}
                  subtitle={`${inspectedRow.fullMetrics.totalClosedTrades} closed trades · OOS ${inspectedRow.outOfSampleMetrics.totalClosedTrades}t`}
                  conclusion={inspectedRow.finalConclusion}
                  promotionStatus={resolveEffectivePromotionStatus(
                    strategies.find((s) => s.id === inspectedRow.strategy.id) ??
                      inspectedRow.strategy,
                    paperState.enabledStrategyIds
                  )}
                  compact
                />
              )}
            </>
          )}

          {/* Controlled Multi-Factor Optimizer Leaderboard */}
          {lastOptimizationReport && (
            <section className="bg-[#111827] border border-[#5E72E4]/45 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
                <div>
                  <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#11CDEF]">
                    CONTROLLED MULTI-FACTOR OPTIMIZER · QUALITY RANK VS. RAW NET RETURN
                  </div>
                  <h3 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
                    {lastOptimizationReport.candidates.length} Parameter Hypotheses Ranked Against{' '}
                    {lastOptimizationReport.baseStrategyVersion}
                  </h3>
                  <p className="text-[11px] text-[#CBD5E1] mt-0.5">
                    {lastOptimizationReport.summaryNote}
                  </p>
                </div>
                <span
                  className={`text-[11px] font-mono font-extrabold px-2.5 py-1 rounded border shrink-0 ${
                    lastOptimizationReport.anyCandidatePassedGate
                      ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45'
                      : 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45'
                  }`}
                >
                  {lastOptimizationReport.anyCandidatePassedGate
                    ? 'AWAITING APPROVAL CANDIDATE FOUND'
                    : '0 CANDIDATES PASSED GATE'}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                    <tr>
                      <th className="py-2 pr-2">Qual # (Net #)</th>
                      <th className="py-2 px-2">Candidate &amp; Parameter Change</th>
                      <th className="py-2 px-2 text-right">Composite</th>
                      <th className="py-2 px-2 text-right">Trades · WR</th>
                      <th className="py-2 px-2 text-right">PF · Exp</th>
                      <th className="py-2 px-2 text-right">Net % / R</th>
                      <th className="py-2 px-2 text-right">Max DD</th>
                      <th className="py-2 px-2 text-right">IS → OOS Exp</th>
                      <th className="py-2 px-2 text-right">WF Avg OOS</th>
                      <th className="py-2 px-2">Top Penalty / Edge</th>
                      <th className="py-2 pl-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
                    {lastOptimizationReport.candidates.map((cand) => {
                      const cr = cand.comparisonRow;
                      const cm = cr.fullMetrics;
                      const recStatus =
                        PROMOTION_STATUS_META[cr.validationAudit.recommendedGateStatus];
                      const topPenalty = cr.validationAudit.score.penalties[0];

                      return (
                        <tr key={cand.candidateKey} className="align-top">
                          <td className="py-2.5 pr-2 whitespace-nowrap">
                            <span className="font-extrabold text-[#F8FAFC]">
                              #{cand.qualityRank}
                            </span>
                            <span className="text-[10px] text-[#94A3B8] ml-1">
                              (Net #{cand.netReturnRank})
                            </span>
                          </td>
                          <td className="py-2.5 px-2 font-sans min-w-[200px]">
                            <div className="font-bold text-[#F8FAFC]">{cand.label}</div>
                            <div className="text-[10px] font-mono text-[#94A3B8] mt-0.5">
                              {cand.parameterDeltaSummary}
                            </div>
                            <div className="flex flex-wrap items-center gap-1 mt-1">
                              <span
                                className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${recStatus.badgeClass}`}
                              >
                                {recStatus.shortLabel}
                              </span>
                              <span
                                className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                                  cand.improvedOverV0
                                    ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45'
                                    : 'bg-[#FF3366]/10 text-[#FF3366] border-[#FF3366]/35'
                                }`}
                              >
                                {cand.improvedOverV0 ? 'IMPROVES V0' : 'NO V0 EDGE'}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right whitespace-nowrap">
                            <span
                              className={`font-extrabold ${
                                cand.compositeScore >= 65
                                  ? 'text-[#00E676]'
                                  : cand.compositeScore >= 45
                                    ? 'text-[#FFD700]'
                                    : 'text-[#FF3366]'
                              }`}
                            >
                              {cand.compositeScore.toFixed(1)}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-right text-[#CBD5E1] whitespace-nowrap">
                            {cm.totalClosedTrades}t ·{' '}
                            {cm.winRatePct !== null ? `${cm.winRatePct.toFixed(1)}%` : '—'}
                          </td>
                          <td className="py-2.5 px-2 text-right whitespace-nowrap">
                            <div>{cm.profitFactor !== null ? cm.profitFactor.toFixed(2) : '—'}</div>
                            <div
                              className={`text-[10px] ${
                                (cm.expectancyR ?? 0) > 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                              }`}
                            >
                              {fmtSigned(cm.expectancyR, 'R')}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right whitespace-nowrap">
                            <div
                              className={
                                cm.netReturnPct >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                              }
                            >
                              {fmtSigned(cm.netReturnPct, '%')}
                            </div>
                            <div className="text-[10px] text-[#94A3B8]">
                              {fmtSigned(cm.totalNetR, 'R')}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right text-[#FF3366] whitespace-nowrap">
                            -{cm.maxDrawdownR.toFixed(2)}R
                          </td>
                          <td className="py-2.5 px-2 text-right whitespace-nowrap">
                            {fmtSigned(cr.inSampleMetrics.expectancyR, 'R')} →{' '}
                            <span
                              className={
                                (cr.outOfSampleMetrics.expectancyR ?? -1) > 0
                                  ? 'text-[#00E676]'
                                  : 'text-[#FF3366]'
                              }
                            >
                              {fmtSigned(cr.outOfSampleMetrics.expectancyR, 'R')}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-right text-[#11CDEF] whitespace-nowrap">
                            {fmtSigned(cr.walkForwardAvgOosExpectancyR, 'R')}
                          </td>
                          <td className="py-2.5 px-2 font-sans text-[11px] text-[#CBD5E1] min-w-[180px]">
                            {topPenalty
                              ? `${topPenalty.reason} (-${topPenalty.points.toFixed(1)} pts)`
                              : cand.improvementSummary}
                          </td>
                          <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => saveOptimizerCandidateAsResearch(cand)}
                              className="px-2 py-1 rounded bg-[#090D1A] border border-[#283548] hover:border-[#11CDEF] text-[10px] font-mono font-bold text-[#11CDEF] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Save className="w-3 h-3" />
                              <span>Save Draft</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <FinalStrategyConclusionCard
                title="Multi-Factor Optimizer Verdict"
                subtitle={`${lastOptimizationReport.totalCommonBars} common ${lastOptimizationReport.primaryTimeframe} bars · Weighted PF, Expectancy, MaxDD, WinRate, N>=30, R:R, Consistency, OOS & Walk-Forward`}
                conclusion={lastOptimizationReport.finalConclusion}
                compact
              />
            </section>
          )}

          {/* Per-Version 6-Part Research Conclusion Cards */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC] inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#00E676]" />
                <span>6-Part Research Conclusions Per Strategy Version</span>
              </div>
              <span className="text-[11px] font-mono text-[#94A3B8]">
                Version 0 Baseline remains unchanged and active by default
              </span>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {report.rows.map((row) => {
                const v = row.researchVerdict;
                const roleBadge = roleShortBadge(row.strategy.optimizationRole);
                const vMeta = verdictPillMeta(v.finalVerdict);
                const VerdictIcon = vMeta.Icon;

                return (
                  <article
                    key={row.strategy.id}
                    className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B]">
                      <div className="min-w-0">
                        <div className="font-extrabold text-[#F8FAFC] truncate">
                          {row.strategy.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] font-mono text-[#94A3B8]">
                          <span className="text-[#11CDEF]">{row.strategy.version}</span>
                          {roleBadge && (
                            <span className={`px-1.5 py-0.5 rounded border ${roleBadge.cls}`}>
                              {roleBadge.label}
                            </span>
                          )}
                          <span>
                            {row.fullMetrics.totalClosedTrades} trades (OOS:{' '}
                            {row.outOfSampleMetrics.totalClosedTrades})
                          </span>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-mono font-extrabold px-2 py-1 rounded-md border shrink-0 ${vMeta.cls}`}
                      >
                        <VerdictIcon className="w-3.5 h-3.5" />
                        {v.finalVerdict}
                      </span>
                    </div>

                    <dl className="space-y-1.5 text-[11px] leading-snug">
                      <div>
                        <dt className="font-mono font-bold text-[#94A3B8] inline">
                          KEY FINDING:{' '}
                        </dt>
                        <dd className="text-[#F8FAFC] inline">{v.keyFinding}</dd>
                      </div>
                      <div>
                        <dt className="font-mono font-bold text-[#11CDEF] inline">
                          SUPPORTING EVIDENCE:{' '}
                        </dt>
                        <dd className="text-[#CBD5E1] inline">{v.supportingEvidence}</dd>
                      </div>
                      <div>
                        <dt className="font-mono font-bold text-[#FFD700] inline">
                          MAIN RISK:{' '}
                        </dt>
                        <dd className="text-[#CBD5E1] inline">{v.mainRisk}</dd>
                      </div>
                      <div>
                        <dt className="font-mono font-bold text-[#CBD5E1] inline">
                          TRADING IMPLICATION:{' '}
                        </dt>
                        <dd className="text-[#CBD5E1] inline">{v.tradingImplication}</dd>
                      </div>
                      <div>
                        <dt className="font-mono font-bold text-[#00E676] inline">
                          NEXT ACTION:{' '}
                        </dt>
                        <dd className="text-[#CBD5E1] inline">{v.nextAction}</dd>
                      </div>
                      <div className="pt-1 border-t border-[#1E293B] text-[10px] font-mono text-[#94A3B8]">
                        OVERFITTING AUDIT: {row.overfittingRisk.replace(/_/g, ' ')} —{' '}
                        {row.overfittingNote}
                      </div>
                    </dl>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              {report.walkForwardFoldCount}-Fold Chronological Walk-Forward Out-of-Sample Stability
            </h3>
            <WalkForwardBarChart rows={report.rows} />
            {report.rows[0]?.walkForwardFolds && report.rows[0].walkForwardFolds.length > 0 && (
              <div className="overflow-x-auto pt-2 border-t border-[#1E293B]">
                <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                  <thead className="text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                    <tr>
                      <th className="py-1.5 pr-2">Version</th>
                      {report.rows[0].walkForwardFolds.map((f) => (
                        <th key={f.foldIndex} className="py-1.5 px-2 text-right whitespace-nowrap">
                          Fold {f.foldIndex} OOS ({f.testStartUtc?.slice(5, 10) ?? '—'})
                        </th>
                      ))}
                      <th className="py-1.5 pl-2 text-right whitespace-nowrap">WF Avg OOS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B]">
                    {report.rows.map((r) => (
                      <tr key={r.strategy.id}>
                        <td className="py-1.5 pr-2 text-[#CBD5E1] font-semibold whitespace-nowrap">
                          {r.strategy.version}
                        </td>
                        {r.walkForwardFolds.map((f) => (
                          <td
                            key={f.foldIndex}
                            className={`py-1.5 px-2 text-right whitespace-nowrap ${
                              f.testExpectancyR === null
                                ? 'text-[#64748B]'
                                : f.testExpectancyR >= 0
                                  ? 'text-[#00E676]'
                                  : 'text-[#FF3366]'
                            }`}
                          >
                            {f.testExpectancyR !== null
                              ? `${fmtSigned(f.testExpectancyR, 'R')} (${fmtSigned(f.testNetR, 'R')} · ${f.testTrades}t)`
                              : '0 trades'}
                          </td>
                        ))}
                        <td className="py-1.5 pl-2 text-right text-[#11CDEF] font-bold whitespace-nowrap">
                          {fmtSigned(r.walkForwardAvgOosExpectancyR, 'R')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-[11px] font-mono text-[#64748B]">{report.newsLimitationNote}</p>
            <p className="text-[11px] font-mono text-[#64748B]">{report.disclaimer}</p>
          </section>
        </>
      )}

      {/* 22 Dec 2026 Breakout & Sweep-Reclaim Rules: Controlled Before vs After Historical Validation */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[10px] font-mono font-extrabold uppercase tracking-wider text-[#11CDEF]">
              22 Dec 2026 Strategy Improvement · Performance Measurement
            </div>
            <h3 className="text-xs sm:text-sm font-extrabold text-[#F8FAFC] mt-0.5">
              Before vs. After Breakout &amp; Reclaim Confirmation Rules (Historical Backtest)
            </h3>
            <p className="text-[11px] text-[#94A3B8] mt-0.5">
              Compares preserved V0 Baseline against V0 + Rules A–C (closed-bar displacement, retest hold, and opposing liquidity-sweep reclaim filter) over identical verified candles without altering V0.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const baseline =
                strategies.find((s) => s.optimizationRole === 'BASELINE') ?? strategies[0];
              if (!baseline) return;
              const audit = runBreakoutRulesBeforeAfterComparison({
                baselineStrategy: baseline,
                seriesCache: seriesCache ?? {},
                costProfile: defaultCostProfile,
                dateRange: backtestDateRange,
              });
              setBeforeAfterReport(audit);
            }}
            className="px-3.5 py-2 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D6] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run Before vs. After Audit</span>
          </button>
        </div>

        {beforeAfterReport && (
          <div className="space-y-3 pt-2 border-t border-[#1E293B]">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
              <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5">
                <div className="text-[10px] text-[#64748B]">False Breakout Freq.</div>
                <div className="text-sm font-extrabold text-[#FF3366]">
                  {beforeAfterReport.telemetry.falseBreakoutFrequencyPct !== null
                    ? `${beforeAfterReport.telemetry.falseBreakoutFrequencyPct}%`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5">
                <div className="text-[10px] text-[#64748B]">Liquidity Sweep Freq.</div>
                <div className="text-sm font-extrabold text-[#FFD700]">
                  {beforeAfterReport.telemetry.liquiditySweepFrequencyPct !== null
                    ? `${beforeAfterReport.telemetry.liquiditySweepFrequencyPct}%`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5">
                <div className="text-[10px] text-[#64748B]">Successful Retest Rate</div>
                <div className="text-sm font-extrabold text-[#00E676]">
                  {beforeAfterReport.telemetry.successfulRetestRatePct !== null
                    ? `${beforeAfterReport.telemetry.successfulRetestRatePct}%`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5">
                <div className="text-[10px] text-[#64748B]">Delta Net R / DD</div>
                <div className="text-sm font-extrabold text-[#11CDEF]">
                  {fmtSigned(beforeAfterReport.deltaNetR, 'R')} / ΔDD{' '}
                  {fmtSigned(beforeAfterReport.deltaMaxDrawdownR, 'R')}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                <thead className="text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                  <tr>
                    <th className="py-1.5 pr-2">Configuration</th>
                    <th className="py-1.5 px-2 text-right">Trades</th>
                    <th className="py-1.5 px-2 text-right">Win Rate</th>
                    <th className="py-1.5 px-2 text-right">PF</th>
                    <th className="py-1.5 px-2 text-right">Exp</th>
                    <th className="py-1.5 px-2 text-right">Net R</th>
                    <th className="py-1.5 px-2 text-right">Max DD</th>
                    <th className="py-1.5 pl-2 text-right">OOS Exp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B]">
                  {[
                    { label: 'BEFORE (V0 Baseline)', row: beforeAfterReport.beforeRow },
                    { label: 'AFTER (+ Rules A–C Filter)', row: beforeAfterReport.afterRow },
                  ].map(({ label, row }) => (
                    <tr key={label}>
                      <td className="py-1.5 pr-2 text-[#F8FAFC] font-bold">{label}</td>
                      <td className="py-1.5 px-2 text-right">{row.fullMetrics.totalClosedTrades}</td>
                      <td className="py-1.5 px-2 text-right">
                        {row.fullMetrics.winRatePct !== null
                          ? `${row.fullMetrics.winRatePct.toFixed(1)}%`
                          : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-right">
                        {row.fullMetrics.profitFactor !== null
                          ? row.fullMetrics.profitFactor.toFixed(2)
                          : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-right">
                        {fmtSigned(row.fullMetrics.expectancyR, 'R')}
                      </td>
                      <td className="py-1.5 px-2 text-right">
                        {fmtSigned(row.fullMetrics.totalNetR, 'R')}
                      </td>
                      <td className="py-1.5 px-2 text-right text-[#FF3366]">
                        -{row.fullMetrics.maxDrawdownR.toFixed(2)}R
                      </td>
                      <td className="py-1.5 pl-2 text-right text-[#11CDEF]">
                        {fmtSigned(row.outOfSampleMetrics?.expectancyR ?? null, 'R')} (
                        {row.outOfSampleMetrics?.totalClosedTrades ?? 0}t)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-lg border border-[#FFD700]/35 bg-[#FFD700]/8 px-3 py-2 text-[11px] text-[#FDE68A]">
              {beforeAfterReport.sampleSufficiencyWarning}
            </div>
            <p className="text-[11px] text-[#CBD5E1]">{beforeAfterReport.verdictSummary}</p>
          </div>
        )}
      </section>
    </div>
  );
}


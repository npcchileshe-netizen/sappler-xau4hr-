import React, { useMemo, useState } from 'react';
import { GitCompareArrows, Play } from 'lucide-react';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import { WalkForwardBarChart } from './StrategyCharts';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import { buildComparisonAndOosConclusion } from '../../engine/conclusions/strategyLabConclusions';

export function ComparisonTab() {
  const {
    strategies,
    lastComparisonReport,
    runComparisonForStrategies,
  } = useStrategyLabStore();

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    strategies.slice(0, Math.min(3, strategies.length)).map((s) => s.id)
  );
  const [inSamplePct, setInSamplePct] = useState<number>(70);
  const [walkForwardFolds, setWalkForwardFolds] = useState<number>(3);

  const toggleStrategy = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((item) => item !== id) : prev;
      }
      if (prev.length >= 4) return prev;
      return [...prev, id];
    });
  };

  const handleRunComparison = () => {
    runComparisonForStrategies({
      strategyIds: selectedIds,
      inSamplePct,
      walkForwardFoldCount: walkForwardFolds,
    });
  };

  const report = lastComparisonReport;

  const comparisonConclusion = useMemo(
    () => buildComparisonAndOosConclusion(report),
    [report]
  );

  return (
    <div className="space-y-4">
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#FFD700]">
              OUT-OF-SAMPLE &amp; WALK-FORWARD VALIDATION · OVERFITTING GUARD
            </div>
            <h2 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
              Compare Strategy Versions Over Identical Historical Windows
            </h2>
          </div>
          <button
            type="button"
            onClick={handleRunComparison}
            className="px-4 py-2 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run Comparison &amp; Walk-Forward</span>
          </button>
        </div>

        {/* Version Selection + Split Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-[#1E293B]">
          <div className="lg:col-span-8 space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Select Strategy Versions to Compare (up to 4)
            </div>
            <div className="flex flex-wrap gap-2">
              {strategies.map((s) => {
                const active = selectedIds.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleStrategy(s.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                        : 'bg-[#090D1A] border-[#1E293B] text-[#64748B] hover:text-[#CBD5E1]'
                    }`}
                  >
                    {s.name.slice(0, 26)} ({s.version})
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
                className="w-full rounded-lg bg-[#090D1A] border border-[#283548] px-2.5 py-1.5 text-xs font-mono text-[#F8FAFC]"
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
                className="w-full rounded-lg bg-[#090D1A] border border-[#283548] px-2.5 py-1.5 text-xs font-mono text-[#F8FAFC]"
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
        <div className="bg-[#111827] border border-[#283548] rounded-xl p-8 text-center space-y-2">
          <GitCompareArrows className="w-7 h-7 text-[#5E72E4] mx-auto" />
          <div className="text-sm font-extrabold text-[#F8FAFC]">
            Compare Versions Out-of-Sample Before Trusting Parameters
          </div>
          <p className="text-xs text-[#94A3B8] max-w-xl mx-auto">
            Evaluates selected strategy versions over the exact same verified UTC candle span using a{' '}
            <span className="font-mono text-[#F8FAFC]">{inSamplePct}/{100 - inSamplePct}</span> development vs. out-of-sample split plus{' '}
            <span className="font-mono text-[#F8FAFC]">{walkForwardFolds}-fold</span> sequential walk-forward validation.
          </p>
        </div>
      ) : (
        <>
          <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B] text-[11px] font-mono text-[#94A3B8]">
              <span>
                Common Verified Window: {report.commonWindowStartUtc?.slice(0, 16) ?? '—'} →{' '}
                {report.commonWindowEndUtc?.slice(0, 16) ?? '—'} UTC ({report.totalCommonBars} bars)
              </span>
              <span>
                Split: {report.inSamplePct}% IS / {report.outOfSamplePct}% OOS · {report.walkForwardFoldCount} WF Folds
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                  <tr>
                    <th className="py-2 pr-2">Strategy Version</th>
                    <th className="py-2 px-2 text-right">Full Trades</th>
                    <th className="py-2 px-2 text-right">Full Net R</th>
                    <th className="py-2 px-2 text-right">IS Exp (70%)</th>
                    <th className="py-2 px-2 text-right">OOS Exp (30%)</th>
                    <th className="py-2 px-2 text-right">WF Avg OOS</th>
                    <th className="py-2 px-2 text-right">Max DD</th>
                    <th className="py-2 pl-2">Overfitting Audit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B] font-mono tabular-nums">
                  {report.rows.map((row) => {
                    const riskColor =
                      row.overfittingRisk === 'LOW'
                        ? 'text-[#00E676]'
                        : row.overfittingRisk === 'MODERATE'
                          ? 'text-[#FFD700]'
                          : row.overfittingRisk === 'HIGH'
                            ? 'text-[#FF3366]'
                            : 'text-[#94A3B8]';
                    return (
                      <tr key={row.strategy.id}>
                        <td className="py-2.5 pr-2 font-sans">
                          <div className="font-bold text-[#F8FAFC]">{row.strategy.name}</div>
                          <div className="text-[11px] font-mono text-[#11CDEF]">
                            {row.strategy.version} · Target {row.strategy.rules.targetRMultiple.toFixed(1)}R
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#CBD5E1]">
                          {row.fullMetrics.totalClosedTrades}
                          <div className="text-[10px] text-[#64748B]">
                            IS {row.inSampleMetrics.totalClosedTrades} / OOS {row.outOfSampleMetrics.totalClosedTrades}
                          </div>
                        </td>
                        <td
                          className={`py-2.5 px-2 text-right font-bold ${
                            row.fullMetrics.totalNetR >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                          }`}
                        >
                          {row.fullMetrics.totalNetR >= 0 ? '+' : ''}
                          {row.fullMetrics.totalNetR.toFixed(2)}R
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#CBD5E1]">
                          {row.inSampleMetrics.expectancyR !== null
                            ? `${row.inSampleMetrics.expectancyR >= 0 ? '+' : ''}${row.inSampleMetrics.expectancyR.toFixed(2)}R`
                            : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-2 text-right font-bold ${
                            (row.outOfSampleMetrics.expectancyR ?? 0) >= 0
                              ? 'text-[#00E676]'
                              : 'text-[#FF3366]'
                          }`}
                        >
                          {row.outOfSampleMetrics.expectancyR !== null
                            ? `${row.outOfSampleMetrics.expectancyR >= 0 ? '+' : ''}${row.outOfSampleMetrics.expectancyR.toFixed(2)}R`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#11CDEF]">
                          {row.walkForwardAvgOosExpectancyR !== null
                            ? `${row.walkForwardAvgOosExpectancyR >= 0 ? '+' : ''}${row.walkForwardAvgOosExpectancyR.toFixed(2)}R`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right text-[#FF3366]">
                          -{row.fullMetrics.maxDrawdownR.toFixed(2)}R
                        </td>
                        <td className="py-2.5 pl-2 font-sans max-w-[260px]">
                          <div className={`text-[11px] font-mono font-bold ${riskColor}`}>
                            {row.overfittingRisk.replace(/_/g, ' ')}
                            {row.oosRetentionPct !== null ? ` · ${row.oosRetentionPct.toFixed(0)}% ret.` : ''}
                          </div>
                          <p className="text-[11px] text-[#94A3B8] leading-snug mt-0.5">
                            {row.overfittingNote}
                          </p>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              {report.walkForwardFoldCount}-Fold Rolling Walk-Forward Out-of-Sample Stability
            </h3>
            <WalkForwardBarChart rows={report.rows} />
            <p className="text-[11px] font-mono text-[#64748B]">{report.disclaimer}</p>
          </section>
        </>
      )}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { BarChart3, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';
import { TIMEFRAME_SPECS } from '../../types/argon';
import { runCalibrationValidation } from '../../engine/intelligence/calibrationValidator';
import type { CalibrationBacktestReport } from '../../engine/intelligence/types';
import { ensureArray } from '../../utils/safeData';
import { formatUsd } from '../../engine/calculations';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import { buildCalibrationAuditConclusion } from '../../engine/conclusions/marketConclusions';

function formatOptPct(v: number | null): string {
  return v === null || !Number.isFinite(v) ? '—' : `${v.toFixed(1)}%`;
}

function formatOptR(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`;
}

export function CalibrationAuditPanel() {
  const {
    instruments,
    selectedSymbol,
    selectedTimeframe,
    seriesCache,
    trades,
    xauAnalysisReport,
  } = useArgonStore();

  const [report, setReport] = useState<CalibrationBacktestReport | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  const safeInstruments = useMemo(() => ensureArray(instruments), [instruments]);
  const safeTrades = useMemo(() => ensureArray(trades), [trades]);
  const safeCache = seriesCache ?? {};

  const instrument = useMemo(
    () => safeInstruments.find((i) => i.symbol === selectedSymbol) ?? safeInstruments[0],
    [safeInstruments, selectedSymbol]
  );

  const symbol = instrument?.symbol ?? 'XAU/USD';
  const tfInterval = TIMEFRAME_SPECS[selectedTimeframe]?.apiInterval ?? '4h';
  const primaryCandles =
    safeCache[`${symbol}_${tfInterval}`]?.candles ??
    safeCache[`${symbol}_4h`]?.candles ??
    safeCache[`${symbol}_1day`]?.candles ??
    [];

  const d1Candles = safeCache[`${symbol}_1day`]?.candles;
  const h4Candles = safeCache[`${symbol}_4h`]?.candles;
  const h1Candles = safeCache[`${symbol}_1h`]?.candles;
  const m30Candles = safeCache[`${symbol}_30min`]?.candles;
  const m15Candles = safeCache[`${symbol}_15min`]?.candles;

  const handleRunValidation = () => {
    if (!instrument || primaryCandles.length === 0) return;
    setIsRunning(true);
    // Defer execution by one frame so UI reflects running state smoothly
    setTimeout(() => {
      try {
        const result = runCalibrationValidation({
          symbol: instrument.symbol,
          timeframe: selectedTimeframe,
          decimalPlaces: instrument.decimalPlaces,
          category: instrument.category,
          provider: xauAnalysisReport?.primarySourceProvider ?? 'Twelve Data',
          primaryCandles,
          d1Candles,
          h4Candles,
          h1Candles,
          m30Candles,
          m15Candles,
          closedPaperTrades: safeTrades,
          maxEvaluatedBars: 90,
          forwardWindowBars: 12,
        });
        setReport(result);
      } finally {
        setIsRunning(false);
      }
    }, 16);
  };

  // Merge baseline + calibrated WAIT rejection reasons for side-by-side breakdown
  const mergedReasons = useMemo(() => {
    if (!report) return [];
    const map = new Map<
      string,
      {
        code: string;
        label: string;
        baseCount: number;
        basePct: number;
        calCount: number;
        calPct: number;
      }
    >();
    for (const item of report.baseline.rejectionBreakdown) {
      map.set(item.reasonCode, {
        code: item.reasonCode,
        label: item.label,
        baseCount: item.count,
        basePct: item.pctOfWaits,
        calCount: 0,
        calPct: 0,
      });
    }
    for (const item of report.calibrated.rejectionBreakdown) {
      const existing = map.get(item.reasonCode);
      if (existing) {
        existing.calCount = item.count;
        existing.calPct = item.pctOfWaits;
      } else {
        map.set(item.reasonCode, {
          code: item.reasonCode,
          label: item.label,
          baseCount: 0,
          basePct: 0,
          calCount: item.count,
          calPct: item.pctOfWaits,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.baseCount + b.calCount - (a.baseCount + a.calCount)
    );
  }, [report]);

  return (
    <div className="space-y-4 text-xs">
      {/* Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1E293B]">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#11CDEF]" />
            <span className="font-extrabold text-[#F8FAFC]">
              Historical Walk-Forward Calibration Audit ({symbol} · {selectedTimeframe})
            </span>
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            Runs strictly causal bar-by-bar evaluation over cached historical candles (zero extra API calls) comparing pre-calibration Baseline vs. Calibrated decision rules.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
            {primaryCandles.length} cached bars
          </span>
          <button
            type="button"
            disabled={isRunning || primaryCandles.length < 31}
            onClick={handleRunValidation}
            className="h-8 px-3 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] disabled:opacity-45 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {isRunning ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>{isRunning ? 'Running Backtest…' : report ? 'Re-Run Validation' : 'Run Historical Validation'}</span>
          </button>
        </div>
      </div>

      {primaryCandles.length < 31 && (
        <div className="rounded-lg border border-[#283548] bg-[#090D1A] px-3.5 py-2.5 text-[11px] text-[#94A3B8]">
          At least 31 confirmed closed {selectedTimeframe} candles are required for causal walk-forward validation ({primaryCandles.length} currently loaded).
        </div>
      )}

      {!report && primaryCandles.length >= 31 && (
        <div className="rounded-lg border border-[#1E293B] bg-[#090D1A] px-4 py-3 text-[11px] text-[#94A3B8] flex items-center justify-between gap-3">
          <span>
            Click <strong className="text-[#F8FAFC]">Run Historical Validation</strong> to inspect WAIT frequency by rejection reason, valid setup capture, false signal rate, realized R:R, and drawdown before vs. after calibration.
          </span>
        </div>
      )}

      {report && (
        <div className="space-y-4">
          {/* Empirical Sample Disclosure */}
          <div className="rounded-lg border border-[#1E293B] bg-[#090D1A] px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-[#CBD5E1]">
            <ShieldCheck className="w-4 h-4 text-[#11CDEF] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div>{report.sampleDisclosure}</div>
              <div className="font-mono text-[10px] text-[#64748B]">
                MTF Frames Included: {report.mtfFramesIncluded.join(' · ') || selectedTimeframe}
              </div>
            </div>
          </div>

          {/* 1. Before vs After Performance & Calibration Comparison Table */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
              1. Before vs. After Calibration Comparison ({report.baseline.barsEvaluated} Causal Bars)
            </div>
            <div className="overflow-x-auto border border-[#1E293B] rounded-lg bg-[#090D1A]">
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead className="bg-[#111827] text-[#64748B] border-b border-[#1E293B]">
                  <tr>
                    <th className="px-3 py-2">Metric</th>
                    <th className="px-3 py-2 text-right">Baseline (Before)</th>
                    <th className="px-3 py-2 text-right">Calibrated (After)</th>
                    <th className="px-3 py-2 text-right">Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B] text-[#E2E8F0]">
                  <tr>
                    <td className="px-3 py-2 font-sans text-[#CBD5E1]">WAIT Decision Frequency</td>
                    <td className="px-3 py-2 text-right">
                      {report.baseline.waitCount}/{report.baseline.barsEvaluated} ({report.baseline.waitPct.toFixed(1)}%)
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-[#11CDEF]">
                      {report.calibrated.waitCount}/{report.calibrated.barsEvaluated} ({report.calibrated.waitPct.toFixed(1)}%)
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-bold ${
                        report.deltaWaitPct < 0
                          ? 'text-[#00E676]'
                          : report.deltaWaitPct > 0
                            ? 'text-[#FFD700]'
                            : 'text-[#94A3B8]'
                      }`}
                    >
                      {report.deltaWaitPct >= 0 ? '+' : ''}
                      {report.deltaWaitPct.toFixed(1)}%
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-sans text-[#CBD5E1]">
                      Opportunity Mix (Confirmed / Developing / No Setup)
                    </td>
                    <td className="px-3 py-2 text-right">
                      {report.baseline.confirmedSetupCount} / {report.baseline.developingSetupCount} /{' '}
                      {report.baseline.noValidSetupCount}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-[#F8FAFC]">
                      {report.calibrated.confirmedSetupCount} / {report.calibrated.developingSetupCount} /{' '}
                      {report.calibrated.noValidSetupCount}
                    </td>
                    <td className="px-3 py-2 text-right text-[#94A3B8]">
                      {report.calibrated.confirmedSetupCount - report.baseline.confirmedSetupCount >= 0
                        ? '+'
                        : ''}
                      {report.calibrated.confirmedSetupCount - report.baseline.confirmedSetupCount} conf
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-sans text-[#CBD5E1]">Actionable Signals (BUY / SELL)</td>
                    <td className="px-3 py-2 text-right">
                      {report.baseline.buyCount} BUY · {report.baseline.sellCount} SELL
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-[#F8FAFC]">
                      {report.calibrated.buyCount} BUY · {report.calibrated.sellCount} SELL
                    </td>
                    <td className="px-3 py-2 text-right text-[#11CDEF]">
                      {report.calibrated.buyCount +
                        report.calibrated.sellCount -
                        (report.baseline.buyCount + report.baseline.sellCount) >=
                      0
                        ? '+'
                        : ''}
                      {report.calibrated.buyCount +
                        report.calibrated.sellCount -
                        (report.baseline.buyCount + report.baseline.sellCount)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-sans text-[#CBD5E1]">Simulated Filled Setups (W / L / Exp)</td>
                    <td className="px-3 py-2 text-right">
                      {report.baseline.simulatedTrades} ({report.baseline.winningTrades}/
                      {report.baseline.losingTrades}/{report.baseline.expiredUnresolvedTrades})
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-[#F8FAFC]">
                      {report.calibrated.simulatedTrades} ({report.calibrated.winningTrades}/
                      {report.calibrated.losingTrades}/{report.calibrated.expiredUnresolvedTrades})
                    </td>
                    <td className="px-3 py-2 text-right text-[#00E676]">
                      {report.deltaValidSetups >= 0 ? '+' : ''}
                      {report.deltaValidSetups}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-sans text-[#CBD5E1]">False Signal Count &amp; Rate</td>
                    <td className="px-3 py-2 text-right">
                      {report.baseline.falseSignals} ({formatOptPct(report.baseline.falseSignalRatePct)})
                    </td>
                    <td className="px-3 py-2 text-right">
                      {report.calibrated.falseSignals} ({formatOptPct(report.calibrated.falseSignalRatePct)})
                    </td>
                    <td
                      className={`px-3 py-2 text-right ${
                        report.deltaFalseSignals <= 0 ? 'text-[#00E676]' : 'text-[#FFD700]'
                      }`}
                    >
                      {report.deltaFalseSignals >= 0 ? '+' : ''}
                      {report.deltaFalseSignals}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-sans text-[#CBD5E1]">Resolved Win Rate (Historical Sample)</td>
                    <td className="px-3 py-2 text-right">{formatOptPct(report.baseline.winRatePct)}</td>
                    <td className="px-3 py-2 text-right font-bold text-[#F8FAFC]">
                      {formatOptPct(report.calibrated.winRatePct)}
                    </td>
                    <td className="px-3 py-2 text-right text-[#94A3B8]">
                      {report.baseline.winRatePct !== null && report.calibrated.winRatePct !== null
                        ? `${report.calibrated.winRatePct - report.baseline.winRatePct >= 0 ? '+' : ''}${(
                            report.calibrated.winRatePct - report.baseline.winRatePct
                          ).toFixed(1)}%`
                        : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-sans text-[#CBD5E1]">Avg Planned TP1 R:R / Avg Realized R</td>
                    <td className="px-3 py-2 text-right">
                      {report.baseline.avgPlannedRr !== null
                        ? `${report.baseline.avgPlannedRr.toFixed(2)}R`
                        : '—'}{' '}
                      / {formatOptR(report.baseline.avgRealizedR)}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-[#F8FAFC]">
                      {report.calibrated.avgPlannedRr !== null
                        ? `${report.calibrated.avgPlannedRr.toFixed(2)}R`
                        : '—'}{' '}
                      / {formatOptR(report.calibrated.avgRealizedR)}
                    </td>
                    <td className="px-3 py-2 text-right text-[#94A3B8]">
                      {report.baseline.avgRealizedR !== null && report.calibrated.avgRealizedR !== null
                        ? formatOptR(report.calibrated.avgRealizedR - report.baseline.avgRealizedR)
                        : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-sans text-[#CBD5E1]">Max Simulated Drawdown (R-Multiples)</td>
                    <td className="px-3 py-2 text-right text-[#FF3366]">
                      -{report.baseline.maxDrawdownR.toFixed(2)}R
                    </td>
                    <td className="px-3 py-2 text-right text-[#FF3366]">
                      -{report.calibrated.maxDrawdownR.toFixed(2)}R
                    </td>
                    <td className="px-3 py-2 text-right text-[#94A3B8]">
                      {(report.calibrated.maxDrawdownR - report.baseline.maxDrawdownR >= 0
                        ? '+'
                        : '') +
                        (report.calibrated.maxDrawdownR - report.baseline.maxDrawdownR).toFixed(2)}
                      R
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. Breakdown of WAIT Decisions by Rejection Reason */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
              2. Breakdown of WAIT Decisions by Rejection Reason
            </div>
            {mergedReasons.length === 0 ? (
              <div className="rounded-lg border border-[#1E293B] bg-[#090D1A] px-3 py-2.5 text-[11px] text-[#64748B]">
                No WAIT rejections recorded in the evaluated sample.
              </div>
            ) : (
              <div className="overflow-x-auto border border-[#1E293B] rounded-lg bg-[#090D1A]">
                <table className="w-full text-left font-mono text-[11px] tabular-nums">
                  <thead className="bg-[#111827] text-[#64748B] border-b border-[#1E293B]">
                    <tr>
                      <th className="px-3 py-2">Rejection Reason</th>
                      <th className="px-3 py-2 text-right">Baseline WAITs</th>
                      <th className="px-3 py-2 text-right">Calibrated WAITs</th>
                      <th className="px-3 py-2 text-right">Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B] text-[#E2E8F0]">
                    {mergedReasons.map((row) => {
                      const diff = row.calCount - row.baseCount;
                      return (
                        <tr key={row.code}>
                          <td className="px-3 py-2 font-sans text-[#CBD5E1]">{row.label}</td>
                          <td className="px-3 py-2 text-right">
                            {row.baseCount} ({row.basePct.toFixed(1)}%)
                          </td>
                          <td className="px-3 py-2 text-right font-bold text-[#F8FAFC]">
                            {row.calCount} ({row.calPct.toFixed(1)}%)
                          </td>
                          <td
                            className={`px-3 py-2 text-right ${
                              diff < 0
                                ? 'text-[#00E676]'
                                : diff > 0
                                  ? 'text-[#FFD700]'
                                  : 'text-[#64748B]'
                            }`}
                          >
                            {diff >= 0 ? '+' : ''}
                            {diff}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 3. Live Paper Trading Journal Validation Summary */}
          <div className="rounded-lg border border-[#1E293B] bg-[#090D1A] p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                3. Risk Desk Paper Trading Journal ({symbol})
              </span>
              <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                {report.paperJournal.closedTradeCount} closed paper trade
                {report.paperJournal.closedTradeCount === 1 ? '' : 's'}
              </span>
            </div>

            {report.paperJournal.closedTradeCount === 0 ? (
              <p className="text-[11px] text-[#64748B]">
                No closed paper trades recorded for {symbol} yet. Execute and close paper setups in the Risk Desk to build live forward validation records alongside historical backtests.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums text-[11px]">
                <div>
                  <span className="text-[#64748B] block text-[10px]">Closed / W-L</span>
                  <span className="text-[#F8FAFC] font-bold">
                    {report.paperJournal.closedTradeCount} ({report.paperJournal.winningCount}W/
                    {report.paperJournal.losingCount}L)
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block text-[10px]">Win Rate</span>
                  <span className="text-[#11CDEF] font-bold">
                    {formatOptPct(report.paperJournal.winRatePct)}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block text-[10px]">Avg Realized R</span>
                  <span className="text-[#F8FAFC] font-bold">
                    {formatOptR(report.paperJournal.avgRealizedR)}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block text-[10px]">Net Paper P&amp;L</span>
                  <span
                    className={`font-bold ${
                      report.paperJournal.netPnlUsd >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                    }`}
                  >
                    {formatUsd(report.paperJournal.netPnlUsd)}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block text-[10px]">Max Drawdown</span>
                  <span className="text-[#FF3366] font-bold">
                    -{formatUsd(report.paperJournal.maxDrawdownUsd)}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ModuleConclusionBar conclusion={buildCalibrationAuditConclusion(report)} compact />
    </div>
  );
}

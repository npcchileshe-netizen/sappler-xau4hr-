import { useMemo } from 'react';
import { BarChart3, CheckCircle2, Clock, ShieldCheck, Sliders } from 'lucide-react';
import { buildAccuracyCentreSummary } from '../../engine/intelligence/alertAccuracyEngine';
import { formatPrice, formatRelativeTime } from '../../engine/calculations';
import { useArgonStore } from '../../store/useArgonStore';
import type { CandleStick } from '../../types/argon';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import { buildAccuracyValidationConclusion } from '../../engine/conclusions/deskConclusions';

const WINDOW_PRESETS: ReadonlyArray<{ label: string; hours: number; bars: number }> = [
  { label: '24h / 6 H4 Bars (Default)', hours: 24, bars: 6 },
  { label: '12h / 3 H4 Bars', hours: 12, bars: 3 },
  { label: '48h / 12 H4 Bars', hours: 48, bars: 12 },
  { label: '72h / 18 H4 Bars', hours: 72, bars: 18 },
];

export function AccuracyValidationCentre() {
  const immutableAlertSnapshots = useArgonStore((s) => s.immutableAlertSnapshots);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const instruments = useArgonStore((s) => s.instruments);
  const accuracyWindowHours = useArgonStore((s) => s.accuracyWindowHours);
  const accuracyWindowBars = useArgonStore((s) => s.accuracyWindowBars);
  const setAccuracyEvaluationWindow = useArgonStore((s) => s.setAccuracyEvaluationWindow);

  const candlesBySymbol = useMemo(() => {
    const map: Record<string, ReadonlyArray<CandleStick>> = {};
    for (const inst of instruments) {
      const h4 = seriesCache[`${inst.symbol}_4h`]?.candles;
      const h1 = seriesCache[`${inst.symbol}_1h`]?.candles;
      const d1 = seriesCache[`${inst.symbol}_1day`]?.candles;
      map[inst.symbol] =
        h4 && h4.length > 0 ? h4 : h1 && h1.length > 0 ? h1 : d1 && d1.length > 0 ? d1 : [];
    }
    return map;
  }, [instruments, seriesCache]);

  const livePriceBySymbol = useMemo(() => {
    const map: Record<string, number> = {};
    for (const inst of instruments) {
      map[inst.symbol] = inst.currentPrice;
    }
    return map;
  }, [instruments]);

  const summary = useMemo(
    () =>
      buildAccuracyCentreSummary({
        snapshots: immutableAlertSnapshots,
        candlesBySymbol,
        livePriceBySymbol,
        windowHours: accuracyWindowHours,
        windowBars: accuracyWindowBars,
      }),
    [
      immutableAlertSnapshots,
      candlesBySymbol,
      livePriceBySymbol,
      accuracyWindowHours,
      accuracyWindowBars,
    ]
  );

  const accuracyConclusion = useMemo(
    () => buildAccuracyValidationConclusion(summary),
    [summary]
  );

  return (
    <div className="space-y-5">
      {/* Header & Configurable Evaluation Window */}
      <section className="rounded-xl border border-[#1E283D] bg-[#111827] p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#1E283D]">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#11CDEF]/15 border border-[#11CDEF]/30 flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4 text-[#11CDEF]" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#F8FAFC]">
                Analytics Accuracy &amp; Validation Centre
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                Evaluates immutable live alert snapshots against subsequent market movement. Simulated test alerts are strictly excluded.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-[#64748B]" />
            {WINDOW_PRESETS.map((preset) => {
              const active =
                accuracyWindowHours === preset.hours && accuracyWindowBars === preset.bars;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setAccuracyEvaluationWindow(preset.hours, preset.bars)}
                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                      : 'bg-[#090D1A] border-[#1E283D] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Simulated Exclusion Transparency Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#94A3B8]">
          <span>
            Live Immutable Snapshots:{' '}
            <strong className="text-[#F8FAFC]">{summary.totalRecords}</strong> · Evaluated:{' '}
            <strong className="text-[#11CDEF]">{summary.evaluatedRecords}</strong> · Pending Window:{' '}
            <strong className="text-[#FFD700]">{summary.pendingRecords}</strong>
          </span>
          <span>
            Simulated Test Alerts Excluded:{' '}
            <strong className="text-[#FFD700]">{summary.simulatedExcludedCount}</strong>
          </span>
        </div>

        {/* Core Aggregate Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums">
          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] text-[#64748B] uppercase">Alert Relevance</div>
            <div className="text-lg font-extrabold text-[#00E676] mt-0.5">
              {summary.evaluatedRecords > 0 ? `${summary.alertRelevancePct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[10px] text-[#94A3B8]">Non-false rate</div>
          </div>

          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] text-[#64748B] uppercase">Zone Reaction Quality</div>
            <div className="text-lg font-extrabold text-[#11CDEF] mt-0.5">
              {summary.evaluatedRecords > 0 ? `${summary.zoneReactionQualityPct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[10px] text-[#94A3B8]">Respected zones</div>
          </div>

          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] text-[#64748B] uppercase">Confirmation Accuracy</div>
            <div className="text-lg font-extrabold text-[#F8FAFC] mt-0.5">
              {summary.evaluatedRecords > 0
                ? `${summary.confirmationAccuracyPct.toFixed(1)}%`
                : '—'}
            </div>
            <div className="text-[10px] text-[#94A3B8]">Confirmed follow-through</div>
          </div>

          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] text-[#64748B] uppercase">False Alerts</div>
            <div className="text-lg font-extrabold text-[#FF3366] mt-0.5">
              {summary.falseAlertCount}
            </div>
            <div className="text-[10px] text-[#94A3B8]">Minimal reaction</div>
          </div>

          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] text-[#64748B] uppercase">Missed Opportunities</div>
            <div className="text-lg font-extrabold text-[#FFD700] mt-0.5">
              {summary.missedOpportunityCount}
            </div>
            <div className="text-[10px] text-[#94A3B8]">WAIT reached TP1</div>
          </div>
        </div>

        {/* Alert Accuracy & Reliability Conclusion */}
        <ModuleConclusionBar conclusion={accuracyConclusion} compact />

        {/* BUY / SELL / WAIT Breakdown */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono text-xs tabular-nums">
          <div className="rounded-lg border border-[#1E283D] bg-[#090D1A] px-3 py-2 flex items-center justify-between">
            <span className="text-[#00E676] font-bold">BUY Alerts ({summary.buyCount})</span>
            <span className="text-[#F8FAFC]">
              {summary.buyCount > 0 ? `${summary.buyFavorablePct.toFixed(1)}% favorable` : 'No evaluated BUY'}
            </span>
          </div>
          <div className="rounded-lg border border-[#1E283D] bg-[#090D1A] px-3 py-2 flex items-center justify-between">
            <span className="text-[#FF3366] font-bold">SELL Alerts ({summary.sellCount})</span>
            <span className="text-[#F8FAFC]">
              {summary.sellCount > 0 ? `${summary.sellFavorablePct.toFixed(1)}% favorable` : 'No evaluated SELL'}
            </span>
          </div>
          <div className="rounded-lg border border-[#1E283D] bg-[#090D1A] px-3 py-2 flex items-center justify-between">
            <span className="text-[#FFD700] font-bold">WAIT Alerts ({summary.waitCount})</span>
            <span className="text-[#F8FAFC]">
              {summary.waitCount > 0 ? `${summary.waitValidatedPct.toFixed(1)}% validated` : 'No evaluated WAIT'}
            </span>
          </div>
        </div>
      </section>

      {/* Human-Reviewed Parameter Improvement Proposals (Never Auto-Tuned) */}
      <section className="rounded-xl border border-[#1E283D] bg-[#111827] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#FFD700]" />
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              Proposed Parameter Improvements (Human Review Required · Never Auto-Applied)
            </h3>
          </div>
          <span className="font-mono text-[10px] text-[#64748B]">
            AUTO-TUNING: STRICTLY DISABLED
          </span>
        </div>

        <div className="divide-y divide-[#1E283D] border border-[#1E283D] rounded-lg bg-[#090D1A]">
          {summary.proposedImprovements.map((prop) => (
            <div key={prop.id} className="p-3 space-y-1 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[#F8FAFC]">{prop.module}</span>
                <span className="font-mono text-[10px] font-bold text-[#FFD700]">
                  {prop.status.replace(/_/g, ' ')}
                </span>
              </div>
              <p className="text-[#94A3B8]">{prop.observation}</p>
              <p className="text-[#CBD5E1]">{prop.proposal}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Immutable Alert Snapshot Audit Table */}
      <section className="rounded-xl border border-[#1E283D] bg-[#111827] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
            Immutable Trigger-Time Alert Snapshots ({immutableAlertSnapshots.length})
          </h3>
          <span className="font-mono text-[11px] text-[#64748B]">
            Window: {accuracyWindowHours}h / {accuracyWindowBars} bars
          </span>
        </div>

        {immutableAlertSnapshots.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#283548] p-6 text-center text-xs text-[#94A3B8]">
            No immutable alert snapshots recorded yet. Live triggered alerts will automatically capture frozen analytical context here for outcome evaluation.
          </div>
        ) : (
          <div className="overflow-x-auto border border-[#1E283D] rounded-lg">
            <table className="w-full text-left font-mono text-[11px]">
              <thead className="bg-[#0B1120] text-[#64748B] border-b border-[#1E283D]">
                <tr>
                  <th className="px-3 py-2">When</th>
                  <th className="px-3 py-2">Symbol / TF</th>
                  <th className="px-3 py-2">Type / Rec</th>
                  <th className="px-3 py-2">Trigger / Zone</th>
                  <th className="px-3 py-2">Outcome</th>
                  <th className="px-3 py-2">MFE / MAE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E283D] tabular-nums">
                {immutableAlertSnapshots.slice(0, 25).map((snap) => {
                  const inst = instruments.find((i) => i.symbol === snap.symbol);
                  const dp = inst?.decimalPlaces ?? 2;
                  const ev = summary.evaluationsBySnapshotId[snap.id];
                  return (
                    <tr key={snap.id} className="hover:bg-[#0B1120]/60 align-top">
                      <td className="px-3 py-2 text-[#94A3B8] whitespace-nowrap">
                        <div>{formatRelativeTime(snap.triggeredAt)}</div>
                        <div className="text-[10px] text-[#64748B]">
                          {snap.analysisTimestampUtc.slice(0, 19)}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-bold text-[#F8FAFC]">
                          {snap.symbol} · {snap.timeframe}
                        </div>
                        <div className="text-[10px] text-[#64748B]">{snap.provider}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[#11CDEF] font-bold">{snap.alertType}</span>
                          {snap.isSimulated && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FFD700]/15 text-[#FFD700] text-[9px] font-extrabold">
                              SIMULATED (EXCLUDED)
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-[#94A3B8]">
                          Rec: {snap.recommendationAtTrigger} · AMD: {snap.amdClassification}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[#CBD5E1]">
                        <div>@ {formatPrice(snap.triggeringPrice, dp)}</div>
                        <div className="text-[10px] text-[#64748B]">
                          Zone {formatPrice(snap.zoneMin, dp)}–{formatPrice(snap.zoneMax, dp)}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        {snap.isSimulated ? (
                          <span className="text-[#FFD700] font-bold">EXCLUDED (TEST)</span>
                        ) : ev ? (
                          <div>
                            <span
                              className={`font-bold inline-flex items-center gap-1 ${
                                ev.outcomeTag === 'TP_REACHED' ||
                                ev.outcomeTag === 'ZONE_RESPECTED' ||
                                ev.outcomeTag === 'WAIT_VALIDATED'
                                  ? 'text-[#00E676]'
                                  : ev.outcomeTag === 'PENDING_WINDOW'
                                    ? 'text-[#11CDEF]'
                                    : 'text-[#FF3366]'
                              }`}
                            >
                              {ev.outcomeTag === 'PENDING_WINDOW' ? (
                                <Clock className="w-3 h-3" />
                              ) : (
                                <CheckCircle2 className="w-3 h-3" />
                              )}
                              {ev.outcomeTag.replace(/_/g, ' ')}
                            </span>
                            <div className="font-sans text-[10px] text-[#94A3B8] max-w-xs mt-0.5">
                              {ev.summary}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[#64748B]">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {snap.isSimulated || !ev ? (
                          <span className="text-[#64748B]">—</span>
                        ) : (
                          <div>
                            <span className="text-[#00E676]">+{ev.mfePrice.toFixed(2)}</span> /{' '}
                            <span className="text-[#FF3366]">-{ev.maePrice.toFixed(2)}</span>
                            <div className="text-[10px] text-[#64748B]">
                              {ev.barsEvaluated} bar(s)
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

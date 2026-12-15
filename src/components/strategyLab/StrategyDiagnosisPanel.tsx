import React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FlaskConical,
  Newspaper,
  ShieldAlert,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import type {
  StrategyDiagnosisReport,
  ValidationCheckStatus,
  ValidationSuiteResult,
} from '../../engine/strategyLab/types';

function stageBadge(status: ValidationCheckStatus) {
  switch (status) {
    case 'PASS':
      return {
        cls: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45',
        label: 'PASS',
        Icon: CheckCircle2,
      };
    case 'FAIL':
      return {
        cls: 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45',
        label: 'FAIL',
        Icon: XCircle,
      };
    default:
      return {
        cls: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45',
        label: 'INSUFFICIENT',
        Icon: AlertTriangle,
      };
  }
}

export function StrategyDiagnosisPanel({
  strategyLabel,
  diagnosis,
  validationAudit,
}: {
  strategyLabel: string;
  diagnosis: StrategyDiagnosisReport;
  validationAudit: ValidationSuiteResult;
}) {
  const b = diagnosis.lossBreakdown;
  const mc = diagnosis.marketConditionsDiagnosis;
  const sd = diagnosis.sessionDiagnosis;
  const nc = diagnosis.economicNewsConcentration;
  const fd = diagnosis.entryFrequencyDiagnosis;
  const sc = validationAudit.score;

  return (
    <div className="space-y-4">
      {/* 5-Stage Training vs Validation Audit & Composite Multi-Factor Score */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-2.5 border-b border-[#1E293B]">
          <div>
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FFD700] inline-flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>5-STAGE VALIDATION GATE · TRAINING VS. OUT-OF-SAMPLE AUDIT</span>
            </div>
            <h3 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">{strategyLabel}</h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <div className="px-2.5 py-1 rounded-lg bg-[#090D1A] border border-[#1E293B] text-xs">
              <span className="text-[#94A3B8]">Composite Score: </span>
              <strong
                className={
                  sc.compositeScore >= 65
                    ? 'text-[#00E676]'
                    : sc.compositeScore >= 45
                      ? 'text-[#FFD700]'
                      : 'text-[#FF3366]'
                }
              >
                {sc.compositeScore.toFixed(1)}/100
              </strong>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-extrabold ${
                validationAudit.passedValidation
                  ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45'
                  : 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45'
              }`}
            >
              {validationAudit.passedValidation ? 'GATE PASSED' : 'GATE FAILED / BLOCKED'}
            </span>
          </div>
        </div>

        {/* Distinct Training vs Validation comparison strip */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
              1. Training Window (In-Sample Only — Never Sufficient Alone)
            </div>
            <div className="font-mono text-[#CBD5E1]">{validationAudit.trainingSummary}</div>
          </div>
          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#11CDEF]">
              2. Unseen Validation Summary (OOS + WF + DD + Consistency)
            </div>
            <div className="font-mono text-[#F8FAFC]">{validationAudit.validationSummary}</div>
          </div>
        </div>

        {/* 5 Mandatory Validation Stages */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
          {validationAudit.stages.map((st) => {
            const meta = stageBadge(st.status);
            const Icon = meta.Icon;
            return (
              <div
                key={st.stageKey}
                className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-[10px] font-bold text-[#64748B]">
                    STAGE {st.stageNumber} · {st.scope}
                  </span>
                  <span
                    className={`inline-flex items-center gap-0.5 text-[9px] font-mono font-extrabold px-1.5 py-0.5 rounded border ${meta.cls}`}
                  >
                    <Icon className="w-2.5 h-2.5" />
                    {meta.label}
                  </span>
                </div>
                <div className="font-bold text-[#F8FAFC] leading-snug">{st.title}</div>
                <div className="font-mono text-[10px] text-[#11CDEF] leading-snug">
                  {st.summary}
                </div>
                <p className="text-[10px] text-[#94A3B8] leading-snug">{st.detail}</p>
              </div>
            );
          })}
        </div>

        {/* Composite Multi-Factor Score Breakdown & Risk/Overfitting Penalties */}
        {sc.penalties.length > 0 && (
          <div className="rounded-lg bg-[#090D1A] border border-[#FF3366]/35 p-3 space-y-1.5">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FF3366]">
              OPTIMIZER RISK / OVERFITTING PENALTIES APPLIED (-{sc.totalPenaltyPoints} PTS)
            </div>
            <div className="flex flex-wrap gap-2 text-[11px]">
              {sc.penalties.map((p) => (
                <div
                  key={p.code}
                  className="rounded border border-[#FF3366]/30 bg-[#111827] px-2.5 py-1 text-[#CBD5E1]"
                >
                  <span className="font-mono font-bold text-[#FF3366]">
                    -{p.points} {p.label}:
                  </span>{' '}
                  {p.reason}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Forensic Strategy Failure & Telemetry Diagnosis */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
          <div>
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FF3366] inline-flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5 shrink-0" />
              <span>STRATEGY FAILURE &amp; TRADE TELEMETRY DIAGNOSIS</span>
            </div>
            <h3 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
              Root-Cause Diagnostic ({diagnosis.strategyVersion})
            </h3>
          </div>
          <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded bg-[#090D1A] border border-[#283548] text-[#FFD700]">
            Primary Driver: {diagnosis.primaryLossDriver.replace(/_/g, ' ')}
          </span>
        </div>

        <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 text-xs text-[#F8FAFC] leading-relaxed">
          <strong className="text-[#11CDEF] font-mono uppercase text-[10px] block mb-1">
            Why the Strategy {diagnosis.isFailedOrUnprofitable ? 'Lost Money' : 'Performed as Observed'}
          </strong>
          {diagnosis.whyLostMoney}
        </div>

        {/* 4 Telemetry Forensic Cards: Entry Timing, Stop Placement, R:R/Friction, Entry Cadence */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-1 font-mono tabular-nums">
            <div className="text-[10px] uppercase font-bold text-[#94A3B8]">
              Entry Timing (Fast Adverse Stops)
            </div>
            <div className="text-sm font-extrabold text-[#F8FAFC]">
              {b.quickAdverseStopsCount}/{b.totalLosses} losses{' '}
              <span className="text-[#FF3366]">
                ({b.quickAdverseStopsPct !== null ? `${b.quickAdverseStopsPct.toFixed(0)}%` : '—'})
              </span>
            </div>
            <p className="font-sans text-[11px] text-[#94A3B8] leading-snug">
              Stopped out within &lt;=4 bars with &lt;0.25R favorable excursion (MFE).
            </p>
          </div>

          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-1 font-mono tabular-nums">
            <div className="text-[10px] uppercase font-bold text-[#94A3B8]">
              Stop-Loss / Trade Mgmt Reversals
            </div>
            <div className="text-sm font-extrabold text-[#F8FAFC]">
              {b.reachedFavorableThenStoppedCount}/{b.totalLosses} (&gt;=0.75R){' '}
              <span className="text-[#FFD700]">({b.reached1RBeforeStopCount} &gt;=1.0R)</span>
            </div>
            <p className="font-sans text-[11px] text-[#94A3B8] leading-snug">
              Losing trades that reached meaningful profit before reversing to stop-out.
            </p>
          </div>

          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-1 font-mono tabular-nums">
            <div className="text-[10px] uppercase font-bold text-[#94A3B8]">
              Win Rate vs. R:R &amp; ECN Drag
            </div>
            <div className="text-sm font-extrabold text-[#F8FAFC]">
              WR {b.actualWinRatePct?.toFixed(1) ?? '—'}% vs Req{' '}
              <span className="text-[#11CDEF]">
                {b.requiredBreakevenWinRatePct?.toFixed(1) ?? '—'}%
              </span>
            </div>
            <p className="font-sans text-[11px] text-[#94A3B8] leading-snug">
              Achieved 1:{b.avgAchievedRR?.toFixed(2) ?? '—'} · ECN friction cost:{' '}
              {b.totalCostR.toFixed(2)}R
              {b.costShareOfNetLossPct !== null
                ? ` (${b.costShareOfNetLossPct.toFixed(0)}% of net loss)`
                : ''}
              .
            </p>
          </div>

          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-1 font-mono tabular-nums">
            <div className="text-[10px] uppercase font-bold text-[#94A3B8]">
              Entry Frequency &amp; Overtrading
            </div>
            <div className="text-sm font-extrabold text-[#F8FAFC]">
              {fd.tradesPerMonth !== null ? `${fd.tradesPerMonth.toFixed(1)}/mo` : '—'}{' '}
              <span className={fd.overtradingFlag ? 'text-[#FF3366]' : 'text-[#CBD5E1]'}>
                ({fd.overtradingFlag ? 'ELEVATED' : 'CONTAINED'})
              </span>
            </div>
            <p className="font-sans text-[11px] text-[#94A3B8] leading-snug">{fd.summary}</p>
          </div>
        </div>

        {/* Market Regime vs Session vs Economic News Diagnostic Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-1.5">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#11CDEF] inline-flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5" />
              <span>Trending vs. Ranging Markets</span>
            </div>
            <div className="text-[11px] font-mono text-[#F8FAFC]">
              Better Market: <strong>{mc.betterMarketType}</strong>
            </div>
            <p className="text-[11px] text-[#CBD5E1] leading-snug">{mc.summary}</p>
          </div>

          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-1.5">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FFD700] inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>Weakest &amp; Strongest Sessions</span>
            </div>
            <p className="text-[11px] text-[#CBD5E1] leading-snug">{sd.summary}</p>
          </div>

          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-1.5">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8] inline-flex items-center gap-1.5">
              <Newspaper className="w-3.5 h-3.5" />
              <span>Economic News Concentration</span>
            </div>
            <p className="text-[11px] text-[#CBD5E1] leading-snug">{nc.summary}</p>
          </div>
        </div>

        {/* Parameters Contributing to Poor Performance */}
        {diagnosis.contributingParameters.length > 0 && (
          <div className="space-y-2">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8] inline-flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#11CDEF]" />
              <span>Parameters Contributing to Performance (Observed From Trade Subsets)</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {diagnosis.contributingParameters.map((param, idx) => (
                <div
                  key={`${param.parameter}_${idx}`}
                  className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 text-[11px] space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#F8FAFC] truncate">
                      {param.parameter}
                    </span>
                    <span
                      className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                        param.impact === 'NEGATIVE'
                          ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35'
                          : param.impact === 'MIXED'
                            ? 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35'
                            : 'bg-[#94A3B8]/15 text-[#CBD5E1] border-[#94A3B8]/35'
                      }`}
                    >
                      {param.impact}
                    </span>
                  </div>
                  <p className="text-[#CBD5E1] leading-snug">{param.evidence}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

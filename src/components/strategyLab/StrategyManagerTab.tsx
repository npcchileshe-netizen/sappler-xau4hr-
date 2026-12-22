import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FlaskConical,
  GitBranch,
  History,
  Layers,
  Lock,
  Radio,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import { useArgonStore } from '../../store/useArgonStore';
import {
  EXPERIMENT_001_RESEARCH_CONTROL_ID,
  EXPERIMENT_001_STRATEGY_ID,
  EXPERIMENT_002_REGIME_SELECTIVE_ID,
} from '../../engine/strategyLab/presets';
import {
  classifyStrategyGovernanceStage,
  formatStrategyRulesParameterList,
} from '../../engine/strategyLab/strategyManager';
import { PROMOTION_STATUS_META, resolveEffectivePromotionStatus } from '../../engine/strategyLab/validationEngine';
import { formatZambiaCat } from '../../utils/timezone';
import type {
  ActiveStrategyDeploymentRecord,
  StrategyComparisonRow,
  StrategyGovernanceStage,
  StrategyVersion,
} from '../../engine/strategyLab/types';

function stageBadgeClass(stage: StrategyGovernanceStage): string {
  switch (stage) {
    case 'ACTIVE_DEPLOYED':
      return 'bg-[#00E676]/20 text-[#00E676] border-[#00E676]/60';
    case 'APPROVED':
      return 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/50';
    case 'VALIDATED':
      return 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/50';
    case 'BACKTESTED':
      return 'bg-[#5E72E4]/15 text-[#93C5FD] border-[#5E72E4]/45';
    case 'FAILED_RESEARCH_ONLY':
      return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/50';
    case 'REJECTED':
      return 'bg-[#1E293B] text-[#94A3B8] border-[#475569]';
    default:
      return 'bg-[#111827] text-[#CBD5E1] border-[#334155]';
  }
}

export function StrategyManagerTab() {
  const {
    strategies,
    selectedStrategyId,
    setSelectedStrategyId,
    setActiveTab,
    activeDeployment,
    deploymentHistory,
    paperState,
    backtestArchive,
    lastComparisonReport,
    lastOptimizationReport,
    approveStrategyForPaperTrading,
    checkStrategyActivationEligibility,
    activatePromotedStrategy,
    rollbackActiveStrategy,
    rejectCandidateStrategy,
  } = useStrategyLabStore();

  const argonDeployment = useArgonStore((s) => s.activeStrategyDeployment);

  const [pendingActivationId, setPendingActivationId] = useState<string | null>(null);
  const [activationNote, setActivationNote] = useState('');
  const [activationConfirmChecked, setActivationConfirmChecked] = useState(false);

  const [pendingRollbackId, setPendingRollbackId] = useState<string | null>(null);
  const [rollbackNote, setRollbackNote] = useState('');

  const comparisonRowById = useMemo(() => {
    const map = new Map<string, StrategyComparisonRow>();
    if (lastComparisonReport) {
      for (const row of lastComparisonReport.rows) {
        map.set(row.strategy.id, row);
      }
    }
    if (lastOptimizationReport) {
      map.set(
        lastOptimizationReport.baselineRow.strategy.id,
        lastOptimizationReport.baselineRow
      );
      for (const cand of lastOptimizationReport.candidates) {
        if (!map.has(cand.comparisonRow.strategy.id)) {
          map.set(cand.comparisonRow.strategy.id, cand.comparisonRow);
        }
      }
    }
    return map;
  }, [lastComparisonReport, lastOptimizationReport]);

  const activeParams = useMemo(
    () => formatStrategyRulesParameterList(activeDeployment.rulesSnapshot),
    [activeDeployment]
  );

  const inspectedStrategy = useMemo(
    () => strategies.find((s) => s.id === selectedStrategyId) ?? strategies[0],
    [strategies, selectedStrategyId]
  );

  const v0Baseline = useMemo(
    () => strategies.find((s) => s.id === EXPERIMENT_001_STRATEGY_ID) ?? null,
    [strategies]
  );
  const exp001Control = useMemo(
    () => strategies.find((s) => s.id === EXPERIMENT_001_RESEARCH_CONTROL_ID) ?? null,
    [strategies]
  );
  const exp002Candidate = useMemo(
    () => strategies.find((s) => s.id === EXPERIMENT_002_REGIME_SELECTIVE_ID) ?? null,
    [strategies]
  );

  const stageCounts = useMemo(() => {
    const counts: Record<StrategyGovernanceStage, number> = {
      EXPERIMENTAL: 0,
      BACKTESTED: 0,
      VALIDATED: 0,
      APPROVED: 0,
      ACTIVE_DEPLOYED: 0,
      FAILED_RESEARCH_ONLY: 0,
      REJECTED: 0,
    };
    for (const s of strategies) {
      const stage = classifyStrategyGovernanceStage({
        strategy: s,
        activeDeployment,
        comparisonRow: comparisonRowById.get(s.id) ?? null,
        backtestArchive,
      }).stage;
      counts[stage] += 1;
    }
    return counts;
  }, [strategies, activeDeployment, comparisonRowById, backtestArchive]);

  const pendingActivationStrategy = useMemo(
    () => strategies.find((s) => s.id === pendingActivationId) ?? null,
    [strategies, pendingActivationId]
  );

  const pendingActivationEligibility = useMemo(() => {
    if (!pendingActivationStrategy) return null;
    return checkStrategyActivationEligibility(pendingActivationStrategy.id, true);
  }, [pendingActivationStrategy, checkStrategyActivationEligibility]);

  const dashboardSynced =
    argonDeployment?.deploymentId === activeDeployment.deploymentId &&
    argonDeployment?.strategyId === activeDeployment.strategyId;

  const paperDeskSynced = paperState.enabledStrategyIds.includes(activeDeployment.strategyId);

  const renderValidationStats = (
    s: StrategyVersion,
    row: StrategyComparisonRow | undefined,
    dep?: ActiveStrategyDeploymentRecord
  ) => {
    const oosTrades =
      row?.outOfSampleMetrics.totalClosedTrades ?? dep?.validationSummary.oosTradesCount ?? null;
    const oosExp =
      row?.outOfSampleMetrics.expectancyR ?? dep?.validationSummary.oosExpectancyR ?? null;
    const oosPf =
      row?.outOfSampleMetrics.profitFactor ?? dep?.validationSummary.oosProfitFactor ?? null;
    const maxDd =
      row ? Math.max(row.outOfSampleMetrics.maxDrawdownPct, row.fullMetrics.maxDrawdownPct) : dep?.validationSummary.maxDrawdownPct ?? null;
    const wfPos =
      row
        ? row.walkForwardFolds.filter((f) => f.testTrades > 0 && (f.testExpectancyR ?? -1) > 0).length
        : dep?.validationSummary.walkForwardPositiveFolds ?? null;
    const wfTotal =
      row ? row.walkForwardFolds.length : dep?.validationSummary.walkForwardTotalFolds ?? null;

    if (oosTrades === null && s.promotionStatus === 'FAILED') {
      return (
        <div className="text-[11px] font-mono text-[#FF3366]">
          Failed validation (negative OOS expectancy / PF &lt; 1.0) · Research only
        </div>
      );
    }
    if (oosTrades === null) {
      return (
        <div className="text-[11px] font-mono text-[#94A3B8]">
          No current IS/OOS validation run cached for this candidate yet.
        </div>
      );
    }

    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-[#CBD5E1]">
        <span>
          OOS Trades: <strong className="text-[#F8FAFC]">{oosTrades}</strong>
        </span>
        <span>
          OOS Exp:{' '}
          <strong className={(oosExp ?? -1) > 0 ? 'text-[#00E676]' : 'text-[#FF3366]'}>
            {oosExp !== null ? `${oosExp >= 0 ? '+' : ''}${oosExp.toFixed(2)}R` : '—'}
          </strong>
        </span>
        <span>
          OOS PF:{' '}
          <strong className={(oosPf ?? 0) > 1 ? 'text-[#00E676]' : 'text-[#FF3366]'}>
            {oosPf !== null ? oosPf.toFixed(2) : '—'}
          </strong>
        </span>
        <span>
          Max DD:{' '}
          <strong className="text-[#FFD700]">
            {maxDd !== null ? `${maxDd.toFixed(2)}%` : '—'}
          </strong>
        </span>
        <span>
          WF Folds:{' '}
          <strong className="text-[#11CDEF]">
            {wfPos !== null && wfTotal !== null ? `${wfPos}/${wfTotal} +` : '—'}
          </strong>
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* 1. 5-Stage Governance Separation Pipeline */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-mono font-extrabold uppercase tracking-wider text-[#11CDEF] inline-flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5" />
              <span>STRATEGY GOVERNANCE &amp; DEPLOYMENT LIFECYCLE</span>
            </div>
            <h2 className="text-sm sm:text-base font-extrabold text-[#F8FAFC] mt-0.5">
              Strict Isolation Between Experimental Research &amp; Active Deployed Control
            </h2>
          </div>

          <span className="px-2.5 py-1 rounded border border-[#00E676]/45 bg-[#00E676]/12 text-[11px] font-mono font-bold text-[#00E676]">
            Inspected Backtest Draft ({inspectedStrategy.version}) ≠ Active Control ({activeDeployment.strategyVersion})
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono">
          {[
            {
              label: '1. Experimental',
              count: stageCounts.EXPERIMENTAL + stageCounts.FAILED_RESEARCH_ONLY,
              sub: 'Drafts & Failed Research',
              cls: 'border-[#334155] text-[#CBD5E1]',
            },
            {
              label: '2. Backtested',
              count: stageCounts.BACKTESTED,
              sub: 'Historical Run Only',
              cls: 'border-[#5E72E4]/40 text-[#93C5FD]',
            },
            {
              label: '3. Validated',
              count: stageCounts.VALIDATED,
              sub: '5-Stage Gate Passed',
              cls: 'border-[#FFD700]/40 text-[#FFD700]',
            },
            {
              label: '4. Approved',
              count: stageCounts.APPROVED,
              sub: 'Paper-Desk Approved',
              cls: 'border-[#11CDEF]/45 text-[#11CDEF]',
            },
            {
              label: '5. Active Control',
              count: stageCounts.ACTIVE_DEPLOYED,
              sub: 'Live Terminal + Paper Desk',
              cls: 'border-[#00E676]/55 text-[#00E676]',
            },
          ].map((stage) => (
            <div
              key={stage.label}
              className={`rounded-lg bg-[#090D1A] border p-2.5 ${stage.cls}`}
            >
              <div className="font-bold uppercase tracking-wider text-[10px]">{stage.label}</div>
              <div className="text-base font-extrabold text-[#F8FAFC] mt-0.5">{stage.count}</div>
              <div className="text-[10px] text-[#94A3B8]">{stage.sub}</div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Currently Active Strategy Card + Module Synchronization + Quick Rollback */}
      <section className="bg-[#111827] border border-[#00E676]/45 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3 pb-3 border-b border-[#1E293B]">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-[#00E676]/55 bg-[#00E676]/15 text-[11px] font-mono font-extrabold text-[#00E676]">
                <Radio className="w-3 h-3" />
                <span>ACTIVE DEPLOYED STRATEGY</span>
              </span>
              <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#283548] text-[11px] font-mono font-bold text-[#FFD700]">
                {activeDeployment.strategyVersion}
              </span>
              {activeDeployment.isDefaultV0Control && (
                <span className="px-2 py-0.5 rounded bg-[#11CDEF]/15 border border-[#11CDEF]/45 text-[10px] font-mono font-bold text-[#11CDEF]">
                  V0 PRESERVED CONTROL
                </span>
              )}
              <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#283548] text-[10px] font-mono text-[#CBD5E1]">
                {activeDeployment.activatedBy.replace(/_/g, ' ')}
              </span>
            </div>

            <h3 className="text-base sm:text-lg font-extrabold text-[#F8FAFC]">
              {activeDeployment.strategyName}
            </h3>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-[#94A3B8]">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-[#11CDEF]" />
                <span>
                  Activated: <strong className="text-[#F8FAFC]">{activeDeployment.activatedAtUtc.replace('T', ' ').slice(0, 19)} UTC</strong> ({formatZambiaCat(activeDeployment.activatedAtUtc, false)})
                </span>
              </span>
              <span>
                Deployment ID: <strong className="text-[#CBD5E1]">{activeDeployment.deploymentId}</strong>
              </span>
            </div>
            <p className="text-xs text-[#CBD5E1]">{activeDeployment.activationNote}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={deploymentHistory.length === 0}
              onClick={() => {
                if (deploymentHistory[0]) {
                  setPendingRollbackId(deploymentHistory[0].deployment.deploymentId);
                  setRollbackNote('');
                }
              }}
              className="px-3 py-2 rounded-lg bg-[#1E293B] hover:bg-[#283548] disabled:opacity-45 disabled:cursor-not-allowed border border-[#FFD700]/45 text-xs font-bold text-[#FFD700] inline-flex items-center gap-1.5 cursor-pointer"
              title={
                deploymentHistory.length === 0
                  ? 'No superseded deployment in rollback history yet'
                  : `Roll back to ${deploymentHistory[0]?.deployment.strategyName}`
              }
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Rollback to Previous Version</span>
            </button>
          </div>
        </div>

        {/* Synchronized Module Provenance Strip */}
        <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-2">
          <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
            Synchronized Runtime Modules Consuming This Active Configuration (Zero Auto Live Execution)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px] font-mono">
            {[
              {
                mod: 'Dashboard Recommendations',
                ok: dashboardSynced,
                detail: `${activeDeployment.strategyName} (${activeDeployment.strategyVersion})`,
              },
              {
                mod: 'Paper Desk Forward Engine',
                ok: paperDeskSynced,
                detail: `${activeDeployment.strategyName} (${activeDeployment.strategyVersion})`,
              },
              {
                mod: 'Live Analysis & Part 6 Scenarios',
                ok: dashboardSynced,
                detail: `Min ${activeDeployment.rulesSnapshot.minRiskReward.toFixed(2)}R / Target ${activeDeployment.rulesSnapshot.targetRMultiple.toFixed(2)}R · SL +${activeDeployment.rulesSnapshot.stopLossAtrBuffer.toFixed(2)} ATR`,
              },
              {
                mod: 'Trade Setup Evaluation',
                ok: dashboardSynced,
                detail: `${activeDeployment.rulesSnapshot.structureTimeframe} · ${activeDeployment.rulesSnapshot.entryConfirmation}`,
              },
              {
                mod: 'Risk Desk & Paper Orders',
                ok: dashboardSynced,
                detail: `EMA ${activeDeployment.rulesSnapshot.emaFastPeriod}/${activeDeployment.rulesSnapshot.emaSlowPeriod} (${activeDeployment.rulesSnapshot.emaEnforcement})`,
              },
              {
                mod: 'Strategy Signals & Surveillance',
                ok: dashboardSynced && paperDeskSynced,
                detail: `${activeDeployment.rulesSnapshot.newsRestriction.replace(/_/g, ' ')} · Cooldown ${activeDeployment.rulesSnapshot.cooldownBarsAfterExit}b`,
              },
            ].map((row) => (
              <div
                key={row.mod}
                className="rounded border border-[#1E293B] bg-[#111827] px-2.5 py-2 space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#F8FAFC]">{row.mod}</span>
                  <span className={row.ok ? 'text-[#00E676]' : 'text-[#FFD700]'}>
                    {row.ok ? 'SYNCED' : 'SYNCING'}
                  </span>
                </div>
                <div className="text-[10px] text-[#94A3B8] truncate">{row.detail}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Complete Frozen Parameter Set */}
        <div className="space-y-2">
          <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
            Complete Active Parameter Configuration (Frozen Snapshot)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {activeParams.map((p) => (
              <div
                key={p.label}
                className="rounded-lg bg-[#090D1A] border border-[#1E293B] px-2.5 py-2 text-[11px]"
              >
                <div className="text-[10px] font-mono uppercase text-[#64748B]">{p.label}</div>
                <div className="font-mono font-semibold text-[#F8FAFC] mt-0.5 break-words">
                  {p.value}
                </div>
              </div>
            ))}
          </div>
        </div>

        {pendingRollbackId && (
          <div className="rounded-xl border border-[#FFD700]/55 bg-[#FFD700]/10 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#FFD700]">
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>Confirm Strategy Rollback</span>
            </div>
            <p className="text-xs text-[#F8FAFC]">
              Rolling back restores the selected historical active configuration to both Paper Desk and Dashboard Trading Intelligence without altering V0 presets or deleting archived records.
            </p>
            <input
              type="text"
              value={rollbackNote}
              onChange={(e) => setRollbackNote(e.target.value)}
              placeholder="Optional rollback reason / audit note..."
              className="w-full h-9 px-3 rounded-lg bg-[#090D1A] border border-[#283548] text-xs text-[#F8FAFC]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const res = rollbackActiveStrategy({
                    targetDeploymentId: pendingRollbackId,
                    note: rollbackNote.trim() || undefined,
                  });
                  if (res.ok) {
                    setPendingRollbackId(null);
                    setRollbackNote('');
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-[#FFD700] hover:bg-[#FACC15] text-[#090D1A] text-xs font-extrabold cursor-pointer"
              >
                Confirm Rollback Now
              </button>
              <button
                type="button"
                onClick={() => setPendingRollbackId(null)}
                className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-xs font-bold text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 3. Initial Project Control Status Summary (V0, Exp 001, Exp 002) */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl border border-[#00E676]/40 bg-[#111827] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-[#F8FAFC]">V0 — Preserved Baseline</span>
            <span className="px-2 py-0.5 rounded border border-[#00E676]/50 bg-[#00E676]/15 text-[10px] font-mono font-bold text-[#00E676]">
              {activeDeployment.strategyId === v0Baseline?.id ? 'ACTIVE CONTROL' : 'PRESERVED'}
            </span>
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            Unmodified control baseline ({v0Baseline?.version ?? 'v1.0'}). Never overwritten by Experiment 001 or Experiment 002.
          </p>
        </div>

        <div className="rounded-xl border border-[#283548] bg-[#111827] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-[#F8FAFC]">Experiment 001</span>
            <span className="px-2 py-0.5 rounded border border-[#334155] bg-[#090D1A] text-[10px] font-mono font-bold text-[#11CDEF]">
              RESEARCH / CONTROL
            </span>
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            {exp001Control?.name ?? 'Experiment 001 – Research Control'} preserved for counterfactual benchmarking without changing V0.
          </p>
        </div>

        <div className="rounded-xl border border-[#FF3366]/45 bg-[#111827] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-[#F8FAFC]">
              Experiment 002 – Regime Selective v1.3
            </span>
            <span className="px-2 py-0.5 rounded border border-[#FF3366]/55 bg-[#FF3366]/15 text-[10px] font-mono font-bold text-[#FF3366]">
              FAILED · BLOCKED
            </span>
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            {exp002Candidate?.promotionAudit?.decisionNote ??
              'Failed 5-stage validation; strictly locked to research only and blocked from promotion or activation.'}
          </p>
        </div>
      </section>

      {/* 4. Explicit Activation Confirmation Modal / Drawer */}
      {pendingActivationStrategy && pendingActivationEligibility && (
        <section className="rounded-xl border border-[#11CDEF]/55 bg-[#090D1A] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#11CDEF]">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                Explicit Activation Confirmation — {pendingActivationStrategy.name} ({pendingActivationStrategy.version})
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingActivationId(null);
                setActivationConfirmChecked(false);
              }}
              className="text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              Close
            </button>
          </div>

          {!pendingActivationEligibility.eligible ? (
            <div className="rounded-lg border border-[#FF3366]/50 bg-[#FF3366]/10 p-3 space-y-1 text-xs text-[#FF3366]">
              <div className="font-bold">Activation Blocked by 5-Stage Promotion Gate:</div>
              <ul className="list-disc pl-4 space-y-0.5 text-[#FCA5A5]">
                {pendingActivationEligibility.blockReasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="space-y-2.5 text-xs">
              {pendingActivationEligibility.warnings.length > 0 && (
                <div className="rounded-lg border border-[#FFD700]/40 bg-[#FFD700]/10 p-2.5 text-[#FFD700]">
                  {pendingActivationEligibility.warnings.join(' ')}
                </div>
              )}
              <p className="text-[#CBD5E1]">
                Confirming activation will snapshot this exact parameter configuration, deploy it to Paper Desk and Dashboard Intelligence, and archive{' '}
                <strong className="text-[#F8FAFC]">
                  {activeDeployment.strategyName} ({activeDeployment.strategyVersion})
                </strong>{' '}
                for one-click rollback.
              </p>
              <input
                type="text"
                value={activationNote}
                onChange={(e) => setActivationNote(e.target.value)}
                placeholder="Optional deployment rationale / approval note..."
                className="w-full h-9 px-3 rounded-lg bg-[#111827] border border-[#283548] text-xs text-[#F8FAFC]"
              />
              <label className="flex items-start gap-2 text-xs text-[#F8FAFC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={activationConfirmChecked}
                  onChange={(e) => setActivationConfirmChecked(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I explicitly confirm switching the active strategy across Paper Desk and Dashboard Intelligence (manual approval only; zero automated live broker orders).
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={!activationConfirmChecked}
                  onClick={() => {
                    const res = activatePromotedStrategy(pendingActivationStrategy.id, {
                      confirmed: activationConfirmChecked,
                      note: activationNote.trim() || undefined,
                    });
                    if (res.ok) {
                      setPendingActivationId(null);
                      setActivationConfirmChecked(false);
                      setActivationNote('');
                    }
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#00E676] hover:bg-[#10B981] disabled:opacity-45 disabled:cursor-not-allowed text-[#090D1A] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Confirm &amp; Deploy Active Strategy</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingActivationId(null);
                    setActivationConfirmChecked(false);
                  }}
                  className="px-3 py-2 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-xs font-bold text-[#CBD5E1] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 5. Experimental, Backtested, Validated & Approved Strategy Registry */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#11CDEF] inline-flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5" />
              <span>EXPERIMENTAL, VALIDATED &amp; APPROVED STRATEGY VERSIONS ({strategies.length})</span>
            </div>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Inspecting or backtesting any candidate changes only the research viewer — active trading control never changes without 5-stage validation + explicit confirmation.
            </p>
          </div>
        </div>

        <div className="space-y-2.5">
          {strategies.map((s) => {
            const row = comparisonRowById.get(s.id);
            const stageMeta = classifyStrategyGovernanceStage({
              strategy: s,
              activeDeployment,
              comparisonRow: row ?? null,
              backtestArchive,
            });
            const promoStatus = resolveEffectivePromotionStatus(s, paperState.enabledStrategyIds);
            const promoMeta = PROMOTION_STATUS_META[promoStatus];
            const elig = checkStrategyActivationEligibility(s.id, true);
            const isInspected = s.id === selectedStrategyId;
            const isActive = activeDeployment.strategyId === s.id;
            const isFailedOrBlocked = promoStatus === 'FAILED' || promoStatus === 'REJECTED';

            return (
              <div
                key={s.id}
                className={`rounded-xl border p-3.5 space-y-2.5 ${
                  isActive
                    ? 'bg-[#090D1A] border-[#00E676]/55'
                    : isFailedOrBlocked
                      ? 'bg-[#090D1A] border-[#FF3366]/40'
                      : 'bg-[#090D1A] border-[#1E293B]'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-2.5">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-sm text-[#F8FAFC]">{s.name}</span>
                      <span className="text-[11px] font-mono font-bold text-[#FFD700]">
                        {s.version}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-mono font-extrabold ${stageBadgeClass(
                          stageMeta.stage
                        )}`}
                      >
                        {stageMeta.label}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${promoMeta.badgeClass}`}
                      >
                        Gate: {promoMeta.label}
                      </span>
                      {isInspected && (
                        <span className="px-2 py-0.5 rounded border border-[#5E72E4]/50 bg-[#5E72E4]/15 text-[10px] font-mono font-bold text-[#93C5FD]">
                          VIEWED IN BUILDER/BACKTEST
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">{s.hypothesis}</p>
                    <div className="text-[11px] font-mono text-[#64748B]">
                      Rules: {s.rules.structureTimeframe} {s.rules.structureMode} · {s.rules.entryConfirmation} · Min {s.rules.minRiskReward.toFixed(2)}R / Target {s.rules.targetRMultiple.toFixed(2)}R · SL +{s.rules.stopLossAtrBuffer.toFixed(2)}× ATR
                    </div>
                    {renderValidationStats(s, row)}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStrategyId(s.id);
                        setActiveTab('BUILDER');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-bold text-[#CBD5E1] inline-flex items-center gap-1 cursor-pointer"
                      title="Inspect in Strategy Builder (isolated — does NOT change Active Strategy)"
                    >
                      <Sliders className="w-3 h-3" />
                      <span>Inspect</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStrategyId(s.id);
                        setActiveTab('BACKTEST');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-bold text-[#11CDEF] inline-flex items-center gap-1 cursor-pointer"
                      title="Select for Backtest (isolated — does NOT change Active Strategy)"
                    >
                      <History className="w-3 h-3" />
                      <span>Select in Backtest</span>
                    </button>

                    {!isActive && !isFailedOrBlocked && promoStatus !== 'PAPER_TRADING' && promoStatus !== 'LIVE_ELIGIBLE' && (
                      <button
                        type="button"
                        onClick={() => {
                          approveStrategyForPaperTrading(
                            s.id,
                            'Manual Paper Desk approval requested from Strategy Manager.'
                          );
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#11CDEF]/15 hover:bg-[#11CDEF]/25 border border-[#11CDEF]/45 text-[11px] font-bold text-[#11CDEF] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Activity className="w-3 h-3" />
                        <span>Approve for Paper</span>
                      </button>
                    )}

                    {!isActive && (
                      <button
                        type="button"
                        disabled={!elig.eligible}
                        onClick={() => {
                          setPendingActivationId(s.id);
                          setActivationConfirmChecked(false);
                          setActivationNote('');
                        }}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer ${
                          elig.eligible
                            ? 'bg-[#00E676] hover:bg-[#10B981] text-[#090D1A]'
                            : 'bg-[#1E293B] border border-[#334155] text-[#64748B] opacity-75 cursor-not-allowed'
                        }`}
                        title={
                          elig.eligible
                            ? 'Open explicit confirmation to activate this strategy'
                            : elig.blockReasons[0] ?? 'Blocked by promotion gate'
                        }
                      >
                        {elig.eligible ? (
                          <ArrowRight className="w-3 h-3" />
                        ) : (
                          <Lock className="w-3 h-3" />
                        )}
                        <span>{elig.eligible ? 'Promote & Activate' : 'Activation Blocked'}</span>
                      </button>
                    )}

                    {!isActive &&
                      !s.isPreset &&
                      s.id !== EXPERIMENT_001_STRATEGY_ID &&
                      promoStatus !== 'REJECTED' && (
                        <button
                          type="button"
                          onClick={() =>
                            rejectCandidateStrategy(s.id, 'Rejected via Strategy Manager review.')
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#FF3366]/35 text-[11px] font-bold text-[#FCA5A5] cursor-pointer"
                        >
                          Reject
                        </button>
                      )}
                  </div>
                </div>

                {!isActive && !elig.eligible && (
                  <div className="rounded-lg bg-[#111827] border border-[#1E293B] px-2.5 py-1.5 text-[11px] text-[#94A3B8] flex items-start gap-2">
                    {isFailedOrBlocked ? (
                      <ShieldAlert className="w-3.5 h-3.5 text-[#FF3366] shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#FFD700] shrink-0 mt-0.5" />
                    )}
                    <span>{elig.blockReasons[0]}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 6. Previous Active Strategy Versions & Rollback Archive */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#FFD700] inline-flex items-center gap-1.5">
            <GitBranch className="w-3.5 h-3.5" />
            <span>PREVIOUS ACTIVE VERSIONS &amp; ROLLBACK LEDGER ({deploymentHistory.length})</span>
          </div>
          <span className="text-[11px] font-mono text-[#94A3B8]">
            Exact frozen configurations preserved for instant rollback
          </span>
        </div>

        {deploymentHistory.length === 0 ? (
          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 text-xs text-[#94A3B8]">
            No prior deployment history recorded yet — V0 Baseline has remained the continuous active control since workspace initialization.
          </div>
        ) : (
          <div className="space-y-2">
            {deploymentHistory.map((entry) => (
              <div
                key={`${entry.deployment.deploymentId}_${entry.supersededAtUtc}`}
                className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-[#F8FAFC]">
                      {entry.deployment.strategyName}
                    </span>
                    <span className="font-mono text-[#FFD700] font-bold">
                      {entry.deployment.strategyVersion}
                    </span>
                    {entry.deployment.isDefaultV0Control && (
                      <span className="px-1.5 py-0.5 rounded bg-[#11CDEF]/15 border border-[#11CDEF]/40 text-[10px] font-mono font-bold text-[#11CDEF]">
                        V0 CONTROL
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-[#94A3B8]">
                    Active {entry.deployment.activatedAtUtc.replace('T', ' ').slice(0, 19)} UTC → Superseded {entry.supersededAtUtc.replace('T', ' ').slice(0, 19)} UTC
                  </div>
                  <div className="text-[11px] text-[#CBD5E1]">{entry.supersededReason}</div>
                  <div className="text-[10px] font-mono text-[#64748B]">
                    Rules snapshot: Min {entry.deployment.rulesSnapshot.minRiskReward.toFixed(2)}R · Target {entry.deployment.rulesSnapshot.targetRMultiple.toFixed(2)}R · SL +{entry.deployment.rulesSnapshot.stopLossAtrBuffer.toFixed(2)} ATR · EMA {entry.deployment.rulesSnapshot.emaFastPeriod}/{entry.deployment.rulesSnapshot.emaSlowPeriod}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setPendingRollbackId(entry.deployment.deploymentId);
                    setRollbackNote(`Manual rollback to preserved ${entry.deployment.strategyName} (${entry.deployment.strategyVersion})`);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#FFD700]/45 text-xs font-bold text-[#FFD700] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore Snapshot</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

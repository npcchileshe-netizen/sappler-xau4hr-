import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardCopy,
  Compass,
  FlaskConical,
  Layers,
  PauseCircle,
  Plus,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import { formatRawPrice, formatUsd } from '../../engine/calculations';
import type {
  ExternalPendingOrder,
  IntelligentTradeOrderPlan,
  OpportunityDetectionMode,
  OrderJournalOutcome,
  PendingOrderType,
} from '../../engine/intelligence/types';

type PanelSubTab = 'PLANS' | 'MECHANICS' | 'MONITOR' | 'JOURNAL';

const MODE_OPTIONS: ReadonlyArray<{
  id: OpportunityDetectionMode;
  label: string;
  hint: string;
}> = [
  { id: 'AGGRESSIVE', label: 'Aggressive', hint: 'Default · Early developing opportunities (same risk cap)' },
  { id: 'BALANCED', label: 'Balanced', hint: 'Stronger HTF/H1 + M15 developing confirmation' },
  { id: 'SELECTIVE', label: 'Selective', hint: 'High-confluence confirmed setups only' },
];

function stageStyles(stage: 'BUY' | 'SELL' | 'WAIT') {
  if (stage === 'BUY') {
    return {
      badge: 'bg-[#00E676]/20 border-[#00E676]/50 text-[#00E676]',
      border: 'border-[#00E676]/40',
      Icon: ArrowUpRight,
    };
  }
  if (stage === 'SELL') {
    return {
      badge: 'bg-[#FF3366]/20 border-[#FF3366]/50 text-[#FF3366]',
      border: 'border-[#FF3366]/40',
      Icon: ArrowDownRight,
    };
  }
  return {
    badge: 'bg-[#FFD700]/20 border-[#FFD700]/50 text-[#FFD700]',
    border: 'border-[#FFD700]/35',
    Icon: PauseCircle,
  };
}

function classificationPill(cls: IntelligentTradeOrderPlan['setupClassification']) {
  switch (cls) {
    case 'CONFIRMED_SETUP':
      return 'bg-[#00E676]/15 border-[#00E676]/45 text-[#00E676]';
    case 'DEVELOPING_SETUP':
      return 'bg-[#11CDEF]/15 border-[#11CDEF]/45 text-[#11CDEF]';
    case 'CONDITIONAL_SETUP':
      return 'bg-[#FFD700]/15 border-[#FFD700]/45 text-[#FFD700]';
    default:
      return 'bg-[#FF3366]/15 border-[#FF3366]/45 text-[#FF3366]';
  }
}

export function IntelligentOrderGeneratorPanel() {
  const {
    xauAnalysisReport,
    instruments,
    selectedSymbol,
    opportunityDetectionMode,
    orderGeneratorPreviewStrategyId,
    externalPendingOrders,
    orderRecommendationJournal,
    setOpportunityDetectionMode,
    setOrderGeneratorPreviewStrategyId,
    upsertExternalPendingOrder,
    removeExternalPendingOrder,
    recordOrderJournalDecision,
    recordOrderJournalOutcome,
    sendOrderPlanToRiskDesk,
    pushToast,
  } = useArgonStore();

  const labStrategies = useStrategyLabStore((s) => s.strategies);
  const [subTab, setSubTab] = useState<PanelSubTab>('PLANS');
  const [expandedQualitySide, setExpandedQualitySide] = useState<'BUY' | 'SELL' | null>(null);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editLotInput, setEditLotInput] = useState('');
  const [editTpInput, setEditTpInput] = useState('');
  const [showAddOrder, setShowAddOrder] = useState(false);
  const [newOrderType, setNewOrderType] = useState<PendingOrderType>('BUY_STOP');
  const [newEntry, setNewEntry] = useState('');
  const [newSl, setNewSl] = useState('');
  const [newTp, setNewTp] = useState('');
  const [newLots, setNewLots] = useState('');

  const instrument =
    instruments.find((i) => i.symbol === (xauAnalysisReport?.symbol ?? selectedSymbol)) ??
    instruments[0];
  const dp = instrument?.decimalPlaces ?? 2;
  const report = xauAnalysisReport?.intelligence?.orderGenerator ?? null;
  const mechanics = xauAnalysisReport?.intelligence?.marketMechanics ?? report?.marketMechanics ?? null;

  const modeStats = useMemo(() => {
    const modes: OpportunityDetectionMode[] = ['AGGRESSIVE', 'BALANCED', 'SELECTIVE'];
    return modes.map((m) => {
      const items = orderRecommendationJournal.filter(
        (e) => !e.isHistoricalLessonSeed && e.opportunityMode === m
      );
      const resolved = items.filter((e) => e.outcome === 'WIN' || e.outcome === 'LOSS' || e.outcome === 'BREAKEVEN');
      const wins = resolved.filter((e) => e.outcome === 'WIN').length;
      const accepted = items.filter((e) => e.userDecision === 'ACCEPTED').length;
      return {
        mode: m,
        total: items.length,
        accepted,
        resolved: resolved.length,
        winRatePct: resolved.length > 0 ? Number(((wins / resolved.length) * 100).toFixed(1)) : null,
      };
    });
  }, [orderRecommendationJournal]);

  if (!report || !mechanics) {
    return (
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-2">
        <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#11CDEF]">
          <Compass className="w-4 h-4" />
          <span>INTELLIGENT TRADE ORDER GENERATOR</span>
        </div>
        <p className="text-xs text-[#94A3B8]">
          Waiting for verified XAU/USD multi-timeframe candles (H4, H1, M15) to run the 7-module analytical pipeline and generate BUY, SELL, or WAIT pending trade plans.
        </p>
      </section>
    );
  }

  const stMeta = stageStyles(report.stage);
  const StageIcon = stMeta.Icon;
  const latestJournalEntry = orderRecommendationJournal.find((e) => !e.isHistoricalLessonSeed);

  const handleCopyTicket = async (plan: IntelligentTradeOrderPlan) => {
    try {
      await navigator.clipboard.writeText(plan.manualMt5OrderTicket);
      pushToast({
        title: 'MT5 Order Ticket Copied',
        message: `${plan.instrument} ${plan.orderTypeLabel} @ ${formatRawPrice(plan.entryPrice, dp)} copied for manual MT5 review.`,
        variant: 'success',
      });
    } catch {
      pushToast({
        title: 'Manual Copy Required',
        message: 'Clipboard unavailable in this browser context; review levels directly in the card.',
        variant: 'info',
      });
    }
  };

  const renderPlanCard = (plan: IntelligentTradeOrderPlan | null, side: 'BUY' | 'SELL') => {
    if (!plan) {
      return (
        <article className="rounded-xl border border-[#283548] bg-[#090D1A] p-4 space-y-2 min-w-0">
          <div className="text-xs font-extrabold uppercase tracking-wider text-[#94A3B8]">
            {side === 'BUY' ? 'STAGE A — BUY PLAN' : 'STAGE B — SELL PLAN'}
          </div>
          <p className="text-xs text-[#FFD700]">
            {report.waitBrief.cannotCalculateLevelsReason ??
              'Insufficient reliable market data to calculate valid pending order levels.'}
          </p>
        </article>
      );
    }

    const isBuy = plan.direction === 'BUY';
    const isExpanded = expandedQualitySide === side;
    const isPrimaryStage = report.stage === side;

    return (
      <article
        className={`rounded-xl border p-4 space-y-3 min-w-0 ${
          isPrimaryStage
            ? isBuy
              ? 'border-[#00E676]/50 bg-[#00E676]/[0.04]'
              : 'border-[#FF3366]/50 bg-[#FF3366]/[0.04]'
            : 'border-[#283548] bg-[#090D1A]'
        }`}
      >
        {/* Top Row: Direction, Pending Order Type, Setup Classification */}
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-mono font-extrabold border ${
                  isBuy
                    ? 'bg-[#00E676]/15 border-[#00E676]/45 text-[#00E676]'
                    : 'bg-[#FF3366]/15 border-[#FF3366]/45 text-[#FF3366]'
                }`}
              >
                {plan.orderTypeLabel}
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${classificationPill(
                  plan.setupClassification
                )}`}
              >
                {plan.setupClassificationLabel}
              </span>
              {report.stage === 'WAIT' && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-[#1E293B] text-[#CBD5E1]">
                  CONDITIONAL PLAN
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#94A3B8]">
              {plan.instrument} · Spot {formatRawPrice(plan.currentMarketPrice, dp)} · Confidence{' '}
              <strong className="text-[#F8FAFC] font-mono">{plan.confidenceScore}%</strong> ({plan.confidenceBand})
            </div>
          </div>

          <div className="text-right font-mono text-[10px] text-[#94A3B8] shrink-0">
            <div>
              Quality:{' '}
              <strong className="text-[#F8FAFC]">
                {plan.satisfiedConditionsCount}/{plan.totalConditionsCount}
              </strong>
            </div>
            <div>Expiry: {plan.proposedExpiryCat}</div>
          </div>
        </div>

        {/* Core Numeric Grid (Entry, SL, TP1/TP2/TP3, Lot Size & Monetary Risk) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-xs tabular-nums">
          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 min-w-0">
            <div className="text-[10px] text-[#64748B] uppercase">Entry ({plan.orderTypeLabel})</div>
            <div className="text-sm font-extrabold text-[#F8FAFC]">
              {formatRawPrice(plan.entryPrice, dp)}
            </div>
            <div className="text-[10px] text-[#94A3B8] truncate">
              Zone {formatRawPrice(plan.entryZoneMin, dp)}–{formatRawPrice(plan.entryZoneMax, dp)}
            </div>
          </div>

          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 min-w-0">
            <div className="text-[10px] text-[#64748B] uppercase">Stop-Loss / Inval.</div>
            <div className="text-sm font-extrabold text-[#FF3366]">
              {formatRawPrice(plan.stopLoss, dp)}
            </div>
            <div className="text-[10px] text-[#94A3B8] truncate">
              Inval. {formatRawPrice(plan.invalidationLevel, dp)}
            </div>
          </div>

          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 min-w-0 col-span-2 sm:col-span-1">
            <div className="text-[10px] text-[#64748B] uppercase">Lot Size &amp; Risk</div>
            <div
              className={`text-sm font-extrabold ${
                plan.isSizingApproved ? 'text-[#00E676]' : 'text-[#FFD700]'
              }`}
            >
              {plan.isSizingApproved ? '' : '~'}
              {plan.lotSizeLots.toFixed(2)} Lots{' '}
              <span className="text-[10px]">{plan.isSizingApproved ? 'APPROVED' : '(UNVERIFIED)'}</span>
            </div>
            <div className="text-[10px] text-[#94A3B8] truncate">
              {plan.accountCurrency} {plan.monetaryRiskUsd.toFixed(2)} ({plan.actualRiskPercent.toFixed(2)}%)
            </div>
          </div>

          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 min-w-0">
            <div className="text-[10px] text-[#64748B] uppercase">TP1 ({plan.rrTp1.toFixed(2)}R)</div>
            <div className="text-xs font-extrabold text-[#00E676]">
              {formatRawPrice(plan.tp1, dp)}
            </div>
            <div className="text-[10px] text-[#94A3B8]">
              +{formatUsd(plan.potentialProfitTp1Usd)}
            </div>
          </div>

          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 min-w-0">
            <div className="text-[10px] text-[#64748B] uppercase">TP2 ({plan.rrTp2.toFixed(2)}R)</div>
            <div className="text-xs font-extrabold text-[#00E676]">
              {formatRawPrice(plan.tp2, dp)}
            </div>
            <div className="text-[10px] text-[#94A3B8]">
              +{formatUsd(plan.potentialProfitTp2Usd)}
            </div>
          </div>

          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 min-w-0">
            <div className="text-[10px] text-[#64748B] uppercase">
              TP3 ({plan.rrTp3 !== null ? `${plan.rrTp3.toFixed(2)}R` : 'N/A'})
            </div>
            <div className="text-xs font-extrabold text-[#11CDEF]">
              {plan.tp3 !== null ? formatRawPrice(plan.tp3, dp) : 'Not Justified'}
            </div>
            <div className="text-[10px] text-[#94A3B8] truncate">
              {plan.potentialProfitTp3Usd !== null
                ? `+${formatUsd(plan.potentialProfitTp3Usd)}`
                : `Min ${plan.configuredMinRr.toFixed(2)}R / Target ${plan.configuredTargetRr.toFixed(2)}R`}
            </div>
          </div>
        </div>

        {/* Order Type & Technical Justification */}
        <div className="space-y-1.5 text-[11px] leading-relaxed text-[#CBD5E1]">
          <div>
            <strong className="text-[#F8FAFC]">Order Type Rationale:</strong> {plan.orderTypeReason}
          </div>
          <div>
            <strong className="text-[#F8FAFC]">Confirmation Required:</strong> {plan.confirmationRequired}
          </div>
          <div>
            <strong className="text-[#F8FAFC]">Invalidation:</strong> {plan.invalidationCondition}
          </div>
        </div>

        {/* 22 Dec 2026 Rules A–E Compliance Strip */}
        <div className="rounded-lg border border-[#1E293B] bg-[#111827]/80 p-2.5 space-y-1.5 text-[11px]">
          <div className="font-mono font-extrabold text-[10px] uppercase tracking-wider text-[#11CDEF]">
            22 Dec 2026 Safeguards (Rules A–E)
          </div>
          <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
            {[
              { label: 'Rule A Breakout', ok: plan.ruleAudit.ruleA.passed },
              { label: 'Rule B Sweep/Reclaim', ok: plan.ruleAudit.ruleB.passed },
              { label: 'Rule C CHoCH Shift', ok: !plan.ruleAudit.ruleC.autoReverseBlocked },
              { label: 'Rule D No Duplicate', ok: plan.ruleAudit.ruleD.passed },
              { label: 'Rule E Tech SL', ok: plan.ruleAudit.ruleE.passed },
            ].map((pill) => (
              <span
                key={pill.label}
                className={`px-1.5 py-0.5 rounded border ${
                  pill.ok
                    ? 'border-[#00E676]/35 bg-[#00E676]/10 text-[#00E676]'
                    : 'border-[#FF3366]/45 bg-[#FF3366]/10 text-[#FCA5A5]'
                }`}
              >
                {pill.ok ? '✓' : '✕'} {pill.label}
              </span>
            ))}
          </div>
          {plan.blockingReasons.length > 0 && (
            <ul className="space-y-0.5 text-[#FDE68A] list-disc list-inside">
              {plan.blockingReasons.slice(0, 3).map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          )}
        </div>

        {/* Broker Spec Unverified Warning */}
        {!plan.isSizingApproved && (
          <div className="rounded-lg border border-[#FFD700]/40 bg-[#FFD700]/10 px-2.5 py-1.5 text-[11px] text-[#FDE68A] flex items-start gap-2">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#FFD700]" />
            <span>{plan.sizingVerificationNote}</span>
          </div>
        )}

        {/* Expandable 11-Item Trade Quality Checklist */}
        <div>
          <button
            type="button"
            onClick={() => setExpandedQualitySide(isExpanded ? null : side)}
            className="text-[11px] font-mono font-bold text-[#11CDEF] hover:underline cursor-pointer"
          >
            {isExpanded ? 'Hide 11-Point Quality Breakdown ▲' : 'Inspect 11-Point Quality & Rules A–E Detail ▼'}
          </button>
          {isExpanded && (
            <div className="mt-2 space-y-1.5 rounded-lg border border-[#1E293B] bg-[#111827] p-2.5 text-[11px]">
              {plan.qualityChecklist.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-2 border-b border-[#1E293B]/60 pb-1 last:border-b-0 last:pb-0">
                  <div className="min-w-0">
                    <span className="font-bold text-[#F8FAFC]">{item.label}:</span>{' '}
                    <span className="text-[#94A3B8]">{item.detail}</span>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded ${
                      item.status === 'SATISFIED'
                        ? 'bg-[#00E676]/15 text-[#00E676]'
                        : item.status === 'PARTIAL'
                          ? 'bg-[#FFD700]/15 text-[#FFD700]'
                          : 'bg-[#FF3366]/15 text-[#FF3366]'
                    }`}
                  >
                    {item.status} ({item.confidenceImpact})
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Manual Actions: Send to Risk Desk + Copy MT5 Ticket (Strictly Non-Autonomous) */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={!plan.isTechnicallyValid}
            onClick={() => sendOrderPlanToRiskDesk(plan)}
            className="flex-1 min-w-[140px] h-9 px-3 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D6] disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>{plan.isBrokerVerified ? 'Send Plan to Risk Desk' : 'Verify Specs in Risk Desk'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleCopyTicket(plan)}
            className="h-9 px-3 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#334155] text-[#CBD5E1] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ClipboardCopy className="w-3.5 h-3.5" />
            <span>Copy MT5 Ticket</span>
          </button>
        </div>
      </article>
    );
  };

  return (
    <section
      id="intelligent-order-generator"
      aria-label="Intelligent Trade Order Generator"
      className={`bg-[#111827] border ${stMeta.border} rounded-xl p-4 sm:p-5 space-y-4 overflow-hidden`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Compass className="w-4 h-4 text-[#11CDEF] shrink-0" />
            <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              INTELLIGENT TRADE ORDER GENERATOR
            </h2>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-mono font-extrabold ${stMeta.badge}`}
            >
              <StageIcon className="w-3.5 h-3.5" />
              <span>STAGE: {report.stage}</span>
            </span>
          </div>
          <div className="text-xs font-bold text-[#F8FAFC]">{report.stageHeadline}</div>
          <p className="text-[11px] text-[#94A3B8] leading-relaxed">{report.stageSubtext}</p>
        </div>

        {/* Data Freshness & Strategy Context */}
        <div className="flex flex-col items-start sm:items-end gap-1.5 text-[10px] font-mono">
          <span
            className={`px-2 py-0.5 rounded border ${
              report.dataFreshness.isReliable
                ? 'border-[#00E676]/40 bg-[#00E676]/10 text-[#00E676]'
                : 'border-[#FF3366]/45 bg-[#FF3366]/10 text-[#FF3366]'
            }`}
          >
            {report.dataFreshness.operationalLabel} · {report.generatedAtCat}
          </span>
          <span
            className={`px-2 py-0.5 rounded border ${
              report.strategyContext.isExperimentalPreview
                ? 'border-[#FFD700]/45 bg-[#FFD700]/10 text-[#FFD700]'
                : 'border-[#11CDEF]/35 bg-[#11CDEF]/10 text-[#CBD5E1]'
            }`}
          >
            {report.strategyContext.isExperimentalPreview ? 'PREVIEW (ISOLATED): ' : 'PROD STRATEGY: '}
            {report.strategyContext.strategyName} ({report.strategyContext.strategyVersion}) · Min{' '}
            {report.strategyContext.minRiskReward.toFixed(2)}R / Target{' '}
            {report.strategyContext.targetRMultiple.toFixed(2)}R
          </span>
        </div>
      </div>

      {/* Controls Bar: Opportunity Detection Mode + Isolated Strategy Preview Selector */}
      <div className="rounded-xl border border-[#1E293B] bg-[#090D1A] p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#11CDEF]" />
            <span>Opportunity Detection Mode (Risk Cap Unchanged)</span>
          </div>
          <div className="inline-flex flex-wrap rounded-lg bg-[#111827] p-0.5 border border-[#283548]">
            {MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                title={opt.hint}
                onClick={() => setOpportunityDetectionMode(opt.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                  opportunityDetectionMode === opt.id
                    ? opt.id === 'AGGRESSIVE'
                      ? 'bg-[#F97316] text-[#090D1A]'
                      : opt.id === 'BALANCED'
                        ? 'bg-[#11CDEF] text-[#090D1A]'
                        : 'bg-[#00E676] text-[#090D1A]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <label className="flex items-center gap-1.5 text-[11px] text-[#94A3B8]">
            <FlaskConical className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
            <span className="font-semibold">Strategy Source:</span>
            <select
              value={orderGeneratorPreviewStrategyId ?? ''}
              onChange={(e) => setOrderGeneratorPreviewStrategyId(e.target.value || null)}
              className="h-8 max-w-[240px] px-2 rounded-lg bg-[#111827] border border-[#283548] text-[11px] font-mono text-[#F8FAFC]"
            >
              <option value="">Active Production Control (Default)</option>
              {labStrategies.map((st) => (
                <option key={st.id} value={st.id}>
                  Preview Draft: {st.name} ({st.version})
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Rule C Reassessment Alert Banner (whenever Failed Breakout & Reclaim detected) */}
      {mechanics.failedBreakoutReclaimDetected && (
        <div className="rounded-xl border border-[#FFD700]/50 bg-[#FFD700]/10 px-3.5 py-2.5 text-xs text-[#FDE68A] flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#FFD700]" />
          <div className="min-w-0">
            <div className="font-mono font-extrabold text-[11px] uppercase">
              Failed Breakout / Liquidity Sweep Reclaim Detected (Rule B &amp; Rule C)
            </div>
            <p className="mt-0.5 text-[#FEF3C7]">{mechanics.reassessmentSummary}</p>
          </div>
        </div>
      )}

      {/* Active Confirmed External Pending Order Quick Alert Strip (e.g., BUY STOP @ 3630) */}
      {report.externalPendingEvaluations.length > 0 && (
        <div className="space-y-1.5">
          {report.externalPendingEvaluations.map((ev) => (
            <div
              key={ev.order.id}
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                ev.thesisStatus === 'INVALIDATED'
                  ? 'border-[#FF3366]/55 bg-[#FF3366]/12 text-[#FCA5A5]'
                  : ev.thesisStatus === 'DEGRADED' || ev.thesisStatus === 'CAUTION_RESISTANCE'
                    ? 'border-[#FFD700]/45 bg-[#FFD700]/10 text-[#FDE68A]'
                    : 'border-[#11CDEF]/40 bg-[#11CDEF]/10 text-[#CBD5E1]'
              }`}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="font-mono font-extrabold text-[11px]">
                  ACTIVE MT5 MONITOR · {ev.order.symbol} {ev.order.orderType.replace('_', ' ')} @{' '}
                  {formatRawPrice(ev.order.entryPrice, dp)} (SL {formatRawPrice(ev.order.stopLoss, dp)} · TP{' '}
                  {ev.order.takeProfit !== null ? formatRawPrice(ev.order.takeProfit, dp) : 'Unconfirmed'} · Lots{' '}
                  {ev.order.lotSize !== null && ev.order.lotSizeVerified
                    ? `${ev.order.lotSize.toFixed(2)}L`
                    : 'Verify in MT5'}
                  ) · Thesis: {ev.thesisStatus}
                </div>
                <div className="text-[11px]">{ev.alertMessage}</div>
              </div>
              <button
                type="button"
                onClick={() => setSubTab('MONITOR')}
                className="px-2.5 py-1 rounded-lg bg-[#090D1A]/80 border border-[#283548] text-[11px] font-bold text-[#F8FAFC] hover:border-[#11CDEF] shrink-0 cursor-pointer"
              >
                Inspect Monitor →
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#1E293B] pb-2">
        {(
          [
            { id: 'PLANS', label: `Trade Plans (${report.stage})`, Icon: Layers },
            { id: 'MECHANICS', label: '5 Mechanics Qs (H4/H1/M15)', Icon: Activity },
            {
              id: 'MONITOR',
              label: `Pending Orders & Alerts (${report.externalPendingEvaluations.length})`,
              Icon: Bell,
            },
            {
              id: 'JOURNAL',
              label: `Journal & 22 Dec Lesson (${orderRecommendationJournal.length})`,
              Icon: BookOpen,
            },
          ] as const
        ).map((tab) => {
          const TabIcon = tab.Icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                subTab === tab.id
                  ? 'bg-[#5E72E4] text-white'
                  : 'bg-[#090D1A] text-[#94A3B8] border border-[#1E293B] hover:text-[#F8FAFC]'
              }`}
            >
              <TabIcon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: TRADE PLANS (STAGE A BUY, STAGE B SELL, STAGE C WAIT) */}
      {subTab === 'PLANS' && (
        <div className="space-y-3">
          {report.stage === 'WAIT' && (
            <div className="rounded-xl border border-[#FFD700]/40 bg-[#FFD700]/10 p-3 space-y-1.5 text-xs">
              <div className="font-mono font-extrabold text-[#FFD700]">
                {report.waitBrief.bannerText}
              </div>
              <div className="text-[#CBD5E1]">{report.waitBrief.whyWait}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 text-[11px] font-mono">
                <div className="rounded-lg bg-[#090D1A]/80 border border-[#00E676]/25 p-2 text-[#A7F3D0]">
                  <strong>BUY Activation:</strong> {report.waitBrief.buyActivationSummary}
                </div>
                <div className="rounded-lg bg-[#090D1A]/80 border border-[#FF3366]/25 p-2 text-[#FCA5A5]">
                  <strong>SELL Activation:</strong> {report.waitBrief.sellActivationSummary}
                </div>
              </div>
            </div>
          )}

          {/* Side-by-Side BUY & SELL Trade Plan Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {renderPlanCard(report.buyPlan, 'BUY')}
            {renderPlanCard(report.sellPlan, 'SELL')}
          </div>

          {/* Combined Risk & User Review Row */}
          <div className="rounded-xl border border-[#1E293B] bg-[#090D1A] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px]">
            <div className="space-y-0.5 text-[#CBD5E1] min-w-0">
              <div className="font-mono font-bold text-[#F8FAFC]">
                Combined Risk (Rule D): {report.combinedRiskSummary.summary}
              </div>
              <div className="text-[#94A3B8]">{report.nonAutonomousNotice}</div>
            </div>
            {latestJournalEntry && (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[10px] font-mono text-[#64748B]">Log Decision:</span>
                <button
                  type="button"
                  onClick={() => recordOrderJournalDecision(latestJournalEntry.id, 'ACCEPTED')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer ${
                    latestJournalEntry.userDecision === 'ACCEPTED'
                      ? 'bg-[#00E676]/20 border-[#00E676]/50 text-[#00E676]'
                      : 'bg-[#111827] border-[#283548] text-[#CBD5E1] hover:border-[#00E676]'
                  }`}
                >
                  Accept Plan
                </button>
                <button
                  type="button"
                  onClick={() => recordOrderJournalDecision(latestJournalEntry.id, 'REJECTED')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer ${
                    latestJournalEntry.userDecision === 'REJECTED'
                      ? 'bg-[#FF3366]/20 border-[#FF3366]/50 text-[#FF3366]'
                      : 'bg-[#111827] border-[#283548] text-[#CBD5E1] hover:border-[#FF3366]'
                  }`}
                >
                  Reject Plan
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: 5 MANDATORY MARKET-MECHANICS QUESTIONS (H4, H1, M15) */}
      {subTab === 'MECHANICS' && (
        <div className="space-y-3">
          <div className="text-xs text-[#94A3B8]">
            Mandatory five-question market-mechanics audit evaluated independently from closed candles on{' '}
            <strong className="text-[#F8FAFC]">H4</strong>, <strong className="text-[#F8FAFC]">H1</strong>, and{' '}
            <strong className="text-[#F8FAFC]">M15</strong>.
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {(['H4', 'H1', 'M15'] as const).map((tf) => {
              const f = mechanics.frames[tf];
              return (
                <div
                  key={tf}
                  className="rounded-xl border border-[#283548] bg-[#090D1A] p-3.5 space-y-2.5 text-xs min-w-0"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[#1E293B] pb-2">
                    <span className="font-mono font-extrabold text-[#11CDEF]">{tf} MECHANICS</span>
                    <span className="text-[10px] font-mono text-[#94A3B8]">
                      {f.dataAvailable ? `${f.closedBarCount} closed bars` : 'Unavailable'}
                    </span>
                  </div>

                  <div className="space-y-2 text-[11px] leading-relaxed">
                    <div>
                      <div className="font-mono text-[10px] uppercase text-[#64748B]">
                        1. Expanding / Pullback / Consolidating?
                      </div>
                      <div className="font-bold text-[#F8FAFC]">{f.priceState.replace(/_/g, ' ')}</div>
                      <div className="text-[#94A3B8]">{f.priceStateAnswer}</div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase text-[#64748B]">
                        2. Who Is In Control?
                      </div>
                      <div
                        className={`font-bold ${
                          f.control === 'BUYERS'
                            ? 'text-[#00E676]'
                            : f.control === 'SELLERS'
                              ? 'text-[#FF3366]'
                              : 'text-[#FFD700]'
                        }`}
                      >
                        {f.control}
                      </div>
                      <div className="text-[#94A3B8]">{f.controlAnswer}</div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase text-[#64748B]">
                        3. Obvious Highs &amp; Lows (EQH / EQL)
                      </div>
                      <div className="text-[#CBD5E1] font-mono">{f.obviousLevelsAnswer}</div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase text-[#64748B]">
                        4. Likely Liquidity Draw Target
                      </div>
                      <div className="font-bold text-[#11CDEF]">{f.likelyDrawLabel}</div>
                      <div className="text-[#94A3B8]">{f.likelyDrawAnswer}</div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase text-[#64748B]">
                        5. Continuing or Preparing to Shift?
                      </div>
                      <div className="font-bold text-[#FFD700]">
                        {f.continuationOrShift.replace(/_/g, ' ')}
                      </div>
                      <div className="text-[#94A3B8]">{f.continuationOrShiftAnswer}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Measured Closed-Bar Breakout & Sweep Telemetry */}
          <div className="rounded-xl border border-[#1E293B] bg-[#090D1A] p-3.5 space-y-2 text-xs">
            <div className="font-mono font-extrabold text-[10px] uppercase tracking-wider text-[#11CDEF]">
              Live Closed-Bar Breakout &amp; Sweep Telemetry ({mechanics.telemetry.evaluatedTimeframe} ·{' '}
              {mechanics.telemetry.evaluatedBarsCount} Bars)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
              <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2">
                <div className="text-[10px] text-[#64748B]">Breakout Attempts</div>
                <div className="text-sm font-extrabold text-[#F8FAFC]">
                  {mechanics.telemetry.totalBreakoutAttempts}
                </div>
              </div>
              <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2">
                <div className="text-[10px] text-[#64748B]">False Breakout Freq.</div>
                <div className="text-sm font-extrabold text-[#FF3366]">
                  {mechanics.telemetry.falseBreakoutFrequencyPct !== null
                    ? `${mechanics.telemetry.falseBreakoutFrequencyPct}%`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2">
                <div className="text-[10px] text-[#64748B]">Liquidity Sweep Freq.</div>
                <div className="text-sm font-extrabold text-[#FFD700]">
                  {mechanics.telemetry.liquiditySweepFrequencyPct !== null
                    ? `${mechanics.telemetry.liquiditySweepFrequencyPct}%`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2">
                <div className="text-[10px] text-[#64748B]">Successful Retest Rate</div>
                <div className="text-sm font-extrabold text-[#00E676]">
                  {mechanics.telemetry.successfulRetestRatePct !== null
                    ? `${mechanics.telemetry.successfulRetestRatePct}%`
                    : '—'}
                </div>
              </div>
            </div>
            <p className="text-[11px] text-[#94A3B8]">{mechanics.telemetry.stopLossEffectivenessNote}</p>
          </div>
        </div>
      )}

      {/* TAB 3: CONFIRMED PENDING ORDERS MONITOR & 8 MONITORING TRIGGERS */}
      {subTab === 'MONITOR' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold text-[#F8FAFC]">
                User-Confirmed External MT5 Pending Orders (Read-Only Monitor)
              </div>
              <div className="text-[11px] text-[#94A3B8]">
                SAPPLER monitors price approach, H1/M15 structure, resistance zones, thesis invalidation, and news risk — and suppresses duplicates without ever silently modifying or cancelling your MT5 orders.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowAddOrder((v) => !v)}
              className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#334155] text-xs font-bold text-[#F8FAFC] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Track MT5 Pending Order</span>
            </button>
          </div>

          {showAddOrder && (
            <div className="rounded-xl border border-[#283548] bg-[#090D1A] p-3 grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
              <select
                value={newOrderType}
                onChange={(e) => setNewOrderType(e.target.value as PendingOrderType)}
                className="h-9 px-2 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC] font-mono"
              >
                <option value="BUY_STOP">BUY STOP</option>
                <option value="BUY_LIMIT">BUY LIMIT</option>
                <option value="SELL_STOP">SELL STOP</option>
                <option value="SELL_LIMIT">SELL LIMIT</option>
              </select>
              <input
                type="number"
                step="0.01"
                placeholder="Entry"
                value={newEntry}
                onChange={(e) => setNewEntry(e.target.value)}
                className="h-9 px-2 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC] font-mono"
              />
              <input
                type="number"
                step="0.01"
                placeholder="Stop Loss"
                value={newSl}
                onChange={(e) => setNewSl(e.target.value)}
                className="h-9 px-2 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC] font-mono"
              />
              <input
                type="number"
                step="0.01"
                placeholder="TP (Optional)"
                value={newTp}
                onChange={(e) => setNewTp(e.target.value)}
                className="h-9 px-2 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC] font-mono"
              />
              <input
                type="number"
                step="0.01"
                placeholder="MT5 Lots (Optional)"
                value={newLots}
                onChange={(e) => setNewLots(e.target.value)}
                className="h-9 px-2 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC] font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  const eNum = Number(newEntry);
                  const sNum = Number(newSl);
                  if (!Number.isFinite(eNum) || !Number.isFinite(sNum) || eNum <= 0 || sNum <= 0) return;
                  const tpNum = Number(newTp);
                  const lNum = Number(newLots);
                  const order: ExternalPendingOrder = {
                    id: `ext_manual_${Date.now()}`,
                    symbol: report.symbol,
                    orderType: newOrderType,
                    entryPrice: eNum,
                    stopLoss: sNum,
                    takeProfit: Number.isFinite(tpNum) && tpNum > 0 ? tpNum : null,
                    takeProfitStatus: Number.isFinite(tpNum) && tpNum > 0 ? 'CONFIRMED' : 'UNCONFIRMED',
                    lotSize: Number.isFinite(lNum) && lNum > 0 ? lNum : null,
                    lotSizeVerified: Number.isFinite(lNum) && lNum > 0,
                    resistanceBandMin: Math.min(eNum, sNum),
                    resistanceBandMax: Math.max(eNum, sNum),
                    source: 'MANUAL_ENTRY',
                    createdAtUtc: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
                    notes: 'User-confirmed external MT5 pending order.',
                    active: true,
                  };
                  upsertExternalPendingOrder(order);
                  setShowAddOrder(false);
                  setNewEntry('');
                  setNewSl('');
                  setNewTp('');
                  setNewLots('');
                }}
                className="h-9 px-3 rounded-lg bg-[#00E676] text-[#090D1A] font-extrabold cursor-pointer"
              >
                Save Order
              </button>
            </div>
          )}

          <div className="space-y-3">
            {report.externalPendingEvaluations.map((ev) => {
              const isEditing = editingOrderId === ev.order.id;
              return (
                <div
                  key={ev.order.id}
                  className="rounded-xl border border-[#283548] bg-[#090D1A] p-4 space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <span className="px-2 py-0.5 rounded bg-[#00E676]/15 border border-[#00E676]/45 text-[#00E676] font-extrabold">
                        {ev.order.orderType.replace('_', ' ')}
                      </span>
                      <strong className="text-[#F8FAFC]">{ev.order.symbol}</strong>
                      <span>
                        Entry <strong>{formatRawPrice(ev.order.entryPrice, dp)}</strong> · SL{' '}
                        <strong className="text-[#FF3366]">{formatRawPrice(ev.order.stopLoss, dp)}</strong> · TP{' '}
                        <strong>
                          {ev.order.takeProfit !== null
                            ? formatRawPrice(ev.order.takeProfit, dp)
                            : 'Not Confirmed'}
                        </strong>
                      </span>
                      <span className="px-1.5 py-0.5 rounded border border-[#11CDEF]/40 bg-[#11CDEF]/10 text-[#11CDEF] text-[10px]">
                        DUPLICATE SUPPRESSED
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) {
                            setEditingOrderId(null);
                          } else {
                            setEditingOrderId(ev.order.id);
                            setEditLotInput(ev.order.lotSize !== null ? String(ev.order.lotSize) : '');
                            setEditTpInput(ev.order.takeProfit !== null ? String(ev.order.takeProfit) : '');
                          }
                        }}
                        className="px-2.5 py-1 rounded bg-[#1E293B] text-[#CBD5E1] hover:text-white text-[11px] font-bold cursor-pointer"
                      >
                        {isEditing ? 'Cancel' : 'Verify MT5 Lot / TP'}
                      </button>
                      <button
                        type="button"
                        title="Remove from monitor (does not affect MT5)"
                        onClick={() => removeExternalPendingOrder(ev.order.id)}
                        className="p-1.5 rounded bg-[#111827] border border-[#283548] text-[#94A3B8] hover:text-[#FF3366] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isEditing && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Verified MT5 Lots (e.g. 0.01)"
                        value={editLotInput}
                        onChange={(e) => setEditLotInput(e.target.value)}
                        className="h-8 w-44 px-2 rounded bg-[#111827] border border-[#283548] text-[#F8FAFC] font-mono text-xs"
                      />
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Confirmed TP (optional)"
                        value={editTpInput}
                        onChange={(e) => setEditTpInput(e.target.value)}
                        className="h-8 w-44 px-2 rounded bg-[#111827] border border-[#283548] text-[#F8FAFC] font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const lNum = Number(editLotInput);
                          const tNum = Number(editTpInput);
                          upsertExternalPendingOrder({
                            ...ev.order,
                            lotSize: Number.isFinite(lNum) && lNum > 0 ? lNum : null,
                            lotSizeVerified: Number.isFinite(lNum) && lNum > 0,
                            takeProfit: Number.isFinite(tNum) && tNum > 0 ? tNum : null,
                            takeProfitStatus: Number.isFinite(tNum) && tNum > 0 ? 'CONFIRMED' : 'UNCONFIRMED',
                          });
                          setEditingOrderId(null);
                        }}
                        className="h-8 px-3 rounded bg-[#00E676] text-[#090D1A] font-extrabold text-xs cursor-pointer"
                      >
                        Save Verified MT5 Details
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] text-[#CBD5E1]">
                    <div><strong>Proximity:</strong> {ev.proximityLabel}</div>
                    <div><strong>Breakout Strength:</strong> {ev.breakoutStrengthLabel.replace(/_/g, ' ')}</div>
                    <div><strong>Structure:</strong> {ev.h1StructureStatus} | {ev.m15StructureStatus}</div>
                    <div><strong>Resistance Band:</strong> {ev.resistanceZoneStatus}</div>
                    <div><strong>News Risk:</strong> {ev.newsRiskSummary}</div>
                    <div><strong>MT5 Volume:</strong> {ev.lotVerificationNotice}</div>
                  </div>
                  <div className="text-[11px] text-[#FDE68A] font-semibold">{ev.alertMessage}</div>
                  <div className="text-[10px] text-[#64748B]">{ev.executionControlNotice}</div>
                </div>
              );
            })}
            {externalPendingOrders.length === 0 && (
              <p className="text-xs text-[#94A3B8]">No external MT5 pending orders currently tracked.</p>
            )}
          </div>

          {/* 8 Live Monitoring Alert Triggers */}
          <div className="space-y-2">
            <div className="font-mono font-extrabold text-[10px] uppercase tracking-wider text-[#11CDEF]">
              Live Setup Monitoring Conditions (8 Active Watchpoints)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              {report.monitoringTriggers.map((trig) => (
                <div
                  key={trig.id}
                  className={`rounded-lg border p-2.5 ${
                    trig.active
                      ? trig.severity === 'CRITICAL'
                        ? 'border-[#FF3366]/45 bg-[#FF3366]/10 text-[#FCA5A5]'
                        : trig.severity === 'WARNING'
                          ? 'border-[#FFD700]/45 bg-[#FFD700]/10 text-[#FDE68A]'
                          : 'border-[#00E676]/40 bg-[#00E676]/10 text-[#A7F3D0]'
                      : 'border-[#1E293B] bg-[#090D1A] text-[#94A3B8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-mono font-bold text-[10px] uppercase">
                    <span>{trig.label}</span>
                    <span>{trig.active ? 'TRIGGERED' : 'WATCHING'}</span>
                  </div>
                  <div className="mt-0.5 text-[#CBD5E1]">{trig.detail}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: RECOMMENDATION JOURNAL & 22 DEC 2026 LESSON */}
      {subTab === 'JOURNAL' && (
        <div className="space-y-4">
          {/* 22 Dec 2026 Documented Lesson Card */}
          <div className="rounded-xl border border-[#FF3366]/35 bg-[#FF3366]/[0.06] p-3.5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono font-extrabold text-[#FF3366]">
                RECORDED LESSON · {mechanics.telemetry.lessonReferenceEvent.label}
              </div>
              <span className="px-2 py-0.5 rounded bg-[#FF3366]/20 text-[#FCA5A5] font-mono text-[10px] font-bold">
                COMBINED LOSS: -$42 (2 × 0.01 SELL STOP @ 3572 / SL 3593)
              </span>
            </div>
            <p className="text-[11px] text-[#CBD5E1]">{mechanics.telemetry.lessonReferenceEvent.summary}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 text-[11px] font-mono text-[#94A3B8]">
              {mechanics.telemetry.lessonReferenceEvent.keySequence.map((step) => (
                <div key={step} className="rounded bg-[#090D1A]/80 border border-[#1E293B] px-2 py-1">
                  {step}
                </div>
              ))}
            </div>
          </div>

          {/* Per-Mode Performance Comparison (Aggressive vs Balanced vs Selective) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono text-xs">
            {modeStats.map((st) => (
              <div key={st.mode} className="rounded-lg border border-[#1E293B] bg-[#090D1A] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">{st.mode} MODE JOURNAL</div>
                <div className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
                  {st.total} Logged · {st.accepted} Accepted
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Resolved: {st.resolved} · Win Rate:{' '}
                  {st.winRatePct !== null ? `${st.winRatePct}%` : 'Pending outcomes'}
                </div>
              </div>
            ))}
          </div>

          {/* Journal Entries Ledger */}
          <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
            {orderRecommendationJournal.slice(0, 20).map((entry) => (
              <div
                key={entry.id}
                className={`rounded-lg border p-3 text-[11px] space-y-1.5 ${
                  entry.isHistoricalLessonSeed
                    ? 'border-[#FF3366]/35 bg-[#111827]'
                    : 'border-[#1E293B] bg-[#090D1A]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-extrabold text-[#F8FAFC]">
                      {entry.stage} · {entry.orderType.replace(/_/g, ' ')}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#1E293B] text-[#11CDEF] text-[10px]">
                      {entry.opportunityMode}
                    </span>
                    <span className="text-[#94A3B8]">{entry.recordedAtCat}</span>
                    {entry.isHistoricalLessonSeed && (
                      <span className="px-1.5 py-0.5 rounded bg-[#FF3366]/20 text-[#FCA5A5] text-[10px] font-bold">
                        22 DEC LESSON SEED
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#94A3B8]">Conf {entry.confidenceScore}%</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        entry.userDecision === 'ACCEPTED'
                          ? 'bg-[#00E676]/15 text-[#00E676]'
                          : entry.userDecision === 'REJECTED'
                            ? 'bg-[#FF3366]/15 text-[#FF3366]'
                            : 'bg-[#FFD700]/15 text-[#FFD700]'
                      }`}
                    >
                      {entry.userDecision}
                    </span>
                  </div>
                </div>

                <div className="font-mono text-[#CBD5E1]">
                  Entry {entry.entryPrice !== null ? entry.entryPrice.toFixed(2) : '—'} · SL{' '}
                  {entry.stopLoss !== null ? entry.stopLoss.toFixed(2) : '—'} · TP1{' '}
                  {entry.tp1 !== null ? entry.tp1.toFixed(2) : '—'} · Lots{' '}
                  {entry.lotSizeLots !== null ? entry.lotSizeLots.toFixed(2) : '—'} · Risk{' '}
                  {entry.monetaryRiskUsd !== null ? formatUsd(entry.monetaryRiskUsd) : '—'} · Strategy{' '}
                  {entry.strategyName} ({entry.strategyVersion})
                </div>

                {entry.whatChangedFromPrevious && (
                  <div className="text-[#11CDEF]">
                    <strong>What Changed:</strong> {entry.whatChangedFromPrevious}
                  </div>
                )}

                <div className="text-[#94A3B8]">{entry.technicalJustification}</div>

                {!entry.isHistoricalLessonSeed && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => recordOrderJournalDecision(entry.id, 'ACCEPTED')}
                      className="px-2 py-0.5 rounded bg-[#00E676]/15 text-[#00E676] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3" /> Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => recordOrderJournalDecision(entry.id, 'REJECTED')}
                      className="px-2 py-0.5 rounded bg-[#FF3366]/15 text-[#FF3366] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="w-3 h-3" /> Reject
                    </button>
                    <select
                      value={entry.outcome}
                      onChange={(e) =>
                        recordOrderJournalOutcome(entry.id, e.target.value as OrderJournalOutcome)
                      }
                      className="h-6 px-1.5 rounded bg-[#111827] border border-[#283548] text-[10px] font-mono text-[#CBD5E1]"
                    >
                      <option value="UNRESOLVED">Outcome: Unresolved</option>
                      <option value="WIN">Outcome: WIN</option>
                      <option value="LOSS">Outcome: LOSS</option>
                      <option value="BREAKEVEN">Outcome: BREAKEVEN</option>
                      <option value="INVALIDATED">Outcome: INVALIDATED</option>
                      <option value="EXPIRED">Outcome: EXPIRED</option>
                      <option value="NOT_TAKEN">Outcome: NOT TAKEN</option>
                    </select>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#94A3B8]">
            <ShieldCheck className="w-4 h-4 text-[#00E676] shrink-0" />
            <span>
              Historical outcomes must be validated in Strategy Lab over a meaningful unseen sample (&gt;= 30 OOS trades) before changing production strategy rules.
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

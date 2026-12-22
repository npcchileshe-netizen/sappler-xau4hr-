import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BellPlus,
  Calculator,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  PauseCircle,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';
import { formatRawPrice, formatUsd } from '../../engine/calculations';
import { buildPart6TradingScenarios } from '../../engine/intelligence/tradingScenariosEngine';
import type {
  AiMarketCommentaryResponse,
  BreakoutRetestClassification,
  EntryEligibilityStatus,
  Part6DirectionalScenario,
  Part6TradingScenariosReport,
  ScenarioLifecycleStatus,
} from '../../engine/intelligence/types';
import { TIMEFRAME_SPECS } from '../../types/argon';
import { ensureArray } from '../../utils/safeData';

interface TradingScenariosPanelProps {
  /** Optional narrative context when rendered inside UnifiedIntelligencePanel */
  part6Narratives?: AiMarketCommentaryResponse['part6Narratives'] | null;
  /** Compact toggle defaults when displayed on Dashboard vs Analytics */
  defaultExpandedDetails?: boolean;
}

function statusPillMeta(status: ScenarioLifecycleStatus): {
  label: string;
  cls: string;
} {
  switch (status) {
    case 'CONFIRMED':
      return {
        label: 'CONFIRMED',
        cls: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45',
      };
    case 'DEVELOPING':
      return {
        label: 'DEVELOPING',
        cls: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45',
      };
    case 'INVALIDATED':
      return {
        label: 'INVALIDATED',
        cls: 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45',
      };
    case 'WAITING':
    default:
      return {
        label: 'WAITING',
        cls: 'bg-[#64748B]/20 text-[#CBD5E1] border-[#475569]',
      };
  }
}

function breakoutBadgeClass(cls: BreakoutRetestClassification): string {
  switch (cls) {
    case 'CONFIRMED_BREAKOUT':
    case 'SUCCESSFUL_RETEST':
      return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40';
    case 'LIQUIDITY_SWEEP':
    case 'POTENTIAL_BREAKOUT':
      return 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40';
    case 'FALSE_BREAKOUT':
    case 'FAILED_RETEST':
      return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40';
    default:
      return 'bg-[#1E293B] text-[#94A3B8] border-[#334155]';
  }
}

function criterionBadge(status: 'MET' | 'PENDING' | 'FAILED' | 'UNAVAILABLE') {
  switch (status) {
    case 'MET':
      return { label: 'MET', cls: 'text-[#00E676]', Icon: CheckCircle2 };
    case 'FAILED':
      return { label: 'FAILED', cls: 'text-[#FF3366]', Icon: XCircle };
    case 'UNAVAILABLE':
      return { label: 'UNAVAILABLE', cls: 'text-[#64748B]', Icon: AlertTriangle };
    default:
      return { label: 'PENDING', cls: 'text-[#FFD700]', Icon: Clock };
  }
}

function eligibilityBadgeMeta(status: EntryEligibilityStatus): {
  label: string;
  cls: string;
} {
  switch (status) {
    case 'PRICE_INSIDE_ENTRY_ZONE':
      return {
        label: 'INSIDE ENTRY ZONE',
        cls: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45',
      };
    case 'ENTRY_ZONE_NOT_REACHED':
      return {
        label: 'ENTRY ZONE NOT REACHED',
        cls: 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/45',
      };
    case 'ENTRY_ZONE_PASSED':
      return {
        label: 'ENTRY ZONE PASSED',
        cls: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45',
      };
    case 'RETEST_REQUIRED':
      return {
        label: 'RETEST REQUIRED',
        cls: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45',
      };
    default:
      return {
        label: 'SETUP INVALIDATED',
        cls: 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45',
      };
  }
}

function renderDirectionalCard(params: {
  scenario: Part6DirectionalScenario;
  dp: number;
  narrativeText?: string;
  expanded: boolean;
  onToggleExpand: () => void;
  onSendToRiskDesk: () => void;
  onAddSurveillance: () => void;
}) {
  const {
    scenario: sc,
    dp,
    narrativeText,
    expanded,
    onToggleExpand,
    onSendToRiskDesk,
    onAddSurveillance,
  } = params;
  const isBuy = sc.direction === 'BUY';
  const statusMeta = statusPillMeta(sc.status);
  const eligMeta = eligibilityBadgeMeta(sc.entryEligibility.status);
  const HeaderIcon = isBuy ? TrendingUp : TrendingDown;
  const pos = sc.positionCalculation;

  return (
    <article
      className={`rounded-xl border bg-[#090D1A] p-4 space-y-3 flex flex-col justify-between ${
        sc.status === 'CONFIRMED'
          ? isBuy
            ? 'border-[#00E676]/55'
            : 'border-[#FF3366]/55'
          : 'border-[#1E293B]'
      }`}
    >
      <div className="space-y-3">
        {/* Top Row: Scenario Title + Status + Entry Eligibility + Countertrend */}
        <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <HeaderIcon
                className={`w-4 h-4 shrink-0 ${isBuy ? 'text-[#00E676]' : 'text-[#FF3366]'}`}
              />
              <h3
                className={`text-xs sm:text-sm font-extrabold uppercase tracking-wider ${
                  isBuy ? 'text-[#00E676]' : 'text-[#FF3366]'
                }`}
              >
                {sc.title}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono">
              <span className="text-[#94A3B8]">
                Bias:{' '}
                <strong className={isBuy ? 'text-[#00E676]' : 'text-[#FF3366]'}>
                  {sc.directionalBias}
                </strong>
              </span>
              <span className="text-[#475569]">·</span>
              <span className="text-[#94A3B8]">
                Criteria: <strong className="text-[#F8FAFC]">{sc.criteriaMetCount}/8</strong>
              </span>
              <span className="text-[#475569]">·</span>
              <span className="text-[#94A3B8]">
                Confidence:{' '}
                <strong
                  className={
                    sc.confidence === 'HIGH'
                      ? 'text-[#00E676]'
                      : sc.confidence === 'MODERATE'
                        ? 'text-[#11CDEF]'
                        : sc.confidence === 'BLOCKED'
                          ? 'text-[#FF3366]'
                          : 'text-[#FFD700]'
                  }
                >
                  {sc.confidence}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {sc.isCountertrend && (
              <span className="px-2 py-0.5 rounded border border-[#FFD700]/45 bg-[#FFD700]/12 text-[#FFD700] text-[10px] font-mono font-extrabold">
                COUNTERTREND SETUP
              </span>
            )}
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-extrabold ${eligMeta.cls}`}
            >
              {eligMeta.label}
            </span>
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-extrabold ${statusMeta.cls}`}
            >
              {statusMeta.label}
            </span>
          </div>
        </div>

        {/* SL / Invalidation Validation Failure Notice */}
        {!sc.stopLoss.isConsistent && (
          <div className="rounded-lg border border-[#FF3366]/50 bg-[#FF3366]/12 px-2.5 py-2 text-[11px] text-[#FF3366]">
            <strong>Stop-Loss Validation Error:</strong>{' '}
            {sc.stopLoss.validationError ??
              'Stop loss placement contradicts structural invalidation and was rejected.'}
          </div>
        )}

        {/* Entry Eligibility & Market-Price Distance Notice */}
        <div
          className={`rounded-lg border px-2.5 py-1.5 text-[11px] space-y-0.5 ${
            sc.entryEligibility.status === 'PRICE_INSIDE_ENTRY_ZONE'
              ? 'border-[#00E676]/35 bg-[#00E676]/8 text-[#CBD5E1]'
              : sc.entryEligibility.status === 'SETUP_INVALIDATED'
                ? 'border-[#FF3366]/45 bg-[#FF3366]/10 text-[#FF3366]'
                : 'border-[#FFD700]/35 bg-[#FFD700]/8 text-[#CBD5E1]'
          }`}
        >
          <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#F8FAFC]">
            Entry Eligibility: {sc.entryEligibility.label} (Dist{' '}
            {formatRawPrice(sc.entryEligibility.distanceFromZonePrice, dp)} /{' '}
            {sc.entryEligibility.distanceFromZoneAtr.toFixed(2)} ATR)
          </div>
          <div>{sc.entryEligibility.explanation}</div>
          <div className="text-[10px] text-[#94A3B8]">
            Required Action: <span className="text-[#F8FAFC]">{sc.entryEligibility.requiredAction}</span>
          </div>
        </div>

        {/* Countertrend Strict Rule Notice */}
        {sc.countertrendLabel && (
          <div className="rounded-lg border border-[#FFD700]/35 bg-[#FFD700]/10 px-2.5 py-1.5 text-[11px] text-[#FFD700]">
            <strong>Countertrend Discipline:</strong> {sc.countertrendLabel}
          </div>
        )}

        {/* Setup Explanation + Narrative */}
        <p className="text-xs text-[#E2E8F0] leading-relaxed">{sc.explanation}</p>
        {narrativeText && (
          <p className="text-[11px] text-[#94A3B8] leading-relaxed border-l-2 border-[#334155] pl-2.5">
            {narrativeText}
          </p>
        )}

        {/* Matched Trigger Types */}
        {sc.matchedTriggerTypes.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {sc.matchedTriggerTypes.map((trig) => (
              <span
                key={trig}
                className="px-2 py-0.5 rounded bg-[#111827] border border-[#283548] text-[10px] font-mono text-[#11CDEF]"
              >
                {trig}
              </span>
            ))}
          </div>
        )}

        {/* Key Level + Entry / SL / TP1-3 / R:R / Invalidation */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 rounded-lg bg-[#111827] border border-[#1E293B] p-3 font-mono text-[11px] tabular-nums">
          <div>
            <span className="text-[#64748B] block text-[10px] uppercase">Entry Zone</span>
            <span className="text-[#F8FAFC] font-bold">
              {formatRawPrice(sc.entryZone.min, dp)}–{formatRawPrice(sc.entryZone.max, dp)}
            </span>
            <span className="block text-[10px] text-[#94A3B8]">
              Exec {formatRawPrice(sc.takeProfits.executableEntryPrice, dp)} ·{' '}
              {sc.entryEligibility.isImmediatelyExecutable
                ? 'In Zone'
                : sc.entryEligibility.status === 'ENTRY_ZONE_PASSED'
                  ? 'Zone Passed'
                  : 'Waiting Zone'}
            </span>
          </div>

          <div>
            <span className="text-[#64748B] block text-[10px] uppercase">Stop Loss</span>
            <span
              className={`font-bold ${sc.stopLoss.isConsistent ? 'text-[#FF3366]' : 'text-[#FF3366] underline'}`}
            >
              {formatRawPrice(sc.stopLoss.price, dp)}
            </span>
            <span className="block text-[10px] text-[#94A3B8]">
              Dist {formatRawPrice(sc.stopLoss.distancePrice, dp)}
              {sc.stopLoss.excessiveDistance ? ' (EXCESSIVE)' : ''}
              {!sc.stopLoss.isConsistent ? ' · INVALID' : ''}
            </span>
          </div>

          <div>
            <span className="text-[#64748B] block text-[10px] uppercase">Invalidation</span>
            <span className="text-[#FFD700] font-bold">
              {formatRawPrice(sc.invalidation.level, dp)}
            </span>
            <span
              className={`block text-[10px] ${
                !sc.stopLoss.isConsistent || sc.invalidation.breached
                  ? 'text-[#FF3366]'
                  : 'text-[#94A3B8]'
              }`}
            >
              {!sc.stopLoss.isConsistent
                ? 'SL/INV CONFLICT'
                : sc.invalidation.breached
                  ? 'BREACHED'
                  : 'Intact'}
            </span>
          </div>

          <div>
            <span className="text-[#64748B] block text-[10px] uppercase">TP1 / TP2</span>
            <span className="text-[#00E676] font-bold">
              {formatRawPrice(sc.takeProfits.tp1, dp)} / {formatRawPrice(sc.takeProfits.tp2, dp)}
            </span>
            <span className="block text-[10px] text-[#94A3B8]">
              TP3 {sc.takeProfits.tp3 !== null ? formatRawPrice(sc.takeProfits.tp3, dp) : 'N/A'}
            </span>
          </div>

          <div>
            <span className="text-[#64748B] block text-[10px] uppercase">Risk-to-Reward</span>
            <span className="text-[#11CDEF] font-bold">
              {sc.takeProfits.rr1.toFixed(2)}R / {sc.takeProfits.rr2.toFixed(2)}R
              {sc.takeProfits.rr3 !== null ? ` / ${sc.takeProfits.rr3.toFixed(2)}R` : ''}
            </span>
            {sc.takeProfits.spotRr1 !== null && (
              <span className="block text-[10px] text-[#94A3B8]">
                At current spot: {sc.takeProfits.spotRr1.toFixed(2)}R
              </span>
            )}
          </div>

          <div>
            <span className="text-[#64748B] block text-[10px] uppercase">
              {pos.isBrokerVerified ? 'Verified Size (Desk)' : 'Est. Size (Unverified)'}
            </span>
            <span
              className={`font-bold ${
                pos.exceedsRiskLimit
                  ? 'text-[#FF3366]'
                  : pos.isBrokerVerified
                    ? 'text-[#00E676]'
                    : 'text-[#FFD700]'
              }`}
            >
              {pos.isCalculable
                ? `${pos.isBrokerVerified ? '' : '~'}${pos.positionSizeLots.toFixed(2)} lots`
                : 'BLOCKED'}
              {pos.isCalculable && !pos.isBrokerVerified ? ' (EST.)' : ''}
            </span>
            <span className="block text-[10px] text-[#94A3B8]">
              {!pos.isBrokerVerified
                ? 'Not approved — verify specs in Risk Desk'
                : `Risk ${pos.accountCurrency} ${pos.actualRiskAtRoundedLot.toFixed(2)} (${pos.actualRiskPercent.toFixed(2)}%)`}
            </span>
          </div>
        </div>

        {/* Zone, Liquidity, Breakout & Confirmation */}
        <div className="space-y-1.5 text-[11px]">
          <div className="text-[#94A3B8]">
            <strong className="text-[#CBD5E1]">
              {isBuy ? 'Support / Demand Zone:' : 'Resistance / Supply Zone:'}
            </strong>{' '}
            {sc.relevantZoneLabel}
          </div>
          <div className="text-[#94A3B8]">
            <strong className="text-[#CBD5E1]">Targeted Liquidity Pool:</strong>{' '}
            {sc.targetedLiquidityLevel}
          </div>
          <div className="text-[#94A3B8]">
            <strong className="text-[#CBD5E1]">Stop-Loss Reasoning:</strong> {sc.stopLoss.reasoning}
            <span className="block text-[10px] font-mono text-[#64748B] mt-0.5">
              SL Formula: {sc.stopLoss.calculationFormula}
            </span>
            <span className="block text-[10px] font-mono text-[#64748B]">
              R:R Formula: {sc.takeProfits.calculationFormula}
            </span>
          </div>
          <div className="text-[#94A3B8]">
            <strong className="text-[#CBD5E1]">Confirmation Required:</strong>{' '}
            <span className="text-[#F8FAFC]">{sc.confirmationRequired}</span>
          </div>
          <div className="text-[#94A3B8]">
            <strong className="text-[#CBD5E1]">Invalidation Condition:</strong>{' '}
            {sc.invalidation.condition}
          </div>
        </div>

        {/* Dedicated Breakout & Retest Strip */}
        <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 space-y-1 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
              Breakout &amp; Retest Detection ({sc.breakoutRetest.sourceTimeframe})
            </span>
            <span
              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold ${breakoutBadgeClass(
                sc.breakoutRetest.classification
              )}`}
            >
              {sc.breakoutRetest.classification.replace(/_/g, ' ')}
            </span>
          </div>
          <p className="text-[#CBD5E1] leading-snug">{sc.breakoutRetest.explanation}</p>
        </div>

        {/* Profit Potential at TP1 / TP2 / TP3 + Risk Warning */}
        <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 space-y-1 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
            <span className="text-[#94A3B8] uppercase font-bold">
              Risk &amp; Profit Projection ({pos.brokerLabel})
              {!pos.isBrokerVerified ? ' · UNVERIFIED ESTIMATE' : ''}
            </span>
            <span className="text-[#CBD5E1] tabular-nums">
              TP1 +{formatUsd(pos.potentialProfitTp1)}
              {pos.potentialProfitTp2 !== null ? ` · TP2 +${formatUsd(pos.potentialProfitTp2)}` : ''}
              {pos.potentialProfitTp3 !== null ? ` · TP3 +${formatUsd(pos.potentialProfitTp3)}` : ''}
            </span>
          </div>
          {pos.warning && (
            <div
              className={`text-[11px] leading-snug ${
                pos.exceedsRiskLimit ? 'text-[#FF3366]' : 'text-[#FFD700]'
              }`}
            >
              {pos.warning}
            </div>
          )}
        </div>

        {/* Blocking Reasons (when not confirmed) */}
        {sc.status !== 'CONFIRMED' && sc.blockingReasons.length > 0 && (
          <div className="rounded-lg border border-[#334155] bg-[#111827]/70 px-2.5 py-2 space-y-0.5 text-[11px]">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FFD700]">
              Why Not Confirmed Yet
            </div>
            <ul className="list-disc pl-4 text-[#CBD5E1] space-y-0.5">
              {sc.blockingReasons.slice(0, 3).map((r, idx) => (
                <li key={idx}>{r}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Expandable 8-Question Evaluation & AMD Hypothesis */}
        <button
          type="button"
          onClick={onToggleExpand}
          className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold text-[#11CDEF] hover:underline cursor-pointer"
        >
          {expanded ? 'Hide 8-Point Audit & AMD Hypothesis' : 'Inspect 8-Point Audit & AMD Hypothesis'}
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {expanded && (
          <div className="space-y-3 pt-2 border-t border-[#1E293B]">
            <div className="space-y-1.5">
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
                {sc.direction} 8-Point Evaluation Checklist ({sc.criteriaMetCount}/8 Met)
              </div>
              <div className="divide-y divide-[#1E293B] border border-[#1E293B] rounded-lg bg-[#111827] px-2.5">
                {sc.criteriaChecks.map((chk) => {
                  const meta = criterionBadge(chk.status);
                  const Icon = meta.Icon;
                  return (
                    <div key={chk.id} className="py-1.5 text-[11px] space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#F8FAFC]">{chk.question}</span>
                        <span
                          className={`inline-flex items-center gap-1 font-mono font-bold shrink-0 ${meta.cls}`}
                        >
                          <Icon className="w-3 h-3" />
                          {meta.label}
                        </span>
                      </div>
                      <p className="text-[#94A3B8] text-[10px]">{chk.evidence}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 space-y-1 text-[11px]">
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#11CDEF]">
                AMD &amp; Liquidity Hypothesis Detail
              </div>
              <div className="text-[#CBD5E1]">
                <strong>Accumulation:</strong> {sc.amdLiquidity.accumulationZone}
              </div>
              <div className="text-[#CBD5E1]">
                <strong>Liquidity Pool Targeted:</strong> {sc.amdLiquidity.targetedLiquidityPool}{' '}
                ({sc.amdLiquidity.liquiditySwept ? 'Swept' : 'Unswept'})
              </div>
              <div className="text-[#CBD5E1]">
                <strong>Displacement:</strong> {sc.amdLiquidity.displacementDetail}
              </div>
              <div className="text-[#CBD5E1]">
                <strong>Distribution Confirmed:</strong>{' '}
                {sc.amdLiquidity.distributionConfirmed ? 'YES (Displacement + Structure)' : 'NO (Hypothesis Pending)'}
              </div>
              <p className="text-[10px] text-[#94A3B8] pt-1 border-t border-[#1E293B]">
                {sc.amdLiquidity.hypothesisNote}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Advisory Action Buttons */}
      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#1E293B]">
        <button
          type="button"
          disabled={!sc.sourceScenario.geometryValid || !sc.stopLoss.isConsistent}
          onClick={onAddSurveillance}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#11CDEF]/40 bg-[#11CDEF]/10 hover:bg-[#11CDEF]/20 disabled:opacity-40 text-[#11CDEF] text-[11px] font-bold transition-colors cursor-pointer"
        >
          <BellPlus className="w-3.5 h-3.5" />
          <span>Add to Surveillance</span>
        </button>
        <button
          type="button"
          disabled={!sc.sourceScenario.geometryValid || !sc.stopLoss.isConsistent}
          onClick={onSendToRiskDesk}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#FFD700]/40 bg-[#FFD700]/10 hover:bg-[#FFD700]/20 disabled:opacity-40 text-[#FFD700] text-[11px] font-bold transition-colors cursor-pointer"
        >
          <Calculator className="w-3.5 h-3.5" />
          <span>{pos.isBrokerVerified ? 'Send to Risk Desk' : 'Confirm Specs in Risk Desk'}</span>
        </button>
      </div>
    </article>
  );
}

export function TradingScenariosPanel({
  part6Narratives = null,
  defaultExpandedDetails = false,
}: TradingScenariosPanelProps) {
  const instruments = useArgonStore((s) => s.instruments);
  const selectedSymbol = useArgonStore((s) => s.selectedSymbol);
  const selectedTimeframe = useArgonStore((s) => s.selectedTimeframe);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const connectionState = useArgonStore((s) => s.connectionState);
  const xauAnalysisReport = useArgonStore((s) => s.xauAnalysisReport);
  const riskSettings = useArgonStore((s) => s.riskSettings);
  const brokerSpecsBySymbol = useArgonStore((s) => s.brokerSpecsBySymbol);
  const trades = useArgonStore((s) => s.trades);
  const news = useArgonStore((s) => s.news);
  const activeStrategyDeployment = useArgonStore((s) => s.activeStrategyDeployment);
  const scenarioLifecycleHistory = useArgonStore((s) => s.scenarioLifecycleHistory);
  const recomputeAnalysis = useArgonStore((s) => s.recomputeAnalysis);
  const addSetupToSurveillance = useArgonStore((s) => s.addSetupToSurveillance);
  const sendSetupToRiskDesk = useArgonStore((s) => s.sendSetupToRiskDesk);
  const setActiveScreen = useArgonStore((s) => s.setActiveScreen);

  const [expandSellAudit, setExpandSellAudit] = useState(defaultExpandedDetails);
  const [expandBuyAudit, setExpandBuyAudit] = useState(defaultExpandedDetails);
  const [showWaitMatrix, setShowWaitMatrix] = useState(defaultExpandedDetails);
  const [showHistory, setShowHistory] = useState(false);

  const instrument = useMemo(
    () => instruments.find((i) => i.symbol === selectedSymbol) ?? instruments[0],
    [instruments, selectedSymbol]
  );
  const dp = instrument?.decimalPlaces ?? 2;

  const scenariosReport: Part6TradingScenariosReport | null = useMemo(() => {
    if (!instrument || !xauAnalysisReport || xauAnalysisReport.symbol !== instrument.symbol) {
      return null;
    }
    const intel = xauAnalysisReport.intelligence;
    if (!intel?.marketStructure || !intel.supportResistance || !intel.liquidity || !intel.amd || !intel.multiTimeframe || !intel.tradeSetup) {
      return intel?.tradingScenarios ?? null;
    }
    const symKey = instrument.symbol.trim().toUpperCase();
    const spec = brokerSpecsBySymbol[symKey] ?? brokerSpecsBySymbol[instrument.symbol] ?? null;
    const openTrades = ensureArray(trades).filter((t) => t.status === 'OPEN');
    const safeCache = seriesCache ?? {};

    return buildPart6TradingScenarios({
      symbol: instrument.symbol,
      timeframe: xauAnalysisReport.primaryTimeframe ?? selectedTimeframe,
      currentPrice: xauAnalysisReport.currentPrice,
      decimalPlaces: dp,
      category: instrument.category,
      dataReliable: xauAnalysisReport.isDataReliable,
      dataFreshnessLabel: `${connectionState.status} (${connectionState.lastUpdatedUtc ?? 'UTC'})`,
      operationalLabel:
        xauAnalysisReport.marketSnapshot?.price?.operationalStatusLabel ?? connectionState.status,
      atrH4: xauAnalysisReport.atrH4,
      atrM15: xauAnalysisReport.atrM15,
      ema20: intel.indicatorReadiness?.ema20.value ?? xauAnalysisReport.emaFilter.h4Ema20,
      ema50: intel.indicatorReadiness?.ema50.value ?? xauAnalysisReport.emaFilter.h4Ema50,
      marketStructure: intel.marketStructure,
      supportResistance: intel.supportResistance,
      liquidity: intel.liquidity,
      amd: intel.amd,
      multiTimeframe: intel.multiTimeframe,
      tradeSetup: intel.tradeSetup,
      d1Candles: safeCache[`${instrument.symbol}_1day`]?.candles?.slice(-120),
      h4Candles: safeCache[`${instrument.symbol}_4h`]?.candles?.slice(-120),
      h1Candles: safeCache[`${instrument.symbol}_1h`]?.candles?.slice(-120),
      m15Candles: safeCache[`${instrument.symbol}_15min`]?.candles?.slice(-120),
      riskSettings,
      brokerSpec: spec,
      openTrades,
      newsItems: ensureArray(news),
      activeStrategy: activeStrategyDeployment,
    });
  }, [
    instrument,
    xauAnalysisReport,
    brokerSpecsBySymbol,
    trades,
    seriesCache,
    selectedTimeframe,
    dp,
    connectionState.status,
    connectionState.lastUpdatedUtc,
    riskSettings,
    news,
    activeStrategyDeployment,
  ]);

  if (!scenariosReport || !instrument) {
    return (
      <section
        aria-label="Part 6 Trading Scenarios"
        className="bg-[#111827] border border-[#283548] rounded-xl p-4 sm:p-5"
      >
        <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#11CDEF]">
          PART 6 — TRADING SCENARIOS
        </div>
        <p className="text-xs text-[#94A3B8] mt-1">
          Awaiting market candle synchronization for {selectedSymbol} ({TIMEFRAME_SPECS[selectedTimeframe]?.shortLabel ?? selectedTimeframe}) before computing SELL, BUY, and WAIT scenarios.
        </p>
      </section>
    );
  }

  const { sellScenario, buyScenario, waitScenario, economicNewsFilter, finalConclusion } =
    scenariosReport;

  const finalActionBadgeCls =
    finalConclusion.finalAction === 'BUY SETUP CONFIRMED'
      ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45'
      : finalConclusion.finalAction === 'SELL SETUP CONFIRMED'
        ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45'
        : 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45';

  const symbolHistory = scenarioLifecycleHistory.filter(
    (h) => h.symbol === scenariosReport.symbol
  );

  return (
    <section
      aria-label="Part 6 Trading Scenarios"
      className="bg-[#111827] border border-[#283548] rounded-xl p-4 sm:p-5 space-y-5"
    >
      {/* Header Strip */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#1E293B]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-extrabold uppercase tracking-wider text-[#11CDEF]">
              <Layers className="w-3.5 h-3.5" />
              <span>PART 6 — TRADING SCENARIOS</span>
            </span>
            <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#283548] text-[10px] font-mono text-[#CBD5E1]">
              {scenariosReport.symbol} · {scenariosReport.timeframe}
            </span>
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-extrabold ${finalActionBadgeCls}`}
            >
              {finalConclusion.finalAction}
            </span>
            <span className="px-2 py-0.5 rounded bg-[#00E676]/10 border border-[#00E676]/40 text-[10px] font-mono text-[#CBD5E1]">
              Strategy:{' '}
              <strong className="text-[#00E676]">
                {activeStrategyDeployment.strategyName} ({activeStrategyDeployment.strategyVersion})
              </strong>{' '}
              · Min {activeStrategyDeployment.rulesSnapshot.minRiskReward.toFixed(2)}R / Target{' '}
              {activeStrategyDeployment.rulesSnapshot.targetRMultiple.toFixed(2)}R
            </span>
          </div>
          <h2 className="text-sm sm:text-base font-extrabold text-[#F8FAFC]">
            Conditional Market Execution Scenarios (SELL · BUY · WAIT)
          </h2>
          <p className="text-[11px] text-[#94A3B8]">
            Decision support only (no automated orders) · Updated {scenariosReport.generatedAtCat} ({scenariosReport.generatedAtUtc})
          </p>
        </div>

        <button
          type="button"
          onClick={() => recomputeAnalysis()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-xs font-mono font-bold text-[#11CDEF] cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Scenarios</span>
        </button>
      </div>

      {/* Missing / Stale Data Disclosure & Independent D1/H4/H1/M15 Freshness Strip */}
      {scenariosReport.dataState.warning && (
        <div
          className={`rounded-lg border px-3 py-2 flex items-start gap-2 text-xs ${
            scenariosReport.dataState.isStaleOrMissing
              ? 'border-[#FF3366]/45 bg-[#FF3366]/10 text-[#FF3366]'
              : 'border-[#FFD700]/40 bg-[#FFD700]/10 text-[#FFD700]'
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{scenariosReport.dataState.warning}</span>
        </div>
      )}

      {scenariosReport.dataState.audit && (
        <div className="rounded-lg border border-[#1E293B] bg-[#090D1A] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[#64748B] font-bold uppercase tracking-wider">
              TF Freshness:
            </span>
            {scenariosReport.dataState.audit.timeframeChecks.map((tfCheck) => {
              const cls =
                tfCheck.status === 'FRESH'
                  ? 'border-[#00E676]/35 bg-[#00E676]/10 text-[#00E676]'
                  : tfCheck.status === 'INCOMPLETE_BAR_PRESENT'
                    ? 'border-[#11CDEF]/35 bg-[#11CDEF]/10 text-[#11CDEF]'
                    : 'border-[#FF3366]/45 bg-[#FF3366]/10 text-[#FF3366]';
              return (
                <span
                  key={tfCheck.timeframe}
                  title={tfCheck.note}
                  className={`px-1.5 py-0.5 rounded border font-bold ${cls}`}
                >
                  {tfCheck.timeframe}: {tfCheck.status.replace(/_/g, ' ')}
                  {tfCheck.ageHours !== null ? ` (${tfCheck.ageHours.toFixed(1)}h)` : ''}
                </span>
              );
            })}
            {scenariosReport.dataState.audit.hasConflictingTimestamps && (
              <span className="px-1.5 py-0.5 rounded border border-[#FF3366]/45 bg-[#FF3366]/12 text-[#FF3366] font-bold">
                TIMESTAMPS CONFLICT
              </span>
            )}
          </div>
          {scenariosReport.dataState.audit.h4SignalAgeLabel && (
            <span
              className={
                scenariosReport.dataState.audit.hasHistoricalStructureSignal
                  ? 'text-[#FFD700] font-bold'
                  : 'text-[#94A3B8]'
              }
            >
              {scenariosReport.dataState.audit.h4SignalAgeLabel}
            </span>
          )}
        </div>
      )}

      {/* 1. THREE SEPARATE SCENARIOS: SELL (A), BUY (B), WAIT / NO TRADE (C) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {renderDirectionalCard({
          scenario: sellScenario,
          dp,
          narrativeText: part6Narratives?.bearishNarrative,
          expanded: expandSellAudit,
          onToggleExpand: () => setExpandSellAudit((v) => !v),
          onAddSurveillance: () =>
            addSetupToSurveillance(sellScenario.sourceScenario, finalConclusion.finalAction),
          onSendToRiskDesk: () => {
            if (
              sendSetupToRiskDesk(
                sellScenario.sourceScenario,
                finalConclusion.finalAction,
                sellScenario.status === 'CONFIRMED'
                  ? 'READY'
                  : sellScenario.status === 'INVALIDATED'
                    ? 'INVALIDATED'
                    : 'DEVELOPING',
                sellScenario.entryEligibility.status
              )
            ) {
              setActiveScreen('RISK_DESK');
            }
          },
        })}

        {renderDirectionalCard({
          scenario: buyScenario,
          dp,
          narrativeText: part6Narratives?.bullishNarrative,
          expanded: expandBuyAudit,
          onToggleExpand: () => setExpandBuyAudit((v) => !v),
          onAddSurveillance: () =>
            addSetupToSurveillance(buyScenario.sourceScenario, finalConclusion.finalAction),
          onSendToRiskDesk: () => {
            if (
              sendSetupToRiskDesk(
                buyScenario.sourceScenario,
                finalConclusion.finalAction,
                buyScenario.status === 'CONFIRMED'
                  ? 'READY'
                  : buyScenario.status === 'INVALIDATED'
                    ? 'INVALIDATED'
                    : 'DEVELOPING',
                buyScenario.entryEligibility.status
              )
            ) {
              setActiveScreen('RISK_DESK');
            }
          },
        })}
      </div>

      {/* SCENARIO C — WAIT / NO TRADE */}
      <div
        className={`rounded-xl border p-4 space-y-3 ${
          waitScenario.isActiveWait
            ? 'border-[#FFD700]/45 bg-[#090D1A]'
            : 'border-[#1E293B] bg-[#090D1A]/75'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B]">
          <div className="flex items-center gap-2">
            <PauseCircle className="w-4 h-4 text-[#FFD700] shrink-0" />
            <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#FFD700]">
              SCENARIO C — WAIT / NO TRADE
            </h3>
          </div>
          <span
            className={`px-2 py-0.5 rounded border text-[10px] font-mono font-extrabold ${
              waitScenario.isActiveWait
                ? 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45'
                : 'bg-[#1E293B] text-[#94A3B8] border-[#334155]'
            }`}
          >
            {waitScenario.isActiveWait ? 'ACTIVE STANCE: WAIT' : 'STANDBY'}
          </span>
        </div>

        <p className="text-xs text-[#F8FAFC] leading-relaxed">{waitScenario.whyNoTrade}</p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 space-y-1">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
              Level To Break Or Defend
            </div>
            <p className="text-[#CBD5E1]">{waitScenario.levelToBreakOrDefend}</p>
          </div>
          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 space-y-1">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
              Missing Confirmations ({waitScenario.missingConfirmation.length})
            </div>
            <p className="text-[#CBD5E1]">
              {waitScenario.missingConfirmation.length > 0
                ? waitScenario.missingConfirmation.slice(0, 2).join(' · ')
                : waitScenario.isActiveWait
                  ? 'Closed-candle confirmation and full multi-timeframe alignment remain pending.'
                  : 'All core confirmations satisfied.'}
            </p>
          </div>
          <div className="rounded-lg bg-[#111827] border border-[#00E676]/25 p-2.5 space-y-1">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#00E676]">
              What Would Activate BUY
            </div>
            <p className="text-[#CBD5E1]">{waitScenario.buyActivationTrigger}</p>
          </div>
          <div className="rounded-lg bg-[#111827] border border-[#FF3366]/25 p-2.5 space-y-1">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FF3366]">
              What Would Activate SELL
            </div>
            <p className="text-[#CBD5E1]">{waitScenario.sellActivationTrigger}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowWaitMatrix((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-[#11CDEF] hover:underline cursor-pointer"
        >
          {showWaitMatrix ? 'Hide 9 WAIT Gate Conditions' : 'Inspect 9 WAIT Gate Conditions'}
          {showWaitMatrix ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {showWaitMatrix && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-[#1E293B] text-[11px]">
            {waitScenario.waitConditions.map((wc) => (
              <div
                key={wc.code}
                className={`rounded-lg border p-2 ${
                  wc.active
                    ? 'border-[#FFD700]/40 bg-[#FFD700]/8 text-[#F8FAFC]'
                    : 'border-[#1E293B] bg-[#111827] text-[#94A3B8]'
                }`}
              >
                <div className="flex items-center justify-between gap-1 font-mono text-[10px] font-bold">
                  <span>{wc.label}</span>
                  <span className={wc.active ? 'text-[#FFD700]' : 'text-[#00E676]'}>
                    {wc.active ? 'TRIGGERED' : 'CLEAR'}
                  </span>
                </div>
                <p className="text-[10px] mt-0.5 text-[#CBD5E1] leading-snug">{wc.detail}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. SCENARIO COMPARISON TABLE (EXACT 9 CRITERIA) */}
      <div className="rounded-xl border border-[#1E293B] bg-[#090D1A] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#11CDEF]">
              SCENARIO COMPARISON · SYMMETRIC BUY VS. SELL EVIDENCE
            </div>
            <p className="text-xs text-[#CBD5E1] mt-0.5">{scenariosReport.comparisonSummary}</p>
          </div>
          <span
            className={`px-2.5 py-1 rounded border text-[11px] font-mono font-extrabold shrink-0 ${
              scenariosReport.strongerScenario === 'BUY'
                ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45'
                : scenariosReport.strongerScenario === 'SELL'
                  ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45'
                  : 'bg-[#1E293B] text-[#FFD700] border-[#475569]'
            }`}
          >
            Stronger Technical Side:{' '}
            {scenariosReport.strongerScenario === 'NEUTRAL'
              ? 'NEUTRAL (Both Weak / Mixed)'
              : scenariosReport.strongerScenario}
          </span>
        </div>

        <div className="overflow-x-auto border border-[#1E293B] rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#111827] text-[10px] uppercase tracking-wider font-mono text-[#64748B] border-b border-[#1E293B]">
              <tr>
                <th className="py-2 px-3">Criteria</th>
                <th className="py-2 px-3 text-[#00E676]">BUY (Scenario B)</th>
                <th className="py-2 px-3 text-[#FF3366]">SELL (Scenario A)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B] font-mono text-[11px]">
              {scenariosReport.comparisonTable.map((row) => (
                <tr key={row.criteria} className="align-top">
                  <td className="py-2 px-3 font-sans font-bold text-[#F8FAFC] whitespace-nowrap">
                    {row.criteria}
                  </td>
                  <td
                    className={`py-2 px-3 ${
                      row.edge === 'BUY' ? 'text-[#00E676] font-semibold' : 'text-[#CBD5E1]'
                    }`}
                  >
                    {row.buyValue}
                  </td>
                  <td
                    className={`py-2 px-3 ${
                      row.edge === 'SELL' ? 'text-[#FF3366] font-semibold' : 'text-[#CBD5E1]'
                    }`}
                  >
                    {row.sellValue}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. ECONOMIC NEWS FILTER (ZAMBIA CAT) */}
      <div className="rounded-xl border border-[#1E293B] bg-[#090D1A] p-4 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B]">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#11CDEF] shrink-0" />
            <span className="font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              Economic News Filter (Zambia CAT)
            </span>
          </div>
          <span
            className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${
              economicNewsFilter.exposureStatus === 'BLOCKED_HIGH_RISK'
                ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45'
                : economicNewsFilter.exposureStatus === 'CAUTION'
                  ? 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45'
                  : 'bg-[#1E293B] text-[#CBD5E1] border-[#334155]'
            }`}
          >
            {economicNewsFilter.exposureLabel}
          </span>
        </div>

        <p className="text-[#CBD5E1] leading-relaxed">{economicNewsFilter.warningMessage}</p>
        {economicNewsFilter.confirmationUnreliableReason && (
          <p className="text-[11px] font-semibold text-[#FFD700]">
            Event Confirmation Warning: {economicNewsFilter.confirmationUnreliableReason}
          </p>
        )}

        {economicNewsFilter.upcomingEvents.length > 0 && (
          <ul className="divide-y divide-[#1E293B] border border-[#1E293B] rounded-lg bg-[#111827] px-3 text-[11px]">
            {economicNewsFilter.upcomingEvents.map((ev) => (
              <li key={ev.id} className="py-2 space-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#F8FAFC]">
                    <span
                      className={`font-mono mr-1.5 ${
                        ev.impact === 'HIGH' ? 'text-[#FF3366]' : 'text-[#FFD700]'
                      }`}
                    >
                      [{ev.impact} · {ev.currency}]
                    </span>
                    {ev.title}
                  </span>
                  <span className="font-mono text-[#11CDEF] shrink-0">
                    {ev.timeCat}
                    {ev.imminent ? ' · IMMINENT' : ''}
                  </span>
                </div>
                <div className="text-[#94A3B8] text-[10px]">{ev.goldEffect}</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 4. FINAL TRADING CONCLUSION (EXACT 8 ITEMS) */}
      <div className="rounded-xl border border-[#11CDEF]/40 bg-[#090D1A] p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B]">
          <div className="text-xs font-extrabold uppercase tracking-wider text-[#11CDEF] inline-flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>FINAL TRADING CONCLUSION — PART 6</span>
          </div>
          <span
            className={`px-2.5 py-0.5 rounded border text-[11px] font-mono font-extrabold ${finalActionBadgeCls}`}
          >
            {finalConclusion.finalAction}
          </span>
        </div>

        <dl className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs leading-relaxed">
          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5">
            <dt className="text-[10px] font-mono font-bold uppercase text-[#94A3B8]">
              1. OVERALL MARKET DIRECTION
            </dt>
            <dd
              className={`font-extrabold mt-0.5 ${
                finalConclusion.overallMarketDirection === 'Bullish'
                  ? 'text-[#00E676]'
                  : finalConclusion.overallMarketDirection === 'Bearish'
                    ? 'text-[#FF3366]'
                    : 'text-[#FFD700]'
              }`}
            >
              {finalConclusion.overallMarketDirection}
            </dd>
          </div>
          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5">
            <dt className="text-[10px] font-mono font-bold uppercase text-[#94A3B8]">
              2. PREFERRED / STRONGER SCENARIO
            </dt>
            <dd
              className={`font-extrabold mt-0.5 ${
                finalConclusion.strongerScenario === 'BUY'
                  ? 'text-[#00E676]'
                  : finalConclusion.strongerScenario === 'SELL'
                    ? 'text-[#FF3366]'
                    : 'text-[#FFD700]'
              }`}
            >
              {finalConclusion.strongerScenario}
              {finalConclusion.preferredScenarioSummary
                ? ` — ${finalConclusion.preferredScenarioSummary}`
                : ''}
            </dd>
          </div>
          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 md:col-span-2">
            <dt className="text-[10px] font-mono font-bold uppercase text-[#94A3B8]">WHY (MARKET EVIDENCE)</dt>
            <dd className="text-[#F8FAFC] mt-0.5">{finalConclusion.why}</dd>
          </div>
          <div className="rounded-lg bg-[#111827] border border-[#00E676]/25 p-2.5">
            <dt className="text-[10px] font-mono font-bold uppercase text-[#00E676]">
              3. BUY ACTIVATION CONDITION
            </dt>
            <dd className="text-[#CBD5E1] mt-0.5">{finalConclusion.buyTrigger}</dd>
          </div>
          <div className="rounded-lg bg-[#111827] border border-[#FF3366]/25 p-2.5">
            <dt className="text-[10px] font-mono font-bold uppercase text-[#FF3366]">
              4. SELL ACTIVATION CONDITION
            </dt>
            <dd className="text-[#CBD5E1] mt-0.5">{finalConclusion.sellTrigger}</dd>
          </div>
          {finalConclusion.entryZoneSummary && (
            <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 font-mono">
              <dt className="text-[10px] font-bold uppercase text-[#11CDEF]">
                5. ENTRY ZONE
              </dt>
              <dd className="text-[#F8FAFC] mt-0.5">{finalConclusion.entryZoneSummary}</dd>
            </div>
          )}
          {finalConclusion.stopLossSummary && (
            <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 font-mono">
              <dt className="text-[10px] font-bold uppercase text-[#FF3366]">
                6. STOP-LOSS
              </dt>
              <dd className="text-[#F8FAFC] mt-0.5">{finalConclusion.stopLossSummary}</dd>
            </div>
          )}
          {finalConclusion.targetsSummary && (
            <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 font-mono">
              <dt className="text-[10px] font-bold uppercase text-[#00E676]">
                7. TARGETS (TP1 / TP2 / TP3)
              </dt>
              <dd className="text-[#F8FAFC] mt-0.5">{finalConclusion.targetsSummary}</dd>
            </div>
          )}
          {finalConclusion.riskRewardSummary && (
            <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5 font-mono">
              <dt className="text-[10px] font-bold uppercase text-[#11CDEF]">
                8. RISK-TO-REWARD RATIOS
              </dt>
              <dd className="text-[#F8FAFC] mt-0.5">{finalConclusion.riskRewardSummary}</dd>
            </div>
          )}
          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5">
            <dt className="text-[10px] font-mono font-bold uppercase text-[#FFD700]">
              9. INVALIDATION CONDITION
            </dt>
            <dd className="text-[#CBD5E1] mt-0.5">{finalConclusion.invalidation}</dd>
          </div>
          <div className="rounded-lg bg-[#111827] border border-[#1E293B] p-2.5">
            <dt className="text-[10px] font-mono font-bold uppercase text-[#FFD700]">
              10. NEWS &amp; EXECUTION RISKS
            </dt>
            <dd className="text-[#CBD5E1] mt-0.5">{finalConclusion.riskWarning}</dd>
          </div>
          <div className="rounded-lg bg-[#111827] border border-[#11CDEF]/35 p-2.5 md:col-span-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <dt className="text-[10px] font-mono font-bold uppercase text-[#11CDEF]">
                11. FINAL ACTION
              </dt>
              <dd className="font-mono font-extrabold text-sm text-[#F8FAFC] mt-0.5">
                {finalConclusion.finalAction}
              </dd>
            </div>
            <button
              type="button"
              onClick={() => setActiveScreen('RISK_DESK')}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FFD700] hover:underline cursor-pointer"
            >
              <span>Verify Sizing in Risk Desk</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </dl>
      </div>

      {/* 5. ACTIVE VS. HISTORICAL / INVALIDATED SCENARIO TRANSITIONS */}
      {symbolHistory.length > 0 && (
        <div className="rounded-lg border border-[#1E293B] bg-[#090D1A] px-3 py-2.5 space-y-2 text-[11px]">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="w-full flex items-center justify-between text-left font-mono font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            <span>
              Historical Scenario Transitions ({symbolHistory.length}) — Old levels retired
            </span>
            {showHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          {showHistory && (
            <ul className="divide-y divide-[#1E293B] pt-1">
              {symbolHistory.map((item) => (
                <li key={item.id} className="py-1.5 space-y-0.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                    <span className="text-[#F8FAFC] font-bold">
                      {item.direction} ({item.previousStatus} → {item.newStatus}) · {item.timeframe}
                    </span>
                    <span className="text-[#64748B]">{item.recordedAtCat}</span>
                  </div>
                  <div className="text-[#94A3B8]">{item.note}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { PROMOTION_STATUS_META } from '../../engine/strategyLab/validationEngine';
import type {
  FinalStrategyConclusion,
  StrategyPromotionStatus,
} from '../../engine/strategyLab/types';

export function FinalStrategyConclusionCard({
  title,
  subtitle,
  conclusion,
  promotionStatus,
  compact = false,
}: {
  title?: string;
  subtitle?: string | null;
  conclusion: FinalStrategyConclusion;
  promotionStatus?: StrategyPromotionStatus | null;
  compact?: boolean;
}) {
  const verdictMeta =
    conclusion.overallVerdict === 'PROFITABLE'
      ? {
          cls: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/45',
          Icon: TrendingUp,
          label: 'Profitable',
        }
      : conclusion.overallVerdict === 'UNPROFITABLE'
        ? {
            cls: 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/45',
            Icon: TrendingDown,
            label: 'Unprofitable',
          }
        : {
            cls: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/45',
            Icon: AlertTriangle,
            label: 'Inconclusive',
          };

  const VerdictIcon = verdictMeta.Icon;
  const promoMeta = promotionStatus ? PROMOTION_STATUS_META[promotionStatus] : null;
  const actionMeta =
    conclusion.actionCategory === 'PROCEED_TO_PAPER'
      ? 'text-[#00E676]'
      : conclusion.actionCategory === 'REJECT'
        ? 'text-[#FF3366]'
        : 'text-[#FFD700]';

  return (
    <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
        <div className="min-w-0">
          <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#11CDEF] inline-flex items-center gap-1.5">
            <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
            <span>FINAL STRATEGY CONCLUSION</span>
          </div>
          {title && (
            <h3 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5 break-words">{title}</h3>
          )}
          {subtitle && <p className="text-[11px] font-mono text-[#94A3B8] mt-0.5">{subtitle}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {promoMeta && (
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-1 rounded border ${promoMeta.badgeClass}`}
            >
              {promoMeta.label}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-mono font-extrabold px-2.5 py-1 rounded border ${verdictMeta.cls}`}
          >
            <VerdictIcon className="w-3.5 h-3.5 shrink-0" />
            <span>Overall Verdict: {verdictMeta.label}</span>
          </span>
        </div>
      </div>

      <dl
        className={`grid grid-cols-1 ${
          compact ? 'gap-2' : 'md:grid-cols-2 gap-3'
        } text-xs leading-relaxed`}
      >
        <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1">
          <dt className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
            Overall Verdict
          </dt>
          <dd
            className={`font-extrabold ${
              conclusion.overallVerdict === 'PROFITABLE'
                ? 'text-[#00E676]'
                : conclusion.overallVerdict === 'UNPROFITABLE'
                  ? 'text-[#FF3366]'
                  : 'text-[#FFD700]'
            }`}
          >
            {verdictMeta.label}
          </dd>
        </div>

        <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1">
          <dt className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#11CDEF]">
            Validation Status
          </dt>
          <dd className="text-[#F8FAFC] font-medium inline-flex items-start gap-1.5">
            {conclusion.actionCategory === 'PROCEED_TO_PAPER' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00E676] shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5 text-[#FF3366] shrink-0 mt-0.5" />
            )}
            <span>{conclusion.validationStatus}</span>
          </dd>
        </div>

        <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1 md:col-span-2">
          <dt className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#CBD5E1]">
            Performance
          </dt>
          <dd className="text-[#F8FAFC]">{conclusion.performance}</dd>
        </div>

        <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1">
          <dt className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FF3366]">
            Main Weakness
          </dt>
          <dd className="text-[#CBD5E1]">{conclusion.mainWeakness}</dd>
        </div>

        <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1">
          <dt className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FFD700]">
            Improvement Required
          </dt>
          <dd className="text-[#CBD5E1]">{conclusion.improvementRequired}</dd>
        </div>

        <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1 md:col-span-2">
          <dt className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#00E676]">
            Recommended Action
          </dt>
          <dd className={`font-extrabold ${actionMeta}`}>{conclusion.recommendedAction}</dd>
        </div>
      </dl>
    </section>
  );
}

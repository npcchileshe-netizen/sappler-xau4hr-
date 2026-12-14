import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type {
  ConclusionTone,
  ConfidenceLevel,
  InlineInsight,
  ModuleConclusion,
} from '../../engine/conclusions/types';

function toneColors(tone: ConclusionTone): {
  tagText: string;
  tagBg: string;
  border: string;
} {
  switch (tone) {
    case 'positive':
      return {
        tagText: 'text-[#00E676]',
        tagBg: 'bg-[#00E676]/12 border-[#00E676]/35',
        border: 'border-[#283548]',
      };
    case 'negative':
      return {
        tagText: 'text-[#FF3366]',
        tagBg: 'bg-[#FF3366]/12 border-[#FF3366]/35',
        border: 'border-[#283548]',
      };
    case 'caution':
      return {
        tagText: 'text-[#FFD700]',
        tagBg: 'bg-[#FFD700]/12 border-[#FFD700]/35',
        border: 'border-[#283548]',
      };
    case 'info':
      return {
        tagText: 'text-[#11CDEF]',
        tagBg: 'bg-[#11CDEF]/12 border-[#11CDEF]/35',
        border: 'border-[#283548]',
      };
    default:
      return {
        tagText: 'text-[#CBD5E1]',
        tagBg: 'bg-[#1E293B] border-[#334155]',
        border: 'border-[#283548]',
      };
  }
}

function confidenceLabel(level: ConfidenceLevel): { text: string; color: string } {
  switch (level) {
    case 'HIGH':
      return { text: 'High confidence', color: 'text-[#00E676]' };
    case 'MODERATE':
      return { text: 'Moderate confidence', color: 'text-[#11CDEF]' };
    case 'LOW':
      return { text: 'Low confidence', color: 'text-[#FFD700]' };
    case 'INSUFFICIENT_DATA':
      return { text: 'Insufficient evidence', color: 'text-[#94A3B8]' };
  }
}

export interface ModuleConclusionBarProps {
  conclusion: ModuleConclusion;
  defaultExpanded?: boolean;
  compact?: boolean;
  className?: string;
}

function decisionBadgeStyle(decision: 'BUY' | 'SELL' | 'WAIT'): string {
  if (decision === 'BUY') return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40';
  if (decision === 'SELL') return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40';
  return 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40';
}

/**
 * Compact verdict bar with one-click expand revealing the complete analytical
 * breakdown (Final Decision, Key Finding, Supporting Evidence, Main Contradiction,
 * Trading Implication, Next Action, Key Positive, Key Risk, and Confidence).
 */
export function ModuleConclusionBar({
  conclusion,
  defaultExpanded = false,
  compact = false,
  className = '',
}: ModuleConclusionBarProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const colors = toneColors(conclusion.tone);
  const conf = confidenceLabel(conclusion.confidence);

  return (
    <div
      data-conclusion-module={conclusion.moduleId}
      className={`rounded-xl border ${colors.border} bg-[#0B1120] overflow-hidden ${className}`}
    >
      {/* Verdict Header Row + Always-Visible Key Finding + Final Decision */}
      <div
        className={`${compact ? 'px-3.5 py-2.5' : 'px-4 py-3'} flex flex-col sm:flex-row sm:items-start justify-between gap-2.5`}
      >
        <div className="min-w-0 space-y-1.5 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
            <span className="font-bold text-[#F8FAFC]">{conclusion.title}</span>
            <span aria-hidden="true" className="text-[#475569]">
              ·
            </span>
            <span
              className={`font-mono font-extrabold text-[10px] tracking-wide px-1.5 py-0.5 rounded border ${colors.tagBg} ${colors.tagText}`}
            >
              {conclusion.verdictTag}
            </span>
            <span aria-hidden="true" className="text-[#475569]">
              ·
            </span>
            <span
              className={`font-mono font-extrabold text-[10px] tracking-wide px-1.5 py-0.5 rounded border ${decisionBadgeStyle(
                conclusion.finalDecision
              )}`}
            >
              FINAL: {conclusion.finalDecision}
            </span>
            <span aria-hidden="true" className="text-[#475569]">
              ·
            </span>
            <span className={`font-mono text-[11px] font-semibold ${conf.color}`}>
              {conf.text}
            </span>
          </div>
          <p className="text-xs text-[#F8FAFC] leading-relaxed">
            <span className="font-bold uppercase tracking-wider text-[10px] text-[#11CDEF] mr-1.5">
              Key Finding:
            </span>
            {conclusion.summary}
          </p>
          {conclusion.dataStatusNote && (
            <p className="text-[11px] text-[#FFD700] font-medium">
              Data note: {conclusion.dataStatusNote}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="self-start min-h-[32px] px-2.5 py-1 rounded-lg border border-[#283548] bg-[#111827] hover:bg-[#1E293B] text-[11px] font-bold text-[#94A3B8] hover:text-[#F8FAFC] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <span>{expanded ? 'Hide Risks & Confidence' : 'Risks & Confidence'}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Always-Visible Supporting Evidence, Main Contradiction, Trading Implication, and Next Action */}
      <div
        className={`${compact ? 'px-3.5 py-2.5' : 'px-4 py-3'} border-t border-[#1E293B] bg-[#090D1A]/75 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 text-xs`}
      >
        <div className="space-y-0.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
            Supporting Evidence
          </div>
          <p className="text-[#CBD5E1] leading-relaxed">{conclusion.detected}</p>
        </div>

        <div className="space-y-0.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#FB923C]">
            Main Contradiction / Uncertainty
          </div>
          <p className="text-[#FDE68A] leading-relaxed">{conclusion.contradiction}</p>
        </div>

        <div className="space-y-0.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#FFD700]">
            Trading Implication
          </div>
          <p className="text-[#E2E8F0] leading-relaxed">{conclusion.meaning}</p>
        </div>

        <div className="space-y-0.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#11CDEF]">
            Next Action
          </div>
          <p className="text-[#F8FAFC] font-medium leading-relaxed">{conclusion.nextAction}</p>
        </div>
      </div>

      {/* Expandable Key Positive, Risk/Limitation, and Evidence Confidence */}
      {expanded && (
        <div className="px-4 py-3 border-t border-[#1E293B] bg-[#090D1A]/95 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-[#00E676]">Key positive</div>
            <p className="text-[#CBD5E1] leading-relaxed">{conclusion.keyPositive}</p>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-bold text-[#FF3366]">Key risk or limitation</div>
            <p className="text-[#CBD5E1] leading-relaxed">{conclusion.keyRisk}</p>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-bold text-[#FFD700]">Evidence confidence</div>
            <p className="text-[#CBD5E1] leading-relaxed">
              <strong className={conf.color}>{conf.text}:</strong> {conclusion.confidenceReason}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Lightweight plain-English interpretation placed directly beneath charts and tables.
 */
export function InlineInsightCaption({
  insight,
  className = '',
}: {
  insight: InlineInsight;
  className?: string;
}) {
  const [showMore, setShowMore] = useState(false);
  const colors = toneColors(insight.tone);

  return (
    <div
      data-inline-insight={insight.id}
      className={`rounded-lg border border-[#1E293B] bg-[#090D1A]/85 px-3 py-2 text-xs space-y-1 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
          <span className="font-bold text-[#F8FAFC]">{insight.label}</span>
          <span aria-hidden="true" className="text-[#475569]">
            ·
          </span>
          <span className={`font-mono font-bold text-[10px] ${colors.tagText}`}>
            {insight.verdictTag}
          </span>
        </div>
        {insight.detail && (
          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className="text-[11px] font-semibold text-[#11CDEF] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showMore ? 'Less' : 'More context'}
          </button>
        )}
      </div>
      <p className="text-[11px] sm:text-xs text-[#CBD5E1] leading-relaxed">{insight.takeaway}</p>
      {showMore && insight.detail && (
        <p className="text-[11px] text-[#94A3B8] leading-relaxed pt-1 border-t border-[#1E293B]">
          {insight.detail}
        </p>
      )}
    </div>
  );
}

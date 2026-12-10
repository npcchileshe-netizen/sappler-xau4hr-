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

/**
 * Compact verdict bar with one-click expand revealing the complete 6-part
 * plain-English analytical breakdown (Detected, Meaning, Positive, Risk,
 * Recommended Next Action, and Evidence Confidence).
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
      {/* Compact Verdict Header Row */}
      <div
        className={`${compact ? 'px-3.5 py-2.5' : 'px-4 py-3'} flex flex-col sm:flex-row sm:items-center justify-between gap-2.5`}
      >
        <div className="min-w-0 space-y-1 flex-1">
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
            <span className={`font-mono text-[11px] font-semibold ${conf.color}`}>
              {conf.text}
            </span>
          </div>
          <p className="text-xs text-[#CBD5E1] leading-relaxed">{conclusion.summary}</p>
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
          className="self-start sm:self-center min-h-[36px] px-3 py-1.5 rounded-lg border border-[#283548] bg-[#111827] hover:bg-[#1E293B] text-[11px] font-bold text-[#11CDEF] hover:text-[#F8FAFC] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <span>{expanded ? 'Hide details' : 'Why & Next Step'}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Expandable 6-Part Plain-English Explanation */}
      {expanded && (
        <div className="px-4 py-3.5 border-t border-[#1E293B] bg-[#090D1A]/80 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-[#94A3B8]">What was detected</div>
            <p className="text-[#E2E8F0] leading-relaxed">{conclusion.detected}</p>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-bold text-[#94A3B8]">What it means</div>
            <p className="text-[#E2E8F0] leading-relaxed">{conclusion.meaning}</p>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-bold text-[#00E676]">Key positive</div>
            <p className="text-[#CBD5E1] leading-relaxed">{conclusion.keyPositive}</p>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-bold text-[#FF3366]">Key risk or limitation</div>
            <p className="text-[#CBD5E1] leading-relaxed">{conclusion.keyRisk}</p>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-bold text-[#11CDEF]">Recommended next action</div>
            <p className="text-[#F8FAFC] font-medium leading-relaxed">{conclusion.nextAction}</p>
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

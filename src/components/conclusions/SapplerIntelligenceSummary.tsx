import { useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';
import { computeRealTimeAtrReport } from '../../engine/argonAnalysisEngine';
import { buildAuthoritativeDashboardState } from '../../engine/authoritativeSnapshot';
import { buildMarketSnapshot } from '../../engine/marketSnapshot';
import { buildSapplerExecutiveSummary } from '../../engine/conclusions/executiveSummary';
import type { ConclusionTone, ConfidenceLevel } from '../../engine/conclusions/types';
import { TIMEFRAME_SPECS } from '../../types/argon';
import { ensureArray } from '../../utils/safeData';

function verdictBadgeClasses(verdict: 'BUY' | 'SELL' | 'WAIT'): string {
  if (verdict === 'BUY') return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40';
  if (verdict === 'SELL') return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40';
  return 'bg-[#FFD700]/12 text-[#FFD700] border-[#FFD700]/40';
}

function pillarStatusColor(tone: ConclusionTone): string {
  switch (tone) {
    case 'positive':
      return 'text-[#00E676]';
    case 'negative':
      return 'text-[#FF3366]';
    case 'caution':
      return 'text-[#FFD700]';
    case 'info':
      return 'text-[#11CDEF]';
    default:
      return 'text-[#CBD5E1]';
  }
}

function confidenceMeta(level: ConfidenceLevel): { label: string; color: string } {
  switch (level) {
    case 'HIGH':
      return { label: 'High confidence', color: 'text-[#00E676]' };
    case 'MODERATE':
      return { label: 'Moderate confidence', color: 'text-[#11CDEF]' };
    case 'LOW':
      return { label: 'Low confidence', color: 'text-[#FFD700]' };
    case 'INSUFFICIENT_DATA':
      return { label: 'Insufficient evidence', color: 'text-[#94A3B8]' };
  }
}

export interface SapplerIntelligenceSummaryProps {
  /** 'full' = prominent Dashboard executive summary card; 'strip' = compact collapsible top strip for other screens */
  variant: 'full' | 'strip';
}

export function SapplerIntelligenceSummary({ variant }: SapplerIntelligenceSummaryProps) {
  const instruments = useArgonStore((s) => s.instruments);
  const selectedTimeframe = useArgonStore((s) => s.selectedTimeframe);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const news = useArgonStore((s) => s.news);
  const connectionState = useArgonStore((s) => s.connectionState);
  const xauAnalysisReport = useArgonStore((s) => s.xauAnalysisReport);
  const instrumentAvailability = useArgonStore((s) => s.instrumentAvailability);
  const riskSettings = useArgonStore((s) => s.riskSettings);
  const intelligenceEngineMode = useArgonStore((s) => s.intelligenceEngineMode);
  const setActiveScreen = useArgonStore((s) => s.setActiveScreen);

  const [stripExpanded, setStripExpanded] = useState(false);
  const [pillarsExpanded, setPillarsExpanded] = useState(false);

  const summary = useMemo(() => {
    const safeInstruments = ensureArray(instruments);
    const xauInst =
      safeInstruments.find((i) => i.symbol === 'XAU/USD') ?? safeInstruments[0] ?? null;
    if (!xauInst) {
      return buildSapplerExecutiveSummary({
        authoritative: null,
        report: null,
        snapshot: null,
        newsItems: ensureArray(news),
      });
    }

    const safeCache = seriesCache ?? {};
    const tfInterval = TIMEFRAME_SPECS[selectedTimeframe]?.apiInterval ?? '4h';
    const candles =
      safeCache[`XAU/USD_${tfInterval}`]?.candles ??
      safeCache['XAU/USD_4h']?.candles ??
      safeCache['XAU/USD_1h']?.candles ??
      safeCache['XAU/USD_1day']?.candles ??
      [];

    const atrReport = computeRealTimeAtrReport({
      instrument: xauInst,
      timeframe: selectedTimeframe,
      period: 14,
      candles,
      seriesCache: safeCache,
      riskSettings,
    });

    const activeXauReport =
      xauAnalysisReport && xauAnalysisReport.symbol === 'XAU/USD' ? xauAnalysisReport : null;

    const snapshot =
      activeXauReport?.marketSnapshot ??
      buildMarketSnapshot({
        symbol: 'XAU/USD',
        seriesCache: safeCache,
        activeTimeframe: selectedTimeframe,
        preferredProvider: activeXauReport?.primarySourceProvider ?? null,
        connectionState,
        verifiedSpotRecord: instrumentAvailability?.['XAU/USD'] ?? null,
      });

    const authoritative = buildAuthoritativeDashboardState({
      instrument: xauInst,
      selectedTimeframe,
      report: activeXauReport,
      snapshot,
      atrReport,
      connectionState,
      intelligenceEngineMode,
    });

    return buildSapplerExecutiveSummary({
      authoritative,
      report: activeXauReport,
      snapshot,
      newsItems: ensureArray(news),
    });
  }, [
    instruments,
    selectedTimeframe,
    seriesCache,
    news,
    connectionState,
    xauAnalysisReport,
    instrumentAvailability,
    riskSettings,
    intelligenceEngineMode,
  ]);

  const conf = confidenceMeta(summary.confidence);
  const overallPillar = summary.pillars[0];
  const newsPillar = summary.pillars[6];

  if (variant === 'strip') {
    return (
      <section
        aria-label="SAPPler Intelligence Summary Strip"
        className="mb-4 rounded-xl border border-[#283548] bg-[#111827] overflow-hidden"
      >
        <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 text-xs">
            <span className="inline-flex items-center gap-1.5 font-extrabold text-[#F8FAFC] whitespace-nowrap">
              <ShieldCheck className="w-3.5 h-3.5 text-[#FFD700] shrink-0" />
              <span>SAPPler Intelligence Summary</span>
            </span>
            <span aria-hidden="true" className="text-[#475569]">
              ·
            </span>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded border font-mono text-[11px] font-extrabold ${verdictBadgeClasses(
                summary.verdict
              )}`}
            >
              {summary.verdict}
            </span>
            <span className="text-[#CBD5E1] font-medium truncate max-w-[440px]">
              {overallPillar.status} · News: {newsPillar.status}
            </span>
            <span aria-hidden="true" className="hidden md:inline text-[#475569]">
              ·
            </span>
            <span className={`hidden md:inline font-mono text-[11px] ${conf.color}`}>
              {conf.label}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setStripExpanded((v) => !v)}
              aria-expanded={stripExpanded}
              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#283548] bg-[#090D1A] hover:bg-[#1E293B] text-[11px] font-bold text-[#11CDEF] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <span>{stripExpanded ? 'Collapse Brief' : 'Expand Brief'}</span>
              {stripExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {stripExpanded && (
          <div className="px-4 py-3.5 border-t border-[#1E293B] bg-[#0B1120] space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p className="text-xs sm:text-[13px] text-[#E2E8F0] leading-relaxed max-w-4xl">
                {summary.plainEnglishConclusion}
              </p>
              <button
                type="button"
                onClick={() => setActiveScreen('DASHBOARD')}
                className="text-xs font-bold text-[#FFD700] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Open Dashboard</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {summary.pillars.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg border border-[#1E293B] bg-[#090D1A] px-3 py-2 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[#94A3B8] font-semibold">{p.label}</span>
                    <span className={`font-mono font-bold ${pillarStatusColor(p.tone)}`}>
                      {p.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#CBD5E1] leading-snug">{p.detail}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 pt-2 border-t border-[#1E293B] text-xs">
              <div>
                <span className="text-[11px] font-bold text-[#00E676] block">Key positive</span>
                <span className="text-[#CBD5E1]">{summary.keyPositive}</span>
              </div>
              <div>
                <span className="text-[11px] font-bold text-[#FB923C] block">Main contradiction</span>
                <span className="text-[#FDE68A]">{summary.mainContradiction}</span>
              </div>
              <div>
                <span className="text-[11px] font-bold text-[#FF3366] block">Key risk</span>
                <span className="text-[#CBD5E1]">{summary.keyRisk}</span>
              </div>
              <div>
                <span className="text-[11px] font-bold text-[#11CDEF] block">Next action</span>
                <span className="text-[#F8FAFC] font-medium">{summary.nextAction}</span>
              </div>
            </div>
          </div>
        )}
      </section>
    );
  }

  // Full Executive Summary Card for Dashboard
  return (
    <section
      aria-label="SAPPler Intelligence Summary"
      className="rounded-xl border border-[#283548] bg-[#111827] overflow-hidden"
    >
      <div className="p-4 sm:p-5 space-y-4">
        {/* Executive Header & Final Conclusion Verdict */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3.5 border-b border-[#1E293B]">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-[#FFD700]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>SAPPler Intelligence Summary</span>
              </span>
              <span aria-hidden="true" className="text-[#475569]">
                ·
              </span>
              <span className="font-mono text-[11px] text-[#94A3B8]">{summary.symbol}</span>
              <span aria-hidden="true" className="text-[#475569]">
                ·
              </span>
              <span className={`font-mono text-[11px] font-semibold ${conf.color}`}>
                {conf.label}
              </span>
            </div>
            <h2 className="text-sm sm:text-base font-extrabold text-[#F8FAFC] leading-snug">
              {summary.headline}
            </h2>
            <p className="text-xs sm:text-[13px] text-[#CBD5E1] leading-relaxed max-w-4xl">
              {summary.plainEnglishConclusion}
            </p>
          </div>

          <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
            <div className="text-right">
              <div className="text-[10px] font-mono text-[#64748B] uppercase tracking-wider">
                Overall Conclusion
              </div>
              <span
                className={`mt-1 inline-flex items-center justify-center min-w-[88px] px-4 py-1.5 rounded-lg border text-base sm:text-lg font-mono font-extrabold tracking-wide ${verdictBadgeClasses(
                  summary.verdict
                )}`}
              >
                {summary.verdict}
              </span>
            </div>
          </div>
        </div>

        {/* 8-Pillar Verified Evidence Matrix */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {summary.pillars.map((pillar) => (
            <div
              key={pillar.id}
              className="rounded-lg border border-[#1E293B] bg-[#0B1120] px-3 py-2.5 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#94A3B8]">{pillar.label}</span>
                <span
                  className={`font-mono text-[11px] font-bold text-right ${pillarStatusColor(
                    pillar.tone
                  )}`}
                >
                  {pillar.status}
                </span>
              </div>
              <p className="text-[11px] text-[#CBD5E1] leading-snug">{pillar.detail}</p>
            </div>
          ))}
        </div>

        {/* Positive / Contradiction / Risk / Recommended Next Action Strip + Expandable Integrity Details */}
        <div className="pt-3 border-t border-[#1E293B] space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="text-[11px] font-bold text-[#00E676]">Most important positive</div>
              <p className="text-[#CBD5E1] leading-relaxed">{summary.keyPositive}</p>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] font-bold text-[#FB923C]">Main contradiction</div>
              <p className="text-[#FDE68A] leading-relaxed">{summary.mainContradiction}</p>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] font-bold text-[#FF3366]">Most important risk</div>
              <p className="text-[#CBD5E1] leading-relaxed">{summary.keyRisk}</p>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] font-bold text-[#11CDEF]">Recommended next action</div>
              <p className="text-[#F8FAFC] font-medium leading-relaxed">{summary.nextAction}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1E293B]/70 text-[11px]">
            <span className="font-mono text-[#94A3B8]">{summary.dataIntegrityNote}</span>
            <button
              type="button"
              onClick={() => setPillarsExpanded((v) => !v)}
              className="inline-flex items-center gap-1 font-bold text-[#11CDEF] hover:text-[#F8FAFC] whitespace-nowrap cursor-pointer"
            >
              <span>{pillarsExpanded ? 'Hide confidence basis' : 'Confidence & verification basis'}</span>
              {pillarsExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {pillarsExpanded && (
            <div className="rounded-lg border border-[#1E293B] bg-[#090D1A] px-3 py-2.5 text-xs text-[#CBD5E1] space-y-1">
              <div>
                <strong className={conf.color}>{conf.label}:</strong> {summary.confidenceReason}
              </div>
              <div className="text-[11px] text-[#94A3B8]">
                Generated locally from verified terminal calculations with zero artificial signals.
                When evidence is incomplete, stale, or contradictory, the final verdict is locked to
                WAIT.
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

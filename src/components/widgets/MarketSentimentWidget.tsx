import { useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';
import type { SentimentBias } from '../../types/argon';

function getSignalCardVisual(bias: SentimentBias, confidence: number) {
  if (bias === 'BULLISH') {
    if (confidence < 62) {
      return {
        label: 'Caution / Developing Bullish',
        badgeClass: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40',
        dotClass: 'bg-[#FFD700]',
        strengthLabel: 'Developing',
      };
    }
    return {
      label: 'Bullish',
      badgeClass: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40',
      dotClass: 'bg-[#00E676]',
      strengthLabel: confidence >= 80 ? 'Strong' : 'Moderate',
    };
  }
  if (bias === 'BEARISH') {
    if (confidence < 62) {
      return {
        label: 'Caution / Developing Bearish',
        badgeClass: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40',
        dotClass: 'bg-[#FFD700]',
        strengthLabel: 'Developing',
      };
    }
    return {
      label: 'Bearish',
      badgeClass: 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40',
      dotClass: 'bg-[#FF3366]',
      strengthLabel: confidence >= 80 ? 'Strong' : 'Moderate',
    };
  }
  return {
    label: 'Neutral / Insufficient Confirmation',
    badgeClass: 'bg-[#64748B]/20 text-[#94A3B8] border-[#64748B]/40',
    dotClass: 'bg-[#94A3B8]',
    strengthLabel: 'Neutral',
  };
}

export function MarketSentimentWidget() {
  const sentimentState = useArgonStore((s) => s.sentimentState);
  const runSentimentScan = useArgonStore((s) => s.runSentimentScan);
  const setSelectedSymbol = useArgonStore((s) => s.setSelectedSymbol);
  const setActiveScreen = useArgonStore((s) => s.setActiveScreen);

  const [customHeadline, setCustomHeadline] = useState('');
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [showMacroDrawer, setShowMacroDrawer] = useState(false);

  const isLoading = sentimentState.status === 'loading';
  const report = sentimentState.status === 'success' ? sentimentState.report : null;

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customHeadline.trim()) return;
    void runSentimentScan(customHeadline.trim());
    setCustomHeadline('');
  };

  const toggleCard = (sym: string) => {
    setExpandedCards((prev) => ({ ...prev, [sym]: !prev[sym] }));
  };

  const overallVisual = report
    ? getSignalCardVisual(report.overallBias, report.overallConfidence)
    : null;

  return (
    <section className="rounded-xl border border-[#1E283D] bg-[#111827] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#1E283D] bg-[#0F172A]/60 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#5E72E4]/15 border border-[#5E72E4]/35 flex items-center justify-center">
            <Brain className="w-4 h-4 text-[#11CDEF]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-extrabold tracking-tight text-[#F8FAFC]">
                Multi-Asset Signal &amp; Sentiment Cards
              </h2>
              {report && overallVisual && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${overallVisual.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${overallVisual.dotClass}`} />
                  Macro: {overallVisual.label} ({report.overallConfidence}%)
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#94A3B8]">
              Compact signal cards • Click &ldquo;View Analysis&rdquo; on any asset for detailed breakdown
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMacroDrawer((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[11px] font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            <span>{showMacroDrawer ? 'Hide Macro Scanner' : 'Macro Scanner & Headlines'}</span>
            {showMacroDrawer ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            disabled={isLoading}
            onClick={() => void runSentimentScan()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] disabled:opacity-50 text-[#F8FAFC] text-xs font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#11CDEF] ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isLoading ? 'Scanning...' : 'Refresh Signals'}</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Concise Macro One-Liner */}
        {report ? (
          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <p className="text-[#CBD5E1] flex-1">{report.macroSummary}</p>
            <span className="font-mono text-[11px] text-[#11CDEF] shrink-0">
              {report.analyzedHeadlineCount} Headlines Analyzed
            </span>
          </div>
        ) : (
          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] px-3.5 py-2.5 text-xs text-[#94A3B8]">
            {sentimentState.status === 'error'
              ? `Sentiment status: ${sentimentState.message}`
              : 'Click "Refresh Signals" to run the multi-asset macro sentiment scan.'}
          </div>
        )}

        {/* 6 Compact Signal Cards (Section 4 Specification) */}
        {report && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {report.assets.map((sig) => {
              const vis = getSignalCardVisual(sig.sentiment, sig.confidencePercent);
              const isExpanded = Boolean(expandedCards[sig.symbol]);
              return (
                <div
                  key={sig.symbol}
                  className="rounded-xl border border-[#1E283D] bg-[#0B1120] p-3.5 flex flex-col justify-between gap-2.5 transition-colors hover:border-[#283548]"
                >
                  <div className="space-y-2">
                    {/* Top Row: Asset Name + Direction Badge */}
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSymbol(sig.symbol);
                          setActiveScreen('ANALYTICS');
                        }}
                        className="font-mono text-sm font-extrabold text-[#F8FAFC] hover:text-[#11CDEF] transition-colors cursor-pointer"
                      >
                        {sig.symbol}
                      </button>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${vis.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${vis.dotClass}`} />
                        {vis.label}
                      </span>
                    </div>

                    {/* Confidence & Signal Strength Row */}
                    <div className="flex items-center justify-between text-[11px] font-mono bg-[#111827] border border-[#1E283D] rounded-lg px-2.5 py-1.5">
                      <span className="text-[#94A3B8]">
                        Confidence: <strong className="text-[#F8FAFC]">{sig.confidencePercent}%</strong>
                      </span>
                      <span className="text-[#94A3B8]">
                        Strength:{' '}
                        <strong className="text-[#11CDEF]">
                          {vis.strengthLabel} ({sig.score > 0 ? '+' : ''}
                          {sig.score})
                        </strong>
                      </span>
                    </div>

                    {/* One-line explanation */}
                    <p className="text-xs text-[#CBD5E1] line-clamp-2 leading-relaxed">
                      {sig.keyDriver}
                    </p>
                  </div>

                  {/* Expandable "View Analysis" Section */}
                  <div className="pt-2 border-t border-[#1E283D] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleCard(sig.symbol)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#11CDEF] hover:underline cursor-pointer"
                      >
                        <span>{isExpanded ? 'Hide Details' : 'View Analysis'}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSymbol(sig.symbol);
                          setActiveScreen('ANALYTICS');
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                      >
                        <span>Full Terminal</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-2.5 space-y-1.5 text-[11px]">
                        <div className="text-[#F8FAFC] font-medium leading-relaxed">
                          {sig.keyDriver}
                        </div>
                        <div className="text-[10px] font-mono text-[#94A3B8] pt-1 border-t border-[#1E283D]">
                          Primary Catalyst:{' '}
                          <span className="text-[#FFD700]">{sig.headlineReference}</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Expandable Macro Headline Scanner & Analyzed Headlines */}
        {showMacroDrawer && (
          <div className="pt-3 border-t border-[#1E283D] space-y-3">
            <form onSubmit={handleCustomSubmit} className="flex gap-2">
              <div className="relative flex-1">
                <Sparkles className="w-3.5 h-3.5 text-[#11CDEF] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={customHeadline}
                  onChange={(e) => setCustomHeadline(e.target.value)}
                  placeholder="Inject custom macro headline (e.g., 'Fed signals rate pause as CPI cools')..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#090D1A] border border-[#1E283D] text-xs text-[#F8FAFC] placeholder-[#64748B] focus:outline-none focus:border-[#11CDEF]"
                />
              </div>
              <button
                type="submit"
                disabled={isLoading || !customHeadline.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] disabled:opacity-40 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Analyze</span>
              </button>
            </form>

            {report && report.analyzedHeadlines.length > 0 && (
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  Analyzed Macro Headlines ({report.analyzedHeadlines.length})
                </div>
                <ul className="space-y-1 text-[11px] text-[#94A3B8]">
                  {report.analyzedHeadlines.slice(0, 5).map((h, i) => (
                    <li key={i} className="truncate">
                      • {h}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

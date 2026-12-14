import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BellPlus,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  DownloadCloud,
  Layers,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';
import { formatPrice, formatRawPrice, formatUsd } from '../../engine/calculations';
import {
  NARRATIVE_ENGINE_VERSION,
  buildNarrativeInputVersionKey,
  generateMarketNarrative,
} from '../../services/narrativeEngine';
import type {
  AiMarketCommentaryResponse,
  ConfluenceCheckStatus,
  DirectionalSetupScenario,
  MtfTimeframeCode,
  TradeDecisionClassification,
} from '../../engine/intelligence/types';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import {
  buildAmdConclusion,
  buildEmaConclusion,
  buildLiquidityConclusion,
  buildMarketStructureConclusion,
  buildMultiTimeframeConclusion,
  buildSupportResistanceConclusion,
  buildTradeSetupConclusion,
} from '../../engine/conclusions/marketConclusions';

interface UnifiedIntelligencePanelProps {
  compactDefault?: boolean;
}

const MTF_ORDER: ReadonlyArray<MtfTimeframeCode> = ['D1', 'H4', 'H1', 'M30', 'M15', 'M5'];

function decisionTone(decision: TradeDecisionClassification): {
  text: string;
  bg: string;
  border: string;
} {
  switch (decision) {
    case 'BUY_CONDITIONAL':
      return {
        text: 'text-[#00E676]',
        bg: 'bg-[#00E676]/10',
        border: 'border-[#00E676]/40',
      };
    case 'SELL_CONDITIONAL':
      return {
        text: 'text-[#FF3366]',
        bg: 'bg-[#FF3366]/10',
        border: 'border-[#FF3366]/40',
      };
    case 'WAIT_AWAITING_CONFIRMATION':
      return {
        text: 'text-[#FFD700]',
        bg: 'bg-[#FFD700]/10',
        border: 'border-[#FFD700]/40',
      };
    case 'NO_TRADE_UNCLEAR_MARKET':
      return {
        text: 'text-[#94A3B8]',
        bg: 'bg-[#1E293B]/60',
        border: 'border-[#334155]',
      };
  }
}

function checkStatusMeta(status: ConfluenceCheckStatus): {
  label: string;
  color: string;
} {
  switch (status) {
    case 'PASSED':
      return { label: 'PASS', color: 'text-[#00E676]' };
    case 'DEVELOPING':
      return { label: 'DEVELOPING', color: 'text-[#FFD700]' };
    case 'FAILED':
      return { label: 'FAIL', color: 'text-[#FF3366]' };
    case 'UNAVAILABLE':
      return { label: 'UNAVAILABLE', color: 'text-[#64748B]' };
  }
}

function biasColor(bias: string): string {
  if (bias === 'BULLISH') return 'text-[#00E676]';
  if (bias === 'BEARISH') return 'text-[#FF3366]';
  if (bias === 'UNLOADED' || bias === 'UNCLEAR') return 'text-[#64748B]';
  return 'text-[#FFD700]';
}

export function UnifiedIntelligencePanel({ compactDefault = false }: UnifiedIntelligencePanelProps) {
  const {
    instruments,
    selectedSymbol,
    xauAnalysisReport,
    intelligenceEngineMode,
    aiCommentaryCache,
    aiCommentaryLoading,
    aiCommentaryError,
    mtfLoadingMissing,
    setIntelligenceEngineMode,
    rollbackToLegacyEngine,
    generateAiMarketCommentary,
    loadMissingMtfTimeframes,
    addSetupToSurveillance,
    sendSetupToRiskDesk,
    setActiveScreen,
  } = useArgonStore();

  const [showConfluenceDetails, setShowConfluenceDetails] = useState(false);
  const [showLevel2, setShowLevel2] = useState(!compactDefault);
  const [showLevel3, setShowLevel3] = useState(false);
  const [showTenPoint, setShowTenPoint] = useState(false);
  const [showElevenPoint, setShowElevenPoint] = useState(false);
  const [expandedDashboardCards, setExpandedDashboardCards] = useState<Record<number, boolean>>({});
  const [expandedStages, setExpandedStages] = useState<Record<number, boolean>>({
    1: true,
    7: true,
  });

  const instrument = useMemo(
    () => instruments.find((i) => i.symbol === selectedSymbol) ?? instruments[0],
    [instruments, selectedSymbol]
  );
  const dp = instrument?.decimalPlaces ?? 2;

  const intel = xauAnalysisReport?.intelligence;
  const ms = intel?.marketStructure;
  const sr = intel?.supportResistance;
  const liq = intel?.liquidity;
  const amd = intel?.amd;
  const mtf = intel?.multiTimeframe;
  const ts = intel?.tradeSetup;
  const shadow = intel?.shadowComparison;

  // Strictly match current report's version key; auto-compute locally if cache key differs so stale narratives can never display
  const currentVersionKey = useMemo(
    () => (xauAnalysisReport ? buildNarrativeInputVersionKey(xauAnalysisReport) : null),
    [xauAnalysisReport]
  );

  const aiCommentary: AiMarketCommentaryResponse | null = useMemo(() => {
    if (!xauAnalysisReport || !currentVersionKey) return null;
    const cached = aiCommentaryCache[currentVersionKey];
    if (cached && cached.inputVersionKey === currentVersionKey) {
      return cached;
    }
    return generateMarketNarrative(xauAnalysisReport, { forceRefresh: false });
  }, [xauAnalysisReport, currentVersionKey, aiCommentaryCache]);

  if (!xauAnalysisReport || !intel || !ts || !ms || !sr || !liq || !amd || !mtf || !aiCommentary) {
    return (
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#FFD700]">
              Unified Trading Intelligence · Modules 1–7
            </p>
            <h2 className="text-sm font-bold text-[#F8FAFC] mt-0.5">
              Awaiting verified candle history for {selectedSymbol}
            </h2>
          </div>
          <span className="text-xs font-mono text-[#64748B]">STANDBY</span>
        </div>
      </section>
    );
  }

  const tone = decisionTone(ts.decision);
  const isWaitOrNoTrade =
    ts.decision === 'WAIT_AWAITING_CONFIRMATION' || ts.decision === 'NO_TRADE_UNCLEAR_MARKET';
  const activeScenario: DirectionalSetupScenario =
    ts.preferredDirection === 'BEARISH' ? ts.bearishScenario : ts.bullishScenario;
  const provenance = intel.provenance;
  const indReady = intel.indicatorReadiness;
  const unifiedSR = intel.unifiedSR;
  const integrity = aiCommentary.integrity;
  const tenPoint = aiCommentary.tenPointSummary;

  const toggleStage = (stageNum: number) => {
    setExpandedStages((prev) => ({ ...prev, [stageNum]: !prev[stageNum] }));
  };

  const toggleDashboardCard = (stageNum: number) => {
    setExpandedDashboardCards((prev) => ({ ...prev, [stageNum]: !prev[stageNum] }));
  };

  const setAllStages = (open: boolean) => {
    const next: Record<number, boolean> = {};
    for (let i = 1; i <= 8; i++) next[i] = open;
    setExpandedStages(next);
  };

  return (
    <section
      aria-label="Unified Trading Intelligence and Market Commentary"
      className="bg-[#111827] border border-[#283548] rounded-xl overflow-hidden"
    >
      {/* ===================================================================
          LEVEL 1 — QUICK VIEW: RECOMMENDATION HEADER & ACTION BAR
         =================================================================== */}
      <div className="p-4 sm:p-5 space-y-4">
        {/* Top Row: Identity, Engine Mode & Primary Actions */}
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#1E293B]">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-[#94A3B8]">
              <span className="font-extrabold uppercase tracking-wider text-[#FFD700]">
                Phase 3 Trading Intelligence
              </span>
              <span>·</span>
              <span>{provenance?.symbol ?? ts.symbol}</span>
              <span>·</span>
              <span className="text-[#11CDEF] font-bold">
                Source TF: {provenance?.sourceTimeframe ?? ts.timeframe}
              </span>
              <span>·</span>
              <span className="tabular-nums text-[#F8FAFC]">
                {formatPrice(xauAnalysisReport.currentPrice, dp)}
              </span>
              <span>·</span>
              <span>{provenance?.provider ?? xauAnalysisReport.primarySourceProvider}</span>
              {provenance && (
                <>
                  <span>·</span>
                  <span className="tabular-nums">
                    {provenance.confirmedCandleCount} closed bars ({provenance.availabilityStatus})
                  </span>
                </>
              )}
              {provenance?.lastCandleTimestampUtc && (
                <>
                  <span>·</span>
                  <span className="text-[#64748B]">Last bar {provenance.lastCandleTimestampUtc}</span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-0.5">
              <span
                className={`inline-flex items-center px-2.5 py-1 rounded-md border text-xs font-mono font-extrabold tracking-wide ${tone.bg} ${tone.border} ${tone.text}`}
              >
                {ts.decisionLabel}
              </span>
              <span className="text-xs font-mono text-[#94A3B8]">
                Opportunity:{' '}
                <strong
                  className={
                    ts.opportunityClassification === 'CONFIRMED_SETUP'
                      ? 'text-[#00E676]'
                      : ts.opportunityClassification === 'DEVELOPING_SETUP'
                        ? 'text-[#FFD700]'
                        : 'text-[#CBD5E1]'
                  }
                >
                  {ts.opportunityClassificationLabel ?? ts.opportunityStatus}
                </strong>
                {' · '}Bias:{' '}
                <strong className={biasColor(ts.preferredDirection)}>
                  {ts.preferredDirection}
                </strong>
                {' · '}MTF:{' '}
                <strong className="text-[#11CDEF]">
                  {mtf.disagreementAnalysis?.label ?? mtf.coverageStatus.replace(/_/g, ' ')}
                </strong>
              </span>
            </div>
          </div>

          {/* Interactive Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {mtf.missingCoreTimeframes.length > 0 && (
              <button
                type="button"
                disabled={mtfLoadingMissing}
                onClick={() => void loadMissingMtfTimeframes()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#11CDEF]/40 text-[#11CDEF] text-xs font-mono font-bold transition-colors disabled:opacity-50 cursor-pointer"
                title="Fetch only unloaded core MTF series (H4/H1/M15) from cached/live REST provider"
              >
                <DownloadCloud className={`w-3.5 h-3.5 ${mtfLoadingMissing ? 'animate-spin' : ''}`} />
                {mtfLoadingMissing
                  ? 'Loading TFs...'
                  : `Load Missing TFs (${mtf.missingCoreTimeframes.join(', ')})`}
              </button>
            )}

            <button
              type="button"
              disabled={aiCommentaryLoading}
              onClick={() => void generateAiMarketCommentary(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              title="Re-run deterministic rule-based narrative generation against the latest verified analytical snapshot"
            >
              {aiCommentaryLoading ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {aiCommentaryLoading ? 'Refreshing...' : 'Refresh Narrative'}
            </button>

            {compactDefault && (
              <button
                type="button"
                onClick={() => setActiveScreen('ANALYTICS')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-xs font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
              >
                Full Analysis
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Part 1 Explicit H4 Unavailability Notice */}
        {mtf.h4UnavailableNotice && (
          <div className="rounded-lg border border-[#FFD700]/40 bg-[#FFD700]/10 px-3 py-2 flex items-start gap-2 text-xs text-[#FFD700]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{mtf.h4UnavailableNotice}</span>
          </div>
        )}

        {/* Part 4 News Data Unavailable Banner */}
        {ts.newsRisk.newsUnavailableBanner && (
          <div className="rounded-lg border border-[#334155] bg-[#0F172A] px-3 py-2 flex items-start justify-between gap-2 text-xs text-[#CBD5E1]">
            <div className="flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-[#FFD700] shrink-0 mt-0.5" />
              <span>
                <strong className="font-mono text-[#FFD700]">NEWS DATA UNAVAILABLE</strong> —{' '}
                {ts.newsRisk.freshnessLabel}
                {ts.newsRisk.filteredOutCount > 0
                  ? ` (${ts.newsRisk.filteredOutCount} irrelevant non-gold/lifestyle article(s) filtered out.)`
                  : ''}
              </span>
            </div>
          </div>
        )}

        {/* Part 5 Indicator Readiness & Part 2 Unified 4-Tier S&R Compact Strip */}
        {(indReady || unifiedSR) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px] font-mono">
            {indReady && (
              <div className="rounded-lg border border-[#1E293B] bg-[#090D1A] px-3 py-2 space-y-1">
                <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                  <span>Indicator Readiness ({indReady.sourceTimeframe})</span>
                  <span className="text-[#64748B]">Vol Conf: DISABLED (OTC)</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                  {[indReady.ema20, indReady.ema50, indReady.atr14, indReady.volume].map((ind) => (
                    <div key={ind.name}>
                      <span className="text-[#64748B] block text-[10px]">{ind.name}</span>
                      <span
                        className={`font-bold ${
                          ind.readiness === 'READY'
                            ? 'text-[#00E676]'
                            : ind.readiness === 'WARMING_UP'
                              ? 'text-[#FFD700]'
                              : 'text-[#94A3B8]'
                        }`}
                      >
                        {ind.readiness}
                      </span>
                      <span className="block text-[10px] text-[#64748B]">
                        {ind.name === 'VOLUME'
                          ? 'UNAVAILABLE'
                          : `${ind.completedCandlesUsed}/${ind.minRequiredBars} bars`}
                      </span>
                    </div>
                  ))}
                </div>
                {indReady.emaAlignmentCaveat && (
                  <p className="text-[11px] font-sans text-[#FFD700] pt-0.5">
                    {indReady.emaAlignmentCaveat}
                  </p>
                )}
              </div>
            )}

            {unifiedSR && (
              <div className="rounded-lg border border-[#1E293B] bg-[#090D1A] px-3 py-2 space-y-1">
                <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                  <span>Unified 4-Tier S&amp;R ({unifiedSR.sourceTimeframe})</span>
                  <span className="text-[#64748B]">
                    +{unifiedSR.minorZoneCount} minor · {unifiedSR.manualLevelCount} manual
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                  <div>
                    <span className="text-[#64748B] block text-[10px]">Nearest Sup</span>
                    <span className="text-[#00E676] font-bold">
                      {unifiedSR.nearestSupport.price !== null
                        ? formatRawPrice(unifiedSR.nearestSupport.price, dp)
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block text-[10px]">Major Sup</span>
                    <span className="text-[#00E676] font-bold">
                      {unifiedSR.majorSupport.price !== null
                        ? formatRawPrice(unifiedSR.majorSupport.price, dp)
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block text-[10px]">Nearest Res</span>
                    <span className="text-[#FF3366] font-bold">
                      {unifiedSR.nearestResistance.price !== null
                        ? formatRawPrice(unifiedSR.nearestResistance.price, dp)
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block text-[10px]">Major Res</span>
                    <span className="text-[#FF3366] font-bold">
                      {unifiedSR.majorResistance.price !== null
                        ? formatRawPrice(unifiedSR.majorResistance.price, dp)
                        : '—'}
                    </span>
                  </div>
                </div>
                {unifiedSR.reconciliationNote && (
                  <p className="text-[11px] font-sans text-[#94A3B8] pt-0.5">
                    {unifiedSR.reconciliationNote}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Key Metric Strip (Clean hairline columns, tabular-nums, zero nested card clutter) */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-x-5 gap-y-3 py-1 border-b border-[#1E293B] pb-4">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Confluence Score
            </div>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-lg font-mono font-extrabold tabular-nums text-[#F8FAFC]">
                {ts.confluence.passedCount}/{ts.confluence.totalChecks}
              </span>
              <span className="text-[11px] font-mono font-bold text-[#FFD700]">
                {ts.confluence.tier}
              </span>
            </div>
            <div className="text-[10px] font-mono tabular-nums text-[#94A3B8]">
              Ess {ts.confluence.essentialPassed ?? 0}/{ts.confluence.essentialTotal ?? 4} · Sup{' '}
              {ts.confluence.supportingPassed ?? 0}/{ts.confluence.supportingTotal ?? 3}
            </div>
            <button
              type="button"
              onClick={() => setShowConfluenceDetails((v) => !v)}
              className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[#11CDEF] hover:underline cursor-pointer"
            >
              {showConfluenceDetails ? 'Hide 7 checks' : 'Inspect 7 checks'}
              {showConfluenceDetails ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          </div>

          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              {isWaitOrNoTrade ? 'Scenario Zones (WAIT)' : `Preferred Setup (${activeScenario.direction})`}
            </div>
            {isWaitOrNoTrade ? (
              <>
                <div className="text-xs font-mono font-bold tabular-nums text-[#00E676] mt-1">
                  BUY {formatRawPrice(ts.bullishScenario.entryZoneMin, dp)}–
                  {formatRawPrice(ts.bullishScenario.entryZoneMax, dp)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#FF3366]">
                  SELL {formatRawPrice(ts.bearishScenario.entryZoneMin, dp)}–
                  {formatRawPrice(ts.bearishScenario.entryZoneMax, dp)}
                </div>
                <div className="text-[10px] font-mono tabular-nums text-[#94A3B8] mt-0.5">
                  Ref {formatRawPrice(activeScenario.entryReferencePrice, dp)} ·{' '}
                  {activeScenario.riskRewardTp1.toFixed(2)}R
                  {activeScenario.riskRewardAtSpot !== null &&
                  activeScenario.riskRewardAtSpot !== undefined
                    ? ` (Spot ${activeScenario.riskRewardAtSpot.toFixed(2)}R)`
                    : ''}
                </div>
              </>
            ) : (
              <>
                <div className="text-xs font-mono font-bold tabular-nums text-[#F8FAFC] mt-1">
                  Zone {formatRawPrice(activeScenario.entryZoneMin, dp)}–
                  {formatRawPrice(activeScenario.entryZoneMax, dp)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#94A3B8]">
                  Ref {formatRawPrice(activeScenario.entryReferencePrice, dp)} · SL{' '}
                  {formatRawPrice(activeScenario.stopLoss, dp)} · TP1{' '}
                  {formatRawPrice(activeScenario.tp1, dp)} ({activeScenario.riskRewardTp1.toFixed(2)}R)
                </div>
              </>
            )}
            {activeScenario.obstructingZoneWarning && (
              <div className="text-[10px] font-semibold text-[#FFD700] mt-0.5 leading-snug">
                {activeScenario.obstructingZoneWarning}
              </div>
            )}
          </div>

          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              AMD &amp; Structure
            </div>
            <div className="text-xs font-mono font-bold text-[#F8FAFC] mt-1 truncate">
              {amd.classification.replace(/_/g, ' ')}
            </div>
            <div className="text-[11px] font-mono text-[#94A3B8] truncate">
              {ms.summaryLabel}
            </div>
          </div>

          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Economic Event Risk
            </div>
            <div
              className={`text-xs font-mono font-extrabold mt-1 truncate ${
                ts.newsRisk.regime === 'ACTIVE_RESTRICTION' || ts.newsRisk.riskLevel === 'HIGH'
                  ? 'text-[#FF3366]'
                  : ts.newsRisk.regime === 'HIGH_IMPACT_APPROACHING' ||
                      ts.newsRisk.regime === 'ELEVATED_VOLATILITY' ||
                      ts.newsRisk.riskLevel === 'ELEVATED' ||
                      !ts.newsRisk.hasStructuredCalendar
                    ? 'text-[#FFD700]'
                    : 'text-[#00E676]'
              }`}
            >
              {ts.newsRisk.hasStructuredCalendar
                ? ts.newsRisk.regimeLabel ?? ts.newsRisk.riskLevel
                : 'CALENDAR UNVERIFIED (RSS ONLY)'}
            </div>
            <div className="text-[11px] text-[#94A3B8] truncate">
              {!ts.newsRisk.hasStructuredCalendar
                ? `${ts.newsRisk.breakingNews.length} RSS headline(s) · no scheduled calendar`
                : ts.newsRisk.executionPosture
                  ? ts.newsRisk.executionPosture.replace(/_/g, ' ')
                  : `${ts.newsRisk.scheduledEvents.length} macro · ${ts.newsRisk.breakingNews.length} wire`}
            </div>
          </div>

          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Sizing Reference (Manual)
            </div>
            <div className="text-xs font-mono font-bold tabular-nums text-[#F8FAFC] mt-1">
              {activeScenario.proposedLotSize !== null
                ? `${activeScenario.proposedLotSize.toFixed(2)} lots`
                : 'Configure risk'}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#94A3B8]">
              {activeScenario.estimatedRiskUsd !== null
                ? `Est. risk ${formatUsd(activeScenario.estimatedRiskUsd)}`
                : 'No auto-execution'}
            </div>
          </div>
        </div>

        {/* Non-Destructive Active News Restriction Notice (preserves technical setup) */}
        {ts.newsRisk.vetoApplied && ts.underlyingTechnicalDecision && ts.underlyingTechnicalDecision !== 'WAIT' && (
          <div className="rounded-lg border border-[#FF3366]/40 bg-[#FF3366]/10 px-3.5 py-2.5 text-xs text-[#E2E8F0] space-y-0.5">
            <div className="font-mono font-bold text-[#FF3366]">
              ACTIVE EVENT RESTRICTION — Technical {ts.underlyingTechnicalDecision} Setup Preserved
            </div>
            <p className="text-[11px] text-[#CBD5E1]">
              {ts.newsRisk.executionGuidance ?? ts.newsRisk.vetoReason}
            </p>
          </div>
        )}

        {/* Explicit WAIT Diagnosis Panel (when WAIT is recommended) */}
        {isWaitOrNoTrade && ts.waitDiagnosis?.isWait && (
          <div className="bg-[#090D1A] border border-[#FFD700]/30 rounded-lg p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B]">
              <span className="font-mono font-extrabold text-[#FFD700] uppercase tracking-wider text-[11px]">
                WAIT Diagnosis · {ts.waitDiagnosis.primaryReasonLabel}
              </span>
              {ts.waitDiagnosis.nearestOpportunityZone.zoneLow !== null &&
                ts.waitDiagnosis.nearestOpportunityZone.zoneHigh !== null && (
                  <span className="font-mono tabular-nums text-[11px] text-[#11CDEF]">
                    Nearest Zone: {ts.waitDiagnosis.nearestOpportunityZone.label} (
                    {formatRawPrice(ts.waitDiagnosis.nearestOpportunityZone.zoneLow, dp)}–
                    {formatRawPrice(ts.waitDiagnosis.nearestOpportunityZone.zoneHigh, dp)})
                    {ts.waitDiagnosis.nearestOpportunityZone.distanceAtr !== null
                      ? ` · ${ts.waitDiagnosis.nearestOpportunityZone.distanceAtr.toFixed(2)} ATR`
                      : ''}
                  </span>
                )}
            </div>
            <p className="text-[#E2E8F0] leading-relaxed">{ts.waitDiagnosis.primaryReason}</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 text-[11px]">
              <div>
                <span className="text-[10px] font-mono font-bold uppercase text-[#00E676] block">
                  Condition to Trigger BUY
                </span>
                <p className="text-[#CBD5E1] mt-0.5">{ts.waitDiagnosis.buyActivationCondition}</p>
              </div>
              <div>
                <span className="text-[10px] font-mono font-bold uppercase text-[#FF3366] block">
                  Condition to Trigger SELL
                </span>
                <p className="text-[#CBD5E1] mt-0.5">{ts.waitDiagnosis.sellActivationCondition}</p>
              </div>
              <div>
                <span className="text-[10px] font-mono font-bold uppercase text-[#FFD700] block">
                  Invalidation of Both Scenarios
                </span>
                <p className="text-[#CBD5E1] mt-0.5">{ts.waitDiagnosis.dualInvalidationCondition}</p>
              </div>
            </div>
          </div>
        )}

        {/* Application-Wide Plain-English Conclusions for Every Technical Intelligence Module */}
        <div className="space-y-2 pt-1">
          <div className="text-[11px] font-bold text-[#94A3B8]">
            Module Conclusions · Plain-English Findings &amp; Next Actions
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
            <ModuleConclusionBar conclusion={buildTradeSetupConclusion(ts, dp)} compact />
            <ModuleConclusionBar conclusion={buildMarketStructureConclusion(ms, dp)} compact />
            <ModuleConclusionBar conclusion={buildSupportResistanceConclusion(sr, dp)} compact />
            <ModuleConclusionBar conclusion={buildLiquidityConclusion(liq, dp)} compact />
            <ModuleConclusionBar conclusion={buildAmdConclusion(amd)} compact />
            <ModuleConclusionBar conclusion={buildMultiTimeframeConclusion(mtf)} compact />
            <div className="xl:col-span-2">
              <ModuleConclusionBar
                conclusion={buildEmaConclusion({
                  indReady,
                  currentPrice: xauAnalysisReport.currentPrice,
                  directionalBias: ms.confirmedBias,
                  dp,
                })}
                compact
              />
            </div>
          </div>
        </div>

        {/* Expandable 7-Check Confluence Breakdown (Essential vs. Supporting) */}
        {showConfluenceDetails && (
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#F8FAFC]">
                De-Correlated 7-Check Confluence ({ts.confluence.passedCount}/7 Passed · Essential{' '}
                {ts.confluence.essentialPassed ?? 0}/{ts.confluence.essentialTotal ?? 4} · Supporting{' '}
                {ts.confluence.supportingPassed ?? 0}/{ts.confluence.supportingTotal ?? 3})
              </span>
              <span className="text-[11px] text-[#94A3B8]">
                {ts.confluence.nonProbabilityDisclaimer}
              </span>
            </div>
            <div className="divide-y divide-[#1E293B]">
              {ts.confluence.checks.map((chk) => {
                const meta = checkStatusMeta(chk.status);
                return (
                  <div
                    key={chk.id}
                    className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`font-mono font-extrabold text-[11px] w-24 shrink-0 ${meta.color}`}>
                        [{meta.label}]
                      </span>
                      <span className="font-semibold text-[#F8FAFC]">{chk.label}</span>
                      {chk.tier && (
                        <span
                          className={`font-mono text-[10px] ${
                            chk.tier === 'ESSENTIAL' ? 'text-[#11CDEF]' : 'text-[#64748B]'
                          }`}
                        >
                          · {chk.tier === 'ESSENTIAL' ? 'Essential' : 'Supporting'}
                        </span>
                      )}
                    </div>
                    <div className="sm:text-right">
                      <span className="text-[#94A3B8]">{chk.detail}</span>
                      {chk.decorrelatedNote && (
                        <div className="text-[10px] font-mono text-[#FFD700] mt-0.5">
                          {chk.decorrelatedNote}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Decision Rationale, Main Risk & Next Market Move */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
              Decision Rationale
            </div>
            <p className="text-[#E2E8F0] leading-relaxed">{ts.decisionRationale}</p>
          </div>
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#FFD700]">
              Main Risk &amp; Invalidation
            </div>
            <p className="text-[#E2E8F0] leading-relaxed">{ts.riskAssessment.mainRisk}</p>
            <p className="text-[11px] text-[#94A3B8]">{ts.invalidationSummary}</p>
          </div>
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#11CDEF]">
              Next Market Move to Watch
            </div>
            <p className="text-[#E2E8F0] leading-relaxed">
              {aiCommentary?.nextMoveSummary || ts.nextMoveToWatch}
            </p>
          </div>
        </div>

        {/* Unified Market Narrative (Auto-Synced Rule-Based Narrative Engine) */}
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Unified Market Narrative
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded border border-[#00E676]/40 bg-[#00E676]/10 text-[#00E676] font-mono text-[10px] font-bold">
                RULE ENGINE v{aiCommentary.narrativeVersion ?? NARRATIVE_ENGINE_VERSION} · ZERO-COST
              </span>
              <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-[#11CDEF]/30 bg-[#11CDEF]/10 text-[#11CDEF] font-mono text-[10px] font-semibold">
                {aiCommentary.cached ? 'AUTO-SYNCED · CACHED' : 'AUTO-SYNCED · FRESH'}
              </span>
            </div>
            <span className="text-[11px] font-mono text-[#94A3B8] flex items-center gap-1.5">
              <Clock className="w-3 h-3" />
              {`${aiCommentary.timeframe} · ${aiCommentary.generatedAtUtc.slice(11, 19)} UTC`}
            </span>
          </div>

          {aiCommentaryError && (
            <div className="flex items-start gap-2 text-xs text-[#FFD700] bg-[#FFD700]/10 border border-[#FFD700]/30 rounded-md px-3 py-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{aiCommentaryError}</span>
            </div>
          )}

          {/* Shadow Engine Disagreement Disclosure (Data Integrity Gate) */}
          {integrity && integrity.engineDisagreements.length > 0 && (
            <div className="flex items-start gap-2 text-[11px] text-[#FFD700] bg-[#FFD700]/10 border border-[#FFD700]/30 rounded-md px-3 py-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                <strong className="font-mono uppercase">Engine Comparison Notice:</strong>{' '}
                {integrity.engineDisagreements.join(' ')}
              </span>
            </div>
          )}

          {/* Level 1 Brief Unified Summary (Dashboard & Analytics) */}
          <p className="text-xs sm:text-[13px] text-[#E2E8F0] leading-relaxed">
            {compactDefault
              ? (aiCommentary.unifiedBrief ?? aiCommentary.overallMarketNarrative)
              : aiCommentary.overallMarketNarrative}
          </p>

          {/* Compact Data Integrity Caveats Strip */}
          {integrity && integrity.limitations.length > 0 && (
            <div className="rounded-md border border-[#1E293B] bg-[#111827]/70 px-3 py-2 text-[11px] text-[#94A3B8] space-y-0.5">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#CBD5E1]">
                Data Integrity Disclosures ({integrity.sourceTimeframe} · {integrity.provider} · {integrity.dataFreshness})
              </span>
              <ul className="space-y-0.5">
                {integrity.limitations.slice(0, compactDefault ? 2 : 4).map((c, idx) => (
                  <li key={idx}>• {c}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Dashboard Mode: Compact Expandable Module Cards (Level 1 Brief per Module) */}
          {compactDefault && (
            <div className="pt-2 border-t border-[#1E293B] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#94A3B8]">
                  Module Narrative Cards (Click to Expand Level 1 Brief)
                </span>
                <button
                  type="button"
                  onClick={() => setActiveScreen('ANALYTICS')}
                  className="text-[11px] font-mono text-[#11CDEF] hover:underline cursor-pointer"
                >
                  Open Level 2 Detailed Narratives →
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {aiCommentary.stages.map((stage) => {
                  const isCardOpen = Boolean(expandedDashboardCards[stage.stageNumber]);
                  return (
                    <div
                      key={stage.id}
                      className="rounded-md border border-[#1E293B] bg-[#111827]/60 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleDashboardCard(stage.stageNumber)}
                        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[#1E293B]/40 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="text-[10px] font-mono text-[#64748B] shrink-0">
                            {stage.stageNumber}.
                          </span>
                          <span className="text-xs font-bold text-[#F8FAFC] truncate">
                            {stage.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`text-[10px] font-mono font-bold ${biasColor(stage.directionalLean)}`}>
                            {stage.directionalLean}
                          </span>
                          {isCardOpen ? (
                            <ChevronUp className="w-3.5 h-3.5 text-[#64748B]" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
                          )}
                        </div>
                      </button>
                      {isCardOpen && (
                        <div className="px-3 pb-2.5 pt-1.5 border-t border-[#1E293B]/70 space-y-1.5 text-[11px]">
                          <p className="text-[#E2E8F0] leading-relaxed">
                            {stage.briefNarrative ?? stage.narrative}
                          </p>
                          <div className="text-[#94A3B8]">
                            <strong className="text-[#11CDEF]">Watch Next:</strong> {stage.watchNext}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Analytics Mode: Collapsible 10-Point Institutional Summary & 11-Point Structured Recommendation */}
          {!compactDefault && (tenPoint || ts.elevenPointRecommendation) && (
            <div className="pt-2 border-t border-[#1E293B] space-y-2">
              <div className="flex flex-wrap items-center gap-4">
                {ts.elevenPointRecommendation && (
                  <button
                    type="button"
                    onClick={() => setShowElevenPoint((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold text-[#FFD700] hover:underline cursor-pointer"
                  >
                    {showElevenPoint ? 'Hide' : 'Show'} 11-Point Structured Trade Recommendation
                    {showElevenPoint ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
                {tenPoint && (
                  <button
                    type="button"
                    onClick={() => setShowTenPoint((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold text-[#11CDEF] hover:underline cursor-pointer"
                  >
                    {showTenPoint ? 'Hide' : 'Show'} 10-Point Institutional Desk Checklist
                    {showTenPoint ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>

              {showElevenPoint && ts.elevenPointRecommendation && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px] bg-[#111827]/70 border border-[#FFD700]/25 rounded-lg p-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">1. Overall Market Direction</span>
                    <p className="text-[#E2E8F0]">{ts.elevenPointRecommendation.overallMarketDirection}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">2. Directional Bias</span>
                    <p className={`font-mono font-bold ${biasColor(ts.elevenPointRecommendation.directionalBias)}`}>
                      {ts.elevenPointRecommendation.directionalBias}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">3. Current Market Structure</span>
                    <p className="text-[#E2E8F0]">{ts.elevenPointRecommendation.currentMarketStructure}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">4. Opportunity Classification</span>
                    <p className="text-[#F8FAFC] font-mono font-bold">
                      {ts.elevenPointRecommendation.opportunityLabel}
                      {ts.elevenPointRecommendation.bothScenariosConditionallyValid
                        ? ' · Dual Conditional Scenarios Active'
                        : ''}
                    </p>
                  </div>
                  <div className="border-t border-[#1E293B] pt-2">
                    <span className="text-[10px] font-bold uppercase text-[#00E676] block">
                      5. Preferred BUY Scenario ({ts.elevenPointRecommendation.preferredBuyScenario.status})
                    </span>
                    <p className="text-[#E2E8F0]">{ts.elevenPointRecommendation.preferredBuyScenario.summary}</p>
                    <p className="font-mono text-[10px] text-[#94A3B8] mt-0.5">
                      Entry: {ts.elevenPointRecommendation.preferredBuyScenario.entryZone} · SL:{' '}
                      {ts.elevenPointRecommendation.preferredBuyScenario.stopLoss}
                    </p>
                  </div>
                  <div className="border-t border-[#1E293B] pt-2">
                    <span className="text-[10px] font-bold uppercase text-[#FF3366] block">
                      6. Preferred SELL Scenario ({ts.elevenPointRecommendation.preferredSellScenario.status})
                    </span>
                    <p className="text-[#E2E8F0]">{ts.elevenPointRecommendation.preferredSellScenario.summary}</p>
                    <p className="font-mono text-[10px] text-[#94A3B8] mt-0.5">
                      Entry: {ts.elevenPointRecommendation.preferredSellScenario.entryZone} · SL:{' '}
                      {ts.elevenPointRecommendation.preferredSellScenario.stopLoss}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">7. Entry Confirmation Requirements</span>
                    <p className="text-[#E2E8F0]">{ts.elevenPointRecommendation.entryConfirmationRequirements}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">8. Stop-Loss Logic</span>
                    <p className="text-[#E2E8F0]">{ts.elevenPointRecommendation.stopLossLogic}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">9. Targets &amp; Risk/Reward</span>
                    <p className="text-[#E2E8F0]">{ts.elevenPointRecommendation.targetsAndRiskReward}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">10. Invalidation Conditions</span>
                    <p className="text-[#E2E8F0]">
                      BUY: {ts.elevenPointRecommendation.preferredBuyScenario.invalidation} | SELL:{' '}
                      {ts.elevenPointRecommendation.preferredSellScenario.invalidation}
                    </p>
                  </div>
                  {ts.elevenPointRecommendation.waitReason && (
                    <div className="md:col-span-2 border-t border-[#1E293B] pt-2">
                      <span className="text-[10px] font-bold uppercase text-[#FFD700] block">11. Exact WAIT Reason</span>
                      <p className="text-[#E2E8F0]">{ts.elevenPointRecommendation.waitReason}</p>
                    </div>
                  )}
                </div>
              )}

              {showTenPoint && tenPoint && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px] bg-[#111827]/70 border border-[#1E293B] rounded-lg p-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">1. Current Market State</span>
                    <p className="text-[#E2E8F0]">{tenPoint.currentMarketActivity}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">2. Market Control</span>
                    <p className="text-[#E2E8F0]">{tenPoint.marketControl}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">3. Market Structure</span>
                    <p className="text-[#E2E8F0]">{tenPoint.marketStructureSummary}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">4. Key Levels</span>
                    <p className="text-[#E2E8F0]">{tenPoint.keyLevelsSummary}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">5. Liquidity Dynamics</span>
                    <p className="text-[#E2E8F0]">{tenPoint.liquidityFindings}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">6. AMD Phase</span>
                    <p className="text-[#E2E8F0]">{tenPoint.amdInterpretation}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">7. Timeframe Alignment</span>
                    <p className="text-[#E2E8F0]">{tenPoint.timeframeAgreement}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">8. Stronger Direction</span>
                    <p className="text-[#E2E8F0]">{tenPoint.strongerDirection}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#64748B] block">9. Decision Rationale</span>
                    <p className="text-[#E2E8F0]">{tenPoint.recommendationRationale}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-[#11CDEF] block">10. Watch Next</span>
                    <p className="text-[#E2E8F0]">{tenPoint.watchNext}</p>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1E293B] text-[11px] text-[#64748B]">
            <span>{ts.nonExecutionDisclaimer}</span>
            <div className="flex items-center gap-2 font-mono">
              <span>
                Engine:{' '}
                <strong className="text-[#CBD5E1]">{intelligenceEngineMode}</strong>
                {shadow ? ` (Primary=${shadow.primaryOutputEngine})` : ''}
              </span>
              {intelligenceEngineMode !== 'LEGACY_ROLLBACK' && (
                <button
                  type="button"
                  onClick={rollbackToLegacyEngine}
                  className="inline-flex items-center gap-1 text-[#FFD700] hover:underline cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Rollback
                </button>
              )}
              {intelligenceEngineMode !== 'SHADOW' && (
                <button
                  type="button"
                  onClick={() => setIntelligenceEngineMode('SHADOW')}
                  className="text-[#11CDEF] hover:underline cursor-pointer"
                >
                  Shadow Mode
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Progressive Disclosure Bar: Level 2 & Level 3 Toggles */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowLevel2((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-xs font-bold text-[#F8FAFC] cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-[#11CDEF]" />
              {showLevel2 ? 'Hide' : 'Show'} Level 2 — 8-Stage Commentary &amp; Setup Comparison
              {showLevel2 ? (
                <ChevronUp className="w-3.5 h-3.5 text-[#94A3B8]" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowLevel3((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-xs font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              {showLevel3 ? 'Hide' : 'Show'} Level 3 — Technical Evidence Audit
              {showLevel3 ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {showLevel2 && (
            <div className="flex items-center gap-3 text-[11px] font-mono text-[#94A3B8]">
              <button
                type="button"
                onClick={() => setAllStages(true)}
                className="hover:text-[#F8FAFC] cursor-pointer"
              >
                Expand All Stages
              </button>
              <span>·</span>
              <button
                type="button"
                onClick={() => setAllStages(false)}
                className="hover:text-[#F8FAFC] cursor-pointer"
              >
                Collapse All
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ===================================================================
          LEVEL 2 — 8-STAGE COMMENTARY, BULL/BEAR COMPARISON & LEARNING NOTES
         =================================================================== */}
      {showLevel2 && (
        <div className="border-t border-[#1E293B] p-4 sm:p-5 space-y-5 bg-[#0D1322]">
          {/* 8-Stage Analytical Narratives */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Stage-by-Stage Analytical Commentary (Stages 1–8)
              </h3>
              <span className="text-[11px] font-mono text-[#64748B]">
                {aiCommentary
                  ? 'Local Deterministic 8-Stage Narrative'
                  : 'Structured Deterministic Briefs'}
              </span>
            </div>

            <div className="divide-y divide-[#1E293B] border border-[#1E293B] rounded-lg bg-[#090D1A]">
              {ts.stageBriefs.map((brief) => {
                const aiStage = aiCommentary?.stages.find(
                  (s) => s.stageNumber === brief.stageNumber || s.id === brief.id
                );
                const isOpen = Boolean(expandedStages[brief.stageNumber]);
                const lean = aiStage?.directionalLean ?? brief.directionalLean;
                return (
                  <div key={brief.id}>
                    <button
                      type="button"
                      onClick={() => toggleStage(brief.stageNumber)}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#111827]/70 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="text-xs font-bold text-[#F8FAFC]">{brief.title}</span>
                        <span className={`text-[11px] font-mono font-bold ${biasColor(lean)}`}>
                          {lean}
                        </span>
                        <span className="text-[11px] text-[#94A3B8] truncate">
                          {brief.headline}
                        </span>
                      </div>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-[#64748B] shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#64748B] shrink-0" />
                      )}
                    </button>

                    {isOpen && (
                      <div className="px-3.5 pb-3.5 pt-2 space-y-3 text-xs border-t border-[#1E293B]/60">
                        {/* Level 1 — Brief Summary (2–4 Sentences) */}
                        {aiStage?.briefNarrative && (
                          <div className="rounded-md bg-[#111827]/70 border border-[#1E293B] px-3 py-2 space-y-1">
                            <span className="text-[10px] font-mono font-extrabold uppercase tracking-wider text-[#11CDEF] block">
                              Level 1 — Brief Narrative
                            </span>
                            <p className="text-[#F8FAFC] leading-relaxed">
                              {aiStage.briefNarrative}
                            </p>
                          </div>
                        )}

                        {/* Level 2 — Detailed Institutional Analysis (~150–180w) */}
                        <div className="space-y-1">
                          <span className="text-[10px] font-mono font-extrabold uppercase tracking-wider text-[#94A3B8] block">
                            Level 2 — Detailed Institutional Analysis
                          </span>
                          <p className="text-[#E2E8F0] leading-relaxed">
                            {aiStage?.detailedNarrative || aiStage?.narrative || brief.structuredSummary}
                          </p>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-1 text-[11px]">
                          <div>
                            <span className="font-bold uppercase tracking-wider text-[#00E676] block mb-0.5">
                              Supporting Evidence
                            </span>
                            {aiStage?.evidenceSummary ? (
                              <p className="text-[#CBD5E1]">{aiStage.evidenceSummary}</p>
                            ) : (
                              <ul className="space-y-0.5 text-[#CBD5E1]">
                                {brief.supportingEvidence.map((ev, idx) => (
                                  <li key={idx}>• {ev}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <div>
                            <span className="font-bold uppercase tracking-wider text-[#FF3366] block mb-0.5">
                              Conflicting Evidence
                            </span>
                            <p className="text-[#CBD5E1]">
                              {aiStage?.conflictingEvidence || 'No major opposing evidence reported.'}
                            </p>
                          </div>
                          <div>
                            <span className="font-bold uppercase tracking-wider text-[#FFD700] block mb-0.5">
                              Invalidation Condition
                            </span>
                            <p className="text-[#CBD5E1]">
                              {aiStage?.invalidationNote || brief.invalidationNote}
                            </p>
                          </div>
                          <div>
                            <span className="font-bold uppercase tracking-wider text-[#11CDEF] block mb-0.5">
                              Watch Next
                            </span>
                            <p className="text-[#CBD5E1]">
                              {aiStage?.watchNext || brief.watchNext}
                            </p>
                          </div>
                        </div>

                        {aiStage?.confirmationRequirements && (
                          <div className="text-[11px] text-[#CBD5E1] pt-1 border-t border-[#1E293B]/50">
                            <strong className="text-[#F8FAFC]">Confirmation Requirement:</strong>{' '}
                            {aiStage.confirmationRequirements}
                          </div>
                        )}

                        {aiStage?.conceptNote && (
                          <div className="text-[11px] text-[#94A3B8] pt-1 border-t border-[#1E293B]/50">
                            <strong className="text-[#CBD5E1]">Concept Note:</strong>{' '}
                            {aiStage.conceptNote}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Part 6: Independent Bullish vs Bearish Scenario Comparison */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Bullish vs. Bearish Scenario Comparison (Symmetric Evaluation)
              </h3>
              <span className="text-[11px] font-mono text-[#94A3B8]">
                Stronger Side:{' '}
                <strong className={biasColor(ts.comparison.strongerSide)}>
                  {ts.comparison.strongerSide}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {[ts.bullishScenario, ts.bearishScenario].map((sc) => {
                const isBuy = sc.direction === 'BUY';
                const aiPart = isBuy
                  ? aiCommentary?.part6Narratives.bullishNarrative
                  : aiCommentary?.part6Narratives.bearishNarrative;
                return (
                  <div
                    key={sc.direction}
                    className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-2.5 text-xs flex flex-col justify-between"
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1E293B]">
                        <span
                          className={`font-mono font-extrabold ${
                            isBuy ? 'text-[#00E676]' : 'text-[#FF3366]'
                          }`}
                        >
                          {isBuy ? 'SCENARIO A — BULLISH (BUY)' : 'SCENARIO B — BEARISH (SELL)'}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[#94A3B8]">
                          Score {sc.evidenceScore.toFixed(1)} · M15 {sc.m15ConfirmationStatus} ·{' '}
                          <strong className={sc.geometryValid ? 'text-[#00E676]' : 'text-[#FF3366]'}>
                            {sc.geometryValid ? 'VALID GEOMETRY' : 'GEOMETRY INVALID'}
                          </strong>
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                        <div>
                          <span className="text-[#64748B] block">Entry Zone</span>
                          <span className="text-[#F8FAFC] font-bold">
                            {formatRawPrice(sc.entryZoneMin, dp)}–{formatRawPrice(sc.entryZoneMax, dp)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">Structural SL</span>
                          <span className="text-[#FF3366] font-bold">
                            {formatRawPrice(sc.stopLoss, dp)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">Invalidation</span>
                          <span className="text-[#FFD700] font-bold">
                            {formatRawPrice(sc.invalidationLevel, dp)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">TP1 / TP2{sc.tp3 ? ' / TP3' : ''}</span>
                          <span className="text-[#00E676] font-bold">
                            {formatRawPrice(sc.tp1, dp)} / {formatRawPrice(sc.tp2, dp)}
                            {sc.tp3 ? ` / ${formatRawPrice(sc.tp3, dp)}` : ''}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">R:R (TP1 / TP2)</span>
                          <span className="text-[#11CDEF] font-bold">
                            {sc.riskRewardTp1.toFixed(2)}R / {sc.riskRewardTp2.toFixed(2)}R
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">Est. Risk / Reward</span>
                          <span className="text-[#CBD5E1] font-bold">
                            {sc.estimatedRiskUsd !== null ? formatUsd(sc.estimatedRiskUsd) : '—'} /{' '}
                            {sc.potentialRewardTp1Usd !== null
                              ? formatUsd(sc.potentialRewardTp1Usd)
                              : '—'}
                          </span>
                        </div>
                      </div>

                      {!sc.geometryValid && sc.geometryErrors && sc.geometryErrors.length > 0 && (
                        <div className="rounded border border-[#FF3366]/40 bg-[#FF3366]/10 px-2.5 py-1.5 text-[11px] text-[#FF3366]">
                          Geometry Error: {sc.geometryErrors.join(' ')}
                        </div>
                      )}

                      {aiPart && <p className="text-[#E2E8F0] leading-relaxed">{aiPart}</p>}

                      <div className="space-y-1 text-[11px]">
                        <div className="text-[#94A3B8]">
                          <strong className="text-[#CBD5E1]">Key Zone:</strong> {sc.keyZoneLabel}
                        </div>
                        <div className="text-[#94A3B8]">
                          <strong className="text-[#CBD5E1]">Liquidity:</strong> {sc.liquiditySweepStatus}
                        </div>
                        <div className="text-[#94A3B8]">
                          <strong className="text-[#CBD5E1]">AMD:</strong> {sc.amdAlignmentNote}
                        </div>
                        <div className="text-[#94A3B8]">
                          <strong className="text-[#CBD5E1]">Confirmation Required:</strong>{' '}
                          {sc.confirmationRequired}
                        </div>
                        {sc.setupExpiryUtc && (
                          <div className="text-[#64748B]">
                            <strong className="text-[#94A3B8]">Expires:</strong> {sc.setupExpiryUtc}
                          </div>
                        )}
                        {sc.isExtendedOrLate && sc.opportunityPassedReason && (
                          <div className="text-[#FFD700]">
                            <strong>Timing Caution:</strong> {sc.opportunityPassedReason}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Part 6 & Part 7 One-Click Integrations */}
                    <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-[#1E293B]">
                      <button
                        type="button"
                        disabled={!sc.geometryValid}
                        onClick={() => addSetupToSurveillance(sc, ts.decisionLabel)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#11CDEF]/40 bg-[#11CDEF]/10 hover:bg-[#11CDEF]/20 disabled:opacity-40 text-[#11CDEF] text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        <BellPlus className="w-3.5 h-3.5" />
                        <span>Add to Surveillance</span>
                      </button>
                      <button
                        type="button"
                        disabled={!sc.geometryValid}
                        onClick={() =>
                          sendSetupToRiskDesk(sc, ts.decisionLabel, ts.opportunityStatus)
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#FFD700]/40 bg-[#FFD700]/10 hover:bg-[#FFD700]/20 disabled:opacity-40 text-[#FFD700] text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        <Calculator className="w-3.5 h-3.5" />
                        <span>Send to Risk Desk</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 6-Factor Trade Risk Assessment */}
            <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#F8FAFC] flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-[#FFD700]" />
                  6-Factor Trade Risk Assessment
                </span>
                <span
                  className={`text-[11px] font-mono font-extrabold ${
                    ts.riskAssessment.overallStatus === 'ACCEPTABLE'
                      ? 'text-[#00E676]'
                      : ts.riskAssessment.overallStatus === 'CAUTION'
                        ? 'text-[#FFD700]'
                        : 'text-[#FF3366]'
                  }`}
                >
                  {ts.riskAssessment.overallStatus}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[11px]">
                {ts.riskAssessment.checks.map((rc) => (
                  <div key={rc.id} className="space-y-0.5">
                    <div className="flex items-center gap-1.5 font-semibold text-[#F8FAFC]">
                      {rc.status === 'PASS' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#00E676] shrink-0" />
                      ) : rc.status === 'CAUTION' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-[#FFD700] shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-[#FF3366] shrink-0" />
                      )}
                      <span>{rc.label}</span>
                    </div>
                    <p className="text-[#94A3B8] pl-5">{rc.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Consolidated Final Narrative + Active Learning Notes */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Final Consolidated Market Narrative
              </span>
              <p className="text-xs text-[#E2E8F0] leading-relaxed">
                {aiCommentary?.consolidatedNarrative ||
                  `${ts.comparison.summary} ${ts.decisionRationale} ${ts.nextMoveToWatch}`}
              </p>
              {aiCommentary?.part6Narratives.recommendationNarrative && (
                <p className="text-xs text-[#CBD5E1] leading-relaxed pt-2 border-t border-[#1E293B]">
                  {aiCommentary.part6Narratives.recommendationNarrative}
                </p>
              )}
            </div>

            <div className="lg:col-span-5 bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC] flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[#11CDEF]" />
                Active Concepts in This Market
              </span>
              {aiCommentary && aiCommentary.learningNotes.length > 0 ? (
                <div className="divide-y divide-[#1E293B] text-[11px]">
                  {aiCommentary.learningNotes.map((note, idx) => (
                    <div key={idx} className="py-1.5 first:pt-0 last:pb-0 space-y-0.5">
                      <div className="font-bold text-[#F8FAFC]">{note.concept}</div>
                      <p className="text-[#CBD5E1]">{note.meaningInCurrentMarket}</p>
                      <p className="text-[#64748B]">{note.whyItMatters}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="divide-y divide-[#1E293B] text-[11px]">
                  <div className="py-1.5 first:pt-0">
                    <div className="font-bold text-[#F8FAFC]">Confirmed Market Structure (BOS / CHoCH)</div>
                    <p className="text-[#94A3B8]">
                      Only closed-candle breaks past confirmed swings shift structural bias; wicks alone do not repaint history.
                    </p>
                  </div>
                  <div className="py-1.5">
                    <div className="font-bold text-[#F8FAFC]">AMD Cycle Hypothesis</div>
                    <p className="text-[#94A3B8]">
                      {amd.hypothesisDisclaimer}
                    </p>
                  </div>
                  <div className="py-1.5 last:pb-0">
                    <div className="font-bold text-[#F8FAFC]">Multi-Timeframe Honesty</div>
                    <p className="text-[#94A3B8]">
                      Full structural agreement requires H4, H1, and M15 to be loaded and aligned; unloaded timeframes are never assumed.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          LEVEL 3 — TECHNICAL EVIDENCE AUDIT (MODULES 1–6 + SHADOW MODE)
         =================================================================== */}
      {showLevel3 && (
        <div className="border-t border-[#1E293B] p-4 sm:p-5 space-y-4 bg-[#090D1A] text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              Level 3 — Technical Evidence Audit (Modules 1–6 &amp; Shadow Verification)
            </h3>
            <span className="text-[11px] font-mono text-[#64748B]">
              Fingerprint: {ts.snapshotFingerprint} · Params: {intel.parameterVersion}
            </span>
          </div>

          {/* Module 5: Independent Per-Timeframe Matrix + 4-Way Disagreement Classification */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Module 5 — Multi-Timeframe Matrix (Independent Evaluation · Never Inherited)
              </div>
              {mtf.disagreementAnalysis && (
                <span className="text-[11px] font-mono font-bold text-[#11CDEF]">
                  Regime: {mtf.disagreementAnalysis.label}
                </span>
              )}
            </div>
            {mtf.disagreementAnalysis && (
              <div className="rounded-lg border border-[#1E293B] bg-[#111827]/70 p-3 space-y-1.5 text-[11px]">
                <p className="text-[#E2E8F0]">{mtf.disagreementAnalysis.implication}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1 font-mono text-[10px] text-[#94A3B8]">
                  <div>
                    <span className="text-[#64748B] block">D1 Context</span>
                    <span className="text-[#CBD5E1]">{mtf.disagreementAnalysis.d1Context}</span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block">H4 Primary</span>
                    <span className="text-[#CBD5E1]">{mtf.disagreementAnalysis.h4PrimaryDirection}</span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block">H1 Setup Dev</span>
                    <span className="text-[#CBD5E1]">{mtf.disagreementAnalysis.h1SetupDevelopment}</span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block">M15 Entry Conf</span>
                    <span className="text-[#CBD5E1]">{mtf.disagreementAnalysis.m15EntryConfirmation}</span>
                  </div>
                </div>
              </div>
            )}
            <div className="overflow-x-auto border border-[#1E293B] rounded-lg">
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="bg-[#111827] text-[#64748B] border-b border-[#1E293B]">
                  <tr>
                    <th className="px-3 py-2">TF</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Closed Bars</th>
                    <th className="px-3 py-2">Bias / Regime</th>
                    <th className="px-3 py-2">Key S / R</th>
                    <th className="px-3 py-2">BSL / SSL</th>
                    <th className="px-3 py-2">AMD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B] tabular-nums">
                  {MTF_ORDER.map((tf) => {
                    const f = mtf.frames[tf];
                    if (!f) return null;
                    return (
                      <tr key={tf} className="hover:bg-[#111827]/40">
                        <td className="px-3 py-2 font-bold text-[#F8FAFC]">{tf}</td>
                        <td className="px-3 py-2 text-[#94A3B8]">
                          {f.availabilityStatus ?? f.status}
                        </td>
                        <td className="px-3 py-2 text-[#CBD5E1]">{f.confirmedCandleCount}</td>
                        <td className={`px-3 py-2 font-bold ${biasColor(f.trendDirection)}`}>
                          {f.trendDirection}
                          {f.regime !== 'UNLOADED' ? ` (${f.regime})` : ''}
                        </td>
                        <td className="px-3 py-2 text-[#CBD5E1]">
                          {f.keySupport !== null ? formatRawPrice(f.keySupport, dp) : '—'} /{' '}
                          {f.keyResistance !== null ? formatRawPrice(f.keyResistance, dp) : '—'}
                        </td>
                        <td className="px-3 py-2 text-[#CBD5E1]">
                          {f.nearestBsl !== null ? formatRawPrice(f.nearestBsl, dp) : '—'} /{' '}
                          {f.nearestSsl !== null ? formatRawPrice(f.nearestSsl, dp) : '—'}
                        </td>
                        <td className="px-3 py-2 text-[#94A3B8]">
                          {f.amdClassification.replace(/_/g, ' ')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Modules 1, 2, 3, 4 Compact Audit Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[11px]">
            <div className="border border-[#1E293B] rounded-lg p-3 space-y-1.5">
              <div className="font-bold uppercase tracking-wider text-[#94A3B8]">
                Modules 1 &amp; 2 — Structure &amp; Bounded S&amp;R
              </div>
              <div className="font-mono text-[#CBD5E1] tabular-nums">
                Confirmed Swings: {ms.swings.length} · BOS/CHoCH Events: {ms.events.length} ·
                Developing: {ms.developing.status}
              </div>
              <div className="font-mono text-[#CBD5E1] tabular-nums">
                Auto S&amp;R Zones: {sr.autoZones.length} · Isolated Manual Levels:{' '}
                {sr.manualLevels.length} · ATR(14):{' '}
                {sr.atr14Used !== null ? formatRawPrice(sr.atr14Used, dp) : 'N/A'}
              </div>
              <div className="text-[#94A3B8]">{ms.reasoning}</div>
            </div>

            <div className="border border-[#1E293B] rounded-lg p-3 space-y-1.5">
              <div className="font-bold uppercase tracking-wider text-[#94A3B8]">
                Modules 3 &amp; 4 — Liquidity Clustering &amp; AMD
              </div>
              <div className="font-mono text-[#CBD5E1] tabular-nums">
                Pools: {liq.pools.length} (EQH {liq.eqhPools.length} / EQL {liq.eqlPools.length}) ·
                Sweeps: {liq.sweepEvents.length} · Break Candidates: {liq.breakCandidates.length}
              </div>
              <div className="font-mono text-[#CBD5E1] tabular-nums">
                Clustering Audit: {liq.clusteringStats.mergedIntoEqCount} merged ·{' '}
                {liq.clusteringStats.rejectedAdjacentCount} adjacent swings rejected (&lt;3 bars)
              </div>
              <div className="text-[#94A3B8]">
                AMD: <strong className="text-[#F8FAFC]">{amd.classification}</strong> ({amd.evidenceQuality})
                {amd.rangeBounds
                  ? ` · Range ${formatRawPrice(amd.rangeBounds.low, dp)}–${formatRawPrice(amd.rangeBounds.high, dp)} (${amd.rangeBounds.barCount} bars)`
                  : ''}
              </div>
            </div>
          </div>

          {/* Part 4 Verified Gold/Macro News (4 Categories) */}
          <div className="border border-[#1E293B] rounded-lg p-3 space-y-2 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold uppercase tracking-wider text-[#94A3B8]">
                Module 6 — Strict Gold &amp; Macro News Filter (4 Categories)
              </div>
              <span className="font-mono text-[#64748B]">
                Scheduled: {ts.newsRisk.scheduledEvents.length} · Released:{' '}
                {ts.newsRisk.releasedData.length} · Breaking: {ts.newsRisk.breakingNews.length} ·
                Commentary: {ts.newsRisk.generalCommentary.length} · Filtered Out:{' '}
                {ts.newsRisk.filteredOutCount}
              </span>
            </div>
            <div className="text-[#94A3B8]">{ts.newsRisk.freshnessLabel}</div>
            {[
              ...ts.newsRisk.scheduledEvents,
              ...ts.newsRisk.releasedData,
              ...ts.newsRisk.breakingNews,
              ...ts.newsRisk.generalCommentary,
            ].length === 0 ? (
              <div className="font-mono text-[#FFD700]">
                NEWS DATA UNAVAILABLE — No verified XAU/USD or US macro headlines passed strict relevance filtering.
              </div>
            ) : (
              <ul className="divide-y divide-[#1E293B]">
                {[
                  ...ts.newsRisk.scheduledEvents,
                  ...ts.newsRisk.releasedData,
                  ...ts.newsRisk.breakingNews,
                  ...ts.newsRisk.generalCommentary,
                ]
                  .slice(0, 8)
                  .map((item) => (
                    <li key={item.id} className="py-1.5 space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#E2E8F0]">
                          <span className="font-mono text-[#11CDEF] mr-1.5">
                            [{item.category.replace(/_/g, ' ')}]
                          </span>
                          [{item.impact}] {item.title}
                        </span>
                        <span className="font-mono text-[#64748B] shrink-0">
                          {item.source} · Pub {item.publishedAt}
                          {item.eventDateLabel ? ` · Event ${item.eventDateLabel}` : ''}
                        </span>
                      </div>
                      <div className="text-[#64748B]">{item.goldRelevance}</div>
                    </li>
                  ))}
              </ul>
            )}
          </div>

          {/* Part 2 — 7-Dimension Legacy vs Phase 3 Engine Reconciliation Table */}
          <div className="border border-[#1E293B] rounded-lg p-3 space-y-2 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold uppercase tracking-wider text-[#94A3B8]">
                7-Dimension Shadow Reconciliation (Legacy vs Phase 3)
              </div>
              {shadow && (
                <span className="font-mono text-[#FFD700] font-bold">
                  {(shadow.readinessVerdict ?? shadow.engineMode).replace(/_/g, ' ')} ·{' '}
                  {shadow.materialDiscrepancyCount ?? shadow.discrepancyCount} material diff(s)
                </span>
              )}
            </div>
            {shadow ? (
              <>
                <div className="text-[#CBD5E1]">{shadow.summary}</div>
                <div className="overflow-x-auto border border-[#1E293B] rounded">
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead className="bg-[#111827] text-[#64748B] border-b border-[#1E293B]">
                      <tr>
                        <th className="px-2.5 py-1.5">Dimension</th>
                        <th className="px-2.5 py-1.5">Legacy</th>
                        <th className="px-2.5 py-1.5">Phase 3</th>
                        <th className="px-2.5 py-1.5">Better Supported</th>
                        <th className="px-2.5 py-1.5">Evidence &amp; Method</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E293B]">
                      {shadow.discrepancies.map((dim) => (
                        <tr key={dim.field} className="hover:bg-[#111827]/40 align-top">
                          <td className="px-2.5 py-1.5 font-bold text-[#F8FAFC] whitespace-nowrap">
                            {dim.field.replace(/_/g, ' ')}
                          </td>
                          <td className="px-2.5 py-1.5 text-[#CBD5E1]">{dim.legacyValue}</td>
                          <td className="px-2.5 py-1.5 text-[#11CDEF]">{dim.intelligenceValue}</td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap">
                            <span
                              className={
                                dim.severity === 'INFO' || dim.betterSupportedEngine === 'EQUIVALENT'
                                  ? 'text-[#00E676]'
                                  : dim.betterSupportedEngine === 'PHASE3'
                                    ? 'text-[#11CDEF]'
                                    : 'text-[#FFD700]'
                              }
                            >
                              {dim.betterSupportedEngine ?? dim.severity}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 font-sans text-[#94A3B8]">
                            <div>{dim.underlyingEvidence ?? dim.rationale}</div>
                            {dim.calculationMethod && (
                              <div className="text-[10px] text-[#64748B] mt-0.5">
                                Method: {dim.calculationMethod}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="text-[#64748B]">Shadow reconciliation unavailable.</div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

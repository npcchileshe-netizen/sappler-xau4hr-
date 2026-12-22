import { useState, useMemo } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  BellPlus,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Layers,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useArgonStore } from '../store/useArgonStore';
import { QUICK_8_SYMBOLS } from '../data/seedData';
import {
  computeRealTimeAtrReport,
  detectPriceActionPatterns,
  detectSupportResistance,
} from '../engine/argonAnalysisEngine';
import { buildMarketSnapshot } from '../engine/marketSnapshot';
import { buildAuthoritativeDashboardState } from '../engine/authoritativeSnapshot';
import { formatPrice, formatRawPrice } from '../engine/calculations';
import { TIMEFRAME_LIST, TIMEFRAME_SPECS } from '../types/argon';
import { ensureArray } from '../utils/safeData';
import { InteractiveChartCard } from '../components/widgets/InteractiveChartCard';
import { RealTimeAtrIndicatorCard } from '../components/widgets/RealTimeAtrIndicatorCard';
import { XauTradeIdeaAnalysisSection } from '../components/widgets/XauTradeIdeaAnalysisSection';
import { UnifiedIntelligencePanel } from '../components/widgets/UnifiedIntelligencePanel';
import { MarketSentimentWidget } from '../components/widgets/MarketSentimentWidget';
import { AssetPerformanceHeatmap } from '../components/widgets/AssetPerformanceHeatmap';
import { DataSourcesStatusPanel } from '../components/widgets/DataSourcesStatusPanel';
import { CalibrationAuditPanel } from '../components/widgets/CalibrationAuditPanel';
import { MarketDataStatusBadge } from '../components/common/MarketDataStatusBadge';
import { ModuleConclusionBar } from '../components/conclusions/ModuleConclusionBar';
import {
  buildAtrVolatilityConclusion,
  buildPatternsAndClustersConclusion,
} from '../engine/conclusions/marketConclusions';

export function AnalyticsScreen() {
  const {
    instruments,
    selectedSymbol,
    selectedTimeframe,
    seriesCache,
    predefinedSR,
    connectionState,
    xauAnalysisReport,
    instrumentAvailability,
    riskSettings,
    intelligenceEngineMode,
    activeStrategyDeployment,
    setSelectedSymbol,
    setSelectedTimeframe,
    setActiveScreen,
    openCreateAlertModal,
  } = useArgonStore();

  const [showChart, setShowChart] = useState(true);
  const [showCalibrationAudit, setShowCalibrationAudit] = useState(false);
  const [showLegacyDeepDive, setShowLegacyDeepDive] = useState(false);
  const [showAdvancedAtr, setShowAdvancedAtr] = useState(false);
  const [showPatternClusters, setShowPatternClusters] = useState(false);
  const [showCrossAssetIntel, setShowCrossAssetIntel] = useState(false);
  const [showDisagreements, setShowDisagreements] = useState(false);

  const safeInstruments = useMemo(() => ensureArray(instruments), [instruments]);
  const safeSeriesCache = seriesCache ?? {};
  const safeAvailability = instrumentAvailability ?? {};

  const instrument = useMemo(
    () => safeInstruments.find((i) => i.symbol === selectedSymbol) ?? safeInstruments[0],
    [safeInstruments, selectedSymbol]
  );

  const tfInterval = TIMEFRAME_SPECS[selectedTimeframe]?.apiInterval ?? '4h';
  const candles =
    (instrument && safeSeriesCache[`${instrument.symbol}_${tfInterval}`]?.candles) ??
    (instrument && safeSeriesCache[`${instrument.symbol}_1day`]?.candles) ??
    [];

  const atrReport = useMemo(
    () =>
      instrument
        ? computeRealTimeAtrReport({
            instrument,
            timeframe: selectedTimeframe,
            period: 14,
            candles,
            seriesCache: safeSeriesCache,
            riskSettings,
          })
        : null,
    [candles, instrument, selectedTimeframe, safeSeriesCache, riskSettings]
  );

  const marketSnapshot = useMemo(() => {
    const sym = instrument?.symbol ?? 'XAU/USD';
    if (xauAnalysisReport?.marketSnapshot && xauAnalysisReport.symbol === sym) {
      return xauAnalysisReport.marketSnapshot;
    }
    return buildMarketSnapshot({
      symbol: sym,
      seriesCache: safeSeriesCache,
      activeTimeframe: selectedTimeframe,
      preferredProvider: xauAnalysisReport?.primarySourceProvider ?? null,
      connectionState,
      verifiedSpotRecord: safeAvailability[sym.toUpperCase()] ?? null,
    });
  }, [
    xauAnalysisReport,
    instrument,
    safeSeriesCache,
    selectedTimeframe,
    connectionState,
    safeAvailability,
  ]);

  const activeReport =
    instrument && xauAnalysisReport && xauAnalysisReport.symbol === instrument.symbol
      ? xauAnalysisReport
      : null;

  const authoritative = useMemo(
    () =>
      instrument
        ? buildAuthoritativeDashboardState({
            instrument,
            selectedTimeframe,
            report: activeReport,
            snapshot: marketSnapshot,
            atrReport,
            connectionState,
            intelligenceEngineMode,
          })
        : null,
    [
      instrument,
      selectedTimeframe,
      activeReport,
      marketSnapshot,
      atrReport,
      connectionState,
      intelligenceEngineMode,
    ]
  );

  const srLevels = useMemo(() => {
    if (!instrument) return [];
    const dyn = detectSupportResistance(candles, instrument);
    return dyn.length > 0 ? dyn : ensureArray(predefinedSR?.[instrument.symbol]);
  }, [candles, instrument, predefinedSR]);

  const patterns = useMemo(
    () => detectPriceActionPatterns(candles, selectedTimeframe),
    [candles, selectedTimeframe]
  );

  if (!instrument || !authoritative) {
    return (
      <div className="bg-[#111827] border border-[#283548] rounded-xl p-6 text-xs text-[#94A3B8]">
        Initializing institutional analytics…
      </div>
    );
  }

  const decisionTone =
    authoritative.decision === 'BUY'
      ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40'
      : authoritative.decision === 'SELL'
        ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40'
        : 'bg-[#FFD700]/12 text-[#FFD700] border-[#FFD700]/35';

  return (
    <div className="space-y-4 pb-8">
      {/* Top Asset & Timeframe Selector Bar + Authoritative Consensus Strip */}
      <div className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveScreen('DASHBOARD')}
              className="h-8 px-2.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-xs font-semibold text-[#94A3B8] hover:text-[#F8FAFC] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Command Centre</span>
            </button>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-base sm:text-lg font-extrabold text-[#F8FAFC]">
                  {instrument.symbol} Full Analysis
                </h1>
                <span className="text-xs font-mono font-bold text-[#11CDEF]">
                  {authoritative.timeframe}
                </span>
                <span className="text-sm font-mono font-extrabold tabular-nums text-[#F8FAFC]">
                  {authoritative.price !== null
                    ? formatPrice(authoritative.price, instrument.decimalPlaces)
                    : 'Unavailable'}
                </span>
              </div>
              <p className="text-[11px] font-mono text-[#64748B]">
                Narratives, indicator readiness, detailed AMD, multi-timeframe matrix &amp; technical evidence audits
              </p>
              <div className="mt-1 inline-flex flex-wrap items-center gap-1.5 rounded border border-[#00E676]/40 bg-[#00E676]/10 px-2 py-0.5 text-[10px] font-mono text-[#CBD5E1]">
                <span className="text-[#00E676] font-extrabold">ACTIVE STRATEGY:</span>
                <strong className="text-[#F8FAFC]">
                  {activeStrategyDeployment.strategyName} ({activeStrategyDeployment.strategyVersion})
                </strong>
                <span className="text-[#94A3B8]">
                  · Min {activeStrategyDeployment.rulesSnapshot.minRiskReward.toFixed(2)}R / Target{' '}
                  {activeStrategyDeployment.rulesSnapshot.targetRMultiple.toFixed(2)}R
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            {/* Quick 8-Asset Switcher */}
            <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-0.5">
              {QUICK_8_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => setSelectedSymbol(sym)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold whitespace-nowrap transition-colors cursor-pointer ${
                    selectedSymbol === sym
                      ? 'bg-[#5E72E4] text-white'
                      : 'bg-[#090D1A] text-[#94A3B8] border border-[#1E293B] hover:text-[#F8FAFC]'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>

            {/* Timeframe Selector */}
            <div className="flex flex-wrap items-center rounded-lg bg-[#090D1A] p-0.5 border border-[#1E293B] max-w-full">
              {TIMEFRAME_LIST.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setSelectedTimeframe(tf)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                    selectedTimeframe === tf
                      ? 'bg-[#11CDEF] text-[#090D1A]'
                      : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {TIMEFRAME_SPECS[tf].shortLabel}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowChart((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-xs font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              {showChart ? 'Hide Chart' : 'Show Chart'}
            </button>
          </div>
        </div>

        {/* Authoritative Baseline Bar (Synced with Dashboard) */}
        <div className="pt-3 border-t border-[#1E293B] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono">
            <MarketDataStatusBadge
              operationalStatus={authoritative.operationalStatus}
              operationalLabel={authoritative.operationalStatusLabel}
              provider={authoritative.providerLabel}
              retrievedAtUtc={authoritative.retrievedAtUtc}
              retrievedAtCat={authoritative.retrievedAtCat}
              latestCandleIsComplete={authoritative.latestCandleIsComplete}
              compact
            />
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded border font-extrabold ${decisionTone}`}
            >
              {authoritative.decisionLabel}
            </span>
            <span className="text-[#94A3B8]">
              Setup:{' '}
              <strong
                className={
                  authoritative.opportunityClassification === 'CONFIRMED_SETUP'
                    ? 'text-[#00E676]'
                    : authoritative.opportunityClassification === 'DEVELOPING_SETUP'
                      ? 'text-[#FFD700]'
                      : 'text-[#CBD5E1]'
                }
              >
                {authoritative.opportunityLabel}
              </strong>
            </span>
            <span className="text-[#94A3B8]">
              Bias:{' '}
              <strong
                className={
                  authoritative.directionalBias === 'BULLISH'
                    ? 'text-[#00E676]'
                    : authoritative.directionalBias === 'BEARISH'
                      ? 'text-[#FF3366]'
                      : 'text-[#FFD700]'
                }
              >
                {authoritative.directionalBias}
              </strong>
            </span>
            <span className="text-[#94A3B8] tabular-nums">
              Confluence:{' '}
              <strong className="text-[#F8FAFC]">
                {authoritative.confluence.passedCount}/{authoritative.confluence.totalChecks}
              </strong>{' '}
              <span className="text-[#64748B]">
                (Ess {authoritative.confluence.essentialPassed}/{authoritative.confluence.essentialTotal})
              </span>
            </span>
            <span className="text-[#94A3B8]">
              AMD: <strong className="text-[#F8FAFC]">{authoritative.amd.label}</strong>
            </span>
            <span className="text-[#94A3B8]">
              News:{' '}
              <strong
                className={
                  authoritative.newsRisk.level === 'HIGH'
                    ? 'text-[#FF3366]'
                    : authoritative.newsRisk.level === 'ELEVATED'
                      ? 'text-[#FFD700]'
                      : authoritative.newsRisk.level === 'LOW'
                        ? 'text-[#00E676]'
                        : 'text-[#94A3B8]'
                }
              >
                {authoritative.newsRisk.label}
              </strong>
            </span>
          </div>

          {authoritative.disagreements.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDisagreements((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FFD700] hover:underline cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>
                {authoritative.disagreements.length} Module Disagreement
                {authoritative.disagreements.length === 1 ? '' : 's'}
              </span>
              {showDisagreements ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>

        {showDisagreements && authoritative.disagreements.length > 0 && (
          <div className="rounded-lg border border-[#FFD700]/30 bg-[#090D1A] p-3 divide-y divide-[#1E293B] text-xs">
            {authoritative.disagreements.map((item) => (
              <div key={item.id} className="py-2 first:pt-0 last:pb-0 space-y-0.5">
                <div className="font-bold text-[#FFD700]">{item.title}</div>
                <p className="text-[#CBD5E1] leading-relaxed">{item.explanation}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Chart */}
      {showChart && <InteractiveChartCard />}

      {/* Primary Deep Intelligence Module (Indicator Readiness, 8-Stage Narratives, Detailed AMD, MTF Matrix, Evidence Audit) */}
      <UnifiedIntelligencePanel />

      {/* =====================================================================
          PROGRESSIVE DISCLOSURE INSTITUTIONAL MODULES
          Legacy 13-Step Breakdown, ATR Telemetry, Pattern/Cluster Scanner & Cross-Asset
         ===================================================================== */}
      <div className="space-y-3">
        {/* Module 0: Decision Engine Calibration Audit & Historical Walk-Forward Validation */}
        <div className="bg-[#111827] border border-[#283548] rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowCalibrationAudit((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#161F33] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <BarChart3 className="w-4 h-4 text-[#11CDEF]" />
              <div>
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                  Decision Engine Calibration Audit &amp; Historical Validation
                </span>
                <p className="text-[11px] text-[#94A3B8]">
                  WAIT rejection breakdown, Baseline vs. Calibrated walk-forward backtest &amp; paper journal validation
                </p>
              </div>
            </div>
            {showCalibrationAudit ? (
              <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
            )}
          </button>
          {showCalibrationAudit && (
            <div className="p-4 border-t border-[#1E293B]">
              <CalibrationAuditPanel />
            </div>
          )}
        </div>

        {/* Module A: Detailed Multi-Step Price Action & Legacy Audit Breakdown */}
        <div className="bg-[#111827] border border-[#283548] rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowLegacyDeepDive((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#161F33] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <BookOpen className="w-4 h-4 text-[#FFD700]" />
              <div>
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                  Multi-Step Price Action Breakdown &amp; Module Explanations (Sections A–E)
                </span>
                <p className="text-[11px] text-[#94A3B8]">
                  EMA 20/50 trend filter, breakout checklist, contextual candlestick confirmations &amp; legacy comparison
                </p>
              </div>
            </div>
            {showLegacyDeepDive ? (
              <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
            )}
          </button>
          {showLegacyDeepDive && (
            <div className="p-4 border-t border-[#1E293B]">
              <XauTradeIdeaAnalysisSection />
            </div>
          )}
        </div>

        {/* Module B: Real-Time ATR & Multi-Timeframe Volatility Telemetry */}
        <div className="bg-[#111827] border border-[#283548] rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAdvancedAtr((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#161F33] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <Activity className="w-4 h-4 text-[#11CDEF]" />
              <div>
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                  ATR Volatility Telemetry &amp; Dynamic Stop-Loss Bands
                </span>
                <p className="text-[11px] text-[#94A3B8]">
                  ATR(7/14/21), True Range 24-bar sparkline, bar exhaustion meter &amp; 5M–1D horizon
                </p>
              </div>
            </div>
            {showAdvancedAtr ? (
              <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
            )}
          </button>
          {showAdvancedAtr && (
            <div className="p-4 border-t border-[#1E293B] space-y-3">
              <RealTimeAtrIndicatorCard />
              <ModuleConclusionBar
                conclusion={buildAtrVolatilityConclusion(atrReport, instrument.decimalPlaces)}
                compact
              />
            </div>
          )}
        </div>

        {/* Module C: Raw Candlestick Pattern Detections & Structural S&R Cluster Matrix */}
        <div className="bg-[#111827] border border-[#283548] rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowPatternClusters((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#161F33] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-4 h-4 text-[#FFD700]" />
              <div>
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                  Algorithmic Pattern Detections ({patterns.length}) &amp; S&amp;R Cluster Matrix ({srLevels.length})
                </span>
                <p className="text-[11px] text-[#94A3B8]">
                  Pin Bars, Engulfing, Inside Bars, Fakey setups and pivot bounce cluster strength
                </p>
              </div>
            </div>
            {showPatternClusters ? (
              <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
            )}
          </button>
          {showPatternClusters && (
            <div className="p-4 border-t border-[#1E293B] grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Detected Patterns */}
              <div className="lg:col-span-7 space-y-2.5">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#11CDEF]">
                  Detected Price Action Signals ({instrument.symbol} · {selectedTimeframe})
                </h4>
                {patterns.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    No high-threshold candlestick patterns detected on the latest bars.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {patterns.map((pat) => (
                      <div
                        key={pat.id}
                        className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3 space-y-2 flex flex-col justify-between"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-extrabold text-[#F8FAFC]">
                              {pat.name}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                                pat.bias === 'BULLISH'
                                  ? 'bg-[#00E676]/15 text-[#00E676]'
                                  : pat.bias === 'BEARISH'
                                    ? 'bg-[#FF3366]/15 text-[#FF3366]'
                                    : 'bg-[#FFD700]/15 text-[#FFD700]'
                              }`}
                            >
                              {pat.bias}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                            {pat.description}
                          </p>
                        </div>

                        <div className="pt-2 border-t border-[#1E293B] flex items-center justify-between">
                          <span className="text-xs font-mono font-bold tabular-nums text-[#11CDEF]">
                            Level: {formatRawPrice(pat.priceLevel, instrument.decimalPlaces)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              openCreateAlertModal({
                                symbol: instrument.symbol,
                                condition: 'PATTERN_CONFIRMED',
                                targetPrice: pat.priceLevel,
                                note: `${pat.name} (${pat.bias}) on ${selectedTimeframe}`,
                              })
                            }
                            className="px-2.5 py-1 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-bold text-[#F8FAFC] flex items-center gap-1 cursor-pointer"
                          >
                            <BellPlus className="w-3 h-3 text-[#11CDEF]" />
                            <span>Arm Alert</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Structural S&R Cluster List */}
              <div className="lg:col-span-5 space-y-2.5">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#00E676]">
                  Dynamic S&amp;R Clusters ({instrument.symbol})
                </h4>
                <div className="space-y-2">
                  {srLevels.map((lvl) => {
                    const isSupport = lvl.type === 'SUPPORT';
                    return (
                      <div
                        key={lvl.id}
                        className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3 flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-mono font-extrabold ${
                                isSupport
                                  ? 'bg-[#00E676]/15 text-[#00E676]'
                                  : 'bg-[#FF3366]/15 text-[#FF3366]'
                              }`}
                            >
                              {lvl.type}
                            </span>
                            <span className="text-xs font-mono font-extrabold tabular-nums text-[#F8FAFC]">
                              {formatRawPrice(lvl.price, instrument.decimalPlaces)}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono text-[#64748B] block mt-0.5">
                            {lvl.touchCount} touches · Strength: {lvl.strength}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            openCreateAlertModal({
                              symbol: instrument.symbol,
                              condition: isSupport
                                ? 'APPROACHING_SUPPORT'
                                : 'APPROACHING_RESISTANCE',
                              targetPrice: lvl.price,
                              note: `${lvl.strength} ${lvl.type} cluster (${lvl.touchCount} touches)`,
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-bold text-[#11CDEF] flex items-center gap-1 cursor-pointer"
                        >
                          <BellPlus className="w-3 h-3" />
                          <span>Alert</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="lg:col-span-12">
                <ModuleConclusionBar
                  conclusion={buildPatternsAndClustersConclusion({
                    symbol: instrument.symbol,
                    timeframe: selectedTimeframe,
                    patterns,
                    srLevels,
                    dp: instrument.decimalPlaces,
                  })}
                  compact
                />
              </div>
            </div>
          )}
        </div>

        {/* Module D: Multi-Asset Signal Cards, Heatmap & Data Sources */}
        <div className="bg-[#111827] border border-[#283548] rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowCrossAssetIntel((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#161F33] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <Layers className="w-4 h-4 text-[#5E72E4]" />
              <div>
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                  Cross-Asset Sentiment, Correlation Heatmap &amp; API Data Sources
                </span>
                <p className="text-[11px] text-[#94A3B8]">
                  Multi-asset sentiment cards, performance matrix &amp; Twelve Data / Metalflow feed diagnostics
                </p>
              </div>
            </div>
            {showCrossAssetIntel ? (
              <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
            )}
          </button>
          {showCrossAssetIntel && (
            <div className="p-4 border-t border-[#1E293B] space-y-4">
              <DataSourcesStatusPanel />
              <MarketSentimentWidget />
              <AssetPerformanceHeatmap />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

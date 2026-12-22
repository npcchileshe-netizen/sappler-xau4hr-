import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  BellPlus,
  Calculator,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Globe2,
  LineChart,
  Newspaper,
  PlusCircle,
  ShieldAlert,
} from 'lucide-react';
import { useArgonStore } from '../store/useArgonStore';
import { computeRealTimeAtrReport } from '../engine/argonAnalysisEngine';
import { buildMarketSnapshot } from '../engine/marketSnapshot';
import {
  buildAuthoritativeDashboardState,
  type AuthoritativeDecision,
  type AuthoritativeLevelItem,
  type AuthoritativeNewsRiskLevel,
} from '../engine/authoritativeSnapshot';
import { formatPrice, formatRawPrice } from '../engine/calculations';
import { TIMEFRAME_SPECS, type AppScreen } from '../types/argon';
import { ensureArray } from '../utils/safeData';
import { InteractiveChartCard } from '../components/widgets/InteractiveChartCard';
import { TradingScenariosPanel } from '../components/widgets/TradingScenariosPanel';
import { IntelligentOrderGeneratorPanel } from '../components/widgets/IntelligentOrderGeneratorPanel';
import { MarketDataStatusBadge } from '../components/common/MarketDataStatusBadge';
import { formatZambiaCat } from '../utils/timezone';
import { SapplerIntelligenceSummary } from '../components/conclusions/SapplerIntelligenceSummary';
import { ModuleConclusionBar } from '../components/conclusions/ModuleConclusionBar';
import {
  buildDashboardKeyLevelsConclusion,
  buildDashboardOverviewConclusion,
} from '../engine/conclusions/marketConclusions';

function getDecisionStyle(decision: AuthoritativeDecision): {
  badge: string;
  accentText: string;
} {
  if (decision === 'BUY') {
    return {
      badge: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40',
      accentText: 'text-[#00E676]',
    };
  }
  if (decision === 'SELL') {
    return {
      badge: 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40',
      accentText: 'text-[#FF3366]',
    };
  }
  return {
    badge: 'bg-[#FFD700]/12 text-[#FFD700] border-[#FFD700]/35',
    accentText: 'text-[#FFD700]',
  };
}

function getBiasTextClass(bias: string): string {
  if (bias === 'BULLISH') return 'text-[#00E676]';
  if (bias === 'BEARISH') return 'text-[#FF3366]';
  return 'text-[#FFD700]';
}

function getNewsRiskTextClass(level: AuthoritativeNewsRiskLevel): string {
  if (level === 'HIGH') return 'text-[#FF3366]';
  if (level === 'ELEVATED') return 'text-[#FFD700]';
  if (level === 'LOW') return 'text-[#00E676]';
  return 'text-[#94A3B8]';
}

export function DashboardScreen() {
  const {
    instruments,
    selectedSymbol,
    selectedTimeframe,
    seriesCache,
    trades,
    alerts,
    news,
    connectionState,
    xauAnalysisReport,
    instrumentAvailability,
    riskSettings,
    intelligenceEngineMode,
    activeStrategyDeployment,
    setSelectedSymbol,
    setActiveScreen,
    openPlaceTradeModal,
    openCreateAlertModal,
    sendSetupToRiskDesk,
  } = useArgonStore();

  const [detailsExpanded, setDetailsExpanded] = useState(false);

  const safeInstruments = useMemo(() => ensureArray(instruments), [instruments]);
  const safeTrades = useMemo(() => ensureArray(trades), [trades]);
  const safeAlerts = useMemo(() => ensureArray(alerts), [alerts]);
  const safeNews = useMemo(() => ensureArray(news), [news]);
  const safeSeriesCache = seriesCache ?? {};
  const safeAvailability = instrumentAvailability ?? {};

  const activeInstrument = useMemo(
    () =>
      safeInstruments.find((i) => i.symbol === selectedSymbol) ??
      safeInstruments.find((i) => i.symbol === 'XAU/USD') ??
      safeInstruments[0],
    [safeInstruments, selectedSymbol]
  );

  const activeCandles = useMemo(() => {
    if (!activeInstrument) return [];
    const tfInterval = TIMEFRAME_SPECS[selectedTimeframe]?.apiInterval ?? '4h';
    return (
      safeSeriesCache[`${activeInstrument.symbol}_${tfInterval}`]?.candles ??
      safeSeriesCache[`${activeInstrument.symbol}_4h`]?.candles ??
      safeSeriesCache[`${activeInstrument.symbol}_1h`]?.candles ??
      safeSeriesCache[`${activeInstrument.symbol}_1day`]?.candles ??
      []
    );
  }, [safeSeriesCache, activeInstrument, selectedTimeframe]);

  const atrReport = useMemo(
    () =>
      activeInstrument
        ? computeRealTimeAtrReport({
            instrument: activeInstrument,
            timeframe: selectedTimeframe,
            period: 14,
            candles: activeCandles,
            seriesCache: safeSeriesCache,
            riskSettings,
          })
        : null,
    [activeCandles, activeInstrument, selectedTimeframe, safeSeriesCache, riskSettings]
  );

  const marketSnapshot = useMemo(() => {
    const sym = activeInstrument?.symbol ?? 'XAU/USD';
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
    activeInstrument,
    safeSeriesCache,
    selectedTimeframe,
    connectionState,
    safeAvailability,
  ]);

  const activeReport =
    activeInstrument && xauAnalysisReport && xauAnalysisReport.symbol === activeInstrument.symbol
      ? xauAnalysisReport
      : null;

  const state = useMemo(
    () =>
      activeInstrument
        ? buildAuthoritativeDashboardState({
            instrument: activeInstrument,
            selectedTimeframe,
            report: activeReport,
            snapshot: marketSnapshot,
            atrReport,
            connectionState,
            intelligenceEngineMode,
          })
        : null,
    [
      activeInstrument,
      selectedTimeframe,
      activeReport,
      marketSnapshot,
      atrReport,
      connectionState,
      intelligenceEngineMode,
    ]
  );

  const openTradesCount = useMemo(
    () => safeTrades.filter((t) => t.status === 'OPEN').length,
    [safeTrades]
  );
  const activeAlertsCount = useMemo(
    () => safeAlerts.filter((a) => a.isActive).length,
    [safeAlerts]
  );
  const highImpactNewsCount = useMemo(
    () => safeNews.filter((n) => n.impact === 'HIGH').length,
    [safeNews]
  );

  if (!activeInstrument || !state) {
    return (
      <div className="bg-[#111827] border border-[#283548] rounded-xl p-6 text-xs text-[#94A3B8]">
        Initializing XAU4HR market terminal…
      </div>
    );
  }

  const dp = state.decimalPlaces;
  const decisionStyle = getDecisionStyle(state.decision);
  const decisionConclusion = buildDashboardOverviewConclusion(state);
  const keyLevelsConclusion = buildDashboardKeyLevelsConclusion(state);

  const resistanceLevels = [
    state.keyLevels.majorResistance,
    state.keyLevels.nearestResistance,
  ];
  const supportLevels = [
    state.keyLevels.nearestSupport,
    state.keyLevels.majorSupport,
  ];

  const handleArmLevelAlert = (lvl: AuthoritativeLevelItem) => {
    if (lvl.price === null) return;
    openCreateAlertModal({
      symbol: state.symbol,
      condition:
        lvl.side === 'SUPPORT' ? 'APPROACHING_SUPPORT' : 'APPROACHING_RESISTANCE',
      targetPrice: lvl.price,
      note: `${lvl.label} (${lvl.timeframe})`,
    });
  };

  const quickNavItems: ReadonlyArray<{
    id: AppScreen;
    label: string;
    meta: string;
    icon: typeof LineChart;
    accent: string;
  }> = [
    {
      id: 'ANALYTICS',
      label: 'Full Analysis',
      meta: 'Narratives, AMD, MTF & audits',
      icon: LineChart,
      accent: 'text-[#11CDEF]',
    },
    {
      id: 'STRATEGY_LAB',
      label: 'Strategy Lab',
      meta: 'Backtest, Paper & Exp. 001',
      icon: FlaskConical,
      accent: 'text-[#00E676]',
    },
    {
      id: 'RISK_DESK',
      label: 'Risk Desk',
      meta: `${openTradesCount} open paper · Lot sizing`,
      icon: Calculator,
      accent: 'text-[#FFD700]',
    },
    {
      id: 'NEWS',
      label: 'News',
      meta:
        state.newsRisk.isUnavailable
          ? 'Macro calendar & wire'
          : `${highImpactNewsCount} high-impact catalyst${highImpactNewsCount === 1 ? '' : 's'}`,
      icon: Newspaper,
      accent: state.newsRisk.level === 'HIGH' ? 'text-[#FF3366]' : 'text-[#94A3B8]',
    },
    {
      id: 'ALERTS',
      label: 'Surveillance',
      meta: `${activeAlertsCount} active alert${activeAlertsCount === 1 ? '' : 's'}`,
      icon: Bell,
      accent: 'text-[#00E676]',
    },
    {
      id: 'MARKETS',
      label: 'Watchlist',
      meta: `${safeInstruments.length} tracked instruments`,
      icon: Globe2,
      accent: 'text-[#5E72E4]',
    },
  ];

  const renderLevelRow = (lvl: AuthoritativeLevelItem) => {
    const isRes = lvl.side === 'RESISTANCE';
    const hasPrice = lvl.price !== null;
    const isDiscovery = lvl.source === 'PRICE_DISCOVERY';
    const hasZoneBand =
      hasPrice &&
      lvl.zoneLow !== null &&
      lvl.zoneHigh !== null &&
      Math.abs(lvl.zoneHigh - lvl.zoneLow) > 0.01;

    return (
      <div
        key={lvl.tier}
        className="py-2.5 flex items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className={`text-[11px] font-bold uppercase tracking-wider ${
                isRes ? 'text-[#FF3366]' : 'text-[#00E676]'
              }`}
            >
              {lvl.label}
            </span>
            <span className="text-[10px] font-mono text-[#64748B]">
              {lvl.timeframe}
            </span>
          </div>

          {hasPrice ? (
            <div className="flex flex-wrap items-baseline gap-x-2 mt-0.5">
              <span className="text-sm font-mono font-extrabold tabular-nums text-[#F8FAFC]">
                {formatPrice(lvl.price!, dp)}
              </span>
              {hasZoneBand && (
                <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                  ({formatRawPrice(lvl.zoneLow!, dp)}–{formatRawPrice(lvl.zoneHigh!, dp)})
                </span>
              )}
            </div>
          ) : (
            <div className="text-xs font-mono text-[#94A3B8] mt-0.5">
              {isDiscovery ? 'Price discovery (no overhead swing)' : 'No verified level in window'}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {hasPrice && lvl.distancePrice !== null && lvl.distancePct !== null && (
            <div className="text-right font-mono tabular-nums">
              <div className="text-xs font-semibold text-[#CBD5E1]">
                {lvl.distancePrice >= 0 ? '+' : ''}
                {lvl.distancePrice.toFixed(dp)}
              </div>
              <div className="text-[10px] text-[#64748B]">
                {lvl.distancePct >= 0 ? '+' : ''}
                {lvl.distancePct.toFixed(2)}%
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={!hasPrice}
            onClick={() => handleArmLevelAlert(lvl)}
            className="h-7 px-2 rounded-md bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[11px] font-semibold text-[#94A3B8] hover:text-[#11CDEF] disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center gap-1 transition-colors cursor-pointer"
            title={hasPrice ? `Arm alert at ${lvl.label}` : 'Level unavailable'}
          >
            <BellPlus className="w-3 h-3" />
            <span className="hidden sm:inline">Alert</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-8 overflow-x-hidden">
      {/* ===================================================================
          1. COMPACT MARKET STATUS HEADER
         =================================================================== */}
      <section
        aria-label="Market Status Header"
        className="bg-[#111827] border border-[#283548] rounded-xl px-4 py-3.5 sm:px-5"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Left: Instrument, Price, % Change, Timeframe & Feed Metadata */}
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
            <div className="flex items-center gap-2">
              <h1 className="text-base sm:text-lg font-extrabold tracking-tight text-[#F8FAFC]">
                {state.symbol}
              </h1>
              <span className="text-xs font-mono font-bold text-[#11CDEF]">
                {state.timeframe}
              </span>
              {state.symbol !== 'XAU/USD' && (
                <button
                  type="button"
                  onClick={() => setSelectedSymbol('XAU/USD')}
                  className="text-[11px] font-mono text-[#FFD700] hover:underline cursor-pointer"
                >
                  Return to XAU/USD
                </button>
              )}
            </div>

            <div className="flex items-baseline gap-2.5">
              <span className="text-xl sm:text-2xl font-mono font-extrabold tabular-nums text-[#F8FAFC]">
                {state.price !== null ? formatPrice(state.price, dp) : 'Unavailable'}
              </span>

              {state.dailyChangeAvailable && state.dailyChangePct !== null ? (
                <span
                  className={`text-sm font-mono font-bold tabular-nums ${
                    state.dailyChangePct >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                  }`}
                >
                  {state.dailyChangePct >= 0 ? '+' : ''}
                  {state.dailyChangePct.toFixed(2)}%
                </span>
              ) : (
                <span className="text-xs font-mono text-[#64748B]">
                  24H % unavailable
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <MarketDataStatusBadge
                operationalStatus={state.operationalStatus}
                operationalLabel={state.operationalStatusLabel}
                provider={state.providerLabel}
                retrievedAtUtc={state.retrievedAtUtc}
                retrievedAtCat={state.retrievedAtCat}
                latestCandleIsComplete={state.latestCandleIsComplete}
                bidAskAvailable={state.bidAskAvailable}
                bidAskNote={state.bidAskNote}
              />
              {state.lastCandleUtc && (
                <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
                  Candle: {state.lastCandleUtc.slice(11, 16)} UTC (
                  {formatZambiaCat(state.lastCandleUtc, false).replace(' CAT', '')} CAT)
                </span>
              )}
              <button
                type="button"
                onClick={() => setActiveScreen('STRATEGY_LAB')}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[#00E676]/45 bg-[#00E676]/10 text-[10px] font-mono text-[#CBD5E1] hover:border-[#00E676] cursor-pointer"
                title={`Active strategy configuration: Min ${activeStrategyDeployment.rulesSnapshot.minRiskReward.toFixed(2)}R / Target ${activeStrategyDeployment.rulesSnapshot.targetRMultiple.toFixed(2)}R · Click to open Strategy Manager`}
              >
                <span className="text-[#00E676] font-extrabold">ACTIVE STRATEGY:</span>
                <strong className="text-[#F8FAFC] truncate max-w-[180px] sm:max-w-[260px]">
                  {activeStrategyDeployment.strategyName} ({activeStrategyDeployment.strategyVersion})
                </strong>
                <span className="text-[#94A3B8] hidden sm:inline">
                  · Min {activeStrategyDeployment.rulesSnapshot.minRiskReward.toFixed(2)}R / Target{' '}
                  {activeStrategyDeployment.rulesSnapshot.targetRMultiple.toFixed(2)}R
                </span>
              </button>
            </div>
          </div>

          {/* Right: Volatility Status + Compact Execution Actions */}
          <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2.5">
            {state.volatility.isWarning ? (
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold ${
                  state.volatility.level === 'EXTREME'
                    ? 'bg-[#FF3366]/12 border-[#FF3366]/40 text-[#FF3366]'
                    : 'bg-[#FFD700]/12 border-[#FFD700]/40 text-[#FFD700]'
                }`}
                title={state.volatility.detail}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{state.volatility.label}</span>
                {state.volatility.atrValue !== null && (
                  <span className="font-mono tabular-nums text-[11px] opacity-90">
                    · ATR {formatRawPrice(state.volatility.atrValue, dp)}
                  </span>
                )}
              </div>
            ) : (
              <div
                className="inline-flex items-center gap-1.5 text-xs font-mono text-[#94A3B8]"
                title={state.volatility.detail}
              >
                <Activity className="w-3.5 h-3.5 text-[#11CDEF] shrink-0" />
                <span>{state.volatility.label}</span>
                {state.volatility.atrValue !== null && (
                  <span className="tabular-nums text-[#CBD5E1]">
                    · ATR {formatRawPrice(state.volatility.atrValue, dp)}
                  </span>
                )}
              </div>
            )}

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  openPlaceTradeModal({
                    symbol: state.symbol,
                    type: state.decision === 'SELL' ? 'SELL' : 'BUY',
                  })
                }
                className="h-8 px-3 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>Paper Order</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  openCreateAlertModal({
                    symbol: state.symbol,
                    targetPrice: state.price ?? activeInstrument.currentPrice,
                  })
                }
                className="h-8 px-2.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[#CBD5E1] hover:text-[#F8FAFC] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <BellPlus className="w-3.5 h-3.5 text-[#11CDEF]" />
                <span>Alert</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================
          1B. UNIVERSAL SAPPler INTELLIGENCE SUMMARY (FULL EXECUTIVE CARD)
         =================================================================== */}
      <SapplerIntelligenceSummary variant="full" />

      {/* ===================================================================
          2 & 3. TRADING DECISION CARD + KEY SUPPORT & RESISTANCE LEVELS
         =================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* 2. TRADING DECISION CARD */}
        <section
          aria-label="Trading Decision"
          className="lg:col-span-7 bg-[#111827] border border-[#283548] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-4">
            {/* Verdict Header */}
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-[#1E293B]">
              <div className="flex items-center gap-3">
                <span
                  className={`inline-flex items-center justify-center min-w-[74px] px-3.5 py-1.5 rounded-lg border text-base sm:text-lg font-mono font-extrabold tracking-wide ${decisionStyle.badge}`}
                >
                  {state.decisionLabel}
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono uppercase tracking-wider">
                    <span className="font-bold text-[#94A3B8]">Opportunity</span>
                    <span className="text-[#64748B]">·</span>
                    <span
                      className={`font-extrabold ${
                        state.opportunityClassification === 'CONFIRMED_SETUP'
                          ? 'text-[#00E676]'
                          : state.opportunityClassification === 'DEVELOPING_SETUP'
                            ? 'text-[#FFD700]'
                            : 'text-[#94A3B8]'
                      }`}
                    >
                      {state.opportunityLabel}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-[#F8FAFC] mt-0.5">
                    {state.executionStatusLabel}
                  </div>
                </div>
              </div>

              <div className="text-right text-[11px] font-mono text-[#64748B]">
                <div>{state.dataStatusLabel}</div>
                <div className="text-[#94A3B8]">
                  {state.sourceEngine === 'PHASE3'
                    ? 'Phase 3 Calibrated Engine'
                    : state.sourceEngine === 'LEGACY'
                      ? 'Legacy Rollback'
                      : 'Standby'}
                </div>
              </div>
            </div>

            {/* 4 Authoritative Decision Pillars (Hairline columns, zero nested cards) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 pb-3.5 border-b border-[#1E293B]">
              <div>
                <div className="text-[11px] font-semibold text-[#64748B]">
                  Directional Bias
                </div>
                <div
                  className={`text-sm font-mono font-extrabold mt-0.5 ${getBiasTextClass(
                    state.directionalBias
                  )}`}
                >
                  {state.directionalBias}
                </div>
                <div className="text-[11px] text-[#94A3B8] truncate">
                  {state.marketRegime.replace(/_/g, ' ')}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-[#64748B]">
                  Confluence Score
                </div>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-sm font-mono font-extrabold tabular-nums text-[#F8FAFC]">
                    {state.confluence.passedCount}/{state.confluence.totalChecks}
                  </span>
                  <span className="text-[11px] font-mono font-bold text-[#FFD700]">
                    {state.confluence.tier}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-[#94A3B8] tabular-nums">
                  Ess {state.confluence.essentialPassed}/{state.confluence.essentialTotal} · Sup{' '}
                  {state.confluence.supportingPassed}/{state.confluence.supportingTotal}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-[#64748B]">
                  AMD Phase
                </div>
                <div className="text-sm font-bold text-[#F8FAFC] mt-0.5 truncate">
                  {state.amd.label}
                </div>
                <div className="text-[11px] font-mono text-[#94A3B8]">
                  {state.amd.evidenceQuality !== 'NONE'
                    ? `${state.amd.evidenceQuality} evidence`
                    : 'Standby'}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-[#64748B]">
                  News Risk
                </div>
                <div
                  className={`text-sm font-mono font-extrabold mt-0.5 truncate ${getNewsRiskTextClass(
                    state.newsRisk.level
                  )}`}
                  title={state.newsRisk.executionGuidance}
                >
                  {state.newsRisk.label}
                </div>
                <div className="text-[11px] text-[#94A3B8] truncate">
                  {state.newsRisk.isUnavailable
                    ? 'Feed unavailable'
                    : state.newsRisk.executionPosture === 'AVOID_EXECUTION'
                      ? 'Temporarily avoid'
                      : state.newsRisk.executionPosture === 'REDUCE_EXPOSURE'
                        ? 'Reduce exposure'
                        : state.newsRisk.executionPosture === 'CAUTION'
                          ? 'Proceed w/ caution'
                          : 'Proceed normally'}
                </div>
              </div>
            </div>

            {/* Concise Action Summary */}
            <p className="text-xs sm:text-[13px] text-[#CBD5E1] leading-relaxed">
              {state.decisionRationale}
            </p>

            {/* Explicit Bias-vs-Execution or Module Disagreement Callout */}
            {state.disagreements.length > 0 && (
              <div className="rounded-lg border border-[#FFD700]/30 bg-[#FFD700]/8 px-3 py-2 flex items-start gap-2 text-xs text-[#E2E8F0]">
                <ShieldAlert className="w-4 h-4 text-[#FFD700] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <span className="font-bold text-[#FFD700]">
                    {state.disagreements[0].title}:
                  </span>{' '}
                  <span className="text-[#CBD5E1]">{state.disagreements[0].explanation}</span>
                  {state.disagreements.length > 1 && (
                    <span className="text-[#94A3B8] font-mono text-[11px] ml-1.5">
                      (+{state.disagreements.length - 1} more below)
                    </span>
                  )}
                </div>
              </div>
            )}
            {/* Compact Plain-English Trading Decision Conclusion */}
            <ModuleConclusionBar conclusion={decisionConclusion} compact />
          </div>

          {/* Progressive Disclosure Footer */}
          <div className="pt-2 border-t border-[#1E293B] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setDetailsExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#11CDEF] hover:text-[#F8FAFC] transition-colors cursor-pointer"
              >
                <span>
                  {detailsExpanded
                    ? 'Hide setup details & module checks'
                    : 'Show setup details, confluence checks & disagreements'}
                </span>
                {detailsExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveScreen('ANALYTICS')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#94A3B8] hover:text-[#F8FAFC] transition-colors cursor-pointer"
              >
                <span>Full Analysis</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {detailsExpanded && (
              <div className="pt-3 border-t border-[#1E293B] space-y-3.5 text-xs">
                {/* Structured WAIT Diagnosis (when WAIT is active) */}
                {state.decision === 'WAIT' && state.waitDiagnosis?.isWait && (
                  <div className="bg-[#090D1A] border border-[#FFD700]/30 rounded-lg p-3 space-y-2 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[#1E293B]">
                      <span className="font-bold uppercase tracking-wider text-[#FFD700]">
                        WAIT Diagnosis · {state.waitDiagnosis.primaryReasonLabel}
                      </span>
                      {state.waitDiagnosis.nearestOpportunityZone.zoneLow !== null &&
                        state.waitDiagnosis.nearestOpportunityZone.zoneHigh !== null && (
                          <span className="font-mono tabular-nums text-[#11CDEF]">
                            Nearest Zone: {state.waitDiagnosis.nearestOpportunityZone.label} (
                            {formatRawPrice(state.waitDiagnosis.nearestOpportunityZone.zoneLow, dp)}–
                            {formatRawPrice(state.waitDiagnosis.nearestOpportunityZone.zoneHigh, dp)})
                          </span>
                        )}
                    </div>
                    <p className="text-[#E2E8F0] leading-relaxed">
                      {state.waitDiagnosis.primaryReason}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      <div>
                        <span className="text-[10px] font-mono font-bold uppercase text-[#00E676] block">
                          What Triggers BUY
                        </span>
                        <p className="text-[#CBD5E1] mt-0.5 leading-snug">
                          {state.waitDiagnosis.buyActivationCondition}
                        </p>
                      </div>
                      <div>
                        <span className="text-[10px] font-mono font-bold uppercase text-[#FF3366] block">
                          What Triggers SELL
                        </span>
                        <p className="text-[#CBD5E1] mt-0.5 leading-snug">
                          {state.waitDiagnosis.sellActivationCondition}
                        </p>
                      </div>
                    </div>
                    <div className="pt-1 border-t border-[#1E293B] text-[#94A3B8]">
                      <strong className="text-[#CBD5E1]">Invalidation:</strong>{' '}
                      {state.waitDiagnosis.dualInvalidationCondition}
                    </div>
                  </div>
                )}

                {/* Conditional Setup Reference Geometry */}
                {state.activeScenario && (
                  <div className="space-y-2.5 bg-[#090D1A] border border-[#1E293B] rounded-lg p-3">
                    {/* 4-Stage Decision Readiness Separation */}
                    {state.decisionReadiness && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pb-2.5 border-b border-[#1E293B] text-[10px] font-mono">
                        <div>
                          <span className="text-[#64748B] block">1. DIRECTIONAL BIAS</span>
                          <span className="text-[#CBD5E1] font-bold">
                            {state.decisionReadiness.directionalBias}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">2. SETUP FORMATION</span>
                          <span className="text-[#CBD5E1] font-bold">
                            {state.decisionReadiness.setupFormation}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">3. ENTRY CONFIRMATION</span>
                          <span
                            className={
                              state.decisionReadiness.entryConfirmation === 'CONFIRMED'
                                ? 'text-[#00E676] font-bold'
                                : state.decisionReadiness.entryConfirmation === 'CONFLICTING'
                                  ? 'text-[#FF3366] font-bold'
                                  : 'text-[#FFD700] font-bold'
                            }
                          >
                            {state.decisionReadiness.entryConfirmation}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B] block">4. EXECUTION READINESS</span>
                          <span
                            className={
                              state.decisionReadiness.executionReadiness === 'EXECUTABLE_BUY' ||
                              state.decisionReadiness.executionReadiness === 'EXECUTABLE_SELL'
                                ? 'text-[#00E676] font-bold'
                                : 'text-[#FFD700] font-bold'
                            }
                          >
                            {state.decisionReadiness.executionReadiness.replace(/_/g, ' ')}
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] block">
                          {state.decision === 'WAIT'
                            ? 'Conditional Entry Zones'
                            : `${state.decision} Entry Zone`}
                        </span>
                        {state.decision === 'WAIT' &&
                        state.bullishScenario &&
                        state.bearishScenario ? (
                          <div className="mt-1 space-y-0.5 font-mono tabular-nums text-[11px]">
                            <div className="text-[#00E676]">
                              Long {formatRawPrice(state.bullishScenario.entryZoneMin, dp)}–
                              {formatRawPrice(state.bullishScenario.entryZoneMax, dp)}
                            </div>
                            <div className="text-[#FF3366]">
                              Short {formatRawPrice(state.bearishScenario.entryZoneMin, dp)}–
                              {formatRawPrice(state.bearishScenario.entryZoneMax, dp)}
                            </div>
                          </div>
                        ) : (
                          <div className="mt-1 font-mono font-bold tabular-nums text-[#F8FAFC]">
                            {formatRawPrice(state.activeScenario.entryZoneMin, dp)}–
                            {formatRawPrice(state.activeScenario.entryZoneMax, dp)}
                          </div>
                        )}
                        <div className="text-[10px] font-mono tabular-nums text-[#11CDEF] mt-1">
                          Calc Entry Ref: {formatRawPrice(state.activeScenario.entryReferencePrice, dp)}
                        </div>
                      </div>

                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] block">
                          Risk &amp; Targets (From Calc Entry)
                        </span>
                        <div className="mt-1 font-mono tabular-nums text-[11px] text-[#CBD5E1]">
                          SL {formatRawPrice(state.activeScenario.stopLoss, dp)} · TP1{' '}
                          {formatRawPrice(state.activeScenario.tp1, dp)} (
                          {state.activeScenario.riskRewardTp1.toFixed(2)}R)
                        </div>
                        {(state.activeScenario.riskRewardAtSpot !== null &&
                          state.activeScenario.riskRewardAtSpot !== undefined) && (
                          <div className="text-[10px] font-mono tabular-nums text-[#FFD700] mt-0.5">
                            At Current Spot: {state.activeScenario.riskRewardAtSpot.toFixed(2)}R to TP1
                            {state.activeScenario.invalidationRiskRewardAtSpot !== null &&
                            state.activeScenario.invalidationRiskRewardAtSpot !== undefined
                              ? ` (${state.activeScenario.invalidationRiskRewardAtSpot.toFixed(2)}R vs Invalid.)`
                              : ''}
                          </div>
                        )}
                        <div className="text-[11px] text-[#94A3B8] truncate mt-0.5">
                          {state.invalidationSummary}
                        </div>
                      </div>

                    <div className="flex flex-col justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] block">
                          Next Trigger to Watch
                        </span>
                        <p className="text-[11px] text-[#CBD5E1] mt-0.5 leading-snug">
                          {state.nextMoveToWatch}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          sendSetupToRiskDesk(state.activeScenario!);
                          setActiveScreen('RISK_DESK');
                        }}
                        className="self-start text-[11px] font-bold text-[#FFD700] hover:underline cursor-pointer"
                      >
                        Calculate Lot Size →
                      </button>
                    </div>
                    </div>
                    {state.activeScenario.obstructingZoneWarning && (
                      <div className="text-[11px] font-medium text-[#FFD700] border-t border-[#1E293B] pt-2">
                        Barrier Notice: {state.activeScenario.obstructingZoneWarning}
                      </div>
                    )}
                  </div>
                )}

                {/* Essential vs. Supporting 7-Check Confluence Breakdown */}
                {state.confluence.checks.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold uppercase tracking-wider text-[#94A3B8]">
                        Confluence Checklist ({state.confluence.passedCount}/
                        {state.confluence.totalChecks})
                      </span>
                      <span className="font-mono tabular-nums text-[#64748B]">
                        Essential {state.confluence.essentialPassed}/{state.confluence.essentialTotal} ·
                        Supporting {state.confluence.supportingPassed}/{state.confluence.supportingTotal}
                      </span>
                    </div>
                    <div className="divide-y divide-[#1E293B] border border-[#1E293B] rounded-lg bg-[#090D1A] px-3">
                      {state.confluence.checks.map((chk) => (
                        <div
                          key={chk.id}
                          className="py-1.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px]"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-mono font-bold w-20 shrink-0 ${
                                chk.status === 'PASSED'
                                  ? 'text-[#00E676]'
                                  : chk.status === 'DEVELOPING'
                                    ? 'text-[#FFD700]'
                                    : chk.status === 'FAILED'
                                      ? 'text-[#FF3366]'
                                      : 'text-[#64748B]'
                              }`}
                            >
                              {chk.status}
                            </span>
                            <span className="font-semibold text-[#F8FAFC]">{chk.label}</span>
                            {chk.tier && (
                              <span
                                className={`font-mono text-[10px] ${
                                  chk.tier === 'ESSENTIAL' ? 'text-[#11CDEF]' : 'text-[#64748B]'
                                }`}
                              >
                                {chk.tier === 'ESSENTIAL' ? 'Essential' : 'Supporting'}
                              </span>
                            )}
                          </div>
                          <span className="text-[#94A3B8] sm:text-right">{chk.detail}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* All Module Disagreements */}
                {state.disagreements.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#FFD700]">
                      Module Reconciliation &amp; Disagreements ({state.disagreements.length})
                    </div>
                    <div className="divide-y divide-[#1E293B] border border-[#1E293B] rounded-lg bg-[#090D1A] px-3">
                      {state.disagreements.map((d) => (
                        <div key={d.id} className="py-2 space-y-0.5 text-[11px]">
                          <div className="font-semibold text-[#F8FAFC]">{d.title}</div>
                          <p className="text-[#94A3B8] leading-relaxed">{d.explanation}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* 3. KEY SUPPORT & RESISTANCE LEVELS */}
        <section
          aria-label="Key Support and Resistance Levels"
          className="lg:col-span-5 bg-[#111827] border border-[#283548] rounded-xl p-4 sm:p-5 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#1E293B]">
              <div>
                <h2 className="text-sm font-extrabold text-[#F8FAFC]">
                  Key Support &amp; Resistance
                </h2>
                <p className="text-[11px] font-mono text-[#64748B]">
                  Authoritative {state.keyLevels.sourceTimeframe} structure · Click Alert to monitor
                </p>
              </div>
              {state.keyLevels.manualLevelCount > 0 && (
                <span className="text-[11px] font-mono text-[#11CDEF]">
                  {state.keyLevels.manualLevelCount} manual
                </span>
              )}
            </div>

            {/* Resistance Ladder */}
            <div className="divide-y divide-[#1E293B]">
              {resistanceLevels.map(renderLevelRow)}
            </div>

            {/* Current Spot Reference Divider */}
            <div className="my-1 px-3 py-1.5 rounded-md bg-[#090D1A] border border-[#283548] flex items-center justify-between text-xs font-mono">
              <span className="text-[#94A3B8] font-semibold">Spot Reference</span>
              <span className="font-extrabold tabular-nums text-[#FFD700]">
                {state.price !== null ? formatPrice(state.price, dp) : 'Unavailable'}
              </span>
            </div>

            {/* Support Ladder */}
            <div className="divide-y divide-[#1E293B]">
              {supportLevels.map(renderLevelRow)}
            </div>

            <div className="mt-3">
              <ModuleConclusionBar conclusion={keyLevelsConclusion} compact />
            </div>
          </div>

          <div className="pt-3 mt-2 border-t border-[#1E293B] flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
            <span className="truncate">
              {state.keyLevels.reconciliationNote ??
                `+${state.keyLevels.minorZoneCount} minor structural zones`}
            </span>
            <button
              type="button"
              onClick={() => setActiveScreen('ANALYTICS')}
              className="font-semibold text-[#11CDEF] hover:underline shrink-0 cursor-pointer"
            >
              Zone Audit →
            </button>
          </div>
        </section>
      </div>

      {/* ===================================================================
          4. MAIN INTERACTIVE PRICE CHART (TIMEFRAME & OVERLAYS PRESERVED)
         =================================================================== */}
      <InteractiveChartCard />

      {/* ===================================================================
          4B. PART 6 — TRADING SCENARIOS ENGINE
         =================================================================== */}
      <TradingScenariosPanel />

      {/* ===================================================================
          4C. INTELLIGENT TRADE ORDER GENERATOR & 22 DEC 2026 SAFEGUARDS
         =================================================================== */}
      <IntelligentOrderGeneratorPanel />

      {/* ===================================================================
          5. COMPACT NAVIGATION TO CORE DESKS
         =================================================================== */}
      <nav
        aria-label="Command Centre Navigation"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5"
      >
        {quickNavItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveScreen(item.id)}
              className="bg-[#111827] hover:bg-[#161F33] border border-[#283548] hover:border-[#3B4C66] rounded-xl px-3.5 py-3 text-left transition-colors group cursor-pointer flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Icon className={`w-4 h-4 shrink-0 ${item.accent}`} />
                  <span className="text-xs font-extrabold text-[#F8FAFC] group-hover:text-[#11CDEF] transition-colors truncate">
                    {item.label}
                  </span>
                </div>
                <p className="text-[11px] text-[#94A3B8] truncate mt-1">
                  {item.meta}
                </p>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-[#F8FAFC] shrink-0 transition-colors" />
            </button>
          );
        })}
      </nav>
    </div>
  );
}

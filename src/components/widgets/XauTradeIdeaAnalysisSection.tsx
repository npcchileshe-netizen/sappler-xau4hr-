import { useState, useMemo } from 'react';
import {
  AlertTriangle,
  BellPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  FileCode2,
  FileText,
  Layers,
  RefreshCw,
  ShieldAlert,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  calculateOpenTradesExposure,
  calculateVerifiedPositionSize,
  formatPrice,
  formatRawPrice,
  getDefaultBrokerSpec,
} from '../../engine/calculations';
import {
  buildMarketSnapshot,
  type MarketDataFreshnessStatus,
} from '../../engine/marketSnapshot';
import { useArgonStore } from '../../store/useArgonStore';
import {
  TIMEFRAME_LIST,
  TIMEFRAME_SPECS,
  type FinalDecisionType,
  type FinalSetupStatus,
} from '../../types/argon';

type Level2PanelKey =
  | 'MARKET_STRUCTURE'
  | 'SR_ANALYSIS'
  | 'EMA_POSITIONING'
  | 'CANDLES_VOLUME'
  | 'LIQUIDITY_BREAKOUTS'
  | 'AMD_ICT'
  | 'MTF_CONFIRMATION'
  | 'ENTRY_CONDITIONS';

function getSignalStatusBadge(
  decision: FinalDecisionType,
  setupStatus: FinalSetupStatus,
  confluenceScore: number
) {
  if (decision === 'WAIT_NO_TRADE' || setupStatus === 'DATA_UNRELIABLE') {
    return {
      label:
        setupStatus === 'WAIT_FOR_CONFIRMATION'
          ? 'Caution / Developing Setup'
          : 'Neutral / No Confirmed Setup',
      shortLabel:
        setupStatus === 'WAIT_FOR_CONFIRMATION' ? 'DEVELOPING SETUP' : 'NO CONFIRMED SETUP',
      className:
        setupStatus === 'WAIT_FOR_CONFIRMATION'
          ? 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40'
          : 'bg-[#64748B]/20 text-[#94A3B8] border-[#64748B]/40',
      dotColor: setupStatus === 'WAIT_FOR_CONFIRMATION' ? 'bg-[#FFD700]' : 'bg-[#94A3B8]',
    };
  }
  const confirmed = setupStatus === 'VALIDATED_SETUP' && confluenceScore >= 5;
  if (decision === 'BUY') {
    return {
      label: confirmed ? 'Bullish — Confirmed Bias' : 'Caution / Developing Bullish Setup',
      shortLabel: confirmed ? 'BULLISH' : 'DEVELOPING BULLISH',
      className: confirmed
        ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40'
        : 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40',
      dotColor: confirmed ? 'bg-[#00E676]' : 'bg-[#FFD700]',
    };
  }
  return {
    label: confirmed ? 'Bearish — Confirmed Bias' : 'Caution / Developing Bearish Setup',
    shortLabel: confirmed ? 'BEARISH' : 'DEVELOPING BEARISH',
    className: confirmed
      ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40'
      : 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40',
    dotColor: confirmed ? 'bg-[#FF3366]' : 'bg-[#FFD700]',
  };
}

export function XauTradeIdeaAnalysisSection({ compactDefault = false }: { compactDefault?: boolean }) {
  const report = useArgonStore((s) => s.xauAnalysisReport);
  const isAnalyzing = useArgonStore((s) => s.isAnalyzing);
  const selectedTimeframe = useArgonStore((s) => s.selectedTimeframe);
  const setSelectedTimeframe = useArgonStore((s) => s.setSelectedTimeframe);
  const fetchMarketSeries = useArgonStore((s) => s.fetchMarketSeries);
  const recomputeAnalysis = useArgonStore((s) => s.recomputeAnalysis);
  const openCreateAlertModal = useArgonStore((s) => s.openCreateAlertModal);
  const openPlaceTradeModal = useArgonStore((s) => s.openPlaceTradeModal);
  const instruments = useArgonStore((s) => s.instruments);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const connectionState = useArgonStore((s) => s.connectionState);
  const instrumentAvailability = useArgonStore((s) => s.instrumentAvailability);
  const sentimentState = useArgonStore((s) => s.sentimentState);
  const riskSettings = useArgonStore((s) => s.riskSettings);
  const brokerSpecsBySymbol = useArgonStore((s) => s.brokerSpecsBySymbol);
  const trades = useArgonStore((s) => s.trades);
  const manualSRLevels = useArgonStore((s) => s.manualSRLevels);
  const removeManualSRLevel = useArgonStore((s) => s.removeManualSRLevel);
  const intelligenceEngineMode = useArgonStore((s) => s.intelligenceEngineMode);
  const setIntelligenceEngineMode = useArgonStore((s) => s.setIntelligenceEngineMode);

  // Progressive disclosure states
  const [showAllKeyLevels, setShowAllKeyLevels] = useState(false);
  const [level2Visible, setLevel2Visible] = useState(!compactDefault);
  const [openLevel2Panels, setOpenLevel2Panels] = useState<Record<Level2PanelKey, boolean>>({
    MARKET_STRUCTURE: !compactDefault,
    SR_ANALYSIS: false,
    EMA_POSITIONING: false,
    CANDLES_VOLUME: false,
    LIQUIDITY_BREAKOUTS: false,
    AMD_ICT: false,
    MTF_CONFIRMATION: !compactDefault,
    ENTRY_CONDITIONS: false,
  });
  const [level3Open, setLevel3Open] = useState(false);

  const toggleLevel2Panel = (key: Level2PanelKey) => {
    setOpenLevel2Panels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const expandAllLevel2 = (expand: boolean) => {
    setLevel2Visible(true);
    setOpenLevel2Panels({
      MARKET_STRUCTURE: expand,
      SR_ANALYSIS: expand,
      EMA_POSITIONING: expand,
      CANDLES_VOLUME: expand,
      LIQUIDITY_BREAKOUTS: expand,
      AMD_ICT: expand,
      MTF_CONFIRMATION: expand,
      ENTRY_CONDITIONS: expand,
    });
  };

  const inst = useMemo(() => {
    if (!report) return instruments[0];
    return instruments.find((i) => i.symbol === report.symbol) ?? instruments[0];
  }, [instruments, report]);

  // Unified contract-aware lot size calculation matching Risk Desk & Floating Calculator
  const setupSizing = useMemo(() => {
    if (!report || !inst) return null;
    const fo = report.finalOutlook;
    const entryRef =
      fo.entryReferencePrice ?? ((fo.entryZoneMin + fo.entryZoneMax) / 2 || report.currentPrice);
    const dir = fo.primaryDecision === 'SELL' ? 'SELL' : 'BUY';
    const brokerSpec =
      brokerSpecsBySymbol[inst.symbol.toUpperCase()] ??
      getDefaultBrokerSpec(inst.symbol, inst.category);
    const openExposure = calculateOpenTradesExposure({
      openTrades: Array.isArray(trades) ? trades : [],
      externalOpenCount: riskSettings.externalOpenPositionsCount,
      externalOpenLots: riskSettings.externalOpenTotalLots,
      externalOpenRiskUsd: riskSettings.externalOpenRiskUsd,
      getSpec: (sym) =>
        brokerSpecsBySymbol[sym.toUpperCase()] ?? getDefaultBrokerSpec(sym, 'METALS'),
    });
    return calculateVerifiedPositionSize({
      accountBalance: riskSettings.accountBalance,
      accountEquity: riskSettings.accountEquity,
      riskPercent: riskSettings.riskPercent,
      leverage: riskSettings.leverage,
      maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
      entryPrice: entryRef,
      stopLoss: fo.stopLoss,
      tp1: fo.tp1,
      tp2: fo.tp2,
      direction: dir,
      decimalPlaces: inst.decimalPlaces,
      brokerSpec,
      existingOpenPositionsCount: openExposure.totalOpenCount,
      existingOpenTotalLots: openExposure.totalOpenLots,
      existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
    });
  }, [report, inst, riskSettings, brokerSpecsBySymbol, trades]);

  const liveSnapshot = useMemo(() => {
    const sym = report?.symbol ?? inst?.symbol ?? 'XAU/USD';
    const computed = buildMarketSnapshot({
      symbol: sym,
      seriesCache,
      activeTimeframe: selectedTimeframe,
      preferredProvider: report?.primarySourceProvider ?? null,
      connectionState,
      verifiedSpotRecord: instrumentAvailability[sym.toUpperCase()] ?? null,
    });
    if (computed.price.status !== 'UNAVAILABLE') return computed;
    return report?.marketSnapshot ?? computed;
  }, [report, inst, seriesCache, selectedTimeframe, connectionState, instrumentAvailability]);

  if (!report) {
    return (
      <section className="rounded-xl border border-[#1E283D] bg-[#111827] p-6 text-center text-sm text-[#94A3B8]">
        Initializing Institutional Price Action Engine...
      </section>
    );
  }

  const dp = inst?.decimalPlaces ?? 2;
  const fo = report.finalOutlook;
  const actualPrimaryTf = report.primaryTimeframe ?? 'D1';
  const statusInfo = getSignalStatusBadge(
    fo.primaryDecision,
    fo.setupStatus,
    fo.confluenceScore
  );

  // Primary 4 Key Price Levels: Immediate Support, Major Support, Immediate Resistance, Major Resistance
  const primaryFourLevels = [
    {
      title: 'Immediate Support',
      tag: 'S1 • PRIMARY DEMAND',
      price: report.primarySupport,
      isSupport: true,
    },
    {
      title: 'Major Support',
      tag: 'S2 • NEXT STRUCTURAL FLOOR',
      price: report.nextSupport,
      isSupport: true,
    },
    {
      title: 'Immediate Resistance',
      tag: 'R1 • PRIMARY SUPPLY',
      price: report.primaryResistance,
      isSupport: false,
    },
    {
      title: 'Major Resistance',
      tag: 'R2 • NEXT STRUCTURAL CEILING',
      price: report.nextResistance,
      isSupport: false,
    },
  ];

  // Confirmations check: strictly distinguish CONFIRMED ENTRY vs DEVELOPING SETUP vs NO CONFIRMED SETUP
  const safeBreakoutChecklist = Array.isArray(report.breakoutChecklist) ? report.breakoutChecklist : [];
  const passedBreakoutChecks = safeBreakoutChecklist.filter((c) => c.passed).length;
  const isStandAside = fo.primaryDecision === 'WAIT_NO_TRADE';
  const isConfirmedSetup =
    !isStandAside &&
    fo.setupStatus === 'VALIDATED_SETUP' &&
    fo.confluenceScore >= 5 &&
    passedBreakoutChecks >= 4;

  const entryZoneRangeStr = `${formatPrice(fo.entryZoneMin, dp)} – ${formatPrice(fo.entryZoneMax, dp)}`;

  const setupStatusClassification = isStandAside
    ? {
        badge: 'NO CONFIRMED SETUP — STAND ASIDE',
        tone: 'bg-[#64748B]/20 text-[#94A3B8] border-[#64748B]/40',
        explanation:
          fo.decisionRationale ||
          'Required institutional confluence and confirmation triggers have not aligned. Capital preservation is prioritized until price reaches a validated S&R boundary.',
      }
    : isConfirmedSetup
      ? {
          badge: `CONFIRMED ${fo.primaryDecision} SETUP`,
          tone:
            fo.primaryDecision === 'BUY'
              ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40'
              : 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40',
          explanation: `Multi-factor confirmation achieved (${fo.confluenceScore}/7 confluence, ${passedBreakoutChecks}/${report.breakoutChecklist.length} structural checks passed). Execute with disciplined stop-loss protection.`,
        }
      : {
          badge: `POTENTIAL / DEVELOPING ${fo.primaryDecision} SETUP (AWAITING CONFIRMATION)`,
          tone: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40',
          explanation: `Developing ${fo.primaryDecision} zone identified (${entryZoneRangeStr}), but entry confirmation is still required (${fo.m15ConfirmationTrigger}). Wait for a confirmed candle close before entering.`,
        };

  const handleExportReportJson = () => {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sappler-analysis-${report.symbol.replace('/', '-')}-${selectedTimeframe}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportReportMarkdown = () => {
    const snapPriceStr =
      liveSnapshot.price.price !== null
        ? `${formatPrice(liveSnapshot.price.price, dp)} (${liveSnapshot.price.status} • ${liveSnapshot.price.provider ?? 'Twelve Data'} • ${liveSnapshot.price.retrievedAtUtc ?? 'UTC N/A'})`
        : 'UNAVAILABLE';
    const snapDailyStr =
      liveSnapshot.dailyChange.status !== 'UNAVAILABLE' &&
      liveSnapshot.dailyChange.percentChange !== null &&
      liveSnapshot.dailyChange.absoluteChange !== null &&
      liveSnapshot.dailyChange.previousDailyClose !== null
        ? `${liveSnapshot.dailyChange.percentChange >= 0 ? '+' : ''}${liveSnapshot.dailyChange.percentChange.toFixed(2)}% (${liveSnapshot.dailyChange.absoluteChange >= 0 ? '+' : ''}${formatRawPrice(liveSnapshot.dailyChange.absoluteChange, dp)} vs Prev D1 Close ${formatPrice(liveSnapshot.dailyChange.previousDailyClose, dp)} on ${liveSnapshot.dailyChange.previousDailyCloseUtc})`
        : `UNAVAILABLE (${liveSnapshot.dailyChange.unavailableReason ?? 'No completed D1 close'})`;
    const snapRangeStr =
      liveSnapshot.range24h.status !== 'UNAVAILABLE' &&
      liveSnapshot.range24h.low24h !== null &&
      liveSnapshot.range24h.high24h !== null
        ? `${formatPrice(liveSnapshot.range24h.low24h, dp)} – ${formatPrice(liveSnapshot.range24h.high24h, dp)} (${liveSnapshot.range24h.sourceTimeframe}, ${liveSnapshot.range24h.windowStartUtc} → ${liveSnapshot.range24h.windowEndUtc})`
        : `${liveSnapshot.range24h.status} (${liveSnapshot.range24h.unavailableReason ?? 'Intraday bars required'})`;

    const lines: string[] = [
      `# SAPPLER Institutional Technical Analysis Report`,
      `- **Asset**: ${report.symbol} (${inst?.name ?? ''})`,
      `- **Timeframe**: ${TIMEFRAME_SPECS[selectedTimeframe].label} (${selectedTimeframe})`,
      `- **Current Price**: ${snapPriceStr}`,
      `- **Daily % Change**: ${snapDailyStr}`,
      `- **24-Hour Rolling Range**: ${snapRangeStr}`,
      `- **Trading Bias**: ${fo.marketBias} (${statusInfo.label})`,
      `- **Market Regime**: ${report.marketRegime} (${report.multiCandleStructureLabel})`,
      `- **Analytical Confluence**: ${fo.confluenceScore}/${fo.confluenceTotal} Checks (${fo.setupStrength} — alignment score, not win probability)`,
      ``,
      `## Executive Summary`,
      `${report.executiveNarrative}`,
      ``,
      `## Key Price Levels`,
      ...primaryFourLevels.map(
        (p) => `- **${p.title}**: ${formatPrice(p.price, dp)}`
      ),
      ``,
      `## Trading Setup (${setupStatusClassification.badge})`,
      `- **Direction**: ${fo.primaryDecision}`,
      `- **Potential Entry Zone**: ${entryZoneRangeStr}`,
      `- **Confirmation Required**: ${fo.m15ConfirmationTrigger}`,
      `- **Stop Loss**: ${formatPrice(fo.stopLoss, dp)}`,
      `- **Take Profit Targets**: TP1 ${formatPrice(fo.tp1, dp)} | TP2 ${formatPrice(fo.tp2, dp)} | TP3 ${formatPrice(fo.tp3, dp)}`,
      `- **Risk-to-Reward**: 1 : ${fo.rr2.toFixed(2)}`,
      `- **Setup Invalidation**: ${fo.invalidationCondition}`,
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sappler-analysis-${report.symbol.replace('/', '-')}-${selectedTimeframe}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const mtfRows = [
    { code: 'H4' as const, label: 'H4 Structural', data: report.h4Summary },
    { code: 'H1' as const, label: 'H1 Intermediate', data: report.h1Summary },
    ...(report.m30Summary
      ? [{ code: 'M30' as const, label: 'M30 Zone Structure', data: report.m30Summary }]
      : []),
    { code: 'M15' as const, label: 'M15 Confirmation', data: report.m15Summary },
    ...(report.m5Summary
      ? [{ code: 'M5' as const, label: 'M5 Execution', data: report.m5Summary }]
      : []),
  ];

  return (
    <section className="rounded-xl border border-[#1E283D] bg-[#111827] overflow-hidden">
      {/* Top Bar: Title, Timeframe Selector & Quick Actions */}
      <div className="px-4 py-3 border-b border-[#1E283D] bg-[#0F172A]/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FFD700]/15 border border-[#FFD700]/35 flex items-center justify-center">
            <Compass className="w-4 h-4 text-[#FFD700]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-extrabold tracking-tight text-[#F8FAFC]">
                {report.symbol} Institutional Price Action &amp; Setup Terminal
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${statusInfo.className}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.dotColor}`} />
                {statusInfo.label}
              </span>
            </div>
            <p className="text-[11px] text-[#94A3B8]">
              3-Level Progressive Disclosure • Sections A–E Structured Analysis
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#090D1A] p-0.5 border border-[#1E283D]">
            {TIMEFRAME_LIST.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setSelectedTimeframe(tf)}
                className={`px-2 py-1 rounded-md text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                  selectedTimeframe === tf
                    ? 'bg-[#5E72E4] text-white'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                {TIMEFRAME_SPECS[tf].shortLabel}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => recomputeAnalysis()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[#F8FAFC] text-xs font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#11CDEF] ${isAnalyzing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-5">
        {/* ===================================================================
            LEVEL 1 – QUICK VIEW (DEFAULT 5–10 SECOND SCAN)
            Structured into Sections A, B, C, D (Summary), and E
           =================================================================== */}

        {/* SECTION A: MARKET SNAPSHOT */}
        {(() => {
          const freshnessBadge = (status: MarketDataFreshnessStatus) => {
            switch (status) {
              case 'FRESH':
                return {
                  label: 'FRESH (REST)',
                  cls: 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35',
                  dot: 'bg-[#00E676]',
                };
              case 'CACHED':
                return {
                  label: 'CACHED',
                  cls: 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/35',
                  dot: 'bg-[#11CDEF]',
                };
              case 'STALE':
                return {
                  label: 'STALE',
                  cls: 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35',
                  dot: 'bg-[#FFD700]',
                };
              default:
                return {
                  label: 'UNAVAILABLE',
                  cls: 'bg-[#64748B]/20 text-[#94A3B8] border-[#64748B]/35',
                  dot: 'bg-[#94A3B8]',
                };
            }
          };

          const priceBadge = freshnessBadge(liveSnapshot.price.status);
          const dc = liveSnapshot.dailyChange;
          const r24 = liveSnapshot.range24h;
          const activeProv = liveSnapshot.provider ?? report.primarySourceProvider ?? 'Twelve Data';
          const coreHorizonsLoaded = (
            [
              { label: 'H4', interval: '4h' },
              { label: 'H1', interval: '1h' },
              { label: 'M15', interval: '15min' },
            ] as const
          )
            .filter(({ interval }) => {
              const s = seriesCache?.[`${report.symbol}_${interval}`];
              return Boolean(
                s &&
                  Array.isArray(s.candles) &&
                  s.candles.length >= 10 &&
                  (s.provider ?? 'Twelve Data') === activeProv
              );
            })
            .map((h) => h.label);
          const mtfCoverageText =
            coreHorizonsLoaded.length === 3
              ? `MTF: 3/3 core (${coreHorizonsLoaded.join('/')}) • Full`
              : coreHorizonsLoaded.length > 0
                ? `MTF: ${coreHorizonsLoaded.length}/3 core (${coreHorizonsLoaded.join('/')}) • Partial`
                : `MTF: 0/3 intraday core • ${selectedTimeframe} only`;
          const trendColor =
            report.structureDirection === 'BULLISH'
              ? 'text-[#00E676]'
              : report.structureDirection === 'BEARISH'
                ? 'text-[#FF3366]'
                : 'text-[#FFD700]';
          const strengthColor =
            !report.isDataReliable
              ? 'text-[#94A3B8]'
              : fo.setupStrength === 'STRONG'
                ? 'text-[#00E676]'
                : fo.setupStrength === 'MODERATE'
                  ? 'text-[#FFD700]'
                  : 'text-[#94A3B8]';
          const hasMacroSentiment = sentimentState.status === 'success';
          const sentimentBias = hasMacroSentiment
            ? sentimentState.report.overallBias
            : report.overallOutlook;
          const sentimentColor =
            sentimentBias === 'BULLISH'
              ? 'text-[#00E676]'
              : sentimentBias === 'BEARISH'
                ? 'text-[#FF3366]'
                : 'text-[#FFD700]';

          const symAvail = instrumentAvailability[report.symbol.toUpperCase()];
          const isUnsupportedOrRestricted =
            connectionState.status === 'LIMITED_ACCESS' ||
            connectionState.status === 'UNSUPPORTED_SYMBOL' ||
            symAvail?.status === 'FORBIDDEN_PLAN_RESTRICTION' ||
            symAvail?.status === 'FORBIDDEN_OTHER' ||
            symAvail?.status === 'SYMBOL_ERROR';
          const msSnapshot = report.intelligence?.marketStructure;
          const confirmedRegimeLabel = msSnapshot
            ? `${msSnapshot.regime.replace(/_/g, ' ')} (${msSnapshot.confirmedBias})`
            : `${report.structureDirection} (${report.marketRegime})`;
          const developingStatusLabel = msSnapshot
            ? msSnapshot.developing.status === 'NONE'
              ? 'No unconfirmed break probing'
              : `Developing: ${msSnapshot.developing.status.replace(/_/g, ' ')}`
            : 'Developing check standby';

          return (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#11CDEF]">
                    A. Market Snapshot • Level 1 Quick View
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase border ${priceBadge.cls}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${priceBadge.dot}`} />
                    {priceBadge.label}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-[#64748B]">
                  {TIMEFRAME_SPECS[selectedTimeframe].label} ({selectedTimeframe}) • Provider:{' '}
                  <span className="text-[#94A3B8] font-semibold">
                    {liveSnapshot.provider ?? report.primarySourceProvider ?? 'Twelve Data'}
                  </span>
                  {liveSnapshot.price.retrievedAtUtc
                    ? ` • Retrieved ${liveSnapshot.price.retrievedAtUtc}`
                    : ''}
                </span>
              </div>

              {isUnsupportedOrRestricted && (
                <div className="rounded-lg border border-[#FF3366]/40 bg-[#FF3366]/10 px-3 py-2 flex items-start gap-2 text-[11px] text-[#FF3366]">
                  <ShieldAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>
                    <strong>Availability Notice ({report.symbol}):</strong>{' '}
                    {symAvail?.providerMessage ??
                      connectionState.errorMessage ??
                      'This instrument or timeframe is restricted or unsupported on the active provider plan. No placeholder figures are substituted.'}
                  </span>
                </div>
              )}

              {liveSnapshot.hasIntegrityWarning && liveSnapshot.integrityNote && (
                <div className="rounded-lg border border-[#FFD700]/35 bg-[#FFD700]/10 px-3 py-2 flex items-start gap-2 text-[11px] text-[#FFD700]">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{liveSnapshot.integrityNote}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {/* 1. Current XAU/USD Price */}
                <div className="bg-[#0B1120] border border-[#1E283D] rounded-xl p-3 flex flex-col justify-between space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      Current {report.symbol} Price
                    </span>
                    <span className="text-[9px] font-mono text-[#94A3B8] px-1.5 py-0.5 rounded bg-[#111827] border border-[#1E283D]">
                      {liveSnapshot.price.provider ?? 'No Provider'}
                      {liveSnapshot.price.sourceTimeframe ? ` • ${liveSnapshot.price.sourceTimeframe}` : ''}
                    </span>
                  </div>
                  <div className="text-xl font-mono font-extrabold text-[#F8FAFC] tabular-nums">
                    {liveSnapshot.price.price !== null
                      ? formatPrice(liveSnapshot.price.price, dp)
                      : 'UNAVAILABLE'}
                  </div>
                  <div className="space-y-0.5 text-[10px] font-mono text-[#94A3B8]">
                    <div className="truncate">
                      Retrieved:{' '}
                      <span className="text-[#CBD5E1]">
                        {liveSnapshot.price.retrievedAtUtc ?? 'Awaiting snapshot'}
                      </span>
                    </div>
                    {liveSnapshot.price.latestCandleUtc && (
                      <div className="truncate text-[#64748B]">
                        Candle: {liveSnapshot.price.latestCandleUtc}
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. Daily Percentage Change */}
                <div className="bg-[#0B1120] border border-[#1E283D] rounded-xl p-3 flex flex-col justify-between space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      Daily % Change
                    </span>
                    {dc.status !== 'AVAILABLE' ? (
                      <span
                        className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded border ${
                          dc.status === 'STALE'
                            ? 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35'
                            : 'bg-[#64748B]/20 text-[#94A3B8] border-[#64748B]/35'
                        }`}
                      >
                        {dc.status}
                      </span>
                    ) : (
                      <span className="text-[9px] font-mono text-[#64748B]">
                        vs Prev D1 Close
                      </span>
                    )}
                  </div>

                  {dc.status !== 'UNAVAILABLE' &&
                  dc.percentChange !== null &&
                  dc.absoluteChange !== null &&
                  dc.previousDailyClose !== null ? (
                    <>
                      <div className="flex items-baseline gap-2">
                        <div
                          className={`text-xl font-mono font-extrabold tabular-nums flex items-center gap-1 ${
                            dc.percentChange >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                          }`}
                        >
                          {dc.percentChange >= 0 ? (
                            <TrendingUp className="w-4 h-4" />
                          ) : (
                            <TrendingDown className="w-4 h-4" />
                          )}
                          <span>
                            {dc.percentChange >= 0 ? '+' : ''}
                            {dc.percentChange.toFixed(2)}%
                          </span>
                        </div>
                        <span
                          className={`text-xs font-mono font-bold tabular-nums ${
                            dc.absoluteChange >= 0 ? 'text-[#00E676]/85' : 'text-[#FF3366]/85'
                          }`}
                        >
                          ({dc.absoluteChange >= 0 ? '+' : ''}
                          {formatRawPrice(dc.absoluteChange, dp)})
                        </span>
                      </div>
                      <div className="space-y-0.5 text-[10px] font-mono text-[#94A3B8]">
                        <div className="truncate">
                          Prev D1 Close:{' '}
                          <span className="text-[#CBD5E1]">
                            {formatPrice(dc.previousDailyClose, dp)}
                          </span>{' '}
                          <span className="text-[#64748B]">({dc.previousDailyCloseUtc} UTC)</span>
                        </div>
                        <div className="truncate text-[#64748B]">
                          Same-provider ({dc.provider}) completed session close
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-sm font-mono font-bold text-[#94A3B8]">
                        Unavailable
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] text-[#64748B] leading-snug">
                          {dc.unavailableReason ?? 'Completed D1 close required.'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void fetchMarketSeries(report.symbol, 'D1', false)}
                          className="shrink-0 px-2 py-0.5 rounded bg-[#1E293B] hover:bg-[#283548] border border-[#334155] text-[10px] font-mono font-bold text-[#11CDEF] cursor-pointer"
                        >
                          Load D1
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* 3. 24-Hour High & Low (Rolling Intraday Window) */}
                <div className="bg-[#0B1120] border border-[#1E283D] rounded-xl p-3 flex flex-col justify-between space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      24-Hour High &amp; Low
                    </span>
                    <span
                      className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded border ${
                        r24.status === 'AVAILABLE'
                          ? 'bg-[#11CDEF]/10 text-[#11CDEF] border-[#11CDEF]/30'
                          : r24.status === 'STALE'
                            ? 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35'
                            : 'bg-[#64748B]/20 text-[#94A3B8] border-[#64748B]/35'
                      }`}
                    >
                      {r24.status === 'AVAILABLE'
                        ? `ROLLING 24H • ${r24.sourceTimeframe}`
                        : r24.status}
                    </span>
                  </div>

                  {r24.status !== 'UNAVAILABLE' &&
                  r24.isConsistentWithPrice &&
                  r24.high24h !== null &&
                  r24.low24h !== null ? (
                    <>
                      <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                        <div>
                          <span className="text-[9px] uppercase text-[#64748B] block">Low</span>
                          <span className="text-sm font-extrabold text-[#F8FAFC]">
                            {formatPrice(r24.low24h, dp)}
                          </span>
                        </div>
                        <div className="text-center">
                          <span className="text-[9px] uppercase text-[#64748B] block">Span</span>
                          <span className="text-[11px] font-bold text-[#11CDEF]">
                            {r24.spanPrice !== null ? formatRawPrice(r24.spanPrice, dp) : '—'}
                            {r24.spanPercent !== null ? ` (${r24.spanPercent.toFixed(2)}%)` : ''}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-[9px] uppercase text-[#64748B] block">High</span>
                          <span className="text-sm font-extrabold text-[#F8FAFC]">
                            {formatPrice(r24.high24h, dp)}
                          </span>
                        </div>
                      </div>

                      {/* Position of Current Price within Verified Rolling 24H Range */}
                      <div className="space-y-1">
                        <div className="relative h-1.5 rounded-full bg-[#1E293B] overflow-hidden">
                          <div
                            className="absolute inset-y-0 left-0 bg-[#11CDEF]/45 rounded-full"
                            style={{ width: `${Math.round(r24.rangePositionPct ?? 50)}%` }}
                          />
                          <div
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-[#FFD700] border border-[#0B1120]"
                            style={{ left: `${Math.round(r24.rangePositionPct ?? 50)}%` }}
                          />
                        </div>
                        <div className="text-[10px] font-mono text-[#64748B] truncate">
                          {r24.windowStartUtc} → {r24.windowEndUtc} ({r24.barsIncluded} {r24.sourceTimeframe} bars)
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-sm font-mono font-bold text-[#94A3B8]">
                        {r24.status === 'STALE' ? 'Stale / Resync Needed' : 'Unavailable'}
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] text-[#64748B] leading-snug">
                          {r24.unavailableReason ??
                            'Requires same-provider intraday candles (H1/H4/M15).'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void fetchMarketSeries(report.symbol, 'H4', r24.status === 'STALE')}
                          className="shrink-0 px-2 py-0.5 rounded bg-[#1E293B] hover:bg-[#283548] border border-[#334155] text-[10px] font-mono font-bold text-[#11CDEF] cursor-pointer"
                        >
                          {r24.status === 'STALE' ? 'Sync H4' : 'Load H4'}
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* 4. Overall Trend & Market Condition (Confirmed vs Developing Separated) */}
                <div className="bg-[#0B1120] border border-[#1E283D] rounded-xl p-3 flex flex-col justify-between space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      Overall Trend &amp; Structure
                    </span>
                    <span className="text-[9px] font-mono text-[#94A3B8] px-1.5 py-0.5 rounded bg-[#111827] border border-[#1E283D]">
                      {report.marketRegime}
                    </span>
                  </div>
                  <div className={`text-base font-mono font-extrabold ${trendColor}`}>
                    {report.structureDirection}
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] font-mono text-[#11CDEF] truncate">
                      Confirmed: {confirmedRegimeLabel}
                    </div>
                    <div className="text-[10px] font-mono text-[#94A3B8] truncate">
                      {developingStatusLabel}
                    </div>
                    <div className="text-[10px] font-mono text-[#64748B] truncate">
                      {mtfCoverageText}
                    </div>
                  </div>
                </div>

                {/* 5. Analytical Confluence (Score Out of 7 — Not Win Probability) */}
                <div className="bg-[#0B1120] border border-[#1E283D] rounded-xl p-3 flex flex-col justify-between space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      Analytical Confluence
                    </span>
                    <span
                      className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-[#111827] border border-[#1E283D] ${strengthColor}`}
                    >
                      {report.isDataReliable ? fo.setupStrength : 'STANDBY'}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 font-mono tabular-nums">
                    <span className="text-xl font-extrabold text-[#FFD700]">
                      {report.isDataReliable
                        ? `${fo.confluenceScore} / ${fo.confluenceTotal}`
                        : '—'}
                    </span>
                    <span className="text-[11px] font-bold text-[#CBD5E1]">Checks Met</span>
                  </div>
                  <div className="space-y-0.5 text-[10px] font-mono text-[#94A3B8]">
                    <div className="truncate">
                      {fo.setupStatusLabel} • {fo.supportingConditions.length} supporting,{' '}
                      {fo.conflictingSignals.length} conflicting
                    </div>
                    <div className="truncate text-[#64748B]">
                      Checklist alignment score (not win probability)
                    </div>
                  </div>
                </div>

                {/* 6. Market Sentiment */}
                <div className="bg-[#0B1120] border border-[#1E283D] rounded-xl p-3 flex flex-col justify-between space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      Market Sentiment
                    </span>
                    <span className="text-[9px] font-mono text-[#94A3B8] px-1.5 py-0.5 rounded bg-[#111827] border border-[#1E283D]">
                      {hasMacroSentiment ? 'MACRO WIRE' : 'PRICE ACTION'}
                    </span>
                  </div>
                  <div className={`text-base font-mono font-extrabold ${sentimentColor}`}>
                    {hasMacroSentiment
                      ? `${sentimentState.report.overallBias} (${sentimentState.report.overallConfidence}%)`
                      : `${report.overallOutlook}`}
                  </div>
                  <div className="space-y-0.5 text-[10px] font-mono text-[#94A3B8]">
                    <div className="truncate">
                      Control: <span className="text-[#CBD5E1]">{report.controllingParty}</span>
                    </div>
                    <div className="truncate text-[#64748B]">
                      {hasMacroSentiment
                        ? `Scanned ${sentimentState.report.analyzedAtUtc}`
                        : 'Derived from candle structure (no macro scan active)'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* SECTION B: TRADING BIAS (CLEAR ASSESSMENT + SHORT EXPLANATION) */}
        <div className="rounded-xl border border-[#283548] bg-[#0B1120] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#11CDEF]">
              B. Trading Bias &amp; Analytical Observation
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono font-extrabold uppercase border ${statusInfo.className}`}
            >
              <span className={`w-2 h-2 rounded-full ${statusInfo.dotColor}`} />
              {statusInfo.label}
            </span>
          </div>

          <p className="text-xs sm:text-sm text-[#F8FAFC] font-medium leading-relaxed">
            {fo.finalInstructionOneSentence || report.executiveNarrative}
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-[#94A3B8]">
            <span className="px-2 py-0.5 rounded bg-[#111827] border border-[#1E283D] font-mono">
              Primary Bias: <strong className="text-[#F8FAFC]">{fo.marketBias}</strong>
            </span>
            {report.amdAnalysis && (
              <span className="px-2 py-0.5 rounded bg-[#111827] border border-[#1E283D] font-mono">
                AMD Phase: <strong className="text-[#FFD700]">{report.amdAnalysis.phase}</strong>
              </span>
            )}
            <span className="px-2 py-0.5 rounded bg-[#111827] border border-[#1E283D] font-mono">
              Breakout Verdict: <strong className="text-[#11CDEF]">{report.breakoutVerdict}</strong>
            </span>
          </div>
        </div>

        {/* SECTION C: KEY PRICE LEVELS (4 PRIMARY LEVELS + EXPANDABLE ADDITIONAL LEVELS) */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#11CDEF]">
                C. Key Support &amp; Resistance Levels
              </span>
              <p className="text-[11px] text-[#94A3B8]">
                Click any price level to arm an instant surveillance alert
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAllKeyLevels((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0B1120] hover:bg-[#1E293B] border border-[#1E283D] text-[11px] font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              <span>
                {showAllKeyLevels
                  ? 'Show 4 Primary Levels Only'
                  : `View All ${report.annotatedZones.length} Annotated S&R Zones`}
              </span>
              {showAllKeyLevels ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {primaryFourLevels.map((item) => {
              const distPts = Math.abs(report.currentPrice - item.price);
              return (
                <button
                  key={item.title}
                  type="button"
                  onClick={() =>
                    openCreateAlertModal({
                      symbol: report.symbol,
                      condition: item.isSupport ? 'APPROACHING_SUPPORT' : 'APPROACHING_RESISTANCE',
                      targetPrice: Number(formatRawPrice(item.price, dp)),
                      note: `${report.symbol} ${item.title} @ ${formatPrice(item.price, dp)}`,
                    })
                  }
                  className={`text-left rounded-xl border p-3 transition-all cursor-pointer group ${
                    item.isSupport
                      ? 'bg-[#00E676]/5 border-[#00E676]/30 hover:border-[#00E676]'
                      : 'bg-[#FF3366]/5 border-[#FF3366]/30 hover:border-[#FF3366]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`text-[10px] font-mono font-extrabold uppercase ${
                        item.isSupport ? 'text-[#00E676]' : 'text-[#FF3366]'
                      }`}
                    >
                      {item.tag}
                    </span>
                    <BellPlus className="w-3.5 h-3.5 text-[#64748B] group-hover:text-[#F8FAFC]" />
                  </div>
                  <div className="text-xs font-bold text-[#F8FAFC] mt-0.5">{item.title}</div>
                  <div className="text-base font-mono font-extrabold text-[#F8FAFC] tabular-nums mt-1">
                    {formatPrice(item.price, dp)}
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#94A3B8] mt-1">
                    <span>Click to arm alert</span>
                    <span>Δ {formatRawPrice(distPts, dp)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Expandable Additional S&R Zones */}
          {showAllKeyLevels && (
            <div className="rounded-xl border border-[#1E283D] bg-[#0B1120] p-3 space-y-2">
              <div className="text-[11px] font-bold text-[#F8FAFC]">
                Complete Annotated Structural S&amp;R Zones ({report.symbol})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {report.annotatedZones.map((z) => (
                  <button
                    key={z.id}
                    type="button"
                    onClick={() =>
                      openCreateAlertModal({
                        symbol: report.symbol,
                        condition:
                          z.type === 'SUPPORT' ? 'APPROACHING_SUPPORT' : 'APPROACHING_RESISTANCE',
                        targetPrice: Number(formatRawPrice(z.price, dp)),
                        note: `${report.symbol} ${z.tierLabel} (${z.type})`,
                      })
                    }
                    className="text-left rounded-lg border border-[#1E283D] bg-[#111827] hover:border-[#5E72E4] p-2.5 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-[#F8FAFC]">{z.tierLabel}</span>
                      <span className="font-mono font-bold text-[#11CDEF]">
                        {formatPrice(z.price, dp)}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#94A3B8] mt-1">{z.currentStatus}</div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* SECTION E: TRADING SETUP (CLEARLY DISTINGUISHING POTENTIAL vs CONFIRMED ENTRY) */}
        <div className="rounded-xl border border-[#283548] bg-[#0B1120] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#11CDEF]">
                E. Actionable Trading Setup &amp; Risk Parameters
              </span>
              <h3 className="text-xs sm:text-sm font-extrabold text-[#F8FAFC] mt-0.5">
                {report.symbol} ({selectedTimeframe}) Execution Blueprint
              </h3>
            </div>
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-extrabold uppercase border ${setupStatusClassification.tone}`}
            >
              {setupStatusClassification.badge}
            </span>
          </div>

          <div className="rounded-lg bg-[#111827] border border-[#1E283D] px-3 py-2 text-xs text-[#CBD5E1] flex items-start gap-2">
            {isConfirmedSetup ? (
              <CheckCircle2 className="w-4 h-4 text-[#00E676] shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-[#FFD700] shrink-0 mt-0.5" />
            )}
            <span>{setupStatusClassification.explanation}</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="bg-[#111827] border border-[#1E283D] rounded-lg p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">Direction</div>
              <div
                className={`font-mono text-sm font-extrabold mt-0.5 ${
                  isStandAside
                    ? 'text-[#94A3B8]'
                    : fo.primaryDecision === 'BUY'
                      ? 'text-[#00E676]'
                      : 'text-[#FF3366]'
                }`}
              >
                {isStandAside
                  ? 'STAND ASIDE'
                  : `${fo.primaryDecision} (${isConfirmedSetup ? 'Confirmed' : 'Developing'})`}
              </div>
            </div>

            <div className="bg-[#111827] border border-[#1E283D] rounded-lg p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">
                Potential Entry Zone
              </div>
              <div className="font-mono text-xs font-extrabold text-[#11CDEF] mt-0.5">
                {entryZoneRangeStr}
              </div>
              <div className="text-[10px] font-mono text-[#94A3B8] mt-0.5 tabular-nums">
                Calc Entry: {formatPrice(fo.entryReferencePrice ?? ((fo.entryZoneMin + fo.entryZoneMax) / 2 || report.currentPrice), dp)}
              </div>
            </div>

            <div className="bg-[#111827] border border-[#1E283D] rounded-lg p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">Stop Loss</div>
              <div className="font-mono text-xs font-extrabold text-[#FF3366] mt-0.5">
                {formatPrice(fo.stopLoss, dp)}
              </div>
              {fo.invalidationLevel && (
                <div className="text-[10px] font-mono text-[#94A3B8] mt-0.5 tabular-nums">
                  Invalid.: {formatPrice(fo.invalidationLevel, dp)}
                </div>
              )}
            </div>

            <div className="bg-[#111827] border border-[#1E283D] rounded-lg p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">
                Take Profit (TP1 / TP2)
              </div>
              <div className="font-mono text-xs font-extrabold text-[#00E676] mt-0.5">
                {formatPrice(fo.tp1, dp)} / {formatPrice(fo.tp2, dp)}
              </div>
            </div>

            <div className="bg-[#111827] border border-[#1E283D] rounded-lg p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">R:R (TP1 / TP2)</div>
              <div className="font-mono text-sm font-extrabold text-[#FFD700] mt-0.5 tabular-nums">
                1:{fo.rr1.toFixed(2)} / 1:{fo.rr2.toFixed(2)}
              </div>
              {fo.rr1FromCurrentSpot !== undefined && fo.rr1FromCurrentSpot !== null && (
                <div className="text-[10px] font-mono text-[#94A3B8] mt-0.5 tabular-nums">
                  Spot: {fo.rr1FromCurrentSpot.toFixed(2)}R
                  {fo.rr1ToInvalidationFromSpot !== null && fo.rr1ToInvalidationFromSpot !== undefined
                    ? ` (${fo.rr1ToInvalidationFromSpot.toFixed(2)}R inv)`
                    : ''}
                </div>
              )}
            </div>

            <div className="bg-[#111827] border border-[#1E283D] rounded-lg p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">
                Rec. Size ({riskSettings.riskPercent}% Risk)
              </div>
              <div className="font-mono text-sm font-extrabold text-[#F8FAFC] mt-0.5 tabular-nums">
                {setupSizing && setupSizing.isCalculable
                  ? `${setupSizing.roundedLotSize.toFixed(2)} Lots`
                  : 'Blocked'}
              </div>
              <div className="text-[10px] font-mono text-[#FFD700] mt-0.5">
                {setupSizing?.isSafeToTrade ? 'Verified Spec' : 'Unverified Spec / Sim'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-2.5">
              <span className="text-[10px] font-bold uppercase text-[#11CDEF] block">
                Confirmation Required Before Entry
              </span>
              <span className="text-[#CBD5E1] mt-0.5 block">
                {fo.m15ConfirmationTrigger}
              </span>
            </div>
            <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-2.5">
              <span className="text-[10px] font-bold uppercase text-[#FF3366] block">
                Setup Invalidation Level
              </span>
              <span className="text-[#CBD5E1] mt-0.5 block">
                {fo.invalidationCondition}
              </span>
            </div>
          </div>

          {/* Setup Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[11px] font-mono text-[#94A3B8]">
              Stretch Target TP3:{' '}
              <strong className="text-[#00E676]">{formatPrice(fo.tp3, dp)}</strong> (1:{fo.rr3.toFixed(1)})
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  openCreateAlertModal({
                    symbol: report.symbol,
                    condition:
                      fo.primaryDecision === 'BUY'
                        ? 'APPROACHING_SUPPORT'
                        : 'APPROACHING_RESISTANCE',
                    targetPrice: Number(formatRawPrice(fo.entryZoneMin, dp)),
                    note: `${report.symbol} ${selectedTimeframe} Setup Entry Zone @ ${formatPrice(fo.entryZoneMin, dp)}`,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#283548] text-xs font-bold text-[#F8FAFC] cursor-pointer"
              >
                <BellPlus className="w-3.5 h-3.5 text-[#11CDEF]" />
                <span>Arm Entry Alert</span>
              </button>

              {!isStandAside && (
                <button
                  type="button"
                  onClick={() =>
                    openPlaceTradeModal({
                      symbol: report.symbol,
                      type: fo.primaryDecision === 'SELL' ? 'SELL' : 'BUY',
                      lotSize: Number((setupSizing?.roundedLotSize ?? 0.5).toFixed(2)),
                      stopLoss: Number(formatRawPrice(fo.stopLoss, dp)),
                      takeProfit: Number(formatRawPrice(fo.tp1, dp)),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-bold cursor-pointer"
                >
                  <Target className="w-3.5 h-3.5" />
                  <span>
                    Open Order Ticket ({(setupSizing?.roundedLotSize ?? 0.5).toFixed(2)} Lots)
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ===================================================================
            SECTION D & LEVEL 2 – DETAILED PRICE ACTION ANALYSIS
            Short summary first, followed by independently expandable sections
           =================================================================== */}
        <div className="rounded-xl border border-[#1E283D] bg-[#0B1120] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#11CDEF]">
                D. Price Action Analysis • Level 2 Detailed Breakdown
              </span>
              <h3 className="text-xs sm:text-sm font-extrabold text-[#F8FAFC] mt-0.5">
                Structure ({report.multiCandleStructureLabel}), Candlesticks, Liquidity &amp; Multi-Timeframe Confluence
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLevel2Visible((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#5E72E4]/20 hover:bg-[#5E72E4]/30 border border-[#5E72E4]/50 text-xs font-bold text-[#F8FAFC] cursor-pointer"
              >
                <span>{level2Visible ? 'Hide Detailed Analysis' : 'View Detailed Analysis'}</span>
                {level2Visible ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
              {level2Visible && (
                <>
                  <button
                    type="button"
                    onClick={() => expandAllLevel2(true)}
                    className="px-2 py-1.5 rounded-lg bg-[#111827] hover:bg-[#1E293B] border border-[#1E283D] text-[11px] font-semibold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    Expand All
                  </button>
                  <button
                    type="button"
                    onClick={() => expandAllLevel2(false)}
                    className="px-2 py-1.5 rounded-lg bg-[#111827] hover:bg-[#1E293B] border border-[#1E283D] text-[11px] font-semibold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    Collapse All
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Concise Price Action Summary always visible */}
          <p className="text-xs text-[#CBD5E1] leading-relaxed">
            {report.executiveNarrative} {report.structureReasoning}
          </p>

          {/* Independently Expandable Level 2 Sections */}
          {level2Visible && (
            <div className="space-y-2 pt-2 border-t border-[#1E283D]">
              {/* 1. Market Structure (HH, HL, LH, LL) */}
              {(() => {
                const ms = report.intelligence?.marketStructure;
                const regimeBadgeClass =
                  ms?.regime === 'BULLISH'
                    ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40'
                    : ms?.regime === 'BEARISH'
                      ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40'
                      : ms?.regime === 'TRANSITIONAL'
                        ? 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40'
                        : 'bg-[#64748B]/15 text-[#94A3B8] border-[#64748B]/35';
                const readinessBadgeClass = (state: string) =>
                  state === 'READY'
                    ? 'text-[#00E676] border-[#00E676]/35 bg-[#00E676]/10'
                    : state === 'WARMING_UP'
                      ? 'text-[#FFD700] border-[#FFD700]/35 bg-[#FFD700]/10'
                      : 'text-[#94A3B8] border-[#64748B]/35 bg-[#64748B]/10';
                return (
                  <div className="rounded-lg border border-[#1E283D] bg-[#111827] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleLevel2Panel('MARKET_STRUCTURE')}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#161F33] cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#F8FAFC]">
                          1. Market Structure (HH, HL, LH, LL) &amp; 6-Bar Tape
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#1E283D] text-[10px] font-mono text-[#11CDEF]">
                          {report.multiCandleStructureLabel}
                        </span>
                        {ms && (
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold uppercase ${regimeBadgeClass}`}
                          >
                            {ms.regime}
                            {ms.regime === 'TRANSITIONAL' && ms.transitionalDirection
                              ? ` → ${ms.transitionalDirection}`
                              : ''}
                          </span>
                        )}
                      </div>
                      {openLevel2Panels.MARKET_STRUCTURE ? (
                        <ChevronUp className="w-4 h-4 text-[#94A3B8] shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#94A3B8] shrink-0" />
                      )}
                    </button>
                    {openLevel2Panels.MARKET_STRUCTURE && (
                      <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#1E283D] space-y-2.5 text-xs">
                        <p className="text-[#CBD5E1]">{report.structureReasoning}</p>

                        {ms && (
                          <>
                            {/* Data Provenance & Confirmed/Unconfirmed Partition Bar */}
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#090D1A] border border-[#1E283D] px-2.5 py-1.5 font-mono text-[10px] text-[#94A3B8]">
                              <span>
                                Source: <strong className="text-[#F8FAFC]">{ms.provider}</strong> •{' '}
                                {ms.timeframe}
                              </span>
                              <span>
                                Confirmed Closed Bars:{' '}
                                <strong className="text-[#00E676]">{ms.confirmedCandleCount}</strong>
                                {ms.unconfirmedCandleCount > 0 && (
                                  <>
                                    {' '}
                                    | Unconfirmed/Active:{' '}
                                    <strong className="text-[#FFD700]">
                                      {ms.unconfirmedCandleCount}
                                    </strong>
                                  </>
                                )}
                              </span>
                            </div>

                            {/* Protected Structural High & Low */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5">
                                <div className="flex items-center justify-between gap-2 mb-1">
                                  <span className="text-[10px] font-mono font-bold uppercase text-[#FF3366]">
                                    Protected Swing High
                                  </span>
                                  {ms.protectedHigh && (
                                    <span
                                      className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold border ${
                                        ms.protectedHigh.consumed
                                          ? 'text-[#FFD700] border-[#FFD700]/35 bg-[#FFD700]/10'
                                          : 'text-[#00E676] border-[#00E676]/35 bg-[#00E676]/10'
                                      }`}
                                    >
                                      {ms.protectedHigh.consumed ? 'CONSUMED' : 'INTACT'}
                                    </span>
                                  )}
                                </div>
                                {ms.protectedHigh ? (
                                  <div className="font-mono">
                                    <div className="text-sm font-bold text-[#F8FAFC] tabular-nums">
                                      {formatPrice(ms.protectedHigh.price, dp)}
                                    </div>
                                    <div className="text-[10px] text-[#64748B]">
                                      {ms.protectedHigh.candleTimestampUtc} UTC
                                    </div>
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-[#64748B] font-mono">
                                    No confirmed swing high yet
                                  </div>
                                )}
                              </div>

                              <div className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5">
                                <div className="flex items-center justify-between gap-2 mb-1">
                                  <span className="text-[10px] font-mono font-bold uppercase text-[#00E676]">
                                    Protected Swing Low
                                  </span>
                                  {ms.protectedLow && (
                                    <span
                                      className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold border ${
                                        ms.protectedLow.consumed
                                          ? 'text-[#FFD700] border-[#FFD700]/35 bg-[#FFD700]/10'
                                          : 'text-[#00E676] border-[#00E676]/35 bg-[#00E676]/10'
                                      }`}
                                    >
                                      {ms.protectedLow.consumed ? 'CONSUMED' : 'INTACT'}
                                    </span>
                                  )}
                                </div>
                                {ms.protectedLow ? (
                                  <div className="font-mono">
                                    <div className="text-sm font-bold text-[#F8FAFC] tabular-nums">
                                      {formatPrice(ms.protectedLow.price, dp)}
                                    </div>
                                    <div className="text-[10px] text-[#64748B]">
                                      {ms.protectedLow.candleTimestampUtc} UTC
                                    </div>
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-[#64748B] font-mono">
                                    No confirmed swing low yet
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Latest Confirmed BOS / CHoCH Event */}
                            {ms.latestEvent && (
                              <div className="rounded bg-[#0B1120] border border-[#11CDEF]/30 p-2.5 space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-[10px] font-mono font-bold uppercase text-[#11CDEF]">
                                    Latest Confirmed Event: {ms.latestEvent.type}
                                  </span>
                                  <span className="text-[10px] font-mono text-[#64748B]">
                                    {ms.latestEvent.datetimeUtc} UTC • {ms.latestEvent.id}
                                  </span>
                                </div>
                                <div className="font-mono text-[11px] text-[#F8FAFC] tabular-nums">
                                  Broken Level: {formatRawPrice(ms.latestEvent.brokenPrice, dp)} →
                                  Break Close: {formatRawPrice(ms.latestEvent.breakClosePrice, dp)}{' '}
                                  <span className="text-[#94A3B8]">
                                    ({ms.latestEvent.regimeBefore} → {ms.latestEvent.regimeAfter})
                                  </span>
                                </div>
                                <p className="text-[11px] text-[#94A3B8]">
                                  {ms.latestEvent.explanation}
                                </p>
                              </div>
                            )}

                            {/* Immutable Confirmed Swing Sequence Strip */}
                            {ms.swings.length > 0 && (
                              <div className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 space-y-1.5">
                                <div className="flex items-center justify-between text-[10px] font-mono text-[#94A3B8]">
                                  <span className="font-bold uppercase text-[#F8FAFC]">
                                    Immutable Swing Chain (Last {Math.min(8, ms.swings.length)} of{' '}
                                    {ms.swings.length})
                                  </span>
                                  <span>Append-Only • Non-Repainting</span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {ms.swings.slice(-8).map((sw) => {
                                    const isBullTag =
                                      sw.classification === 'HH' || sw.classification === 'HL';
                                    const isBearTag =
                                      sw.classification === 'LH' || sw.classification === 'LL';
                                    return (
                                      <span
                                        key={sw.id}
                                        title={`${sw.classification} at ${formatRawPrice(sw.price, dp)} (${sw.datetimeUtc} UTC, confirmed ${sw.confirmedAtUtc} UTC)${sw.isExtension ? ` • Extension of ${sw.supersedesPivotId}` : ''}`}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono text-[10px] tabular-nums ${
                                          isBullTag
                                            ? 'bg-[#00E676]/10 border-[#00E676]/30 text-[#00E676]'
                                            : isBearTag
                                              ? 'bg-[#FF3366]/10 border-[#FF3366]/30 text-[#FF3366]'
                                              : 'bg-[#1E293B] border-[#283548] text-[#CBD5E1]'
                                        }`}
                                      >
                                        <strong>{sw.classification}</strong>
                                        <span>{formatRawPrice(sw.price, dp)}</span>
                                        {sw.isExtension && (
                                          <span className="text-[9px] text-[#FFD700]">EXT</span>
                                        )}
                                      </span>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Developing (Unconfirmed) Observation */}
                            {ms.developing.status !== 'NONE' && (
                              <div className="rounded bg-[#FFD700]/10 border border-[#FFD700]/30 p-2.5 text-[11px] text-[#FDE68A]">
                                <strong className="font-mono uppercase text-[#FFD700]">
                                  Developing (Unconfirmed) • {ms.developing.status}:
                                </strong>{' '}
                                {ms.developing.reason}
                              </div>
                            )}

                            {/* Indicator Readiness & Volume Source Integrity */}
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 font-mono text-[10px]">
                              <span className="text-[#64748B] uppercase">Indicator Readiness (≤5% seed):</span>
                              {([
                                { label: 'EMA20', metric: ms.indicatorReadiness.ema20 },
                                { label: 'EMA50', metric: ms.indicatorReadiness.ema50 },
                                { label: 'ATR14', metric: ms.indicatorReadiness.atr14 },
                              ] as const).map(({ label, metric }) => (
                                <span
                                  key={label}
                                  title={`${label}: ${metric.closedBarsUsed}/${metric.fullWarmupBars} closed bars • ${metric.convergenceCriterion}`}
                                  className={`px-1.5 py-0.5 rounded border ${readinessBadgeClass(metric.readiness)}`}
                                >
                                  {label} {metric.readiness}
                                  {metric.readiness === 'WARMING_UP' && metric.remainingSeedWeight !== null
                                    ? ` (${(metric.remainingSeedWeight * 100).toFixed(1)}% seed)`
                                    : ''}
                                </span>
                              ))}
                              <span className="px-1.5 py-0.5 rounded border border-[#283548] bg-[#090D1A] text-[#94A3B8]">
                                VOL: {ms.indicatorReadiness.volume.classification}
                              </span>
                            </div>
                          </>
                        )}

                        <div className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 text-[#94A3B8]">
                          <strong className="text-[#F8FAFC]">Recent 6-Bar Sequence:</strong>{' '}
                          {report.recentSixBarSummary}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* 2. Support and Resistance Analysis */}
              {(() => {
                const sr = report.intelligence?.supportResistance;
                const symKey = report.symbol.trim().toUpperCase();
                const userManuals =
                  manualSRLevels[symKey] ??
                  manualSRLevels[report.symbol] ??
                  sr?.manualLevels ??
                  [];
                const zoneStatusBadge = (status: string) =>
                  status === 'FLIPPED'
                    ? 'text-[#11CDEF] border-[#11CDEF]/40 bg-[#11CDEF]/10'
                    : status === 'RETESTING'
                      ? 'text-[#FFD700] border-[#FFD700]/40 bg-[#FFD700]/10'
                      : status === 'BROKEN'
                        ? 'text-[#94A3B8] border-[#64748B]/40 bg-[#64748B]/10'
                        : 'text-[#00E676] border-[#00E676]/40 bg-[#00E676]/10';
                return (
                  <div className="rounded-lg border border-[#1E283D] bg-[#111827] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleLevel2Panel('SR_ANALYSIS')}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#161F33] cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#F8FAFC]">
                          2. Support &amp; Resistance Zone Clustering
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#1E283D] text-[10px] font-mono text-[#FFD700]">
                          {sr ? `${sr.autoZones.length} Auto Bands` : `${report.annotatedZones.length} Zones Mapped`}
                        </span>
                        {userManuals.length > 0 && (
                          <span className="px-2 py-0.5 rounded bg-[#FFD700]/10 border border-[#FFD700]/35 text-[10px] font-mono text-[#FFD700]">
                            {userManuals.length} Manual
                          </span>
                        )}
                      </div>
                      {openLevel2Panels.SR_ANALYSIS ? (
                        <ChevronUp className="w-4 h-4 text-[#94A3B8] shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#94A3B8] shrink-0" />
                      )}
                    </button>
                    {openLevel2Panels.SR_ANALYSIS && (
                      <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#1E283D] space-y-2.5 text-xs">
                        {sr && sr.autoZones.length > 0 ? (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#090D1A] border border-[#1E283D] px-2.5 py-1.5 font-mono text-[10px] text-[#94A3B8]">
                              <span>
                                Source: <strong className="text-[#F8FAFC]">{sr.provider}</strong> •{' '}
                                {sr.timeframe} ({sr.confirmedCandleCount} closed bars)
                              </span>
                              <span>
                                ATR(14):{' '}
                                <strong className="text-[#FFD700]">
                                  {sr.atr14Used !== null ? formatRawPrice(sr.atr14Used, dp) : '—'}
                                </strong>{' '}
                                | Max Band:{' '}
                                <strong className="text-[#F8FAFC]">
                                  {sr.maxPermittedThickness !== null
                                    ? formatRawPrice(sr.maxPermittedThickness, dp)
                                    : '—'}
                                </strong>
                              </span>
                            </div>

                            {(sr.overheadDiscoveryEmpty || sr.downsideDiscoveryEmpty) && (
                              <div className="rounded bg-[#FFD700]/10 border border-[#FFD700]/30 p-2 text-[11px] text-[#FDE68A]">
                                {sr.overheadDiscoveryEmpty && (
                                  <div>
                                    <strong className="font-mono text-[#FFD700]">
                                      PRICE DISCOVERY (OVERHEAD):
                                    </strong>{' '}
                                    No intact historical resistance exists above current price in the
                                    loaded {sr.confirmedCandleCount}-bar {sr.timeframe} window. No
                                    synthetic overhead level fabricated.
                                  </div>
                                )}
                                {sr.downsideDiscoveryEmpty && (
                                  <div>
                                    <strong className="font-mono text-[#FFD700]">
                                      PRICE DISCOVERY (DOWNSIDE):
                                    </strong>{' '}
                                    No intact historical support exists below current price in the
                                    loaded {sr.confirmedCandleCount}-bar {sr.timeframe} window.
                                  </div>
                                )}
                              </div>
                            )}

                            <div className="space-y-2">
                              {sr.autoZones.slice(0, 7).map((z) => (
                                <div
                                  key={z.id}
                                  className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 space-y-1.5"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold uppercase ${
                                          z.currentType === 'SUPPORT'
                                            ? 'bg-[#00E676]/15 text-[#00E676]'
                                            : 'bg-[#FF3366]/15 text-[#FF3366]'
                                        }`}
                                      >
                                        {z.currentType}
                                      </span>
                                      <span className="font-mono text-xs font-bold text-[#F8FAFC] tabular-nums">
                                        {formatRawPrice(z.zoneLow, dp)} – {formatRawPrice(z.zoneHigh, dp)}
                                      </span>
                                      <span className="font-mono text-[10px] text-[#64748B]">
                                        ({z.thicknessAtr.toFixed(2)}× ATR • {z.distanceAtr.toFixed(2)}× ATR away)
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 font-mono text-[9px]">
                                      <span className="px-1.5 py-0.5 rounded bg-[#1E293B] text-[#CBD5E1] font-bold">
                                        {z.strengthLabel.replace('_', ' ')}
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.5 rounded border font-bold ${zoneStatusBadge(z.status)}`}
                                      >
                                        {z.status}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-[#94A3B8] tabular-nums">
                                    <span>
                                      Hist Strength:{' '}
                                      <strong className="text-[#F8FAFC]">{z.historicalStrength}/100</strong>
                                    </span>
                                    <span>
                                      Current Relevance:{' '}
                                      <strong className="text-[#11CDEF]">{z.currentRelevance}/100</strong>
                                    </span>
                                    <span>
                                      Visits: <strong className="text-[#F8FAFC]">{z.visitCount}</strong>
                                    </span>
                                    <span>
                                      Retests: <strong className="text-[#FFD700]">{z.retestCount}</strong>
                                    </span>
                                    <span>
                                      Rejections:{' '}
                                      <strong className="text-[#00E676]">{z.rejectionCount}</strong>
                                    </span>
                                  </div>

                                  <p className="text-[11px] text-[#94A3B8]">{z.explanation}</p>
                                </div>
                              ))}
                            </div>
                          </>
                        ) : (
                          report.annotatedZones.map((z) => (
                            <div
                              key={z.id}
                              className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div>
                                <div className="font-bold text-[#F8FAFC]">
                                  {z.tierLabel} ({z.timeframe}) •{' '}
                                  <span className="text-[#11CDEF] font-mono">
                                    {formatPrice(z.price, dp)}
                                  </span>
                                </div>
                                <p className="text-[11px] text-[#94A3B8] mt-0.5">{z.whyItMatters}</p>
                              </div>
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#111827] border border-[#1E283D] text-[#CBD5E1]">
                                {z.interaction}
                              </span>
                            </div>
                          ))
                        )}

                        {/* Isolated Manual User Levels Registry */}
                        <div className="rounded bg-[#090D1A] border border-[#FFD700]/25 p-2.5 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[10px] font-mono font-bold uppercase text-[#FFD700]">
                              Isolated User Manual Levels ({userManuals.length})
                            </span>
                            <span className="text-[10px] font-mono text-[#64748B]">
                              Preserved across refreshes &amp; TF/symbol switches
                            </span>
                          </div>
                          {userManuals.length > 0 ? (
                            <div className="space-y-1">
                              {userManuals.map((lvl) => (
                                <div
                                  key={lvl.id}
                                  className="flex items-center justify-between gap-2 rounded bg-[#111827] border border-[#1E283D] px-2.5 py-1.5 font-mono text-[11px]"
                                >
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                        lvl.type === 'SUPPORT'
                                          ? 'bg-[#FFD700]/15 text-[#FFD700]'
                                          : 'bg-[#38BDF8]/15 text-[#38BDF8]'
                                      }`}
                                    >
                                      {lvl.type}
                                    </span>
                                    <strong className="text-[#F8FAFC] tabular-nums">
                                      {formatPrice(lvl.price, dp)}
                                    </strong>
                                    <span className="text-[#94A3B8] font-sans">{lvl.label}</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => removeManualSRLevel(report.symbol, lvl.id)}
                                    className="text-[#64748B] hover:text-[#FF3366] cursor-pointer"
                                    title="Remove manual level"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-[11px] text-[#64748B]">
                              No manual levels saved for {report.symbol}. Use the &ldquo;+ Manual&rdquo;
                              control in the chart footer to add user-defined levels independent of
                              auto S&amp;R zones.
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* 3. EMA 20 and EMA 50 Positioning */}
              <div className="rounded-lg border border-[#1E283D] bg-[#111827] overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleLevel2Panel('EMA_POSITIONING')}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#161F33] cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#F8FAFC]">
                      3. EMA 20 &amp; EMA 50 Dynamic Positioning
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#1E283D] text-[10px] font-mono text-[#11CDEF]">
                      {report.emaFilter.slopeSupportive ? 'Slope Supportive' : 'Mixed / Flat Slope'}
                    </span>
                  </div>
                  {openLevel2Panels.EMA_POSITIONING ? (
                    <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
                  )}
                </button>
                {openLevel2Panels.EMA_POSITIONING && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-[#1E283D] space-y-2.5 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                      <div className="p-2.5 rounded bg-[#0B1120] border border-[#1E283D]">
                        <span className="text-[10px] text-[#64748B] block">
                          {actualPrimaryTf} EMA 20
                        </span>
                        <span className="text-sm font-bold text-[#11CDEF]">
                          {formatPrice(report.emaFilter.h4Ema20, dp)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded bg-[#0B1120] border border-[#1E283D]">
                        <span className="text-[10px] text-[#64748B] block">
                          {actualPrimaryTf} EMA 50
                        </span>
                        <span className="text-sm font-bold text-[#FFD700]">
                          {formatPrice(report.emaFilter.h4Ema50, dp)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded bg-[#0B1120] border border-[#1E283D]">
                        <span className="text-[10px] text-[#64748B] block">H1 EMA 20</span>
                        <span className="text-sm font-bold text-[#11CDEF]">
                          {report.h1Summary.bias === 'UNLOADED' || !report.h1Summary.isLoaded
                            ? 'UNLOADED'
                            : formatPrice(report.emaFilter.h1Ema20, dp)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded bg-[#0B1120] border border-[#1E283D]">
                        <span className="text-[10px] text-[#64748B] block">H1 EMA 50</span>
                        <span className="text-sm font-bold text-[#FFD700]">
                          {report.h1Summary.bias === 'UNLOADED' || !report.h1Summary.isLoaded
                            ? 'UNLOADED'
                            : formatPrice(report.emaFilter.h1Ema50, dp)}
                        </span>
                      </div>
                    </div>
                    <p className="text-[#CBD5E1]">
                      <strong>{actualPrimaryTf} EMA:</strong> {report.emaFilter.h4Observation}
                    </p>
                    <p className="text-[#CBD5E1]">
                      <strong>H1 EMA:</strong>{' '}
                      {report.h1Summary.bias === 'UNLOADED' || !report.h1Summary.isLoaded
                        ? 'H1 candle series unloaded — H1 EMA unavailable.'
                        : report.emaFilter.h1Observation}
                    </p>
                  </div>
                )}
              </div>

              {/* 4. Candlestick Patterns & Volume Analysis */}
              <div className="rounded-lg border border-[#1E283D] bg-[#111827] overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleLevel2Panel('CANDLES_VOLUME')}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#161F33] cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#F8FAFC]">
                      4. Candlestick Formations &amp; Volume Analysis
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#1E283D] text-[10px] font-mono text-[#00E676]">
                      {report.contextualConfirmations.length} Confirmations
                    </span>
                  </div>
                  {openLevel2Panels.CANDLES_VOLUME ? (
                    <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
                  )}
                </button>
                {openLevel2Panels.CANDLES_VOLUME && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-[#1E283D] space-y-2.5 text-xs">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {report.contextualConfirmations.map((pat, i) => (
                        <div
                          key={i}
                          className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-[#F8FAFC]">{pat.patternName}</span>
                            <span className="text-[10px] font-mono text-[#11CDEF]">
                              {pat.bias} • {pat.timeframe} @ {formatPrice(pat.price, dp)}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#94A3B8]">{pat.zoneRelevance}</p>
                        </div>
                      ))}
                    </div>
                    <div className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 space-y-1">
                      <p className="text-[11px] text-[#CBD5E1]">{report.momentumAssessment}</p>
                      <p className="text-[10px] text-[#64748B]">{report.otcVolumeDisclaimer}</p>
                    </div>
                  </div>
                )}
              </div>

              {/* 5. Advanced Liquidity Analysis, Sweeps & Breakout Checklist (Module 3) */}
              {(() => {
                const liq = report.intelligence?.liquidity;
                const liqPools = Array.isArray(liq?.pools) ? liq.pools : [];
                const liqSweeps = Array.isArray(liq?.sweepEvents) ? liq.sweepEvents : [];
                const activeLiqCount = liqPools.filter(
                  (p) => p.status === 'ACTIVE' || p.status === 'TESTED' || p.status === 'SWEEP_CANDIDATE'
                ).length;
                const confirmedSweepsCount = liqSweeps.filter(
                  (e) => e.classification === 'CONFIRMED_SWEEP'
                ).length;
                const statusPillClass = (st: string | null) => {
                  switch (st) {
                    case 'CONFIRMED_SWEEP':
                      return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40';
                    case 'SWEEP_CANDIDATE':
                      return 'bg-[#F59E0B]/15 text-[#FBBF24] border-[#F59E0B]/40';
                    case 'BREAK_CANDIDATE':
                      return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40';
                    case 'CONSUMED':
                      return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40';
                    case 'TESTED':
                      return 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/40';
                    case 'EXPIRED':
                      return 'bg-[#334155]/30 text-[#64748B] border-[#334155]';
                    default:
                      return 'bg-[#5E72E4]/15 text-[#93C5FD] border-[#5E72E4]/40';
                  }
                };

                return (
                  <div className="rounded-lg border border-[#1E283D] bg-[#111827] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleLevel2Panel('LIQUIDITY_BREAKOUTS')}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#161F33] cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#F8FAFC]">
                          5. Liquidity Analysis, Sweeps &amp; Breakout Checklist
                        </span>
                        {liq && (
                          <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#1E283D] text-[10px] font-mono text-[#11CDEF]">
                            {activeLiqCount} Intact Pools • {liq.eqhPools.length} EQH / {liq.eqlPools.length} EQL • {confirmedSweepsCount} Sweeps
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#1E283D] text-[10px] font-mono text-[#FFD700]">
                          {passedBreakoutChecks}/{report.breakoutChecklist.length} Checks Passed
                        </span>
                      </div>
                      {openLevel2Panels.LIQUIDITY_BREAKOUTS ? (
                        <ChevronUp className="w-4 h-4 text-[#94A3B8] shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#94A3B8] shrink-0" />
                      )}
                    </button>
                    {openLevel2Panels.LIQUIDITY_BREAKOUTS && (
                      <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#1E283D] space-y-3 text-xs">
                        {liq && (
                          <>
                            {/* Spot OTC Inferred-Liquidity Disclosure */}
                            <div className="rounded bg-[#090D1A] border border-[#1E283D] px-2.5 py-2 text-[10px] text-[#94A3B8] leading-relaxed">
                              <span className="font-mono font-bold text-[#FFD700] uppercase mr-1.5">
                                OTC Liquidity Notice:
                              </span>
                              {liq.inferredLiquidityDisclaimer}
                            </div>

                            {/* Nearest Overhead BSL/EQH & Underlying SSL/EQL */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              <div className="rounded bg-[#0B1120] border border-[#F59E0B]/30 p-2.5 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#FBBF24] font-bold">
                                    Nearest Overhead Buy-Side (BSL / EQH)
                                  </span>
                                  {liq.nearestOverheadBsl && (
                                    <span
                                      className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-bold ${statusPillClass(liq.nearestOverheadBsl.status)}`}
                                    >
                                      {liq.nearestOverheadBsl.kind} • {liq.nearestOverheadBsl.status}
                                    </span>
                                  )}
                                </div>
                                {liq.nearestOverheadBsl ? (
                                  <>
                                    <div className="flex items-baseline justify-between font-mono">
                                      <span className="text-sm font-bold text-[#F8FAFC]">
                                        {formatRawPrice(liq.nearestOverheadBsl.price, dp)}
                                      </span>
                                      <span className="text-[10px] text-[#94A3B8]">
                                        {liq.nearestOverheadBsl.timeframe} ({liq.nearestOverheadBsl.horizonTier}) • {liq.nearestOverheadBsl.distanceAtr.toFixed(2)} ATR away
                                      </span>
                                    </div>
                                    <div className="text-[10px] text-[#94A3B8]">
                                      {liq.nearestOverheadBsl.originatingSwings.length} originating swing(s):{' '}
                                      {liq.nearestOverheadBsl.originatingSwings
                                        .map((sw) => `${formatRawPrice(sw.price, dp)} (${sw.datetimeUtc.slice(5, 16)} UTC)`)
                                        .join(' • ')}
                                    </div>
                                  </>
                                ) : (
                                  <div className="text-[11px] text-[#64748B]">
                                    No intact overhead BSL/EQH pool identified above current price on {liq.primaryTimeframe}.
                                  </div>
                                )}
                              </div>

                              <div className="rounded bg-[#0B1120] border border-[#2DD4BF]/30 p-2.5 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#2DD4BF] font-bold">
                                    Nearest Underlying Sell-Side (SSL / EQL)
                                  </span>
                                  {liq.nearestUnderlyingSsl && (
                                    <span
                                      className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-bold ${statusPillClass(liq.nearestUnderlyingSsl.status)}`}
                                    >
                                      {liq.nearestUnderlyingSsl.kind} • {liq.nearestUnderlyingSsl.status}
                                    </span>
                                  )}
                                </div>
                                {liq.nearestUnderlyingSsl ? (
                                  <>
                                    <div className="flex items-baseline justify-between font-mono">
                                      <span className="text-sm font-bold text-[#F8FAFC]">
                                        {formatRawPrice(liq.nearestUnderlyingSsl.price, dp)}
                                      </span>
                                      <span className="text-[10px] text-[#94A3B8]">
                                        {liq.nearestUnderlyingSsl.timeframe} ({liq.nearestUnderlyingSsl.horizonTier}) • {liq.nearestUnderlyingSsl.distanceAtr.toFixed(2)} ATR away
                                      </span>
                                    </div>
                                    <div className="text-[10px] text-[#94A3B8]">
                                      {liq.nearestUnderlyingSsl.originatingSwings.length} originating swing(s):{' '}
                                      {liq.nearestUnderlyingSsl.originatingSwings
                                        .map((sw) => `${formatRawPrice(sw.price, dp)} (${sw.datetimeUtc.slice(5, 16)} UTC)`)
                                        .join(' • ')}
                                    </div>
                                  </>
                                ) : (
                                  <div className="text-[11px] text-[#64748B]">
                                    No intact underlying SSL/EQL pool identified below current price on {liq.primaryTimeframe}.
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Developing Unconfirmed Sweep Candidates (NEVER promoted to confirmed) */}
                            {liq.developingCandidates.length > 0 && (
                              <div className="rounded bg-[#F59E0B]/10 border border-[#F59E0B]/40 p-2.5 space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-[10px] font-mono font-bold uppercase text-[#FBBF24]">
                                    Developing Sweep Candidate (Unconfirmed Live Candle)
                                  </span>
                                  <span className="text-[9px] font-mono text-[#FDE68A]">
                                    AWAITING BAR CLOSE
                                  </span>
                                </div>
                                {liq.developingCandidates.map((cand) => (
                                  <div key={cand.id} className="text-[11px] text-[#FEF3C7] space-y-0.5">
                                    <div className="font-mono">
                                      {cand.kind} @ {formatRawPrice(cand.originalLiquidityPrice, dp)} • Depth {formatRawPrice(cand.sweepDepth, dp)} ({cand.sweepDepthAtr} ATR) • Inval {formatRawPrice(cand.invalidationLevel, dp)}
                                    </div>
                                    <p className="text-[10px] text-[#FDE68A]/90">{cand.explanation}</p>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Unresolved Marginal Closed-Bar Break Candidates (BREAK_CANDIDATE) */}
                            {liq.breakCandidates.length > 0 && (
                              <div className="rounded bg-[#38BDF8]/10 border border-[#38BDF8]/40 p-2.5 space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-[10px] font-mono font-bold uppercase text-[#38BDF8]">
                                    Marginal Close Beyond Pool (BREAK_CANDIDATE — Unresolved)
                                  </span>
                                  <span className="text-[9px] font-mono text-[#BAE6FD]">
                                    AWAITING FOLLOW-THROUGH OR RECLAIM
                                  </span>
                                </div>
                                {liq.breakCandidates.map((cand) => (
                                  <div key={cand.id} className="text-[11px] text-[#E0F2FE] space-y-0.5">
                                    <div className="font-mono">
                                      {cand.kind} @ {formatRawPrice(cand.originalLiquidityPrice, dp)} • Close {formatRawPrice(cand.candleClose, dp)} • Depth {formatRawPrice(cand.sweepDepth, dp)} ({cand.sweepDepthAtr} ATR)
                                    </div>
                                    <p className="text-[10px] text-[#BAE6FD]/90">{cand.explanation}</p>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Period Reference Levels: PDH/PDL & PWH/PWL */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              {[
                                { label: 'Previous Day (PDH / PDL)', ref: liq.previousDay, highLbl: 'PDH', lowLbl: 'PDL' },
                                { label: 'Previous Week (PWH / PWL)', ref: liq.previousWeek, highLbl: 'PWH', lowLbl: 'PWL' },
                              ].map(({ label, ref, highLbl, lowLbl }) => (
                                <div
                                  key={label}
                                  className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-mono uppercase tracking-wider text-[#A78BFA] font-bold">
                                      {label}
                                    </span>
                                    <span className="text-[9px] font-mono text-[#64748B]">
                                      {ref.status === 'LOADED'
                                        ? `${ref.candleTimestampUtc?.slice(0, 10)} UTC • ${ref.provider}`
                                        : ref.status}
                                    </span>
                                  </div>
                                  {ref.status === 'LOADED' && ref.high !== null && ref.low !== null ? (
                                    <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                                      <div className="rounded bg-[#090D1A] border border-[#1E283D] px-2 py-1.5 flex items-center justify-between">
                                        <span className="text-[#94A3B8]">{highLbl}</span>
                                        <div className="text-right">
                                          <div className="font-bold text-[#F8FAFC]">{formatRawPrice(ref.high, dp)}</div>
                                          <div className="text-[9px] text-[#11CDEF]">{ref.highStatus}</div>
                                        </div>
                                      </div>
                                      <div className="rounded bg-[#090D1A] border border-[#1E283D] px-2 py-1.5 flex items-center justify-between">
                                        <span className="text-[#94A3B8]">{lowLbl}</span>
                                        <div className="text-right">
                                          <div className="font-bold text-[#F8FAFC]">{formatRawPrice(ref.low, dp)}</div>
                                          <div className="text-[9px] text-[#11CDEF]">{ref.lowStatus}</div>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    <p className="text-[10px] text-[#64748B]">{ref.note}</p>
                                  )}
                                </div>
                              ))}
                            </div>

                            {/* UTC Trading Session Highs & Lows */}
                            <div className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="text-[10px] font-mono uppercase tracking-wider text-[#11CDEF] font-bold">
                                  UTC Trading Session Highs &amp; Lows (Fixed UTC Windows)
                                </span>
                                <span className="text-[9px] font-mono text-[#64748B]">
                                  Source: {liq.sessions.find((s) => s.sourceTimeframe)?.sourceTimeframe ?? 'Intraday Unloaded'}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                                {liq.sessions.map((sess) => (
                                  <div
                                    key={sess.session}
                                    className="rounded bg-[#090D1A] border border-[#1E283D] p-2 space-y-1"
                                  >
                                    <div className="flex items-center justify-between">
                                      <span className="text-[10px] font-mono font-bold text-[#F8FAFC]">
                                        {sess.session.replace('_', ' ')}
                                      </span>
                                      <span className="text-[9px] font-mono text-[#64748B]">
                                        {sess.utcWindowLabel}
                                      </span>
                                    </div>
                                    {sess.status === 'AVAILABLE' && sess.high !== null && sess.low !== null ? (
                                      <div className="font-mono text-[10px] space-y-0.5">
                                        <div className="flex justify-between">
                                          <span className="text-[#94A3B8]">High ({sess.highStatus}):</span>
                                          <span className="text-[#FBBF24] font-bold">{formatRawPrice(sess.high, dp)}</span>
                                        </div>
                                        <div className="flex justify-between">
                                          <span className="text-[#94A3B8]">Low ({sess.lowStatus}):</span>
                                          <span className="text-[#2DD4BF] font-bold">{formatRawPrice(sess.low, dp)}</span>
                                        </div>
                                        <div className="text-[9px] text-[#64748B]">
                                          {sess.sessionDateUtc} • {sess.completedBarsCovered} closed {sess.sourceTimeframe} bars
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="text-[10px] text-[#64748B]">
                                        {sess.status === 'INSUFFICIENT_COVERAGE'
                                          ? `Insufficient coverage (${sess.completedBarsCovered}/${sess.minRequiredBars} closed ${sess.sourceTimeframe} bars).`
                                          : 'Load M15, M30, or H1 intraday bars to evaluate session range.'}
                                      </div>
                                    )}
                                    <div className="text-[9px] text-[#64748B] leading-tight">
                                      {sess.overlapNote}
                                    </div>
                                  </div>
                                ))}
                              </div>
                              <p className="text-[9px] text-[#64748B]">
                                {liq.sessions[0]?.dstDisclaimer}
                              </p>
                            </div>

                            {/* Multi-Timeframe Liquidity Origin Matrix (HTF vs LTF Separation) */}
                            <div className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-[10px] font-mono uppercase tracking-wider text-[#94A3B8] font-bold">
                                  Multi-Timeframe Liquidity Map (HTF vs Execution TF — Origins Preserved)
                                </span>
                                <span className="text-[9px] font-mono text-[#64748B]">
                                  HTF: {liq.htfPools.length} • ITF/LTF: {liq.ltfPools.length}
                                </span>
                              </div>
                              <div className="grid grid-cols-2 md:grid-cols-4 gap-1.5">
                                {(['H4', 'H1', 'M15', 'M5'] as const).map((tf) => {
                                  const snap = liq.byTimeframe[tf];
                                  return (
                                    <div
                                      key={tf}
                                      className="rounded bg-[#090D1A] border border-[#1E283D] px-2 py-1.5 font-mono text-[10px]"
                                    >
                                      <div className="flex items-center justify-between mb-0.5">
                                        <span className="font-bold text-[#F8FAFC]">{tf}</span>
                                        <span className="text-[9px] text-[#64748B]">
                                          {snap?.horizonTier ?? (tf === 'H4' ? 'HTF' : tf === 'H1' ? 'ITF' : 'LTF')}
                                        </span>
                                      </div>
                                      {snap?.status === 'LOADED' ? (
                                        <div className="space-y-0.5 text-[9px] text-[#94A3B8]">
                                          <div>
                                            BSL:{' '}
                                            <span className="text-[#FBBF24]">
                                              {snap.nearestOverheadBsl ? formatRawPrice(snap.nearestOverheadBsl.price, dp) : '—'}
                                            </span>
                                          </div>
                                          <div>
                                            SSL:{' '}
                                            <span className="text-[#2DD4BF]">
                                              {snap.nearestUnderlyingSsl ? formatRawPrice(snap.nearestUnderlyingSsl.price, dp) : '—'}
                                            </span>
                                          </div>
                                          <div className="text-[#64748B]">
                                            {snap.pools.length} pools • {snap.sweepEvents.length} evts
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="text-[9px] text-[#64748B]">
                                          {snap?.status ?? 'UNLOADED'}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Recent Confirmed Liquidity Sweeps vs Genuine Breakouts */}
                            <div className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-[10px] font-mono uppercase tracking-wider text-[#F8FAFC] font-bold">
                                  Confirmed Liquidity Sweeps vs Consumed Breakouts ({liq.primaryTimeframe})
                                </span>
                                <span className="text-[9px] font-mono text-[#64748B]">
                                  Closed-Bar Verified Only
                                </span>
                              </div>
                              {liq.sweepEvents.length > 0 ? (
                                <div className="space-y-1.5">
                                  {liq.sweepEvents
                                    .slice(-4)
                                    .reverse()
                                    .map((evt) => (
                                      <div
                                        key={evt.id}
                                        className="rounded bg-[#090D1A] border border-[#1E283D] p-2 space-y-1"
                                      >
                                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                                          <div className="flex items-center gap-1.5 font-mono text-[10px]">
                                            <span
                                              className={`px-1.5 py-0.5 rounded border font-bold ${
                                                evt.classification === 'CONFIRMED_SWEEP'
                                                  ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40'
                                                  : 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40'
                                              }`}
                                            >
                                              {evt.classification === 'CONFIRMED_SWEEP'
                                                ? `CONFIRMED ${evt.kind} SWEEP`
                                                : `${evt.kind} CONSUMED (BREAKOUT)`}
                                            </span>
                                            <span className="text-[#94A3B8]">
                                              {evt.directionCandidate.replace(/_/g, ' ')}
                                            </span>
                                          </div>
                                          <span className="text-[9px] font-mono text-[#64748B]">
                                            {evt.candleTimestampUtc} UTC
                                          </span>
                                        </div>
                                        <div className="grid grid-cols-2 md:grid-cols-4 gap-1.5 font-mono text-[10px] text-[#94A3B8]">
                                          <div>
                                            Orig: <strong className="text-[#F8FAFC]">{formatRawPrice(evt.originalLiquidityPrice, dp)}</strong>
                                          </div>
                                          <div>
                                            Depth: <strong className="text-[#FFD700]">{formatRawPrice(evt.sweepDepth, dp)}</strong> ({evt.sweepDepthAtr} ATR)
                                          </div>
                                          <div>
                                            Reclaim:{' '}
                                            <strong className="text-[#00E676]">
                                              {evt.reclaimPrice !== null ? formatRawPrice(evt.reclaimPrice, dp) : 'None (Breakout)'}
                                            </strong>
                                          </div>
                                          <div>
                                            Inval: <strong className="text-[#FF3366]">{formatRawPrice(evt.invalidationLevel, dp)}</strong>
                                          </div>
                                        </div>
                                        <p className="text-[10px] text-[#94A3B8]">{evt.explanation}</p>
                                      </div>
                                    ))}
                                  <p className="text-[9px] text-[#64748B]">
                                    {liq.sweepEvents[liq.sweepEvents.length - 1]?.disclaimer}
                                  </p>
                                </div>
                              ) : (
                                <p className="text-[10px] text-[#64748B]">
                                  No confirmed closed-bar liquidity sweeps or consumed breakouts recorded in the current {liq.primaryTimeframe} window.
                                </p>
                              )}
                            </div>
                          </>
                        )}

                        {/* Existing Breakout Checklist Preserved */}
                        <div className="space-y-1.5 pt-1 border-t border-[#1E283D]/70">
                          <div className="text-[10px] font-mono uppercase tracking-wider text-[#94A3B8] font-bold">
                            Breakout Confirmation Checklist
                          </div>
                          {report.breakoutChecklist.map((item, idx) => (
                            <div
                              key={idx}
                              className="rounded bg-[#0B1120] border border-[#1E283D] p-2.5 flex items-start justify-between gap-3"
                            >
                              <div className="flex items-start gap-2">
                                {item.passed ? (
                                  <CheckCircle2 className="w-4 h-4 text-[#00E676] shrink-0 mt-0.5" />
                                ) : (
                                  <ShieldAlert className="w-4 h-4 text-[#FFD700] shrink-0 mt-0.5" />
                                )}
                                <div>
                                  <div className="font-bold text-[#F8FAFC]">{item.label}</div>
                                  <p className="text-[11px] text-[#94A3B8] mt-0.5">{item.detail}</p>
                                </div>
                              </div>
                              <span
                                className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                                  item.passed
                                    ? 'bg-[#00E676]/15 text-[#00E676]'
                                    : 'bg-[#FFD700]/15 text-[#FFD700]'
                                }`}
                              >
                                {item.passed ? 'PASSED' : 'PENDING'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* 6. Accumulation, Manipulation & Distribution (AMD) */}
              <div className="rounded-lg border border-[#1E283D] bg-[#111827] overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleLevel2Panel('AMD_ICT')}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#161F33] cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#F8FAFC]">
                      6. Accumulation, Manipulation &amp; Distribution (AMD) &amp; BOS/CHOCH
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#1E283D] text-[10px] font-mono text-[#FFD700]">
                      {report.amdAnalysis?.phase ?? 'CONSOLIDATION'}
                    </span>
                  </div>
                  {openLevel2Panels.AMD_ICT ? (
                    <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
                  )}
                </button>
                {openLevel2Panels.AMD_ICT && report.amdAnalysis && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-[#1E283D] space-y-2 text-xs">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <div className="p-2.5 rounded bg-[#0B1120] border border-[#1E283D]">
                        <span className="text-[10px] font-bold uppercase text-[#11CDEF] block">
                          INSTITUTIONAL AMD HYPOTHESIS
                        </span>
                        <p className="text-[11px] text-[#CBD5E1] mt-1">
                          {report.amdAnalysis.hypothesis}
                        </p>
                      </div>
                      <div className="p-2.5 rounded bg-[#0B1120] border border-[#1E283D]">
                        <span className="text-[10px] font-bold uppercase text-[#FFD700] block">
                          STRUCTURE &amp; LIQUIDITY SWEEP VALIDATION
                        </span>
                        <p className="text-[11px] text-[#CBD5E1] mt-1">
                          {report.amdAnalysis.structureValidation}
                        </p>
                      </div>
                      <div className="p-2.5 rounded bg-[#0B1120] border border-[#1E283D]">
                        <span className="text-[10px] font-bold uppercase text-[#00E676] block">
                          BOS / CHOCH SIGNAL
                        </span>
                        <p className="text-[11px] text-[#CBD5E1] mt-1 font-mono">
                          {report.amdAnalysis.bosChochSignal} • Sweep Detected:{' '}
                          {report.amdAnalysis.liquiditySweepDetected ? 'YES' : 'NO'}
                        </p>
                      </div>
                      <div className="p-2.5 rounded bg-[#0B1120] border border-[#1E283D]">
                        <span className="text-[10px] font-bold uppercase text-[#F8FAFC] block">
                          VOLUME PARTICIPATION
                        </span>
                        <p className="text-[11px] text-[#CBD5E1] mt-1">
                          {report.amdAnalysis.volumeValidation}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 7. Multi-Timeframe Confirmation */}
              <div className="rounded-lg border border-[#1E283D] bg-[#111827] overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleLevel2Panel('MTF_CONFIRMATION')}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#161F33] cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#F8FAFC]">
                      7. Multi-Timeframe Confirmation (H4 / H1 / M30 / M15 / M5)
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#1E283D] text-[10px] font-mono text-[#11CDEF]">
                      {(Array.isArray(mtfRows) ? mtfRows : []).filter((r) => r?.data?.bias !== 'UNLOADED').length}/
                      {Array.isArray(mtfRows) ? mtfRows.length : 0}{' '}
                      Loaded
                    </span>
                  </div>
                  {openLevel2Panels.MTF_CONFIRMATION ? (
                    <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
                  )}
                </button>
                {openLevel2Panels.MTF_CONFIRMATION && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-[#1E283D] space-y-2.5 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {mtfRows.map((row) => (
                        <button
                          key={row.code}
                          type="button"
                          onClick={() => setSelectedTimeframe(row.code)}
                          className={`text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${
                            row.code === selectedTimeframe
                              ? 'border-[#11CDEF] bg-[#11CDEF]/10'
                              : 'border-[#1E283D] bg-[#0B1120] hover:border-[#283548]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-xs font-bold text-[#F8FAFC]">
                              {row.label}
                            </span>
                            <span
                              className={`text-[10px] font-mono font-bold ${
                                row.data.bias === 'UNLOADED'
                                  ? 'px-1.5 py-0.5 rounded bg-[#1E293B] text-[#64748B]'
                                  : row.data.bias === 'BULLISH'
                                    ? 'text-[#00E676]'
                                    : row.data.bias === 'BEARISH'
                                      ? 'text-[#FF3366]'
                                      : 'text-[#FFD700]'
                              }`}
                            >
                              {row.data.bias}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#94A3B8] mt-1 leading-relaxed">
                            {row.data.narrative}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 8. Entry Conditions, Conditional Playbooks & Invalidation Levels */}
              <div className="rounded-lg border border-[#1E283D] bg-[#111827] overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleLevel2Panel('ENTRY_CONDITIONS')}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#161F33] cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#F8FAFC]">
                      8. Conditional IF/THEN Entry Playbooks &amp; Invalidation Rules
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#090D1A] border border-[#1E283D] text-[10px] font-mono text-[#00E676]">
                      Scenario A &amp; B
                    </span>
                  </div>
                  {openLevel2Panels.ENTRY_CONDITIONS ? (
                    <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
                  )}
                </button>
                {openLevel2Panels.ENTRY_CONDITIONS && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-[#1E283D] space-y-2.5 text-xs">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                      {[fo.scenarioA, fo.scenarioB].map((sc) => {
                        const isBull = sc.bias === 'BULLISH';
                        return (
                          <div
                            key={sc.label}
                            className={`rounded-lg border p-3 space-y-1.5 ${
                              isBull
                                ? 'border-[#00E676]/30 bg-[#00E676]/5'
                                : 'border-[#FF3366]/30 bg-[#FF3366]/5'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span
                                className={`font-bold ${
                                  isBull ? 'text-[#00E676]' : 'text-[#FF3366]'
                                }`}
                              >
                                {sc.label}
                              </span>
                              <span className="font-mono text-[11px] text-[#FFD700]">
                                Target {formatPrice(sc.target, dp)}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#CBD5E1]">
                              <strong>Trigger:</strong> {sc.trigger}
                            </p>
                            <p className="text-[11px] text-[#CBD5E1]">
                              <strong>Entry Zone:</strong> {sc.entryZone} • SL{' '}
                              {formatPrice(sc.stopLoss, dp)}
                            </p>
                            <p className="text-[11px] text-[#FF3366]">
                              <strong>Invalidation:</strong> {sc.invalidation}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ===================================================================
            LEVEL 3 – ADVANCED / INSTITUTIONAL VIEW
            Confluence scoring engine, confidence breakdown & report export
           =================================================================== */}
        <div className="rounded-xl border border-[#1E283D] bg-[#0B1120] overflow-hidden">
          <button
            type="button"
            onClick={() => setLevel3Open((v) => !v)}
            className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-[#161F33] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <Layers className="w-4 h-4 text-[#FFD700]" />
              <div>
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                  Level 3 — Advanced / Institutional Scoring &amp; Quantitative Metrics
                </span>
                <p className="text-[11px] text-[#94A3B8]">
                  7-Condition Confluence Matrix, ATR Multi-Timeframe Values, and Technical Report Export
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-[#111827] border border-[#1E283D] text-[10px] font-mono text-[#11CDEF]">
                {fo.confluenceScore}/{fo.confluenceTotal} Checks ({fo.setupStrength})
              </span>
              {level3Open ? (
                <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
              )}
            </div>
          </button>

          {level3Open && (
            <div className="p-4 border-t border-[#1E283D] space-y-4 text-xs">
              {/* Export & Archival Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#111827] border border-[#1E283D] rounded-lg p-3">
                <div>
                  <div className="font-bold text-[#F8FAFC]">
                    Institutional Technical Report Export ({report.symbol} • {selectedTimeframe})
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Generated at {report.generatedAtUtc}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportReportJson}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[11px] font-mono font-bold text-[#11CDEF] cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    <span>Export JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportReportMarkdown}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[11px] font-mono font-bold text-[#00E676] cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Export Markdown (.MD)</span>
                  </button>
                </div>
              </div>

              {/* 7-Condition Confluence Scoring Table */}
              <div className="space-y-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#11CDEF]">
                  7-Factor Quantitative Signal Scoring Breakdown
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {fo.conditions.map((cond, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-[#111827] border border-[#1E283D] p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2">
                        {cond.met ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#00E676] shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                        )}
                        <div>
                          <div className="font-bold text-[#F8FAFC]">{cond.label}</div>
                          <div className="text-[10px] text-[#94A3B8]">{cond.detail}</div>
                        </div>
                      </div>
                      <span
                        className={`font-mono text-xs font-extrabold ${
                          cond.met ? 'text-[#00E676]' : 'text-[#64748B]'
                        }`}
                      >
                        {cond.met ? 'MET' : 'UNMET'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Supporting vs Conflicting Institutional Factors */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-3">
                  <div className="text-[10px] font-extrabold uppercase text-[#00E676] mb-1.5">
                    Supporting Confluence Factors
                  </div>
                  <ul className="space-y-1 text-[11px] text-[#CBD5E1]">
                    {fo.supportingConditions.map((f, i) => (
                      <li key={i}>• {f}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-3">
                  <div className="text-[10px] font-extrabold uppercase text-[#FFD700] mb-1.5">
                    Conflicting / Caution Factors
                  </div>
                  <ul className="space-y-1 text-[11px] text-[#CBD5E1]">
                    {fo.conflictingSignals.map((f, i) => (
                      <li key={i}>• {f}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Underlying Technical Indicator Readout */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-2.5">
                  <span className="text-[10px] text-[#64748B] block">
                    ATR ({actualPrimaryTf} / H1 / M15)
                  </span>
                  <span className="text-[#F8FAFC] font-bold">
                    {formatRawPrice(report.atrH4, dp)} /{' '}
                    {report.h1Summary.bias === 'UNLOADED' || !report.h1Summary.isLoaded
                      ? '—'
                      : formatRawPrice(report.atrH1, dp)}{' '}
                    /{' '}
                    {report.m15Summary.bias === 'UNLOADED' || !report.m15Summary.isLoaded
                      ? '—'
                      : formatRawPrice(report.atrM15, dp)}
                  </span>
                </div>
                <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-2.5">
                  <span className="text-[10px] text-[#64748B] block">
                    {actualPrimaryTf} EMA 20 / 50 SPREAD
                  </span>
                  <span className="text-[#11CDEF] font-bold">
                    {formatRawPrice(
                      Math.abs(report.emaFilter.h4Ema20 - report.emaFilter.h4Ema50),
                      dp
                    )}{' '}
                    pts
                  </span>
                </div>
                <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-2.5">
                  <span className="text-[10px] text-[#64748B] block">DO-NOT-CHASE FILTER</span>
                  <span className="text-[#00E676] font-bold">
                    {fo.isExtendedMoveWithoutRetest ? 'EXTENDED (WAIT)' : 'CLEAR'}
                  </span>
                </div>
                <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-2.5">
                  <span className="text-[10px] text-[#64748B] block">DATA RELIABILITY</span>
                  <span className="text-[#FFD700] font-bold">
                    {report.isDataReliable ? 'VERIFIED OHLC' : 'PARTIAL'}
                  </span>
                </div>
              </div>

              {/* Phase 3 Shadow Mode Comparison & Engine Rollback Toggle */}
              {report.intelligence?.shadowComparison && (
                <div className="rounded-lg bg-[#111827] border border-[#1E283D] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-mono font-extrabold uppercase tracking-wider text-[#11CDEF]">
                        Engine Rollout &amp; Shadow Comparison ({report.intelligence.context.parameterVersion})
                      </div>
                      <div className="text-[11px] text-[#94A3B8]">
                        Active Mode:{' '}
                        <strong className="text-[#F8FAFC]">
                          {intelligenceEngineMode === 'SHADOW'
                            ? 'Shadow Mode (Legacy Primary — Awaiting Promotion Approval)'
                            : intelligenceEngineMode === 'INTELLIGENCE'
                              ? 'Phase 3 Intelligence (Explicitly Promoted)'
                              : 'Legacy Engine (Immediate Rollback Active)'}
                        </strong>{' '}
                        • Discrepancies vs Legacy:{' '}
                        <strong className="text-[#FFD700]">
                          {report.intelligence.shadowComparison.discrepancyCount}
                        </strong>
                      </div>
                    </div>
                    <div className="inline-flex rounded-lg bg-[#090D1A] p-0.5 border border-[#1E283D]">
                      <button
                        type="button"
                        onClick={() => setIntelligenceEngineMode('SHADOW')}
                        className={`px-2.5 py-1 rounded-md text-[10px] font-mono font-bold transition-colors cursor-pointer ${
                          intelligenceEngineMode === 'SHADOW'
                            ? 'bg-[#11CDEF]/20 text-[#11CDEF] border border-[#11CDEF]/40'
                            : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                        }`}
                      >
                        Shadow
                      </button>
                      <button
                        type="button"
                        onClick={() => setIntelligenceEngineMode('INTELLIGENCE')}
                        className={`px-2.5 py-1 rounded-md text-[10px] font-mono font-bold transition-colors cursor-pointer ${
                          intelligenceEngineMode === 'INTELLIGENCE'
                            ? 'bg-[#00E676]/20 text-[#00E676] border border-[#00E676]/40'
                            : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                        }`}
                      >
                        Promote Phase 3
                      </button>
                      <button
                        type="button"
                        onClick={() => setIntelligenceEngineMode('LEGACY_ROLLBACK')}
                        className={`px-2.5 py-1 rounded-md text-[10px] font-mono font-bold transition-colors cursor-pointer ${
                          intelligenceEngineMode === 'LEGACY_ROLLBACK'
                            ? 'bg-[#FFD700]/20 text-[#FFD700] border border-[#FFD700]/40'
                            : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                        }`}
                      >
                        Legacy Rollback
                      </button>
                    </div>
                  </div>
                  {report.intelligence.shadowComparison.discrepancies.length > 0 ? (
                    <div className="space-y-1 pt-1 border-t border-[#1E283D]/70 font-mono text-[10px]">
                      {report.intelligence.shadowComparison.discrepancies.map((d, idx) => (
                        <div
                          key={`${d.field}-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 text-[#CBD5E1]"
                        >
                          <span className="text-[#94A3B8]">{d.field}:</span>
                          <span>
                            Legacy <strong className="text-[#FFD700]">{d.legacyValue}</strong> vs Phase 3{' '}
                            <strong className="text-[#11CDEF]">{d.intelligenceValue}</strong>
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[10px] font-mono text-[#00E676]">
                      Legacy and Phase 3 Intelligence outputs are aligned on bias, structure regime, primary S&amp;R, and breakout verdict.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

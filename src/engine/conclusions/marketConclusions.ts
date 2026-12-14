import type { AuthoritativeDashboardState } from '../authoritativeSnapshot';
import type {
  AmdAnalysis,
  CalibrationBacktestReport,
  LiquidityAnalysis,
  MarketStructureAnalysis,
  MultiTimeframeAnalysis,
  PrimaryIndicatorsReadinessReport,
  SupportResistanceAnalysis,
  TradeSetupEvaluation,
} from '../intelligence/types';
import type {
  CandleStick,
  Instrument,
  PriceActionPattern,
  RealTimeAtrReport,
  SupportResistanceLevel,
  TimeframeCode,
  VerifiedInstrumentRecord,
} from '../../types/argon';
import type { ConclusionTone, InlineInsight, ModuleConclusion } from './types';

function fmt(val: number | null | undefined, dp = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'unavailable';
  return val.toFixed(dp);
}

// ============================================================================
// 1. DASHBOARD CONCLUSIONS (Overview, Key Levels, Interactive Chart)
// ============================================================================

export function buildDashboardOverviewConclusion(
  state: AuthoritativeDashboardState
): ModuleConclusion {
  const dp = state.decimalPlaces;
  const tone: ConclusionTone =
    state.decision === 'BUY'
      ? 'positive'
      : state.decision === 'SELL'
        ? 'negative'
        : 'caution';
  const verdictTag =
    state.decision === 'WAIT'
      ? state.opportunityClassification === 'DEVELOPING_SETUP'
        ? 'WAIT · DEVELOPING'
        : 'WAIT · NO SETUP'
      : `${state.decision} · CONFIRMED`;

  return {
    moduleId: 'dashboard-decision',
    title: 'Trading Decision Conclusion',
    verdictTag,
    tone,
    summary:
      state.decision === 'WAIT'
        ? `Hold off on entering ${state.symbol} right now. ${state.waitDiagnosis?.primaryReason ?? state.decisionRationale}`
        : `A confirmed ${state.decision} setup is active on ${state.symbol} (${state.confluence.passedCount}/${state.confluence.totalChecks} checks passed) with structured risk geometry.`,
    detected: `${state.directionalBias} bias in a ${state.marketRegime.replace(/_/g, ' ').toLowerCase()} structure; ${state.confluence.essentialPassed}/${state.confluence.essentialTotal} essential and ${state.confluence.supportingPassed}/${state.confluence.supportingTotal} supporting checks passed.`,
    meaning:
      state.decision === 'WAIT'
        ? 'The market either lacks clear directional agreement or has not reached a confirmed entry zone yet, so entering early would expose you to unnecessary stop-outs.'
        : `Price structure, key zones, and risk-to-reward align for a ${state.decision} opportunity as long as ${state.invalidationSummary}.`,
    keyPositive:
      state.confluence.supportingChecks[0]?.detail ??
      `Market regime is clearly classified as ${state.marketRegime.replace(/_/g, ' ')}.`,
    contradiction:
      state.disagreements[0]?.explanation ??
      (state.marketRegime === 'RANGING' || state.marketRegime === 'TRANSITIONAL'
        ? `Structure is ${state.marketRegime.toLowerCase().replace(/_/g, ' ')} without clean directional expansion.`
        : !state.newsRisk.hasStructuredCalendar
          ? 'Structured economic calendar is unverified (RSS headlines only).'
          : 'No material contradiction detected across active modules.'),
    keyRisk: state.disagreements[0]?.explanation ?? state.mainRisk,
    nextAction:
      state.decision === 'WAIT'
        ? state.nextMoveToWatch
        : `Review stop loss ($${fmt(state.activeScenario?.stopLoss, dp)}) and target ($${fmt(state.activeScenario?.tp1, dp)}) in Risk Desk before placing a manual order.`,
    finalDecision: state.decision,
    confidence: !state.isDataReliable
      ? 'INSUFFICIENT_DATA'
      : state.priceStatus === 'STALE'
        ? 'LOW'
        : state.decision !== 'WAIT' &&
            state.confluence.tier === 'STRONG' &&
            state.marketRegime !== 'RANGING' &&
            state.marketRegime !== 'TRANSITIONAL' &&
            state.newsRisk.hasStructuredCalendar &&
            state.priceStatus === 'FRESH'
          ? 'HIGH'
          : 'MODERATE',
    confidenceReason:
      state.decision === 'WAIT'
        ? `${state.dataStatusLabel} · Locked to WAIT (${state.confluence.passedCount}/${state.confluence.totalChecks} checks); confidence capped below HIGH.`
        : `${state.dataStatusLabel} · ${state.freshnessLabel} · ${state.confluence.passedCount}/${state.confluence.totalChecks} confluence checks.`,
    dataStatusNote:
      !state.isDataReliable || state.priceStatus === 'STALE'
        ? `${state.freshnessLabel}: refresh verified candles before trading.`
        : null,
  };
}

export function buildDashboardKeyLevelsConclusion(
  state: AuthoritativeDashboardState
): ModuleConclusion {
  const dp = state.decimalPlaces;
  const sup = state.keyLevels.nearestSupport;
  const res = state.keyLevels.nearestResistance;
  const hasSup = sup.price !== null;
  const hasRes = res.price !== null;

  const supDistPct = sup.distancePct !== null ? Math.abs(sup.distancePct) : null;
  const resDistPct = res.distancePct !== null ? Math.abs(res.distancePct) : null;
  const closeToSup = supDistPct !== null && supDistPct <= 0.35;
  const closeToRes = resDistPct !== null && resDistPct <= 0.35;

  const verdictTag = state.keyLevels.isOverheadDiscovery
    ? 'PRICE DISCOVERY'
    : closeToSup
      ? 'AT SUPPORT'
      : closeToRes
        ? 'AT RESISTANCE'
        : hasSup && hasRes
          ? 'MID-RANGE'
          : 'PARTIAL LEVELS';

  return {
    moduleId: 'dashboard-levels',
    title: 'Key Levels Interpretation',
    verdictTag,
    tone: closeToSup ? 'positive' : closeToRes ? 'negative' : 'info',
    summary: state.keyLevels.isOverheadDiscovery
      ? `${state.symbol} is trading above all recent historical swing highs, with nearest verified support at $${fmt(sup.price, dp)}.`
      : closeToSup
        ? `Price is testing nearby support around $${fmt(sup.price, dp)} (${supDistPct?.toFixed(2)}% away) — watch for a clean bounce or breakdown.`
        : closeToRes
          ? `Price is pressing into nearby resistance around $${fmt(res.price, dp)} (${resDistPct?.toFixed(2)}% away) — watch for rejection or a decisive breakout.`
          : hasSup && hasRes
            ? `Price is currently between support ($${fmt(sup.price, dp)}) and resistance ($${fmt(res.price, dp)}), so mid-range entries have poorer reward-to-risk.`
            : 'Key structural boundaries are only partially visible within the loaded candle window.',
    detected: `Nearest support: ${hasSup ? `$${fmt(sup.price, dp)} (${sup.timeframe})` : 'none in window'}; Nearest resistance: ${hasRes ? `$${fmt(res.price, dp)} (${res.timeframe})` : state.keyLevels.isOverheadDiscovery ? 'none above (price discovery)' : 'none in window'}.`,
    meaning:
      closeToSup || closeToRes
        ? 'Price is at a decision area where buyers and sellers historically react. Waiting for candle confirmation here gives tighter stops and clearer invalidation.'
        : 'Buying or selling in the middle of a range forces wider stops and reduces profit potential compared to waiting for price to reach support or resistance.',
    keyPositive: hasSup || hasRes
      ? `${state.keyLevels.sourceTimeframe} levels are backed by verified swing pivots plus ${state.keyLevels.manualLevelCount} manual level(s).`
      : 'No fake or synthetic price levels were invented outside verified candles.',
    contradiction: state.keyLevels.isOverheadDiscovery
      ? 'No historical ceiling resistance exists above spot inside the loaded lookback window.'
      : closeToSup && state.directionalBias === 'BEARISH'
        ? 'Nearby lower support sits directly below spot and may obstruct short follow-through.'
        : closeToRes && state.directionalBias === 'BULLISH'
          ? 'Nearby overhead resistance sits directly above spot and may obstruct long follow-through.'
          : 'Horizontal levels alone do not generate a trade without higher-timeframe bias and closed-candle trigger.',
    keyRisk: state.keyLevels.isOverheadDiscovery
      ? 'With no historical resistance overhead, chasing rallies risks buying right before a sharp pullback.'
      : 'Sudden spikes around key levels can trigger false breakouts before candle close.',
    nextAction: closeToSup
      ? `Set an alert at $${fmt(sup.price, dp)} and watch for bullish rejection or a clean break below.`
      : closeToRes
        ? `Set an alert at $${fmt(res.price, dp)} and watch for bearish rejection or a confirmed close above.`
        : 'Arm alerts on the nearest support and resistance levels instead of entering mid-range.',
    finalDecision: state.decision,
    confidence: hasSup && hasRes ? 'HIGH' : hasSup || hasRes ? 'MODERATE' : 'LOW',
    confidenceReason: `Derived from verified ${state.keyLevels.sourceTimeframe} swing zones (+${state.keyLevels.minorZoneCount} minor zones).`,
  };
}

export function buildInteractiveChartConclusion(input: {
  symbol: string;
  timeframe: TimeframeCode;
  candles: ReadonlyArray<CandleStick>;
  ema20: number | null;
  ema50: number | null;
  nearestSupport: number | null;
  nearestResistance: number | null;
  decimalPlaces: number;
  isPlanRestricted: boolean;
  provider: string;
}): ModuleConclusion {
  const {
    symbol,
    timeframe,
    candles,
    ema20,
    ema50,
    nearestSupport,
    nearestResistance,
    decimalPlaces: dp,
    isPlanRestricted,
    provider,
  } = input;

  if (isPlanRestricted || candles.length === 0) {
    return {
      moduleId: 'interactive-chart',
      title: 'Price Chart Conclusion',
      verdictTag: isPlanRestricted ? 'PLAN RESTRICTED' : 'NO CANDLES',
      tone: 'caution',
      summary: isPlanRestricted
        ? `${symbol} is restricted on the active market data plan, so no live candles can be charted.`
        : `No verified ${timeframe} candles are currently loaded for ${symbol}.`,
      detected: `${candles.length} candles available on ${timeframe} via ${provider}.`,
      meaning: 'Without verified price bars, trend direction, moving averages, and chart levels cannot be trusted.',
      keyPositive: 'The chart refuses to draw synthetic or guessed price bars.',
      contradiction: 'Candle history for this chart timeframe is empty or plan-restricted.',
      keyRisk: 'Making trading decisions without verified candle history risks acting on outdated prices.',
      nextAction: isPlanRestricted
        ? 'Switch back to XAU/USD to analyze live verified gold candles.'
        : 'Click Refresh on the chart toolbar or choose a cached timeframe (such as H4 or D1).',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: '0 verified candles available for the selected symbol and timeframe.',
      dataStatusNote: 'Chart data unavailable.',
    };
  }

  const last = candles[candles.length - 1];
  const prev = candles.length > 1 ? candles[candles.length - 2] : last;
  const price = last.close;
  const barMovePct = prev.close > 0 ? ((price - prev.close) / prev.close) * 100 : 0;
  const aboveEma20 = ema20 !== null && price > ema20;
  const aboveEma50 = ema50 !== null && price > ema50;
  const bullishTrend = aboveEma20 && aboveEma50 && (ema20 ?? 0) >= (ema50 ?? 0);
  const bearishTrend =
    ema20 !== null && ema50 !== null && price < ema20 && price < ema50 && ema20 <= ema50;

  const verdictTag = bullishTrend
    ? 'UPWARD MOMENTUM'
    : bearishTrend
      ? 'DOWNWARD MOMENTUM'
      : 'MIXED / CONSOLIDATING';
  const tone: ConclusionTone = bullishTrend
    ? 'positive'
    : bearishTrend
      ? 'negative'
      : 'caution';

  return {
    moduleId: 'interactive-chart',
    title: `${symbol} ${timeframe} Chart Interpretation`,
    verdictTag,
    tone,
    summary: bullishTrend
      ? `${symbol} on ${timeframe} is trading above both EMA20 and EMA50 at $${fmt(price, dp)}, indicating buyers currently hold short-term control.`
      : bearishTrend
        ? `${symbol} on ${timeframe} is trading below both EMA20 and EMA50 at $${fmt(price, dp)}, indicating sellers currently hold control.`
        : `${symbol} on ${timeframe} is hovering around its moving averages at $${fmt(price, dp)}, pointing to choppy or transitional price action.`,
    detected: `${candles.length} verified ${timeframe} bars (${provider}); latest close $${fmt(price, dp)} (${barMovePct >= 0 ? '+' : ''}${barMovePct.toFixed(2)}% vs prior bar); EMA20 $${fmt(ema20, dp)}, EMA50 $${fmt(ema50, dp)}.`,
    meaning: bullishTrend
      ? 'Pullbacks toward EMA20 or nearby support are generally healthier places to watch for long setups than chasing extended green candles.'
      : bearishTrend
        ? 'Rallies back toward EMA20 or nearby resistance typically offer cleaner short evaluation zones than chasing extended red candles.'
        : 'When price chops through EMA20 and EMA50, trend-following entries have lower reliability until price breaks decisively out of the range.',
    keyPositive:
      nearestSupport !== null || nearestResistance !== null
        ? `Clear chart boundaries are visible (Support $${fmt(nearestSupport, dp)} · Resistance $${fmt(nearestResistance, dp)}).`
        : `${candles.length} verified candles are plotted cleanly for inspection.`,
    contradiction:
      !bullishTrend && !bearishTrend
        ? `Price sits mixed around moving averages on ${timeframe}, lacking clean trend separation.`
        : candles.length < 50
          ? `Only ${candles.length} ${timeframe} bars loaded; EMA50 is still warming up.`
          : `Single-timeframe (${timeframe}) momentum still requires H4 bias and M15 closed-bar confirmation.`,
    keyRisk:
      candles.length < 50
        ? `Only ${candles.length} bars are loaded on ${timeframe}, so EMA50 and wider swing zones are still warming up.`
        : 'Single-timeframe chart momentum can still conflict with higher-timeframe structure (H4/D1).',
    nextAction:
      'Toggle Structure and Liquidity overlays to inspect swing breaks, then confirm alignment with H4 and H1 before planning an entry.',
    finalDecision: 'WAIT',
    confidence:
      candles.length >= 60 && (bullishTrend || bearishTrend)
        ? 'HIGH'
        : candles.length >= 25
          ? 'MODERATE'
          : 'LOW',
    confidenceReason: `Based on ${candles.length} verified ${timeframe} bars from ${provider}.`,
    dataStatusNote: candles.length < 50 ? `Limited history (${candles.length} bars) on ${timeframe}.` : null,
  };
}

// ============================================================================
// 2. MARKETS & MARKET OVERVIEW CONCLUSIONS
// ============================================================================

export function buildMarketsOverviewConclusion(input: {
  instruments: ReadonlyArray<Instrument>;
  availability: Record<string, VerifiedInstrumentRecord>;
  xauState: AuthoritativeDashboardState | null;
}): ModuleConclusion {
  const { instruments, availability, xauState } = input;
  if (instruments.length === 0 && !xauState) {
    return {
      moduleId: 'markets-overview',
      title: 'Market Overview Conclusion',
      verdictTag: 'INSUFFICIENT DATA',
      tone: 'caution',
      summary: 'No verified market quotes or XAU/USD candles are loaded yet, so broad market direction cannot be determined.',
      detected: '0 instruments and no verified XAU/USD snapshot available.',
      meaning: 'Without live or cached market data, trend and cross-asset comparisons are unavailable.',
      keyPositive: 'The system explicitly discloses missing data instead of guessing market direction.',
      contradiction: 'Watchlist feeds and XAU/USD snapshot are both missing or unloaded.',
      keyRisk: 'Making directional assumptions without verified feeds risks trading blindly.',
      nextAction: 'Refresh the market feed or run the Dual Diagnostic Probe to verify Twelve Data connectivity.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: '0 verified instruments and no authoritative XAU/USD state loaded.',
      dataStatusNote: 'Market overview feed currently empty.',
    };
  }
  const xau = instruments.find((i) => i.symbol === 'XAU/USD');
  const liveCount = instruments.filter((i) => {
    const a = availability[i.symbol.toUpperCase()];
    return !(
      a?.status === 'FORBIDDEN_PLAN_RESTRICTION' ||
      a?.status === 'FORBIDDEN_OTHER' ||
      a?.status === 'SYMBOL_ERROR'
    );
  }).length;
  const restrictedCount = instruments.length - liveCount;

  const regime = xauState?.marketRegime ?? 'INSUFFICIENT_DATA';
  const bias = xauState?.directionalBias ?? (xau && xau.changePercent24h > 0.25 ? 'BULLISH' : xau && xau.changePercent24h < -0.25 ? 'BEARISH' : 'NEUTRAL');

  const movementLabel =
    regime === 'BULLISH' || bias === 'BULLISH'
      ? 'TRENDING UPWARD'
      : regime === 'BEARISH' || bias === 'BEARISH'
        ? 'TRENDING DOWNWARD'
        : 'MOVING SIDEWAYS';
  const tone: ConclusionTone =
    movementLabel === 'TRENDING UPWARD'
      ? 'positive'
      : movementLabel === 'TRENDING DOWNWARD'
        ? 'negative'
        : 'caution';

  return {
    moduleId: 'markets-overview',
    title: 'Market Overview Conclusion',
    verdictTag: movementLabel,
    tone,
    summary: `Gold (XAU/USD) is currently ${movementLabel.toLowerCase()} around $${fmt(xauState?.price ?? xau?.currentPrice, 2)}, with ${liveCount} of ${instruments.length} tracked benchmarks active on your current data plan.`,
    detected: `XAU/USD regime: ${regime.replace(/_/g, ' ')}; 24h move: ${xau ? `${xau.changePercent24h >= 0 ? '+' : ''}${xau.changePercent24h.toFixed(2)}%` : 'unavailable'}; ${liveCount} live/available symbols and ${restrictedCount} plan-restricted symbols.`,
    meaning:
      movementLabel === 'TRENDING UPWARD'
        ? 'Upward structure favours looking for buying opportunities on controlled pullbacks rather than fighting the trend.'
        : movementLabel === 'TRENDING DOWNWARD'
          ? 'Downward structure favours watching for selling setups on failed rallies rather than trying to catch a falling knife.'
          : 'Sideways movement means breakouts often fail; patience around the edges of the range is safer than trading the middle.',
    keyPositive: `Primary XAU/USD benchmark is tracked across verified market feeds (${xauState?.providerLabel ?? 'REST feeds'}).`,
    contradiction:
      restrictedCount > 0
        ? `${restrictedCount} secondary macro benchmark(s) are unavailable on this API tier.`
        : movementLabel === 'MOVING SIDEWAYS'
          ? 'Market regime is sideways/mixed without confirmed directional breakout.'
          : 'Watchlist movement gives macro context only, not lower-timeframe trade confirmation.',
    keyRisk:
      restrictedCount > 0
        ? `${restrictedCount} secondary reference symbol(s) are restricted by the free API plan and show no live quote.`
        : 'Cross-asset correlation shifts (such as USD or bond yields) can rapidly reverse gold intraday.',
    nextAction:
      'Focus execution research on XAU/USD and use the Dual Diagnostic Probe only if you notice stale timestamps.',
    finalDecision: 'WAIT',
    confidence: xauState?.isDataReliable && movementLabel !== 'MOVING SIDEWAYS' ? 'HIGH' : 'MODERATE',
    confidenceReason: xauState?.isDataReliable
      ? `Verified XAU/USD candles loaded (${xauState.freshnessLabel}).`
      : 'Using watchlist snapshot while full multi-timeframe candles finish syncing.',
  };
}

export function buildWatchlistTableInsight(
  filtered: ReadonlyArray<Instrument>,
  availability: Record<string, VerifiedInstrumentRecord>
): InlineInsight {
  if (filtered.length === 0) {
    return {
      id: 'watchlist-table',
      label: 'Watchlist Table Takeaway',
      verdictTag: 'NO MATCHES',
      tone: 'neutral',
      takeaway: 'No instruments match your current search or category filter. Clear the filter to inspect XAU/USD and cross-market benchmarks.',
    };
  }
  const available = filtered.filter((inst) => {
    const a = availability[inst.symbol.toUpperCase()];
    return !(
      a?.status === 'FORBIDDEN_PLAN_RESTRICTION' ||
      a?.status === 'FORBIDDEN_OTHER' ||
      a?.status === 'SYMBOL_ERROR'
    );
  });
  const gainers = available.filter((i) => i.changePercent24h > 0).length;
  const losers = available.filter((i) => i.changePercent24h < 0).length;
  const topMover = [...available].sort(
    (a, b) => Math.abs(b.changePercent24h) - Math.abs(a.changePercent24h)
  )[0];

  return {
    id: 'watchlist-table',
    label: 'Watchlist Table Takeaway',
    verdictTag: gainers > losers ? 'BROADLY POSITIVE' : losers > gainers ? 'BROADLY NEGATIVE' : 'MIXED',
    tone: gainers > losers ? 'positive' : losers > gainers ? 'negative' : 'info',
    takeaway: `${available.length} of ${filtered.length} visible symbols have active quotes (${gainers} up, ${losers} down).${topMover ? ` Largest mover: ${topMover.symbol} (${topMover.changePercent24h >= 0 ? '+' : ''}${topMover.changePercent24h.toFixed(2)}%).` : ''}`,
    detail:
      filtered.length - available.length > 0
        ? `${filtered.length - available.length} symbol(s) require a higher Twelve Data tier and are kept read-only so no fake quotes are displayed.`
        : 'Click Chart on any active row to inspect its full technical analysis.',
  };
}

// ============================================================================
// 3. ANALYTICS DEEP TECHNICAL MODULES (Structure, S&R, Liquidity, AMD, MTF, EMA, Setup, Audit, ATR, Patterns)
// ============================================================================

export function buildMarketStructureConclusion(
  ms: MarketStructureAnalysis | undefined,
  dp = 2
): ModuleConclusion {
  if (!ms || ms.regime === 'INSUFFICIENT_DATA') {
    return {
      moduleId: 'market-structure',
      title: 'Market Structure Conclusion',
      verdictTag: 'INSUFFICIENT DATA',
      tone: 'neutral',
      summary: 'Not enough closed candles are available to confirm whether gold is forming higher highs or lower lows.',
      detected: `${ms?.confirmedCandleCount ?? 0} closed candles evaluated.`,
      meaning: 'Without confirmed swing highs and lows, directional bias cannot be verified reliably.',
      keyPositive: 'Avoids guessing trend direction from too few candles.',
      contradiction: `Only ${ms?.confirmedCandleCount ?? 0} closed candles available; swing sequence is incomplete.`,
      keyRisk: 'Trading without confirmed structure turns setups into coin flips.',
      nextAction: 'Load additional historical candles on H4 or D1 before evaluating directional setups.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'Minimum confirmed swing count has not been met.',
    };
  }

  const supportsBuy = ms.regime === 'BULLISH';
  const supportsSell = ms.regime === 'BEARISH';
  const changing = ms.regime === 'TRANSITIONAL' || ms.latestEvent?.type.startsWith('CHOCH');
  const tone: ConclusionTone = supportsBuy ? 'positive' : supportsSell ? 'negative' : 'caution';
  const verdictTag = changing
    ? 'STRUCTURE SHIFTING'
    : supportsBuy
      ? 'SUPPORTS BUY'
      : supportsSell
        ? 'SUPPORTS SELL'
        : 'SIDEWAYS RANGE';

  return {
    moduleId: 'market-structure',
    title: 'Market Structure Conclusion',
    verdictTag,
    tone,
    summary: supportsBuy
      ? `${ms.symbol} (${ms.timeframe}) is in a confirmed uptrend, which supports BUY opportunities on pullbacks rather than countertrend shorts.`
      : supportsSell
        ? `${ms.symbol} (${ms.timeframe}) is in a confirmed downtrend, which supports SELL opportunities on rallies rather than early dip-buying.`
        : changing
          ? `${ms.symbol} (${ms.timeframe}) structure is shifting (${ms.latestEvent?.type.replace(/_/g, ' ') ?? 'transitional'}), signalling caution until a new trend establishes.`
          : `${ms.symbol} (${ms.timeframe}) is moving sideways without a clean directional trend.`,
    detected: `Regime: ${ms.regime} (${ms.summaryLabel}) across ${ms.confirmedCandleCount} closed ${ms.timeframe} bars.${ms.latestEvent ? ` Latest break: ${ms.latestEvent.type.replace(/_/g, ' ')} at $${fmt(ms.latestEvent.brokenPrice, dp)}.` : ''}`,
    meaning: supportsBuy
      ? `Buyers remain in control while price holds above the protected swing low ($${fmt(ms.protectedLow?.price, dp)}).`
      : supportsSell
        ? `Sellers remain in control while price stays below the protected swing high ($${fmt(ms.protectedHigh?.price, dp)}).`
        : 'Neither buyers nor sellers have sustained control, so breakout follow-through is less dependable.',
    keyPositive: ms.latestEvent
      ? `Clear closed-candle break recorded: ${ms.latestEvent.explanation}`
      : `${ms.swings.length} confirmed non-repainting swing pivots mapped cleanly.`,
    contradiction:
      !supportsBuy && !supportsSell
        ? `Market structure is ${ms.regime.toLowerCase()} with no established BOS trend sequence.`
        : 'Higher-timeframe structure bias alone still requires H1 zone clearance and M15 closed-bar entry confirmation.',
    keyRisk: ms.limitations[0] ?? (changing
      ? 'Early structure shifts frequently whip back into the prior range before confirming.'
      : `A closed candle beyond $${fmt(supportsBuy ? ms.protectedLow?.price : ms.protectedHigh?.price, dp)} would invalidate the current trend.`),
    nextAction: supportsBuy
      ? 'Look for bullish setups near support or pullback zones and avoid shorting into trend strength.'
      : supportsSell
        ? 'Look for bearish setups near resistance or rally zones and avoid catching lows prematurely.'
        : 'Wait for a confirmed closed-candle break of the range boundary before committing to a direction.',
    finalDecision: 'WAIT',
    confidence:
      (supportsBuy || supportsSell) && !changing && ms.confirmedCandleCount >= 40 && ms.swings.length >= 4
        ? 'HIGH'
        : 'MODERATE',
    confidenceReason: `Evaluated ${ms.confirmedCandleCount} closed ${ms.timeframe} candles with ${ms.swings.length} confirmed swing pivots.`,
  };
}

export function buildSupportResistanceConclusion(
  sr: SupportResistanceAnalysis | undefined,
  dp = 2
): ModuleConclusion {
  if (!sr || sr.referencePrice === null) {
    return {
      moduleId: 'support-resistance',
      title: 'Support & Resistance Conclusion',
      verdictTag: 'UNAVAILABLE',
      tone: 'neutral',
      summary: 'Verified support and resistance zones cannot be computed until enough closed candles load.',
      detected: `${sr?.confirmedCandleCount ?? 0} closed candles available.`,
      meaning: 'Key reaction levels are unknown right now.',
      keyPositive: 'No unverified price zones were fabricated.',
      contradiction: 'Candle history is missing, leaving key horizontal barriers unmapped.',
      keyRisk: 'Entering without clear support or resistance leaves no logical stop-loss anchor.',
      nextAction: 'Refresh candles and review once swing clusters populate.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'Reference price or candle history is missing.',
    };
  }

  const sup = sr.nearestSupport;
  const res = sr.nearestResistance;
  const retestingZone = sr.autoZones.find((z) => z.status === 'RETESTING');
  const verdictTag = retestingZone
    ? `RETESTING ${retestingZone.currentType}`
    : sr.overheadDiscoveryEmpty
      ? 'OVERHEAD DISCOVERY'
      : 'ZONES MAPPED';

  return {
    moduleId: 'support-resistance',
    title: 'Support & Resistance Conclusion',
    verdictTag,
    tone: retestingZone
      ? retestingZone.currentType === 'SUPPORT'
        ? 'positive'
        : 'negative'
      : 'info',
    summary: retestingZone
      ? `Price is actively testing a ${retestingZone.strengthLabel.toLowerCase().replace(/_/g, ' ')} ${retestingZone.currentType.toLowerCase()} zone ($${fmt(retestingZone.zoneLow, dp)}–$${fmt(retestingZone.zoneHigh, dp)}).`
      : sr.overheadDiscoveryEmpty
        ? `Gold is above all detected resistance on ${sr.timeframe}, with nearest support standing at $${fmt(sup?.centerPrice, dp)}.`
        : `Price ($${fmt(sr.referencePrice, dp)}) sits between support near $${fmt(sup?.centerPrice, dp)} and resistance near $${fmt(res?.centerPrice, dp)}.`,
    detected: `${sr.autoZones.length} active structural zone(s) and ${sr.manualLevels.length} manual level(s) mapped on ${sr.timeframe} (ATR14: $${fmt(sr.atr14Used, dp)}).`,
    meaning: retestingZone
      ? `This zone has ${retestingZone.visitCount} prior visit(s) and ${retestingZone.rejectionCount} rejection(s); how candles close here will decide whether the level holds or breaks.`
      : 'Zones with multiple past rejections attract concentrated orders and provide clear boundaries for entries and stop losses.',
    keyPositive: sup || res
      ? `Zone thickness is strictly capped using ATR so levels stay tight and actionable rather than overly wide.`
      : 'Clean swing filtering prevents chart clutter.',
    contradiction: retestingZone
      ? 'Active zone retest can produce either a clean bounce/rejection or a breakdown; wait for candle close.'
      : 'Support and resistance zones show reaction areas rather than complete multi-timeframe entry signals.',
    keyRisk: sr.limitations[0] ?? 'Levels tested repeatedly can weaken and break cleanly on high-momentum sessions.',
    nextAction: retestingZone
      ? 'Wait for a confirmed closed-candle rejection or clean break through the zone before acting.'
      : 'Wait for price to approach the nearest major support or resistance zone rather than entering in open air.',
    finalDecision: 'WAIT',
    confidence: sr.autoZones.length >= 2 && sr.confirmedCandleCount >= 40 ? 'HIGH' : 'MODERATE',
    confidenceReason: `${sr.autoZones.length} bounded zones derived from ${sr.confirmedCandleCount} closed ${sr.timeframe} bars.`,
  };
}

export function buildLiquidityConclusion(
  liq: LiquidityAnalysis | undefined,
  dp = 2
): ModuleConclusion {
  if (!liq || liq.referencePrice === null) {
    return {
      moduleId: 'liquidity',
      title: 'Liquidity Analysis Conclusion',
      verdictTag: 'UNAVAILABLE',
      tone: 'neutral',
      summary: 'Liquidity pools and stop-hunt sweeps cannot be evaluated until verified candles load.',
      detected: '0 liquidity pools available.',
      meaning: 'It is not yet possible to tell whether recent highs or lows were swept.',
      keyPositive: 'No artificial liquidity events were generated.',
      contradiction: 'Verified candles are absent, so equal highs/lows and sweeps are unknown.',
      keyRisk: 'Entering without checking nearby highs/lows increases stop-hunt risk.',
      nextAction: 'Load verified H4 and H1 bars to map buy-side and sell-side liquidity.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'No reference price or closed candle history available.',
    };
  }

  const confirmed = liq.sweepEvents.filter((e) => e.classification === 'CONFIRMED_SWEEP');
  const latest = confirmed[confirmed.length - 1] ?? liq.developingCandidates[0] ?? null;
  const hasConfirmedSweep = confirmed.length > 0;
  const hasCandidate = !hasConfirmedSweep && liq.developingCandidates.length > 0;

  const verdictTag = hasConfirmedSweep
    ? latest?.side === 'SSL'
      ? 'LOW SWEPT · REVERSAL WATCH'
      : 'HIGH SWEPT · REVERSAL WATCH'
    : hasCandidate
      ? 'POTENTIAL FALSE BREAK'
      : 'NO ACTIVE SWEEP';

  return {
    moduleId: 'liquidity',
    title: 'Liquidity Analysis Conclusion',
    verdictTag,
    tone: hasConfirmedSweep ? 'info' : hasCandidate ? 'caution' : 'neutral',
    summary: hasConfirmedSweep && latest
      ? `A confirmed false breakout swept ${latest.side === 'SSL' ? 'sell-side lows' : 'buy-side highs'} near $${fmt(latest.originalLiquidityPrice, dp)} and closed back inside — an early clue of a possible ${latest.side === 'SSL' ? 'bullish' : 'bearish'} reversal.`
      : hasCandidate && latest
        ? `Price is currently poking beyond $${fmt(latest.originalLiquidityPrice, dp)}, but the candle has not confirmed a sweep reclaim yet.`
        : `No recent highs or lows have been swept cleanly. Nearest pools sit above at $${fmt(liq.nearestOverheadBsl?.price, dp)} and below at $${fmt(liq.nearestUnderlyingSsl?.price, dp)}.`,
    detected: `${liq.pools.length} liquidity pool(s) tracked (${liq.eqhPools.length} equal highs, ${liq.eqlPools.length} equal lows), ${confirmed.length} confirmed sweep(s), and ${liq.developingCandidates.length} unconfirmed candidate(s).`,
    meaning: hasConfirmedSweep
      ? 'Stop losses sitting just past a key high or low were triggered and rejected, which often fuels a move in the opposite direction once market structure confirms.'
      : 'Resting orders above swing highs and below swing lows act like magnets that price frequently visits before making a sustained move.',
    keyPositive: hasConfirmedSweep
      ? 'The sweep was verified on a closed candle rather than an unfinished intrabar wick.'
      : 'Nearby buy-side and sell-side targets are mapped clearly for take-profit and trap awareness.',
    contradiction: hasConfirmedSweep
      ? 'Liquidity sweep detected, but structural follow-through (closed BOS/retest) is not yet proven by liquidity alone.'
      : 'OTC spot gold has no centralized order book; resting pools are inferred strictly from swing pivots.',
    keyRisk:
      'A liquidity sweep alone is not a complete trade signal — without structural confirmation, price can still continue through the level.',
    nextAction: hasConfirmedSweep
      ? 'Wait for lower-timeframe structure confirmation (such as an M15 break) in the reversal direction before entering.'
      : 'Avoid placing tight stops directly at obvious equal highs or equal lows; watch how price reacts when those pools are reached.',
    finalDecision: 'WAIT',
    confidence: hasConfirmedSweep ? 'MODERATE' : liq.pools.length > 0 ? 'MODERATE' : 'LOW',
    confidenceReason: `Inferred from ${liq.confirmedCandleCount} closed ${liq.primaryTimeframe} candles (OTC gold lacks centralized order-book depth).`,
  };
}

export function buildAmdConclusion(amd: AmdAnalysis | undefined): ModuleConclusion {
  if (!amd) {
    return {
      moduleId: 'amd',
      title: 'AMD Behaviour Conclusion',
      verdictTag: 'UNAVAILABLE',
      tone: 'neutral',
      summary: 'Accumulation, Manipulation, and Distribution behaviour cannot be classified without loaded candles.',
      detected: 'No AMD state computed.',
      meaning: 'Cannot tell whether gold is ranging, faking out, or expanding.',
      keyPositive: 'Avoids mislabeling random candles as institutional patterns.',
      contradiction: 'Candle data is absent so range, sweep, or expansion state cannot be evaluated.',
      keyRisk: 'Entering during an unclear phase raises whipsaw exposure.',
      nextAction: 'Refresh market candles to classify current range vs. breakout behaviour.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'AMD engine has not received sufficient closed candles.',
    };
  }

  const labelMap: Record<AmdAnalysis['classification'], { tag: string; plain: string; tone: ConclusionTone }> = {
    ACCUMULATION: {
      tag: 'SIDEWAYS BUILD-UP',
      plain: 'Gold appears to be moving sideways in a tight range while orders build up.',
      tone: 'caution',
    },
    POTENTIAL_MANIPULATION: {
      tag: 'POSSIBLE FALSE MOVE',
      plain: 'Gold may be making a false push outside the recent range, though confirmation is still pending.',
      tone: 'caution',
    },
    CONFIRMED_MANIPULATION: {
      tag: 'MANIPULATION ONLY · NO EXPANSION YET',
      plain: 'A false move beyond the range boundary swept liquidity back inside, but confirmed directional distribution has NOT started yet.',
      tone: 'caution',
    },
    BULLISH_DISTRIBUTION: {
      tag: 'UPWARD EXPANSION',
      plain: 'Gold appears to be starting or extending a stronger upward directional move out of its prior range.',
      tone: 'positive',
    },
    BEARISH_DISTRIBUTION: {
      tag: 'DOWNWARD EXPANSION',
      plain: 'Gold appears to be starting or extending a stronger downward directional move out of its prior range.',
      tone: 'negative',
    },
    NO_CLEAR_AMD_PATTERN: {
      tag: 'NO CLEAR PATTERN',
      plain: 'Current price movement does not form a clean sideways range, false move, or breakout phase.',
      tone: 'neutral',
    },
  };

  const meta = labelMap[amd.classification];
  const isDistribution =
    amd.classification === 'BULLISH_DISTRIBUTION' || amd.classification === 'BEARISH_DISTRIBUTION';

  return {
    moduleId: 'amd',
    title: 'AMD Market Behaviour Conclusion',
    verdictTag: meta.tag,
    tone: meta.tone,
    summary: meta.plain,
    detected: `${amd.classification.replace(/_/g, ' ')} (${amd.evidenceQuality} evidence) on ${amd.timeframe}. ${amd.summary}`,
    meaning:
      amd.classification === 'ACCUMULATION'
        ? 'Sideways ranges frequently trap breakout traders on both sides until a real catalyst or sweep occurs.'
        : isDistribution
          ? 'Momentum is expanding directionally; trend-aligned pullbacks are safer than fading the move.'
          : amd.classification === 'CONFIRMED_MANIPULATION' || amd.classification === 'POTENTIAL_MANIPULATION'
            ? 'A liquidity sweep alone is NOT confirmed distribution. WAIT for closed-candle BOS and structural displacement.'
            : 'Price behaviour is mixed, so AMD neither boosts nor blocks a setup on its own.',
    keyPositive: amd.supportingEvidence[0] ?? 'Evaluated causally on closed candles without repainting.',
    contradiction:
      amd.classification === 'CONFIRMED_MANIPULATION' || amd.classification === 'POTENTIAL_MANIPULATION'
        ? 'Manipulation sweep detected without subsequent closed-candle structural distribution — follow-through remains unverified.'
        : amd.invalidatingConditions[0] ?? 'AMD is an analytical hypothesis, not a standalone execution signal.',
    keyRisk:
      amd.invalidatingConditions[0] ??
      'AMD is a contextual hypothesis, not a standalone buy or sell signal.',
    nextAction: amd.nextEventToWatch || 'Confirm AMD context alongside H4 structure and key S&R levels.',
    finalDecision: 'WAIT',
    confidence:
      amd.classification === 'NO_CLEAR_AMD_PATTERN'
        ? 'LOW'
        : isDistribution && amd.evidenceQuality === 'STRONG'
          ? 'HIGH'
          : amd.evidenceQuality === 'STRONG' || amd.evidenceQuality === 'MODERATE'
            ? 'MODERATE'
            : 'LOW',
    confidenceReason: `${amd.evidenceQuality} structural evidence across ${amd.confirmedCandleCount} closed ${amd.timeframe} bars (manic/manipulation phases capped below HIGH until structural expansion confirms).`,
  };
}

export function buildMultiTimeframeConclusion(
  mtf: MultiTimeframeAnalysis | undefined
): ModuleConclusion {
  if (!mtf || mtf.loadedTimeframeCount === 0) {
    return {
      moduleId: 'multi-timeframe',
      title: 'Multi-Timeframe Alignment Conclusion',
      verdictTag: 'UNLOADED',
      tone: 'neutral',
      summary: 'Multi-timeframe candles (H4, H1, M15) are not loaded yet, so timeframe agreement cannot be checked.',
      detected: '0 timeframes loaded.',
      meaning: 'Relying on a single timeframe increases the chance of trading directly against a larger trend.',
      keyPositive: 'Unloaded timeframes are flagged honestly instead of copying another timeframe’s bias.',
      contradiction: 'Core timeframes (H4, H1, M15) are currently unloaded.',
      keyRisk: 'Missing H4, H1, or M15 data leaves blind spots in trend direction and entry timing.',
      nextAction: 'Click Load Missing Timeframes to sync D1, H4, H1, and M15 candles.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'No multi-timeframe series loaded.',
    };
  }

  const dis = mtf.disagreementAnalysis;
  const h4 = mtf.frames.H4;
  const h1 = mtf.frames.H1;
  const m15 = mtf.frames.M15;

  const isAligned = dis?.classification === 'ALIGNED' || mtf.coverageStatus === 'FULL_STRUCTURAL_AGREEMENT';
  const isPullback = dis?.classification === 'NORMAL_PULLBACK';
  const isConflict = dis?.classification === 'GENUINE_STRUCTURAL_CONFLICT';

  const verdictTag = isAligned
    ? 'TIMEFRAMES AGREE'
    : isPullback
      ? 'HEALTHY PULLBACK'
      : isConflict
        ? 'TIMEFRAMES CONFLICT'
        : mtf.missingCoreTimeframes.length > 0
          ? 'PARTIAL DATA'
          : 'MIXED ALIGNMENT';

  return {
    moduleId: 'multi-timeframe',
    title: 'Multi-Timeframe Alignment Conclusion',
    verdictTag,
    tone: isAligned ? 'positive' : isPullback ? 'info' : isConflict ? 'negative' : 'caution',
    summary: isAligned
      ? `Loaded timeframes agree on a ${mtf.alignmentBias.toLowerCase()} direction, giving cleaner support for trend-aligned setups.`
      : isPullback
        ? `Higher and lower timeframes temporarily differ in a normal pullback — wait for M15/H1 to turn back in line with H4 before entering.`
        : isConflict
          ? `Key timeframes are pulling in opposite directions, creating high whipsaw risk until structure resolves.`
          : mtf.missingCoreTimeframes.length > 0
            ? `Only ${mtf.loadedTimeframeCount} timeframe(s) are loaded (${mtf.loadedCoreTimeframes.join(', ')}); load missing frames (${mtf.missingCoreTimeframes.join(', ')}) for full alignment clarity.`
            : `${mtf.loadedTimeframeCount}/6 timeframes loaded, showing mixed/developing structure (${dis?.label ?? 'transitional'}) rather than unified trend alignment.`,
    detected: `H4: ${h4.status === 'LOADED' ? h4.trendDirection : 'Unloaded'} · H1: ${h1.status === 'LOADED' ? h1.trendDirection : 'Unloaded'} · M15: ${m15.status === 'LOADED' ? m15.trendDirection : 'Unloaded'}.`,
    meaning: dis?.implication ?? mtf.interactionSummary,
    keyPositive: isAligned
      ? `Core timeframes (${mtf.loadedCoreTimeframes.join(', ')}) point in the same direction without major structural conflict.`
      : mtf.dominantTimeframe
        ? `${mtf.dominantTimeframe} provides the clearest directional anchor right now.`
        : 'Each timeframe is evaluated independently with zero fabricated overlap.',
    contradiction: isConflict
      ? mtf.conflictNotes[0] ?? 'Higher and lower timeframes conflict on directional structure.'
      : isPullback
        ? 'Lower timeframes are currently counter-trending in a pullback against H4 bias.'
        : mtf.missingCoreTimeframes.length > 0
          ? `Core timeframe(s) missing: ${mtf.missingCoreTimeframes.join(', ')}.`
          : 'Timeframe alignment alone still requires H1 zone clearance, R:R compliance, and news check.',
    keyRisk:
      mtf.conflictNotes[0] ??
      (mtf.missingCoreTimeframes.length > 0
        ? `Missing core timeframe(s): ${mtf.missingCoreTimeframes.join(', ')}.`
        : 'Lower timeframes can flip quickly around London/NY session opens.'),
    nextAction:
      mtf.missingCoreTimeframes.length > 0
        ? `Load ${mtf.missingCoreTimeframes.join(', ')} candles, then watch for: ${mtf.entryConfirmationNeeded}`
        : mtf.entryConfirmationNeeded,
    finalDecision: 'WAIT',
    confidence:
      mtf.missingCoreTimeframes.length === 0 && isAligned
        ? 'HIGH'
        : mtf.loadedTimeframeCount >= 2
          ? 'MODERATE'
          : 'LOW',
    confidenceReason: `${mtf.loadedTimeframeCount} timeframe(s) loaded; coverage status: ${mtf.coverageStatus.replace(/_/g, ' ')}.`,
    dataStatusNote:
      mtf.missingCoreTimeframes.length > 0
        ? `Unloaded timeframes: ${mtf.missingCoreTimeframes.join(', ')}.`
        : null,
  };
}

export function buildEmaConclusion(input: {
  indReady: PrimaryIndicatorsReadinessReport | undefined;
  currentPrice: number | null;
  directionalBias: string;
  dp?: number;
}): ModuleConclusion {
  const { indReady, currentPrice, directionalBias, dp = 2 } = input;
  if (!indReady || (indReady.ema20.value === null && indReady.ema50.value === null)) {
    return {
      moduleId: 'ema-analysis',
      title: 'EMA20 & EMA50 Conclusion',
      verdictTag: 'NOT READY',
      tone: 'neutral',
      summary: 'EMA20 and EMA50 do not have enough closed candles yet to confirm trend momentum.',
      detected: `${indReady?.completedCandlesUsed ?? 0} closed candles available.`,
      meaning: 'Moving-average trend filters are paused until enough price history loads.',
      keyPositive: 'The system refuses to score partially seeded EMAs as confirmed momentum.',
      contradiction: 'Insufficient closed candles to warm up EMA20/EMA50.',
      keyRisk: 'Momentum strength cannot be verified using EMAs yet.',
      nextAction: 'Rely on pure market structure and support/resistance or fetch deeper candle history.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'EMA20/EMA50 require at least 20 and 50 closed bars respectively.',
    };
  }

  const e20 = indReady.ema20.value;
  const e50 = indReady.ema50.value;
  const bothReady = indReady.ema20.readiness === 'READY' && indReady.ema50.readiness === 'READY';
  const bullStack = e20 !== null && e50 !== null && e20 > e50;
  const bearStack = e20 !== null && e50 !== null && e20 < e50;
  const priceAboveBoth =
    currentPrice !== null && e20 !== null && e50 !== null && currentPrice > e20 && currentPrice > e50;
  const priceBelowBoth =
    currentPrice !== null && e20 !== null && e50 !== null && currentPrice < e20 && currentPrice < e50;

  const supportsDirection =
    (bullStack && directionalBias === 'BULLISH') || (bearStack && directionalBias === 'BEARISH');

  const verdictTag = !bothReady
    ? 'WARMING UP'
    : bullStack && priceAboveBoth
      ? 'BULLISH MOMENTUM'
      : bearStack && priceBelowBoth
        ? 'BEARISH MOMENTUM'
        : supportsDirection
          ? 'TREND SUPPORTIVE'
          : 'WEAK / CONFLICTING';

  return {
    moduleId: 'ema-analysis',
    title: 'EMA20 & EMA50 Analysis Conclusion',
    verdictTag,
    tone: !bothReady
      ? 'caution'
      : bullStack && supportsDirection
        ? 'positive'
        : bearStack && supportsDirection
          ? 'negative'
          : 'caution',
    summary: !bothReady
      ? `EMA indicators on ${indReady.sourceTimeframe} are still warming up (${indReady.completedCandlesUsed} bars), so treat moving-average signals as preliminary.`
      : supportsDirection
        ? `EMA20 ($${fmt(e20, dp)}) and EMA50 ($${fmt(e50, dp)}) support the current ${directionalBias.toLowerCase()} direction with aligned trend momentum.`
        : `EMA20 ($${fmt(e20, dp)}) and EMA50 ($${fmt(e50, dp)}) show weak or conflicting momentum relative to the current ${directionalBias.toLowerCase()} bias.`,
    detected: `EMA20: $${fmt(e20, dp)} (${indReady.ema20.readiness}) · EMA50: $${fmt(e50, dp)} (${indReady.ema50.readiness}) · Spot: $${fmt(currentPrice, dp)} on ${indReady.sourceTimeframe}.`,
    meaning:
      bullStack && priceAboveBoth
        ? 'Buyers are defending the short-term trend; dips toward EMA20 often act as dynamic support.'
        : bearStack && priceBelowBoth
          ? 'Sellers control momentum; bounces into EMA20 often act as dynamic resistance.'
          : 'Price trading between or against the EMAs suggests fading momentum or a sideways pause.',
    keyPositive: bothReady
      ? `Both EMA20 and EMA50 have converged cleanly over ${indReady.completedCandlesUsed} closed candles.`
      : 'Warmup transparency prevents over-relying on early moving-average values.',
    contradiction: !bothReady
      ? indReady.emaAlignmentCaveat ?? 'EMA50 has not completed minimum warmup bars; momentum stack is unconfirmed.'
      : !supportsDirection
        ? 'Moving-average slope does not cleanly confirm directional structure.'
        : 'EMAs are lagging trend filters and cannot override key S&R or closed-bar confirmation.',
    keyRisk:
      indReady.emaAlignmentCaveat ??
      'EMAs lag sharp news reversals and can whipsaw in sideways markets.',
    nextAction: supportsDirection
      ? 'Use EMA20 as a dynamic pullback guide alongside structural support/resistance.'
      : 'Wait for price and EMA20 to realign cleanly with H4 structure before taking trend-following entries.',
    finalDecision: 'WAIT',
    confidence: bothReady && supportsDirection ? 'HIGH' : bothReady ? 'MODERATE' : 'LOW',
    confidenceReason: `EMA20 (${indReady.ema20.readiness}) and EMA50 (${indReady.ema50.readiness}) on ${indReady.completedCandlesUsed} closed ${indReady.sourceTimeframe} candles.`,
  };
}

export function buildTradeSetupConclusion(
  ts: TradeSetupEvaluation | undefined,
  dp = 2
): ModuleConclusion {
  if (!ts) {
    return {
      moduleId: 'trade-setup',
      title: 'Trade Setup Evaluation Conclusion',
      verdictTag: 'WAIT',
      tone: 'neutral',
      summary: 'Trade setup evaluation is standing by until market candles finish analyzing.',
      detected: 'No active setup evaluation.',
      meaning: 'Cannot verify BUY or SELL conditions yet.',
      keyPositive: 'No unverified trade signal is shown.',
      contradiction: 'Trade setup engine has not received sufficient closed multi-timeframe bars.',
      keyRisk: 'Acting before evaluation completes bypasses risk checks.',
      nextAction: 'Refresh candles and inspect once all 7 checks populate.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'Setup engine output unavailable.',
    };
  }

  const checks = ts.confluence.checks;
  const passed = checks.filter((c) => c.status === 'PASSED');
  const missing = checks.filter((c) => c.status !== 'PASSED');
  const verdict =
    ts.decision === 'BUY_CONDITIONAL'
      ? 'BUY'
      : ts.decision === 'SELL_CONDITIONAL'
        ? 'SELL'
        : 'WAIT';
  const scenario = ts.preferredDirection === 'BEARISH' ? ts.bearishScenario : ts.bullishScenario;
  const oppLabel = (ts.opportunityClassificationLabel ?? ts.decisionLabel).toUpperCase();
  const essPassed = ts.confluence.essentialPassed ?? 0;
  const essTotal = ts.confluence.essentialTotal ?? 0;
  const supPassed = ts.confluence.supportingPassed ?? 0;
  const supTotal = ts.confluence.supportingTotal ?? 0;

  return {
    moduleId: 'trade-setup',
    title: 'Trade Setup Evaluation Conclusion',
    verdictTag: `${verdict} · ${oppLabel}`,
    tone: verdict === 'BUY' ? 'positive' : verdict === 'SELL' ? 'negative' : 'caution',
    summary:
      verdict === 'WAIT'
        ? `Recommendation is WAIT (${passed.length}/${checks.length} checks passed). ${ts.waitDiagnosis?.primaryReason ?? ts.decisionRationale}`
        : `Recommendation is ${verdict} (${passed.length}/${checks.length} checks passed, 1:${scenario.riskRewardTp1.toFixed(2)} R:R from entry $${fmt(scenario.entryReferencePrice, dp)} to TP1).`,
    detected: `Satisfied: ${passed.map((p) => p.label).join(', ') || 'None'}. Missing/Pending: ${missing.map((m) => `${m.label} (${m.status})`).join(', ') || 'None'}.`,
    meaning:
      verdict === 'WAIT'
        ? 'Key confirmation or risk-reward conditions are not yet met, so waiting preserves capital for higher-quality entries.'
        : `All essential entry conditions align with entry $${fmt(scenario.entryReferencePrice, dp)}, stop loss at $${fmt(scenario.stopLoss, dp)}, and first target at $${fmt(scenario.tp1, dp)}.`,
    keyPositive:
      passed[0]?.detail ?? 'Disciplined filtering protects against low-quality setups.',
    contradiction:
      scenario.obstructingZoneWarning ??
      missing[0]?.detail ??
      (!ts.newsRisk.hasStructuredCalendar
        ? ts.newsRisk.calendarStatusMessage ?? 'Structured economic calendar is unavailable (RSS only).'
        : 'All essential structural, MTF, and R:R gates currently agree.'),
    keyRisk:
      missing[0]?.detail ??
      ts.riskAssessment.checks.find((r) => r.status !== 'PASS')?.detail ??
      ts.riskAssessment.mainRisk ??
      'Unexpected macro news volatility can invalidate technical zones.',
    nextAction:
      verdict === 'WAIT'
        ? ts.waitDiagnosis?.buyActivationCondition && ts.preferredDirection !== 'BEARISH'
          ? `Watch trigger: ${ts.waitDiagnosis.buyActivationCondition}`
          : ts.waitDiagnosis?.sellActivationCondition ?? 'Wait for missing confirmations before sizing an order.'
        : `Transfer this ${verdict} setup to Risk Desk to confirm lot size and stop loss before executing manually.`,
    finalDecision: verdict,
    confidence:
      verdict !== 'WAIT' &&
      ts.confluence.tier === 'STRONG' &&
      ts.newsRisk.hasStructuredCalendar &&
      !scenario.obstructingZoneWarning
        ? 'HIGH'
        : verdict === 'WAIT' && missing.length >= 2
          ? 'LOW'
          : passed.length >= 4
            ? 'MODERATE'
            : 'LOW',
    confidenceReason: `${essPassed}/${essTotal} essential checks and ${supPassed}/${supTotal} supporting checks passed${
      !ts.newsRisk.hasStructuredCalendar ? ' (capped below HIGH: structured calendar unverified)' : ''
    }.`,
    dataStatusNote: !ts.newsRisk.hasStructuredCalendar
      ? 'Event risk note: structured high-impact calendar is unavailable (RSS headlines only).'
      : null,
  };
}

export function buildCalibrationAuditConclusion(
  report: CalibrationBacktestReport | null
): ModuleConclusion {
  if (!report) {
    return {
      moduleId: 'calibration-audit',
      title: 'Calibration Audit Conclusion',
      verdictTag: 'NOT RUN YET',
      tone: 'neutral',
      summary: 'Run the Calibration Validation to compare how often the Baseline vs. Calibrated decision engine recommends WAIT on verified candles.',
      detected: 'No calibration run executed in this session.',
      meaning: 'Running this audit reveals exactly which rule blocks setups most often without guessing.',
      keyPositive: 'Uses strictly chronological replay on your verified cached candles.',
      contradiction: 'Audit replay has not run yet in this browser session.',
      keyRisk: 'Adjusting decision rules without historical audit data can introduce false signals.',
      nextAction: 'Click Run Calibration Audit to inspect WAIT rejection reasons side by side.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'Calibration audit has not been run yet.',
    };
  }

  const topReason = report.calibrated.rejectionBreakdown[0];
  const improvedSetups = report.deltaValidSetups >= 0;
  const sampleLow = report.calibrated.simulatedTrades < 30;

  return {
    moduleId: 'calibration-audit',
    title: 'Calibration Audit Conclusion',
    verdictTag: sampleLow ? 'PRELIMINARY AUDIT' : 'CALIBRATION VERIFIED',
    tone: sampleLow ? 'caution' : improvedSetups ? 'positive' : 'info',
    summary: `Across ${report.evaluatedBarRange.count} ${report.timeframe} bars, Calibrated WAIT rate is ${report.calibrated.waitPct.toFixed(1)}% (vs. ${report.baseline.waitPct.toFixed(1)}% Baseline), producing ${report.calibrated.simulatedTrades} simulated setup(s).`,
    detected: `Baseline: ${report.baseline.simulatedTrades} trades (${report.baseline.waitPct.toFixed(1)}% WAIT) · Calibrated: ${report.calibrated.simulatedTrades} trades (${report.calibrated.waitPct.toFixed(1)}% WAIT).${topReason ? ` Top WAIT cause: ${topReason.label} (${topReason.pctOfWaits.toFixed(1)}%).` : ''}`,
    meaning:
      report.calibrated.waitPct > 85
        ? 'The engine remains selective and rejects most bars, primarily when price is mid-range or awaiting entry confirmation.'
        : 'Calibration identifies more structured opportunities while preserving explicit invalidation and risk rules.',
    keyPositive: `Every WAIT decision is attributed to a specific rule rather than an opaque score.`,
    contradiction: sampleLow
      ? `Only ${report.calibrated.simulatedTrades} simulated setup(s) occurred in this span (<30 statistical minimum).`
      : 'Historical bar replay excludes spread widening during sudden breaking news.',
    keyRisk: sampleLow
      ? `Only ${report.calibrated.simulatedTrades} simulated trade(s) occurred in this window — far below the 30-trade minimum for statistical reliability.`
      : 'Short historical spans may only reflect a single market regime.',
    nextAction:
      'Use Strategy Lab with a Deep Fetch (up to 500 bars) for deeper multi-month strategy testing.',
    finalDecision: 'WAIT',
    confidence: sampleLow ? 'LOW' : 'MODERATE',
    confidenceReason: `Evaluated ${report.evaluatedBarRange.count} bars yielding ${report.calibrated.simulatedTrades} simulated setups.`,
    dataStatusNote: sampleLow ? 'Small sample size (<30 trades): treat win rate and expectancy as preliminary.' : null,
  };
}

export function buildAtrVolatilityConclusion(
  atr: RealTimeAtrReport | null,
  dp = 2
): ModuleConclusion {
  if (!atr || !Number.isFinite(atr.currentAtr) || atr.currentAtr <= 0) {
    return {
      moduleId: 'atr-volatility',
      title: 'ATR Volatility Conclusion',
      verdictTag: 'UNAVAILABLE',
      tone: 'neutral',
      summary: 'Average True Range (ATR) cannot be measured until enough closed candles are loaded.',
      detected: 'ATR(14) unavailable.',
      meaning: 'Cannot measure typical candle swing size for stop-loss sizing yet.',
      keyPositive: 'Prevents sizing stops with guessed volatility.',
      contradiction: 'Insufficient closed candles to calculate 14-period ATR volatility.',
      keyRisk: 'Using fixed tight stops during volatile gold sessions leads to premature stop-outs.',
      nextAction: 'Load candles for the selected timeframe to compute real-time ATR bands.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'Insufficient closed bars for 14-period ATR.',
    };
  }

  const highVol = atr.regime === 'EXTREME_VOLATILITY' || atr.regime === 'ELEVATED_EXPANDING';
  const lowVol = atr.regime === 'LOW_COMPRESSED';
  const regimeNice = atr.regimeLabel || atr.regime.replace(/_/g, ' ');

  return {
    moduleId: 'atr-volatility',
    title: 'ATR Volatility Conclusion',
    verdictTag: regimeNice.toUpperCase(),
    tone: highVol ? 'caution' : lowVol ? 'info' : 'positive',
    summary: highVol
      ? `Gold volatility is ${regimeNice.toLowerCase()} (ATR14 $${fmt(atr.currentAtr, dp)}), meaning price swings are wide and require wider stops with smaller lot sizes.`
      : lowVol
        ? `Gold volatility is quiet (ATR14 $${fmt(atr.currentAtr, dp)}), which often precedes a stronger breakout move.`
        : `Gold volatility is normal (ATR14 $${fmt(atr.currentAtr, dp)}), supporting standard 1.5x ATR stop placement ($${fmt(atr.currentAtr * 1.5, dp)}).`,
    detected: `ATR(14): $${fmt(atr.currentAtr, dp)} (${atr.atrPctOfPrice.toFixed(2)}% of price); Volatility regime: ${regimeNice}.`,
    meaning: highVol
      ? 'Normal-sized stops are easily hit by routine noise right now; keeping the same dollar risk means reducing your lot size.'
      : 'Typical candle range is predictable enough to place stops cleanly beyond nearby structure without excessive risk.',
    keyPositive: 'Stop-loss distance can be anchored directly to verified real-time candle ranges.',
    contradiction: highVol
      ? 'Elevated volatility widens required stop distance, cutting achievable reward-to-risk.'
      : 'ATR measures range size amplitude only, not price direction.',
    keyRisk: highVol
      ? 'Wide candle swings increase slippage and gap risk around news releases.'
      : lowVol
        ? 'Tight ranges produce frequent false starts before real expansion begins.'
        : 'Volatility can jump sharply during London/NY overlaps or USD data releases.',
    nextAction: `Use Risk Desk's 1.5x ATR stop helper (~$${fmt(atr.currentAtr * 1.5, dp)}) so your lot size automatically adapts to current volatility.`,
    finalDecision: 'WAIT',
    confidence: 'HIGH',
    confidenceReason: `Calculated directly from verified ${atr.timeframe} closed candles.`,
  };
}

export function buildPatternsAndClustersConclusion(input: {
  symbol: string;
  timeframe: TimeframeCode;
  patterns: ReadonlyArray<PriceActionPattern>;
  srLevels: ReadonlyArray<SupportResistanceLevel>;
  dp: number;
}): ModuleConclusion {
  const { symbol, timeframe, patterns, srLevels, dp } = input;
  const bullPats = patterns.filter((p) => p.bias === 'BULLISH').length;
  const bearPats = patterns.filter((p) => p.bias === 'BEARISH').length;

  return {
    moduleId: 'patterns-clusters',
    title: 'Patterns & S&R Clusters Conclusion',
    verdictTag:
      patterns.length === 0
        ? 'NO ACTIVE PATTERNS'
        : bullPats > bearPats
          ? 'BULLISH CANDLES'
          : bearPats > bullPats
            ? 'BEARISH CANDLES'
            : 'MIXED SIGNALS',
    tone: bullPats > bearPats ? 'positive' : bearPats > bullPats ? 'negative' : 'info',
    summary:
      patterns.length === 0
        ? `No strong reversal or continuation candlestick patterns formed on the latest ${symbol} ${timeframe} bars, while ${srLevels.length} S&R cluster(s) remain mapped.`
        : `${patterns.length} price-action pattern(s) detected on ${symbol} ${timeframe} (${bullPats} bullish, ${bearPats} bearish) alongside ${srLevels.length} S&R cluster(s).`,
    detected: `${patterns.map((p) => `${p.name} @ $${fmt(p.priceLevel, dp)}`).slice(0, 3).join(' · ') || 'No high-threshold candle patterns'}.`,
    meaning:
      patterns.length > 0
        ? 'Candlestick patterns carry weight only when they form directly at a meaningful support or resistance cluster in line with higher-timeframe structure.'
        : 'Absence of a candle trigger means price has not yet shown clear rejection or momentum confirmation on this timeframe.',
    keyPositive: `${srLevels.length} pivot-touch S&R cluster(s) give concrete reference prices for alerting.`,
    contradiction:
      patterns.length === 0
        ? 'No decisive reversal/rejection candlestick pattern closed on the latest bar.'
        : bullPats > 0 && bearPats > 0
          ? 'Mixed bullish and bearish candle patterns detected simultaneously.'
          : 'Single candlestick patterns remain non-executable unless aligned with H4 structure and H1 S&R clearance.',
    keyRisk: 'Isolated candlestick patterns in the middle of a range fail frequently if traded without structural confluence.',
    nextAction:
      patterns.length > 0
        ? 'Check whether the detected pattern sits right at a mapped S&R cluster and agrees with H4 bias before considering a trade.'
        : 'Wait for a fresh closed-candle reaction at one of the listed S&R clusters.',
    finalDecision: 'WAIT',
    confidence: patterns.length > 0 && srLevels.length > 0 ? 'MODERATE' : 'LOW',
    confidenceReason: `Scanned latest closed ${timeframe} candles against ${srLevels.length} dynamic S&R clusters.`,
  };
}

export function buildHeatmapInsight(
  instruments: ReadonlyArray<Instrument>
): InlineInsight {
  if (instruments.length === 0) {
    return {
      id: 'heatmap-insight',
      label: 'Performance Heatmap Takeaway',
      verdictTag: 'NO DATA',
      tone: 'neutral',
      takeaway: 'No tracked assets loaded to compare cross-market performance.',
    };
  }
  const pos = instruments.filter((i) => i.changePercent24h > 0).length;
  const neg = instruments.filter((i) => i.changePercent24h < 0).length;
  const xau = instruments.find((i) => i.symbol === 'XAU/USD');
  return {
    id: 'heatmap-insight',
    label: 'Performance Heatmap Takeaway',
    verdictTag: pos > neg ? 'RISK-ON / GREEN' : neg > pos ? 'DEFENSIVE / RED' : 'SPLIT TAPE',
    tone: pos > neg ? 'positive' : neg > pos ? 'negative' : 'info',
    takeaway: `${pos} tracked assets are positive and ${neg} are negative over 24h.${xau ? ` XAU/USD is ${xau.changePercent24h >= 0 ? 'up' : 'down'} ${Math.abs(xau.changePercent24h).toFixed(2)}%.` : ''}`,
    detail: 'Use the heatmap as broader context only — gold trading entries should still follow verified XAU/USD structure and levels.',
  };
}

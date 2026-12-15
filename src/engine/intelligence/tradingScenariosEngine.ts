import type {
  CandleStick,
  EconomicNews,
  MarketBias,
  MarketCategory,
  RiskSettings,
  TimeframeCode,
  TradeRecord,
} from '../../types/argon';
import {
  calculateOpenTradesExposure,
  calculateVerifiedPositionSize,
  formatRawPrice,
  getDefaultBrokerSpec,
} from '../calculations';
import { formatZambiaCat } from '../../utils/timezone';
import type {
  AmdAnalysis,
  BreakoutRetestAnalysis,
  BreakoutRetestClassification,
  BrokerSpecificationProfile,
  DirectionalSetupScenario,
  LiquidityAnalysis,
  MarketStructureAnalysis,
  MtfSingleFrameSummary,
  MultiTimeframeAnalysis,
  Part6DirectionalScenario,
  Part6EconomicNewsFilter,
  Part6FinalConclusion,
  Part6ScenarioComparisonRow,
  Part6TradingScenariosReport,
  Part6WaitConditionItem,
  Part6WaitScenario,
  ScenarioAmdLiquidityDetail,
  ScenarioEvaluationCriterion,
  ScenarioLifecycleStatus,
  ScenarioPositionCalculation,
  SupportResistanceAnalysis,
  TradeSetupEvaluation,
} from './types';

export interface BuildPart6ScenariosInput {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly currentPrice: number;
  readonly decimalPlaces: number;
  readonly category: MarketCategory;
  readonly dataReliable: boolean;
  readonly dataFreshnessLabel: string;
  readonly operationalLabel?: string;
  readonly atrH4: number;
  readonly atrM15?: number;
  readonly ema20: number;
  readonly ema50: number;
  readonly marketStructure: MarketStructureAnalysis;
  readonly supportResistance: SupportResistanceAnalysis;
  readonly liquidity: LiquidityAnalysis;
  readonly amd: AmdAnalysis;
  readonly multiTimeframe: MultiTimeframeAnalysis;
  readonly tradeSetup: TradeSetupEvaluation;
  readonly d1Candles?: ReadonlyArray<CandleStick>;
  readonly h4Candles?: ReadonlyArray<CandleStick>;
  readonly h1Candles?: ReadonlyArray<CandleStick>;
  readonly m15Candles?: ReadonlyArray<CandleStick>;
  readonly riskSettings?: RiskSettings;
  readonly brokerSpec?: BrokerSpecificationProfile | null;
  readonly openTrades?: ReadonlyArray<
    Pick<TradeRecord, 'symbol' | 'entryPrice' | 'stopLoss' | 'lotSize' | 'status'>
  >;
  readonly newsItems?: ReadonlyArray<EconomicNews>;
}

const IMMINENT_NEWS_REGEX = /\b(today|now|imminent|in \d+ min|minutes?|breaking|flash|emergency|surprise|halts?|missile|war|shock)\b/i;

function closedBarsOf(candles: ReadonlyArray<CandleStick> | undefined): CandleStick[] {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  return candles.filter(
    (c) =>
      c &&
      c.isComplete !== false &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close)
  );
}

function toUtcString(c: CandleStick | null | undefined): string | null {
  if (!c) return null;
  if (c.datetimeUtc && c.datetimeUtc.trim().length > 0) return c.datetimeUtc;
  if (Number.isFinite(c.timestamp) && c.timestamp > 0) {
    return new Date(c.timestamp).toISOString().replace('T', ' ').slice(0, 19);
  }
  return null;
}

function describeFrame(
  tfLabel: string,
  frame: MtfSingleFrameSummary | undefined
): string {
  if (!frame || frame.status !== 'LOADED') {
    return `${tfLabel}: UNLOADED (not retrieved)`;
  }
  const dir = frame.trendDirection;
  const reg = frame.regime.replace(/_/g, ' ');
  const bos = frame.bosChochSummary ? ` · ${frame.bosChochSummary}` : '';
  return `${tfLabel}: ${dir} (${reg}${bos})`;
}

/**
 * Dedicated Breakout & Retest Detection Engine (Part 6 §5).
 * Strictly evaluates COMPLETED candles relative to real structural/S&R boundaries
 * and Liquidity Engine sweep events — never treats a single wick pierce or forming bar as a breakout.
 */
export function detectDirectionalBreakoutAndRetest(params: {
  direction: 'BUY' | 'SELL';
  decimalPlaces: number;
  currentPrice: number;
  atr: number;
  timeframe: TimeframeCode;
  marketStructure: MarketStructureAnalysis;
  supportResistance: SupportResistanceAnalysis;
  liquidity: LiquidityAnalysis;
  m15Candles?: ReadonlyArray<CandleStick>;
  h1Candles?: ReadonlyArray<CandleStick>;
  h4Candles?: ReadonlyArray<CandleStick>;
}): BreakoutRetestAnalysis {
  const {
    direction,
    decimalPlaces: dp,
    atr,
    timeframe,
    marketStructure,
    supportResistance,
    liquidity,
    m15Candles,
    h1Candles,
    h4Candles,
  } = params;

  const isBuy = direction === 'BUY';
  const safeAtr = Math.max(atr, params.currentPrice * 0.0018, 0.5);

  const m15Closed = closedBarsOf(m15Candles);
  const h1Closed = closedBarsOf(h1Candles);
  const h4Closed = closedBarsOf(h4Candles);

  const evalBars =
    m15Closed.length >= 6
      ? m15Closed
      : h1Closed.length >= 6
        ? h1Closed
        : h4Closed;
  const evalTf: TimeframeCode =
    m15Closed.length >= 6 ? 'M15' : h1Closed.length >= 6 ? 'H1' : timeframe;

  const rawSource =
    m15Closed.length >= 6 ? m15Candles : h1Closed.length >= 6 ? h1Candles : h4Candles;
  const formingActive = Boolean(
    Array.isArray(rawSource) &&
      rawSource.length > 0 &&
      rawSource[rawSource.length - 1]?.isComplete === false
  );

  // Relevant boundary level:
  // For BUY breakout/retest: short-term/nearest resistance or recently broken resistance flipped to support
  // For SELL breakout/retest: nearest support or recently broken support flipped to resistance
  const intactZones = Array.isArray(supportResistance?.autoZones)
    ? supportResistance.autoZones
    : [];

  const flippedZones = intactZones
    .filter((z) =>
      isBuy
        ? (z.originType === 'RESISTANCE' && z.status === 'FLIPPED') ||
          z.currentType === 'RESISTANCE'
        : (z.originType === 'SUPPORT' && z.status === 'FLIPPED') ||
          z.currentType === 'SUPPORT'
    )
    .sort((a, b) => Math.abs(a.centerPrice - params.currentPrice) - Math.abs(b.centerPrice - params.currentPrice));

  const targetZone = isBuy
    ? supportResistance.nearestResistance ?? flippedZones[0] ?? null
    : supportResistance.nearestSupport ?? flippedZones[0] ?? null;

  const fallbackPool = isBuy
    ? liquidity.nearestOverheadBsl?.price ?? liquidity.previousDay.high ?? null
    : liquidity.nearestUnderlyingSsl?.price ?? liquidity.previousDay.low ?? null;

  const levelPrice = targetZone
    ? isBuy
      ? targetZone.zoneHigh
      : targetZone.zoneLow
    : fallbackPool;
  const levelLabel = targetZone
    ? `${targetZone.timeframe} ${targetZone.currentType === 'RESISTANCE' ? 'Resistance' : 'Support'} (${formatRawPrice(targetZone.zoneLow, dp)}–${formatRawPrice(targetZone.zoneHigh, dp)})`
    : fallbackPool !== null
      ? `${isBuy ? 'BSL / Prev High' : 'SSL / Prev Low'} (${formatRawPrice(fallbackPool, dp)})`
      : null;

  // Check verified liquidity sweep first (BSL sweep supports SELL; SSL sweep supports BUY)
  const matchingSweep = liquidity.sweepEvents
    .slice(-10)
    .reverse()
    .find((e) =>
      e.classification === 'CONFIRMED_SWEEP' &&
      e.confirmationStatus === 'CONFIRMED_CLOSED_BAR' &&
      (isBuy ? e.side === 'SSL' : e.side === 'BSL')
    );

  const lastBar = evalBars[evalBars.length - 1] ?? null;
  const prevBar = evalBars[evalBars.length - 2] ?? null;
  const recentWindow = evalBars.slice(-8);

  if (!lastBar || evalBars.length < 3 || levelPrice === null) {
    return Object.freeze({
      classification: matchingSweep ? 'LIQUIDITY_SWEEP' : 'NO_ACTIVE_BREAK',
      statusLabel: matchingSweep
        ? `${matchingSweep.kind} Liquidity Sweep`
        : 'Insufficient Completed Bars / Level',
      direction: matchingSweep ? (isBuy ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
      levelPrice,
      levelLabel,
      candleCloseBeyond: false,
      displacementConfirmed: false,
      structureAligned: marketStructure.confirmedBias === (isBuy ? 'BULLISH' : 'BEARISH'),
      retestOccurred: false,
      retestHeld: null,
      followThroughConfirmed: false,
      sourceTimeframe: evalTf,
      triggerTimestampUtc: matchingSweep?.candleTimestampUtc ?? toUtcString(lastBar),
      explanation: matchingSweep
        ? `${matchingSweep.kind} sweep confirmed at ${formatRawPrice(matchingSweep.originalLiquidityPrice, dp)} (${matchingSweep.sweepDepthAtr.toFixed(2)}× ATR). Awaiting closed ${evalTf} breakout & retest follow-through.`
        : `No completed ${evalTf} breakout or retest boundary signal verified yet${formingActive ? ' (live forming candle excluded).' : '.'}`,
    });
  }

  const barMetrics = (b: CandleStick) => {
    const range = Math.max(b.high - b.low, 1e-6);
    const body = Math.abs(b.close - b.open);
    const bodyRatio = body / range;
    const closePos = (b.close - b.low) / range;
    const upperWickRatio = (b.high - Math.max(b.open, b.close)) / range;
    const lowerWickRatio = (Math.min(b.open, b.close) - b.low) / range;
    return { range, bodyRatio, closePos, upperWickRatio, lowerWickRatio };
  };

  const lm = barMetrics(lastBar);
  const lastBodyDirectional = isBuy
    ? lastBar.close > lastBar.open && lm.bodyRatio >= 0.42 && lm.closePos >= 0.58
    : lastBar.close < lastBar.open && lm.bodyRatio >= 0.42 && lm.closePos <= 0.42;

  const targetBias: MarketBias = isBuy ? 'BULLISH' : 'BEARISH';
  const structureAligned =
    marketStructure.confirmedBias === targetBias ||
    (marketStructure.latestEvent !== null &&
      ((isBuy &&
        (marketStructure.latestEvent.type === 'BOS_BULLISH' ||
          marketStructure.latestEvent.type === 'CHOCH_BULLISH')) ||
        (!isBuy &&
          (marketStructure.latestEvent.type === 'BOS_BEARISH' ||
            marketStructure.latestEvent.type === 'CHOCH_BEARISH'))));

  const zoneTol = Math.max(safeAtr * 0.22, params.currentPrice * 0.0008);
  const candleCloseBeyond = isBuy ? lastBar.close > levelPrice : lastBar.close < levelPrice;

  // Look for prior break + subsequent retest across recentWindow (strictly closed bars)
  const breakIdx = recentWindow.findIndex((b) =>
    isBuy
      ? b.close > levelPrice && b.close > b.open && barMetrics(b).bodyRatio >= 0.4
      : b.close < levelPrice && b.close < b.open && barMetrics(b).bodyRatio >= 0.4
  );

  // False breakout check: pierced beyond level on wick, then closed back inside
  const falseBreakBar = recentWindow
    .slice(-4)
    .reverse()
    .find((b) =>
      isBuy
        ? b.high > levelPrice && b.close <= levelPrice
        : b.low < levelPrice && b.close >= levelPrice
    );

  // Follow-through check after break or sweep
  const hasFollowThroughAfterBreak =
    breakIdx >= 0 &&
    breakIdx < recentWindow.length - 1 &&
    recentWindow.slice(breakIdx + 1).some((b) =>
      isBuy ? b.close > recentWindow[breakIdx].close : b.close < recentWindow[breakIdx].close
    );

  // Retest check after break
  let retestOccurred = false;
  let retestHeld: boolean | null = null;
  let retestBar: CandleStick | null = null;
  if (breakIdx >= 0 && breakIdx < recentWindow.length - 1) {
    const postBreak = recentWindow.slice(breakIdx + 1);
    for (const pb of postBreak) {
      const touched = isBuy
        ? pb.low <= levelPrice + zoneTol
        : pb.high >= levelPrice - zoneTol;
      if (touched) {
        retestOccurred = true;
        retestBar = pb;
        retestHeld = isBuy ? pb.close >= levelPrice - zoneTol * 0.35 : pb.close <= levelPrice + zoneTol * 0.35;
      }
    }
    if (retestOccurred && retestHeld === true && lastBar.close !== undefined) {
      // Latest bar must also hold on the valid side
      if ((isBuy && lastBar.close < levelPrice - zoneTol * 0.5) || (!isBuy && lastBar.close > levelPrice + zoneTol * 0.5)) {
        retestHeld = false;
      }
    }
  }

  let classification: BreakoutRetestClassification = 'NO_ACTIVE_BREAK';
  let statusLabel = 'Consolidating / No Breakout';
  let explanation = '';

  if (retestOccurred && retestHeld === false) {
    classification = 'FAILED_RETEST';
    statusLabel = 'Failed Retest (Break Rejected)';
    explanation = isBuy
      ? `Price broke above ${formatRawPrice(levelPrice, dp)} then failed to hold on the ${evalTf} retest (closed back below at ${formatRawPrice(lastBar.close, dp)}). Bullish breakout unconfirmed.`
      : `Price broke below ${formatRawPrice(levelPrice, dp)} then failed to hold under the broken level on the ${evalTf} retest (closed back above at ${formatRawPrice(lastBar.close, dp)}). Bearish breakdown unconfirmed.`;
  } else if (retestOccurred && retestHeld === true) {
    const retestDefense =
      retestBar &&
      (isBuy ? lastBar.close > retestBar.open || lastBodyDirectional : lastBar.close < retestBar.open || lastBodyDirectional);
    classification = 'SUCCESSFUL_RETEST';
    statusLabel = 'Breakout + Successful Retest Held';
    explanation = isBuy
      ? `Closed ${evalTf} breakout above ${formatRawPrice(levelPrice, dp)} retested the flipped zone and held cleanly (close ${formatRawPrice(lastBar.close, dp)}${retestDefense ? ' with bullish defense' : ''}).`
      : `Closed ${evalTf} breakdown below ${formatRawPrice(levelPrice, dp)} retested broken support from below and held under resistance (failed bullish reclaim; close ${formatRawPrice(lastBar.close, dp)}).`;
  } else if (candleCloseBeyond && lastBodyDirectional && (structureAligned || hasFollowThroughAfterBreak || (prevBar && (isBuy ? prevBar.close > levelPrice : prevBar.close < levelPrice)))) {
    classification = 'CONFIRMED_BREAKOUT';
    statusLabel = 'Confirmed Breakout + Displacement';
    explanation = isBuy
      ? `Completed ${evalTf} candle closed decisively above ${formatRawPrice(levelPrice, dp)} at ${formatRawPrice(lastBar.close, dp)} (${Math.round(lm.bodyRatio * 100)}% body displacement); watch for a clean retest or continuation hold.`
      : `Completed ${evalTf} candle broke decisively below ${formatRawPrice(levelPrice, dp)} at ${formatRawPrice(lastBar.close, dp)} (${Math.round(lm.bodyRatio * 100)}% body displacement); a failed retest confirms continuation.`;
  } else if (matchingSweep && (lastBodyDirectional || (isBuy ? lastBar.close > matchingSweep.originalLiquidityPrice : lastBar.close < matchingSweep.originalLiquidityPrice))) {
    classification = 'LIQUIDITY_SWEEP';
    statusLabel = `Confirmed ${matchingSweep.kind} Sweep`;
    explanation = `${matchingSweep.kind} sweep at ${formatRawPrice(matchingSweep.originalLiquidityPrice, dp)} (${matchingSweep.sweepDepthAtr.toFixed(2)}× ATR rejection) with closed ${evalTf} reversal reaction (${formatRawPrice(lastBar.close, dp)}).`;
  } else if (falseBreakBar && !candleCloseBeyond) {
    // Distinguish whether it was a false breakout AGAINST target direction or sweep favoring reversal
    const rejectedZoneBack = isBuy
      ? lm.lowerWickRatio >= 0.32 && lm.closePos >= 0.5
      : lm.upperWickRatio >= 0.32 && lm.closePos <= 0.5;
    classification = matchingSweep ? 'LIQUIDITY_SWEEP' : 'FALSE_BREAKOUT';
    statusLabel = matchingSweep ? `Confirmed ${matchingSweep.kind} Sweep` : 'False Breakout (Wick Reject)';
    explanation = `Completed ${evalTf} candle probed beyond ${formatRawPrice(levelPrice, dp)} then closed back inside (${formatRawPrice(falseBreakBar.close, dp)})${rejectedZoneBack ? ' with rejection wick' : ''}. Requires a decisive close beyond the level to confirm a true breakout.`;
  } else if (candleCloseBeyond) {
    classification = 'POTENTIAL_BREAKOUT';
    statusLabel = 'Potential Breakout (Pending Follow-Through)';
    explanation = `Completed ${evalTf} bar closed just beyond ${formatRawPrice(levelPrice, dp)} (${formatRawPrice(lastBar.close, dp)}) without full displacement (${Math.round(lm.bodyRatio * 100)}% body) or retest confirmation yet.`;
  } else {
    explanation = `No completed ${evalTf} breakout or retest across ${levelLabel ?? 'active boundary'}; price (${formatRawPrice(lastBar.close, dp)}) remains inside range${formingActive ? ' (unclosed live bar excluded from breakout confirmation).' : '.'}`;
  }

  return Object.freeze({
    classification,
    statusLabel,
    direction:
      classification === 'CONFIRMED_BREAKOUT' ||
      classification === 'SUCCESSFUL_RETEST' ||
      classification === 'LIQUIDITY_SWEEP' ||
      classification === 'POTENTIAL_BREAKOUT'
        ? targetBias
        : 'NEUTRAL',
    levelPrice,
    levelLabel,
    candleCloseBeyond,
    displacementConfirmed: Boolean(lastBodyDirectional && candleCloseBeyond) || breakIdx >= 0,
    structureAligned,
    retestOccurred,
    retestHeld,
    followThroughConfirmed:
      hasFollowThroughAfterBreak || (retestOccurred && retestHeld === true),
    sourceTimeframe: evalTf,
    triggerTimestampUtc:
      matchingSweep?.candleTimestampUtc ?? toUtcString(retestBar ?? lastBar),
    explanation,
  });
}

function buildScenarioAmdLiquidityDetail(params: {
  direction: 'BUY' | 'SELL';
  decimalPlaces: number;
  amd: AmdAnalysis;
  liquidity: LiquidityAnalysis;
  breakoutRetest: BreakoutRetestAnalysis;
  sweepMatched: boolean;
  sweepText: string;
}): ScenarioAmdLiquidityDetail {
  const { direction, decimalPlaces: dp, amd, liquidity, breakoutRetest, sweepMatched, sweepText } =
    params;
  const isBuy = direction === 'BUY';

  const accumulationZone = amd.rangeBounds
    ? `Estimated ${amd.timeframe} compression range ${formatRawPrice(amd.rangeBounds.low, dp)}–${formatRawPrice(amd.rangeBounds.high, dp)} (${amd.rangeBounds.barCount} bars, ${amd.rangeBounds.widthAtr.toFixed(2)}× ATR width)`
    : amd.classification === 'ACCUMULATION'
      ? `Developing ${amd.timeframe} range compression observed (awaiting tight boundary lock).`
      : `No tight accumulation box isolated on ${amd.timeframe}; operating from macro S&R and swing structure.`;

  const targetedPool = isBuy
    ? liquidity.nearestOverheadBsl
      ? `BSL draw above ${formatRawPrice(liquidity.nearestOverheadBsl.price, dp)} (${liquidity.nearestOverheadBsl.kind}, ${liquidity.nearestOverheadBsl.timeframe})`
      : liquidity.previousDay.high !== null
        ? `Previous Day High BSL at ${formatRawPrice(liquidity.previousDay.high, dp)}`
        : 'No verified overhead BSL pool mapped'
    : liquidity.nearestUnderlyingSsl
      ? `SSL draw below ${formatRawPrice(liquidity.nearestUnderlyingSsl.price, dp)} (${liquidity.nearestUnderlyingSsl.kind}, ${liquidity.nearestUnderlyingSsl.timeframe})`
      : liquidity.previousDay.low !== null
        ? `Previous Day Low SSL at ${formatRawPrice(liquidity.previousDay.low, dp)}`
        : 'No verified underlying SSL pool mapped';

  const displacementDetected =
    breakoutRetest.displacementConfirmed ||
    (isBuy
      ? amd.classification === 'BULLISH_DISTRIBUTION'
      : amd.classification === 'BEARISH_DISTRIBUTION');

  const displacementDetail = displacementDetected
    ? `${isBuy ? 'Bullish' : 'Bearish'} closed-candle displacement detected (${breakoutRetest.statusLabel}).`
    : `No confirmed ${isBuy ? 'bullish' : 'bearish'} displacement close beyond key boundary yet.`;

  const distributionConfirmed = isBuy
    ? amd.classification === 'BULLISH_DISTRIBUTION' && breakoutRetest.structureAligned
    : amd.classification === 'BEARISH_DISTRIBUTION' && breakoutRetest.structureAligned;

  const hypothesisNote = distributionConfirmed
    ? `AMD Distribution hypothesis (${amd.classification.replace(/_/g, ' ')}) aligns with ${amd.directionalInterpretation} structure (${amd.evidenceQuality.toLowerCase()} evidence). Treat as structured context, not a guarantee.`
    : `AMD Hypothesis only (${amd.classification.replace(/_/g, ' ')}): ${sweepMatched ? `${sweepText} ` : ''}Distribution is NOT yet confirmed by impulsive displacement & structural continuation.`;

  return Object.freeze({
    accumulationZone,
    liquiditySwept: sweepMatched,
    targetedLiquidityPool: targetedPool,
    displacementDetected,
    displacementDetail,
    distributionConfirmed,
    hypothesisNote,
  });
}

function buildScenarioPositionCalc(params: {
  direction: 'BUY' | 'SELL';
  symbol: string;
  category: MarketCategory;
  decimalPlaces: number;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number | null;
  riskSettings?: RiskSettings;
  brokerSpec?: BrokerSpecificationProfile | null;
  openTrades?: ReadonlyArray<
    Pick<TradeRecord, 'symbol' | 'entryPrice' | 'stopLoss' | 'lotSize' | 'status'>
  >;
}): ScenarioPositionCalculation {
  const {
    direction,
    symbol,
    category,
    decimalPlaces: dp,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    riskSettings,
    brokerSpec,
    openTrades,
  } = params;

  const safeSettings: RiskSettings = riskSettings ?? {
    id: 'default_risk_settings',
    accountBalance: 10_000,
    riskPercent: 1.0,
    leverage: 100,
    maxDailyDrawdownPercent: 5.0,
  };

  const resolvedSpec =
    brokerSpec ?? getDefaultBrokerSpec(symbol, category);

  const exposure = calculateOpenTradesExposure({
    openTrades: openTrades ?? [],
    externalOpenCount: safeSettings.externalOpenPositionsCount ?? 0,
    externalOpenLots: safeSettings.externalOpenTotalLots ?? 0,
    externalOpenRiskUsd: safeSettings.externalOpenRiskUsd ?? 0,
    getSpec: () => resolvedSpec,
  });

  const calc = calculateVerifiedPositionSize({
    accountBalance: safeSettings.accountBalance,
    accountEquity: safeSettings.accountEquity,
    riskPercent: safeSettings.riskPercent,
    leverage: safeSettings.leverage,
    maxDailyDrawdownPercent: safeSettings.maxDailyDrawdownPercent,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    direction,
    decimalPlaces: dp,
    brokerSpec: resolvedSpec,
    existingOpenPositionsCount: exposure.totalOpenCount,
    existingOpenTotalLots: exposure.totalOpenLots,
    existingOpenRiskUsd: exposure.totalOpenRiskUsd,
  });

  const rr3 =
    tp3 !== null && calc.slDistancePrice > 1e-6
      ? Number((Math.abs(tp3 - entryPrice) / calc.slDistancePrice).toFixed(2))
      : null;

  const potentialProfitTp3 =
    calc.isCalculable && rr3 !== null && calc.valuePerPointPerLot > 0
      ? Number((calc.roundedLotSize * Math.abs(tp3! - entryPrice) * calc.valuePerPointPerLot).toFixed(2))
      : null;

  const exceedsRiskLimit =
    calc.exceedsMaxDailyDrawdown ||
    calc.exceedsCombinedExposureCap ||
    calc.minLotExceedsRisk ||
    !calc.isCalculable;

  const warning =
    calc.riskLimitWarning ?? calc.unverifiedWarning ?? null;

  return Object.freeze({
    isCalculable: calc.isCalculable,
    isSafeToTrade: calc.isSafeToTrade,
    safetyStatusLabel: calc.safetyStatusLabel,
    brokerLabel: resolvedSpec.brokerLabel,
    isBrokerVerified: calc.isBrokerVerified,
    accountCurrency: resolvedSpec.accountCurrency || 'USD',
    accountBalance: safeSettings.accountBalance,
    riskPercent: safeSettings.riskPercent,
    maxDailyDrawdownPercent: safeSettings.maxDailyDrawdownPercent,
    stopLossDistancePrice: Number(calc.slDistancePrice.toFixed(dp)),
    stopLossDistancePips: calc.slPips,
    monetaryRisk: calc.monetaryRisk,
    actualRiskAtRoundedLot: calc.actualRiskAtRoundedLot,
    actualRiskPercent: calc.actualRiskPercent,
    positionSizeLots: calc.roundedLotSize,
    potentialProfitTp1: calc.rewardTp1Usd,
    potentialProfitTp2: calc.rewardTp2Usd,
    potentialProfitTp3,
    riskRewardTp1: calc.rr1,
    riskRewardTp2: calc.rr2,
    riskRewardTp3: rr3,
    exceedsRiskLimit,
    existingOpenPositionsCount: calc.existingOpenPositionsCount,
    combinedRiskPercent: calc.combinedRiskPercent,
    warning,
  });
}

function buildPart6NewsFilter(
  tradeSetup: TradeSetupEvaluation,
  newsItems?: ReadonlyArray<EconomicNews>
): Part6EconomicNewsFilter {
  const nr = tradeSetup.newsRisk;
  const calendarStatus = nr.calendarStatus ?? 'UNAVAILABLE';
  const newsById = new Map<string, EconomicNews>();
  for (const raw of newsItems ?? []) {
    if (raw?.id) newsById.set(raw.id, raw);
  }

  const combined = [...nr.scheduledEvents, ...nr.breakingNews, ...nr.releasedData];
  const highOrMedium = combined.filter((e) => e.impact === 'HIGH' || e.impact === 'MEDIUM');
  const displayList = (highOrMedium.length > 0 ? highOrMedium : combined).slice(0, 6);

  const nowMs = Date.now();
  let imminentFromRaw = false;

  const upcomingEvents = displayList.map((evt) => {
    const raw = newsById.get(evt.id);
    const rawTsInput = raw?.publishedAtUtc ?? evt.publishedAt;
    const catFormatted = formatZambiaCat(rawTsInput, false);
    const timeCat =
      catFormatted !== '—'
        ? catFormatted
        : evt.eventDateLabel
          ? `${evt.eventDateLabel} (ref — exact CAT unverified)`
          : `${evt.publishedAt || 'Timestamp unverified'}`;

    const parsedMs = raw?.publishedAtUtc ? Date.parse(raw.publishedAtUtc) : NaN;
    const withinWindow = Number.isFinite(parsedMs) && Math.abs(nowMs - parsedMs) <= 90 * 60_000;
    const isImminentText =
      IMMINENT_NEWS_REGEX.test(evt.title) || IMMINENT_NEWS_REGEX.test(evt.eventDateLabel ?? '');
    const imminent = evt.impact === 'HIGH' && (evt.category === 'SCHEDULED_ECONOMIC' || evt.category === 'BREAKING_NEWS') && (withinWindow || isImminentText);
    if (imminent) imminentFromRaw = true;

    return Object.freeze({
      id: evt.id,
      title: evt.title,
      timeCat,
      currency: evt.currencyOrAsset || 'USD',
      impact: evt.impact,
      category: evt.category.replace(/_/g, ' '),
      goldEffect: evt.goldRelevance,
      imminent,
    });
  });

  const hasBlockedRisk =
    nr.regime === 'ACTIVE_RESTRICTION' ||
    nr.vetoApplied ||
    nr.riskLevel === 'HIGH' ||
    imminentFromRaw;

  const hasApproachingHigh =
    nr.regime === 'HIGH_IMPACT_APPROACHING' ||
    nr.scheduledEvents.some((e) => e.impact === 'HIGH');

  let exposureStatus: Part6EconomicNewsFilter['exposureStatus'];
  let exposureLabel: string;
  let confirmationUnreliableReason: string | null = null;

  if (hasBlockedRisk) {
    exposureStatus = 'BLOCKED_HIGH_RISK';
    exposureLabel = 'HIGH EVENT RISK — CONFIRMATION UNRELIABLE / WAIT';
    confirmationUnreliableReason =
      'An imminent or active high-impact US/macro event can trigger two-sided stop sweeps and widen spreads, making immediate breakout/retest confirmation unreliable.';
  } else if (hasApproachingHigh || nr.regime === 'ELEVATED_VOLATILITY') {
    exposureStatus = 'CAUTION';
    exposureLabel =
      calendarStatus === 'RSS_ONLY_UNVERIFIED_CALENDAR'
        ? 'ELEVATED CAUTION (RSS ONLY — CALENDAR UNVERIFIED)'
        : 'ELEVATED MACRO CAUTION';
    confirmationUnreliableReason = hasApproachingHigh
      ? 'High-impact scheduled US release ahead — reduce size or wait until post-release volatility settles.'
      : null;
  } else if (calendarStatus !== 'VERIFIED_CALENDAR') {
    exposureStatus = 'UNVERIFIED_CALENDAR';
    exposureLabel =
      calendarStatus === 'UNAVAILABLE'
        ? 'CALENDAR UNAVAILABLE — VERIFY MANUALLY'
        : 'RSS WIRE ONLY — STRUCTURED CALENDAR UNVERIFIED';
  } else {
    exposureStatus = 'CLEAR';
    exposureLabel = 'NO IMMINENT HIGH-IMPACT EVENT BLOCK';
  }

  return Object.freeze({
    exposureStatus,
    exposureLabel,
    calendarStatus,
    upcomingEvents: Object.freeze(upcomingEvents),
    warningMessage: nr.calendarStatusMessage ?? nr.goldImpactSummary,
    confirmationUnreliableReason,
  });
}

function detectM15HigherLowAndResistanceBreak(candles: ReadonlyArray<CandleStick> | undefined, safeAtr: number): {
  hasHigherLow: boolean;
  detail: string;
} {
  const closed = closedBarsOf(candles);
  if (closed.length < 8) {
    return { hasHigherLow: false, detail: 'Fewer than 8 closed M15 bars loaded to verify a higher low.' };
  }
  const win = closed.slice(-24);
  const swingLows: number[] = [];
  for (let i = 2; i <= win.length - 3; i++) {
    if (
      win[i].low <= win[i - 1].low &&
      win[i].low <= win[i - 2].low &&
      win[i].low <= win[i + 1].low &&
      win[i].low <= win[i + 2].low
    ) {
      swingLows.push(win[i].low);
    }
  }
  if (swingLows.length >= 2) {
    const prev = swingLows[swingLows.length - 2];
    const curr = swingLows[swingLows.length - 1];
    const isHigher = curr > prev + safeAtr * 0.05;
    return {
      hasHigherLow: isHigher,
      detail: isHigher
        ? `M15 printed higher low (${curr.toFixed(2)} > ${prev.toFixed(2)}).`
        : `M15 swing lows not ascending (${curr.toFixed(2)} vs ${prev.toFixed(2)}).`,
    };
  }
  const firstHalfMin = Math.min(...win.slice(0, Math.floor(win.length / 2)).map((b) => b.low));
  const secondHalfMin = Math.min(...win.slice(Math.floor(win.length / 2)).map((b) => b.low));
  const lastClose = win[win.length - 1].close;
  if (secondHalfMin > firstHalfMin + safeAtr * 0.08 && lastClose > secondHalfMin) {
    return {
      hasHigherLow: true,
      detail: `Recent M15 pullback low (${secondHalfMin.toFixed(2)}) held above prior base (${firstHalfMin.toFixed(2)}).`,
    };
  }
  return { hasHigherLow: false, detail: 'No confirmed M15 higher-low sequence established yet.' };
}

export function buildPart6TradingScenarios(input: BuildPart6ScenariosInput): Part6TradingScenariosReport {
  const dp = input.decimalPlaces;
  const nowMs = Date.now();
  const generatedAtUtc = `${new Date(nowMs).toISOString().replace('T', ' ').slice(0, 19)} UTC`;
  const generatedAtCat = formatZambiaCat(nowMs, false);

  const {
    currentPrice,
    atrH4,
    ema20,
    ema50,
    marketStructure,
    supportResistance,
    liquidity,
    amd,
    multiTimeframe,
    tradeSetup,
  } = input;

  const safeAtrH4 = Math.max(atrH4, currentPrice * 0.002, 0.5);
  const safeAtrM15 = Math.max(input.atrM15 ?? safeAtrH4 * 0.35, currentPrice * 0.0008, 0.25);

  const d1Frame = multiTimeframe.frames.D1;
  const h4Frame = multiTimeframe.frames.H4;
  const h1Frame = multiTimeframe.frames.H1;
  const m15Frame = multiTimeframe.frames.M15;

  const opUpper = (input.operationalLabel ?? input.dataFreshnessLabel).toUpperCase();
  const isStaleOrMissing =
    !input.dataReliable ||
    marketStructure.regime === 'INSUFFICIENT_DATA' ||
    opUpper.includes('STALE') ||
    opUpper.includes('CONNECTION ERROR') ||
    opUpper.includes('UNAVAILABLE') ||
    (h4Frame.status !== 'LOADED' && d1Frame.status !== 'LOADED');

  const dataWarning = !input.dataReliable
    ? `Unreliable / incomplete candle stream (${input.dataFreshnessLabel}). Scenarios remain WAIT-only until verified market data recovers.`
    : opUpper.includes('STALE')
      ? `Market data is STALE (${input.dataFreshnessLabel}) — existing price zones may be outdated; trade confirmation is blocked.`
      : h4Frame.status !== 'LOADED'
        ? 'Primary H4 structure data is not loaded — structural bias cannot be fully verified.'
        : m15Frame.status !== 'LOADED'
          ? 'M15 candle feed is not loaded — lower-timeframe breakout/retest confirmation cannot be verified until M15 loads.'
          : null;

  const economicNewsFilter = buildPart6NewsFilter(tradeSetup, input.newsItems);

  // Breakout & Retest state for BULLISH and BEARISH independently
  const bearishBreakout = detectDirectionalBreakoutAndRetest({
    direction: 'SELL',
    decimalPlaces: dp,
    currentPrice,
    atr: safeAtrM15,
    timeframe: input.timeframe,
    marketStructure,
    supportResistance,
    liquidity,
    m15Candles: input.m15Candles,
    h1Candles: input.h1Candles,
    h4Candles: input.h4Candles,
  });

  const bullishBreakout = detectDirectionalBreakoutAndRetest({
    direction: 'BUY',
    decimalPlaces: dp,
    currentPrice,
    atr: safeAtrM15,
    timeframe: input.timeframe,
    marketStructure,
    supportResistance,
    liquidity,
    m15Candles: input.m15Candles,
    h1Candles: input.h1Candles,
    h4Candles: input.h4Candles,
  });

  // Shared context helpers
  const h4Closed = closedBarsOf(input.h4Candles);
  const h4HighsLows = (() => {
    const label = h4Frame.status === 'LOADED' ? h4Frame.regime : marketStructure.regime;
    const bearishSeq =
      (h4Frame.status === 'LOADED' && h4Frame.trendDirection === 'BEARISH' && h4Frame.regime === 'BEARISH') ||
      (input.timeframe === 'H4' && marketStructure.confirmedBias === 'BEARISH' && marketStructure.regime === 'BEARISH');
    const bullishSeq =
      (h4Frame.status === 'LOADED' && h4Frame.trendDirection === 'BULLISH' && h4Frame.regime === 'BULLISH') ||
      (input.timeframe === 'H4' && marketStructure.confirmedBias === 'BULLISH' && marketStructure.regime === 'BULLISH');
    return { label, bearishSeq, bullishSeq, barCount: h4Closed.length };
  })();

  const recentSweeps = liquidity.sweepEvents.slice(-10).reverse();
  const bslSweptEvent = recentSweeps.find(
    (s) => s.side === 'BSL' && s.classification === 'CONFIRMED_SWEEP'
  );
  const sslSweptEvent = recentSweeps.find(
    (s) => s.side === 'SSL' && s.classification === 'CONFIRMED_SWEEP'
  );

  // Overall Bearish / Bullish D1+EMA check
  const emaBearish = ema20 < ema50 && currentPrice <= ema20;
  const emaBullish = ema20 > ema50 && currentPrice >= ema20;
  const d1Bearish = d1Frame.status === 'LOADED' && d1Frame.trendDirection === 'BEARISH';
  const d1Bullish = d1Frame.status === 'LOADED' && d1Frame.trendDirection === 'BULLISH';

  // =========================================================================
  // SCENARIO A — SELL OPPORTUNITY (8 Explicit Questions)
  // =========================================================================
  const sellSrc = tradeSetup.bearishScenario;
  const sellPosCalc = buildScenarioPositionCalc({
    direction: 'SELL',
    symbol: input.symbol,
    category: input.category,
    decimalPlaces: dp,
    entryPrice: sellSrc.entryReferencePrice,
    stopLoss: sellSrc.stopLoss,
    tp1: sellSrc.tp1,
    tp2: sellSrc.tp2,
    tp3: sellSrc.tp3,
    riskSettings: input.riskSettings,
    brokerSpec: input.brokerSpec,
    openTrades: input.openTrades,
  });

  const sellSlExcessive = sellSrc.riskDistancePrice > safeAtrH4 * 2.75;
  const sellNearZone =
    (sellSrc.keyZoneSource === 'HISTORICAL' || sellSrc.keyZoneSource === 'MANUAL') &&
    sellSrc.keyZonePrice !== null &&
    Math.abs(currentPrice - sellSrc.entryReferencePrice) <= safeAtrH4 * 2.2;
  const sellM15BearishBos =
    sellSrc.m15ConfirmationStatus === 'CONFIRMED' ||
    bearishBreakout.classification === 'FAILED_RETEST' ||
    bearishBreakout.classification === 'SUCCESSFUL_RETEST' ||
    bearishBreakout.classification === 'CONFIRMED_BREAKOUT' ||
    (m15Frame.status === 'LOADED' && m15Frame.trendDirection === 'BEARISH' && marketStructure.latestEvent?.type === 'BOS_BEARISH');
  const sellRetestComplete =
    bearishBreakout.retestOccurred && bearishBreakout.retestHeld === true;
  const sellRrAdequate =
    sellSrc.geometryValid &&
    sellSrc.riskRewardTp1 >= 1.35 &&
    !sellSrc.obstructingZoneWarning;

  const sellCriteria: ScenarioEvaluationCriterion[] = [
    {
      id: 'SELL_OVERALL_BEARISH',
      question: '1. Is the overall market bearish?',
      met: d1Bearish || (marketStructure.confirmedBias === 'BEARISH' && emaBearish),
      status:
        d1Frame.status !== 'LOADED' && !emaBearish
          ? 'UNAVAILABLE'
          : d1Bearish || (marketStructure.confirmedBias === 'BEARISH' && emaBearish)
            ? 'MET'
            : d1Bullish
              ? 'FAILED'
              : 'PENDING',
      evidence: `${describeFrame('D1', d1Frame)}; ${input.timeframe} EMA20=${formatRawPrice(ema20, dp)} vs EMA50=${formatRawPrice(ema50, dp)}.`,
    },
    {
      id: 'SELL_H4_LH_LL',
      question: '2. Is H4 structure producing lower highs & lower lows?',
      met: h4HighsLows.bearishSeq,
      status:
        h4Frame.status !== 'LOADED' && input.timeframe !== 'H4'
          ? 'UNAVAILABLE'
          : h4HighsLows.bearishSeq
            ? 'MET'
            : h4HighsLows.bullishSeq
              ? 'FAILED'
              : 'PENDING',
      evidence: `${describeFrame('H4', h4Frame)}; primary structure=${marketStructure.summaryLabel}.`,
    },
    {
      id: 'SELL_APPROACH_RES',
      question: '3. Is price approaching a resistance or supply zone?',
      met: sellNearZone,
      status: sellNearZone ? 'MET' : sellSrc.keyZoneSource === 'PRICE_DISCOVERY' ? 'PENDING' : 'PENDING',
      evidence: `${sellSrc.keyZoneLabel} (spot ${formatRawPrice(currentPrice, dp)} vs entry zone ${formatRawPrice(sellSrc.entryZoneMin, dp)}–${formatRawPrice(sellSrc.entryZoneMax, dp)}).`,
    },
    {
      id: 'SELL_BSL_SWEEP',
      question: '4. Has price swept liquidity above a previous high?',
      met: Boolean(bslSweptEvent),
      status: bslSweptEvent ? 'MET' : 'PENDING',
      evidence: bslSweptEvent
        ? `Confirmed ${bslSweptEvent.kind} BSL sweep at ${formatRawPrice(bslSweptEvent.originalLiquidityPrice, dp)} (${bslSweptEvent.candleTimestampUtc}).`
        : sellSrc.liquiditySweepStatus,
    },
    {
      id: 'SELL_DISPLACEMENT',
      question: '5. Is there evidence of bearish displacement?',
      met: bearishBreakout.displacementConfirmed || amd.classification === 'BEARISH_DISTRIBUTION',
      status:
        bearishBreakout.displacementConfirmed || amd.classification === 'BEARISH_DISTRIBUTION'
          ? 'MET'
          : 'PENDING',
      evidence: bearishBreakout.displacementConfirmed
        ? `Bearish ${bearishBreakout.sourceTimeframe} body displacement closed beyond structural level.`
        : `No decisive bearish displacement close yet (AMD: ${amd.classification.replace(/_/g, ' ')}).`,
    },
    {
      id: 'SELL_M15_BOS',
      question: '6. Has M15 confirmed a bearish BOS or failed reclaim?',
      met: sellM15BearishBos,
      status:
        m15Frame.status !== 'LOADED'
          ? 'UNAVAILABLE'
          : sellM15BearishBos
            ? 'MET'
            : sellSrc.m15ConfirmationStatus === 'CONFLICTING'
              ? 'FAILED'
              : 'PENDING',
      evidence:
        m15Frame.status !== 'LOADED'
          ? 'M15 series is unloaded — load M15 before treating short triggers as confirmed.'
          : `${describeFrame('M15', m15Frame)} · Setup state: ${sellSrc.m15ConfirmationStatus}.`,
    },
    {
      id: 'SELL_RETEST',
      question: '7. Has price retested the broken level?',
      met: sellRetestComplete,
      status:
        bearishBreakout.classification === 'FAILED_RETEST'
          ? 'FAILED'
          : sellRetestComplete
            ? 'MET'
            : 'PENDING',
      evidence: bearishBreakout.explanation,
    },
    {
      id: 'SELL_RR',
      question: '8. Is there sufficient potential reward relative to risk?',
      met: sellRrAdequate && !sellSlExcessive && !sellPosCalc.exceedsRiskLimit,
      status:
        !sellSrc.geometryValid || sellSrc.riskRewardTp1 < 1.2 || sellPosCalc.exceedsRiskLimit
          ? 'FAILED'
          : sellRrAdequate && !sellSlExcessive
            ? 'MET'
            : 'PENDING',
      evidence: `TP1 ${sellSrc.riskRewardTp1.toFixed(2)}R / TP2 ${sellSrc.riskRewardTp2.toFixed(2)}R (SL dist ${formatRawPrice(sellSrc.riskDistancePrice, dp)}). ${sellSrc.obstructingZoneWarning ?? (sellPosCalc.exceedsRiskLimit ? sellPosCalc.warning ?? 'Risk limit exceeded.' : '')}`.trim(),
    },
  ];

  const sellCountertrend = d1Bullish || (!d1Bearish && h4HighsLows.bullishSeq);
  const sellInvalidated =
    currentPrice >= sellSrc.invalidationLevel || !sellSrc.geometryValid;
  const sellCountertrendStrictPass =
    !sellCountertrend ||
    (Boolean(bslSweptEvent) && sellM15BearishBos && (bearishBreakout.displacementConfirmed || sellRetestComplete));

  const sellBlocks: string[] = [];
  if (isStaleOrMissing && dataWarning) sellBlocks.push(dataWarning);
  if (sellInvalidated) {
    sellBlocks.push(
      `Price (${formatRawPrice(currentPrice, dp)}) breached or invalidated SELL ceiling (${formatRawPrice(sellSrc.invalidationLevel, dp)}).`
    );
  }
  if (!sellM15BearishBos) {
    sellBlocks.push('Missing confirmed M15 bearish BOS / failed reclaim.');
  }
  if (sellSrc.obstructingZoneWarning) sellBlocks.push(sellSrc.obstructingZoneWarning);
  if (!sellRrAdequate) sellBlocks.push(`TP1 R:R (${sellSrc.riskRewardTp1.toFixed(2)}R) insufficient.`);
  if (sellSlExcessive) sellBlocks.push(`Stop-loss distance (${formatRawPrice(sellSrc.riskDistancePrice, dp)}) exceeds 2.75× H4 ATR.`);
  if (sellPosCalc.exceedsRiskLimit && sellPosCalc.warning) sellBlocks.push(sellPosCalc.warning);
  if (economicNewsFilter.exposureStatus === 'BLOCKED_HIGH_RISK') {
    sellBlocks.push(economicNewsFilter.confirmationUnreliableReason ?? 'High-impact news restriction active.');
  }
  if (sellCountertrend && !sellCountertrendStrictPass) {
    sellBlocks.push('Countertrend SELL against bullish D1/H4 requires BSL sweep + M15 BOS/displacement.');
  }

  const sellCanConfirm =
    !isStaleOrMissing &&
    !sellInvalidated &&
    sellM15BearishBos &&
    sellRrAdequate &&
    !sellSlExcessive &&
    !sellPosCalc.exceedsRiskLimit &&
    economicNewsFilter.exposureStatus !== 'BLOCKED_HIGH_RISK' &&
    sellCountertrendStrictPass &&
    (h4HighsLows.bearishSeq || marketStructure.confirmedBias === 'BEARISH') &&
    sellNearZone &&
    tradeSetup.decision === 'SELL_CONDITIONAL';

  const sellMetCount = sellCriteria.filter((c) => c.met).length;
  const sellStatus: ScenarioLifecycleStatus = sellInvalidated
    ? 'INVALIDATED'
    : sellCanConfirm
      ? 'CONFIRMED'
      : sellMetCount >= 4 && !sellSlExcessive
        ? 'DEVELOPING'
        : 'WAITING';

  const sellConfidence: Part6DirectionalScenario['confidence'] =
    sellStatus === 'INVALIDATED' || sellBlocks.some((b) => b.includes('Risk') || b.includes('High-impact') || b.includes('Unreliable') || b.includes('STALE'))
      ? 'BLOCKED'
      : sellStatus === 'CONFIRMED'
        ? sellMetCount >= 6 && !sellCountertrend
          ? 'HIGH'
          : 'MODERATE'
        : sellStatus === 'DEVELOPING'
          ? 'MODERATE'
          : 'LOW';

  const sellMatchedTriggers: string[] = [];
  if (bearishBreakout.classification === 'LIQUIDITY_SWEEP' || bslSweptEvent) {
    sellMatchedTriggers.push('Liquidity sweep followed by bearish displacement');
  }
  if (sellNearZone && (bearishBreakout.displacementConfirmed || sellM15BearishBos)) {
    sellMatchedTriggers.push('Resistance rejection');
  }
  if (bearishBreakout.retestOccurred && bearishBreakout.retestHeld) {
    sellMatchedTriggers.push('Break of support followed by failed bullish retest');
  }
  if (h4HighsLows.bearishSeq && sellM15BearishBos) {
    sellMatchedTriggers.push('Bearish market structure confirmation');
  }

  const sellTargetedLiq = bslSweptEvent
    ? `Swept ${bslSweptEvent.kind === 'BSL' ? 'BSL' : `${bslSweptEvent.kind} BSL`} @ ${formatRawPrice(bslSweptEvent.originalLiquidityPrice, dp)}; target SSL draw @ ${liquidity.nearestUnderlyingSsl ? formatRawPrice(liquidity.nearestUnderlyingSsl.price, dp) : formatRawPrice(sellSrc.tp1, dp)}`
    : `${liquidity.nearestOverheadBsl ? `Overhead BSL watch @ ${formatRawPrice(liquidity.nearestOverheadBsl.price, dp)} -> ` : ''}Target SSL @ ${liquidity.nearestUnderlyingSsl ? formatRawPrice(liquidity.nearestUnderlyingSsl.price, dp) : formatRawPrice(sellSrc.tp1, dp)}`;

  const sellAmd = buildScenarioAmdLiquidityDetail({
    direction: 'SELL',
    decimalPlaces: dp,
    amd,
    liquidity,
    breakoutRetest: bearishBreakout,
    sweepMatched: Boolean(bslSweptEvent),
    sweepText: bslSweptEvent
      ? `BSL sweep at ${formatRawPrice(bslSweptEvent.originalLiquidityPrice, dp)} occurred.`
      : '',
  });

  const sellExplanation =
    sellStatus === 'CONFIRMED'
      ? `Bearish setup confirmed inside ${sellSrc.keyZoneLabel}: closed structure aligns short with ${sellMatchedTriggers.join(' + ') || 'validated bearish trigger'}, targeting ${formatRawPrice(sellSrc.tp1, dp)} (${sellSrc.riskRewardTp1.toFixed(2)}R).`
      : sellStatus === 'INVALIDATED'
        ? `Bearish scenario is INVALIDATED above ${formatRawPrice(sellSrc.invalidationLevel, dp)}. Wait for a new lower high / resistance formation.`
        : `${sellCountertrend ? 'Countertrend bearish scenario: ' : 'Bearish continuation plan: '}price must react from ${sellSrc.keyZoneLabel} (or break support with a failed bullish retest) and print closed M15 bearish BOS/displacement before short entry is valid (${sellMetCount}/8 checks met).`;

  const sellScenario: Part6DirectionalScenario = Object.freeze({
    id: 'SELL',
    title: 'SCENARIO A — SELL OPPORTUNITY',
    direction: 'SELL',
    status: sellStatus,
    confidence: sellConfidence,
    directionalBias: 'BEARISH',
    isCountertrend: sellCountertrend,
    countertrendLabel: sellCountertrend
      ? `COUNTERTREND SETUP (${d1Bullish ? 'D1 Bullish' : 'H4 Bullish'}) — requires BSL sweep + M15 BOS & displacement`
      : null,
    matchedTriggerTypes: Object.freeze(sellMatchedTriggers),
    explanation: sellExplanation,
    relevantZoneLabel: sellSrc.keyZoneLabel,
    relevantZoneRange: supportResistance.nearestResistance
      ? {
          low: supportResistance.nearestResistance.zoneLow,
          high: supportResistance.nearestResistance.zoneHigh,
        }
      : { low: sellSrc.entryZoneMin, high: sellSrc.entryZoneMax },
    targetedLiquidityLevel: sellTargetedLiq,
    criteriaChecks: Object.freeze(sellCriteria),
    criteriaMetCount: sellMetCount,
    confirmationRequired: sellSrc.confirmationRequired,
    entryZone: {
      min: sellSrc.entryZoneMin,
      max: sellSrc.entryZoneMax,
      reference: sellSrc.entryReferencePrice,
    },
    stopLoss: {
      price: sellSrc.stopLoss,
      reasoning: `Placed above structural resistance/protected swing high (${formatRawPrice(sellSrc.invalidationLevel, dp)}) plus ATR buffer to absorb routine liquidity wicks.`,
      distancePrice: sellSrc.riskDistancePrice,
      excessiveDistance: sellSlExcessive,
    },
    takeProfits: {
      tp1: sellSrc.tp1,
      tp2: sellSrc.tp2,
      tp3: sellSrc.tp3,
      rr1: sellSrc.riskRewardTp1,
      rr2: sellSrc.riskRewardTp2,
      rr3: sellSrc.riskRewardTp3,
      spotRr1: sellSrc.riskRewardAtSpot ?? null,
    },
    invalidation: {
      level: sellSrc.invalidationLevel,
      condition: sellSrc.invalidationReason,
      breached: sellInvalidated,
    },
    breakoutRetest: bearishBreakout,
    amdLiquidity: sellAmd,
    positionCalculation: sellPosCalc,
    score: sellSrc.evidenceScore,
    timeframeAlignment: {
      d1: describeFrame('D1', d1Frame),
      h4: describeFrame('H4', h4Frame),
      h1: describeFrame('H1', h1Frame),
      m15: describeFrame('M15', m15Frame),
    },
    blockingReasons: Object.freeze(sellBlocks),
    sourceScenario: sellSrc,
  });

  // =========================================================================
  // SCENARIO B — BUY OPPORTUNITY (8 Explicit Questions + Countertrend Rules)
  // =========================================================================
  const buySrc = tradeSetup.bullishScenario;
  const buyPosCalc = buildScenarioPositionCalc({
    direction: 'BUY',
    symbol: input.symbol,
    category: input.category,
    decimalPlaces: dp,
    entryPrice: buySrc.entryReferencePrice,
    stopLoss: buySrc.stopLoss,
    tp1: buySrc.tp1,
    tp2: buySrc.tp2,
    tp3: buySrc.tp3,
    riskSettings: input.riskSettings,
    brokerSpec: input.brokerSpec,
    openTrades: input.openTrades,
  });

  const buySlExcessive = buySrc.riskDistancePrice > safeAtrH4 * 2.75;
  const buyNearMajorSupport =
    (buySrc.keyZoneSource === 'HISTORICAL' || buySrc.keyZoneSource === 'MANUAL') &&
    buySrc.keyZonePrice !== null &&
    Math.abs(currentPrice - buySrc.entryReferencePrice) <= safeAtrH4 * 2.2;
  const m15HlCheck = detectM15HigherLowAndResistanceBreak(input.m15Candles, safeAtrM15);
  const buyBrokenRes =
    bullishBreakout.classification === 'CONFIRMED_BREAKOUT' ||
    bullishBreakout.classification === 'SUCCESSFUL_RETEST';
  const buyRetestSuccess =
    bullishBreakout.retestOccurred && bullishBreakout.retestHeld === true;
  const buyH1OrH4Recovery =
    (h1Frame.status === 'LOADED' && h1Frame.trendDirection === 'BULLISH') ||
    h4HighsLows.bullishSeq ||
    (h4Frame.status === 'LOADED' &&
      h4Frame.regime === 'TRANSITIONAL' &&
      marketStructure.latestEvent?.type === 'CHOCH_BULLISH');
  const buyCountertrend = d1Bearish || (!d1Bullish && h4HighsLows.bearishSeq);
  const minBuyRr = buyCountertrend ? 1.5 : 1.35;
  const buyRrAdequate =
    buySrc.geometryValid &&
    buySrc.riskRewardTp1 >= minBuyRr &&
    !buySrc.obstructingZoneWarning;

  const buyCriteria: ScenarioEvaluationCriterion[] = [
    {
      id: 'BUY_NEAR_SUPPORT',
      question: '1. Is price approaching a major support or demand zone?',
      met: buyNearMajorSupport,
      status: buyNearMajorSupport ? 'MET' : 'PENDING',
      evidence: `${buySrc.keyZoneLabel} (spot ${formatRawPrice(currentPrice, dp)} vs entry zone ${formatRawPrice(buySrc.entryZoneMin, dp)}–${formatRawPrice(buySrc.entryZoneMax, dp)}).`,
    },
    {
      id: 'BUY_SSL_SWEEP',
      question: '2. Has price swept liquidity below a previous low?',
      met: Boolean(sslSweptEvent),
      status: sslSweptEvent ? 'MET' : 'PENDING',
      evidence: sslSweptEvent
        ? `Confirmed ${sslSweptEvent.kind} SSL sweep at ${formatRawPrice(sslSweptEvent.originalLiquidityPrice, dp)} (${sslSweptEvent.candleTimestampUtc}).`
        : buySrc.liquiditySweepStatus,
    },
    {
      id: 'BUY_DISPLACEMENT',
      question: '3. Is there evidence of bullish displacement?',
      met: bullishBreakout.displacementConfirmed || amd.classification === 'BULLISH_DISTRIBUTION',
      status:
        bullishBreakout.displacementConfirmed || amd.classification === 'BULLISH_DISTRIBUTION'
          ? 'MET'
          : 'PENDING',
      evidence: bullishBreakout.displacementConfirmed
        ? `Bullish ${bullishBreakout.sourceTimeframe} body displacement closed cleanly upward.`
        : `No confirmed bullish displacement candle yet (AMD: ${amd.classification.replace(/_/g, ' ')}).`,
    },
    {
      id: 'BUY_M15_HL',
      question: '4. Has M15 established a higher low?',
      met: m15HlCheck.hasHigherLow,
      status:
        m15Frame.status !== 'LOADED'
          ? 'UNAVAILABLE'
          : m15HlCheck.hasHigherLow
            ? 'MET'
            : 'PENDING',
      evidence: m15Frame.status !== 'LOADED' ? 'M15 series unloaded.' : m15HlCheck.detail,
    },
    {
      id: 'BUY_BREAK_SHORT_RES',
      question: '5. Has price broken a relevant short-term resistance?',
      met: buyBrokenRes,
      status:
        bullishBreakout.classification === 'FALSE_BREAKOUT'
          ? 'FAILED'
          : buyBrokenRes
            ? 'MET'
            : 'PENDING',
      evidence: bullishBreakout.explanation,
    },
    {
      id: 'BUY_RETEST_BROKEN',
      question: '6. Has the broken level been successfully retested?',
      met: buyRetestSuccess,
      status:
        bullishBreakout.classification === 'FAILED_RETEST'
          ? 'FAILED'
          : buyRetestSuccess
            ? 'MET'
            : 'PENDING',
      evidence: buyRetestSuccess
        ? bullishBreakout.explanation
        : 'Retest of broken short-term resistance holding as flipped support has not completed yet.',
    },
    {
      id: 'BUY_H1_H4_RECOVERY',
      question: '7. Does H1 or H4 support the potential recovery?',
      met: buyH1OrH4Recovery,
      status:
        h1Frame.status !== 'LOADED' && h4Frame.status !== 'LOADED'
          ? 'UNAVAILABLE'
          : buyH1OrH4Recovery
            ? 'MET'
            : 'PENDING',
      evidence: `${describeFrame('H4', h4Frame)}; ${describeFrame('H1', h1Frame)}.`,
    },
    {
      id: 'BUY_RR',
      question: '8. Is the reward-to-risk ratio acceptable?',
      met: buyRrAdequate && !buySlExcessive && !buyPosCalc.exceedsRiskLimit,
      status:
        !buySrc.geometryValid || buySrc.riskRewardTp1 < 1.2 || buyPosCalc.exceedsRiskLimit
          ? 'FAILED'
          : buyRrAdequate && !buySlExcessive
            ? 'MET'
            : 'PENDING',
      evidence: `TP1 ${buySrc.riskRewardTp1.toFixed(2)}R (${buyCountertrend ? 'min 1.50R countertrend' : 'min 1.35R'}) / TP2 ${buySrc.riskRewardTp2.toFixed(2)}R. ${buySrc.obstructingZoneWarning ?? (buyPosCalc.exceedsRiskLimit ? buyPosCalc.warning ?? 'Risk limit exceeded.' : '')}`.trim(),
    },
  ];

  // Stricter countertrend rule: when D1 or H4 is bearish, BUY requires M15 HL + broken short-term resistance + retest/displacement + H1/H4 recovery + >= 1.5R
  const buyStrictConfirmed = buyCountertrend
    ? m15HlCheck.hasHigherLow &&
      buyBrokenRes &&
      (buyRetestSuccess || bullishBreakout.displacementConfirmed) &&
      buyH1OrH4Recovery &&
      buyRrAdequate &&
      buySrc.m15ConfirmationStatus === 'CONFIRMED'
    : buySrc.m15ConfirmationStatus === 'CONFIRMED' &&
      (h4HighsLows.bullishSeq || marketStructure.confirmedBias === 'BULLISH' || buyH1OrH4Recovery) &&
      buyRrAdequate;

  const buyInvalidated =
    currentPrice <= buySrc.invalidationLevel || !buySrc.geometryValid;

  const buyBlocks: string[] = [];
  if (isStaleOrMissing && dataWarning) buyBlocks.push(dataWarning);
  if (buyInvalidated) {
    buyBlocks.push(
      `Price (${formatRawPrice(currentPrice, dp)}) breached or invalidated BUY floor (${formatRawPrice(buySrc.invalidationLevel, dp)}).`
    );
  }
  if (buyCountertrend && (!m15HlCheck.hasHigherLow || !buyBrokenRes)) {
    buyBlocks.push('Countertrend BUY requires closed M15 higher low + short-term resistance break & retest.');
  } else if (buySrc.m15ConfirmationStatus !== 'CONFIRMED') {
    buyBlocks.push('Missing completed M15 bullish BOS, reclaim, or support rejection confirmation.');
  }
  if (buySrc.obstructingZoneWarning) buyBlocks.push(buySrc.obstructingZoneWarning);
  if (!buyRrAdequate) buyBlocks.push(`TP1 R:R (${buySrc.riskRewardTp1.toFixed(2)}R) below ${minBuyRr.toFixed(2)}R requirement.`);
  if (buySlExcessive) buyBlocks.push(`Stop-loss distance (${formatRawPrice(buySrc.riskDistancePrice, dp)}) exceeds 2.75× H4 ATR.`);
  if (buyPosCalc.exceedsRiskLimit && buyPosCalc.warning) buyBlocks.push(buyPosCalc.warning);
  if (economicNewsFilter.exposureStatus === 'BLOCKED_HIGH_RISK') {
    buyBlocks.push(economicNewsFilter.confirmationUnreliableReason ?? 'High-impact news restriction active.');
  }

  const buyCanConfirm =
    !isStaleOrMissing &&
    !buyInvalidated &&
    buyNearMajorSupport &&
    buyRrAdequate &&
    !buySlExcessive &&
    !buyPosCalc.exceedsRiskLimit &&
    economicNewsFilter.exposureStatus !== 'BLOCKED_HIGH_RISK' &&
    buyStrictConfirmed &&
    (buyCountertrend || tradeSetup.decision === 'BUY_CONDITIONAL');

  const buyMetCount = buyCriteria.filter((c) => c.met).length;
  const buyStatus: ScenarioLifecycleStatus = buyInvalidated
    ? 'INVALIDATED'
    : buyCanConfirm
      ? 'CONFIRMED'
      : buyMetCount >= 4 && !buySlExcessive
        ? 'DEVELOPING'
        : 'WAITING';

  const buyConfidence: Part6DirectionalScenario['confidence'] =
    buyStatus === 'INVALIDATED' || buyBlocks.some((b) => b.includes('Risk') || b.includes('High-impact') || b.includes('Unreliable') || b.includes('STALE'))
      ? 'BLOCKED'
      : buyStatus === 'CONFIRMED'
        ? buyCountertrend
          ? 'MODERATE'
          : buyMetCount >= 6
            ? 'HIGH'
            : 'MODERATE'
        : buyStatus === 'DEVELOPING'
          ? 'MODERATE'
          : 'LOW';

  const buyMatchedTriggers: string[] = [];
  if (bullishBreakout.classification === 'LIQUIDITY_SWEEP' || sslSweptEvent) {
    buyMatchedTriggers.push('Liquidity sweep followed by bullish displacement');
  }
  if (buyNearMajorSupport && (bullishBreakout.displacementConfirmed || buySrc.m15ConfirmationStatus === 'CONFIRMED')) {
    buyMatchedTriggers.push('Support rejection');
  }
  if (buyBrokenRes && buyRetestSuccess) {
    buyMatchedTriggers.push('Break of resistance followed by successful retest');
  }
  if (buyH1OrH4Recovery && m15HlCheck.hasHigherLow) {
    buyMatchedTriggers.push('Bullish market structure confirmation');
  }

  const buyTargetedLiq = sslSweptEvent
    ? `Swept ${sslSweptEvent.kind === 'SSL' ? 'SSL' : `${sslSweptEvent.kind} SSL`} @ ${formatRawPrice(sslSweptEvent.originalLiquidityPrice, dp)}; target BSL draw @ ${liquidity.nearestOverheadBsl ? formatRawPrice(liquidity.nearestOverheadBsl.price, dp) : formatRawPrice(buySrc.tp1, dp)}`
    : `${liquidity.nearestUnderlyingSsl ? `Underlying SSL watch @ ${formatRawPrice(liquidity.nearestUnderlyingSsl.price, dp)} -> ` : ''}Target BSL @ ${liquidity.nearestOverheadBsl ? formatRawPrice(liquidity.nearestOverheadBsl.price, dp) : formatRawPrice(buySrc.tp1, dp)}`;

  const buyAmd = buildScenarioAmdLiquidityDetail({
    direction: 'BUY',
    decimalPlaces: dp,
    amd,
    liquidity,
    breakoutRetest: bullishBreakout,
    sweepMatched: Boolean(sslSweptEvent),
    sweepText: sslSweptEvent
      ? `SSL sweep at ${formatRawPrice(sslSweptEvent.originalLiquidityPrice, dp)} occurred.`
      : '',
  });

  const buyExplanation =
    buyStatus === 'CONFIRMED'
      ? `${buyCountertrend ? 'Countertrend BUY recovery confirmed' : 'Bullish setup confirmed'} at ${buySrc.keyZoneLabel}: ${buyMatchedTriggers.join(' + ') || 'validated bullish trigger'} with TP1 at ${formatRawPrice(buySrc.tp1, dp)} (${buySrc.riskRewardTp1.toFixed(2)}R).`
      : buyStatus === 'INVALIDATED'
        ? `Bullish scenario is INVALIDATED below ${formatRawPrice(buySrc.invalidationLevel, dp)}. Wait for a new higher low / demand structure to form.`
        : `${buyCountertrend ? 'COUNTERTREND BUY WATCH: Even with broader D1/H4 bearish pressure, a rebound setup develops if price holds support/sweeps SSL, establishes an M15 higher low, breaks short-term resistance and holds the retest (' + buyMetCount + '/8 checks).' : 'Bullish continuation plan: awaiting support hold or confirmed resistance breakout + retest (' + buyMetCount + '/8 checks).'}`;

  const buyScenario: Part6DirectionalScenario = Object.freeze({
    id: 'BUY',
    title: 'SCENARIO B — BUY OPPORTUNITY',
    direction: 'BUY',
    status: buyStatus,
    confidence: buyConfidence,
    directionalBias: 'BULLISH',
    isCountertrend: buyCountertrend,
    countertrendLabel: buyCountertrend
      ? `COUNTERTREND SETUP (${d1Bearish ? 'D1 Bearish' : 'H4 Bearish'}) — stricter M15 HL + resistance break & retest + >=1.5R required`
      : null,
    matchedTriggerTypes: Object.freeze(buyMatchedTriggers),
    explanation: buyExplanation,
    relevantZoneLabel: buySrc.keyZoneLabel,
    relevantZoneRange: supportResistance.nearestSupport
      ? {
          low: supportResistance.nearestSupport.zoneLow,
          high: supportResistance.nearestSupport.zoneHigh,
        }
      : { low: buySrc.entryZoneMin, high: buySrc.entryZoneMax },
    targetedLiquidityLevel: buyTargetedLiq,
    criteriaChecks: Object.freeze(buyCriteria),
    criteriaMetCount: buyMetCount,
    confirmationRequired: buyCountertrend
      ? `COUNTERTREND CONFIRMATION: Establish closed M15 higher low, close decisively above short-term resistance inside/above ${formatRawPrice(buySrc.entryZoneMin, dp)}–${formatRawPrice(buySrc.entryZoneMax, dp)}, and hold the retest above ${formatRawPrice(buySrc.invalidationLevel, dp)}.`
      : buySrc.confirmationRequired,
    entryZone: {
      min: buySrc.entryZoneMin,
      max: buySrc.entryZoneMax,
      reference: buySrc.entryReferencePrice,
    },
    stopLoss: {
      price: buySrc.stopLoss,
      reasoning: `Placed below structural demand/protected swing low (${formatRawPrice(buySrc.invalidationLevel, dp)}) plus ATR buffer to absorb routine liquidity wicks.`,
      distancePrice: buySrc.riskDistancePrice,
      excessiveDistance: buySlExcessive,
    },
    takeProfits: {
      tp1: buySrc.tp1,
      tp2: buySrc.tp2,
      tp3: buySrc.tp3,
      rr1: buySrc.riskRewardTp1,
      rr2: buySrc.riskRewardTp2,
      rr3: buySrc.riskRewardTp3,
      spotRr1: buySrc.riskRewardAtSpot ?? null,
    },
    invalidation: {
      level: buySrc.invalidationLevel,
      condition: buySrc.invalidationReason,
      breached: buyInvalidated,
    },
    breakoutRetest: bullishBreakout,
    amdLiquidity: buyAmd,
    positionCalculation: buyPosCalc,
    score: buySrc.evidenceScore,
    timeframeAlignment: {
      d1: describeFrame('D1', d1Frame),
      h4: describeFrame('H4', h4Frame),
      h1: describeFrame('H1', h1Frame),
      m15: describeFrame('M15', m15Frame),
    },
    blockingReasons: Object.freeze(buyBlocks),
    sourceScenario: buySrc,
  });

  // =========================================================================
  // SCENARIO C — WAIT / NO TRADE EVALUATOR (All 9 Triggers)
  // =========================================================================
  const betweenSrNoSetup =
    (marketStructure.regime === 'RANGING' ||
      (supportResistance.nearestSupport !== null &&
        supportResistance.nearestResistance !== null &&
        currentPrice > supportResistance.nearestSupport.zoneHigh + safeAtrM15 * 0.5 &&
        currentPrice < supportResistance.nearestResistance.zoneLow - safeAtrM15 * 0.5 &&
        sellStatus !== 'CONFIRMED' &&
        buyStatus !== 'CONFIRMED'));

  const conflictingStructure =
    multiTimeframe.disagreementAnalysis?.classification === 'GENUINE_STRUCTURAL_CONFLICT' ||
    (d1Frame.status === 'LOADED' &&
      h4Frame.status === 'LOADED' &&
      d1Frame.trendDirection !== 'NEUTRAL' &&
      h4Frame.trendDirection !== 'NEUTRAL' &&
      d1Frame.trendDirection !== h4Frame.trendDirection);

  const noLiquidityConfirmation = !bslSweptEvent && !sslSweptEvent;
  const unconfirmedBreakout =
    bullishBreakout.classification === 'POTENTIAL_BREAKOUT' ||
    bullishBreakout.classification === 'FALSE_BREAKOUT' ||
    bearishBreakout.classification === 'POTENTIAL_BREAKOUT' ||
    bearishBreakout.classification === 'FALSE_BREAKOUT';
  const incompleteRetest =
    (bullishBreakout.candleCloseBeyond && !bullishBreakout.retestOccurred) ||
    (bearishBreakout.candleCloseBeyond && !bearishBreakout.retestOccurred) ||
    bullishBreakout.classification === 'FAILED_RETEST' ||
    bearishBreakout.classification === 'FAILED_RETEST';

  const excessiveSl = sellSlExcessive && buySlExcessive;
  const insufficientRr =
    (!sellRrAdequate || sellPosCalc.exceedsRiskLimit) &&
    (!buyRrAdequate || buyPosCalc.exceedsRiskLimit);

  const waitConditions: Part6WaitConditionItem[] = [
    {
      code: 'CONSOLIDATING_BETWEEN_SR',
      label: 'Between Major S&R Levels Without Setup',
      active: betweenSrNoSetup,
      detail: betweenSrNoSetup
        ? `Spot (${formatRawPrice(currentPrice, dp)}) is mid-range between support (${supportResistance.nearestSupport ? formatRawPrice(supportResistance.nearestSupport.zoneHigh, dp) : '—'}) and resistance (${supportResistance.nearestResistance ? formatRawPrice(supportResistance.nearestResistance.zoneLow, dp) : '—'}).`
        : 'Price is near a boundary or in structural move.',
    },
    {
      code: 'CONFLICTING_STRUCTURE',
      label: 'Conflicting Timeframe Structure',
      active: conflictingStructure,
      detail: conflictingStructure
        ? `Timeframe disagreement active: ${multiTimeframe.disagreementAnalysis?.label ?? `${d1Frame.trendDirection} D1 vs ${h4Frame.trendDirection} H4`}.`
        : 'Timeframes are not in severe structural opposition.',
    },
    {
      code: 'MISSING_LIQUIDITY',
      label: 'No Liquidity Confirmation',
      active: noLiquidityConfirmation,
      detail: noLiquidityConfirmation
        ? 'Neither overhead BSL sweep nor underlying SSL sweep has printed recently.'
        : `Recent ${bslSweptEvent ? 'BSL' : 'SSL'} sweep logged.`,
    },
    {
      code: 'UNCONFIRMED_BREAKOUT',
      label: 'Breakout Unconfirmed / False Breakout',
      active: unconfirmedBreakout,
      detail: unconfirmedBreakout
        ? bullishBreakout.classification === 'FALSE_BREAKOUT' || bearishBreakout.classification === 'FALSE_BREAKOUT'
          ? 'Recent wick breakout closed back inside range (false breakout).'
          : 'Breakout candle close lacks displacement or follow-through.'
        : 'No false/pending breakout state active.',
    },
    {
      code: 'INCOMPLETE_RETEST',
      label: 'Retest Incomplete / Failed',
      active: incompleteRetest,
      detail: incompleteRetest
        ? 'Breakout or breakdown has not completed a clean holding retest yet.'
        : 'No incomplete retest pending.',
    },
    {
      code: 'EXCESSIVE_SL_DISTANCE',
      label: 'Excessive Stop-Loss Distance',
      active: excessiveSl || sellPosCalc.exceedsRiskLimit || buyPosCalc.exceedsRiskLimit,
      detail:
        excessiveSl || sellPosCalc.exceedsRiskLimit || buyPosCalc.exceedsRiskLimit
          ? `One or both setups exceed stop-distance (2.75× H4 ATR) or configured risk/drawdown limit.`
          : 'Stop-loss distances sit within configured risk tolerances.',
    },
    {
      code: 'INSUFFICIENT_RR',
      label: 'Insufficient Reward-to-Risk / Barrier',
      active: insufficientRr,
      detail: insufficientRr
        ? `Neither direction cleanly achieves minimum structural R:R without opposing barrier obstruction.`
        : `At least one direction offers >= 1.35R structural runway (SELL ${sellSrc.riskRewardTp1.toFixed(2)}R / BUY ${buySrc.riskRewardTp1.toFixed(2)}R).`,
    },
    {
      code: 'HIGH_IMPACT_NEWS',
      label: 'Major Economic News Uncertainty',
      active: economicNewsFilter.exposureStatus === 'BLOCKED_HIGH_RISK',
      detail: economicNewsFilter.warningMessage,
    },
    {
      code: 'INSUFFICIENT_OR_STALE_DATA',
      label: 'Insufficient or Stale Market Data',
      active: isStaleOrMissing,
      detail: dataWarning ?? 'All required market feeds are reliable.',
    },
  ];

  const isWaitActive = sellStatus !== 'CONFIRMED' && buyStatus !== 'CONFIRMED';

  const levelToBreakOrDefend = [
    supportResistance.nearestResistance
      ? `Resistance ${formatRawPrice(supportResistance.nearestResistance.zoneLow, dp)}–${formatRawPrice(supportResistance.nearestResistance.zoneHigh, dp)}`
      : `Ceiling ${formatRawPrice(sellSrc.invalidationLevel, dp)}`,
    supportResistance.nearestSupport
      ? `Support ${formatRawPrice(supportResistance.nearestSupport.zoneLow, dp)}–${formatRawPrice(supportResistance.nearestSupport.zoneHigh, dp)}`
      : `Floor ${formatRawPrice(buySrc.invalidationLevel, dp)}`,
  ].join(' vs. ');

  const activeWaitLabels = waitConditions.filter((w) => w.active).map((w) => w.label);
  const waitGateMissing = waitConditions
    .filter((w) => w.active)
    .map((w) => `${w.label}: ${w.detail}`);
  const directionalBlockItems = isWaitActive
    ? Array.from(
        new Set([
          ...buyBlocks.map((b) => `BUY gate: ${b}`),
          ...sellBlocks.map((s) => `SELL gate: ${s}`),
        ])
      )
    : [];
  const combinedMissingConfirmations =
    waitGateMissing.length > 0
      ? waitGateMissing
      : directionalBlockItems.length > 0
        ? directionalBlockItems
        : isWaitActive
          ? ['Closed-candle entry trigger and multi-timeframe alignment remain incomplete.']
          : [];

  const buyActivationTrigger = `Confirm closed M15 bullish rejection, breakout above ${supportResistance.nearestResistance ? formatRawPrice(supportResistance.nearestResistance.zoneHigh, dp) : formatRawPrice(buySrc.entryZoneMax, dp)} followed by successful retest, or SSL sweep + higher low holding above ${formatRawPrice(buySrc.invalidationLevel, dp)}.`;
  const sellActivationTrigger = `Confirm closed M15 bearish BOS / rejection inside ${formatRawPrice(sellSrc.entryZoneMin, dp)}–${formatRawPrice(sellSrc.entryZoneMax, dp)}, BSL sweep + displacement, or break below ${supportResistance.nearestSupport ? formatRawPrice(supportResistance.nearestSupport.zoneLow, dp) : formatRawPrice(sellSrc.entryZoneMin, dp)} followed by a failed bullish retest holding below ${formatRawPrice(sellSrc.invalidationLevel, dp)}.`;

  const whyNoTrade = !isWaitActive
    ? `${sellStatus === 'CONFIRMED' ? 'SELL' : 'BUY'} scenario currently meets mandatory confirmation gates (keep Scenario C on standby if invalidated).`
    : isStaleOrMissing
      ? `WAIT. ${dataWarning ?? 'Market data is insufficient or stale.'}`
      : economicNewsFilter.exposureStatus === 'BLOCKED_HIGH_RISK'
        ? `WAIT. ${economicNewsFilter.confirmationUnreliableReason ?? 'High-impact macro news event active.'} Do not chase confirmation until volatility normalizes.`
        : `WAIT. ${activeWaitLabels.slice(0, 3).join(', ') || directionalBlockItems[0] || 'Entry confirmation incomplete'}. Price is at ${formatRawPrice(currentPrice, dp)} between ${levelToBreakOrDefend}; no confirmed closed-candle trigger justifies immediate execution.`;

  const waitScenario: Part6WaitScenario = Object.freeze({
    status: isWaitActive ? 'CONFIRMED' : 'WAITING',
    isActiveWait: isWaitActive,
    whyNoTrade,
    levelToBreakOrDefend,
    missingConfirmation: Object.freeze(combinedMissingConfirmations),
    buyActivationTrigger,
    sellActivationTrigger,
    waitConditions: Object.freeze(waitConditions),
  });

  // =========================================================================
  // SCENARIO COMPARISON (Exact 9 Criteria + Do Not Force Winner)
  // =========================================================================
  const statusWeight = (st: ScenarioLifecycleStatus): number =>
    st === 'CONFIRMED' ? 4 : st === 'DEVELOPING' ? 3 : st === 'WAITING' ? 2 : 0;

  const buyEdgeScore = statusWeight(buyStatus) * 10 + buyMetCount + (buyCanConfirm ? 20 : 0);
  const sellEdgeScore = statusWeight(sellStatus) * 10 + sellMetCount + (sellCanConfirm ? 20 : 0);

  let strongerScenario: 'BUY' | 'SELL' | 'NEUTRAL' = 'NEUTRAL';
  if (buyStatus === 'CONFIRMED' && sellStatus !== 'CONFIRMED') {
    strongerScenario = 'BUY';
  } else if (sellStatus === 'CONFIRMED' && buyStatus !== 'CONFIRMED') {
    strongerScenario = 'SELL';
  } else if (
    (buyMetCount >= 4 || sellMetCount >= 4) &&
    Math.abs(buyEdgeScore - sellEdgeScore) >= 4
  ) {
    strongerScenario = buyEdgeScore > sellEdgeScore ? 'BUY' : 'SELL';
  }

  const comparisonTable: Part6ScenarioComparisonRow[] = [
    {
      criteria: 'D1 alignment',
      buyValue: d1Frame.status !== 'LOADED' ? 'UNLOADED' : `${d1Frame.trendDirection} (${buyCountertrend && d1Bearish ? 'Countertrend' : d1Bullish ? 'Aligned' : 'Neutral'})`,
      sellValue: d1Frame.status !== 'LOADED' ? 'UNLOADED' : `${d1Frame.trendDirection} (${sellCountertrend && d1Bullish ? 'Countertrend' : d1Bearish ? 'Aligned' : 'Neutral'})`,
      edge: d1Bullish && !d1Bearish ? 'BUY' : d1Bearish && !d1Bullish ? 'SELL' : 'TIE',
    },
    {
      criteria: 'H4 structure',
      buyValue: describeFrame('H4', h4Frame),
      sellValue: describeFrame('H4', h4Frame),
      edge: h4HighsLows.bullishSeq ? 'BUY' : h4HighsLows.bearishSeq ? 'SELL' : 'TIE',
    },
    {
      criteria: 'H1 confirmation',
      buyValue: describeFrame('H1', h1Frame),
      sellValue: describeFrame('H1', h1Frame),
      edge:
        h1Frame.status === 'LOADED'
          ? h1Frame.trendDirection === 'BULLISH'
            ? 'BUY'
            : h1Frame.trendDirection === 'BEARISH'
              ? 'SELL'
              : 'TIE'
          : 'TIE',
    },
    {
      criteria: 'M15 confirmation',
      buyValue: `${buySrc.m15ConfirmationStatus} · ${bullishBreakout.statusLabel}`,
      sellValue: `${sellSrc.m15ConfirmationStatus} · ${bearishBreakout.statusLabel}`,
      edge:
        buySrc.m15ConfirmationStatus === 'CONFIRMED' && sellSrc.m15ConfirmationStatus !== 'CONFIRMED'
          ? 'BUY'
          : sellSrc.m15ConfirmationStatus === 'CONFIRMED' && buySrc.m15ConfirmationStatus !== 'CONFIRMED'
            ? 'SELL'
            : 'TIE',
    },
    {
      criteria: 'Entry zone',
      buyValue: `${formatRawPrice(buySrc.entryZoneMin, dp)}–${formatRawPrice(buySrc.entryZoneMax, dp)} (Ref ${formatRawPrice(buySrc.entryReferencePrice, dp)})`,
      sellValue: `${formatRawPrice(sellSrc.entryZoneMin, dp)}–${formatRawPrice(sellSrc.entryZoneMax, dp)} (Ref ${formatRawPrice(sellSrc.entryReferencePrice, dp)})`,
      edge:
        buyNearMajorSupport && !sellNearZone ? 'BUY' : sellNearZone && !buyNearMajorSupport ? 'SELL' : 'TIE',
    },
    {
      criteria: 'Stop loss',
      buyValue: `${formatRawPrice(buySrc.stopLoss, dp)} (dist ${formatRawPrice(buySrc.riskDistancePrice, dp)})`,
      sellValue: `${formatRawPrice(sellSrc.stopLoss, dp)} (dist ${formatRawPrice(sellSrc.riskDistancePrice, dp)})`,
      edge:
        !buyPosCalc.exceedsRiskLimit && sellPosCalc.exceedsRiskLimit
          ? 'BUY'
          : !sellPosCalc.exceedsRiskLimit && buyPosCalc.exceedsRiskLimit
            ? 'SELL'
            : 'TIE',
    },
    {
      criteria: 'Targets',
      buyValue: `TP1 ${formatRawPrice(buySrc.tp1, dp)} · TP2 ${formatRawPrice(buySrc.tp2, dp)}${buySrc.tp3 ? ` · TP3 ${formatRawPrice(buySrc.tp3, dp)}` : ''}`,
      sellValue: `TP1 ${formatRawPrice(sellSrc.tp1, dp)} · TP2 ${formatRawPrice(sellSrc.tp2, dp)}${sellSrc.tp3 ? ` · TP3 ${formatRawPrice(sellSrc.tp3, dp)}` : ''}`,
      edge: 'TIE',
    },
    {
      criteria: 'Risk-to-reward',
      buyValue: `${buySrc.riskRewardTp1.toFixed(2)}R / ${buySrc.riskRewardTp2.toFixed(2)}R${buySrc.riskRewardTp3 ? ` / ${buySrc.riskRewardTp3.toFixed(2)}R` : ''}`,
      sellValue: `${sellSrc.riskRewardTp1.toFixed(2)}R / ${sellSrc.riskRewardTp2.toFixed(2)}R${sellSrc.riskRewardTp3 ? ` / ${sellSrc.riskRewardTp3.toFixed(2)}R` : ''}`,
      edge:
        buySrc.riskRewardTp1 > sellSrc.riskRewardTp1 + 0.15
          ? 'BUY'
          : sellSrc.riskRewardTp1 > buySrc.riskRewardTp1 + 0.15
            ? 'SELL'
            : 'TIE',
    },
    {
      criteria: 'Setup status',
      buyValue: `${buyStatus} (${buyMetCount}/8 · ${buyConfidence})`,
      sellValue: `${sellStatus} (${sellMetCount}/8 · ${sellConfidence})`,
      edge:
        statusWeight(buyStatus) > statusWeight(sellStatus)
          ? 'BUY'
          : statusWeight(sellStatus) > statusWeight(buyStatus)
            ? 'SELL'
            : 'TIE',
    },
  ];

  const comparisonSummary =
    strongerScenario === 'NEUTRAL'
      ? `Both BUY (${buyMetCount}/8 · ${buyStatus}) and SELL (${sellMetCount}/8 · ${sellStatus}) remain weak, conflicted, or unconfirmed. Capital preservation favours WAIT — neither direction earns an active edge.`
      : strongerScenario === 'SELL'
        ? `SELL holds stronger technical evidence (${sellMetCount}/8 · ${sellStatus}) over BUY (${buyMetCount}/8 · ${buyStatus})${sellStatus === 'CONFIRMED' ? ' and clears confirmation & risk gates.' : ', though final confirmation remains pending before entry.'}`
        : `BUY holds stronger technical evidence (${buyMetCount}/8 · ${buyStatus}) over SELL (${sellMetCount}/8 · ${sellStatus})${buyStatus === 'CONFIRMED' ? ' and clears confirmation & risk gates.' : ', though final confirmation remains pending before entry.'}`;

  // =========================================================================
  // 8-LINE FINAL TRADING CONCLUSION (Part 6 §11 Exact Structure)
  // =========================================================================
  const overallMarketDirection: Part6FinalConclusion['overallMarketDirection'] =
    d1Bearish && (h4HighsLows.bearishSeq || marketStructure.confirmedBias === 'BEARISH')
      ? 'Bearish'
      : d1Bullish && (h4HighsLows.bullishSeq || marketStructure.confirmedBias === 'BULLISH')
        ? 'Bullish'
        : h4HighsLows.bearishSeq
          ? 'Bearish'
          : h4HighsLows.bullishSeq
            ? 'Bullish'
            : 'Neutral';

  const finalAction: Part6FinalConclusion['finalAction'] =
    buyStatus === 'CONFIRMED'
      ? 'BUY SETUP CONFIRMED'
      : sellStatus === 'CONFIRMED'
        ? 'SELL SETUP CONFIRMED'
        : 'WAIT FOR CONFIRMATION';

  const strongerLabel: Part6FinalConclusion['strongerScenario'] =
    finalAction === 'BUY SETUP CONFIRMED'
      ? 'BUY'
      : finalAction === 'SELL SETUP CONFIRMED'
        ? 'SELL'
        : strongerScenario === 'NEUTRAL' || isStaleOrMissing || economicNewsFilter.exposureStatus === 'BLOCKED_HIGH_RISK'
          ? 'WAIT'
          : strongerScenario === 'BUY' && buyStatus === 'DEVELOPING'
            ? 'BUY'
            : strongerScenario === 'SELL' && sellStatus === 'DEVELOPING'
              ? 'SELL'
              : 'WAIT';

  const riskWarningParts: string[] = [];
  if (dataWarning) riskWarningParts.push(dataWarning);
  if (economicNewsFilter.confirmationUnreliableReason) {
    riskWarningParts.push(economicNewsFilter.confirmationUnreliableReason);
  } else {
    riskWarningParts.push(economicNewsFilter.warningMessage);
  }
  if (sellPosCalc.exceedsRiskLimit || buyPosCalc.exceedsRiskLimit) {
    riskWarningParts.push(
      sellPosCalc.warning ?? buyPosCalc.warning ?? 'Configured risk limit warning active.'
    );
  } else if (!sellPosCalc.isBrokerVerified) {
    riskWarningParts.push('Using unverified default broker contract spec until confirmed in Risk Desk.');
  }

  const finalConclusion: Part6FinalConclusion = Object.freeze({
    overallMarketDirection,
    strongerScenario: strongerLabel,
    why: `${comparisonSummary} H4=${h4Frame.status === 'LOADED' ? h4Frame.regime : marketStructure.regime}; AMD=${amd.classification.replace(/_/g, ' ')}; MTF=${multiTimeframe.disagreementAnalysis?.label ?? multiTimeframe.coverageStatus.replace(/_/g, ' ')}.`,
    buyTrigger: buyActivationTrigger,
    sellTrigger: sellActivationTrigger,
    invalidation: `BUY invalidates below ${formatRawPrice(buySrc.invalidationLevel, dp)}; SELL invalidates above ${formatRawPrice(sellSrc.invalidationLevel, dp)}.`,
    riskWarning: riskWarningParts.join(' '),
    finalAction,
  });

  return Object.freeze({
    symbol: input.symbol,
    timeframe: input.timeframe,
    generatedAtUtc,
    generatedAtCat,
    snapshotFingerprint: tradeSetup.snapshotFingerprint,
    dataState: Object.freeze({
      isReliable: !isStaleOrMissing,
      isStaleOrMissing,
      operationalLabel: input.operationalLabel ?? input.dataFreshnessLabel,
      warning: dataWarning,
    }),
    sellScenario,
    buyScenario,
    waitScenario,
    comparisonTable: Object.freeze(comparisonTable),
    strongerScenario,
    comparisonSummary,
    breakoutRetestOverview: Object.freeze({
      bullish: bullishBreakout,
      bearish: bearishBreakout,
    }),
    economicNewsFilter,
    finalConclusion,
  });
}

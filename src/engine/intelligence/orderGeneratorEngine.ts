import type { CandleStick, MarketCategory, RiskSettings, TimeframeCode, TradeRecord } from '../../types/argon';
import {
  calculateOpenTradesExposure,
  calculateVerifiedPositionSize,
  computeSharedRiskReward,
  formatRawPrice,
  getDefaultBrokerSpec,
  validateDirectionalTradeGeometry,
} from '../calculations';
import type { ActiveStrategyDeploymentRecord, StrategyVersion } from '../strategyLab/types';
import {
  auditStopLossAgainstLiquidityPools,
  buildMultiTimeframeMarketMechanics,
} from './marketMechanicsEngine';
import type {
  AmdAnalysis,
  BreakoutAndLiquidityGuardAudit,
  BrokerSpecificationProfile,
  ExternalPendingOrder,
  ExternalPendingOrderEvaluation,
  IntelligentOrderGeneratorReport,
  IntelligentTradeOrderPlan,
  LiquidityAnalysis,
  MarketStructureAnalysis,
  MultiTimeframeAnalysis,
  MultiTimeframeMarketMechanics,
  OpportunityDetectionMode,
  OrderGeneratorStage,
  OrderMonitoringAlertTrigger,
  OrderQualityCriterion,
  OrderRecommendationJournalEntry,
  OrderSetupClassification,
  Part6DirectionalScenario,
  Part6TradingScenariosReport,
  PendingOrderType,
  RuleABreakoutAudit,
  RuleBLiquiditySweepAudit,
  RuleCMarketStructureShiftAudit,
  RuleDDuplicateExposureAudit,
  SupportResistanceAnalysis,
  TradeSetupEvaluation,
} from './types';

function formatCatTimestamp(epochMs: number): string {
  const d = new Date(epochMs + 2 * 3_600_000);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${y}-${mo}-${da} ${hh}:${mm} CAT`;
}

function formatUtcTimestamp(epochMs: number): string {
  return `${new Date(epochMs).toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

export function createDefaultExternalPendingOrders(): ExternalPendingOrder[] {
  return [
    {
      id: 'ext_mt5_buy_stop_3630_20261222',
      symbol: 'XAU/USD',
      orderType: 'BUY_STOP',
      entryPrice: 3630,
      stopLoss: 3608,
      takeProfit: null,
      takeProfitStatus: 'UNCONFIRMED',
      lotSize: null,
      lotSizeVerified: false,
      resistanceBandMin: 3608,
      resistanceBandMax: 3630,
      source: 'USER_CONFIRMED_MT5',
      createdAtUtc: '2026-12-22 00:00:00 UTC',
      notes:
        'User-confirmed active MT5 BUY STOP (Entry 3630, SL 3608). TP not confirmed in trade details; verify exact lot size from MT5 terminal. Duplicate BUY STOP generation suppressed.',
      active: true,
    },
  ];
}

export function createInitialOrderRecommendationJournal(): OrderRecommendationJournalEntry[] {
  return [
    {
      id: 'lesson_20261222_failed_bearish_breakout',
      recommendationHash: 'lesson_20261222_xau_sell_stop_3572',
      recordedAtUtc: '2026-12-22 08:00 UTC',
      recordedAtCat: '2026-12-22 10:00 CAT',
      symbol: 'XAU/USD',
      stage: 'SELL',
      opportunityMode: 'AGGRESSIVE',
      setupClassification: 'INVALIDATED_SETUP',
      orderType: 'SELL_STOP',
      direction: 'SELL',
      currentPrice: 3577,
      entryPrice: 3572,
      stopLoss: 3593,
      tp1: 3550,
      tp2: 3553,
      tp3: null,
      lotSizeLots: 0.02,
      monetaryRiskUsd: 42,
      isBrokerVerified: true,
      strategyId: 'historical_lesson_20261222',
      strategyName: 'Pre-Rule A/B/C/D/E Duplicate SELL STOP',
      strategyVersion: 'lesson-2026-12-22',
      isExperimentalPreview: false,
      confidenceScore: 35,
      marketConditionsSummary:
        'Support ~3577 broke down to 3568 (SSL sweep), buyers entered, reclaimed 3577, broke above 3588 (bullish CHoCH), and recovered toward 3598.',
      technicalJustification:
        'Recorded historical lesson (2 × 0.01 SELL STOP @ 3572, SL 3593, TP 3550 & 3553): Failed bearish breakout / sell-side liquidity sweep followed by bullish displacement. Led to mandatory Rules A–E and 5-question H4/H1/M15 mechanics.',
      whatChangedFromPrevious: 'Initial baseline lesson record seeded from 22 Dec 2026 realised trade history.',
      userDecision: 'ACCEPTED',
      outcome: 'LOSS',
      realizedPnlUsd: -42,
      outcomeNotes:
        'Combined realised loss -$42 across 2 duplicate 0.01-lot SELL STOP entries. Do not optimize from 1 trade alone — validate new confirmation rules across >=30 OOS backtest trades.',
      isHistoricalLessonSeed: true,
      lessonTag: 'FAILED_BEARISH_BREAKOUT_SSL_SWEEP_RECLAIM',
    },
  ];
}

export interface OrderGeneratorInput {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly currentPrice: number;
  readonly decimalPlaces: number;
  readonly category: MarketCategory;
  readonly dataReliable: boolean;
  readonly operationalLabel: string;
  readonly atrH4: number;
  readonly atrH1: number;
  readonly atrM15: number;
  readonly ema20: number | null;
  readonly ema50: number | null;
  readonly marketStructure: MarketStructureAnalysis;
  readonly supportResistance: SupportResistanceAnalysis;
  readonly liquidity: LiquidityAnalysis;
  readonly amd: AmdAnalysis;
  readonly multiTimeframe: MultiTimeframeAnalysis;
  readonly tradeSetup: TradeSetupEvaluation;
  readonly tradingScenarios: Part6TradingScenariosReport;
  readonly marketMechanics?: MultiTimeframeMarketMechanics;
  readonly h4Candles?: ReadonlyArray<CandleStick>;
  readonly h1Candles?: ReadonlyArray<CandleStick>;
  readonly m15Candles?: ReadonlyArray<CandleStick>;
  readonly riskSettings?: RiskSettings;
  readonly brokerSpec?: BrokerSpecificationProfile;
  readonly openTrades?: ReadonlyArray<
    Pick<TradeRecord, 'symbol' | 'entryPrice' | 'stopLoss' | 'lotSize' | 'status'>
  >;
  readonly externalPendingOrders?: ReadonlyArray<ExternalPendingOrder>;
  readonly opportunityMode?: OpportunityDetectionMode;
  readonly activeStrategy?: ActiveStrategyDeploymentRecord | null;
  readonly previewStrategy?: StrategyVersion | null;
  readonly referenceTimeMs?: number;
}

const DEFAULT_RISK_SETTINGS_FALLBACK: RiskSettings = {
  id: 'default_risk_settings',
  accountBalance: 50000,
  riskPercent: 1.0,
  leverage: 100,
  maxDailyDrawdownPercent: 4.0,
};

function orderTypeDisplayLabel(ot: PendingOrderType): 'BUY STOP' | 'BUY LIMIT' | 'SELL STOP' | 'SELL LIMIT' {
  switch (ot) {
    case 'BUY_STOP':
      return 'BUY STOP';
    case 'BUY_LIMIT':
      return 'BUY LIMIT';
    case 'SELL_STOP':
      return 'SELL STOP';
    case 'SELL_LIMIT':
      return 'SELL LIMIT';
  }
}

function classifyOrderType(params: {
  readonly direction: 'BUY' | 'SELL';
  readonly currentPrice: number;
  readonly entryPrice: number;
  readonly entryZoneMin: number;
  readonly entryZoneMax: number;
  readonly atr: number;
  readonly scenario: Part6DirectionalScenario;
  readonly supportResistance: SupportResistanceAnalysis;
  readonly dp: number;
}): {
  orderType: PendingOrderType;
  reason: string;
  adjustedEntryPrice: number;
} {
  const { direction, currentPrice, entryPrice, entryZoneMin, entryZoneMax, atr, scenario, dp } = params;
  const tol = Math.max(atr * 0.08, 0.4);
  const br = scenario.breakoutRetest;

  if (direction === 'BUY') {
    // Evaluate actual structure & location of price rather than blindly choosing BUY STOP when rising
    const isRetracementBelowSpot = entryPrice < currentPrice - tol;
    const isInsideZone = currentPrice >= entryZoneMin - tol && currentPrice <= entryZoneMax + tol;
    const hasResistanceAbove =
      params.supportResistance.nearestResistance !== null &&
      params.supportResistance.nearestResistance.zoneHigh > currentPrice + tol;
    const isBreakoutSetup =
      br.classification === 'CONFIRMED_BREAKOUT' ||
      br.classification === 'POTENTIAL_BREAKOUT' ||
      (!isRetracementBelowSpot && entryPrice > currentPrice + tol);

    if (isRetracementBelowSpot || (isInsideZone && params.supportResistance.nearestSupport !== null)) {
      const limitEntry = Number(
        Math.min(entryPrice, currentPrice - Math.max(0.25, tol * 0.5)).toFixed(dp)
      );
      return {
        orderType: 'BUY_LIMIT',
        adjustedEntryPrice: isRetracementBelowSpot ? Number(entryPrice.toFixed(dp)) : limitEntry,
        reason: `BUY LIMIT selected: price (${formatRawPrice(currentPrice, dp)}) sits above or within demand/support zone (${formatRawPrice(entryZoneMin, dp)}–${formatRawPrice(entryZoneMax, dp)}); wait for bullish retracement into support rather than chasing.`,
      };
    }

    if (isBreakoutSetup || hasResistanceAbove) {
      const resHigh = params.supportResistance.nearestResistance?.zoneHigh;
      const stopEntry = Number(
        Math.max(
          entryPrice,
          currentPrice + Math.max(0.5, tol),
          resHigh && resHigh > currentPrice ? resHigh + Math.max(0.5, atr * 0.08) : 0
        ).toFixed(dp)
      );
      return {
        orderType: 'BUY_STOP',
        adjustedEntryPrice: Number(
          (entryPrice > currentPrice + tol ? entryPrice : stopEntry).toFixed(dp)
        ),
        reason: `BUY STOP selected: bullish continuation planned above structural resistance break (${formatRawPrice(entryPrice > currentPrice + tol ? entryPrice : stopEntry, dp)}) — gated by Rule A breakout confirmation & Rule B BSL sweep check.`,
      };
    }

    return {
      orderType: 'BUY_LIMIT',
      adjustedEntryPrice: Number(Math.min(entryPrice, currentPrice - 0.5).toFixed(dp)),
      reason: `BUY LIMIT selected: structural location favors buying a controlled retracement into demand rather than chasing above current price.`,
    };
  }

  // SELL
  const isRetracementAboveSpot = entryPrice > currentPrice + tol;
  const isInsideZone = currentPrice >= entryZoneMin - tol && currentPrice <= entryZoneMax + tol;
  const hasSupportBelow =
    params.supportResistance.nearestSupport !== null &&
    params.supportResistance.nearestSupport.zoneLow < currentPrice - tol;
  const isBreakdownSetup =
    br.classification === 'CONFIRMED_BREAKOUT' ||
    br.classification === 'POTENTIAL_BREAKOUT' ||
    (!isRetracementAboveSpot && entryPrice < currentPrice - tol);

  if (isRetracementAboveSpot || (isInsideZone && params.supportResistance.nearestResistance !== null)) {
    const limitEntry = Number(
      Math.max(entryPrice, currentPrice + Math.max(0.25, tol * 0.5)).toFixed(dp)
    );
    return {
      orderType: 'SELL_LIMIT',
      adjustedEntryPrice: isRetracementAboveSpot ? Number(entryPrice.toFixed(dp)) : limitEntry,
      reason: `SELL LIMIT selected: price (${formatRawPrice(currentPrice, dp)}) sits below or within resistance/supply zone (${formatRawPrice(entryZoneMin, dp)}–${formatRawPrice(entryZoneMax, dp)}); sell bearish retracement into supply rather than chasing lows.`,
    };
  }

  if (isBreakdownSetup || hasSupportBelow) {
    const supLow = params.supportResistance.nearestSupport?.zoneLow;
    const stopEntry = Number(
      Math.min(
        entryPrice,
        currentPrice - Math.max(0.5, tol),
        supLow && supLow < currentPrice ? supLow - Math.max(0.5, atr * 0.08) : Number.POSITIVE_INFINITY
      ).toFixed(dp)
    );
    const chosenEntry = Number(
      (entryPrice < currentPrice - tol ? entryPrice : stopEntry).toFixed(dp)
    );
    return {
      orderType: 'SELL_STOP',
      adjustedEntryPrice: chosenEntry,
      reason: `SELL STOP selected: bearish continuation planned below structural support breakdown (${formatRawPrice(chosenEntry, dp)}) — strictly gated by Rule A breakout confirmation & Rule B SSL sweep/reclaim check.`,
    };
  }

  return {
    orderType: 'SELL_LIMIT',
    adjustedEntryPrice: Number(Math.max(entryPrice, currentPrice + 0.5).toFixed(dp)),
    reason: `SELL LIMIT selected: structural location favors selling a pullback into overhead resistance rather than chasing breakdown lows.`,
  };
}

function evaluateRulesAtoE(params: {
  readonly direction: 'BUY' | 'SELL';
  readonly orderType: PendingOrderType;
  readonly entryPrice: number;
  readonly stopLoss: number;
  readonly invalidationLevel: number;
  readonly atr: number;
  readonly dp: number;
  readonly scenario: Part6DirectionalScenario;
  readonly liquidity: LiquidityAnalysis;
  readonly mechanics: MultiTimeframeMarketMechanics;
  readonly externalPendingOrders: ReadonlyArray<ExternalPendingOrder>;
  readonly openExposure: ReturnType<typeof calculateOpenTradesExposure>;
  readonly proposedRiskUsd: number;
  readonly capitalBase: number;
  readonly maxDailyDrawdownPercent: number;
  readonly brokerSpec: BrokerSpecificationProfile;
}): BreakoutAndLiquidityGuardAudit {
  const {
    direction,
    orderType,
    entryPrice,
    stopLoss,
    invalidationLevel,
    atr,
    dp,
    scenario,
    liquidity,
    mechanics,
    externalPendingOrders,
    openExposure,
    proposedRiskUsd,
    capitalBase,
    maxDailyDrawdownPercent,
    brokerSpec,
  } = params;

  const isBuy = direction === 'BUY';
  const isStopOrder = orderType === 'BUY_STOP' || orderType === 'SELL_STOP';
  const br = scenario.breakoutRetest;
  const h1 = mechanics.frames.H1;
  const m15 = mechanics.frames.M15;

  // Rule A: Breakout Confirmation (mandatory for pending STOP breakout orders)
  const candleCloseBeyond = br.candleCloseBeyond;
  const displacementEvidence =
    br.displacementConfirmed ||
    (isBuy ? m15.postSweepDisplacement === 'BULLISH' : m15.postSweepDisplacement === 'BEARISH');
  const retestOrFailedReclaim =
    br.classification === 'SUCCESSFUL_RETEST' ||
    (br.retestOccurred && br.retestHeld === true) ||
    br.followThroughConfirmed;
  const opposingReclaimActive = isBuy
    ? mechanics.failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT'
    : mechanics.failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT';
  const immediateReversal =
    br.classification === 'FALSE_BREAKOUT' ||
    br.classification === 'FAILED_RETEST' ||
    opposingReclaimActive;
  const noImmediateReversal = !immediateReversal;

  const ruleAPassed = !isStopOrder
    ? !opposingReclaimActive
    : candleCloseBeyond && displacementEvidence && retestOrFailedReclaim && noImmediateReversal;

  const ruleA: RuleABreakoutAudit = Object.freeze({
    applicable: isStopOrder,
    passed: ruleAPassed,
    candleCloseBeyond,
    displacementEvidence,
    retestOrFailedReclaim,
    noImmediateReversal,
    statusLabel: !isStopOrder
      ? !opposingReclaimActive
        ? 'LIMIT RETRACEMENT (VALID STRUCTURE LOCATION)'
        : 'FAILED BREAKOUT RECLAIM CAUTION'
      : ruleAPassed
        ? 'BREAKOUT CONFIRMED (CLOSE + DISPLACEMENT + RETEST)'
        : 'STOP ORDER BLOCKED — BREAKOUT UNCONFIRMED',
    detail: !isStopOrder
      ? `Pending ${orderTypeDisplayLabel(orderType)} targets retracement into zone rather than raw breakout chase${opposingReclaimActive ? '; blocked by opposing failed-breakout reclaim.' : '.'}`
      : ruleAPassed
        ? `Rule A passed: closed bar beyond level, displacement confirmed, retest/follow-through verified, no immediate reversal.`
        : `Rule A blocked ${orderTypeDisplayLabel(orderType)}: missing ${[
            !candleCloseBeyond ? 'closed candle beyond level' : null,
            !displacementEvidence ? 'displacement evidence' : null,
            !retestOrFailedReclaim ? 'retest or failed reclaim confirmation' : null,
            !noImmediateReversal ? 'no immediate reversal (breakout reversed/reclaimed)' : null,
          ]
            .filter(Boolean)
            .join(', ')}.`,
  });

  // Rule B: Liquidity Sweep Detection (SSL for SELL STOP; BSL for BUY STOP)
  const obviousPools: Array<{ label: string; price: number }> = [];
  if (!isBuy) {
    if (liquidity.nearestUnderlyingSsl) {
      obviousPools.push({ label: `SSL ${liquidity.nearestUnderlyingSsl.kind}`, price: liquidity.nearestUnderlyingSsl.price });
    }
    if (liquidity.previousDay.low !== null) {
      obviousPools.push({ label: 'PDL', price: liquidity.previousDay.low });
    }
    for (const tf of ['H4', 'H1', 'M15'] as const) {
      mechanics.frames[tf].equalLows.forEach((p) =>
        obviousPools.push({ label: `${tf} Equal Lows (SSL)`, price: p })
      );
      if (mechanics.frames[tf].obviousLow !== null) {
        obviousPools.push({ label: `${tf} Swing Low`, price: mechanics.frames[tf].obviousLow! });
      }
    }
  } else {
    if (liquidity.nearestOverheadBsl) {
      obviousPools.push({ label: `BSL ${liquidity.nearestOverheadBsl.kind}`, price: liquidity.nearestOverheadBsl.price });
    }
    if (liquidity.previousDay.high !== null) {
      obviousPools.push({ label: 'PDH', price: liquidity.previousDay.high });
    }
    for (const tf of ['H4', 'H1', 'M15'] as const) {
      mechanics.frames[tf].equalHighs.forEach((p) =>
        obviousPools.push({ label: `${tf} Equal Highs (BSL)`, price: p })
      );
      if (mechanics.frames[tf].obviousHigh !== null) {
        obviousPools.push({ label: `${tf} Swing High`, price: mechanics.frames[tf].obviousHigh! });
      }
    }
  }

  const opposingSweepEvent = liquidity.sweepEvents
    .slice(-10)
    .some(
      (e) =>
        e.classification === 'CONFIRMED_SWEEP' &&
        e.confirmationStatus === 'CONFIRMED_CLOSED_BAR' &&
        (isBuy ? e.side === 'BSL' : e.side === 'SSL')
    );

  const sweepDetected =
    opposingSweepEvent ||
    (!isBuy
      ? mechanics.failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT'
      : mechanics.failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT');

  const postSweepDisplacementDetected = !isBuy
    ? m15.postSweepDisplacement === 'BULLISH' || h1.postSweepDisplacement === 'BULLISH'
    : m15.postSweepDisplacement === 'BEARISH' || h1.postSweepDisplacement === 'BEARISH';

  const brokenLevelReclaimed = !isBuy
    ? mechanics.failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT' && mechanics.failedBreakoutReclaimDetected
    : mechanics.failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT' && mechanics.failedBreakoutReclaimDetected;

  const blocksBreakoutStopOrder =
    isStopOrder && (brokenLevelReclaimed || (sweepDetected && postSweepDisplacementDetected));

  const ruleBPassed = !blocksBreakoutStopOrder && !(brokenLevelReclaimed && !isBuy && direction === 'SELL') && !(brokenLevelReclaimed && isBuy && direction === 'BUY');

  const ruleB: RuleBLiquiditySweepAudit = Object.freeze({
    passed: ruleBPassed,
    obviousPoolsChecked: obviousPools.slice(0, 6),
    sweepDetected,
    postSweepDisplacementDetected,
    brokenLevelReclaimed,
    blocksBreakoutStopOrder,
    detail: blocksBreakoutStopOrder
      ? `Rule B BLOCKED ${orderTypeDisplayLabel(orderType)}: ${
          !isBuy
            ? `sell-side liquidity sweep + bullish displacement / broken support reclaim detected (${mechanics.reclaimedLevel !== null ? formatRawPrice(mechanics.reclaimedLevel, dp) : 'key low'}) — mirrors 22 Dec 2026 false-breakdown trap.`
            : `buy-side liquidity sweep + bearish displacement / broken resistance reclaim detected (${mechanics.reclaimedLevel !== null ? formatRawPrice(mechanics.reclaimedLevel, dp) : 'key high'}) — false-breakout trap.`
        }`
      : brokenLevelReclaimed
        ? `Rule B warning: broken ${!isBuy ? 'support' : 'resistance'} was reclaimed after liquidity sweep — reassess ${direction} continuation thesis before entry.`
        : `Rule B checked ${obviousPools.slice(0, 6).length} obvious ${!isBuy ? 'SSL / equal-low' : 'BSL / equal-high'} pool(s); no opposing sweep-and-reclaim trap blocking ${orderTypeDisplayLabel(orderType)}.`,
  });

  // Rule C: Market Structure Shift Reassessment after Failed Breakout & Reclaim
  const ruleCTriggered = mechanics.failedBreakoutReclaimDetected;
  const expectedShiftDir =
    mechanics.failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT'
      ? 'BULLISH'
      : mechanics.failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT'
        ? 'BEARISH'
        : 'NONE';
  const chochDetected =
    m15.chochDetected === expectedShiftDir || h1.chochDetected === expectedShiftDir
      ? expectedShiftDir
      : 'NONE';
  const structurePivotDeveloping =
    expectedShiftDir === 'BULLISH'
      ? m15.higherLowDeveloping || h1.higherLowDeveloping
      : expectedShiftDir === 'BEARISH'
        ? m15.lowerHighDeveloping || h1.lowerHighDeveloping
        : false;
  const h1ConfirmationStatus: RuleCMarketStructureShiftAudit['h1ConfirmationStatus'] =
    !ruleCTriggered
      ? 'NOT_APPLICABLE'
      : (expectedShiftDir === 'BULLISH' && (h1.control === 'BUYERS' || h1.chochDetected === 'BULLISH')) ||
          (expectedShiftDir === 'BEARISH' && (h1.control === 'SELLERS' || h1.chochDetected === 'BEARISH'))
        ? 'CONFIRMED'
        : h1.reclaimDetected || h1.continuationOrShift === 'PREPARING_TO_SHIFT'
          ? 'DEVELOPING'
          : 'PENDING';

  // Never automatically generate an opposite confirmed order solely because a breakout failed — require CHoCH + HL/LH + H1 confirmation
  const autoReverseBlocked =
    ruleCTriggered &&
    ((expectedShiftDir === 'BULLISH' && isBuy) || (expectedShiftDir === 'BEARISH' && !isBuy)) &&
    !(chochDetected === expectedShiftDir && structurePivotDeveloping && h1ConfirmationStatus === 'CONFIRMED');

  const ruleC: RuleCMarketStructureShiftAudit = Object.freeze({
    triggered: ruleCTriggered,
    failedBreakoutSide: mechanics.failedBreakoutSide,
    chochDetected,
    structurePivotDeveloping,
    h1ConfirmationStatus,
    autoReverseBlocked,
    reassessmentNote: !ruleCTriggered
      ? 'No failed breakout reclaim detected; standard trend/structure evaluation applies.'
      : autoReverseBlocked
        ? `Rule C active: ${mechanics.reassessmentSummary} Automatic reverse ${direction} entry is blocked until CHoCH (${chochDetected}), ${expectedShiftDir === 'BULLISH' ? 'higher low' : 'lower high'} (${structurePivotDeveloping ? 'developing' : 'pending'}), and H1 confirmation (${h1ConfirmationStatus}) complete.`
        : `Rule C reassessment: ${mechanics.reassessmentSummary}`,
  });

  // Rule D: Duplicate Exposure & Combined Risk across open + external pending + proposed order
  const activeSameSymbolPending = externalPendingOrders.filter(
    (o) => o.active && o.symbol.toUpperCase() === 'XAU/USD'
  );
  const matchingExternal = activeSameSymbolPending.filter((o) => {
    const sameSide =
      (direction === 'BUY' && (o.orderType === 'BUY_STOP' || o.orderType === 'BUY_LIMIT')) ||
      (direction === 'SELL' && (o.orderType === 'SELL_STOP' || o.orderType === 'SELL_LIMIT'));
    if (!sameSide) return false;
    const sameOrderType = o.orderType === orderType;
    const closeEntry = Math.abs(o.entryPrice - entryPrice) <= Math.max(atr * 2.5, 45);
    return sameOrderType || closeEntry;
  });

  const duplicateDetected = matchingExternal.length > 0;
  let estimatedPendingRiskUsd = 0;
  let unverifiedExternalPendingLotsCount = 0;
  const perUnitValuePerLot = Math.max(1, brokerSpec.contractSize || 100);
  for (const ord of activeSameSymbolPending) {
    if (ord.lotSize !== null && ord.lotSize > 0 && ord.lotSizeVerified) {
      estimatedPendingRiskUsd += Math.abs(ord.entryPrice - ord.stopLoss) * ord.lotSize * perUnitValuePerLot;
    } else {
      unverifiedExternalPendingLotsCount++;
    }
  }
  const existingOpenRiskUsd = openExposure.totalOpenRiskUsd;
  const combinedRiskUsd = Number(
    (existingOpenRiskUsd + estimatedPendingRiskUsd + Math.max(0, proposedRiskUsd)).toFixed(2)
  );
  const safeCapital = Math.max(1, capitalBase);
  const combinedRiskPercent = Number(((combinedRiskUsd / safeCapital) * 100).toFixed(2));
  const exceedsCombinedCap = combinedRiskPercent > maxDailyDrawdownPercent;

  const ruleD: RuleDDuplicateExposureAudit = Object.freeze({
    passed: !duplicateDetected && !exceedsCombinedCap,
    duplicateDetected,
    matchingExternalOrderIds: matchingExternal.map((m) => m.id),
    existingOpenPositionsCount: openExposure.totalOpenCount,
    existingPendingOrdersCount: activeSameSymbolPending.length,
    proposedOrdersCount: duplicateDetected ? 0 : 1,
    existingOpenRiskUsd: Number(existingOpenRiskUsd.toFixed(2)),
    estimatedPendingRiskUsd: Number(estimatedPendingRiskUsd.toFixed(2)),
    proposedOrderRiskUsd: Number(Math.max(0, proposedRiskUsd).toFixed(2)),
    combinedRiskUsd,
    combinedRiskPercent,
    unverifiedExternalPendingLotsCount,
    exceedsCombinedCap,
    detail: duplicateDetected
      ? `Rule D DUPLICATE SUPPRESSED: Active user-confirmed ${matchingExternal[0].orderType.replace('_', ' ')} @ ${formatRawPrice(matchingExternal[0].entryPrice, dp)} (SL ${formatRawPrice(matchingExternal[0].stopLoss, dp)}) already exists. Do not stack duplicate pending orders without explicit combined risk approval.`
      : exceedsCombinedCap
        ? `Rule D COMBINED RISK CAP BREACHED: Combined exposure $${combinedRiskUsd.toFixed(2)} (${combinedRiskPercent.toFixed(2)}%) exceeds daily cap (${maxDailyDrawdownPercent.toFixed(1)}%).`
        : unverifiedExternalPendingLotsCount > 0
          ? `Rule D exposure notice: ${activeSameSymbolPending.length} external pending order(s) active (${unverifiedExternalPendingLotsCount} with unverified MT5 lot size — verify exact MT5 volume before adding correlated exposure).`
          : `Rule D passed: No duplicate pending order; combined open + pending + proposed risk $${combinedRiskUsd.toFixed(2)} (${combinedRiskPercent.toFixed(2)}%) stays within ${maxDailyDrawdownPercent.toFixed(1)}% daily cap.`,
  });

  // Rule E: Technical Stop-Loss Placement Audit
  const ruleE = auditStopLossAgainstLiquidityPools({
    direction,
    entryPrice,
    stopLoss,
    invalidationLevel,
    atr,
    decimalPlaces: dp,
    liquidity,
    mechanics,
    protectedSwingLevel: scenario.stopLoss.protectedSwingLevel,
  });

  const allCriticalGuardsPassed =
    ruleA.passed && ruleB.passed && !ruleC.autoReverseBlocked && ruleD.passed && ruleE.passed;

  const failedTags = [
    !ruleA.passed ? 'Rule A (Breakout Confirmation)' : null,
    !ruleB.passed ? 'Rule B (Liquidity Sweep/Reclaim)' : null,
    ruleC.autoReverseBlocked ? 'Rule C (Structure Shift Confirmation)' : null,
    !ruleD.passed ? 'Rule D (Duplicate/Combined Exposure)' : null,
    !ruleE.passed ? 'Rule E (Technical SL Placement)' : null,
  ].filter(Boolean);

  return Object.freeze({
    ruleA,
    ruleB,
    ruleC,
    ruleD,
    ruleE,
    allCriticalGuardsPassed,
    summary:
      failedTags.length === 0
        ? 'Rules A–E satisfied: technical breakout/sweep/reclaim, duplicate-exposure, and stop-loss guards clear.'
        : `Active guard restrictions: ${failedTags.join(' · ')}.`,
  });
}

function buildDirectionalOrderPlan(params: {
  readonly direction: 'BUY' | 'SELL';
  readonly input: OrderGeneratorInput;
  readonly scenario: Part6DirectionalScenario;
  readonly mechanics: MultiTimeframeMarketMechanics;
  readonly riskSettings: RiskSettings;
  readonly brokerSpec: BrokerSpecificationProfile;
  readonly openExposure: ReturnType<typeof calculateOpenTradesExposure>;
  readonly externalPendingOrders: ReadonlyArray<ExternalPendingOrder>;
  readonly opportunityMode: OpportunityDetectionMode;
  readonly strategyMeta: {
    readonly strategyId: string;
    readonly strategyName: string;
    readonly strategyVersion: string;
    readonly deploymentId: string;
    readonly isExperimentalPreview: boolean;
    readonly minRiskReward: number;
    readonly targetRMultiple: number;
  };
  readonly nowMs: number;
}): IntelligentTradeOrderPlan {
  const {
    direction,
    input,
    scenario,
    mechanics,
    riskSettings,
    brokerSpec,
    openExposure,
    externalPendingOrders,
    opportunityMode,
    strategyMeta,
    nowMs,
  } = params;
  const dp = input.decimalPlaces;
  const isBuy = direction === 'BUY';
  const atr = Math.max(0.5, input.atrH4 || input.atrH1 || 15);

  const orderChoice = classifyOrderType({
    direction,
    currentPrice: input.currentPrice,
    entryPrice: scenario.entryZone.reference,
    entryZoneMin: scenario.entryZone.min,
    entryZoneMax: scenario.entryZone.max,
    atr,
    scenario,
    supportResistance: input.supportResistance,
    dp,
  });

  // Preserve exact geometry from Part 6 if valid relative to chosen entry; keep SL strictly beyond invalidation
  const entryPrice = orderChoice.adjustedEntryPrice;
  const slDistMin = Math.max(atr * 0.35, 3);
  let stopLoss = scenario.stopLoss.price;
  let invalidationLevel = scenario.invalidation.level;

  if (isBuy && stopLoss >= entryPrice - 0.5) {
    invalidationLevel = Number((entryPrice - slDistMin * 0.75).toFixed(dp));
    stopLoss = Number((entryPrice - slDistMin).toFixed(dp));
  } else if (!isBuy && stopLoss <= entryPrice + 0.5) {
    invalidationLevel = Number((entryPrice + slDistMin * 0.75).toFixed(dp));
    stopLoss = Number((entryPrice + slDistMin).toFixed(dp));
  }

  const slDist = Math.abs(entryPrice - stopLoss);
  const configuredMinRr = strategyMeta.minRiskReward;
  const configuredTargetRr = strategyMeta.targetRMultiple;

  const tp1 =
    (isBuy && scenario.takeProfits.tp1 > entryPrice) || (!isBuy && scenario.takeProfits.tp1 < entryPrice)
      ? scenario.takeProfits.tp1
      : Number((isBuy ? entryPrice + slDist * configuredTargetRr : entryPrice - slDist * configuredTargetRr).toFixed(dp));
  const tp2 =
    (isBuy && scenario.takeProfits.tp2 > tp1) || (!isBuy && scenario.takeProfits.tp2 < tp1)
      ? scenario.takeProfits.tp2
      : Number((isBuy ? entryPrice + slDist * (configuredTargetRr + 0.9) : entryPrice - slDist * (configuredTargetRr + 0.9)).toFixed(dp));
  const tp3Candidate = scenario.takeProfits.tp3;
  const tp3 =
    tp3Candidate !== null &&
    ((isBuy && tp3Candidate > tp2) || (!isBuy && tp3Candidate < tp2))
      ? tp3Candidate
      : null;

  const sharedRr = computeSharedRiskReward({
    direction,
    executableEntryPrice: entryPrice,
    currentSpotPrice: input.currentPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    decimalPlaces: dp,
  });

  const geom = validateDirectionalTradeGeometry({
    direction,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3: tp3 ?? undefined,
  });

  const posCalc = calculateVerifiedPositionSize({
    accountBalance: riskSettings.accountBalance,
    accountEquity: riskSettings.accountEquity,
    riskPercent: riskSettings.riskPercent,
    leverage: riskSettings.leverage,
    maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    direction,
    decimalPlaces: dp,
    brokerSpec,
    existingOpenPositionsCount: openExposure.totalOpenCount,
    existingOpenTotalLots: openExposure.totalOpenLots,
    existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
  });

  const capitalBase = posCalc.effectiveAccountCapital || riskSettings.accountBalance;
  const ruleAudit = evaluateRulesAtoE({
    direction,
    orderType: orderChoice.orderType,
    entryPrice,
    stopLoss,
    invalidationLevel,
    atr,
    dp,
    scenario,
    liquidity: input.liquidity,
    mechanics,
    externalPendingOrders,
    openExposure,
    proposedRiskUsd: posCalc.actualRiskAtRoundedLot || posCalc.monetaryRisk,
    capitalBase,
    maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
    brokerSpec,
  });

  const meetsConfiguredMinRr = sharedRr.rr1 >= configuredMinRr;
  const isBlockedByRiskLimit =
    posCalc.exceedsMaxDailyDrawdown ||
    posCalc.exceedsCombinedExposureCap ||
    posCalc.minLotExceedsRisk ||
    !posCalc.isCalculable ||
    ruleAudit.ruleD.exceedsCombinedCap;
  const isBlockedByDuplicate = ruleAudit.ruleD.duplicateDetected;

  const newsBlocked = input.tradingScenarios.economicNewsFilter.exposureStatus === 'BLOCKED_HIGH_RISK';
  const newsCaution =
    input.tradingScenarios.economicNewsFilter.exposureStatus === 'CAUTION' ||
    input.tradingScenarios.economicNewsFilter.exposureStatus === 'UNVERIFIED_CALENDAR';
  const h4Frame = input.multiTimeframe.frames.H4;
  const h1Frame = input.multiTimeframe.frames.H1;
  const m15Frame = input.multiTimeframe.frames.M15;
  const targetBias = isBuy ? 'BULLISH' : 'BEARISH';

  const h4Aligned =
    h4Frame.status === 'LOADED' && h4Frame.trendDirection === targetBias;
  const h1Aligned =
    h1Frame.status === 'LOADED' &&
    (h1Frame.trendDirection === targetBias ||
      mechanics.frames.H1.control === (isBuy ? 'BUYERS' : 'SELLERS'));
  const m15Confirmed =
    scenario.criteriaChecks.some((c) => c.id === 'M15_BOS_RECLAIM' && c.met) ||
    (m15Frame.status === 'LOADED' &&
      m15Frame.trendDirection === targetBias &&
      scenario.breakoutRetest.followThroughConfirmed);
  const m15Developing =
    m15Confirmed ||
    (m15Frame.status === 'LOADED' &&
      (m15Frame.trendDirection === targetBias ||
        mechanics.frames.M15.control === (isBuy ? 'BUYERS' : 'SELLERS') ||
        mechanics.frames.M15.postSweepDisplacement === targetBias));

  const distFromEma20Atr =
    input.ema20 !== null ? Math.abs(input.currentPrice - input.ema20) / atr : 0;
  const isOverextended = distFromEma20Atr > 2.2;

  const entryLocSatisfied =
    scenario.entryEligibility.status === 'PRICE_INSIDE_ENTRY_ZONE' ||
    scenario.entryEligibility.status === 'ENTRY_ZONE_NOT_REACHED';

  const qualityChecklist: OrderQualityCriterion[] = [
    {
      id: 'H4_DIRECTION',
      label: 'H4 Directional Alignment',
      status: h4Aligned ? 'SATISFIED' : h4Frame.status !== 'LOADED' ? 'MISSING' : 'PARTIAL',
      confidenceImpact: h4Aligned ? '+16' : '-8',
      detail: h4Aligned
        ? `H4 structure aligns ${targetBias} (${mechanics.frames.H4.controlAnswer})`
        : `H4 is ${h4Frame.trendDirection}; ${direction} plan is counter-trend or transitional.`,
    },
    {
      id: 'H1_STRUCTURE',
      label: 'H1 Intermediate Structure',
      status: h1Aligned ? 'SATISFIED' : h1Frame.status !== 'LOADED' ? 'MISSING' : 'PARTIAL',
      confidenceImpact: h1Aligned ? '+14' : '-6',
      detail: mechanics.frames.H1.continuationOrShiftAnswer,
    },
    {
      id: 'M15_CONFIRMATION',
      label: 'M15 Entry Confirmation',
      status: m15Confirmed ? 'SATISFIED' : m15Developing ? 'PARTIAL' : 'MISSING',
      confidenceImpact: m15Confirmed ? '+16' : m15Developing ? '+6' : '-10',
      detail: m15Confirmed
        ? `M15 closed-bar confirmation active (${scenario.breakoutRetest.statusLabel}).`
        : m15Developing
          ? `M15 momentum/control developing (${mechanics.frames.M15.controlAnswer}); full closed-bar confirmation pending.`
          : 'Awaiting M15 closed-bar structure shift, rejection, or retest hold.',
    },
    {
      id: 'ENTRY_LOCATION',
      label: 'Entry Location & Order Fit',
      status: entryLocSatisfied ? 'SATISFIED' : 'PARTIAL',
      confidenceImpact: entryLocSatisfied ? '+10' : '-6',
      detail: `${orderTypeDisplayLabel(orderChoice.orderType)} @ ${formatRawPrice(entryPrice, dp)} (${scenario.entryEligibility.label}).`,
    },
    {
      id: 'LIQUIDITY_CONDITIONS',
      label: 'Liquidity & Sweep Conditions (Rule B)',
      status: !ruleAudit.ruleB.passed ? 'BLOCKED' : ruleAudit.ruleB.sweepDetected ? 'PARTIAL' : 'SATISFIED',
      confidenceImpact: !ruleAudit.ruleB.passed ? '-25' : '+10',
      detail: ruleAudit.ruleB.detail,
    },
    {
      id: 'SL_PLACEMENT',
      label: 'Technical Stop-Loss Placement (Rule E)',
      status: !geom.valid || !ruleAudit.ruleE.passed ? 'BLOCKED' : scenario.stopLoss.excessiveDistance ? 'PARTIAL' : 'SATISFIED',
      confidenceImpact: !ruleAudit.ruleE.passed ? '-20' : scenario.stopLoss.excessiveDistance ? '-8' : '+10',
      detail: ruleAudit.ruleE.detail,
    },
    {
      id: 'RISK_REWARD',
      label: `Risk-to-Reward (Min ${configuredMinRr.toFixed(2)}R)`,
      status: meetsConfiguredMinRr ? 'SATISFIED' : 'BLOCKED',
      confidenceImpact: meetsConfiguredMinRr ? '+12' : '-18',
      detail: `TP1 ${sharedRr.rr1.toFixed(2)}R · TP2 ${(sharedRr.rr2 ?? 0).toFixed(2)}R${sharedRr.rr3 !== null ? ` · TP3 ${sharedRr.rr3.toFixed(2)}R` : ''} vs active strategy min ${configuredMinRr.toFixed(2)}R.`,
    },
    {
      id: 'NEWS_EXPOSURE',
      label: 'Economic News Exposure',
      status: newsBlocked ? 'BLOCKED' : newsCaution ? 'PARTIAL' : 'SATISFIED',
      confidenceImpact: newsBlocked ? '-25' : newsCaution ? '-5' : '+6',
      detail: input.tradingScenarios.economicNewsFilter.warningMessage,
    },
    {
      id: 'OVEREXTENSION',
      label: 'Market Overextension vs EMA20',
      status: isOverextended ? 'PARTIAL' : 'SATISFIED',
      confidenceImpact: isOverextended ? '-8' : '+4',
      detail:
        input.ema20 !== null
          ? `Price is ${distFromEma20Atr.toFixed(2)}× H4 ATR from EMA20 (${formatRawPrice(input.ema20, dp)})${isOverextended ? ' — extended; favor pullback limit entry.' : ' — healthy distance.'}`
          : 'EMA20 warming up — overextension estimated from structural range.',
    },
    {
      id: 'SPREAD_CONDITION',
      label: 'Spread & Broker Cost Conditions',
      status: brokerSpec.verifiedByUser ? 'SATISFIED' : 'PARTIAL',
      confidenceImpact: brokerSpec.verifiedByUser ? '+4' : '-4',
      detail: brokerSpec.verifiedByUser
        ? `Verified broker spec (${brokerSpec.brokerLabel}, contract ${brokerSpec.contractSize}, tick ${brokerSpec.tickSize}).`
        : 'Spot reference feed (Bid/Ask N/A); broker contract specs unverified — confirm spread & specs in MT5/Risk Desk.',
    },
    {
      id: 'DATA_FRESHNESS',
      label: 'Multi-Timeframe Data Freshness',
      status: input.dataReliable && !input.tradingScenarios.dataState.isStaleOrMissing ? 'SATISFIED' : 'BLOCKED',
      confidenceImpact: input.dataReliable && !input.tradingScenarios.dataState.isStaleOrMissing ? '+6' : '-35',
      detail:
        input.tradingScenarios.dataState.warning ??
        `Verified live/cached candles (${input.operationalLabel}).`,
    },
  ];

  // Score calculation (0–100)
  const satisfiedCount = qualityChecklist.filter((q) => q.status === 'SATISFIED').length;
  const partialCount = qualityChecklist.filter((q) => q.status === 'PARTIAL').length;
  const hardBlockedCount = qualityChecklist.filter((q) => q.status === 'BLOCKED').length;

  let rawScore = Math.round((satisfiedCount / qualityChecklist.length) * 85 + (partialCount / qualityChecklist.length) * 28);
  if (scenario.status === 'CONFIRMED') rawScore = Math.min(95, rawScore + 8);
  if (isBlockedByDuplicate) rawScore = Math.min(rawScore, 35);
  if (hardBlockedCount > 0 || isBlockedByRiskLimit) rawScore = Math.min(rawScore, 30);
  const confidenceScore = Math.max(0, Math.min(96, rawScore));

  const blockingReasons: string[] = [];
  if (!input.dataReliable || input.tradingScenarios.dataState.isStaleOrMissing) {
    blockingReasons.push('Market data is stale, incomplete, or unreliable.');
  }
  if (!geom.valid) {
    blockingReasons.push(geom.errors[0] ?? 'Invalid directional Entry/SL/TP geometry.');
  }
  if (isBlockedByRiskLimit) {
    blockingReasons.push(posCalc.riskLimitWarning ?? ruleAudit.ruleD.detail);
  }
  if (!meetsConfiguredMinRr) {
    blockingReasons.push(`TP1 R:R (${sharedRr.rr1.toFixed(2)}R) is below configured strategy minimum (${configuredMinRr.toFixed(2)}R).`);
  }
  if (newsBlocked) {
    blockingReasons.push('High-impact economic event inside active restriction window.');
  }
  if (!ruleAudit.ruleA.passed) blockingReasons.push(ruleAudit.ruleA.detail);
  if (!ruleAudit.ruleB.passed) blockingReasons.push(ruleAudit.ruleB.detail);
  if (ruleAudit.ruleC.autoReverseBlocked) blockingReasons.push(ruleAudit.ruleC.reassessmentNote);
  if (isBlockedByDuplicate) blockingReasons.push(ruleAudit.ruleD.detail);
  if (!ruleAudit.ruleE.passed && ruleAudit.ruleE.warning) blockingReasons.push(ruleAudit.ruleE.warning);

  const isTechnicallyValid =
    geom.valid &&
    input.dataReliable &&
    !input.tradingScenarios.dataState.isStaleOrMissing &&
    !isBlockedByRiskLimit &&
    meetsConfiguredMinRr &&
    ruleAudit.ruleE.isBeyondTechnicalInvalidation &&
    !ruleAudit.ruleB.blocksBreakoutStopOrder;

  // Determine Setup Classification (an aggressive/developing setup is NEVER falsely labeled CONFIRMED_SETUP!)
  let setupClassification: OrderSetupClassification = 'CONDITIONAL_SETUP';
  if (
    !geom.valid ||
    !input.dataReliable ||
    input.tradingScenarios.dataState.isStaleOrMissing ||
    isBlockedByRiskLimit ||
    ruleAudit.ruleB.blocksBreakoutStopOrder ||
    scenario.status === 'INVALIDATED'
  ) {
    setupClassification = 'INVALIDATED_SETUP';
  } else if (
    scenario.status === 'CONFIRMED' &&
    ruleAudit.allCriticalGuardsPassed &&
    m15Confirmed &&
    meetsConfiguredMinRr &&
    !newsBlocked
  ) {
    setupClassification = 'CONFIRMED_SETUP';
  } else if (
    isTechnicallyValid &&
    !newsBlocked &&
    !isBlockedByDuplicate &&
    !ruleAudit.ruleC.autoReverseBlocked &&
    ruleAudit.ruleA.passed &&
    ruleAudit.ruleB.passed &&
    (h4Aligned || h1Aligned || m15Developing)
  ) {
    setupClassification = 'DEVELOPING_SETUP';
  } else {
    setupClassification = 'CONDITIONAL_SETUP';
  }

  // Opportunity Mode Actionability (Aggressive is more proactive on DEVELOPING_SETUP while strictly enforcing risk & Rules A-E!)
  let isActionableInCurrentMode = false;
  if (
    isTechnicallyValid &&
    !newsBlocked &&
    !isBlockedByDuplicate &&
    !isBlockedByRiskLimit &&
    !ruleAudit.ruleC.autoReverseBlocked &&
    ruleAudit.ruleA.passed &&
    ruleAudit.ruleB.passed &&
    ruleAudit.ruleE.passed
  ) {
    if (opportunityMode === 'SELECTIVE') {
      isActionableInCurrentMode = setupClassification === 'CONFIRMED_SETUP' && confidenceScore >= 72;
    } else if (opportunityMode === 'BALANCED') {
      isActionableInCurrentMode =
        setupClassification === 'CONFIRMED_SETUP' ||
        (setupClassification === 'DEVELOPING_SETUP' && (h4Aligned || h1Aligned) && m15Developing && confidenceScore >= 60);
    } else {
      // AGGRESSIVE (default): proactive early detection on credible developing structure/level without increasing risk
      isActionableInCurrentMode =
        setupClassification === 'CONFIRMED_SETUP' ||
        (setupClassification === 'DEVELOPING_SETUP' && (h4Aligned || h1Aligned || m15Developing) && confidenceScore >= 46);
    }
  }

  const confidenceBand: IntelligentTradeOrderPlan['confidenceBand'] =
    setupClassification === 'INVALIDATED_SETUP' || isBlockedByRiskLimit
      ? 'BLOCKED'
      : setupClassification === 'CONFIRMED_SETUP' && confidenceScore >= 75
        ? 'HIGH'
        : confidenceScore >= 52
          ? 'MODERATE'
          : 'LOW';

  const setupClassificationLabel =
    setupClassification === 'CONFIRMED_SETUP'
      ? 'Confirmed Setup'
      : setupClassification === 'DEVELOPING_SETUP'
        ? opportunityMode === 'AGGRESSIVE'
          ? 'Developing Setup (Aggressive Early Watch — Not Yet Confirmed)'
          : 'Developing Setup (Awaiting Final Confirmation)'
        : setupClassification === 'CONDITIONAL_SETUP'
          ? 'Conditional Plan (Waiting on Activation)'
          : 'Invalidated / Blocked Setup';

  const expiryHours =
    orderChoice.orderType === 'BUY_STOP' || orderChoice.orderType === 'SELL_STOP' ? 8 : 12;
  const expiryMs = nowMs + expiryHours * 3_600_000;

  const tp3ProfitUsd =
    tp3 !== null && posCalc.isCalculable
      ? Number((posCalc.actualRiskAtRoundedLot * (sharedRr.rr3 ?? 0)).toFixed(2))
      : null;

  const isSizingApproved = Boolean(
    posCalc.isBrokerVerified && !isBlockedByRiskLimit && posCalc.isCalculable && posCalc.roundedLotSize > 0
  );
  const approvedLotSizeLots = isSizingApproved ? posCalc.roundedLotSize : null;

  const activationConditions: string[] = [
    `Order Type: ${orderTypeDisplayLabel(orderChoice.orderType)} around ${formatRawPrice(entryPrice, dp)} (Zone ${formatRawPrice(scenario.entryZone.min, dp)}–${formatRawPrice(scenario.entryZone.max, dp)}).`,
    orderChoice.orderType === 'BUY_STOP' || orderChoice.orderType === 'SELL_STOP'
      ? `Rule A & B: Require closed candle beyond level with displacement, retest/hold, and no ${isBuy ? 'BSL' : 'SSL'} sweep-and-reclaim trap.`
      : `Pullback Confirmation: Require M15 closed rejection/engulfing or BOS shift inside zone.`,
    `Invalidation: Cancel pending plan immediately if closed candle breaches ${formatRawPrice(invalidationLevel, dp)} (SL ${formatRawPrice(stopLoss, dp)}).`,
    !brokerSpec.verifiedByUser
      ? 'Broker Verification: Confirm contract size, tick value, and lot step in Risk Desk before approving position size.'
      : `Risk Cap: Verified ${posCalc.roundedLotSize.toFixed(2)} lots (~$${posCalc.actualRiskAtRoundedLot.toFixed(2)} / ${posCalc.actualRiskPercent.toFixed(2)}%) within configured risk policy.`,
  ];

  const manualMt5OrderTicket = [
    `SAPPLER MANUAL MT5 TICKET (NON-AUTONOMOUS — USER EXECUTION ONLY)`,
    `Instrument: ${input.symbol} | Direction: ${direction} | Order: ${orderTypeDisplayLabel(orderChoice.orderType)}`,
    `Status: ${setupClassificationLabel} | Mode: ${opportunityMode} | Strategy: ${strategyMeta.strategyName} (${strategyMeta.strategyVersion})`,
    `Entry: ${formatRawPrice(entryPrice, dp)} (Zone ${formatRawPrice(scenario.entryZone.min, dp)}–${formatRawPrice(scenario.entryZone.max, dp)})`,
    `Stop-Loss: ${formatRawPrice(stopLoss, dp)} | Invalidation: ${formatRawPrice(invalidationLevel, dp)}`,
    `TP1: ${formatRawPrice(tp1, dp)} (${sharedRr.rr1.toFixed(2)}R) | TP2: ${formatRawPrice(tp2, dp)} (${(sharedRr.rr2 ?? 0).toFixed(2)}R)${tp3 !== null ? ` | TP3: ${formatRawPrice(tp3, dp)} (${(sharedRr.rr3 ?? 0).toFixed(2)}R)` : ''}`,
    `Volume: ${isSizingApproved ? `${posCalc.roundedLotSize.toFixed(2)} lots (VERIFIED)` : `~${posCalc.roundedLotSize.toFixed(2)} lots (UNVERIFIED EST. — VERIFY IN RISK DESK)`} | Est. Risk: ${brokerSpec.accountCurrency || 'USD'} ${posCalc.actualRiskAtRoundedLot.toFixed(2)} (${posCalc.actualRiskPercent.toFixed(2)}%)`,
    `Expiry: ${formatCatTimestamp(expiryMs)} (${formatUtcTimestamp(expiryMs)})`,
  ].join('\n');

  return Object.freeze({
    id: `plan_${direction.toLowerCase()}_${orderChoice.orderType.toLowerCase()}_${Math.round(entryPrice * 100)}`,
    instrument: input.symbol,
    direction,
    orderType: orderChoice.orderType,
    orderTypeLabel: orderTypeDisplayLabel(orderChoice.orderType),
    orderTypeReason: orderChoice.reason,
    setupClassification,
    setupClassificationLabel,
    opportunityMode,
    currentMarketPrice: input.currentPrice,
    entryPrice,
    entryZoneMin: scenario.entryZone.min,
    entryZoneMax: scenario.entryZone.max,
    stopLoss,
    invalidationLevel,
    tp1,
    tp2,
    tp3,
    tp3Justification:
      tp3 !== null
        ? `Extended structural liquidity target at ${formatRawPrice(tp3, dp)} (${(sharedRr.rr3 ?? 0).toFixed(2)}R).`
        : 'TP3 omitted — no verified higher-timeframe structural target cleanly beyond TP2.',
    rrTp1: sharedRr.rr1,
    rrTp2: sharedRr.rr2 ?? 0,
    rrTp3: sharedRr.rr3,
    configuredMinRr,
    configuredTargetRr,
    meetsConfiguredMinRr,
    lotSizeLots: posCalc.roundedLotSize,
    approvedLotSizeLots,
    accountBalance: capitalBase,
    configuredRiskPercent: riskSettings.riskPercent,
    monetaryRiskUsd: posCalc.actualRiskAtRoundedLot || posCalc.monetaryRisk,
    actualRiskPercent: posCalc.actualRiskPercent,
    accountCurrency: brokerSpec.accountCurrency || 'USD',
    isBrokerVerified: posCalc.isBrokerVerified,
    isSizingApproved,
    sizingStatusLabel: isSizingApproved
      ? `APPROVED (${posCalc.roundedLotSize.toFixed(2)} LOTS)`
      : !posCalc.isBrokerVerified
        ? `UNVERIFIED SPEC (~${posCalc.roundedLotSize.toFixed(2)}L EST.)`
        : `BLOCKED (${posCalc.safetyStatusLabel})`,
    sizingVerificationNote: isSizingApproved
      ? `Verified against ${brokerSpec.brokerLabel} (${brokerSpec.contractSize} contract size, min ${brokerSpec.volumeMin ?? 0.01}, step ${brokerSpec.lotStep ?? 0.01}).`
      : posCalc.riskLimitWarning ??
        posCalc.unverifiedWarning ??
        'Broker contract specifications unverified — estimated lot size & monetary risk are NOT approved for execution.',
    potentialProfitTp1Usd: posCalc.rewardTp1Usd,
    potentialProfitTp2Usd: posCalc.rewardTp2Usd ?? 0,
    potentialProfitTp3Usd: tp3ProfitUsd,
    proposedExpiryUtc: formatUtcTimestamp(expiryMs),
    proposedExpiryCat: formatCatTimestamp(expiryMs),
    expiryRationale: `${expiryHours}h pending validity (${orderChoice.orderType.includes('STOP') ? 'two H4 bars for breakout resolution' : 'one full London/NY session cycle for retracement fill'}).`,
    confidenceScore,
    confidenceBand,
    technicalJustification: `${scenario.explanation} ${orderChoice.reason} ${ruleAudit.summary} AMD hypothesis: ${input.amd.classification.replace(/_/g, ' ')}.`,
    confirmationRequired: scenario.confirmationRequired,
    invalidationCondition: scenario.invalidation.condition,
    activationConditions,
    satisfiedConditionsCount: satisfiedCount,
    totalConditionsCount: qualityChecklist.length,
    qualityChecklist,
    ruleAudit,
    isTechnicallyValid,
    isActionableInCurrentMode,
    isBlockedByDuplicate,
    isBlockedByRiskLimit,
    blockingReasons,
    strategyId: strategyMeta.strategyId,
    strategyName: strategyMeta.strategyName,
    strategyVersion: strategyMeta.strategyVersion,
    deploymentId: strategyMeta.deploymentId,
    isExperimentalPreview: strategyMeta.isExperimentalPreview,
    manualMt5OrderTicket,
  });
}

function evaluateExternalPendingOrders(params: {
  readonly orders: ReadonlyArray<ExternalPendingOrder>;
  readonly symbol: string;
  readonly currentPrice: number;
  readonly atrH1: number;
  readonly dp: number;
  readonly mechanics: MultiTimeframeMarketMechanics;
  readonly tradingScenarios: Part6TradingScenariosReport;
  readonly brokerSpec: BrokerSpecificationProfile;
}): ExternalPendingOrderEvaluation[] {
  const { orders, symbol, currentPrice, atrH1, dp, mechanics, tradingScenarios, brokerSpec } = params;
  const safeAtr = Math.max(1, atrH1 || 10);
  const h1 = mechanics.frames.H1;
  const m15 = mechanics.frames.M15;

  return orders
    .filter((o) => o.active && o.symbol.toUpperCase() === symbol.toUpperCase())
    .map((order) => {
      const isBuyOrder = order.orderType === 'BUY_STOP' || order.orderType === 'BUY_LIMIT';
      const distToEntry = Number((order.entryPrice - currentPrice).toFixed(dp));
      const absDist = Math.abs(distToEntry);
      const distAtr = Number((absDist / safeAtr).toFixed(2));
      const stopDist = Number(Math.abs(order.entryPrice - order.stopLoss).toFixed(dp));

      let proximityState: ExternalPendingOrderEvaluation['proximityState'] = 'MONITORING_BELOW';
      let proximityLabel = '';
      if (isBuyOrder && currentPrice <= order.stopLoss) {
        proximityState = 'AT_OR_BELOW_STOP_INVALIDATED';
        proximityLabel = `Price (${formatRawPrice(currentPrice, dp)}) is AT or BELOW order SL (${formatRawPrice(order.stopLoss, dp)})`;
      } else if (!isBuyOrder && currentPrice >= order.stopLoss) {
        proximityState = 'AT_OR_BELOW_STOP_INVALIDATED';
        proximityLabel = `Price (${formatRawPrice(currentPrice, dp)}) is AT or ABOVE order SL (${formatRawPrice(order.stopLoss, dp)})`;
      } else if (
        (order.orderType === 'BUY_STOP' && currentPrice >= order.entryPrice) ||
        (order.orderType === 'SELL_STOP' && currentPrice <= order.entryPrice)
      ) {
        proximityState = 'TRIGGERED_OR_ABOVE';
        proximityLabel = `At or beyond trigger ${formatRawPrice(order.entryPrice, dp)} (check MT5 fill status)`;
      } else if (distAtr <= 1.2 || absDist <= 12) {
        proximityState = 'APPROACHING_ENTRY';
        proximityLabel = `Approaching ${formatRawPrice(order.entryPrice, dp)} (${absDist.toFixed(dp)} / ${distAtr.toFixed(2)}× H1 ATR away)`;
      } else {
        proximityState = 'MONITORING_BELOW';
        proximityLabel = `${absDist.toFixed(dp)} (${distAtr.toFixed(2)}× H1 ATR) away from trigger ${formatRawPrice(order.entryPrice, dp)}`;
      }

      const bandMin = order.resistanceBandMin ?? Math.min(order.stopLoss, order.entryPrice);
      const bandMax = order.resistanceBandMax ?? Math.max(order.stopLoss, order.entryPrice);
      const insideBand = currentPrice >= bandMin && currentPrice <= bandMax;

      const resistanceZoneStatus = insideBand
        ? `Price (${formatRawPrice(currentPrice, dp)}) is currently testing the ${formatRawPrice(bandMin, dp)}–${formatRawPrice(bandMax, dp)} resistance band; watch for strong H1/M15 close vs rejection.`
        : currentPrice > bandMax
          ? `Price cleared above ${formatRawPrice(bandMax, dp)} resistance ceiling — monitor retest hold.`
          : `Price sits ${formatRawPrice(bandMin - currentPrice, dp)} below the ${formatRawPrice(bandMin, dp)}–${formatRawPrice(bandMax, dp)} resistance band.`;

      let breakoutStrengthLabel: ExternalPendingOrderEvaluation['breakoutStrengthLabel'] = 'WEAK_OR_CONSOLIDATING';
      if (isBuyOrder) {
        if (m15.failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT' || h1.failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT') {
          breakoutStrengthLabel = 'FAILED_REJECTED';
        } else if (
          h1.control === 'BUYERS' &&
          m15.control === 'BUYERS' &&
          (m15.priceState === 'EXPANDING' || h1.priceState === 'EXPANDING')
        ) {
          breakoutStrengthLabel = 'STRONG';
        } else if (m15.control === 'BUYERS' || m15.chochDetected === 'BULLISH' || h1.chochDetected === 'BULLISH') {
          breakoutStrengthLabel = 'DEVELOPING';
        }
      } else {
        if (m15.failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT' || h1.failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT') {
          breakoutStrengthLabel = 'FAILED_REJECTED';
        } else if (h1.control === 'SELLERS' && m15.control === 'SELLERS' && m15.priceState === 'EXPANDING') {
          breakoutStrengthLabel = 'STRONG';
        } else if (m15.control === 'SELLERS' || m15.chochDetected === 'BEARISH') {
          breakoutStrengthLabel = 'DEVELOPING';
        }
      }

      let thesisStatus: ExternalPendingOrderEvaluation['thesisStatus'] = 'INTACT';
      let alertSeverity: ExternalPendingOrderEvaluation['alertSeverity'] = 'INFO';
      let alertMessage = '';

      if (proximityState === 'AT_OR_BELOW_STOP_INVALIDATED') {
        thesisStatus = 'INVALIDATED';
        alertSeverity = 'CRITICAL';
        alertMessage = `ALERT — ${isBuyOrder ? 'Bullish' : 'Bearish'} thesis invalidated: price (${formatRawPrice(currentPrice, dp)}) breached order stop-loss level ${formatRawPrice(order.stopLoss, dp)}. Review your active MT5 ${orderTypeDisplayLabel(order.orderType)} manually.`;
      } else if (breakoutStrengthLabel === 'FAILED_REJECTED') {
        thesisStatus = 'DEGRADED';
        alertSeverity = 'WARNING';
        alertMessage = `CAUTION — Recent failed breakout / rejection detected near resistance (${formatRawPrice(bandMin, dp)}–${formatRawPrice(bandMax, dp)}). Monitor H1/M15 structure before letting ${orderTypeDisplayLabel(order.orderType)} @ ${formatRawPrice(order.entryPrice, dp)} trigger.`;
      } else if (
        isBuyOrder &&
        h1.control === 'SELLERS' &&
        m15.control === 'SELLERS' &&
        m15.priceState === 'EXPANDING'
      ) {
        thesisStatus = 'DEGRADED';
        alertSeverity = 'WARNING';
        alertMessage = `CAUTION — Both H1 and M15 sellers are actively expanding downward; bullish thesis for BUY STOP @ ${formatRawPrice(order.entryPrice, dp)} is under pressure while price remains below ${formatRawPrice(bandMin, dp)}.`;
      } else if (insideBand || proximityState === 'APPROACHING_ENTRY') {
        thesisStatus = 'CAUTION_RESISTANCE';
        alertSeverity = 'WARNING';
        alertMessage = `WATCH — Price is testing ${formatRawPrice(bandMin, dp)}–${formatRawPrice(bandMax, dp)} approaching ${formatRawPrice(order.entryPrice, dp)}. Verify clean H1/M15 breakout displacement (Rule A) rather than a liquidity wick sweep (Rule B).`;
      } else {
        thesisStatus = 'INTACT';
        alertSeverity = 'INFO';
        alertMessage = `Monitoring user-confirmed ${orderTypeDisplayLabel(order.orderType)} @ ${formatRawPrice(order.entryPrice, dp)} (SL ${formatRawPrice(order.stopLoss, dp)}). Duplicate order suppressed.`;
      }

      const newsRiskSummary = tradingScenarios.economicNewsFilter.warningMessage;
      const estimatedRiskUsdIfFilled =
        order.lotSize !== null && order.lotSize > 0
          ? Number((stopDist * order.lotSize * (brokerSpec.contractSize || 100)).toFixed(2))
          : null;

      return Object.freeze({
        order,
        currentPrice,
        distanceToEntryPrice: distToEntry,
        distanceToEntryAtr: distAtr,
        stopDistancePrice: stopDist,
        proximityState,
        proximityLabel,
        h1StructureStatus: `H1: ${h1.priceState} · ${h1.control} · ${h1.continuationOrShift}`,
        m15StructureStatus: `M15: ${m15.priceState} · ${m15.control} · ${m15.continuationOrShift}`,
        resistanceZoneStatus,
        breakoutStrengthLabel,
        newsRiskSummary,
        thesisStatus,
        alertSeverity,
        alertMessage,
        duplicateOrderSuppressed: true,
        estimatedRiskUsdIfFilled,
        lotVerificationNotice: order.lotSizeVerified && order.lotSize !== null
          ? `Verified MT5 volume: ${order.lotSize.toFixed(2)} lots (est. risk $${(estimatedRiskUsdIfFilled ?? 0).toFixed(2)} on ${stopDist.toFixed(dp)} SL).`
          : 'Lot size NOT verified — confirm exact lot volume & take-profit directly inside your MT5 terminal.',
        executionControlNotice:
          'Read-only monitor: SAPPLER never silently modifies or cancels your confirmed MT5 order. All execution decisions remain strictly yours.',
      });
    });
}

export function describeRecommendationChange(
  previous: OrderRecommendationJournalEntry | undefined,
  next: IntelligentOrderGeneratorReport
): string | null {
  if (!previous || previous.isHistoricalLessonSeed) {
    return 'Initial recommendation recorded for current session.';
  }
  const changes: string[] = [];
  if (previous.stage !== next.stage) {
    changes.push(`Stage changed ${previous.stage} → ${next.stage}`);
  }
  if (previous.opportunityMode !== next.opportunityMode) {
    changes.push(`Mode changed ${previous.opportunityMode} → ${next.opportunityMode}`);
  }
  const activePlan =
    next.stage === 'BUY' ? next.buyPlan : next.stage === 'SELL' ? next.sellPlan : null;
  if (activePlan) {
    if (previous.orderType !== activePlan.orderType) {
      changes.push(`Order type ${previous.orderType} → ${activePlan.orderType}`);
    }
    if (previous.entryPrice !== null && Math.abs(previous.entryPrice - activePlan.entryPrice) >= 0.5) {
      changes.push(`Entry ${previous.entryPrice.toFixed(2)} → ${activePlan.entryPrice.toFixed(2)}`);
    }
    if (previous.stopLoss !== null && Math.abs(previous.stopLoss - activePlan.stopLoss) >= 0.5) {
      changes.push(`SL ${previous.stopLoss.toFixed(2)} → ${activePlan.stopLoss.toFixed(2)}`);
    }
  }
  if (previous.strategyVersion !== next.strategyContext.strategyVersion || previous.strategyId !== next.strategyContext.strategyId) {
    changes.push(`Strategy ${previous.strategyName} → ${next.strategyContext.strategyName}`);
  }
  return changes.length > 0 ? changes.join(' · ') : 'Market conditions / confidence refreshed.';
}

export function buildIntelligentOrderGeneratorReport(
  input: OrderGeneratorInput
): IntelligentOrderGeneratorReport {
  const nowMs = input.referenceTimeMs ?? Date.now();
  const dp = input.decimalPlaces;
  const opportunityMode: OpportunityDetectionMode = input.opportunityMode ?? 'AGGRESSIVE';
  const riskSettings = input.riskSettings ?? DEFAULT_RISK_SETTINGS_FALLBACK;
  const brokerSpec =
    input.brokerSpec ?? getDefaultBrokerSpec(input.symbol, input.category);
  const externalPendingOrders = input.externalPendingOrders ?? [];

  const mechanics =
    input.marketMechanics ??
    buildMultiTimeframeMarketMechanics({
      symbol: input.symbol,
      decimalPlaces: dp,
      h4Candles: input.h4Candles,
      h1Candles: input.h1Candles,
      m15Candles: input.m15Candles,
      marketStructure: input.marketStructure,
      supportResistance: input.supportResistance,
      liquidity: input.liquidity,
      multiTimeframe: input.multiTimeframe,
    });

  const isExperimentalPreview = Boolean(input.previewStrategy);
  const strategyMeta = input.previewStrategy
    ? {
        strategyId: input.previewStrategy.id,
        strategyName: input.previewStrategy.name,
        strategyVersion: input.previewStrategy.version,
        deploymentId: `preview_${input.previewStrategy.id}`,
        isExperimentalPreview: true,
        minRiskReward: input.previewStrategy.rules.minRiskReward,
        targetRMultiple: input.previewStrategy.rules.targetRMultiple,
      }
    : input.activeStrategy
      ? {
          strategyId: input.activeStrategy.strategyId,
          strategyName: input.activeStrategy.strategyName,
          strategyVersion: input.activeStrategy.strategyVersion,
          deploymentId: input.activeStrategy.deploymentId,
          isExperimentalPreview: false,
          minRiskReward: input.activeStrategy.rulesSnapshot.minRiskReward,
          targetRMultiple: input.activeStrategy.rulesSnapshot.targetRMultiple,
        }
      : {
          strategyId: 'strat_exp_001_v1_0',
          strategyName: 'V0 – Baseline Control',
          strategyVersion: 'v1.0',
          deploymentId: 'dep_v0_baseline_control',
          isExperimentalPreview: false,
          minRiskReward: 1.8,
          targetRMultiple: 2.0,
        };

  const openExposure = calculateOpenTradesExposure({
    openTrades: input.openTrades ?? [],
    externalOpenCount: riskSettings.externalOpenPositionsCount,
    externalOpenLots: riskSettings.externalOpenTotalLots,
    externalOpenRiskUsd: riskSettings.externalOpenRiskUsd,
    getSpec: (sym) =>
      sym.toUpperCase() === input.symbol.toUpperCase()
        ? brokerSpec
        : getDefaultBrokerSpec(sym, 'METALS'),
  });

  const externalPendingEvaluations = evaluateExternalPendingOrders({
    orders: externalPendingOrders,
    symbol: input.symbol,
    currentPrice: input.currentPrice,
    atrH1: input.atrH1 || input.atrH4 || 12,
    dp,
    mechanics,
    tradingScenarios: input.tradingScenarios,
    brokerSpec,
  });

  const dataUncalculable =
    !input.dataReliable ||
    !Number.isFinite(input.currentPrice) ||
    input.currentPrice <= 0 ||
    (input.tradingScenarios.dataState.isStaleOrMissing &&
      (!mechanics.frames.H4.dataAvailable && !mechanics.frames.H1.dataAvailable));

  const buyPlan = dataUncalculable
    ? null
    : buildDirectionalOrderPlan({
        direction: 'BUY',
        input,
        scenario: input.tradingScenarios.buyScenario,
        mechanics,
        riskSettings,
        brokerSpec,
        openExposure,
        externalPendingOrders,
        opportunityMode,
        strategyMeta,
        nowMs,
      });

  const sellPlan = dataUncalculable
    ? null
    : buildDirectionalOrderPlan({
        direction: 'SELL',
        input,
        scenario: input.tradingScenarios.sellScenario,
        mechanics,
        riskSettings,
        brokerSpec,
        openExposure,
        externalPendingOrders,
        opportunityMode,
        strategyMeta,
        nowMs,
      });

  // Determine Stage (A: BUY, B: SELL, C: WAIT)
  let stage: OrderGeneratorStage = 'WAIT';
  let favoredDirection: 'BUY' | 'SELL' | 'NEUTRAL' = 'NEUTRAL';
  const buyActionable = Boolean(buyPlan?.isActionableInCurrentMode);
  const sellActionable = Boolean(sellPlan?.isActionableInCurrentMode);

  if (buyActionable && sellActionable && buyPlan && sellPlan) {
    if (buyPlan.confidenceScore >= sellPlan.confidenceScore + 6) {
      stage = 'BUY';
      favoredDirection = 'BUY';
    } else if (sellPlan.confidenceScore >= buyPlan.confidenceScore + 6) {
      stage = 'SELL';
      favoredDirection = 'SELL';
    } else {
      // Both valid & closely matched — favor higher classification, else WAIT with side-by-side comparison
      if (buyPlan.setupClassification === 'CONFIRMED_SETUP' && sellPlan.setupClassification !== 'CONFIRMED_SETUP') {
        stage = 'BUY';
        favoredDirection = 'BUY';
      } else if (sellPlan.setupClassification === 'CONFIRMED_SETUP' && buyPlan.setupClassification !== 'CONFIRMED_SETUP') {
        stage = 'SELL';
        favoredDirection = 'SELL';
      } else {
        stage = 'WAIT';
        favoredDirection = buyPlan.confidenceScore >= sellPlan.confidenceScore ? 'BUY' : 'SELL';
      }
    }
  } else if (buyActionable && buyPlan) {
    stage = 'BUY';
    favoredDirection = 'BUY';
  } else if (sellActionable && sellPlan) {
    stage = 'SELL';
    favoredDirection = 'SELL';
  } else {
    stage = 'WAIT';
    if (buyPlan && sellPlan) {
      if (buyPlan.confidenceScore >= sellPlan.confidenceScore + 8 && buyPlan.isTechnicallyValid) {
        favoredDirection = 'BUY';
      } else if (sellPlan.confidenceScore >= buyPlan.confidenceScore + 8 && sellPlan.isTechnicallyValid) {
        favoredDirection = 'SELL';
      }
    }
  }

  const stageHeadline =
    stage === 'BUY' && buyPlan
      ? `STAGE A — BUY (${buyPlan.orderTypeLabel} · ${buyPlan.setupClassification === 'CONFIRMED_SETUP' ? 'CONFIRMED' : 'DEVELOPING'})`
      : stage === 'SELL' && sellPlan
        ? `STAGE B — SELL (${sellPlan.orderTypeLabel} · ${sellPlan.setupClassification === 'CONFIRMED_SETUP' ? 'CONFIRMED' : 'DEVELOPING'})`
        : dataUncalculable
          ? 'STAGE C — WAIT (INSUFFICIENT RELIABLE DATA — PLANS CANNOT YET BE CALCULATED)'
          : 'WAIT — NO IMMEDIATE ENTRY. CONDITIONAL BUY AND SELL PLANS PREPARED.';

  const stageSubtext =
    stage === 'BUY' && buyPlan
      ? `${buyPlan.setupClassificationLabel} under ${opportunityMode} detection mode (Confidence ${buyPlan.confidenceScore}%). ${buyPlan.isSizingApproved ? `Verified ${buyPlan.lotSizeLots.toFixed(2)}L.` : 'Broker specs unverified — verify in Risk Desk before executing.'}`
      : stage === 'SELL' && sellPlan
        ? `${sellPlan.setupClassificationLabel} under ${opportunityMode} detection mode (Confidence ${sellPlan.confidenceScore}%). ${sellPlan.isSizingApproved ? `Verified ${sellPlan.lotSizeLots.toFixed(2)}L.` : 'Broker specs unverified — verify in Risk Desk before executing.'}`
        : dataUncalculable
          ? 'Live/historical multi-timeframe candles are missing or stale; wait for verified Twelve Data candles before calculating pending order levels.'
          : `${mechanics.failedBreakoutReclaimDetected ? `${mechanics.reassessmentSummary} ` : ''}Both conditional BUY and SELL pending plans are prepared below with exact activation triggers, invalidation levels, and risk budgets.`;

  // Combined risk summary (Rule D)
  const activePlanForRisk = stage === 'BUY' ? buyPlan : stage === 'SELL' ? sellPlan : null;
  const proposedRiskUsd = activePlanForRisk ? activePlanForRisk.monetaryRiskUsd : 0;
  const unverifiedPendingLotsCount = externalPendingEvaluations.filter(
    (e) => !e.order.lotSizeVerified
  ).length;
  const verifiedPendingRiskUsd = externalPendingEvaluations.reduce(
    (acc, e) => acc + (e.estimatedRiskUsdIfFilled ?? 0),
    0
  );
  const capitalBase = riskSettings.accountEquity ?? riskSettings.accountBalance;
  const combinedRiskUsd = Number(
    (openExposure.totalOpenRiskUsd + verifiedPendingRiskUsd + proposedRiskUsd).toFixed(2)
  );
  const combinedRiskPercent = Number(
    ((combinedRiskUsd / Math.max(1, capitalBase)) * 100).toFixed(2)
  );
  const exceedsDailyCap = combinedRiskPercent > riskSettings.maxDailyDrawdownPercent;

  // 8 Live Monitoring Alert Triggers
  const approachingBuy = Boolean(
    buyPlan && Math.abs(input.currentPrice - buyPlan.entryPrice) <= Math.max(input.atrH1 || 10, 8)
  );
  const approachingSell = Boolean(
    sellPlan && Math.abs(input.currentPrice - sellPlan.entryPrice) <= Math.max(input.atrH1 || 10, 8)
  );
  const approachingExt = externalPendingEvaluations.some(
    (e) => e.proximityState === 'APPROACHING_ENTRY' || e.proximityState === 'TRIGGERED_OR_ABOVE'
  );
  const m15ConfActive = Boolean(
    buyPlan?.qualityChecklist.find((q) => q.id === 'M15_CONFIRMATION')?.status === 'SATISFIED' ||
      sellPlan?.qualityChecklist.find((q) => q.id === 'M15_CONFIRMATION')?.status === 'SATISFIED'
  );
  const breakoutRetestDeveloping =
    input.tradingScenarios.buyScenario.breakoutRetest.classification === 'POTENTIAL_BREAKOUT' ||
    input.tradingScenarios.buyScenario.breakoutRetest.classification === 'SUCCESSFUL_RETEST' ||
    input.tradingScenarios.sellScenario.breakoutRetest.classification === 'POTENTIAL_BREAKOUT' ||
    input.tradingScenarios.sellScenario.breakoutRetest.classification === 'SUCCESSFUL_RETEST';
  const sweepChanged =
    mechanics.failedBreakoutReclaimDetected || input.liquidity.sweepEvents.length > 0;
  const structShift =
    mechanics.frames.M15.chochDetected !== 'NONE' ||
    mechanics.frames.H1.chochDetected !== 'NONE' ||
    mechanics.frames.H4.chochDetected !== 'NONE';
  const newsElevated =
    input.tradingScenarios.economicNewsFilter.exposureStatus === 'BLOCKED_HIGH_RISK' ||
    input.tradingScenarios.economicNewsFilter.exposureStatus === 'CAUTION';
  const anyInvalidated =
    externalPendingEvaluations.some((e) => e.thesisStatus === 'INVALIDATED') ||
    buyPlan?.setupClassification === 'INVALIDATED_SETUP' ||
    sellPlan?.setupClassification === 'INVALIDATED_SETUP';

  const monitoringTriggers: OrderMonitoringAlertTrigger[] = [
    {
      id: 'PRICE_APPROACHING_ENTRY',
      label: 'Price Approaching Proposed / Active Entry',
      active: approachingBuy || approachingSell || approachingExt,
      severity: approachingExt || approachingBuy || approachingSell ? 'READY' : 'INFO',
      detail: approachingExt
        ? externalPendingEvaluations
            .filter((e) => e.proximityState === 'APPROACHING_ENTRY' || e.proximityState === 'TRIGGERED_OR_ABOVE')
            .map((e) => e.proximityLabel)
            .join(' | ')
        : approachingBuy && buyPlan
          ? `Spot ${formatRawPrice(input.currentPrice, dp)} approaching BUY entry ${formatRawPrice(buyPlan.entryPrice, dp)}.`
          : approachingSell && sellPlan
            ? `Spot ${formatRawPrice(input.currentPrice, dp)} approaching SELL entry ${formatRawPrice(sellPlan.entryPrice, dp)}.`
            : 'Monitoring live distance to conditional entry zones and active MT5 pending triggers.',
    },
    {
      id: 'M15_CONFIRMATION',
      label: 'M15 Closed-Bar Confirmation',
      active: m15ConfActive,
      severity: m15ConfActive ? 'READY' : 'INFO',
      detail: m15ConfActive
        ? 'M15 closed-bar entry confirmation detected.'
        : 'Awaiting completed M15 BOS, rejection close, or failed reclaim.',
    },
    {
      id: 'BREAKOUT_RETEST_DEVELOPING',
      label: 'Breakout / Retest Developing',
      active: breakoutRetestDeveloping,
      severity: breakoutRetestDeveloping ? 'READY' : 'INFO',
      detail: `BUY: ${input.tradingScenarios.buyScenario.breakoutRetest.statusLabel} | SELL: ${input.tradingScenarios.sellScenario.breakoutRetest.statusLabel}.`,
    },
    {
      id: 'LIQUIDITY_SWEEP_CHANGE',
      label: 'Liquidity Sweep / Reclaim Event',
      active: sweepChanged,
      severity: mechanics.failedBreakoutReclaimDetected ? 'WARNING' : 'INFO',
      detail: mechanics.failedBreakoutReclaimDetected
        ? mechanics.reassessmentSummary
        : input.liquidity.sweepEvents.length > 0
          ? `${input.liquidity.sweepEvents.length} closed-bar liquidity sweep event(s) logged.`
          : 'No active opposing liquidity sweep changing current setup.',
    },
    {
      id: 'MARKET_STRUCTURE_SHIFT',
      label: 'Market Structure Shift (CHoCH)',
      active: structShift,
      severity: structShift ? 'WARNING' : 'INFO',
      detail: structShift
        ? `CHoCH detected — H4:${mechanics.frames.H4.chochDetected} H1:${mechanics.frames.H1.chochDetected} M15:${mechanics.frames.M15.chochDetected}.`
        : 'No fresh H4/H1/M15 CHoCH shift detected.',
    },
    {
      id: 'NEWS_RISK_INCREASE',
      label: 'Economic News Volatility Exposure',
      active: newsElevated,
      severity:
        input.tradingScenarios.economicNewsFilter.exposureStatus === 'BLOCKED_HIGH_RISK'
          ? 'CRITICAL'
          : newsElevated
            ? 'WARNING'
            : 'INFO',
      detail: input.tradingScenarios.economicNewsFilter.warningMessage,
    },
    {
      id: 'SETUP_INVALIDATED',
      label: 'Setup / Pending Order Invalidation',
      active: anyInvalidated,
      severity: anyInvalidated ? 'CRITICAL' : 'INFO',
      detail: externalPendingEvaluations.some((e) => e.thesisStatus === 'INVALIDATED')
        ? externalPendingEvaluations.find((e) => e.thesisStatus === 'INVALIDATED')!.alertMessage
        : anyInvalidated
          ? 'One directional plan is invalidated/blocked by geometry, risk cap, or Rule B sweep-reclaim trap.'
          : 'Active technical invalidation bounds remain intact.',
    },
    {
      id: 'EXPIRY_APPROACHING',
      label: 'Proposed Order Expiry Window',
      active: false,
      severity: 'INFO',
      detail: buyPlan || sellPlan
        ? `Current pending proposals expire ${(activePlanForRisk ?? buyPlan ?? sellPlan)!.proposedExpiryCat}. Regenerate fresh plan if unfilled at expiry.`
        : 'Expiry timer inactive until reliable candles load.',
    },
  ];

  const recommendationHash = [
    input.symbol,
    stage,
    opportunityMode,
    strategyMeta.strategyId,
    strategyMeta.strategyVersion,
    buyPlan ? `${buyPlan.orderType}:${buyPlan.entryPrice.toFixed(1)}:${buyPlan.stopLoss.toFixed(1)}:${buyPlan.setupClassification}` : 'NO_BUY',
    sellPlan ? `${sellPlan.orderType}:${sellPlan.entryPrice.toFixed(1)}:${sellPlan.stopLoss.toFixed(1)}:${sellPlan.setupClassification}` : 'NO_SELL',
  ].join('|');

  const h4Ts = input.tradingScenarios.dataState.audit.timeframeChecks.find((c) => c.timeframe === 'H4')?.latestClosedUtc ?? null;
  const h1Ts = input.tradingScenarios.dataState.audit.timeframeChecks.find((c) => c.timeframe === 'H1')?.latestClosedUtc ?? null;
  const m15Ts = input.tradingScenarios.dataState.audit.timeframeChecks.find((c) => c.timeframe === 'M15')?.latestClosedUtc ?? null;

  return Object.freeze({
    symbol: input.symbol,
    timeframe: input.timeframe,
    generatedAtUtc: formatUtcTimestamp(nowMs),
    generatedAtCat: formatCatTimestamp(nowMs),
    recommendationHash,
    stage,
    stageHeadline,
    stageSubtext,
    opportunityMode,
    dataFreshness: Object.freeze({
      isReliable: input.dataReliable && !input.tradingScenarios.dataState.isStaleOrMissing,
      operationalLabel: input.operationalLabel,
      h4TimestampUtc: h4Ts,
      h1TimestampUtc: h1Ts,
      m15TimestampUtc: m15Ts,
      warning: input.tradingScenarios.dataState.warning,
    }),
    strategyContext: Object.freeze(strategyMeta),
    buyPlan,
    sellPlan,
    comparisonSummary: Object.freeze({
      bothPlansValid: Boolean(buyPlan?.isTechnicallyValid && sellPlan?.isTechnicallyValid),
      favoredDirection,
      reason:
        buyActionable && sellActionable
          ? `Both BUY (${buyPlan!.orderTypeLabel}, ${buyPlan!.confidenceScore}%) and SELL (${sellPlan!.orderTypeLabel}, ${sellPlan!.confidenceScore}%) pass current mode thresholds; compare side by side before choosing.`
          : favoredDirection === 'BUY' && buyPlan
            ? `BUY (${buyPlan.orderTypeLabel}, ${buyPlan.confidenceScore}%) leads on current structure, mechanics, and Rule A–E compliance.`
            : favoredDirection === 'SELL' && sellPlan
              ? `SELL (${sellPlan.orderTypeLabel}, ${sellPlan.confidenceScore}%) leads on current structure, mechanics, and Rule A–E compliance.`
              : 'Neither side holds an unblocked technical advantage — preserve capital and monitor conditional triggers.',
    }),
    waitBrief: Object.freeze({
      bannerText: dataUncalculable
        ? 'WAIT — INSUFFICIENT RELIABLE DATA TO CALCULATE MEANINGFUL LEVELS.'
        : 'WAIT — NO IMMEDIATE ENTRY. CONDITIONAL BUY AND SELL PLANS PREPARED.',
      whyWait: dataUncalculable
        ? 'Required multi-timeframe candles are unavailable or stale; calculations are paused to avoid fabricated levels.'
        : [
            ...(buyPlan?.blockingReasons.slice(0, 2).map((r) => `BUY: ${r}`) ?? []),
            ...(sellPlan?.blockingReasons.slice(0, 2).map((r) => `SELL: ${r}`) ?? []),
          ].join(' | ') || 'Awaiting cleaner structural confirmation and liquidity alignment.',
      buyActivationSummary: buyPlan
        ? `${buyPlan.orderTypeLabel} @ ${formatRawPrice(buyPlan.entryPrice, dp)} (SL ${formatRawPrice(buyPlan.stopLoss, dp)}, TP1 ${formatRawPrice(buyPlan.tp1, dp)} / ${buyPlan.rrTp1.toFixed(2)}R): ${buyPlan.confirmationRequired}`
        : 'Cannot calculate BUY plan until verified candles load.',
      sellActivationSummary: sellPlan
        ? `${sellPlan.orderTypeLabel} @ ${formatRawPrice(sellPlan.entryPrice, dp)} (SL ${formatRawPrice(sellPlan.stopLoss, dp)}, TP1 ${formatRawPrice(sellPlan.tp1, dp)} / ${sellPlan.rrTp1.toFixed(2)}R): ${sellPlan.confirmationRequired}`
        : 'Cannot calculate SELL plan until verified candles load.',
      cannotCalculateLevelsReason: dataUncalculable
        ? input.tradingScenarios.dataState.warning ?? 'Insufficient verified market data to calculate pending order levels.'
        : null,
    }),
    marketMechanics: mechanics,
    externalPendingEvaluations,
    monitoringTriggers,
    combinedRiskSummary: Object.freeze({
      existingOpenPositionsCount: openExposure.totalOpenCount,
      existingPendingOrdersCount: externalPendingEvaluations.length,
      unverifiedPendingLotsCount,
      openRiskUsd: Number(openExposure.totalOpenRiskUsd.toFixed(2)),
      proposedRiskUsd: Number(proposedRiskUsd.toFixed(2)),
      combinedRiskUsd,
      combinedRiskPercent,
      maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
      exceedsDailyCap,
      summary: `${openExposure.totalOpenCount} open + ${externalPendingEvaluations.length} confirmed pending (${unverifiedPendingLotsCount} unverified MT5 lot size) + ${activePlanForRisk ? 1 : 0} active proposal = $${combinedRiskUsd.toFixed(2)} (${combinedRiskPercent.toFixed(2)}% vs ${riskSettings.maxDailyDrawdownPercent.toFixed(1)}% daily cap).`,
    }),
    nonAutonomousNotice:
      'Analytical Decision Support Only — Manual MT5 transfer required. SAPPLER never executes, modifies, or cancels live broker orders autonomously.',
  });
}

import type {
  AlertCondition,
  Instrument,
  MarketCategory,
  PositionSizeCalculation,
  PositionType,
  TradeRecord,
} from '../types/argon';

// 4.1 Core Multipliers & P&L Calculations
export function getPnlMultiplier(decimalPlaces: number): number {
  return decimalPlaces >= 4 ? 100000 : decimalPlaces === 2 ? 100 : 1000;
}

export function getContractMultiplier(category: MarketCategory): number {
  if (category === 'METALS') return 100;
  if (category === 'BONDS') return 1000;
  if (category === 'CRYPTO' || category === 'STOCKS' || category === 'INDICES') return 1;
  return 100000;
}

export function getGeneralPipMultiplier(decimalPlaces: number): number {
  return decimalPlaces >= 4 ? 10000 : decimalPlaces === 2 ? 100 : 10;
}

export function getSurveillancePipMultiplier(decimalPlaces: number): number {
  return decimalPlaces >= 4 ? 10000 : decimalPlaces === 2 ? 100 : 1000;
}

export function getCsvPipMultiplier(symbol: string, price: number): number {
  if (symbol.toUpperCase().includes('XAU')) return 10;
  if (symbol.toUpperCase().includes('JPY') || price >= 20) return 100;
  return 10000;
}

export function calculateUnrealizedPnl(
  trade: Pick<TradeRecord, 'type' | 'entryPrice' | 'lotSize'>,
  currentPrice: number,
  decimalPlaces: number
): number {
  const pnlMultiplier = getPnlMultiplier(decimalPlaces);
  const priceDiff =
    trade.type === 'BUY' ? currentPrice - trade.entryPrice : trade.entryPrice - currentPrice;
  return priceDiff * trade.lotSize * pnlMultiplier;
}

export interface ClosedTradeAnalytics {
  totalClosed: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  grossProfit: number;
  grossLoss: number;
  netRealizedPnl: number;
  profitFactor: number;
}

export function computeClosedTradeAnalytics(closedTrades: TradeRecord[]): ClosedTradeAnalytics {
  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let netRealizedPnl = 0;

  for (const t of closedTrades) {
    netRealizedPnl += t.realizedPnl;
    if (t.realizedPnl > 0) {
      wins += 1;
      grossProfit += t.realizedPnl;
    } else if (t.realizedPnl < 0) {
      losses += 1;
      grossLoss += Math.abs(t.realizedPnl);
    } else {
      breakeven += 1;
    }
  }

  const totalClosed = closedTrades.length;
  const winRate = totalClosed > 0 ? (wins / totalClosed) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.9 : 0;

  return {
    totalClosed,
    wins,
    losses,
    breakeven,
    winRate,
    grossProfit,
    grossLoss,
    netRealizedPnl,
    profitFactor,
  };
}

// 4.2 Exponential Moving Averages (SMA-seeded EMA 20 & EMA 50; NaN during pre-seed warm-up)
export function calculateEMA(prices: number[], period: number): number[] {
  const n = prices.length;
  if (n === 0) return [];
  const p = Math.max(1, Math.floor(period));
  const result = new Array<number>(n).fill(Number.NaN);
  if (n < p) return result;

  let seedSum = 0;
  for (let i = 0; i < p; i++) {
    seedSum += prices[i];
  }
  let ema = seedSum / p;
  result[p - 1] = ema;

  const k = 2 / (p + 1);
  for (let i = p; i < n; i++) {
    ema = (prices[i] - ema) * k + ema;
    result[i] = ema;
  }
  return result;
}

// 4.6 Forward Position Sizing & Reverse SL Calculator
export function calculatePositionSize(params: {
  accountBalance: number;
  riskPercent: number;
  leverage: number;
  maxDailyDrawdownPercent: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  type: PositionType;
  category: MarketCategory;
  decimalPlaces: number;
}): PositionSizeCalculation {
  const safeBalance = Math.max(1, params.accountBalance);
  const safeRiskPct = Math.max(0.01, params.riskPercent);
  const safeLeverage = Math.max(1, params.leverage);
  const contractMult = getContractMultiplier(params.category);
  const pipMult = getGeneralPipMultiplier(params.decimalPlaces);
  const isLong = params.type === 'BUY';

  const riskCash = safeBalance * (safeRiskPct / 100);
  const slDist = Math.max(Math.abs(params.entryPrice - params.stopLoss), 1e-6);
  const tpDist = Math.abs(params.takeProfit - params.entryPrice);
  const lotSize = Math.max(0.01, riskCash / (slDist * contractMult));
  const miniLots = lotSize * 10;
  const microLots = lotSize * 100;
  const units = lotSize * contractMult;
  const slPips = slDist * pipMult;
  const pipValueCash = slPips > 0 ? riskCash / slPips : 0;
  const riskRewardRatio = tpDist / slDist;
  const potentialProfitCash = riskCash * riskRewardRatio;
  const expectedValueAt50Wr = 0.5 * potentialProfitCash - 0.5 * riskCash;
  const breakEvenWinRatePct = (1 / (1 + Math.max(riskRewardRatio, 1e-6))) * 100;
  const notionalUsd = units * params.entryPrice;
  const requiredMarginUsd = notionalUsd / safeLeverage;
  const effectiveLeverage = notionalUsd / safeBalance;
  const tp1 = isLong ? params.entryPrice + slDist : Math.max(0, params.entryPrice - slDist);
  const tp2 = isLong ? params.entryPrice + 2 * slDist : Math.max(0, params.entryPrice - 2 * slDist);
  const tp3 = isLong ? params.entryPrice + 3 * slDist : Math.max(0, params.entryPrice - 3 * slDist);
  const consecutiveLossesToDailyCap = Math.max(
    1,
    Math.floor(params.maxDailyDrawdownPercent / safeRiskPct)
  );

  return {
    riskCash,
    slDist,
    tpDist,
    lotSize,
    miniLots,
    microLots,
    units,
    slPips,
    pipValueCash,
    riskRewardRatio,
    potentialProfitCash,
    expectedValueAt50Wr,
    breakEvenWinRatePct,
    notionalUsd,
    requiredMarginUsd,
    effectiveLeverage,
    tp1,
    tp2,
    tp3,
    consecutiveLossesToDailyCap,
  };
}

export function calculateStopLossFromLotSize(params: {
  accountBalance: number;
  riskPercent: number;
  desiredLotSize: number;
  entryPrice: number;
  type: PositionType;
  category: MarketCategory;
  decimalPlaces: number;
}): { maxPriceDistance: number; maxPipsDistance: number; calculatedSlPrice: number } {
  const safeBalance = Math.max(1, params.accountBalance);
  const safeRiskPct = Math.max(0.01, params.riskPercent);
  const contractMult = getContractMultiplier(params.category);
  const pipMult = getGeneralPipMultiplier(params.decimalPlaces);
  const riskCash = safeBalance * (safeRiskPct / 100);
  const maxPriceDistance = riskCash / (Math.max(0.01, params.desiredLotSize) * contractMult);
  const maxPipsDistance = maxPriceDistance * pipMult;
  const calculatedSlPrice =
    params.type === 'BUY'
      ? Math.max(0.0001, params.entryPrice - maxPriceDistance)
      : params.entryPrice + maxPriceDistance;
  return { maxPriceDistance, maxPipsDistance, calculatedSlPrice };
}

// ============================================================================
// PART 3 & PART 7: DIRECTIONAL GEOMETRY VALIDATION & VERIFIED BROKER SIZING
// ============================================================================

export interface DirectionalTradeGeometryCheck {
  readonly valid: boolean;
  readonly errors: ReadonlyArray<string>;
  readonly riskDistance: number;
  readonly rewardTp1Distance: number;
  readonly rewardTp2Distance: number | null;
  readonly rewardTp3Distance: number | null;
  readonly rr1: number;
  readonly rr2: number | null;
  readonly rr3: number | null;
}

/**
 * Strictly validates BUY and SELL directional trade geometry independently:
 * - BUY:  SL < Entry < TP1 < TP2 [< TP3]
 * - SELL: SL > Entry > TP1 > TP2 [> TP3]
 * Never mixes BUY entry with SELL stop loss or take profit levels.
 */
export function validateDirectionalTradeGeometry(params: {
  readonly direction: PositionType;
  readonly entryPrice: number;
  readonly stopLoss: number;
  readonly tp1: number;
  readonly tp2?: number | null;
  readonly tp3?: number | null;
}): DirectionalTradeGeometryCheck {
  const { direction, entryPrice, stopLoss, tp1, tp2 = null, tp3 = null } = params;
  const errors: string[] = [];
  const isBuy = direction === 'BUY';

  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    errors.push('Entry price must be a finite positive number.');
  }
  if (!Number.isFinite(stopLoss) || stopLoss <= 0) {
    errors.push('Stop loss must be a finite positive number.');
  }
  if (!Number.isFinite(tp1) || tp1 <= 0) {
    errors.push('Take profit 1 must be a finite positive number.');
  }

  if (errors.length === 0) {
    if (isBuy) {
      if (!(stopLoss < entryPrice)) {
        errors.push(`Invalid BUY geometry: Stop Loss (${stopLoss}) must be strictly below Entry (${entryPrice}).`);
      }
      if (!(tp1 > entryPrice)) {
        errors.push(`Invalid BUY geometry: TP1 (${tp1}) must be strictly above Entry (${entryPrice}).`);
      }
      if (tp2 !== null && Number.isFinite(tp2) && !(tp2 > tp1)) {
        errors.push(`Invalid BUY geometry: TP2 (${tp2}) must be strictly above TP1 (${tp1}).`);
      }
      if (tp3 !== null && Number.isFinite(tp3) && tp2 !== null && Number.isFinite(tp2) && !(tp3 > tp2)) {
        errors.push(`Invalid BUY geometry: TP3 (${tp3}) must be strictly above TP2 (${tp2}).`);
      }
    } else {
      if (!(stopLoss > entryPrice)) {
        errors.push(`Invalid SELL geometry: Stop Loss (${stopLoss}) must be strictly above Entry (${entryPrice}).`);
      }
      if (!(tp1 < entryPrice)) {
        errors.push(`Invalid SELL geometry: TP1 (${tp1}) must be strictly below Entry (${entryPrice}).`);
      }
      if (tp2 !== null && Number.isFinite(tp2) && !(tp2 < tp1)) {
        errors.push(`Invalid SELL geometry: TP2 (${tp2}) must be strictly below TP1 (${tp1}).`);
      }
      if (tp3 !== null && Number.isFinite(tp3) && tp2 !== null && Number.isFinite(tp2) && !(tp3 < tp2)) {
        errors.push(`Invalid SELL geometry: TP3 (${tp3}) must be strictly below TP2 (${tp2}).`);
      }
    }
  }

  const riskDistance = isBuy
    ? Math.max(0, entryPrice - stopLoss)
    : Math.max(0, stopLoss - entryPrice);
  const rewardTp1Distance = isBuy
    ? Math.max(0, tp1 - entryPrice)
    : Math.max(0, entryPrice - tp1);
  const rewardTp2Distance =
    tp2 !== null && Number.isFinite(tp2)
      ? isBuy
        ? Math.max(0, tp2 - entryPrice)
        : Math.max(0, entryPrice - tp2)
      : null;
  const rewardTp3Distance =
    tp3 !== null && Number.isFinite(tp3)
      ? isBuy
        ? Math.max(0, tp3 - entryPrice)
        : Math.max(0, entryPrice - tp3)
      : null;

  const safeRisk = riskDistance > 1e-6 ? riskDistance : 0;
  const rr1 = safeRisk > 0 ? Number((rewardTp1Distance / safeRisk).toFixed(2)) : 0;
  const rr2 =
    safeRisk > 0 && rewardTp2Distance !== null
      ? Number((rewardTp2Distance / safeRisk).toFixed(2))
      : null;
  const rr3 =
    safeRisk > 0 && rewardTp3Distance !== null
      ? Number((rewardTp3Distance / safeRisk).toFixed(2))
      : null;

  return Object.freeze({
    valid: errors.length === 0 && riskDistance > 0 && rewardTp1Distance > 0,
    errors: Object.freeze(errors),
    riskDistance: Number(riskDistance.toFixed(6)),
    rewardTp1Distance: Number(rewardTp1Distance.toFixed(6)),
    rewardTp2Distance: rewardTp2Distance !== null ? Number(rewardTp2Distance.toFixed(6)) : null,
    rewardTp3Distance: rewardTp3Distance !== null ? Number(rewardTp3Distance.toFixed(6)) : null,
    rr1,
    rr2,
    rr3,
  });
}

export interface SharedRiskRewardSummary {
  readonly geometry: DirectionalTradeGeometryCheck;
  readonly executableEntryPrice: number;
  readonly riskDistancePrice: number;
  readonly rewardTp1DistancePrice: number;
  readonly rewardTp2DistancePrice: number | null;
  readonly rewardTp3DistancePrice: number | null;
  readonly rr1: number;
  readonly rr2: number | null;
  readonly rr3: number | null;
  readonly spotRr1: number | null;
  readonly calculationFormula: string;
}

/**
 * Single source of truth for Reward-to-Risk calculation across Scenario Cards,
 * Comparison Table, WAIT Gates, Final Conclusion, and Risk Desk Transfer.
 * Always computes R:R strictly from the proposed executable entry price, stop loss, and target.
 */
export function computeSharedRiskReward(params: {
  readonly direction: PositionType;
  readonly executableEntryPrice: number;
  readonly stopLoss: number;
  readonly tp1: number;
  readonly tp2?: number | null;
  readonly tp3?: number | null;
  readonly currentSpotPrice?: number | null;
  readonly decimalPlaces?: number;
}): SharedRiskRewardSummary {
  const {
    direction,
    executableEntryPrice,
    stopLoss,
    tp1,
    tp2 = null,
    tp3 = null,
    currentSpotPrice = null,
    decimalPlaces = 2,
  } = params;
  const isBuy = direction === 'BUY';

  const geometry = validateDirectionalTradeGeometry({
    direction,
    entryPrice: executableEntryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
  });

  let spotRr1: number | null = null;
  if (
    typeof currentSpotPrice === 'number' &&
    Number.isFinite(currentSpotPrice) &&
    currentSpotPrice > 0
  ) {
    const spotRisk = isBuy ? currentSpotPrice - stopLoss : stopLoss - currentSpotPrice;
    const spotReward = isBuy ? tp1 - currentSpotPrice : currentSpotPrice - tp1;
    if (spotRisk > 1e-6 && spotReward > 0) {
      spotRr1 = Number((spotReward / spotRisk).toFixed(2));
    }
  }

  const dp = Math.max(0, Math.min(6, Math.floor(decimalPlaces)));
  const entryStr = Number.isFinite(executableEntryPrice) ? executableEntryPrice.toFixed(dp) : '—';
  const slStr = Number.isFinite(stopLoss) ? stopLoss.toFixed(dp) : '—';
  const tp1Str = Number.isFinite(tp1) ? tp1.toFixed(dp) : '—';
  const calculationFormula = geometry.valid
    ? `|TP1 ${tp1Str} − Entry ${entryStr}| (${geometry.rewardTp1Distance.toFixed(dp)}) / |SL ${slStr} − Entry ${entryStr}| (${geometry.riskDistance.toFixed(dp)}) = ${geometry.rr1.toFixed(2)}R`
    : `Invalid geometry: ${geometry.errors[0] ?? 'check Entry / SL / TP ordering'}`;

  return Object.freeze({
    geometry,
    executableEntryPrice,
    riskDistancePrice: geometry.riskDistance,
    rewardTp1DistancePrice: geometry.rewardTp1Distance,
    rewardTp2DistancePrice: geometry.rewardTp2Distance,
    rewardTp3DistancePrice: geometry.rewardTp3Distance,
    rr1: geometry.rr1,
    rr2: geometry.rr2,
    rr3: geometry.rr3,
    spotRr1,
    calculationFormula,
  });
}

export interface BrokerSpecDefaults {
  readonly symbol: string;
  readonly brokerLabel: string;
  readonly accountCurrency: string;
  readonly contractSize: number | null;
  readonly tickSize: number | null;
  readonly tickValue: number | null;
  readonly volumeMin: number | null;
  readonly volumeMax: number | null;
  readonly lotStep: number | null;
  readonly conversionRate: number | null;
  readonly verifiedByUser: boolean;
  readonly updatedAtUtc: string;
}

export function getDefaultBrokerSpec(symbol: string, category: MarketCategory): BrokerSpecDefaults {
  const upper = symbol.toUpperCase();
  const nowUtc = new Date().toISOString();
  if (upper.includes('XAU')) {
    return {
      symbol,
      brokerLabel: 'Standard Spot Gold CFD (Unverified Default)',
      accountCurrency: 'USD',
      contractSize: 100, // 100 troy oz per 1.00 standard lot
      tickSize: 0.01,
      tickValue: 1.0, // $1.00 per $0.01 move on 100 oz lot
      volumeMin: 0.01,
      volumeMax: 100,
      lotStep: 0.01,
      conversionRate: 1.0,
      verifiedByUser: false,
      updatedAtUtc: nowUtc,
    };
  }
  if (upper.includes('XAG')) {
    return {
      symbol,
      brokerLabel: 'Standard Spot Silver CFD (Unverified Default)',
      accountCurrency: 'USD',
      contractSize: 5000,
      tickSize: 0.001,
      tickValue: 5.0,
      volumeMin: 0.01,
      volumeMax: 50,
      lotStep: 0.01,
      conversionRate: 1.0,
      verifiedByUser: false,
      updatedAtUtc: nowUtc,
    };
  }
  if (category === 'FOREX') {
    const isJpy = upper.includes('JPY');
    return {
      symbol,
      brokerLabel: 'Standard FX Lot Spec (Unverified Default)',
      accountCurrency: 'USD',
      contractSize: 100000,
      tickSize: isJpy ? 0.001 : 0.00001,
      tickValue: isJpy ? 0.65 : 1.0,
      volumeMin: 0.01,
      volumeMax: 100,
      lotStep: 0.01,
      conversionRate: 1.0,
      verifiedByUser: false,
      updatedAtUtc: nowUtc,
    };
  }
  return {
    symbol,
    brokerLabel: 'Generic CFD Spec (Unverified Default)',
    accountCurrency: 'USD',
    contractSize: getContractMultiplier(category),
    tickSize: 0.01,
    tickValue: getContractMultiplier(category) * 0.01,
    volumeMin: 0.01,
    volumeMax: 100,
    lotStep: 0.01,
    conversionRate: 1.0,
    verifiedByUser: false,
    updatedAtUtc: nowUtc,
  };
}

export interface VerifiedPositionSizeResult {
  readonly isCalculable: boolean;
  readonly isBrokerVerified: boolean;
  readonly isSafeToTrade: boolean;
  readonly safetyStatusLabel: 'VERIFIED_SAFE' | 'UNVERIFIED_SPEC' | 'OVER_RISK' | 'BLOCKED';
  readonly unverifiedWarning: string | null;
  readonly missingFields: ReadonlyArray<string>;
  readonly geometryErrors: ReadonlyArray<string>;
  readonly rawLotSize: number;
  readonly roundedLotSize: number;
  readonly clippedByMinMax: boolean;
  readonly minLotExceedsRisk: boolean;
  readonly exceedsMaxDailyDrawdown: boolean;
  readonly exceedsCombinedExposureCap: boolean;
  readonly actualRiskPercent: number;
  readonly riskLimitWarning: string | null;
  readonly units: number;
  readonly monetaryRisk: number;
  readonly actualRiskAtRoundedLot: number;
  readonly rewardTp1Usd: number;
  readonly rewardTp2Usd: number | null;
  readonly rr1: number;
  readonly rr2: number | null;
  readonly slDistancePrice: number;
  readonly slPips: number;
  readonly valuePerPointPerLot: number;
  readonly notionalUsd: number;
  readonly requiredMarginUsd: number;
  readonly effectiveLeverage: number;
  readonly breakEvenWinRatePct: number;
  readonly consecutiveLossesToDailyCap: number;
  readonly effectiveAccountCapital: number;
  readonly existingOpenPositionsCount: number;
  readonly existingOpenTotalLots: number;
  readonly existingOpenRiskUsd: number;
  readonly combinedTotalLots: number;
  readonly combinedRiskUsd: number;
  readonly combinedRiskPercent: number;
  readonly formulaSummary: string;
}

export function calculateOpenTradesExposure(params: {
  readonly openTrades: ReadonlyArray<Pick<TradeRecord, 'symbol' | 'entryPrice' | 'stopLoss' | 'lotSize' | 'status'>>;
  readonly externalOpenCount?: number;
  readonly externalOpenLots?: number;
  readonly externalOpenRiskUsd?: number;
  readonly getSpec?: (symbol: string) => BrokerSpecDefaults;
}): {
  readonly paperOpenCount: number;
  readonly paperOpenLots: number;
  readonly paperOpenRiskUsd: number;
  readonly unstoppedPaperCount: number;
  readonly totalOpenCount: number;
  readonly totalOpenLots: number;
  readonly totalOpenRiskUsd: number;
} {
  const open = (params.openTrades ?? []).filter((t) => t.status === 'OPEN');
  let paperOpenLots = 0;
  let paperOpenRiskUsd = 0;
  let unstoppedPaperCount = 0;
  for (const t of open) {
    const lots = Math.max(0, Number(t.lotSize) || 0);
    paperOpenLots += lots;
    const spec = params.getSpec ? params.getSpec(t.symbol) : getDefaultBrokerSpec(t.symbol, 'METALS');
    const tickSize = spec.tickSize ?? 0.01;
    const tickValue = spec.tickValue ?? 1.0;
    const conv = spec.conversionRate ?? 1.0;
    const valPerPt = tickSize > 0 ? (tickValue / tickSize) * conv : 100;
    if (Number.isFinite(t.stopLoss) && t.stopLoss > 0 && Number.isFinite(t.entryPrice) && t.entryPrice > 0) {
      paperOpenRiskUsd += Math.abs(t.entryPrice - t.stopLoss) * lots * valPerPt;
    } else {
      unstoppedPaperCount += 1;
    }
  }
  const extCount = Math.max(0, Math.floor(params.externalOpenCount ?? 0));
  const extLots = Math.max(0, Number(params.externalOpenLots ?? 0) || 0);
  const extRisk = Math.max(0, Number(params.externalOpenRiskUsd ?? 0) || 0);

  return Object.freeze({
    paperOpenCount: open.length,
    paperOpenLots: Number(paperOpenLots.toFixed(2)),
    paperOpenRiskUsd: Number(paperOpenRiskUsd.toFixed(2)),
    unstoppedPaperCount,
    totalOpenCount: open.length + extCount,
    totalOpenLots: Number((paperOpenLots + extLots).toFixed(2)),
    totalOpenRiskUsd: Number((paperOpenRiskUsd + extRisk).toFixed(2)),
  });
}

export interface CombinedPendingExposureSummary {
  readonly openCount: number;
  readonly openRiskUsd: number;
  readonly activePendingCount: number;
  readonly verifiedPendingRiskUsd: number;
  readonly unverifiedPendingCount: number;
  readonly proposedOrdersCount: number;
  readonly proposedRiskUsd: number;
  readonly totalCombinedRiskUsd: number;
  readonly totalCombinedRiskPercent: number;
  readonly duplicateDetected: boolean;
  readonly duplicateReason: string | null;
  readonly exceedsDailyCap: boolean;
}

export function calculateCombinedPendingExposure(params: {
  readonly openRiskUsd: number;
  readonly openCount: number;
  readonly pendingOrders: ReadonlyArray<{
    readonly id: string;
    readonly symbol: string;
    readonly orderType: 'BUY_STOP' | 'BUY_LIMIT' | 'SELL_STOP' | 'SELL_LIMIT';
    readonly entryPrice: number;
    readonly stopLoss: number;
    readonly lotSize: number | null;
    readonly lotSizeVerified: boolean;
    readonly active: boolean;
  }>;
  readonly symbol: string;
  readonly proposedDirection: 'BUY' | 'SELL';
  readonly proposedEntryPrice: number;
  readonly proposedRiskUsd: number;
  readonly proposedOrdersCount?: number;
  readonly capitalBase: number;
  readonly maxDailyDrawdownPercent: number;
  readonly contractSize?: number;
}): CombinedPendingExposureSummary {
  const activeSameSym = params.pendingOrders.filter(
    (o) => o.active && o.symbol.toUpperCase() === params.symbol.toUpperCase()
  );
  const contractSize = Math.max(1, params.contractSize ?? 100);
  let verifiedPendingRiskUsd = 0;
  let unverifiedPendingCount = 0;
  const duplicates: string[] = [];

  for (const ord of activeSameSym) {
    if (ord.lotSize !== null && ord.lotSize > 0 && ord.lotSizeVerified) {
      verifiedPendingRiskUsd += Math.abs(ord.entryPrice - ord.stopLoss) * ord.lotSize * contractSize;
    } else {
      unverifiedPendingCount++;
    }
    const ordIsBuy = ord.orderType === 'BUY_STOP' || ord.orderType === 'BUY_LIMIT';
    const sameSide =
      (params.proposedDirection === 'BUY' && ordIsBuy) ||
      (params.proposedDirection === 'SELL' && !ordIsBuy);
    if (sameSide && Math.abs(ord.entryPrice - params.proposedEntryPrice) <= 45) {
      duplicates.push(`${ord.orderType.replace('_', ' ')} @ ${ord.entryPrice.toFixed(2)}`);
    }
  }

  const proposedCount = Math.max(0, Math.floor(params.proposedOrdersCount ?? 1));
  const totalProposedRisk = Math.max(0, params.proposedRiskUsd) * Math.max(1, proposedCount);
  const totalCombinedRiskUsd = Number(
    (Math.max(0, params.openRiskUsd) + verifiedPendingRiskUsd + totalProposedRisk).toFixed(2)
  );
  const safeCap = Math.max(1, params.capitalBase);
  const totalCombinedRiskPercent = Number(((totalCombinedRiskUsd / safeCap) * 100).toFixed(2));
  const duplicateDetected = duplicates.length > 0 || proposedCount > 1;
  const duplicateReason =
    duplicates.length > 0
      ? `Matches active confirmed pending order (${duplicates.join(', ')}) — avoid duplicate exposure unless combined risk is explicitly approved.`
      : proposedCount > 1
        ? `${proposedCount} duplicate proposed orders compound total risk to $${totalProposedRisk.toFixed(2)}.`
        : null;

  return Object.freeze({
    openCount: params.openCount,
    openRiskUsd: Number(Math.max(0, params.openRiskUsd).toFixed(2)),
    activePendingCount: activeSameSym.length,
    verifiedPendingRiskUsd: Number(verifiedPendingRiskUsd.toFixed(2)),
    unverifiedPendingCount,
    proposedOrdersCount: proposedCount,
    proposedRiskUsd: Number(totalProposedRisk.toFixed(2)),
    totalCombinedRiskUsd,
    totalCombinedRiskPercent,
    duplicateDetected,
    duplicateReason,
    exceedsDailyCap: totalCombinedRiskPercent > params.maxDailyDrawdownPercent,
  });
}

/**
 * Shared verified sizing engine used identically by BOTH RiskDeskScreen and
 * FloatingPositionCalculatorOverlay. Validates all required account, setup,
 * and broker contract specification fields before returning a verified lot size.
 */
export function calculateVerifiedPositionSize(params: {
  readonly accountBalance: number;
  readonly accountEquity?: number;
  readonly riskPercent: number;
  readonly leverage: number;
  readonly maxDailyDrawdownPercent: number;
  readonly entryPrice: number;
  readonly stopLoss: number;
  readonly tp1: number;
  readonly tp2?: number | null;
  readonly direction: PositionType;
  readonly decimalPlaces: number;
  readonly brokerSpec: BrokerSpecDefaults;
  readonly existingOpenPositionsCount?: number;
  readonly existingOpenTotalLots?: number;
  readonly existingOpenRiskUsd?: number;
}): VerifiedPositionSizeResult {
  const {
    accountBalance,
    accountEquity,
    riskPercent,
    leverage,
    maxDailyDrawdownPercent,
    entryPrice,
    stopLoss,
    tp1,
    tp2 = null,
    direction,
    decimalPlaces,
    brokerSpec,
    existingOpenPositionsCount = 0,
    existingOpenTotalLots = 0,
    existingOpenRiskUsd = 0,
  } = params;

  const effectiveAccountCapital =
    typeof accountEquity === 'number' && Number.isFinite(accountEquity) && accountEquity > 0
      ? Math.min(accountBalance, accountEquity)
      : accountBalance;
  const safeExistingCount = Math.max(0, Math.floor(existingOpenPositionsCount));
  const safeExistingLots = Math.max(0, Number(existingOpenTotalLots) || 0);
  const safeExistingRisk = Math.max(0, Number(existingOpenRiskUsd) || 0);

  const missingFields: string[] = [];
  if (!Number.isFinite(accountBalance) || accountBalance <= 0) missingFields.push('Account Balance');
  if (!brokerSpec.accountCurrency?.trim()) missingFields.push('Account Currency');
  if (!Number.isFinite(riskPercent) || riskPercent <= 0) missingFields.push('Risk %');
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) missingFields.push('Entry Price');
  if (!Number.isFinite(stopLoss) || stopLoss <= 0) missingFields.push('Stop Loss');
  if (!Number.isFinite(tp1) || tp1 <= 0) missingFields.push('Take Profit 1');
  if (!brokerSpec.symbol?.trim()) missingFields.push('Instrument Symbol');
  if (brokerSpec.contractSize === null || !Number.isFinite(brokerSpec.contractSize) || brokerSpec.contractSize <= 0) {
    missingFields.push('Contract Size');
  }
  if (brokerSpec.tickSize === null || !Number.isFinite(brokerSpec.tickSize) || brokerSpec.tickSize <= 0) {
    missingFields.push('Tick Size');
  }
  if (brokerSpec.tickValue === null || !Number.isFinite(brokerSpec.tickValue) || brokerSpec.tickValue <= 0) {
    missingFields.push('Tick Value');
  }
  if (brokerSpec.volumeMin === null || !Number.isFinite(brokerSpec.volumeMin) || brokerSpec.volumeMin <= 0) {
    missingFields.push('Min Lot Size');
  }
  if (brokerSpec.volumeMax === null || !Number.isFinite(brokerSpec.volumeMax) || brokerSpec.volumeMax <= 0) {
    missingFields.push('Max Lot Size');
  }
  if (brokerSpec.lotStep === null || !Number.isFinite(brokerSpec.lotStep) || brokerSpec.lotStep <= 0) {
    missingFields.push('Lot Step');
  }
  if (brokerSpec.conversionRate === null || !Number.isFinite(brokerSpec.conversionRate) || brokerSpec.conversionRate <= 0) {
    missingFields.push('Account Currency Conversion Rate');
  }

  const geom = validateDirectionalTradeGeometry({
    direction,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
  });

  const unverifiedWarning = !brokerSpec.verifiedByUser
    ? `Unverified Broker Spec (${brokerSpec.brokerLabel}): Confirm contract size (${brokerSpec.contractSize ?? '—'}), tick size (${brokerSpec.tickSize ?? '—'}), tick value (${brokerSpec.tickValue ?? '—'}), and lot step (${brokerSpec.lotStep ?? '—'}) against your broker's ${brokerSpec.symbol} specification in Risk Desk before approving trade size.`
    : null;

  if (missingFields.length > 0 || !geom.valid) {
    const blockedCombinedPct =
      effectiveAccountCapital > 0
        ? Number(((safeExistingRisk / effectiveAccountCapital) * 100).toFixed(2))
        : 0;
    return Object.freeze({
      isCalculable: false,
      isBrokerVerified: brokerSpec.verifiedByUser,
      isSafeToTrade: false,
      safetyStatusLabel: 'BLOCKED',
      unverifiedWarning,
      missingFields: Object.freeze(missingFields),
      geometryErrors: geom.errors,
      rawLotSize: 0,
      roundedLotSize: 0,
      clippedByMinMax: false,
      minLotExceedsRisk: false,
      exceedsMaxDailyDrawdown: false,
      exceedsCombinedExposureCap: blockedCombinedPct > Math.max(0.1, maxDailyDrawdownPercent),
      actualRiskPercent: 0,
      riskLimitWarning:
        missingFields.length > 0
          ? `Position sizing cannot be computed reliably: missing ${missingFields.join(', ')}.`
          : `Position sizing blocked: ${geom.errors[0] ?? 'invalid directional trade geometry'}.`,
      units: 0,
      monetaryRisk: Number.isFinite(effectiveAccountCapital * (riskPercent / 100))
        ? Number((effectiveAccountCapital * (riskPercent / 100)).toFixed(2))
        : 0,
      actualRiskAtRoundedLot: 0,
      rewardTp1Usd: 0,
      rewardTp2Usd: null,
      rr1: geom.rr1,
      rr2: geom.rr2,
      slDistancePrice: geom.riskDistance,
      slPips: geom.riskDistance * getGeneralPipMultiplier(decimalPlaces),
      valuePerPointPerLot: 0,
      notionalUsd: 0,
      requiredMarginUsd: 0,
      effectiveLeverage: 0,
      breakEvenWinRatePct: 0,
      consecutiveLossesToDailyCap: 0,
      effectiveAccountCapital,
      existingOpenPositionsCount: safeExistingCount,
      existingOpenTotalLots: Number(safeExistingLots.toFixed(2)),
      existingOpenRiskUsd: Number(safeExistingRisk.toFixed(2)),
      combinedTotalLots: Number(safeExistingLots.toFixed(2)),
      combinedRiskUsd: Number(safeExistingRisk.toFixed(2)),
      combinedRiskPercent: blockedCombinedPct,
      formulaSummary:
        missingFields.length > 0
          ? `Calculation blocked — missing required input(s): ${missingFields.join(', ')}.`
          : `Calculation blocked — ${geom.errors[0] ?? 'invalid directional geometry'}.`,
    });
  }

  const contractSize = brokerSpec.contractSize!;
  const tickSize = brokerSpec.tickSize!;
  const tickValue = brokerSpec.tickValue!;
  const volumeMin = brokerSpec.volumeMin!;
  const volumeMax = brokerSpec.volumeMax!;
  const lotStep = brokerSpec.lotStep!;
  const conversionRate = brokerSpec.conversionRate!;
  const safeLeverage = Math.max(1, leverage);

  // Value of a 1.00 price unit move for 1.00 standard lot in account currency
  const valuePerPointPerLot = (tickValue / tickSize) * conversionRate;
  const monetaryRisk = effectiveAccountCapital * (riskPercent / 100);
  const lossPerLotAtSl = geom.riskDistance * valuePerPointPerLot;
  const rawLotSize = lossPerLotAtSl > 0 ? monetaryRisk / lossPerLotAtSl : 0;

  // Step-aligned conservative rounding (floor to lotStep so actual risk never exceeds planned risk)
  const stepDecimals = Math.max(0, Math.min(6, Math.round(-Math.log10(lotStep))));
  const steppedLot = Math.floor((rawLotSize + 1e-12) / lotStep) * lotStep;
  const clampedLot = Math.min(volumeMax, Math.max(volumeMin, steppedLot));
  const roundedLotSize = Number(clampedLot.toFixed(stepDecimals));
  const clippedByMinMax = steppedLot < volumeMin || steppedLot > volumeMax;

  const actualRiskAtRoundedLot = Number((roundedLotSize * lossPerLotAtSl).toFixed(2));
  const actualRiskPercent =
    effectiveAccountCapital > 0
      ? Number(((actualRiskAtRoundedLot / effectiveAccountCapital) * 100).toFixed(2))
      : 0;
  const minLotExceedsRisk = steppedLot < volumeMin && actualRiskAtRoundedLot > monetaryRisk * 1.02;
  const exceedsMaxDailyDrawdown =
    actualRiskPercent > Math.max(0.1, maxDailyDrawdownPercent) ||
    riskPercent > Math.max(0.1, maxDailyDrawdownPercent);

  const combinedTotalLots = Number((roundedLotSize + safeExistingLots).toFixed(2));
  const combinedRiskUsd = Number((actualRiskAtRoundedLot + safeExistingRisk).toFixed(2));
  const combinedRiskPercent =
    effectiveAccountCapital > 0
      ? Number(((combinedRiskUsd / effectiveAccountCapital) * 100).toFixed(2))
      : 0;
  const exceedsCombinedExposureCap =
    safeExistingRisk > 0 && combinedRiskPercent > Math.max(0.1, maxDailyDrawdownPercent);

  let riskLimitWarning: string | null = null;
  if (exceedsMaxDailyDrawdown) {
    riskLimitWarning = `Actual risk (${actualRiskPercent.toFixed(2)}%, ${brokerSpec.accountCurrency} ${actualRiskAtRoundedLot.toFixed(2)}) exceeds the ${maxDailyDrawdownPercent.toFixed(1)}% daily drawdown limit. Widen balance, tighten stop distance safely, or stand aside.`;
  } else if (exceedsCombinedExposureCap) {
    riskLimitWarning = `Combined exposure across ${safeExistingCount} existing position(s) (${safeExistingLots.toFixed(2)} lots, ${brokerSpec.accountCurrency} ${safeExistingRisk.toFixed(2)}) plus proposed ${roundedLotSize.toFixed(2)} lots reaches ${combinedRiskPercent.toFixed(2)}% (${brokerSpec.accountCurrency} ${combinedRiskUsd.toFixed(2)}), exceeding your ${maxDailyDrawdownPercent.toFixed(1)}% daily drawdown cap.`;
  } else if (minLotExceedsRisk) {
    riskLimitWarning = `Raw ideal size (${rawLotSize.toFixed(4)} lots) is below broker minimum (${volumeMin} lots). Clamping to ${volumeMin} lots raises actual risk to ${actualRiskPercent.toFixed(2)}% (${brokerSpec.accountCurrency} ${actualRiskAtRoundedLot.toFixed(2)}), above your ${riskPercent.toFixed(2)}% target.`;
  } else if (steppedLot > volumeMax) {
    riskLimitWarning = `Computed size exceeded broker maximum (${volumeMax} lots) and was capped at ${volumeMax} lots.`;
  }

  const rewardTp1Usd = Number((roundedLotSize * geom.rewardTp1Distance * valuePerPointPerLot).toFixed(2));
  const rewardTp2Usd =
    geom.rewardTp2Distance !== null
      ? Number((roundedLotSize * geom.rewardTp2Distance * valuePerPointPerLot).toFixed(2))
      : null;

  const units = Number((roundedLotSize * contractSize).toFixed(2));
  const slPips = Number((geom.riskDistance * getGeneralPipMultiplier(decimalPlaces)).toFixed(1));
  const notionalUsd = Number((units * entryPrice * conversionRate).toFixed(2));
  const requiredMarginUsd = Number((notionalUsd / safeLeverage).toFixed(2));
  const effectiveLeverage = Number((notionalUsd / Math.max(1, effectiveAccountCapital)).toFixed(2));
  const breakEvenWinRatePct = Number(((1 / (1 + Math.max(geom.rr1, 1e-6))) * 100).toFixed(1));
  const consecutiveLossesToDailyCap = Math.max(
    1,
    Math.floor(maxDailyDrawdownPercent / Math.max(0.01, actualRiskPercent || riskPercent))
  );

  const isSafeToTrade =
    brokerSpec.verifiedByUser &&
    !exceedsMaxDailyDrawdown &&
    !exceedsCombinedExposureCap &&
    !minLotExceedsRisk;
  const safetyStatusLabel: VerifiedPositionSizeResult['safetyStatusLabel'] =
    exceedsMaxDailyDrawdown || exceedsCombinedExposureCap || minLotExceedsRisk
      ? 'OVER_RISK'
      : !brokerSpec.verifiedByUser
        ? 'UNVERIFIED_SPEC'
        : 'VERIFIED_SAFE';

  return Object.freeze({
    isCalculable: true,
    isBrokerVerified: brokerSpec.verifiedByUser,
    isSafeToTrade,
    safetyStatusLabel,
    unverifiedWarning,
    missingFields: Object.freeze([]),
    geometryErrors: Object.freeze([]),
    rawLotSize: Number(rawLotSize.toFixed(4)),
    roundedLotSize,
    clippedByMinMax,
    minLotExceedsRisk,
    exceedsMaxDailyDrawdown,
    exceedsCombinedExposureCap,
    actualRiskPercent,
    riskLimitWarning,
    units,
    monetaryRisk: Number(monetaryRisk.toFixed(2)),
    actualRiskAtRoundedLot,
    rewardTp1Usd,
    rewardTp2Usd,
    rr1: geom.rr1,
    rr2: geom.rr2,
    slDistancePrice: geom.riskDistance,
    slPips,
    valuePerPointPerLot: Number(valuePerPointPerLot.toFixed(4)),
    notionalUsd,
    requiredMarginUsd,
    effectiveLeverage,
    breakEvenWinRatePct,
    consecutiveLossesToDailyCap,
    effectiveAccountCapital,
    existingOpenPositionsCount: safeExistingCount,
    existingOpenTotalLots: Number(safeExistingLots.toFixed(2)),
    existingOpenRiskUsd: Number(safeExistingRisk.toFixed(2)),
    combinedTotalLots,
    combinedRiskUsd,
    combinedRiskPercent,
    formulaSummary: `Risk ${brokerSpec.accountCurrency} ${monetaryRisk.toFixed(2)} on ${brokerSpec.accountCurrency} ${effectiveAccountCapital.toFixed(0)} capital ÷ (SL ${geom.riskDistance.toFixed(decimalPlaces)} × ${valuePerPointPerLot.toFixed(2)}/pt/lot) = ${rawLotSize.toFixed(4)} → ${roundedLotSize} lots (step ${lotStep}, single risk ${actualRiskPercent.toFixed(2)}%${safeExistingLots > 0 ? `, combined ${combinedTotalLots.toFixed(2)} lots / ${combinedRiskPercent.toFixed(2)}%` : ''}).`,
  });
}

export function verifySizingParity(
  a: VerifiedPositionSizeResult,
  b: VerifiedPositionSizeResult
): { readonly isParityMatch: boolean; readonly discrepancies: ReadonlyArray<string> } {
  const discrepancies: string[] = [];
  if (a.isCalculable !== b.isCalculable) {
    discrepancies.push(`Calculability mismatch (${a.isCalculable} vs ${b.isCalculable}).`);
  }
  if (Math.abs(a.roundedLotSize - b.roundedLotSize) > 1e-6) {
    discrepancies.push(`Lot size mismatch (${a.roundedLotSize} vs ${b.roundedLotSize}).`);
  }
  if (Math.abs(a.actualRiskAtRoundedLot - b.actualRiskAtRoundedLot) > 0.02) {
    discrepancies.push(`Monetary risk mismatch ($${a.actualRiskAtRoundedLot} vs $${b.actualRiskAtRoundedLot}).`);
  }
  if (Math.abs(a.rr1 - b.rr1) > 0.01) {
    discrepancies.push(`TP1 R:R mismatch (${a.rr1} vs ${b.rr1}).`);
  }
  return Object.freeze({
    isParityMatch: discrepancies.length === 0,
    discrepancies: Object.freeze(discrepancies),
  });
}

// Formatting helpers
export function formatPrice(price: number | null | undefined, decimalPlaces = 2): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimalPlaces,
    maximumFractionDigits: decimalPlaces,
  });
}

export function formatRawPrice(price: number, decimalPlaces = 2): string {
  if (!Number.isFinite(price)) return '0';
  return price.toFixed(decimalPlaces);
}

export function formatUsd(amount: number, signed = false): string {
  if (!Number.isFinite(amount)) return '$0.00';
  const sign = signed ? (amount > 0 ? '+' : amount < 0 ? '-' : '') : amount < 0 ? '-' : '';
  return `${sign}$${Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatUtcTimestamp(epochMs: number | null | undefined): string {
  if (!epochMs || !Number.isFinite(epochMs)) return '—';
  const d = new Date(epochMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} UTC`;
}

export function formatRelativeTime(epochMs: number | null | undefined): string {
  if (!epochMs || !Number.isFinite(epochMs)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  if (hrs < 24) return remMin > 0 ? `${hrs}h ${remMin}m ago` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function getConditionLabel(condition: AlertCondition): string {
  switch (condition) {
    case 'PRICE_ABOVE':
      return 'Price Above';
    case 'PRICE_BELOW':
      return 'Price Below';
    case 'APPROACHING_SUPPORT':
      return 'Support Zone';
    case 'APPROACHING_RESISTANCE':
      return 'Resistance Zone';
    case 'S_R_BREAKOUT':
      return 'S&R Breakout';
    case 'PATTERN_CONFIRMED':
      return 'Pattern Confirmed';
  }
}

export function getUnitLabel(instrument: Pick<Instrument, 'category' | 'symbol'>): string {
  if (instrument.symbol === 'XAU/USD' || instrument.category === 'METALS') return 'pts';
  if (instrument.category === 'BONDS') return 'bps';
  return 'pips';
}

// Deterministic sine-wave mini sparkline points (no flicker)
export function generateDeterministicSparkline(
  seedStr: string,
  changePct: number,
  pointCount = 18
): number[] {
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  const phase = (hash % 360) * (Math.PI / 180);
  const freq = 0.45 + ((hash % 7) * 0.08);
  const trend = Math.max(-1, Math.min(1, changePct / 1.4));
  const points: number[] = [];
  for (let i = 0; i < pointCount; i++) {
    const t = i / (pointCount - 1);
    const wave =
      Math.sin(i * freq + phase) * 0.28 +
      Math.cos(i * (freq * 0.6) + phase * 0.5) * 0.16;
    points.push(0.5 + wave * 0.45 + (t - 0.5) * trend * 0.72);
  }
  return points;
}

// 4.10 RFC-4180 CSV Export Format
export type CsvExportScope = 'CLOSED_ONLY' | 'ALL_POSITIONS' | 'WINNERS_ONLY' | 'LOSERS_ONLY';

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateCsvFilename(now = new Date()): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const mi = String(now.getUTCMinutes()).padStart(2, '0');
  return `sappler_xau4hr_trade_history_${yyyy}${mm}${dd}_${hh}${mi}.csv`;
}

export function buildTradeHistoryCsv(
  trades: TradeRecord[],
  scope: CsvExportScope,
  includeSummary: boolean
): { csv: string; rowCount: number; byteSize: number } {
  const safeTrades = Array.isArray(trades) ? trades : [];
  const filtered = safeTrades.filter((t) => {
    if (!t) return false;
    if (scope === 'CLOSED_ONLY') return t.status === 'CLOSED';
    if (scope === 'WINNERS_ONLY') return t.status === 'CLOSED' && t.realizedPnl > 0;
    if (scope === 'LOSERS_ONLY') return t.status === 'CLOSED' && t.realizedPnl < 0;
    return true;
  });

  const header = [
    'Trade_ID',
    'Symbol',
    'Direction',
    'Status',
    'Lot_Size',
    'Entry_Price',
    'Stop_Loss',
    'Take_Profit',
    'Close_Price',
    'Pip_Delta',
    'Planned_RR',
    'Realized_PnL_USD',
    'Outcome',
    'Open_Time_UTC',
    'Close_Time_UTC',
    'Duration_Minutes',
  ];

  const rows: string[] = [header.join(',')];

  for (const t of filtered) {
    const pipMult = getCsvPipMultiplier(t.symbol, t.entryPrice);
    const pipDelta =
      t.status === 'CLOSED' && t.closePrice !== null
        ? (t.type === 'BUY' ? t.closePrice - t.entryPrice : t.entryPrice - t.closePrice) * pipMult
        : 0;
    const slDist = Math.abs(t.entryPrice - t.stopLoss);
    const tpDist = Math.abs(t.takeProfit - t.entryPrice);
    const plannedRR = slDist > 1e-6 ? tpDist / slDist : 0;
    const outcome =
      t.status !== 'CLOSED'
        ? 'OPEN'
        : t.realizedPnl > 0
          ? 'WIN'
          : t.realizedPnl < 0
            ? 'LOSS'
            : 'BREAKEVEN';
    const durationMinutes =
      t.status === 'CLOSED' && t.closeTime !== null
        ? Math.max(0, Math.round((t.closeTime - t.openTime) / 60000))
        : 0;

    const cols = [
      t.id,
      t.symbol,
      t.type,
      t.status,
      t.lotSize.toFixed(2),
      t.entryPrice.toFixed(4),
      t.stopLoss.toFixed(4),
      t.takeProfit.toFixed(4),
      t.closePrice !== null ? t.closePrice.toFixed(4) : '',
      t.status === 'CLOSED' ? pipDelta.toFixed(1) : '',
      plannedRR.toFixed(2),
      t.realizedPnl.toFixed(2),
      outcome,
      formatUtcTimestamp(t.openTime),
      t.closeTime !== null ? formatUtcTimestamp(t.closeTime) : '',
      t.status === 'CLOSED' ? String(durationMinutes) : '',
    ];

    rows.push(cols.map(escapeCsvCell).join(','));
  }

  if (includeSummary && filtered.length > 0) {
    const closedOnly = filtered.filter((t) => t.status === 'CLOSED');
    const stats = computeClosedTradeAnalytics(closedOnly);
    rows.push('');
    rows.push(
      '# SUMMARY_METRICS,Total_Records,Closed_Wins,Closed_Losses,Win_Rate_Pct,Profit_Factor,Gross_Profit_USD,Gross_Loss_USD,Net_Realized_PnL_USD'
    );
    rows.push(
      [
        '# AGGREGATE',
        filtered.length,
        stats.wins,
        stats.losses,
        `${stats.winRate.toFixed(1)}%`,
        stats.profitFactor.toFixed(2),
        stats.grossProfit.toFixed(2),
        `-${stats.grossLoss.toFixed(2)}`,
        stats.netRealizedPnl.toFixed(2),
      ].join(',')
    );
  }

  const csv = rows.join('\n');
  const byteSize = new TextEncoder().encode(csv).length;
  return { csv, rowCount: filtered.length, byteSize };
}

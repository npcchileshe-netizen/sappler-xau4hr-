import type {
  CandleStick,
  EconomicNews,
  MarketCategory,
  MarketProviderName,
  TimeframeCode,
  TradeRecord,
} from '../../types/argon';
import { calculateRollingAtr } from '../argonAnalysisEngine';
import { calculateEMA } from '../calculations';
import { analyzeMarketStructure } from './marketStructureEngine';
import { analyzeSupportResistance } from './supportResistanceEngine';
import { analyzeLiquidity } from './liquidityEngine';
import { analyzeAmd } from './amdEngine';
import { analyzeMultiTimeframe } from './multiTimeframeEngine';
import {
  evaluateTradeSetup,
  getWaitRejectionReasonLabel,
} from './tradeSetupEngine';
import type {
  CalibrationBacktestReport,
  CalibrationEngineMetrics,
  CalibrationRejectionBreakdownItem,
  DirectionalSetupScenario,
  MtfTimeframeCode,
  PaperJournalValidationSummary,
  PrimaryIndicatorsReadinessReport,
  TradeSetupEvaluation,
  WaitRejectionReasonCode,
} from './types';

export interface CalibrationValidationInput {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly decimalPlaces: number;
  readonly category: MarketCategory;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly primaryCandles: ReadonlyArray<CandleStick>;
  readonly d1Candles?: ReadonlyArray<CandleStick>;
  readonly h4Candles?: ReadonlyArray<CandleStick>;
  readonly h1Candles?: ReadonlyArray<CandleStick>;
  readonly m30Candles?: ReadonlyArray<CandleStick>;
  readonly m15Candles?: ReadonlyArray<CandleStick>;
  readonly news?: ReadonlyArray<EconomicNews>;
  readonly closedPaperTrades?: ReadonlyArray<TradeRecord>;
  /** Maximum number of causal bars evaluated in walk-forward (default 100). */
  readonly maxEvaluatedBars?: number;
  /** Number of forward bars reserved to resolve simulated trades (default 12). */
  readonly forwardWindowBars?: number;
}

interface EngineAccumulator {
  readonly label: 'BASELINE' | 'CALIBRATED';
  barsEvaluated: number;
  waitCount: number;
  buyCount: number;
  sellCount: number;
  confirmedSetupCount: number;
  developingSetupCount: number;
  noValidSetupCount: number;
  rejectionCounts: Map<WaitRejectionReasonCode, number>;
  simulatedTrades: number;
  validSetupsDetected: number;
  winningTrades: number;
  losingTrades: number;
  expiredUnresolvedTrades: number;
  falseSignals: number;
  realizedRs: number[];
  plannedRrs: number[];
  equityR: number;
  peakEquityR: number;
  maxDrawdownR: number;
  nextEligibleBarIndex: number;
}

function createAccumulator(label: 'BASELINE' | 'CALIBRATED'): EngineAccumulator {
  return {
    label,
    barsEvaluated: 0,
    waitCount: 0,
    buyCount: 0,
    sellCount: 0,
    confirmedSetupCount: 0,
    developingSetupCount: 0,
    noValidSetupCount: 0,
    rejectionCounts: new Map<WaitRejectionReasonCode, number>(),
    simulatedTrades: 0,
    validSetupsDetected: 0,
    winningTrades: 0,
    losingTrades: 0,
    expiredUnresolvedTrades: 0,
    falseSignals: 0,
    realizedRs: [],
    plannedRrs: [],
    equityR: 0,
    peakEquityR: 0,
    maxDrawdownR: 0,
    nextEligibleBarIndex: -1,
  };
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function lastFinite(arr: ReadonlyArray<number>, fallback: number): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (Number.isFinite(arr[i])) return arr[i];
  }
  return fallback;
}

function filterConfirmedChronological(
  candles?: ReadonlyArray<CandleStick>
): CandleStick[] {
  if (!candles || candles.length === 0) return [];
  return candles
    .filter(
      (c) =>
        c &&
        c.isComplete !== false &&
        Number.isFinite(c.timestamp) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close)
    )
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp);
}

function sliceCausalUpTo(
  sortedCandles: ReadonlyArray<CandleStick>,
  cutoffTimestamp: number
): CandleStick[] {
  if (sortedCandles.length === 0) return [];
  // Binary search for last candle with timestamp <= cutoffTimestamp
  let lo = 0;
  let hi = sortedCandles.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedCandles[mid].timestamp <= cutoffTimestamp) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return idx >= 0 ? sortedCandles.slice(0, idx + 1) : [];
}

function buildReadinessReportFromStructure(
  timeframe: TimeframeCode,
  provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN',
  lastTimestampUtc: string | null,
  ir: ReturnType<typeof analyzeMarketStructure>['indicatorReadiness']
): PrimaryIndicatorsReadinessReport {
  const emaAlignmentConfirmed =
    ir.ema20.readiness === 'READY' && ir.ema50.readiness === 'READY';
  const emaAlignmentCaveat =
    ir.ema50.readiness !== 'READY'
      ? `${timeframe} EMA50 is ${ir.ema50.readiness.replace(/_/g, ' ')} (${ir.ema50.closedBarsUsed}/${ir.ema50.fullWarmupBars} closed bars).`
      : null;

  return {
    sourceTimeframe: timeframe,
    provider,
    completedCandlesUsed: ir.confirmedCandleCount,
    lastUpdateTimestampUtc: lastTimestampUtc,
    ema20: {
      name: 'EMA20',
      value: ir.ema20.value,
      timeframe,
      provider,
      completedCandlesUsed: ir.ema20.closedBarsUsed,
      minRequiredBars: ir.ema20.fullWarmupBars,
      readiness: ir.ema20.readiness,
      lastUpdateTimestampUtc: lastTimestampUtc,
      note: `${timeframe} EMA20 ${ir.ema20.readiness.toLowerCase()}.`,
    },
    ema50: {
      name: 'EMA50',
      value: ir.ema50.value,
      timeframe,
      provider,
      completedCandlesUsed: ir.ema50.closedBarsUsed,
      minRequiredBars: ir.ema50.fullWarmupBars,
      readiness: ir.ema50.readiness,
      lastUpdateTimestampUtc: lastTimestampUtc,
      note: `${timeframe} EMA50 ${ir.ema50.readiness.toLowerCase()}.`,
    },
    atr14: {
      name: 'ATR14',
      value: ir.atr14.value,
      timeframe,
      provider,
      completedCandlesUsed: ir.atr14.closedBarsUsed,
      minRequiredBars: ir.atr14.fullWarmupBars,
      readiness: ir.atr14.readiness,
      lastUpdateTimestampUtc: lastTimestampUtc,
      note: `${timeframe} ATR14 ${ir.atr14.readiness.toLowerCase()}.`,
    },
    volume: {
      name: 'VOLUME',
      value: ir.volume.classification === 'UNAVAILABLE' ? null : ir.volume.latestClosedVolume,
      timeframe,
      provider,
      completedCandlesUsed: ir.confirmedCandleCount,
      minRequiredBars: 6,
      readiness: ir.volume.classification === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'READY',
      lastUpdateTimestampUtc: lastTimestampUtc,
      note: ir.volume.note,
    },
    emaAlignmentConfirmed,
    emaAlignmentCaveat,
    volumeConfirmationDisabled: ir.volume.classification === 'UNAVAILABLE',
  };
}

interface ForwardTradeOutcome {
  readonly filled: boolean;
  readonly exitBarIndex: number;
  readonly outcome: 'WIN' | 'LOSS' | 'EXPIRED';
  readonly realizedR: number;
  readonly isFalseSignal: boolean;
}

/**
 * Strictly causal post-signal trade resolution.
 * Never looks ahead when generating signals; only called AFTER decision at bar `signalIndex` is locked.
 * Uses conservative tie-break: if a single bar hits both Stop Loss and TP1, loss (-1.0R) is recorded.
 */
function simulateForwardTrade(
  candles: ReadonlyArray<CandleStick>,
  signalIndex: number,
  scenario: DirectionalSetupScenario,
  atr14: number,
  forwardWindowBars: number
): ForwardTradeOutcome {
  const signalBar = candles[signalIndex];
  const isBuy = scenario.direction === 'BUY';
  const zoneLow = Math.min(scenario.entryZoneMin, scenario.entryZoneMax);
  const zoneHigh = Math.max(scenario.entryZoneMin, scenario.entryZoneMax);

  // Determine fill bar and entry price
  let fillIndex = -1;
  let fillPrice = signalBar.close;

  const nearZoneBuffer = Math.max(atr14 * 0.2, 0.0001);
  if (signalBar.close >= zoneLow - nearZoneBuffer && signalBar.close <= zoneHigh + nearZoneBuffer) {
    fillIndex = signalIndex;
    fillPrice = signalBar.close;
  } else {
    const maxEntryWait = Math.min(candles.length - 1, signalIndex + 3);
    for (let j = signalIndex + 1; j <= maxEntryWait; j++) {
      const bar = candles[j];
      // Abort fill if invalidation/SL breached before zone entry
      if (isBuy && bar.low <= scenario.stopLoss) {
        return { filled: false, exitBarIndex: j, outcome: 'EXPIRED', realizedR: 0, isFalseSignal: false };
      }
      if (!isBuy && bar.high >= scenario.stopLoss) {
        return { filled: false, exitBarIndex: j, outcome: 'EXPIRED', realizedR: 0, isFalseSignal: false };
      }
      if (bar.low <= zoneHigh && bar.high >= zoneLow) {
        fillIndex = j;
        fillPrice = isBuy ? Math.min(bar.open, zoneHigh) : Math.max(bar.open, zoneLow);
        if (fillPrice < zoneLow || fillPrice > zoneHigh) {
          fillPrice = (zoneLow + zoneHigh) / 2;
        }
        break;
      }
    }
  }

  if (fillIndex < 0) {
    return {
      filled: false,
      exitBarIndex: signalIndex,
      outcome: 'EXPIRED',
      realizedR: 0,
      isFalseSignal: false,
    };
  }

  const risk = isBuy ? fillPrice - scenario.stopLoss : scenario.stopLoss - fillPrice;
  if (!Number.isFinite(risk) || risk <= 0) {
    return {
      filled: false,
      exitBarIndex: fillIndex,
      outcome: 'EXPIRED',
      realizedR: 0,
      isFalseSignal: false,
    };
  }

  const rr1 = Math.max(
    0.25,
    (isBuy ? scenario.tp1 - fillPrice : fillPrice - scenario.tp1) / risk
  );
  const rr2 = Math.max(
    rr1,
    (isBuy ? scenario.tp2 - fillPrice : fillPrice - scenario.tp2) / risk
  );

  let tp1Hit = false;
  let maxFavorableR = 0;
  const endBar = Math.min(candles.length - 1, fillIndex + forwardWindowBars);

  for (let k = fillIndex + 1; k <= endBar; k++) {
    const bar = candles[k];
    const barsHeld = k - fillIndex;

    const favorableMove = isBuy ? bar.high - fillPrice : fillPrice - bar.low;
    maxFavorableR = Math.max(maxFavorableR, favorableMove / risk);

    const stopBreached = isBuy ? bar.low <= scenario.stopLoss : bar.high >= scenario.stopLoss;
    const breakevenBreached = isBuy ? bar.low <= fillPrice : bar.high >= fillPrice;
    const tp1Breached = isBuy ? bar.high >= scenario.tp1 : bar.low <= scenario.tp1;
    const tp2Breached = isBuy ? bar.high >= scenario.tp2 : bar.low <= scenario.tp2;

    if (!tp1Hit) {
      // Conservative tie-break: if SL and TP1 hit on the same candle, record full SL loss
      if (stopBreached) {
        const isFalseSignal = barsHeld <= 2 || maxFavorableR < 0.5;
        return {
          filled: true,
          exitBarIndex: k,
          outcome: 'LOSS',
          realizedR: -1.0,
          isFalseSignal,
        };
      }
      if (tp2Breached) {
        return {
          filled: true,
          exitBarIndex: k,
          outcome: 'WIN',
          realizedR: round2(0.5 * rr1 + 0.5 * rr2),
          isFalseSignal: false,
        };
      }
      if (tp1Breached) {
        tp1Hit = true;
      }
    } else {
      // Remaining 50% managed at breakeven stop after TP1 hit
      if (breakevenBreached) {
        return {
          filled: true,
          exitBarIndex: k,
          outcome: 'WIN',
          realizedR: round2(0.5 * rr1),
          isFalseSignal: false,
        };
      }
      if (tp2Breached) {
        return {
          filled: true,
          exitBarIndex: k,
          outcome: 'WIN',
          realizedR: round2(0.5 * rr1 + 0.5 * rr2),
          isFalseSignal: false,
        };
      }
    }
  }

  // Window expired
  const finalBar = candles[endBar];
  const markR = (isBuy ? finalBar.close - fillPrice : fillPrice - finalBar.close) / risk;
  if (tp1Hit) {
    const remainingR = Math.max(0, Math.min(rr2, markR));
    return {
      filled: true,
      exitBarIndex: endBar,
      outcome: 'WIN',
      realizedR: round2(0.5 * rr1 + 0.5 * remainingR),
      isFalseSignal: false,
    };
  }

  return {
    filled: true,
    exitBarIndex: endBar,
    outcome: 'EXPIRED',
    realizedR: round2(Math.max(-1.0, Math.min(rr1, markR))),
    isFalseSignal: markR <= -0.5 && maxFavorableR < 0.35,
  };
}

function recordEvaluation(
  acc: EngineAccumulator,
  evaluation: TradeSetupEvaluation,
  barIndex: number,
  confirmedCandles: ReadonlyArray<CandleStick>,
  atr14: number,
  forwardWindowBars: number
): void {
  acc.barsEvaluated += 1;

  const oppClass =
    evaluation.opportunityClassification ??
    (evaluation.opportunityStatus === 'READY'
      ? 'CONFIRMED_SETUP'
      : evaluation.opportunityStatus === 'DEVELOPING'
        ? 'DEVELOPING_SETUP'
        : 'NO_VALID_SETUP');

  if (oppClass === 'CONFIRMED_SETUP') acc.confirmedSetupCount += 1;
  else if (oppClass === 'DEVELOPING_SETUP') acc.developingSetupCount += 1;
  else acc.noValidSetupCount += 1;

  if (evaluation.decision === 'BUY_CONDITIONAL') {
    acc.buyCount += 1;
  } else if (evaluation.decision === 'SELL_CONDITIONAL') {
    acc.sellCount += 1;
  } else {
    acc.waitCount += 1;
    const reasonCode: WaitRejectionReasonCode =
      evaluation.waitDiagnosis?.primaryReasonCode ?? 'UNCLEAR_STRUCTURE';
    acc.rejectionCounts.set(reasonCode, (acc.rejectionCounts.get(reasonCode) ?? 0) + 1);
    return;
  }

  // Non-overlapping disciplined forward simulation
  if (barIndex <= acc.nextEligibleBarIndex) return;

  const scenario =
    evaluation.decision === 'BUY_CONDITIONAL'
      ? evaluation.bullishScenario
      : evaluation.bearishScenario;

  if (!scenario.geometryValid || scenario.riskDistancePrice <= 0) return;

  const sim = simulateForwardTrade(
    confirmedCandles,
    barIndex,
    scenario,
    atr14,
    forwardWindowBars
  );

  if (!sim.filled) return;

  acc.simulatedTrades += 1;
  acc.validSetupsDetected += 1;
  acc.plannedRrs.push(scenario.riskRewardTp1);
  acc.realizedRs.push(sim.realizedR);

  if (sim.outcome === 'WIN') acc.winningTrades += 1;
  else if (sim.outcome === 'LOSS') acc.losingTrades += 1;
  else acc.expiredUnresolvedTrades += 1;

  if (sim.isFalseSignal) acc.falseSignals += 1;

  acc.equityR = round2(acc.equityR + sim.realizedR);
  if (acc.equityR > acc.peakEquityR) {
    acc.peakEquityR = acc.equityR;
  }
  const dd = round2(acc.peakEquityR - acc.equityR);
  if (dd > acc.maxDrawdownR) {
    acc.maxDrawdownR = dd;
  }
  acc.nextEligibleBarIndex = sim.exitBarIndex;
}

function finalizeMetrics(acc: EngineAccumulator): CalibrationEngineMetrics {
  const waitPct =
    acc.barsEvaluated > 0 ? round2((acc.waitCount / acc.barsEvaluated) * 100) : 0;

  const rejectionBreakdown: CalibrationRejectionBreakdownItem[] = Array.from(
    acc.rejectionCounts.entries()
  )
    .sort((a, b) => b[1] - a[1])
    .map(([reasonCode, count]) => ({
      reasonCode,
      label: getWaitRejectionReasonLabel(reasonCode),
      count,
      pctOfWaits: acc.waitCount > 0 ? round2((count / acc.waitCount) * 100) : 0,
    }));

  const resolvedTrades = acc.winningTrades + acc.losingTrades;
  const winRatePct =
    resolvedTrades > 0 ? round2((acc.winningTrades / resolvedTrades) * 100) : null;

  const avgRealizedR =
    acc.realizedRs.length > 0
      ? round2(acc.realizedRs.reduce((s, r) => s + r, 0) / acc.realizedRs.length)
      : null;

  const avgPlannedRr =
    acc.plannedRrs.length > 0
      ? round2(acc.plannedRrs.reduce((s, r) => s + r, 0) / acc.plannedRrs.length)
      : null;

  const falseSignalRatePct =
    acc.simulatedTrades > 0
      ? round2((acc.falseSignals / acc.simulatedTrades) * 100)
      : null;

  return {
    engineLabel: acc.label,
    barsEvaluated: acc.barsEvaluated,
    waitCount: acc.waitCount,
    waitPct,
    buyCount: acc.buyCount,
    sellCount: acc.sellCount,
    confirmedSetupCount: acc.confirmedSetupCount,
    developingSetupCount: acc.developingSetupCount,
    noValidSetupCount: acc.noValidSetupCount,
    rejectionBreakdown,
    simulatedTrades: acc.simulatedTrades,
    validSetupsDetected: acc.validSetupsDetected,
    winningTrades: acc.winningTrades,
    losingTrades: acc.losingTrades,
    expiredUnresolvedTrades: acc.expiredUnresolvedTrades,
    falseSignals: acc.falseSignals,
    falseSignalRatePct,
    winRatePct,
    avgRealizedR,
    avgPlannedRr,
    maxDrawdownR: acc.maxDrawdownR,
    netExpectancyR: avgRealizedR,
  };
}

export function summarizePaperTradingJournal(
  symbol: string,
  trades?: ReadonlyArray<TradeRecord>
): PaperJournalValidationSummary {
  const closed = (trades ?? [])
    .filter(
      (t) =>
        t &&
        t.status === 'CLOSED' &&
        (symbol === 'ALL' || t.symbol.toUpperCase() === symbol.toUpperCase())
    )
    .slice()
    .sort((a, b) => (a.closeTime ?? a.openTime) - (b.closeTime ?? b.openTime));

  if (closed.length === 0) {
    return {
      closedTradeCount: 0,
      winningCount: 0,
      losingCount: 0,
      winRatePct: null,
      avgRealizedR: null,
      netPnlUsd: 0,
      maxDrawdownUsd: 0,
    };
  }

  let winningCount = 0;
  let losingCount = 0;
  let netPnlUsd = 0;
  let peakPnlUsd = 0;
  let maxDrawdownUsd = 0;
  const rValues: number[] = [];

  for (const t of closed) {
    const pnl = Number.isFinite(t.realizedPnl) ? t.realizedPnl : 0;
    netPnlUsd += pnl;
    if (pnl > 0) winningCount += 1;
    else if (pnl < 0) losingCount += 1;

    if (netPnlUsd > peakPnlUsd) peakPnlUsd = netPnlUsd;
    const dd = peakPnlUsd - netPnlUsd;
    if (dd > maxDrawdownUsd) maxDrawdownUsd = dd;

    if (
      typeof t.stopLoss === 'number' &&
      Number.isFinite(t.stopLoss) &&
      typeof t.closePrice === 'number' &&
      Number.isFinite(t.closePrice) &&
      Math.abs(t.entryPrice - t.stopLoss) > 0
    ) {
      const riskDist = Math.abs(t.entryPrice - t.stopLoss);
      const rewardDist =
        t.type === 'BUY' ? t.closePrice - t.entryPrice : t.entryPrice - t.closePrice;
      rValues.push(rewardDist / riskDist);
    }
  }

  return {
    closedTradeCount: closed.length,
    winningCount,
    losingCount,
    winRatePct: round2((winningCount / closed.length) * 100),
    avgRealizedR:
      rValues.length > 0
        ? round2(rValues.reduce((s, r) => s + r, 0) / rValues.length)
        : null,
    netPnlUsd: round2(netPnlUsd),
    maxDrawdownUsd: round2(maxDrawdownUsd),
  };
}

/**
 * Strictly causal walk-forward backtest validator comparing Baseline (pre-calibration)
 * vs. Calibrated decision engines on the exact same historical candles.
 */
export function runCalibrationValidation(
  input: CalibrationValidationInput
): CalibrationBacktestReport {
  const {
    symbol,
    timeframe,
    decimalPlaces: dp,
    category,
    provider,
    news = [],
    closedPaperTrades = [],
    maxEvaluatedBars = 90,
    forwardWindowBars = 12,
  } = input;

  const primarySorted = filterConfirmedChronological(input.primaryCandles);
  const d1Sorted = filterConfirmedChronological(input.d1Candles);
  const h4Sorted = filterConfirmedChronological(input.h4Candles);
  const h1Sorted = filterConfirmedChronological(input.h1Candles);
  const m30Sorted = filterConfirmedChronological(input.m30Candles);
  const m15Sorted = filterConfirmedChronological(input.m15Candles);

  const mtfFramesIncluded: MtfTimeframeCode[] = [];
  if (d1Sorted.length > 0 || timeframe === 'D1') mtfFramesIncluded.push('D1');
  if (h4Sorted.length > 0 || timeframe === 'H4') mtfFramesIncluded.push('H4');
  if (h1Sorted.length > 0 || timeframe === 'H1') mtfFramesIncluded.push('H1');
  if (m30Sorted.length > 0 || timeframe === 'M30') mtfFramesIncluded.push('M30');
  if (m15Sorted.length > 0 || timeframe === 'M15') mtfFramesIncluded.push('M15');

  const baselineAcc = createAccumulator('BASELINE');
  const calibratedAcc = createAccumulator('CALIBRATED');

  const minHistoryWarmup = 25;
  const minForwardReserve = 5;
  const endIndex = primarySorted.length - 1 - minForwardReserve;
  const startIndex = Math.max(minHistoryWarmup, endIndex - maxEvaluatedBars + 1);

  if (endIndex >= startIndex) {
    for (let t = startIndex; t <= endIndex; t++) {
      const primaryPrefix = primarySorted.slice(0, t + 1);
      const currentBar = primarySorted[t];
      const price = currentBar.close;
      const cutoffTs = currentBar.timestamp;
      const barUtc =
        currentBar.datetimeUtc ??
        new Date(cutoffTs).toISOString().replace('T', ' ').slice(0, 19);

      const d1Prefix =
        timeframe === 'D1' ? primaryPrefix : sliceCausalUpTo(d1Sorted, cutoffTs);
      const h4Prefix =
        timeframe === 'H4' ? primaryPrefix : sliceCausalUpTo(h4Sorted, cutoffTs);
      const h1Prefix =
        timeframe === 'H1' ? primaryPrefix : sliceCausalUpTo(h1Sorted, cutoffTs);
      const m30Prefix =
        timeframe === 'M30' ? primaryPrefix : sliceCausalUpTo(m30Sorted, cutoffTs);
      const m15Prefix =
        timeframe === 'M15' ? primaryPrefix : sliceCausalUpTo(m15Sorted, cutoffTs);

      const closes = primaryPrefix.map((c) => c.close);
      const rawAtr = calculateRollingAtr(primaryPrefix, 14).currentAtr;
      const atr14 = Math.max(rawAtr, price * 0.0025);
      const ema20 = lastFinite(calculateEMA(closes, 20), price);
      const ema50 = lastFinite(calculateEMA(closes, 50), price);

      const moduleProvider: MarketProviderName | undefined =
        provider === 'Twelve Data' || provider === 'MetalflowAPI' ? provider : undefined;

      const marketStructure = analyzeMarketStructure({
        symbol,
        timeframe,
        candles: primaryPrefix,
        provider: moduleProvider,
        decimalPlaces: dp,
      });

      const supportResistance = analyzeSupportResistance({
        symbol,
        timeframe,
        candles: primaryPrefix,
        provider: moduleProvider,
        decimalPlaces: dp,
        swings: marketStructure.swings,
        manualLevels: [],
      });

      const liquidity = analyzeLiquidity({
        symbol,
        primaryTimeframe: timeframe,
        primaryCandles: primaryPrefix,
        primaryProvider: moduleProvider,
        primarySwings: marketStructure.swings,
        decimalPlaces: dp,
        d1Candles: d1Prefix.length > 0 ? d1Prefix : undefined,
        h4Candles: h4Prefix.length > 0 ? h4Prefix : undefined,
        h1Candles: h1Prefix.length > 0 ? h1Prefix : undefined,
        m30Candles: m30Prefix.length > 0 ? m30Prefix : undefined,
        m15Candles: m15Prefix.length > 0 ? m15Prefix : undefined,
      });

      const amd = analyzeAmd({
        symbol,
        timeframe,
        candles: primaryPrefix,
        provider: moduleProvider,
        decimalPlaces: dp,
        marketStructure,
        supportResistance,
        liquidity,
      });

      const multiTimeframe = analyzeMultiTimeframe({
        symbol,
        primaryTimeframe: timeframe,
        decimalPlaces: dp,
        d1Candles: d1Prefix.length > 0 ? d1Prefix : undefined,
        h4Candles: h4Prefix.length > 0 ? h4Prefix : undefined,
        h1Candles: h1Prefix.length > 0 ? h1Prefix : undefined,
        m30Candles: m30Prefix.length > 0 ? m30Prefix : undefined,
        m15Candles: m15Prefix.length > 0 ? m15Prefix : undefined,
        precomputedPrimary: {
          timeframe,
          marketStructure,
          supportResistance,
          liquidity,
          amd,
        },
      });

      const indicatorReadiness = buildReadinessReportFromStructure(
        timeframe,
        provider,
        barUtc,
        marketStructure.indicatorReadiness
      );

      const commonInput = {
        symbol,
        timeframe,
        currentPrice: price,
        decimalPlaces: dp,
        category,
        provider,
        dataReliable: true,
        dataFreshnessLabel: `Walk-forward bar ${barUtc}`,
        atr14: marketStructure.indicatorReadiness.atr14.value ?? atr14,
        ema20: marketStructure.indicatorReadiness.ema20.value ?? ema20,
        ema50: marketStructure.indicatorReadiness.ema50.value ?? ema50,
        indicatorReadiness,
        marketStructure,
        supportResistance,
        liquidity,
        amd,
        multiTimeframe,
        news,
        recentCandles: primaryPrefix.slice(-6),
      };

      const baselineEval = evaluateTradeSetup({
        ...commonInput,
        calibrationMode: 'BASELINE',
      });
      const calibratedEval = evaluateTradeSetup({
        ...commonInput,
        calibrationMode: 'CALIBRATED',
      });

      recordEvaluation(
        baselineAcc,
        baselineEval,
        t,
        primarySorted,
        commonInput.atr14,
        forwardWindowBars
      );
      recordEvaluation(
        calibratedAcc,
        calibratedEval,
        t,
        primarySorted,
        commonInput.atr14,
        forwardWindowBars
      );
    }
  }

  const baseline = finalizeMetrics(baselineAcc);
  const calibrated = finalizeMetrics(calibratedAcc);
  const paperJournal = summarizePaperTradingJournal(symbol, closedPaperTrades);

  const fromUtc =
    endIndex >= startIndex
      ? (primarySorted[startIndex]?.datetimeUtc ??
          new Date(primarySorted[startIndex].timestamp).toISOString().slice(0, 19))
      : null;
  const toUtc =
    endIndex >= startIndex
      ? (primarySorted[endIndex]?.datetimeUtc ??
          new Date(primarySorted[endIndex].timestamp).toISOString().slice(0, 19))
      : null;

  const sampleDisclosure =
    baseline.barsEvaluated === 0
      ? `Insufficient confirmed ${timeframe} candle history (${primarySorted.length} closed bars available; minimum ${minHistoryWarmup + minForwardReserve + 1} required for causal walk-forward validation).`
      : `Causal walk-forward over ${baseline.barsEvaluated} closed ${symbol} ${timeframe} bars (${provider}; ${fromUtc ?? 'N/A'} to ${toUtc ?? 'N/A'}), with ${minForwardReserve}–${forwardWindowBars} forward-bar conservative tie-break simulation (SL wins ties). Metrics reflect historical sample behavior only — not future performance guarantees.`;

  return {
    symbol,
    timeframe,
    provider,
    generatedAtUtc: new Date().toISOString(),
    totalCandlesAvailable: primarySorted.length,
    evaluatedBarRange: {
      fromUtc,
      toUtc,
      count: baseline.barsEvaluated,
    },
    mtfFramesIncluded,
    baseline,
    calibrated,
    deltaWaitPct: round2(calibrated.waitPct - baseline.waitPct),
    deltaValidSetups: calibrated.validSetupsDetected - baseline.validSetupsDetected,
    deltaFalseSignals: calibrated.falseSignals - baseline.falseSignals,
    paperJournal,
    sampleDisclosure,
  };
}

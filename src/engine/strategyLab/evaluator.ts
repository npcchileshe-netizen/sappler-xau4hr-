import { TIMEFRAME_SPECS, type CachedSeries, type CandleStick, type MarketBias, type TimeframeCode } from '../../types/argon';
import {
  calculateSmaSeededEmaSeries,
  calculateWilderAtrSeries,
} from '../intelligence/indicatorCore';
import type {
  DataProvenanceBundle,
  StrategyEvaluationOutput,
  StrategyMarketRegime,
  StrategyRuleCheck,
  StrategyVersion,
  TimeframeProvenance,
  TradingSessionBucket,
} from './types';

export interface CausalSwingPoint {
  readonly side: 'HIGH' | 'LOW';
  readonly price: number;
  readonly index: number;
  readonly confirmedAtIndex: number;
  readonly timestamp: number;
}

export interface CausalSweepInfo {
  readonly direction: 'BULLISH' | 'BEARISH';
  readonly sweptLevel: number;
  readonly sweepExtreme: number;
  readonly barIndex: number;
  readonly barsAgo: number;
  readonly timestamp: number;
  readonly timeframe: TimeframeCode;
}

export interface CausalBosInfo {
  readonly direction: 'BULLISH' | 'BEARISH';
  readonly brokenLevel: number;
  readonly barIndex: number;
  readonly barsAgo: number;
  readonly retested: boolean;
  readonly retestBarIndex: number | null;
}

export interface CausalTimeframeFeatures {
  readonly timeframe: TimeframeCode;
  readonly closedCount: number;
  readonly latestClose: number;
  readonly latestBar: CandleStick;
  readonly atr14: number;
  readonly emaFast: number | null;
  readonly emaSlow: number | null;
  readonly emaFastPrev: number | null;
  readonly swings: ReadonlyArray<CausalSwingPoint>;
  readonly lastSwingHigh: CausalSwingPoint | null;
  readonly lastSwingLow: CausalSwingPoint | null;
  readonly prevSwingHigh: CausalSwingPoint | null;
  readonly prevSwingLow: CausalSwingPoint | null;
  readonly bias: MarketBias;
  readonly regime: StrategyMarketRegime;
  readonly nearestSupport: number | null;
  readonly nearestResistance: number | null;
  readonly recentSweep: CausalSweepInfo | null;
  readonly recentBos: CausalBosInfo | null;
  readonly amdPhase: 'ACCUMULATION' | 'MANIPULATION' | 'BULLISH_DISTRIBUTION' | 'BEARISH_DISTRIBUTION' | 'UNCLEAR';
}

export function getTimeframeMs(tf: TimeframeCode): number {
  return (TIMEFRAME_SPECS[tf]?.minutes ?? 15) * 60_000;
}

export function formatUtcIsoShort(tsMs: number): string {
  return new Date(tsMs).toISOString().replace('T', ' ').slice(0, 19);
}

export function classifyUtcSession(timestampMs: number): TradingSessionBucket {
  const hour = new Date(timestampMs).getUTCHours();
  if (hour >= 0 && hour < 8) return 'ASIA';
  if (hour >= 8 && hour < 13) return 'LONDON';
  if (hour >= 13 && hour < 22) return 'NEW_YORK';
  return 'OFF_HOURS';
}

/**
 * Strictly filters only verified closed candles.
 */
export function filterClosedCandles(candles: ReadonlyArray<CandleStick>): CandleStick[] {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  return candles
    .filter(
      (c) =>
        c &&
        c.isComplete !== false &&
        Number.isFinite(c.timestamp) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.high >= c.low &&
        c.close > 0
    )
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Zero look-ahead higher-timeframe slicing:
 * Returns ONLY higher-timeframe candles whose close time (`openTs + tfMs`) is <= `decisionCloseMs`.
 * Prevents peaking at any partially formed H4 or H1 candle during M15 bar replay.
 */
export function sliceCausalHigherTimeframe(
  closedHtfCandles: ReadonlyArray<CandleStick>,
  htf: TimeframeCode,
  decisionCloseMs: number
): CandleStick[] {
  const tfMs = getTimeframeMs(htf);
  if (closedHtfCandles.length === 0) return [];
  // Binary search upper bound where timestamp + tfMs <= decisionCloseMs
  let lo = 0;
  let hi = closedHtfCandles.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (closedHtfCandles[mid].timestamp + tfMs <= decisionCloseMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return closedHtfCandles.slice(0, lo);
}

/**
 * Builds transparent data provenance and missing-data warnings across required timeframes.
 */
export function buildDataProvenanceBundle(params: {
  symbol: string;
  requiredTimeframes: ReadonlyArray<TimeframeCode>;
  primaryTimeframe: TimeframeCode;
  seriesCache: Record<string, CachedSeries>;
  nowMs?: number;
}): DataProvenanceBundle {
  const nowMs = params.nowMs ?? Date.now();
  const uniqueTfs = Array.from(new Set([params.primaryTimeframe, ...params.requiredTimeframes]));
  const timeframes: Partial<Record<TimeframeCode, TimeframeProvenance>> = {};
  const warnings: string[] = [];
  let hasMissingData = false;

  for (const tf of uniqueTfs) {
    const interval = TIMEFRAME_SPECS[tf]?.apiInterval ?? '15min';
    const key = `${params.symbol}_${interval}`;
    const entry = params.seriesCache[key];
    const allCandles = entry?.candles ?? [];
    const closed = filterClosedCandles(allCandles);
    const ageMinutes =
      entry && Number.isFinite(entry.fetchedAtMillis)
        ? Math.max(0, Math.round((nowMs - entry.fetchedAtMillis) / 60_000))
        : null;
    const staleLimitMin = tf === 'M15' || tf === 'M5' ? 45 : tf === 'H1' ? 120 : 360;
    const isStale = ageMinutes === null ? true : ageMinutes > staleLimitMin;

    let warning: string | null = null;
    if (!entry || closed.length === 0) {
      warning = `${tf} historical candles not loaded yet. Click Deep Fetch (500 Bars) to retrieve verified Twelve Data OHLC.`;
      hasMissingData = true;
    } else if (closed.length < 40) {
      warning = `${tf} has only ${closed.length} closed bars (minimum 40 recommended for reliable swing & EMA warmup).`;
      hasMissingData = true;
    } else if ((entry.missingWeekdaysCount ?? 0) > 0) {
      warning = `${tf} contains ${entry.missingWeekdaysCount} detected weekday bar gap(s) in provider feed.`;
    } else if (isStale) {
      warning = `${tf} cache is ${ageMinutes}m old; refresh when testing recent live market structure.`;
    }

    if (warning) warnings.push(warning);

    const oldest = closed[0];
    const newest = closed[closed.length - 1];
    timeframes[tf] = {
      symbol: params.symbol,
      timeframe: tf,
      interval,
      provider: entry?.provider ?? 'UNAVAILABLE',
      barCount: allCandles.length,
      closedBarCount: closed.length,
      oldestBarUtc: oldest ? oldest.datetimeUtc ?? formatUtcIsoShort(oldest.timestamp) : null,
      newestBarUtc: newest ? newest.datetimeUtc ?? formatUtcIsoShort(newest.timestamp) : null,
      fetchedAtUtc: entry?.fetchedAtUtc ?? null,
      fetchedAtEpochMs: entry?.fetchedAtMillis ?? null,
      ageMinutes,
      isStale,
      fromCache: Boolean(entry?.fromCache),
      missingCandlesCount: entry?.missingWeekdaysCount ?? 0,
      warning,
    };
  }

  const primaryInterval = TIMEFRAME_SPECS[params.primaryTimeframe]?.apiInterval ?? '15min';
  const primaryClosed = filterClosedCandles(
    params.seriesCache[`${params.symbol}_${primaryInterval}`]?.candles ?? []
  );

  // Overlapping window = latest of all oldest timestamps .. earliest of all newest timestamps (among loaded TFs)
  let maxStart = 0;
  let minEnd = Number.POSITIVE_INFINITY;
  let loadedCount = 0;
  for (const tf of uniqueTfs) {
    const interval = TIMEFRAME_SPECS[tf]?.apiInterval ?? '15min';
    const closed = filterClosedCandles(params.seriesCache[`${params.symbol}_${interval}`]?.candles ?? []);
    if (closed.length > 0) {
      loadedCount += 1;
      maxStart = Math.max(maxStart, closed[0].timestamp);
      minEnd = Math.min(minEnd, closed[closed.length - 1].timestamp + getTimeframeMs(tf));
    }
  }

  const overlappingPrimaryBars =
    loadedCount > 0 && minEnd > maxStart
      ? primaryClosed.filter((c) => c.timestamp >= maxStart && c.timestamp <= minEnd).length
      : primaryClosed.length;

  return {
    symbol: params.symbol,
    evaluatedAtUtc: new Date(nowMs).toISOString(),
    timeframes,
    overlappingStartUtc:
      primaryClosed.length > 0
        ? formatUtcIsoShort(Math.max(maxStart, primaryClosed[0].timestamp))
        : null,
    overlappingEndUtc:
      primaryClosed.length > 0
        ? formatUtcIsoShort(
            Math.min(
              Number.isFinite(minEnd) ? minEnd : primaryClosed[primaryClosed.length - 1].timestamp,
              primaryClosed[primaryClosed.length - 1].timestamp
            )
          )
        : null,
    overlappingPrimaryBars,
    hasMissingData,
    warnings,
  };
}

/**
 * Extracts strictly causal swings, BOS/retest, liquidity sweeps, S&R, EMA20/50, ATR14, and AMD
 * from a closed candle prefix `candles[0..n-1]`.
 */
export function extractCausalTimeframeFeatures(
  closedBars: ReadonlyArray<CandleStick>,
  timeframe: TimeframeCode,
  fastEmaPeriod = 20,
  slowEmaPeriod = 50,
  liquidityLookbackBars = 18
): CausalTimeframeFeatures | null {
  const n = closedBars.length;
  if (n < 15) return null;

  const closes = closedBars.map((c) => c.close);
  const emaFastRes = calculateSmaSeededEmaSeries(closes, Math.max(5, fastEmaPeriod));
  const emaSlowRes = calculateSmaSeededEmaSeries(closes, Math.max(10, slowEmaPeriod));
  const atrRes = calculateWilderAtrSeries(closedBars, 14);

  const lastIdx = n - 1;
  const latestBar = closedBars[lastIdx];
  const latestClose = latestBar.close;

  // Fallback true-range average if < 14 bars ready
  let atr14 = atrRes.latest ?? atrRes.atrSeries[lastIdx] ?? 0;
  if (!Number.isFinite(atr14) || atr14 <= 0) {
    const sample = closedBars.slice(-Math.min(14, n));
    atr14 =
      sample.reduce((acc, c) => acc + Math.max(0.01, c.high - c.low), 0) /
      Math.max(1, sample.length);
  }

  const emaFast = emaFastRes.latest ?? emaFastRes.series[lastIdx] ?? null;
  const emaFastPrev = lastIdx > 0 ? emaFastRes.series[lastIdx - 1] ?? null : null;
  const emaSlow = emaSlowRes.latest ?? emaSlowRes.series[lastIdx] ?? null;

  // Strictly causal fractal swings (left=2, right=2 -> pivot at p confirmed at p+2 <= lastIdx)
  const left = 2;
  const right = 2;
  const swings: CausalSwingPoint[] = [];
  for (let p = left; p <= lastIdx - right; p++) {
    const bar = closedBars[p];
    let isHigh = true;
    let isLow = true;
    for (let k = p - left; k <= p + right; k++) {
      if (k === p) continue;
      if (closedBars[k].high >= bar.high) isHigh = false;
      if (closedBars[k].low <= bar.low) isLow = false;
    }
    if (isHigh) {
      swings.push({
        side: 'HIGH',
        price: bar.high,
        index: p,
        confirmedAtIndex: p + right,
        timestamp: bar.timestamp,
      });
    }
    if (isLow) {
      swings.push({
        side: 'LOW',
        price: bar.low,
        index: p,
        confirmedAtIndex: p + right,
        timestamp: bar.timestamp,
      });
    }
  }

  const highs = swings.filter((s) => s.side === 'HIGH');
  const lows = swings.filter((s) => s.side === 'LOW');
  const lastSwingHigh = highs.length > 0 ? highs[highs.length - 1] : null;
  const prevSwingHigh = highs.length > 1 ? highs[highs.length - 2] : null;
  const lastSwingLow = lows.length > 0 ? lows[lows.length - 1] : null;
  const prevSwingLow = lows.length > 1 ? lows[lows.length - 2] : null;

  // Structural Bias & Regime
  let bias: MarketBias = 'NEUTRAL';
  let regime: StrategyMarketRegime = 'RANGING';

  const hasHH = Boolean(lastSwingHigh && prevSwingHigh && lastSwingHigh.price > prevSwingHigh.price + atr14 * 0.12);
  const hasHL = Boolean(lastSwingLow && prevSwingLow && lastSwingLow.price > prevSwingLow.price + atr14 * 0.12);
  const hasLH = Boolean(lastSwingHigh && prevSwingHigh && lastSwingHigh.price < prevSwingHigh.price - atr14 * 0.12);
  const hasLL = Boolean(lastSwingLow && prevSwingLow && lastSwingLow.price < prevSwingLow.price - atr14 * 0.12);

  if (hasHH && hasHL) {
    bias = 'BULLISH';
    regime = 'TRENDING_BULLISH';
  } else if (hasLH && hasLL) {
    bias = 'BEARISH';
    regime = 'TRENDING_BEARISH';
  } else if (hasHH && !hasLL) {
    bias = 'BULLISH';
    regime = 'TRANSITIONAL';
  } else if (hasLL && !hasHH) {
    bias = 'BEARISH';
    regime = 'TRANSITIONAL';
  } else if (emaFast !== null && emaSlow !== null) {
    if (latestClose > emaSlow && emaFast > emaSlow + atr14 * 0.08) {
      bias = 'BULLISH';
      regime = 'TRANSITIONAL';
    } else if (latestClose < emaSlow && emaFast < emaSlow - atr14 * 0.08) {
      bias = 'BEARISH';
      regime = 'TRANSITIONAL';
    } else {
      bias = 'NEUTRAL';
      regime = 'RANGING';
    }
  }

  // Nearest structural S&R below/above latest close from confirmed swings
  const supportCandidates = lows
    .filter((s) => s.price <= latestClose + atr14 * 0.25)
    .map((s) => s.price);
  const resistanceCandidates = highs
    .filter((s) => s.price >= latestClose - atr14 * 0.25)
    .map((s) => s.price);

  let nearestSupport: number | null = null;
  for (const lvl of supportCandidates) {
    if (nearestSupport === null || Math.abs(latestClose - lvl) < Math.abs(latestClose - nearestSupport)) {
      nearestSupport = lvl;
    }
  }
  let nearestResistance: number | null = null;
  for (const lvl of resistanceCandidates) {
    if (nearestResistance === null || Math.abs(lvl - latestClose) < Math.abs(nearestResistance - latestClose)) {
      nearestResistance = lvl;
    }
  }

  // Causal Liquidity Sweep detection within lookback window
  let recentSweep: CausalSweepInfo | null = null;
  const sweepStart = Math.max(6, lastIdx - Math.max(4, liquidityLookbackBars) + 1);
  for (let i = lastIdx; i >= sweepStart; i--) {
    const bar = closedBars[i];
    // Prior confirmed lows available at bar i (confirmedAtIndex < i)
    const priorLows = lows.filter((s) => s.confirmedAtIndex < i && i - s.index <= 80);
    const priorHighs = highs.filter((s) => s.confirmedAtIndex < i && i - s.index <= 80);

    // SSL Sweep -> Bullish reversal candidate (wick below prior swing low, close back above)
    for (let j = priorLows.length - 1; j >= Math.max(0, priorLows.length - 5); j--) {
      const refLow = priorLows[j];
      const sweepDepth = refLow.price - bar.low;
      if (sweepDepth >= atr14 * 0.06 && bar.close > refLow.price) {
        recentSweep = {
          direction: 'BULLISH',
          sweptLevel: refLow.price,
          sweepExtreme: bar.low,
          barIndex: i,
          barsAgo: lastIdx - i,
          timestamp: bar.timestamp,
          timeframe,
        };
        break;
      }
    }
    if (recentSweep) break;

    // BSL Sweep -> Bearish reversal candidate (wick above prior swing high, close back below)
    for (let j = priorHighs.length - 1; j >= Math.max(0, priorHighs.length - 5); j--) {
      const refHigh = priorHighs[j];
      const sweepDepth = bar.high - refHigh.price;
      if (sweepDepth >= atr14 * 0.06 && bar.close < refHigh.price) {
        recentSweep = {
          direction: 'BEARISH',
          sweptLevel: refHigh.price,
          sweepExtreme: bar.high,
          barIndex: i,
          barsAgo: lastIdx - i,
          timestamp: bar.timestamp,
          timeframe,
        };
        break;
      }
    }
    if (recentSweep) break;
  }

  // Causal BOS + Retest detection within last 10 bars
  let recentBos: CausalBosInfo | null = null;
  const bosScanStart = Math.max(5, lastIdx - 10);
  for (let i = lastIdx; i >= bosScanStart; i--) {
    const bar = closedBars[i];
    const priorHighs = highs.filter((s) => s.confirmedAtIndex < i && i - s.index <= 45);
    const priorLows = lows.filter((s) => s.confirmedAtIndex < i && i - s.index <= 45);
    const refHigh = priorHighs.length > 0 ? priorHighs[priorHighs.length - 1] : null;
    const refLow = priorLows.length > 0 ? priorLows[priorLows.length - 1] : null;

    if (refHigh && bar.close > refHigh.price + atr14 * 0.03) {
      // Check whether any subsequent bar (including lastIdx) retested the broken level zone
      let retestBarIndex: number | null = null;
      for (let r = i + 1; r <= lastIdx; r++) {
        const rb = closedBars[r];
        if (
          rb.low <= refHigh.price + atr14 * 0.45 &&
          rb.close >= refHigh.price - atr14 * 0.25
        ) {
          retestBarIndex = r;
        }
      }
      recentBos = {
        direction: 'BULLISH',
        brokenLevel: refHigh.price,
        barIndex: i,
        barsAgo: lastIdx - i,
        retested: retestBarIndex !== null,
        retestBarIndex,
      };
      break;
    }

    if (refLow && bar.close < refLow.price - atr14 * 0.03) {
      let retestBarIndex: number | null = null;
      for (let r = i + 1; r <= lastIdx; r++) {
        const rb = closedBars[r];
        if (
          rb.high >= refLow.price - atr14 * 0.45 &&
          rb.close <= refLow.price + atr14 * 0.25
        ) {
          retestBarIndex = r;
        }
      }
      recentBos = {
        direction: 'BEARISH',
        brokenLevel: refLow.price,
        barIndex: i,
        barsAgo: lastIdx - i,
        retested: retestBarIndex !== null,
        retestBarIndex,
      };
      break;
    }
  }

  // Causal AMD phase hypothesis
  let amdPhase: CausalTimeframeFeatures['amdPhase'] = 'UNCLEAR';
  const rangeWindow = closedBars.slice(Math.max(0, lastIdx - 12), lastIdx + 1);
  const winHigh = Math.max(...rangeWindow.map((c) => c.high));
  const winLow = Math.min(...rangeWindow.map((c) => c.low));
  const widthAtr = (winHigh - winLow) / Math.max(0.01, atr14);

  if (recentSweep && recentBos && recentSweep.direction === recentBos.direction) {
    amdPhase =
      recentBos.direction === 'BULLISH' ? 'BULLISH_DISTRIBUTION' : 'BEARISH_DISTRIBUTION';
  } else if (recentSweep && recentSweep.barsAgo <= 6) {
    amdPhase = 'MANIPULATION';
  } else if (widthAtr <= 2.6) {
    amdPhase = 'ACCUMULATION';
  }

  return {
    timeframe,
    closedCount: n,
    latestClose,
    latestBar,
    atr14,
    emaFast,
    emaSlow,
    emaFastPrev,
    swings,
    lastSwingHigh,
    lastSwingLow,
    prevSwingHigh,
    prevSwingLow,
    bias,
    regime,
    nearestSupport,
    nearestResistance,
    recentSweep,
    recentBos,
    amdPhase,
  };
}

export interface StrategyEvaluationInput {
  readonly strategy: StrategyVersion;
  readonly primaryCandles: ReadonlyArray<CandleStick>;
  readonly h4Candles?: ReadonlyArray<CandleStick>;
  readonly h1Candles?: ReadonlyArray<CandleStick>;
  readonly highImpactNewsActive?: boolean;
  readonly highImpactNewsHeadline?: string | null;
}

/**
 * Shared Deterministic Strategy Evaluation Engine.
 * Identical function used by BOTH Historical Backtesting and Live Paper Trading.
 * Strictly zero look-ahead: only reads candles closed at or before the decision bar's close.
 */
export function evaluateStrategyAtBar(input: StrategyEvaluationInput): StrategyEvaluationOutput {
  const { strategy } = input;
  const rules = strategy.rules;
  const primaryClosed = input.primaryCandles;
  const latestBar = primaryClosed[primaryClosed.length - 1];
  const decisionCloseMs = latestBar.timestamp + getTimeframeMs(strategy.primaryTimeframe);
  const signalTimestampUtc = latestBar.datetimeUtc ?? formatUtcIsoShort(latestBar.timestamp);
  const session = classifyUtcSession(latestBar.timestamp);

  // Extract primary features strictly from prefix
  const primaryFeat = extractCausalTimeframeFeatures(
    primaryClosed,
    strategy.primaryTimeframe,
    rules.emaFastPeriod,
    rules.emaSlowPeriod,
    rules.liquidityLookbackBars
  );

  // Strictly slice HTF candles to bars fully closed <= decisionCloseMs
  const h4Slice = input.h4Candles
    ? sliceCausalHigherTimeframe(input.h4Candles, 'H4', decisionCloseMs)
    : [];
  const h1Slice = input.h1Candles
    ? sliceCausalHigherTimeframe(input.h1Candles, 'H1', decisionCloseMs)
    : [];

  const h4Feat =
    h4Slice.length >= 15
      ? extractCausalTimeframeFeatures(h4Slice, 'H4', rules.emaFastPeriod, rules.emaSlowPeriod, 12)
      : null;
  const h1Feat =
    h1Slice.length >= 15
      ? extractCausalTimeframeFeatures(h1Slice, 'H1', rules.emaFastPeriod, rules.emaSlowPeriod, rules.liquidityLookbackBars)
      : null;

  if (!primaryFeat) {
    return {
      decision: 'WAIT',
      candidateDirection: null,
      signalTimestamp: latestBar.timestamp,
      signalTimestampUtc,
      referencePrice: latestBar.close,
      entryPrice: null,
      stopLoss: null,
      takeProfit: null,
      plannedRR: null,
      riskDistance: null,
      atrUsed: Math.max(0.5, latestBar.high - latestBar.low),
      session,
      marketRegime: 'RANGING',
      h4Bias: h4Feat?.bias ?? 'UNLOADED',
      h1SweepDetected: false,
      m15ConfirmationDetected: false,
      emaSupportive: false,
      allConditionsSatisfied: false,
      anchorLevel: null,
      ruleChecklist: [
        {
          id: 'DATA_WARMUP',
          label: 'Historical Warmup',
          enforcement: 'REQUIRED',
          passed: false,
          detail: `Need at least 15 closed ${strategy.primaryTimeframe} bars before evaluating rules.`,
        },
      ],
      rejectionReasons: [`Insufficient ${strategy.primaryTimeframe} closed bars for causal warmup.`],
      primaryRejectionCode: 'INSUFFICIENT_DATA',
      entryReason: 'Waiting for minimum causal bar warmup.',
      narrativeSnapshot: `Insufficient ${strategy.primaryTimeframe} bar count (${primaryClosed.length}) for strategy evaluation.`,
    };
  }

  const atr = Math.max(0.25, primaryFeat.atr14);
  const structureFeat =
    rules.structureTimeframe === 'H4'
      ? h4Feat ?? h1Feat ?? primaryFeat
      : rules.structureTimeframe === 'H1'
        ? h1Feat ?? primaryFeat
        : primaryFeat;

  const h4Bias: MarketBias | 'UNLOADED' = h4Feat ? h4Feat.bias : 'UNLOADED';
  const marketRegime: StrategyMarketRegime = structureFeat.regime;

  // Determine candidate direction from structure / sweep / BOS
  let candidateDirection: 'BUY' | 'SELL' | null = null;
  if (rules.structureMode === 'HTF_TREND_ALIGNED') {
    if (structureFeat.bias === 'BULLISH') candidateDirection = 'BUY';
    else if (structureFeat.bias === 'BEARISH') candidateDirection = 'SELL';
  } else if (rules.structureMode === 'ANY_CONFIRMED_TREND') {
    if (structureFeat.bias !== 'NEUTRAL') {
      candidateDirection = structureFeat.bias === 'BULLISH' ? 'BUY' : 'SELL';
    } else if (primaryFeat.bias !== 'NEUTRAL') {
      candidateDirection = primaryFeat.bias === 'BULLISH' ? 'BUY' : 'SELL';
    }
  } else {
    // BREAKOUT_OR_REVERSAL: take direction of recent BOS or sweep
    if (primaryFeat.recentBos) {
      candidateDirection = primaryFeat.recentBos.direction === 'BULLISH' ? 'BUY' : 'SELL';
    } else if (h1Feat?.recentSweep) {
      candidateDirection = h1Feat.recentSweep.direction === 'BULLISH' ? 'BUY' : 'SELL';
    } else if (primaryFeat.recentSweep) {
      candidateDirection = primaryFeat.recentSweep.direction === 'BULLISH' ? 'BUY' : 'SELL';
    }
  }

  const checklist: StrategyRuleCheck[] = [];
  const rejectionReasons: string[] = [];
  let primaryRejectionCode: string | null = null;

  const recordRule = (
    id: string,
    label: string,
    enforcement: 'REQUIRED' | 'SUPPORTING' | 'DISABLED',
    passed: boolean,
    detail: string
  ) => {
    checklist.push({ id, label, enforcement, passed, detail });
    if (enforcement === 'REQUIRED' && !passed) {
      rejectionReasons.push(`${label}: ${detail}`);
      if (!primaryRejectionCode) primaryRejectionCode = id;
    }
  };

  // 1. MARKET STRUCTURE RULE
  const structurePassed = candidateDirection !== null;
  recordRule(
    'MARKET_STRUCTURE',
    `${rules.structureTimeframe} Market Structure`,
    'REQUIRED',
    structurePassed,
    structurePassed
      ? `${rules.structureTimeframe} ${structureFeat.bias} structure (${structureFeat.regime.replace(/_/g, ' ')}) supports ${candidateDirection}.`
      : `${rules.structureTimeframe} structure is NEUTRAL / ranging without clear directional edge.`
  );

  // 2. LIQUIDITY SWEEP RULE
  const desiredSweepDir = candidateDirection === 'BUY' ? 'BULLISH' : candidateDirection === 'SELL' ? 'BEARISH' : null;
  const h1AlignedSweep =
    desiredSweepDir && h1Feat?.recentSweep && h1Feat.recentSweep.direction === desiredSweepDir
      ? h1Feat.recentSweep
      : null;
  const primaryAlignedSweep =
    desiredSweepDir && primaryFeat.recentSweep && primaryFeat.recentSweep.direction === desiredSweepDir
      ? primaryFeat.recentSweep
      : null;
  const activeSweep = h1AlignedSweep ?? primaryAlignedSweep;
  const h1SweepDetected = Boolean(h1AlignedSweep);

  if (rules.liquiditySweepMode !== 'DISABLED') {
    const sweepEnforcement =
      rules.liquiditySweepMode === 'SUPPORTING_ONLY' ? 'SUPPORTING' : 'REQUIRED';
    const sweepPassed =
      rules.liquiditySweepMode === 'H1_SWEEP_REQUIRED'
        ? Boolean(h1AlignedSweep)
        : Boolean(activeSweep);
    recordRule(
      'LIQUIDITY_SWEEP',
      'Liquidity Sweep',
      sweepEnforcement,
      sweepPassed,
      sweepPassed && activeSweep
        ? `${activeSweep.timeframe} ${activeSweep.direction === 'BULLISH' ? 'SSL' : 'BSL'} sweep of ${activeSweep.sweptLevel.toFixed(2)} (${activeSweep.barsAgo} bar(s) ago, extreme ${activeSweep.sweepExtreme.toFixed(2)}).`
        : rules.liquiditySweepMode === 'H1_SWEEP_REQUIRED'
          ? `No aligned H1 liquidity sweep detected in last ${rules.liquidityLookbackBars} H1 bars.`
          : `No aligned H1 or ${strategy.primaryTimeframe} liquidity sweep within ${rules.liquidityLookbackBars}-bar lookback.`
    );
  }

  // 3. SUPPORT & RESISTANCE PROXIMITY RULE
  const srRefFeat = h1Feat ?? primaryFeat;
  const srAtr = Math.max(atr, srRefFeat.atr14);
  const relevantSrLevel =
    candidateDirection === 'BUY'
      ? srRefFeat.nearestSupport ?? primaryFeat.nearestSupport
      : candidateDirection === 'SELL'
        ? srRefFeat.nearestResistance ?? primaryFeat.nearestResistance
        : null;
  const srDistanceAtr =
    relevantSrLevel !== null ? Math.abs(latestBar.close - relevantSrLevel) / Math.max(0.25, srAtr) : null;

  let srPassed = false;
  let srDetail = 'No directional candidate to anchor S&R proximity.';
  if (candidateDirection) {
    if (rules.srMode === 'ANY_STRUCTURAL_SPACE') {
      srPassed = true;
      srDetail = `Structural space accepted around ${latestBar.close.toFixed(2)}.`;
    } else if (rules.srMode === 'RETEST_OF_BROKEN_LEVEL') {
      srPassed = Boolean(primaryFeat.recentBos?.retested);
      srDetail = srPassed
        ? `Retest of broken structural level ${primaryFeat.recentBos!.brokenLevel.toFixed(2)} confirmed.`
        : 'Awaiting retest of broken structural S&R level.';
    } else {
      srPassed = srDistanceAtr !== null && srDistanceAtr <= rules.srProximityAtr;
      srDetail =
        relevantSrLevel !== null && srDistanceAtr !== null
          ? `Key ${candidateDirection === 'BUY' ? 'support' : 'resistance'} at ${relevantSrLevel.toFixed(2)} (${srDistanceAtr.toFixed(2)} ATR away; max ${rules.srProximityAtr.toFixed(2)} ATR).`
          : 'No nearby historical S&R zone detected within tolerance.';
    }
  }
  recordRule('SUPPORT_RESISTANCE', 'Support & Resistance Zone', 'REQUIRED', srPassed, srDetail);

  // 4. AMD CONDITION RULE
  if (rules.amdMode !== 'DISABLED') {
    const amdPhase = h1Feat?.amdPhase ?? primaryFeat.amdPhase;
    const amdEnforcement = rules.amdMode === 'SUPPORTING_ONLY' ? 'SUPPORTING' : 'REQUIRED';
    let amdPassed = true;
    if (rules.amdMode === 'MANIPULATION_OR_DISTRIBUTION') {
      amdPassed =
        amdPhase === 'MANIPULATION' ||
        (candidateDirection === 'BUY' && amdPhase === 'BULLISH_DISTRIBUTION') ||
        (candidateDirection === 'SELL' && amdPhase === 'BEARISH_DISTRIBUTION');
    } else if (rules.amdMode === 'NO_COUNTER_DISTRIBUTION') {
      amdPassed =
        !(candidateDirection === 'BUY' && amdPhase === 'BEARISH_DISTRIBUTION') &&
        !(candidateDirection === 'SELL' && amdPhase === 'BULLISH_DISTRIBUTION');
    } else {
      amdPassed =
        amdPhase === 'MANIPULATION' ||
        (candidateDirection === 'BUY' && amdPhase === 'BULLISH_DISTRIBUTION') ||
        (candidateDirection === 'SELL' && amdPhase === 'BEARISH_DISTRIBUTION');
    }
    recordRule(
      'AMD_PHASE',
      'AMD Phase Alignment',
      amdEnforcement,
      amdPassed,
      `Observed AMD state: ${amdPhase.replace(/_/g, ' ')}.`
    );
  }

  // 5. EMA20 / EMA50 CONDITION
  let emaSupportive = false;
  if (rules.emaMode !== 'DISABLED' && rules.emaEnforcement !== 'DISABLED') {
    const ef = primaryFeat.emaFast;
    const es = primaryFeat.emaSlow;
    if (candidateDirection && ef !== null && es !== null) {
      if (rules.emaMode === 'PRICE_AND_STACK_ALIGNED') {
        emaSupportive =
          candidateDirection === 'BUY'
            ? latestBar.close >= ef && ef >= es
            : latestBar.close <= ef && ef <= es;
      } else if (rules.emaMode === 'PRICE_SIDE_OF_EMA50') {
        emaSupportive = candidateDirection === 'BUY' ? latestBar.close >= es : latestBar.close <= es;
      } else {
        // EMA20_ABOVE_EMA50_SUPPORTING (Experiment 001 default: EMA20 vs EMA50 or fast slope aligned)
        const fastRising = primaryFeat.emaFastPrev !== null && ef >= primaryFeat.emaFastPrev;
        const fastFalling = primaryFeat.emaFastPrev !== null && ef <= primaryFeat.emaFastPrev;
        emaSupportive =
          candidateDirection === 'BUY'
            ? ef >= es || (latestBar.close > ef && fastRising)
            : ef <= es || (latestBar.close < ef && fastFalling);
      }
    }
    recordRule(
      'EMA_CONFLUENCE',
      `EMA${rules.emaFastPeriod} / EMA${rules.emaSlowPeriod}`,
      rules.emaEnforcement,
      emaSupportive,
      ef !== null && es !== null
        ? `EMA${rules.emaFastPeriod} ${ef.toFixed(2)} vs EMA${rules.emaSlowPeriod} ${es.toFixed(2)} (Close ${latestBar.close.toFixed(2)}).`
        : `EMA${rules.emaFastPeriod}/EMA${rules.emaSlowPeriod} still warming up on ${primaryClosed.length} bars.`
    );
  }

  // 6. ENTRY CONFIRMATION RULE
  let entryConfirmed = false;
  let entryConfirmDetail = 'Waiting for directional setup.';
  if (candidateDirection) {
    const prevBar = primaryClosed.length >= 2 ? primaryClosed[primaryClosed.length - 2] : null;
    const body = Math.abs(latestBar.close - latestBar.open);
    const range = Math.max(0.01, latestBar.high - latestBar.low);
    const bullishCandle = latestBar.close > latestBar.open;
    const bearishCandle = latestBar.close < latestBar.open;
    const lowerWick = Math.min(latestBar.open, latestBar.close) - latestBar.low;
    const upperWick = latestBar.high - Math.max(latestBar.open, latestBar.close);

    const alignedBos =
      primaryFeat.recentBos &&
      ((candidateDirection === 'BUY' && primaryFeat.recentBos.direction === 'BULLISH') ||
        (candidateDirection === 'SELL' && primaryFeat.recentBos.direction === 'BEARISH'))
        ? primaryFeat.recentBos
        : null;

    const directionalRejection =
      candidateDirection === 'BUY'
        ? (bullishCandle && body >= range * 0.45) ||
          (lowerWick >= range * 0.42 && latestBar.close >= latestBar.low + range * 0.55)
        : (bearishCandle && body >= range * 0.45) ||
          (upperWick >= range * 0.42 && latestBar.close <= latestBar.high - range * 0.55);

    const engulfing =
      prevBar !== null &&
      (candidateDirection === 'BUY'
        ? bullishCandle && prevBar.close < prevBar.open && latestBar.close >= prevBar.open
        : bearishCandle && prevBar.close > prevBar.open && latestBar.close <= prevBar.open);

    if (rules.entryConfirmation === 'M15_BOS_RETEST') {
      entryConfirmed = Boolean(
        alignedBos &&
          (alignedBos.retested || alignedBos.barsAgo <= 2) &&
          directionalRejection
      );
      entryConfirmDetail = entryConfirmed
        ? `${strategy.primaryTimeframe} ${alignedBos!.direction} BOS at ${alignedBos!.brokenLevel.toFixed(2)} ${alignedBos!.retested ? 'retested' : 'fresh break'} with confirming close.`
        : alignedBos
          ? `${strategy.primaryTimeframe} BOS detected at ${alignedBos.brokenLevel.toFixed(2)}, awaiting confirming retest/rejection bar.`
          : `No aligned ${strategy.primaryTimeframe} Break of Structure detected yet.`;
    } else if (rules.entryConfirmation === 'BOS_CLOSE') {
      entryConfirmed = Boolean(alignedBos && alignedBos.barsAgo <= 3);
      entryConfirmDetail = entryConfirmed
        ? `${strategy.primaryTimeframe} BOS close beyond ${alignedBos!.brokenLevel.toFixed(2)} confirmed.`
        : `Awaiting ${strategy.primaryTimeframe} BOS close.`;
    } else if (rules.entryConfirmation === 'REJECTION_ENGULFING') {
      entryConfirmed = Boolean(engulfing || directionalRejection);
      entryConfirmDetail = entryConfirmed
        ? `${strategy.primaryTimeframe} ${engulfing ? 'engulfing' : 'rejection'} candle confirmed.`
        : `Awaiting ${strategy.primaryTimeframe} rejection or engulfing candle.`;
    } else {
      // SWEEP_RECLAIM_CLOSE
      entryConfirmed = Boolean(activeSweep && activeSweep.barsAgo <= 4 && directionalRejection);
      entryConfirmDetail = entryConfirmed
        ? `Sweep reclaim confirmed with directional close (${activeSweep!.timeframe}).`
        : 'Awaiting sweep reclaim close confirmation.';
    }
  }
  recordRule(
    'ENTRY_CONFIRMATION',
    `${strategy.primaryTimeframe} Entry Confirmation`,
    'REQUIRED',
    entryConfirmed,
    entryConfirmDetail
  );

  // 7. NEWS RESTRICTION CHECK
  if (rules.newsRestriction === 'BLOCK_HIGH_IMPACT') {
    const newsBlocked = Boolean(input.highImpactNewsActive);
    recordRule(
      'NEWS_FILTER',
      'Macro News Restriction',
      'REQUIRED',
      !newsBlocked,
      newsBlocked
        ? `Blocked due to active high-impact macro event: ${input.highImpactNewsHeadline ?? 'High-impact USD/XAU release'}.`
        : 'No active high-impact news restriction triggered.'
    );
  } else if (rules.newsRestriction === 'CAUTION_ONLY' && input.highImpactNewsActive) {
    recordRule(
      'NEWS_FILTER',
      'Macro News Caution',
      'SUPPORTING',
      false,
      `Elevated macro caution active: ${input.highImpactNewsHeadline ?? 'High-impact USD/XAU event'}.`
    );
  }

  // 8. STOP LOSS, TAKE PROFIT & RISK-REWARD GEOMETRY
  let entryPrice: number | null = null;
  let stopLoss: number | null = null;
  let takeProfit: number | null = null;
  let riskDistance: number | null = null;
  let plannedRR: number | null = null;

  if (candidateDirection) {
    entryPrice = Number(latestBar.close.toFixed(2));
    const buffer = atr * Math.max(0.05, rules.stopLossAtrBuffer);

    if (rules.stopLossMethod === 'ATR_MULTIPLE') {
      const dist = atr * Math.max(0.8, 1.2 + rules.stopLossAtrBuffer);
      stopLoss = candidateDirection === 'BUY' ? entryPrice - dist : entryPrice + dist;
    } else if (rules.stopLossMethod === 'SWING_EXTREME') {
      if (candidateDirection === 'BUY') {
        const swingAnchor = primaryFeat.lastSwingLow?.price ?? latestBar.low;
        stopLoss = Math.min(swingAnchor, latestBar.low) - buffer;
      } else {
        const swingAnchor = primaryFeat.lastSwingHigh?.price ?? latestBar.high;
        stopLoss = Math.max(swingAnchor, latestBar.high) + buffer;
      }
    } else {
      // STRUCTURAL_INVALIDATION (Experiment 001 default: beyond sweep extreme or structural swing low/high + buffer)
      if (candidateDirection === 'BUY') {
        const structuralAnchor = activeSweep
          ? Math.min(activeSweep.sweepExtreme, primaryFeat.lastSwingLow?.price ?? activeSweep.sweepExtreme)
          : primaryFeat.lastSwingLow?.price ?? latestBar.low;
        stopLoss = Math.min(structuralAnchor, latestBar.low) - buffer;
      } else {
        const structuralAnchor = activeSweep
          ? Math.max(activeSweep.sweepExtreme, primaryFeat.lastSwingHigh?.price ?? activeSweep.sweepExtreme)
          : primaryFeat.lastSwingHigh?.price ?? latestBar.high;
        stopLoss = Math.max(structuralAnchor, latestBar.high) + buffer;
      }
    }

    // Clamp pathological zero/extreme SL distances to realistic bounds (0.5 ATR .. 4.5 ATR)
    const rawRiskDist = Math.abs(entryPrice - stopLoss);
    const minRiskDist = Math.max(0.8, atr * 0.5);
    const maxRiskDist = Math.max(minRiskDist + 1, atr * 4.5);
    riskDistance = Math.min(maxRiskDist, Math.max(minRiskDist, rawRiskDist));
    stopLoss = Number(
      (candidateDirection === 'BUY' ? entryPrice - riskDistance : entryPrice + riskDistance).toFixed(2)
    );

    // Take profit calculation
    const fixedTpDist = riskDistance * Math.max(1.0, rules.targetRMultiple);
    if (rules.takeProfitMethod === 'NEXT_KEY_SR_OR_R') {
      const opposingSr =
        candidateDirection === 'BUY'
          ? srRefFeat.nearestResistance
          : srRefFeat.nearestSupport;
      const srDist =
        opposingSr !== null
          ? candidateDirection === 'BUY'
            ? opposingSr - entryPrice
            : entryPrice - opposingSr
          : 0;
      const chosenDist =
        srDist >= riskDistance * rules.minRiskReward ? srDist : fixedTpDist;
      takeProfit = Number(
        (candidateDirection === 'BUY' ? entryPrice + chosenDist : entryPrice - chosenDist).toFixed(2)
      );
    } else {
      takeProfit = Number(
        (candidateDirection === 'BUY' ? entryPrice + fixedTpDist : entryPrice - fixedTpDist).toFixed(2)
      );
    }

    const rewardDist = Math.abs(takeProfit - entryPrice);
    plannedRR = Number((rewardDist / Math.max(0.01, riskDistance)).toFixed(2));

    const rrPassed = plannedRR >= rules.minRiskReward;
    recordRule(
      'RISK_REWARD',
      'Minimum Risk-to-Reward',
      'REQUIRED',
      rrPassed,
      `Planned R:R is 1:${plannedRR.toFixed(2)} (SL ${stopLoss.toFixed(2)}, TP ${takeProfit.toFixed(2)}, risk $${riskDistance.toFixed(2)}; min 1:${rules.minRiskReward.toFixed(2)}).`
    );
  }

  const allRequiredPassed = checklist
    .filter((c) => c.enforcement === 'REQUIRED')
    .every((c) => c.passed);

  const decision: 'BUY' | 'SELL' | 'WAIT' =
    allRequiredPassed && candidateDirection ? candidateDirection : 'WAIT';

  const passedSummary = checklist
    .filter((c) => c.passed)
    .map((c) => c.label)
    .join(', ');

  const entryReason =
    decision === 'WAIT'
      ? `WAIT: ${rejectionReasons[0] ?? 'Required confirmation criteria not met.'}`
      : `${decision} confirmed on ${strategy.primaryTimeframe} (${session}): ${passedSummary}. Entry ${entryPrice?.toFixed(2)}, SL ${stopLoss?.toFixed(2)}, TP ${takeProfit?.toFixed(2)} (1:${plannedRR?.toFixed(2)}).`;

  const narrativeSnapshot = [
    `[${strategy.name} ${strategy.version}] ${strategy.instrument} ${strategy.primaryTimeframe} @ ${latestBar.close.toFixed(2)} (${signalTimestampUtc} UTC · ${session}).`,
    `H4 Bias: ${h4Bias} | Regime: ${marketRegime.replace(/_/g, ' ')} | ATR14: $${atr.toFixed(2)}.`,
    decision === 'WAIT'
      ? `Verdict: WAIT (${rejectionReasons.length} required filter(s) unmet: ${rejectionReasons.slice(0, 2).join(' ; ')}).`
      : `Verdict: ${decision} at ${entryPrice?.toFixed(2)} | SL ${stopLoss?.toFixed(2)} | TP ${takeProfit?.toFixed(2)} (1:${plannedRR?.toFixed(2)}).`,
  ].join(' ');

  return {
    decision,
    candidateDirection,
    signalTimestamp: latestBar.timestamp,
    signalTimestampUtc,
    referencePrice: latestBar.close,
    entryPrice,
    stopLoss,
    takeProfit,
    plannedRR,
    riskDistance,
    atrUsed: atr,
    session,
    marketRegime,
    h4Bias,
    h1SweepDetected,
    m15ConfirmationDetected: entryConfirmed,
    emaSupportive,
    allConditionsSatisfied: allRequiredPassed && candidateDirection !== null,
    anchorLevel: relevantSrLevel ?? activeSweep?.sweptLevel ?? null,
    ruleChecklist: checklist,
    rejectionReasons,
    primaryRejectionCode: decision === 'WAIT' ? primaryRejectionCode ?? 'RULES_UNMET' : null,
    entryReason,
    narrativeSnapshot,
  };
}

import type { CandleStick, TimeframeCode } from '../../types/argon';
import { formatRawPrice } from '../calculations';
import type {
  BreakoutLessonTelemetry,
  LiquidityAnalysis,
  MarketControlParty,
  MarketContinuationState,
  MarketPriceState,
  MarketStructureAnalysis,
  MultiTimeframeAnalysis,
  MultiTimeframeMarketMechanics,
  RuleEStopLossPlacementAudit,
  SupportResistanceAnalysis,
  TimeframeMarketMechanics,
} from './types';

export const DEC_22_2026_LESSON_EVENT: BreakoutLessonTelemetry['lessonReferenceEvent'] = Object.freeze({
  dateUtc: '2026-12-22',
  label: '22 Dec 2026 XAU/USD Failed Bearish Breakout (SSL Sweep & Reclaim)',
  summary:
    'Two duplicate 0.01-lot SELL STOP orders triggered at 3572 (SL 3593, TP 3550 & 3553) for -$42 combined realised loss after price swept sell-side liquidity below 3577 down to 3568, reclaimed 3577, broke above 3588 (bullish CHoCH), and recovered toward 3598.',
  realizedLossUsd: -42,
  entryPrice: 3572,
  stopLoss: 3593,
  takeProfits: [3550, 3553],
  orderCount: 2,
  lotSizeEach: 0.01,
  keySequence: [
    '1. Price broke below support around 3577.',
    '2. Price swept sell-side liquidity down toward 3568.',
    '3. Buyers entered with strong displacement.',
    '4. Price reclaimed broken support at 3577.',
    '5. Price broke above 3588 (bullish CHoCH / structure shift).',
    '6. Price recovered toward 3598, stopping both SELL STOP orders at 3593.',
  ],
  classification: 'FAILED_BEARISH_BREAKOUT_SSL_SWEEP_RECLAIM',
});

function closedBars(candles?: ReadonlyArray<CandleStick>): CandleStick[] {
  if (!Array.isArray(candles)) return [];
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

function calcAtr(bars: ReadonlyArray<CandleStick>, period = 14): number {
  if (bars.length < 2) {
    return bars.length === 1 ? Math.max(0.5, bars[0].high - bars[0].low) : 8;
  }
  const start = Math.max(1, bars.length - period);
  let sum = 0;
  let count = 0;
  for (let i = start; i < bars.length; i++) {
    const c = bars[i];
    const prev = bars[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
    sum += tr;
    count++;
  }
  return Math.max(0.5, count > 0 ? sum / count : 8);
}

function calcEma(bars: ReadonlyArray<CandleStick>, period: number): number | null {
  if (bars.length < Math.min(period, 8)) return null;
  const k = 2 / (period + 1);
  let ema = bars[0].close;
  for (let i = 1; i < bars.length; i++) {
    ema = bars[i].close * k + ema * (1 - k);
  }
  return ema;
}

interface SwingPoint {
  readonly index: number;
  readonly price: number;
}

function detectSwings(bars: ReadonlyArray<CandleStick>, leftRight = 2): {
  highs: SwingPoint[];
  lows: SwingPoint[];
} {
  const highs: SwingPoint[] = [];
  const lows: SwingPoint[] = [];
  if (bars.length < leftRight * 2 + 1) return { highs, lows };
  for (let i = leftRight; i < bars.length - leftRight; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - leftRight; j <= i + leftRight; j++) {
      if (j === i) continue;
      if (bars[j].high > bars[i].high) isHigh = false;
      if (bars[j].low < bars[i].low) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: bars[i].high });
    if (isLow) lows.push({ index: i, price: bars[i].low });
  }
  return { highs, lows };
}

function clusterEqualLevels(points: ReadonlyArray<SwingPoint>, tolerance: number, dp: number): number[] {
  const clusters: number[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      if (Math.abs(points[i].price - points[j].price) <= tolerance) {
        const avg = Number(((points[i].price + points[j].price) / 2).toFixed(dp));
        if (!clusters.some((c) => Math.abs(c - avg) <= tolerance)) {
          clusters.push(avg);
        }
      }
    }
  }
  return clusters.slice(-3);
}

function barTimestampUtc(bar?: CandleStick): string | null {
  if (!bar) return null;
  if (bar.datetimeUtc) return bar.datetimeUtc;
  if (Number.isFinite(bar.timestamp)) {
    return new Date(bar.timestamp).toISOString().replace('T', ' ').slice(0, 19);
  }
  return null;
}

export function evaluateTimeframeMarketMechanics(params: {
  readonly timeframe: 'H4' | 'H1' | 'M15';
  readonly candles?: ReadonlyArray<CandleStick>;
  readonly decimalPlaces: number;
  readonly nearestBslPrice?: number | null;
  readonly nearestSslPrice?: number | null;
  readonly nearestResistance?: number | null;
  readonly nearestSupport?: number | null;
}): TimeframeMarketMechanics {
  const { timeframe, decimalPlaces: dp } = params;
  const bars = closedBars(params.candles);

  if (bars.length < 6) {
    return Object.freeze({
      timeframe,
      dataAvailable: false,
      closedBarCount: bars.length,
      lastClosedBarUtc: barTimestampUtc(bars[bars.length - 1]),
      priceState: 'UNAVAILABLE',
      priceStateAnswer: `${timeframe} closed candle history is insufficient (${bars.length} bars) to classify expansion vs consolidation.`,
      control: 'UNAVAILABLE',
      controlAnswer: `${timeframe} buyer/seller control unavailable until at least 6 completed candles load.`,
      obviousHigh: null,
      obviousLow: null,
      equalHighs: [],
      equalLows: [],
      obviousLevelsAnswer: `${timeframe} obvious highs and lows unavailable.`,
      likelyDrawDirection: 'UNCLEAR',
      likelyDrawPrice: null,
      likelyDrawLabel: 'Unavailable',
      likelyDrawAnswer: `${timeframe} liquidity draw unavailable.`,
      continuationOrShift: 'UNAVAILABLE',
      continuationOrShiftAnswer: `${timeframe} continuation/shift status unavailable.`,
      failedBreakoutSide: 'NONE',
      reclaimDetected: false,
      reclaimedLevel: null,
      postSweepDisplacement: 'NONE',
      chochDetected: 'NONE',
      higherLowDeveloping: false,
      lowerHighDeveloping: false,
    });
  }

  const atr = calcAtr(bars, 14);
  const ema20 = calcEma(bars, 20);
  const ema50 = calcEma(bars, Math.min(50, bars.length));
  const last = bars[bars.length - 1];
  const recent6 = bars.slice(-6);
  const lookback = bars.slice(-Math.min(36, bars.length));
  const { highs, lows } = detectSwings(lookback, lookback.length >= 12 ? 2 : 1);

  const obviousHigh = Number(
    Math.max(...lookback.map((b) => b.high)).toFixed(dp)
  );
  const obviousLow = Number(
    Math.min(...lookback.map((b) => b.low)).toFixed(dp)
  );
  const equalTol = Math.max(atr * 0.22, last.close * 0.0007);
  const equalHighs = clusterEqualLevels(highs, equalTol, dp);
  const equalLows = clusterEqualLevels(lows, equalTol, dp);

  // Detect recent failed breakout / liquidity sweep + reclaim + displacement across last 8 closed bars
  const tail = bars.slice(-Math.min(10, bars.length));
  const priorContext = bars.slice(
    Math.max(0, bars.length - 30),
    Math.max(0, bars.length - Math.min(6, bars.length - 1))
  );
  const priorSupportLevel =
    priorContext.length >= 3
      ? Number(Math.min(...priorContext.map((b) => b.low)).toFixed(dp))
      : params.nearestSupport ?? null;
  const priorResistanceLevel =
    priorContext.length >= 3
      ? Number(Math.max(...priorContext.map((b) => b.high)).toFixed(dp))
      : params.nearestResistance ?? null;

  let failedBreakoutSide: 'BEARISH_FAILED_BREAKOUT' | 'BULLISH_FAILED_BREAKOUT' | 'NONE' = 'NONE';
  let reclaimDetected = false;
  let reclaimedLevel: number | null = null;
  let postSweepDisplacement: 'BULLISH' | 'BEARISH' | 'NONE' = 'NONE';
  let chochDetected: 'BULLISH' | 'BEARISH' | 'NONE' = 'NONE';

  // Check Bearish Failed Breakout (SSL sweep below prior support -> reclaim back above -> bullish displacement)
  if (priorSupportLevel !== null) {
    const breakBarIdx = tail.findIndex((b) => b.low < priorSupportLevel - atr * 0.08);
    if (breakBarIdx >= 0 && breakBarIdx < tail.length - 1) {
      const afterBreak = tail.slice(breakBarIdx + 1);
      const reclaimedAbove = afterBreak.some((b) => b.close > priorSupportLevel + atr * 0.05) && last.close >= priorSupportLevel;
      const bullDisp = afterBreak.some(
        (b) =>
          b.close > b.open &&
          b.close - b.open >= atr * 0.45 &&
          (b.close - b.low) / Math.max(1e-6, b.high - b.low) >= 0.58
      );
      if (reclaimedAbove) {
        failedBreakoutSide = 'BEARISH_FAILED_BREAKOUT';
        reclaimDetected = true;
        reclaimedLevel = priorSupportLevel;
        if (bullDisp || last.close - tail[breakBarIdx].low >= atr * 1.1) {
          postSweepDisplacement = 'BULLISH';
        }
        // Check if price also broke above the most recent internal lower high (Bullish CHoCH)
        const internalHighBeforeSweep = Math.max(
          ...tail.slice(0, breakBarIdx + 1).map((b) => b.high),
          ...(highs.slice(-2).map((h) => h.price))
        );
        const recentLocalHigh =
          highs.length >= 1
            ? highs[highs.length - 1].price
            : Math.max(...tail.slice(0, breakBarIdx + 1).map((b) => b.high));
        const chochThreshold = Math.min(internalHighBeforeSweep, recentLocalHigh);
        if (last.close > chochThreshold + atr * 0.05) {
          chochDetected = 'BULLISH';
        }
      }
    }
  }

  // Check Bullish Failed Breakout (BSL sweep above prior resistance -> reclaim back below -> bearish displacement)
  if (failedBreakoutSide === 'NONE' && priorResistanceLevel !== null) {
    const breakBarIdx = tail.findIndex((b) => b.high > priorResistanceLevel + atr * 0.08);
    if (breakBarIdx >= 0 && breakBarIdx < tail.length - 1) {
      const afterBreak = tail.slice(breakBarIdx + 1);
      const reclaimedBelow =
        afterBreak.some((b) => b.close < priorResistanceLevel - atr * 0.05) &&
        last.close <= priorResistanceLevel;
      const bearDisp = afterBreak.some(
        (b) =>
          b.close < b.open &&
          b.open - b.close >= atr * 0.45 &&
          (b.high - b.close) / Math.max(1e-6, b.high - b.low) >= 0.58
      );
      if (reclaimedBelow) {
        failedBreakoutSide = 'BULLISH_FAILED_BREAKOUT';
        reclaimDetected = true;
        reclaimedLevel = priorResistanceLevel;
        if (bearDisp || tail[breakBarIdx].high - last.close >= atr * 1.1) {
          postSweepDisplacement = 'BEARISH';
        }
        const recentLocalLow =
          lows.length >= 1
            ? lows[lows.length - 1].price
            : Math.min(...tail.slice(0, breakBarIdx + 1).map((b) => b.low));
        if (last.close < recentLocalLow - atr * 0.05) {
          chochDetected = 'BEARISH';
        }
      }
    }
  }

  // Also inspect direct structural swing sequence for CHoCH / HL / LH
  const lastTwoHighs = highs.slice(-2);
  const lastTwoLows = lows.slice(-2);
  const makingHH = lastTwoHighs.length === 2 && lastTwoHighs[1].price > lastTwoHighs[0].price;
  const makingHL = lastTwoLows.length === 2 && lastTwoLows[1].price > lastTwoLows[0].price;
  const makingLH = lastTwoHighs.length === 2 && lastTwoHighs[1].price < lastTwoHighs[0].price;
  const makingLL = lastTwoLows.length === 2 && lastTwoLows[1].price < lastTwoLows[0].price;

  const higherLowDeveloping =
    makingHL ||
    (failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT' &&
      last.low > Math.min(...tail.map((b) => b.low)) + atr * 0.15 &&
      last.close > last.open);
  const lowerHighDeveloping =
    makingLH ||
    (failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT' &&
      last.high < Math.max(...tail.map((b) => b.high)) - atr * 0.15 &&
      last.close < last.open);

  if (chochDetected === 'NONE') {
    if (makingLH && lastTwoHighs.length === 2 && last.close > lastTwoHighs[1].price + atr * 0.05) {
      chochDetected = 'BULLISH';
    } else if (makingHL && lastTwoLows.length === 2 && last.close < lastTwoLows[1].price - atr * 0.05) {
      chochDetected = 'BEARISH';
    }
  }

  // Q1: Expanding, pulling back, or consolidating?
  const netMove6 = last.close - recent6[0].open;
  const absNetMove6 = Math.abs(netMove6);
  const totalRange6 = Math.max(...recent6.map((b) => b.high)) - Math.min(...recent6.map((b) => b.low));
  const trendDirFromEma =
    ema20 !== null && ema50 !== null
      ? ema20 > ema50
        ? 'BULLISH'
        : ema20 < ema50
          ? 'BEARISH'
          : 'NEUTRAL'
      : makingHH && makingHL
        ? 'BULLISH'
        : makingLH && makingLL
          ? 'BEARISH'
          : 'NEUTRAL';

  let priceState: MarketPriceState = 'CONSOLIDATING';
  let priceStateAnswer = '';
  const movingAgainstTrend =
    (trendDirFromEma === 'BULLISH' && netMove6 < -atr * 0.45) ||
    (trendDirFromEma === 'BEARISH' && netMove6 > atr * 0.45);

  if (absNetMove6 >= atr * 1.15 && !movingAgainstTrend) {
    priceState = 'EXPANDING';
    priceStateAnswer = `Expanding ${netMove6 > 0 ? 'upward' : 'downward'} (${netMove6 >= 0 ? '+' : ''}${netMove6.toFixed(dp)} over last 6 closed ${timeframe} bars, ${(absNetMove6 / atr).toFixed(2)}× ATR).`;
  } else if (movingAgainstTrend && totalRange6 >= atr * 0.85) {
    priceState = 'PULLING_BACK';
    priceStateAnswer = `Pulling back ${netMove6 > 0 ? 'higher against bearish EMA20/50 structure' : 'lower against bullish EMA20/50 structure'} (${netMove6 >= 0 ? '+' : ''}${netMove6.toFixed(dp)} across 6 closed ${timeframe} bars${reclaimDetected && reclaimedLevel !== null ? `; reclaimed ${formatRawPrice(reclaimedLevel, dp)}` : ''}).`;
  } else if (absNetMove6 >= atr * 1.1 && postSweepDisplacement !== 'NONE') {
    priceState = 'EXPANDING';
    priceStateAnswer = `Expanding ${postSweepDisplacement.toLowerCase()} following liquidity sweep and reclaim (${netMove6 >= 0 ? '+' : ''}${netMove6.toFixed(dp)} over 6 closed ${timeframe} bars).`;
  } else {
    priceState = 'CONSOLIDATING';
    priceStateAnswer = `Consolidating inside a ${totalRange6.toFixed(dp)} range (${(totalRange6 / atr).toFixed(2)}× ATR) with limited net displacement (${netMove6 >= 0 ? '+' : ''}${netMove6.toFixed(dp)}).`;
  }

  // Q2: Who is in control: buyers or sellers?
  const bullBodies = recent6.filter((b) => b.close > b.open).length;
  const bearBodies = recent6.filter((b) => b.close < b.open).length;
  let buyerScore = 0;
  let sellerScore = 0;
  if (makingHH) buyerScore += 2;
  if (makingHL) buyerScore += 2;
  if (makingLH) sellerScore += 2;
  if (makingLL) sellerScore += 2;
  if (ema20 !== null && last.close > ema20) buyerScore += 1;
  if (ema20 !== null && last.close < ema20) sellerScore += 1;
  if (bullBodies >= 4) buyerScore += 1;
  if (bearBodies >= 4) sellerScore += 1;
  if (postSweepDisplacement === 'BULLISH' || chochDetected === 'BULLISH') buyerScore += 2;
  if (postSweepDisplacement === 'BEARISH' || chochDetected === 'BEARISH') sellerScore += 2;

  let control: MarketControlParty = 'BALANCED';
  let controlAnswer = '';
  if (buyerScore >= sellerScore + 2) {
    control = 'BUYERS';
    controlAnswer = `Buyers hold ${timeframe} control (${bullBodies}/6 bullish closes${chochDetected === 'BULLISH' ? ', bullish CHoCH confirmed' : makingHH && makingHL ? ', HH/HL sequence' : ''}${ema20 !== null ? `, price ${last.close >= ema20 ? 'above' : 'below'} EMA20 ${formatRawPrice(ema20, dp)}` : ''}).`;
  } else if (sellerScore >= buyerScore + 2) {
    control = 'SELLERS';
    controlAnswer = `Sellers hold ${timeframe} control (${bearBodies}/6 bearish closes${chochDetected === 'BEARISH' ? ', bearish CHoCH confirmed' : makingLH && makingLL ? ', LH/LL sequence' : ''}${ema20 !== null ? `, price ${last.close <= ema20 ? 'below' : 'above'} EMA20 ${formatRawPrice(ema20, dp)}` : ''}).`;
  } else {
    control = 'BALANCED';
    controlAnswer = `Contested / balanced on ${timeframe} (${bullBodies} bullish vs ${bearBodies} bearish of last 6 closes${reclaimDetected && reclaimedLevel !== null ? `; post-reclaim battle around ${formatRawPrice(reclaimedLevel, dp)}` : ''}).`;
  }

  // Q3: Where are the obvious highs and lows?
  const eqHighText =
    equalHighs.length > 0
      ? ` Equal highs (BSL): ${equalHighs.map((v) => formatRawPrice(v, dp)).join(', ')}.`
      : '';
  const eqLowText =
    equalLows.length > 0
      ? ` Equal lows (SSL): ${equalLows.map((v) => formatRawPrice(v, dp)).join(', ')}.`
      : '';
  const obviousLevelsAnswer = `Obvious ${timeframe} high: ${formatRawPrice(obviousHigh, dp)} | Obvious ${timeframe} low: ${formatRawPrice(obviousLow, dp)}.${eqHighText}${eqLowText}`;

  // Q4: Where is price likely drawing towards?
  const upwardTarget =
    params.nearestBslPrice && params.nearestBslPrice > last.close
      ? { price: params.nearestBslPrice, label: 'Overhead BSL / Resistance' }
      : params.nearestResistance && params.nearestResistance > last.close
        ? { price: params.nearestResistance, label: 'Nearest Resistance' }
        : obviousHigh > last.close
          ? { price: obviousHigh, label: `${timeframe} Swing High` }
          : null;
  const downwardTarget =
    params.nearestSslPrice && params.nearestSslPrice < last.close
      ? { price: params.nearestSslPrice, label: 'Underlying SSL / Support' }
      : params.nearestSupport && params.nearestSupport < last.close
        ? { price: params.nearestSupport, label: 'Nearest Support' }
        : obviousLow < last.close
          ? { price: obviousLow, label: `${timeframe} Swing Low` }
          : null;

  let likelyDrawDirection: 'UPWARD' | 'DOWNWARD' | 'TWO_WAY' | 'UNCLEAR' = 'TWO_WAY';
  let likelyDrawPrice: number | null = null;
  let likelyDrawLabel = 'Range Boundaries';
  let likelyDrawAnswer = '';

  if (
    (control === 'BUYERS' || postSweepDisplacement === 'BULLISH' || chochDetected === 'BULLISH') &&
    upwardTarget
  ) {
    likelyDrawDirection = 'UPWARD';
    likelyDrawPrice = Number(upwardTarget.price.toFixed(dp));
    likelyDrawLabel = upwardTarget.label;
    likelyDrawAnswer = `Drawing upward toward ${upwardTarget.label} at ${formatRawPrice(upwardTarget.price, dp)}${reclaimDetected && failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT' ? ' after sell-side liquidity sweep and support reclaim.' : '.'}`;
  } else if (
    (control === 'SELLERS' || postSweepDisplacement === 'BEARISH' || chochDetected === 'BEARISH') &&
    downwardTarget
  ) {
    likelyDrawDirection = 'DOWNWARD';
    likelyDrawPrice = Number(downwardTarget.price.toFixed(dp));
    likelyDrawLabel = downwardTarget.label;
    likelyDrawAnswer = `Drawing downward toward ${downwardTarget.label} at ${formatRawPrice(downwardTarget.price, dp)}${reclaimDetected && failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT' ? ' after buy-side liquidity sweep and resistance reclaim.' : '.'}`;
  } else if (upwardTarget && downwardTarget) {
    likelyDrawDirection = 'TWO_WAY';
    const closerUp = Math.abs(upwardTarget.price - last.close) <= Math.abs(last.close - downwardTarget.price);
    likelyDrawPrice = Number((closerUp ? upwardTarget.price : downwardTarget.price).toFixed(dp));
    likelyDrawLabel = `Two-Way (${formatRawPrice(downwardTarget.price, dp)} – ${formatRawPrice(upwardTarget.price, dp)})`;
    likelyDrawAnswer = `Two-way liquidity draw between ${formatRawPrice(downwardTarget.price, dp)} (downside SSL) and ${formatRawPrice(upwardTarget.price, dp)} (upside BSL); direction unresolved until clean close & displacement.`;
  } else {
    likelyDrawDirection = 'UNCLEAR';
    likelyDrawLabel = 'Unresolved';
    likelyDrawAnswer = `Liquidity draw unclear on ${timeframe} until a new external swing forms.`;
  }

  // Q5: Is the market continuing or preparing to shift?
  let continuationOrShift: MarketContinuationState = 'CONSOLIDATING';
  let continuationOrShiftAnswer = '';

  if (chochDetected === 'BULLISH' && failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT') {
    continuationOrShift = 'SHIFTED_BULLISH';
    continuationOrShiftAnswer = `Shifted bullish on ${timeframe}: failed bearish breakout reclaimed ${reclaimedLevel !== null ? formatRawPrice(reclaimedLevel, dp) : 'support'} and produced bullish CHoCH${higherLowDeveloping ? ' with higher low developing' : ' — watch for higher low confirmation'}.`;
  } else if (chochDetected === 'BEARISH' && failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT') {
    continuationOrShift = 'SHIFTED_BEARISH';
    continuationOrShiftAnswer = `Shifted bearish on ${timeframe}: failed bullish breakout reclaimed ${reclaimedLevel !== null ? formatRawPrice(reclaimedLevel, dp) : 'resistance'} and produced bearish CHoCH${lowerHighDeveloping ? ' with lower high developing' : ' — watch for lower high confirmation'}.`;
  } else if (reclaimDetected || chochDetected !== 'NONE') {
    continuationOrShift = 'PREPARING_TO_SHIFT';
    continuationOrShiftAnswer = `Preparing to shift on ${timeframe}: ${
      failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT'
        ? `broken support (${reclaimedLevel !== null ? formatRawPrice(reclaimedLevel, dp) : 'key low'}) was reclaimed after SSL sweep — reassess bearish continuation thesis`
        : failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT'
          ? `broken resistance (${reclaimedLevel !== null ? formatRawPrice(reclaimedLevel, dp) : 'key high'}) failed and reclaimed — reassess bullish continuation thesis`
          : `${chochDetected.toLowerCase()} CHoCH warning developing`
    }.`;
  } else if (priceState === 'EXPANDING' && (control === 'BUYERS' || control === 'SELLERS')) {
    continuationOrShift = 'CONTINUING';
    continuationOrShiftAnswer = `Continuing ${control === 'BUYERS' ? 'bullish' : 'bearish'} trend on ${timeframe} with closed-bar expansion and intact structure.`;
  } else if (priceState === 'PULLING_BACK') {
    continuationOrShift = 'PREPARING_TO_SHIFT';
    continuationOrShiftAnswer = `Pullback active on ${timeframe}; could resume dominant trend or transition into a shift if opposite structure breaks.`;
  } else {
    continuationOrShift = 'CONSOLIDATING';
    continuationOrShiftAnswer = `Consolidating on ${timeframe} — neither confirmed trend continuation nor confirmed structure shift yet.`;
  }

  return Object.freeze({
    timeframe,
    dataAvailable: true,
    closedBarCount: bars.length,
    lastClosedBarUtc: barTimestampUtc(last),
    priceState,
    priceStateAnswer,
    control,
    controlAnswer,
    obviousHigh,
    obviousLow,
    equalHighs,
    equalLows,
    obviousLevelsAnswer,
    likelyDrawDirection,
    likelyDrawPrice,
    likelyDrawLabel,
    likelyDrawAnswer,
    continuationOrShift,
    continuationOrShiftAnswer,
    failedBreakoutSide,
    reclaimDetected,
    reclaimedLevel,
    postSweepDisplacement,
    chochDetected,
    higherLowDeveloping,
    lowerHighDeveloping,
  });
}

function measureBreakoutTelemetry(params: {
  readonly candles: ReadonlyArray<CandleStick>;
  readonly timeframe: TimeframeCode;
}): BreakoutLessonTelemetry {
  const bars = closedBars(params.candles);
  if (bars.length < 25) {
    return Object.freeze({
      evaluatedBarsCount: bars.length,
      evaluatedTimeframe: params.timeframe,
      totalBreakoutAttempts: 0,
      falseBreakoutCount: 0,
      falseBreakoutFrequencyPct: null,
      liquiditySweepCount: 0,
      liquiditySweepFrequencyPct: null,
      successfulRetestCount: 0,
      successfulRetestRatePct: null,
      stopLossEffectivenessNote:
        'Insufficient closed bars (<25) to measure breakout/retest rates; validate across extended Strategy Lab history before tuning rules.',
      lessonReferenceEvent: DEC_22_2026_LESSON_EVENT,
    });
  }

  const lookback = 12;
  let totalAttempts = 0;
  let falseBreakouts = 0;
  let sweeps = 0;
  let successfulRetests = 0;

  for (let i = lookback; i < bars.length - 3; i++) {
    const window = bars.slice(i - lookback, i);
    const prevHigh = Math.max(...window.map((b) => b.high));
    const prevLow = Math.min(...window.map((b) => b.low));
    const atr = calcAtr(bars.slice(Math.max(0, i - 14), i + 1), 14);
    const b = bars[i];
    const next1 = bars[i + 1];
    const next2 = bars[i + 2];
    const next3 = bars[i + 3];

    const piercedLow = b.low < prevLow - atr * 0.08;
    const piercedHigh = b.high > prevHigh + atr * 0.08;
    if (!piercedLow && !piercedHigh) continue;

    totalAttempts++;

    if (piercedLow) {
      const closedBelow = b.close < prevLow;
      const reclaimedQuickly =
        !closedBelow || next1.close > prevLow || next2.close > prevLow;
      if (!closedBelow) {
        sweeps++;
        falseBreakouts++;
      } else if (reclaimedQuickly) {
        sweeps++;
        falseBreakouts++;
      } else {
        const retested =
          (next1.high >= prevLow - atr * 0.25 && next1.close <= prevLow + atr * 0.1) ||
          (next2.high >= prevLow - atr * 0.25 && next2.close <= prevLow + atr * 0.1) ||
          (next3.high >= prevLow - atr * 0.25 && next3.close <= prevLow + atr * 0.1);
        if (retested && next3.close < prevLow) {
          successfulRetests++;
        }
      }
    } else if (piercedHigh) {
      const closedAbove = b.close > prevHigh;
      const reclaimedQuickly =
        !closedAbove || next1.close < prevHigh || next2.close < prevHigh;
      if (!closedAbove) {
        sweeps++;
        falseBreakouts++;
      } else if (reclaimedQuickly) {
        sweeps++;
        falseBreakouts++;
      } else {
        const retested =
          (next1.low <= prevHigh + atr * 0.25 && next1.close >= prevHigh - atr * 0.1) ||
          (next2.low <= prevHigh + atr * 0.25 && next2.close >= prevHigh - atr * 0.1) ||
          (next3.low <= prevHigh + atr * 0.25 && next3.close >= prevHigh - atr * 0.1);
        if (retested && next3.close > prevHigh) {
          successfulRetests++;
        }
      }
    }
  }

  const pct = (n: number, d: number) => (d > 0 ? Number(((n / d) * 100).toFixed(1)) : null);
  const falsePct = pct(falseBreakouts, totalAttempts);
  const sweepPct = pct(sweeps, totalAttempts);
  const retestPct = pct(successfulRetests, totalAttempts);

  return Object.freeze({
    evaluatedBarsCount: bars.length,
    evaluatedTimeframe: params.timeframe,
    totalBreakoutAttempts: totalAttempts,
    falseBreakoutCount: falseBreakouts,
    falseBreakoutFrequencyPct: falsePct,
    liquiditySweepCount: sweeps,
    liquiditySweepFrequencyPct: sweepPct,
    successfulRetestCount: successfulRetests,
    successfulRetestRatePct: retestPct,
    stopLossEffectivenessNote:
      totalAttempts > 0 && (falsePct ?? 0) >= 45
        ? `${falsePct}% of ${params.timeframe} breakout attempts failed/reclaimed quickly (${sweepPct}% sweep rate) — positioning stops strictly beyond structural swing/sweep invalidation (not on obvious highs/lows) is critical.`
        : `Tracked ${totalAttempts} closed-bar ${params.timeframe} breakout attempts (${retestPct ?? 0}% clean retest rate). Validate any rule change over >=30 OOS backtest trades in Strategy Lab rather than a single trade.`,
    lessonReferenceEvent: DEC_22_2026_LESSON_EVENT,
  });
}

export function auditStopLossAgainstLiquidityPools(params: {
  readonly direction: 'BUY' | 'SELL';
  readonly entryPrice: number;
  readonly stopLoss: number;
  readonly invalidationLevel: number;
  readonly atr: number;
  readonly decimalPlaces: number;
  readonly liquidity?: LiquidityAnalysis;
  readonly mechanics?: MultiTimeframeMarketMechanics;
  readonly protectedSwingLevel?: number | null;
}): RuleEStopLossPlacementAudit {
  const { direction, entryPrice, stopLoss, invalidationLevel, atr, decimalPlaces: dp } = params;
  const safeAtr = Math.max(0.5, atr);
  const isBuy = direction === 'BUY';

  const isBeyondTechnicalInvalidation = isBuy
    ? stopLoss < invalidationLevel && invalidationLevel < entryPrice
    : stopLoss > invalidationLevel && invalidationLevel > entryPrice;

  // Gather obvious liquidity pools (BSL/equal highs for SELL SL; SSL/equal lows for BUY SL)
  const poolLevels: Array<{ label: string; price: number }> = [];
  if (params.liquidity) {
    if (!isBuy) {
      if (params.liquidity.nearestOverheadBsl) {
        poolLevels.push({
          label: `BSL ${params.liquidity.nearestOverheadBsl.kind}`,
          price: params.liquidity.nearestOverheadBsl.price,
        });
      }
      if (params.liquidity.previousDay.high !== null) {
        poolLevels.push({ label: 'PDH', price: params.liquidity.previousDay.high });
      }
    } else {
      if (params.liquidity.nearestUnderlyingSsl) {
        poolLevels.push({
          label: `SSL ${params.liquidity.nearestUnderlyingSsl.kind}`,
          price: params.liquidity.nearestUnderlyingSsl.price,
        });
      }
      if (params.liquidity.previousDay.low !== null) {
        poolLevels.push({ label: 'PDL', price: params.liquidity.previousDay.low });
      }
    }
  }
  if (params.mechanics) {
    for (const tf of ['H4', 'H1', 'M15'] as const) {
      const f = params.mechanics.frames[tf];
      if (!isBuy) {
        if (f.obviousHigh !== null) poolLevels.push({ label: `${tf} High`, price: f.obviousHigh });
        f.equalHighs.forEach((p) => poolLevels.push({ label: `${tf} EQH`, price: p }));
      } else {
        if (f.obviousLow !== null) poolLevels.push({ label: `${tf} Low`, price: f.obviousLow });
        f.equalLows.forEach((p) => poolLevels.push({ label: `${tf} EQL`, price: p }));
      }
    }
  }

  // Flag if stop loss sits right on top of (within 0.14 ATR of) an obvious liquidity pool without clearing beyond it
  const nearPool = poolLevels.find(
    (p) =>
      Math.abs(stopLoss - p.price) <= Math.max(safeAtr * 0.14, 1.0) &&
      (isBuy ? stopLoss >= p.price - safeAtr * 0.08 : stopLoss <= p.price + safeAtr * 0.08)
  );
  const placedAtObviousLiquidityPool = Boolean(nearPool);

  const slDist = Math.abs(entryPrice - stopLoss);
  const isArbitraryFixedDistance =
    params.protectedSwingLevel === null &&
    Math.abs(invalidationLevel - stopLoss) < 0.01 &&
    Math.abs(slDist - Math.round(slDist)) < 0.01 &&
    slDist % 5 === 0;

  const passed = isBeyondTechnicalInvalidation && !placedAtObviousLiquidityPool && !isArbitraryFixedDistance;
  const warning = !isBeyondTechnicalInvalidation
    ? `Stop loss (${formatRawPrice(stopLoss, dp)}) does not sit cleanly beyond technical invalidation (${formatRawPrice(invalidationLevel, dp)}).`
    : placedAtObviousLiquidityPool && nearPool
      ? `Stop loss (${formatRawPrice(stopLoss, dp)}) sits directly on an obvious liquidity pool (${nearPool.label} at ${formatRawPrice(nearPool.price, dp)}) — vulnerable to sweep stop-out.`
      : isArbitraryFixedDistance
        ? `Stop loss (${formatRawPrice(stopLoss, dp)}) appears to use an arbitrary fixed distance (${slDist.toFixed(dp)}) without structural invalidation buffer.`
        : null;

  const anchorLevel = params.protectedSwingLevel ?? invalidationLevel;
  const anchorDescription = params.protectedSwingLevel
    ? `Protected swing ${isBuy ? 'low' : 'high'} ${formatRawPrice(params.protectedSwingLevel, dp)} + ATR buffer beyond ${formatRawPrice(invalidationLevel, dp)}`
    : `Technical invalidation ${formatRawPrice(invalidationLevel, dp)}`;

  return Object.freeze({
    passed,
    anchorLevel,
    anchorDescription,
    isBeyondTechnicalInvalidation,
    placedAtObviousLiquidityPool,
    isArbitraryFixedDistance,
    warning,
    detail:
      warning ??
      `Stop loss ${formatRawPrice(stopLoss, dp)} sits beyond technical invalidation (${formatRawPrice(invalidationLevel, dp)}) and clears obvious liquidity pools.`,
  });
}

export function buildMultiTimeframeMarketMechanics(params: {
  readonly symbol: string;
  readonly decimalPlaces: number;
  readonly h4Candles?: ReadonlyArray<CandleStick>;
  readonly h1Candles?: ReadonlyArray<CandleStick>;
  readonly m15Candles?: ReadonlyArray<CandleStick>;
  readonly marketStructure?: MarketStructureAnalysis;
  readonly supportResistance?: SupportResistanceAnalysis;
  readonly liquidity?: LiquidityAnalysis;
  readonly multiTimeframe?: MultiTimeframeAnalysis;
}): MultiTimeframeMarketMechanics {
  const dp = params.decimalPlaces;
  const nearestBsl = params.liquidity?.nearestOverheadBsl?.price ?? null;
  const nearestSsl = params.liquidity?.nearestUnderlyingSsl?.price ?? null;
  const nearestRes = params.supportResistance?.nearestResistance?.centerPrice ?? null;
  const nearestSup = params.supportResistance?.nearestSupport?.centerPrice ?? null;

  const H4 = evaluateTimeframeMarketMechanics({
    timeframe: 'H4',
    candles: params.h4Candles,
    decimalPlaces: dp,
    nearestBslPrice: nearestBsl,
    nearestSslPrice: nearestSsl,
    nearestResistance: nearestRes,
    nearestSupport: nearestSup,
  });
  const H1 = evaluateTimeframeMarketMechanics({
    timeframe: 'H1',
    candles: params.h1Candles,
    decimalPlaces: dp,
    nearestBslPrice: nearestBsl,
    nearestSslPrice: nearestSsl,
    nearestResistance: nearestRes,
    nearestSupport: nearestSup,
  });
  const M15 = evaluateTimeframeMarketMechanics({
    timeframe: 'M15',
    candles: params.m15Candles,
    decimalPlaces: dp,
    nearestBslPrice: nearestBsl,
    nearestSslPrice: nearestSsl,
    nearestResistance: nearestRes,
    nearestSupport: nearestSup,
  });

  // Rule C synthesis: detect failed breakout & reclaim across M15 / H1 / H4
  const reclaimFrame =
    M15.reclaimDetected
      ? M15
      : H1.reclaimDetected
        ? H1
        : H4.reclaimDetected
          ? H4
          : null;

  const failedBreakoutReclaimDetected = Boolean(reclaimFrame);
  const failedBreakoutSide = reclaimFrame?.failedBreakoutSide ?? 'NONE';
  const reclaimedLevel = reclaimFrame?.reclaimedLevel ?? null;

  let reassessedBias: MultiTimeframeMarketMechanics['reassessedBias'] = 'TREND_INTACT';
  let reassessmentSummary =
    'No failed breakout reclaim conflict active; higher-timeframe and intraday mechanics align with standard structural monitoring.';

  if (failedBreakoutSide === 'BEARISH_FAILED_BREAKOUT') {
    const bullShifted =
      M15.chochDetected === 'BULLISH' || H1.chochDetected === 'BULLISH' || M15.postSweepDisplacement === 'BULLISH';
    reassessedBias = bullShifted ? 'BULLISH_SHIFT_WATCH' : 'NEUTRAL_REASSESS';
    reassessmentSummary = `Rule C Reassessment: Bearish breakout failed — price swept below ${reclaimedLevel !== null ? formatRawPrice(reclaimedLevel, dp) : 'support'} and reclaimed it on ${reclaimFrame?.timeframe}. Reassess bearish continuation; ${
      bullShifted
        ? `bullish CHoCH / displacement observed (${M15.higherLowDeveloping || H1.higherLowDeveloping ? 'higher low developing' : 'await higher low + H1 confirmation'}). Do NOT auto-trigger a blind BUY.`
        : 'await bullish CHoCH, higher low development, and H1 confirmation before reversing bias.'
    }`;
  } else if (failedBreakoutSide === 'BULLISH_FAILED_BREAKOUT') {
    const bearShifted =
      M15.chochDetected === 'BEARISH' || H1.chochDetected === 'BEARISH' || M15.postSweepDisplacement === 'BEARISH';
    reassessedBias = bearShifted ? 'BEARISH_SHIFT_WATCH' : 'NEUTRAL_REASSESS';
    reassessmentSummary = `Rule C Reassessment: Bullish breakout failed — price swept above ${reclaimedLevel !== null ? formatRawPrice(reclaimedLevel, dp) : 'resistance'} and reclaimed below it on ${reclaimFrame?.timeframe}. Reassess bullish continuation; ${
      bearShifted
        ? `bearish CHoCH / displacement observed (${M15.lowerHighDeveloping || H1.lowerHighDeveloping ? 'lower high developing' : 'await lower high + H1 confirmation'}). Do NOT auto-trigger a blind SELL.`
        : 'await bearish CHoCH, lower high development, and H1 confirmation before reversing bias.'
    }`;
  }

  const telemetrySource =
    closedBars(params.m15Candles).length >= 25
      ? { candles: params.m15Candles ?? [], tf: 'M15' as TimeframeCode }
      : closedBars(params.h1Candles).length >= 25
        ? { candles: params.h1Candles ?? [], tf: 'H1' as TimeframeCode }
        : { candles: params.h4Candles ?? [], tf: 'H4' as TimeframeCode };

  const telemetry = measureBreakoutTelemetry({
    candles: telemetrySource.candles,
    timeframe: telemetrySource.tf,
  });

  const crossTimeframeSummary = `H4: ${H4.priceState} (${H4.control}, ${H4.continuationOrShift}) | H1: ${H1.priceState} (${H1.control}, ${H1.continuationOrShift}) | M15: ${M15.priceState} (${M15.control}, ${M15.continuationOrShift}).`;

  return Object.freeze({
    symbol: params.symbol,
    generatedAtUtc: new Date().toISOString().replace('T', ' ').slice(0, 19),
    frames: Object.freeze({ H4, H1, M15 }),
    failedBreakoutReclaimDetected,
    failedBreakoutSide,
    reclaimedLevel,
    reassessedBias,
    reassessmentSummary,
    crossTimeframeSummary,
    telemetry,
  });
}

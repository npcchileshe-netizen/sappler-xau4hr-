import type {
  AssetHeatmapRow,
  AtrStopLossBand,
  CachedSeries,
  CandleStick,
  HeatmapCell,
  Instrument,
  MtfAtrHorizonItem,
  OpportunitySignal,
  PriceActionPattern,
  RealTimeAtrReport,
  RiskSettings,
  SupportResistanceLevel,
  TimeframeCode,
  VolatilityRegime,
} from '../types/argon';
import { TIMEFRAME_LIST, TIMEFRAME_SPECS } from '../types/argon';
import { getContractMultiplier, getGeneralPipMultiplier } from './calculations';

const clamp = (val: number, min: number, max: number) => Math.min(max, Math.max(min, val));

const FALLBACK_TF_SCALE: Record<TimeframeCode, number> = {
  M1: 0.08,
  M5: 0.14,
  M15: 0.24,
  M30: 0.33,
  H1: 0.42,
  H4: 0.68,
  D1: 1.05,
  W1: 1.85,
};

const TF_NORM_MULTIPLIER: Record<TimeframeCode, number> = {
  M1: 210,
  M5: 165,
  M15: 120,
  M30: 102,
  H1: 88,
  H4: 64,
  D1: 46,
  W1: 30,
};

const MTF_ATR_HORIZON_SCALE: Record<TimeframeCode, number> = {
  M1: 0.12,
  M5: 0.22,
  M15: 0.38,
  M30: 0.51,
  H1: 0.64,
  H4: 1.0,
  D1: 1.65,
  W1: 2.95,
};

const HEATMAP_LOOKBACK: Record<TimeframeCode, number> = {
  M1: 5,
  M5: 4,
  M15: 4,
  M30: 5,
  H1: 6,
  H4: 6,
  D1: 2,
  W1: 2,
};

const HEATMAP_VOL_SCALE: Record<TimeframeCode, number> = {
  M1: 195,
  M5: 160,
  M15: 115,
  M30: 98,
  H1: 85,
  H4: 62,
  D1: 45,
  W1: 30,
};

export function calculateTrueRanges(candles: CandleStick[]): number[] {
  if (candles.length < 2) return [];
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    trs.push(Math.max(0, tr));
  }
  return trs;
}

export function calculateRollingAtr(candles: CandleStick[], period = 14): {
  trueRanges: number[];
  atrSeries: number[];
  currentAtr: number;
} {
  const trueRanges = calculateTrueRanges(candles);
  if (trueRanges.length === 0) {
    return { trueRanges: [], atrSeries: [], currentAtr: 0 };
  }

  const p = Math.max(1, Math.floor(period));
  const atrSeries: number[] = [];

  if (trueRanges.length < p) {
    // Progressive mean only for visual continuity when history is below seed period
    let sum = 0;
    for (let i = 0; i < trueRanges.length; i++) {
      sum += trueRanges[i];
      atrSeries.push(sum / (i + 1));
    }
  } else {
    let seedSum = 0;
    for (let i = 0; i < p; i++) {
      seedSum += trueRanges[i];
      atrSeries.push(seedSum / (i + 1));
    }
    let wilderAtr = seedSum / p;
    atrSeries[p - 1] = wilderAtr;
    for (let i = p; i < trueRanges.length; i++) {
      wilderAtr = (wilderAtr * (p - 1) + trueRanges[i]) / p;
      atrSeries.push(wilderAtr);
    }
  }

  return {
    trueRanges,
    atrSeries,
    currentAtr: atrSeries[atrSeries.length - 1] ?? 0,
  };
}

export function classifyVolatilityRegime(
  volatilityScore: number,
  relativeExpansionRatio: number
): {
  regime: VolatilityRegime;
  regimeLabel: string;
  recommendedMultiplier: number;
  guidance: string;
} {
  if (volatilityScore >= 75 || relativeExpansionRatio >= 1.28) {
    return {
      regime: 'EXTREME_VOLATILITY',
      regimeLabel: 'EXTREME VOL',
      recommendedMultiplier: 2.0,
      guidance:
        'Extreme volatility expansion detected. Widen stops to 2.0x ATR and cut standard lot exposure to prevent stop-hunting wick sweeps.',
    };
  }
  if (volatilityScore >= 56 || relativeExpansionRatio >= 1.08) {
    return {
      regime: 'ELEVATED_EXPANDING',
      regimeLabel: 'EXPANDING',
      recommendedMultiplier: 1.5,
      guidance:
        'Range is actively expanding above recent baseline. 1.5x ATR Standard stop balances institutional breathing room with capital efficiency.',
    };
  }
  if (volatilityScore <= 32 || relativeExpansionRatio <= 0.82) {
    return {
      regime: 'LOW_COMPRESSED',
      regimeLabel: 'COMPRESSED',
      recommendedMultiplier: 1.5,
      guidance:
        'Volatility compression regime — coil conditions often precede impulsive directional expansion. Avoid ultra-tight 1.0x stops inside tight ranges.',
    };
  }
  return {
    regime: 'NORMAL_BALANCED',
    regimeLabel: 'NORMAL ATR',
    recommendedMultiplier: 1.5,
    guidance:
      'Balanced institutional volatility profile. Standard 1.5x ATR stop aligns well with H4/H1 swing invalidation buffers.',
  };
}

export function computeRealTimeAtrReport(params: {
  instrument: Instrument;
  timeframe: TimeframeCode;
  period: 7 | 14 | 21;
  candles: CandleStick[];
  seriesCache: Record<string, CachedSeries>;
  riskSettings: RiskSettings;
}): RealTimeAtrReport {
  const { instrument, timeframe, period, candles, seriesCache, riskSettings } = params;
  const price = Math.max(instrument.currentPrice, 1e-6);
  const pipMult = getGeneralPipMultiplier(instrument.decimalPlaces);
  const contractMult = getContractMultiplier(instrument.category);
  const riskCash = Math.max(1, riskSettings.accountBalance) * (Math.max(0.01, riskSettings.riskPercent) / 100);

  let isFallback = false;
  let currentAtr = 0;
  let trueRanges: number[] = [];
  let atrSeries: number[] = [];
  let currentBarTr = 0;

  if (candles.length >= 2) {
    const rolled = calculateRollingAtr(candles, period);
    trueRanges = rolled.trueRanges;
    atrSeries = rolled.atrSeries;
    currentAtr = rolled.currentAtr;
    currentBarTr = trueRanges[trueRanges.length - 1] ?? currentAtr;
  }

  if (currentAtr <= 0) {
    isFallback = true;
    const range24 = Math.max(0, instrument.high24h - instrument.low24h);
    currentAtr = Math.max(price * 0.0002, range24 * FALLBACK_TF_SCALE[timeframe]);
    currentBarTr = currentAtr * 0.88;
    // Generate deterministic 24-bar baseline TR series for sparkline continuity
    let seed = 0;
    for (let i = 0; i < instrument.symbol.length; i++) {
      seed = (seed * 31 + instrument.symbol.charCodeAt(i)) >>> 0;
    }
    trueRanges = Array.from({ length: 24 }, (_, idx) => {
      const wave = 0.8 + 0.36 * Math.abs(Math.sin((idx + 1) * 0.65 + (seed % 11)));
      return currentAtr * wave;
    });
    atrSeries = trueRanges.map((_, idx) => {
      const slice = trueRanges.slice(Math.max(0, idx - period + 1), idx + 1);
      return slice.reduce((a, b) => a + b, 0) / slice.length;
    });
    currentBarTr = trueRanges[trueRanges.length - 1];
  }

  const safeAtr = Math.max(currentAtr, 1e-6);
  const atrPctOfPrice = (safeAtr / price) * 100;
  const atrChangePct =
    atrSeries.length >= 5 && atrSeries[atrSeries.length - 5] > 0
      ? ((safeAtr - atrSeries[atrSeries.length - 5]) / atrSeries[atrSeries.length - 5]) * 100
      : 0;

  const currentBarExhaustionPct = clamp((currentBarTr / safeAtr) * 100, 5, 250);
  const meanAtr =
    atrSeries.length >= 10
      ? atrSeries.reduce((sum, v) => sum + v, 0) / atrSeries.length
      : safeAtr;
  const relativeExpansionRatio = atrSeries.length >= 10 && meanAtr > 0 ? safeAtr / meanAtr : 1.0;

  const volatilityScore = clamp(
    Math.round(atrPctOfPrice * TF_NORM_MULTIPLIER[timeframe] * (0.65 + 0.35 * relativeExpansionRatio)),
    12,
    99
  );

  const { regime, regimeLabel, recommendedMultiplier, guidance } = classifyVolatilityRegime(
    volatilityScore,
    relativeExpansionRatio
  );

  const bandDefs = [
    { multiplier: 1.0, label: '1.0x Tight', subtitle: 'Intraday Scalp' },
    { multiplier: 1.5, label: '1.5x Standard', subtitle: 'Institutional Base' },
    { multiplier: 2.0, label: '2.0x Swing', subtitle: 'H4 Structure Buffer' },
    { multiplier: 2.5, label: '2.5x Wide', subtitle: 'Macro Event Shield' },
  ];

  const bands: AtrStopLossBand[] = bandDefs.map((b) => {
    const dist = Math.max(safeAtr * b.multiplier, 1e-6);
    const lotSize = Math.max(0.01, riskCash / (dist * contractMult));
    return {
      multiplier: b.multiplier,
      label: b.label,
      subtitle: b.subtitle,
      distancePrice: dist,
      distancePips: dist * pipMult,
      longSl: Math.max(0.0001, price - dist),
      shortSl: price + dist,
      longTp2R: price + 2 * dist,
      shortTp2R: Math.max(0.0001, price - 2 * dist),
      recommendedLotSize: lotSize,
      isOptimal: b.multiplier === recommendedMultiplier,
    };
  });

  // Multi-Timeframe ATR Horizon (5M - 1D)
  const primaryScale = MTF_ATR_HORIZON_SCALE[timeframe] || 1.0;
  const h4BaseAtr = safeAtr / primaryScale;

  const mtfHorizon: MtfAtrHorizonItem[] = TIMEFRAME_LIST.map((tf) => {
    const key = `${instrument.symbol}_${TIMEFRAME_SPECS[tf].apiInterval}`;
    const cached = seriesCache[key];
    let tfAtr: number;
    let isRealData = false;
    let tfRelExp = relativeExpansionRatio;

    if (cached && cached.candles.length >= 2) {
      const r = calculateRollingAtr(cached.candles, period);
      tfAtr = r.currentAtr > 0 ? r.currentAtr : h4BaseAtr * MTF_ATR_HORIZON_SCALE[tf];
      isRealData = r.currentAtr > 0;
      if (r.atrSeries.length >= 10) {
        const m = r.atrSeries.reduce((a, b) => a + b, 0) / r.atrSeries.length;
        tfRelExp = m > 0 ? tfAtr / m : 1.0;
      }
    } else {
      tfAtr = h4BaseAtr * MTF_ATR_HORIZON_SCALE[tf];
    }

    const tfPct = (tfAtr / price) * 100;
    const tfVolScore = clamp(
      Math.round(tfPct * TF_NORM_MULTIPLIER[tf] * (0.65 + 0.35 * tfRelExp)),
      12,
      99
    );
    const tfRegime = classifyVolatilityRegime(tfVolScore, tfRelExp).regime;

    return {
      timeframe: tf,
      atr: tfAtr,
      atrPips: tfAtr * pipMult,
      regime: tfRegime,
      isRealData,
    };
  });

  return {
    symbol: instrument.symbol,
    timeframe,
    period,
    currentAtr: safeAtr,
    currentAtrPips: safeAtr * pipMult,
    atrPctOfPrice,
    atrChangePct,
    currentBarTr,
    currentBarExhaustionPct,
    relativeExpansionRatio,
    volatilityScore,
    regime,
    regimeLabel,
    regimeGuidance: guidance,
    recommendedMultiplier,
    trueRangeHistory: trueRanges.slice(-24),
    atrHistory: atrSeries.slice(-24),
    bands,
    mtfHorizon,
    isFallback,
  };
}

// 4.4 Support & Resistance Clustering + Classic Pivot Engine
export function detectSupportResistance(
  candles: CandleStick[],
  instrument: Pick<Instrument, 'symbol' | 'currentPrice' | 'decimalPlaces'>
): SupportResistanceLevel[] {
  if (candles.length < 10) return [];

  const currentPrice = candles[candles.length - 1]?.close ?? instrument.currentPrice;
  const pipMult = getGeneralPipMultiplier(instrument.decimalPlaces);
  const atr14 = calculateRollingAtr(candles, 14).currentAtr;
  const tolerance = Math.max(atr14 * 0.75, currentPrice * 0.001);

  const swingPrices: number[] = [];
  for (let i = 2; i <= candles.length - 3; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    if (
      h >= candles[i - 2].high &&
      h >= candles[i - 1].high &&
      h >= candles[i + 1].high &&
      h >= candles[i + 2].high
    ) {
      swingPrices.push(h);
    }
    if (
      l <= candles[i - 2].low &&
      l <= candles[i - 1].low &&
      l <= candles[i + 1].low &&
      l <= candles[i + 2].low
    ) {
      swingPrices.push(l);
    }
  }

  interface Cluster {
    prices: number[];
    mean: number;
  }
  const clusters: Cluster[] = [];

  for (const sp of swingPrices) {
    const found = clusters.find((c) => Math.abs(c.mean - sp) <= tolerance);
    if (found) {
      found.prices.push(sp);
      found.mean = found.prices.reduce((a, b) => a + b, 0) / found.prices.length;
    } else {
      clusters.push({ prices: [sp], mean: sp });
    }
  }

  const levels: SupportResistanceLevel[] = clusters.map((c, idx) => {
    const touches = c.prices.length;
    const type = c.mean > currentPrice ? 'RESISTANCE' : 'SUPPORT';
    const strength = touches >= 3 ? 'MAJOR' : touches === 2 ? 'MODERATE' : 'DEVELOPING';
    return {
      id: `dyn_sr_${instrument.symbol.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}_${idx}`,
      price: c.mean,
      type,
      strength,
      touchCount: touches,
      description:
        type === 'RESISTANCE'
          ? `Swing Supply Cluster (${touches} structural touches)`
          : `Swing Demand Cluster (${touches} structural touches)`,
      distancePips: Math.abs(c.mean - currentPrice) * pipMult,
    };
  });

  // Append Classic Pivot Points from latest candle if not already within tolerance
  const latest = candles[candles.length - 1];
  const pp = (latest.high + latest.low + latest.close) / 3;
  const r1 = 2 * pp - latest.low;
  const s1 = 2 * pp - latest.high;

  const pivots: Array<{ id: string; price: number; desc: string }> = [
    { id: 'pivot_pp', price: pp, desc: 'Classic Session Central Pivot (PP)' },
    { id: 'pivot_r1', price: r1, desc: 'Classic Pivot Resistance (R1)' },
    { id: 'pivot_s1', price: s1, desc: 'Classic Pivot Support (S1)' },
  ];

  for (const p of pivots) {
    const nearExisting = levels.some((lvl) => Math.abs(lvl.price - p.price) <= tolerance);
    if (!nearExisting && p.price > 0) {
      levels.push({
        id: `${instrument.symbol.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}_${p.id}`,
        price: p.price,
        type: p.price > currentPrice ? 'RESISTANCE' : 'SUPPORT',
        strength: 'MODERATE',
        touchCount: 2,
        description: p.desc,
        distancePips: Math.abs(p.price - currentPrice) * pipMult,
      });
    }
  }

  return levels
    .sort((a, b) => Math.abs(a.price - currentPrice) - Math.abs(b.price - currentPrice))
    .slice(0, 6);
}

// 4.5 Price Action & Smart Money Pattern Detection
export function detectPriceActionPatterns(
  candles: CandleStick[],
  timeframe: TimeframeCode
): PriceActionPattern[] {
  if (candles.length < 4) return [];

  const start = Math.max(2, candles.length - 15);
  const found: PriceActionPattern[] = [];

  for (let i = start; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const range = curr.high - curr.low;
    const body = Math.abs(curr.close - curr.open);
    const upperWick = curr.high - Math.max(curr.open, curr.close);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;

    // Bullish Pin Bar
    if (range > 0 && lowerWick >= 2 * Math.max(body, 0.1 * range) && upperWick <= 0.3 * range) {
      found.push({
        id: `pat_pin_bull_${i}`,
        name: 'Bullish Pin Bar',
        type: 'PIN_BAR_BULLISH',
        bias: 'BULLISH',
        candleIndex: i,
        priceLevel: curr.low,
        timeframe,
        description: 'Long lower liquidity sweep wick rejecting downside prices with buyers reclaiming the close.',
        timestamp: curr.timestamp,
      });
    }

    // Bearish Pin Bar
    if (range > 0 && upperWick >= 2 * Math.max(body, 0.1 * range) && lowerWick <= 0.3 * range) {
      found.push({
        id: `pat_pin_bear_${i}`,
        name: 'Bearish Pin Bar',
        type: 'PIN_BAR_BEARISH',
        bias: 'BEARISH',
        candleIndex: i,
        priceLevel: curr.high,
        timeframe,
        description: 'Upper supply rejection wick absorbing buy stops before closing weak near bar lows.',
        timestamp: curr.timestamp,
      });
    }

    // Bullish Engulfing
    if (
      prev.close < prev.open &&
      curr.close > curr.open &&
      curr.close > prev.open &&
      curr.open < prev.close
    ) {
      found.push({
        id: `pat_eng_bull_${i}`,
        name: 'Bullish Engulfing',
        type: 'ENGULFING_BULLISH',
        bias: 'BULLISH',
        candleIndex: i,
        priceLevel: curr.close,
        timeframe,
        description: 'Full bullish body engulfed prior bearish candle, signaling institutional demand shift.',
        timestamp: curr.timestamp,
      });
    }

    // Bearish Engulfing
    if (
      prev.close > prev.open &&
      curr.close < curr.open &&
      curr.close < prev.open &&
      curr.open > prev.close
    ) {
      found.push({
        id: `pat_eng_bear_${i}`,
        name: 'Bearish Engulfing',
        type: 'ENGULFING_BEARISH',
        bias: 'BEARISH',
        candleIndex: i,
        priceLevel: curr.close,
        timeframe,
        description: 'Bearish expansion bar fully reversed prior bullish body, confirming supply dominance.',
        timestamp: curr.timestamp,
      });
    }

    // Fair Value Gaps (3-bar window: i-2, i-1, i)
    if (i >= 2) {
      const c0 = candles[i - 2];
      const c1 = candles[i - 1];
      const midRange = Math.max(c1.high - c1.low, 0);
      if (midRange > 0 && curr.low > c0.high && curr.low - c0.high > 0.25 * midRange) {
        found.push({
          id: `pat_fvg_bull_${i}`,
          name: 'Bullish Fair Value Gap (FVG)',
          type: 'FAIR_VALUE_GAP_BULLISH',
          bias: 'BULLISH',
          candleIndex: i,
          priceLevel: (curr.low + c0.high) / 2,
          timeframe,
          description: 'Upward institutional imbalance pocket leaving unmitigated buy-side liquidity below price.',
          timestamp: curr.timestamp,
        });
      }
      if (midRange > 0 && curr.high < c0.low && c0.low - curr.high > 0.25 * midRange) {
        found.push({
          id: `pat_fvg_bear_${i}`,
          name: 'Bearish Fair Value Gap (FVG)',
          type: 'FAIR_VALUE_GAP_BEARISH',
          bias: 'BEARISH',
          candleIndex: i,
          priceLevel: (c0.low + curr.high) / 2,
          timeframe,
          description: 'Downward displacement imbalance leaving unmitigated institutional supply overhead.',
          timestamp: curr.timestamp,
        });
      }
    }

    // Break of Structure (BOS) across [i-8..i-1]
    if (i >= 8) {
      let maxPrevHigh = -Infinity;
      let minPrevLow = Infinity;
      for (let j = i - 8; j <= i - 1; j++) {
        if (candles[j].high > maxPrevHigh) maxPrevHigh = candles[j].high;
        if (candles[j].low < minPrevLow) minPrevLow = candles[j].low;
      }
      if (curr.close > maxPrevHigh) {
        found.push({
          id: `pat_bos_bull_${i}`,
          name: 'Bullish Break of Structure (BOS)',
          type: 'BREAK_OF_STRUCTURE_BULLISH',
          bias: 'BULLISH',
          candleIndex: i,
          priceLevel: maxPrevHigh,
          timeframe,
          description: 'Candle body closed decisively above prior 8-bar structural swing high.',
          timestamp: curr.timestamp,
        });
      } else if (curr.close < minPrevLow) {
        found.push({
          id: `pat_bos_bear_${i}`,
          name: 'Bearish Break of Structure (BOS)',
          type: 'BREAK_OF_STRUCTURE_BEARISH',
          bias: 'BEARISH',
          candleIndex: i,
          priceLevel: minPrevLow,
          timeframe,
          description: 'Candle body closed decisively below prior 8-bar structural swing low.',
          timestamp: curr.timestamp,
        });
      }
    }
  }

  // Deduplicate by pattern name (keeping newest), reverse to newest-first, return top 5
  const byName = new Map<string, PriceActionPattern>();
  for (const pat of found) {
    byName.set(pat.name, pat);
  }
  return Array.from(byName.values())
    .sort((a, b) => b.candleIndex - a.candleIndex)
    .slice(0, 5);
}

// 4.7 Multi-Timeframe Heatmap & 7 Opportunity Signals
function getSignalMetadata(signal: OpportunitySignal, symbol: string, h4Pct: number, avgVol: number): {
  label: string;
  rationale: string;
} {
  switch (signal) {
    case 'STRONG_BULL_BREAKOUT':
      return {
        label: 'STRONG BULL BREAKOUT',
        rationale: `${symbol} shows 4+ bullish timeframes aligned with expanding H4 momentum (${h4Pct >= 0 ? '+' : ''}${h4Pct.toFixed(2)}%) and elevated ATR (${avgVol}/99).`,
      };
    case 'STRONG_BEAR_BREAKDOWN':
      return {
        label: 'STRONG BEAR BREAKDOWN',
        rationale: `${symbol} displays multi-timeframe selling alignment led by H4 breakdown (${h4Pct.toFixed(2)}%) under active volatility expansion.`,
      };
    case 'HIGH_VOL_OPPORTUNITY':
      return {
        label: 'HIGH VOL SETUP',
        rationale: `${symbol} ATR volatility score (${avgVol}/99) is elevated with directional H4 impulse — prime breakout or liquidity-sweep candidate.`,
      };
    case 'PULLBACK_ENTRY_SETUP':
      return {
        label: 'PULLBACK ENTRY',
        rationale: `${symbol} M15 intraday retracement diverges against dominant Daily trend, creating a classic institutional pullback window.`,
      };
    case 'BULLISH_MOMENTUM':
      return {
        label: 'BULLISH MOMENTUM',
        rationale: `${symbol} maintains constructive multi-timeframe upward flow across 3+ horizons; watch H1/M15 support retests.`,
      };
    case 'BEARISH_MOMENTUM':
      return {
        label: 'BEARISH MOMENTUM',
        rationale: `${symbol} faces sustained supply pressure across 3+ timeframes; monitor H1/M15 supply rejections for entries.`,
      };
    case 'MEAN_REVERSION_RANGE':
    default:
      return {
        label: 'RANGE / REVERSION',
        rationale: `${symbol} exhibits balanced two-way rotation across timeframes — prioritize S&R boundary fades over breakout chasing.`,
      };
  }
}

export function generateAssetHeatmap(
  instruments: Instrument[],
  seriesCache: Record<string, CachedSeries>
): AssetHeatmapRow[] {
  const rows: AssetHeatmapRow[] = instruments.map((inst) => {
    let hash = 0;
    for (let i = 0; i < inst.symbol.length; i++) {
      hash = (hash * 31 + inst.symbol.charCodeAt(i)) >>> 0;
    }

    const cells = {} as Record<TimeframeCode, HeatmapCell>;
    let bullCount = 0;
    let bearCount = 0;
    let totalVol = 0;

    const rangePct24 =
      inst.currentPrice > 0 ? ((inst.high24h - inst.low24h) / inst.currentPrice) * 100 : 0.4;

    TIMEFRAME_LIST.forEach((tf, tfIdx) => {
      const key = `${inst.symbol}_${TIMEFRAME_SPECS[tf].apiInterval}`;
      const cached = seriesCache[key];

      let pctChange: number;
      let volScore: number;
      let isLiveData = false;

      if (cached && cached.candles.length >= 4) {
        const candles = cached.candles;
        const lookback = Math.min(HEATMAP_LOOKBACK[tf], candles.length - 1);
        const lastClose = candles[candles.length - 1].close;
        const refClose = candles[candles.length - 1 - lookback].close;
        pctChange = refClose > 0 ? ((lastClose - refClose) / refClose) * 100 : 0;
        const atr14 = calculateRollingAtr(candles, 14).currentAtr;
        volScore = clamp(
          Math.round((atr14 / Math.max(lastClose, 1e-6)) * 100 * HEATMAP_VOL_SCALE[tf]),
          12,
          99
        );
        isLiveData = true;
      } else {
        // Reference relative momentum estimate when timeframe candles are unavailable
        const tfWeights = [0.12, 0.20, 0.34, 0.48, 0.64, 0.85, 1.0, 1.25];
        const harmonic = Math.sin((hash % 97) * 0.17 + (tfIdx + 1) * 1.15);
        const baseMove = inst.changePercent24h * (tfWeights[tfIdx] ?? 1.0);
        const microOsc = harmonic * Math.max(0.08, rangePct24 * 0.26) * (tf === 'D1' ? 0.15 : 0.75);
        pctChange = tf === 'D1' ? inst.changePercent24h : baseMove + microOsc;

        const baseVol = rangePct24 * HEATMAP_VOL_SCALE[tf] * (0.45 + 0.10 * tfIdx);
        volScore = clamp(
          Math.round(baseVol + Math.abs(pctChange) * 26 + ((hash + tfIdx * 13) % 14)),
          18,
          94
        );
      }

      if (pctChange > 0.03) bullCount += 1;
      else if (pctChange < -0.03) bearCount += 1;
      totalVol += volScore;

      const isHighVol = volScore >= 65 || Math.abs(pctChange) >= 0.65;
      const isOpportunityHighlight =
        (Math.abs(pctChange) >= 0.45 && volScore >= 56) ||
        ((tf === 'D1' || tf === 'H4') && Math.abs(pctChange) >= 0.35);

      cells[tf] = {
        timeframe: tf,
        pctChange,
        volScore,
        isHighVol,
        isOpportunityHighlight,
        isLiveData,
      };
    });

    const avgVolScore = Math.round(totalVol / TIMEFRAME_LIST.length);
    const weightedMomentum =
      0.08 * cells.M5.pctChange +
      0.12 * cells.M15.pctChange +
      0.14 * cells.M30.pctChange +
      0.20 * cells.H1.pctChange +
      0.22 * cells.H4.pctChange +
      0.24 * cells.D1.pctChange;

    const confluenceScore = clamp(
      Math.round(
        Math.max(bullCount, bearCount) * 14 + avgVolScore * 0.32 + Math.abs(weightedMomentum) * 18
      ),
      25,
      99
    );

    const h4 = cells.H4.pctChange;
    const d1 = cells.D1.pctChange;
    const m15 = cells.M15.pctChange;

    let signal: OpportunitySignal = 'MEAN_REVERSION_RANGE';
    if (bullCount >= 4 && h4 >= 0.35 && avgVolScore >= 58) {
      signal = 'STRONG_BULL_BREAKOUT';
    } else if (bearCount >= 4 && h4 <= -0.35 && avgVolScore >= 58) {
      signal = 'STRONG_BEAR_BREAKDOWN';
    } else if (avgVolScore >= 68 && Math.abs(h4) >= 0.25) {
      signal = 'HIGH_VOL_OPPORTUNITY';
    } else if ((d1 > 0.35 && m15 < -0.10) || (d1 < -0.35 && m15 > 0.10)) {
      signal = 'PULLBACK_ENTRY_SETUP';
    } else if (bullCount >= 3 && weightedMomentum > 0.15) {
      signal = 'BULLISH_MOMENTUM';
    } else if (bearCount >= 3 && weightedMomentum < -0.15) {
      signal = 'BEARISH_MOMENTUM';
    }

    const meta = getSignalMetadata(signal, inst.symbol, h4, avgVolScore);
    const volatilityRegimeLabel =
      avgVolScore >= 75
        ? 'EXTREME VOL'
        : avgVolScore >= 56
          ? 'EXPANDING'
          : avgVolScore <= 32
            ? 'COMPRESSED'
            : 'NORMAL ATR';

    return {
      instrument: inst,
      cells,
      weightedMomentum,
      avgVolScore,
      confluenceScore,
      signal,
      signalLabel: meta.label,
      edgeRationale: meta.rationale,
      volatilityRegimeLabel,
    };
  });

  return rows.sort((a, b) => b.confluenceScore - a.confluenceScore);
}

// Section 6.1 Exact 7-Step Heatmap Cell Tint Scale
export function getHeatmapCellBg(pctChange: number): string {
  if (pctChange >= 0.85) return 'rgba(0, 200, 83, 0.42)';
  if (pctChange >= 0.35) return 'rgba(0, 230, 118, 0.28)';
  if (pctChange >= 0.08) return 'rgba(0, 230, 118, 0.14)';
  if (pctChange <= -0.85) return 'rgba(213, 0, 0, 0.44)';
  if (pctChange <= -0.35) return 'rgba(255, 23, 68, 0.28)';
  if (pctChange <= -0.08) return 'rgba(255, 82, 82, 0.15)';
  return 'rgba(30, 41, 59, 0.85)';
}

import type { CandleStick, MarketProviderName } from '../../types/argon';
import type {
  IndicatorMetricSnapshot,
  IndicatorReadinessConfig,
  IndicatorReadinessSnapshot,
  IndicatorReadinessState,
  VolumeClassification,
  VolumeMetricSnapshot,
} from './types';

export interface PartitionedCandlesResult {
  readonly confirmedCandles: ReadonlyArray<CandleStick>;
  readonly unconfirmedCandles: ReadonlyArray<CandleStick>;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly providerValid: boolean;
}

/**
 * Strictly partitions candles by explicit completion status.
 * Candles with `isComplete === false`, `undefined`, or `null` are treated as UNCONFIRMED
 * and excluded from confirmed historical structure & indicator calculations.
 * Also verifies single-provider uniformity (never mixes candles across providers).
 */
export function partitionCandlesByCompletion(
  candles: ReadonlyArray<CandleStick>,
  fallbackProvider?: MarketProviderName
): PartitionedCandlesResult {
  if (!candles || candles.length === 0) {
    return {
      confirmedCandles: [],
      unconfirmedCandles: [],
      provider: fallbackProvider ?? 'UNKNOWN',
      providerValid: true,
    };
  }

  const providers = new Set<MarketProviderName>();
  const confirmed: CandleStick[] = [];
  const unconfirmed: CandleStick[] = [];

  for (const c of candles) {
    if (c.provider) {
      providers.add(c.provider);
    }
    if (c.isComplete === true) {
      confirmed.push(c);
    } else {
      unconfirmed.push(c);
    }
  }

  if (providers.size > 1) {
    return {
      confirmedCandles: [],
      unconfirmedCandles: [...candles],
      provider: 'MIXED_REJECTED',
      providerValid: false,
    };
  }

  const resolvedProvider: MarketProviderName | 'UNKNOWN' =
    providers.size === 1
      ? Array.from(providers)[0]
      : fallbackProvider ?? 'UNKNOWN';

  return {
    confirmedCandles: confirmed,
    unconfirmedCandles: unconfirmed,
    provider: resolvedProvider,
    providerValid: true,
  };
}

export const DEFAULT_INDICATOR_READINESS_CONFIG: IndicatorReadinessConfig = Object.freeze({
  maxSeedWeight: 0.05, // 5% remaining initial-seed influence (~50 bars EMA20, ~125 EMA50, ~56 ATR14)
});

export interface SeedConvergenceResult {
  readonly readiness: IndicatorReadinessState;
  readonly fullWarmupBars: number;
  readonly remainingSeedWeight: number | null;
  readonly maxSeedWeightThreshold: number;
  readonly convergenceCriterion: string;
}

/**
 * Computes mathematically grounded indicator readiness based on remaining initial-seed
 * influence `(1 - alpha)^k <= maxSeedWeight`, where `k = closedBarsUsed - minSeedBars`.
 * Never marks an indicator READY simply because `minSeedBars` has been reached.
 */
export function computeSeedDecayConvergence(
  closedBarsUsed: number,
  minSeedBars: number,
  alpha: number,
  maxSeedWeight = DEFAULT_INDICATOR_READINESS_CONFIG.maxSeedWeight
): SeedConvergenceResult {
  const safeThreshold = Math.min(0.5, Math.max(0.001, maxSeedWeight));
  const safeAlpha = Math.min(0.99, Math.max(1e-6, alpha));
  const postSeedBarsNeeded = Math.max(
    1,
    Math.ceil(Math.log(safeThreshold) / Math.log(1 - safeAlpha))
  );
  const fullWarmupBars = minSeedBars + postSeedBarsNeeded;
  const pctLabel = `${(safeThreshold * 100).toFixed(safeThreshold * 100 < 1 ? 1 : 0)}%`;
  const convergenceCriterion = `Initial seed weight (1 - α)^k <= ${pctLabel} (requires >= ${fullWarmupBars} closed bars)`;

  if (closedBarsUsed < minSeedBars) {
    return {
      readiness: 'INSUFFICIENT_HISTORY',
      fullWarmupBars,
      remainingSeedWeight: null,
      maxSeedWeightThreshold: safeThreshold,
      convergenceCriterion,
    };
  }

  const k = closedBarsUsed - minSeedBars;
  const remainingSeedWeight = Number(Math.pow(1 - safeAlpha, k).toFixed(6));
  const readiness: IndicatorReadinessState =
    remainingSeedWeight <= safeThreshold ? 'READY' : 'WARMING_UP';

  return {
    readiness,
    fullWarmupBars,
    remainingSeedWeight,
    maxSeedWeightThreshold: safeThreshold,
    convergenceCriterion,
  };
}

export function getIndicatorReadiness(
  closedBarsUsed: number,
  minSeedBars: number,
  fullWarmupBars: number
): IndicatorReadinessState {
  if (closedBarsUsed < minSeedBars) return 'INSUFFICIENT_HISTORY';
  if (closedBarsUsed < fullWarmupBars) return 'WARMING_UP';
  return 'READY';
}

/**
 * Causal SMA-seeded Exponential Moving Average.
 * Indices [0 .. period - 2] are strictly null (no artificial pre-seed distortion).
 * Index [period - 1] is exact SMA(closes[0 .. period - 1]).
 * Indices >= period apply alpha = 2 / (period + 1).
 * Readiness requires remaining SMA-seed influence `(1 - alpha)^k <= maxSeedWeight` (default 5%).
 */
export function calculateSmaSeededEmaSeries(
  closes: ReadonlyArray<number>,
  period: number,
  config?: Partial<IndicatorReadinessConfig>
): {
  readonly series: ReadonlyArray<number | null>;
  readonly latest: number | null;
  readonly readiness: IndicatorReadinessState;
  readonly minSeedBars: number;
  readonly fullWarmupBars: number;
  readonly remainingSeedWeight: number | null;
  readonly maxSeedWeightThreshold: number;
  readonly convergenceCriterion: string;
} {
  const minSeedBars = Math.max(1, Math.floor(period));
  const kAlpha = 2 / (minSeedBars + 1);
  const maxSeedWeight = config?.maxSeedWeight ?? DEFAULT_INDICATOR_READINESS_CONFIG.maxSeedWeight;
  const n = closes.length;
  const conv = computeSeedDecayConvergence(n, minSeedBars, kAlpha, maxSeedWeight);

  if (n === 0) {
    return {
      series: [],
      latest: null,
      minSeedBars,
      ...conv,
    };
  }

  const series: Array<number | null> = new Array<number | null>(n).fill(null);
  if (n < minSeedBars) {
    return {
      series,
      latest: null,
      minSeedBars,
      ...conv,
    };
  }

  let seedSum = 0;
  for (let i = 0; i < minSeedBars; i++) {
    seedSum += closes[i];
  }
  let ema = seedSum / minSeedBars;
  series[minSeedBars - 1] = ema;

  for (let i = minSeedBars; i < n; i++) {
    ema = (closes[i] - ema) * kAlpha + ema;
    series[i] = ema;
  }

  return {
    series,
    latest: series[n - 1],
    minSeedBars,
    ...conv,
  };
}

/**
 * Causal Wilder's ATR(period) aligned 1-to-1 with `candles` indices.
 * - True Range at index 0 uses `high - low` (or `previousClose` if explicitly present).
 * - True Range at index i >= 1 uses max(H-L, |H-prevC|, |L-prevC|).
 * - Requires `period + 1` closed bars (15 bars for ATR 14) so TR[1..period] all have guaranteed previous-close references.
 * - Seeded at index `period` with SMA(TR[1..period]).
 * - Wilder smoothing for i > period: alpha = 1 / period.
 * - Readiness requires remaining initial-seed influence `(1 - 1/period)^k <= maxSeedWeight` (default 5%).
 */
export function calculateWilderAtrSeries(
  candles: ReadonlyArray<CandleStick>,
  period = 14,
  config?: Partial<IndicatorReadinessConfig>
): {
  readonly trueRanges: ReadonlyArray<number>;
  readonly atrSeries: ReadonlyArray<number | null>;
  readonly latest: number | null;
  readonly readiness: IndicatorReadinessState;
  readonly minSeedBars: number;
  readonly fullWarmupBars: number;
  readonly remainingSeedWeight: number | null;
  readonly maxSeedWeightThreshold: number;
  readonly convergenceCriterion: string;
} {
  const safePeriod = Math.max(1, Math.floor(period));
  const minSeedBars = safePeriod + 1; // 15 closed bars for ATR 14 (guaranteed previousClose for all 14 TRs)
  const wilderAlpha = 1 / safePeriod;
  const maxSeedWeight = config?.maxSeedWeight ?? DEFAULT_INDICATOR_READINESS_CONFIG.maxSeedWeight;
  const n = candles.length;
  const conv = computeSeedDecayConvergence(n, minSeedBars, wilderAlpha, maxSeedWeight);

  if (n === 0) {
    return {
      trueRanges: [],
      atrSeries: [],
      latest: null,
      minSeedBars,
      ...conv,
    };
  }

  const trueRanges: number[] = new Array<number>(n);
  const c0 = candles[0];
  if (typeof c0.previousClose === 'number' && Number.isFinite(c0.previousClose) && c0.previousClose > 0) {
    trueRanges[0] = Math.max(
      0,
      c0.high - c0.low,
      Math.abs(c0.high - c0.previousClose),
      Math.abs(c0.low - c0.previousClose)
    );
  } else {
    trueRanges[0] = Math.max(0, c0.high - c0.low);
  }

  for (let i = 1; i < n; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    trueRanges[i] = Math.max(
      0,
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
  }

  const atrSeries: Array<number | null> = new Array<number | null>(n).fill(null);
  if (n < minSeedBars) {
    return {
      trueRanges,
      atrSeries,
      latest: null,
      minSeedBars,
      ...conv,
    };
  }

  // Seed Wilder ATR at index `safePeriod` using TR[1 .. safePeriod] (exact `safePeriod` true ranges with prevClose)
  let seedSum = 0;
  for (let i = 1; i <= safePeriod; i++) {
    seedSum += trueRanges[i];
  }
  let atr = seedSum / safePeriod;
  atrSeries[safePeriod] = atr;

  for (let i = safePeriod + 1; i < n; i++) {
    atr = (atr * (safePeriod - 1) + trueRanges[i]) / safePeriod;
    atrSeries[i] = atr;
  }

  return {
    trueRanges,
    atrSeries,
    latest: atrSeries[n - 1],
    minSeedBars,
    ...conv,
  };
}

/**
 * Classifies volume honestly into EXCHANGE_VOLUME, TICK_VOLUME, or UNAVAILABLE.
 * Never interprets missing/zero OTC spot gold volume as zero market participation.
 */
export function classifyVolumeSource(
  confirmedCandles: ReadonlyArray<CandleStick>,
  hasReliableVolumeHint?: boolean,
  instrumentType?: string
): VolumeMetricSnapshot {
  if (!Array.isArray(confirmedCandles) || confirmedCandles.length === 0) {
    return {
      classification: 'UNAVAILABLE',
      latestClosedVolume: null,
      averageSixBarVolume: null,
      note: 'No confirmed candles available to evaluate volume.',
    };
  }

  const positiveBars = confirmedCandles.filter(
    (c) => typeof c.volume === 'number' && Number.isFinite(c.volume) && c.volume > 0
  );

  if (positiveBars.length === 0 || hasReliableVolumeHint === false) {
    return {
      classification: 'UNAVAILABLE',
      latestClosedVolume: null,
      averageSixBarVolume: null,
      note: 'Volume unavailable from provider (OTC spot/FX feed). Not interpreted as zero trading participation.',
    };
  }

  const typeStr = (instrumentType ?? '').toLowerCase();
  const isExchangeTraded =
    /stock|equity|etf|common|future|index|crypto/i.test(typeStr);
  const classification: VolumeClassification = isExchangeTraded
    ? 'EXCHANGE_VOLUME'
    : 'TICK_VOLUME';

  const latestClosedVolume = confirmedCandles[confirmedCandles.length - 1].volume;
  const recent6 = confirmedCandles.slice(-6);
  const averageSixBarVolume =
    recent6.length > 0
      ? recent6.reduce((sum, c) => sum + Math.max(0, c.volume), 0) / recent6.length
      : null;

  return {
    classification,
    latestClosedVolume,
    averageSixBarVolume,
    note:
      classification === 'EXCHANGE_VOLUME'
        ? 'Provider-reported exchange volume verified across confirmed bars.'
        : 'Provider-reported tick/activity volume present across confirmed bars (non-centralized venue).',
  };
}

export function computeIndicatorReadinessSnapshot(params: {
  confirmedCandles: ReadonlyArray<CandleStick>;
  unconfirmedCandleCount: number;
  hasReliableVolumeHint?: boolean;
  instrumentType?: string;
  readinessConfig?: Partial<IndicatorReadinessConfig>;
}): IndicatorReadinessSnapshot {
  const {
    confirmedCandles,
    unconfirmedCandleCount,
    hasReliableVolumeHint,
    instrumentType,
    readinessConfig,
  } = params;
  const closes = confirmedCandles.map((c) => c.close);

  const ema20Res = calculateSmaSeededEmaSeries(closes, 20, readinessConfig);
  const ema50Res = calculateSmaSeededEmaSeries(closes, 50, readinessConfig);
  const atr14Res = calculateWilderAtrSeries(confirmedCandles, 14, readinessConfig);
  const volume = classifyVolumeSource(confirmedCandles, hasReliableVolumeHint, instrumentType);

  const ema20: IndicatorMetricSnapshot = {
    value: ema20Res.latest,
    readiness: ema20Res.readiness,
    closedBarsUsed: confirmedCandles.length,
    minSeedBars: ema20Res.minSeedBars,
    fullWarmupBars: ema20Res.fullWarmupBars,
    remainingSeedWeight: ema20Res.remainingSeedWeight,
    maxSeedWeightThreshold: ema20Res.maxSeedWeightThreshold,
    convergenceCriterion: ema20Res.convergenceCriterion,
    method: 'SMA-seeded EMA (α=2/21)',
  };

  const ema50: IndicatorMetricSnapshot = {
    value: ema50Res.latest,
    readiness: ema50Res.readiness,
    closedBarsUsed: confirmedCandles.length,
    minSeedBars: ema50Res.minSeedBars,
    fullWarmupBars: ema50Res.fullWarmupBars,
    remainingSeedWeight: ema50Res.remainingSeedWeight,
    maxSeedWeightThreshold: ema50Res.maxSeedWeightThreshold,
    convergenceCriterion: ema50Res.convergenceCriterion,
    method: 'SMA-seeded EMA (α=2/51)',
  };

  const atr14: IndicatorMetricSnapshot = {
    value: atr14Res.latest,
    readiness: atr14Res.readiness,
    closedBarsUsed: confirmedCandles.length,
    minSeedBars: atr14Res.minSeedBars,
    fullWarmupBars: atr14Res.fullWarmupBars,
    remainingSeedWeight: atr14Res.remainingSeedWeight,
    maxSeedWeightThreshold: atr14Res.maxSeedWeightThreshold,
    convergenceCriterion: atr14Res.convergenceCriterion,
    method: 'Wilder RMA(14, α=1/14)',
  };

  return {
    ema20,
    ema50,
    atr14,
    volume,
    confirmedCandleCount: confirmedCandles.length,
    unconfirmedCandleCount,
  };
}

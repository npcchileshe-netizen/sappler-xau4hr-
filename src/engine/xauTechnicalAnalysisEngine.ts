import type {
  AnnotatedSRZone,
  BreakoutChecklistItem,
  CandleStick,
  ConfluenceConditionItem,
  ContextualCandleConfirmation,
  EconomicNews,
  FinalArgonTradeOutlook,
  FinalDecisionType,
  FinalSetupStatus,
  Instrument,
  MarketBias,
  MarketConnectionState,
  MonitoredAnalyticalEntryZone,
  RiskSettings,
  SetupStrength,
  StructuredTradeIdea,
  SupportResistanceLevel,
  TimeframeBias,
  TimeframeCode,
  TradeRecord,
  XauTechnicalAnalysisReport,
  ZoneInteractionState,
} from '../types/argon';
import { TIMEFRAME_SPECS } from '../types/argon';
import { calculateRollingAtr, detectSupportResistance } from './argonAnalysisEngine';
import { calculateEMA, formatRawPrice, getGeneralPipMultiplier } from './calculations';
import { analyzeAmd } from './intelligence/amdEngine';
import { analyzeLiquidity } from './intelligence/liquidityEngine';
import { analyzeMarketStructure } from './intelligence/marketStructureEngine';
import { analyzeMultiTimeframe } from './intelligence/multiTimeframeEngine';
import {
  buildShadowComparisonReport,
  computeNewsDataVersion,
} from './intelligence/shadowComparator';
import {
  analyzeSupportResistance,
  computeManualLevelsVersion,
} from './intelligence/supportResistanceEngine';
import { evaluateTradeSetup } from './intelligence/tradeSetupEngine';
import { buildPart6TradingScenarios } from './intelligence/tradingScenariosEngine';
import { formatStrategyRulesParameterList } from './strategyLab/strategyManager';
import {
  ANALYTICAL_PARAMETER_VERSION,
  type ActiveStrategyRuntimeInfo,
  type AnalysisContextMeta,
  type BrokerSpecificationProfile,
  type ExternalPendingOrder,
  type IntelligenceEngineMode,
  type ManualSRLevel,
  type ModuleProvenance,
  type OpportunityDetectionMode,
  type Phase3IntelligenceSnapshot,
  type PrimaryIndicatorsReadinessReport,
  type UnifiedSRHierarchy,
  type UnifiedSRTierLevel,
} from './intelligence/types';
import { buildMultiTimeframeMarketMechanics } from './intelligence/marketMechanicsEngine';
import { buildIntelligentOrderGeneratorReport } from './intelligence/orderGeneratorEngine';
import {
  buildMarketSnapshot,
  type MarketSnapshotReport,
} from './marketSnapshot';

function lastFinite(values: number[], fallback: number): number {
  for (let i = values.length - 1; i >= 0; i--) {
    if (Number.isFinite(values[i])) return values[i];
  }
  return fallback;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

interface MultiCandleStructureResult {
  direction: MarketBias;
  regime: 'TRENDING' | 'CONSOLIDATING' | 'REVERSING';
  label: string;
  reasoning: string;
  hasHH: boolean;
  hasHL: boolean;
  hasLH: boolean;
  hasLL: boolean;
}

function evaluateMultiCandleStructure(
  candles: CandleStick[],
  price: number,
  atrPrimary: number,
  ema20Primary: number,
  ema50Primary: number,
  sourceTimeframe: TimeframeCode
): MultiCandleStructureResult {
  const window = candles.slice(-40);
  const swingHighs: number[] = [];
  const swingLows: number[] = [];

  for (let i = 2; i <= window.length - 3; i++) {
    const h = window[i].high;
    const l = window[i].low;
    if (
      h >= window[i - 2].high &&
      h >= window[i - 1].high &&
      h >= window[i + 1].high &&
      h >= window[i + 2].high
    ) {
      swingHighs.push(h);
    }
    if (
      l <= window[i - 2].low &&
      l <= window[i - 1].low &&
      l <= window[i + 1].low &&
      l <= window[i + 2].low
    ) {
      swingLows.push(l);
    }
  }

  const lastSwingHigh = swingHighs[swingHighs.length - 1] ?? price + atrPrimary;
  const prevSwingHigh = swingHighs[swingHighs.length - 2] ?? lastSwingHigh;
  const lastSwingLow = swingLows[swingLows.length - 1] ?? price - atrPrimary;
  const prevSwingLow = swingLows[swingLows.length - 2] ?? lastSwingLow;

  const hasHH = lastSwingHigh > prevSwingHigh + 0.12 * atrPrimary;
  const hasHL = lastSwingLow > prevSwingLow + 0.12 * atrPrimary;
  const hasLH = lastSwingHigh < prevSwingHigh - 0.12 * atrPrimary;
  const hasLL = lastSwingLow < prevSwingLow - 0.12 * atrPrimary;

  if (hasHH && hasHL && price >= ema50Primary) {
    return {
      direction: 'BULLISH',
      regime: 'TRENDING',
      label: `${sourceTimeframe} HH + HL Bullish Trend`,
      reasoning:
        `${sourceTimeframe} swings print consecutive Higher Highs and Higher Lows above ${sourceTimeframe} EMA 50, confirming sustained institutional bid control.`,
      hasHH,
      hasHL,
      hasLH,
      hasLL,
    };
  }
  if (hasLH && hasLL && price <= ema50Primary) {
    return {
      direction: 'BEARISH',
      regime: 'TRENDING',
      label: `${sourceTimeframe} LH + LL Bearish Trend`,
      reasoning:
        `${sourceTimeframe} swings print Lower Highs and Lower Lows below ${sourceTimeframe} EMA 50, validating institutional distribution and sell-side structure.`,
      hasHH,
      hasHL,
      hasLH,
      hasLL,
    };
  }
  if (hasHL && price > ema20Primary && ema20Primary >= ema50Primary) {
    return {
      direction: 'BULLISH',
      regime: 'TRENDING',
      label: `${sourceTimeframe} Ascending Support Structure`,
      reasoning:
        `${sourceTimeframe} Higher Low demand defense paired with positive EMA 20/50 alignment signals constructive upward pressure.`,
      hasHH,
      hasHL,
      hasLH,
      hasLL,
    };
  }
  if (hasLH && price < ema20Primary && ema20Primary <= ema50Primary) {
    return {
      direction: 'BEARISH',
      regime: 'TRENDING',
      label: `${sourceTimeframe} Descending Supply Structure`,
      reasoning:
        `${sourceTimeframe} Lower High supply caps below bearish EMA 20/50 alignment keep downside pressure active.`,
      hasHH,
      hasHL,
      hasLH,
      hasLL,
    };
  }
  if ((hasLL && price > ema20Primary) || (hasHH && price < ema20Primary)) {
    return {
      direction: price > ema20Primary ? 'BULLISH' : 'BEARISH',
      regime: 'REVERSING',
      label: hasLL
        ? `${sourceTimeframe} Bullish Structural Reversal Attempt`
        : `${sourceTimeframe} Bearish Structural Reversal Attempt`,
      reasoning:
        `Price has crossed the ${sourceTimeframe} EMA 20 pivot against the prior extreme swing — watch for retest confirmation before committing.`,
      hasHH,
      hasHL,
      hasLH,
      hasLL,
    };
  }

  return {
    direction: 'NEUTRAL',
    regime: 'CONSOLIDATING',
    label: `${sourceTimeframe} Sideways Consolidation`,
    reasoning:
      `${sourceTimeframe} swing highs and lows remain overlapping within range boundaries; wait for confirmed structural displacement or boundary rejection.`,
    hasHH,
    hasHL,
    hasLH,
    hasLL,
  };
}

function evaluateZoneInteraction(
  level: number,
  type: 'SUPPORT' | 'RESISTANCE',
  candles: CandleStick[],
  price: number,
  thresh: number
): ZoneInteractionState {
  const latest = candles[candles.length - 1];
  if (latest) {
    const range = Math.max(latest.high - latest.low, 1e-6);
    const body = Math.abs(latest.close - latest.open);
    const bodyExpansion = body >= 0.45 * range;

    if (type === 'RESISTANCE') {
      const pierced = latest.high > level;
      const closedBeyond = latest.close > level;
      if (pierced && !closedBeyond) return 'FALSE_BREAK_WICK';
      if (closedBeyond && bodyExpansion) return 'BREAKING_CONFIRMED';
      if (latest.high >= level - 0.25 * thresh && latest.close < level - 0.1 * thresh) {
        return 'REJECTING';
      }
    } else {
      const pierced = latest.low < level;
      const closedBeyond = latest.close < level;
      if (pierced && !closedBeyond) return 'FALSE_BREAK_WICK';
      if (closedBeyond && bodyExpansion) return 'BREAKING_CONFIRMED';
      if (latest.low <= level + 0.25 * thresh && latest.close > level + 0.1 * thresh) {
        return 'REJECTING';
      }
    }
  }

  const dist = Math.abs(price - level);
  if (dist <= 0.35 * thresh) return 'TESTING';
  if (dist <= 1.1 * thresh) return 'APPROACHING';
  return 'HOLDING_STRUCTURE';
}

function scanContextualCandleConfirmations(
  candles: CandleStick[],
  timeframe: TimeframeCode,
  tol: number,
  keyLevels: Array<{ label: string; price: number }>
): ContextualCandleConfirmation[] {
  if (candles.length < 2) return [];
  const results: ContextualCandleConfirmation[] = [];
  const start = Math.max(1, candles.length - 8);

  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const range = c.high - c.low;
    if (range <= 0) continue;
    const body = Math.abs(c.close - c.open);
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;

    const nearestZone = keyLevels.reduce<{ label: string; dist: number } | null>((best, lvl) => {
      const d = Math.min(Math.abs(c.low - lvl.price), Math.abs(c.high - lvl.price), Math.abs(c.close - lvl.price));
      if (d <= tol && (!best || d < best.dist)) {
        return { label: lvl.label, dist: d };
      }
      return best;
    }, null);

    const zoneText = nearestZone
      ? `Formed at ${nearestZone.label}`
      : `Mid-structure ${timeframe} signal`;

    if (p.close < p.open && c.close > c.open && c.close > p.open && c.open <= p.close) {
      results.push({
        patternName: 'Bullish Engulfing',
        timeframe,
        bias: 'BULLISH',
        price: c.close,
        zoneRelevance: zoneText,
      });
    } else if (p.close > p.open && c.close < c.open && c.close < p.open && c.open >= p.close) {
      results.push({
        patternName: 'Bearish Engulfing',
        timeframe,
        bias: 'BEARISH',
        price: c.close,
        zoneRelevance: zoneText,
      });
    } else if (lowerWick >= Math.max(2 * body, 0.55 * range) && upperWick <= 0.25 * range) {
      results.push({
        patternName: 'Hammer / Bullish Pin Bar',
        timeframe,
        bias: 'BULLISH',
        price: c.low,
        zoneRelevance: zoneText,
      });
    } else if (upperWick >= Math.max(2 * body, 0.55 * range) && lowerWick <= 0.25 * range) {
      results.push({
        patternName: 'Shooting Star / Bearish Pin',
        timeframe,
        bias: 'BEARISH',
        price: c.high,
        zoneRelevance: zoneText,
      });
    } else if (body >= 0.75 * range && range >= 0.45 * tol) {
      results.push({
        patternName: c.close > c.open ? 'Bullish Marubozu Impulse' : 'Bearish Marubozu Impulse',
        timeframe,
        bias: c.close > c.open ? 'BULLISH' : 'BEARISH',
        price: c.close,
        zoneRelevance: zoneText,
      });
    } else if (c.high <= p.high && c.low >= p.low) {
      results.push({
        patternName: 'Inside Bar Compression',
        timeframe,
        bias: 'NEUTRAL',
        price: c.close,
        zoneRelevance: zoneText,
      });
    } else if (body <= 0.12 * range) {
      results.push({
        patternName: 'Indecision Doji',
        timeframe,
        bias: 'NEUTRAL',
        price: c.close,
        zoneRelevance: zoneText,
      });
    }
  }

  return results.slice(-4).reverse();
}

export interface XauAnalysisInput {
  instrument: Instrument;
  connectionState: MarketConnectionState;
  primaryCandles?: CandleStick[];
  h4Candles: CandleStick[];
  h1Candles: CandleStick[];
  m30Candles?: CandleStick[];
  m15Candles: CandleStick[];
  m5Candles?: CandleStick[];
  d1Candles?: CandleStick[];
  w1Candles?: CandleStick[];
  primaryTimeframe?: TimeframeCode;
  activeTimeframe?: TimeframeCode;
  primarySourceProvider?: 'MetalflowAPI' | 'Twelve Data';
  predefinedSR: SupportResistanceLevel[];
  manualSRLevels?: ManualSRLevel[];
  news: EconomicNews[];
  riskSettings?: RiskSettings;
  brokerSpec?: BrokerSpecificationProfile | null;
  openTrades?: ReadonlyArray<
    Pick<TradeRecord, 'symbol' | 'entryPrice' | 'stopLoss' | 'lotSize' | 'status'>
  >;
  analysisContext?: AnalysisContextMeta;
  engineMode?: IntelligenceEngineMode;
  marketSnapshot?: MarketSnapshotReport;
  activeStrategy?: import('./strategyLab/types').ActiveStrategyDeploymentRecord | null;
  opportunityMode?: OpportunityDetectionMode;
  externalPendingOrders?: ReadonlyArray<ExternalPendingOrder>;
  previewStrategy?: import('./strategyLab/types').StrategyVersion | null;
}

export function runXauTechnicalAnalysis(input: XauAnalysisInput): XauTechnicalAnalysisReport {
  const {
    instrument,
    connectionState,
    primaryTimeframe = 'D1',
    primarySourceProvider = 'Twelve Data',
    engineMode = 'SHADOW',
  } = input;
  const rawH4Input = Array.isArray(input.h4Candles) ? input.h4Candles : [];
  const h1Candles = Array.isArray(input.h1Candles) ? input.h1Candles : [];
  const m30Candles = Array.isArray(input.m30Candles) ? input.m30Candles : [];
  const m15Candles = Array.isArray(input.m15Candles) ? input.m15Candles : [];
  const m5Candles = Array.isArray(input.m5Candles) ? input.m5Candles : [];
  const d1Candles = Array.isArray(input.d1Candles) ? input.d1Candles : [];
  const w1Candles = Array.isArray(input.w1Candles) ? input.w1Candles : [];

  const hasExplicitPrimaryCandles = Array.isArray(input.primaryCandles);
  const trueH4Candles = hasExplicitPrimaryCandles
    ? rawH4Input
    : primaryTimeframe === 'H4'
      ? rawH4Input
      : [];
  const primaryCandles = hasExplicitPrimaryCandles
    ? (input.primaryCandles as CandleStick[])
    : primaryTimeframe === 'D1' && rawH4Input.length === 0 && d1Candles.length > 0
      ? d1Candles
      : primaryTimeframe === 'H1' && h1Candles.length > 0
        ? h1Candles
        : primaryTimeframe === 'M30' && m30Candles.length > 0
          ? m30Candles
          : primaryTimeframe === 'M15' && m15Candles.length > 0
            ? m15Candles
            : primaryTimeframe === 'M5' && m5Candles.length > 0
              ? m5Candles
              : primaryTimeframe === 'W1' && w1Candles.length > 0
                ? w1Candles
                : rawH4Input;

  const predefinedSR = Array.isArray(input.predefinedSR) ? input.predefinedSR : [];
  const news = Array.isArray(input.news) ? input.news : [];
  const dp = instrument.decimalPlaces;
  const pipMult = getGeneralPipMultiplier(dp);
  const price =
    input.marketSnapshot?.price.price ??
    (primaryCandles.length > 0 ? primaryCandles[primaryCandles.length - 1].close : instrument.currentPrice);
  const hasRealVolume = primaryCandles.some((c) => c.volume > 0);
  const hasTrueH4 = trueH4Candles.length >= 15 || (primaryTimeframe === 'H4' && primaryCandles.length >= 15);
  const hasTrueH1 = h1Candles.length >= 10 || (primaryTimeframe === 'H1' && primaryCandles.length >= 10);
  const hasTrueM30 = m30Candles.length >= 10 || (primaryTimeframe === 'M30' && primaryCandles.length >= 10);
  const hasTrueM15 = m15Candles.length >= 10 || (primaryTimeframe === 'M15' && primaryCandles.length >= 10);
  const hasTrueM5 = m5Candles.length >= 10 || (primaryTimeframe === 'M5' && primaryCandles.length >= 10);
  const isIntradayPrimary =
    primaryTimeframe === 'H4' ||
    primaryTimeframe === 'H1' ||
    primaryTimeframe === 'M30' ||
    primaryTimeframe === 'M15' ||
    primaryTimeframe === 'M5' ||
    primaryTimeframe === 'M1';

  // Data Reliability & Floor ATRs
  const isDataReliable =
    primaryCandles.length >= 15 &&
    connectionState.status !== 'ERROR' &&
    connectionState.status !== 'MISSING_KEY' &&
    connectionState.status !== 'UNSUPPORTED_SYMBOL';

  const granularityLabel = isIntradayPrimary
    ? `Intraday ${primaryTimeframe} OHLC (${primarySourceProvider})`
    : primaryTimeframe === 'W1'
      ? `Weekly W1 OHLC (${primarySourceProvider})`
      : connectionState.dataGranularity === 'DAILY_OHLC'
        ? 'Daily OHLC'
        : connectionState.dataGranularity === 'DAILY_CLOSE_ONLY'
          ? 'Daily Close + Live 24H OHLC'
          : 'Daily OHLC';

  const loadedIntradayLabels = [
    hasTrueH4 ? 'H4' : null,
    hasTrueH1 ? 'H1' : null,
    hasTrueM30 ? 'M30' : null,
    hasTrueM15 ? 'M15' : null,
    hasTrueM5 ? 'M5' : null,
  ].filter(Boolean);

  const dataReliabilityNote = isDataReliable
    ? `Live ${primarySourceProvider} ${primaryTimeframe} structural telemetry verified (${primaryCandles.length} ${primaryTimeframe} bars, ${granularityLabel}).${loadedIntradayLabels.length > 0 ? ` Active intraday horizons: ${loadedIntradayLabels.join(', ')}.` : ' No intraday horizons loaded yet; anchored strictly on verified Daily/Weekly bars.'} Manual decision support only.`
    : connectionState.status === 'MISSING_KEY'
      ? 'Market data API key missing or rejected on server proxy. Analysis operating in conservative standby mode (WAIT enforced).'
      : connectionState.status === 'UNSUPPORTED_SYMBOL'
        ? `${instrument.symbol} has no active candle feed from connected providers. Standby mode active.`
        : primaryCandles.length < 15
          ? `Insufficient ${primaryTimeframe} candle depth (${primaryCandles.length}/15 required). Awaiting real provider bars before validating trade setups.`
          : `Active feed status (${primarySourceProvider}): ${connectionState.status}. Using defensive structural checks; manual confirmation required.`;

  const rawAtrH4 = calculateRollingAtr(primaryCandles, 14).currentAtr;
  const rawAtrH1 = calculateRollingAtr(h1Candles, 14).currentAtr;
  const rawAtrM15 = calculateRollingAtr(m15Candles, 14).currentAtr;

  const atrH4 = Math.max(rawAtrH4, price * 0.0025);
  const atrH1 = Math.max(rawAtrH1, atrH4 * 0.45);
  const atrM15 = Math.max(rawAtrM15, atrH1 * 0.45);

  const activeStrategy = input.activeStrategy ?? null;
  const activeRules = activeStrategy?.rulesSnapshot ?? null;
  const fastEmaPeriod = activeRules?.emaFastPeriod ?? 20;
  const slowEmaPeriod = activeRules?.emaSlowPeriod ?? 50;

  // EMAs on Primary Timeframe & H1 (guarded for SMA-seeded NaN warm-up indices)
  const primaryCloses = primaryCandles.map((c) => c.close);
  const h1Closes = h1Candles.map((c) => c.close);
  const ema20H4Arr = primaryCloses.length > 0 ? calculateEMA(primaryCloses, fastEmaPeriod) : [price];
  const ema50H4Arr = primaryCloses.length > 0 ? calculateEMA(primaryCloses, slowEmaPeriod) : [price];
  const ema20H1Arr = h1Closes.length > 0 ? calculateEMA(h1Closes, fastEmaPeriod) : [price];
  const ema50H1Arr = h1Closes.length > 0 ? calculateEMA(h1Closes, slowEmaPeriod) : [price];

  const ema20H4 = lastFinite(ema20H4Arr, price);
  const ema50H4 = lastFinite(ema50H4Arr, price);
  const ema20H1 = lastFinite(ema20H1Arr, price);
  const ema50H1 = lastFinite(ema50H1Arr, price);

  // Module 1: Causal, Immutable, Non-Repainting Market Structure Analysis
  const marketStructure = analyzeMarketStructure({
    symbol: instrument.symbol,
    timeframe: primaryTimeframe,
    candles: primaryCandles,
    provider: primarySourceProvider,
    decimalPlaces: dp,
    hasReliableVolumeHint: connectionState.hasReliableVolume,
    instrumentType: connectionState.instrumentType,
  });

  // Synchronize structure summary with Module 1 verified output ONLY when explicitly promoted (`INTELLIGENCE`).
  // In `SHADOW` (default) and `LEGACY_ROLLBACK` modes, legacy outputs remain primary while Phase 3 runs side-by-side.
  const legacyStructure = evaluateMultiCandleStructure(
    primaryCandles,
    price,
    atrH4,
    ema20H4,
    ema50H4,
    primaryTimeframe
  );
  const useIntelligencePrimary = engineMode === 'INTELLIGENCE';
  const structure: MultiCandleStructureResult =
    useIntelligencePrimary && marketStructure.regime !== 'INSUFFICIENT_DATA'
      ? {
          direction: marketStructure.confirmedBias,
          regime:
            marketStructure.regime === 'BULLISH' || marketStructure.regime === 'BEARISH'
              ? 'TRENDING'
              : marketStructure.regime === 'TRANSITIONAL'
                ? 'REVERSING'
                : 'CONSOLIDATING',
          label: marketStructure.summaryLabel,
          reasoning: marketStructure.reasoning,
          hasHH: marketStructure.swings.some((s) => s.classification === 'HH'),
          hasHL: marketStructure.swings.some((s) => s.classification === 'HL'),
          hasLH: marketStructure.swings.some((s) => s.classification === 'LH'),
          hasLL: marketStructure.swings.some((s) => s.classification === 'LL'),
        }
      : legacyStructure;

  // Module 2: Causal Bounded Support & Resistance Engine (Strict closed-candle zones + isolated manual levels)
  const supportResistance = analyzeSupportResistance({
    symbol: instrument.symbol,
    timeframe: primaryTimeframe,
    candles: primaryCandles,
    provider: primarySourceProvider,
    decimalPlaces: dp,
    swings: marketStructure.swings,
    manualLevels: input.manualSRLevels ?? [],
  });

  // Module 3: Causal Advanced Liquidity Analysis (BSL/SSL, EQH/EQL, 7-state lifecycle incl. BREAK_CANDIDATE, PDH/PDL, PWH/PWL, UTC sessions, MTF)
  const effectiveH4ForMtf =
    trueH4Candles.length > 0 ? trueH4Candles : primaryTimeframe === 'H4' ? primaryCandles : undefined;
  const effectiveD1ForMtf =
    d1Candles.length > 0 ? d1Candles : primaryTimeframe === 'D1' ? primaryCandles : undefined;
  const effectiveH1ForMtf =
    h1Candles.length > 0 ? h1Candles : primaryTimeframe === 'H1' ? primaryCandles : undefined;
  const effectiveM30ForMtf =
    m30Candles.length > 0 ? m30Candles : primaryTimeframe === 'M30' ? primaryCandles : undefined;
  const effectiveM15ForMtf =
    m15Candles.length > 0 ? m15Candles : primaryTimeframe === 'M15' ? primaryCandles : undefined;
  const effectiveM5ForMtf =
    m5Candles.length > 0 ? m5Candles : primaryTimeframe === 'M5' ? primaryCandles : undefined;

  const liquidity = analyzeLiquidity({
    symbol: instrument.symbol,
    primaryTimeframe,
    primaryCandles,
    primaryProvider: primarySourceProvider,
    primarySwings: marketStructure.swings,
    decimalPlaces: dp,
    h4Candles: effectiveH4ForMtf,
    h1Candles: effectiveH1ForMtf,
    m30Candles: effectiveM30ForMtf,
    m15Candles: effectiveM15ForMtf,
    m5Candles: effectiveM5ForMtf,
    d1Candles: effectiveD1ForMtf,
    w1Candles: w1Candles.length > 0 ? w1Candles : primaryTimeframe === 'W1' ? primaryCandles : undefined,
  });

  // Module 4: Causal Accumulation–Manipulation–Distribution (AMD) Analysis
  const amd = analyzeAmd({
    symbol: instrument.symbol,
    timeframe: primaryTimeframe,
    candles: primaryCandles,
    provider: primarySourceProvider,
    decimalPlaces: dp,
    marketStructure,
    supportResistance,
    liquidity,
  });

  // Module 5: Independent Multi-Timeframe Intelligence (D1, H4, H1, M30, M15, M5 — never inherits bias onto unloaded TFs)
  const multiTimeframe = analyzeMultiTimeframe({
    symbol: instrument.symbol,
    primaryTimeframe,
    decimalPlaces: dp,
    d1Candles: effectiveD1ForMtf,
    h4Candles: effectiveH4ForMtf,
    h1Candles: effectiveH1ForMtf,
    m30Candles: effectiveM30ForMtf,
    m15Candles: effectiveM15ForMtf,
    m5Candles: effectiveM5ForMtf,
    precomputedPrimary: {
      timeframe: primaryTimeframe,
      marketStructure,
      supportResistance,
      liquidity,
      amd,
    },
  });

  // Part 1 & Part 5: Explicit Source Provenance & Indicator Readiness Report (preserving exact mathematical warm-up thresholds)
  const generatedIso = new Date().toISOString();
  const lastPrimaryCandle = primaryCandles[primaryCandles.length - 1];
  const lastPrimaryTimestampUtc =
    lastPrimaryCandle?.datetimeUtc ??
    (lastPrimaryCandle?.timestamp
      ? new Date(lastPrimaryCandle.timestamp).toISOString().replace('T', ' ').slice(0, 19)
      : null);

  const provenance: ModuleProvenance = Object.freeze({
    symbol: instrument.symbol,
    sourceTimeframe: primaryTimeframe,
    provider: primarySourceProvider,
    lastCandleTimestampUtc: lastPrimaryTimestampUtc,
    confirmedCandleCount: marketStructure.confirmedCandleCount,
    availabilityStatus: !isDataReliable
      ? primaryCandles.length < 15
        ? 'INSUFFICIENT_HISTORY'
        : 'UNAVAILABLE'
      : marketStructure.confirmedCandleCount >= 20
        ? 'READY_FOR_ANALYSIS'
        : 'LOADED',
    dataReadiness: !isDataReliable
      ? 'INSUFFICIENT'
      : marketStructure.indicatorReadiness.ema50.readiness === 'READY'
        ? 'READY'
        : 'PARTIAL',
    generatedAtUtc: generatedIso,
  });

  const ir = marketStructure.indicatorReadiness;
  const emaAlignmentConfirmed =
    ir.ema20.readiness === 'READY' && ir.ema50.readiness === 'READY';
  const emaAlignmentCaveat =
    ir.ema50.readiness !== 'READY'
      ? `${primaryTimeframe} EMA50 is ${ir.ema50.readiness.replace(/_/g, ' ')} (${ir.ema50.closedBarsUsed}/${ir.ema50.fullWarmupBars} closed bars for <5% seed influence); treat EMA 20/50 trend alignment as preliminary.`
      : ir.ema20.readiness !== 'READY'
        ? `${primaryTimeframe} EMA20 is ${ir.ema20.readiness.replace(/_/g, ' ')} (${ir.ema20.closedBarsUsed}/${ir.ema20.fullWarmupBars} closed bars).`
        : null;

  const indicatorReadiness: PrimaryIndicatorsReadinessReport = Object.freeze({
    sourceTimeframe: primaryTimeframe,
    provider: primarySourceProvider,
    completedCandlesUsed: ir.confirmedCandleCount,
    lastUpdateTimestampUtc: lastPrimaryTimestampUtc,
    ema20: Object.freeze({
      name: 'EMA20',
      value: ir.ema20.value,
      timeframe: primaryTimeframe,
      provider: primarySourceProvider,
      completedCandlesUsed: ir.ema20.closedBarsUsed,
      minRequiredBars: ir.ema20.fullWarmupBars,
      readiness: ir.ema20.readiness,
      lastUpdateTimestampUtc: lastPrimaryTimestampUtc,
      note:
        ir.ema20.readiness === 'READY'
          ? `${primaryTimeframe} EMA20 converged (${ir.ema20.closedBarsUsed} closed bars; seed weight <5%).`
          : `${primaryTimeframe} EMA20 ${ir.ema20.readiness.replace(/_/g, ' ').toLowerCase()} (${ir.ema20.closedBarsUsed}/${ir.ema20.fullWarmupBars} closed bars).`,
    }),
    ema50: Object.freeze({
      name: 'EMA50',
      value: ir.ema50.value,
      timeframe: primaryTimeframe,
      provider: primarySourceProvider,
      completedCandlesUsed: ir.ema50.closedBarsUsed,
      minRequiredBars: ir.ema50.fullWarmupBars,
      readiness: ir.ema50.readiness,
      lastUpdateTimestampUtc: lastPrimaryTimestampUtc,
      note:
        ir.ema50.readiness === 'READY'
          ? `${primaryTimeframe} EMA50 converged (${ir.ema50.closedBarsUsed} closed bars; seed weight <5%).`
          : `${primaryTimeframe} EMA50 ${ir.ema50.readiness.replace(/_/g, ' ').toLowerCase()} (${ir.ema50.closedBarsUsed}/${ir.ema50.fullWarmupBars} closed bars).`,
    }),
    atr14: Object.freeze({
      name: 'ATR14',
      value: ir.atr14.value,
      timeframe: primaryTimeframe,
      provider: primarySourceProvider,
      completedCandlesUsed: ir.atr14.closedBarsUsed,
      minRequiredBars: ir.atr14.fullWarmupBars,
      readiness: ir.atr14.readiness,
      lastUpdateTimestampUtc: lastPrimaryTimestampUtc,
      note:
        ir.atr14.readiness === 'READY'
          ? `${primaryTimeframe} Wilder ATR(14) converged (${ir.atr14.closedBarsUsed} closed bars).`
          : `${primaryTimeframe} Wilder ATR(14) ${ir.atr14.readiness.replace(/_/g, ' ').toLowerCase()} (${ir.atr14.closedBarsUsed}/${ir.atr14.fullWarmupBars} closed bars).`,
    }),
    volume: Object.freeze({
      name: 'VOLUME',
      value: ir.volume.classification === 'UNAVAILABLE' ? null : ir.volume.latestClosedVolume,
      timeframe: primaryTimeframe,
      provider: primarySourceProvider,
      completedCandlesUsed: ir.confirmedCandleCount,
      minRequiredBars: 6,
      readiness: ir.volume.classification === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'READY',
      lastUpdateTimestampUtc: lastPrimaryTimestampUtc,
      note: ir.volume.note,
    }),
    emaAlignmentConfirmed,
    emaAlignmentCaveat,
    volumeConfirmationDisabled: ir.volume.classification === 'UNAVAILABLE',
  });

  // Module 6: Symmetric Bullish/Bearish Trade Setup Evaluation, 7-Check Confluence & Verified News Risk
  const manualLevelsVersion =
    input.analysisContext?.manualLevelsVersion ??
    computeManualLevelsVersion(input.manualSRLevels ?? []);
  const newsDataVersion =
    input.analysisContext?.newsDataVersion ?? computeNewsDataVersion(news);

  const tradeSetup = evaluateTradeSetup({
    symbol: instrument.symbol,
    timeframe: primaryTimeframe,
    currentPrice: price,
    decimalPlaces: dp,
    category: instrument.category,
    provider: primarySourceProvider,
    dataReliable: isDataReliable,
    dataFreshnessLabel: `${connectionState.status} (${connectionState.lastUpdatedUtc ?? 'UTC'})`,
    atr14: ir.atr14.value ?? atrH4,
    ema20: activeRules ? ema20H4 : (ir.ema20.value ?? ema20H4),
    ema50: activeRules ? ema50H4 : (ir.ema50.value ?? ema50H4),
    indicatorReadiness,
    marketStructure,
    supportResistance,
    liquidity,
    amd,
    multiTimeframe,
    news,
    riskSettings: input.riskSettings,
    manualLevelsVersion,
    newsDataVersion,
    recentCandles: primaryCandles.slice(-6),
    h1Candles: h1Candles.slice(-60),
    m15Candles: m15Candles.slice(-60),
    activeStrategy,
  });

  // Legacy fallback (also evaluated for Shadow Comparison & Rollback)
  const detectedH4 = detectSupportResistance(primaryCandles, instrument);
  const safeDetectedH4 = Array.isArray(detectedH4) ? detectedH4 : [];
  const safePredefinedSR = Array.isArray(predefinedSR) ? predefinedSR : [];
  const combinedSR = safeDetectedH4.length > 0 ? safeDetectedH4 : safePredefinedSR;
  const safeAutoZones = Array.isArray(supportResistance?.autoZones) ? supportResistance.autoZones : [];

  const intactAutoRes = safeAutoZones
    .filter((z) => z.status !== 'BROKEN' && z.currentType === 'RESISTANCE' && z.zoneHigh >= price)
    .sort((a, b) => a.centerPrice - b.centerPrice);
  const intactAutoSup = safeAutoZones
    .filter((z) => z.status !== 'BROKEN' && z.currentType === 'SUPPORT' && z.zoneLow <= price)
    .sort((a, b) => b.centerPrice - a.centerPrice);

  const legacyRes = combinedSR
    .filter((l) => l.price > price)
    .sort((a, b) => a.price - b.price);
  const legacySup = combinedSR
    .filter((l) => l.price <= price)
    .sort((a, b) => b.price - a.price);

  const hasHistoricalOverheadResistance = intactAutoRes.length > 0 || legacyRes.length > 0;
  const hasHistoricalUnderneathSupport = intactAutoSup.length > 0 || legacySup.length > 0;

  const primaryResistance =
    (useIntelligencePrimary ? intactAutoRes[0]?.centerPrice : undefined) ??
    legacyRes[0]?.price ??
    price + atrH4 * 1.1;
  const nextResistance =
    (useIntelligencePrimary ? intactAutoRes[1]?.centerPrice : undefined) ??
    legacyRes[1]?.price ??
    primaryResistance + atrH4 * 1.25;
  const primarySupport =
    (useIntelligencePrimary ? intactAutoSup[0]?.centerPrice : undefined) ??
    legacySup[0]?.price ??
    Math.max(0.01, price - atrH4 * 1.1);
  const nextSupport =
    (useIntelligencePrimary ? intactAutoSup[1]?.centerPrice : undefined) ??
    legacySup[1]?.price ??
    Math.max(0.01, primarySupport - atrH4 * 1.25);

  const h1Res = hasTrueH1 ? Math.min(primaryResistance, price + atrH1 * 0.95) : primaryResistance;
  const h1Sup = hasTrueH1 ? Math.max(primarySupport, price - atrH1 * 0.95) : primarySupport;
  const m15Sup = hasTrueM15 ? Math.max(h1Sup, price - atrM15 * 0.85) : primarySupport;

  // Map Module 2 genuine bounded S&R zones directly into annotatedZones ONLY when explicitly promoted;
  // in SHADOW / LEGACY_ROLLBACK modes, keep legacy reference boundaries primary while Module 2 runs in shadow.
  const annotatedZones: AnnotatedSRZone[] =
    useIntelligencePrimary && supportResistance.autoZones.length > 0
      ? supportResistance.autoZones
          .slice(0, 7)
          .sort((a, b) => b.centerPrice - a.centerPrice)
          .map((z) => {
            const interaction = evaluateZoneInteraction(
              z.centerPrice,
              z.currentType,
              primaryCandles,
              price,
              Math.max(z.thickness * 0.5, atrH4 * 0.35)
            );
            const distPips = Math.abs(price - z.centerPrice) * pipMult;
            const roleWord = z.currentType === 'RESISTANCE' ? 'Resistance' : 'Support';
            const tierPrefix =
              z.strengthLabel === 'KEY_STRUCTURAL'
                ? 'Key Structural'
                : z.strengthLabel === 'MAJOR'
                  ? 'Major'
                  : z.strengthLabel === 'MODERATE'
                    ? 'Moderate'
                    : 'Minor';
            return {
              id: z.id,
              tierLabel: `${z.timeframe} ${tierPrefix} ${roleWord}${z.status === 'FLIPPED' ? ' (Flipped)' : z.status === 'BROKEN' ? ' (Broken)' : ''}`,
              timeframe: z.timeframe,
              type: z.currentType,
              price: z.centerPrice,
              interaction,
              whyItMatters: z.explanation,
              currentStatus: `Band ${formatRawPrice(z.zoneLow, dp)}–${formatRawPrice(z.zoneHigh, dp)} | Hist ${z.historicalStrength}/100 • Rel ${z.currentRelevance}/100 | ${z.visitCount} visits, ${z.retestCount} retests (${distPips.toFixed(1)} away).`,
            };
          })
      : [
          {
            id: 'zone_h4_res',
            tierLabel: hasHistoricalOverheadResistance
              ? `${primaryTimeframe} Primary Resistance`
              : `${primaryTimeframe} Price Discovery Reference (No Historical Overhead Resistance)`,
            timeframe: primaryTimeframe,
            type: 'RESISTANCE' as const,
            price: primaryResistance,
            interaction: evaluateZoneInteraction(primaryResistance, 'RESISTANCE', primaryCandles, price, atrH4 * 0.55),
            whyItMatters: hasHistoricalOverheadResistance
              ? `Historically tested swing resistance (${legacyRes[0]?.touchCount ?? intactAutoRes[0]?.visitCount ?? 1} touch(es) in loaded ${primaryTimeframe} history).`
              : 'Price is trading in overhead discovery above all loaded swing highs; ATR offset shown for reference only, not historical resistance.',
            currentStatus: hasHistoricalOverheadResistance
              ? `Evidenced resistance at ${formatRawPrice(primaryResistance, dp)}.`
              : `Unproven overhead reference at ${formatRawPrice(primaryResistance, dp)} (0 historical touches).`,
          },
          {
            id: 'zone_h4_sup',
            tierLabel: hasHistoricalUnderneathSupport
              ? `${primaryTimeframe} Primary Support`
              : `${primaryTimeframe} Price Discovery Reference (No Historical Support Below)`,
            timeframe: primaryTimeframe,
            type: 'SUPPORT' as const,
            price: primarySupport,
            interaction: evaluateZoneInteraction(primarySupport, 'SUPPORT', primaryCandles, price, atrH4 * 0.55),
            whyItMatters: hasHistoricalUnderneathSupport
              ? `Historically tested swing support (${legacySup[0]?.touchCount ?? intactAutoSup[0]?.visitCount ?? 1} touch(es) in loaded ${primaryTimeframe} history).`
              : 'Price is trading below all loaded swing lows; ATR offset shown for reference only, not historical support.',
            currentStatus: hasHistoricalUnderneathSupport
              ? `Evidenced support at ${formatRawPrice(primarySupport, dp)}.`
              : `Unproven lower reference at ${formatRawPrice(primarySupport, dp)} (0 historical touches).`,
          },
        ];

  // Breakout vs False-Breakout Filter (Step 4)
  const distToRes = Math.abs(primaryResistance - price);
  const distToSup = Math.abs(price - primarySupport);
  const nearerIsRes = distToRes <= distToSup;
  const boundaryLevel = nearerIsRes ? primaryResistance : primarySupport;
  const latestH4 = primaryCandles[primaryCandles.length - 1];
  const prevH4 = primaryCandles[primaryCandles.length - 2];

  const totalRange = latestH4 ? Math.max(latestH4.high - latestH4.low, 1e-6) : atrH4;
  const bodyHeight = latestH4 ? Math.abs(latestH4.close - latestH4.open) : atrH4 * 0.4;
  const bodyExpansion = bodyHeight >= 0.45 * totalRange;
  const pierced = latestH4
    ? nearerIsRes
      ? latestH4.high > boundaryLevel
      : latestH4.low < boundaryLevel
    : false;
  const confirmedClose = latestH4
    ? nearerIsRes
      ? latestH4.close > boundaryLevel
      : latestH4.close < boundaryLevel
    : false;

  const isFalseBreakoutWickOnly = pierced && !confirmedClose;
  const isGenuineBreakout = confirmedClose && bodyExpansion;

  const breakoutVerdict: XauTechnicalAnalysisReport['breakoutVerdict'] = isFalseBreakoutWickOnly
    ? 'FALSE BREAKOUT / WICK SWEEP'
    : isGenuineBreakout
      ? 'GENUINE BREAKOUT'
      : 'CONSOLIDATING INSIDE RANGE';

  const volumeAvailable = marketStructure.indicatorReadiness.volume.classification !== 'UNAVAILABLE';
  const avgVol =
    volumeAvailable && primaryCandles.length >= 6
      ? primaryCandles.slice(-6).reduce((s, c) => s + c.volume, 0) / 6
      : 0;
  // Guard against 0 >= 0 false positive when OTC spot volume is unavailable
  const volExpanding =
    volumeAvailable && latestH4 && avgVol > 0 ? latestH4.volume >= avgVol * 1.05 : false;
  const followThrough =
    latestH4 && prevH4
      ? nearerIsRes
        ? latestH4.close > prevH4.close
        : latestH4.close < prevH4.close
      : false;

  const breakoutChecklist: BreakoutChecklistItem[] = [
    {
      label: '1. Boundary Test / Displacement',
      passed: pierced || confirmedClose,
      detail: `Nearer ${primaryTimeframe} boundary: ${nearerIsRes ? 'Resistance' : 'Support'} @ ${formatRawPrice(boundaryLevel, dp)}.`,
    },
    {
      label: `2. Full ${primaryTimeframe} Candle Close Beyond Level`,
      passed: confirmedClose,
      detail: confirmedClose
        ? `Candle body closed decisively past ${primaryTimeframe} barrier.`
        : `No confirmed ${primaryTimeframe} close past boundary yet.`,
    },
    {
      label: '3. Body Expansion Ratio (>= 45% of Range)',
      passed: bodyExpansion,
      detail: `Current ${primaryTimeframe} body/range ratio: ${((bodyHeight / totalRange) * 100).toFixed(0)}%.`,
    },
    {
      label: '4. Absence of Liquidity Sweep / Wick Trap',
      passed: !isFalseBreakoutWickOnly,
      detail: isFalseBreakoutWickOnly
        ? 'Wick pierced level and closed back inside — trap flagged.'
        : 'No single-bar false breakout wick trap detected.',
    },
    {
      label: '5. Volume Participation',
      passed: volExpanding,
      detail: !volumeAvailable
        ? 'UNAVAILABLE — Volume unavailable on OTC spot feed (volume confirmation disabled; never treated as 0).'
        : volExpanding
          ? `${marketStructure.indicatorReadiness.volume.classification.replace(/_/g, ' ')} above 6-bar mean.`
          : 'Reported volume remains near or below 6-bar average.',
    },
    {
      label: '6. Multi-Bar Follow-Through',
      passed: followThrough,
      detail: followThrough
        ? `Latest ${primaryTimeframe} close confirms directional continuation.`
        : `Awaiting ${primaryTimeframe} directional follow-through close.`,
    },
    {
      label: `7. ${primaryTimeframe} EMA 20 / 50 Trend Alignment`,
      passed: emaAlignmentConfirmed && (nearerIsRes ? ema20H4 >= ema50H4 : ema20H4 <= ema50H4),
      detail: `${primaryTimeframe} EMA20 (${formatRawPrice(ema20H4, dp)}, ${ir.ema20.readiness}) vs EMA50 (${formatRawPrice(ema50H4, dp)}, ${ir.ema50.readiness}).`,
    },
  ];

  // Steps 5-7: MTF Biases & Contextual Candlestick Confirmations (strict timeframe attribution)
  const h4Bias: MarketBias =
    structure.direction !== 'NEUTRAL'
      ? structure.direction
      : price > ema20H4 && ema20H4 >= ema50H4
        ? 'BULLISH'
        : price < ema20H4 && ema20H4 <= ema50H4
          ? 'BEARISH'
          : 'NEUTRAL';

  // Strict unloaded-timeframe isolation: NEVER assign inherited higher-timeframe bias to unloaded horizons
  const h1Bias: TimeframeBias = hasTrueH1
    ? price > ema20H1 && ema20H1 >= ema50H1
      ? 'BULLISH'
      : price < ema20H1 && ema20H1 <= ema50H1
        ? 'BEARISH'
        : 'NEUTRAL'
    : 'UNLOADED';

  const keyLevelPairs = [
    { label: `${primaryTimeframe} Resistance`, price: primaryResistance },
    { label: `${primaryTimeframe} Support`, price: primarySupport },
    ...(hasTrueH1
      ? [
          { label: 'H1 Resistance', price: h1Res },
          { label: 'H1 Support', price: h1Sup },
        ]
      : []),
  ];

  const confirmationsPrimary = scanContextualCandleConfirmations(
    primaryCandles,
    primaryTimeframe,
    0.55 * atrH4,
    keyLevelPairs
  );
  const confirmationsH1 = hasTrueH1
    ? scanContextualCandleConfirmations(h1Candles, 'H1', 0.65 * atrH1, keyLevelPairs)
    : [];
  const confirmationsM15 = hasTrueM15
    ? scanContextualCandleConfirmations(m15Candles, 'M15', 0.85 * atrM15, keyLevelPairs)
    : [];

  const contextualConfirmations = [...confirmationsM15, ...confirmationsH1, ...confirmationsPrimary].slice(0, 6);
  const hasBullishConfirmation = contextualConfirmations.some((c) => c.bias === 'BULLISH');
  const hasBearishConfirmation = contextualConfirmations.some((c) => c.bias === 'BEARISH');
  const hasM15Confirmation =
    hasTrueM15 &&
    confirmationsM15.some(
      (c) => (h4Bias === 'BULLISH' && c.bias === 'BULLISH') || (h4Bias === 'BEARISH' && c.bias === 'BEARISH')
    );

  const m15Closes = m15Candles.map((c) => c.close);
  const ema20M15 = m15Closes.length > 0 ? lastFinite(calculateEMA(m15Closes, 20), price) : price;
  const m15Bias: TimeframeBias = hasTrueM15
    ? confirmationsM15[0]?.bias && confirmationsM15[0].bias !== 'NEUTRAL'
      ? confirmationsM15[0].bias
      : price > ema20M15
        ? 'BULLISH'
        : price < ema20M15
          ? 'BEARISH'
          : 'NEUTRAL'
    : 'UNLOADED';

  // Step 8: EMA 20 / 50 Trend Filter (with readiness honesty)
  const h4Sep = Math.abs(ema20H4 - ema50H4);
  const h1Sep = Math.abs(ema20H1 - ema50H1);
  const h4SlopeBull = ema20H4Arr.length >= 3 ? ema20H4 >= ema20H4Arr[ema20H4Arr.length - 3] : true;
  const slopeSupportive =
    emaAlignmentConfirmed &&
    ((h4Bias === 'BULLISH' && ema20H4 >= ema50H4 && h4SlopeBull) ||
      (h4Bias === 'BEARISH' && ema20H4 <= ema50H4 && !h4SlopeBull));

  const emaFilter = {
    h4Ema20: ema20H4,
    h4Ema50: ema50H4,
    h1Ema20: hasTrueH1 ? ema20H1 : 0,
    h1Ema50: hasTrueH1 ? ema50H1 : 0,
    h4Observation:
      (ema20H4 >= ema50H4
        ? `${primaryTimeframe} EMA20 sits +${formatRawPrice(h4Sep, dp)} above EMA50; price trading ${price >= ema20H4 ? 'above' : 'below'} dynamic EMA20 support.`
        : `${primaryTimeframe} EMA20 sits -${formatRawPrice(h4Sep, dp)} below EMA50; price trading ${price <= ema20H4 ? 'below' : 'above'} dynamic EMA20 resistance.`) +
      (emaAlignmentCaveat ? ` (${emaAlignmentCaveat})` : ''),
    h1Observation: hasTrueH1
      ? ema20H1 >= ema50H1
        ? `H1 EMA20/50 bullish spread (${formatRawPrice(h1Sep, dp)}) supports intraday buy-the-dip flow.`
        : `H1 EMA20/50 bearish spread (${formatRawPrice(h1Sep, dp)}) caps intraday relief rallies.`
      : 'H1 candles not loaded — H1 EMA 20/50 unavailable (never inferred from higher timeframes).',
    slopeSupportive,
  };

  // Step 1 & 2 Narrative + 6-bar Summary (attributed strictly to primaryTimeframe)
  const recent6 = primaryCandles.slice(-6);
  const bullBars = recent6.filter((c) => c.close >= c.open).length;
  const bearBars = recent6.length - bullBars;
  const controllingParty: 'Buyers' | 'Sellers' | 'Balanced' =
    h4Bias === 'BULLISH' ? 'Buyers' : h4Bias === 'BEARISH' ? 'Sellers' : 'Balanced';

  const recentSixBarSummary =
    recent6.length > 0
      ? `Last ${recent6.length} ${primaryTimeframe} bars: ${bullBars} bullish vs ${bearBars} bearish closes; range ${formatRawPrice(
          Math.min(...recent6.map((c) => c.low)),
          dp
        )} – ${formatRawPrice(Math.max(...recent6.map((c) => c.high)), dp)}.`
      : `Awaiting live ${primaryTimeframe} candle sequence for 6-bar directional tally.`;

  const h4NoticeSentence =
    !hasTrueH4 && primaryTimeframe === 'D1'
      ? ' H4 data unavailable – broader daily analysis is being displayed separately.'
      : '';
  const executiveNarrative = `${instrument.symbol} trades at ${formatRawPrice(price, dp)} inside a ${structure.label.toLowerCase()} regime (${structure.regime}). ${controllingParty} hold primary ${primaryTimeframe} structure control with ${primaryTimeframe} ATR(14) at ${formatRawPrice(atrH4, dp)} (${(atrH4 * pipMult).toFixed(1)} pts/pips).${h4NoticeSentence}`;

  // Steps 9 & 10: Evidence Weighing & Conditional IF/THEN Scenarios
  const strongerEvidence = !hasTrueH1
    ? `Single-horizon observation (${primaryTimeframe} ${structure.label}): H1 intraday candles are not yet loaded, so multi-timeframe alignment remains unverified.${h4NoticeSentence}`
    : h4Bias === 'BULLISH' && h1Bias === 'BULLISH'
      ? `Bullish structure holds alignment: ${primaryTimeframe} ${structure.label} aligns with loaded H1 flow above ${formatRawPrice(primarySupport, dp)}.`
      : h4Bias === 'BEARISH' && h1Bias === 'BEARISH'
        ? `Bearish supply holds alignment: ${primaryTimeframe} ${structure.label} aligns with loaded H1 pressure below ${formatRawPrice(primaryResistance, dp)}.`
        : `Mixed evidence across ${primaryTimeframe} and H1 horizons (${breakoutVerdict}). Preserve capital until a decisive boundary close or M15 rejection confirms control.`;

  const bullishScenario = {
    direction: 'BULLISH' as const,
    ifTrigger: `IF price defends ${primaryTimeframe} Support ${formatRawPrice(primarySupport, dp)} or prints an H1/M15 bullish engulfing above ${formatRawPrice(h1Sup, dp)}`,
    thenExpectation: `THEN expect rotation into ${primaryTimeframe} Resistance ${formatRawPrice(primaryResistance, dp)} (TP1) and extended supply ${formatRawPrice(nextResistance, dp)} (TP2).`,
    invalidation: `${primaryTimeframe} candle body close below ${formatRawPrice(primarySupport - 0.45 * atrH4, dp)} negates bullish thesis.`,
  };

  const bearishScenario = {
    direction: 'BEARISH' as const,
    ifTrigger: `IF price rejects ${primaryTimeframe} Resistance ${formatRawPrice(primaryResistance, dp)} or breaks below ${formatRawPrice(h1Sup, dp)} with body expansion`,
    thenExpectation: `THEN expect continuation toward ${primaryTimeframe} Support ${formatRawPrice(primarySupport, dp)} (TP1) and deep demand ${formatRawPrice(nextSupport, dp)} (TP2).`,
    invalidation: `${primaryTimeframe} candle body close above ${formatRawPrice(primaryResistance + 0.45 * atrH4, dp)} negates bearish thesis.`,
  };

  // Step 11: Structured Trade Idea Rules
  const canBuy =
    isDataReliable &&
    !isFalseBreakoutWickOnly &&
    h4Bias === 'BULLISH' &&
    h1Bias === 'BULLISH' &&
    hasBullishConfirmation &&
    primaryResistance - price > 0.35 * atrH4;

  const canSell =
    isDataReliable &&
    !isFalseBreakoutWickOnly &&
    h4Bias === 'BEARISH' &&
    h1Bias === 'BEARISH' &&
    hasBearishConfirmation &&
    price - primarySupport > 0.35 * atrH4;

  let tradeIdea: StructuredTradeIdea;

  if (canBuy) {
    const anchor = primarySupport;
    const entryMin = Math.min(price, anchor + 0.10 * atrH1);
    const entryMax = Math.max(price, anchor + 0.35 * atrH1);
    const sl = Math.max(0.01, anchor - 0.45 * atrH4);
    const risk = Math.max(price - sl, 1e-6);
    const rr = Math.max(1.2, (primaryResistance - price) / risk);
    tradeIdea = {
      recommendation: 'BUY',
      direction: 'LONG',
      entryZoneMin: entryMin,
      entryZoneMax: entryMax,
      confirmationTrigger: `M15 bullish pin bar or engulfing close holding above ${formatRawPrice(entryMin, dp)}`,
      stopLoss: sl,
      tp1: primaryResistance,
      tp2: nextResistance,
      riskReward: rr,
      invalidation: `${primaryTimeframe} close below ${formatRawPrice(sl, dp)} invalidates demand structure.`,
      keyRisks: `False-breakout sweeps near ${formatRawPrice(primaryResistance, dp)} or sudden US Treasury yield spikes.`,
      executionNote: 'Manual Decision Support Only — verify spread and position size via Risk Desk before placing paper trade.',
      waitGuidance: null,
    };
  } else if (canSell) {
    const anchor = primaryResistance;
    const entryMin = Math.min(price, anchor - 0.35 * atrH1);
    const entryMax = Math.max(price, anchor - 0.10 * atrH1);
    const sl = anchor + 0.45 * atrH4;
    const risk = Math.max(sl - price, 1e-6);
    const rr = Math.max(1.2, (price - primarySupport) / risk);
    tradeIdea = {
      recommendation: 'SELL',
      direction: 'SHORT',
      entryZoneMin: entryMin,
      entryZoneMax: entryMax,
      confirmationTrigger: `M15 shooting star or bearish engulfing rejection below ${formatRawPrice(entryMax, dp)}`,
      stopLoss: sl,
      tp1: primarySupport,
      tp2: nextSupport,
      riskReward: rr,
      invalidation: `${primaryTimeframe} close above ${formatRawPrice(sl, dp)} invalidates supply cap.`,
      keyRisks: `Safe-haven bullion bid surges or abrupt USD weakness reversing supply rejections.`,
      executionNote: 'Manual Decision Support Only — confirm lot size against 4% daily drawdown buffer before paper execution.',
      waitGuidance: null,
    };
  } else {
    // Under WAIT, anchor reference levels strictly to the preferred direction without mixing BUY/SELL geometry
    const preferBearWait = h4Bias === 'BEARISH';
    const refScenario = preferBearWait ? tradeSetup.bearishScenario : tradeSetup.bullishScenario;
    tradeIdea = {
      recommendation: 'WAIT',
      direction: 'NEUTRAL',
      entryZoneMin: refScenario.entryZoneMin,
      entryZoneMax: refScenario.entryZoneMax,
      confirmationTrigger: `Await clean ${primaryTimeframe}/M15 confirmation at ${formatRawPrice(primarySupport, dp)} support or ${formatRawPrice(primaryResistance, dp)} resistance`,
      stopLoss: refScenario.stopLoss,
      tp1: refScenario.tp1,
      tp2: refScenario.tp2,
      riskReward: refScenario.riskRewardTp1,
      invalidation: `Structural break beyond ${formatRawPrice(primarySupport, dp)} / ${formatRawPrice(primaryResistance, dp)} shifts bias.`,
      keyRisks: isFalseBreakoutWickOnly
        ? 'Active wick-only false breakout trap — chasing mid-range carries elevated stop-out risk.'
        : `Mid-range positioning or unaligned ${primaryTimeframe}/H1/M15 timeframes reduce expected value.`,
      executionNote: 'Manual Decision Support Only — review independent BUY and SELL scenarios before setting Surveillance alerts.',
      waitGuidance: !isDataReliable
        ? `Stand aside until ${primarySourceProvider} ${primaryTimeframe} candle feed reaches >= 15 reliable bars.`
        : isFalseBreakoutWickOnly
          ? `Do not chase the wick sweep. Wait for a full ${primaryTimeframe} close or clean structural retest inside the zone.`
          : `Price is between ${primaryTimeframe} boundaries (${formatRawPrice(primarySupport, dp)} – ${formatRawPrice(primaryResistance, dp)}). Wait for a pull into support/resistance with candlestick confirmation.`,
    };
  }

  // Post-Step 13: Final Argon Trade Outlook (7-Condition Confluence & Do-Not-Chase Rule)
  const isExtendedMoveWithoutRetest =
    Math.abs(price - ema20H4) > 1.65 * atrH4 &&
    Math.abs(price - primarySupport) > 0.85 * atrH4 &&
    Math.abs(price - primaryResistance) > 0.85 * atrH4;

  let primaryDecision: FinalDecisionType =
    tradeSetup.decision === 'BUY_CONDITIONAL'
      ? 'BUY'
      : tradeSetup.decision === 'SELL_CONDITIONAL'
        ? 'SELL'
        : 'WAIT_NO_TRADE';

  if (!isDataReliable || isExtendedMoveWithoutRetest) {
    primaryDecision = 'WAIT_NO_TRADE';
  }

  const nearZone =
    Math.abs(price - primarySupport) <= 0.65 * atrH4 ||
    Math.abs(price - primaryResistance) <= 0.65 * atrH4 ||
    Math.abs(price - h1Sup) <= 0.65 * atrH4 ||
    Math.abs(price - h1Res) <= 0.65 * atrH4;

  const isBearishSetup =
    primaryDecision === 'SELL' ||
    (primaryDecision === 'WAIT_NO_TRADE' && tradeSetup.preferredDirection === 'BEARISH') ||
    (primaryDecision === 'WAIT_NO_TRADE' && tradeSetup.preferredDirection === 'NEUTRAL' && h4Bias === 'BEARISH');
  const activeTradeScenario = isBearishSetup ? tradeSetup.bearishScenario : tradeSetup.bullishScenario;
  const entryReferencePrice = Number(
    (
      activeTradeScenario.entryReferencePrice ||
      (tradeIdea.entryZoneMin + tradeIdea.entryZoneMax) / 2 ||
      price
    ).toFixed(dp)
  );
  const slForOutlook = activeTradeScenario.stopLoss ?? tradeIdea.stopLoss;
  const invForOutlook = activeTradeScenario.invalidationLevel ?? slForOutlook;
  const riskDist = Math.max(Math.abs(entryReferencePrice - slForOutlook), 1e-6);

  const tp1 = activeTradeScenario.tp1 ?? tradeIdea.tp1;
  const tp2 = activeTradeScenario.tp2 ?? tradeIdea.tp2;
  const tp3 =
    activeTradeScenario.tp3 ??
    (isBearishSetup
      ? Math.max(0.01, Math.min(tp2 - 1.15 * atrH4, nextSupport - 1.0 * atrH4))
      : Math.max(tp2 + 1.15 * atrH4, nextResistance + 1.0 * atrH4));

  const rr1 = riskDist > 1e-6 ? Number((Math.abs(tp1 - entryReferencePrice) / riskDist).toFixed(2)) : 0;
  const rr2 = riskDist > 1e-6 ? Number((Math.abs(tp2 - entryReferencePrice) / riskDist).toFixed(2)) : 0;
  const rr3 = riskDist > 1e-6 ? Number((Math.abs(tp3 - entryReferencePrice) / riskDist).toFixed(2)) : 0;

  const spotSlRisk = isBearishSetup ? slForOutlook - price : price - slForOutlook;
  const spotInvRisk = isBearishSetup ? invForOutlook - price : price - invForOutlook;
  const spotTp1Reward = isBearishSetup ? price - tp1 : tp1 - price;
  const rr1FromCurrentSpot =
    spotSlRisk > 1e-6 && spotTp1Reward > 0 ? Number((spotTp1Reward / spotSlRisk).toFixed(2)) : null;
  const rr1ToInvalidationFromSpot =
    spotInvRisk > 1e-6 && spotTp1Reward > 0 ? Number((spotTp1Reward / spotInvRisk).toFixed(2)) : null;

  const conditions: ConfluenceConditionItem[] = [
    {
      label: `${primaryTimeframe} Primary Structure Direction Aligned`,
      met:
        marketStructure.regime !== 'RANGING' &&
        marketStructure.regime !== 'TRANSITIONAL' &&
        h4Bias !== 'NEUTRAL',
      detail: `${primaryTimeframe} regime: ${marketStructure.summaryLabel ?? structure.label}`,
    },
    {
      label: 'H1 Intermediate Flow Aligned',
      met: hasTrueH1 && h1Bias !== 'NEUTRAL' && h1Bias !== 'UNLOADED' && h1Bias === h4Bias,
      detail: hasTrueH1
        ? `H1 bias ${h1Bias} vs ${primaryTimeframe} ${h4Bias}`
        : 'H1 candles not loaded — unloaded timeframe excluded from confluence',
    },
    {
      label: 'M15 Entry Confirmation Pattern Present',
      met:
        tradeSetup.confluence.checks.find((c) => c.id === 'ENTRY_CONFIRMATION')?.status === 'PASSED',
      detail:
        tradeSetup.confluence.checks.find((c) => c.id === 'ENTRY_CONFIRMATION')?.detail ??
        (hasTrueM15
          ? confirmationsM15[0]?.patternName ?? 'No confirmed M15 reversal/impulse pattern near zone'
          : 'M15 candles not loaded — entry confirmation unverified'),
    },
    {
      label: `Price Proximity to ${primaryTimeframe}/H1 S&R Zone (<= 0.65x ATR)`,
      met:
        tradeSetup.confluence.checks.find((c) => c.id === 'SR_POSITIONING')?.status === 'PASSED' ||
        (nearZone && !activeTradeScenario.obstructingZoneWarning),
      detail:
        activeTradeScenario.obstructingZoneWarning ??
        (nearZone ? 'Within institutional zone tolerance.' : 'Price mid-range away from primary S&R.'),
    },
    {
      label: 'Breakout / No-False-Breakout Filter Cleared',
      met: !isFalseBreakoutWickOnly,
      detail: breakoutVerdict,
    },
    {
      label: `${primaryTimeframe} EMA 20 / EMA 50 Trend Slope Supportive`,
      met: slopeSupportive && indicatorReadiness.emaAlignmentConfirmed,
      detail: emaFilter.h4Observation,
    },
    {
      label: 'Non-Extended Move & Minimum R:R >= 1.5',
      met: !isExtendedMoveWithoutRetest && rr1 >= 1.5,
      detail: isExtendedMoveWithoutRetest
        ? `Overextended > 1.65x ${primaryTimeframe} ATR from EMA20 — Do Not Chase.`
        : `Projected TP1 R:R is ${rr1.toFixed(2)}R from entry ${formatRawPrice(entryReferencePrice, dp)}.`,
    },
  ];

  const metCount = conditions.filter((c) => c.met).length;
  const setupStrength: SetupStrength =
    metCount >= 6 &&
    (primaryDecision === 'BUY' || primaryDecision === 'SELL') &&
    isDataReliable &&
    indicatorReadiness.emaAlignmentConfirmed
      ? 'STRONG'
      : metCount >= 4 && isDataReliable
        ? 'MODERATE'
        : 'WEAK';

  let setupStatus: FinalSetupStatus;
  let setupStatusLabel: string;
  if (!isDataReliable) {
    setupStatus = 'DATA_UNRELIABLE';
    setupStatusLabel = 'DATA UNRELIABLE';
  } else if (isExtendedMoveWithoutRetest) {
    setupStatus = 'OVEREXTENDED_DO_NOT_CHASE';
    setupStatusLabel = 'OVEREXTENDED — DO NOT CHASE';
  } else if (primaryDecision === 'BUY' || primaryDecision === 'SELL') {
    setupStatus = 'VALIDATED_SETUP';
    setupStatusLabel = 'VALIDATED SETUP';
  } else {
    setupStatus = 'WAIT_FOR_CONFIRMATION';
    setupStatusLabel = 'WAIT FOR CONFIRMATION';
  }

  const finalOutlook: FinalArgonTradeOutlook = {
    primaryDecision,
    marketBias: h4Bias,
    setupStatus,
    setupStatusLabel,
    decisionRationale: !isDataReliable
      ? `Live ${primarySourceProvider} ${primaryTimeframe} candle depth is insufficient or unavailable — WAIT is automatically enforced to protect capital.`
      : isExtendedMoveWithoutRetest
        ? `Price is stretched > 1.65x ${primaryTimeframe} ATR from EMA 20 and > 0.85x ATR from both structural boundaries. Do-Not-Chase filter overrides entries to WAIT.`
        : primaryDecision === 'BUY'
          ? `Confluence (${metCount}/7) validates a structured LONG setup aligned with ${primaryTimeframe}/H1 bullish structure and closed M15 confirmation.`
          : primaryDecision === 'SELL'
            ? `Confluence (${metCount}/7) validates a structured SHORT setup aligned with ${primaryTimeframe}/H1 bearish supply and closed M15 confirmation.`
            : `${tradeSetup.decisionRationale}${h4NoticeSentence}`,
    setupStrength,
    confluenceScore: metCount,
    confluenceTotal: 7,
    conditions,
    supportingConditions: conditions.filter((c) => c.met).map((c) => c.label),
    conflictingSignals: conditions.filter((c) => !c.met).map((c) => c.label),
    isExtendedMoveWithoutRetest,
    doNotChaseFilterNote: isExtendedMoveWithoutRetest
      ? `ACTIVE OVEREXTENSION GUARD: Price > 1.65x ATR(${primaryTimeframe}) from EMA20 — waiting for mean-reversion retest.`
      : `Do-Not-Chase filter clear: price remains within acceptable structural distance of ${primaryTimeframe} EMA20 / S&R zones.`,
    preferredScenario: isBearishSetup ? bearishScenario.thenExpectation : bullishScenario.thenExpectation,
    alternativeScenario: isBearishSetup ? bullishScenario.thenExpectation : bearishScenario.thenExpectation,
    entryZoneMin: activeTradeScenario.entryZoneMin ?? tradeIdea.entryZoneMin,
    entryZoneMax: activeTradeScenario.entryZoneMax ?? tradeIdea.entryZoneMax,
    entryReferencePrice,
    stopLoss: slForOutlook,
    tp1,
    tp2,
    tp3,
    rr1,
    rr2,
    rr3,
    rr1FromCurrentSpot,
    rr1ToInvalidationFromSpot,
    invalidationLevel: invForOutlook,
    m15ConfirmationTrigger: activeTradeScenario.confirmationRequired ?? tradeIdea.confirmationTrigger,
    invalidationCondition: activeTradeScenario.invalidationReason ?? tradeIdea.invalidation,
    scenarioA: {
      label: 'Scenario A — Bullish Plan',
      bias: 'BULLISH',
      trigger: bullishScenario.ifTrigger,
      entryZone: `${formatRawPrice(tradeSetup.bullishScenario.entryZoneMin, dp)} – ${formatRawPrice(tradeSetup.bullishScenario.entryZoneMax, dp)}`,
      stopLoss: tradeSetup.bullishScenario.stopLoss,
      target: tradeSetup.bullishScenario.tp1,
      invalidation: tradeSetup.bullishScenario.invalidationReason,
    },
    scenarioB: {
      label: 'Scenario B — Bearish Plan',
      bias: 'BEARISH',
      trigger: bearishScenario.ifTrigger,
      entryZone: `${formatRawPrice(tradeSetup.bearishScenario.entryZoneMin, dp)} – ${formatRawPrice(tradeSetup.bearishScenario.entryZoneMax, dp)}`,
      stopLoss: tradeSetup.bearishScenario.stopLoss,
      target: tradeSetup.bearishScenario.tp1,
      invalidation: tradeSetup.bearishScenario.invalidationReason,
    },
    finalInstructionOneSentence:
      primaryDecision === 'BUY'
        ? `Prepare a disciplined manual LONG entry inside ${formatRawPrice(activeTradeScenario.entryZoneMin, dp)}–${formatRawPrice(activeTradeScenario.entryZoneMax, dp)} (Calc Entry ${formatRawPrice(entryReferencePrice, dp)}) with SL at ${formatRawPrice(slForOutlook, dp)} targeting ${formatRawPrice(tp1, dp)} (${rr1.toFixed(2)}R).`
        : primaryDecision === 'SELL'
          ? `Prepare a disciplined manual SHORT entry inside ${formatRawPrice(activeTradeScenario.entryZoneMin, dp)}–${formatRawPrice(activeTradeScenario.entryZoneMax, dp)} (Calc Entry ${formatRawPrice(entryReferencePrice, dp)}) with SL at ${formatRawPrice(slForOutlook, dp)} targeting ${formatRawPrice(tp1, dp)} (${rr1.toFixed(2)}R).`
          : `Stand aside (WAIT) and monitor ${formatRawPrice(nearerIsRes ? primaryResistance : primarySupport, dp)} (${primaryTimeframe}) until closed confirmation triggers.`,
  };

  // Surveillance Repair: Extract REAL monitored analytical entry zones from verified historical Module 2 auto zones
  // (or verified legacy historical zones when autoZones is empty). Never invent synthetic zones in price discovery.
  const monitoredEntryZones: MonitoredAnalyticalEntryZone[] = [];
  if (isDataReliable) {
    const verifiedAutoZones = safeAutoZones
      .filter((z) => z.status !== 'BROKEN')
      .sort((a, b) => Math.abs(price - a.centerPrice) - Math.abs(price - b.centerPrice))
      .slice(0, 6);

    if (verifiedAutoZones.length > 0) {
      for (const z of verifiedAutoZones) {
        const isBuyZone = z.currentType === 'SUPPORT';
        const refScenario = isBuyZone ? tradeSetup.bullishScenario : tradeSetup.bearishScenario;
        const interaction = evaluateZoneInteraction(
          z.centerPrice,
          z.currentType,
          primaryCandles,
          price,
          Math.max(z.thickness * 0.5, atrH4 * 0.35)
        );
        const zSl = isBuyZone
          ? Math.max(0.01, Math.min(z.zoneLow - 0.35 * atrH4, refScenario.stopLoss))
          : Math.max(z.zoneHigh + 0.35 * atrH4, refScenario.stopLoss);
        const zTp1 = isBuyZone
          ? Math.max(z.zoneHigh + 0.8 * atrH4, refScenario.tp1)
          : Math.max(0.01, Math.min(z.zoneLow - 0.8 * atrH4, refScenario.tp1));
        const zRisk = Math.max(Math.abs(z.centerPrice - zSl), 1e-6);
        const zRr = clamp(Math.abs(zTp1 - z.centerPrice) / zRisk, 1.0, 10.0);
        const rec: 'BUY' | 'SELL' | 'WAIT' =
          interaction === 'FALSE_BREAK_WICK' ? 'WAIT' : isBuyZone ? 'BUY' : 'SELL';
        const roleWord = isBuyZone ? 'Support' : 'Resistance';
        const strengthWord =
          z.strengthLabel === 'KEY_STRUCTURAL'
            ? 'Key Structural'
            : z.strengthLabel === 'MAJOR'
              ? 'Major'
              : z.strengthLabel === 'MODERATE'
                ? 'Moderate'
                : 'Minor';

        monitoredEntryZones.push({
          id: `${instrument.symbol}_${z.id}`,
          symbol: instrument.symbol,
          tierLabel: `${z.timeframe} ${strengthWord} ${roleWord}`,
          timeframe: z.timeframe,
          zoneMin: Math.max(0.01, z.zoneLow),
          zoneMax: z.zoneHigh,
          anchorPrice: z.centerPrice,
          distancePrice: Math.abs(price - z.centerPrice),
          distancePips: Math.abs(price - z.centerPrice) * pipMult,
          recommendation: rec,
          suggestedSl: Number(zSl.toFixed(dp)),
          suggestedTp1: Number(zTp1.toFixed(dp)),
          riskReward: Number(zRr.toFixed(2)),
          interaction,
          context: `${z.timeframe} ${strengthWord} ${roleWord} (${z.visitCount} visits · Rel ${z.currentRelevance}/100 · ${z.status})`,
        });
      }
    } else {
      // Fallback ONLY to verified historical legacy S&R levels (never unproven price-discovery offsets)
      const verifiedLegacyZones = (Array.isArray(annotatedZones) ? annotatedZones : []).filter(
        (z) => !z.tierLabel.includes('Price Discovery')
      );
      for (const z of verifiedLegacyZones) {
        const halfBand = z.timeframe === 'D1' ? 0.25 * atrH4 : 0.22 * atrH4;
        const isBuyZone = z.type === 'SUPPORT';
        const zSl = isBuyZone ? Math.max(0.01, z.price - 0.45 * atrH4) : z.price + 0.45 * atrH4;
        const zTp1 = isBuyZone ? primaryResistance : primarySupport;
        const zRisk = Math.max(Math.abs(z.price - zSl), 1e-6);
        const zRr = clamp(Math.abs(zTp1 - z.price) / zRisk, 1.0, 10.0);
        const rec: 'BUY' | 'SELL' | 'WAIT' =
          z.interaction === 'FALSE_BREAK_WICK' ? 'WAIT' : isBuyZone ? 'BUY' : 'SELL';

        monitoredEntryZones.push({
          id: `${instrument.symbol}_${z.id}`,
          symbol: instrument.symbol,
          tierLabel: z.tierLabel,
          timeframe: z.timeframe,
          zoneMin: Math.max(0.01, z.price - halfBand),
          zoneMax: z.price + halfBand,
          anchorPrice: z.price,
          distancePrice: Math.abs(price - z.price),
          distancePips: Math.abs(price - z.price) * pipMult,
          recommendation: rec,
          suggestedSl: Number(zSl.toFixed(dp)),
          suggestedTp1: Number(zTp1.toFixed(dp)),
          riskReward: Number(zRr.toFixed(2)),
          interaction: z.interaction,
          context: `${z.tierLabel} (${z.timeframe}) — ${z.currentStatus}`,
        });
      }
    }
    monitoredEntryZones.sort((a, b) => a.distancePrice - b.distancePrice);
  }

  const macroDrivers = news
    .filter(
      (n) =>
        n.category === instrument.category ||
        n.title.toUpperCase().includes(instrument.symbol.split('/')[0]) ||
        n.impact === 'HIGH'
    )
    .slice(0, 4)
    .map((n) => `[${n.impact} • ${n.currency}] ${n.title}`);

  // M30 (Key Zones) & M5 (Entry Precision) — strictly UNLOADED when candles are absent
  const m30Closes = m30Candles.map((c) => c.close);
  const ema20M30 = m30Closes.length > 0 ? lastFinite(calculateEMA(m30Closes, 20), price) : price;
  const m30Bias: TimeframeBias = hasTrueM30
    ? price > ema20M30
      ? 'BULLISH'
      : price < ema20M30
        ? 'BEARISH'
        : 'NEUTRAL'
    : 'UNLOADED';

  const m5Closes = m5Candles.map((c) => c.close);
  const ema20M5 = m5Closes.length > 0 ? lastFinite(calculateEMA(m5Closes, 20), price) : price;
  const m5Bias: TimeframeBias = hasTrueM5
    ? price > ema20M5
      ? 'BULLISH'
      : price < ema20M5
        ? 'BEARISH'
        : 'NEUTRAL'
    : 'UNLOADED';

  // Derived strictly from Module 1 non-repainting causal BOS/CHoCH events (never EMA crosses)
  const bosChochSignal: 'BOS_BULLISH' | 'BOS_BEARISH' | 'CHOCH_BULLISH' | 'CHOCH_BEARISH' | 'NONE' =
    marketStructure.latestEvent?.type ?? 'NONE';

  const amdPhase: 'ACCUMULATION' | 'MANIPULATION' | 'DISTRIBUTION' | 'EXPANSION' | 'UNCLEAR' =
    isFalseBreakoutWickOnly
      ? 'MANIPULATION'
      : isGenuineBreakout
        ? 'EXPANSION'
        : structure.regime === 'CONSOLIDATING'
          ? h4Bias === 'BEARISH'
            ? 'DISTRIBUTION'
            : 'ACCUMULATION'
          : structure.regime === 'TRENDING'
            ? 'EXPANSION'
            : 'UNCLEAR';

  const amdHypothesis =
    amdPhase === 'MANIPULATION'
      ? `Hypothesis: Potential liquidity sweep / false breakout detected near ${formatRawPrice(nearerIsRes ? primaryResistance : primarySupport, dp)}. Treat as unconfirmed manipulation until a decisive ${primaryTimeframe} candle body closes back with structure.`
      : amdPhase === 'EXPANSION'
        ? `Hypothesis: Directional expansion aligned with ${structure.label} (${bosChochSignal.replace(/_/g, ' ')}). Validate continuation on pullbacks rather than chasing extended candles.`
        : amdPhase === 'ACCUMULATION'
          ? `Hypothesis: Range compression between ${formatRawPrice(primarySupport, dp)} and ${formatRawPrice(primaryResistance, dp)} suggests potential accumulation. Requires BOS close above resistance to validate.`
          : amdPhase === 'DISTRIBUTION'
            ? `Hypothesis: Upper-range supply capping below ${formatRawPrice(primaryResistance, dp)} suggests potential distribution. Requires BOS close below support to validate.`
            : `Hypothesis: Transitional market structure (${structure.label}); await clean BOS/CHOCH candle close confirmation.`;

  const amdAnalysis = {
    phase: amdPhase,
    hypothesis: amdHypothesis,
    structureValidation: `Validated against ${primaryTimeframe} ${structure.label} (${bosChochSignal === 'NONE' ? 'No confirmed BOS/CHOCH yet' : bosChochSignal.replace(/_/g, ' ')}) and EMA 20/50 alignment.`,
    bosChochSignal,
    liquiditySweepDetected: isFalseBreakoutWickOnly,
    volumeValidation: hasRealVolume
      ? `Volume check active (${primarySourceProvider} reported volume: ${volExpanding ? 'expanding above 6-bar mean' : 'moderate/below mean'}).`
      : `Volume validation unavailable (${primarySourceProvider} spot/OTC feed does not supply reliable exchange volume; relies purely on candle closes & structure).`,
  };

  const finalAssessment: 'BUY' | 'SELL' | 'WAIT' =
    primaryDecision === 'BUY' ? 'BUY' : primaryDecision === 'SELL' ? 'SELL' : 'WAIT';

  // Part 2: Unified 4-Tier Support & Resistance Hierarchy (Nearest Support, Major Support, Nearest Resistance, Major Resistance)
  const majorSupCandidate =
    intactAutoSup.find(
      (z) =>
        (z.strengthLabel === 'KEY_STRUCTURAL' || z.strengthLabel === 'MAJOR') &&
        z.id !== supportResistance.nearestSupport?.id
    ) ??
    intactAutoSup[1] ??
    supportResistance.nearestSupport ??
    null;

  const majorResCandidate =
    intactAutoRes.find(
      (z) =>
        (z.strengthLabel === 'KEY_STRUCTURAL' || z.strengthLabel === 'MAJOR') &&
        z.id !== supportResistance.nearestResistance?.id
    ) ??
    intactAutoRes[1] ??
    supportResistance.nearestResistance ??
    null;

  const mapAutoZoneToTier = (
    tier: UnifiedSRTierLevel['tier'],
    label: string,
    zone: (typeof intactAutoSup)[number] | null,
    isDiscovery: boolean,
    fallbackLegacyPrice: number | null
  ): UnifiedSRTierLevel => {
    if (zone) {
      return Object.freeze({
        tier,
        label,
        price: zone.centerPrice,
        zoneLow: zone.zoneLow,
        zoneHigh: zone.zoneHigh,
        timeframe: zone.timeframe,
        source: 'PHASE3_AUTO',
        strengthLabel: zone.strengthLabel,
        historicalRelevance: zone.historicalStrength,
        currentRelevance: zone.currentRelevance,
        status: zone.status,
        note: `${zone.visitCount} visit(s), ${zone.retestCount} retest(s) — ${zone.explanation}`,
      });
    }
    if (fallbackLegacyPrice !== null && !isDiscovery) {
      return Object.freeze({
        tier,
        label,
        price: fallbackLegacyPrice,
        zoneLow: fallbackLegacyPrice - atrH4 * 0.15,
        zoneHigh: fallbackLegacyPrice + atrH4 * 0.15,
        timeframe: primaryTimeframe,
        source: 'LEGACY_SWING',
        strengthLabel: 'MODERATE',
        historicalRelevance: null,
        currentRelevance: null,
        status: 'ACTIVE',
        note: `Legacy ${primaryTimeframe} swing boundary (no bounded Module 2 zone matched this tier).`,
      });
    }
    return Object.freeze({
      tier,
      label,
      price: null,
      zoneLow: null,
      zoneHigh: null,
      timeframe: primaryTimeframe,
      source: isDiscovery ? 'PRICE_DISCOVERY' : 'NONE',
      strengthLabel: 'NONE',
      historicalRelevance: null,
      currentRelevance: null,
      status: isDiscovery ? 'PRICE_DISCOVERY' : 'NONE',
      note: isDiscovery
        ? `No confirmed historical ${tier.includes('SUPPORT') ? 'support' : 'resistance'} in loaded ${primaryTimeframe} history (price discovery).`
        : `No distinct secondary ${tier.includes('SUPPORT') ? 'support' : 'resistance'} zone detected in loaded ${primaryTimeframe} history.`,
    });
  };

  const unifiedSR: UnifiedSRHierarchy = Object.freeze({
    sourceTimeframe: primaryTimeframe,
    nearestSupport: mapAutoZoneToTier(
      'NEAREST_SUPPORT',
      'Nearest Support',
      supportResistance.nearestSupport,
      supportResistance.downsideDiscoveryEmpty,
      legacySup[0]?.price ?? null
    ),
    majorSupport: mapAutoZoneToTier(
      'MAJOR_SUPPORT',
      'Major Support',
      majorSupCandidate,
      supportResistance.downsideDiscoveryEmpty,
      legacySup[1]?.price ?? null
    ),
    nearestResistance: mapAutoZoneToTier(
      'NEAREST_RESISTANCE',
      'Nearest Resistance',
      supportResistance.nearestResistance,
      supportResistance.overheadDiscoveryEmpty,
      legacyRes[0]?.price ?? null
    ),
    majorResistance: mapAutoZoneToTier(
      'MAJOR_RESISTANCE',
      'Major Resistance',
      majorResCandidate,
      supportResistance.overheadDiscoveryEmpty,
      legacyRes[1]?.price ?? null
    ),
    minorZoneCount: safeAutoZones.filter((z) => z.strengthLabel === 'MINOR').length,
    manualLevelCount: Array.isArray(supportResistance?.manualLevels)
      ? supportResistance.manualLevels.length
      : 0,
    isOverheadDiscovery: supportResistance.overheadDiscoveryEmpty,
    isUnderneathDiscovery: supportResistance.downsideDiscoveryEmpty,
    reconciliationNote: `Unified 4-tier ${primaryTimeframe} S&R anchored on Module 2 bounded zones (${safeAutoZones.length} auto + ${Array.isArray(supportResistance?.manualLevels) ? supportResistance.manualLevels.length : 0} isolated manual levels).`,
  });

  const shadowComparison = buildShadowComparisonReport({
    engineMode,
    primaryTimeframe,
    decimalPlaces: dp,
    referenceAtr: atrH4,
    legacyDirection: legacyStructure.direction,
    legacyRegime: legacyStructure.regime,
    legacyPrimarySupport: legacySup[0]?.price ?? null,
    legacyPrimaryResistance: legacyRes[0]?.price ?? null,
    legacyFalseBreakout: isFalseBreakoutWickOnly,
    legacyGenuineBreakout: isGenuineBreakout,
    legacyAmdPhase: amdPhase,
    legacyMtfSummary: `${primaryTimeframe} ${h4Bias} | H1 ${h1Bias} | M30 ${m30Bias} | M15 ${m15Bias}`,
    legacyTradeSetupSummary: `${tradeIdea.recommendation} (${tradeIdea.direction}) SL ${formatRawPrice(tradeIdea.stopLoss, dp)} / TP1 ${formatRawPrice(tradeIdea.tp1, dp)}`,
    legacyFinalRecommendation: finalAssessment,
    marketStructure,
    supportResistance,
    liquidity,
    amd,
    multiTimeframe,
    tradeSetup,
  });

  const tradingScenarios = buildPart6TradingScenarios({
    symbol: instrument.symbol,
    timeframe: primaryTimeframe,
    currentPrice: price,
    decimalPlaces: dp,
    category: instrument.category,
    dataReliable: isDataReliable,
    dataFreshnessLabel: `${connectionState.status} (${connectionState.lastUpdatedUtc ?? 'UTC'})`,
    operationalLabel:
      input.marketSnapshot?.price?.operationalStatusLabel ??
      (isDataReliable ? connectionState.status : 'STALE DATA'),
    atrH4: ir.atr14.value ?? atrH4,
    atrM15,
    ema20: activeRules ? ema20H4 : (ir.ema20.value ?? ema20H4),
    ema50: activeRules ? ema50H4 : (ir.ema50.value ?? ema50H4),
    marketStructure,
    supportResistance,
    liquidity,
    amd,
    multiTimeframe,
    tradeSetup,
    d1Candles: d1Candles.slice(-60),
    h4Candles: trueH4Candles.slice(-60),
    h1Candles: h1Candles.slice(-60),
    m15Candles: m15Candles.slice(-60),
    riskSettings: input.riskSettings,
    brokerSpec: input.brokerSpec,
    openTrades: input.openTrades,
    newsItems: news,
    activeStrategy,
  });

  const marketMechanics = buildMultiTimeframeMarketMechanics({
    symbol: instrument.symbol,
    decimalPlaces: dp,
    h4Candles: trueH4Candles.slice(-80),
    h1Candles: h1Candles.slice(-80),
    m15Candles: m15Candles.slice(-80),
    marketStructure,
    supportResistance,
    liquidity,
    multiTimeframe,
  });

  const orderGenerator = buildIntelligentOrderGeneratorReport({
    symbol: instrument.symbol,
    timeframe: primaryTimeframe,
    currentPrice: price,
    decimalPlaces: dp,
    category: instrument.category,
    dataReliable: isDataReliable,
    operationalLabel: isDataReliable
      ? connectionState.status === 'CACHED'
        ? 'CACHED DATA'
        : 'LIVE DATA'
      : 'STALE DATA',
    atrH4,
    atrH1,
    atrM15,
    ema20: marketStructure.indicatorReadiness.ema20.value,
    ema50: marketStructure.indicatorReadiness.ema50.value,
    marketStructure,
    supportResistance,
    liquidity,
    amd,
    multiTimeframe,
    tradeSetup,
    tradingScenarios,
    marketMechanics,
    h4Candles: trueH4Candles.slice(-80),
    h1Candles: h1Candles.slice(-80),
    m15Candles: m15Candles.slice(-80),
    riskSettings: input.riskSettings,
    brokerSpec: input.brokerSpec ?? undefined,
    openTrades: input.openTrades,
    externalPendingOrders: input.externalPendingOrders,
    opportunityMode: input.opportunityMode ?? 'AGGRESSIVE',
    activeStrategy,
    previewStrategy: input.previewStrategy ?? null,
  });

  const activeStrategyInfo: ActiveStrategyRuntimeInfo | undefined = activeStrategy
    ? Object.freeze({
        deploymentId: activeStrategy.deploymentId,
        strategyId: activeStrategy.strategyId,
        strategyName: activeStrategy.strategyName,
        strategyVersion: activeStrategy.strategyVersion,
        activatedAtUtc: activeStrategy.activatedAtUtc,
        isDefaultV0Control: activeStrategy.isDefaultV0Control,
        minRiskReward: activeStrategy.rulesSnapshot.minRiskReward,
        targetRMultiple: activeStrategy.rulesSnapshot.targetRMultiple,
        emaFastPeriod: activeStrategy.rulesSnapshot.emaFastPeriod,
        emaSlowPeriod: activeStrategy.rulesSnapshot.emaSlowPeriod,
        emaEnforcement: activeStrategy.rulesSnapshot.emaEnforcement,
        stopLossAtrBuffer: activeStrategy.rulesSnapshot.stopLossAtrBuffer,
        liquiditySweepMode: activeStrategy.rulesSnapshot.liquiditySweepMode,
        entryConfirmation: activeStrategy.rulesSnapshot.entryConfirmation,
        srMode: activeStrategy.rulesSnapshot.srMode,
        srProximityAtr: activeStrategy.rulesSnapshot.srProximityAtr,
        newsRestriction: activeStrategy.rulesSnapshot.newsRestriction,
        parameterSummary: formatStrategyRulesParameterList(activeStrategy.rulesSnapshot)
          .map((p) => `${p.label}: ${p.value}`)
          .join(' | '),
      })
    : undefined;

  const intelligence: Phase3IntelligenceSnapshot = {
    parameterVersion: ANALYTICAL_PARAMETER_VERSION,
    generatedAtUtc: generatedIso,
    provenance,
    indicatorReadiness,
    unifiedSR,
    context: input.analysisContext ?? {
      requestId: 0,
      symbol: instrument.symbol,
      timeframe: input.activeTimeframe ?? primaryTimeframe,
      primaryProvider: primarySourceProvider,
      parameterVersion: ANALYTICAL_PARAMETER_VERSION,
      manualLevelsVersion,
      newsDataVersion,
    },
    activeStrategy: activeStrategyInfo,
    marketStructure,
    supportResistance,
    liquidity,
    amd,
    multiTimeframe,
    tradeSetup,
    tradingScenarios,
    marketMechanics,
    orderGenerator,
    shadowComparison,
  };

  const primaryApiInterval = TIMEFRAME_SPECS[primaryTimeframe]?.apiInterval ?? '1day';
  const resolvedMarketSnapshot: MarketSnapshotReport =
    input.marketSnapshot ??
    buildMarketSnapshot({
      symbol: instrument.symbol,
      activeTimeframe: input.activeTimeframe ?? primaryTimeframe,
      preferredProvider: primarySourceProvider,
      connectionState,
      seriesCache: {
        ...(primaryCandles.length > 0
          ? {
              [`${instrument.symbol}_${primaryApiInterval}`]: {
                symbol: instrument.symbol,
                interval: primaryApiInterval,
                provider: primarySourceProvider,
                candles: primaryCandles,
                fetchedAtMillis: connectionState.lastUpdatedEpochMillis ?? Date.now(),
                fetchedAtUtc: connectionState.lastUpdatedUtc ?? new Date().toISOString().slice(11, 19),
                currencyBase: connectionState.currencyBase,
                currencyQuote: connectionState.currencyQuote,
                instrumentType: connectionState.instrumentType,
                fromCache: connectionState.status === 'CACHED',
              },
            }
          : {}),
        ...(trueH4Candles.length > 0
          ? {
              [`${instrument.symbol}_4h`]: {
                symbol: instrument.symbol,
                interval: '4h',
                provider: trueH4Candles[trueH4Candles.length - 1]?.provider ?? primarySourceProvider,
                candles: trueH4Candles,
                fetchedAtMillis: connectionState.lastUpdatedEpochMillis ?? Date.now(),
                fetchedAtUtc: connectionState.lastUpdatedUtc ?? new Date().toISOString().slice(11, 19),
                currencyBase: connectionState.currencyBase,
                currencyQuote: connectionState.currencyQuote,
                instrumentType: connectionState.instrumentType,
                fromCache: connectionState.status === 'CACHED',
              },
            }
          : {}),
        ...(h1Candles.length > 0
          ? {
              [`${instrument.symbol}_1h`]: {
                symbol: instrument.symbol,
                interval: '1h',
                provider: primarySourceProvider,
                candles: h1Candles,
                fetchedAtMillis: connectionState.lastUpdatedEpochMillis ?? Date.now(),
                fetchedAtUtc: connectionState.lastUpdatedUtc ?? new Date().toISOString().slice(11, 19),
                currencyBase: connectionState.currencyBase,
                currencyQuote: connectionState.currencyQuote,
                instrumentType: connectionState.instrumentType,
                fromCache: connectionState.status === 'CACHED',
              },
            }
          : {}),
        ...(m30Candles.length > 0
          ? {
              [`${instrument.symbol}_30min`]: {
                symbol: instrument.symbol,
                interval: '30min',
                provider: primarySourceProvider,
                candles: m30Candles,
                fetchedAtMillis: connectionState.lastUpdatedEpochMillis ?? Date.now(),
                fetchedAtUtc: connectionState.lastUpdatedUtc ?? new Date().toISOString().slice(11, 19),
                currencyBase: connectionState.currencyBase,
                currencyQuote: connectionState.currencyQuote,
                instrumentType: connectionState.instrumentType,
                fromCache: connectionState.status === 'CACHED',
              },
            }
          : {}),
        ...(m15Candles.length > 0
          ? {
              [`${instrument.symbol}_15min`]: {
                symbol: instrument.symbol,
                interval: '15min',
                provider: primarySourceProvider,
                candles: m15Candles,
                fetchedAtMillis: connectionState.lastUpdatedEpochMillis ?? Date.now(),
                fetchedAtUtc: connectionState.lastUpdatedUtc ?? new Date().toISOString().slice(11, 19),
                currencyBase: connectionState.currencyBase,
                currencyQuote: connectionState.currencyQuote,
                instrumentType: connectionState.instrumentType,
                fromCache: connectionState.status === 'CACHED',
              },
            }
          : {}),
        ...(m5Candles.length > 0
          ? {
              [`${instrument.symbol}_5min`]: {
                symbol: instrument.symbol,
                interval: '5min',
                provider: primarySourceProvider,
                candles: m5Candles,
                fetchedAtMillis: connectionState.lastUpdatedEpochMillis ?? Date.now(),
                fetchedAtUtc: connectionState.lastUpdatedUtc ?? new Date().toISOString().slice(11, 19),
                currencyBase: connectionState.currencyBase,
                currencyQuote: connectionState.currencyQuote,
                instrumentType: connectionState.instrumentType,
                fromCache: connectionState.status === 'CACHED',
              },
            }
          : {}),
        ...(d1Candles.length > 0
          ? {
              [`${instrument.symbol}_1day`]: {
                symbol: instrument.symbol,
                interval: '1day',
                provider: d1Candles[d1Candles.length - 1]?.provider ?? primarySourceProvider,
                candles: d1Candles,
                fetchedAtMillis: connectionState.lastUpdatedEpochMillis ?? Date.now(),
                fetchedAtUtc: connectionState.lastUpdatedUtc ?? new Date().toISOString().slice(11, 19),
                currencyBase: connectionState.currencyBase,
                currencyQuote: connectionState.currencyQuote,
                instrumentType: connectionState.instrumentType,
                fromCache: connectionState.status === 'CACHED',
              },
            }
          : {}),
      },
    });

  const h4FrameSummary = multiTimeframe.frames.H4;
  const h4EffectiveBias: TimeframeBias = hasTrueH4
    ? primaryTimeframe === 'H4'
      ? h4Bias
      : h4FrameSummary.trendDirection
    : 'UNLOADED';
  const h4BarCount = primaryTimeframe === 'H4' ? primaryCandles.length : trueH4Candles.length;

  return {
    symbol: instrument.symbol,
    generatedAtUtc: `${new Date().toISOString().slice(11, 19)} UTC`,
    isDataReliable,
    dataReliabilityNote,
    currentPrice: resolvedMarketSnapshot.price.price ?? price,
    changePercent24h:
      resolvedMarketSnapshot.dailyChange.percentChange ??
      (instrument.hasVerifiedDailyChange ? instrument.changePercent24h : 0),
    atrH4,
    atrH1,
    atrM15,
    overallOutlook: h4Bias,
    controllingParty,
    executiveNarrative,
    recentSixBarSummary,
    structureDirection: structure.direction,
    marketRegime: structure.regime,
    multiCandleStructureLabel: structure.label,
    structureReasoning: structure.reasoning,
    nextResistance,
    primaryResistance,
    primarySupport,
    nextSupport,
    hasHistoricalOverheadResistance,
    hasHistoricalUnderneathSupport,
    annotatedZones,
    breakoutVerdict,
    isFalseBreakoutWickOnly,
    isGenuineBreakout,
    breakoutChecklist,
    h4Summary: {
      bias: h4EffectiveBias,
      isLoaded: hasTrueH4,
      narrative: hasTrueH4
        ? primaryTimeframe === 'H4'
          ? `H4 primary direction (${primarySourceProvider}, ${h4BarCount} bars) shows ${structure.label} with ATR(14) at ${formatRawPrice(atrH4, dp)}. Key range: ${formatRawPrice(primarySupport, dp)} – ${formatRawPrice(primaryResistance, dp)}.`
          : `H4 primary direction (${h4FrameSummary.provider}, ${h4BarCount} bars) tracks ${h4EffectiveBias.toLowerCase()} bias (${h4FrameSummary.structureSummary}).`
        : 'H4 data unavailable – broader daily analysis is being displayed separately.',
    },
    h1Summary: {
      bias: h1Bias,
      isLoaded: hasTrueH1,
      narrative: hasTrueH1
        ? `H1 intermediate structure (Twelve Data, ${h1Candles.length} bars) tracks ${h1Bias.toLowerCase()} bias around EMA20 ${formatRawPrice(ema20H1, dp)} and pivot ${formatRawPrice(h1Sup, dp)} – ${formatRawPrice(h1Res, dp)}.`
        : `H1 intraday candles not yet loaded from Twelve Data — no inherited bias assigned.`,
    },
    m30Summary: {
      bias: m30Bias,
      isLoaded: hasTrueM30,
      narrative: hasTrueM30
        ? `M30 trading zones (Twelve Data, ${m30Candles.length} bars) show ${m30Bias.toLowerCase()} control vs M30 EMA20 (${formatRawPrice(ema20M30, dp)}) between ${formatRawPrice(h1Sup, dp)} and ${formatRawPrice(h1Res, dp)}.`
        : `M30 trading zone candles not yet loaded from Twelve Data — no inherited bias assigned.`,
    },
    m15Summary: {
      bias: m15Bias,
      isLoaded: hasTrueM15,
      narrative: hasTrueM15
        ? confirmationsM15.length > 0
          ? `M15 confirmation (Twelve Data, ${m15Candles.length} bars) detected ${confirmationsM15[0].patternName} near ${formatRawPrice(confirmationsM15[0].price, dp)}.`
          : `M15 confirmation (Twelve Data, ${m15Candles.length} bars) tracks ${m15Bias.toLowerCase()} bias; awaiting clean rejection candle near ${formatRawPrice(m15Sup, dp)} before triggering entry.`
        : `M15 intraday candles not yet loaded from Twelve Data — no inherited bias assigned.`,
    },
    m5Summary: {
      bias: m5Bias,
      isLoaded: hasTrueM5,
      narrative: hasTrueM5
        ? `M5 entry precision (Twelve Data, ${m5Candles.length} bars) tracks ${m5Bias.toLowerCase()} micro-momentum around EMA20 (${formatRawPrice(ema20M5, dp)}).`
        : `M5 entry precision candles not yet loaded from Twelve Data — no inherited bias assigned.`,
    },
    amdAnalysis,
    primaryTimeframe,
    primarySourceProvider,
    contextualConfirmations,
    emaFilter,
    strongerEvidence,
    bullishScenario,
    bearishScenario,
    tradeIdea,
    momentumAssessment: volumeAvailable
      ? volExpanding
        ? `Reported volume participation (${primarySourceProvider}) is expanding relative to the 6-bar ${primaryTimeframe} baseline, confirming active liquidity.`
        : `Reported volume participation (${primarySourceProvider}) remains moderate; wait for decisive body expansion.`
      : `${primarySourceProvider} does not supply exchange volume for OTC spot ${instrument.symbol}; momentum assessment relies strictly on real ${primaryTimeframe} price range and EMA 20/50 slope (not interpreted as zero participation).`,
    otcVolumeDisclaimer:
      'Dual-Provider Data Transparency: MetalflowAPI supplies spot precious metals prices & daily historical records; Twelve Data supplies intraday OHLC candles where permitted by subscription. Volume analysis is disabled whenever reliable exchange volume is unavailable.',
    macroDrivers:
      macroDrivers.length > 0
        ? macroDrivers
        : ['Monitor US Treasury yields (US10Y), DXY flows, and upcoming central bank rate communications.'],
    finalAssessment,
    finalVerdictRationale: finalOutlook.decisionRationale,
    keyAlertLevel: nearerIsRes ? primaryResistance : primarySupport,
    finalOutlook,
    monitoredEntryZones,
    intelligence,
    marketSnapshot: resolvedMarketSnapshot,
  };
}

import type {
  CandleStick,
  EconomicNews,
  MarketBias,
  MarketCategory,
  MarketProviderName,
  RiskSettings,
  TimeframeCode,
} from '../../types/argon';
import {
  calculatePositionSize,
  computeSharedRiskReward,
  formatRawPrice,
} from '../calculations';
import { evaluateGoldNewsRelevance } from '../newsRelevanceFilter';
import {
  ANALYTICAL_PARAMETER_VERSION,
  type AmdAnalysis,
  type ConfluenceCheckItem,
  type ConfluenceCheckStatus,
  type ConfluenceTier,
  type DirectionalSetupScenario,
  type ElevenPointScenarioBrief,
  type EvidenceItem,
  type LiquidityAnalysis,
  type MarketStructureAnalysis,
  type MultiTimeframeAnalysis,
  type NewsCalendarStatus,
  type NewsExecutionPosture,
  type NewsRiskAssessment,
  type NewsRiskRegime,
  type OpportunityClassification,
  type PrimaryIndicatorsReadinessReport,
  type SetupOpportunityStatus,
  type StageBriefItem,
  type StructuredElevenPointRecommendation,
  type SupportResistanceAnalysis,
  type TradeDecisionClassification,
  type TradeRiskCheckItem,
  type TradeSetupEvaluation,
  type VerifiedNewsRiskItem,
  type WaitDiagnosis,
  type WaitRejectionReasonCode,
} from './types';
import type { ActiveStrategyDeploymentRecord } from '../strategyLab/types';

export interface TradeSetupEngineInput {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly currentPrice: number;
  readonly decimalPlaces: number;
  readonly category: MarketCategory;
  readonly provider: MarketProviderName | 'MIXED_REJECTED' | 'UNKNOWN';
  readonly dataReliable: boolean;
  readonly dataFreshnessLabel: string;
  readonly atr14: number;
  readonly ema20: number;
  readonly ema50: number;
  readonly indicatorReadiness?: PrimaryIndicatorsReadinessReport;
  readonly marketStructure: MarketStructureAnalysis;
  readonly supportResistance: SupportResistanceAnalysis;
  readonly liquidity: LiquidityAnalysis;
  readonly amd: AmdAnalysis;
  readonly multiTimeframe: MultiTimeframeAnalysis;
  readonly news: ReadonlyArray<EconomicNews>;
  readonly riskSettings?: RiskSettings;
  readonly manualLevelsVersion?: string;
  readonly newsDataVersion?: string;
  /** Optional strictly causal recent closed candles from the active timeframe for H4/H1 entry confirmation when M15 is unloaded. */
  readonly recentCandles?: ReadonlyArray<CandleStick>;
  /** Optional M15 and H1 candle series for lower-timeframe close confirmation and intermediate S&R obstruction checks. */
  readonly h1Candles?: ReadonlyArray<CandleStick>;
  readonly m15Candles?: ReadonlyArray<CandleStick>;
  /** Calibration mode: default 'CALIBRATED'; 'BASELINE' replays pre-calibration strict rules for backtest comparison. */
  readonly calibrationMode?: 'CALIBRATED' | 'BASELINE';
  /** Active deployed Strategy Manager configuration governing SL buffer, targets, and R:R gates. */
  readonly activeStrategy?: ActiveStrategyDeploymentRecord | null;
}

const ACTIVE_SHOCK_REGEX =
  /\b(breaking|flash|emergency|surprise|halts?|missile|war escalat|bank failure|plunge|surge|spike|shock)\b/i;

const IMMINENT_CALENDAR_REGEX = /\b(today|now|imminent|in \d+ min|minutes?)\b/i;

const REJECTION_REASON_LABELS: Readonly<Record<WaitRejectionReasonCode, string>> = Object.freeze({
  INSUFFICIENT_DATA: 'Insufficient or Unreliable Data',
  UNCLEAR_STRUCTURE: 'Unclear / Ranging Market Structure',
  GENUINE_MTF_CONFLICT: 'Genuine Multi-Timeframe Conflict',
  MISSING_ENTRY_CONFIRMATION: 'Missing Entry Confirmation',
  EXTENDED_OR_NO_ZONE: 'Price Extended / No Key Zone Proximity',
  POOR_RISK_REWARD: 'Poor Risk-to-Reward Geometry',
  SETUP_INVALIDATED: 'Setup Invalidated Beyond Structure',
  ACTIVE_NEWS_RESTRICTION: 'Active High-Impact Event Restriction',
  BALANCED_TWO_WAY_EVIDENCE: 'Balanced Bullish vs. Bearish Evidence',
});

export function getWaitRejectionReasonLabel(code: WaitRejectionReasonCode): string {
  return REJECTION_REASON_LABELS[code] ?? code.replace(/_/g, ' ');
}

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function roundPrice(v: number, dp: number): number {
  const factor = Math.pow(10, Math.min(6, Math.max(0, dp)));
  return Math.round(v * factor) / factor;
}

function getLastSwingBySide(
  ms: MarketStructureAnalysis,
  side: 'HIGH' | 'LOW'
) {
  for (let i = ms.swings.length - 1; i >= 0; i--) {
    if (ms.swings[i].side === side) return ms.swings[i];
  }
  return null;
}

function formatOpportunityLabel(cls: OpportunityClassification): string {
  switch (cls) {
    case 'CONFIRMED_SETUP':
      return 'Confirmed Setup';
    case 'DEVELOPING_SETUP':
      return 'Developing Setup';
    case 'NO_VALID_SETUP':
      return 'No Valid Setup';
  }
}

function formatNewsRegimeLabel(regime: NewsRiskRegime): string {
  switch (regime) {
    case 'NORMAL':
      return 'Normal News Conditions';
    case 'ELEVATED_VOLATILITY':
      return 'Elevated Volatility Risk';
    case 'HIGH_IMPACT_APPROACHING':
      return 'High-Impact Event Approaching';
    case 'ACTIVE_RESTRICTION':
      return 'Active Event Trading Restriction';
  }
}

function formatNewsExecutionGuidance(posture: NewsExecutionPosture): string {
  switch (posture) {
    case 'PROCEED_NORMAL':
      return 'Proceed normally with standard position sizing and structural stops.';
    case 'CAUTION':
      return 'Exercise caution: expect elevated post-release spreads and intraday whipsaw; verify closed-candle fills.';
    case 'REDUCE_EXPOSURE':
      return 'Reduce exposure (e.g., 50% size) or tighten confirmation ahead of the approaching scheduled macro release.';
    case 'AVOID_EXECUTION':
      return 'Temporarily avoid new execution during active shock/event window; technical levels remain intact for post-event reassessment.';
  }
}

/**
 * 4-Tier Non-Destructive Gold & Macro News Risk Assessment.
 * Separates Normal, Elevated Volatility, High-Impact Approaching, and Active Trading Restriction
 * so routine or already-released wires never erase technical analysis.
 */
function assessNewsRisk(
  news: ReadonlyArray<EconomicNews>,
  mode: 'CALIBRATED' | 'BASELINE'
): NewsRiskAssessment {
  if (!Array.isArray(news) || news.length === 0) {
    return Object.freeze({
      hasVerifiedData: false,
      newsUnavailableBanner: true,
      calendarStatus: 'UNAVAILABLE',
      hasStructuredCalendar: false,
      calendarStatusMessage:
        'CALENDAR & NEWS DATA UNAVAILABLE: Neither a structured economic calendar nor macro news RSS headlines are loaded. Event risk has NOT been verified.',
      filteredOutCount: 0,
      freshnessLabel: 'NEWS DATA UNAVAILABLE — no verified economic or gold headlines loaded',
      riskLevel: 'LOW',
      regime: 'NORMAL' as NewsRiskRegime,
      regimeLabel: formatNewsRegimeLabel('NORMAL'),
      executionPosture: 'PROCEED_NORMAL' as NewsExecutionPosture,
      executionGuidance:
        'Structured economic calendar and RSS wire unavailable — verify upcoming US CPI, FOMC, and NFP release times manually before executing.',
      underlyingTechnicalDecision: null,
      vetoApplied: false,
      vetoReason: null,
      scheduledEvents: Object.freeze([]),
      releasedData: Object.freeze([]),
      breakingNews: Object.freeze([]),
      generalCommentary: Object.freeze([]),
      goldImpactSummary:
        'NEWS & CALENDAR DATA UNAVAILABLE: No verified economic releases or gold-relevant macro headlines are currently loaded. Event risk has NOT been verified — check an institutional calendar before placing trades.',
      disclaimer:
        'News assessment strictly reflects verified RSS/calendar items that pass the XAU/USD macro relevance filter. Unrelated lifestyle/personal-finance stories are excluded and unverified events are never fabricated.',
    });
  }

  const scheduledEvents: VerifiedNewsRiskItem[] = [];
  const releasedData: VerifiedNewsRiskItem[] = [];
  const breakingNews: VerifiedNewsRiskItem[] = [];
  const generalCommentary: VerifiedNewsRiskItem[] = [];
  let filteredOutCount = 0;

  for (const item of news) {
    const evalResult = evaluateGoldNewsRelevance({
      title: item.title,
      summary: item.summary,
      isCalendarEvent: item.isCalendarEvent,
      explicitImpact: item.impact,
    });

    if (!evalResult.relevant) {
      filteredOutCount += 1;
      continue;
    }

    const record: VerifiedNewsRiskItem = Object.freeze({
      id: item.id,
      title: item.title,
      source: item.source,
      publishedAt: item.publishedTime,
      eventDateLabel: evalResult.eventDateLabel,
      impact: evalResult.impact,
      category: evalResult.category,
      currencyOrAsset: evalResult.currencyOrAsset,
      goldRelevance: evalResult.relevanceReason,
      freshnessLabel: `Published ${item.publishedTime}${evalResult.eventDateLabel ? ` · Event ref: ${evalResult.eventDateLabel}` : ''}`,
      url: item.url,
    });

    if (evalResult.category === 'SCHEDULED_ECONOMIC') {
      scheduledEvents.push(record);
    } else if (evalResult.category === 'RELEASED_DATA') {
      releasedData.push(record);
    } else if (evalResult.category === 'BREAKING_NEWS') {
      breakingNews.push(record);
    } else {
      generalCommentary.push(record);
    }
  }

  const totalRelevant =
    scheduledEvents.length + releasedData.length + breakingNews.length + generalCommentary.length;

  if (totalRelevant === 0) {
    return Object.freeze({
      hasVerifiedData: false,
      newsUnavailableBanner: true,
      calendarStatus: 'UNAVAILABLE',
      hasStructuredCalendar: false,
      calendarStatusMessage:
        'CALENDAR & MACRO WIRE UNAVAILABLE: Filtered out unrelated articles; structured economic calendar data is absent and event risk has NOT been verified.',
      filteredOutCount,
      freshnessLabel: `NEWS DATA UNAVAILABLE (${filteredOutCount} irrelevant wire item(s) filtered out)`,
      riskLevel: 'LOW',
      regime: 'NORMAL' as NewsRiskRegime,
      regimeLabel: formatNewsRegimeLabel('NORMAL'),
      executionPosture: 'PROCEED_NORMAL' as NewsExecutionPosture,
      executionGuidance:
        'No relevant gold/macro events or structured calendar data loaded — verify institutional economic calendar manually before execution.',
      underlyingTechnicalDecision: null,
      vetoApplied: false,
      vetoReason: null,
      scheduledEvents: Object.freeze([]),
      releasedData: Object.freeze([]),
      breakingNews: Object.freeze([]),
      generalCommentary: Object.freeze([]),
      goldImpactSummary: `NEWS & CALENDAR UNAVAILABLE: ${filteredOutCount} wire headline(s) were rejected as unrelated to XAU/USD, USD, Fed policy, inflation, yields, or macro risk, and no structured calendar is attached. Event risk has NOT been verified.`,
      disclaimer:
        'Irrelevant consumer/lifestyle headlines are automatically filtered out. No fabricated macro events are shown.',
    });
  }

  const allActive = [...scheduledEvents, ...releasedData, ...breakingNews];
  const highScheduled = scheduledEvents.filter((e) => e.impact === 'HIGH');
  const highReleased = releasedData.filter((e) => e.impact === 'HIGH');
  const highBreaking = breakingNews.filter((e) => e.impact === 'HIGH');
  const mediumCount = allActive.filter((e) => e.impact === 'MEDIUM').length;

  const hasUrgentShockWire = highBreaking.some((item) => ACTIVE_SHOCK_REGEX.test(item.title));
  const hasImminentScheduledHigh = highScheduled.some(
    (item) =>
      IMMINENT_CALENDAR_REGEX.test(item.eventDateLabel ?? '') ||
      IMMINENT_CALENDAR_REGEX.test(item.title)
  );

  // 4-Tier Regime Classification
  let regime: NewsRiskRegime;
  let executionPosture: NewsExecutionPosture;

  if (highBreaking.length >= 2 || hasUrgentShockWire || hasImminentScheduledHigh) {
    regime = 'ACTIVE_RESTRICTION';
    executionPosture = 'AVOID_EXECUTION';
  } else if (highScheduled.length >= 1) {
    regime = 'HIGH_IMPACT_APPROACHING';
    executionPosture = 'REDUCE_EXPOSURE';
  } else if (
    highReleased.length >= 1 ||
    highBreaking.length === 1 ||
    mediumCount >= 2 ||
    scheduledEvents.length >= 1
  ) {
    regime = 'ELEVATED_VOLATILITY';
    executionPosture = 'CAUTION';
  } else {
    regime = 'NORMAL';
    executionPosture = 'PROCEED_NORMAL';
  }

  // Backward-compatible 3-level riskLevel:
  // In BASELINE mode, keep the old overly-broad HIGH rule so backtests measure true delta.
  const riskLevel: 'LOW' | 'ELEVATED' | 'HIGH' =
    mode === 'BASELINE'
      ? highScheduled.length >= 1 || highReleased.length >= 1 || highBreaking.length >= 2
        ? 'HIGH'
        : highBreaking.length === 1 || mediumCount >= 2 || scheduledEvents.length >= 1
          ? 'ELEVATED'
          : 'LOW'
      : regime === 'ACTIVE_RESTRICTION'
        ? 'HIGH'
        : regime === 'HIGH_IMPACT_APPROACHING' || regime === 'ELEVATED_VOLATILITY'
          ? 'ELEVATED'
          : 'LOW';

  const topItems = [...scheduledEvents, ...releasedData, ...breakingNews, ...generalCommentary];
  const freshnessLabel = topItems[0]
    ? `Latest verified macro item: ${topItems[0].source} (${topItems[0].publishedAt})${filteredOutCount > 0 ? ` · ${filteredOutCount} irrelevant filtered` : ''}`
    : `Verified feed active (${totalRelevant} relevant item(s))`;

  const hasStructuredCalendar = scheduledEvents.length > 0 || releasedData.length > 0;
  const calendarStatus: NewsCalendarStatus = hasStructuredCalendar
    ? 'VERIFIED_CALENDAR'
    : 'RSS_ONLY_UNVERIFIED_CALENDAR';
  const calendarStatusMessage = hasStructuredCalendar
    ? `Structured economic calendar releases loaded (${scheduledEvents.length} scheduled, ${releasedData.length} released).`
    : 'RSS headlines only: structured economic calendar data is unavailable, so scheduled high-impact event risk has NOT been fully verified.';

  const goldImpactSummary =
    regime === 'ACTIVE_RESTRICTION'
      ? `Active event trading restriction: ${highBreaking.length} breaking shock wire(s) / ${highScheduled.length} imminent high-impact event(s). Top catalyst: "${topItems[0]?.title ?? 'Macro catalyst'}". Temporarily avoid new execution while preserving technical structure.`
      : regime === 'HIGH_IMPACT_APPROACHING'
        ? `High-impact scheduled catalyst approaching (${highScheduled.length} event(s), e.g., "${highScheduled[0]?.title ?? topItems[0]?.title ?? 'Macro release'}"). Technical setups remain valid — reduce position exposure and tighten confirmation.`
        : regime === 'ELEVATED_VOLATILITY'
          ? `Elevated volatility backdrop (${highReleased.length} released high-impact data, ${highBreaking.length} breaking wire, ${mediumCount} medium catalysts). Technical setups remain valid with spread/whipsaw caution.`
          : hasStructuredCalendar
            ? `Normal macro news conditions across ${totalRelevant} verified gold/USD item(s); no imminent high-impact FOMC/CPI/NFP restriction detected.`
            : `RSS Headlines Only (${totalRelevant} gold/USD headline(s), ${generalCommentary.length} commentary): structured economic calendar unavailable — check scheduled FOMC/CPI/NFP times externally.`;

  return Object.freeze({
    hasVerifiedData: true,
    newsUnavailableBanner: false,
    calendarStatus,
    hasStructuredCalendar,
    calendarStatusMessage,
    filteredOutCount,
    freshnessLabel,
    riskLevel,
    regime,
    regimeLabel: formatNewsRegimeLabel(regime),
    executionPosture,
    executionGuidance: formatNewsExecutionGuidance(executionPosture),
    underlyingTechnicalDecision: null,
    vetoApplied: false,
    vetoReason: null,
    scheduledEvents: Object.freeze(scheduledEvents.slice(0, 6)),
    releasedData: Object.freeze(releasedData.slice(0, 6)),
    breakingNews: Object.freeze(breakingNews.slice(0, 6)),
    generalCommentary: Object.freeze(generalCommentary.slice(0, 6)),
    goldImpactSummary,
    disclaimer:
      'Derived strictly from verified RSS/calendar items passing the XAU/USD macro filter, keeping publication date separate from event dates. High news risk flags execution posture without erasing technical setups.',
  });
}

function getSetupExpiryMs(timeframe: TimeframeCode): number {
  switch (timeframe) {
    case 'D1':
      return 72 * 3_600_000;
    case 'H4':
      return 24 * 3_600_000;
    case 'H1':
      return 12 * 3_600_000;
    case 'M30':
      return 8 * 3_600_000;
    case 'M15':
      return 6 * 3_600_000;
    default:
      return 24 * 3_600_000;
  }
}

/**
 * Strictly causal closed-candle price-action confirmation check.
 * Prioritizes closed M15 candles (`isComplete !== false`) for retest / failed reclaim / displacement,
 * clearly distinguishes forming bars from completed bars, and never confirms solely on a liquidity sweep.
 */
function evaluateClosedBarEntryConfirmation(params: {
  direction: 'BUY' | 'SELL';
  recentCandles?: ReadonlyArray<CandleStick>;
  m15Candles?: ReadonlyArray<CandleStick>;
  m15Status?: 'CONFIRMED' | 'DEVELOPING' | 'CONFLICTING' | 'UNLOADED';
  entryZoneMin: number;
  entryZoneMax: number;
  safeAtr: number;
  marketStructure: MarketStructureAnalysis;
}): { confirmed: boolean; detail: string } {
  const {
    direction,
    recentCandles,
    m15Candles,
    m15Status,
    entryZoneMin,
    entryZoneMax,
    safeAtr,
    marketStructure,
  } = params;
  const isBuy = direction === 'BUY';

  const evalBars = (
    bars: ReadonlyArray<CandleStick> | undefined,
    tfLabel: string,
    zoneTol: number
  ): { confirmed: boolean; detail: string } => {
    const raw = Array.isArray(bars) ? bars : [];
    const lastRaw = raw[raw.length - 1] ?? null;
    const formingPresent = Boolean(lastRaw && lastRaw.isComplete === false);
    const confirmedBars = raw.filter((c) => c && c.isComplete !== false && Number.isFinite(c.close));
    const lastBar = confirmedBars[confirmedBars.length - 1] ?? null;
    const prevBar = confirmedBars[confirmedBars.length - 2] ?? null;

    if (!lastBar) {
      return {
        confirmed: false,
        detail: formingPresent
          ? `Live ${tfLabel} bar is still forming (unclosed); waiting for candle close.`
          : `No completed ${tfLabel} candles loaded.`,
      };
    }

    const range = Math.max(lastBar.high - lastBar.low, 1e-6);
    const body = Math.abs(lastBar.close - lastBar.open);
    const bodyRatio = body / range;
    const upperWick = lastBar.high - Math.max(lastBar.open, lastBar.close);
    const lowerWick = Math.min(lastBar.open, lastBar.close) - lastBar.low;
    const closePos = (lastBar.close - lastBar.low) / range;

    if (isBuy) {
      const touchedZone =
        lastBar.low <= entryZoneMax + zoneTol && lastBar.close >= entryZoneMin - safeAtr * 0.25;
      const bullishRejection = touchedZone && lowerWick / range >= 0.32 && closePos >= 0.52;
      const bullishFailedBreakdownReclaim =
        prevBar !== null &&
        prevBar.low < entryZoneMin &&
        lastBar.close > prevBar.high &&
        lastBar.close >= entryZoneMin;
      const bullishDisplace =
        lastBar.close > lastBar.open &&
        bodyRatio >= 0.42 &&
        closePos >= 0.6 &&
        (!prevBar || lastBar.close > (prevBar.open + prevBar.close) / 2);

      if (bullishFailedBreakdownReclaim) {
        return {
          confirmed: true,
          detail: `Completed ${tfLabel} candle reclaimed zone after failed breakdown (closed ${lastBar.close.toFixed(2)} above prior bar high).`,
        };
      }
      if (bullishRejection) {
        return {
          confirmed: true,
          detail: `Completed ${tfLabel} bullish rejection bar defended demand zone (lower wick ${Math.round((lowerWick / range) * 100)}%, close ${Math.round(closePos * 100)}%).`,
        };
      }
      if (bullishDisplace && lastBar.close >= entryZoneMin) {
        return {
          confirmed: true,
          detail: `Completed ${tfLabel} bullish displacement close (body ${Math.round(bodyRatio * 100)}% of range) holding above support.`,
        };
      }
    } else {
      const touchedZone =
        lastBar.high >= entryZoneMin - zoneTol && lastBar.close <= entryZoneMax + safeAtr * 0.25;
      const bearishRejection = touchedZone && upperWick / range >= 0.32 && closePos <= 0.48;
      const bearishFailedReclaim =
        prevBar !== null &&
        prevBar.high > entryZoneMin &&
        lastBar.close < prevBar.low &&
        lastBar.close <= entryZoneMax + safeAtr * 0.25;
      const bearishDisplace =
        lastBar.close < lastBar.open &&
        bodyRatio >= 0.42 &&
        closePos <= 0.4 &&
        (!prevBar || lastBar.close < (prevBar.open + prevBar.close) / 2);

      if (bearishFailedReclaim) {
        return {
          confirmed: true,
          detail: `Completed ${tfLabel} candle confirmed failed reclaim/retest (closed ${lastBar.close.toFixed(2)} below prior bar low).`,
        };
      }
      if (bearishRejection) {
        return {
          confirmed: true,
          detail: `Completed ${tfLabel} bearish rejection bar defended supply zone (upper wick ${Math.round((upperWick / range) * 100)}%, close in lower ${Math.round((1 - closePos) * 100)}%).`,
        };
      }
      if (bearishDisplace && lastBar.close <= entryZoneMax) {
        return {
          confirmed: true,
          detail: `Completed ${tfLabel} bearish displacement close (body ${Math.round(bodyRatio * 100)}% of range) holding below resistance.`,
        };
      }
    }

    return {
      confirmed: false,
      detail: formingPresent
        ? `Completed ${tfLabel} bars lack confirmed ${direction} rejection/retest (current live bar still forming — excluded from confirmation).`
        : `Latest completed ${tfLabel} bar has not printed a confirmed ${direction} rejection, failed reclaim, or displacement close.`,
    };
  };

  // If M15 series is supplied, require actual closed M15 price-action confirmation (never promote forming M15 bars)
  if (Array.isArray(m15Candles) && m15Candles.length > 0) {
    const m15Res = evalBars(m15Candles, 'M15', Math.max(safeAtr * 0.45, 2.0));
    if (m15Status === 'CONFLICTING') {
      return {
        confirmed: false,
        detail: `M15 closed structure conflicts with ${direction} setup — wait for M15 failed reclaim or BOS close.`,
      };
    }
    if (m15Res.confirmed && m15Status === 'CONFIRMED') {
      return { confirmed: true, detail: m15Res.detail };
    }
    if (m15Status === 'CONFIRMED') {
      return {
        confirmed: true,
        detail: `M15 closed structural alignment confirmed ${direction}.`,
      };
    }
    if (m15Res.confirmed) {
      return { confirmed: true, detail: m15Res.detail };
    }
    return { confirmed: false, detail: m15Res.detail };
  }

  // Honor MTF M15 summary status when raw M15 candles are omitted
  if (m15Status === 'CONFIRMED') {
    return {
      confirmed: true,
      detail: `M15 closed structure confirms ${direction} direction.`,
    };
  }
  if (m15Status === 'DEVELOPING' || m15Status === 'CONFLICTING') {
    return {
      confirmed: false,
      detail:
        m15Status === 'CONFLICTING'
          ? `M15 structure opposes ${direction} setup; wait for closed M15 CHoCH/retest alignment.`
          : `M15 structure is neutral/developing — awaiting completed M15 ${direction} close or failed reclaim confirmation.`,
    };
  }

  // Fallback when M15 is unloaded: inspect strictly closed primary bars or recent closed BOS (never an unfollowed sweep)
  const primaryRes = evalBars(recentCandles, marketStructure.timeframe, safeAtr * 0.45);
  if (primaryRes.confirmed) {
    return { confirmed: true, detail: primaryRes.detail };
  }

  const totalConfirmed = marketStructure.confirmedCandleCount;
  const latestEvt = marketStructure.latestEvent;
  const recentStructuralBreak =
    latestEvt !== null &&
    totalConfirmed - 1 - latestEvt.candleIndex <= 4 &&
    ((isBuy && latestEvt.type === 'BOS_BULLISH') || (!isBuy && latestEvt.type === 'BOS_BEARISH'));

  if (recentStructuralBreak && latestEvt) {
    return {
      confirmed: true,
      detail: `Recent closed ${marketStructure.timeframe} ${latestEvt.type.replace(/_/g, ' ')} (${totalConfirmed - 1 - latestEvt.candleIndex} bar(s) ago) confirms directional structure; load M15 for precision trigger.`,
    };
  }

  return {
    confirmed: false,
    detail: `Awaiting completed M15 closed-candle ${direction} rejection/reclaim/BOS confirmation at zone.`,
  };
}

/**
 * Independent Bullish (BUY) and Bearish (SELL) Scenario Builder.
 * Computes BUY and SELL completely independently and verifies geometry:
 * - BUY:  SL < Entry < TP1 < TP2 [< TP3]
 * - SELL: SL > Entry > TP1 > TP2 [> TP3]
 */
function buildDirectionalScenario(params: {
  direction: 'BUY' | 'SELL';
  input: TradeSetupEngineInput;
  m15Status: 'CONFIRMED' | 'DEVELOPING' | 'CONFLICTING' | 'UNLOADED';
  mode: 'CALIBRATED' | 'BASELINE';
}): DirectionalSetupScenario & { readonly isApproachingZone: boolean; readonly distFromEntryZoneAtr: number; readonly distToOpposingBarrierAtr: number; readonly keyZoneIsMajor: boolean } {
  const { direction, input, m15Status, mode } = params;
  const {
    currentPrice,
    decimalPlaces: dp,
    category,
    atr14,
    marketStructure,
    supportResistance,
    liquidity,
    amd,
    multiTimeframe,
    riskSettings,
  } = input;
  const isBuy = direction === 'BUY';
  const safeAtr = Math.max(atr14, currentPrice * 0.0018);
  const nowMs = Date.now();
  const setupCreatedAtUtc = new Date(nowMs).toISOString();
  const setupExpiryUtc = new Date(nowMs + getSetupExpiryMs(input.timeframe)).toISOString();

  const supportingReasons: string[] = [];
  const opposingReasons: string[] = [];
  let evidenceScore = 0;

  // 1. HTF / MTF Alignment
  const h4Frame = multiTimeframe.frames.H4;
  const d1Frame = multiTimeframe.frames.D1;
  const h1Frame = multiTimeframe.frames.H1;
  const targetBias: MarketBias = isBuy ? 'BULLISH' : 'BEARISH';
  const oppBias: MarketBias = isBuy ? 'BEARISH' : 'BULLISH';

  const htfAligned =
    multiTimeframe.alignmentBias === targetBias ||
    h4Frame.trendDirection === targetBias ||
    (h4Frame.status !== 'LOADED' && d1Frame.trendDirection === targetBias);

  if (
    multiTimeframe.coverageStatus === 'FULL_STRUCTURAL_AGREEMENT' &&
    multiTimeframe.alignmentBias === targetBias
  ) {
    evidenceScore += 2.5;
    supportingReasons.push(
      `Full multi-timeframe structural agreement (H4, H1, and M15 all loaded and ${targetBias.toLowerCase()}).`
    );
  } else if (htfAligned) {
    evidenceScore += 1.5;
    supportingReasons.push(
      `Loaded higher-timeframe context (${h4Frame.status === 'LOADED' ? 'H4' : 'D1'}) leans ${targetBias.toLowerCase()}.`
    );
  } else if (multiTimeframe.alignmentBias === oppBias) {
    opposingReasons.push(
      `Loaded higher-timeframe alignment leans ${oppBias.toLowerCase()}, opposing a ${direction} setup.`
    );
  } else {
    opposingReasons.push(
      `Multi-timeframe alignment is ${multiTimeframe.coverageStatus === 'INSUFFICIENT_MTF_DATA' ? 'incomplete (missing core intraday timeframes)' : 'mixed / neutral'}.`
    );
  }

  // 2. Primary Market Structure (Module 1 — attributed strictly to input.timeframe)
  const structureConfirmed =
    marketStructure.confirmedBias === targetBias && marketStructure.regime === targetBias;

  if (structureConfirmed) {
    evidenceScore += 2.5;
    supportingReasons.push(
      `${input.timeframe} confirmed structure is ${marketStructure.summaryLabel} (${marketStructure.latestEvent ? marketStructure.latestEvent.type.replace(/_/g, ' ') : 'intact sequence'}).`
    );
  } else if (
    marketStructure.regime === 'TRANSITIONAL' &&
    marketStructure.latestEvent?.type === (isBuy ? 'CHOCH_BULLISH' : 'CHOCH_BEARISH')
  ) {
    evidenceScore += 1.25;
    supportingReasons.push(
      `${input.timeframe} printed ${marketStructure.latestEvent.type.replace(/_/g, ' ')} suggesting early transition toward ${targetBias.toLowerCase()} control.`
    );
    opposingReasons.push(
      `${input.timeframe} structure is still TRANSITIONAL; a follow-up confirmed BOS close validates full trend continuation.`
    );
  } else if (marketStructure.confirmedBias === oppBias) {
    opposingReasons.push(
      `${input.timeframe} confirmed market structure is ${marketStructure.summaryLabel}, favouring ${oppBias.toLowerCase()} continuation.`
    );
  } else {
    opposingReasons.push(
      `${input.timeframe} structure is ${marketStructure.regime.toLowerCase()} without confirmed ${targetBias.toLowerCase()} directional control.`
    );
  }

  // 3. Key Zone Selection (Module 2 — historical auto zones + isolated manual levels)
  const nearestSup = supportResistance.nearestSupport;
  const nearestRes = supportResistance.nearestResistance;
  const safeAutoZones = Array.isArray(supportResistance?.autoZones)
    ? supportResistance.autoZones
    : [];
  const safeManualLevels = Array.isArray(supportResistance?.manualLevels)
    ? supportResistance.manualLevels
    : [];

  const intactSupports = safeAutoZones
    .filter((z) => z.status !== 'BROKEN' && z.currentType === 'SUPPORT' && z.centerPrice <= currentPrice + safeAtr * 0.25)
    .sort((a, b) => b.centerPrice - a.centerPrice);
  const intactResistances = safeAutoZones
    .filter((z) => z.status !== 'BROKEN' && z.currentType === 'RESISTANCE' && z.centerPrice >= currentPrice - safeAtr * 0.25)
    .sort((a, b) => a.centerPrice - b.centerPrice);

  const manualSupports = safeManualLevels
    .filter((m) => m.price <= currentPrice)
    .sort((a, b) => b.price - a.price);
  const manualResistances = safeManualLevels
    .filter((m) => m.price >= currentPrice)
    .sort((a, b) => a.price - b.price);

  let keyZonePrice: number | null = null;
  let keyZoneLabel = 'None in loaded history';
  let keyZoneSource: 'HISTORICAL' | 'MANUAL' | 'PRICE_DISCOVERY' | 'NONE' = 'NONE';
  let keyZoneIsMajor = false;
  let entryZoneMin = currentPrice;
  let entryZoneMax = currentPrice;

  if (isBuy) {
    if (nearestSup) {
      keyZonePrice = nearestSup.centerPrice;
      keyZoneLabel = `${nearestSup.timeframe} ${nearestSup.strengthLabel.replace(/_/g, ' ')} Support (${formatRawPrice(nearestSup.zoneLow, dp)}–${formatRawPrice(nearestSup.zoneHigh, dp)})`;
      keyZoneSource = 'HISTORICAL';
      keyZoneIsMajor =
        nearestSup.strengthLabel === 'MAJOR' || nearestSup.strengthLabel === 'KEY_STRUCTURAL';
      entryZoneMin = nearestSup.zoneLow;
      entryZoneMax = Math.min(currentPrice, Math.max(nearestSup.zoneHigh, nearestSup.centerPrice + safeAtr * 0.15));
      if (entryZoneMin >= entryZoneMax) {
        entryZoneMin = Math.min(nearestSup.zoneLow, currentPrice - safeAtr * 0.25);
        entryZoneMax = Math.max(nearestSup.zoneHigh, entryZoneMin + safeAtr * 0.15);
      }
    } else if (manualSupports[0]) {
      keyZonePrice = manualSupports[0].price;
      keyZoneLabel = `Manual Support "${manualSupports[0].label}" (${formatRawPrice(manualSupports[0].price, dp)})`;
      keyZoneSource = 'MANUAL';
      keyZoneIsMajor = true;
      entryZoneMin = manualSupports[0].price - safeAtr * 0.15;
      entryZoneMax = manualSupports[0].price + safeAtr * 0.15;
    } else {
      keyZonePrice = roundPrice(Math.max(0.01, currentPrice - safeAtr * 0.9), dp);
      keyZoneLabel = `Price Discovery Reference (no historical support below ${formatRawPrice(currentPrice, dp)})`;
      keyZoneSource = 'PRICE_DISCOVERY';
      entryZoneMin = currentPrice - safeAtr * 0.5;
      entryZoneMax = currentPrice - safeAtr * 0.15;
    }
  } else {
    if (nearestRes) {
      keyZonePrice = nearestRes.centerPrice;
      keyZoneLabel = `${nearestRes.timeframe} ${nearestRes.strengthLabel.replace(/_/g, ' ')} Resistance (${formatRawPrice(nearestRes.zoneLow, dp)}–${formatRawPrice(nearestRes.zoneHigh, dp)})`;
      keyZoneSource = 'HISTORICAL';
      keyZoneIsMajor =
        nearestRes.strengthLabel === 'MAJOR' || nearestRes.strengthLabel === 'KEY_STRUCTURAL';
      entryZoneMin = Math.max(currentPrice, Math.min(nearestRes.zoneLow, nearestRes.centerPrice - safeAtr * 0.15));
      entryZoneMax = nearestRes.zoneHigh;
      if (entryZoneMin >= entryZoneMax) {
        entryZoneMax = Math.max(nearestRes.zoneHigh, currentPrice + safeAtr * 0.25);
        entryZoneMin = Math.min(nearestRes.zoneLow, entryZoneMax - safeAtr * 0.15);
      }
    } else if (manualResistances[0]) {
      keyZonePrice = manualResistances[0].price;
      keyZoneLabel = `Manual Resistance "${manualResistances[0].label}" (${formatRawPrice(manualResistances[0].price, dp)})`;
      keyZoneSource = 'MANUAL';
      keyZoneIsMajor = true;
      entryZoneMin = manualResistances[0].price - safeAtr * 0.15;
      entryZoneMax = manualResistances[0].price + safeAtr * 0.15;
    } else {
      keyZonePrice = roundPrice(currentPrice + safeAtr * 0.9, dp);
      keyZoneLabel = `Overhead Price Discovery Reference (no historical resistance above ${formatRawPrice(currentPrice, dp)})`;
      keyZoneSource = 'PRICE_DISCOVERY';
      entryZoneMin = currentPrice + safeAtr * 0.15;
      entryZoneMax = currentPrice + safeAtr * 0.5;
    }
  }

  entryZoneMin = roundPrice(Math.max(0.01, Math.min(entryZoneMin, entryZoneMax)), dp);
  entryZoneMax = roundPrice(Math.max(entryZoneMin, entryZoneMax), dp);
  const entryReferencePrice = roundPrice((entryZoneMin + entryZoneMax) / 2, dp);

  // Independent Structural Invalidation & Stop Loss
  const lastSwingLow = getLastSwingBySide(marketStructure, 'LOW');
  const lastSwingHigh = getLastSwingBySide(marketStructure, 'HIGH');
  const confirmedSwingLow = marketStructure.protectedLow?.price ?? lastSwingLow?.price ?? null;
  const confirmedSwingHigh = marketStructure.protectedHigh?.price ?? lastSwingHigh?.price ?? null;

  let invalidationLevel: number;
  let invalidationReason: string;
  let stopLoss: number;

  const activeRules = input.activeStrategy?.rulesSnapshot ?? null;
  const slBufferMult = activeRules ? activeRules.stopLossAtrBuffer : 0.35;
  const configuredTargetR = activeRules ? activeRules.targetRMultiple : 1.6;
  const minRrTarget = activeRules ? activeRules.minRiskReward : 0.85;

  const atrSlBuffer = Math.max(safeAtr * slBufferMult, currentPrice * 0.0005);
  const minZoneOffset = Math.max(safeAtr * 0.15, currentPrice * 0.00025);

  if (isBuy) {
    const zoneFloorOutside = Math.max(0.01, entryZoneMin - minZoneOffset);
    const structuralFloor =
      confirmedSwingLow !== null && confirmedSwingLow < entryReferencePrice
        ? Math.min(confirmedSwingLow, zoneFloorOutside)
        : zoneFloorOutside;
    invalidationLevel = roundPrice(Math.max(0.01, Math.min(structuralFloor, entryReferencePrice - safeAtr * 0.25)), dp);
    stopLoss = roundPrice(Math.max(0.01, Math.min(invalidationLevel - atrSlBuffer, entryReferencePrice - safeAtr * (0.2 + slBufferMult))), dp);
    invalidationReason = `Confirmed ${input.timeframe} candle close below ${formatRawPrice(invalidationLevel, dp)} breaks demand/swing low and invalidates bullish structure.`;
  } else {
    const zoneCeilingOutside = entryZoneMax + minZoneOffset;
    const structuralCeiling =
      confirmedSwingHigh !== null && confirmedSwingHigh > entryReferencePrice
        ? Math.max(confirmedSwingHigh, zoneCeilingOutside)
        : zoneCeilingOutside;
    invalidationLevel = roundPrice(Math.max(structuralCeiling, entryReferencePrice + safeAtr * 0.25), dp);
    stopLoss = roundPrice(Math.max(invalidationLevel + atrSlBuffer, entryReferencePrice + safeAtr * (0.2 + slBufferMult)), dp);
    invalidationReason = `Confirmed ${input.timeframe} candle close above ${formatRawPrice(invalidationLevel, dp)} breaks supply/swing high and invalidates bearish structure.`;
  }

  const slDistance = Math.max(
    isBuy ? entryReferencePrice - stopLoss : stopLoss - entryReferencePrice,
    safeAtr * 0.45
  );

  // Independent Targets (BUY strictly ascending above entry; SELL strictly descending below entry)
  let tp1: number;
  let tp2: number;
  let tp3: number | null = null;

  const targetCandidateMinDist = activeRules
    ? slDistance * Math.max(0.85, minRrTarget * 0.75)
    : slDistance * 0.85;

  if (isBuy) {
    const candidateTargets = [
      nearestRes?.zoneLow,
      liquidity.nearestOverheadBsl?.price,
      intactResistances[1]?.zoneLow,
      liquidity.previousDay.high,
      liquidity.previousWeek.high,
    ]
      .filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p > entryReferencePrice + targetCandidateMinDist)
      .sort((a, b) => a - b);

    tp1 = roundPrice(candidateTargets[0] ?? entryReferencePrice + slDistance * configuredTargetR, dp);
    const secondTarget = candidateTargets.find((p) => p >= tp1 + safeAtr * 0.55);
    tp2 = roundPrice(secondTarget ?? Math.max(tp1 + slDistance * 0.9, entryReferencePrice + slDistance * Math.max(2.5, configuredTargetR + 0.5)), dp);
    const thirdTarget = candidateTargets.find((p) => p >= tp2 + safeAtr * 0.65);
    tp3 = roundPrice(thirdTarget ?? tp2 + slDistance * 1.0, dp);
  } else {
    const candidateTargets = [
      nearestSup?.zoneHigh,
      liquidity.nearestUnderlyingSsl?.price,
      intactSupports[1]?.zoneHigh,
      liquidity.previousDay.low,
      liquidity.previousWeek.low,
    ]
      .filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p < entryReferencePrice - targetCandidateMinDist)
      .sort((a, b) => b - a);

    tp1 = roundPrice(Math.max(0.01, candidateTargets[0] ?? entryReferencePrice - slDistance * configuredTargetR), dp);
    const secondTarget = candidateTargets.find((p) => p <= tp1 - safeAtr * 0.55);
    tp2 = roundPrice(
      Math.max(0.01, secondTarget ?? Math.min(tp1 - slDistance * 0.9, entryReferencePrice - slDistance * Math.max(2.5, configuredTargetR + 0.5))),
      dp
    );
    const thirdTarget = candidateTargets.find((p) => p <= tp2 - safeAtr * 0.65);
    const candidateTp3 = roundPrice(Math.max(0.01, thirdTarget ?? tp2 - slDistance * 1.0), dp);
    tp3 = candidateTp3 < tp2 ? candidateTp3 : null;
  }

  // Strictly validate geometry and calculate R:R from executable entry price via shared engine
  const sharedRr = computeSharedRiskReward({
    direction,
    executableEntryPrice: entryReferencePrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    currentSpotPrice: currentPrice,
    decimalPlaces: dp,
  });
  const geometry = sharedRr.geometry;

  const riskRewardTp1 = sharedRr.rr1;
  const riskRewardTp2 =
    sharedRr.rr2 ?? Number((Math.abs(tp2 - entryReferencePrice) / slDistance).toFixed(2));
  const riskRewardTp3 = sharedRr.rr3;
  const riskRewardAtSpot = sharedRr.spotRr1;

  // Transparent R:R at invalidation level from current spot price
  let invalidationRiskRewardAtSpot: number | null = null;
  if (Number.isFinite(currentPrice) && currentPrice > 0) {
    const spotTp1Reward = isBuy ? tp1 - currentPrice : currentPrice - tp1;
    const spotInvRisk = isBuy ? currentPrice - invalidationLevel : invalidationLevel - currentPrice;
    if (spotInvRisk > 1e-6 && spotTp1Reward > 0) {
      invalidationRiskRewardAtSpot = Number((spotTp1Reward / spotInvRisk).toFixed(2));
    }
  }

  // Distance & Extended/Late Guard + H1/H4 Obstructing Zone Barrier Check
  const distFromEntryZone = isBuy
    ? Math.max(0, currentPrice - entryZoneMax)
    : Math.max(0, entryZoneMin - currentPrice);

  const h1OpposingLevel =
    h1Frame.status === 'LOADED'
      ? isBuy
        ? h1Frame.keyResistance
        : h1Frame.keySupport
      : null;

  const opposingBarrierPrices = isBuy
    ? [nearestRes?.zoneLow, h1OpposingLevel].filter(
        (p): p is number => typeof p === 'number' && Number.isFinite(p) && p >= currentPrice - safeAtr * 0.05
      )
    : [nearestSup?.zoneHigh, h1OpposingLevel].filter(
        (p): p is number => typeof p === 'number' && Number.isFinite(p) && p <= currentPrice + safeAtr * 0.05
      );

  const closestBarrierFromSpot = isBuy
    ? opposingBarrierPrices.length > 0
      ? Math.min(...opposingBarrierPrices)
      : null
    : opposingBarrierPrices.length > 0
      ? Math.max(...opposingBarrierPrices)
      : null;

  const distToOpposingBarrier = closestBarrierFromSpot !== null
    ? Math.max(0, isBuy ? closestBarrierFromSpot - currentPrice : currentPrice - closestBarrierFromSpot)
    : Number.POSITIVE_INFINITY;

  const distFromEntryZoneAtr = Number((distFromEntryZone / safeAtr).toFixed(2));
  const distToOpposingBarrierAtr = Number.isFinite(distToOpposingBarrier)
    ? Number((distToOpposingBarrier / safeAtr).toFixed(2))
    : 99;

  // Check if nearby H1 or primary support/resistance obstructs clean runway from entry
  const barrierRunwayFromEntry = closestBarrierFromSpot !== null
    ? isBuy
      ? closestBarrierFromSpot - entryReferencePrice
      : entryReferencePrice - closestBarrierFromSpot
    : Number.POSITIVE_INFINITY;
  const barrierRunwayRr = slDistance > 1e-6 && Number.isFinite(barrierRunwayFromEntry)
    ? barrierRunwayFromEntry / slDistance
    : 99;

  let obstructingZoneWarning: string | null = null;
  if (
    closestBarrierFromSpot !== null &&
    (distToOpposingBarrier < safeAtr * 0.65 || barrierRunwayRr < 1.2)
  ) {
    obstructingZoneWarning = isBuy
      ? `Nearby ${h1OpposingLevel === closestBarrierFromSpot ? 'H1' : input.timeframe} resistance at ${formatRawPrice(closestBarrierFromSpot, dp)} sits directly above entry (${Math.max(0, barrierRunwayRr).toFixed(2)}R clearance), obstructing immediate BUY follow-through.`
      : `Nearby ${h1OpposingLevel === closestBarrierFromSpot ? 'H1' : input.timeframe} support at ${formatRawPrice(closestBarrierFromSpot, dp)} sits directly below entry (${Math.max(0, barrierRunwayRr).toFixed(2)}R clearance), obstructing immediate SELL follow-through.`;
    opposingReasons.push(obstructingZoneWarning);
  }

  // Baseline used a single hard cutoff at 1.65 ATR; calibrated separates Actionable (<=1.85 ATR), Approaching (1.85–2.8 ATR), and Chased/Late (>2.8 ATR)
  const extendedLimitAtr = mode === 'BASELINE' ? 1.65 : 2.65;
  const barrierLimitAtr = mode === 'BASELINE' ? 0.35 : 0.28;
  const isExtendedFromBase = distFromEntryZone > safeAtr * extendedLimitAtr;
  const isApproachingZone =
    mode === 'CALIBRATED' &&
    !isExtendedFromBase &&
    distFromEntryZone > safeAtr * 1.65;
  const isDirectlyIntoBarrier = distToOpposingBarrier < safeAtr * barrierLimitAtr;
  const isExtendedOrLate = isExtendedFromBase || isDirectlyIntoBarrier;

  let opportunityPassedReason: string | null = null;
  if (isExtendedFromBase) {
    opportunityPassedReason = `Price (${formatRawPrice(currentPrice, dp)}) has moved ${distFromEntryZoneAtr.toFixed(1)}× ATR away from the ${isBuy ? 'support' : 'resistance'} entry zone (${formatRawPrice(entryZoneMin, dp)}–${formatRawPrice(entryZoneMax, dp)}); wait for a pullback rather than chasing.`;
    opposingReasons.push(opportunityPassedReason);
  } else if (isDirectlyIntoBarrier) {
    opportunityPassedReason =
      obstructingZoneWarning ??
      `Price is trading directly into opposing ${isBuy ? 'resistance' : 'support'} (${formatRawPrice(closestBarrierFromSpot ?? (isBuy ? nearestRes!.centerPrice : nearestSup!.centerPrice), dp)}), leaving minimal runway before friction.`;
    if (!obstructingZoneWarning) opposingReasons.push(opportunityPassedReason);
  } else if (keyZoneSource === 'HISTORICAL' || keyZoneSource === 'MANUAL') {
    evidenceScore += isApproachingZone ? 0.9 : 1.5;
    supportingReasons.push(
      isApproachingZone
        ? `Price is ${distFromEntryZoneAtr.toFixed(1)}× ATR from ${keyZoneLabel} — approaching actionable entry zone (${riskRewardTp1.toFixed(2)}R to TP1).`
        : `Price sits within actionable proximity of ${keyZoneLabel} with ${riskRewardTp1.toFixed(2)}R to TP1 (${formatRawPrice(tp1, dp)}).`
    );
  } else {
    opposingReasons.push(`No confirmed historical ${isBuy ? 'support' : 'resistance'} zone anchors this entry in loaded history.`);
  }

  // 4. Liquidity Confirmation (Module 3 — uses BSL / SSL strictly)
  const recentSweepLookback = mode === 'BASELINE' ? 5 : 10;
  const recentSweeps = liquidity.sweepEvents.slice(-recentSweepLookback);
  const supportiveSweep = recentSweeps
    .slice()
    .reverse()
    .find((evt) =>
      isBuy
        ? evt.side === 'SSL' && evt.classification === 'CONFIRMED_SWEEP'
        : evt.side === 'BSL' && evt.classification === 'CONFIRMED_SWEEP'
    );
  const opposingSweep = recentSweeps
    .slice()
    .reverse()
    .find((evt) =>
      isBuy
        ? evt.side === 'BSL' && evt.classification === 'CONFIRMED_SWEEP'
        : evt.side === 'SSL' && evt.classification === 'CONFIRMED_SWEEP'
    );
  const supportiveBreakout = recentSweeps
    .slice()
    .reverse()
    .find((evt) =>
      isBuy
        ? evt.side === 'BSL' && evt.classification === 'CONSUMED_BREAKOUT'
        : evt.side === 'SSL' && evt.classification === 'CONSUMED_BREAKOUT'
    );

  let liquiditySweepStatus: string;
  if (supportiveSweep) {
    evidenceScore += 1.5;
    liquiditySweepStatus = `Confirmed ${supportiveSweep.kind} sweep at ${formatRawPrice(supportiveSweep.originalLiquidityPrice, dp)} (${supportiveSweep.sweepDepthAtr.toFixed(2)}× ATR rejection).`;
    supportingReasons.push(liquiditySweepStatus);
  } else if (supportiveBreakout) {
    evidenceScore += 1.0;
    liquiditySweepStatus = `Confirmed breakout consumption through ${supportiveBreakout.kind} at ${formatRawPrice(supportiveBreakout.originalLiquidityPrice, dp)}.`;
    supportingReasons.push(liquiditySweepStatus);
  } else if (opposingSweep) {
    liquiditySweepStatus = `Opposing ${opposingSweep.kind} sweep at ${formatRawPrice(opposingSweep.originalLiquidityPrice, dp)} warns of ${oppBias.toLowerCase()} rejection.`;
    opposingReasons.push(liquiditySweepStatus);
  } else if (liquidity.breakCandidates.length > 0) {
    liquiditySweepStatus = `${liquidity.breakCandidates.length} unresolved BREAK_CANDIDATE event(s) awaiting follow-up closed-bar confirmation.`;
  } else {
    const targetPool = isBuy ? liquidity.nearestOverheadBsl : liquidity.nearestUnderlyingSsl;
    liquiditySweepStatus = targetPool
      ? `No recent ${isBuy ? 'SSL' : 'BSL'} sweep; nearest ${isBuy ? 'overhead BSL' : 'underlying SSL'} draw sits at ${formatRawPrice(targetPool.price, dp)}.`
      : 'No active liquidity sweep supporting this direction.';
  }

  // 5. AMD Alignment (Module 4 — de-correlated from sweep duplication in CALIBRATED mode)
  let amdAlignmentNote: string;
  const amdSameSweepAsLiquidity =
    mode === 'CALIBRATED' &&
    Boolean(supportiveSweep) &&
    amd.classification === 'CONFIRMED_MANIPULATION' &&
    amd.involvedLiquidityEvent?.eventId === supportiveSweep?.id;

  const amdAlignedStrong =
    (isBuy && amd.classification === 'BULLISH_DISTRIBUTION') ||
    (!isBuy && amd.classification === 'BEARISH_DISTRIBUTION') ||
    (amd.classification === 'CONFIRMED_MANIPULATION' && amd.directionalInterpretation === targetBias);
  const amdAlignedDeveloping =
    amd.classification === 'ACCUMULATION' ||
    (amd.classification === 'POTENTIAL_MANIPULATION' && amd.directionalInterpretation === targetBias);
  const amdOpposing =
    (isBuy && amd.classification === 'BEARISH_DISTRIBUTION') ||
    (!isBuy && amd.classification === 'BULLISH_DISTRIBUTION') ||
    (amd.classification === 'CONFIRMED_MANIPULATION' && amd.directionalInterpretation === oppBias);

  if (amdAlignedStrong) {
    // Avoid double-counting the exact same sweep in evidenceScore
    evidenceScore += amdSameSweepAsLiquidity ? 0.4 : 1.25;
    amdAlignmentNote = amdSameSweepAsLiquidity
      ? `Module 4 AMD (${amd.classification.replace(/_/g, ' ')}) reflects the same sweep already credited in Liquidity (de-correlated weight applied).`
      : `Module 4 AMD (${amd.classification.replace(/_/g, ' ')}) supports ${direction} bias (${amd.evidenceQuality.toLowerCase()} evidence).`;
    supportingReasons.push(amdAlignmentNote);
  } else if (amdAlignedDeveloping) {
    evidenceScore += 0.5;
    amdAlignmentNote = `Module 4 AMD (${amd.classification.replace(/_/g, ' ')}) is developing; awaiting structural expansion close.`;
  } else if (amdOpposing) {
    amdAlignmentNote = `Module 4 AMD (${amd.classification.replace(/_/g, ' ')}) leans ${oppBias.toLowerCase()}, conflicting with ${direction}.`;
    opposingReasons.push(amdAlignmentNote);
  } else {
    amdAlignmentNote = 'No clear AMD phase detected (NO_CLEAR_AMD_PATTERN); rely on primary structure and S&R.';
  }

  // 6. Entry Confirmation (M15 closed candle confirmation required; H1 alignment supports setup formation but never bypasses M15/closed candle confirmation)
  const closedBarConfirm = evaluateClosedBarEntryConfirmation({
    direction,
    recentCandles: input.recentCandles,
    m15Candles: input.m15Candles,
    m15Status,
    entryZoneMin,
    entryZoneMax,
    safeAtr,
    marketStructure,
  });

  if (m15Status === 'CONFIRMED' && closedBarConfirm.confirmed) {
    evidenceScore += 1.5;
    supportingReasons.push(`M15 closed confirmation active: ${closedBarConfirm.detail}`);
  } else if (m15Status === 'CONFIRMED') {
    evidenceScore += 1.0;
    supportingReasons.push(`M15 execution structure aligns ${targetBias.toLowerCase()}; verify closed candle trigger inside zone.`);
  } else if (m15Status === 'CONFLICTING') {
    const isNormalPullback =
      mode === 'CALIBRATED' &&
      multiTimeframe.disagreementAnalysis?.classification === 'NORMAL_PULLBACK' &&
      structureConfirmed;
    if (isNormalPullback) {
      opposingReasons.push(`M15 is in a normal counter-trend pullback inside intact ${input.timeframe} ${targetBias.toLowerCase()} structure; wait for closed M15 shift at zone.`);
    } else {
      opposingReasons.push(`M15 intraday structure currently opposes this ${direction} scenario.`);
    }
  } else if (m15Status === 'UNLOADED') {
    if (mode === 'CALIBRATED' && closedBarConfirm.confirmed && h1Frame.status === 'LOADED' && h1Frame.trendDirection === targetBias) {
      evidenceScore += 0.9;
      supportingReasons.push(`M15 unloaded; H1 + closed ${input.timeframe} bar confirmed (${closedBarConfirm.detail}).`);
    } else {
      opposingReasons.push('M15 candle data is unloaded; lower-timeframe closed-candle entry confirmation cannot be verified yet.');
    }
  } else if (closedBarConfirm.confirmed) {
    evidenceScore += 1.1;
    supportingReasons.push(closedBarConfirm.detail);
  } else {
    opposingReasons.push(closedBarConfirm.detail);
  }

  // 7. R:R Quality
  if (riskRewardTp1 >= 1.5) {
    evidenceScore += 1.0;
    supportingReasons.push(`Favorable risk-to-reward: ${riskRewardTp1.toFixed(2)}R to TP1 and ${riskRewardTp2.toFixed(2)}R to TP2.`);
  } else if (riskRewardTp1 >= 1.3 && riskRewardTp2 >= 2.0 && mode === 'CALIBRATED') {
    evidenceScore += 0.75;
    supportingReasons.push(`Acceptable multi-target R:R (${riskRewardTp1.toFixed(2)}R to TP1, ${riskRewardTp2.toFixed(2)}R to TP2).`);
  } else if (riskRewardTp1 < 1.1) {
    opposingReasons.push(`Compressed risk-to-reward to TP1 (${riskRewardTp1.toFixed(2)}R < 1.15R minimum).`);
  }

  // Optional Position Sizing preview (read-only; Risk Desk runs full broker-verified spec)
  let proposedLotSize: number | null = null;
  let estimatedRiskUsd: number | null = null;
  let potentialRewardTp1Usd: number | null = null;
  let potentialRewardTp2Usd: number | null = null;
  if (riskSettings && riskSettings.accountBalance > 0 && riskSettings.riskPercent > 0 && geometry.valid) {
    const pos = calculatePositionSize({
      accountBalance: riskSettings.accountBalance,
      riskPercent: riskSettings.riskPercent,
      leverage: riskSettings.leverage,
      maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
      entryPrice: entryReferencePrice,
      stopLoss,
      takeProfit: tp1,
      type: direction,
      category,
      decimalPlaces: dp,
    });
    proposedLotSize = Number(pos.lotSize.toFixed(2));
    estimatedRiskUsd = Number(pos.riskCash.toFixed(2));
    potentialRewardTp1Usd = Number((pos.riskCash * riskRewardTp1).toFixed(2));
    potentialRewardTp2Usd = Number((pos.riskCash * riskRewardTp2).toFixed(2));
  }

  const confirmationRequired = isBuy
    ? m15Status === 'UNLOADED'
      ? `Load M15 and confirm a closed bullish rejection, failed breakdown reclaim, or BOS candle inside ${formatRawPrice(entryZoneMin, dp)}–${formatRawPrice(entryZoneMax, dp)} holding above ${formatRawPrice(invalidationLevel, dp)}.`
      : `Confirm a closed M15 bullish BOS, retest, or rejection candle inside ${formatRawPrice(entryZoneMin, dp)}–${formatRawPrice(entryZoneMax, dp)} holding above ${formatRawPrice(invalidationLevel, dp)}.`
    : m15Status === 'UNLOADED'
      ? `Load M15 and confirm a closed bearish rejection, failed reclaim, or BOS candle inside ${formatRawPrice(entryZoneMin, dp)}–${formatRawPrice(entryZoneMax, dp)} holding below ${formatRawPrice(invalidationLevel, dp)}.`
      : `Confirm a closed M15 bearish BOS, retest, or failed reclaim candle inside ${formatRawPrice(entryZoneMin, dp)}–${formatRawPrice(entryZoneMax, dp)} holding below ${formatRawPrice(invalidationLevel, dp)}.`;

  return Object.freeze({
    direction,
    sourceTimeframe: input.timeframe,
    evidenceScore: Number(evidenceScore.toFixed(2)),
    htfAligned,
    structureConfirmed,
    keyZonePrice,
    keyZoneLabel,
    keyZoneSource,
    keyZoneIsMajor,
    liquiditySweepStatus,
    amdAlignmentNote,
    m15ConfirmationStatus: m15Status,
    entryZoneMin,
    entryZoneMax,
    entryReferencePrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    riskDistancePrice: roundPrice(geometry.riskDistance, dp),
    rewardTp1DistancePrice: roundPrice(geometry.rewardTp1Distance, dp),
    rewardTp2DistancePrice: roundPrice(geometry.rewardTp2Distance ?? Math.abs(tp2 - entryReferencePrice), dp),
    riskRewardTp1,
    riskRewardTp2,
    riskRewardTp3,
    riskRewardAtSpot,
    invalidationRiskRewardAtSpot,
    obstructingZoneWarning,
    invalidationLevel,
    invalidationReason,
    isExtendedOrLate,
    isApproachingZone,
    distFromEntryZoneAtr,
    distToOpposingBarrierAtr,
    opportunityPassedReason,
    confirmationRequired,
    supportingReasons: Object.freeze(supportingReasons),
    opposingReasons: Object.freeze(opposingReasons),
    proposedLotSize,
    estimatedRiskUsd,
    potentialRewardTp1Usd,
    potentialRewardTp2Usd,
    setupCreatedAtUtc,
    setupExpiryUtc,
    geometryValid: geometry.valid,
    geometryErrors: geometry.errors,
  });
}

type EnrichedScenario = ReturnType<typeof buildDirectionalScenario>;

function buildConfluenceChecks(params: {
  preferredDirection: MarketBias;
  activeScenario: EnrichedScenario;
  input: TradeSetupEngineInput;
  mode: 'CALIBRATED' | 'BASELINE';
}): {
  passedCount: number;
  totalChecks: 7;
  availableChecks: number;
  essentialPassed: number;
  essentialTotal: 4;
  supportingPassed: number;
  supportingTotal: 3;
  tier: 'STRONG' | 'MODERATE' | 'WEAK';
  checks: ReadonlyArray<ConfluenceCheckItem>;
  nonProbabilityDisclaimer: string;
} {
  const { preferredDirection, activeScenario, input, mode } = params;
  const { marketStructure, supportResistance, liquidity, amd, multiTimeframe, indicatorReadiness } = input;
  const isBuy = activeScenario.direction === 'BUY';
  const targetBias: MarketBias = isBuy ? 'BULLISH' : 'BEARISH';
  const oppBias: MarketBias = isBuy ? 'BEARISH' : 'BULLISH';
  const safeAtr = Math.max(input.atr14, input.currentPrice * 0.0018);
  const disagreement = multiTimeframe.disagreementAnalysis;

  // =========================================================================
  // ESSENTIAL FACTOR 1: Market Structure Alignment
  // =========================================================================
  let msStatus: ConfluenceCheckStatus;
  let msDetail: string;
  const h4Frame = multiTimeframe.frames.H4;
  if (marketStructure.regime === 'INSUFFICIENT_DATA' || !marketStructure.providerValid) {
    msStatus = 'UNAVAILABLE';
    msDetail = 'Insufficient confirmed closed candles to evaluate primary market structure.';
  } else if (
    preferredDirection !== 'NEUTRAL' &&
    marketStructure.confirmedBias === targetBias &&
    marketStructure.regime === targetBias
  ) {
    if (
      h4Frame.status === 'LOADED' &&
      (h4Frame.trendDirection !== targetBias ||
        h4Frame.regime === 'RANGING' ||
        h4Frame.regime === 'TRANSITIONAL')
    ) {
      msStatus = h4Frame.regime === 'TRANSITIONAL' ? 'DEVELOPING' : 'FAILED';
      msDetail = `Primary H4 structure is ${h4Frame.regime.toLowerCase()} (${h4Frame.trendDirection}); confirmed H4 structure break in ${targetBias.toLowerCase()} direction is required.`;
    } else {
      msStatus = 'PASSED';
      msDetail = `${input.timeframe} confirmed ${marketStructure.summaryLabel} aligns with ${activeScenario.direction}.`;
    }
  } else if (
    marketStructure.regime === 'TRANSITIONAL' &&
    marketStructure.transitionalDirection === targetBias
  ) {
    msStatus = 'DEVELOPING';
    msDetail = `${input.timeframe} structure is TRANSITIONAL (${marketStructure.latestEvent?.type.replace(/_/g, ' ') ?? 'CHoCH'}); awaiting follow-up closed BOS before confirming trend.`;
  } else {
    msStatus = 'FAILED';
    msDetail = `${input.timeframe} structure (${marketStructure.summaryLabel}) is ranging/mixed and does not confirm ${activeScenario.direction} control.`;
  }

  // =========================================================================
  // ESSENTIAL FACTOR 2: Support & Resistance Positioning
  // =========================================================================
  let srStatus: ConfluenceCheckStatus;
  let srDetail: string;

  if (!supportResistance.providerValid || supportResistance.confirmedCandleCount < 10) {
    srStatus = 'UNAVAILABLE';
    srDetail = 'Insufficient confirmed candle history to establish S&R zones.';
  } else if (activeScenario.obstructingZoneWarning) {
    srStatus = 'FAILED';
    srDetail = activeScenario.obstructingZoneWarning;
  } else if (activeScenario.isExtendedOrLate) {
    srStatus = 'FAILED';
    srDetail = activeScenario.opportunityPassedReason ?? 'Price is extended or directly into an opposing S&R barrier.';
  } else if (activeScenario.isApproachingZone) {
    srStatus = 'DEVELOPING';
    srDetail = `Price is ${activeScenario.distFromEntryZoneAtr.toFixed(1)}× ATR away from ${activeScenario.keyZoneLabel}; awaiting pullback closer to zone.`;
  } else if (activeScenario.keyZoneSource === 'HISTORICAL' || activeScenario.keyZoneSource === 'MANUAL') {
    srStatus = 'PASSED';
    srDetail = `Entry anchored to ${activeScenario.keyZoneLabel} with clear runway to TP1.`;
  } else {
    srStatus = 'DEVELOPING';
    srDetail = 'Price is in discovery territory without an established historical S&R zone anchoring entry.';
  }

  // =========================================================================
  // ESSENTIAL FACTOR 3: Entry Confirmation (M15 closed candle confirmation required)
  // =========================================================================
  let entryStatus: ConfluenceCheckStatus;
  let entryDetail: string;
  const h1Frame = multiTimeframe.frames.H1;

  if (mode === 'BASELINE') {
    if (activeScenario.m15ConfirmationStatus === 'UNLOADED') {
      entryStatus = 'UNAVAILABLE';
      entryDetail = 'M15 candles are unloaded. Load M15 data to verify lower-timeframe entry confirmation.';
    } else if (activeScenario.m15ConfirmationStatus === 'CONFIRMED') {
      entryStatus = 'PASSED';
      entryDetail = `M15 structure is loaded and confirms ${targetBias.toLowerCase()} execution alignment.`;
    } else if (activeScenario.m15ConfirmationStatus === 'DEVELOPING') {
      entryStatus = 'DEVELOPING';
      entryDetail = 'M15 structure is neutral/developing; awaiting a confirmed M15 BOS/CHoCH close.';
    } else {
      entryStatus = 'FAILED';
      entryDetail = `M15 intraday structure opposes ${activeScenario.direction} entry.`;
    }
  } else {
    const closedBarConfirm = evaluateClosedBarEntryConfirmation({
      direction: activeScenario.direction,
      recentCandles: input.recentCandles,
      m15Candles: input.m15Candles,
      m15Status: activeScenario.m15ConfirmationStatus,
      entryZoneMin: activeScenario.entryZoneMin,
      entryZoneMax: activeScenario.entryZoneMax,
      safeAtr,
      marketStructure,
    });

    if (activeScenario.m15ConfirmationStatus === 'CONFIRMED') {
      if (Array.isArray(input.m15Candles) && input.m15Candles.length > 0 && !closedBarConfirm.confirmed) {
        entryStatus = 'DEVELOPING';
        entryDetail = closedBarConfirm.detail;
      } else {
        entryStatus = 'PASSED';
        entryDetail = closedBarConfirm.confirmed
          ? closedBarConfirm.detail
          : `M15 closed structure confirms ${targetBias.toLowerCase()} execution alignment.`;
      }
    } else if (activeScenario.m15ConfirmationStatus === 'UNLOADED') {
      if (closedBarConfirm.confirmed && h1Frame.status === 'LOADED' && h1Frame.trendDirection === targetBias) {
        entryStatus = 'PASSED';
        entryDetail = `M15 unloaded; H1 + closed ${input.timeframe} confirmation active (${closedBarConfirm.detail}).`;
      } else {
        entryStatus = 'DEVELOPING';
        entryDetail = `M15 candles unloaded — load M15 and verify closed candle rejection or failed reclaim before entering.`;
      }
    } else if (activeScenario.m15ConfirmationStatus === 'DEVELOPING') {
      if (
        Array.isArray(input.m15Candles) &&
        input.m15Candles.length > 0 &&
        closedBarConfirm.confirmed &&
        h1Frame.status === 'LOADED' &&
        h1Frame.trendDirection === targetBias
      ) {
        entryStatus = 'PASSED';
        entryDetail = closedBarConfirm.detail;
      } else {
        entryStatus = 'DEVELOPING';
        entryDetail = closedBarConfirm.detail;
      }
    } else {
      if (disagreement?.classification === 'NORMAL_PULLBACK' && activeScenario.structureConfirmed) {
        entryStatus = 'DEVELOPING';
        entryDetail = `M15 is retracing counter to ${input.timeframe} ${targetBias} trend (Normal Pullback); wait for M15 closed-candle shift at the ${activeScenario.direction === 'BUY' ? 'support' : 'resistance'} zone.`;
      } else {
        entryStatus = 'FAILED';
        entryDetail = `M15 intraday structure actively opposes ${activeScenario.direction} entry without pullback stabilization.`;
      }
    }
  }

  // =========================================================================
  // ESSENTIAL FACTOR 4: Risk-to-Reward & Geometry Adequacy
  // =========================================================================
  const confluenceMinRr =
    input.activeStrategy?.rulesSnapshot?.minRiskReward ?? (mode === 'BASELINE' ? 1.5 : 1.35);
  let rrStatus: ConfluenceCheckStatus;
  let rrDetail: string;
  if (!activeScenario.geometryValid) {
    rrStatus = 'FAILED';
    rrDetail = activeScenario.geometryErrors[0] ?? 'Trade setup geometry invalid.';
  } else if (activeScenario.isExtendedOrLate || activeScenario.riskRewardTp1 < (mode === 'BASELINE' ? 1.1 : 1.0)) {
    rrStatus = 'FAILED';
    rrDetail = `Suboptimal entry geometry (${activeScenario.riskRewardTp1.toFixed(2)}R to TP1${activeScenario.isExtendedOrLate ? '; price extended/into barrier' : ''}).`;
  } else if (
    activeScenario.riskRewardTp1 >= confluenceMinRr ||
    (!input.activeStrategy &&
      activeScenario.riskRewardTp1 >= (mode === 'BASELINE' ? 1.25 : 1.15) &&
      activeScenario.riskRewardTp2 >= 2.0)
  ) {
    rrStatus = 'PASSED';
    rrDetail = `Acceptable structural R:R (${activeScenario.riskRewardTp1.toFixed(2)}R to TP1 >= ${confluenceMinRr.toFixed(2)}R min, ${activeScenario.riskRewardTp2.toFixed(2)}R to TP2).`;
  } else {
    rrStatus = 'DEVELOPING';
    rrDetail = `Marginal R:R (${activeScenario.riskRewardTp1.toFixed(2)}R vs ${confluenceMinRr.toFixed(2)}R active min); waiting for deeper pullback into zone improves reward.`;
  }

  // =========================================================================
  // SUPPORTING FACTOR 5: Multi-Timeframe Context Agreement
  // =========================================================================
  let mtfStatus: ConfluenceCheckStatus;
  let mtfDetail: string;
  if (multiTimeframe.coverageStatus === 'INSUFFICIENT_MTF_DATA') {
    mtfStatus = mode === 'CALIBRATED' ? 'DEVELOPING' : 'UNAVAILABLE';
    mtfDetail = `${multiTimeframe.h4UnavailableNotice ? `${multiTimeframe.h4UnavailableNotice} ` : ''}Single-timeframe coverage (${multiTimeframe.loadedCoreTimeframes.join(', ') || input.timeframe} loaded); supporting MTF check deferred without blocking valid price action.`;
  } else if (
    (multiTimeframe.coverageStatus === 'FULL_STRUCTURAL_AGREEMENT' ||
      disagreement?.classification === 'ALIGNED') &&
    multiTimeframe.alignmentBias === targetBias
  ) {
    mtfStatus = 'PASSED';
    mtfDetail = disagreement?.implication ?? `Full structural agreement across loaded timeframes favouring ${targetBias.toLowerCase()}.`;
  } else if (
    mode === 'CALIBRATED' &&
    disagreement?.classification === 'NORMAL_PULLBACK' &&
    activeScenario.htfAligned
  ) {
    mtfStatus = 'PASSED';
    mtfDetail = `Normal Pullback: primary HTF trend remains ${targetBias} while lower timeframe retraces toward an actionable zone.`;
  } else if (
    (multiTimeframe.coverageStatus === 'PARTIAL_STRUCTURAL_AGREEMENT' &&
      multiTimeframe.alignmentBias === targetBias) ||
    (mode === 'CALIBRATED' &&
      (disagreement?.classification === 'DEVELOPING_REVERSAL' ||
        disagreement?.classification === 'COUNTERTREND_OPPORTUNITY'))
  ) {
    mtfStatus = 'DEVELOPING';
    mtfDetail = disagreement?.implication ?? `Partial structural agreement (${multiTimeframe.loadedCoreTimeframes.join(' + ')} loaded).`;
  } else {
    mtfStatus = 'FAILED';
    mtfDetail = disagreement?.implication ?? multiTimeframe.conflictNotes[0] ?? 'Loaded timeframes show genuine structural conflict.';
  }

  // =========================================================================
  // SUPPORTING FACTOR 6: Liquidity & Orderflow Draw (De-Correlated from AMD)
  // =========================================================================
  let liqStatus: ConfluenceCheckStatus;
  let liqDetail: string;
  let passedViaSweep = false;
  let matchedSweepEventId: string | null = null;

  if (!liquidity.providerValid || liquidity.confirmedCandleCount < 10) {
    liqStatus = 'UNAVAILABLE';
    liqDetail = 'Insufficient confirmed history to evaluate liquidity pools and sweeps.';
  } else {
    const lookback = mode === 'BASELINE' ? 5 : 10;
    const recentSweeps = liquidity.sweepEvents.slice(-lookback);
    const supSweep = recentSweeps
      .slice()
      .reverse()
      .find(
        (e) =>
          (isBuy && e.side === 'SSL' && e.classification === 'CONFIRMED_SWEEP') ||
          (!isBuy && e.side === 'BSL' && e.classification === 'CONFIRMED_SWEEP')
      );
    const supBreak = recentSweeps
      .slice()
      .reverse()
      .find(
        (e) =>
          (isBuy && e.side === 'BSL' && e.classification === 'CONSUMED_BREAKOUT') ||
          (!isBuy && e.side === 'SSL' && e.classification === 'CONSUMED_BREAKOUT')
      );
    const hasOpposingSweep = recentSweeps.some(
      (e) =>
        (isBuy && e.side === 'BSL' && e.classification === 'CONFIRMED_SWEEP') ||
        (!isBuy && e.side === 'SSL' && e.classification === 'CONFIRMED_SWEEP')
    );
    const targetPool = isBuy ? liquidity.nearestOverheadBsl : liquidity.nearestUnderlyingSsl;

    if (supSweep) {
      liqStatus = 'PASSED';
      passedViaSweep = true;
      matchedSweepEventId = supSweep.id;
      liqDetail = activeScenario.liquiditySweepStatus;
    } else if (supBreak) {
      liqStatus = 'PASSED';
      liqDetail = activeScenario.liquiditySweepStatus;
    } else if (hasOpposingSweep) {
      liqStatus = 'FAILED';
      liqDetail = activeScenario.liquiditySweepStatus;
    } else if (mode === 'CALIBRATED' && targetPool && !activeScenario.isExtendedOrLate) {
      liqStatus = 'DEVELOPING';
      liqDetail = `No opposing sweep; clear ${isBuy ? 'BSL' : 'SSL'} liquidity draw sits overhead/below at ${formatRawPrice(targetPool.price, input.decimalPlaces)}.`;
    } else if (liquidity.breakCandidates.length > 0) {
      liqStatus = 'DEVELOPING';
      liqDetail = 'Unresolved BREAK_CANDIDATE liquidity event awaiting follow-up closed-bar confirmation.';
    } else {
      liqStatus = mode === 'CALIBRATED' ? 'DEVELOPING' : 'FAILED';
      liqDetail = activeScenario.liquiditySweepStatus;
    }
  }

  // =========================================================================
  // SUPPORTING FACTOR 7: AMD Cycle & Indicator Trend Context (De-Correlated)
  // =========================================================================
  let amdStatus: ConfluenceCheckStatus;
  let amdDetail: string;
  let amdDecorrelatedNote: string | null = null;

  const ema20Ready = !indicatorReadiness || indicatorReadiness.ema20.readiness === 'READY';
  const ema50Ready = !indicatorReadiness || indicatorReadiness.ema50.readiness === 'READY';
  const emaTrendSupports =
    ema20Ready && ema50Ready
      ? isBuy
        ? input.currentPrice >= input.ema20 && input.ema20 >= input.ema50
        : input.currentPrice <= input.ema20 && input.ema20 <= input.ema50
      : ema20Ready
        ? isBuy
          ? input.currentPrice >= input.ema20
          : input.currentPrice <= input.ema20
        : false;
  const emaTrendOpposes =
    ema20Ready && ema50Ready
      ? isBuy
        ? input.currentPrice < input.ema20 && input.ema20 < input.ema50
        : input.currentPrice > input.ema20 && input.ema20 > input.ema50
      : false;

  if (!amd.providerValid || amd.confirmedCandleCount < 14) {
    amdStatus = 'UNAVAILABLE';
    amdDetail = 'Insufficient confirmed closed candles to evaluate causal AMD cycle.';
  } else if (mode === 'BASELINE') {
    if (
      (isBuy && amd.classification === 'BULLISH_DISTRIBUTION') ||
      (!isBuy && amd.classification === 'BEARISH_DISTRIBUTION') ||
      (amd.classification === 'CONFIRMED_MANIPULATION' &&
        amd.directionalInterpretation === targetBias &&
        activeScenario.structureConfirmed &&
        marketStructure.confirmedBias === targetBias)
    ) {
      amdStatus = 'PASSED';
      amdDetail = `AMD phase ${amd.classification.replace(/_/g, ' ')} confirms ${activeScenario.direction} directional flow.`;
    } else if (
      amd.classification === 'ACCUMULATION' ||
      amd.classification === 'CONFIRMED_MANIPULATION' ||
      (amd.classification === 'POTENTIAL_MANIPULATION' && amd.directionalInterpretation === targetBias)
    ) {
      amdStatus = 'DEVELOPING';
      amdDetail = `AMD phase ${amd.classification.replace(/_/g, ' ')} has NOT yet completed structural distribution follow-through.`;
    } else {
      amdStatus = 'FAILED';
      amdDetail =
        amd.classification === 'NO_CLEAR_AMD_PATTERN'
          ? 'No clear AMD pattern identified on confirmed candles.'
          : `AMD phase (${amd.classification.replace(/_/g, ' ')}) opposes ${activeScenario.direction}.`;
    }
  } else {
    const isDuplicateSweep =
      passedViaSweep &&
      amd.classification === 'CONFIRMED_MANIPULATION' &&
      amd.involvedLiquidityEvent?.eventId === matchedSweepEventId;

    if (isDuplicateSweep) {
      amdDecorrelatedNote =
        'De-correlated: sweep already counted under Liquidity; manipulation requires subsequent structural break + EMA follow-through.';
      if (emaTrendSupports && activeScenario.structureConfirmed && marketStructure.confirmedBias === targetBias) {
        amdStatus = 'PASSED';
        amdDetail = `Independent EMA & confirmed structure support ${activeScenario.direction} follow-through after liquidity sweep.`;
      } else {
        amdStatus = 'DEVELOPING';
        amdDetail = `Manipulation sweep detected without confirmed structural follow-through${!ema50Ready ? ' (EMA50 warming up)' : ''} — NOT confirmed distribution yet.`;
      }
    } else if (
      (isBuy && amd.classification === 'BULLISH_DISTRIBUTION') ||
      (!isBuy && amd.classification === 'BEARISH_DISTRIBUTION')
    ) {
      amdStatus = 'PASSED';
      amdDetail = `AMD phase ${amd.classification.replace(/_/g, ' ')} confirms ${activeScenario.direction} expansion flow${emaTrendSupports ? ' with aligned EMA trend' : ''}.`;
    } else if (
      amd.classification === 'CONFIRMED_MANIPULATION' &&
      amd.directionalInterpretation === targetBias
    ) {
      if (activeScenario.structureConfirmed && marketStructure.confirmedBias === targetBias && emaTrendSupports) {
        amdStatus = 'PASSED';
        amdDetail = `AMD manipulation followed by confirmed ${targetBias.toLowerCase()} structure and aligned EMAs.`;
      } else {
        amdStatus = 'DEVELOPING';
        amdDetail = `Liquidity sweep / manipulation detected leaning ${targetBias.toLowerCase()}, but structural distribution follow-through is still pending.`;
      }
    } else if (
      (isBuy && amd.classification === 'BEARISH_DISTRIBUTION') ||
      (!isBuy && amd.classification === 'BULLISH_DISTRIBUTION') ||
      (amd.classification === 'CONFIRMED_MANIPULATION' && amd.directionalInterpretation === oppBias)
    ) {
      amdStatus = 'FAILED';
      amdDetail = `Module 4 AMD (${amd.classification.replace(/_/g, ' ')}) opposes ${activeScenario.direction}.`;
    } else if (!ema50Ready) {
      amdStatus = 'DEVELOPING';
      amdDetail = `EMA50 is still warming up (${amd.classification.replace(/_/g, ' ').toLowerCase()}) — trend indicator confirmation incomplete.`;
    } else if (emaTrendSupports) {
      amdStatus = 'PASSED';
      amdDetail = `EMA 20/50 trend posture supports ${activeScenario.direction} continuation (${amd.classification === 'NO_CLEAR_AMD_PATTERN' ? 'clean trend without forced AMD range' : `AMD ${amd.classification.toLowerCase()}`}).`;
    } else if (emaTrendOpposes && amd.classification === 'NO_CLEAR_AMD_PATTERN') {
      amdStatus = 'FAILED';
      amdDetail = `No supportive AMD phase and price sits on the opposing side of EMA 20/50.`;
    } else {
      amdStatus = 'DEVELOPING';
      amdDetail = `AMD (${amd.classification.replace(/_/g, ' ')}) and EMA posture are neutral/developing.`;
    }
  }

  const checks: ConfluenceCheckItem[] = [
    Object.freeze({
      id: 'MARKET_STRUCTURE',
      label: 'Market Structure Alignment',
      tier: 'ESSENTIAL' as ConfluenceTier,
      status: msStatus,
      detail: msDetail,
    }),
    Object.freeze({
      id: 'SR_POSITIONING',
      label: 'S&R Zone Positioning',
      tier: 'ESSENTIAL' as ConfluenceTier,
      status: srStatus,
      detail: srDetail,
    }),
    Object.freeze({
      id: 'ENTRY_CONFIRMATION',
      label: mode === 'CALIBRATED' ? 'Entry Confirmation (M15 / H1-H4)' : 'Entry Confirmation (M15)',
      tier: 'ESSENTIAL' as ConfluenceTier,
      status: entryStatus,
      detail: entryDetail,
    }),
    Object.freeze({
      id: 'RISK_REWARD',
      label: 'Risk-to-Reward Adequacy',
      tier: 'ESSENTIAL' as ConfluenceTier,
      status: rrStatus,
      detail: rrDetail,
    }),
    Object.freeze({
      id: 'MTF_AGREEMENT',
      label: 'Multi-Timeframe Context',
      tier: 'SUPPORTING' as ConfluenceTier,
      status: mtfStatus,
      detail: mtfDetail,
    }),
    Object.freeze({
      id: 'LIQUIDITY_CONFIRMATION',
      label: 'Liquidity Confirmation',
      tier: 'SUPPORTING' as ConfluenceTier,
      status: liqStatus,
      detail: liqDetail,
    }),
    Object.freeze({
      id: 'AMD_ALIGNMENT',
      label: mode === 'CALIBRATED' ? 'AMD & Trend Context' : 'AMD Alignment',
      tier: 'SUPPORTING' as ConfluenceTier,
      status: amdStatus,
      detail: amdDetail,
      decorrelatedNote: amdDecorrelatedNote,
    }),
  ];

  const essentialChecks = checks.filter((c) => c.tier === 'ESSENTIAL');
  const supportingChecks = checks.filter((c) => c.tier === 'SUPPORTING');
  const essentialPassed = essentialChecks.filter((c) => c.status === 'PASSED').length;
  const supportingPassed = supportingChecks.filter((c) => c.status === 'PASSED').length;
  const passedCount = essentialPassed + supportingPassed;
  const availableChecks = checks.filter((c) => c.status !== 'UNAVAILABLE').length;

  const tier: 'STRONG' | 'MODERATE' | 'WEAK' =
    mode === 'BASELINE'
      ? passedCount >= 5
        ? 'STRONG'
        : passedCount >= 3
          ? 'MODERATE'
          : 'WEAK'
      : essentialPassed === 4 && supportingPassed >= 2
        ? 'STRONG'
        : essentialPassed >= 3 && passedCount >= 4
          ? 'MODERATE'
          : 'WEAK';

  return {
    passedCount,
    totalChecks: 7,
    availableChecks,
    essentialPassed,
    essentialTotal: 4,
    supportingPassed,
    supportingTotal: 3,
    tier,
    checks: Object.freeze(checks),
    nonProbabilityDisclaimer:
      'Confluence separates 4 Essential confirmation factors from 3 de-correlated Supporting factors. Scores measure deterministic rule alignment — NOT a win-rate probability or performance guarantee.',
  };
}

function buildTradeRiskChecks(params: {
  scenario: EnrichedScenario;
  newsRisk: NewsRiskAssessment;
  input: TradeSetupEngineInput;
}): {
  overallStatus: 'ACCEPTABLE' | 'CAUTION' | 'BLOCKED';
  checks: ReadonlyArray<TradeRiskCheckItem>;
  mainRisk: string;
} {
  const { scenario, newsRisk, input } = params;
  const dp = input.decimalPlaces;
  const isBuy = scenario.direction === 'BUY';

  const slBeyondStructure = isBuy
    ? scenario.stopLoss < scenario.invalidationLevel
    : scenario.stopLoss > scenario.invalidationLevel;

  const isInvalidated = isBuy
    ? input.currentPrice < scenario.invalidationLevel
    : input.currentPrice > scenario.invalidationLevel;

  const realisticTargets = scenario.geometryValid && scenario.riskRewardTp1 >= 1.05;

  const newsCheckStatus: 'PASS' | 'CAUTION' | 'FAIL' =
    newsRisk.regime === 'ACTIVE_RESTRICTION'
      ? 'FAIL'
      : newsRisk.regime === 'HIGH_IMPACT_APPROACHING' || newsRisk.regime === 'ELEVATED_VOLATILITY'
        ? 'CAUTION'
        : 'PASS';

  const checks: TradeRiskCheckItem[] = [
    Object.freeze({
      id: 'STOP_BEYOND_STRUCTURE',
      label: 'Stop Loss Beyond Structure',
      status: slBeyondStructure ? 'PASS' : 'FAIL',
      detail: slBeyondStructure
        ? `Stop loss (${formatRawPrice(scenario.stopLoss, dp)}) sits beyond structural invalidation (${formatRawPrice(scenario.invalidationLevel, dp)}).`
        : `Stop loss (${formatRawPrice(scenario.stopLoss, dp)}) is not cleanly beyond invalidation.`,
    }),
    Object.freeze({
      id: 'REALISTIC_TARGETS',
      label: 'Realistic Structural Targets',
      status: realisticTargets ? 'PASS' : 'CAUTION',
      detail: `TP1 ${formatRawPrice(scenario.tp1, dp)} and TP2 ${formatRawPrice(scenario.tp2, dp)} are anchored to opposing S&R / liquidity levels.`,
    }),
    Object.freeze({
      id: 'ACCEPTABLE_RR',
      label: 'Acceptable Risk-to-Reward',
      status:
        scenario.riskRewardTp1 >= (input.activeStrategy?.rulesSnapshot?.minRiskReward ?? 1.35) ||
        (!input.activeStrategy &&
          scenario.riskRewardTp1 >= 1.15 &&
          scenario.riskRewardTp2 >= 2.0)
          ? 'PASS'
          : scenario.riskRewardTp1 >= 1.0
            ? 'CAUTION'
            : 'FAIL',
      detail: `TP1 delivers ${scenario.riskRewardTp1.toFixed(2)}R (active min ${(input.activeStrategy?.rulesSnapshot?.minRiskReward ?? 1.35).toFixed(2)}R) and TP2 delivers ${scenario.riskRewardTp2.toFixed(2)}R.`,
    }),
    Object.freeze({
      id: 'NOT_EXTENDED',
      label: 'Price Not Extended / Late',
      status: scenario.isExtendedOrLate ? 'FAIL' : scenario.isApproachingZone ? 'CAUTION' : 'PASS',
      detail: scenario.isExtendedOrLate
        ? scenario.opportunityPassedReason ?? 'Price has moved too far from optimal zone.'
        : scenario.isApproachingZone
          ? `Price is ${scenario.distFromEntryZoneAtr.toFixed(1)}× ATR from zone; awaiting pullback closer to entry.`
          : 'Price remains within practical execution distance of the entry zone.',
    }),
    Object.freeze({
      id: 'MACRO_NEWS_RISK',
      label: 'Macro & News Volatility Risk',
      status: newsCheckStatus,
      detail: `${newsRisk.regimeLabel ?? newsRisk.riskLevel}: ${newsRisk.executionGuidance ?? newsRisk.goldImpactSummary}`,
    }),
    Object.freeze({
      id: 'NOT_INVALIDATED',
      label: 'Setup Still Valid',
      status: isInvalidated ? 'FAIL' : 'PASS',
      detail: isInvalidated
        ? `Current price (${formatRawPrice(input.currentPrice, dp)}) has already breached invalidation (${formatRawPrice(scenario.invalidationLevel, dp)}).`
        : `Invalidation level (${formatRawPrice(scenario.invalidationLevel, dp)}) remains intact.`,
    }),
  ];

  const failedChecks = checks.filter((c) => c.status === 'FAIL');
  const cautionChecks = checks.filter((c) => c.status === 'CAUTION');

  const overallStatus: 'ACCEPTABLE' | 'CAUTION' | 'BLOCKED' =
    failedChecks.length > 0 ? 'BLOCKED' : cautionChecks.length > 0 ? 'CAUTION' : 'ACCEPTABLE';

  const mainRisk =
    failedChecks[0]?.detail ??
    cautionChecks[0]?.detail ??
    `Invalidation if ${input.timeframe} closes ${isBuy ? 'below' : 'above'} ${formatRawPrice(scenario.invalidationLevel, dp)}.`;

  return {
    overallStatus,
    checks: Object.freeze(checks),
    mainRisk,
  };
}

function buildWaitDiagnosis(params: {
  isWait: boolean;
  primaryReasonCode: WaitRejectionReasonCode | null;
  primaryReason: string;
  confluenceChecks: ReadonlyArray<ConfluenceCheckItem>;
  bullishScenario: EnrichedScenario;
  bearishScenario: EnrichedScenario;
  preferredDirection: MarketBias;
  input: TradeSetupEngineInput;
}): WaitDiagnosis {
  const {
    isWait,
    primaryReasonCode,
    primaryReason,
    confluenceChecks,
    bullishScenario,
    bearishScenario,
    preferredDirection,
    input,
  } = params;
  const dp = input.decimalPlaces;

  const failedConfirmationFactors = confluenceChecks
    .filter((c) => c.status !== 'PASSED')
    .sort((a, b) => {
      const tierWeight = (t?: ConfluenceTier) => (t === 'ESSENTIAL' ? 0 : 1);
      return tierWeight(a.tier) - tierWeight(b.tier);
    })
    .map((c) =>
      Object.freeze({
        id: c.id,
        label: c.label,
        tier: c.tier ?? 'SUPPORTING',
        status: c.status,
        detail: c.detail,
      })
    );

  // Determine nearest opportunity zone
  const buyHasRealZone =
    bullishScenario.keyZoneSource === 'HISTORICAL' || bullishScenario.keyZoneSource === 'MANUAL';
  const sellHasRealZone =
    bearishScenario.keyZoneSource === 'HISTORICAL' || bearishScenario.keyZoneSource === 'MANUAL';

  let nearestZoneSide: 'BUY' | 'SELL' | 'BOTH' | 'NONE' = 'NONE';
  let nearestZoneLabel = 'No confirmed historical S&R zone nearby';
  let nearestZoneLow: number | null = null;
  let nearestZoneHigh: number | null = null;
  let nearestDistAtr: number | null = null;

  if (preferredDirection === 'BULLISH' && buyHasRealZone) {
    nearestZoneSide = 'BUY';
    nearestZoneLabel = bullishScenario.keyZoneLabel;
    nearestZoneLow = bullishScenario.entryZoneMin;
    nearestZoneHigh = bullishScenario.entryZoneMax;
    nearestDistAtr = bullishScenario.distFromEntryZoneAtr;
  } else if (preferredDirection === 'BEARISH' && sellHasRealZone) {
    nearestZoneSide = 'SELL';
    nearestZoneLabel = bearishScenario.keyZoneLabel;
    nearestZoneLow = bearishScenario.entryZoneMin;
    nearestZoneHigh = bearishScenario.entryZoneMax;
    nearestDistAtr = bearishScenario.distFromEntryZoneAtr;
  } else if (buyHasRealZone && sellHasRealZone) {
    const buyCloser = bullishScenario.distFromEntryZoneAtr <= bearishScenario.distFromEntryZoneAtr;
    const closer = buyCloser ? bullishScenario : bearishScenario;
    nearestZoneSide = Math.abs(bullishScenario.distFromEntryZoneAtr - bearishScenario.distFromEntryZoneAtr) <= 0.35
      ? 'BOTH'
      : buyCloser
        ? 'BUY'
        : 'SELL';
    nearestZoneLabel = closer.keyZoneLabel;
    nearestZoneLow = closer.entryZoneMin;
    nearestZoneHigh = closer.entryZoneMax;
    nearestDistAtr = closer.distFromEntryZoneAtr;
  } else if (buyHasRealZone) {
    nearestZoneSide = 'BUY';
    nearestZoneLabel = bullishScenario.keyZoneLabel;
    nearestZoneLow = bullishScenario.entryZoneMin;
    nearestZoneHigh = bullishScenario.entryZoneMax;
    nearestDistAtr = bullishScenario.distFromEntryZoneAtr;
  } else if (sellHasRealZone) {
    nearestZoneSide = 'SELL';
    nearestZoneLabel = bearishScenario.keyZoneLabel;
    nearestZoneLow = bearishScenario.entryZoneMin;
    nearestZoneHigh = bearishScenario.entryZoneMax;
    nearestDistAtr = bearishScenario.distFromEntryZoneAtr;
  }

  const minWaitRr = input.activeStrategy?.rulesSnapshot?.minRiskReward ?? 1.35;
  const buyActivationCondition = `Bullish closed-candle rejection or BOS inside ${formatRawPrice(bullishScenario.entryZoneMin, dp)}–${formatRawPrice(bullishScenario.entryZoneMax, dp)} holding above ${formatRawPrice(bullishScenario.invalidationLevel, dp)} with >= ${minWaitRr.toFixed(2)}R runway toward ${formatRawPrice(bullishScenario.tp1, dp)}.`;
  const sellActivationCondition = `Bearish closed-candle rejection or BOS inside ${formatRawPrice(bearishScenario.entryZoneMin, dp)}–${formatRawPrice(bearishScenario.entryZoneMax, dp)} holding below ${formatRawPrice(bearishScenario.invalidationLevel, dp)} with >= ${minWaitRr.toFixed(2)}R runway toward ${formatRawPrice(bearishScenario.tp1, dp)}.`;
  const dualInvalidationCondition = `BUY thesis invalidates on a confirmed ${input.timeframe} close below ${formatRawPrice(bullishScenario.invalidationLevel, dp)}; SELL thesis invalidates on a confirmed ${input.timeframe} close above ${formatRawPrice(bearishScenario.invalidationLevel, dp)}.`;

  return Object.freeze({
    isWait,
    primaryReasonCode,
    primaryReasonLabel: primaryReasonCode
      ? getWaitRejectionReasonLabel(primaryReasonCode)
      : 'Setup Confirmed',
    primaryReason,
    failedConfirmationFactors: Object.freeze(failedConfirmationFactors),
    nearestOpportunityZone: Object.freeze({
      side: nearestZoneSide,
      label: nearestZoneLabel,
      zoneLow: nearestZoneLow,
      zoneHigh: nearestZoneHigh,
      distanceAtr: nearestDistAtr,
    }),
    buyActivationCondition,
    sellActivationCondition,
    dualInvalidationCondition,
  });
}

function buildElevenPointRecommendation(params: {
  input: TradeSetupEngineInput;
  preferredDirection: MarketBias;
  opportunityClassification: OpportunityClassification;
  decision: TradeDecisionClassification;
  bullishScenario: EnrichedScenario;
  bearishScenario: EnrichedScenario;
  activeScenario: EnrichedScenario;
  waitDiagnosis: WaitDiagnosis;
}): StructuredElevenPointRecommendation {
  const {
    input,
    preferredDirection,
    opportunityClassification,
    decision,
    bullishScenario,
    bearishScenario,
    activeScenario,
    waitDiagnosis,
  } = params;
  const dp = input.decimalPlaces;
  const ms = input.marketStructure;
  const mtf = input.multiTimeframe;

  const isBuyConfirmed = decision === 'BUY_CONDITIONAL' || (opportunityClassification === 'CONFIRMED_SETUP' && activeScenario.direction === 'BUY');
  const isSellConfirmed = decision === 'SELL_CONDITIONAL' || (opportunityClassification === 'CONFIRMED_SETUP' && activeScenario.direction === 'SELL');

  const buildBrief = (sc: EnrichedScenario, confirmed: boolean): ElevenPointScenarioBrief => {
    const isBuy = sc.direction === 'BUY';
    const isInvalidated = isBuy
      ? input.currentPrice < sc.invalidationLevel
      : input.currentPrice > sc.invalidationLevel;
    const valid = sc.geometryValid && !isInvalidated && sc.riskRewardTp1 >= 1.0;
    const status: 'CONFIRMED' | 'DEVELOPING' | 'INVALID' = !valid
      ? 'INVALID'
      : confirmed
        ? 'CONFIRMED'
        : 'DEVELOPING';
    const isCountertrend =
      ms.confirmedBias !== 'NEUTRAL' &&
      ((isBuy && ms.confirmedBias === 'BEARISH') || (!isBuy && ms.confirmedBias === 'BULLISH'));

    return Object.freeze({
      valid,
      status,
      isCountertrend,
      summary: !valid
        ? `${sc.direction} scenario invalid (${!sc.geometryValid ? 'geometry check failed' : isInvalidated ? 'invalidation already breached' : `compressed ${sc.riskRewardTp1.toFixed(2)}R`}).`
        : `${isCountertrend ? 'Countertrend ' : ''}${sc.direction} at ${sc.keyZoneLabel} (${sc.evidenceScore.toFixed(1)} evidence score, ${sc.riskRewardTp1.toFixed(2)}R to TP1).`,
      entryZone: `${formatRawPrice(sc.entryZoneMin, dp)}–${formatRawPrice(sc.entryZoneMax, dp)}`,
      stopLoss: `${formatRawPrice(sc.stopLoss, dp)} (beyond structural invalidation ${formatRawPrice(sc.invalidationLevel, dp)})`,
      targetsAndRr: `TP1 ${formatRawPrice(sc.tp1, dp)} (${sc.riskRewardTp1.toFixed(2)}R) · TP2 ${formatRawPrice(sc.tp2, dp)} (${sc.riskRewardTp2.toFixed(2)}R)${sc.tp3 ? ` · TP3 ${formatRawPrice(sc.tp3, dp)}` : ''}`,
      invalidation: sc.invalidationReason,
      confirmationRequired: sc.confirmationRequired,
    });
  };

  const preferredBuyScenario = buildBrief(bullishScenario, isBuyConfirmed);
  const preferredSellScenario = buildBrief(bearishScenario, isSellConfirmed);
  const bothScenariosConditionallyValid =
    preferredBuyScenario.valid && preferredSellScenario.valid;

  const overallMarketDirection =
    mtf.disagreementAnalysis
      ? `${mtf.alignmentBias} (${mtf.disagreementAnalysis.label})`
      : `${ms.confirmedBias} on ${input.timeframe}`;

  return Object.freeze({
    overallMarketDirection,
    directionalBias: preferredDirection,
    currentMarketStructure: `${input.timeframe} ${ms.summaryLabel} (${ms.regime.replace(/_/g, ' ')})`,
    opportunityClassification,
    opportunityLabel: formatOpportunityLabel(opportunityClassification),
    preferredBuyScenario,
    preferredSellScenario,
    bothScenariosConditionallyValid,
    entryConfirmationRequirements: activeScenario.confirmationRequired,
    stopLossLogic: `Structural stop at ${formatRawPrice(activeScenario.stopLoss, dp)} placed 0.35× ATR beyond ${input.timeframe} invalidation (${formatRawPrice(activeScenario.invalidationLevel, dp)}) to survive routine stop-runs.`,
    targetsAndRiskReward: `TP1 ${formatRawPrice(activeScenario.tp1, dp)} (${activeScenario.riskRewardTp1.toFixed(2)}R) · TP2 ${formatRawPrice(activeScenario.tp2, dp)} (${activeScenario.riskRewardTp2.toFixed(2)}R)${activeScenario.tp3 ? ` · TP3 ${formatRawPrice(activeScenario.tp3, dp)} (${activeScenario.riskRewardTp3?.toFixed(2) ?? '—'}R)` : ''}`,
    waitReason: waitDiagnosis.isWait ? waitDiagnosis.primaryReason : null,
  });
}

function buildStageBriefs(params: {
  input: TradeSetupEngineInput;
  decision: TradeDecisionClassification;
  decisionLabel: string;
  opportunityLabel: string;
  preferredDirection: MarketBias;
  activeScenario: DirectionalSetupScenario;
  confluencePassed: number;
  essentialPassed: number;
  supportingPassed: number;
  newsRisk: NewsRiskAssessment;
  decisionRationale: string;
  nextMoveToWatch: string;
}): ReadonlyArray<StageBriefItem> {
  const {
    input,
    decisionLabel,
    opportunityLabel,
    preferredDirection,
    activeScenario,
    confluencePassed,
    essentialPassed,
    supportingPassed,
    newsRisk,
    decisionRationale,
    nextMoveToWatch,
  } = params;
  const {
    symbol,
    timeframe,
    currentPrice,
    decimalPlaces: dp,
    ema20,
    ema50,
    atr14,
    indicatorReadiness,
    marketStructure,
    supportResistance,
    liquidity,
    amd,
    multiTimeframe,
  } = input;

  const supText = supportResistance.nearestSupport
    ? `${formatRawPrice(supportResistance.nearestSupport.zoneLow, dp)}–${formatRawPrice(supportResistance.nearestSupport.zoneHigh, dp)}`
    : 'none in loaded history';
  const resText = supportResistance.nearestResistance
    ? `${formatRawPrice(supportResistance.nearestResistance.zoneLow, dp)}–${formatRawPrice(supportResistance.nearestResistance.zoneHigh, dp)}`
    : 'overhead price discovery';

  const biasToLean = (b: MarketBias): 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNCLEAR' =>
    b === 'BULLISH' ? 'BULLISH' : b === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';

  const ema50Caveat = indicatorReadiness?.emaAlignmentCaveat
    ? ` ${indicatorReadiness.emaAlignmentCaveat}`
    : '';
  const h4Notice = multiTimeframe.h4UnavailableNotice
    ? ` ${multiTimeframe.h4UnavailableNotice}`
    : '';

  const lastSwingHigh = getLastSwingBySide(marketStructure, 'HIGH');
  const lastSwingLow = getLastSwingBySide(marketStructure, 'LOW');

  const stage1: StageBriefItem = Object.freeze({
    stageNumber: 1,
    id: 'OVERALL_CONDITIONS',
    title: 'Stage 1: Overall Market Conditions',
    status: input.dataReliable ? 'AVAILABLE' : 'PARTIAL',
    directionalLean:
      marketStructure.regime === 'INSUFFICIENT_DATA'
        ? 'UNCLEAR'
        : biasToLean(marketStructure.confirmedBias),
    headline: `${symbol} at ${formatRawPrice(currentPrice, dp)} (${timeframe} ${marketStructure.regime.replace(/_/g, ' ')})`,
    structuredSummary: `${symbol} trades at ${formatRawPrice(currentPrice, dp)} (${input.dataFreshnessLabel}) with ${timeframe} ATR(14) at ${formatRawPrice(atr14, dp)} and price ${currentPrice >= ema20 ? 'above' : 'below'} ${timeframe} EMA20 (${formatRawPrice(ema20, dp)}) / ${currentPrice >= ema50 ? 'above' : 'below'} ${timeframe} EMA50 (${formatRawPrice(ema50, dp)}).${ema50Caveat}${h4Notice} Market regime is ${marketStructure.regime.replace(/_/g, ' ')} between support ${supText} and resistance ${resText}.`,
    supportingEvidence: Object.freeze([
      `Source timeframe: ${timeframe} (${input.provider}, ${marketStructure.confirmedCandleCount} confirmed closed bars)`,
      `${timeframe} EMA20: ${formatRawPrice(ema20, dp)} (${indicatorReadiness?.ema20.readiness ?? 'READY'}) | EMA50: ${formatRawPrice(ema50, dp)} (${indicatorReadiness?.ema50.readiness ?? 'READY'}) | ATR(14): ${formatRawPrice(atr14, dp)} (${indicatorReadiness?.atr14.readiness ?? 'READY'})`,
      `Volume: ${indicatorReadiness?.volume.readiness ?? 'UNAVAILABLE'} (${indicatorReadiness?.volume.note ?? 'OTC spot volume unavailable'})`,
    ]),
    invalidationNote: activeScenario.invalidationReason,
    watchNext: nextMoveToWatch,
  });

  const stage2: StageBriefItem = Object.freeze({
    stageNumber: 2,
    id: 'MARKET_STRUCTURE',
    title: 'Stage 2: Market Structure Analysis',
    status: marketStructure.regime === 'INSUFFICIENT_DATA' ? 'UNAVAILABLE' : 'AVAILABLE',
    directionalLean:
      marketStructure.regime === 'INSUFFICIENT_DATA'
        ? 'UNCLEAR'
        : biasToLean(marketStructure.confirmedBias),
    headline: `${timeframe} ${marketStructure.summaryLabel} (${marketStructure.swings.length} confirmed swings)`,
    structuredSummary: `${marketStructure.reasoning} Latest confirmed ${timeframe} event: ${marketStructure.latestEvent ? `${marketStructure.latestEvent.type.replace(/_/g, ' ')} at ${formatRawPrice(marketStructure.latestEvent.brokenPrice, dp)}` : 'no confirmed BOS/CHoCH yet'}.`,
    supportingEvidence: Object.freeze([
      `Last confirmed ${timeframe} swing high: ${lastSwingHigh ? `${formatRawPrice(lastSwingHigh.price, dp)} (${lastSwingHigh.classification})` : 'None'}`,
      `Last confirmed ${timeframe} swing low: ${lastSwingLow ? `${formatRawPrice(lastSwingLow.price, dp)} (${lastSwingLow.classification})` : 'None'}`,
      `Confirmed BOS/CHoCH events: ${marketStructure.events.length} | Developing status: ${marketStructure.developing.status}`,
    ]),
    invalidationNote:
      marketStructure.confirmedBias === 'BULLISH' && lastSwingLow
        ? `A confirmed ${timeframe} close below ${formatRawPrice(lastSwingLow.price, dp)} triggers bearish CHoCH and invalidates bullish structure.`
        : marketStructure.confirmedBias === 'BEARISH' && lastSwingHigh
          ? `A confirmed ${timeframe} close above ${formatRawPrice(lastSwingHigh.price, dp)} triggers bullish CHoCH and invalidates bearish structure.`
          : `A decisive closed break outside the current ${timeframe} swing boundaries establishes directional control.`,
    watchNext:
      marketStructure.regime === 'TRANSITIONAL'
        ? `Watch for a follow-up ${timeframe} BOS candle close in the direction of the recent CHoCH to confirm trend transition.`
        : `Monitor whether the next ${timeframe} swing pullback holds prior structure before continuing.`,
  });

  const stage3: StageBriefItem = Object.freeze({
    stageNumber: 3,
    id: 'SUPPORT_RESISTANCE',
    title: 'Stage 3: Support & Resistance Zones',
    status:
      supportResistance.autoZones.length > 0 || supportResistance.manualLevels.length > 0
        ? 'AVAILABLE'
        : 'PARTIAL',
    directionalLean:
      supportResistance.nearestSupport && !supportResistance.nearestResistance
        ? 'BULLISH'
        : supportResistance.nearestResistance && !supportResistance.nearestSupport
          ? 'BEARISH'
          : biasToLean(preferredDirection),
    headline: `${timeframe} Support ${supText} · Resistance ${resText}`,
    structuredSummary: `Module 2 (${timeframe}) identified ${supportResistance.autoZones.length} bounded ATR-aware historical zone(s) and ${supportResistance.manualLevels.length} isolated user manual level(s). ${supportResistance.nearestSupport ? `Nearest support sits at ${formatRawPrice(supportResistance.nearestSupport.centerPrice, dp)} (${supportResistance.nearestSupport.strengthLabel}, ${supportResistance.nearestSupport.visitCount} visits).` : 'No confirmed historical support sits below price.'} ${supportResistance.nearestResistance ? `Nearest resistance sits at ${formatRawPrice(supportResistance.nearestResistance.centerPrice, dp)} (${supportResistance.nearestResistance.strengthLabel}, ${supportResistance.nearestResistance.visitCount} visits).` : 'Price is in overhead discovery with no historical resistance above.'}`,
    supportingEvidence: Object.freeze([
      `Auto zones (${timeframe}): ${supportResistance.autoZones.length} (ATR used: ${supportResistance.atr14Used ? formatRawPrice(supportResistance.atr14Used, dp) : 'N/A'})`,
      `Manual levels preserved separately: ${supportResistance.manualLevels.length}`,
      `Nearest support: ${supText} | Nearest resistance: ${resText}`,
    ]),
    invalidationNote: `A decisive ${timeframe} candle close cleanly outside a zone flips its role from support to resistance (or vice versa) and marks the prior boundary BROKEN.`,
    watchNext: `Watch for confirmed ${timeframe} candle reactions or decisive closes through the nearest intact S&R boundary.`,
  });

  const latestSweep = liquidity.sweepEvents[liquidity.sweepEvents.length - 1] ?? null;
  const stage4: StageBriefItem = Object.freeze({
    stageNumber: 4,
    id: 'LIQUIDITY',
    title: 'Stage 4: Liquidity & Sweep Analysis',
    status: liquidity.confirmedCandleCount >= 10 ? 'AVAILABLE' : 'PARTIAL',
    directionalLean:
      latestSweep?.classification === 'CONFIRMED_SWEEP'
        ? latestSweep.side === 'SSL'
          ? 'BULLISH'
          : 'BEARISH'
        : 'NEUTRAL',
    headline: `${timeframe} ${liquidity.pools.length} pools · ${liquidity.eqhPools.length} EQH / ${liquidity.eqlPools.length} EQL · ${liquidity.sweepEvents.length} sweep(s)`,
    structuredSummary: `Module 3 (${timeframe}) tracks ${liquidity.pools.length} liquidity pools (${liquidity.eqhPools.length} EQH, ${liquidity.eqlPools.length} EQL) with nearest overhead BSL at ${liquidity.nearestOverheadBsl ? formatRawPrice(liquidity.nearestOverheadBsl.price, dp) : 'none'} and nearest underlying SSL at ${liquidity.nearestUnderlyingSsl ? formatRawPrice(liquidity.nearestUnderlyingSsl.price, dp) : 'none'}. ${latestSweep ? `Latest event: ${latestSweep.classification.replace(/_/g, ' ')} on ${latestSweep.kind} at ${formatRawPrice(latestSweep.originalLiquidityPrice, dp)}.` : 'No confirmed liquidity sweep recorded in recent closed bars.'}`,
    supportingEvidence: Object.freeze([
      `Overhead BSL: ${liquidity.nearestOverheadBsl ? `${formatRawPrice(liquidity.nearestOverheadBsl.price, dp)} (${liquidity.nearestOverheadBsl.kind}, ${liquidity.nearestOverheadBsl.status})` : 'None'}`,
      `Underlying SSL: ${liquidity.nearestUnderlyingSsl ? `${formatRawPrice(liquidity.nearestUnderlyingSsl.price, dp)} (${liquidity.nearestUnderlyingSsl.kind}, ${liquidity.nearestUnderlyingSsl.status})` : 'None'}`,
      `Break candidates pending confirmation: ${liquidity.breakCandidates.length} | Rejected adjacent swings (<3 bars): ${liquidity.clusteringStats.rejectedAdjacentCount}`,
    ]),
    invalidationNote: 'A genuine closed-bar breakout beyond a swept liquidity pool cancels the sweep-reversal thesis and signals continuation.',
    watchNext:
      liquidity.breakCandidates.length > 0
        ? 'Watch the next closed bar to resolve the pending BREAK_CANDIDATE into either a confirmed sweep or genuine breakout.'
        : 'Monitor price behaviour as it approaches the nearest intact BSL/SSL or EQH/EQL pool.',
  });

  const stage5: StageBriefItem = Object.freeze({
    stageNumber: 5,
    id: 'AMD',
    title: 'Stage 5: AMD (Accumulation, Manipulation & Distribution)',
    status: amd.confirmedCandleCount >= 14 ? 'AVAILABLE' : 'PARTIAL',
    directionalLean:
      amd.classification === 'NO_CLEAR_AMD_PATTERN'
        ? 'NEUTRAL'
        : biasToLean(amd.directionalInterpretation),
    headline: `${timeframe} ${amd.classification.replace(/_/g, ' ')} (${amd.evidenceQuality} evidence)`,
    structuredSummary: amd.summary,
    supportingEvidence: amd.supportingEvidence.slice(0, 4),
    invalidationNote:
      amd.invalidatingConditions[0] ??
      'A decisive structural close opposing the current AMD phase invalidates the hypothesis.',
    watchNext: amd.nextEventToWatch,
  });

  const disagree = multiTimeframe.disagreementAnalysis;
  const stage6: StageBriefItem = Object.freeze({
    stageNumber: 6,
    id: 'MULTI_TIMEFRAME',
    title: 'Stage 6: Multi-Timeframe Alignment',
    status: multiTimeframe.coverageStatus === 'INSUFFICIENT_MTF_DATA' ? 'PARTIAL' : 'AVAILABLE',
    directionalLean:
      multiTimeframe.coverageStatus === 'INSUFFICIENT_MTF_DATA'
        ? 'UNCLEAR'
        : biasToLean(multiTimeframe.alignmentBias),
    headline: disagree
      ? `${disagree.label} (${multiTimeframe.loadedTimeframeCount}/6 TFs loaded)`
      : `${multiTimeframe.coverageStatus.replace(/_/g, ' ')} (${multiTimeframe.loadedTimeframeCount}/6 TFs loaded)`,
    structuredSummary: disagree
      ? `${disagree.implication} ${multiTimeframe.interactionSummary}`
      : multiTimeframe.interactionSummary,
    supportingEvidence: Object.freeze(
      disagree
        ? [
            disagree.d1Context,
            disagree.h4PrimaryDirection,
            disagree.h1SetupDevelopment,
            disagree.m15EntryConfirmation,
          ]
        : [
            `Loaded core timeframes (H4/H1/M15): ${multiTimeframe.loadedCoreTimeframes.length > 0 ? multiTimeframe.loadedCoreTimeframes.join(', ') : 'None'}`,
            `Missing core timeframes: ${multiTimeframe.missingCoreTimeframes.length > 0 ? multiTimeframe.missingCoreTimeframes.join(', ') : 'None (full core coverage)'}`,
            `Dominant alignment: ${multiTimeframe.alignmentBias}`,
          ]
    ),
    invalidationNote: 'Higher-timeframe structural breaks override lower-timeframe setups; never assume unloaded timeframes agree.',
    watchNext: multiTimeframe.entryConfirmationNeeded,
  });

  const stage7: StageBriefItem = Object.freeze({
    stageNumber: 7,
    id: 'TRADE_SETUP',
    title: 'Stage 7: Trade Setup & Risk-Reward Evaluation',
    status: 'AVAILABLE',
    directionalLean: preferredDirection === 'NEUTRAL' ? 'UNCLEAR' : biasToLean(preferredDirection),
    headline: `${decisionLabel} · ${opportunityLabel} · ${essentialPassed}/4 Essential, ${supportingPassed}/3 Supporting (${confluencePassed}/7)`,
    structuredSummary: `${decisionRationale} Preferred directional scenario (${activeScenario.direction}, ${activeScenario.sourceTimeframe}): Entry ${formatRawPrice(activeScenario.entryZoneMin, dp)}–${formatRawPrice(activeScenario.entryZoneMax, dp)}, SL ${formatRawPrice(activeScenario.stopLoss, dp)}, TP1 ${formatRawPrice(activeScenario.tp1, dp)} (${activeScenario.riskRewardTp1.toFixed(2)}R), TP2 ${formatRawPrice(activeScenario.tp2, dp)} (${activeScenario.riskRewardTp2.toFixed(2)}R).`,
    supportingEvidence: activeScenario.supportingReasons.slice(0, 4),
    invalidationNote: activeScenario.invalidationReason,
    watchNext: activeScenario.confirmationRequired,
  });

  const stage8: StageBriefItem = Object.freeze({
    stageNumber: 8,
    id: 'NEWS_RISK',
    title: 'Stage 8: News & Economic Event Risk',
    status: newsRisk.hasVerifiedData ? 'AVAILABLE' : 'UNAVAILABLE',
    directionalLean: 'NEUTRAL',
    headline: newsRisk.newsUnavailableBanner
      ? 'NEWS DATA UNAVAILABLE'
      : `${newsRisk.regimeLabel ?? newsRisk.riskLevel} · ${newsRisk.scheduledEvents.length} Scheduled / ${newsRisk.releasedData.length} Released / ${newsRisk.breakingNews.length} Breaking`,
    structuredSummary: `${newsRisk.goldImpactSummary} Execution guidance: ${newsRisk.executionGuidance ?? ''}`,
    supportingEvidence: Object.freeze(
      [...newsRisk.scheduledEvents, ...newsRisk.releasedData, ...newsRisk.breakingNews, ...newsRisk.generalCommentary]
        .slice(0, 3)
        .map((n) => `[${n.impact} · ${n.category}] ${n.title} — ${n.source} (${n.publishedAt})`)
    ),
    invalidationNote:
      'Unexpected macro headlines, Fed remarks, or US yield spikes can override technical zones instantly.',
    watchNext:
      newsRisk.newsUnavailableBanner
        ? 'Verify scheduled US CPI, NFP, FOMC, and Treasury events manually before executing.'
        : newsRisk.executionGuidance ?? 'Continue monitoring US CPI, NFP, FOMC, and Treasury yield wires prior to execution.',
  });

  return Object.freeze([stage1, stage2, stage3, stage4, stage5, stage6, stage7, stage8]);
}

/**
 * Module 6: Calibrated Trade Setup Evaluation, Essential vs. Supporting De-Correlated Confluence,
 * 3-Tier Opportunity Classification, 4-Tier Non-Destructive News Risk & Structured WAIT Diagnosis.
 */
export function evaluateTradeSetup(input: TradeSetupEngineInput): TradeSetupEvaluation {
  const dp = input.decimalPlaces;
  const mode = input.calibrationMode ?? 'CALIBRATED';
  const m15Frame = input.multiTimeframe.frames.M15;

  const mapM15Status = (
    direction: 'BUY' | 'SELL'
  ): 'CONFIRMED' | 'DEVELOPING' | 'CONFLICTING' | 'UNLOADED' => {
    if (m15Frame.status !== 'LOADED' || m15Frame.trendDirection === 'UNLOADED') {
      return 'UNLOADED';
    }
    const target: MarketBias = direction === 'BUY' ? 'BULLISH' : 'BEARISH';
    if (m15Frame.trendDirection === target) return 'CONFIRMED';
    if (m15Frame.trendDirection === 'NEUTRAL') return 'DEVELOPING';
    return 'CONFLICTING';
  };

  // 1. Evaluate Bullish & Bearish Scenarios Independently
  const bullishScenario = buildDirectionalScenario({
    direction: 'BUY',
    input,
    m15Status: mapM15Status('BUY'),
    mode,
  });
  const bearishScenario = buildDirectionalScenario({
    direction: 'SELL',
    input,
    m15Status: mapM15Status('SELL'),
    mode,
  });

  // 2. Assess Verified Gold/Macro News Risk (4-Tier Non-Destructive)
  const baseNewsRisk = assessNewsRisk(input.news, mode);

  // 3. Symmetric Comparison
  const scoreDiff = bullishScenario.evidenceScore - bearishScenario.evidenceScore;
  const leadThreshold = mode === 'BASELINE' ? 1.25 : 0.75;
  const strongerSide: MarketBias =
    scoreDiff >= leadThreshold ? 'BULLISH' : scoreDiff <= -leadThreshold ? 'BEARISH' : 'NEUTRAL';

  const preferredDirection: MarketBias =
    strongerSide !== 'NEUTRAL'
      ? strongerSide
      : input.marketStructure.confirmedBias !== 'NEUTRAL'
        ? input.marketStructure.confirmedBias
        : input.marketStructure.transitionalDirection !== null
          ? input.marketStructure.transitionalDirection
          : 'NEUTRAL';

  const activeScenario =
    preferredDirection === 'BEARISH' ? bearishScenario : bullishScenario;

  // 4. Transparent Essential (4) + Supporting (3) De-Correlated Confluence
  const confluence = buildConfluenceChecks({
    preferredDirection,
    activeScenario,
    input,
    mode,
  });

  // 5. 6-Factor Trade Risk Assessment
  const riskAssessment = buildTradeRiskChecks({
    scenario: activeScenario,
    newsRisk: baseNewsRisk,
    input,
  });

  // 6. Decision, Opportunity Classification & Exact Rejection Reason Attribution
  const msCheck = confluence.checks.find((c) => c.id === 'MARKET_STRUCTURE')!;
  const srCheck = confluence.checks.find((c) => c.id === 'SR_POSITIONING')!;
  const entryCheck = confluence.checks.find((c) => c.id === 'ENTRY_CONFIRMATION')!;
  const rrCheck = confluence.checks.find((c) => c.id === 'RISK_REWARD')!;
  const mtfCheck = confluence.checks.find((c) => c.id === 'MTF_AGREEMENT')!;
  const invalidatedCheck = riskAssessment.checks.find((c) => c.id === 'NOT_INVALIDATED')!;
  const disagreementType = input.multiTimeframe.disagreementAnalysis?.classification ?? null;

  let decision: TradeDecisionClassification;
  let opportunityStatus: SetupOpportunityStatus;
  let opportunityClassification: OpportunityClassification;
  let underlyingTechnicalDecision: 'BUY' | 'SELL' | 'WAIT' = 'WAIT';
  let vetoApplied = false;
  let vetoReason: string | null = null;
  let decisionRationale: string;
  let primaryReasonCode: WaitRejectionReasonCode | null = null;

  const classifyRejectionCode = (): WaitRejectionReasonCode => {
    if (!input.dataReliable || input.marketStructure.regime === 'INSUFFICIENT_DATA') {
      return 'INSUFFICIENT_DATA';
    }
    if (invalidatedCheck.status === 'FAIL') {
      return 'SETUP_INVALIDATED';
    }
    if (activeScenario.isExtendedOrLate || srCheck.status === 'FAILED') {
      return 'EXTENDED_OR_NO_ZONE';
    }
    if (rrCheck.status === 'FAILED' || !activeScenario.geometryValid) {
      return 'POOR_RISK_REWARD';
    }
    if (disagreementType === 'GENUINE_STRUCTURAL_CONFLICT' && mtfCheck.status === 'FAILED') {
      return 'GENUINE_MTF_CONFLICT';
    }
    if (msCheck.status !== 'PASSED') {
      return 'UNCLEAR_STRUCTURE';
    }
    if (entryCheck.status !== 'PASSED') {
      return 'MISSING_ENTRY_CONFIRMATION';
    }
    if (srCheck.status === 'DEVELOPING') {
      return 'EXTENDED_OR_NO_ZONE';
    }
    return 'BALANCED_TWO_WAY_EVIDENCE';
  };

  if (mode === 'BASELINE') {
    // Exact pre-calibration decision rules preserved for fair before-vs-after backtest benchmarking
    const unclearMarket =
      !input.dataReliable ||
      input.marketStructure.regime === 'INSUFFICIENT_DATA' ||
      (input.marketStructure.regime === 'RANGING' && Math.abs(scoreDiff) < 1.75) ||
      (strongerSide === 'NEUTRAL' && confluence.passedCount <= 2);

    if (unclearMarket) {
      decision = 'NO_TRADE_UNCLEAR_MARKET';
      opportunityStatus = invalidatedCheck.status === 'FAIL' ? 'INVALIDATED' : 'DEVELOPING';
      opportunityClassification = 'NO_VALID_SETUP';
      primaryReasonCode = !input.dataReliable || input.marketStructure.regime === 'INSUFFICIENT_DATA'
        ? 'INSUFFICIENT_DATA'
        : input.marketStructure.regime === 'RANGING'
          ? 'UNCLEAR_STRUCTURE'
          : 'BALANCED_TWO_WAY_EVIDENCE';
      decisionRationale = !input.dataReliable
        ? `Market data reliability check failed (${input.dataFreshnessLabel}); NO TRADE enforced until verified candle history is restored.`
        : `Bullish evidence (${bullishScenario.evidenceScore.toFixed(1)}) and bearish evidence (${bearishScenario.evidenceScore.toFixed(1)}) are balanced or unclear inside ${input.timeframe} ${input.marketStructure.regime.replace(/_/g, ' ')} structure (${confluence.passedCount}/7 checks).`;
    } else {
      const technicalQualified =
        preferredDirection !== 'NEUTRAL' &&
        activeScenario.geometryValid &&
        Math.abs(scoreDiff) >= 1.5 &&
        msCheck.status === 'PASSED' &&
        rrCheck.status !== 'FAILED' &&
        !activeScenario.isExtendedOrLate &&
        invalidatedCheck.status === 'PASS' &&
        entryCheck.status !== 'FAILED' &&
        ((entryCheck.status === 'PASSED' && confluence.passedCount >= 4) ||
          (entryCheck.status !== 'PASSED' && confluence.passedCount >= 5));

      if (technicalQualified && baseNewsRisk.riskLevel === 'HIGH') {
        vetoApplied = true;
        vetoReason = `High-impact macro news risk vetoed a technical ${activeScenario.direction} setup into WAIT until volatility normalizes.`;
        decision = 'WAIT_AWAITING_CONFIRMATION';
        opportunityStatus = 'DEVELOPING';
        opportunityClassification = 'CONFIRMED_SETUP';
        underlyingTechnicalDecision = activeScenario.direction;
        primaryReasonCode = 'ACTIVE_NEWS_RESTRICTION';
        decisionRationale = `${activeScenario.direction} technical conditions scored ${confluence.passedCount}/7, but verified HIGH macro news risk overrides immediate entry.`;
      } else if (technicalQualified) {
        decision = preferredDirection === 'BULLISH' ? 'BUY_CONDITIONAL' : 'SELL_CONDITIONAL';
        opportunityStatus = 'READY';
        opportunityClassification = 'CONFIRMED_SETUP';
        underlyingTechnicalDecision = activeScenario.direction;
        decisionRationale = `${activeScenario.direction} scenario (${input.timeframe}) holds clear structural leadership with ${confluence.passedCount}/7 checks passing and ${activeScenario.riskRewardTp1.toFixed(2)}R to TP1.`;
      } else {
        decision = 'WAIT_AWAITING_CONFIRMATION';
        opportunityStatus =
          invalidatedCheck.status === 'FAIL' || activeScenario.isExtendedOrLate
            ? 'INVALIDATED'
            : 'DEVELOPING';
        opportunityClassification =
          opportunityStatus === 'INVALIDATED' ? 'NO_VALID_SETUP' : 'DEVELOPING_SETUP';
        primaryReasonCode = classifyRejectionCode();
        decisionRationale = `Directional lean favours ${preferredDirection} on ${input.timeframe} (${confluence.passedCount}/7 checks), but immediate execution is held (${getWaitRejectionReasonLabel(primaryReasonCode)}).`;
      }
    }
  } else {
    // =========================================================================
    // CALIBRATED DECISION ENGINE (3-Tier Opportunity Classification + Essential/Supporting Gates)
    // =========================================================================
    const dataBlocked = !input.dataReliable || input.marketStructure.regime === 'INSUFFICIENT_DATA';
    const hardInvalid =
      dataBlocked ||
      !activeScenario.geometryValid ||
      invalidatedCheck.status === 'FAIL' ||
      rrCheck.status === 'FAILED';

    const genuineConflictBlock =
      disagreementType === 'GENUINE_STRUCTURAL_CONFLICT' &&
      msCheck.status !== 'PASSED' &&
      !activeScenario.keyZoneIsMajor;

    // A CONFIRMED SETUP requires:
    // - Valid data, geometry, not invalidated, not in genuine structural conflict
    // - Clear directional bias (not neutral) and meaningful directional edge
    // - All 4 Essential factors passing (OR 3 Essential + price-discovery continuation with >=2 Supporting)
    const h4LoadedCheck = input.multiTimeframe.frames.H4;
    const loadedH4Valid =
      h4LoadedCheck.status !== 'LOADED' ||
      (h4LoadedCheck.trendDirection === preferredDirection &&
        h4LoadedCheck.regime === preferredDirection);
    const manipulationWithoutFollowThrough =
      (input.amd.classification === 'CONFIRMED_MANIPULATION' ||
        input.amd.classification === 'POTENTIAL_MANIPULATION') &&
      (!activeScenario.structureConfirmed ||
        input.marketStructure.confirmedBias !== preferredDirection ||
        input.marketStructure.regime === 'RANGING' ||
        input.marketStructure.regime === 'TRANSITIONAL');
    const essentialQualified =
      confluence.essentialPassed === 4 &&
      msCheck.status === 'PASSED' &&
      srCheck.status === 'PASSED' &&
      entryCheck.status === 'PASSED' &&
      rrCheck.status === 'PASSED' &&
      !activeScenario.obstructingZoneWarning &&
      !manipulationWithoutFollowThrough &&
      loadedH4Valid &&
      input.marketStructure.regime !== 'RANGING' &&
      input.marketStructure.regime !== 'TRANSITIONAL';

    const hasDirectionalLeadership =
      preferredDirection !== 'NEUTRAL' &&
      (Math.abs(scoreDiff) >= 0.75 ||
        (msCheck.status === 'PASSED' && activeScenario.structureConfirmed));

    const technicalConfirmed =
      !hardInvalid &&
      !genuineConflictBlock &&
      !activeScenario.isExtendedOrLate &&
      hasDirectionalLeadership &&
      essentialQualified;

    // A DEVELOPING SETUP requires:
    // - Valid data, valid geometry, not invalidated, acceptable or marginal R:R
    // - Directional bias emerging or price approaching an actionable zone with >=2 Essential factors passing
    const isDevelopingOpportunity =
      !hardInvalid &&
      !genuineConflictBlock &&
      preferredDirection !== 'NEUTRAL' &&
      (confluence.essentialPassed >= 2 ||
        activeScenario.isApproachingZone ||
        disagreementType === 'NORMAL_PULLBACK' ||
        disagreementType === 'DEVELOPING_REVERSAL');

    if (technicalConfirmed) {
      opportunityClassification = 'CONFIRMED_SETUP';
      underlyingTechnicalDecision = activeScenario.direction;

      if (baseNewsRisk.regime === 'ACTIVE_RESTRICTION') {
        // Active event trading restriction holds execution to WAIT WITHOUT erasing the Confirmed Setup
        vetoApplied = true;
        vetoReason = `Active event trading restriction holds execution on a technically confirmed ${activeScenario.direction} setup until shock volatility settles.`;
        decision = 'WAIT_AWAITING_CONFIRMATION';
        opportunityStatus = 'DEVELOPING';
        primaryReasonCode = 'ACTIVE_NEWS_RESTRICTION';
        decisionRationale = `Technical ${activeScenario.direction} setup is CONFIRMED (${confluence.essentialPassed}/4 essential, ${confluence.supportingPassed}/3 supporting, ${activeScenario.riskRewardTp1.toFixed(2)}R to TP1), but an Active Event Trading Restriction holds immediate execution to WAIT. Technical levels remain intact for post-event execution.`;
      } else {
        decision = activeScenario.direction === 'BUY' ? 'BUY_CONDITIONAL' : 'SELL_CONDITIONAL';
        opportunityStatus = 'READY';
        const postureNote =
          baseNewsRisk.executionPosture === 'REDUCE_EXPOSURE'
            ? ' High-impact event approaching — reduce position exposure.'
            : baseNewsRisk.executionPosture === 'CAUTION'
              ? ' Elevated macro volatility — apply spread/fill caution.'
              : '';
        decisionRationale = `Confirmed ${activeScenario.direction} setup on ${input.timeframe}: ${confluence.essentialPassed}/4 essential and ${confluence.supportingPassed}/3 supporting factors pass with valid invalidation at ${formatRawPrice(activeScenario.invalidationLevel, dp)} and ${activeScenario.riskRewardTp1.toFixed(2)}R to TP1.${postureNote}`;
      }
    } else if (isDevelopingOpportunity) {
      opportunityClassification = 'DEVELOPING_SETUP';
      decision = 'WAIT_AWAITING_CONFIRMATION';
      opportunityStatus = 'DEVELOPING';
      underlyingTechnicalDecision = 'WAIT';
      primaryReasonCode = classifyRejectionCode();

      const missingEssential = confluence.checks
        .filter((c) => c.tier === 'ESSENTIAL' && c.status !== 'PASSED')
        .map((c) => `${c.label} (${c.status.toLowerCase()})`);
      const mtfContextClause =
        disagreementType === 'NORMAL_PULLBACK'
          ? ' Lower-timeframe retracement reads as a normal pullback within the primary trend.'
          : disagreementType === 'DEVELOPING_REVERSAL'
            ? ' Lower timeframes signal a developing structural reversal.'
            : '';
      decisionRationale = `Developing ${preferredDirection} setup on ${input.timeframe} (${confluence.essentialPassed}/4 essential, ${confluence.supportingPassed}/3 supporting): awaiting ${missingEssential.slice(0, 2).join(' and ') || getWaitRejectionReasonLabel(primaryReasonCode).toLowerCase()} before activating execution.${mtfContextClause}`;
    } else {
      opportunityClassification = 'NO_VALID_SETUP';
      decision = 'NO_TRADE_UNCLEAR_MARKET';
      opportunityStatus =
        invalidatedCheck.status === 'FAIL' || activeScenario.isExtendedOrLate
          ? 'INVALIDATED'
          : 'DEVELOPING';
      underlyingTechnicalDecision = 'WAIT';
      primaryReasonCode = classifyRejectionCode();

      decisionRationale = dataBlocked
        ? `No valid setup: market data reliability or history check failed (${input.dataFreshnessLabel}). Wait for verified candles before acting.`
        : `No valid setup on ${input.timeframe} (${getWaitRejectionReasonLabel(primaryReasonCode)}): ${confluence.essentialPassed}/4 essential checks pass (${bullishScenario.evidenceScore.toFixed(1)} bull vs ${bearishScenario.evidenceScore.toFixed(1)} bear). Capital preservation takes priority until price reaches a clean structural boundary.`;
    }
  }

  const newsRisk: NewsRiskAssessment = Object.freeze({
    ...baseNewsRisk,
    underlyingTechnicalDecision,
    vetoApplied,
    vetoReason,
  });

  const decisionLabel =
    decision === 'BUY_CONDITIONAL'
      ? 'BUY – CONDITIONAL'
      : decision === 'SELL_CONDITIONAL'
        ? 'SELL – CONDITIONAL'
        : decision === 'WAIT_AWAITING_CONFIRMATION'
          ? 'WAIT – AWAITING CONFIRMATION'
          : 'NO TRADE – UNCLEAR MARKET';

  const opportunityClassificationLabel = formatOpportunityLabel(opportunityClassification);

  const isWaitDecision =
    decision === 'WAIT_AWAITING_CONFIRMATION' || decision === 'NO_TRADE_UNCLEAR_MARKET';

  const waitDiagnosis = buildWaitDiagnosis({
    isWait: isWaitDecision,
    primaryReasonCode: isWaitDecision ? primaryReasonCode : null,
    primaryReason: isWaitDecision
      ? vetoReason ?? decisionRationale
      : `Confirmed ${activeScenario.direction} setup active.`,
    confluenceChecks: confluence.checks,
    bullishScenario,
    bearishScenario,
    preferredDirection,
    input,
  });

  const elevenPointRecommendation = buildElevenPointRecommendation({
    input,
    preferredDirection,
    opportunityClassification,
    decision,
    bullishScenario,
    bearishScenario,
    activeScenario,
    waitDiagnosis,
  });

  const conflictingEvidence: string[] = [];
  if (input.multiTimeframe.disagreementAnalysis && input.multiTimeframe.disagreementAnalysis.classification !== 'ALIGNED') {
    conflictingEvidence.push(
      `${input.multiTimeframe.disagreementAnalysis.label}: ${input.multiTimeframe.disagreementAnalysis.implication}`
    );
  } else if (input.multiTimeframe.conflictNotes.length > 0) {
    conflictingEvidence.push(...input.multiTimeframe.conflictNotes);
  }
  if (bullishScenario.evidenceScore >= 2 && bearishScenario.evidenceScore >= 2) {
    conflictingEvidence.push(
      `Both sides hold partial technical evidence (Bullish ${bullishScenario.evidenceScore.toFixed(1)} vs Bearish ${bearishScenario.evidenceScore.toFixed(1)}).`
    );
  }
  if (vetoReason) {
    conflictingEvidence.push(vetoReason);
  }

  const missingConfirmation: string[] = [];
  for (const chk of confluence.checks) {
    if (chk.status === 'UNAVAILABLE' || chk.status === 'DEVELOPING' || (chk.tier === 'ESSENTIAL' && chk.status === 'FAILED')) {
      missingConfirmation.push(`[${chk.tier ?? 'CHECK'}] ${chk.label}: ${chk.detail}`);
    }
  }

  const safeRiskChecks = Array.isArray(riskAssessment?.checks) ? riskAssessment.checks : [];
  const riskFactors = safeRiskChecks
    .filter((c) => c.status !== 'PASS')
    .map((c) => `${c.label}: ${c.detail}`);

  const dominantStages: string[] = [];
  if (msCheck.status === 'PASSED') {
    dominantStages.push(`Module 1 ${input.timeframe} Market Structure (${input.marketStructure.summaryLabel})`);
  }
  if (input.multiTimeframe.disagreementAnalysis) {
    dominantStages.push(`Module 5 MTF (${input.multiTimeframe.disagreementAnalysis.label})`);
  }
  if (input.amd.classification !== 'NO_CLEAR_AMD_PATTERN') {
    dominantStages.push(`Module 4 AMD (${input.amd.classification.replace(/_/g, ' ')})`);
  }
  if (newsRisk.regime && newsRisk.regime !== 'NORMAL') {
    dominantStages.push(`Module 6 News Risk (${newsRisk.regimeLabel ?? newsRisk.regime})`);
  }
  if (dominantStages.length === 0) {
    dominantStages.push(`Module 1 ${input.timeframe} Market Structure (${input.marketStructure.regime})`);
  }

  const nextMoveToWatch =
    decision === 'BUY_CONDITIONAL' || decision === 'SELL_CONDITIONAL'
      ? `Watch price reaction inside ${formatRawPrice(activeScenario.entryZoneMin, dp)}–${formatRawPrice(activeScenario.entryZoneMax, dp)} while defending ${formatRawPrice(activeScenario.invalidationLevel, dp)} toward TP1 (${formatRawPrice(activeScenario.tp1, dp)}).`
      : decision === 'WAIT_AWAITING_CONFIRMATION'
        ? activeScenario.isExtendedOrLate || activeScenario.isApproachingZone
          ? `Wait for price to reach ${formatRawPrice(activeScenario.entryZoneMin, dp)}–${formatRawPrice(activeScenario.entryZoneMax, dp)} and print closed-candle confirmation.`
          : activeScenario.confirmationRequired
        : `Wait for a confirmed ${input.timeframe} close outside ${input.supportResistance.nearestSupport ? formatRawPrice(input.supportResistance.nearestSupport.zoneLow, dp) : formatRawPrice(bullishScenario.invalidationLevel, dp)}–${input.supportResistance.nearestResistance ? formatRawPrice(input.supportResistance.nearestResistance.zoneHigh, dp) : formatRawPrice(bearishScenario.invalidationLevel, dp)} to establish clean directional control.`;

  const secondaryWatchItems: string[] = [
    input.multiTimeframe.missingCoreTimeframes.length > 0
      ? `Optional: load ${input.multiTimeframe.missingCoreTimeframes.join(', ')} for lower-timeframe entry refinement (H1/H4 confirmation active in meantime).`
      : `MTF relationship: ${input.multiTimeframe.disagreementAnalysis?.label ?? `${m15Frame.trendDirection} vs H4 ${input.multiTimeframe.frames.H4.trendDirection}`}.`,
    input.amd.nextEventToWatch,
    newsRisk.executionGuidance ?? `Watch ${input.timeframe} structural invalidation at ${formatRawPrice(activeScenario.invalidationLevel, dp)}.`,
  ];

  const comparisonSummary =
    strongerSide === 'BULLISH'
      ? `Bullish evidence (${bullishScenario.evidenceScore.toFixed(1)}) outweighs bearish evidence (${bearishScenario.evidenceScore.toFixed(1)}), making BUY the preferred directional focus (${opportunityClassificationLabel}).`
      : strongerSide === 'BEARISH'
        ? `Bearish evidence (${bearishScenario.evidenceScore.toFixed(1)}) outweighs bullish evidence (${bullishScenario.evidenceScore.toFixed(1)}), making SELL the preferred directional focus (${opportunityClassificationLabel}).`
        : `Bullish (${bullishScenario.evidenceScore.toFixed(1)}) and bearish (${bearishScenario.evidenceScore.toFixed(1)}) cases remain balanced (${opportunityClassificationLabel}).`;

  const stageBriefs = buildStageBriefs({
    input,
    decision,
    decisionLabel,
    opportunityLabel: opportunityClassificationLabel,
    preferredDirection,
    activeScenario,
    confluencePassed: confluence.passedCount,
    essentialPassed: confluence.essentialPassed,
    supportingPassed: confluence.supportingPassed,
    newsRisk,
    decisionRationale,
    nextMoveToWatch,
  });

  const fpSource = [
    ANALYTICAL_PARAMETER_VERSION,
    mode,
    input.symbol,
    input.timeframe,
    formatRawPrice(input.currentPrice, dp),
    input.marketStructure.confirmedCandleCount,
    input.marketStructure.confirmedBias,
    input.marketStructure.regime,
    input.marketStructure.latestEvent?.id ?? 'no_evt',
    input.supportResistance.nearestSupport?.id ?? 'no_sup',
    input.supportResistance.nearestResistance?.id ?? 'no_res',
    input.liquidity.sweepEvents.length,
    input.liquidity.nearestOverheadBsl?.id ?? 'no_bsl',
    input.liquidity.nearestUnderlyingSsl?.id ?? 'no_ssl',
    input.amd.classification,
    input.multiTimeframe.coverageStatus,
    input.multiTimeframe.disagreementAnalysis?.classification ?? 'na',
    input.multiTimeframe.loadedCoreTimeframes.join(','),
    input.multiTimeframe.alignmentBias,
    decision,
    opportunityClassification,
    confluence.passedCount,
    confluence.essentialPassed,
    newsRisk.regime ?? newsRisk.riskLevel,
    input.indicatorReadiness?.ema50.readiness ?? 'na',
    input.manualLevelsVersion ?? 'm0',
    input.newsDataVersion ?? 'n0',
  ].join('|');
  const snapshotFingerprint = `p3_${fnv1aHash(fpSource)}`;

  const evidence: EvidenceItem[] = [
    Object.freeze({
      id: `ev_setup_${decision}_${opportunityClassification}`,
      module: 'TRADE_SETUP',
      polarity:
        decision === 'BUY_CONDITIONAL' || decision === 'SELL_CONDITIONAL'
          ? 'SUPPORTING'
          : 'NEUTRAL',
      factor: `${decisionLabel} (${opportunityClassificationLabel})`,
      detail: decisionRationale,
    }),
    Object.freeze({
      id: `ev_conf_${confluence.essentialPassed}_${confluence.supportingPassed}`,
      module: 'TRADE_SETUP',
      polarity: confluence.essentialPassed === 4 ? 'SUPPORTING' : 'NEUTRAL',
      factor: `Confluence ${confluence.essentialPassed}/4 Essential · ${confluence.supportingPassed}/3 Supporting (${confluence.tier})`,
      detail: confluence.checks.map((c) => `${c.id}[${c.tier ?? 'CHECK'}]=${c.status}`).join(', '),
    }),
    Object.freeze({
      id: `ev_news_${newsRisk.regime ?? newsRisk.riskLevel}`,
      module: 'NEWS_RISK',
      polarity: newsRisk.regime === 'ACTIVE_RESTRICTION' ? 'WARNING' : 'NEUTRAL',
      factor: newsRisk.newsUnavailableBanner
        ? 'NEWS_DATA_UNAVAILABLE'
        : `News ${newsRisk.regimeLabel ?? newsRisk.riskLevel}`,
      detail: newsRisk.goldImpactSummary,
    }),
  ];

  const limitations: string[] = [];
  if (input.multiTimeframe.h4UnavailableNotice) {
    limitations.push(input.multiTimeframe.h4UnavailableNotice);
  }
  if (input.multiTimeframe.missingCoreTimeframes.length > 0) {
    limitations.push(
      `Unloaded lower timeframe(s) (${input.multiTimeframe.missingCoreTimeframes.join(', ')}): using available H1/H4 closed-candle confirmation until loaded.`
    );
  }
  if (input.indicatorReadiness?.emaAlignmentCaveat) {
    limitations.push(input.indicatorReadiness.emaAlignmentCaveat);
  }
  if (newsRisk.newsUnavailableBanner) {
    limitations.push('NEWS DATA UNAVAILABLE: Verify macro calendar externally before placing live trades.');
  }

  const entryConfState: 'CONFIRMED' | 'PENDING' | 'CONFLICTING' | 'UNLOADED' =
    confluence.checks.find((c) => c.id === 'ENTRY_CONFIRMATION')?.status === 'PASSED'
      ? 'CONFIRMED'
      : activeScenario.m15ConfirmationStatus === 'CONFLICTING'
        ? 'CONFLICTING'
        : activeScenario.m15ConfirmationStatus === 'UNLOADED'
          ? 'UNLOADED'
          : 'PENDING';
  const setupFormState: 'READY' | 'FORMING' | 'NONE' =
    decision === 'BUY_CONDITIONAL' || decision === 'SELL_CONDITIONAL'
      ? 'READY'
      : opportunityClassification === 'DEVELOPING_SETUP'
        ? 'FORMING'
        : 'NONE';
  const execReadinessState:
    | 'EXECUTABLE_BUY'
    | 'EXECUTABLE_SELL'
    | 'WAIT_CONFIRMATION_INCOMPLETE'
    | 'WAIT_BLOCKED' =
    decision === 'BUY_CONDITIONAL'
      ? 'EXECUTABLE_BUY'
      : decision === 'SELL_CONDITIONAL'
        ? 'EXECUTABLE_SELL'
        : decision === 'WAIT_AWAITING_CONFIRMATION'
          ? 'WAIT_CONFIRMATION_INCOMPLETE'
          : 'WAIT_BLOCKED';
  const readinessBlockers = confluence.checks
    .filter((c) => c.status !== 'PASSED')
    .map((c) => `${c.label}: ${c.detail}`);
  if (activeScenario.obstructingZoneWarning && !readinessBlockers.some((b) => b.includes(activeScenario.obstructingZoneWarning!))) {
    readinessBlockers.unshift(activeScenario.obstructingZoneWarning);
  }

  return Object.freeze({
    symbol: input.symbol,
    timeframe: input.timeframe,
    parameterVersion: ANALYTICAL_PARAMETER_VERSION,
    snapshotFingerprint,
    decision,
    decisionLabel,
    opportunityStatus,
    opportunityClassification,
    opportunityClassificationLabel,
    underlyingTechnicalDecision,
    preferredDirection,
    bullishScenario,
    bearishScenario,
    comparison: Object.freeze({
      bullishEvidence: bullishScenario.supportingReasons,
      bearishEvidence: bearishScenario.supportingReasons,
      conflictingEvidence: Object.freeze(conflictingEvidence),
      missingConfirmation: Object.freeze(missingConfirmation),
      riskFactors: Object.freeze(riskFactors),
      strongerSide,
      summary: comparisonSummary,
    }),
    confluence: Object.freeze(confluence),
    riskAssessment: Object.freeze(riskAssessment),
    newsRisk,
    waitDiagnosis,
    elevenPointRecommendation,
    decisionRationale,
    dominantStages: Object.freeze(dominantStages),
    nextRequiredEvent: activeScenario.confirmationRequired,
    invalidationSummary: activeScenario.invalidationReason,
    nextMoveToWatch,
    secondaryWatchItems: Object.freeze(secondaryWatchItems),
    nonExecutionDisclaimer:
      'Decision support only — this application never places, routes, or executes trades automatically. Always verify spreads, broker quotes, and position sizing manually.',
    decisionReadiness: Object.freeze({
      directionalBias: preferredDirection,
      setupFormation: setupFormState,
      entryConfirmation: entryConfState,
      executionReadiness: execReadinessState,
      summary: `Bias: ${preferredDirection} · Setup: ${setupFormState} · Entry Trigger: ${entryConfState} · Execution: ${execReadinessState.replace(/_/g, ' ')}`,
      blockers: Object.freeze(readinessBlockers),
    }),
    stageBriefs,
    evidence: Object.freeze(evidence),
    limitations: Object.freeze(limitations),
  });
}

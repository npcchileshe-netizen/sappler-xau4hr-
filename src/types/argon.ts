export type MarketCategory = 'METALS' | 'FOREX' | 'CRYPTO' | 'STOCKS' | 'INDICES' | 'BONDS';

export type TimeframeCode = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1' | 'W1';

export type MarketProviderName = 'MetalflowAPI' | 'Twelve Data';

export type ProviderHealthStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'LIMITED_ACCESS'
  | 'RATE_LIMIT_REACHED'
  | 'AUTHENTICATION_FAILED'
  | 'DATA_UNAVAILABLE';

export interface TimeframeSpec {
  code: TimeframeCode;
  shortLabel: string;
  label: string;
  minutes: number;
  apiInterval: string;
  primaryProvider: MarketProviderName;
  metalflowSupported: boolean;
  analyticalPurpose: string;
}

export const TIMEFRAME_SPECS: Record<TimeframeCode, TimeframeSpec> = {
  M1: {
    code: 'M1',
    shortLabel: '1M',
    label: '1 Min',
    minutes: 1,
    apiInterval: '1min',
    primaryProvider: 'Twelve Data',
    metalflowSupported: false,
    analyticalPurpose: 'Micro execution timing & live orderflow',
  },
  M5: {
    code: 'M5',
    shortLabel: '5M',
    label: '5 Min',
    minutes: 5,
    apiInterval: '5min',
    primaryProvider: 'Twelve Data',
    metalflowSupported: false,
    analyticalPurpose: 'Entry precision',
  },
  M15: {
    code: 'M15',
    shortLabel: '15M',
    label: '15 Min',
    minutes: 15,
    apiInterval: '15min',
    primaryProvider: 'Twelve Data',
    metalflowSupported: false,
    analyticalPurpose: 'Entry confirmation',
  },
  M30: {
    code: 'M30',
    shortLabel: '30M',
    label: '30 Min',
    minutes: 30,
    apiInterval: '30min',
    primaryProvider: 'Twelve Data',
    metalflowSupported: false,
    analyticalPurpose: 'Support and resistance zones',
  },
  H1: {
    code: 'H1',
    shortLabel: '1H',
    label: '1 Hour',
    minutes: 60,
    apiInterval: '1h',
    primaryProvider: 'Twelve Data',
    metalflowSupported: false,
    analyticalPurpose: 'Intermediate market structure',
  },
  H4: {
    code: 'H4',
    shortLabel: '4H',
    label: '4 Hours',
    minutes: 240,
    apiInterval: '4h',
    primaryProvider: 'Twelve Data',
    metalflowSupported: false,
    analyticalPurpose: 'Overall market direction and structure',
  },
  D1: {
    code: 'D1',
    shortLabel: '1D',
    label: 'Daily',
    minutes: 1440,
    apiInterval: '1day',
    primaryProvider: 'Twelve Data',
    metalflowSupported: true,
    analyticalPurpose: 'Daily market structure & institutional swing bias',
  },
  W1: {
    code: 'W1',
    shortLabel: '1W',
    label: 'Weekly',
    minutes: 10080,
    apiInterval: '1week',
    primaryProvider: 'Twelve Data',
    metalflowSupported: false,
    analyticalPurpose: 'Macro secular trend & weekly key levels',
  },
};

export const TIMEFRAME_LIST: TimeframeCode[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];

export type AppScreen =
  | 'DASHBOARD'
  | 'MARKETS'
  | 'ANALYTICS'
  | 'STRATEGY_LAB'
  | 'RISK_DESK'
  | 'NEWS'
  | 'ALERTS'
  | 'HISTORY'
  | 'SETTINGS'
  | 'BACKUP_RECOVERY';

export type DataFeedStatus =
  | 'CONNECTING'
  | 'LIVE'
  | 'CACHED'
  | 'RATE_LIMITED'
  | 'LIMITED_ACCESS'
  | 'UNSUPPORTED_TIMEFRAME'
  | 'UNSUPPORTED_SYMBOL'
  | 'ERROR'
  | 'MISSING_KEY';

export type InstrumentAvailabilityStatus =
  | 'UNCHECKED'
  | 'AVAILABLE'
  | 'FORBIDDEN_PLAN_RESTRICTION'
  | 'FORBIDDEN_OTHER'
  | 'SYMBOL_ERROR'
  | 'RATE_LIMITED'
  | 'AUTH_FAILED'
  | 'UNAVAILABLE';

export interface VerifiedInstrumentRecord {
  symbol: string;
  status: InstrumentAvailabilityStatus;
  httpStatus: number | null;
  price: number | null;
  providerMessage: string | null;
  checkedAtUtc: string | null;
  fetchedAtEpochMs: number | null;
}

export interface ApiUsageMetrics {
  provider: 'MetalflowAPI';
  plan: string | null;
  delaySeconds: number | null;
  totalUpstreamCalls: number;
  cacheHits: number;
  dedupedCalls: number;
  rateLimitHits: number;
  cachedHistoricalDays: number;
  lastCallUtc: string | null;
}

export interface TwelveDataUsageMetrics {
  provider: 'Twelve Data';
  plan: string | null;
  totalUpstreamCalls: number;
  cacheHits: number;
  dedupedCalls: number;
  rateLimitHits: number;
  cachedSeriesCount: number;
  cachedCandlesTotal: number;
  creditsUsedToday: number | null;
  creditsLimitPerMinute: number | null;
  creditsLimitPerDay: number | null;
  headerCreditsUsed?: number | null;
  headerCreditsLeft?: number | null;
  headerObservedAtUtc?: string | null;
  appCallsLastMinute?: number;
  appMinuteLimit?: number;
  appCallsToday?: number;
  appDailyLimit?: number;
  externalUsageCaveat?: string;
  lastCallUtc: string | null;
}

export interface MetalflowProviderSnapshot {
  provider: 'MetalflowAPI';
  status: ProviderHealthStatus;
  keyConfigured: boolean;
  goldReferencePrice: number | null;
  goldChange24h: number | null;
  goldChange24hPercent: number | null;
  goldQuoteTimestampUtc: string | null;
  lastSuccessfulUpdateUtc: string | null;
  lastSuccessfulUpdateEpochMs: number | null;
  dataFreshnessSeconds: number | null;
  plan: string | null;
  delaySeconds: number | null;
  supportedTimeframes: string[];
  subscriptionRestrictions: string | null;
  errorMessage: string | null;
  apiUsage: ApiUsageMetrics;
}

export interface TwelveDataProviderSnapshot {
  provider: 'Twelve Data';
  status: ProviderHealthStatus;
  keyConfigured: boolean;
  availableTimeframes: string[];
  restrictedTimeframes: Record<string, string>;
  lastSuccessfulUpdateUtc: string | null;
  lastSuccessfulUpdateEpochMs: number | null;
  dataFreshnessSeconds: number | null;
  delaySeconds: number | null;
  subscriptionRestrictions: string | null;
  errorMessage: string | null;
  websocketSuspended?: boolean;
  apiUsage: TwelveDataUsageMetrics;
}

export interface DualProviderStatusSnapshot {
  fetchedAtUtc: string;
  metalflow: MetalflowProviderSnapshot;
  twelveData: TwelveDataProviderSnapshot;
}

export type TwelveDataWsConnectionState =
  | 'SUSPENDED'
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'AUTH_FAILED'
  | 'MISSING_API_KEY';

export type TwelveDataWsAuthState =
  | 'UNKNOWN'
  | 'AUTHENTICATED'
  | 'AUTHENTICATION_FAILED'
  | 'PLAN_RESTRICTED';

export interface ActiveWsSubscriptionInfo {
  symbol: string;
  exchange: string | null;
  type: string | null;
  subscribedAtUtc: string;
  lastPrice: number | null;
  lastTimestamp: number | null;
  lastTimestampUtc: string | null;
  tickCount: number;
}

export interface FailedWsSubscriptionInfo {
  symbol: string;
  reason: string;
  failedAtUtc: string;
}

export interface LivePriceTick {
  symbol: string;
  price: number;
  timestamp: number;
  timestampMs: number;
  timestampUtc: string;
  exchange: string | null;
  currency: string | null;
  dayVolume: number | null;
  provider: 'Twelve Data';
}

export interface TwelveDataLiveConnectionSnapshot {
  provider: 'Twelve Data';
  restStatus: TwelveDataProviderSnapshot;
  wsStatus: TwelveDataWsConnectionState;
  authStatus: TwelveDataWsAuthState;
  keyConfigured: boolean;
  keySource: string | null;
  endpointRedacted: string;
  activeSubscriptions: ActiveWsSubscriptionInfo[];
  failedSubscriptions: FailedWsSubscriptionInfo[];
  desiredSymbols: string[];
  maxConcurrentSymbols: number;
  lastReceivedPrice: number | null;
  lastReceivedSymbol: string | null;
  lastReceivedTimestamp: number | null;
  lastReceivedTimestampUtc: string | null;
  lastSuccessfulUpdateUtc: string | null;
  incomingPriceEventCount: number;
  reconnectAttempts: number;
  lastHeartbeatSentUtc: string | null;
  lastServerMessageUtc: string | null;
  lastCloseCode: number | null;
  lastCloseReason: string | null;
  connectedSseClients: number;
  errors: string[];
  snapshotAtUtc: string;
}

export interface TwelveDataSymbolSearchItem {
  symbol: string;
  instrumentName: string;
  exchange: string;
  micCode: string;
  exchangeTimezone: string;
  instrumentType: string;
  country: string;
  currency: string;
  accessPlan: string | null;
}

export interface MarketConnectionState {
  status: DataFeedStatus;
  provider: MarketProviderName;
  fallbackUsed?: boolean;
  fallbackReason?: string | null;
  primarySymbol: string;
  activeInterval: string;
  lastUpdatedUtc: string | null;
  lastUpdatedEpochMillis: number | null;
  latestCandleDatetimeUtc: string | null;
  loadedCandlesCount: number;
  latestOpen: number | null;
  latestHigh: number | null;
  latestLow: number | null;
  latestClose: number | null;
  previousClose: number | null;
  currencyBase: string;
  currencyQuote: string;
  instrumentType: string;
  dataGranularity: 'INTRADAY_OHLC' | 'DAILY_OHLC' | 'DAILY_CLOSE_ONLY' | 'SPOT_ONLY' | null;
  planTier: string | null;
  delaySeconds: number | null;
  missingWeekdaysCount: number;
  incompleteCandlePresent?: boolean;
  hasReliableVolume: boolean;
  bidAskAvailable: boolean;
  apiUsage: ApiUsageMetrics | null;
  errorMessage: string | null;
  isRefreshing: boolean;
}

export interface Instrument {
  id: string;
  symbol: string;
  name: string;
  category: MarketCategory;
  currentPrice: number;
  change24h: number;
  changePercent24h: number;
  high24h: number;
  low24h: number;
  spreadPips: number;
  volume: string;
  decimalPlaces: number;
  unit: string;
  description: string;
  previousClose?: number | null;
  lastUpdatedUtc?: string | null;
  isLiveFeed: boolean;
  dataProvider?: MarketProviderName | null;
  isSeedPlaceholder?: boolean;
  hasVerified24hRange?: boolean;
  hasVerifiedDailyChange?: boolean;
  lastFetchedEpochMs?: number | null;
  lastDataStatus?: 'FRESH' | 'CACHED' | 'STALE' | 'UNAVAILABLE';
}

export interface CandleStick {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  previousClose?: number | null;
  datetimeUtc?: string | null;
  isComplete?: boolean;
  isOhlcTrue?: boolean;
  provider?: MarketProviderName;
}

export type SRType = 'SUPPORT' | 'RESISTANCE';
export type SRStrength = 'DEVELOPING' | 'MODERATE' | 'MAJOR';

export interface SupportResistanceLevel {
  id: string;
  price: number;
  type: SRType;
  strength: SRStrength;
  touchCount: number;
  description: string;
  isBroken?: boolean;
  distancePips?: number;
}

export type MarketBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type TimeframeBias = MarketBias | 'UNLOADED';

export type PatternType =
  | 'PIN_BAR_BULLISH'
  | 'PIN_BAR_BEARISH'
  | 'HAMMER'
  | 'SHOOTING_STAR'
  | 'ENGULFING_BULLISH'
  | 'ENGULFING_BEARISH'
  | 'STRONG_BULLISH_CANDLE'
  | 'STRONG_BEARISH_CANDLE'
  | 'INSIDE_BAR'
  | 'DOJI'
  | 'FAIR_VALUE_GAP_BULLISH'
  | 'FAIR_VALUE_GAP_BEARISH'
  | 'BREAK_OF_STRUCTURE_BULLISH'
  | 'BREAK_OF_STRUCTURE_BEARISH'
  | 'DOUBLE_BOTTOM'
  | 'DOUBLE_TOP';

export interface PriceActionPattern {
  id: string;
  name: string;
  type: PatternType;
  bias: MarketBias;
  candleIndex: number;
  priceLevel: number;
  timeframe: TimeframeCode;
  description: string;
  timestamp: number;
}

export type AlertCondition =
  | 'PRICE_ABOVE'
  | 'PRICE_BELOW'
  | 'APPROACHING_SUPPORT'
  | 'APPROACHING_RESISTANCE'
  | 'S_R_BREAKOUT'
  | 'PATTERN_CONFIRMED';

export interface AlertRecord {
  id: string;
  userId?: string;
  symbol: string;
  condition: AlertCondition;
  targetPrice: number;
  note: string;
  isActive: boolean;
  isTriggered: boolean;
  triggeredAt: number | null;
  createdAt: number;
  isSimulated?: boolean;
}

export type PositionType = 'BUY' | 'SELL';
export type PositionStatus = 'OPEN' | 'CLOSED';

export interface TradeRecord {
  id: string;
  userId?: string;
  symbol: string;
  type: PositionType;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  lotSize: number;
  openTime: number;
  status: PositionStatus;
  closePrice: number | null;
  closeTime: number | null;
  realizedPnl: number;
  strategyId?: string;
  strategyName?: string;
  strategyVersion?: string;
  deploymentId?: string;
}

export interface RiskSettings {
  id: 'default_risk_settings';
  accountBalance: number;
  riskPercent: number;
  leverage: number;
  maxDailyDrawdownPercent: number;
  accountEquity?: number;
  accountCurrency?: string;
  externalOpenPositionsCount?: number;
  externalOpenTotalLots?: number;
  externalOpenRiskUsd?: number;
  externalBrokerPrice?: number | null;
  externalBrokerLabel?: string;
  brokerDiscrepancyThreshold?: number;
  riskProfileVerifiedByUser?: boolean;
}

export type NewsImpact = 'HIGH' | 'MEDIUM' | 'LOW';

export interface EconomicNews {
  id: string;
  title: string;
  summary: string;
  source: string;
  category: MarketCategory;
  impact: NewsImpact;
  publishedTime: string;
  publishedAtUtc?: string | null;
  sentiment: MarketBias;
  currency: string;
  actual?: string | null;
  forecast?: string | null;
  previous?: string | null;
  isCalendarEvent: boolean;
  isCommentaryOnly?: boolean;
  goldImplication?: string | null;
  url?: string;
}

export type SentimentBias = 'BULLISH' | 'BEARISH';

export interface AssetSentimentItem {
  symbol: string;
  assetName: string;
  sentiment: SentimentBias;
  confidencePercent: number;
  score: number;
  keyDriver: string;
  headlineReference: string;
}

export interface MarketSentimentReport {
  overallBias: SentimentBias;
  overallConfidence: number;
  macroSummary: string;
  analyzedHeadlineCount: number;
  analyzedHeadlines: string[];
  assets: AssetSentimentItem[];
  analyzedAtUtc: string;
  modelName: string;
}

export type MarketSentimentUiState =
  | { status: 'idle' }
  | { status: 'loading'; headlineCount: number }
  | {
      status: 'success';
      report: MarketSentimentReport;
      isStale?: boolean;
      staleReason?: string;
      cachedAtEpochMs?: number;
    }
  | { status: 'error'; message: string };

// ATR & Volatility Engine Types
export type VolatilityRegime =
  | 'LOW_COMPRESSED'
  | 'NORMAL_BALANCED'
  | 'ELEVATED_EXPANDING'
  | 'EXTREME_VOLATILITY';

export interface AtrStopLossBand {
  multiplier: number;
  label: string;
  subtitle: string;
  distancePrice: number;
  distancePips: number;
  longSl: number;
  shortSl: number;
  longTp2R: number;
  shortTp2R: number;
  recommendedLotSize: number;
  isOptimal: boolean;
}

export interface MtfAtrHorizonItem {
  timeframe: TimeframeCode;
  atr: number;
  atrPips: number;
  regime: VolatilityRegime;
  isRealData: boolean;
}

export interface RealTimeAtrReport {
  symbol: string;
  timeframe: TimeframeCode;
  period: 7 | 14 | 21;
  currentAtr: number;
  currentAtrPips: number;
  atrPctOfPrice: number;
  atrChangePct: number;
  currentBarTr: number;
  currentBarExhaustionPct: number;
  relativeExpansionRatio: number;
  volatilityScore: number;
  regime: VolatilityRegime;
  regimeLabel: string;
  regimeGuidance: string;
  recommendedMultiplier: number;
  trueRangeHistory: number[];
  atrHistory: number[];
  bands: AtrStopLossBand[];
  mtfHorizon: MtfAtrHorizonItem[];
  isFallback: boolean;
}

// Position Sizing Types
export interface PositionSizeCalculation {
  riskCash: number;
  slDist: number;
  tpDist: number;
  lotSize: number;
  miniLots: number;
  microLots: number;
  units: number;
  slPips: number;
  pipValueCash: number;
  riskRewardRatio: number;
  potentialProfitCash: number;
  expectedValueAt50Wr: number;
  breakEvenWinRatePct: number;
  notionalUsd: number;
  requiredMarginUsd: number;
  effectiveLeverage: number;
  tp1: number;
  tp2: number;
  tp3: number;
  consecutiveLossesToDailyCap: number;
}

// Heatmap Types
export type OpportunitySignal =
  | 'STRONG_BULL_BREAKOUT'
  | 'STRONG_BEAR_BREAKDOWN'
  | 'HIGH_VOL_OPPORTUNITY'
  | 'PULLBACK_ENTRY_SETUP'
  | 'BULLISH_MOMENTUM'
  | 'BEARISH_MOMENTUM'
  | 'MEAN_REVERSION_RANGE';

export interface HeatmapCell {
  timeframe: TimeframeCode;
  pctChange: number;
  volScore: number;
  isHighVol: boolean;
  isOpportunityHighlight: boolean;
  isLiveData: boolean;
}

export interface AssetHeatmapRow {
  instrument: Instrument;
  cells: Record<TimeframeCode, HeatmapCell>;
  weightedMomentum: number;
  avgVolScore: number;
  confluenceScore: number;
  signal: OpportunitySignal;
  signalLabel: string;
  edgeRationale: string;
  volatilityRegimeLabel: string;
}

// XAU4HR 13-Step Institutional Analysis & Final Outlook Types
export type ZoneInteractionState =
  | 'FALSE_BREAK_WICK'
  | 'BREAKING_CONFIRMED'
  | 'REJECTING'
  | 'TESTING'
  | 'APPROACHING'
  | 'HOLDING_STRUCTURE';

export interface AnnotatedSRZone {
  id: string;
  tierLabel: string;
  timeframe: TimeframeCode;
  type: SRType;
  price: number;
  interaction: ZoneInteractionState;
  whyItMatters: string;
  currentStatus: string;
}

export interface BreakoutChecklistItem {
  label: string;
  passed: boolean;
  detail: string;
}

export interface ContextualCandleConfirmation {
  patternName: string;
  timeframe: TimeframeCode;
  bias: MarketBias;
  price: number;
  zoneRelevance: string;
}

export interface ConditionalScenario {
  direction: 'BULLISH' | 'BEARISH';
  ifTrigger: string;
  thenExpectation: string;
  invalidation: string;
}

export interface StructuredTradeIdea {
  recommendation: 'BUY' | 'SELL' | 'WAIT';
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  entryZoneMin: number;
  entryZoneMax: number;
  confirmationTrigger: string;
  stopLoss: number;
  tp1: number;
  tp2: number;
  riskReward: number;
  invalidation: string;
  keyRisks: string;
  executionNote: string;
  waitGuidance: string | null;
}

export type FinalDecisionType = 'BUY' | 'SELL' | 'WAIT_NO_TRADE';
export type FinalSetupStatus =
  | 'VALIDATED_SETUP'
  | 'WAIT_FOR_CONFIRMATION'
  | 'OVEREXTENDED_DO_NOT_CHASE'
  | 'DATA_UNRELIABLE';
export type SetupStrength = 'STRONG' | 'MODERATE' | 'WEAK';

export interface ConfluenceConditionItem {
  label: string;
  met: boolean;
  detail: string;
}

export interface DualScenarioPlan {
  label: string;
  bias: 'BULLISH' | 'BEARISH';
  trigger: string;
  entryZone: string;
  stopLoss: number;
  target: number;
  invalidation: string;
}

export interface FinalArgonTradeOutlook {
  primaryDecision: FinalDecisionType;
  marketBias: MarketBias;
  setupStatus: FinalSetupStatus;
  setupStatusLabel: string;
  decisionRationale: string;
  setupStrength: SetupStrength;
  confluenceScore: number; // 0..7
  confluenceTotal: 7;
  conditions: ConfluenceConditionItem[];
  supportingConditions: string[];
  conflictingSignals: string[];
  isExtendedMoveWithoutRetest: boolean;
  doNotChaseFilterNote: string;
  preferredScenario: string;
  alternativeScenario: string;
  entryZoneMin: number;
  entryZoneMax: number;
  entryReferencePrice?: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  rr1: number;
  rr2: number;
  rr3: number;
  rr1FromCurrentSpot?: number | null;
  rr1ToInvalidationFromSpot?: number | null;
  invalidationLevel?: number | null;
  m15ConfirmationTrigger: string;
  invalidationCondition: string;
  scenarioA: DualScenarioPlan;
  scenarioB: DualScenarioPlan;
  finalInstructionOneSentence: string;
}

export interface MonitoredAnalyticalEntryZone {
  id: string;
  symbol: string;
  tierLabel: string;
  timeframe: TimeframeCode;
  zoneMin: number;
  zoneMax: number;
  anchorPrice: number;
  distancePrice: number;
  distancePips: number;
  recommendation: 'BUY' | 'SELL' | 'WAIT';
  suggestedSl: number;
  suggestedTp1: number;
  riskReward: number;
  interaction: ZoneInteractionState;
  context: string;
}

export interface XauTechnicalAnalysisReport {
  symbol: string;
  generatedAtUtc: string;
  isDataReliable: boolean;
  dataReliabilityNote: string;
  currentPrice: number;
  changePercent24h: number;
  atrH4: number;
  atrH1: number;
  atrM15: number;
  // Step 1 & 2
  overallOutlook: MarketBias;
  controllingParty: 'Buyers' | 'Sellers' | 'Balanced';
  executiveNarrative: string;
  recentSixBarSummary: string;
  // Step 3
  structureDirection: MarketBias;
  marketRegime: 'TRENDING' | 'CONSOLIDATING' | 'REVERSING';
  multiCandleStructureLabel: string;
  structureReasoning: string;
  // Step 4
  nextResistance: number;
  primaryResistance: number;
  primarySupport: number;
  nextSupport: number;
  hasHistoricalOverheadResistance?: boolean;
  hasHistoricalUnderneathSupport?: boolean;
  annotatedZones: AnnotatedSRZone[];
  breakoutVerdict: 'GENUINE BREAKOUT' | 'FALSE BREAKOUT / WICK SWEEP' | 'CONSOLIDATING INSIDE RANGE';
  isFalseBreakoutWickOnly: boolean;
  isGenuineBreakout: boolean;
  breakoutChecklist: BreakoutChecklistItem[];
  // Step 5-7
  h4Summary: { bias: TimeframeBias; isLoaded?: boolean; narrative: string };
  h1Summary: { bias: TimeframeBias; isLoaded?: boolean; narrative: string };
  m30Summary?: { bias: TimeframeBias; isLoaded?: boolean; narrative: string };
  m15Summary: { bias: TimeframeBias; isLoaded?: boolean; narrative: string };
  m5Summary?: { bias: TimeframeBias; isLoaded?: boolean; narrative: string };
  amdAnalysis?: {
    phase: 'ACCUMULATION' | 'MANIPULATION' | 'DISTRIBUTION' | 'EXPANSION' | 'UNCLEAR';
    hypothesis: string;
    structureValidation: string;
    bosChochSignal: 'BOS_BULLISH' | 'BOS_BEARISH' | 'CHOCH_BULLISH' | 'CHOCH_BEARISH' | 'NONE';
    liquiditySweepDetected: boolean;
    volumeValidation: string;
  };
  primaryTimeframe?: TimeframeCode;
  primarySourceProvider?: MarketProviderName;
  contextualConfirmations: ContextualCandleConfirmation[];
  // Step 8
  emaFilter: {
    h4Ema20: number;
    h4Ema50: number;
    h1Ema20: number;
    h1Ema50: number;
    h4Observation: string;
    h1Observation: string;
    slopeSupportive: boolean;
  };
  // Step 9 & 10
  strongerEvidence: string;
  bullishScenario: ConditionalScenario;
  bearishScenario: ConditionalScenario;
  // Step 11
  tradeIdea: StructuredTradeIdea;
  momentumAssessment: string;
  otcVolumeDisclaimer: string;
  // Step 12
  macroDrivers: string[];
  // Step 13
  finalAssessment: 'BUY' | 'SELL' | 'WAIT';
  finalVerdictRationale: string;
  keyAlertLevel: number;
  // Post-Step 13
  finalOutlook: FinalArgonTradeOutlook;
  // Entry-Zone surveillance extraction
  monitoredEntryZones: MonitoredAnalyticalEntryZone[];
  // Phase 3 Advanced Trading Intelligence (Modular, Immutable, Non-Repainting)
  intelligence?: import('../engine/intelligence/types').Phase3IntelligenceSnapshot;
  // Canonical single-provider Level 1 Market Snapshot (consistent price, D1 change, rolling 24H range)
  marketSnapshot?: import('../engine/marketSnapshot').MarketSnapshotReport;
}

export type EntryZoneSeverity =
  | 'CONFIRMED_ENTRY_SETUP'
  | 'FALSE_BREAKOUT_WARNING'
  | 'ACTIVE_ZONE_TEST'
  | 'APPROACHING_ENTRY_ZONE';

export interface EntryZoneWarningNotification {
  id: string;
  symbol: string;
  tierLabel: string;
  severity: EntryZoneSeverity;
  idea: 'BUY' | 'SELL' | 'WAIT';
  headline: string;
  zoneMin: number;
  zoneMax: number;
  livePrice: number;
  interaction: ZoneInteractionState;
  context: string;
  detectedPattern: string;
  requiredConfirmation: string;
  stopLoss: number;
  tp1: number;
  riskReward: number;
  triggeredAt: number;
  isSimulated?: boolean;
}

export interface CachedSeries {
  symbol: string;
  interval: string;
  provider?: MarketProviderName;
  fallbackUsed?: boolean;
  fallbackReason?: string | null;
  candles: CandleStick[];
  fetchedAtMillis: number;
  fetchedAtUtc: string;
  currencyBase: string;
  currencyQuote: string;
  instrumentType: string;
  dataGranularity?: 'INTRADAY_OHLC' | 'DAILY_OHLC' | 'DAILY_CLOSE_ONLY' | 'SPOT_ONLY' | null;
  planTier?: string | null;
  missingWeekdaysCount?: number;
  missingGapSamples?: string[];
  incompleteCandlePresent?: boolean;
  hasReliableVolume?: boolean;
  fromCache?: boolean;
  delaySeconds?: number | null;
  bidAskAvailable?: boolean;
  isHistoricalCache?: boolean;
  pagesFetched?: number;
}

export interface OrderTicketPrefill {
  symbol: string;
  type: PositionType;
  lotSize?: number;
  stopLoss?: number;
  takeProfit?: number;
}

export interface AlertDialogPrefill {
  symbol: string;
  targetPrice?: number;
  condition?: AlertCondition;
  note?: string;
}

export interface ToastMessage {
  id: string;
  title: string;
  message: string;
  variant: 'info' | 'success' | 'warning' | 'error';
  createdAt: number;
}

export interface ChartPreferences {
  chartMode: 'CANDLES' | 'LINE';
  showSR: boolean;
  showEma: boolean;
  showVol: boolean;
  showStructure: boolean;
  showLiquidity: boolean;
  emaFastPeriod: number;
  emaSlowPeriod: number;
}

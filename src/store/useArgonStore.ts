import { create } from 'zustand';
import {
  ensureArray,
  sanitizeAlertSnapshotsArray,
  sanitizeAlertsArray,
  sanitizeCachedSeriesMap,
  sanitizeNewsArray,
  sanitizeRiskSettings,
  sanitizeSurveillanceSetupsArray,
  sanitizeTradesArray,
  validateIncomingCandles,
  type DataLoadState,
} from '../utils/safeData';
import {
  activateAudioChannel,
  dispatchVerifiedNotification,
  inspectNotificationEnvironment,
  requestNotificationPermissionWithDiagnostics,
  setAudioMuted,
} from '../services/notifications';
import {
  cancelPendingSentimentFetch,
  fetchMarketSentiment,
} from '../services/sentimentService';
import {
  createSeedAlerts,
  createSeedTrades,
  DEFAULT_RISK_SETTINGS,
  INITIAL_CONNECTION_STATE,
  SEEDED_INSTRUMENTS,
  SEEDED_PREDEFINED_SR,
  SENTIMENT_6_SYMBOLS,
  SUPPORTED_METALFLOW_SYMBOLS,
} from '../data/seedData';
import {
  detectPriceActionPatterns,
  detectSupportResistance,
} from '../engine/argonAnalysisEngine';
import {
  calculateOpenTradesExposure,
  calculateUnrealizedPnl,
  calculateVerifiedPositionSize,
  computeSharedRiskReward,
  formatRawPrice,
  getDefaultBrokerSpec,
  getGeneralPipMultiplier,
  getSurveillancePipMultiplier,
  validateDirectionalTradeGeometry,
} from '../engine/calculations';
import { runXauTechnicalAnalysis, type XauAnalysisInput } from '../engine/xauTechnicalAnalysisEngine';
import { buildMarketSnapshot } from '../engine/marketSnapshot';
import {
  computeNewsDataVersion,
  isWorkerResponseContextValid,
} from '../engine/intelligence/shadowComparator';
import {
  computeManualLevelsVersion,
  loadManualSRStorage,
  saveManualSRStorage,
} from '../engine/intelligence/supportResistanceEngine';
import { createImmutableAlertSnapshot } from '../engine/intelligence/alertAccuracyEngine';
import {
  ANALYTICAL_PARAMETER_VERSION,
  type AnalysisContextMeta,
  type BrokerSpecificationProfile,
  type DirectionalSetupScenario,
  type EntryEligibilityStatus,
  type ExternalPendingOrder,
  type ImmutableAlertSnapshotRecord,
  type IntelligenceEngineMode,
  type IntelligentTradeOrderPlan,
  type ManualSRLevel,
  type MonitoredSurveillanceSetup,
  type NotificationDiagnosticsSnapshot,
  type NotificationEventAudioType,
  type OpportunityDetectionMode,
  type OrderJournalOutcome,
  type OrderJournalUserDecision,
  type OrderRecommendationJournalEntry,
  type RiskDeskTransferPayload,
  type ScenarioHistoryTransitionRecord,
  type SRZoneType,
  type SurveillanceLifecycleEvent,
  type SurveillanceSetupState,
} from '../engine/intelligence/types';
import {
  createDefaultExternalPendingOrders,
  createInitialOrderRecommendationJournal,
  describeRecommendationChange,
} from '../engine/intelligence/orderGeneratorEngine';
import { loadStrategyLabStorage } from '../engine/strategyLab/storage';
import {
  buildActiveStrategySignature,
  normalizeDeploymentState,
} from '../engine/strategyLab/strategyManager';
import type { ActiveStrategyDeploymentRecord, StrategyVersion } from '../engine/strategyLab/types';
import type {
  AlertCondition,
  AlertDialogPrefill,
  AlertRecord,
  ApiUsageMetrics,
  AppScreen,
  CachedSeries,
  CandleStick,
  DualProviderStatusSnapshot,
  EconomicNews,
  EntryZoneSeverity,
  EntryZoneWarningNotification,
  Instrument,
  MarketConnectionState,
  MarketProviderName,
  MarketSentimentReport,
  MarketSentimentUiState,
  OrderTicketPrefill,
  PositionType,
  RiskSettings,
  SupportResistanceLevel,
  TimeframeCode,
  ToastMessage,
  TradeRecord,
  VerifiedInstrumentRecord,
  XauTechnicalAnalysisReport,
} from '../types/argon';
import { TIMEFRAME_SPECS, TIMEFRAME_LIST } from '../types/argon';
import type { ChartPreferences } from '../types/argon';
import { GENERAL_PREFERENCES_STORAGE_KEY } from '../engine/backup/types';
import { DEFAULT_CHART_PREFERENCES } from '../engine/backup/registry';
import type { AiMarketCommentaryResponse } from '../engine/intelligence/types';
import {
  buildNarrativeInputVersionKey,
  generateMarketNarrative,
} from '../services/narrativeEngine';
import type { WorkerRequest, WorkerResponse } from '../workers/analysisWorker';

function buildSyncedNarrativeCache(
  report: XauTechnicalAnalysisReport
): Record<string, AiMarketCommentaryResponse> {
  try {
    const narrative = generateMarketNarrative(report, { forceRefresh: false });
    const versionKey = narrative.inputVersionKey ?? buildNarrativeInputVersionKey(report);
    const cache: Record<string, AiMarketCommentaryResponse> = {
      [versionKey]: narrative,
    };
    const fp = report.intelligence?.tradeSetup?.snapshotFingerprint;
    if (fp && fp !== versionKey) {
      cache[fp] = narrative;
    }
    return cache;
  } catch {
    return {};
  }
}

function appendScenarioTransitions(
  existing: ScenarioHistoryTransitionRecord[],
  prevReport: XauTechnicalAnalysisReport | null,
  nextReport: XauTechnicalAnalysisReport
): ScenarioHistoryTransitionRecord[] {
  const prevScen = prevReport?.intelligence?.tradingScenarios;
  const nextScen = nextReport.intelligence?.tradingScenarios;
  if (!prevScen || !nextScen || prevScen.symbol !== nextScen.symbol || prevScen.timeframe !== nextScen.timeframe) {
    return existing;
  }
  const additions: ScenarioHistoryTransitionRecord[] = [];
  const pairs = [
    { prev: prevScen.sellScenario, next: nextScen.sellScenario },
    { prev: prevScen.buyScenario, next: nextScen.buyScenario },
  ];
  for (const { prev, next } of pairs) {
    const statusChanged = prev.status !== next.status;
    const refDiff = Math.abs(prev.entryZone.reference - next.entryZone.reference);
    const significantLevelShift =
      prev.entryZone.reference > 0 && refDiff / prev.entryZone.reference > 0.0025;
    if (statusChanged || (prev.status === 'CONFIRMED' && significantLevelShift)) {
      const note =
        next.status === 'INVALIDATED' && prev.status !== 'INVALIDATED'
          ? `Previous ${prev.direction} (${prev.status}) invalidated above/below ${next.invalidation.level.toFixed(2)}. Old levels retired.`
          : statusChanged
            ? `${next.direction} status changed ${prev.status} → ${next.status} at spot ${nextReport.currentPrice.toFixed(2)}.`
            : `${next.direction} active entry reference refreshed from ${prev.entryZone.reference.toFixed(2)} to ${next.entryZone.reference.toFixed(2)} (old levels retired).`;
      additions.push({
        id: `sh_${next.direction}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: nextScen.symbol,
        timeframe: nextScen.timeframe,
        direction: next.direction,
        previousStatus: prev.status,
        newStatus: next.status,
        recordedAtUtc: nextScen.generatedAtUtc,
        recordedAtCat: nextScen.generatedAtCat,
        referencePrice: nextReport.currentPrice,
        entryZoneLabel: `${prev.entryZone.min.toFixed(2)}–${prev.entryZone.max.toFixed(2)} → ${next.entryZone.min.toFixed(2)}–${next.entryZone.max.toFixed(2)}`,
        invalidationLevel: next.invalidation.level,
        note,
      });
    }
  }
  if (additions.length === 0) return existing;
  return [...additions, ...existing].slice(0, 12);
}

const CACHE_TTL_MS = 110_000;
const COOLDOWN_MS = 60_000;
const LOCAL_WORKSPACE_UID = 'local_workspace';
const LOCAL_CACHE_PREFIX = 'sappler_cache_v1_';
const SERIES_STORAGE_KEY = 'sappler_metalflow_series_v1';
const SURVEILLANCE_SETUPS_KEY = 'sapphier_surveillance_setups_v1';
const BROKER_SPECS_KEY = 'sapphier_broker_specs_v1';
const IMMUTABLE_ALERT_SNAPSHOTS_KEY = 'sapphier_immutable_alert_snapshots_v1';
const ACCURACY_WINDOW_KEY = 'sapphier_accuracy_window_v1';
const OPPORTUNITY_MODE_KEY = 'sappler_opportunity_mode_v1';
const EXTERNAL_PENDING_ORDERS_KEY = 'sappler_external_pending_orders_v1';
const ORDER_JOURNAL_KEY = 'sappler_order_recommendation_journal_v1';

function loadInitialOpportunityMode(): OpportunityDetectionMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'AGGRESSIVE';
    const raw = window.localStorage.getItem(OPPORTUNITY_MODE_KEY);
    if (raw === 'AGGRESSIVE' || raw === 'BALANCED' || raw === 'SELECTIVE') return raw;
  } catch {
    // ignore
  }
  return 'AGGRESSIVE';
}

function loadInitialExternalPendingOrders(): ExternalPendingOrder[] {
  const defaults = createDefaultExternalPendingOrders();
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaults;
    const raw = window.localStorage.getItem(EXTERNAL_PENDING_ORDERS_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaults;
    const valid = parsed.filter(
      (item): item is ExternalPendingOrder =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as ExternalPendingOrder).id === 'string' &&
            typeof (item as ExternalPendingOrder).symbol === 'string' &&
            Number.isFinite((item as ExternalPendingOrder).entryPrice) &&
            Number.isFinite((item as ExternalPendingOrder).stopLoss)
        )
    );
    return valid.length > 0 ? valid : defaults;
  } catch {
    return defaults;
  }
}

function loadInitialOrderJournal(): OrderRecommendationJournalEntry[] {
  const seed = createInitialOrderRecommendationJournal();
  try {
    if (typeof window === 'undefined' || !window.localStorage) return seed;
    const raw = window.localStorage.getItem(ORDER_JOURNAL_KEY);
    if (!raw) return seed;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return seed;
    const valid = parsed.filter(
      (item): item is OrderRecommendationJournalEntry =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as OrderRecommendationJournalEntry).id === 'string' &&
            typeof (item as OrderRecommendationJournalEntry).recommendationHash === 'string'
        )
    );
    const hasLessonSeed = valid.some((e) => e.id === seed[0].id);
    return hasLessonSeed ? valid.slice(0, 120) : [...valid.slice(0, 119), seed[0]];
  } catch {
    return seed;
  }
}

function appendOrderRecommendationJournal(
  existing: OrderRecommendationJournalEntry[],
  nextReport: XauTechnicalAnalysisReport
): OrderRecommendationJournalEntry[] {
  const og = nextReport.intelligence?.orderGenerator;
  if (!og || !og.dataFreshness.isReliable) return existing;
  const latestNonSeed = existing.find((e) => !e.isHistoricalLessonSeed);
  if (latestNonSeed && latestNonSeed.recommendationHash === og.recommendationHash) {
    return existing;
  }
  const activePlan =
    og.stage === 'BUY' ? og.buyPlan : og.stage === 'SELL' ? og.sellPlan : null;
  const fallbackPlan = og.buyPlan ?? og.sellPlan;
  const entry: OrderRecommendationJournalEntry = {
    id: `oj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    recommendationHash: og.recommendationHash,
    recordedAtUtc: og.generatedAtUtc,
    recordedAtCat: og.generatedAtCat,
    symbol: og.symbol,
    stage: og.stage,
    opportunityMode: og.opportunityMode,
    setupClassification:
      activePlan?.setupClassification ??
      (og.buyPlan || og.sellPlan ? 'CONDITIONAL_SETUP' : 'INVALIDATED_SETUP'),
    orderType:
      activePlan?.orderType ??
      (og.buyPlan && og.sellPlan ? 'CONDITIONAL_BOTH' : 'NONE'),
    direction: og.stage,
    currentPrice: nextReport.currentPrice,
    entryPrice: activePlan?.entryPrice ?? fallbackPlan?.entryPrice ?? null,
    stopLoss: activePlan?.stopLoss ?? fallbackPlan?.stopLoss ?? null,
    tp1: activePlan?.tp1 ?? fallbackPlan?.tp1 ?? null,
    tp2: activePlan?.tp2 ?? fallbackPlan?.tp2 ?? null,
    tp3: activePlan?.tp3 ?? fallbackPlan?.tp3 ?? null,
    lotSizeLots: activePlan?.lotSizeLots ?? fallbackPlan?.lotSizeLots ?? null,
    monetaryRiskUsd: activePlan?.monetaryRiskUsd ?? fallbackPlan?.monetaryRiskUsd ?? null,
    isBrokerVerified: activePlan?.isBrokerVerified ?? fallbackPlan?.isBrokerVerified ?? false,
    strategyId: og.strategyContext.strategyId,
    strategyName: og.strategyContext.strategyName,
    strategyVersion: og.strategyContext.strategyVersion,
    isExperimentalPreview: og.strategyContext.isExperimentalPreview,
    confidenceScore:
      activePlan?.confidenceScore ??
      Math.max(og.buyPlan?.confidenceScore ?? 0, og.sellPlan?.confidenceScore ?? 0),
    marketConditionsSummary: og.marketMechanics.crossTimeframeSummary,
    technicalJustification:
      activePlan?.technicalJustification ?? og.waitBrief.whyWait,
    whatChangedFromPrevious: describeRecommendationChange(latestNonSeed, og),
    userDecision: 'PENDING_REVIEW',
    outcome: 'UNRESOLVED',
    realizedPnlUsd: null,
    outcomeNotes: null,
  };
  const seeds = existing.filter((e) => e.isHistoricalLessonSeed);
  const nonSeeds = [entry, ...existing.filter((e) => !e.isHistoricalLessonSeed)].slice(0, 115);
  const next = [...nonSeeds, ...seeds];
  saveJsonStorage(ORDER_JOURNAL_KEY, next);
  return next;
}

interface PersistedGeneralPreferences {
  selectedSymbol: string;
  selectedTimeframe: TimeframeCode;
  sidebarCollapsed: boolean;
  atrPeriod: 7 | 14 | 21;
  atrDirection: PositionType;
  selectedAtrMultiplier: number;
  intelligenceEngineMode: IntelligenceEngineMode;
  autoSrMonitorEnabled: boolean;
  entryZoneServiceEnabled: boolean;
  chartPreferences: ChartPreferences;
}

const VALID_TIMEFRAME_SET = new Set<string>(TIMEFRAME_LIST);

function loadGeneralPreferences(): PersistedGeneralPreferences {
  const defaults: PersistedGeneralPreferences = {
    selectedSymbol: 'XAU/USD',
    selectedTimeframe: 'H4',
    sidebarCollapsed: false,
    atrPeriod: 14,
    atrDirection: 'BUY',
    selectedAtrMultiplier: 1.5,
    intelligenceEngineMode: 'SHADOW',
    autoSrMonitorEnabled: true,
    entryZoneServiceEnabled: true,
    chartPreferences: { ...DEFAULT_CHART_PREFERENCES },
  };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaults;
    const raw = window.localStorage.getItem(GENERAL_PREFERENCES_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
    const obj = parsed as Record<string, unknown>;
    const rawChart =
      obj.chartPreferences && typeof obj.chartPreferences === 'object' && !Array.isArray(obj.chartPreferences)
        ? (obj.chartPreferences as Record<string, unknown>)
        : {};
    const emaFast =
      typeof rawChart.emaFastPeriod === 'number' && Number.isFinite(rawChart.emaFastPeriod)
        ? Math.max(2, Math.min(200, Math.round(rawChart.emaFastPeriod)))
        : DEFAULT_CHART_PREFERENCES.emaFastPeriod;
    const emaSlow =
      typeof rawChart.emaSlowPeriod === 'number' && Number.isFinite(rawChart.emaSlowPeriod)
        ? Math.max(emaFast + 1, Math.min(400, Math.round(rawChart.emaSlowPeriod)))
        : DEFAULT_CHART_PREFERENCES.emaSlowPeriod;

    return {
      selectedSymbol:
        typeof obj.selectedSymbol === 'string' && obj.selectedSymbol.trim().length > 0
          ? obj.selectedSymbol.trim().toUpperCase()
          : defaults.selectedSymbol,
      selectedTimeframe:
        typeof obj.selectedTimeframe === 'string' && VALID_TIMEFRAME_SET.has(obj.selectedTimeframe)
          ? (obj.selectedTimeframe as TimeframeCode)
          : defaults.selectedTimeframe,
      sidebarCollapsed:
        typeof obj.sidebarCollapsed === 'boolean' ? obj.sidebarCollapsed : defaults.sidebarCollapsed,
      atrPeriod:
        obj.atrPeriod === 7 || obj.atrPeriod === 14 || obj.atrPeriod === 21
          ? obj.atrPeriod
          : defaults.atrPeriod,
      atrDirection: obj.atrDirection === 'SELL' ? 'SELL' : 'BUY',
      selectedAtrMultiplier:
        typeof obj.selectedAtrMultiplier === 'number' &&
        Number.isFinite(obj.selectedAtrMultiplier) &&
        obj.selectedAtrMultiplier >= 0.5 &&
        obj.selectedAtrMultiplier <= 5
          ? obj.selectedAtrMultiplier
          : defaults.selectedAtrMultiplier,
      intelligenceEngineMode:
        obj.intelligenceEngineMode === 'INTELLIGENCE' ||
        obj.intelligenceEngineMode === 'LEGACY_ROLLBACK'
          ? obj.intelligenceEngineMode
          : 'SHADOW',
      autoSrMonitorEnabled:
        typeof obj.autoSrMonitorEnabled === 'boolean'
          ? obj.autoSrMonitorEnabled
          : defaults.autoSrMonitorEnabled,
      entryZoneServiceEnabled:
        typeof obj.entryZoneServiceEnabled === 'boolean'
          ? obj.entryZoneServiceEnabled
          : defaults.entryZoneServiceEnabled,
      chartPreferences: {
        chartMode: rawChart.chartMode === 'LINE' ? 'LINE' : 'CANDLES',
        showSR:
          typeof rawChart.showSR === 'boolean' ? rawChart.showSR : DEFAULT_CHART_PREFERENCES.showSR,
        showEma:
          typeof rawChart.showEma === 'boolean'
            ? rawChart.showEma
            : DEFAULT_CHART_PREFERENCES.showEma,
        showVol:
          typeof rawChart.showVol === 'boolean'
            ? rawChart.showVol
            : DEFAULT_CHART_PREFERENCES.showVol,
        showStructure:
          typeof rawChart.showStructure === 'boolean'
            ? rawChart.showStructure
            : DEFAULT_CHART_PREFERENCES.showStructure,
        showLiquidity:
          typeof rawChart.showLiquidity === 'boolean'
            ? rawChart.showLiquidity
            : DEFAULT_CHART_PREFERENCES.showLiquidity,
        emaFastPeriod: emaFast,
        emaSlowPeriod: emaSlow,
      },
    };
  } catch {
    return defaults;
  }
}

function saveGeneralPreferencesPatch(patch: Partial<PersistedGeneralPreferences>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const current = loadGeneralPreferences();
    const merged: PersistedGeneralPreferences = {
      ...current,
      ...patch,
      chartPreferences: patch.chartPreferences
        ? { ...current.chartPreferences, ...patch.chartPreferences }
        : current.chartPreferences,
    };
    window.localStorage.setItem(GENERAL_PREFERENCES_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore localStorage quota or private mode failures cleanly
  }
}

const initialGeneralPrefs = loadGeneralPreferences();

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

function nowUtcHms(): string {
  return new Date().toISOString().slice(11, 19);
}

function isLocalStorageAvailable(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const probe = '__sappler_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key: string, value: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function buildInitialBrokerSpecs(): Record<string, BrokerSpecificationProfile> {
  const saved = loadJsonStorage<Record<string, BrokerSpecificationProfile>>(BROKER_SPECS_KEY, {});
  const merged: Record<string, BrokerSpecificationProfile> = { ...saved };
  for (const inst of SEEDED_INSTRUMENTS) {
    const key = inst.symbol.toUpperCase();
    if (!merged[key]) {
      merged[key] = getDefaultBrokerSpec(inst.symbol, inst.category);
    }
  }
  return merged;
}

const initialAccuracyWindow = loadJsonStorage<{ hours: number; bars: number }>(
  ACCURACY_WINDOW_KEY,
  { hours: 24, bars: 6 }
);

function loadPersistedSeriesCache(): Record<string, CachedSeries> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(SERIES_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    const sanitized = sanitizeCachedSeriesMap(parsed);
    const tagged: Record<string, CachedSeries> = {};
    for (const [key, series] of Object.entries(sanitized)) {
      tagged[key] = {
        ...series,
        fromCache: true,
        isHistoricalCache: true,
      };
    }
    return tagged;
  } catch {
    return {};
  }
}

export function mergeSameProviderCandles(
  existing: ReadonlyArray<CandleStick>,
  incoming: ReadonlyArray<CandleStick>,
  maxBars = 15_000
): CandleStick[] {
  if (!existing || existing.length === 0) {
    return incoming.length > maxBars ? incoming.slice(incoming.length - maxBars) : [...incoming];
  }
  const byTs = new Map<number, CandleStick>();
  for (const c of existing) {
    if (c && Number.isFinite(c.timestamp)) byTs.set(c.timestamp, c);
  }
  for (const c of incoming) {
    if (c && Number.isFinite(c.timestamp)) byTs.set(c.timestamp, c);
  }
  const merged = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
  return merged.length > maxBars ? merged.slice(merged.length - maxBars) : merged;
}

export function savePersistedSeriesCache(cache: Record<string, CachedSeries>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SERIES_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Graceful fallback under localStorage 5MB quota: persist latest 2,500 bars per series
    // while retaining up to 15,000 bars in active Zustand RAM for comparisons.
    try {
      const trimmed: Record<string, CachedSeries> = {};
      for (const [k, s] of Object.entries(cache)) {
        const sliced =
          s.candles.length > 2500 ? s.candles.slice(s.candles.length - 2500) : s.candles;
        trimmed[k] = { ...s, candles: sliced };
      }
      localStorage.setItem(SERIES_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore unrecoverable browser storage limits
    }
  }
}

/**
 * Reconciles an Instrument record strictly from same-provider seriesCache via buildMarketSnapshot.
 * Prevents static seed placeholders (e.g., high24h: 3692.00 / low24h: 3660.00), single-candle highs/lows,
 * or cross-provider spot quotes from contaminating live instrument metrics.
 */
function syncInstrumentFromSeriesCache(
  inst: Instrument,
  seriesCache: Record<string, CachedSeries>,
  options?: {
    activeTimeframe?: TimeframeCode;
    preferredProvider?: MarketProviderName | null;
    connectionState?: MarketConnectionState | null;
    verifiedSpotRecord?: VerifiedInstrumentRecord | null;
  }
): Instrument {
  const snapshot = buildMarketSnapshot({
    symbol: inst.symbol,
    seriesCache,
    activeTimeframe: options?.activeTimeframe,
    preferredProvider: options?.preferredProvider ?? null,
    connectionState: options?.connectionState ?? null,
    verifiedSpotRecord: options?.verifiedSpotRecord ?? null,
  });

  if (snapshot.price.price === null || snapshot.price.status === 'UNAVAILABLE') {
    return inst;
  }

  const nextPrice = snapshot.price.price;
  const hasVerifiedDaily =
    snapshot.dailyChange.status !== 'UNAVAILABLE' &&
    snapshot.dailyChange.previousDailyClose !== null &&
    snapshot.dailyChange.absoluteChange !== null &&
    snapshot.dailyChange.percentChange !== null;
  const hasVerified24h =
    snapshot.range24h.status !== 'UNAVAILABLE' &&
    snapshot.range24h.isConsistentWithPrice &&
    snapshot.range24h.high24h !== null &&
    snapshot.range24h.low24h !== null;

  return {
    ...inst,
    currentPrice: nextPrice,
    previousClose: hasVerifiedDaily ? snapshot.dailyChange.previousDailyClose : null,
    change24h: hasVerifiedDaily ? (snapshot.dailyChange.absoluteChange as number) : 0,
    changePercent24h: hasVerifiedDaily ? (snapshot.dailyChange.percentChange as number) : 0,
    high24h: hasVerified24h ? (snapshot.range24h.high24h as number) : nextPrice,
    low24h: hasVerified24h ? (snapshot.range24h.low24h as number) : nextPrice,
    lastUpdatedUtc: snapshot.price.retrievedAtUtc
      ? snapshot.price.retrievedAtUtc.slice(11, 19)
      : inst.lastUpdatedUtc,
    dataProvider: snapshot.provider,
    isSeedPlaceholder: false,
    hasVerified24hRange: hasVerified24h,
    hasVerifiedDailyChange: hasVerifiedDaily,
    lastFetchedEpochMs: snapshot.price.retrievedAtEpochMs,
    lastDataStatus: snapshot.price.status,
  };
}

const initialPersistedSeriesCache = loadPersistedSeriesCache();
const initialHydratedInstruments = SEEDED_INSTRUMENTS.map((inst) =>
  syncInstrumentFromSeriesCache(inst, initialPersistedSeriesCache, {
    activeTimeframe: initialGeneralPrefs.selectedTimeframe,
  })
);

const inFlightRequests = new Map<string, Promise<void>>();
const srCooldownMap = new Map<string, number>();
const entryZoneCooldownMap = new Map<string, number>();

let analysisWorker: Worker | null = null;
let workerRequestCounter = 0;
let latestDispatchedContext: AnalysisContextMeta | null = null;
let pollingTimer: ReturnType<typeof setInterval> | null = null;
let mtfWave2Timer: ReturnType<typeof setTimeout> | null = null;
let mtfBootstrapInProgress = false;

function getAnalysisWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  if (!analysisWorker) {
    try {
      analysisWorker = new Worker(new URL('../workers/analysisWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      analysisWorker = null;
    }
  }
  return analysisWorker;
}

function loadLocalCache<T>(uid: string, key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(`${LOCAL_CACHE_PREFIX}${uid}_${key}`);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveLocalCache(uid: string, key: string, value: unknown): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(`${LOCAL_CACHE_PREFIX}${uid}_${key}`, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

interface ArgonState {
  // Local Browser Storage & Dev HMR Statuses (100% Free, Zero Cloud DB)
  workspaceReady: boolean;
  localStorageStatus: 'LOCAL_STORAGE_ACTIVE' | 'MEMORY_ONLY';
  localLastSavedUtc: string | null;
  devHmrStatus:
    | 'DEVELOPMENT_HMR_CONNECTED'
    | 'DEVELOPMENT_HMR_DISCONNECTED'
    | 'PRODUCTION_BUILD'
    | 'CHECKING';
  devHmrDetail: string | null;

  // Navigation & Selection
  activeScreen: AppScreen;
  selectedSymbol: string;
  selectedTimeframe: TimeframeCode;
  sidebarCollapsed: boolean;
  atrPeriod: 7 | 14 | 21;
  atrDirection: PositionType;
  selectedAtrMultiplier: number;
  chartPreferences: ChartPreferences;

  // Market Data
  instruments: Instrument[];
  instrumentAvailability: Record<string, VerifiedInstrumentRecord>;
  connectionState: MarketConnectionState;
  providerStatus: DualProviderStatusSnapshot | null;
  seriesCache: Record<string, CachedSeries>;
  candleRevision: number;
  predefinedSR: Record<string, SupportResistanceLevel[]>;
  manualSRLevels: Record<string, ManualSRLevel[]>;

  // Analysis Report
  xauAnalysisReport: XauTechnicalAnalysisReport | null;
  scenarioLifecycleHistory: ScenarioHistoryTransitionRecord[];
  isAnalyzing: boolean;
  intelligenceEngineMode: IntelligenceEngineMode;
  activeStrategyDeployment: ActiveStrategyDeploymentRecord;
  syncActiveStrategyDeployment: (
    deployment: ActiveStrategyDeploymentRecord,
    triggerRecompute?: boolean
  ) => void;

  // Intelligent Trade Order Generator & 22 Dec 2026 Strategy Improvement
  opportunityDetectionMode: OpportunityDetectionMode;
  orderGeneratorPreviewStrategyId: string | null;
  externalPendingOrders: ExternalPendingOrder[];
  orderRecommendationJournal: OrderRecommendationJournalEntry[];
  setOpportunityDetectionMode: (mode: OpportunityDetectionMode) => void;
  setOrderGeneratorPreviewStrategyId: (strategyId: string | null) => void;
  upsertExternalPendingOrder: (order: ExternalPendingOrder) => void;
  removeExternalPendingOrder: (id: string) => void;
  recordOrderJournalDecision: (id: string, decision: OrderJournalUserDecision) => void;
  recordOrderJournalOutcome: (
    id: string,
    outcome: OrderJournalOutcome,
    realizedPnlUsd?: number | null,
    outcomeNotes?: string | null
  ) => void;
  sendOrderPlanToRiskDesk: (plan: IntelligentTradeOrderPlan) => boolean;

  // Module 7: On-Demand Cached AI Market Commentary & MTF Loader
  aiCommentaryCache: Record<string, AiMarketCommentaryResponse>;
  aiCommentaryLoading: boolean;
  aiCommentaryError: string | null;
  mtfLoadingMissing: boolean;
  mtfLoadError: string | null;

  // Local Browser Workspace (100% Free, On-Device Persistence)
  trades: TradeRecord[];
  alerts: AlertRecord[];
  riskSettings: RiskSettings;

  // Surveillance & Entry Zones
  autoSrMonitorEnabled: boolean;
  entryZoneServiceEnabled: boolean;
  activeEntryZoneBanner: EntryZoneWarningNotification | null;
  isBannerDismissed: boolean;
  entryZoneWarningHistory: EntryZoneWarningNotification[];
  monitoredSurveillanceSetups: MonitoredSurveillanceSetup[];

  // Part 7: Broker Specifications & Analytics -> Risk Desk Transfer
  brokerSpecsBySymbol: Record<string, BrokerSpecificationProfile>;
  pendingRiskDeskTransfer: RiskDeskTransferPayload | null;

  // Part 8: Immutable Alert Snapshots & Accuracy Centre Configuration
  immutableAlertSnapshots: ImmutableAlertSnapshotRecord[];
  accuracyWindowHours: number;
  accuracyWindowBars: number;

  // 7-Part Notification & Channel Diagnostics
  notificationDiagnostics: NotificationDiagnosticsSnapshot;

  // Macro News & Sentiment
  news: EconomicNews[];
  newsLoading: boolean;
  newsLoadState: DataLoadState;
  newsError: string | null;
  sentimentState: MarketSentimentUiState;

  // Global Modals & Overlays
  createAlertModal: { open: boolean; prefill: AlertDialogPrefill | null };
  placeTradeModal: { open: boolean; prefill: OrderTicketPrefill | null };
  csvExportOpen: boolean;
  floatingCalcOpen: boolean;
  toasts: ToastMessage[];

  // Actions
  initWorkspace: () => () => void;
  resetLocalWorkspace: () => void;

  setActiveScreen: (screen: AppScreen) => void;
  setSelectedSymbol: (symbol: string) => void;
  setSelectedTimeframe: (tf: TimeframeCode) => void;
  toggleSidebar: () => void;
  setAtrPeriod: (period: 7 | 14 | 21) => void;
  setAtrDirection: (dir: PositionType) => void;
  setSelectedAtrMultiplier: (mult: number) => void;
  updateChartPreferences: (patch: Partial<ChartPreferences>) => void;

  fetchMarketSeries: (symbol: string, timeframe: TimeframeCode, force?: boolean) => Promise<void>;
  fetchRestPriceSnapshot: (symbol: string, priority?: 'CHART' | 'WATCHLIST') => Promise<void>;
  fetchInstrumentAvailability: () => Promise<void>;
  fetchProviderStatus: () => Promise<void>;
  fetchDevHmrStatus: () => Promise<void>;
  refreshPrimaryXau: (force?: boolean) => Promise<void>;
  startBackgroundPolling: () => void;
  stopBackgroundPolling: () => void;

  recomputeAnalysis: () => void;
  setIntelligenceEngineMode: (mode: IntelligenceEngineMode) => void;
  rollbackToLegacyEngine: () => void;
  generateAiMarketCommentary: (forceRefresh?: boolean) => Promise<void>;
  loadMissingMtfTimeframes: () => Promise<void>;

  // Isolated Manual S&R Levels CRUD (preserved across refreshes & TF/symbol switches)
  addManualSRLevel: (params: {
    symbol: string;
    price: number;
    type: SRZoneType;
    label?: string;
    note?: string;
  }) => void;
  updateManualSRLevel: (
    symbol: string,
    id: string,
    patch: Partial<Pick<ManualSRLevel, 'price' | 'type' | 'label' | 'note'>>
  ) => void;
  removeManualSRLevel: (symbol: string, id: string) => void;

  // Trades CRUD
  placePaperTrade: (params: {
    symbol: string;
    type: PositionType;
    lotSize: number;
    entryPrice?: number;
    stopLoss: number;
    takeProfit: number;
  }) => Promise<void>;
  closePaperTrade: (tradeId: string) => Promise<void>;
  deletePaperTrade: (tradeId: string) => Promise<void>;

  // Alerts CRUD
  createAlert: (params: {
    symbol: string;
    condition: AlertCondition;
    targetPrice: number;
    note: string;
  }) => Promise<void>;
  toggleAlertActive: (alertId: string) => Promise<void>;
  deleteAlert: (alertId: string) => Promise<void>;
  reArmAlert: (alert: AlertRecord) => Promise<void>;
  clearNotificationHistory: () => Promise<void>;

  // Risk Settings & Broker Specs (Part 7)
  updateRiskSettings: (patch: Partial<Omit<RiskSettings, 'id'>>) => Promise<void>;
  updateBrokerSpec: (symbol: string, patch: Partial<BrokerSpecificationProfile>) => void;
  confirmBrokerSpec: (symbol: string, verified: boolean) => void;
  sendSetupToRiskDesk: (
    scenario: DirectionalSetupScenario,
    decisionLabel?: string,
    setupStatus?: string,
    entryEligibilityStatus?: EntryEligibilityStatus
  ) => boolean;
  clearPendingRiskDeskTransfer: () => void;

  // Surveillance & Analytics-to-Surveillance Integration (Part 6)
  setAutoSrMonitorEnabled: (enabled: boolean) => void;
  setEntryZoneServiceEnabled: (enabled: boolean) => void;
  dismissEntryZoneBanner: () => void;
  clearEntryZoneLog: () => void;
  addSetupToSurveillance: (scenario: DirectionalSetupScenario, decisionLabel?: string) => void;
  removeMonitoredSetup: (id: string) => void;
  evaluateAllSurveillance: (symbol?: string) => Promise<void>;
  simulateSrHit: (symbol?: string) => Promise<void>;
  simulateEntryZoneArrival: () => Promise<void>;

  // Accuracy & Validation Centre (Part 8)
  setAccuracyEvaluationWindow: (hours: number, bars: number) => void;

  // Notification & Audio/Haptic Diagnostics
  refreshNotificationDiagnostics: () => void;
  enableNotificationsWithDiagnostics: () => Promise<void>;
  activateAudioWithDiagnostics: () => Promise<void>;
  toggleAudioMute: () => void;
  runNotificationChannelTest: () => Promise<void>;

  // News & Sentiment
  fetchNewsRss: () => Promise<void>;
  runSentimentScan: (customHeadline?: string) => Promise<void>;

  // Modals & Toasts
  openCreateAlertModal: (prefill?: AlertDialogPrefill) => void;
  closeCreateAlertModal: () => void;
  openPlaceTradeModal: (prefill?: OrderTicketPrefill) => void;
  closePlaceTradeModal: () => void;
  setCsvExportOpen: (open: boolean) => void;
  setFloatingCalcOpen: (open: boolean) => void;
  pushToast: (toast: Omit<ToastMessage, 'id' | 'createdAt'>) => void;
  dismissToast: (id: string) => void;
}

export const useArgonStore = create<ArgonState>((set, get) => ({
  workspaceReady: false,
  localStorageStatus: isLocalStorageAvailable() ? 'LOCAL_STORAGE_ACTIVE' : 'MEMORY_ONLY',
  localLastSavedUtc: null,
  devHmrStatus: import.meta.env.DEV ? 'CHECKING' : 'PRODUCTION_BUILD',
  devHmrDetail: import.meta.env.DEV
    ? 'Checking development HMR server configuration...'
    : 'Production static bundle active.',

  activeScreen: 'DASHBOARD',
  selectedSymbol: initialGeneralPrefs.selectedSymbol,
  selectedTimeframe: initialGeneralPrefs.selectedTimeframe,
  sidebarCollapsed: initialGeneralPrefs.sidebarCollapsed,
  atrPeriod: initialGeneralPrefs.atrPeriod,
  atrDirection: initialGeneralPrefs.atrDirection,
  selectedAtrMultiplier: initialGeneralPrefs.selectedAtrMultiplier,
  chartPreferences: initialGeneralPrefs.chartPreferences,

  instruments: initialHydratedInstruments,
  instrumentAvailability: {},
  connectionState: INITIAL_CONNECTION_STATE,
  providerStatus: null,
  seriesCache: initialPersistedSeriesCache,
  candleRevision: 1,
  predefinedSR: SEEDED_PREDEFINED_SR,
  manualSRLevels: loadManualSRStorage().bySymbol,

  xauAnalysisReport: null,
  scenarioLifecycleHistory: [],
  isAnalyzing: false,
  intelligenceEngineMode: initialGeneralPrefs.intelligenceEngineMode,
  activeStrategyDeployment: (() => {
    const lab = loadStrategyLabStorage();
    return normalizeDeploymentState({
      strategies: lab.strategies,
      activeDeployment: lab.activeDeployment ?? null,
      deploymentHistory: lab.deploymentHistory ?? null,
    }).activeDeployment;
  })(),

  syncActiveStrategyDeployment: (deployment, triggerRecompute = true) => {
    const prev = get().activeStrategyDeployment;
    const prevSig = buildActiveStrategySignature(prev);
    const nextSig = buildActiveStrategySignature(deployment);
    if (prevSig === nextSig) return;
    set({ activeStrategyDeployment: deployment });
    if (triggerRecompute) {
      get().recomputeAnalysis();
    }
  },

  opportunityDetectionMode: loadInitialOpportunityMode(),
  orderGeneratorPreviewStrategyId: null,
  externalPendingOrders: loadInitialExternalPendingOrders(),
  orderRecommendationJournal: loadInitialOrderJournal(),

  setOpportunityDetectionMode: (mode) => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(OPPORTUNITY_MODE_KEY, mode);
      }
    } catch {
      // ignore
    }
    set({ opportunityDetectionMode: mode });
    get().recomputeAnalysis();
    get().pushToast({
      title: `Opportunity Mode: ${mode}`,
      message:
        mode === 'AGGRESSIVE'
          ? 'Aggressive detection active (proactive developing setups; configured risk caps unchanged).'
          : mode === 'BALANCED'
            ? 'Balanced detection active (stronger structural and confirmation filters).'
            : 'Selective detection active (high-confluence confirmed setups only).',
      variant: 'info',
    });
  },

  setOrderGeneratorPreviewStrategyId: (strategyId) => {
    set({ orderGeneratorPreviewStrategyId: strategyId });
    get().recomputeAnalysis();
    get().pushToast({
      title: strategyId ? 'Experimental Preview Active (Isolated)' : 'Using Active Production Strategy',
      message: strategyId
        ? 'Order Generator is previewing an isolated Strategy Lab draft. Production strategy remains untouched.'
        : 'Order Generator synchronized back to the active deployed production strategy.',
      variant: strategyId ? 'warning' : 'success',
    });
  },

  upsertExternalPendingOrder: (order) => {
    const s = get();
    const existing = ensureArray(s.externalPendingOrders);
    const idx = existing.findIndex((o) => o.id === order.id);
    const next =
      idx >= 0
        ? existing.map((o, i) => (i === idx ? order : o))
        : [order, ...existing];
    saveJsonStorage(EXTERNAL_PENDING_ORDERS_KEY, next);
    set({ externalPendingOrders: next });
    get().recomputeAnalysis();
    get().pushToast({
      title: 'Confirmed Pending Order Saved',
      message: `${order.symbol} ${order.orderType.replace('_', ' ')} @ ${order.entryPrice} (SL ${order.stopLoss}) updated for monitoring.`,
      variant: 'info',
    });
  },

  removeExternalPendingOrder: (id) => {
    const s = get();
    const next = ensureArray(s.externalPendingOrders).filter((o) => o.id !== id);
    saveJsonStorage(EXTERNAL_PENDING_ORDERS_KEY, next);
    set({ externalPendingOrders: next });
    get().recomputeAnalysis();
  },

  recordOrderJournalDecision: (id, decision) => {
    const s = get();
    const next = ensureArray(s.orderRecommendationJournal).map((e) =>
      e.id === id ? { ...e, userDecision: decision } : e
    );
    saveJsonStorage(ORDER_JOURNAL_KEY, next);
    set({ orderRecommendationJournal: next });
  },

  recordOrderJournalOutcome: (id, outcome, realizedPnlUsd = null, outcomeNotes = null) => {
    const s = get();
    const next = ensureArray(s.orderRecommendationJournal).map((e) =>
      e.id === id
        ? {
            ...e,
            outcome,
            realizedPnlUsd: realizedPnlUsd !== undefined ? realizedPnlUsd : e.realizedPnlUsd,
            outcomeNotes: outcomeNotes !== undefined ? outcomeNotes : e.outcomeNotes,
          }
        : e
    );
    saveJsonStorage(ORDER_JOURNAL_KEY, next);
    set({ orderRecommendationJournal: next });
  },

  sendOrderPlanToRiskDesk: (plan) => {
    const s = get();
    const baseScenario =
      plan.direction === 'BUY'
        ? s.xauAnalysisReport?.intelligence?.tradeSetup?.bullishScenario
        : s.xauAnalysisReport?.intelligence?.tradeSetup?.bearishScenario;
    if (!baseScenario) {
      s.pushToast({
        title: 'Analysis Snapshot Required',
        message: 'Wait for XAU/USD market analysis to load before sending a plan to Risk Desk.',
        variant: 'warning',
      });
      return false;
    }
    const scenario: DirectionalSetupScenario = {
      ...baseScenario,
      direction: plan.direction,
      keyZonePrice: plan.entryPrice,
      keyZoneLabel: `${plan.orderTypeLabel} (${plan.setupClassificationLabel})`,
      entryZoneMin: plan.entryZoneMin,
      entryZoneMax: plan.entryZoneMax,
      entryReferencePrice: plan.entryPrice,
      stopLoss: plan.stopLoss,
      tp1: plan.tp1,
      tp2: plan.tp2,
      tp3: plan.tp3,
      riskDistancePrice: Math.abs(plan.entryPrice - plan.stopLoss),
      rewardTp1DistancePrice: Math.abs(plan.tp1 - plan.entryPrice),
      rewardTp2DistancePrice: Math.abs(plan.tp2 - plan.entryPrice),
      riskRewardTp1: plan.rrTp1,
      riskRewardTp2: plan.rrTp2,
      riskRewardTp3: plan.rrTp3,
      invalidationLevel: plan.invalidationLevel,
      invalidationReason: plan.invalidationCondition,
      confirmationRequired: plan.confirmationRequired,
      obstructingZoneWarning: plan.blockingReasons[0] ?? null,
      geometryValid: plan.isTechnicallyValid,
      geometryErrors: [...plan.blockingReasons],
    };
    return get().sendSetupToRiskDesk(
      scenario,
      `${plan.orderTypeLabel} · ${plan.setupClassificationLabel}`,
      plan.setupClassification === 'CONFIRMED_SETUP'
        ? 'READY'
        : plan.setupClassification === 'INVALIDATED_SETUP'
          ? 'INVALIDATED'
          : 'DEVELOPING'
    );
  },

  aiCommentaryCache: {},
  aiCommentaryLoading: false,
  aiCommentaryError: null,
  mtfLoadingMissing: false,
  mtfLoadError: null,

  trades: createSeedTrades(),
  alerts: createSeedAlerts(),
  riskSettings: DEFAULT_RISK_SETTINGS,

  autoSrMonitorEnabled: initialGeneralPrefs.autoSrMonitorEnabled,
  entryZoneServiceEnabled: initialGeneralPrefs.entryZoneServiceEnabled,
  activeEntryZoneBanner: null,
  isBannerDismissed: false,
  entryZoneWarningHistory: [],
  monitoredSurveillanceSetups: sanitizeSurveillanceSetupsArray(
    loadJsonStorage<unknown>(SURVEILLANCE_SETUPS_KEY, [])
  ),

  brokerSpecsBySymbol: buildInitialBrokerSpecs(),
  pendingRiskDeskTransfer: null,

  immutableAlertSnapshots: sanitizeAlertSnapshotsArray(
    loadJsonStorage<unknown>(IMMUTABLE_ALERT_SNAPSHOTS_KEY, [])
  ),
  accuracyWindowHours: initialAccuracyWindow.hours,
  accuracyWindowBars: initialAccuracyWindow.bars,

  notificationDiagnostics: inspectNotificationEnvironment(),

  news: [],
  newsLoading: false,
  newsLoadState: 'LOADING',
  newsError: null,
  sentimentState: { status: 'idle' },

  createAlertModal: { open: false, prefill: null },
  placeTradeModal: { open: false, prefill: null },
  csvExportOpen: false,
  floatingCalcOpen: false,
  toasts: [],

  initWorkspace: () => {
    if (import.meta.env.DEV) {
      void get().fetchDevHmrStatus();
    }

    const storageOk = isLocalStorageAvailable();
    const cachedTrades = sanitizeTradesArray(
      loadLocalCache<unknown>(LOCAL_WORKSPACE_UID, 'trades', null),
      createSeedTrades()
    );
    const cachedAlerts = sanitizeAlertsArray(
      loadLocalCache<unknown>(LOCAL_WORKSPACE_UID, 'alerts', null),
      createSeedAlerts()
    );
    const cachedRisk = sanitizeRiskSettings(
      loadLocalCache<unknown>(LOCAL_WORKSPACE_UID, 'riskSettings', null),
      DEFAULT_RISK_SETTINGS
    );
    const labBoot = loadStrategyLabStorage();
    const syncedDeployment = normalizeDeploymentState({
      strategies: labBoot.strategies,
      activeDeployment: labBoot.activeDeployment ?? null,
      deploymentHistory: labBoot.deploymentHistory ?? null,
    }).activeDeployment;

    if (storageOk) {
      saveLocalCache(LOCAL_WORKSPACE_UID, 'trades', cachedTrades);
      saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', cachedAlerts);
      saveLocalCache(LOCAL_WORKSPACE_UID, 'riskSettings', cachedRisk);
    }

    set({
      workspaceReady: true,
      localStorageStatus: storageOk ? 'LOCAL_STORAGE_ACTIVE' : 'MEMORY_ONLY',
      localLastSavedUtc: storageOk ? nowUtcHms() : null,
      trades: cachedTrades,
      alerts: cachedAlerts,
      riskSettings: cachedRisk,
      activeStrategyDeployment: syncedDeployment,
    });

    // Kick off market data sync, RSS wire, and Web Worker analysis immediately
    get().recomputeAnalysis();
    void get().fetchNewsRss();
    get().startBackgroundPolling();

    return () => {
      cancelPendingSentimentFetch();
      get().stopBackgroundPolling();
    };
  },

  resetLocalWorkspace: () => {
    const freshTrades = createSeedTrades();
    const freshAlerts = createSeedAlerts();
    const freshRisk = { ...DEFAULT_RISK_SETTINGS };
    const storageOk = isLocalStorageAvailable();

    if (storageOk) {
      saveLocalCache(LOCAL_WORKSPACE_UID, 'trades', freshTrades);
      saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', freshAlerts);
      saveLocalCache(LOCAL_WORKSPACE_UID, 'riskSettings', freshRisk);
      saveJsonStorage(SURVEILLANCE_SETUPS_KEY, []);
      saveJsonStorage(IMMUTABLE_ALERT_SNAPSHOTS_KEY, []);
    }

    set({
      trades: freshTrades,
      alerts: freshAlerts,
      riskSettings: freshRisk,
      monitoredSurveillanceSetups: [],
      immutableAlertSnapshots: [],
      entryZoneWarningHistory: [],
      activeEntryZoneBanner: null,
      localLastSavedUtc: storageOk ? nowUtcHms() : null,
    });

    get().pushToast({
      title: 'Local Workspace Reset',
      message: 'Restored default paper trades, alerts, and Risk Desk settings in local browser storage.',
      variant: 'info',
    });
  },

  setActiveScreen: (screen) => set({ activeScreen: screen }),

  setSelectedSymbol: (symbol) => {
    set({ selectedSymbol: symbol });
    saveGeneralPreferencesPatch({ selectedSymbol: symbol });
    const tf = get().selectedTimeframe;
    void get().fetchMarketSeries(symbol, tf, false);
    get().recomputeAnalysis();
  },

  setSelectedTimeframe: (tf) => {
    set({ selectedTimeframe: tf });
    saveGeneralPreferencesPatch({ selectedTimeframe: tf });
    const symbol = get().selectedSymbol;
    void get().fetchMarketSeries(symbol, tf, false);
    get().recomputeAnalysis();
  },

  toggleSidebar: () =>
    set((s) => {
      const next = !s.sidebarCollapsed;
      saveGeneralPreferencesPatch({ sidebarCollapsed: next });
      return { sidebarCollapsed: next };
    }),
  setAtrPeriod: (period) => {
    saveGeneralPreferencesPatch({ atrPeriod: period });
    set({ atrPeriod: period });
  },
  setAtrDirection: (dir) => {
    saveGeneralPreferencesPatch({ atrDirection: dir });
    set({ atrDirection: dir });
  },
  setSelectedAtrMultiplier: (mult) => {
    saveGeneralPreferencesPatch({ selectedAtrMultiplier: mult });
    set({ selectedAtrMultiplier: mult });
  },
  updateChartPreferences: (patch) => {
    set((s) => {
      const nextChartPreferences: ChartPreferences = {
        ...s.chartPreferences,
        ...patch,
      };
      saveGeneralPreferencesPatch({ chartPreferences: nextChartPreferences });
      return { chartPreferences: nextChartPreferences };
    });
  },

  fetchInstrumentAvailability: async () => {
    try {
      // Read-only registry snapshot (0 upstream Twelve Data credits)
      const res = await fetch('/api/twelvedata/instruments');
      if (!res.ok) return;
      const payload = (await res.json()) as { instruments?: VerifiedInstrumentRecord[] };
      if (!Array.isArray(payload.instruments)) return;

      const bySymbol: Record<string, VerifiedInstrumentRecord> = {};
      for (const rec of payload.instruments) {
        if (rec && typeof rec.symbol === 'string') {
          bySymbol[rec.symbol.toUpperCase()] = rec;
        }
      }

      set((s) => {
        const mergedAvailability = { ...s.instrumentAvailability, ...bySymbol };
        const updatedInstruments = s.instruments.map((inst) => {
          const rec = mergedAvailability[inst.symbol.toUpperCase()];
          // Never overwrite an instrument that already has verified candle series in seriesCache
          const hasCachedSeries = Object.values(s.seriesCache).some(
            (entry) =>
              entry &&
              entry.symbol.trim().toUpperCase() === inst.symbol.trim().toUpperCase() &&
              entry.candles.length > 0
          );
          if (hasCachedSeries) {
            return syncInstrumentFromSeriesCache(inst, s.seriesCache, {
              activeTimeframe: s.selectedTimeframe,
              connectionState: s.connectionState,
              verifiedSpotRecord: rec ?? null,
            });
          }
          if (
            rec &&
            rec.status === 'AVAILABLE' &&
            typeof rec.price === 'number' &&
            Number.isFinite(rec.price) &&
            rec.price > 0
          ) {
            const fetchedUtc = rec.checkedAtUtc ? rec.checkedAtUtc.slice(11, 19) : inst.lastUpdatedUtc;
            return {
              ...inst,
              currentPrice: rec.price,
              previousClose: null,
              change24h: 0,
              changePercent24h: 0,
              high24h: rec.price,
              low24h: rec.price,
              lastUpdatedUtc: fetchedUtc,
              dataProvider: 'Twelve Data' as const,
              isSeedPlaceholder: false,
              hasVerified24hRange: false,
              hasVerifiedDailyChange: false,
              lastFetchedEpochMs: rec.fetchedAtEpochMs ?? Date.now(),
              lastDataStatus: 'CACHED' as const,
            };
          }
          return inst;
        });
        return {
          instrumentAvailability: mergedAvailability,
          instruments: updatedInstruments,
        };
      });
    } catch {
      // Keep last known availability snapshot
    }
  },

  fetchProviderStatus: async () => {
    try {
      const res = await fetch('/api/market-data/status');
      if (!res.ok) return;
      const snapshot = (await res.json()) as DualProviderStatusSnapshot;
      if (snapshot && snapshot.metalflow && snapshot.twelveData) {
        set({ providerStatus: snapshot });
      }
    } catch {
      // Keep last known provider status
    }
  },

  fetchDevHmrStatus: async () => {
    if (!import.meta.env.DEV) {
      set({
        devHmrStatus: 'PRODUCTION_BUILD',
        devHmrDetail: 'Production static bundle active.',
      });
      return;
    }
    try {
      const res = await fetch('/api/dev/hmr-status');
      if (!res.ok) {
        set({
          devHmrStatus: 'DEVELOPMENT_HMR_DISCONNECTED',
          devHmrDetail: 'Development HMR status endpoint unavailable; manual refresh supported.',
        });
        return;
      }
      const data = (await res.json()) as {
        status?: 'DEVELOPMENT_HMR_CONNECTED' | 'DEVELOPMENT_HMR_DISCONNECTED' | 'PRODUCTION_BUILD';
        reason?: string;
      };
      set({
        devHmrStatus: data.status ?? 'DEVELOPMENT_HMR_DISCONNECTED',
        devHmrDetail: data.reason ?? null,
      });
    } catch {
      set({
        devHmrStatus: 'DEVELOPMENT_HMR_DISCONNECTED',
        devHmrDetail: 'Development HMR inactive; market data REST feeds remain unaffected.',
      });
    }
  },

  fetchMarketSeries: async (symbol, timeframe, force = false) => {
    const tfSpec = TIMEFRAME_SPECS[timeframe];
    const interval = tfSpec.apiInterval;
    const cacheKey = `${symbol}_${interval}`;
    const existing = get().seriesCache[cacheKey];

    // Respect per-timeframe client cache TTL to minimize API spend
    const clientTtlMs =
      timeframe === 'M1'
        ? 30_000
        : timeframe === 'M5'
          ? 55_000
          : timeframe === 'M15'
            ? 110_000
            : timeframe === 'M30'
              ? 165_000
              : timeframe === 'H1'
                ? 220_000
                : timeframe === 'W1'
                  ? 300_000
                  : 240_000;

    if (!force && existing && existing.candles.length > 0 && Date.now() - existing.fetchedAtMillis < clientTtlMs) {
      const latest = existing.candles[existing.candles.length - 1];
      set((s) => {
        const nextConn =
          symbol === s.selectedSymbol && s.selectedTimeframe === timeframe
            ? {
                ...s.connectionState,
                status: 'CACHED' as const,
                provider: existing.provider ?? tfSpec.primaryProvider,
                fallbackUsed: existing.fallbackUsed ?? false,
                fallbackReason: existing.fallbackReason ?? null,
                primarySymbol: symbol,
                activeInterval: interval,
                lastUpdatedUtc: existing.fetchedAtUtc,
                lastUpdatedEpochMillis: existing.fetchedAtMillis,
                latestCandleDatetimeUtc: latest?.datetimeUtc ?? s.connectionState.latestCandleDatetimeUtc,
                loadedCandlesCount: existing.candles.length,
                latestOpen: latest?.open ?? s.connectionState.latestOpen,
                latestHigh: latest?.high ?? s.connectionState.latestHigh,
                latestLow: latest?.low ?? s.connectionState.latestLow,
                latestClose: latest?.close ?? s.connectionState.latestClose,
                dataGranularity: existing.dataGranularity ?? s.connectionState.dataGranularity,
                incompleteCandlePresent: existing.incompleteCandlePresent ?? false,
                isRefreshing: false,
                errorMessage: null,
              }
            : s.connectionState;

        const updatedInstruments = s.instruments.map((inst) =>
          inst.symbol === symbol
            ? syncInstrumentFromSeriesCache(inst, s.seriesCache, {
                activeTimeframe: timeframe,
                preferredProvider: existing.provider ?? tfSpec.primaryProvider,
                connectionState: nextConn,
              })
            : inst
        );

        return {
          instruments: updatedInstruments,
          connectionState: nextConn,
        };
      });
      if (symbol === get().selectedSymbol) {
        get().recomputeAnalysis();
      }
      return;
    }

    if (inFlightRequests.has(cacheKey)) {
      return inFlightRequests.get(cacheKey);
    }

    const run = (async () => {
      if (symbol === get().selectedSymbol) {
        set((s) => ({
          connectionState: {
            ...s.connectionState,
            primarySymbol: symbol,
            activeInterval: interval,
            isRefreshing: true,
            status: s.connectionState.loadedCandlesCount > 0 ? s.connectionState.status : 'CONNECTING',
          },
        }));
      }

      try {
        const res = await fetch(
          `/api/market-data?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}${force ? '&force=1' : ''}`
        );
        const data = (await res.json()) as {
          status: MarketConnectionState['status'];
          fromCache?: boolean;
          provider?: MarketProviderName;
          fallbackUsed?: boolean;
          fallbackReason?: string | null;
          candles?: CandleStick[];
          spotQuote?: {
            price: number;
            open24h: number | null;
            high24h: number | null;
            low24h: number | null;
            change24h: number | null;
            change24hPercent: number | null;
            timestamp: string;
            delaySeconds: number | null;
            plan: string | null;
          };
          referenceSpotQuote?: {
            price: number;
            open24h: number | null;
            high24h: number | null;
            low24h: number | null;
            change24h: number | null;
            change24hPercent: number | null;
            timestamp: string;
            delaySeconds: number | null;
            plan: string | null;
            provider?: MarketProviderName;
          } | null;
          meta?: {
            currencyBase: string;
            currencyQuote: string;
            instrumentType: string;
            planTier?: string | null;
            delaySeconds?: number | null;
            dataGranularity?: 'INTRADAY_OHLC' | 'DAILY_OHLC' | 'DAILY_CLOSE_ONLY' | 'SPOT_ONLY' | null;
            missingWeekdaysCount?: number;
            missingCandlesCount?: number;
            incompleteCandlePresent?: boolean;
            hasReliableVolume?: boolean;
            bidAskAvailable?: boolean;
          };
          apiUsage?: ApiUsageMetrics | null;
          providers?: DualProviderStatusSnapshot | null;
          fetchedAtUtc?: string;
          fetchedAtEpochMillis?: number;
          errorMessage?: string | null;
          diagnosticErrorCategory?: string | null;
        };

        const resolvedProvider: MarketProviderName = data.provider ?? tfSpec.primaryProvider;
        const spotRef = data.spotQuote ?? data.referenceSpotQuote ?? null;

        const rawCandles = Array.isArray(data.candles) ? data.candles : [];
        const validated = validateIncomingCandles(rawCandles);
        const hadCorruptedPayload = rawCandles.length > 0 && validated.candles.length === 0;

        if (
          (data.status === 'LIVE' || data.status === 'CACHED' || data.status === 'RATE_LIMITED') &&
          validated.candles.length > 0
        ) {
          const candles = validated.candles;

          set((s) => {
            const existingSeries = s.seriesCache[cacheKey];
            const canMergeExisting =
              Boolean(existingSeries) &&
              existingSeries.provider === resolvedProvider &&
              existingSeries.candles.length > 0;
            const mergedCandles = canMergeExisting
              ? mergeSameProviderCandles(existingSeries.candles, candles, 15_000)
              : candles;
            const retainedDeepHistory =
              canMergeExisting && mergedCandles.length > candles.length;

            const latest = mergedCandles[mergedCandles.length - 1];
            const prev = mergedCandles[mergedCandles.length - 2] ?? latest;
            const prevClose = latest.previousClose ?? prev.close;
            const incomingMissing =
              data.meta?.missingCandlesCount ?? data.meta?.missingWeekdaysCount ?? 0;
            const fetchedAtMillis = data.fetchedAtEpochMillis ?? Date.now();
            const fetchedAtUtc = data.fetchedAtUtc ?? new Date().toISOString().slice(11, 19);

            const cachedEntry: CachedSeries = {
              symbol,
              interval,
              provider: resolvedProvider,
              fallbackUsed: Boolean(data.fallbackUsed),
              fallbackReason: data.fallbackReason ?? null,
              candles: mergedCandles,
              fetchedAtMillis,
              fetchedAtUtc,
              currencyBase: data.meta?.currencyBase ?? symbol.split('/')[0],
              currencyQuote: data.meta?.currencyQuote ?? 'US Dollar',
              instrumentType: data.meta?.instrumentType ?? 'Precious Metal',
              dataGranularity: data.meta?.dataGranularity ?? null,
              planTier: data.meta?.planTier ?? null,
              delaySeconds: data.meta?.delaySeconds ?? spotRef?.delaySeconds ?? null,
              missingWeekdaysCount: retainedDeepHistory
                ? Math.max(existingSeries?.missingWeekdaysCount ?? 0, incomingMissing)
                : incomingMissing,
              missingGapSamples: retainedDeepHistory
                ? existingSeries?.missingGapSamples
                : undefined,
              pagesFetched: retainedDeepHistory ? existingSeries?.pagesFetched : undefined,
              incompleteCandlePresent: Boolean(data.meta?.incompleteCandlePresent),
              hasReliableVolume: Boolean(data.meta?.hasReliableVolume),
              bidAskAvailable: Boolean(data.meta?.bidAskAvailable),
              fromCache: Boolean(data.fromCache) || data.status === 'CACHED',
              isHistoricalCache: false,
            };

            const nextSeriesCache = { ...s.seriesCache, [cacheKey]: cachedEntry };
            savePersistedSeriesCache(nextSeriesCache);

            const updatedInstruments = s.instruments.map((inst) =>
              inst.symbol === symbol
                ? syncInstrumentFromSeriesCache(inst, nextSeriesCache, {
                    activeTimeframe: timeframe,
                    preferredProvider: resolvedProvider,
                    connectionState: {
                      ...s.connectionState,
                      status: data.status,
                      provider: resolvedProvider,
                      primarySymbol: symbol,
                    },
                  })
                : inst
            );

            // Dynamically refresh S&R for the active symbol using real retrieved candles
            let nextPredefinedSR = s.predefinedSR;
            const targetInst = updatedInstruments.find((i) => i.symbol === symbol);
            if (targetInst && mergedCandles.length >= 10) {
              const detected = detectSupportResistance(mergedCandles, targetInst).slice(0, 4);
              if (detected.length > 0) {
                nextPredefinedSR = { ...s.predefinedSR, [symbol]: detected };
              }
            }

            const nextAvailability: Record<string, VerifiedInstrumentRecord> = {
              ...s.instrumentAvailability,
              [symbol.toUpperCase()]: {
                symbol: symbol.toUpperCase(),
                status: 'AVAILABLE',
                httpStatus: 200,
                price: latest.close,
                providerMessage: null,
                checkedAtUtc: new Date(cachedEntry.fetchedAtMillis).toISOString(),
                fetchedAtEpochMs: cachedEntry.fetchedAtMillis,
              },
            };

            const isActiveSelection =
              symbol === s.selectedSymbol && TIMEFRAME_SPECS[s.selectedTimeframe].apiInterval === interval;

            const nextConn: MarketConnectionState =
              isActiveSelection || (symbol === s.selectedSymbol && s.connectionState.loadedCandlesCount === 0)
                ? {
                    status: data.status,
                    provider: resolvedProvider,
                    fallbackUsed: Boolean(data.fallbackUsed),
                    fallbackReason: data.fallbackReason ?? null,
                    primarySymbol: symbol,
                    activeInterval: interval,
                    lastUpdatedUtc: cachedEntry.fetchedAtUtc,
                    lastUpdatedEpochMillis: cachedEntry.fetchedAtMillis,
                    latestCandleDatetimeUtc: latest.datetimeUtc ?? null,
                    loadedCandlesCount: mergedCandles.length,
                    latestOpen: latest.open,
                    latestHigh: latest.high,
                    latestLow: latest.low,
                    latestClose: latest.close,
                    previousClose: prevClose,
                    currencyBase: cachedEntry.currencyBase,
                    currencyQuote: cachedEntry.currencyQuote,
                    instrumentType: cachedEntry.instrumentType,
                    dataGranularity: data.meta?.dataGranularity ?? null,
                    planTier: data.meta?.planTier ?? null,
                    delaySeconds: data.meta?.delaySeconds ?? spotRef?.delaySeconds ?? null,
                    missingWeekdaysCount:
                      data.meta?.missingCandlesCount ?? data.meta?.missingWeekdaysCount ?? 0,
                    incompleteCandlePresent: Boolean(data.meta?.incompleteCandlePresent),
                    hasReliableVolume: Boolean(data.meta?.hasReliableVolume),
                    bidAskAvailable: Boolean(data.meta?.bidAskAvailable),
                    apiUsage:
                      data.apiUsage ??
                      (resolvedProvider === 'MetalflowAPI'
                        ? (data.providers?.metalflow.apiUsage ?? s.connectionState.apiUsage)
                        : null),
                    errorMessage: data.errorMessage ?? null,
                    isRefreshing: false,
                  }
                : { ...s.connectionState, isRefreshing: false };

            return {
              seriesCache: nextSeriesCache,
              instruments: updatedInstruments,
              instrumentAvailability: nextAvailability,
              predefinedSR: nextPredefinedSR,
              connectionState: nextConn,
              providerStatus: data.providers ?? s.providerStatus,
              candleRevision: Date.now(),
            };
          });

          get().recomputeAnalysis();
          await get().evaluateAllSurveillance(symbol);
        } else {
          // Never fabricate or substitute missing intraday candles; still preserve independent MetalflowAPI gold spot!
          const fetchedUtc = data.fetchedAtUtc ?? new Date().toISOString().slice(11, 19);
          set((s) => {
            const updatedInstruments = spotRef
              ? s.instruments.map((inst) => {
                  if (inst.symbol !== symbol) return inst;
                  const spotHigh =
                    typeof spotRef.high24h === 'number' && Number.isFinite(spotRef.high24h)
                      ? spotRef.high24h
                      : null;
                  const spotLow =
                    typeof spotRef.low24h === 'number' && Number.isFinite(spotRef.low24h)
                      ? spotRef.low24h
                      : null;
                  const spotRangeValid =
                    spotHigh !== null &&
                    spotLow !== null &&
                    spotLow > 0 &&
                    spotHigh >= spotLow &&
                    spotRef.price >= spotLow - 1e-9 &&
                    spotRef.price <= spotHigh + 1e-9;
                  const spotDailyValid =
                    typeof spotRef.open24h === 'number' &&
                    spotRef.open24h > 0 &&
                    typeof spotRef.change24h === 'number' &&
                    typeof spotRef.change24hPercent === 'number';
                  const spotProvider: MarketProviderName =
                    'provider' in spotRef &&
                    (spotRef.provider === 'MetalflowAPI' || spotRef.provider === 'Twelve Data')
                      ? spotRef.provider
                      : resolvedProvider;
                  return {
                    ...inst,
                    currentPrice: spotRef.price,
                    previousClose: spotDailyValid ? spotRef.open24h : null,
                    change24h: spotDailyValid ? (spotRef.change24h as number) : 0,
                    changePercent24h: spotDailyValid ? (spotRef.change24hPercent as number) : 0,
                    high24h: spotRangeValid ? (spotHigh as number) : spotRef.price,
                    low24h: spotRangeValid ? (spotLow as number) : spotRef.price,
                    lastUpdatedUtc: fetchedUtc,
                    dataProvider: spotProvider,
                    isSeedPlaceholder: false,
                    hasVerified24hRange: spotRangeValid,
                    hasVerifiedDailyChange: spotDailyValid,
                    lastFetchedEpochMs: data.fetchedAtEpochMillis ?? Date.now(),
                    lastDataStatus: 'CACHED' as const,
                  };
                })
              : s.instruments;

            const isActiveSelection =
              symbol === s.selectedSymbol && TIMEFRAME_SPECS[s.selectedTimeframe].apiInterval === interval;

            const nextConn: MarketConnectionState = isActiveSelection
              ? {
                  ...s.connectionState,
                  primarySymbol: symbol,
                  status: data.status || 'ERROR',
                  provider: resolvedProvider,
                  fallbackUsed: Boolean(data.fallbackUsed),
                  fallbackReason: data.fallbackReason ?? null,
                  activeInterval: interval,
                  lastUpdatedUtc: fetchedUtc,
                  lastUpdatedEpochMillis: data.fetchedAtEpochMillis ?? Date.now(),
                  latestClose: spotRef?.price ?? s.connectionState.latestClose,
                  planTier: data.meta?.planTier ?? s.connectionState.planTier,
                  delaySeconds: data.meta?.delaySeconds ?? s.connectionState.delaySeconds,
                  apiUsage:
                    data.apiUsage ??
                    (resolvedProvider === 'MetalflowAPI'
                      ? (data.providers?.metalflow.apiUsage ?? s.connectionState.apiUsage)
                      : null),
                  errorMessage: hadCorruptedPayload
                    ? `FRONTEND_DISPLAY_ERROR: Received ${rawCandles.length} candles for ${symbol} (${interval}), but none passed OHLC/timestamp integrity validation.`
                    : data.errorMessage
                      ? data.diagnosticErrorCategory && !data.errorMessage.includes(data.diagnosticErrorCategory)
                        ? `[${data.diagnosticErrorCategory}] ${data.errorMessage}`
                        : data.errorMessage
                      : `${resolvedProvider} data unavailable for ${symbol} (${interval}).`,
                  isRefreshing: false,
                }
              : { ...s.connectionState, isRefreshing: false };

            const nextAvailability =
              data.status === 'LIMITED_ACCESS' || data.status === 'UNSUPPORTED_SYMBOL'
                ? {
                    ...s.instrumentAvailability,
                    [symbol.toUpperCase()]: {
                      symbol: symbol.toUpperCase(),
                      status:
                        data.status === 'LIMITED_ACCESS'
                          ? ('FORBIDDEN_PLAN_RESTRICTION' as const)
                          : ('SYMBOL_ERROR' as const),
                      httpStatus: data.status === 'LIMITED_ACCESS' ? 403 : 404,
                      price: null,
                      providerMessage:
                        data.errorMessage ?? `${symbol} is unavailable on current Twelve Data plan.`,
                      checkedAtUtc: new Date().toISOString(),
                      fetchedAtEpochMs: Date.now(),
                    },
                  }
                : s.instrumentAvailability;

            return {
              instruments: updatedInstruments,
              instrumentAvailability: nextAvailability,
              connectionState: nextConn,
              providerStatus: data.providers ?? s.providerStatus,
            };
          });
          get().recomputeAnalysis();
        }
      } catch (err) {
        if (symbol === get().selectedSymbol) {
          set((s) => {
            const existingCached = s.seriesCache[cacheKey];
            const nextSeriesCache =
              existingCached && existingCached.candles.length > 0
                ? {
                    ...s.seriesCache,
                    [cacheKey]: { ...existingCached, isHistoricalCache: true, fromCache: true },
                  }
                : s.seriesCache;
            return {
              seriesCache: nextSeriesCache,
              connectionState: {
                ...s.connectionState,
                status: 'ERROR',
                errorMessage: err instanceof Error ? err.message : 'Network error reaching market data proxy.',
                isRefreshing: false,
              },
            };
          });
          get().recomputeAnalysis();
        }
      } finally {
        inFlightRequests.delete(cacheKey);
      }
    })();

    inFlightRequests.set(cacheKey, run);
    return run;
  },

  fetchRestPriceSnapshot: async (symbol, priority = 'WATCHLIST') => {
    try {
      const res = await fetch(
        `/api/twelvedata/price?symbol=${encodeURIComponent(symbol)}&priority=${priority}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok: boolean;
        symbol: string;
        price: number | null;
        fetchedAtUtc?: string;
      };
      if (data.ok && typeof data.price === 'number' && Number.isFinite(data.price) && data.price > 0) {
        const fetchedUtc = data.fetchedAtUtc ? data.fetchedAtUtc.slice(11, 19) : new Date().toISOString().slice(11, 19);
        const fetchedEpochMs = data.fetchedAtUtc ? Date.parse(data.fetchedAtUtc) || Date.now() : Date.now();
        set((s) => ({
          instruments: s.instruments.map((inst) => {
            if (inst.symbol !== symbol) return inst;
            const nextPrice = data.price as number;
            // Only compute daily % change against a verified same-provider D1 close (never static seed previousClose!)
            const hasVerifiedSameProviderD1 =
              Boolean(inst.hasVerifiedDailyChange) &&
              inst.dataProvider === 'Twelve Data' &&
              typeof inst.previousClose === 'number' &&
              inst.previousClose > 0;
            const prev = hasVerifiedSameProviderD1 ? (inst.previousClose as number) : null;
            return {
              ...inst,
              currentPrice: nextPrice,
              change24h: prev !== null ? nextPrice - prev : 0,
              changePercent24h: prev !== null ? ((nextPrice - prev) / prev) * 100 : 0,
              // Never preserve stale seed 24H range when updating from a price-only snapshot
              high24h: inst.hasVerified24hRange ? inst.high24h : nextPrice,
              low24h: inst.hasVerified24hRange ? inst.low24h : nextPrice,
              lastUpdatedUtc: fetchedUtc,
              dataProvider: 'Twelve Data' as const,
              isSeedPlaceholder: false,
              lastFetchedEpochMs: fetchedEpochMs,
              lastDataStatus: 'FRESH' as const,
            };
          }),
        }));
      }
    } catch {
      // Static REST snapshot failure does not fabricate ticks
    }
  },

  refreshPrimaryXau: async (force = true) => {
    const activeSym = get().selectedSymbol || 'XAU/USD';
    const activeTf = get().selectedTimeframe || 'H4';
    await get().fetchMarketSeries(activeSym, activeTf, force);
    await get().fetchProviderStatus();
  },

  startBackgroundPolling: () => {
    if (pollingTimer) return;
    const initial = get();
    const initialSym = initial.selectedSymbol || 'XAU/USD';
    const initialTf = initial.selectedTimeframe || 'H4';

    // Immediate primary chart bootstrap (H4 default) + provider/availability telemetry
    void initial.fetchMarketSeries(initialSym, initialTf, false);
    void initial.fetchProviderStatus();
    void initial.fetchInstrumentAvailability();

    // Rate-limit-safe MTF auto-hydration:
    // Twelve Data Basic limit is 8 credits/min. Fetch up to 4 additional Wave-1 TFs (<= 5 total)
    // skipping any fresh cache hit, then schedule M5 after 63s if Wave 1 made >= 4 REST fetches.
    if (!mtfBootstrapInProgress) {
      mtfBootstrapInProgress = true;
      void (async () => {
        try {
          const wave1Tfs: TimeframeCode[] = (['H4', 'H1', 'M30', 'M15', 'D1'] as TimeframeCode[]).filter(
            (tf) => tf !== initialTf
          );
          let networkCallsMade = 0;
          for (const tf of wave1Tfs) {
            const stateNow = get();
            const tdUsage = stateNow.providerStatus?.twelveData?.apiUsage;
            if (
              stateNow.providerStatus?.twelveData?.status === 'RATE_LIMIT_REACHED' ||
              (typeof tdUsage?.appCallsToday === 'number' &&
                typeof tdUsage?.appDailyLimit === 'number' &&
                tdUsage.appCallsToday >= tdUsage.appDailyLimit)
            ) {
              break;
            }
            const cacheKey = `${initialSym}_${TIMEFRAME_SPECS[tf].apiInterval}`;
            const cached = stateNow.seriesCache[cacheKey];
            const needsFetch =
              !cached ||
              cached.candles.length === 0 ||
              Boolean(cached.isHistoricalCache) ||
              Date.now() - cached.fetchedAtMillis >= 110_000;
            if (needsFetch) {
              networkCallsMade += 1;
            }
            await stateNow.fetchMarketSeries(initialSym, tf, false);
            await new Promise((r) => setTimeout(r, 180));
          }

          const postWaveState = get();
          const upstreamMinuteCalls =
            postWaveState.providerStatus?.twelveData?.apiUsage?.appCallsLastMinute ?? networkCallsMade;
          if (upstreamMinuteCalls >= 4 && networkCallsMade >= 4) {
            if (mtfWave2Timer) clearTimeout(mtfWave2Timer);
            mtfWave2Timer = setTimeout(() => {
              mtfWave2Timer = null;
              const s = get();
              void s.fetchMarketSeries(s.selectedSymbol || initialSym, 'M5', false);
            }, 63_000);
          } else {
            await postWaveState.fetchMarketSeries(initialSym, 'M5', false);
          }
        } finally {
          mtfBootstrapInProgress = false;
        }
      })();
    }

    // Controlled 120s refresh cadence respecting Basic 8 credits/min
    pollingTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      const s = get();
      const tdUsage = s.providerStatus?.twelveData?.apiUsage;
      if (
        s.providerStatus?.twelveData?.status === 'RATE_LIMIT_REACHED' ||
        (typeof tdUsage?.appCallsToday === 'number' &&
          typeof tdUsage?.appDailyLimit === 'number' &&
          tdUsage.appCallsToday >= tdUsage.appDailyLimit)
      ) {
        return;
      }
      const sym = s.selectedSymbol || 'XAU/USD';
      const activeTf = s.selectedTimeframe || 'H4';
      void s.fetchMarketSeries(sym, activeTf, false);
      if (activeTf !== 'H4') {
        void s.fetchMarketSeries(sym, 'H4', false);
      }
      void s.fetchProviderStatus();
      void s.fetchInstrumentAvailability();
    }, 120_000);
  },

  stopBackgroundPolling: () => {
    if (pollingTimer) {
      clearInterval(pollingTimer);
      pollingTimer = null;
    }
    if (mtfWave2Timer) {
      clearTimeout(mtfWave2Timer);
      mtfWave2Timer = null;
    }
  },

  recomputeAnalysis: () => {
    const s = get();
    const inst = s.instruments.find((i) => i.symbol === s.selectedSymbol) ?? s.instruments[0];

    const resolveActivePrimary = (
      cache: Record<string, CachedSeries>,
      sym: string,
      activeTf: TimeframeCode
    ): {
      primaryTimeframe: TimeframeCode;
      primaryCandles: CandleStick[];
      primarySourceProvider: MarketProviderName;
    } => {
      const spec = TIMEFRAME_SPECS[activeTf] ?? TIMEFRAME_SPECS.D1;
      const activeSeries = cache[`${sym}_${spec.apiInterval}`];
      return {
        primaryTimeframe: activeTf,
        primaryCandles: activeSeries?.candles ?? [],
        primarySourceProvider: activeSeries?.provider ?? spec.primaryProvider,
      };
    };

    const { primaryTimeframe, primaryCandles, primarySourceProvider } = resolveActivePrimary(
      s.seriesCache,
      inst.symbol,
      s.selectedTimeframe
    );

    const h4Candles = s.seriesCache[`${inst.symbol}_4h`]?.candles ?? [];
    const d1Candles = s.seriesCache[`${inst.symbol}_1day`]?.candles ?? [];
    const h1Candles = s.seriesCache[`${inst.symbol}_1h`]?.candles ?? [];
    const m30Candles = s.seriesCache[`${inst.symbol}_30min`]?.candles ?? [];
    const m15Candles = s.seriesCache[`${inst.symbol}_15min`]?.candles ?? [];
    const m5Candles = s.seriesCache[`${inst.symbol}_5min`]?.candles ?? [];
    const w1Candles = s.seriesCache[`${inst.symbol}_1week`]?.candles ?? [];
    const predefinedSR = s.predefinedSR[inst.symbol] ?? [];
    const symKey = inst.symbol.trim().toUpperCase();
    const symbolManualLevels = s.manualSRLevels[symKey] ?? s.manualSRLevels[inst.symbol] ?? [];
    const manualLevelsVersion = computeManualLevelsVersion(symbolManualLevels);
    const newsDataVersion = computeNewsDataVersion(s.news);

    const buildOhlcFp = (cache: Record<string, CachedSeries>, sym: string) => {
      const keys = ['1week', '1day', '4h', '1h', '30min', '15min', '5min', '1min'];
      return keys
        .map((iv) => {
          const arr = cache[`${sym}_${iv}`]?.candles;
          if (!arr || arr.length === 0) return `${iv}:0`;
          const last = arr[arr.length - 1];
          return `${iv}:${arr.length}:${last.timestamp}:${last.close}:${String(last.isComplete)}`;
        })
        .join('|');
    };

    const reqId = ++workerRequestCounter;
    const activeStratSig = buildActiveStrategySignature(s.activeStrategyDeployment);
    const context: AnalysisContextMeta = {
      requestId: reqId,
      symbol: inst.symbol,
      timeframe: s.selectedTimeframe,
      primaryProvider: primarySourceProvider,
      parameterVersion: ANALYTICAL_PARAMETER_VERSION,
      manualLevelsVersion,
      newsDataVersion,
      ohlcFingerprint: buildOhlcFp(s.seriesCache, inst.symbol),
      activeStrategySignature: activeStratSig,
    };
    latestDispatchedContext = context;

    const marketSnapshot = buildMarketSnapshot({
      symbol: inst.symbol,
      seriesCache: s.seriesCache,
      activeTimeframe: s.selectedTimeframe,
      preferredProvider: primarySourceProvider,
      connectionState: s.connectionState,
      verifiedSpotRecord: s.instrumentAvailability[symKey] ?? null,
    });

    const resolvedPreviewStrategy: StrategyVersion | null = s.orderGeneratorPreviewStrategyId
      ? loadStrategyLabStorage().strategies.find((st) => st.id === s.orderGeneratorPreviewStrategyId) ?? null
      : null;

    const payload: XauAnalysisInput = {
      instrument: inst,
      connectionState: s.connectionState,
      primaryCandles,
      h4Candles,
      h1Candles,
      m30Candles,
      m15Candles,
      m5Candles,
      d1Candles,
      w1Candles,
      primaryTimeframe,
      activeTimeframe: s.selectedTimeframe,
      primarySourceProvider,
      predefinedSR,
      manualSRLevels: symbolManualLevels,
      news: s.news,
      riskSettings: s.riskSettings,
      brokerSpec: s.brokerSpecsBySymbol[symKey] ?? s.brokerSpecsBySymbol[inst.symbol] ?? null,
      openTrades: s.trades.filter((t) => t.status === 'OPEN'),
      analysisContext: context,
      engineMode: s.intelligenceEngineMode,
      marketSnapshot,
      activeStrategy: s.activeStrategyDeployment,
      opportunityMode: s.opportunityDetectionMode,
      externalPendingOrders: s.externalPendingOrders,
      previewStrategy: resolvedPreviewStrategy,
    };

    const runMainThreadFallback = () => {
      try {
        const report = runXauTechnicalAnalysis(payload);
        set((prev) => ({
          xauAnalysisReport: report,
          scenarioLifecycleHistory: appendScenarioTransitions(
            prev.scenarioLifecycleHistory,
            prev.xauAnalysisReport,
            report
          ),
          orderRecommendationJournal: appendOrderRecommendationJournal(
            prev.orderRecommendationJournal,
            report
          ),
          aiCommentaryCache: buildSyncedNarrativeCache(report),
          aiCommentaryError: null,
          isAnalyzing: false,
        }));
      } catch {
        set({ isAnalyzing: false });
      }
    };

    const worker = getAnalysisWorker();
    if (worker) {
      set({ isAnalyzing: true });
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        if (!e.data || !e.data.context || e.data.requestId !== e.data.context.requestId) {
          return;
        }
        const latestState = get();
        const latestSymKey = latestState.selectedSymbol.trim().toUpperCase();
        const { primarySourceProvider: livePrimaryProvider } = resolveActivePrimary(
          latestState.seriesCache,
          latestState.selectedSymbol,
          latestState.selectedTimeframe
        );
        const liveManualLevels =
          latestState.manualSRLevels[latestSymKey] ??
          latestState.manualSRLevels[latestState.selectedSymbol] ??
          [];
        // Complete worker context validation (including ohlcFingerprint & activeStrategySignature)
        const expectedLiveContext: AnalysisContextMeta | null = latestDispatchedContext
          ? {
              requestId: latestDispatchedContext.requestId,
              symbol: latestState.selectedSymbol,
              timeframe: latestState.selectedTimeframe,
              primaryProvider: livePrimaryProvider,
              parameterVersion: ANALYTICAL_PARAMETER_VERSION,
              manualLevelsVersion: computeManualLevelsVersion(liveManualLevels),
              newsDataVersion: computeNewsDataVersion(latestState.news),
              ohlcFingerprint: buildOhlcFp(latestState.seriesCache, latestState.selectedSymbol),
              activeStrategySignature: buildActiveStrategySignature(
                latestState.activeStrategyDeployment
              ),
            }
          : null;

        if (isWorkerResponseContextValid(expectedLiveContext, e.data.context)) {
          set((prev) => ({
            xauAnalysisReport: e.data.report,
            scenarioLifecycleHistory: appendScenarioTransitions(
              prev.scenarioLifecycleHistory,
              prev.xauAnalysisReport,
              e.data.report
            ),
            orderRecommendationJournal: appendOrderRecommendationJournal(
              prev.orderRecommendationJournal,
              e.data.report
            ),
            aiCommentaryCache: buildSyncedNarrativeCache(e.data.report),
            aiCommentaryError: null,
            isAnalyzing: false,
          }));
        }
      };
      worker.onerror = () => {
        analysisWorker = null;
        runMainThreadFallback();
      };
      worker.onmessageerror = () => {
        analysisWorker = null;
        runMainThreadFallback();
      };
      try {
        const req: WorkerRequest = { requestId: reqId, context, payload };
        worker.postMessage(req);
      } catch {
        analysisWorker = null;
        runMainThreadFallback();
      }
    } else {
      runMainThreadFallback();
    }
  },

  setIntelligenceEngineMode: (mode) => {
    saveGeneralPreferencesPatch({ intelligenceEngineMode: mode });
    set({ intelligenceEngineMode: mode });
    get().recomputeAnalysis();
    get().pushToast({
      title:
        mode === 'LEGACY_ROLLBACK'
          ? 'Immediate Legacy Rollback Active'
          : mode === 'SHADOW'
            ? 'Shadow Mode Active'
            : 'Phase 3 Intelligence Promoted',
      message:
        mode === 'LEGACY_ROLLBACK'
          ? 'Primary outputs immediately reverted to legacy engine while retaining side-by-side shadow comparison.'
          : mode === 'SHADOW'
            ? 'Legacy engine remains primary while Phase 3 Modules 1–7 run in parallel shadow verification.'
            : 'Explicit promotion active: verified Phase 3 causal intelligence outputs now drive primary analysis.',
      variant: mode === 'INTELLIGENCE' ? 'success' : mode === 'SHADOW' ? 'info' : 'warning',
    });
  },

  rollbackToLegacyEngine: () => {
    get().setIntelligenceEngineMode('LEGACY_ROLLBACK');
  },

  generateAiMarketCommentary: async (forceRefresh = false) => {
    const s = get();
    const report = s.xauAnalysisReport;
    if (!report || !report.intelligence?.tradeSetup) {
      set({
        aiCommentaryError:
          'Analytical report is not ready yet. Load market candles before generating market narratives.',
      });
      return;
    }

    const versionKey = buildNarrativeInputVersionKey(report);
    const fingerprint = report.intelligence.tradeSetup.snapshotFingerprint;
    if (!forceRefresh && s.aiCommentaryCache[versionKey]) {
      set({ aiCommentaryError: null });
      return;
    }

    set({ aiCommentaryLoading: true, aiCommentaryError: null });
    try {
      const response = generateMarketNarrative(report, {
        forceRefresh,
      });
      const nextCache: Record<string, AiMarketCommentaryResponse> = {
        [versionKey]: response,
      };
      if (fingerprint && fingerprint !== versionKey) {
        nextCache[fingerprint] = response;
      }
      set({
        aiCommentaryCache: nextCache,
        aiCommentaryLoading: false,
        aiCommentaryError: null,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to generate rule-based market narrative.';
      set({
        aiCommentaryLoading: false,
        aiCommentaryError: msg,
      });
    }
  },

  loadMissingMtfTimeframes: async () => {
    const s = get();
    if (s.mtfLoadingMissing) return;
    const symbol = s.selectedSymbol || 'XAU/USD';
    const requiredSix: TimeframeCode[] = ['H4', 'H1', 'M30', 'M15', 'M5', 'D1'];
    const missingTfs = requiredSix.filter((tf) => {
      const key = `${symbol}_${TIMEFRAME_SPECS[tf].apiInterval}`;
      const cached = s.seriesCache[key];
      return !cached || cached.candles.length === 0 || Boolean(cached.isHistoricalCache);
    });

    if (missingTfs.length === 0) {
      s.pushToast({
        title: 'All 6 Timeframes Synced',
        message: `H4, H1, M30, M15, M5, and D1 candles are already loaded for ${symbol}.`,
        variant: 'info',
      });
      return;
    }

    set({ mtfLoadingMissing: true, mtfLoadError: null });
    try {
      for (const tf of missingTfs) {
        await get().fetchMarketSeries(symbol, tf, false);
        await new Promise((r) => setTimeout(r, 150));
      }
      get().recomputeAnalysis();
      set({ mtfLoadingMissing: false });
      get().pushToast({
        title: 'Multi-Timeframe Sync Complete',
        message: `Updated timeframes (${missingTfs.join(', ')}) for ${symbol}.`,
        variant: 'success',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load missing MTF series.';
      set({ mtfLoadingMissing: false, mtfLoadError: msg });
      get().pushToast({
        title: 'MTF Load Notice',
        message: msg,
        variant: 'warning',
      });
    }
  },

  addManualSRLevel: ({ symbol, price, type, label, note }) => {
    const cleanPrice = Number(price);
    if (!Number.isFinite(cleanPrice) || cleanPrice <= 0) return;
    const symKey = symbol.trim().toUpperCase();
    const nowUtc = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const id = `msr_${symKey.replace(/[^A-Z0-9]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nextLevel: ManualSRLevel = Object.freeze({
      id,
      symbol: symKey,
      price: cleanPrice,
      type,
      label:
        label && label.trim().length > 0
          ? label.trim().slice(0, 48)
          : type === 'RESISTANCE'
            ? 'Manual Resistance'
            : 'Manual Support',
      ...(note && note.trim().length > 0 ? { note: note.trim().slice(0, 140) } : {}),
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
    });

    set((state) => {
      const existing = state.manualSRLevels[symKey] ?? [];
      const updatedList = [...existing, nextLevel].sort((a, b) => b.price - a.price);
      const nextMap = { ...state.manualSRLevels, [symKey]: updatedList };
      saveManualSRStorage(nextMap);
      return { manualSRLevels: nextMap };
    });
    get().pushToast({
      title: 'Manual S&R Saved',
      message: `Saved manual ${type.toLowerCase()} level for ${symKey}.`,
      variant: 'success',
    });
    get().recomputeAnalysis();
  },

  updateManualSRLevel: (symbol, id, patch) => {
    const symKey = symbol.trim().toUpperCase();
    const nowUtc = new Date().toISOString().replace('T', ' ').slice(0, 19);
    set((state) => {
      const existing = state.manualSRLevels[symKey] ?? [];
      const updatedList = existing
        .map((lvl) => {
          if (lvl.id !== id) return lvl;
          const nextPrice =
            patch.price !== undefined && Number.isFinite(patch.price) && patch.price > 0
              ? patch.price
              : lvl.price;
          return Object.freeze({
            ...lvl,
            price: nextPrice,
            type: patch.type ?? lvl.type,
            label:
              patch.label !== undefined && patch.label.trim().length > 0
                ? patch.label.trim().slice(0, 48)
                : lvl.label,
            note:
              patch.note !== undefined
                ? patch.note.trim().slice(0, 140) || undefined
                : lvl.note,
            updatedAtUtc: nowUtc,
          });
        })
        .sort((a, b) => b.price - a.price);
      const nextMap = { ...state.manualSRLevels, [symKey]: updatedList };
      saveManualSRStorage(nextMap);
      return { manualSRLevels: nextMap };
    });
    get().recomputeAnalysis();
  },

  removeManualSRLevel: (symbol, id) => {
    const symKey = symbol.trim().toUpperCase();
    set((state) => {
      const existing = ensureArray(state.manualSRLevels[symKey]);
      const updatedList = existing.filter((lvl) => lvl.id !== id);
      const nextMap = { ...state.manualSRLevels, [symKey]: updatedList };
      saveManualSRStorage(nextMap);
      return { manualSRLevels: nextMap };
    });
    get().pushToast({
      title: 'Manual S&R Removed',
      message: `Removed manual level from ${symKey}.`,
      variant: 'info',
    });
    get().recomputeAnalysis();
  },

  placePaperTrade: async ({ symbol, type, lotSize, entryPrice, stopLoss, takeProfit }) => {
    const s = get();
    const inst = s.instruments.find((i) => i.symbol === symbol) ?? s.instruments[0];
    const liveEntry = entryPrice && entryPrice > 0 ? entryPrice : inst.currentPrice;
    const safeLot = Math.min(10000, Math.max(0.01, Number(lotSize)));
    const dep = s.activeStrategyDeployment;
    const newTrade: TradeRecord = {
      id: sanitizeDocId(`trade_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
      userId: LOCAL_WORKSPACE_UID,
      symbol: inst.symbol,
      type,
      entryPrice: liveEntry,
      stopLoss: Math.max(0, Number(stopLoss) || 0),
      takeProfit: Math.max(0, Number(takeProfit) || 0),
      lotSize: safeLot,
      openTime: Date.now(),
      status: 'OPEN',
      closePrice: null,
      closeTime: null,
      realizedPnl: 0,
      strategyId: dep.strategyId,
      strategyName: dep.strategyName,
      strategyVersion: dep.strategyVersion,
      deploymentId: dep.deploymentId,
    };

    const nextTrades = [newTrade, ...s.trades];
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'trades', nextTrades);
    set({
      trades: nextTrades,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });

    get().pushToast({
      title: `Paper Order Executed (${dep.strategyVersion})`,
      message: `${type} ${safeLot.toFixed(2)} Lots ${inst.symbol} @ ${formatRawPrice(liveEntry, inst.decimalPlaces)} · ${dep.strategyName}`,
      variant: 'success',
    });
  },

  closePaperTrade: async (tradeId) => {
    const s = get();
    const target = s.trades.find((t) => t.id === tradeId);
    if (!target || target.status === 'CLOSED') return;
    const inst = s.instruments.find((i) => i.symbol === target.symbol) ?? s.instruments[0];
    const markPrice = inst.currentPrice;
    const realizedPnl = calculateUnrealizedPnl(target, markPrice, inst.decimalPlaces);
    const closeTime = Date.now();

    const nextTrades = s.trades.map((t) =>
      t.id === tradeId
        ? {
            ...t,
            status: 'CLOSED' as const,
            closePrice: markPrice,
            closeTime,
            realizedPnl,
          }
        : t
    );

    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'trades', nextTrades);
    set({
      trades: nextTrades,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });

    get().pushToast({
      title: `Position Closed (${target.symbol})`,
      message: `Realized P&L: ${realizedPnl >= 0 ? '+' : '-'}$${Math.abs(realizedPnl).toFixed(2)} @ ${formatRawPrice(markPrice, inst.decimalPlaces)}`,
      variant: realizedPnl >= 0 ? 'success' : 'warning',
    });
  },

  deletePaperTrade: async (tradeId) => {
    const s = get();
    const nextTrades = ensureArray(s.trades).filter((t) => t.id !== tradeId);
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'trades', nextTrades);
    set({
      trades: nextTrades,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });
  },

  createAlert: async ({ symbol, condition, targetPrice, note }) => {
    const s = get();
    const newAlert: AlertRecord = {
      id: sanitizeDocId(`alert_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
      userId: LOCAL_WORKSPACE_UID,
      symbol,
      condition,
      targetPrice: Math.max(0.0001, Number(targetPrice)),
      note: note.trim().slice(0, 500),
      isActive: true,
      isTriggered: false,
      triggeredAt: null,
      createdAt: Date.now(),
    };
    const nextAlerts = [newAlert, ...s.alerts];
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);
    set({
      alerts: nextAlerts,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });

    get().pushToast({
      title: 'Surveillance Rule Armed',
      message: `${symbol} ${condition.replace(/_/g, ' ')} @ ${targetPrice}`,
      variant: 'info',
    });
  },

  toggleAlertActive: async (alertId) => {
    const s = get();
    const target = s.alerts.find((a) => a.id === alertId);
    if (!target) return;
    const nextActive = !target.isActive;
    const updatedAlert: AlertRecord = { ...target, isActive: nextActive };
    const nextAlerts = s.alerts.map((a) => (a.id === alertId ? updatedAlert : a));
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);
    set({
      alerts: nextAlerts,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });
  },

  deleteAlert: async (alertId) => {
    const s = get();
    const safeAlerts = ensureArray(s.alerts);
    const nextAlerts = safeAlerts.filter((a) => a.id !== alertId);
    const nextEntryHist = ensureArray(s.entryZoneWarningHistory).filter((w) => `entry_zone_${w.id}` !== alertId);
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);
    set({
      alerts: nextAlerts,
      entryZoneWarningHistory: nextEntryHist,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });
  },

  reArmAlert: async (alert) => {
    await get().createAlert({
      symbol: alert.symbol,
      condition: alert.condition,
      targetPrice: alert.targetPrice,
      note: alert.note || `Re-armed surveillance rule for ${alert.symbol}`,
    });
  },

  clearNotificationHistory: async () => {
    const s = get();
    const safeAlerts = ensureArray(s.alerts);
    const triggeredIds = safeAlerts.filter((a) => a.isTriggered).map((a) => a.id);
    const remaining = safeAlerts.filter((a) => !a.isTriggered);
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', remaining);
    set({
      alerts: remaining,
      entryZoneWarningHistory: [],
      activeEntryZoneBanner: null,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });
    get().pushToast({
      title: 'Notification History Cleared',
      message: `Removed ${triggeredIds.length} triggered alerts and cleared entry-zone log.`,
      variant: 'info',
    });
  },

  updateRiskSettings: async (patch) => {
    const s = get();
    const updated: RiskSettings = {
      ...s.riskSettings,
      ...patch,
      id: 'default_risk_settings',
      accountBalance: Math.min(1e9, Math.max(100, Number(patch.accountBalance ?? s.riskSettings.accountBalance) || 50000)),
      riskPercent: Math.min(100, Math.max(0.1, Number(patch.riskPercent ?? s.riskSettings.riskPercent) || 1.0)),
      leverage: Math.round(Math.min(2000, Math.max(1, Number(patch.leverage ?? s.riskSettings.leverage) || 100))),
      maxDailyDrawdownPercent: Math.min(
        100,
        Math.max(0.5, Number(patch.maxDailyDrawdownPercent ?? s.riskSettings.maxDailyDrawdownPercent) || 4.0)
      ),
    };
    if ('accountEquity' in patch) {
      if (
        patch.accountEquity === undefined ||
        patch.accountEquity === null ||
        !Number.isFinite(patch.accountEquity) ||
        patch.accountEquity <= 0
      ) {
        delete updated.accountEquity;
      } else {
        updated.accountEquity = Math.min(1e9, Math.max(50, patch.accountEquity));
      }
    } else if (
      typeof s.riskSettings.accountEquity === 'number' &&
      Number.isFinite(s.riskSettings.accountEquity) &&
      s.riskSettings.accountEquity > 0
    ) {
      updated.accountEquity = Math.min(1e9, Math.max(50, s.riskSettings.accountEquity));
    }
    const nextExtCount =
      patch.externalOpenPositionsCount !== undefined
        ? patch.externalOpenPositionsCount
        : s.riskSettings.externalOpenPositionsCount;
    if (typeof nextExtCount === 'number' && Number.isFinite(nextExtCount)) {
      updated.externalOpenPositionsCount = Math.max(0, Math.min(200, Math.floor(nextExtCount)));
    }
    const nextExtLots =
      patch.externalOpenTotalLots !== undefined
        ? patch.externalOpenTotalLots
        : s.riskSettings.externalOpenTotalLots;
    if (typeof nextExtLots === 'number' && Number.isFinite(nextExtLots)) {
      updated.externalOpenTotalLots = Math.max(0, Math.min(500, Number(nextExtLots.toFixed(2))));
    }
    const nextExtRisk =
      patch.externalOpenRiskUsd !== undefined
        ? patch.externalOpenRiskUsd
        : s.riskSettings.externalOpenRiskUsd;
    if (typeof nextExtRisk === 'number' && Number.isFinite(nextExtRisk)) {
      updated.externalOpenRiskUsd = Math.max(0, Math.min(1e9, Number(nextExtRisk.toFixed(2))));
    }
    if ('externalBrokerPrice' in patch) {
      if (
        patch.externalBrokerPrice === null ||
        patch.externalBrokerPrice === undefined ||
        !Number.isFinite(patch.externalBrokerPrice) ||
        patch.externalBrokerPrice <= 0
      ) {
        updated.externalBrokerPrice = null;
      } else {
        updated.externalBrokerPrice = patch.externalBrokerPrice;
      }
    } else if (s.riskSettings.externalBrokerPrice === null) {
      updated.externalBrokerPrice = null;
    } else if (
      typeof s.riskSettings.externalBrokerPrice === 'number' &&
      Number.isFinite(s.riskSettings.externalBrokerPrice) &&
      s.riskSettings.externalBrokerPrice > 0
    ) {
      updated.externalBrokerPrice = s.riskSettings.externalBrokerPrice;
    }
    const nextThresh =
      patch.brokerDiscrepancyThreshold !== undefined
        ? patch.brokerDiscrepancyThreshold
        : s.riskSettings.brokerDiscrepancyThreshold;
    if (typeof nextThresh === 'number' && Number.isFinite(nextThresh) && nextThresh > 0) {
      updated.brokerDiscrepancyThreshold = Math.max(0.1, Math.min(500, nextThresh));
    }
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'riskSettings', updated);
    set({
      riskSettings: updated,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });
    get().recomputeAnalysis();
  },

  updateBrokerSpec: (symbol, patch) => {
    const key = symbol.trim().toUpperCase();
    set((s) => {
      const inst = s.instruments.find((i) => i.symbol.toUpperCase() === key) ?? s.instruments[0];
      const base =
        s.brokerSpecsBySymbol[key] ??
        getDefaultBrokerSpec(symbol, inst.category);
      const updated: BrokerSpecificationProfile = {
        ...base,
        ...patch,
        symbol: key,
        updatedAtUtc: new Date().toISOString().replace('T', ' ').slice(0, 19),
      };
      const next = { ...s.brokerSpecsBySymbol, [key]: updated };
      saveJsonStorage(BROKER_SPECS_KEY, next);
      return { brokerSpecsBySymbol: next };
    });
    get().recomputeAnalysis();
  },

  confirmBrokerSpec: (symbol, verified) => {
    get().updateBrokerSpec(symbol, { verifiedByUser: verified });
    get().pushToast({
      title: verified ? 'Broker Specifications Confirmed' : 'Broker Specifications Marked Unverified',
      message: verified
        ? `${symbol} contract specs are now verified for Risk Desk & Quick Calculator.`
        : `${symbol} contract specs require verification before live sizing.`,
      variant: verified ? 'success' : 'warning',
    });
  },

  sendSetupToRiskDesk: (scenario, decisionLabel, setupStatus, entryEligibilityStatus) => {
    const s = get();
    const report = s.xauAnalysisReport;
    const symbol = report?.symbol ?? s.selectedSymbol ?? 'XAU/USD';
    const timeframe =
      report?.intelligence?.tradeSetup?.timeframe ?? report?.primaryTimeframe ?? s.selectedTimeframe;
    const instrument = s.instruments.find((i) => i.symbol === symbol) ?? s.instruments[0];
    const decimalPlaces = instrument?.decimalPlaces ?? 2;
    const entryZoneLow = Math.min(scenario.entryZoneMin, scenario.entryZoneMax);
    const entryZoneHigh = Math.max(scenario.entryZoneMin, scenario.entryZoneMax);
    const rawMid =
      Number.isFinite(scenario.entryReferencePrice) &&
      scenario.entryReferencePrice >= entryZoneLow &&
      scenario.entryReferencePrice <= entryZoneHigh
        ? scenario.entryReferencePrice
        : (entryZoneLow + entryZoneHigh) / 2;
    const entryMid = Number(rawMid.toFixed(decimalPlaces));
    const geom = validateDirectionalTradeGeometry({
      direction: scenario.direction,
      entryPrice: entryMid,
      stopLoss: scenario.stopLoss,
      tp1: scenario.tp1,
      tp2: scenario.tp2,
      tp3: scenario.tp3 ?? undefined,
    });

    const slConsistent =
      scenario.direction === 'SELL'
        ? scenario.stopLoss > scenario.invalidationLevel &&
          scenario.invalidationLevel > entryZoneHigh
        : scenario.stopLoss < scenario.invalidationLevel &&
          scenario.invalidationLevel < entryZoneLow;

    if (!geom.valid || !slConsistent) {
      s.pushToast({
        title: 'Invalid Trade Geometry Blocked',
        message: !geom.valid
          ? (geom.errors[0] ?? 'Entry/SL/TP geometry failed directional validation.')
          : scenario.direction === 'SELL'
            ? `SELL stop loss (${scenario.stopLoss.toFixed(decimalPlaces)}) must sit strictly above invalidation (${scenario.invalidationLevel.toFixed(decimalPlaces)}) and entry ceiling (${entryZoneHigh.toFixed(decimalPlaces)}).`
            : `BUY stop loss (${scenario.stopLoss.toFixed(decimalPlaces)}) must sit strictly below invalidation (${scenario.invalidationLevel.toFixed(decimalPlaces)}) and entry floor (${entryZoneLow.toFixed(decimalPlaces)}).`,
        variant: 'error',
      });
      return false;
    }

    const resolvedStatus =
      setupStatus === 'READY' || setupStatus === 'DEVELOPING' || setupStatus === 'INVALIDATED'
        ? setupStatus
        : report?.intelligence?.tradeSetup?.opportunityStatus ?? 'DEVELOPING';

    const spotPrice = report?.currentPrice ?? instrument?.currentPrice ?? entryMid;
    const sharedRr = computeSharedRiskReward({
      direction: scenario.direction,
      executableEntryPrice: entryMid,
      currentSpotPrice: spotPrice,
      stopLoss: scenario.stopLoss,
      tp1: scenario.tp1,
      tp2: scenario.tp2,
      tp3: scenario.tp3 ?? undefined,
      decimalPlaces,
    });

    const brokerSpec =
      s.brokerSpecsBySymbol[symbol.toUpperCase()] ??
      getDefaultBrokerSpec(symbol, instrument?.category ?? 'METALS');
    const openExposure = calculateOpenTradesExposure({
      openTrades: Array.isArray(s.trades) ? s.trades : [],
      externalOpenCount: s.riskSettings.externalOpenPositionsCount,
      externalOpenLots: s.riskSettings.externalOpenTotalLots,
      externalOpenRiskUsd: s.riskSettings.externalOpenRiskUsd,
      getSpec: (sym) =>
        s.brokerSpecsBySymbol[sym.toUpperCase()] ?? getDefaultBrokerSpec(sym, 'METALS'),
    });
    const posCalc = calculateVerifiedPositionSize({
      accountBalance: s.riskSettings.accountBalance,
      accountEquity: s.riskSettings.accountEquity,
      riskPercent: s.riskSettings.riskPercent,
      leverage: s.riskSettings.leverage,
      maxDailyDrawdownPercent: s.riskSettings.maxDailyDrawdownPercent,
      entryPrice: entryMid,
      stopLoss: scenario.stopLoss,
      tp1: scenario.tp1,
      direction: scenario.direction,
      decimalPlaces,
      brokerSpec,
      existingOpenPositionsCount: openExposure.totalOpenCount,
      existingOpenTotalLots: openExposure.totalOpenLots,
      existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
    });

    const brokerVerified = Boolean(brokerSpec.verifiedByUser);
    const lotSizeApproved = Boolean(
      brokerVerified &&
        posCalc.isCalculable &&
        posCalc.roundedLotSize > 0 &&
        !posCalc.minLotExceedsRisk &&
        !posCalc.exceedsMaxDailyDrawdown &&
        !posCalc.exceedsCombinedExposureCap
    );
    const approvedLotSize = lotSizeApproved
      ? Number(posCalc.roundedLotSize.toFixed(2))
      : null;
    const estimatedUnverifiedLots =
      !brokerVerified && posCalc.isCalculable && posCalc.roundedLotSize > 0
        ? Number(posCalc.roundedLotSize.toFixed(2))
        : null;
    const verificationWarning = !brokerVerified
      ? 'Unverified broker contract specs — estimated sizing only. Confirm contract size, tick size, tick value, lot step and min lot in Risk Desk before approving trade size.'
      : !lotSizeApproved && posCalc.riskLimitWarning
        ? posCalc.riskLimitWarning
        : null;

    const payload: RiskDeskTransferPayload = {
      transferId: `rdt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      symbol,
      direction: scenario.direction,
      sourceTimeframe: timeframe,
      entryPrice: entryMid,
      entryZoneMin: entryZoneLow,
      entryZoneMax: entryZoneHigh,
      stopLoss: scenario.stopLoss,
      tp1: scenario.tp1,
      tp2: scenario.tp2,
      tp3: scenario.tp3 ?? null,
      riskRewardTp1: sharedRr.rr1,
      riskRewardTp2: sharedRr.rr2 ?? scenario.riskRewardTp2,
      invalidationLevel: scenario.invalidationLevel,
      invalidationCondition: scenario.invalidationReason,
      confirmationCondition: scenario.confirmationRequired,
      decisionLabel: decisionLabel ?? report?.intelligence?.tradeSetup?.decisionLabel ?? scenario.direction,
      setupStatus: resolvedStatus,
      transferredAtUtc: new Date().toISOString().replace('T', ' ').slice(0, 19),
      geometryValid: geom.valid && slConsistent,
      geometryErrors: geom.errors,
      brokerVerified,
      lotSizeApproved,
      approvedLotSize,
      estimatedUnverifiedLots,
      entryEligibilityStatus,
      rrCalculationFormula: sharedRr.calculationFormula,
      verificationWarning,
    };

    set({
      selectedSymbol: symbol,
      pendingRiskDeskTransfer: payload,
      activeScreen: 'RISK_DESK',
    });
    s.pushToast(
      !brokerVerified
        ? {
            title: 'Loaded for Broker Confirmation',
            message: `${symbol} ${scenario.direction} loaded into Risk Desk. Broker specs are unverified (${estimatedUnverifiedLots !== null ? `~${estimatedUnverifiedLots.toFixed(2)}L est.` : 'unverified'}) — confirm specs before approving size.`,
            variant: 'warning',
          }
        : {
            title: 'Setup Sent to Risk Desk',
            message: `${symbol} ${scenario.direction} (${timeframe}) loaded into Risk Desk (${sharedRr.rr1.toFixed(2)}R TP1).`,
            variant: 'success',
          }
    );
    return true;
  },

  clearPendingRiskDeskTransfer: () => set({ pendingRiskDeskTransfer: null }),

  setAutoSrMonitorEnabled: (enabled) => {
    saveGeneralPreferencesPatch({ autoSrMonitorEnabled: enabled });
    set({ autoSrMonitorEnabled: enabled });
  },
  setEntryZoneServiceEnabled: (enabled) => {
    saveGeneralPreferencesPatch({ entryZoneServiceEnabled: enabled });
    set({ entryZoneServiceEnabled: enabled });
  },
  dismissEntryZoneBanner: () => set({ isBannerDismissed: true }),
  clearEntryZoneLog: () => set({ entryZoneWarningHistory: [], activeEntryZoneBanner: null }),

  addSetupToSurveillance: (scenario, decisionLabel) => {
    const s = get();
    const report = s.xauAnalysisReport;
    const symbol = report?.symbol ?? s.selectedSymbol ?? 'XAU/USD';
    const timeframe =
      report?.intelligence?.tradeSetup?.timeframe ?? report?.primaryTimeframe ?? s.selectedTimeframe;
    const entryZoneLow = Math.min(scenario.entryZoneMin, scenario.entryZoneMax);
    const entryZoneHigh = Math.max(scenario.entryZoneMin, scenario.entryZoneMax);
    const entryMid = (entryZoneLow + entryZoneHigh) / 2;
    const geom = validateDirectionalTradeGeometry({
      direction: scenario.direction,
      entryPrice: entryMid,
      stopLoss: scenario.stopLoss,
      tp1: scenario.tp1,
      tp2: scenario.tp2,
      tp3: scenario.tp3 ?? undefined,
    });
    const slConsistent =
      scenario.direction === 'SELL'
        ? scenario.stopLoss > scenario.invalidationLevel &&
          scenario.invalidationLevel > entryZoneHigh
        : scenario.stopLoss < scenario.invalidationLevel &&
          scenario.invalidationLevel < entryZoneLow;

    if (!geom.valid || !slConsistent) {
      s.pushToast({
        title: 'Cannot Monitor Invalid Setup',
        message: !geom.valid
          ? (geom.errors[0] ?? 'Trade geometry failed directional validation.')
          : 'Stop loss contradicts stated invalidation or entry zone boundary.',
        variant: 'error',
      });
      return;
    }

    const now = Date.now();
    const nowUtc = new Date(now).toISOString().replace('T', ' ').slice(0, 19);
    const expiryMs = now + 24 * 3_600_000;
    const createdEvent: SurveillanceLifecycleEvent = {
      id: `evt_${now}_created`,
      type: 'APPROACHING_ZONE',
      price: report?.currentPrice ?? entryMid,
      timestamp: now,
      timestampUtc: nowUtc,
      note: `Added ${symbol} ${scenario.direction} (${timeframe}) zone ${entryZoneLow.toFixed(2)}–${entryZoneHigh.toFixed(2)} to active surveillance (${decisionLabel ?? scenario.direction}).`,
    };

    const newSetup: MonitoredSurveillanceSetup = {
      id: `surv_${symbol.replace(/[^A-Z0-9]/g, '')}_${scenario.direction}_${now}`,
      symbol,
      direction: scenario.direction,
      sourceTimeframe: timeframe,
      entryZoneMin: entryZoneLow,
      entryZoneMax: entryZoneHigh,
      confirmationCondition: scenario.confirmationRequired,
      stopLoss: scenario.stopLoss,
      tp1: scenario.tp1,
      tp2: scenario.tp2,
      tp3: scenario.tp3 ?? null,
      invalidationLevel: scenario.invalidationLevel,
      invalidationCondition: scenario.invalidationReason,
      evidenceSummary:
        scenario.supportingReasons[0] ??
        `${decisionLabel ?? scenario.direction} setup on ${timeframe}`,
      createdAt: now,
      createdAtUtc: nowUtc,
      expiresAt: expiryMs,
      expiresAtUtc: new Date(expiryMs).toISOString().replace('T', ' ').slice(0, 19),
      state: 'MONITORING',
      lastCheckedPrice: report?.currentPrice ?? entryMid,
      lastNotifiedAt: null,
      events: [createdEvent],
    };

    const nextSetups = [newSetup, ...s.monitoredSurveillanceSetups].slice(0, 20);
    saveJsonStorage(SURVEILLANCE_SETUPS_KEY, nextSetups);
    set({ monitoredSurveillanceSetups: nextSetups, entryZoneServiceEnabled: true });

    s.pushToast({
      title: 'Added to Active Surveillance',
      message: `Monitoring ${symbol} ${scenario.direction} zone (${entryZoneLow.toFixed(2)}–${entryZoneHigh.toFixed(2)}). Advisory only — no auto-execution.`,
      variant: 'success',
    });
  },

  removeMonitoredSetup: (id) => {
    set((s) => {
      const next = ensureArray(s.monitoredSurveillanceSetups).filter((m) => m.id !== id);
      saveJsonStorage(SURVEILLANCE_SETUPS_KEY, next);
      return { monitoredSurveillanceSetups: next };
    });
  },

  setAccuracyEvaluationWindow: (hours, bars) => {
    const safeHours = Math.max(1, Math.min(720, Math.round(hours) || 24));
    const safeBars = Math.max(1, Math.min(120, Math.round(bars) || 6));
    saveJsonStorage(ACCURACY_WINDOW_KEY, { hours: safeHours, bars: safeBars });
    set({ accuracyWindowHours: safeHours, accuracyWindowBars: safeBars });
  },

  refreshNotificationDiagnostics: () => {
    set({ notificationDiagnostics: inspectNotificationEnvironment() });
  },

  enableNotificationsWithDiagnostics: async () => {
    const res = await requestNotificationPermissionWithDiagnostics();
    set({ notificationDiagnostics: res.diagnostics });
    get().pushToast({
      title: `Notification Permission: ${res.permission}`,
      message: res.guidance,
      variant: res.permission === 'GRANTED' ? 'success' : res.permission === 'DENIED' ? 'error' : 'warning',
    });
  },

  activateAudioWithDiagnostics: async () => {
    const res = await activateAudioChannel();
    set({ notificationDiagnostics: res.diagnostics });
    get().pushToast({
      title: `Audio Alert Channel: ${res.status}`,
      message: res.detail,
      variant: res.status === 'WORKING' ? 'success' : 'warning',
    });
  },

  toggleAudioMute: () => {
    const currentlyMuted = get().notificationDiagnostics.audioMuted;
    const nextDiag = setAudioMuted(!currentlyMuted);
    set({ notificationDiagnostics: nextDiag });
    get().pushToast({
      title: !currentlyMuted ? 'Audio Chimes Muted' : 'Audio Chimes Unmuted',
      message: !currentlyMuted
        ? 'In-app visual alert banners remain active while audio is muted.'
        : 'Distinct audio chimes re-enabled for surveillance events.',
      variant: 'info',
    });
  },

  runNotificationChannelTest: async () => {
    const s = get();
    const sym = s.selectedSymbol || 'XAU/USD';
    const inst = s.instruments.find((i) => i.symbol === sym) ?? s.instruments[0];
    const now = Date.now();
    const title = `[SIMULATED] Notification Channel Diagnostic (${sym})`;
    const body = `Testing Desktop, In-App, Web Audio chime, and Haptic channels for ${sym} @ ${formatRawPrice(inst.currentPrice, inst.decimalPlaces)}.`;

    const dispatchRes = await dispatchVerifiedNotification({
      title,
      body,
      eventType: 'TEST',
      fromUserGesture: true,
      onInAppDispatch: (t, b) => {
        get().pushToast({ title: t, message: b, variant: 'info' });
        return true;
      },
    });

    const testAlert: AlertRecord = {
      id: sanitizeDocId(`sim_test_${now}`),
      userId: LOCAL_WORKSPACE_UID,
      symbol: sym,
      condition: 'APPROACHING_SUPPORT',
      targetPrice: inst.currentPrice,
      note: `[SIMULATED] Channel Test — Desktop:${dispatchRes.channels.DESKTOP.status} | In-App:${dispatchRes.channels.IN_APP.status} | Audio:${dispatchRes.channels.AUDIO.status} | Haptic:${dispatchRes.channels.HAPTIC.status}`,
      isActive: false,
      isTriggered: true,
      triggeredAt: now,
      createdAt: now,
      isSimulated: true,
    };

    const snap = createImmutableAlertSnapshot({
      alertId: testAlert.id,
      symbol: sym,
      alertType: 'SIMULATED_CHANNEL_TEST',
      direction: 'NEUTRAL',
      triggeringPrice: inst.currentPrice,
      zoneMin: inst.currentPrice,
      zoneMax: inst.currentPrice,
      entryCondition: 'Manual Notification Channel Diagnostic Test (SIMULATED)',
      report: s.xauAnalysisReport,
      triggeredAt: now,
      isSimulated: true,
    });

    const nextSnapshots = [snap, ...s.immutableAlertSnapshots].slice(0, 200);
    saveJsonStorage(IMMUTABLE_ALERT_SNAPSHOTS_KEY, nextSnapshots);
    const nextAlerts = [testAlert, ...get().alerts];
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);
    set({
      notificationDiagnostics: dispatchRes.diagnostics,
      alerts: nextAlerts,
      immutableAlertSnapshots: nextSnapshots,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });
  },

  evaluateAllSurveillance: async (targetSymbol) => {
    const s = get();
    const now = Date.now();
    const symbolsToCheck = targetSymbol ? [targetSymbol] : s.instruments.map((i) => i.symbol);

    const recordLiveSnapshot = (snap: ImmutableAlertSnapshotRecord) => {
      const updated = [snap, ...get().immutableAlertSnapshots].slice(0, 200);
      saveJsonStorage(IMMUTABLE_ALERT_SNAPSHOTS_KEY, updated);
      set({ immutableAlertSnapshots: updated });
    };

    // 1. User Custom Alerts
    for (const alert of s.alerts) {
      if (!alert.isActive || alert.isTriggered) continue;
      if (!symbolsToCheck.includes(alert.symbol)) continue;
      const inst = s.instruments.find((i) => i.symbol === alert.symbol);
      if (!inst) continue;

      const pipMult = getGeneralPipMultiplier(inst.decimalPlaces);
      const patternCandles =
        s.seriesCache[`${inst.symbol}_1day`]?.candles ??
        s.seriesCache[`${inst.symbol}_4h`]?.candles ??
        [];
      let hit = false;

      switch (alert.condition) {
        case 'PRICE_ABOVE':
          hit = inst.currentPrice >= alert.targetPrice;
          break;
        case 'PRICE_BELOW':
          hit = inst.currentPrice <= alert.targetPrice;
          break;
        case 'APPROACHING_SUPPORT':
        case 'APPROACHING_RESISTANCE':
          hit = Math.abs(inst.currentPrice - alert.targetPrice) * pipMult <= 12.0;
          break;
        case 'S_R_BREAKOUT':
          hit = Math.abs(inst.currentPrice - alert.targetPrice) > 0.0015 * inst.currentPrice;
          break;
        case 'PATTERN_CONFIRMED':
          hit = detectPriceActionPatterns(patternCandles, 'D1').length > 0;
          break;
      }

      if (hit) {
        const triggeredAlert: AlertRecord = {
          ...alert,
          isTriggered: true,
          isActive: false,
          triggeredAt: now,
          isSimulated: false,
        };
        const nextAlerts = get().alerts.map((a) => (a.id === alert.id ? triggeredAlert : a));
        const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);
        set({
          alerts: nextAlerts,
          ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
        });
        const msg = `${alert.symbol} ${alert.condition.replace(/_/g, ' ')} @ ${formatRawPrice(alert.targetPrice, inst.decimalPlaces)}`;
        const dir =
          alert.condition === 'APPROACHING_SUPPORT' || alert.condition === 'PRICE_BELOW'
            ? 'BUY'
            : alert.condition === 'APPROACHING_RESISTANCE' || alert.condition === 'PRICE_ABOVE'
              ? 'SELL'
              : 'NEUTRAL';
        recordLiveSnapshot(
          createImmutableAlertSnapshot({
            alertId: triggeredAlert.id,
            symbol: alert.symbol,
            alertType: alert.condition,
            direction: dir,
            triggeringPrice: inst.currentPrice,
            zoneMin: alert.targetPrice,
            zoneMax: alert.targetPrice,
            entryCondition: alert.note || msg,
            report: get().xauAnalysisReport,
            triggeredAt: now,
            isSimulated: false,
          })
        );
        const dispatchRes = await dispatchVerifiedNotification({
          title: `Alert Triggered: ${alert.symbol}`,
          body: msg,
          eventType: 'ZONE_ENTERED',
          fromUserGesture: false,
          onInAppDispatch: (t, b) => {
            get().pushToast({ title: t, message: b, variant: 'warning' });
            return true;
          },
        });
        set({ notificationDiagnostics: dispatchRes.diagnostics });
      }
    }

    // 2. Predefined / Dynamic S&R Auto-Monitor (60s per-level cooldown)
    if (s.autoSrMonitorEnabled) {
      for (const sym of symbolsToCheck) {
        const inst = s.instruments.find((i) => i.symbol === sym);
        const levels = s.predefinedSR[sym];
        if (!inst || !levels) continue;
        const pipMult = getSurveillancePipMultiplier(inst.decimalPlaces);
        const threshold =
          inst.category === 'FOREX'
            ? 2.5
            : inst.symbol === 'XAU/USD'
              ? 90.0
              : inst.category === 'METALS'
                ? 12.0
                : 4.0;

        for (const lvl of levels) {
          const dist = Math.abs(inst.currentPrice - lvl.price) * pipMult;
          if (dist <= threshold) {
            const lastFired = srCooldownMap.get(lvl.id) ?? 0;
            if (now - lastFired < COOLDOWN_MS) continue;
            srCooldownMap.set(lvl.id, now);

            const rec: AlertRecord = {
              id: sanitizeDocId(`auto_sr_${lvl.id}_${now}`),
              userId: LOCAL_WORKSPACE_UID,
              symbol: sym,
              condition: lvl.type === 'SUPPORT' ? 'APPROACHING_SUPPORT' : 'APPROACHING_RESISTANCE',
              targetPrice: lvl.price,
              note: `Auto S&R Hit: ${lvl.description} (${lvl.strength})`,
              isActive: false,
              isTriggered: true,
              triggeredAt: now,
              createdAt: now,
              isSimulated: false,
            };
            const nextAlerts = [rec, ...get().alerts];
            const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);
            set({
              alerts: nextAlerts,
              ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
            });
            const msg = `${sym} hit ${lvl.type} @ ${formatRawPrice(lvl.price, inst.decimalPlaces)} (${lvl.description})`;
            recordLiveSnapshot(
              createImmutableAlertSnapshot({
                alertId: rec.id,
                symbol: sym,
                alertType: `AUTO_SR_${lvl.type}`,
                direction: lvl.type === 'SUPPORT' ? 'BUY' : 'SELL',
                triggeringPrice: inst.currentPrice,
                zoneMin: lvl.price,
                zoneMax: lvl.price,
                entryCondition: rec.note,
                report: get().xauAnalysisReport,
                triggeredAt: now,
                isSimulated: false,
              })
            );
            const dispatchRes = await dispatchVerifiedNotification({
              title: `S&R Hit: ${sym}`,
              body: msg,
              eventType: 'APPROACHING_ZONE',
              fromUserGesture: false,
              onInAppDispatch: (t, b) => {
                get().pushToast({ title: t, message: b, variant: 'info' });
                return true;
              },
            });
            set({ notificationDiagnostics: dispatchRes.diagnostics });
          }
        }
      }
    }

    // 3. Analytical Entry-Zone Surveillance (60s per-zone cooldown)
    const report = get().xauAnalysisReport;
    if (s.entryZoneServiceEnabled && report && (!targetSymbol || targetSymbol === report.symbol)) {
      const nearestZone = report.monitoredEntryZones.find(
        (z) => report.currentPrice >= z.zoneMin && report.currentPrice <= z.zoneMax
      );
      if (nearestZone) {
        const cooldownKey = `${report.symbol}_${nearestZone.tierLabel}`;
        const lastFired = entryZoneCooldownMap.get(cooldownKey) ?? 0;
        if (now - lastFired >= COOLDOWN_MS) {
          entryZoneCooldownMap.set(cooldownKey, now);
          const inst = s.instruments.find((i) => i.symbol === report.symbol) ?? s.instruments[0];
          const severity: EntryZoneSeverity =
            nearestZone.interaction === 'FALSE_BREAK_WICK'
              ? 'FALSE_BREAKOUT_WARNING'
              : report.finalOutlook.primaryDecision === 'BUY' || report.finalOutlook.primaryDecision === 'SELL'
                ? 'CONFIRMED_ENTRY_SETUP'
                : nearestZone.interaction === 'TESTING'
                  ? 'ACTIVE_ZONE_TEST'
                  : 'APPROACHING_ENTRY_ZONE';

          const warningId = sanitizeDocId(`${report.symbol}_${nearestZone.tierLabel}_${now}`);
          const warning: EntryZoneWarningNotification = {
            id: warningId,
            symbol: report.symbol,
            tierLabel: nearestZone.tierLabel,
            severity,
            idea: nearestZone.recommendation,
            headline: `${report.symbol} entered ${nearestZone.tierLabel} (${formatRawPrice(nearestZone.zoneMin, inst.decimalPlaces)} – ${formatRawPrice(nearestZone.zoneMax, inst.decimalPlaces)})`,
            zoneMin: nearestZone.zoneMin,
            zoneMax: nearestZone.zoneMax,
            livePrice: report.currentPrice,
            interaction: nearestZone.interaction,
            context: nearestZone.context,
            detectedPattern:
              report.contextualConfirmations[0]?.patternName ?? 'Monitoring confirmation candle reaction',
            requiredConfirmation: report.tradeIdea.confirmationTrigger,
            stopLoss: nearestZone.suggestedSl,
            tp1: nearestZone.suggestedTp1,
            riskReward: nearestZone.riskReward,
            triggeredAt: now,
            isSimulated: false,
          };

          const persistedAlert: AlertRecord = {
            id: sanitizeDocId(`entry_zone_${warning.id}`),
            userId: LOCAL_WORKSPACE_UID,
            symbol: warning.symbol,
            condition:
              severity === 'FALSE_BREAKOUT_WARNING'
                ? 'S_R_BREAKOUT'
                : warning.idea === 'BUY'
                  ? 'APPROACHING_SUPPORT'
                  : 'APPROACHING_RESISTANCE',
            targetPrice: nearestZone.anchorPrice,
            note: `${warning.tierLabel}: ${warning.detectedPattern} • ${warning.requiredConfirmation}`.slice(0, 500),
            isActive: false,
            isTriggered: true,
            triggeredAt: now,
            createdAt: now,
            isSimulated: false,
          };

          const nextAlerts = [persistedAlert, ...get().alerts];
          const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);
          set((prev) => ({
            activeEntryZoneBanner: warning,
            isBannerDismissed: false,
            entryZoneWarningHistory: [warning, ...prev.entryZoneWarningHistory].slice(0, 20),
            alerts: nextAlerts,
            ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
          }));
          recordLiveSnapshot(
            createImmutableAlertSnapshot({
              alertId: persistedAlert.id,
              symbol: warning.symbol,
              alertType: severity,
              direction: warning.idea === 'SELL' ? 'SELL' : warning.idea === 'BUY' ? 'BUY' : 'NEUTRAL',
              triggeringPrice: warning.livePrice,
              zoneMin: warning.zoneMin,
              zoneMax: warning.zoneMax,
              entryCondition: warning.requiredConfirmation,
              stopLoss: warning.stopLoss,
              tp1: warning.tp1,
              report,
              triggeredAt: now,
              isSimulated: false,
            })
          );
          const audioEvt: NotificationEventAudioType =
            severity === 'FALSE_BREAKOUT_WARNING'
              ? 'LIQUIDITY_SWEEP_DETECTED'
              : severity === 'CONFIRMED_ENTRY_SETUP'
                ? 'ENTRY_CONFIRMATION_DETECTED'
                : 'ZONE_ENTERED';
          const dispatchRes = await dispatchVerifiedNotification({
            title: `Entry Zone: ${warning.symbol}`,
            body: warning.headline,
            eventType: audioEvt,
            fromUserGesture: false,
            onInAppDispatch: (t, b) => {
              get().pushToast({
                title: t,
                message: b,
                variant: severity === 'FALSE_BREAKOUT_WARNING' ? 'error' : 'success',
              });
              return true;
            },
          });
          set({ notificationDiagnostics: dispatchRes.diagnostics });
        }
      }
    }

    // 4. Part 6 Analytics-Added Surveillance Setups (8-State Lifecycle · Advisory Only)
    const setups = get().monitoredSurveillanceSetups;
    if (s.entryZoneServiceEnabled && setups.length > 0) {
      let changed = false;
      const nextSetups: MonitoredSurveillanceSetup[] = [];
      for (const setup of setups) {
        if (targetSymbol && setup.symbol !== targetSymbol) {
          nextSetups.push(setup);
          continue;
        }
        if (
          setup.state === 'CONFIRMED' ||
          setup.state === 'INVALIDATED' ||
          setup.state === 'EXPIRED'
        ) {
          nextSetups.push(setup);
          continue;
        }
        const inst = s.instruments.find((i) => i.symbol === setup.symbol);
        if (!inst || inst.currentPrice <= 0) {
          nextSetups.push(setup);
          continue;
        }

        const price = inst.currentPrice;
        const zoneWidth = Math.max(0.5, setup.entryZoneMax - setup.entryZoneMin);
        const approachBuf = Math.max(zoneWidth * 0.75, price * 0.0018);
        const inZone = price >= setup.entryZoneMin && price <= setup.entryZoneMax;
        const approaching =
          !inZone &&
          price >= setup.entryZoneMin - approachBuf &&
          price <= setup.entryZoneMax + approachBuf;
        const isInvalidated =
          setup.direction === 'BUY'
            ? price < setup.invalidationLevel
            : price > setup.invalidationLevel;
        const isExpired = now >= setup.expiresAt;

        let nextState: SurveillanceSetupState = setup.state;
        let audioEvt: NotificationEventAudioType | null = null;
        let evtMessage = '';

        if (isInvalidated) {
          nextState = 'INVALIDATED';
          audioEvt = 'SETUP_INVALIDATED';
          evtMessage = `${setup.symbol} ${setup.direction} setup invalidated @ ${formatRawPrice(price, inst.decimalPlaces)} (breached ${formatRawPrice(setup.invalidationLevel, inst.decimalPlaces)}).`;
        } else if (isExpired) {
          nextState = 'EXPIRED';
          audioEvt = 'SETUP_EXPIRED';
          evtMessage = `${setup.symbol} ${setup.direction} surveillance window expired.`;
        } else if (inZone) {
          nextState =
            setup.state === 'ZONE_REACHED' || setup.state === 'AWAITING_CONFIRMATION'
              ? 'AWAITING_CONFIRMATION'
              : 'ZONE_REACHED';
          if (setup.state !== 'ZONE_REACHED' && setup.state !== 'AWAITING_CONFIRMATION') {
            audioEvt = 'ZONE_ENTERED';
            evtMessage = `${setup.symbol} entered ${setup.direction} surveillance zone (${formatRawPrice(setup.entryZoneMin, inst.decimalPlaces)}–${formatRawPrice(setup.entryZoneMax, inst.decimalPlaces)}). Awaiting confirmation.`;
          }
        } else if (approaching) {
          if (setup.state === 'CREATED' || setup.state === 'MONITORING') {
            nextState = 'APPROACHING_ZONE';
            audioEvt = 'APPROACHING_ZONE';
            evtMessage = `${setup.symbol} approaching ${setup.direction} zone (${formatRawPrice(setup.entryZoneMin, inst.decimalPlaces)}–${formatRawPrice(setup.entryZoneMax, inst.decimalPlaces)}).`;
          }
        } else if (setup.state === 'CREATED') {
          nextState = 'MONITORING';
        }

        const cooledDown = !setup.lastNotifiedAt || now - setup.lastNotifiedAt >= COOLDOWN_MS;
        if (nextState !== setup.state) {
          changed = true;
          const shouldNotify = Boolean(audioEvt && cooledDown);
          const lifecycleType = audioEvt ?? 'APPROACHING_ZONE';
          const nextEvents: SurveillanceLifecycleEvent[] = evtMessage
            ? [
                {
                  id: `evt_${now}_${nextState}`,
                  type: lifecycleType,
                  price,
                  timestamp: now,
                  timestampUtc: new Date(now).toISOString().replace('T', ' ').slice(0, 19),
                  note: evtMessage,
                },
                ...setup.events,
              ].slice(0, 15)
            : [...setup.events];

          nextSetups.push({
            ...setup,
            state: nextState,
            lastCheckedPrice: price,
            lastNotifiedAt: shouldNotify ? now : setup.lastNotifiedAt,
            events: nextEvents,
          });

          if (shouldNotify && audioEvt) {
            const alertRec: AlertRecord = {
              id: sanitizeDocId(`surv_evt_${setup.id}_${nextState}_${now}`),
              userId: LOCAL_WORKSPACE_UID,
              symbol: setup.symbol,
              condition:
                nextState === 'INVALIDATED'
                  ? 'S_R_BREAKOUT'
                  : setup.direction === 'BUY'
                    ? 'APPROACHING_SUPPORT'
                    : 'APPROACHING_RESISTANCE',
              targetPrice: (setup.entryZoneMin + setup.entryZoneMax) / 2,
              note: `[${nextState}] ${evtMessage}`.slice(0, 500),
              isActive: false,
              isTriggered: true,
              triggeredAt: now,
              createdAt: now,
              isSimulated: false,
            };
            const nextAlerts = [alertRec, ...get().alerts];
            const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);
            set({
              alerts: nextAlerts,
              ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
            });
            recordLiveSnapshot(
              createImmutableAlertSnapshot({
                alertId: alertRec.id,
                symbol: setup.symbol,
                alertType: `SURVEILLANCE_${nextState}`,
                direction: setup.direction,
                triggeringPrice: price,
                zoneMin: setup.entryZoneMin,
                zoneMax: setup.entryZoneMax,
                entryCondition: setup.confirmationCondition,
                stopLoss: setup.stopLoss,
                tp1: setup.tp1,
                tp2: setup.tp2,
                invalidationLevel: setup.invalidationLevel,
                report: get().xauAnalysisReport,
                triggeredAt: now,
                isSimulated: false,
              })
            );
            const dispatchRes = await dispatchVerifiedNotification({
              title: `${setup.symbol} Surveillance: ${nextState.replace(/_/g, ' ')}`,
              body: evtMessage,
              eventType: audioEvt,
              fromUserGesture: false,
              onInAppDispatch: (t, b) => {
                get().pushToast({
                  title: t,
                  message: b,
                  variant: nextState === 'INVALIDATED' ? 'error' : 'info',
                });
                return true;
              },
            });
            set({ notificationDiagnostics: dispatchRes.diagnostics });
          }
        } else {
          nextSetups.push(setup);
        }
      }
      if (changed) {
        saveJsonStorage(SURVEILLANCE_SETUPS_KEY, nextSetups);
        set({ monitoredSurveillanceSetups: nextSetups });
      }
    }
  },

  simulateSrHit: async (symbol) => {
    const s = get();
    const sym = symbol || s.selectedSymbol || 'XAU/USD';
    const inst = s.instruments.find((i) => i.symbol === sym) ?? s.instruments[0];
    const levels = s.predefinedSR[sym] ?? SEEDED_PREDEFINED_SR['XAU/USD'];
    const lvl = levels[0];
    const now = Date.now();
    const rec: AlertRecord = {
      id: sanitizeDocId(`sim_sr_${lvl.id}_${now}`),
      userId: LOCAL_WORKSPACE_UID,
      symbol: sym,
      condition: lvl.type === 'SUPPORT' ? 'APPROACHING_SUPPORT' : 'APPROACHING_RESISTANCE',
      targetPrice: lvl.price,
      note: `[SIMULATED] S&R Surveillance Hit — ${lvl.description} (${lvl.strength})`,
      isActive: false,
      isTriggered: true,
      triggeredAt: now,
      createdAt: now,
      isSimulated: true,
    };

    const snap = createImmutableAlertSnapshot({
      alertId: rec.id,
      symbol: sym,
      alertType: `SIMULATED_SR_${lvl.type}`,
      direction: lvl.type === 'SUPPORT' ? 'BUY' : 'SELL',
      triggeringPrice: inst.currentPrice,
      zoneMin: lvl.price,
      zoneMax: lvl.price,
      entryCondition: rec.note,
      report: s.xauAnalysisReport,
      triggeredAt: now,
      isSimulated: true,
    });

    const nextAlerts = [rec, ...s.alerts];
    const nextSnapshots = [snap, ...s.immutableAlertSnapshots].slice(0, 200);
    saveJsonStorage(IMMUTABLE_ALERT_SNAPSHOTS_KEY, nextSnapshots);
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);
    set({
      alerts: nextAlerts,
      immutableAlertSnapshots: nextSnapshots,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    });

    const msg = `[SIMULATED] ${sym} touched ${lvl.type} @ ${formatRawPrice(lvl.price, inst.decimalPlaces)} (${lvl.description})`;
    const dispatchRes = await dispatchVerifiedNotification({
      title: `[SIMULATED] S&R Hit: ${sym}`,
      body: msg,
      eventType: 'APPROACHING_ZONE',
      fromUserGesture: true,
      onInAppDispatch: (t, b) => {
        get().pushToast({ title: t, message: b, variant: 'warning' });
        return true;
      },
    });
    set({ notificationDiagnostics: dispatchRes.diagnostics });
  },

  simulateEntryZoneArrival: async () => {
    const s = get();
    const inst = s.instruments.find((i) => i.symbol === s.selectedSymbol) ?? s.instruments[0];
    let report = s.xauAnalysisReport;
    if (!report) {
      const h4Series = s.seriesCache[`${inst.symbol}_4h`];
      const d1Series = s.seriesCache[`${inst.symbol}_1day`];
      const h4Raw = h4Series?.candles ?? [];
      const d1Raw = d1Series?.candles ?? [];
      const useH4Primary = h4Raw.length >= 15;
      const symKey = inst.symbol.trim().toUpperCase();
      report = runXauTechnicalAnalysis({
        instrument: inst,
        connectionState: s.connectionState,
        h4Candles: useH4Primary ? h4Raw : d1Raw,
        h1Candles: s.seriesCache[`${inst.symbol}_1h`]?.candles ?? [],
        m30Candles: s.seriesCache[`${inst.symbol}_30min`]?.candles ?? [],
        m15Candles: s.seriesCache[`${inst.symbol}_15min`]?.candles ?? [],
        m5Candles: s.seriesCache[`${inst.symbol}_5min`]?.candles ?? [],
        d1Candles: d1Raw,
        primaryTimeframe: useH4Primary ? 'H4' : 'D1',
        activeTimeframe: s.selectedTimeframe,
        primarySourceProvider: useH4Primary
          ? (h4Series?.provider ?? 'Twelve Data')
          : (d1Series?.provider ?? 'MetalflowAPI'),
        predefinedSR: s.predefinedSR[inst.symbol] ?? [],
        manualSRLevels: s.manualSRLevels[symKey] ?? s.manualSRLevels[inst.symbol] ?? [],
        news: s.news,
        riskSettings: s.riskSettings,
        brokerSpec: s.brokerSpecsBySymbol[symKey] ?? s.brokerSpecsBySymbol[inst.symbol] ?? null,
        openTrades: s.trades.filter((t) => t.status === 'OPEN'),
        engineMode: s.intelligenceEngineMode,
        activeStrategy: s.activeStrategyDeployment,
      });
      set({
        xauAnalysisReport: report,
        aiCommentaryCache: buildSyncedNarrativeCache(report),
        aiCommentaryError: null,
      });
    }

    const now = Date.now();
    const zone = report.monitoredEntryZones[0] ?? null;
    const primaryTf = report.primaryTimeframe ?? 'D1';
    const zoneMin = zone ? zone.zoneMin : Math.max(0.01, inst.currentPrice * 0.9985);
    const zoneMax = zone ? zone.zoneMax : inst.currentPrice * 1.0015;
    const anchorPrice = zone ? zone.anchorPrice : inst.currentPrice;
    const tierLabel = zone
      ? `${zone.tierLabel} [SIMULATED]`
      : `${primaryTf} Simulated Test Zone (No Live Zone Loaded)`;
    const idea = zone ? zone.recommendation : 'WAIT';
    const slPrice = zone ? zone.suggestedSl : Math.max(0.01, inst.currentPrice * 0.992);
    const tp1Price = zone ? zone.suggestedTp1 : inst.currentPrice * 1.015;
    const rrVal = zone ? zone.riskReward : 2.0;

    const warningId = sanitizeDocId(`sim_${report.symbol}_${now}`);
    const severity: EntryZoneSeverity =
      zone && report.isFalseBreakoutWickOnly
        ? 'FALSE_BREAKOUT_WARNING'
        : idea === 'BUY' || idea === 'SELL'
          ? 'CONFIRMED_ENTRY_SETUP'
          : 'ACTIVE_ZONE_TEST';

    const warning: EntryZoneWarningNotification = {
      id: warningId,
      symbol: report.symbol,
      tierLabel,
      severity,
      idea,
      headline: `[SIMULATED] ${report.symbol} testing ${tierLabel} (${formatRawPrice(zoneMin, inst.decimalPlaces)} – ${formatRawPrice(zoneMax, inst.decimalPlaces)})`,
      zoneMin,
      zoneMax,
      livePrice: report.currentPrice,
      interaction: zone ? zone.interaction : 'TESTING',
      context: `[SIMULATED TEST] ${primaryTf} ${report.multiCandleStructureLabel} • Simulated entry-zone arrival event (excluded from live accuracy metrics).`,
      detectedPattern:
        report.contextualConfirmations[0]?.patternName ?? 'Simulated Zone Arrival Test Event',
      requiredConfirmation: report.tradeIdea.confirmationTrigger,
      stopLoss: slPrice,
      tp1: tp1Price,
      riskReward: rrVal,
      triggeredAt: now,
      isSimulated: true,
    };

    const persistedAlert: AlertRecord = {
      id: sanitizeDocId(`entry_zone_${warning.id}`),
      userId: LOCAL_WORKSPACE_UID,
      symbol: warning.symbol,
      condition: warning.idea === 'SELL' ? 'APPROACHING_RESISTANCE' : 'APPROACHING_SUPPORT',
      targetPrice: anchorPrice,
      note: `[SIMULATED] Entry-Zone Arrival (${tierLabel}) — ${warning.detectedPattern}`.slice(0, 500),
      isActive: false,
      isTriggered: true,
      triggeredAt: now,
      createdAt: now,
      isSimulated: true,
    };

    const snap = createImmutableAlertSnapshot({
      alertId: persistedAlert.id,
      symbol: warning.symbol,
      alertType: 'SIMULATED_ENTRY_ZONE_ARRIVAL',
      direction: warning.idea === 'SELL' ? 'SELL' : warning.idea === 'BUY' ? 'BUY' : 'NEUTRAL',
      triggeringPrice: warning.livePrice,
      zoneMin: warning.zoneMin,
      zoneMax: warning.zoneMax,
      entryCondition: warning.requiredConfirmation,
      stopLoss: warning.stopLoss,
      tp1: warning.tp1,
      report,
      triggeredAt: now,
      isSimulated: true,
    });

    const nextSnapshots = [snap, ...get().immutableAlertSnapshots].slice(0, 200);
    saveJsonStorage(IMMUTABLE_ALERT_SNAPSHOTS_KEY, nextSnapshots);
    const nextAlerts = [persistedAlert, ...get().alerts];
    const saved = saveLocalCache(LOCAL_WORKSPACE_UID, 'alerts', nextAlerts);

    set((prev) => ({
      activeEntryZoneBanner: warning,
      isBannerDismissed: false,
      entryZoneWarningHistory: [warning, ...prev.entryZoneWarningHistory].slice(0, 20),
      alerts: nextAlerts,
      immutableAlertSnapshots: nextSnapshots,
      ...(saved ? { localLastSavedUtc: nowUtcHms() } : {}),
    }));

    const dispatchRes = await dispatchVerifiedNotification({
      title: `[SIMULATED] Entry Zone: ${warning.symbol}`,
      body: warning.headline,
      eventType: 'ZONE_ENTERED',
      fromUserGesture: true,
      onInAppDispatch: (t, b) => {
        get().pushToast({
          title: t,
          message: b,
          variant: severity === 'FALSE_BREAKOUT_WARNING' ? 'error' : 'success',
        });
        return true;
      },
    });
    set({ notificationDiagnostics: dispatchRes.diagnostics });
  },

  fetchNewsRss: async () => {
    set({ newsLoading: true, newsLoadState: 'LOADING', newsError: null });
    try {
      const res = await fetch('/api/news-rss');
      const data = (await res.json().catch(() => null)) as {
        items?: unknown;
        unavailableReason?: string | null;
      } | null;

      if (res.ok && data) {
        const rssItems = sanitizeNewsArray(data.items);
        const seen = new Set<string>();
        const deduped: EconomicNews[] = [];
        for (const item of rssItems) {
          const norm = item.title.trim().toLowerCase();
          if (!seen.has(norm)) {
            seen.add(norm);
            deduped.push(item);
          }
          if (deduped.length >= 20) break;
        }
        set({
          news: deduped,
          newsLoading: false,
          newsLoadState: deduped.length > 0 ? 'LOADED' : 'EMPTY',
          newsError:
            deduped.length === 0
              ? data.unavailableReason ?? 'No matching macro/gold articles returned by live RSS feeds.'
              : null,
        });
        get().recomputeAnalysis();
        return;
      }
      set({
        newsLoading: false,
        newsLoadState: 'ERROR',
        newsError:
          data?.unavailableReason ?? `Macro news wire returned HTTP ${res.status}.`,
      });
    } catch (err) {
      set({
        newsLoading: false,
        newsLoadState: 'ERROR',
        newsError: err instanceof Error ? err.message : 'Unable to reach macro news RSS endpoint.',
      });
    }
  },

  runSentimentScan: async (customHeadline) => {
    const s = get();
    const headlines = s.news.slice(0, 8).map((n) => n.title);
    const trimmedCustom = customHeadline?.trim() || undefined;
    const totalCount = trimmedCustom ? Math.min(8, headlines.length + 1) : headlines.length;

    set({ sentimentState: { status: 'loading', headlineCount: totalCount } });

    const assetSnapshots = SENTIMENT_6_SYMBOLS.map((sym) => {
      const inst = s.instruments.find((i) => i.symbol === sym);
      return {
        symbol: sym,
        name: inst?.name ?? sym,
        price: inst?.currentPrice ?? 0,
        changePercent24h: inst?.changePercent24h ?? 0,
      };
    });

    const result = await fetchMarketSentiment({
      headlines,
      assets: assetSnapshots,
      customHeadline: trimmedCustom,
    });

    if (result.status === 'aborted') {
      return;
    }

    if (result.status === 'success') {
      set({
        sentimentState: {
          status: 'success',
          report: result.report,
          isStale: false,
          cachedAtEpochMs: result.cachedAtEpochMs,
        },
      });
      return;
    }

    if (result.status === 'stale_cache') {
      set({
        sentimentState: {
          status: 'success',
          report: result.report,
          isStale: true,
          staleReason: result.staleReason,
          cachedAtEpochMs: result.cachedAtEpochMs,
        },
      });
      return;
    }

    set({
      sentimentState: {
        status: 'error',
        message: result.message,
      },
    });
  },

  openCreateAlertModal: (prefill) =>
    set({
      createAlertModal: {
        open: true,
        prefill: prefill ?? { symbol: get().selectedSymbol },
      },
    }),
  closeCreateAlertModal: () => set({ createAlertModal: { open: false, prefill: null } }),

  openPlaceTradeModal: (prefill) =>
    set({
      placeTradeModal: {
        open: true,
        prefill: prefill ?? { symbol: get().selectedSymbol, type: 'BUY' },
      },
    }),
  closePlaceTradeModal: () => set({ placeTradeModal: { open: false, prefill: null } }),

  setCsvExportOpen: (open) => set({ csvExportOpen: open }),
  setFloatingCalcOpen: (open) => set({ floatingCalcOpen: open }),

  pushToast: (toast) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const entry: ToastMessage = { ...toast, id, createdAt: Date.now() };
    set((s) => ({ toasts: [entry, ...s.toasts].slice(0, 4) }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 5200);
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: ensureArray(s.toasts).filter((t) => t.id !== id) })),
}));

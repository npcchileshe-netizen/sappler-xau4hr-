import type {
  AlertCondition,
  AlertRecord,
  CachedSeries,
  CandleStick,
  EconomicNews,
  MarketConnectionState,
  RiskSettings,
  TimeframeCode,
  TradeRecord,
} from '../types/argon';
import { TIMEFRAME_SPECS } from '../types/argon';
import type {
  ImmutableAlertSnapshotRecord,
  MonitoredSurveillanceSetup,
} from '../engine/intelligence/types';

export type DataLoadState = 'LOADING' | 'LOADED' | 'EMPTY' | 'UNAVAILABLE' | 'ERROR';

export type MarketApiConnectionStatus =
  | 'API_CONNECTED'
  | 'API_CACHED_DATA'
  | 'API_STALE_DATA'
  | 'API_UNAVAILABLE';

export interface MarketApiStatusSummary {
  status: MarketApiConnectionStatus;
  label: string;
  detail: string;
}

const VALID_ALERT_CONDITIONS = new Set<AlertCondition>([
  'PRICE_ABOVE',
  'PRICE_BELOW',
  'APPROACHING_SUPPORT',
  'APPROACHING_RESISTANCE',
  'S_R_BREAKOUT',
  'PATTERN_CONFIRMED',
]);

/**
 * Guarantees a valid array reference without masking upstream type errors silently
 * when callers need to safely iterate or filter untrusted data.
 */
export function ensureArray<T>(value: ReadonlyArray<T> | T[] | null | undefined): T[] {
  if (!Array.isArray(value)) return [];
  return value as T[];
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidCandleRecord(value: unknown): value is CandleStick {
  if (!isPlainObject(value)) return false;
  const open = Number(value.open);
  const high = Number(value.high);
  const low = Number(value.low);
  const close = Number(value.close);
  const ts = Number(value.timestamp);
  const tol = 1e-9;
  return (
    Number.isFinite(ts) &&
    ts > 0 &&
    Number.isFinite(open) &&
    open > 0 &&
    Number.isFinite(high) &&
    high > 0 &&
    Number.isFinite(low) &&
    low > 0 &&
    Number.isFinite(close) &&
    close > 0 &&
    high >= low &&
    high + tol >= Math.max(open, close) &&
    low - tol <= Math.min(open, close)
  );
}

export interface IncomingCandleValidationResult {
  candles: CandleStick[];
  invalidCount: number;
  chronologicalValid: boolean;
}

/**
 * Validates incoming candle arrays from the backend for finite OHLC integrity,
 * positive timestamps, deduplication, and strict ascending chronological order.
 */
export function validateIncomingCandles(raw: unknown): IncomingCandleValidationResult {
  if (!Array.isArray(raw)) {
    return { candles: [], invalidCount: 0, chronologicalValid: false };
  }

  let invalidCount = 0;
  let wasOrdered = true;
  let prevRawTs = -Infinity;
  const deduped = new Map<number, CandleStick>();

  for (const item of raw) {
    if (!isValidCandleRecord(item)) {
      invalidCount += 1;
      continue;
    }
    const ts = Number(item.timestamp);
    if (ts < prevRawTs) {
      wasOrdered = false;
    }
    prevRawTs = ts;
    deduped.set(ts, {
      ...item,
      timestamp: ts,
      open: Number(item.open),
      high: Number(item.high),
      low: Number(item.low),
      close: Number(item.close),
      volume: Number.isFinite(Number(item.volume)) && Number(item.volume) >= 0 ? Number(item.volume) : 0,
    });
  }

  const sorted = Array.from(deduped.values()).sort((a, b) => a.timestamp - b.timestamp);
  return {
    candles: sorted,
    invalidCount,
    chronologicalValid: wasOrdered && sorted.length > 0,
  };
}

/**
 * Validates and sanitizes persisted or hydrated seriesCache entries so no entry
 * ever carries an undefined, empty, out-of-order, or malformed `candles` field.
 */
export function sanitizeCachedSeriesMap(raw: unknown): Record<string, CachedSeries> {
  if (!isPlainObject(raw)) return {};
  const cleaned: Record<string, CachedSeries> = {};

  for (const [key, entry] of Object.entries(raw)) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.symbol !== 'string' || typeof entry.interval !== 'string') continue;
    if (!Array.isArray(entry.candles)) continue;

    const { candles: validCandles } = validateIncomingCandles(entry.candles);
    // Drop empty series so unloaded/failed timeframes are never treated as cached/loaded
    if (validCandles.length === 0) continue;

    cleaned[key] = {
      ...(entry as unknown as CachedSeries),
      symbol: entry.symbol,
      interval: entry.interval,
      candles: validCandles,
      fetchedAtMillis:
        typeof entry.fetchedAtMillis === 'number' && Number.isFinite(entry.fetchedAtMillis)
          ? entry.fetchedAtMillis
          : 0,
      fetchedAtUtc: typeof entry.fetchedAtUtc === 'string' ? entry.fetchedAtUtc : '',
    };
  }

  return cleaned;
}

export function sanitizeTradesArray(raw: unknown, fallback: TradeRecord[] = []): TradeRecord[] {
  if (!Array.isArray(raw)) return fallback;
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        isPlainObject(item) && typeof item.id === 'string' && typeof item.symbol === 'string'
    )
    .map((item) => ({
      id: String(item.id),
      userId: typeof item.userId === 'string' ? item.userId : undefined,
      symbol: String(item.symbol),
      type: item.type === 'SELL' ? 'SELL' : 'BUY',
      entryPrice: Number.isFinite(Number(item.entryPrice)) ? Number(item.entryPrice) : 0,
      stopLoss: Number.isFinite(Number(item.stopLoss)) ? Number(item.stopLoss) : 0,
      takeProfit: Number.isFinite(Number(item.takeProfit)) ? Number(item.takeProfit) : 0,
      lotSize: Number.isFinite(Number(item.lotSize)) ? Number(item.lotSize) : 0.01,
      openTime: Number.isFinite(Number(item.openTime)) ? Number(item.openTime) : Date.now(),
      status: item.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
      closePrice:
        item.closePrice !== null && item.closePrice !== undefined && Number.isFinite(Number(item.closePrice))
          ? Number(item.closePrice)
          : null,
      closeTime:
        item.closeTime !== null && item.closeTime !== undefined && Number.isFinite(Number(item.closeTime))
          ? Number(item.closeTime)
          : null,
      realizedPnl: Number.isFinite(Number(item.realizedPnl)) ? Number(item.realizedPnl) : 0,
    }));
}

export function sanitizeAlertsArray(raw: unknown, fallback: AlertRecord[] = []): AlertRecord[] {
  if (!Array.isArray(raw)) return fallback;
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        isPlainObject(item) && typeof item.id === 'string' && typeof item.symbol === 'string'
    )
    .map((item) => {
      const cond = String(item.condition ?? 'PRICE_ABOVE') as AlertCondition;
      return {
        id: String(item.id),
        userId: typeof item.userId === 'string' ? item.userId : undefined,
        symbol: String(item.symbol),
        condition: VALID_ALERT_CONDITIONS.has(cond) ? cond : 'PRICE_ABOVE',
        targetPrice: Number.isFinite(Number(item.targetPrice)) ? Number(item.targetPrice) : 0,
        note: typeof item.note === 'string' ? item.note : '',
        isActive: Boolean(item.isActive),
        isTriggered: Boolean(item.isTriggered),
        triggeredAt:
          item.triggeredAt !== null && item.triggeredAt !== undefined && Number.isFinite(Number(item.triggeredAt))
            ? Number(item.triggeredAt)
            : null,
        createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now(),
        isSimulated: item.isSimulated === true ? true : undefined,
      };
    });
}

export function sanitizeNewsArray(raw: unknown): EconomicNews[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        isPlainObject(item) && typeof item.title === 'string' && item.title.trim().length > 0
    )
    .map((item, idx): EconomicNews => ({
      id: typeof item.id === 'string' && item.id.trim() ? item.id : `news_${idx}_${Date.now()}`,
      title: String(item.title).trim(),
      summary: typeof item.summary === 'string' ? item.summary : '',
      source: typeof item.source === 'string' && item.source.trim() ? item.source : 'Market Wire',
      category:
        item.category === 'FOREX' || item.category === 'BONDS' || item.category === 'METALS'
          ? item.category
          : 'METALS',
      impact: item.impact === 'HIGH' || item.impact === 'LOW' ? item.impact : 'MEDIUM',
      publishedTime:
        typeof item.publishedTime === 'string' && item.publishedTime.trim()
          ? item.publishedTime
          : new Date().toISOString(),
      sentiment:
        item.sentiment === 'BULLISH' || item.sentiment === 'BEARISH' ? item.sentiment : 'NEUTRAL',
      currency: typeof item.currency === 'string' && item.currency.trim() ? item.currency : 'USD',
      actual: typeof item.actual === 'string' ? item.actual : null,
      forecast: typeof item.forecast === 'string' ? item.forecast : null,
      previous: typeof item.previous === 'string' ? item.previous : null,
      isCalendarEvent: Boolean(item.isCalendarEvent),
      url: typeof item.url === 'string' ? item.url : undefined,
    }));
}

export function sanitizeSurveillanceSetupsArray(raw: unknown): MonitoredSurveillanceSetup[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is MonitoredSurveillanceSetup =>
      isPlainObject(item) &&
      typeof item.id === 'string' &&
      typeof item.symbol === 'string' &&
      ((typeof item.entryZoneMin === 'number' &&
        Number.isFinite(item.entryZoneMin) &&
        typeof item.entryZoneMax === 'number' &&
        Number.isFinite(item.entryZoneMax)) ||
        (typeof item.zoneMin === 'number' &&
          Number.isFinite(item.zoneMin) &&
          typeof item.zoneMax === 'number' &&
          Number.isFinite(item.zoneMax)))
  );
}

export function sanitizeAlertSnapshotsArray(raw: unknown): ImmutableAlertSnapshotRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is ImmutableAlertSnapshotRecord =>
      isPlainObject(item) &&
      (typeof item.id === 'string' || typeof item.snapshotId === 'string') &&
      typeof item.alertId === 'string' &&
      typeof item.symbol === 'string' &&
      typeof item.triggeredAt === 'number' &&
      Number.isFinite(item.triggeredAt)
  );
}

export function sanitizeRiskSettings(raw: unknown, fallback: RiskSettings): RiskSettings {
  if (!isPlainObject(raw)) return fallback;
  return {
    id: 'default_risk_settings',
    accountBalance:
      typeof raw.accountBalance === 'number' && Number.isFinite(raw.accountBalance) && raw.accountBalance > 0
        ? raw.accountBalance
        : fallback.accountBalance,
    riskPercent:
      typeof raw.riskPercent === 'number' && Number.isFinite(raw.riskPercent) && raw.riskPercent > 0
        ? raw.riskPercent
        : fallback.riskPercent,
    leverage:
      typeof raw.leverage === 'number' && Number.isFinite(raw.leverage) && raw.leverage >= 1
        ? raw.leverage
        : fallback.leverage,
    maxDailyDrawdownPercent:
      typeof raw.maxDailyDrawdownPercent === 'number' &&
      Number.isFinite(raw.maxDailyDrawdownPercent) &&
      raw.maxDailyDrawdownPercent > 0
        ? raw.maxDailyDrawdownPercent
        : fallback.maxDailyDrawdownPercent,
  };
}

/**
 * Classifies the Market Data API state independently from local browser storage and Development HMR.
 */
export function deriveMarketApiStatus(
  connectionState: MarketConnectionState,
  seriesCache: Record<string, CachedSeries>,
  symbol: string,
  timeframe: TimeframeCode,
  nowMs: number = Date.now()
): MarketApiStatusSummary {
  const interval = TIMEFRAME_SPECS[timeframe]?.apiInterval ?? '1day';
  const entry = seriesCache[`${symbol}_${interval}`];
  const hasCandles = Boolean(entry && Array.isArray(entry.candles) && entry.candles.length > 0);
  const ageMs = entry?.fetchedAtMillis ? Math.max(0, nowMs - entry.fetchedAtMillis) : Infinity;

  if (connectionState.status === 'LIVE' && hasCandles) {
    if (ageMs > 30 * 60_000) {
      return {
        status: 'API_STALE_DATA',
        label: 'API STALE DATA',
        detail: `${connectionState.provider} data last refreshed ${Math.round(ageMs / 60_000)}m ago (${timeframe}).`,
      };
    }
    return {
      status: 'API_CONNECTED',
      label: 'API CONNECTED',
      detail: `${connectionState.provider} REST verified (${timeframe} • ${entry?.candles.length ?? 0} bars).`,
    };
  }

  if (connectionState.status === 'CACHED' || connectionState.status === 'RATE_LIMITED') {
    if (hasCandles && ageMs > 30 * 60_000) {
      return {
        status: 'API_STALE_DATA',
        label: 'API STALE DATA',
        detail: `Serving aged cached ${timeframe} series (${Math.round(ageMs / 60_000)}m old).`,
      };
    }
    if (hasCandles) {
      return {
        status: 'API_CACHED_DATA',
        label: 'API CACHED DATA',
        detail: `${connectionState.provider} cached ${timeframe} series active (${entry?.candles.length ?? 0} bars).`,
      };
    }
  }

  if (hasCandles) {
    return {
      status: ageMs > 30 * 60_000 ? 'API_STALE_DATA' : 'API_CACHED_DATA',
      label: ageMs > 30 * 60_000 ? 'API STALE DATA' : 'API CACHED DATA',
      detail:
        connectionState.errorMessage ??
        `Using local cached ${timeframe} series while live refresh is unavailable.`,
    };
  }

  return {
    status: 'API_UNAVAILABLE',
    label: 'API UNAVAILABLE',
    detail:
      connectionState.errorMessage ??
      `No verified ${symbol} ${timeframe} data loaded from ${connectionState.provider}.`,
  };
}

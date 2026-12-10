import type {
  CachedSeries,
  CandleStick,
  MarketConnectionState,
  MarketProviderName,
  TimeframeCode,
  VerifiedInstrumentRecord,
} from '../types/argon';
import { TIMEFRAME_SPECS } from '../types/argon';

export type MarketDataFreshnessStatus = 'FRESH' | 'CACHED' | 'STALE' | 'UNAVAILABLE';
export type SnapshotMetricStatus = 'AVAILABLE' | 'STALE' | 'UNAVAILABLE';

export interface MarketPriceSnapshot {
  status: MarketDataFreshnessStatus;
  price: number | null;
  provider: MarketProviderName | null;
  sourceTimeframe: TimeframeCode | null;
  retrievedAtUtc: string | null;
  retrievedAtEpochMs: number | null;
  latestCandleUtc: string | null;
  latestCandleTimestamp: number | null;
  ageSeconds: number | null;
  isFromCache: boolean;
  freshnessDetail: string;
}

export interface DailyChangeSnapshot {
  status: SnapshotMetricStatus;
  currentPrice: number | null;
  previousDailyClose: number | null;
  previousDailyCloseUtc: string | null;
  absoluteChange: number | null;
  percentChange: number | null;
  provider: MarketProviderName | null;
  referenceBasis: string;
  unavailableReason: string | null;
}

export interface Rolling24hRangeSnapshot {
  status: SnapshotMetricStatus;
  high24h: number | null;
  low24h: number | null;
  spanPrice: number | null;
  spanPercent: number | null;
  rangePositionPct: number | null;
  sourceTimeframe: TimeframeCode | null;
  provider: MarketProviderName | null;
  windowStartUtc: string | null;
  windowEndUtc: string | null;
  barsIncluded: number;
  coverageHours: number | null;
  isConsistentWithPrice: boolean;
  unavailableReason: string | null;
}

export interface MarketSnapshotReport {
  symbol: string;
  provider: MarketProviderName | null;
  evaluatedAtUtc: string;
  price: MarketPriceSnapshot;
  dailyChange: DailyChangeSnapshot;
  range24h: Rolling24hRangeSnapshot;
  hasIntegrityWarning: boolean;
  integrityNote: string | null;
}

export interface MarketSnapshotInput {
  symbol: string;
  seriesCache: Record<string, CachedSeries>;
  activeTimeframe?: TimeframeCode;
  preferredProvider?: MarketProviderName | null;
  connectionState?: MarketConnectionState | null;
  verifiedSpotRecord?: VerifiedInstrumentRecord | null;
  nowMs?: number;
}

const INTERVAL_TO_TIMEFRAME: Record<string, TimeframeCode> = {
  '1min': 'M1',
  '5min': 'M5',
  '15min': 'M15',
  '30min': 'M30',
  '1h': 'H1',
  '4h': 'H4',
  '1day': 'D1',
  '1week': 'W1',
};

const INTERVAL_MINUTES: Record<string, number> = {
  '1min': 1,
  '5min': 5,
  '15min': 15,
  '30min': 30,
  '1h': 60,
  '4h': 240,
  '1day': 1440,
  '1week': 10080,
};

// Finest-first rolling 24H intraday granularity preference (never substitutes D1/W1).
const ROLLING_24H_INTRADAY_PRIORITY = ['15min', '30min', '1h', '4h', '5min'] as const;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const EPSILON = 1e-9;

function formatUtcTimestamp(ms: number): string {
  return `${new Date(ms).toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function formatUtcShortWindow(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)} UTC`;
}

function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatAgeLabel(ageSeconds: number): string {
  if (ageSeconds < 60) return `${Math.max(0, Math.round(ageSeconds))}s ago`;
  if (ageSeconds < 3600) return `${Math.floor(ageSeconds / 60)}m ago`;
  const hrs = Math.floor(ageSeconds / 3600);
  const mins = Math.floor((ageSeconds % 3600) / 60);
  return mins > 0 ? `${hrs}h ${mins}m ago` : `${hrs}h ago`;
}

function isValidCandle(c: CandleStick | undefined | null): c is CandleStick {
  return Boolean(
    c &&
      Number.isFinite(c.timestamp) &&
      c.timestamp > 0 &&
      Number.isFinite(c.open) &&
      c.open > 0 &&
      Number.isFinite(c.high) &&
      c.high > 0 &&
      Number.isFinite(c.low) &&
      c.low > 0 &&
      Number.isFinite(c.close) &&
      c.close > 0 &&
      c.high >= c.low
  );
}

function isIntradayInterval(interval: string): boolean {
  return (
    interval === '1min' ||
    interval === '5min' ||
    interval === '15min' ||
    interval === '30min' ||
    interval === '1h' ||
    interval === '4h'
  );
}

function classifyFreshness(params: {
  fetchedAtMs: number;
  interval: string;
  isFromCache: boolean;
  connectionStatus?: MarketConnectionState['status'] | null;
  nowMs: number;
}): { status: MarketDataFreshnessStatus; ageSeconds: number } {
  const { fetchedAtMs, interval, isFromCache, connectionStatus, nowMs } = params;
  const ageMs = Math.max(0, nowMs - fetchedAtMs);
  const ageSeconds = Math.round(ageMs / 1000);

  const isIntraday = isIntradayInterval(interval);
  const freshMaxMs = isIntraday ? 5 * 60_000 : 10 * 60_000;
  const staleThresholdMs = isIntraday ? 15 * 60_000 : 30 * 60_000;

  if (ageMs > staleThresholdMs) {
    return { status: 'STALE', ageSeconds };
  }

  if (
    isFromCache ||
    connectionStatus === 'CACHED' ||
    connectionStatus === 'RATE_LIMITED' ||
    ageMs > freshMaxMs
  ) {
    return { status: 'CACHED', ageSeconds };
  }

  return { status: 'FRESH', ageSeconds };
}

function getSeriesForSymbol(
  seriesCache: Record<string, CachedSeries>,
  symbol: string
): CachedSeries[] {
  const upperSym = symbol.trim().toUpperCase();
  const matched: CachedSeries[] = [];

  for (const entry of Object.values(seriesCache)) {
    if (!entry || typeof entry.symbol !== 'string') continue;
    if (entry.symbol.trim().toUpperCase() !== upperSym) continue;
    if (!Array.isArray(entry.candles) || entry.candles.length === 0) continue;
    const latest = entry.candles[entry.candles.length - 1];
    if (!isValidCandle(latest)) continue;
    matched.push(entry);
  }

  return matched;
}

/**
 * Pure, deterministic Market Snapshot calculator.
 * Enforces strict single-provider alignment across Current Price, Daily % Change,
 * and Rolling 24-Hour High/Low. Never mixes providers, never falls back to static
 * seed placeholder numbers, and never silently adjusts contradictory values.
 */
export function buildMarketSnapshot(input: MarketSnapshotInput): MarketSnapshotReport {
  const nowMs = input.nowMs ?? Date.now();
  const evaluatedAtUtc = formatUtcTimestamp(nowMs);
  const symbol = input.symbol.trim().toUpperCase();
  const activeApiInterval = input.activeTimeframe
    ? TIMEFRAME_SPECS[input.activeTimeframe].apiInterval
    : null;

  const allSymbolSeries = getSeriesForSymbol(input.seriesCache, symbol);

  // 1. Resolve canonical single-provider context
  let activeProvider: MarketProviderName | null = null;
  if (
    input.preferredProvider &&
    allSymbolSeries.some((s) => (s.provider ?? 'Twelve Data') === input.preferredProvider)
  ) {
    activeProvider = input.preferredProvider;
  } else if (activeApiInterval) {
    const activeSeries = allSymbolSeries.find((s) => s.interval === activeApiInterval);
    if (activeSeries) {
      activeProvider = activeSeries.provider ?? 'Twelve Data';
    }
  }
  if (!activeProvider && allSymbolSeries.length > 0) {
    const newest = [...allSymbolSeries].sort((a, b) => b.fetchedAtMillis - a.fetchedAtMillis)[0];
    activeProvider = newest.provider ?? 'Twelve Data';
  }

  // Case A: No candle series loaded yet — check verified REST spot price if available
  if (!activeProvider || allSymbolSeries.length === 0) {
    const spotRec = input.verifiedSpotRecord;
    const hasVerifiedSpot =
      spotRec &&
      spotRec.symbol.trim().toUpperCase() === symbol &&
      spotRec.status === 'AVAILABLE' &&
      typeof spotRec.price === 'number' &&
      Number.isFinite(spotRec.price) &&
      spotRec.price > 0;

    if (hasVerifiedSpot && spotRec) {
      const fetchedMs =
        typeof spotRec.fetchedAtEpochMs === 'number' && Number.isFinite(spotRec.fetchedAtEpochMs)
          ? spotRec.fetchedAtEpochMs
          : spotRec.checkedAtUtc
            ? Date.parse(spotRec.checkedAtUtc) || nowMs
            : nowMs;
      const freshness = classifyFreshness({
        fetchedAtMs: fetchedMs,
        interval: '1h',
        isFromCache: true,
        connectionStatus: input.connectionState?.status ?? 'CACHED',
        nowMs,
      });

      return {
        symbol,
        provider: 'Twelve Data',
        evaluatedAtUtc,
        price: {
          status: freshness.status,
          price: spotRec.price,
          provider: 'Twelve Data',
          sourceTimeframe: null,
          retrievedAtUtc: formatUtcTimestamp(fetchedMs),
          retrievedAtEpochMs: fetchedMs,
          latestCandleUtc: null,
          latestCandleTimestamp: null,
          ageSeconds: freshness.ageSeconds,
          isFromCache: true,
          freshnessDetail: `REST spot snapshot retrieved ${formatAgeLabel(freshness.ageSeconds)} via Twelve Data (candle history not yet loaded).`,
        },
        dailyChange: {
          status: 'UNAVAILABLE',
          currentPrice: spotRec.price,
          previousDailyClose: null,
          previousDailyCloseUtc: null,
          absoluteChange: null,
          percentChange: null,
          provider: 'Twelve Data',
          referenceBasis: 'Previous Completed D1 Close (UTC)',
          unavailableReason: 'Completed D1 series from Twelve Data is not yet loaded.',
        },
        range24h: {
          status: 'UNAVAILABLE',
          high24h: null,
          low24h: null,
          spanPrice: null,
          spanPercent: null,
          rangePositionPct: null,
          sourceTimeframe: null,
          provider: 'Twelve Data',
          windowStartUtc: null,
          windowEndUtc: null,
          barsIncluded: 0,
          coverageHours: null,
          isConsistentWithPrice: false,
          unavailableReason:
            'Rolling 24H range requires same-provider intraday candles (M15, M30, H1, or H4).',
        },
        hasIntegrityWarning: false,
        integrityNote: null,
      };
    }

    return {
      symbol,
      provider: input.preferredProvider ?? input.connectionState?.provider ?? null,
      evaluatedAtUtc,
      price: {
        status: 'UNAVAILABLE',
        price: null,
        provider: input.preferredProvider ?? input.connectionState?.provider ?? null,
        sourceTimeframe: null,
        retrievedAtUtc: null,
        retrievedAtEpochMs: null,
        latestCandleUtc: null,
        latestCandleTimestamp: null,
        ageSeconds: null,
        isFromCache: false,
        freshnessDetail: 'Awaiting verified market data from active provider.',
      },
      dailyChange: {
        status: 'UNAVAILABLE',
        currentPrice: null,
        previousDailyClose: null,
        previousDailyCloseUtc: null,
        absoluteChange: null,
        percentChange: null,
        provider: null,
        referenceBasis: 'Previous Completed D1 Close (UTC)',
        unavailableReason: 'No verified market data loaded.',
      },
      range24h: {
        status: 'UNAVAILABLE',
        high24h: null,
        low24h: null,
        spanPrice: null,
        spanPercent: null,
        rangePositionPct: null,
        sourceTimeframe: null,
        provider: null,
        windowStartUtc: null,
        windowEndUtc: null,
        barsIncluded: 0,
        coverageHours: null,
        isConsistentWithPrice: false,
        unavailableReason: 'No verified intraday candles loaded.',
      },
      hasIntegrityWarning: false,
      integrityNote: null,
    };
  }

  // 2. Strictly isolate to same-provider series (zero cross-provider mixing)
  const sameProviderSeries = allSymbolSeries.filter(
    (s) => (s.provider ?? 'Twelve Data') === activeProvider
  );

  // 3. Pick canonical anchor series for Current Price
  // Prefer most recently fetched same-provider series; when two series are fetched within 90s
  // of each other, prefer intraday (and finer interval) over D1/W1 so price & 24H range align tightly.
  const rankedPriceCandidates = [...sameProviderSeries].sort((a, b) => {
    const fetchDelta = b.fetchedAtMillis - a.fetchedAtMillis;
    if (Math.abs(fetchDelta) > 90_000) return fetchDelta;

    const aIntraday = isIntradayInterval(a.interval) ? 1 : 0;
    const bIntraday = isIntradayInterval(b.interval) ? 1 : 0;
    if (aIntraday !== bIntraday) return bIntraday - aIntraday;

    // Prefer active selected timeframe if tied on recency & intraday status
    if (activeApiInterval) {
      if (a.interval === activeApiInterval && b.interval !== activeApiInterval) return -1;
      if (b.interval === activeApiInterval && a.interval !== activeApiInterval) return 1;
    }

    const aMin = INTERVAL_MINUTES[a.interval] ?? 99999;
    const bMin = INTERVAL_MINUTES[b.interval] ?? 99999;
    return aMin - bMin;
  });

  const anchorSeries = rankedPriceCandidates[0];
  const anchorCandle = anchorSeries.candles[anchorSeries.candles.length - 1];
  const anchorPrice = anchorCandle.close;
  const anchorTf = INTERVAL_TO_TIMEFRAME[anchorSeries.interval] ?? null;

  const isActiveConnectionForSymbol =
    input.connectionState &&
    input.connectionState.primarySymbol.trim().toUpperCase() === symbol &&
    input.connectionState.provider === activeProvider;

  const isFromCache =
    Boolean(anchorSeries.fromCache) ||
    (Boolean(isActiveConnectionForSymbol) && input.connectionState?.status === 'CACHED');

  const priceFreshness = classifyFreshness({
    fetchedAtMs: anchorSeries.fetchedAtMillis,
    interval: anchorSeries.interval,
    isFromCache,
    connectionStatus: isActiveConnectionForSymbol ? input.connectionState?.status : null,
    nowMs,
  });

  const latestCandleUtc = anchorCandle.datetimeUtc
    ? anchorCandle.datetimeUtc.endsWith('UTC')
      ? anchorCandle.datetimeUtc
      : `${anchorCandle.datetimeUtc} UTC`
    : formatUtcTimestamp(anchorCandle.timestamp);

  const freshnessPrefix =
    priceFreshness.status === 'FRESH'
      ? 'REST snapshot retrieved'
      : priceFreshness.status === 'CACHED'
        ? 'Cached REST snapshot from'
        : 'Stale REST snapshot from';

  const priceSnapshot: MarketPriceSnapshot = {
    status: priceFreshness.status,
    price: anchorPrice,
    provider: activeProvider,
    sourceTimeframe: anchorTf,
    retrievedAtUtc: formatUtcTimestamp(anchorSeries.fetchedAtMillis),
    retrievedAtEpochMs: anchorSeries.fetchedAtMillis,
    latestCandleUtc,
    latestCandleTimestamp: anchorCandle.timestamp,
    ageSeconds: priceFreshness.ageSeconds,
    isFromCache,
    freshnessDetail: `${freshnessPrefix} ${formatAgeLabel(priceFreshness.ageSeconds)} via ${activeProvider} (${anchorTf ?? anchorSeries.interval} • WebSocket suspended).`,
  };

  // 4. Daily Percentage Change — strictly anchored to previous COMPLETED D1 candle from same provider
  const d1Series = sameProviderSeries.find((s) => s.interval === '1day') ?? null;
  let dailyChange: DailyChangeSnapshot;

  if (!d1Series || !Array.isArray(d1Series.candles) || d1Series.candles.length < 2) {
    dailyChange = {
      status: 'UNAVAILABLE',
      currentPrice: anchorPrice,
      previousDailyClose: null,
      previousDailyCloseUtc: null,
      absoluteChange: null,
      percentChange: null,
      provider: activeProvider,
      referenceBasis: 'Previous Completed D1 Close (UTC)',
      unavailableReason: d1Series
        ? `Insufficient ${activeProvider} D1 depth (${Array.isArray(d1Series.candles) ? d1Series.candles.length : 0}/2 daily candles required).`
        : `Completed D1 candles from ${activeProvider} are not yet loaded.`,
    };
  } else {
    const validD1 = d1Series.candles.filter(isValidCandle);
    const anchorDateUtc = formatUtcDate(anchorCandle.timestamp);

    // Prefer the latest completed D1 candle strictly prior to the anchor UTC calendar day.
    let prevCompletedD1: CandleStick | null = null;
    for (let i = validD1.length - 1; i >= 0; i--) {
      const bar = validD1[i];
      const barDate = formatUtcDate(bar.timestamp);
      if (barDate < anchorDateUtc && bar.isComplete !== false) {
        prevCompletedD1 = bar;
        break;
      }
    }

    // Fallback when anchor is itself the most recent completed D1 close (e.g., weekend/session close)
    if (!prevCompletedD1 && validD1.length >= 2) {
      const secondLast = validD1[validD1.length - 2];
      if (secondLast.isComplete !== false) {
        prevCompletedD1 = secondLast;
      }
    }

    if (!prevCompletedD1 || prevCompletedD1.close <= 0) {
      dailyChange = {
        status: 'UNAVAILABLE',
        currentPrice: anchorPrice,
        previousDailyClose: null,
        previousDailyCloseUtc: null,
        absoluteChange: null,
        percentChange: null,
        provider: activeProvider,
        referenceBasis: 'Previous Completed D1 Close (UTC)',
        unavailableReason: `No verified completed prior D1 close found in ${activeProvider} history.`,
      };
    } else {
      const d1AgeMs = Math.max(0, nowMs - d1Series.fetchedAtMillis);
      const isD1Stale = priceSnapshot.status === 'STALE' || d1AgeMs > 60 * 60_000;
      const absChange = anchorPrice - prevCompletedD1.close;
      const pctChange = (absChange / prevCompletedD1.close) * 100;

      dailyChange = {
        status: isD1Stale ? 'STALE' : 'AVAILABLE',
        currentPrice: anchorPrice,
        previousDailyClose: prevCompletedD1.close,
        previousDailyCloseUtc: formatUtcDate(prevCompletedD1.timestamp),
        absoluteChange: absChange,
        percentChange: pctChange,
        provider: activeProvider,
        referenceBasis: `Prev Completed D1 Close (${formatUtcDate(prevCompletedD1.timestamp)} UTC)`,
        unavailableReason: null,
      };
    }
  }

  // 5. Rolling 24-Hour High & Low — strictly from same-provider intraday candles (NEVER a single D1 bar)
  const eligibleIntraday = sameProviderSeries.filter((s) => {
    if (!ROLLING_24H_INTRADAY_PRIORITY.includes(s.interval as (typeof ROLLING_24H_INTRADAY_PRIORITY)[number])) {
      return false;
    }
    if (!Array.isArray(s.candles)) return false;
    const validBars = s.candles.filter(isValidCandle);
    if (validBars.length < 2) return false;
    const intervalMs = (INTERVAL_MINUTES[s.interval] ?? 60) * 60_000;
    const spanMs =
      validBars[validBars.length - 1].timestamp + intervalMs - validBars[0].timestamp;
    // Require at least 20h of loaded span for M5 so we don't prefer a 10h M5 cache over H1/H4
    if (s.interval === '5min' && spanMs < 20 * HOUR_MS) return false;
    return true;
  });

  // Sort eligible intraday series: freshest first (within 2-minute recency band, prefer finer granularity)
  eligibleIntraday.sort((a, b) => {
    const fetchDelta = b.fetchedAtMillis - a.fetchedAtMillis;
    if (Math.abs(fetchDelta) > 120_000) return fetchDelta;
    const idxA = ROLLING_24H_INTRADAY_PRIORITY.indexOf(
      a.interval as (typeof ROLLING_24H_INTRADAY_PRIORITY)[number]
    );
    const idxB = ROLLING_24H_INTRADAY_PRIORITY.indexOf(
      b.interval as (typeof ROLLING_24H_INTRADAY_PRIORITY)[number]
    );
    return idxA - idxB;
  });

  let range24h: Rolling24hRangeSnapshot;
  let hasIntegrityWarning = false;
  let integrityNote: string | null = null;

  if (eligibleIntraday.length === 0) {
    range24h = {
      status: 'UNAVAILABLE',
      high24h: null,
      low24h: null,
      spanPrice: null,
      spanPercent: null,
      rangePositionPct: null,
      sourceTimeframe: null,
      provider: activeProvider,
      windowStartUtc: null,
      windowEndUtc: null,
      barsIncluded: 0,
      coverageHours: null,
      isConsistentWithPrice: false,
      unavailableReason: `Rolling 24H range requires ${activeProvider} intraday candles (M15, M30, H1, or H4). Daily bars are never substituted.`,
    };
  } else {
    const chosen = eligibleIntraday[0];
    const chosenTf = INTERVAL_TO_TIMEFRAME[chosen.interval] ?? 'H4';
    const intervalMs = (INTERVAL_MINUTES[chosen.interval] ?? 240) * 60_000;
    const validBars = Array.isArray(chosen.candles) ? chosen.candles.filter(isValidCandle) : [];
    const lastBar = validBars[validBars.length - 1];

    const effectiveEndMs =
      lastBar.isComplete === false
        ? Math.max(
            lastBar.timestamp + 1,
            Math.min(chosen.fetchedAtMillis, lastBar.timestamp + intervalMs)
          )
        : lastBar.timestamp + intervalMs;
    const windowStartMs = effectiveEndMs - DAY_MS;

    const windowBars = validBars.filter(
      (c) => c.timestamp + intervalMs > windowStartMs && c.timestamp <= lastBar.timestamp
    );

    if (windowBars.length === 0) {
      range24h = {
        status: 'UNAVAILABLE',
        high24h: null,
        low24h: null,
        spanPrice: null,
        spanPercent: null,
        rangePositionPct: null,
        sourceTimeframe: chosenTf,
        provider: activeProvider,
        windowStartUtc: null,
        windowEndUtc: null,
        barsIncluded: 0,
        coverageHours: null,
        isConsistentWithPrice: false,
        unavailableReason: `No valid ${chosenTf} candles fell inside the rolling 24H UTC window.`,
      };
    } else {
      const rawHigh = Math.max(...windowBars.map((c) => c.high));
      const rawLow = Math.min(...windowBars.map((c) => c.low));
      const actualStartMs = Math.max(windowStartMs, windowBars[0].timestamp);
      const coverageHours = Math.min(
        24,
        Math.max(0, Number(((effectiveEndMs - actualStartMs) / HOUR_MS).toFixed(1)))
      );

      // Strict mathematical consistency verification against anchorPrice (NEVER silently adjust!)
      const priceWithinRange =
        anchorPrice >= rawLow - EPSILON && anchorPrice <= rawHigh + EPSILON;

      if (!priceWithinRange || rawHigh < rawLow) {
        hasIntegrityWarning = true;
        integrityNote = `Latest ${anchorTf ?? anchorSeries.interval} price (${anchorPrice.toFixed(2)}) sits outside the cached ${chosenTf} 24H window (${rawLow.toFixed(2)} – ${rawHigh.toFixed(2)}). Intraday 24H range marked STALE rather than adjusted.`;
        range24h = {
          status: 'STALE',
          high24h: null,
          low24h: null,
          spanPrice: null,
          spanPercent: null,
          rangePositionPct: null,
          sourceTimeframe: chosenTf,
          provider: activeProvider,
          windowStartUtc: formatUtcShortWindow(actualStartMs),
          windowEndUtc: formatUtcShortWindow(effectiveEndMs),
          barsIncluded: windowBars.length,
          coverageHours,
          isConsistentWithPrice: false,
          unavailableReason: integrityNote,
        };
      } else {
        const chosenFreshness = classifyFreshness({
          fetchedAtMs: chosen.fetchedAtMillis,
          interval: chosen.interval,
          isFromCache: Boolean(chosen.fromCache),
          connectionStatus: isActiveConnectionForSymbol ? input.connectionState?.status : null,
          nowMs,
        });
        const isRangeStale =
          priceSnapshot.status === 'STALE' || chosenFreshness.status === 'STALE';
        const spanPrice = rawHigh - rawLow;
        const spanPercent = rawLow > 0 ? (spanPrice / rawLow) * 100 : null;
        const rangePositionPct =
          spanPrice > EPSILON
            ? Math.max(0, Math.min(100, ((anchorPrice - rawLow) / spanPrice) * 100))
            : 50;

        range24h = {
          status: isRangeStale ? 'STALE' : 'AVAILABLE',
          high24h: rawHigh,
          low24h: rawLow,
          spanPrice,
          spanPercent,
          rangePositionPct,
          sourceTimeframe: chosenTf,
          provider: activeProvider,
          windowStartUtc: formatUtcShortWindow(actualStartMs),
          windowEndUtc: formatUtcShortWindow(effectiveEndMs),
          barsIncluded: windowBars.length,
          coverageHours,
          isConsistentWithPrice: true,
          unavailableReason: null,
        };
      }
    }
  }

  return {
    symbol,
    provider: activeProvider,
    evaluatedAtUtc,
    price: priceSnapshot,
    dailyChange,
    range24h,
    hasIntegrityWarning,
    integrityNote,
  };
}

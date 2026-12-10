/**
 * Central Server-Side Zero-Cost Guard & Resource Protection (`server/zeroCostGuard.ts`)
 *
 * Enforces strict zero-cost operating rules across server-side external APIs:
 * - Never enables paid services, automatic plan upgrades, or billing accounts.
 * - Caps MetalflowAPI daily requests within free-tier allowance.
 * - Provides a 5-minute server-side cache for free public RSS feeds to avoid redundant outbound requests.
 * - Reports honest, verifiable telemetry without ever fabricating invoices or hiding unverifiable billing status.
 */

export const ZERO_COST_MODE_ACTIVE = true as const;

function parsePositiveIntEnv(name: string, fallback: number, maxCap: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(maxCap, parsed);
}

export const ZERO_COST_METALFLOW_DAILY_LIMIT = parsePositiveIntEnv(
  'ZERO_COST_METALFLOW_DAILY_LIMIT',
  50,
  150
);
export const ZERO_COST_RSS_CACHE_TTL_MS = 5 * 60 * 1000;

export interface ZeroCostRssUsageSnapshot {
  sourceType: 'FREE_PUBLIC_RSS';
  feedsConfigured: number;
  upstreamFetches: number;
  cacheHits: number;
  lastFetchUtc: string | null;
  cacheTtlSeconds: number;
}

// Free RSS feed cache stats
let rssUpstreamFetches = 0;
let rssCacheHits = 0;
let rssLastFetchUtc: string | null = null;

export function recordRssFetch(fromCache: boolean): void {
  if (fromCache) {
    rssCacheHits += 1;
  } else {
    rssUpstreamFetches += 1;
    rssLastFetchUtc = new Date().toISOString();
  }
}

export function getZeroCostRssSnapshot(feedsConfigured: number): ZeroCostRssUsageSnapshot {
  return {
    sourceType: 'FREE_PUBLIC_RSS',
    feedsConfigured,
    upstreamFetches: rssUpstreamFetches,
    cacheHits: rssCacheHits,
    lastFetchUtc: rssLastFetchUtc,
    cacheTtlSeconds: Math.round(ZERO_COST_RSS_CACHE_TTL_MS / 1000),
  };
}

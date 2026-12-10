import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  HardDrive,
  Lock,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';

interface ZeroCostProviderTwelveData {
  status: string;
  keyConfigured: boolean;
  lastSuccessfulUpdateUtc: string | null;
  websocketSuspended: boolean;
  subscriptionRestrictions: string | null;
  errorMessage: string | null;
  apiUsage: {
    plan: string | null;
    totalUpstreamCalls: number;
    cacheHits: number;
    dedupedCalls: number;
    rateLimitHits: number;
    cachedSeriesCount: number;
    appCallsLastMinute: number;
    appMinuteLimit: number;
    appCallsToday: number;
    appDailyLimit: number;
    headerCreditsUsed: number | null;
    headerCreditsLeft: number | null;
    headerObservedAtUtc: string | null;
    quotaExhausted?: boolean;
    warningActive?: boolean;
    externalUsageCaveat: string;
    lastCallUtc: string | null;
  };
}

interface ZeroCostProviderMetalflow {
  status: string;
  keyConfigured: boolean;
  plan: string | null;
  lastSuccessfulUpdateUtc: string | null;
  subscriptionRestrictions: string | null;
  errorMessage: string | null;
  apiUsage: {
    totalUpstreamCalls: number;
    cacheHits: number;
    dedupedCalls: number;
    rateLimitHits: number;
    cachedHistoricalDays: number;
    appCallsToday?: number;
    appDailyLimit?: number;
    quotaExhausted?: boolean;
    warningActive?: boolean;
    externalUsageCaveat?: string;
    lastCallUtc: string | null;
  };
}

interface ZeroCostRssSnapshot {
  sourceType: 'FREE_PUBLIC_RSS';
  feedsConfigured: number;
  upstreamFetches: number;
  cacheHits: number;
  lastFetchUtc: string | null;
  cacheTtlSeconds: number;
}

interface ZeroCostStatusPayload {
  operatingMode: 'ZERO-COST';
  zeroCostModeActive: boolean;
  evaluatedAtUtc: string;
  policies: {
    userBillingDisabled: boolean;
    paymentGatewaysActive: boolean;
    automaticUpgradesBlocked: boolean;
    externalAiDisabled: boolean;
    firebaseRemoved?: boolean;
    cloudDatabaseActive?: boolean;
    localStorageOnly?: boolean;
    twelveDataWebSocketSuspended: boolean;
    silentPaidFallbackDisabled: boolean;
  };
  providers: {
    twelveData: ZeroCostProviderTwelveData;
    metalflow: ZeroCostProviderMetalflow;
    newsRss: ZeroCostRssSnapshot;
  };
  unavailableWithoutPayment: Array<{
    service: string;
    reason: string;
    fallback: string;
  }>;
  unverifiableBillingItems: string[];
}

function progressTone(used: number, limit: number, exhausted?: boolean): string {
  if (exhausted || (limit > 0 && used >= limit)) return 'bg-[#FF3366]';
  if (limit > 0 && used / limit >= 0.75) return 'bg-[#FFD700]';
  return 'bg-[#00E676]';
}

function statusPillClass(status: string, exhausted?: boolean): string {
  if (exhausted || status === 'RATE_LIMIT_REACHED' || status === 'AUTHENTICATION_FAILED') {
    return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35';
  }
  if (status === 'CONNECTED' || status === 'ACTIVE' || status === 'LOCAL_ONLY') {
    return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35';
  }
  if (status === 'LIMITED_ACCESS' || status === 'WARNING') {
    return 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35';
  }
  return 'bg-[#64748B]/20 text-[#CBD5E1] border-[#64748B]/40';
}

export function ZeroCostUsageMonitor() {
  const localStorageStatus = useArgonStore((s) => s.localStorageStatus);
  const localLastSavedUtc = useArgonStore((s) => s.localLastSavedUtc);
  const tradesCount = useArgonStore((s) => s.trades.length);
  const alertsCount = useArgonStore((s) => s.alerts.length);
  const cachedSeriesCount = useArgonStore((s) => Object.keys(s.seriesCache ?? {}).length);

  const [statusData, setStatusData] = useState<ZeroCostStatusPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/zero-cost/status');
      if (!res.ok) {
        throw new Error(`Zero-Cost status endpoint returned HTTP ${res.status}`);
      }
      const json = (await res.json()) as ZeroCostStatusPayload;
      setStatusData(json);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load server Zero-Cost usage snapshot.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const td = statusData?.providers.twelveData;
  const mf = statusData?.providers.metalflow;
  const rss = statusData?.providers.newsRss;

  const tdDailyUsed = td?.apiUsage.appCallsToday ?? 0;
  const tdDailyLimit = td?.apiUsage.appDailyLimit ?? 800;
  const mfDailyUsed = mf?.apiUsage.appCallsToday ?? 0;
  const mfDailyLimit = mf?.apiUsage.appDailyLimit ?? 50;

  const anyWarning = Boolean(
    td?.apiUsage.warningActive || mf?.apiUsage.warningActive
  );
  const anyExhausted = Boolean(
    td?.apiUsage.quotaExhausted || mf?.apiUsage.quotaExhausted
  );

  return (
    <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#00E676]" />
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              Zero-Cost Mode &amp; Usage Monitor
            </h2>
            <span className="px-2 py-0.5 rounded font-mono text-[10px] font-extrabold border bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40">
              MODE: ZERO-COST
            </span>
            <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold border bg-[#11CDEF]/10 text-[#11CDEF] border-[#11CDEF]/30">
              NO USER BILLING • NO AUTO-UPGRADES
            </span>
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            Enforces strict no-cost allowances, caches responses, halts requests when configured limits are reached, and runs all XAU/USD calculations and narratives locally.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshStatus()}
          disabled={loading}
          className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] disabled:opacity-50 border border-[#283548] text-xs font-bold text-[#F8FAFC] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#11CDEF] ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Refreshing...' : 'Refresh Usage'}</span>
        </button>
      </div>

      {/* Quota Exhausted / Approaching Limit Banner */}
      {(anyExhausted || anyWarning) && (
        <div
          className={`rounded-lg border px-3 py-2.5 text-xs flex items-start gap-2.5 ${
            anyExhausted
              ? 'bg-[#FF3366]/10 border-[#FF3366]/35 text-[#FDA4AF]'
              : 'bg-[#FFD700]/10 border-[#FFD700]/35 text-[#FDE68A]'
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold">
              {anyExhausted
                ? 'One or more no-cost quotas reached — additional upstream requests paused'
                : 'Approaching configured no-cost usage guardrail (>=75%)'}
            </div>
            <p className="text-[11px] opacity-90">
              Cached market data and local analytical calculations (Market Structure, S&amp;R, Liquidity, AMD, MTF, Risk Desk, Surveillance) remain active. No automatic paid upgrades or retries will occur.
            </p>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-[#FF3366]/35 bg-[#FF3366]/10 px-3 py-2 text-xs text-[#FDA4AF]">
          {errorMsg}
        </div>
      )}

      {/* Active Policy Safeguards Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[10px]">
        {[
          { label: 'User Billing', value: 'DISABLED (FREE)' },
          { label: 'Cloud Database', value: 'REMOVED (LOCAL)' },
          { label: 'External AI', value: 'REMOVED (LOCAL)' },
          { label: 'Analytics Engine', value: '100% LOCAL' },
          {
            label: 'Twelve Data WS',
            value: statusData?.policies.twelveDataWebSocketSuspended === false ? 'ENABLED' : 'SUSPENDED',
          },
          { label: 'Paid Fallback', value: 'DISABLED' },
        ].map((item) => (
          <div
            key={item.label}
            className="bg-[#090D1A] border border-[#1E293B] rounded-lg px-2.5 py-2"
          >
            <div className="text-[#64748B] font-bold uppercase tracking-wider">{item.label}</div>
            <div className="font-mono font-bold text-[#00E676] mt-0.5 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 shrink-0" />
              <span className="truncate">{item.value}</span>
            </div>
          </div>
        ))}
      </div>

      {/* 4 Provider & Infrastructure Usage Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* 1. Twelve Data REST */}
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-[#F8FAFC]">Twelve Data REST API</div>
              <div className="text-[10px] font-mono text-[#64748B]">
                {td?.apiUsage.plan ?? 'Basic (Free • 8 credits/min, 800/day)'}
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${statusPillClass(
                td?.status ?? 'DISCONNECTED',
                td?.apiUsage.quotaExhausted
              )}`}
            >
              {td?.apiUsage.quotaExhausted ? 'QUOTA PAUSED' : td?.status ?? 'UNLOADED'}
            </span>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[10px] font-mono text-[#CBD5E1]">
              <span>App Requests Today</span>
              <span>
                {tdDailyUsed} / {tdDailyLimit} (Min: {td?.apiUsage.appCallsLastMinute ?? 0}/
                {td?.apiUsage.appMinuteLimit ?? 8})
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#1E293B] overflow-hidden">
              <div
                className={`h-full transition-all ${progressTone(
                  tdDailyUsed,
                  tdDailyLimit,
                  td?.apiUsage.quotaExhausted
                )}`}
                style={{ width: `${Math.min(100, (tdDailyUsed / Math.max(1, tdDailyLimit)) * 100)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-[10px] font-mono text-[#94A3B8]">
            <div>
              Cache Hits: <span className="text-[#00E676] font-bold">{td?.apiUsage.cacheHits ?? 0}</span>
            </div>
            <div>
              Deduped: <span className="text-[#11CDEF] font-bold">{td?.apiUsage.dedupedCalls ?? 0}</span>
            </div>
            <div>
              429 Hits: <span className="text-[#FFD700] font-bold">{td?.apiUsage.rateLimitHits ?? 0}</span>
            </div>
          </div>

          <div className="text-[10px] text-[#64748B] space-y-0.5">
            <div>
              Provider Credit Headers:{' '}
              {td?.apiUsage.headerCreditsLeft !== null && td?.apiUsage.headerCreditsLeft !== undefined
                ? `${td.apiUsage.headerCreditsUsed ?? 0} used / ${td.apiUsage.headerCreditsLeft} left (${td.apiUsage.headerObservedAtUtc?.slice(11, 19) ?? ''} UTC)`
                : 'Not yet observed (awaiting live Twelve Data response)'}
            </div>
            <div>
              Last Update: {td?.lastSuccessfulUpdateUtc ?? 'No successful call yet'} • WebSocket:{' '}
              {td?.websocketSuspended !== false ? 'SUSPENDED' : 'ACTIVE'}
            </div>
          </div>
        </div>

        {/* 2. MetalflowAPI */}
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-[#F8FAFC]">MetalflowAPI (Spot &amp; D1 History)</div>
              <div className="text-[10px] font-mono text-[#64748B]">
                Plan: {mf?.plan ? mf.plan.toUpperCase() : 'Unverified (Free cap enforced)'}
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${statusPillClass(
                mf?.status ?? 'DISCONNECTED',
                mf?.apiUsage.quotaExhausted
              )}`}
            >
              {mf?.apiUsage.quotaExhausted ? 'QUOTA PAUSED' : mf?.status ?? 'IDLE'}
            </span>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[10px] font-mono text-[#CBD5E1]">
              <span>App Requests Today</span>
              <span>
                {mfDailyUsed} / {mfDailyLimit} configured daily cap
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#1E293B] overflow-hidden">
              <div
                className={`h-full transition-all ${progressTone(
                  mfDailyUsed,
                  mfDailyLimit,
                  mf?.apiUsage.quotaExhausted
                )}`}
                style={{ width: `${Math.min(100, (mfDailyUsed / Math.max(1, mfDailyLimit)) * 100)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-[10px] font-mono text-[#94A3B8]">
            <div>
              Cache Hits: <span className="text-[#00E676] font-bold">{mf?.apiUsage.cacheHits ?? 0}</span>
            </div>
            <div>
              Deduped: <span className="text-[#11CDEF] font-bold">{mf?.apiUsage.dedupedCalls ?? 0}</span>
            </div>
            <div>
              Cached Days:{' '}
              <span className="text-[#F8FAFC] font-bold">{mf?.apiUsage.cachedHistoricalDays ?? 0}</span>
            </div>
          </div>

          <div className="text-[10px] text-[#64748B] space-y-0.5">
            <div>Last Update: {mf?.lastSuccessfulUpdateUtc ?? 'No calls this session'}</div>
            <div>
              Paid endpoints (/timeframe, /ohlc) are never auto-upgraded; only free endpoints &amp; cache are used.
            </div>
          </div>
        </div>

        {/* 3. Local Deterministic Analytics & Free RSS Wire */}
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-[#F8FAFC] inline-flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[#11CDEF]" />
                <span>Local Analytical Engine &amp; Free RSS Wire</span>
              </div>
              <div className="text-[10px] font-mono text-[#64748B]">
                On-Device Modules 1–6, Macro Sentiment &amp; 8-Stage Commentary
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${statusPillClass(
                'LOCAL_ONLY'
              )}`}
            >
              100% LOCAL
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-[10px] font-mono text-[#94A3B8]">
            <div>
              RSS Feeds: <span className="text-[#F8FAFC] font-bold">{rss?.feedsConfigured ?? 3}</span>
            </div>
            <div>
              Cache Hits: <span className="text-[#00E676] font-bold">{rss?.cacheHits ?? 0}</span>
            </div>
            <div>
              Fetches: <span className="text-[#11CDEF] font-bold">{rss?.upstreamFetches ?? 0}</span>
            </div>
          </div>

          <p className="text-[10px] text-[#64748B] leading-snug">
            All structural analysis, macro sentiment scoring, and 8-stage trading narratives execute locally using deterministic rules with zero external AI API calls. Public RSS feeds are cached for {rss?.cacheTtlSeconds ?? 300}s.
          </p>
        </div>

        {/* 4. Local Browser Storage (100% Free, Zero Cloud Database) */}
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-[#F8FAFC] inline-flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-[#00E676]" />
                <span>Local Browser Storage (Zero Cloud DB)</span>
              </div>
              <div className="text-[10px] font-mono text-[#64748B]">
                Last Saved: {localLastSavedUtc ? `${localLastSavedUtc} UTC` : 'Ready'} • Zero Cloud Reads/Writes
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${statusPillClass(
                localStorageStatus === 'LOCAL_STORAGE_ACTIVE' ? 'LOCAL_ONLY' : 'WARNING'
              )}`}
            >
              {localStorageStatus === 'LOCAL_STORAGE_ACTIVE' ? '100% ON-DEVICE' : 'MEMORY ONLY'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-[10px] font-mono">
            <div className="bg-[#111827] border border-[#1E293B] rounded p-2">
              <div className="text-[#64748B]">Paper Trades</div>
              <div className="text-[#F8FAFC] font-bold">{tradesCount}</div>
            </div>
            <div className="bg-[#111827] border border-[#1E293B] rounded p-2">
              <div className="text-[#64748B]">Alerts</div>
              <div className="text-[#F8FAFC] font-bold">{alertsCount}</div>
            </div>
            <div className="bg-[#111827] border border-[#1E293B] rounded p-2">
              <div className="text-[#64748B]">Cached Series</div>
              <div className="text-[#F8FAFC] font-bold">{cachedSeriesCount}</div>
            </div>
          </div>

          <div className="text-[10px] text-[#64748B] leading-snug">
            All workspace data is stored strictly in local browser storage with zero cloud database charges, zero authentication servers, and zero per-operation quotas.
          </div>
        </div>
      </div>

      {/* 100% Free Local Persistence Summary */}
      <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-1.5">
        <div className="text-[11px] font-bold text-[#F8FAFC] inline-flex items-center gap-1.5">
          <HardDrive className="w-3.5 h-3.5 text-[#00E676]" />
          <span>100% On-Device Browser Storage (Zero Cloud Services &amp; Zero Billing)</span>
        </div>
        <p className="text-[11px] text-[#94A3B8] leading-snug">
          Paper-trading journal entries, custom price alerts, Risk Desk account parameters, manual S&amp;R levels, broker contract profiles, alert accuracy validation snapshots, entry-zone surveillance history, cached market series, and UI preferences stay strictly in local browser storage on your device.
        </p>
      </div>

      {/* Unavailable Paid Features & Unverifiable Billing Transparency */}
      {statusData && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2">
            <div className="font-bold text-[#F8FAFC] inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-[#FFD700]" />
              <span>Services Disabled / Unavailable Without Payment</span>
            </div>
            <ul className="space-y-1.5 text-[#94A3B8]">
              {statusData.unavailableWithoutPayment.map((item) => (
                <li key={item.service} className="leading-snug">
                  <span className="text-[#E2E8F0] font-semibold">{item.service}:</span> {item.reason}{' '}
                  <span className="text-[#11CDEF]">Fallback: {item.fallback}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2">
            <div className="font-bold text-[#F8FAFC] inline-flex items-center gap-1.5">
              <WifiOff className="w-3.5 h-3.5 text-[#FDA4AF]" />
              <span>Billing Configurations Unverifiable From App Code</span>
            </div>
            <ul className="space-y-1.5 text-[#94A3B8] list-disc pl-4">
              {statusData.unverifiableBillingItems.map((note) => (
                <li key={note} className="leading-snug">
                  {note}
                </li>
              ))}
            </ul>
            <p className="text-[10px] font-mono text-[#64748B] pt-1">
              Snapshot evaluated: {statusData.evaluatedAtUtc.replace('T', ' ').slice(0, 19)} UTC — Displayed counters are app-observed usage, never official billing invoices.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

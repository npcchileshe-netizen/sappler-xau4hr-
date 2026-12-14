import { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Download,
  FileCode2,
  FileText,
  KeyRound,
  PauseCircle,
  RefreshCw,
  SearchCheck,
  Server,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';
import { TIMEFRAME_SPECS } from '../../types/argon';
import { formatRawPrice } from '../../engine/calculations';
import { evaluateMarketDataAlignment } from '../../engine/marketSnapshot';
import { deriveMarketApiStatus } from '../../utils/safeData';
import { formatZambiaCat } from '../../utils/timezone';

interface RestDiagInstrument {
  symbol: string;
  status:
    | 'UNCHECKED'
    | 'AVAILABLE'
    | 'AUTH_FAILED'
    | 'PLAN_RESTRICTED'
    | 'SYMBOL_ERROR'
    | 'RATE_LIMITED'
    | 'NETWORK_ERROR';
  httpStatus: number | null;
  price: number | null;
  providerMessage: string | null;
  checkedAtUtc: string | null;
}

interface RestDiagnosticsReport {
  provider: 'Twelve Data';
  mode: 'REST_ONLY';
  websocketStatus: 'SUSPENDED' | 'ENABLED';
  apiKeyConfigured: 'YES' | 'NO';
  keyValidation: {
    configured: boolean;
    secretName: string;
    statusLine?: string;
    checks: {
      present: boolean;
      nonEmptyString: boolean;
      trimmedLength: number;
      hadSurroundingWhitespace: boolean;
      hadNewlineCharacters: boolean;
      hadInternalWhitespace: boolean;
      hadSurroundingQuotes: boolean;
      containsHttpUrlPattern: boolean;
      containsKeyValueOrHeaderPrefix: boolean;
      sha256FingerprintPrefix: string | null;
      structuralNotes: string[];
    };
    errorMessage?: string | null;
    checkedAtUtc?: string;
  };
  replaceKeyInstructions: string | null;
  restAuthentication: {
    status: 'SUCCESS' | 'FAILED' | 'NOT_TESTED';
    classification: string | null;
    symbolTested: string;
    httpStatus: number | null;
    latencyMs: number | null;
    authMethodUsed: string | null;
    summary: string;
    providerMessage: string | null;
    testedAtUtc: string | null;
  };
  currentPriceRetrieval: {
    status: 'SUCCESS' | 'FAILED' | 'NOT_TESTED';
    verifiedAvailableCount: number;
    xauUsdPrice: number | null;
    xauUsdStatus: string;
    xauUsdMessage: string | null;
  };
  historicalCandleRetrieval: {
    status: 'SUCCESS' | 'FAILED' | 'NOT_TESTED';
    verifiedTimeframes: string[];
    cachedSeriesCount: number;
    cachedCandlesTotal: number;
    restrictedTimeframes: Record<string, string>;
  };
  availableInstruments: RestDiagInstrument[];
  remainingUsage: {
    plan: string | null;
    headerCreditsUsed: number | null;
    headerCreditsLeft: number | null;
    headerObservedAtUtc: string | null;
    appCallsLastMinute: number;
    appMinuteLimit: number;
    appCallsToday: number;
    appDailyLimit: number;
    totalUpstreamCalls: number;
    cacheHits: number;
    dedupedCalls: number;
    rateLimitHits: number;
    externalUsageCaveat: string;
  };
  lastSuccessfulRequest: {
    endpoint: string;
    symbol: string | null;
    httpStatus: number;
    latencyMs: number;
    atUtc: string;
  } | null;
  lastError: {
    category: string;
    httpStatus: number | null;
    message: string;
    endpoint: string;
    symbol: string | null;
    atUtc: string;
  } | null;
  generatedAtUtc: string;
}

export function DataSourcesStatusPanel() {
  const providerStatus = useArgonStore((s) => s.providerStatus);
  const connectionState = useArgonStore((s) => s.connectionState);
  const selectedSymbol = useArgonStore((s) => s.selectedSymbol);
  const selectedTimeframe = useArgonStore((s) => s.selectedTimeframe);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const instruments = useArgonStore((s) => s.instruments);
  const riskSettings = useArgonStore((s) => s.riskSettings);
  const updateRiskSettings = useArgonStore((s) => s.updateRiskSettings);
  const fetchProviderStatus = useArgonStore((s) => s.fetchProviderStatus);
  const refreshPrimaryXau = useArgonStore((s) => s.refreshPrimaryXau);

  const [refreshing, setRefreshing] = useState(false);
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);
  const [activeDiagTab, setActiveDiagTab] = useState<'REST_API' | 'PROVIDERS' | 'ARCHIVE'>('REST_API');
  const [restDiag, setRestDiag] = useState<RestDiagnosticsReport | null>(null);
  const [restDiagLoading, setRestDiagLoading] = useState(false);
  const [restDiagAction, setRestDiagAction] = useState<'IDLE' | 'AUTH' | 'INSTRUMENTS'>('IDLE');
  const [restDiagError, setRestDiagError] = useState<string | null>(null);

  const metalflow = providerStatus?.metalflow;
  const twelveData = providerStatus?.twelveData;

  const currentInstrument = useMemo(
    () => instruments.find((i) => i.symbol === selectedSymbol) ?? instruments[0],
    [instruments, selectedSymbol]
  );

  const currentInterval = TIMEFRAME_SPECS[selectedTimeframe].apiInterval;
  const currentSeries = seriesCache[`${selectedSymbol}_${currentInterval}`];

  const feedAlignment = useMemo(() => {
    const latestCandle = currentSeries?.candles?.length
      ? currentSeries.candles[currentSeries.candles.length - 1]
      : null;
    const primaryPrice = latestCandle?.close ?? connectionState.latestClose ?? null;
    return evaluateMarketDataAlignment({
      symbol: selectedSymbol,
      primarySource: 'Twelve Data REST',
      primaryPrice,
      primaryTimestampUtc: latestCandle?.datetimeUtc ?? null,
      primaryTimestampCat: latestCandle?.timestamp
        ? formatZambiaCat(latestCandle.timestamp, false)
        : null,
      latestCandleIsComplete: latestCandle ? latestCandle.isComplete !== false : null,
      secondarySource: 'MetalflowAPI (Standby)',
      secondaryPrice:
        selectedSymbol === 'XAU/USD' && typeof metalflow?.goldReferencePrice === 'number'
          ? metalflow.goldReferencePrice
          : null,
      secondaryTimestampUtc: metalflow?.goldQuoteTimestampUtc ?? null,
      secondaryDelaySeconds: metalflow?.delaySeconds ?? null,
      externalBrokerSource: riskSettings.externalBrokerLabel ?? 'MT5 Broker Reference',
      externalBrokerPrice:
        selectedSymbol === 'XAU/USD' ? riskSettings.externalBrokerPrice ?? null : null,
      thresholdPrice: riskSettings.brokerDiscrepancyThreshold ?? 5.0,
    });
  }, [currentSeries, connectionState.latestClose, selectedSymbol, metalflow, riskSettings]);

  const loadRestDiagnostics = useCallback(
    async (opts?: { runAuth?: boolean; probeInstruments?: boolean }) => {
      setRestDiagLoading(true);
      setRestDiagAction(opts?.probeInstruments ? 'INSTRUMENTS' : opts?.runAuth ? 'AUTH' : 'IDLE');
      setRestDiagError(null);
      try {
        const params = new URLSearchParams();
        if (opts?.runAuth) params.set('runAuth', '1');
        if (opts?.probeInstruments) params.set('probeInstruments', '1');
        const qs = params.toString();
        const res = await fetch(`/api/twelvedata/rest-diagnostics${qs ? `?${qs}` : ''}`);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as RestDiagnosticsReport;
        setRestDiag(json);
        if (opts?.runAuth || opts?.probeInstruments) {
          await fetchProviderStatus();
        }
      } catch (err) {
        setRestDiagError(err instanceof Error ? err.message : 'Unable to fetch REST diagnostics.');
      } finally {
        setRestDiagLoading(false);
        setRestDiagAction('IDLE');
      }
    },
    [fetchProviderStatus]
  );

  useEffect(() => {
    if (diagnosticsExpanded && !restDiag && !restDiagLoading) {
      void loadRestDiagnostics();
    }
  }, [diagnosticsExpanded, restDiag, restDiagLoading, loadRestDiagnostics]);

  const handleManualSync = async () => {
    setRefreshing(true);
    try {
      await Promise.all([fetchProviderStatus(), refreshPrimaryXau(true), loadRestDiagnostics()]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportDiagnosticsJson = () => {
    const payload = {
      exportedAtUtc: new Date().toISOString(),
      selectedSymbol,
      selectedTimeframe,
      activeProvider: connectionState.provider,
      fallbackUsed: connectionState.fallbackUsed,
      fallbackReason: connectionState.fallbackReason,
      dataGranularity: connectionState.dataGranularity,
      providerStatus,
      restDiagnostics: restDiag,
      currentSeriesSummary: currentSeries
        ? {
            provider: currentSeries.provider,
            dataGranularity: currentSeries.dataGranularity,
            barCount: currentSeries.candles.length,
            fetchedAtUtc: currentSeries.fetchedAtUtc,
            firstBar: currentSeries.candles[0] ?? null,
            lastBar: currentSeries.candles[currentSeries.candles.length - 1] ?? null,
          }
        : null,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sappler-twelvedata-rest-diagnostics-${selectedSymbol.replace('/', '-')}-${selectedTimeframe}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportDiagnosticsMarkdown = () => {
    const lines: string[] = [
      `# SAPPLER Twelve Data REST-Only Diagnostic Report`,
      `- **Generated (UTC)**: ${new Date().toISOString()}`,
      `- **Instrument**: ${selectedSymbol} (${currentInstrument.name})`,
      `- **Active Timeframe**: ${selectedTimeframe} (${currentInterval})`,
      `- **Active Provider**: ${connectionState.provider}`,
      `- **WebSocket Status**: ${restDiag?.websocketStatus ?? (twelveData?.websocketSuspended ? 'SUSPENDED' : 'ENABLED')}`,
      `- **API Key Configured**: ${restDiag?.apiKeyConfigured ?? (twelveData?.keyConfigured ? 'YES' : 'NO')}`,
      `- **REST Authentication**: ${restDiag?.restAuthentication.status ?? 'NOT_TESTED'} (${restDiag?.restAuthentication.summary ?? '—'})`,
      ``,
      `## 1. Provider Status Telemetry`,
      `| Provider | Status | Configured | Upstream Calls | Cache Hits | Rate Limits | Last Update (UTC) | Error |`,
      `|---|---|---|---|---|---|---|---|`,
      `| Twelve Data (REST) | ${twelveData?.status ?? 'N/A'} | ${twelveData?.keyConfigured ? 'YES' : 'NO'} | ${twelveData?.apiUsage.totalUpstreamCalls ?? 0} | ${twelveData?.apiUsage.cacheHits ?? 0} | ${twelveData?.apiUsage.rateLimitHits ?? 0} | ${twelveData?.lastSuccessfulUpdateUtc ?? '—'} | ${twelveData?.errorMessage ?? 'None'} |`,
      `| MetalflowAPI | ${metalflow?.status ?? 'N/A'} | ${metalflow?.keyConfigured ? 'YES' : 'NO'} | ${metalflow?.apiUsage.totalUpstreamCalls ?? 0} | ${metalflow?.apiUsage.cacheHits ?? 0} | ${metalflow?.apiUsage.rateLimitHits ?? 0} | ${metalflow?.lastSuccessfulUpdateUtc ?? '—'} | ${metalflow?.errorMessage ?? 'None'} |`,
      ``,
      `## 2. Active Series Archive (${selectedSymbol} ${selectedTimeframe})`,
      `- **Candles in Memory**: ${currentSeries?.candles.length ?? 0}`,
      `- **Series Provider**: ${currentSeries?.provider ?? connectionState.provider}`,
      ``,
      `| # | UTC Timestamp | Open | High | Low | Close | Volume | Provider |`,
      `|---|---|---|---|---|---|---|---|`,
      ...(currentSeries?.candles.slice(-15).map((c, idx) =>
        `| ${idx + 1} | ${c.datetimeUtc ?? new Date(c.timestamp).toISOString()} | ${formatRawPrice(c.open, currentInstrument.decimalPlaces)} | ${formatRawPrice(c.high, currentInstrument.decimalPlaces)} | ${formatRawPrice(c.low, currentInstrument.decimalPlaces)} | ${formatRawPrice(c.close, currentInstrument.decimalPlaces)} | ${c.volume} | ${c.provider ?? currentSeries.provider ?? 'N/A'} |`
      ) ?? ['| — | No bars loaded | — | — | — | — | — | — |']),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sappler-twelvedata-rest-report-${selectedSymbol.replace('/', '-')}-${selectedTimeframe}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const apiStatus = deriveMarketApiStatus(
    connectionState,
    seriesCache ?? {},
    selectedSymbol,
    selectedTimeframe
  );
  const activeProviderLabel = connectionState.provider || 'Twelve Data';
  const isHealthyConnected =
    apiStatus.operationalLabel === 'LIVE DATA' || apiStatus.operationalLabel === 'DELAYED DATA';

  const freshnessLabel = apiStatus.lastUpdatedEpochMs
    ? `${apiStatus.operationalLabel} · ${formatZambiaCat(apiStatus.lastUpdatedEpochMs, false)}`
    : apiStatus.operationalLabel;

  const formatUtcDisplay = (raw?: string | null, fallback = 'Not Synced') => {
    if (!raw) return fallback;
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    }
    return raw.endsWith('UTC') ? raw : `${raw} UTC`;
  };

  const lastUpdateTimeStr = formatUtcDisplay(connectionState.lastUpdatedUtc, 'Not Synced');

  const hasProviderNotice =
    twelveData?.status === 'AUTHENTICATION_FAILED' ||
    twelveData?.status === 'RATE_LIMIT_REACHED' ||
    Boolean(connectionState.errorMessage);

  const renderStatusBadge = (status?: string) => {
    switch (status) {
      case 'CONNECTED':
      case 'SUCCESS':
      case 'AVAILABLE':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#00E676]/15 border border-[#00E676]/40 text-[#00E676] text-[10px] font-mono font-bold">
            <CheckCircle2 className="w-3 h-3" />
            {status}
          </span>
        );
      case 'RATE_LIMIT_REACHED':
      case 'RATE_LIMITED':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FFD700]/15 border border-[#FFD700]/40 text-[#FFD700] text-[10px] font-mono font-bold">
            <Clock className="w-3 h-3" />
            RATE LIMITED
          </span>
        );
      case 'AUTHENTICATION_FAILED':
      case 'AUTH_FAILED':
      case 'FAILED':
      case 'LIMITED_ACCESS':
      case 'PLAN_RESTRICTED':
      case 'SYMBOL_ERROR':
      case 'NETWORK_ERROR':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FF3366]/15 border border-[#FF3366]/40 text-[#FF3366] text-[10px] font-mono font-bold">
            <ShieldAlert className="w-3 h-3" />
            {status}
          </span>
        );
      case 'SUSPENDED':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#64748B]/20 border border-[#64748B]/40 text-[#CBD5E1] text-[10px] font-mono font-bold">
            <PauseCircle className="w-3 h-3" />
            SUSPENDED
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#64748B]/20 border border-[#64748B]/40 text-[#94A3B8] text-[10px] font-mono font-bold">
            <WifiOff className="w-3 h-3" />
            {status || 'NOT_TESTED'}
          </span>
        );
    }
  };

  return (
    <div className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
      {/* LEVEL 1: CLEAN MAIN VIEW */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#11CDEF]/10 border border-[#11CDEF]/30 flex items-center justify-center">
            <Database className="w-4 h-4 text-[#11CDEF]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Market Data Feed Status
              </h3>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                  isHealthyConnected
                    ? 'bg-[#00E676]/15 border-[#00E676]/40 text-[#00E676]'
                    : twelveData?.status === 'AUTHENTICATION_FAILED'
                      ? 'bg-[#FF3366]/15 border-[#FF3366]/40 text-[#FF3366]'
                      : 'bg-[#FFD700]/15 border-[#FFD700]/40 text-[#FFD700]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isHealthyConnected
                      ? 'bg-[#00E676]'
                      : twelveData?.status === 'AUTHENTICATION_FAILED'
                        ? 'bg-[#FF3366]'
                        : 'bg-[#FFD700]'
                  }`}
                />
                {isHealthyConnected
                  ? 'REST CONNECTED'
                  : twelveData?.status === 'AUTHENTICATION_FAILED'
                    ? 'REST AUTH FAILED'
                    : 'REST STANDBY'}
              </span>
            </div>
            <p className="text-[11px] text-[#94A3B8]">
              Twelve Data REST-Only Mode • WebSocket Suspended ({activeProviderLabel})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#283548] text-[11px] font-bold text-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#11CDEF] ${refreshing ? 'animate-spin' : ''}`} />
            <span>Sync Feed</span>
          </button>

          <button
            type="button"
            onClick={() => setDiagnosticsExpanded((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
              diagnosticsExpanded
                ? 'bg-[#5E72E4]/20 border-[#5E72E4]/50 text-[#F8FAFC]'
                : 'bg-[#090D1A] border-[#283548] text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <Server className="w-3.5 h-3.5 text-[#11CDEF]" />
            <span>Data Diagnostics</span>
            {diagnosticsExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* 6 Summary Cells */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            Active Provider
          </div>
          <div className="text-xs font-mono font-extrabold text-[#11CDEF] mt-0.5 truncate">
            {activeProviderLabel}
          </div>
        </div>

        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            Connection Status
          </div>
          <div
            className={`text-xs font-mono font-extrabold mt-0.5 ${
              isHealthyConnected
                ? 'text-[#00E676]'
                : twelveData?.status === 'AUTHENTICATION_FAILED'
                  ? 'text-[#FF3366]'
                  : 'text-[#FFD700]'
            }`}
          >
            {twelveData?.status === 'AUTHENTICATION_FAILED'
              ? 'AUTH FAILED'
              : connectionState.status}
          </div>
        </div>

        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            Last Valid Update
          </div>
          <div className="text-xs font-mono font-bold text-[#F8FAFC] mt-0.5">
            {lastUpdateTimeStr}
          </div>
        </div>

        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            Data Freshness
          </div>
          <div
            className={`text-xs font-mono font-bold mt-0.5 ${
              apiStatus.operationalLabel === 'LIVE DATA'
                ? 'text-[#00E676]'
                : apiStatus.operationalLabel === 'CONNECTION ERROR'
                  ? 'text-[#FF3366]'
                  : apiStatus.operationalLabel === 'HISTORICAL DATA'
                    ? 'text-[#11CDEF]'
                    : 'text-[#FFD700]'
            }`}
          >
            {freshnessLabel}
          </div>
        </div>

        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            Current Asset
          </div>
          <div className="text-xs font-mono font-extrabold text-[#FFD700] mt-0.5">
            {selectedSymbol}
          </div>
        </div>

        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            Current Timeframe
          </div>
          <div className="text-xs font-mono font-extrabold text-[#F8FAFC] mt-0.5">
            {selectedTimeframe} ({currentInterval})
          </div>
        </div>
      </div>

      {/* Explicit Dual-Provider & MT5 Broker Alignment (Strictly Separate, Never Blended) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-2 text-[11px] font-mono">
        <div className="rounded-lg border border-[#11CDEF]/30 bg-[#090D1A] px-3 py-2 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase text-[#11CDEF]">
              Twelve Data (Primary REST)
            </span>
            <span
              className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                feedAlignment.primaryCandleStatus === 'COMPLETED'
                  ? 'border-[#00E676]/35 bg-[#00E676]/10 text-[#00E676]'
                  : feedAlignment.primaryCandleStatus === 'FORMING'
                    ? 'border-[#FFD700]/35 bg-[#FFD700]/10 text-[#FFD700]'
                    : 'border-[#334155] text-[#94A3B8]'
              }`}
            >
              BAR: {feedAlignment.primaryCandleStatus}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[#CBD5E1]">
              {selectedSymbol}:{' '}
              <strong className="text-[#F8FAFC]">
                {feedAlignment.primaryPrice !== null
                  ? formatRawPrice(feedAlignment.primaryPrice, currentInstrument?.decimalPlaces ?? 2)
                  : 'Unavailable'}
              </strong>
            </span>
            <span className="text-[10px] text-[#94A3B8] tabular-nums">
              {currentSeries?.candles?.length
                ? `${currentSeries.candles[currentSeries.candles.length - 1].datetimeUtc ?? '—'} UTC (${formatZambiaCat(currentSeries.candles[currentSeries.candles.length - 1].timestamp, false)})`
                : lastUpdateTimeStr}
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-[#FFD700]/30 bg-[#090D1A] px-3 py-2 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase text-[#FFD700]">
              MetalflowAPI (Standby · Not Mixed)
            </span>
            {feedAlignment.feedDiffPrice !== null && (
              <span className="text-[10px] text-[#94A3B8] tabular-nums">
                Δ {feedAlignment.feedDiffPrice >= 0 ? '+' : ''}
                {feedAlignment.feedDiffPrice.toFixed(2)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[#CBD5E1]">
              XAU/USD Ref:{' '}
              <strong className="text-[#F8FAFC]">
                {typeof metalflow?.goldReferencePrice === 'number'
                  ? formatRawPrice(metalflow.goldReferencePrice, 2)
                  : 'Unavailable'}
              </strong>
            </span>
            <span className="text-[10px] text-[#FFD700] tabular-nums">
              {metalflow?.goldQuoteTimestampUtc
                ? `${metalflow.goldQuoteTimestampUtc.slice(0, 16).replace('T', ' ')} UTC`
                : 'No ref timestamp'}{' '}
              ·{' '}
              {typeof metalflow?.delaySeconds === 'number' && metalflow.delaySeconds > 60
                ? `DELAYED (${(metalflow.delaySeconds / 3600).toFixed(1)}h)`
                : metalflow?.plan === 'free'
                  ? 'Free Spot/Daily'
                  : 'Standby'}
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-[#283548] bg-[#090D1A] px-3 py-2 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase text-[#CBD5E1]">
              {feedAlignment.externalBrokerSource} (Comparison)
            </span>
            {feedAlignment.brokerDiffPrice !== null && (
              <span
                className={`text-[10px] font-bold tabular-nums ${
                  feedAlignment.hasBrokerDiscrepancyWarning ? 'text-[#FF3366]' : 'text-[#00E676]'
                }`}
              >
                Spread: {feedAlignment.brokerDiffPrice >= 0 ? '+' : ''}
                {feedAlignment.brokerDiffPrice.toFixed(2)} (Max ±${feedAlignment.thresholdPrice.toFixed(2)})
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              step="0.01"
              placeholder="MT5 Quote e.g. 3705.20"
              aria-label="External MT5 broker quote"
              value={riskSettings.externalBrokerPrice ?? ''}
              onChange={(e) => {
                const v = e.target.value.trim();
                void updateRiskSettings({
                  externalBrokerPrice: v === '' ? undefined : Number(v),
                });
              }}
              className="w-full h-7 px-2 rounded bg-[#111827] border border-[#283548] text-[11px] font-mono text-[#F8FAFC] focus:outline-none focus:border-[#11CDEF]"
            />
            <input
              type="number"
              step="0.5"
              min="0.5"
              title="Discrepancy threshold ($)"
              aria-label="Feed discrepancy threshold"
              value={riskSettings.brokerDiscrepancyThreshold ?? 5.0}
              onChange={(e) =>
                void updateRiskSettings({
                  brokerDiscrepancyThreshold: Math.max(0.5, Number(e.target.value) || 5.0),
                })
              }
              className="w-20 h-7 px-2 rounded bg-[#111827] border border-[#283548] text-[11px] font-mono text-[#FFD700] focus:outline-none focus:border-[#FFD700]"
            />
          </div>
        </div>
      </div>

      {feedAlignment.hasAnyWarning && feedAlignment.warningMessage && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-[#FFD700]/10 border border-[#FFD700]/40 text-[11px] text-[#FDE68A]">
          <AlertTriangle className="w-4 h-4 text-[#FFD700] shrink-0 mt-0.5" />
          <div>
            <strong className="text-[#FFD700] font-mono uppercase mr-1.5">
              Feed Alignment Warning:
            </strong>
            <span>{feedAlignment.warningMessage}</span>
          </div>
        </div>
      )}

      {/* Non-Intrusive Auth / Rate Limit Notification Bar */}
      {hasProviderNotice && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#FF3366]/10 border border-[#FF3366]/30 text-[11px]">
          <div className="flex items-center gap-2 text-[#F8FAFC]">
            <AlertTriangle className="w-3.5 h-3.5 text-[#FF3366] shrink-0" />
            <span>
              <strong className="text-[#FF3366]">
                {twelveData?.status === 'AUTHENTICATION_FAILED'
                  ? 'Twelve Data REST Authentication Rejected:'
                  : twelveData?.status === 'RATE_LIMIT_REACHED'
                    ? 'Twelve Data Rate Limit Reached:'
                    : 'Market Data Notice:'}
              </strong>{' '}
              <span className="text-[#CBD5E1]">
                {twelveData?.errorMessage ?? connectionState.errorMessage}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setDiagnosticsExpanded(true);
              setActiveDiagTab('REST_API');
            }}
            className="font-mono text-[10px] font-bold text-[#11CDEF] hover:underline cursor-pointer"
          >
            Inspect REST Diagnostics →
          </button>
        </div>
      )}

      {/* EXPANDABLE "DATA DIAGNOSTICS" SECTION */}
      {diagnosticsExpanded && (
        <div className="pt-3 border-t border-[#1E293B] space-y-3">
          {/* Sub-Navigation & Export Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveDiagTab('REST_API');
                  if (!restDiag) void loadRestDiagnostics();
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  activeDiagTab === 'REST_API'
                    ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                    : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                <KeyRound className="w-3 h-3 text-[#11CDEF]" />
                <span>REST API Diagnostics</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveDiagTab('PROVIDERS')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  activeDiagTab === 'PROVIDERS'
                    ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                    : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                Provider Telemetry
              </button>
              <button
                type="button"
                onClick={() => setActiveDiagTab('ARCHIVE')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  activeDiagTab === 'ARCHIVE'
                    ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                    : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                <Archive className="w-3 h-3 text-[#FFD700]" />
                <span>Historical OHLC Archive ({currentSeries?.candles.length ?? 0})</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportDiagnosticsJson}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[10px] font-mono font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                title="Download JSON Diagnostic Snapshot"
              >
                <FileCode2 className="w-3 h-3 text-[#11CDEF]" />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                onClick={handleExportDiagnosticsMarkdown}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-[10px] font-mono font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                title="Download Markdown Diagnostic Report"
              >
                <FileText className="w-3 h-3 text-[#00E676]" />
                <span>Export Report (.MD)</span>
              </button>
            </div>
          </div>

          {/* TAB 1: STRUCTURED TWELVE DATA REST API DIAGNOSTICS (CREDIT-SAFE) */}
          {activeDiagTab === 'REST_API' && (
            <div className="bg-[#090D1A] border border-[#283548] rounded-lg p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#11CDEF]">
                      Twelve Data REST API Diagnostics
                    </span>
                    {renderStatusBadge(restDiag?.websocketStatus ?? 'SUSPENDED')}
                  </div>
                  <p className="text-[10px] text-[#94A3B8] mt-0.5">
                    WebSocket development temporarily suspended • Credits tracked from response headers + app-local counters (no unnecessary /api_usage calls)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void loadRestDiagnostics()}
                    disabled={restDiagLoading}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111827] hover:bg-[#1E293B] border border-[#283548] text-[10px] font-mono font-bold text-[#CBD5E1] cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${restDiagLoading && restDiagAction === 'IDLE' ? 'animate-spin' : ''}`} />
                    <span>Refresh Snapshot</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadRestDiagnostics({ runAuth: true })}
                    disabled={restDiagLoading}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#11CDEF]/15 hover:bg-[#11CDEF]/25 border border-[#11CDEF]/40 text-[10px] font-mono font-bold text-[#11CDEF] cursor-pointer disabled:opacity-50"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>
                      {restDiagAction === 'AUTH' ? 'Testing AAPL Auth...' : 'Verify REST Auth (AAPL)'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadRestDiagnostics({ probeInstruments: true })}
                    disabled={restDiagLoading || restDiag?.restAuthentication.status !== 'SUCCESS'}
                    title={
                      restDiag?.restAuthentication.status !== 'SUCCESS'
                        ? 'Disabled until REST authentication returns HTTP 200'
                        : 'Individually test AAPL, EUR/USD, XAU/USD, XAG/USD, BTC/USD'
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#00E676]/15 hover:bg-[#00E676]/25 border border-[#00E676]/40 text-[10px] font-mono font-bold text-[#00E676] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <SearchCheck className="w-3 h-3" />
                    <span>
                      {restDiagAction === 'INSTRUMENTS' ? 'Checking Symbols...' : 'Check Instruments'}
                    </span>
                  </button>
                </div>
              </div>

              {restDiagError && (
                <div className="px-3 py-2 rounded bg-[#FF3366]/10 border border-[#FF3366]/30 text-[11px] font-mono text-[#FF3366]">
                  Failed to load REST diagnostics: {restDiagError}
                </div>
              )}

              {restDiag && (
                <>
                  {/* Status Summary Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="bg-[#111827] border border-[#1E293B] rounded-lg p-2.5">
                      <div className="text-[9px] uppercase text-[#64748B] font-bold">
                        API Key Configured
                      </div>
                      <div
                        className={`font-mono font-extrabold mt-0.5 ${
                          restDiag.apiKeyConfigured === 'YES' ? 'text-[#00E676]' : 'text-[#FF3366]'
                        }`}
                      >
                        {restDiag.apiKeyConfigured} ({restDiag.keyValidation.checks?.trimmedLength ?? 0} chars)
                      </div>
                    </div>

                    <div className="bg-[#111827] border border-[#1E293B] rounded-lg p-2.5">
                      <div className="text-[9px] uppercase text-[#64748B] font-bold">
                        REST Authentication
                      </div>
                      <div className="mt-1">{renderStatusBadge(restDiag.restAuthentication.status)}</div>
                    </div>

                    <div className="bg-[#111827] border border-[#1E293B] rounded-lg p-2.5">
                      <div className="text-[9px] uppercase text-[#64748B] font-bold">
                        Current Price Retrieval
                      </div>
                      <div className="mt-1">{renderStatusBadge(restDiag.currentPriceRetrieval.status)}</div>
                    </div>

                    <div className="bg-[#111827] border border-[#1E293B] rounded-lg p-2.5">
                      <div className="text-[9px] uppercase text-[#64748B] font-bold">
                        Historical Candles
                      </div>
                      <div className="mt-1">
                        {renderStatusBadge(restDiag.historicalCandleRetrieval.status)}
                      </div>
                    </div>
                  </div>

                  {/* Auth Detail & Opaque Key Inspection (Never exposes any characters of the key) */}
                  <div className="bg-[#111827] border border-[#1E293B] rounded-lg p-2.5 space-y-1.5 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#F8FAFC]">
                        Authentication Evidence ({restDiag.restAuthentication.symbolTested})
                      </span>
                      <span className="font-mono text-[10px] text-[#94A3B8]">
                        HTTP {restDiag.restAuthentication.httpStatus ?? '—'} •{' '}
                        {restDiag.restAuthentication.latencyMs !== null
                          ? `${restDiag.restAuthentication.latencyMs}ms`
                          : '—'}{' '}
                        • {restDiag.restAuthentication.authMethodUsed ?? 'Pending'}
                      </span>
                    </div>
                    <p className="font-mono text-[10px] text-[#CBD5E1]">
                      {restDiag.restAuthentication.summary}
                    </p>
                    {restDiag.restAuthentication.providerMessage && (
                      <p className="font-mono text-[10px] text-[#FFD700]">
                        Provider Response: {restDiag.restAuthentication.providerMessage}
                      </p>
                    )}
                    {(restDiag.keyValidation.checks?.structuralNotes?.length ?? 0) > 0 && (
                      <div className="pt-1 border-t border-[#1E293B] space-y-1">
                        <div className="text-[10px] font-bold text-[#FFD700]">
                          Opaque Secret Inspection (No secret characters revealed):
                        </div>
                        {(restDiag.keyValidation.checks?.structuralNotes ?? []).map((note, idx) => (
                          <div key={idx} className="font-mono text-[10px] text-[#CBD5E1]">
                            • {note}
                          </div>
                        ))}
                      </div>
                    )}
                    {restDiag.replaceKeyInstructions && (
                      <div className="mt-1.5 p-2 rounded bg-[#FF3366]/10 border border-[#FF3366]/30 text-[10px] text-[#F8FAFC]">
                        <strong className="text-[#FF3366]">Action Required:</strong>{' '}
                        {restDiag.replaceKeyInstructions}
                      </div>
                    )}
                  </div>

                  {/* Usage & Quota (Header-First + App-Local Tracking) */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                    <div className="bg-[#111827] border border-[#1E293B] rounded-lg p-2.5 space-y-1.5 text-[11px]">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#11CDEF]">
                        Remaining Usage &amp; Credit Governor
                      </div>
                      <div className="grid grid-cols-2 gap-2 font-mono text-[10px]">
                        <div>
                          <span className="text-[#64748B]">Header Credits Used/Left:</span>{' '}
                          <span className="text-[#F8FAFC] font-bold">
                            {restDiag.remainingUsage.headerCreditsUsed ?? '—'} /{' '}
                            {restDiag.remainingUsage.headerCreditsLeft ?? '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">App Calls (1m):</span>{' '}
                          <span className="text-[#F8FAFC] font-bold">
                            {restDiag.remainingUsage.appCallsLastMinute}/
                            {restDiag.remainingUsage.appMinuteLimit}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">App Calls (Today):</span>{' '}
                          <span className="text-[#F8FAFC] font-bold">
                            {restDiag.remainingUsage.appCallsToday}/
                            {restDiag.remainingUsage.appDailyLimit}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">Cache / Deduped:</span>{' '}
                          <span className="text-[#00E676] font-bold">
                            {restDiag.remainingUsage.cacheHits} / {restDiag.remainingUsage.dedupedCalls}
                          </span>
                        </div>
                      </div>
                      <p className="text-[9px] text-[#64748B] leading-snug">
                        {restDiag.remainingUsage.externalUsageCaveat}
                      </p>
                    </div>

                    <div className="bg-[#111827] border border-[#1E293B] rounded-lg p-2.5 space-y-1.5 text-[10px] font-mono">
                      <div className="text-[10px] font-sans font-extrabold uppercase tracking-wider text-[#FFD700]">
                        Last Request &amp; Error Telemetry
                      </div>
                      <div>
                        <span className="text-[#64748B]">Last Successful:</span>{' '}
                        {restDiag.lastSuccessfulRequest ? (
                          <span className="text-[#00E676]">
                            {restDiag.lastSuccessfulRequest.endpoint} (
                            {restDiag.lastSuccessfulRequest.symbol ?? 'n/a'}) • HTTP{' '}
                            {restDiag.lastSuccessfulRequest.httpStatus} •{' '}
                            {restDiag.lastSuccessfulRequest.latencyMs}ms @{' '}
                            {new Date(restDiag.lastSuccessfulRequest.atUtc).toLocaleTimeString()}
                          </span>
                        ) : (
                          <span className="text-[#94A3B8]">None yet</span>
                        )}
                      </div>
                      <div>
                        <span className="text-[#64748B]">Last Error:</span>{' '}
                        {restDiag.lastError ? (
                          <span className="text-[#FF3366]">
                            [{restDiag.lastError.category}] HTTP{' '}
                            {restDiag.lastError.httpStatus ?? '—'} on {restDiag.lastError.endpoint} (
                            {restDiag.lastError.symbol ?? 'n/a'}) — {restDiag.lastError.message}
                          </span>
                        ) : (
                          <span className="text-[#00E676]">None</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Individually Verified Instruments Table */}
                  <div className="bg-[#111827] border border-[#1E293B] rounded-lg p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                        Individually Verified Instruments (Provider-Driven — Never Hardcoded)
                      </span>
                      <span className="font-mono text-[10px] text-[#94A3B8]">
                        {restDiag.currentPriceRetrieval.verifiedAvailableCount}/
                        {restDiag.availableInstruments.length} Verified Available
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[10px] font-mono">
                        <thead>
                          <tr className="border-b border-[#1E293B] text-[#64748B]">
                            <th className="py-1 px-2">Symbol</th>
                            <th className="py-1 px-2">Status</th>
                            <th className="py-1 px-2">REST Price</th>
                            <th className="py-1 px-2">HTTP</th>
                            <th className="py-1 px-2">Provider Note</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1E293B]/60">
                          {restDiag.availableInstruments.map((item) => (
                            <tr key={item.symbol}>
                              <td className="py-1 px-2 font-bold text-[#F8FAFC]">{item.symbol}</td>
                              <td className="py-1 px-2">{renderStatusBadge(item.status)}</td>
                              <td className="py-1 px-2 text-[#11CDEF]">
                                {item.price !== null ? item.price.toFixed(4) : '—'}
                              </td>
                              <td className="py-1 px-2 text-[#94A3B8]">
                                {item.httpStatus ?? '—'}
                              </td>
                              <td
                                className="py-1 px-2 text-[#94A3B8] max-w-[260px] truncate"
                                title={item.providerMessage ?? ''}
                              >
                                {item.providerMessage ?? '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: Provider Telemetry Cards */}
          {activeDiagTab === 'PROVIDERS' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* Primary: Twelve Data REST */}
              <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-3.5 h-3.5 text-[#11CDEF]" />
                    <span className="text-xs font-extrabold text-[#F8FAFC]">
                      Primary: Twelve Data (REST)
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#11CDEF]/10 text-[#11CDEF]">
                      All 8 Timeframes • Strict REST
                    </span>
                  </div>
                  {renderStatusBadge(twelveData?.status)}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="bg-[#111827] rounded p-2 border border-[#1E293B]/60">
                    <div className="text-[9px] uppercase text-[#64748B] font-bold">API Key</div>
                    <div
                      className={`font-mono font-bold ${
                        twelveData?.keyConfigured ? 'text-[#00E676]' : 'text-[#FFD700]'
                      }`}
                    >
                      {twelveData?.keyConfigured ? 'CONFIGURED' : 'NOT SET'}
                    </div>
                  </div>
                  <div className="bg-[#111827] rounded p-2 border border-[#1E293B]/60">
                    <div className="text-[9px] uppercase text-[#64748B] font-bold">Calls / 429s</div>
                    <div className="font-mono font-bold text-[#F8FAFC]">
                      {twelveData?.apiUsage.totalUpstreamCalls ?? 0} /{' '}
                      <span className="text-[#FFD700]">{twelveData?.apiUsage.rateLimitHits ?? 0}</span>
                    </div>
                  </div>
                  <div className="bg-[#111827] rounded p-2 border border-[#1E293B]/60">
                    <div className="text-[9px] uppercase text-[#64748B] font-bold">Cache Hits</div>
                    <div className="font-mono font-bold text-[#11CDEF]">
                      {twelveData?.apiUsage.cacheHits ?? 0}
                    </div>
                  </div>
                  <div className="bg-[#111827] rounded p-2 border border-[#1E293B]/60">
                    <div className="text-[9px] uppercase text-[#64748B] font-bold">Cached Bars</div>
                    <div className="font-mono font-bold text-[#F8FAFC]">
                      {twelveData?.apiUsage.cachedCandlesTotal ?? 0}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#64748B]">
                  <span>
                    Last OK:{' '}
                    {formatUtcDisplay(twelveData?.lastSuccessfulUpdateUtc, '—')}
                  </span>
                  {twelveData?.errorMessage && (
                    <span
                      className="text-[#FFD700] truncate max-w-[280px]"
                      title={twelveData.errorMessage}
                    >
                      Note: {twelveData.errorMessage}
                    </span>
                  )}
                </div>
              </div>

              {/* Legacy Standby: MetalflowAPI (Not substituted during strict Twelve Data REST mode) */}
              <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2 opacity-80">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Server className="w-3.5 h-3.5 text-[#64748B]" />
                    <span className="text-xs font-extrabold text-[#F8FAFC]">
                      MetalflowAPI (Standby · Delayed Free Tier)
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#FFD700]/15 text-[#FFD700]">
                      DELAYED DATA (Free Plan 24h Lag)
                    </span>
                  </div>
                  {renderStatusBadge(metalflow?.status)}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="bg-[#111827] rounded p-2 border border-[#1E293B]/60">
                    <div className="text-[9px] uppercase text-[#64748B] font-bold">API Key</div>
                    <div
                      className={`font-mono font-bold ${
                        metalflow?.keyConfigured ? 'text-[#00E676]' : 'text-[#94A3B8]'
                      }`}
                    >
                      {metalflow?.keyConfigured ? 'CONFIGURED' : 'MISSING'}
                    </div>
                  </div>
                  <div className="bg-[#111827] rounded p-2 border border-[#1E293B]/60">
                    <div className="text-[9px] uppercase text-[#64748B] font-bold">Calls / 429s</div>
                    <div className="font-mono font-bold text-[#F8FAFC]">
                      {metalflow?.apiUsage.totalUpstreamCalls ?? 0} /{' '}
                      <span className="text-[#FFD700]">{metalflow?.apiUsage.rateLimitHits ?? 0}</span>
                    </div>
                  </div>
                  <div className="bg-[#111827] rounded p-2 border border-[#1E293B]/60">
                    <div className="text-[9px] uppercase text-[#64748B] font-bold">Cache Hits</div>
                    <div className="font-mono font-bold text-[#11CDEF]">
                      {metalflow?.apiUsage.cacheHits ?? 0}
                    </div>
                  </div>
                  <div className="bg-[#111827] rounded p-2 border border-[#1E293B]/60">
                    <div className="text-[9px] uppercase text-[#64748B] font-bold">Cached Days</div>
                    <div className="font-mono font-bold text-[#F8FAFC]">
                      {metalflow?.apiUsage.cachedHistoricalDays ?? 0}d
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: Historical Normalized OHLC Archive Inspector */}
          {activeDiagTab === 'ARCHIVE' && (
            <div className="bg-[#090D1A] border border-[#283548] rounded-lg p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#FFD700]">
                    Normalized UTC Historical Candle Archive — {selectedSymbol} ({selectedTimeframe})
                  </span>
                  <p className="text-[10px] text-[#94A3B8]">
                    Showing latest 12 normalized bars in memory (Total cached:{' '}
                    {currentSeries?.candles.length ?? 0} bars • Provider:{' '}
                    {currentSeries?.provider ?? connectionState.provider})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportDiagnosticsJson}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1E293B] hover:bg-[#283548] text-[10px] font-mono font-bold text-[#11CDEF] cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Export Full Series</span>
                </button>
              </div>

              <div className="overflow-x-auto max-h-52">
                <table className="w-full text-left border-collapse text-[11px] font-mono">
                  <thead>
                    <tr className="border-b border-[#1E293B] text-[#64748B] text-[10px]">
                      <th className="py-1.5 px-2">UTC Timestamp</th>
                      <th className="py-1.5 px-2">Open</th>
                      <th className="py-1.5 px-2">High</th>
                      <th className="py-1.5 px-2">Low</th>
                      <th className="py-1.5 px-2">Close</th>
                      <th className="py-1.5 px-2">Volume</th>
                      <th className="py-1.5 px-2">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B]/60">
                    {(currentSeries?.candles ?? [])
                      .slice(-12)
                      .reverse()
                      .map((bar) => (
                        <tr key={bar.timestamp} className="hover:bg-[#111827]">
                          <td className="py-1 px-2 text-[#94A3B8]">
                            {bar.datetimeUtc ?? new Date(bar.timestamp).toISOString()}
                          </td>
                          <td className="py-1 px-2 text-[#F8FAFC]">
                            {formatRawPrice(bar.open, currentInstrument.decimalPlaces)}
                          </td>
                          <td className="py-1 px-2 text-[#00E676]">
                            {formatRawPrice(bar.high, currentInstrument.decimalPlaces)}
                          </td>
                          <td className="py-1 px-2 text-[#FF3366]">
                            {formatRawPrice(bar.low, currentInstrument.decimalPlaces)}
                          </td>
                          <td className="py-1 px-2 font-bold text-[#F8FAFC]">
                            {formatRawPrice(bar.close, currentInstrument.decimalPlaces)}
                          </td>
                          <td className="py-1 px-2 text-[#94A3B8]">{bar.volume}</td>
                          <td className="py-1 px-2 text-[#11CDEF]">
                            {bar.provider ?? currentSeries?.provider ?? 'CACHE'}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

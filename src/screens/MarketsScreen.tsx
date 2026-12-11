import { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  CheckCircle2,
  Clock,
  Globe,
  KeyRound,
  Play,
  Search,
  ShoppingCart,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { AssetPerformanceHeatmap } from '../components/widgets/AssetPerformanceHeatmap';
import { DataSourcesStatusPanel } from '../components/widgets/DataSourcesStatusPanel';
import { MiniSparkline } from '../components/widgets/MiniSparkline';
import { TwelveDataWebSocketDiagnosticPanel } from '../components/widgets/TwelveDataWebSocketDiagnosticPanel';
import { formatPrice } from '../engine/calculations';
import { computeRealTimeAtrReport } from '../engine/argonAnalysisEngine';
import { buildAuthoritativeDashboardState } from '../engine/authoritativeSnapshot';
import { buildMarketSnapshot } from '../engine/marketSnapshot';
import { useArgonStore } from '../store/useArgonStore';
import { TIMEFRAME_SPECS, type MarketCategory } from '../types/argon';
import { formatZambiaCat, getCurrentMarketSessionsStatus } from '../utils/timezone';
import { deriveMarketApiStatus } from '../utils/safeData';
import { MarketDataStatusBadge } from '../components/common/MarketDataStatusBadge';
import {
  InlineInsightCaption,
  ModuleConclusionBar,
} from '../components/conclusions/ModuleConclusionBar';
import {
  buildHeatmapInsight,
  buildMarketsOverviewConclusion,
  buildWatchlistTableInsight,
} from '../engine/conclusions/marketConclusions';

interface ProviderProbeResult {
  provider: 'MetalflowAPI' | 'Twelve Data';
  endpointTested: string;
  authHeaderUsed: string;
  keyConfigured: boolean;
  keySource: string | null;
  httpStatus: number;
  ok: boolean;
  latencyMs: number;
  clientRoundTripMs?: number;
  fromCache: boolean;
  spotPrice?: number | null;
  latestPrice?: number | null;
  latestCandleUtc?: string | null;
  plan: string | null;
  statusLabel: string;
  detail: string;
  testedAtUtc: string;
}

interface ConsoleLogRecord {
  id: string;
  timestampUtc: string;
  provider: 'MetalflowAPI' | 'Twelve Data' | 'SYSTEM';
  httpStatus: number | null;
  latencyMs: number | null;
  keySource: string | null;
  authHeader: string | null;
  message: string;
}

export function MarketsScreen() {
  const instruments = useArgonStore((s) => s.instruments);
  const instrumentAvailability = useArgonStore((s) => s.instrumentAvailability);
  const selectedTimeframe = useArgonStore((s) => s.selectedTimeframe);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const connectionState = useArgonStore((s) => s.connectionState);
  const xauAnalysisReport = useArgonStore((s) => s.xauAnalysisReport);
  const riskSettings = useArgonStore((s) => s.riskSettings);
  const intelligenceEngineMode = useArgonStore((s) => s.intelligenceEngineMode);
  const setSelectedSymbol = useArgonStore((s) => s.setSelectedSymbol);
  const setActiveScreen = useArgonStore((s) => s.setActiveScreen);
  const openCreateAlertModal = useArgonStore((s) => s.openCreateAlertModal);
  const openPlaceTradeModal = useArgonStore((s) => s.openPlaceTradeModal);
  const fetchProviderStatus = useArgonStore((s) => s.fetchProviderStatus);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'ALL' | MarketCategory>('ALL');

  // Dual-Provider Independent Diagnostic Utility State
  const [probingBoth, setProbingBoth] = useState(false);
  const [probingMetalflow, setProbingMetalflow] = useState(false);
  const [probingTwelveData, setProbingTwelveData] = useState(false);
  const [metalflowResult, setMetalflowResult] = useState<ProviderProbeResult | null>(null);
  const [twelveDataResult, setTwelveDataResult] = useState<ProviderProbeResult | null>(null);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleLogRecord[]>([]);

  const appendConsoleLog = (entry: Omit<ConsoleLogRecord, 'id' | 'timestampUtc'>) => {
    const nowUtc = new Date().toISOString().slice(11, 23);
    setConsoleLogs((prev) => [
      {
        ...entry,
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestampUtc: nowUtc,
      },
      ...prev.slice(0, 19),
    ]);
  };

  const runMetalflowProbe = async (): Promise<ProviderProbeResult | null> => {
    setProbingMetalflow(true);
    const clientStart = performance.now();
    try {
      const response = await fetch('/api/market-data/probe/metalflow');
      const clientRoundTripMs = Math.round(performance.now() - clientStart);
      const payload = (await response.json()) as ProviderProbeResult;
      const enriched: ProviderProbeResult = {
        ...payload,
        clientRoundTripMs,
      };
      setMetalflowResult(enriched);

      // Log response latency, HTTP status code, and API key verification to browser console
      console.info(
        `[MarketsDiagnostic][MetalflowAPI] HTTP ${enriched.httpStatus} | Upstream Latency: ${enriched.latencyMs}ms (Client RTT: ${clientRoundTripMs}ms) | Key Configured: ${enriched.keyConfigured} (Secret: ${enriched.keySource ?? 'none'} via ${enriched.authHeaderUsed}) | Detail: ${enriched.detail}`,
        {
          provider: enriched.provider,
          httpStatus: enriched.httpStatus,
          upstreamLatencyMs: enriched.latencyMs,
          clientRoundTripMs,
          keyConfigured: enriched.keyConfigured,
          keySource: enriched.keySource,
          authHeaderUsed: enriched.authHeaderUsed,
          statusLabel: enriched.statusLabel,
          spotPrice: enriched.spotPrice ?? null,
        }
      );

      appendConsoleLog({
        provider: 'MetalflowAPI',
        httpStatus: enriched.httpStatus,
        latencyMs: enriched.latencyMs,
        keySource: enriched.keySource,
        authHeader: enriched.authHeaderUsed,
        message: `${enriched.detail} (Upstream ${enriched.latencyMs}ms / RTT ${clientRoundTripMs}ms)`,
      });

      return enriched;
    } catch (err) {
      const clientRoundTripMs = Math.round(performance.now() - clientStart);
      const errMsg = err instanceof Error ? err.message : 'Network error during MetalflowAPI test probe';
      console.error(
        `[MarketsDiagnostic][MetalflowAPI] HTTP 502 | Latency: ${clientRoundTripMs}ms | Error: ${errMsg}`
      );
      appendConsoleLog({
        provider: 'MetalflowAPI',
        httpStatus: 502,
        latencyMs: clientRoundTripMs,
        keySource: null,
        authHeader: 'X-API-Key',
        message: `Probe failed: ${errMsg}`,
      });
      return null;
    } finally {
      setProbingMetalflow(false);
    }
  };

  const runTwelveDataProbe = async (): Promise<ProviderProbeResult | null> => {
    setProbingTwelveData(true);
    const clientStart = performance.now();
    try {
      const response = await fetch('/api/market-data/probe/twelvedata');
      const clientRoundTripMs = Math.round(performance.now() - clientStart);
      const payload = (await response.json()) as ProviderProbeResult;
      const enriched: ProviderProbeResult = {
        ...payload,
        clientRoundTripMs,
      };
      setTwelveDataResult(enriched);

      // Log response latency, HTTP status code, and API key verification to browser console
      console.info(
        `[MarketsDiagnostic][Twelve Data] HTTP ${enriched.httpStatus} | Upstream Latency: ${enriched.latencyMs}ms (Client RTT: ${clientRoundTripMs}ms) | Key Configured: ${enriched.keyConfigured} (Secret: ${enriched.keySource ?? 'none'} via ${enriched.authHeaderUsed}) | Detail: ${enriched.detail}`,
        {
          provider: enriched.provider,
          httpStatus: enriched.httpStatus,
          upstreamLatencyMs: enriched.latencyMs,
          clientRoundTripMs,
          keyConfigured: enriched.keyConfigured,
          keySource: enriched.keySource,
          authHeaderUsed: enriched.authHeaderUsed,
          statusLabel: enriched.statusLabel,
          latestPrice: enriched.latestPrice ?? null,
        }
      );

      appendConsoleLog({
        provider: 'Twelve Data',
        httpStatus: enriched.httpStatus,
        latencyMs: enriched.latencyMs,
        keySource: enriched.keySource,
        authHeader: enriched.authHeaderUsed,
        message: `${enriched.detail} (Upstream ${enriched.latencyMs}ms / RTT ${clientRoundTripMs}ms)`,
      });

      return enriched;
    } catch (err) {
      const clientRoundTripMs = Math.round(performance.now() - clientStart);
      const errMsg = err instanceof Error ? err.message : 'Network error during Twelve Data test probe';
      console.error(
        `[MarketsDiagnostic][Twelve Data] HTTP 502 | Latency: ${clientRoundTripMs}ms | Error: ${errMsg}`
      );
      appendConsoleLog({
        provider: 'Twelve Data',
        httpStatus: 502,
        latencyMs: clientRoundTripMs,
        keySource: null,
        authHeader: 'Authorization: apikey',
        message: `Probe failed: ${errMsg}`,
      });
      return null;
    } finally {
      setProbingTwelveData(false);
    }
  };

  const runBothIndependentProbes = async () => {
    setProbingBoth(true);
    try {
      const [mf, td] = await Promise.all([runMetalflowProbe(), runTwelveDataProbe()]);
      console.table([
        {
          Provider: 'MetalflowAPI',
          StatusCode: mf?.httpStatus ?? 502,
          UpstreamLatencyMs: mf?.latencyMs ?? -1,
          ClientRttMs: mf?.clientRoundTripMs ?? -1,
          KeyVerified: mf?.keyConfigured ?? false,
          SecretName: mf?.keySource ?? 'N/A',
          AuthHeader: mf?.authHeaderUsed ?? 'X-API-Key',
          Status: mf?.statusLabel ?? 'ERROR',
        },
        {
          Provider: 'Twelve Data',
          StatusCode: td?.httpStatus ?? 502,
          UpstreamLatencyMs: td?.latencyMs ?? -1,
          ClientRttMs: td?.clientRoundTripMs ?? -1,
          KeyVerified: td?.keyConfigured ?? false,
          SecretName: td?.keySource ?? 'N/A',
          AuthHeader: td?.authHeaderUsed ?? 'Authorization: apikey',
          Status: td?.statusLabel ?? 'ERROR',
        },
      ]);
      await fetchProviderStatus();
    } finally {
      setProbingBoth(false);
    }
  };

  const filtered = useMemo(() => {
    const safeInstruments = Array.isArray(instruments) ? instruments : [];
    const q = query.trim().toLowerCase();
    return safeInstruments.filter((inst) => {
      if (category !== 'ALL' && inst.category !== category) return false;
      if (!q) return true;
      return (
        inst.symbol.toLowerCase().includes(q) ||
        inst.name.toLowerCase().includes(q) ||
        inst.description.toLowerCase().includes(q)
      );
    });
  }, [instruments, category, query]);

  const marketsOverviewConclusion = useMemo(() => {
    const safeInsts = Array.isArray(instruments) ? instruments : [];
    const xau = safeInsts.find((i) => i.symbol === 'XAU/USD') ?? null;
    let xauState = null;
    if (xau) {
      const safeCache = seriesCache ?? {};
      const tfInterval = TIMEFRAME_SPECS[selectedTimeframe]?.apiInterval ?? '4h';
      const candles =
        safeCache[`XAU/USD_${tfInterval}`]?.candles ??
        safeCache['XAU/USD_4h']?.candles ??
        safeCache['XAU/USD_1day']?.candles ??
        [];
      const atrReport = computeRealTimeAtrReport({
        instrument: xau,
        timeframe: selectedTimeframe,
        period: 14,
        candles,
        seriesCache: safeCache,
        riskSettings,
      });
      const activeReport =
        xauAnalysisReport && xauAnalysisReport.symbol === 'XAU/USD' ? xauAnalysisReport : null;
      const snapshot =
        activeReport?.marketSnapshot ??
        buildMarketSnapshot({
          symbol: 'XAU/USD',
          seriesCache: safeCache,
          activeTimeframe: selectedTimeframe,
          preferredProvider: activeReport?.primarySourceProvider ?? null,
          connectionState,
          verifiedSpotRecord: instrumentAvailability?.['XAU/USD'] ?? null,
        });
      xauState = buildAuthoritativeDashboardState({
        instrument: xau,
        selectedTimeframe,
        report: activeReport,
        snapshot,
        atrReport,
        connectionState,
        intelligenceEngineMode,
      });
    }
    return buildMarketsOverviewConclusion({
      instruments: safeInsts,
      availability: instrumentAvailability ?? {},
      xauState,
    });
  }, [
    instruments,
    instrumentAvailability,
    seriesCache,
    selectedTimeframe,
    riskSettings,
    xauAnalysisReport,
    connectionState,
    intelligenceEngineMode,
  ]);

  const heatmapInsight = useMemo(
    () => buildHeatmapInsight(Array.isArray(instruments) ? instruments : []),
    [instruments]
  );

  const watchlistInsight = useMemo(
    () => buildWatchlistTableInsight(filtered, instrumentAvailability ?? {}),
    [filtered, instrumentAvailability]
  );

  const formatHttpStatusBadge = (code: number) => {
    if (code >= 200 && code < 300) {
      return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35';
    }
    if (code === 429) {
      return 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35';
    }
    return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35';
  };

  const sessionsStatus = getCurrentMarketSessionsStatus();
  const marketsApi = deriveMarketApiStatus(
    connectionState,
    seriesCache ?? {},
    'XAU/USD',
    selectedTimeframe
  );
  const marketsOpStatus =
    marketsApi.operationalLabel === 'LIVE DATA'
      ? 'LIVE_DATA'
      : marketsApi.operationalLabel === 'DELAYED DATA'
        ? 'DELAYED_DATA'
        : marketsApi.operationalLabel === 'STALE DATA'
          ? 'STALE_DATA'
          : marketsApi.operationalLabel === 'CONNECTION ERROR'
            ? 'CONNECTION_ERROR'
            : 'HISTORICAL_DATA';

  return (
    <div className="space-y-5 pb-10">
      {/* Global Liquidity Session & Live Data Status Banner */}
      <div
        className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2 ${
          sessionsStatus.isWeekendClosed
            ? 'border-[#FFD700]/35 bg-[#FFD700]/[0.06]'
            : 'border-[#00E676]/30 bg-[#00E676]/[0.06]'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              sessionsStatus.isWeekendClosed ? 'bg-[#FFD700]' : 'bg-[#00E676]'
            }`}
          />
          <Globe
            className={`w-4 h-4 ${
              sessionsStatus.isWeekendClosed ? 'text-[#FFD700]' : 'text-[#00E676]'
            }`}
          />
          <span className="font-mono text-xs font-bold tracking-wider text-[#F8FAFC]">
            {sessionsStatus.bannerLabel}
          </span>
          <span className="font-mono text-[11px] text-[#94A3B8]">
            · {sessionsStatus.sessionDetailCat}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <MarketDataStatusBadge
            operationalStatus={marketsOpStatus}
            operationalLabel={marketsApi.operationalLabel}
            retrievedAtCat={
              marketsApi.lastUpdatedEpochMs ? formatZambiaCat(marketsApi.lastUpdatedEpochMs, false) : null
            }
            compact
          />
          <span className="font-mono text-[11px] text-[#94A3B8]">
            {instruments.length} Tracked
          </span>
        </div>
      </div>

      {/* Markets & Market Overview Plain-English Conclusion */}
      <ModuleConclusionBar conclusion={marketsOverviewConclusion} />

      {/* Isolated Twelve Data WebSocket Diagnostic Report */}
      <TwelveDataWebSocketDiagnosticPanel autoRunOnMount={false} />

      {/* Section 6: Clean Data Sources Overview + Expandable Data Diagnostics */}
      <DataSourcesStatusPanel />

      {/* Dual-API Independent Diagnostic Utility */}
      <section className="rounded-xl border border-[#1E283D] bg-[#111827] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1E283D] bg-[#0F172A]/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#11CDEF]/15 border border-[#11CDEF]/30 flex items-center justify-center">
              <Terminal className="w-3.5 h-3.5 text-[#11CDEF]" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#F8FAFC]">
                Dual-API Key &amp; Latency Diagnostic Utility
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                Dispatches independent test requests to MetalflowAPI and Twelve Data, logging HTTP
                status codes, response latency, and API key verification to the console.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void runBothIndependentProbes()}
              disabled={probingBoth || probingMetalflow || probingTwelveData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-mono font-bold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{probingBoth ? 'Probing Both...' : 'Run Dual Diagnostic Probe'}</span>
            </button>

            <button
              type="button"
              onClick={() => void runMetalflowProbe()}
              disabled={probingMetalflow || probingBoth}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#FFD700]/50 text-[#FFD700] text-xs font-mono font-bold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{probingMetalflow ? 'Testing...' : 'Probe MetalflowAPI'}</span>
            </button>

            <button
              type="button"
              onClick={() => void runTwelveDataProbe()}
              disabled={probingTwelveData || probingBoth}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#11CDEF]/50 text-[#11CDEF] text-xs font-mono font-bold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{probingTwelveData ? 'Testing...' : 'Probe Twelve Data'}</span>
            </button>
          </div>
        </div>

        <div className="p-4 space-y-3.5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {/* MetalflowAPI Probe Result Card */}
            <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-extrabold text-[#FFD700]">
                    1. METALFLOWAPI PROBE
                  </span>
                  <span className="text-[10px] font-mono text-[#64748B]">Header: X-API-Key</span>
                </div>
                {metalflowResult ? (
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${formatHttpStatusBadge(
                      metalflowResult.httpStatus
                    )}`}
                  >
                    HTTP {metalflowResult.httpStatus} • {metalflowResult.statusLabel}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded border border-[#283548] bg-[#1E293B] text-[10px] font-mono text-[#94A3B8]">
                    Ready to Probe
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                <div className="rounded border border-[#1E283D] bg-[#111827] px-2.5 py-1.5">
                  <div className="text-[10px] text-[#64748B]">SECRET SOURCE</div>
                  <div className="font-bold text-[#F8FAFC] mt-0.5 flex items-center gap-1 truncate">
                    <KeyRound className="w-3 h-3 text-[#FFD700] shrink-0" />
                    <span>{metalflowResult?.keySource ?? 'Metaflow'}</span>
                  </div>
                </div>
                <div className="rounded border border-[#1E283D] bg-[#111827] px-2.5 py-1.5">
                  <div className="text-[10px] text-[#64748B]">UPSTREAM LATENCY</div>
                  <div className="font-bold text-[#11CDEF] mt-0.5 flex items-center gap-1">
                    <Clock className="w-3 h-3 shrink-0" />
                    <span>
                      {metalflowResult ? `${metalflowResult.latencyMs} ms` : '—'}
                    </span>
                  </div>
                </div>
                <div className="rounded border border-[#1E283D] bg-[#111827] px-2.5 py-1.5">
                  <div className="text-[10px] text-[#64748B]">CLIENT RTT</div>
                  <div className="font-bold text-[#CBD5E1] mt-0.5">
                    {metalflowResult?.clientRoundTripMs !== undefined
                      ? `${metalflowResult.clientRoundTripMs} ms`
                      : '—'}
                  </div>
                </div>
              </div>

              {metalflowResult && (
                <div className="text-[11px] font-mono text-[#CBD5E1] bg-[#111827] border border-[#1E283D] rounded px-2.5 py-1.5">
                  {metalflowResult.detail}
                </div>
              )}
            </div>

            {/* Twelve Data Probe Result Card */}
            <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-extrabold text-[#11CDEF]">
                    2. TWELVE DATA PROBE
                  </span>
                  <span className="text-[10px] font-mono text-[#64748B]">
                    Header: Authorization: apikey
                  </span>
                </div>
                {twelveDataResult ? (
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${formatHttpStatusBadge(
                      twelveDataResult.httpStatus
                    )}`}
                  >
                    HTTP {twelveDataResult.httpStatus} • {twelveDataResult.statusLabel}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded border border-[#283548] bg-[#1E293B] text-[10px] font-mono text-[#94A3B8]">
                    Ready to Probe
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                <div className="rounded border border-[#1E283D] bg-[#111827] px-2.5 py-1.5">
                  <div className="text-[10px] text-[#64748B]">SECRET SOURCE</div>
                  <div className="font-bold text-[#F8FAFC] mt-0.5 flex items-center gap-1 truncate">
                    <KeyRound className="w-3 h-3 text-[#11CDEF] shrink-0" />
                    <span>{twelveDataResult?.keySource ?? 'TWELVE_DATA_API_KEY'}</span>
                  </div>
                </div>
                <div className="rounded border border-[#1E283D] bg-[#111827] px-2.5 py-1.5">
                  <div className="text-[10px] text-[#64748B]">UPSTREAM LATENCY</div>
                  <div className="font-bold text-[#00E676] mt-0.5 flex items-center gap-1">
                    <Clock className="w-3 h-3 shrink-0" />
                    <span>
                      {twelveDataResult ? `${twelveDataResult.latencyMs} ms` : '—'}
                    </span>
                  </div>
                </div>
                <div className="rounded border border-[#1E283D] bg-[#111827] px-2.5 py-1.5">
                  <div className="text-[10px] text-[#64748B]">CLIENT RTT</div>
                  <div className="font-bold text-[#CBD5E1] mt-0.5">
                    {twelveDataResult?.clientRoundTripMs !== undefined
                      ? `${twelveDataResult.clientRoundTripMs} ms`
                      : '—'}
                  </div>
                </div>
              </div>

              {twelveDataResult && (
                <div className="text-[11px] font-mono text-[#CBD5E1] bg-[#111827] border border-[#1E283D] rounded px-2.5 py-1.5">
                  {twelveDataResult.detail}
                </div>
              )}
            </div>
          </div>

          {/* Live Console Telemetry Stream Mirror */}
          {consoleLogs.length > 0 && (
            <div className="rounded-lg border border-[#1E283D] bg-[#090D1A] overflow-hidden">
              <div className="px-3 py-2 border-b border-[#1E283D] bg-[#0F172A] flex items-center justify-between text-[11px] font-mono">
                <div className="flex items-center gap-2 text-[#CBD5E1]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#00E676]" />
                  <span>Console Diagnostic Log Output (Mirrored to Browser DevTools Console)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setConsoleLogs([])}
                  className="inline-flex items-center gap-1 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              </div>
              <div className="p-2.5 space-y-1.5 max-h-44 overflow-y-auto font-mono text-[11px] tabular-nums">
                {consoleLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-wrap items-center gap-2 px-2 py-1 rounded bg-[#111827]/90 border border-[#1E283D]/70"
                  >
                    <span className="text-[#64748B]">[{log.timestampUtc} UTC]</span>
                    <span
                      className={`font-bold ${
                        log.provider === 'MetalflowAPI' ? 'text-[#FFD700]' : 'text-[#11CDEF]'
                      }`}
                    >
                      [{log.provider}]
                    </span>
                    {log.httpStatus !== null && (
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${formatHttpStatusBadge(
                          log.httpStatus
                        )}`}
                      >
                        HTTP {log.httpStatus}
                      </span>
                    )}
                    {log.latencyMs !== null && (
                      <span className="text-[#00E676] font-bold">{log.latencyMs}ms</span>
                    )}
                    {log.keySource && (
                      <span className="text-[#94A3B8]">
                        key={log.keySource} ({log.authHeader})
                      </span>
                    )}
                    <span className="text-[#E2E8F0]">{log.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Search + Category Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search XAU/USD, EUR/USD, US10Y, Gold..."
            className="w-full pl-9 pr-8 py-2 rounded-lg bg-[#111827] border border-[#1E283D] text-xs text-[#F8FAFC] placeholder-[#64748B] focus:outline-none focus:border-[#11CDEF]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F8FAFC]"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-[#111827] p-1 border border-[#1E283D]">
          {(['ALL', 'FOREX', 'METALS', 'CRYPTO', 'STOCKS', 'BONDS'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setCategory(tab)}
              className={`px-3 py-1.5 rounded-md text-xs font-mono font-bold transition-colors ${
                category === tab
                  ? 'bg-[#5E72E4] text-white'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {/* Embedded Multi-Timeframe Heatmap */}
      <div className="space-y-2">
        <AssetPerformanceHeatmap />
        <InlineInsightCaption insight={heatmapInsight} />
      </div>

      {/* Filtered InstrumentCard Rows */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-mono font-bold uppercase tracking-widest text-[#94A3B8]">
            Market Watchlist ({filtered.length})
          </h2>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#283548] bg-[#111827] p-8 text-center text-xs text-[#94A3B8]">
            No instruments match &ldquo;{query}&rdquo; in {category}.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5">
            {filtered.map((inst) => {
              const isPos = inst.changePercent24h >= 0;
              const avail = instrumentAvailability[inst.symbol.toUpperCase()];
              const isRestricted =
                avail?.status === 'FORBIDDEN_PLAN_RESTRICTION' ||
                avail?.status === 'FORBIDDEN_OTHER' ||
                avail?.status === 'SYMBOL_ERROR';
              const restrictionLabel =
                avail?.status === 'FORBIDDEN_PLAN_RESTRICTION'
                  ? 'PLAN RESTRICTED'
                  : 'UNAVAILABLE';
              return (
                <div
                  key={inst.id}
                  className={`rounded-xl border bg-[#111827] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    isRestricted
                      ? 'border-[#FFD700]/30 hover:border-[#FFD700]/50'
                      : 'border-[#1E283D] hover:border-[#283548]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="min-w-[92px]">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-sm font-bold text-[#F8FAFC]">
                          {inst.symbol}
                        </span>
                        {isRestricted ? (
                          <span
                            className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-[#FFD700]/15 text-[#FFD700] border border-[#FFD700]/35"
                            title={avail?.providerMessage ?? 'Restricted on current Twelve Data plan'}
                          >
                            {restrictionLabel}
                          </span>
                        ) : (
                          inst.isLiveFeed && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-[#00E676]"
                              title="Twelve Data REST Feed"
                            />
                          )
                        )}
                      </div>
                      <span className="text-[10px] font-mono text-[#64748B]">
                        Spread: {inst.spreadPips} • {inst.category}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#E2E8F0] truncate">
                        {inst.name}
                      </div>
                      <div className="text-[11px] text-[#64748B] truncate">
                        {isRestricted && avail?.providerMessage
                          ? avail.providerMessage
                          : inst.description}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between sm:justify-end gap-4">
                    {!isRestricted ? (
                      <MiniSparkline
                        symbol={inst.symbol}
                        changePercent={inst.changePercent24h}
                        width={76}
                        height={26}
                      />
                    ) : (
                      <span className="text-[10px] font-mono text-[#64748B] w-[76px] text-center">
                        No Feed
                      </span>
                    )}

                    <div className="text-right font-mono tabular-nums min-w-[96px]">
                      {isRestricted ? (
                        <>
                          <div className="text-sm font-extrabold text-[#64748B]">—</div>
                          <div className="text-[10px] font-bold text-[#FFD700]">Grow/Venture</div>
                        </>
                      ) : (
                        <>
                          <div className="text-sm font-extrabold text-[#F8FAFC]">
                            {formatPrice(inst.currentPrice, inst.decimalPlaces)}
                          </div>
                          <div
                            className={`text-xs font-bold ${
                              isPos ? 'text-[#00E676]' : 'text-[#FF3366]'
                            }`}
                          >
                            {isPos ? '+' : ''}
                            {inst.changePercent24h.toFixed(2)}%
                          </div>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isRestricted}
                        onClick={() =>
                          openCreateAlertModal({
                            symbol: inst.symbol,
                            targetPrice: inst.currentPrice,
                          })
                        }
                        title={
                          isRestricted
                            ? `${inst.symbol} unavailable on current Twelve Data plan`
                            : `Alert on ${inst.symbol}`
                        }
                        className="p-2 rounded-lg border border-[#283548] bg-[#1E293B] text-[#94A3B8] hover:text-[#11CDEF] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      >
                        <Bell className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSymbol(inst.symbol);
                          setActiveScreen('ANALYTICS');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#11CDEF]/50 text-[#F8FAFC] text-xs font-semibold transition-colors"
                      >
                        <BarChart3 className="w-3.5 h-3.5 text-[#11CDEF]" />
                        <span>Chart</span>
                      </button>
                      <button
                        type="button"
                        disabled={isRestricted}
                        onClick={() =>
                          openPlaceTradeModal({
                            symbol: inst.symbol,
                            type: isPos ? 'BUY' : 'SELL',
                          })
                        }
                        title={
                          isRestricted
                            ? `${inst.symbol} unavailable on current Twelve Data plan`
                            : `Trade ${inst.symbol}`
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors"
                      >
                        <ShoppingCart className="w-3.5 h-3.5" />
                        <span>Trade</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <InlineInsightCaption insight={watchlistInsight} />
      </section>
    </div>
  );
}

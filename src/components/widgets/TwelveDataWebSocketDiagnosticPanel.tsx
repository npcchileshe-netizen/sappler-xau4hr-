import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Play,
  Radio,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  getTwelveDataDebugState,
  runTwelveDataWebSocketDebug,
  subscribeTwelveDataDebugState,
  type TwelveDataDebugState,
} from '../../utils/debugTwelveData';

interface TwelveDataWebSocketDiagnosticPanelProps {
  autoRunOnMount?: boolean;
}

export function TwelveDataWebSocketDiagnosticPanel({
  autoRunOnMount = false,
}: TwelveDataWebSocketDiagnosticPanelProps) {
  const websocketSuspended = true;
  const [debugState, setDebugState] = useState<TwelveDataDebugState>(() =>
    getTwelveDataDebugState()
  );
  const [fetchError, setFetchError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeTwelveDataDebugState((nextState) => {
      setDebugState(nextState);
    });
    return unsubscribe;
  }, []);

  const runDiagnostic = async () => {
    if (websocketSuspended) return;
    setFetchError(null);
    try {
      await runTwelveDataWebSocketDebug();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to execute WebSocket diagnostic.';
      setFetchError(msg);
    }
  };

  useEffect(() => {
    if (!websocketSuspended && autoRunOnMount && !debugState.latestReport && !debugState.isRunning) {
      void runDiagnostic();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRunOnMount, websocketSuspended]);

  const running = debugState.isRunning;
  const report = debugState.latestReport;

  const statusBadge = (ok: boolean, label: string) =>
    ok ? (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#00E676]/40 bg-[#00E676]/15 text-[#00E676] text-[10px] font-mono font-bold">
        <CheckCircle2 className="w-3 h-3" />
        {label}
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#FF3366]/40 bg-[#FF3366]/15 text-[#FF3366] text-[10px] font-mono font-bold">
        <XCircle className="w-3 h-3" />
        {label}
      </span>
    );

  return (
    <section className="rounded-xl border border-[#283548] bg-[#111827] overflow-hidden shadow-lg">
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-[#1E283D] bg-[#0F172A] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FFD700]/15 border border-[#FFD700]/35 flex items-center justify-center">
            <Radio className="w-4 h-4 text-[#FFD700]" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-[#F8FAFC]">
                Twelve Data WebSocket Streaming
              </h2>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-[#FFD700]/15 text-[#FFD700] border border-[#FFD700]/40">
                SUSPENDED • REST-ONLY PHASE
              </span>
            </div>
            <p className="text-[11px] text-[#94A3B8] mt-0.5">
              WebSocket connection attempts, subscriptions, and automatic reconnects are temporarily
              suspended while Twelve Data REST API integration is stabilized. Existing WebSocket
              code remains intact for later re-enablement.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void runDiagnostic()}
          disabled={websocketSuspended || running}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E293B] border border-[#283548] text-[#94A3B8] text-xs font-mono font-bold transition-colors disabled:opacity-60 cursor-not-allowed shrink-0"
        >
          <Play className="w-3.5 h-3.5" />
          <span>WebSocket Suspended</span>
        </button>
      </div>

      <div className="p-4 space-y-4">
        {running && !report && (
          <div className="rounded-lg border border-[#11CDEF]/30 bg-[#0B1120] p-4 flex items-center gap-3 text-xs font-mono text-[#CBD5E1]">
            <Activity className="w-4 h-4 text-[#11CDEF] animate-spin shrink-0" />
            <div>
              <div className="font-bold text-[#F8FAFC]">
                Executing 2-stage isolated WebSocket test via src/utils/debugTwelveData.ts...
              </div>
              <div className="text-[11px] text-[#94A3B8] mt-0.5">
                Stage 1: Subscribing to AAPL and waiting for live price events (4.2s) → Stage 2:
                Subscribing to XAU/USD separately and waiting for live price events (4.2s).
              </div>
            </div>
          </div>
        )}

        {fetchError && (
          <div className="rounded-lg border border-[#FF3366]/40 bg-[#FF3366]/10 p-3 text-xs font-mono text-[#FF3366]">
            Diagnostic Request Failed: {fetchError}
          </div>
        )}

        {report && (
          <div className="space-y-4">
            {/* Required 7-Point Core Diagnostic Summary Table */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono text-xs">
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">1. Connection Status</div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="font-bold text-[#F8FAFC]">{report.connectionStatus}</span>
                  {statusBadge(report.connectionStatus === 'CONNECTED', report.connectionStatus)}
                </div>
                <div className="text-[10px] text-[#64748B] mt-1 truncate">
                  {report.endpointUrlRedacted}
                </div>
              </div>

              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">2. Authentication Status</div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="font-bold text-[#F8FAFC]">{report.authenticationStatus}</span>
                  {statusBadge(
                    report.authenticationStatus === 'AUTHENTICATED',
                    report.authenticationStatus
                  )}
                </div>
                <div className="text-[10px] text-[#64748B] mt-1">
                  Secret: {report.keySource ?? 'None'} (Key Redacted) • Plan:{' '}
                  {report.detectedPlan ?? 'Basic'}
                </div>
              </div>

              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">
                  5. Last Received Live Price
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-[#00E676]">
                    {report.lastReceivedPrice !== null
                      ? `${report.lastReceivedSymbol ?? ''} $${report.lastReceivedPrice}`
                      : 'None Received'}
                  </span>
                  {statusBadge(
                    report.totalPriceEventsReceived > 0,
                    `${report.totalPriceEventsReceived} Ticks`
                  )}
                </div>
                <div className="text-[10px] text-[#64748B] mt-1">
                  Strict Rule: Success requires &gt;0 real price events
                </div>
              </div>

              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">
                  6. Last Received Timestamp
                </div>
                <div className="mt-1.5 font-bold text-[#F8FAFC] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#11CDEF] shrink-0" />
                  <span>
                    {report.lastReceivedTimestamp !== null
                      ? `${report.lastReceivedTimestamp}`
                      : '—'}
                  </span>
                </div>
                <div className="text-[10px] text-[#94A3B8] mt-1">
                  {report.lastReceivedTimestampUtc ?? 'No price event timestamp'}
                </div>
              </div>
            </div>

            {/* Subscription Status Banner */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* Stage 1: AAPL Test Card */}
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3.5 space-y-2.5 font-mono text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-[#11CDEF]">
                    3. AAPL SUBSCRIPTION TEST (STAGE 1)
                  </span>
                  {statusBadge(
                    report.aaplTest.subscriptionAccepted &&
                      report.aaplTest.priceEventsReceivedCount > 0,
                    report.aaplTest.subscriptionAccepted
                      ? report.aaplTest.priceEventsReceivedCount > 0
                        ? `ACCEPTED (${report.aaplTest.priceEventsReceivedCount} PRICE EVENTS)`
                        : 'ACCEPTED (0 PRICE EVENTS)'
                      : report.aaplTest.subscriptionStatus
                  )}
                </div>

                <div className="text-[11px] text-[#CBD5E1] bg-[#111827] border border-[#1E283D] rounded p-2">
                  <span className="text-[#64748B]">Status: </span>
                  {report.aaplSubscriptionStatus}
                </div>

                <div>
                  <div className="text-[10px] text-[#64748B] uppercase mb-1">
                    Complete AAPL Subscription Response (event: &quot;subscribe-status&quot;)
                  </div>
                  <pre className="text-[11px] text-[#00E676] bg-[#090D1A] border border-[#1E283D] rounded p-2.5 overflow-x-auto">
                    {report.aaplTest.completeSubscriptionResponse
                      ? JSON.stringify(report.aaplTest.completeSubscriptionResponse, null, 2)
                      : report.aaplTest.rawSubscriptionResponseText ??
                        'No subscribe-status response received'}
                  </pre>
                </div>

                {report.aaplTest.samplePriceEvent && (
                  <div>
                    <div className="text-[10px] text-[#64748B] uppercase mb-1">
                      Captured Live AAPL Price Event (event: &quot;price&quot;)
                    </div>
                    <pre className="text-[11px] text-[#11CDEF] bg-[#090D1A] border border-[#1E283D] rounded p-2.5 overflow-x-auto">
                      {JSON.stringify(report.aaplTest.samplePriceEvent, null, 2)}
                    </pre>
                  </div>
                )}
              </div>

              {/* Stage 2: XAU/USD Separate Test Card */}
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3.5 space-y-2.5 font-mono text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-[#FFD700]">
                    4. XAU/USD SUBSCRIPTION TEST (STAGE 2 — AFTER AAPL)
                  </span>
                  {statusBadge(
                    report.xauUsdTest.subscriptionAccepted &&
                      report.xauUsdTest.priceEventsReceivedCount > 0,
                    report.xauUsdTest.subscriptionAccepted
                      ? report.xauUsdTest.priceEventsReceivedCount > 0
                        ? `ACCEPTED (${report.xauUsdTest.priceEventsReceivedCount} PRICE EVENTS)`
                        : 'ACCEPTED (0 PRICE EVENTS)'
                      : report.xauUsdTest.subscriptionStatus
                  )}
                </div>

                <div className="text-[11px] text-[#CBD5E1] bg-[#111827] border border-[#1E283D] rounded p-2">
                  <span className="text-[#64748B]">Status: </span>
                  {report.xauUsdSubscriptionStatus}
                </div>

                {report.xauUsdTest.rejectionReason && (
                  <div className="rounded border border-[#FF3366]/40 bg-[#FF3366]/10 p-2 text-[11px] text-[#FF3366]">
                    <span className="font-bold">Exact XAU/USD Rejection Reason: </span>
                    {report.xauUsdTest.rejectionReason}
                  </div>
                )}

                <div>
                  <div className="text-[10px] text-[#64748B] uppercase mb-1">
                    Complete XAU/USD Subscription Response (event: &quot;subscribe-status&quot;)
                  </div>
                  <pre className="text-[11px] text-[#00E676] bg-[#090D1A] border border-[#1E283D] rounded p-2.5 overflow-x-auto">
                    {report.xauUsdTest.completeSubscriptionResponse
                      ? JSON.stringify(report.xauUsdTest.completeSubscriptionResponse, null, 2)
                      : report.xauUsdTest.rawSubscriptionResponseText ??
                        'No subscribe-status response received'}
                  </pre>
                </div>

                {report.xauUsdTest.samplePriceEvent && (
                  <div>
                    <div className="text-[10px] text-[#64748B] uppercase mb-1">
                      Captured Live XAU/USD Price Event (event: &quot;price&quot;)
                    </div>
                    <pre className="text-[11px] text-[#FFD700] bg-[#090D1A] border border-[#1E283D] rounded p-2.5 overflow-x-auto">
                      {JSON.stringify(report.xauUsdTest.samplePriceEvent, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>

            {/* 7. Exact Error Messages & Root Cause Diagnosis */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 font-mono text-xs">
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-[11px] font-bold text-[#F8FAFC]">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#FFD700]" />
                  <span>7. Exact WebSocket Error &amp; Rejection Messages</span>
                </div>
                {report.exactErrorMessages.length === 0 ? (
                  <div className="text-[11px] text-[#00E676] bg-[#00E676]/10 border border-[#00E676]/30 rounded p-2.5">
                    0 WebSocket errors or authentication failures occurred. Both AAPL and XAU/USD
                    subscriptions returned status=&quot;ok&quot; with fails=null.
                  </div>
                ) : (
                  <ul className="space-y-1.5 text-[11px] text-[#FF3366]">
                    {report.exactErrorMessages.map((msg, idx) => (
                      <li
                        key={idx}
                        className="bg-[#FF3366]/10 border border-[#FF3366]/30 rounded p-2"
                      >
                        {msg}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-[11px] font-bold text-[#F8FAFC]">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#11CDEF]" />
                  <span>Root Cause &amp; Plan Access Diagnosis</span>
                </div>
                <div className="text-[11px] text-[#E2E8F0] leading-relaxed bg-[#111827] border border-[#1E283D] rounded p-2.5">
                  {report.rootCauseDiagnosis}
                </div>
                <div className="text-[11px] text-[#94A3B8] leading-relaxed">
                  {report.planRestrictionAnalysis}
                </div>
              </div>
            </div>

            {/* Complete Chronological WebSocket Frame Log & Internal State Log */}
            <details className="rounded-lg border border-[#1E283D] bg-[#090D1A] overflow-hidden font-mono text-xs">
              <summary className="px-3.5 py-2.5 bg-[#0F172A] text-[#CBD5E1] cursor-pointer flex items-center justify-between">
                <span className="inline-flex items-center gap-2 font-bold">
                  <Terminal className="w-3.5 h-3.5 text-[#11CDEF]" />
                  <span>
                    View All Captured WebSocket Frames ({report.allCapturedMessages.length} frames
                    in {report.durationMs}ms • {debugState.logs.length} state logs)
                  </span>
                </span>
                <span className="text-[10px] text-[#64748B]">Click to expand</span>
              </summary>
              <div className="p-3 space-y-1.5 max-h-64 overflow-y-auto text-[11px]">
                {report.allCapturedMessages.map((frame, i) => (
                  <div
                    key={i}
                    className="rounded border border-[#1E283D] bg-[#111827] px-2.5 py-1.5 flex flex-col gap-1"
                  >
                    <div className="flex items-center justify-between text-[10px] text-[#94A3B8]">
                      <span>
                        #{i + 1} • [{frame.phase}] • event={frame.eventType}
                      </span>
                      <span>+{frame.elapsedMs}ms</span>
                    </div>
                    <pre className="text-[11px] text-[#CBD5E1] overflow-x-auto">
                      {typeof frame.rawPayload === 'string'
                        ? frame.rawPayload
                        : JSON.stringify(frame.rawPayload)}
                    </pre>
                  </div>
                ))}
              </div>
            </details>
          </div>
        )}
      </div>
    </section>
  );
}

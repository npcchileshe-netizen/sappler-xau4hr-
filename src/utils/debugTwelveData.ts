export interface WebSocketSymbolDiagnostic {
  symbol: 'AAPL' | 'XAU/USD';
  subscriptionSent: boolean;
  subscriptionRequestPayload: string;
  subscriptionAccepted: boolean;
  subscriptionStatus: 'ACCEPTED' | 'REJECTED' | 'NO_RESPONSE' | 'CONNECTION_CLOSED_BEFORE_TEST';
  completeSubscriptionResponse: Record<string, unknown> | null;
  rawSubscriptionResponseText: string | null;
  rejectionReason: string | null;
  priceEventsReceivedCount: number;
  lastReceivedPrice: number | null;
  lastReceivedTimestamp: number | null;
  lastReceivedTimestampUtc: string | null;
  samplePriceEvent: Record<string, unknown> | null;
}

export interface TwelveDataWebSocketDiagnosticReport {
  provider: 'Twelve Data WebSocket';
  endpointUrlRedacted: string;
  singleConnectionEnforced: true;
  keyConfigured: boolean;
  keySource: string | null;
  detectedPlan: string | null;
  overallSuccess: boolean;
  connectionStatus: 'CONNECTED' | 'CLOSED_BY_SERVER' | 'CONNECTION_FAILED' | 'MISSING_API_KEY';
  authenticationStatus: 'AUTHENTICATED' | 'AUTHENTICATION_FAILED' | 'PLAN_RESTRICTED' | 'UNKNOWN';
  aaplSubscriptionStatus: string;
  xauUsdSubscriptionStatus: string;
  lastReceivedPrice: number | null;
  lastReceivedSymbol: string | null;
  lastReceivedTimestamp: number | null;
  lastReceivedTimestampUtc: string | null;
  totalPriceEventsReceived: number;
  exactErrorMessages: string[];
  wsCloseCode: number | null;
  wsCloseReason: string | null;
  aaplTest: WebSocketSymbolDiagnostic;
  xauUsdTest: WebSocketSymbolDiagnostic;
  allCapturedMessages: Array<{
    phase: 'CONNECT' | 'AAPL_TEST' | 'XAU_USD_TEST';
    receivedAtUtc: string;
    elapsedMs: number;
    eventType: string;
    rawPayload: Record<string, unknown> | string;
  }>;
  rootCauseDiagnosis: string;
  planRestrictionAnalysis: string;
  testedAtUtc: string;
  durationMs: number;
}

export interface TwelveDataDebugLogEntry {
  timestampUtc: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface TwelveDataDebugState {
  isRunning: boolean;
  latestReport: TwelveDataWebSocketDiagnosticReport | null;
  logs: TwelveDataDebugLogEntry[];
  lastUpdatedUtc: string | null;
  error: string | null;
}

type DebugStateListener = (state: TwelveDataDebugState) => void;

const listeners = new Set<DebugStateListener>();

let state: TwelveDataDebugState = {
  isRunning: false,
  latestReport: null,
  logs: [],
  lastUpdatedUtc: null,
  error: null,
};

function emitState(): void {
  const snapshot: TwelveDataDebugState = {
    ...state,
    logs: [...state.logs],
  };
  for (const listener of listeners) {
    listener(snapshot);
  }
}

function appendLog(level: TwelveDataDebugLogEntry['level'], message: string): void {
  const entry: TwelveDataDebugLogEntry = {
    timestampUtc: new Date().toISOString(),
    level,
    message,
  };
  state = {
    ...state,
    logs: [...state.logs.slice(-99), entry],
    lastUpdatedUtc: entry.timestampUtc,
  };
  emitState();
}

export function getTwelveDataDebugState(): TwelveDataDebugState {
  return {
    ...state,
    logs: [...state.logs],
  };
}

export function subscribeTwelveDataDebugState(listener: DebugStateListener): () => void {
  listeners.add(listener);
  listener(getTwelveDataDebugState());
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Queries the backend WebSocket diagnostic endpoint (`/api/market-data/probe/twelvedata-ws`).
 * When WebSockets are suspended during the REST-only phase, the backend returns a
 * structured suspended-mode report without opening any upstream WebSocket connection.
 */
export async function runTwelveDataWebSocketDebug(): Promise<TwelveDataWebSocketDiagnosticReport> {
  if (state.isRunning && state.latestReport) {
    return state.latestReport;
  }

  state = {
    ...state,
    isRunning: true,
    error: null,
    lastUpdatedUtc: new Date().toISOString(),
  };
  appendLog('info', 'Requesting Twelve Data diagnostic status via /api/market-data/probe/twelvedata-ws.');

  try {
    const response = await fetch('/api/market-data/probe/twelvedata-ws', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new Error(`Diagnostic endpoint returned HTTP ${response.status}`);
    }
    const report = (await response.json()) as TwelveDataWebSocketDiagnosticReport;
    state = {
      ...state,
      isRunning: false,
      latestReport: report,
      error: null,
      lastUpdatedUtc: new Date().toISOString(),
    };
    appendLog(
      report.overallSuccess ? 'info' : 'warn',
      `Completed diagnostic: connectionStatus=${report.connectionStatus}, authenticationStatus=${report.authenticationStatus}.`
    );
    return report;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to reach Twelve Data diagnostic endpoint.';
    state = {
      ...state,
      isRunning: false,
      error: message,
      lastUpdatedUtc: new Date().toISOString(),
    };
    appendLog('error', message);
    throw err;
  }
}

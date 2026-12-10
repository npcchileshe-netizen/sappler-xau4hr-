import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  PauseCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { useArgonStore } from '../../store/useArgonStore';

interface SingleAuthAttempt {
  method: 'GET';
  endpointRedacted: string;
  authMethodUsed: string;
  httpStatus: number | null;
  latencyMs: number;
  authenticated: boolean;
  classification: string;
  price: number | null;
  errorMessage: string | null;
}

interface VerifyTwelveDataAuthResponse {
  provider: 'Twelve Data';
  connectionStatus:
    | 'CONNECTED'
    | 'AUTHENTICATION_FAILED'
    | 'RATE_LIMIT_REACHED'
    | 'LIMITED_ACCESS'
    | 'DISCONNECTED';
  websocketStatus: 'SUSPENDED' | 'ENABLED';
  apiKeyPresent: 'YES' | 'NO';
  restAuthStatus: 'SUCCESS' | 'FAILED';
  errorDescription: string | null;
  replaceKeyInstructions: string | null;
  keyValidation: {
    secretName: string;
    configured: boolean;
    statusLine: string;
    checks: {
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
    checkedAtUtc: string;
  };
  restAuthentication: {
    attempted: boolean;
    authenticated: boolean;
    classification: string;
    summary: string;
    endpointTested: string;
    authMethodUsed: string;
    symbolTested: string;
    httpStatus: number | null;
    latencyMs: number;
    price: number | null;
    errorMessage: string | null;
    headerAttempt: SingleAuthAttempt | null;
    queryComparisonAttempt: SingleAuthAttempt | null;
    testedAtUtc: string;
  };
  verifiedAtUtc: string;
}

export function RESTDiagnostics() {
  const fetchProviderStatus = useArgonStore((s) => s.fetchProviderStatus);

  const [testSymbol, setTestSymbol] = useState<'AAPL' | 'XAU/USD' | 'EUR/USD'>('AAPL');
  const [loading, setLoading] = useState(false);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyTwelveDataAuthResponse | null>(null);

  const runVerification = useCallback(
    async (symbolToTest: string, force = false) => {
      setLoading(true);
      setNetworkError(null);
      try {
        const res = await fetch(
          `/api/verifyTwelveDataAuth?restSymbol=${encodeURIComponent(symbolToTest)}${force ? '&force=1' : ''}`,
          { method: 'GET', cache: 'no-store' }
        );
        if (!res.ok) {
          throw new Error(`Backend endpoint returned HTTP ${res.status}`);
        }
        const data = (await res.json()) as VerifyTwelveDataAuthResponse;
        setResult(data);
        void fetchProviderStatus();
      } catch (err) {
        setNetworkError(
          err instanceof Error
            ? err.message
            : 'Unable to reach /api/verifyTwelveDataAuth endpoint.'
        );
      } finally {
        setLoading(false);
      }
    },
    [fetchProviderStatus]
  );

  useEffect(() => {
    // Non-forced mount check reuses recent verified backend auth state (0 extra upstream credits when warm)
    void runVerification('AAPL', false);
  }, [runVerification]);

  const connectionBadge = (() => {
    if (loading && !result) {
      return {
        label: 'CHECKING...',
        classes: 'bg-[#11CDEF]/15 border-[#11CDEF]/40 text-[#11CDEF]',
        icon: RefreshCw,
        spin: true,
      };
    }
    switch (result?.connectionStatus) {
      case 'CONNECTED':
        return {
          label: 'CONNECTED',
          classes: 'bg-[#00E676]/15 border-[#00E676]/40 text-[#00E676]',
          icon: CheckCircle2,
          spin: false,
        };
      case 'RATE_LIMIT_REACHED':
        return {
          label: 'RATE LIMITED',
          classes: 'bg-[#FFD700]/15 border-[#FFD700]/40 text-[#FFD700]',
          icon: Clock,
          spin: false,
        };
      case 'LIMITED_ACCESS':
        return {
          label: 'LIMITED ACCESS',
          classes: 'bg-[#FFD700]/15 border-[#FFD700]/40 text-[#FFD700]',
          icon: AlertTriangle,
          spin: false,
        };
      case 'AUTHENTICATION_FAILED':
        return {
          label: 'AUTHENTICATION FAILED',
          classes: 'bg-[#FF3366]/15 border-[#FF3366]/40 text-[#FF3366]',
          icon: ShieldAlert,
          spin: false,
        };
      default:
        return {
          label: networkError ? 'ENDPOINT UNREACHABLE' : 'DISCONNECTED',
          classes: 'bg-[#64748B]/20 border-[#64748B]/40 text-[#94A3B8]',
          icon: WifiOff,
          spin: false,
        };
    }
  })();

  const ConnIcon = connectionBadge.icon;
  const structuralNotes = result?.keyValidation?.checks?.structuralNotes ?? [];

  return (
    <section
      aria-label="Twelve Data REST Diagnostics"
      className="bg-[#111827] border border-[#283548] rounded-xl p-4 sm:p-5 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#11CDEF]/10 border border-[#11CDEF]/30 flex items-center justify-center shrink-0 mt-0.5">
            <Activity className="w-4 h-4 text-[#11CDEF]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Twelve Data REST Diagnostics
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#64748B]/20 border border-[#64748B]/40 text-[#CBD5E1] text-[10px] font-mono font-bold">
                <PauseCircle className="w-3 h-3" />
                WS: {result?.websocketStatus ?? 'SUSPENDED'}
              </span>
            </div>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Verifies server-side <code className="font-mono text-[#CBD5E1]">TWELVE_DATA_API_KEY</code>{' '}
              via <code className="font-mono text-[#11CDEF]">/api/verifyTwelveDataAuth</code> (never
              exposes credentials).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Diagnostic test instrument"
            value={testSymbol}
            onChange={(e) => setTestSymbol(e.target.value as 'AAPL' | 'XAU/USD' | 'EUR/USD')}
            disabled={loading}
            className="h-9 px-2.5 rounded-lg bg-[#090D1A] border border-[#283548] text-xs font-mono font-bold text-[#F8FAFC] focus:outline-none focus:border-[#11CDEF]"
          >
            <option value="AAPL">Test: AAPL</option>
            <option value="XAU/USD">Test: XAU/USD</option>
            <option value="EUR/USD">Test: EUR/USD</option>
          </select>

          <button
            type="button"
            onClick={() => void runVerification(testSymbol, true)}
            disabled={loading}
            className="h-9 px-3.5 rounded-lg bg-[#11CDEF]/15 hover:bg-[#11CDEF]/25 border border-[#11CDEF]/40 text-xs font-bold text-[#11CDEF] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Verifying...' : 'Run Auth Verification'}</span>
          </button>
        </div>
      </div>

      {networkError && (
        <div className="p-3 rounded-lg bg-[#FF3366]/10 border border-[#FF3366]/35 flex items-start gap-2.5 text-xs text-[#F8FAFC]">
          <ShieldAlert className="w-4 h-4 text-[#FF3366] shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-[#FF3366]">Diagnostic Request Failed</div>
            <div className="font-mono text-[11px] text-[#CBD5E1] mt-0.5">{networkError}</div>
          </div>
        </div>
      )}

      {/* 3 Primary Status Cards: Connection Status, API Key Presence (YES/NO), REST Auth Result (SUCCESS/FAILED) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* 1. Current Connection Status */}
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            Current Connection Status
          </div>
          <div>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono font-extrabold ${connectionBadge.classes}`}
            >
              <ConnIcon className={`w-3.5 h-3.5 ${connectionBadge.spin ? 'animate-spin' : ''}`} />
              {connectionBadge.label}
            </span>
          </div>
          <div className="text-[11px] font-mono text-[#94A3B8]">
            Mode: REST-Only • Checked:{' '}
            {result?.verifiedAtUtc
              ? new Date(result.verifiedAtUtc).toLocaleTimeString()
              : loading
                ? 'Running...'
                : '—'}
          </div>
        </div>

        {/* 2. API Key Presence (YES/NO) */}
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            API Key Present
          </div>
          <div className="flex items-center gap-2">
            {result ? (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono font-extrabold ${
                  result.apiKeyPresent === 'YES'
                    ? 'bg-[#00E676]/15 border-[#00E676]/40 text-[#00E676]'
                    : 'bg-[#FF3366]/15 border-[#FF3366]/40 text-[#FF3366]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                {result.apiKeyPresent}
              </span>
            ) : (
              <span className="text-xs font-mono text-[#94A3B8]">
                {loading ? 'Inspecting...' : '—'}
              </span>
            )}
            {result && result.apiKeyPresent === 'YES' && (
              <span className="text-[11px] font-mono text-[#94A3B8]">
                ({result.keyValidation.checks.trimmedLength} chars)
              </span>
            )}
          </div>
          <div className="text-[11px] font-mono text-[#94A3B8] truncate">
            Secret: {result?.keyValidation.secretName ?? 'TWELVE_DATA_API_KEY'}
            {result?.keyValidation.checks.sha256FingerprintPrefix
              ? ` • sha256:${result.keyValidation.checks.sha256FingerprintPrefix}`
              : ''}
          </div>
        </div>

        {/* 3. REST Authentication Result (SUCCESS/FAILED) */}
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
            REST Authentication Result
          </div>
          <div className="flex items-center gap-2">
            {result ? (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono font-extrabold ${
                  result.restAuthStatus === 'SUCCESS'
                    ? 'bg-[#00E676]/15 border-[#00E676]/40 text-[#00E676]'
                    : 'bg-[#FF3366]/15 border-[#FF3366]/40 text-[#FF3366]'
                }`}
              >
                {result.restAuthStatus === 'SUCCESS' ? (
                  <ShieldCheck className="w-3.5 h-3.5" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5" />
                )}
                {result.restAuthStatus}
              </span>
            ) : (
              <span className="text-xs font-mono text-[#94A3B8]">
                {loading ? 'Authenticating...' : '—'}
              </span>
            )}
            {result?.restAuthentication.httpStatus !== null && result && (
              <span className="text-[11px] font-mono text-[#CBD5E1]">
                HTTP {result.restAuthentication.httpStatus} • {result.restAuthentication.latencyMs}ms
              </span>
            )}
          </div>
          <div className="text-[11px] font-mono text-[#94A3B8] truncate">
            Symbol: {result?.restAuthentication.symbolTested ?? testSymbol}
            {result?.restAuthentication.price !== null && result?.restAuthentication.price !== undefined
              ? ` • Price: ${result.restAuthentication.price}`
              : ''}
          </div>
        </div>
      </div>

      {/* Detailed Result / Error Description Box */}
      {result && (
        <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3.5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-[#F8FAFC]">
              Authentication Details ({result.restAuthentication.authMethodUsed})
            </span>
            <span className="font-mono text-[11px] text-[#94A3B8]">
              {result.restAuthentication.endpointTested}
            </span>
          </div>

          {result.restAuthStatus === 'SUCCESS' ? (
            <div className="p-2.5 rounded-lg bg-[#00E676]/10 border border-[#00E676]/30 text-[#00E676] font-mono text-[11px]">
              {result.restAuthentication.summary}
            </div>
          ) : (
            <div className="p-2.5 rounded-lg bg-[#FF3366]/10 border border-[#FF3366]/30 space-y-1">
              <div className="font-bold text-[#FF3366] text-[11px] uppercase tracking-wide">
                Error Description ({result.restAuthentication.classification})
              </div>
              <div className="font-mono text-[11px] text-[#F8FAFC] break-words">
                {result.errorDescription || result.restAuthentication.summary}
              </div>
            </div>
          )}

          {/* Header vs Query Comparison (shown when 401 triggered isolated query test) */}
          {result.restAuthentication.headerAttempt && result.restAuthentication.queryComparisonAttempt && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 font-mono text-[10px]">
              <div className="bg-[#111827] border border-[#1E293B] rounded p-2">
                <div className="text-[#64748B] font-bold uppercase">Attempt 1 • Header Only</div>
                <div className="text-[#CBD5E1] mt-0.5">
                  HTTP {result.restAuthentication.headerAttempt.httpStatus ?? 'ERR'} •{' '}
                  {result.restAuthentication.headerAttempt.latencyMs}ms •{' '}
                  {result.restAuthentication.headerAttempt.classification}
                </div>
              </div>
              <div className="bg-[#111827] border border-[#1E293B] rounded p-2">
                <div className="text-[#64748B] font-bold uppercase">
                  Attempt 2 • Query Param Only
                </div>
                <div className="text-[#CBD5E1] mt-0.5">
                  HTTP {result.restAuthentication.queryComparisonAttempt.httpStatus ?? 'ERR'} •{' '}
                  {result.restAuthentication.queryComparisonAttempt.latencyMs}ms •{' '}
                  {result.restAuthentication.queryComparisonAttempt.classification}
                </div>
              </div>
            </div>
          )}

          {/* Safe Opaque Structural Notes (no secret characters ever exposed) */}
          {structuralNotes.length > 0 && (
            <div className="p-2.5 rounded-lg bg-[#FFD700]/10 border border-[#FFD700]/30 space-y-1">
              <div className="text-[11px] font-bold text-[#FFD700]">
                Secret Inspection Note (No key characters exposed)
              </div>
              {structuralNotes.map((note, idx) => (
                <div key={idx} className="font-mono text-[11px] text-[#F8FAFC]">
                  • {note}
                </div>
              ))}
            </div>
          )}

          {/* Actionable Key Replacement Instructions */}
          {result.replaceKeyInstructions && (
            <div className="p-2.5 rounded-lg bg-[#111827] border border-[#283548] text-[11px] text-[#CBD5E1]">
              <strong className="text-[#11CDEF]">How to fix:</strong>{' '}
              {result.replaceKeyInstructions}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

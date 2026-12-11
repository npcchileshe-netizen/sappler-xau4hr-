import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  Calculator,
  HardDrive,
  History,
  Archive,
  RotateCcw,
  Settings,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { RESTDiagnostics } from '../components/widgets/RESTDiagnostics';
import { ZeroCostUsageMonitor } from '../components/widgets/ZeroCostUsageMonitor';
import { ModuleConclusionBar } from '../components/conclusions/ModuleConclusionBar';
import { buildSettingsDiagnosticsConclusion } from '../engine/conclusions/deskConclusions';
import { useArgonStore } from '../store/useArgonStore';
import { deriveMarketApiStatus } from '../utils/safeData';

export function SettingsScreen() {
  const localStorageStatus = useArgonStore((s) => s.localStorageStatus);
  const localLastSavedUtc = useArgonStore((s) => s.localLastSavedUtc);
  const trades = useArgonStore((s) => s.trades);
  const alerts = useArgonStore((s) => s.alerts);
  const resetLocalWorkspace = useArgonStore((s) => s.resetLocalWorkspace);
  const devHmrStatus = useArgonStore((s) => s.devHmrStatus);
  const devHmrDetail = useArgonStore((s) => s.devHmrDetail);
  const connectionState = useArgonStore((s) => s.connectionState);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const selectedSymbol = useArgonStore((s) => s.selectedSymbol);
  const selectedTimeframe = useArgonStore((s) => s.selectedTimeframe);
  const riskSettings = useArgonStore((s) => s.riskSettings);
  const setActiveScreen = useArgonStore((s) => s.setActiveScreen);

  const [confirmReset, setConfirmReset] = useState(false);

  const marketApiStatus = deriveMarketApiStatus(
    connectionState,
    seriesCache ?? {},
    selectedSymbol || 'XAU/USD',
    selectedTimeframe || 'D1'
  );

  const storageActive = localStorageStatus === 'LOCAL_STORAGE_ACTIVE';

  const settingsConclusion = useMemo(
    () =>
      buildSettingsDiagnosticsConclusion({
        apiStatus: marketApiStatus.status,
        apiLabel: marketApiStatus.label,
        storageActive,
        provider: connectionState.provider,
        tradesCount: trades.length,
        alertsCount: alerts.length,
      }),
    [
      marketApiStatus.status,
      marketApiStatus.label,
      storageActive,
      connectionState.provider,
      trades.length,
      alerts.length,
    ]
  );

  const marketApiBadgeClass =
    marketApiStatus.status === 'API_CONNECTED'
      ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35'
      : marketApiStatus.status === 'API_UNAVAILABLE'
        ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35'
        : 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35';

  return (
    <div className="space-y-5">
      {/* Screen Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#5E72E4]/15 border border-[#5E72E4]/40 flex items-center justify-center">
            <Settings className="w-5 h-5 text-[#5E72E4]" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#F8FAFC]">
              Terminal Settings &amp; Diagnostics
            </h1>
            <p className="text-xs text-[#94A3B8]">
              Inspect free Market Data REST APIs, local browser persistence, and terminal environment independently.
            </p>
          </div>
        </div>
      </div>

      {/* Terminal Readiness & Data Health Conclusion */}
      <ModuleConclusionBar conclusion={settingsConclusion} />

      {/* Separated Connection & Data Status Matrix */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#11CDEF]" />
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
            Independent Connection &amp; Data Channels
          </h2>
        </div>

        <div className={`grid grid-cols-1 ${import.meta.env.DEV ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-3`}>
          {/* 1. Market Data API Status */}
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                Market Data REST API
              </span>
              <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${marketApiBadgeClass}`}>
                {marketApiStatus.label}
              </span>
            </div>
            <p className="text-[11px] text-[#94A3B8] leading-snug">{marketApiStatus.detail}</p>
            <div className="text-[10px] font-mono text-[#64748B]">
              Provider: {connectionState.provider} • Symbol: {selectedSymbol} ({selectedTimeframe})
            </div>
          </div>

          {/* 2. Local Browser Storage Status */}
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] inline-flex items-center gap-1">
                <HardDrive className="w-3 h-3" />
                Local Browser Storage
              </span>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                  storageActive
                    ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35'
                    : 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35'
                }`}
              >
                {storageActive ? 'LOCAL STORAGE ACTIVE' : 'SESSION MEMORY'}
              </span>
            </div>
            <p className="text-[11px] text-[#94A3B8] leading-snug">
              {storageActive
                ? '100% free on-device persistence. Paper trades, alerts, risk settings, and cached candles stay in your browser with zero cloud database costs.'
                : 'Browser storage is unavailable in this session; data is kept in active memory only.'}
            </p>
            <div className="text-[10px] font-mono text-[#64748B]">
              Last Saved: {localLastSavedUtc ? `${localLastSavedUtc} UTC` : 'Ready'} • Cloud DB: Removed
            </div>
          </div>

          {/* 3. Development HMR Status (Development Environment Only) */}
          {import.meta.env.DEV && (
            <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] inline-flex items-center gap-1">
                  <Terminal className="w-3 h-3" />
                  Dev Server HMR
                </span>
                <span
                  className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                    devHmrStatus === 'DEVELOPMENT_HMR_CONNECTED'
                      ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35'
                      : 'bg-[#64748B]/20 text-[#CBD5E1] border-[#64748B]/40'
                  }`}
                >
                  {devHmrStatus === 'DEVELOPMENT_HMR_CONNECTED'
                    ? 'DEVELOPMENT HMR CONNECTED'
                    : 'DEVELOPMENT HMR DISCONNECTED'}
                </span>
              </div>
              <p className="text-[11px] text-[#94A3B8] leading-snug">
                {devHmrDetail ||
                  'Development hot-reload status is completely separate from live market data REST feeds and local storage.'}
              </p>
              <div className="text-[10px] font-mono text-[#64748B]">
                Environment: Development • Twelve Data WS: Suspended (REST-only)
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Zero-Cost Mode & Resource Protection Usage Monitor */}
      <ZeroCostUsageMonitor />

      {/* Twelve Data REST Diagnostics Card */}
      <RESTDiagnostics />

      {/* Local Workspace & Quick Configuration Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#00E676]" />
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Local Workspace &amp; Data Management
              </h2>
            </div>
            <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold border bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35">
              100% FREE • ON-DEVICE
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                Storage Mode
              </div>
              <div className="font-bold text-[#F8FAFC] mt-1">
                Local Browser Storage
              </div>
              <div className="text-[11px] text-[#94A3B8]">
                No sign-in, no cloud database, no subscription fees
              </div>
            </div>

            <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                Stored Records
              </div>
              <div className="font-mono font-bold text-[#11CDEF] mt-1">
                {trades.length} Trades • {alerts.length} Alerts
              </div>
              <div className="text-[11px] text-[#94A3B8] mt-0.5">
                {localLastSavedUtc
                  ? `Last saved ${localLastSavedUtc} UTC`
                  : 'Paper trades, alerts & risk profile'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#FF3366]/15 hover:text-[#FF3366] border border-[#283548] text-xs font-bold text-[#F8FAFC] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Local Workspace</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[#FFD700] font-semibold">
                  Restore default trades, alerts &amp; risk settings?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    resetLocalWorkspace();
                    setConfirmReset(false);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#FF3366] hover:bg-[#E11D48] text-[11px] font-bold text-white cursor-pointer"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-2.5 py-1 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-bold text-[#CBD5E1] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#FFD700]" />
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              Active Risk Policy &amp; Shortcuts
            </h2>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs font-mono">
            <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-2.5">
              <div className="text-[9px] font-sans font-bold uppercase text-[#64748B]">Balance</div>
              <div className="font-bold text-[#F8FAFC] mt-0.5">
                ${riskSettings.accountBalance.toLocaleString()}
              </div>
            </div>
            <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-2.5">
              <div className="text-[9px] font-sans font-bold uppercase text-[#64748B]">Risk / Trade</div>
              <div className="font-bold text-[#11CDEF] mt-0.5">
                {riskSettings.riskPercent.toFixed(2)}%
              </div>
            </div>
            <div className="bg-[#090D1A] border border-[#1E293B] rounded-lg p-2.5">
              <div className="text-[9px] font-sans font-bold uppercase text-[#64748B]">Leverage</div>
              <div className="font-bold text-[#FFD700] mt-0.5">1:{riskSettings.leverage}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActiveScreen('RISK_DESK')}
              className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#283548] text-xs font-bold text-[#F8FAFC] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Calculator className="w-3.5 h-3.5 text-[#11CDEF]" />
              <span>Risk Desk</span>
              <ArrowRight className="w-3 h-3 text-[#64748B]" />
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('ALERTS')}
              className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#283548] text-xs font-bold text-[#F8FAFC] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5 text-[#11CDEF]" />
              <span>Surveillance</span>
              <ArrowRight className="w-3 h-3 text-[#64748B]" />
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('HISTORY')}
              className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#283548] text-xs font-bold text-[#F8FAFC] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-[#FFD700]" />
              <span>Alert History</span>
              <ArrowRight className="w-3 h-3 text-[#64748B]" />
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('BACKUP_RECOVERY')}
              className="px-3 py-1.5 rounded-lg bg-[#5E72E4]/15 hover:bg-[#5E72E4]/25 border border-[#5E72E4]/40 text-xs font-bold text-[#11CDEF] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5 text-[#11CDEF]" />
              <span>BACKUP &amp; RECOVERY</span>
              <ArrowRight className="w-3 h-3 text-[#11CDEF]" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

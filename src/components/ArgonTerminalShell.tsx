import React, { useState, useRef, useEffect } from 'react';
import {
  LayoutDashboard,
  Globe,
  CandlestickChart,
  Calculator,
  Newspaper,
  Bell,
  Radar,
  Plus,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Archive,
  HardDrive,
  AlertTriangle,
  CheckCircle2,
  Info,
  History,
  Settings,
  FlaskConical,
} from 'lucide-react';
import { useArgonStore } from '../store/useArgonStore';
import { formatRawPrice } from '../engine/calculations';
import { deriveMarketApiStatus } from '../utils/safeData';
import type { AppScreen } from '../types/argon';
import { SapplerIntelligenceSummary } from './conclusions/SapplerIntelligenceSummary';

const NAV_ITEMS: Array<{ id: AppScreen; label: string; mobileLabel?: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'DASHBOARD', label: 'Dashboard', mobileLabel: 'Dash', icon: LayoutDashboard },
  { id: 'MARKETS', label: 'Markets', icon: Globe },
  { id: 'ANALYTICS', label: 'Analytics', mobileLabel: 'Analysis', icon: CandlestickChart },
  { id: 'STRATEGY_LAB', label: 'Strategy Lab', mobileLabel: 'Lab', icon: FlaskConical },
  { id: 'RISK_DESK', label: 'Risk Desk', mobileLabel: 'Risk', icon: Calculator },
  { id: 'NEWS', label: 'News', icon: Newspaper },
];

export function ArgonTerminalShell({ children }: { children: React.ReactNode }) {
  const {
    localStorageStatus,
    localLastSavedUtc,
    devHmrStatus,
    devHmrDetail,
    activeScreen,
    setActiveScreen,
    selectedSymbol,
    selectedTimeframe,
    seriesCache,
    sidebarCollapsed,
    toggleSidebar,
    connectionState,
    refreshPrimaryXau,
    trades,
    alerts,
    entryZoneWarningHistory,
    activeEntryZoneBanner,
    isBannerDismissed,
    dismissEntryZoneBanner,
    openCreateAlertModal,
    openPlaceTradeModal,
    instruments,
    toasts,
    dismissToast,
  } = useArgonStore();

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [bannerExpanded, setBannerExpanded] = useState(true);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const safeTrades = Array.isArray(trades) ? trades : [];
  const safeAlerts = Array.isArray(alerts) ? alerts : [];
  const safeEntryHistory = Array.isArray(entryZoneWarningHistory) ? entryZoneWarningHistory : [];
  const safeInstruments = Array.isArray(instruments) ? instruments : [];
  const safeToasts = Array.isArray(toasts) ? toasts : [];

  const openTradesCount = safeTrades.filter((t) => t.status === 'OPEN').length;
  const activeAlertsCount = safeAlerts.filter((a) => a.isActive && !a.isTriggered).length;

  // Deduplicated triggered count (matches Notification History merge rule)
  const triggeredIds = new Set(safeAlerts.filter((a) => a.isTriggered).map((a) => a.id));
  for (const w of safeEntryHistory) {
    if (w?.id) triggeredIds.add(`entry_zone_${w.id}`);
  }
  const triggeredHistoryCount = triggeredIds.size;

  const marketApiStatus = deriveMarketApiStatus(
    connectionState,
    seriesCache ?? {},
    selectedSymbol || 'XAU/USD',
    selectedTimeframe || 'D1'
  );

  const storageActive = localStorageStatus === 'LOCAL_STORAGE_ACTIVE';

  const marketApiColor =
    marketApiStatus.status === 'API_CONNECTED'
      ? 'text-[#00E676]'
      : marketApiStatus.status === 'API_UNAVAILABLE'
        ? 'text-[#FF3366]'
        : 'text-[#FFD700]';

  // Live Feed Status configuration
  const feedBadge = (() => {
    if (connectionState.isRefreshing || connectionState.status === 'CONNECTING') {
      return {
        label: 'SYNCING',
        dotClass: 'bg-[#11CDEF]',
        textClass: 'text-[#11CDEF]',
        borderClass: 'border-[#11CDEF]/35 bg-[#11CDEF]/10',
        spinning: true,
      };
    }
    switch (connectionState.status) {
      case 'LIVE':
        return {
          label: `LIVE • ${connectionState.activeInterval.toUpperCase()}`,
          dotClass: 'bg-[#00E676]',
          textClass: 'text-[#00E676]',
          borderClass: 'border-[#00E676]/35 bg-[#00E676]/10',
          spinning: false,
        };
      case 'CACHED':
        return {
          label: 'CACHED',
          dotClass: 'bg-[#FFD700]',
          textClass: 'text-[#FFD700]',
          borderClass: 'border-[#FFD700]/35 bg-[#FFD700]/10',
          spinning: false,
        };
      case 'RATE_LIMITED':
        return {
          label: 'RATE LIMIT',
          dotClass: 'bg-[#FFD700]',
          textClass: 'text-[#FFD700]',
          borderClass: 'border-[#FFD700]/35 bg-[#FFD700]/10',
          spinning: false,
        };
      case 'LIMITED_ACCESS':
        return {
          label: 'LIMITED ACCESS',
          dotClass: 'bg-[#FFD700]',
          textClass: 'text-[#FFD700]',
          borderClass: 'border-[#FFD700]/35 bg-[#FFD700]/10',
          spinning: false,
        };
      case 'UNSUPPORTED_TIMEFRAME':
        return {
          label: 'UNAVAILABLE',
          dotClass: 'bg-[#FFD700]',
          textClass: 'text-[#FFD700]',
          borderClass: 'border-[#FFD700]/35 bg-[#FFD700]/10',
          spinning: false,
        };
      case 'UNSUPPORTED_SYMBOL':
        return {
          label: 'REF ASSET',
          dotClass: 'bg-[#94A3B8]',
          textClass: 'text-[#94A3B8]',
          borderClass: 'border-[#283548] bg-[#172136]',
          spinning: false,
        };
      case 'MISSING_KEY':
        return {
          label: 'NO KEY',
          dotClass: 'bg-[#FF3366]',
          textClass: 'text-[#FF3366]',
          borderClass: 'border-[#FF3366]/35 bg-[#FF3366]/10',
          spinning: false,
        };
      default:
        return {
          label: 'FEED ERR',
          dotClass: 'bg-[#FF3366]',
          textClass: 'text-[#FF3366]',
          borderClass: 'border-[#FF3366]/35 bg-[#FF3366]/10',
          spinning: false,
        };
    }
  })();

  const bannerInst = activeEntryZoneBanner
    ? safeInstruments.find((i) => i.symbol === activeEntryZoneBanner.symbol) ?? safeInstruments[0]
    : null;

  const bannerColors = activeEntryZoneBanner
    ? (() => {
        switch (activeEntryZoneBanner.severity) {
          case 'CONFIRMED_ENTRY_SETUP':
            return {
              border: 'border-[#00E676]/50',
              bg: 'bg-[#00E676]/10',
              pill: 'bg-[#00E676]/20 text-[#00E676]',
              label: 'CONFIRMED ENTRY SETUP',
            };
          case 'FALSE_BREAKOUT_WARNING':
            return {
              border: 'border-[#FF3366]/50',
              bg: 'bg-[#FF3366]/10',
              pill: 'bg-[#FF3366]/20 text-[#FF3366]',
              label: 'FALSE BREAKOUT WARNING',
            };
          case 'ACTIVE_ZONE_TEST':
            return {
              border: 'border-[#FFD700]/50',
              bg: 'bg-[#FFD700]/10',
              pill: 'bg-[#FFD700]/20 text-[#FFD700]',
              label: 'ACTIVE ZONE TEST',
            };
          default:
            return {
              border: 'border-[#11CDEF]/50',
              bg: 'bg-[#11CDEF]/10',
              pill: 'bg-[#11CDEF]/20 text-[#11CDEF]',
              label: 'APPROACHING ENTRY ZONE',
            };
        }
      })()
    : null;

  return (
    <div className="min-h-screen bg-[#090D1A] text-[#F8FAFC] flex flex-col">
      {/* Fixed Top App Bar (ArgonTerminalTopBar) */}
      <header className="sticky top-0 z-40 h-14 bg-[#111827]/95 backdrop-blur border-b border-[#283548] px-3 sm:px-5 flex items-center justify-between gap-3">
        {/* Left: Brand + Dynamic Subtitle */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setActiveScreen('DASHBOARD')}
            className="text-left min-w-0 cursor-pointer group"
          >
            <div className="flex items-center gap-2">
              <span className="text-sm sm:text-base font-extrabold tracking-tight text-[#F8FAFC] whitespace-nowrap">
                SAPPLER – <span className="text-[#FFD700]">XAU4HR</span>
              </span>
            </div>
            <div className="text-[10px] font-mono text-[#94A3B8] truncate">
              {connectionState.lastUpdatedUtc
                ? `${connectionState.provider} UTC: ${connectionState.lastUpdatedUtc}`
                : 'MetalflowAPI + Twelve Data'}
            </div>
          </button>
        </div>

        {/* Right Controls (Exact Order from Spec Section 2.2) */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* 1. Live Feed Status Pill */}
          <button
            type="button"
            onClick={() => void refreshPrimaryXau(true)}
            title={`Click to refresh ${connectionState.provider} XAU/USD feed`}
            className={`h-9 px-2.5 sm:px-3 rounded-lg border text-[11px] font-mono font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-opacity hover:opacity-90 cursor-pointer ${feedBadge.borderClass} ${feedBadge.textClass}`}
          >
            {feedBadge.spinning ? (
              <RefreshCw className="w-3 h-3 animate-spin" />
            ) : (
              <span className={`w-2 h-2 rounded-full ${feedBadge.dotClass}`} />
            )}
            <span className="hidden xs:inline">{feedBadge.label}</span>
          </button>

          {/* 2. Notification History Icon Button (Gold badge) */}
          <button
            type="button"
            onClick={() => setActiveScreen('HISTORY')}
            aria-label="Notification History"
            title="Notification History"
            className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
              activeScreen === 'HISTORY'
                ? 'bg-[#FFD700]/15 border-[#FFD700]/50 text-[#FFD700]'
                : 'bg-[#1E293B] border-[#283548] text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <History className="w-4 h-4" />
            {triggeredHistoryCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FFD700] text-[#090D1A] text-[10px] font-mono font-extrabold flex items-center justify-center">
                {triggeredHistoryCount > 99 ? '99+' : triggeredHistoryCount}
              </span>
            )}
          </button>

          {/* 3. Alerts Surveillance Icon Button (Cyan badge) */}
          <button
            type="button"
            onClick={() => setActiveScreen('ALERTS')}
            aria-label="Alerts Surveillance"
            title="Alerts Surveillance"
            className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
              activeScreen === 'ALERTS'
                ? 'bg-[#11CDEF]/15 border-[#11CDEF]/50 text-[#11CDEF]'
                : 'bg-[#1E293B] border-[#283548] text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <Radar className="w-4 h-4" />
            {activeAlertsCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#11CDEF] text-[#090D1A] text-[10px] font-mono font-extrabold flex items-center justify-center">
                {activeAlertsCount}
              </span>
            )}
          </button>

          {/* 4. Quick Add Alert (+) Icon Button */}
          <button
            type="button"
            onClick={() => openCreateAlertModal({ symbol: selectedSymbol })}
            aria-label="Create New Alert"
            title={`Quick Add Alert (${selectedSymbol})`}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>

          {/* 5. Local Workspace & System Connectivity Menu */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setAccountMenuOpen((o) => !o)}
              aria-label="Workspace & System Menu"
              className="h-9 sm:h-10 px-2 rounded-lg bg-[#1E293B] border border-[#283548] hover:border-[#5E72E4]/60 flex items-center gap-1.5 cursor-pointer"
            >
              <span className="w-6 h-6 rounded-md bg-[#00E676]/15 border border-[#00E676]/35 text-[#00E676] flex items-center justify-center">
                <HardDrive className="w-3.5 h-3.5" />
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8] hidden sm:block" />
            </button>

            {accountMenuOpen && (
              <div className="absolute right-0 mt-2 w-72 bg-[#111827] border border-[#283548] rounded-xl shadow-2xl p-3 z-50 space-y-3">
                <div className="space-y-0.5 border-b border-[#283548] pb-2.5">
                  <div className="text-xs font-bold text-[#F8FAFC] truncate">
                    Local Trader Workspace
                  </div>
                  <div className="text-[11px] text-[#00E676] font-mono">
                    100% Free • On-Device Browser Storage
                  </div>
                </div>
                {/* Separated Connection & Storage Status Reporting */}
                <div className="space-y-2 bg-[#090D1A] border border-[#1E293B] rounded-lg p-2.5 text-[10px]">
                  <div className="font-bold uppercase tracking-wider text-[#64748B]">
                    System Connectivity
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#94A3B8]">Market Data</span>
                    <span className={`font-mono font-bold ${marketApiColor}`}>
                      {marketApiStatus.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#94A3B8]">Workspace</span>
                    <span
                      className={`font-mono font-bold inline-flex items-center gap-1.5 ${
                        storageActive ? 'text-[#00E676]' : 'text-[#FFD700]'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          storageActive ? 'bg-[#00E676]' : 'bg-[#FFD700]'
                        }`}
                      />
                      {storageActive ? 'LOCAL STORAGE ACTIVE' : 'SESSION MEMORY'}
                    </span>
                  </div>
                  {localLastSavedUtc && (
                    <div className="text-[10px] font-mono text-[#64748B] truncate">
                      Last Saved UTC: {localLastSavedUtc}
                    </div>
                  )}
                  {import.meta.env.DEV && devHmrStatus !== 'PRODUCTION_BUILD' && (
                    <div className="pt-1.5 mt-1.5 border-t border-[#1E293B] flex items-center justify-between gap-2">
                      <span className="text-[#94A3B8]">Dev HMR</span>
                      <span
                        className={`font-mono font-bold ${
                          devHmrStatus === 'DEVELOPMENT_HMR_CONNECTED'
                            ? 'text-[#00E676]'
                            : 'text-[#94A3B8]'
                        }`}
                        title={devHmrDetail ?? undefined}
                      >
                        {devHmrStatus === 'DEVELOPMENT_HMR_CONNECTED'
                          ? 'DEVELOPMENT HMR CONNECTED'
                          : 'DEVELOPMENT HMR DISCONNECTED'}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11px] font-semibold text-[#94A3B8]">
                  <HardDrive className={`w-4 h-4 shrink-0 ${storageActive ? 'text-[#00E676]' : 'text-[#FFD700]'}`} />
                  <span>Zero Cloud DB • No Sign-In Required</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    setActiveScreen('BACKUP_RECOVERY');
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-[#0F172A] hover:bg-[#5E72E4]/20 border border-[#5E72E4]/35 hover:text-[#11CDEF] text-xs font-bold text-[#F8FAFC] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5 text-[#11CDEF]" />
                  <span>BACKUP &amp; RECOVERY</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    setActiveScreen('SETTINGS');
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-[#1E293B] hover:bg-[#5E72E4]/20 hover:text-[#11CDEF] text-xs font-bold text-[#F8FAFC] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Settings &amp; REST Diagnostics</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Global Collapsible HUD Banner (EntryZoneWarningBanner) */}
      {activeEntryZoneBanner && !isBannerDismissed && bannerColors && bannerInst && (
        <div
          className={`border-b ${bannerColors.border} ${bannerColors.bg} transition-all duration-250`}
        >
          <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-2.5 space-y-2">
            {/* Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider ${bannerColors.pill}`}>
                  {bannerColors.label}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-extrabold ${
                    activeEntryZoneBanner.idea === 'BUY'
                      ? 'bg-[#00E676]/20 text-[#00E676]'
                      : activeEntryZoneBanner.idea === 'SELL'
                        ? 'bg-[#FF3366]/20 text-[#FF3366]'
                        : 'bg-[#FFD700]/20 text-[#FFD700]'
                  }`}
                >
                  IDEA: {activeEntryZoneBanner.idea}
                </span>
                <span className="text-xs font-bold text-[#F8FAFC]">
                  {activeEntryZoneBanner.headline}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setBannerExpanded((e) => !e)}
                  className="p-1.5 rounded-md hover:bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                  aria-label="Toggle banner details"
                >
                  {bannerExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={dismissEntryZoneBanner}
                  className="p-1.5 rounded-md hover:bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                  aria-label="Dismiss entry zone warning"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Summary Telemetry Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div className="bg-[#090D1A]/70 border border-[#283548] rounded-lg px-3 py-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  Analytical Entry Zone
                </div>
                <div className="font-mono font-bold text-[#F8FAFC]">
                  {formatRawPrice(activeEntryZoneBanner.zoneMin, bannerInst.decimalPlaces)} –{' '}
                  {formatRawPrice(activeEntryZoneBanner.zoneMax, bannerInst.decimalPlaces)}
                </div>
              </div>
              <div className="bg-[#090D1A]/70 border border-[#283548] rounded-lg px-3 py-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  Live Price
                </div>
                <div className="font-mono font-bold text-[#11CDEF]">
                  {formatRawPrice(activeEntryZoneBanner.livePrice, bannerInst.decimalPlaces)}
                </div>
              </div>
              <div className="bg-[#090D1A]/70 border border-[#283548] rounded-lg px-3 py-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  Zone Interaction
                </div>
                <div className="font-mono font-bold text-[#FFD700]">
                  {activeEntryZoneBanner.interaction.replace(/_/g, ' ')}
                </div>
              </div>
            </div>

            {/* Expanded Body */}
            {bannerExpanded && (
              <div className="space-y-2.5 pt-1">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs text-[#94A3B8]">
                  <div>
                    <span className="text-[#64748B] font-bold uppercase text-[10px] block">Context</span>
                    {activeEntryZoneBanner.context}
                  </div>
                  <div>
                    <span className="text-[#64748B] font-bold uppercase text-[10px] block">Detected Pattern</span>
                    <span className="text-[#F8FAFC] font-semibold">{activeEntryZoneBanner.detectedPattern}</span>
                  </div>
                  <div>
                    <span className="text-[#64748B] font-bold uppercase text-[10px] block">Confirmation Note</span>
                    {activeEntryZoneBanner.requiredConfirmation}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                    <span className="text-[#FF3366]">
                      INVALIDATION SL: {formatRawPrice(activeEntryZoneBanner.stopLoss, bannerInst.decimalPlaces)}
                    </span>
                    <span className="text-[#00E676]">
                      TARGET TP1: {formatRawPrice(activeEntryZoneBanner.tp1, bannerInst.decimalPlaces)}
                    </span>
                    <span className="text-[#11CDEF]">
                      RISK:REWARD: 1:{activeEntryZoneBanner.riskReward.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveScreen('ANALYTICS')}
                      className="px-3 py-1.5 rounded-lg bg-[#1E293B] border border-[#283548] hover:border-[#11CDEF] text-xs font-bold text-[#F8FAFC] cursor-pointer"
                    >
                      Inspect Analysis
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openPlaceTradeModal({
                          symbol: activeEntryZoneBanner.symbol,
                          type: activeEntryZoneBanner.idea === 'SELL' ? 'SELL' : 'BUY',
                          stopLoss: activeEntryZoneBanner.stopLoss,
                          takeProfit: activeEntryZoneBanner.tp1,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white cursor-pointer"
                    >
                      Pre-fill Manual Order
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Layout: Left Rail (md+) + Content */}
      <div className="flex-1 flex min-h-0">
        {/* Desktop / Tablet Collapsible Left Navigation Rail */}
        <aside
          className={`hidden md:flex flex-col shrink-0 bg-[#111827] border-r border-[#283548] transition-all duration-200 ${
            sidebarCollapsed ? 'w-20' : 'w-[220px]'
          }`}
        >
          <div className="p-2.5 flex-1 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeScreen === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveScreen(item.id)}
                  title={item.label}
                  className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl flex items-center gap-3 text-xs font-bold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#5E72E4]/15 text-[#F8FAFC] border border-[#5E72E4]/40'
                      : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#1E293B]/70 border border-transparent'
                  } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#5E72E4]' : ''}`} />
                  {!sidebarCollapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                  {item.id === 'RISK_DESK' && openTradesCount > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md bg-[#00E676]/20 text-[#00E676] font-mono text-[10px] font-extrabold ${
                        sidebarCollapsed ? 'absolute ml-6 -mt-5' : ''
                      }`}
                    >
                      {openTradesCount}
                    </span>
                  )}
                </button>
              );
            })}

            <div className="pt-3 mt-3 border-t border-[#283548] space-y-1">
              <button
                type="button"
                onClick={() => setActiveScreen('ALERTS')}
                title="Alerts Surveillance"
                className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl flex items-center gap-3 text-xs font-bold transition-colors cursor-pointer ${
                  activeScreen === 'ALERTS'
                    ? 'bg-[#11CDEF]/15 text-[#11CDEF] border border-[#11CDEF]/40'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#1E293B]/70 border border-transparent'
                } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
              >
                <Bell className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate flex-1 text-left">Surveillance</span>}
                {!sidebarCollapsed && activeAlertsCount > 0 && (
                  <span className="font-mono text-[10px] text-[#11CDEF] font-bold">{activeAlertsCount}</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveScreen('HISTORY')}
                title="Notification History"
                className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl flex items-center gap-3 text-xs font-bold transition-colors cursor-pointer ${
                  activeScreen === 'HISTORY'
                    ? 'bg-[#FFD700]/15 text-[#FFD700] border border-[#FFD700]/40'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#1E293B]/70 border border-transparent'
                } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
              >
                <History className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate flex-1 text-left">Alert History</span>}
                {!sidebarCollapsed && triggeredHistoryCount > 0 && (
                  <span className="font-mono text-[10px] text-[#FFD700] font-bold">{triggeredHistoryCount}</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveScreen('BACKUP_RECOVERY')}
                title="Backup & Recovery Centre"
                className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl flex items-center gap-3 text-xs font-bold transition-colors cursor-pointer ${
                  activeScreen === 'BACKUP_RECOVERY'
                    ? 'bg-[#5E72E4]/15 text-[#F8FAFC] border border-[#5E72E4]/40'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#1E293B]/70 border border-transparent'
                } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
              >
                <Archive className={`w-4 h-4 shrink-0 ${activeScreen === 'BACKUP_RECOVERY' ? 'text-[#11CDEF]' : ''}`} />
                {!sidebarCollapsed && <span className="truncate flex-1 text-left">Backup &amp; Recovery</span>}
              </button>
              <button
                type="button"
                onClick={() => setActiveScreen('SETTINGS')}
                title="Settings & REST Diagnostics"
                className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl flex items-center gap-3 text-xs font-bold transition-colors cursor-pointer ${
                  activeScreen === 'SETTINGS'
                    ? 'bg-[#5E72E4]/15 text-[#F8FAFC] border border-[#5E72E4]/40'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#1E293B]/70 border border-transparent'
                } ${sidebarCollapsed ? 'justify-center px-0' : ''}`}
              >
                <Settings className={`w-4 h-4 shrink-0 ${activeScreen === 'SETTINGS' ? 'text-[#5E72E4]' : ''}`} />
                {!sidebarCollapsed && <span className="truncate flex-1 text-left">Settings</span>}
              </button>
            </div>
          </div>

          <div className="p-2.5 border-t border-[#283548]">
            <button
              type="button"
              onClick={toggleSidebar}
              className="w-full min-h-[40px] rounded-xl bg-[#1E293B]/70 hover:bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC] flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer"
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
              {!sidebarCollapsed && <span>Collapse Rail</span>}
            </button>
          </div>
        </aside>

        {/* Scrollable Content Viewport */}
        <main className="flex-1 min-w-0 pb-24 md:pb-12">
          <div className="max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-5">
            {activeScreen !== 'DASHBOARD' && <SapplerIntelligenceSummary variant="strip" />}
            {children}
          </div>
        </main>
      </div>

      {/* Mobile Fixed 6-Item Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#111827]/95 backdrop-blur border-t border-[#283548] grid grid-cols-6 px-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeScreen === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveScreen(item.id)}
              className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition-colors cursor-pointer ${
                isActive ? 'text-[#5E72E4]' : 'text-[#64748B] hover:text-[#94A3B8]'
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5" />
                {item.id === 'RISK_DESK' && openTradesCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#00E676] text-[#090D1A] font-mono text-[9px] font-extrabold flex items-center justify-center">
                    {openTradesCount}
                  </span>
                )}
              </div>
              <span className="truncate max-w-full">{item.mobileLabel ?? item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Global Toast / Snackbar Queue */}
      {safeToasts.length > 0 && (
        <div className="fixed top-16 right-3 sm:right-5 z-50 flex flex-col gap-2 w-[calc(100vw-24px)] sm:w-96 pointer-events-none">
          {safeToasts.map((t) => {
            const styles =
              t.variant === 'success'
                ? 'border-[#00E676]/50 bg-[#111827] text-[#00E676]'
                : t.variant === 'error'
                  ? 'border-[#FF3366]/50 bg-[#111827] text-[#FF3366]'
                  : t.variant === 'warning'
                    ? 'border-[#FFD700]/50 bg-[#111827] text-[#FFD700]'
                    : 'border-[#11CDEF]/50 bg-[#111827] text-[#11CDEF]';
            const Icon =
              t.variant === 'success'
                ? CheckCircle2
                : t.variant === 'error' || t.variant === 'warning'
                  ? AlertTriangle
                  : Info;

            return (
              <div
                key={t.id}
                className={`pointer-events-auto rounded-xl border p-3 shadow-2xl flex items-start gap-2.5 ${styles}`}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-extrabold text-[#F8FAFC]">{t.title}</div>
                  <div className="text-[11px] text-[#94A3B8] leading-snug mt-0.5 break-words">{t.message}</div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  className="text-[#64748B] hover:text-[#F8FAFC] p-0.5 cursor-pointer"
                  aria-label="Dismiss notification"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

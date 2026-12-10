import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  History,
  Info,
  Plus,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Target,
  Trash2,
  Volume2,
  VolumeX,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  formatPrice,
  formatRawPrice,
  formatRelativeTime,
  getConditionLabel,
  getUnitLabel,
} from '../engine/calculations';
import type {
  NotificationChannelStatus,
  SurveillanceSetupState,
  SurveillanceZoneDiagnostics,
} from '../engine/intelligence/types';
import { useArgonStore } from '../store/useArgonStore';
import { AccuracyValidationCentre } from '../components/widgets/AccuracyValidationCentre';
import { ModuleConclusionBar } from '../components/conclusions/ModuleConclusionBar';
import { buildSurveillanceConclusion } from '../engine/conclusions/deskConclusions';

type AlertsLocalTab = 'SURVEILLANCE' | 'ACCURACY';

function getChannelBadgeClass(status: NotificationChannelStatus): string {
  switch (status) {
    case 'WORKING':
      return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35';
    case 'BLOCKED':
      return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35';
    case 'FAILED':
      return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35';
    case 'UNSUPPORTED':
      return 'bg-[#64748B]/15 text-[#94A3B8] border-[#64748B]/35';
    default:
      return 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35';
  }
}

function getSurveillanceStateBadge(state: SurveillanceSetupState): string {
  switch (state) {
    case 'CONFIRMED':
      return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35';
    case 'ZONE_REACHED':
    case 'AWAITING_CONFIRMATION':
      return 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35';
    case 'APPROACHING_ZONE':
      return 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/35';
    case 'INVALIDATED':
      return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35';
    case 'EXPIRED':
      return 'bg-[#64748B]/15 text-[#94A3B8] border-[#64748B]/35';
    default:
      return 'bg-[#5E72E4]/15 text-[#A5B4FC] border-[#5E72E4]/35';
  }
}

export function AlertsScreen() {
  const alerts = useArgonStore((s) => s.alerts);
  const instruments = useArgonStore((s) => s.instruments);
  const predefinedSR = useArgonStore((s) => s.predefinedSR);
  const selectedSymbol = useArgonStore((s) => s.selectedSymbol);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const xauAnalysisReport = useArgonStore((s) => s.xauAnalysisReport);
  const isAnalyzing = useArgonStore((s) => s.isAnalyzing);
  const autoSrMonitorEnabled = useArgonStore((s) => s.autoSrMonitorEnabled);
  const setAutoSrMonitorEnabled = useArgonStore((s) => s.setAutoSrMonitorEnabled);
  const entryZoneServiceEnabled = useArgonStore((s) => s.entryZoneServiceEnabled);
  const setEntryZoneServiceEnabled = useArgonStore((s) => s.setEntryZoneServiceEnabled);
  const entryZoneWarningHistory = useArgonStore((s) => s.entryZoneWarningHistory);
  const clearEntryZoneLog = useArgonStore((s) => s.clearEntryZoneLog);
  const monitoredSurveillanceSetups = useArgonStore((s) => s.monitoredSurveillanceSetups);
  const removeMonitoredSetup = useArgonStore((s) => s.removeMonitoredSetup);
  const immutableAlertSnapshots = useArgonStore((s) => s.immutableAlertSnapshots);
  const simulateSrHit = useArgonStore((s) => s.simulateSrHit);
  const simulateEntryZoneArrival = useArgonStore((s) => s.simulateEntryZoneArrival);
  const createAlert = useArgonStore((s) => s.createAlert);
  const toggleAlertActive = useArgonStore((s) => s.toggleAlertActive);
  const deleteAlert = useArgonStore((s) => s.deleteAlert);
  const openCreateAlertModal = useArgonStore((s) => s.openCreateAlertModal);
  const openPlaceTradeModal = useArgonStore((s) => s.openPlaceTradeModal);
  const setActiveScreen = useArgonStore((s) => s.setActiveScreen);
  const setSelectedSymbol = useArgonStore((s) => s.setSelectedSymbol);
  const recomputeAnalysis = useArgonStore((s) => s.recomputeAnalysis);
  const refreshPrimaryXau = useArgonStore((s) => s.refreshPrimaryXau);

  // 7-Part Notification & Audio/Haptic Diagnostics store bindings
  const notificationDiagnostics = useArgonStore((s) => s.notificationDiagnostics);
  const refreshNotificationDiagnostics = useArgonStore(
    (s) => s.refreshNotificationDiagnostics
  );
  const enableNotificationsWithDiagnostics = useArgonStore(
    (s) => s.enableNotificationsWithDiagnostics
  );
  const activateAudioWithDiagnostics = useArgonStore((s) => s.activateAudioWithDiagnostics);
  const toggleAudioMute = useArgonStore((s) => s.toggleAudioMute);
  const runNotificationChannelTest = useArgonStore((s) => s.runNotificationChannelTest);

  const [activeTab, setActiveTab] = useState<AlertsLocalTab>('SURVEILLANCE');
  const [testingChannels, setTestingChannels] = useState(false);

  // Sync live browser notification diagnostics on mount & trigger analysis if candles exist but report hasn't hydrated yet
  useEffect(() => {
    refreshNotificationDiagnostics();
    if (!xauAnalysisReport && !isAnalyzing) {
      recomputeAnalysis();
    }
  }, [refreshNotificationDiagnostics, xauAnalysisReport, isAnalyzing, recomputeAnalysis]);

  const activeCustomAlerts = useMemo(
    () => (Array.isArray(alerts) ? alerts.filter((a) => !a.isTriggered) : []),
    [alerts]
  );
  const triggeredAlerts = useMemo(
    () => (Array.isArray(alerts) ? alerts.filter((a) => a.isTriggered) : []),
    [alerts]
  );

  const monitoredZones = Array.isArray(xauAnalysisReport?.monitoredEntryZones)
    ? xauAnalysisReport.monitoredEntryZones.slice(0, 6)
    : [];
  const monitoredPredefinedSymbols = useMemo(
    () => Object.keys(predefinedSR ?? {}).slice(0, 4),
    [predefinedSR]
  );

  // Real candle counts for XAU/USD across timeframes (matches store key `${symbol}_${interval}`)
  const xauCandleCounts = useMemo(() => {
    const getCount = (interval: string) => {
      const candles = seriesCache?.[`XAU/USD_${interval}`]?.candles;
      return Array.isArray(candles) ? candles.length : 0;
    };
    return {
      D1: getCount('1day'),
      H4: getCount('4h'),
      H1: getCount('1h'),
      M30: getCount('30min'),
      M15: getCount('15min'),
    };
  }, [seriesCache]);

  // Transparent Surveillance Zone Diagnostics (Part 4 of Notification & Surveillance brief)
  const zoneDiagnostics = useMemo<SurveillanceZoneDiagnostics>(() => {
    const isXau = selectedSymbol.toUpperCase() === 'XAU/USD';
    const reportAvailable = Boolean(xauAnalysisReport);
    const reportSymbol = xauAnalysisReport?.symbol ?? null;
    const reportTf = xauAnalysisReport?.primaryTimeframe ?? null;
    const dataReliable = Boolean(xauAnalysisReport?.isDataReliable);
    const reportGenUtc =
      xauAnalysisReport?.intelligence?.generatedAtUtc ??
      xauAnalysisReport?.generatedAtUtc ??
      null;
    const analyticalCount = monitoredZones.length;
    const manualSetupCount = monitoredSurveillanceSetups.length;
    const totalCount = analyticalCount + manualSetupCount;

    if (!isXau) {
      return {
        surveillanceActive: entryZoneServiceEnabled,
        selectedSymbol,
        isXauUsd: false,
        reportAvailable,
        reportSymbol,
        reportTimeframe: reportTf,
        dataReliable,
        reportGeneratedAtUtc: reportGenUtc,
        analyticalZoneCount: analyticalCount,
        manualMonitoredSetupCount: manualSetupCount,
        totalLiveMonitoredCount: totalCount,
        status: 'SYMBOL_MISMATCH',
        diagnosticMessage: `Active symbol is ${selectedSymbol}. Analytical Entry-Zone Surveillance targets XAU/USD; switch back to XAU/USD to refresh Gold zones.`,
        errorDetail: null,
      };
    }

    if (!reportAvailable) {
      const hasAnyXauCandles = xauCandleCounts.D1 > 0 || xauCandleCounts.H4 > 0;
      return {
        surveillanceActive: entryZoneServiceEnabled,
        selectedSymbol,
        isXauUsd: true,
        reportAvailable: false,
        reportSymbol: null,
        reportTimeframe: null,
        dataReliable: false,
        reportGeneratedAtUtc: null,
        analyticalZoneCount: 0,
        manualMonitoredSetupCount: manualSetupCount,
        totalLiveMonitoredCount: manualSetupCount,
        status: 'LOADING_CANDLES',
        diagnosticMessage: hasAnyXauCandles
          ? 'XAU/USD historical candles are cached locally, awaiting analytical engine pass.'
          : 'No verified XAU/USD candles loaded yet. Load XAU/USD market data to compute valid analytical entry zones.',
        errorDetail: isAnalyzing ? 'Analytical worker currently computing...' : null,
      };
    }

    if (!dataReliable) {
      return {
        surveillanceActive: entryZoneServiceEnabled,
        selectedSymbol,
        isXauUsd: true,
        reportAvailable: true,
        reportSymbol,
        reportTimeframe: reportTf,
        dataReliable: false,
        reportGeneratedAtUtc: reportGenUtc,
        analyticalZoneCount: analyticalCount,
        manualMonitoredSetupCount: manualSetupCount,
        totalLiveMonitoredCount: totalCount,
        status: 'DATA_UNRELIABLE',
        diagnosticMessage:
          xauAnalysisReport?.dataReliabilityNote ??
          'Loaded candle history is insufficient or stale; analytical entry zones are withheld rather than invented.',
        errorDetail: xauAnalysisReport?.dataReliabilityNote ?? null,
      };
    }

    if (analyticalCount === 0) {
      return {
        surveillanceActive: entryZoneServiceEnabled,
        selectedSymbol,
        isXauUsd: true,
        reportAvailable: true,
        reportSymbol,
        reportTimeframe: reportTf,
        dataReliable: true,
        reportGeneratedAtUtc: reportGenUtc,
        analyticalZoneCount: 0,
        manualMonitoredSetupCount: manualSetupCount,
        totalLiveMonitoredCount: manualSetupCount,
        status: 'NO_VALID_ZONES',
        diagnosticMessage: `Analysis on ${reportTf ?? 'D1'} completed without any unbroken support/resistance entry zones meeting distance criteria. No synthetic zones were invented.`,
        errorDetail: null,
      };
    }

    return {
      surveillanceActive: entryZoneServiceEnabled,
      selectedSymbol,
      isXauUsd: true,
      reportAvailable: true,
      reportSymbol,
      reportTimeframe: reportTf,
      dataReliable: true,
      reportGeneratedAtUtc: reportGenUtc,
      analyticalZoneCount: analyticalCount,
      manualMonitoredSetupCount: manualSetupCount,
      totalLiveMonitoredCount: totalCount,
      status: 'READY',
      diagnosticMessage: `Subscribed to verified ${reportSymbol ?? 'XAU/USD'} (${reportTf ?? 'D1'}) analytics — ${analyticalCount} analytical zone(s) active.`,
      errorDetail: null,
    };
  }, [
    selectedSymbol,
    xauAnalysisReport,
    monitoredZones.length,
    monitoredSurveillanceSetups.length,
    entryZoneServiceEnabled,
    xauCandleCounts.D1,
    xauCandleCounts.H4,
    isAnalyzing,
  ]);

  const surveillanceConclusion = useMemo(
    () =>
      buildSurveillanceConclusion({
        zoneDiagnostics,
        notificationDiagnostics,
        activeCustomAlertsCount: activeCustomAlerts.length,
        monitoredSetups: monitoredSurveillanceSetups,
        entryZoneServiceEnabled,
      }),
    [
      zoneDiagnostics,
      notificationDiagnostics,
      activeCustomAlerts.length,
      monitoredSurveillanceSetups,
      entryZoneServiceEnabled,
    ]
  );

  const handleTestChannels = async () => {
    setTestingChannels(true);
    try {
      await runNotificationChannelTest();
    } finally {
      setTestingChannels(false);
    }
  };

  const permBadgeClass =
    notificationDiagnostics.permission === 'GRANTED'
      ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35'
      : notificationDiagnostics.permission === 'DENIED'
        ? 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35'
        : notificationDiagnostics.permission === 'UNSUPPORTED'
          ? 'bg-[#64748B]/15 text-[#94A3B8] border-[#64748B]/35'
          : 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35';

  const channelList = [
    notificationDiagnostics.channels.DESKTOP,
    notificationDiagnostics.channels.IN_APP,
    notificationDiagnostics.channels.AUDIO,
    notificationDiagnostics.channels.HAPTIC,
  ];

  return (
    <div className="space-y-5 pb-10">
      {/* Top 3-Tab Segmented Switcher + New Alert CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl bg-[#111827] p-1 border border-[#1E283D]">
          <button
            type="button"
            onClick={() => setActiveTab('SURVEILLANCE')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'SURVEILLANCE'
                ? 'bg-[#5E72E4] text-white'
                : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <BellRing className="w-3.5 h-3.5" />
            <span>
              Active Surveillance ({activeCustomAlerts.length + monitoredSurveillanceSetups.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveScreen('HISTORY')}
            className="px-3.5 py-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <History className="w-3.5 h-3.5 text-[#FFD700]" />
            <span>Notification History ({triggeredAlerts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ACCURACY')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'ACCURACY'
                ? 'bg-[#5E72E4] text-white'
                : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5 text-[#11CDEF]" />
            <span>Accuracy &amp; Validation ({immutableAlertSnapshots.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => openCreateAlertModal()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#11CDEF] hover:bg-[#38BDF8] text-[#090D1A] text-xs font-extrabold transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>New Alert</span>
        </button>
      </div>

      {activeTab === 'ACCURACY' ? (
        <AccuracyValidationCentre />
      ) : (
        <>
          {/* Surveillance & Channel Readiness Conclusion */}
          <ModuleConclusionBar conclusion={surveillanceConclusion} />

          {/* 7-Part System Notification & Audio/Haptic Diagnostics Panel */}
          <section className="rounded-xl border border-[#1E283D] bg-[#111827] overflow-hidden">
            <div className="px-4 py-3.5 border-b border-[#1E283D] bg-[#0F172A]/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#11CDEF]/15 border border-[#11CDEF]/30 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 text-[#11CDEF]" />
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-[#F8FAFC]">
                      System Notification &amp; Audio/Haptic Channel Diagnostics
                    </h2>
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase border ${permBadgeClass}`}
                    >
                      BROWSER PERMISSION: {notificationDiagnostics.permission}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                    <span
                      className={`px-1.5 py-0.5 rounded border ${
                        notificationDiagnostics.isSecureContext
                          ? 'bg-[#00E676]/10 text-[#00E676] border-[#00E676]/30'
                          : 'bg-[#FF3366]/10 text-[#FF3366] border-[#FF3366]/30'
                      }`}
                    >
                      {notificationDiagnostics.isSecureContext
                        ? 'SECURE CONTEXT (HTTPS)'
                        : 'INSECURE CONTEXT'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border ${
                        notificationDiagnostics.isEmbeddedIframe
                          ? 'bg-[#FFD700]/10 text-[#FFD700] border-[#FFD700]/30'
                          : 'bg-[#1E293B] text-[#CBD5E1] border-[#283548]'
                      }`}
                    >
                      {notificationDiagnostics.isEmbeddedIframe
                        ? 'EMBEDDED IFRAME CONTEXT'
                        : 'TOP-LEVEL BROWSER TAB'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border ${
                        notificationDiagnostics.audioUnlocked && !notificationDiagnostics.audioMuted
                          ? 'bg-[#00E676]/10 text-[#00E676] border-[#00E676]/30'
                          : notificationDiagnostics.audioMuted
                            ? 'bg-[#FFD700]/10 text-[#FFD700] border-[#FFD700]/30'
                            : 'bg-[#1E293B] text-[#94A3B8] border-[#283548]'
                      }`}
                    >
                      AUDIO:{' '}
                      {notificationDiagnostics.audioMuted
                        ? 'MUTED'
                        : notificationDiagnostics.audioUnlocked
                          ? 'UNLOCKED'
                          : 'AWAITING USER GESTURE'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded border bg-[#1E293B] text-[#94A3B8] border-[#283548]">
                      HAPTIC: {notificationDiagnostics.hapticSupported ? 'API PRESENT' : 'UNSUPPORTED'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {notificationDiagnostics.permission !== 'GRANTED' &&
                  notificationDiagnostics.notificationApiSupported && (
                    <button
                      type="button"
                      onClick={() => void enableNotificationsWithDiagnostics()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-bold transition-colors"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      <span>ENABLE NOTIFICATIONS</span>
                    </button>
                  )}

                <button
                  type="button"
                  onClick={() => void activateAudioWithDiagnostics()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#11CDEF]/40 bg-[#11CDEF]/10 hover:bg-[#11CDEF]/20 text-[#11CDEF] text-xs font-bold transition-colors"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>
                    {notificationDiagnostics.audioUnlocked ? 'Chime Ready' : 'Activate Audio'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={toggleAudioMute}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#FFD700]/50 text-[#CBD5E1] text-xs font-bold transition-colors"
                  title={notificationDiagnostics.audioMuted ? 'Unmute audio chimes' : 'Mute audio chimes'}
                >
                  {notificationDiagnostics.audioMuted ? (
                    <>
                      <VolumeX className="w-3.5 h-3.5 text-[#FF3366]" />
                      <span>Muted</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3.5 h-3.5 text-[#00E676]" />
                      <span>Audio On</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleTestChannels()}
                  disabled={testingChannels}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00E676] hover:bg-[#00C853] disabled:opacity-60 text-[#090D1A] text-xs font-extrabold transition-colors"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{testingChannels ? 'Testing...' : 'TEST NOTIFICATION'}</span>
                </button>
              </div>
            </div>

            <div className="p-4 space-y-4">
              {/* Browser Denied / Embedded Iframe Guidance */}
              {(notificationDiagnostics.permission === 'DENIED' ||
                notificationDiagnostics.isEmbeddedIframe) && (
                <div className="rounded-lg border border-[#FF3366]/35 bg-[#FF3366]/[0.06] p-3 text-xs text-[#CBD5E1] space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-[#FF3366]">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>
                      {notificationDiagnostics.permission === 'DENIED'
                        ? 'Browser Desktop Notifications Are Blocked By Site Settings'
                        : 'Running Inside An Embedded Preview Frame'}
                    </span>
                  </div>
                  {notificationDiagnostics.permission === 'DENIED' ? (
                    <ol className="list-decimal list-inside space-y-0.5 text-[11px] text-[#CBD5E1]">
                      <li>
                        Click the site settings / padlock icon to the left of your browser&apos;s
                        address bar.
                      </li>
                      <li>
                        Locate <strong>Notifications</strong> and change it from{' '}
                        <code className="font-mono text-[#FF3366]">Block</code> to{' '}
                        <code className="font-mono text-[#00E676]">Allow</code>.
                      </li>
                      <li>
                        Reload the page, then click <strong>TEST NOTIFICATION</strong> to confirm
                        the desktop channel status turns <code className="font-mono">WORKING</code>.
                      </li>
                    </ol>
                  ) : (
                    <p className="text-[11px] text-[#CBD5E1]">
                      Some browsers restrict native <code className="font-mono">Notification</code>{' '}
                      permission prompts inside embedded iframes. Open the app in a standalone
                      top-level tab if desktop permission requests are blocked. In-App alerts and
                      Web Audio chimes continue operating inside this frame once activated.
                    </p>
                  )}
                </div>
              )}

              {/* Individual Channel Test Results (4-Column Grid) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#64748B] font-bold">
                    Individual Channel Verification Results (Reported Only After Real Runtime Check)
                  </span>
                  <button
                    type="button"
                    onClick={refreshNotificationDiagnostics}
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-[#94A3B8] hover:text-[#11CDEF]"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Re-check APIs</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {channelList.map((ch) => (
                    <div
                      key={ch.channel}
                      className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#F8FAFC]">{ch.label}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold border ${getChannelBadgeClass(
                            ch.status
                          )}`}
                        >
                          {ch.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#94A3B8] leading-snug">{ch.detail}</p>
                      <div className="font-mono text-[10px] text-[#64748B] tabular-nums">
                        {ch.testedAtUtc
                          ? `Checked ${ch.testedAtUtc.slice(11, 19)} UTC`
                          : 'Not yet tested'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Channel Telemetry Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono text-[11px]">
                <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-2.5">
                  <div className="text-[10px] text-[#64748B] uppercase">SURVEILLANCE SERVICE</div>
                  <div
                    className={`font-bold mt-0.5 ${
                      entryZoneServiceEnabled ? 'text-[#00E676]' : 'text-[#FFD700]'
                    }`}
                  >
                    {entryZoneServiceEnabled ? 'ACTIVE (60s COOLDOWN)' : 'PAUSED'}
                  </div>
                </div>
                <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-2.5">
                  <div className="text-[10px] text-[#64748B] uppercase">MONITORED ZONES</div>
                  <div className="font-bold text-[#F8FAFC] mt-0.5 tabular-nums">
                    {monitoredZones.length} Analytical • {monitoredSurveillanceSetups.length} Setups
                  </div>
                </div>
                <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-2.5">
                  <div className="text-[10px] text-[#64748B] uppercase">LAST SUCCESS</div>
                  <div className="text-[#00E676] truncate mt-0.5" title={notificationDiagnostics.lastSuccessSummary ?? ''}>
                    {notificationDiagnostics.lastSuccessAtUtc
                      ? `${notificationDiagnostics.lastSuccessAtUtc.slice(11, 19)} UTC — ${
                          notificationDiagnostics.lastSuccessSummary ?? 'OK'
                        }`
                      : 'None recorded'}
                  </div>
                </div>
                <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-2.5">
                  <div className="text-[10px] text-[#64748B] uppercase">LAST FAILURE</div>
                  <div className="text-[#FF3366] truncate mt-0.5" title={notificationDiagnostics.lastFailureReason ?? ''}>
                    {notificationDiagnostics.lastFailureAtUtc
                      ? `${notificationDiagnostics.lastFailureAtUtc.slice(11, 19)} UTC — ${
                          notificationDiagnostics.lastFailureReason ?? 'Error'
                        }`
                      : 'None recorded'}
                  </div>
                </div>
              </div>

              {/* Honest Background Notification Capability Matrix */}
              <div className="space-y-2 pt-2 border-t border-[#1E283D]">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#64748B] font-bold">
                  Background Delivery Capability Matrix (Honest Browser Scope)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {notificationDiagnostics.backgroundCapabilities.map((cap) => (
                    <div
                      key={cap.scenario}
                      className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-bold text-[#F8FAFC]">{cap.label}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold border shrink-0 ${
                            cap.status === 'SUPPORTED'
                              ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35'
                              : cap.status === 'CONDITIONAL'
                                ? 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35'
                                : 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35'
                          }`}
                        >
                          {cap.status === 'NOT_IMPLEMENTED' ? 'NOT SUPPORTED' : cap.status}
                        </span>
                      </div>
                      <p className="text-[10px] text-[#94A3B8] leading-snug">{cap.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Analytical Entry-Zone Surveillance Service Section */}
          <section className="rounded-xl border border-[#1E283D] bg-[#111827] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1E283D] bg-[#0F172A]/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#FFD700]/15 border border-[#FFD700]/35 flex items-center justify-center">
                  <Target className="w-4 h-4 text-[#FFD700]" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-[#F8FAFC]">
                    Analytical Entry-Zone Surveillance Service
                  </h2>
                  <p className="text-[11px] text-[#94A3B8]">
                    Monitors verified XAU/USD structural zones &amp; Analytics-added setups (60s
                    cooldown • advisory alerts only, never auto-executes)
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void simulateEntryZoneArrival()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FFD700]/40 bg-[#FFD700]/10 hover:bg-[#FFD700]/20 text-[#FFD700] text-xs font-bold transition-colors"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Simulate Entry-Zone Arrival</span>
                </button>

                <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-mono font-bold text-[#F8FAFC]">
                  <input
                    type="checkbox"
                    checked={entryZoneServiceEnabled}
                    onChange={(e) => setEntryZoneServiceEnabled(e.target.checked)}
                    className="w-4 h-4 accent-[#11CDEF]"
                  />
                  <span>{entryZoneServiceEnabled ? 'ACTIVE' : 'PAUSED'}</span>
                </label>
              </div>
            </div>

            <div className="p-4 space-y-4">
              {/* Surveillance Zone Diagnostics Readout */}
              <div
                className={`rounded-lg border p-3 text-xs space-y-2 ${
                  zoneDiagnostics.status === 'READY'
                    ? 'border-[#00E676]/30 bg-[#00E676]/[0.05]'
                    : 'border-[#FFD700]/35 bg-[#FFD700]/[0.06]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-mono font-bold">
                    {zoneDiagnostics.status === 'READY' ? (
                      <Activity className="w-4 h-4 text-[#00E676]" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-[#FFD700]" />
                    )}
                    <span className="text-[#F8FAFC]">
                      SURVEILLANCE ZONE DIAGNOSTICS — {zoneDiagnostics.status}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!zoneDiagnostics.isXauUsd && (
                      <button
                        type="button"
                        onClick={() => setSelectedSymbol('XAU/USD')}
                        className="px-2.5 py-1 rounded bg-[#5E72E4] text-white font-bold text-[11px]"
                      >
                        Switch to XAU/USD
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => recomputeAnalysis()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#283548] bg-[#1E293B] hover:border-[#11CDEF]/50 text-[#11CDEF] font-bold text-[11px]"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Re-Run Analytics</span>
                    </button>
                    {xauCandleCounts.D1 === 0 && xauCandleCounts.H4 === 0 && (
                      <button
                        type="button"
                        onClick={() => void refreshPrimaryXau(true)}
                        className="px-2.5 py-1 rounded bg-[#11CDEF] text-[#090D1A] font-bold text-[11px]"
                      >
                        Load XAU/USD Data
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-[#CBD5E1]">{zoneDiagnostics.diagnosticMessage}</p>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-[#94A3B8] tabular-nums">
                  <span>
                    Active Symbol: <strong className="text-[#F8FAFC]">{zoneDiagnostics.selectedSymbol}</strong>
                  </span>
                  <span>
                    Source TF:{' '}
                    <strong className="text-[#11CDEF]">
                      {zoneDiagnostics.reportTimeframe ?? 'UNLOADED'}
                    </strong>
                  </span>
                  <span>
                    Cached XAU Bars: D1={xauCandleCounts.D1} • H4={xauCandleCounts.H4} • H1=
                    {xauCandleCounts.H1} • M15={xauCandleCounts.M15}
                  </span>
                  <span>
                    Data Reliable:{' '}
                    <strong
                      className={zoneDiagnostics.dataReliable ? 'text-[#00E676]' : 'text-[#FFD700]'}
                    >
                      {zoneDiagnostics.dataReliable ? 'YES' : 'NO'}
                    </strong>
                  </span>
                </div>
              </div>

              {/* Part 6: Analytics-Added Monitored Setups (8-State Lifecycle) */}
              {monitoredSurveillanceSetups.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[#11CDEF] font-bold">
                      Analytics-Tracked Trade Setups ({monitoredSurveillanceSetups.length})
                    </span>
                    <span className="text-[10px] font-mono text-[#64748B]">
                      8-State Lifecycle • Advisory Only
                    </span>
                  </div>
                  <div className="space-y-2">
                    {monitoredSurveillanceSetups.map((setup) => {
                      const inst =
                        instruments.find((i) => i.symbol === setup.symbol) ?? instruments[0];
                      const dp = inst.decimalPlaces;
                      const latestEvent = setup.events[setup.events.length - 1];
                      return (
                        <div
                          key={setup.id}
                          className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3 space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 font-mono">
                              <span className="font-bold text-[#F8FAFC]">{setup.symbol}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                  setup.direction === 'BUY'
                                    ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35'
                                    : 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35'
                                }`}
                              >
                                {setup.direction} ({setup.sourceTimeframe})
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${getSurveillanceStateBadge(
                                  setup.state
                                )}`}
                              >
                                {setup.state}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  openPlaceTradeModal({
                                    symbol: setup.symbol,
                                    type: setup.direction,
                                    stopLoss: Number(formatRawPrice(setup.stopLoss, dp)),
                                    takeProfit: Number(formatRawPrice(setup.tp1, dp)),
                                  })
                                }
                                className="px-2 py-1 rounded border border-[#283548] bg-[#1E293B] text-[#11CDEF] text-[10px] font-bold hover:border-[#11CDEF]/50"
                              >
                                Order Ticket
                              </button>
                              <button
                                type="button"
                                onClick={() => removeMonitoredSetup(setup.id)}
                                className="p-1 rounded text-[#64748B] hover:text-[#FF3366]"
                                title="Remove Monitored Setup"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono text-[11px] tabular-nums">
                            <div>
                              <span className="text-[#64748B] block text-[9px]">ENTRY ZONE</span>
                              <span className="text-[#FFD700] font-bold">
                                {formatPrice(setup.entryZoneMin, dp)} –{' '}
                                {formatPrice(setup.entryZoneMax, dp)}
                              </span>
                            </div>
                            <div>
                              <span className="text-[#64748B] block text-[9px]">STOP LOSS</span>
                              <span className="text-[#FF3366] font-bold">
                                {formatPrice(setup.stopLoss, dp)}
                              </span>
                            </div>
                            <div>
                              <span className="text-[#64748B] block text-[9px]">TP1 / TP2</span>
                              <span className="text-[#00E676] font-bold">
                                {formatPrice(setup.tp1, dp)} / {formatPrice(setup.tp2, dp)}
                              </span>
                            </div>
                            <div>
                              <span className="text-[#64748B] block text-[9px]">INVALIDATION</span>
                              <span className="text-[#CBD5E1]">
                                {formatPrice(setup.invalidationLevel, dp)}
                              </span>
                            </div>
                            <div>
                              <span className="text-[#64748B] block text-[9px]">EXPIRES</span>
                              <span className="text-[#94A3B8]">
                                {setup.expiresAtUtc.slice(5, 16).replace('T', ' ')} UTC
                              </span>
                            </div>
                          </div>

                          <div className="text-[11px] text-[#94A3B8]">
                            <strong className="text-[#CBD5E1]">Confirmation:</strong>{' '}
                            {setup.confirmationCondition}
                            {latestEvent && (
                              <span className="block text-[10px] text-[#11CDEF] mt-0.5 font-mono">
                                Latest Event: {latestEvent.type} @{' '}
                                {formatPrice(latestEvent.price, dp)} ({latestEvent.timestampUtc.slice(11, 19)}{' '}
                                UTC) — {latestEvent.note}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Live Monitored Analytical Entry Zones */}
              <div className="space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#64748B] font-bold">
                  Live Monitored Analytical Zones ({monitoredZones.length})
                </div>
                {monitoredZones.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#283548] p-4 text-center text-xs text-[#94A3B8] space-y-1">
                    <div className="font-semibold text-[#CBD5E1]">
                      0 Live Analytical Entry Zones Currently Armed
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      {zoneDiagnostics.diagnosticMessage}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {monitoredZones.map((zone) => {
                      const inst =
                        instruments.find((i) => i.symbol === zone.symbol) ?? instruments[0];
                      const dp = inst.decimalPlaces;
                      return (
                        <div
                          key={zone.id}
                          className="rounded-lg border border-[#1E283D] bg-[#0B1120] px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-[#F8FAFC]">
                                {zone.symbol}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-[#1E293B] text-[#11CDEF] font-mono text-[10px] font-bold">
                                {zone.tierLabel}
                              </span>
                              <span className="font-mono text-[#FFD700] tabular-nums">
                                {formatPrice(zone.zoneMin, dp)} – {formatPrice(zone.zoneMax, dp)}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#94A3B8] font-mono tabular-nums">
                              Δ {zone.distancePips.toFixed(1)} {getUnitLabel(inst)} • SL{' '}
                              {formatPrice(zone.suggestedSl, dp)} • TP1{' '}
                              {formatPrice(zone.suggestedTp1, dp)} (1:{zone.riskReward.toFixed(2)}{' '}
                              R:R)
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              openPlaceTradeModal({
                                symbol: zone.symbol,
                                type: zone.recommendation === 'SELL' ? 'SELL' : 'BUY',
                                stopLoss: Number(formatRawPrice(zone.suggestedSl, dp)),
                                takeProfit: Number(formatRawPrice(zone.suggestedTp1, dp)),
                              })
                            }
                            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#11CDEF]/50 text-[#11CDEF] text-[11px] font-bold"
                          >
                            <span>Pre-fill SL/TP</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Recent 5 Entry-Zone UI Warnings Log */}
              {entryZoneWarningHistory.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[#1E283D]">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[#FFD700] font-bold">
                      Recent Entry-Zone Arrivals ({entryZoneWarningHistory.length})
                    </span>
                    <button
                      type="button"
                      onClick={clearEntryZoneLog}
                      className="text-[11px] font-mono text-[#94A3B8] hover:text-[#FF3366]"
                    >
                      Clear Log
                    </button>
                  </div>
                  <div className="space-y-2">
                    {entryZoneWarningHistory.slice(0, 5).map((w) => {
                      const inst =
                        instruments.find((i) => i.symbol === w.symbol) ?? instruments[0];
                      const isSim = Boolean(w.isSimulated) || w.headline.includes('[SIMULATED]');
                      return (
                        <div
                          key={w.id}
                          className={`rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                            isSim
                              ? 'border-[#11CDEF]/35 bg-[#11CDEF]/[0.05]'
                              : 'border-[#FFD700]/30 bg-[#FFD700]/[0.05]'
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              {isSim && (
                                <span className="px-1.5 py-0.5 rounded bg-[#11CDEF]/20 border border-[#11CDEF]/40 text-[#11CDEF] font-mono text-[10px] font-bold uppercase">
                                  SIMULATED
                                </span>
                              )}
                              <span className="font-bold text-[#F8FAFC]">{w.headline}</span>
                            </div>
                            <div className="text-[11px] text-[#CBD5E1]">
                              {w.detectedPattern} • {formatRelativeTime(w.triggeredAt)}
                              {isSim && (
                                <span className="ml-2 text-[10px] text-[#94A3B8]">
                                  (Excluded from live Accuracy stats)
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSymbol(w.symbol);
                                setActiveScreen('ANALYTICS');
                              }}
                              className="px-2.5 py-1 rounded border border-[#283548] bg-[#111827] text-[#11CDEF] text-[11px] font-bold"
                            >
                              Analysis
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openPlaceTradeModal({
                                  symbol: w.symbol,
                                  type: w.idea === 'SELL' ? 'SELL' : 'BUY',
                                  stopLoss: Number(formatRawPrice(w.stopLoss, inst.decimalPlaces)),
                                  takeProfit: Number(formatRawPrice(w.tp1, inst.decimalPlaces)),
                                })
                              }
                              className="px-2.5 py-1 rounded bg-[#5E72E4] text-white text-[11px] font-bold"
                            >
                              Order Ticket
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* S&R Level Surveillance Service Card + Predefined S&R Watchlist */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="rounded-xl border border-[#1E283D] bg-[#111827] p-4 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#00E676]/15 border border-[#00E676]/30 flex items-center justify-center">
                    <Radar className="w-4 h-4 text-[#00E676]" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-[#F8FAFC]">
                      Auto-Monitor Predefined S&amp;R Levels
                    </h2>
                    <p className="text-[11px] text-[#94A3B8]">
                      60-second per-level cooldown debouncing • Local browser storage audit logging
                    </p>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-mono font-bold text-[#F8FAFC]">
                  <input
                    type="checkbox"
                    checked={autoSrMonitorEnabled}
                    onChange={(e) => setAutoSrMonitorEnabled(e.target.checked)}
                    className="w-4 h-4 accent-[#00E676]"
                  />
                  <span>{autoSrMonitorEnabled ? 'ON' : 'OFF'}</span>
                </label>
              </div>

              <button
                type="button"
                onClick={() => void simulateSrHit()}
                className="w-full py-2 rounded-lg border border-[#11CDEF]/40 bg-[#11CDEF]/10 hover:bg-[#11CDEF]/20 text-[#11CDEF] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Simulate S&amp;R Level Hit (Tagged SIMULATED)</span>
              </button>

              {/* Predefined S&R Levels Monitored (First 4 Symbols) */}
              <div className="space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#64748B] font-bold">
                  Predefined S&amp;R Levels Monitored (Click to Simulate Hit)
                </div>
                <div className="space-y-2">
                  {monitoredPredefinedSymbols.map((sym) => {
                    const inst = instruments.find((i) => i.symbol === sym);
                    const dp = inst?.decimalPlaces ?? 2;
                    const lvls = predefinedSR[sym] ?? [];
                    return (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => void simulateSrHit(sym)}
                        className="w-full text-left rounded-lg border border-[#1E283D] hover:border-[#11CDEF]/45 bg-[#0B1120] p-2.5 transition-colors"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-bold text-[#F8FAFC]">{sym}</span>
                          <span className="font-mono text-[10px] text-[#11CDEF]">
                            Simulate Hit →
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-1.5 font-mono text-[10px] tabular-nums">
                          {lvls.slice(0, 3).map((l) => (
                            <span
                              key={l.id}
                              className={`px-1.5 py-0.5 rounded ${
                                l.type === 'SUPPORT'
                                  ? 'bg-[#00E676]/15 text-[#00E676]'
                                  : 'bg-[#FF3366]/15 text-[#FF3366]'
                              }`}
                            >
                              {l.type === 'SUPPORT' ? 'S' : 'R'} {formatPrice(l.price, dp)}
                            </span>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* One-Tap Smart Presets + Active Custom Alerts */}
            <section className="rounded-xl border border-[#1E283D] bg-[#111827] p-4 space-y-4">
              {/* One-Tap Smart Presets */}
              <div className="space-y-2">
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-[#11CDEF]">
                  One-Tap Smart Presets
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void createAlert({
                        symbol: 'XAU/USD',
                        condition: 'S_R_BREAKOUT',
                        targetPrice: 2740.0,
                        note: 'XAU/USD $2,740 Breakout Watch',
                      })
                    }
                    className="rounded-lg border border-[#FFD700]/30 bg-[#FFD700]/[0.06] hover:bg-[#FFD700]/15 p-2.5 text-left transition-colors"
                  >
                    <div className="font-mono text-xs font-bold text-[#FFD700]">
                      + XAU/USD $2,740 Breakout
                    </div>
                    <div className="text-[11px] text-[#94A3B8] mt-0.5">
                      Instant structural breakout surveillance
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void createAlert({
                        symbol: 'EUR/USD',
                        condition: 'APPROACHING_SUPPORT',
                        targetPrice: 1.082,
                        note: 'EUR/USD 1.0820 Institutional Support Demand',
                      })
                    }
                    className="rounded-lg border border-[#00E676]/30 bg-[#00E676]/[0.06] hover:bg-[#00E676]/15 p-2.5 text-left transition-colors"
                  >
                    <div className="font-mono text-xs font-bold text-[#00E676]">
                      + EUR/USD 1.0820 Support
                    </div>
                    <div className="text-[11px] text-[#94A3B8] mt-0.5">
                      Approach alert within 12 pips
                    </div>
                  </button>
                </div>
              </div>

              {/* Active Custom Alerts List */}
              <div className="space-y-2">
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-[#94A3B8]">
                  Active Custom Alerts ({activeCustomAlerts.length})
                </h2>
                {activeCustomAlerts.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#283548] p-5 text-center text-xs text-[#94A3B8]">
                    No custom alerts armed. Click &ldquo;+ New Alert&rdquo; or use a smart preset.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                    {activeCustomAlerts.map((a) => {
                      const inst = instruments.find((i) => i.symbol === a.symbol);
                      const dp = inst?.decimalPlaces ?? 2;
                      return (
                        <div
                          key={a.id}
                          className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 font-mono">
                              <span className="font-bold text-[#F8FAFC]">{a.symbol}</span>
                              <span className="px-1.5 py-0.5 rounded bg-[#1E293B] text-[#11CDEF] text-[10px]">
                                {getConditionLabel(a.condition)}
                              </span>
                              <span className="font-bold text-[#FFD700] tabular-nums">
                                @ {formatPrice(a.targetPrice, dp)}
                              </span>
                            </div>
                            {a.note && (
                              <div className="text-[11px] text-[#94A3B8] truncate mt-0.5">
                                {a.note}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <input
                              type="checkbox"
                              checked={a.isActive}
                              onChange={() => void toggleAlertActive(a.id)}
                              aria-label={`Toggle alert ${a.symbol}`}
                              className="w-4 h-4 accent-[#00E676] cursor-pointer"
                            />
                            <button
                              type="button"
                              onClick={() => void deleteAlert(a.id)}
                              className="p-1 rounded text-[#64748B] hover:text-[#FF3366]"
                              title="Delete Alert"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Triggered Preview Link */}
              <div className="pt-2 border-t border-[#1E283D] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs text-[#94A3B8]">
                  <CheckCircle2 className="w-4 h-4 text-[#FFD700]" />
                  <span>{triggeredAlerts.length} triggered audit records stored</span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab('ACCURACY')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#11CDEF] hover:text-[#38BDF8]"
                  >
                    <Info className="w-3.5 h-3.5" />
                    <span>Accuracy Centre</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveScreen('HISTORY')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#FFD700] hover:text-[#FACC15]"
                  >
                    <span>Full History</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

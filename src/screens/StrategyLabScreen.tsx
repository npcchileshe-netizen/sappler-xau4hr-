import React, { useMemo, useRef } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Download,
  FlaskConical,
  GitCompareArrows,
  History,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Upload,
} from 'lucide-react';
import { useArgonStore } from '../store/useArgonStore';
import {
  useStrategyLabStore,
  type StrategyLabPrimaryTab,
} from '../store/useStrategyLabStore';
import { buildDataProvenanceBundle } from '../engine/strategyLab/evaluator';
import { StrategyManagerTab } from '../components/strategyLab/StrategyManagerTab';
import { StrategyBuilderTab } from '../components/strategyLab/StrategyBuilderTab';
import { BacktestTab } from '../components/strategyLab/BacktestTab';
import { PaperTradingTab } from '../components/strategyLab/PaperTradingTab';
import { AnalyticsTab } from '../components/strategyLab/AnalyticsTab';
import { ComparisonTab } from '../components/strategyLab/ComparisonTab';
import { ModuleConclusionBar } from '../components/conclusions/ModuleConclusionBar';
import { MarketDataStatusBadge } from '../components/common/MarketDataStatusBadge';
import { deriveMarketApiStatus } from '../utils/safeData';
import { formatZambiaCat } from '../utils/timezone';
import { buildStrategyLabOverviewConclusion } from '../engine/conclusions/strategyLabConclusions';
import {
  PROMOTION_STATUS_META,
  resolveEffectivePromotionStatus,
} from '../engine/strategyLab/validationEngine';
import type { StrategyLifecycleStatus } from '../engine/strategyLab/types';
import type { TimeframeCode } from '../types/argon';

const PRIMARY_TABS: Array<{
  id: StrategyLabPrimaryTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'MANAGER', label: 'Strategy Manager', shortLabel: 'Manager', icon: ShieldCheck },
  { id: 'BUILDER', label: 'Builder', shortLabel: 'Builder', icon: Sliders },
  { id: 'BACKTEST', label: 'Backtest', shortLabel: 'Backtest', icon: History },
  { id: 'PAPER', label: 'Paper Desk', shortLabel: 'Paper', icon: Radio },
  { id: 'ANALYTICS', label: 'Analytics', shortLabel: 'Analytics', icon: BarChart3 },
  { id: 'COMPARE', label: 'Compare & WF', shortLabel: 'Compare', icon: GitCompareArrows },
];

const STATUS_META: Record<
  StrategyLifecycleStatus,
  { label: string; dot: string; text: string }
> = {
  DRAFT: { label: 'Draft', dot: 'bg-[#94A3B8]', text: 'text-[#CBD5E1]' },
  BACKTESTED: { label: 'Backtested', dot: 'bg-[#11CDEF]', text: 'text-[#11CDEF]' },
  PAPER_TESTING: { label: 'Paper Testing', dot: 'bg-[#00E676]', text: 'text-[#00E676]' },
  ARCHIVED: { label: 'Archived', dot: 'bg-[#FFD700]', text: 'text-[#FFD700]' },
};

export function StrategyLabScreen() {
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const connectionState = useArgonStore((s) => s.connectionState);
  const pushToast = useArgonStore((s) => s.pushToast);

  const {
    activeTab,
    setActiveTab,
    strategies,
    selectedStrategyId,
    activeDeployment,
    backtestArchive,
    lastBacktestResult,
    lastRuleEffectivenessReport,
    deepFetch,
    deepFetchHistoricalBars,
    paperState,
    journalEntries,
    storageKb,
    storageWarning,
    exportBackupJson,
    importBackupJson,
  } = useStrategyLabStore();

  const importInputRef = useRef<HTMLInputElement>(null);

  const inspectedStrategy =
    strategies.find((s) => s.id === selectedStrategyId) ?? strategies[0];

  const requiredTfs: TimeframeCode[] = useMemo(() => {
    const base: TimeframeCode[] = ['H4', 'H1', inspectedStrategy.primaryTimeframe];
    for (const tf of inspectedStrategy.supportingTimeframes) {
      if (!base.includes(tf)) base.push(tf);
    }
    return base;
  }, [inspectedStrategy]);

  const provenance = useMemo(
    () =>
      buildDataProvenanceBundle({
        symbol: inspectedStrategy.instrument,
        primaryTimeframe: inspectedStrategy.primaryTimeframe,
        requiredTimeframes: requiredTfs,
        seriesCache: seriesCache ?? {},
      }),
    [inspectedStrategy.instrument, inspectedStrategy.primaryTimeframe, requiredTfs, seriesCache]
  );

  const derivedStatus: StrategyLifecycleStatus = useMemo(() => {
    if (inspectedStrategy.status === 'ARCHIVED') return 'ARCHIVED';
    if (paperState.enabledStrategyIds.includes(inspectedStrategy.id)) return 'PAPER_TESTING';
    if (
      inspectedStrategy.status === 'BACKTESTED' ||
      backtestArchive.some((run) => run.strategyId === inspectedStrategy.id)
    ) {
      return 'BACKTESTED';
    }
    return inspectedStrategy.status ?? 'DRAFT';
  }, [inspectedStrategy, paperState.enabledStrategyIds, backtestArchive]);

  const statusMeta = STATUS_META[derivedStatus];

  const overviewConclusion = useMemo(
    () =>
      buildStrategyLabOverviewConclusion({
        activeStrategy: inspectedStrategy,
        lastBacktest: lastBacktestResult,
        paperOpenTrades: paperState.openPositions,
        paperClosedTrades: paperState.closedTrades,
        ruleReport: lastRuleEffectivenessReport,
        h4Bars: provenance.timeframes.H4?.closedBarCount ?? 0,
        h1Bars: provenance.timeframes.H1?.closedBarCount ?? 0,
        m15Bars: provenance.timeframes.M15?.closedBarCount ?? 0,
      }),
    [
      inspectedStrategy,
      lastBacktestResult,
      paperState.openPositions,
      paperState.closedTrades,
      lastRuleEffectivenessReport,
      provenance.timeframes,
    ]
  );

  const handleExportBackup = () => {
    const json = exportBackupJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xau4hr-strategy-lab-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    pushToast({
      title: 'JSON Backup Exported',
      message: `Saved ${strategies.length} version(s), ${backtestArchive.length} backtest snapshot(s), paper ledger, and ${journalEntries.length} journal entry(ies).`,
      variant: 'success',
    });
  };

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = importBackupJson(text);
      if (!res.ok) {
        pushToast({
          title: 'Import Failed',
          message: res.error ?? 'Invalid JSON backup file.',
          variant: 'error',
        });
      }
    } catch (err) {
      pushToast({
        title: 'Import Failed',
        message: err instanceof Error ? err.message : 'Unable to read backup file.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact Strategy Lab Command Header & Verified Data Coverage Strip */}
      <header className="bg-[#111827] border border-[#283548] rounded-xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <FlaskConical className="w-4 h-4 text-[#11CDEF] shrink-0" />
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-[#F8FAFC] truncate">
                STRATEGY LAB
              </h1>
              <span className="px-2 py-0.5 rounded bg-[#00E676]/12 border border-[#00E676]/45 text-[10px] font-mono font-bold text-[#00E676]">
                ACTIVE CONTROL: {activeDeployment.strategyName} ({activeDeployment.strategyVersion})
              </span>
              <span className="text-[#475569]">|</span>
              <span className="text-[11px] font-mono text-[#94A3B8]">
                Inspecting: <strong className="text-[#FFD700]">{inspectedStrategy.version}</strong>{' '}
                <span className="text-[#CBD5E1]">{inspectedStrategy.name}</span>
              </span>
              <span className="text-[#475569]">·</span>
              <span className={`inline-flex items-center gap-1.5 text-[11px] font-mono font-bold ${statusMeta.text}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
                {statusMeta.label}
              </span>
              {(() => {
                const promoStatus = resolveEffectivePromotionStatus(
                  inspectedStrategy,
                  paperState.enabledStrategyIds
                );
                const promoMeta = PROMOTION_STATUS_META[promoStatus];
                return (
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${promoMeta.badgeClass}`}
                    title={promoMeta.description}
                  >
                    Gate: {promoMeta.label}
                  </span>
                );
              })()}
              {(() => {
                const labApi = deriveMarketApiStatus(
                  connectionState,
                  seriesCache ?? {},
                  inspectedStrategy.instrument,
                  inspectedStrategy.primaryTimeframe
                );
                const labOpStatus =
                  labApi.operationalLabel === 'LIVE DATA'
                    ? 'LIVE_DATA'
                    : labApi.operationalLabel === 'DELAYED DATA'
                      ? 'DELAYED_DATA'
                      : labApi.operationalLabel === 'STALE DATA'
                        ? 'STALE_DATA'
                        : labApi.operationalLabel === 'CONNECTION ERROR'
                          ? 'CONNECTION_ERROR'
                          : 'HISTORICAL_DATA';
                return (
                  <MarketDataStatusBadge
                    operationalStatus={labOpStatus}
                    operationalLabel={labApi.operationalLabel}
                    retrievedAtCat={
                      labApi.lastUpdatedEpochMs ? formatZambiaCat(labApi.lastUpdatedEpochMs, false) : null
                    }
                    compact
                  />
                );
              })()}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums text-[#94A3B8]">
              <span>{inspectedStrategy.instrument}</span>
              <span className="text-[#475569]">|</span>
              <span>
                Coverage:{' '}
                <strong className="text-[#CBD5E1]">
                  {provenance.overlappingStartUtc?.slice(0, 10) ?? 'Not loaded'} →{' '}
                  {provenance.overlappingEndUtc?.slice(0, 10) ?? '—'} UTC
                </strong>
              </span>
              <span className="text-[#475569]">|</span>
              <span>
                Archives: <strong className="text-[#CBD5E1]">{backtestArchive.length}</strong> runs
              </span>
              <span className="text-[#475569]">|</span>
              <span>
                Local: <strong className="text-[#CBD5E1]">{storageKb} KB</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={deepFetch.isFetching}
              onClick={() =>
                void deepFetchHistoricalBars(inspectedStrategy.instrument, requiredTfs, 15000)
              }
              title="Paginates M15 up to 15,000 bars (~5 months, 3 credits) plus 5,000 bars on H1 (~7m) & H4 (~2.7y)"
              className="px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] disabled:opacity-60 text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${deepFetch.isFetching ? 'animate-spin' : ''}`} />
              <span>
                {deepFetch.isFetching
                  ? `Loading (${deepFetch.completedCount}/${deepFetch.totalCount})`
                  : 'Load Max History (15k M15)'}
              </span>
            </button>

            <button
              type="button"
              disabled={deepFetch.isFetching}
              onClick={() =>
                void deepFetchHistoricalBars(inspectedStrategy.instrument, requiredTfs, 5000)
              }
              title="Single-page maximum per timeframe (5,000 bars = 1 credit each)"
              className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] disabled:opacity-60 text-xs font-bold text-[#11CDEF] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Load 5,000 / TF</span>
            </button>

            <button
              type="button"
              onClick={handleExportBackup}
              className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-xs font-bold text-[#CBD5E1] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              title={`Export Strategy Lab JSON Backup (${storageKb} KB in local storage)`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </button>

            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                void handleImportFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-xs font-bold text-[#CBD5E1] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              title="Restore Strategy Lab from JSON Backup"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import</span>
            </button>
          </div>
        </div>

        {/* Verified Twelve Data Per-Timeframe Candle Coverage Strip */}
        <div className="pt-2.5 border-t border-[#1E293B] grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
          {(['H4', 'H1', inspectedStrategy.primaryTimeframe] as TimeframeCode[])
            .filter((tf, idx, arr) => arr.indexOf(tf) === idx)
            .map((tf) => {
              const info = provenance.timeframes[tf];
              const count = info?.closedBarCount ?? 0;
              const incCount = info?.incompleteBarCount ?? 0;
              const gaps = info?.missingCandlesCount ?? 0;
              const covDays = info?.coverageDays ?? 0;
              const covHours = info?.coverageHours ?? 0;
              const color =
                count >= 1000
                  ? 'text-[#00E676]'
                  : count >= 200
                    ? 'text-[#11CDEF]'
                    : 'text-[#FFD700]';
              return (
                <div
                  key={tf}
                  className="px-2.5 py-1.5 rounded-lg bg-[#090D1A] border border-[#1E293B] space-y-0.5 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#94A3B8] font-bold">
                      {tf}{' '}
                      <span className={`ml-1 ${color}`}>
                        {count.toLocaleString()} closed
                      </span>
                    </span>
                    <span className="text-[10px] text-[#64748B] truncate">
                      {covDays >= 1
                        ? `${covDays.toFixed(1)}d`
                        : `${covHours.toFixed(1)}h`}
                      {info?.fromCache
                        ? ' · Cached'
                        : info?.provider === 'Twelve Data'
                          ? info.pagesFetched > 1
                            ? ` · Verified (${info.pagesFetched}p)`
                            : ' · Verified'
                          : info?.provider && info.provider !== 'UNAVAILABLE'
                            ? ` · ${info.provider}`
                            : ''}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#64748B] truncate">
                    {info?.oldestBarUtc && info?.newestBarUtc
                      ? `${info.oldestBarUtc.slice(0, 10)} → ${info.newestBarUtc.slice(0, 16)} UTC`
                      : 'Not loaded'}
                  </div>
                  {(incCount > 0 || gaps > 0) && (
                    <div className="text-[10px] text-[#FFD700] truncate">
                      {incCount > 0 ? `${incCount} forming excl.` : ''}
                      {incCount > 0 && gaps > 0 ? ' · ' : ''}
                      {gaps > 0 ? `${gaps} gap(s)` : ''}
                    </div>
                  )}
                </div>
              );
            })}
        </div>

        {deepFetch.isFetching && deepFetch.currentStepLabel && (
          <div className="text-[11px] font-mono text-[#11CDEF]">
            {deepFetch.currentStepLabel} (respecting Twelve Data REST rate limits)
          </div>
        )}

        {!deepFetch.isFetching && deepFetch.paginationSummary && (
          <div className="text-[11px] font-mono text-[#00E676]">
            Latest Fetch: {deepFetch.paginationSummary}
          </div>
        )}

        {(provenance.warnings.length > 0 || deepFetch.lastError || storageWarning) && (
          <div className="rounded-lg bg-[#090D1A] border border-[#FFD700]/35 px-3 py-2 flex items-start gap-2 text-xs text-[#FFD700]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {deepFetch.lastError && <div>{deepFetch.lastError}</div>}
              {storageWarning && <div>{storageWarning}</div>}
              {provenance.warnings.slice(0, 3).map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* Strategy Lab Overall Research Verdict */}
      <ModuleConclusionBar conclusion={overviewConclusion} />

      {/* Zero-Overflow 6-Tab Primary Workspace Navigation (Desktop, Tablet & Mobile) */}
      <nav
        aria-label="Strategy Lab Primary Modules"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5 pb-1 border-b border-[#1E293B]"
      >
        {PRIMARY_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const badge =
            tab.id === 'PAPER' && paperState.openPositions.length > 0
              ? ` (${paperState.openPositions.length})`
              : tab.id === 'ANALYTICS' && journalEntries.length > 0
                ? ` · ${journalEntries.length}J`
                : '';

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#5E72E4]/20 text-[#F8FAFC] border border-[#5E72E4]/60'
                  : 'bg-[#111827] text-[#94A3B8] hover:text-[#F8FAFC] border border-[#1E293B] hover:border-[#283548]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#11CDEF]' : ''}`} />
              <span className="truncate">
                <span className="hidden md:inline">{tab.label}</span>
                <span className="md:hidden">{tab.shortLabel}</span>
                {badge}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Active Primary Workspace */}
      <div>
        {activeTab === 'MANAGER' && <StrategyManagerTab />}
        {activeTab === 'BUILDER' && <StrategyBuilderTab />}
        {activeTab === 'BACKTEST' && <BacktestTab />}
        {activeTab === 'PAPER' && <PaperTradingTab />}
        {activeTab === 'ANALYTICS' && <AnalyticsTab />}
        {activeTab === 'COMPARE' && <ComparisonTab />}
      </div>
    </div>
  );
}

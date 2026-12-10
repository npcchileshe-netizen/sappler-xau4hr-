import { create } from 'zustand';
import {
  TIMEFRAME_SPECS,
  type CachedSeries,
  type CandleStick,
  type TimeframeCode,
} from '../types/argon';
import {
  buildArchivedBacktestSnapshot,
  runHistoricalBacktest,
  runStrategyComparisonAndWalkForward,
  stepPaperTradingForwardTest,
} from '../engine/strategyLab/backtestEngine';
import { runRuleEffectivenessReport } from '../engine/strategyLab/ruleEffectiveness';
import {
  bumpStrategyVersionString,
  createExperiment001Preset,
  createInitialPaperTradingState,
} from '../engine/strategyLab/presets';
import {
  MAX_ARCHIVED_BACKTEST_SNAPSHOTS,
  buildDefaultStrategyLabState,
  buildStrategyLabBackupJson,
  estimateStrategyLabStorageKb,
  loadStrategyLabStorage,
  parseStrategyLabBackupJson,
  saveStrategyLabStorage,
} from '../engine/strategyLab/storage';
import type {
  ArchivedBacktestSnapshot,
  BacktestDateRangeRequest,
  BacktestRunResult,
  ExecutionCostProfile,
  JournalEntry,
  PaperTradingState,
  RejectedOpportunityRecord,
  RuleEffectivenessReport,
  StrategyComparisonReport,
  StrategyLifecycleStatus,
  StrategyRulesConfig,
  StrategyTradeRecord,
  StrategyVersion,
  WaitAuditItem,
} from '../engine/strategyLab/types';
import { useArgonStore } from './useArgonStore';
import { validateIncomingCandles } from '../utils/safeData';

export type StrategyLabPrimaryTab =
  | 'BUILDER'
  | 'BACKTEST'
  | 'PAPER'
  | 'ANALYTICS'
  | 'COMPARE';

export type StrategyLabTab = StrategyLabPrimaryTab | 'WAIT_AUDIT' | 'JOURNAL';

export type BacktestSubView = 'REPLAY' | 'OPPORTUNITIES' | 'RULE_EFFECTIVENESS';
export type AnalyticsSubView = 'OVERVIEW' | 'WAIT_AUDIT' | 'JOURNAL';

interface DeepFetchProgressState {
  isFetching: boolean;
  currentStepLabel: string | null;
  completedCount: number;
  totalCount: number;
  lastError: string | null;
  lastCompletedUtc: string | null;
}

interface StrategyLabStoreState {
  activeTab: StrategyLabPrimaryTab;
  backtestSubView: BacktestSubView;
  analyticsSubView: AnalyticsSubView;
  selectedStrategyId: string;
  strategies: StrategyVersion[];
  defaultCostProfile: ExecutionCostProfile;
  paperState: PaperTradingState;
  journalEntries: JournalEntry[];
  backtestArchive: ArchivedBacktestSnapshot[];
  backtestDateRange: BacktestDateRangeRequest;
  lastBacktestResult: BacktestRunResult | null;
  lastRuleEffectivenessReport: RuleEffectivenessReport | null;
  lastComparisonReport: StrategyComparisonReport | null;
  waitHorizonBars: number;
  deepFetch: DeepFetchProgressState;
  storageKb: number;
  storageWarning: string | null;

  setActiveTab: (tab: StrategyLabTab) => void;
  setBacktestSubView: (view: BacktestSubView) => void;
  setAnalyticsSubView: (view: AnalyticsSubView) => void;
  setSelectedStrategyId: (id: string) => void;
  setDefaultCostProfile: (profile: ExecutionCostProfile) => void;
  setBacktestDateRange: (range: BacktestDateRangeRequest) => void;
  setWaitHorizonBars: (bars: number) => void;
  setStrategyStatus: (strategyId: string, status: StrategyLifecycleStatus) => void;

  saveNewStrategyVersion: (params: {
    baseStrategyId: string;
    name: string;
    hypothesis: string;
    changelog: string;
    instrument: string;
    primaryTimeframe: TimeframeCode;
    supportingTimeframes: TimeframeCode[];
    rules: StrategyRulesConfig;
    asNewFamily?: boolean;
  }) => StrategyVersion;
  deleteStrategyVersion: (id: string) => void;
  resetExperiment001Preset: () => void;

  deepFetchHistoricalBars: (
    symbol?: string,
    timeframes?: TimeframeCode[],
    outputsize?: number
  ) => Promise<void>;

  runBacktestForStrategy: (
    strategyId?: string,
    costProfileOverride?: ExecutionCostProfile,
    dateRangeOverride?: BacktestDateRangeRequest
  ) => BacktestRunResult | null;

  runRuleEffectivenessForLastBacktest: () => RuleEffectivenessReport | null;

  runComparisonForStrategies: (params: {
    strategyIds: string[];
    inSamplePct?: number;
    walkForwardFoldCount?: number;
    costProfileOverride?: ExecutionCostProfile;
  }) => StrategyComparisonReport | null;

  togglePaperStrategyEnabled: (strategyId: string) => void;
  evaluatePaperTradingNow: () => number;
  closePaperPositionManually: (tradeId: string, closePrice: number) => void;
  resetPaperTradingDesk: () => void;

  addJournalEntry: (
    entry: Omit<JournalEntry, 'id' | 'createdAtUtc' | 'updatedAtUtc'>
  ) => JournalEntry;
  updateJournalEntry: (id: string, patch: Partial<JournalEntry>) => void;
  deleteJournalEntry: (id: string) => void;
  promoteTradeToJournal: (trade: StrategyTradeRecord) => JournalEntry;
  promoteWaitAuditToJournal: (item: WaitAuditItem, strategy: StrategyVersion) => JournalEntry;
  promoteRejectedToJournal: (
    rejected: RejectedOpportunityRecord,
    strategy: StrategyVersion
  ) => JournalEntry;

  exportBackupJson: () => string;
  importBackupJson: (rawJson: string) => { ok: boolean; error?: string };
}

const initialPersisted = loadStrategyLabStorage();

function persistSnapshot(
  get: () => StrategyLabStoreState,
  set: (partial: Partial<StrategyLabStoreState>) => void
) {
  const s = get();
  const payload = {
    strategies: s.strategies,
    paperState: s.paperState,
    journalEntries: s.journalEntries,
    defaultCostProfile: s.defaultCostProfile,
    backtestArchive: s.backtestArchive,
  };
  const res = saveStrategyLabStorage(payload);
  set({
    storageKb: estimateStrategyLabStorageKb(payload),
    storageWarning: res.ok ? null : res.error ?? 'Storage save warning.',
  });
}

export const useStrategyLabStore = create<StrategyLabStoreState>((set, get) => ({
  activeTab: 'BUILDER',
  backtestSubView: 'REPLAY',
  analyticsSubView: 'OVERVIEW',
  selectedStrategyId: initialPersisted.strategies[0]?.id ?? 'strat_exp_001_v1_0',
  strategies: initialPersisted.strategies,
  defaultCostProfile: initialPersisted.defaultCostProfile,
  paperState: initialPersisted.paperState,
  journalEntries: initialPersisted.journalEntries,
  backtestArchive: initialPersisted.backtestArchive,
  backtestDateRange: { startDateUtc: null, endDateUtc: null },
  lastBacktestResult: null,
  lastRuleEffectivenessReport: null,
  lastComparisonReport: null,
  waitHorizonBars: 16,
  deepFetch: {
    isFetching: false,
    currentStepLabel: null,
    completedCount: 0,
    totalCount: 0,
    lastError: null,
    lastCompletedUtc: null,
  },
  storageKb: estimateStrategyLabStorageKb(initialPersisted),
  storageWarning: null,

  setActiveTab: (tab) => {
    if (tab === 'WAIT_AUDIT') {
      set({ activeTab: 'ANALYTICS', analyticsSubView: 'WAIT_AUDIT' });
      return;
    }
    if (tab === 'JOURNAL') {
      set({ activeTab: 'ANALYTICS', analyticsSubView: 'JOURNAL' });
      return;
    }
    set({ activeTab: tab });
  },

  setBacktestSubView: (view) => set({ backtestSubView: view }),
  setAnalyticsSubView: (view) => set({ analyticsSubView: view }),
  setSelectedStrategyId: (id) => set({ selectedStrategyId: id }),
  setBacktestDateRange: (range) => set({ backtestDateRange: range }),

  setStrategyStatus: (strategyId, status) => {
    set((s) => ({
      strategies: s.strategies.map((st) =>
        st.id === strategyId
          ? { ...st, status, updatedAtUtc: new Date().toISOString() }
          : st
      ),
    }));
    persistSnapshot(get, set);
  },

  setDefaultCostProfile: (profile) => {
    set({
      defaultCostProfile: { ...profile, intrabarTieBreak: 'STOP_LOSS_FIRST' },
      paperState: {
        ...get().paperState,
        costProfile: { ...profile, intrabarTieBreak: 'STOP_LOSS_FIRST' },
      },
    });
    persistSnapshot(get, set);
  },

  setWaitHorizonBars: (bars) => {
    const clamped = Math.max(4, Math.min(48, Math.round(bars)));
    set({ waitHorizonBars: clamped });
    const prev = get().lastBacktestResult;
    if (prev) {
      get().runBacktestForStrategy(prev.strategy.id, prev.costProfile, get().backtestDateRange);
    }
  },

  saveNewStrategyVersion: (params) => {
    const nowUtc = new Date().toISOString();
    const existing = get().strategies.find((s) => s.id === params.baseStrategyId);
    const nextVersion = params.asNewFamily
      ? 'v1.0'
      : bumpStrategyVersionString(existing?.version ?? 'v1.0');
    const familyId = params.asNewFamily
      ? `family_${Date.now().toString(36)}`
      : existing?.strategyFamilyId ?? `family_${Date.now().toString(36)}`;

    const created: StrategyVersion = {
      id: `strat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      strategyFamilyId: familyId,
      name: params.name.trim() || 'Untitled Strategy',
      version: nextVersion,
      isPreset: false,
      status: 'DRAFT',
      hypothesis: params.hypothesis.trim(),
      changelog: params.changelog.trim() || `Saved ${nextVersion}`,
      instrument: params.instrument.trim().toUpperCase() || 'XAU/USD',
      primaryTimeframe: params.primaryTimeframe,
      supportingTimeframes: Array.from(new Set(params.supportingTimeframes)),
      rules: { ...params.rules },
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
    };

    // Immutable versioning: previous strategy versions and their archived backtest snapshots remain completely untouched
    set((s) => ({
      strategies: [created, ...s.strategies],
      selectedStrategyId: created.id,
    }));
    persistSnapshot(get, set);
    useArgonStore.getState().pushToast({
      title: 'Immutable Version Saved',
      message: `${created.name} (${created.version}) saved. Earlier versions and backtest archives remain preserved.`,
      variant: 'success',
    });
    return created;
  },

  deleteStrategyVersion: (id) => {
    const current = get().strategies;
    if (current.length <= 1) return;
    const target = current.find((s) => s.id === id);
    if (!target || target.isPreset) return;

    const remaining = current.filter((s) => s.id !== id);
    set((s) => ({
      strategies: remaining,
      selectedStrategyId: s.selectedStrategyId === id ? remaining[0].id : s.selectedStrategyId,
      paperState: {
        ...s.paperState,
        enabledStrategyIds: s.paperState.enabledStrategyIds.filter((sid) => sid !== id),
      },
    }));
    persistSnapshot(get, set);
  },

  resetExperiment001Preset: () => {
    const defaults = buildDefaultStrategyLabState();
    const preset = createExperiment001Preset();
    const others = get().strategies.filter(
      (s) => s.id !== preset.id && s.id !== defaults.strategies[1].id
    );
    set({
      strategies: [...defaults.strategies, ...others],
      selectedStrategyId: preset.id,
    });
    persistSnapshot(get, set);
  },

  deepFetchHistoricalBars: async (
    symbol = 'XAU/USD',
    timeframes: TimeframeCode[] = ['H4', 'H1', 'M15'],
    outputsize = 500
  ) => {
    if (get().deepFetch.isFetching) return;
    const uniqueTfs = Array.from(new Set(timeframes));
    const clampedSize = Math.max(100, Math.min(500, Math.floor(outputsize)));

    set({
      deepFetch: {
        isFetching: true,
        currentStepLabel: `Preparing ${symbol} deep fetch (${clampedSize} bars)...`,
        completedCount: 0,
        totalCount: uniqueTfs.length,
        lastError: null,
        lastCompletedUtc: get().deepFetch.lastCompletedUtc,
      },
    });

    const errors: string[] = [];
    let successCount = 0;

    for (let i = 0; i < uniqueTfs.length; i++) {
      const tf = uniqueTfs[i];
      const interval = TIMEFRAME_SPECS[tf]?.apiInterval ?? '15min';
      set((s) => ({
        deepFetch: {
          ...s.deepFetch,
          currentStepLabel: `Fetching ${symbol} ${tf} (${i + 1}/${uniqueTfs.length}) · up to ${clampedSize} bars`,
        },
      }));

      try {
        const res = await fetch(
          `/api/market-data?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&outputsize=${clampedSize}`
        );
        const data = (await res.json()) as {
          status?: string;
          provider?: 'Twelve Data' | 'MetalflowAPI';
          candles?: CandleStick[];
          fetchedAtUtc?: string;
          fetchedAtEpochMillis?: number;
          fromCache?: boolean;
          meta?: {
            currencyBase?: string;
            currencyQuote?: string;
            instrumentType?: string;
            dataGranularity?: CachedSeries['dataGranularity'];
            planTier?: string | null;
            missingCandlesCount?: number;
            incompleteCandlePresent?: boolean;
            hasReliableVolume?: boolean;
          };
          errorMessage?: string | null;
        };

        const rawCandles = Array.isArray(data.candles) ? data.candles : [];
        const validCandles = validateIncomingCandles(rawCandles).candles;

        if (validCandles.length > 0) {
          const cacheKey = `${symbol.toUpperCase()}_${interval}`;
          const nextEntry: CachedSeries = {
            symbol: symbol.toUpperCase(),
            interval,
            provider: data.provider ?? 'Twelve Data',
            fallbackUsed: false,
            fallbackReason: null,
            candles: validCandles,
            fetchedAtMillis: data.fetchedAtEpochMillis ?? Date.now(),
            fetchedAtUtc: data.fetchedAtUtc ?? new Date().toISOString().slice(11, 19),
            currencyBase: data.meta?.currencyBase ?? symbol.split('/')[0] ?? symbol,
            currencyQuote: data.meta?.currencyQuote ?? symbol.split('/')[1] ?? 'USD',
            instrumentType: data.meta?.instrumentType ?? 'Precious Metal',
            dataGranularity: data.meta?.dataGranularity ?? 'INTRADAY_OHLC',
            planTier: data.meta?.planTier ?? null,
            missingWeekdaysCount: data.meta?.missingCandlesCount ?? 0,
            incompleteCandlePresent: Boolean(data.meta?.incompleteCandlePresent),
            hasReliableVolume: Boolean(data.meta?.hasReliableVolume),
            fromCache: Boolean(data.fromCache),
          };

          useArgonStore.setState((argon) => {
            const nextCache = { ...argon.seriesCache, [cacheKey]: nextEntry };
            try {
              localStorage.setItem('sappler_metalflow_series_v1', JSON.stringify(nextCache));
            } catch {
              // ignore storage quota warning
            }
            return { seriesCache: nextCache };
          });
          successCount += 1;
        } else {
          errors.push(
            `${tf}: ${data.errorMessage ?? `No verified candles returned (status: ${data.status ?? 'UNKNOWN'}).`}`
          );
        }
      } catch (err) {
        errors.push(`${tf}: ${err instanceof Error ? err.message : 'Network error'}`);
      }

      set((s) => ({
        deepFetch: {
          ...s.deepFetch,
          completedCount: i + 1,
        },
      }));
    }

    const doneUtc = new Date().toISOString().slice(11, 19);
    set({
      deepFetch: {
        isFetching: false,
        currentStepLabel: null,
        completedCount: uniqueTfs.length,
        totalCount: uniqueTfs.length,
        lastError: errors.length > 0 ? errors.join(' | ') : null,
        lastCompletedUtc: doneUtc,
      },
    });

    if (successCount > 0) {
      useArgonStore.getState().pushToast({
        title: 'Strategy Lab Data Synced',
        message: `Loaded verified Twelve Data history for ${successCount}/${uniqueTfs.length} timeframe(s) (${uniqueTfs.join(', ')}).`,
        variant: errors.length > 0 ? 'warning' : 'success',
      });
    } else if (errors.length > 0) {
      useArgonStore.getState().pushToast({
        title: 'Deep Fetch Notice',
        message: errors[0],
        variant: 'warning',
      });
    }
  },

  runBacktestForStrategy: (strategyId, costProfileOverride, dateRangeOverride) => {
    const targetId = strategyId ?? get().selectedStrategyId;
    const strategy = get().strategies.find((s) => s.id === targetId);
    if (!strategy) return null;

    const seriesCache = useArgonStore.getState().seriesCache ?? {};
    const costProfile = costProfileOverride ?? get().defaultCostProfile;
    const dateRange = dateRangeOverride ?? get().backtestDateRange;

    const result = runHistoricalBacktest({
      strategy,
      seriesCache,
      costProfile,
      dateRange,
      waitHorizonBars: get().waitHorizonBars,
    });

    const snapshot = buildArchivedBacktestSnapshot(result);

    set((s) => ({
      lastBacktestResult: result,
      lastRuleEffectivenessReport: null,
      selectedStrategyId: strategy.id,
      backtestDateRange: dateRange,
      backtestArchive: [snapshot, ...s.backtestArchive].slice(
        0,
        MAX_ARCHIVED_BACKTEST_SNAPSHOTS
      ),
      strategies: s.strategies.map((st) =>
        st.id === strategy.id && (!st.status || st.status === 'DRAFT')
          ? { ...st, status: 'BACKTESTED' }
          : st
      ),
    }));
    persistSnapshot(get, set);
    return result;
  },

  runRuleEffectivenessForLastBacktest: () => {
    const baseline = get().lastBacktestResult;
    if (!baseline) return null;
    const seriesCache = useArgonStore.getState().seriesCache ?? {};
    const report = runRuleEffectivenessReport({
      strategy: baseline.strategy,
      seriesCache,
      costProfile: baseline.costProfile,
      dateRange: get().backtestDateRange,
      baselineResult: baseline,
    });
    set({ lastRuleEffectivenessReport: report });
    return report;
  },

  runComparisonForStrategies: ({
    strategyIds,
    inSamplePct = 70,
    walkForwardFoldCount = 3,
    costProfileOverride,
  }) => {
    const selected = get().strategies.filter((s) => strategyIds.includes(s.id));
    if (selected.length === 0) return null;
    const seriesCache = useArgonStore.getState().seriesCache ?? {};
    const costProfile = costProfileOverride ?? get().defaultCostProfile;

    const report = runStrategyComparisonAndWalkForward({
      strategies: selected,
      seriesCache,
      costProfile,
      inSamplePct,
      walkForwardFoldCount,
    });
    set({ lastComparisonReport: report });
    return report;
  },

  togglePaperStrategyEnabled: (strategyId) => {
    set((s) => {
      const exists = s.paperState.enabledStrategyIds.includes(strategyId);
      const nextIds = exists
        ? s.paperState.enabledStrategyIds.filter((id) => id !== strategyId)
        : [...s.paperState.enabledStrategyIds, strategyId];
      return {
        paperState: {
          ...s.paperState,
          enabledStrategyIds: nextIds,
        },
        strategies: s.strategies.map((st) =>
          st.id === strategyId
            ? {
                ...st,
                status: !exists
                  ? 'PAPER_TESTING'
                  : st.status === 'PAPER_TESTING'
                    ? 'BACKTESTED'
                    : st.status,
              }
            : st
        ),
      };
    });
    persistSnapshot(get, set);
  },

  evaluatePaperTradingNow: () => {
    const argon = useArgonStore.getState();
    const newsRisk = argon.xauAnalysisReport?.intelligence?.tradeSetup?.newsRisk;
    const highImpactNewsActive = Boolean(
      newsRisk?.hasVerifiedData &&
        (newsRisk.riskLevel === 'HIGH' || newsRisk.vetoApplied)
    );
    const highImpactNewsHeadline =
      newsRisk?.vetoReason ?? newsRisk?.breakingNews?.[0]?.title ?? null;

    const { nextState, eventsCount } = stepPaperTradingForwardTest({
      paperState: get().paperState,
      strategies: get().strategies,
      seriesCache: argon.seriesCache ?? {},
      highImpactNewsActive,
      highImpactNewsHeadline,
    });

    set({ paperState: nextState });
    persistSnapshot(get, set);
    return eventsCount;
  },

  closePaperPositionManually: (tradeId, closePrice) => {
    const nowMs = Date.now();
    const nowUtc = new Date(nowMs).toISOString().replace('T', ' ').slice(0, 19);
    set((s) => {
      const idx = s.paperState.openPositions.findIndex((p) => p.id === tradeId);
      if (idx < 0) return s;
      const pos = s.paperState.openPositions[idx];
      const riskDist = Math.max(0.25, Math.abs(pos.entryPrice - pos.stopLoss));
      const rawDiff =
        pos.direction === 'BUY' ? closePrice - pos.entryPrice : pos.entryPrice - closePrice;
      const grossR = Number((rawDiff / riskDist).toFixed(3));
      const netR = Number((grossR - pos.costImpactR).toFixed(3));
      const netPnlUsd = Number((netR * pos.riskUsd).toFixed(2));

      const closedTrade: StrategyTradeRecord = {
        ...pos,
        status: 'CLOSED',
        exitTimestamp: nowMs,
        exitTimestampUtc: nowUtc,
        exitPrice: Number(closePrice.toFixed(2)),
        grossR,
        netR,
        netPnlUsd,
        exitReason: 'MANUAL_PAPER_CLOSE',
        exitDetail: `Manually closed in Paper Desk at ${closePrice.toFixed(2)}.`,
      };

      const nextOpen = s.paperState.openPositions.filter((p) => p.id !== tradeId);
      return {
        paperState: {
          ...s.paperState,
          currentEquity: Math.max(100, Number((s.paperState.currentEquity + netPnlUsd).toFixed(2))),
          openPositions: nextOpen,
          closedTrades: [closedTrade, ...s.paperState.closedTrades].slice(0, 200),
          lastUpdatedUtc: new Date(nowMs).toISOString(),
        },
      };
    });
    persistSnapshot(get, set);
  },

  resetPaperTradingDesk: () => {
    const enabled = get().paperState.enabledStrategyIds;
    const fresh = createInitialPaperTradingState(get().defaultCostProfile);
    set({
      paperState: {
        ...fresh,
        enabledStrategyIds: enabled,
      },
    });
    persistSnapshot(get, set);
  },

  addJournalEntry: (entry) => {
    const nowUtc = new Date().toISOString();
    const created: JournalEntry = {
      ...entry,
      id: `jrnl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
    };
    set((s) => ({ journalEntries: [created, ...s.journalEntries] }));
    persistSnapshot(get, set);
    return created;
  },

  updateJournalEntry: (id, patch) => {
    const nowUtc = new Date().toISOString();
    set((s) => ({
      journalEntries: s.journalEntries.map((e) =>
        e.id === id ? { ...e, ...patch, updatedAtUtc: nowUtc } : e
      ),
    }));
    persistSnapshot(get, set);
  },

  deleteJournalEntry: (id) => {
    set((s) => ({
      journalEntries: s.journalEntries.filter((e) => e.id !== id),
    }));
    persistSnapshot(get, set);
  },

  promoteTradeToJournal: (trade) => {
    const created = get().addJournalEntry({
      environment: trade.environment,
      strategyId: trade.strategyId,
      strategyName: trade.strategyName,
      strategyVersion: trade.strategyVersion,
      symbol: trade.symbol,
      timeframe: trade.primaryTimeframe,
      decision: trade.direction,
      netR: trade.netR,
      linkedTradeId: trade.id,
      title: `${trade.direction} ${trade.symbol} @ ${trade.entryPrice.toFixed(2)} (${trade.netR !== null ? `${trade.netR >= 0 ? '+' : ''}${trade.netR.toFixed(2)}R` : 'OPEN'})`,
      moduleNarrative: `${trade.narrativeSnapshot}\nEntry Reason: ${trade.entryReason}${trade.exitDetail ? `\nExit Detail: ${trade.exitDetail}` : ''}`,
      observations: '',
      lessonsLearned: '',
      executionGrade: 'REVIEW',
      tags: [trade.session, trade.marketRegime, trade.strategyVersion],
      screenshots: [],
    });
    useArgonStore.getState().pushToast({
      title: 'Added to Research Journal',
      message: `Trade ${trade.direction} @ ${trade.entryPrice.toFixed(2)} archived in Strategy Lab Journal.`,
      variant: 'success',
    });
    return created;
  },

  promoteWaitAuditToJournal: (item, strategy) => {
    const created = get().addJournalEntry({
      environment: 'HYPOTHETICAL_BACKTEST',
      strategyId: strategy.id,
      strategyName: strategy.name,
      strategyVersion: strategy.version,
      symbol: strategy.instrument,
      timeframe: strategy.primaryTimeframe,
      decision: 'WAIT',
      netR: null,
      linkedTradeId: item.rejectedOpportunityId,
      title: `WAIT Audit (${item.classification.replace(/_/g, ' ')}) @ ${item.price.toFixed(2)}`,
      moduleNarrative: `WAIT Audit @ ${item.timestampUtc} UTC · Blocking rule: ${item.primaryRejectionCode}.\nOutcome over ${item.horizonBarsEvaluated} forward bars: ${item.explanation}`,
      observations: '',
      lessonsLearned: '',
      executionGrade: 'REVIEW',
      tags: ['WAIT_AUDIT', item.classification, item.session],
      screenshots: [],
    });
    useArgonStore.getState().pushToast({
      title: 'WAIT Event Logged',
      message: 'Archived WAIT audit checkpoint into Research Journal.',
      variant: 'info',
    });
    return created;
  },

  promoteRejectedToJournal: (rejected, strategy) => {
    const created = get().addJournalEntry({
      environment: rejected.environment,
      strategyId: strategy.id,
      strategyName: strategy.name,
      strategyVersion: strategy.version,
      symbol: rejected.symbol,
      timeframe: rejected.primaryTimeframe,
      decision: 'WAIT',
      netR: null,
      linkedTradeId: rejected.id,
      title: `Rejected Setup (${rejected.primaryRejectionCode}) @ ${rejected.price.toFixed(2)}`,
      moduleNarrative: `${rejected.narrativeSnapshot}\nBlocking rules: ${rejected.rejectionReasons.join(' | ')}`,
      observations: '',
      lessonsLearned: '',
      executionGrade: 'REVIEW',
      tags: ['REJECTED_SETUP', rejected.primaryRejectionCode, rejected.session],
      screenshots: [],
    });
    useArgonStore.getState().pushToast({
      title: 'Rejected Setup Logged',
      message: 'Saved rejected opportunity into Research Journal.',
      variant: 'info',
    });
    return created;
  },

  exportBackupJson: () => {
    const s = get();
    return buildStrategyLabBackupJson({
      strategies: s.strategies,
      paperState: s.paperState,
      journalEntries: s.journalEntries,
      defaultCostProfile: s.defaultCostProfile,
      backtestArchive: s.backtestArchive,
    });
  },

  importBackupJson: (rawJson) => {
    const parsed = parseStrategyLabBackupJson(rawJson);
    if (!parsed.ok || !parsed.data) {
      return { ok: false, error: parsed.error };
    }
    set({
      strategies: parsed.data.strategies,
      selectedStrategyId: parsed.data.strategies[0]?.id ?? 'strat_exp_001_v1_0',
      paperState: parsed.data.paperState,
      journalEntries: parsed.data.journalEntries,
      defaultCostProfile: parsed.data.defaultCostProfile,
      backtestArchive: parsed.data.backtestArchive,
      lastBacktestResult: null,
      lastRuleEffectivenessReport: null,
      lastComparisonReport: null,
    });
    persistSnapshot(get, set);
    useArgonStore.getState().pushToast({
      title: 'Strategy Lab Backup Restored',
      message: `Imported ${parsed.data.strategies.length} version(s), ${parsed.data.backtestArchive.length} backtest snapshot(s), and ${parsed.data.journalEntries.length} journal entry(ies).`,
      variant: 'success',
    });
    return { ok: true };
  },
}));

import { create } from 'zustand';
import {
  TIMEFRAME_SPECS,
  type CachedSeries,
  type CandleStick,
  type TimeframeCode,
} from '../types/argon';
import {
  buildArchivedBacktestSnapshot,
  runControlledMultiFactorOptimizer,
  runHistoricalBacktest,
  runStrategyComparisonAndWalkForward,
  stepPaperTradingForwardTest,
} from '../engine/strategyLab/backtestEngine';
import {
  PROMOTION_STATUS_META,
  evaluatePromotionTransition,
  resolveEffectivePromotionStatus,
} from '../engine/strategyLab/validationEngine';
import { runRuleEffectivenessReport } from '../engine/strategyLab/ruleEffectiveness';
import {
  EXPERIMENT_001_OPT_A_ID,
  EXPERIMENT_001_OPT_B_ID,
  EXPERIMENT_001_OPT_C_ID,
  EXPERIMENT_001_OPT_D_ID,
  EXPERIMENT_001_STRATEGY_ID,
  bumpStrategyVersionString,
  createControlledOptimizationSuite,
  createExperiment001Preset,
  createInitialPaperTradingState,
  createV0VsOptDPair,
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
import {
  evaluateActivationEligibility,
  executeExplicitStrategyActivation,
  executeRollbackToPreviousDeployment,
  normalizeDeploymentState,
  type ActivationEligibilityResult,
} from '../engine/strategyLab/strategyManager';
import type {
  ActiveStrategyDeploymentRecord,
  ActiveStrategyHistoryEntry,
  ArchivedBacktestSnapshot,
  BacktestDateRangeRequest,
  BacktestRunResult,
  ExecutionCostProfile,
  JournalEntry,
  OptimizerCandidateResult,
  PaperTradingState,
  RejectedOpportunityRecord,
  RuleEffectivenessReport,
  StrategyComparisonReport,
  StrategyComparisonRow,
  StrategyLifecycleStatus,
  StrategyOptimizationReport,
  StrategyPromotionStatus,
  StrategyRulesConfig,
  StrategyTradeRecord,
  StrategyVersion,
  WaitAuditItem,
} from '../engine/strategyLab/types';
import { savePersistedSeriesCache, useArgonStore } from './useArgonStore';
import { validateIncomingCandles } from '../utils/safeData';

export type StrategyLabPrimaryTab =
  | 'MANAGER'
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
  paginationSummary?: string | null;
}

interface StrategyLabStoreState {
  activeTab: StrategyLabPrimaryTab;
  backtestSubView: BacktestSubView;
  analyticsSubView: AnalyticsSubView;
  selectedStrategyId: string;
  strategies: StrategyVersion[];
  activeDeployment: ActiveStrategyDeploymentRecord;
  deploymentHistory: ActiveStrategyHistoryEntry[];
  defaultCostProfile: ExecutionCostProfile;
  paperState: PaperTradingState;
  journalEntries: JournalEntry[];
  backtestArchive: ArchivedBacktestSnapshot[];
  backtestDateRange: BacktestDateRangeRequest;
  lastBacktestResult: BacktestRunResult | null;
  lastRuleEffectivenessReport: RuleEffectivenessReport | null;
  lastComparisonReport: StrategyComparisonReport | null;
  lastOptimizationReport: StrategyOptimizationReport | null;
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
  ensureControlledOptimizationSuite: () => StrategyVersion[];

  deepFetchHistoricalBars: (
    symbol?: string,
    timeframes?: TimeframeCode[],
    outputsize?: number,
    options?: {
      maxPages?: number;
      startDateUtc?: string | null;
    }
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
    dateRangeOverride?: BacktestDateRangeRequest;
    baselineStrategyId?: string;
  }) => StrategyComparisonReport | null;

  runFourVersionOptimizationStudy: (params?: {
    inSamplePct?: number;
    walkForwardFoldCount?: number;
    dateRangeOverride?: BacktestDateRangeRequest;
  }) => StrategyComparisonReport | null;

  ensureOptDVariant: () => StrategyVersion[];
  runOptDComparisonStudy: (params?: {
    inSamplePct?: number;
    walkForwardFoldCount?: number;
    dateRangeOverride?: BacktestDateRangeRequest;
  }) => StrategyComparisonReport | null;

  runControlledOptimizer: (params?: {
    baseStrategyId?: string;
    inSamplePct?: number;
    walkForwardFoldCount?: number;
    dateRangeOverride?: BacktestDateRangeRequest;
  }) => StrategyOptimizationReport | null;

  saveOptimizerCandidateAsResearch: (candidate: OptimizerCandidateResult) => StrategyVersion;

  approveStrategyForPaperTrading: (
    strategyId: string,
    note?: string
  ) => { ok: boolean; status?: StrategyPromotionStatus; error?: string };
  rejectCandidateStrategy: (
    strategyId: string,
    reason?: string
  ) => { ok: boolean; error?: string };
  markStrategyLiveEligible: (
    strategyId: string,
    note?: string
  ) => { ok: boolean; status?: StrategyPromotionStatus; error?: string };
  returnStrategyToResearch: (strategyId: string) => void;

  checkStrategyActivationEligibility: (
    strategyId: string,
    confirmed?: boolean
  ) => ActivationEligibilityResult;
  activatePromotedStrategy: (
    strategyId: string,
    options: { confirmed: boolean; note?: string }
  ) => { ok: boolean; error?: string; blockReasons?: ReadonlyArray<string> };
  rollbackActiveStrategy: (options?: {
    targetDeploymentId?: string;
    note?: string;
  }) => { ok: boolean; error?: string };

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
const initialNormalizedDeploy = normalizeDeploymentState({
  strategies: initialPersisted.strategies,
  activeDeployment: initialPersisted.activeDeployment ?? null,
  deploymentHistory: initialPersisted.deploymentHistory ?? null,
});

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
    activeDeployment: s.activeDeployment,
    deploymentHistory: s.deploymentHistory,
  };
  const res = saveStrategyLabStorage(payload);
  set({
    storageKb: estimateStrategyLabStorageKb(payload),
    storageWarning: res.ok ? null : res.error ?? 'Storage save warning.',
  });
}

export const useStrategyLabStore = create<StrategyLabStoreState>((set, get) => ({
  activeTab: 'MANAGER',
  backtestSubView: 'REPLAY',
  analyticsSubView: 'OVERVIEW',
  selectedStrategyId: initialPersisted.strategies[0]?.id ?? 'strat_exp_001_v1_0',
  strategies: initialPersisted.strategies,
  activeDeployment: initialNormalizedDeploy.activeDeployment,
  deploymentHistory: initialNormalizedDeploy.deploymentHistory,
  defaultCostProfile: initialPersisted.defaultCostProfile,
  paperState: initialPersisted.paperState,
  journalEntries: initialPersisted.journalEntries,
  backtestArchive: initialPersisted.backtestArchive,
  backtestDateRange: { startDateUtc: null, endDateUtc: null },
  lastBacktestResult: null,
  lastRuleEffectivenessReport: null,
  lastComparisonReport: null,
  lastOptimizationReport: null,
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
          ? {
              ...st,
              status,
              promotionStatus:
                status === 'ARCHIVED' ? 'REJECTED' : resolveEffectivePromotionStatus(st, s.paperState.enabledStrategyIds),
              updatedAtUtc: new Date().toISOString(),
            }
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
      promotionStatus: 'RESEARCH',
      promotionAudit: {
        status: 'RESEARCH',
        updatedAtUtc: nowUtc,
        updatedBy: 'OWNER_MANUAL',
        gatePassed: false,
        blockedReasons: ['New version created in Research; run IS/OOS/WF validation before approval.'],
        decisionNote: 'Immutable Research draft; never auto-promoted.',
        approvedForPaperAtUtc: null,
        approvedForLiveAtUtc: null,
        evaluatedRunId: null,
      },
      optimizationRole: 'CUSTOM',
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
    const s = get();
    const current = s.strategies;
    if (current.length <= 1) return;
    const target = current.find((st) => st.id === id);
    if (!target || target.isPreset) return;
    if (s.activeDeployment?.strategyId === id) {
      useArgonStore.getState().pushToast({
        title: 'Cannot Delete Active Strategy',
        message: `"${target.name}" is currently deployed as the active Paper Desk & Dashboard strategy. Roll back before deleting.`,
        variant: 'warning',
      });
      return;
    }

    const remaining = current.filter((st) => st.id !== id);
    set((prev) => ({
      strategies: remaining,
      selectedStrategyId: prev.selectedStrategyId === id ? remaining[0].id : prev.selectedStrategyId,
      paperState: {
        ...prev.paperState,
        enabledStrategyIds: prev.paperState.enabledStrategyIds.filter((sid) => sid !== id),
      },
    }));
    persistSnapshot(get, set);
  },

  resetExperiment001Preset: () => {
    const defaults = buildDefaultStrategyLabState();
    const preset = createExperiment001Preset();
    const defaultIds = new Set(defaults.strategies.map((d) => d.id));
    const others = get().strategies.filter((st) => !defaultIds.has(st.id));
    const nextStrategies = [...defaults.strategies, ...others];
    const normalizedDeploy = normalizeDeploymentState({
      strategies: nextStrategies,
      activeDeployment: get().activeDeployment ?? defaults.activeDeployment ?? null,
      deploymentHistory: get().deploymentHistory ?? [],
    });
    set({
      strategies: nextStrategies,
      selectedStrategyId: preset.id,
      activeDeployment: normalizedDeploy.activeDeployment,
      deploymentHistory: normalizedDeploy.deploymentHistory,
    });
    persistSnapshot(get, set);
    useArgonStore.getState().syncActiveStrategyDeployment(normalizedDeploy.activeDeployment, true);
  },

  ensureControlledOptimizationSuite: () => {
    const suite = createControlledOptimizationSuite();
    const suiteById = new Map(suite.map((v) => [v.id, v]));
    const current = get().strategies;
    const existingIds = new Set(current.map((s) => s.id));
    const missing = suite.filter((v) => !existingIds.has(v.id));

    if (missing.length > 0) {
      // Append only missing controlled copies; never modify Version 0 Baseline or auto-activate in Paper Desk
      set((s) => ({
        strategies: [...s.strategies, ...missing],
      }));
      persistSnapshot(get, set);
    }

    const updated = get().strategies;
    const orderedIds = [
      EXPERIMENT_001_STRATEGY_ID,
      EXPERIMENT_001_OPT_A_ID,
      EXPERIMENT_001_OPT_B_ID,
      EXPERIMENT_001_OPT_C_ID,
    ];
    return orderedIds.map(
      (id) => updated.find((s) => s.id === id) ?? (suiteById.get(id) as StrategyVersion)
    );
  },

  deepFetchHistoricalBars: async (
    symbol = 'XAU/USD',
    timeframes: TimeframeCode[] = ['H4', 'H1', 'M15'],
    outputsize = 5000,
    options?: {
      maxPages?: number;
      startDateUtc?: string | null;
    }
  ) => {
    if (get().deepFetch.isFetching) return;
    const uniqueTfs = Array.from(new Set(timeframes));
    const requestedSize = Math.max(100, Math.min(15_000, Math.floor(outputsize)));

    set({
      deepFetch: {
        isFetching: true,
        currentStepLabel: `Preparing ${symbol} paginated history load (up to ${requestedSize.toLocaleString()} bars)...`,
        completedCount: 0,
        totalCount: uniqueTfs.length,
        lastError: null,
        lastCompletedUtc: get().deepFetch.lastCompletedUtc,
        paginationSummary: null,
      },
    });

    const errors: string[] = [];
    const summaryParts: string[] = [];
    let successCount = 0;

    for (let i = 0; i < uniqueTfs.length; i++) {
      const tf = uniqueTfs[i];
      const interval = TIMEFRAME_SPECS[tf]?.apiInterval ?? '15min';
      const isHigherTf = tf === 'H4' || tf === 'H1' || tf === 'D1';
      // H1 (5000 bars ~7m) and H4 (5000 bars ~2.7y) already span longer than 3 pages of M15 (5.1m)
      const tfTargetBars =
        options?.maxPages !== undefined
          ? requestedSize
          : isHigherTf
            ? Math.min(requestedSize, 5000)
            : requestedSize;
      const tfMaxPages =
        options?.maxPages !== undefined
          ? Math.max(1, Math.min(3, Math.floor(options.maxPages)))
          : isHigherTf
            ? 1
            : Math.min(3, Math.max(1, Math.ceil(tfTargetBars / 5000)));

      set((s) => ({
        deepFetch: {
          ...s.deepFetch,
          currentStepLabel: `Loading ${symbol} ${tf} (${i + 1}/${uniqueTfs.length}) · target ${tfTargetBars.toLocaleString()} bars (${tfMaxPages} page${tfMaxPages > 1 ? 's' : ''})`,
        },
      }));

      try {
        const startParam = options?.startDateUtc
          ? `&startDate=${encodeURIComponent(options.startDateUtc)}`
          : '';
        const res = await fetch(
          `/api/market-data/history?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&targetBars=${tfTargetBars}&maxPages=${tfMaxPages}${startParam}`
        );
        const data = (await res.json()) as {
          status?: string;
          provider?: 'Twelve Data' | 'MetalflowAPI';
          candles?: CandleStick[];
          fetchedAtUtc?: string;
          fetchedAtEpochMillis?: number;
          fromCache?: boolean;
          pagination?: {
            pagesFetched?: number;
            paginationStatus?: string;
            paginationNote?: string;
          };
          coverage?: {
            earliestVerifiedUtc?: string | null;
            latestVerifiedUtc?: string | null;
            totalCandles?: number;
            completeCandleCount?: number;
            incompleteCandleCount?: number;
            coverageHours?: number;
            coverageDays?: number;
            missingCandlesCount?: number;
            missingGapSamples?: string[];
          };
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
            missingWeekdaysCount:
              data.coverage?.missingCandlesCount ?? data.meta?.missingCandlesCount ?? 0,
            missingGapSamples: data.coverage?.missingGapSamples,
            pagesFetched: data.pagination?.pagesFetched ?? 1,
            incompleteCandlePresent: Boolean(data.meta?.incompleteCandlePresent),
            hasReliableVolume: Boolean(data.meta?.hasReliableVolume),
            fromCache: Boolean(data.fromCache),
          };

          useArgonStore.setState((argon) => {
            const nextCache = { ...argon.seriesCache, [cacheKey]: nextEntry };
            savePersistedSeriesCache(nextCache);
            return { seriesCache: nextCache };
          });
          successCount += 1;
          const covDays = data.coverage?.coverageDays ?? 0;
          summaryParts.push(
            `${tf}: ${validCandles.length.toLocaleString()} bars (${covDays.toFixed(1)}d, ${data.pagination?.pagesFetched ?? 1}p${data.fromCache ? ' cached' : ''})`
          );
          if (data.pagination?.paginationStatus === 'PARTIAL' && data.pagination.paginationNote) {
            errors.push(`${tf}: ${data.pagination.paginationNote}`);
          }
        } else {
          errors.push(
            `${tf}: ${data.errorMessage ?? data.pagination?.paginationNote ?? `No verified candles returned (status: ${data.status ?? 'UNKNOWN'}).`}`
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
    const summaryText = summaryParts.length > 0 ? summaryParts.join(' · ') : null;
    set({
      deepFetch: {
        isFetching: false,
        currentStepLabel: null,
        completedCount: uniqueTfs.length,
        totalCount: uniqueTfs.length,
        lastError: errors.length > 0 ? errors.join(' | ') : null,
        lastCompletedUtc: doneUtc,
        paginationSummary: summaryText,
      },
    });

    if (successCount > 0) {
      useArgonStore.getState().pushToast({
        title: 'Extended Historical Data Loaded',
        message: summaryText ?? `Loaded verified Twelve Data history for ${successCount}/${uniqueTfs.length} timeframe(s).`,
        variant: errors.length > 0 ? 'warning' : 'success',
      });
    } else if (errors.length > 0) {
      useArgonStore.getState().pushToast({
        title: 'Extended Fetch Notice',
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
    const nowUtc = new Date().toISOString();
    const isBaseline =
      strategy.id === EXPERIMENT_001_STRATEGY_ID || strategy.optimizationRole === 'BASELINE';

    set((s) => ({
      lastBacktestResult: result,
      lastRuleEffectivenessReport: null,
      selectedStrategyId: strategy.id,
      backtestDateRange: dateRange,
      backtestArchive: [snapshot, ...s.backtestArchive].slice(
        0,
        MAX_ARCHIVED_BACKTEST_SNAPSHOTS
      ),
      strategies: s.strategies.map((st) => {
        if (st.id !== strategy.id) return st;
        const currentPromo = resolveEffectivePromotionStatus(st, s.paperState.enabledStrategyIds);
        const evalAudit = result.validationAudit;
        // Preserve V0 Paper Desk control untouched and preserve manual Rejects; update failing/unvalidated candidates cleanly
        const nextPromo: StrategyPromotionStatus = isBaseline
          ? currentPromo
          : currentPromo === 'REJECTED'
            ? 'REJECTED'
            : evalAudit &&
                (result.metrics.totalClosedTrades >= 10 &&
                  ((result.metrics.expectancyR ?? 0) <= 0 ||
                    (result.metrics.profitFactor ?? 0) < 1.0 ||
                    evalAudit.hardDisqualified))
              ? 'FAILED'
              : currentPromo === 'PAPER_TRADING' || currentPromo === 'LIVE_ELIGIBLE'
                ? currentPromo
                : 'RESEARCH';

        return {
          ...st,
          status: !st.status || st.status === 'DRAFT' ? 'BACKTESTED' : st.status,
          promotionStatus: nextPromo,
          promotionAudit: {
            status: nextPromo,
            updatedAtUtc: nowUtc,
            updatedBy: 'VALIDATION_GATE',
            gatePassed: false,
            blockedReasons:
              evalAudit?.blockingReasons ?? ['Standalone backtest — run Compare & WF for IS/OOS & Walk-Forward validation.'],
            decisionNote:
              nextPromo === 'FAILED'
                ? 'Backtest failed profitability / risk criteria; blocked from Paper Desk promotion.'
                : isBaseline
                  ? 'Active V0 Baseline control; preserved untouched in Paper Desk.'
                  : 'Backtested in Research; run Compare & WF for full 5-stage validation before manual approval.',
            approvedForPaperAtUtc: st.promotionAudit?.approvedForPaperAtUtc ?? null,
            approvedForLiveAtUtc: st.promotionAudit?.approvedForLiveAtUtc ?? null,
            evaluatedRunId: result.runId,
          },
        };
      }),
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
    dateRangeOverride,
    baselineStrategyId,
  }) => {
    const allById = new Map(get().strategies.map((s) => [s.id, s]));
    const selected = strategyIds
      .map((id) => allById.get(id))
      .filter((s): s is StrategyVersion => Boolean(s));
    if (selected.length === 0) return null;
    const seriesCache = useArgonStore.getState().seriesCache ?? {};
    const costProfile = costProfileOverride ?? get().defaultCostProfile;
    const dateRange = dateRangeOverride ?? get().backtestDateRange;

    const report = runStrategyComparisonAndWalkForward({
      strategies: selected,
      seriesCache,
      costProfile,
      dateRange,
      baselineStrategyId:
        baselineStrategyId ??
        selected.find((s) => s.id === EXPERIMENT_001_STRATEGY_ID)?.id ??
        selected[0]?.id,
      inSamplePct,
      walkForwardFoldCount,
    });

    const rowById = new Map<string, StrategyComparisonRow>(
      report.rows.map((r) => [r.strategy.id, r])
    );
    const nowUtc = new Date().toISOString();

    set((s) => ({
      lastComparisonReport: report,
      // Sync gate state ONLY via validation results — NEVER auto-promote candidates or alter V0 Paper Desk active list!
      strategies: s.strategies.map((st) => {
        const row = rowById.get(st.id);
        if (!row) return st;
        const isBaseline =
          st.id === report.baselineStrategyId ||
          st.id === EXPERIMENT_001_STRATEGY_ID ||
          st.optimizationRole === 'BASELINE';
        const currentPromo = resolveEffectivePromotionStatus(st, s.paperState.enabledStrategyIds);

        if (isBaseline) {
          return {
            ...st,
            promotionStatus: currentPromo,
            promotionAudit: {
              status: currentPromo,
              updatedAtUtc: nowUtc,
              updatedBy: 'VALIDATION_GATE',
              gatePassed: row.validationAudit.passedValidation,
              blockedReasons: row.validationAudit.blockingReasons,
              decisionNote:
                'V0 Baseline preserved unmodified in Paper Desk. Validation summary reflects latest historical audit.',
              approvedForPaperAtUtc: st.promotionAudit?.approvedForPaperAtUtc ?? st.createdAtUtc,
              approvedForLiveAtUtc: st.promotionAudit?.approvedForLiveAtUtc ?? null,
              evaluatedRunId: report.generatedAtUtc,
            },
          };
        }

        if (currentPromo === 'REJECTED') {
          return st;
        }

        const gateStatus: StrategyPromotionStatus =
          currentPromo === 'PAPER_TRADING' || currentPromo === 'LIVE_ELIGIBLE'
            ? row.validationAudit.passedValidation
              ? currentPromo
              : row.validationAudit.recommendedGateStatus
            : row.validationAudit.recommendedGateStatus;

        return {
          ...st,
          status: st.status === 'DRAFT' ? 'BACKTESTED' : st.status,
          promotionStatus: gateStatus,
          promotionAudit: {
            status: gateStatus,
            updatedAtUtc: nowUtc,
            updatedBy: 'VALIDATION_GATE',
            gatePassed: row.validationAudit.passedValidation,
            blockedReasons: row.validationAudit.blockingReasons,
            decisionNote: row.validationAudit.passedValidation
              ? 'Passed all 5 validation stages; Awaiting Manual Approval before Paper Trading.'
              : `Blocked by Promotion Gate (${row.validationAudit.blockingReasons.slice(0, 2).join('; ') || 'unvalidated'}).`,
            approvedForPaperAtUtc: st.promotionAudit?.approvedForPaperAtUtc ?? null,
            approvedForLiveAtUtc: st.promotionAudit?.approvedForLiveAtUtc ?? null,
            evaluatedRunId: report.generatedAtUtc,
          },
        };
      }),
    }));
    persistSnapshot(get, set);
    return report;
  },

  runFourVersionOptimizationStudy: (params) => {
    const suite = get().ensureControlledOptimizationSuite();
    return get().runComparisonForStrategies({
      strategyIds: suite.map((s) => s.id),
      baselineStrategyId: EXPERIMENT_001_STRATEGY_ID,
      inSamplePct: params?.inSamplePct ?? 70,
      walkForwardFoldCount: params?.walkForwardFoldCount ?? 3,
      dateRangeOverride: params?.dateRangeOverride ?? get().backtestDateRange,
    });
  },

  ensureOptDVariant: () => {
    const pair = createV0VsOptDPair();
    const pairById = new Map(pair.map((v) => [v.id, v]));
    const existingIds = new Set(get().strategies.map((s) => s.id));
    const missing = pair.filter((v) => !existingIds.has(v.id));

    if (missing.length > 0) {
      set((s) => ({
        strategies: [...s.strategies, ...missing],
      }));
      persistSnapshot(get, set);
    }

    const updated = get().strategies;
    return [EXPERIMENT_001_STRATEGY_ID, EXPERIMENT_001_OPT_D_ID].map(
      (id) => updated.find((s) => s.id === id) ?? (pairById.get(id) as StrategyVersion)
    );
  },

  runOptDComparisonStudy: (params) => {
    const pair = get().ensureOptDVariant();
    return get().runComparisonForStrategies({
      strategyIds: pair.map((s) => s.id),
      baselineStrategyId: EXPERIMENT_001_STRATEGY_ID,
      inSamplePct: params?.inSamplePct ?? 70,
      walkForwardFoldCount: params?.walkForwardFoldCount ?? 3,
      dateRangeOverride: params?.dateRangeOverride ?? get().backtestDateRange,
    });
  },

  runControlledOptimizer: (params) => {
    get().ensureControlledOptimizationSuite();
    get().ensureOptDVariant();
    const allStrategies = get().strategies;
    const baseStrategy =
      allStrategies.find((s) => s.id === (params?.baseStrategyId ?? EXPERIMENT_001_STRATEGY_ID)) ??
      allStrategies.find((s) => s.optimizationRole === 'BASELINE') ??
      allStrategies[0];
    if (!baseStrategy) return null;

    const existingVariants = allStrategies.filter((s) => s.id !== baseStrategy.id);
    const seriesCache = useArgonStore.getState().seriesCache ?? {};
    const costProfile = get().defaultCostProfile;
    const dateRange = params?.dateRangeOverride ?? get().backtestDateRange;

    const optReport = runControlledMultiFactorOptimizer({
      baseStrategy,
      existingVariants,
      seriesCache,
      costProfile,
      dateRange,
      inSamplePct: params?.inSamplePct ?? 70,
      walkForwardFoldCount: params?.walkForwardFoldCount ?? 3,
    });

    const rowById = new Map<string, StrategyComparisonRow>(
      [optReport.baselineRow, ...optReport.candidates.map((c) => c.comparisonRow)].map((r) => [
        r.strategy.id,
        r,
      ])
    );
    const nowUtc = new Date().toISOString();

    set((s) => ({
      lastOptimizationReport: optReport,
      strategies: s.strategies.map((st) => {
        const row = rowById.get(st.id);
        if (!row) return st;
        const isBaseline = st.id === baseStrategy.id || st.optimizationRole === 'BASELINE';
        const currentPromo = resolveEffectivePromotionStatus(st, s.paperState.enabledStrategyIds);
        if (isBaseline || currentPromo === 'REJECTED') return st;

        const nextStatus = row.validationAudit.recommendedGateStatus;
        return {
          ...st,
          promotionStatus: nextStatus,
          promotionAudit: {
            status: nextStatus,
            updatedAtUtc: nowUtc,
            updatedBy: 'VALIDATION_GATE',
            gatePassed: row.validationAudit.passedValidation,
            blockedReasons: row.validationAudit.blockingReasons,
            decisionNote: row.validationAudit.passedValidation
              ? 'Cleared Multi-Factor Optimizer + 5-Stage Validation; Awaiting Approval.'
              : `Failed Multi-Factor Optimizer gate (${row.validationAudit.blockingReasons.slice(0, 2).join('; ')}).`,
            approvedForPaperAtUtc: st.promotionAudit?.approvedForPaperAtUtc ?? null,
            approvedForLiveAtUtc: st.promotionAudit?.approvedForLiveAtUtc ?? null,
            evaluatedRunId: optReport.generatedAtUtc,
          },
        };
      }),
    }));
    persistSnapshot(get, set);
    return optReport;
  },

  saveOptimizerCandidateAsResearch: (candidate) => {
    const nowUtc = new Date().toISOString();
    const row = candidate.comparisonRow;
    const savedStatus: StrategyPromotionStatus = row.validationAudit.passedValidation
      ? 'AWAITING_APPROVAL'
      : row.validationAudit.recommendedGateStatus;
    const saved = get().saveNewStrategyVersion({
      baseStrategyId: EXPERIMENT_001_STRATEGY_ID,
      name: candidate.label,
      hypothesis: row.strategy.hypothesis,
      changelog: `Optimizer Candidate (${candidate.parameterDeltaSummary})`,
      instrument: row.strategy.instrument,
      primaryTimeframe: row.strategy.primaryTimeframe,
      supportingTimeframes: [...row.strategy.supportingTimeframes],
      rules: row.strategy.rules,
      asNewFamily: false,
    });
    const finalVersion: StrategyVersion = {
      ...saved,
      promotionStatus: savedStatus,
      promotionAudit: {
        status: savedStatus,
        updatedAtUtc: nowUtc,
        updatedBy: 'VALIDATION_GATE',
        gatePassed: row.validationAudit.passedValidation,
        blockedReasons: row.validationAudit.blockingReasons,
        decisionNote: row.validationAudit.passedValidation
          ? 'Saved from Optimizer after clearing 5-stage validation; requires manual approval before Paper Trading.'
          : 'Saved as unpromoted Research / Failed candidate; blocked from Paper Trading.',
        approvedForPaperAtUtc: null,
        approvedForLiveAtUtc: null,
        evaluatedRunId: nowUtc,
      },
    };
    set((s) => ({
      strategies: s.strategies.map((st) => (st.id === saved.id ? finalVersion : st)),
    }));
    persistSnapshot(get, set);
    return finalVersion;
  },

  approveStrategyForPaperTrading: (strategyId, note) => {
    const s = get();
    const strategy = s.strategies.find((st) => st.id === strategyId);
    if (!strategy) return { ok: false, error: 'Strategy version not found.' };

    const latestRow =
      s.lastComparisonReport?.rows.find((r) => r.strategy.id === strategyId) ??
      s.lastOptimizationReport?.candidates.find((c) => c.comparisonRow.strategy.id === strategyId)
        ?.comparisonRow ??
      (s.lastOptimizationReport?.baselineRow.strategy.id === strategyId
        ? s.lastOptimizationReport.baselineRow
        : null);
    const latestBt =
      s.lastBacktestResult?.strategy.id === strategyId ? s.lastBacktestResult : null;

    const evalRes = evaluatePromotionTransition({
      strategy,
      targetStatus: 'PAPER_TRADING',
      latestComparisonRow: latestRow,
      latestBacktest: latestBt,
      note,
    });

    set((prev) => ({
      strategies: prev.strategies.map((st) =>
        st.id === strategyId
          ? {
              ...st,
              promotionStatus: evalRes.nextStatus,
              promotionAudit: evalRes.audit,
              status: evalRes.allowed ? 'PAPER_TESTING' : st.status,
              updatedAtUtc: evalRes.audit.updatedAtUtc,
            }
          : st
      ),
      paperState:
        evalRes.allowed && !prev.paperState.enabledStrategyIds.includes(strategyId)
          ? {
              ...prev.paperState,
              enabledStrategyIds: [...prev.paperState.enabledStrategyIds, strategyId],
            }
          : prev.paperState,
    }));
    persistSnapshot(get, set);

    if (!evalRes.allowed) {
      useArgonStore.getState().pushToast({
        title: 'Promotion Gate Blocked',
        message: evalRes.errorReason ?? 'Strategy did not pass validation requirements.',
        variant: 'error',
      });
      return { ok: false, status: evalRes.nextStatus, error: evalRes.errorReason ?? 'Blocked by validation gate.' };
    }

    useArgonStore.getState().pushToast({
      title: 'Approved for Paper Trading',
      message: `${strategy.name} (${strategy.version}) approved for Paper Desk alongside V0 Baseline.`,
      variant: 'success',
    });
    return { ok: true, status: evalRes.nextStatus };
  },

  rejectCandidateStrategy: (strategyId, reason) => {
    const s = get();
    const strategy = s.strategies.find((st) => st.id === strategyId);
    if (!strategy) return { ok: false, error: 'Strategy version not found.' };
    if (s.activeDeployment?.strategyId === strategyId) {
      const msg =
        'Cannot reject the currently Active Deployed Strategy. Roll back to V0 or another approved version first.';
      useArgonStore.getState().pushToast({
        title: 'Action Blocked',
        message: msg,
        variant: 'warning',
      });
      return { ok: false, error: msg };
    }

    const evalRes = evaluatePromotionTransition({
      strategy,
      targetStatus: 'REJECTED',
      note: reason,
    });
    if (!evalRes.allowed) {
      useArgonStore.getState().pushToast({
        title: 'Action Blocked',
        message: evalRes.errorReason ?? 'Cannot reject Baseline strategy.',
        variant: 'warning',
      });
      return { ok: false, error: evalRes.errorReason ?? undefined };
    }

    set((prev) => ({
      strategies: prev.strategies.map((st) =>
        st.id === strategyId
          ? {
              ...st,
              promotionStatus: 'REJECTED',
              promotionAudit: evalRes.audit,
              updatedAtUtc: evalRes.audit.updatedAtUtc,
            }
          : st
      ),
      paperState: {
        ...prev.paperState,
        enabledStrategyIds: prev.paperState.enabledStrategyIds.filter((id) => id !== strategyId),
      },
    }));
    persistSnapshot(get, set);
    return { ok: true };
  },

  markStrategyLiveEligible: (strategyId, note) => {
    const s = get();
    const strategy = s.strategies.find((st) => st.id === strategyId);
    if (!strategy) return { ok: false, error: 'Strategy version not found.' };

    const latestRow =
      s.lastComparisonReport?.rows.find((r) => r.strategy.id === strategyId) ??
      s.lastOptimizationReport?.candidates.find((c) => c.comparisonRow.strategy.id === strategyId)
        ?.comparisonRow ??
      (s.lastOptimizationReport?.baselineRow.strategy.id === strategyId
        ? s.lastOptimizationReport.baselineRow
        : null);

    const closedForStrat = s.paperState.closedTrades.filter((t) => t.strategyId === strategyId);
    const paperNetR = closedForStrat.reduce((acc, t) => acc + (t.netR ?? 0), 0);
    const paperWinsR = closedForStrat
      .filter((t) => (t.netR ?? 0) > 0)
      .reduce((acc, t) => acc + (t.netR ?? 0), 0);
    const paperLossAbsR = closedForStrat
      .filter((t) => (t.netR ?? 0) < 0)
      .reduce((acc, t) => acc + Math.abs(t.netR ?? 0), 0);
    const paperExp = closedForStrat.length > 0 ? paperNetR / closedForStrat.length : null;
    const paperPf =
      closedForStrat.length === 0
        ? null
        : paperLossAbsR > 0
          ? paperWinsR / paperLossAbsR
          : paperWinsR > 0
            ? 99.99
            : 0;

    const evalRes = evaluatePromotionTransition({
      strategy,
      targetStatus: 'LIVE_ELIGIBLE',
      latestComparisonRow: latestRow,
      latestBacktest:
        s.lastBacktestResult?.strategy.id === strategyId ? s.lastBacktestResult : null,
      paperClosedCountForStrategy: closedForStrat.length,
      paperExpectancyR: paperExp,
      paperProfitFactor: paperPf,
      note,
    });

    if (!evalRes.allowed) {
      useArgonStore.getState().pushToast({
        title: 'Live Eligibility Blocked',
        message: evalRes.errorReason ?? 'Failed validation or insufficient positive Paper Trading evidence.',
        variant: 'error',
      });
      return { ok: false, status: evalRes.nextStatus, error: evalRes.errorReason ?? undefined };
    }

    set((prev) => ({
      strategies: prev.strategies.map((st) =>
        st.id === strategyId
          ? {
              ...st,
              promotionStatus: 'LIVE_ELIGIBLE',
              promotionAudit: evalRes.audit,
              updatedAtUtc: evalRes.audit.updatedAtUtc,
            }
          : st
      ),
    }));
    persistSnapshot(get, set);
    useArgonStore.getState().pushToast({
      title: 'Marked Live Eligible (Advisory)',
      message: `${strategy.name} passed all checks. Live execution remains intentionally disabled.`,
      variant: 'success',
    });
    return { ok: true, status: 'LIVE_ELIGIBLE' };
  },

  returnStrategyToResearch: (strategyId) => {
    const s = get();
    const strategy = s.strategies.find((st) => st.id === strategyId);
    if (!strategy) return;
    if (
      strategy.id === EXPERIMENT_001_STRATEGY_ID ||
      strategy.optimizationRole === 'BASELINE' ||
      s.activeDeployment?.strategyId === strategyId
    ) {
      return;
    }
    const evalRes = evaluatePromotionTransition({
      strategy,
      targetStatus: 'RESEARCH',
    });
    set((prev) => ({
      strategies: prev.strategies.map((st) =>
        st.id === strategyId
          ? {
              ...st,
              status: 'DRAFT',
              promotionStatus: 'RESEARCH',
              promotionAudit: evalRes.audit,
              updatedAtUtc: evalRes.audit.updatedAtUtc,
            }
          : st
      ),
      paperState: {
        ...prev.paperState,
        enabledStrategyIds: prev.paperState.enabledStrategyIds.filter((id) => id !== strategyId),
      },
    }));
    persistSnapshot(get, set);
  },

  checkStrategyActivationEligibility: (strategyId, confirmed = true) => {
    const s = get();
    const strategy = s.strategies.find((st) => st.id === strategyId);
    if (!strategy) {
      return {
        eligible: false,
        blockReasons: ['Strategy version not found.'],
        warnings: [],
      };
    }
    const latestRow =
      s.lastComparisonReport?.rows.find((r) => r.strategy.id === strategyId) ??
      s.lastOptimizationReport?.candidates.find((c) => c.comparisonRow.strategy.id === strategyId)
        ?.comparisonRow ??
      (s.lastOptimizationReport?.baselineRow.strategy.id === strategyId
        ? s.lastOptimizationReport.baselineRow
        : null);
    const closedForStrat = s.paperState.closedTrades.filter((t) => t.strategyId === strategyId);
    const paperNetR = closedForStrat.reduce((acc, t) => acc + (t.netR ?? 0), 0);
    const paperWinsR = closedForStrat
      .filter((t) => (t.netR ?? 0) > 0)
      .reduce((acc, t) => acc + (t.netR ?? 0), 0);
    const paperLossAbsR = closedForStrat
      .filter((t) => (t.netR ?? 0) < 0)
      .reduce((acc, t) => acc + Math.abs(t.netR ?? 0), 0);
    const paperMetrics = {
      closedCount: closedForStrat.length,
      expectancyR: closedForStrat.length > 0 ? paperNetR / closedForStrat.length : null,
      profitFactor:
        closedForStrat.length === 0
          ? null
          : paperLossAbsR > 0
            ? paperWinsR / paperLossAbsR
            : paperWinsR > 0
              ? 99.99
              : 0,
    };
    return evaluateActivationEligibility({
      strategy,
      activeDeployment: s.activeDeployment,
      comparisonRow: latestRow,
      paperMetrics,
      isExplicitUserConfirmation: confirmed,
    });
  },

  activatePromotedStrategy: (strategyId, options) => {
    const s = get();
    if (!options?.confirmed) {
      const msg = 'Explicit manual confirmation is required to activate any strategy.';
      useArgonStore.getState().pushToast({
        title: 'Activation Confirmation Required',
        message: msg,
        variant: 'warning',
      });
      return { ok: false, error: msg, blockReasons: [msg] };
    }
    const strategy = s.strategies.find((st) => st.id === strategyId);
    if (!strategy) {
      return { ok: false, error: 'Strategy version not found.', blockReasons: ['Strategy version not found.'] };
    }
    const latestRow =
      s.lastComparisonReport?.rows.find((r) => r.strategy.id === strategyId) ??
      s.lastOptimizationReport?.candidates.find((c) => c.comparisonRow.strategy.id === strategyId)
        ?.comparisonRow ??
      (s.lastOptimizationReport?.baselineRow.strategy.id === strategyId
        ? s.lastOptimizationReport.baselineRow
        : null);
    const closedForStrat = s.paperState.closedTrades.filter((t) => t.strategyId === strategyId);
    const paperNetR = closedForStrat.reduce((acc, t) => acc + (t.netR ?? 0), 0);
    const paperWinsR = closedForStrat
      .filter((t) => (t.netR ?? 0) > 0)
      .reduce((acc, t) => acc + (t.netR ?? 0), 0);
    const paperLossAbsR = closedForStrat
      .filter((t) => (t.netR ?? 0) < 0)
      .reduce((acc, t) => acc + Math.abs(t.netR ?? 0), 0);
    const paperMetrics = {
      closedCount: closedForStrat.length,
      expectancyR: closedForStrat.length > 0 ? paperNetR / closedForStrat.length : null,
      profitFactor:
        closedForStrat.length === 0
          ? null
          : paperLossAbsR > 0
            ? paperWinsR / paperLossAbsR
            : paperWinsR > 0
              ? 99.99
              : 0,
    };

    const res = executeExplicitStrategyActivation({
      strategy,
      currentActive: s.activeDeployment,
      deploymentHistory: s.deploymentHistory,
      comparisonRow: latestRow,
      paperMetrics,
      activationNote: options.note,
    });
    if (!res.ok) {
      useArgonStore.getState().pushToast({
        title: 'Activation Blocked by Governance Gate',
        message: res.error,
        variant: 'error',
      });
      return { ok: false, error: res.error, blockReasons: res.blockReasons };
    }

    set((prev) => ({
      activeDeployment: res.nextActiveDeployment,
      deploymentHistory: res.nextDeploymentHistory,
      paperState: {
        ...prev.paperState,
        enabledStrategyIds: res.nextEnabledStrategyIds,
      },
      strategies: prev.strategies.map((st) =>
        st.id === strategyId
          ? {
              ...st,
              status: 'PAPER_TESTING',
              updatedAtUtc: res.nextActiveDeployment.activatedAtUtc,
            }
          : st
      ),
    }));
    persistSnapshot(get, set);
    useArgonStore.getState().syncActiveStrategyDeployment(res.nextActiveDeployment, true);
    useArgonStore.getState().pushToast({
      title: 'Active Strategy Promoted & Deployed',
      message: `${res.nextActiveDeployment.strategyName} (${res.nextActiveDeployment.strategyVersion}) is now active across Paper Desk and Dashboard Intelligence. Previous version archived for rollback.`,
      variant: 'success',
    });
    return { ok: true };
  },

  rollbackActiveStrategy: (options) => {
    const s = get();
    const res = executeRollbackToPreviousDeployment({
      currentActive: s.activeDeployment,
      deploymentHistory: s.deploymentHistory,
      strategies: s.strategies,
      targetDeploymentId: options?.targetDeploymentId,
      rollbackNote: options?.note,
    });
    if (!res.ok) {
      useArgonStore.getState().pushToast({
        title: 'Rollback Unavailable',
        message: res.error,
        variant: 'warning',
      });
      return { ok: false, error: res.error };
    }

    set((prev) => ({
      activeDeployment: res.restoredDeployment,
      deploymentHistory: res.nextDeploymentHistory,
      paperState: {
        ...prev.paperState,
        enabledStrategyIds: res.nextEnabledStrategyIds,
      },
      strategies: res.restoredStrategyRecord
        ? prev.strategies.map((st) =>
            st.id === res.restoredStrategyRecord!.id ? res.restoredStrategyRecord! : st
          )
        : prev.strategies,
    }));
    persistSnapshot(get, set);
    useArgonStore.getState().syncActiveStrategyDeployment(res.restoredDeployment, true);
    useArgonStore.getState().pushToast({
      title: 'Strategy Rolled Back',
      message: `Restored "${res.restoredDeployment.strategyName}" (${res.restoredDeployment.strategyVersion}) across Paper Desk and Dashboard Intelligence.`,
      variant: 'info',
    });
    return { ok: true };
  },

  togglePaperStrategyEnabled: (strategyId) => {
    const s = get();
    const target = s.strategies.find((st) => st.id === strategyId);
    if (!target) return;

    const exists = s.paperState.enabledStrategyIds.includes(strategyId);
    const isBaseline =
      target.id === EXPERIMENT_001_STRATEGY_ID || target.optimizationRole === 'BASELINE';

    // Enabling a non-baseline candidate MUST pass the promotion gate first (never bypass validation!)
    if (!exists && !isBaseline) {
      const promo = resolveEffectivePromotionStatus(target, s.paperState.enabledStrategyIds);
      if (promo !== 'PAPER_TRADING' && promo !== 'LIVE_ELIGIBLE') {
        const res = get().approveStrategyForPaperTrading(
          strategyId,
          'Paper Desk enablement request checked through Promotion Gate.'
        );
        if (!res.ok) return;
        return;
      }
    }

    set((prev) => {
      const nextIds = exists
        ? prev.paperState.enabledStrategyIds.filter((id) => id !== strategyId)
        : [...prev.paperState.enabledStrategyIds, strategyId];
      return {
        paperState: {
          ...prev.paperState,
          enabledStrategyIds: nextIds,
        },
        strategies: prev.strategies.map((st) =>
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
    const s = get();
    const argon = useArgonStore.getState();
    const newsRisk = argon.xauAnalysisReport?.intelligence?.tradeSetup?.newsRisk;
    const highImpactNewsActive = Boolean(
      newsRisk?.hasVerifiedData &&
        (newsRisk.riskLevel === 'HIGH' || newsRisk.vetoApplied)
    );
    const highImpactNewsHeadline =
      newsRisk?.vetoReason ?? newsRisk?.breakingNews?.[0]?.title ?? null;

    // Ensure Paper Desk executes using the frozen deployed rules snapshot for the active strategy
    const activeDep = s.activeDeployment;
    const effectiveStrategies = s.strategies.map((st) =>
      st.id === activeDep.strategyId
        ? {
            ...st,
            name: activeDep.strategyName,
            version: activeDep.strategyVersion,
            rules: activeDep.rulesSnapshot,
          }
        : st
    );

    const { nextState, eventsCount } = stepPaperTradingForwardTest({
      paperState: s.paperState,
      strategies: effectiveStrategies,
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
      activeDeployment: s.activeDeployment,
      deploymentHistory: s.deploymentHistory,
    });
  },

  importBackupJson: (rawJson) => {
    const parsed = parseStrategyLabBackupJson(rawJson);
    if (!parsed.ok || !parsed.data) {
      return { ok: false, error: parsed.error };
    }
    const normalizedStrategies = parsed.data.strategies.map((st) => ({
      ...st,
      promotionStatus: resolveEffectivePromotionStatus(st, parsed.data!.paperState.enabledStrategyIds),
    }));
    const normalizedDeploy = normalizeDeploymentState({
      strategies: normalizedStrategies,
      activeDeployment: parsed.data.activeDeployment ?? null,
      deploymentHistory: parsed.data.deploymentHistory ?? null,
    });
    set({
      strategies: normalizedStrategies,
      selectedStrategyId: normalizedStrategies[0]?.id ?? 'strat_exp_001_v1_0',
      activeDeployment: normalizedDeploy.activeDeployment,
      deploymentHistory: normalizedDeploy.deploymentHistory,
      paperState: parsed.data.paperState,
      journalEntries: parsed.data.journalEntries,
      defaultCostProfile: parsed.data.defaultCostProfile,
      backtestArchive: parsed.data.backtestArchive,
      lastBacktestResult: null,
      lastRuleEffectivenessReport: null,
      lastComparisonReport: null,
      lastOptimizationReport: null,
    });
    persistSnapshot(get, set);
    useArgonStore.getState().syncActiveStrategyDeployment(normalizedDeploy.activeDeployment, true);
    useArgonStore.getState().pushToast({
      title: 'Strategy Lab Backup Restored',
      message: `Imported ${parsed.data.strategies.length} version(s), ${parsed.data.backtestArchive.length} backtest snapshot(s), and ${parsed.data.journalEntries.length} journal entry(ies).`,
      variant: 'success',
    });
    return { ok: true };
  },
}));

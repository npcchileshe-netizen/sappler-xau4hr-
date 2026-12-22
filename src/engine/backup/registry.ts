import type {
  AlertRecord,
  ChartPreferences,
  RiskSettings,
  TimeframeCode,
  TradeRecord,
} from '../../types/argon';
import { TIMEFRAME_LIST } from '../../types/argon';
import {
  sanitizeAlertSnapshotsArray,
  sanitizeAlertsArray,
  sanitizeRiskSettings,
  sanitizeSurveillanceSetupsArray,
  sanitizeTradesArray,
  isPlainObject,
} from '../../utils/safeData';
import {
  DEFAULT_RISK_SETTINGS,
  SEEDED_INSTRUMENTS,
} from '../../data/seedData';
import { getDefaultBrokerSpec } from '../calculations';
import {
  MANUAL_SR_STORAGE_KEY,
  saveManualSRStorage,
} from '../intelligence/supportResistanceEngine';
import type {
  BrokerSpecificationProfile,
  ManualSRLevel,
} from '../intelligence/types';
import { DEFAULT_ECN_COST_PROFILE, createInitialPaperTradingState } from '../strategyLab/presets';
import {
  MAX_ARCHIVED_BACKTEST_SNAPSHOTS,
  STRATEGY_LAB_STORAGE_KEY,
  saveStrategyLabStorage,
} from '../strategyLab/storage';
import { normalizeDeploymentState } from '../strategyLab/strategyManager';
import type {
  ActiveStrategyDeploymentRecord,
  ActiveStrategyHistoryEntry,
  ArchivedBacktestSnapshot,
  ExecutionCostProfile,
  JournalEntry,
  PaperTradingState,
  StrategyVersion,
} from '../strategyLab/types';
import { canonicalJsonStringify } from './security';
import {
  GENERAL_PREFERENCES_STORAGE_KEY,
  type AlertsSurveillanceBackupData,
  type BackupModuleDescriptor,
  type BackupModuleId,
  type BackupRuntimeContext,
  type ConflictResolutionMode,
  type GeneralSettingsBackupData,
  type PaperDeskBackupData,
  type RiskDeskBackupData,
  type StorageLike,
  type StrategyLabBackupData,
} from './types';

export const DEFAULT_CHART_PREFERENCES: ChartPreferences = {
  chartMode: 'CANDLES',
  showSR: true,
  showEma: true,
  showVol: true,
  showStructure: false,
  showLiquidity: false,
  emaFastPeriod: 20,
  emaSlowPeriod: 50,
};

const VALID_TIMEFRAME_SET = new Set<string>(TIMEFRAME_LIST);

function mergeGeneralPrefsStorage(
  storage: StorageLike | null,
  patch: Record<string, unknown>
): void {
  if (!storage) return;
  let existing: Record<string, unknown> = {};
  try {
    const raw = storage.getItem(GENERAL_PREFERENCES_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isPlainObject(parsed)) {
        existing = parsed;
      }
    }
  } catch {
    existing = {};
  }
  storage.setItem(
    GENERAL_PREFERENCES_STORAGE_KEY,
    JSON.stringify({ ...existing, ...patch })
  );
}

function writeJson(storage: StorageLike | null, key: string, value: unknown): void {
  if (!storage) return;
  storage.setItem(key, JSON.stringify(value));
}

function mergeById<T>(
  existing: ReadonlyArray<T>,
  incoming: ReadonlyArray<T>,
  getId: (item: T) => string,
  mode: ConflictResolutionMode
): T[] {
  if (mode === 'REPLACE_MODULE') {
    return [...incoming];
  }
  const map = new Map<string, T>();
  const order: string[] = [];
  for (const item of existing) {
    const id = getId(item);
    if (!map.has(id)) order.push(id);
    map.set(id, item);
  }
  for (const item of incoming) {
    const id = getId(item);
    if (!map.has(id)) {
      order.push(id);
      map.set(id, item);
    } else if (mode === 'MERGE_OVERWRITE_CONFLICTS') {
      map.set(id, item);
    }
  }
  return order.map((id) => map.get(id)!);
}

function diffById<T>(
  existing: ReadonlyArray<T>,
  incoming: ReadonlyArray<T>,
  getId: (item: T) => string,
  getLabel: (item: T) => string,
  mode: ConflictResolutionMode
): {
  newCount: number;
  duplicateCount: number;
  conflictCount: number;
  retainedCount: number;
  replacedOrUpdatedCount: number;
  conflictDetails: string[];
} {
  const existingMap = new Map<string, T>();
  for (const item of existing) {
    existingMap.set(getId(item), item);
  }
  const incomingIds = new Set<string>();
  let newCount = 0;
  let duplicateCount = 0;
  let conflictCount = 0;
  const conflictDetails: string[] = [];

  for (const item of incoming) {
    const id = getId(item);
    incomingIds.add(id);
    const prev = existingMap.get(id);
    if (!prev) {
      newCount += 1;
    } else if (canonicalJsonStringify(prev) === canonicalJsonStringify(item)) {
      duplicateCount += 1;
    } else {
      conflictCount += 1;
      if (conflictDetails.length < 8) {
        conflictDetails.push(`Conflict on ${getLabel(item)} (${id})`);
      }
    }
  }

  let unmatchedExisting = 0;
  for (const id of existingMap.keys()) {
    if (!incomingIds.has(id)) {
      unmatchedExisting += 1;
    }
  }

  if (mode === 'REPLACE_MODULE') {
    return {
      newCount,
      duplicateCount,
      conflictCount,
      retainedCount: 0,
      replacedOrUpdatedCount: incoming.length,
      conflictDetails,
    };
  }

  if (mode === 'MERGE_SKIP_DUPLICATES') {
    return {
      newCount,
      duplicateCount,
      conflictCount,
      retainedCount: unmatchedExisting + duplicateCount + conflictCount,
      replacedOrUpdatedCount: newCount,
      conflictDetails,
    };
  }

  // MERGE_OVERWRITE_CONFLICTS
  return {
    newCount,
    duplicateCount,
    conflictCount,
    retainedCount: unmatchedExisting + duplicateCount,
    replacedOrUpdatedCount: newCount + conflictCount,
    conflictDetails,
  };
}

// ============================================================================
// 1. STRATEGY LAB MODULE DESCRIPTOR
// ============================================================================

const strategyLabDescriptor: BackupModuleDescriptor<StrategyLabBackupData> = {
  id: 'strategy_lab',
  label: 'Strategy Lab',
  description:
    'Saved strategies, Strategy Builder rules, backtest archives, ECN cost profile, Strategy Lab paper ledger, and trading research journal.',
  storageKeys: [STRATEGY_LAB_STORAGE_KEY],
  order: 1,
  exportData: (ctx) => {
    const normalizedDeploy = normalizeDeploymentState({
      strategies: ctx.strategyLabState.strategies,
      activeDeployment: ctx.strategyLabState.activeDeployment ?? null,
      deploymentHistory: ctx.strategyLabState.deploymentHistory ?? null,
    });
    return {
      strategies: [...ctx.strategyLabState.strategies],
      selectedStrategyId: ctx.strategyLabState.selectedStrategyId,
      paperState: {
        ...ctx.strategyLabState.paperState,
        enabledStrategyIds: [...ctx.strategyLabState.paperState.enabledStrategyIds],
        openPositions: [...ctx.strategyLabState.paperState.openPositions],
        closedTrades: [...ctx.strategyLabState.paperState.closedTrades],
        rejectedSignals: [...ctx.strategyLabState.paperState.rejectedSignals],
        signalLog: [...ctx.strategyLabState.paperState.signalLog],
      },
      journalEntries: [...ctx.strategyLabState.journalEntries],
      defaultCostProfile: { ...ctx.strategyLabState.defaultCostProfile },
      backtestArchive: [...ctx.strategyLabState.backtestArchive].slice(
        0,
        MAX_ARCHIVED_BACKTEST_SNAPSHOTS
      ),
      waitHorizonBars: ctx.strategyLabState.waitHorizonBars,
      backtestDateRange: { ...ctx.strategyLabState.backtestDateRange },
      activeDeployment: normalizedDeploy.activeDeployment,
      deploymentHistory: normalizedDeploy.deploymentHistory,
    };
  },
  validateData: (raw) => {
    if (!isPlainObject(raw)) {
      return { valid: false, error: 'Strategy Lab payload must be an object.' };
    }
    if (!Array.isArray(raw.strategies) || raw.strategies.length === 0) {
      return {
        valid: false,
        error: 'Strategy Lab requires a non-empty strategies array.',
      };
    }
    for (let i = 0; i < raw.strategies.length; i++) {
      const s = raw.strategies[i];
      if (
        !isPlainObject(s) ||
        typeof s.id !== 'string' ||
        typeof s.name !== 'string' ||
        !isPlainObject(s.rules)
      ) {
        return {
          valid: false,
          error: `Strategy Lab strategy record at index ${i} is malformed (missing id, name, or rules).`,
        };
      }
    }
    if (!isPlainObject(raw.paperState)) {
      return { valid: false, error: 'Strategy Lab paperState object is missing.' };
    }
    if (!Array.isArray(raw.journalEntries)) {
      return { valid: false, error: 'Strategy Lab journalEntries must be an array.' };
    }
    if (!isPlainObject(raw.defaultCostProfile)) {
      return { valid: false, error: 'Strategy Lab defaultCostProfile must be an object.' };
    }
    if (!Array.isArray(raw.backtestArchive)) {
      return { valid: false, error: 'Strategy Lab backtestArchive must be an array.' };
    }

    const defaultCostProfile: ExecutionCostProfile = {
      ...DEFAULT_ECN_COST_PROFILE,
      ...(raw.defaultCostProfile as Partial<ExecutionCostProfile>),
      intrabarTieBreak: 'STOP_LOSS_FIRST',
    };
    const rawPaper = raw.paperState as Partial<PaperTradingState>;
    const basePaper = createInitialPaperTradingState(defaultCostProfile);
    const paperState: PaperTradingState = {
      ...basePaper,
      ...rawPaper,
      enabledStrategyIds: Array.isArray(rawPaper.enabledStrategyIds)
        ? rawPaper.enabledStrategyIds.filter((x): x is string => typeof x === 'string')
        : basePaper.enabledStrategyIds,
      openPositions: Array.isArray(rawPaper.openPositions) ? rawPaper.openPositions : [],
      closedTrades: Array.isArray(rawPaper.closedTrades) ? rawPaper.closedTrades : [],
      rejectedSignals: Array.isArray(rawPaper.rejectedSignals) ? rawPaper.rejectedSignals : [],
      signalLog: Array.isArray(rawPaper.signalLog) ? rawPaper.signalLog : [],
      costProfile: {
        ...defaultCostProfile,
        ...(isPlainObject(rawPaper.costProfile)
          ? (rawPaper.costProfile as Partial<ExecutionCostProfile>)
          : {}),
        intrabarTieBreak: 'STOP_LOSS_FIRST',
      },
    };
    const strategies = raw.strategies as StrategyVersion[];
    const selectedStrategyId =
      typeof raw.selectedStrategyId === 'string' &&
      strategies.some((st) => st.id === raw.selectedStrategyId)
        ? raw.selectedStrategyId
        : strategies[0].id;
    const waitHorizonBars =
      typeof raw.waitHorizonBars === 'number' && Number.isFinite(raw.waitHorizonBars)
        ? Math.max(4, Math.min(48, Math.round(raw.waitHorizonBars)))
        : 16;
    const rawRange = isPlainObject(raw.backtestDateRange) ? raw.backtestDateRange : {};
    const backtestDateRange = {
      startDateUtc: typeof rawRange.startDateUtc === 'string' ? rawRange.startDateUtc : null,
      endDateUtc: typeof rawRange.endDateUtc === 'string' ? rawRange.endDateUtc : null,
    };
    const normalizedDeploy = normalizeDeploymentState({
      strategies,
      activeDeployment: (raw.activeDeployment as ActiveStrategyDeploymentRecord | null | undefined) ?? null,
      deploymentHistory: (raw.deploymentHistory as ActiveStrategyHistoryEntry[] | undefined) ?? null,
    });

    return {
      valid: true,
      normalized: {
        strategies,
        selectedStrategyId,
        paperState,
        journalEntries: raw.journalEntries as JournalEntry[],
        defaultCostProfile,
        backtestArchive: (raw.backtestArchive as ArchivedBacktestSnapshot[]).slice(
          0,
          MAX_ARCHIVED_BACKTEST_SNAPSHOTS
        ),
        waitHorizonBars,
        backtestDateRange,
        activeDeployment: normalizedDeploy.activeDeployment,
        deploymentHistory: normalizedDeploy.deploymentHistory,
      },
    };
  },
  countRecords: (data) =>
    data.strategies.length +
    data.journalEntries.length +
    data.backtestArchive.length +
    data.paperState.openPositions.length +
    data.paperState.closedTrades.length,
  compareWithCurrent: (incoming, current, mode) => {
    const stratDiff = diffById(
      current.strategies,
      incoming.strategies,
      (s) => s.id,
      (s) => `${s.name} (${s.version})`,
      mode
    );
    const journalDiff = diffById(
      current.journalEntries,
      incoming.journalEntries,
      (j) => j.id,
      (j) => `Journal "${j.title.slice(0, 32)}"`,
      mode
    );
    const archiveDiff = diffById(
      current.backtestArchive,
      incoming.backtestArchive,
      (a) => a.runId,
      (a) => `Backtest ${a.strategyVersion}`,
      mode
    );
    const paperOpenDiff = diffById(
      current.paperState.openPositions,
      incoming.paperState.openPositions,
      (p) => p.id,
      (p) => `Lab Open ${p.symbol}`,
      mode
    );
    const paperClosedDiff = diffById(
      current.paperState.closedTrades,
      incoming.paperState.closedTrades,
      (p) => p.id,
      (p) => `Lab Closed ${p.symbol}`,
      mode
    );

    const incomingRecords = strategyLabDescriptor.countRecords(incoming);
    const existingRecords = strategyLabDescriptor.countRecords(current);
    const newRecords =
      stratDiff.newCount +
      journalDiff.newCount +
      archiveDiff.newCount +
      paperOpenDiff.newCount +
      paperClosedDiff.newCount;
    const duplicateRecords =
      stratDiff.duplicateCount +
      journalDiff.duplicateCount +
      archiveDiff.duplicateCount +
      paperOpenDiff.duplicateCount +
      paperClosedDiff.duplicateCount;
    const conflictingRecords =
      stratDiff.conflictCount +
      journalDiff.conflictCount +
      archiveDiff.conflictCount +
      paperOpenDiff.conflictCount +
      paperClosedDiff.conflictCount;
    const retainedExistingRecords =
      stratDiff.retainedCount +
      journalDiff.retainedCount +
      archiveDiff.retainedCount +
      paperOpenDiff.retainedCount +
      paperClosedDiff.retainedCount;
    const willReplaceOrUpdate =
      stratDiff.replacedOrUpdatedCount +
      journalDiff.replacedOrUpdatedCount +
      archiveDiff.replacedOrUpdatedCount +
      paperOpenDiff.replacedOrUpdatedCount +
      paperClosedDiff.replacedOrUpdatedCount;

    const conflictDetails = [
      ...stratDiff.conflictDetails,
      ...journalDiff.conflictDetails,
      ...archiveDiff.conflictDetails,
    ].slice(0, 8);

    const impactSummary =
      mode === 'REPLACE_MODULE'
        ? `Replaces Strategy Lab workspace with ${incoming.strategies.length} strategy version(s), ${incoming.journalEntries.length} journal(s), ${incoming.backtestArchive.length} backtest snapshot(s), and Strategy Lab paper ledger.`
        : mode === 'MERGE_SKIP_DUPLICATES'
          ? `Adds ${newRecords} new Strategy Lab record(s); keeps ${retainedExistingRecords} existing/conflicting item(s) untouched.`
          : `Adds ${newRecords} new record(s) and updates ${conflictingRecords} conflicting Strategy Lab record(s); retains ${retainedExistingRecords} existing item(s).`;

    return {
      incomingRecords,
      existingRecords,
      newRecords,
      duplicateRecords,
      conflictingRecords,
      retainedExistingRecords,
      willReplaceOrUpdate,
      conflictDetails,
      impactSummary,
    };
  },
  restoreData: (incoming, current, mode, ctx) => {
    const mergedStrategies = mergeById(
      current.strategies,
      incoming.strategies,
      (s) => s.id,
      mode
    );
    const mergedJournal = mergeById(
      current.journalEntries,
      incoming.journalEntries,
      (j) => j.id,
      mode
    );
    const mergedArchive = mergeById(
      current.backtestArchive,
      incoming.backtestArchive,
      (a) => a.runId,
      mode
    ).slice(0, MAX_ARCHIVED_BACKTEST_SNAPSHOTS);

    const nextPaperState: PaperTradingState =
      mode === 'REPLACE_MODULE'
        ? incoming.paperState
        : {
            ...incoming.paperState,
            enabledStrategyIds: Array.from(
              new Set([
                ...(mode === 'MERGE_SKIP_DUPLICATES'
                  ? current.paperState.enabledStrategyIds
                  : []),
                ...incoming.paperState.enabledStrategyIds,
                ...(mode === 'MERGE_OVERWRITE_CONFLICTS'
                  ? current.paperState.enabledStrategyIds
                  : []),
              ])
            ),
            openPositions: mergeById(
              current.paperState.openPositions,
              incoming.paperState.openPositions,
              (p) => p.id,
              mode
            ),
            closedTrades: mergeById(
              current.paperState.closedTrades,
              incoming.paperState.closedTrades,
              (p) => p.id,
              mode
            ).slice(0, 200),
            costProfile:
              mode === 'MERGE_SKIP_DUPLICATES'
                ? current.paperState.costProfile
                : incoming.paperState.costProfile,
            currentEquity:
              mode === 'MERGE_SKIP_DUPLICATES'
                ? current.paperState.currentEquity
                : incoming.paperState.currentEquity,
          };

    const normalizedDeploy = normalizeDeploymentState({
      strategies: mergedStrategies,
      activeDeployment:
        mode === 'MERGE_SKIP_DUPLICATES'
          ? (current.activeDeployment ?? incoming.activeDeployment ?? null)
          : (incoming.activeDeployment ?? current.activeDeployment ?? null),
      deploymentHistory:
        mode === 'MERGE_SKIP_DUPLICATES'
          ? (current.deploymentHistory ?? [])
          : (incoming.deploymentHistory ?? current.deploymentHistory ?? []),
    });

    const nextLabState: StrategyLabBackupData = {
      strategies: mergedStrategies,
      selectedStrategyId:
        mode === 'MERGE_SKIP_DUPLICATES'
          ? current.selectedStrategyId
          : incoming.selectedStrategyId,
      paperState: nextPaperState,
      journalEntries: mergedJournal,
      defaultCostProfile:
        mode === 'MERGE_SKIP_DUPLICATES'
          ? current.defaultCostProfile
          : incoming.defaultCostProfile,
      backtestArchive: mergedArchive,
      waitHorizonBars:
        mode === 'MERGE_SKIP_DUPLICATES' ? current.waitHorizonBars : incoming.waitHorizonBars,
      backtestDateRange:
        mode === 'MERGE_SKIP_DUPLICATES'
          ? current.backtestDateRange
          : incoming.backtestDateRange,
      activeDeployment: normalizedDeploy.activeDeployment,
      deploymentHistory: normalizedDeploy.deploymentHistory,
    };

    if (ctx.storage) {
      const serialized = JSON.stringify({
        strategies: nextLabState.strategies,
        paperState: nextLabState.paperState,
        journalEntries: nextLabState.journalEntries,
        defaultCostProfile: nextLabState.defaultCostProfile,
        backtestArchive: nextLabState.backtestArchive,
        activeDeployment: nextLabState.activeDeployment,
        deploymentHistory: nextLabState.deploymentHistory,
      });
      ctx.storage.setItem(STRATEGY_LAB_STORAGE_KEY, serialized);
    } else {
      saveStrategyLabStorage({
        strategies: nextLabState.strategies,
        paperState: nextLabState.paperState,
        journalEntries: nextLabState.journalEntries,
        defaultCostProfile: nextLabState.defaultCostProfile,
        backtestArchive: nextLabState.backtestArchive,
        activeDeployment: nextLabState.activeDeployment,
        deploymentHistory: nextLabState.deploymentHistory,
      });
    }

    ctx.applyStrategyLabPatch(nextLabState);
  },
};

// ============================================================================
// 2. PAPER DESK MODULE DESCRIPTOR
// ============================================================================

const PAPER_TRADES_STORAGE_KEY = 'sappler_cache_v1_local_workspace_trades';

const paperDeskDescriptor: BackupModuleDescriptor<PaperDeskBackupData> = {
  id: 'paper_desk',
  label: 'Paper Desk',
  description:
    'Open paper positions, closed trade history, entry/exit prices, stop-loss/take-profit levels, lot sizes, and realized P&L.',
  storageKeys: [PAPER_TRADES_STORAGE_KEY],
  order: 2,
  exportData: (ctx) => ({
    trades: [...ctx.argonState.trades],
  }),
  validateData: (raw) => {
    if (!isPlainObject(raw) || !Array.isArray(raw.trades)) {
      return { valid: false, error: 'Paper Desk requires a valid trades array.' };
    }
    for (let i = 0; i < raw.trades.length; i++) {
      const t = raw.trades[i];
      if (!isPlainObject(t) || typeof t.id !== 'string' || typeof t.symbol !== 'string') {
        return {
          valid: false,
          error: `Paper Desk trade record at index ${i} is missing id or symbol.`,
        };
      }
      if (
        typeof t.entryPrice !== 'number' ||
        !Number.isFinite(t.entryPrice) ||
        t.entryPrice <= 0
      ) {
        return {
          valid: false,
          error: `Paper Desk trade "${t.id}" has an invalid entryPrice.`,
        };
      }
    }
    const sanitized = sanitizeTradesArray(raw.trades, []);
    return { valid: true, normalized: { trades: sanitized } };
  },
  countRecords: (data) => data.trades.length,
  compareWithCurrent: (incoming, current, mode) => {
    const d = diffById(
      current.trades,
      incoming.trades,
      (t) => t.id,
      (t) => `${t.type} ${t.symbol} @ ${t.entryPrice}`,
      mode
    );
    const impactSummary =
      mode === 'REPLACE_MODULE'
        ? `Replaces all ${current.trades.length} current paper trade(s) with ${incoming.trades.length} trade(s) from backup.`
        : mode === 'MERGE_SKIP_DUPLICATES'
          ? `Adds ${d.newCount} new trade(s); skips ${d.duplicateCount + d.conflictCount} matching trade ID(s) and keeps ${d.retainedCount} existing.`
          : `Adds ${d.newCount} new trade(s) and overwrites ${d.conflictCount} conflicting trade(s); keeps ${d.retainedCount} existing.`;
    return {
      incomingRecords: incoming.trades.length,
      existingRecords: current.trades.length,
      newRecords: d.newCount,
      duplicateRecords: d.duplicateCount,
      conflictingRecords: d.conflictCount,
      retainedExistingRecords: d.retainedCount,
      willReplaceOrUpdate: d.replacedOrUpdatedCount,
      conflictDetails: d.conflictDetails,
      impactSummary,
    };
  },
  restoreData: (incoming, current, mode, ctx) => {
    const nextTrades: TradeRecord[] = mergeById(
      current.trades,
      incoming.trades,
      (t) => t.id,
      mode
    );
    writeJson(ctx.storage, PAPER_TRADES_STORAGE_KEY, nextTrades);
    ctx.applyArgonPatch({ trades: nextTrades });
  },
};

// ============================================================================
// 3. ALERTS & SURVEILLANCE MODULE DESCRIPTOR
// ============================================================================

const ALERTS_STORAGE_KEY = 'sappler_cache_v1_local_workspace_alerts';
const SURVEILLANCE_SETUPS_KEY = 'sapphier_surveillance_setups_v1';
const IMMUTABLE_ALERT_SNAPSHOTS_KEY = 'sapphier_immutable_alert_snapshots_v1';
const ACCURACY_WINDOW_KEY = 'sapphier_accuracy_window_v1';
const AUDIO_MUTE_STORAGE_KEY = 'sapphier_notification_audio_muted_v1';

const alertsSurveillanceDescriptor: BackupModuleDescriptor<AlertsSurveillanceBackupData> = {
  id: 'alerts_surveillance',
  label: 'Alerts & Surveillance',
  description:
    'Custom price/S&R alerts, triggered alert history, monitored surveillance zones, accuracy snapshots, evaluation window, and audio mute preferences.',
  storageKeys: [
    ALERTS_STORAGE_KEY,
    SURVEILLANCE_SETUPS_KEY,
    IMMUTABLE_ALERT_SNAPSHOTS_KEY,
    ACCURACY_WINDOW_KEY,
    AUDIO_MUTE_STORAGE_KEY,
    GENERAL_PREFERENCES_STORAGE_KEY,
  ],
  order: 3,
  exportData: (ctx) => ({
    alerts: [...ctx.argonState.alerts],
    monitoredSurveillanceSetups: [...ctx.argonState.monitoredSurveillanceSetups],
    immutableAlertSnapshots: [...ctx.argonState.immutableAlertSnapshots],
    accuracyWindow: {
      hours: ctx.argonState.accuracyWindowHours,
      bars: ctx.argonState.accuracyWindowBars,
    },
    autoSrMonitorEnabled: ctx.argonState.autoSrMonitorEnabled,
    entryZoneServiceEnabled: ctx.argonState.entryZoneServiceEnabled,
    notificationPreferences: {
      audioMuted: ctx.argonState.audioMuted,
    },
  }),
  validateData: (raw) => {
    if (!isPlainObject(raw)) {
      return { valid: false, error: 'Alerts & Surveillance payload must be an object.' };
    }
    if (!Array.isArray(raw.alerts)) {
      return { valid: false, error: 'Alerts & Surveillance requires an alerts array.' };
    }
    for (let i = 0; i < raw.alerts.length; i++) {
      const a = raw.alerts[i];
      if (!isPlainObject(a) || typeof a.id !== 'string' || typeof a.symbol !== 'string') {
        return {
          valid: false,
          error: `Alert record at index ${i} is missing id or symbol.`,
        };
      }
    }
    if (!Array.isArray(raw.monitoredSurveillanceSetups)) {
      return {
        valid: false,
        error: 'monitoredSurveillanceSetups must be an array.',
      };
    }
    if (!Array.isArray(raw.immutableAlertSnapshots)) {
      return {
        valid: false,
        error: 'immutableAlertSnapshots must be an array.',
      };
    }
    const rawWin = isPlainObject(raw.accuracyWindow) ? raw.accuracyWindow : {};
    const hours =
      typeof rawWin.hours === 'number' && Number.isFinite(rawWin.hours)
        ? Math.max(1, Math.min(720, Math.round(rawWin.hours)))
        : 24;
    const bars =
      typeof rawWin.bars === 'number' && Number.isFinite(rawWin.bars)
        ? Math.max(1, Math.min(120, Math.round(rawWin.bars)))
        : 6;
    const rawNotif = isPlainObject(raw.notificationPreferences) ? raw.notificationPreferences : {};

    return {
      valid: true,
      normalized: {
        alerts: sanitizeAlertsArray(raw.alerts, []),
        monitoredSurveillanceSetups: sanitizeSurveillanceSetupsArray(
          raw.monitoredSurveillanceSetups
        ),
        immutableAlertSnapshots: sanitizeAlertSnapshotsArray(raw.immutableAlertSnapshots),
        accuracyWindow: { hours, bars },
        autoSrMonitorEnabled:
          typeof raw.autoSrMonitorEnabled === 'boolean' ? raw.autoSrMonitorEnabled : true,
        entryZoneServiceEnabled:
          typeof raw.entryZoneServiceEnabled === 'boolean' ? raw.entryZoneServiceEnabled : true,
        notificationPreferences: {
          audioMuted: Boolean(rawNotif.audioMuted),
        },
      },
    };
  },
  countRecords: (data) =>
    data.alerts.length +
    data.monitoredSurveillanceSetups.length +
    data.immutableAlertSnapshots.length,
  compareWithCurrent: (incoming, current, mode) => {
    const alertDiff = diffById(
      current.alerts,
      incoming.alerts,
      (a) => a.id,
      (a) => `Alert ${a.symbol} (${a.condition})`,
      mode
    );
    const setupDiff = diffById(
      current.monitoredSurveillanceSetups,
      incoming.monitoredSurveillanceSetups,
      (s) => s.id,
      (s) => `Setup ${s.symbol} ${s.direction}`,
      mode
    );
    const snapDiff = diffById(
      current.immutableAlertSnapshots,
      incoming.immutableAlertSnapshots,
      (s) => s.id,
      (s) => `Snapshot ${s.symbol}`,
      mode
    );
    const incomingRecords = alertsSurveillanceDescriptor.countRecords(incoming);
    const existingRecords = alertsSurveillanceDescriptor.countRecords(current);
    const newRecords = alertDiff.newCount + setupDiff.newCount + snapDiff.newCount;
    const duplicateRecords =
      alertDiff.duplicateCount + setupDiff.duplicateCount + snapDiff.duplicateCount;
    const conflictingRecords =
      alertDiff.conflictCount + setupDiff.conflictCount + snapDiff.conflictCount;
    const retainedExistingRecords =
      alertDiff.retainedCount + setupDiff.retainedCount + snapDiff.retainedCount;
    const willReplaceOrUpdate =
      alertDiff.replacedOrUpdatedCount +
      setupDiff.replacedOrUpdatedCount +
      snapDiff.replacedOrUpdatedCount;
    const conflictDetails = [
      ...alertDiff.conflictDetails,
      ...setupDiff.conflictDetails,
      ...snapDiff.conflictDetails,
    ].slice(0, 8);

    const impactSummary =
      mode === 'REPLACE_MODULE'
        ? `Replaces alerts, surveillance zones, accuracy snapshots, and notification preferences with ${incomingRecords} backed-up record(s).`
        : mode === 'MERGE_SKIP_DUPLICATES'
          ? `Adds ${newRecords} new alert/surveillance record(s); preserves ${retainedExistingRecords} existing record(s).`
          : `Adds ${newRecords} new record(s) and updates ${conflictingRecords} conflicting alert/surveillance item(s).`;

    return {
      incomingRecords,
      existingRecords,
      newRecords,
      duplicateRecords,
      conflictingRecords,
      retainedExistingRecords,
      willReplaceOrUpdate,
      conflictDetails,
      impactSummary,
    };
  },
  restoreData: (incoming, current, mode, ctx) => {
    const nextAlerts: AlertRecord[] = mergeById(
      current.alerts,
      incoming.alerts,
      (a) => a.id,
      mode
    );
    const nextSetups = mergeById(
      current.monitoredSurveillanceSetups,
      incoming.monitoredSurveillanceSetups,
      (s) => s.id,
      mode
    ).slice(0, 20);
    const nextSnapshots = mergeById(
      current.immutableAlertSnapshots,
      incoming.immutableAlertSnapshots,
      (s) => s.id,
      mode
    ).slice(0, 200);

    const nextWindow =
      mode === 'MERGE_SKIP_DUPLICATES' ? current.accuracyWindow : incoming.accuracyWindow;
    const nextAutoSr =
      mode === 'MERGE_SKIP_DUPLICATES'
        ? current.autoSrMonitorEnabled
        : incoming.autoSrMonitorEnabled;
    const nextEntrySvc =
      mode === 'MERGE_SKIP_DUPLICATES'
        ? current.entryZoneServiceEnabled
        : incoming.entryZoneServiceEnabled;
    const nextAudioMuted =
      mode === 'MERGE_SKIP_DUPLICATES'
        ? current.notificationPreferences.audioMuted
        : incoming.notificationPreferences.audioMuted;

    writeJson(ctx.storage, ALERTS_STORAGE_KEY, nextAlerts);
    writeJson(ctx.storage, SURVEILLANCE_SETUPS_KEY, nextSetups);
    writeJson(ctx.storage, IMMUTABLE_ALERT_SNAPSHOTS_KEY, nextSnapshots);
    writeJson(ctx.storage, ACCURACY_WINDOW_KEY, nextWindow);
    if (ctx.storage) {
      ctx.storage.setItem(AUDIO_MUTE_STORAGE_KEY, String(nextAudioMuted));
      mergeGeneralPrefsStorage(ctx.storage, {
        autoSrMonitorEnabled: nextAutoSr,
        entryZoneServiceEnabled: nextEntrySvc,
      });
    }

    ctx.applyArgonPatch({
      alerts: nextAlerts,
      monitoredSurveillanceSetups: nextSetups,
      immutableAlertSnapshots: nextSnapshots,
      accuracyWindowHours: nextWindow.hours,
      accuracyWindowBars: nextWindow.bars,
      autoSrMonitorEnabled: nextAutoSr,
      entryZoneServiceEnabled: nextEntrySvc,
      audioMuted: nextAudioMuted,
    });
  },
};

// ============================================================================
// 4. RISK DESK MODULE DESCRIPTOR
// ============================================================================

const RISK_SETTINGS_STORAGE_KEY = 'sappler_cache_v1_local_workspace_riskSettings';
const BROKER_SPECS_KEY = 'sapphier_broker_specs_v1';

const riskDeskDescriptor: BackupModuleDescriptor<RiskDeskBackupData> = {
  id: 'risk_desk',
  label: 'Risk Desk',
  description:
    'Account balance, risk-per-trade %, leverage, max daily drawdown policy, broker contract/lot-size specifications, and ATR risk multipliers.',
  storageKeys: [RISK_SETTINGS_STORAGE_KEY, BROKER_SPECS_KEY, GENERAL_PREFERENCES_STORAGE_KEY],
  order: 4,
  exportData: (ctx) => ({
    riskSettings: { ...ctx.argonState.riskSettings },
    brokerSpecsBySymbol: { ...ctx.argonState.brokerSpecsBySymbol },
    atrPreferences: {
      atrPeriod: ctx.argonState.atrPeriod,
      atrDirection: ctx.argonState.atrDirection,
      selectedAtrMultiplier: ctx.argonState.selectedAtrMultiplier,
    },
  }),
  validateData: (raw) => {
    if (!isPlainObject(raw) || !isPlainObject(raw.riskSettings)) {
      return { valid: false, error: 'Risk Desk requires a valid riskSettings object.' };
    }
    const rs = raw.riskSettings as Record<string, unknown>;
    if (
      typeof rs.accountBalance !== 'number' ||
      !Number.isFinite(rs.accountBalance) ||
      rs.accountBalance <= 0
    ) {
      return { valid: false, error: 'Risk Desk accountBalance must be a positive number.' };
    }
    if (
      typeof rs.riskPercent !== 'number' ||
      !Number.isFinite(rs.riskPercent) ||
      rs.riskPercent <= 0
    ) {
      return { valid: false, error: 'Risk Desk riskPercent must be a positive number.' };
    }
    if (!isPlainObject(raw.brokerSpecsBySymbol)) {
      return { valid: false, error: 'Risk Desk requires a brokerSpecsBySymbol map.' };
    }
    const rawAtr = isPlainObject(raw.atrPreferences) ? raw.atrPreferences : {};
    const atrPeriod: 7 | 14 | 21 =
      rawAtr.atrPeriod === 7 || rawAtr.atrPeriod === 21 ? rawAtr.atrPeriod : 14;
    const atrDirection = rawAtr.atrDirection === 'SELL' ? 'SELL' : 'BUY';
    const selectedAtrMultiplier =
      typeof rawAtr.selectedAtrMultiplier === 'number' &&
      Number.isFinite(rawAtr.selectedAtrMultiplier) &&
      rawAtr.selectedAtrMultiplier > 0
        ? rawAtr.selectedAtrMultiplier
        : 1.5;

    const brokerSpecs: Record<string, BrokerSpecificationProfile> = {};
    for (const [sym, profile] of Object.entries(raw.brokerSpecsBySymbol)) {
      if (!isPlainObject(profile)) continue;
      const key = sym.trim().toUpperCase();
      if (!key) continue;
      const fallback = getDefaultBrokerSpec(
        key,
        SEEDED_INSTRUMENTS.find((i) => i.symbol === key)?.category ?? 'METALS'
      );
      brokerSpecs[key] = {
        ...fallback,
        ...(profile as Partial<BrokerSpecificationProfile>),
        symbol: key,
      };
    }

    return {
      valid: true,
      normalized: {
        riskSettings: sanitizeRiskSettings(raw.riskSettings, DEFAULT_RISK_SETTINGS),
        brokerSpecsBySymbol: brokerSpecs,
        atrPreferences: {
          atrPeriod,
          atrDirection,
          selectedAtrMultiplier,
        },
      },
    };
  },
  countRecords: (data) => 1 + Object.keys(data.brokerSpecsBySymbol).length,
  compareWithCurrent: (incoming, current, mode) => {
    const incomingSpecs = Object.keys(incoming.brokerSpecsBySymbol);
    const existingSpecs = Object.keys(current.brokerSpecsBySymbol);
    let newCount = 0;
    let duplicateCount = 0;
    let conflictCount = 0;
    const conflictDetails: string[] = [];

    if (
      canonicalJsonStringify(incoming.riskSettings) ===
      canonicalJsonStringify(current.riskSettings)
    ) {
      duplicateCount += 1;
    } else {
      conflictCount += 1;
      conflictDetails.push(
        `Risk policy: Balance $${current.riskSettings.accountBalance.toLocaleString()} → $${incoming.riskSettings.accountBalance.toLocaleString()}, Risk ${current.riskSettings.riskPercent}% → ${incoming.riskSettings.riskPercent}%`
      );
    }

    for (const sym of incomingSpecs) {
      const prev = current.brokerSpecsBySymbol[sym];
      const next = incoming.brokerSpecsBySymbol[sym];
      if (!prev) {
        newCount += 1;
      } else if (canonicalJsonStringify(prev) === canonicalJsonStringify(next)) {
        duplicateCount += 1;
      } else {
        conflictCount += 1;
        if (conflictDetails.length < 8) {
          conflictDetails.push(`Broker spec modified for ${sym}`);
        }
      }
    }

    const unmatched = existingSpecs.filter((sym) => !incoming.brokerSpecsBySymbol[sym]).length;
    const incomingRecords = 1 + incomingSpecs.length;
    const existingRecords = 1 + existingSpecs.length;
    const retainedExistingRecords =
      mode === 'REPLACE_MODULE'
        ? 0
        : mode === 'MERGE_SKIP_DUPLICATES'
          ? unmatched + duplicateCount + conflictCount
          : unmatched + duplicateCount;
    const willReplaceOrUpdate =
      mode === 'REPLACE_MODULE'
        ? incomingRecords
        : mode === 'MERGE_SKIP_DUPLICATES'
          ? newCount
          : newCount + conflictCount;

    const impactSummary =
      mode === 'REPLACE_MODULE'
        ? `Restores Risk Desk balance ($${incoming.riskSettings.accountBalance.toLocaleString()}), risk (${incoming.riskSettings.riskPercent}%), ATR multiplier (${incoming.atrPreferences.selectedAtrMultiplier}x), and ${incomingSpecs.length} broker spec(s).`
        : mode === 'MERGE_SKIP_DUPLICATES'
          ? `Adds ${newCount} new broker spec(s); keeps existing Risk Desk settings and conflicting specs unchanged.`
          : `Updates Risk Desk policy & ${conflictCount} conflicting item(s) and adds ${newCount} new broker spec(s).`;

    return {
      incomingRecords,
      existingRecords,
      newRecords: newCount,
      duplicateRecords: duplicateCount,
      conflictingRecords: conflictCount,
      retainedExistingRecords,
      willReplaceOrUpdate,
      conflictDetails,
      impactSummary,
    };
  },
  restoreData: (incoming, current, mode, ctx) => {
    const nextRiskSettings: RiskSettings =
      mode === 'MERGE_SKIP_DUPLICATES' ? current.riskSettings : incoming.riskSettings;

    let nextSpecs: Record<string, BrokerSpecificationProfile>;
    if (mode === 'REPLACE_MODULE') {
      nextSpecs = { ...incoming.brokerSpecsBySymbol };
    } else if (mode === 'MERGE_SKIP_DUPLICATES') {
      nextSpecs = { ...incoming.brokerSpecsBySymbol, ...current.brokerSpecsBySymbol };
    } else {
      nextSpecs = { ...current.brokerSpecsBySymbol, ...incoming.brokerSpecsBySymbol };
    }

    const nextAtr =
      mode === 'MERGE_SKIP_DUPLICATES' ? current.atrPreferences : incoming.atrPreferences;

    writeJson(ctx.storage, RISK_SETTINGS_STORAGE_KEY, nextRiskSettings);
    writeJson(ctx.storage, BROKER_SPECS_KEY, nextSpecs);
    mergeGeneralPrefsStorage(ctx.storage, {
      atrPeriod: nextAtr.atrPeriod,
      atrDirection: nextAtr.atrDirection,
      selectedAtrMultiplier: nextAtr.selectedAtrMultiplier,
    });

    ctx.applyArgonPatch({
      riskSettings: nextRiskSettings,
      brokerSpecsBySymbol: nextSpecs,
      atrPeriod: nextAtr.atrPeriod,
      atrDirection: nextAtr.atrDirection,
      selectedAtrMultiplier: nextAtr.selectedAtrMultiplier,
    });
  },
};

// ============================================================================
// 5. GENERAL APPLICATION SETTINGS MODULE DESCRIPTOR
// ============================================================================

const generalSettingsDescriptor: BackupModuleDescriptor<GeneralSettingsBackupData> = {
  id: 'general_settings',
  label: 'General Settings',
  description:
    'Selected symbol/timeframe, sidebar layout, intelligence mode, chart mode & EMA/overlay preferences, and custom manual S&R levels.',
  storageKeys: [GENERAL_PREFERENCES_STORAGE_KEY, MANUAL_SR_STORAGE_KEY],
  order: 5,
  exportData: (ctx) => ({
    selectedSymbol: ctx.argonState.selectedSymbol,
    selectedTimeframe: ctx.argonState.selectedTimeframe,
    sidebarCollapsed: ctx.argonState.sidebarCollapsed,
    intelligenceEngineMode: ctx.argonState.intelligenceEngineMode,
    chartPreferences: { ...ctx.argonState.chartPreferences },
    manualSRLevels: { ...ctx.argonState.manualSRLevels },
  }),
  validateData: (raw) => {
    if (!isPlainObject(raw)) {
      return { valid: false, error: 'General Settings payload must be an object.' };
    }
    if (typeof raw.selectedSymbol !== 'string' || raw.selectedSymbol.trim().length === 0) {
      return { valid: false, error: 'General Settings requires a valid selectedSymbol.' };
    }
    const tf =
      typeof raw.selectedTimeframe === 'string' && VALID_TIMEFRAME_SET.has(raw.selectedTimeframe)
        ? (raw.selectedTimeframe as TimeframeCode)
        : 'D1';
    const engineMode =
      raw.intelligenceEngineMode === 'INTELLIGENCE' ||
      raw.intelligenceEngineMode === 'LEGACY_ROLLBACK'
        ? raw.intelligenceEngineMode
        : 'SHADOW';
    const rawChart = isPlainObject(raw.chartPreferences) ? raw.chartPreferences : {};
    const emaFast =
      typeof rawChart.emaFastPeriod === 'number' && Number.isFinite(rawChart.emaFastPeriod)
        ? Math.max(2, Math.min(200, Math.round(rawChart.emaFastPeriod)))
        : 20;
    const emaSlow =
      typeof rawChart.emaSlowPeriod === 'number' && Number.isFinite(rawChart.emaSlowPeriod)
        ? Math.max(emaFast + 1, Math.min(400, Math.round(rawChart.emaSlowPeriod)))
        : 50;
    const chartPreferences: ChartPreferences = {
      chartMode: rawChart.chartMode === 'LINE' ? 'LINE' : 'CANDLES',
      showSR: typeof rawChart.showSR === 'boolean' ? rawChart.showSR : true,
      showEma: typeof rawChart.showEma === 'boolean' ? rawChart.showEma : true,
      showVol: typeof rawChart.showVol === 'boolean' ? rawChart.showVol : true,
      showStructure:
        typeof rawChart.showStructure === 'boolean' ? rawChart.showStructure : false,
      showLiquidity:
        typeof rawChart.showLiquidity === 'boolean' ? rawChart.showLiquidity : false,
      emaFastPeriod: emaFast,
      emaSlowPeriod: emaSlow,
    };

    const manualSRLevels: Record<string, ManualSRLevel[]> = {};
    if (isPlainObject(raw.manualSRLevels)) {
      for (const [sym, list] of Object.entries(raw.manualSRLevels)) {
        if (!Array.isArray(list)) continue;
        const symKey = sym.trim().toUpperCase();
        const validItems: ManualSRLevel[] = [];
        for (const item of list) {
          if (
            isPlainObject(item) &&
            typeof item.id === 'string' &&
            typeof item.price === 'number' &&
            Number.isFinite(item.price) &&
            item.price > 0
          ) {
            validItems.push({
              id: item.id,
              symbol: typeof item.symbol === 'string' ? item.symbol.toUpperCase() : symKey,
              price: item.price,
              type: item.type === 'RESISTANCE' ? 'RESISTANCE' : 'SUPPORT',
              label: typeof item.label === 'string' ? item.label : 'Manual Level',
              ...(typeof item.note === 'string' ? { note: item.note } : {}),
              createdAtUtc:
                typeof item.createdAtUtc === 'string'
                  ? item.createdAtUtc
                  : new Date().toISOString().slice(0, 19),
              updatedAtUtc:
                typeof item.updatedAtUtc === 'string'
                  ? item.updatedAtUtc
                  : new Date().toISOString().slice(0, 19),
            });
          }
        }
        if (validItems.length > 0) {
          manualSRLevels[symKey] = validItems;
        }
      }
    }

    return {
      valid: true,
      normalized: {
        selectedSymbol: raw.selectedSymbol.trim().toUpperCase(),
        selectedTimeframe: tf,
        sidebarCollapsed: Boolean(raw.sidebarCollapsed),
        intelligenceEngineMode: engineMode,
        chartPreferences,
        manualSRLevels,
      },
    };
  },
  countRecords: (data) => {
    const manualCount = Object.values(data.manualSRLevels).reduce(
      (sum, list) => sum + list.length,
      0
    );
    return 1 + manualCount;
  },
  compareWithCurrent: (incoming, current, mode) => {
    const flatIncoming: ManualSRLevel[] = Object.values(incoming.manualSRLevels).flat();
    const flatCurrent: ManualSRLevel[] = Object.values(current.manualSRLevels).flat();
    const srDiff = diffById(
      flatCurrent,
      flatIncoming,
      (l) => l.id,
      (l) => `${l.symbol} ${l.type} @ ${l.price}`,
      mode
    );

    const prefsMatch =
      incoming.selectedSymbol === current.selectedSymbol &&
      incoming.selectedTimeframe === current.selectedTimeframe &&
      incoming.sidebarCollapsed === current.sidebarCollapsed &&
      incoming.intelligenceEngineMode === current.intelligenceEngineMode &&
      canonicalJsonStringify(incoming.chartPreferences) ===
        canonicalJsonStringify(current.chartPreferences);

    const conflictDetails = [...srDiff.conflictDetails];
    if (!prefsMatch && conflictDetails.length < 8) {
      conflictDetails.unshift(
        `Display prefs: ${current.selectedSymbol} (${current.selectedTimeframe}) → ${incoming.selectedSymbol} (${incoming.selectedTimeframe}), EMA ${incoming.chartPreferences.emaFastPeriod}/${incoming.chartPreferences.emaSlowPeriod}`
      );
    }

    const incomingRecords = 1 + flatIncoming.length;
    const existingRecords = 1 + flatCurrent.length;
    const newRecords = srDiff.newCount;
    const duplicateRecords = srDiff.duplicateCount + (prefsMatch ? 1 : 0);
    const conflictingRecords = srDiff.conflictCount + (prefsMatch ? 0 : 1);
    const retainedExistingRecords =
      mode === 'REPLACE_MODULE'
        ? 0
        : mode === 'MERGE_SKIP_DUPLICATES'
          ? srDiff.retainedCount + 1
          : srDiff.retainedCount + (prefsMatch ? 1 : 0);
    const willReplaceOrUpdate =
      mode === 'REPLACE_MODULE'
        ? incomingRecords
        : mode === 'MERGE_SKIP_DUPLICATES'
          ? newRecords
          : newRecords + conflictingRecords;

    const impactSummary =
      mode === 'REPLACE_MODULE'
        ? `Restores display/chart/EMA settings (${incoming.selectedSymbol} ${incoming.selectedTimeframe}) and ${flatIncoming.length} custom S&R level(s).`
        : mode === 'MERGE_SKIP_DUPLICATES'
          ? `Adds ${newRecords} new custom S&R level(s); keeps existing display, chart & EMA preferences.`
          : `Updates general/chart/EMA preferences and merges ${flatIncoming.length} custom S&R level(s).`;

    return {
      incomingRecords,
      existingRecords,
      newRecords,
      duplicateRecords,
      conflictingRecords,
      retainedExistingRecords,
      willReplaceOrUpdate,
      conflictDetails: conflictDetails.slice(0, 8),
      impactSummary,
    };
  },
  restoreData: (incoming, current, mode, ctx) => {
    let nextManualLevels: Record<string, ManualSRLevel[]>;
    if (mode === 'REPLACE_MODULE') {
      nextManualLevels = { ...incoming.manualSRLevels };
    } else {
      const symbols = new Set([
        ...Object.keys(current.manualSRLevels),
        ...Object.keys(incoming.manualSRLevels),
      ]);
      nextManualLevels = {};
      for (const sym of symbols) {
        const merged = mergeById(
          current.manualSRLevels[sym] ?? [],
          incoming.manualSRLevels[sym] ?? [],
          (l) => l.id,
          mode
        );
        if (merged.length > 0) {
          nextManualLevels[sym] = merged.sort((a, b) => b.price - a.price);
        }
      }
    }

    const nextSettings =
      mode === 'MERGE_SKIP_DUPLICATES'
        ? {
            selectedSymbol: current.selectedSymbol,
            selectedTimeframe: current.selectedTimeframe,
            sidebarCollapsed: current.sidebarCollapsed,
            intelligenceEngineMode: current.intelligenceEngineMode,
            chartPreferences: current.chartPreferences,
          }
        : {
            selectedSymbol: incoming.selectedSymbol,
            selectedTimeframe: incoming.selectedTimeframe,
            sidebarCollapsed: incoming.sidebarCollapsed,
            intelligenceEngineMode: incoming.intelligenceEngineMode,
            chartPreferences: incoming.chartPreferences,
          };

    mergeGeneralPrefsStorage(ctx.storage, nextSettings);
    saveManualSRStorage(nextManualLevels, ctx.storage);

    ctx.applyArgonPatch({
      ...nextSettings,
      manualSRLevels: nextManualLevels,
    });
  },
};

// ============================================================================
// EXTENSIBLE CENTRAL BACKUP REGISTRY
// ============================================================================

export class BackupRegistry {
  private readonly descriptors = new Map<BackupModuleId, BackupModuleDescriptor<any>>();

  registerModule<T>(descriptor: BackupModuleDescriptor<T>): void {
    this.descriptors.set(descriptor.id, descriptor);
  }

  getModule(id: BackupModuleId): BackupModuleDescriptor | undefined {
    return this.descriptors.get(id);
  }

  getAllModules(): BackupModuleDescriptor[] {
    return Array.from(this.descriptors.values()).sort((a, b) => a.order - b.order);
  }

  getAllStorageKeys(): string[] {
    const keys = new Set<string>();
    for (const mod of this.descriptors.values()) {
      for (const key of mod.storageKeys) {
        keys.add(key);
      }
    }
    return Array.from(keys);
  }
}

export const sapplerBackupRegistry = new BackupRegistry();
sapplerBackupRegistry.registerModule(strategyLabDescriptor);
sapplerBackupRegistry.registerModule(paperDeskDescriptor);
sapplerBackupRegistry.registerModule(alertsSurveillanceDescriptor);
sapplerBackupRegistry.registerModule(riskDeskDescriptor);
sapplerBackupRegistry.registerModule(generalSettingsDescriptor);

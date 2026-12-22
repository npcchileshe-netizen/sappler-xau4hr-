import {
  DEFAULT_ECN_COST_PROFILE,
  EXPERIMENT_001_STRATEGY_ID,
  createControlledOptimizationSuite,
  createExperiment001OptDLiquiditySweepVariant,
  createExperiment001StrictVariant,
  createInitialPaperTradingState,
} from './presets';
import {
  createDefaultV0Deployment,
  createExperiment001ResearchControlVariant,
  createExperiment002RegimeSelectiveVariant,
  normalizeDeploymentState,
} from './strategyManager';
import { resolveEffectivePromotionStatus } from './validationEngine';
import type {
  ActiveStrategyDeploymentRecord,
  ActiveStrategyHistoryEntry,
  ArchivedBacktestSnapshot,
  ExecutionCostProfile,
  JournalEntry,
  JournalScreenshot,
  PaperTradingState,
  StrategyLabBackupEnvelope,
  StrategyVersion,
} from './types';

export const STRATEGY_LAB_STORAGE_KEY = 'xau4hr_strategy_lab_v1';
export const MAX_ARCHIVED_BACKTEST_SNAPSHOTS = 40;

export interface PersistedStrategyLabState {
  strategies: StrategyVersion[];
  paperState: PaperTradingState;
  journalEntries: JournalEntry[];
  defaultCostProfile: ExecutionCostProfile;
  backtestArchive: ArchivedBacktestSnapshot[];
  activeDeployment?: ActiveStrategyDeploymentRecord | null;
  deploymentHistory?: ActiveStrategyHistoryEntry[];
}

export function buildDefaultStrategyLabState(): PersistedStrategyLabState {
  const [baseline, optA, optB, optC] = createControlledOptimizationSuite();
  const optD = createExperiment001OptDLiquiditySweepVariant();
  const exp001Ctrl = createExperiment001ResearchControlVariant();
  const exp002Regime = createExperiment002RegimeSelectiveVariant();
  const strategies = [
    baseline,
    exp001Ctrl,
    createExperiment001StrictVariant(),
    optA,
    optB,
    optC,
    optD,
    exp002Regime,
  ];
  return {
    strategies,
    paperState: createInitialPaperTradingState(DEFAULT_ECN_COST_PROFILE),
    journalEntries: [],
    defaultCostProfile: { ...DEFAULT_ECN_COST_PROFILE },
    backtestArchive: [],
    activeDeployment: createDefaultV0Deployment(strategies),
    deploymentHistory: [],
  };
}

export function ensureExperimentalOptimizationVariants(
  existing: ReadonlyArray<StrategyVersion>
): StrategyVersion[] {
  const out = [...existing].map((st) =>
    st.id === EXPERIMENT_001_STRATEGY_ID && st.name.startsWith('Experiment 001')
      ? { ...st, name: 'V0 – Baseline Control (H4 Trend + H1 Sweep + M15 BOS)' }
      : st
  );
  const existingIds = new Set(out.map((s) => s.id));
  const [baseline, optA, optB, optC] = createControlledOptimizationSuite();
  const optD = createExperiment001OptDLiquiditySweepVariant();
  const exp001Ctrl = createExperiment001ResearchControlVariant();
  const exp002Regime = createExperiment002RegimeSelectiveVariant();
  // Preserve original V0 baseline unchanged if present; only restore if completely absent
  if (!existingIds.has(baseline.id)) {
    out.unshift(baseline);
    existingIds.add(baseline.id);
  }
  for (const variant of [exp001Ctrl, optA, optB, optC, optD, exp002Regime]) {
    if (!existingIds.has(variant.id)) {
      out.push(variant);
      existingIds.add(variant.id);
    }
  }
  return out;
}

export function loadStrategyLabStorage(): PersistedStrategyLabState {
  const defaults = buildDefaultStrategyLabState();
  try {
    if (typeof localStorage === 'undefined') return defaults;
    const raw = localStorage.getItem(STRATEGY_LAB_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedStrategyLabState>;
    const rawStrategies =
      Array.isArray(parsed.strategies) && parsed.strategies.length > 0
        ? parsed.strategies
        : defaults.strategies;
    const defaultCostProfile: ExecutionCostProfile = {
      ...DEFAULT_ECN_COST_PROFILE,
      ...(parsed.defaultCostProfile ?? {}),
      intrabarTieBreak: 'STOP_LOSS_FIRST',
    };
    const paperState: PaperTradingState = parsed.paperState
      ? {
          ...createInitialPaperTradingState(defaultCostProfile),
          ...parsed.paperState,
          costProfile: {
            ...defaultCostProfile,
            ...(parsed.paperState.costProfile ?? {}),
            intrabarTieBreak: 'STOP_LOSS_FIRST',
          },
        }
      : createInitialPaperTradingState(defaultCostProfile);

    const strategies = ensureExperimentalOptimizationVariants(rawStrategies).map((st) => ({
      ...st,
      promotionStatus: resolveEffectivePromotionStatus(st, paperState.enabledStrategyIds),
    }));
    const journalEntries = Array.isArray(parsed.journalEntries) ? parsed.journalEntries : [];
    const backtestArchive = Array.isArray(parsed.backtestArchive)
      ? parsed.backtestArchive.slice(0, MAX_ARCHIVED_BACKTEST_SNAPSHOTS)
      : [];
    const { activeDeployment, deploymentHistory } = normalizeDeploymentState({
      strategies,
      activeDeployment: parsed.activeDeployment ?? null,
      deploymentHistory: parsed.deploymentHistory ?? null,
    });

    return {
      strategies,
      paperState,
      journalEntries,
      defaultCostProfile,
      backtestArchive,
      activeDeployment,
      deploymentHistory,
    };
  } catch {
    return defaults;
  }
}

export function saveStrategyLabStorage(state: PersistedStrategyLabState): {
  ok: boolean;
  bytesUsed: number;
  error?: string;
} {
  try {
    const trimmed: PersistedStrategyLabState = {
      ...state,
      backtestArchive: state.backtestArchive.slice(0, MAX_ARCHIVED_BACKTEST_SNAPSHOTS),
    };
    const serialized = JSON.stringify(trimmed);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STRATEGY_LAB_STORAGE_KEY, serialized);
    }
    return { ok: true, bytesUsed: serialized.length };
  } catch (err) {
    return {
      ok: false,
      bytesUsed: 0,
      error:
        err instanceof Error
          ? `Local storage quota limit reached: ${err.message}. Export a JSON backup and remove older screenshots.`
          : 'Failed to save Strategy Lab workspace to browser local storage.',
    };
  }
}

export function estimateStrategyLabStorageKb(state: PersistedStrategyLabState): number {
  try {
    return Number((JSON.stringify(state).length / 1024).toFixed(1));
  } catch {
    return 0;
  }
}

export function buildStrategyLabBackupJson(state: PersistedStrategyLabState): string {
  const { activeDeployment, deploymentHistory } = normalizeDeploymentState({
    strategies: state.strategies,
    activeDeployment: state.activeDeployment ?? null,
    deploymentHistory: state.deploymentHistory ?? null,
  });
  const envelope: StrategyLabBackupEnvelope = {
    schemaVersion: 3,
    exportedAtUtc: new Date().toISOString(),
    app: 'XAU4HR_STRATEGY_LAB',
    strategies: state.strategies,
    paperState: state.paperState,
    journalEntries: state.journalEntries,
    defaultCostProfile: state.defaultCostProfile,
    backtestArchive: state.backtestArchive.slice(0, MAX_ARCHIVED_BACKTEST_SNAPSHOTS),
    activeDeployment,
    deploymentHistory,
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseStrategyLabBackupJson(rawJson: string): {
  ok: boolean;
  data?: PersistedStrategyLabState;
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawJson) as Partial<StrategyLabBackupEnvelope>;
    if (
      !parsed ||
      parsed.app !== 'XAU4HR_STRATEGY_LAB' ||
      (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2 && parsed.schemaVersion !== 3)
    ) {
      return {
        ok: false,
        error:
          'Unrecognized backup file format. Expected a valid XAU4HR Strategy Lab JSON export (schemaVersion 1, 2, or 3).',
      };
    }
    if (!Array.isArray(parsed.strategies) || parsed.strategies.length === 0) {
      return {
        ok: false,
        error: 'Backup contains no strategy definitions.',
      };
    }

    const defaultCostProfile: ExecutionCostProfile = {
      ...DEFAULT_ECN_COST_PROFILE,
      ...(parsed.defaultCostProfile ?? {}),
      intrabarTieBreak: 'STOP_LOSS_FIRST',
    };

    const strategies = ensureExperimentalOptimizationVariants(
      parsed.strategies as StrategyVersion[]
    );
    const { activeDeployment, deploymentHistory } = normalizeDeploymentState({
      strategies,
      activeDeployment: parsed.activeDeployment ?? null,
      deploymentHistory: parsed.deploymentHistory ?? null,
    });

    return {
      ok: true,
      data: {
        strategies,
        paperState: parsed.paperState
          ? {
              ...createInitialPaperTradingState(defaultCostProfile),
              ...parsed.paperState,
            }
          : createInitialPaperTradingState(defaultCostProfile),
        journalEntries: Array.isArray(parsed.journalEntries)
          ? (parsed.journalEntries as JournalEntry[])
          : [],
        defaultCostProfile,
        backtestArchive: Array.isArray(parsed.backtestArchive)
          ? (parsed.backtestArchive as ArchivedBacktestSnapshot[]).slice(
              0,
              MAX_ARCHIVED_BACKTEST_SNAPSHOTS
            )
          : [],
        activeDeployment,
        deploymentHistory,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid JSON backup: ${err.message}` : 'Invalid JSON backup.',
    };
  }
}

/**
 * Compresses an uploaded or pasted image file to a lightweight JPEG data URL
 * (max 960px wide, quality 0.72) so journal screenshots stay safely within browser localStorage limits.
 */
export async function compressImageToJournalScreenshot(
  file: File
): Promise<JournalScreenshot> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const compressedUrl = await new Promise<string>((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const maxWidth = 960;
      const scale = img.width > maxWidth ? maxWidth / img.width : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      try {
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });

  return {
    id: `shot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: file.name || 'chart_snapshot.jpg',
    dataUrl: compressedUrl,
    addedAtUtc: new Date().toISOString(),
    sizeKb: Number((compressedUrl.length / 1024).toFixed(1)),
  };
}

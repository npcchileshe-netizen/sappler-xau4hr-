import { useArgonStore } from '../../store/useArgonStore';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import { setAudioMuted } from '../../services/notifications';
import { getBrowserStorage } from './backupService';
import { DEFAULT_CHART_PREFERENCES } from './registry';
import type {
  BackupModuleId,
  BackupRuntimeContext,
  StorageLike,
  StrategyLabBackupData,
} from './types';

function nowUtcHms(): string {
  return new Date().toISOString().slice(11, 19);
}

export function createLiveBackupRuntimeContext(
  storage: StorageLike | null = getBrowserStorage()
): BackupRuntimeContext {
  const argon = useArgonStore.getState();
  const lab = useStrategyLabStore.getState();

  return {
    storage,
    argonState: {
      selectedSymbol: argon.selectedSymbol,
      selectedTimeframe: argon.selectedTimeframe,
      sidebarCollapsed: argon.sidebarCollapsed,
      atrPeriod: argon.atrPeriod,
      atrDirection: argon.atrDirection,
      selectedAtrMultiplier: argon.selectedAtrMultiplier,
      intelligenceEngineMode: argon.intelligenceEngineMode,
      chartPreferences: argon.chartPreferences ?? DEFAULT_CHART_PREFERENCES,
      manualSRLevels: argon.manualSRLevels,
      trades: argon.trades,
      alerts: argon.alerts,
      riskSettings: argon.riskSettings,
      brokerSpecsBySymbol: argon.brokerSpecsBySymbol,
      monitoredSurveillanceSetups: argon.monitoredSurveillanceSetups,
      immutableAlertSnapshots: argon.immutableAlertSnapshots,
      accuracyWindowHours: argon.accuracyWindowHours,
      accuracyWindowBars: argon.accuracyWindowBars,
      autoSrMonitorEnabled: argon.autoSrMonitorEnabled,
      entryZoneServiceEnabled: argon.entryZoneServiceEnabled,
      audioMuted: argon.notificationDiagnostics.audioMuted,
    },
    strategyLabState: {
      strategies: lab.strategies,
      selectedStrategyId: lab.selectedStrategyId,
      paperState: lab.paperState,
      journalEntries: lab.journalEntries,
      defaultCostProfile: lab.defaultCostProfile,
      backtestArchive: lab.backtestArchive,
      waitHorizonBars: lab.waitHorizonBars,
      backtestDateRange: lab.backtestDateRange,
    },
    applyArgonPatch: (patch) => {
      const nextPatch: Record<string, unknown> = { ...patch };
      if ('audioMuted' in nextPatch) {
        const nextDiag = setAudioMuted(Boolean(nextPatch.audioMuted));
        delete nextPatch.audioMuted;
        nextPatch.notificationDiagnostics = nextDiag;
      }
      if ('trades' in nextPatch || 'alerts' in nextPatch || 'riskSettings' in nextPatch) {
        nextPatch.localLastSavedUtc = nowUtcHms();
      }
      useArgonStore.setState(nextPatch as never);
    },
    applyStrategyLabPatch: (patch: Partial<StrategyLabBackupData>) => {
      useStrategyLabStore.setState((prev) => ({
        ...prev,
        ...patch,
      }));
    },
  };
}

export function syncRuntimeAfterRestore(restoredModules: BackupModuleId[]): void {
  const argon = useArgonStore.getState();

  if (restoredModules.includes('general_settings')) {
    void argon.fetchMarketSeries(argon.selectedSymbol, argon.selectedTimeframe, false);
  }
  if (
    restoredModules.includes('general_settings') ||
    restoredModules.includes('risk_desk') ||
    restoredModules.includes('alerts_surveillance')
  ) {
    argon.recomputeAnalysis();
  }
}

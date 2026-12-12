import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  Download,
  FileCheck2,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { useArgonStore } from '../store/useArgonStore';
import { useStrategyLabStore } from '../store/useStrategyLabStore';
import {
  createFullBackup,
  deriveBackupStatus,
  executeRestore,
  getBackupStatusLabel,
  getBrowserStorage,
  getLiveBackupInventory,
  inspectBackupComparison,
  loadBackupCentreMeta,
  recordBackupInHistory,
  recoverFromSafetyBackup,
  saveBackupCentreMeta,
  validateBackupJson,
} from '../engine/backup/backupService';
import { sapplerBackupRegistry } from '../engine/backup/registry';
import {
  createLiveBackupRuntimeContext,
  syncRuntimeAfterRestore,
} from '../engine/backup/runtimeBridge';
import {
  SAPPLER_APP_VERSION,
  SAPPLER_BACKUP_APP_ID,
  SAPPLER_BACKUP_FORMAT_VERSION,
  type BackupModuleId,
  type ConflictResolutionMode,
  type RestoreExecutionResult,
  type SapplerBackupFile,
} from '../engine/backup/types';
import { ModuleConclusionBar } from '../components/conclusions/ModuleConclusionBar';
import { buildBackupRecoveryConclusion } from '../engine/conclusions/deskConclusions';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function triggerJsonDownload(filename: string, jsonContent: string): void {
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ALL_MODULE_DESCRIPTORS = sapplerBackupRegistry.getAllModules();

export function BackupRecoveryScreen() {
  const pushToast = useArgonStore((s) => s.pushToast);

  // Subscribe to relevant reactive store slices so live record counts stay accurate
  const trades = useArgonStore((s) => s.trades);
  const alerts = useArgonStore((s) => s.alerts);
  const riskSettings = useArgonStore((s) => s.riskSettings);
  const brokerSpecsBySymbol = useArgonStore((s) => s.brokerSpecsBySymbol);
  const monitoredSurveillanceSetups = useArgonStore((s) => s.monitoredSurveillanceSetups);
  const immutableAlertSnapshots = useArgonStore((s) => s.immutableAlertSnapshots);
  const manualSRLevels = useArgonStore((s) => s.manualSRLevels);
  const chartPreferences = useArgonStore((s) => s.chartPreferences);
  const selectedSymbol = useArgonStore((s) => s.selectedSymbol);
  const selectedTimeframe = useArgonStore((s) => s.selectedTimeframe);
  const intelligenceEngineMode = useArgonStore((s) => s.intelligenceEngineMode);

  const strategies = useStrategyLabStore((s) => s.strategies);
  const journalEntries = useStrategyLabStore((s) => s.journalEntries);
  const backtestArchive = useStrategyLabStore((s) => s.backtestArchive);
  const labPaperState = useStrategyLabStore((s) => s.paperState);

  const [metaVersion, setMetaVersion] = useState(0);
  const [inProgress, setInProgress] = useState(false);
  const [justCompleted, setJustCompleted] = useState(false);
  const [justRestored, setJustRestored] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'success' | 'error' | 'info' | 'warning';
    title: string;
    detail: string;
  } | null>(null);

  const [latestPreparedBackup, setLatestPreparedBackup] = useState<{
    backup: SapplerBackupFile;
    json: string;
    filename: string;
    byteSize: number;
    totalRecords: number;
  } | null>(null);

  // Import & Restoration state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importedFilename, setImportedFilename] = useState<string | null>(null);
  const [rawImportText, setRawImportText] = useState<string>('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [validationResult, setValidationResult] = useState<ReturnType<
    typeof validateBackupJson
  > | null>(null);

  const [restoreScope, setRestoreScope] = useState<'FULL' | 'SELECTIVE'>('FULL');
  const [selectedModules, setSelectedModules] = useState<BackupModuleId[]>(
    ALL_MODULE_DESCRIPTORS.map((m) => m.id)
  );
  const [conflictMode, setConflictMode] = useState<ConflictResolutionMode>('REPLACE_MODULE');
  const [restoreConfirmed, setRestoreConfirmed] = useState(false);
  const [safetyRecoverConfirmed, setSafetyRecoverConfirmed] = useState(false);
  const [lastRestoreResult, setLastRestoreResult] = useState<RestoreExecutionResult | null>(null);

  const meta = useMemo(() => {
    void metaVersion;
    return loadBackupCentreMeta(getBrowserStorage());
  }, [metaVersion]);

  const inventory = useMemo(() => {
    void metaVersion;
    void trades;
    void alerts;
    void riskSettings;
    void brokerSpecsBySymbol;
    void monitoredSurveillanceSetups;
    void immutableAlertSnapshots;
    void manualSRLevels;
    void chartPreferences;
    void selectedSymbol;
    void selectedTimeframe;
    void intelligenceEngineMode;
    void strategies;
    void journalEntries;
    void backtestArchive;
    void labPaperState;

    const ctx = createLiveBackupRuntimeContext();
    return getLiveBackupInventory(ctx, meta);
  }, [
    meta,
    metaVersion,
    trades,
    alerts,
    riskSettings,
    brokerSpecsBySymbol,
    monitoredSurveillanceSetups,
    immutableAlertSnapshots,
    manualSRLevels,
    chartPreferences,
    selectedSymbol,
    selectedTimeframe,
    intelligenceEngineMode,
    strategies,
    journalEntries,
    backtestArchive,
    labPaperState,
  ]);

  const activeStatus = deriveBackupStatus({
    inProgress,
    validationFailed: Boolean(validationResult && !validationResult.valid),
    justCompleted,
    justRestored,
    hasBackup: inventory.hasBackup,
  });

  const statusBadgeStyle = (() => {
    switch (activeStatus) {
      case 'BACKUP_IN_PROGRESS':
        return 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/40';
      case 'BACKUP_VALIDATION_FAILED':
        return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40';
      case 'RESTORATION_COMPLETED':
      case 'BACKUP_COMPLETED':
      case 'BACKUP_AVAILABLE':
        return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40';
      case 'BACKUP_REQUIRED':
      default:
        return 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/40';
    }
  })();

  const effectiveRestoreModules = useMemo<BackupModuleId[]>(() => {
    if (!validationResult?.valid || !validationResult.backup) return [];
    const available = validationResult.backup.includedModules;
    if (restoreScope === 'FULL') return available;
    return available.filter((id) => selectedModules.includes(id));
  }, [validationResult, restoreScope, selectedModules]);

  const comparisonSummary = useMemo(() => {
    if (!validationResult?.valid || !validationResult.backup || effectiveRestoreModules.length === 0) {
      return null;
    }
    const ctx = createLiveBackupRuntimeContext();
    return inspectBackupComparison(
      validationResult.backup,
      ctx,
      effectiveRestoreModules,
      conflictMode
    );
  }, [validationResult, effectiveRestoreModules, conflictMode, metaVersion]);

  const handleCreateFullBackup = (): ReturnType<typeof createFullBackup> | null => {
    setInProgress(true);
    setJustRestored(false);
    try {
      const ctx = createLiveBackupRuntimeContext();
      const created = createFullBackup(ctx);
      setLatestPreparedBackup(created);

      const nextMeta = recordBackupInHistory(meta, {
        ...created,
        kind: 'MANUAL_BACKUP',
      });
      const persistRes = saveBackupCentreMeta(nextMeta, ctx.storage);
      setMetaVersion((v) => v + 1);
      setJustCompleted(true);

      const detailMsg = persistRes.warning
        ? `Created ${created.filename} (${created.totalRecords} records, ${formatBytes(created.byteSize)}). ${persistRes.warning}`
        : `Created ${created.filename} (${created.totalRecords} records, ${formatBytes(created.byteSize)}).`;

      setStatusMessage({
        tone: persistRes.warning ? 'warning' : 'success',
        title: 'Backup completed',
        detail: detailMsg,
      });
      pushToast({
        title: 'Backup Created',
        message: `${created.filename} (${created.totalRecords} records) is ready to download.`,
        variant: 'success',
      });
      return created;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Failed to generate backup.';
      setStatusMessage({
        tone: 'error',
        title: 'Backup failed',
        detail: reason,
      });
      pushToast({ title: 'Backup Failed', message: reason, variant: 'error' });
      return null;
    } finally {
      setInProgress(false);
    }
  };

  const handleDownloadBackup = () => {
    const target = latestPreparedBackup ?? handleCreateFullBackup();
    if (!target) return;
    triggerJsonDownload(target.filename, target.json);
    pushToast({
      title: 'Backup Downloaded',
      message: `Saved ${target.filename} to your device downloads.`,
      variant: 'success',
    });
  };

  const runValidation = (rawText: string, sourceLabel: string | null) => {
    setJustCompleted(false);
    setJustRestored(false);
    setRestoreConfirmed(false);
    setLastRestoreResult(null);

    const res = validateBackupJson(rawText);
    setValidationResult(res);

    if (res.valid && res.backup) {
      setSelectedModules([...res.backup.includedModules]);
      setStatusMessage({
        tone: res.warnings.length > 0 ? 'warning' : 'info',
        title: 'Backup Validated — Review Diff Before Restoring',
        detail: `${sourceLabel ?? 'Imported JSON'} verified (${res.totalRecords} records, SHA-256 checksum matched${
          res.migratedFromVersion ? `, migrated from v${res.migratedFromVersion}` : ''
        }).`,
      });
    } else {
      setStatusMessage({
        tone: 'error',
        title: 'Backup validation failed',
        detail: res.error ?? 'Backup file failed integrity or schema validation.',
      });
      pushToast({
        title: 'Validation Failed',
        message: res.error ?? 'Backup file rejected.',
        variant: 'error',
      });
    }
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setImportedFilename(file.name);
    try {
      const text = await file.text();
      setRawImportText(text);
      runValidation(text, file.name);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not read selected file.';
      setStatusMessage({ tone: 'error', title: 'File read failed', detail: msg });
    }
  };

  const handleToggleModuleSelection = (moduleId: BackupModuleId) => {
    setRestoreConfirmed(false);
    setSelectedModules((prev) =>
      prev.includes(moduleId) ? prev.filter((id) => id !== moduleId) : [...prev, moduleId]
    );
  };

  const handleExecuteRestore = (forceScope?: 'FULL' | 'SELECTIVE') => {
    if (!validationResult?.valid || !validationResult.backup) {
      setStatusMessage({
        tone: 'error',
        title: 'Restoration Blocked',
        detail: 'Validate a valid backup file before executing restoration.',
      });
      return;
    }

    const activeScope = forceScope ?? restoreScope;
    const targets =
      activeScope === 'FULL'
        ? validationResult.backup.includedModules
        : validationResult.backup.includedModules.filter((id) => selectedModules.includes(id));

    if (targets.length === 0) {
      setStatusMessage({
        tone: 'warning',
        title: 'No Modules Selected',
        detail: 'Select at least one module to restore.',
      });
      return;
    }

    if (!restoreConfirmed) {
      setStatusMessage({
        tone: 'warning',
        title: 'Confirmation Required',
        detail:
          'Check the explicit confirmation box below the diff comparison before modifying local workspace data.',
      });
      return;
    }

    setInProgress(true);
    try {
      const ctx = createLiveBackupRuntimeContext();
      const result = executeRestore(validationResult.backup, ctx, targets, conflictMode);
      setLastRestoreResult(result);
      setMetaVersion((v) => v + 1);

      if (result.ok) {
        syncRuntimeAfterRestore(result.restoredModules);
        setJustCompleted(false);
        setJustRestored(true);
        setRestoreConfirmed(false);
        setStatusMessage({
          tone: 'success',
          title: 'Restoration completed',
          detail: `Restored ${result.restoredModules.length} module(s) cleanly (${conflictMode.replace(/_/g, ' ')}). Pre-restore safety backup saved as ${result.safetyBackupFilename ?? 'local snapshot'}.`,
        });
        pushToast({
          title: 'Restoration Completed',
          message: `Restored ${result.restoredModules.length} module(s) with pre-restore safety backup.`,
          variant: 'success',
        });
      } else {
        setJustRestored(false);
        setStatusMessage({
          tone: 'error',
          title: result.rolledBack ? 'Restoration Failed — Rolled Back' : 'Restoration Failed',
          detail: result.error ?? 'Could not complete restoration.',
        });
        pushToast({
          title: 'Restoration Failed',
          message: result.error ?? 'Restoration failed.',
          variant: 'error',
        });
      }
    } finally {
      setInProgress(false);
    }
  };

  const handleDownloadSafetyBackup = () => {
    if (!meta.safetyBackupJson || !meta.lastSafetyBackupFilename) {
      pushToast({
        title: 'No Safety Backup',
        message: 'A safety backup is automatically created whenever you execute a restoration.',
        variant: 'info',
      });
      return;
    }
    triggerJsonDownload(meta.lastSafetyBackupFilename, meta.safetyBackupJson);
    pushToast({
      title: 'Safety Backup Downloaded',
      message: `Downloaded ${meta.lastSafetyBackupFilename}.`,
      variant: 'success',
    });
  };

  const handleRecoverFromSafetyBackup = () => {
    if (!safetyRecoverConfirmed) {
      setStatusMessage({
        tone: 'warning',
        title: 'Safety Recovery Confirmation Required',
        detail: 'Check the Safety Backup recovery confirmation box before reverting local data.',
      });
      return;
    }

    setInProgress(true);
    try {
      const ctx = createLiveBackupRuntimeContext();
      const res = recoverFromSafetyBackup(ctx);
      setLastRestoreResult(res);
      setMetaVersion((v) => v + 1);

      if (res.ok) {
        syncRuntimeAfterRestore(res.restoredModules);
        setJustRestored(true);
        setSafetyRecoverConfirmed(false);
        setStatusMessage({
          tone: 'success',
          title: 'Recovered From Safety Backup',
          detail: `Reverted workspace to ${res.safetyBackupFilename ?? 'pre-restore snapshot'} across ${res.restoredModules.length} module(s).`,
        });
        pushToast({
          title: 'Safety Recovery Complete',
          message: `Workspace reverted to ${res.safetyBackupFilename ?? 'safety snapshot'}.`,
          variant: 'success',
        });
      } else {
        setStatusMessage({
          tone: 'error',
          title: 'Safety Recovery Failed',
          detail: res.error ?? 'Could not recover from stored safety backup.',
        });
      }
    } finally {
      setInProgress(false);
    }
  };

  const backupConclusion = useMemo(
    () =>
      buildBackupRecoveryConclusion({
        totalRecords: inventory.totalRecords,
        lastBackupUtc: meta.lastBackupAtUtc ? formatUtcTimestamp(meta.lastBackupAtUtc) : null,
        lastRestoreUtc: meta.lastRestorationAtUtc ? formatUtcTimestamp(meta.lastRestorationAtUtc) : null,
        hasSafetyBackup: Boolean(meta.lastSafetyBackupFilename),
        needsBackupWarning: !inventory.hasRecentBackup,
      }),
    [inventory.totalRecords, inventory.hasRecentBackup, meta.lastBackupAtUtc, meta.lastRestorationAtUtc, meta.lastSafetyBackupFilename]
  );

  return (
    <div className="space-y-5 max-w-[1600px] mx-auto pb-8">
      {/* 1. HEADER & STATUS OVERVIEW */}
      <section className="rounded-2xl bg-[#111827] border border-[#283548] p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#5E72E4]/15 border border-[#5E72E4]/40 flex items-center justify-center text-[#11CDEF]">
                <Archive className="w-4 h-4" />
              </div>
              <h1 className="text-base sm:text-lg font-extrabold tracking-wide text-[#F8FAFC] uppercase">
                BACKUP &amp; RECOVERY
              </h1>
              <span
                data-testid="backup-status-badge"
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${statusBadgeStyle}`}
              >
                {getBackupStatusLabel(activeStatus)}
              </span>
            </div>
            <p className="text-xs text-[#94A3B8] leading-relaxed">
              Protect all SAPPLER XAU4HR personal browser data (Strategy Lab, Paper Desk, Alerts &amp; Surveillance,
              Risk Desk, and General Preferences) stored in <code className="text-[#CBD5E1]">localStorage</code>. All
              exports, SHA-256 verification, and restorations run locally in your browser without transmitting data
              or exporting API credentials.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => handleCreateFullBackup()}
              disabled={inProgress}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#5E72E4] hover:bg-[#4F63D6] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Database className="w-4 h-4" />
              <span>Create Full Backup</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadBackup}
              disabled={inProgress}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] border border-[#11CDEF]/45 text-[#11CDEF] text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download Backup</span>
            </button>
          </div>
        </div>

        {/* Status Metrics Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 mt-4 pt-4 border-t border-[#1E293B]">
          <div className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Last Successful Backup
            </div>
            <div className="text-xs font-bold font-mono text-[#F8FAFC] mt-1 tabular-nums">
              {formatUtcTimestamp(meta.lastBackupAtUtc)}
            </div>
          </div>

          <div className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Last Restoration
            </div>
            <div className="text-xs font-bold font-mono text-[#F8FAFC] mt-1 tabular-nums">
              {formatUtcTimestamp(meta.lastRestorationAtUtc)}
            </div>
          </div>

          <div className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Records Available
            </div>
            <div className="text-sm font-extrabold font-mono text-[#11CDEF] mt-1 tabular-nums">
              {inventory.totalRecords}
            </div>
          </div>

          <div className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Estimated / Last File Size
            </div>
            <div className="text-sm font-extrabold font-mono text-[#F8FAFC] mt-1 tabular-nums">
              {formatBytes(meta.lastBackupSizeBytes ?? inventory.estimatedSizeBytes)}
            </div>
          </div>

          <div className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Format &amp; Version
            </div>
            <div className="text-xs font-bold font-mono text-[#CBD5E1] mt-1">
              {SAPPLER_BACKUP_APP_ID} v{SAPPLER_BACKUP_FORMAT_VERSION}
            </div>
            <div className="text-[10px] text-[#64748B] font-mono">App v{SAPPLER_APP_VERSION}</div>
          </div>

          <div className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Recent Backup Check
            </div>
            <div
              className={`text-xs font-bold mt-1 flex items-center gap-1.5 ${
                inventory.hasRecentBackup
                  ? 'text-[#00E676]'
                  : inventory.hasBackup
                    ? 'text-[#FFD700]'
                    : 'text-[#FF3366]'
              }`}
            >
              {inventory.hasRecentBackup ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Recent (&lt;24h)</span>
                </>
              ) : inventory.hasBackup ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Backup Over 24h Old</span>
                </>
              ) : (
                <>
                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>No Backup Exists</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Security Guarantee Banner */}
        <div className="mt-3 rounded-xl bg-[#090D1A] border border-[#1E293B] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 text-[#00E676] font-semibold">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>
              Credential Exclusion Enforced: API keys, <code className="text-[#CBD5E1]">.env</code> variables, auth
              tokens, and volatile market caches are never exported.
            </span>
          </div>
          {latestPreparedBackup && (
            <span className="font-mono text-[#11CDEF] text-[10px]">
              Prepared: {latestPreparedBackup.filename} ({formatBytes(latestPreparedBackup.byteSize)})
            </span>
          )}
        </div>

        {/* Workspace Protection Conclusion (4-part structured output) */}
        <div className="mt-4">
          <ModuleConclusionBar conclusion={backupConclusion} compact />
        </div>

        {/* Live Action Status Feedback */}
        {statusMessage && (
          <div
            role="status"
            className={`mt-3 rounded-xl border px-4 py-3 flex items-start gap-2.5 text-xs ${
              statusMessage.tone === 'success'
                ? 'bg-[#00E676]/10 border-[#00E676]/35 text-[#DCFCE7]'
                : statusMessage.tone === 'error'
                  ? 'bg-[#FF3366]/10 border-[#FF3366]/35 text-[#FFE4E6]'
                  : statusMessage.tone === 'warning'
                    ? 'bg-[#FFD700]/10 border-[#FFD700]/35 text-[#FEF9C3]'
                    : 'bg-[#11CDEF]/10 border-[#11CDEF]/35 text-[#E0F2FE]'
            }`}
          >
            {statusMessage.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#00E676] shrink-0 mt-0.5" />
            ) : statusMessage.tone === 'error' ? (
              <ShieldAlert className="w-4 h-4 text-[#FF3366] shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-[#FFD700] shrink-0 mt-0.5" />
            )}
            <div className="min-w-0">
              <div className="font-bold uppercase tracking-wide text-[11px]">
                {statusMessage.title}
              </div>
              <div className="mt-0.5 leading-relaxed opacity-90">{statusMessage.detail}</div>
            </div>
          </div>
        )}
      </section>

      {/* 2. REGISTERED BACKUP INVENTORY BY MODULE */}
      <section className="rounded-2xl bg-[#111827] border border-[#283548] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#00E676]" />
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              Protected Workspace Data Inventory ({inventory.modules.length} Registered Modules)
            </h2>
          </div>
          <span className="text-[11px] font-mono text-[#94A3B8]">
            Registry-driven backup · Ready for future SAPPLER modules
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
          {inventory.modules.map((mod) => (
            <div
              key={mod.moduleId}
              className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-3.5 flex flex-col justify-between gap-2"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#F8FAFC]">{mod.label}</span>
                  <span className="px-2 py-0.5 rounded bg-[#5E72E4]/15 border border-[#5E72E4]/35 text-[#11CDEF] font-mono text-[11px] font-bold tabular-nums">
                    {mod.recordCount}
                  </span>
                </div>
                <p className="text-[11px] text-[#94A3B8] mt-1.5 leading-relaxed">
                  {mod.description}
                </p>
              </div>
              <div className="pt-2 border-t border-[#1E293B] text-[10px] font-mono text-[#64748B]">
                {mod.storageKeys.length} storage key(s)
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 3. IMPORT, VALIDATE & SAFE RESTORATION */}
      <section className="rounded-2xl bg-[#111827] border border-[#283548] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC] flex items-center gap-2">
              <Upload className="w-4 h-4 text-[#11CDEF]" />
              <span>Import, Validation &amp; Safe Restoration</span>
            </h2>
            <p className="text-[11px] text-[#94A3B8] mt-1">
              Load a <code className="text-[#CBD5E1]">SAPPLER_XAU4HR_BACKUP_*.json</code> archive, verify integrity
              checks, compare conflicts with existing data, and restore safely.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                void handleFileChange(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] border border-[#283548] text-[#F8FAFC] text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-[#11CDEF]" />
              <span>Import Backup</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPasteBox((v) => !v)}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#0B1120] hover:bg-[#1E293B] border border-[#283548] text-[#94A3B8] hover:text-[#F8FAFC] text-xs font-bold cursor-pointer"
            >
              {showPasteBox ? 'Hide JSON Input' : 'Paste Backup JSON'}
            </button>
            <button
              type="button"
              onClick={() => runValidation(rawImportText, importedFilename ?? 'Backup JSON')}
              disabled={rawImportText.trim().length === 0}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#5E72E4]/20 hover:bg-[#5E72E4]/30 disabled:opacity-40 border border-[#5E72E4]/45 text-[#F8FAFC] text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <FileCheck2 className="w-4 h-4 text-[#11CDEF]" />
              <span>Validate Backup</span>
            </button>
          </div>
        </div>

        {showPasteBox && (
          <div className="space-y-2">
            <label
              htmlFor="backup-json-textarea"
              className="block text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]"
            >
              Raw Backup JSON Payload
            </label>
            <textarea
              id="backup-json-textarea"
              value={rawImportText}
              onChange={(e) => {
                setRawImportText(e.target.value);
                setValidationResult(null);
                setRestoreConfirmed(false);
              }}
              rows={6}
              placeholder="Paste SAPPLER_XAU4HR_BACKUP JSON contents here, then click Validate Backup..."
              className="w-full rounded-xl bg-[#090D1A] border border-[#283548] p-3 text-xs font-mono text-[#E2E8F0] focus:outline-none focus:border-[#5E72E4]"
            />
          </div>
        )}

        {/* Validation Checklist */}
        {validationResult && (
          <div className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {validationResult.valid ? (
                  <CheckCircle2 className="w-4 h-4 text-[#00E676]" />
                ) : (
                  <XCircle className="w-4 h-4 text-[#FF3366]" />
                )}
                <span className="text-xs font-bold uppercase tracking-wider text-[#F8FAFC]">
                  Pre-Restore Validation Report{' '}
                  {importedFilename ? `— ${importedFilename}` : ''}
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                  validationResult.valid
                    ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40'
                    : 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/40'
                }`}
              >
                {validationResult.valid ? 'ALL CHECKS PASSED' : 'REJECTED'}
              </span>
            </div>

            {validationResult.error && (
              <div className="rounded-lg bg-[#FF3366]/12 border border-[#FF3366]/35 px-3 py-2 text-xs text-[#FDA4AF]">
                <span className="font-bold">Rejection Reason: </span>
                {validationResult.error}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
              {validationResult.checks.map((chk) => (
                <div
                  key={chk.name}
                  className={`rounded-lg border px-3 py-2 text-[11px] ${
                    chk.passed
                      ? 'bg-[#090D1A] border-[#1E293B]'
                      : 'bg-[#FF3366]/10 border-[#FF3366]/40'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    {chk.passed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#00E676] shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-[#FF3366] shrink-0" />
                    )}
                    <span className="text-[#F8FAFC] truncate">{chk.name}</span>
                  </div>
                  <div className="text-[#94A3B8] mt-1 leading-snug">{chk.detail}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Validated Restore Options, Diff Comparison & Confirmation */}
        {validationResult?.valid && validationResult.backup && (
          <div className="rounded-xl bg-[#0B1120] border border-[#283548] p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pb-3 border-b border-[#1E293B]">
              <div>
                <div className="text-[10px] font-bold uppercase text-[#64748B]">Export Timestamp</div>
                <div className="text-xs font-mono font-bold text-[#F8FAFC] mt-0.5">
                  {formatUtcTimestamp(validationResult.backup.exportedAtUtc)}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase text-[#64748B]">Backup Version</div>
                <div className="text-xs font-mono font-bold text-[#11CDEF] mt-0.5">
                  v{validationResult.backup.backupFormatVersion} ({validationResult.backup.applicationId})
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase text-[#64748B]">Total Incoming Records</div>
                <div className="text-xs font-mono font-bold text-[#00E676] mt-0.5 tabular-nums">
                  {validationResult.totalRecords} across {validationResult.backup.includedModules.length}{' '}
                  module(s)
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase text-[#64748B]">SHA-256 Digest</div>
                <div className="text-[11px] font-mono text-[#94A3B8] mt-0.5 truncate">
                  {validationResult.backup.integrity.checksum}
                </div>
              </div>
            </div>

            {/* Scope + Conflict Controls */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                  1. Restoration Scope
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRestoreScope('FULL');
                      setRestoreConfirmed(false);
                    }}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                      restoreScope === 'FULL'
                        ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                        : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <div className="font-bold">Option A — Full Restoration</div>
                    <div className="text-[10px] opacity-80">All backed-up modules</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRestoreScope('SELECTIVE');
                      setRestoreConfirmed(false);
                    }}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                      restoreScope === 'SELECTIVE'
                        ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                        : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <div className="font-bold">Option B — Selective Restoration</div>
                    <div className="text-[10px] opacity-80">Choose specific modules</div>
                  </button>
                </div>

                {restoreScope === 'SELECTIVE' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                    {ALL_MODULE_DESCRIPTORS.filter((d) =>
                      validationResult.backup!.includedModules.includes(d.id)
                    ).map((mod) => {
                      const checked = selectedModules.includes(mod.id);
                      const count = validationResult.backup!.recordCounts[mod.id] ?? 0;
                      return (
                        <label
                          key={mod.id}
                          className={`min-h-[44px] px-3 py-2 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                            checked
                              ? 'bg-[#5E72E4]/15 border-[#5E72E4]/50 text-[#F8FAFC]'
                              : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8]'
                          }`}
                        >
                          <span className="flex items-center gap-2 font-semibold">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleModuleSelection(mod.id)}
                              className="accent-[#5E72E4] w-4 h-4"
                            />
                            {mod.label}
                          </span>
                          <span className="font-mono text-[11px] text-[#11CDEF] tabular-nums">
                            {count}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                  2. Duplicate &amp; Conflict Handling
                </div>
                <div className="space-y-2">
                  {(
                    [
                      {
                        mode: 'REPLACE_MODULE',
                        title: 'Replace Selected Module(s)',
                        desc: 'Exact snapshot restoration — replaces selected module records with backup contents.',
                      },
                      {
                        mode: 'MERGE_OVERWRITE_CONFLICTS',
                        title: 'Merge · Update Conflicts from Backup',
                        desc: 'Retains unmatched local records, adds new backup items, updates conflicting IDs/preferences.',
                      },
                      {
                        mode: 'MERGE_SKIP_DUPLICATES',
                        title: 'Merge · Keep Existing on Duplicate/Conflict',
                        desc: 'Imports only brand-new IDs; skips duplicates and retains existing conflicting records.',
                      },
                    ] as const
                  ).map((opt) => (
                    <label
                      key={opt.mode}
                      className={`block rounded-xl border px-3 py-2 cursor-pointer transition-colors ${
                        conflictMode === opt.mode
                          ? 'bg-[#11CDEF]/10 border-[#11CDEF]/50 text-[#F8FAFC]'
                          : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8]'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-bold">
                        <input
                          type="radio"
                          name="conflictMode"
                          checked={conflictMode === opt.mode}
                          onChange={() => {
                            setConflictMode(opt.mode);
                            setRestoreConfirmed(false);
                          }}
                          className="accent-[#11CDEF]"
                        />
                        <span>{opt.title}</span>
                      </div>
                      <div className="text-[11px] opacity-80 pl-5 mt-0.5">{opt.desc}</div>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            {/* Incoming vs Existing Diff Summary */}
            {comparisonSummary && (
              <div className="space-y-2 pt-2 border-t border-[#1E293B]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    3. Incoming vs Existing Data Comparison
                  </div>
                  <div className="text-[11px] font-mono text-[#CBD5E1]">
                    Incoming: {comparisonSummary.totalIncomingRecords} · Existing:{' '}
                    {comparisonSummary.totalExistingRecords} · Conflicts:{' '}
                    <span
                      className={
                        comparisonSummary.totalConflicts > 0 ? 'text-[#FFD700] font-bold' : 'text-[#00E676]'
                      }
                    >
                      {comparisonSummary.totalConflicts}
                    </span>{' '}
                    · Duplicates: {comparisonSummary.totalDuplicates}
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-[#1E293B]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#090D1A] text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                        <th className="py-2.5 px-3">Module</th>
                        <th className="py-2.5 px-2 text-right">Incoming</th>
                        <th className="py-2.5 px-2 text-right">Existing</th>
                        <th className="py-2.5 px-2 text-right">New</th>
                        <th className="py-2.5 px-2 text-right">Duplicates</th>
                        <th className="py-2.5 px-2 text-right">Conflicts</th>
                        <th className="py-2.5 px-2 text-right">Retained</th>
                        <th className="py-2.5 px-2 text-right">Updated/Replaced</th>
                        <th className="py-2.5 px-3">Outcome Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E293B]">
                      {comparisonSummary.modules.map((m) => (
                        <tr key={m.moduleId} className="hover:bg-[#111827]/70">
                          <td className="py-2.5 px-3 font-bold text-[#F8FAFC] whitespace-nowrap">
                            {m.label}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#11CDEF]">
                            {m.incomingRecords}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                            {m.existingRecords}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#00E676]">
                            {m.newRecords}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#94A3B8]">
                            {m.duplicateRecords}
                          </td>
                          <td
                            className={`py-2.5 px-2 text-right font-mono tabular-nums ${
                              m.conflictingRecords > 0 ? 'text-[#FFD700] font-bold' : 'text-[#64748B]'
                            }`}
                          >
                            {m.conflictingRecords}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                            {m.retainedExistingRecords}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#5E72E4]">
                            {m.willReplaceOrUpdate}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-[#94A3B8] min-w-[220px]">
                            <div>{m.impactSummary}</div>
                            {m.conflictDetails.length > 0 && (
                              <ul className="mt-1 space-y-0.5 text-[10px] text-[#FFD700] font-mono">
                                {m.conflictDetails.map((detail, idx) => (
                                  <li key={idx}>• {detail}</li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Explicit Confirmation + Execute Controls */}
            <div className="rounded-xl bg-[#090D1A] border border-[#283548] p-3.5 space-y-3">
              <label className="flex items-start gap-2.5 text-xs text-[#E2E8F0] cursor-pointer">
                <input
                  type="checkbox"
                  checked={restoreConfirmed}
                  onChange={(e) => setRestoreConfirmed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#00E676]"
                />
                <span>
                  I have reviewed the comparison above and confirm restoring the selected module(s). SAPPLER will
                  automatically save a local pre-restore <strong>Safety Backup</strong> first and roll back all
                  changes if an error occurs.
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleExecuteRestore('FULL')}
                  disabled={inProgress || !restoreConfirmed}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#00E676]/20 hover:bg-[#00E676]/30 disabled:opacity-40 border border-[#00E676]/45 text-[#00E676] text-xs font-extrabold flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Restore Full Backup</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExecuteRestore('SELECTIVE')}
                  disabled={inProgress || !restoreConfirmed || selectedModules.length === 0}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#11CDEF]/15 hover:bg-[#11CDEF]/25 disabled:opacity-40 border border-[#11CDEF]/45 text-[#11CDEF] text-xs font-extrabold flex items-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Restore Selected Modules ({selectedModules.length})</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 4. AUTOMATIC SAFETY BACKUP & ROLLBACK RECOVERY */}
      <section className="rounded-2xl bg-[#111827] border border-[#283548] p-4 sm:p-5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC] flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-[#FFD700]" />
              <span>Automatic Safety Backup &amp; Emergency Recovery</span>
            </h2>
            <p className="text-[11px] text-[#94A3B8]">
              Before every restoration, SAPPLER captures an automatic pre-restore Safety Backup. If restoration
              fails mid-flight, transactional rollback restores pre-existing storage keys automatically, or you can
              recover manually from the stored safety snapshot below.
            </p>
          </div>

          <button
            type="button"
            onClick={handleDownloadSafetyBackup}
            disabled={!meta.safetyBackupJson}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-40 border border-[#FFD700]/45 text-[#FFD700] text-xs font-bold flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Download Safety Backup</span>
          </button>
        </div>

        <div className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 text-xs">
            <div>
              <span className="text-[#64748B] font-bold uppercase text-[10px]">Active Safety Snapshot: </span>
              <span className="font-mono font-bold text-[#F8FAFC]">
                {meta.lastSafetyBackupFilename ?? 'None created yet (auto-generated on first restore)'}
              </span>
            </div>
            <div className="text-[11px] font-mono text-[#94A3B8]">
              Captured At: {formatUtcTimestamp(meta.lastSafetyBackupAtUtc)}
              {lastRestoreResult?.rolledBack && (
                <span className="ml-3 text-[#FFD700] font-bold">
                  • Last restore attempt automatically rolled back
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-[11px] text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={safetyRecoverConfirmed}
                disabled={!meta.safetyBackupJson}
                onChange={(e) => setSafetyRecoverConfirmed(e.target.checked)}
                className="w-4 h-4 accent-[#FFD700]"
              />
              <span>Confirm safety revert</span>
            </label>
            <button
              type="button"
              onClick={handleRecoverFromSafetyBackup}
              disabled={!meta.safetyBackupJson || !safetyRecoverConfirmed || inProgress}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FFD700]/15 hover:bg-[#FFD700]/25 disabled:opacity-40 border border-[#FFD700]/45 text-[#FFD700] text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Recover From Safety Backup</span>
            </button>
          </div>
        </div>
      </section>

      {/* 5. BACKUP HISTORY */}
      <section className="rounded-2xl bg-[#111827] border border-[#283548] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC] flex items-center gap-2">
            <History className="w-4 h-4 text-[#5E72E4]" />
            <span>Local Backup History ({meta.history.length})</span>
          </h2>
          <span className="text-[11px] text-[#94A3B8]">Retains up to 12 recent local snapshots</span>
        </div>

        <div className="rounded-xl bg-[#090D1A] border border-[#FFD700]/30 px-3.5 py-2.5 text-[11px] text-[#E2E8F0] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-[#FFD700] shrink-0 mt-0.5" />
          <span>
            <strong>Browser Storage Notice:</strong> Locally retained history snapshots reside inside this
            browser&apos;s <code className="text-[#CBD5E1]">localStorage</code> (subject to browser storage quotas
            and clearing site data). Because <code className="text-[#CBD5E1]">localStorage</code> is isolated per
            browser origin, data saved on <code className="text-[#CBD5E1]">localhost</code> will not transfer
            automatically to your hosted Railway/Render URL — download a <code className="text-[#CBD5E1]">.json</code> backup
            here and import it after signing into the hosted app.
          </span>
        </div>

        {meta.history.length === 0 ? (
          <div className="rounded-xl bg-[#0B1120] border border-[#1E293B] p-6 text-center text-xs text-[#64748B]">
            No backups have been recorded in this browser yet. Click <strong>Create Full Backup</strong> above to
            generate your first verified snapshot.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[#1E293B]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#090D1A] text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                  <th className="py-2.5 px-3">Filename</th>
                  <th className="py-2.5 px-2">Type</th>
                  <th className="py-2.5 px-2">Created (UTC)</th>
                  <th className="py-2.5 px-2 text-right">Size</th>
                  <th className="py-2.5 px-2 text-right">Records</th>
                  <th className="py-2.5 px-3">Included Modules</th>
                  <th className="py-2.5 px-2">Status</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {meta.history.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#0B1120]">
                    <td className="py-2.5 px-3 font-mono text-[11px] font-bold text-[#F8FAFC]">
                      {entry.filename}
                    </td>
                    <td className="py-2.5 px-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                          entry.kind === 'SAFETY_BACKUP'
                            ? 'bg-[#FFD700]/12 text-[#FFD700] border-[#FFD700]/35'
                            : 'bg-[#5E72E4]/12 text-[#11CDEF] border-[#5E72E4]/35'
                        }`}
                      >
                        {entry.kind === 'SAFETY_BACKUP' ? 'SAFETY' : 'MANUAL'}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono text-[11px] text-[#94A3B8] whitespace-nowrap">
                      {formatUtcTimestamp(entry.createdAtUtc)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {formatBytes(entry.fileSizeBytes)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#11CDEF] font-bold">
                      {entry.totalRecords}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-[#94A3B8]">
                      {entry.includedModules.join(', ')}
                    </td>
                    <td className="py-2.5 px-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                          entry.validationStatus === 'VALID'
                            ? 'bg-[#00E676]/12 text-[#00E676] border-[#00E676]/35'
                            : 'bg-[#FF3366]/12 text-[#FF3366] border-[#FF3366]/35'
                        }`}
                      >
                        {entry.validationStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {entry.retainedLocally && entry.payloadJson ? (
                        <button
                          type="button"
                          onClick={() => {
                            triggerJsonDownload(entry.filename, entry.payloadJson!);
                            pushToast({
                              title: 'Backup Downloaded',
                              message: `Downloaded ${entry.filename}.`,
                              variant: 'success',
                            });
                          }}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] border border-[#283548] text-[#11CDEF] text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </button>
                      ) : (
                        <span className="text-[10px] text-[#64748B]">Metadata only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

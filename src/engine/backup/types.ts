import type {
  AlertRecord,
  ChartPreferences,
  PositionType,
  RiskSettings,
  TimeframeCode,
  TradeRecord,
} from '../../types/argon';
import type {
  BrokerSpecificationProfile,
  ImmutableAlertSnapshotRecord,
  IntelligenceEngineMode,
  ManualSRLevel,
  MonitoredSurveillanceSetup,
} from '../intelligence/types';
import type {
  ActiveStrategyDeploymentRecord,
  ActiveStrategyHistoryEntry,
  ArchivedBacktestSnapshot,
  BacktestDateRangeRequest,
  ExecutionCostProfile,
  JournalEntry,
  PaperTradingState,
  StrategyVersion,
} from '../strategyLab/types';

export const SAPPLER_BACKUP_APP_ID = 'SAPPLER XAU4HR' as const;
export const SAPPLER_BACKUP_FORMAT_VERSION = '1.0.0' as const;
export const SUPPORTED_BACKUP_VERSIONS = ['1.0.0'] as const;
export const SAPPLER_APP_VERSION = '2.0.0' as const;

export const GENERAL_PREFERENCES_STORAGE_KEY = 'sappler_general_preferences_v1' as const;
export const BACKUP_CENTRE_META_STORAGE_KEY = 'sappler_backup_centre_meta_v1' as const;

export type CoreBackupModuleId =
  | 'strategy_lab'
  | 'paper_desk'
  | 'alerts_surveillance'
  | 'risk_desk'
  | 'general_settings';

export type BackupModuleId = CoreBackupModuleId | (string & {});

export type BackupStatusIndicator =
  | 'BACKUP_AVAILABLE'
  | 'BACKUP_REQUIRED'
  | 'BACKUP_IN_PROGRESS'
  | 'BACKUP_COMPLETED'
  | 'BACKUP_VALIDATION_FAILED'
  | 'RESTORATION_COMPLETED';

export type ConflictResolutionMode =
  | 'REPLACE_MODULE'
  | 'MERGE_OVERWRITE_CONFLICTS'
  | 'MERGE_SKIP_DUPLICATES';

export interface StrategyLabBackupData {
  strategies: StrategyVersion[];
  selectedStrategyId: string;
  paperState: PaperTradingState;
  journalEntries: JournalEntry[];
  defaultCostProfile: ExecutionCostProfile;
  backtestArchive: ArchivedBacktestSnapshot[];
  waitHorizonBars: number;
  backtestDateRange: BacktestDateRangeRequest;
  activeDeployment?: ActiveStrategyDeploymentRecord | null;
  deploymentHistory?: ActiveStrategyHistoryEntry[];
}

export interface PaperDeskBackupData {
  trades: TradeRecord[];
}

export interface AlertsSurveillanceBackupData {
  alerts: AlertRecord[];
  monitoredSurveillanceSetups: MonitoredSurveillanceSetup[];
  immutableAlertSnapshots: ImmutableAlertSnapshotRecord[];
  accuracyWindow: {
    hours: number;
    bars: number;
  };
  autoSrMonitorEnabled: boolean;
  entryZoneServiceEnabled: boolean;
  notificationPreferences: {
    audioMuted: boolean;
  };
}

export interface RiskDeskBackupData {
  riskSettings: RiskSettings;
  brokerSpecsBySymbol: Record<string, BrokerSpecificationProfile>;
  atrPreferences: {
    atrPeriod: 7 | 14 | 21;
    atrDirection: PositionType;
    selectedAtrMultiplier: number;
  };
}

export interface GeneralSettingsBackupData {
  selectedSymbol: string;
  selectedTimeframe: TimeframeCode;
  sidebarCollapsed: boolean;
  intelligenceEngineMode: IntelligenceEngineMode;
  chartPreferences: ChartPreferences;
  manualSRLevels: Record<string, ManualSRLevel[]>;
}

export interface SapplerBackupModuleDataMap {
  strategy_lab?: StrategyLabBackupData;
  paper_desk?: PaperDeskBackupData;
  alerts_surveillance?: AlertsSurveillanceBackupData;
  risk_desk?: RiskDeskBackupData;
  general_settings?: GeneralSettingsBackupData;
  [moduleId: string]: unknown;
}

export interface SapplerBackupIntegrity {
  algorithm: 'SHA-256';
  checksum: string;
}

export interface SapplerBackupFile {
  applicationId: typeof SAPPLER_BACKUP_APP_ID;
  backupFormatVersion: string;
  appVersion: string;
  exportedAtUtc: string;
  includedModules: BackupModuleId[];
  recordCounts: Record<string, number>;
  integrity: SapplerBackupIntegrity;
  data: SapplerBackupModuleDataMap;
}

export interface BackupValidationCheckItem {
  name: string;
  passed: boolean;
  detail: string;
}

export interface BackupValidationResult {
  valid: boolean;
  error: string | null;
  warnings: string[];
  checks: BackupValidationCheckItem[];
  migratedFromVersion: string | null;
  backup: SapplerBackupFile | null;
  totalRecords: number;
  estimatedBytes: number;
}

export interface ModuleDiffSummary {
  moduleId: BackupModuleId;
  label: string;
  incomingRecords: number;
  existingRecords: number;
  newRecords: number;
  duplicateRecords: number;
  conflictingRecords: number;
  retainedExistingRecords: number;
  willReplaceOrUpdate: number;
  conflictDetails: string[];
  impactSummary: string;
}

export interface BackupComparisonSummary {
  mode: ConflictResolutionMode;
  selectedModules: BackupModuleId[];
  modules: ModuleDiffSummary[];
  totalIncomingRecords: number;
  totalExistingRecords: number;
  totalConflicts: number;
  totalDuplicates: number;
}

export interface BackupHistoryEntry {
  id: string;
  filename: string;
  createdAtUtc: string;
  fileSizeBytes: number;
  totalRecords: number;
  includedModules: BackupModuleId[];
  recordCounts: Record<string, number>;
  checksum: string;
  backupFormatVersion: string;
  validationStatus: 'VALID' | 'FAILED';
  kind: 'MANUAL_BACKUP' | 'SAFETY_BACKUP';
  retainedLocally: boolean;
  payloadJson?: string;
}

export interface BackupCentreMetaState {
  lastBackupAtUtc: string | null;
  lastBackupFilename: string | null;
  lastBackupRecordCount: number | null;
  lastBackupSizeBytes: number | null;
  lastRestorationAtUtc: string | null;
  lastSafetyBackupAtUtc: string | null;
  lastSafetyBackupFilename: string | null;
  safetyBackupJson: string | null;
  history: BackupHistoryEntry[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BackupRuntimeContext {
  storage: StorageLike | null;
  argonState: {
    selectedSymbol: string;
    selectedTimeframe: TimeframeCode;
    sidebarCollapsed: boolean;
    atrPeriod: 7 | 14 | 21;
    atrDirection: PositionType;
    selectedAtrMultiplier: number;
    intelligenceEngineMode: IntelligenceEngineMode;
    chartPreferences: ChartPreferences;
    manualSRLevels: Record<string, ManualSRLevel[]>;
    trades: TradeRecord[];
    alerts: AlertRecord[];
    riskSettings: RiskSettings;
    brokerSpecsBySymbol: Record<string, BrokerSpecificationProfile>;
    monitoredSurveillanceSetups: MonitoredSurveillanceSetup[];
    immutableAlertSnapshots: ImmutableAlertSnapshotRecord[];
    accuracyWindowHours: number;
    accuracyWindowBars: number;
    autoSrMonitorEnabled: boolean;
    entryZoneServiceEnabled: boolean;
    audioMuted: boolean;
  };
  strategyLabState: StrategyLabBackupData;
  applyArgonPatch: (patch: Record<string, unknown>) => void;
  applyStrategyLabPatch: (patch: Partial<StrategyLabBackupData>) => void;
}

export interface BackupModuleDescriptor<T = unknown> {
  readonly id: BackupModuleId;
  readonly label: string;
  readonly description: string;
  readonly storageKeys: ReadonlyArray<string>;
  readonly order: number;
  exportData: (ctx: BackupRuntimeContext) => T;
  validateData: (raw: unknown) => { valid: boolean; error?: string; normalized?: T };
  countRecords: (data: T) => number;
  compareWithCurrent: (
    incoming: T,
    current: T,
    mode: ConflictResolutionMode
  ) => Omit<ModuleDiffSummary, 'moduleId' | 'label'>;
  restoreData: (
    incoming: T,
    current: T,
    mode: ConflictResolutionMode,
    ctx: BackupRuntimeContext
  ) => void;
}

export interface RestoreExecutionResult {
  ok: boolean;
  restoredModules: BackupModuleId[];
  mode: ConflictResolutionMode;
  restoredAtUtc: string;
  safetyBackupCreated: boolean;
  safetyBackupFilename: string | null;
  rolledBack: boolean;
  error: string | null;
}

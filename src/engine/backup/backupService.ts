import { DEFAULT_CHART_PREFERENCES, sapplerBackupRegistry, BackupRegistry } from './registry';
import {
  computeBackupChecksum,
  formatBackupFilename,
  parseJsonSafely,
  scanForSecretsOrUnsafeContent,
  verifyBackupChecksum,
} from './security';
import {
  BACKUP_CENTRE_META_STORAGE_KEY,
  SAPPLER_APP_VERSION,
  SAPPLER_BACKUP_APP_ID,
  SAPPLER_BACKUP_FORMAT_VERSION,
  SUPPORTED_BACKUP_VERSIONS,
  type BackupCentreMetaState,
  type BackupComparisonSummary,
  type BackupHistoryEntry,
  type BackupModuleDescriptor,
  type BackupModuleId,
  type BackupRuntimeContext,
  type BackupStatusIndicator,
  type BackupValidationCheckItem,
  type BackupValidationResult,
  type ConflictResolutionMode,
  type ModuleDiffSummary,
  type RestoreExecutionResult,
  type SapplerBackupFile,
  type SapplerBackupModuleDataMap,
  type StorageLike,
} from './types';
import { isPlainObject } from '../../utils/safeData';

export const MAX_LOCAL_HISTORY_ENTRIES = 12;
export const RECENT_BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface ModuleInventoryItem {
  moduleId: BackupModuleId;
  label: string;
  description: string;
  storageKeys: ReadonlyArray<string>;
  recordCount: number;
}

export interface LiveBackupInventory {
  totalRecords: number;
  estimatedSizeBytes: number;
  modules: ModuleInventoryItem[];
  hasBackup: boolean;
  hasRecentBackup: boolean;
}

export interface BackupMigrationStep {
  fromVersion: string;
  toVersion: string;
  migrate: (payload: Record<string, unknown>) => Record<string, unknown>;
}

const migrationSteps = new Map<string, BackupMigrationStep>();

/**
 * Registers a forward schema migration step for older backup format versions.
 * When SAPPLER introduces v1.1.0 / v2.0.0 in the future, registering a step here
 * lets older backups migrate cleanly into the active schema before restoration.
 */
export function registerBackupMigration(step: BackupMigrationStep): void {
  migrationSteps.set(step.fromVersion, step);
}

export function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

export function createEmptyBackupCentreMeta(): BackupCentreMetaState {
  return {
    lastBackupAtUtc: null,
    lastBackupFilename: null,
    lastBackupRecordCount: null,
    lastBackupSizeBytes: null,
    lastRestorationAtUtc: null,
    lastSafetyBackupAtUtc: null,
    lastSafetyBackupFilename: null,
    safetyBackupJson: null,
    history: [],
  };
}

function sanitizeHistoryEntry(raw: unknown): BackupHistoryEntry | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || typeof raw.filename !== 'string') return null;
  const createdAtUtc = typeof raw.createdAtUtc === 'string' ? raw.createdAtUtc : '';
  const fileSizeBytes =
    typeof raw.fileSizeBytes === 'number' && Number.isFinite(raw.fileSizeBytes) && raw.fileSizeBytes >= 0
      ? raw.fileSizeBytes
      : 0;
  const totalRecords =
    typeof raw.totalRecords === 'number' && Number.isFinite(raw.totalRecords) && raw.totalRecords >= 0
      ? raw.totalRecords
      : 0;
  const includedModules = Array.isArray(raw.includedModules)
    ? raw.includedModules.filter((m): m is BackupModuleId => typeof m === 'string')
    : [];
  const recordCounts: Record<string, number> = {};
  if (isPlainObject(raw.recordCounts)) {
    for (const [k, v] of Object.entries(raw.recordCounts)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        recordCounts[k] = v;
      }
    }
  }
  return {
    id: raw.id,
    filename: raw.filename,
    createdAtUtc,
    fileSizeBytes,
    totalRecords,
    includedModules,
    recordCounts,
    checksum: typeof raw.checksum === 'string' ? raw.checksum : '',
    backupFormatVersion:
      typeof raw.backupFormatVersion === 'string'
        ? raw.backupFormatVersion
        : SAPPLER_BACKUP_FORMAT_VERSION,
    validationStatus: raw.validationStatus === 'FAILED' ? 'FAILED' : 'VALID',
    kind: raw.kind === 'SAFETY_BACKUP' ? 'SAFETY_BACKUP' : 'MANUAL_BACKUP',
    retainedLocally: Boolean(raw.retainedLocally && typeof raw.payloadJson === 'string'),
    payloadJson: typeof raw.payloadJson === 'string' ? raw.payloadJson : undefined,
  };
}

export function loadBackupCentreMeta(
  storage: StorageLike | null = getBrowserStorage()
): BackupCentreMetaState {
  const empty = createEmptyBackupCentreMeta();
  if (!storage) return empty;
  try {
    const raw = storage.getItem(BACKUP_CENTRE_META_STORAGE_KEY);
    if (!raw) return empty;
    const parsedResult = parseJsonSafely(raw);
    if (!parsedResult.ok || !isPlainObject(parsedResult.parsed)) {
      return empty;
    }
    const obj = parsedResult.parsed;
    const history = Array.isArray(obj.history)
      ? obj.history
          .map(sanitizeHistoryEntry)
          .filter((item): item is BackupHistoryEntry => item !== null)
          .slice(0, MAX_LOCAL_HISTORY_ENTRIES)
      : [];

    return {
      lastBackupAtUtc: typeof obj.lastBackupAtUtc === 'string' ? obj.lastBackupAtUtc : null,
      lastBackupFilename: typeof obj.lastBackupFilename === 'string' ? obj.lastBackupFilename : null,
      lastBackupRecordCount:
        typeof obj.lastBackupRecordCount === 'number' && Number.isFinite(obj.lastBackupRecordCount)
          ? obj.lastBackupRecordCount
          : null,
      lastBackupSizeBytes:
        typeof obj.lastBackupSizeBytes === 'number' && Number.isFinite(obj.lastBackupSizeBytes)
          ? obj.lastBackupSizeBytes
          : null,
      lastRestorationAtUtc: typeof obj.lastRestorationAtUtc === 'string' ? obj.lastRestorationAtUtc : null,
      lastSafetyBackupAtUtc:
        typeof obj.lastSafetyBackupAtUtc === 'string' ? obj.lastSafetyBackupAtUtc : null,
      lastSafetyBackupFilename:
        typeof obj.lastSafetyBackupFilename === 'string' ? obj.lastSafetyBackupFilename : null,
      safetyBackupJson: typeof obj.safetyBackupJson === 'string' ? obj.safetyBackupJson : null,
      history,
    };
  } catch {
    return empty;
  }
}

export function saveBackupCentreMeta(
  meta: BackupCentreMetaState,
  storage: StorageLike | null = getBrowserStorage(),
  options?: { requireSafetyBackupPayload?: boolean }
): { ok: boolean; warning: string | null } {
  if (!storage) {
    return { ok: false, warning: 'Browser localStorage is unavailable.' };
  }

  const trimmedHistory = meta.history.slice(0, MAX_LOCAL_HISTORY_ENTRIES);
  const candidate: BackupCentreMetaState = {
    ...meta,
    history: trimmedHistory,
  };

  try {
    storage.setItem(BACKUP_CENTRE_META_STORAGE_KEY, JSON.stringify(candidate));
    return { ok: true, warning: null };
  } catch {
    // Retry by dropping older retained history payloads while keeping safety backup intact
    const compactHistory: BackupHistoryEntry[] = trimmedHistory.map((entry, idx) =>
      idx === 0
        ? entry
        : {
            ...entry,
            retainedLocally: false,
            payloadJson: undefined,
          }
    );
    try {
      storage.setItem(
        BACKUP_CENTRE_META_STORAGE_KEY,
        JSON.stringify({ ...candidate, history: compactHistory })
      );
      return {
        ok: true,
        warning:
          'Older local backup payloads were trimmed from browser history due to storage quota limits; metadata was preserved.',
      };
    } catch {
      // Final compact fallback: drop all history payload blobs while retaining metadata & safetyBackupJson if possible
      const metaOnlyHistory: BackupHistoryEntry[] = trimmedHistory.map((entry) => ({
        ...entry,
        retainedLocally: false,
        payloadJson: undefined,
      }));
      try {
        storage.setItem(
          BACKUP_CENTRE_META_STORAGE_KEY,
          JSON.stringify({ ...candidate, history: metaOnlyHistory })
        );
        return {
          ok: true,
          warning:
            'Browser storage quota prevented retaining full backup copies inside Backup History. Download the backup JSON file for permanent storage.',
        };
      } catch (err) {
        if (options?.requireSafetyBackupPayload) {
          return {
            ok: false,
            warning:
              err instanceof Error
                ? `Could not save pre-restore safety backup payload: ${err.message}`
                : 'Could not save pre-restore safety backup payload due to browser storage limits.',
          };
        }
        // Final minimal metadata fallback when not restoring: preserve lastBackup/lastRestoration timestamps and slim history metadata
        try {
          storage.setItem(
            BACKUP_CENTRE_META_STORAGE_KEY,
            JSON.stringify({
              ...candidate,
              safetyBackupJson: null,
              history: metaOnlyHistory.slice(0, 5),
            })
          );
          return {
            ok: true,
            warning:
              'Browser storage quota prevented retaining full backup and safety snapshots locally. Download backup files directly to disk for safe storage.',
          };
        } catch (innerErr) {
          return {
            ok: false,
            warning:
              innerErr instanceof Error
                ? `Could not persist backup metadata: ${innerErr.message}`
                : 'Could not persist backup metadata due to browser storage limits.',
          };
        }
      }
    }
  }
}

export function createFullBackup(
  ctx: BackupRuntimeContext,
  options?: {
    registry?: BackupRegistry;
    moduleIds?: BackupModuleId[];
    now?: Date;
    appVersion?: string;
    filenamePrefix?: 'SAPPLER_XAU4HR_BACKUP' | 'SAPPLER_XAU4HR_SAFETY_BACKUP';
  }
): {
  backup: SapplerBackupFile;
  json: string;
  filename: string;
  byteSize: number;
  totalRecords: number;
} {
  const registry = options?.registry ?? sapplerBackupRegistry;
  const now = options?.now ?? new Date();
  const requestedSet = options?.moduleIds ? new Set(options.moduleIds) : null;

  const descriptors = registry
    .getAllModules()
    .filter((mod) => !requestedSet || requestedSet.has(mod.id));

  const includedModules: BackupModuleId[] = [];
  const recordCounts: Record<string, number> = {};
  const data: SapplerBackupModuleDataMap = {};
  let totalRecords = 0;

  for (const mod of descriptors) {
    const rawExport = mod.exportData(ctx);
    const validated = mod.validateData(rawExport);
    const modData =
      validated.valid && validated.normalized !== undefined ? validated.normalized : rawExport;
    const count = mod.countRecords(modData);
    includedModules.push(mod.id);
    recordCounts[mod.id] = count;
    (data as Record<string, unknown>)[mod.id] = modData;
    totalRecords += count;
  }

  const securityCheck = scanForSecretsOrUnsafeContent(data);
  if (!securityCheck.safe) {
    throw new Error(
      `Backup export aborted by security policy: ${securityCheck.findings[0] ?? 'Unsafe or secret content detected.'}`
    );
  }

  const unsigned: Omit<SapplerBackupFile, 'integrity'> = {
    applicationId: SAPPLER_BACKUP_APP_ID,
    backupFormatVersion: SAPPLER_BACKUP_FORMAT_VERSION,
    appVersion: options?.appVersion ?? SAPPLER_APP_VERSION,
    exportedAtUtc: now.toISOString(),
    includedModules,
    recordCounts,
    data,
  };

  const checksum = computeBackupChecksum(unsigned);
  const backup: SapplerBackupFile = {
    ...unsigned,
    integrity: {
      algorithm: 'SHA-256',
      checksum,
    },
  };

  const json = JSON.stringify(backup, null, 2);
  const filename = formatBackupFilename(now, options?.filenamePrefix ?? 'SAPPLER_XAU4HR_BACKUP');
  const byteSize = getUtf8ByteLength(json);

  return {
    backup,
    json,
    filename,
    byteSize,
    totalRecords,
  };
}

export function getLiveBackupInventory(
  ctx: BackupRuntimeContext,
  meta: BackupCentreMetaState = loadBackupCentreMeta(ctx.storage),
  registry: BackupRegistry = sapplerBackupRegistry
): LiveBackupInventory {
  const modules: ModuleInventoryItem[] = [];
  let totalRecords = 0;

  for (const mod of registry.getAllModules()) {
    const rawExport = mod.exportData(ctx);
    const validated = mod.validateData(rawExport);
    const exported =
      validated.valid && validated.normalized !== undefined ? validated.normalized : rawExport;
    const recordCount = mod.countRecords(exported);
    totalRecords += recordCount;
    modules.push({
      moduleId: mod.id,
      label: mod.label,
      description: mod.description,
      storageKeys: mod.storageKeys,
      recordCount,
    });
  }

  let estimatedSizeBytes = 0;
  try {
    const snapshot = createFullBackup(ctx, { registry });
    estimatedSizeBytes = snapshot.byteSize;
  } catch {
    estimatedSizeBytes = 0;
  }

  const hasBackup = Boolean(meta.lastBackupAtUtc);
  let hasRecentBackup = false;
  if (meta.lastBackupAtUtc) {
    const ms = Date.parse(meta.lastBackupAtUtc);
    if (Number.isFinite(ms) && Date.now() - ms <= RECENT_BACKUP_MAX_AGE_MS) {
      hasRecentBackup = true;
    }
  }

  return {
    totalRecords,
    estimatedSizeBytes,
    modules,
    hasBackup,
    hasRecentBackup,
  };
}

export function migrateBackupPayload(
  rawObj: Record<string, unknown>,
  warnings: string[]
): {
  supported: boolean;
  migratedFromVersion: string | null;
  payload: Record<string, unknown> | null;
  error: string | null;
} {
  const version = rawObj.backupFormatVersion;
  if (typeof version !== 'string' || version.trim().length === 0) {
    return {
      supported: false,
      migratedFromVersion: null,
      payload: null,
      error: 'Missing or invalid backupFormatVersion field.',
    };
  }

  if ((SUPPORTED_BACKUP_VERSIONS as ReadonlyArray<string>).includes(version)) {
    return {
      supported: true,
      migratedFromVersion: null,
      payload: rawObj,
      error: null,
    };
  }

  // Walk registered migration steps safely (with cycle detection)
  let currentVersion = version;
  let currentPayload: Record<string, unknown> = rawObj;
  const visited = new Set<string>();

  while (!(SUPPORTED_BACKUP_VERSIONS as ReadonlyArray<string>).includes(currentVersion)) {
    if (visited.has(currentVersion)) {
      return {
        supported: false,
        migratedFromVersion: null,
        payload: null,
        error: `Backup migration cycle detected at version "${currentVersion}".`,
      };
    }
    visited.add(currentVersion);
    const step = migrationSteps.get(currentVersion);
    if (!step) {
      return {
        supported: false,
        migratedFromVersion: null,
        payload: null,
        error: `Unsupported backup format version "${version}". Supported versions: ${SUPPORTED_BACKUP_VERSIONS.join(', ')}.`,
      };
    }
    currentPayload = step.migrate(currentPayload);
    currentPayload.backupFormatVersion = step.toVersion;
    warnings.push(`Migrated backup payload schema from v${currentVersion} to v${step.toVersion}.`);
    currentVersion = step.toVersion;
  }

  return {
    supported: true,
    migratedFromVersion: version,
    payload: currentPayload,
    error: null,
  };
}

export function validateBackupJson(
  rawText: string,
  registry: BackupRegistry = sapplerBackupRegistry
): BackupValidationResult {
  const checks: BackupValidationCheckItem[] = [];
  const warnings: string[] = [];
  const estimatedBytes = typeof rawText === 'string' ? getUtf8ByteLength(rawText) : 0;

  const fail = (error: string): BackupValidationResult => ({
    valid: false,
    error,
    warnings,
    checks,
    migratedFromVersion: null,
    backup: null,
    totalRecords: 0,
    estimatedBytes,
  });

  // 1. Valid JSON & prototype pollution guard
  const parsedRes = parseJsonSafely(rawText);
  if (!parsedRes.ok || !isPlainObject(parsedRes.parsed)) {
    const reason = parsedRes.ok
      ? 'Backup root must be a JSON object.'
      : (parsedRes.error ?? 'Invalid JSON file.');
    checks.push({ name: 'JSON syntax & prototype safety', passed: false, detail: reason });
    return fail(reason);
  }
  checks.push({
    name: 'JSON syntax & prototype safety',
    passed: true,
    detail: 'Valid JSON document with no prototype pollution keys.',
  });

  const root = parsedRes.parsed;

  // 2. Application identifier matches SAPPLER XAU4HR
  if (root.applicationId !== SAPPLER_BACKUP_APP_ID) {
    const detail = `Application identifier mismatch: expected "${SAPPLER_BACKUP_APP_ID}", received "${String(root.applicationId ?? 'missing')}".`;
    checks.push({ name: 'Application identifier', passed: false, detail });
    return fail(detail);
  }
  checks.push({
    name: 'Application identifier',
    passed: true,
    detail: `Verified "${SAPPLER_BACKUP_APP_ID}".`,
  });

  // 3. Required envelope structure
  if (
    typeof root.exportedAtUtc !== 'string' ||
    !Number.isFinite(Date.parse(root.exportedAtUtc)) ||
    !Array.isArray(root.includedModules) ||
    root.includedModules.length === 0 ||
    !isPlainObject(root.recordCounts) ||
    !isPlainObject(root.data) ||
    !isPlainObject(root.integrity)
  ) {
    const detail =
      'Backup envelope is missing required fields (exportedAtUtc, includedModules, recordCounts, data, or integrity).';
    checks.push({ name: 'Required backup structure', passed: false, detail });
    return fail(detail);
  }

  for (const modId of root.includedModules) {
    if (typeof modId !== 'string' || !(modId in root.data)) {
      const detail = `Backup lists module "${String(modId)}" in includedModules, but its data payload is missing.`;
      checks.push({ name: 'Required backup structure', passed: false, detail });
      return fail(detail);
    }
    const declaredCount = root.recordCounts[modId];
    if (typeof declaredCount !== 'number' || !Number.isFinite(declaredCount) || declaredCount < 0) {
      const detail = `Invalid or missing record count for module "${modId}".`;
      checks.push({ name: 'Required backup structure', passed: false, detail });
      return fail(detail);
    }
  }
  checks.push({
    name: 'Required backup structure',
    passed: true,
    detail: `${root.includedModules.length} module section(s) and metadata envelope present.`,
  });

  // 4. Security check: credentials/secrets & executable content
  const securityScan = scanForSecretsOrUnsafeContent(root);
  if (securityScan.hasCredentialsOrSecrets) {
    const detail =
      securityScan.findings.find((f) => f.toLowerCase().includes('credential')) ??
      'Backup contains forbidden API credential or secret material.';
    checks.push({ name: 'Credential & secret exclusion', passed: false, detail });
    return fail(detail);
  }
  checks.push({
    name: 'Credential & secret exclusion',
    passed: true,
    detail: 'Zero API keys, tokens, or .env credentials found.',
  });

  if (securityScan.hasUnsafeExecutableContent || !securityScan.safe) {
    const detail =
      securityScan.findings[0] ?? 'Backup contains potentially unsafe executable script content.';
    checks.push({ name: 'Executable content guard', passed: false, detail });
    return fail(detail);
  }
  checks.push({
    name: 'Executable content guard',
    passed: true,
    detail: 'No script injection or unsafe executable patterns detected.',
  });

  // 5. Cryptographic SHA-256 checksum check against signed payload BEFORE migration
  const signedCandidate = root as unknown as SapplerBackupFile;
  if (!verifyBackupChecksum(signedCandidate)) {
    const detail =
      'Integrity checksum mismatch: file may have been modified, truncated, or corrupted.';
    checks.push({ name: 'SHA-256 integrity checksum', passed: false, detail });
    return fail(detail);
  }
  checks.push({
    name: 'SHA-256 integrity checksum',
    passed: true,
    detail: `Verified SHA-256 digest (${signedCandidate.integrity.checksum.slice(0, 12)}…).`,
  });

  // 6. Backup format version & migration support
  const migration = migrateBackupPayload(root, warnings);
  if (!migration.supported || !migration.payload) {
    const detail = migration.error ?? 'Unsupported backup format version.';
    checks.push({ name: 'Backup format version', passed: false, detail });
    return fail(detail);
  }
  checks.push({
    name: 'Backup format version',
    passed: true,
    detail: migration.migratedFromVersion
      ? `Migrated from v${migration.migratedFromVersion} to v${SAPPLER_BACKUP_FORMAT_VERSION}.`
      : `Supported version v${String(migration.payload.backupFormatVersion)}.`,
  });

  const activeRoot = migration.payload;
  const activeData = activeRoot.data as Record<string, unknown>;
  const activeModules = (activeRoot.includedModules as string[]).slice();

  // 7. Validate module schemas & record formats via BackupRegistry
  const normalizedData: SapplerBackupModuleDataMap = {};
  const normalizedCounts: Record<string, number> = {};
  const validatedModules: BackupModuleId[] = [];
  let totalRecords = 0;

  for (const modId of activeModules) {
    const descriptor = registry.getModule(modId);
    if (!descriptor) {
      const detail = `Unknown module identifier "${modId}" is not registered in this version of SAPPLER.`;
      checks.push({ name: 'Module record validation', passed: false, detail });
      return fail(detail);
    }

    const validation = descriptor.validateData(activeData[modId]);
    if (!validation.valid || validation.normalized === undefined) {
      const detail = validation.error ?? `Record format validation failed for module "${descriptor.label}".`;
      checks.push({ name: 'Module record validation', passed: false, detail });
      return fail(detail);
    }

    const actualCount = descriptor.countRecords(validation.normalized);
    const declaredCount = (activeRoot.recordCounts as Record<string, number>)[modId];
    if (actualCount !== declaredCount) {
      const detail = `Record count mismatch in module "${descriptor.label}": header declares ${declaredCount}, payload contains ${actualCount}.`;
      checks.push({ name: 'Module record validation', passed: false, detail });
      return fail(detail);
    }

    (normalizedData as Record<string, unknown>)[modId] = validation.normalized;
    normalizedCounts[modId] = actualCount;
    validatedModules.push(modId);
    totalRecords += actualCount;
  }

  checks.push({
    name: 'Module record validation',
    passed: true,
    detail: `Validated ${validatedModules.length} module(s) totaling ${totalRecords} record(s).`,
  });

  const unsignedNormalized: Omit<SapplerBackupFile, 'integrity'> = {
    applicationId: SAPPLER_BACKUP_APP_ID,
    backupFormatVersion: String(activeRoot.backupFormatVersion),
    appVersion:
      typeof activeRoot.appVersion === 'string' ? activeRoot.appVersion : SAPPLER_APP_VERSION,
    exportedAtUtc: String(activeRoot.exportedAtUtc),
    includedModules: validatedModules,
    recordCounts: normalizedCounts,
    data: normalizedData,
  };

  const validatedBackup: SapplerBackupFile = {
    ...unsignedNormalized,
    integrity: migration.migratedFromVersion
      ? { algorithm: 'SHA-256', checksum: computeBackupChecksum(unsignedNormalized) }
      : {
          algorithm: 'SHA-256',
          checksum: signedCandidate.integrity.checksum,
        },
  };

  return {
    valid: true,
    error: null,
    warnings,
    checks,
    migratedFromVersion: migration.migratedFromVersion,
    backup: validatedBackup,
    totalRecords,
    estimatedBytes,
  };
}

export function inspectBackupComparison(
  backup: SapplerBackupFile,
  ctx: BackupRuntimeContext,
  selectedModules: BackupModuleId[],
  mode: ConflictResolutionMode,
  registry: BackupRegistry = sapplerBackupRegistry
): BackupComparisonSummary {
  const selectedSet = new Set(selectedModules);
  const modules: ModuleDiffSummary[] = [];

  let totalIncomingRecords = 0;
  let totalExistingRecords = 0;
  let totalConflicts = 0;
  let totalDuplicates = 0;

  for (const mod of registry.getAllModules()) {
    if (!selectedSet.has(mod.id)) continue;
    const rawIncoming = backup.data[mod.id];
    if (rawIncoming === undefined) continue;

    const validated = mod.validateData(rawIncoming);
    const incoming = validated.valid && validated.normalized !== undefined ? validated.normalized : rawIncoming;
    const rawCurrent = mod.exportData(ctx);
    const currentValidated = mod.validateData(rawCurrent);
    const current =
      currentValidated.valid && currentValidated.normalized !== undefined
        ? currentValidated.normalized
        : rawCurrent;
    const diff = mod.compareWithCurrent(incoming, current, mode);

    modules.push({
      moduleId: mod.id,
      label: mod.label,
      ...diff,
    });

    totalIncomingRecords += diff.incomingRecords;
    totalExistingRecords += diff.existingRecords;
    totalConflicts += diff.conflictingRecords;
    totalDuplicates += diff.duplicateRecords;
  }

  return {
    mode,
    selectedModules: modules.map((m) => m.moduleId),
    modules,
    totalIncomingRecords,
    totalExistingRecords,
    totalConflicts,
    totalDuplicates,
  };
}

function captureStorageKeySnapshot(
  storage: StorageLike | null,
  keys: ReadonlyArray<string>
): Map<string, string | null> {
  const snapshot = new Map<string, string | null>();
  if (!storage) return snapshot;
  for (const key of keys) {
    try {
      snapshot.set(key, storage.getItem(key));
    } catch {
      snapshot.set(key, null);
    }
  }
  return snapshot;
}

function rollbackStorageSnapshot(
  storage: StorageLike | null,
  snapshot: Map<string, string | null>
): void {
  if (!storage) return;
  for (const [key, value] of snapshot.entries()) {
    try {
      if (value === null) {
        storage.removeItem(key);
      } else {
        storage.setItem(key, value);
      }
    } catch {
      // Best-effort rollback per key
    }
  }
}

function clonePreRestoreRuntimeSnapshots(
  ctx: BackupRuntimeContext,
  registry: BackupRegistry
): Map<BackupModuleDescriptor, unknown> {
  const map = new Map<BackupModuleDescriptor, unknown>();
  for (const mod of registry.getAllModules()) {
    const exported = mod.exportData(ctx);
    map.set(mod, JSON.parse(JSON.stringify(exported)));
  }
  return map;
}

function restorePreRestoreInMemoryState(
  ctx: BackupRuntimeContext,
  preRestoreStates: Map<BackupModuleDescriptor, unknown>
): void {
  for (const [mod, prevData] of preRestoreStates.entries()) {
    if (mod.id === 'strategy_lab' && isPlainObject(prevData)) {
      ctx.applyStrategyLabPatch(prevData as unknown as BackupRuntimeContext['strategyLabState']);
    } else if (mod.id === 'paper_desk' && isPlainObject(prevData)) {
      ctx.applyArgonPatch({ trades: prevData.trades });
    } else if (mod.id === 'alerts_surveillance' && isPlainObject(prevData)) {
      const notif = isPlainObject(prevData.notificationPreferences)
        ? prevData.notificationPreferences
        : { audioMuted: false };
      const acc = isPlainObject(prevData.accuracyWindow)
        ? prevData.accuracyWindow
        : { hours: 16, bars: 4 };
      ctx.applyArgonPatch({
        alerts: prevData.alerts,
        monitoredSurveillanceSetups: prevData.monitoredSurveillanceSetups,
        immutableAlertSnapshots: prevData.immutableAlertSnapshots,
        accuracyWindowHours: acc.hours,
        accuracyWindowBars: acc.bars,
        autoSrMonitorEnabled: prevData.autoSrMonitorEnabled,
        entryZoneServiceEnabled: prevData.entryZoneServiceEnabled,
        audioMuted: Boolean(notif.audioMuted),
      });
    } else if (mod.id === 'risk_desk' && isPlainObject(prevData)) {
      const atr = isPlainObject(prevData.atrPreferences)
        ? prevData.atrPreferences
        : { atrPeriod: 14, atrDirection: 'BUY', selectedAtrMultiplier: 1.5 };
      ctx.applyArgonPatch({
        riskSettings: prevData.riskSettings,
        brokerSpecsBySymbol: prevData.brokerSpecsBySymbol,
        atrPeriod: atr.atrPeriod,
        atrDirection: atr.atrDirection,
        selectedAtrMultiplier: atr.selectedAtrMultiplier,
      });
    } else if (mod.id === 'general_settings' && isPlainObject(prevData)) {
      ctx.applyArgonPatch({
        selectedSymbol: prevData.selectedSymbol,
        selectedTimeframe: prevData.selectedTimeframe,
        sidebarCollapsed: prevData.sidebarCollapsed,
        intelligenceEngineMode: prevData.intelligenceEngineMode,
        chartPreferences: prevData.chartPreferences ?? DEFAULT_CHART_PREFERENCES,
        manualSRLevels: prevData.manualSRLevels,
      });
    }
  }
}

export function recordBackupInHistory(
  meta: BackupCentreMetaState,
  args: {
    backup: SapplerBackupFile;
    json: string;
    filename: string;
    byteSize: number;
    totalRecords: number;
    kind: 'MANUAL_BACKUP' | 'SAFETY_BACKUP';
    validationStatus?: 'VALID' | 'FAILED';
  }
): BackupCentreMetaState {
  const entry: BackupHistoryEntry = {
    id: `bak_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    filename: args.filename,
    createdAtUtc: args.backup.exportedAtUtc,
    fileSizeBytes: args.byteSize,
    totalRecords: args.totalRecords,
    includedModules: [...args.backup.includedModules],
    recordCounts: { ...args.backup.recordCounts },
    checksum: args.backup.integrity.checksum,
    backupFormatVersion: args.backup.backupFormatVersion,
    validationStatus: args.validationStatus ?? 'VALID',
    kind: args.kind,
    retainedLocally: true,
    payloadJson: args.json,
  };

  const nextHistory = [entry, ...meta.history].slice(0, MAX_LOCAL_HISTORY_ENTRIES);

  if (args.kind === 'MANUAL_BACKUP') {
    return {
      ...meta,
      lastBackupAtUtc: args.backup.exportedAtUtc,
      lastBackupFilename: args.filename,
      lastBackupRecordCount: args.totalRecords,
      lastBackupSizeBytes: args.byteSize,
      history: nextHistory,
    };
  }

  return {
    ...meta,
    lastSafetyBackupAtUtc: args.backup.exportedAtUtc,
    lastSafetyBackupFilename: args.filename,
    safetyBackupJson: args.json,
    history: nextHistory,
  };
}

export function executeRestore(
  backup: SapplerBackupFile,
  ctx: BackupRuntimeContext,
  selectedModules: BackupModuleId[],
  mode: ConflictResolutionMode,
  options?: {
    registry?: BackupRegistry;
    now?: Date;
  }
): RestoreExecutionResult {
  const registry = options?.registry ?? sapplerBackupRegistry;
  const now = options?.now ?? new Date();
  const restoredAtUtc = now.toISOString();

  // Re-verify integrity checksum before applying anything programmatically
  if (!verifyBackupChecksum(backup)) {
    return {
      ok: false,
      restoredModules: [],
      mode,
      restoredAtUtc,
      safetyBackupCreated: false,
      safetyBackupFilename: null,
      rolledBack: false,
      error: 'Restoration aborted: backup integrity checksum verification failed.',
    };
  }

  const targetModules = registry
    .getAllModules()
    .filter((mod) => selectedModules.includes(mod.id) && backup.data[mod.id] !== undefined);

  if (targetModules.length === 0) {
    return {
      ok: false,
      restoredModules: [],
      mode,
      restoredAtUtc,
      safetyBackupCreated: false,
      safetyBackupFilename: null,
      rolledBack: false,
      error: 'No valid target modules were selected for restoration.',
    };
  }

  // Validate all selected module payloads upfront before modifying any state or storage
  const validatedModules: Array<{ descriptor: BackupModuleDescriptor; normalized: unknown; current: unknown }> = [];
  for (const mod of targetModules) {
    const check = mod.validateData(backup.data[mod.id]);
    if (!check.valid || check.normalized === undefined) {
      return {
        ok: false,
        restoredModules: [],
        mode,
        restoredAtUtc,
        safetyBackupCreated: false,
        safetyBackupFilename: null,
        rolledBack: false,
        error: check.error ?? `Validation failed for module "${mod.label}".`,
      };
    }
    const rawCurrent = mod.exportData(ctx);
    const currentCheck = mod.validateData(rawCurrent);
    validatedModules.push({
      descriptor: mod,
      normalized: check.normalized,
      current:
        currentCheck.valid && currentCheck.normalized !== undefined
          ? currentCheck.normalized
          : rawCurrent,
    });
  }

  // Step 1: Capture pre-restore storage + memory snapshot and persist automatic Safety Backup
  const trackedKeys = registry.getAllStorageKeys();
  const storageSnapshot = captureStorageKeySnapshot(ctx.storage, trackedKeys);
  const preRestoreInMemory = clonePreRestoreRuntimeSnapshots(ctx, registry);

  let safetyBackupCreated = false;
  let safetyBackupFilename: string | null = null;
  let updatedMeta = loadBackupCentreMeta(ctx.storage);

  try {
    const safety = createFullBackup(ctx, {
      registry,
      now,
      filenamePrefix: 'SAPPLER_XAU4HR_SAFETY_BACKUP',
    });
    safetyBackupFilename = safety.filename;
    updatedMeta = recordBackupInHistory(updatedMeta, {
      ...safety,
      kind: 'SAFETY_BACKUP',
    });
    const saveMetaRes = saveBackupCentreMeta(updatedMeta, ctx.storage, {
      requireSafetyBackupPayload: true,
    });
    if (!saveMetaRes.ok) {
      return {
        ok: false,
        restoredModules: [],
        mode,
        restoredAtUtc,
        safetyBackupCreated: false,
        safetyBackupFilename: null,
        rolledBack: false,
        error: `Could not save mandatory pre-restore safety backup: ${saveMetaRes.warning ?? 'Storage write failed.'}`,
      };
    }
    safetyBackupCreated = true;
  } catch (err) {
    return {
      ok: false,
      restoredModules: [],
      mode,
      restoredAtUtc,
      safetyBackupCreated: false,
      safetyBackupFilename: null,
      rolledBack: false,
      error:
        err instanceof Error
          ? `Failed to create pre-restore safety backup: ${err.message}`
          : 'Failed to create pre-restore safety backup.',
    };
  }

  // Step 2: Transactionally restore each selected module with full rollback on error
  const restoredIds: BackupModuleId[] = [];
  try {
    for (const item of validatedModules) {
      item.descriptor.restoreData(item.normalized, item.current, mode, ctx);
      restoredIds.push(item.descriptor.id);
    }

    const finalMeta: BackupCentreMetaState = {
      ...updatedMeta,
      lastRestorationAtUtc: restoredAtUtc,
    };
    saveBackupCentreMeta(finalMeta, ctx.storage);

    return {
      ok: true,
      restoredModules: restoredIds,
      mode,
      restoredAtUtc,
      safetyBackupCreated,
      safetyBackupFilename,
      rolledBack: false,
      error: null,
    };
  } catch (err) {
    // Rollback all localStorage keys and in-memory state back to pre-restore snapshot
    rollbackStorageSnapshot(ctx.storage, storageSnapshot);
    restorePreRestoreInMemoryState(ctx, preRestoreInMemory);

    return {
      ok: false,
      restoredModules: [],
      mode,
      restoredAtUtc,
      safetyBackupCreated,
      safetyBackupFilename,
      rolledBack: true,
      error:
        err instanceof Error
          ? `Restoration failed cleanly and all changes were rolled back: ${err.message}`
          : 'Restoration failed cleanly and all changes were rolled back.',
    };
  }
}

export function recoverFromSafetyBackup(
  ctx: BackupRuntimeContext,
  options?: {
    registry?: BackupRegistry;
    now?: Date;
  }
): RestoreExecutionResult {
  const registry = options?.registry ?? sapplerBackupRegistry;
  const now = options?.now ?? new Date();
  const restoredAtUtc = now.toISOString();
  const meta = loadBackupCentreMeta(ctx.storage);

  if (!meta.safetyBackupJson) {
    return {
      ok: false,
      restoredModules: [],
      mode: 'REPLACE_MODULE',
      restoredAtUtc,
      safetyBackupCreated: false,
      safetyBackupFilename: null,
      rolledBack: false,
      error: 'No local safety backup is currently stored in this browser.',
    };
  }

  const validation = validateBackupJson(meta.safetyBackupJson, registry);
  if (!validation.valid || !validation.backup) {
    return {
      ok: false,
      restoredModules: [],
      mode: 'REPLACE_MODULE',
      restoredAtUtc,
      safetyBackupCreated: true,
      safetyBackupFilename: meta.lastSafetyBackupFilename,
      rolledBack: false,
      error: `Stored safety backup failed validation: ${validation.error ?? 'Unknown error.'}`,
    };
  }

  const safetyBackup = validation.backup;
  const trackedKeys = registry.getAllStorageKeys();
  const storageSnapshot = captureStorageKeySnapshot(ctx.storage, trackedKeys);
  const preRestoreInMemory = clonePreRestoreRuntimeSnapshots(ctx, registry);

  try {
    const restoredIds: BackupModuleId[] = [];
    for (const mod of registry.getAllModules()) {
      if (!safetyBackup.includedModules.includes(mod.id)) continue;
      const incoming = safetyBackup.data[mod.id];
      if (incoming === undefined) continue;
      const current = mod.exportData(ctx);
      mod.restoreData(incoming, current, 'REPLACE_MODULE', ctx);
      restoredIds.push(mod.id);
    }

    const updatedMeta: BackupCentreMetaState = {
      ...meta,
      lastRestorationAtUtc: restoredAtUtc,
    };
    saveBackupCentreMeta(updatedMeta, ctx.storage);

    return {
      ok: true,
      restoredModules: restoredIds,
      mode: 'REPLACE_MODULE',
      restoredAtUtc,
      safetyBackupCreated: true,
      safetyBackupFilename: meta.lastSafetyBackupFilename,
      rolledBack: false,
      error: null,
    };
  } catch (err) {
    rollbackStorageSnapshot(ctx.storage, storageSnapshot);
    restorePreRestoreInMemoryState(ctx, preRestoreInMemory);
    return {
      ok: false,
      restoredModules: [],
      mode: 'REPLACE_MODULE',
      restoredAtUtc,
      safetyBackupCreated: true,
      safetyBackupFilename: meta.lastSafetyBackupFilename,
      rolledBack: true,
      error:
        err instanceof Error
          ? `Safety backup recovery failed and changes were rolled back: ${err.message}`
          : 'Safety backup recovery failed and changes were rolled back.',
    };
  }
}

export function deriveBackupStatus(params: {
  inProgress: boolean;
  validationFailed: boolean;
  justCompleted: boolean;
  justRestored: boolean;
  hasBackup: boolean;
}): BackupStatusIndicator {
  if (params.inProgress) return 'BACKUP_IN_PROGRESS';
  if (params.validationFailed) return 'BACKUP_VALIDATION_FAILED';
  if (params.justRestored) return 'RESTORATION_COMPLETED';
  if (params.justCompleted) return 'BACKUP_COMPLETED';
  if (params.hasBackup) return 'BACKUP_AVAILABLE';
  return 'BACKUP_REQUIRED';
}

export function getBackupStatusLabel(status: BackupStatusIndicator): string {
  switch (status) {
    case 'BACKUP_IN_PROGRESS':
      return 'Backup in progress';
    case 'BACKUP_VALIDATION_FAILED':
      return 'Backup validation failed';
    case 'RESTORATION_COMPLETED':
      return 'Restoration completed';
    case 'BACKUP_COMPLETED':
      return 'Backup completed';
    case 'BACKUP_AVAILABLE':
      return 'Backup available';
    case 'BACKUP_REQUIRED':
    default:
      return 'Backup required';
  }
}

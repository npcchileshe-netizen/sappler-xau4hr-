import type { SapplerBackupFile } from './types';

// ============================================================================
// DETERMINISTIC SYNCHRONOUS FIPS 180-4 SHA-256 IMPLEMENTATION
// Works identically in browsers (HTTP/HTTPS), Web Workers, and Node runtimes
// without requiring WebCrypto async or Node-only imports.
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const withOneLen = bytes.length + 1;
  const padLen = (64 - ((withOneLen + 8) % 64)) % 64;
  const totalLen = withOneLen + padLen + 8;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(totalLen - 8, highBits, false);
  view.setUint32(totalLen - 4, lowBits, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  let out = '';
  for (let i = 0; i < 8; i++) {
    out += h[i].toString(16).padStart(8, '0');
  }
  return out;
}

/**
 * Deterministic recursive canonical JSON serializer so SHA-256 integrity
 * verification is independent of property insertion ordering or whitespace.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJsonStringify(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export function computeBackupChecksum(
  payload: Omit<SapplerBackupFile, 'integrity'>
): string {
  return sha256Hex(canonicalJsonStringify(payload));
}

export function verifyBackupChecksum(backup: SapplerBackupFile): boolean {
  if (
    !backup.integrity ||
    backup.integrity.algorithm !== 'SHA-256' ||
    typeof backup.integrity.checksum !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(backup.integrity.checksum)
  ) {
    return false;
  }
  const { integrity: _ignored, ...unsigned } = backup;
  const expected = computeBackupChecksum(unsigned);
  return expected.toLowerCase() === backup.integrity.checksum.toLowerCase();
}

// ============================================================================
// SAFE JSON PARSING, PROTOTYPE-POLLUTION, CREDENTIAL & EXECUTABLE CONTENT GUARD
// ============================================================================

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const FORBIDDEN_CREDENTIAL_KEY_RE =
  /^(twelve_?data_?api(_?key)?|metalflow_?api(_?key)?|api_?key|apikey|secret(_?key)?|auth_?token|access_?token|refresh_?token|bearer_?token|private_?key|gh_?token|github_?token|password|env_?vars?|\.env|process_?env)$/i;

const FORBIDDEN_SECRET_VALUE_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'Twelve Data environment assignment', regex: /\bTWELVE_DATA_API(?:_KEY)?\s*=/i },
  { label: 'Metalflow environment assignment', regex: /\bMETALFLOW_API_KEY\s*=/i },
  { label: 'Authorization header secret', regex: /\bAuthorization\s*:\s*(?:apikey|bearer)\s+[A-Za-z0-9._\-]{8,}/i },
  { label: 'X-API-Key header secret', regex: /\bX-API-Key\s*:\s*[A-Za-z0-9._\-]{8,}/i },
  { label: 'Query apikey credential', regex: /[?&]apikey=[A-Za-z0-9._\-]{10,}/i },
  { label: 'GitHub PAT token', regex: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{16,}/ },
  { label: 'PEM private key block', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

const UNSAFE_EXECUTABLE_VALUE_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'HTML script tag', regex: /<\s*script\b/i },
  { label: 'javascript: URI scheme', regex: /javascript\s*:/i },
  { label: 'inline DOM event handler', regex: /\bon(?:error|load|click|mouseover)\s*=/i },
  { label: 'dynamic eval call', regex: /\beval\s*\(/i },
  { label: 'dynamic Function constructor', regex: /\bnew\s+Function\s*\(/i },
];

export interface SecurityScanResult {
  safe: boolean;
  hasCredentialsOrSecrets: boolean;
  hasUnsafeExecutableContent: boolean;
  findings: string[];
}

export function parseJsonSafely(rawText: string): {
  ok: boolean;
  parsed?: unknown;
  error?: string;
} {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return { ok: false, error: 'Backup file is empty.' };
  }
  if (rawText.length > 25 * 1024 * 1024) {
    return { ok: false, error: 'Backup file exceeds the 25 MB safety size limit.' };
  }
  try {
    let protoHazardPath: string | null = null;
    const parsed: unknown = JSON.parse(rawText, (key, value) => {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        protoHazardPath = key;
        return undefined;
      }
      return value;
    });
    if (protoHazardPath) {
      return {
        ok: false,
        error: `Rejected unsafe JSON containing forbidden prototype key "${protoHazardPath}".`,
      };
    }
    return { ok: true, parsed };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid JSON syntax: ${err.message}` : 'Invalid JSON syntax.',
    };
  }
}

export function scanForSecretsOrUnsafeContent(root: unknown): SecurityScanResult {
  const findings: string[] = [];
  let hasCredentialsOrSecrets = false;
  let hasUnsafeExecutableContent = false;
  const seen = new Set<unknown>();

  const walk = (node: unknown, path: string, depth: number): void => {
    if (depth > 32) {
      findings.push(`Excessive JSON nesting depth at ${path}.`);
      hasUnsafeExecutableContent = true;
      return;
    }
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      // Skip compressed base64 image dataUrls in journal screenshots except checking header
      const sample = node.startsWith('data:image/') ? node.slice(0, 128) : node;
      for (const pat of FORBIDDEN_SECRET_VALUE_PATTERNS) {
        if (pat.regex.test(sample)) {
          hasCredentialsOrSecrets = true;
          findings.push(`Potential credential detected (${pat.label}) at ${path}.`);
        }
      }
      for (const pat of UNSAFE_EXECUTABLE_VALUE_PATTERNS) {
        if (pat.regex.test(sample)) {
          hasUnsafeExecutableContent = true;
          findings.push(`Unsafe executable pattern detected (${pat.label}) at ${path}.`);
        }
      }
      return;
    }
    if (typeof node !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walk(node[i], `${path}[${i}]`, depth + 1);
        if (findings.length >= 10) return;
      }
      return;
    }

    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        hasUnsafeExecutableContent = true;
        findings.push(`Forbidden prototype key "${key}" at ${path}.`);
      }
      if (FORBIDDEN_CREDENTIAL_KEY_RE.test(key)) {
        const hasNonEmptySecret =
          typeof val === 'string'
            ? val.trim().length > 0
            : val !== null && val !== undefined && typeof val === 'object';
        if (hasNonEmptySecret) {
          hasCredentialsOrSecrets = true;
          findings.push(`Forbidden credential field "${key}" at ${path}.`);
        }
      }
      walk(val, `${path}.${key}`, depth + 1);
      if (findings.length >= 10) return;
    }
  };

  walk(root, '$', 0);

  return {
    safe: !hasCredentialsOrSecrets && !hasUnsafeExecutableContent && findings.length === 0,
    hasCredentialsOrSecrets,
    hasUnsafeExecutableContent,
    findings,
  };
}

export function formatBackupFilename(
  date: Date = new Date(),
  prefix: 'SAPPLER_XAU4HR_BACKUP' | 'SAPPLER_XAU4HR_SAFETY_BACKUP' = 'SAPPLER_XAU4HR_BACKUP'
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getUTCFullYear();
  const mm = pad(date.getUTCMonth() + 1);
  const dd = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const min = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  return `${prefix}_${yyyy}-${mm}-${dd}_${hh}-${min}-${ss}.json`;
}

/**
 * Central Server-Side Twelve Data Configuration Module (`server/twelveDataConfig.ts`)
 *
 * Single source of truth for all Twelve Data API credentials, endpoints, WebSocket
 * suspension control, and startup environment validation.
 *
 * SECURITY & OPAQUE SECRET RULES:
 * - Reads `process.env.TWELVE_DATA_API_KEY` verbatim as an opaque string.
 * - Safely trims accidental leading/trailing surrounding whitespace ONLY.
 * - NEVER extracts keys with regular expressions, converts to hexadecimal, truncates,
 *   modifies internal characters, or enforces a hexadecimal format assumption.
 * - Never reads from browser storage, frontend env vars, or hardcoded values.
 * - Never caches a stale copy across restarts or mutates `process.env`.
 * - Never prints, returns, or logs any character of the actual secret value.
 */

import crypto from 'crypto';

export const TWELVE_DATA_SECRET_NAME = 'TWELVE_DATA_API_KEY' as const;
export const TWELVE_DATA_REST_BASE_URL = 'https://api.twelvedata.com';
export const TWELVE_DATA_WS_BASE_URL = 'wss://ws.twelvedata.com/v1/quotes/price';
export const TWELVE_DATA_WS_URL_REDACTED =
  'wss://ws.twelvedata.com/v1/quotes/price?apikey=[REDACTED]';

/**
 * Temporary WebSocket suspension flag during the REST-only stabilization phase.
 * Set `ENABLE_TWELVE_DATA_WS=true` in the server environment when ready to resume
 * WebSocket integration; existing WebSocket implementation remains intact.
 */
export const TWELVE_DATA_WEBSOCKET_SUSPENDED = process.env.ENABLE_TWELVE_DATA_WS !== 'true';

export const TWELVE_DATA_MISSING_KEY_MESSAGE =
  'TWELVE_DATA_API_KEY is missing. Copy your raw API key directly from the Twelve Data dashboard and configure it in your deployment environment variables (e.g. Railway Variables or local .env) using the exact name TWELVE_DATA_API_KEY, then redeploy or restart the backend.';

export const TWELVE_DATA_REPLACE_KEY_INSTRUCTIONS =
  'Open your Twelve Data dashboard, copy the raw API key string only (no URLs, headers, quotes, or extra notes), update TWELVE_DATA_API_KEY in your deployment environment variables (Railway Variables or local .env), and redeploy/re-verify.';

export interface TwelveDataKeyFormatChecks {
  present: boolean;
  nonEmptyString: boolean;
  freeOfLeadingOrTrailingWhitespace: boolean;
  hadSurroundingWhitespace: boolean;
  hadNewlineCharacters: boolean;
  hadInternalWhitespace: boolean;
  hadSurroundingQuotes: boolean;
  containsHttpUrlPattern: boolean;
  containsKeyValueOrHeaderPrefix: boolean;
  trimmedLength: number;
  sha256FingerprintPrefix: string | null;
  structuralNotes: string[];
}

export interface TwelveDataEnvValidation {
  secretName: typeof TWELVE_DATA_SECRET_NAME;
  configured: boolean;
  statusLine: 'TWELVE_DATA_API_KEY: CONFIGURED' | 'TWELVE_DATA_API_KEY: MISSING';
  checks: TwelveDataKeyFormatChecks;
  errorMessage: string | null;
  checkedAtUtc: string;
}

/**
 * Resolves the raw Twelve Data API secret dynamically from environment variables.
 * Prefers `TWELVE_DATA_API_KEY` whenever it holds a normal raw key (<= 64 chars) or no
 * fallback raw variable is present; falls back to `TWELVE_DATA_API` when
 * `TWELVE_DATA_API_KEY` is missing or holds a >64-char proxy stand-in token.
 */
function resolveRawTwelveDataEnvEntry(): { raw: string | undefined; envName: string } {
  const primary = process.env.TWELVE_DATA_API_KEY;
  const fallback = process.env.TWELVE_DATA_API;
  const primaryTrimmed = typeof primary === 'string' ? primary.trim() : '';
  const fallbackTrimmed = typeof fallback === 'string' ? fallback.trim() : '';

  if (primaryTrimmed.length > 0 && (primaryTrimmed.length <= 64 || fallbackTrimmed.length === 0)) {
    return { raw: primary, envName: 'TWELVE_DATA_API_KEY' };
  }
  if (fallbackTrimmed.length > 0) {
    return { raw: fallback, envName: 'TWELVE_DATA_API' };
  }
  return { raw: primary, envName: 'TWELVE_DATA_API_KEY' };
}

/**
 * Inspects the resolved Twelve Data credential as an opaque string and produces strictly
 * non-sensitive structural diagnostics without revealing any characters of the secret.
 * Never enforces or assumes a hexadecimal key format.
 */
export function inspectTwelveDataKeyFormat(): TwelveDataKeyFormatChecks {
  const { raw } = resolveRawTwelveDataEnvEntry();
  const present = raw !== undefined && raw !== null;
  const isString = typeof raw === 'string';
  const trimmed = isString ? raw.trim() : '';
  const nonEmptyString = trimmed.length > 0;
  const hadSurroundingWhitespace = isString && raw.length > 0 && raw !== trimmed;
  const hadNewlineCharacters = isString && /[\r\n]/.test(raw);
  const hadInternalWhitespace = nonEmptyString && /\s/.test(trimmed);
  const hadSurroundingQuotes =
    nonEmptyString &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")));
  const containsHttpUrlPattern = nonEmptyString && /https?:\/\//i.test(trimmed);
  const containsKeyValueOrHeaderPrefix =
    nonEmptyString &&
    /^(authorization\s*:|apikey\s*=|apikey\s+|bearer\s+|twelve_data_api_key\s*=)/i.test(trimmed);
  const freeOfLeadingOrTrailingWhitespace = nonEmptyString && !hadSurroundingWhitespace;
  const sha256FingerprintPrefix = nonEmptyString
    ? crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 8)
    : null;

  const structuralNotes: string[] = [];
  if (hadSurroundingWhitespace) {
    structuralNotes.push(
      'Accidental leading or trailing whitespace was detected and safely trimmed before sending.'
    );
  }
  if (hadNewlineCharacters) {
    structuralNotes.push(
      'Newline characters were detected in the raw secret value (possible multi-line paste).'
    );
  }
  if (hadInternalWhitespace) {
    structuralNotes.push(
      'Internal whitespace/spaces were detected inside the trimmed value (may indicate a header, command, or multi-word snippet rather than a raw API key).'
    );
  }
  if (hadSurroundingQuotes) {
    structuralNotes.push(
      'Surrounding quote characters were detected around the secret value.'
    );
  }
  if (containsHttpUrlPattern) {
    structuralNotes.push(
      'An HTTP/HTTPS URL pattern was detected inside the secret value (likely a full request URL instead of the raw API key).'
    );
  }
  if (containsKeyValueOrHeaderPrefix) {
    structuralNotes.push(
      'A header or key=value prefix (such as Authorization:, apikey=, or TWELVE_DATA_API_KEY=) was detected at the start of the secret value.'
    );
  }
  if (nonEmptyString && trimmed.length > 64 && structuralNotes.length === 0) {
    structuralNotes.push(
      `The configured opaque secret is ${trimmed.length} characters long with no whitespace/URL/quote markers. If Twelve Data rejects it with HTTP 401, replace it with the exact raw API key copied directly from the Twelve Data dashboard.`
    );
  }

  return {
    present,
    nonEmptyString,
    freeOfLeadingOrTrailingWhitespace,
    hadSurroundingWhitespace,
    hadNewlineCharacters,
    hadInternalWhitespace,
    hadSurroundingQuotes,
    containsHttpUrlPattern,
    containsKeyValueOrHeaderPrefix,
    trimmedLength: trimmed.length,
    sha256FingerprintPrefix,
    structuralNotes,
  };
}

/**
 * Reads the resolved Twelve Data API key dynamically on every call as an opaque string.
 * Safely trims accidental surrounding whitespace ONLY; performs zero regex extraction,
 * hex conversion, truncation, or modification of internal characters.
 */
export function getTwelveDataApiKey(): string | null {
  const { raw } = resolveRawTwelveDataEnvEntry();
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed;
}

/**
 * Validates whether `TWELVE_DATA_API_KEY` is configured in the server environment.
 * Returns only `TWELVE_DATA_API_KEY: CONFIGURED` or `TWELVE_DATA_API_KEY: MISSING`
 * plus non-sensitive structural diagnostics. Never exposes the secret value.
 */
export function validateTwelveDataEnvironment(): TwelveDataEnvValidation {
  const checks = inspectTwelveDataKeyFormat();
  const configured = checks.present && checks.nonEmptyString;

  return {
    secretName: TWELVE_DATA_SECRET_NAME,
    configured,
    statusLine: configured ? 'TWELVE_DATA_API_KEY: CONFIGURED' : 'TWELVE_DATA_API_KEY: MISSING',
    checks,
    errorMessage: configured ? null : TWELVE_DATA_MISSING_KEY_MESSAGE,
    checkedAtUtc: new Date().toISOString(),
  };
}

/**
 * Startup validation check. Prints strictly:
 *   TWELVE_DATA_API_KEY: CONFIGURED
 * or:
 *   TWELVE_DATA_API_KEY: MISSING
 * Never prints any characters of the actual API key.
 */
export function logTwelveDataEnvironmentStatus(): TwelveDataEnvValidation {
  const validation = validateTwelveDataEnvironment();
  if (validation.configured) {
    console.info(validation.statusLine);
  } else {
    console.error(validation.statusLine);
    console.error(
      `[TwelveDataConfig] ${validation.errorMessage ?? TWELVE_DATA_MISSING_KEY_MESSAGE} Twelve Data REST requests are paused until TWELVE_DATA_API_KEY is properly configured.`
    );
  }
  return validation;
}

/**
 * Official Twelve Data REST authentication headers (Method 1 — Recommended).
 * Sends ONLY `Authorization: apikey <key>` (never combined with query param).
 */
export function getTwelveDataRestHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `apikey ${apiKey}`,
    Accept: 'application/json',
  };
}

/**
 * Official Twelve Data WebSocket endpoint URL authenticated server-side.
 * Preserved for future WebSocket re-enablement; never expose in logs or HTTP responses.
 */
export function getTwelveDataWsUrl(apiKey: string): string {
  return `${TWELVE_DATA_WS_BASE_URL}?apikey=${encodeURIComponent(apiKey)}`;
}

/**
 * Redacts any API key occurrences from error strings or diagnostics before logging/returning.
 * Works for opaque secrets of any format without assuming hexadecimal characters.
 */
export function redactTwelveDataSecret(raw: string, explicitSecret?: string): string {
  let clean = raw
    .replace(/apikey=[^&\s"']+/gi, 'apikey=[REDACTED]')
    .replace(/authorization[:=\s]+apikey\s+[^\s,;]+/gi, 'Authorization: apikey [REDACTED]');

  const candidates = [
    explicitSecret,
    process.env.TWELVE_DATA_API_KEY,
    process.env.TWELVE_DATA_API,
  ].filter((v): v is string => typeof v === 'string' && v.length >= 6);
  for (const secret of candidates) {
    clean = clean.split(secret).join('[REDACTED]');
    const trimmed = secret.trim();
    if (trimmed.length >= 6) {
      clean = clean.split(trimmed).join('[REDACTED]');
      const encoded = encodeURIComponent(trimmed);
      if (encoded.length >= 6) {
        clean = clean.split(encoded).join('[REDACTED]');
      }
    }
  }

  return clean.slice(0, 360);
}

/**
 * Central Deployment Security Middleware (`server/securityMiddleware.ts`)
 *
 * Implements:
 * - Fail-closed owner-only HTTP Basic authentication (`OWNER_ACCESS_USER` / `OWNER_ACCESS_PASSWORD`)
 * - Constant-time credential verification via SHA-256 digests + `crypto.timingSafeEqual`
 * - Compatible Helmet HTTP security headers & CSP
 * - Reverse-proxy-safe HTTPS enforcement, brute-force protection, & `/api/*` rate limiting
 * - Strict zero-secret logging & response hygiene
 */

import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';

export interface OwnerAuthEnvStatus {
  configured: boolean;
  userConfigured: boolean;
  passwordConfigured: boolean;
  statusLine:
    | 'OWNER_AUTH: CONFIGURED'
    | 'OWNER_AUTH: MISSING (fail-closed — configure OWNER_ACCESS_USER and OWNER_ACCESS_PASSWORD)';
}

function readOwnerCredentials(): { user: string | null; password: string | null } {
  const rawUser = process.env.OWNER_ACCESS_USER;
  const rawPassword = process.env.OWNER_ACCESS_PASSWORD;

  const user = typeof rawUser === 'string' && rawUser.length > 0 ? rawUser : null;
  const password =
    typeof rawPassword === 'string' && rawPassword.length > 0 ? rawPassword : null;

  return { user, password };
}

export function validateOwnerAuthEnvironment(): OwnerAuthEnvStatus {
  const { user, password } = readOwnerCredentials();
  const configured = Boolean(user && password);
  return {
    configured,
    userConfigured: Boolean(user),
    passwordConfigured: Boolean(password),
    statusLine: configured
      ? 'OWNER_AUTH: CONFIGURED'
      : 'OWNER_AUTH: MISSING (fail-closed — configure OWNER_ACCESS_USER and OWNER_ACCESS_PASSWORD)',
  };
}

export function logOwnerAuthEnvironmentStatus(): OwnerAuthEnvStatus {
  const validation = validateOwnerAuthEnvironment();
  if (validation.configured) {
    console.info(validation.statusLine);
  } else {
    console.error(validation.statusLine);
  }
  return validation;
}

/**
 * Compares two arbitrary-length strings in constant time by hashing both
 * to fixed 32-byte SHA-256 digests before calling `crypto.timingSafeEqual`.
 * Never leaks length differences or throws RangeError.
 */
export function timingSafeStringEqual(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

/**
 * Parses an HTTP `Authorization: Basic <base64>` header cleanly,
 * preserving colons inside passwords.
 */
export function parseBasicAuthorizationHeader(
  headerValue: string | undefined
): { user: string; password: string } | null {
  if (typeof headerValue !== 'string' || headerValue.length > 4096) {
    return null;
  }
  const match = /^Basic[ \t]+([A-Za-z0-9+/=]+)[ \t]*$/i.exec(headerValue);
  if (!match) {
    return null;
  }

  let decoded: string;
  try {
    const rawBuffer = Buffer.from(match[1], 'base64');
    if (rawBuffer.length === 0) {
      return null;
    }
    decoded = rawBuffer.toString('utf8');
  } catch {
    return null;
  }

  const colonIdx = decoded.indexOf(':');
  if (colonIdx <= 0) {
    return null;
  }

  return {
    user: decoded.slice(0, colonIdx),
    password: decoded.slice(colonIdx + 1),
  };
}

export function verifyOwnerCredentials(
  providedUser: string,
  providedPassword: string,
  expectedUser: string,
  expectedPassword: string
): boolean {
  const userMatches = timingSafeStringEqual(providedUser, expectedUser);
  const passwordMatches = timingSafeStringEqual(providedPassword, expectedPassword);
  return userMatches && passwordMatches;
}

function isApiRequest(req: Request): boolean {
  return req.path === '/api' || req.path.startsWith('/api/');
}

function isLoopbackHost(hostname: string | undefined): boolean {
  if (!hostname) return false;
  const normalized = hostname.toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1';
}

function sanitizeRedirectHost(hostHeader: string | undefined): string | null {
  if (typeof hostHeader !== 'string') return null;
  const trimmed = hostHeader.trim();
  if (!/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Enforces HTTPS when behind Render's TLS-terminating reverse proxy in production.
 * Allows `/healthz` so platform internal HTTP liveness probes never redirect.
 * Evaluates loopback using the sanitized `Host` header rather than spoofable `X-Forwarded-Host`.
 */
export const enforceRenderHttps: RequestHandler = (req, res, next) => {
  if (process.env.NODE_ENV !== 'production') {
    next();
    return;
  }
  if (req.method === 'GET' && req.path === '/healthz') {
    next();
    return;
  }
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto =
    typeof forwardedProto === 'string' ? forwardedProto.split(',')[0].trim().toLowerCase() : '';
  const safeHost = sanitizeRedirectHost(req.headers.host);
  const safeHostname = safeHost ? safeHost.replace(/:\d+$/, '') : '';
  if (proto === 'http' && safeHost && !isLoopbackHost(safeHostname)) {
    const safePath = req.originalUrl.startsWith('/') ? req.originalUrl : '/';
    res.redirect(301, `https://${safeHost}${safePath}`);
    return;
  }
  next();
};

/**
 * Compatible Helmet security headers tuned for SAPPLER XAU4HR:
 * - Preserves Google Fonts, Tailwind styles, SVG charts, Strategy Lab image previews (`data:`), Web Workers (`'self'`), and Backup JSON downloads (`blob:`).
 * - Enables HSTS in production; avoids breaking local HTTP testing with `upgrade-insecure-requests`.
 */
export function createSecurityHeadersMiddleware(): RequestHandler {
  const isProd = process.env.NODE_ENV === 'production';
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        scriptSrc: isProd ? ["'self'"] : ["'self'", "'unsafe-inline'"],
        workerSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: isProd ? ["'self'"] : ["'self'", 'ws:', 'wss:'],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: isProd
      ? {
          maxAge: 31_536_000,
          includeSubDomains: true,
        }
      : false,
  });
}

/**
 * Limits repeated failed authentication attempts without impacting valid owner traffic.
 * `GET /healthz` is exempt; successful authenticated responses (`status < 400`) are skipped.
 */
export const authFailureRateLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 40,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => req.method === 'GET' && req.path === '/healthz',
  handler: (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (isApiRequest(req)) {
      res.status(429).json({
        ok: false,
        error: 'Too many unauthorized requests. Wait before trying again.',
      });
      return;
    }
    res
      .status(429)
      .type('text/plain')
      .send('Too many unauthorized requests. Wait before trying again.');
  },
});

/**
 * Protects authenticated `/api/*` endpoints from runaway polling loops while
 * giving generous headroom above legitimate UI polling (~4-12 calls/min).
 * Never relaxes Twelve Data or MetalflowAPI provider quotas.
 */
export const apiRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(429).json({
      ok: false,
      error: 'Too many API requests from this client. Please slow down.',
    });
  },
});

/**
 * Fail-closed owner authentication gate protecting all frontend routes, static
 * assets, `/api/*`, diagnostics, news, and SSE streams. Only `GET /healthz` may bypass.
 */
export const requireOwnerAccess: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  if (req.method === 'GET' && req.path === '/healthz') {
    next();
    return;
  }

  const { user: expectedUser, password: expectedPassword } = readOwnerCredentials();
  if (!expectedUser || !expectedPassword) {
    res.setHeader('Cache-Control', 'no-store');
    if (isApiRequest(req)) {
      res.status(503).json({
        ok: false,
        error:
          'Owner authentication is not configured. Set OWNER_ACCESS_USER and OWNER_ACCESS_PASSWORD in your deployment environment variables (Railway Variables / .env).',
      });
      return;
    }
    res
      .status(503)
      .type('text/plain')
      .send(
        'Service Locked: OWNER_ACCESS_USER and OWNER_ACCESS_PASSWORD must be configured in your deployment environment variables (Railway Variables / .env).'
      );
    return;
  }

  const parsed = parseBasicAuthorizationHeader(req.headers.authorization);
  if (
    !parsed ||
    !verifyOwnerCredentials(parsed.user, parsed.password, expectedUser, expectedPassword)
  ) {
    res.setHeader('WWW-Authenticate', 'Basic realm="SAPPLER XAU4HR Owner Access", charset="UTF-8"');
    res.setHeader('Cache-Control', 'no-store');
    if (isApiRequest(req)) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: valid owner credentials required.',
      });
      return;
    }
    res
      .status(401)
      .type('text/html; charset=utf-8')
      .send(
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>SAPPLER XAU4HR — Owner Access Required</title></head><body style="background:#090D1A;color:#F8FAFC;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><div style="max-width:440px;padding:24px;border:1px solid #283548;border-radius:12px;background:#111827"><h1 style="margin:0 0 8px;font-size:18px">SAPPLER XAU4HR — Private Terminal</h1><p style="margin:0;color:#94A3B8;font-size:13px">401 Unauthorized. Valid owner credentials are required to access this terminal.</p></div></body></html>'
      );
    return;
  }

  next();
};

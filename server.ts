import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  fetchTwelveDataPriceSnapshot,
  fetchTwelveDataQuote,
  getDualProviderMarketData,
  getDualProviderStatus,
  getExtendedHistoricalMarketData,
  getTwelveDataInstrumentAvailabilitySnapshot,
  getTwelveDataRestDiagnosticsReport,
  probeMetalflowDiagnostic,
  probeTwelveDataDiagnostic,
  probeTwelveDataInstrumentAvailability,
  runControlledAuthAndStreamingVerification,
  runDualProviderConnectionTests,
  runTwelveDataWebSocketDiagnostic,
  searchTwelveDataSymbols,
  verifyTwelveDataRestAuth,
} from './server/marketDataProcessor.ts';
import {
  TWELVE_DATA_REPLACE_KEY_INSTRUCTIONS,
  TWELVE_DATA_WEBSOCKET_SUSPENDED,
  logTwelveDataEnvironmentStatus,
  validateTwelveDataEnvironment,
} from './server/twelveDataConfig.ts';
import { diagnoseTwelveDataXauAuth } from './server/diagnoseTwelveDataAuth.ts';
import { twelveDataWsManager } from './server/twelveDataWsManager.ts';
import {
  ZERO_COST_MODE_ACTIVE,
  ZERO_COST_RSS_CACHE_TTL_MS,
  getZeroCostRssSnapshot,
  recordRssFetch,
} from './server/zeroCostGuard.ts';
import { evaluateGoldNewsRelevance } from './src/engine/newsRelevanceFilter.ts';
import {
  apiRateLimiter,
  authFailureRateLimiter,
  createSecurityHeadersMiddleware,
  enforceRenderHttps,
  logOwnerAuthEnvironmentStatus,
  requireOwnerAccess,
} from './server/securityMiddleware.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const RSS_FEEDS = [
  {
    source: 'Yahoo Finance Gold & DXY',
    url: 'https://finance.yahoo.com/rss/headline?s=GC=F,DX-Y.NYB',
  },
  {
    source: 'Federal Reserve Policy',
    url: 'https://www.federalreserve.gov/feeds/press_monetary.xml',
  },
  {
    source: 'CNBC Markets',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
  },
  {
    source: 'CNBC US Economy',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258',
  },
  {
    source: 'MarketWatch Top Stories',
    url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories',
  },
];

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = block.match(re);
  return match ? decodeXmlEntities(match[1]) : '';
}

function classifyRssCategory(text: string): 'METALS' | 'BONDS' | 'FOREX' {
  if (/gold|metal|copper|silver|xau|bullion|central bank.*reserves/i.test(text)) return 'METALS';
  if (/bond|yield|treasury|debt|gilt|bund|fed|fomc|cpi|inflation|powell|rate/i.test(text)) return 'BONDS';
  return 'FOREX';
}

function classifyRssSentiment(text: string): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  if (/rise|surge|gain|high|rally|jump|climb|record|safe haven/i.test(text)) return 'BULLISH';
  if (/drop|fall|slump|loss|decline|plunge|sink|slide/i.test(text)) return 'BEARISH';
  return 'NEUTRAL';
}

function inferGoldImplication(text: string, impact: 'HIGH' | 'MEDIUM' | 'LOW'): string {
  const lower = text.toLowerCase();
  if (/fed|fomc|powell|rate|cpi|inflation|payroll|nfp|employment/i.test(lower)) {
    return impact === 'HIGH'
      ? 'High-sensitivity US monetary/macro catalyst: hawkish USD yields tend to pressure XAU/USD; dovish surprises typically support gold.'
      : 'US rate/macro context influencing USD & real yields — monitor DXY correlation around gold zones.';
  }
  if (/yield|treasury|us10y|bond/i.test(lower)) {
    return 'Real yield shifts inversely affect non-yielding XAU/USD — rising yields create headwinds; falling yields support bullion.';
  }
  if (/gold|bullion|xau|silver|central bank/i.test(lower)) {
    return 'Direct bullion / sovereign demand narrative affecting spot gold orderflow and breakout follow-through.';
  }
  if (/war|tariff|sanction|geopolit|oil|opec|middle east|ukraine|conflict/i.test(lower)) {
    return 'Geopolitical risk driver that can trigger sudden safe-haven XAU/USD bid spikes and wider spreads.';
  }
  return 'Macro USD/risk-sentiment driver; evaluate alongside H4/H1 technical structure.';
}

function inferCurrency(text: string, category: 'METALS' | 'BONDS' | 'FOREX'): string {
  if (category === 'METALS') return 'XAU';
  if (/ecb|euro|eur|bund/i.test(text)) return 'EUR';
  if (/boe|uk|gilt|sterling|gbp/i.test(text)) return 'GBP';
  if (/boj|yen|japan|jpy/i.test(text)) return 'JPY';
  return 'USD';
}

function formatRssRelativeTime(pubDateStr: string): string {
  if (!pubDateStr) return 'Timestamp unavailable';
  const parsed = Date.parse(pubDateStr);
  if (Number.isNaN(parsed)) return 'Live Wire';
  const diffMins = Math.max(0, Math.floor((Date.now() - parsed) / 60000));
  if (diffMins < 2) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const hrs = Math.floor(diffMins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatUtcHms(date: Date): string {
  return date.toISOString().slice(11, 19);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(enforceRenderHttps);
  app.use(createSecurityHeadersMiddleware());

  // Unauthenticated lightweight liveness endpoint (Railway / Render healthcheck)
  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      status: 'UP',
      mode: TWELVE_DATA_WEBSOCKET_SUSPENDED ? 'REST_ONLY' : 'HYBRID_WS',
    });
  });

  // Fail-closed owner authentication + brute-force and API rate limiting
  app.use(authFailureRateLimiter);
  app.use(requireOwnerAccess);
  app.use('/api', apiRateLimiter);
  app.use(express.json({ limit: '512kb' }));

  // 1. Dual-Provider Market Data Proxy (/api/market-data) — MetalflowAPI + Twelve Data
  app.get('/api/market-data', async (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : 'XAU/USD';
    const interval = typeof req.query.interval === 'string' ? req.query.interval : '1day';
    const force = req.query.force === '1' || req.query.force === 'true';
    const rawOutputSize = typeof req.query.outputsize === 'string' ? Number(req.query.outputsize) : NaN;
    const outputsize =
      Number.isFinite(rawOutputSize) && rawOutputSize > 0
        ? Math.max(1, Math.min(5000, Math.floor(rawOutputSize)))
        : undefined;

    const result = await getDualProviderMarketData(symbol, interval, force, outputsize);
    res.status(result.httpStatus).json(result.body);
  });

  // 1a. Extended Paginated Historical Market Data Proxy (/api/market-data/history)
  app.get('/api/market-data/history', async (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : 'XAU/USD';
    const interval = typeof req.query.interval === 'string' ? req.query.interval : '15min';
    const force = req.query.force === '1' || req.query.force === 'true';
    const rawTargetBars = typeof req.query.targetBars === 'string' ? Number(req.query.targetBars) : NaN;
    const targetBars =
      Number.isFinite(rawTargetBars) && rawTargetBars > 0
        ? Math.max(100, Math.min(15000, Math.floor(rawTargetBars)))
        : 5000;
    const rawMaxPages = typeof req.query.maxPages === 'string' ? Number(req.query.maxPages) : NaN;
    const maxPages =
      Number.isFinite(rawMaxPages) && rawMaxPages > 0
        ? Math.max(1, Math.min(3, Math.floor(rawMaxPages)))
        : Math.max(1, Math.min(3, Math.ceil(targetBars / 5000)));
    const requestedStartDateUtc =
      typeof req.query.startDate === 'string' && req.query.startDate.trim()
        ? req.query.startDate.trim()
        : null;

    const result = await getExtendedHistoricalMarketData(symbol, interval, {
      targetBars,
      maxPages,
      requestedStartDateUtc,
      forceRefresh: force,
    });
    res.status(result.httpStatus).json(result.body);
  });

  // 1b. Dual-Provider Status & Usage Telemetry (/api/market-data/status)
  app.get('/api/market-data/status', (_req, res) => {
    res.status(200).json(getDualProviderStatus());
  });

  // 1c. Independent Dual-Provider Connection & Capability Test Suite (/api/market-data/test)
  app.get('/api/market-data/test', async (_req, res) => {
    const report = await runDualProviderConnectionTests();
    res.status(200).json(report);
  });

  // 1d. Independent Single-Provider Diagnostic Probes (Markets View Diagnostic Utility)
  app.get('/api/market-data/probe/metalflow', async (req, res) => {
    const force = req.query.force === '1' || req.query.force === 'true';
    const result = await probeMetalflowDiagnostic(force);
    res.status(200).json(result);
  });

  app.get('/api/market-data/probe/twelvedata', async (_req, res) => {
    const result = await probeTwelveDataDiagnostic();
    res.status(200).json(result);
  });

  // 1e. Isolated Twelve Data WebSocket Diagnostic (AAPL -> XAU/USD on a single connection)
  app.get('/api/market-data/probe/twelvedata-ws', async (_req, res) => {
    const report = await runTwelveDataWebSocketDiagnostic();
    res.status(200).json(report);
  });

  // 1f. Central Twelve Data Environment Validation & Real-Time WebSocket Endpoints
  app.get('/api/twelvedata/env-status', (_req, res) => {
    const validation = validateTwelveDataEnvironment();
    res.status(200).json(validation);
  });

  // Controlled /price Diagnostic Utility (defaults to AAPL per auth-first workflow; never exposes API key)
  app.get('/api/twelvedata/diagnose-xau', async (req, res) => {
    const symbol =
      typeof req.query.symbol === 'string' && req.query.symbol.trim().length > 0
        ? req.query.symbol.trim()
        : 'AAPL';
    const report = await diagnoseTwelveDataXauAuth({ symbol, logToConsole: true });
    res.status(200).json(report);
  });

  // Structured Twelve Data REST API Diagnostics (read-only unless ?runAuth=1 or ?probeInstruments=1)
  app.get('/api/twelvedata/rest-diagnostics', async (req, res) => {
    const runAuth = req.query.runAuth === '1' || req.query.runAuth === 'true';
    const probeInstruments =
      req.query.probeInstruments === '1' || req.query.probeInstruments === 'true';
    const authSymbol =
      typeof req.query.symbol === 'string' && req.query.symbol.trim().length > 0
        ? req.query.symbol.trim()
        : 'AAPL';
    const report = await getTwelveDataRestDiagnosticsReport({
      runAuth,
      probeInstruments,
      authSymbol,
    });
    res.status(200).json(report);
  });

  // Individual Provider-Verified Instrument Availability Registry (optional ?probe=1; auth-gated)
  app.get('/api/twelvedata/instruments', async (req, res) => {
    const shouldProbe = req.query.probe === '1' || req.query.probe === 'true';
    if (!shouldProbe) {
      res.status(200).json({
        provider: 'Twelve Data',
        mode: 'REST_ONLY',
        websocketSuspended: TWELVE_DATA_WEBSOCKET_SUSPENDED,
        instruments: getTwelveDataInstrumentAvailabilitySnapshot(),
        checkedAtUtc: new Date().toISOString(),
      });
      return;
    }

    const rawList =
      typeof req.query.symbols === 'string' && req.query.symbols.trim().length > 0
        ? req.query.symbols
            .split(',')
            .map((s) => s.trim())
            .filter((s) => s.length > 0 && s.length <= 24)
            .slice(0, 8)
        : undefined;

    const probeResult = await probeTwelveDataInstrumentAvailability(rawList);
    res.status(200).json({
      provider: 'Twelve Data',
      mode: 'REST_ONLY',
      websocketSuspended: TWELVE_DATA_WEBSOCKET_SUSPENDED,
      ...probeResult,
      checkedAtUtc: new Date().toISOString(),
    });
  });

  // Static REST Current Price Retrieval (/price — separate from live streaming, never fabricated)
  app.get('/api/twelvedata/price', async (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    if (!symbol || symbol.length > 24) {
      res.status(400).json({
        ok: false,
        symbol,
        price: null,
        errorMessage: 'Valid symbol parameter required (1-24 chars).',
      });
      return;
    }
    const priority = req.query.priority === 'WATCHLIST' ? 'WATCHLIST' : 'CHART';
    const forceRefresh = req.query.force === '1' || req.query.force === 'true';
    const result = await fetchTwelveDataPriceSnapshot(symbol, { priority, forceRefresh });
    res.status(200).json(result);
  });

  // Controlled Authentication Verification (mounted at both /api/verifyTwelveDataAuth and /api/twelvedata/verify-auth)
  const handleVerifyTwelveDataAuth = async (req: express.Request, res: express.Response) => {
    const primarySymbol =
      typeof req.query.symbol === 'string' && req.query.symbol.trim().length > 0
        ? req.query.symbol.trim()
        : 'XAU/USD';
    const restSymbol =
      typeof req.query.restSymbol === 'string' && req.query.restSymbol.trim().length > 0
        ? req.query.restSymbol.trim()
        : 'AAPL';

    const force = req.query.force === '1' || req.query.force === 'true';

    const report = await runControlledAuthAndStreamingVerification(primarySymbol, restSymbol, {
      force,
    });
    if (!TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      if (report.restAuthentication.authenticated) {
        twelveDataWsManager.markRestAuthVerified();
        twelveDataWsManager.ensureConnected();
      } else {
        twelveDataWsManager.haltDueToAuthFailure(
          `${report.restAuthentication.summary} WebSocket paused until REST authentication succeeds.`
        );
      }
    }

    const auth = report.restAuthentication;
    const connectionStatus = auth.authenticated
      ? 'CONNECTED'
      : auth.classification === 'INVALID_OR_REJECTED_KEY' || auth.classification === 'MISSING_SECRET'
        ? 'AUTHENTICATION_FAILED'
        : auth.classification === 'RATE_LIMIT_EXCEEDED'
          ? 'RATE_LIMIT_REACHED'
          : auth.classification === 'INSUFFICIENT_PLAN_PERMISSIONS'
            ? 'LIMITED_ACCESS'
            : 'DISCONNECTED';

    const needsKeyReplacement =
      !report.keyValidation.configured ||
      auth.classification === 'INVALID_OR_REJECTED_KEY' ||
      auth.classification === 'MISSING_SECRET';

    res.status(200).json({
      ...report,
      connectionStatus,
      websocketStatus: TWELVE_DATA_WEBSOCKET_SUSPENDED ? 'SUSPENDED' : 'ENABLED',
      apiKeyPresent: report.keyValidation.configured ? 'YES' : 'NO',
      restAuthStatus: auth.authenticated ? 'SUCCESS' : 'FAILED',
      errorDescription: auth.authenticated
        ? null
        : auth.errorMessage || auth.summary || 'REST authentication failed.',
      replaceKeyInstructions: needsKeyReplacement ? TWELVE_DATA_REPLACE_KEY_INSTRUCTIONS : null,
    });
  };

  app.all('/api/verifyTwelveDataAuth', handleVerifyTwelveDataAuth);
  app.all('/api/twelvedata/verify-auth', handleVerifyTwelveDataAuth);

  app.get('/api/twelvedata/stream', (req, res) => {
    twelveDataWsManager.registerSseClient(req, res);
  });

  app.get('/api/twelvedata/status', (_req, res) => {
    res.status(200).json(twelveDataWsManager.getSnapshot());
  });

  app.post('/api/twelvedata/subscribe', (req, res) => {
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      res.status(200).json({
        ...twelveDataWsManager.getSnapshot(),
        websocketSuspended: true,
        message: 'Twelve Data WebSocket is temporarily suspended during REST-only integration.',
      });
      return;
    }
    const rawSymbols = (req.body as { symbols?: unknown })?.symbols;
    if (!Array.isArray(rawSymbols) || rawSymbols.length === 0 || rawSymbols.length > 12) {
      res.status(400).json({ error: 'Provide a symbols array with 1 to 12 valid tickers.' });
      return;
    }
    const cleanSymbols = rawSymbols
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, 12);
    if (cleanSymbols.length === 0) {
      res.status(400).json({ error: 'No valid symbol strings provided.' });
      return;
    }
    res.status(200).json(twelveDataWsManager.subscribeSymbols(cleanSymbols));
  });

  app.post('/api/twelvedata/unsubscribe', (req, res) => {
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      res.status(200).json({
        ...twelveDataWsManager.getSnapshot(),
        websocketSuspended: true,
        message: 'Twelve Data WebSocket is temporarily suspended during REST-only integration.',
      });
      return;
    }
    const rawSymbols = (req.body as { symbols?: unknown })?.symbols;
    if (!Array.isArray(rawSymbols) || rawSymbols.length === 0 || rawSymbols.length > 12) {
      res.status(400).json({ error: 'Provide a symbols array with 1 to 12 tickers.' });
      return;
    }
    const cleanSymbols = rawSymbols
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, 12);
    res.status(200).json(twelveDataWsManager.unsubscribeSymbols(cleanSymbols));
  });

  app.post('/api/twelvedata/reconnect', async (_req, res) => {
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      res.status(200).json({
        ...twelveDataWsManager.getSnapshot(),
        websocketSuspended: true,
        message: 'Twelve Data WebSocket is temporarily suspended during REST-only integration.',
      });
      return;
    }
    // Controlled gate: verify REST /price auth BEFORE attempting WebSocket reconnect
    const restAuth = await verifyTwelveDataRestAuth('AAPL');
    if (!restAuth.authenticated) {
      const snapshot = twelveDataWsManager.haltDueToAuthFailure(
        `${restAuth.summary} WebSocket reconnect halted until REST authentication succeeds.`
      );
      res.status(200).json({ ...snapshot, restAuthCheck: restAuth });
      return;
    }
    twelveDataWsManager.markRestAuthVerified();
    const snapshot = twelveDataWsManager.forceReconnect();
    res.status(200).json({ ...snapshot, restAuthCheck: restAuth });
  });

  app.get('/api/twelvedata/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q || q.length > 40) {
      res.status(400).json({ ok: false, query: q, results: [], errorMessage: 'Query must be 1–40 characters.' });
      return;
    }
    const result = await searchTwelveDataSymbols(q);
    res.status(200).json(result);
  });

  app.get('/api/twelvedata/quote', async (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    if (!symbol || symbol.length > 24) {
      res.status(400).json({ ok: false, symbol, errorMessage: 'Valid symbol parameter required.' });
      return;
    }
    const result = await fetchTwelveDataQuote(symbol);
    res.status(200).json(result);
  });

  // 2. Live Financial RSS Proxy (/api/news-rss) — Free public RSS with 5-min server cache
  let cachedRssResponse: { expiresAt: number; payload: Record<string, unknown> } | null = null;

  app.get('/api/news-rss', async (req, res) => {
    const force = req.query.force === '1' || req.query.force === 'true';
    const now = Date.now();
    if (!force && cachedRssResponse && cachedRssResponse.expiresAt > now) {
      recordRssFetch(true);
      res.status(200).json({ ...cachedRssResponse.payload, cached: true });
      return;
    }

    const collected: Array<{
      id: string;
      title: string;
      summary: string;
      source: string;
      category: 'METALS' | 'BONDS' | 'FOREX';
      impact: 'HIGH' | 'MEDIUM' | 'LOW';
      publishedTime: string;
      publishedAtUtc?: string;
      sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
      currency: string;
      isCalendarEvent: boolean;
      isCommentaryOnly: boolean;
      goldImplication: string;
      url?: string;
      _sortEpochMs: number;
    }> = [];

    let filteredOutCount = 0;
    let sourcesSucceeded = 0;
    const seenTitles = new Set<string>();

    for (const feed of RSS_FEEDS) {
      if (collected.length >= 18) break;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5500);
      try {
        const resp = await fetch(feed.url, {
          headers: {
            'User-Agent': 'ArgonTradeTerminal/1.0 (+https://argontrade.local)',
            Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
          },
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (!resp.ok) continue;
        sourcesSucceeded += 1;
        const xml = await resp.text();
        const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
        let taken = 0;
        for (const itemXml of itemMatches) {
          if (taken >= 6 || collected.length >= 18) break;
          const title = extractXmlTag(itemXml, 'title');
          if (!title || title.length < 8) continue;
          const titleKey = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          if (seenTitles.has(titleKey)) continue;

          const rawSummary = extractXmlTag(itemXml, 'description');
          const summary = (rawSummary || title).slice(0, 220);

          // Strict gold & macro relevance filter — blocks lifestyle/personal-finance articles
          const relevance = evaluateGoldNewsRelevance({
            title,
            summary,
            isCalendarEvent: false,
          });
          if (!relevance.relevant) {
            filteredOutCount += 1;
            continue;
          }

          seenTitles.add(titleKey);
          const link = extractXmlTag(itemXml, 'link');
          const pubDate = extractXmlTag(itemXml, 'pubDate');
          const parsedEpoch = pubDate ? Date.parse(pubDate) : Number.NaN;
          const publishedAtUtc =
            !Number.isNaN(parsedEpoch) && parsedEpoch > 0 ? new Date(parsedEpoch).toISOString() : undefined;

          const combined = `${title} ${summary}`;
          const category = classifyRssCategory(combined);
          const sentiment = classifyRssSentiment(combined);
          const currency =
            relevance.currencyOrAsset && relevance.currencyOrAsset !== 'NONE'
              ? relevance.currencyOrAsset
              : inferCurrency(combined, category);
          const isCalendarEvent = relevance.category === 'SCHEDULED_ECONOMIC';
          const isCommentaryOnly = !isCalendarEvent;
          const goldImplication = inferGoldImplication(combined, relevance.impact);

          const safeUrl = /^https?:\/\//i.test(link) ? link : undefined;
          collected.push({
            id: `rss_${Buffer.from(title.slice(0, 48)).toString('base64url').slice(0, 20)}`,
            title,
            summary,
            source: feed.source,
            category,
            impact: relevance.impact,
            publishedTime: formatRssRelativeTime(pubDate),
            publishedAtUtc,
            sentiment,
            currency,
            isCalendarEvent,
            isCommentaryOnly,
            goldImplication,
            url: safeUrl,
            _sortEpochMs: !Number.isNaN(parsedEpoch) ? parsedEpoch : 0,
          });
          taken += 1;
        }
      } catch {
        clearTimeout(timeout);
      }
    }

    collected.sort((a, b) => b._sortEpochMs - a._sortEpochMs);
    const serializedItems = collected.map(({ _sortEpochMs: _ignored, ...rest }) => rest);

    if (sourcesSucceeded === 0 && serializedItems.length === 0) {
      res.status(503).json({
        items: [],
        filteredOutCount,
        sourcesChecked: RSS_FEEDS.length,
        sourcesSucceeded: 0,
        unavailableReason: 'All configured live macro & gold RSS sources failed or timed out.',
        fetchedAtUtc: formatUtcHms(new Date()),
        fetchedAtIso: new Date().toISOString(),
        cached: false,
      });
      return;
    }

    const rssPayload = {
      items: serializedItems,
      filteredOutCount,
      sourcesChecked: RSS_FEEDS.length,
      sourcesSucceeded,
      unavailableReason:
        serializedItems.length === 0
          ? 'Live RSS sources responded, but zero current articles matched XAU/USD macro criteria.'
          : null,
      fetchedAtUtc: formatUtcHms(new Date()),
      fetchedAtIso: new Date().toISOString(),
      cached: false,
    };
    cachedRssResponse = {
      expiresAt: Date.now() + ZERO_COST_RSS_CACHE_TTL_MS,
      payload: rssPayload,
    };
    recordRssFetch(false);
    res.status(200).json(rssPayload);
  });

  // 3. Zero-Cost Mode Status & Usage Monitor (/api/zero-cost/status)
  app.get('/api/zero-cost/status', (_req, res) => {
    const dual = getDualProviderStatus();
    const rss = getZeroCostRssSnapshot(RSS_FEEDS.length);

    res.status(200).json({
      operatingMode: 'ZERO-COST',
      zeroCostModeActive: ZERO_COST_MODE_ACTIVE,
      evaluatedAtUtc: new Date().toISOString(),
      policies: {
        userBillingDisabled: true,
        paymentGatewaysActive: false,
        automaticUpgradesBlocked: true,
        externalAiDisabled: true,
        firebaseRemoved: true,
        cloudDatabaseActive: false,
        localStorageOnly: true,
        twelveDataWebSocketSuspended: TWELVE_DATA_WEBSOCKET_SUSPENDED,
        silentPaidFallbackDisabled: true,
      },
      providers: {
        twelveData: dual.twelveData,
        metalflow: dual.metalflow,
        newsRss: rss,
      },
      unavailableWithoutPayment: [
        {
          service: 'Twelve Data WebSocket Real-Time Tick Stream',
          reason: 'Suspended in REST-only Zero-Cost Mode; real-time precious metals WebSocket typically requires paid Twelve Data plans.',
          fallback: 'Controlled Twelve Data REST polling prioritized for active chart symbol & timeframe.',
        },
        {
          service: 'MetalflowAPI Intraday / Timeframe / OHLC Endpoints',
          reason: 'Free MetalflowAPI plan restricts /timeframe and /ohlc endpoints to Starter+/Pro+ paid plans.',
          fallback: 'Cached daily closes + Twelve Data REST intraday candles when within Basic free allowance.',
        },
        {
          service: 'High-Frequency Multi-Symbol Background Polling',
          reason: 'Disabled to remain within free Basic 8 credits/min & 800/day Twelve Data allowance.',
          fallback: 'On-demand timeframe loading, active-chart priority, and tab-visibility pause.',
        },
      ],
      unverifiableBillingItems: [
        'External hosting infrastructure is platform-managed outside application code.',
        'External usage on your optional Twelve Data or MetalflowAPI keys from other apps or scripts is not visible to this server.',
      ],
    });
  });

  const enableHmr =
    process.env.NODE_ENV !== 'production' &&
    process.env.ENABLE_HMR === 'true' &&
    process.env.DISABLE_HMR !== 'true';
  const appUrl = process.env.APP_URL || '';
  const isHttpsProxy = appUrl.startsWith('https://');

  // Development-only HMR status endpoint (strictly separated from Market Data APIs & local storage)
  app.get('/api/dev/hmr-status', (_req, res) => {
    const isProd = process.env.NODE_ENV === 'production';
    res.status(200).json({
      environment: isProd ? 'production' : 'development',
      hmrEnabled: enableHmr,
      status: isProd
        ? 'PRODUCTION_BUILD'
        : enableHmr
          ? 'DEVELOPMENT_HMR_CONNECTED'
          : 'DEVELOPMENT_HMR_DISCONNECTED',
      protocol: enableHmr ? (isHttpsProxy ? 'wss' : 'ws') : null,
      clientPort: enableHmr ? (isHttpsProxy ? 443 : PORT) : null,
      reason: isProd
        ? 'Production static bundle active (HMR not applicable).'
        : enableHmr
          ? 'Vite HMR WebSocket attached to Express HTTP server.'
          : 'Vite HMR WebSocket disabled in hosted preview environment; manual refresh supported and market data REST feeds remain unaffected.',
      twelveDataWebSocketSuspended: TWELVE_DATA_WEBSOCKET_SUSPENDED,
    });
  });

  const httpServer = http.createServer(app);
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[SapplerServer] Startup failed: port ${PORT} is already in use.`);
    } else {
      console.error(`[SapplerServer] HTTP server error: ${err.message}`);
    }
    process.exitCode = 1;
  });

  // Mount Vite middleware in development or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: enableHmr ? { server: httpServer } : false,
        hmr: enableHmr
          ? {
              server: httpServer,
              protocol: isHttpsProxy ? 'wss' : 'ws',
              clientPort: isHttpsProxy ? 443 : PORT,
            }
          : false,
        watch: enableHmr ? undefined : null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Sappler server listening on http://0.0.0.0:${PORT}`);
    // Startup environment validation (prints ONLY non-sensitive CONFIGURED or MISSING status)
    logOwnerAuthEnvironmentStatus();
    const envCheck = logTwelveDataEnvironmentStatus();
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      console.info(
        '[TwelveDataWS] Temporarily suspended (REST-only mode active; zero WebSocket connections or reconnects will run).'
      );
    }
    if (envCheck.configured) {
      // Controlled startup Step B/C: verify REST `/price?symbol=AAPL` authentication FIRST (REST-only while WS is suspended)
      void verifyTwelveDataRestAuth('AAPL', { compareQueryIf401: true }).then((restAuth) => {
        if (restAuth.authenticated) {
          console.info(`[TwelveDataAuth] ${restAuth.summary}`);
          if (!TWELVE_DATA_WEBSOCKET_SUSPENDED) {
            twelveDataWsManager.markRestAuthVerified();
            twelveDataWsManager.ensureConnected();
          }
        } else {
          console.warn(
            `[TwelveDataAuth] ${restAuth.summary} Historical candle requests are paused until REST authentication succeeds.`
          );
          twelveDataWsManager.haltDueToAuthFailure(
            `${restAuth.summary} REST authentication required before proceeding.`
          );
        }
      });
    } else {
      twelveDataWsManager.haltDueToAuthFailure(
        envCheck.errorMessage ?? 'TWELVE_DATA_API_KEY is missing or invalid.'
      );
    }
  });
}

startServer().catch((err) => {
  console.error(
    `[SapplerServer] Fatal startup error: ${err instanceof Error ? err.message : String(err)}`
  );
  process.exit(1);
});

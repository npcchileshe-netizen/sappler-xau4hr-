import type { Request, Response } from 'express';
import {
  TWELVE_DATA_MISSING_KEY_MESSAGE,
  TWELVE_DATA_SECRET_NAME,
  TWELVE_DATA_WEBSOCKET_SUSPENDED,
  TWELVE_DATA_WS_URL_REDACTED,
  getTwelveDataApiKey,
  getTwelveDataWsUrl,
  redactTwelveDataSecret,
} from './twelveDataConfig.ts';
import {
  getTwelveDataProviderSnapshot,
  type TwelveDataProviderSnapshot,
} from './twelveDataService.ts';

export type TwelveDataWsConnectionState =
  | 'SUSPENDED'
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'AUTH_FAILED'
  | 'MISSING_API_KEY';

export type TwelveDataWsAuthState =
  | 'UNKNOWN'
  | 'AUTHENTICATED'
  | 'AUTHENTICATION_FAILED'
  | 'PLAN_RESTRICTED';

export interface ActiveWsSubscriptionInfo {
  symbol: string;
  exchange: string | null;
  type: string | null;
  subscribedAtUtc: string;
  lastPrice: number | null;
  lastTimestamp: number | null;
  lastTimestampUtc: string | null;
  tickCount: number;
}

export interface FailedWsSubscriptionInfo {
  symbol: string;
  reason: string;
  failedAtUtc: string;
}

export interface LivePriceBroadcastEvent {
  symbol: string;
  price: number;
  timestamp: number;
  timestampMs: number;
  timestampUtc: string;
  exchange: string | null;
  currency: string | null;
  dayVolume: number | null;
  provider: 'Twelve Data';
}

export interface TwelveDataLiveConnectionSnapshot {
  provider: 'Twelve Data';
  restStatus: TwelveDataProviderSnapshot;
  wsStatus: TwelveDataWsConnectionState;
  authStatus: TwelveDataWsAuthState;
  keyConfigured: boolean;
  keySource: string | null;
  endpointRedacted: string;
  activeSubscriptions: ActiveWsSubscriptionInfo[];
  failedSubscriptions: FailedWsSubscriptionInfo[];
  desiredSymbols: string[];
  maxConcurrentSymbols: number;
  lastReceivedPrice: number | null;
  lastReceivedSymbol: string | null;
  lastReceivedTimestamp: number | null;
  lastReceivedTimestampUtc: string | null;
  lastSuccessfulUpdateUtc: string | null;
  incomingPriceEventCount: number;
  reconnectAttempts: number;
  lastHeartbeatSentUtc: string | null;
  lastServerMessageUtc: string | null;
  lastCloseCode: number | null;
  lastCloseReason: string | null;
  connectedSseClients: number;
  errors: string[];
  snapshotAtUtc: string;
}

const ENDPOINT_REDACTED = TWELVE_DATA_WS_URL_REDACTED;
const PINNED_PRIMARY_SYMBOL = 'XAU/USD';
const DEFAULT_PRIORITY_SYMBOLS = ['XAU/USD'];
const MAX_CONCURRENT_WS_SYMBOLS = 8; // Twelve Data Basic / Trial WebSocket concurrent symbol cap
const HEARTBEAT_INTERVAL_MS = 10_000;
const STALE_SOCKET_THRESHOLD_MS = 50_000;
const MAX_BACKOFF_MS = 30_000;
const MAX_ERROR_HISTORY = 20;

const SYMBOL_REGEX = /^[A-Za-z0-9/._-]{1,24}$/;

function normalizeSymbolInput(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned || !SYMBOL_REGEX.test(cleaned)) return null;
  return cleaned;
}

class TwelveDataWebSocketManager {
  private ws: WebSocket | null = null;
  private wsStatus: TwelveDataWsConnectionState = TWELVE_DATA_WEBSOCKET_SUSPENDED
    ? 'SUSPENDED'
    : 'DISCONNECTED';
  private authStatus: TwelveDataWsAuthState = 'UNKNOWN';
  private keySource: string | null = null;
  private currentApiKey: string | null = null;

  private desiredSymbols: string[] = [...DEFAULT_PRIORITY_SYMBOLS];
  private activeSubscriptions = new Map<string, ActiveWsSubscriptionInfo>();
  private pendingSymbols = new Set<string>();
  private failedSubscriptions = new Map<string, FailedWsSubscriptionInfo>();
  private latestTicks = new Map<string, LivePriceBroadcastEvent>();

  private sseClients = new Set<Response>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private statusBroadcastTimer: ReturnType<typeof setTimeout> | null = null;

  private incomingPriceEventCount = 0;
  private lastReceivedPrice: number | null = null;
  private lastReceivedSymbol: string | null = null;
  private lastReceivedTimestamp: number | null = null;
  private lastReceivedTimestampUtc: string | null = null;
  private lastSuccessfulUpdateUtc: string | null = null;
  private lastHeartbeatSentUtc: string | null = null;
  private lastServerMessageEpochMs: number | null = null;
  private lastServerMessageUtc: string | null = null;
  private lastCloseCode: number | null = null;
  private lastCloseReason: string | null = null;
  private reconnectAttempts = 0;
  private manualDisconnect = false;
  private restAuthVerified = false;
  private errors: string[] = [];

  private recordError(rawMessage: string) {
    const clean = redactTwelveDataSecret(rawMessage, this.currentApiKey ?? undefined);
    const stamped = `[${new Date().toISOString().slice(11, 19)} UTC] ${clean}`;
    if (this.errors[0] !== stamped) {
      this.errors.unshift(stamped);
      if (this.errors.length > MAX_ERROR_HISTORY) {
        this.errors.length = MAX_ERROR_HISTORY;
      }
    }
  }

  /**
   * Called strictly AFTER REST `/price` authentication succeeds (HTTP 200).
   * Respects temporary WebSocket suspension so REST-only mode never opens sockets.
   */
  public markRestAuthVerified(): void {
    this.restAuthVerified = true;
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      this.wsStatus = 'SUSPENDED';
      return;
    }
    this.manualDisconnect = false;
    if (this.wsStatus === 'AUTH_FAILED' || this.wsStatus === 'MISSING_API_KEY') {
      this.wsStatus = 'DISCONNECTED';
      this.authStatus = 'UNKNOWN';
    }
  }

  /**
   * Halts WebSocket connection and cancels all reconnect timers while authentication is failing
   * or WebSocket development is suspended.
   */
  public haltDueToAuthFailure(reason: string): TwelveDataLiveConnectionSnapshot {
    this.restAuthVerified = false;
    this.clearTimers();
    this.wsStatus = TWELVE_DATA_WEBSOCKET_SUSPENDED ? 'SUSPENDED' : 'AUTH_FAILED';
    this.authStatus = TWELVE_DATA_WEBSOCKET_SUSPENDED ? 'UNKNOWN' : 'AUTHENTICATION_FAILED';
    this.pendingSymbols.clear();
    this.activeSubscriptions.clear();
    if (this.ws) {
      const existing = this.ws;
      this.ws = null;
      try {
        existing.close(1000, 'Halted');
      } catch {
        // Ignore
      }
    }
    if (!TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      this.recordError(reason);
    }
    this.scheduleStatusBroadcast();
    return this.getSnapshot();
  }

  public ensureConnected(): void {
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      this.clearTimers();
      this.wsStatus = 'SUSPENDED';
      return;
    }
    if (!this.restAuthVerified) {
      return;
    }
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    if (this.wsStatus === 'AUTH_FAILED' || this.wsStatus === 'MISSING_API_KEY') {
      return;
    }
    this.connect();
  }

  public forceReconnect(): TwelveDataLiveConnectionSnapshot {
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      this.clearTimers();
      this.wsStatus = 'SUSPENDED';
      this.scheduleStatusBroadcast();
      return this.getSnapshot();
    }
    if (!this.restAuthVerified) {
      this.wsStatus = 'AUTH_FAILED';
      this.authStatus = 'AUTHENTICATION_FAILED';
      this.clearTimers();
      this.recordError(
        'WebSocket reconnect blocked: verify REST authentication first before opening WebSocket.'
      );
      this.scheduleStatusBroadcast();
      return this.getSnapshot();
    }

    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.authStatus = 'UNKNOWN';
    this.failedSubscriptions.clear();
    this.clearTimers();

    if (this.ws) {
      try {
        this.ws.close(1000, 'Forced reconnect by user');
      } catch {
        // Ignore
      }
      this.ws = null;
    }

    this.connect();
    return this.getSnapshot();
  }

  private clearTimers() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private connect(): void {
    this.clearTimers();
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      this.wsStatus = 'SUSPENDED';
      return;
    }

    const apiKey = getTwelveDataApiKey();
    if (!apiKey) {
      this.wsStatus = 'MISSING_API_KEY';
      this.authStatus = 'AUTHENTICATION_FAILED';
      this.keySource = null;
      this.currentApiKey = null;
      this.recordError(TWELVE_DATA_MISSING_KEY_MESSAGE);
      this.scheduleStatusBroadcast();
      return;
    }

    this.currentApiKey = apiKey;
    this.keySource = TWELVE_DATA_SECRET_NAME;
    this.wsStatus = this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING';
    this.pendingSymbols.clear();
    this.scheduleStatusBroadcast();

    const wsUrl = getTwelveDataWsUrl(apiKey);

    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch (err) {
      this.wsStatus = 'DISCONNECTED';
      this.recordError(err instanceof Error ? err.message : 'Failed to initialize WebSocket');
      this.scheduleReconnect('instantiation_error');
      return;
    }

    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.ws !== socket) return;
      const nowIso = new Date().toISOString();
      // Do NOT mark wsStatus = 'CONNECTED' yet — wait for authenticated subscribe-status or price event.
      this.wsStatus = 'CONNECTING';
      this.reconnectAttempts = 0;
      this.lastServerMessageEpochMs = Date.now();
      this.lastServerMessageUtc = nowIso;
      this.activeSubscriptions.clear();
      this.pendingSymbols.clear();

      console.info(
        `[TwelveDataWSManager] Transport opened (${ENDPOINT_REDACTED}, secret=${this.keySource}). Awaiting subscription verification for ${this.desiredSymbols.length} symbol(s)...`
      );

      // Restore all desired subscriptions automatically after connect / reconnect
      this.sendSubscribeFrame(this.desiredSymbols);
      this.startHeartbeatLoop();
      this.scheduleStatusBroadcast();
    });

    socket.addEventListener('message', (ev) => {
      if (this.ws !== socket) return;
      const nowMs = Date.now();
      this.lastServerMessageEpochMs = nowMs;
      this.lastServerMessageUtc = new Date(nowMs).toISOString();

      const raw = String(ev.data ?? '');
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!parsed) return;

      this.handleIncomingMessage(parsed);
    });

    socket.addEventListener('error', (errEv) => {
      if (this.ws !== socket) return;
      const rawMsg =
        (errEv as unknown as { message?: string })?.message ||
        'Twelve Data WebSocket transport error.';
      this.recordError(rawMsg);
      this.scheduleStatusBroadcast();
    });

    socket.addEventListener('close', (closeEv) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.clearTimers();
      this.pendingSymbols.clear();
      this.lastCloseCode = closeEv.code;
      this.lastCloseReason = closeEv.reason
        ? redactTwelveDataSecret(closeEv.reason, this.currentApiKey ?? undefined)
        : `Code ${closeEv.code}`;

      if (this.manualDisconnect) {
        this.wsStatus = 'DISCONNECTED';
        this.scheduleStatusBroadcast();
        return;
      }

      // Check disconnection cause BEFORE scheduling reconnection.
      // Never repeatedly reconnect when authentication fails or the initial handshake is rejected.
      const handshakeRejectedBeforeAuth =
        this.authStatus !== 'AUTHENTICATED' &&
        this.incomingPriceEventCount === 0 &&
        (closeEv.code === 1006 || closeEv.code === 4001 || closeEv.code === 4003);

      if (
        !this.restAuthVerified ||
        this.authStatus === 'AUTHENTICATION_FAILED' ||
        handshakeRejectedBeforeAuth ||
        closeEv.code === 4001 ||
        closeEv.code === 4003 ||
        /apikey|api key|unauthorized|invalid/i.test(this.lastCloseReason)
      ) {
        this.restAuthVerified = false;
        this.wsStatus = 'AUTH_FAILED';
        this.authStatus = 'AUTHENTICATION_FAILED';
        this.recordError(
          `WebSocket closed before authentication succeeded (code=${closeEv.code}, reason=${this.lastCloseReason}). Automatic reconnect halted until REST authentication is verified.`
        );
        this.scheduleStatusBroadcast();
        return;
      }

      this.wsStatus = 'RECONNECTING';
      this.recordError(
        `WebSocket closed unexpectedly (code=${closeEv.code}, reason=${this.lastCloseReason}). Scheduling automatic reconnection.`
      );
      this.scheduleStatusBroadcast();
      this.scheduleReconnect(`close_${closeEv.code}`);
    });
  }

  private startHeartbeatLoop() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);

    this.heartbeatTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

      try {
        this.ws.send(JSON.stringify({ action: 'heartbeat' }));
        this.lastHeartbeatSentUtc = new Date().toISOString();
      } catch (err) {
        this.recordError(
          `Heartbeat send failed: ${err instanceof Error ? err.message : 'unknown error'}`
        );
      }

      // Check for silent dead connection (only if we have active subscriptions expecting ticks/heartbeats)
      if (
        this.lastServerMessageEpochMs &&
        Date.now() - this.lastServerMessageEpochMs > STALE_SOCKET_THRESHOLD_MS
      ) {
        this.recordError(
          `WebSocket heartbeat timeout (no server frame in >${Math.round(
            STALE_SOCKET_THRESHOLD_MS / 1000
          )}s). Reconnecting cleanly.`
        );
        try {
          this.ws.close(4000, 'Heartbeat liveness timeout');
        } catch {
          // Ignore
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private scheduleReconnect(cause: string) {
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) return;
    if (this.manualDisconnect || !this.restAuthVerified) return;
    if (this.wsStatus === 'AUTH_FAILED' || this.wsStatus === 'MISSING_API_KEY') {
      return;
    }
    if (this.reconnectTimer) return;

    this.reconnectAttempts += 1;
    const delayMs = Math.min(MAX_BACKOFF_MS, 2000 * Math.pow(2, Math.min(this.reconnectAttempts - 1, 4)));
    console.warn(
      `[TwelveDataWSManager] Reconnecting in ${delayMs}ms (attempt #${this.reconnectAttempts}, cause=${cause})`
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }

  private sendSubscribeFrame(symbols: string[]) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    // Duplicate subscription prevention: only send symbols not already active or pending
    const toSend = symbols.filter(
      (sym) => !this.activeSubscriptions.has(sym) && !this.pendingSymbols.has(sym)
    );
    if (toSend.length === 0) return;

    for (const sym of toSend) {
      this.pendingSymbols.add(sym);
    }

    try {
      this.ws.send(
        JSON.stringify({
          action: 'subscribe',
          params: {
            symbols: toSend.join(','),
          },
        })
      );
    } catch (err) {
      for (const sym of toSend) {
        this.pendingSymbols.delete(sym);
      }
      this.recordError(
        `Failed to send subscribe frame for ${toSend.join(',')}: ${
          err instanceof Error ? err.message : 'unknown'
        }`
      );
    }
  }

  private sendUnsubscribeFrame(symbols: string[]) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || symbols.length === 0) return;
    try {
      this.ws.send(
        JSON.stringify({
          action: 'unsubscribe',
          params: {
            symbols: symbols.join(','),
          },
        })
      );
    } catch {
      // Ignore transient unsubscribe errors
    }
  }

  private handleIncomingMessage(parsed: Record<string, unknown>) {
    const eventName = typeof parsed.event === 'string' ? parsed.event.toLowerCase() : '';
    const statusStr = typeof parsed.status === 'string' ? parsed.status.toLowerCase() : '';

    if (eventName === 'heartbeat') {
      return;
    }

    if (eventName === 'subscribe-status') {
      const successList = Array.isArray(parsed.success) ? parsed.success : [];
      const failsList = Array.isArray(parsed.fails) ? parsed.fails : [];
      const nowIso = new Date().toISOString();

      for (const item of successList) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const sym = typeof obj.symbol === 'string' ? obj.symbol.toUpperCase() : '';
        if (!sym) continue;
        this.pendingSymbols.delete(sym);
        this.failedSubscriptions.delete(sym);
        const existing = this.activeSubscriptions.get(sym);
        this.activeSubscriptions.set(sym, {
          symbol: sym,
          exchange: typeof obj.exchange === 'string' ? obj.exchange : existing?.exchange ?? null,
          type: typeof obj.type === 'string' ? obj.type : existing?.type ?? null,
          subscribedAtUtc: existing?.subscribedAtUtc ?? nowIso,
          lastPrice: existing?.lastPrice ?? this.latestTicks.get(sym)?.price ?? null,
          lastTimestamp: existing?.lastTimestamp ?? this.latestTicks.get(sym)?.timestamp ?? null,
          lastTimestampUtc:
            existing?.lastTimestampUtc ?? this.latestTicks.get(sym)?.timestampUtc ?? null,
          tickCount: existing?.tickCount ?? 0,
        });
        this.wsStatus = 'CONNECTED';
        this.authStatus = 'AUTHENTICATED';
        this.lastSuccessfulUpdateUtc = nowIso;
      }

      for (const item of failsList) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const sym = typeof obj.symbol === 'string' ? obj.symbol.toUpperCase() : 'UNKNOWN';
        const reason = redactTwelveDataSecret(
          typeof obj.message === 'string'
            ? obj.message
            : typeof obj.reason === 'string'
              ? obj.reason
              : 'Instrument not available on current Twelve Data subscription.',
          this.currentApiKey ?? undefined
        );
        this.pendingSymbols.delete(sym);
        this.activeSubscriptions.delete(sym);
        this.failedSubscriptions.set(sym, {
          symbol: sym,
          reason,
          failedAtUtc: nowIso,
        });
        this.recordError(`Subscription rejected (${sym}): ${reason}`);
        if (/apikey|api key|unauthorized|invalid/i.test(reason)) {
          this.authStatus = 'AUTHENTICATION_FAILED';
        }
      }

      if (statusStr === 'error' && successList.length === 0) {
        const msg =
          typeof parsed.message === 'string'
            ? parsed.message
            : Array.isArray(parsed.messages)
              ? parsed.messages.map(String).join(' | ')
              : 'Subscription error from Twelve Data WebSocket.';
        this.recordError(msg);
        if (/apikey|api key|unauthorized|invalid/i.test(msg)) {
          this.authStatus = 'AUTHENTICATION_FAILED';
          this.wsStatus = 'AUTH_FAILED';
        }
      }

      this.scheduleStatusBroadcast();
      return;
    }

    if (eventName === 'unsubscribe-status') {
      this.scheduleStatusBroadcast();
      return;
    }

    if (eventName === 'price') {
      const sym = typeof parsed.symbol === 'string' ? parsed.symbol.trim().toUpperCase() : '';
      const priceVal = Number(parsed.price);
      if (!sym || !Number.isFinite(priceVal) || priceVal <= 0) return;

      const tsRaw = Number(parsed.timestamp);
      const tsSec = Number.isFinite(tsRaw) && tsRaw > 0 ? tsRaw : Math.floor(Date.now() / 1000);
      const tsMs = tsSec * 1000;
      const tsUtc = new Date(tsMs).toISOString();

      this.wsStatus = 'CONNECTED';
      this.authStatus = 'AUTHENTICATED';
      this.incomingPriceEventCount += 1;
      this.lastReceivedPrice = priceVal;
      this.lastReceivedSymbol = sym;
      this.lastReceivedTimestamp = tsSec;
      this.lastReceivedTimestampUtc = tsUtc;
      this.lastSuccessfulUpdateUtc = new Date().toISOString();

      const activeSub = this.activeSubscriptions.get(sym);
      if (activeSub) {
        activeSub.lastPrice = priceVal;
        activeSub.lastTimestamp = tsSec;
        activeSub.lastTimestampUtc = tsUtc;
        activeSub.tickCount += 1;
      } else {
        this.activeSubscriptions.set(sym, {
          symbol: sym,
          exchange: typeof parsed.exchange === 'string' ? parsed.exchange : null,
          type: typeof parsed.type === 'string' ? parsed.type : null,
          subscribedAtUtc: new Date().toISOString(),
          lastPrice: priceVal,
          lastTimestamp: tsSec,
          lastTimestampUtc: tsUtc,
          tickCount: 1,
        });
      }

      const tickEvent: LivePriceBroadcastEvent = {
        symbol: sym,
        price: priceVal,
        timestamp: tsSec,
        timestampMs: tsMs,
        timestampUtc: tsUtc,
        exchange: typeof parsed.exchange === 'string' ? parsed.exchange : null,
        currency: typeof parsed.currency === 'string' ? parsed.currency : null,
        dayVolume: Number.isFinite(Number(parsed.day_volume)) ? Number(parsed.day_volume) : null,
        provider: 'Twelve Data',
      };

      this.latestTicks.set(sym, tickEvent);
      this.broadcastSse('price', tickEvent);
      return;
    }

    if (statusStr === 'error' || eventName === 'error') {
      const msg =
        typeof parsed.message === 'string'
          ? parsed.message
          : Array.isArray(parsed.messages)
            ? parsed.messages.map(String).join(' | ')
            : JSON.stringify(parsed);
      this.recordError(msg);
      if (/apikey|api key|unauthorized|invalid/i.test(msg)) {
        this.authStatus = 'AUTHENTICATION_FAILED';
        this.wsStatus = 'AUTH_FAILED';
      } else if (/plan|pro|grow|ultra|basic|limit|upgrade/i.test(msg)) {
        if (this.authStatus !== 'AUTHENTICATED') {
          this.authStatus = 'PLAN_RESTRICTED';
        }
      }
      this.scheduleStatusBroadcast();
    }
  }

  /**
   * Controlled subscription manager:
   * - Prevents duplicate subscriptions
   * - Always keeps XAU/USD pinned
   * - Respects MAX_CONCURRENT_WS_SYMBOLS (8) by evicting the oldest non-pinned slot if full
   */
  public subscribeSymbols(rawSymbols: string[]): TwelveDataLiveConnectionSnapshot {
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      this.wsStatus = 'SUSPENDED';
      return this.getSnapshot();
    }
    this.ensureConnected();

    const validSymbols: string[] = [];
    for (const raw of rawSymbols) {
      const norm = normalizeSymbolInput(raw);
      if (norm && !validSymbols.includes(norm)) {
        validSymbols.push(norm);
      }
    }
    if (validSymbols.length === 0) return this.getSnapshot();

    const evicted: string[] = [];
    const newlyAdded: string[] = [];

    for (const sym of validSymbols) {
      // Refresh recency if already in desiredSymbols
      const existingIdx = this.desiredSymbols.indexOf(sym);
      if (existingIdx !== -1) {
        if (sym !== PINNED_PRIMARY_SYMBOL) {
          this.desiredSymbols.splice(existingIdx, 1);
          this.desiredSymbols.push(sym);
        }
        if (!this.activeSubscriptions.has(sym) && !this.pendingSymbols.has(sym)) {
          newlyAdded.push(sym);
        }
        continue;
      }

      // Evict oldest non-pinned symbol if we are at the 8-symbol Basic plan cap
      while (this.desiredSymbols.length >= MAX_CONCURRENT_WS_SYMBOLS) {
        const evictIdx = this.desiredSymbols.findIndex((s) => s !== PINNED_PRIMARY_SYMBOL);
        if (evictIdx === -1) break;
        const [removed] = this.desiredSymbols.splice(evictIdx, 1);
        evicted.push(removed);
        this.activeSubscriptions.delete(removed);
        this.pendingSymbols.delete(removed);
      }

      this.desiredSymbols.push(sym);
      newlyAdded.push(sym);
    }

    if (evicted.length > 0) {
      this.sendUnsubscribeFrame(evicted);
    }
    if (newlyAdded.length > 0) {
      this.sendSubscribeFrame(newlyAdded);
    }

    this.scheduleStatusBroadcast();
    return this.getSnapshot();
  }

  public unsubscribeSymbols(rawSymbols: string[]): TwelveDataLiveConnectionSnapshot {
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      this.wsStatus = 'SUSPENDED';
      return this.getSnapshot();
    }
    const toRemove: string[] = [];
    for (const raw of rawSymbols) {
      const norm = normalizeSymbolInput(raw);
      if (!norm || norm === PINNED_PRIMARY_SYMBOL) continue;
      const idx = this.desiredSymbols.indexOf(norm);
      if (idx !== -1) {
        this.desiredSymbols.splice(idx, 1);
      }
      this.activeSubscriptions.delete(norm);
      this.pendingSymbols.delete(norm);
      toRemove.push(norm);
    }
    if (toRemove.length > 0) {
      this.sendUnsubscribeFrame(toRemove);
      this.scheduleStatusBroadcast();
    }
    return this.getSnapshot();
  }

  public getLatestLiveTick(symbol: string): LivePriceBroadcastEvent | null {
    if (TWELVE_DATA_WEBSOCKET_SUSPENDED) {
      return null;
    }
    return this.latestTicks.get(symbol.trim().toUpperCase()) ?? null;
  }

  public getSnapshot(): TwelveDataLiveConnectionSnapshot {
    const restSnap = getTwelveDataProviderSnapshot();
    return {
      provider: 'Twelve Data',
      restStatus: restSnap,
      wsStatus: TWELVE_DATA_WEBSOCKET_SUSPENDED ? 'SUSPENDED' : this.wsStatus,
      authStatus: this.authStatus,
      keyConfigured: restSnap.keyConfigured,
      keySource: this.keySource,
      endpointRedacted: ENDPOINT_REDACTED,
      activeSubscriptions: Array.from(this.activeSubscriptions.values()),
      failedSubscriptions: Array.from(this.failedSubscriptions.values()),
      desiredSymbols: [...this.desiredSymbols],
      maxConcurrentSymbols: MAX_CONCURRENT_WS_SYMBOLS,
      lastReceivedPrice: this.lastReceivedPrice,
      lastReceivedSymbol: this.lastReceivedSymbol,
      lastReceivedTimestamp: this.lastReceivedTimestamp,
      lastReceivedTimestampUtc: this.lastReceivedTimestampUtc,
      lastSuccessfulUpdateUtc:
        this.lastSuccessfulUpdateUtc ?? restSnap.lastSuccessfulUpdateUtc,
      incomingPriceEventCount: this.incomingPriceEventCount,
      reconnectAttempts: this.reconnectAttempts,
      lastHeartbeatSentUtc: this.lastHeartbeatSentUtc,
      lastServerMessageUtc: this.lastServerMessageUtc,
      lastCloseCode: this.lastCloseCode,
      lastCloseReason: this.lastCloseReason,
      connectedSseClients: this.sseClients.size,
      errors: [...this.errors],
      snapshotAtUtc: new Date().toISOString(),
    };
  }

  private scheduleStatusBroadcast() {
    if (this.statusBroadcastTimer) return;
    this.statusBroadcastTimer = setTimeout(() => {
      this.statusBroadcastTimer = null;
      this.broadcastSse('status', this.getSnapshot());
    }, 120);
  }

  private broadcastSse(eventType: 'price' | 'status', payload: unknown) {
    if (this.sseClients.size === 0) return;
    const frame = `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(frame);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  public registerSseClient(req: Request, res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    this.sseClients.add(res);
    this.ensureConnected();

    // Send immediate status + any latest cached live ticks so the client hydrates instantly
    res.write(`event: status\ndata: ${JSON.stringify(this.getSnapshot())}\n\n`);
    for (const tick of this.latestTicks.values()) {
      res.write(`event: price\ndata: ${JSON.stringify(tick)}\n\n`);
    }

    const keepAlive = setInterval(() => {
      try {
        res.write(`: keepalive ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepAlive);
        this.sseClients.delete(res);
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      this.sseClients.delete(res);
    });
  }
}

export const twelveDataWsManager = new TwelveDataWebSocketManager();

import {
  ANALYTICAL_PARAMETER_VERSION,
  type AnalysisContextMeta,
} from '../engine/intelligence/types';
import { runXauTechnicalAnalysis, type XauAnalysisInput } from '../engine/xauTechnicalAnalysisEngine';
import type { XauTechnicalAnalysisReport } from '../types/argon';

// LRU Cache (max 16 entries) keyed by exact candle counts, completion flags, latest candle timestamps/OHLC,
// provider attribution, versioned analytical parameters, manual-level hash, live price, feed status, and news hash
const MAX_LRU_ENTRIES = 16;
const lruCache = new Map<string, XauTechnicalAnalysisReport>();

function buildCacheKey(input: XauAnalysisInput, context: AnalysisContextMeta): string {
  const h4Candles = Array.isArray(input.h4Candles) ? input.h4Candles : [];
  const h1Candles = Array.isArray(input.h1Candles) ? input.h1Candles : [];
  const m30Candles = Array.isArray(input.m30Candles) ? input.m30Candles : [];
  const m15Candles = Array.isArray(input.m15Candles) ? input.m15Candles : [];
  const m5Candles = Array.isArray(input.m5Candles) ? input.m5Candles : [];
  const d1Candles = Array.isArray(input.d1Candles) ? input.d1Candles : [];
  const w1Candles = Array.isArray(input.w1Candles) ? input.w1Candles : [];
  const newsArr = Array.isArray(input.news) ? input.news : [];

  const lastH4 = h4Candles[h4Candles.length - 1];
  const lastH1 = h1Candles[h1Candles.length - 1];
  const lastM30 = m30Candles[m30Candles.length - 1];
  const lastM15 = m15Candles[m15Candles.length - 1];
  const lastM5 = m5Candles[m5Candles.length - 1];
  const lastD1 = d1Candles[d1Candles.length - 1];
  const lastW1 = w1Candles[w1Candles.length - 1];
  const confirmedH4Count = h4Candles.filter((c) => c?.isComplete === true).length;
  const newsSig = newsArr
    .slice(0, 6)
    .map((n) => n?.id ?? '')
    .join('|');
  const riskSig = input.riskSettings
    ? `${input.riskSettings.accountBalance}:${input.riskSettings.accountEquity ?? ''}:${input.riskSettings.riskPercent}:${input.riskSettings.maxDailyDrawdownPercent}:${input.riskSettings.externalOpenPositionsCount ?? 0}:${input.riskSettings.externalOpenRiskUsd ?? 0}`
    : 'norisk';
  const specSig = input.brokerSpec
    ? `${input.brokerSpec.verifiedByUser}:${input.brokerSpec.contractSize ?? ''}:${input.brokerSpec.tickValue ?? ''}:${input.brokerSpec.updatedAtUtc}`
    : 'nospec';
  const strategySig =
    input.activeStrategy && 'deploymentId' in input.activeStrategy
      ? `${input.activeStrategy.deploymentId}:${input.activeStrategy.strategyId}:${input.activeStrategy.strategyVersion}:${input.activeStrategy.rulesSnapshot.minRiskReward}:${input.activeStrategy.rulesSnapshot.targetRMultiple}:${input.activeStrategy.rulesSnapshot.emaFastPeriod}/${input.activeStrategy.rulesSnapshot.emaSlowPeriod}:${input.activeStrategy.rulesSnapshot.stopLossAtrBuffer}`
      : context.activeStrategySignature ?? 'v0_default';
  const previewSig = input.previewStrategy
    ? `${input.previewStrategy.id}:${input.previewStrategy.version}:${input.previewStrategy.rules.minRiskReward}:${input.previewStrategy.rules.targetRMultiple}`
    : 'nopreview';
  const pendingSig = Array.isArray(input.externalPendingOrders)
    ? input.externalPendingOrders
        .map((o) => `${o.id}:${o.active}:${o.orderType}:${o.entryPrice}:${o.stopLoss}:${o.lotSize ?? ''}:${o.lotSizeVerified}`)
        .join('|')
    : 'nopending';
  const openCount = Array.isArray(input.openTrades) ? input.openTrades.length : 0;
  return [
    context.parameterVersion || ANALYTICAL_PARAMETER_VERSION,
    context.manualLevelsVersion,
    context.newsDataVersion,
    strategySig,
    previewSig,
    input.opportunityMode ?? 'AGGRESSIVE',
    pendingSig,
    input.engineMode ?? 'SHADOW',
    context.symbol,
    context.timeframe,
    context.primaryProvider,
    input.primaryTimeframe ?? 'D1',
    input.instrument.currentPrice.toFixed(input.instrument.decimalPlaces),
    input.connectionState.status,
    riskSig,
    specSig,
    openCount,
    h4Candles.length,
    confirmedH4Count,
    lastH4
      ? `${lastH4.timestamp}:${lastH4.open}:${lastH4.high}:${lastH4.low}:${lastH4.close}:${String(lastH4.isComplete)}`
      : '0',
    h1Candles.length,
    lastH1 ? `${lastH1.timestamp}:${lastH1.close}:${String(lastH1.isComplete)}` : '0',
    m30Candles.length,
    lastM30 ? `${lastM30.timestamp}:${lastM30.close}` : '0',
    m15Candles.length,
    lastM15 ? `${lastM15.timestamp}:${lastM15.close}:${String(lastM15.isComplete)}` : '0',
    m5Candles.length,
    lastM5 ? `${lastM5.timestamp}:${lastM5.close}` : '0',
    d1Candles.length,
    lastD1 ? `${lastD1.timestamp}:${lastD1.close}:${String(lastD1.isComplete)}` : '0',
    w1Candles.length,
    lastW1 ? `${lastW1.timestamp}:${lastW1.close}:${String(lastW1.isComplete)}` : '0',
    newsSig,
  ].join('::');
}

export interface WorkerRequest {
  requestId: number;
  context: AnalysisContextMeta;
  payload: XauAnalysisInput;
}

export interface WorkerResponse {
  requestId: number;
  context: AnalysisContextMeta;
  report: XauTechnicalAnalysisReport;
  cacheHit: boolean;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  if (!event.data || !event.data.context || !event.data.payload) {
    return;
  }
  const { requestId, context, payload } = event.data;
  const normalizedPayload: XauAnalysisInput = {
    ...payload,
    h4Candles: Array.isArray(payload.h4Candles) ? payload.h4Candles : [],
    h1Candles: Array.isArray(payload.h1Candles) ? payload.h1Candles : [],
    m30Candles: Array.isArray(payload.m30Candles) ? payload.m30Candles : [],
    m15Candles: Array.isArray(payload.m15Candles) ? payload.m15Candles : [],
    m5Candles: Array.isArray(payload.m5Candles) ? payload.m5Candles : [],
    d1Candles: Array.isArray(payload.d1Candles) ? payload.d1Candles : [],
    w1Candles: Array.isArray(payload.w1Candles) ? payload.w1Candles : [],
    predefinedSR: Array.isArray(payload.predefinedSR) ? payload.predefinedSR : [],
    manualSRLevels: Array.isArray(payload.manualSRLevels) ? payload.manualSRLevels : [],
    news: Array.isArray(payload.news) ? payload.news : [],
  };

  const key = buildCacheKey(normalizedPayload, context);
  const cached = lruCache.get(key);
  if (cached) {
    // Refresh LRU recency and stamp fresh context metadata without mutating frozen sub-objects
    lruCache.delete(key);
    lruCache.set(key, cached);
    const response: WorkerResponse = {
      requestId,
      context,
      report: cached.intelligence
        ? {
            ...cached,
            intelligence: {
              ...cached.intelligence,
              context,
            },
          }
        : cached,
      cacheHit: true,
    };
    self.postMessage(response);
    return;
  }

  const report = runXauTechnicalAnalysis({
    ...normalizedPayload,
    analysisContext: context,
  });
  lruCache.set(key, report);
  if (lruCache.size > MAX_LRU_ENTRIES) {
    const oldestKey = lruCache.keys().next().value;
    if (oldestKey !== undefined) {
      lruCache.delete(oldestKey);
    }
  }

  const response: WorkerResponse = {
    requestId,
    context,
    report,
    cacheHit: false,
  };
  self.postMessage(response);
};

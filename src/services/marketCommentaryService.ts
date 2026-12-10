import type {
  AiMarketCommentaryResponse,
  Phase3IntelligenceSnapshot,
} from '../engine/intelligence/types';
import type { XauTechnicalAnalysisReport } from '../types/argon';
import {
  NARRATIVE_ENGINE_VERSION,
  buildNarrativeInputVersionKey,
  clearNarrativeCache,
  generateMarketNarrative,
  getCachedNarrative,
  validateNarrativeInputs,
} from './narrativeEngine';

export interface MarketCommentaryRequestOptions {
  readonly report: XauTechnicalAnalysisReport;
  readonly forceRefresh?: boolean;
}

/**
 * Builds a compact, strictly grounded snapshot from Modules 1–6 outputs
 * (including true timeframe provenance, indicator readiness, 4-tier S&R,
 * M30/MTF, and filtered gold/macro news).
 */
export function buildCompactCommentaryPayload(report: XauTechnicalAnalysisReport): {
  symbol: string;
  timeframe: string;
  fingerprint: string;
  snapshot: Record<string, unknown>;
} {
  const intel: Phase3IntelligenceSnapshot | undefined = report.intelligence;
  const ms = intel?.marketStructure;
  const sr = intel?.supportResistance;
  const liq = intel?.liquidity;
  const amd = intel?.amd;
  const mtf = intel?.multiTimeframe;
  const ts = intel?.tradeSetup;

  const symbol = ts?.symbol ?? ms?.symbol ?? report.symbol ?? 'XAU/USD';
  const timeframe =
    intel?.provenance?.sourceTimeframe ??
    ts?.timeframe ??
    ms?.timeframe ??
    report.primaryTimeframe ??
    'D1';
  const fingerprint = ts?.snapshotFingerprint ?? `${symbol}_${timeframe}_v1`;

  const lastSwingHigh = ms
    ? [...ms.swings].reverse().find((s) => s.side === 'HIGH') ?? null
    : null;
  const lastSwingLow = ms
    ? [...ms.swings].reverse().find((s) => s.side === 'LOW') ?? null
    : null;

  const snapshot: Record<string, unknown> = {
    meta: {
      symbol,
      sourceTimeframe: timeframe,
      currentPrice: report.currentPrice,
      provider: intel?.provenance?.provider ?? report.primarySourceProvider,
      lastCandleTimestampUtc: intel?.provenance?.lastCandleTimestampUtc ?? null,
      confirmedCandleCount: intel?.provenance?.confirmedCandleCount ?? ms?.confirmedCandleCount ?? 0,
      availabilityStatus: intel?.provenance?.availabilityStatus ?? 'LOADED',
      h4UnavailableNotice: mtf?.h4UnavailableNotice ?? null,
      dataFreshness: report.marketSnapshot?.price.status ?? report.dataReliabilityNote,
      dataReliabilityNote: report.dataReliabilityNote,
      generatedAtUtc: intel?.generatedAtUtc ?? new Date().toISOString(),
    },
    indicatorReadiness: intel?.indicatorReadiness ?? null,
    unifiedSR: intel?.unifiedSR ?? null,
    module1MarketStructure: ms
      ? {
          sourceTimeframe: ms.timeframe,
          confirmedBias: ms.confirmedBias,
          regime: ms.regime,
          summaryLabel: ms.summaryLabel,
          reasoning: ms.reasoning,
          confirmedCandleCount: ms.confirmedCandleCount,
          confirmedSwingsCount: ms.swings.length,
          lastConfirmedSwingHigh: lastSwingHigh
            ? {
                price: lastSwingHigh.price,
                classification: lastSwingHigh.classification,
                timestampUtc: lastSwingHigh.datetimeUtc,
              }
            : null,
          lastConfirmedSwingLow: lastSwingLow
            ? {
                price: lastSwingLow.price,
                classification: lastSwingLow.classification,
                timestampUtc: lastSwingLow.datetimeUtc,
              }
            : null,
          latestEvent: ms.latestEvent
            ? {
                type: ms.latestEvent.type,
                brokenPrice: ms.latestEvent.brokenPrice,
                breakClosePrice: ms.latestEvent.breakClosePrice,
                timestampUtc: ms.latestEvent.datetimeUtc,
              }
            : null,
          developing: ms.developing,
        }
      : null,
    module2SupportResistance: sr
      ? {
          sourceTimeframe: sr.timeframe,
          atr14Used: sr.atr14Used,
          autoZonesCount: sr.autoZones.length,
          manualLevelsCount: sr.manualLevels.length,
          nearestSupport: sr.nearestSupport
            ? {
                zoneLow: sr.nearestSupport.zoneLow,
                zoneHigh: sr.nearestSupport.zoneHigh,
                centerPrice: sr.nearestSupport.centerPrice,
                strengthLabel: sr.nearestSupport.strengthLabel,
                status: sr.nearestSupport.status,
                visitCount: sr.nearestSupport.visitCount,
                retestCount: sr.nearestSupport.retestCount,
              }
            : null,
          nearestResistance: sr.nearestResistance
            ? {
                zoneLow: sr.nearestResistance.zoneLow,
                zoneHigh: sr.nearestResistance.zoneHigh,
                centerPrice: sr.nearestResistance.centerPrice,
                strengthLabel: sr.nearestResistance.strengthLabel,
                status: sr.nearestResistance.status,
                visitCount: sr.nearestResistance.visitCount,
                retestCount: sr.nearestResistance.retestCount,
              }
            : null,
          manualLevels: sr.manualLevels.slice(0, 6).map((m) => ({
            label: m.label,
            price: m.price,
            type: m.type,
          })),
        }
      : null,
    module3Liquidity: liq
      ? {
          sourceTimeframe: liq.primaryTimeframe,
          totalPools: liq.pools.length,
          eqhCount: liq.eqhPools.length,
          eqlCount: liq.eqlPools.length,
          nearestOverheadBsl: liq.nearestOverheadBsl
            ? {
                price: liq.nearestOverheadBsl.price,
                kind: liq.nearestOverheadBsl.kind,
                status: liq.nearestOverheadBsl.status,
                clusterSpread: liq.nearestOverheadBsl.clusterSpread,
              }
            : null,
          nearestUnderlyingSsl: liq.nearestUnderlyingSsl
            ? {
                price: liq.nearestUnderlyingSsl.price,
                kind: liq.nearestUnderlyingSsl.kind,
                status: liq.nearestUnderlyingSsl.status,
                clusterSpread: liq.nearestUnderlyingSsl.clusterSpread,
              }
            : null,
          recentSweepEvents: liq.sweepEvents.slice(-4).map((e) => ({
            classification: e.classification,
            kind: e.kind,
            side: e.side,
            originalLiquidityPrice: e.originalLiquidityPrice,
            sweepDepthAtr: e.sweepDepthAtr,
            candleTimestampUtc: e.candleTimestampUtc,
          })),
          breakCandidatesCount: liq.breakCandidates.length,
          previousDay: {
            status: liq.previousDay.status,
            high: liq.previousDay.high,
            low: liq.previousDay.low,
          },
          previousWeek: {
            status: liq.previousWeek.status,
            high: liq.previousWeek.high,
            low: liq.previousWeek.low,
          },
          clusteringStats: liq.clusteringStats,
        }
      : null,
    module4Amd: amd
      ? {
          sourceTimeframe: amd.timeframe,
          classification: amd.classification,
          evidenceQuality: amd.evidenceQuality,
          directionalInterpretation: amd.directionalInterpretation,
          rangeBounds: amd.rangeBounds,
          involvedLiquidityEvent: amd.involvedLiquidityEvent,
          summary: amd.summary,
          supportingEvidence: amd.supportingEvidence,
          invalidatingConditions: amd.invalidatingConditions,
          nextEventToWatch: amd.nextEventToWatch,
        }
      : null,
    module5MultiTimeframe: mtf
      ? {
          coverageStatus: mtf.coverageStatus,
          h4UnavailableNotice: mtf.h4UnavailableNotice,
          loadedCoreTimeframes: mtf.loadedCoreTimeframes,
          missingCoreTimeframes: mtf.missingCoreTimeframes,
          alignmentBias: mtf.alignmentBias,
          dominantTimeframe: mtf.dominantTimeframe,
          interactionSummary: mtf.interactionSummary,
          conflictNotes: mtf.conflictNotes,
          entryConfirmationNeeded: mtf.entryConfirmationNeeded,
          frames: {
            D1: mtf.frames.D1,
            H4: mtf.frames.H4,
            H1: mtf.frames.H1,
            M30: mtf.frames.M30,
            M15: mtf.frames.M15,
            M5: mtf.frames.M5,
          },
        }
      : null,
    module6TradeSetup: ts
      ? {
          sourceTimeframe: ts.timeframe,
          decision: ts.decision,
          decisionLabel: ts.decisionLabel,
          opportunityStatus: ts.opportunityStatus,
          preferredDirection: ts.preferredDirection,
          decisionRationale: ts.decisionRationale,
          confluence: ts.confluence,
          bullishScenario: ts.bullishScenario,
          bearishScenario: ts.bearishScenario,
          comparison: ts.comparison,
          riskAssessment: ts.riskAssessment,
          newsRisk: ts.newsRisk,
          nextMoveToWatch: ts.nextMoveToWatch,
          invalidationSummary: ts.invalidationSummary,
          stageBriefs: ts.stageBriefs,
        }
      : null,
  };

  return { symbol, timeframe, fingerprint, snapshot };
}

export {
  NARRATIVE_ENGINE_VERSION,
  buildNarrativeInputVersionKey,
  clearNarrativeCache,
  generateMarketNarrative,
  getCachedNarrative,
  validateNarrativeInputs,
};

/**
 * Rule-based local deterministic narrative generator (0 external AI calls).
 * Delegates directly to the dedicated Rule-Based Market Narrative Engine
 * (src/services/narrativeEngine.ts), strictly consuming read-only Modules 1–6 outputs.
 */
export function buildLocalDeterministicCommentary(
  report: XauTechnicalAnalysisReport,
  fallbackReason?: string | null
): AiMarketCommentaryResponse {
  return generateMarketNarrative(report, {
    forceRefresh: false,
    fallbackNotice: fallbackReason ?? null,
  });
}

export async function fetchAiMarketCommentary(
  options: MarketCommentaryRequestOptions
): Promise<AiMarketCommentaryResponse> {
  return generateMarketNarrative(options.report, {
    forceRefresh: Boolean(options.forceRefresh),
  });
}

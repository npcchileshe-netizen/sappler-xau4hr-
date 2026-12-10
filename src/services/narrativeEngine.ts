/**
 * Zero-Cost Rule-Based Market Narrative Generation Engine (`src/services/narrativeEngine.ts`)
 *
 * Operates 100% locally in deterministic TypeScript with zero external AI APIs,
 * zero API costs, and complete offline continuity once analytical data is loaded.
 *
 * Architectural contract:
 * - Read-only consumer of verified outputs from Modules 1–6, News Risk, Provenance,
 *   Indicator Readiness, Unified 4-Tier S&R, and Shadow Engine Reconciliation.
 * - Never recalculates technical indicators, swings, zones, liquidity, or trade decisions.
 * - Never fabricates prices, candles, indicators, liquidity sweeps, or economic events.
 * - Enforces strict source-timeframe attribution (never describes D1 evidence as H4).
 * - Produces two distinct, non-duplicative explanation depths per module:
 *     * Level 1 (Brief): 2–4 sentences (what is happening, why it matters, what to watch next).
 *     * Level 2 (Detailed): ~150–180 words (supporting evidence, conflicting signals, market
 *       implications, confirmation requirements, invalidation rules, and next development).
 * - Caches outputs against a composite input-version key so stale narratives never persist.
 */

import type {
  AiLearningNote,
  AiMarketCommentaryResponse,
  AiStageNarrative,
  AmdAnalysis,
  AutoSRZone,
  DirectionalSetupScenario,
  LiquidityAnalysis,
  LiquiditySweepEvent,
  MarketStructureAnalysis,
  MtfSingleFrameSummary,
  MtfTimeframeCode,
  MultiTimeframeAnalysis,
  NarrativeIntegrityReport,
  NewsRiskAssessment,
  Phase3IntelligenceSnapshot,
  SupportResistanceAnalysis,
  TradeSetupEvaluation,
  UnifiedSRHierarchy,
  UnifiedTenPointSummary,
} from '../engine/intelligence/types';
import type {
  MarketBias,
  TimeframeCode,
  XauTechnicalAnalysisReport,
} from '../types/argon';

export const NARRATIVE_ENGINE_VERSION = '2.0.0-zero-cost-rules';
const MAX_CACHE_ENTRIES = 32;

export interface NarrativeGenerationOptions {
  readonly forceRefresh?: boolean;
  readonly decimalPlaces?: number;
  readonly fallbackNotice?: string | null;
}

const narrativeCache = new Map<string, AiMarketCommentaryResponse>();

// ============================================================================
// DETERMINISTIC HASH & CONDITIONAL SENTENCE TEMPLATE UTILITIES
// ============================================================================

function fnv1aHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function pickVariant(seedKey: string, variants: ReadonlyArray<string>): string {
  if (variants.length === 0) return '';
  if (variants.length === 1) return variants[0];
  const idx = fnv1aHash(seedKey) % variants.length;
  return variants[idx];
}

function fmtPrice(value: number | null | undefined, dp = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'unavailable';
  return value.toFixed(dp);
}

function fmtZone(low: number | null | undefined, high: number | null | undefined, dp = 2): string {
  if (
    low === null ||
    low === undefined ||
    high === null ||
    high === undefined ||
    !Number.isFinite(low) ||
    !Number.isFinite(high)
  ) {
    return 'unavailable';
  }
  const min = Math.min(low, high);
  const max = Math.max(low, high);
  if (Math.abs(max - min) < Math.pow(10, -dp) * 0.5) {
    return fmtPrice(min, dp);
  }
  return `${fmtPrice(min, dp)}–${fmtPrice(max, dp)}`;
}

function tfLabel(tf: TimeframeCode | MtfTimeframeCode): string {
  switch (tf) {
    case 'D1':
      return 'daily (D1)';
    case 'H4':
      return '4-hour (H4)';
    case 'H1':
      return '1-hour (H1)';
    case 'M30':
      return '30-minute (M30)';
    case 'M15':
      return '15-minute (M15)';
    case 'M5':
      return '5-minute (M5)';
    default:
      return String(tf);
  }
}

function assetDisplayName(symbol: string): string {
  if (symbol.toUpperCase() === 'XAU/USD') return 'Gold (XAU/USD)';
  if (symbol.toUpperCase() === 'XAG/USD') return 'Silver (XAG/USD)';
  return symbol;
}

function formatList(items: ReadonlyArray<string>): string {
  const clean = items.filter((item) => item.trim().length > 0);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')}, and ${clean[clean.length - 1]}`;
}

function cleanSentence(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function joinSentences(parts: ReadonlyArray<string | null | undefined>): string {
  return parts
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .map((p) => {
      const trimmed = cleanSentence(p);
      return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
    })
    .join(' ');
}

function firstSentence(text: string | null | undefined): string {
  if (!text) return '';
  const cleaned = cleanSentence(text);
  const match = cleaned.match(/^.+?[.!?](?:\s|$)/);
  return match ? match[0].trim() : cleaned;
}

function inferDecimalPlaces(report: XauTechnicalAnalysisReport, override?: number): number {
  if (typeof override === 'number' && Number.isInteger(override) && override >= 0 && override <= 6) {
    return override;
  }
  const fromSr = report.intelligence?.supportResistance?.precisionConfig?.displayDecimalPlaces;
  if (typeof fromSr === 'number' && Number.isInteger(fromSr)) return fromSr;
  const fromLiq = report.intelligence?.liquidity?.precisionConfig?.displayDecimalPlaces;
  if (typeof fromLiq === 'number' && Number.isInteger(fromLiq)) return fromLiq;
  const sym = (report.symbol || '').toUpperCase();
  if (sym.includes('JPY')) return 3;
  if (sym.includes('EUR') || sym.includes('GBP')) return 4;
  return 2;
}

// ============================================================================
// VERSIONING & CACHE MANAGEMENT
// ============================================================================

export function buildNarrativeInputVersionKey(report: XauTechnicalAnalysisReport): string {
  const intel = report.intelligence;
  const ts = intel?.tradeSetup;
  const ms = intel?.marketStructure;
  const mtf = intel?.multiTimeframe;
  const sr = intel?.supportResistance;
  const liq = intel?.liquidity;
  const amd = intel?.amd;
  const shadow = intel?.shadowComparison;

  const sourceTf =
    intel?.provenance?.sourceTimeframe ??
    ts?.timeframe ??
    ms?.timeframe ??
    report.primaryTimeframe ??
    'D1';

  const parts = [
    NARRATIVE_ENGINE_VERSION,
    report.symbol || 'XAU/USD',
    sourceTf,
    ts?.snapshotFingerprint ?? 'no_fp',
    intel?.context?.ohlcFingerprint ?? 'no_ohlc',
    intel?.context?.manualLevelsVersion ?? `m${sr?.manualLevels.length ?? 0}`,
    intel?.context?.newsDataVersion ?? `n${ts?.newsRisk?.scheduledEvents.length ?? 0}_${ts?.newsRisk?.newsUnavailableBanner ? 1 : 0}`,
    report.generatedAtUtc || intel?.generatedAtUtc || 'no_ts',
    Number.isFinite(report.currentPrice) ? report.currentPrice.toFixed(4) : 'nan',
    report.isDataReliable ? 'rel1' : 'rel0',
    ms?.regime ?? 'no_ms',
    ms?.confirmedBias ?? 'no_bias',
    ms?.developing?.status ?? 'no_dev',
    amd?.classification ?? 'no_amd',
    mtf?.coverageStatus ?? 'no_mtf',
    (mtf?.loadedCoreTimeframes ?? []).join('-'),
    ts?.decision ?? report.finalOutlook.primaryDecision,
    ts?.opportunityStatus ?? 'no_opp',
    String(ts?.confluence?.passedCount ?? 0),
    String(liq?.sweepEvents.length ?? 0),
    String(liq?.developingCandidates.length ?? 0),
    String(shadow?.materialDiscrepancyCount ?? shadow?.discrepancyCount ?? 0),
  ];

  const raw = parts.join('|');
  return `nv2_${fnv1aHash(raw).toString(16)}_${sourceTf}`;
}

export function getCachedNarrative(inputVersionKey: string): AiMarketCommentaryResponse | null {
  return narrativeCache.get(inputVersionKey) ?? null;
}

export function clearNarrativeCache(): void {
  narrativeCache.clear();
}

// ============================================================================
// DATA INTEGRITY VALIDATION GATE (SECTION 12)
// ============================================================================

export function validateNarrativeInputs(
  report: XauTechnicalAnalysisReport
): NarrativeIntegrityReport {
  const intel = report.intelligence;
  const ms = intel?.marketStructure;
  const sr = intel?.supportResistance;
  const liq = intel?.liquidity;
  const amd = intel?.amd;
  const mtf = intel?.multiTimeframe;
  const ts = intel?.tradeSetup;
  const indReady = intel?.indicatorReadiness;
  const shadow = intel?.shadowComparison;

  const symbol = ts?.symbol ?? ms?.symbol ?? report.symbol ?? 'XAU/USD';
  const sourceTimeframe: TimeframeCode =
    intel?.provenance?.sourceTimeframe ??
    ts?.timeframe ??
    ms?.timeframe ??
    report.primaryTimeframe ??
    'D1';
  const provider =
    intel?.provenance?.provider ??
    ms?.provider ??
    report.primarySourceProvider ??
    'UNKNOWN';
  const confirmedCandleCount =
    intel?.provenance?.confirmedCandleCount ?? ms?.confirmedCandleCount ?? 0;
  const availabilityStatus =
    intel?.provenance?.availabilityStatus ??
    (confirmedCandleCount > 0 ? 'LOADED' : 'UNAVAILABLE');
  const dataFreshness =
    report.marketSnapshot?.price?.status ??
    (report.isDataReliable ? 'LIVE_VERIFIED' : 'DEGRADED_OR_CACHED');
  const analysisTimestampUtc =
    intel?.generatedAtUtc ?? report.generatedAtUtc ?? new Date().toISOString();

  const ema20Readiness =
    indReady?.ema20?.readiness ?? ms?.indicatorReadiness?.ema20?.readiness ?? 'UNAVAILABLE';
  const ema50Readiness =
    indReady?.ema50?.readiness ?? ms?.indicatorReadiness?.ema50?.readiness ?? 'UNAVAILABLE';
  const atr14Readiness =
    indReady?.atr14?.readiness ?? ms?.indicatorReadiness?.atr14?.readiness ?? 'UNAVAILABLE';
  const volumeReadiness =
    ms?.indicatorReadiness?.volume?.classification ??
    (indReady?.volume?.readiness === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'TICK_VOLUME');

  const coreFrames: ReadonlyArray<MtfTimeframeCode> = ['D1', 'H4', 'H1', 'M15'];
  const unloadedTimeframes: MtfTimeframeCode[] = mtf
    ? coreFrames.filter((tf) => mtf.frames[tf]?.status !== 'LOADED')
    : ['D1', 'H4', 'H1', 'M15'];

  const developingModules: string[] = [];
  if (ms && ms.developing.status !== 'NONE') {
    developingModules.push(`Market Structure (${ms.developing.status.replace(/_/g, ' ').toLowerCase()})`);
  }
  if (liq && (liq.developingCandidates.length > 0 || liq.breakCandidates.length > 0)) {
    developingModules.push('Liquidity (unconfirmed sweep or break candidate active)');
  }
  if (amd && amd.classification === 'POTENTIAL_MANIPULATION') {
    developingModules.push('AMD (potential manipulation awaiting displacement)');
  }
  if (ts && ts.opportunityStatus === 'DEVELOPING') {
    developingModules.push('Trade Setup (awaiting entry confirmation)');
  }

  const engineDisagreements: string[] = [];
  if (shadow && Array.isArray(shadow.discrepancies)) {
    for (const d of shadow.discrepancies) {
      if (d.severity === 'MATERIAL' || d.severity === 'MODERATE') {
        engineDisagreements.push(
          `${d.field.replace(/_/g, ' ')}: legacy reads ${d.legacyValue} whereas Phase 3 reads ${d.intelligenceValue} (${d.rationale})`
        );
      }
    }
  }

  const limitations: string[] = [];
  if (!report.isDataReliable) {
    limitations.push(
      report.dataReliabilityNote || 'Underlying market feed is currently degraded or partially cached.'
    );
  }
  if (mtf?.h4UnavailableNotice) {
    limitations.push(mtf.h4UnavailableNotice);
  }
  if (ema50Readiness === 'WARMING_UP' || ema50Readiness === 'INSUFFICIENT_HISTORY') {
    limitations.push(
      `EMA50 on ${sourceTimeframe} is ${ema50Readiness.replace(/_/g, ' ').toLowerCase()} and not yet fully matured.`
    );
  }
  if (ema20Readiness === 'WARMING_UP' || ema20Readiness === 'INSUFFICIENT_HISTORY') {
    limitations.push(
      `EMA20 on ${sourceTimeframe} is ${ema20Readiness.replace(/_/g, ' ').toLowerCase()}.`
    );
  }
  if (atr14Readiness === 'WARMING_UP' || atr14Readiness === 'INSUFFICIENT_HISTORY') {
    limitations.push(
      `ATR14 on ${sourceTimeframe} is ${atr14Readiness.replace(/_/g, ' ').toLowerCase()}.`
    );
  }
  if (volumeReadiness === 'UNAVAILABLE') {
    limitations.push(
      'OTC spot volume is unavailable from the data provider and is never treated as breakout confirmation.'
    );
  }
  if (unloadedTimeframes.length > 0) {
    limitations.push(
      `Unloaded timeframes (${unloadedTimeframes.join(', ')}) are excluded from bias calculations and never inherited.`
    );
  }
  if (ts?.newsRisk?.newsUnavailableBanner) {
    limitations.push(
      'Verified gold and US macro news feeds are currently unavailable; consult an institutional calendar externally.'
    );
  }
  if (!sr || sr.autoZones.length === 0) {
    limitations.push(`No verified auto-detected support/resistance zones are loaded on ${sourceTimeframe}.`);
  }

  const isValid = Boolean(
    symbol &&
      sourceTimeframe &&
      Number.isFinite(report.currentPrice) &&
      report.currentPrice > 0 &&
      confirmedCandleCount > 0 &&
      intel &&
      ms
  );

  return {
    isValid,
    symbol,
    sourceTimeframe,
    provider,
    dataFreshness,
    isDataReliable: report.isDataReliable,
    analysisTimestampUtc,
    confirmedCandleCount,
    availabilityStatus,
    ema20Readiness,
    ema50Readiness,
    atr14Readiness,
    volumeReadiness,
    unloadedTimeframes,
    developingModules,
    engineDisagreements,
    limitations,
  };
}

// ============================================================================
// HELPER: DETECT SETUP INVALIDATION STATE
// ============================================================================

function isSetupInvalidated(ts: TradeSetupEvaluation | undefined): boolean {
  if (!ts) return false;
  if (ts.opportunityStatus === 'INVALIDATED') return true;
  const invCheck = ts.riskAssessment?.checks?.find((c) => c.id === 'NOT_INVALIDATED');
  return invCheck?.status === 'FAIL';
}

function getActiveScenario(ts: TradeSetupEvaluation): DirectionalSetupScenario {
  if (ts.decision === 'BUY_CONDITIONAL') return ts.bullishScenario;
  if (ts.decision === 'SELL_CONDITIONAL') return ts.bearishScenario;
  if (ts.preferredDirection === 'BEARISH') return ts.bearishScenario;
  return ts.bullishScenario;
}

// ============================================================================
// STAGE 1: OVERALL MARKET CONDITIONS & INTEGRITY
// ============================================================================

function composeOverallConditionsStage(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport,
  dp: number,
  seed: string
): AiStageNarrative {
  const intel = report.intelligence;
  const ms = intel?.marketStructure;
  const mtf = intel?.multiTimeframe;
  const ts = intel?.tradeSetup;

  const asset = assetDisplayName(integrity.symbol);
  const tf = integrity.sourceTimeframe;
  const tfFull = tfLabel(tf);
  const priceStr = fmtPrice(report.currentPrice, dp);
  const changeStr = Number.isFinite(report.changePercent24h)
    ? `${report.changePercent24h >= 0 ? '+' : ''}${report.changePercent24h.toFixed(2)}%`
    : 'flat';

  const controlPhrase =
    report.controllingParty === 'Buyers'
      ? pickVariant(`${seed}:ctrl:buy`, [
          'buyers currently retain near-term control',
          'buying interest holds the directional initiative',
          'demand currently dictates the active tone',
        ])
      : report.controllingParty === 'Sellers'
        ? pickVariant(`${seed}:ctrl:sell`, [
            'sellers currently retain near-term control',
            'supply maintains the upper hand across recent sessions',
            'selling pressure continues to govern price direction',
          ])
        : pickVariant(`${seed}:ctrl:bal`, [
            'control remains balanced between buyers and sellers',
            'neither buyers nor sellers have established decisive command',
            'two-way order flow keeps directional control contested',
          ]);

  const regimePhrase =
    ms?.regime === 'BULLISH'
      ? 'an established bullish regime'
      : ms?.regime === 'BEARISH'
        ? 'an established bearish regime'
        : ms?.regime === 'RANGING'
          ? 'a bounded ranging regime'
          : ms?.regime === 'TRANSITIONAL'
            ? 'a transitional structural phase'
            : 'an unverified data state';

  const h4Caveat = mtf?.h4UnavailableNotice ? `${mtf.h4UnavailableNotice} ` : '';

  const briefNarrative = joinSentences([
    `${h4Caveat}${asset} is trading near ${priceStr} (${changeStr} over 24 hours) on verified ${tfFull} candles sourced from ${integrity.provider}, where ${controlPhrase} inside ${regimePhrase}`,
    !integrity.isDataReliable
      ? `Feed integrity is flagged as ${integrity.dataFreshness}, so conclusions must be treated with heightened caution until fresh candles synchronize`
      : integrity.ema50Readiness !== 'READY' || integrity.volumeReadiness === 'UNAVAILABLE'
        ? `Analytical transparency notes that ${integrity.ema50Readiness !== 'READY' ? `EMA50 on ${tf} is still ${integrity.ema50Readiness.replace(/_/g, ' ').toLowerCase()}` : 'EMA averages are active'}${integrity.volumeReadiness === 'UNAVAILABLE' ? ' and OTC spot volume is unavailable for breakout confirmation' : ''}`
        : `Across ${integrity.confirmedCandleCount} confirmed ${tf} candles, trend telemetry and volatility filters are ready for objective structural evaluation`,
    ts?.nextMoveToWatch
      ? `The immediate priority is to monitor ${ts.nextMoveToWatch.charAt(0).toLowerCase()}${ts.nextMoveToWatch.slice(1)}`
      : `Watch how the next closed ${tf} candle resolves relative to the nearest structural boundary`,
  ]);

  const discrepancyClause =
    integrity.engineDisagreements.length > 0
      ? `Engine reconciliation flagged ${integrity.engineDisagreements.length} notable discrepancy between legacy heuristics and the causal Phase 3 model: ${integrity.engineDisagreements[0]}. The institutional narrative defers to verified closed-candle evidence rather than forcing artificial consensus.`
      : `Both the legacy technical scanner and the causal Phase 3 intelligence pipeline show consistent baseline readings without material structural contradictions.`;

  const readinessClause = (() => {
    const notes: string[] = [];
    if (integrity.ema20Readiness !== 'READY') {
      notes.push(`EMA20 (${integrity.ema20Readiness.replace(/_/g, ' ').toLowerCase()})`);
    }
    if (integrity.ema50Readiness !== 'READY') {
      notes.push(`EMA50 (${integrity.ema50Readiness.replace(/_/g, ' ').toLowerCase()})`);
    }
    if (integrity.atr14Readiness !== 'READY') {
      notes.push(`ATR14 (${integrity.atr14Readiness.replace(/_/g, ' ').toLowerCase()})`);
    }
    const volText =
      integrity.volumeReadiness === 'UNAVAILABLE'
        ? 'Because OTC spot bullion lacks centralized exchange volume, volume confirmation is explicitly disabled and never cited as breakout validation.'
        : 'Tick-level activity is monitored strictly as secondary context behind price closes.';
    if (notes.length > 0) {
      return `Indicator warm-up validation on ${tf} shows incomplete maturity for ${formatList(notes)}, meaning moving-average confluence carries reduced weight until sufficient closed bars accumulate. ${volText}`;
    }
    return `Core trend and volatility indicators (EMA20, EMA50, and ATR14) have reached full mathematical readiness across ${integrity.confirmedCandleCount} completed ${tf} bars. ${volText}`;
  })();

  const developingClause =
    integrity.developingModules.length > 0
      ? `Active developing conditions require patience across ${formatList(integrity.developingModules)}, preventing premature directional assumptions prior to candle closure.`
      : `All active analytical modules are operating on completed candle structures with no unresolved developing triggers distorting the primary readout.`;

  const detailedNarrative = joinSentences([
    `${h4Caveat}At ${priceStr}, ${asset} is evaluated strictly on ${integrity.confirmedCandleCount} confirmed ${tfFull} candles provided by ${integrity.provider} (freshness status: ${integrity.dataFreshness}, snapshot timestamp ${integrity.analysisTimestampUtc.slice(0, 19).replace('T', ' ')} UTC)`,
    `Within this ${tf} context, ${report.recentSixBarSummary || `price behaviour reflects ${regimePhrase} where ${controlPhrase}`}`,
    readinessClause,
    discrepancyClause,
    developingClause,
    `The desk maintains manual decision-support discipline: ${ts?.decisionLabel ?? report.finalOutlook.primaryDecision} remains in effect until a verified ${tf} or lower-timeframe close alters the structural balance. ${ts?.invalidationSummary ?? 'A confirmed close beyond the protected structural boundary invalidates the prevailing lean.'}`,
  ]);

  const lean: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNCLEAR' = !integrity.isValid
    ? 'UNCLEAR'
    : ms?.confirmedBias === 'BULLISH'
      ? 'BULLISH'
      : ms?.confirmedBias === 'BEARISH'
        ? 'BEARISH'
        : 'NEUTRAL';

  return {
    stageNumber: 1,
    id: 'OVERALL_CONDITIONS',
    title: `Overall ${tf} Market Conditions`,
    status: !integrity.isValid ? 'UNAVAILABLE' : integrity.isDataReliable ? 'AVAILABLE' : 'PARTIAL',
    directionalLean: lean,
    briefNarrative,
    detailedNarrative,
    narrative: detailedNarrative,
    evidenceSummary: `${asset} at ${priceStr} on ${tf} (${integrity.confirmedCandleCount} closed bars, ${integrity.provider}, ${integrity.dataFreshness}).`,
    conflictingEvidence:
      integrity.engineDisagreements[0] ??
      (integrity.limitations.length > 0 ? integrity.limitations[0] : 'No material data-integrity conflicts detected.'),
    confirmationRequirements: `Requires verified closed ${tf} candles and aligned lower-timeframe structure before committing to directional bias.`,
    invalidationNote:
      ts?.invalidationSummary ??
      `A decisive closed ${tf} candle violating the prevailing structural boundary invalidates the current market read.`,
    watchNext:
      ts?.nextMoveToWatch ??
      `Monitor the next closed ${tf} candle reaction around ${priceStr} and nearest structural boundaries.`,
    conceptNote:
      'Data provenance and indicator readiness establish the exact analytical horizon before interpreting trend or trade setups.',
  };
}

// ============================================================================
// STAGE 2: MARKET STRUCTURE NARRATIVE (SECTION 2)
// ============================================================================

function composeMarketStructureStage(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport,
  dp: number,
  seed: string
): AiStageNarrative {
  const ms: MarketStructureAnalysis | undefined = report.intelligence?.marketStructure;
  const indReady = report.intelligence?.indicatorReadiness;
  const tf = ms?.timeframe ?? integrity.sourceTimeframe;
  const tfFull = tfLabel(tf);
  const asset = assetDisplayName(integrity.symbol);

  if (!ms || ms.regime === 'INSUFFICIENT_DATA' || ms.confirmedCandleCount === 0) {
    const brief = joinSentences([
      `${asset} lacks sufficient completed ${tfFull} candle history to establish a confirmed market structure classification`,
      `Without verified swing pivots and closed-candle breaks, the analytical engine classifies structure as insufficient data rather than assuming a trend`,
      `Load additional ${tf} history before using structural bias in trade decisions`,
    ]);
    const detailed = joinSentences([
      `On the ${tfFull} timeframe, only ${ms?.confirmedCandleCount ?? 0} confirmed closed bars are available, falling below the minimum threshold required to identify causal swing highs, swing lows, and non-repainting Breaks of Structure (BOS) or Changes of Character (CHoCH)`,
      `Because institutional market structure depends on validated swing sequences—higher highs and higher lows for bullish control, or lower highs and lower lows for bearish control—an incomplete series introduces unacceptable noise and false directional signals`,
      `Conflicting or absent pivot data means neither buyers nor sellers can be credited with confirmed control on ${tf}`,
      `Additionally, moving-average alignment across EMA20 and EMA50 cannot confirm directional momentum until adequate closed history accumulates`,
      `The structural invalidation rule cannot be anchored until at least one confirmed opposing swing sequence prints on ${tf}`,
      `Wait for complete ${tf} candle coverage from ${integrity.provider} and re-verify structural swings before evaluating continuation or reversal opportunities`,
    ]);
    return {
      stageNumber: 2,
      id: 'MARKET_STRUCTURE',
      title: `${tf} Market Structure`,
      status: 'UNAVAILABLE',
      directionalLean: 'UNCLEAR',
      briefNarrative: brief,
      detailedNarrative: detailed,
      narrative: detailed,
      evidenceSummary: `${ms?.confirmedCandleCount ?? 0} confirmed ${tf} candles — insufficient for swing validation.`,
      conflictingEvidence: `Missing required ${tf} bar history prevents structural confirmation.`,
      confirmationRequirements: `Minimum closed ${tf} bars required to verify swing highs, lows, and BOS/CHoCH events.`,
      invalidationNote: 'No active structural invalidation level until confirmed pivots are established.',
      watchNext: `Refresh or load full ${tf} candle history to unlock causal swing analysis.`,
      conceptNote:
        'Causal market structure requires completed candle closes beyond confirmed pivots to prevent repainting.',
    };
  }

  const recentSwings = ms.swings.slice(-6);
  const swingCodes = recentSwings.map((s) => s.classification);
  const hasHH = swingCodes.includes('HH');
  const hasHL = swingCodes.includes('HL');
  const hasLH = swingCodes.includes('LH');
  const hasLL = swingCodes.includes('LL');

  const lastHigh = [...ms.swings].reverse().find((s) => s.side === 'HIGH') ?? null;
  const lastLow = [...ms.swings].reverse().find((s) => s.side === 'LOW') ?? null;
  const protectedHighPrice = ms.protectedHigh?.price ?? ms.activeHighLevel?.price ?? lastHigh?.price ?? null;
  const protectedLowPrice = ms.protectedLow?.price ?? ms.activeLowLevel?.price ?? lastLow?.price ?? null;

  const latestEvent = ms.latestEvent;
  const eventLabel = latestEvent
    ? latestEvent.type === 'BOS_BULLISH'
      ? `a confirmed bullish Break of Structure (BOS) above ${fmtPrice(latestEvent.brokenPrice, dp)} (closed at ${fmtPrice(latestEvent.breakClosePrice, dp)})`
      : latestEvent.type === 'BOS_BEARISH'
        ? `a confirmed bearish Break of Structure (BOS) below ${fmtPrice(latestEvent.brokenPrice, dp)} (closed at ${fmtPrice(latestEvent.breakClosePrice, dp)})`
        : latestEvent.type === 'CHOCH_BULLISH'
          ? `a bullish Change of Character (CHoCH) closing above ${fmtPrice(latestEvent.brokenPrice, dp)} at ${fmtPrice(latestEvent.breakClosePrice, dp)}`
          : `a bearish Change of Character (CHoCH) closing below ${fmtPrice(latestEvent.brokenPrice, dp)} at ${fmtPrice(latestEvent.breakClosePrice, dp)}`
    : `no recent confirmed BOS or CHoCH close on ${tf}`;

  // EMA20 / EMA50 honest readiness text
  const ema20Val = indReady?.ema20?.value ?? ms.indicatorReadiness.ema20.value;
  const ema50Val = indReady?.ema50?.value ?? ms.indicatorReadiness.ema50.value;
  const ema20Ready = integrity.ema20Readiness === 'READY';
  const ema50Ready = integrity.ema50Readiness === 'READY';

  let emaSentence: string;
  if (ema20Ready && ema50Ready && ema20Val !== null && ema50Val !== null) {
    const bullEma = ema20Val > ema50Val;
    const priceAboveBoth = report.currentPrice > ema20Val && report.currentPrice > ema50Val;
    const priceBelowBoth = report.currentPrice < ema20Val && report.currentPrice < ema50Val;
    if (bullEma && priceAboveBoth) {
      emaSentence = `EMA alignment on ${tf} reinforces bullish momentum, with EMA20 (${fmtPrice(ema20Val, dp)}) stacked above EMA50 (${fmtPrice(ema50Val, dp)}) and price holding above both averages`;
    } else if (!bullEma && priceBelowBoth) {
      emaSentence = `EMA alignment on ${tf} reinforces bearish pressure, with EMA20 (${fmtPrice(ema20Val, dp)}) positioned beneath EMA50 (${fmtPrice(ema50Val, dp)}) and spot trading below both dynamic ceilings`;
    } else {
      emaSentence = `EMA20 (${fmtPrice(ema20Val, dp)}) and EMA50 (${fmtPrice(ema50Val, dp)}) on ${tf} show mixed separation relative to spot (${fmtPrice(report.currentPrice, dp)}), signalling momentum moderation rather than clean trend acceleration`;
    }
  } else if (ema20Ready && ema20Val !== null) {
    emaSentence = `On ${tf}, EMA20 (${fmtPrice(ema20Val, dp)}) is mathematically ready, whereas EMA50 is still ${integrity.ema50Readiness.replace(/_/g, ' ').toLowerCase()}, so full dual-EMA trend confirmation remains pending`;
  } else {
    emaSentence = `Both EMA20 and EMA50 on ${tf} are still warming up and are intentionally withheld from trend-alignment confirmation`;
  }

  const developingText =
    ms.developing.status !== 'NONE'
      ? `An unconfirmed developing swing condition (${ms.developing.status.replace(/_/g, ' ').toLowerCase()}) is currently forming${ms.developing.referencePrice !== null ? ` near ${fmtPrice(ms.developing.referencePrice, dp)}` : ''}, which requires a completed ${tf} candle close before modifying confirmed structure.`
      : `All referenced ${tf} pivots are fully confirmed closed-candle swings with no unconfirmed structural probe currently distorting the boundary.`;

  let briefNarrative: string;
  let detailedNarrative: string;
  let invalidationNote: string;
  let watchNext: string;
  let conflictingEvidence: string;

  if (ms.regime === 'BULLISH') {
    const opener = pickVariant(`${seed}:ms:bull`, [
      `${asset} is displaying confirmed bullish market structure on the ${tfFull} timeframe, with buyers maintaining control through ${hasHH && hasHL ? 'higher highs and higher lows' : 'upward structural progression'}`,
      `On the ${tfFull} chart, ${asset} maintains a confirmed bullish structural sequence where buyers have established control via ${hasHH && hasHL ? 'successive higher highs and higher lows' : 'constructive upside breaks'}`,
      `Confirmed ${tfFull} market structure in ${asset} favours buyers, anchored by ${hasHH && hasHL ? 'higher highs and higher lows' : 'persistent upward displacement'}`,
    ]);
    invalidationNote =
      protectedLowPrice !== null
        ? `A confirmed ${tf} candle close below the protected structural low at ${fmtPrice(protectedLowPrice, dp)} would trigger a bearish CHoCH and require reconsidering the bullish outlook.`
        : `A confirmed ${tf} bearish Change of Character below the latest higher low would invalidate bullish structural control.`;
    watchNext =
      protectedHighPrice !== null
        ? `Watch for a constructive pullback above ${fmtPrice(protectedLowPrice, dp)} or a confirmed ${tf} continuation close beyond ${fmtPrice(protectedHighPrice, dp)}.`
        : `Watch for sustained higher-low defense on ${tf} pullbacks to confirm bullish continuation.`;
    conflictingEvidence =
      ms.developing.status !== 'NONE'
        ? ms.developing.reason
        : !ema50Ready
          ? `EMA50 on ${tf} is still ${integrity.ema50Readiness.replace(/_/g, ' ').toLowerCase()}.`
          : 'No confirmed bearish CHoCH has appeared on the active timeframe.';

    briefNarrative = joinSentences([
      opener,
      `The latest verified structural catalyst is ${eventLabel}, supporting bullish continuation while pullbacks respect underlying swing support`,
      invalidationNote,
    ]);

    detailedNarrative = joinSentences([
      `Across ${ms.confirmedCandleCount} confirmed ${tfFull} candles, ${ms.swings.length} validated swing pivots establish a bullish directional sequence (${swingCodes.join(' -> ') || 'bullish progression'}), demonstrating that buyers continue defending higher structural value`,
      `Supporting evidence centers on ${eventLabel}${lastLow ? `, with the most recent confirmed swing low anchored at ${fmtPrice(lastLow.price, dp)} (${lastLow.classification})` : ''}${lastHigh ? ` and the latest confirmed swing high recorded at ${fmtPrice(lastHigh.price, dp)} (${lastHigh.classification})` : ''}`,
      emaSentence,
      developingText,
      `In practical market terms, bullish ${tf} structure favours waiting for orderly pullbacks into verified support rather than chasing stretched rallies, while monitoring for any loss of upside momentum near overhead resistance`,
      `Opposing pressure would only gain structural legitimacy if sellers force a decisive closed ${tf} candle beneath the protected low at ${fmtPrice(protectedLowPrice, dp)}`,
      `Until such invalidation occurs, the next expected development is either a controlled higher-low retest or an expansion close above ${fmtPrice(protectedHighPrice, dp)} confirming fresh bullish BOS`,
    ]);
  } else if (ms.regime === 'BEARISH') {
    const opener = pickVariant(`${seed}:ms:bear`, [
      `${asset} is currently displaying bearish market structure on the ${tfFull} timeframe, with ${hasLH && hasLL ? 'lower highs and lower lows' : 'downward structural progression'} indicating that sellers maintain control`,
      `On the ${tfFull} timeframe, ${asset} exhibits confirmed bearish structure as sellers keep price pinned beneath prior swing highs through ${hasLH && hasLL ? 'lower highs and lower lows' : 'successive downside breaks'}`,
      `Bearish market structure remains intact on ${tfFull} ${asset}, where ${hasLH && hasLL ? 'lower highs and lower lows' : 'downward candle closes'} signal that buying pressure has weakened`,
    ]);
    invalidationNote =
      protectedHighPrice !== null
        ? `A confirmed ${tf} candle close above the protected structural high at ${fmtPrice(protectedHighPrice, dp)} would signal a bullish CHoCH and require the bearish outlook to be reconsidered.`
        : `A confirmed ${tf} close above the latest lower high would invalidate bearish continuation bias.`;
    watchNext =
      protectedLowPrice !== null
        ? `Monitor rallies into lower-high resistance below ${fmtPrice(protectedHighPrice, dp)} or a confirmed ${tf} breakdown below ${fmtPrice(protectedLowPrice, dp)}.`
        : `Watch for bearish rejection on ${tf} rebounds beneath prior swing highs.`;
    conflictingEvidence =
      ms.developing.status !== 'NONE'
        ? ms.developing.reason
        : !ema50Ready
          ? `EMA50 on ${tf} is still ${integrity.ema50Readiness.replace(/_/g, ' ').toLowerCase()}.`
          : 'No confirmed bullish CHoCH has overturned bearish structure on this timeframe.';

    briefNarrative = joinSentences([
      opener,
      `Price has struggled to overcome previous swing highs following ${eventLabel}, keeping the ${tf} bias tilted toward bearish continuation`,
      invalidationNote,
    ]);

    detailedNarrative = joinSentences([
      `Evaluated across ${ms.confirmedCandleCount} completed ${tfFull} bars, ${ms.swings.length} confirmed swings print a bearish sequence (${swingCodes.join(' -> ') || 'bearish progression'}), confirming that rebounds are meeting supply below earlier highs`,
      `Primary supporting evidence is anchored by ${eventLabel}${lastHigh ? `, leaving the latest confirmed swing high at ${fmtPrice(lastHigh.price, dp)} (${lastHigh.classification})` : ''}${lastLow ? ` and the latest confirmed swing low at ${fmtPrice(lastLow.price, dp)} (${lastLow.classification})` : ''}`,
      emaSentence,
      developingText,
      `The market implication is that counter-trend rallies on ${tf} should be treated as corrective retracements until proven otherwise, whereas bearish continuation setups remain structurally favoured beneath the protected supply high`,
      `What could challenge this view is sustained buyer absorption that drives a full closed ${tf} candle above ${fmtPrice(protectedHighPrice, dp)}, which would confirm a bullish Change of Character and void bearish continuation`,
      `Going forward, watch whether ${asset} rejects lower-high resistance or extends cleanly beneath ${fmtPrice(protectedLowPrice, dp)} with closed-candle follow-through`,
    ]);
  } else if (ms.regime === 'TRANSITIONAL') {
    const transDir = ms.transitionalDirection ?? 'NEUTRAL';
    const opener = pickVariant(`${seed}:ms:trans`, [
      `${asset} is in a transitional market structure phase on the ${tfFull} timeframe, attempting to shift toward ${transDir.toLowerCase()} control but still requiring full confirmation`,
      `On the ${tfFull} chart, ${asset} shows early transitional structure leaning ${transDir.toLowerCase()}, signalling that the prior trend has been challenged without yet establishing a full new trend sequence`,
    ]);
    invalidationNote = `Failure to follow through after the initial shift—marked by a ${tf} close back beyond ${fmtPrice(transDir === 'BULLISH' ? protectedLowPrice : protectedHighPrice, dp)}—would negate the transitional move.`;
    watchNext = `Wait for a confirmed ${tf} BOS following ${eventLabel} to validate whether the transition matures into a sustained trend.`;
    conflictingEvidence = `Prior trend swing boundaries have not yet been fully replaced by a complete two-leg continuation sequence on ${tf}.`;

    briefNarrative = joinSentences([
      opener,
      `The transition stems from ${eventLabel}, yet follow-through confirmation is still needed before classifying ${tf} structure as a mature trend`,
      watchNext,
    ]);

    detailedNarrative = joinSentences([
      `Across ${ms.confirmedCandleCount} verified ${tfFull} candles, ${asset} has exited a clean single-direction regime into a transitional state (${ms.summaryLabel}), reflecting an active handoff contest between buyers and sellers`,
      `Supporting evidence includes ${eventLabel} and recent swing structure (${swingCodes.join(' -> ') || 'mixed pivots'}), placing current reference boundaries at ${fmtPrice(protectedHighPrice, dp)} overhead and ${fmtPrice(protectedLowPrice, dp)} underneath`,
      emaSentence,
      developingText,
      `Conflicting evidence remains material during transitions because legacy trend participants frequently defend prior swing zones, creating whipsaw risk when traders anticipate a reversal too early`,
      `Therefore, confirmation requires a secondary higher low / lower high followed by a decisive ${tf} Break of Structure in the new direction rather than relying on a single initial break`,
      `Invalidation occurs if price surrenders the breakout origin with a completed ${tf} close back past ${fmtPrice(transDir === 'BULLISH' ? protectedLowPrice : protectedHighPrice, dp)}; watch the next closed bar closely for continuation versus failed-shift rejection`,
    ]);
  } else {
    // RANGING
    const opener = pickVariant(`${seed}:ms:range`, [
      `${asset} is trading inside a ranging market structure on the ${tfFull} timeframe, with overlapping swings showing neither buyers nor sellers in sustained directional control`,
      `On the ${tfFull} chart, ${asset} remains confined within a horizontal structural range where repeated rotations between boundary highs and lows prevent a confirmed trend`,
      `${tfFull} market structure in ${asset} is currently ranging, reflecting equilibrium and balanced two-way order flow rather than directional expansion`,
    ]);
    invalidationNote = `A decisive closed ${tf} candle outside the range boundaries (${fmtPrice(protectedLowPrice, dp)} to ${fmtPrice(protectedHighPrice, dp)}) is required to end the ranging classification.`;
    watchNext = `Monitor range extremes near ${fmtPrice(protectedHighPrice, dp)} and ${fmtPrice(protectedLowPrice, dp)} for either boundary rejection or a confirmed closed-candle breakout.`;
    conflictingEvidence = 'Alternating buying and selling rotations within the range generate conflicting directional signals in mid-range territory.';

    briefNarrative = joinSentences([
      opener,
      `Recent swing pivots (${swingCodes.join(', ') || 'overlapping highs and lows'}) confirm mean-reverting conditions between ${fmtPrice(protectedLowPrice, dp)} and ${fmtPrice(protectedHighPrice, dp)}`,
      watchNext,
    ]);

    detailedNarrative = joinSentences([
      `Across ${ms.confirmedCandleCount} closed ${tfFull} bars, ${ms.swings.length} confirmed swing pivots show bounded rotational behaviour (${swingCodes.join(' -> ') || 'overlapping pivots'}) without sustained higher-high expansion or lower-low breakdown`,
      `With ${eventLabel}, the upper boundary near ${fmtPrice(protectedHighPrice, dp)} and lower floor near ${fmtPrice(protectedLowPrice, dp)} define the active value box`,
      emaSentence,
      developingText,
      `Conflicting mid-range impulses make trend-following continuation entries low-quality inside this environment; directional moves frequently stall before clearing opposing range extremes`,
      `Market implications favour strict patience: institutional confirmation requires either a clean closed-candle breakout and retest outside the range or disciplined reaction confirmation strictly at boundary extremes`,
      `Invalidation of the ranging state requires a decisive ${tf} close beyond ${fmtPrice(protectedHighPrice, dp)} to unlock bullish structure or beneath ${fmtPrice(protectedLowPrice, dp)} to establish bearish structure, which remains the primary next development to monitor`,
    ]);
  }

  return {
    stageNumber: 2,
    id: 'MARKET_STRUCTURE',
    title: `${tf} Market Structure`,
    status: 'AVAILABLE',
    directionalLean:
      ms.confirmedBias === 'BULLISH'
        ? 'BULLISH'
        : ms.confirmedBias === 'BEARISH'
          ? 'BEARISH'
          : 'NEUTRAL',
    briefNarrative,
    detailedNarrative,
    narrative: detailedNarrative,
    evidenceSummary: `${tf} ${ms.regime} (${ms.summaryLabel}) across ${ms.swings.length} confirmed swings; latest event: ${latestEvent ? latestEvent.type.replace(/_/g, ' ') : 'none'}.`,
    conflictingEvidence,
    confirmationRequirements: `Closed ${tf} candle validation beyond active swing reference levels (${fmtPrice(protectedLowPrice, dp)} / ${fmtPrice(protectedHighPrice, dp)}).`,
    invalidationNote,
    watchNext,
    conceptNote:
      'Confirmed BOS validates trend continuation, whereas a closed-candle CHoCH against the protected swing signals a potential shift in control.',
  };
}

// ============================================================================
// STAGE 3: SUPPORT & RESISTANCE NARRATIVE (SECTION 3)
// ============================================================================

function describeZoneInteraction(
  zone: AutoSRZone,
  currentPrice: number,
  dp: number
): string {
  const inZone = currentPrice >= zone.zoneLow && currentPrice <= zone.zoneHigh;
  if (zone.status === 'BROKEN') {
    return `has been broken with closed-candle acceptance beyond ${fmtZone(zone.zoneLow, zone.zoneHigh, dp)}`;
  }
  if (zone.status === 'FLIPPED') {
    return `previously flipped polarity and now acts as ${zone.currentType.toLowerCase()} across ${fmtZone(zone.zoneLow, zone.zoneHigh, dp)}`;
  }
  if (inZone || zone.status === 'RETESTING') {
    return zone.rejectionCount > 0
      ? `is actively being tested and shows ${zone.rejectionCount} prior rejection reaction(s) inside ${fmtZone(zone.zoneLow, zone.zoneHigh, dp)}`
      : `is currently being tested directly inside ${fmtZone(zone.zoneLow, zone.zoneHigh, dp)}`;
  }
  if (zone.distanceAtr <= 0.85) {
    return `is being closely approached (${zone.distanceAtr.toFixed(2)} ATR away) at ${fmtZone(zone.zoneLow, zone.zoneHigh, dp)}`;
  }
  return `sits ${zone.distanceAtr.toFixed(2)} ATR from spot at ${fmtZone(zone.zoneLow, zone.zoneHigh, dp)}`;
}

function composeSupportResistanceStage(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport,
  dp: number,
  seed: string
): AiStageNarrative {
  const sr: SupportResistanceAnalysis | undefined = report.intelligence?.supportResistance;
  const unified: UnifiedSRHierarchy | undefined = report.intelligence?.unifiedSR;
  const tf = sr?.timeframe ?? unified?.sourceTimeframe ?? integrity.sourceTimeframe;
  const tfFull = tfLabel(tf);
  const asset = assetDisplayName(integrity.symbol);
  const price = report.currentPrice;

  if (!sr || (sr.autoZones.length === 0 && sr.manualLevels.length === 0)) {
    const brief = joinSentences([
      `No verified support or resistance zones have been established on the ${tfFull} timeframe for ${asset}`,
      `Without bounded historical reaction zones, zone-based entry timing and target placement remain unavailable`,
      `Load complete ${tf} history or mark verified manual reference levels before planning level-based entries`,
    ]);
    const detailed = joinSentences([
      `The Support & Resistance module currently reports zero auto-detected zones and zero manual reference levels on ${tfFull} for ${asset}, preventing objective boundary mapping around ${fmtPrice(price, dp)}`,
      `Institutional S&R analysis relies on ATR-bounded clusters derived from confirmed swing highs and lows rather than arbitrary round numbers`,
      `Without historical reactions, visit counts, or retest evidence, there is no verifiable demand floor or supply ceiling to anchor structural stops or take-profit targets`,
      `Conflicting risk arises because trading mid-air without validated structural barriers exposes positions to unpredictable stop runs and unfavourable risk-to-reward geometry`,
      `Confirmation requires sufficient confirmed ${tf} bars so bounded zones can be constructed and validated against closed-candle tests`,
      `Until verified zones populate, avoid forcing entries and wait for complete ${tf} zone data from ${integrity.provider}`,
    ]);
    return {
      stageNumber: 3,
      id: 'SUPPORT_RESISTANCE',
      title: `${tf} Support & Resistance`,
      status: 'UNAVAILABLE',
      directionalLean: 'UNCLEAR',
      briefNarrative: brief,
      detailedNarrative: detailed,
      narrative: detailed,
      evidenceSummary: `0 auto zones and 0 manual levels on ${tf}.`,
      conflictingEvidence: 'Absence of historical zones leaves price-level confluence unverified.',
      confirmationRequirements: `Requires verified ${tf} zone construction and closed-candle reaction.`,
      invalidationNote: 'No active zone invalidation boundary until S&R levels are loaded.',
      watchNext: `Load ${tf} history to detect nearest and major structural zones.`,
      conceptNote:
        'ATR-bounded S&R zones measure historical reaction clusters and separate proven structural barriers from open price discovery.',
    };
  }

  const nearSup = sr.nearestSupport;
  const nearRes = sr.nearestResistance;
  const majorSup = unified?.majorSupport;
  const majorRes = unified?.majorResistance;
  const brokenZones = sr.autoZones.filter((z) => z.status === 'BROKEN' || z.status === 'FLIPPED');

  // Identify primary active proximity
  const approachingRes = nearRes && nearRes.distanceAtr <= 0.9;
  const approachingSup = nearSup && nearSup.distanceAtr <= 0.9;

  const resText = nearRes
    ? `nearest ${nearRes.strengthLabel.toLowerCase().replace(/_/g, ' ')} resistance ${describeZoneInteraction(nearRes, price, dp)} (${nearRes.visitCount} visit(s), ${nearRes.rejectionCount} rejection(s))`
    : sr.overheadDiscoveryEmpty
      ? `no verified historical overhead resistance on ${tf} (price is operating in open upside price discovery)`
      : `no nearby overhead resistance on ${tf}`;

  const supText = nearSup
    ? `nearest ${nearSup.strengthLabel.toLowerCase().replace(/_/g, ' ')} support ${describeZoneInteraction(nearSup, price, dp)} (${nearSup.visitCount} visit(s), ${nearSup.rejectionCount} rejection(s))`
    : sr.downsideDiscoveryEmpty
      ? `no verified historical downside support on ${tf} (open downside price discovery)`
      : `no nearby underlying support on ${tf}`;

  const majorSupText =
    majorSup && majorSup.price !== null
      ? `Major ${tf} support anchors deeper at ${fmtZone(majorSup.zoneLow ?? majorSup.price, majorSup.zoneHigh ?? majorSup.price, dp)} (${majorSup.strengthLabel.toLowerCase().replace(/_/g, ' ')})`
      : null;
  const majorResText =
    majorRes && majorRes.price !== null
      ? `Major ${tf} resistance stands overhead at ${fmtZone(majorRes.zoneLow ?? majorRes.price, majorRes.zoneHigh ?? majorRes.price, dp)} (${majorRes.strengthLabel.toLowerCase().replace(/_/g, ' ')})`
      : null;

  let leadBrief: string;
  let watchNext: string;
  let invalidationNote: string;
  let lean: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNCLEAR' = 'NEUTRAL';

  if (approachingRes && nearRes) {
    lean = 'BEARISH';
    leadBrief = pickVariant(`${seed}:sr:res`, [
      `${asset} is approaching an important ${tfFull} resistance zone at ${fmtZone(nearRes.zoneLow, nearRes.zoneHigh, dp)} where sellers previously defended higher prices`,
      `On the ${tfFull} chart, ${asset} is pressing directly into a ${nearRes.strengthLabel.toLowerCase().replace(/_/g, ' ')} resistance barrier at ${fmtZone(nearRes.zoneLow, nearRes.zoneHigh, dp)}`,
    ]);
    watchNext = `Watch for a decisive bearish rejection inside ${fmtZone(nearRes.zoneLow, nearRes.zoneHigh, dp)} or a confirmed ${tf} close and retest above ${fmtPrice(nearRes.zoneHigh, dp)}.`;
    invalidationNote = `A decisive ${tf} candle close above ${fmtPrice(nearRes.zoneHigh, dp)} followed by a successful retest would invalidate the resistance-based selling argument and flip the zone into support.`;
  } else if (approachingSup && nearSup) {
    lean = 'BULLISH';
    leadBrief = pickVariant(`${seed}:sr:sup`, [
      `${asset} is interacting closely with a verified ${tfFull} support zone at ${fmtZone(nearSup.zoneLow, nearSup.zoneHigh, dp)} where buyers previously absorbed selling pressure`,
      `On the ${tfFull} timeframe, ${asset} is testing ${nearSup.strengthLabel.toLowerCase().replace(/_/g, ' ')} demand across ${fmtZone(nearSup.zoneLow, nearSup.zoneHigh, dp)}`,
    ]);
    watchNext = `Monitor ${fmtZone(nearSup.zoneLow, nearSup.zoneHigh, dp)} for confirmed buyer defense or a decisive ${tf} breakdown close below ${fmtPrice(nearSup.zoneLow, dp)}.`;
    invalidationNote = `A clean ${tf} candle close below ${fmtPrice(nearSup.zoneLow, dp)} would break this support floor and invalidate demand-based long ideas.`;
  } else {
    leadBrief = pickVariant(`${seed}:sr:mid`, [
      `${asset} currently trades between verified ${tfFull} boundaries, with ${supText} and ${resText}`,
      `On the ${tfFull} timeframe, ${asset} sits in mid-channel territory framed by ${supText} below and ${resText} above`,
    ]);
    watchNext = `Wait for price arrival at ${nearSup ? `support (${fmtZone(nearSup.zoneLow, nearSup.zoneHigh, dp)})` : 'lower structure'} or ${nearRes ? `resistance (${fmtZone(nearRes.zoneLow, nearRes.zoneHigh, dp)})` : 'overhead structure'} rather than entering mid-range.`;
    invalidationNote = `Level invalidation requires a decisive closed ${tf} candle beyond ${nearSup ? fmtPrice(nearSup.zoneLow, dp) : 'support'} or ${nearRes ? fmtPrice(nearRes.zoneHigh, dp) : 'resistance'}.`;
  }

  const briefNarrative = joinSentences([
    leadBrief,
    approachingRes && nearRes
      ? `A confirmed rejection here could support bearish continuation, whereas a decisive close above ${fmtPrice(nearRes.zoneHigh, dp)} followed by a retest would weaken the selling case`
      : approachingSup && nearSup
        ? `Sustained buyer defense keeps rebound potential alive, whereas a confirmed close below ${fmtPrice(nearSup.zoneLow, dp)} opens downside continuation`
        : `Because spot sits away from both primary edges, risk-to-reward improves substantially by waiting for price to reach a proven barrier`,
    watchNext,
  ]);

  const brokenText =
    brokenZones.length > 0
      ? `Historically, ${brokenZones.length} ${tf} zone(s) have already been broken or flipped polarity (most recently ${fmtZone(brokenZones[0].zoneLow, brokenZones[0].zoneHigh, dp)}), confirming that levels can transition roles after decisive closes.`
      : `Current primary zones remain intact with no recent structural polarity flips distorting the immediate boundary map.`;

  const manualText =
    sr.manualLevels.length > 0
      ? `In addition, ${sr.manualLevels.length} user-defined manual reference level(s) are tracked separately without contaminating automated zone clustering.`
      : `All displayed boundaries are derived solely from verified automated ${tf} swing clusters (ATR14 basis: ${sr.atr14Used !== null ? fmtPrice(sr.atr14Used, dp) : 'unavailable'}).`;

  const detailedNarrative = joinSentences([
    `Mapping ${sr.autoZones.length} ATR-bounded ${tfFull} zones around spot (${fmtPrice(price, dp)}) highlights ${supText} alongside ${resText}`,
    joinSentences([majorSupText, majorResText]),
    brokenText,
    manualText,
    `From an execution standpoint, approaching or testing a high-visit barrier creates asymmetric reaction risk: chasing breakouts directly into resistance or selling directly into verified support compresses reward potential and increases stop-hunt exposure`,
    `Confirmation requires a closed-candle rejection wick with follow-through when fading a level, or a decisive body close beyond the zone boundary paired with a holding retest when trading a breakout`,
    invalidationNote,
    watchNext,
  ]);

  return {
    stageNumber: 3,
    id: 'SUPPORT_RESISTANCE',
    title: `${tf} Support & Resistance`,
    status: 'AVAILABLE',
    directionalLean: lean,
    briefNarrative,
    detailedNarrative,
    narrative: detailedNarrative,
    evidenceSummary: `Nearest Support: ${nearSup ? fmtZone(nearSup.zoneLow, nearSup.zoneHigh, dp) : 'None'} | Nearest Resistance: ${nearRes ? fmtZone(nearRes.zoneLow, nearRes.zoneHigh, dp) : 'None'} (${sr.autoZones.length} ${tf} zones).`,
    conflictingEvidence:
      sr.overheadDiscoveryEmpty || sr.downsideDiscoveryEmpty
        ? 'Open price discovery exists on one side of the chart where historical structural zones are absent.'
        : 'Mid-zone positioning or opposing major barriers cap immediate directional runway.',
    confirmationRequirements:
      'Wait for closed-candle rejection inside the zone or a decisive close plus retest beyond zone boundaries.',
    invalidationNote,
    watchNext,
    conceptNote:
      'Bounded S&R zones distinguish historical reaction strength from current proximity and explicitly disclose open price discovery.',
  };
}

// ============================================================================
// STAGE 4: LIQUIDITY NARRATIVE (SECTION 4)
// ============================================================================

function composeLiquidityStage(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport,
  dp: number,
  seed: string
): AiStageNarrative {
  const liq: LiquidityAnalysis | undefined = report.intelligence?.liquidity;
  const tf = liq?.primaryTimeframe ?? integrity.sourceTimeframe;
  const tfFull = tfLabel(tf);
  const asset = assetDisplayName(integrity.symbol);

  if (!liq || liq.confirmedCandleCount === 0) {
    const brief = joinSentences([
      `Inferred liquidity mapping is unavailable on the ${tfFull} timeframe because verified candle history has not loaded`,
      `Buy-side and sell-side liquidity pools cannot be plotted without confirmed swing highs and lows`,
      `Load ${tf} candle data before assessing liquidity sweeps or breakout validity`,
    ]);
    const detailed = joinSentences([
      `Because OTC spot ${asset} does not publish a centralized exchange order book, the liquidity engine infers resting stop clusters strictly from verified swing highs (buy-side liquidity), swing lows (sell-side liquidity), equal highs (EQH), equal lows (EQL), and prior session extremes`,
      `With zero confirmed ${tfFull} candles available, no active pools, sweep candidates, or breakout validations can be computed`,
      `Relying on assumed stop levels without verified swing data risks misinterpreting normal volatility as institutional manipulation`,
      `Confirmation requires completed ${tf} candle data so the 7-state liquidity lifecycle can separate untested pools from confirmed sweeps and consumed breakouts`,
      `Watch for candle synchronization from ${integrity.provider} before evaluating stop-run setups`,
    ]);
    return {
      stageNumber: 4,
      id: 'LIQUIDITY',
      title: `${tf} Liquidity & Sweeps`,
      status: 'UNAVAILABLE',
      directionalLean: 'UNCLEAR',
      briefNarrative: brief,
      detailedNarrative: detailed,
      narrative: detailed,
      evidenceSummary: `No verified ${tf} liquidity pools loaded.`,
      conflictingEvidence: 'Missing candle history prevents liquidity lifecycle classification.',
      confirmationRequirements: `Requires completed ${tf} candle data to identify BSL/SSL pools and sweeps.`,
      invalidationNote: 'No active liquidity invalidation level until pools are detected.',
      watchNext: `Load ${tf} candle history to map overhead BSL and underlying SSL pools.`,
      conceptNote:
        'In OTC spot bullion, BSL/SSL and EQH/EQL pools are inferred strictly from price structure rather than order-book depth.',
    };
  }

  const bsl = liq.nearestOverheadBsl;
  const ssl = liq.nearestUnderlyingSsl;
  const confirmedSweeps = liq.sweepEvents.filter((e) => e.classification === 'CONFIRMED_SWEEP');
  const consumedBreakouts = liq.sweepEvents.filter((e) => e.classification === 'CONSUMED_BREAKOUT');
  const potentialSweeps = [
    ...liq.developingCandidates,
    ...liq.sweepEvents.filter((e) => e.classification === 'SWEEP_CANDIDATE'),
  ];
  const breakCandidates = liq.breakCandidates;
  const consumedPools = liq.pools.filter((p) => p.status === 'CONSUMED');

  const latestConfirmedSweep: LiquiditySweepEvent | null =
    confirmedSweeps.length > 0 ? confirmedSweeps[confirmedSweeps.length - 1] : null;
  const latestPotentialSweep: LiquiditySweepEvent | null =
    potentialSweeps.length > 0 ? potentialSweeps[potentialSweeps.length - 1] : null;
  const latestBreakCandidate: LiquiditySweepEvent | null =
    breakCandidates.length > 0 ? breakCandidates[breakCandidates.length - 1] : null;
  const latestConsumedBreakout: LiquiditySweepEvent | null =
    consumedBreakouts.length > 0 ? consumedBreakouts[consumedBreakouts.length - 1] : null;

  const eqText =
    liq.eqhPools.length > 0 || liq.eqlPools.length > 0
      ? `Cluster analysis detects ${liq.eqhPools.length} Equal High (EQH) pool(s) and ${liq.eqlPools.length} Equal Low (EQL) pool(s) where clustered resting stops increase sweep attraction.`
      : `No multi-swing Equal High (EQH) or Equal Low (EQL) clusters are currently active, leaving isolated swing highs and lows as the primary liquidity magnets.`;

  const prevDayText =
    liq.previousDay.status === 'LOADED' && liq.previousDay.high !== null && liq.previousDay.low !== null
      ? `Prior-day reference extremes sit at ${fmtPrice(liq.previousDay.high, dp)} (PDH) and ${fmtPrice(liq.previousDay.low, dp)} (PDL).`
      : null;

  let briefNarrative: string;
  let detailedNarrative: string;
  let invalidationNote: string;
  let watchNext: string;
  let lean: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNCLEAR' = 'NEUTRAL';
  let conflictingEvidence: string;

  if (latestConfirmedSweep) {
    const isSslSweep = latestConfirmedSweep.side === 'SSL';
    lean = isSslSweep ? 'BULLISH' : 'BEARISH';
    const sideName = isSslSweep ? 'sell-side liquidity (SSL)' : 'buy-side liquidity (BSL)';
    const dirMove = isSslSweep
      ? `moved below a previously identified swing low (${fmtPrice(latestConfirmedSweep.originalLiquidityPrice, dp)}) and subsequently closed back above it at ${fmtPrice(latestConfirmedSweep.candleClose, dp)}`
      : `pierced above a previously identified swing high (${fmtPrice(latestConfirmedSweep.originalLiquidityPrice, dp)}) and subsequently closed back beneath it at ${fmtPrice(latestConfirmedSweep.candleClose, dp)}`;
    const defendingParty = isSslSweep
      ? 'buyers are attempting to defend lower prices'
      : 'sellers are defending overhead supply';
    const reversalType = isSslSweep ? 'bullish reversal' : 'bearish reversal';

    briefNarrative = joinSentences([
      pickVariant(`${seed}:liq:conf`, [
        `On the ${tfFull} timeframe, ${asset} has ${dirMove}`,
        `${tfFull} price action in ${asset} ${dirMove}`,
      ]),
      `This represents a confirmed ${sideName} sweep (${latestConfirmedSweep.sweepDepthAtr.toFixed(2)} ATR probe) and may indicate that ${defendingParty}`,
      `However, the sweep alone does not confirm a ${reversalType}; further ${isSslSweep ? 'bullish' : 'bearish'} market structure confirmation is required`,
    ]);

    invalidationNote = `A subsequent closed ${tf} candle beyond the sweep extreme at ${fmtPrice(latestConfirmedSweep.invalidationLevel, dp)} invalidates the liquidity-sweep rejection thesis and converts the move into directional breakout acceptance.`;
    watchNext = `Monitor for ${isSslSweep ? 'bullish' : 'bearish'} structural confirmation (CHoCH or displacement close) while the sweep extreme at ${fmtPrice(latestConfirmedSweep.invalidationLevel, dp)} holds.`;
    conflictingEvidence = `A confirmed liquidity sweep is an early stop-run clue, not an independent entry trigger without follow-through market structure confirmation.`;

    detailedNarrative = joinSentences([
      `The ${tfFull} liquidity lifecycle registered a confirmed ${sideName} sweep on a completed candle (${latestConfirmedSweep.candleTimestampUtc}), where price probed ${latestConfirmedSweep.sweepDepthAtr.toFixed(2)} ATR beyond ${fmtPrice(latestConfirmedSweep.originalLiquidityPrice, dp)} before reclaiming to close at ${fmtPrice(latestConfirmedSweep.candleClose, dp)}`,
      `Unlike an unconfirmed live wick, this closed-candle reclaim validates that stops resting beyond the ${latestConfirmedSweep.kind} level were triggered and immediately rejected, signalling a false breakout rather than sustained acceptance`,
      `Surrounding liquidity context places overhead BSL near ${bsl ? fmtPrice(bsl.price, dp) : 'no immediate overhead pool'} and underlying SSL near ${ssl ? fmtPrice(ssl.price, dp) : 'no immediate underlying pool'}`,
      eqText,
      prevDayText,
      `Even so, conflicting continuation pressure remains active until market structure prints a confirmed ${isSslSweep ? 'bullish' : 'bearish'} shift; fading momentum solely on a sweep carries elevated risk if the broader trend resumes`,
      invalidationNote,
      `Because OTC spot bullion lacks centralized order-book depth, all pool classifications are inferred strictly from verified price swings. ${watchNext}`,
    ]);
  } else if (latestPotentialSweep) {
    const isSsl = latestPotentialSweep.side === 'SSL';
    const sideName = isSsl ? 'sell-side liquidity (SSL)' : 'buy-side liquidity (BSL)';
    lean = 'NEUTRAL';

    briefNarrative = joinSentences([
      `A potential ${sideName} sweep is currently developing on ${tfFull} around ${fmtPrice(latestPotentialSweep.originalLiquidityPrice, dp)}, but has not yet been confirmed by a completed candle close`,
      `Distinguishing developing probes from confirmed sweeps is critical because live wicks frequently evolve into genuine breakouts before the bar closes`,
      `Wait for the active ${tf} candle to close cleanly back inside ${fmtPrice(latestPotentialSweep.originalLiquidityPrice, dp)} before treating this as a confirmed sweep`,
    ]);

    invalidationNote = `If the ${tf} candle closes decisively beyond ${fmtPrice(latestPotentialSweep.originalLiquidityPrice, dp)} instead of reclaiming, the potential sweep thesis is voided in favour of breakout acceptance.`;
    watchNext = `Wait for the current ${tf} bar close to resolve whether ${fmtPrice(latestPotentialSweep.originalLiquidityPrice, dp)} produces a confirmed sweep reclaim or a breakout.`;
    conflictingEvidence = 'The liquidity probe remains unconfirmed on an incomplete or unresolved candle and cannot be acted upon as a finished sweep.';

    detailedNarrative = joinSentences([
      `On the ${tfFull} timeframe, ${asset} is actively testing ${sideName} at ${fmtPrice(latestPotentialSweep.originalLiquidityPrice, dp)}, flagging a developing sweep candidate (${latestPotentialSweep.classification.replace(/_/g, ' ')}) rather than a confirmed liquidity sweep`,
      `Supporting context shows price probing ${latestPotentialSweep.sweepDepthAtr.toFixed(2)} ATR past the prior ${latestPotentialSweep.kind} reference, with nearest opposing liquidity resting at ${isSsl ? (bsl ? fmtPrice(bsl.price, dp) : 'higher swing highs') : (ssl ? fmtPrice(ssl.price, dp) : 'lower swing lows')}`,
      eqText,
      prevDayText,
      `Crucially, an unconfirmed probe carries high false-signal risk: until the ${tf} candle completes and closes back inside the pool boundary, institutional participants may still expand price straight through the level into a confirmed breakout`,
      `Confirmation requires two steps—first, a completed ${tf} close reclaiming ${fmtPrice(latestPotentialSweep.originalLiquidityPrice, dp)}, and second, subsequent market structure confirmation in the reversal direction`,
      invalidationNote,
      `All liquidity levels in spot ${asset} are inferred from price structure rather than order-book depth. ${watchNext}`,
    ]);
  } else if (latestBreakCandidate) {
    lean = 'NEUTRAL';
    const sideName = latestBreakCandidate.side === 'BSL' ? 'buy-side liquidity (BSL)' : 'sell-side liquidity (SSL)';
    briefNarrative = joinSentences([
      `${asset} has registered a developing break candidate beyond ${sideName} at ${fmtPrice(latestBreakCandidate.originalLiquidityPrice, dp)} on ${tfFull}, leaving breakout acceptance versus false-breakout rejection unresolved`,
      `Because marginal closes past liquidity often snap back inside the range, the engine withholds confirmed breakout status until follow-through prints`,
      `Watch the next completed ${tf} candle for either expansion follow-through or a reclaim back inside ${fmtPrice(latestBreakCandidate.originalLiquidityPrice, dp)}`,
    ]);
    invalidationNote = `A prompt close back inside ${fmtPrice(latestBreakCandidate.originalLiquidityPrice, dp)} converts this break candidate into a false-breakout sweep.`;
    watchNext = `Wait for the next ${tf} bar to either hold beyond ${fmtPrice(latestBreakCandidate.originalLiquidityPrice, dp)} or fail back inside the range.`;
    conflictingEvidence = 'Marginal penetration past the liquidity pool has not yet demonstrated decisive breakout follow-through.';

    detailedNarrative = joinSentences([
      `Liquidity evaluation on ${tfFull} identifies an unresolved break candidate beyond ${sideName} at ${fmtPrice(latestBreakCandidate.originalLiquidityPrice, dp)} (close at ${fmtPrice(latestBreakCandidate.candleClose, dp)})`,
      `While the initial close cleared the ${latestBreakCandidate.kind} threshold, depth and follow-through have not yet satisfied confirmed breakout criteria, keeping false-breakout risk elevated`,
      `Active opposing pools remain mapped at ${bsl ? `${fmtPrice(bsl.price, dp)} (overhead BSL)` : 'no near BSL'} and ${ssl ? `${fmtPrice(ssl.price, dp)} (underlying SSL)` : 'no near SSL'}`,
      eqText,
      prevDayText,
      `In institutional order-flow terms, entering immediately on an unconfirmed break candidate risks buying the top of a stop run or selling the bottom of a trap`,
      `Confirmation requires a subsequent closed ${tf} candle holding outside ${fmtPrice(latestBreakCandidate.originalLiquidityPrice, dp)} to graduate into consumed breakout status; conversely, a rapid close back inside signals a reclaimed liquidity sweep`,
      `All liquidity pools are inferred from verified swing structure rather than exchange depth. ${watchNext}`,
    ]);
  } else if (latestConsumedBreakout) {
    const isBullBreak = latestConsumedBreakout.side === 'BSL';
    lean = isBullBreak ? 'BULLISH' : 'BEARISH';
    briefNarrative = joinSentences([
      `${asset} has delivered a confirmed breakout on ${tfFull}, consuming ${isBullBreak ? 'buy-side liquidity (BSL)' : 'sell-side liquidity (SSL)'} at ${fmtPrice(latestConsumedBreakout.originalLiquidityPrice, dp)} with decisive closed-candle acceptance`,
      `With ${consumedPools.length} pool(s) already consumed, liquidity attention shifts toward the next untested resting pool`,
      `Watch for orderly pullbacks to hold the broken level rather than chasing extended post-breakout candles`,
    ]);
    invalidationNote = `A sharp closed-candle reversal back through ${fmtPrice(latestConsumedBreakout.originalLiquidityPrice, dp)} would warn of post-breakout exhaustion.`;
    watchNext = `Track the next untested ${isBullBreak ? `overhead BSL (${bsl ? fmtPrice(bsl.price, dp) : 'open discovery'})` : `downside SSL (${ssl ? fmtPrice(ssl.price, dp) : 'open discovery'})`} and monitor pullbacks for continuation.`;
    conflictingEvidence = 'Once liquidity is consumed, immediate post-breakout moves can become overextended and vulnerable to mean-reversion pullbacks.';

    detailedNarrative = joinSentences([
      `On the ${tfFull} timeframe, ${asset} achieved a confirmed breakout through ${latestConsumedBreakout.kind} at ${fmtPrice(latestConsumedBreakout.originalLiquidityPrice, dp)}, closing cleanly at ${fmtPrice(latestConsumedBreakout.candleClose, dp)} and marking the pool as consumed`,
      `Across the active registry, ${consumedPools.length} historical pool(s) have now been consumed while ${liq.pools.filter((p) => p.status === 'ACTIVE' || p.status === 'TESTED').length} active or tested pool(s) remain as future price magnets`,
      `Nearest untouched targets now stand at ${bsl ? `${fmtPrice(bsl.price, dp)} (overhead BSL)` : 'unmapped upside discovery'} and ${ssl ? `${fmtPrice(ssl.price, dp)} (underlying SSL)` : 'unmapped downside discovery'}`,
      eqText,
      prevDayText,
      `Although consumed breakouts validate directional momentum, chasing price after liquidity has already been harvested often yields poor stop placement`,
      `Confirmation for continuation relies on a controlled pullback that respects broken structure without surrendering ${fmtPrice(latestConsumedBreakout.originalLiquidityPrice, dp)} on a closed-candle basis`,
      `Liquidity pools are inferred from swing structure in OTC bullion. ${watchNext}`,
    ]);
  } else {
    lean = 'NEUTRAL';
    briefNarrative = joinSentences([
      `On the ${tfFull} timeframe, ${asset} is trading between untouched inferred liquidity pools, with overhead BSL near ${bsl ? fmtPrice(bsl.price, dp) : 'no immediate swing cluster'} and underlying SSL near ${ssl ? fmtPrice(ssl.price, dp) : 'no immediate swing cluster'}`,
      `No confirmed liquidity sweep or breakout has printed on recent closed candles, leaving resting stops intact on both sides`,
      `Monitor price arrival at ${bsl ? fmtPrice(bsl.price, dp) : 'overhead highs'} or ${ssl ? fmtPrice(ssl.price, dp) : 'underlying lows'} for either a confirmed closed-candle sweep or a genuine breakout`,
    ]);
    invalidationNote = 'Untouched pools remain valid magnets until either swept and reclaimed or decisively consumed by a closed candle.';
    watchNext = `Watch ${bsl ? `BSL at ${fmtPrice(bsl.price, dp)}` : 'overhead highs'} and ${ssl ? `SSL at ${fmtPrice(ssl.price, dp)}` : 'underlying lows'} for closed-candle sweep or breakout resolution.`;
    conflictingEvidence = 'With resting liquidity still untouched on both sides, directional stop-run inducement has not yet resolved.';

    detailedNarrative = joinSentences([
      `Inferred liquidity analysis across ${liq.pools.length} ${tfFull} pools shows ${asset} positioned between resting overhead buy-side liquidity at ${bsl ? `${fmtPrice(bsl.price, dp)} (${bsl.kind}, ${bsl.status.toLowerCase()})` : 'no immediate overhead cluster'} and underlying sell-side liquidity at ${ssl ? `${fmtPrice(ssl.price, dp)} (${ssl.kind}, ${ssl.status.toLowerCase()})` : 'no immediate downside cluster'}`,
      eqText,
      prevDayText,
      `Because neither side has recorded a confirmed closed-candle sweep or a consumed breakout recently (${consumedPools.length} older pool(s) consumed historically), stop-run liquidity has not yet provided a fresh directional trigger`,
      `Market implications are clear: entering in the middle of untouched opposing pools exposes positions to stop-seeking swings in either direction before genuine expansion begins`,
      `Confirmation requires price to probe an active BSL or SSL pool and either close decisively back inside (confirming a sweep) or close cleanly beyond with follow-through (confirming a breakout)`,
      `Because spot ${asset} trades over-the-counter without centralized order-book depth, these zones represent structural stop inferences rather than visible order flow. ${watchNext}`,
    ]);
  }

  return {
    stageNumber: 4,
    id: 'LIQUIDITY',
    title: `${tf} Liquidity & Sweeps`,
    status: 'AVAILABLE',
    directionalLean: lean,
    briefNarrative,
    detailedNarrative,
    narrative: detailedNarrative,
    evidenceSummary: `Pools: ${liq.pools.length} (EQH ${liq.eqhPools.length}, EQL ${liq.eqlPools.length}) | Confirmed Sweeps: ${confirmedSweeps.length} | Developing Candidates: ${potentialSweeps.length + breakCandidates.length}.`,
    conflictingEvidence,
    confirmationRequirements:
      'Confirmed sweeps require a completed candle closing back inside the pool plus subsequent structural shift.',
    invalidationNote,
    watchNext,
    conceptNote:
      'Confirmed sweeps close back inside a pierced swing level, whereas potential sweeps remain unconfirmed until candle close.',
  };
}

// ============================================================================
// STAGE 5: AMD CYCLE NARRATIVE (SECTION 5)
// ============================================================================

function composeAmdStage(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport,
  dp: number,
  seed: string
): AiStageNarrative {
  const amd: AmdAnalysis | undefined = report.intelligence?.amd;
  const tf = amd?.timeframe ?? integrity.sourceTimeframe;
  const tfFull = tfLabel(tf);
  const asset = assetDisplayName(integrity.symbol);

  if (!amd || amd.classification === 'NO_CLEAR_AMD_PATTERN') {
    const reason =
      amd?.limitations?.[0] ??
      amd?.summary ??
      `current ${tf} candles do not display the required sequence of bounded consolidation, liquidity sweep, and directional displacement`;

    const briefNarrative = joinSentences([
      `The analytical engine has not identified a clear Accumulation, Manipulation, or Distribution (AMD) pattern on the ${tfFull} timeframe for ${asset}`,
      `Rather than forcing a cycle label, the engine flags insufficient AMD sequence evidence because ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`,
      amd?.nextEventToWatch || `Wait for a well-defined ${tf} consolidation range followed by a verified liquidity sweep before applying AMD context`,
    ]);

    const detailedNarrative = joinSentences([
      `On the ${tfFull} timeframe, AMD classification stands at No Clear AMD Pattern (evidence quality: ${amd?.evidenceQuality ?? 'WEAK'}) because the market has not satisfied the strict causal criteria separating genuine cycle behaviour from ordinary price noise`,
      `Specifically, ${amd?.summary || reason}. An institutional AMD hypothesis requires distinct, verifiable stages: bounded low-efficiency accumulation with repeated boundary reactions, a stop-run manipulation probe outside the range, and decisive displacement into distribution`,
      `Conflicting or incomplete stage markers prevent forcing a premature classification, which protects traders from imagining manipulation traps where standard trend or choppy rotation is actually unfolding`,
      `Market implications are straightforward: AMD currently contributes zero directional confluence to the trade evaluation, placing primary weight back on verified market structure and S&R zones`,
      `Confirmation of a new AMD sequence would require ${asset} to first carve a tight multi-bar consolidation range on ${tf} and then produce a closed-candle sweep of one boundary`,
      amd?.invalidatingConditions?.[0] || `Continue relying on core ${tf} structure until clean range-and-sweep geometry develops`,
    ]);

    return {
      stageNumber: 5,
      id: 'AMD',
      title: `${tf} AMD Cycle Analysis`,
      status: amd ? 'PARTIAL' : 'UNAVAILABLE',
      directionalLean: 'NEUTRAL',
      briefNarrative,
      detailedNarrative,
      narrative: detailedNarrative,
      evidenceSummary: `AMD: NO CLEAR PATTERN (${amd?.evidenceQuality ?? 'WEAK'} evidence on ${tf}).`,
      conflictingEvidence: 'Required range compression, sweep, and displacement sequence is incomplete.',
      confirmationRequirements: `Requires a clean bounded ${tf} range followed by a verified liquidity sweep and displacement close.`,
      invalidationNote: amd?.invalidatingConditions?.[0] ?? 'No active AMD pattern to invalidate.',
      watchNext:
        amd?.nextEventToWatch ??
        `Monitor for a clean multi-bar ${tf} range compression before expecting an AMD manipulation phase.`,
      conceptNote:
        'AMD is a causal structural hypothesis that is never forced when range compression, sweep, or displacement evidence is missing.',
    };
  }

  const rangeText = amd.rangeBounds
    ? `${fmtZone(amd.rangeBounds.low, amd.rangeBounds.high, dp)} (${amd.rangeBounds.barCount} bars, ${amd.rangeBounds.widthAtr.toFixed(2)} ATR wide, ${amd.rangeBounds.upperReactionCount} upper and ${amd.rangeBounds.lowerReactionCount} lower reactions)`
    : 'unbounded recent structure';

  const liqEventText = amd.involvedLiquidityEvent
    ? `${amd.involvedLiquidityEvent.classification.replace(/_/g, ' ').toLowerCase()} of ${amd.involvedLiquidityEvent.kind} (${amd.involvedLiquidityEvent.side}) at ${fmtPrice(amd.involvedLiquidityEvent.price, dp)} (${amd.involvedLiquidityEvent.sweepDepthAtr.toFixed(2)} ATR)`
    : 'no confirmed sweep event attached yet';

  const invCond =
    amd.invalidatingConditions[0] ??
    `A decisive closed ${tf} candle violating the active AMD range boundary invalidates the current cycle hypothesis.`;
  const nextWatch =
    amd.nextEventToWatch ||
    `Watch for closed-candle confirmation on ${tf} to validate transition into the next AMD phase.`;

  let briefNarrative: string;
  let detailedNarrative: string;
  let lean: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNCLEAR' = 'NEUTRAL';
  let conflictingEvidence: string;

  switch (amd.classification) {
    case 'ACCUMULATION':
      lean = 'NEUTRAL';
      conflictingEvidence = 'Direction remains unresolved inside accumulation because either boundary can be swept first as manipulation.';
      briefNarrative = joinSentences([
        pickVariant(`${seed}:amd:acc`, [
          `${asset} is currently classified in an Accumulation phase on ${tfFull}, compressing within ${rangeText}`,
          `On the ${tfFull} timeframe, ${asset} exhibits tight Accumulation behaviour bounded inside ${rangeText}`,
        ]),
        `Low directional efficiency and repeated boundary reactions suggest liquidity is building above range highs and below range lows ahead of an eventual expansion`,
        nextWatch,
      ]);
      detailedNarrative = joinSentences([
        `AMD analysis on ${tfFull} identifies an Accumulation hypothesis (${amd.evidenceQuality} evidence) contained inside ${rangeText}`,
        `Supporting evidence shows ${amd.supportingEvidence[0] || amd.summary}, reflecting compressed volatility where orders cluster above the range ceiling and beneath the range floor`,
        `Conflicting directional signals are inherent to accumulation: attempting to predict the breakout direction from the middle of a compressed box carries high whipsaw risk because stop-run manipulation frequently sweeps one side before the real move launches`,
        `Market implications favour holding fire until price reaches an extreme boundary and reveals whether stops are swept and reclaimed (manipulation) or decisively broken with displacement`,
        `Confirmation of the next stage requires a clear probe outside ${amd.rangeBounds ? fmtZone(amd.rangeBounds.low, amd.rangeBounds.high, dp) : 'the range'}—a sharp rejection back inside initiates Manipulation, whereas sustained multi-bar expansion initiates Distribution`,
        `Invalidation: ${invCond} ${nextWatch}`,
      ]);
      break;

    case 'POTENTIAL_MANIPULATION':
      lean = amd.directionalInterpretation === 'BULLISH' ? 'BULLISH' : amd.directionalInterpretation === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';
      conflictingEvidence = 'The stop-run probe has not yet produced confirmed opposite-side displacement, so genuine breakout continuation remains possible.';
      briefNarrative = joinSentences([
        `${asset} is showing Potential Manipulation on ${tfFull} following ${liqEventText} outside ${rangeText}`,
        `While this probe resembles a stop-run trap, the engine treats it strictly as a developing hypothesis until a completed candle reclaims the range and triggers opposite displacement`,
        nextWatch,
      ]);
      detailedNarrative = joinSentences([
        `On ${tfFull}, AMD evaluation flags Potential Manipulation (${amd.evidenceQuality} evidence) anchored around ${rangeText} and involving ${liqEventText}`,
        `Supporting evidence notes that ${amd.supportingEvidence[0] || amd.summary}, indicating that resting stops beyond the range extreme have been probed`,
        `However, conflicting breakout risk remains elevated: without a completed closed-candle reclaim back inside the range and subsequent opposite-direction displacement, this probe can easily evolve into a legitimate directional breakout`,
        `In institutional risk management, potential manipulation serves as an alert to prepare—not a signal to front-run an unconfirmed reversal`,
        `Confirmation of Confirmed Manipulation requires price to close back inside the prior range and print a lower-timeframe structural shift away from the swept extreme`,
        `Invalidation: ${invCond} ${nextWatch}`,
      ]);
      break;

    case 'CONFIRMED_MANIPULATION':
      lean = amd.directionalInterpretation === 'BULLISH' ? 'BULLISH' : amd.directionalInterpretation === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';
      conflictingEvidence = 'Distribution expansion is not yet confirmed until price displaces cleanly out of the opposing side of the accumulation range.';
      briefNarrative = joinSentences([
        `${asset} has registered Confirmed Manipulation on ${tfFull} after ${liqEventText} followed by a closed-candle reclaim into ${rangeText}`,
        `This sequence indicates trapped breakout participants on the swept side and sets the stage for potential ${lean.toLowerCase()} distribution if displacement follows`,
        nextWatch,
      ]);
      detailedNarrative = joinSentences([
        `AMD structure on ${tfFull} has progressed to Confirmed Manipulation (${amd.evidenceQuality} evidence) after ${liqEventText} resolved with a decisive closed-candle reclaim back inside ${rangeText}`,
        `Supporting evidence confirms ${amd.supportingEvidence[0] || amd.summary}, suggesting that stops on the swept boundary were absorbed rather than sustaining breakout continuation`,
        `Even with confirmed manipulation, conflicting structural risk persists until price generates strong directional displacement across the range midpoint and clears the opposing boundary`,
        `Market implications tilt directional attention toward ${lean === 'BULLISH' ? 'upside distribution' : lean === 'BEARISH' ? 'downside distribution' : 'post-sweep expansion'}, provided lower-timeframe structure aligns with the reclaim`,
        `Confirmation of the final Distribution stage requires sustained closed-candle expansion away from the manipulation extreme and a confirmed structural break on the execution timeframe`,
        `Invalidation: ${invCond} ${nextWatch}`,
      ]);
      break;

    case 'BULLISH_DISTRIBUTION':
      lean = 'BULLISH';
      conflictingEvidence = 'Late-stage distribution moves can become overextended if price advances far from the breakout origin without a retest.';
      briefNarrative = joinSentences([
        `${asset} is advancing in a Bullish Distribution phase on ${tfFull}, expanding upward out of prior range structure (${rangeText})`,
        `Bullish displacement confirms buyers have transitioned from liquidity collection into active upward markup`,
        nextWatch,
      ]);
      detailedNarrative = joinSentences([
        `On ${tfFull}, the AMD engine classifies price in Bullish Distribution (${amd.evidenceQuality} evidence), reflecting confirmed upside expansion away from ${rangeText}${amd.involvedLiquidityEvent ? ` following ${liqEventText}` : ''}`,
        `Supporting evidence confirms ${amd.supportingEvidence[0] || amd.summary}, demonstrating that demand has overcome range supply and shifted the market into active markup`,
        `Conflicting risk during distribution centers on timing: chasing stretched green candles far above the range ceiling degrades risk-to-reward and increases exposure to sharp profit-taking pullbacks`,
        `Market implications favour buying disciplined pullbacks into reclaimed support or waiting for fresh lower-timeframe continuation structure rather than entering late at resistance`,
        `Confirmation of ongoing distribution relies on higher lows holding above the prior range midpoint and upper breakout zone`,
        `Invalidation: ${invCond} ${nextWatch}`,
      ]);
      break;

    case 'BEARISH_DISTRIBUTION':
      lean = 'BEARISH';
      conflictingEvidence = 'Extended downside distribution runs face sharp short-covering snaps near major support if entered late.';
      briefNarrative = joinSentences([
        `${asset} is unfolding in a Bearish Distribution phase on ${tfFull}, expanding downward out of prior range structure (${rangeText})`,
        `Decisive bearish displacement shows sellers have moved from stop-run liquidity capture into active markdown`,
        nextWatch,
      ]);
      detailedNarrative = joinSentences([
        `On ${tfFull}, AMD classification confirms Bearish Distribution (${amd.evidenceQuality} evidence) as price drives lower away from ${rangeText}${amd.involvedLiquidityEvent ? ` after ${liqEventText}` : ''}`,
        `Supporting evidence highlights ${amd.supportingEvidence[0] || amd.summary}, signalling that supply has taken decisive control and initiated markdown expansion`,
        `Conflicting risk arises when price extends too far beneath the breakdown zone without a retest, as oversold snaps into prior support can squeeze late short entries`,
        `Market implications favour evaluating bearish continuation on controlled retracements back toward broken range support turned resistance, paired with lower-timeframe rejection`,
        `Confirmation of sustained markdown requires lower highs to remain capped beneath the broken range boundary while sellers defend rallies`,
        `Invalidation: ${invCond} ${nextWatch}`,
      ]);
      break;
  }

  return {
    stageNumber: 5,
    id: 'AMD',
    title: `${tf} AMD Cycle Analysis`,
    status: 'AVAILABLE',
    directionalLean: lean,
    briefNarrative,
    detailedNarrative,
    narrative: detailedNarrative,
    evidenceSummary: `AMD: ${amd.classification.replace(/_/g, ' ')} (${amd.evidenceQuality} evidence) on ${tf}.`,
    conflictingEvidence,
    confirmationRequirements: nextWatch,
    invalidationNote: invCond,
    watchNext: nextWatch,
    conceptNote: amd.hypothesisDisclaimer,
  };
}

// ============================================================================
// STAGE 6: MULTI-TIMEFRAME NARRATIVE (SECTION 6)
// ============================================================================

function composeMultiTimeframeStage(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport,
  _dp: number,
  seed: string
): AiStageNarrative {
  const mtf: MultiTimeframeAnalysis | undefined = report.intelligence?.multiTimeframe;
  const asset = assetDisplayName(integrity.symbol);

  if (!mtf) {
    const brief = joinSentences([
      `Multi-timeframe alignment data is currently unavailable for ${asset}`,
      `No higher- or lower-timeframe comparison can be performed until candle series load across core horizons`,
      `Load D1, H4, H1, and M15 candles to evaluate cross-timeframe agreement`,
    ]);
    const detailed = joinSentences([
      `The Multi-Timeframe Alignment engine cannot evaluate cross-horizon confluence for ${asset} because no verified candle series are currently loaded across the core D1, H4, H1, and M15 tiers`,
      `Under institutional analytical standards, unloaded timeframes are strictly classified as UNLOADED and are never permitted to inherit trend direction or award synthetic confluence points from another timeframe`,
      `Without independent higher-timeframe context (D1 and H4) paired with intraday execution structure (H1 and M15), there is no objective way to distinguish a trend-aligned pullback from a counter-trend trap`,
      `Conflicting risk is elevated whenever a trader acts on partial single-bar snapshots without verifying whether opposing order flow dominates adjacent horizons`,
      `Confirmation requires loading at least the primary structural timeframe plus intraday execution feeds via on-demand candle sync from the market data provider`,
      `No multi-timeframe invalidation level can be defined until core series populate; load D1, H4, H1, and M15 candles before committing to directional setups`,
    ]);
    return {
      stageNumber: 6,
      id: 'MULTI_TIMEFRAME',
      title: 'Multi-Timeframe Alignment',
      status: 'UNAVAILABLE',
      directionalLean: 'UNCLEAR',
      briefNarrative: brief,
      detailedNarrative: detailed,
      narrative: detailed,
      evidenceSummary: '0 core timeframes loaded.',
      conflictingEvidence: 'All core MTF horizons are currently unloaded.',
      confirmationRequirements: 'Load D1, H4, H1, and M15 data to confirm cross-timeframe agreement.',
      invalidationNote: 'MTF invalidation rules apply once core timeframes are loaded.',
      watchNext: 'Load missing core timeframes (H4, H1, M15) on demand.',
      conceptNote:
        'Unloaded timeframes are always marked UNLOADED and never inherit bias from another timeframe.',
    };
  }

  const orderedCore: ReadonlyArray<MtfTimeframeCode> = ['D1', 'H4', 'H1', 'M15'];
  const loadedFrames: MtfSingleFrameSummary[] = orderedCore
    .map((tf) => mtf.frames[tf])
    .filter((f): f is MtfSingleFrameSummary => Boolean(f && f.status === 'LOADED'));
  const unloadedFrames: MtfTimeframeCode[] = orderedCore.filter(
    (tf) => mtf.frames[tf]?.status !== 'LOADED'
  );

  const bullFrames = loadedFrames.filter((f) => f.trendDirection === 'BULLISH').map((f) => f.timeframe);
  const bearFrames = loadedFrames.filter((f) => f.trendDirection === 'BEARISH').map((f) => f.timeframe);
  const neutralFrames = loadedFrames.filter((f) => f.trendDirection === 'NEUTRAL').map((f) => f.timeframe);

  const hasConflict =
    (bullFrames.length > 0 && bearFrames.length > 0) || mtf.conflictNotes.length > 0;
  const h4Notice = mtf.h4UnavailableNotice ? `${mtf.h4UnavailableNotice} ` : '';

  const describeFrame = (tf: MtfTimeframeCode): string | null => {
    const f = mtf.frames[tf];
    if (!f) return null;
    if (f.status !== 'LOADED') return `${tf} is ${f.status.replace(/_/g, ' ').toLowerCase()}`;
    return `${tf} reads ${f.trendDirection.toLowerCase()} (${f.regime.toLowerCase()}, ${f.confirmedCandleCount} bars)`;
  };

  const frameBreakdown = orderedCore.map(describeFrame).filter(Boolean).join('; ');

  let briefNarrative: string;
  let detailedNarrative: string;
  let conflictingEvidence: string;
  let invalidationNote: string;

  if (unloadedFrames.length >= 3 || loadedFrames.length <= 1) {
    conflictingEvidence = `Required timeframe data (${unloadedFrames.join(', ')}) has not been loaded, so multi-timeframe alignment cannot yet be confirmed.`;
    briefNarrative = joinSentences([
      `${h4Notice}Multi-timeframe coverage for ${asset} is currently limited because ${formatList(unloadedFrames)} ${unloadedFrames.length === 1 ? 'has' : 'have'} not been loaded`,
      loadedFrames.length === 1
        ? `Only ${loadedFrames[0].timeframe} is verified (${loadedFrames[0].trendDirection.toLowerCase()} bias), and unloaded timeframes are strictly excluded rather than inheriting ${loadedFrames[0].timeframe} direction`
        : `No core timeframes have sufficient loaded candles to confirm alignment`,
      `Load ${formatList(unloadedFrames)} before relying on multi-timeframe confluence for execution timing`,
    ]);
    invalidationNote = `Current single-timeframe context is invalidated if loaded higher-timeframe structure reverses or once missing ${formatList(unloadedFrames)} series load with opposing bias.`;
    detailedNarrative = joinSentences([
      `${h4Notice}Independent per-timeframe inspection across D1, H4, H1, and M15 shows insufficient multi-timeframe coverage (${frameBreakdown})`,
      `Under strict analytical honesty, the engine never projects or inherits the direction of ${loadedFrames[0]?.timeframe ?? 'a loaded horizon'} onto unloaded timeframes such as ${formatList(unloadedFrames)}`,
      `Supporting context is therefore restricted solely to ${loadedFrames.length > 0 ? `${loadedFrames.map((f) => `${f.timeframe} (${f.trendDirection.toLowerCase()})`).join(' and ')}` : 'no loaded frames'}, while intraday structural refinement and entry timing remain unverified`,
      `Conflicting risk stems from blind spots on lower horizons: entering solely on a daily bar without checking H4, H1, or M15 structure risks executing directly into an intraday counter-trend swing`,
      `Confirmation requires loading the missing timeframes (${formatList(unloadedFrames)}) on demand and confirming that execution-timeframe structure aligns with higher-timeframe direction`,
      `${mtf.entryConfirmationNeeded || `Load ${formatList(unloadedFrames)} to complete multi-timeframe validation before committing to a directional setup.`}`,
    ]);
  } else if (hasConflict) {
    const htfBull = mtf.frames.D1?.trendDirection === 'BULLISH' || mtf.frames.H4?.trendDirection === 'BULLISH';
    const htfBear = mtf.frames.D1?.trendDirection === 'BEARISH' || mtf.frames.H4?.trendDirection === 'BEARISH';
    const ltfBull = mtf.frames.M15?.trendDirection === 'BULLISH' || mtf.frames.H1?.trendDirection === 'BULLISH';
    const ltfBear = mtf.frames.M15?.trendDirection === 'BEARISH' || mtf.frames.H1?.trendDirection === 'BEARISH';

    const conflictScenario =
      htfBear && ltfBull
        ? `Higher-timeframe structure (${formatList(bearFrames)}) remains bearish, whereas lower-timeframe price action (${formatList(bullFrames)}) is showing temporary bullish pressure—often indicating a short-term retracement rather than a confirmed higher-timeframe reversal`
        : htfBull && ltfBear
          ? `Higher-timeframe structure (${formatList(bullFrames)}) remains bullish, whereas lower-timeframe momentum (${formatList(bearFrames)}) is pulling back bearishly—indicating a corrective retracement until higher-timeframe support breaks`
          : `Loaded timeframes disagree sharply, with ${formatList(bullFrames)} leaning bullish against ${formatList(bearFrames)} leaning bearish`;

    conflictingEvidence = mtf.conflictNotes[0] || conflictScenario;
    invalidationNote = `If lower-timeframe counter-trend pressure expands into a confirmed ${mtf.dominantTimeframe ?? 'higher-timeframe'} Change of Character, the dominant trend thesis must be abandoned.`;

    briefNarrative = joinSentences([
      `${h4Notice}${conflictScenario}`,
      unloadedFrames.length > 0
        ? `Note that ${formatList(unloadedFrames)} remain unloaded and are not assumed to agree with either side`
        : `Because higher and lower horizons are out of sync, directional conviction is reduced`,
      mtf.entryConfirmationNeeded ||
        `A continuation setup should only be considered after lower-timeframe structure realigns with the dominant timeframe`,
    ]);

    detailedNarrative = joinSentences([
      `${h4Notice}Cross-horizon inspection reveals active timeframe divergence across ${asset}: ${frameBreakdown}`,
      `Specifically, ${conflictScenario}`,
      `Agreeing timeframes on the bullish side include ${bullFrames.length > 0 ? formatList(bullFrames) : 'none'}, whereas bearish control appears on ${bearFrames.length > 0 ? formatList(bearFrames) : 'none'}${neutralFrames.length > 0 ? ` and neutral/ranging readings appear on ${formatList(neutralFrames)}` : ''}${unloadedFrames.length > 0 ? `; unloaded horizons (${formatList(unloadedFrames)}) remain explicitly excluded` : ''}`,
      `In institutional execution, conflicting lower-timeframe flow warns against jumping in blindly: fighting a fresh lower-timeframe rally inside a bearish higher-timeframe trend often triggers premature stop-outs before the retracement finishes`,
      `Confirmation requires lower-timeframe structure (H1/M15) to print a verified Change of Character back in the direction of the dominant ${mtf.dominantTimeframe ?? 'higher'} trend`,
      `${invalidationNote} ${mtf.entryConfirmationNeeded}`,
    ]);
  } else {
    const alignedDir = mtf.alignmentBias.toLowerCase();
    const agreeingList =
      mtf.alignmentBias === 'BULLISH'
        ? bullFrames
        : mtf.alignmentBias === 'BEARISH'
          ? bearFrames
          : neutralFrames;

    conflictingEvidence =
      unloadedFrames.length > 0
        ? `${formatList(unloadedFrames)} remain unloaded, limiting full cross-horizon certainty.`
        : 'No material directional conflict is present among loaded timeframes.';
    invalidationNote = `Cross-timeframe agreement weakens immediately if lower timeframes (H1 or M15) break counter-trend structure and begin contesting ${mtf.dominantTimeframe ?? 'higher-timeframe'} control.`;

    briefNarrative = joinSentences([
      pickVariant(`${seed}:mtf:align`, [
        `${h4Notice}Loaded timeframes (${formatList(agreeingList)}) are aligned in a ${alignedDir} posture for ${asset}, reinforcing directional clarity`,
        `${h4Notice}Multi-timeframe inspection shows constructive ${alignedDir} agreement across ${formatList(agreeingList)}`,
      ]),
      unloadedFrames.length > 0
        ? `Unloaded horizons (${formatList(unloadedFrames)}) are excluded and never awarded synthetic alignment credit`
        : `Higher-timeframe context and lower-timeframe execution structure are pulling in the same direction`,
      mtf.entryConfirmationNeeded ||
        `Monitor lower-timeframe pullbacks into verified zones to time entries cleanly in the ${alignedDir} direction`,
    ]);

    detailedNarrative = joinSentences([
      `${h4Notice}Independent evaluation across loaded horizons shows ${mtf.coverageStatus.replace(/_/g, ' ').toLowerCase()} with a unified ${alignedDir} alignment bias (${frameBreakdown})`,
      `Supporting evidence confirms that ${formatList(agreeingList)} share a consistent directional structure without opposing lower-timeframe counter-trend breaks`,
      unloadedFrames.length > 0
        ? `Transparency caveat: ${formatList(unloadedFrames)} remain unloaded and carry zero assumed weight; full institutional coverage improves once all four core horizons are synchronized`
        : `All four core horizons (D1, H4, H1, and M15) are loaded and independently verified, eliminating blind-spot assumptions across swing and intraday tiers`,
      `Market implications are supportive for disciplined trend-aligned setups because higher-timeframe order flow and intraday structure are working cooperatively rather than competing`,
      `Confirmation still requires price to engage a verified S&R or liquidity zone rather than chasing extended candles mid-move`,
      `${invalidationNote} ${mtf.entryConfirmationNeeded}`,
    ]);
  }

  return {
    stageNumber: 6,
    id: 'MULTI_TIMEFRAME',
    title: 'Multi-Timeframe Alignment',
    status:
      mtf.coverageStatus === 'FULL_STRUCTURAL_AGREEMENT'
        ? 'AVAILABLE'
        : loadedFrames.length > 0
          ? 'PARTIAL'
          : 'UNAVAILABLE',
    directionalLean:
      loadedFrames.length === 0
        ? 'UNCLEAR'
        : hasConflict
          ? 'UNCLEAR'
          : mtf.alignmentBias === 'BULLISH'
            ? 'BULLISH'
            : mtf.alignmentBias === 'BEARISH'
              ? 'BEARISH'
              : 'NEUTRAL',
    briefNarrative,
    detailedNarrative,
    narrative: detailedNarrative,
    evidenceSummary: `Loaded: ${loadedFrames.map((f) => `${f.timeframe}=${f.trendDirection}`).join(', ') || 'None'} | Unloaded: ${unloadedFrames.join(', ') || 'None'}.`,
    conflictingEvidence,
    confirmationRequirements: mtf.entryConfirmationNeeded,
    invalidationNote,
    watchNext:
      unloadedFrames.length > 0
        ? `Load missing core timeframes (${unloadedFrames.join(', ')}) or monitor ${loadedFrames[loadedFrames.length - 1]?.timeframe ?? 'loaded'} closes for alignment.`
        : mtf.entryConfirmationNeeded,
    conceptNote:
      'Higher timeframes define directional context while lower timeframes confirm entry timing; unloaded horizons are never inherited.',
  };
}

// ============================================================================
// STAGE 7: TRADE SETUP EVALUATION NARRATIVE (SECTION 7)
// ============================================================================

function composeScenarioNarrative(
  sc: DirectionalSetupScenario,
  dp: number,
  isInvalidated: boolean
): string {
  const isBuy = sc.direction === 'BUY';
  const sideWord = isBuy ? 'bullish (BUY)' : 'bearish (SELL)';
  const entryZone = fmtZone(sc.entryZoneMin, sc.entryZoneMax, dp);

  if (isInvalidated) {
    return joinSentences([
      `The ${sideWord} setup on ${sc.sourceTimeframe} is no longer valid because price has crossed its structural invalidation boundary at ${fmtPrice(sc.invalidationLevel, dp)}`,
      `Original parameters (entry ${entryZone}, stop ${fmtPrice(sc.stopLoss, dp)}, TP1 ${fmtPrice(sc.tp1, dp)}) are archived as void; wait for fresh structure to form before evaluating a new ${sc.direction} thesis`,
    ]);
  }

  if (!sc.geometryValid) {
    return joinSentences([
      `The ${sideWord} scenario on ${sc.sourceTimeframe} is blocked by geometry validation (${sc.geometryErrors.join('; ') || 'invalid level ordering'})`,
      `No entry should be considered until verified structural zones produce clean stop-loss and target geometry`,
    ]);
  }

  const supportNote = sc.supportingReasons[0] ?? `aligned ${sc.sourceTimeframe} structure around ${sc.keyZoneLabel}`;
  const opposeNote = sc.opposingReasons[0] ?? 'opposing intraday volatility remains a risk';

  return joinSentences([
    `The independent ${sideWord} case (evidence score ${sc.evidenceScore.toFixed(1)}, M15 status ${sc.m15ConfirmationStatus.toLowerCase()}) centers on ${entryZone} anchored by ${sc.keyZoneLabel}, supported by ${supportNote}`,
    `Risk parameters place structural stop-loss at ${fmtPrice(sc.stopLoss, dp)} with targets at TP1 ${fmtPrice(sc.tp1, dp)} (${sc.riskRewardTp1.toFixed(2)}R) and TP2 ${fmtPrice(sc.tp2, dp)} (${sc.riskRewardTp2.toFixed(2)}R)`,
    `Key headwind: ${opposeNote}. Execution requires: ${sc.confirmationRequired} Setup invalidates beyond ${fmtPrice(sc.invalidationLevel, dp)} (${sc.invalidationReason})`,
  ]);
}

function composeTradeSetupStage(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport,
  dp: number,
  seed: string
): {
  stage: AiStageNarrative;
  part6Narratives: AiMarketCommentaryResponse['part6Narratives'];
} {
  const ts: TradeSetupEvaluation | undefined = report.intelligence?.tradeSetup;
  const asset = assetDisplayName(integrity.symbol);
  const tf = ts?.timeframe ?? integrity.sourceTimeframe;
  const tfFull = tfLabel(tf);

  if (!ts) {
    const brief = joinSentences([
      `Trade setup evaluation is currently unavailable for ${asset} on ${tfFull}`,
      `No BUY or SELL proposal can be formed without completed analytical module outputs`,
      `Wait for candle synchronization and structural evaluation before assessing trade opportunities`,
    ]);
    const detailed = joinSentences([
      `The Trade Setup Evaluation engine is currently on standby for ${asset} on the ${tfFull} timeframe because prerequisite analytical outputs from Market Structure, Support & Resistance, Liquidity, AMD, and Multi-Timeframe modules have not finished populating`,
      `Rather than fabricating an artificial BUY or SELL level without verified swing pivots, ATR-bounded zones, and symmetric risk geometry, the engine withholds all directional trade proposals until complete inputs are validated`,
      `Supporting evidence cannot yet be scored for either buyers or sellers, and no entry zone, structural stop-loss, or take-profit objective can pass mandatory risk-to-reward geometry verification`,
      `Conflicting operational risk occurs when decisions are rushed during incomplete data syncs, as unverified price feeds can distort structural boundaries and invalidation thresholds`,
      `Confirmation requires full synchronization of closed ${tf} candle bars and completion of all upstream analytical checks across Modules 1 through 5`,
      `Wait for the analytical pipeline to complete and refresh market candles before assessing conditional BUY, conditional SELL, WAIT, or NO TRADE verdicts`,
    ]);
    return {
      stage: {
        stageNumber: 7,
        id: 'TRADE_SETUP',
        title: 'Trade Setup Evaluation',
        status: 'UNAVAILABLE',
        directionalLean: 'UNCLEAR',
        briefNarrative: brief,
        detailedNarrative: detailed,
        narrative: detailed,
        evidenceSummary: 'Trade evaluation module not loaded.',
        conflictingEvidence: 'Missing module outputs block setup scoring.',
        confirmationRequirements: 'Requires full Modules 1–5 output before evaluating setups.',
        invalidationNote: 'No active setup invalidation boundary.',
        watchNext: 'Refresh market candles to compute trade setup evaluation.',
        conceptNote:
          'Trade setups are evaluated only after structure, S&R, liquidity, MTF, and risk geometry pass validation.',
      },
      part6Narratives: {
        bullishNarrative: 'Bullish setup evaluation is unavailable until candle data loads.',
        bearishNarrative: 'Bearish setup evaluation is unavailable until candle data loads.',
        comparisonNarrative: 'Directional comparison is unavailable without verified module outputs.',
        recommendationNarrative: 'NO TRADE — awaiting verified analytical data.',
      },
    };
  }

  const invalidated = isSetupInvalidated(ts);
  const activeSc = getActiveScenario(ts);
  const bull = ts.bullishScenario;
  const bear = ts.bearishScenario;
  const confluenceStr = `${ts.confluence.passedCount}/${ts.confluence.totalChecks}`;
  const failedChecks = ts.confluence.checks
    .filter((c) => c.status === 'FAILED' || c.status === 'DEVELOPING' || c.status === 'UNAVAILABLE')
    .map((c) => `${c.label.toLowerCase()} (${c.status.toLowerCase()})`);
  const passedChecks = ts.confluence.checks
    .filter((c) => c.status === 'PASSED')
    .map((c) => c.label.toLowerCase());

  const bullInvalidated = invalidated && ts.preferredDirection === 'BULLISH';
  const bearInvalidated = invalidated && ts.preferredDirection === 'BEARISH';

  const bullishNarrative = composeScenarioNarrative(bull, dp, bullInvalidated);
  const bearishNarrative = composeScenarioNarrative(bear, dp, bearInvalidated);
  const comparisonNarrative = joinSentences([
    `Symmetric evaluation scores bullish evidence at ${bull.evidenceScore.toFixed(1)} versus bearish evidence at ${bear.evidenceScore.toFixed(1)}, favouring the ${ts.comparison.strongerSide.toLowerCase()} side overall`,
    ts.comparison.summary,
    ts.comparison.conflictingEvidence.length > 0
      ? `Primary conflicting factors include ${formatList(ts.comparison.conflictingEvidence.slice(0, 2))}`
      : `Confluence passes ${confluenceStr} structured checks (${ts.confluence.tier.toLowerCase()} tier; this count reflects checklist alignment, not a win-rate probability)`,
  ]);

  let briefNarrative: string;
  let detailedNarrative: string;
  let recommendationNarrative: string;
  let lean: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNCLEAR';

  if (invalidated) {
    lean = 'NEUTRAL';
    briefNarrative = joinSentences([
      pickVariant(`${seed}:ts:inv`, [
        `The original ${activeSc.direction} setup on ${tfFull} is no longer valid because ${asset} has crossed its structural invalidation level at ${fmtPrice(activeSc.invalidationLevel, dp)}`,
        `Setup status is INVALIDATED: price breached the structural invalidation threshold at ${fmtPrice(activeSc.invalidationLevel, dp)}, voiding the prior ${activeSc.direction} plan`,
      ]),
      `Continuing to execute an invalidated thesis violates disciplined risk management even if the broader trend later resumes`,
      `Stand aside until fresh ${tf} structure establishes a new verified zone and invalidation level`,
    ]);
    recommendationNarrative = `INVALIDATED (${ts.decisionLabel}): The original ${activeSc.direction} setup is no longer valid after breaching ${fmtPrice(activeSc.invalidationLevel, dp)}. Do not enter on expired levels; wait for fresh structural confirmation.`;
    detailedNarrative = joinSentences([
      `The Trade Setup Evaluation engine marks the current opportunity as INVALIDATED because ${asset} violated the structural invalidation boundary at ${fmtPrice(activeSc.invalidationLevel, dp)} (${activeSc.invalidationReason})`,
      `Previously mapped entry coordinates (${fmtZone(activeSc.entryZoneMin, activeSc.entryZoneMax, dp)}) and stop placement (${fmtPrice(activeSc.stopLoss, dp)}) are formally retired so stale setups are never traded after structural failure`,
      `Supporting context shows ${confluenceStr} checklist items passing overall, yet the failed invalidation safeguard overrides secondary confluence because structural premise integrity is mandatory`,
      `Conflicting price action demonstrates that opposing order flow absorbed the expected defense zone, forcing a neutral reset until the market reveals whether this break sparks a full reversal or a deeper re-accumulation base`,
      `Re-engagement requires a fresh closed ${tf} candle structure, a newly verified S&R or liquidity anchor, and renewed lower-timeframe confirmation`,
      `Watch how price behaves around ${fmtPrice(activeSc.invalidationLevel, dp)} over upcoming closed bars; manual decision support strictly advises waiting rather than attempting to average into a broken setup`,
    ]);
  } else if (ts.decision === 'BUY_CONDITIONAL') {
    lean = 'BULLISH';
    const entryZone = fmtZone(bull.entryZoneMin, bull.entryZoneMax, dp);
    briefNarrative = joinSentences([
      pickVariant(`${seed}:ts:buy`, [
        `Bullish evidence is favourable for a conditional BUY setup in ${asset} on ${tfFull} (${confluenceStr} checks passed), targeting entries inside ${entryZone}`,
        `The trade evaluation module issues a conditional BUY stance on ${tfFull} (${confluenceStr} confluence), with bullish alignment supporting long interest inside ${entryZone}`,
      ]),
      `Execution still requires confirmation (${bull.confirmationRequired.replace(/\.$/, '')}) while keeping structural risk defined below ${fmtPrice(bull.stopLoss, dp)} for ${bull.riskRewardTp1.toFixed(2)}R toward ${fmtPrice(bull.tp1, dp)}`,
      `A decisive close beneath ${fmtPrice(bull.invalidationLevel, dp)} invalidates the bullish setup`,
    ]);
    recommendationNarrative = `BUY (Conditional): Bullish evidence outweighs bearish pressure (${bull.evidenceScore.toFixed(1)} vs ${bear.evidenceScore.toFixed(1)}, ${confluenceStr} checks). Potential entry sits at ${entryZone} once confirmation triggers, with stop at ${fmtPrice(bull.stopLoss, dp)}, TP1 at ${fmtPrice(bull.tp1, dp)}, and invalidation below ${fmtPrice(bull.invalidationLevel, dp)}.`;
    detailedNarrative = joinSentences([
      `Trade Setup Evaluation supports a conditional BUY decision (${ts.decisionLabel}) on ${tfFull}, backed by ${confluenceStr} passing confluence checks (${formatList(passedChecks.slice(0, 4)) || 'core structural checks'}) and a bullish evidence advantage (${bull.evidenceScore.toFixed(1)} vs ${bear.evidenceScore.toFixed(1)})`,
      `Supporting evidence aligns around ${bull.keyZoneLabel}, defining a potential long entry zone at ${entryZone} with structural stop protection at ${fmtPrice(bull.stopLoss, dp)} and realistic upside objectives at TP1 ${fmtPrice(bull.tp1, dp)} (${bull.riskRewardTp1.toFixed(2)}R) and TP2 ${fmtPrice(bull.tp2, dp)} (${bull.riskRewardTp2.toFixed(2)}R)`,
      `Conflicting factors and risk constraints remain clearly tracked: ${ts.riskAssessment.mainRisk}${failedChecks.length > 0 ? `, while ${formatList(failedChecks.slice(0, 2))} remain watch items` : ''}`,
      `Accordingly, this is a conditional proposal rather than a blind market order—confirmation requires: ${bull.confirmationRequired}`,
      `The bullish thesis is invalidated immediately if ${asset} closes beneath ${fmtPrice(bull.invalidationLevel, dp)} (${bull.invalidationReason})`,
      `Watch price behaviour inside ${entryZone} for verified lower-timeframe demand confirmation before considering manual execution`,
    ]);
  } else if (ts.decision === 'SELL_CONDITIONAL') {
    lean = 'BEARISH';
    const entryZone = fmtZone(bear.entryZoneMin, bear.entryZoneMax, dp);
    briefNarrative = joinSentences([
      pickVariant(`${seed}:ts:sell`, [
        `Bearish evidence is favourable for a conditional SELL setup in ${asset} on ${tfFull} (${confluenceStr} checks passed), with potential short entry interest inside ${entryZone}`,
        `The trade evaluation module issues a conditional SELL stance on ${tfFull} (${confluenceStr} confluence), supported by bearish structural control around ${entryZone}`,
      ]),
      `Confirmation requires ${bear.confirmationRequired.replace(/\.$/, '')}, framing risk above ${fmtPrice(bear.stopLoss, dp)} toward TP1 ${fmtPrice(bear.tp1, dp)} (${bear.riskRewardTp1.toFixed(2)}R)`,
      `A confirmed close above ${fmtPrice(bear.invalidationLevel, dp)} invalidates the bearish setup`,
    ]);
    recommendationNarrative = `SELL (Conditional): Bearish evidence leads (${bear.evidenceScore.toFixed(1)} vs ${bull.evidenceScore.toFixed(1)}, ${confluenceStr} checks). Potential entry sits at ${entryZone} upon confirmation, with stop at ${fmtPrice(bear.stopLoss, dp)}, TP1 at ${fmtPrice(bear.tp1, dp)}, and invalidation above ${fmtPrice(bear.invalidationLevel, dp)}.`;
    detailedNarrative = joinSentences([
      `Trade Setup Evaluation supports a conditional SELL decision (${ts.decisionLabel}) on ${tfFull}, supported by ${confluenceStr} passing confluence checks (${formatList(passedChecks.slice(0, 4)) || 'core bearish checks'}) and stronger bearish evidence (${bear.evidenceScore.toFixed(1)} vs ${bull.evidenceScore.toFixed(1)})`,
      `Supporting structure anchors the potential selling zone at ${entryZone} (${bear.keyZoneLabel}), placing structural stop-loss at ${fmtPrice(bear.stopLoss, dp)} and downside targets at TP1 ${fmtPrice(bear.tp1, dp)} (${bear.riskRewardTp1.toFixed(2)}R) and TP2 ${fmtPrice(bear.tp2, dp)} (${bear.riskRewardTp2.toFixed(2)}R)`,
      `Conflicting risks and cautions are actively monitored: ${ts.riskAssessment.mainRisk}${failedChecks.length > 0 ? `, alongside unresolved items in ${formatList(failedChecks.slice(0, 2))}` : ''}`,
      `Because institutional discipline avoids front-running supply zones, confirmation strictly requires: ${bear.confirmationRequired}`,
      `Invalidation occurs immediately if buyers force a closed candle above ${fmtPrice(bear.invalidationLevel, dp)} (${bear.invalidationReason})`,
      `Watch how ${asset} reacts inside ${entryZone} on lower timeframes for decisive bearish rejection before considering any manual short position`,
    ]);
  } else if (ts.decision === 'WAIT_AWAITING_CONFIRMATION') {
    lean = ts.preferredDirection === 'BULLISH' ? 'BULLISH' : ts.preferredDirection === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';
    const missingItems =
      ts.comparison.missingConfirmation.length > 0
        ? formatList(ts.comparison.missingConfirmation.slice(0, 2))
        : failedChecks.length > 0
          ? formatList(failedChecks.slice(0, 2))
          : 'lower-timeframe confirmation';
    const biasText =
      ts.preferredDirection === 'BEARISH'
        ? 'bearish'
        : ts.preferredDirection === 'BULLISH'
          ? 'bullish'
          : 'mixed';

    const conciseWaitReason =
      firstSentence(ts.decisionRationale) ||
      `Key confirmation checks (${missingItems}) have not yet been satisfied`;
    briefNarrative = joinSentences([
      pickVariant(`${seed}:ts:wait`, [
        `Although the prevailing ${tfFull} bias leans ${biasText}, the application has not identified a sufficiently confirmed entry opportunity (${confluenceStr} checks passed)`,
        `The trade evaluation module recommends WAIT on ${tfFull} because key confirmation requirements remain unsatisfied (${missingItems})`,
      ]),
      conciseWaitReason,
      `The preferred approach is to wait for ${firstSentence(ts.nextRequiredEvent || ts.nextMoveToWatch)}`,
    ]);
    recommendationNarrative = `WAIT (Awaiting Confirmation): ${ts.decisionRationale} Missing requirements: ${missingItems}. Wait for ${ts.nextRequiredEvent || ts.nextMoveToWatch}`;
    detailedNarrative = joinSentences([
      `Even though directional evidence leans ${biasText} (${bull.evidenceScore.toFixed(1)} bullish vs ${bear.evidenceScore.toFixed(1)} bearish, ${confluenceStr} checks passed), the Trade Setup Evaluation module formally recommends WAIT rather than forcing an unconfirmed entry`,
      `Supporting context establishes a potential ${activeSc.direction} zone around ${fmtZone(activeSc.entryZoneMin, activeSc.entryZoneMax, dp)} (${activeSc.keyZoneLabel}), yet critical confirmation elements remain missing—specifically ${missingItems}`,
      `Conflicting evidence and timing cautions explain why patience is warranted: ${ts.riskAssessment.mainRisk}${ts.comparison.conflictingEvidence[0] ? `; furthermore, ${ts.comparison.conflictingEvidence[0]}` : ''}`,
      `Entering before H1/M15 confirmation or while price interacts with an opposing structural zone exposes capital to needless stop-outs and compressed risk-to-reward`,
      `To upgrade from WAIT into an actionable conditional setup, the engine needs to observe ${ts.nextRequiredEvent || activeSc.confirmationRequired}`,
      `Meanwhile, a closed candle beyond ${fmtPrice(activeSc.invalidationLevel, dp)} would invalidate the pending ${activeSc.direction} watchlist setup entirely; watch ${ts.nextMoveToWatch}`,
    ]);
  } else {
    // NO_TRADE_UNCLEAR_MARKET
    lean = 'UNCLEAR';
    const blockers =
      ts.comparison.conflictingEvidence.length > 0
        ? formatList(ts.comparison.conflictingEvidence.slice(0, 2))
        : failedChecks.length > 0
          ? formatList(failedChecks.slice(0, 3))
          : 'conflicting signals and weak structural edge';

    const conciseNoTradeReason =
      firstSentence(ts.decisionRationale) ||
      `Blocking factors include ${blockers}`;
    briefNarrative = joinSentences([
      pickVariant(`${seed}:ts:notrade`, [
        `The trade evaluation engine issues NO TRADE for ${asset} on ${tfFull} because conflicting evidence, incomplete data, or unfavourable risk-to-reward makes participation inappropriate (${confluenceStr} checks passed)`,
        `Current market conditions warrant NO TRADE on ${tfFull}, as ${blockers} prevent a high-conviction directional edge`,
      ]),
      conciseNoTradeReason,
      `Capital preservation takes priority until clean structural alignment and acceptable risk geometry return`,
    ]);
    recommendationNarrative = `NO TRADE (Unclear Market): ${ts.decisionRationale} Blocking conditions: ${blockers}. Stand aside until structure, MTF alignment, and risk-to-reward clarify.`;
    detailedNarrative = joinSentences([
      `The Trade Setup Evaluation engine assigns a strict NO TRADE verdict (${ts.decisionLabel}) on ${tfFull} with only ${confluenceStr} confluence checks satisfied and overall risk status rated ${ts.riskAssessment.overallStatus}`,
      `Neither side commands decisive institutional backing—bullish evidence scores ${bull.evidenceScore.toFixed(1)} against bearish evidence at ${bear.evidenceScore.toFixed(1)}—while blocking factors include ${blockers}`,
      `Additional risk constraints reinforce staying flat: ${ts.riskAssessment.mainRisk}${ts.newsRisk.vetoApplied && ts.newsRisk.vetoReason ? ` Moreover, a macro news veto is active (${ts.newsRisk.vetoReason}).` : ''}`,
      `Attempting to trade when structure is unclear, data is incomplete, or stop-to-target geometry fails institutional R:R standards turns systematic analysis into speculation`,
      `To exit NO TRADE status, ${asset} must resolve its structural ambiguity with a confirmed ${tf} BOS/CHoCH, load any missing core timeframes, and present a clean zone with at least 1:1.5–1:2.0 structural risk-to-reward`,
      `Monitor ${ts.nextMoveToWatch} while preserving capital on the sidelines`,
    ]);
  }

  return {
    stage: {
      stageNumber: 7,
      id: 'TRADE_SETUP',
      title: 'Trade Setup Evaluation',
      status: 'AVAILABLE',
      directionalLean: lean,
      briefNarrative,
      detailedNarrative,
      narrative: detailedNarrative,
      evidenceSummary: `Decision: ${ts.decisionLabel} (${ts.opportunityStatus}) | Confluence: ${confluenceStr} | Bull ${bull.evidenceScore.toFixed(1)} vs Bear ${bear.evidenceScore.toFixed(1)}.`,
      conflictingEvidence:
        ts.comparison.conflictingEvidence[0] ?? ts.riskAssessment.mainRisk,
      confirmationRequirements: activeSc.confirmationRequired,
      invalidationNote: ts.invalidationSummary,
      watchNext: ts.nextMoveToWatch,
      conceptNote:
        'Independent Bullish and Bearish proposals keep entry, stop-loss, and targets separated and strictly defer to the 4-state decision engine.',
    },
    part6Narratives: {
      bullishNarrative,
      bearishNarrative,
      comparisonNarrative,
      recommendationNarrative,
    },
  };
}

// ============================================================================
// STAGE 8: NEWS & ECONOMIC RISK NARRATIVE (SECTION 8)
// ============================================================================

function composeNewsRiskStage(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport,
  seed: string
): AiStageNarrative {
  const news: NewsRiskAssessment | undefined = report.intelligence?.tradeSetup?.newsRisk;
  const asset = assetDisplayName(integrity.symbol);

  const verifiedAll = news
    ? [
        ...news.scheduledEvents,
        ...news.releasedData,
        ...news.breakingNews,
        ...news.generalCommentary,
      ]
    : [];

  if (!news || news.newsUnavailableBanner || !news.hasVerifiedData || verifiedAll.length === 0) {
    const filteredNote =
      news && news.filteredOutCount > 0
        ? ` (${news.filteredOutCount} irrelevant non-gold or lifestyle article(s) were automatically excluded by the relevance filter)`
        : '';

    const briefNarrative = joinSentences([
      pickVariant(`${seed}:news:unavail`, [
        `Verified gold and US macroeconomic news data is currently unavailable for ${asset}${filteredNote}`,
        `News data is currently unavailable for ${asset} because no verified macro economic releases passed strict gold-relevance checks${filteredNote}`,
      ]),
      `Because the engine never invents headlines or economic calendar releases, macro event risk cannot be verified automatically right now`,
      `Check an external institutional economic calendar for upcoming US CPI, FOMC, NFP, or Treasury yield events before executing technical setups`,
    ]);

    const detailedNarrative = joinSentences([
      `Macro & News Risk evaluation reports NEWS DATA UNAVAILABLE for ${asset} (${news?.freshnessLabel ?? 'no verified macro wire loaded'})${filteredNote}`,
      `The strict relevance filter intentionally blocks equity gossip, personal finance, and unrelated lifestyle articles so only verified Federal Reserve, US inflation, employment, Treasury yield, US dollar, and geopolitical bullion catalysts enter gold analysis`,
      `When zero verified macro items are available, the narrative engine explicitly discloses the gap rather than fabricating scheduled announcements or assuming a quiet calendar`,
      `Market implications require elevated manual diligence: high-impact US data releases frequently trigger sudden 20–50 dollar volatility spikes in spot gold that can sweep technical stops within seconds`,
      `Before acting on any technical setup, independently verify the current day's economic calendar for FOMC statements, CPI/PCE inflation prints, Non-Farm Payrolls, and major central bank speeches`,
      `Once the RSS macro wire refreshes with relevant verified headlines, this module will automatically update to assess event timing and gold-specific directional impact`,
    ]);

    return {
      stageNumber: 8,
      id: 'NEWS_RISK',
      title: 'Macro & News Event Risk',
      status: 'UNAVAILABLE',
      directionalLean: 'NEUTRAL',
      briefNarrative,
      detailedNarrative,
      narrative: detailedNarrative,
      evidenceSummary: `NEWS DATA UNAVAILABLE (${news?.filteredOutCount ?? 0} irrelevant item(s) filtered out).`,
      conflictingEvidence: 'Unverified economic calendar creates blind-spot risk around major US macro releases.',
      confirmationRequirements: 'Verify external institutional economic calendar prior to manual trade execution.',
      invalidationNote: 'Surprise macro releases or unscheduled geopolitical headlines can rapidly invalidate intraday technical structures.',
      watchNext: 'Refresh the macro wire and verify upcoming US CPI, FOMC, NFP, and Treasury yield announcements.',
      conceptNote:
        'Only verified gold, USD, central-bank, inflation, and yield events pass relevance filtering; missing news is always reported honestly.',
    };
  }

  const highImpact = verifiedAll.filter((i) => i.impact === 'HIGH');
  const topHeadline = highImpact[0] ?? news.scheduledEvents[0] ?? verifiedAll[0];
  const isElevatedOrHigh = news.riskLevel === 'HIGH' || news.riskLevel === 'ELEVATED' || news.vetoApplied;

  const briefNarrative = joinSentences([
    `Macro event risk for ${asset} is currently rated ${news.riskLevel} across ${verifiedAll.length} verified gold-relevant item(s) (${news.scheduledEvents.length} scheduled, ${news.releasedData.length} released, ${news.breakingNews.length} breaking)`,
    topHeadline
      ? `Primary catalyst under watch is "${topHeadline.title}" (${topHeadline.source}, ${topHeadline.impact} impact), which influences gold via ${topHeadline.goldRelevance.toLowerCase()}`
      : news.goldImpactSummary,
    news.vetoApplied || news.riskLevel === 'HIGH'
      ? `Elevated event risk warrants delaying fresh technical entries until post-release volatility settles`
      : news.riskLevel === 'ELEVATED'
        ? `Monitor headline volatility closely and consider waiting for candle closes after key announcements`
        : `No immediate macro veto is active, allowing verified technical structure to govern execution timing`,
  ]);

  const delayGuidance =
    news.vetoApplied && news.vetoReason
      ? `A macro risk veto is actively applied (${news.vetoReason}), indicating that technical setups should be delayed until the announcement clears and spreads normalize.`
      : news.riskLevel === 'HIGH'
        ? `High macro risk advises delaying new entries ahead of release windows because sudden Treasury yield and USD repricing can invalidate clean chart structures.`
        : news.riskLevel === 'ELEVATED'
          ? `Elevated macro sensitivity suggests tightening confirmation discipline and avoiding tight stops directly ahead of headline risk.`
          : `Low macro event pressure permits normal technical evaluation without delaying setups, provided unexpected breaking headlines do not emerge.`;

  const detailedNarrative = joinSentences([
    `Verified news screening identified ${verifiedAll.length} relevant macro item(s) impacting ${asset} (${news.scheduledEvents.length} scheduled economic, ${news.releasedData.length} released data, ${news.breakingNews.length} breaking wire, ${news.generalCommentary.length} commentary; ${news.filteredOutCount} irrelevant articles filtered out)`,
    `Overall macro risk is classified as ${news.riskLevel}: ${news.goldImpactSummary}`,
    topHeadline
      ? `The standout verified item is "${topHeadline.title}" from ${topHeadline.source} (${topHeadline.publishedAt}${topHeadline.eventDateLabel ? `, scheduled ${topHeadline.eventDateLabel}` : ''}), carrying ${topHeadline.impact} impact on ${topHeadline.currencyOrAsset} because ${topHeadline.goldRelevance}`
      : null,
    highImpact.length > 1
      ? `Additional high-impact watch item: "${highImpact[1].title}" (${highImpact[1].source}), reinforcing the potential for sharp USD and real-yield repricing`
      : `No secondary high-impact release conflicts with the primary macro theme at the moment`,
    delayGuidance,
    `Invalidation of calm macro assumptions occurs immediately on unexpected central-bank commentary or geopolitical escalation; keep tracking verified wire updates alongside closed-candle technical reactions`,
  ]);

  return {
    stageNumber: 8,
    id: 'NEWS_RISK',
    title: 'Macro & News Event Risk',
    status: 'AVAILABLE',
    directionalLean: 'NEUTRAL',
    briefNarrative,
    detailedNarrative,
    narrative: detailedNarrative,
    evidenceSummary: `${news.riskLevel} risk · ${verifiedAll.length} verified item(s) (${highImpact.length} HIGH impact) · Veto: ${news.vetoApplied ? 'ACTIVE' : 'NONE'}.`,
    conflictingEvidence: isElevatedOrHigh
      ? 'Macro headline volatility can override intraday technical levels without warning.'
      : 'No active macro veto conflicts with technical evaluation.',
    confirmationRequirements: isElevatedOrHigh
      ? 'Allow post-announcement volatility to settle and confirm via closed candles before entering.'
      : 'Continue standard closed-candle technical confirmation.',
    invalidationNote:
      news.vetoReason ??
      'Unexpected US inflation, Federal Reserve, or geopolitical shocks can invalidate technical setups abruptly.',
    watchNext: topHeadline
      ? `Monitor reaction to "${topHeadline.title}" (${topHeadline.source}) for USD/yield impact on gold.`
      : 'Watch the macro wire for upcoming US CPI, FOMC, and NFP updates.',
    conceptNote:
      'Gold reacts inversely to real US Treasury yields and USD strength during major Federal Reserve and inflation announcements.',
  };
}

// ============================================================================
// UNIFIED 10-POINT MARKET NARRATIVE SYNTHESIZER (SECTION 9)
// ============================================================================

function composeUnifiedSynthesis(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport,
  stages: ReadonlyArray<AiStageNarrative>,
  dp: number
): {
  unifiedBrief: string;
  consolidatedNarrative: string;
  tenPointSummary: UnifiedTenPointSummary;
} {
  const intel = report.intelligence;
  const ms = intel?.marketStructure;
  const sr = intel?.supportResistance;
  const liq = intel?.liquidity;
  const amd = intel?.amd;
  const mtf = intel?.multiTimeframe;
  const ts = intel?.tradeSetup;

  const asset = assetDisplayName(integrity.symbol);
  const tf = integrity.sourceTimeframe;
  const tfFull = tfLabel(tf);
  const priceStr = fmtPrice(report.currentPrice, dp);
  const invalidated = isSetupInvalidated(ts);
  const h4Caveat = mtf?.h4UnavailableNotice ? `${mtf.h4UnavailableNotice} ` : '';

  // 10 required answers
  const q1Activity = `${h4Caveat}${asset} is trading at ${priceStr} on ${tfFull} candles (${integrity.confirmedCandleCount} confirmed bars via ${integrity.provider}), exhibiting ${(ms?.regime ?? 'UNKNOWN').toLowerCase().replace(/_/g, ' ')} behaviour.`;
  const q2Control =
    report.controllingParty === 'Buyers'
      ? 'Buyers currently hold the upper hand in recent price structure.'
      : report.controllingParty === 'Sellers'
        ? 'Sellers currently maintain control over directional momentum.'
        : 'Neither buyers nor sellers hold decisive control; two-way balance prevails.';
  const q3Structure = ms
    ? `${tf} market structure reads ${ms.regime.toLowerCase()} (${ms.summaryLabel})${ms.latestEvent ? ` following ${ms.latestEvent.type.replace(/_/g, ' ')} at ${fmtPrice(ms.latestEvent.brokenPrice, dp)}` : ''}.`
    : `${tf} market structure is currently unverified.`;
  const q4Levels = sr
    ? `Key ${tf} boundaries stand at nearest support ${sr.nearestSupport ? fmtZone(sr.nearestSupport.zoneLow, sr.nearestSupport.zoneHigh, dp) : 'unavailable'} and nearest resistance ${sr.nearestResistance ? fmtZone(sr.nearestResistance.zoneLow, sr.nearestResistance.zoneHigh, dp) : 'unavailable'}.`
    : 'Verified S&R zones are not yet loaded.';
  const q5Liquidity = (() => {
    if (!liq) return 'Liquidity analysis is unavailable.';
    const confSweeps = liq.sweepEvents.filter((e) => e.classification === 'CONFIRMED_SWEEP');
    const devSweeps = liq.developingCandidates;
    if (confSweeps.length > 0) {
      const last = confSweeps[confSweeps.length - 1];
      return `A confirmed ${last.side} sweep printed at ${fmtPrice(last.originalLiquidityPrice, dp)}, though structure confirmation is still required for reversal.`;
    }
    if (devSweeps.length > 0) {
      const last = devSweeps[devSweeps.length - 1];
      return `A developing ${last.side} sweep candidate is forming near ${fmtPrice(last.originalLiquidityPrice, dp)} and remains unconfirmed until candle close.`;
    }
    return `Resting liquidity pools sit near ${liq.nearestOverheadBsl ? `${fmtPrice(liq.nearestOverheadBsl.price, dp)} (BSL)` : 'unmapped highs'} and ${liq.nearestUnderlyingSsl ? `${fmtPrice(liq.nearestUnderlyingSsl.price, dp)} (SSL)` : 'unmapped lows'}.`;
  })();
  const q6Amd = amd
    ? amd.classification === 'NO_CLEAR_AMD_PATTERN'
      ? `No clear AMD pattern is confirmed on ${tf} (${amd.evidenceQuality.toLowerCase()} evidence).`
      : `AMD registers ${amd.classification.replace(/_/g, ' ').toLowerCase()} (${amd.evidenceQuality.toLowerCase()} evidence) on ${tf}.`
    : 'AMD analysis is unavailable.';
  const q7Mtf = mtf
    ? mtf.conflictNotes.length > 0
      ? `Timeframes show active divergence (${mtf.conflictNotes[0]})${integrity.unloadedTimeframes.length > 0 ? `, with ${integrity.unloadedTimeframes.join(', ')} unloaded` : ''}.`
      : integrity.unloadedTimeframes.length > 0
        ? `Multi-timeframe coverage is partial (${mtf.loadedCoreTimeframes.join(', ') || 'none'} loaded; ${integrity.unloadedTimeframes.join(', ')} unloaded and never inherited).`
        : `Loaded timeframes (${mtf.loadedCoreTimeframes.join(', ')}) align ${mtf.alignmentBias.toLowerCase()}.`
    : 'Multi-timeframe data is unavailable.';
  const q8Stronger = ts
    ? `Directional scoring favours the ${ts.comparison.strongerSide.toLowerCase()} side (bullish ${ts.bullishScenario.evidenceScore.toFixed(1)} vs bearish ${ts.bearishScenario.evidenceScore.toFixed(1)}).`
    : `Evidence balance leans ${report.overallOutlook.toLowerCase()}.`;
  const q9Decision = invalidated
    ? `The previously mapped setup is INVALIDATED after crossing ${fmtPrice(getActiveScenario(ts!).invalidationLevel, dp)}, so standing aside is mandatory.`
    : ts
      ? `Accordingly, the engine recommends ${ts.decisionLabel} (${ts.confluence.passedCount}/${ts.confluence.totalChecks} checks): ${ts.decisionRationale}`
      : `Current verdict: ${report.finalOutlook.primaryDecision}.`;
  const q10Watch = ts?.nextMoveToWatch ?? stages[6]?.watchNext ?? `Watch the next closed ${tf} candle reaction at key boundaries.`;

  const tenPointSummary: UnifiedTenPointSummary = {
    currentMarketActivity: q1Activity,
    marketControl: q2Control,
    marketStructureSummary: q3Structure,
    keyLevelsSummary: q4Levels,
    liquidityFindings: q5Liquidity,
    amdInterpretation: q6Amd,
    timeframeAgreement: q7Mtf,
    strongerDirection: q8Stronger,
    recommendationRationale: q9Decision,
    watchNext: q10Watch,
  };

  // Level 1 Dashboard Unified Brief (concise 3–5 sentences)
  const disagreementNotice =
    integrity.engineDisagreements.length > 0
      ? `Engine comparison notice: ${integrity.engineDisagreements[0]}`
      : null;

  const unifiedBrief = joinSentences([
    `${q1Activity} ${q2Control}`,
    `${q4Levels} ${q7Mtf}`,
    q9Decision,
    disagreementNotice,
    `Watch next: ${q10Watch}`,
  ]);

  // Level 2 Consolidated Executive Narrative answering all 10 questions cohesively
  const newsClause = ts?.newsRisk?.newsUnavailableBanner
    ? 'Verified macro news data is currently unavailable, so scheduled US calendar releases must be checked externally.'
    : ts?.newsRisk
      ? `Macro risk is rated ${ts.newsRisk.riskLevel} (${ts.newsRisk.goldImpactSummary}).`
      : '';

  const integrityCaveat =
    integrity.engineDisagreements.length > 0
      ? `Engine comparison notice: ${integrity.engineDisagreements[0]}.`
      : integrity.ema50Readiness !== 'READY'
        ? `EMA50 on ${tf} is still ${integrity.ema50Readiness.replace(/_/g, ' ').toLowerCase()}, and OTC spot volume remains unavailable.`
        : '';

  const consolidatedNarrative = joinSentences([
    q1Activity,
    q2Control,
    q3Structure,
    q4Levels,
    q5Liquidity,
    q6Amd,
    q7Mtf,
    q8Stronger,
    newsClause,
    integrityCaveat,
    q9Decision,
    `Next trigger to monitor: ${q10Watch}`,
  ]);

  return { unifiedBrief, consolidatedNarrative, tenPointSummary };
}

// ============================================================================
// CONTEXTUAL LEARNING NOTES
// ============================================================================

function composeLearningNotes(
  report: XauTechnicalAnalysisReport,
  integrity: NarrativeIntegrityReport
): AiLearningNote[] {
  const intel = report.intelligence;
  const notes: AiLearningNote[] = [
    {
      concept: `Source Timeframe Attribution (${integrity.sourceTimeframe})`,
      meaningInCurrentMarket: `All swings, S&R zones, and indicator readiness checks in this brief come strictly from ${tfLabel(integrity.sourceTimeframe)} candles.`,
      whyItMatters:
        'Prevents misinterpreting higher-timeframe daily context as 4-hour or intraday execution confirmation.',
    },
  ];

  const hasConfirmedSweep = intel?.liquidity?.sweepEvents.some(
    (e) => e.classification === 'CONFIRMED_SWEEP'
  );
  const hasDevelopingSweep =
    (intel?.liquidity?.developingCandidates.length ?? 0) > 0 ||
    (intel?.liquidity?.breakCandidates.length ?? 0) > 0;

  if (hasConfirmedSweep || hasDevelopingSweep) {
    notes.push({
      concept: hasConfirmedSweep ? 'Confirmed Liquidity Sweep vs. Reversal' : 'Developing Sweep Candidate',
      meaningInCurrentMarket: hasConfirmedSweep
        ? 'A closed candle reclaimed a pierced swing level, signalling stop absorption—but structural CHoCH is still needed to confirm a reversal.'
        : 'An active wick or marginal close has probed a liquidity pool without yet proving reversal rejection or breakout acceptance.',
      whyItMatters:
        'Separating unconfirmed probes from closed-candle sweeps prevents entering prematurely into genuine breakouts.',
    });
  }

  if (integrity.unloadedTimeframes.length > 0) {
    notes.push({
      concept: 'Independent Multi-Timeframe Honesty',
      meaningInCurrentMarket: `${integrity.unloadedTimeframes.join(', ')} remain unloaded and are excluded from alignment calculations rather than inheriting higher-timeframe bias.`,
      whyItMatters:
        'Guarantees that missing data never inflates confluence scores or masks intraday counter-trend risk.',
    });
  } else if (intel?.multiTimeframe && intel.multiTimeframe.conflictNotes.length > 0) {
    notes.push({
      concept: 'Higher-Timeframe Trend vs. Lower-Timeframe Retracement',
      meaningInCurrentMarket:
        'Lower-timeframe counter-trend movement inside a dominant higher-timeframe trend signals a retracement until higher structure breaks.',
      whyItMatters:
        'Waiting for lower-timeframe realignment avoids entering against active short-term momentum.',
    });
  }

  if (integrity.ema50Readiness !== 'READY' || integrity.volumeReadiness === 'UNAVAILABLE') {
    notes.push({
      concept: 'Indicator Readiness & OTC Volume Discipline',
      meaningInCurrentMarket: `${integrity.ema50Readiness !== 'READY' ? `EMA50 is ${integrity.ema50Readiness.replace(/_/g, ' ').toLowerCase()} on ${integrity.sourceTimeframe}. ` : ''}OTC spot gold lacks centralized exchange volume.`,
      whyItMatters:
        'Prevents immature moving averages or absent volume figures from being mistaken for institutional breakout confirmation.',
    });
  }

  if (isSetupInvalidated(intel?.tradeSetup)) {
    notes.push({
      concept: 'Structural Invalidation Discipline',
      meaningInCurrentMarket:
        'Price breached the setup invalidation boundary, formally cancelling the prior trade plan.',
      whyItMatters:
        'Honoring invalidation boundaries protects capital and eliminates emotional averaging into broken ideas.',
    });
  } else {
    notes.push({
      concept: 'Zero-Cost Deterministic Rule Engine',
      meaningInCurrentMarket:
        'All Level 1 and Level 2 market narratives are composed locally from verified analytical outputs with zero external AI calls.',
      whyItMatters:
        'Delivers instant, repeatable, offline-capable institutional commentary that always matches the structured recommendation.',
    });
  }

  return notes.slice(0, 4);
}

// ============================================================================
// PUBLIC API: GENERATE MARKET NARRATIVE
// ============================================================================

export function generateMarketNarrative(
  report: XauTechnicalAnalysisReport,
  options: NarrativeGenerationOptions = {}
): AiMarketCommentaryResponse {
  const inputVersionKey = buildNarrativeInputVersionKey(report);

  if (!options.forceRefresh) {
    const cached = narrativeCache.get(inputVersionKey);
    if (cached) {
      return {
        ...cached,
        cached: true,
      };
    }
  }

  const integrity = validateNarrativeInputs(report);
  const dp = inferDecimalPlaces(report, options.decimalPlaces);
  const seed = `${inputVersionKey}:${integrity.symbol}:${integrity.sourceTimeframe}`;

  const stage1 = composeOverallConditionsStage(report, integrity, dp, seed);
  const stage2 = composeMarketStructureStage(report, integrity, dp, seed);
  const stage3 = composeSupportResistanceStage(report, integrity, dp, seed);
  const stage4 = composeLiquidityStage(report, integrity, dp, seed);
  const stage5 = composeAmdStage(report, integrity, dp, seed);
  const stage6 = composeMultiTimeframeStage(report, integrity, dp, seed);
  const stage7Bundle = composeTradeSetupStage(report, integrity, dp, seed);
  const stage8 = composeNewsRiskStage(report, integrity, seed);

  const stages: AiStageNarrative[] = [
    stage1,
    stage2,
    stage3,
    stage4,
    stage5,
    stage6,
    stage7Bundle.stage,
    stage8,
  ];

  const { unifiedBrief, consolidatedNarrative, tenPointSummary } = composeUnifiedSynthesis(
    report,
    integrity,
    stages,
    dp
  );

  const learningNotes = composeLearningNotes(report, integrity);
  const fingerprint =
    report.intelligence?.tradeSetup?.snapshotFingerprint ??
    `${integrity.symbol}_${integrity.sourceTimeframe}_${inputVersionKey}`;

  const response: AiMarketCommentaryResponse = {
    symbol: integrity.symbol,
    timeframe: integrity.sourceTimeframe,
    fingerprint,
    inputVersionKey,
    narrativeVersion: NARRATIVE_ENGINE_VERSION,
    model: `local-deterministic-rule-engine (${NARRATIVE_ENGINE_VERSION})`,
    generatedAtUtc: new Date().toISOString(),
    cached: false,
    integrity,
    unifiedBrief,
    tenPointSummary,
    overallMarketNarrative: unifiedBrief,
    stages,
    part6Narratives: stage7Bundle.part6Narratives,
    consolidatedNarrative,
    nextMoveSummary:
      report.intelligence?.tradeSetup?.nextMoveToWatch ??
      stage7Bundle.stage.watchNext,
    learningNotes,
    isDeterministicFallback: true,
    fallbackNotice: options.fallbackNotice ?? undefined,
  };

  narrativeCache.set(inputVersionKey, response);
  if (narrativeCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = narrativeCache.keys().next().value;
    if (oldestKey !== undefined) {
      narrativeCache.delete(oldestKey);
    }
  }

  return response;
}

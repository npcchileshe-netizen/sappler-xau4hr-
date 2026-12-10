import type {
  CandleStick,
  MarketProviderName,
  TimeframeCode,
} from '../../types/argon';
import {
  calculateWilderAtrSeries,
  partitionCandlesByCompletion,
} from './indicatorCore';
import { resolveInstrumentPrecision } from './instrumentPrecision';
import { analyzeMarketStructure } from './marketStructureEngine';
import {
  ANALYTICAL_PARAMETER_VERSION,
  type AutoSRZone,
  type ConfirmedSwingPivot,
  type EvidenceItem,
  type ManualSRLevel,
  type ManualSRStorageEnvelope,
  type SRStrengthLabel,
  type SRZoneStatus,
  type SRZoneType,
  type SupportResistanceAnalysis,
  type SupportResistanceParameters,
} from './types';

export const MANUAL_SR_STORAGE_KEY = 'sappler_manual_sr_v1';

export const DEFAULT_SR_PARAMETERS: SupportResistanceParameters = Object.freeze({
  maxThicknessAtrMult: 0.75,
  maxThicknessPricePct: 0.012,
  singlePivotHalfBandAtrMult: 0.18,
  clusterToleranceAtrMult: 0.45,
  mergeGapAtrMult: 0.20,
  departureAtrMult: 0.50,
  breakBufferAtrMult: 0.15,
  rejectionWickRatioMin: 0.40,
  minConfirmedBars: 20,
});

export interface SupportResistanceInput {
  readonly symbol: string;
  readonly timeframe: TimeframeCode;
  readonly candles: ReadonlyArray<CandleStick>;
  readonly provider?: MarketProviderName;
  readonly decimalPlaces?: number;
  readonly providerTickSize?: number | null;
  readonly swings?: ReadonlyArray<ConfirmedSwingPivot>;
  readonly manualLevels?: ReadonlyArray<ManualSRLevel>;
  readonly parameters?: Partial<SupportResistanceParameters>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function getInstrumentTickSize(
  symbol: string,
  decimalPlaces?: number,
  providerTickSize?: number | null
): number {
  return resolveInstrumentPrecision({
    symbol,
    displayDecimalPlaces: decimalPlaces,
    providerTickSize,
  }).tickSize;
}

function getCandleUtc(c: CandleStick): string {
  if (typeof c.datetimeUtc === 'string' && c.datetimeUtc.trim().length > 0) {
    return c.datetimeUtc.trim();
  }
  return new Date(c.timestamp).toISOString().replace('T', ' ').slice(0, 19);
}

function roundPrice(v: number, dp: number): number {
  const factor = Math.pow(10, Math.min(6, Math.max(0, dp)));
  return Math.round(v * factor) / factor;
}

function formatNum(v: number, dp: number): string {
  return Number.isFinite(v) ? v.toFixed(dp) : '—';
}

// ============================================================================
// ISOLATED, MIGRATION-SAFE MANUAL USER S&R STORAGE REGISTRY
// ============================================================================

function getDefaultStorage(): StorageLike | null {
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  return null;
}

function sanitizeManualLevel(raw: unknown, fallbackSymbol?: string): ManualSRLevel | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const symbol =
    typeof obj.symbol === 'string' && obj.symbol.trim().length > 0
      ? obj.symbol.trim().toUpperCase()
      : fallbackSymbol?.trim().toUpperCase() ?? '';
  const price = Number(obj.price);
  if (!symbol || !Number.isFinite(price) || price <= 0) return null;

  const type: SRZoneType = obj.type === 'RESISTANCE' ? 'RESISTANCE' : 'SUPPORT';
  const nowUtc = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim()
      : `msr_${symbol.replace(/[^A-Z0-9]/g, '')}_${Math.round(price * 10000)}_${type}`;
  const label =
    typeof obj.label === 'string' && obj.label.trim().length > 0
      ? obj.label.trim().slice(0, 48)
      : type === 'RESISTANCE'
        ? 'Manual Resistance'
        : 'Manual Support';
  const note =
    typeof obj.note === 'string' && obj.note.trim().length > 0
      ? obj.note.trim().slice(0, 140)
      : undefined;
  const createdAtUtc =
    typeof obj.createdAtUtc === 'string' && obj.createdAtUtc.trim().length > 0
      ? obj.createdAtUtc.trim()
      : nowUtc;
  const updatedAtUtc =
    typeof obj.updatedAtUtc === 'string' && obj.updatedAtUtc.trim().length > 0
      ? obj.updatedAtUtc.trim()
      : createdAtUtc;

  return Object.freeze({
    id,
    symbol,
    price,
    type,
    label,
    ...(note ? { note } : {}),
    createdAtUtc,
    updatedAtUtc,
  });
}

/**
 * Loads isolated user manual S&R levels with defensive schema migration.
 * Handles schema v1 envelopes, legacy flat arrays, legacy symbol maps, and corrupted payloads
 * without ever throwing or dropping valid user records.
 */
export function loadManualSRStorage(storage?: StorageLike | null): ManualSRStorageEnvelope {
  const store = storage === undefined ? getDefaultStorage() : storage;
  const empty: ManualSRStorageEnvelope = { schemaVersion: 1, bySymbol: {} };
  if (!store) return empty;

  try {
    const rawStr = store.getItem(MANUAL_SR_STORAGE_KEY);
    if (!rawStr) return empty;
    const parsed: unknown = JSON.parse(rawStr);
    const bySymbol: Record<string, ManualSRLevel[]> = {};

    const appendUnique = (lvl: ManualSRLevel | null) => {
      if (!lvl) return;
      const list = bySymbol[lvl.symbol] ?? [];
      if (!list.some((existing) => existing.id === lvl.id)) {
        list.push(lvl);
        bySymbol[lvl.symbol] = list;
      }
    };

    if (Array.isArray(parsed)) {
      // Legacy flat array migration
      for (const item of parsed) {
        appendUnique(sanitizeManualLevel(item));
      }
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const mapSource =
        obj.bySymbol && typeof obj.bySymbol === 'object'
          ? (obj.bySymbol as Record<string, unknown>)
          : obj;
      for (const [symKey, val] of Object.entries(mapSource)) {
        if (symKey === 'schemaVersion') continue;
        if (Array.isArray(val)) {
          for (const item of val) {
            appendUnique(sanitizeManualLevel(item, symKey));
          }
        }
      }
    }

    // Sort each symbol's manual levels descending by price for predictable rendering
    for (const sym of Object.keys(bySymbol)) {
      bySymbol[sym].sort((a, b) => b.price - a.price);
    }

    return { schemaVersion: 1, bySymbol };
  } catch {
    return empty;
  }
}

export function saveManualSRStorage(
  bySymbol: Record<string, ManualSRLevel[]>,
  storage?: StorageLike | null
): void {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;
  try {
    const envelope: ManualSRStorageEnvelope = {
      schemaVersion: 1,
      bySymbol,
    };
    store.setItem(MANUAL_SR_STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // Storage quota or private browsing mode: preserve in-memory state gracefully
  }
}

/**
 * Produces a deterministic version fingerprint of manual levels for worker LRU cache invalidation.
 */
export function computeManualLevelsVersion(levels: ReadonlyArray<ManualSRLevel>): string {
  if (!levels || levels.length === 0) return '0';
  return levels
    .map((l) => `${l.id}:${l.type}:${l.price.toFixed(5)}:${l.updatedAtUtc}`)
    .sort()
    .join('|');
}

// ============================================================================
// INTERNAL CANDIDATE & BOUNDED ZONE HELPERS
// ============================================================================

interface SeedCandidate {
  readonly price: number;
  readonly side: SRZoneType;
  readonly candleIndex: number;
  readonly timestampUtc: string;
  readonly pivotId: string;
  readonly weight: number;
}

interface RawCluster {
  readonly side: SRZoneType;
  readonly points: SeedCandidate[];
  readonly minPrice: number;
  readonly maxPrice: number;
  readonly centerPrice: number;
  readonly zoneLow: number;
  readonly zoneHigh: number;
  readonly createdAtIndex: number;
  readonly createdAtUtc: string;
  readonly seedPivotIds: string[];
}

function enforceZoneBounds(
  rawLow: number,
  rawHigh: number,
  center: number,
  minThickness: number,
  maxThickness: number,
  tickSize: number,
  dp: number
): { zoneLow: number; zoneHigh: number; centerPrice: number; thickness: number } {
  const safeMax = Math.max(2 * tickSize, maxThickness);
  const safeMin = Math.min(safeMax, Math.max(2 * tickSize, minThickness));

  let low = Math.min(rawLow, rawHigh);
  let high = Math.max(rawLow, rawHigh);
  let width = high - low;

  if (width > safeMax) {
    low = center - safeMax / 2;
    high = center + safeMax / 2;
  } else if (width < safeMin) {
    low = center - safeMin / 2;
    high = center + safeMin / 2;
  }

  // Ensure strictly positive price floor
  if (low <= 0) {
    low = tickSize;
    high = low + Math.min(safeMax, Math.max(safeMin, width));
  }

  let rLow = roundPrice(low, dp);
  let rHigh = roundPrice(high, dp);

  // Guarantee strict inequality zoneLow < zoneHigh after rounding
  if (rHigh <= rLow) {
    rLow = roundPrice(Math.max(tickSize, center - tickSize), dp);
    rHigh = roundPrice(rLow + Math.max(2 * tickSize, Math.pow(10, -dp)), dp);
  }

  // Re-verify rounded thickness never breaches maxThickness due to half-up rounding
  if (rHigh - rLow > safeMax) {
    const mid = (rLow + rHigh) / 2;
    const half = Math.max(tickSize, (safeMax - Math.pow(10, -dp)) / 2);
    rLow = roundPrice(Math.max(tickSize, mid - half), dp);
    rHigh = roundPrice(mid + half, dp);
    if (rHigh <= rLow) {
      rHigh = roundPrice(rLow + tickSize, dp);
    }
  }

  const rCenter = roundPrice((rLow + rHigh) / 2, dp);
  const thickness = Number((rHigh - rLow).toFixed(Math.min(6, dp + 1)));

  return {
    zoneLow: rLow,
    zoneHigh: rHigh,
    centerPrice: rCenter,
    thickness,
  };
}

function classifyStrengthLabel(historicalStrength: number): SRStrengthLabel {
  if (historicalStrength >= 78) return 'KEY_STRUCTURAL';
  if (historicalStrength >= 58) return 'MAJOR';
  if (historicalStrength >= 35) return 'MODERATE';
  return 'MINOR';
}

function isCleanRejectionBar(
  bar: CandleStick,
  defendingSide: SRZoneType,
  zoneLow: number,
  zoneHigh: number,
  minWickRatio: number
): boolean {
  const range = Math.max(bar.high - bar.low, 1e-9);
  const bodyTop = Math.max(bar.open, bar.close);
  const bodyBot = Math.min(bar.open, bar.close);
  const bandHeight = Math.max(zoneHigh - zoneLow, 1e-9);

  if (defendingSide === 'SUPPORT') {
    const lowerWick = bodyBot - bar.low;
    return lowerWick / range >= minWickRatio && bar.close >= zoneHigh - bandHeight * 0.35;
  }
  const upperWick = bar.high - bodyTop;
  return upperWick / range >= minWickRatio && bar.close <= zoneLow + bandHeight * 0.35;
}

// ============================================================================
// MAIN MODULE 2 ENGINE: CAUSAL ADVANCED SUPPORT & RESISTANCE
// ============================================================================

/**
 * Pure, strictly causal Advanced Support & Resistance Engine (Module 2).
 *
 * Guarantees enforced:
 * 1. Meaningful upper & lower boundaries (`zoneLow < zoneHigh`) on every zone, ATR-scaled and capped at `maxThickness`.
 * 2. Strict separation of Historical Strength (0-100) vs. Current Relevance (0-100) with honest strength labels.
 * 3. Episode-based dwell de-duplication: consecutive bars lingering inside a zone count as ONE visit (0 artificial inflation).
 * 4. Genuine departure (`>= 0.50 * ATR`) required before a subsequent return counts as a Retest.
 * 5. Closed-candle (`isComplete === true`) state transitions (`ACTIVE`, `RETESTING`, `BROKEN`, `FLIPPED`).
 * 6. Honest price-discovery reporting (`overheadDiscoveryEmpty` / `downsideDiscoveryEmpty`) — zero fabricated levels.
 * 7. Complete isolation of user `manualLevels` from automatic zone clustering.
 */
export function analyzeSupportResistance(
  input: SupportResistanceInput
): SupportResistanceAnalysis {
  const precisionConfig = resolveInstrumentPrecision({
    symbol: input.symbol,
    displayDecimalPlaces: input.decimalPlaces,
    providerTickSize: input.providerTickSize,
  });
  const dp = precisionConfig.displayDecimalPlaces;
  const tickSize = precisionConfig.tickSize;
  const symClean = input.symbol.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const params: SupportResistanceParameters = Object.freeze({
    ...DEFAULT_SR_PARAMETERS,
    ...(input.parameters ?? {}),
  });

  const isolatedManualLevels: ReadonlyArray<ManualSRLevel> = Object.freeze(
    [...(input.manualLevels ?? [])].sort((a, b) => b.price - a.price)
  );

  const partitioned = partitionCandlesByCompletion(input.candles, input.provider);
  const { confirmedCandles, unconfirmedCandles, provider, providerValid } = partitioned;

  const limitations: string[] = [];

  if (!providerValid) {
    limitations.push(
      'Mixed-provider candle series rejected. Automatic Support & Resistance requires single-provider verified OHLC candles.'
    );
    return {
      symbol: input.symbol,
      timeframe: input.timeframe,
      provider,
      providerValid: false,
      parameterVersion: ANALYTICAL_PARAMETER_VERSION,
      parameters: params,
      precisionConfig,
      confirmedCandleCount: 0,
      unconfirmedCandleCount: input.candles.length,
      atr14Used: null,
      maxPermittedThickness: null,
      referencePrice: null,
      autoZones: [],
      manualLevels: isolatedManualLevels,
      nearestSupport: null,
      nearestResistance: null,
      overheadDiscoveryEmpty: true,
      downsideDiscoveryEmpty: true,
      evidence: [],
      limitations,
    };
  }

  if (confirmedCandles.length < params.minConfirmedBars) {
    limitations.push(
      `Insufficient completed ${input.timeframe} candles (${confirmedCandles.length}/${params.minConfirmedBars} required) for reliable bounded S&R zone clustering.`
    );
    return {
      symbol: input.symbol,
      timeframe: input.timeframe,
      provider,
      providerValid: true,
      parameterVersion: ANALYTICAL_PARAMETER_VERSION,
      parameters: params,
      precisionConfig,
      confirmedCandleCount: confirmedCandles.length,
      unconfirmedCandleCount: unconfirmedCandles.length,
      atr14Used: null,
      maxPermittedThickness: null,
      referencePrice:
        confirmedCandles.length > 0
          ? confirmedCandles[confirmedCandles.length - 1].close
          : null,
      autoZones: [],
      manualLevels: isolatedManualLevels,
      nearestSupport: null,
      nearestResistance: null,
      overheadDiscoveryEmpty: true,
      downsideDiscoveryEmpty: true,
      evidence: [],
      limitations,
    };
  }

  const n = confirmedCandles.length;
  const lastClosed = confirmedCandles[n - 1];
  const refPrice = lastClosed.close;

  // Compute causal Wilder ATR(14) on confirmed closed candles ONLY
  const atrResult = calculateWilderAtrSeries(confirmedCandles, 14);
  const trValues = atrResult.trueRanges;

  const getCausalAtrAt = (idx: number): number => {
    const exact = atrResult.atrSeries[idx];
    if (exact !== null && Number.isFinite(exact) && exact > 0) return exact;
    const start = Math.max(0, idx - 13);
    const slice = trValues.slice(start, idx + 1).filter((v) => Number.isFinite(v) && v > 0);
    if (slice.length === 0) return Math.max(tickSize * 4, refPrice * 0.002);
    return slice.reduce((acc, v) => acc + v, 0) / slice.length;
  };

  const atr14 = atrResult.latest ?? getCausalAtrAt(n - 1);
  const maxPermittedThickness = Math.max(
    4 * tickSize,
    Math.min(params.maxThicknessAtrMult * atr14, params.maxThicknessPricePct * refPrice)
  );
  const minThickness = Math.min(maxPermittedThickness, Math.max(2 * tickSize, 0.14 * atr14));
  const clusterTol = Math.min(params.clusterToleranceAtrMult * atr14, maxPermittedThickness * 0.75);
  const mergeGap = Math.min(params.mergeGapAtrMult * atr14, maxPermittedThickness * 0.45);

  // 1. Gather causal seed candidates from Module 1 immutable confirmed swings + confirmed rejection wicks
  const swings: ReadonlyArray<ConfirmedSwingPivot> =
    Array.isArray(input.swings) && input.swings.length > 0
      ? input.swings.filter((s) => s.confirmedAtIndex <= n - 1)
      : analyzeMarketStructure({
          symbol: input.symbol,
          timeframe: input.timeframe,
          candles: confirmedCandles,
          provider: provider === 'UNKNOWN' || provider === 'MIXED_REJECTED' ? undefined : provider,
          decimalPlaces: dp,
        }).swings;

  const candidates: SeedCandidate[] = [];
  const swingIndexSet = new Set<string>();

  for (const sw of swings) {
    const side: SRZoneType = sw.side === 'HIGH' ? 'RESISTANCE' : 'SUPPORT';
    candidates.push({
      price: sw.price,
      side,
      candleIndex: sw.candleIndex,
      timestampUtc: sw.datetimeUtc,
      pivotId: sw.id,
      weight: 2.0,
    });
    swingIndexSet.add(`${sw.candleIndex}:${side}`);
  }

  // Secondary candidates: strong closed-candle rejection wick extremes not already captured by a swing
  for (let i = 1; i < n; i++) {
    const bar = confirmedCandles[i];
    const barAtr = getCausalAtrAt(i);
    const range = bar.high - bar.low;
    if (range < 0.65 * barAtr) continue;

    const bodyTop = Math.max(bar.open, bar.close);
    const bodyBot = Math.min(bar.open, bar.close);
    const upperWick = bar.high - bodyTop;
    const lowerWick = bodyBot - bar.low;

    if (upperWick / range >= 0.50 && !swingIndexSet.has(`${i}:RESISTANCE`)) {
      candidates.push({
        price: bar.high,
        side: 'RESISTANCE',
        candleIndex: i,
        timestampUtc: getCandleUtc(bar),
        pivotId: `rej_${symClean}_${input.timeframe}_${bar.timestamp}_H`,
        weight: 1.0,
      });
    }
    if (lowerWick / range >= 0.50 && !swingIndexSet.has(`${i}:SUPPORT`)) {
      candidates.push({
        price: bar.low,
        side: 'SUPPORT',
        candleIndex: i,
        timestampUtc: getCandleUtc(bar),
        pivotId: `rej_${symClean}_${input.timeframe}_${bar.timestamp}_L`,
        weight: 1.0,
      });
    }
  }

  // 2. Deterministic price clustering (sorted ascending by price, never looks ahead of `confirmedCandles`)
  const sortedCands = [...candidates].sort((a, b) => a.price - b.price || a.candleIndex - b.candleIndex);
  const grouped: SeedCandidate[][] = [];

  for (const cand of sortedCands) {
    let attached = false;
    for (let g = grouped.length - 1; g >= 0; g--) {
      const grp = grouped[g];
      const grpMin = grp[0].price;
      const grpMax = grp[grp.length - 1].price;
      const grpCenter = (grpMin + grpMax) / 2;
      if (
        Math.abs(cand.price - grpCenter) <= clusterTol &&
        Math.max(grpMax, cand.price) - Math.min(grpMin, cand.price) <= maxPermittedThickness
      ) {
        grp.push(cand);
        attached = true;
        break;
      }
      if (cand.price - grpMax > clusterTol) {
        break;
      }
    }
    if (!attached) {
      grouped.push([cand]);
    }
  }

  // Convert groups into bounded RawClusters
  const rawClusters: RawCluster[] = grouped.map((pts) => {
    const prices = pts.map((p) => p.price);
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const totalW = pts.reduce((s, p) => s + p.weight, 0);
    const weightedCenter = pts.reduce((s, p) => s + p.price * p.weight, 0) / Math.max(totalW, 1e-6);

    // Earliest pivot defines zone origin index for strictly causal forward episode tracking
    const earliest = pts.reduce((best, p) => (p.candleIndex < best.candleIndex ? p : best), pts[0]);
    const resWeight = pts.filter((p) => p.side === 'RESISTANCE').reduce((s, p) => s + p.weight, 0);
    const supWeight = pts.filter((p) => p.side === 'SUPPORT').reduce((s, p) => s + p.weight, 0);
    const initialSide: SRZoneType =
      resWeight > supWeight
        ? 'RESISTANCE'
        : supWeight > resWeight
          ? 'SUPPORT'
          : earliest.side;

    let rawLow: number;
    let rawHigh: number;
    if (pts.length >= 2) {
      const pad = 0.10 * atr14;
      rawLow = minPrice - pad;
      rawHigh = maxPrice + pad;
    } else {
      const halfBand = Math.min(
        maxPermittedThickness / 2,
        Math.max(2 * tickSize, params.singlePivotHalfBandAtrMult * atr14)
      );
      rawLow = weightedCenter - halfBand;
      rawHigh = weightedCenter + halfBand;
    }

    const bounded = enforceZoneBounds(
      rawLow,
      rawHigh,
      weightedCenter,
      minThickness,
      maxPermittedThickness,
      tickSize,
      dp
    );

    return {
      side: initialSide,
      points: pts,
      minPrice,
      maxPrice,
      centerPrice: bounded.centerPrice,
      zoneLow: bounded.zoneLow,
      zoneHigh: bounded.zoneHigh,
      createdAtIndex: earliest.candleIndex,
      createdAtUtc: earliest.timestampUtc,
      seedPivotIds: pts.map((p) => p.pivotId),
    };
  });

  // 3. Post-cluster overlap / micro-gap merge (while strictly respecting maxPermittedThickness)
  rawClusters.sort((a, b) => a.centerPrice - b.centerPrice);
  const mergedClusters: RawCluster[] = [];

  for (const cluster of rawClusters) {
    if (mergedClusters.length === 0) {
      mergedClusters.push(cluster);
      continue;
    }
    const prev = mergedClusters[mergedClusters.length - 1];
    const gap = cluster.zoneLow - prev.zoneHigh;
    const combinedRawSpan = Math.max(prev.maxPrice, cluster.maxPrice) - Math.min(prev.minPrice, cluster.minPrice);

    if (gap <= mergeGap && combinedRawSpan <= maxPermittedThickness) {
      const combinedPts = [...prev.points, ...cluster.points];
      const totalW = combinedPts.reduce((s, p) => s + p.weight, 0);
      const center = combinedPts.reduce((s, p) => s + p.price * p.weight, 0) / Math.max(totalW, 1e-6);
      const earliest = combinedPts.reduce(
        (best, p) => (p.candleIndex < best.candleIndex ? p : best),
        combinedPts[0]
      );
      const resW = combinedPts.filter((p) => p.side === 'RESISTANCE').reduce((s, p) => s + p.weight, 0);
      const supW = combinedPts.filter((p) => p.side === 'SUPPORT').reduce((s, p) => s + p.weight, 0);
      const side: SRZoneType = resW >= supW ? 'RESISTANCE' : 'SUPPORT';
      const minP = Math.min(prev.minPrice, cluster.minPrice);
      const maxP = Math.max(prev.maxPrice, cluster.maxPrice);
      const pad = 0.10 * atr14;

      const bounded = enforceZoneBounds(
        minP - pad,
        maxP + pad,
        center,
        minThickness,
        maxPermittedThickness,
        tickSize,
        dp
      );

      mergedClusters[mergedClusters.length - 1] = {
        side,
        points: combinedPts,
        minPrice: minP,
        maxPrice: maxP,
        centerPrice: bounded.centerPrice,
        zoneLow: bounded.zoneLow,
        zoneHigh: bounded.zoneHigh,
        createdAtIndex: earliest.candleIndex,
        createdAtUtc: earliest.timestampUtc,
        seedPivotIds: combinedPts.map((p) => p.pivotId),
      };
    } else {
      // Prevent slight visual overlap if gap < 0 but combined span exceeded maxPermittedThickness
      if (gap < 0) {
        const midpoint = (prev.zoneHigh + cluster.zoneLow) / 2;
        const adjustedPrevHigh = roundPrice(Math.max(prev.zoneLow + tickSize, midpoint - tickSize * 0.5), dp);
        const adjustedCurrLow = roundPrice(Math.min(cluster.zoneHigh - tickSize, midpoint + tickSize * 0.5), dp);
        if (adjustedPrevHigh > prev.zoneLow && adjustedCurrLow < cluster.zoneHigh) {
          mergedClusters[mergedClusters.length - 1] = {
            ...prev,
            zoneHigh: adjustedPrevHigh,
            centerPrice: roundPrice((prev.zoneLow + adjustedPrevHigh) / 2, dp),
          };
          mergedClusters.push({
            ...cluster,
            zoneLow: adjustedCurrLow,
            centerPrice: roundPrice((adjustedCurrLow + cluster.zoneHigh) / 2, dp),
          });
          continue;
        }
      }
      mergedClusters.push(cluster);
    }
  }

  // 4. Causal Forward Episode, Genuine-Departure Retest & Break/Flip State Machine
  const evaluatedZones: AutoSRZone[] = mergedClusters.map((cl) => {
    const { zoneLow, zoneHigh, centerPrice } = cl;
    const thickness = Number((zoneHigh - zoneLow).toFixed(Math.min(6, dp + 1)));
    const thicknessAtr = Number((thickness / Math.max(atr14, 1e-6)).toFixed(2));

    let currentType: SRZoneType = cl.side;
    let status: SRZoneStatus = 'ACTIVE';
    let inZone = true; // Creation bar starts inside the initial episode (prevents immediate dwell inflation)
    let wasOutsideByDeparture = false;
    let visitCount = 1;
    let retestCount = 0;
    let rejectionCount = isCleanRejectionBar(
      confirmedCandles[cl.createdAtIndex],
      cl.side,
      zoneLow,
      zoneHigh,
      params.rejectionWickRatioMin
    )
      ? 1
      : 0;
    let flippedCount = 0;
    let lastInteractionIndex = cl.createdAtIndex;
    let lastInteractionUtc = cl.createdAtUtc;
    let brokenAtIndex: number | null = null;
    let brokenAtUtc: string | null = null;
    let flippedAtIndex: number | null = null;
    let flippedAtUtc: string | null = null;
    let pendingFlipFromAbove = false;
    let pendingFlipFromBelow = false;

    for (let i = cl.createdAtIndex + 1; i < n; i++) {
      const bar = confirmedCandles[i];
      const barUtc = getCandleUtc(bar);
      const barAtr = getCausalAtrAt(i);
      const departureDist = params.departureAtrMult * barAtr;
      const breakBuffer = params.breakBufferAtrMult * barAtr;

      const overlapsZone = bar.high >= zoneLow && bar.low <= zoneHigh;
      const brokeResistance =
        currentType === 'RESISTANCE' &&
        status !== 'BROKEN' &&
        bar.close > zoneHigh + breakBuffer;
      const brokeSupport =
        currentType === 'SUPPORT' &&
        status !== 'BROKEN' &&
        bar.close < zoneLow - breakBuffer;

      if (brokeResistance || brokeSupport) {
        status = 'BROKEN';
        brokenAtIndex = i;
        brokenAtUtc = barUtc;
        lastInteractionIndex = i;
        lastInteractionUtc = barUtc;
        inZone = false;
        pendingFlipFromAbove = false;
        pendingFlipFromBelow = false;
        // If the breakout bar itself moved >= departureDist away from broken edge, it already departed
        const departedOnBreak = brokeResistance
          ? bar.close >= zoneHigh + departureDist
          : bar.close <= zoneLow - departureDist;
        wasOutsideByDeparture = departedOnBreak;
        continue;
      }

      // Resolve any pending multi-bar polarity flip on a BROKEN zone
      if (status === 'BROKEN' && pendingFlipFromAbove) {
        if (bar.close < zoneLow - breakBuffer) {
          // Failed flip: price fell back below the broken resistance band
          pendingFlipFromAbove = false;
        } else if (bar.close > zoneHigh + breakBuffer) {
          currentType = 'SUPPORT';
          status = 'FLIPPED';
          flippedCount += 1;
          flippedAtIndex = i;
          flippedAtUtc = barUtc;
          rejectionCount += 1;
          pendingFlipFromAbove = false;
        }
      } else if (status === 'BROKEN' && pendingFlipFromBelow) {
        if (bar.close > zoneHigh + breakBuffer) {
          // Failed flip: price reclaimed above the broken support band
          pendingFlipFromBelow = false;
        } else if (bar.close < zoneLow - breakBuffer) {
          currentType = 'RESISTANCE';
          status = 'FLIPPED';
          flippedCount += 1;
          flippedAtIndex = i;
          flippedAtUtc = barUtc;
          rejectionCount += 1;
          pendingFlipFromBelow = false;
        }
      }

      if (overlapsZone) {
        if (!inZone) {
          // Entering a brand-new visit episode
          inZone = true;
          visitCount += 1;
          lastInteractionIndex = i;
          lastInteractionUtc = barUtc;

          if (wasOutsideByDeparture) {
            retestCount += 1;
            wasOutsideByDeparture = false;

            if (status === 'BROKEN') {
              // Check opposing-side polarity flip (R->S or S->R):
              // Immediate 1-bar flip on decisive close outside defending edge, OR arm pending multi-bar hold flip.
              if (currentType === 'RESISTANCE') {
                if (bar.close >= zoneHigh) {
                  currentType = 'SUPPORT';
                  status = 'FLIPPED';
                  flippedCount += 1;
                  flippedAtIndex = i;
                  flippedAtUtc = barUtc;
                  rejectionCount += 1;
                } else if (bar.close >= zoneLow) {
                  pendingFlipFromAbove = true;
                }
              } else if (currentType === 'SUPPORT') {
                if (bar.close <= zoneLow) {
                  currentType = 'RESISTANCE';
                  status = 'FLIPPED';
                  flippedCount += 1;
                  flippedAtIndex = i;
                  flippedAtUtc = barUtc;
                  rejectionCount += 1;
                } else if (bar.close <= zoneHigh) {
                  pendingFlipFromBelow = true;
                }
              }
            } else {
              if (
                isCleanRejectionBar(
                  bar,
                  currentType,
                  zoneLow,
                  zoneHigh,
                  params.rejectionWickRatioMin
                )
              ) {
                rejectionCount += 1;
              }
            }
          }
        } else {
          // Continuous dwell inside the SAME visit episode:
          // Never increment visitCount or retestCount on consecutive bars lingering in-zone.
          lastInteractionIndex = i;
          lastInteractionUtc = barUtc;
        }
      } else {
        inZone = false;
        const departedAbove =
          bar.low >= zoneHigh + departureDist || bar.close >= zoneHigh + departureDist;
        const departedBelow =
          bar.high <= zoneLow - departureDist || bar.close <= zoneLow - departureDist;
        if (departedAbove || departedBelow) {
          wasOutsideByDeparture = true;
        }
      }
    }

    // Surface RETESTING if latest closed bar is actively inside an intact zone on a genuine retest
    const finalStatus: SRZoneStatus =
      status === 'ACTIVE' && inZone && retestCount >= 1 ? 'RETESTING' : status;

    // 5. Independent Dual Scoring: Historical Strength vs. Current Relevance
    const visitScore = Math.min(35, visitCount * 10);
    const retestScore = Math.min(30, retestCount * 15);
    const rejectionScore = Math.min(25, rejectionCount * 12);
    const flipScore = Math.min(10, flippedCount * 10);
    const historicalStrength = Math.round(
      Math.min(100, visitScore + retestScore + rejectionScore + flipScore)
    );
    const strengthLabel = classifyStrengthLabel(historicalStrength);

    // Distance from current reference close to nearest edge of the zone (0 if inside zone)
    const rawDist =
      refPrice >= zoneLow && refPrice <= zoneHigh
        ? 0
        : refPrice > zoneHigh
          ? refPrice - zoneHigh
          : zoneLow - refPrice;
    const distanceAtr = Number((rawDist / Math.max(atr14, 1e-6)).toFixed(2));
    const barsSinceLast = Math.max(0, n - 1 - lastInteractionIndex);

    const proximityScore = 45 * Math.exp(-distanceAtr / 2.8);
    const recencyScore = 30 * Math.exp(-barsSinceLast / 35);
    const stateScore =
      finalStatus === 'RETESTING'
        ? 25
        : finalStatus === 'FLIPPED'
          ? 23
          : finalStatus === 'ACTIVE'
            ? 20
            : 4;
    const currentRelevance = Math.round(
      Math.min(100, Math.max(0, proximityScore + recencyScore + stateScore))
    );

    const sideCode = currentType === 'RESISTANCE' ? 'R' : 'S';
    const zoneId = `sr_${symClean}_${input.timeframe}_${sideCode}_${Math.round(centerPrice * 100)}`;

    const explanation =
      finalStatus === 'FLIPPED'
        ? `${strengthLabel.replace('_', ' ')} polarity-flipped ${currentType} band (${formatNum(zoneLow, dp)}–${formatNum(zoneHigh, dp)}): broken ${brokenAtUtc} UTC and reclaimed as ${currentType} on ${flippedAtUtc} UTC (${visitCount} visits, ${retestCount} retests).`
        : finalStatus === 'BROKEN'
          ? `Former ${currentType} band (${formatNum(zoneLow, dp)}–${formatNum(zoneHigh, dp)}) broken by closed candle on ${brokenAtUtc} UTC (${visitCount} visits, ${retestCount} retests).`
          : finalStatus === 'RETESTING'
            ? `${strengthLabel.replace('_', ' ')} ${currentType} band (${formatNum(zoneLow, dp)}–${formatNum(zoneHigh, dp)}) actively retesting after genuine departure (${visitCount} distinct visits, ${retestCount} confirmed retests, ${rejectionCount} rejections).`
            : `${strengthLabel.replace('_', ' ')} ${currentType} band (${formatNum(zoneLow, dp)}–${formatNum(zoneHigh, dp)}, width ${thicknessAtr.toFixed(2)}× ATR): ${visitCount} distinct visit${visitCount === 1 ? '' : 's'}, ${retestCount} genuine retest${retestCount === 1 ? '' : 's'}, ${rejectionCount} clean rejection${rejectionCount === 1 ? '' : 's'}.`;

    return Object.freeze({
      id: zoneId,
      symbol: input.symbol,
      timeframe: input.timeframe,
      provider,
      initialType: cl.side,
      currentType,
      zoneLow,
      zoneHigh,
      centerPrice,
      thickness,
      thicknessAtr,
      status: finalStatus,
      historicalStrength,
      currentRelevance,
      strengthLabel,
      visitCount,
      retestCount,
      rejectionCount,
      flippedCount,
      distanceAtr,
      createdAtIndex: cl.createdAtIndex,
      createdAtUtc: cl.createdAtUtc,
      lastInteractionIndex,
      lastInteractionUtc,
      brokenAtIndex,
      brokenAtUtc,
      flippedAtIndex,
      flippedAtUtc,
      seedPivotIds: Object.freeze([...cl.seedPivotIds]),
      availableAtGenerationTime: true,
      explanation,
    });
  });

  // Sort zones by Current Relevance descending (tie-break by Historical Strength descending)
  const rankedZones = [...evaluatedZones].sort(
    (a, b) => b.currentRelevance - a.currentRelevance || b.historicalStrength - a.historicalStrength
  );

  // Determine nearest intact/active/retesting/flipped support & resistance relative to refPrice
  const liveZones = rankedZones.filter((z) => z.status !== 'BROKEN');
  const nearestSupport =
    liveZones
      .filter((z) => z.currentType === 'SUPPORT' && z.zoneLow <= refPrice)
      .sort((a, b) => a.distanceAtr - b.distanceAtr || b.centerPrice - a.centerPrice)[0] ?? null;

  const nearestResistance =
    liveZones
      .filter((z) => z.currentType === 'RESISTANCE' && z.zoneHigh >= refPrice)
      .sort((a, b) => a.distanceAtr - b.distanceAtr || a.centerPrice - b.centerPrice)[0] ?? null;

  const overheadDiscoveryEmpty = nearestResistance === null;
  const downsideDiscoveryEmpty = nearestSupport === null;

  if (overheadDiscoveryEmpty) {
    limitations.push(
      `No prior intact overhead resistance zone exists within the loaded ${confirmedCandles.length}-bar ${input.timeframe} window (price discovery). No synthetic overhead resistance has been invented.`
    );
  }
  if (downsideDiscoveryEmpty) {
    limitations.push(
      `No prior intact support zone exists below current price within the loaded ${confirmedCandles.length}-bar ${input.timeframe} window. No synthetic downside support has been invented.`
    );
  }
  if (unconfirmedCandles.length > 0) {
    limitations.push(
      `${unconfirmedCandles.length} unconfirmed/forming candle excluded from S&R breakout and polarity-flip confirmation.`
    );
  }

  // Construct concise Module 2 evidence items
  const evidence: EvidenceItem[] = [];
  if (nearestSupport) {
    evidence.push({
      id: `ev_sr_sup_${nearestSupport.id}`,
      module: 'SUPPORT_RESISTANCE',
      polarity: nearestSupport.distanceAtr <= 1.0 ? 'SUPPORTING' : 'NEUTRAL',
      factor: `Nearest ${nearestSupport.strengthLabel.replace('_', ' ')} Support (${nearestSupport.status})`,
      detail: `${formatNum(nearestSupport.zoneLow, dp)}–${formatNum(nearestSupport.zoneHigh, dp)} (${nearestSupport.distanceAtr.toFixed(2)}× ATR away | Hist ${nearestSupport.historicalStrength}/100, Rel ${nearestSupport.currentRelevance}/100 | ${nearestSupport.visitCount} visits, ${nearestSupport.retestCount} retests).`,
      price: nearestSupport.centerPrice,
      timestampUtc: nearestSupport.lastInteractionUtc,
    });
  }
  if (nearestResistance) {
    evidence.push({
      id: `ev_sr_res_${nearestResistance.id}`,
      module: 'SUPPORT_RESISTANCE',
      polarity: nearestResistance.distanceAtr <= 1.0 ? 'OPPOSING' : 'NEUTRAL',
      factor: `Nearest ${nearestResistance.strengthLabel.replace('_', ' ')} Resistance (${nearestResistance.status})`,
      detail: `${formatNum(nearestResistance.zoneLow, dp)}–${formatNum(nearestResistance.zoneHigh, dp)} (${nearestResistance.distanceAtr.toFixed(2)}× ATR away | Hist ${nearestResistance.historicalStrength}/100, Rel ${nearestResistance.currentRelevance}/100 | ${nearestResistance.visitCount} visits, ${nearestResistance.retestCount} retests).`,
      price: nearestResistance.centerPrice,
      timestampUtc: nearestResistance.lastInteractionUtc,
    });
  }
  if (isolatedManualLevels.length > 0) {
    evidence.push({
      id: `ev_sr_manual_${symClean}`,
      module: 'SUPPORT_RESISTANCE',
      polarity: 'NEUTRAL',
      factor: `User Manual Levels Preserved (${isolatedManualLevels.length})`,
      detail: `${isolatedManualLevels.length} isolated manual S&R level${isolatedManualLevels.length === 1 ? '' : 's'} active for ${input.symbol} (independent of automatic zone engine).`,
    });
  }

  return Object.freeze({
    symbol: input.symbol,
    timeframe: input.timeframe,
    provider,
    providerValid: true,
    parameterVersion: ANALYTICAL_PARAMETER_VERSION,
    parameters: params,
    precisionConfig,
    confirmedCandleCount: confirmedCandles.length,
    unconfirmedCandleCount: unconfirmedCandles.length,
    atr14Used: Number(atr14.toFixed(Math.min(6, dp + 2))),
    maxPermittedThickness: Number(maxPermittedThickness.toFixed(Math.min(6, dp + 2))),
    referencePrice: refPrice,
    autoZones: Object.freeze(rankedZones),
    manualLevels: isolatedManualLevels,
    nearestSupport,
    nearestResistance,
    overheadDiscoveryEmpty,
    downsideDiscoveryEmpty,
    evidence: Object.freeze(evidence),
    limitations: Object.freeze(limitations),
  });
}

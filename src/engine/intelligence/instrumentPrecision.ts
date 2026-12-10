import type { TimeframeCode } from '../../types/argon';
import type {
  InstrumentPrecisionConfig,
  LiquidityParameters,
} from './types';

interface VerifiedInstrumentSpec {
  readonly tickSize: number;
  readonly pipSize: number;
  readonly displayDecimalPlaces: number;
  readonly note: string;
}

/**
 * Verified Instrument Precision Registry.
 * Explicitly separates tradable tick increment from UI display decimal places.
 * Example: Spot Gold (XAU/USD) displays 2 decimals and trades in $0.01 increments ($0.10 pip),
 * while Gold Futures (GC) or Index CFDs can display 2 decimals with a 0.10 or 0.25 tick increment,
 * and FX pairs display 5 decimals (0.00001 pipette) with 0.0001 pip increments.
 */
const VERIFIED_INSTRUMENT_REGISTRY: Readonly<Record<string, VerifiedInstrumentSpec>> = Object.freeze({
  'XAU/USD': {
    tickSize: 0.01,
    pipSize: 0.10,
    displayDecimalPlaces: 2,
    note: 'Spot Gold OTC standard tick increment $0.01 (1 pip = $0.10).',
  },
  'XAG/USD': {
    tickSize: 0.001,
    pipSize: 0.01,
    displayDecimalPlaces: 3,
    note: 'Spot Silver OTC tick increment $0.001 (1 pip = $0.01).',
  },
  'XPT/USD': {
    tickSize: 0.01,
    pipSize: 0.10,
    displayDecimalPlaces: 2,
    note: 'Spot Platinum OTC tick increment $0.01.',
  },
  'XPD/USD': {
    tickSize: 0.01,
    pipSize: 0.10,
    displayDecimalPlaces: 2,
    note: 'Spot Palladium OTC tick increment $0.01.',
  },
  'GC': {
    tickSize: 0.10,
    pipSize: 0.10,
    displayDecimalPlaces: 2,
    note: 'COMEX Gold Futures tick increment $0.10 (differs from 2-decimal display precision).',
  },
  'ES': {
    tickSize: 0.25,
    pipSize: 0.25,
    displayDecimalPlaces: 2,
    note: 'E-mini S&P 500 Futures tick increment 0.25 (differs from 2-decimal display precision).',
  },
  'SPX': {
    tickSize: 0.01,
    pipSize: 1.0,
    displayDecimalPlaces: 2,
    note: 'S&P 500 Index tick increment 0.01.',
  },
  'NDX': {
    tickSize: 0.01,
    pipSize: 1.0,
    displayDecimalPlaces: 2,
    note: 'NASDAQ 100 Index tick increment 0.01.',
  },
  'US30': {
    tickSize: 0.10,
    pipSize: 1.0,
    displayDecimalPlaces: 2,
    note: 'Dow Jones Industrial CFD tick increment 0.10 (differs from 2-decimal display).',
  },
  'EUR/USD': {
    tickSize: 0.00001,
    pipSize: 0.0001,
    displayDecimalPlaces: 5,
    note: 'Spot FX 5-decimal fractional pip (tick 0.00001, pip 0.0001).',
  },
  'GBP/USD': {
    tickSize: 0.00001,
    pipSize: 0.0001,
    displayDecimalPlaces: 5,
    note: 'Spot FX 5-decimal fractional pip (tick 0.00001, pip 0.0001).',
  },
  'AUD/USD': {
    tickSize: 0.00001,
    pipSize: 0.0001,
    displayDecimalPlaces: 5,
    note: 'Spot FX 5-decimal fractional pip (tick 0.00001, pip 0.0001).',
  },
  'USD/CHF': {
    tickSize: 0.00001,
    pipSize: 0.0001,
    displayDecimalPlaces: 5,
    note: 'Spot FX 5-decimal fractional pip (tick 0.00001, pip 0.0001).',
  },
  'USD/CAD': {
    tickSize: 0.00001,
    pipSize: 0.0001,
    displayDecimalPlaces: 5,
    note: 'Spot FX 5-decimal fractional pip (tick 0.00001, pip 0.0001).',
  },
  'USD/JPY': {
    tickSize: 0.001,
    pipSize: 0.01,
    displayDecimalPlaces: 3,
    note: 'Spot JPY FX 3-decimal fractional pip (tick 0.001, pip 0.01).',
  },
  'EUR/JPY': {
    tickSize: 0.001,
    pipSize: 0.01,
    displayDecimalPlaces: 3,
    note: 'Spot JPY FX 3-decimal fractional pip (tick 0.001, pip 0.01).',
  },
  'GBP/JPY': {
    tickSize: 0.001,
    pipSize: 0.01,
    displayDecimalPlaces: 3,
    note: 'Spot JPY FX 3-decimal fractional pip (tick 0.001, pip 0.01).',
  },
  'WTI/USD': {
    tickSize: 0.01,
    pipSize: 0.01,
    displayDecimalPlaces: 2,
    note: 'WTI Crude Oil CFD tick increment $0.01.',
  },
  'BTC/USD': {
    tickSize: 0.10,
    pipSize: 1.0,
    displayDecimalPlaces: 2,
    note: 'Spot BTC/USD tick increment $0.10 (differs from 2-decimal display).',
  },
});

export interface ResolveInstrumentPrecisionOptions {
  readonly symbol: string;
  readonly displayDecimalPlaces?: number;
  readonly providerTickSize?: number | null;
  readonly providerPipSize?: number | null;
}

/**
 * Resolves verified tradable tick size separately from display decimal precision.
 * Priority:
 * 1. Explicit provider-verified tick metadata (`providerTickSize > 0`)
 * 2. Verified Instrument Precision Registry
 * 3. Honest fallback warning (`FALLBACK_DISPLAY_DECIMAL`) — never silently pretends fallback is provider-verified.
 */
export function resolveInstrumentPrecision(
  options: ResolveInstrumentPrecisionOptions
): InstrumentPrecisionConfig {
  const sym = options.symbol.trim().toUpperCase();
  const reg = VERIFIED_INSTRUMENT_REGISTRY[sym];

  if (
    typeof options.providerTickSize === 'number' &&
    Number.isFinite(options.providerTickSize) &&
    options.providerTickSize > 0
  ) {
    const dp =
      typeof options.displayDecimalPlaces === 'number' && options.displayDecimalPlaces >= 0
        ? options.displayDecimalPlaces
        : (reg?.displayDecimalPlaces ?? 2);
    const pipSize =
      typeof options.providerPipSize === 'number' &&
      Number.isFinite(options.providerPipSize) &&
      options.providerPipSize > 0
        ? options.providerPipSize
        : (reg?.pipSize ?? options.providerTickSize);
    return Object.freeze({
      symbol: sym,
      tickSize: options.providerTickSize,
      pipSize,
      displayDecimalPlaces: dp,
      source: 'PROVIDER_VERIFIED',
      note: `Provider-supplied tradable tick size (${options.providerTickSize}) verified for ${sym}.`,
    });
  }

  if (reg) {
    const dp =
      typeof options.displayDecimalPlaces === 'number' && options.displayDecimalPlaces >= 0
        ? options.displayDecimalPlaces
        : reg.displayDecimalPlaces;
    return Object.freeze({
      symbol: sym,
      tickSize: reg.tickSize,
      pipSize: reg.pipSize,
      displayDecimalPlaces: dp,
      source: 'INSTRUMENT_REGISTRY',
      note: reg.note,
    });
  }

  // Fallback for unlisted standard FX pairs or unknown instruments with explicit disclosure
  const dp =
    typeof options.displayDecimalPlaces === 'number' && options.displayDecimalPlaces >= 0
      ? options.displayDecimalPlaces
      : 2;
  const derivedTick = Number(Math.pow(10, -dp).toFixed(Math.min(8, dp + 1)));
  return Object.freeze({
    symbol: sym,
    tickSize: derivedTick,
    pipSize: derivedTick,
    displayDecimalPlaces: dp,
    source: 'FALLBACK_DISPLAY_DECIMAL',
    note: `No provider or registry tick specification for ${sym}; falling back to display decimal step (${derivedTick}).`,
  });
}

/**
 * Per-timeframe multipliers for EQH/EQL tolerances so lower intraday timeframes
 * (M5/M15) enforce tighter relative price bounds than higher swing horizons (H4/D1/W1).
 */
const TIMEFRAME_LIQUIDITY_PROFILES: Readonly<
  Record<TimeframeCode, Pick<LiquidityParameters, 'eqToleranceAtrMult' | 'eqTolerancePricePct'>>
> = Object.freeze({
  M1: { eqToleranceAtrMult: 0.12, eqTolerancePricePct: 0.0005 },
  M5: { eqToleranceAtrMult: 0.12, eqTolerancePricePct: 0.0006 },
  M15: { eqToleranceAtrMult: 0.13, eqTolerancePricePct: 0.0008 },
  M30: { eqToleranceAtrMult: 0.14, eqTolerancePricePct: 0.0010 },
  H1: { eqToleranceAtrMult: 0.15, eqTolerancePricePct: 0.0011 },
  H4: { eqToleranceAtrMult: 0.15, eqTolerancePricePct: 0.0012 },
  D1: { eqToleranceAtrMult: 0.16, eqTolerancePricePct: 0.0018 },
  W1: { eqToleranceAtrMult: 0.18, eqTolerancePricePct: 0.0025 },
});

const INSTRUMENT_TOLERANCE_OVERRIDES: Readonly<
  Record<string, Partial<Pick<LiquidityParameters, 'eqToleranceAtrMult' | 'eqTolerancePricePct'>>>
> = Object.freeze({
  'XAU/USD': { eqTolerancePricePct: 0.0012 },
  'EUR/USD': { eqTolerancePricePct: 0.0007 },
  'GBP/USD': { eqTolerancePricePct: 0.0008 },
  'USD/JPY': { eqTolerancePricePct: 0.0008 },
  'BTC/USD': { eqTolerancePricePct: 0.0025 },
});

export function resolveLiquidityParameters(
  symbol: string,
  timeframe: TimeframeCode,
  baseDefaults: LiquidityParameters,
  overrides?: Partial<LiquidityParameters>
): LiquidityParameters {
  const sym = symbol.trim().toUpperCase();
  const tfProfile = TIMEFRAME_LIQUIDITY_PROFILES[timeframe];
  const instOverride = INSTRUMENT_TOLERANCE_OVERRIDES[sym];

  // Combine TF profile and instrument cap (taking tighter price-pct cap on lower TFs)
  const mergedPricePct = instOverride?.eqTolerancePricePct
    ? Math.min(tfProfile.eqTolerancePricePct, instOverride.eqTolerancePricePct)
    : tfProfile.eqTolerancePricePct;

  return Object.freeze({
    ...baseDefaults,
    eqToleranceAtrMult: instOverride?.eqToleranceAtrMult ?? tfProfile.eqToleranceAtrMult,
    eqTolerancePricePct: mergedPricePct,
    ...(overrides ?? {}),
  });
}

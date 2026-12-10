import type {
  ExecutionCostProfile,
  PaperTradingState,
  StrategyVersion,
} from './types';

export const HYPOTHETICAL_BACKTEST_DISCLAIMER =
  'HYPOTHETICAL BACKTEST RESULTS: Simulated on verified historical Twelve Data OHLC candles with modeled ECN friction. Past hypothetical performance does not guarantee future live trading results.';

export const PAPER_TRADING_DISCLAIMER =
  'PAPER TRADING RESULTS: Forward simulation on incoming verified Twelve Data market data only. No live brokerage orders are transmitted or executed.';

export const ACTUAL_LIVE_RESULTS_NOTE =
  'ACTUAL LIVE RESULTS: Live brokerage integration is intentionally disabled in Zero-Cost Mode. Live executions can be documented manually in the Trading Journal for post-mortem comparison.';

export const DEFAULT_ECN_COST_PROFILE: ExecutionCostProfile = {
  profileName: 'Standard ECN (XAU/USD)',
  spreadDollars: 0.25,
  slippageDollarsPerSide: 0.1,
  commissionPerLotRoundTurn: 7.0,
  accountEquity: 10000,
  riskPerTradePct: 1.0,
  intrabarTieBreak: 'STOP_LOSS_FIRST',
};

export const EXPERIMENT_001_STRATEGY_ID = 'strat_exp_001_v1_0';
export const EXPERIMENT_001_FAMILY_ID = 'family_exp_001';

export function createExperiment001Preset(): StrategyVersion {
  const ts = '2026-01-01T00:00:00.000Z';
  return {
    id: EXPERIMENT_001_STRATEGY_ID,
    strategyFamilyId: EXPERIMENT_001_FAMILY_ID,
    name: 'Experiment 001 – H4 Trend + H1 Sweep + M15 BOS',
    version: 'v1.0',
    isPreset: true,
    hypothesis:
      'Align with confirmed H4 directional structure, wait for an H1 liquidity sweep near key structural S&R, confirm shift via M15 BOS/retest with EMA20/EMA50 supporting momentum, place stop loss beyond structural invalidation, and target 2.0R.',
    changelog: 'Initial baseline hypothesis (Experiment 001): H4 trend + H1 liquidity sweep + M15 BOS/retest + EMA20/50 supporting + 2R target.',
    instrument: 'XAU/USD',
    primaryTimeframe: 'M15',
    supportingTimeframes: ['H4', 'H1'],
    rules: {
      structureMode: 'HTF_TREND_ALIGNED',
      structureTimeframe: 'H4',
      srMode: 'NEAR_KEY_ZONE',
      srProximityAtr: 1.8,
      liquiditySweepMode: 'H1_OR_PRIMARY_SWEEP',
      liquidityLookbackBars: 18,
      amdMode: 'SUPPORTING_ONLY',
      emaMode: 'EMA20_ABOVE_EMA50_SUPPORTING',
      emaFastPeriod: 20,
      emaSlowPeriod: 50,
      emaEnforcement: 'SUPPORTING',
      entryConfirmation: 'M15_BOS_RETEST',
      stopLossMethod: 'STRUCTURAL_INVALIDATION',
      stopLossAtrBuffer: 0.2,
      takeProfitMethod: 'FIXED_R_MULTIPLE',
      targetRMultiple: 2.0,
      minRiskReward: 1.8,
      newsRestriction: 'BLOCK_HIGH_IMPACT',
      cooldownBarsAfterExit: 2,
    },
    createdAtUtc: ts,
    updatedAtUtc: ts,
  };
}

export function createExperiment001StrictVariant(): StrategyVersion {
  const base = createExperiment001Preset();
  return {
    ...base,
    id: 'strat_exp_001_v1_1_strict',
    version: 'v1.1-strict',
    isPreset: true,
    name: 'Experiment 001 – Strict EMA & H1 Sweep Filter',
    hypothesis:
      'Variant of Experiment 001 requiring strict H1 liquidity sweep and mandatory EMA20/EMA50 alignment to test whether tighter filtering raises expectancy without starving trade frequency.',
    changelog: 'Tightened EMA20/50 to REQUIRED, required H1 sweep strictly, and increased target hypothesis to 2.2R.',
    rules: {
      ...base.rules,
      liquiditySweepMode: 'H1_SWEEP_REQUIRED',
      emaEnforcement: 'REQUIRED',
      emaMode: 'PRICE_AND_STACK_ALIGNED',
      srProximityAtr: 1.35,
      targetRMultiple: 2.2,
      minRiskReward: 2.0,
    },
  };
}

export function createInitialPaperTradingState(
  costProfile: ExecutionCostProfile = DEFAULT_ECN_COST_PROFILE
): PaperTradingState {
  return {
    enabledStrategyIds: [EXPERIMENT_001_STRATEGY_ID],
    costProfile,
    startingEquity: costProfile.accountEquity,
    currentEquity: costProfile.accountEquity,
    openPositions: [],
    closedTrades: [],
    rejectedSignals: [],
    signalLog: [],
    lastEvaluatedBarTsByStrategy: {},
    lastUpdatedUtc: null,
  };
}

export function bumpStrategyVersionString(currentVersion: string): string {
  const match = currentVersion.match(/^v?(\d+)\.(\d+)/i);
  if (!match) return `${currentVersion}.1`;
  const major = Number(match[1]);
  const minor = Number(match[2]) + 1;
  return `v${major}.${minor}`;
}

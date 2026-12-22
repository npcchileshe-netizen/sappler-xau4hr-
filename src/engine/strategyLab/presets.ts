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
export const V0_BASELINE_STRATEGY_ID = EXPERIMENT_001_STRATEGY_ID;
export const EXPERIMENT_001_FAMILY_ID = 'family_exp_001';
export const EXPERIMENT_001_RESEARCH_CONTROL_ID = 'strat_exp_001_research_control';
export const EXPERIMENT_002_REGIME_SELECTIVE_ID = 'strat_exp_002_regime_v1_3';
export const EXPERIMENT_001_OPT_A_ID = 'strat_exp_001_opt_a_m15';
export const EXPERIMENT_001_OPT_B_ID = 'strat_exp_001_opt_b_sr';
export const EXPERIMENT_001_OPT_C_ID = 'strat_exp_001_opt_c_combined';
export const EXPERIMENT_001_OPT_D_ID = 'strat_exp_001_opt_d_sweep';

export const HISTORICAL_NEWS_UNAVAILABLE_NOTE =
  'Historical macro calendar unavailable during historical replay: past USD/Gold news timestamps are NEVER fabricated. High-impact news filtering runs strictly on live verified macro feeds in Paper Desk.';

export function createExperiment001Preset(): StrategyVersion {
  const ts = '2026-01-01T00:00:00.000Z';
  return {
    id: EXPERIMENT_001_STRATEGY_ID,
    strategyFamilyId: EXPERIMENT_001_FAMILY_ID,
    name: 'V0 – Baseline Control (H4 Trend + H1 Sweep + M15 BOS)',
    version: 'v1.0',
    isPreset: true,
    optimizationRole: 'BASELINE',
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
    promotionStatus: 'PAPER_TRADING',
    promotionAudit: {
      status: 'PAPER_TRADING',
      updatedAtUtc: ts,
      updatedBy: 'OWNER_MANUAL',
      gatePassed: false,
      blockedReasons: ['Awaiting profitable validation (>0R expectancy, PF >= 1.0, OOS >= 30).'],
      decisionNote:
        'Active V0 Baseline control in Paper Desk; preserved unmodified while validating candidate hypotheses.',
      approvedForPaperAtUtc: ts,
      approvedForLiveAtUtc: null,
      evaluatedRunId: null,
    },
  };
}

export function createExperiment001StrictVariant(): StrategyVersion {
  const base = createExperiment001Preset();
  return {
    ...base,
    id: 'strat_exp_001_v1_1_strict',
    version: 'v1.1-strict',
    isPreset: true,
    optimizationRole: 'STRICT',
    promotionStatus: 'RESEARCH',
    promotionAudit: {
      status: 'RESEARCH',
      updatedAtUtc: base.createdAtUtc,
      updatedBy: 'VALIDATION_GATE',
      gatePassed: false,
      blockedReasons: ['Not yet validated across IS/OOS/WF stages.'],
      decisionNote: 'Strict baseline variant in Research status; unpromoted.',
      approvedForPaperAtUtc: null,
      approvedForLiveAtUtc: null,
      evaluatedRunId: null,
    },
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

/**
 * Version A — Relaxed M15 Confirmation (Experimental Copy).
 * Tests replacing M15 BOS + Retest with REJECTION_ENGULFING closed-bar confirmation
 * while preserving H4 structural bias, S&R proximity (1.80 ATR), liquidity sweep, and R:R gates.
 */
export function createExperiment001OptAM15Variant(): StrategyVersion {
  const base = createExperiment001Preset();
  return {
    ...base,
    id: EXPERIMENT_001_OPT_A_ID,
    version: 'v1.0-opt-A',
    isPreset: false,
    status: 'DRAFT',
    promotionStatus: 'RESEARCH',
    promotionAudit: {
      status: 'RESEARCH',
      updatedAtUtc: base.createdAtUtc,
      updatedBy: 'VALIDATION_GATE',
      gatePassed: false,
      blockedReasons: ['Subject to 5-stage validation gate before approval.'],
      decisionNote: 'Experimental Opt-A variant in Research; never auto-promoted.',
      approvedForPaperAtUtc: null,
      approvedForLiveAtUtc: null,
      evaluatedRunId: null,
    },
    optimizationRole: 'OPT_A_M15',
    name: 'Version A – Relaxed M15 Confirmation (Rejection/Engulfing)',
    hypothesis:
      'Isolates relaxing M15_BOS_RETEST to closed-candle REJECTION_ENGULFING confirmation while keeping H4 market structure, 1.80 ATR S&R proximity, H1/M15 liquidity sweep, EMA20/50 supporting, and 1.8R minimum R:R unchanged.',
    changelog:
      'Controlled experiment A: entryConfirmation changed from M15_BOS_RETEST to REJECTION_ENGULFING (closed candles & H4 direction still required).',
    rules: {
      ...base.rules,
      entryConfirmation: 'REJECTION_ENGULFING',
    },
  };
}

/**
 * Version B — Relaxed S&R Proximity (Experimental Copy).
 * Tests relaxing the 1.80 ATR S&R zone proximity ceiling to structural space evaluation
 * while enforcing mandatory opposing S&R room validation (never enters directly into tight opposing S&R).
 */
export function createExperiment001OptBSrVariant(): StrategyVersion {
  const base = createExperiment001Preset();
  return {
    ...base,
    id: EXPERIMENT_001_OPT_B_ID,
    version: 'v1.0-opt-B',
    isPreset: false,
    status: 'DRAFT',
    promotionStatus: 'RESEARCH',
    promotionAudit: {
      status: 'RESEARCH',
      updatedAtUtc: base.createdAtUtc,
      updatedBy: 'VALIDATION_GATE',
      gatePassed: false,
      blockedReasons: ['Subject to 5-stage validation gate before approval.'],
      decisionNote: 'Experimental Opt-B variant in Research; never auto-promoted.',
      approvedForPaperAtUtc: null,
      approvedForLiveAtUtc: null,
      evaluatedRunId: null,
    },
    optimizationRole: 'OPT_B_SR',
    name: 'Version B – Relaxed S&R Proximity (Structural Clearance)',
    hypothesis:
      'Isolates relaxing the 1.80 ATR S&R proximity restriction to ANY_STRUCTURAL_SPACE with mandatory opposing support/resistance clearance check, while keeping M15 BOS/Retest and all other baseline rules unchanged.',
    changelog:
      'Controlled experiment B: srMode changed from NEAR_KEY_ZONE (1.80 ATR) to ANY_STRUCTURAL_SPACE (still enforces >= 1.0R clearance before opposing H1/M15 S&R).',
    rules: {
      ...base.rules,
      srMode: 'ANY_STRUCTURAL_SPACE',
    },
  };
}

/**
 * Version C — Combined Alternative (Experimental Copy).
 * Combines Version A (REJECTION_ENGULFING) + Version B (ANY_STRUCTURAL_SPACE with opposing S&R check)
 * with all other Experiment 001 baseline rules untouched.
 */
export function createExperiment001OptCCombinedVariant(): StrategyVersion {
  const base = createExperiment001Preset();
  return {
    ...base,
    id: EXPERIMENT_001_OPT_C_ID,
    version: 'v1.0-opt-C',
    isPreset: false,
    status: 'DRAFT',
    promotionStatus: 'RESEARCH',
    promotionAudit: {
      status: 'RESEARCH',
      updatedAtUtc: base.createdAtUtc,
      updatedBy: 'VALIDATION_GATE',
      gatePassed: false,
      blockedReasons: ['Subject to 5-stage validation gate before approval.'],
      decisionNote: 'Experimental Opt-C variant in Research; never auto-promoted.',
      approvedForPaperAtUtc: null,
      approvedForLiveAtUtc: null,
      evaluatedRunId: null,
    },
    optimizationRole: 'OPT_C_COMBINED',
    name: 'Version C – Combined M15 + S&R Relaxation',
    hypothesis:
      'Tests combining Version A (closed-candle REJECTION_ENGULFING confirmation) and Version B (relaxed 1.80 ATR S&R proximity with opposing-level clearance) while preserving H4 trend structure, sweep, EMA, and 1.8R+ gates.',
    changelog:
      'Controlled experiment C: combined REJECTION_ENGULFING confirmation + ANY_STRUCTURAL_SPACE (opposing S&R clearance still enforced).',
    rules: {
      ...base.rules,
      entryConfirmation: 'REJECTION_ENGULFING',
      srMode: 'ANY_STRUCTURAL_SPACE',
    },
  };
}

/**
 * Opt-D — H1 Liquidity Sweep Relaxation (Experimental Draft).
 * Keeps Experiment 001 H4 structure, M15 BOS+Retest, S&R proximity (1.80 ATR), 1:1.80 min R:R,
 * and 2.0R target untouched while relaxing liquiditySweepMode from hard-blocking
 * H1_OR_PRIMARY_SWEEP to SUPPORTING_ONLY (preserves the causal H1/M15 SSL & BSL sweep detector,
 * checklist audit logging, and sweep-extreme SL anchoring when present without rejecting setups
 * solely for missing an 18-bar sweep).
 */
export function createExperiment001OptDLiquiditySweepVariant(): StrategyVersion {
  const base = createExperiment001Preset();
  return {
    ...base,
    id: EXPERIMENT_001_OPT_D_ID,
    version: 'v1.0-opt-D',
    isPreset: false,
    status: 'DRAFT',
    promotionStatus: 'RESEARCH',
    promotionAudit: {
      status: 'RESEARCH',
      updatedAtUtc: base.createdAtUtc,
      updatedBy: 'VALIDATION_GATE',
      gatePassed: false,
      blockedReasons: ['Requires full 5-stage validation and manual owner approval before promotion.'],
      decisionNote:
        'Opt-D candidate unpromoted; must pass IS, OOS (>=30), Walk-Forward, Drawdown, and Consistency checks before manual review.',
      approvedForPaperAtUtc: null,
      approvedForLiveAtUtc: null,
      evaluatedRunId: null,
    },
    optimizationRole: 'OPT_D_SWEEP',
    name: 'Opt-D — H1 Liquidity Sweep Relaxation',
    hypothesis:
      'Isolates relaxing the H1/Primary Liquidity Sweep requirement from mandatory blocking (H1_OR_PRIMARY_SWEEP) to non-blocking SUPPORTING_ONLY confluence — continuing to run H1 & M15 SSL/BSL sweep detection, ruleChecklist telemetry, and sweep-extreme SL anchoring when present while keeping H4 structure, 1.80 ATR S&R proximity, M15 BOS+Retest, 1:1.80 min R:R, and 2.0R target unchanged.',
    changelog:
      'Controlled experiment Opt-D: liquiditySweepMode changed from H1_OR_PRIMARY_SWEEP to SUPPORTING_ONLY (non-blocking confluence with full sweep detection retained).',
    rules: {
      ...base.rules,
      liquiditySweepMode: 'SUPPORTING_ONLY',
    },
  };
}

export function createControlledOptimizationSuite(): [
  StrategyVersion,
  StrategyVersion,
  StrategyVersion,
  StrategyVersion,
] {
  return [
    createExperiment001Preset(),
    createExperiment001OptAM15Variant(),
    createExperiment001OptBSrVariant(),
    createExperiment001OptCCombinedVariant(),
  ];
}

export function createV0VsOptDPair(): [StrategyVersion, StrategyVersion] {
  return [createExperiment001Preset(), createExperiment001OptDLiquiditySweepVariant()];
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

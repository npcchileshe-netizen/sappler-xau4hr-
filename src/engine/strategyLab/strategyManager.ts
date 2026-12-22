import {
  EXPERIMENT_001_FAMILY_ID,
  EXPERIMENT_001_RESEARCH_CONTROL_ID,
  EXPERIMENT_001_STRATEGY_ID,
  EXPERIMENT_002_REGIME_SELECTIVE_ID,
  createExperiment001Preset,
} from './presets';
import type {
  ActiveStrategyDeploymentRecord,
  ActiveStrategyHistoryEntry,
  ActiveStrategyValidationSummary,
  ArchivedBacktestSnapshot,
  StrategyComparisonRow,
  StrategyGovernanceStage,
  StrategyPromotionStatus,
  StrategyRulesConfig,
  StrategyVersion,
} from './types';

export const MIN_VALIDATED_OOS_TRADES = 30;
export const MAX_ALLOWED_OOS_DRAWDOWN_PCT = 20.0;

// ============================================================================
// STRATEGY MANAGER & ACTIVE DEPLOYMENT GOVERNANCE ENGINE
// ============================================================================
// Enforces hard architectural isolation between:
// 1. Experimental strategies (RESEARCH drafts / Opt-A/B/C/D / custom experiments)
// 2. Backtested strategies (backtest/archive telemetry without passing validation)
// 3. Validated strategies (5-stage validation passed -> AWAITING_APPROVAL)
// 4. Approved strategies (manual Paper Desk / Live-Eligible sign-off)
// 5. Active Deployed Strategy (explicitly frozen parameter snapshot driving Paper
//    Desk, Dashboard recommendations, Live Analysis, Part 6, Risk Desk & Signals)
// ============================================================================

export const MAX_DEPLOYMENT_HISTORY = 30;

export function cloneStrategyRules(rules: StrategyRulesConfig): StrategyRulesConfig {
  return {
    structureMode: rules.structureMode,
    structureTimeframe: rules.structureTimeframe,
    srMode: rules.srMode,
    srProximityAtr: rules.srProximityAtr,
    liquiditySweepMode: rules.liquiditySweepMode,
    liquidityLookbackBars: rules.liquidityLookbackBars,
    amdMode: rules.amdMode,
    emaMode: rules.emaMode,
    emaFastPeriod: rules.emaFastPeriod,
    emaSlowPeriod: rules.emaSlowPeriod,
    emaEnforcement: rules.emaEnforcement,
    entryConfirmation: rules.entryConfirmation,
    stopLossMethod: rules.stopLossMethod,
    stopLossAtrBuffer: rules.stopLossAtrBuffer,
    takeProfitMethod: rules.takeProfitMethod,
    targetRMultiple: rules.targetRMultiple,
    minRiskReward: rules.minRiskReward,
    newsRestriction: rules.newsRestriction,
    cooldownBarsAfterExit: rules.cooldownBarsAfterExit,
  };
}

/**
 * Preserved Experiment 001 research/control preset (isolated from V0 deployed control).
 */
export function createExperiment001ResearchControlVariant(): StrategyVersion {
  const base = createExperiment001Preset();
  const ts = '2026-01-02T00:00:00.000Z';
  return {
    ...base,
    id: EXPERIMENT_001_RESEARCH_CONTROL_ID,
    strategyFamilyId: EXPERIMENT_001_FAMILY_ID,
    name: 'Experiment 001 – Research Control (H4 + H1 Sweep + M15 BOS)',
    version: 'v1.0-ctrl',
    isPreset: true,
    optimizationRole: 'CUSTOM',
    status: 'BACKTESTED',
    hypothesis:
      'Preserved Experiment 001 research control copy used for historical benchmarking and counterfactual optimization without mutating V0 Baseline.',
    changelog:
      'Separated research/control benchmark mirror of V0 baseline parameters (unmodified reference copy; does not drive active trading automatically).',
    rules: cloneStrategyRules(base.rules),
    createdAtUtc: ts,
    updatedAtUtc: ts,
    promotionStatus: 'RESEARCH',
    promotionAudit: {
      status: 'RESEARCH',
      updatedAtUtc: ts,
      updatedBy: 'VALIDATION_GATE',
      gatePassed: false,
      blockedReasons: [
        'Preserved research/control experiment — V0 Baseline remains the active Paper Desk control.',
      ],
      decisionNote:
        'Preserved Experiment 001 research/control benchmark. Selecting or testing this version never modifies V0 or active deployment.',
    },
  };
}

/**
 * Initial Experiment 002 – Regime Selective v1.3 preset:
 * Marked FAILED / Research Only based on validation findings; strictly blocked from promotion.
 */
export function createExperiment002RegimeSelectiveVariant(): StrategyVersion {
  const base = createExperiment001Preset();
  const ts = '2026-12-10T00:00:00.000Z';
  return {
    ...base,
    id: EXPERIMENT_002_REGIME_SELECTIVE_ID,
    strategyFamilyId: 'family_exp_002_regime_selective',
    name: 'Experiment 002 – Regime Selective v1.3',
    version: 'v1.3',
    isPreset: true,
    optimizationRole: 'CUSTOM',
    status: 'BACKTESTED',
    hypothesis:
      'Test strict H4/M15 regime filtering (tighter 1.50 ATR S/R zone, mandatory EMA20/50 stack, and distribution/manipulation filter) to attempt higher selectivity on XAU/USD.',
    changelog:
      'Experiment 002 – Regime Selective v1.3: failed 5-stage out-of-sample & walk-forward validation (negative OOS expectancy & PF < 1.0). Retained strictly as a non-promotable research record.',
    rules: {
      ...cloneStrategyRules(base.rules),
      srProximityAtr: 1.5,
      amdMode: 'MANIPULATION_OR_DISTRIBUTION',
      emaMode: 'PRICE_AND_STACK_ALIGNED',
      emaEnforcement: 'REQUIRED',
      cooldownBarsAfterExit: 6,
    },
    createdAtUtc: ts,
    updatedAtUtc: ts,
    promotionStatus: 'FAILED',
    promotionAudit: {
      status: 'FAILED',
      updatedAtUtc: ts,
      updatedBy: 'VALIDATION_GATE',
      gatePassed: false,
      blockedReasons: [
        'Failed Stage 2–4 validation: negative out-of-sample expectancy and Profit Factor below 1.0.',
        'Insufficient validated edge under strict walk-forward & sample checks — cannot be promoted or activated.',
      ],
      decisionNote:
        'Experiment 002 – Regime Selective v1.3 failed validation and is locked to research only. V0 remains preserved and active.',
      evaluatedRunId: 'exp002_v1_3_initial_validation',
    },
  };
}

export function buildEmptyValidationSummary(): ActiveStrategyValidationSummary {
  return {
    oosExpectancyR: null,
    oosProfitFactor: null,
    oosTradesCount: null,
    maxDrawdownPct: null,
    walkForwardPositiveFolds: null,
    walkForwardTotalFolds: null,
    paperClosedTrades: null,
    paperExpectancyR: null,
  };
}

export function extractValidationSummary(
  row?: StrategyComparisonRow | null,
  paperMetrics?: { closedCount: number; expectancyR: number | null } | null
): ActiveStrategyValidationSummary {
  if (!row) {
    return {
      ...buildEmptyValidationSummary(),
      paperClosedTrades: paperMetrics?.closedCount ?? null,
      paperExpectancyR: paperMetrics?.expectancyR ?? null,
    };
  }
  const positiveFolds = row.walkForwardFolds.filter(
    (f) => f.testTrades > 0 && (f.testExpectancyR ?? -1) > 0
  ).length;
  return {
    oosExpectancyR: row.outOfSampleMetrics.expectancyR,
    oosProfitFactor: row.outOfSampleMetrics.profitFactor,
    oosTradesCount: row.outOfSampleMetrics.totalClosedTrades,
    maxDrawdownPct: Math.max(
      row.outOfSampleMetrics.maxDrawdownPct,
      row.fullMetrics.maxDrawdownPct
    ),
    walkForwardPositiveFolds: positiveFolds,
    walkForwardTotalFolds: row.walkForwardFolds.length,
    paperClosedTrades: paperMetrics?.closedCount ?? null,
    paperExpectancyR: paperMetrics?.expectancyR ?? null,
  };
}

export function createDefaultV0Deployment(
  strategies: ReadonlyArray<StrategyVersion>
): ActiveStrategyDeploymentRecord {
  const v0 =
    strategies.find((s) => s.id === EXPERIMENT_001_STRATEGY_ID) ??
    strategies.find((s) => s.optimizationRole === 'BASELINE') ??
    createExperiment001Preset();
  return {
    deploymentId: 'dep_v0_baseline_control',
    strategyId: v0.id,
    strategyFamilyId: v0.strategyFamilyId,
    strategyName: v0.name,
    strategyVersion: v0.version,
    rulesSnapshot: cloneStrategyRules(v0.rules),
    activatedAtUtc: v0.createdAtUtc || '2026-01-01T00:00:00.000Z',
    activatedBy: 'SYSTEM_DEFAULT_CONTROL',
    activationNote:
      'Preserved V0 baseline control active by default across Paper Desk and Dashboard trading intelligence.',
    isDefaultV0Control: true,
    validationPassed: true,
    validationSummary: buildEmptyValidationSummary(),
    previousDeploymentId: null,
  };
}

function isValidRulesSnapshot(raw: unknown): raw is StrategyRulesConfig {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Partial<StrategyRulesConfig>;
  return (
    typeof r.structureMode === 'string' &&
    typeof r.structureTimeframe === 'string' &&
    typeof r.entryConfirmation === 'string' &&
    typeof r.minRiskReward === 'number' &&
    Number.isFinite(r.minRiskReward) &&
    typeof r.targetRMultiple === 'number' &&
    Number.isFinite(r.targetRMultiple) &&
    typeof r.emaFastPeriod === 'number' &&
    typeof r.emaSlowPeriod === 'number'
  );
}

export function normalizeDeploymentState(params: {
  strategies: ReadonlyArray<StrategyVersion>;
  activeDeployment?: ActiveStrategyDeploymentRecord | null;
  deploymentHistory?: ReadonlyArray<ActiveStrategyHistoryEntry> | null;
}): {
  activeDeployment: ActiveStrategyDeploymentRecord;
  deploymentHistory: ActiveStrategyHistoryEntry[];
} {
  const fallbackV0 = createDefaultV0Deployment(params.strategies);
  const incoming = params.activeDeployment;
  const activeDeployment: ActiveStrategyDeploymentRecord =
    incoming &&
    typeof incoming.deploymentId === 'string' &&
    typeof incoming.strategyId === 'string' &&
    typeof incoming.strategyName === 'string' &&
    typeof incoming.strategyVersion === 'string' &&
    isValidRulesSnapshot(incoming.rulesSnapshot)
      ? {
          ...incoming,
          rulesSnapshot: cloneStrategyRules(incoming.rulesSnapshot),
          validationSummary: incoming.validationSummary ?? buildEmptyValidationSummary(),
          isDefaultV0Control: incoming.strategyId === EXPERIMENT_001_STRATEGY_ID,
        }
      : fallbackV0;

  const historyRaw = Array.isArray(params.deploymentHistory)
    ? params.deploymentHistory
    : [];
  const deploymentHistory = historyRaw
    .filter(
      (entry): entry is ActiveStrategyHistoryEntry =>
        Boolean(
          entry &&
            entry.deployment &&
            typeof entry.deployment.deploymentId === 'string' &&
            typeof entry.deployment.strategyId === 'string' &&
            isValidRulesSnapshot(entry.deployment.rulesSnapshot)
        )
    )
    .slice(0, MAX_DEPLOYMENT_HISTORY)
    .map((entry) => ({
      ...entry,
      deployment: {
        ...entry.deployment,
        rulesSnapshot: cloneStrategyRules(entry.deployment.rulesSnapshot),
      },
    }));

  return { activeDeployment, deploymentHistory };
}

export function classifyStrategyGovernanceStage(params: {
  strategy: StrategyVersion;
  activeDeployment: ActiveStrategyDeploymentRecord | null | undefined;
  comparisonRow?: StrategyComparisonRow | null;
  backtestArchive?: ReadonlyArray<ArchivedBacktestSnapshot>;
}): {
  stage: StrategyGovernanceStage;
  label: string;
  description: string;
} {
  const { strategy, activeDeployment, comparisonRow, backtestArchive } = params;
  if (activeDeployment && activeDeployment.strategyId === strategy.id) {
    return {
      stage: 'ACTIVE_DEPLOYED',
      label: 'Active Deployed Control',
      description: 'Live control driving Paper Desk, Dashboard recommendations, Part 6, Risk Desk, and Signals.',
    };
  }
  const promo: StrategyPromotionStatus = strategy.promotionStatus ?? 'RESEARCH';
  if (promo === 'FAILED') {
    return {
      stage: 'FAILED_RESEARCH_ONLY',
      label: 'Failed · Research Only',
      description: 'Failed validation gate; blocked from promotion or active deployment.',
    };
  }
  if (promo === 'REJECTED') {
    return {
      stage: 'REJECTED',
      label: 'Rejected',
      description: 'Explicitly rejected; excluded from promotion and activation.',
    };
  }
  if (promo === 'PAPER_TRADING' || promo === 'LIVE_ELIGIBLE') {
    return {
      stage: 'APPROVED',
      label: promo === 'LIVE_ELIGIBLE' ? 'Approved (Live-Eligible)' : 'Approved (Paper-Ready)',
      description: 'Passed validation & manual approval; eligible for explicit activation without affecting active control yet.',
    };
  }
  if (promo === 'AWAITING_APPROVAL' || comparisonRow?.validationAudit.passedValidation) {
    return {
      stage: 'VALIDATED',
      label: 'Validated (Awaiting Approval)',
      description: 'Passed all 5 validation stages; requires manual Paper Desk approval before activation.',
    };
  }
  const hasBacktest =
    Boolean(comparisonRow) ||
    Boolean(backtestArchive?.some((snap) => snap.strategyId === strategy.id)) ||
    strategy.status === 'BACKTESTED';
  if (hasBacktest) {
    return {
      stage: 'BACKTESTED',
      label: 'Backtested (Unvalidated / Research)',
      description: 'Has historical backtest output, but has not passed full 5-stage validation.',
    };
  }
  return {
    stage: 'EXPERIMENTAL',
    label: 'Experimental',
    description: 'Isolated draft or research candidate; zero effect on active strategy or V0.',
  };
}

export interface ActivationEligibilityResult {
  readonly eligible: boolean;
  readonly blockReasons: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
}

/**
 * Strictly enforces 5-stage validation + approval + explicit confirmation rules
 * before any candidate can become the Active Deployed Strategy.
 */
export function evaluateActivationEligibility(params: {
  strategy: StrategyVersion;
  activeDeployment: ActiveStrategyDeploymentRecord | null | undefined;
  comparisonRow?: StrategyComparisonRow | null;
  paperMetrics?: { closedCount: number; expectancyR: number | null; profitFactor: number | null } | null;
  isExplicitUserConfirmation: boolean;
}): ActivationEligibilityResult {
  const {
    strategy,
    activeDeployment,
    comparisonRow,
    paperMetrics,
    isExplicitUserConfirmation,
  } = params;

  const blockReasons: string[] = [];
  const warnings: string[] = [];

  if (activeDeployment && activeDeployment.strategyId === strategy.id) {
    blockReasons.push(
      `"${strategy.name}" (${strategy.version}) is already the Active Deployed Strategy.`
    );
  }

  if (!isExplicitUserConfirmation) {
    blockReasons.push(
      'Explicit user confirmation is required — activation is never automatic.'
    );
  }

  const isPreservedV0 =
    strategy.id === EXPERIMENT_001_STRATEGY_ID ||
    strategy.optimizationRole === 'BASELINE';

  const promo: StrategyPromotionStatus = strategy.promotionStatus ?? 'RESEARCH';

  if (promo === 'FAILED' || strategy.id === EXPERIMENT_002_REGIME_SELECTIVE_ID) {
    blockReasons.push(
      `Strategy "${strategy.name}" is marked FAILED (Research Only) and cannot be promoted or activated.`
    );
  }
  if (promo === 'REJECTED') {
    blockReasons.push(
      `Strategy "${strategy.name}" is REJECTED and cannot be activated.`
    );
  }

  if (!isPreservedV0) {
    if (promo !== 'PAPER_TRADING' && promo !== 'LIVE_ELIGIBLE') {
      blockReasons.push(
        `Strategy status is "${promo}". Candidate must pass 5-stage validation and Paper Desk approval ("PAPER_TRADING" or "LIVE_ELIGIBLE") before activation.`
      );
    }

    if (!strategy.promotionAudit?.gatePassed && !comparisonRow?.validationAudit.passedValidation) {
      blockReasons.push(
        'Missing passing 5-stage validation audit record — run Compare & Walk Forward validation and approve candidate first.'
      );
    }

    if (comparisonRow) {
      const oos = comparisonRow.outOfSampleMetrics;
      if ((oos.totalClosedTrades ?? 0) < MIN_VALIDATED_OOS_TRADES) {
        blockReasons.push(
          `Out-of-sample sample is ${oos.totalClosedTrades} trade(s), below required minimum of ${MIN_VALIDATED_OOS_TRADES} unseen trades.`
        );
      }
      if ((oos.expectancyR ?? -1) <= 0) {
        blockReasons.push(
          `Out-of-sample expectancy is ${oos.expectancyR !== null ? `${oos.expectancyR.toFixed(2)}R` : 'N/A'} (must be > 0.00R).`
        );
      }
      if ((oos.profitFactor ?? 0) <= 1.0) {
        blockReasons.push(
          `Out-of-sample Profit Factor is ${oos.profitFactor !== null ? oos.profitFactor.toFixed(2) : 'N/A'} (must exceed 1.00).`
        );
      }
      if (Math.max(oos.maxDrawdownPct, comparisonRow.fullMetrics.maxDrawdownPct) > MAX_ALLOWED_OOS_DRAWDOWN_PCT) {
        blockReasons.push(
          `Maximum drawdown (${Math.max(oos.maxDrawdownPct, comparisonRow.fullMetrics.maxDrawdownPct).toFixed(2)}%) exceeds limit (${MAX_ALLOWED_OOS_DRAWDOWN_PCT.toFixed(1)}%).`
        );
      }
      const posFolds = comparisonRow.walkForwardFolds.filter(
        (f) => f.testTrades > 0 && (f.testExpectancyR ?? -1) > 0
      ).length;
      const totalFolds = comparisonRow.walkForwardFolds.length;
      if (totalFolds > 0 && posFolds < Math.ceil(totalFolds / 2)) {
        blockReasons.push(
          `Walk-forward stability insufficient (${posFolds}/${totalFolds} positive out-of-sample folds).`
        );
      }
      if (!comparisonRow.validationAudit.passedValidation) {
        for (const r of comparisonRow.validationAudit.blockingReasons) {
          if (!blockReasons.includes(r)) blockReasons.push(r);
        }
      }
    } else if (strategy.promotionAudit && !strategy.promotionAudit.gatePassed) {
      blockReasons.push(
        ...strategy.promotionAudit.blockedReasons
      );
    }

    if (paperMetrics && paperMetrics.closedCount > 0 && (paperMetrics.expectancyR ?? 0) < 0) {
      warnings.push(
        `Forward paper expectancy for this candidate is currently ${paperMetrics.expectancyR?.toFixed(2)}R across ${paperMetrics.closedCount} trade(s).`
      );
    }
  } else {
    warnings.push(
      'Restoring / confirming preserved V0 Baseline as active Paper Desk & Live Terminal control.'
    );
  }

  return {
    eligible: blockReasons.length === 0,
    blockReasons,
    warnings,
  };
}

export function executeExplicitStrategyActivation(params: {
  strategy: StrategyVersion;
  currentActive: ActiveStrategyDeploymentRecord;
  deploymentHistory: ReadonlyArray<ActiveStrategyHistoryEntry>;
  comparisonRow?: StrategyComparisonRow | null;
  paperMetrics?: { closedCount: number; expectancyR: number | null; profitFactor: number | null } | null;
  activationNote?: string;
  activatedAtUtc?: string;
}): {
  ok: true;
  nextActiveDeployment: ActiveStrategyDeploymentRecord;
  nextDeploymentHistory: ActiveStrategyHistoryEntry[];
  nextEnabledStrategyIds: string[];
} | {
  ok: false;
  error: string;
  blockReasons: ReadonlyArray<string>;
} {
  const gate = evaluateActivationEligibility({
    strategy: params.strategy,
    activeDeployment: params.currentActive,
    comparisonRow: params.comparisonRow,
    paperMetrics: params.paperMetrics,
    isExplicitUserConfirmation: true,
  });

  if (!gate.eligible) {
    return {
      ok: false,
      error: gate.blockReasons[0] ?? 'Strategy does not meet activation requirements.',
      blockReasons: gate.blockReasons,
    };
  }

  const nowIso = params.activatedAtUtc ?? new Date().toISOString();
  const nextDeploymentId = `dep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const isV0 = params.strategy.id === EXPERIMENT_001_STRATEGY_ID;

  const historyEntry: ActiveStrategyHistoryEntry = {
    deployment: {
      ...params.currentActive,
      rulesSnapshot: cloneStrategyRules(params.currentActive.rulesSnapshot),
    },
    supersededAtUtc: nowIso,
    supersededByDeploymentId: nextDeploymentId,
    supersededByName: `${params.strategy.name} (${params.strategy.version})`,
    supersededReason: `Superseded via manual confirmation of ${params.strategy.name} (${params.strategy.version}).`,
  };

  const nextActiveDeployment: ActiveStrategyDeploymentRecord = {
    deploymentId: nextDeploymentId,
    strategyId: params.strategy.id,
    strategyFamilyId: params.strategy.strategyFamilyId,
    strategyName: params.strategy.name,
    strategyVersion: params.strategy.version,
    rulesSnapshot: cloneStrategyRules(params.strategy.rules),
    activatedAtUtc: nowIso,
    activatedBy: 'MANUAL_USER_CONFIRMATION',
    activationNote:
      params.activationNote?.trim() ||
      `Manually activated ${params.strategy.name} (${params.strategy.version}) after validation.`,
    isDefaultV0Control: isV0,
    validationPassed: isV0 || Boolean(params.comparisonRow?.validationAudit.passedValidation ?? params.strategy.promotionAudit?.gatePassed),
    validationSummary: extractValidationSummary(
      params.comparisonRow,
      params.paperMetrics
        ? { closedCount: params.paperMetrics.closedCount, expectancyR: params.paperMetrics.expectancyR }
        : null
    ),
    previousDeploymentId: params.currentActive.deploymentId,
  };

  return {
    ok: true,
    nextActiveDeployment,
    nextDeploymentHistory: [historyEntry, ...params.deploymentHistory].slice(0, MAX_DEPLOYMENT_HISTORY),
    nextEnabledStrategyIds: [params.strategy.id],
  };
}

export function executeRollbackToPreviousDeployment(params: {
  currentActive: ActiveStrategyDeploymentRecord;
  deploymentHistory: ReadonlyArray<ActiveStrategyHistoryEntry>;
  strategies: ReadonlyArray<StrategyVersion>;
  targetDeploymentId?: string;
  rollbackNote?: string;
  rolledBackAtUtc?: string;
}): {
  ok: true;
  restoredDeployment: ActiveStrategyDeploymentRecord;
  nextDeploymentHistory: ActiveStrategyHistoryEntry[];
  nextEnabledStrategyIds: string[];
  restoredStrategyRecord: StrategyVersion | null;
} | {
  ok: false;
  error: string;
} {
  const targetEntry = params.targetDeploymentId
    ? params.deploymentHistory.find(
        (h) => h.deployment.deploymentId === params.targetDeploymentId
      )
    : params.deploymentHistory[0];

  if (!targetEntry) {
    return {
      ok: false,
      error: 'No previous active strategy version is available for rollback.',
    };
  }

  const target = targetEntry.deployment;
  const nowIso = params.rolledBackAtUtc ?? new Date().toISOString();
  const nextDeploymentId = `dep_rb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const currentArchived: ActiveStrategyHistoryEntry = {
    deployment: {
      ...params.currentActive,
      rulesSnapshot: cloneStrategyRules(params.currentActive.rulesSnapshot),
    },
    supersededAtUtc: nowIso,
    supersededByDeploymentId: nextDeploymentId,
    supersededByName: `${target.strategyName} (${target.strategyVersion}) [Rollback]`,
    supersededReason:
      params.rollbackNote?.trim() ||
      `Rolled back to ${target.strategyName} (${target.strategyVersion}).`,
  };

  const restoredDeployment: ActiveStrategyDeploymentRecord = {
    ...target,
    deploymentId: nextDeploymentId,
    rulesSnapshot: cloneStrategyRules(target.rulesSnapshot),
    activatedAtUtc: nowIso,
    activatedBy: 'MANUAL_ROLLBACK',
    activationNote:
      params.rollbackNote?.trim() ||
      `Rolled back from ${params.currentActive.strategyName} (${params.currentActive.strategyVersion}) to preserved snapshot from ${target.activatedAtUtc}.`,
    previousDeploymentId: params.currentActive.deploymentId,
  };

  const existingStrategy = params.strategies.find((s) => s.id === target.strategyId) ?? null;
  const restoredStrategyRecord: StrategyVersion | null = existingStrategy
    ? {
        ...existingStrategy,
        name: target.strategyName,
        version: target.strategyVersion,
        rules: cloneStrategyRules(target.rulesSnapshot),
        promotionStatus:
          existingStrategy.id === EXPERIMENT_001_STRATEGY_ID ||
          existingStrategy.promotionStatus === 'LIVE_ELIGIBLE'
            ? existingStrategy.promotionStatus ?? 'PAPER_TRADING'
            : 'PAPER_TRADING',
        updatedAtUtc: nowIso,
      }
    : null;

  return {
    ok: true,
    restoredDeployment,
    nextDeploymentHistory: [currentArchived, ...params.deploymentHistory].slice(0, MAX_DEPLOYMENT_HISTORY),
    nextEnabledStrategyIds: [target.strategyId],
    restoredStrategyRecord,
  };
}

export function formatStrategyRulesParameterList(
  rules: StrategyRulesConfig
): Array<{ label: string; value: string }> {
  return [
    {
      label: 'Structure Gate',
      value: `${rules.structureTimeframe} · ${rules.structureMode.replace(/_/g, ' ')}`,
    },
    {
      label: 'Support & Resistance',
      value: `${rules.srMode.replace(/_/g, ' ')} (${rules.srProximityAtr.toFixed(2)}× ATR)`,
    },
    {
      label: 'Liquidity Sweep',
      value: `${rules.liquiditySweepMode.replace(/_/g, ' ')} (Lookback ${rules.liquidityLookbackBars})`,
    },
    {
      label: 'AMD Cycle Filter',
      value: rules.amdMode.replace(/_/g, ' '),
    },
    {
      label: 'EMA Alignment',
      value: `EMA ${rules.emaFastPeriod}/${rules.emaSlowPeriod} · ${rules.emaMode.replace(/_/g, ' ')} (${rules.emaEnforcement})`,
    },
    {
      label: 'Entry Confirmation',
      value: rules.entryConfirmation.replace(/_/g, ' '),
    },
    {
      label: 'Stop Loss Rule',
      value: `${rules.stopLossMethod.replace(/_/g, ' ')} (+${rules.stopLossAtrBuffer.toFixed(2)}× ATR buffer)`,
    },
    {
      label: 'Take Profit & Ratios',
      value: `${rules.takeProfitMethod.replace(/_/g, ' ')} · Target ${rules.targetRMultiple.toFixed(2)}R · Min R:R ${rules.minRiskReward.toFixed(2)}R`,
    },
    {
      label: 'News Filter',
      value: rules.newsRestriction.replace(/_/g, ' '),
    },
    {
      label: 'Cooldown',
      value: `${rules.cooldownBarsAfterExit} bar(s) after exit`,
    },
  ];
}

export function buildActiveStrategySignature(
  deployment: ActiveStrategyDeploymentRecord | null | undefined
): string {
  if (!deployment) return 'v0_default';
  const r = deployment.rulesSnapshot;
  return [
    deployment.deploymentId,
    deployment.strategyId,
    deployment.strategyVersion,
    r.structureTimeframe,
    r.structureMode,
    r.srMode,
    r.srProximityAtr.toFixed(2),
    r.liquiditySweepMode,
    r.liquidityLookbackBars,
    r.amdMode,
    r.emaFastPeriod,
    r.emaSlowPeriod,
    r.emaMode,
    r.emaEnforcement,
    r.entryConfirmation,
    r.stopLossMethod,
    r.stopLossAtrBuffer.toFixed(2),
    r.takeProfitMethod,
    r.targetRMultiple.toFixed(2),
    r.minRiskReward.toFixed(2),
    r.newsRestriction,
    r.cooldownBarsAfterExit,
  ].join('|');
}

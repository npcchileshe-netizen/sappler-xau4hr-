import type {
  ArchivedBacktestSnapshot,
  BacktestRunResult,
  EquityPoint,
  JournalEntry,
  PerformanceMetrics,
  RuleEffectivenessReport,
  StrategyComparisonReport,
  StrategyTradeRecord,
  StrategyVersion,
  WaitEffectivenessReport,
} from '../strategyLab/types';
import type { InlineInsight, ModuleConclusion } from './types';

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(1)}%`;
}

function fmtR(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`;
}

// ============================================================================
// 1. STRATEGY LAB OVERVIEW CONCLUSION
// ============================================================================

export function buildStrategyLabOverviewConclusion(input: {
  activeStrategy: StrategyVersion | null;
  lastBacktest: BacktestRunResult | null;
  paperOpenTrades: ReadonlyArray<StrategyTradeRecord>;
  paperClosedTrades: ReadonlyArray<StrategyTradeRecord>;
  ruleReport: RuleEffectivenessReport | null;
  h4Bars: number;
  h1Bars: number;
  m15Bars: number;
}): ModuleConclusion {
  const {
    activeStrategy,
    lastBacktest,
    paperOpenTrades,
    paperClosedTrades,
    ruleReport,
    h4Bars,
    h1Bars,
    m15Bars,
  } = input;

  if (!activeStrategy) {
    return {
      moduleId: 'strategy-lab-overview',
      title: 'Strategy Lab Conclusion',
      verdictTag: 'NO STRATEGY',
      tone: 'neutral',
      summary:
        'Select or create a strategy in the Builder tab to test systematic rules on verified XAU/USD candles.',
      detected: `Cached bars: H4=${h4Bars}, H1=${h1Bars}, M15=${m15Bars}.`,
      meaning:
        'Systematic testing requires an explicit rule set before backtesting or paper testing can begin.',
      keyPositive: 'Verified historical candles can be deep-fetched with one click.',
      contradiction: 'No active strategy ruleset is loaded for evaluation.',
      keyRisk: 'Trading without backtested rules makes it impossible to tell if an edge exists.',
      nextAction: 'Open Strategy Builder and configure your first rule version.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'No active strategy selected.',
    };
  }

  if (!lastBacktest) {
    const lowBars = h4Bars < 120 || h1Bars < 120;
    return {
      moduleId: 'strategy-lab-overview',
      title: `Strategy Lab Conclusion (${activeStrategy.version})`,
      verdictTag: lowBars ? 'LOAD DEEPER HISTORY' : 'READY TO BACKTEST',
      tone: 'info',
      summary: `${activeStrategy.name} (${activeStrategy.version}) has not been backtested in this session yet.${lowBars ? ' Run Deep Fetch (500 Bars) first for a meaningful historical window.' : ' Open the Backtest tab to evaluate its historical reliability.'}`,
      detected: `Active status: ${activeStrategy.status ?? 'DRAFT'} · Cached bars: H4=${h4Bars}, H1=${h1Bars}, M15=${m15Bars} · Forward paper: ${paperOpenTrades.length} open / ${paperClosedTrades.length} closed.`,
      meaning:
        'Until a chronological backtest runs, you have no evidence on how often this rule set trades or whether its filters help.',
      keyPositive: 'Strategy rules are explicitly documented and versioned for repeatable testing.',
      contradiction: lowBars
        ? `Cached bars (H4=${h4Bars}, H1=${h1Bars}) are shallow for multi-regime validation.`
        : 'Historical replay has not executed yet for this session.',
      keyRisk: lowBars
        ? 'Short cached bar spans usually produce too few trades to evaluate reliability.'
        : 'Untested rule changes can silently over-filter valid opportunities.',
      nextAction: lowBars
        ? 'Click Deep Fetch (500 Bars) above, then run a Backtest on this version.'
        : 'Switch to the Backtest tab and run a chronological simulation.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'No completed backtest available for the current session.',
    };
  }

  const m = lastBacktest.metrics;
  const totalTrades = m.totalClosedTrades;
  const exp = m.expectancyR ?? 0;
  const sampleLow = totalTrades < 30;
  const profitable = exp > 0 && m.totalNetR > 0;
  const helpfulRule = ruleReport?.rows.find((r) => r.assessment === 'PROTECTIVE');
  const restrictiveRule = ruleReport?.rows.find((r) => r.assessment === 'OVER_RESTRICTIVE');

  const verdictTag = sampleLow
    ? 'EVIDENCE PRELIMINARY'
    : profitable
      ? 'POSITIVE EDGE TESTED'
      : 'UNDERPERFORMING';

  return {
    moduleId: 'strategy-lab-overview',
    title: `Strategy Research Verdict (${lastBacktest.strategy.version})`,
    verdictTag,
    tone: sampleLow ? 'caution' : profitable ? 'positive' : 'negative',
    summary: sampleLow
      ? `${lastBacktest.strategy.name} recorded ${fmtR(m.totalNetR)} across only ${totalTrades} closed trade(s) — evidence is too small (<30 trades) to judge real performance yet.`
      : profitable
        ? `${lastBacktest.strategy.name} shows positive hypothetical results (${fmtR(m.totalNetR)}, expectancy ${fmtR(m.expectancyR)}, PF ${m.profitFactor?.toFixed(2) ?? '—'}) across ${totalTrades} closed trades.`
        : `${lastBacktest.strategy.name} finished at ${fmtR(m.totalNetR)} (expectancy ${fmtR(m.expectancyR)}) across ${totalTrades} closed trades and requires rule refinement before live use.`,
    detected: `Closed Trades: ${totalTrades} · Win Rate: ${fmtPct(m.winRatePct)} · Expectancy: ${fmtR(m.expectancyR)} · Max DD: ${fmtR(-Math.abs(m.maxDrawdownR))} · Paper Closed: ${paperClosedTrades.length}.`,
    meaning:
      helpfulRule || restrictiveRule
        ? `${helpfulRule ? `Helpful rule: ${helpfulRule.ruleLabel} improves quality.` : ''} ${restrictiveRule ? `Restrictive rule: ${restrictiveRule.ruleLabel} may be blocking profitable setups.` : ''}`.trim()
        : 'Backtest results reflect strict chronological replay with realistic spread, slippage, and commission costs.',
    keyPositive: profitable
      ? `Positive expectancy (${fmtR(m.expectancyR)}/trade) survived ECN execution costs.`
      : 'Zero-look-ahead replay caught strategy weakness safely without risking real capital.',
    contradiction: sampleLow
      ? `Only ${totalTrades} simulated trade(s) recorded (<30 minimum), so stats may reflect variance.`
      : restrictiveRule
        ? `${restrictiveRule.ruleLabel} appears restrictive against alternative setups.`
        : 'Hypothetical backtests require forward out-of-sample and paper confirmation.',
    keyRisk: sampleLow
      ? `Fewer than 30 completed trades (${totalTrades}) means performance could easily be luck or one short market phase.`
      : `Max drawdown reached ${fmtR(-Math.abs(m.maxDrawdownR))}; out-of-sample walk-forward testing is needed to confirm durability.`,
    nextAction: !ruleReport
      ? 'Run Rule Effectiveness inside Backtest to identify which rules help or restrict this strategy, then validate in Compare & WF.'
      : sampleLow
        ? 'Fetch deeper historical bars or run forward Paper Trading to build a 30–50+ trade sample.'
        : 'Validate stability on unseen bars in the Compare & WF tab before relying on this version.',
    finalDecision: 'WAIT',
    confidence: totalTrades >= 50 ? 'HIGH' : totalTrades >= 30 ? 'MODERATE' : 'LOW',
    confidenceReason: `Based on ${totalTrades} hypothetical backtest trade(s) (minimum 30 recommended; 50–100+ for high confidence).`,
    dataStatusNote: sampleLow
      ? 'Preliminary sample (<30 trades): do not treat results as statistically proven.'
      : null,
  };
}

// ============================================================================
// 2. STRATEGY BUILDER CONCLUSION
// ============================================================================

export function buildStrategyBuilderConclusion(strategy: StrategyVersion): ModuleConclusion {
  const r = strategy.rules;
  const activeFilters = [
    r.srMode !== 'ANY_STRUCTURAL_SPACE' ? 'S&R Zone' : null,
    r.liquiditySweepMode !== 'DISABLED' ? 'Liquidity Sweep' : null,
    r.emaMode !== 'DISABLED' && r.emaEnforcement !== 'DISABLED'
      ? `EMA${r.emaFastPeriod}/${r.emaSlowPeriod}`
      : null,
    r.amdMode !== 'DISABLED' ? 'AMD Phase' : null,
    r.entryConfirmation === 'M15_BOS_RETEST' ? 'M15 BOS Retest' : r.entryConfirmation.replace(/_/g, ' '),
    r.newsRestriction === 'BLOCK_HIGH_IMPACT' ? 'High-Impact News Block' : null,
  ].filter(Boolean) as string[];

  const strict =
    activeFilters.length >= 5 &&
    (r.liquiditySweepMode === 'H1_SWEEP_REQUIRED' || r.emaEnforcement === 'REQUIRED');
  const loose = activeFilters.length <= 2;
  const highRrTarget = r.minRiskReward >= 2.5;

  const verdictTag = strict
    ? 'HIGHLY SELECTIVE'
    : loose
      ? 'LIGHT FILTERING'
      : 'BALANCED RULES';

  return {
    moduleId: 'strategy-builder',
    title: 'Strategy Configuration Conclusion',
    verdictTag,
    tone: strict || loose ? 'caution' : 'positive',
    summary: strict
      ? `${strategy.name} (${strategy.version}) stacks ${activeFilters.length} simultaneous filters — expect strong selectivity, though it may trigger WAIT very frequently.`
      : loose
        ? `${strategy.name} (${strategy.version}) uses only ${activeFilters.length} confirmation filter(s), which may increase trade count at the expense of setup quality.`
        : `${strategy.name} (${strategy.version}) combines ${activeFilters.length} structured rules with a 1:${r.minRiskReward.toFixed(1)} minimum R:R and ${r.targetRMultiple.toFixed(1)}R target.`,
    detected: `Active filters: ${activeFilters.join(', ') || 'Structure only'} · Primary TF: ${strategy.primaryTimeframe} · Structure TF: ${r.structureTimeframe} · Min R:R: 1:${r.minRiskReward.toFixed(1)}.`,
    meaning: strict
      ? 'Requiring many filters at once protects against noisy markets but can starve a backtest of enough trades to validate.'
      : 'Clear separation between direction, zone, confirmation, and risk rules makes every rule testable via counterfactual analysis.',
    keyPositive: `Explicit stop-loss (${r.stopLossMethod.replace(/_/g, ' ')}) and take-profit (${r.takeProfitMethod.replace(/_/g, ' ')}) rules remove emotional guesswork.`,
    contradiction: strict
      ? 'Stacking 5+ strict requirements simultaneously reduces trade sample size sharply.'
      : loose
        ? 'Light confirmation filtering may allow range whipsaws without multi-timeframe confirmation.'
        : 'Rule design alone still requires out-of-sample backtest proof before assuming edge.',
    keyRisk: highRrTarget
      ? `A high minimum R:R (${r.minRiskReward.toFixed(1)}R) reduces win rate and can reject solid 1.8R–2.0R setups.`
      : strict
        ? 'Over-filtering can produce <15 trades over months, preventing reliable statistical validation.'
        : 'Looser filters increase exposure during choppy sideways ranges.',
    nextAction:
      'Clone a new version before changing multiple settings so you can compare versions cleanly side by side.',
    finalDecision: 'WAIT',
    confidence: 'HIGH',
    confidenceReason: 'Direct audit of your saved rule parameters.',
  };
}

// ============================================================================
// 3. HISTORICAL BACKTESTING, OPPORTUNITY AUDIT & RULE EFFECTIVENESS CONCLUSIONS
// ============================================================================

export function buildBacktestSummaryConclusion(
  result: BacktestRunResult | null
): ModuleConclusion {
  if (!result) {
    return {
      moduleId: 'historical-backtest',
      title: 'Historical Backtest Conclusion',
      verdictTag: 'NOT RUN',
      tone: 'neutral',
      summary:
        'Run a chronological backtest on verified Twelve Data candles to see how this strategy performed after realistic spread, slippage, and commissions.',
      detected: 'No backtest executed yet.',
      meaning:
        'Running a replay verifies trade count, win rate, drawdown, and exact WAIT causes without look-ahead bias.',
      keyPositive: 'Includes conservative stop-loss-first intrabar tie-breaking and ECN execution costs.',
      contradiction: 'Backtest replay has not been run yet in this session.',
      keyRisk: 'Deploying untested rules risks hidden drawdowns or overly tight filters.',
      nextAction: 'Select your UTC date range and click Run Backtest.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'Awaiting backtest execution.',
    };
  }

  const m = result.metrics;
  const totalTrades = m.totalClosedTrades;
  const exp = m.expectancyR ?? 0;
  const cov = result.coverageCheck;
  const truncated = cov.requestedExceedsAvailable;
  const lowSample = totalTrades < 30;
  const positive = exp > 0 && m.totalNetR > 0;

  return {
    moduleId: 'historical-backtest',
    title: 'Historical Backtest Reliability Conclusion',
    verdictTag:
      totalTrades === 0
        ? '0 QUALIFYING TRADES'
        : lowSample
          ? 'PRELIMINARY · <30 TRADES'
          : positive
            ? 'PROFITABLE BACKTEST'
            : 'NEGATIVE EXPECTANCY',
    tone: totalTrades === 0 || lowSample ? 'caution' : positive ? 'positive' : 'negative',
    summary:
      totalTrades === 0
        ? `0 qualifying trades triggered across ${result.barsReplayed} verified bars — rules were too strict or market conditions never aligned in this window.`
        : `${totalTrades} hypothetical trade(s) produced ${fmtR(m.totalNetR)} net (Win Rate ${fmtPct(m.winRatePct)}, Expectancy ${fmtR(m.expectancyR)}, Max DD ${fmtR(-Math.abs(m.maxDrawdownR))}).${lowSample ? ' Sample size is below 30 trades, so treat results as preliminary.' : ''}`,
    detected: `Replayed ${result.barsReplayed} bars (${cov.effectiveStartUtc?.slice(0, 10) ?? '—'} to ${cov.effectiveEndUtc?.slice(0, 10) ?? '—'}) · Profit Factor: ${m.profitFactor?.toFixed(2) ?? 'N/A'} · Avg Achieved R:R: ${m.avgAchievedRR?.toFixed(2) ?? '—'} · Unique rejected setups: ${m.rejectedOpportunitiesCount}.`,
    meaning:
      totalTrades === 0
        ? 'Inspect the Opportunity Audit sub-view to see which exact rule rejected setups most often.'
        : positive
          ? 'Average winners plus win rate generated positive R after realistic ECN costs over this tested span.'
          : 'Losing trades and execution costs outweighed winners over this tested span.',
    keyPositive: `Strict causal replay processed each bar with zero look-ahead bias and realistic ECN costs ($${result.costProfile.spreadDollars} spread, $${result.costProfile.slippageDollarsPerSide}/side slippage).`,
    contradiction: truncated
      ? cov.truncationWarning ?? 'Requested replay date span exceeded loaded candles.'
      : lowSample
        ? `Only ${totalTrades} trades executed (<30 statistical minimum).`
        : 'In-sample backtest results still require unseen out-of-sample walk-forward verification.',
    keyRisk: truncated
      ? cov.truncationWarning ?? 'Requested date span exceeded cached verified candles.'
      : lowSample
        ? `Only ${totalTrades} trade(s) occurred; fewer than 30 trades cannot separate real edge from randomness.`
        : `Drawdown reached ${fmtR(-Math.abs(m.maxDrawdownR))} — check whether performance held steady across all sessions and months.`,
    nextAction:
      totalTrades === 0 || lowSample
        ? 'Inspect Opportunity Audit and run Rule Effectiveness to see which single rule is filtering out the most opportunities.'
        : 'Test this version in Compare & WF to verify out-of-sample stability on unseen bars.',
    finalDecision: 'WAIT',
    confidence: totalTrades >= 50 ? 'HIGH' : totalTrades >= 30 ? 'MODERATE' : 'LOW',
    confidenceReason: `${totalTrades} completed hypothetical trades across ${result.barsReplayed} verified bars.`,
    dataStatusNote: truncated
      ? cov.truncationWarning ?? 'Date span partially covered by available verified bars.'
      : lowSample
        ? 'Small sample warning (<30 trades): preliminary evidence only.'
        : null,
  };
}

export function buildOpportunityAuditConclusion(
  result: BacktestRunResult | null
): ModuleConclusion {
  const summary = result?.opportunitySummary;
  if (!result || !summary) {
    return {
      moduleId: 'opportunity-audit',
      title: 'Opportunity Audit Conclusion',
      verdictTag: 'NO DATA',
      tone: 'neutral',
      summary: 'Run a backtest to audit unique deduplicated setups vs. repeated bar evaluations.',
      detected: 'No opportunity lifecycle records available.',
      meaning: 'Deduplication separates real distinct setups from repeated WAIT bars.',
      keyPositive: 'Prevents inflated rejection counts from repetitive candle checks.',
      contradiction: 'Backtest opportunity ledger has not been generated yet.',
      keyRisk: 'Without an audit, you cannot tell why a strategy stays in WAIT.',
      nextAction: 'Run a backtest first, then inspect unique setups here.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'No backtest opportunity ledger available.',
    };
  }

  const topReason = summary.byRejectionCode[0];
  const approvalRate =
    summary.uniqueOpportunitiesCount > 0
      ? ((summary.approvedTradesCount + summary.completedTradesCount) /
          summary.uniqueOpportunitiesCount) *
        100
      : 0;
  const buyCount = result.opportunityLifecycle.filter((o) => o.direction === 'BUY').length;
  const sellCount = result.opportunityLifecycle.filter((o) => o.direction === 'SELL').length;

  return {
    moduleId: 'opportunity-audit',
    title: 'Deduplicated Opportunity Audit Conclusion',
    verdictTag: `${summary.uniqueOpportunitiesCount} UNIQUE SETUPS`,
    tone:
      summary.completedTradesCount + summary.approvedTradesCount > 0 ? 'info' : 'caution',
    summary: `${summary.totalRawBarEvaluations} raw bar evaluations collapsed into ${summary.uniqueOpportunitiesCount} unique opportunity(ies): ${summary.completedTradesCount + summary.approvedTradesCount} approved (${approvalRate.toFixed(1)}%) and ${summary.rejectedOpportunitiesCount} rejected.${topReason ? ` Top blocker: ${topReason.label} (${topReason.pctOfRejected.toFixed(0)}%).` : ''}`,
    detected: `Buy opps: ${buyCount} · Sell opps: ${sellCount} · Completed trades: ${summary.completedTradesCount} · Expired: ${summary.expiredOpportunitiesCount}.`,
    meaning:
      'Collapsing consecutive evaluations into unique setups shows the true number of distinct market opportunities rather than counting the same waiting bar 10 times.',
    keyPositive: `Removed ${summary.repeatedEvaluationsCollapsed} duplicate bar-by-bar evaluations for accurate auditing.`,
    contradiction: topReason
      ? `${topReason.label} rejected ${topReason.pctOfRejected.toFixed(0)}% of setup candidates (${approvalRate.toFixed(1)}% approved).`
      : 'Deduplicated historical lifecycle logs do not predict future regime win rates.',
    keyRisk:
      topReason && topReason.pctOfRejected >= 45
        ? `${topReason.label} alone accounts for ${topReason.pctOfRejected.toFixed(0)}% of rejections — verify whether it is protecting quality or over-restricting.`
        : 'Low approval rates reduce sample size and slow statistical validation.',
    nextAction:
      'Open Rule Effectiveness to test relaxing the top blocker in a controlled counterfactual before editing your strategy.',
    finalDecision: 'WAIT',
    confidence: summary.uniqueOpportunitiesCount >= 15 ? 'HIGH' : 'MODERATE',
    confidenceReason: `Audited ${summary.uniqueOpportunitiesCount} deduplicated setups from ${summary.totalRawBarEvaluations} bar checks.`,
  };
}

export function buildRuleEffectivenessConclusion(
  report: RuleEffectivenessReport | null
): ModuleConclusion {
  if (!report) {
    return {
      moduleId: 'rule-effectiveness',
      title: 'Rule Effectiveness Conclusion',
      verdictTag: 'ON-DEMAND TEST',
      tone: 'neutral',
      summary:
        'Click Run Rule Effectiveness Analysis to test each rule one at a time over identical historical candles without changing your saved strategy.',
      detected: 'Counterfactual study has not been run for this backtest yet.',
      meaning:
        'Measuring performance with one rule relaxed at a time shows which rules genuinely reduce drawdown vs. which ones block good setups.',
      keyPositive: 'Runs completely read-only so your saved strategy is never modified automatically.',
      contradiction: 'Single-rule ablation test has not been executed yet.',
      keyRisk: 'Guessing which rule to remove without counterfactual proof often degrades drawdown.',
      nextAction: 'Click Run Rule Effectiveness Analysis above.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'Counterfactual study not yet executed.',
    };
  }

  const beneficial = report.rows.filter((r) => r.assessment === 'PROTECTIVE');
  const restrictive = report.rows.filter((r) => r.assessment === 'OVER_RESTRICTIVE');
  const baseTrades = report.baselineMetrics.totalClosedTrades;
  const lowSample = baseTrades < 30;

  return {
    moduleId: 'rule-effectiveness',
    title: 'Rule Effectiveness Counterfactual Conclusion',
    verdictTag:
      restrictive.length > 0
        ? 'RESTRICTIVE RULE FOUND'
        : beneficial.length > 0
          ? 'FILTERS PROTECTING'
          : 'MIXED IMPACT',
    tone: restrictive.length > 0 ? 'caution' : beneficial.length > 0 ? 'positive' : 'info',
    summary:
      beneficial.length > 0 && restrictive.length > 0
        ? `${beneficial[0].ruleLabel} is helping protect quality, while ${restrictive[0].ruleLabel} appears overly restrictive in this window.`
        : restrictive.length > 0
          ? `Relaxing ${restrictive[0].ruleLabel} unlocked ${restrictive[0].tradeFrequencyDelta >= 0 ? '+' : ''}${restrictive[0].tradeFrequencyDelta} trade(s) and shifted net R by ${fmtR(restrictive[0].netRDelta)} — inspect carefully before making any change.`
          : beneficial.length > 0
            ? `${beneficial[0].ruleLabel} is actively helping this strategy; removing it worsened expectancy or drawdown.`
            : 'No single rule produced a dramatic shift on its own in this candle span.',
    detected: `Tested ${report.rows.length} single-rule counterfactuals vs. baseline (${baseTrades} trades, ${fmtR(report.baselineMetrics.totalNetR)}). Protective: ${beneficial.length} · Over-restrictive: ${restrictive.length}.`,
    meaning:
      'A good trading filter earns its keep by avoiding losing setups and shrinking max drawdown, not just shrinking trade count.',
    keyPositive:
      'Every rule was isolated over the exact same bars and ECN costs for an apples-to-apples comparison.',
    contradiction: lowSample
      ? `Baseline only has ${baseTrades} trades (<30 minimum); single-rule deltas can swing with regime luck.`
      : restrictive.length > 0
        ? `${restrictive[0].ruleLabel} blocked ${restrictive[0].tradeFrequencyDelta} potential trades inside the tested range.`
        : 'Counterfactual tests isolate one rule at a time rather than multi-rule interactions.',
    keyRisk: lowSample
      ? 'Baseline trade count is under 30; changing rules based on a tiny sample risks curve-fitting.'
      : 'Relaxing a rule that helped in another market regime can increase drawdowns later.',
    nextAction:
      restrictive.length > 0
        ? `Clone your strategy into a new version, adjust only ${restrictive[0].ruleLabel}, and validate in Compare & WF (Out-of-Sample).`
        : 'Keep your current rule set intact and verify durability in Compare & WF.',
    finalDecision: 'WAIT',
    confidence: lowSample ? 'LOW' : 'MODERATE',
    confidenceReason: `Baseline had ${baseTrades} trade(s) across ${report.rows.length} isolated ablations.`,
    dataStatusNote: lowSample ? 'Small baseline sample (<30 trades): treat rule rankings cautiously.' : null,
  };
}

// ============================================================================
// 4. PAPER TRADING LAB CONCLUSION
// ============================================================================

export function buildPaperTradingLabConclusion(input: {
  openPositions: ReadonlyArray<StrategyTradeRecord>;
  closedTrades: ReadonlyArray<StrategyTradeRecord>;
  lastBacktest: BacktestRunResult | null;
}): ModuleConclusion {
  const { openPositions, closedTrades, lastBacktest } = input;
  const allPaper = [...openPositions, ...closedTrades];
  const netR = closedTrades.reduce((acc, t) => acc + (t.netR ?? 0), 0);
  const wins = closedTrades.filter((t) => (t.netR ?? 0) > 0).length;
  const wr = closedTrades.length > 0 ? (wins / closedTrades.length) * 100 : null;
  const ruleAuditPassed = allPaper.every((t) => t.allConditionsSatisfied !== false);

  if (allPaper.length === 0) {
    return {
      moduleId: 'paper-trading-lab',
      title: 'Forward Paper Trading Conclusion',
      verdictTag: 'NO PAPER TRADES',
      tone: 'neutral',
      summary:
        'No forward paper trades have been recorded yet. Evaluate incoming verified candles here to test strategy behaviour live without risking capital.',
      detected: '0 open and 0 closed forward paper trades.',
      meaning:
        'Forward paper testing checks whether real-time execution matches your historical backtest assumptions.',
      keyPositive: 'Strictly advisory simulation — zero automatic brokerage execution.',
      contradiction: 'Zero forward paper executions exist yet to verify real-time strategy behaviour.',
      keyRisk: 'Skipping forward paper validation hides execution friction and psychological hesitation.',
      nextAction:
        'Click Evaluate Verified Bars to test armed strategies against the latest verified candles.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: '0 forward paper trades recorded.',
    };
  }

  const btExp = lastBacktest?.metrics.expectancyR ?? null;
  const paperExp = closedTrades.length > 0 ? netR / closedTrades.length : null;
  const smallSample = closedTrades.length < 20;

  return {
    moduleId: 'paper-trading-lab',
    title: 'Forward Paper Desk Conclusion',
    verdictTag:
      closedTrades.length === 0
        ? `${openPositions.length} OPEN POSITION(S)`
        : smallSample
          ? 'EARLY FORWARD TEST'
          : netR >= 0
            ? 'FORWARD POSITIVE'
            : 'FORWARD DRAWDOWN',
    tone:
      closedTrades.length === 0
        ? 'info'
        : smallSample
          ? 'caution'
          : netR >= 0
            ? 'positive'
            : 'negative',
    summary:
      closedTrades.length === 0
        ? `${openPositions.length} forward paper trade(s) currently open; let them resolve via stop loss or target to start measuring live-market expectancy.`
        : `Forward paper desk is ${fmtR(netR)} across ${closedTrades.length} closed trade(s) (${fmtPct(wr)} win rate)${btExp !== null && paperExp !== null ? ` vs. backtest expectancy ${fmtR(btExp)}` : ''}.`,
    detected: `Open: ${openPositions.length} · Closed: ${closedTrades.length} · Net R: ${fmtR(netR)} · All-Rules Audit: ${ruleAuditPassed ? '100% PASS' : 'Some unmet-rule flags'}.`,
    meaning:
      'Keeping historical backtests and forward paper results strictly separate ensures real-time market drift is spotted immediately.',
    keyPositive: ruleAuditPassed
      ? 'Every recorded paper position satisfied all configured strategy entry rules.'
      : 'All-Rules audit flags make any rule deviations immediately visible.',
    contradiction: smallSample
      ? `Forward sample is only ${closedTrades.length} closed trade(s); statistical variance remains wide.`
      : 'Simulated paper fills exclude external MT5 broker slippage or overnight swaps.',
    keyRisk: smallSample
      ? `Only ${closedTrades.length} closed paper trade(s) — continue forward testing before judging parity with historical backtests.`
      : 'Real spreads around news spikes can exceed fixed backtest assumptions.',
    nextAction:
      'Keep evaluating new verified candles and log completed paper trades into the Research Journal.',
    finalDecision: 'WAIT',
    confidence: closedTrades.length >= 30 ? 'HIGH' : closedTrades.length >= 10 ? 'MODERATE' : 'LOW',
    confidenceReason: `Based on ${closedTrades.length} closed forward paper trade(s).`,
  };
}

// ============================================================================
// 5. STRATEGY LAB ANALYTICS + ALL 7 CHART INTERPRETATIONS
// ============================================================================

export function buildStrategyAnalyticsConclusion(
  metrics: PerformanceMetrics | null,
  environmentLabel = 'Hypothetical Backtest'
): ModuleConclusion {
  if (!metrics) {
    return {
      moduleId: 'strategy-analytics',
      title: 'Performance Analytics Conclusion',
      verdictTag: 'NO ANALYTICS DATA',
      tone: 'neutral',
      summary:
        'Run a Backtest first to populate reconciled performance statistics and all 7 analytical charts.',
      detected: '0 completed runs loaded.',
      meaning:
        'Performance analytics translates trade lists into risk, drawdown, session, and directional insights.',
      keyPositive: 'All metrics reconcile strictly from completed qualifying trades only.',
      contradiction: 'No backtest or paper metrics dataset is currently loaded.',
      keyRisk:
        'Evaluating a strategy by single-trade anecdotes instead of full stats hides drawdown risk.',
      nextAction: 'Go to Backtest and execute a chronological run.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'No performance dataset loaded.',
    };
  }

  const totalTrades = metrics.totalClosedTrades;
  const exp = metrics.expectancyR ?? 0;
  const smallSample = totalTrades < 30;
  const positive = exp > 0 && (metrics.profitFactor === null || metrics.profitFactor > 1);

  return {
    moduleId: 'strategy-analytics',
    title: `${environmentLabel} Statistics Conclusion`,
    verdictTag: smallSample
      ? 'PRELIMINARY STATS'
      : positive
        ? 'HEALTHY PROFILE'
        : 'WEAK EXPECTANCY',
    tone: smallSample ? 'caution' : positive ? 'positive' : 'negative',
    summary: smallSample
      ? `Current stats (${fmtPct(metrics.winRatePct)} win rate, ${fmtR(metrics.expectancyR)} expectancy, PF ${metrics.profitFactor?.toFixed(2) ?? '—'}) come from only ${totalTrades} closed trade(s) — gather 30+ trades before drawing firm conclusions.`
      : positive
        ? `Metrics show a constructive profile: ${fmtR(metrics.expectancyR)} expectancy per trade, Profit Factor ${metrics.profitFactor?.toFixed(2) ?? '—'}, and max drawdown contained to ${fmtR(-Math.abs(metrics.maxDrawdownR))}.`
        : `Expectancy (${fmtR(metrics.expectancyR)}) and net return (${fmtR(metrics.totalNetR)}) are negative across ${totalTrades} closed trades — do not trade this version live.`,
    detected: `Total R: ${fmtR(metrics.totalNetR)} · Win Rate: ${fmtPct(metrics.winRatePct)} · Avg Win: ${fmtR(metrics.avgWinR)} · Avg Loss: ${fmtR(metrics.avgLossR)} · Max Losing Streak: ${metrics.maxConsecutiveLosses}.`,
    meaning:
      metrics.avgWinR !== null &&
      metrics.avgLossR !== null &&
      metrics.avgWinR > Math.abs(metrics.avgLossR)
        ? `Winning trades (${fmtR(metrics.avgWinR)}) are larger than losing trades (${fmtR(metrics.avgLossR)}), which gives breathing room even with a moderate win rate.`
        : 'Average losses are similar to or larger than average winners, requiring a higher win rate to stay profitable.',
    keyPositive:
      metrics.profitFactor !== null && metrics.profitFactor >= 1.3
        ? `Profit Factor of ${metrics.profitFactor.toFixed(2)} means gross profits comfortably outweigh gross losses.`
        : `Every figure reconciles transparently against the exact ${totalTrades} completed trade(s).`,
    contradiction: smallSample
      ? `Statistics are built from only ${totalTrades} closed trade(s) (<30 minimum).`
      : `Max losing streak reached ${metrics.maxConsecutiveLosses} trade(s) (${fmtR(-Math.abs(metrics.maxDrawdownR))} drawdown).`,
    keyRisk: smallSample
      ? 'Sample size is below the 30-trade threshold; metrics can swing materially on the next few trades.'
      : `Max losing streak reached ${metrics.maxConsecutiveLosses} trade(s) (${fmtR(-Math.abs(metrics.maxDrawdownR))} drawdown).`,
    nextAction:
      'Read the interpretation directly below each of the 7 charts to see which sessions, directions, and months drive returns.',
    finalDecision: 'WAIT',
    confidence: totalTrades >= 50 ? 'HIGH' : totalTrades >= 30 ? 'MODERATE' : 'LOW',
    confidenceReason: `${totalTrades} completed trades evaluated.`,
    dataStatusNote: smallSample ? 'Statistical reliability warning: fewer than 30 trades.' : null,
  };
}

export interface StrategyAnalyticsChartInsights {
  readonly equityCurve: InlineInsight;
  readonly drawdownDepth: InlineInsight;
  readonly monthlyPerformance: InlineInsight;
  readonly directionBreakdown: InlineInsight;
  readonly sessionBreakdown: InlineInsight;
  readonly regimeBreakdown: InlineInsight;
  readonly versionComparison: InlineInsight;
}

export function buildStrategyChartInsights(
  metrics: PerformanceMetrics,
  curve: ReadonlyArray<EquityPoint>,
  archive: ReadonlyArray<ArchivedBacktestSnapshot>
): StrategyAnalyticsChartInsights {
  const totalTrades = metrics.totalClosedTrades;
  const lastR = curve.length > 0 ? curve[curve.length - 1].cumulativeR : 0;

  // 1. Equity Curve
  const equityCurve: InlineInsight = {
    id: 'chart-equity',
    label: 'Equity Curve Meaning',
    verdictTag: lastR > 0 ? 'UPWARD SLOPE' : lastR < 0 ? 'DECLINING SLOPE' : 'FLAT',
    tone: lastR > 0 ? 'positive' : lastR < 0 ? 'negative' : 'caution',
    takeaway:
      curve.length <= 1
        ? 'Not enough completed trades to plot a meaningful equity trend yet.'
        : lastR > 0
          ? `Cumulative return finishes at ${fmtR(lastR)} across ${totalTrades} closed trade(s), showing net positive growth after ECN costs.`
          : `Cumulative return ends at ${fmtR(lastR)} across ${totalTrades} closed trade(s), showing losses outweighed gains in this window.`,
    detail:
      'Look for steady stair-step growth rather than one lucky outlier trade carrying the entire curve.',
  };

  // 2. Underwater Drawdown
  const maxDd = Math.abs(metrics.maxDrawdownR);
  const drawdownDepth: InlineInsight = {
    id: 'chart-drawdown',
    label: 'Drawdown Depth Meaning',
    verdictTag: maxDd <= 3 ? 'CONTAINED' : maxDd <= 6 ? 'MODERATE DEPTH' : 'DEEP DRAWDOWN',
    tone: maxDd <= 3 ? 'positive' : maxDd <= 6 ? 'caution' : 'negative',
    takeaway:
      totalTrades === 0
        ? 'No drawdown recorded because 0 trades executed.'
        : `Peak-to-trough drop reached -${maxDd.toFixed(2)}R (${metrics.maxDrawdownPct.toFixed(2)}% of equity) with a worst streak of ${metrics.maxConsecutiveLosses} loss(es).`,
    detail:
      'Make sure you could psychologically and financially tolerate at least 1.5x this historical drawdown before trading live.',
  };

  // 3. Monthly Performance
  const months = metrics.byMonth ?? [];
  const greenMonths = months.filter((mo) => mo.totalNetR > 0).length;
  const bestMonth = [...months].sort((a, b) => b.totalNetR - a.totalNetR)[0];
  const worstMonth = [...months].sort((a, b) => a.totalNetR - b.totalNetR)[0];
  const monthlyPerformance: InlineInsight = {
    id: 'chart-monthly',
    label: 'Monthly Consistency Meaning',
    verdictTag: months.length === 0 ? 'NO MONTHS' : `${greenMonths}/${months.length} POSITIVE`,
    tone:
      months.length === 0 ? 'neutral' : greenMonths >= months.length / 2 ? 'positive' : 'caution',
    takeaway:
      months.length === 0
        ? 'No closed trades to group by calendar month.'
        : `${greenMonths} of ${months.length} active month(s) finished positive.${bestMonth ? ` Best: ${bestMonth.label} (${fmtR(bestMonth.totalNetR)}).` : ''}${worstMonth && worstMonth.monthKey !== bestMonth?.monthKey ? ` Weakest: ${worstMonth.label} (${fmtR(worstMonth.totalNetR)}).` : ''}`,
    detail:
      'Strategies that rely on a single strong month often struggle when market conditions rotate.',
  };

  // 4. BUY vs SELL
  const buyRow = metrics.byDirection?.find((d) => d.key === 'BUY');
  const sellRow = metrics.byDirection?.find((d) => d.key === 'SELL');
  const buyR = buyRow?.totalNetR ?? 0;
  const sellR = sellRow?.totalNetR ?? 0;
  const directionBreakdown: InlineInsight = {
    id: 'chart-direction',
    label: 'BUY vs. SELL Meaning',
    verdictTag:
      (buyRow?.trades ?? 0) === 0 && (sellRow?.trades ?? 0) === 0
        ? 'NO TRADES'
        : buyR > sellR
          ? 'LONG-FAVOURED'
          : sellR > buyR
            ? 'SHORT-FAVOURED'
            : 'BALANCED',
    tone: buyR >= 0 && sellR >= 0 ? 'positive' : 'info',
    takeaway: `BUY trades: ${buyRow?.trades ?? 0} (${fmtR(buyR)}, WR ${fmtPct(buyRow?.winRatePct)}) · SELL trades: ${sellRow?.trades ?? 0} (${fmtR(sellR)}, WR ${fmtPct(sellRow?.winRatePct)}).`,
    detail:
      'Large asymmetry between BUY and SELL often reflects gold’s underlying trend during the tested date range.',
  };

  // 5. Trading Session
  const activeSessions = metrics.bySession.filter((s) => s.trades > 0);
  const bestSession = [...activeSessions].sort((a, b) => b.totalNetR - a.totalNetR)[0];
  const worstSession = [...activeSessions].sort((a, b) => a.totalNetR - b.totalNetR)[0];
  const sessionBreakdown: InlineInsight = {
    id: 'chart-session',
    label: 'Session Performance Meaning',
    verdictTag: bestSession ? `BEST: ${bestSession.label.toUpperCase()}` : 'NO SESSIONS',
    tone: bestSession && bestSession.totalNetR > 0 ? 'positive' : 'caution',
    takeaway: bestSession
      ? `${bestSession.label} delivered the strongest result (${fmtR(bestSession.totalNetR)} across ${bestSession.trades} trade(s)).${worstSession && worstSession.key !== bestSession.key ? ` Weakest: ${worstSession.label} (${fmtR(worstSession.totalNetR)}).` : ''}`
      : 'No session breakdown available until trades execute.',
    detail:
      'Gold liquidity and follow-through differ sharply between Asia consolidation and London/New York expansion.',
  };

  // 6. Market Regime / Direction
  const activeRegimes = metrics.byRegime.filter((r) => r.trades > 0);
  const bestRegime = [...activeRegimes].sort((a, b) => b.totalNetR - a.totalNetR)[0];
  const regimeBreakdown: InlineInsight = {
    id: 'chart-regime',
    label: 'Market Regime Meaning',
    verdictTag: bestRegime ? bestRegime.label.toUpperCase() : 'NO REGIMES',
    tone: bestRegime && bestRegime.totalNetR > 0 ? 'positive' : 'info',
    takeaway: bestRegime
      ? `Strongest results occurred in ${bestRegime.label} conditions (${fmtR(bestRegime.totalNetR)} across ${bestRegime.trades} trade(s)).`
      : 'No market regime breakdown available yet.',
    detail:
      'If losses cluster in sideways/ranging regimes, strengthening structure or AMD filters can protect capital.',
  };

  // 7. Strategy Version Archive Comparison
  const bestArch = [...archive].sort(
    (a, b) => (b.metrics.expectancyR ?? -999) - (a.metrics.expectancyR ?? -999)
  )[0];
  const versionComparison: InlineInsight = {
    id: 'chart-versions',
    label: 'Version History Meaning',
    verdictTag: archive.length >= 2 ? `${archive.length} VERSIONS ARCHIVED` : 'SINGLE RUN',
    tone: archive.length >= 2 ? 'info' : 'neutral',
    takeaway:
      archive.length < 2
        ? 'Run backtests across at least 2 strategy versions to see whether your edits genuinely improved expectancy.'
        : `Across ${archive.length} archived run(s), ${bestArch.strategyName} (${bestArch.strategyVersion}) leads with ${fmtR(bestArch.metrics.expectancyR)} expectancy (${bestArch.metrics.totalClosedTrades} trades).`,
    detail:
      'Always confirm archived winners over identical date spans inside Compare & WF before adopting a new version.',
  };

  return {
    equityCurve,
    drawdownDepth,
    monthlyPerformance,
    directionBreakdown,
    sessionBreakdown,
    regimeBreakdown,
    versionComparison,
  };
}

// ============================================================================
// 6. WAIT AUDIT, RESEARCH JOURNAL & STRATEGY COMPARISON / OOS CONCLUSIONS
// ============================================================================

export function buildWaitAuditConclusion(
  audit: WaitEffectivenessReport | null
): ModuleConclusion {
  if (!audit || audit.totalWaitEvaluated === 0) {
    return {
      moduleId: 'wait-audit',
      title: 'WAIT Effectiveness Conclusion',
      verdictTag: 'NO WAIT DATA',
      tone: 'neutral',
      summary:
        'Run a Backtest to check whether WAIT decisions protected capital or missed good setups.',
      detected: '0 audited WAIT checkpoints.',
      meaning: 'Measuring post-WAIT outcomes reveals whether patience is paying off.',
      keyPositive: 'Separates disciplined avoidance from overly rigid filtering.',
      contradiction: 'No WAIT audit checkpoints have been evaluated yet.',
      keyRisk: 'Lowering rules blindly without auditing WAIT outcomes adds bad trades.',
      nextAction: 'Run a Backtest and inspect WAIT checkpoints here.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'No WAIT audit records available.',
    };
  }

  const missedPct = audit.missedValidPct ?? 0;
  const avoidedPct = audit.correctlyAvoidedPct ?? 0;
  const missedHigh = missedPct >= 35;
  const protective = avoidedPct >= missedPct;

  return {
    moduleId: 'wait-audit',
    title: 'WAIT Decision Audit Conclusion',
    verdictTag: missedHigh
      ? 'POSSIBLY OVER-FILTERING'
      : protective
        ? 'DISCIPLINED AVOIDANCE'
        : 'MIXED WAIT OUTCOMES',
    tone: missedHigh ? 'caution' : protective ? 'positive' : 'info',
    summary: missedHigh
      ? `${missedPct.toFixed(1)}% of audited WAIT setups later hit their planned target without stopping out — one or more filters may be too strict.`
      : `WAIT decisions correctly avoided ${avoidedPct.toFixed(1)}% losing setups (vs. ${missedPct.toFixed(1)}% missed valid opportunities), showing constructive risk protection.`,
    detected: `Audited ${audit.totalWaitEvaluated} WAIT checkpoint(s) over ${audit.horizonBars} bars: ${audit.correctlyAvoidedCount} avoided losses, ${audit.missedValidCount} missed targets, ${audit.neverConfirmedCount} never confirmed, ${audit.invalidatedSetupCount} invalidated.`,
    meaning: audit.filterQualityNote,
    keyPositive: `${audit.correctlyAvoidedCount} potential losing setups were skipped cleanly.`,
    contradiction: `${audit.missedValidCount} valid opportunity(ies) later hit target while the strategy stayed in WAIT.`,
    keyRisk: `${audit.missedValidCount} valid opportunity(ies) reached target while the strategy stayed on the sidelines.`,
    nextAction: missedHigh
      ? 'Test relaxing the top rejection factor in Rule Effectiveness rather than removing multiple rules at once.'
      : 'Keep current confirmation filters intact — patience is protecting equity.',
    finalDecision: 'WAIT',
    confidence: audit.totalWaitEvaluated >= 20 ? 'HIGH' : 'MODERATE',
    confidenceReason: `Audited ${audit.totalWaitEvaluated} deduplicated WAIT checkpoints over forward bars.`,
  };
}

export function buildResearchJournalConclusion(
  entries: ReadonlyArray<JournalEntry>
): ModuleConclusion {
  if (entries.length === 0) {
    return {
      moduleId: 'research-journal',
      title: 'Research Journal Conclusion',
      verdictTag: 'NO ENTRIES',
      tone: 'neutral',
      summary:
        'No research notes or trade reviews have been saved yet. Log key backtest lessons and paper trades to avoid repeating mistakes.',
      detected: '0 journal entries stored.',
      meaning: 'Written experiment notes explain why a rule version was kept or retired.',
      keyPositive: 'Supports screenshots and full JSON backup export.',
      contradiction: 'Zero written research notes exist yet to document past experiments.',
      keyRisk:
        'Changing strategy settings without notes leads to circular tweaking and overfitting.',
      nextAction:
        'Log your first experiment takeaway or promote a trade from Backtest / WAIT Audit.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'Empty journal.',
    };
  }

  const withLesson = entries.filter(
    (e) => e.lessonsLearned && e.lessonsLearned.trim().length > 0
  ).length;
  const paperEntries = entries.filter((e) => e.environment === 'PAPER_TRADING').length;

  return {
    moduleId: 'research-journal',
    title: 'Trading Research Journal Conclusion',
    verdictTag: `${entries.length} LOGGED NOTE(S)`,
    tone: withLesson >= entries.length * 0.6 ? 'positive' : 'info',
    summary: `You have ${entries.length} logged research entry(ies) (${paperEntries} from live paper testing, ${entries.length - paperEntries} from historical/manual studies), with explicit lessons captured on ${withLesson} entry(ies).`,
    detected: `${entries.length} total entries · ${withLesson} with documented lessons · Stored locally with JSON export support.`,
    meaning:
      'Reviewing documented lessons before editing strategy parameters prevents emotional over-optimization.',
    keyPositive: `${withLesson} structured takeaway(s) recorded to guide future versions.`,
    contradiction:
      entries.length - withLesson > 0
        ? `${entries.length - withLesson} logged journal entry(ies) do not include a written lesson yet.`
        : 'Qualitative journal observations must still pair with quantitative out-of-sample statistics.',
    keyRisk:
      entries.length - withLesson > 0
        ? `${entries.length - withLesson} entry(ies) lack a written lesson learned.`
        : 'Remember to export a JSON backup periodically so browser clears never erase your journal.',
    nextAction:
      'Summarize recurring entry or exit mistakes across your latest notes before cloning your next strategy version.',
    finalDecision: 'WAIT',
    confidence: 'HIGH',
    confidenceReason: 'Direct audit of your saved journal records.',
  };
}

export function buildComparisonAndOosConclusion(
  report: StrategyComparisonReport | null
): ModuleConclusion {
  if (!report || report.rows.length === 0) {
    return {
      moduleId: 'strategy-comparison-oos',
      title: 'Strategy Comparison & Out-of-Sample Conclusion',
      verdictTag: 'NOT RUN YET',
      tone: 'neutral',
      summary:
        'Select 2 or more strategy versions and run Comparison & Walk-Forward to test whether in-sample performance holds up on unseen out-of-sample bars.',
      detected: 'No side-by-side out-of-sample comparison executed yet.',
      meaning:
        'Out-of-sample testing is the strongest safeguard against fooling yourself with curve-fitted rules.',
      keyPositive:
        'Tests every selected version over the exact same historical dates and ECN costs.',
      contradiction: 'Walk-forward / out-of-sample comparison has not been executed yet.',
      keyRisk: 'Judging a strategy solely on in-sample backtests often fails when markets shift.',
      nextAction:
        'Pick your baseline and modified versions above and click Run Comparison & Walk-Forward.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'No comparison report generated.',
    };
  }

  const ranked = [...report.rows].sort((a, b) => {
    if (a.isMinimumSampleMet !== b.isMinimumSampleMet) {
      return a.isMinimumSampleMet ? -1 : 1;
    }
    return (b.outOfSampleMetrics.expectancyR ?? -999) - (a.outOfSampleMetrics.expectancyR ?? -999);
  });
  const leader = ranked[0];
  const fullTrades = leader.fullMetrics.totalClosedTrades;
  const oosTrades = leader.outOfSampleMetrics.totalClosedTrades;
  const oosExp = leader.outOfSampleMetrics.expectancyR ?? 0;
  const isExp = leader.inSampleMetrics.expectancyR ?? 0;
  const oosPositive = oosExp > 0 && oosTrades > 0;
  const overfitFlag =
    leader.overfittingRisk === 'HIGH' || (isExp > 0.2 && oosExp <= 0 && oosTrades > 0);
  const belowMin30 = fullTrades < 30;
  const lowOosSample = oosTrades < 30;

  const verdictTag = belowMin30
    ? 'INSUFFICIENT DATA (<30)'
    : lowOosSample && oosPositive
      ? 'INSUFFICIENT OOS (<30)'
      : overfitFlag
        ? 'OVERFITTING WARNING'
        : oosPositive
          ? 'OOS EDGE HELD'
          : 'NO OOS EDGE YET';

  const deltaText = leader.deltaVsBaseline
    ? ` vs Baseline (${leader.deltaVsBaseline.tradesDelta >= 0 ? '+' : ''}${leader.deltaVsBaseline.tradesDelta} trades, ${leader.deltaVsBaseline.netRDelta >= 0 ? '+' : ''}${leader.deltaVsBaseline.netRDelta.toFixed(2)}R net, OOS ${leader.deltaVsBaseline.oosExpectancyDeltaR !== null ? `${leader.deltaVsBaseline.oosExpectancyDeltaR >= 0 ? '+' : ''}${leader.deltaVsBaseline.oosExpectancyDeltaR.toFixed(2)}R` : 'N/A'}).`
    : '';

  return {
    moduleId: 'strategy-comparison-oos',
    title: 'Strategy Comparison & Out-of-Sample Conclusion',
    verdictTag,
    tone:
      belowMin30 || lowOosSample
        ? 'caution'
        : overfitFlag
          ? 'negative'
          : oosPositive
            ? 'positive'
            : 'negative',
    summary: belowMin30
      ? `Insufficient sample: leading candidate ${leader.strategy.name} (${leader.strategy.version}) logged only ${fullTrades} trade(s), below the 30-trade minimum research threshold.`
      : lowOosSample && oosPositive
        ? `Insufficient Out-of-Sample count: ${leader.strategy.name} (${leader.strategy.version}) posted ${fmtR(leader.outOfSampleMetrics.expectancyR)} in OOS but logged only ${oosTrades} OOS trade(s) (< 30 OOS minimum required before positive recommendation).`
        : overfitFlag
          ? `Warning: ${leader.strategy.name} (${leader.strategy.version}) worked in-sample (${fmtR(leader.inSampleMetrics.expectancyR)}) but turned negative out-of-sample (${fmtR(leader.outOfSampleMetrics.expectancyR)}) — signs of overfitting.`
          : oosPositive
            ? `${leader.strategy.name} (${leader.strategy.version}) leads on unseen out-of-sample bars (${fmtR(leader.outOfSampleMetrics.expectancyR)} across ${oosTrades} OOS trade(s))${deltaText}${fullTrades < 50 ? ' Note: 30+ trades meets minimum research screening only and does not alone guarantee durability.' : ''}`
            : `None of the ${report.rows.length} compared versions delivered positive out-of-sample expectancy over these ${report.totalCommonBars} shared bars.`,
    detected: `Common window: ${report.totalCommonBars} bars (${report.inSamplePct}% IS / ${report.outOfSamplePct}% OOS, ${report.walkForwardFoldCount} WF folds, ${report.incompleteBarsExcluded} incomplete bar(s) excluded). Leader: ${fullTrades} total / ${oosTrades} OOS trades, OOS Net ${fmtR(leader.outOfSampleMetrics.totalNetR)}.`,
    meaning:
      'True rule improvements must beat or hold against the unmodified Version 0 Baseline out-of-sample across >= 30 OOS trades, not merely generate more trades in-sample.',
    keyPositive: `All ${report.rows.length} version(s) ran over identical verified candles and modeled ECN friction (historical macro news marked unavailable).`,
    contradiction: belowMin30
      ? `Only ${fullTrades} closed trade(s) occurred (<30 minimum research threshold).`
      : overfitFlag
        ? `In-sample expectancy (${fmtR(leader.inSampleMetrics.expectancyR)}) collapsed to ${fmtR(leader.outOfSampleMetrics.expectancyR)} out-of-sample.`
        : lowOosSample
          ? `Only ${oosTrades} out-of-sample trade(s) captured (<30 OOS minimum), leaving positive durability unconfirmed.`
          : 'Higher backtest return on one rule tweak never justifies overwriting Baseline without sustained forward Paper Desk confirmation.',
    keyRisk: belowMin30
      ? 'Drawing optimization conclusions from fewer than 30 completed trades leads directly to random noise fitting.'
      : overfitFlag
        ? 'Promoting an in-sample winner that fails out-of-sample usually results in immediate live drawdowns.'
        : lowOosSample
          ? `Only ${oosTrades} out-of-sample trade(s) occurred (< 30 OOS required before a positive recommendation).`
          : 'Remember: 30 OOS trades is a minimum research gate only and historical macro event spikes remain untested.',
    nextAction:
      belowMin30 || (lowOosSample && oosPositive)
        ? 'Load extended paginated Twelve Data history (5,000–15,000 bars) or accumulate forward Paper Desk samples before selecting any rule change.'
        : oosPositive && !overfitFlag
          ? `Keep Version 0 Baseline unchanged; review per-version RETAIN / INVESTIGATE verdicts and track candidate in Paper Desk.`
          : 'REJECT experimental relaxations that fail OOS and preserve Version 0 Baseline unmodified.',
    finalDecision: 'WAIT',
    confidence: fullTrades >= 50 && oosTrades >= 30 && !overfitFlag ? 'HIGH' : fullTrades >= 30 && oosTrades >= 30 ? 'MODERATE' : 'LOW',
    confidenceReason: `Leader: ${fullTrades} completed trade(s), ${oosTrades} OOS trade(s) across ${report.walkForwardFoldCount} walk-forward folds.`,
    dataStatusNote:
      belowMin30 || lowOosSample
        ? `Below reliability threshold (${fullTrades} full / ${oosTrades} OOS vs 30 OOS minimum) — do not make positive recommendation.`
        : null,
  };
}

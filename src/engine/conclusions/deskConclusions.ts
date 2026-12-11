import type { VerifiedPositionSizeResult } from '../calculations';
import type {
  AccuracyCentreSummary,
  MonitoredSurveillanceSetup,
  NotificationDiagnosticsSnapshot,
  SurveillanceZoneDiagnostics,
} from '../intelligence/types';
import type {
  AlertRecord,
  EconomicNews,
  PositionType,
  RiskSettings,
} from '../../types/argon';
import type { ConclusionTone, InlineInsight, ModuleConclusion } from './types';

function fmtUsd(val: number): string {
  const sign = val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPrice(val: number, dp = 2): string {
  return Number.isFinite(val) ? val.toFixed(dp) : 'unavailable';
}

// ============================================================================
// 1. RISK DESK & PAPER TRADING JOURNAL CONCLUSIONS
// ============================================================================

export function buildRiskDeskConclusion(input: {
  symbol: string;
  direction: PositionType;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  dp: number;
  riskSettings: RiskSettings;
  verifiedCalc: VerifiedPositionSizeResult;
  maxSingleTradePolicyPct?: number;
  recommendedRiskPct?: number;
}): ModuleConclusion {
  const {
    symbol,
    direction,
    entryPrice,
    stopLoss,
    takeProfit,
    dp,
    riskSettings,
    verifiedCalc,
    maxSingleTradePolicyPct = 2.0,
    recommendedRiskPct = 1.0,
  } = input;

  if (!verifiedCalc.isCalculable) {
    const issues = [...verifiedCalc.missingFields, ...verifiedCalc.geometryErrors].join('; ');
    return {
      moduleId: 'risk-desk',
      title: 'Risk Desk Conclusion',
      verdictTag: 'BLOCKED · INVALID SETUP',
      tone: 'negative',
      summary: `This proposed ${symbol} ${direction} trade cannot be sized safely because required price geometry or broker specifications are invalid.`,
      detected: `Blocking issues: ${issues || 'Invalid entry, stop-loss, or take-profit placement.'}`,
      meaning: 'Executing an order when stop loss is on the wrong side of entry or contract specs are missing exposes your account to unmeasured losses.',
      keyPositive: 'The risk guard blocked order execution before an invalid lot size could be placed.',
      keyRisk: issues || 'Stop-loss and target geometry does not match the chosen trade direction.',
      nextAction: 'Correct your Entry, Stop Loss, and Take Profit levels (or click Snap to Active Setup) so lot sizing becomes calculable.',
      confidence: 'HIGH',
      confidenceReason: 'Deterministic geometry and broker specification validation.',
    };
  }

  const exceedsDailyDrawdown = Boolean(verifiedCalc.exceedsMaxDailyDrawdown);
  const minLotOverRisk = Boolean(verifiedCalc.minLotExceedsRisk);
  const abovePolicy = riskSettings.riskPercent > maxSingleTradePolicyPct;
  const aboveRec = riskSettings.riskPercent > recommendedRiskPct;
  const poorRr = verifiedCalc.rr1 < 1.5;
  const unverifiedSpecs = !verifiedCalc.isBrokerVerified;

  const compliant = !exceedsDailyDrawdown && !minLotOverRisk && !abovePolicy && !poorRr && !unverifiedSpecs;
  const verdictTag = exceedsDailyDrawdown
    ? 'EXCEEDS DAILY CAP'
    : minLotOverRisk
      ? 'MIN LOT OVER-RISK'
      : abovePolicy
        ? 'EXCEEDS RISK CAP'
        : poorRr
          ? 'POOR REWARD-TO-RISK'
          : unverifiedSpecs
            ? 'VERIFY BROKER SPECS'
            : aboveRec
              ? 'ELEVATED RISK'
              : 'MEETS RISK RULES';

  const tone: ConclusionTone =
    exceedsDailyDrawdown || minLotOverRisk || abovePolicy
      ? 'negative'
      : poorRr || unverifiedSpecs || aboveRec
        ? 'caution'
        : 'positive';

  return {
    moduleId: 'risk-desk',
    title: 'Proposed Trade Risk Conclusion',
    verdictTag,
    tone,
    summary: compliant
      ? `This ${symbol} ${direction} plan meets your configured risk rules: ${verifiedCalc.roundedLotSize.toFixed(2)} lots risks ${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)} (${verifiedCalc.actualRiskPercent.toFixed(2)}%) for ${fmtUsd(verifiedCalc.rewardTp1Usd)} potential reward (1:${verifiedCalc.rr1.toFixed(2)} R:R).`
      : exceedsDailyDrawdown
        ? `Actual trade risk (${verifiedCalc.actualRiskPercent.toFixed(2)}%, ${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}) exceeds your ${riskSettings.maxDailyDrawdownPercent.toFixed(1)}% daily drawdown cap — reduce size or widen stop/balance before executing.`
        : minLotOverRisk
          ? `Minimum lot floor (${verifiedCalc.roundedLotSize.toFixed(2)} lots) forces ${verifiedCalc.actualRiskPercent.toFixed(2)}% actual risk (${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}), exceeding your ${riskSettings.riskPercent.toFixed(2)}% configured limit.`
          : abovePolicy
            ? `Risk per trade (${riskSettings.riskPercent.toFixed(2)}%) exceeds the ${maxSingleTradePolicyPct.toFixed(1)}% single-trade safety cap — reduce risk before executing.`
            : poorRr
              ? `Reward-to-risk is only 1:${verifiedCalc.rr1.toFixed(2)}, which is below the 1:1.5 minimum needed for resilient expectancy.`
              : unverifiedSpecs
                ? `Position sizing (${verifiedCalc.roundedLotSize.toFixed(2)} lots, risking ${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}) uses unverified default broker contract specs — confirm specs before live trading.`
                : `Trade size (${verifiedCalc.roundedLotSize.toFixed(2)} lots) is valid with 1:${verifiedCalc.rr1.toFixed(2)} R:R, though ${riskSettings.riskPercent.toFixed(2)}% risk is above the 1.0% institutional standard.`,
    detected: `${direction} ${symbol} @ $${fmtPrice(entryPrice, dp)} · SL $${fmtPrice(stopLoss, dp)} (${verifiedCalc.slPips.toFixed(1)} pts) · TP $${fmtPrice(takeProfit, dp)} · Lot size ${verifiedCalc.roundedLotSize.toFixed(2)} · Actual risk ${verifiedCalc.actualRiskPercent.toFixed(2)}% (${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}) vs. Daily cap ${riskSettings.maxDailyDrawdownPercent.toFixed(1)}%.`,
    meaning:
      verifiedCalc.rr1 >= 2
        ? `With a 1:${verifiedCalc.rr1.toFixed(2)} payoff ratio, you only need to win about ${verifiedCalc.breakEvenWinRatePct.toFixed(1)}% of similar trades to break even before execution costs.`
        : `A 1:${verifiedCalc.rr1.toFixed(2)} payoff requires winning at least ${verifiedCalc.breakEvenWinRatePct.toFixed(1)}% of trades just to break even, leaving less margin for error.`,
    keyPositive:
      verifiedCalc.rr1 >= 1.5
        ? `Stop loss is clearly defined and potential reward (${fmtUsd(verifiedCalc.rewardTp1Usd)}) outweighs planned risk (${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}).`
        : `Exact dollar loss at stop-out (${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}) is transparently calculated upfront.`,
    keyRisk:
      verifiedCalc.riskLimitWarning ??
      (abovePolicy
        ? `Risking ${riskSettings.riskPercent.toFixed(2)}% per trade means just a few consecutive losses can breach your ${riskSettings.maxDailyDrawdownPercent.toFixed(1)}% daily drawdown limit.`
        : unverifiedSpecs
          ? 'If your live broker uses a different contract size or tick value for XAU/USD, real dollar risk could differ from this estimate.'
          : poorRr
            ? 'Taking trades below 1:1.5 R:R makes recovery difficult after a losing streak.'
            : 'Slippage during major economic releases can widen real stop-loss fill distance.'),
    nextAction: exceedsDailyDrawdown
      ? 'Do NOT execute this trade as sized; widen the account balance, tighten Risk %, or skip setups that breach your daily drawdown budget.'
      : minLotOverRisk
        ? 'Either accept the higher minimum-lot dollar risk explicitly or wait for a tighter stop distance that fits inside your risk budget.'
        : abovePolicy
          ? 'Click Reset to 1.0% Recommended Risk before placing the order.'
          : unverifiedSpecs
            ? 'Verify your broker’s XAU/USD contract size and tick value, then click Confirm Broker Specs.'
            : poorRr
              ? 'Wait for a better entry closer to support/resistance or widen the target to at least 1:2 R:R.'
              : 'Confirm the Dashboard/Analytics verdict agrees with this direction before executing.',
    confidence: unverifiedSpecs ? 'MODERATE' : 'HIGH',
    confidenceReason: unverifiedSpecs
      ? 'Math is exact, but contract specs have not been confirmed against your live broker yet.'
      : 'Verified broker specifications and valid directional trade geometry.',
  };
}

export function buildPaperJournalTableInsight(input: {
  openCount: number;
  closedCount: number;
  floatingPnl: number;
  netClosedPnl: number;
  winRatePct: number;
}): InlineInsight {
  const { openCount, closedCount, floatingPnl, netClosedPnl, winRatePct } = input;
  if (openCount === 0 && closedCount === 0) {
    return {
      id: 'risk-paper-journal',
      label: 'Paper Trade Journal Takeaway',
      verdictTag: 'EMPTY JOURNAL',
      tone: 'neutral',
      takeaway: 'No paper positions have been logged yet. Execute a sized paper setup above to start tracking real execution discipline.',
    };
  }
  const preliminary = closedCount < 30;
  return {
    id: 'risk-paper-journal',
    label: 'Paper Trade Journal Takeaway',
    verdictTag: preliminary ? 'PRELIMINARY RECORD' : netClosedPnl >= 0 ? 'NET POSITIVE' : 'NET NEGATIVE',
    tone: netClosedPnl > 0 ? 'positive' : netClosedPnl < 0 ? 'negative' : 'info',
    takeaway: `${openCount} open position(s) (floating ${fmtUsd(floatingPnl)}) and ${closedCount} closed trade(s) (net ${fmtUsd(netClosedPnl)}, ${winRatePct.toFixed(1)}% win rate).`,
    detail: preliminary
      ? 'Fewer than 30 closed paper trades are recorded; keep journaling before drawing firm conclusions about edge.'
      : 'Review closed trades regularly via CSV export to confirm execution matches your written plan.',
  };
}

// ============================================================================
// 2. NEWS & ECONOMIC EVENTS CONCLUSION
// ============================================================================

export function buildNewsConclusion(input: {
  news: ReadonlyArray<EconomicNews>;
  loadState: 'IDLE' | 'LOADING' | 'LOADED' | 'READY' | 'EMPTY' | 'ERROR' | 'UNAVAILABLE';
  newsError: string | null;
}): ModuleConclusion {
  const { news, loadState, newsError } = input;

  if (loadState === 'ERROR' || loadState === 'UNAVAILABLE' || (loadState !== 'LOADING' && news.length === 0)) {
    return {
      moduleId: 'news-wire',
      title: 'Economic News Risk Conclusion',
      verdictTag: 'FEED UNAVAILABLE',
      tone: 'caution',
      summary:
        'Live economic news and calendar items are currently unavailable, so you cannot assume trading conditions are clear of sudden macro shocks.',
      detected: newsError ?? '0 verified headlines currently loaded.',
      meaning: 'Unexpected US inflation, payroll, or Federal Reserve headlines can move gold $20–$50 in seconds.',
      keyPositive: 'The system clearly flags feed unavailability instead of showing outdated or invented events.',
      keyRisk: 'Entering XAU/USD blindly right before an unannounced USD catalyst can trigger severe slippage.',
      nextAction: 'Click Refresh Wire and verify major US economic release times before opening new gold trades.',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: `News wire status is ${loadState}.`,
      dataStatusNote: 'Macro news feed unavailable — treat news risk with caution.',
    };
  }

  const highImpact = news.filter((n) => n.impact === 'HIGH');
  const calendarHigh = highImpact.filter((n) => n.isCalendarEvent);
  const goldOrUsdHigh = highImpact.filter(
    (n) =>
      n.currency === 'USD' ||
      n.currency === 'XAU' ||
      n.category === 'METALS' ||
      n.category === 'BONDS' ||
      /gold|fed|cpi|inflation|payroll|fomc|yield|dollar/i.test(`${n.title} ${n.summary}`)
  );
  const bullCount = news.filter((n) => n.sentiment === 'BULLISH').length;
  const bearCount = news.filter((n) => n.sentiment === 'BEARISH').length;

  const highRisk = goldOrUsdHigh.length >= 2 || calendarHigh.length >= 1;
  const elevatedRisk = !highRisk && highImpact.length >= 1;

  const verdictTag = highRisk
    ? 'HIGH EVENT RISK'
    : elevatedRisk
      ? 'ELEVATED NEWS WATCH'
      : 'CALM NEWS FLOW';

  const tone: ConclusionTone = highRisk ? 'negative' : elevatedRisk ? 'caution' : 'positive';
  const headlineLead = (goldOrUsdHigh[0] ?? highImpact[0] ?? news[0])?.title ?? '';

  return {
    moduleId: 'news-wire',
    title: 'Gold Macro & Economic Events Conclusion',
    verdictTag,
    tone,
    summary: highRisk
      ? `Trading conditions carry high news risk: ${goldOrUsdHigh.length} gold/USD high-impact item(s) and ${calendarHigh.length} major calendar release(s) are active on the wire.`
      : elevatedRisk
        ? `${highImpact.length} high-impact headline(s) are active — stay alert for sudden gold volatility around USD or yield headlines.`
        : `No urgent high-impact gold catalysts detected across ${news.length} verified headlines; technical levels can guide decisions normally.`,
    detected: `${news.length} verified wire item(s): ${highImpact.length} high-impact (${calendarHigh.length} calendar events). Headline tone: ${bullCount} bullish vs. ${bearCount} bearish. Top item: "${headlineLead}".`,
    meaning: highRisk
      ? 'Major US economic releases and central bank news regularly cause sharp gold whipsaws and widened spreads that override technical patterns temporarily.'
      : 'Without an active macro shock, XAU/USD is more likely to respect structural support, resistance, and liquidity zones.',
    keyPositive:
      !highRisk
        ? 'Macro news flow is relatively orderly, lowering surprise gap risk.'
        : 'High-impact catalysts are surfaced transparently before you place an order.',
    keyRisk: highRisk
      ? 'Entering immediately before or during high-impact USD news risks stop-outs on both sides before a true direction settles.'
      : 'Unscheduled geopolitical or central-bank headlines can still arrive without warning.',
    nextAction: highRisk
      ? 'Avoid opening new positions right into high-impact releases; wait 15–30 minutes after the release for structure to stabilize.'
      : 'Monitor the Metals and Bonds filters alongside your H4/H1 technical plan.',
    confidence: loadState === 'READY' || loadState === 'LOADED' ? 'HIGH' : 'MODERATE',
    confidenceReason: `Evaluated ${news.length} live RSS and economic calendar items.`,
  };
}

// ============================================================================
// 3. SURVEILLANCE, ALERT HISTORY & ACCURACY VALIDATION CONCLUSIONS
// ============================================================================

export function buildSurveillanceConclusion(input: {
  zoneDiagnostics: SurveillanceZoneDiagnostics;
  notificationDiagnostics: NotificationDiagnosticsSnapshot;
  activeCustomAlertsCount: number;
  monitoredSetups: ReadonlyArray<MonitoredSurveillanceSetup>;
  entryZoneServiceEnabled: boolean;
}): ModuleConclusion {
  const {
    zoneDiagnostics,
    notificationDiagnostics,
    activeCustomAlertsCount,
    monitoredSetups,
    entryZoneServiceEnabled,
  } = input;

  const activeSetups = monitoredSetups.filter(
    (s) => s.state !== 'INVALIDATED' && s.state !== 'EXPIRED'
  );
  const urgentSetup = activeSetups.find(
    (s) => s.state === 'CONFIRMED' || s.state === 'ZONE_REACHED' || s.state === 'APPROACHING_ZONE'
  );
  const desktopBlocked = notificationDiagnostics.permission === 'DENIED';
  const servicePaused = !entryZoneServiceEnabled;
  const zoneProblem = zoneDiagnostics.status !== 'READY';

  const verdictTag = urgentSetup
    ? `ATTENTION · ${urgentSetup.state.replace(/_/g, ' ')}`
    : servicePaused
      ? 'SURVEILLANCE PAUSED'
      : desktopBlocked
        ? 'ALERTS BLOCKED'
        : zoneProblem
          ? 'DATA CHECK NEEDED'
          : 'SURVEILLANCE ARMED';

  const tone: ConclusionTone = urgentSetup
    ? 'info'
    : servicePaused || desktopBlocked || zoneProblem
      ? 'caution'
      : 'positive';

  return {
    moduleId: 'surveillance',
    title: 'Surveillance & Channel Readiness Conclusion',
    verdictTag,
    tone,
    summary: urgentSetup
      ? `${urgentSetup.symbol} ${urgentSetup.direction} setup has reached ${urgentSetup.state.replace(/_/g, ' ').toLowerCase()} status — inspect the chart for confirmation.`
      : servicePaused
        ? 'Analytical entry-zone surveillance is paused, so automatic zone arrival warnings will not fire.'
        : desktopBlocked
          ? 'Browser desktop notifications are blocked; in-app banners still work, but background desktop popups will not appear.'
          : zoneProblem
            ? zoneDiagnostics.diagnosticMessage
            : `Surveillance is active and monitoring ${zoneDiagnostics.analyticalZoneCount} analytical zone(s), ${activeSetups.length} tracked setup(s), and ${activeCustomAlertsCount} custom alert(s).`,
    detected: `Zone status: ${zoneDiagnostics.status} · Permission: ${notificationDiagnostics.permission} · Audio: ${notificationDiagnostics.audioMuted ? 'Muted' : notificationDiagnostics.audioUnlocked ? 'Ready' : 'Locked'} · ${activeCustomAlertsCount} custom alert(s).`,
    meaning:
      'Surveillance lets you wait patiently for gold to reach high-probability zones instead of watching every candle or chasing price mid-range.',
    keyPositive:
      !servicePaused && zoneDiagnostics.status === 'READY'
        ? 'Live entry-zone monitoring is synchronized with verified XAU/USD analytics (advisory only, never auto-trading).'
        : 'Diagnostic checks pinpoint exactly which alert channel or data requirement needs attention.',
    keyRisk: desktopBlocked
      ? 'You could miss a key level arrival if you switch tabs while desktop notifications remain blocked.'
      : servicePaused
        ? 'Price could hit your planned support or resistance zone without alerting you.'
        : 'Browser alerts require the tab to remain open; mobile lock-screen push is not supported in browser-only mode.',
    nextAction: desktopBlocked
      ? 'Allow notifications in your browser address bar settings, then click TEST NOTIFICATION.'
      : servicePaused
        ? 'Re-enable the Entry-Zone Surveillance toggle to resume monitoring.'
        : urgentSetup
          ? 'Open Full Analysis to verify closed-candle confirmation before acting.'
          : 'Click TEST NOTIFICATION once per session to unlock Web Audio chimes.',
    confidence: zoneDiagnostics.status === 'READY' ? 'HIGH' : 'MODERATE',
    confidenceReason: 'Derived directly from live browser notification APIs and verified XAU/USD zone state.',
  };
}

export function buildAlertHistoryConclusion(input: {
  mergedHistory: ReadonlyArray<AlertRecord>;
  liveCount: number;
  simulatedCount: number;
}): ModuleConclusion {
  const { mergedHistory, liveCount, simulatedCount } = input;

  if (mergedHistory.length === 0) {
    return {
      moduleId: 'alert-history',
      title: 'Alert History Conclusion',
      verdictTag: 'NO HISTORY YET',
      tone: 'neutral',
      summary: 'No market or test alerts have triggered yet. Triggered price levels will be archived here automatically.',
      detected: '0 triggered alerts recorded.',
      meaning: 'You have a clean audit log ready to track which support and resistance levels actually get reached.',
      keyPositive: 'Simulated test alerts are always kept separate from real market triggers.',
      keyRisk: 'Without armed price alerts, important level tests can pass unnoticed.',
      nextAction: 'Arm alerts on the nearest XAU/USD support and resistance levels from the Dashboard.',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: '0 triggered alert records available.',
    };
  }

  // Detect repeated symbol + condition clusters on live alerts
  const liveRecords = mergedHistory.filter((a) => !a.isSimulated && !a.note.startsWith('[SIMULATED]'));
  const clusterCounts = new Map<string, number>();
  for (const r of liveRecords) {
    const key = `${r.symbol} (${r.condition.replace(/_/g, ' ')})`;
    clusterCounts.set(key, (clusterCounts.get(key) ?? 0) + 1);
  }
  const repeated = Array.from(clusterCounts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1]);

  const onlySimulated = liveCount === 0 && simulatedCount > 0;
  const verdictTag = onlySimulated
    ? 'TESTS ONLY'
    : repeated.length > 0
      ? 'REPEATED ZONE TESTS'
      : 'NORMAL ACTIVITY';

  return {
    moduleId: 'alert-history',
    title: 'Alert History Pattern Conclusion',
    verdictTag,
    tone: repeated.length > 0 ? 'caution' : onlySimulated ? 'info' : 'positive',
    summary: onlySimulated
      ? `All ${simulatedCount} logged alert(s) are simulated channel tests — no real market level triggers have been recorded yet.`
      : repeated.length > 0
        ? `Repeated activity detected: ${repeated[0][0]} triggered ${repeated[0][1]} times, signalling persistent price pressure around that area.`
        : `${liveCount} real market alert(s) and ${simulatedCount} simulated test(s) logged with frozen analytical snapshots.`,
    detected: `Total: ${mergedHistory.length} (${liveCount} live, ${simulatedCount} simulated).${repeated.length > 0 ? ` Top recurring pattern: ${repeated[0][0]} (${repeated[0][1]} hits).` : ''}`,
    meaning:
      repeated.length > 0
        ? 'When price hits the same support or resistance level repeatedly, that zone is either strongly defended or weakening ahead of an eventual breakout.'
        : 'Reviewing post-trigger price movement reveals whether alerts arrive with enough time to plan calm entries.',
    keyPositive: 'Live market events are strictly separated from simulated tests so performance tracking stays honest.',
    keyRisk:
      repeated.length > 0
        ? 'Repeated triggers at the same level can create alert fatigue or tempt premature entries before a breakout resolves.'
        : 'Triggered alerts do not re-arm automatically unless you click Re-Arm Level.',
    nextAction:
      repeated.length > 0
        ? 'Open the Accuracy & Validation tab to see whether these recurring triggers led to clean reactions or false breaks.'
        : 'Inspect the latest live trigger’s post-trigger movement and re-arm any key level still in play.',
    confidence: liveCount >= 5 ? 'HIGH' : liveCount > 0 ? 'MODERATE' : 'LOW',
    confidenceReason: `Based on ${liveCount} real market alert record(s) (${simulatedCount} simulated excluded from market conclusions).`,
  };
}

export function buildAccuracyValidationConclusion(
  summary: AccuracyCentreSummary
): ModuleConclusion {
  if (summary.evaluatedRecords === 0) {
    return {
      moduleId: 'accuracy-validation',
      title: 'Alert Accuracy Validation Conclusion',
      verdictTag: summary.pendingRecords > 0 ? 'WINDOW PENDING' : 'NO LIVE SNAPSHOTS',
      tone: 'neutral',
      summary:
        summary.pendingRecords > 0
          ? `${summary.pendingRecords} live alert snapshot(s) are waiting for the ${summary.windowHours}h evaluation window to finish before accuracy can be scored.`
          : 'No live market alerts have been evaluated yet. Simulated alerts are intentionally excluded so accuracy scores stay authentic.',
      detected: `${summary.totalRecords} live snapshot(s), ${summary.evaluatedRecords} evaluated, ${summary.pendingRecords} pending, ${summary.simulatedExcludedCount} simulated excluded.`,
      meaning: 'You need completed post-alert candle windows to measure whether alerts genuinely help you find good trades.',
      keyPositive: 'Zero simulated alerts contaminate your live accuracy statistics.',
      keyRisk: 'Judging alert quality without evaluated outcomes leads to unverified tweaks.',
      nextAction: 'Keep real alerts armed and return once at least 10–30 live alerts complete their evaluation window.',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: '0 completed live alert evaluations.',
    };
  }

  const smallSample = summary.evaluatedRecords < 20;
  const strongRelevance = summary.alertRelevancePct >= 60;

  return {
    moduleId: 'accuracy-validation',
    title: 'Alert Accuracy & Reliability Conclusion',
    verdictTag: smallSample
      ? 'PRELIMINARY SAMPLE'
      : strongRelevance
        ? 'STRONG RELEVANCE'
        : 'NEEDS TUNING',
    tone: smallSample ? 'caution' : strongRelevance ? 'positive' : 'negative',
    summary: `Across ${summary.evaluatedRecords} evaluated live alert(s), alert relevance is ${summary.alertRelevancePct.toFixed(1)}% with ${summary.falseAlertCount} false alert(s) and ${summary.zoneReactionQualityPct.toFixed(1)}% zone reaction quality.`,
    detected: `Evaluated: ${summary.evaluatedRecords} (${summary.windowHours}h / ${summary.windowBars} bars) · Confirmation accuracy: ${summary.confirmationAccuracyPct.toFixed(1)}% · WAIT validated: ${summary.waitValidatedPct.toFixed(1)}%.`,
    meaning: strongRelevance
      ? 'Alerts are firing near meaningful turning points rather than random noise.'
      : 'Too many alerts are firing without clean follow-through, which suggests tightening zone or confirmation criteria.',
    keyPositive: `${summary.simulatedExcludedCount} simulated test(s) were automatically excluded so only real market outcomes are measured.`,
    keyRisk: smallSample
      ? `Only ${summary.evaluatedRecords} live alert(s) have completed — percentages can shift sharply until sample size grows.`
      : `${summary.falseAlertCount} false alert(s) and ${summary.missedOpportunityCount} missed setup(s) occurred in this window.`,
    nextAction:
      summary.proposedImprovements.length > 0
        ? `Review the ${summary.proposedImprovements.length} proposed parameter improvement(s) listed below.`
        : 'Continue logging live alert outcomes across different market regimes.',
    confidence: smallSample ? 'LOW' : summary.evaluatedRecords >= 30 ? 'HIGH' : 'MODERATE',
    confidenceReason: `Measured across ${summary.evaluatedRecords} completed live alert snapshots.`,
    dataStatusNote: smallSample ? 'Preliminary sample (<20 evaluated alerts).' : null,
  };
}

// ============================================================================
// 4. SETTINGS & DIAGNOSTICS CONCLUSION
// ============================================================================

export function buildSettingsDiagnosticsConclusion(input: {
  apiStatus: 'API_CONNECTED' | 'API_CACHED_DATA' | 'API_STALE_DATA' | 'API_UNAVAILABLE';
  apiLabel: string;
  storageActive: boolean;
  provider: string;
  tradesCount: number;
  alertsCount: number;
}): ModuleConclusion {
  const { apiStatus, apiLabel, storageActive, provider, tradesCount, alertsCount } = input;
  const healthy = apiStatus === 'API_CONNECTED' && storageActive;
  const critical = apiStatus === 'API_UNAVAILABLE';

  return {
    moduleId: 'settings-diagnostics',
    title: 'Terminal Readiness & Data Health Conclusion',
    verdictTag: critical ? 'FEED ATTENTION NEEDED' : healthy ? 'ALL SYSTEMS READY' : 'CACHED / PARTIAL',
    tone: critical ? 'negative' : healthy ? 'positive' : 'caution',
    summary: healthy
      ? `Market data (${provider}) and local browser storage are both healthy under Zero-Cost Mode (${tradesCount} trades and ${alertsCount} alerts saved on-device).`
      : critical
        ? `Live market data (${provider}) is currently unavailable — verify API connectivity below before trusting chart setups.`
        : `Running on ${apiLabel.toLowerCase()} with ${storageActive ? 'local browser storage active' : 'session-only memory'}.`,
    detected: `Market API: ${apiLabel} (${provider}) · Storage: ${storageActive ? 'Local Browser Storage Active' : 'Session Memory Only'} · Zero-Cost REST-only mode active.`,
    meaning: healthy
      ? 'Analytical engines have verified market data and your workspace changes are saved automatically with zero subscription fees.'
      : 'Stale or missing market feeds cause analytical conclusions to downgrade to WAIT to protect you from outdated levels.',
    keyPositive: 'Zero paid cloud databases, zero AI API charges, and strict daily rate-limit protection remain enforced.',
    keyRisk: !storageActive
      ? 'Browser storage is unavailable; refreshing the page will clear paper trades and alerts unless exported.'
      : critical
        ? 'Without a live REST response, prices will not update until connectivity is restored.'
        : 'Clearing browser site data removes local trades and strategy versions unless you export a JSON backup.',
    nextAction: critical
      ? 'Run the REST Diagnostic check below to inspect upstream HTTP status and rate limits.'
      : 'Export periodic Strategy Lab JSON backups and CSV trade logs to preserve your research history.',
    confidence: 'HIGH',
    confidenceReason: 'Direct runtime telemetry from REST status and browser storage checks.',
  };
}

// ============================================================================
// 5. BACKUP & RECOVERY CENTRE CONCLUSION
// ============================================================================

export function buildBackupRecoveryConclusion(input: {
  totalRecords: number;
  lastBackupUtc: string | null;
  lastRestoreUtc: string | null;
  hasSafetyBackup: boolean;
  needsBackupWarning: boolean;
}): ModuleConclusion {
  const { totalRecords, lastBackupUtc, lastRestoreUtc, hasSafetyBackup, needsBackupWarning } = input;
  const neverBackedUp = !lastBackupUtc && totalRecords > 0;

  return {
    moduleId: 'backup-recovery',
    title: 'Workspace Protection & Recovery Conclusion',
    verdictTag: neverBackedUp
      ? 'BACKUP REQUIRED'
      : needsBackupWarning
        ? 'BACKUP RECOMMENDED'
        : 'PROTECTED LOCALLY',
    tone: neverBackedUp ? 'negative' : needsBackupWarning ? 'caution' : 'positive',
    summary: neverBackedUp
      ? `You have ${totalRecords} local workspace record(s) with zero exported backup snapshots recorded yet — export a JSON backup file now.`
      : needsBackupWarning
        ? `${totalRecords} local record(s) are active and your previous backup is outdated or unverified — download a fresh snapshot.`
        : `Your ${totalRecords} local workspace record(s) have a verified backup (${lastBackupUtc})${hasSafetyBackup ? ' plus a pre-restore safety snapshot' : ''}.`,
    detected: `Total records: ${totalRecords} · Last backup: ${lastBackupUtc ?? 'None recorded'} · Last restore: ${lastRestoreUtc ?? 'None'} · Safety backup ready: ${hasSafetyBackup ? 'Yes' : 'On next restore'}.`,
    meaning:
      'Browser localStorage data (strategies, paper trades, alerts, risk preferences, and manual S&R levels) is not pushed to GitHub — external JSON backups are your sole durable copy across browser clears or new devices.',
    keyPositive:
      'Backups exclude API keys and secrets automatically, validate SHA/integrity checksums on import, and capture a safety snapshot before restoring.',
    keyRisk:
      'Clearing site data or switching browsers without a downloaded .json backup file will permanently erase local strategies and trade history.',
    nextAction: neverBackedUp || needsBackupWarning
      ? 'Click Create Full Backup and Download Backup (.json) to save an off-browser copy right now.'
      : 'Keep your downloaded JSON backup outside the browser and test selective/full restore before major workspace edits.',
    confidence: 'HIGH',
    confidenceReason: 'Direct inventory across all registered localStorage persistence modules.',
  };
}

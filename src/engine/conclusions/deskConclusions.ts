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
      contradiction: `${issues || 'Missing contract specification or invalid directional geometry.'} Note: SAPPLER Risk Desk is simulation/advisory only and never protects external MT5 orders.`,
      nextAction: 'WAIT — correct Entry, Stop Loss, and Take Profit or verify broker contract specifications before sizing.',
      finalDecision: 'WAIT',
      confidence: 'HIGH',
      confidenceReason: 'Deterministic geometry and broker specification validation.',
    };
  }

  const exceedsDailyDrawdown = Boolean(verifiedCalc.exceedsMaxDailyDrawdown);
  const exceedsCombinedCap = Boolean(verifiedCalc.exceedsCombinedExposureCap);
  const minLotOverRisk = Boolean(verifiedCalc.minLotExceedsRisk);
  const abovePolicy = riskSettings.riskPercent > maxSingleTradePolicyPct;
  const aboveRec = riskSettings.riskPercent > recommendedRiskPct;
  const poorRr = verifiedCalc.rr1 < 1.5;
  const unverifiedSpecs = !verifiedCalc.isBrokerVerified;
  const isUnverifiedSeedBalance =
    !riskSettings.riskProfileVerifiedByUser && Math.abs(riskSettings.accountBalance - 50000) < 0.01;

  const compliant =
    !exceedsDailyDrawdown &&
    !exceedsCombinedCap &&
    !minLotOverRisk &&
    !abovePolicy &&
    !poorRr &&
    !unverifiedSpecs &&
    !isUnverifiedSeedBalance;
  const verdictTag = exceedsDailyDrawdown
    ? 'EXCEEDS DAILY CAP'
    : exceedsCombinedCap
      ? 'COMBINED EXPOSURE CAP'
      : minLotOverRisk
        ? 'MIN LOT OVER-RISK'
        : abovePolicy
          ? 'EXCEEDS RISK CAP'
          : poorRr
            ? 'POOR REWARD-TO-RISK'
            : unverifiedSpecs
              ? 'VERIFY BROKER SPECS'
              : isUnverifiedSeedBalance
                ? 'CONFIRM REAL BALANCE'
                : aboveRec
                  ? 'ELEVATED RISK'
                  : 'MEETS RISK RULES';

  const tone: ConclusionTone =
    exceedsDailyDrawdown || exceedsCombinedCap || minLotOverRisk || abovePolicy
      ? 'negative'
      : poorRr || unverifiedSpecs || isUnverifiedSeedBalance || aboveRec
        ? 'caution'
        : 'positive';

  const riskDecision: 'BUY' | 'SELL' | 'WAIT' = compliant ? direction : 'WAIT';

  const contradictionText = [
    unverifiedSpecs
      ? 'Broker contract specs (contract size / tick value / step) are unverified defaults.'
      : null,
    isUnverifiedSeedBalance
      ? `Account balance still uses the seeded $${riskSettings.accountBalance.toLocaleString()} default (explain why e.g. $50k @ $15 SL = 0.33 lots differs from small live MT5 accounts).`
      : null,
    verifiedCalc.existingOpenPositionsCount > 0
      ? `Combined portfolio risk (${verifiedCalc.combinedRiskPercent.toFixed(2)}% across ${verifiedCalc.existingOpenPositionsCount + 1} positions / ${verifiedCalc.combinedTotalLots.toFixed(2)} lots) compounds slippage exposure.`
      : null,
    poorRr ? `TP1 R:R (${verifiedCalc.rr1.toFixed(2)}R) is below 1.50R target.` : null,
    'Dashboard stop-loss is paper/advisory ONLY and does NOT protect external MT5 positions.',
  ]
    .filter(Boolean)
    .join(' ');

  return {
    moduleId: 'risk-desk',
    title: 'Proposed Trade Risk Conclusion',
    verdictTag,
    tone,
    summary: compliant
      ? `This ${symbol} ${direction} plan meets your configured risk rules: ${verifiedCalc.roundedLotSize.toFixed(2)} lots risks ${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)} (${verifiedCalc.actualRiskPercent.toFixed(2)}%) on ${fmtUsd(verifiedCalc.effectiveAccountCapital)} capital for ${fmtUsd(verifiedCalc.rewardTp1Usd)} reward (${verifiedCalc.rr1.toFixed(2)}R).`
      : exceedsDailyDrawdown
        ? `Actual trade risk (${verifiedCalc.actualRiskPercent.toFixed(2)}%, ${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}) exceeds your ${riskSettings.maxDailyDrawdownPercent.toFixed(1)}% daily drawdown cap — reduce size or widen balance before executing.`
        : exceedsCombinedCap
          ? `Combined risk across existing open positions (${verifiedCalc.existingOpenTotalLots.toFixed(2)} lots) plus ${verifiedCalc.roundedLotSize.toFixed(2)} lots reaches ${verifiedCalc.combinedRiskPercent.toFixed(2)}% (${fmtUsd(verifiedCalc.combinedRiskUsd)}), exceeding your ${riskSettings.maxDailyDrawdownPercent.toFixed(1)}% cap.`
          : minLotOverRisk
            ? `Minimum lot floor (${verifiedCalc.roundedLotSize.toFixed(2)} lots) forces ${verifiedCalc.actualRiskPercent.toFixed(2)}% actual risk (${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}), exceeding your ${riskSettings.riskPercent.toFixed(2)}% limit.`
            : abovePolicy
              ? `Risk per trade (${riskSettings.riskPercent.toFixed(2)}%) exceeds the ${maxSingleTradePolicyPct.toFixed(1)}% single-trade safety cap — reduce risk before executing.`
              : poorRr
                ? `Reward-to-risk from entry ${fmtPrice(entryPrice, dp)} is only ${verifiedCalc.rr1.toFixed(2)}R, below the 1.50R minimum needed for resilient expectancy.`
                : isUnverifiedSeedBalance
                  ? `Lot size (${verifiedCalc.roundedLotSize.toFixed(2)} lots) is computed against the unconfirmed $50,000 default balance — confirm your live MT5 equity before sizing.`
                  : unverifiedSpecs
                    ? `Position sizing (${verifiedCalc.roundedLotSize.toFixed(2)} lots, risking ${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}) uses unverified default broker contract specs — NOT safe until confirmed.`
                    : `Trade size (${verifiedCalc.roundedLotSize.toFixed(2)} lots) is calculable with ${verifiedCalc.rr1.toFixed(2)}R, though ${riskSettings.riskPercent.toFixed(2)}% risk is above 1.0%.`,
    detected: `${direction} ${symbol} @ ${fmtPrice(entryPrice, dp)} · SL ${fmtPrice(stopLoss, dp)} (${verifiedCalc.slPips.toFixed(1)} pts) · TP ${fmtPrice(takeProfit, dp)} · Lot ${verifiedCalc.roundedLotSize.toFixed(2)} · Single risk ${verifiedCalc.actualRiskPercent.toFixed(2)}% (${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)})${verifiedCalc.existingOpenPositionsCount > 0 ? ` · Combined ${verifiedCalc.combinedTotalLots.toFixed(2)}L / ${verifiedCalc.combinedRiskPercent.toFixed(2)}%` : ''}.`,
    meaning:
      verifiedCalc.rr1 >= 2
        ? `With a ${verifiedCalc.rr1.toFixed(2)}R payoff ratio from entry ${fmtPrice(entryPrice, dp)}, break-even win rate is ${verifiedCalc.breakEvenWinRatePct.toFixed(1)}%.`
        : `A ${verifiedCalc.rr1.toFixed(2)}R payoff requires winning >= ${verifiedCalc.breakEvenWinRatePct.toFixed(1)}% of trades to break even.`,
    keyPositive:
      verifiedCalc.rr1 >= 1.5
        ? `Stop loss is clearly defined and reward (${fmtUsd(verifiedCalc.rewardTp1Usd)}) outweighs planned risk (${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}).`
        : `Exact dollar loss at stop-out (${fmtUsd(verifiedCalc.actualRiskAtRoundedLot)}) is transparently computed before entry.`,
    keyRisk:
      verifiedCalc.riskLimitWarning ??
      contradictionText,
    contradiction: contradictionText,
    nextAction: exceedsDailyDrawdown || exceedsCombinedCap
      ? 'WAIT — reduce position count/lots or adjust risk %, and verify SLs directly inside MT5.'
      : minLotOverRisk
        ? 'WAIT — do not force an oversized minimum lot above your risk cap.'
        : isUnverifiedSeedBalance
          ? 'Enter your actual broker account balance/equity and confirm broker specs before using this lot size.'
          : unverifiedSpecs
            ? 'Verify contract size, tick size/value, and lot step against your broker, then click Confirm Broker Specs.'
            : poorRr
              ? 'WAIT for a better entry or structure-anchored target with >= 1.50R.'
              : 'Ensure Dashboard setup confirmation is complete and manage live SL orders directly on your broker terminal.',
    finalDecision: riskDecision,
    confidence: unverifiedSpecs || isUnverifiedSeedBalance ? 'LOW' : 'HIGH',
    confidenceReason: unverifiedSpecs || isUnverifiedSeedBalance
      ? 'Formula is exact, but broker contract specs or real account equity have not been user-confirmed yet.'
      : 'User-verified broker specifications, account capital, and valid trade geometry.',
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
        'Live economic calendar and news wire items are unavailable, so event risk has NOT been verified.',
      detected: newsError ?? '0 verified headlines or structured calendar releases currently loaded.',
      meaning: 'Unexpected US inflation, payroll, or Federal Reserve releases can move gold $20–$50 in seconds.',
      keyPositive: 'The system explicitly flags missing calendar/news data instead of fabricating events.',
      keyRisk: 'Entering XAU/USD without checking a live economic calendar risks severe release slippage.',
      contradiction: 'Structured economic calendar data AND live macro RSS wires are currently absent — event risk is completely unverified.',
      nextAction: 'Click Refresh Wire and manually verify scheduled US economic releases before executing trades.',
      finalDecision: 'WAIT',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: `News wire status is ${loadState}.`,
      dataStatusNote: 'Macro calendar & news feed unavailable — event risk unverified.',
    };
  }

  const calendarItems = news.filter((n) => n.isCalendarEvent);
  const rssItems = news.filter((n) => !n.isCalendarEvent);
  const hasStructuredCalendar = calendarItems.length > 0;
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
    ? hasStructuredCalendar
      ? 'HIGH EVENT RISK'
      : 'HIGH RSS RISK · NO CALENDAR'
    : elevatedRisk
      ? hasStructuredCalendar
        ? 'ELEVATED NEWS WATCH'
        : 'ELEVATED RSS · CALENDAR UNVERIFIED'
      : hasStructuredCalendar
        ? 'CALENDAR VERIFIED · CALM'
        : 'RSS ONLY · CALENDAR UNVERIFIED';

  const tone: ConclusionTone =
    highRisk ? 'negative' : elevatedRisk || !hasStructuredCalendar ? 'caution' : 'positive';
  const headlineLead = (goldOrUsdHigh[0] ?? highImpact[0] ?? news[0])?.title ?? '';

  return {
    moduleId: 'news-wire',
    title: 'Gold Macro & Economic Events Conclusion',
    verdictTag,
    tone,
    summary: !hasStructuredCalendar
      ? `Only ${rssItems.length} RSS headline(s) are loaded with zero structured economic calendar events (${goldOrUsdHigh.length} high-impact USD/gold wire item(s)). Scheduled FOMC/CPI/NFP event risk has NOT been fully verified.`
      : highRisk
        ? `Trading conditions carry high verified event risk: ${calendarHigh.length} high-impact calendar release(s) and ${goldOrUsdHigh.length} gold/USD macro wire item(s) active.`
        : elevatedRisk
          ? `${highImpact.length} high-impact item(s) active alongside ${calendarItems.length} calendar release(s) — watch for USD/yield volatility.`
          : `Structured calendar (${calendarItems.length} event(s)) and ${rssItems.length} RSS headline(s) show no imminent high-impact shock.`,
    detected: `Scheduled calendar events: ${calendarItems.length} (${calendarHigh.length} high-impact) · RSS wire items: ${rssItems.length} (${bullCount} bullish vs ${bearCount} bearish). Lead: "${headlineLead}".`,
    meaning: !hasStructuredCalendar
      ? 'RSS news feeds do not contain full upcoming economic release schedules or consensus forecasts; relying solely on headlines can miss an upcoming FOMC/CPI/NFP drop.'
      : highRisk
        ? 'Major US economic releases and central bank news regularly cause sharp gold whipsaws and widened spreads.'
        : 'Structured calendar + RSS wires show no scheduled shock blocking technical levels.',
    keyPositive: hasStructuredCalendar
      ? 'Scheduled economic releases and RSS commentary are tracked separately with Zambia CAT timestamps.'
      : 'RSS headlines are strictly filtered for USD/XAU drivers and never disguised as scheduled calendar slots.',
    keyRisk: !hasStructuredCalendar
      ? 'Structured economic calendar data is unavailable — an unshown upcoming US data release could strike without warning.'
      : highRisk
        ? 'Entering immediately before or during high-impact USD releases risks whipsaw stop-outs.'
        : 'Unscheduled geopolitical or central-bank comments can still trigger sudden spikes.',
    contradiction: !hasStructuredCalendar
      ? 'Structured economic calendar feed is MISSING (RSS headlines only) — upcoming release times, forecasts, and high-impact flags are unverified.'
      : `${bullCount} bullish vs ${bearCount} bearish headlines create conflicting macro tone; do not treat headlines as trade triggers.`,
    nextAction: !hasStructuredCalendar
      ? 'Verify upcoming US economic calendar releases (Zambia CAT) externally before committing new XAU/USD risk.'
      : highRisk
        ? 'WAIT — avoid opening new positions right into scheduled high-impact releases; re-evaluate 15–30m after publication.'
        : 'Cross-check technical confirmation alongside scheduled Zambia CAT release windows.',
    finalDecision: 'WAIT',
    confidence: !hasStructuredCalendar ? 'LOW' : loadState === 'READY' || loadState === 'LOADED' ? 'HIGH' : 'MODERATE',
    confidenceReason: !hasStructuredCalendar
      ? `Evaluated ${rssItems.length} RSS headline(s) ONLY — 0 structured calendar events loaded (event risk unverified).`
      : `Evaluated ${calendarItems.length} calendar release(s) and ${rssItems.length} RSS headline(s).`,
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
    contradiction: desktopBlocked
      ? 'Desktop notification permission is blocked while in-app banners stay active.'
      : servicePaused
        ? 'Live feed is active but zone surveillance triggers are paused by user setting.'
        : zoneProblem
          ? zoneDiagnostics.diagnosticMessage
          : 'Surveillance detects zone arrivals only; it does not evaluate closed-candle execution filters or broker risk.',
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
    finalDecision: 'WAIT',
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
      contradiction: 'No historical alert triggers exist yet to confirm reaction frequency at current levels.',
      keyRisk: 'Without armed price alerts, important level tests can pass unnoticed.',
      nextAction: 'Arm alerts on the nearest XAU/USD support and resistance levels from the Dashboard.',
      finalDecision: 'WAIT',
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
    contradiction: onlySimulated
      ? `${simulatedCount} simulated test alert(s) exist, but 0 genuine live level touches have fired yet.`
      : repeated.length > 0
        ? `Recurring triggers at ${repeated[0][0]} can represent either holding absorption or impending breakout failure.`
        : 'Past alert timestamps show historical touches rather than forward trade confirmation.',
    keyRisk:
      repeated.length > 0
        ? 'Repeated triggers at the same level can create alert fatigue or tempt premature entries before a breakout resolves.'
        : 'Triggered alerts do not re-arm automatically unless you click Re-Arm Level.',
    nextAction:
      repeated.length > 0
        ? 'Open the Accuracy & Validation tab to see whether these recurring triggers led to clean reactions or false breaks.'
        : 'Inspect the latest live trigger’s post-trigger movement and re-arm any key level still in play.',
    finalDecision: 'WAIT',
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
      contradiction:
        summary.pendingRecords > 0
          ? `${summary.pendingRecords} live alert(s) have not yet reached their ${summary.windowHours}h closed-bar evaluation window.`
          : 'No completed live alert outcomes exist to validate hit rate yet.',
      keyRisk: 'Judging alert quality without evaluated outcomes leads to unverified tweaks.',
      nextAction: 'Keep real alerts armed and return once at least 10–30 live alerts complete their evaluation window.',
      finalDecision: 'WAIT',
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
    contradiction: smallSample
      ? `Sample size is small (${summary.evaluatedRecords} < 20 alerts), so accuracy percentages carry statistical noise.`
      : `${summary.falseAlertCount} false alert(s) still occurred despite historical filter rules.`,
    keyRisk: smallSample
      ? `Only ${summary.evaluatedRecords} live alert(s) have completed — percentages can shift sharply until sample size grows.`
      : `${summary.falseAlertCount} false alert(s) and ${summary.missedOpportunityCount} missed setup(s) occurred in this window.`,
    nextAction:
      summary.proposedImprovements.length > 0
        ? `Review the ${summary.proposedImprovements.length} proposed parameter improvement(s) listed below.`
        : 'Continue logging live alert outcomes across different market regimes.',
    finalDecision: 'WAIT',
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
    contradiction: critical
      ? 'REST market connection is currently degraded or unavailable.'
      : !storageActive
        ? 'Browser storage persistence is disabled or unavailable.'
        : 'REST polling updates on interval boundaries; compare live broker execution quotes separately.',
    keyRisk: !storageActive
      ? 'Browser storage is unavailable; refreshing the page will clear paper trades and alerts unless exported.'
      : critical
        ? 'Without a live REST response, prices will not update until connectivity is restored.'
        : 'Clearing browser site data removes local trades and strategy versions unless you export a JSON backup.',
    nextAction: critical
      ? 'Run the REST Diagnostic check below to inspect upstream HTTP status and rate limits.'
      : 'Export periodic Strategy Lab JSON backups and CSV trade logs to preserve your research history.',
    finalDecision: 'WAIT',
    confidence: healthy ? 'HIGH' : 'MODERATE',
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
    contradiction: neverBackedUp
      ? `${totalRecords} active local records exist with zero downloaded external backup copies.`
      : 'Browser storage metadata cannot guarantee an off-device copy still exists on your disk.',
    keyRisk:
      'Clearing site data or switching browsers without a downloaded .json backup file will permanently erase local strategies and trade history.',
    nextAction: neverBackedUp || needsBackupWarning
      ? 'Click Create Full Backup and Download Backup (.json) to save an off-browser copy right now.'
      : 'Keep your downloaded JSON backup outside the browser and test selective/full restore before major workspace edits.',
    finalDecision: 'WAIT',
    confidence: 'HIGH',
    confidenceReason: 'Direct inventory across all registered localStorage persistence modules.',
  };
}

import type { CandleStick } from '../../types/argon';
import type {
  EquityPoint,
  ExecutionCostProfile,
  MonthlyPerformanceRow,
  PerformanceMetrics,
  RejectedOpportunityRecord,
  ResultEnvironment,
  SegmentedPerformanceRow,
  StrategyMarketRegime,
  StrategyTradeRecord,
  TradingSessionBucket,
  WaitAuditClassification,
  WaitAuditItem,
  WaitEffectivenessReport,
} from './types';

const SESSION_LABELS: Record<TradingSessionBucket, string> = {
  ASIA: 'Asia (00:00–07:59 UTC)',
  LONDON: 'London (08:00–12:59 UTC)',
  NEW_YORK: 'New York (13:00–21:59 UTC)',
  OFF_HOURS: 'Off-Hours (22:00–23:59 UTC)',
};

const REGIME_LABELS: Record<StrategyMarketRegime, string> = {
  TRENDING_BULLISH: 'Trending Bullish',
  TRENDING_BEARISH: 'Trending Bearish',
  RANGING: 'Ranging / Compressed',
  TRANSITIONAL: 'Transitional / Shift',
};

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const idx = Number(m) - 1;
  if (!y || !Number.isFinite(idx) || idx < 0 || idx > 11) return monthKey;
  return `${MONTH_NAMES[idx]} ${y}`;
}

function buildSegmentedRow(
  key: string,
  label: string,
  trades: ReadonlyArray<StrategyTradeRecord>
): SegmentedPerformanceRow {
  const closed = trades.filter((t) => t.status === 'CLOSED' && t.netR !== null);
  const wins = closed.filter((t) => (t.netR ?? 0) > 0.001);
  const losses = closed.filter((t) => (t.netR ?? 0) < -0.001);
  const totalNetR = closed.reduce((acc, t) => acc + (t.netR ?? 0), 0);
  const grossWinR = wins.reduce((acc, t) => acc + (t.netR ?? 0), 0);
  const grossLossAbsR = losses.reduce((acc, t) => acc + Math.abs(t.netR ?? 0), 0);

  return {
    key,
    label,
    trades: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length > 0 ? round2((wins.length / closed.length) * 100) : null,
    totalNetR: round2(totalNetR),
    expectancyR: closed.length > 0 ? round3(totalNetR / closed.length) : null,
    profitFactor:
      closed.length === 0
        ? null
        : grossLossAbsR > 0
          ? round2(grossWinR / grossLossAbsR)
          : grossWinR > 0
            ? 99.99
            : 0,
  };
}

function buildMonthlyPerformance(
  closedTrades: ReadonlyArray<StrategyTradeRecord>
): MonthlyPerformanceRow[] {
  const byMonth = new Map<string, StrategyTradeRecord[]>();
  for (const trade of closedTrades) {
    const tsUtc = trade.exitTimestampUtc ?? trade.entryTimestampUtc;
    const monthKey = tsUtc.slice(0, 7);
    if (!monthKey || monthKey.length < 7) continue;
    const list = byMonth.get(monthKey) ?? [];
    list.push(trade);
    byMonth.set(monthKey, list);
  }

  return Array.from(byMonth.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([monthKey, list]) => {
      const wins = list.filter((t) => (t.netR ?? 0) > 0.001);
      const losses = list.filter((t) => (t.netR ?? 0) < -0.001);
      const totalNetR = list.reduce((acc, t) => acc + (t.netR ?? 0), 0);
      const totalNetPnlUsd = list.reduce((acc, t) => acc + (t.netPnlUsd ?? 0), 0);
      return {
        monthKey,
        label: formatMonthLabel(monthKey),
        trades: list.length,
        wins: wins.length,
        losses: losses.length,
        winRatePct: list.length > 0 ? round2((wins.length / list.length) * 100) : null,
        totalNetR: round2(totalNetR),
        totalNetPnlUsd: round2(totalNetPnlUsd),
        expectancyR: list.length > 0 ? round3(totalNetR / list.length) : null,
      };
    });
}

export function buildEquityCurve(
  trades: ReadonlyArray<StrategyTradeRecord>,
  startingEquity: number
): EquityPoint[] {
  const closed = trades
    .filter((t) => t.status === 'CLOSED' && t.netR !== null)
    .slice()
    .sort((a, b) => (a.exitTimestamp ?? a.entryTimestamp) - (b.exitTimestamp ?? b.entryTimestamp));

  const points: EquityPoint[] = [];
  let cumR = 0;
  let peakR = 0;
  let equity = startingEquity;
  let peakEquity = startingEquity;

  for (let i = 0; i < closed.length; i++) {
    const t = closed[i];
    cumR += t.netR ?? 0;
    equity += t.netPnlUsd ?? 0;
    if (cumR > peakR) peakR = cumR;
    if (equity > peakEquity) peakEquity = equity;
    const ddR = Math.max(0, peakR - cumR);
    const ddPct = peakEquity > 0 ? Math.max(0, ((peakEquity - equity) / peakEquity) * 100) : 0;

    points.push({
      index: i + 1,
      timestamp: t.exitTimestamp ?? t.entryTimestamp,
      timestampUtc: t.exitTimestampUtc ?? t.entryTimestampUtc,
      cumulativeR: round2(cumR),
      equityUsd: round2(equity),
      drawdownR: round2(ddR),
      drawdownPct: round2(ddPct),
      tradeId: t.id,
    });
  }
  return points;
}

export function computePerformanceMetrics(params: {
  trades: ReadonlyArray<StrategyTradeRecord>;
  environment: ResultEnvironment;
  costProfile: ExecutionCostProfile;
  windowDurationMs?: number | null;
  rejectedOpportunitiesCount?: number;
}): PerformanceMetrics {
  const closed = params.trades.filter((t) => t.status === 'CLOSED' && t.netR !== null);
  const openCount = params.trades.filter((t) => t.status === 'OPEN').length;

  const wins = closed.filter((t) => (t.netR ?? 0) > 0.001);
  const losses = closed.filter((t) => (t.netR ?? 0) < -0.001);
  const breakevens = closed.length - wins.length - losses.length;

  const totalNetR = closed.reduce((acc, t) => acc + (t.netR ?? 0), 0);
  const totalGrossR = closed.reduce((acc, t) => acc + (t.grossR ?? 0), 0);
  const totalCostR = closed.reduce((acc, t) => acc + t.costImpactR, 0);
  const totalNetPnlUsd = closed.reduce((acc, t) => acc + (t.netPnlUsd ?? 0), 0);

  const grossProfitR = wins.reduce((acc, t) => acc + (t.netR ?? 0), 0);
  const grossLossAbsR = losses.reduce((acc, t) => acc + Math.abs(t.netR ?? 0), 0);
  const grossProfitUsd = wins.reduce((acc, t) => acc + Math.max(0, t.netPnlUsd ?? 0), 0);
  const grossLossAbsUsd = losses.reduce((acc, t) => acc + Math.abs(Math.min(0, t.netPnlUsd ?? 0)), 0);

  const winRatePct = closed.length > 0 ? round2((wins.length / closed.length) * 100) : null;
  const avgWinR = wins.length > 0 ? round2(grossProfitR / wins.length) : null;
  const avgLossR = losses.length > 0 ? round2(-grossLossAbsR / losses.length) : null;
  const avgWinUsd = wins.length > 0 ? round2(grossProfitUsd / wins.length) : null;
  const avgLossUsd = losses.length > 0 ? round2(-grossLossAbsUsd / losses.length) : null;
  const avgAchievedRR =
    avgWinR !== null && avgLossR !== null && Math.abs(avgLossR) > 0.001
      ? round2(avgWinR / Math.abs(avgLossR))
      : avgWinR !== null && losses.length === 0
        ? avgWinR
        : null;
  const avgPlannedRR =
    closed.length > 0
      ? round2(closed.reduce((acc, t) => acc + t.plannedRR, 0) / closed.length)
      : null;

  const expectancyR = closed.length > 0 ? round3(totalNetR / closed.length) : null;
  const profitFactor =
    closed.length === 0
      ? null
      : grossLossAbsR > 0
        ? round2(grossProfitR / grossLossAbsR)
        : grossProfitR > 0
          ? 99.99
          : 0;

  // Drawdown & streaks
  const curve = buildEquityCurve(closed, params.costProfile.accountEquity);
  let maxDrawdownR = 0;
  let maxDrawdownPct = 0;
  for (const pt of curve) {
    if (pt.drawdownR > maxDrawdownR) maxDrawdownR = pt.drawdownR;
    if (pt.drawdownPct > maxDrawdownPct) maxDrawdownPct = pt.drawdownPct;
  }

  let curWinStreak = 0;
  let maxConsecutiveWins = 0;
  let curLossStreak = 0;
  let maxConsecutiveLosses = 0;
  for (const t of closed) {
    const r = t.netR ?? 0;
    if (r > 0.001) {
      curWinStreak += 1;
      curLossStreak = 0;
      if (curWinStreak > maxConsecutiveWins) maxConsecutiveWins = curWinStreak;
    } else if (r < -0.001) {
      curLossStreak += 1;
      curWinStreak = 0;
      if (curLossStreak > maxConsecutiveLosses) maxConsecutiveLosses = curLossStreak;
    } else {
      curWinStreak = 0;
      curLossStreak = 0;
    }
  }

  // Trade frequency
  let spanMs = params.windowDurationMs ?? 0;
  if ((!spanMs || spanMs <= 0) && closed.length >= 2) {
    const sortedTs = closed.map((t) => t.entryTimestamp).sort((a, b) => a - b);
    spanMs = sortedTs[sortedTs.length - 1] - sortedTs[0];
  }
  const weeks = spanMs > 0 ? spanMs / (7 * 24 * 60 * 60 * 1000) : 0;
  const tradesPerWeek = weeks >= 0.15 && closed.length > 0 ? round2(closed.length / weeks) : null;
  const tradesPerMonth = tradesPerWeek !== null ? round2(tradesPerWeek * 4.33) : null;
  const avgHoldingBars =
    closed.length > 0
      ? round2(closed.reduce((acc, t) => acc + t.holdingBars, 0) / closed.length)
      : null;
  const intrabarAmbiguousCount = closed.filter((t) => t.intrabarAmbiguity).length;

  const sessions: TradingSessionBucket[] = ['ASIA', 'LONDON', 'NEW_YORK', 'OFF_HOURS'];
  const bySession = sessions.map((s) =>
    buildSegmentedRow(
      s,
      SESSION_LABELS[s],
      closed.filter((t) => t.session === s)
    )
  );

  const regimes: StrategyMarketRegime[] = [
    'TRENDING_BULLISH',
    'TRENDING_BEARISH',
    'RANGING',
    'TRANSITIONAL',
  ];
  const byRegime = regimes.map((r) =>
    buildSegmentedRow(
      r,
      REGIME_LABELS[r],
      closed.filter((t) => t.marketRegime === r)
    )
  );

  const byDirection: SegmentedPerformanceRow[] = [
    buildSegmentedRow(
      'BUY',
      'BUY (Long)',
      closed.filter((t) => t.direction === 'BUY')
    ),
    buildSegmentedRow(
      'SELL',
      'SELL (Short)',
      closed.filter((t) => t.direction === 'SELL')
    ),
  ];

  const byMonth = buildMonthlyPerformance(closed);
  const netReturnPct =
    params.costProfile.accountEquity > 0
      ? round2((totalNetPnlUsd / params.costProfile.accountEquity) * 100)
      : 0;

  let sampleSizeWarning: string | null = null;
  if (closed.length === 0) {
    sampleSizeWarning =
      'No closed trades recorded in this window. Metrics cannot be evaluated until qualifying setups occur.';
  } else if (closed.length < 30) {
    sampleSizeWarning = `Small sample size (${closed.length} closed trades — below 30-trade minimum research threshold). Aim for 50–100+ trades across varied regimes before drawing strategy conclusions.`;
  } else if (closed.length < 50) {
    sampleSizeWarning = `Minimum 30-trade research threshold met (${closed.length} closed trades), but 30 trades alone does not guarantee reliability — validate across 50–100+ trades and OOS splits.`;
  }

  return {
    environment: params.environment,
    totalClosedTrades: closed.length,
    openTradesCount: openCount,
    wins: wins.length,
    losses: losses.length,
    breakevens,
    winRatePct,
    avgWinR,
    avgLossR,
    avgWinUsd,
    avgLossUsd,
    grossProfitR: round2(grossProfitR),
    grossLossR: round2(grossLossAbsR),
    grossProfitUsd: round2(grossProfitUsd),
    grossLossUsd: round2(grossLossAbsUsd),
    avgAchievedRR,
    avgPlannedRR,
    expectancyR,
    profitFactor,
    maxDrawdownR: round2(maxDrawdownR),
    maxDrawdownPct: round2(maxDrawdownPct),
    totalGrossR: round2(totalGrossR),
    totalCostR: round2(totalCostR),
    totalNetR: round2(totalNetR),
    totalNetPnlUsd: round2(totalNetPnlUsd),
    netReturnPct,
    maxConsecutiveWins,
    maxConsecutiveLosses,
    tradesPerWeek,
    tradesPerMonth,
    avgHoldingBars,
    intrabarAmbiguousCount,
    rejectedOpportunitiesCount: params.rejectedOpportunitiesCount ?? 0,
    bySession,
    byRegime,
    byDirection,
    byMonth,
    sampleSizeWarning,
  };
}

/**
 * WAIT Effectiveness Audit
 * Evaluates deduplicated WAIT / rejected opportunities across a forward horizon of `horizonBars`
 * subsequent candles to separate disciplined risk avoidance from overly restrictive filtering.
 */
export function evaluateWaitEffectiveness(params: {
  rejectedOpportunities: ReadonlyArray<RejectedOpportunityRecord>;
  primaryCandles: ReadonlyArray<CandleStick>;
  horizonBars?: number;
}): WaitEffectivenessReport {
  const horizonBars = Math.max(4, params.horizonBars ?? 16);
  const candles = params.primaryCandles;
  const items: WaitAuditItem[] = [];

  // Deduplicate adjacent WAIT records within 3 bars so audit isn't inflated by repeated bars
  const sampled: RejectedOpportunityRecord[] = [];
  let lastAcceptedBar = -999;
  for (const opp of params.rejectedOpportunities) {
    if (opp.barIndex - lastAcceptedBar < 3) continue;
    if (opp.barIndex + 3 >= candles.length) continue;
    sampled.push(opp);
    lastAcceptedBar = opp.barIndex;
  }

  for (const opp of sampled) {
    const startIdx = opp.barIndex + 1;
    const endIdx = Math.min(candles.length - 1, opp.barIndex + horizonBars);
    const futureSlice = candles.slice(startIdx, endIdx + 1);
    if (futureSlice.length === 0) continue;

    const entryRef = opp.plannedEntry ?? opp.price;
    const dir = opp.candidateDirection;

    const localBarRange = Math.max(
      1.0,
      candles
        .slice(Math.max(0, opp.barIndex - 10), opp.barIndex + 1)
        .reduce((a, c) => a + (c.high - c.low), 0) / 10
    );
    const riskDist =
      opp.plannedStopLoss !== null
        ? Math.max(0.5, Math.abs(entryRef - opp.plannedStopLoss))
        : localBarRange * 1.5;
    const slPrice =
      opp.plannedStopLoss ??
      (dir === 'SELL' ? entryRef + riskDist : entryRef - riskDist);
    const tpPrice =
      opp.plannedTakeProfit ??
      (dir === 'SELL' ? entryRef - riskDist * 2.0 : entryRef + riskDist * 2.0);

    let classification: WaitAuditClassification = 'NEVER_CONFIRMED';
    let maxFavR: number | null = null;
    let maxAdvR: number | null = null;
    let explanation = '';

    if (!dir) {
      const highMax = Math.max(...futureSlice.map((c) => c.high));
      const lowMin = Math.min(...futureSlice.map((c) => c.low));
      const totalExcursionR = Math.max(highMax - entryRef, entryRef - lowMin) / riskDist;
      maxFavR = round2(totalExcursionR);
      maxAdvR = round2(-Math.min(highMax - entryRef, entryRef - lowMin) / riskDist);

      if (totalExcursionR < 1.2) {
        classification = 'NEVER_CONFIRMED';
        explanation = `No directional bias was present and price stayed contained within ${totalExcursionR.toFixed(2)}R over the next ${futureSlice.length} bars.`;
      } else {
        classification = 'CORRECTLY_AVOIDED';
        explanation = `Market lacked HTF directional consensus; staying flat avoided unconfirmed two-way volatility (${totalExcursionR.toFixed(2)}R swing).`;
      }
    } else {
      let mfe = 0;
      let mae = 0;
      let slHitAt: number | null = null;
      let tpHitAt: number | null = null;

      for (let k = 0; k < futureSlice.length; k++) {
        const b = futureSlice[k];
        if (dir === 'BUY') {
          const fav = (b.high - entryRef) / riskDist;
          const adv = (entryRef - b.low) / riskDist;
          if (fav > mfe) mfe = fav;
          if (adv > mae) mae = adv;
          const hitSl = b.low <= slPrice;
          const hitTp = b.high >= tpPrice;
          if (hitSl && slHitAt === null) slHitAt = k;
          if (hitTp && tpHitAt === null) tpHitAt = k;
        } else {
          const fav = (entryRef - b.low) / riskDist;
          const adv = (b.high - entryRef) / riskDist;
          if (fav > mfe) mfe = fav;
          if (adv > mae) mae = adv;
          const hitSl = b.high >= slPrice;
          const hitTp = b.low <= tpPrice;
          if (hitSl && slHitAt === null) slHitAt = k;
          if (hitTp && tpHitAt === null) tpHitAt = k;
        }
        if (slHitAt !== null || tpHitAt !== null) break;
      }

      maxFavR = round2(mfe);
      maxAdvR = round2(-mae);

      if (slHitAt !== null && (tpHitAt === null || slHitAt <= tpHitAt)) {
        if (mfe < 0.35 && slHitAt <= 3) {
          classification = 'INVALIDATED_SETUP';
          explanation = `${dir} candidate broke structural invalidation (${slPrice.toFixed(2)}) within ${slHitAt + 1} bar(s) without confirmation.`;
        } else {
          classification = 'CORRECTLY_AVOIDED';
          explanation = `WAIT filter avoided a losing ${dir} trade: price hit SL ${slPrice.toFixed(2)} in ${slHitAt + 1} bar(s) (MFE +${mfe.toFixed(2)}R).`;
        }
      } else if (tpHitAt !== null) {
        classification = 'MISSED_VALID_OPPORTUNITY';
        explanation = `${dir} candidate reached planned target ${tpPrice.toFixed(2)} in ${tpHitAt + 1} bar(s) without invalidating SL ${slPrice.toFixed(2)}. Blocked by: ${opp.primaryRejectionCode}.`;
      } else if (mae >= 0.85 && mfe < 0.6) {
        classification = 'INVALIDATED_SETUP';
        explanation = `${dir} thesis deteriorated (-${mae.toFixed(2)}R adverse drift vs +${mfe.toFixed(2)}R favorable) before confirming.`;
      } else {
        classification = 'NEVER_CONFIRMED';
        explanation = `Price neither reached target ${tpPrice.toFixed(2)} (+${mfe.toFixed(2)}R MFE) nor hit SL ${slPrice.toFixed(2)} (-${mae.toFixed(2)}R MAE) within ${futureSlice.length} bars.`;
      }
    }

    items.push({
      id: `wait_audit_${opp.id}`,
      rejectedOpportunityId: opp.id,
      timestamp: opp.timestamp,
      timestampUtc: opp.timestampUtc,
      price: opp.price,
      candidateDirection: opp.candidateDirection,
      primaryRejectionCode: opp.primaryRejectionCode,
      rejectionSummary: opp.rejectionReasons[0] ?? opp.primaryRejectionCode,
      classification,
      horizonBarsEvaluated: futureSlice.length,
      maxFavorableMoveR: maxFavR,
      maxAdverseMoveR: maxAdvR,
      explanation,
      session: opp.session,
      marketRegime: opp.marketRegime,
    });
  }

  const total = items.length;
  const correctlyAvoidedCount = items.filter((i) => i.classification === 'CORRECTLY_AVOIDED').length;
  const missedValidCount = items.filter((i) => i.classification === 'MISSED_VALID_OPPORTUNITY').length;
  const neverConfirmedCount = items.filter((i) => i.classification === 'NEVER_CONFIRMED').length;
  const invalidatedSetupCount = items.filter((i) => i.classification === 'INVALIDATED_SETUP').length;

  const pct = (c: number) => (total > 0 ? round2((c / total) * 100) : null);

  let filterQualityNote = 'No WAIT checkpoints had sufficient forward bars for post-hoc evaluation.';
  if (total > 0) {
    const protectiveRate = ((correctlyAvoidedCount + invalidatedSetupCount) / total) * 100;
    const missRate = (missedValidCount / total) * 100;
    if (missRate > 35) {
      filterQualityNote = `Missed valid opportunities (${missRate.toFixed(1)}%) are elevated — run the Rule Effectiveness Report to see which blocking rule is overly restrictive.`;
    } else if (protectiveRate >= 45) {
      filterQualityNote = `WAIT filtering protected capital on ${protectiveRate.toFixed(1)}% of audited checkpoints (avoided losses + invalidated setups) while missing ${missRate.toFixed(1)}%.`;
    } else {
      filterQualityNote = `Most WAIT decisions (${pct(neverConfirmedCount)}%) occurred during range-bound / unconfirmed conditions; ${missRate.toFixed(1)}% progressed to target.`;
    }
  }

  return {
    horizonBars,
    totalWaitEvaluated: total,
    correctlyAvoidedCount,
    missedValidCount,
    neverConfirmedCount,
    invalidatedSetupCount,
    correctlyAvoidedPct: pct(correctlyAvoidedCount),
    missedValidPct: pct(missedValidCount),
    neverConfirmedPct: pct(neverConfirmedCount),
    invalidatedSetupPct: pct(invalidatedSetupCount),
    filterQualityNote,
    items,
  };
}

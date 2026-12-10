import type { CandleStick, TimeframeCode, XauTechnicalAnalysisReport } from '../../types/argon';
import type {
  AccuracyCentreSummary,
  AlertOutcomeEvaluation,
  AlertOutcomeTag,
  ImmutableAlertSnapshotRecord,
  ProposedParameterImprovement,
} from './types';

export interface CreateImmutableAlertSnapshotInput {
  readonly alertId: string;
  readonly symbol: string;
  readonly alertType: string;
  readonly direction: 'BUY' | 'SELL' | 'NEUTRAL';
  readonly triggeringPrice: number;
  readonly zoneMin: number;
  readonly zoneMax: number;
  readonly entryCondition: string;
  readonly stopLoss?: number | null;
  readonly tp1?: number | null;
  readonly tp2?: number | null;
  readonly invalidationLevel?: number | null;
  readonly report: XauTechnicalAnalysisReport | null;
  readonly triggeredAt?: number;
  readonly isSimulated?: boolean;
}

/**
 * Captures a strictly immutable trigger-time snapshot of the alert and
 * active analytical context (Modules 1–6). Original records are never
 * modified by subsequent price action.
 */
export function createImmutableAlertSnapshot(
  input: CreateImmutableAlertSnapshotInput
): ImmutableAlertSnapshotRecord {
  const ts = input.triggeredAt ?? Date.now();
  const intel = input.report?.intelligence;
  const timeframe: TimeframeCode =
    intel?.tradeSetup?.timeframe ??
    intel?.marketStructure?.timeframe ??
    input.report?.primaryTimeframe ??
    'H4';

  const setup =
    input.direction === 'SELL'
      ? intel?.tradeSetup?.bearishScenario
      : input.direction === 'BUY'
        ? intel?.tradeSetup?.bullishScenario
        : undefined;

  return Object.freeze({
    id: `snap_${input.alertId}_${ts}`,
    alertId: input.alertId,
    symbol: input.symbol,
    timeframe,
    alertType: input.alertType,
    direction: input.direction,
    triggeringPrice: input.triggeringPrice,
    zoneMin: Math.min(input.zoneMin, input.zoneMax),
    zoneMax: Math.max(input.zoneMin, input.zoneMax),
    marketStructureSummary:
      intel?.marketStructure?.summaryLabel ??
      input.report?.multiCandleStructureLabel ??
      'Unavailable at trigger time',
    liquiditySummary: intel?.liquidity
      ? `${intel.liquidity.pools.length} pools · ${intel.liquidity.sweepEvents.length} sweep(s)`
      : 'Unavailable at trigger time',
    amdClassification: intel?.amd?.classification ?? 'UNAVAILABLE',
    mtfCoverageStatus: intel?.multiTimeframe?.coverageStatus ?? 'UNAVAILABLE',
    recommendationAtTrigger:
      intel?.tradeSetup?.decisionLabel ??
      input.report?.finalOutlook?.primaryDecision ??
      'UNAVAILABLE',
    entryCondition: input.entryCondition,
    stopLoss: input.stopLoss ?? setup?.stopLoss ?? null,
    tp1: input.tp1 ?? setup?.tp1 ?? null,
    tp2: input.tp2 ?? setup?.tp2 ?? null,
    invalidationLevel: input.invalidationLevel ?? setup?.invalidationLevel ?? null,
    provider: input.report?.primarySourceProvider ?? 'UNKNOWN',
    triggeredAt: ts,
    analysisTimestampUtc:
      intel?.generatedAtUtc ?? new Date(ts).toISOString(),
    isSimulated: input.isSimulated === true,
  });
}

/**
 * Evaluates post-alert price behaviour over the configured window
 * (default: 24 hours or 6 H4 bars) without mutating the immutable snapshot.
 */
export function evaluateAlertSnapshotOutcome(params: {
  readonly snapshot: ImmutableAlertSnapshotRecord;
  readonly candles: ReadonlyArray<CandleStick>;
  readonly currentPrice: number | null;
  readonly windowHours: number;
  readonly windowBars: number;
}): AlertOutcomeEvaluation {
  const { snapshot, candles, currentPrice, windowHours, windowBars } = params;
  const windowEndMs = snapshot.triggeredAt + Math.max(1, windowHours) * 3_600_000;

  const safeCandles = Array.isArray(candles) ? candles : [];
  const subsequentBars = safeCandles
    .filter((c) => c && typeof c.timestamp === 'number' && c.timestamp > snapshot.triggeredAt && c.timestamp <= windowEndMs)
    .slice(0, Math.max(1, windowBars));

  const isBuy = snapshot.direction === 'BUY';
  const isSell = snapshot.direction === 'SELL';
  const isWaitRec = /WAIT|NO TRADE/i.test(snapshot.recommendationAtTrigger);

  if (subsequentBars.length === 0) {
    // Use live currentPrice delta if trigger happened within the active candle
    if (currentPrice !== null && Number.isFinite(currentPrice) && currentPrice > 0) {
      const fav = isBuy
        ? Math.max(0, currentPrice - snapshot.triggeringPrice)
        : isSell
          ? Math.max(0, snapshot.triggeringPrice - currentPrice)
          : Math.abs(currentPrice - snapshot.triggeringPrice);
      const adv = isBuy
        ? Math.max(0, snapshot.triggeringPrice - currentPrice)
        : isSell
          ? Math.max(0, currentPrice - snapshot.triggeringPrice)
          : 0;
      const riskDist =
        snapshot.stopLoss !== null
          ? Math.max(0.01, Math.abs(snapshot.triggeringPrice - snapshot.stopLoss))
          : null;
      const invalidated =
        snapshot.invalidationLevel !== null
          ? isBuy
            ? currentPrice < snapshot.invalidationLevel
            : isSell
              ? currentPrice > snapshot.invalidationLevel
              : false
          : false;

      return Object.freeze({
        snapshotId: snapshot.id,
        evaluatedAtUtc: new Date().toISOString(),
        windowHours,
        windowBars,
        barsEvaluated: 0,
        respectedZone: !invalidated && fav >= adv,
        confirmationOccurred: false,
        invalidated,
        entryTriggerable:
          currentPrice >= snapshot.zoneMin && currentPrice <= snapshot.zoneMax,
        tp1Hit:
          snapshot.tp1 !== null
            ? isBuy
              ? currentPrice >= snapshot.tp1
              : isSell
                ? currentPrice <= snapshot.tp1
                : false
            : false,
        slHit:
          snapshot.stopLoss !== null
            ? isBuy
              ? currentPrice <= snapshot.stopLoss
              : isSell
                ? currentPrice >= snapshot.stopLoss
                : false
            : false,
        mfePrice: Number(fav.toFixed(2)),
        maePrice: Number(adv.toFixed(2)),
        mfeR: riskDist ? Number((fav / riskDist).toFixed(2)) : null,
        maeR: riskDist ? Number((adv / riskDist).toFixed(2)) : null,
        outcomeTag: invalidated ? 'INVALIDATED' : 'PENDING_WINDOW',
        summary: invalidated
          ? `Live price breached invalidation (${snapshot.invalidationLevel}) before the ${windowHours}h evaluation window closed.`
          : `Awaiting closed post-trigger bars inside the ${windowHours}h / ${windowBars}-bar evaluation window.`,
      });
    }

    return Object.freeze({
      snapshotId: snapshot.id,
      evaluatedAtUtc: new Date().toISOString(),
      windowHours,
      windowBars,
      barsEvaluated: 0,
      respectedZone: false,
      confirmationOccurred: false,
      invalidated: false,
      entryTriggerable: false,
      tp1Hit: false,
      slHit: false,
      mfePrice: 0,
      maePrice: 0,
      mfeR: null,
      maeR: null,
      outcomeTag: 'PENDING_WINDOW',
      summary: `No closed bars recorded after trigger timestamp yet (window: ${windowHours}h / ${windowBars} bars).`,
    });
  }

  let mfe = 0;
  let mae = 0;
  let entryTriggerable = false;
  let confirmationOccurred = false;
  let invalidated = false;
  let tp1Hit = false;
  let slHit = false;

  const zoneMid = (snapshot.zoneMin + snapshot.zoneMax) / 2;
  const refPrice = snapshot.triggeringPrice > 0 ? snapshot.triggeringPrice : zoneMid;

  for (const bar of subsequentBars) {
    if (bar.low <= snapshot.zoneMax && bar.high >= snapshot.zoneMin) {
      entryTriggerable = true;
    }

    if (isBuy) {
      mfe = Math.max(mfe, bar.high - refPrice);
      mae = Math.max(mae, refPrice - bar.low);
      if (bar.close > bar.open && bar.close > snapshot.zoneMax) {
        confirmationOccurred = true;
      }
      if (snapshot.invalidationLevel !== null && bar.close < snapshot.invalidationLevel) {
        invalidated = true;
      }
      if (snapshot.stopLoss !== null && bar.low <= snapshot.stopLoss && !tp1Hit) {
        slHit = true;
      }
      if (snapshot.tp1 !== null && bar.high >= snapshot.tp1 && !slHit) {
        tp1Hit = true;
      }
    } else if (isSell) {
      mfe = Math.max(mfe, refPrice - bar.low);
      mae = Math.max(mae, bar.high - refPrice);
      if (bar.close < bar.open && bar.close < snapshot.zoneMin) {
        confirmationOccurred = true;
      }
      if (snapshot.invalidationLevel !== null && bar.close > snapshot.invalidationLevel) {
        invalidated = true;
      }
      if (snapshot.stopLoss !== null && bar.high >= snapshot.stopLoss && !tp1Hit) {
        slHit = true;
      }
      if (snapshot.tp1 !== null && bar.low <= snapshot.tp1 && !slHit) {
        tp1Hit = true;
      }
    } else {
      mfe = Math.max(mfe, Math.abs(bar.high - refPrice), Math.abs(refPrice - bar.low));
    }
  }

  const riskDist =
    snapshot.stopLoss !== null ? Math.max(0.01, Math.abs(refPrice - snapshot.stopLoss)) : null;
  const mfeR = riskDist ? Number((mfe / riskDist).toFixed(2)) : null;
  const maeR = riskDist ? Number((mae / riskDist).toFixed(2)) : null;
  const respectedZone = !invalidated && !slHit && (tp1Hit || mfe > mae * 1.1);

  let outcomeTag: AlertOutcomeTag;
  let summary: string;
  if (isWaitRec) {
    if (slHit || invalidated) {
      outcomeTag = 'WAIT_VALIDATED';
      summary = `WAIT discipline avoided a failed zone (${subsequentBars.length} bars evaluated; MAE ${mae.toFixed(2)}).`;
    } else if (tp1Hit && confirmationOccurred) {
      outcomeTag = 'MISSED_OPPORTUNITY';
      summary = `WAIT held back while subsequent bars confirmed and reached TP1 (MFE ${mfe.toFixed(2)}).`;
    } else {
      outcomeTag = 'WAIT_VALIDATED';
      summary = `WAIT remained appropriate across ${subsequentBars.length} subsequent bars without clean follow-through.`;
    }
  } else if (tp1Hit) {
    outcomeTag = 'TP_REACHED';
    summary = `Target 1 reached within ${subsequentBars.length} bars (MFE ${mfe.toFixed(2)}${mfeR !== null ? ` / +${mfeR}R` : ''}).`;
  } else if (slHit) {
    outcomeTag = 'SL_HIT';
    summary = `Stop loss breached within ${subsequentBars.length} bars (MAE ${mae.toFixed(2)}${maeR !== null ? ` / -${maeR}R` : ''}).`;
  } else if (invalidated) {
    outcomeTag = 'INVALIDATED';
    summary = `Setup invalidated by closed candle beyond invalidation level across ${subsequentBars.length} bars.`;
  } else if (respectedZone) {
    outcomeTag = 'ZONE_RESPECTED';
    summary = `Zone respected with favourable movement (MFE ${mfe.toFixed(2)} vs MAE ${mae.toFixed(2)}) over ${subsequentBars.length} bars.`;
  } else {
    outcomeTag = 'FALSE_ALERT';
    summary = `Minimal favourable reaction after alert trigger (MFE ${mfe.toFixed(2)} vs MAE ${mae.toFixed(2)}).`;
  }

  return Object.freeze({
    snapshotId: snapshot.id,
    evaluatedAtUtc: new Date().toISOString(),
    windowHours,
    windowBars,
    barsEvaluated: subsequentBars.length,
    respectedZone,
    confirmationOccurred,
    invalidated,
    entryTriggerable,
    tp1Hit,
    slHit,
    mfePrice: Number(mfe.toFixed(2)),
    maePrice: Number(mae.toFixed(2)),
    mfeR,
    maeR,
    outcomeTag,
    summary,
  });
}

/**
 * Aggregates immutable alert history snapshots and their post-alert outcome evaluations
 * into the Analytics Accuracy & Validation Centre dashboard without auto-mutating parameters.
 */
export function buildAccuracyCentreSummary(params: {
  readonly snapshots: ReadonlyArray<ImmutableAlertSnapshotRecord>;
  readonly candlesBySymbol: Readonly<Record<string, ReadonlyArray<CandleStick>>>;
  readonly livePriceBySymbol: Readonly<Record<string, number>>;
  readonly windowHours: number;
  readonly windowBars: number;
}): AccuracyCentreSummary {
  const { snapshots, candlesBySymbol, livePriceBySymbol, windowHours, windowBars } = params;
  const evaluationsBySnapshotId: Record<string, AlertOutcomeEvaluation> = {};

  let evaluatedRecords = 0;
  let pendingRecords = 0;
  let relevantCount = 0;
  let falseAlertCount = 0;
  let missedOpportunityCount = 0;
  let confirmedTotal = 0;
  let confirmedSuccess = 0;
  let respectedZoneCount = 0;

  let buyCount = 0;
  let buyFavorable = 0;
  let sellCount = 0;
  let sellFavorable = 0;
  let waitCount = 0;
  let waitValidated = 0;

  const safeSnapshots = Array.isArray(snapshots) ? snapshots : [];
  const liveSnapshots = safeSnapshots.filter((s) => s && s.isSimulated !== true);
  const simulatedExcludedCount = safeSnapshots.length - liveSnapshots.length;

  for (const snap of liveSnapshots) {
    const candles = candlesBySymbol[snap.symbol] ?? [];
    const livePrice = livePriceBySymbol[snap.symbol] ?? null;
    const ev = evaluateAlertSnapshotOutcome({
      snapshot: snap,
      candles,
      currentPrice: livePrice,
      windowHours,
      windowBars,
    });
    evaluationsBySnapshotId[snap.id] = ev;

    if (ev.outcomeTag === 'PENDING_WINDOW') {
      pendingRecords += 1;
      continue;
    }

    evaluatedRecords += 1;
    if (ev.respectedZone) respectedZoneCount += 1;
    if (ev.outcomeTag === 'FALSE_ALERT') falseAlertCount += 1;
    if (ev.outcomeTag === 'MISSED_OPPORTUNITY') missedOpportunityCount += 1;
    if (ev.outcomeTag !== 'FALSE_ALERT') relevantCount += 1;

    if (ev.confirmationOccurred) {
      confirmedTotal += 1;
      if (ev.tp1Hit || ev.respectedZone) confirmedSuccess += 1;
    }

    const isWaitRec = /WAIT|NO TRADE/i.test(snap.recommendationAtTrigger);
    if (isWaitRec) {
      waitCount += 1;
      if (ev.outcomeTag === 'WAIT_VALIDATED') waitValidated += 1;
    } else if (snap.direction === 'BUY') {
      buyCount += 1;
      if (ev.tp1Hit || ev.respectedZone) buyFavorable += 1;
    } else if (snap.direction === 'SELL') {
      sellCount += 1;
      if (ev.tp1Hit || ev.respectedZone) sellFavorable += 1;
    }
  }

  const pct = (num: number, den: number) =>
    den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0;

  const proposedImprovements: ProposedParameterImprovement[] = [];
  if (evaluatedRecords >= 3 && falseAlertCount / evaluatedRecords > 0.35) {
    proposedImprovements.push(
      Object.freeze({
        id: 'prop_zone_buffer',
        module: 'Surveillance & Module 2 S&R',
        observation: `False alert rate is ${pct(falseAlertCount, evaluatedRecords)}% across ${evaluatedRecords} evaluated alerts.`,
        proposal:
          'Review tightening the approaching-zone buffer or requiring higher-timeframe zone overlap before arming alerts. Requires explicit manual approval.',
        status: 'PENDING_REVIEW',
      })
    );
  }
  if (waitCount >= 2 && missedOpportunityCount / waitCount > 0.4) {
    proposedImprovements.push(
      Object.freeze({
        id: 'prop_wait_threshold',
        module: 'Module 6 Trade Setup Gates',
        observation: `${missedOpportunityCount}/${waitCount} WAIT recommendations subsequently reached TP1 with confirmation.`,
        proposal:
          'Review whether missing M15 candles caused conservative WAIT blocks and load core intraday horizons before evaluating setups.',
        status: 'PENDING_REVIEW',
      })
    );
  }
  if (evaluatedRecords < 3) {
    proposedImprovements.push(
      Object.freeze({
        id: 'prop_sample_size',
        module: 'Accuracy Validation Centre',
        observation: `Only ${evaluatedRecords} alert snapshot(s) have completed the ${windowHours}h / ${windowBars}-bar evaluation window.`,
        proposal:
          'Keep current parameters unchanged and collect at least 10 evaluated alert snapshots before considering any parameter review.',
        status: 'PENDING_REVIEW',
      })
    );
  }

  return Object.freeze({
    totalRecords: liveSnapshots.length,
    simulatedExcludedCount,
    evaluatedRecords,
    pendingRecords,
    alertRelevancePct: pct(relevantCount, evaluatedRecords),
    falseAlertCount,
    missedOpportunityCount,
    confirmationAccuracyPct: pct(confirmedSuccess, confirmedTotal),
    zoneReactionQualityPct: pct(respectedZoneCount, evaluatedRecords),
    buyCount,
    buyFavorablePct: pct(buyFavorable, buyCount),
    sellCount,
    sellFavorablePct: pct(sellFavorable, sellCount),
    waitCount,
    waitValidatedPct: pct(waitValidated, waitCount),
    windowHours,
    windowBars,
    evaluationsBySnapshotId: Object.freeze(evaluationsBySnapshotId),
    proposedImprovements: Object.freeze(proposedImprovements),
  });
}

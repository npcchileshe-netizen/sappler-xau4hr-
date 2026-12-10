import type { AuthoritativeDashboardState } from '../authoritativeSnapshot';
import type { MarketSnapshotReport } from '../marketSnapshot';
import type { EconomicNews, XauTechnicalAnalysisReport } from '../../types/argon';
import type {
  ConclusionTone,
  ConfidenceLevel,
  SapplerExecutivePillar,
  SapplerExecutiveSummary,
} from './types';

function fmtNum(val: number | null | undefined, dp = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'unavailable';
  return val.toFixed(dp);
}

function biasTone(bias: string | undefined): ConclusionTone {
  if (bias === 'BULLISH') return 'positive';
  if (bias === 'BEARISH') return 'negative';
  if (bias === 'NEUTRAL' || bias === 'RANGING') return 'caution';
  return 'neutral';
}

export interface ExecutiveSummaryInput {
  readonly authoritative: AuthoritativeDashboardState | null;
  readonly report: XauTechnicalAnalysisReport | null;
  readonly snapshot?: MarketSnapshotReport | null;
  readonly newsItems?: ReadonlyArray<EconomicNews>;
}

/**
 * Deterministic Zero-Cost Executive Synthesizer ("SAPPler Intelligence Summary").
 * Strictly read-only over verified calculations. Never invents data or forces
 * BUY/SELL when evidence is incomplete, stale, or contradictory.
 */
export function buildSapplerExecutiveSummary(
  input: ExecutiveSummaryInput
): SapplerExecutiveSummary {
  const { authoritative, report, snapshot, newsItems = [] } = input;
  const symbol = authoritative?.symbol ?? report?.symbol ?? 'XAU/USD';
  const dp = authoritative?.decimalPlaces ?? 2;

  if (!authoritative) {
    return {
      symbol,
      verdict: 'WAIT',
      headline: `${symbol} — WAIT (Market Data Loading)`,
      plainEnglishConclusion:
        'Verified gold market candles are not yet ready. Stay patient until live or cached price bars load so the terminal can confirm structure, key levels, and entry conditions.',
      pillars: [
        {
          id: 'OVERALL_DIRECTION',
          label: 'Overall Direction',
          status: 'Unavailable',
          tone: 'neutral',
          detail: 'Waiting for verified price candles before assessing gold direction.',
        },
        {
          id: 'H4_STRUCTURE',
          label: 'H4 Structure',
          status: 'Unloaded',
          tone: 'neutral',
          detail: '4-hour swing history has not loaded yet.',
        },
        {
          id: 'H1_SR_LIQUIDITY',
          label: 'H1 Levels & Liquidity',
          status: 'Unloaded',
          tone: 'neutral',
          detail: '1-hour support, resistance, and liquidity pools are pending.',
        },
        {
          id: 'M15_CONFIRMATION',
          label: 'M15 Entry Timing',
          status: 'Unloaded',
          tone: 'neutral',
          detail: '15-minute entry confirmation is unavailable.',
        },
        {
          id: 'EMA_ALIGNMENT',
          label: 'EMA20 & EMA50',
          status: 'Unavailable',
          tone: 'neutral',
          detail: 'Moving averages require closed candles to calculate.',
        },
        {
          id: 'AMD_BEHAVIOUR',
          label: 'AMD Behaviour',
          status: 'Unavailable',
          tone: 'neutral',
          detail: 'Sideways vs. breakout behaviour cannot be assessed yet.',
        },
        {
          id: 'ECONOMIC_NEWS',
          label: 'Economic News',
          status: newsItems.length > 0 ? `${newsItems.length} Headlines` : 'Unavailable',
          tone: 'caution',
          detail:
            newsItems.length > 0
              ? 'News headlines are loaded, awaiting chart analysis alignment.'
              : 'Economic news feed has not returned verified items yet.',
        },
        {
          id: 'OPPORTUNITY_RISKS',
          label: 'Opportunity & Risk',
          status: 'WAIT',
          tone: 'caution',
          detail: 'No valid trade setup can be confirmed without verified candle data.',
        },
      ],
      keyPositive: 'Safeguards prevent acting before verified market candles are loaded.',
      keyRisk: 'Market data is currently unavailable; trading blind carries high risk.',
      nextAction: 'Refresh the XAU/USD feed and wait for H4, H1, and M15 candles to load.',
      confidence: 'INSUFFICIENT_DATA',
      confidenceReason: 'No authoritative market snapshot or candle report is available yet.',
      dataIntegrityNote: 'Data unavailable — conclusion locked to WAIT.',
      generatedFromUtc: null,
    };
  }

  const intel = report?.intelligence;
  const mtf = intel?.multiTimeframe;
  const indReady = intel?.indicatorReadiness;
  const liq = intel?.liquidity;

  // Enforce strict WAIT rule whenever data is unreliable, stale/unavailable, or news veto applies
  const hasUnreliableData =
    !authoritative.isDataReliable ||
    authoritative.price === null ||
    authoritative.priceStatus === 'UNAVAILABLE';
  const verdict: 'BUY' | 'SELL' | 'WAIT' =
    hasUnreliableData || authoritative.newsRisk.vetoApplied
      ? 'WAIT'
      : authoritative.decision;

  // 1. Overall XAU/USD market direction
  const overallDirStatus =
    authoritative.directionalBias === 'BULLISH'
      ? 'Uptrend Bias'
      : authoritative.directionalBias === 'BEARISH'
        ? 'Downtrend Bias'
        : 'Sideways / Mixed';
  const priceText =
    authoritative.price !== null ? `$${fmtNum(authoritative.price, dp)}` : 'price unavailable';
  const changeText =
    authoritative.dailyChangeAvailable && authoritative.dailyChangePct !== null
      ? ` (${authoritative.dailyChangePct >= 0 ? '+' : ''}${authoritative.dailyChangePct.toFixed(2)}% daily)`
      : '';
  const overallDirDetail = `${symbol} is trading at ${priceText}${changeText} in a ${authoritative.marketRegime
    .replace(/_/g, ' ')
    .toLowerCase()} market structure on ${authoritative.timeframe}.`;

  // 2. H4 market structure
  const h4Frame = mtf?.frames?.H4;
  const h4Loaded = h4Frame && h4Frame.status === 'LOADED';
  const h4Status = h4Loaded
    ? h4Frame.trendDirection === 'BULLISH'
      ? 'Bullish'
      : h4Frame.trendDirection === 'BEARISH'
        ? 'Bearish'
        : 'Ranging / Mixed'
    : authoritative.timeframe === 'H4'
      ? authoritative.directionalBias
      : 'Unloaded';
  const h4Detail = h4Loaded
    ? `${h4Frame.structureSummary}. ${h4Frame.bosChochSummary || 'Watching next swing break.'}`
    : authoritative.timeframe === 'H4'
      ? authoritative.structureSummary
      : '4-hour candles are not loaded yet; relying on the active timeframe until H4 data is fetched.';

  // 3. H1 support, resistance and liquidity
  const h1Frame = mtf?.frames?.H1;
  const nearestSup = authoritative.keyLevels.nearestSupport.price;
  const nearestRes = authoritative.keyLevels.nearestResistance.price;
  const confirmedSweeps = liq?.sweepEvents?.filter(
    (e) => e.classification === 'CONFIRMED_SWEEP'
  ) ?? [];
  const h1Status =
    confirmedSweeps.length > 0
      ? 'Sweep Detected'
      : nearestSup !== null || nearestRes !== null
        ? 'Levels Mapped'
        : 'Limited Levels';
  const h1Detail = (() => {
    const parts: string[] = [];
    if (nearestSup !== null) parts.push(`Support near $${fmtNum(nearestSup, dp)}`);
    if (nearestRes !== null) parts.push(`Resistance near $${fmtNum(nearestRes, dp)}`);
    else if (authoritative.keyLevels.isOverheadDiscovery)
      parts.push('Price is in overhead discovery with no recent resistance above');
    if (confirmedSweeps.length > 0) {
      const latestSweep = confirmedSweeps[confirmedSweeps.length - 1];
      parts.push(
        `Confirmed ${latestSweep.side === 'SSL' ? 'low' : 'high'} liquidity sweep at $${fmtNum(
          latestSweep.originalLiquidityPrice,
          dp
        )}`
      );
    } else if (h1Frame && h1Frame.status === 'LOADED') {
      parts.push(`H1 trend is ${h1Frame.trendDirection.toLowerCase()}`);
    } else {
      parts.push('H1 candles not fully loaded');
    }
    return `${parts.join('. ')}.`;
  })();

  // 4. M15 entry confirmation
  const m15Frame = mtf?.frames?.M15;
  const entryCheck = authoritative.confluence.checks.find(
    (c) => c.id === 'ENTRY_CONFIRMATION'
  );
  const m15Status =
    !m15Frame || m15Frame.status !== 'LOADED'
      ? 'Unloaded'
      : entryCheck?.status === 'PASSED'
        ? 'Confirmed'
        : entryCheck?.status === 'DEVELOPING'
          ? 'Developing'
          : 'Not Confirmed';
  const m15Detail =
    !m15Frame || m15Frame.status !== 'LOADED'
      ? '15-minute candles are not loaded yet; entry timing cannot be verified on M15.'
      : entryCheck
        ? entryCheck.detail
        : `M15 is ${m15Frame.trendDirection.toLowerCase()} (${m15Frame.structureSummary}).`;

  // 5. EMA20 and EMA50 alignment
  const ema20Val = indReady?.ema20.value ?? null;
  const ema50Val = indReady?.ema50.value ?? null;
  const emaReady =
    indReady
      ? indReady.ema20.readiness === 'READY' && indReady.ema50.readiness === 'READY'
      : ema20Val !== null && ema50Val !== null;
  const emaBull = ema20Val !== null && ema50Val !== null && ema20Val > ema50Val;
  const emaBear = ema20Val !== null && ema50Val !== null && ema20Val < ema50Val;
  const emaStatus = !emaReady
    ? 'Warming Up'
    : emaBull
      ? 'Bullish Stack'
      : emaBear
        ? 'Bearish Stack'
        : 'Flat / Mixed';
  const emaDetail = !emaReady
    ? indReady?.emaAlignmentCaveat ??
      'EMA20 or EMA50 does not yet have enough closed candles for full reliability.'
    : `EMA20 ($${fmtNum(ema20Val, dp)}) is ${
        emaBull ? 'above' : emaBear ? 'below' : 'level with'
      } EMA50 ($${fmtNum(ema50Val, dp)}), ${
        (emaBull && authoritative.directionalBias === 'BULLISH') ||
        (emaBear && authoritative.directionalBias === 'BEARISH')
          ? 'supporting the main price direction.'
          : 'showing mixed momentum against the broader bias.'
      }`;

  // 6. AMD market behaviour
  const amdStatus = authoritative.amd.label;
  const amdTone: ConclusionTone =
    authoritative.amd.classification === 'BULLISH_DISTRIBUTION'
      ? 'positive'
      : authoritative.amd.classification === 'BEARISH_DISTRIBUTION'
        ? 'negative'
        : authoritative.amd.classification === 'CONFIRMED_MANIPULATION' ||
            authoritative.amd.classification === 'POTENTIAL_MANIPULATION'
          ? 'caution'
          : 'neutral';
  const amdDetail =
    authoritative.amd.classification === 'UNAVAILABLE'
      ? 'Not enough verified price structure to classify sideways range, false move, or breakout phase.'
      : authoritative.amd.summary;

  // 7. Important economic news
  const newsTone: ConclusionTone =
    authoritative.newsRisk.level === 'HIGH'
      ? 'negative'
      : authoritative.newsRisk.level === 'ELEVATED' || authoritative.newsRisk.isUnavailable
        ? 'caution'
        : 'positive';
  const newsDetail = authoritative.newsRisk.isUnavailable
    ? 'Live economic calendar/news feed is currently unavailable. Check major USD releases before placing a trade.'
    : `${authoritative.newsRisk.summary} ${authoritative.newsRisk.executionGuidance}`;

  // 8. Current trading risks & opportunity status
  const oppTone: ConclusionTone =
    verdict === 'BUY' ? 'positive' : verdict === 'SELL' ? 'negative' : 'caution';
  const oppStatus =
    verdict === 'BUY'
      ? 'Valid BUY Setup'
      : verdict === 'SELL'
        ? 'Valid SELL Setup'
        : authoritative.opportunityClassification === 'DEVELOPING_SETUP'
          ? 'Developing · WAIT'
          : 'No Valid Setup · WAIT';
  const oppDetail =
    verdict === 'WAIT'
      ? authoritative.waitDiagnosis?.primaryReason ?? authoritative.decisionRationale
      : `${authoritative.decisionRationale} Primary risk: ${authoritative.mainRisk}`;

  const pillars: SapplerExecutivePillar[] = [
    {
      id: 'OVERALL_DIRECTION',
      label: 'Overall Gold Direction',
      status: overallDirStatus,
      tone: biasTone(authoritative.directionalBias),
      detail: overallDirDetail,
    },
    {
      id: 'H4_STRUCTURE',
      label: 'H4 Market Structure',
      status: h4Status,
      tone: h4Loaded ? biasTone(h4Frame.trendDirection) : 'caution',
      detail: h4Detail,
    },
    {
      id: 'H1_SR_LIQUIDITY',
      label: 'H1 Levels & Liquidity',
      status: h1Status,
      tone: confirmedSweeps.length > 0 ? 'info' : 'neutral',
      detail: h1Detail,
    },
    {
      id: 'M15_CONFIRMATION',
      label: 'M15 Entry Confirmation',
      status: m15Status,
      tone:
        m15Status === 'Confirmed'
          ? 'positive'
          : m15Status === 'Developing'
            ? 'caution'
            : 'neutral',
      detail: m15Detail,
    },
    {
      id: 'EMA_ALIGNMENT',
      label: 'EMA20 & EMA50',
      status: emaStatus,
      tone: !emaReady ? 'caution' : emaBull ? 'positive' : emaBear ? 'negative' : 'neutral',
      detail: emaDetail,
    },
    {
      id: 'AMD_BEHAVIOUR',
      label: 'AMD Behaviour',
      status: amdStatus,
      tone: amdTone,
      detail: amdDetail,
    },
    {
      id: 'ECONOMIC_NEWS',
      label: 'Economic News',
      status: authoritative.newsRisk.label,
      tone: newsTone,
      detail: newsDetail,
    },
    {
      id: 'OPPORTUNITY_RISKS',
      label: 'Opportunity & Risks',
      status: oppStatus,
      tone: oppTone,
      detail: oppDetail,
    },
  ];

  // Confidence based strictly on verified data reliability, timeframe coverage & confluence
  const loadedMtfCount = mtf?.loadedTimeframeCount ?? 0;
  let confidence: ConfidenceLevel = 'MODERATE';
  let confidenceReason = '';

  if (hasUnreliableData) {
    confidence = 'INSUFFICIENT_DATA';
    confidenceReason =
      'Candle history is missing or unreliable; conclusion is automatically locked to WAIT.';
  } else if (
    authoritative.priceStatus === 'STALE' ||
    loadedMtfCount < 2 ||
    authoritative.disagreements.some((d) => d.severity === 'MATERIAL')
  ) {
    confidence = 'LOW';
    confidenceReason =
      authoritative.priceStatus === 'STALE'
        ? 'Market feed is currently stale; refresh before making decisions.'
        : loadedMtfCount < 2
          ? 'Only a single timeframe is loaded; multi-timeframe confirmation is incomplete.'
          : 'Core modules disagree on direction or timing, lowering trade certainty.';
  } else if (
    authoritative.confluence.tier === 'STRONG' &&
    loadedMtfCount >= 3 &&
    !authoritative.newsRisk.isUnavailable
  ) {
    confidence = 'HIGH';
    confidenceReason = `${authoritative.confluence.passedCount}/${authoritative.confluence.totalChecks} checks aligned across ${loadedMtfCount} loaded timeframes with verified ${authoritative.providerLabel} candles.`;
  } else {
    confidence = 'MODERATE';
    confidenceReason = `${authoritative.confluence.passedCount}/${authoritative.confluence.totalChecks} confluence checks passed across ${Math.max(1, loadedMtfCount)} loaded timeframe(s) (${authoritative.freshnessLabel}).`;
  }

  const headline =
    verdict === 'BUY'
      ? `${symbol} — BUY Opportunity Confirmed (${authoritative.confluence.passedCount}/${authoritative.confluence.totalChecks} Checks)`
      : verdict === 'SELL'
        ? `${symbol} — SELL Opportunity Confirmed (${authoritative.confluence.passedCount}/${authoritative.confluence.totalChecks} Checks)`
        : authoritative.opportunityClassification === 'DEVELOPING_SETUP'
          ? `${symbol} — WAIT (Setup Developing · Missing Confirmation)`
          : `${symbol} — WAIT (No Confirmed Trade Opportunity)`;

  const plainEnglishConclusion =
    verdict === 'BUY'
      ? `Gold shows a confirmed bullish setup around ${priceText} with aligned structure and acceptable risk-to-reward. Verify your stop loss, position size, and upcoming USD news before placing a manual order.`
      : verdict === 'SELL'
        ? `Gold shows a confirmed bearish setup around ${priceText} with aligned downward structure and acceptable risk-to-reward. Confirm stop placement, lot size, and macro risk before acting.`
        : hasUnreliableData
          ? `Current ${symbol} data is incomplete or unreliable, so the system holds a strict WAIT decision. Refresh verified candles before considering any position.`
          : authoritative.newsRisk.vetoApplied
            ? `High-impact economic news currently restricts execution, overriding technical signals to WAIT. Protect capital until event volatility settles.`
            : `${authoritative.decisionRationale} Because essential confirmation is missing or timeframes do not fully agree, the clear conclusion is WAIT.`;

  const keyPositive =
    authoritative.confluence.supportingChecks[0]?.detail ??
    (authoritative.directionalBias !== 'NEUTRAL'
      ? `Primary ${authoritative.timeframe} direction leans ${authoritative.directionalBias.toLowerCase()}.`
      : 'Capital is protected by avoiding low-conviction sideways price action.');

  const keyRisk =
    authoritative.newsRisk.vetoReason ??
    authoritative.disagreements[0]?.explanation ??
    authoritative.mainRisk;

  const nextAction =
    verdict === 'BUY' || verdict === 'SELL'
      ? `Verify ${verdict} lot size on Risk Desk (SL ${fmtNum(
          authoritative.activeScenario?.stopLoss,
          dp
        )} · TP1 ${fmtNum(authoritative.activeScenario?.tp1, dp)}) and enter only on closed-candle confirmation.`
      : authoritative.nextMoveToWatch;

  const dataIntegrityNote = `${authoritative.providerLabel} · ${authoritative.freshnessLabel}${
    authoritative.confirmedCandleCount !== null
      ? ` · ${authoritative.confirmedCandleCount} closed bars`
      : ''
  }${authoritative.priceStatus === 'STALE' ? ' · Feed is stale, refresh recommended' : ''}${
    authoritative.newsRisk.isUnavailable ? ' · News feed unavailable' : ''
  }`;

  return {
    symbol,
    verdict,
    headline,
    plainEnglishConclusion,
    pillars,
    keyPositive,
    keyRisk,
    nextAction,
    confidence,
    confidenceReason,
    dataIntegrityNote,
    generatedFromUtc: authoritative.lastCandleUtc,
  };
}

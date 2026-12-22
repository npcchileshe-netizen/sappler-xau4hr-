import { useState, useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Magnet,
  PlusCircle,
  ShieldAlert,
  ShieldCheck,
  Target,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useArgonStore } from '../store/useArgonStore';
import { QUICK_8_SYMBOLS } from '../data/seedData';
import { computeRealTimeAtrReport, detectSupportResistance } from '../engine/argonAnalysisEngine';
import {
  calculateCombinedPendingExposure,
  calculateOpenTradesExposure,
  calculatePositionSize,
  calculateStopLossFromLotSize,
  calculateUnrealizedPnl,
  calculateVerifiedPositionSize,
  computeClosedTradeAnalytics,
  formatPrice,
  formatRawPrice,
  formatUsd,
  getDefaultBrokerSpec,
  getUnitLabel,
} from '../engine/calculations';
import { auditStopLossAgainstLiquidityPools } from '../engine/intelligence/marketMechanicsEngine';
import { TIMEFRAME_SPECS, type PositionType } from '../types/argon';
import { ensureArray } from '../utils/safeData';
import {
  InlineInsightCaption,
  ModuleConclusionBar,
} from '../components/conclusions/ModuleConclusionBar';
import {
  buildPaperJournalTableInsight,
  buildRiskDeskConclusion,
} from '../engine/conclusions/deskConclusions';

const RECOMMENDED_INSTITUTIONAL_RISK_PCT = 1.0;
const MAX_SINGLE_TRADE_POLICY_PCT = 2.0;

export function RiskDeskScreen() {
  const {
    instruments,
    selectedSymbol,
    selectedTimeframe,
    seriesCache,
    predefinedSR,
    riskSettings,
    xauAnalysisReport,
    brokerSpecsBySymbol,
    pendingRiskDeskTransfer,
    trades,
    externalPendingOrders,
    activeStrategyDeployment,
    updateRiskSettings,
    updateBrokerSpec,
    confirmBrokerSpec,
    clearPendingRiskDeskTransfer,
    setSelectedSymbol,
    placePaperTrade,
    closePaperTrade,
    deletePaperTrade,
    openPlaceTradeModal,
    setCsvExportOpen,
  } = useArgonStore();

  const instrument = useMemo(
    () => instruments.find((i) => i.symbol === selectedSymbol) ?? instruments[0],
    [instruments, selectedSymbol]
  );

  const brokerSpec = useMemo(
    () =>
      brokerSpecsBySymbol[instrument.symbol.toUpperCase()] ??
      getDefaultBrokerSpec(instrument.symbol, instrument.category),
    [brokerSpecsBySymbol, instrument.symbol, instrument.category]
  );

  const initialTransfer =
    pendingRiskDeskTransfer && pendingRiskDeskTransfer.symbol === instrument.symbol
      ? pendingRiskDeskTransfer
      : null;

  const [direction, setDirection] = useState<PositionType>(
    initialTransfer?.direction ?? 'BUY'
  );
  const [entryPrice, setEntryPrice] = useState(
    formatRawPrice(
      initialTransfer?.entryPrice ?? instrument.currentPrice,
      instrument.decimalPlaces
    )
  );
  const [stopLoss, setStopLoss] = useState(
    initialTransfer
      ? formatRawPrice(initialTransfer.stopLoss, instrument.decimalPlaces)
      : ''
  );
  const [takeProfit, setTakeProfit] = useState(
    initialTransfer
      ? formatRawPrice(initialTransfer.tp1, instrument.decimalPlaces)
      : ''
  );
  const [targetLots, setTargetLots] = useState('0.50');
  const [showAdvancedRisk, setShowAdvancedRisk] = useState(false);
  const [showBrokerSpecEditor, setShowBrokerSpecEditor] = useState(false);
  const [showClosedJournal, setShowClosedJournal] = useState(false);

  const safeTrades = useMemo(() => ensureArray(trades), [trades]);
  const safeInstruments = useMemo(() => ensureArray(instruments), [instruments]);
  const openTrades = useMemo(
    () => safeTrades.filter((t) => t.status === 'OPEN'),
    [safeTrades]
  );
  const closedTrades = useMemo(
    () => safeTrades.filter((t) => t.status === 'CLOSED'),
    [safeTrades]
  );
  const floatingPnl = useMemo(
    () =>
      openTrades.reduce((acc, t) => {
        const inst = safeInstruments.find((i) => i.symbol === t.symbol);
        if (!inst) return acc;
        return acc + calculateUnrealizedPnl(t, inst.currentPrice, inst.decimalPlaces);
      }, 0),
    [openTrades, safeInstruments]
  );
  const closedAnalytics = useMemo(
    () => computeClosedTradeAnalytics(closedTrades),
    [closedTrades]
  );

  // Hydrate directly from Analytics / Part 6 -> Risk Desk transfer when present
  useEffect(() => {
    if (!pendingRiskDeskTransfer) return;
    if (pendingRiskDeskTransfer.symbol !== instrument.symbol) return;
    setDirection(pendingRiskDeskTransfer.direction);
    setEntryPrice(formatRawPrice(pendingRiskDeskTransfer.entryPrice, instrument.decimalPlaces));
    setStopLoss(formatRawPrice(pendingRiskDeskTransfer.stopLoss, instrument.decimalPlaces));
    setTakeProfit(formatRawPrice(pendingRiskDeskTransfer.tp1, instrument.decimalPlaces));
  }, [pendingRiskDeskTransfer, instrument.symbol, instrument.decimalPlaces]);

  // Sync default Entry, SL, and TP when instrument or direction changes (NEVER overwrite an active matching symbol transfer)
  useEffect(() => {
    if (
      pendingRiskDeskTransfer &&
      pendingRiskDeskTransfer.symbol === instrument.symbol
    ) {
      return;
    }
    const p = instrument.currentPrice;
    const dist = instrument.symbol === 'XAU/USD' ? 15 : p * 0.004;
    const targetMult = activeStrategyDeployment.rulesSnapshot.targetRMultiple || 2;
    setEntryPrice(formatRawPrice(p, instrument.decimalPlaces));
    setStopLoss(
      formatRawPrice(
        direction === 'BUY' ? Math.max(0.0001, p - dist) : p + dist,
        instrument.decimalPlaces
      )
    );
    setTakeProfit(
      formatRawPrice(
        direction === 'BUY' ? p + targetMult * dist : Math.max(0.0001, p - targetMult * dist),
        instrument.decimalPlaces
      )
    );
  }, [
    instrument.symbol,
    instrument.decimalPlaces,
    direction,
    pendingRiskDeskTransfer,
    activeStrategyDeployment.rulesSnapshot.targetRMultiple,
  ]);

  const entryNum = Number(entryPrice) || instrument.currentPrice;
  const slNum = Number(stopLoss) || entryNum * 0.995;
  const tpNum = Number(takeProfit) || entryNum * 1.01;

  const openExposure = useMemo(
    () =>
      calculateOpenTradesExposure({
        openTrades,
        externalOpenCount: riskSettings.externalOpenPositionsCount,
        externalOpenLots: riskSettings.externalOpenTotalLots,
        externalOpenRiskUsd: riskSettings.externalOpenRiskUsd,
        getSpec: (sym) =>
          brokerSpecsBySymbol[sym.toUpperCase()] ?? getDefaultBrokerSpec(sym, 'METALS'),
      }),
    [openTrades, riskSettings, brokerSpecsBySymbol]
  );

  // Only pass transferred TP2 when transfer matches current symbol, direction, and valid geometry relative to TP1
  const activeTransferTp2 =
    pendingRiskDeskTransfer &&
    pendingRiskDeskTransfer.symbol === instrument.symbol &&
    pendingRiskDeskTransfer.direction === direction &&
    Number.isFinite(pendingRiskDeskTransfer.tp2) &&
    (direction === 'BUY'
      ? pendingRiskDeskTransfer.tp2 > tpNum
      : pendingRiskDeskTransfer.tp2 < tpNum)
      ? pendingRiskDeskTransfer.tp2
      : null;

  // Shared Part 7 Verified Broker-Aware Sizing Engine (identical to FloatingPositionCalculatorOverlay)
  const verifiedCalc = useMemo(
    () =>
      calculateVerifiedPositionSize({
        accountBalance: riskSettings.accountBalance,
        accountEquity: riskSettings.accountEquity,
        riskPercent: riskSettings.riskPercent,
        leverage: riskSettings.leverage,
        maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
        entryPrice: entryNum,
        stopLoss: slNum,
        tp1: tpNum,
        tp2: activeTransferTp2,
        direction,
        decimalPlaces: instrument.decimalPlaces,
        brokerSpec,
        existingOpenPositionsCount: openExposure.totalOpenCount,
        existingOpenTotalLots: openExposure.totalOpenLots,
        existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
      }),
    [riskSettings, entryNum, slNum, tpNum, activeTransferTp2, direction, instrument, brokerSpec, openExposure]
  );

  // Legacy helper for R:R ladder & mini/micro lot breakdown synced with verified lot size
  const calc = useMemo(
    () =>
      calculatePositionSize({
        accountBalance: verifiedCalc.effectiveAccountCapital || riskSettings.accountBalance,
        riskPercent: riskSettings.riskPercent,
        leverage: riskSettings.leverage,
        maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
        entryPrice: entryNum,
        stopLoss: slNum,
        takeProfit: tpNum,
        type: direction,
        category: instrument.category,
        decimalPlaces: instrument.decimalPlaces,
      }),
    [verifiedCalc.effectiveAccountCapital, riskSettings, entryNum, slNum, tpNum, direction, instrument]
  );

  const recommendedBaselineCalc = useMemo(
    () =>
      calculateVerifiedPositionSize({
        accountBalance: riskSettings.accountBalance,
        accountEquity: riskSettings.accountEquity,
        riskPercent: RECOMMENDED_INSTITUTIONAL_RISK_PCT,
        leverage: riskSettings.leverage,
        maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
        entryPrice: entryNum,
        stopLoss: slNum,
        tp1: tpNum,
        direction,
        decimalPlaces: instrument.decimalPlaces,
        brokerSpec,
        existingOpenPositionsCount: openExposure.totalOpenCount,
        existingOpenTotalLots: openExposure.totalOpenLots,
        existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
      }),
    [riskSettings, entryNum, slNum, tpNum, direction, instrument, brokerSpec, openExposure]
  );

  const capitalBase = verifiedCalc.effectiveAccountCapital || riskSettings.accountBalance;
  const maxPermittedTradeRiskUsd =
    capitalBase * (MAX_SINGLE_TRADE_POLICY_PCT / 100);
  const maxDailyDrawdownUsd =
    capitalBase * (riskSettings.maxDailyDrawdownPercent / 100);

  const combinedPendingExposure = useMemo(
    () =>
      calculateCombinedPendingExposure({
        openRiskUsd: openExposure.totalOpenRiskUsd,
        openCount: openExposure.totalOpenCount,
        pendingOrders: ensureArray(externalPendingOrders),
        symbol: instrument.symbol,
        proposedDirection: direction,
        proposedEntryPrice: entryNum,
        proposedRiskUsd: verifiedCalc.isCalculable
          ? verifiedCalc.actualRiskAtRoundedLot || verifiedCalc.monetaryRisk
          : 0,
        proposedOrdersCount: 1,
        capitalBase,
        maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
        contractSize: brokerSpec.contractSize ?? 100,
      }),
    [
      openExposure,
      externalPendingOrders,
      instrument.symbol,
      direction,
      entryNum,
      verifiedCalc,
      capitalBase,
      riskSettings.maxDailyDrawdownPercent,
      brokerSpec.contractSize,
    ]
  );

  const slLiquidityAudit = useMemo(
    () =>
      auditStopLossAgainstLiquidityPools({
        direction,
        entryPrice: entryNum,
        stopLoss: slNum,
        invalidationLevel:
          pendingRiskDeskTransfer &&
          pendingRiskDeskTransfer.symbol === instrument.symbol &&
          pendingRiskDeskTransfer.direction === direction
            ? pendingRiskDeskTransfer.invalidationLevel
            : direction === 'BUY'
              ? slNum + Math.max(0.5, Math.abs(entryNum - slNum) * 0.1)
              : slNum - Math.max(0.5, Math.abs(entryNum - slNum) * 0.1),
        atr: xauAnalysisReport?.atrH4 ?? 18,
        decimalPlaces: instrument.decimalPlaces,
        liquidity: xauAnalysisReport?.intelligence?.liquidity,
        mechanics: xauAnalysisReport?.intelligence?.marketMechanics,
        protectedSwingLevel:
          pendingRiskDeskTransfer && pendingRiskDeskTransfer.direction === direction
            ? pendingRiskDeskTransfer.invalidationLevel
            : null,
      }),
    [direction, entryNum, slNum, pendingRiskDeskTransfer, instrument, xauAnalysisReport]
  );

  const riskConclusion = useMemo(
    () =>
      buildRiskDeskConclusion({
        symbol: instrument.symbol,
        direction,
        entryPrice: entryNum,
        stopLoss: slNum,
        takeProfit: tpNum,
        dp: instrument.decimalPlaces,
        riskSettings,
        verifiedCalc,
        maxSingleTradePolicyPct: MAX_SINGLE_TRADE_POLICY_PCT,
        recommendedRiskPct: RECOMMENDED_INSTITUTIONAL_RISK_PCT,
      }),
    [instrument.symbol, instrument.decimalPlaces, direction, entryNum, slNum, tpNum, riskSettings, verifiedCalc]
  );

  const paperJournalInsight = useMemo(
    () =>
      buildPaperJournalTableInsight({
        openCount: openTrades.length,
        closedCount: closedTrades.length,
        floatingPnl,
        netClosedPnl: closedAnalytics.netRealizedPnl,
        winRatePct: closedAnalytics.winRate,
      }),
    [openTrades.length, closedTrades.length, floatingPnl, closedAnalytics.netRealizedPnl, closedAnalytics.winRate]
  );

  const reverseSl = useMemo(
    () =>
      calculateStopLossFromLotSize({
        accountBalance: capitalBase,
        riskPercent: riskSettings.riskPercent,
        entryPrice: entryNum,
        desiredLotSize: Number(targetLots) || 0.5,
        type: direction,
        category: instrument.category,
        decimalPlaces: instrument.decimalPlaces,
      }),
    [capitalBase, riskSettings.riskPercent, entryNum, targetLots, direction, instrument]
  );

  const candles =
    seriesCache[`${instrument.symbol}_${TIMEFRAME_SPECS[selectedTimeframe].apiInterval}`]?.candles ??
    seriesCache[`${instrument.symbol}_1day`]?.candles ??
    [];

  const handleApplyAtrStop = () => {
    const atr = computeRealTimeAtrReport({
      instrument,
      timeframe: selectedTimeframe,
      period: 14,
      candles,
      seriesCache,
      riskSettings,
    });
    const dist = atr.currentAtr * 1.5;
    const targetMult = activeStrategyDeployment.rulesSnapshot.targetRMultiple || 2;
    const nextSl = direction === 'BUY' ? Math.max(0.0001, entryNum - dist) : entryNum + dist;
    const nextTp =
      direction === 'BUY'
        ? entryNum + dist * targetMult
        : Math.max(0.0001, entryNum - dist * targetMult);
    setStopLoss(formatRawPrice(nextSl, instrument.decimalPlaces));
    setTakeProfit(formatRawPrice(nextTp, instrument.decimalPlaces));
  };

  const handleSnapSetupStop = () => {
    if (xauAnalysisReport && xauAnalysisReport.symbol === instrument.symbol) {
      const fo = xauAnalysisReport.finalOutlook;
      const dir = fo.primaryDecision === 'SELL' ? 'SELL' : 'BUY';
      const entryRef =
        fo.entryReferencePrice ?? ((fo.entryZoneMin + fo.entryZoneMax) / 2 || instrument.currentPrice);
      if (pendingRiskDeskTransfer && pendingRiskDeskTransfer.direction !== dir) {
        clearPendingRiskDeskTransfer();
      }
      setDirection(dir);
      setEntryPrice(formatRawPrice(entryRef, instrument.decimalPlaces));
      setStopLoss(formatRawPrice(fo.stopLoss, instrument.decimalPlaces));
      setTakeProfit(formatRawPrice(fo.tp1, instrument.decimalPlaces));
      return;
    }
    const dynSr = detectSupportResistance(candles, instrument);
    const fallbackSr = Array.isArray(predefinedSR?.[instrument.symbol]) ? predefinedSR[instrument.symbol] : [];
    const pool = Array.isArray(dynSr) && dynSr.length > 0 ? dynSr : fallbackSr;
    const candidates = pool
      .filter((l) => (direction === 'BUY' ? l.price < entryNum : l.price > entryNum))
      .sort((a, b) => Math.abs(a.price - entryNum) - Math.abs(b.price - entryNum));
    if (candidates[0]) {
      const dist = Math.abs(entryNum - candidates[0].price);
      const targetMult = activeStrategyDeployment.rulesSnapshot.targetRMultiple || 2;
      const nextTp =
        direction === 'BUY'
          ? entryNum + dist * targetMult
          : Math.max(0.0001, entryNum - dist * targetMult);
      setStopLoss(formatRawPrice(candidates[0].price, instrument.decimalPlaces));
      setTakeProfit(formatRawPrice(nextTp, instrument.decimalPlaces));
    }
  };

  const handleExecuteTrade = async () => {
    if (!verifiedCalc.isCalculable || !brokerSpec.verifiedByUser) return;
    await placePaperTrade({
      symbol: instrument.symbol,
      type: direction,
      lotSize: Number(verifiedCalc.roundedLotSize.toFixed(2)),
      entryPrice: entryNum,
      stopLoss: slNum,
      takeProfit: tpNum,
    });
  };

  const unitLabel = getUnitLabel(instrument);

  const isAboveRecommendedRisk = riskSettings.riskPercent > RECOMMENDED_INSTITUTIONAL_RISK_PCT;
  const isAbovePolicyMax = riskSettings.riskPercent > MAX_SINGLE_TRADE_POLICY_PCT;

  const activeMinRr = activeStrategyDeployment.rulesSnapshot.minRiskReward;
  const rrLadder = [
    {
      ratio: 1,
      label: `Min ${activeMinRr.toFixed(2)} R`,
      targetPrice:
        direction === 'BUY'
          ? entryNum + Math.abs(entryNum - slNum) * activeMinRr
          : Math.max(0.0001, entryNum - Math.abs(entryNum - slNum) * activeMinRr),
      rewardUsd: calc.riskCash * activeMinRr,
    },
    {
      ratio: activeStrategyDeployment.rulesSnapshot.targetRMultiple,
      label: `Target ${activeStrategyDeployment.rulesSnapshot.targetRMultiple.toFixed(2)} R`,
      targetPrice:
        direction === 'BUY'
          ? entryNum + Math.abs(entryNum - slNum) * activeStrategyDeployment.rulesSnapshot.targetRMultiple
          : Math.max(
              0.0001,
              entryNum - Math.abs(entryNum - slNum) * activeStrategyDeployment.rulesSnapshot.targetRMultiple
            ),
      rewardUsd: calc.riskCash * activeStrategyDeployment.rulesSnapshot.targetRMultiple,
    },
    { ratio: 3, label: '1 : 3 R:R', targetPrice: calc.tp3, rewardUsd: calc.riskCash * 3 },
  ];

  return (
    <div className="space-y-5 pb-8">
      {/* Header & Asset Selector */}
      <div className="bg-[#111827] border border-[#283548] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#11CDEF]">
            Institutional Risk &amp; Position Sizing Desk
          </span>
          <h1 className="text-base sm:text-lg font-extrabold text-[#F8FAFC] mt-0.5">
            {instrument.symbol} Position Size &amp; Capital Protection Calculator
          </h1>
          <div className="mt-1.5 inline-flex flex-wrap items-center gap-2 rounded-lg border border-[#00E676]/40 bg-[#00E676]/10 px-2.5 py-1 text-[10px] font-mono text-[#CBD5E1]">
            <span className="text-[#00E676] font-extrabold">ACTIVE STRATEGY:</span>
            <strong className="text-[#F8FAFC]">
              {activeStrategyDeployment.strategyName} ({activeStrategyDeployment.strategyVersion})
            </strong>
            <span className="text-[#94A3B8]">
              · Min {activeMinRr.toFixed(2)}R / Target{' '}
              {activeStrategyDeployment.rulesSnapshot.targetRMultiple.toFixed(2)}R
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto">
          {QUICK_8_SYMBOLS.map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => setSelectedSymbol(sym)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold whitespace-nowrap transition-colors cursor-pointer ${
                selectedSymbol === sym
                  ? 'bg-[#5E72E4] text-white'
                  : 'bg-[#090D1A] text-[#94A3B8] border border-[#1E293B] hover:text-[#F8FAFC]'
              }`}
            >
              {sym}
            </button>
          ))}
        </div>
      </div>

      {/* Part 7: Active Analytics -> Risk Desk Transfer Banner */}
      {pendingRiskDeskTransfer && pendingRiskDeskTransfer.symbol === instrument.symbol && (() => {
        const transferLiveApproved = Boolean(
          brokerSpec.verifiedByUser &&
            verifiedCalc.isCalculable &&
            verifiedCalc.isSafeToTrade &&
            verifiedCalc.roundedLotSize > 0
        );
        return (
        <div
          className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
            transferLiveApproved
              ? 'border-[#11CDEF]/40 bg-[#11CDEF]/10'
              : 'border-[#FFD700]/45 bg-[#FFD700]/10'
          }`}
        >
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 font-mono font-extrabold text-[#11CDEF]">
              <span>
                TRANSFERRED FROM ANALYTICS · {pendingRiskDeskTransfer.symbol}{' '}
                {pendingRiskDeskTransfer.direction} ({pendingRiskDeskTransfer.sourceTimeframe})
              </span>
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] ${
                  transferLiveApproved
                    ? 'border-[#00E676]/45 bg-[#00E676]/15 text-[#00E676]'
                    : brokerSpec.verifiedByUser
                      ? 'border-[#FF3366]/50 bg-[#FF3366]/15 text-[#FF3366]'
                      : 'border-[#FFD700]/50 bg-[#FFD700]/15 text-[#FFD700]'
                }`}
              >
                {transferLiveApproved
                  ? `BROKER VERIFIED · ${verifiedCalc.roundedLotSize.toFixed(2)} LOTS APPROVED`
                  : brokerSpec.verifiedByUser
                    ? `BROKER VERIFIED · SIZE BLOCKED (${verifiedCalc.safetyStatusLabel})`
                    : `SIZE NOT APPROVED · ${
                        verifiedCalc.isCalculable && verifiedCalc.roundedLotSize > 0
                          ? `~${verifiedCalc.roundedLotSize.toFixed(2)}L EST. UNVERIFIED`
                          : pendingRiskDeskTransfer.estimatedUnverifiedLots !== null &&
                              pendingRiskDeskTransfer.estimatedUnverifiedLots !== undefined
                            ? `~${pendingRiskDeskTransfer.estimatedUnverifiedLots.toFixed(2)}L EST. UNVERIFIED`
                            : 'CONFIRM BROKER SPECS BELOW'
                      }`}
              </span>
            </div>
            <div className="text-[#CBD5E1] font-mono tabular-nums">
              Decision: {pendingRiskDeskTransfer.decisionLabel} · Zone{' '}
              {formatRawPrice(pendingRiskDeskTransfer.entryZoneMin, instrument.decimalPlaces)}–
              {formatRawPrice(pendingRiskDeskTransfer.entryZoneMax, instrument.decimalPlaces)} (Exec{' '}
              {formatRawPrice(pendingRiskDeskTransfer.entryPrice, instrument.decimalPlaces)}) · SL{' '}
              {formatRawPrice(pendingRiskDeskTransfer.stopLoss, instrument.decimalPlaces)} · TP1{' '}
              {formatRawPrice(pendingRiskDeskTransfer.tp1, instrument.decimalPlaces)} · TP2{' '}
              {formatRawPrice(pendingRiskDeskTransfer.tp2, instrument.decimalPlaces)}
              {pendingRiskDeskTransfer.tp3 !== null && pendingRiskDeskTransfer.tp3 !== undefined
                ? ` · TP3 ${formatRawPrice(pendingRiskDeskTransfer.tp3, instrument.decimalPlaces)}`
                : ''}{' '}
              · Invalidation{' '}
              {formatRawPrice(pendingRiskDeskTransfer.invalidationLevel, instrument.decimalPlaces)}
              {pendingRiskDeskTransfer.entryEligibilityStatus
                ? ` · Eligibility ${pendingRiskDeskTransfer.entryEligibilityStatus.replace(/_/g, ' ')}`
                : ''}
            </div>
            {pendingRiskDeskTransfer.rrCalculationFormula && (
              <div className="text-[11px] font-mono text-[#94A3B8]">
                {pendingRiskDeskTransfer.rrCalculationFormula}
              </div>
            )}
            {(!brokerSpec.verifiedByUser || verifiedCalc.riskLimitWarning) && (
              <div className="text-[11px] text-[#FFD700]">
                {!brokerSpec.verifiedByUser
                  ? 'Confirmation Required: Verify contract size, tick size, tick value, lot step and min lot below before approving or executing any position size.'
                  : verifiedCalc.riskLimitWarning}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={clearPendingRiskDeskTransfer}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#090D1A] border border-[#283548] text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>Dismiss</span>
          </button>
        </div>
        );
      })()}

      {/* Part 7: Broker Contract Specification Profile & Verification Guard */}
      <section className="rounded-xl border border-[#283548] bg-[#111827] overflow-hidden">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {brokerSpec.verifiedByUser ? (
              <ShieldCheck className="w-4 h-4 text-[#00E676] shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-[#FFD700] shrink-0 mt-0.5" />
            )}
            <div className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-[#F8FAFC]">
                  Broker Contract Specifications ({instrument.symbol})
                </span>
                <span
                  className={`font-mono text-[10px] font-extrabold uppercase ${
                    brokerSpec.verifiedByUser ? 'text-[#00E676]' : 'text-[#FFD700]'
                  }`}
                >
                  {brokerSpec.verifiedByUser
                    ? 'VERIFIED BY USER'
                    : 'UNVERIFIED DEFAULT — CONFIRM BEFORE LIVE TRADING'}
                </span>
              </div>
              <div className="font-mono text-[11px] text-[#94A3B8] tabular-nums mt-0.5">
                {brokerSpec.accountCurrency} · Contract {brokerSpec.contractSize} · Tick{' '}
                {brokerSpec.tickSize} (${brokerSpec.tickValue}/tick) · Step {brokerSpec.lotStep} ·
                Min/Max {brokerSpec.volumeMin}–{brokerSpec.volumeMax} lots
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => confirmBrokerSpec(instrument.symbol, !brokerSpec.verifiedByUser)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                brokerSpec.verifiedByUser
                  ? 'border-[#283548] bg-[#090D1A] text-[#94A3B8] hover:text-[#FFD700]'
                  : 'border-[#00E676]/40 bg-[#00E676]/15 hover:bg-[#00E676]/25 text-[#00E676]'
              }`}
            >
              {brokerSpec.verifiedByUser ? 'Mark Unverified' : 'Confirm Broker Specs'}
            </button>
            <button
              type="button"
              onClick={() => setShowBrokerSpecEditor((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-[#283548] bg-[#090D1A] text-xs font-bold text-[#11CDEF] hover:bg-[#1E293B] cursor-pointer"
            >
              {showBrokerSpecEditor ? 'Hide Spec Editor' : 'Edit Broker Specs'}
            </button>
          </div>
        </div>

        {showBrokerSpecEditor && (
          <div className="px-4 pb-4 pt-3 border-t border-[#1E293B] bg-[#090D1A] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase block">Account Currency</span>
              <input
                type="text"
                value={brokerSpec.accountCurrency}
                onChange={(e) =>
                  updateBrokerSpec(instrument.symbol, {
                    accountCurrency: e.target.value.toUpperCase().slice(0, 6),
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase block">Contract Size</span>
              <input
                type="number"
                step="any"
                value={brokerSpec.contractSize ?? ''}
                onChange={(e) =>
                  updateBrokerSpec(instrument.symbol, {
                    contractSize: Number(e.target.value) || null,
                    verifiedByUser: false,
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase block">Tick Size</span>
              <input
                type="number"
                step="any"
                value={brokerSpec.tickSize ?? ''}
                onChange={(e) =>
                  updateBrokerSpec(instrument.symbol, {
                    tickSize: Number(e.target.value) || null,
                    verifiedByUser: false,
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase block">Tick Value</span>
              <input
                type="number"
                step="any"
                value={brokerSpec.tickValue ?? ''}
                onChange={(e) =>
                  updateBrokerSpec(instrument.symbol, {
                    tickValue: Number(e.target.value) || null,
                    verifiedByUser: false,
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase block">Min Lot Size</span>
              <input
                type="number"
                step="0.01"
                value={brokerSpec.volumeMin ?? ''}
                onChange={(e) =>
                  updateBrokerSpec(instrument.symbol, {
                    volumeMin: Number(e.target.value) || null,
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase block">Max Lot Size</span>
              <input
                type="number"
                step="1"
                value={brokerSpec.volumeMax ?? ''}
                onChange={(e) =>
                  updateBrokerSpec(instrument.symbol, {
                    volumeMax: Number(e.target.value) || null,
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase block">Lot Step</span>
              <input
                type="number"
                step="0.01"
                value={brokerSpec.lotStep ?? ''}
                onChange={(e) =>
                  updateBrokerSpec(instrument.symbol, {
                    lotStep: Number(e.target.value) || null,
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase block">FX Conv. Rate</span>
              <input
                type="number"
                step="0.0001"
                value={brokerSpec.conversionRate ?? ''}
                onChange={(e) =>
                  updateBrokerSpec(instrument.symbol, {
                    conversionRate: Number(e.target.value) || null,
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#111827] border border-[#283548] text-[#F8FAFC]"
              />
            </label>
          </div>
        )}

        {!verifiedCalc.isCalculable && (
          <div className="px-4 py-2.5 border-t border-[#FF3366]/30 bg-[#FF3366]/10 text-xs text-[#FF3366] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong>Sizing Blocked — Fix Required Inputs:</strong>{' '}
              {[...verifiedCalc.missingFields, ...verifiedCalc.geometryErrors].join(' · ')}
            </div>
          </div>
        )}

        {verifiedCalc.isCalculable && verifiedCalc.riskLimitWarning && (
          <div
            className={`px-4 py-2.5 border-t text-xs flex items-start gap-2 ${
              verifiedCalc.exceedsMaxDailyDrawdown
                ? 'border-[#FF3366]/40 bg-[#FF3366]/12 text-[#FF3366]'
                : 'border-[#FFD700]/40 bg-[#FFD700]/10 text-[#FFD700]'
            }`}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong>
                {verifiedCalc.exceedsMaxDailyDrawdown
                  ? 'Daily Drawdown Cap Exceeded:'
                  : 'Minimum Lot Over-Risk Guard:'}
              </strong>{' '}
              {verifiedCalc.riskLimitWarning}
            </div>
          </div>
        )}

        {/* 22 Dec 2026 Rules D & E: Combined Pending/Duplicate Exposure + SL Liquidity-Pool Audit */}
        <div className="px-4 py-2.5 border-t border-[#1E293B] bg-[#090D1A]/75 grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
          <div
            className={`rounded-lg border px-3 py-2 ${
              combinedPendingExposure.duplicateDetected || combinedPendingExposure.exceedsDailyCap
                ? 'border-[#FF3366]/45 bg-[#FF3366]/10 text-[#FCA5A5]'
                : combinedPendingExposure.unverifiedPendingCount > 0
                  ? 'border-[#FFD700]/40 bg-[#FFD700]/8 text-[#FDE68A]'
                  : 'border-[#1E293B] bg-[#111827] text-[#CBD5E1]'
            }`}
          >
            <div className="font-mono font-extrabold text-[10px] uppercase tracking-wider mb-0.5">
              Rule D · Combined Open + Pending Exposure
            </div>
            <div>
              {combinedPendingExposure.openCount} open + {combinedPendingExposure.activePendingCount} confirmed pending + 1 proposed ={' '}
              <strong className="text-[#F8FAFC] font-mono">
                {formatUsd(combinedPendingExposure.totalCombinedRiskUsd)} ({combinedPendingExposure.totalCombinedRiskPercent.toFixed(2)}%)
              </strong>
              {combinedPendingExposure.unverifiedPendingCount > 0
                ? ` · ${combinedPendingExposure.unverifiedPendingCount} pending MT5 order lot size unverified.`
                : ''}
            </div>
            {combinedPendingExposure.duplicateReason && (
              <div className="mt-1 font-semibold text-[#FF3366]">
                {combinedPendingExposure.duplicateReason}
              </div>
            )}
          </div>

          <div
            className={`rounded-lg border px-3 py-2 ${
              !slLiquidityAudit.passed
                ? 'border-[#FFD700]/45 bg-[#FFD700]/10 text-[#FDE68A]'
                : 'border-[#00E676]/30 bg-[#00E676]/8 text-[#A7F3D0]'
            }`}
          >
            <div className="font-mono font-extrabold text-[10px] uppercase tracking-wider mb-0.5">
              Rule E · Technical Stop-Loss Placement Audit
            </div>
            <div>{slLiquidityAudit.detail}</div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          LEVEL 1: MAIN RISK MANAGEMENT SCREEN (8 Essential Metrics)
          Account Balance, Max Permitted Risk, Risk %, Recommended Lot Size,
          Stop-Loss Distance, Potential Loss, Potential Reward, R:R Ratio
         ===================================================================== */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#FFD700]">
              Level 1 • Essential Risk Summary &amp; Lot Size Output
            </span>
            <p className="text-xs text-[#94A3B8]">
              Synchronized across Risk Desk, Floating Quick Calculator, and Manual Order Tickets
            </p>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono font-bold border ${
              isAbovePolicyMax
                ? 'bg-[#FF3366]/15 border-[#FF3366]/40 text-[#FF3366]'
                : isAboveRecommendedRisk
                  ? 'bg-[#FFD700]/15 border-[#FFD700]/40 text-[#FFD700]'
                  : 'bg-[#00E676]/15 border-[#00E676]/40 text-[#00E676]'
            }`}
          >
            {isAbovePolicyMax ? (
              <AlertTriangle className="w-3.5 h-3.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>
              {isAbovePolicyMax
                ? `Above ${MAX_SINGLE_TRADE_POLICY_PCT}% Single-Trade Cap`
                : isAboveRecommendedRisk
                  ? 'Elevated Risk (>1.0% Rec.)'
                  : 'Within Institutional Risk Policy'}
            </span>
          </span>
        </div>

        {/* 8 Required Level 1 Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {/* 1. Account Balance & Effective Equity */}
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5 min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              1. Account Balance / Equity
            </div>
            <div className="text-base sm:text-lg font-mono font-extrabold text-[#F8FAFC] mt-0.5 tabular-nums truncate">
              {formatUsd(capitalBase)}
            </div>
            <div className="text-[11px] text-[#94A3B8] truncate">
              {typeof riskSettings.accountEquity === 'number' && riskSettings.accountEquity > 0
                ? `Bal ${formatUsd(riskSettings.accountBalance)} · Eq ${formatUsd(riskSettings.accountEquity)}`
                : !riskSettings.riskProfileVerifiedByUser && riskSettings.accountBalance === 50000
                  ? 'Seeded $50k default (unconfirmed)'
                  : `Leverage 1:${riskSettings.leverage}`}
            </div>
          </div>

          {/* 2. Maximum Permitted Risk */}
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              2. Maximum Permitted Risk
            </div>
            <div className="text-lg font-mono font-extrabold text-[#FFD700] mt-0.5">
              {formatUsd(maxPermittedTradeRiskUsd)}{' '}
              <span className="text-xs font-normal text-[#94A3B8]">({MAX_SINGLE_TRADE_POLICY_PCT}%/trade)</span>
            </div>
            <div className="text-[11px] font-mono text-[#94A3B8]">
              Daily Cap: {formatUsd(maxDailyDrawdownUsd)} ({riskSettings.maxDailyDrawdownPercent}%)
            </div>
          </div>

          {/* 3. Risk Percentage (User-Defined vs Recommended) */}
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              3. Risk Percentage
            </div>
            <div className="text-lg font-mono font-extrabold text-[#11CDEF] mt-0.5">
              {riskSettings.riskPercent.toFixed(2)}%{' '}
              <span className="text-xs font-normal text-[#94A3B8]">(User-Defined)</span>
            </div>
            <div className="text-[11px] font-mono text-[#00E676]">
              Recommended: {RECOMMENDED_INSTITUTIONAL_RISK_PCT.toFixed(2)}% (
              {formatUsd(recommendedBaselineCalc.actualRiskAtRoundedLot)})
            </div>
          </div>

          {/* 4. Recommended Lot Size (Never marked SAFE while unverified or over cap) */}
          <div
            className={`bg-[#090D1A] rounded-xl p-3.5 border ${
              !verifiedCalc.isCalculable || !verifiedCalc.isSafeToTrade
                ? verifiedCalc.safetyStatusLabel === 'UNVERIFIED_SPEC'
                  ? 'border-[#FFD700]/45'
                  : 'border-[#FF3366]/50'
                : 'border-[#00E676]/40'
            }`}
          >
            <div
              className={`text-[10px] font-bold uppercase tracking-wider ${
                verifiedCalc.isSafeToTrade
                  ? 'text-[#00E676]'
                  : verifiedCalc.safetyStatusLabel === 'UNVERIFIED_SPEC'
                    ? 'text-[#FFD700]'
                    : 'text-[#FF3366]'
              }`}
            >
              4. Lot Size · {verifiedCalc.safetyStatusLabel.replace(/_/g, ' ')}
            </div>
            <div
              className={`text-xl font-mono font-extrabold mt-0.5 tabular-nums ${
                verifiedCalc.isCalculable
                  ? verifiedCalc.isSafeToTrade
                    ? 'text-[#00E676]'
                    : verifiedCalc.safetyStatusLabel === 'UNVERIFIED_SPEC'
                      ? 'text-[#FFD700]'
                      : 'text-[#FF3366]'
                  : 'text-[#FF3366]'
              }`}
            >
              {verifiedCalc.isCalculable ? `${verifiedCalc.roundedLotSize.toFixed(2)} Lots` : 'BLOCKED'}
            </div>
            <div className="text-[11px] font-mono text-[#94A3B8]">
              @ 1.0% Rec:{' '}
              {recommendedBaselineCalc.isCalculable
                ? `${recommendedBaselineCalc.roundedLotSize.toFixed(2)} Lots`
                : '—'}
            </div>
          </div>

          {/* 5. Stop-Loss Distance */}
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              5. Stop-Loss Distance
            </div>
            <div className="text-lg font-mono font-extrabold text-[#F8FAFC] mt-0.5 tabular-nums">
              {verifiedCalc.slPips.toFixed(1)} {unitLabel}
            </div>
            <div className="text-[11px] font-mono text-[#94A3B8]">
              Δ Price: {formatRawPrice(verifiedCalc.slDistancePrice, instrument.decimalPlaces)}
            </div>
          </div>

          {/* 6. Potential Loss */}
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              6. Potential Loss (At SL)
            </div>
            <div className="text-lg font-mono font-extrabold text-[#FF3366] mt-0.5 tabular-nums">
              -{formatUsd(verifiedCalc.actualRiskAtRoundedLot)}
            </div>
            <div className="text-[11px] font-mono text-[#94A3B8]">
              SL @ {formatPrice(slNum, instrument.decimalPlaces)}
            </div>
          </div>

          {/* 7. Potential Reward */}
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              7. Potential Reward (At TP)
            </div>
            <div className="text-lg font-mono font-extrabold text-[#00E676] mt-0.5 tabular-nums">
              +{formatUsd(verifiedCalc.rewardTp1Usd)}
            </div>
            <div className="text-[11px] font-mono text-[#94A3B8]">
              TP @ {formatPrice(tpNum, instrument.decimalPlaces)}
            </div>
          </div>

          {/* 8. Risk-to-Reward Ratio */}
          <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              8. Risk-to-Reward Ratio
            </div>
            <div className="text-lg font-mono font-extrabold text-[#11CDEF] mt-0.5 tabular-nums">
              1 : {verifiedCalc.rr1.toFixed(2)}
            </div>
            <div
              className={`text-[11px] ${
                verifiedCalc.rr1 >= activeStrategyDeployment.rulesSnapshot.targetRMultiple
                  ? 'text-[#00E676]'
                  : verifiedCalc.rr1 >= activeMinRr
                    ? 'text-[#11CDEF]'
                    : 'text-[#FFD700]'
              }`}
            >
              {verifiedCalc.rr1 >= activeStrategyDeployment.rulesSnapshot.targetRMultiple
                ? `Meets Target (>=1:${activeStrategyDeployment.rulesSnapshot.targetRMultiple.toFixed(2)})`
                : verifiedCalc.rr1 >= activeMinRr
                  ? `Meets Active Min (>=1:${activeMinRr.toFixed(2)})`
                  : `Below Active Min (<1:${activeMinRr.toFixed(2)})`}
            </div>
          </div>
        </div>

        {/* Formula Transparency & Combined Open Exposure Guard */}
        <div className="rounded-xl bg-[#090D1A] border border-[#1E293B] p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
              <span>
                <strong className="text-[#94A3B8]">User-Defined Risk:</strong>{' '}
                <span className="text-[#11CDEF] font-bold">
                  {riskSettings.riskPercent.toFixed(2)}% ({formatUsd(verifiedCalc.actualRiskAtRoundedLot)} →{' '}
                  {verifiedCalc.roundedLotSize.toFixed(2)} Lots)
                </span>
              </span>
              <span>
                <strong className="text-[#94A3B8]">Recommended Risk:</strong>{' '}
                <span className="text-[#00E676] font-bold">
                  1.00% ({formatUsd(recommendedBaselineCalc.actualRiskAtRoundedLot)} →{' '}
                  {recommendedBaselineCalc.roundedLotSize.toFixed(2)} Lots)
                </span>
              </span>
              <span>
                <strong className="text-[#94A3B8]">Safety Check:</strong>{' '}
                <span
                  className={`font-bold ${
                    verifiedCalc.isSafeToTrade
                      ? 'text-[#00E676]'
                      : verifiedCalc.safetyStatusLabel === 'UNVERIFIED_SPEC'
                        ? 'text-[#FFD700]'
                        : 'text-[#FF3366]'
                  }`}
                >
                  {verifiedCalc.safetyStatusLabel.replace(/_/g, ' ')}
                </span>
              </span>
            </div>

            {Math.abs(riskSettings.riskPercent - RECOMMENDED_INSTITUTIONAL_RISK_PCT) > 0.01 && (
              <button
                type="button"
                onClick={() =>
                  void updateRiskSettings({ riskPercent: RECOMMENDED_INSTITUTIONAL_RISK_PCT })
                }
                className="px-2.5 py-1 rounded-lg bg-[#00E676]/15 hover:bg-[#00E676]/25 border border-[#00E676]/40 text-[11px] font-bold text-[#00E676] cursor-pointer"
              >
                Reset to 1.0% Recommended Risk
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#1E293B] font-mono text-[11px] tabular-nums">
            <span className="text-[#CBD5E1]">
              <strong>Open Positions:</strong> {openExposure.paperOpenCount} Paper ({openExposure.paperOpenLots.toFixed(2)}L) +{' '}
              {riskSettings.externalOpenPositionsCount ?? 0} External MT5 ({(riskSettings.externalOpenTotalLots ?? 0).toFixed(2)}L)
              {' → '}
              <strong className={verifiedCalc.exceedsCombinedExposureCap ? 'text-[#FF3366]' : 'text-[#FFD700]'}>
                Combined Total: {verifiedCalc.combinedTotalLots.toFixed(2)} Lots · {formatUsd(verifiedCalc.combinedRiskUsd)} ({verifiedCalc.combinedRiskPercent.toFixed(2)}% of capital)
              </strong>
            </span>
          </div>

          {verifiedCalc.riskLimitWarning && (
            <div className="rounded-lg border border-[#FF3366]/40 bg-[#FF3366]/10 px-2.5 py-1.5 text-[11px] text-[#FCA5A5]">
              {verifiedCalc.riskLimitWarning}
            </div>
          )}

          <div className="text-[11px] text-[#FDE68A] bg-[#FFD700]/8 border border-[#FFD700]/25 rounded-lg px-2.5 py-1.5">
            <strong>Execution Boundary Notice:</strong> Dashboard calculations and Paper Desk stop-losses are strictly simulation/advisory only and NEVER connect to or protect external MetaTrader 5 (MT5) orders.
          </div>

          {verifiedCalc.formulaSummary && (
            <div className="font-mono text-[11px] text-[#64748B] border-t border-[#1E293B] pt-1.5">
              {verifiedCalc.formulaSummary}
            </div>
          )}
        </div>

        {/* Plain-English Proposed Trade Risk Conclusion */}
        <ModuleConclusionBar conclusion={riskConclusion} compact />
      </section>

      {/* =====================================================================
          INTERACTIVE PARAMETERS & EXECUTION PANEL
         ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Account & Risk Controls */}
        <div className="lg:col-span-5 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-[#11CDEF]" />
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
              Account &amp; Risk Percentage Controls
            </h2>
          </div>

          {/* Account Balance & Live Equity */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8] block mb-1">
                  Balance (USD)
                </label>
                <input
                  type="number"
                  min={100}
                  step={500}
                  value={riskSettings.accountBalance}
                  onChange={(e) =>
                    void updateRiskSettings({ accountBalance: Number(e.target.value) || 1000 })
                  }
                  className="w-full h-10 px-3 rounded-xl bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8] block mb-1">
                  Live Equity (Optional)
                </label>
                <input
                  type="number"
                  min={50}
                  step={100}
                  placeholder="Matches balance"
                  value={riskSettings.accountEquity ?? ''}
                  onChange={(e) => {
                    const v = e.target.value.trim();
                    void updateRiskSettings({ accountEquity: v === '' ? undefined : Number(v) });
                  }}
                  className="w-full h-10 px-3 rounded-xl bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC] focus:outline-none focus:border-[#11CDEF]"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[10000, 25000, 50000, 100000, 250000].map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => void updateRiskSettings({ accountBalance: b })}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold cursor-pointer ${
                    riskSettings.accountBalance === b
                      ? 'bg-[#5E72E4] text-white'
                      : 'bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  ${b / 1000}k
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-[11px] text-[#CBD5E1] pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(riskSettings.riskProfileVerifiedByUser)}
                onChange={(e) =>
                  void updateRiskSettings({ riskProfileVerifiedByUser: e.target.checked })
                }
                className="accent-[#00E676]"
              />
              <span>Confirm balance/equity matches my live account</span>
            </label>
          </div>

          {/* External MT5 Open Positions Exposure (Aggregate Risk) */}
          <div className="rounded-xl border border-[#1E293B] bg-[#090D1A] p-3 space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#FFD700]">
              External MT5 Open Exposure (Aggregate Risk)
            </div>
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <label className="space-y-0.5">
                <span className="text-[10px] text-[#64748B] block">Positions</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={riskSettings.externalOpenPositionsCount ?? 0}
                  onChange={(e) =>
                    void updateRiskSettings({
                      externalOpenPositionsCount: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full h-8 px-2 rounded-lg bg-[#1E293B] border border-[#283548] font-mono font-bold text-[#F8FAFC]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[#64748B] block">Total Lots</span>
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  value={riskSettings.externalOpenTotalLots ?? 0}
                  onChange={(e) =>
                    void updateRiskSettings({
                      externalOpenTotalLots: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full h-8 px-2 rounded-lg bg-[#1E293B] border border-[#283548] font-mono font-bold text-[#F8FAFC]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[#64748B] block">Open Risk ($)</span>
                <input
                  type="number"
                  min={0}
                  step={5}
                  value={riskSettings.externalOpenRiskUsd ?? 0}
                  onChange={(e) =>
                    void updateRiskSettings({
                      externalOpenRiskUsd: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full h-8 px-2 rounded-lg bg-[#1E293B] border border-[#283548] font-mono font-bold text-[#F8FAFC]"
                />
              </label>
            </div>
          </div>

          {/* User-Defined Risk Per Trade (%) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                User-Defined Risk Per Trade (%)
              </label>
              <span className="text-xs font-mono font-extrabold text-[#11CDEF]">
                {riskSettings.riskPercent.toFixed(2)}% ({formatUsd(calc.riskCash)})
              </span>
            </div>
            <input
              type="range"
              min={0.25}
              max={5}
              step={0.25}
              value={Math.min(5, riskSettings.riskPercent)}
              onChange={(e) => void updateRiskSettings({ riskPercent: Number(e.target.value) })}
              className="w-full accent-[#5E72E4]"
            />
            <div className="flex flex-wrap gap-1.5">
              {[0.5, 1.0, 1.5, 2.0, 3.0].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void updateRiskSettings({ riskPercent: p })}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold cursor-pointer ${
                    Math.abs(riskSettings.riskPercent - p) < 0.01
                      ? 'bg-[#5E72E4] text-white'
                      : 'bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {p.toFixed(1)}%{p === 1.0 ? ' (Rec)' : ''}
                </button>
              ))}
            </div>
          </div>

          {/* Max Daily Drawdown Cap */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Maximum Permitted Daily Drawdown (%)
              </label>
              <span className="text-xs font-mono font-extrabold text-[#FFD700]">
                {riskSettings.maxDailyDrawdownPercent.toFixed(1)}% ({formatUsd(maxDailyDrawdownUsd)})
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[3.0, 4.0, 5.0, 6.0, 10.0].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => void updateRiskSettings({ maxDailyDrawdownPercent: d })}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold cursor-pointer ${
                    Math.abs(riskSettings.maxDailyDrawdownPercent - d) < 0.01
                      ? 'bg-[#FFD700] text-[#090D1A]'
                      : 'bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {d.toFixed(0)}%
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Trade Levels & 1-Click Execution */}
        <div className="lg:col-span-7 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-[#00E676]" />
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                  Order Price Levels &amp; Smart Stop Placement
                </h2>
              </div>

              <div className="inline-flex rounded-lg bg-[#090D1A] p-0.5 border border-[#1E293B]">
                <button
                  type="button"
                  onClick={() => {
                    if (pendingRiskDeskTransfer && pendingRiskDeskTransfer.direction !== 'BUY') {
                      clearPendingRiskDeskTransfer();
                    }
                    setDirection('BUY');
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-extrabold cursor-pointer ${
                    direction === 'BUY'
                      ? 'bg-[#00E676] text-[#090D1A]'
                      : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  BUY (LONG)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (pendingRiskDeskTransfer && pendingRiskDeskTransfer.direction !== 'SELL') {
                      clearPendingRiskDeskTransfer();
                    }
                    setDirection('SELL');
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-extrabold cursor-pointer ${
                    direction === 'SELL'
                      ? 'bg-[#FF3366] text-white'
                      : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  SELL (SHORT)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase text-[#94A3B8]">
                    Entry Price
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setEntryPrice(
                        formatRawPrice(instrument.currentPrice, instrument.decimalPlaces)
                      )
                    }
                    className="text-[10px] font-mono text-[#11CDEF] hover:underline cursor-pointer"
                  >
                    Use Live Mark
                  </button>
                </div>
                <input
                  type="number"
                  step="any"
                  value={entryPrice}
                  onChange={(e) => setEntryPrice(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase text-[#FF3366]">
                  Stop Loss Price
                </label>
                <input
                  type="number"
                  step="any"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase text-[#00E676]">
                  Take Profit Price
                </label>
                <input
                  type="number"
                  step="any"
                  value={takeProfit}
                  onChange={(e) => setTakeProfit(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC]"
                />
              </div>
            </div>

            {/* Smart Stop Placement Helpers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleApplyAtrStop}
                className="h-9 rounded-xl bg-[#11CDEF]/15 hover:bg-[#11CDEF]/25 border border-[#11CDEF]/40 text-xs font-bold text-[#11CDEF] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>Apply 1.5x ATR Dynamic Stop &amp; 1:2 TP</span>
              </button>
              <button
                type="button"
                onClick={handleSnapSetupStop}
                className="h-9 rounded-xl bg-[#FFD700]/15 hover:bg-[#FFD700]/25 border border-[#FFD700]/40 text-xs font-bold text-[#FFD700] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Magnet className="w-3.5 h-3.5" />
                <span>Snap to Active Analysis Setup / S&amp;R Level</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={!verifiedCalc.isCalculable || !brokerSpec.verifiedByUser}
            onClick={() => {
              if (!brokerSpec.verifiedByUser) return;
              void handleExecuteTrade();
            }}
            className={`w-full h-11 rounded-xl text-xs font-extrabold transition-colors disabled:opacity-40 cursor-pointer ${
              direction === 'BUY'
                ? 'bg-[#00E676] hover:bg-[#00D46C] text-[#090D1A]'
                : 'bg-[#FF3366] hover:bg-[#EB2A5B] text-white'
            }`}
          >
            {!verifiedCalc.isCalculable
              ? 'Fix Invalid Geometry or Broker Specs to Size Position'
              : !brokerSpec.verifiedByUser
                ? `Confirm Broker Specs Above to Approve ${verifiedCalc.roundedLotSize.toFixed(2)}L Size`
                : `Execute Paper Position (${direction} ${verifiedCalc.roundedLotSize.toFixed(2)} Lots • Risk ${formatUsd(verifiedCalc.actualRiskAtRoundedLot)})`}
          </button>
        </div>
      </div>

      {/* =====================================================================
          EXPANDABLE "ADVANCED RISK CALCULATIONS" SECTION (LEVEL 3)
          Reverse SL Calculator, Leverage, R:R Ladder, Expectancy & Drawdown Buffer
         ===================================================================== */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvancedRisk((v) => !v)}
          className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#161F33] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#11CDEF]" />
            <div>
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Advanced Risk Calculations
              </span>
              <p className="text-[11px] text-[#94A3B8]">
                Reverse Stop-Loss Calculator, R:R Take-Profit Ladder, Effective Leverage, Break-Even Win Rate &amp; Daily Drawdown Buffer
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-[#090D1A] border border-[#283548] text-[11px] font-bold text-[#11CDEF]">
              {showAdvancedRisk ? 'Hide Advanced Calculations' : 'Expand Advanced Calculations'}
            </span>
            {showAdvancedRisk ? (
              <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
            )}
          </div>
        </button>

        {showAdvancedRisk && (
          <div className="p-4 border-t border-[#283548] space-y-4">
            {/* Leverage Selector & Lot Granularity Breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    Account Leverage
                  </span>
                  <span className="text-xs font-mono font-bold text-[#11CDEF]">
                    1 : {riskSettings.leverage}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[30, 50, 100, 200, 500].map((lev) => (
                    <button
                      key={lev}
                      type="button"
                      onClick={() => void updateRiskSettings({ leverage: lev })}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold cursor-pointer ${
                        riskSettings.leverage === lev
                          ? 'bg-[#5E72E4] text-white'
                          : 'bg-[#111827] text-[#94A3B8] hover:text-[#F8FAFC]'
                      }`}
                    >
                      1:{lev}
                    </button>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3">
                  <div className="text-[10px] font-bold uppercase text-[#64748B]">Mini Lots</div>
                  <div className="text-sm font-mono font-bold text-[#F8FAFC] mt-0.5">
                    {calc.miniLots.toFixed(1)}
                  </div>
                </div>
                <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3">
                  <div className="text-[10px] font-bold uppercase text-[#64748B]">Micro Lots</div>
                  <div className="text-sm font-mono font-bold text-[#F8FAFC] mt-0.5">
                    {calc.microLots.toFixed(0)}
                  </div>
                </div>
                <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3">
                  <div className="text-[10px] font-bold uppercase text-[#64748B]">Contract Units</div>
                  <div className="text-sm font-mono font-bold text-[#F8FAFC] mt-0.5">
                    {Math.round(calc.units).toLocaleString()}
                  </div>
                </div>
                <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3">
                  <div className="text-[10px] font-bold uppercase text-[#64748B]">Pip Value</div>
                  <div className="text-sm font-mono font-bold text-[#11CDEF] mt-0.5">
                    ${calc.pipValueCash.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>

            {/* 4 Institutional Diagnostics Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3">
                <div className="text-[10px] font-bold uppercase text-[#64748B]">
                  Required Margin
                </div>
                <div className="text-sm font-mono font-extrabold text-[#F8FAFC] mt-0.5">
                  {formatUsd(calc.requiredMarginUsd)}
                </div>
                <div className="text-[10px] font-mono text-[#94A3B8]">
                  Eff. Lev: {calc.effectiveLeverage.toFixed(2)}x
                </div>
              </div>

              <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3">
                <div className="text-[10px] font-bold uppercase text-[#64748B]">
                  Break-Even Win Rate
                </div>
                <div className="text-sm font-mono font-extrabold text-[#11CDEF] mt-0.5">
                  {calc.breakEvenWinRatePct.toFixed(1)}%
                </div>
                <div className="text-[10px] font-mono text-[#94A3B8]">
                  At 1:{calc.riskRewardRatio.toFixed(2)} R:R
                </div>
              </div>

              <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3">
                <div className="text-[10px] font-bold uppercase text-[#64748B]">
                  Expected Value (50% WR)
                </div>
                <div
                  className={`text-sm font-mono font-extrabold mt-0.5 ${
                    calc.expectedValueAt50Wr >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                  }`}
                >
                  {calc.expectedValueAt50Wr >= 0 ? '+' : ''}
                  {formatUsd(calc.expectedValueAt50Wr)}
                </div>
                <div className="text-[10px] font-mono text-[#94A3B8]">Per trade expectancy</div>
              </div>

              <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3">
                <div className="text-[10px] font-bold uppercase text-[#64748B]">
                  Daily Loss Buffer
                </div>
                <div className="text-sm font-mono font-extrabold text-[#FFD700] mt-0.5">
                  {calc.consecutiveLossesToDailyCap.toFixed(1)} Trades
                </div>
                <div className="text-[10px] font-mono text-[#94A3B8]">
                  Before {riskSettings.maxDailyDrawdownPercent}% cap
                </div>
              </div>
            </div>

            {/* 1:1 / 1:2 / 1:3 R:R Take-Profit Ladder */}
            <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5 space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Click-to-Apply Risk:Reward Take-Profit Ladder
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {rrLadder.map((rung) => (
                  <button
                    key={rung.ratio}
                    type="button"
                    onClick={() =>
                      setTakeProfit(formatRawPrice(rung.targetPrice, instrument.decimalPlaces))
                    }
                    className="p-3 rounded-xl bg-[#111827] border border-[#1E293B] hover:border-[#00E676] text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono font-extrabold text-[#11CDEF]">
                        {rung.label} Target
                      </span>
                      <span className="text-[10px] font-mono text-[#00E676]">
                        +{formatUsd(rung.rewardUsd)}
                      </span>
                    </div>
                    <div className="text-sm font-mono font-extrabold text-[#F8FAFC] mt-1">
                      {formatRawPrice(rung.targetPrice, instrument.decimalPlaces)}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Reverse Stop-Loss Calculator */}
            <div className="bg-[#090D1A] border border-[#1E293B] rounded-xl p-3.5 space-y-2.5">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Reverse Stop-Loss Calculator (Target Lot Size → Max Permitted Stop Distance)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-[#64748B]">
                    Desired Lot Size (Standard)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={targetLots}
                    onChange={(e) => setTargetLots(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#111827] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC]"
                  />
                </div>
                <div className="p-2.5 rounded-xl bg-[#111827] border border-[#1E293B]">
                  <div className="text-[10px] font-bold uppercase text-[#64748B]">
                    Max Permitted Stop Distance
                  </div>
                  <div className="text-sm font-mono font-extrabold text-[#FFD700]">
                    {reverseSl.maxPipsDistance.toFixed(1)} {unitLabel} (
                    {formatRawPrice(reverseSl.maxPriceDistance, instrument.decimalPlaces)})
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setStopLoss(
                      formatRawPrice(reverseSl.calculatedSlPrice, instrument.decimalPlaces)
                    )
                  }
                  className="h-10 rounded-xl bg-[#1E293B] hover:bg-[#283548] border border-[#283548] text-xs font-bold text-[#11CDEF] cursor-pointer"
                >
                  Apply SL @{' '}
                  {formatRawPrice(reverseSl.calculatedSlPrice, instrument.decimalPlaces)}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* =====================================================================
          LIVE PAPER TRADING BLOTTER & CLOSED TRADE JOURNAL
         ===================================================================== */}
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1E293B]">
          <div>
            <h2 className="text-sm font-extrabold text-[#F8FAFC]">
              Paper Trading Desk ({openTrades.length} Open · {closedTrades.length} Closed)
            </h2>
            <p className="text-[11px] font-mono text-[#94A3B8] tabular-nums mt-0.5">
              Floating P&amp;L:{' '}
              <strong className={floatingPnl >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'}>
                {formatUsd(floatingPnl, true)}
              </strong>
              {' · '}Realized:{' '}
              <strong
                className={
                  closedAnalytics.netRealizedPnl >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                }
              >
                {formatUsd(closedAnalytics.netRealizedPnl, true)}
              </strong>
              {' · '}Win Rate: <strong className="text-[#F8FAFC]">{closedAnalytics.winRate.toFixed(1)}%</strong>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openPlaceTradeModal({ symbol: instrument.symbol, type: direction })}
              className="h-8 px-3 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>New Paper Order</span>
            </button>
            <button
              type="button"
              onClick={() => setCsvExportOpen(true)}
              className="h-8 px-3 rounded-lg bg-[#090D1A] hover:bg-[#1E293B] border border-[#283548] text-xs font-bold text-[#11CDEF] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Open Paper Positions */}
        {openTrades.length === 0 ? (
          <div className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3.5 text-xs text-[#64748B]">
            No open paper positions. Use the lot-size calculator above or click New Paper Order to log a simulated position.
          </div>
        ) : (
          <div className="divide-y divide-[#1E293B] border border-[#1E293B] rounded-lg bg-[#090D1A]">
            {openTrades.map((trade) => {
              const inst = instruments.find((i) => i.symbol === trade.symbol);
              const dp = inst ? inst.decimalPlaces : 2;
              const livePrice = inst ? inst.currentPrice : trade.entryPrice;
              const pnl = calculateUnrealizedPnl(trade, livePrice, dp);
              return (
                <div
                  key={trade.id}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                        trade.type === 'BUY'
                          ? 'bg-[#00E676]/15 text-[#00E676]'
                          : 'bg-[#FF3366]/15 text-[#FF3366]'
                      }`}
                    >
                      {trade.type}
                    </span>
                    <span className="font-mono font-extrabold text-[#F8FAFC]">{trade.symbol}</span>
                    <span className="font-mono text-[#94A3B8] tabular-nums">
                      {trade.lotSize.toFixed(2)} lots @ {formatRawPrice(trade.entryPrice, dp)}
                    </span>
                    <span className="font-mono text-[#64748B] tabular-nums">
                      SL {formatRawPrice(trade.stopLoss, dp)} · TP {formatRawPrice(trade.takeProfit, dp)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`font-mono font-extrabold tabular-nums ${
                        pnl >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                      }`}
                    >
                      {formatUsd(pnl, true)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void closePaperTrade(trade.id)}
                      className="px-2.5 py-1 rounded-md bg-[#1E293B] hover:bg-[#FF3366]/20 hover:text-[#FF3366] text-[11px] font-bold text-[#CBD5E1] transition-colors cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Progressive Disclosure: Closed Trade Journal */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowClosedJournal((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#11CDEF] hover:underline cursor-pointer"
          >
            <span>
              {showClosedJournal ? 'Hide' : 'Show'} Closed Trade Journal ({closedTrades.length})
            </span>
            {showClosedJournal ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          {showClosedJournal && (
            <div className="mt-2.5">
              {closedTrades.length === 0 ? (
                <p className="text-xs text-[#64748B]">No closed paper trades recorded yet.</p>
              ) : (
                <div className="divide-y divide-[#1E293B] border border-[#1E293B] rounded-lg bg-[#090D1A]">
                  {closedTrades.map((trade) => {
                    const inst = instruments.find((i) => i.symbol === trade.symbol);
                    const dp = inst ? inst.decimalPlaces : 2;
                    const pnl = trade.realizedPnl ?? 0;
                    const exitPrice = trade.closePrice ?? trade.entryPrice;
                    return (
                      <div
                        key={trade.id}
                        className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                              trade.type === 'BUY'
                                ? 'bg-[#00E676]/15 text-[#00E676]'
                                : 'bg-[#FF3366]/15 text-[#FF3366]'
                            }`}
                          >
                            {trade.type}
                          </span>
                          <span className="font-mono font-bold text-[#F8FAFC]">{trade.symbol}</span>
                          <span className="font-mono text-[#64748B] tabular-nums">
                            {trade.lotSize.toFixed(2)} lots · {formatRawPrice(trade.entryPrice, dp)} →{' '}
                            {formatRawPrice(exitPrice, dp)}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span
                            className={`font-mono font-extrabold tabular-nums ${
                              pnl >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                            }`}
                          >
                            {formatUsd(pnl, true)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void deletePaperTrade(trade.id)}
                            className="p-1.5 rounded hover:bg-[#1E293B] text-[#64748B] hover:text-[#FF3366] cursor-pointer"
                            title="Delete history record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Paper Trade Journal Plain-English Takeaway */}
        <InlineInsightCaption insight={paperJournalInsight} />
      </section>
    </div>
  );
}

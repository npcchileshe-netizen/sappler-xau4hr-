import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  GripVertical,
  X,
  Calculator,
  Zap,
  Magnet,
  ArrowUpRight,
  Minimize2,
  Maximize2,
} from 'lucide-react';
import { useArgonStore } from '../store/useArgonStore';
import { QUICK_8_SYMBOLS } from '../data/seedData';
import { computeRealTimeAtrReport, detectSupportResistance } from '../engine/argonAnalysisEngine';
import {
  calculateOpenTradesExposure,
  calculateVerifiedPositionSize,
  formatRawPrice,
  formatUsd,
  getDefaultBrokerSpec,
  getGeneralPipMultiplier,
} from '../engine/calculations';
import type { PositionType } from '../types/argon';
import { TIMEFRAME_SPECS } from '../types/argon';

const OFFSET_STORAGE_KEY = 'argon_floating_calc_offset_v1';
const MINIMIZED_STORAGE_KEY = 'argon_floating_calc_minimized_v1';
const RECOMMENDED_RISK_PCT = 1.0;

export function FloatingPositionCalculatorOverlay() {
  const {
    instruments,
    selectedSymbol,
    selectedTimeframe,
    seriesCache,
    predefinedSR,
    riskSettings,
    brokerSpecsBySymbol,
    activeStrategyDeployment,
    trades,
    updateRiskSettings,
    floatingCalcOpen,
    setFloatingCalcOpen,
    setActiveScreen,
    openPlaceTradeModal,
  } = useArgonStore();

  const [calcSymbol, setCalcSymbol] = useState(selectedSymbol);
  const [direction, setDirection] = useState<PositionType>('BUY');
  const [unitMode, setUnitMode] = useState<'PIPS' | 'PRICE'>('PIPS');
  const [slInput, setSlInput] = useState('1500');
  const [isCompactPill, setIsCompactPill] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(MINIMIZED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [offset, setOffset] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = sessionStorage.getItem(OFFSET_STORAGE_KEY);
      if (saved) return JSON.parse(saved) as { x: number; y: number };
    } catch {
      // ignore
    }
    return { x: 0, y: 0 };
  });

  const dragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ dragging: false, moved: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  const instrument =
    instruments.find((i) => i.symbol === calcSymbol) ?? instruments[0];
  const pipMult = getGeneralPipMultiplier(instrument.decimalPlaces);

  // Sync default SL distance with RiskDeskScreen ($15 = 1500pts for XAU/USD, 0.4% of price for others)
  useEffect(() => {
    setCalcSymbol(selectedSymbol);
    const inst = instruments.find((i) => i.symbol === selectedSymbol) ?? instruments[0];
    const mult = getGeneralPipMultiplier(inst.decimalPlaces);
    const defaultPriceDist = inst.symbol === 'XAU/USD' ? 15 : inst.currentPrice * 0.004;
    setSlInput(String(Math.max(1, Math.round(defaultPriceDist * mult))));
    setUnitMode('PIPS');
  }, [selectedSymbol, instruments]);

  const candles =
    seriesCache[`${instrument.symbol}_${TIMEFRAME_SPECS[selectedTimeframe].apiInterval}`]?.candles ??
    seriesCache[`${instrument.symbol}_1day`]?.candles ??
    [];

  const slDistancePrice = useMemo(() => {
    const defaultPips =
      instrument.symbol === 'XAU/USD'
        ? 1500
        : Math.max(1, Math.round(instrument.currentPrice * 0.004 * pipMult));
    const val = Math.max(0.0001, Number(slInput) || defaultPips);
    return unitMode === 'PIPS' ? val / pipMult : val;
  }, [slInput, unitMode, pipMult, instrument.symbol, instrument.currentPrice]);

  const stopLossPrice =
    direction === 'BUY'
      ? Math.max(0.0001, instrument.currentPrice - slDistancePrice)
      : instrument.currentPrice + slDistancePrice;
  const activeTargetR = activeStrategyDeployment?.rulesSnapshot?.targetRMultiple || 2;
  const tp2Price =
    direction === 'BUY'
      ? instrument.currentPrice + activeTargetR * slDistancePrice
      : Math.max(0.0001, instrument.currentPrice - activeTargetR * slDistancePrice);

  const brokerSpec = useMemo(
    () =>
      brokerSpecsBySymbol[instrument.symbol.toUpperCase()] ??
      getDefaultBrokerSpec(instrument.symbol, instrument.category),
    [brokerSpecsBySymbol, instrument.symbol, instrument.category]
  );

  const openExposure = useMemo(
    () =>
      calculateOpenTradesExposure({
        openTrades: Array.isArray(trades) ? trades : [],
        externalOpenCount: riskSettings.externalOpenPositionsCount,
        externalOpenLots: riskSettings.externalOpenTotalLots,
        externalOpenRiskUsd: riskSettings.externalOpenRiskUsd,
        getSpec: (sym) =>
          brokerSpecsBySymbol[sym.toUpperCase()] ?? getDefaultBrokerSpec(sym, 'METALS'),
      }),
    [trades, riskSettings, brokerSpecsBySymbol]
  );

  const calc = useMemo(
    () =>
      calculateVerifiedPositionSize({
        accountBalance: riskSettings.accountBalance,
        accountEquity: riskSettings.accountEquity,
        riskPercent: riskSettings.riskPercent,
        leverage: riskSettings.leverage,
        maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
        entryPrice: instrument.currentPrice,
        stopLoss: stopLossPrice,
        tp1: tp2Price,
        direction,
        decimalPlaces: instrument.decimalPlaces,
        brokerSpec,
        existingOpenPositionsCount: openExposure.totalOpenCount,
        existingOpenTotalLots: openExposure.totalOpenLots,
        existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
      }),
    [riskSettings, instrument, stopLossPrice, tp2Price, direction, brokerSpec, openExposure]
  );

  const recCalc = useMemo(
    () =>
      calculateVerifiedPositionSize({
        accountBalance: riskSettings.accountBalance,
        accountEquity: riskSettings.accountEquity,
        riskPercent: RECOMMENDED_RISK_PCT,
        leverage: riskSettings.leverage,
        maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
        entryPrice: instrument.currentPrice,
        stopLoss: stopLossPrice,
        tp1: tp2Price,
        direction,
        decimalPlaces: instrument.decimalPlaces,
        brokerSpec,
        existingOpenPositionsCount: openExposure.totalOpenCount,
        existingOpenTotalLots: openExposure.totalOpenLots,
        existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
      }),
    [riskSettings, instrument, stopLossPrice, tp2Price, direction, brokerSpec, openExposure]
  );

  const handleApplyAtrStop = () => {
    const atrReport = computeRealTimeAtrReport({
      instrument,
      timeframe: selectedTimeframe,
      period: 14,
      candles,
      seriesCache,
      riskSettings,
    });
    const dist = atrReport.currentAtr * 1.5;
    if (unitMode === 'PIPS') {
      setSlInput(String(Math.round(dist * pipMult)));
    } else {
      setSlInput(dist.toFixed(instrument.decimalPlaces));
    }
  };

  const handleSnapSr = () => {
    const dynamicSr = detectSupportResistance(candles, instrument);
    const fallbackSr = Array.isArray(predefinedSR?.[instrument.symbol]) ? predefinedSR[instrument.symbol] : [];
    const pool = Array.isArray(dynamicSr) && dynamicSr.length > 0 ? dynamicSr : fallbackSr;
    const candidates = pool
      .filter((l) =>
        direction === 'BUY' ? l.price < instrument.currentPrice : l.price > instrument.currentPrice
      )
      .sort(
        (a, b) =>
          Math.abs(a.price - instrument.currentPrice) - Math.abs(b.price - instrument.currentPrice)
      );
    if (candidates[0]) {
      const dist = Math.abs(instrument.currentPrice - candidates[0].price);
      if (unitMode === 'PIPS') {
        setSlInput(String(Math.max(1, Math.round(dist * pipMult))));
      } else {
        setSlInput(dist.toFixed(instrument.decimalPlaces));
      }
    }
  };

  const toggleCompactPill = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsCompactPill((prev) => {
      const next = !prev;
      try {
        sessionStorage.setItem(MINIMIZED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      dragging: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.dragging) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragRef.current.moved = true;
    }
    const maxLeft = -(window.innerWidth - 180);
    const maxUp = -(window.innerHeight - 160);
    const nextX = Math.min(0, Math.max(maxLeft, dragRef.current.origX + dx));
    const nextY = Math.min(0, Math.max(maxUp, dragRef.current.origY + dy));
    setOffset({ x: nextX, y: nextY });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.dragging) return;
    dragRef.current.dragging = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
      sessionStorage.setItem(OFFSET_STORAGE_KEY, JSON.stringify(offset));
    } catch {
      // ignore
    }
    if (!dragRef.current.moved) {
      setFloatingCalcOpen(true);
    }
  };

  const quickChips =
    instrument.symbol === 'XAU/USD'
      ? [
          { label: '500p ($5)', pips: 500, price: 5 },
          { label: '1000p ($10)', pips: 1000, price: 10 },
          { label: '1500p ($15)', pips: 1500, price: 15 },
          { label: '2500p ($25)', pips: 2500, price: 25 },
        ]
      : [
          { label: '15 pips', pips: 15, price: 15 / pipMult },
          { label: '30 pips', pips: 30, price: 30 / pipMult },
          { label: '50 pips', pips: 50, price: 50 / pipMult },
          { label: '100 pips', pips: 100, price: 100 / pipMult },
        ];

  return (
    <>
      {/* Collapsed Draggable / Minimizable Floating FAB (Positioned above mobile bottom nav) */}
      {!floatingCalcOpen && (
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
            touchAction: 'none',
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setFloatingCalcOpen(true);
          }}
          className="fixed bottom-20 md:bottom-6 right-3 sm:right-4 z-40 select-none cursor-grab active:cursor-grabbing bg-[#111827]/95 backdrop-blur-md border border-[#5E72E4]/60 shadow-2xl rounded-full px-2.5 py-2 flex items-center gap-2 hover:border-[#11CDEF] transition-colors"
        >
          <GripVertical className="w-3.5 h-3.5 text-[#64748B]" />
          <div className="w-7 h-7 rounded-full bg-[#5E72E4]/20 text-[#11CDEF] flex items-center justify-center">
            <Calculator className="w-3.5 h-3.5" />
          </div>

          {!isCompactPill ? (
            <div className="text-left leading-tight pr-1">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#94A3B8]">
                LOT SIZER • <span className="text-[#FFD700]">{instrument.symbol}</span>
              </div>
              <div className="text-xs font-mono font-extrabold text-[#F8FAFC] tabular-nums">
                {calc.roundedLotSize.toFixed(2)} Lots{' '}
                <span className="text-[#11CDEF] font-semibold">
                  ({riskSettings.riskPercent.toFixed(1)}%)
                </span>
              </div>
            </div>
          ) : (
            <span className="text-[11px] font-mono font-extrabold text-[#F8FAFC] pr-0.5 tabular-nums">
              {calc.roundedLotSize.toFixed(2)}L
            </span>
          )}

          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={toggleCompactPill}
            title={isCompactPill ? 'Expand calculator badge' : 'Minimize calculator badge'}
            className="p-1 rounded-full hover:bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            {isCompactPill ? (
              <Maximize2 className="w-3 h-3" />
            ) : (
              <Minimize2 className="w-3 h-3" />
            )}
          </button>
        </div>
      )}

      {/* Expanded Modal Overlay */}
      {floatingCalcOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
          onClick={() => setFloatingCalcOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[520px] max-h-[88vh] bg-[#111827] border border-[#283548] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-4 py-3 border-b border-[#283548] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-[#11CDEF]" />
                <h2 className="text-sm font-extrabold text-[#F8FAFC]">
                  Quick Position Sizer · {instrument.symbol}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setFloatingCalcOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                aria-label="Close calculator"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-4 space-y-4 overflow-y-auto">
              {/* Quick 8-Asset Chip Bar */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {QUICK_8_SYMBOLS.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => {
                      setCalcSymbol(sym);
                      const targetInst =
                        instruments.find((i) => i.symbol === sym) ?? instruments[0];
                      const m = getGeneralPipMultiplier(targetInst.decimalPlaces);
                      const dist = sym === 'XAU/USD' ? 15 : targetInst.currentPrice * 0.004;
                      setSlInput(
                        unitMode === 'PIPS'
                          ? String(Math.max(1, Math.round(dist * m)))
                          : dist.toFixed(targetInst.decimalPlaces)
                      );
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold whitespace-nowrap transition-colors cursor-pointer ${
                      calcSymbol === sym
                        ? 'bg-[#5E72E4] text-white'
                        : 'bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {sym}
                  </button>
                ))}
              </div>

              {/* Hero Output Banner with Transparent Risk Tier Comparison */}
              <div className="bg-[#090D1A] border border-[#5E72E4]/40 rounded-xl p-4 space-y-3">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      {brokerSpec.verifiedByUser
                        ? `Verified Simulation Size (${riskSettings.riskPercent.toFixed(2)}% Risk)`
                        : `Estimated Size — Unverified Broker Spec (${riskSettings.riskPercent.toFixed(2)}% Risk)`}
                    </div>
                    <div
                      className={`text-2xl sm:text-3xl font-mono font-extrabold tabular-nums ${
                        brokerSpec.verifiedByUser ? 'text-[#00E676]' : 'text-[#FFD700]'
                      }`}
                    >
                      {calc.isCalculable ? `${brokerSpec.verifiedByUser ? '' : '~'}${calc.roundedLotSize.toFixed(2)}` : '—'}{' '}
                      <span className="text-xs font-sans font-bold text-[#94A3B8]">
                        Standard Lots {brokerSpec.verifiedByUser ? '' : '(Est.)'}
                      </span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      Potential Loss
                    </div>
                    <div className="text-lg font-mono font-extrabold text-[#FFD700] tabular-nums">
                      {formatUsd(calc.actualRiskAtRoundedLot)}
                    </div>
                  </div>
                </div>

                {(!brokerSpec.verifiedByUser || (riskSettings.accountBalance === 50000 && !riskSettings.riskProfileVerifiedByUser)) && (
                  <div className="rounded border border-[#FFD700]/35 bg-[#FFD700]/10 px-2.5 py-1.5 text-[11px] text-[#FFD700] space-y-0.5">
                    {!brokerSpec.verifiedByUser && (
                      <div>
                        Unverified Broker Spec ({brokerSpec.contractSize} contract / step {brokerSpec.lotStep}). Not safe for live execution until confirmed on Risk Desk.
                      </div>
                    )}
                    {riskSettings.accountBalance === 50000 && !riskSettings.riskProfileVerifiedByUser && (
                      <div>
                        Using default seeded $50,000 balance — enter your real live equity below or on Risk Desk (explains larger lots vs. micro accounts).
                      </div>
                    )}
                  </div>
                )}

                {calc.isCalculable && calc.riskLimitWarning && (
                  <div
                    className={`rounded border px-2.5 py-1.5 text-[11px] ${
                      calc.exceedsMaxDailyDrawdown || calc.exceedsCombinedExposureCap
                        ? 'border-[#FF3366]/45 bg-[#FF3366]/12 text-[#FF3366]'
                        : 'border-[#FFD700]/45 bg-[#FFD700]/10 text-[#FFD700]'
                    }`}
                  >
                    {calc.riskLimitWarning}
                  </div>
                )}

                {/* Combined Exposure Summary (App Open Paper + External MT5) */}
                <div className="rounded border border-[#283548] bg-[#090D1A]/80 px-2.5 py-1.5 text-[10px] font-mono flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">
                    Open Exposure: <strong className="text-[#F8FAFC]">{calc.existingOpenPositionsCount} pos ({calc.existingOpenTotalLots.toFixed(2)}L)</strong>
                  </span>
                  <span className={calc.exceedsCombinedExposureCap ? 'text-[#FF3366] font-bold' : 'text-[#CBD5E1]'}>
                    Combined Risk: {formatUsd(calc.combinedRiskUsd)} ({calc.combinedRiskPercent.toFixed(2)}%)
                  </span>
                </div>

                {/* User-Defined vs Recommended vs Safety Status Comparison */}
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#283548] text-[10px] font-mono tabular-nums">
                  <div>
                    <span className="text-[#64748B] block">USER RISK</span>
                    <span className="text-[#11CDEF] font-bold">
                      {riskSettings.riskPercent.toFixed(2)}% ({calc.roundedLotSize.toFixed(2)}L)
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block">REC. RISK (1.0%)</span>
                    <span className="text-[#00E676] font-bold">
                      1.00% ({recCalc.roundedLotSize.toFixed(2)}L)
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block">SIZING SAFETY</span>
                    <span
                      className={`font-bold ${
                        calc.isSafeToTrade
                          ? 'text-[#00E676]'
                          : calc.safetyStatusLabel === 'UNVERIFIED_SPEC'
                            ? 'text-[#FFD700]'
                            : 'text-[#FF3366]'
                      }`}
                    >
                      {calc.isSafeToTrade
                        ? 'VERIFIED (SIM)'
                        : calc.safetyStatusLabel === 'UNVERIFIED_SPEC'
                          ? 'UNVERIFIED SPEC'
                          : calc.safetyStatusLabel.replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>

                <div className="text-[10px] text-[#94A3B8] pt-1">
                  Simulation calculator only — stops entered here NEVER protect external MT5 trades.
                </div>
              </div>

              {/* Account Balance */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    Account Balance (USD)
                  </label>
                  <span className="text-[11px] font-mono text-[#64748B]">
                    Live {instrument.symbol}:{' '}
                    {formatRawPrice(instrument.currentPrice, instrument.decimalPlaces)}
                  </span>
                </div>
                <input
                  type="number"
                  min={100}
                  step={500}
                  value={riskSettings.accountBalance}
                  onChange={(e) =>
                    void updateRiskSettings({ accountBalance: Number(e.target.value) || 1000 })
                  }
                  className="w-full h-10 px-3 rounded-lg bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]"
                />
              </div>

              {/* Risk % Slider & Presets */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    User-Defined Risk Per Trade (%)
                  </label>
                  <span className="text-xs font-mono font-extrabold text-[#11CDEF]">
                    {riskSettings.riskPercent.toFixed(2)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={5.0}
                  step={0.25}
                  value={Math.min(5, riskSettings.riskPercent)}
                  onChange={(e) => void updateRiskSettings({ riskPercent: Number(e.target.value) })}
                  className="w-full accent-[#5E72E4]"
                />
                <div className="flex flex-wrap gap-1.5">
                  {[0.5, 1.0, 1.5, 2.0, 3.0].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => void updateRiskSettings({ riskPercent: pct })}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold cursor-pointer ${
                        Math.abs(riskSettings.riskPercent - pct) < 0.01
                          ? 'bg-[#5E72E4] text-white'
                          : 'bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {pct.toFixed(1)}%{pct === 1.0 ? ' (Rec)' : ''}
                    </button>
                  ))}
                </div>
              </div>

              {/* Stop-Loss Distance + Direction + Smart Buttons */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    Stop-Loss Distance
                  </label>
                  <div className="flex items-center gap-1 bg-[#090D1A] p-0.5 rounded-lg border border-[#283548]">
                    <button
                      type="button"
                      onClick={() => setUnitMode('PIPS')}
                      className={`px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer ${
                        unitMode === 'PIPS' ? 'bg-[#5E72E4] text-white' : 'text-[#94A3B8]'
                      }`}
                    >
                      Pips / Pts
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnitMode('PRICE')}
                      className={`px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer ${
                        unitMode === 'PRICE' ? 'bg-[#5E72E4] text-white' : 'text-[#94A3B8]'
                      }`}
                    >
                      Price (Δ)
                    </button>
                  </div>
                </div>

                <div className="flex gap-2">
                  <input
                    type="number"
                    step="any"
                    min={0.0001}
                    value={slInput}
                    onChange={(e) => setSlInput(e.target.value)}
                    className="flex-1 h-10 px-3 rounded-lg bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]"
                  />
                  <div className="flex rounded-lg overflow-hidden border border-[#283548]">
                    <button
                      type="button"
                      onClick={() => setDirection('BUY')}
                      className={`px-3 text-xs font-extrabold cursor-pointer ${
                        direction === 'BUY'
                          ? 'bg-[#00E676] text-[#090D1A]'
                          : 'bg-[#1E293B] text-[#94A3B8]'
                      }`}
                    >
                      LONG
                    </button>
                    <button
                      type="button"
                      onClick={() => setDirection('SELL')}
                      className={`px-3 text-xs font-extrabold cursor-pointer ${
                        direction === 'SELL'
                          ? 'bg-[#FF3366] text-white'
                          : 'bg-[#1E293B] text-[#94A3B8]'
                      }`}
                    >
                      SHORT
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {quickChips.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() =>
                        setSlInput(
                          unitMode === 'PIPS'
                            ? String(chip.pips)
                            : chip.price.toFixed(instrument.decimalPlaces)
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-mono font-semibold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleApplyAtrStop}
                    className="h-9 rounded-lg bg-[#11CDEF]/15 border border-[#11CDEF]/40 text-[#11CDEF] text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-[#11CDEF]/25 cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>1.5x ATR Stop</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSnapSr}
                    className="h-9 rounded-lg bg-[#FFD700]/15 border border-[#FFD700]/40 text-[#FFD700] text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-[#FFD700]/25 cursor-pointer"
                  >
                    <Magnet className="w-3.5 h-3.5" />
                    <span>Snap S/R Level</span>
                  </button>
                </div>
              </div>

              {/* Computed Summary Strip */}
              <div className="grid grid-cols-3 gap-2 bg-[#090D1A] border border-[#283548] rounded-xl p-3 text-center">
                <div>
                  <div className="text-[10px] font-bold uppercase text-[#64748B]">SL Price</div>
                  <div className="text-xs font-mono font-extrabold text-[#FF3366]">
                    {formatRawPrice(stopLossPrice, instrument.decimalPlaces)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-[#64748B]">
                    1:{activeTargetR.toFixed(2)} TP Price
                  </div>
                  <div className="text-xs font-mono font-extrabold text-[#00E676]">
                    {formatRawPrice(tp2Price, instrument.decimalPlaces)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-[#64748B]">
                    Reward (1:{activeTargetR.toFixed(2)})
                  </div>
                  <div className="text-xs font-mono font-extrabold text-[#00E676] tabular-nums">
                    +{formatUsd(calc.rewardTp1Usd)}
                  </div>
                </div>
              </div>
            </div>

            {/* Footer CTAs */}
            <div className="px-4 py-3 border-t border-[#283548] bg-[#090D1A]/60 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setFloatingCalcOpen(false);
                  setActiveScreen('RISK_DESK');
                }}
                className="flex-1 h-11 rounded-xl bg-[#1E293B] border border-[#283548] hover:border-[#5E72E4] text-xs font-bold text-[#F8FAFC] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Open Risk Desk</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!calc.isCalculable || !brokerSpec.verifiedByUser}
                onClick={() => {
                  if (!brokerSpec.verifiedByUser) return;
                  setFloatingCalcOpen(false);
                  openPlaceTradeModal({
                    symbol: instrument.symbol,
                    type: direction,
                    lotSize: Number(calc.roundedLotSize.toFixed(2)),
                    stopLoss: Number(stopLossPrice.toFixed(instrument.decimalPlaces)),
                    takeProfit: Number(tp2Price.toFixed(instrument.decimalPlaces)),
                  });
                }}
                className={`flex-[1.5] h-11 rounded-xl text-xs font-extrabold disabled:opacity-40 cursor-pointer ${
                  direction === 'BUY'
                    ? 'bg-[#00E676] text-[#090D1A] hover:bg-[#00D46C]'
                    : 'bg-[#FF3366] text-white hover:bg-[#EB2A5B]'
                }`}
              >
                {brokerSpec.verifiedByUser
                  ? `Trade ${calc.roundedLotSize.toFixed(2)} Lots`
                  : 'Confirm Specs in Risk Desk'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

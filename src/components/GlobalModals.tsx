import { useState, useEffect, useMemo } from 'react';
import { X, BellPlus, FileSpreadsheet, Copy, Share2, Download, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useArgonStore } from '../store/useArgonStore';
import {
  buildTradeHistoryCsv,
  calculateOpenTradesExposure,
  calculateVerifiedPositionSize,
  formatRawPrice,
  formatUsd,
  generateCsvFilename,
  getDefaultBrokerSpec,
  getContractMultiplier,
  getConditionLabel,
  type CsvExportScope,
} from '../engine/calculations';
import type { AlertCondition, PositionType } from '../types/argon';

const ALERT_CONDITIONS: AlertCondition[] = [
  'PRICE_ABOVE',
  'PRICE_BELOW',
  'APPROACHING_SUPPORT',
  'APPROACHING_RESISTANCE',
  'S_R_BREAKOUT',
  'PATTERN_CONFIRMED',
];

export function CreateAlertDialog() {
  const {
    createAlertModal,
    closeCreateAlertModal,
    instruments,
    createAlert,
  } = useArgonStore();

  const [symbol, setSymbol] = useState('XAU/USD');
  const [condition, setCondition] = useState<AlertCondition>('PRICE_ABOVE');
  const [targetPrice, setTargetPrice] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (createAlertModal.open) {
      const sym = createAlertModal.prefill?.symbol || 'XAU/USD';
      const inst = instruments.find((i) => i.symbol === sym) ?? instruments[0];
      setSymbol(inst.symbol);
      setCondition(createAlertModal.prefill?.condition || 'PRICE_ABOVE');
      setTargetPrice(
        formatRawPrice(createAlertModal.prefill?.targetPrice ?? inst.currentPrice, inst.decimalPlaces)
      );
      setNote(createAlertModal.prefill?.note || '');
      setError(null);
    }
  }, [createAlertModal, instruments]);

  if (!createAlertModal.open) return null;

  const inst = instruments.find((i) => i.symbol === symbol) ?? instruments[0];

  const applyOffset = (pct: number) => {
    const val = inst.currentPrice * (1 + pct);
    setTargetPrice(formatRawPrice(val, inst.decimalPlaces));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numPrice = Number(targetPrice);
    if (!symbol.trim()) {
      setError('Please select a valid instrument.');
      return;
    }
    if (!Number.isFinite(numPrice) || numPrice <= 0) {
      setError('Target price must be greater than 0.');
      return;
    }
    await createAlert({
      symbol,
      condition,
      targetPrice: numPrice,
      note: note.slice(0, 500),
    });
    closeCreateAlertModal();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={closeCreateAlertModal}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[#111827] border border-[#283548] rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#283548] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BellPlus className="w-4 h-4 text-[#11CDEF]" />
            <h2 className="text-sm font-extrabold text-[#F8FAFC]">Create Surveillance Alert</h2>
          </div>
          <button
            type="button"
            onClick={closeCreateAlertModal}
            className="p-1.5 rounded-lg hover:bg-[#1E293B] text-[#94A3B8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
              Instrument
            </label>
            <select
              value={symbol}
              onChange={(e) => {
                const next = instruments.find((i) => i.symbol === e.target.value) ?? instruments[0];
                setSymbol(next.symbol);
                setTargetPrice(formatRawPrice(next.currentPrice, next.decimalPlaces));
              }}
              className="w-full h-11 px-3 rounded-xl bg-[#1E293B] border border-[#283548] text-xs font-mono font-bold text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]"
            >
              {instruments.map((i) => (
                <option key={i.id} value={i.symbol}>
                  {i.symbol} — {formatRawPrice(i.currentPrice, i.decimalPlaces)} ({i.name})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
              Trigger Condition
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {ALERT_CONDITIONS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCondition(c)}
                  className={`px-2.5 py-2 rounded-lg text-[11px] font-bold text-left border transition-colors cursor-pointer ${
                    condition === c
                      ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                      : 'bg-[#1E293B] border-[#283548] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {getConditionLabel(c)}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Target Price
              </label>
              <span className="text-[11px] font-mono text-[#11CDEF]">
                Live: {formatRawPrice(inst.currentPrice, inst.decimalPlaces)}
              </span>
            </div>
            <input
              type="number"
              step="any"
              required
              value={targetPrice}
              onChange={(e) => setTargetPrice(e.target.value)}
              className="w-full h-11 px-3 rounded-xl bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]"
            />
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => applyOffset(-0.005)}
                className="flex-1 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-mono font-bold text-[#FF3366] cursor-pointer"
              >
                -0.5%
              </button>
              <button
                type="button"
                onClick={() => applyOffset(0)}
                className="flex-1 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-mono font-bold text-[#F8FAFC] cursor-pointer"
              >
                Current
              </button>
              <button
                type="button"
                onClick={() => applyOffset(0.005)}
                className="flex-1 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-mono font-bold text-[#00E676] cursor-pointer"
              >
                +0.5%
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Institutional Note
              </label>
              <span className="text-[10px] font-mono text-[#64748B]">{note.length}/500</span>
            </div>
            <input
              type="text"
              maxLength={500}
              placeholder="e.g., H4 resistance breakout or London support retest"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#1E293B] border border-[#283548] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#5E72E4]"
            />
          </div>

          {error && (
            <div className="text-xs text-[#FF3366] bg-[#FF3366]/10 border border-[#FF3366]/30 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="w-full h-11 rounded-xl bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-extrabold transition-colors cursor-pointer"
          >
            Create Alert
          </button>
        </div>
      </form>
    </div>
  );
}

export function PlaceTradeDialog() {
  const {
    placeTradeModal,
    closePlaceTradeModal,
    instruments,
    riskSettings,
    brokerSpecsBySymbol,
    trades,
    placePaperTrade,
  } = useArgonStore();

  const [symbol, setSymbol] = useState('XAU/USD');
  const [type, setType] = useState<PositionType>('BUY');
  const [lotSize, setLotSize] = useState('0.50');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [error, setError] = useState<string | null>(null);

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

  useEffect(() => {
    if (placeTradeModal.open) {
      const sym = placeTradeModal.prefill?.symbol || 'XAU/USD';
      const inst = instruments.find((i) => i.symbol === sym) ?? instruments[0];
      const dir = placeTradeModal.prefill?.type || 'BUY';
      const defaultDist = inst.symbol === 'XAU/USD' ? 15 : inst.currentPrice * 0.004;
      const computedSl =
        placeTradeModal.prefill?.stopLoss ??
        (dir === 'BUY'
          ? Math.max(0.0001, inst.currentPrice - defaultDist)
          : inst.currentPrice + defaultDist);
      const computedTp =
        placeTradeModal.prefill?.takeProfit ??
        (dir === 'BUY'
          ? inst.currentPrice + 2 * defaultDist
          : Math.max(0.0001, inst.currentPrice - 2 * defaultDist));
      const spec =
        brokerSpecsBySymbol[inst.symbol.toUpperCase()] ??
        getDefaultBrokerSpec(inst.symbol, inst.category);

      const syncedSizing = calculateVerifiedPositionSize({
        accountBalance: riskSettings.accountBalance,
        accountEquity: riskSettings.accountEquity,
        riskPercent: riskSettings.riskPercent,
        leverage: riskSettings.leverage,
        maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
        entryPrice: inst.currentPrice,
        stopLoss: computedSl,
        tp1: computedTp,
        direction: dir,
        decimalPlaces: inst.decimalPlaces,
        brokerSpec: spec,
        existingOpenPositionsCount: openExposure.totalOpenCount,
        existingOpenTotalLots: openExposure.totalOpenLots,
        existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
      });

      setSymbol(inst.symbol);
      setType(dir);
      setLotSize(
        placeTradeModal.prefill?.lotSize !== undefined
          ? String(placeTradeModal.prefill.lotSize.toFixed(2))
          : syncedSizing.roundedLotSize.toFixed(2)
      );
      setStopLoss(formatRawPrice(computedSl, inst.decimalPlaces));
      setTakeProfit(formatRawPrice(computedTp, inst.decimalPlaces));
      setError(null);
    }
  }, [placeTradeModal, instruments, riskSettings, brokerSpecsBySymbol, openExposure]);

  const inst = instruments.find((i) => i.symbol === symbol) ?? instruments[0];
  const brokerSpec =
    brokerSpecsBySymbol[inst.symbol.toUpperCase()] ??
    getDefaultBrokerSpec(inst.symbol, inst.category);
  const entry = inst.currentPrice;
  const slNum = Number(stopLoss) || 0;
  const tpNum = Number(takeProfit) || 0;
  const lotsNum = Number(lotSize) || 0;

  // Compute recommended lot size for current SL & TP using shared Verified Broker-Aware Sizing Engine
  const unifiedCalc = useMemo(
    () =>
      calculateVerifiedPositionSize({
        accountBalance: riskSettings.accountBalance,
        accountEquity: riskSettings.accountEquity,
        riskPercent: riskSettings.riskPercent,
        leverage: riskSettings.leverage,
        maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
        entryPrice: entry,
        stopLoss: slNum > 0 ? slNum : Math.max(0.0001, entry * 0.995),
        tp1: tpNum > 0 ? tpNum : entry * 1.01,
        direction: type,
        decimalPlaces: inst.decimalPlaces,
        brokerSpec,
        existingOpenPositionsCount: openExposure.totalOpenCount,
        existingOpenTotalLots: openExposure.totalOpenLots,
        existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
      }),
    [riskSettings, entry, slNum, tpNum, type, inst, brokerSpec, openExposure]
  );

  if (!placeTradeModal.open) return null;

  const slDist = Math.abs(entry - slNum);
  const tpDist = Math.abs(tpNum - entry);
  const rr = slDist > 1e-6 && slNum > 0 && tpNum > 0 ? tpDist / slDist : 0;
  const pointVal =
    brokerSpec.tickSize && brokerSpec.tickSize > 0 && brokerSpec.tickValue
      ? (brokerSpec.tickValue / brokerSpec.tickSize) * (brokerSpec.conversionRate ?? 1)
      : getContractMultiplier(inst.category);
  const estRiskUsd = slNum > 0 ? slDist * lotsNum * pointVal : 0;
  const capBase = unifiedCalc.effectiveAccountCapital || riskSettings.accountBalance;
  const estRiskPct = capBase > 0 ? (estRiskUsd / capBase) * 100 : 0;

  const slInverted =
    slNum > 0 && ((type === 'BUY' && slNum >= entry) || (type === 'SELL' && slNum <= entry));
  const tpInverted =
    tpNum > 0 && ((type === 'BUY' && tpNum <= entry) || (type === 'SELL' && tpNum >= entry));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(lotsNum) || lotsNum <= 0 || lotsNum > 10000) {
      setError('Lot size must be between 0.01 and 10,000.');
      return;
    }
    if (entry <= 0 || slNum < 0 || tpNum < 0) {
      setError('Prices must be valid positive numbers.');
      return;
    }
    await placePaperTrade({
      symbol: inst.symbol,
      type,
      lotSize: lotsNum,
      entryPrice: entry,
      stopLoss: slNum,
      takeProfit: tpNum,
    });
    closePlaceTradeModal();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={closePlaceTradeModal}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[#111827] border border-[#283548] rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#283548] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-extrabold text-[#F8FAFC]">Manual Paper Order Ticket</h2>
            <p className="text-[11px] text-[#64748B]">
              Synchronized with Risk Desk ({riskSettings.riskPercent.toFixed(2)}% User Risk Policy)
            </p>
          </div>
          <button
            type="button"
            onClick={closePlaceTradeModal}
            className="p-1.5 rounded-lg hover:bg-[#1E293B] text-[#94A3B8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
              Instrument
            </label>
            <select
              value={symbol}
              onChange={(e) => {
                const next = instruments.find((i) => i.symbol === e.target.value) ?? instruments[0];
                const d = next.symbol === 'XAU/USD' ? 15 : next.currentPrice * 0.004;
                const nextSl =
                  type === 'BUY' ? Math.max(0.0001, next.currentPrice - d) : next.currentPrice + d;
                const nextTp =
                  type === 'BUY'
                    ? next.currentPrice + 2 * d
                    : Math.max(0.0001, next.currentPrice - 2 * d);
                const nextSpec =
                  brokerSpecsBySymbol[next.symbol.toUpperCase()] ??
                  getDefaultBrokerSpec(next.symbol, next.category);
                const nextSizing = calculateVerifiedPositionSize({
                  accountBalance: riskSettings.accountBalance,
                  accountEquity: riskSettings.accountEquity,
                  riskPercent: riskSettings.riskPercent,
                  leverage: riskSettings.leverage,
                  maxDailyDrawdownPercent: riskSettings.maxDailyDrawdownPercent,
                  entryPrice: next.currentPrice,
                  stopLoss: nextSl,
                  tp1: nextTp,
                  direction: type,
                  decimalPlaces: next.decimalPlaces,
                  brokerSpec: nextSpec,
                  existingOpenPositionsCount: openExposure.totalOpenCount,
                  existingOpenTotalLots: openExposure.totalOpenLots,
                  existingOpenRiskUsd: openExposure.totalOpenRiskUsd,
                });
                setSymbol(next.symbol);
                setStopLoss(formatRawPrice(nextSl, next.decimalPlaces));
                setTakeProfit(formatRawPrice(nextTp, next.decimalPlaces));
                setLotSize(nextSizing.roundedLotSize.toFixed(2));
              }}
              className="w-full h-11 px-3 rounded-xl bg-[#1E293B] border border-[#283548] text-xs font-mono font-bold text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]"
            >
              {instruments.map((i) => (
                <option key={i.id} value={i.symbol}>
                  {i.symbol} — {formatRawPrice(i.currentPrice, i.decimalPlaces)}
                </option>
              ))}
            </select>
          </div>

          {/* BUY / SELL Toggle */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setType('BUY')}
              className={`h-11 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                type === 'BUY'
                  ? 'bg-[#00E676] text-[#090D1A] border-[#00E676]'
                  : 'bg-[#1E293B] text-[#94A3B8] border-[#283548]'
              }`}
            >
              BUY (LONG)
            </button>
            <button
              type="button"
              onClick={() => setType('SELL')}
              className={`h-11 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                type === 'SELL'
                  ? 'bg-[#FF3366] text-white border-[#FF3366]'
                  : 'bg-[#1E293B] text-[#94A3B8] border-[#283548]'
              }`}
            >
              SELL (SHORT)
            </button>
          </div>

          {/* Entry Mark Readout */}
          <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#090D1A] border border-[#283548]">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              Live Mark Entry
            </span>
            <span className="text-base font-mono font-extrabold text-[#11CDEF]">
              {formatRawPrice(entry, inst.decimalPlaces)}
            </span>
          </div>

          {/* Lot Size with Risk Desk Sync Button */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Lot Size (Standard Lots)
              </label>
              <button
                type="button"
                onClick={() => setLotSize(unifiedCalc.roundedLotSize.toFixed(2))}
                className="text-[11px] font-mono font-bold text-[#00E676] hover:underline cursor-pointer"
              >
                Use Rec. {unifiedCalc.roundedLotSize.toFixed(2)} Lots ({riskSettings.riskPercent}% Risk)
              </button>
            </div>
            <input
              type="number"
              step="0.01"
              min="0.01"
              max="10000"
              required
              value={lotSize}
              onChange={(e) => setLotSize(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]"
            />
            <div className="grid grid-cols-4 gap-1.5">
              {['0.10', '0.25', '0.50', '1.00'].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setLotSize(val)}
                  className="py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[11px] font-mono font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  {val}
                </button>
              ))}
            </div>
          </div>

          {/* SL & TP */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#FF3366]">
                Stop Loss
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC] focus:outline-none focus:border-[#FF3366]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#00E676]">
                Take Profit
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#1E293B] border border-[#283548] font-mono text-sm font-bold text-[#F8FAFC] focus:outline-none focus:border-[#00E676]"
              />
            </div>
          </div>

          {/* Live Inline R:R & Risk Preview */}
          <div className="grid grid-cols-3 gap-2 bg-[#090D1A] border border-[#283548] rounded-xl p-3 text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase text-[#64748B] block">
                Order Risk
              </span>
              <span className="font-mono font-extrabold text-[#FFD700]">
                {formatUsd(estRiskUsd)} ({estRiskPct.toFixed(2)}%)
              </span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-[#64748B] block">
                Combined Open Risk
              </span>
              <span className={`font-mono font-extrabold ${unifiedCalc.exceedsCombinedExposureCap ? 'text-[#FF3366]' : 'text-[#00E676]'}`}>
                {(estRiskPct + (capBase > 0 ? (openExposure.totalOpenRiskUsd / capBase) * 100 : 0)).toFixed(2)}% ({openExposure.totalOpenCount} open)
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] font-bold uppercase text-[#64748B] block">
                Projected R:R
              </span>
              <span className="font-mono font-extrabold text-[#11CDEF]">
                {rr > 0 ? `1 : ${rr.toFixed(2)}` : '—'}
              </span>
            </div>
          </div>

          {(!brokerSpec.verifiedByUser || (riskSettings.accountBalance === 50000 && !riskSettings.riskProfileVerifiedByUser) || unifiedCalc.riskLimitWarning) && (
            <div className="flex items-start gap-2 text-[11px] text-[#FDE68A] bg-[#FFD700]/10 border border-[#FFD700]/30 rounded-lg px-3 py-2">
              <AlertTriangle className="w-4 h-4 text-[#FFD700] shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                {unifiedCalc.riskLimitWarning && <div>{unifiedCalc.riskLimitWarning}</div>}
                {!brokerSpec.verifiedByUser && (
                  <div>Unverified broker spec ({brokerSpec.contractSize} contract, {brokerSpec.lotStep} step). Confirm on Risk Desk before live sizing.</div>
                )}
                {riskSettings.accountBalance === 50000 && !riskSettings.riskProfileVerifiedByUser && (
                  <div>Using unconfirmed $50,000 seed balance — update your live equity on Risk Desk.</div>
                )}
              </div>
            </div>
          )}

          <div className="text-[10px] font-mono text-[#94A3B8] px-1">
            Simulation Desk only: SAPPLER paper orders &amp; SL/TP NEVER connect to or protect external MT5 positions.
          </div>

          {(slInverted || tpInverted) && (
            <div className="flex items-start gap-2 text-[11px] text-[#FFD700] bg-[#FFD700]/10 border border-[#FFD700]/30 rounded-lg px-3 py-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Directional warning:{' '}
                {slInverted ? 'Stop Loss is on the wrong side of entry. ' : ''}
                {tpInverted ? 'Take Profit is on the wrong side of entry.' : ''}
              </span>
            </div>
          )}

          {error && (
            <div className="text-xs text-[#FF3366] bg-[#FF3366]/10 border border-[#FF3366]/30 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            className={`w-full h-11 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
              type === 'BUY'
                ? 'bg-[#00E676] hover:bg-[#00D46C] text-[#090D1A]'
                : 'bg-[#FF3366] hover:bg-[#EB2A5B] text-white'
            }`}
          >
            Execute Paper Order ({type} {lotsNum.toFixed(2)} Lots)
          </button>
        </div>
      </form>
    </div>
  );
}

export function TradeHistoryCsvExportDialog() {
  const { csvExportOpen, setCsvExportOpen, trades } = useArgonStore();
  const [scope, setScope] = useState<CsvExportScope>('CLOSED_ONLY');
  const [includeSummary, setIncludeSummary] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const fileName = useMemo(() => generateCsvFilename(), [csvExportOpen]);
  const { csv, rowCount, byteSize } = useMemo(
    () => buildTradeHistoryCsv(trades, scope, includeSummary),
    [trades, scope, includeSummary]
  );

  if (!csvExportOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(csv);
      setStatusMsg('RFC-4180 CSV payload copied to clipboard.');
    } catch {
      setStatusMsg('Clipboard access unavailable — use Download .CSV below.');
    }
  };

  const handleDownload = () => {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setStatusMsg(`Saved ${fileName} (${byteSize} B) to device.`);
  };

  const handleShare = async () => {
    try {
      const file = new File([csv], fileName, { type: 'text/csv;charset=utf-8;' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: 'Sappler Trade History CSV',
          text: `Sappler (${rowCount} positions) export`,
          files: [file],
        });
        setStatusMsg('Shared CSV via system share sheet.');
        return;
      }
    } catch {
      // Fall back to copy + download
    }
    handleDownload();
    await handleCopy();
  };

  const scopes: Array<{ id: CsvExportScope; label: string }> = [
    { id: 'CLOSED_ONLY', label: 'Closed Positions' },
    { id: 'ALL_POSITIONS', label: 'All (Closed + Open)' },
    { id: 'WINNERS_ONLY', label: 'Winning Trades' },
    { id: 'LOSERS_ONLY', label: 'Losing Trades' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={() => setCsvExportOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] bg-[#111827] border border-[#283548] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#283548] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-[#11CDEF]" />
            <div>
              <h2 className="text-sm font-extrabold text-[#F8FAFC]">Export Trade History (RFC-4180 CSV)</h2>
              <p className="text-[11px] font-mono text-[#11CDEF]">{fileName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCsvExportOpen(false)}
            className="p-1.5 rounded-lg hover:bg-[#1E293B] text-[#94A3B8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Scope Pills */}
          <div className="flex flex-wrap gap-1.5">
            {scopes.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setScope(s.id);
                  setStatusMsg(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  scope === s.id
                    ? 'bg-[#5E72E4] text-white'
                    : 'bg-[#1E293B] text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* Summary Toggle & Payload Metrics */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#090D1A] border border-[#283548] rounded-xl px-3.5 py-2.5">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#F8FAFC] cursor-pointer">
              <input
                type="checkbox"
                checked={includeSummary}
                onChange={(e) => setIncludeSummary(e.target.checked)}
                className="accent-[#11CDEF] w-4 h-4"
              />
              <span>Append P/L & Win-Rate Summary Rows</span>
            </label>
            <span className="text-xs font-mono font-bold text-[#11CDEF]">
              {rowCount} rows · {byteSize.toLocaleString()} B
            </span>
          </div>

          {/* Live RFC-4180 CSV Payload Preview */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Live CSV Payload Preview
            </div>
            <pre className="w-full max-h-56 overflow-auto p-3 rounded-xl bg-[#090D1A] border border-[#283548] text-[11px] font-mono text-[#94A3B8] leading-relaxed whitespace-pre">
              {csv}
            </pre>
          </div>

          {statusMsg && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#00E676]/15 border border-[#00E676]/40 text-xs font-bold text-[#00E676]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="h-11 rounded-xl bg-[#1E293B] border border-[#283548] hover:border-[#11CDEF] text-xs font-bold text-[#F8FAFC] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-[#11CDEF]" />
              <span>Copy CSV</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              className="h-11 rounded-xl bg-[#1E293B] border border-[#283548] hover:border-[#5E72E4] text-xs font-bold text-[#F8FAFC] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 text-[#5E72E4]" />
              <span>Share CSV</span>
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="h-11 rounded-xl bg-[#11CDEF] hover:bg-[#0EB7D6] text-[#090D1A] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Save .CSV File</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

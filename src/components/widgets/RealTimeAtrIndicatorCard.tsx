import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ChevronDown, ChevronUp, Shield, Zap } from 'lucide-react';
import { QUICK_8_SYMBOLS } from '../../data/seedData';
import { computeRealTimeAtrReport } from '../../engine/argonAnalysisEngine';
import { formatPrice, formatRawPrice, getUnitLabel } from '../../engine/calculations';
import { useArgonStore } from '../../store/useArgonStore';
import { TIMEFRAME_LIST, TIMEFRAME_SPECS, type VolatilityRegime } from '../../types/argon';

function getRegimeStyle(regime: VolatilityRegime) {
  switch (regime) {
    case 'EXTREME_VOLATILITY':
      return 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35';
    case 'ELEVATED_EXPANDING':
      return 'bg-[#FFD700]/15 text-[#FFD700] border-[#FFD700]/35';
    case 'LOW_COMPRESSED':
      return 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/35';
    default:
      return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35';
  }
}

export function RealTimeAtrIndicatorCard() {
  const selectedSymbol = useArgonStore((s) => s.selectedSymbol);
  const setSelectedSymbol = useArgonStore((s) => s.setSelectedSymbol);
  const selectedTimeframe = useArgonStore((s) => s.selectedTimeframe);
  const setSelectedTimeframe = useArgonStore((s) => s.setSelectedTimeframe);
  const atrPeriod = useArgonStore((s) => s.atrPeriod);
  const setAtrPeriod = useArgonStore((s) => s.setAtrPeriod);
  const atrDirection = useArgonStore((s) => s.atrDirection);
  const setAtrDirection = useArgonStore((s) => s.setAtrDirection);
  const selectedAtrMultiplier = useArgonStore((s) => s.selectedAtrMultiplier);
  const setSelectedAtrMultiplier = useArgonStore((s) => s.setSelectedAtrMultiplier);
  const instruments = useArgonStore((s) => s.instruments);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const riskSettings = useArgonStore((s) => s.riskSettings);
  const openPlaceTradeModal = useArgonStore((s) => s.openPlaceTradeModal);

  const [showMtfHorizon, setShowMtfHorizon] = useState(true);
  const sparkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sparkWrapRef = useRef<HTMLDivElement | null>(null);
  const [sparkWidth, setSparkWidth] = useState(460);

  const instrument = useMemo(
    () => instruments.find((i) => i.symbol === selectedSymbol) ?? instruments[0],
    [instruments, selectedSymbol]
  );

  const intervalStr = TIMEFRAME_SPECS[selectedTimeframe].apiInterval;
  const candles = seriesCache[`${instrument.symbol}_${intervalStr}`]?.candles ?? [];

  const report = useMemo(
    () =>
      computeRealTimeAtrReport({
        instrument,
        timeframe: selectedTimeframe,
        period: atrPeriod,
        candles,
        seriesCache,
        riskSettings,
      }),
    [instrument, selectedTimeframe, atrPeriod, candles, seriesCache, riskSettings]
  );

  const selectedBand =
    report.bands.find((b) => b.multiplier === selectedAtrMultiplier) ?? report.bands[1];
  const unitLabel = getUnitLabel(instrument);

  useEffect(() => {
    const el = sparkWrapRef.current;
    if (!el) return;
    const update = () => setSparkWidth(Math.max(220, Math.floor(el.getBoundingClientRect().width)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Draw 68px Canvas True Range Sparkline (last 24 bars + rolling ATR line + dashed reference)
  useEffect(() => {
    const canvas = sparkCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const h = 68;
    const w = sparkWidth;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#090D1A';
    ctx.fillRect(0, 0, w, h);

    const trs = report.trueRangeHistory;
    const atrs = report.atrHistory;
    if (trs.length === 0) return;

    const maxVal = Math.max(...trs, ...atrs, report.currentAtr * 1.25, 1e-6);
    const padX = 8;
    const padY = 8;
    const drawW = w - padX * 2;
    const drawH = h - padY * 2;
    const step = drawW / trs.length;
    const barW = Math.max(3, step * 0.62);
    const valToY = (v: number) => h - padY - (v / maxVal) * drawH;

    // Dashed Reference Line at currentAtr
    const refY = valToY(report.currentAtr);
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, refY);
    ctx.lineTo(w - padX, refY);
    ctx.stroke();
    ctx.restore();

    // True Range Bars
    for (let i = 0; i < trs.length; i++) {
      const tr = trs[i];
      const x = padX + i * step + (step - barW) / 2;
      const y = valToY(tr);
      const barH = Math.max(2, h - padY - y);
      const isLatest = i === trs.length - 1;
      const isElevated = tr > 1.15 * report.currentAtr;
      ctx.fillStyle = isLatest ? '#11CDEF' : isElevated ? '#FFD700' : '#5E72E4';
      ctx.fillRect(x, y, barW, barH);
    }

    // Rolling ATR Line (Cyan)
    if (atrs.length >= 2) {
      ctx.save();
      ctx.strokeStyle = '#11CDEF';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < atrs.length; i++) {
        const x = padX + i * step + step / 2;
        const y = valToY(atrs[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }
  }, [sparkWidth, report]);

  const exhaustionColor =
    report.currentBarExhaustionPct >= 110
      ? 'bg-[#FF3366]'
      : report.currentBarExhaustionPct >= 80
        ? 'bg-[#FFD700]'
        : 'bg-[#11CDEF]';

  const exhaustionTextColor =
    report.currentBarExhaustionPct >= 110
      ? 'text-[#FF3366]'
      : report.currentBarExhaustionPct >= 80
        ? 'text-[#FFD700]'
        : 'text-[#11CDEF]';

  const activeSl = atrDirection === 'BUY' ? selectedBand.longSl : selectedBand.shortSl;
  const activeTp2R = atrDirection === 'BUY' ? selectedBand.longTp2R : selectedBand.shortTp2R;

  return (
    <section className="rounded-xl border border-[#1E283D] bg-[#111827] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#1E283D] bg-[#0F172A]/60 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#11CDEF]/15 border border-[#11CDEF]/30 flex items-center justify-center">
            <Activity className="w-4 h-4 text-[#11CDEF]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold tracking-tight text-[#F8FAFC]">
                Real-Time ATR &amp; Volatility Telemetry
              </h2>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${
                  report.isFallback
                    ? 'bg-[#64748B]/20 text-[#94A3B8] border-[#64748B]/40'
                    : getRegimeStyle(report.regime)
                }`}
              >
                {report.isFallback ? 'AWAITING OHLC' : report.regimeLabel}
              </span>
            </div>
            <p className="text-[11px] text-[#94A3B8]">
              Dynamic Average True Range stop-loss bands &amp; bar exhaustion engine
              {report.isFallback
                ? ` • No ${TIMEFRAME_SPECS[selectedTimeframe].shortLabel} OHLC loaded (no artificial ATR generated)`
                : ' • Verified Twelve Data OHLC'}
            </p>
          </div>
        </div>

        {/* ATR Period Selector */}
        <div className="inline-flex items-center gap-1 rounded-lg bg-[#090D1A] p-0.5 border border-[#1E283D]">
          {([7, 14, 21] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setAtrPeriod(p)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-bold transition-colors ${
                atrPeriod === p ? 'bg-[#5E72E4] text-white' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              ATR({p})
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Quick 8-Asset Bar + Timeframe Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {QUICK_8_SYMBOLS.map((sym) => {
              const active = sym === instrument.symbol;
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => setSelectedSymbol(sym)}
                  className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-mono font-bold border transition-colors ${
                    active
                      ? 'bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/45'
                      : 'bg-[#090D1A] text-[#94A3B8] border-[#1E283D] hover:text-[#F8FAFC]'
                  }`}
                >
                  {sym}
                </button>
              );
            })}
          </div>

          <div className="inline-flex rounded-lg bg-[#090D1A] p-0.5 border border-[#1E283D]">
            {TIMEFRAME_LIST.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setSelectedTimeframe(tf)}
                className={`px-2 py-1 rounded-md text-[11px] font-mono font-bold transition-colors ${
                  selectedTimeframe === tf
                    ? 'bg-[#1E293B] text-[#11CDEF]'
                    : 'text-[#64748B] hover:text-[#F8FAFC]'
                }`}
              >
                {TIMEFRAME_SPECS[tf].shortLabel}
              </button>
            ))}
          </div>
        </div>

        {/* Primary Readout Box */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="col-span-2 sm:col-span-1 rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">
              ATR({report.period}) Value
            </div>
            <div className="font-mono text-lg font-bold text-[#11CDEF] tabular-nums mt-0.5">
              {report.isFallback ? '—' : formatRawPrice(report.currentAtr, instrument.decimalPlaces)}
            </div>
            <div className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
              {report.isFallback ? 'No OHLC' : `${report.currentAtrPips.toFixed(1)} ${unitLabel}`}
            </div>
          </div>

          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">
              % of Mark
            </div>
            <div className="font-mono text-base font-bold text-[#F8FAFC] tabular-nums mt-0.5">
              {report.isFallback ? '—' : `${report.atrPctOfPrice.toFixed(2)}%`}
            </div>
            <div className="text-[11px] text-[#94A3B8]">
              {report.isFallback ? 'Awaiting data' : `Rel ${report.relativeExpansionRatio.toFixed(2)}x`}
            </div>
          </div>

          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">
              5-Bar Δ
            </div>
            <div
              className={`font-mono text-base font-bold tabular-nums mt-0.5 ${
                report.isFallback
                  ? 'text-[#64748B]'
                  : report.atrChangePct >= 0
                    ? 'text-[#FFD700]'
                    : 'text-[#00E676]'
              }`}
            >
              {report.isFallback
                ? '—'
                : `${report.atrChangePct >= 0 ? '+' : ''}${report.atrChangePct.toFixed(1)}%`}
            </div>
            <div className="text-[11px] text-[#94A3B8]">
              {report.isFallback ? '—' : report.atrChangePct >= 0 ? 'Expanding' : 'Cooling'}
            </div>
          </div>

          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">
              Optimal Stop
            </div>
            <div className="font-mono text-base font-bold text-[#FFD700] tabular-nums mt-0.5">
              {report.isFallback ? '—' : `${report.recommendedMultiplier.toFixed(1)}x ATR`}
            </div>
            <div className="text-[11px] text-[#94A3B8]">
              {report.isFallback ? 'Unavailable' : 'Regime tuned'}
            </div>
          </div>

          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">
              Vol Score
            </div>
            <div className="font-mono text-base font-bold text-[#F8FAFC] tabular-nums mt-0.5">
              {report.isFallback ? (
                '—'
              ) : (
                <>
                  {report.volatilityScore}
                  <span className="text-xs text-[#64748B]">/99</span>
                </>
              )}
            </div>
            <div className="text-[11px] text-[#94A3B8]">
              {report.isFallback ? 'No OHLC' : report.regimeLabel}
            </div>
          </div>
        </div>

        {/* Bar Exhaustion Meter + 68px True Range Sparkline */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3 space-y-2.5 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#F8FAFC]">Current Bar Exhaustion Meter</span>
                <span className={`font-mono font-bold tabular-nums ${exhaustionTextColor}`}>
                  {report.currentBarExhaustionPct.toFixed(0)}% of ATR
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[#1E293B] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${exhaustionColor}`}
                  style={{ width: `${Math.min(100, (report.currentBarExhaustionPct / 150) * 100)}%` }}
                />
              </div>
              <div className="flex justify-between text-[10px] font-mono text-[#64748B]">
                <span>&lt;80% Room Left</span>
                <span>80–109% Near Full</span>
                <span>110%+ Exhausted</span>
              </div>
            </div>

            <div className="rounded-md bg-[#111827] border border-[#1E283D] p-2.5 flex items-start gap-2">
              <Shield className="w-3.5 h-3.5 text-[#11CDEF] shrink-0 mt-0.5" />
              <p className="text-[11px] text-[#CBD5E1] leading-relaxed">{report.regimeGuidance}</p>
            </div>
          </div>

          <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#F8FAFC]">
                True Range History (Last 24 Bars)
              </span>
              <div className="flex items-center gap-2 font-mono text-[10px] text-[#94A3B8]">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#FFD700]" />
                  &gt;1.15x
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#11CDEF]" />
                  ATR
                </span>
              </div>
            </div>
            <div ref={sparkWrapRef} className="w-full rounded overflow-hidden border border-[#1E283D]">
              <canvas ref={sparkCanvasRef} className="block w-full" />
            </div>
          </div>
        </div>

        {/* Direction Toggle + 2x2 ATR Multiplier Band Cards */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-[#94A3B8]">
              ATR Dynamic Stop-Loss Bands ({riskSettings.riskPercent}% Risk on $
              {riskSettings.accountBalance.toLocaleString()})
            </span>
            <div className="inline-flex rounded-lg bg-[#090D1A] p-0.5 border border-[#1E283D]">
              <button
                type="button"
                onClick={() => setAtrDirection('BUY')}
                className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                  atrDirection === 'BUY'
                    ? 'bg-[#00E676]/20 text-[#00E676] border border-[#00E676]/40'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                LONG
              </button>
              <button
                type="button"
                onClick={() => setAtrDirection('SELL')}
                className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                  atrDirection === 'SELL'
                    ? 'bg-[#FF3366]/20 text-[#FF3366] border border-[#FF3366]/40'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                SHORT
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {report.bands.map((band) => {
              const isSelected = band.multiplier === selectedBand.multiplier;
              const sl = atrDirection === 'BUY' ? band.longSl : band.shortSl;
              const tp2r = atrDirection === 'BUY' ? band.longTp2R : band.shortTp2R;
              return (
                <button
                  key={band.multiplier}
                  type="button"
                  onClick={() => setSelectedAtrMultiplier(band.multiplier)}
                  className={`text-left rounded-lg border p-3 transition-all ${
                    isSelected
                      ? 'border-[#11CDEF] bg-[#11CDEF]/10 ring-1 ring-[#11CDEF]/30'
                      : 'border-[#1E283D] bg-[#0B1120] hover:border-[#283548]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-xs font-bold text-[#F8FAFC]">{band.label}</span>
                    {band.isOptimal && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-[#FFD700]/15 text-[#FFD700] border border-[#FFD700]/35">
                        OPTIMAL
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5">{band.subtitle}</div>
                  <div className="mt-2.5 space-y-1 font-mono text-[11px] tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-[#94A3B8]">Δ Dist</span>
                      <span className="text-[#F8FAFC]">
                        {band.distancePips.toFixed(1)} {unitLabel}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#94A3B8]">Stop Loss</span>
                      <span className="text-[#FF3366] font-semibold">
                        {formatPrice(sl, instrument.decimalPlaces)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#94A3B8]">1:2 TP</span>
                      <span className="text-[#00E676] font-semibold">
                        {formatPrice(tp2r, instrument.decimalPlaces)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#1E283D]">
                      <span className="text-[#94A3B8]">Rec. Size</span>
                      <span className="text-[#11CDEF] font-bold">
                        {band.recommendedLotSize.toFixed(2)} Lots
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Execution Summary Bar */}
        <div className="rounded-lg border border-[#283548] bg-[#0F172A] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
            <span className="text-[#94A3B8]">
              {atrDirection === 'BUY' ? 'LONG' : 'SHORT'} <strong className="text-[#F8FAFC]">{instrument.symbol}</strong>
            </span>
            <span className="text-[#FF3366]">
              SL: <strong>{formatPrice(activeSl, instrument.decimalPlaces)}</strong>
            </span>
            <span className="text-[#00E676]">
              TP (2R): <strong>{formatPrice(activeTp2R, instrument.decimalPlaces)}</strong>
            </span>
            <span className="text-[#11CDEF]">
              Size: <strong>{selectedBand.recommendedLotSize.toFixed(2)} Lots</strong>
            </span>
          </div>

          <button
            type="button"
            onClick={() =>
              openPlaceTradeModal({
                symbol: instrument.symbol,
                type: atrDirection,
                lotSize: Number(selectedBand.recommendedLotSize.toFixed(2)),
                stopLoss: Number(formatRawPrice(activeSl, instrument.decimalPlaces)),
                takeProfit: Number(formatRawPrice(activeTp2R, instrument.decimalPlaces)),
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-bold transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Use {selectedBand.label} Stop</span>
          </button>
        </div>

        {/* Collapsible 5-Column Multi-Timeframe ATR Horizon */}
        <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowMtfHorizon((v) => !v)}
            className="w-full px-3.5 py-2 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#94A3B8] hover:text-[#F8FAFC]"
          >
            <span>Multi-Timeframe ATR Horizon (5M – 1D)</span>
            {showMtfHorizon ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {showMtfHorizon && (
            <div className="px-3.5 pb-3 pt-1 border-t border-[#1E283D] grid grid-cols-2 sm:grid-cols-5 gap-2">
              {report.mtfHorizon.map((item) => (
                <button
                  key={item.timeframe}
                  type="button"
                  onClick={() => setSelectedTimeframe(item.timeframe)}
                  className={`rounded-md border p-2 text-left transition-colors ${
                    item.timeframe === selectedTimeframe
                      ? 'border-[#11CDEF]/50 bg-[#11CDEF]/10'
                      : 'border-[#1E283D] bg-[#111827] hover:border-[#283548]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-mono">
                    <span className="font-bold text-[#F8FAFC]">
                      {TIMEFRAME_SPECS[item.timeframe].shortLabel}
                    </span>
                    <span className={item.isRealData ? 'text-[#00E676]' : 'text-[#64748B]'}>
                      {item.isRealData ? 'LIVE' : 'EST'}
                    </span>
                  </div>
                  <div className="font-mono text-xs font-bold text-[#11CDEF] tabular-nums mt-1">
                    {formatRawPrice(item.atr, instrument.decimalPlaces)}
                  </div>
                  <div className="font-mono text-[10px] text-[#94A3B8] tabular-nums">
                    {item.atrPips.toFixed(1)} {unitLabel}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

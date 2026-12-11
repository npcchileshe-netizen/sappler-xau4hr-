import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CandlestickChart,
  LineChart,
  Plus,
  RefreshCw,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import { SUPPORTED_METALFLOW_SYMBOLS } from '../../data/seedData';
import { calculateRollingAtr, detectSupportResistance } from '../../engine/argonAnalysisEngine';
import { calculateEMA, formatPrice, formatRawPrice } from '../../engine/calculations';
import { analyzeLiquidity } from '../../engine/intelligence/liquidityEngine';
import { analyzeMarketStructure } from '../../engine/intelligence/marketStructureEngine';
import { analyzeSupportResistance } from '../../engine/intelligence/supportResistanceEngine';
import type { SRZoneType } from '../../engine/intelligence/types';
import { useArgonStore } from '../../store/useArgonStore';
import { TIMEFRAME_LIST, TIMEFRAME_SPECS, type CandleStick } from '../../types/argon';
import { deriveMarketApiStatus } from '../../utils/safeData';
import { formatZambiaCat } from '../../utils/timezone';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import { buildInteractiveChartConclusion } from '../../engine/conclusions/marketConclusions';

interface InteractiveChartCardProps {
  variant?: 'dashboard' | 'analytics';
}

export function InteractiveChartCard({ variant = 'dashboard' }: InteractiveChartCardProps) {
  const selectedSymbol = useArgonStore((s) => s.selectedSymbol);
  const selectedTimeframe = useArgonStore((s) => s.selectedTimeframe);
  const setSelectedTimeframe = useArgonStore((s) => s.setSelectedTimeframe);
  const instruments = useArgonStore((s) => s.instruments);
  const instrumentAvailability = useArgonStore((s) => s.instrumentAvailability);
  const connectionState = useArgonStore((s) => s.connectionState);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const fetchMarketSeries = useArgonStore((s) => s.fetchMarketSeries);
  const openCreateAlertModal = useArgonStore((s) => s.openCreateAlertModal);
  const openPlaceTradeModal = useArgonStore((s) => s.openPlaceTradeModal);
  const manualSRLevels = useArgonStore((s) => s.manualSRLevels);
  const addManualSRLevel = useArgonStore((s) => s.addManualSRLevel);
  const removeManualSRLevel = useArgonStore((s) => s.removeManualSRLevel);

  const chartPreferences = useArgonStore((s) => s.chartPreferences);
  const updateChartPreferences = useArgonStore((s) => s.updateChartPreferences);
  const {
    chartMode,
    showSR,
    showEma,
    showVol,
    showStructure,
    showLiquidity,
    emaFastPeriod,
    emaSlowPeriod,
  } = chartPreferences;
  const setChartMode = (mode: 'CANDLES' | 'LINE') => updateChartPreferences({ chartMode: mode });
  const setShowSR = (updater: boolean | ((prev: boolean) => boolean)) =>
    updateChartPreferences({ showSR: typeof updater === 'function' ? updater(showSR) : updater });
  const setShowEma = (updater: boolean | ((prev: boolean) => boolean)) =>
    updateChartPreferences({ showEma: typeof updater === 'function' ? updater(showEma) : updater });
  const setShowVol = (updater: boolean | ((prev: boolean) => boolean)) =>
    updateChartPreferences({ showVol: typeof updater === 'function' ? updater(showVol) : updater });
  const setShowStructure = (updater: boolean | ((prev: boolean) => boolean)) =>
    updateChartPreferences({
      showStructure: typeof updater === 'function' ? updater(showStructure) : updater,
    });
  const setShowLiquidity = (updater: boolean | ((prev: boolean) => boolean)) =>
    updateChartPreferences({
      showLiquidity: typeof updater === 'function' ? updater(showLiquidity) : updater,
    });
  const [showManualDrawer, setShowManualDrawer] = useState(false);
  const [manualPriceInput, setManualPriceInput] = useState('');
  const [manualTypeInput, setManualTypeInput] = useState<SRZoneType>('SUPPORT');
  const [manualLabelInput, setManualLabelInput] = useState('');
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 640, height: variant === 'analytics' ? 360 : 300 });

  const instrument = useMemo(
    () => instruments.find((i) => i.symbol === selectedSymbol) ?? instruments[0],
    [instruments, selectedSymbol]
  );

  const isMetalflowSupported = SUPPORTED_METALFLOW_SYMBOLS.has(instrument.symbol);
  const availability = instrumentAvailability[instrument.symbol.toUpperCase()];
  const isPlanRestricted =
    availability?.status === 'FORBIDDEN_PLAN_RESTRICTION' ||
    availability?.status === 'FORBIDDEN_OTHER' ||
    availability?.status === 'SYMBOL_ERROR' ||
    (connectionState.primarySymbol === instrument.symbol &&
      (connectionState.status === 'LIMITED_ACCESS' || connectionState.status === 'UNSUPPORTED_SYMBOL'));
  const tfSpec = TIMEFRAME_SPECS[selectedTimeframe];
  const intervalStr = tfSpec.apiInterval;
  const cacheKey = `${instrument.symbol}_${intervalStr}`;
  const cachedSeries = seriesCache[cacheKey];
  const candles: CandleStick[] = cachedSeries?.candles ?? [];
  const activeSourceProvider = cachedSeries?.provider ?? tfSpec.primaryProvider;

  const attemptedAutoFetchKeysRef = useRef<Set<string>>(new Set());

  // Only mark a timeframe as loaded when actual verified candle bars exist in seriesCache
  const isTimeframeVerifiedAvailable = (tfCode: keyof typeof TIMEFRAME_SPECS): boolean => {
    const spec = TIMEFRAME_SPECS[tfCode];
    return (seriesCache[`${instrument.symbol}_${spec.apiInterval}`]?.candles.length ?? 0) > 0;
  };

  // Reset scrub index when asset or timeframe changes
  useEffect(() => {
    setScrubIndex(null);
  }, [selectedSymbol, selectedTimeframe]);

  // Controlled single auto-fetch on mount/selection when series is absent or empty (never loops on failures)
  useEffect(() => {
    if (cachedSeries && cachedSeries.candles.length > 0) {
      attemptedAutoFetchKeysRef.current.delete(cacheKey);
      return;
    }
    if (!attemptedAutoFetchKeysRef.current.has(cacheKey)) {
      attemptedAutoFetchKeysRef.current.add(cacheKey);
      void fetchMarketSeries(instrument.symbol, selectedTimeframe, false);
    }
  }, [cachedSeries, cacheKey, instrument.symbol, selectedTimeframe, fetchMarketSeries]);

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const isDesktop = window.innerWidth >= 768;
      const targetH =
        variant === 'analytics'
          ? isDesktop
            ? 380
            : 260
          : isDesktop
            ? 320
            : 245;
      setCanvasSize({ width: Math.max(260, Math.floor(rect.width)), height: targetH });
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, [variant]);

  const { ema20, ema50, atr14, srLevels } = useMemo(() => {
    const closes = candles.map((c) => c.close);
    const e20 = calculateEMA(closes, emaFastPeriod);
    const e50 = calculateEMA(closes, emaSlowPeriod);
    const atr = calculateRollingAtr(candles, 14).currentAtr;
    // Compute S&R strictly from actual retrieved candles for this symbol & timeframe (never stale hardcoded levels)
    const dynSR = candles.length >= 10 ? detectSupportResistance(candles, instrument) : [];
    return {
      ema20: e20,
      ema50: e50,
      atr14: atr,
      srLevels: dynSR,
    };
  }, [candles, instrument, emaFastPeriod, emaSlowPeriod]);

  const chartConclusion = useMemo(() => {
    const lastClose = candles.length > 0 ? candles[candles.length - 1].close : null;
    const latestEma20 = ema20.length > 0 ? ema20[ema20.length - 1] : null;
    const latestEma50 = ema50.length > 0 ? ema50[ema50.length - 1] : null;
    const nearestSup =
      lastClose !== null
        ? srLevels
            .filter((l) => l.price < lastClose)
            .sort((a, b) => b.price - a.price)[0]?.price ?? null
        : null;
    const nearestRes =
      lastClose !== null
        ? srLevels
            .filter((l) => l.price > lastClose)
            .sort((a, b) => a.price - b.price)[0]?.price ?? null
        : null;

    return buildInteractiveChartConclusion({
      symbol: instrument.symbol,
      timeframe: selectedTimeframe,
      candles,
      ema20: Number.isFinite(latestEma20) ? latestEma20 : null,
      ema50: Number.isFinite(latestEma50) ? latestEma50 : null,
      nearestSupport: nearestSup,
      nearestResistance: nearestRes,
      decimalPlaces: instrument.decimalPlaces,
      isPlanRestricted,
      provider: activeSourceProvider,
    });
  }, [
    instrument.symbol,
    instrument.decimalPlaces,
    selectedTimeframe,
    candles,
    ema20,
    ema50,
    srLevels,
    isPlanRestricted,
    activeSourceProvider,
  ]);

  const chartStructure = useMemo(() => {
    if (!showStructure || candles.length < 15) return null;
    return analyzeMarketStructure({
      symbol: instrument.symbol,
      timeframe: selectedTimeframe,
      candles,
      provider: activeSourceProvider,
      decimalPlaces: instrument.decimalPlaces,
      hasReliableVolumeHint: cachedSeries?.hasReliableVolume,
      instrumentType: cachedSeries?.instrumentType,
    });
  }, [
    showStructure,
    candles,
    instrument.symbol,
    instrument.decimalPlaces,
    selectedTimeframe,
    activeSourceProvider,
    cachedSeries?.hasReliableVolume,
    cachedSeries?.instrumentType,
  ]);

  const symbolManualLevels = useMemo(() => {
    const key = instrument.symbol.trim().toUpperCase();
    return manualSRLevels[key] ?? manualSRLevels[instrument.symbol] ?? [];
  }, [manualSRLevels, instrument.symbol]);

  const chartSR = useMemo(() => {
    if (!showSR || candles.length < 20) return null;
    return analyzeSupportResistance({
      symbol: instrument.symbol,
      timeframe: selectedTimeframe,
      candles,
      provider: activeSourceProvider,
      decimalPlaces: instrument.decimalPlaces,
      swings: chartStructure?.swings,
      manualLevels: symbolManualLevels,
    });
  }, [
    showSR,
    candles,
    instrument.symbol,
    instrument.decimalPlaces,
    selectedTimeframe,
    activeSourceProvider,
    chartStructure?.swings,
    symbolManualLevels,
  ]);

  const chartLiquidity = useMemo(() => {
    if (!showLiquidity || candles.length < 15) return null;
    const d1Cached = seriesCache[`${instrument.symbol}_1day`]?.candles;
    const w1Cached = seriesCache[`${instrument.symbol}_1week`]?.candles;
    return analyzeLiquidity({
      symbol: instrument.symbol,
      primaryTimeframe: selectedTimeframe,
      primaryCandles: candles,
      primaryProvider: activeSourceProvider,
      primarySwings: chartStructure?.swings,
      decimalPlaces: instrument.decimalPlaces,
      d1Candles: d1Cached,
      w1Candles: w1Cached,
    });
  }, [
    showLiquidity,
    candles,
    instrument.symbol,
    instrument.decimalPlaces,
    selectedTimeframe,
    activeSourceProvider,
    chartStructure?.swings,
    seriesCache,
  ]);

  const nearestSupport = useMemo(() => {
    if (chartSR && Array.isArray(chartSR.autoZones) && chartSR.autoZones.length > 0) {
      return chartSR.nearestSupport
        ? { price: chartSR.nearestSupport.centerPrice, band: chartSR.nearestSupport }
        : null;
    }
    const safeLevels = Array.isArray(srLevels) ? srLevels : [];
    const leg = safeLevels
      .filter((l) => l.price <= instrument.currentPrice)
      .sort((a, b) => b.price - a.price)[0];
    return leg ? { price: leg.price, band: null } : null;
  }, [chartSR, srLevels, instrument.currentPrice]);

  const nearestResistance = useMemo(() => {
    if (chartSR && Array.isArray(chartSR.autoZones) && chartSR.autoZones.length > 0) {
      return chartSR.nearestResistance
        ? { price: chartSR.nearestResistance.centerPrice, band: chartSR.nearestResistance }
        : null;
    }
    const safeLevels = Array.isArray(srLevels) ? srLevels : [];
    const leg = safeLevels
      .filter((l) => l.price > instrument.currentPrice)
      .sort((a, b) => a.price - b.price)[0];
    return leg ? { price: leg.price, band: null } : null;
  }, [chartSR, srLevels, instrument.currentPrice]);

  const visibleCandles = useMemo(() => candles.slice(-72), [candles]);
  const visibleOffset = Math.max(0, candles.length - visibleCandles.length);

  const activeIdx =
    scrubIndex !== null && visibleCandles[scrubIndex]
      ? scrubIndex
      : visibleCandles.length > 0
        ? visibleCandles.length - 1
        : -1;
  const activeCandle = activeIdx >= 0 ? visibleCandles[activeIdx] : null;
  const activeGlobalIdx = activeIdx >= 0 ? visibleOffset + activeIdx : -1;
  const activeEma20 = activeGlobalIdx >= 0 ? ema20[activeGlobalIdx] : null;
  const activeEma50 = activeGlobalIdx >= 0 ? ema50[activeGlobalIdx] : null;

  // Layout metrics shared by draw and pointer handlers
  const padLeft = 10;
  const padRight = 68;
  const padTop = 16;
  const padBottom = 26;

  // Draw Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { width, height } = canvasSize;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background
    ctx.fillStyle = '#090D1A';
    ctx.fillRect(0, 0, width, height);

    if (visibleCandles.length === 0) {
      return;
    }

    const plotW = Math.max(10, width - padLeft - padRight);
    const plotH = Math.max(10, height - padTop - padBottom);
    const volH = showVol ? plotH * 0.18 : 0;
    const priceH = plotH - (showVol ? volH + 6 : 0);

    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 0;

    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i];
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      if (c.volume > maxVol) maxVol = c.volume;
      if (showEma) {
        const gIdx = visibleOffset + i;
        if (Number.isFinite(ema20[gIdx])) {
          minP = Math.min(minP, ema20[gIdx]);
          maxP = Math.max(maxP, ema20[gIdx]);
        }
        if (Number.isFinite(ema50[gIdx])) {
          minP = Math.min(minP, ema50[gIdx]);
          maxP = Math.max(maxP, ema50[gIdx]);
        }
      }
    }

    const rawSpan = Math.max(maxP - minP, instrument.currentPrice * 0.001);
    minP -= rawSpan * 0.08;
    maxP += rawSpan * 0.08;
    const span = Math.max(maxP - minP, 1e-6);

    const priceToY = (p: number) => padTop + ((maxP - p) / span) * priceH;
    const stepX = plotW / Math.max(visibleCandles.length, 1);
    const idxToX = (i: number) => padLeft + stepX * i + stepX * 0.5;

    // Horizontal Gridlines & Right Y-Axis Labels
    ctx.strokeStyle = 'rgba(30, 40, 61, 0.75)';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const gridRows = 5;
    for (let r = 0; r <= gridRows; r++) {
      const ratio = r / gridRows;
      const y = padTop + ratio * priceH;
      const pVal = maxP - ratio * span;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();
      ctx.fillText(formatRawPrice(pVal, instrument.decimalPlaces), width - padRight + 6, y);
    }

    // Bottom X-Axis UTC Labels (5 evenly spaced)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const labelCount = Math.min(5, visibleCandles.length);
    for (let k = 0; k < labelCount; k++) {
      const idx =
        labelCount === 1
          ? 0
          : Math.round((k / (labelCount - 1)) * (visibleCandles.length - 1));
      const c = visibleCandles[idx];
      const x = idxToX(idx);
      const d = new Date(c.timestamp);
      const lbl =
        selectedTimeframe === 'D1' || selectedTimeframe === 'W1'
          ? `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`
          : `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
      ctx.fillStyle = '#64748B';
      ctx.fillText(lbl, x, height - padBottom + 8);
    }

    // Volume Histogram (bottom 18%)
    if (showVol && maxVol > 0) {
      const volBaseY = padTop + plotH;
      const barW = Math.max(2, stepX * 0.62);
      for (let i = 0; i < visibleCandles.length; i++) {
        const c = visibleCandles[i];
        const barH = (c.volume / maxVol) * volH;
        const x = idxToX(i) - barW / 2;
        ctx.fillStyle = c.close >= c.open ? 'rgba(0, 230, 118, 0.22)' : 'rgba(255, 51, 102, 0.22)';
        ctx.fillRect(x, volBaseY - barH, barW, barH);
      }
    }

    // Support & Resistance Bounded Auto Zones (Module 2) + Fallback Lines
    if (showSR) {
      if (chartSR && chartSR.autoZones.length > 0) {
        const displayZones = chartSR.autoZones.slice(0, 5);
        for (const z of displayZones) {
          if (z.zoneHigh < minP || z.zoneLow > maxP) continue;
          const yTop = Math.max(padTop, priceToY(z.zoneHigh));
          const yBot = Math.min(padTop + priceH, priceToY(z.zoneLow));
          const bandH = Math.max(3, yBot - yTop);
          const isSup = z.currentType === 'SUPPORT';
          const isBroken = z.status === 'BROKEN';
          const isFlipped = z.status === 'FLIPPED';

          const fillRgba = isBroken
            ? 'rgba(148, 163, 184, 0.08)'
            : isSup
              ? 'rgba(0, 230, 118, 0.11)'
              : 'rgba(255, 51, 102, 0.11)';
          const strokeRgba = isBroken
            ? 'rgba(148, 163, 184, 0.35)'
            : isFlipped
              ? 'rgba(17, 205, 239, 0.65)'
              : isSup
                ? 'rgba(0, 230, 118, 0.52)'
                : 'rgba(255, 51, 102, 0.52)';
          const textColor = isBroken ? '#94A3B8' : isFlipped ? '#11CDEF' : isSup ? '#00E676' : '#FF3366';

          ctx.fillStyle = fillRgba;
          ctx.fillRect(padLeft, yTop, width - padLeft - padRight, bandH);

          ctx.save();
          ctx.strokeStyle = strokeRgba;
          ctx.setLineDash(isBroken ? [2, 4] : [4, 3]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(padLeft, yTop);
          ctx.lineTo(width - padRight, yTop);
          ctx.moveTo(padLeft, yBot);
          ctx.lineTo(width - padRight, yBot);
          ctx.stroke();
          ctx.restore();

          const roleCode = isSup ? 'SUP' : 'RES';
          const tierCode =
            z.strengthLabel === 'KEY_STRUCTURAL'
              ? 'KEY'
              : z.strengthLabel === 'MAJOR'
                ? 'MAJ'
                : z.strengthLabel === 'MODERATE'
                  ? 'MOD'
                  : 'MIN';
          const statusSuffix = isFlipped ? ' FLIP' : isBroken ? ' BRK' : '';
          const tag = `${roleCode} ${tierCode}${statusSuffix}`;
          const tagW = Math.max(46, tag.length * 5.6 + 8);
          const midY = (yTop + yBot) / 2;
          ctx.fillStyle = 'rgba(9, 13, 26, 0.85)';
          ctx.fillRect(padLeft + 4, midY - 7, tagW, 14);
          ctx.fillStyle = textColor;
          ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, padLeft + 8, midY);
        }
      } else {
        for (const lvl of srLevels.slice(0, 4)) {
          if (lvl.price < minP || lvl.price > maxP) continue;
          const y = priceToY(lvl.price);
          const color = lvl.type === 'SUPPORT' ? '#00E676' : '#FF3366';
          ctx.save();
          ctx.strokeStyle = lvl.type === 'SUPPORT' ? 'rgba(0, 230, 118, 0.5)' : 'rgba(255, 51, 102, 0.5)';
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(width - padRight, y);
          ctx.stroke();
          ctx.restore();

          const tag = lvl.type === 'SUPPORT' ? 'SUP' : 'RES';
          ctx.fillStyle = lvl.type === 'SUPPORT' ? 'rgba(0, 230, 118, 0.16)' : 'rgba(255, 51, 102, 0.16)';
          ctx.fillRect(padLeft + 4, y - 8, 28, 15);
          ctx.fillStyle = color;
          ctx.font = 'bold 9px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, padLeft + 8, y);
        }
      }
    }

    // Isolated User Manual S&R Levels (Always preserved independently of Auto S&R)
    for (const ml of symbolManualLevels) {
      if (ml.price < minP || ml.price > maxP) continue;
      const y = priceToY(ml.price);
      const color = ml.type === 'SUPPORT' ? '#FFD700' : '#38BDF8';
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();
      ctx.restore();

      const lbl = `USER ${ml.type === 'SUPPORT' ? 'SUP' : 'RES'}`;
      const lblW = lbl.length * 5.8 + 10;
      ctx.fillStyle = 'rgba(9, 13, 26, 0.9)';
      ctx.fillRect(width - padRight - lblW - 4, y - 7.5, lblW, 15);
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.8;
      ctx.strokeRect(width - padRight - lblW - 4, y - 7.5, lblW, 15);
      ctx.fillStyle = color;
      ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, width - padRight - lblW / 2 - 4, y);
    }

    // EMA 20 & EMA 50 Curves
    if (showEma && visibleCandles.length >= 2) {
      const drawEma = (series: number[], color: string) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < visibleCandles.length; i++) {
          const val = series[visibleOffset + i];
          if (!Number.isFinite(val)) continue;
          const x = idxToX(i);
          const y = priceToY(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
        ctx.restore();
      };
      // EMA 20 (Green) & EMA 50 (Red) per institutional chart standard
      drawEma(ema20, '#00E676');
      drawEma(ema50, '#FF3366');
    }

    // Candles OR Smooth Line Chart
    if (chartMode === 'CANDLES') {
      const bodyW = Math.max(2, Math.min(10, stepX * 0.64));
      for (let i = 0; i < visibleCandles.length; i++) {
        const c = visibleCandles[i];
        const x = idxToX(i);
        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);
        const isBull = c.close >= c.open;
        const color = isBull ? '#00E676' : '#FF3366';

        // Wick
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(x, yHigh);
        ctx.lineTo(x, yLow);
        ctx.stroke();

        // Body
        const top = Math.min(yOpen, yClose);
        const h = Math.max(1.5, Math.abs(yClose - yOpen));
        ctx.fillStyle = color;
        ctx.fillRect(x - bodyW / 2, top, bodyW, h);
      }
    } else {
      // Smooth cubic Bezier line + vertical gradient fill + live halo
      const pts = visibleCandles.map((c, i) => ({ x: idxToX(i), y: priceToY(c.close) }));
      const isUp =
        visibleCandles[visibleCandles.length - 1].close >= visibleCandles[0].open;
      const lineColor = isUp ? '#00E676' : '#11CDEF';

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 0; i < pts.length - 1; i++) {
        const curr = pts[i];
        const next = pts[i + 1];
        const cx = (curr.x + next.x) / 2;
        ctx.bezierCurveTo(cx, curr.y, cx, next.y, next.x, next.y);
      }
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Area fill
      ctx.lineTo(pts[pts.length - 1].x, padTop + priceH);
      ctx.lineTo(pts[0].x, padTop + priceH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padTop, 0, padTop + priceH);
      grad.addColorStop(0, isUp ? 'rgba(0, 230, 118, 0.24)' : 'rgba(17, 205, 239, 0.24)');
      grad.addColorStop(1, 'rgba(9, 13, 26, 0.0)');
      ctx.fillStyle = grad;
      ctx.fill();

      // Live dot + outer halo on last point
      const lastPt = pts[pts.length - 1];
      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = isUp ? 'rgba(0, 230, 118, 0.22)' : 'rgba(17, 205, 239, 0.22)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = lineColor;
      ctx.fill();
      ctx.restore();
    }

    // Optional Confirmed Market Structure Overlay (HH/HL/LH/LL pivots & latest BOS/CHoCH)
    if (showStructure && chartStructure) {
      const tsToVisibleIdx = new Map<number, number>();
      for (let i = 0; i < visibleCandles.length; i++) {
        tsToVisibleIdx.set(visibleCandles[i].timestamp, i);
      }

      // Latest Confirmed BOS / CHoCH reference line
      const latestEv = chartStructure.latestEvent;
      if (latestEv && latestEv.brokenPrice >= minP && latestEv.brokenPrice <= maxP) {
        const yEv = priceToY(latestEv.brokenPrice);
        const isChoch = latestEv.type.startsWith('CHOCH');
        const evColor = isChoch ? '#FFD700' : '#11CDEF';
        ctx.save();
        ctx.strokeStyle = isChoch ? 'rgba(255, 215, 0, 0.7)' : 'rgba(17, 205, 239, 0.7)';
        ctx.setLineDash([5, 3]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(padLeft, yEv);
        ctx.lineTo(width - padRight, yEv);
        ctx.stroke();
        ctx.restore();

        const shortTag = latestEv.type.replace('_BULLISH', '+').replace('_BEARISH', '-');
        ctx.fillStyle = isChoch ? 'rgba(255, 215, 0, 0.18)' : 'rgba(17, 205, 239, 0.18)';
        ctx.fillRect(width - padRight - 58, yEv - 8, 54, 15);
        ctx.fillStyle = evColor;
        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(shortTag, width - padRight - 31, yEv);
      }

      // Confirmed Swing Pivot Tags (strictly closed/confirmed pivots only)
      ctx.font = 'bold 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const sw of chartStructure.swings) {
        const visIdx = tsToVisibleIdx.get(sw.timestamp);
        if (visIdx === undefined) continue;
        const x = idxToX(visIdx);
        const isHigh = sw.side === 'HIGH';
        const rawY = priceToY(sw.price);
        const labelY = isHigh
          ? Math.max(padTop + 7, rawY - 11)
          : Math.min(padTop + priceH - 7, rawY + 11);
        const shortLbl =
          sw.classification === 'INITIAL_HIGH'
            ? 'SH'
            : sw.classification === 'INITIAL_LOW'
              ? 'SL'
              : sw.classification;
        const color =
          sw.classification === 'HH' || sw.classification === 'HL'
            ? '#00E676'
            : sw.classification === 'LH' || sw.classification === 'LL'
              ? '#FF3366'
              : '#CBD5E1';

        ctx.fillStyle = 'rgba(9, 13, 26, 0.82)';
        ctx.fillRect(x - 11, labelY - 6, 22, 12);
        ctx.fillStyle = color;
        ctx.fillText(shortLbl, x, labelY);
      }
    }

    // Optional Liquidity Overlay (Inferred BSL/SSL/EQH/EQL pools & Completed PDH/PDL)
    if (showLiquidity && chartLiquidity && Array.isArray(chartLiquidity.pools)) {
      const livePools = chartLiquidity.pools
        .filter(
          (p) =>
            (p.status === 'ACTIVE' ||
              p.status === 'TESTED' ||
              p.status === 'SWEEP_CANDIDATE' ||
              p.status === 'BREAK_CANDIDATE') &&
            p.price >= minP &&
            p.price <= maxP
        )
        .sort((a, b) => a.distanceAtr - b.distanceAtr)
        .slice(0, 6);

      for (const pool of livePools) {
        const y = priceToY(pool.price);
        const isBsl = pool.side === 'BSL';
        const isCandidate = pool.status === 'SWEEP_CANDIDATE';
        const isBreakCand = pool.status === 'BREAK_CANDIDATE';
        const lineColor = isCandidate
          ? 'rgba(255, 215, 0, 0.85)'
          : isBreakCand
            ? 'rgba(56, 189, 248, 0.85)'
            : isBsl
              ? 'rgba(245, 158, 11, 0.72)'
              : 'rgba(45, 212, 191, 0.72)';
        const textColor = isCandidate
          ? '#FFD700'
          : isBreakCand
            ? '#38BDF8'
            : isBsl
              ? '#FBBF24'
              : '#2DD4BF';

        ctx.save();
        ctx.strokeStyle = lineColor;
        ctx.setLineDash(pool.kind === 'EQH' || pool.kind === 'EQL' ? [6, 3] : [3, 4]);
        ctx.lineWidth = pool.kind === 'EQH' || pool.kind === 'EQL' ? 1.5 : 1.1;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(width - padRight, y);
        ctx.stroke();
        ctx.restore();

        const tag = `${pool.kind}${isCandidate ? '?' : isBreakCand ? '!' : ''}`;
        ctx.fillStyle = 'rgba(9, 13, 26, 0.88)';
        ctx.fillRect(padLeft + 4, y - 7, 38, 13);
        ctx.fillStyle = textColor;
        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, padLeft + 7, y);
      }

      // Plot PDH & PDL strictly from completed D1 candle if loaded and in visible price window
      if (chartLiquidity.previousDay.status === 'LOADED') {
        const pdLevels: Array<{ label: string; price: number | null }> = [
          { label: 'PDH', price: chartLiquidity.previousDay.high },
          { label: 'PDL', price: chartLiquidity.previousDay.low },
        ];
        for (const item of pdLevels) {
          if (item.price === null || item.price < minP || item.price > maxP) continue;
          const y = priceToY(item.price);
          ctx.save();
          ctx.strokeStyle = 'rgba(167, 139, 250, 0.75)';
          ctx.setLineDash([2, 3]);
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(width - padRight, y);
          ctx.stroke();
          ctx.restore();

          ctx.fillStyle = 'rgba(167, 139, 250, 0.18)';
          ctx.fillRect(width - padRight - 36, y - 7, 32, 13);
          ctx.fillStyle = '#C4B5FD';
          ctx.font = 'bold 9px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(item.label, width - padRight - 20, y);
        }
      }
    }

    // Current Live Price Tag on Right Axis
    const lastCandle = visibleCandles[visibleCandles.length - 1];
    const lastY = priceToY(lastCandle.close);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(width - padRight + 2, lastY - 9, padRight - 4, 18);
    ctx.strokeStyle = '#5E72E4';
    ctx.lineWidth = 1;
    ctx.strokeRect(width - padRight + 2, lastY - 9, padRight - 4, 18);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatRawPrice(lastCandle.close, instrument.decimalPlaces), width - padRight + 6, lastY);

    // Interactive Crosshair on Scrub
    if (scrubIndex !== null && visibleCandles[scrubIndex]) {
      const c = visibleCandles[scrubIndex];
      const cx = idxToX(scrubIndex);
      const cy = priceToY(c.close);

      ctx.save();
      ctx.strokeStyle = '#38BDF8';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, padTop);
      ctx.lineTo(cx, padTop + plotH);
      ctx.moveTo(padLeft, cy);
      ctx.lineTo(width - padRight, cy);
      ctx.stroke();
      ctx.restore();

      // Crosshair dot
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#38BDF8';
      ctx.fill();

      // Right-axis Crosshair Callout Pill
      ctx.fillStyle = '#38BDF8';
      ctx.fillRect(width - padRight + 2, cy - 9, padRight - 4, 18);
      ctx.fillStyle = '#090D1A';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatRawPrice(c.close, instrument.decimalPlaces), width - padRight + 6, cy);
    }
  }, [
    canvasSize,
    visibleCandles,
    visibleOffset,
    ema20,
    ema50,
    srLevels,
    chartSR,
    symbolManualLevels,
    showSR,
    showEma,
    showVol,
    showStructure,
    chartStructure,
    showLiquidity,
    chartLiquidity,
    chartMode,
    scrubIndex,
    instrument.currentPrice,
    instrument.decimalPlaces,
    selectedTimeframe,
  ]);

  const computeIdxFromPointer = (clientX: number): number | null => {
    const canvas = canvasRef.current;
    if (!canvas || visibleCandles.length === 0) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const plotW = Math.max(10, canvasSize.width - padLeft - padRight);
    const rel = (x - padLeft) / plotW;
    if (rel < 0 || rel > 1) return null;
    return Math.min(visibleCandles.length - 1, Math.max(0, Math.floor(rel * visibleCandles.length)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const idx = computeIdxFromPointer(e.clientX);
    if (idx === null) return;
    if (scrubIndex === idx) {
      setScrubIndex(null);
      setIsDragging(false);
    } else {
      setScrubIndex(idx);
      setIsDragging(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' || isDragging) {
      const idx = computeIdxFromPointer(e.clientX);
      if (idx !== null) setScrubIndex(idx);
    }
  };

  const handlePointerUp = () => {
    setIsDragging(false);
  };

  const handlePointerLeave = () => {
    setIsDragging(false);
    setScrubIndex(null);
  };

  const showFeedDiagnostic =
    connectionState.primarySymbol === instrument.symbol &&
    (connectionState.status === 'MISSING_KEY' ||
      connectionState.status === 'LIMITED_ACCESS' ||
      connectionState.status === 'UNSUPPORTED_SYMBOL' ||
      connectionState.status === 'RATE_LIMITED' ||
      connectionState.status === 'ERROR');

  const apiStatus = deriveMarketApiStatus(
    connectionState,
    seriesCache ?? {},
    instrument.symbol,
    selectedTimeframe
  );
  const freshnessLabel = apiStatus.operationalLabel;
  const verifiedDisplayPrice =
    candles.length > 0
      ? candles[candles.length - 1].close
      : !instrument.isSeedPlaceholder && Number.isFinite(instrument.currentPrice) && instrument.currentPrice > 0
        ? instrument.currentPrice
        : null;

  return (
    <div className="rounded-xl border border-[#1E283D] bg-[#111827] overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-4 py-2.5 border-b border-[#1E283D] bg-[#0F172A]/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-mono text-sm font-bold text-[#F8FAFC]">{instrument.symbol}</span>
          {isPlanRestricted && candles.length === 0 ? (
            <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase bg-[#FFD700]/15 text-[#FFD700] border border-[#FFD700]/35">
              PLAN RESTRICTED
            </span>
          ) : (
            <>
              <span className="font-mono text-sm font-bold text-[#F8FAFC] tabular-nums">
                {verifiedDisplayPrice !== null
                  ? formatPrice(verifiedDisplayPrice, instrument.decimalPlaces)
                  : '—'}
              </span>
              {instrument.hasVerifiedDailyChange && (
                <span
                  className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-bold tabular-nums ${
                    instrument.changePercent24h >= 0
                      ? 'bg-[#00E676]/15 text-[#00E676]'
                      : 'bg-[#FF3366]/15 text-[#FF3366]'
                  }`}
                >
                  {instrument.changePercent24h >= 0 ? '+' : ''}
                  {instrument.changePercent24h.toFixed(2)}%
                </span>
              )}
            </>
          )}
          <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider bg-[#1E293B] text-[#CBD5E1] border border-[#283548]">
            <Activity className="w-3 h-3 text-[#11CDEF]" />
            <span>{activeSourceProvider}</span>
            {cachedSeries && candles.length > 0 && (
              <span className="text-[#94A3B8]">• {candles.length} {selectedTimeframe}</span>
            )}
            <span
              className={`ml-1 px-1.5 py-0.5 rounded text-[9px] font-bold ${
                freshnessLabel === 'LIVE DATA'
                  ? 'bg-[#00E676]/15 text-[#00E676]'
                  : freshnessLabel === 'CONNECTION ERROR'
                    ? 'bg-[#FF3366]/15 text-[#FF3366]'
                    : freshnessLabel === 'HISTORICAL DATA'
                      ? 'bg-[#11CDEF]/15 text-[#11CDEF]'
                      : 'bg-[#FFD700]/15 text-[#FFD700]'
              }`}
            >
              {freshnessLabel}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Timeframe Pills */}
          <div className="inline-flex rounded-lg bg-[#090D1A] p-0.5 border border-[#1E283D]">
            {TIMEFRAME_LIST.map((tf) => {
              const active = selectedTimeframe === tf;
              const spec = TIMEFRAME_SPECS[tf];
              const verified = isTimeframeVerifiedAvailable(tf);
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setSelectedTimeframe(tf)}
                  title={`${spec.label} (${spec.primaryProvider}) — ${spec.analyticalPurpose}${verified ? ' [Verified Real Data]' : ' [Click to query provider]'}`}
                  className={`px-2 py-1 rounded-md text-[11px] font-mono font-bold transition-colors ${
                    active
                      ? 'bg-[#5E72E4] text-white'
                      : verified
                        ? 'text-[#00E676] hover:text-[#F8FAFC]'
                        : 'text-[#64748B] hover:text-[#94A3B8]'
                  }`}
                >
                  {spec.shortLabel}
                </button>
              );
            })}
          </div>

          {/* Chart Mode Toggle */}
          <div className="inline-flex rounded-lg bg-[#090D1A] p-0.5 border border-[#1E283D]">
            <button
              type="button"
              onClick={() => setChartMode('CANDLES')}
              title="Candlestick Chart"
              className={`p-1.5 rounded-md transition-colors ${
                chartMode === 'CANDLES' ? 'bg-[#1E293B] text-[#11CDEF]' : 'text-[#64748B] hover:text-[#F8FAFC]'
              }`}
            >
              <CandlestickChart className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setChartMode('LINE')}
              title="Smooth Area Line"
              className={`p-1.5 rounded-md transition-colors ${
                chartMode === 'LINE' ? 'bg-[#1E293B] text-[#11CDEF]' : 'text-[#64748B] hover:text-[#F8FAFC]'
              }`}
            >
              <LineChart className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Overlay Toggles */}
          <div className="inline-flex items-center gap-1">
            {[
              { label: 'S&R', active: showSR, toggle: () => setShowSR((v) => !v), activeColor: 'text-[#00E676] border-[#00E676]/40 bg-[#00E676]/10' },
              { label: 'EMA', active: showEma, toggle: () => setShowEma((v) => !v), activeColor: 'text-[#11CDEF] border-[#11CDEF]/40 bg-[#11CDEF]/10' },
              { label: 'VOL', active: showVol, toggle: () => setShowVol((v) => !v), activeColor: 'text-[#8965E0] border-[#8965E0]/40 bg-[#8965E0]/10' },
              { label: 'STRUCT', active: showStructure, toggle: () => setShowStructure((v) => !v), activeColor: 'text-[#FFD700] border-[#FFD700]/40 bg-[#FFD700]/10' },
              { label: 'LIQ', active: showLiquidity, toggle: () => setShowLiquidity((v) => !v), activeColor: 'text-[#FBBF24] border-[#F59E0B]/40 bg-[#F59E0B]/10' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.toggle}
                className={`px-2 py-1 rounded text-[10px] font-mono font-bold border transition-colors ${
                  item.active
                    ? item.activeColor
                    : 'text-[#64748B] border-[#1E283D] bg-[#090D1A] hover:text-[#94A3B8]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void fetchMarketSeries(instrument.symbol, selectedTimeframe, true)}
            title={`Refresh ${activeSourceProvider} ${tfSpec.shortLabel} Series`}
            className="p-1.5 rounded-lg border border-[#283548] bg-[#1E293B] text-[#94A3B8] hover:text-[#11CDEF] transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${connectionState.isRefreshing ? 'animate-spin text-[#11CDEF]' : ''}`} />
          </button>
        </div>
      </div>

      {/* Diagnostic Banner (Never fabricates candles on failure) */}
      {showFeedDiagnostic && (
        <div className="px-4 py-2.5 bg-[#FF3366]/10 border-b border-[#FF3366]/30 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-[#FCA5A5]">
            <AlertTriangle className="w-4 h-4 text-[#FF3366] shrink-0" />
            <span>
              <strong className="text-[#F8FAFC]">{connectionState.provider} • {connectionState.status}:</strong>{' '}
              {connectionState.errorMessage ||
                'Market data feed temporarily unavailable. Configure METALFLOW_API_KEY and TWELVE_DATA_API_KEY in server secrets.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void fetchMarketSeries(instrument.symbol, selectedTimeframe, true)}
            className="px-2.5 py-1 rounded bg-[#FF3366] hover:bg-[#E11D48] text-white text-[11px] font-bold"
          >
            Retry Feed
          </button>
        </div>
      )}

      {cachedSeries?.fallbackUsed && cachedSeries.fallbackReason && (
        <div className="px-4 py-2 bg-[#11CDEF]/10 border-b border-[#11CDEF]/25 flex items-center gap-2 text-xs text-[#BAE6FD]">
          <Activity className="w-3.5 h-3.5 text-[#11CDEF] shrink-0" />
          <span>{cachedSeries.fallbackReason}</span>
        </div>
      )}

      {/* OHLC + EMA + ATR Telemetry Row */}
      <div className="px-4 py-2 border-b border-[#1E283D]/70 bg-[#0B1120] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[#64748B]">
            O <strong className="text-[#F8FAFC]">{activeCandle ? formatRawPrice(activeCandle.open, instrument.decimalPlaces) : '—'}</strong>
          </span>
          <span className="text-[#64748B]">
            H <strong className="text-[#00E676]">{activeCandle ? formatRawPrice(activeCandle.high, instrument.decimalPlaces) : '—'}</strong>
          </span>
          <span className="text-[#64748B]">
            L <strong className="text-[#FF3366]">{activeCandle ? formatRawPrice(activeCandle.low, instrument.decimalPlaces) : '—'}</strong>
          </span>
          <span className="text-[#64748B]">
            C <strong className="text-[#F8FAFC]">{activeCandle ? formatRawPrice(activeCandle.close, instrument.decimalPlaces) : '—'}</strong>
          </span>
          <span className="text-[#64748B]">
            Prev{' '}
            <strong className="text-[#94A3B8]">
              {activeCandle?.previousClose != null
                ? formatRawPrice(activeCandle.previousClose, instrument.decimalPlaces)
                : !isPlanRestricted && instrument.previousClose
                  ? formatRawPrice(instrument.previousClose, instrument.decimalPlaces)
                  : '—'}
            </strong>
          </span>
          {showVol && activeCandle && (
            <span className="text-[#8965E0]">
              Vol:{' '}
              {cachedSeries?.hasReliableVolume
                ? Math.round(activeCandle.volume).toLocaleString()
                : 'N/A (Spot)'}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[#00E676]">
            EMA20:{' '}
            {activeEma20 !== null && Number.isFinite(activeEma20)
              ? formatRawPrice(activeEma20, instrument.decimalPlaces)
              : '—'}
          </span>
          <span className="text-[#FF3366]">
            EMA50:{' '}
            {activeEma50 !== null && Number.isFinite(activeEma50)
              ? formatRawPrice(activeEma50, instrument.decimalPlaces)
              : '—'}
          </span>
          <span className="text-[#FFD700]">
            ATR(14): {atr14 > 0 ? formatRawPrice(atr14, instrument.decimalPlaces) : '—'}
          </span>
          {activeCandle?.datetimeUtc && (
            <span
              className="text-[#94A3B8]"
              title={
                activeCandle.isComplete === false &&
                (selectedTimeframe === 'D1' || activeCandle.timestamp > Date.now())
                  ? 'Exact provider session date preserved from Twelve Data (FX/Metals daily rollover creates next session date while live).'
                  : 'Exact candle timestamp in UTC & Zambia CAT (UTC+2).'
              }
            >
              {activeCandle.datetimeUtc} UTC ({formatZambiaCat(activeCandle.timestamp, false)})
              {' '}
              <span
                className={`px-1.5 py-0.5 rounded font-bold ${
                  activeCandle.isComplete === false
                    ? 'bg-[#FFD700]/15 text-[#FFD700]'
                    : 'bg-[#00E676]/15 text-[#00E676]'
                }`}
              >
                {activeCandle.isComplete === false
                  ? selectedTimeframe === 'D1' || activeCandle.timestamp > Date.now()
                    ? 'FORMING (ACTIVE SESSION)'
                    : 'FORMING CANDLE'
                  : 'COMPLETED (CLOSED)'}
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Canvas Container */}
      <div ref={containerRef} className="relative w-full bg-[#090D1A]">
        {visibleCandles.length > 0 ? (
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerLeave}
            className="block w-full cursor-crosshair select-none"
            style={{ touchAction: isDragging ? 'none' : 'pan-y' }}
          />
        ) : (
          <div
            className="flex flex-col items-center justify-center text-center px-6 py-12 text-xs text-[#94A3B8]"
            style={{ minHeight: variant === 'analytics' ? 260 : 245 }}
          >
            <CandlestickChart className="w-8 h-8 text-[#283548] mb-2" />
            <p className="font-semibold text-[#F8FAFC]">
              {connectionState.isRefreshing
                ? `Loading real ${instrument.symbol} (${tfSpec.shortLabel}) candles from ${tfSpec.primaryProvider}...`
                : `${instrument.symbol} ${tfSpec.shortLabel} (${tfSpec.label}) Candles Unavailable (${tfSpec.primaryProvider})`}
            </p>
            <p className="text-[11px] text-[#94A3B8] mt-1.5 max-w-lg leading-relaxed">
              {connectionState.errorMessage
                ? connectionState.errorMessage
                : `${tfSpec.primaryProvider} did not return ${tfSpec.shortLabel} OHLC bars for ${instrument.symbol}. Sappler never fabricates replacement candles or substitutes Daily bars for intraday timeframes.`}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void fetchMarketSeries(instrument.symbol, selectedTimeframe, true)}
                className="px-3 py-1.5 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#11CDEF]/50 text-[#F8FAFC] text-[11px] font-bold transition-colors"
              >
                Retry {tfSpec.shortLabel} ({tfSpec.primaryProvider})
              </button>
              {isMetalflowSupported && selectedTimeframe !== 'D1' && (
                <button
                  type="button"
                  onClick={() => setSelectedTimeframe('D1')}
                  className="px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-[11px] font-bold transition-colors"
                >
                  Switch to 1D (Twelve Data)
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer with Nearest SUP / RES + Manual Level Controls + Action CTAs */}
      <div className="px-4 py-2.5 border-t border-[#1E283D] bg-[#0F172A]/60 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase text-[#00E676]">SUP</span>
            <span className="text-[#F8FAFC] font-semibold">
              {nearestSupport
                ? nearestSupport.band
                  ? `${formatRawPrice(nearestSupport.band.zoneLow, instrument.decimalPlaces)}–${formatRawPrice(nearestSupport.band.zoneHigh, instrument.decimalPlaces)}`
                  : formatPrice(nearestSupport.price, instrument.decimalPlaces)
                : chartSR?.downsideDiscoveryEmpty
                  ? 'None in window'
                  : '—'}
            </span>
          </div>
          <span className="text-[#283548]">|</span>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase text-[#FF3366]">RES</span>
            <span className="text-[#F8FAFC] font-semibold">
              {nearestResistance
                ? nearestResistance.band
                  ? `${formatRawPrice(nearestResistance.band.zoneLow, instrument.decimalPlaces)}–${formatRawPrice(nearestResistance.band.zoneHigh, instrument.decimalPlaces)}`
                  : formatPrice(nearestResistance.price, instrument.decimalPlaces)
                : chartSR?.overheadDiscoveryEmpty
                  ? 'Price Discovery'
                  : '—'}
            </span>
          </div>
          {cachedSeries && (
            <>
              <span className="text-[#283548] hidden sm:inline">|</span>
              <span className="text-[11px] text-[#64748B] hidden sm:inline">
                Synced {cachedSeries.fetchedAtUtc} UTC
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setShowManualDrawer((v) => !v);
              if (!manualPriceInput && instrument.currentPrice > 0) {
                setManualPriceInput(instrument.currentPrice.toFixed(instrument.decimalPlaces));
              }
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
              showManualDrawer || symbolManualLevels.length > 0
                ? 'border-[#FFD700]/45 bg-[#FFD700]/10 text-[#FFD700]'
                : 'border-[#283548] bg-[#1E293B] text-[#CBD5E1] hover:border-[#FFD700]/40'
            }`}
            title="Manage isolated user manual S&R levels (preserved across refreshes and TF/symbol switches)"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Manual ({symbolManualLevels.length})</span>
          </button>
          <button
            type="button"
            onClick={() =>
              openCreateAlertModal({
                symbol: instrument.symbol,
                targetPrice: nearestResistance?.price ?? instrument.currentPrice,
                condition: 'PRICE_ABOVE',
                note: `Chart surveillance level for ${instrument.symbol}`,
              })
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#11CDEF]/50 text-[#F8FAFC] text-[11px] font-semibold transition-colors"
          >
            <Bell className="w-3.5 h-3.5 text-[#11CDEF]" />
            <span>Set Alert</span>
          </button>
          <button
            type="button"
            onClick={() =>
              openPlaceTradeModal({
                symbol: instrument.symbol,
                type: 'BUY',
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-[11px] font-bold transition-colors"
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            <span>Trade</span>
          </button>
        </div>
      </div>

      {/* Compact Inline Manual User S&R Drawer (Strictly Isolated from Auto S&R) */}
      {showManualDrawer && (
        <div className="px-4 py-2.5 border-t border-[#1E283D] bg-[#0B1120] space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-bold uppercase text-[#FFD700]">
              User Manual S&amp;R Levels — {instrument.symbol} (Isolated &amp; Persisted)
            </span>
            <button
              type="button"
              onClick={() => setShowManualDrawer(false)}
              className="text-[#64748B] hover:text-[#F8FAFC]"
              title="Close Manual S&R Drawer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number(manualPriceInput);
              if (!Number.isFinite(parsed) || parsed <= 0) return;
              addManualSRLevel({
                symbol: instrument.symbol,
                price: parsed,
                type: manualTypeInput,
                label: manualLabelInput.trim() || undefined,
              });
              setManualLabelInput('');
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="number"
              step="any"
              value={manualPriceInput}
              onChange={(e) => setManualPriceInput(e.target.value)}
              placeholder={`Price (${formatRawPrice(instrument.currentPrice, instrument.decimalPlaces)})`}
              className="w-32 px-2 py-1 rounded bg-[#090D1A] border border-[#283548] text-[#F8FAFC] font-mono text-[11px] focus:outline-none focus:border-[#FFD700]"
            />
            <select
              value={manualTypeInput}
              onChange={(e) => setManualTypeInput(e.target.value as SRZoneType)}
              className="px-2 py-1 rounded bg-[#090D1A] border border-[#283548] text-[#F8FAFC] font-mono text-[11px]"
            >
              <option value="SUPPORT">SUPPORT</option>
              <option value="RESISTANCE">RESISTANCE</option>
            </select>
            <input
              type="text"
              maxLength={48}
              value={manualLabelInput}
              onChange={(e) => setManualLabelInput(e.target.value)}
              placeholder="Optional label (e.g. Weekly Pivot)"
              className="flex-1 min-w-[140px] px-2 py-1 rounded bg-[#090D1A] border border-[#283548] text-[#F8FAFC] text-[11px] focus:outline-none focus:border-[#FFD700]"
            />
            <button
              type="submit"
              className="px-2.5 py-1 rounded bg-[#FFD700]/20 hover:bg-[#FFD700]/30 border border-[#FFD700]/50 text-[#FFD700] font-mono text-[11px] font-bold"
            >
              Add Level
            </button>
          </form>
          {symbolManualLevels.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {symbolManualLevels.map((lvl) => (
                <span
                  key={lvl.id}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#111827] border border-[#283548] font-mono text-[10px]"
                >
                  <span className={lvl.type === 'SUPPORT' ? 'text-[#FFD700]' : 'text-[#38BDF8]'}>
                    {lvl.type === 'SUPPORT' ? 'SUP' : 'RES'}
                  </span>
                  <strong className="text-[#F8FAFC]">
                    {formatRawPrice(lvl.price, instrument.decimalPlaces)}
                  </strong>
                  <span className="text-[#94A3B8]">{lvl.label}</span>
                  <button
                    type="button"
                    onClick={() => removeManualSRLevel(instrument.symbol, lvl.id)}
                    className="text-[#64748B] hover:text-[#FF3366]"
                    title="Delete manual level"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Plain-English Interactive Chart Interpretation */}
      <div className="px-3.5 py-2.5 border-t border-[#1E283D] bg-[#0B1120]/60">
        <ModuleConclusionBar conclusion={chartConclusion} compact />
      </div>
    </div>
  );
}

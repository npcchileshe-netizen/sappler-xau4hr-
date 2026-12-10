import { useMemo, useState } from 'react';
import { BarChart3, Flame, Grid, LayoutGrid, ShoppingCart, Star, Zap } from 'lucide-react';
import { generateAssetHeatmap, getHeatmapCellBg } from '../../engine/argonAnalysisEngine';
import { formatPrice } from '../../engine/calculations';
import { useArgonStore } from '../../store/useArgonStore';
import { TIMEFRAME_LIST, TIMEFRAME_SPECS, type TimeframeCode } from '../../types/argon';

type HeatmapFilter = 'ALL' | 'VOLATILE' | 'METALS' | 'FOREX' | 'BONDS';

export function AssetPerformanceHeatmap() {
  const instruments = useArgonStore((s) => s.instruments);
  const instrumentAvailability = useArgonStore((s) => s.instrumentAvailability);
  const seriesCache = useArgonStore((s) => s.seriesCache);
  const setSelectedSymbol = useArgonStore((s) => s.setSelectedSymbol);
  const setSelectedTimeframe = useArgonStore((s) => s.setSelectedTimeframe);
  const setActiveScreen = useArgonStore((s) => s.setActiveScreen);
  const openPlaceTradeModal = useArgonStore((s) => s.openPlaceTradeModal);

  const isSymbolRestricted = (sym: string) => {
    const st = instrumentAvailability[sym.toUpperCase()]?.status;
    return st === 'FORBIDDEN_PLAN_RESTRICTION' || st === 'FORBIDDEN_OTHER' || st === 'SYMBOL_ERROR';
  };

  const [viewMode, setViewMode] = useState<'MATRIX' | 'BLOCKS'>('MATRIX');
  const [filter, setFilter] = useState<HeatmapFilter>('ALL');
  const [inspectedSymbol, setInspectedSymbol] = useState<string>('XAU/USD');
  const [inspectedTf, setInspectedTf] = useState<TimeframeCode>('H4');

  const allRows = useMemo(() => {
    const generated = generateAssetHeatmap(
      Array.isArray(instruments) ? instruments : [],
      seriesCache ?? {}
    );
    return Array.isArray(generated) ? generated : [];
  }, [instruments, seriesCache]);

  const top3Spotlight = useMemo(() => (Array.isArray(allRows) ? allRows.slice(0, 3) : []), [allRows]);

  const filteredRows = useMemo(() => {
    const safeRows = Array.isArray(allRows) ? allRows : [];
    switch (filter) {
      case 'VOLATILE':
        return safeRows.filter((r) => r.avgVolScore >= 58 || r.confluenceScore >= 68);
      case 'METALS':
        return safeRows.filter((r) => r.instrument.category === 'METALS');
      case 'FOREX':
        return safeRows.filter((r) => r.instrument.category === 'FOREX');
      case 'BONDS':
        return safeRows.filter((r) => r.instrument.category === 'BONDS');
      default:
        return safeRows;
    }
  }, [allRows, filter]);

  const inspectedRow =
    allRows.find((r) => r.instrument.symbol === inspectedSymbol) ?? allRows[0];
  const inspectedCell = inspectedRow?.cells[inspectedTf];

  const handleOpenChart = (symbol: string, tf: TimeframeCode) => {
    setSelectedSymbol(symbol);
    setSelectedTimeframe(tf);
    setActiveScreen('ANALYTICS');
  };

  const handleTrade = (symbol: string, weightedMomentum: number) => {
    openPlaceTradeModal({
      symbol,
      type: weightedMomentum >= 0 ? 'BUY' : 'SELL',
    });
  };

  const filterChips: Array<{ id: HeatmapFilter; label: string }> = [
    { id: 'ALL', label: 'All Assets' },
    { id: 'VOLATILE', label: '⚡ Volatile / Top Setups' },
    { id: 'METALS', label: 'Metals' },
    { id: 'FOREX', label: 'Forex' },
    { id: 'BONDS', label: 'Bonds' },
  ];

  const spectrumStops = [
    { label: '-0.85%', bg: 'rgba(213, 0, 0, 0.44)' },
    { label: '-0.35%', bg: 'rgba(255, 23, 68, 0.28)' },
    { label: '-0.08%', bg: 'rgba(255, 82, 82, 0.15)' },
    { label: 'FLAT', bg: 'rgba(30, 41, 59, 0.85)' },
    { label: '+0.08%', bg: 'rgba(0, 230, 118, 0.14)' },
    { label: '+0.35%', bg: 'rgba(0, 230, 118, 0.28)' },
    { label: '+0.85%', bg: 'rgba(0, 200, 83, 0.42)' },
  ];

  return (
    <section className="rounded-xl border border-[#1E283D] bg-[#111827] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#1E283D] bg-[#0F172A]/60 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#00E676]/15 border border-[#00E676]/30 flex items-center justify-center">
            <Flame className="w-4 h-4 text-[#00E676]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold tracking-tight text-[#F8FAFC]">
                Multi-Timeframe Asset Performance Heatmap
              </h2>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-[#00E676]/15 text-[#00E676] border border-[#00E676]/35">
                SCANNER LIVE
              </span>
            </div>
            <p className="text-[11px] text-[#94A3B8]">
              16-asset momentum &amp; volatility matrix ranked by 5M–1D confluence edge
            </p>
          </div>
        </div>

        {/* Matrix / Blocks Switcher */}
        <div className="inline-flex rounded-lg bg-[#090D1A] p-0.5 border border-[#1E283D]">
          <button
            type="button"
            onClick={() => setViewMode('MATRIX')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
              viewMode === 'MATRIX' ? 'bg-[#5E72E4] text-white' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>Matrix</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('BLOCKS')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
              viewMode === 'BLOCKS' ? 'bg-[#5E72E4] text-white' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Blocks</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Top 3 Spotlight Strip */}
        <div className="space-y-2">
          <div className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#FFD700] flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5" />
            <span>HIGH-CONVICTION TRADING OPPORTUNITIES</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {top3Spotlight.map((row) => {
              const h4 = row.cells.H4.pctChange;
              const d1 = row.cells.D1.pctChange;
              const isBull = row.weightedMomentum >= 0;
              return (
                <div
                  key={row.instrument.symbol}
                  onClick={() => {
                    setInspectedSymbol(row.instrument.symbol);
                    setInspectedTf('H4');
                  }}
                  className="cursor-pointer rounded-lg border border-[#1E283D] hover:border-[#11CDEF]/50 bg-[#0B1120] p-3 flex flex-col justify-between gap-2.5 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-sm font-bold text-[#F8FAFC]">
                          {row.instrument.symbol}
                        </span>
                        {row.instrument.symbol === 'XAU/USD' && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-[#FFD700]/15 text-[#FFD700] border border-[#FFD700]/35">
                            4H CORE
                          </span>
                        )}
                      </div>
                      <span
                        className={`inline-block mt-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                          isBull
                            ? 'bg-[#00E676]/15 text-[#00E676]'
                            : 'bg-[#FF3366]/15 text-[#FF3366]'
                        }`}
                      >
                        {row.signalLabel}
                      </span>
                    </div>

                    <div className="text-right font-mono tabular-nums">
                      <div className="text-[10px] text-[#64748B]">SCORE</div>
                      <div className="text-base font-extrabold text-[#11CDEF]">
                        {row.confluenceScore}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums pt-1 border-t border-[#1E283D]">
                    <div className="flex items-center gap-2.5">
                      <span className={h4 >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'}>
                        4H {h4 >= 0 ? '+' : ''}
                        {h4.toFixed(2)}%
                      </span>
                      <span className={d1 >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'}>
                        1D {d1 >= 0 ? '+' : ''}
                        {d1.toFixed(2)}%
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTrade(row.instrument.symbol, row.weightedMomentum);
                      }}
                      className="px-2 py-1 rounded bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-[10px] font-bold"
                    >
                      TRADE
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Filter Chips + 7-Step Color Spectrum Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {filterChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                  filter === chip.id
                    ? 'bg-[#5E72E4]/20 text-[#F8FAFC] border-[#5E72E4]'
                    : 'bg-[#090D1A] text-[#94A3B8] border-[#1E283D] hover:text-[#F8FAFC]'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {spectrumStops.map((st) => (
              <div
                key={st.label}
                className="px-1.5 py-0.5 rounded text-[9px] font-mono text-[#E2E8F0] border border-[#1E283D]"
                style={{ backgroundColor: st.bg }}
              >
                {st.label}
              </div>
            ))}
          </div>
        </div>

        {/* MATRIX VIEW */}
        {viewMode === 'MATRIX' ? (
          <div className="overflow-x-auto rounded-lg border border-[#1E283D]">
            <table className="w-full text-left border-collapse min-w-[660px]">
              <thead>
                <tr className="bg-[#0B1120] border-b border-[#1E283D] text-[10px] font-mono uppercase tracking-wider text-[#94A3B8]">
                  <th className="py-2.5 px-3">ASSET</th>
                  {TIMEFRAME_LIST.map((tf) => (
                    <th key={tf} className="py-2.5 px-2 text-center">
                      <span className="inline-flex items-center gap-0.5">
                        {TIMEFRAME_SPECS[tf].shortLabel}
                        {tf === 'H4' && <Star className="w-2.5 h-2.5 text-[#FFD700] fill-[#FFD700]" />}
                      </span>
                    </th>
                  ))}
                  <th className="py-2.5 px-3 text-right">EDGE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E283D] font-mono text-xs tabular-nums">
                {filteredRows.map((row) => {
                  const isRowSelected = row.instrument.symbol === inspectedRow?.instrument.symbol;
                  return (
                    <tr
                      key={row.instrument.symbol}
                      className={`transition-colors ${
                        isRowSelected ? 'bg-[#1E293B]/60' : 'bg-[#111827] hover:bg-[#1E293B]/30'
                      }`}
                    >
                      <td className="py-2 px-3">
                        <button
                          type="button"
                          onClick={() => setInspectedSymbol(row.instrument.symbol)}
                          className="text-left"
                        >
                          <div className="font-bold text-[#F8FAFC] flex items-center gap-1.5">
                            <span>{row.instrument.symbol}</span>
                            {isSymbolRestricted(row.instrument.symbol) ? (
                              <span className="text-[9px] px-1 rounded bg-[#FFD700]/15 text-[#FFD700]">
                                RESTRICTED
                              </span>
                            ) : (
                              row.avgVolScore >= 68 && (
                                <span className="text-[9px] px-1 rounded bg-[#FFD700]/15 text-[#FFD700]">
                                  ⚡VOL
                                </span>
                              )
                            )}
                          </div>
                          <div className="text-[10px] text-[#64748B]">
                            {isSymbolRestricted(row.instrument.symbol)
                              ? '—'
                              : formatPrice(row.instrument.currentPrice, row.instrument.decimalPlaces)}
                          </div>
                        </button>
                      </td>

                      {TIMEFRAME_LIST.map((tf) => {
                        const cell = row.cells[tf];
                        const isCellSelected =
                          isRowSelected && inspectedTf === tf;
                        return (
                          <td key={tf} className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                setInspectedSymbol(row.instrument.symbol);
                                setInspectedTf(tf);
                              }}
                              style={{ backgroundColor: getHeatmapCellBg(cell.pctChange) }}
                              className={`w-full py-1.5 px-1 rounded border transition-all ${
                                isCellSelected
                                  ? 'border-[#11CDEF] ring-1 ring-[#11CDEF]'
                                  : 'border-transparent hover:border-[#94A3B8]/40'
                              }`}
                            >
                              <div className="font-bold text-[11px] text-[#F8FAFC]">
                                {cell.pctChange >= 0 ? '+' : ''}
                                {cell.pctChange.toFixed(2)}%
                              </div>
                              <div className="text-[9px] text-[#CBD5E1]/80">
                                V{cell.volScore}
                              </div>
                            </button>
                          </td>
                        );
                      })}

                      <td className="py-2 px-3 text-right">
                        <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-[#1E293B] text-[#11CDEF] border border-[#283548]">
                          {row.confluenceScore}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* BLOCKS VIEW */
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {filteredRows.map((row) => {
              const h4Pct = row.cells.H4.pctChange;
              const isSelected = row.instrument.symbol === inspectedRow?.instrument.symbol;
              return (
                <button
                  key={row.instrument.symbol}
                  type="button"
                  onClick={() => {
                    setInspectedSymbol(row.instrument.symbol);
                    setInspectedTf('H4');
                  }}
                  style={{ backgroundColor: getHeatmapCellBg(h4Pct) }}
                  className={`rounded-lg border p-3 text-left transition-all ${
                    isSelected
                      ? 'border-[#11CDEF] ring-1 ring-[#11CDEF]'
                      : 'border-[#1E283D] hover:border-[#94A3B8]/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-xs font-bold text-[#F8FAFC]">
                      {row.instrument.symbol}
                    </span>
                    <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#090D1A]/60 text-[#11CDEF]">
                      {row.confluenceScore}
                    </span>
                  </div>
                  <div className="font-mono text-sm font-extrabold text-[#F8FAFC] tabular-nums mt-1">
                    {h4Pct >= 0 ? '+' : ''}
                    {h4Pct.toFixed(2)}% <span className="text-[10px] text-[#CBD5E1]">(4H)</span>
                  </div>
                  {/* 5-Bar Mini Directional Spark */}
                  <div className="grid grid-cols-5 gap-1 mt-2.5">
                    {TIMEFRAME_LIST.map((tf) => {
                      const pct = row.cells[tf].pctChange;
                      return (
                        <div key={tf} className="space-y-0.5 text-center">
                          <div
                            className={`h-1.5 rounded-full ${
                              pct > 0.05
                                ? 'bg-[#00E676]'
                                : pct < -0.05
                                  ? 'bg-[#FF3366]'
                                  : 'bg-[#64748B]'
                            }`}
                          />
                          <div className="text-[8px] font-mono text-[#CBD5E1]">
                            {TIMEFRAME_SPECS[tf].shortLabel}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* SelectedHeatmapCellInspector Footer */}
        {inspectedRow && inspectedCell && (
          <div className="rounded-lg border border-[#11CDEF]/35 bg-[#0B1120] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm font-bold text-[#F8FAFC]">
                  {inspectedRow.instrument.symbol}
                </span>
                <span className="text-xs text-[#94A3B8]">{inspectedRow.instrument.name}</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-[#11CDEF]/15 text-[#11CDEF] border border-[#11CDEF]/35">
                  {inspectedRow.signalLabel}
                </span>
              </div>

              {/* 5M..1D Quick Switcher */}
              <div className="inline-flex rounded-lg bg-[#090D1A] p-0.5 border border-[#1E283D]">
                {TIMEFRAME_LIST.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setInspectedTf(tf)}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                      inspectedTf === tf
                        ? 'bg-[#5E72E4] text-white'
                        : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {TIMEFRAME_SPECS[tf].shortLabel}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-xs text-[#CBD5E1]">{inspectedRow.edgeRationale}</p>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#1E283D]">
              <div className="flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums">
                <div>
                  <span className="text-[#64748B]">{TIMEFRAME_SPECS[inspectedTf].shortLabel} Δ: </span>
                  <strong
                    className={inspectedCell.pctChange >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'}
                  >
                    {inspectedCell.pctChange >= 0 ? '+' : ''}
                    {inspectedCell.pctChange.toFixed(2)}%
                  </strong>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[#64748B]">ATR Vol:</span>
                  <div className="w-20 h-1.5 rounded-full bg-[#1E293B] overflow-hidden">
                    <div
                      className="h-full bg-[#FFD700]"
                      style={{ width: `${Math.min(100, inspectedCell.volScore)}%` }}
                    />
                  </div>
                  <strong className="text-[#FFD700]">{inspectedCell.volScore}/99</strong>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenChart(inspectedRow.instrument.symbol, inspectedTf)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#11CDEF]/50 text-xs font-bold text-[#F8FAFC]"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-[#11CDEF]" />
                  <span>CHART</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleTrade(inspectedRow.instrument.symbol, inspectedRow.weightedMomentum)
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white"
                >
                  <ShoppingCart className="w-3.5 h-3.5" />
                  <span>TRADE</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

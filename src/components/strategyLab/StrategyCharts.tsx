import React, { useMemo, useState } from 'react';
import type {
  ArchivedBacktestSnapshot,
  EquityPoint,
  MonthlyPerformanceRow,
  ResultEnvironment,
  SegmentedPerformanceRow,
  StrategyComparisonRow,
  StrategyTradeRecord,
} from '../../engine/strategyLab/types';

export function EquityDrawdownChart({
  points,
  environment,
  height = 220,
}: {
  points: ReadonlyArray<EquityPoint>;
  environment: ResultEnvironment;
  height?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const chartData = useMemo(() => {
    if (points.length === 0) return null;
    const width = 760;
    const eqHeight = Math.round(height * 0.68);
    const ddHeight = Math.round(height * 0.24);
    const padL = 48;
    const padR = 16;
    const padT = 16;
    const plotW = width - padL - padR;

    const rValues = [0, ...points.map((p) => p.cumulativeR)];
    const minR = Math.min(...rValues);
    const maxR = Math.max(...rValues);
    const spanR = Math.max(0.5, maxR - minR);

    const maxDd = Math.max(0.5, ...points.map((p) => p.drawdownR));

    const xOf = (i: number) =>
      padL + (points.length === 1 ? plotW : (i / points.length) * plotW);
    const yEq = (r: number) => padT + ((maxR - r) / spanR) * (eqHeight - padT - 8);
    const ddTop = eqHeight + 12;
    const yDd = (dd: number) => ddTop + (dd / maxDd) * (ddHeight - 6);

    const eqCoords = [
      { x: xOf(0), y: yEq(0) },
      ...points.map((p, idx) => ({ x: xOf(idx + 1), y: yEq(p.cumulativeR) })),
    ];
    const eqPath = eqCoords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    const zeroY = yEq(0);

    const ddArea =
      `M ${xOf(0).toFixed(1)} ${ddTop.toFixed(1)} ` +
      points
        .map((p, idx) => `L ${xOf(idx + 1).toFixed(1)} ${yDd(p.drawdownR).toFixed(1)}`)
        .join(' ') +
      ` L ${xOf(points.length).toFixed(1)} ${ddTop.toFixed(1)} Z`;

    return {
      width,
      totalHeight: eqHeight + ddHeight + 22,
      padL,
      padR,
      plotW,
      eqHeight,
      ddTop,
      minR,
      maxR,
      maxDd,
      zeroY,
      eqPath,
      ddArea,
      eqCoords,
    };
  }, [points, height]);

  if (!chartData || points.length === 0) {
    return (
      <div className="h-[170px] rounded-lg bg-[#090D1A] border border-[#1E293B] flex items-center justify-center text-xs text-[#64748B]">
        No closed trades yet to plot cumulative R equity curve.
      </div>
    );
  }

  const finalPoint = points[points.length - 1];
  const isPositive = finalPoint.cumulativeR >= 0;
  const strokeColor = isPositive ? '#00E676' : '#FF3366';
  const activePt = hoverIdx !== null ? points[hoverIdx] : finalPoint;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <span className="text-[#94A3B8]">
          {environment === 'HYPOTHETICAL_BACKTEST'
            ? 'HYPOTHETICAL BACKTEST EQUITY CURVE (NET R)'
            : 'PAPER FORWARD-TEST EQUITY CURVE (NET R)'}
        </span>
        <span className="tabular-nums text-[#CBD5E1]">
          Trade #{activePt.index} · {activePt.timestampUtc.slice(0, 16)} UTC ·{' '}
          <span className={activePt.cumulativeR >= 0 ? 'text-[#00E676] font-bold' : 'text-[#FF3366] font-bold'}>
            {activePt.cumulativeR >= 0 ? '+' : ''}
            {activePt.cumulativeR.toFixed(2)}R
          </span>{' '}
          · DD -{activePt.drawdownR.toFixed(2)}R (${activePt.equityUsd.toLocaleString()})
        </span>
      </div>

      <svg
        viewBox={`0 0 ${chartData.width} ${chartData.totalHeight}`}
        className="w-full h-auto rounded-lg bg-[#090D1A] border border-[#1E293B]"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <line
          x1={chartData.padL}
          x2={chartData.width - chartData.padR}
          y1={chartData.zeroY}
          y2={chartData.zeroY}
          stroke="#283548"
          strokeDasharray="4 4"
          strokeWidth={1}
        />

        <text x={6} y={20} fill="#94A3B8" fontSize="10" fontFamily="monospace">
          {chartData.maxR >= 0 ? '+' : ''}
          {chartData.maxR.toFixed(1)}R
        </text>
        <text x={6} y={chartData.zeroY + 3} fill="#64748B" fontSize="10" fontFamily="monospace">
          0.0R
        </text>
        <text x={6} y={chartData.eqHeight - 6} fill="#94A3B8" fontSize="10" fontFamily="monospace">
          {chartData.minR.toFixed(1)}R
        </text>

        <path
          d={chartData.eqPath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={2}
          strokeLinejoin="round"
        />

        {points.map((pt, idx) => {
          const coord = chartData.eqCoords[idx + 1];
          const isHovered = hoverIdx === idx;
          return (
            <circle
              key={pt.tradeId}
              cx={coord.x}
              cy={coord.y}
              r={isHovered ? 4.5 : points.length <= 35 ? 2.5 : 1.5}
              fill={pt.cumulativeR >= 0 ? '#00E676' : '#FF3366'}
              stroke="#090D1A"
              strokeWidth={1}
              className="cursor-pointer"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          );
        })}

        <line
          x1={chartData.padL}
          x2={chartData.width - chartData.padR}
          y1={chartData.ddTop}
          y2={chartData.ddTop}
          stroke="#1E293B"
          strokeWidth={1}
        />
        <text x={6} y={chartData.ddTop + 12} fill="#64748B" fontSize="9" fontFamily="monospace">
          DD
        </text>
        <text
          x={6}
          y={chartData.totalHeight - 6}
          fill="#FF3366"
          fontSize="9"
          fontFamily="monospace"
        >
          -{chartData.maxDd.toFixed(1)}R
        </text>
        <path d={chartData.ddArea} fill="rgba(255, 51, 102, 0.22)" stroke="#FF3366" strokeWidth={1} />
      </svg>
    </div>
  );
}

/**
 * Dedicated Underwater Drawdown Chart (R and % depth) for Analytics Dashboard.
 */
export function DrawdownDepthChart({
  points,
  height = 175,
}: {
  points: ReadonlyArray<EquityPoint>;
  height?: number;
}) {
  if (points.length === 0) {
    return (
      <div className="h-[160px] rounded-lg bg-[#090D1A] border border-[#1E293B] flex items-center justify-center text-xs text-[#64748B]">
        No closed trades yet to compute peak-to-trough drawdown curve.
      </div>
    );
  }

  const width = 560;
  const padL = 46;
  const padR = 14;
  const padT = 14;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxDd = Math.max(0.5, ...points.map((p) => p.drawdownR));
  const maxDdPct = Math.max(0, ...points.map((p) => p.drawdownPct));

  const xOf = (i: number) =>
    padL + (points.length === 1 ? plotW : (i / points.length) * plotW);
  const yOf = (dd: number) => padT + (dd / maxDd) * plotH;

  const path =
    `M ${xOf(0).toFixed(1)} ${padT.toFixed(1)} ` +
    points
      .map((p, idx) => `L ${xOf(idx + 1).toFixed(1)} ${yOf(p.drawdownR).toFixed(1)}`)
      .join(' ') +
    ` L ${xOf(points.length).toFixed(1)} ${padT.toFixed(1)} Z`;

  const linePath =
    `M ${xOf(0).toFixed(1)} ${padT.toFixed(1)} ` +
    points
      .map((p, idx) => `L ${xOf(idx + 1).toFixed(1)} ${yOf(p.drawdownR).toFixed(1)}`)
      .join(' ');

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#94A3B8]">
        <span>UNDERWATER DRAWDOWN DEPTH</span>
        <span className="text-[#FF3366] font-bold">
          Max -{maxDd.toFixed(2)}R (-{maxDdPct.toFixed(2)}%)
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto rounded-lg bg-[#090D1A] border border-[#1E293B]"
      >
        <line x1={padL} x2={width - padR} y1={padT} y2={padT} stroke="#283548" strokeWidth={1} />
        <line
          x1={padL}
          x2={width - padR}
          y1={padT + plotH / 2}
          y2={padT + plotH / 2}
          stroke="#1E293B"
          strokeDasharray="3 3"
          strokeWidth={1}
        />
        <text x={6} y={padT + 4} fill="#64748B" fontSize="9.5" fontFamily="monospace">
          0.0R
        </text>
        <text x={6} y={padT + plotH / 2 + 3} fill="#94A3B8" fontSize="9.5" fontFamily="monospace">
          -{(maxDd / 2).toFixed(1)}R
        </text>
        <text x={6} y={height - padB} fill="#FF3366" fontSize="9.5" fontFamily="monospace">
          -{maxDd.toFixed(1)}R
        </text>
        <path d={path} fill="rgba(255, 51, 102, 0.24)" />
        <path d={linePath} fill="none" stroke="#FF3366" strokeWidth={1.8} />
      </svg>
    </div>
  );
}

/**
 * Monthly Performance Net R Bar Chart.
 */
export function MonthlyPerformanceChart({
  rows,
}: {
  rows: ReadonlyArray<MonthlyPerformanceRow>;
}) {
  if (rows.length === 0) {
    return (
      <div className="h-[150px] rounded-lg bg-[#090D1A] border border-[#1E293B] flex items-center justify-center text-xs text-[#64748B]">
        No closed trades yet to compute monthly performance.
      </div>
    );
  }

  const maxAbs = Math.max(0.5, ...rows.map((r) => Math.abs(r.totalNetR)));

  return (
    <div className="space-y-2.5">
      {rows.map((r) => {
        const pct = Math.min(100, Math.max(5, (Math.abs(r.totalNetR) / maxAbs) * 100));
        const pos = r.totalNetR >= 0;
        return (
          <div key={r.monthKey} className="space-y-1 font-mono tabular-nums text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#CBD5E1] font-semibold">
                {r.label}{' '}
                <span className="text-[#64748B] font-normal">
                  ({r.trades}t · {r.wins}W/{r.losses}L)
                </span>
              </span>
              <span className={pos ? 'text-[#00E676] font-bold' : 'text-[#FF3366] font-bold'}>
                {pos ? '+' : ''}
                {r.totalNetR.toFixed(2)}R ({r.totalNetPnlUsd >= 0 ? '+' : ''}$
                {r.totalNetPnlUsd.toFixed(0)})
              </span>
            </div>
            <div className="h-2 rounded bg-[#090D1A] border border-[#1E293B] overflow-hidden">
              <div
                className="h-full rounded"
                style={{
                  width: `${pct}%`,
                  backgroundColor: pos ? '#00E676' : '#FF3366',
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Reusable Horizontal Segmented Performance Chart (BUY vs SELL, Session, Regime).
 */
export function SegmentedNetRChart({
  rows,
  emptyText = 'No closed trades recorded yet.',
}: {
  rows: ReadonlyArray<SegmentedPerformanceRow>;
  emptyText?: string;
}) {
  const hasTrades = rows.some((r) => r.trades > 0);
  if (!hasTrades) {
    return (
      <div className="h-[130px] rounded-lg bg-[#090D1A] border border-[#1E293B] flex items-center justify-center text-xs text-[#64748B]">
        {emptyText}
      </div>
    );
  }

  const maxAbs = Math.max(0.5, ...rows.map((r) => Math.abs(r.totalNetR)));

  return (
    <div className="space-y-2.5">
      {rows.map((r) => {
        const pct = r.trades > 0 ? Math.min(100, Math.max(6, (Math.abs(r.totalNetR) / maxAbs) * 100)) : 0;
        const pos = r.totalNetR >= 0;
        return (
          <div key={r.key} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-[#CBD5E1] truncate">{r.label}</span>
              <span className="font-mono tabular-nums text-[#94A3B8] shrink-0">
                {r.trades}t · WR {r.winRatePct !== null ? `${r.winRatePct.toFixed(0)}%` : '—'} ·{' '}
                <strong
                  className={
                    r.trades === 0
                      ? 'text-[#64748B]'
                      : pos
                        ? 'text-[#00E676]'
                        : 'text-[#FF3366]'
                  }
                >
                  {r.trades === 0 ? '0.00R' : `${pos ? '+' : ''}${r.totalNetR.toFixed(2)}R`}
                </strong>
              </span>
            </div>
            <div className="h-2 rounded bg-[#090D1A] border border-[#1E293B] overflow-hidden">
              {pct > 0 && (
                <div
                  className="h-full rounded"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: pos ? '#11CDEF' : '#FF3366',
                  }}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Performance by Strategy Version Chart (from Immutable Archived Backtest Snapshots).
 */
export function VersionArchiveComparisonChart({
  archive,
}: {
  archive: ReadonlyArray<ArchivedBacktestSnapshot>;
}) {
  // Keep latest immutable snapshot per strategyId+version so every tested version gets a clean bar
  const latestByVersion = useMemo(() => {
    const seen = new Map<string, ArchivedBacktestSnapshot>();
    for (const snap of archive) {
      const k = `${snap.strategyId}_${snap.strategyVersion}`;
      if (!seen.has(k)) seen.set(k, snap);
    }
    return Array.from(seen.values()).slice(0, 8);
  }, [archive]);

  if (latestByVersion.length === 0) {
    return (
      <div className="h-[140px] rounded-lg bg-[#090D1A] border border-[#1E293B] flex items-center justify-center text-xs text-[#64748B]">
        Run backtests across strategy versions to compare archived performance here.
      </div>
    );
  }

  const maxAbs = Math.max(0.5, ...latestByVersion.map((s) => Math.abs(s.metrics.totalNetR)));

  return (
    <div className="space-y-2.5">
      {latestByVersion.map((snap) => {
        const netR = snap.metrics.totalNetR;
        const pos = netR >= 0;
        const pct = Math.min(100, Math.max(6, (Math.abs(netR) / maxAbs) * 100));
        return (
          <div key={snap.runId} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[#CBD5E1] font-semibold truncate">
                {snap.strategyName.slice(0, 26)}{' '}
                <span className="font-mono text-[#11CDEF]">({snap.strategyVersion})</span>
              </span>
              <span className="font-mono tabular-nums shrink-0 text-[#94A3B8]">
                {snap.metrics.totalClosedTrades}t · Exp{' '}
                {snap.metrics.expectancyR !== null
                  ? `${snap.metrics.expectancyR >= 0 ? '+' : ''}${snap.metrics.expectancyR.toFixed(2)}R`
                  : '—'}{' '}
                ·{' '}
                <strong className={pos ? 'text-[#00E676]' : 'text-[#FF3366]'}>
                  {pos ? '+' : ''}
                  {netR.toFixed(2)}R
                </strong>
              </span>
            </div>
            <div className="h-2 rounded bg-[#090D1A] border border-[#1E293B] overflow-hidden">
              <div
                className="h-full rounded"
                style={{
                  width: `${pct}%`,
                  backgroundColor: pos ? '#00E676' : '#FF3366',
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Mini OHLC Candlestick Trade Anatomy Chart for inspecting an individual backtest or paper trade.
 */
export function TradeAnatomyChart({ trade }: { trade: StrategyTradeRecord }) {
  const candles = trade.contextCandles;
  if (!candles || candles.length === 0) {
    return (
      <div className="h-[170px] rounded-lg bg-[#090D1A] border border-[#1E293B] flex items-center justify-center text-xs text-[#64748B]">
        Context candle window unavailable for this trade.
      </div>
    );
  }

  const width = 580;
  const height = 200;
  const padL = 12;
  const padR = 68;
  const padT = 16;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const prices = [
    trade.entryPrice,
    trade.stopLoss,
    trade.takeProfit,
    ...(trade.exitPrice !== null ? [trade.exitPrice] : []),
    ...candles.flatMap((c) => [c.high, c.low]),
  ];
  const rawMin = Math.min(...prices);
  const rawMax = Math.max(...prices);
  const margin = Math.max(0.5, (rawMax - rawMin) * 0.08);
  const minP = rawMin - margin;
  const maxP = rawMax + margin;
  const span = Math.max(0.5, maxP - minP);

  const yOf = (p: number) => padT + ((maxP - p) / span) * plotH;
  const stepX = plotW / Math.max(1, candles.length);
  const candleW = Math.max(3, Math.min(12, stepX * 0.62));

  const renderLevelLine = (price: number, color: string, label: string, dashed = true) => {
    const y = yOf(price);
    return (
      <g key={label}>
        <line
          x1={padL}
          x2={width - padR}
          y1={y}
          y2={y}
          stroke={color}
          strokeWidth={1.2}
          strokeDasharray={dashed ? '4 3' : undefined}
        />
        <text
          x={width - padR + 5}
          y={y + 3}
          fill={color}
          fontSize="9.5"
          fontFamily="monospace"
          fontWeight="bold"
        >
          {label} {price.toFixed(1)}
        </text>
      </g>
    );
  };

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-auto rounded-lg bg-[#090D1A] border border-[#1E293B]"
    >
      <rect
        x={padL}
        y={Math.min(yOf(trade.entryPrice), yOf(trade.takeProfit))}
        width={plotW}
        height={Math.abs(yOf(trade.takeProfit) - yOf(trade.entryPrice))}
        fill="rgba(0, 230, 118, 0.06)"
      />
      <rect
        x={padL}
        y={Math.min(yOf(trade.entryPrice), yOf(trade.stopLoss))}
        width={plotW}
        height={Math.abs(yOf(trade.stopLoss) - yOf(trade.entryPrice))}
        fill="rgba(255, 51, 102, 0.07)"
      />

      {candles.map((c, idx) => {
        const cx = padL + idx * stepX + stepX / 2;
        const isBull = c.close >= c.open;
        const color = isBull ? '#00E676' : '#FF3366';
        const bodyTop = yOf(Math.max(c.open, c.close));
        const bodyBot = yOf(Math.min(c.open, c.close));
        const bodyH = Math.max(1.5, bodyBot - bodyTop);
        const isEntryBar = c.timestamp === trade.entryTimestamp;
        const isExitBar = trade.exitTimestamp !== null && c.timestamp === trade.exitTimestamp;

        return (
          <g key={c.timestamp}>
            {isEntryBar && (
              <rect
                x={cx - stepX / 2}
                y={padT}
                width={stepX}
                height={plotH}
                fill="rgba(17, 205, 239, 0.14)"
              />
            )}
            {isExitBar && (
              <rect
                x={cx - stepX / 2}
                y={padT}
                width={stepX}
                height={plotH}
                fill="rgba(255, 215, 0, 0.14)"
              />
            )}
            <line
              x1={cx}
              x2={cx}
              y1={yOf(c.high)}
              y2={yOf(c.low)}
              stroke={color}
              strokeWidth={1.1}
            />
            <rect
              x={cx - candleW / 2}
              y={bodyTop}
              width={candleW}
              height={bodyH}
              fill={color}
              rx={0.5}
            />
            {isEntryBar && (
              <text
                x={cx}
                y={padT + 9}
                textAnchor="middle"
                fill="#11CDEF"
                fontSize="8.5"
                fontFamily="monospace"
                fontWeight="bold"
              >
                IN
              </text>
            )}
            {isExitBar && (
              <text
                x={cx}
                y={height - 4}
                textAnchor="middle"
                fill="#FFD700"
                fontSize="8.5"
                fontFamily="monospace"
                fontWeight="bold"
              >
                OUT
              </text>
            )}
          </g>
        );
      })}

      {renderLevelLine(trade.takeProfit, '#00E676', 'TP', true)}
      {renderLevelLine(trade.entryPrice, '#11CDEF', 'IN', false)}
      {renderLevelLine(trade.stopLoss, '#FF3366', 'SL', true)}
    </svg>
  );
}

/**
 * Walk-Forward Out-of-Sample Fold Expectancy Comparison Bar Chart.
 */
export function WalkForwardBarChart({ rows }: { rows: ReadonlyArray<StrategyComparisonRow> }) {
  if (rows.length === 0 || rows[0].walkForwardFolds.length === 0) {
    return null;
  }

  const foldCount = rows[0].walkForwardFolds.length;
  const colors = ['#11CDEF', '#5E72E4', '#FFD700', '#00E676', '#F97316'];
  const allVals = rows.flatMap((r) =>
    r.walkForwardFolds.map((f) => f.testExpectancyR ?? 0)
  );
  const maxAbs = Math.max(0.5, ...allVals.map((v) => Math.abs(v)));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-[#94A3B8]">
        {rows.map((r, idx) => (
          <span key={r.strategy.id} className="inline-flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-sm inline-block"
              style={{ backgroundColor: colors[idx % colors.length] }}
            />
            <span className="text-[#CBD5E1]">
              {r.strategy.name.slice(0, 26)} ({r.strategy.version})
            </span>
          </span>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {Array.from({ length: foldCount }, (_, foldIdx) => (
          <div
            key={foldIdx}
            className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="font-bold text-[#F8FAFC]">Fold {foldIdx + 1} · OOS</span>
              <span className="text-[#64748B]">
                {rows[0].walkForwardFolds[foldIdx]?.testStartUtc?.slice(5, 16) ?? '—'}
              </span>
            </div>

            <div className="space-y-2">
              {rows.map((row, rIdx) => {
                const fold = row.walkForwardFolds[foldIdx];
                const exp = fold?.testExpectancyR;
                const widthPct =
                  exp !== null && exp !== undefined
                    ? Math.min(100, Math.max(6, (Math.abs(exp) / maxAbs) * 100))
                    : 0;
                return (
                  <div key={row.strategy.id} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-[#94A3B8] truncate pr-2">{row.strategy.version}</span>
                      <span
                        className={
                          exp === null || exp === undefined
                            ? 'text-[#64748B]'
                            : exp >= 0
                              ? 'text-[#00E676]'
                              : 'text-[#FF3366]'
                        }
                      >
                        {exp !== null && exp !== undefined
                          ? `${exp >= 0 ? '+' : ''}${exp.toFixed(2)}R (${fold.testTrades}t)`
                          : '0 trades'}
                      </span>
                    </div>
                    <div className="h-2 rounded bg-[#111827] overflow-hidden">
                      {widthPct > 0 && (
                        <div
                          className="h-full rounded"
                          style={{
                            width: `${widthPct}%`,
                            backgroundColor:
                              exp !== null && exp !== undefined && exp < 0
                                ? '#FF3366'
                                : colors[rIdx % colors.length],
                          }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

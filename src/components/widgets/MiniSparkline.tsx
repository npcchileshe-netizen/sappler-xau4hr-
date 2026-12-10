import { useMemo } from 'react';
import { generateDeterministicSparkline } from '../../engine/calculations';

interface MiniSparklineProps {
  symbol: string;
  changePercent: number;
  width?: number;
  height?: number;
  className?: string;
}

export function MiniSparkline({
  symbol,
  changePercent,
  width = 84,
  height = 28,
  className = '',
}: MiniSparklineProps) {
  const isPositive = changePercent >= 0;
  const strokeColor = isPositive ? '#00E676' : '#FF3366';

  const { linePath, areaPath, gradId } = useMemo(() => {
    const pts = generateDeterministicSparkline(symbol, changePercent, 18);
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = Math.max(max - min, 0.01);
    const padY = 3;
    const drawH = height - padY * 2;

    const coords = pts.map((v, i) => {
      const x = (i / (pts.length - 1)) * width;
      const y = height - padY - ((v - min) / span) * drawH;
      return { x, y };
    });

    const line = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const area = `${line} L${width.toFixed(1)},${height.toFixed(1)} L0,${height.toFixed(1)} Z`;
    const safeId = `spark_${symbol.replace(/[^a-zA-Z0-9]/g, '')}`;
    return { linePath: line, areaPath: area, gradId: safeId };
  }, [symbol, changePercent, width, height]);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={`overflow-visible shrink-0 ${className}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

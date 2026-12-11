import React from 'react';
import {
  Activity,
  AlertOctagon,
  Archive,
  Clock,
  RefreshCw,
} from 'lucide-react';
import type {
  OperationalMarketDataLabel,
  OperationalMarketDataStatus,
} from '../../engine/marketSnapshot';

export interface MarketDataStatusBadgeProps {
  operationalStatus: OperationalMarketDataStatus;
  operationalLabel?: OperationalMarketDataLabel;
  provider?: string | null;
  retrievedAtUtc?: string | null;
  retrievedAtCat?: string | null;
  delaySeconds?: number | null;
  bidAskAvailable?: boolean;
  bidAskNote?: string | null;
  latestCandleIsComplete?: boolean | null;
  compact?: boolean;
  className?: string;
}

const STYLE_BY_STATUS: Record<
  OperationalMarketDataStatus,
  {
    bg: string;
    border: string;
    text: string;
    dot: string;
    defaultLabel: OperationalMarketDataLabel;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  LIVE_DATA: {
    bg: 'bg-[#00E676]/12',
    border: 'border-[#00E676]/40',
    text: 'text-[#00E676]',
    dot: 'bg-[#00E676]',
    defaultLabel: 'LIVE DATA',
    icon: Activity,
  },
  DELAYED_DATA: {
    bg: 'bg-[#FFD700]/12',
    border: 'border-[#FFD700]/45',
    text: 'text-[#FFD700]',
    dot: 'bg-[#FFD700]',
    defaultLabel: 'DELAYED DATA',
    icon: Clock,
  },
  STALE_DATA: {
    bg: 'bg-[#FB923C]/12',
    border: 'border-[#FB923C]/45',
    text: 'text-[#FB923C]',
    dot: 'bg-[#FB923C]',
    defaultLabel: 'STALE DATA',
    icon: RefreshCw,
  },
  CONNECTION_ERROR: {
    bg: 'bg-[#FF3366]/12',
    border: 'border-[#FF3366]/45',
    text: 'text-[#FF3366]',
    dot: 'bg-[#FF3366]',
    defaultLabel: 'CONNECTION ERROR',
    icon: AlertOctagon,
  },
  HISTORICAL_DATA: {
    bg: 'bg-[#11CDEF]/10',
    border: 'border-[#11CDEF]/35',
    text: 'text-[#11CDEF]',
    dot: 'bg-[#11CDEF]',
    defaultLabel: 'HISTORICAL DATA',
    icon: Archive,
  },
};

function formatDelayShort(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 60) return null;
  if (seconds >= 3600) {
    const hours = Math.round(seconds / 3600);
    return `${hours}h delayed`;
  }
  return `${Math.round(seconds / 60)}m delayed`;
}

export const MarketDataStatusBadge: React.FC<MarketDataStatusBadgeProps> = ({
  operationalStatus,
  operationalLabel,
  provider,
  retrievedAtUtc,
  retrievedAtCat,
  delaySeconds,
  bidAskAvailable,
  bidAskNote,
  latestCandleIsComplete,
  compact = false,
  className = '',
}) => {
  const cfg = STYLE_BY_STATUS[operationalStatus] ?? STYLE_BY_STATUS.HISTORICAL_DATA;
  const label = operationalLabel ?? cfg.defaultLabel;
  const Icon = cfg.icon;
  const delayText = formatDelayShort(delaySeconds);

  return (
    <div
      data-market-status={operationalStatus}
      className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}
    >
      <span
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono font-extrabold tracking-wide ${
          compact ? 'text-[10px]' : 'text-[11px]'
        } ${cfg.bg} ${cfg.border} ${cfg.text}`}
      >
        <Icon className="w-3 h-3 shrink-0" />
        <span>{label}</span>
        {delayText && operationalStatus === 'DELAYED_DATA' && (
          <span className="opacity-85">({delayText})</span>
        )}
      </span>

      {provider && !compact && (
        <span className="text-[11px] font-mono text-[#94A3B8]">{provider}</span>
      )}

      {(retrievedAtCat || retrievedAtUtc) && (
        <span
          className="text-[10px] font-mono text-[#CBD5E1] tabular-nums"
          title={retrievedAtUtc ? `Updated ${retrievedAtUtc}` : undefined}
        >
          {retrievedAtCat ? `${retrievedAtCat}` : retrievedAtUtc}
        </span>
      )}

      {latestCandleIsComplete !== undefined && latestCandleIsComplete !== null && !compact && (
        <span
          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
            latestCandleIsComplete
              ? 'bg-[#00E676]/10 border-[#00E676]/30 text-[#00E676]'
              : 'bg-[#FFD700]/10 border-[#FFD700]/30 text-[#FFD700]'
          }`}
        >
          {latestCandleIsComplete ? 'BAR CLOSED' : 'BAR FORMING'}
        </span>
      )}

      {bidAskAvailable === false && !compact && (
        <span
          className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#090D1A] border border-[#283548] text-[#94A3B8]"
          title={bidAskNote ?? 'Bid/Ask quotes are unavailable on current REST tier'}
        >
          Bid/Ask N/A (Spot)
        </span>
      )}
    </div>
  );
};

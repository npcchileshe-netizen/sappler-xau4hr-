import { useMemo, useState } from 'react';
import {
  BarChart3,
  BellRing,
  ClipboardCheck,
  History,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  formatPrice,
  formatRelativeTime,
  formatUtcTimestamp,
  getConditionLabel,
  getGeneralPipMultiplier,
  getUnitLabel,
} from '../engine/calculations';
import { useArgonStore } from '../store/useArgonStore';
import type { AlertCondition, AlertRecord } from '../types/argon';
import { AccuracyValidationCentre } from '../components/widgets/AccuracyValidationCentre';
import { ModuleConclusionBar } from '../components/conclusions/ModuleConclusionBar';
import { buildAlertHistoryConclusion } from '../engine/conclusions/deskConclusions';

type HistoryLocalTab = 'HISTORY' | 'ACCURACY';

type HistoryTypeFilter =
  | 'ALL'
  | 'SUPPORT'
  | 'RESISTANCE'
  | 'BREAKOUT'
  | 'PATTERN';

type SimulationFilter = 'ALL' | 'LIVE_ONLY' | 'SIMULATED_ONLY';

function isRecordSimulated(item: AlertRecord): boolean {
  return Boolean(item.isSimulated) || item.note.startsWith('[SIMULATED]');
}

export function NotificationHistoryScreen() {
  const alerts = useArgonStore((s) => s.alerts);
  const entryZoneWarningHistory = useArgonStore((s) => s.entryZoneWarningHistory);
  const immutableAlertSnapshots = useArgonStore((s) => s.immutableAlertSnapshots);
  const instruments = useArgonStore((s) => s.instruments);
  const setActiveScreen = useArgonStore((s) => s.setActiveScreen);
  const setSelectedSymbol = useArgonStore((s) => s.setSelectedSymbol);
  const simulateSrHit = useArgonStore((s) => s.simulateSrHit);
  const clearNotificationHistory = useArgonStore((s) => s.clearNotificationHistory);
  const reArmAlert = useArgonStore((s) => s.reArmAlert);
  const deleteAlert = useArgonStore((s) => s.deleteAlert);
  const openPlaceTradeModal = useArgonStore((s) => s.openPlaceTradeModal);

  const [activeTab, setActiveTab] = useState<HistoryLocalTab>('HISTORY');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<HistoryTypeFilter>('ALL');
  const [simulationFilter, setSimulationFilter] = useState<SimulationFilter>('ALL');
  const [symbolFilter, setSymbolFilter] = useState<string>('ALL');

  const snapshotsByAlertId = useMemo(() => {
    const map = new Map<string, (typeof immutableAlertSnapshots)[number]>();
    for (const snap of Array.isArray(immutableAlertSnapshots) ? immutableAlertSnapshots : []) {
      if (snap?.alertId) map.set(snap.alertId, snap);
    }
    return map;
  }, [immutableAlertSnapshots]);

  // Merge persisted triggered alerts + in-memory entryZoneWarningHistory deduplicating on entry_zone_${warning.id}
  const mergedHistory = useMemo(() => {
    const byId = new Map<string, AlertRecord>();
    for (const a of Array.isArray(alerts) ? alerts : []) {
      if (a?.isTriggered) {
        byId.set(a.id, a);
      }
    }
    for (const w of Array.isArray(entryZoneWarningHistory) ? entryZoneWarningHistory : []) {
      if (!w?.id) continue;
      const dedupId = `entry_zone_${w.id}`;
      if (!byId.has(dedupId)) {
        const cond: AlertCondition =
          w.severity === 'FALSE_BREAKOUT_WARNING'
            ? 'S_R_BREAKOUT'
            : w.idea === 'SELL'
              ? 'APPROACHING_RESISTANCE'
              : 'APPROACHING_SUPPORT';
        const isSim = Boolean(w.isSimulated) || w.headline.includes('[SIMULATED]');
        byId.set(dedupId, {
          id: dedupId,
          symbol: w.symbol,
          condition: cond,
          targetPrice: (w.zoneMin + w.zoneMax) / 2,
          note: `${isSim ? '[SIMULATED] ' : ''}${w.tierLabel}: ${w.detectedPattern} • ${w.requiredConfirmation}`,
          isActive: false,
          isTriggered: true,
          triggeredAt: w.triggeredAt,
          createdAt: w.triggeredAt,
          isSimulated: isSim,
        });
      }
    }
    return Array.from(byId.values()).sort(
      (a, b) => (b.triggeredAt ?? b.createdAt) - (a.triggeredAt ?? a.createdAt)
    );
  }, [alerts, entryZoneWarningHistory]);

  const metrics = useMemo(() => {
    let supportHits = 0;
    let resOrBreakout = 0;
    let liveCount = 0;
    let simulatedCount = 0;
    for (const item of mergedHistory) {
      if (isRecordSimulated(item)) {
        simulatedCount += 1;
      } else {
        liveCount += 1;
      }
      if (item.condition === 'APPROACHING_SUPPORT' || item.condition === 'PRICE_BELOW') {
        supportHits += 1;
      } else {
        resOrBreakout += 1;
      }
    }
    const latest = mergedHistory[0];
    const latestInst = latest
      ? instruments.find((i) => i.symbol === latest.symbol)
      : null;
    const latestLevelStr = latest
      ? `${latest.symbol} @ ${formatPrice(latest.targetPrice, latestInst?.decimalPlaces ?? 2)}`
      : '—';
    return {
      total: mergedHistory.length,
      liveCount,
      simulatedCount,
      supportHits,
      resOrBreakout,
      latestLevelStr,
    };
  }, [mergedHistory, instruments]);

  const alertHistoryConclusion = useMemo(
    () =>
      buildAlertHistoryConclusion({
        mergedHistory,
        liveCount: metrics.liveCount,
        simulatedCount: metrics.simulatedCount,
      }),
    [mergedHistory, metrics.liveCount, metrics.simulatedCount]
  );

  const symbolCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of mergedHistory) {
      map.set(item.symbol, (map.get(item.symbol) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [mergedHistory]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mergedHistory.filter((item) => {
      const isSim = isRecordSimulated(item);
      if (simulationFilter === 'LIVE_ONLY' && isSim) return false;
      if (simulationFilter === 'SIMULATED_ONLY' && !isSim) return false;
      if (symbolFilter !== 'ALL' && item.symbol !== symbolFilter) return false;
      if (
        typeFilter === 'SUPPORT' &&
        item.condition !== 'APPROACHING_SUPPORT' &&
        item.condition !== 'PRICE_BELOW'
      ) {
        return false;
      }
      if (
        typeFilter === 'RESISTANCE' &&
        item.condition !== 'APPROACHING_RESISTANCE' &&
        item.condition !== 'PRICE_ABOVE'
      ) {
        return false;
      }
      if (typeFilter === 'BREAKOUT' && item.condition !== 'S_R_BREAKOUT') return false;
      if (typeFilter === 'PATTERN' && item.condition !== 'PATTERN_CONFIRMED') return false;

      if (!q) return true;
      return (
        item.symbol.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q) ||
        getConditionLabel(item.condition).toLowerCase().includes(q)
      );
    });
  }, [mergedHistory, query, typeFilter, simulationFilter, symbolFilter]);

  const typeChips: Array<{ id: HistoryTypeFilter; label: string }> = [
    { id: 'ALL', label: 'All Triggered' },
    { id: 'SUPPORT', label: 'Support Zones' },
    { id: 'RESISTANCE', label: 'Resistance Zones' },
    { id: 'BREAKOUT', label: 'S&R Breakouts' },
    { id: 'PATTERN', label: 'Price Action Patterns' },
  ];

  return (
    <div className="space-y-5 pb-10">
      {/* Top 3-Tab Segmented Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl bg-[#111827] p-1 border border-[#1E283D]">
          <button
            type="button"
            onClick={() => setActiveScreen('ALERTS')}
            className="px-3.5 py-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <BellRing className="w-3.5 h-3.5 text-[#11CDEF]" />
            <span>Active Surveillance</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('HISTORY')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'HISTORY'
                ? 'bg-[#5E72E4] text-white'
                : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <History className="w-3.5 h-3.5 text-[#FFD700]" />
            <span>Alert History ({mergedHistory.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ACCURACY')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'ACCURACY'
                ? 'bg-[#5E72E4] text-white'
                : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5 text-[#11CDEF]" />
            <span>Accuracy &amp; Validation ({immutableAlertSnapshots.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void simulateSrHit()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-bold"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Trigger Test S&amp;R Alert</span>
          </button>
          <button
            type="button"
            onClick={() => void clearNotificationHistory()}
            disabled={mergedHistory.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FF3366]/40 bg-[#FF3366]/10 hover:bg-[#FF3366]/20 disabled:opacity-40 text-[#FF3366] text-xs font-bold"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Log</span>
          </button>
        </div>
      </div>

      {activeTab === 'ACCURACY' ? (
        <AccuracyValidationCentre />
      ) : (
        <>
          {/* Hero Header Card + 5-Metric Telemetry Strip */}
          <section className="rounded-xl border border-[#FFD700]/30 bg-[#111827] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#FFD700]/15 border border-[#FFD700]/35 flex items-center justify-center">
                  <History className="w-5 h-5 text-[#FFD700]" />
                </div>
                <div>
                  <h1 className="text-base font-bold text-[#F8FAFC]">
                    S&amp;R &amp; Entry-Zone Notification Audit Log
                  </h1>
                  <p className="text-xs text-[#94A3B8]">
                    Chronological triggered events with frozen analytical snapshots • Simulated test
                    alerts are explicitly labeled and excluded from live Accuracy Centre stats
                  </p>
                </div>
              </div>
            </div>

            {/* 5-Metric Telemetry Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 font-mono tabular-nums">
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">LIVE MARKET ALERTS</div>
                <div className="text-lg font-extrabold text-[#F8FAFC] mt-0.5">
                  {metrics.liveCount}
                </div>
              </div>
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">SIMULATED TESTS</div>
                <div className="text-lg font-extrabold text-[#11CDEF] mt-0.5">
                  {metrics.simulatedCount}
                </div>
              </div>
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">SUPPORT HITS</div>
                <div className="text-lg font-extrabold text-[#00E676] mt-0.5">
                  {metrics.supportHits}
                </div>
              </div>
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">RES / BREAKOUT</div>
                <div className="text-lg font-extrabold text-[#FF3366] mt-0.5">
                  {metrics.resOrBreakout}
                </div>
              </div>
              <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-3">
                <div className="text-[10px] text-[#64748B] uppercase">LAST TRIGGER LEVEL</div>
                <div className="text-xs font-bold text-[#FFD700] mt-1.5 truncate">
                  {metrics.latestLevelStr}
                </div>
              </div>
            </div>
          </section>

          {/* Alert History Pattern Conclusion */}
          <ModuleConclusionBar conclusion={alertHistoryConclusion} />

          {/* Search + Live/Simulated Toggle + Type Filter Chips + Dynamic Symbol Chips */}
          <div className="space-y-2.5">
            <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search triggered symbol, condition, or note..."
                  className="w-full pl-9 pr-8 py-2 rounded-lg bg-[#111827] border border-[#1E283D] text-xs text-[#F8FAFC] placeholder-[#64748B] focus:outline-none focus:border-[#11CDEF]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F8FAFC]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="inline-flex rounded-lg border border-[#1E283D] bg-[#111827] p-0.5 font-mono text-[11px]">
                {(
                  [
                    { id: 'ALL', label: `All (${metrics.total})` },
                    { id: 'LIVE_ONLY', label: `Live Only (${metrics.liveCount})` },
                    { id: 'SIMULATED_ONLY', label: `Simulated (${metrics.simulatedCount})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSimulationFilter(opt.id)}
                    className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                      simulationFilter === opt.id
                        ? 'bg-[#11CDEF]/20 text-[#11CDEF]'
                        : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {typeChips.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setTypeFilter(chip.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      typeFilter === chip.id
                        ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                        : 'bg-[#111827] border-[#1E283D] text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Dynamic Symbol Chips */}
            {symbolCounts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSymbolFilter('ALL')}
                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-bold border ${
                    symbolFilter === 'ALL'
                      ? 'bg-[#11CDEF]/15 border-[#11CDEF] text-[#11CDEF]'
                      : 'bg-[#111827] border-[#1E283D] text-[#94A3B8]'
                  }`}
                >
                  ALL ({mergedHistory.length})
                </button>
                {symbolCounts.map(([sym, count]) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => setSymbolFilter(sym)}
                    className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-bold border ${
                      symbolFilter === sym
                        ? 'bg-[#11CDEF]/15 border-[#11CDEF] text-[#11CDEF]'
                        : 'bg-[#111827] border-[#1E283D] text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {sym} ({count})
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* TriggeredSRNotificationHistoryCard List */}
          <div className="space-y-3">
            {filtered.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#283548] bg-[#111827] p-8 text-center text-xs text-[#94A3B8]">
                No triggered alerts match the current filter. Click &ldquo;Trigger Test S&amp;R
                Alert&rdquo; to simulate an institutional level hit (tagged SIMULATED).
              </div>
            ) : (
              filtered.map((item) => {
                const inst =
                  instruments.find((i) => i.symbol === item.symbol) ?? instruments[0];
                const dp = inst.decimalPlaces;
                const pipMult = getGeneralPipMultiplier(dp);
                const deltaPrice = inst.currentPrice - item.targetPrice;
                const deltaPips = deltaPrice * pipMult;
                const isSup =
                  item.condition === 'APPROACHING_SUPPORT' || item.condition === 'PRICE_BELOW';
                const ts = item.triggeredAt ?? item.createdAt;
                const isSim = isRecordSimulated(item);
                const linkedSnapshot = snapshotsByAlertId.get(item.id);

                return (
                  <article
                    key={item.id}
                    className={`rounded-xl border bg-[#111827] p-4 space-y-3 ${
                      isSim ? 'border-[#11CDEF]/35' : 'border-[#1E283D]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-extrabold text-[#F8FAFC]">
                          {item.symbol}
                        </span>
                        {isSim ? (
                          <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase border bg-[#11CDEF]/15 text-[#11CDEF] border-[#11CDEF]/40">
                            SIMULATED
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase border bg-[#00E676]/10 text-[#00E676] border-[#00E676]/30">
                            LIVE EVENT
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase border ${
                            isSup
                              ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35'
                              : 'bg-[#FF3366]/15 text-[#FF3366] border-[#FF3366]/35'
                          }`}
                        >
                          {getConditionLabel(item.condition)}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                        <strong className="text-[#FFD700]">{formatRelativeTime(ts)}</strong> •{' '}
                        {formatUtcTimestamp(ts)}
                      </div>
                    </div>

                    {/* 3-Column Telemetry Box */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono tabular-nums text-xs">
                      <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-2.5">
                        <div className="text-[10px] text-[#64748B]">TRIGGERING S&amp;R LEVEL</div>
                        <div className="text-sm font-bold text-[#FFD700] mt-0.5">
                          {formatPrice(item.targetPrice, dp)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-2.5">
                        <div className="text-[10px] text-[#64748B]">CURRENT MARK</div>
                        <div className="text-sm font-bold text-[#F8FAFC] mt-0.5">
                          {formatPrice(inst.currentPrice, dp)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] p-2.5">
                        <div className="text-[10px] text-[#64748B]">POST-TRIGGER Δ</div>
                        <div
                          className={`text-sm font-bold mt-0.5 ${
                            deltaPrice >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                          }`}
                        >
                          {deltaPips >= 0 ? '+' : ''}
                          {deltaPips.toFixed(1)} {getUnitLabel(inst)}
                        </div>
                      </div>
                    </div>

                    {item.note && (
                      <p className="text-xs text-[#CBD5E1] leading-relaxed">{item.note}</p>
                    )}

                    {/* Immutable Snapshot & Simulation Exclusion Bar */}
                    {(isSim || linkedSnapshot) && (
                      <div className="rounded-lg border border-[#1E283D] bg-[#0B1120] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-[#94A3B8]">
                          {isSim
                            ? 'Simulated trigger — recorded for channel auditing and excluded from live Accuracy Centre statistics.'
                            : `Frozen Snapshot (${linkedSnapshot!.timeframe} • ${linkedSnapshot!.recommendationAtTrigger}) • ${linkedSnapshot!.marketStructureSummary}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveTab('ACCURACY')}
                          className="text-[#11CDEF] hover:underline font-bold shrink-0"
                        >
                          Open Accuracy Centre →
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#1E283D]">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSymbol(item.symbol);
                          setActiveScreen('ANALYTICS');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#11CDEF]/50 text-xs font-semibold text-[#F8FAFC]"
                      >
                        <BarChart3 className="w-3.5 h-3.5 text-[#11CDEF]" />
                        <span>Chart</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void reArmAlert(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#283548] bg-[#1E293B] hover:border-[#FFD700]/50 text-xs font-semibold text-[#FFD700]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Re-Arm Level</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openPlaceTradeModal({
                            symbol: item.symbol,
                            type: isSup ? 'BUY' : 'SELL',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white"
                      >
                        <ShoppingCart className="w-3.5 h-3.5" />
                        <span>Order Ticket</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteAlert(item.id)}
                        className="p-1.5 rounded-lg border border-[#283548] bg-[#0B1120] text-[#64748B] hover:text-[#FF3366]"
                        title="Delete Record"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}

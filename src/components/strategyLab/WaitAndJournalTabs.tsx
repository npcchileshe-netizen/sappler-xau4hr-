import React, { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Camera,
  CheckCircle2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import { compressImageToJournalScreenshot } from '../../engine/strategyLab/storage';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import {
  buildResearchJournalConclusion,
  buildWaitAuditConclusion,
} from '../../engine/conclusions/strategyLabConclusions';
import type {
  JournalEntry,
  JournalScreenshot,
  ResultEnvironment,
  WaitAuditClassification,
} from '../../engine/strategyLab/types';

const WAIT_META: Record<
  WaitAuditClassification,
  { label: string; color: string; desc: string }
> = {
  CORRECTLY_AVOIDED: {
    label: 'Correctly Avoided',
    color: 'text-[#00E676]',
    desc: 'Price breached SL / invalidation before reaching target.',
  },
  MISSED_VALID_OPPORTUNITY: {
    label: 'Missed Valid Opportunity',
    color: 'text-[#FFD700]',
    desc: 'Price reached planned target without invalidating SL.',
  },
  NEVER_CONFIRMED: {
    label: 'Never Confirmed',
    color: 'text-[#11CDEF]',
    desc: 'Price stayed contained without hitting target or invalidation.',
  },
  INVALIDATED_SETUP: {
    label: 'Invalidated Setup',
    color: 'text-[#FF3366]',
    desc: 'Structure broke immediately against candidate thesis.',
  },
};

export function WaitEffectivenessTab() {
  const {
    lastBacktestResult,
    waitHorizonBars,
    setWaitHorizonBars,
    promoteWaitAuditToJournal,
    setActiveTab,
  } = useStrategyLabStore();

  const [filterClass, setFilterClass] = useState<'ALL' | WaitAuditClassification>('ALL');

  const audit = lastBacktestResult?.waitAudit ?? null;
  const filteredItems = useMemo(() => {
    if (!audit) return [];
    if (filterClass === 'ALL') return audit.items;
    return audit.items.filter((i) => i.classification === filterClass);
  }, [audit, filterClass]);

  const waitConclusion = useMemo(
    () => buildWaitAuditConclusion(audit),
    [audit]
  );

  if (!lastBacktestResult || !audit) {
    return (
      <div className="space-y-4">
        <ModuleConclusionBar conclusion={waitConclusion} />
        <section className="bg-[#111827] border border-[#283548] rounded-xl p-8 text-center space-y-2">
          <div className="text-sm font-extrabold text-[#F8FAFC]">
            Run a Backtest to Evaluate WAIT Decision Effectiveness
          </div>
          <p className="text-xs text-[#94A3B8] max-w-lg mx-auto">
            The WAIT Effectiveness module audits every WAIT checkpoint against subsequent verified candles to separate disciplined avoidance from overly restrictive filtering.
          </p>
          <button
            type="button"
            onClick={() => setActiveTab('BACKTEST')}
            className="mt-2 px-4 py-2 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white cursor-pointer"
          >
            Go to Backtest Engine →
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ModuleConclusionBar conclusion={waitConclusion} />
      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#FFD700]">
              WAIT EFFECTIVENESS AUDIT · {lastBacktestResult.strategy.version}
            </div>
            <h2 className="text-sm font-extrabold text-[#F8FAFC] mt-0.5">
              Post-Hoc Evaluation of WAIT Decisions Across Forward Bars
            </h2>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#94A3B8]">Forward Horizon:</span>
            {[8, 16, 24, 32].map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setWaitHorizonBars(h)}
                className={`px-2.5 py-1 rounded-lg border font-mono text-xs cursor-pointer ${
                  waitHorizonBars === h
                    ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                    : 'bg-[#090D1A] border-[#1E293B] text-[#94A3B8]'
                }`}
              >
                {h} bars
              </button>
            ))}
          </div>
        </div>

        <p className="text-xs text-[#CBD5E1]">{audit.filterQualityNote}</p>

        {/* 4 Outcome Buckets */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[#1E293B]">
          {(
            [
              ['CORRECTLY_AVOIDED', audit.correctlyAvoidedCount, audit.correctlyAvoidedPct],
              ['MISSED_VALID_OPPORTUNITY', audit.missedValidCount, audit.missedValidPct],
              ['NEVER_CONFIRMED', audit.neverConfirmedCount, audit.neverConfirmedPct],
              ['INVALIDATED_SETUP', audit.invalidatedSetupCount, audit.invalidatedSetupPct],
            ] as Array<[WaitAuditClassification, number, number | null]>
          ).map(([key, count, pct]) => {
            const meta = WAIT_META[key];
            const active = filterClass === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilterClass(active ? 'ALL' : key)}
                className={`text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#161F33] border-[#5E72E4]'
                    : 'bg-[#090D1A] border-[#1E293B] hover:border-[#283548]'
                }`}
              >
                <div className={`text-xs font-extrabold ${meta.color}`}>{meta.label}</div>
                <div className="text-xl font-mono font-extrabold tabular-nums text-[#F8FAFC] mt-1">
                  {count}{' '}
                  <span className="text-xs font-normal text-[#94A3B8]">
                    ({pct !== null ? `${pct.toFixed(1)}%` : '0%'})
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B] mt-1 leading-snug">{meta.desc}</p>
              </button>
            );
          })}
        </div>
      </section>

      <section className="bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
            Audited WAIT Checkpoints ({filteredItems.length} / {audit.totalWaitEvaluated})
          </h3>
          {filterClass !== 'ALL' && (
            <button
              type="button"
              onClick={() => setFilterClass('ALL')}
              className="text-xs font-semibold text-[#11CDEF] hover:underline cursor-pointer"
            >
              Show All Buckets
            </button>
          )}
        </div>

        {filteredItems.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#64748B]">
            No WAIT checkpoints match the selected classification filter.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#111827] text-[10px] uppercase tracking-wider text-[#64748B] border-b border-[#1E293B]">
                <tr>
                  <th className="py-2 pr-2">UTC Time</th>
                  <th className="py-2 px-2">Outcome</th>
                  <th className="py-2 px-2">Blocker</th>
                  <th className="py-2 px-2 text-right">MFE / MAE</th>
                  <th className="py-2 px-2">Post-Hoc Explanation</th>
                  <th className="py-2 pl-2 text-right">Journal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {filteredItems.slice(0, 100).map((item) => {
                  const meta = WAIT_META[item.classification];
                  return (
                    <tr key={item.id}>
                      <td className="py-2 pr-2 font-mono text-[#CBD5E1] whitespace-nowrap">
                        {item.timestampUtc.slice(5, 16)}
                      </td>
                      <td className={`py-2 px-2 font-mono font-bold whitespace-nowrap ${meta.color}`}>
                        {meta.label}
                      </td>
                      <td className="py-2 px-2 font-mono text-[#94A3B8] text-[11px]">
                        {item.primaryRejectionCode}
                      </td>
                      <td className="py-2 px-2 font-mono tabular-nums text-right text-[#CBD5E1] whitespace-nowrap">
                        {item.maxFavorableMoveR !== null ? `+${item.maxFavorableMoveR.toFixed(1)}R` : '—'} /{' '}
                        {item.maxAdverseMoveR !== null ? `${item.maxAdverseMoveR.toFixed(1)}R` : '—'}
                      </td>
                      <td className="py-2 px-2 text-[#94A3B8] text-[11px] leading-snug max-w-[360px]">
                        {item.explanation}
                      </td>
                      <td className="py-2 pl-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            promoteWaitAuditToJournal(item, lastBacktestResult.strategy);
                            setActiveTab('JOURNAL');
                          }}
                          className="text-[#11CDEF] hover:underline font-mono text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <BookOpen className="w-3 h-3" />
                          <span>Log</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function TradingJournalTab() {
  const {
    strategies,
    selectedStrategyId,
    journalEntries,
    addJournalEntry,
    updateJournalEntry,
    deleteJournalEntry,
  } = useStrategyLabStore();

  const activeStrategy =
    strategies.find((s) => s.id === selectedStrategyId) ?? strategies[0];

  const [selectedId, setSelectedId] = useState<string | null>(journalEntries[0]?.id ?? null);
  const [envFilter, setEnvFilter] = useState<'ALL' | ResultEnvironment>('ALL');
  const [lightboxShot, setLightboxShot] = useState<JournalScreenshot | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredEntries = useMemo(() => {
    if (envFilter === 'ALL') return journalEntries;
    return journalEntries.filter((e) => e.environment === envFilter);
  }, [journalEntries, envFilter]);

  const activeEntry: JournalEntry | null = useMemo(() => {
    if (filteredEntries.length === 0) return null;
    return filteredEntries.find((e) => e.id === selectedId) ?? filteredEntries[0];
  }, [filteredEntries, selectedId]);

  const handleCreateBlank = () => {
    const created = addJournalEntry({
      environment: 'PAPER_TRADING',
      strategyId: activeStrategy.id,
      strategyName: activeStrategy.name,
      strategyVersion: activeStrategy.version,
      symbol: activeStrategy.instrument,
      timeframe: activeStrategy.primaryTimeframe,
      decision: 'WAIT',
      netR: null,
      linkedTradeId: null,
      title: `Post-Trade Review · ${activeStrategy.instrument} (${new Date().toISOString().slice(0, 10)})`,
      moduleNarrative: '',
      observations: '',
      lessonsLearned: '',
      executionGrade: 'REVIEW',
      tags: [activeStrategy.version],
      screenshots: [],
    });
    setSelectedId(created.id);
  };

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeEntry) return;
    const added: JournalScreenshot[] = [];
    for (let i = 0; i < Math.min(files.length, 3); i++) {
      const f = files[i];
      if (!f.type.startsWith('image/')) continue;
      try {
        const shot = await compressImageToJournalScreenshot(f);
        added.push(shot);
      } catch {
        // Ignore unreadable image
      }
    }
    if (added.length > 0) {
      updateJournalEntry(activeEntry.id, {
        screenshots: [...activeEntry.screenshots, ...added].slice(0, 4),
      });
    }
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    if (!activeEntry) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          const shot = await compressImageToJournalScreenshot(file);
          updateJournalEntry(activeEntry.id, {
            screenshots: [...activeEntry.screenshots, shot].slice(0, 4),
          });
        }
      }
    }
  };

  const journalConclusion = useMemo(
    () => buildResearchJournalConclusion(journalEntries),
    [journalEntries]
  );

  const inputClass =
    'w-full rounded-lg bg-[#090D1A] border border-[#283548] px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]';

  return (
    <div className="space-y-4">
      <ModuleConclusionBar conclusion={journalConclusion} />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4" onPaste={(e) => void handlePaste(e)}>
      {/* Left: Journal Archive List */}
      <aside className="lg:col-span-4 bg-[#111827] border border-[#283548] rounded-xl p-4 space-y-3 h-fit">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
          <div>
            <h2 className="text-sm font-extrabold text-[#F8FAFC]">Trading Journal</h2>
            <p className="text-[11px] text-[#94A3B8]">
              {journalEntries.length} entry(ies) · Local storage + JSON backup
            </p>
          </div>
          <button
            type="button"
            onClick={handleCreateBlank}
            className="px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Entry</span>
          </button>
        </div>

        <select
          value={envFilter}
          onChange={(e) => setEnvFilter(e.target.value as 'ALL' | ResultEnvironment)}
          className="w-full rounded-lg bg-[#090D1A] border border-[#283548] px-2.5 py-1.5 text-xs text-[#CBD5E1]"
        >
          <option value="ALL">All Environments ({journalEntries.length})</option>
          <option value="HYPOTHETICAL_BACKTEST">Hypothetical Backtest</option>
          <option value="PAPER_TRADING">Paper Trading</option>
          <option value="ACTUAL_LIVE">Actual Live (Manual Log)</option>
        </select>

        {filteredEntries.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#64748B]">
            No journal entries yet. Create a new entry or click <span className="text-[#11CDEF]">Journal</span> on any backtest trade, paper trade, or WAIT audit row.
          </div>
        ) : (
          <div className="space-y-2 max-h-[520px] overflow-y-auto pr-0.5">
            {filteredEntries.map((entry) => {
              const selected = activeEntry?.id === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setSelectedId(entry.id)}
                  className={`w-full text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#161F33] border-[#5E72E4]'
                      : 'bg-[#090D1A] border-[#1E293B] hover:border-[#283548]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                    <span className="text-[#11CDEF] font-bold">
                      {entry.environment.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[#64748B]">{entry.createdAtUtc.slice(0, 10)}</span>
                  </div>
                  <div className="text-xs font-extrabold text-[#F8FAFC] mt-1 truncate">
                    {entry.title}
                  </div>
                  <div className="text-[11px] font-mono text-[#94A3B8] mt-0.5 flex items-center justify-between">
                    <span>
                      {entry.decision} · {entry.strategyVersion}
                    </span>
                    <span>
                      Grade {entry.executionGrade}
                      {entry.screenshots.length > 0 ? ` · ${entry.screenshots.length} img` : ''}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* Right: Post-Mortem Editor */}
      <section className="lg:col-span-8 bg-[#111827] border border-[#283548] rounded-xl p-4 sm:p-5 space-y-4">
        {!activeEntry ? (
          <div className="py-16 text-center text-xs text-[#64748B]">
            Select or create a Trading Journal entry to document decisions, module narratives, screenshots, and post-trade observations.
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#1E293B]">
              <div className="flex-1 min-w-0">
                <input
                  type="text"
                  value={activeEntry.title}
                  onChange={(e) => updateJournalEntry(activeEntry.id, { title: e.target.value })}
                  className="w-full bg-transparent text-sm font-extrabold text-[#F8FAFC] focus:outline-none border-b border-transparent focus:border-[#5E72E4] pb-0.5"
                />
                <div className="text-[11px] font-mono text-[#94A3B8] mt-1">
                  {activeEntry.strategyName} ({activeEntry.strategyVersion}) · {activeEntry.symbol}{' '}
                  {activeEntry.timeframe} · Updated {activeEntry.updatedAtUtc.slice(0, 19).replace('T', ' ')} UTC
                </div>
              </div>
              <button
                type="button"
                onClick={() => deleteJournalEntry(activeEntry.id)}
                className="p-2 rounded-lg bg-[#1E293B] hover:bg-[#FF3366]/20 text-[#94A3B8] hover:text-[#FF3366] cursor-pointer"
                title="Delete journal entry"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#64748B] mb-1">
                  Result Environment
                </label>
                <select
                  value={activeEntry.environment}
                  onChange={(e) =>
                    updateJournalEntry(activeEntry.id, {
                      environment: e.target.value as ResultEnvironment,
                    })
                  }
                  className={inputClass}
                >
                  <option value="HYPOTHETICAL_BACKTEST">Hypothetical Backtest</option>
                  <option value="PAPER_TRADING">Paper Trading</option>
                  <option value="ACTUAL_LIVE">Actual Live (Manual)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#64748B] mb-1">
                  Decision
                </label>
                <select
                  value={activeEntry.decision}
                  onChange={(e) =>
                    updateJournalEntry(activeEntry.id, {
                      decision: e.target.value as 'BUY' | 'SELL' | 'WAIT',
                    })
                  }
                  className={inputClass}
                >
                  <option value="BUY">BUY</option>
                  <option value="SELL">SELL</option>
                  <option value="WAIT">WAIT</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#64748B] mb-1">
                  Realized Net R
                </label>
                <input
                  type="number"
                  step={0.1}
                  placeholder="Optional"
                  value={activeEntry.netR ?? ''}
                  onChange={(e) =>
                    updateJournalEntry(activeEntry.id, {
                      netR: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                  className={`${inputClass} font-mono tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#64748B] mb-1">
                  Execution Grade
                </label>
                <select
                  value={activeEntry.executionGrade}
                  onChange={(e) =>
                    updateJournalEntry(activeEntry.id, {
                      executionGrade: e.target.value as JournalEntry['executionGrade'],
                    })
                  }
                  className={inputClass}
                >
                  <option value="A">A – Rule-Perfect</option>
                  <option value="B">B – Minor Slip</option>
                  <option value="C">C – Rule Deviation</option>
                  <option value="REVIEW">Pending Review</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#94A3B8] mb-1">
                Captured Module Narrative Snapshot
              </label>
              <textarea
                rows={3}
                value={activeEntry.moduleNarrative}
                onChange={(e) =>
                  updateJournalEntry(activeEntry.id, { moduleNarrative: e.target.value })
                }
                placeholder="Automated market structure, S&R, sweep, and entry/exit rationale..."
                className={`${inputClass} font-mono text-[11px]`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#94A3B8] mb-1">
                  Post-Trade Observations
                </label>
                <textarea
                  rows={4}
                  value={activeEntry.observations}
                  onChange={(e) =>
                    updateJournalEntry(activeEntry.id, { observations: e.target.value })
                  }
                  placeholder="How did price behave around the H1 sweep and M15 retest? Was liquidity cleanly reclaimed?"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#94A3B8] mb-1">
                  Actionable Lessons / Rule Refinement Ideas
                </label>
                <textarea
                  rows={4}
                  value={activeEntry.lessonsLearned}
                  onChange={(e) =>
                    updateJournalEntry(activeEntry.id, { lessonsLearned: e.target.value })
                  }
                  placeholder="What hypothesis adjustment should be tested out-of-sample in the next strategy version?"
                  className={inputClass}
                />
              </div>
            </div>

            {/* Optional Local Screenshots (Upload or Ctrl+V Paste, Auto-Compressed) */}
            <div className="pt-3 border-t border-[#1E293B] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-[#F8FAFC]">
                    Chart Screenshots ({activeEntry.screenshots.length}/4)
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    Upload an image or paste directly from clipboard (auto-compressed for local storage).
                  </div>
                </div>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleAttachFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-xs font-bold text-[#CBD5E1] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Attach Screenshot</span>
                  </button>
                </div>
              </div>

              {activeEntry.screenshots.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {activeEntry.screenshots.map((shot) => (
                    <div
                      key={shot.id}
                      className="relative group rounded-lg overflow-hidden border border-[#283548] bg-[#090D1A]"
                    >
                      <img
                        src={shot.dataUrl}
                        alt={shot.name}
                        onClick={() => setLightboxShot(shot)}
                        className="w-full h-24 object-cover cursor-pointer hover:opacity-90"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updateJournalEntry(activeEntry.id, {
                            screenshots: activeEntry.screenshots.filter((s) => s.id !== shot.id),
                          })
                        }
                        className="absolute top-1 right-1 p-1 rounded bg-[#090D1A]/85 text-[#CBD5E1] hover:text-[#FF3366] cursor-pointer"
                        aria-label="Remove screenshot"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      <div className="px-2 py-1 text-[10px] font-mono text-[#94A3B8] truncate">
                        {shot.sizeKb} KB
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-[#00E676] font-mono">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Auto-saved to browser local storage</span>
            </div>
          </>
        )}
      </section>

      {lightboxShot && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setLightboxShot(null)}
        >
          <div
            className="max-w-4xl w-full bg-[#111827] border border-[#283548] rounded-xl p-3 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between text-xs font-mono text-[#CBD5E1]">
              <span>
                {lightboxShot.name} · {lightboxShot.sizeKb} KB
              </span>
              <button
                type="button"
                onClick={() => setLightboxShot(null)}
                className="p-1 rounded hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxShot.dataUrl}
              alt={lightboxShot.name}
              className="w-full max-h-[78vh] object-contain rounded-lg bg-[#090D1A]"
            />
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

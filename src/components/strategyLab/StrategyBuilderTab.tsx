import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  CopyPlus,
  History,
  Info,
  Play,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useStrategyLabStore } from '../../store/useStrategyLabStore';
import {
  BUILDER_SETTING_HELP,
  STRATEGY_GLOSSARY_TERMS,
} from '../../engine/strategyLab/builderHelp';
import { ModuleConclusionBar } from '../conclusions/ModuleConclusionBar';
import { buildStrategyBuilderConclusion } from '../../engine/conclusions/strategyLabConclusions';
import {
  PROMOTION_STATUS_META,
  resolveEffectivePromotionStatus,
} from '../../engine/strategyLab/validationEngine';
import type {
  AmdConditionMode,
  EmaConditionMode,
  EntryConfirmationMode,
  LiquiditySweepMode,
  NewsRestrictionPolicy,
  RuleEnforcementMode,
  SRConditionMode,
  StopLossMethodology,
  StrategyRulesConfig,
  StructureRequirementMode,
  TakeProfitMethodology,
} from '../../engine/strategyLab/types';
import type { TimeframeCode } from '../../types/argon';

const SUPPORTING_TF_OPTIONS: TimeframeCode[] = ['D1', 'H4', 'H1', 'M30', 'M15'];
const PRIMARY_TF_OPTIONS: TimeframeCode[] = ['M5', 'M15', 'M30', 'H1', 'H4'];

function SettingLabel({
  fieldKey,
  label,
  openHelpKey,
  setOpenHelpKey,
}: {
  fieldKey: string;
  label: string;
  openHelpKey: string | null;
  setOpenHelpKey: (key: string | null) => void;
}) {
  const help = BUILDER_SETTING_HELP[fieldKey];
  const isOpen = openHelpKey === fieldKey;

  return (
    <div className="mb-1 relative">
      <div className="flex items-center justify-between gap-1.5">
        <label className="text-[11px] font-semibold text-[#94A3B8] leading-tight">
          {label}
        </label>
        {help && (
          <button
            type="button"
            onClick={() => setOpenHelpKey(isOpen ? null : fieldKey)}
            aria-label={`Explain ${label}`}
            title={`Plain-English guide: ${label}`}
            className={`p-0.5 rounded transition-colors cursor-pointer shrink-0 ${
              isOpen
                ? 'text-[#11CDEF] bg-[#11CDEF]/15'
                : 'text-[#64748B] hover:text-[#11CDEF]'
            }`}
          >
            <Info className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isOpen && help && (
        <div className="mt-1.5 mb-1.5 rounded-lg bg-[#090D1A] border border-[#11CDEF]/45 p-2.5 text-[11px] space-y-1.5 shadow-lg">
          <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#1E293B]">
            <span className="font-bold text-[#F8FAFC]">{help.title}</span>
            <button
              type="button"
              onClick={() => setOpenHelpKey(null)}
              className="text-[#64748B] hover:text-[#F8FAFC] cursor-pointer"
              aria-label="Close explanation"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[#CBD5E1] leading-snug">
            <span className="text-[#94A3B8] font-semibold">Controls: </span>
            {help.controls}
          </p>
          <p className="text-[#CBD5E1] leading-snug">
            <span className="text-[#00E676] font-semibold">BUY impact: </span>
            {help.buyImpact}
          </p>
          <p className="text-[#CBD5E1] leading-snug">
            <span className="text-[#FF3366] font-semibold">SELL impact: </span>
            {help.sellImpact}
          </p>
          <p className="text-[#CBD5E1] leading-snug">
            <span className="text-[#FFD700] font-semibold">When unmet: </span>
            {help.whenUnmet}
          </p>
        </div>
      )}
    </div>
  );
}

function SectionBlock({
  code,
  title,
  subtitle,
  children,
}: {
  code: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="pt-3.5 border-t border-[#1E293B] first:pt-0 first:border-t-0 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono font-extrabold text-[#11CDEF] uppercase tracking-wider">
            Section {code}
          </span>
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
            {title}
          </h3>
        </div>
        <span className="text-[11px] text-[#64748B]">{subtitle}</span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">{children}</div>
    </div>
  );
}

export function StrategyBuilderTab() {
  const {
    strategies,
    selectedStrategyId,
    setSelectedStrategyId,
    activeDeployment,
    backtestArchive,
    paperState,
    saveNewStrategyVersion,
    deleteStrategyVersion,
    setStrategyStatus,
    resetExperiment001Preset,
    runBacktestForStrategy,
    setActiveTab,
    setBacktestSubView,
  } = useStrategyLabStore();

  const inspectedStrategy =
    strategies.find((s) => s.id === selectedStrategyId) ?? strategies[0];

  const [name, setName] = useState(inspectedStrategy.name);
  const [hypothesis, setHypothesis] = useState(inspectedStrategy.hypothesis);
  const [changelog, setChangelog] = useState('');
  const [instrument, setInstrument] = useState(inspectedStrategy.instrument);
  const [primaryTimeframe, setPrimaryTimeframe] = useState<TimeframeCode>(
    inspectedStrategy.primaryTimeframe
  );
  const [supportingTimeframes, setSupportingTimeframes] = useState<TimeframeCode[]>([
    ...inspectedStrategy.supportingTimeframes,
  ]);
  const [rules, setRules] = useState<StrategyRulesConfig>({ ...inspectedStrategy.rules });
  const [openHelpKey, setOpenHelpKey] = useState<string | null>(null);
  const [showGlossary, setShowGlossary] = useState(false);
  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [leftPaneView, setLeftPaneView] = useState<'VERSIONS' | 'ARCHIVE'>('VERSIONS');

  useEffect(() => {
    setName(inspectedStrategy.name);
    setHypothesis(inspectedStrategy.hypothesis);
    setChangelog('');
    setInstrument(inspectedStrategy.instrument);
    setPrimaryTimeframe(inspectedStrategy.primaryTimeframe);
    setSupportingTimeframes([...inspectedStrategy.supportingTimeframes]);
    setRules({ ...inspectedStrategy.rules });
  }, [inspectedStrategy.id]);

  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase();
    if (!q) return STRATEGY_GLOSSARY_TERMS;
    return STRATEGY_GLOSSARY_TERMS.filter(
      (g) =>
        g.term.toLowerCase().includes(q) ||
        g.fullName.toLowerCase().includes(q) ||
        g.plainEnglish.toLowerCase().includes(q)
    );
  }, [glossaryQuery]);

  const archiveCountByStrategyId = useMemo(() => {
    const map = new Map<string, { count: number; latestNetR: number | null; latestTrades: number }>();
    for (const snap of backtestArchive) {
      const existing = map.get(snap.strategyId);
      if (!existing) {
        map.set(snap.strategyId, {
          count: 1,
          latestNetR: snap.metrics.totalNetR,
          latestTrades: snap.metrics.totalClosedTrades,
        });
      } else {
        existing.count += 1;
      }
    }
    return map;
  }, [backtestArchive]);

  const updateRule = <K extends keyof StrategyRulesConfig>(
    key: K,
    value: StrategyRulesConfig[K]
  ) => {
    setRules((prev) => ({ ...prev, [key]: value }));
  };

  const toggleSupportingTf = (tf: TimeframeCode) => {
    setSupportingTimeframes((prev) =>
      prev.includes(tf) ? prev.filter((item) => item !== tf) : [...prev, tf]
    );
  };

  const handleSave = (asNewFamily: boolean, runAfter = false) => {
    const saved = saveNewStrategyVersion({
      baseStrategyId: inspectedStrategy.id,
      name,
      hypothesis,
      changelog: changelog || (asNewFamily ? 'New strategy baseline' : 'Parameter iteration'),
      instrument,
      primaryTimeframe,
      supportingTimeframes: supportingTimeframes.length > 0 ? supportingTimeframes : ['H4', 'H1'],
      rules,
      asNewFamily,
    });
    if (runAfter) {
      runBacktestForStrategy(saved.id);
      setBacktestSubView('REPLAY');
      setActiveTab('BACKTEST');
    }
  };

  const builderConclusion = useMemo(
    () =>
      buildStrategyBuilderConclusion({
        ...inspectedStrategy,
        name,
        instrument,
        primaryTimeframe,
        supportingTimeframes,
        rules,
      }),
    [inspectedStrategy, name, instrument, primaryTimeframe, supportingTimeframes, rules]
  );

  const inputClass =
    'w-full rounded-lg bg-[#090D1A] border border-[#283548] px-2.5 py-1.5 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#5E72E4]';

  return (
    <div className="space-y-4">
      {/* Live Strategy Rule Configuration Conclusion */}
      <ModuleConclusionBar conclusion={builderConclusion} />

      {/* Plain-English Strategy Glossary Drawer (Toggleable) */}
      {showGlossary && (
        <section className="bg-[#111827] border border-[#11CDEF]/45 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#11CDEF]" />
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#F8FAFC]">
                Plain-English Strategy Glossary ({STRATEGY_GLOSSARY_TERMS.length} Core Concepts)
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={glossaryQuery}
                  onChange={(e) => setGlossaryQuery(e.target.value)}
                  placeholder="Filter terms (BOS, ATR, AMD...)"
                  className="rounded-lg bg-[#090D1A] border border-[#283548] pl-8 pr-2.5 py-1 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#11CDEF] w-52"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowGlossary(false)}
                className="p-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-[#CBD5E1] cursor-pointer"
                aria-label="Close glossary"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {filteredGlossary.map((item) => (
              <div
                key={item.term}
                className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-3 space-y-1"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-mono font-extrabold text-[#11CDEF]">
                    {item.term}
                  </span>
                  <span className="text-[10px] text-[#94A3B8] truncate">{item.fullName}</span>
                </div>
                <p className="text-[11px] text-[#CBD5E1] leading-snug">{item.plainEnglish}</p>
                <p className="text-[10px] text-[#64748B] leading-snug pt-0.5">
                  <strong className="text-[#94A3B8]">In Lab:</strong> {item.inStrategyLab}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column: Immutable Version History & Archived Backtest Snapshots */}
        <aside className="lg:col-span-4 bg-[#111827] border border-[#283548] rounded-xl p-3.5 space-y-3 h-fit">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#1E293B]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setLeftPaneView('VERSIONS')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer ${
                  leftPaneView === 'VERSIONS'
                    ? 'bg-[#5E72E4]/20 text-[#F8FAFC] border border-[#5E72E4]/60'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                Versions ({strategies.length})
              </button>
              <button
                type="button"
                onClick={() => setLeftPaneView('ARCHIVE')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                  leftPaneView === 'ARCHIVE'
                    ? 'bg-[#11CDEF]/15 text-[#11CDEF] border border-[#11CDEF]/50'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                <History className="w-3 h-3" />
                <span>Archive ({backtestArchive.length})</span>
              </button>
            </div>
            <button
              type="button"
              onClick={resetExperiment001Preset}
              title="Restore Experiment 001 baseline presets"
              className="px-2 py-1 rounded-md bg-[#1E293B] hover:bg-[#283548] text-[11px] font-semibold text-[#CBD5E1] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset 001</span>
            </button>
          </div>

          {leftPaneView === 'VERSIONS' ? (
            <div className="space-y-2 max-h-[680px] overflow-y-auto pr-0.5">
              {strategies.map((s) => {
                const isSelected = s.id === inspectedStrategy.id;
                const isDeployedControl = s.id === activeDeployment.strategyId;
                const arch = archiveCountByStrategyId.get(s.id);
                const isPaperArmed = paperState.enabledStrategyIds.includes(s.id);
                const promoStatus = resolveEffectivePromotionStatus(s, paperState.enabledStrategyIds);
                const promoMeta = PROMOTION_STATUS_META[promoStatus];
                const badgeLabel =
                  s.status === 'ARCHIVED'
                    ? 'Archived'
                    : isPaperArmed
                      ? 'Paper'
                      : arch
                        ? 'Backtested'
                        : 'Draft';

                return (
                  <div
                    key={s.id}
                    className={`rounded-lg border p-3 transition-colors ${
                      isSelected
                        ? 'bg-[#161F33] border-[#5E72E4]'
                        : 'bg-[#090D1A] border-[#1E293B] hover:border-[#283548]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedStrategyId(s.id)}
                        className="text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-[#F8FAFC] truncate">
                            {s.name}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {isDeployedControl && (
                              <span className="text-[9px] font-mono font-extrabold px-1.5 py-0.5 rounded bg-[#00E676]/20 border border-[#00E676]/50 text-[#00E676]">
                                ACTIVE
                              </span>
                            )}
                            {s.optimizationRole && s.optimizationRole !== 'CUSTOM' && (
                              <span
                                className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded ${
                                  s.optimizationRole === 'BASELINE'
                                    ? 'bg-[#00E676]/15 text-[#00E676]'
                                    : 'bg-[#11CDEF]/15 text-[#11CDEF]'
                                }`}
                              >
                                {s.optimizationRole === 'BASELINE'
                                  ? 'V0'
                                  : s.optimizationRole === 'OPT_A_M15'
                                    ? 'OPT-A'
                                    : s.optimizationRole === 'OPT_B_SR'
                                      ? 'OPT-B'
                                      : s.optimizationRole === 'OPT_C_COMBINED'
                                        ? 'OPT-C'
                                        : s.optimizationRole === 'OPT_D_SWEEP'
                                          ? 'OPT-D'
                                          : 'STRICT'}
                              </span>
                            )}
                            <span
                              className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${promoMeta.badgeClass}`}
                              title={promoMeta.description}
                            >
                              {promoMeta.shortLabel}
                            </span>
                            <span className="text-[10px] font-mono text-[#94A3B8]">
                              {badgeLabel}
                            </span>
                          </div>
                        </div>
                        <div className="text-[11px] font-mono text-[#11CDEF] mt-0.5">
                          {s.version} · {s.instrument} · {s.primaryTimeframe} ({s.supportingTimeframes.join('+')})
                        </div>
                        <p className="text-[11px] text-[#94A3B8] mt-1 line-clamp-2 leading-snug">
                          {s.changelog || s.hypothesis}
                        </p>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0">
                        {!s.isPreset && (
                          <button
                            type="button"
                            onClick={() =>
                              setStrategyStatus(
                                s.id,
                                s.status === 'ARCHIVED' ? 'DRAFT' : 'ARCHIVED'
                              )
                            }
                            title={s.status === 'ARCHIVED' ? 'Restore from Archive' : 'Mark version Archived'}
                            className="p-1 rounded text-[#64748B] hover:text-[#FFD700] hover:bg-[#1E293B] cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!s.isPreset && (
                          <button
                            type="button"
                            onClick={() => deleteStrategyVersion(s.id)}
                            title="Delete custom version"
                            className="p-1 rounded text-[#64748B] hover:text-[#FF3366] hover:bg-[#1E293B] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 pt-2 border-t border-[#1E293B] flex items-center justify-between text-[10px] font-mono text-[#64748B]">
                      <span>
                        {arch
                          ? `${arch.count} run(s) · ${arch.latestTrades}t · ${(arch.latestNetR ?? 0) >= 0 ? '+' : ''}${(arch.latestNetR ?? 0).toFixed(2)}R`
                          : `Target ${s.rules.targetRMultiple.toFixed(1)}R · Min 1:${s.rules.minRiskReward.toFixed(1)}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedStrategyId(s.id);
                          runBacktestForStrategy(s.id);
                          setBacktestSubView('REPLAY');
                          setActiveTab('BACKTEST');
                        }}
                        className="text-[#00E676] hover:underline font-bold cursor-pointer"
                      >
                        Run Backtest →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2 max-h-[680px] overflow-y-auto pr-0.5">
              {backtestArchive.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#64748B]">
                  No archived backtest snapshots yet. Every backtest run is archived immutably here so saving new versions never overwrites historical evidence.
                </div>
              ) : (
                backtestArchive.map((snap) => (
                  <div
                    key={snap.runId}
                    className="rounded-lg bg-[#090D1A] border border-[#1E293B] p-2.5 space-y-1 text-[11px] font-mono tabular-nums"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#11CDEF] truncate">
                        {snap.strategyName.slice(0, 22)} · {snap.strategyVersion}
                      </span>
                      <span
                        className={`font-extrabold shrink-0 ${
                          snap.metrics.totalNetR >= 0 ? 'text-[#00E676]' : 'text-[#FF3366]'
                        }`}
                      >
                        {snap.metrics.totalNetR >= 0 ? '+' : ''}
                        {snap.metrics.totalNetR.toFixed(2)}R
                      </span>
                    </div>
                    <div className="text-[10px] text-[#94A3B8] flex items-center justify-between">
                      <span>
                        {snap.metrics.totalClosedTrades}t · WR{' '}
                        {snap.metrics.winRatePct !== null
                          ? `${snap.metrics.winRatePct.toFixed(0)}%`
                          : '—'}{' '}
                        · DD -{snap.metrics.maxDrawdownR.toFixed(2)}R
                      </span>
                      <span className="text-[#64748B]">{snap.executedAtUtc.slice(5, 16)}</span>
                    </div>
                    <div className="text-[10px] text-[#64748B]">
                      {snap.dateRangeStartUtc?.slice(0, 10) ?? '—'} →{' '}
                      {snap.dateRangeEndUtc?.slice(0, 10) ?? '—'} ({snap.barsReplayed} bars)
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </aside>

        {/* Right Column: Structured Strategy Builder (Sections A–I) */}
        <section className="lg:col-span-8 bg-[#111827] border border-[#283548] rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1E293B]">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-extrabold text-[#F8FAFC]">
                  Strategy Rule Builder (Sections A–I)
                </h2>
                <button
                  type="button"
                  onClick={() => setShowGlossary((v) => !v)}
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                    showGlossary
                      ? 'bg-[#11CDEF]/15 border-[#11CDEF]/50 text-[#11CDEF]'
                      : 'bg-[#090D1A] border-[#283548] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  <BookOpen className="w-3 h-3" />
                  <span>Glossary</span>
                </button>
              </div>
              <p className="text-[11px] text-[#94A3B8] mt-0.5">
                Editing research draft from <span className="font-mono text-[#FFD700]">{inspectedStrategy.version}</span> · Active Control stays{' '}
                <span className="font-mono text-[#00E676]">
                  {activeDeployment.strategyName} ({activeDeployment.strategyVersion})
                </span>{' '}
                · Click any <span className="text-[#11CDEF] font-mono">(i)</span> icon for plain-English BUY/SELL impact.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleSave(true, false)}
                className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-xs font-bold text-[#F8FAFC] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <CopyPlus className="w-3.5 h-3.5" />
                <span>Clone New</span>
              </button>
              <button
                type="button"
                onClick={() => handleSave(false, false)}
                className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#283548] text-xs font-bold text-[#11CDEF] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Version</span>
              </button>
              <button
                type="button"
                onClick={() => handleSave(false, true)}
                className="px-3 py-1.5 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Save &amp; Backtest</span>
              </button>
            </div>
          </div>

          {/* Section A: Experiment Metadata */}
          <SectionBlock
            code="A"
            title="Experiment Metadata"
            subtitle="Identity, instrument, hypothesis & version changelog"
          >
            <div>
              <SettingLabel
                fieldKey="name"
                label="Strategy Name"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <SettingLabel
                fieldKey="instrument"
                label="Trading Instrument"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={instrument}
                onChange={(e) => setInstrument(e.target.value)}
                className={inputClass}
              >
                <option value="XAU/USD">XAU/USD (Spot Gold)</option>
                <option value="XAG/USD">XAG/USD (Spot Silver)</option>
                <option value="EUR/USD">EUR/USD</option>
                <option value="GBP/USD">GBP/USD</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <SettingLabel
                fieldKey="hypothesis"
                label="Trading Hypothesis"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <textarea
                rows={2}
                value={hypothesis}
                onChange={(e) => setHypothesis(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="md:col-span-2">
              <SettingLabel
                fieldKey="changelog"
                label="Version Changelog Note"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <input
                type="text"
                placeholder="e.g., Relaxed S&R proximity from 1.8 to 2.2 ATR after Rule Effectiveness audit"
                value={changelog}
                onChange={(e) => setChangelog(e.target.value)}
                className={inputClass}
              />
            </div>
          </SectionBlock>

          {/* Section B: Timeframes & Market Structure */}
          <SectionBlock
            code="B"
            title="Timeframes & Market Structure"
            subtitle="Causal multi-timeframe bias and execution cadence"
          >
            <div>
              <SettingLabel
                fieldKey="primaryTimeframe"
                label="Primary Execution Timeframe"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={primaryTimeframe}
                onChange={(e) => setPrimaryTimeframe(e.target.value as TimeframeCode)}
                className={inputClass}
              >
                {PRIMARY_TF_OPTIONS.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <SettingLabel
                fieldKey="supportingTimeframes"
                label="Supporting Higher Timeframes"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <div className="flex flex-wrap gap-1.5">
                {SUPPORTING_TF_OPTIONS.map((tf) => {
                  const active = supportingTimeframes.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => toggleSupportingTf(tf)}
                      className={`px-2.5 py-1 rounded-md border text-xs font-mono font-bold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#5E72E4]/20 border-[#5E72E4] text-[#F8FAFC]'
                          : 'bg-[#090D1A] border-[#1E293B] text-[#64748B] hover:text-[#CBD5E1]'
                      }`}
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <SettingLabel
                fieldKey="structureMode"
                label="Market Structure Requirement"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.structureMode}
                onChange={(e) =>
                  updateRule('structureMode', e.target.value as StructureRequirementMode)
                }
                className={inputClass}
              >
                <option value="HTF_TREND_ALIGNED">HTF Trend Aligned (Default 001)</option>
                <option value="ANY_CONFIRMED_TREND">HTF or Primary Trend Confirmed</option>
                <option value="BREAKOUT_OR_REVERSAL">Breakout or Reversal Structure</option>
              </select>
            </div>
            <div>
              <SettingLabel
                fieldKey="structureTimeframe"
                label="Structure Anchor Timeframe"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.structureTimeframe}
                onChange={(e) =>
                  updateRule('structureTimeframe', e.target.value as TimeframeCode)
                }
                className={inputClass}
              >
                <option value="H4">H4 (4-Hour Institutional)</option>
                <option value="H1">H1 (1-Hour Intermediate)</option>
                <option value="M15">M15 (Intraday Execution)</option>
              </select>
            </div>
          </SectionBlock>

          {/* Section C: Support & Resistance Rules */}
          <SectionBlock
            code="C"
            title="Support & Resistance Rules"
            subtitle="Structural level interaction and ATR distance tolerance"
          >
            <div>
              <SettingLabel
                fieldKey="srMode"
                label="Support & Resistance Condition"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.srMode}
                onChange={(e) => updateRule('srMode', e.target.value as SRConditionMode)}
                className={inputClass}
              >
                <option value="NEAR_KEY_ZONE">Near Key S&amp;R Zone</option>
                <option value="RETEST_OF_BROKEN_LEVEL">Retest of Broken Level</option>
                <option value="ANY_STRUCTURAL_SPACE">Any Open Structural Space</option>
              </select>
            </div>
            <div>
              <SettingLabel
                fieldKey="srProximityAtr"
                label="S&R Zone Tolerance (ATR)"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <input
                type="number"
                step={0.1}
                min={0.4}
                max={4.0}
                value={rules.srProximityAtr}
                onChange={(e) => updateRule('srProximityAtr', Number(e.target.value) || 1.5)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
          </SectionBlock>

          {/* Section D: Liquidity Sweep Rules */}
          <SectionBlock
            code="D"
            title="Liquidity Sweep Rules"
            subtitle="SSL / BSL stop-hunt detection and lookback freshness"
          >
            <div>
              <SettingLabel
                fieldKey="liquiditySweepMode"
                label="Liquidity Sweep Condition"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.liquiditySweepMode}
                onChange={(e) =>
                  updateRule('liquiditySweepMode', e.target.value as LiquiditySweepMode)
                }
                className={inputClass}
              >
                <option value="H1_OR_PRIMARY_SWEEP">H1 or Primary Sweep Required</option>
                <option value="H1_SWEEP_REQUIRED">Strict H1 Sweep Required</option>
                <option value="SUPPORTING_ONLY">Supporting Only (Non-Blocking)</option>
                <option value="DISABLED">Disabled</option>
              </select>
            </div>
            <div>
              <SettingLabel
                fieldKey="liquidityLookbackBars"
                label="Sweep Lookback (Bars)"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <input
                type="number"
                min={4}
                max={40}
                value={rules.liquidityLookbackBars}
                onChange={(e) =>
                  updateRule('liquidityLookbackBars', Number(e.target.value) || 18)
                }
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
          </SectionBlock>

          {/* Section E: AMD Phase Rules */}
          <SectionBlock
            code="E"
            title="AMD Phase Rules"
            subtitle="Accumulation, Manipulation & Distribution cycle gating"
          >
            <div className="md:col-span-2">
              <SettingLabel
                fieldKey="amdMode"
                label="AMD Phase Condition"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.amdMode}
                onChange={(e) => updateRule('amdMode', e.target.value as AmdConditionMode)}
                className={inputClass}
              >
                <option value="SUPPORTING_ONLY">Supporting Evidence Only</option>
                <option value="NO_COUNTER_DISTRIBUTION">Block Counter-Distribution</option>
                <option value="MANIPULATION_OR_DISTRIBUTION">
                  Require Manipulation / Distribution
                </option>
                <option value="DISABLED">Disabled</option>
              </select>
            </div>
          </SectionBlock>

          {/* Section F: Indicator Rules (EMA) */}
          <SectionBlock
            code="F"
            title="Indicator Rules (EMA)"
            subtitle="SMA-seeded exponential moving average alignment"
          >
            <div>
              <SettingLabel
                fieldKey="emaMode"
                label="EMA Alignment Logic"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.emaMode}
                onChange={(e) => updateRule('emaMode', e.target.value as EmaConditionMode)}
                className={inputClass}
              >
                <option value="EMA20_ABOVE_EMA50_SUPPORTING">EMA Fast/Slow Stack or Slope</option>
                <option value="PRICE_AND_STACK_ALIGNED">Strict Price + EMA Stack</option>
                <option value="PRICE_SIDE_OF_EMA50">Price Side of Slow EMA</option>
                <option value="DISABLED">Disabled</option>
              </select>
            </div>
            <div>
              <SettingLabel
                fieldKey="emaEnforcement"
                label="EMA Enforcement Mode"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.emaEnforcement}
                onChange={(e) =>
                  updateRule('emaEnforcement', e.target.value as RuleEnforcementMode)
                }
                className={inputClass}
              >
                <option value="SUPPORTING">Supporting Indicator (Default 001)</option>
                <option value="REQUIRED">Mandatory Gate</option>
                <option value="DISABLED">Disabled</option>
              </select>
            </div>
            <div>
              <SettingLabel
                fieldKey="emaFastPeriod"
                label="Fast EMA Period"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <input
                type="number"
                min={5}
                max={60}
                value={rules.emaFastPeriod}
                onChange={(e) => updateRule('emaFastPeriod', Number(e.target.value) || 20)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
            <div>
              <SettingLabel
                fieldKey="emaSlowPeriod"
                label="Slow EMA Period"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <input
                type="number"
                min={15}
                max={200}
                value={rules.emaSlowPeriod}
                onChange={(e) => updateRule('emaSlowPeriod', Number(e.target.value) || 50)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
          </SectionBlock>

          {/* Section G: Entry Confirmation Rules */}
          <SectionBlock
            code="G"
            title="Entry Confirmation Rules"
            subtitle="Closed-candle trigger on primary execution timeframe"
          >
            <div className="md:col-span-2">
              <SettingLabel
                fieldKey="entryConfirmation"
                label="Entry Confirmation Trigger"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.entryConfirmation}
                onChange={(e) =>
                  updateRule('entryConfirmation', e.target.value as EntryConfirmationMode)
                }
                className={inputClass}
              >
                <option value="M15_BOS_RETEST">M15 BOS + Retest / Confirm Close</option>
                <option value="BOS_CLOSE">Primary TF BOS Close</option>
                <option value="REJECTION_ENGULFING">Rejection / Engulfing Candle</option>
                <option value="SWEEP_RECLAIM_CLOSE">Sweep Reclaim Close</option>
              </select>
            </div>
          </SectionBlock>

          {/* Section H: Risk Management Rules */}
          <SectionBlock
            code="H"
            title="Risk Management Rules"
            subtitle="Stop-loss placement, wick buffer, take-profit & minimum R:R"
          >
            <div>
              <SettingLabel
                fieldKey="stopLossMethod"
                label="Stop-Loss Methodology"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.stopLossMethod}
                onChange={(e) =>
                  updateRule('stopLossMethod', e.target.value as StopLossMethodology)
                }
                className={inputClass}
              >
                <option value="STRUCTURAL_INVALIDATION">Beyond Structural Invalidation</option>
                <option value="SWING_EXTREME">Recent Swing Extreme</option>
                <option value="ATR_MULTIPLE">ATR Volatility Multiple</option>
              </select>
            </div>
            <div>
              <SettingLabel
                fieldKey="stopLossAtrBuffer"
                label="SL Wick Buffer (ATR)"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <input
                type="number"
                step={0.05}
                min={0.05}
                max={1.5}
                value={rules.stopLossAtrBuffer}
                onChange={(e) =>
                  updateRule('stopLossAtrBuffer', Number(e.target.value) || 0.2)
                }
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
            <div>
              <SettingLabel
                fieldKey="takeProfitMethod"
                label="Take-Profit Methodology"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.takeProfitMethod}
                onChange={(e) =>
                  updateRule('takeProfitMethod', e.target.value as TakeProfitMethodology)
                }
                className={inputClass}
              >
                <option value="FIXED_R_MULTIPLE">Fixed R-Multiple Target</option>
                <option value="NEXT_KEY_SR_OR_R">Next Opposing Key S&amp;R (min R)</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <SettingLabel
                  fieldKey="targetRMultiple"
                  label="Target (R)"
                  openHelpKey={openHelpKey}
                  setOpenHelpKey={setOpenHelpKey}
                />
                <input
                  type="number"
                  step={0.1}
                  min={1.0}
                  max={6.0}
                  value={rules.targetRMultiple}
                  onChange={(e) =>
                    updateRule('targetRMultiple', Number(e.target.value) || 2.0)
                  }
                  className={`${inputClass} font-mono tabular-nums`}
                />
              </div>
              <div>
                <SettingLabel
                  fieldKey="minRiskReward"
                  label="Min R:R (1:X)"
                  openHelpKey={openHelpKey}
                  setOpenHelpKey={setOpenHelpKey}
                />
                <input
                  type="number"
                  step={0.1}
                  min={1.0}
                  max={5.0}
                  value={rules.minRiskReward}
                  onChange={(e) =>
                    updateRule('minRiskReward', Number(e.target.value) || 1.8)
                  }
                  className={`${inputClass} font-mono tabular-nums`}
                />
              </div>
            </div>
          </SectionBlock>

          {/* Section I: Trade Filters & News Rules */}
          <SectionBlock
            code="I"
            title="Trade Filters & News Rules"
            subtitle="Macro event gating and post-exit re-entry cooldown"
          >
            <div>
              <SettingLabel
                fieldKey="newsRestriction"
                label="Macro News Restriction"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <select
                value={rules.newsRestriction}
                onChange={(e) =>
                  updateRule('newsRestriction', e.target.value as NewsRestrictionPolicy)
                }
                className={inputClass}
              >
                <option value="BLOCK_HIGH_IMPACT">Block High-Impact News</option>
                <option value="CAUTION_ONLY">Log Caution Only</option>
                <option value="IGNORE_NEWS">Ignore Macro News</option>
              </select>
            </div>
            <div>
              <SettingLabel
                fieldKey="cooldownBarsAfterExit"
                label="Cooldown After Exit (Bars)"
                openHelpKey={openHelpKey}
                setOpenHelpKey={setOpenHelpKey}
              />
              <input
                type="number"
                min={0}
                max={20}
                value={rules.cooldownBarsAfterExit}
                onChange={(e) =>
                  updateRule('cooldownBarsAfterExit', Number(e.target.value) || 0)
                }
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
          </SectionBlock>
        </section>
      </div>
    </div>
  );
}

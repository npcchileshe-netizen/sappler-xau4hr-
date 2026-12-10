// ============================================================================
// STRATEGY BUILDER PLAIN-ENGLISH SETTING EXPLANATIONS & TRADING GLOSSARY
// ============================================================================

export interface BuilderSettingExplanation {
  readonly title: string;
  readonly controls: string;
  readonly buyImpact: string;
  readonly sellImpact: string;
  readonly whenUnmet: string;
}

export const BUILDER_SETTING_HELP: Record<string, BuilderSettingExplanation> = {
  name: {
    title: 'Strategy / Experiment Name',
    controls: 'Human-readable identifier for this research experiment family across backtests, paper trading, and comparison reports.',
    buyImpact: 'Does not alter BUY trade logic; labels all BUY records for auditability.',
    sellImpact: 'Does not alter SELL trade logic; labels all SELL records for auditability.',
    whenUnmet: 'Defaults to "Untitled Strategy" if left blank when saving.',
  },
  instrument: {
    title: 'Trading Instrument',
    controls: 'Selects which verified Twelve Data market feed (default XAU/USD Gold) is evaluated during backtests and paper trading.',
    buyImpact: 'BUY entries, stop losses, and targets are calculated from this instrument’s closed OHLC bars.',
    sellImpact: 'SELL entries, stop losses, and targets are calculated from this instrument’s closed OHLC bars.',
    whenUnmet: 'If historical bars for the chosen instrument are not cached yet, run Deep Fetch first.',
  },
  hypothesis: {
    title: 'Trading Hypothesis',
    controls: 'Documents the specific market behavior and statistical edge this experiment is testing before seeing results.',
    buyImpact: 'Guides your post-trade review of whether BUY setups behaved as hypothesized.',
    sellImpact: 'Guides your post-trade review of whether SELL setups behaved as hypothesized.',
    whenUnmet: 'Optional for execution, but strongly recommended to prevent aimless parameter tweaking.',
  },
  changelog: {
    title: 'Version Changelog Note',
    controls: 'Records exactly what changed between the previous saved version and this new immutable version.',
    buyImpact: 'Helps trace why BUY trade count or win rate shifted across strategy versions.',
    sellImpact: 'Helps trace why SELL trade count or win rate shifted across strategy versions.',
    whenUnmet: 'Auto-fills a generic note ("Parameter iteration") if left empty.',
  },
  primaryTimeframe: {
    title: 'Primary Execution Timeframe',
    controls: 'Sets the candle interval (e.g. M15) replayed bar-by-bar to trigger entries and evaluate stop-loss / take-profit hits.',
    buyImpact: 'BUY signals fire only after a closed primary candle satisfies all entry confirmations.',
    sellImpact: 'SELL signals fire only after a closed primary candle satisfies all entry confirmations.',
    whenUnmet: 'Backtest pauses with a data warning if fewer than 25 closed bars exist on this timeframe.',
  },
  supportingTimeframes: {
    title: 'Supporting Higher Timeframes',
    controls: 'Specifies which higher timeframes (e.g. H4, H1) provide causal market structure, S&R zones, and liquidity sweeps.',
    buyImpact: 'Only fully closed higher-timeframe bars at or before the decision bar confirm bullish bias.',
    sellImpact: 'Only fully closed higher-timeframe bars at or before the decision bar confirm bearish bias.',
    whenUnmet: 'Unloaded supporting timeframes trigger a provenance warning and fall back strictly to available closed data.',
  },
  structureMode: {
    title: 'Market Structure Requirement',
    controls: 'Determines how strictly directional bias must be confirmed before any trade idea is allowed.',
    buyImpact: 'HTF Trend Aligned allows BUY only when the anchor timeframe shows bullish HH/HL or bullish transitional bias.',
    sellImpact: 'HTF Trend Aligned allows SELL only when the anchor timeframe shows bearish LH/LL or bearish transitional bias.',
    whenUnmet: 'Decision stays WAIT with rejection reason "Market Structure" — no counter-trend or range trades open.',
  },
  structureTimeframe: {
    title: 'Structure Anchor Timeframe',
    controls: 'Chooses which timeframe (H4, H1, or M15) defines the governing trend direction.',
    buyImpact: 'Higher anchors (H4) keep BUY entries aligned with broader institutional uptrends.',
    sellImpact: 'Higher anchors (H4) keep SELL entries aligned with broader institutional downtrends.',
    whenUnmet: 'If the anchor timeframe is neutral/ranging, the candidate direction remains undefined and waits.',
  },
  srMode: {
    title: 'Support & Resistance Condition',
    controls: 'Controls how price must interact with verified historical swing support or resistance zones before entering.',
    buyImpact: 'Near Key Zone requires price to sit near structural support; Retest requires a pullback onto a broken resistance level.',
    sellImpact: 'Near Key Zone requires price to sit near structural resistance; Retest requires a pullback onto a broken support level.',
    whenUnmet: 'Rejects chasing extended moves in mid-range and logs "Support & Resistance Zone" as the blocker.',
  },
  srProximityAtr: {
    title: 'S&R Zone Tolerance (ATR)',
    controls: 'Maximum distance (measured in multiples of ATR14) that price may sit from the nearest key S&R zone.',
    buyImpact: 'Smaller ATR tolerance forces BUY entries closer to support; larger tolerance permits wider pullbacks.',
    sellImpact: 'Smaller ATR tolerance forces SELL entries closer to resistance; larger tolerance permits wider pullbacks.',
    whenUnmet: 'When price is farther than this ATR multiple from the level, the setup is rejected as overextended.',
  },
  liquiditySweepMode: {
    title: 'Liquidity Sweep Condition',
    controls: 'Specifies whether stop-hunt liquidity sweeps (wick beyond a prior swing high/low followed by reclaim close) are mandatory or supporting.',
    buyImpact: 'Requires a Sell-Side Liquidity (SSL) sweep below a prior low that closes back above it.',
    sellImpact: 'Requires a Buy-Side Liquidity (BSL) sweep above a prior high that closes back below it.',
    whenUnmet: 'When set to Required, trades without a recent aligned sweep are rejected and logged in Opportunity Audit.',
  },
  liquidityLookbackBars: {
    title: 'Liquidity Sweep Lookback (Bars)',
    controls: 'How many recent closed bars the engine scans backward to consider a liquidity sweep still fresh and relevant.',
    buyImpact: 'Longer lookbacks allow M15 BUY confirmations more time to develop after an H1 SSL sweep.',
    sellImpact: 'Longer lookbacks allow M15 SELL confirmations more time to develop after an H1 BSL sweep.',
    whenUnmet: 'Sweeps older than this bar window expire and no longer qualify as active liquidity triggers.',
  },
  amdMode: {
    title: 'AMD Phase Condition',
    controls: 'Filters setups using causal Accumulation → Manipulation → Distribution phase classification.',
    buyImpact: 'Can require Manipulation or Bullish Distribution, or simply block BUY entries during Bearish Distribution.',
    sellImpact: 'Can require Manipulation or Bearish Distribution, or simply block SELL entries during Bullish Distribution.',
    whenUnmet: 'If enforced as Required and AMD conflicts, the setup is held to WAIT with AMD logged as the reason.',
  },
  emaMode: {
    title: 'EMA Fast / Slow Logic',
    controls: 'Defines how price and moving averages (default EMA20 & EMA50) must align to confirm momentum.',
    buyImpact: 'Checks whether price and/or EMA20 sit above EMA50 (or fast EMA slopes upward) to support bullish continuation.',
    sellImpact: 'Checks whether price and/or EMA20 sit below EMA50 (or fast EMA slopes downward) to support bearish continuation.',
    whenUnmet: 'Logs EMA mismatch in the rule checklist; blocks entry only if EMA Enforcement is set to Mandatory Gate.',
  },
  emaFastPeriod: {
    title: 'Fast EMA Period',
    controls: 'Number of closed primary candles used for the fast exponential moving average (default 20).',
    buyImpact: 'Shorter periods react faster to bullish shifts; longer periods smooth out intraday gold noise.',
    sellImpact: 'Shorter periods react faster to bearish shifts; longer periods filter minor counter-bounces.',
    whenUnmet: 'Remains in warmup until enough closed candles exist, without fabricating values.',
  },
  emaSlowPeriod: {
    title: 'Slow EMA Period',
    controls: 'Number of closed primary candles used for the slow baseline moving average (default 50).',
    buyImpact: 'Defines dynamic trend support for BUY setups.',
    sellImpact: 'Defines dynamic trend resistance for SELL setups.',
    whenUnmet: 'Remains in warmup until sufficient closed bars are available.',
  },
  emaEnforcement: {
    title: 'EMA Enforcement Mode',
    controls: 'Decides whether EMA20/EMA50 alignment is a hard entry gate (Required), contextual evidence (Supporting), or Disabled.',
    buyImpact: 'Mandatory Gate blocks BUY entries when EMA20/EMA50 disagree; Supporting logs it without rejecting valid price action.',
    sellImpact: 'Mandatory Gate blocks SELL entries when EMA20/EMA50 disagree; Supporting logs it without rejecting valid price action.',
    whenUnmet: 'Only blocks a trade when set to Mandatory Gate; otherwise passes as supporting context.',
  },
  entryConfirmation: {
    title: 'Entry Confirmation Trigger',
    controls: 'The exact candle/structural trigger on the primary execution timeframe required to enter the market.',
    buyImpact: 'Requires a bullish BOS + retest, BOS close, bullish rejection/engulfing candle, or SSL sweep reclaim close.',
    sellImpact: 'Requires a bearish BOS + retest, BOS close, bearish rejection/engulfing candle, or BSL sweep reclaim close.',
    whenUnmet: 'Holds execution at WAIT until a closed candle proves directional commitment.',
  },
  stopLossMethod: {
    title: 'Stop-Loss Methodology',
    controls: 'Determines where the protective stop loss is placed at entry.',
    buyImpact: 'Places BUY stop loss below structural invalidation / sweep low, recent swing low, or ATR multiple.',
    sellImpact: 'Places SELL stop loss above structural invalidation / sweep high, recent swing high, or ATR multiple.',
    whenUnmet: 'Risk distance is safely bounded between 0.5 ATR and 4.5 ATR to prevent degenerate zero-distance stops.',
  },
  stopLossAtrBuffer: {
    title: 'Stop-Loss Buffer (ATR)',
    controls: 'Extra breathing room (in ATR14 multiples) added beyond the structural swing or sweep extreme to reduce stop-outs from gold wicks.',
    buyImpact: 'Shifts BUY stop loss slightly lower; slightly reduces lot size for the same fixed account % risk.',
    sellImpact: 'Shifts SELL stop loss slightly higher; slightly reduces lot size for the same fixed account % risk.',
    whenUnmet: 'Clamped to a minimum 0.05 ATR safety cushion.',
  },
  takeProfitMethod: {
    title: 'Take-Profit Methodology',
    controls: 'Chooses between a fixed R-multiple target (e.g. 2.0R) or targeting the next opposing structural S&R zone when it meets minimum R:R.',
    buyImpact: 'Sets BUY target above entry at Target R or next resistance level.',
    sellImpact: 'Sets SELL target below entry at Target R or next support level.',
    whenUnmet: 'If no opposing S&R satisfies minimum R:R, falls back cleanly to the configured Target R multiple.',
  },
  targetRMultiple: {
    title: 'Target Hypothesis (R)',
    controls: 'Reward-to-risk ratio target when using Fixed R-Multiple take profit (e.g. 2.0R = 2× initial stop distance).',
    buyImpact: 'Higher R targets demand larger bullish follow-through before booking profit.',
    sellImpact: 'Higher R targets demand larger bearish follow-through before booking profit.',
    whenUnmet: 'If set below Minimum Risk:Reward, trades fail the R:R gate until aligned.',
  },
  minRiskReward: {
    title: 'Minimum Risk-to-Reward (1:X)',
    controls: 'Minimum acceptable reward-to-risk ratio required before any BUY or SELL signal can pass.',
    buyImpact: 'Blocks BUY entries where upside to target is smaller than X times the stop distance.',
    sellImpact: 'Blocks SELL entries where downside to target is smaller than X times the stop distance.',
    whenUnmet: 'Rejects the setup cleanly and records "Minimum Risk-to-Reward" in Opportunity Audit.',
  },
  newsRestriction: {
    title: 'Macro News Restriction',
    controls: 'Controls how live/paper setups respond to verified high-impact USD/XAU macro events (CPI, NFP, FOMC).',
    buyImpact: 'Block High-Impact pauses new BUY entries during active event risk; Caution Only logs a warning.',
    sellImpact: 'Block High-Impact pauses new SELL entries during active event risk; Caution Only logs a warning.',
    whenUnmet: 'In historical backtests, fake past news timestamps are never fabricated; active live news feeds apply in Paper Desk.',
  },
  cooldownBarsAfterExit: {
    title: 'Post-Exit Cooldown (Bars)',
    controls: 'Minimum number of closed primary bars to wait after a trade closes before evaluating a new entry.',
    buyImpact: 'Prevents rapid re-entry into BUY whipsaws immediately after a stop-out or target hit.',
    sellImpact: 'Prevents rapid re-entry into SELL whipsaws immediately after a stop-out or target hit.',
    whenUnmet: 'Set to 0 to allow evaluation on the very next closed bar after exit.',
  },
};

export interface StrategyGlossaryTerm {
  readonly term: string;
  readonly fullName: string;
  readonly plainEnglish: string;
  readonly inStrategyLab: string;
}

export const STRATEGY_GLOSSARY_TERMS: ReadonlyArray<StrategyGlossaryTerm> = [
  {
    term: 'BOS',
    fullName: 'Break of Structure',
    plainEnglish: 'A candle close beyond a confirmed prior swing high (bullish BOS) or swing low (bearish BOS), proving buyers or sellers have taken control.',
    inStrategyLab: 'Detected strictly causally from confirmed fractal pivots without peeking at future candles.',
  },
  {
    term: 'ATR',
    fullName: 'Average True Range (14-Period)',
    plainEnglish: 'Measures average candle volatility in dollars per ounce on XAU/USD so stops and zone tolerances adapt automatically to calm vs. fast markets.',
    inStrategyLab: 'Computed via Wilder’s ATR14 on closed bars to size S&R proximity and stop-loss buffers.',
  },
  {
    term: 'Liquidity Sweep',
    fullName: 'Stop-Run / Liquidity Sweep (SSL / BSL)',
    plainEnglish: 'Price spikes briefly beyond an obvious swing low (SSL) or high (BSL) to trigger clustered stops, then closes back inside the range.',
    inStrategyLab: 'A bullish SSL sweep supports BUY setups; a bearish BSL sweep supports SELL setups.',
  },
  {
    term: 'AMD',
    fullName: 'Accumulation – Manipulation – Distribution',
    plainEnglish: 'An institutional session cycle where price consolidates (Accumulation), fakes out stops (Manipulation), and expands cleanly in the true trend direction (Distribution).',
    inStrategyLab: 'Used as supporting confirmation or as a protective filter against counter-distribution trades.',
  },
  {
    term: 'EMA',
    fullName: 'Exponential Moving Average (EMA20 / EMA50)',
    plainEnglish: 'A trend-following average that weights recent closed prices more heavily than older bars to highlight momentum direction.',
    inStrategyLab: 'Seeded cleanly via SMA over closed bars and configurable as Required, Supporting, or Disabled.',
  },
  {
    term: 'R:R',
    fullName: 'Risk-to-Reward Ratio & R-Multiple',
    plainEnglish: 'Compares potential reward to initial stop-loss risk (1R). A +2.0R winner earns twice your initial risk; a -1.0R loss equals your planned risk.',
    inStrategyLab: 'All Strategy Lab equity curves, expectancy, and drawdowns are reported in net R after ECN spread, slippage, and commission.',
  },
  {
    term: 'Market Structure',
    fullName: 'Higher-Timeframe Trend Structure (HH/HL vs. LH/LL)',
    plainEnglish: 'The sequence of confirmed swing highs and lows showing whether the market is trending bullish, trending bearish, transitioning, or ranging.',
    inStrategyLab: 'Governs candidate trade direction on the chosen anchor timeframe (default H4).',
  },
  {
    term: 'Retest',
    fullName: 'Broken Level Retest',
    plainEnglish: 'After price breaks through a swing high or low, it pulls back to test that broken level as new support or resistance before continuing.',
    inStrategyLab: 'Used by the M15 BOS + Retest confirmation rule to avoid chasing stretched breakouts.',
  },
  {
    term: 'Structural Invalidation',
    fullName: 'Structural Stop-Loss Invalidation Level',
    plainEnglish: 'The exact price point where the trade thesis is proven wrong — typically just beyond the liquidity sweep extreme or governing swing pivot.',
    inStrategyLab: 'Anchors the default stop loss plus a configurable ATR wick buffer.',
  },
];

export const REJECTION_CODE_PLAIN_ENGLISH: Record<string, string> = {
  MARKET_STRUCTURE: 'Higher-timeframe market structure lacked a clear directional trend.',
  LIQUIDITY_SWEEP: 'No aligned liquidity sweep occurred within the lookback window.',
  SUPPORT_RESISTANCE: 'Price was not within the required ATR tolerance of a key S&R zone.',
  AMD_PHASE: 'Observed AMD phase did not match the configured phase requirement.',
  EMA_CONFLUENCE: 'EMA20/EMA50 momentum alignment did not satisfy the mandatory gate.',
  ENTRY_CONFIRMATION: 'Primary execution timeframe had not printed the required entry trigger yet.',
  NEWS_FILTER: 'Blocked by an active high-impact macro news restriction.',
  RISK_REWARD: 'Planned reward-to-risk ratio fell below the minimum R:R threshold.',
  INSUFFICIENT_DATA: 'Not enough closed historical bars were available for causal warmup.',
  RULES_UNMET: 'One or more required strategy conditions were not satisfied.',
};

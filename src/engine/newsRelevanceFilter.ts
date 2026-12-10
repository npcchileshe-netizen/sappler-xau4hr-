/**
 * Strict Gold & Macro News Relevance Filter and 4-Category Classifier (Part 4).
 *
 * Shared between the Express RSS ingestion proxy (`/api/news-rss`) and
 * Module 6 Trade Setup News Risk Assessment so unrelated lifestyle, personal
 * finance, or general-interest stories (e.g., married couples managing finances)
 * can NEVER pass as high-impact USD or XAU/USD catalysts.
 */

export type ClassifiedNewsCategory =
  | 'SCHEDULED_ECONOMIC'
  | 'RELEASED_DATA'
  | 'BREAKING_NEWS'
  | 'GENERAL_COMMENTARY';

export interface NewsRelevanceEvaluation {
  readonly relevant: boolean;
  readonly exclusionReason: string | null;
  readonly relevanceReason: string;
  readonly category: ClassifiedNewsCategory;
  readonly impact: 'HIGH' | 'MEDIUM' | 'LOW';
  readonly currencyOrAsset: string;
  readonly eventDateLabel: string | null;
}

// Explicit blocklist for non-macro lifestyle / personal finance / consumer advice headlines
const EXCLUDED_TOPICS_REGEX =
  /\b(married couples?|marriage|divorce|dating|wedding|honeymoon|parenting|childcare|retirement (?:plan|tips|savings|account)|401\(k\)|ira rollover|credit card|student loan|mortgage tip|buying a home|homebuyer|budgeting|personal finance|side hustle|recipe|horoscope|celebrity|movie|box office|nfl|nba|soccer|football|golf|tennis|fashion|travel tips?|vacation|restaurant|health tip|diet|fitness|skincare|astrology|lottery|powerball|dating app|relationships?|split the bill|joint bank account|allowance|teenager|college tuition)\b/i;

// Strict gold & macro allowlist — at least one genuine market driver must match
const DIRECT_GOLD_REGEX =
  /\b(xau\/usd|xauusd|gold price|gold futures|spot gold|bullion|gold rally|gold drops?|gold falls?|gold surges?|gold hits?|precious metals?|central bank gold|comex gold)\b/i;

const MACRO_GOLD_DRIVERS_REGEX =
  /\b(federal reserve|fed chair|fomc|jerome powell|u\.?s\.?\s*dollar|dollar index|\bdxy\b|treasury yields?|10-year yield|2-year yield|real yields?|bond yields?|u\.?s\.?\s*treasur(?:y|ies)|cpi|core cpi|pce|core pce|ppi|inflation data|inflation report|consumer prices?|interest rate decision|rate cut|rate hike|fed funds|non-?farm|payrolls|\bnfp\b|unemployment rate|jobless claims|u\.?s\.?\s*jobs report|gdp growth|ism manufacturing|ism services|pmi|ecb|bank of england|\bboe\b|bank of japan|\bboj\b|central bank|safe-?haven|geopolitical|tariff shock|trade war|sanctions?|middle east conflict|stagflation|recession risk|sovereign debt)\b/i;

// Word-bounded impact checks (NEVER bare `/rate/` which matches "separate" or "marriage rate")
const HIGH_IMPACT_REGEX =
  /\b(fomc|federal reserve|fed rate|interest rate decision|rate cut|rate hike|jerome powell|\bcpi\b|core cpi|\bpce\b|non-?farm|\bnfp\b|payrolls|xau\/usd|spot gold|gold futures|gold surges?|gold plunges?|gold hits record|central bank gold|war escalat|missile strike|tariff shock|emergency rate|bank failure)\b/i;

const MEDIUM_IMPACT_REGEX =
  /\b(treasury yields?|10-year yield|bond yields?|u\.?s\.?\s*dollar|\bdxy\b|inflation|unemployment rate|jobless claims|\bgdp\b|\bpmi\b|\bism\b|\becb\b|\bboe\b|\bboj\b|bullion|gold price|safe-?haven|geopolitical|sanctions?|central bank|recession)\b/i;

const SCHEDULED_UPCOMING_REGEX =
  /\b(ahead of|upcoming|scheduled|eyes on|awaits?|preview|due (?:on|at|this|next)|calendar|set to release|expected to announce)\b/i;

const RELEASED_DATA_REGEX =
  /\b(rose \d|fell \d|climbed \d|dropped \d|came in at|printed at|beats? forecast|misses? forecast|higher than expected|lower than expected|actual:|reported \d|data shows|jumped \d|eased to \d|accelerated to \d)\b/i;

const COMMENTARY_REGEX =
  /\b(opinion|column|analysis:|why |here'?s how|what to know|strategist says|analyst says|outlook|commentary|explainer|could |might |should you)\b/i;

const BREAKING_REGEX =
  /\b(breaking|urgent|alert|plunge|surge|spike|shock|emergency|surprise|halts?|strikes?|sanctions?|retaliat|flash)\b/i;

function inferCurrencyOrAsset(text: string): string {
  if (DIRECT_GOLD_REGEX.test(text) || /\bgold\b/i.test(text)) return 'XAU';
  if (/\b(ecb|eurozone|euro area|bund)\b/i.test(text)) return 'EUR';
  if (/\b(bank of england|\bboe\b|uk inflation|gilt)\b/i.test(text)) return 'GBP';
  if (/\b(bank of japan|\bboj\b|yen|jgb)\b/i.test(text)) return 'JPY';
  return 'USD';
}

function extractEventDateHint(text: string): string | null {
  const match = text.match(
    /\b(monday|tuesday|wednesday|thursday|friday|next week|this week|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}\b/i
  );
  if (match) return match[0];
  const dayMatch = text.match(/\b(ahead of|on)\s+(monday|tuesday|wednesday|thursday|friday|tomorrow|today)\b/i);
  if (dayMatch) return dayMatch[2];
  return null;
}

function buildRelevanceReason(text: string): string {
  if (DIRECT_GOLD_REGEX.test(text)) {
    return 'Direct XAU/USD and precious-metals price or central-bank bullion demand driver.';
  }
  if (/\b(fomc|federal reserve|powell|interest rate|rate cut|rate hike|fed funds)\b/i.test(text)) {
    return 'Federal Reserve interest-rate policy directly shifts US real yields and gold opportunity cost.';
  }
  if (/\b(cpi|pce|ppi|inflation|consumer prices?)\b/i.test(text)) {
    return 'Inflation figures drive Fed rate expectations and real-yield repricing for XAU/USD.';
  }
  if (/\b(non-?farm|nfp|payroll|unemployment|jobless|jobs report)\b/i.test(text)) {
    return 'US labor-market strength or weakness drives abrupt USD and Treasury yield volatility against gold.';
  }
  if (/\b(treasury|yield|bond)\b/i.test(text)) {
    return 'US Treasury yield movements directly correlate inversely with non-yielding XAU/USD.';
  }
  if (/\b(dollar|dxy)\b/i.test(text)) {
    return 'US Dollar Index movements directly affect dollar-denominated gold spot pricing.';
  }
  if (/\b(geopolitical|safe-?haven|tariff|sanctions?|conflict|war)\b/i.test(text)) {
    return 'Geopolitical or macro risk-off catalyst affecting safe-haven flows into gold.';
  }
  return 'Verified global macroeconomic or central-bank policy development relevant to XAU/USD.';
}

/**
 * Evaluates a news/calendar item for strict XAU/USD & macro relevance,
 * rejecting personal finance, lifestyle, and unrelated general-interest items.
 */
export function evaluateGoldNewsRelevance(params: {
  title: string;
  summary?: string;
  isCalendarEvent?: boolean;
  explicitImpact?: 'HIGH' | 'MEDIUM' | 'LOW';
}): NewsRelevanceEvaluation {
  const title = (params.title ?? '').trim();
  const summary = (params.summary ?? '').trim();
  const combined = `${title} ${summary}`;

  // 1. Hard exclusion of unrelated lifestyle / personal finance unless directly about gold/Fed macro
  const hasDirectGold = DIRECT_GOLD_REGEX.test(combined);
  const hasMacroDriver = MACRO_GOLD_DRIVERS_REGEX.test(combined);

  if (EXCLUDED_TOPICS_REGEX.test(combined) && !hasDirectGold) {
    return {
      relevant: false,
      exclusionReason: 'Excluded unrelated personal finance, lifestyle, or general-interest topic.',
      relevanceReason: '',
      category: 'GENERAL_COMMENTARY',
      impact: 'LOW',
      currencyOrAsset: 'NONE',
      eventDateLabel: null,
    };
  }

  // 2. Strict positive relevance requirement
  if (!hasDirectGold && !hasMacroDriver && !params.isCalendarEvent) {
    return {
      relevant: false,
      exclusionReason: 'No direct XAU/USD, USD, Treasury yield, Fed, inflation, employment, or macro relevance.',
      relevanceReason: '',
      category: 'GENERAL_COMMENTARY',
      impact: 'LOW',
      currencyOrAsset: 'NONE',
      eventDateLabel: null,
    };
  }

  // 3. Classify into 4 explicit categories — never label an opinion article as an upcoming scheduled release
  let category: ClassifiedNewsCategory;
  if (params.isCalendarEvent) {
    category = 'SCHEDULED_ECONOMIC';
  } else if (RELEASED_DATA_REGEX.test(combined) && hasMacroDriver) {
    category = 'RELEASED_DATA';
  } else if (COMMENTARY_REGEX.test(title)) {
    category = 'GENERAL_COMMENTARY';
  } else if (BREAKING_REGEX.test(combined) || (hasDirectGold && !SCHEDULED_UPCOMING_REGEX.test(title))) {
    category = 'BREAKING_NEWS';
  } else if (SCHEDULED_UPCOMING_REGEX.test(combined) && !COMMENTARY_REGEX.test(title)) {
    // Distinguish journalism discussing an upcoming release from an official calendar slot
    category = 'GENERAL_COMMENTARY';
  } else {
    category = 'GENERAL_COMMENTARY';
  }

  // 4. Word-bounded impact classification
  let impact: 'HIGH' | 'MEDIUM' | 'LOW';
  if (params.explicitImpact === 'HIGH' && (params.isCalendarEvent || HIGH_IMPACT_REGEX.test(combined))) {
    impact = 'HIGH';
  } else if (HIGH_IMPACT_REGEX.test(combined) && category !== 'GENERAL_COMMENTARY') {
    impact = 'HIGH';
  } else if (HIGH_IMPACT_REGEX.test(combined) || MEDIUM_IMPACT_REGEX.test(combined)) {
    impact = 'MEDIUM';
  } else {
    impact = 'LOW';
  }

  return {
    relevant: true,
    exclusionReason: null,
    relevanceReason: buildRelevanceReason(combined),
    category,
    impact,
    currencyOrAsset: inferCurrencyOrAsset(combined),
    eventDateLabel: extractEventDateHint(combined),
  };
}

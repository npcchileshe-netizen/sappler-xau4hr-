export type ConclusionTone = 'positive' | 'negative' | 'caution' | 'info' | 'neutral';

export type ConfidenceLevel = 'HIGH' | 'MODERATE' | 'LOW' | 'INSUFFICIENT_DATA';

export interface ModuleConclusion {
  readonly moduleId: string;
  readonly title: string;
  readonly verdictTag: string;
  readonly tone: ConclusionTone;
  readonly summary: string;
  readonly detected: string;
  readonly meaning: string;
  readonly keyPositive: string;
  readonly contradiction: string;
  readonly keyRisk: string;
  readonly nextAction: string;
  readonly finalDecision: 'BUY' | 'SELL' | 'WAIT';
  readonly confidence: ConfidenceLevel;
  readonly confidenceReason: string;
  readonly dataStatusNote?: string | null;
}

export interface SapplerExecutivePillar {
  readonly id:
    | 'OVERALL_DIRECTION'
    | 'H4_STRUCTURE'
    | 'H1_SR_LIQUIDITY'
    | 'M15_CONFIRMATION'
    | 'EMA_ALIGNMENT'
    | 'AMD_BEHAVIOUR'
    | 'ECONOMIC_NEWS'
    | 'OPPORTUNITY_RISKS';
  readonly label: string;
  readonly status: string;
  readonly tone: ConclusionTone;
  readonly detail: string;
}

export interface SapplerExecutiveSummary {
  readonly symbol: string;
  readonly verdict: 'BUY' | 'SELL' | 'WAIT';
  readonly headline: string;
  readonly plainEnglishConclusion: string;
  readonly pillars: ReadonlyArray<SapplerExecutivePillar>;
  readonly keyPositive: string;
  readonly mainContradiction: string;
  readonly keyRisk: string;
  readonly nextAction: string;
  readonly confidence: ConfidenceLevel;
  readonly confidenceReason: string;
  readonly dataIntegrityNote: string;
  readonly generatedFromUtc: string | null;
}

export interface InlineInsight {
  readonly id: string;
  readonly label: string;
  readonly verdictTag: string;
  readonly tone: ConclusionTone;
  readonly takeaway: string;
  readonly detail?: string;
}

import type { EventBundle } from './decisionWorkflow';

/**
 * 事件证据分级：只用站内可核对字段（独立来源数、逐字引文核验、相反说法），
 * 不引入模型打分。分级是阅读辅助，不是对事实真伪的裁决。
 *   A 多源 + 逐字引文：事实骨架最稳
 *   B 多源、无逐字引文：互相印证，但细节未逐字核对
 *   C 单源 + 逐字引文：可核对，但未交叉印证
 *   D 单源、无逐字引文：只是线索
 */
export type EvidenceGrade = 'A' | 'B' | 'C' | 'D';

export interface EvidenceGradeInfo {
  grade: EvidenceGrade;
  label: string;
  independentSources: number;
  quoteVerified: number;
  /** 有相反说法：单独标注，避免把「有争议」误当「已证实」 */
  contested: boolean;
}

export const GRADE_META: Record<EvidenceGrade, { label: string; color: string; score: number }> = {
  A: { label: '多源+逐字引文', color: '#34d399', score: 4 },
  B: { label: '多源未逐字核对', color: '#38bdf8', score: 3 },
  C: { label: '单源可核对', color: '#fbbf24', score: 2 },
  D: { label: '单源仅线索', color: '#a8a29e', score: 1 },
};

export function eventEvidenceGrade(bundle: EventBundle): EvidenceGradeInfo {
  const independentSources = bundle.event.independentSourceCount;
  const quoteVerified = bundle.evidence.filter((entry) => entry.verification === 'quote_verified').length;
  const contested = bundle.event.delta.contradictions.length > 0;
  let grade: EvidenceGrade;
  if (independentSources >= 2 && quoteVerified > 0) grade = 'A';
  else if (independentSources >= 2) grade = 'B';
  else if (quoteVerified > 0) grade = 'C';
  else grade = 'D';
  return {
    grade,
    label: GRADE_META[grade].label,
    independentSources,
    quoteVerified,
    contested,
  };
}

export type DeviationTone = 'high' | 'above' | 'near' | 'below' | 'new';

export interface DeviationStats {
  /** 近 baselineDays 天的日均事件数 */
  baselineMean: number;
  ratio: number;
  /** 相对基线的泊松近似偏差（(今日-均值)/√均值），基线为 0 时不出数 */
  sigma: number | null;
  tone: DeviationTone;
  label: string;
}

/**
 * 今日事件数 vs 前 N 日日均。用「倍数 + σ」而不是只报绝对数：
 * 同一地点昨天 1 件今天 3 件，和昨天 10 件今天 12 件，性质不同。
 */
export function deviationStats(todayCount: number, previousTotal: number, previousDays: number): DeviationStats {
  const days = Math.max(1, previousDays);
  const baselineMean = previousTotal / days;
  if (baselineMean <= 0) {
    return {
      baselineMean,
      ratio: todayCount > 0 ? Number.POSITIVE_INFINITY : 0,
      sigma: null,
      tone: 'new',
      label: todayCount > 0 ? '基线无同类事件' : '基线无同类事件',
    };
  }
  const ratio = todayCount / baselineMean;
  const sigma = (todayCount - baselineMean) / Math.sqrt(baselineMean);
  let tone: DeviationTone;
  let label: string;
  if (ratio >= 2) {
    tone = 'high';
    label = '显著高于基线';
  } else if (ratio >= 1.3) {
    tone = 'above';
    label = '高于基线';
  } else if (ratio >= 0.7) {
    tone = 'near';
    label = '接近基线';
  } else {
    tone = 'below';
    label = '低于基线';
  }
  return { baselineMean, ratio, sigma, tone, label };
}

export const DEVIATION_COLOR: Record<DeviationTone, string> = {
  high: '#ef4444',
  above: '#f59e0b',
  near: '#78716c',
  below: '#38bdf8',
  new: '#c084fc',
};

/** 地点圆点在「证据层级」图层里的颜色：按该地事件的平均证据分着色 */
export function evidenceColorForAverage(score: number | null): string {
  if (score === null) return '#a8a29e';
  if (score >= 3.5) return GRADE_META.A.color;
  if (score >= 2.5) return GRADE_META.B.color;
  if (score >= 1.5) return GRADE_META.C.color;
  return GRADE_META.D.color;
}

export function averageEvidenceScore(bundles: EventBundle[]): number | null {
  if (bundles.length === 0) return null;
  const total = bundles.reduce((sum, bundle) => sum + GRADE_META[eventEvidenceGrade(bundle).grade].score, 0);
  return total / bundles.length;
}

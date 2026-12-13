import type { EventBundle } from './decisionWorkflow';
import {
  EVIDENCE_TIER_LABEL,
  countVerbatimQuotes,
  evidenceGapOf,
  evidenceTierOf,
  gradeLetterOf,
  judgmentGapOf,
  tierFromLegacyGrade,
  type EvidenceTier,
  type GradeLetter,
  type JudgmentGap,
} from '../shared/judgmentVocabulary';
import { provenanceOfGroup, type Provenance } from '../shared/judgmentProvenance';

/**
 * 证据分级：站内唯一的判据引擎。
 *
 * 只用站内可核对字段（独立来源数、逐字引文核验、相反说法），不引入模型打分。
 * 分级是阅读辅助，不是对事实真伪的裁决。
 *   A 多源 + 逐字引文：事实骨架最稳
 *   B 多源、无逐字引文：互相印证，但细节未逐字核对
 *   C 单源 + 逐字引文：可核对，但未交叉印证
 *   D 单源、无逐字引文：只是线索
 *
 * 2026-12-12 收敛：此前站内有三套并行判据（本文件的 A/B/C/D、`eventCase` 的
 * strong/medium/weak、`evidenceProfile` 的 corroborated/official-single/…），
 * 实测 6 组常见证据形态里 5 组互相打脸——根因是三套引擎看的字段不重合：
 * 只有本引擎把逐字核验算进去，另两套完全不看。现在判据只此一处，其余出口
 * 改为调用本引擎。字母档由共享词表的 `gradeLetterOf` 决定（verified 按来源数
 * 细分为 A/C，corroborated→B，single-source→D），本文件只提供颜色与文案。
 */

export type { GradeLetter };

export const GRADE_META: Record<
  GradeLetter,
  { label: string; color: string; score: number; tier: EvidenceTier }
> = {
  A: { label: '多源+逐字引文', color: '#34d399', score: 4, tier: 'verified' },
  B: { label: '多源未逐字核对', color: '#38bdf8', score: 3, tier: 'corroborated' },
  C: { label: '单源可核对', color: '#fbbf24', score: 2, tier: 'verified' },
  D: { label: '单源仅线索', color: '#a8a29e', score: 1, tier: 'single-source' },
};

export interface EvidenceAssessment {
  /** 共享词表里的证据轴档位（跨端唯一口径） */
  tier: EvidenceTier;
  tierLabel: string;
  /** 字母档：tier 的站内显示别名 */
  grade: GradeLetter;
  label: string;
  independentSources: number;
  quoteVerified: number;
  /** 有相反说法：单独标注，避免把「有争议」误当「已证实」 */
  contested: boolean;
  /** 生成方式（第二根轴）。排序与"缺责任主体"的提示要用它，与证据档正交 */
  provenance: Provenance;
  /** 这条内容的主行动：缺责任主体时优先指向生成依据 */
  gap: JudgmentGap | null;
  /** 只看证据轴的缺口。徽标与排序提示用它，第二轴另有 PROVENANCE_NOTE */
  evidenceGap: JudgmentGap | null;
}

export function assessEvidence(input: {
  independentSources: number;
  quoteVerified: number;
  contested?: boolean;
  provenance?: Provenance;
}): EvidenceAssessment {
  const tier = evidenceTierOf({
    quoteVerified: input.quoteVerified > 0,
    independentSources: input.independentSources,
  });
  const grade = gradeLetterOf(tier, input.independentSources);
  const provenance = input.provenance ?? 'model';
  return {
    tier,
    tierLabel: EVIDENCE_TIER_LABEL[tier],
    grade,
    label: GRADE_META[grade].label,
    independentSources: input.independentSources,
    quoteVerified: input.quoteVerified,
    contested: Boolean(input.contested),
    provenance,
    gap: judgmentGapOf(tier, provenance),
    evidenceGap: evidenceGapOf(tier),
  };
}

export function eventEvidenceGrade(bundle: EventBundle): EvidenceAssessment {
  const claims = Array.isArray(bundle.claims) ? bundle.claims : [];
  return assessEvidence({
    independentSources: Number(bundle.event.independentSourceCount) || 0,
    quoteVerified: countVerbatimQuotes(bundle.evidence),
    contested: Array.isArray(bundle.event.delta?.contradictions)
      ? bundle.event.delta.contradictions.length > 0
      : false,
    // 没有 claim 记录生成方式时，不在证据缺口里替它下"无责任主体"的结论：
    // 那句提示属于生成方式轴，由字段自己的 PROVENANCE_NOTE 负责。
    provenance: claims.length ? provenanceOfGroup(claims.map((claim) => claim.generatedBy)) : 'model',
  });
}

/**
 * 读旧快照的档位。`EvidenceSnapshot` / `EventOutcomeRecord` 可能存过
 * strong/medium/weak（已删除的案卷引擎），也可能存字母档或档位词。
 * 返回 null 表示无法归一，调用方按"当时没记证据档"处理，不猜。
 */
export function gradeFromStoredValue(value?: string | null): { tier: EvidenceTier; grade: GradeLetter | null } | null {
  const raw = String(value || '').trim();
  if (raw === 'A' || raw === 'B' || raw === 'C' || raw === 'D') {
    return { tier: GRADE_META[raw].tier, grade: raw };
  }
  const tier = tierFromLegacyGrade(raw);
  return tier ? { tier, grade: null } : null;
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

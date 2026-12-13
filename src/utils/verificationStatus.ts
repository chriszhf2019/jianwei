/**
 * 四态核验结论（3.0 增量 · 信源治理）。
 *
 * 从既有证据字段确定性推导「已证实 / 部分证实 / 存在争议 / 尚未证实」，
 * 不新增模型调用、不人工填分。判定只看三件事：
 *   1) 是否有已确认的数值冲突（claim_conflicts status=confirmed）；
 *   2) 主张的 verdict（supported / contested / inference / unsupported / unknown）；
 *   3) 证据的引句核验状态（quote_verified=逐字命中；paraphrase=摘要转述）
 *      以及独立来源分组数量。
 *
 * 口径刻意保守：单一来源最多「部分证实」，「已证实」要求 ≥2 个独立来源的逐字引句。
 */
import { isVerbatimQuote } from '../shared/judgmentVocabulary';

export type ReviewStatus = 'confirmed' | 'partially_confirmed' | 'disputed' | 'unverified';

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  confirmed: '已证实',
  partially_confirmed: '部分证实',
  disputed: '存在争议',
  unverified: '尚未证实',
};

export interface ReviewEvidenceInput {
  verification?: string | null;
  independenceGroup?: string | null;
  sourceName?: string | null;
}

export interface ReviewStatusResult {
  status: ReviewStatus;
  label: string;
  reason: string;
  /** 逐字命中引句的不同独立来源数 */
  verifiedGroups: number;
  /** 摘要转述证据条数（不按逐字引句计） */
  paraphraseCount: number;
}

function groupsOf(evidence: ReviewEvidenceInput[]): Set<string> {
  const groups = new Set<string>();
  for (const item of evidence) {
    const key = String(item.independenceGroup || item.sourceName || '').trim();
    if (key) groups.add(key);
  }
  return groups;
}


export function deriveReviewStatus(input: {
  verdict?: string | null;
  evidence: ReviewEvidenceInput[];
  confirmedConflict?: boolean;
  /** 重大新闻/人物事件/企业公告：提高「已证实」门槛（2 个独立来源 → 3 个）。 */
  highStakes?: boolean;
}): ReviewStatusResult {
  const evidence = Array.isArray(input.evidence) ? input.evidence : [];
  const verbatim = evidence.filter((item) => isVerbatimQuote({ verification: item.verification }));
  const paraphraseCount = evidence.filter(
    (item) => String(item.verification || '') === 'paraphrase',
  ).length;
  const verifiedGroups = groupsOf(verbatim).size;
  const verdict = String(input.verdict || '').toLowerCase();

  const base = { verifiedGroups, paraphraseCount };

  if (input.confirmedConflict || verdict === 'contested') {
    return {
      status: 'disputed',
      label: REVIEW_STATUS_LABELS.disputed,
      reason: input.confirmedConflict
        ? '存在已确认的数值冲突，两侧说法并列保留'
        : '主张标记为争议（contested）',
      ...base,
    };
  }

  if (verdict === 'supported') {
    const needed = input.highStakes ? 3 : 2;
    if (verifiedGroups >= needed) {
      return {
        status: 'confirmed',
        label: REVIEW_STATUS_LABELS.confirmed,
        reason: `${verifiedGroups} 个独立来源的引句逐字命中${input.highStakes ? '（重大事项门槛 ≥3）' : ''}`,
        ...base,
      };
    }
    return {
      status: 'partially_confirmed',
      label: REVIEW_STATUS_LABELS.partially_confirmed,
      reason:
        verifiedGroups >= 1
          ? `${verifiedGroups} 个独立来源引句逐字命中；${input.highStakes ? '重大事项需 ≥3 个' : `需第 ${needed} 个独立来源`}`
          : paraphraseCount > 0
            ? '仅有摘要转述佐证，未逐字命中原文'
            : '主张有支撑证据，但不足以独立证实',
      ...base,
    };
  }

  if (verifiedGroups >= 1 || paraphraseCount > 0) {
    return {
      status: 'partially_confirmed',
      label: REVIEW_STATUS_LABELS.partially_confirmed,
      reason:
        verdict === 'inference'
          ? '结论为推断，但有原文引句/转述佐证'
          : '有证据佐证，来源独立性不足',
      ...base,
    };
  }

  return {
    status: 'unverified',
    label: REVIEW_STATUS_LABELS.unverified,
    reason:
      verdict === 'inference'
        ? 'AI 推断，无逐字引句佐证'
        : verdict === 'unsupported' || verdict === 'unknown'
          ? '主张未获证据支持'
          : '尚无可用核验证据',
    ...base,
  };
}

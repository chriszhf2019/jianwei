import type { EvidenceRecord } from '../types';
import type { EventBundle } from './decisionWorkflow';
import { GRADE_META, eventEvidenceGrade } from './evidenceGrade';

export type CheckStatus = 'ready' | 'partial' | 'missing';

export interface JudgmentCheck {
  id: 'fact_evidence' | 'pros_cons' | 'independence' | 'causal' | 'competing' | 'confidence';
  label: string;
  status: CheckStatus;
  detail: string;
  next: string;
}

export interface ChecklistSummary {
  ready: number;
  partial: number;
  missing: number;
  total: number;
}

/** 「A 导致 B」「因为…所以…」这类句子：有因果假设，但未必有机制 */
const CAUSAL_PATTERN = /因为|由于|导致|引发|推动|带动|拖累|使得|促成|源于|背后|一旦|将会|可能使/;

function evidenceByClaim(bundle: EventBundle): Map<string, EvidenceRecord[]> {
  const map = new Map<string, EvidenceRecord[]>();
  for (const entry of bundle.evidence) {
    if (!entry.claimId) continue;
    const list = map.get(entry.claimId) || [];
    list.push(entry);
    map.set(entry.claimId, list);
  }
  return map;
}

/**
 * 判断六项检查：只检查「这一步有没有做」，不评价结论对错，也不替用户给分。
 * 缺项会自动变成下一步研究问题。
 */
export function judgmentChecklist(bundle: EventBundle): JudgmentCheck[] {
  const claims = bundle.claims;
  const evidence = bundle.evidence;
  const byClaim = evidenceByClaim(bundle);
  const grade = eventEvidenceGrade(bundle);

  const backedClaims = claims.filter((claim) => {
    const list = byClaim.get(claim.id) || [];
    return list.some((entry) => entry.relation !== 'missing' && (entry.quote || entry.sourceUrl));
  }).length;
  const factStatus: CheckStatus =
    claims.length === 0 ? 'missing' : backedClaims === claims.length ? 'ready' : backedClaims > 0 ? 'partial' : 'missing';

  const supports = evidence.filter((entry) => entry.relation === 'supports').length;
  const contradicts =
    evidence.filter((entry) => entry.relation === 'contradicts').length +
    claims.filter((claim) => claim.verdict === 'contested').length;
  const prosConsStatus: CheckStatus = contradicts > 0 ? 'ready' : supports > 0 ? 'partial' : 'missing';

  const independenceStatus: CheckStatus =
    bundle.event.independentSourceCount >= 2
      ? 'ready'
      : bundle.event.sourceCount >= 2
        ? 'partial'
        : 'missing';

  const causalClaims = claims.filter((claim) => CAUSAL_PATTERN.test(claim.text));
  const causalBacked = causalClaims.filter((claim) => (byClaim.get(claim.id) || []).length > 0).length;
  const causalStatus: CheckStatus =
    causalClaims.length === 0 ? 'missing' : causalBacked === causalClaims.length ? 'ready' : 'partial';

  const contestedClaims = claims.filter((claim) => claim.verdict === 'contested').length;
  const competingStatus: CheckStatus =
    bundle.event.delta.contradictions.length > 0 || contestedClaims > 0 ? 'ready' : 'missing';

  const confidenceStatus: CheckStatus =
    grade.grade === 'A' ? 'ready' : grade.grade === 'B' ? 'ready' : grade.grade === 'C' ? 'partial' : 'missing';

  return [
    {
      id: 'fact_evidence',
      label: '事实与证据对应',
      status: factStatus,
      detail: claims.length === 0 ? '还没有拆出可核对的主张' : `${backedClaims}/${claims.length} 条主张挂上了证据`,
      next: '给没挂证据的主张补原文链接，或明确降级为「推断」。',
    },
    {
      id: 'pros_cons',
      label: '正面与反面证据',
      status: prosConsStatus,
      detail: `支持 ${supports} 条 · 相反 ${contradicts} 条`,
      next: contradicts > 0 ? '把相反证据逐条写进推翻条件。' : '主动找一条反面证据，写清什么会推翻当前判断。',
    },
    {
      id: 'independence',
      label: '来源独立性',
      status: independenceStatus,
      detail: `${bundle.event.sourceCount} 个来源，其中 ${bundle.event.independentSourceCount} 个独立`,
      next:
        independenceStatus === 'ready'
          ? '确认这些来源不是同一篇通稿的转载。'
          : '找到第二家独立来源，再把它当判断依据。',
    },
    {
      id: 'causal',
      label: '因果假设',
      status: causalStatus,
      detail: causalClaims.length === 0 ? '还没有因果假设' : `${causalClaims.length} 条主张含因果判断`,
      next: '写清机制：A 通过什么路径导致 B；再写一个能反驳它的观察。',
    },
    {
      id: 'competing',
      label: '竞争性解释',
      status: competingStatus,
      detail:
        competingStatus === 'ready'
          ? `${bundle.event.delta.contradictions.length} 条相反说法可作替代解释`
          : '还没有出现替代解释',
      next: '用 ACH 矩阵至少列两条假设，比较哪条能解释更多证据。',
    },
    {
      id: 'confidence',
      label: '置信程度',
      status: confidenceStatus,
      detail: `证据分级 ${grade.grade}（${GRADE_META[grade.grade].label}）`,
      next:
        confidenceStatus === 'ready'
          ? '把置信度写成可结算的判断，到期核对。'
          : '补第二来源或逐字核验，把置信度抬到 B 以上再下注。',
    },
  ];
}

export function checklistSummary(items: JudgmentCheck[]): ChecklistSummary {
  return {
    ready: items.filter((item) => item.status === 'ready').length,
    partial: items.filter((item) => item.status === 'partial').length,
    missing: items.filter((item) => item.status === 'missing').length,
    total: items.length,
  };
}

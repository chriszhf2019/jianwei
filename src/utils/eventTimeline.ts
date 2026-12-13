import type { EvidenceRecord } from '../types';
import type { EventBundle } from './decisionWorkflow';
import { countVerbatimQuotes } from '../shared/judgmentVocabulary';

export type TimelineStage = 'first' | 'followup' | 'multisource' | 'verified' | 'correction';

export interface TimelineNode {
  articleId: string;
  /** ISO 时间；取不到就用事件首次出现时间兜底，并在 UI 标注「时间未知」 */
  at: string;
  timeKnown: boolean;
  title: string;
  sourceName: string;
  sourceUrl?: string;
  stage: TimelineStage;
  isFirst: boolean;
  evidence: EvidenceRecord[];
  verifiedCount: number;
  contradictCount: number;
}

export const TIMELINE_STAGE_META: Record<TimelineStage, { label: string; color: string; hint: string }> = {
  first: { label: '首次披露', color: '#a8a29e', hint: '这条事件第一次出现在站内语料里' },
  followup: { label: '跟进报道', color: '#78716c', hint: '同一来源的后续报道' },
  multisource: { label: '多源确认', color: '#38bdf8', hint: '出现了第二家独立来源' },
  verified: { label: '逐字核对', color: '#34d399', hint: '引文与原文逐字一致，已核验' },
  correction: { label: '出现相反说法', color: '#f59e0b', hint: '有来源提出相反或修正的说法' },
};

const STAGE_RANK: Record<TimelineStage, number> = {
  followup: 0,
  first: 1,
  verified: 2,
  multisource: 3,
  correction: 4,
};

function articleTime(article: EventBundle['articles'][number]): number {
  for (const value of [article.publishedAt, article.sourceDate, article.date]) {
    const parsed = Date.parse(String(value || ''));
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

/**
 * 证据与时间线：按报道时间排每个来源说了什么，并标出四个关键节点——
 * 首次披露 / 多源确认 / 逐字核对 / 出现相反说法。
 * 「确认」只代表第二家独立来源或引文核验，不代表官方确认，也不代表事实为真。
 */
export function buildEvidenceTimeline(bundle: EventBundle): TimelineNode[] {
  const articles = bundle.articles
    .map((article, index) => ({ article, index, time: articleTime(article) }))
    .sort((a, b) => (a.time || Number.MAX_SAFE_INTEGER) - (b.time || Number.MAX_SAFE_INTEGER) || a.index - b.index);

  const evidenceByArticle = new Map<string, EvidenceRecord[]>();
  for (const entry of bundle.evidence) {
    if (!entry.articleId) continue;
    const list = evidenceByArticle.get(entry.articleId) || [];
    list.push(entry);
    evidenceByArticle.set(entry.articleId, list);
  }

  const seenSources = new Set<string>();
  let multisourceMarked = false;
  const nodes: TimelineNode[] = articles.map(({ article, time }, index) => {
    const evidence = evidenceByArticle.get(article.id) || [];
    const verifiedCount = countVerbatimQuotes(evidence);
    const contradictCount = evidence.filter((entry) => entry.relation === 'contradicts').length;
    const sourceName = article.sourceName || '未标注来源';
    seenSources.add(sourceName);

    let stage: TimelineStage = index === 0 ? 'first' : 'followup';
    if (!multisourceMarked && seenSources.size >= 2) {
      stage = 'multisource';
      multisourceMarked = true;
    }
    if (verifiedCount > 0 && STAGE_RANK.verified > STAGE_RANK[stage]) stage = 'verified';
    if (contradictCount > 0) stage = 'correction';

    const known = time > 0;
    return {
      articleId: article.id,
      at: known ? new Date(time).toISOString() : bundle.event.firstSeenAt,
      timeKnown: known,
      title: article.title,
      sourceName,
      sourceUrl: article.sourceUrl,
      stage,
      isFirst: index === 0,
      evidence,
      verifiedCount,
      contradictCount,
    };
  });

  // 事件级矛盾没有挂到具体报道时，记到最后一条，避免「有争议」在时间线上消失
  if (
    bundle.event.delta.contradictions.length > 0 &&
    nodes.length > 0 &&
    !nodes.some((node) => node.stage === 'correction')
  ) {
    nodes[nodes.length - 1] = { ...nodes[nodes.length - 1], stage: 'correction' };
  }
  return nodes;
}

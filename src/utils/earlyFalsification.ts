import { PredictionContract } from '../types';
import { EventBundle } from './decisionWorkflow';
import { isCorrectionHeadline } from './eventPersistence';

export type EarlyTriggerKind = 'event_conflict' | 'correction_issued' | 'falsifier_hit';

export interface EarlyFalsificationAlert {
  contractId: string;
  contractNumber?: string;
  question: string;
  triggerKind: EarlyTriggerKind;
  eventId: string;
  eventTitle: string;
  matchedTerms: string[];
  reason: string;
}

const STOP_TERMS = new Set([
  '是否', '未来', '能否', '可能', '出现', '至少', '超过', '以上', '以下', '继续', '保持', '发生',
  '预测', '条件', '如果', '或者', '以及', '相关', '情况', '问题', '目前', '已经', '不会', '没有',
]);

/**
 * 从预测契约的证伪指标/前提条件中提取可匹配的高信息量关键词。
 */
export function extractFalsifierTerms(contract: PredictionContract): string[] {
  const raw = [
    contract.userPred?.falsifiableIndicator || '',
    ...(contract.userPred?.premises || []),
    ...(contract.watchMetrics || []).map((m) => m.label),
  ].join(' ');
  const tokens = raw
    .split(/[\s,，。；;、：:（）()「」""'']+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 2 && !STOP_TERMS.has(t));
  return Array.from(new Set(tokens));
}

function articleSortTimestamp(publishedAt?: string): number {
  if (!publishedAt) return 0;
  const ts = Date.parse(publishedAt);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * 预测契约提前复核触发器（Live Falsification）：
 * 当待复盘预测所关联的事件出现「证据冲突」「公开澄清/更正」，
 * 或签约后新报道命中了预设「证伪指标」关键词时，主动提示提前复核。
 */
export function evaluateEarlyFalsificationTriggers(
  contracts: PredictionContract[],
  bundles: EventBundle[]
): EarlyFalsificationAlert[] {
  const alerts: EarlyFalsificationAlert[] = [];

  for (const contract of contracts) {
    if (contract.status !== 'pending') continue;
    const createdAtMs = articleSortTimestamp(contract.createdAt);
    const terms = extractFalsifierTerms(contract);

    for (const bundle of bundles) {
      const sameEvent =
        (contract.eventId && bundle.event.id === contract.eventId) ||
        bundle.event.articleIds.includes(contract.articleId);

      // 1) 同事件出现矛盾证据
      if (sameEvent) {
        const hasConflict = bundle.evidence.some((ev) => ev.relation === 'contradicts');
        if (hasConflict) {
          alerts.push({
            contractId: contract.id,
            contractNumber: contract.contractNumber,
            question: contract.question,
            triggerKind: 'event_conflict',
            eventId: bundle.event.id,
            eventTitle: bundle.event.canonicalTitle,
            matchedTerms: [],
            reason: '关联事件出现相互矛盾的证据，建议提前复核原预测假设。',
          });
          continue;
        }

        // 2) 同事件出现公开澄清/更正报道
        const correctionArticle = bundle.articles.find((a) => isCorrectionHeadline(a.title || ''));
        if (correctionArticle) {
          alerts.push({
            contractId: contract.id,
            contractNumber: contract.contractNumber,
            question: contract.question,
            triggerKind: 'correction_issued',
            eventId: bundle.event.id,
            eventTitle: bundle.event.canonicalTitle,
            matchedTerms: [correctionArticle.title],
            reason: `关联事件出现公开澄清/更正报道：「${correctionArticle.title}」`,
          });
          continue;
        }
      }

      // 3) 签约后新增报道命中证伪指标关键词（至少命中 2 个关键词，或同事件命中 1 个）
      if (terms.length === 0) continue;
      const newerArticles = bundle.articles.filter((a) => {
        const ts = articleSortTimestamp(a.publishedAt || a.date);
        return createdAtMs === 0 || ts === 0 || ts >= createdAtMs;
      });
      if (newerArticles.length === 0) continue;

      const haystack = newerArticles
        .map((a) => `${a.title || ''} ${a.summary || ''}`.toLowerCase())
        .join(' ');
      const matched = terms.filter((term) => haystack.includes(term));
      const threshold = sameEvent ? 1 : 2;
      if (matched.length >= threshold) {
        alerts.push({
          contractId: contract.id,
          contractNumber: contract.contractNumber,
          question: contract.question,
          triggerKind: 'falsifier_hit',
          eventId: bundle.event.id,
          eventTitle: bundle.event.canonicalTitle,
          matchedTerms: matched,
          reason: `后续报道命中预设证伪/观察指标：${matched.join('、')}`,
        });
      }
    }
  }

  return alerts;
}

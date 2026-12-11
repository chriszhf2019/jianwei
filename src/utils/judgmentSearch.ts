/**
 * 我的判断档案检索（3.0.16）。
 *
 * 3.0.1 规范第 9 条：用户在事件档案里记下判断后，知识库应能检索到该判断。
 * 这里只做纯文本匹配与结果整形，方便单测；界面层负责点击后跳回事件档案。
 */

import type { DecisionPacket, PredictionContract } from '../types';

export const DECISION_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  committed: '已立约',
  tracking: '跟踪中',
  due: '待复评',
  reviewed: '已复评',
  archived: '已归档',
};

export const CONTRACT_STATUS_LABEL: Record<string, string> = {
  pending: '待到期验证',
  verified_hit_user: '你判断命中',
  verified_hit_ai: 'AI 判断命中',
  verified_both_win: '双方命中',
  verified_both_miss: '双方均未命中',
};

export interface JudgmentHit {
  kind: 'packet' | 'contract';
  id: string;
  title: string;
  detail: string;
  statusLabel: string;
  dateLabel: string;
  eventId?: string;
  articleId?: string;
  contractNumber?: string;
}

export interface JudgmentSearchInput {
  decisionPackets?: DecisionPacket[];
  predictionContracts?: PredictionContract[];
}

/** 不区分大小写的子串匹配；空查询返回空数组（与站内搜索其他标签一致）。 */
export function searchJudgments(query: string, input: JudgmentSearchInput): JudgmentHit[] {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const hits: JudgmentHit[] = [];

  for (const packet of input.decisionPackets || []) {
    const haystack = [packet.title, packet.thesis, packet.changeSince, packet.action?.ifCondition]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(q)) continue;
    hits.push({
      kind: 'packet',
      id: packet.id,
      title: packet.title,
      detail: packet.thesis || packet.changeSince || '',
      statusLabel: DECISION_STATUS_LABEL[packet.status] || packet.status,
      dateLabel: (packet.committedAt || packet.createdAt || '').slice(0, 10),
      eventId: packet.primaryEventId,
    });
  }

  for (const contract of input.predictionContracts || []) {
    const haystack = [
      contract.question,
      contract.contractNumber,
      contract.articleTitle,
      contract.userPred?.directionText,
      contract.actualOutcome,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(q)) continue;
    hits.push({
      kind: 'contract',
      id: contract.id,
      title: contract.question,
      detail: contract.articleTitle || '',
      statusLabel:
        contract.dueState === 'overdue'
          ? '已过期未验证'
          : CONTRACT_STATUS_LABEL[contract.status] || contract.status,
      dateLabel: (contract.resolutionDate || contract.targetVerificationDate || '').slice(0, 10),
      eventId: contract.eventId,
      articleId: contract.articleId,
      contractNumber: contract.contractNumber,
    });
  }

  // 新记录在前；同日按标题稳定排序，避免每次渲染顺序漂移。
  return hits.sort((a, b) => {
    if (a.dateLabel !== b.dateLabel) return a.dateLabel < b.dateLabel ? 1 : -1;
    return a.title.localeCompare(b.title);
  });
}

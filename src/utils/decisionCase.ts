import type {
  DecisionPacket,
  FollowedEvent,
  KnowledgeItem,
  NewsArticle,
  PredictionContract,
  WatchlistItem,
} from '../types';
import { buildEventBundles, eventMatchesWatchlist, type EventBundle } from './decisionWorkflow';
import { decisionDueInfo, decisionDueRank } from './decisionReviewSchedule';
import { predictionDueInfo } from './predictionLedger';

export type DecisionCaseStage =
  | 'observed'
  | 'following'
  | 'forecasting'
  | 'deciding'
  | 'tracking'
  | 'reviewed';

export type DecisionCaseNextAction =
  | 'follow'
  | 'follow-event'
  | 'make-prediction'
  | 'track-prediction'
  | 'verify-prediction'
  | 'make-decision'
  | 'confirm-decision'
  | 'define-action'
  | 'track-decision'
  | 'review-decision';

export interface DecisionCase {
  key: string;
  eventId: string | null;
  title: string;
  summary: string;
  stage: DecisionCaseStage;
  stageLabel: string;
  nextAction: DecisionCaseNextAction;
  nextActionLabel: string;
  reason: string;
  watchlistIds: string[];
  followed: boolean;
  articleIds: string[];
  predictionContracts: PredictionContract[];
  decisionPackets: DecisionPacket[];
  knowledgeItemCount: number;
  pendingContractCount: number;
  dueContractCount: number;
  draftDecisionCount: number;
  trackingDecisionCount: number;
  dueDecisionCount: number;
  reviewedDecisionCount: number;
  updatedAt: string;
}

export interface DecisionCaseSummary {
  total: number;
  following: number;
  forecasting: number;
  deciding: number;
  tracking: number;
  reviewed: number;
  urgent: number;
  draftDecisions: number;
  trackingDecisions: number;
}

export type DecisionCaseTarget =
  | { kind: 'contract'; contractId: string; mode: 'resolve' | 'focus' }
  | { kind: 'decision'; packetId: string; mode: 'edit' | 'review' | 'focus' }
  | { kind: 'article'; articleId: string }
  | { kind: 'event'; eventId: string }
  | null;

function projectionHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** 用于判断本地即时状态是否已完整同步到服务端案件投影。 */
export function decisionCaseInputFingerprint(input: {
  ownerUserId?: string | null;
  articles?: NewsArticle[];
  watchlists: WatchlistItem[];
  followedEvents: FollowedEvent[];
  predictionContracts: PredictionContract[];
  decisionPackets: DecisionPacket[];
  knowledgeItems?: KnowledgeItem[];
}): string {
  const canonical = {
    ownerUserId: String(input.ownerUserId || ''),
    articles: [...(input.articles || [])]
      .map((item) => ({
        id: item.id,
        title: item.title,
        summary: item.summary,
        oneSentenceVerdict: item.oneSentenceVerdict,
        category: item.category,
        tags: item.tags,
        date: item.date,
        sourceDate: item.sourceDate,
        publishedAt: item.publishedAt,
        sourceName: item.sourceName,
        sourceUrl: item.sourceUrl,
        entities: (item.entityMentions || []).map((entity) => ({
          name: entity.name,
          type: entity.type,
        })),
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    watchlists: [...input.watchlists]
      .map((item) => ({
        id: item.id,
        status: item.status,
        title: item.title,
        aliases: item.aliases,
        relatedArticleIds: item.relatedArticleIds,
        updatedAt: item.updatedAt,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    followedEvents: [...input.followedEvents]
      .map((item) => ({
        eventId: item.eventId,
        articleIds: item.articleIds,
        knownArticleIds: item.knownArticleIds,
        updatedAt: item.updatedAt,
        lastChangedAt: item.lastChangedAt,
      }))
      .sort((left, right) => left.eventId.localeCompare(right.eventId)),
    predictionContracts: [...input.predictionContracts]
      .map((item) => ({
        id: item.id,
        eventId: item.eventId,
        articleId: item.articleId,
        question: item.question,
        status: item.status,
        createdAt: item.createdAt,
        targetVerificationDate: item.targetVerificationDate,
        resolutionDate: item.resolutionDate,
        userConfidence: item.userPred?.confidence,
        aiConfidence: item.aiPred?.confidence,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    decisionPackets: [...input.decisionPackets]
      .map((item) => ({
        id: item.id,
        primaryEventId: item.primaryEventId,
        status: item.status,
        reviewAt: item.reviewAt,
        action: item.action,
        updatedAt: item.updatedAt,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    knowledgeItems: [...(input.knowledgeItems || [])]
      .map((item) => ({ id: item.id, articleId: item.articleId, createdAt: item.createdAt }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
  return projectionHash(JSON.stringify(canonical));
}

interface CaseDraft {
  key: string;
  eventId: string | null;
  title: string;
  summary: string;
  watchlistIds: Set<string>;
  followed: boolean;
  articleIds: Set<string>;
  predictionContracts: PredictionContract[];
  decisionPackets: DecisionPacket[];
  knowledgeItems: KnowledgeItem[];
  updatedAt: string;
}

const ACTIVE_DECISION_STATUSES = new Set<DecisionPacket['status']>(['committed', 'tracking', 'due']);
const ACTION_PRIORITY: Record<DecisionCaseNextAction, number> = {
  'review-decision': 0,
  'verify-prediction': 1,
  'confirm-decision': 2,
  'define-action': 3,
  'track-decision': 4,
  'track-prediction': 5,
  'make-decision': 6,
  'make-prediction': 7,
  'follow-event': 8,
  follow: 9,
};

function touchDate(current: string, candidate?: string): string {
  const candidateTime = Date.parse(String(candidate || ''));
  if (!Number.isFinite(candidateTime)) return current;
  const currentTime = Date.parse(current);
  return !Number.isFinite(currentTime) || candidateTime > currentTime
    ? new Date(candidateTime).toISOString()
    : current;
}

function ensureDraft(
  drafts: Map<string, CaseDraft>,
  key: string,
  input: {
    eventId?: string | null;
    title: string;
    summary?: string;
    articleIds?: string[];
    updatedAt?: string;
  }
): CaseDraft {
  const existing = drafts.get(key);
  if (existing) {
    if (!existing.summary && input.summary) existing.summary = input.summary;
    for (const articleId of input.articleIds || []) existing.articleIds.add(articleId);
    existing.updatedAt = touchDate(existing.updatedAt, input.updatedAt);
    return existing;
  }
  const draft: CaseDraft = {
    key,
    eventId: input.eventId || null,
    title: input.title,
    summary: input.summary || '',
    watchlistIds: new Set<string>(),
    followed: false,
    articleIds: new Set<string>(input.articleIds || []),
    predictionContracts: [],
    decisionPackets: [],
    knowledgeItems: [],
    updatedAt: input.updatedAt || new Date(0).toISOString(),
  };
  drafts.set(key, draft);
  return draft;
}

function uniquePush<T extends { id: string }>(items: T[], value: T): void {
  if (!items.some((item) => item.id === value.id)) items.push(value);
}

function stageLabelFor(stage: DecisionCaseStage): string {
  return {
    observed: '已识别',
    following: '关注中',
    forecasting: '验证中',
    deciding: '待确认',
    tracking: '跟踪中',
    reviewed: '已复盘',
  }[stage];
}

function decideNextAction(input: {
  followed: boolean;
  watchlistCount: number;
  pendingContractCount: number;
  dueContractCount: number;
  resolvedContractCount: number;
  draftDecisionCount: number;
  trackingDecisionCount: number;
  dueDecisionCount: number;
  missingActionCount: number;
  reviewedDecisionCount: number;
}): Pick<DecisionCase, 'nextAction' | 'nextActionLabel' | 'reason'> {
  if (input.dueDecisionCount > 0) {
    return {
      nextAction: 'review-decision',
      nextActionLabel: '立即复盘',
      reason: `${input.dueDecisionCount} 个已启动决策进入复盘窗口。`,
    };
  }
  if (input.dueContractCount > 0) {
    return {
      nextAction: 'verify-prediction',
      nextActionLabel: '核验预测',
      reason: `${input.dueContractCount} 个可证伪预测已到核验窗口。`,
    };
  }
  if (input.draftDecisionCount > 0) {
    return {
      nextAction: 'confirm-decision',
      nextActionLabel: '确认决策',
      reason: `${input.draftDecisionCount} 个决策仍是草稿，尚未开始跟踪。`,
    };
  }
  if (input.missingActionCount > 0) {
    return {
      nextAction: 'define-action',
      nextActionLabel: '补充行动',
      reason: '已有跟踪决策，但尚未写清触发条件与采取的行动。',
    };
  }
  if (input.pendingContractCount > 0) {
    return {
      nextAction: 'track-prediction',
      nextActionLabel: '查看预测',
      reason: `${input.pendingContractCount} 个预测仍在等待到期验证。`,
    };
  }
  if (input.trackingDecisionCount > 0) {
    return {
      nextAction: 'track-decision',
      nextActionLabel: '查看跟踪',
      reason: `${input.trackingDecisionCount} 个决策正在跟踪，等待下一次事件变化或复盘。`,
    };
  }
  if (input.resolvedContractCount > 0) {
    return {
      nextAction: 'make-decision',
      nextActionLabel: '形成决策',
      reason: '预测已有结算结果，下一步是把结论转成明确行动。',
    };
  }
  if (input.followed) {
    return {
      nextAction: 'make-prediction',
      nextActionLabel: '形成判断',
      reason: '事件已在跟踪，但还没有可证伪预测来约束后续判断。',
    };
  }
  if (input.watchlistCount > 0) {
    return {
      nextAction: 'follow-event',
      nextActionLabel: '关注事件',
      reason: '关注对象已有匹配事件，下一步应确认是否持续跟踪。',
    };
  }
  return {
    nextAction: 'follow',
    nextActionLabel: '建立关注',
    reason: input.reviewedDecisionCount > 0
      ? '已有复盘记录，可继续观察新的变化。'
      : '先建立关注对象，才能把后续变化纳入工作台。',
  };
}

/** 概览动作必须落到可操作的记录，而不只是打开一个工作区页签。 */
export function resolveDecisionCaseTarget(item: DecisionCase): DecisionCaseTarget {
  if (item.nextAction === 'verify-prediction' || item.nextAction === 'track-prediction') {
    const pending = item.predictionContracts
      .filter((contract) => contract.status === 'pending')
      .map((contract) => ({
        contract,
        due: predictionDueInfo(contract.targetVerificationDate, contract.status),
      }))
      .sort((left, right) => {
        const dueRank = { overdue: 0, due_today: 1, due_soon: 2, upcoming: 3, invalid: 4, resolved: 5 };
        const rank = dueRank[left.due.state] - dueRank[right.due.state];
        if (rank !== 0) return rank;
        return left.contract.targetVerificationDate.localeCompare(right.contract.targetVerificationDate);
      })[0];
    return pending
      ? {
          kind: 'contract',
          contractId: pending.contract.id,
          mode: item.nextAction === 'verify-prediction' ? 'resolve' : 'focus',
        }
      : null;
  }

  if (
    item.nextAction === 'confirm-decision'
    || item.nextAction === 'define-action'
    || item.nextAction === 'track-decision'
    || item.nextAction === 'review-decision'
  ) {
    const activePackets = item.decisionPackets.filter((packet) => packet.status !== 'archived');
    const candidates = item.nextAction === 'confirm-decision'
      ? activePackets.filter((packet) => packet.status === 'draft')
      : item.nextAction === 'define-action'
        ? activePackets.filter(
            (packet) => ACTIVE_DECISION_STATUSES.has(packet.status) && !packet.action?.thenAction?.trim()
          )
        : item.nextAction === 'review-decision'
          ? activePackets.filter((packet) => decisionDueInfo(packet).urgent)
          : activePackets.filter((packet) => ACTIVE_DECISION_STATUSES.has(packet.status));
    const packet = candidates.sort((left, right) => {
      const dueRank = decisionDueRank(decisionDueInfo(left).state)
        - decisionDueRank(decisionDueInfo(right).state);
      if (dueRank !== 0) return dueRank;
      return Date.parse(left.reviewAt) - Date.parse(right.reviewAt);
    })[0];
    if (!packet) return null;
    return {
      kind: 'decision',
      packetId: packet.id,
      mode: item.nextAction === 'confirm-decision' || item.nextAction === 'define-action'
        ? 'edit'
        : item.nextAction === 'review-decision'
          ? 'review'
          : 'focus',
    };
  }

  if (item.nextAction === 'make-decision' || item.nextAction === 'follow-event') {
    return item.eventId ? { kind: 'event', eventId: item.eventId } : null;
  }
  if (item.nextAction === 'make-prediction') {
    return item.articleIds[0] ? { kind: 'article', articleId: item.articleIds[0] } : null;
  }
  return null;
}

export function compareDecisionCases(left: DecisionCase, right: DecisionCase): number {
  const actionPriority = ACTION_PRIORITY[left.nextAction] - ACTION_PRIORITY[right.nextAction];
  if (actionPriority !== 0) return actionPriority;
  const urgency = Number(right.dueDecisionCount + right.dueContractCount > 0)
    - Number(left.dueDecisionCount + left.dueContractCount > 0);
  if (urgency !== 0) return urgency;
  return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
}

/**
 * 以事件为主线的兼容读取模型。
 * 不迁移底层存储，先把关注、预测、决策和知识按同一条判断链路聚合。
 */
export function buildDecisionCases(input: {
  articles: NewsArticle[];
  watchlists: WatchlistItem[];
  followedEvents: FollowedEvent[];
  predictionContracts: PredictionContract[];
  decisionPackets: DecisionPacket[];
  knowledgeItems?: KnowledgeItem[];
}): DecisionCase[] {
  const bundles = buildEventBundles(input.articles);
  const bundlesById = new Map(bundles.map((bundle) => [bundle.event.id, bundle]));
  const bundleByArticleId = new Map<string, EventBundle>();
  for (const bundle of bundles) {
    for (const articleId of bundle.event.articleIds) bundleByArticleId.set(articleId, bundle);
  }
  const bundleForContract = (contract: PredictionContract): EventBundle | undefined =>
    (contract.eventId ? bundlesById.get(contract.eventId) : undefined)
    || bundleByArticleId.get(contract.articleId);
  const bundleByContractId = new Map(
    input.predictionContracts.map((contract) => [contract.id, bundleForContract(contract)])
  );

  const drafts = new Map<string, CaseDraft>();
  const ensureBundleDraft = (bundle: EventBundle) => ensureDraft(drafts, `event:${bundle.event.id}`, {
    eventId: bundle.event.id,
    title: bundle.event.canonicalTitle,
    summary: bundle.event.summary,
    articleIds: bundle.event.articleIds,
    updatedAt: bundle.event.lastChangedAt,
  });

  for (const bundle of bundles) {
    const matchedWatchlists = input.watchlists.filter((watchlist) =>
      watchlist.status !== 'archived'
      && eventMatchesWatchlist(bundle.event, watchlist, bundle.articles)
    );
    const contracts = input.predictionContracts.filter(
      (contract) => bundleByContractId.get(contract.id)?.event.id === bundle.event.id
    );
    const packets = input.decisionPackets.filter(
      (packet) => packet.primaryEventId === bundle.event.id && packet.status !== 'archived'
    );
    const knowledge = (input.knowledgeItems || []).filter((item) =>
      Boolean(item.articleId && bundle.event.articleIds.includes(item.articleId))
    );
    const followed = input.followedEvents.some((follow) => follow.eventId === bundle.event.id);
    if (matchedWatchlists.length === 0 && contracts.length === 0 && packets.length === 0 && !followed) continue;

    const draft = ensureBundleDraft(bundle);
    for (const watchlist of matchedWatchlists) draft.watchlistIds.add(watchlist.id);
    draft.followed ||= followed;
    for (const contract of contracts) uniquePush(draft.predictionContracts, contract);
    for (const packet of packets) uniquePush(draft.decisionPackets, packet);
    for (const item of knowledge) uniquePush(draft.knowledgeItems, item);
  }

  for (const follow of input.followedEvents) {
    const currentBundle = bundlesById.get(follow.eventId);
    const draft = ensureDraft(drafts, `event:${follow.eventId}`, {
      eventId: follow.eventId,
      title: currentBundle?.event.canonicalTitle || follow.title,
      summary: currentBundle?.event.summary || follow.knownFacts.join('；'),
      articleIds: currentBundle?.event.articleIds || follow.articleIds,
      updatedAt: follow.updatedAt || follow.lastChangedAt,
    });
    draft.followed = true;
    draft.updatedAt = touchDate(draft.updatedAt, follow.updatedAt || follow.lastChangedAt);
  }

  for (const packet of input.decisionPackets) {
    if (packet.status === 'archived') continue;
    const currentBundle = bundlesById.get(packet.primaryEventId);
    const snapshot = packet.eventSnapshot;
    const draft = ensureDraft(drafts, `event:${packet.primaryEventId}`, {
      eventId: packet.primaryEventId,
      title: currentBundle?.event.canonicalTitle || snapshot?.event.canonicalTitle || packet.title,
      summary: currentBundle?.event.summary || snapshot?.event.summary || packet.thesis,
      articleIds: currentBundle?.event.articleIds || snapshot?.event.articleIds || [],
      updatedAt: packet.updatedAt || packet.createdAt,
    });
    uniquePush(draft.decisionPackets, packet);
    draft.updatedAt = touchDate(draft.updatedAt, packet.updatedAt || packet.createdAt);
  }

  for (const contract of input.predictionContracts) {
    const bundle = bundleByContractId.get(contract.id);
    const article = input.articles.find((item) => item.id === contract.articleId);
    const draft = bundle
      ? ensureBundleDraft(bundle)
      : ensureDraft(drafts, `article:${contract.articleId}`, {
          title: contract.articleTitle,
          summary: article?.summary || contract.question,
          articleIds: [contract.articleId],
          updatedAt: contract.createdAt,
        });
    uniquePush(draft.predictionContracts, contract);
    draft.updatedAt = touchDate(draft.updatedAt, contract.resolutionDate || contract.createdAt);
  }

  for (const item of input.knowledgeItems || []) {
    const bundle = item.articleId ? bundleByArticleId.get(item.articleId) : undefined;
    if (!bundle) continue;
    const draft = drafts.get(`event:${bundle.event.id}`);
    if (draft) uniquePush(draft.knowledgeItems, item);
  }

  return [...drafts.values()]
    .map((draft) => {
      const activePackets = draft.decisionPackets.filter((packet) => packet.status !== 'archived');
      const pendingContracts = draft.predictionContracts.filter((contract) => contract.status === 'pending');
      const dueContractCount = pendingContracts.filter((contract) =>
        ['overdue', 'due_today', 'due_soon'].includes(predictionDueInfo(
          contract.targetVerificationDate,
          contract.status
        ).state)
      ).length;
      const resolvedContractCount = draft.predictionContracts.length - pendingContracts.length;
      const draftDecisionCount = activePackets.filter((packet) => packet.status === 'draft').length;
      const trackingPackets = activePackets.filter((packet) => ACTIVE_DECISION_STATUSES.has(packet.status));
      const reviewedDecisionCount = activePackets.filter((packet) => packet.status === 'reviewed').length;
      const dueDecisionCount = activePackets.filter((packet) => decisionDueInfo(packet).urgent).length;
      const missingActionCount = trackingPackets.filter((packet) => !packet.action?.thenAction?.trim()).length;
      const stage: DecisionCaseStage = trackingPackets.length > 0
        ? 'tracking'
        : draftDecisionCount > 0
          ? 'deciding'
          : activePackets.length > 0 && reviewedDecisionCount === activePackets.length
            ? 'reviewed'
            : pendingContracts.length > 0 || draft.predictionContracts.length > 0
              ? 'forecasting'
              : draft.followed || draft.watchlistIds.size > 0
                ? 'following'
                : 'observed';
      const next = decideNextAction({
        followed: draft.followed,
        watchlistCount: draft.watchlistIds.size,
        pendingContractCount: pendingContracts.length,
        dueContractCount,
        resolvedContractCount,
        draftDecisionCount,
        trackingDecisionCount: trackingPackets.length,
        dueDecisionCount,
        missingActionCount,
        reviewedDecisionCount,
      });
      return {
        key: draft.key,
        eventId: draft.eventId,
        title: draft.title,
        summary: draft.summary,
        stage,
        stageLabel: stageLabelFor(stage),
        ...next,
        watchlistIds: [...draft.watchlistIds],
        followed: draft.followed,
        articleIds: [...draft.articleIds],
        predictionContracts: draft.predictionContracts,
        decisionPackets: draft.decisionPackets,
        knowledgeItemCount: draft.knowledgeItems.length,
        pendingContractCount: pendingContracts.length,
        dueContractCount,
        draftDecisionCount,
        trackingDecisionCount: trackingPackets.length,
        dueDecisionCount,
        reviewedDecisionCount,
        updatedAt: draft.updatedAt,
      } satisfies DecisionCase;
    })
    .sort(compareDecisionCases);
}

export function summarizeDecisionCases(cases: DecisionCase[]): DecisionCaseSummary {
  return {
    total: cases.length,
    following: cases.filter((item) => item.stage === 'following').length,
    forecasting: cases.filter((item) => item.stage === 'forecasting').length,
    deciding: cases.filter((item) => item.stage === 'deciding').length,
    tracking: cases.filter((item) => item.stage === 'tracking').length,
    reviewed: cases.filter((item) => item.stage === 'reviewed').length,
    urgent: cases.filter((item) => item.dueDecisionCount + item.dueContractCount > 0).length,
    draftDecisions: cases.reduce((total, item) => total + item.draftDecisionCount, 0),
    trackingDecisions: cases.reduce((total, item) => total + item.trackingDecisionCount, 0),
  };
}

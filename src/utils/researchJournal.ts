import type { FollowedEvent, PredictionContract } from '../types';
import type { EventBundle } from './decisionWorkflow';
import { articleSortTime } from './articleTime';
import { significantTerms } from './todayPanorama';

export interface JournalChange {
  id: string;
  at: string;
  label: string;
  question: string;
  detail: string;
}

export interface ResearchJournal {
  records: {
    total: number;
    resolved: number;
    pending: number;
    revised: number;
  };
  /** 判断变化：结算与复评记录，按时间倒序 */
  changes: JournalChange[];
  /** 与实际结果的差异 */
  gap: {
    resolved: number;
    hits: number;
    misses: number;
    hitRate: number | null;
    avgConfidence: number | null;
    avgBrier: number | null;
    overconfidence: number | null;
  };
  /** 待继续研究的问题：全部由真实缺口生成，不编问题 */
  questions: string[];
  /** 与 questions 一一对应；能对上判断的问题附上可一键建关注词的建议词 */
  questionHints: JournalQuestion[];
}

export interface JournalQuestion {
  text: string;
  /** 由签约文章标题的显著词组成，2–3 个词用空格连接；没有可用词时不出现 */
  keyword?: string;
  contractId?: string;
}

const STATUS_LABEL: Record<PredictionContract['status'], string> = {
  pending: '待结算',
  verified_hit_user: '你的判断命中',
  verified_hit_ai: 'AI 判断命中',
  verified_both_win: '双方都命中',
  verified_both_miss: '双方都没命中',
};

function isHit(contract: PredictionContract): boolean {
  return contract.status === 'verified_hit_user' || contract.status === 'verified_both_win';
}

function isMiss(contract: PredictionContract): boolean {
  return contract.status === 'verified_both_miss';
}

/** 从签约文章标题里取两个最长的显著词做关注词建议；没有可用词就不建议 */
function keywordFor(contract?: PredictionContract): string | undefined {
  if (!contract) return undefined;
  const terms = significantTerms(contract.articleTitle || contract.question, 4)
    .filter((term) => term.length >= 2)
    .sort((left, right) => right.length - left.length)
    .slice(0, 2);
  return terms.length > 0 ? terms.join(' ') : undefined;
}

/**
 * 研究日志：把预测契约、结算结果、复评记录和证据缺口汇总成
 * 「判断记录 / 判断变化 / 与实际差异 / 待研究问题」。
 * 只做事实汇总，不打分、不排名、不替用户下结论。
 */
export function buildResearchJournal(
  contracts: PredictionContract[],
  options: { followUps?: FollowUpItem[] } = {}
): ResearchJournal {
  const resolvedContracts = contracts.filter((contract) => contract.status !== 'pending');
  const pendingContracts = contracts.filter((contract) => contract.status === 'pending');
  const hitContracts = resolvedContracts.filter(isHit);
  const missContracts = resolvedContracts.filter(isMiss);

  const withConfidence = contracts.filter((contract) => typeof contract.userPred?.confidence === 'number');
  const avgConfidence =
    withConfidence.length > 0
      ? withConfidence.reduce((sum, contract) => sum + Number(contract.userPred.confidence || 0), 0) / withConfidence.length
      : null;
  const hitRate = resolvedContracts.length > 0 ? hitContracts.length / resolvedContracts.length : null;
  const brierValues = resolvedContracts
    .map((contract) => contract.brierScore)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const avgBrier = brierValues.length > 0 ? brierValues.reduce((sum, value) => sum + value, 0) / brierValues.length : null;
  // 置信度的刻度是 0–100，命中率是 0–1；只做同尺度比较，不推断「过度自信」的人格判断
  const overconfidence =
    avgConfidence !== null && hitRate !== null ? avgConfidence / 100 - hitRate : null;

  const changes: JournalChange[] = [];
  for (const contract of contracts) {
    if (contract.outcomeReviews && contract.outcomeReviews.length > 0) {
      for (const review of contract.outcomeReviews) {
        changes.push({
          id: `${contract.id}-${review.createdAt}`,
          at: review.createdAt,
          label: review.decision === 'confirm' ? '结算复核：确认' : '结算复核：有异议',
          question: contract.question,
          detail: review.notes || (review.decision === 'confirm' ? '确认结算结果' : '对结算结果提出异议'),
        });
      }
    }
    if (contract.resolutionDate && contract.status !== 'pending') {
      changes.push({
        id: `${contract.id}-resolved`,
        at: contract.resolutionDate,
        label: STATUS_LABEL[contract.status] || '已结算',
        question: contract.question,
        detail: contract.reflectionNotes || contract.actualOutcome || contract.gapSummary || '',
      });
    }
  }
  changes.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  const entries: Array<{ text: string; contract?: PredictionContract }> = [];
  const addQuestion = (text: string, contract?: PredictionContract) => entries.push({ text, contract });
  // 后续证据优先：签约后已有新报道的待结算判断，是现在就能核对的问题
  for (const followUp of options.followUps || []) {
    const contract = contracts.find((item) => item.id === followUp.contractId);
    if (!contract || contract.status !== 'pending' || followUp.newArticles < 2) continue;
    addQuestion(
      `「${followUp.question}」签约后已有 ${followUp.newArticles} 篇新报道：哪一篇最可能改变你的判断？`,
      contract
    );
  }
  for (const contract of missContracts.slice(0, 3)) {
    addQuestion(`「${contract.question}」没有命中：当时依据里哪一条被证伪了？换哪条证据会改变结论？`, contract);
  }
  for (const contract of pendingContracts) {
    const days = typeof contract.daysUntilDue === 'number' ? contract.daysUntilDue : null;
    if (days !== null && days <= 7) {
      addQuestion(
        days < 0
          ? `「${contract.question}」已到期 ${Math.abs(days)} 天未结算：现在能核对哪条公开证据？`
          : `「${contract.question}」还有 ${days} 天到期：需要盯住哪个信号？`,
        contract
      );
    }
    if (!contract.userPred?.falsifiableIndicator) {
      addQuestion(`「${contract.question}」没有写可证伪指标：什么观察出现时你愿意承认判断错了？`, contract);
    }
  }
  for (const contract of contracts) {
    if (contract.reviewStatus === 'disputed') {
      addQuestion(`「${contract.question}」的结算存在异议：分歧在哪条证据上？`, contract);
    }
  }
  if (entries.length === 0) {
    addQuestion('目前没有到期的判断或未写的证伪条件。下一步：给一个正在跟的事件补上「什么会推翻我」。');
  }
  const questionHints: JournalQuestion[] = entries.slice(0, 5).map((entry) => ({
    text: entry.text,
    keyword: keywordFor(entry.contract),
    contractId: entry.contract?.id,
  }));

  return {
    records: {
      total: contracts.length,
      resolved: resolvedContracts.length,
      pending: pendingContracts.length,
      revised: contracts.filter((contract) => contract.reviewStatus === 'disputed' || (contract.outcomeReviews?.length || 0) > 0).length,
    },
    changes: changes.slice(0, 6),
    gap: {
      resolved: resolvedContracts.length,
      hits: hitContracts.length,
      misses: missContracts.length,
      hitRate,
      avgConfidence,
      avgBrier,
      overconfidence,
    },
    questions: questionHints.map((hint) => hint.text),
    questionHints,
  };
}

export interface FollowUpItem {
  contractId: string;
  question: string;
  eventId: string;
  /** 签约之后才出现的报道数 */
  newArticles: number;
  latestAt: string;
  latestTitle: string;
  evidenceCount: number;
}

/**
 * 后续证据：每条判断签下之后，它对应的事件又来了多少篇新报道。
 * 只认发布时间晚于签约时间，且事件能按 eventId 或 articleId 对上；
 * 对不上就跳过，不把别的报道算成后续证据。
 */
export function buildFollowUpEvidence(
  contracts: PredictionContract[],
  bundles: EventBundle[]
): FollowUpItem[] {
  const byEventId = new Map(bundles.map((bundle) => [bundle.event.id, bundle]));
  const byArticleId = new Map<string, EventBundle>();
  for (const bundle of bundles) {
    for (const article of bundle.articles) byArticleId.set(article.id, bundle);
  }

  const items: FollowUpItem[] = [];
  for (const contract of contracts) {
    const bundle =
      (contract.eventId ? byEventId.get(contract.eventId) : undefined) ||
      byArticleId.get(contract.articleId);
    if (!bundle) continue;
    const signedAt = Date.parse(contract.createdAt);
    if (!Number.isFinite(signedAt)) continue;
    const fresh = bundle.articles.filter((article) => articleSortTime(article) > signedAt);
    if (fresh.length === 0) continue;
    const latest = [...fresh].sort((left, right) => articleSortTime(right) - articleSortTime(left))[0];
    items.push({
      contractId: contract.id,
      question: contract.question,
      eventId: bundle.event.id,
      newArticles: fresh.length,
      latestAt: new Date(articleSortTime(latest)).toISOString(),
      latestTitle: latest.title || '',
      evidenceCount: bundle.evidence.length,
    });
  }
  return items.sort((left, right) => Date.parse(right.latestAt) - Date.parse(left.latestAt));
}

export interface JournalInputs {
  followedEvents: number;
  /** 最近 7 天内更新过的关注事件 */
  followedUpdatedThisWeek: number;
  followedTags: number;
  /** 关注事件中已经下过判断的条数 */
  followedWithJudgment: number;
  /** 所有判断签约后新增的报道总数 */
  freshArticles: number;
  contractsWithFresh: number;
  /** 对应事件不在当前加载语料里的判断数：这些判断的后续证据无法判定，不能当作「没有新报道」 */
  unmatchedContracts: number;
  /** 按最新时间排序的明细（最多 5 条，由 buildFollowUpEvidence 截取） */
  followUps: FollowUpItem[];
}

/** 研究日志的输入侧：关注了什么、研究过程留下了什么、判断之后又来了什么证据 */
export function buildJournalInputs({
  contracts,
  followedEvents,
  followedTags,
  bundles,
  nowMs = Date.now(),
}: {
  contracts: PredictionContract[];
  followedEvents: FollowedEvent[];
  followedTags: string[];
  bundles: EventBundle[];
  nowMs?: number;
}): JournalInputs {
  const weekMs = 7 * 24 * 3600 * 1000;
  const followedUpdatedThisWeek = followedEvents.filter((follow) => {
    const time = Date.parse(follow.lastChangedAt);
    return Number.isFinite(time) && time >= nowMs - weekMs && time <= nowMs;
  }).length;
  const followedIds = new Set(followedEvents.map((follow) => follow.eventId));
  const followedWithJudgment = contracts.filter(
    (contract) => contract.eventId && followedIds.has(contract.eventId)
  ).length;
  const allFollowUps = buildFollowUpEvidence(contracts, bundles);
  const bundleEventIds = new Set(bundles.map((bundle) => bundle.event.id));
  const bundleArticleIds = new Set<string>();
  for (const bundle of bundles) {
    for (const article of bundle.articles) bundleArticleIds.add(article.id);
  }
  const unmatchedContracts = contracts.filter(
    (contract) =>
      !(
        (contract.eventId && bundleEventIds.has(contract.eventId)) ||
        (contract.articleId && bundleArticleIds.has(contract.articleId))
      )
  ).length;
  return {
    followedEvents: followedEvents.length,
    followedUpdatedThisWeek,
    followedTags: followedTags.length,
    followedWithJudgment,
    freshArticles: allFollowUps.reduce((sum, item) => sum + item.newArticles, 0),
    contractsWithFresh: allFollowUps.length,
    unmatchedContracts,
    followUps: allFollowUps.slice(0, 5),
  };
}

export interface WeeklyReview {
  startIso: string;
  endIso: string;
  newJudgments: number;
  resolved: number;
  hits: number;
  misses: number;
  pendingDue: number;
  hitRate: number | null;
}

/** 本周复盘：只统计最近 7 天里写了多少判断、结算了多少、命中了多少、还有多少将到期 */
export function buildWeeklyReview(contracts: PredictionContract[], nowMs = Date.now()): WeeklyReview {
  const weekMs = 7 * 24 * 3600 * 1000;
  const startMs = nowMs - weekMs;
  const within = (iso?: string) => {
    if (!iso) return false;
    const time = Date.parse(iso);
    return Number.isFinite(time) && time >= startMs && time <= nowMs;
  };
  const newJudgments = contracts.filter((contract) => within(contract.createdAt)).length;
  const resolvedThisWeek = contracts.filter(
    (contract) => contract.status !== 'pending' && within(contract.resolutionDate)
  );
  const hits = resolvedThisWeek.filter(isHit).length;
  const misses = resolvedThisWeek.filter(isMiss).length;
  const pendingDue = contracts.filter(
    (contract) =>
      contract.status === 'pending' &&
      typeof contract.daysUntilDue === 'number' &&
      contract.daysUntilDue >= 0 &&
      contract.daysUntilDue <= 7
  ).length;
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(nowMs).toISOString(),
    newJudgments,
    resolved: resolvedThisWeek.length,
    hits,
    misses,
    pendingDue,
    hitRate: resolvedThisWeek.length > 0 ? hits / resolvedThisWeek.length : null,
  };
}

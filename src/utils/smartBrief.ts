import type { EventBundle } from './decisionWorkflow';
import type { NewsArticle, UserPersonaId } from '../types';
import { getArticleCanonicalCategory } from "./categoryClassifier";
import { articleSortTime } from './articleTime';
import { buildEventBundles } from './decisionWorkflow';
import { sourceGroupKey } from './sourceGrouping';
import { describeSourceChain } from './sourceAttribution';
import {
  classifyEventImportance,
  describeEvidenceTier,
  describeRankingCaveats,
  describeRankingReasons,
  describeRankingScoreBreakdown,
  HIGH_SIGNAL_RELATION_TAGS,
  scoreDailyEvent,
  scoreEventCredibility,
  type DailyEventSignals,
  type DailyRankingWeights,
  type EventCredibility,
  type EvidenceTier,
} from './rankingWeights';

export type DailyEventImportance = 'high' | 'watch' | 'routine';

export interface SmartBrief {
  conclusion: string;
  whatChanged: string;
  whyItMatters: string;
  impact: string;
  uncertainty: string;
  watchNext: string;
  evidenceCount: number;
  independentSourceCount: number;
  /** 各段是否来自真实 AI 字段；false 时面板显示“尚未生成”，不再用摘要/模板文案冒充 AI */
  aiGenerated: {
    conclusion: boolean;
    whatChanged: boolean;
    whyItMatters: boolean;
    impact: boolean;
    uncertainty: boolean;
    watchNext: boolean;
  };
}

export interface RankedDailyEvent {
  bundle: EventBundle;
  article: NewsArticle;
  brief: SmartBrief;
  score: number;
  importance: DailyEventImportance;
  importanceLabel: string;
  /** 排序依据（来源数、矛盾证据、深度解读、身份相关、新鲜度等），供界面透明展示 */
  reasons: string[];
  /** 反向提示：证据不足、仅摘要、单一来源等，防止用户误读为已核实结论 */
  caveats: string[];
  /** 分项得分（每条加分与封顶前合计），供「入选依据」展开明细 */
  scoreBreakdown: ReturnType<typeof describeRankingScoreBreakdown>;
  /** 证据可信度：与重要性分开的独立评分 */
  credibility: EventCredibility;
  /** 证据层级：仅摘要 / 单一来源 / 多源交叉 */
  evidenceTier: EvidenceTier;
  evidenceTierLabel: string;
  evidenceTierNote: string;
  /** 分级被证据闸门降级的原因（可信度 / 仅摘要），null 表示按分数原样分级 */
  gatedBy: 'credibility' | 'summaryOnly' | null;
  /** 是否进入首页推荐位：可信度低或仅摘要的事件只展示、不推荐 */
  recommendable: boolean;
}

function cleanText(value: unknown): string {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function clip(value: unknown, maxLength = 220): string {
  const text = cleanText(value);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).replace(/[，。；、\s]+$/u, '')}…`;
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = cleanText(value);
    if (text) return text;
  }
  return '';
}

function uniqueStrings(values: unknown[], max = 4): string[] {
  const output: string[] = [];
  for (const value of values) {
    const text = cleanText(value);
    if (!text || output.includes(text)) continue;
    output.push(text);
    if (output.length >= max) break;
  }
  return output;
}

export function deriveSmartBrief(
  article: NewsArticle,
  personaId?: UserPersonaId
): SmartBrief {
  const seven = article.sevenElements;
  const persona = (article.personaImpacts || []).find((item) => item.personaId === personaId)
    || (article.personaImpacts || [])[0];
  const contradiction = (article.evidenceChain || []).find((item) => item.relation === 'contradicts');
  const sourceCount = new Set(
    [
      article.sourceName
        ? sourceGroupKey(article.sourceName, article.sourceUrl)
        : '',
      ...(article.evidenceChain || []).map((item) =>
        item.sourceName ? sourceGroupKey(item.sourceName, item.sourceUrl) : ''
      ),
    ].filter(Boolean)
  ).size;
  const evidenceCount = (article.evidenceChain || []).length;
  const riskReview = article.riskReviewText;
  const trendForecast = article.trendForecastText;
  const riskWatch = riskReview && typeof riskReview === 'object'
    ? ('watchMetrics' in riskReview ? riskReview.watchMetrics : riskReview.text)
    : riskReview;
  const trendInvalidation = trendForecast && typeof trendForecast === 'object'
    ? ('invalidation' in trendForecast ? trendForecast.invalidation : trendForecast.text)
    : trendForecast;

  const conclusionAi = firstText(
    seven?.aiVerdict?.verdictSummary,
    article.oneSentenceVerdict,
    article.coreLogic?.essence
  );
  const conclusion = clip(firstText(conclusionAi, article.summary, article.title), 120);
  const whatAi = firstText(seven?.what);
  const whatChanged = clip(firstText(whatAi, article.summary, article.subtitle, article.title), 180);
  const whyAi = firstText(
    seven?.soWhat,
    article.aiInterpretation?.impact,
    article.dehydratedItems?.impactHighlights?.[0],
    article.coreLogic?.essence,
    persona?.coreImpact
  );
  // 默认文案带上分类/标签与来源，避免空泛兜底
  const topicTags = uniqueStrings(
    [article.category, ...(Array.isArray(article.tags) ? article.tags : [])],
    3
  );
  const topicPrefix = topicTags.length > 0 ? `涉及${topicTags.join('、')}。` : '';
  // 来源分三层：报道媒体 / 标题引用 / 原始发布主体（未核验不臆断）。
  const sourcePrefix = describeSourceChain(article.title, article.sourceName, article.sourceUrl).chainText;
  const whyItMatters = clip(firstText(
    whyAi,
    `${topicPrefix}${sourcePrefix}现有原文已给出事件变化，但影响方向仍需结合官方确认、量化数据和第二来源核对。`
  ), 180);
  const impactAi = firstText(
    persona?.coreImpact,
    persona?.recommendedAction,
    article.industrySignals?.[0]?.detail,
    article.rippleEffect?.stages?.[0]?.items?.[0],
    article.dehydratedItems?.impactHighlights?.[0]
  );
  const impact = clip(firstText(
    impactAi,
    `${topicPrefix || '这条报道'}目前尚不足以量化切身影响；若后续出现官方确认或可核验数据，才会进入具体决策。`
  ), 170);
  const uncertaintyAi = firstText(
    contradiction?.claim,
    contradiction?.quote,
    article.bullBearDebate?.coreDispute,
    article.aiInterpretation?.limits
  );
  const uncertainty = clip(firstText(
    uncertaintyAi,
    sourceCount <= 1
      ? '目前主要依据单一来源，关键事实和影响方向仍需交叉核验。'
      : '暂未发现明确相反证据，但仍需区分已确认事实与模型推断。'
  ), 170);
  const watchNextAi = firstText(
    riskWatch,
    trendInvalidation,
    article.personaForecasts?.find((item) => item.personaId === personaId)?.keyMonitor,
    article.rippleEffect?.stages?.[0]?.items?.[0],
    persona?.recommendedAction
  );
  const watchNext = clip(firstText(
    watchNextAi,
    `继续跟踪“${clip(article.title, 56)}”是否出现官方确认、量化数据或新的独立来源。`
  ), 170);

  return {
    conclusion,
    whatChanged,
    whyItMatters,
    impact,
    uncertainty,
    watchNext,
    evidenceCount,
    independentSourceCount: sourceCount,
    aiGenerated: {
      conclusion: Boolean(conclusionAi),
      whatChanged: Boolean(whatAi),
      whyItMatters: Boolean(whyAi),
      impact: Boolean(impactAi),
      uncertainty: Boolean(uncertaintyAi),
      watchNext: Boolean(watchNextAi),
    },
  };
}

/**
 * 把事件归一为「排序信号」，分值计算与依据解释共用同一组输入，
 * 避免界面展示的理由与实际打分脱节。
 */
function collectEventSignals(bundle: EventBundle, personaId?: UserPersonaId): DailyEventSignals {
  const latestTime = Date.parse(bundle.event.lastChangedAt) || articleSortTime(bundle.articles[bundle.articles.length - 1]);
  const ageHours = latestTime ? (Date.now() - latestTime) / 3_600_000 : 999;
  const representative = bundle.articles[bundle.articles.length - 1];
  // 全部成员都只有 RSS 摘要（未提取正文/未生成深度解读）时，整组按「仅摘要」降级，
  // 不能因为一条转述新鲜就当作已核实的重点。
  const rssSummaryOnly = bundle.articles.length > 0 && bundle.articles.every((item) =>
    item.contentBasis === 'rss_summary_only'
    || (!item.content && Boolean(item.isExternal))
  );
  return {
    ageHours,
    rssSummaryOnly,
    independentSources: Math.max(1, Number(bundle.event.independentSourceCount) || 1),
    contradictionCount: bundle.event.delta.contradictions.length,
    hasSevenElements: Boolean(representative?.sevenElements),
    hasAiInterpretation: Boolean(representative?.aiInterpretation),
    personaMatched: Boolean(
      (representative?.personaImpacts || []).some((item) => item.personaId === personaId)
    ),
    hasHighSignalTag: Boolean(
      representative?.relationTags?.some((tag) =>
        (HIGH_SIGNAL_RELATION_TAGS as readonly string[]).includes(tag)
      )
    ),
    stateChanged: bundle.event.state === 'changed',
  };
}

/**
 * 排序结果缓存：键由语料内容指纹 + 身份 + 条数 + 权重派生。
 * 仅文章数组引用变化但内容不变时直接复用，语料内容变化自动失效。
 */
const RANK_CACHE_LIMIT = 8;
const rankCache = new Map<string, RankedDailyEvent[]>();

function dailyRankCacheKey(
  articles: NewsArticle[],
  personaId: string | undefined,
  limit: number,
  weights?: DailyRankingWeights
): string {
  let hash = 5381;
  const mix = (text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
    }
  };
  for (const article of articles) {
    mix(article.id);
    mix(article.title || '');
    mix(article.sourceName || '');
    mix(String(articleSortTime(article) || 0));
    mix(String((article as any).sevenElements ? 1 : 0));
    mix(String((article as any).aiInterpretation ? 1 : 0));
    mix(String((article as any).relationTags?.length || 0));
    mix(String((article as any).sourceOccurrences?.length || 1));
    hash = ((hash << 5) + hash + 31) >>> 0;
  }
  mix(personaId || '');
  mix(String(limit));
  mix(weights ? JSON.stringify(weights) : 'default');
  // 新鲜度按小时计分，用分钟粒度避免缓存冻结时间信号
  mix(String(Math.floor(Date.now() / 60000)));
  return hash.toString(36);
}

export function clearDailyRankCache(): void {
  rankCache.clear();
}

export function rankDailyEvents(
  articles: NewsArticle[],
  personaId?: UserPersonaId,
  limit = 4,
  weights?: DailyRankingWeights
): RankedDailyEvent[] {
  const cacheKey = dailyRankCacheKey(articles, personaId, limit, weights);
  const cached = rankCache.get(cacheKey);
  if (cached) return cached;
  const bundles = buildEventBundles(articles);
  const result = bundles
    .map((bundle) => {
      const article = [...bundle.articles].sort(
        (left, right) => articleSortTime(right) - articleSortTime(left)
      )[0];
      const signals = collectEventSignals(bundle, personaId);
      const score = scoreDailyEvent(signals, weights);
      const credibility = scoreEventCredibility({
        independentSources: signals.independentSources,
        contradictionCount: signals.contradictionCount,
        hasSevenElements: signals.hasSevenElements,
        hasAiInterpretation: signals.hasAiInterpretation,
      });
      // 分数只决定「值不值得看」，可信度与来源层级决定「够不够格叫重点」：
      // 可信度低一律降为「待核验」，仅摘要最高到「值得关注」。
      const tier = describeEvidenceTier(signals);
      const status = classifyEventImportance(score, weights, {
        credibilityLabel: credibility.label,
        summaryOnly: signals.rssSummaryOnly,
      });
      return {
        bundle,
        article,
        score,
        brief: deriveSmartBrief(article, personaId),
        reasons: describeRankingReasons(signals, weights),
        caveats: describeRankingCaveats(signals),
        scoreBreakdown: describeRankingScoreBreakdown(signals, weights),
        credibility,
        evidenceTier: tier.tier,
        evidenceTierLabel: tier.label,
        evidenceTierNote: tier.note,
        // 重要性回答「值得看」，可信度回答「能不能当真」：
        // 只有未被闸门降级、且达到「值得关注」的事件才进首页推荐位。
        recommendable: status.importance !== 'routine' && !status.gatedBy,
        ...status,
      };
    })
    .filter((item) => Boolean(item.article))
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return Date.parse(right.bundle.event.lastChangedAt) - Date.parse(left.bundle.event.lastChangedAt);
    })
    .slice(0, Math.max(1, limit));
  rankCache.set(cacheKey, result);
  if (rankCache.size > RANK_CACHE_LIMIT) {
    const oldest = rankCache.keys().next().value;
    if (oldest) rankCache.delete(oldest);
  }
  return result;
}

export interface DailyEventSummary {
  /** 事件库中仍在跟踪的事件总数（累计，不是当日数量） */
  totalEvents: number;
  /** 统计窗口内首次出现的事件数 */
  newEvents: number;
  /** 统计窗口内有后续进展的事件数（不含窗口内首次出现的） */
  changedEvents: number;
  /** 窗口天数：上面的新增/有变化都按这个窗口计算 */
  windowDays: number;
  /** 今日（北京时间）首次出现的事件数，等于趋势图今天那根柱子 */
  todayNew: number;
  /** 事件库最早一条事件的首次出现日（北京时间，YYYY-MM-DD） */
  coverageStart?: string;
  /** 按事件首次出现日统计的趋势（真实事件趋势，与词频趋势分开） */
  trend: Array<{ date: string; label: string; count: number }>;
}

function localDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * 首页事件概览（3.0 增量）：独立事件数、新增事件数、按日事件趋势。
 * 与 Daily Brief 共用同一套事件聚类结果，保证首页各块口径一致。
 */
export function summarizeDailyEvents(articles: NewsArticle[], days = 7): DailyEventSummary {
  const span = Math.max(1, Math.min(30, Math.floor(days) || 7));
  const bundles = buildEventBundles(articles);
  const today = new Date();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  // 窗口与趋势图同一口径：从趋势首日的 0 点起算，保证「近 N 天新增」= 柱子之和。
  const windowStart = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - (span - 1)
  ).getTime();
  let newEvents = 0;
  let changedEvents = 0;
  let todayNew = 0;
  const counts = new Map<string, number>();
  for (const bundle of bundles) {
    const firstSeen = Date.parse(bundle.event.firstSeenAt);
    const lastChanged = Date.parse(bundle.event.lastChangedAt);
    if (Number.isFinite(firstSeen)) {
      if (firstSeen >= windowStart) newEvents += 1;
      if (firstSeen >= todayStart) todayNew += 1;
      const key = localDayKey(new Date(firstSeen));
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    // 「有变化」= 窗口内发生过「首次出现之后的更新」，与「新增」不是互斥关系。
    if (
      Number.isFinite(lastChanged)
      && lastChanged >= windowStart
      && (!Number.isFinite(firstSeen) || lastChanged > firstSeen + 60_000)
    ) {
      changedEvents += 1;
    }
  }
  const trend: DailyEventSummary['trend'] = [];
  for (let offset = span - 1; offset >= 0; offset -= 1) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    const key = localDayKey(day);
    trend.push({
      date: key,
      label: `${day.getMonth() + 1}/${day.getDate()}`,
      count: counts.get(key) || 0,
    });
  }
  let coverageStart: string | undefined;
  for (const bundle of bundles) {
    const firstSeen = Date.parse(bundle.event.firstSeenAt);
    if (!Number.isFinite(firstSeen)) continue;
    const key = localDayKey(new Date(firstSeen));
    if (!coverageStart || key < coverageStart) coverageStart = key;
  }
  return { totalEvents: bundles.length, newEvents, changedEvents, windowDays: span, todayNew, coverageStart, trend };
}

/** 事件全部成员是否只有 RSS 摘要（未取正文/未做深度加工） */
function bundleSummaryOnly(bundle: EventBundle): boolean {
  return (
    bundle.articles.length > 0 &&
    bundle.articles.every(
      (item) => item.contentBasis === 'rss_summary_only' || (!item.content && Boolean(item.isExternal))
    )
  );
}

export interface BriefGapSummary {
  windowHours: number;
  articleCount: number;
  eventCount: number;
  crossSourceEvents: number;
  singleSourceEvents: number;
  summaryOnlyEvents: number;
  shortBodyArticles: number;
  topCategories: Array<{ label: string; count: number }>;
  /** 一句规则化结论：为什么今天没有进推荐位的事件 */
  conclusion: string;
  /** 补什么证据才能升级，按缺口大小列出 */
  nextSteps: string[];
}

/**
 * 「今天为什么没有重点」——全部由真实语料按规则数出来，不调用模型。
 * 首页在没有事件达到推荐门槛时用它替代空白，说明当前证据结构缺哪一块。
 */
export function summarizeBriefGaps(articles: NewsArticle[], windowHours = 24): BriefGapSummary {
  const hours = Math.max(1, Math.min(168, Math.floor(windowHours) || 24));
  const cutoff = Date.now() - hours * 3_600_000;
  const recentArticles = articles.filter((article) => articleSortTime(article) >= cutoff);
  const bundles = buildEventBundles(articles).filter((bundle) => {
    const last = Date.parse(bundle.event.lastChangedAt);
    if (Number.isFinite(last)) return last >= cutoff;
    return bundle.articles.some((article) => articleSortTime(article) >= cutoff);
  });
  let crossSourceEvents = 0;
  let singleSourceEvents = 0;
  let summaryOnlyEvents = 0;
  for (const bundle of bundles) {
    const sources = Math.max(1, Number(bundle.event.independentSourceCount) || 1);
    if (sources >= 2) crossSourceEvents += 1;
    else singleSourceEvents += 1;
    if (bundleSummaryOnly(bundle)) summaryOnlyEvents += 1;
  }
  const categoryCounts = new Map<string, number>();
  let shortBodyArticles = 0;
  for (const article of recentArticles) {
    // 用与徽标同一个规范分类函数，避免诊断里的分类和首页标签对不上。
    const label = getArticleCanonicalCategory(article) || '未分类';
    categoryCounts.set(label, (categoryCounts.get(label) || 0) + 1);
    if (article.contentBasis === 'rss_summary_only' || (!article.content && Boolean(article.isExternal))) {
      shortBodyArticles += 1;
    }
  }
  const topCategories = [...categoryCounts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 3)
    .map(([label, count]) => ({ label, count }));

  const conclusion =
    bundles.length === 0
      ? `近 ${hours} 小时语料里没有新增或更新的独立事件，因此没有可推荐的重点。`
      : `近 ${hours} 小时有 ${bundles.length} 个事件有新进展：${crossSourceEvents} 个已有至少两家独立来源，${singleSourceEvents} 个仍只有单一来源，${summaryOnlyEvents} 个只有 RSS 摘要。规则要求「可信度不低于中、且不是仅摘要」才进推荐位，当前没有事件满足。`;

  const nextSteps: string[] = [];
  if (summaryOnlyEvents > 0) {
    nextSteps.push(`补正文：${summaryOnlyEvents} 个事件的所有报道都只有 RSS 摘要，提取并加工后才可能升级`);
  }
  if (singleSourceEvents > 0) {
    nextSteps.push(`找第二来源：${singleSourceEvents} 个事件只有一家媒体报道，交叉核验后才有资格进入推荐位`);
  }
  if (shortBodyArticles > 0) {
    nextSteps.push(`正文覆盖：近 ${hours} 小时 ${shortBodyArticles} 篇仍只有摘要，可在情报中心「查来源」批量补正文`);
  }
  if (nextSteps.length === 0) {
    nextSteps.push('证据结构已齐，但事件本身没有达到重要程度；继续累积后规则会自动重新评估');
  }

  return {
    windowHours: hours,
    articleCount: recentArticles.length,
    eventCount: bundles.length,
    crossSourceEvents,
    singleSourceEvents,
    summaryOnlyEvents,
    shortBodyArticles,
    topCategories,
    conclusion,
    nextSteps: nextSteps.slice(0, 3),
  };
}

export function keyFactsFromArticle(article: NewsArticle): string[] {
  const seven = article.sevenElements;
  return uniqueStrings([
    seven?.what,
    seven?.who,
    seven?.when,
    seven?.where,
  ], 4);
}

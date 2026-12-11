import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Clock3,
  ExternalLink,
  Eye,
  FlaskConical,
  Layers,
} from 'lucide-react';
import { SignalFeedbackBar } from '../common/SignalFeedbackBar';
import { toggleSignalFeedback } from '../../utils/signalFeedback';
import { buildBundleResearchDraft, type ResearchCaseDraft } from '../../utils/researchCase';
import type { NewsArticle, UserPersona } from '../../types';
import { articleSortTime, formatArticleTime } from '../../utils/articleTime';
import { getArticleCanonicalCategory, CATEGORY_THEMES } from '../../utils/categoryClassifier';
import {
  rankDailyEvents,
  summarizeBriefGaps,
  summarizeDailyEvents,
  type DailyEventImportance,
  type DailyEventSummary,
  type SmartBrief,
} from '../../utils/smartBrief';
import {
  DEFAULT_DAILY_RANKING_WEIGHTS,
  sanitizeDailyRankingWeights,
  type DailyRankingWeights,
} from '../../utils/rankingWeights';
import { apiFetch } from '../../utils/apiClient';
import { describeSourceChain } from '../../utils/sourceAttribution';
import type { EventBundle } from '../../utils/decisionWorkflow';

// 后台可调的排序权重；模块级缓存避免每次挂载重复请求
let cachedRankingWeights: DailyRankingWeights | null = null;

function describeRankingWeights(WEIGHTS: DailyRankingWeights): string {
  return (
    `多源 +${WEIGHTS.materiality.independentSources2}（≥3 源再 +${WEIGHTS.materiality.independentSources3}）；` +
    `矛盾证据每条 +${WEIGHTS.materiality.contradictionPerItem}（上限 ${WEIGHTS.materiality.contradictionCap}）；` +
    `七要素 +${WEIGHTS.materiality.sevenElements}、深度解读 +${WEIGHTS.materiality.aiInterpretation}、` +
    `身份相关 +${WEIGHTS.materiality.personaMatch}、高信号标签 +${WEIGHTS.materiality.highSignalTag}；` +
    `新鲜度 6 小时内 +${WEIGHTS.recency.within6h}、24 小时内 +${WEIGHTS.recency.within24h}、` +
    `3 天内 +${WEIGHTS.recency.within72h}、7 天内 +${WEIGHTS.recency.within7d}。` +
    `「重要变化」阈值 ≥${WEIGHTS.thresholds.high}，「值得关注」≥${WEIGHTS.thresholds.watch}；` +
    `无实质信号的条目最高只到 ${WEIGHTS.noMaterialCap} 分。` +
    `分数只决定排序：可信度低的事件一律标「待核验」，全部只有 RSS 摘要的事件最高到「值得关注」，` +
    `只有 ≥3 个独立来源且有正文深加工才可能成为「重要变化」。`
  );
}

interface DailyFocusSectionProps {
  articles: NewsArticle[];
  selectedPersona: UserPersona;
  followedEventIds: string[];
  onSelectArticle: (article: NewsArticle) => void;
  onToggleFollowEvent: (bundle: EventBundle) => void;
  onOpenChanges: () => void;
  onOpenEvent?: (eventId: string) => void;
  /** 规则诊断里的缺口数字点进情报中心「来源与处理」，去补正文/查来源 */
  onOpenProcessing?: () => void;
  /** 首页事件概览：优先用事件库统计，缺失时才退回本地聚类 */
  eventOverview?: DailyEventSummary | null;
  /** 把这条变化连同事件、文章、信源和时间范围一起带进研究空间 */
  onStartResearch?: (draft: ResearchCaseDraft) => void;
}

function formatEventDay(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '—';
  const date = new Date(time);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

const IMPORTANCE_STYLE: Record<DailyEventImportance, string> = {
  high: 'border-red-200 bg-red-50 text-red-900',
  watch: 'border-amber-200 bg-amber-50 text-amber-900',
  routine: 'border-stone-200 bg-stone-100 text-stone-700',
};

function CategoryBadge({ article }: { article: NewsArticle }) {
  const category = getArticleCanonicalCategory(article);
  const theme = CATEGORY_THEMES[category];
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-serif font-bold ${theme.badgeCls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${theme.dotCls}`} />
      {category}
    </span>
  );
}

export const DailyFocusSection: React.FC<DailyFocusSectionProps> = ({
  articles,
  selectedPersona,
  followedEventIds,
  onSelectArticle,
  onToggleFollowEvent,
  onOpenChanges,
  onOpenEvent,
  onOpenProcessing,
  eventOverview,
  onStartResearch,
}) => {
  const [weights, setWeights] = React.useState<DailyRankingWeights>(
    cachedRankingWeights || DEFAULT_DAILY_RANKING_WEIGHTS
  );
  // 3.1.2：今日变化已是首屏第一位，手机端也默认展开；用户仍可手动收起。
  const [focusOpen, setFocusOpen] = useState<boolean>(true);
  /** 暂不关注：只影响本机这条卡的显示，并把「不相关」记进信号反馈 */
  const [dismissedEventId, setDismissedEventId] = useState<string | null>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => {
      if (mq.matches) setFocusOpen(true);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    if (cachedRankingWeights) return;
    let alive = true;
    apiFetch('/api/ranking-weights')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!alive || !data?.weights) return;
        const next = sanitizeDailyRankingWeights(data.weights);
        cachedRankingWeights = next;
        setWeights(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const rankingExplanation = useMemo(() => describeRankingWeights(weights), [weights]);
  const ranked = useMemo(
    () => rankDailyEvents(articles, selectedPersona.id, 4, weights),
    [articles, selectedPersona.id, weights]
  );
  const summary = useMemo(
    () => eventOverview ?? summarizeDailyEvents(articles),
    [eventOverview, articles],
  );
  // 推荐位只放「有实质信号且证据可信度不低」的事件；其余照常列出，但标明待核验。
  const recommended = ranked.filter((item) => item.recommendable && item.importance !== 'routine');
  const [lead, ...rest] = recommended.length > 0
    ? [recommended[0], ...ranked.filter((item) => item !== recommended[0])]
    : ranked;
  // 只有出现真正的实质信号（跨源、矛盾证据或深度解读）时才称为「重点」，
  // 否则如实说明当前只是按新鲜度列出的更新，避免把单篇快速消费品新闻包装成重点变化。
  const hasMaterial = recommended.length > 0;
  // 没有事件达到推荐门槛时，用规则把「为什么没有」和「缺什么证据」算清楚，不留空白。
  const gaps = useMemo(
    () => (hasMaterial ? null : summarizeBriefGaps(articles)),
    [articles, hasMaterial]
  );

  if (!lead) {
    return (
      <section className="border-y-2 border-stone-900 bg-[#FAF8F5] py-10 text-center">
        <Eye className="mx-auto h-7 w-7 text-stone-400" />
        <h1 className="mt-3 text-xl font-serif font-black text-stone-950">今天暂未发现明显的新变化</h1>
        <p className="mt-1 text-sm text-stone-500">可以继续查看全部资讯，或稍后回来看看。</p>
      </section>
    );
  }

  const openDeep = (article: NewsArticle) => {
    onSelectArticle(article);
  };
  const leadFollowed = followedEventIds.includes(lead.bundle.event.id);
  const leadDismissed = dismissedEventId === lead.bundle.event.id;
  const leadAttribution = describeSourceChain(lead.article.title, lead.article.sourceName, lead.article.sourceUrl);
  const startResearch = (bundle: EventBundle, brief: SmartBrief) => {
    onStartResearch?.(
      buildBundleResearchDraft(bundle, {
        why: brief.whyItMatters,
        missing: brief.uncertainty || undefined,
        next: brief.watchNext,
      })
    );
  };

  return (
    <section className="border-y-2 border-stone-900 bg-white">
      <details
        open={focusOpen}
        onToggle={(event) => setFocusOpen(event.currentTarget.open)}
        className="group"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:hidden">
          <span className="flex min-w-0 items-center gap-2 font-serif text-[15px] font-black text-stone-950">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E3120B]" />
            <span className="truncate">今日焦点 · {ranked.length} 条</span>
            {hasMaterial && (
              <span className="shrink-0 rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-900">
                重要变化
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-[11px] font-sans font-normal text-stone-500">
            {focusOpen ? '收起' : '展开'}
            <ChevronDown className={`h-4 w-4 transition-transform ${focusOpen ? 'rotate-180' : ''}`} />
          </span>
        </summary>
        <div>
      <div className="flex flex-col gap-3 border-b border-stone-200 px-4 py-5 sm:px-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="hidden items-center gap-2 text-[10px] font-mono uppercase tracking-[0.16em] text-stone-500 sm:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-[#E3120B]" />
            Daily Brief
          </div>
          <h1 className="text-xl font-serif font-black tracking-tight text-stone-950 sm:mt-2 sm:text-3xl">
            {hasMaterial ? '今天值得关注' : '今天暂无跨源重点'}
          </h1>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-stone-500 sm:text-sm">
            {hasMaterial
              ? '先看变化、影响和后续信号，再决定是否继续深入。'
              : '当前语料还没有形成跨源事件或深度解读，以下按发布时间列出最新更新，不作为「重要变化」推荐。'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[10px] text-stone-500">
          <span className="rounded border border-stone-200 bg-stone-50 px-2 py-1">
            {hasMaterial ? `${recommended.length} 个重点线索` : `${ranked.length} 条最新更新`}
          </span>
          <span
            className="rounded border border-stone-200 bg-stone-50 px-2 py-1"
            title={`事件库 ${summary.totalEvents} 个：当前仍跟踪的事件，同一事件多篇转载只算一个。${summary.coverageStart ? `事件库从 ${summary.coverageStart} 起才有完整记录，所以「事件库总数」等于窗口新增是数据事实，不是重复计数。` : ''}近 ${summary.windowDays} 天首次出现 ${summary.newEvents}：首次进入事件库的事件，等于下方事件趋势柱之和。有变化 ${summary.changedEvents}：已有事件在首次出现之后又有更新，可能与新增重合。今日首次出现 ${summary.todayNew}。`}
          >
            事件库 {summary.totalEvents} 个 · 近{summary.windowDays}天首次出现 {summary.newEvents} · 有变化 {summary.changedEvents}
          </span>
          <span className="rounded border border-stone-200 bg-stone-50 px-2 py-1">
            {hasMaterial ? '按实质信号与来源排序' : '按发布时间排序'}
          </span>
          <details className="text-[10px] text-stone-500">
            <summary className="cursor-pointer select-none rounded border border-stone-200 bg-stone-50 px-2 py-1 hover:text-stone-800">
              排序口径
            </summary>
            <p className="mt-1 max-w-md leading-relaxed text-stone-600">{rankingExplanation}</p>
          </details>
          <details className="text-[10px] text-stone-500">
            <summary className="cursor-pointer select-none rounded border border-stone-200 bg-stone-50 px-2 py-1 hover:text-stone-800">
              统计口径
            </summary>
            <p className="mt-1 max-w-md leading-relaxed text-stone-600">
              新事件 = 首次进入事件库；新进展 = 已有事件在首次出现之后又有实质更新，与新事件可能重合；
              新报道 = 新入库文章，不等于新事件。三个数字互不替代。
              {summary.coverageStart && `事件库自 ${summary.coverageStart} 起有完整记录。`}
            </p>
          </details>
        </div>
      </div>

      {!hasMaterial && gaps && (
        <div className="border-b border-stone-200 bg-[#FAF8F5] px-4 py-4 sm:px-6">
          <p className="text-[10px] font-serif font-bold uppercase tracking-[0.14em] text-stone-500">
            规则诊断 · 不调用模型
          </p>
          <p className="mt-1.5 max-w-3xl text-[13px] font-serif leading-relaxed text-stone-800">
            {gaps.conclusion}
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-stone-600">
            <span>近 {gaps.windowHours} 小时新文章 <b className="text-stone-900">{gaps.articleCount.toLocaleString()}</b></span>
            <span>事件 <b className="text-stone-900">{gaps.eventCount.toLocaleString()}</b></span>
            <span>多源 <b className="text-emerald-800">{gaps.crossSourceEvents.toLocaleString()}</b></span>
            {onOpenProcessing ? (
              <button
                type="button"
                onClick={onOpenProcessing}
                title="到情报中心「来源与处理」查这一批单一来源事件，补第二来源"
                className="underline decoration-dotted underline-offset-2 hover:text-stone-900"
              >
                单一来源 <b className="text-amber-800">{gaps.singleSourceEvents.toLocaleString()}</b> ↗
              </button>
            ) : (
              <span>单一来源 <b className="text-amber-800">{gaps.singleSourceEvents.toLocaleString()}</b></span>
            )}
            {onOpenProcessing ? (
              <button
                type="button"
                onClick={onOpenProcessing}
                title="到情报中心「来源与处理」的待补正文队列，先处理这批只有 RSS 摘要的事件"
                className="underline decoration-dotted underline-offset-2 hover:text-stone-900"
              >
                仅摘要 <b className="text-amber-800">{gaps.summaryOnlyEvents.toLocaleString()}</b> ↗
              </button>
            ) : (
              <span>仅摘要 <b className="text-amber-800">{gaps.summaryOnlyEvents.toLocaleString()}</b></span>
            )}
            {gaps.topCategories.length > 0 && (
              <span className="text-stone-500">
                主要分类 {gaps.topCategories.map((item) => `${item.label} ${item.count}`).join(' · ')}
              </span>
            )}
          </div>
          <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-stone-700">
            {gaps.nextSteps.map((step) => (
              <li key={step} className="flex gap-1.5">
                <span className="shrink-0 text-stone-400">→</span>
                <span>{step}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.35fr)_minmax(20rem,0.65fr)]">
        <article className="border-b border-stone-200 px-4 py-5 sm:px-6 sm:py-6 lg:border-b-0 lg:border-r">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
            <CategoryBadge article={lead.article} />
            <span
              className={`rounded border px-1.5 py-0.5 font-serif font-bold ${IMPORTANCE_STYLE[lead.recommendable ? lead.importance : 'routine']}`}
              title={lead.recommendable ? undefined : '证据可信度低：仅展示，不进入推荐位'}
            >
              {lead.recommendable ? lead.importanceLabel : '待核验'}
            </span>
            <span
              className="rounded border border-stone-300 bg-white px-1.5 py-0.5 font-serif font-bold text-stone-700"
              title={lead.evidenceTierNote}
            >
              {lead.evidenceTierLabel}
            </span>
            <span
              className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-serif font-bold text-sky-900"
              title={`证据可信度与重要性分开计分：${lead.credibility.reason}`}
            >
              {lead.credibility.labelText} · {lead.credibility.score}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock3 className="h-3 w-3" />
              {formatArticleTime(lead.article)}
            </span>
            <span>{lead.brief.independentSourceCount} 个独立来源</span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-stone-600">
            <span className="font-serif font-bold text-stone-500">入选依据</span>
            {lead.reasons.map((reason) => (
              <span key={reason} className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5">
                {reason}
              </span>
            ))}
          </div>

          <div className="mt-2 rounded-lg border border-stone-200 bg-[#FAF9F6] px-2.5 py-2 text-[10px] leading-relaxed text-stone-600">
            <div>
              <span className="font-serif font-bold text-stone-500">来源归属：</span>
              {leadAttribution.chainText}
              {leadAttribution.reportUrl && (
                <a
                  href={leadAttribution.reportUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-1 text-[#0284C7] hover:underline"
                >
                  报道原文 ↗
                </a>
              )}
            </div>
            {lead.caveats.length > 0 && (
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <span className="font-serif font-bold text-amber-800">待核验：</span>
                {lead.caveats.map((caveat) => (
                  <span key={caveat} className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-amber-900">
                    {caveat}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="mt-2 rounded-lg border border-stone-200 bg-white px-2.5 py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <span className="font-serif text-[10px] font-bold text-stone-500">
                关键证据 · 事件内 {lead.bundle.articles.length} 篇，按发布时间
              </span>
              {onOpenEvent && (
                <button
                  type="button"
                  onClick={() => onOpenEvent(lead.bundle.event.id)}
                  className="text-[10px] font-serif font-bold text-sky-700 underline decoration-dotted underline-offset-2 hover:text-sky-900"
                >
                  看完整证据链 →
                </button>
              )}
            </div>
            <ul className="mt-1 space-y-0.5">
              {[...lead.bundle.articles]
                .sort((left, right) => articleSortTime(right) - articleSortTime(left))
                .slice(0, 2)
                .map((article) => (
                  <li key={article.id} className="line-clamp-1 text-[11px] leading-relaxed text-stone-700">
                    <span className="font-mono text-stone-400">{formatArticleTime(article)}</span>
                    <span className="mx-1 text-stone-300">·</span>
                    <span className="font-serif font-bold text-stone-500">{article.sourceName || '未知来源'}：</span>
                    <button
                      type="button"
                      onClick={() => onSelectArticle(article)}
                      className="text-left underline decoration-dotted underline-offset-2 hover:text-[#E3120B]"
                    >
                      {article.title}
                    </button>
                  </li>
                ))}
            </ul>
            {lead.caveats.length > 0 && (
              <p className="mt-1 text-[10px] leading-relaxed text-amber-800">
                其中待核验：{lead.caveats.slice(0, 2).join('；')}
              </p>
            )}
          </div>

          <details className="mt-2 text-[10px] text-stone-600">
            <summary className="cursor-pointer font-serif font-bold text-stone-500">
              查看分项得分（{lead.score} 分）
            </summary>
            <div className="mt-1.5 space-y-1 rounded-lg border border-stone-200 bg-stone-50 p-2">
              {lead.scoreBreakdown.items.length === 0 ? (
                <div className="text-stone-400">本次没有可加分的信号。</div>
              ) : (
                lead.scoreBreakdown.items.map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-2">
                    <span className="text-stone-600">{item.label}</span>
                    <span className="font-mono text-stone-800">
                      +{item.points}
                      {lead.scoreBreakdown.rawTotal > 0
                        ? ` · 占 ${Math.round((item.points / lead.scoreBreakdown.rawTotal) * 100)}%`
                        : ''}
                    </span>
                  </div>
                ))
              )}
              <div className="border-t border-stone-200 pt-1 text-stone-500">
                封顶前合计 {lead.scoreBreakdown.rawTotal} → 最终 {lead.scoreBreakdown.total} 分
                {lead.scoreBreakdown.capped === 'total'
                  ? '（触达总分封顶）'
                  : lead.scoreBreakdown.capped === 'noMaterial'
                    ? '（无实质信号，按上限收敛）'
                    : lead.scoreBreakdown.capped === 'rssOnly'
                      ? '（仅 RSS 摘要，按摘要上限收敛，不进入「值得关注」）'
                      : ''}
                。占比按封顶前合计计算，可能不等于最终分占比。
              </div>
            </div>
          </details>

          <button
            type="button"
            onClick={() => onSelectArticle(lead.article)}
            className="mt-3 block w-full text-left"
          >
            <h2 className="text-xl font-serif font-black leading-snug text-stone-950 transition-colors hover:text-[#E3120B] sm:text-2xl">
              {lead.article.title}
            </h2>
          </button>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-stone-500">
            <span>事件档案：{lead.bundle.articles.length} 篇报道</span>
            <span>· 首次出现 {formatEventDay(lead.bundle.event.firstSeenAt)}</span>
            <span>· 最近更新 {formatArticleTime(lead.article)}</span>
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <div className="rounded-lg border border-stone-200 bg-stone-50 p-3.5">
              <p className="text-[10px] font-serif font-bold text-stone-500">发生了什么</p>
              <p className="mt-1 text-sm font-serif leading-relaxed text-stone-900">
                {lead.brief.whatChanged}
              </p>
            </div>
            <div className="rounded-lg border border-stone-200 bg-[#FAF8F5] p-3.5">
              <p className="text-[10px] font-serif font-bold text-stone-500">
                为什么值得关注
                {!lead.brief.aiGenerated.whyItMatters && (
                  <span
                    className="ml-1.5 font-mono font-normal text-stone-400"
                    title="这一段由分类、标签与来源规则拼装，不是模型给出的判断；生成深度解读后会被替换"
                  >
                    · 规则提示，非 AI 结论
                  </span>
                )}
              </p>
              <p className={`mt-1 text-sm leading-relaxed ${
                lead.brief.aiGenerated.whyItMatters ? 'text-stone-800' : 'text-stone-500'
              }`}>
                {lead.brief.whyItMatters}
              </p>
            </div>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="border-l-2 border-amber-400 pl-3">
              <p className="text-[10px] font-serif font-bold text-amber-800">
                对你的影响
                {!lead.brief.aiGenerated.impact && (
                  <span className="ml-1.5 font-mono font-normal text-stone-400">· 规则提示</span>
                )}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-stone-700">{lead.brief.impact}</p>
            </div>
            <div className="border-l-2 border-sky-400 pl-3">
              <p className="text-[10px] font-serif font-bold text-sky-800">接下来看什么</p>
              <p className="mt-1 text-xs leading-relaxed text-stone-700">{lead.brief.watchNext}</p>
            </div>
          </div>

          {lead.brief.uncertainty && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-950">
              <span className="font-serif font-bold">仍待确认：</span>
              {lead.brief.uncertainty}
            </p>
          )}

          <div className="mt-2.5">
            <SignalFeedbackBar signalKey={`event:${lead.bundle.event.id}`} />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openDeep(lead.article)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-serif font-bold text-white transition-colors hover:bg-[#E3120B]"
            >
              <Eye className="h-3.5 w-3.5" />
              打开详情
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            {onOpenEvent && (
              <button
                type="button"
                onClick={() => onOpenEvent(lead.bundle.event.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-serif font-bold text-stone-700 transition-colors hover:bg-stone-50"
                title="打开事件档案：与看变化、文章页读同一份事件数据"
              >
                <Layers className="h-3.5 w-3.5" />
                事件档案
              </button>
            )}
            {onStartResearch && (
              <button
                type="button"
                onClick={() => startResearch(lead.bundle, lead.brief)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3 py-2 text-xs font-serif font-bold text-emerald-900 transition-colors hover:bg-emerald-100"
                title="把这条变化连同事件、文章、信源和时间范围带进研究空间"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                开始研究
              </button>
            )}
            <button
              type="button"
              onClick={() => (leadFollowed ? onOpenChanges() : onToggleFollowEvent(lead.bundle))}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-serif font-bold transition-colors ${
                leadFollowed
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${leadFollowed ? 'fill-amber-600 text-amber-600' : ''}`} />
              {leadFollowed ? '已关注 · 查看变化' : '关注后续变化'}
            </button>
            {leadFollowed && (
              <button
                type="button"
                onClick={() => onToggleFollowEvent(lead.bundle)}
                className="px-1.5 py-2 text-[11px] font-serif font-bold text-stone-500 hover:text-red-700"
              >
                取消关注
              </button>
            )}
            {leadDismissed ? (
              <button
                type="button"
                onClick={() => {
                  toggleSignalFeedback(`event:${lead.bundle.event.id}`, 'irrelevant');
                  setDismissedEventId(null);
                }}
                className="px-1.5 py-2 text-[11px] font-serif font-bold text-stone-400 underline decoration-dotted underline-offset-2 hover:text-stone-700"
                title="撤回「暂不关注」"
              >
                已暂不关注 · 撤回
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  toggleSignalFeedback(`event:${lead.bundle.event.id}`, 'irrelevant');
                  setDismissedEventId(lead.bundle.event.id);
                }}
                className="px-1.5 py-2 text-[11px] font-serif font-bold text-stone-500 hover:text-stone-800"
                title="记下「这条暂时不用研究」，并标记为不相关（只保存在本机）"
              >
                暂不关注
              </button>
            )}
            {lead.article.sourceUrl && (
              <a
                href={lead.article.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-serif font-bold text-stone-700 transition-colors hover:bg-stone-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                查看原文
              </a>
            )}
          </div>
        </article>

        <div className="divide-y divide-stone-200">
          {rest.map((item, index) => (
            <div
              key={item.bundle.event.id}
              className="group flex items-start gap-3 px-4 py-4 transition-colors hover:bg-stone-50 sm:px-5"
            >
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded bg-stone-900 font-mono text-[11px] font-bold text-white">
                {index + 2}
              </span>
              <button
                type="button"
                onClick={() => onSelectArticle(item.article)}
                className="min-w-0 flex-1 text-left"
              >
                <span className="flex flex-wrap items-center gap-1.5 text-[10px] text-stone-500">
                  <CategoryBadge article={item.article} />
                  <span
                    className={`rounded border px-1.5 py-0.5 font-serif font-bold ${IMPORTANCE_STYLE[item.importance]}`}
                  >
                    {item.importanceLabel}
                  </span>
                  <span
                    className="rounded border border-stone-300 bg-white px-1.5 py-0.5 text-stone-700"
                    title={item.evidenceTierNote}
                  >
                    {item.evidenceTierLabel}
                  </span>
                  <span className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-sky-900" title={`证据可信度 ${item.credibility.score}：${item.credibility.reason}`}>
                    {item.credibility.labelText}
                  </span>
                  <span>{formatArticleTime(item.article)}</span>
                </span>
                <span className="mt-1.5 block font-serif text-sm font-bold leading-snug text-stone-900 group-hover:text-[#E3120B]">
                  {item.article.title}
                </span>
                <span className="mt-1 block line-clamp-2 text-[11px] leading-relaxed text-stone-600">
                  {!item.brief.aiGenerated.whyItMatters && (
                    <span
                      className="mr-1 font-mono text-stone-400"
                      title="由分类/来源规则拼装，同批条目可能重复；生成深度解读后会被替换"
                    >
                      规则提示·
                    </span>
                  )}
                  {item.brief.whyItMatters}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-relaxed text-stone-400">
                  <span>依据：{item.reasons.slice(0, 3).join(' · ')}</span>
                  <span className="font-mono">
                    事件 {item.bundle.articles.length} 篇 · 首见 {formatEventDay(item.bundle.event.firstSeenAt)}
                  </span>
                </span>
              </button>
              <span className="flex shrink-0 flex-col items-end gap-1.5">
                <ChevronRight className="h-4 w-4 text-stone-400 transition-transform group-hover:translate-x-0.5 group-hover:text-stone-800" />
                {onOpenEvent && (
                  <button
                    type="button"
                    onClick={() => onOpenEvent(item.bundle.event.id)}
                    className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-1.5 py-0.5 text-[10px] font-serif font-bold text-stone-600 hover:border-stone-800 hover:text-stone-900"
                    title="打开事件档案：报道清单、变化时间线与用户判断"
                  >
                    <Layers className="h-3 w-3" />
                    事件档案
                  </button>
                )}
                {onStartResearch && (
                  <button
                    type="button"
                    onClick={() => startResearch(item.bundle, item.brief)}
                    className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-serif font-bold text-emerald-900 hover:border-emerald-600"
                    title="把这条更新连同证据带进研究空间"
                  >
                    <FlaskConical className="h-3 w-3" />
                    研究
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      </div>
        </div>
      </details>
    </section>
  );
};

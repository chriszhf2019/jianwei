import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCheck,
  ChevronDown,
  Clock3,
  Eye,
  EyeOff,
  FileSearch,
  Newspaper,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Target,
} from 'lucide-react';
import type {
  DecisionPacket,
  EventRecord,
  FollowedEvent,
  NewsArticle,
  PersonalJudgment,
  PredictionContract,
  WatchlistItem,
} from '../../types';
import { useLocalState } from '../../hooks/useLocalState';
import { formatDateTimeZh } from '../../utils/dateUtils';
import {
  buildEventBundles,
  isEventChangedSince,
  relatedEventsForWatchlist,
  type EventBundle,
} from '../../utils/decisionWorkflow';
import {
  followedEventHasUpdate,
  followedEventNewArticleIds,
  followedEventNewFacts,
} from '../../utils/eventFollow';
import { logUserActivity } from '../../utils/activityTracker';
import { FeatureSummary } from '../common/FeatureSummary';
import { FollowCaseFile } from './FollowCaseFile';

interface ChangeBriefViewProps {
  articles: NewsArticle[];
  watchlists: WatchlistItem[];
  followedEvents: FollowedEvent[];
  personalJudgments: PersonalJudgment[];
  decisionPackets: DecisionPacket[];
  predictionContracts: PredictionContract[];
  onOpenEvent: (eventId: string) => void;
  onManageWatchlists: () => void;
  onOpenAllNews: () => void;
  onOpenJudgment: () => void;
  onOpenCalibration: () => void;
  onOpenContract?: (articleId: string) => void;
}

const STATE_LABELS: Record<EventRecord['state'], string> = {
  new: '新事件',
  changed: '有变化',
  stable: '已稳定',
  resolved: '已结束',
  // 落库侧的生命周期档位：成员文章还在库里，但本轮派生窗口没覆盖到 / 已静默数日。
  // 说「暂无新进展」而不是「已结束」——那不是消失，只是没人再报。
  dormant: '暂无新进展',
};

function briefHeadline(bundle: EventBundle): string {
  return bundle.event.delta.newFacts[0] || bundle.event.delta.changedFacts[0] || bundle.event.summary;
}

function watchlistEventRevisionKey(bundle: EventBundle): string {
  return `${bundle.event.id}@${bundle.event.lastChangedAt}`;
}

export const ChangeBriefView: React.FC<ChangeBriefViewProps> = ({
  articles,
  watchlists,
  followedEvents,
  personalJudgments,
  decisionPackets,
  predictionContracts,
  onOpenEvent,
  onManageWatchlists,
  onOpenAllNews,
  onOpenJudgment,
  onOpenCalibration,
  onOpenContract,
}) => {
  const [lastSeen, setLastSeen] = useLocalState<string>('change-brief-last-seen', '');
  const [acknowledgedFollowedEventKeys, setAcknowledgedFollowedEventKeys] = useLocalState<string[]>(
    'change-brief-acknowledged-followed-events',
    []
  );
  const [acknowledgedWatchlistEvents, setAcknowledgedWatchlistEvents] = useLocalState<string[]>(
    'change-brief-acknowledged-events',
    []
  );
  const [irrelevantChangeRevisions, setIrrelevantChangeRevisions] = useLocalState<string[]>(
    'change-brief-irrelevant-revisions',
    []
  );
  const [expandedWatchlists, setExpandedWatchlists] = useState<string[]>([]);
  const [briefSince, setBriefSince] = useState(() => {
    const parsed = Date.parse(lastSeen);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
    return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  });

  const activeWatchlists = useMemo(
    () => watchlists.filter((item) => item.status === 'active'),
    [watchlists]
  );
  const bundles = useMemo(() => buildEventBundles(articles), [articles]);
  const bundlesById = useMemo(
    () => new Map(bundles.map((bundle) => [bundle.event.id, bundle])),
    [bundles]
  );
  const judgedEventIds = useMemo(() => {
    const eventIds = new Set(personalJudgments.map((judgment) => judgment.eventId));
    for (const packet of decisionPackets) {
      if (packet.status !== 'archived') eventIds.add(packet.primaryEventId);
    }
    const bundleByArticleId = new Map<string, EventBundle>();
    for (const bundle of bundles) {
      for (const articleId of bundle.event.articleIds) bundleByArticleId.set(articleId, bundle);
    }
    for (const contract of predictionContracts) {
      // 兼容旧契约：eventId 缺失或失效时，按成员文章找回原事件。
      const bundle = (contract.eventId ? bundlesById.get(contract.eventId) : undefined)
        || bundleByArticleId.get(contract.articleId);
      if (bundle) eventIds.add(bundle.event.id);
    }
    return eventIds;
  }, [bundles, bundlesById, decisionPackets, personalJudgments, predictionContracts]);
  const allFollowedUpdates = useMemo(
    () => followedEvents.flatMap((follow) => {
      const bundle = bundlesById.get(follow.eventId);
      if (!bundle || !followedEventHasUpdate(follow, bundle)) return [];
      return [{
        follow,
        bundle,
        newArticleIds: followedEventNewArticleIds(follow, bundle),
        newFacts: followedEventNewFacts(follow, bundle),
      }];
    }),
    [followedEvents, bundlesById]
  );
  const followedUpdateEventIds = useMemo(
    () => new Set(allFollowedUpdates.map((item) => item.bundle.event.id)),
    [allFollowedUpdates]
  );
  const acknowledgedFollowedEventKeySet = useMemo(
    () => new Set(acknowledgedFollowedEventKeys),
    [acknowledgedFollowedEventKeys]
  );
  const irrelevantChangeRevisionSet = useMemo(
    () => new Set(irrelevantChangeRevisions),
    [irrelevantChangeRevisions]
  );
  const followedUpdates = useMemo(
    () => allFollowedUpdates.filter(
      ({ bundle }) => {
        const revisionKey = watchlistEventRevisionKey(bundle);
        return !acknowledgedFollowedEventKeySet.has(revisionKey)
          && !irrelevantChangeRevisionSet.has(revisionKey);
      }
    ),
    [acknowledgedFollowedEventKeySet, allFollowedUpdates, irrelevantChangeRevisionSet]
  );
  const acknowledgedWatchlistEventKeys = useMemo(
    () => new Set(acknowledgedWatchlistEvents),
    [acknowledgedWatchlistEvents]
  );
  const groups = useMemo(
    () =>
      activeWatchlists
        .map((watchlist) => {
          const events = relatedEventsForWatchlist(watchlist, bundles).filter((bundle) =>
            isEventChangedSince(bundle.event, briefSince)
            && !followedUpdateEventIds.has(bundle.event.id)
            && !acknowledgedWatchlistEventKeys.has(watchlistEventRevisionKey(bundle))
            && !irrelevantChangeRevisionSet.has(watchlistEventRevisionKey(bundle))
          );
          return { watchlist, events };
        })
        .filter((group) => group.events.length > 0),
    [
      activeWatchlists,
      briefSince,
      bundles,
      followedUpdateEventIds,
      acknowledgedWatchlistEventKeys,
      irrelevantChangeRevisionSet,
    ]
  );

  // 已单独关注的事件优先显示在“关注事件”区，避免同一变化在工作区重复出现。
  const totalChanges = followedUpdates.length + groups.reduce((sum, group) => sum + group.events.length, 0);
  const priorityChange = followedUpdates[0]
    ? {
        bundle: followedUpdates[0].bundle,
        watchlistId: undefined as string | undefined,
        newFacts: followedUpdates[0].newFacts,
      }
    : groups[0]?.events[0]
      ? {
          bundle: groups[0].events[0],
          watchlistId: groups[0].watchlist.id,
          newFacts: [briefHeadline(groups[0].events[0])],
        }
      : null;
  const summaryLoggedRef = useRef(false);

  useEffect(() => {
    if (summaryLoggedRef.current || totalChanges === 0) return;
    summaryLoggedRef.current = true;
    logUserActivity({
      action: 'change.summary_viewed',
      metadata: {
        pendingChanges: totalChanges,
        followedUpdates: followedUpdates.length,
        watchlistGroups: groups.length,
      },
    });
  }, [followedUpdates.length, groups.length, totalChanges]);

  const appendRevisionKeys = (current: string[], additions: string[]) => (
    [...new Set([...current, ...additions])].slice(-200)
  );

  const startJudgment = (
    bundle: EventBundle,
    watchlistId?: string,
    newFacts: string[] = []
  ) => {
    logUserActivity({
      action: 'change.judgment_started',
      entityType: 'event',
      entityId: bundle.event.id,
      metadata: {
        source: 'change_brief',
        revisionKey: watchlistEventRevisionKey(bundle),
        watchlistId,
        title: bundle.event.canonicalTitle,
        newFactCount: newFacts.length,
        contradictionCount: bundle.event.delta.contradictions.length,
        missingEvidenceCount: bundle.event.delta.missingEvidence.length,
      },
    });
    onOpenEvent(bundle.event.id);
  };

  const markBriefSeen = () => {
    const now = new Date().toISOString();
    const followedKeys = allFollowedUpdates.map(({ bundle }) => watchlistEventRevisionKey(bundle));
    const watchlistKeys = groups.flatMap((group) =>
      group.events.map((bundle) => watchlistEventRevisionKey(bundle))
    );
    setLastSeen(now);
    setBriefSince(now);
    setAcknowledgedFollowedEventKeys((current) => appendRevisionKeys(current, followedKeys));
    setAcknowledgedWatchlistEvents((current) => appendRevisionKeys(current, watchlistKeys));
    logUserActivity({
      action: 'change.batch_acknowledged',
      metadata: {
        followedUpdates: followedKeys.length,
        watchlistUpdates: watchlistKeys.length,
        totalChanges,
        baselineAdvanced: false,
      },
    });
  };

  const acknowledgeWatchlistEvent = (bundle: EventBundle) => {
    const revisionKey = watchlistEventRevisionKey(bundle);
    setAcknowledgedWatchlistEvents((current) => (
      current.includes(revisionKey)
        ? current
        : appendRevisionKeys(current, [revisionKey])
    ));
    logUserActivity({
      action: 'change.item_acknowledged',
      entityType: 'event',
      entityId: bundle.event.id,
      metadata: {
        source: 'watchlist',
        revisionKey,
        title: bundle.event.canonicalTitle,
        baselineAdvanced: false,
      },
    });
  };

  const acknowledgeFollowedEvent = (bundle: EventBundle) => {
    const revisionKey = watchlistEventRevisionKey(bundle);
    setAcknowledgedFollowedEventKeys((current) => (
      current.includes(revisionKey)
        ? current
        : appendRevisionKeys(current, [revisionKey])
    ));
    logUserActivity({
      action: 'change.item_acknowledged',
      entityType: 'event',
      entityId: bundle.event.id,
      metadata: {
        source: 'followed_event',
        revisionKey,
        title: bundle.event.canonicalTitle,
        baselineAdvanced: false,
      },
    });
  };

  const markChangeIrrelevant = (
    bundle: EventBundle,
    source: 'watchlist' | 'followed_event',
    watchlistId?: string
  ) => {
    const revisionKey = watchlistEventRevisionKey(bundle);
    setIrrelevantChangeRevisions((current) => (
      current.includes(revisionKey)
        ? current
        : appendRevisionKeys(current, [revisionKey])
    ));
    logUserActivity({
      action: 'change.marked_irrelevant',
      entityType: 'event',
      entityId: bundle.event.id,
      metadata: {
        source,
        watchlistId,
        revisionKey,
        title: bundle.event.canonicalTitle,
        baselineAdvanced: false,
        countsAsCompletion: false,
      },
    });
  };

  const toggleWatchlistExpanded = (watchlistId: string) => {
    setExpandedWatchlists((current) => (
      current.includes(watchlistId)
        ? current.filter((id) => id !== watchlistId)
        : [...current, watchlistId]
    ));
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 font-sans space-y-6">
      <section className="border-2 border-stone-900 rounded-2xl overflow-hidden bg-white">
        <div className="bg-stone-950 text-white px-5 sm:px-7 py-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <p className="text-[12px] font-mono uppercase tracking-wider text-stone-400">看变化 · Change Brief</p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-serif font-black tracking-tight">今天有哪些变化</h1>
            <p className="mt-1.5 text-xs sm:text-sm text-stone-300 max-w-2xl leading-relaxed">
              每一项关注都可以展开案卷：先看哪些事实已被多个来源确认，再看事情往哪走（有没有反转），最后看什么会推翻当前判断。
            </p>
            <p className="mt-1 text-[12.5px] text-stone-400">
              核对并判断会打开事件证据画布；标记已读只清除本次提醒，不会推进事件版本。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {totalChanges > 0 && (
              <button
                type="button"
                onClick={markBriefSeen}
                className="flex items-center gap-1.5 rounded-lg border border-stone-600 px-3.5 py-2 text-xs font-serif font-bold text-stone-300 hover:bg-stone-800"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                全部标记已读
              </button>
            )}
            <button
              type="button"
              onClick={onManageWatchlists}
              className="flex items-center gap-1.5 rounded-lg border border-stone-600 px-3.5 py-2 text-xs font-serif font-bold text-stone-200 hover:bg-stone-800"
            >
              <Plus className="w-3.5 h-3.5" />
              管理关注
            </button>
            <button
              type="button"
              onClick={onOpenCalibration}
              title="查看历史预测的命中率、Brier 分数与认知偏差"
              className="flex items-center gap-1.5 rounded-lg border border-stone-600 px-3.5 py-2 text-xs font-serif font-bold text-stone-200 hover:bg-stone-800"
            >
              <Target className="w-3.5 h-3.5" />
              预测校准
            </button>
            <button
              type="button"
              onClick={() => {
                if (priorityChange) {
                  startJudgment(
                    priorityChange.bundle,
                    priorityChange.watchlistId,
                    priorityChange.newFacts
                  );
                } else {
                  onOpenJudgment();
                }
              }}
              title={priorityChange ? '打开首要变化的事件证据，再形成判断' : '进入判断工作台'}
              className="px-3.5 py-2 rounded-lg bg-[#E3120B] text-white hover:bg-red-700 text-xs font-serif font-bold flex items-center gap-1.5"
            >
              进入做判断
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-5 border-t border-stone-800 bg-stone-900 text-white">
          <div className="px-4 py-3 border-r border-stone-800">
            <span className="text-[12px] text-stone-400 block">关注对象</span>
            <span className="text-lg font-mono font-bold">{activeWatchlists.length}</span>
          </div>
          <div className="px-4 py-3 border-r border-stone-800">
            <span className="text-[12px] text-stone-400 block">关注事件</span>
            <span className="text-lg font-mono font-bold">{followedEvents.length}</span>
          </div>
          <div className="px-4 py-3 border-r border-stone-800">
            <span className="text-[12px] text-stone-400 block">待核对变化</span>
            <span className="text-lg font-mono font-bold text-amber-300">{totalChanges}</span>
          </div>
          <div className="px-4 py-3 border-r border-stone-800">
            <span className="text-[12px] text-stone-400 block">语料事件</span>
            <span className="text-lg font-mono font-bold">{bundles.length}</span>
          </div>
          <div className="px-4 py-3">
            <span className="text-[12px] text-stone-400 block">对比起点</span>
            <span className="text-xs font-mono font-bold">
              {formatDateTimeZh(briefSince, '尚未确认')}
            </span>
          </div>
        </div>
      </section>

      <FeatureSummary featureId="changes" compact />

      {activeWatchlists.length === 0 && followedEvents.length === 0 ? (
        <section className="border border-stone-300 rounded-2xl bg-white py-12 px-6 text-center">
          <Target className="w-8 h-8 text-[#E3120B] mx-auto" />
          <h2 className="mt-3 text-lg font-serif font-black text-stone-950">先看今日重点，再建立关注</h2>
          <p className="mt-1 text-sm text-stone-500 max-w-xl mx-auto">
            从具体新闻中确认你想持续追踪的人、公司或议题，系统才能区分重要变化与普通更新。
            {articles.length > 0 && ` 当前已有 ${articles.length} 篇语料可供判断。`}
          </p>
          <div className="mt-5 flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onOpenAllNews}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#E3120B] hover:bg-red-700 text-white text-sm font-serif font-bold inline-flex items-center justify-center gap-2"
            >
              <Newspaper className="w-4 h-4" />
              先看今日新闻
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onManageWatchlists}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 text-sm font-serif font-bold inline-flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" />
              新建关注对象
            </button>
          </div>
        </section>
      ) : totalChanges === 0 ? (
        <section className="border border-stone-300 rounded-2xl bg-white py-12 px-6 text-center">
          <RefreshCw className="w-8 h-8 text-stone-400 mx-auto" />
          <h2 className="mt-3 text-lg font-serif font-black text-stone-950">自上次确认已读以来暂无新变化</h2>
          <p className="mt-1 text-sm text-stone-500 max-w-xl mx-auto">
            可以查看全部新闻继续探索，或在事件页关注后续变化。
          </p>
          <button
            type="button"
            onClick={onOpenAllNews}
            className="mt-4 px-4 py-2 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-sm font-serif font-bold text-stone-800 inline-flex items-center gap-2"
          >
            <Newspaper className="w-4 h-4" />
            查看今日新闻
          </button>
        </section>
      ) : (
        <div className="space-y-5">
          {followedUpdates.length > 0 && (
            <section className="border-2 border-stone-800 rounded-2xl bg-white overflow-hidden">
              <div className="px-5 sm:px-6 py-3.5 border-b border-stone-200 bg-stone-50 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Eye className="w-4 h-4 text-emerald-700 shrink-0" />
                  <h2 className="font-serif font-black text-base text-stone-950">你关注的事件有更新</h2>
                </div>
                <span className="rounded bg-emerald-900 px-1.5 py-0.5 text-[12px] font-mono text-white">
                  {followedUpdates.length} 项
                </span>
              </div>
              <div className="divide-y divide-stone-200">
                {followedUpdates.map(({ follow, bundle, newArticleIds, newFacts }) => (
                  <div key={follow.eventId} className="px-5 sm:px-6 py-4">
                    <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => startJudgment(bundle, undefined, newFacts)}
                        className="min-w-0 flex-1 text-left group"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-[12px] text-stone-500">
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono font-bold text-amber-900">
                            {STATE_LABELS[bundle.event.state]}
                          </span>
                          <span>{newArticleIds.length} 篇新增来源</span>
                          <span>·</span>
                          <span>{formatDateTimeZh(bundle.event.lastChangedAt, '更新时间未知')}</span>
                        </div>
                        <h3 className="mt-1.5 text-sm sm:text-base font-serif font-bold text-stone-950 group-hover:text-[#E3120B]">
                          {bundle.event.canonicalTitle}
                        </h3>
                        {newFacts.length > 0 && (
                          <p className="mt-1 text-xs leading-relaxed text-stone-600 line-clamp-2">
                            新增：{newFacts.slice(0, 2).join('；')}
                          </p>
                        )}
                      </button>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => startJudgment(bundle, undefined, newFacts)}
                          className="rounded-lg bg-stone-900 px-3 py-1.5 text-[12.5px] font-serif font-bold text-white hover:bg-[#E3120B]"
                        >
                          核对并判断
                        </button>
                        <button
                          type="button"
                          onClick={() => acknowledgeFollowedEvent(bundle)}
                          title="只清除当前版本的提醒，不推进事件已读基线"
                          className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-[12.5px] font-serif font-bold text-stone-700 hover:bg-stone-50"
                        >
                          仅标记已读
                        </button>
                        <button
                          type="button"
                          onClick={() => markChangeIrrelevant(bundle, 'followed_event')}
                          title="这条变化与关注内容无关；只隐藏当前版本并记录反馈，新进展仍会再次提醒"
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-[12.5px] font-serif font-bold text-stone-500 hover:border-amber-400 hover:text-amber-800"
                        >
                          <EyeOff className="h-3 w-3" />
                          标记无关
                        </button>
                      </div>
                    </div>
                    <FollowCaseFile
                      bundle={bundle}
                      judged={judgedEventIds.has(bundle.event.id)}
                      onOpenJudgment={() => startJudgment(bundle, undefined, newFacts)}
                      onOpenContract={onOpenContract}
                      onOpenEvent={() => onOpenEvent(bundle.event.id)}
                      history={bundles}
                      onOpenRelatedEvent={onOpenEvent}
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {groups.map(({ watchlist, events }) => (
            <section key={watchlist.id} className="border-2 border-stone-800 rounded-2xl bg-white overflow-hidden">
              <div className="px-5 sm:px-6 py-3.5 border-b border-stone-200 bg-stone-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Radio className="w-4 h-4 text-[#E3120B] shrink-0" />
                  <h2 className="font-serif font-black text-base text-stone-950 truncate">{watchlist.title}</h2>
                  <span className="rounded bg-stone-900 px-1.5 py-0.5 text-[12px] font-mono text-white">
                    {events.length} 项变化
                  </span>
                </div>
                <p className="text-[12.5px] text-stone-500 line-clamp-1">{watchlist.thesis || '尚未填写关注理由'}</p>
              </div>
              <div className="divide-y divide-stone-200">
                {events.slice(0, expandedWatchlists.includes(watchlist.id) ? events.length : 3).map((bundle) => (
                  <div
                    key={bundle.event.id}
                    className="px-5 sm:px-6 py-4 hover:bg-stone-50 transition-colors"
                  >
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <button
                        type="button"
                        onClick={() => startJudgment(bundle, watchlist.id, [briefHeadline(bundle)])}
                        className="min-w-0 flex-1 text-left group"
                      >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[12px] font-mono font-bold text-amber-900">
                            {STATE_LABELS[bundle.event.state]}
                          </span>
                          <span className="text-[12px] text-stone-500 flex items-center gap-1">
                            <ShieldCheck className="w-3 h-3" />
                            {bundle.event.independentSourceCount} 个独立来源
                          </span>
                          <span className="text-[12px] text-stone-500 flex items-center gap-1">
                            <Clock3 className="w-3 h-3" />
                            {formatDateTimeZh(bundle.event.lastChangedAt, '更新时间未知')}
                          </span>
                        </div>
                        <h3 className="mt-1.5 text-sm sm:text-base font-serif font-bold text-stone-950 line-clamp-2">
                          {bundle.event.canonicalTitle}
                        </h3>
                        <p className="mt-1 text-xs text-stone-600 line-clamp-2">{briefHeadline(bundle)}</p>
                      </div>
                      </button>
                      <div className="flex shrink-0 flex-col flex-wrap items-start gap-2 sm:flex-row sm:items-center">
                        <div className="flex items-center gap-2 text-[12.5px]">
                        <span className={bundle.event.delta.contradictions.length ? 'text-red-700' : 'text-stone-500'}>
                          {bundle.event.delta.contradictions.length} 条相反证据
                        </span>
                        <span className="text-stone-300">·</span>
                        <span className={bundle.event.delta.missingEvidence.length ? 'text-amber-700' : 'text-stone-500'}>
                          {bundle.event.delta.missingEvidence.length} 个缺口
                        </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => startJudgment(bundle, watchlist.id, [briefHeadline(bundle)])}
                          className="rounded-lg bg-stone-900 px-3 py-1.5 text-[12.5px] font-serif font-bold text-white hover:bg-[#E3120B]"
                        >
                          核对并判断
                        </button>
                        <button
                          type="button"
                          onClick={() => acknowledgeWatchlistEvent(bundle)}
                          title="只清除当前版本的提醒，不推进事件已读基线"
                          className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-[12.5px] font-serif font-bold text-stone-700 hover:bg-stone-50"
                        >
                          仅标记已读
                        </button>
                        <button
                          type="button"
                          onClick={() => markChangeIrrelevant(bundle, 'watchlist', watchlist.id)}
                          title="这条变化与当前关注对象无关；只隐藏当前版本并记录反馈，新进展仍会再次提醒"
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-[12.5px] font-serif font-bold text-stone-500 hover:border-amber-400 hover:text-amber-800"
                        >
                          <EyeOff className="h-3 w-3" />
                          标记无关
                        </button>
                      </div>
                    </div>
                    <FollowCaseFile
                      bundle={bundle}
                      judged={judgedEventIds.has(bundle.event.id)}
                      onOpenJudgment={() => startJudgment(bundle, watchlist.id, [briefHeadline(bundle)])}
                      onOpenContract={onOpenContract}
                      onOpenEvent={() => onOpenEvent(bundle.event.id)}
                      history={bundles}
                      onOpenRelatedEvent={onOpenEvent}
                    />
                  </div>
                ))}
              </div>
              {events.length > 3 && (
                <div className="border-t border-stone-200 bg-stone-50 px-5 py-2.5 sm:px-6">
                  <button
                    type="button"
                    onClick={() => toggleWatchlistExpanded(watchlist.id)}
                    aria-expanded={expandedWatchlists.includes(watchlist.id)}
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-serif font-bold text-stone-700 hover:text-[#E3120B]"
                  >
                    {expandedWatchlists.includes(watchlist.id)
                      ? '收起其余变化'
                      : `查看其余 ${events.length - 3} 项变化`}
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expandedWatchlists.includes(watchlist.id) ? 'rotate-180' : ''}`} />
                  </button>
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      <div className="flex items-start gap-2 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-[12.5px] text-stone-500">
        <FileSearch className="w-4 h-4 shrink-0 text-stone-400 mt-0.5" />
        变化由事件聚类、来源相似度和发布时间派生，只代表当前订阅语料，不代表全网事实变化。
      </div>
    </div>
  );
};

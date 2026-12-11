import React, { lazy, Suspense, useState, useMemo, useEffect } from 'react';
import { 
  NewsArticle, 
  HomeReadingMode, 
  UserPersona,
  UserPersonaId,
  RadarKeyword,
  ReadingDensity,
} from '../../types';
import { apiFetch } from '../../utils/apiClient';
import type { DailyEventSummary } from '../../utils/smartBrief';
import { StandardModeFeed } from './StandardModeFeed';
import { DailyFocusSection } from './DailyFocusSection';
import { ResumeResearchStrip } from '../research/ResumeResearchStrip';
import { WorldSituationBoard } from './WorldSituationBoard';
import { TodayPanorama } from './TodayPanorama';
import { FocusProgressSection } from './FocusProgressSection';
import { NewUserGuide, readGuideDismissed } from './NewUserGuide';
import {
  UserCheck,
  ShieldCheck,
  Bookmark,
  Radio,
  Target,
  Sparkles,
  Link2,
  FileText,
  SlidersHorizontal,
  ChevronDown,
} from 'lucide-react';
import { articleSortTime, parseArticleDate, filterTodayBoardArticles } from '../../utils/articleTime';
import { NEWS_INTEREST_GROUPS, matchesNewsInterestGroups } from '../../utils/sectorTaxonomy';
import { monitorHits } from '../../utils/monitorKeywords';
import { buildEvidenceProfile, headlineSimilarity } from '../../utils/evidenceProfile';
import { buildEventBundles } from '../../utils/decisionWorkflow';
import { getArticleCanonicalCategory, CATEGORY_THEMES } from '../../utils/categoryClassifier';

const TongsuModeFeed = lazy(() =>
  import('./TongsuModeFeed').then((module) => ({ default: module.TongsuModeFeed }))
);
const DehydratedModeFeed = lazy(() =>
  import('./DehydratedModeFeed').then((module) => ({ default: module.DehydratedModeFeed }))
);
// 图表较重（recharts），放到首屏下方按需加载，不拖慢大屏与资讯流
const HomeIntelligencePanels = lazy(() =>
  import('./HomeIntelligencePanels').then((module) => ({ default: module.HomeIntelligencePanels }))
);

export type NewsSkill =
  | 'plain'
  | 'dehydrate'
  | 'interpret'
  | 'sevenw'
  | 'verdict'
  | 'trend'
  | 'risk'
  | 'timeline'
  | 'stakeholders'
  | 'corelogic'
  | 'debate'
  | 'relatednews'
  | 'enrich';

interface HomeViewProps {
  articles: NewsArticle[];
  readingMode: HomeReadingMode;
  onSelectReadingMode: (mode: HomeReadingMode) => void;
  selectedPersona: UserPersona;
  radarKeywords: RadarKeyword[];
  bookmarkedIds: string[];
  followedEventIds: string[];
  followedTags: string[];
  /** 用户设置中的兴趣领域；非空时首页默认进入「我的领域」。 */
  interestGroups: string[];
  onSelectArticle: (article: NewsArticle) => void;
  onSelectArticleWithTab?: (article: NewsArticle, tab?: import('../../types').CognitiveDetailTab) => void;
  onToggleBookmark: (articleId: string) => void;
  onToggleFollowEvent: (bundle: import('../../utils/decisionWorkflow').EventBundle) => void;
  onOpenChanges: () => void;
  /** 从首页直接打开事件档案（与看变化、事件档案读同一份事件数据） */
  onOpenEvent?: (eventId: string) => void;
  /** 打开情报中心的来源与处理队列（首页规则诊断里的缺口数字可点进这里补正文） */
  onOpenProcessing?: () => void;
  /** 打开情报中心（兼容旧入口；首页本身已是情报中心后一般不再使用） */
  onOpenIntelligence?: () => void;
  /** 首页大屏上的深挖入口：信号 / 来源健康 / 地区 / 推演 */
  onOpenHubSection?: (section: 'signals' | 'sources' | 'regions' | 'advisor') => void;
  /** 图表里点文章：按 id 或标题打开（与情报中心同一套解析） */
  onOpenArticleReference?: (reference: { id?: string; title?: string }) => void;
  onToggleFollowTag: (tag: string) => void;
  /** 技能型单项生成：sevenw=7W事件模型 / trend=趋势情景 / risk=风险审稿；成功返回更新后文章，失败返回 null */
  onRunSkill?: (skill: NewsSkill, article: NewsArticle) => Promise<NewsArticle | null>;
  onRemoveRadar?: (id: string) => void;
  onOpenAudioBriefing: () => void;
  onOpenAddRadar: () => void;
  onOpenTermExplain: (term: string) => void;
  onOpenSettings?: () => void;
  onOpenShareCard?: (article: NewsArticle) => void;
  /** 打开「分析外部文章」：提交站外链接 / 正文 */
  onOpenAnalyze?: () => void;
  /** 打开「地区情报」页（当日全球地区热点） */
  onOpenRegion?: () => void;
  readingDensity?: ReadingDensity;
  /** 从今日变化直接开始研究：把事件、证据、信源和时间范围带进研究空间 */
  onStartResearch?: (draft: import('../../utils/researchCase').ResearchCaseDraft) => void;
  /** 语料是否已经载入；未载入时不把空列表误说成「没有数据」 */
  corpusReady?: boolean;
  /** 访客只拿到少量文章；登录与限额提示由全局访客条负责，这里只补充本机保存说明 */
  isGuest?: boolean;
  /** 从首页回到研究空间继续上次研究 */
  onOpenResearchSpace?: () => void;
  /** 新用户引导：切换认知透镜 */
  onSelectPersona?: (id: UserPersonaId) => void;
  /** 新用户引导：直接添加快捷关注词 */
  onAddRadar?: (keyword: RadarKeyword) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  articles,
  readingMode,
  onSelectReadingMode,
  selectedPersona,
  radarKeywords,
  bookmarkedIds,
  followedEventIds,
  followedTags,
  interestGroups,
  onSelectArticle,
  onSelectArticleWithTab,
  onToggleBookmark,
  onToggleFollowEvent,
  onOpenChanges,
  onOpenEvent,
  onOpenProcessing,
  onOpenIntelligence,
  onOpenHubSection,
  onOpenArticleReference,
  onToggleFollowTag,
  onRunSkill,
  onRemoveRadar,
  onOpenAudioBriefing,
  onOpenAddRadar,
  onOpenTermExplain,
  onOpenSettings,
  onOpenShareCard,
  onOpenAnalyze,
  onOpenRegion,
  readingDensity = 'comfortable',
  onStartResearch,
  corpusReady = true,
  isGuest = false,
  onOpenResearchSpace,
  onSelectPersona,
  onAddRadar,
}) => {

  // 首页事件概览直接读事件库（与事件档案同一份数据）；拿不到时组件内部退回本地聚类。
  const [eventOverview, setEventOverview] = useState<DailyEventSummary | null>(null);
  const [guideDismissed, setGuideDismissed] = useState(() => readGuideDismissed());
  const [showFullWorkbench, setShowFullWorkbench] = useState(false);
  const hasPersonalFocus =
    radarKeywords.length > 0 || followedTags.length > 0 || followedEventIds.length > 0;
  const showNewUserGuide = Boolean(onSelectPersona && onAddRadar) && !guideDismissed;
  const keepHomeLean = showNewUserGuide || (!hasPersonalFocus && !showFullWorkbench);
  useEffect(() => {
    let alive = true;
    apiFetch('/api/events/summary?days=7')
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!alive || !body?.ok || !Array.isArray(body.trend)) return;
        setEventOverview({
          totalEvents: Number(body.totalEvents || 0),
          newEvents: Number(body.newEvents || 0),
          changedEvents: Number(body.changedEvents || 0),
          windowDays: Number(body.windowDays || 7),
          todayNew: Number(body.todayNew || 0),
          coverageStart: body.coverageStart ? String(body.coverageStart) : undefined,
          trend: body.trend.map((point: any) => {
            const date = String(point?.date || '');
            return {
              date,
              label: `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`,
              count: Number(point?.count || 0),
            };
          }),
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const [selectedCategory, setSelectedCategory] = useState<string>(() =>
    interestGroups.length > 0 ? '我的领域' : '全部'
  );
  const [selectedRadarFilter, setSelectedRadarFilter] = useState<string | null>(null);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  // 注：每条当日新闻都可深度解读（点开详情即由 /api/enrich 生成），故不再提供
  // “深度解读/外部信源”筛选口径——解析状态用卡片徽标体现（见 StandardModeFeed）。
  // 分页：每次展示 20 条，底部“再看 20 条”继续
  const [visibleCount, setVisibleCount] = useState(20);
  const PAGE_SIZE = 20;
  const interestSignature = interestGroups.join('|');

  useEffect(() => {
    setSelectedCategory((current) => {
      if (interestGroups.length > 0) {
        return current === '全部' || current === '外部信源' ? '我的领域' : current;
      }
      return current === '我的领域' ? '全部' : current;
    });
  }, [interestSignature]);

  // —— 当日看板：今日发布 + 今日同步入库的外部条目；不足也不回退近 30 天 ——
  // 赛道热度、语气、词频等聚合不在这里算了：统一由情报中心按同一口径展示，首页不再重复计算。
  const { todayList, dayStartTs } = useMemo(() => {
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return {
      todayList: filterTodayBoardArticles(articles),
      dayStartTs: dayStart,
    };
  }, [articles]);

  const interestNames = useMemo(
    () => NEWS_INTEREST_GROUPS.filter((group) => interestGroups.includes(group.id)).map((group) => group.name),
    [interestSignature]
  );

  const categories = useMemo(() => {
    const topic = [
      ...(interestGroups.length > 0 ? ['我的领域'] : []),
      '全部',
      '关注',
      '影响我',
      'AI',
      '财经',
      '科技',
      'IT',
      '教育',
    ];
    // 有监控词时，在“关注/影响我”附近插入「监控中」筛选
    if (radarKeywords.length > 0) {
      const idx = topic.indexOf('影响我');
      if (idx >= 0) topic.splice(idx, 0, '监控中');
    }
    return {
      topic,
      evidence: ['多源印证'],
    };
  }, [interestSignature, radarKeywords]);

  const primaryCategories = categories.topic.filter((category) =>
    ['全部', '关注', '影响我', '监控中', '我的领域'].includes(category)
  );
  const advancedCategories = [
    ...categories.topic.filter((category) => !primaryCategories.includes(category)),
    ...categories.evidence,
  ];
  const advancedFilterActive = advancedCategories.includes(selectedCategory);

  // —— 当日信息流池：今日真实发布，或今日同步入库的外部稿（不静默扩到近 30 天） ——
  const todayFeed = useMemo(() => {
    return filterTodayBoardArticles(articles, dayStartTs + 12 * 3600 * 1000);
  }, [articles, dayStartTs]);

  // 近 3 日信息流池 (72 小时范围)
  const threeDayFeed = useMemo(() => {
    const threeDaysAgo = dayStartTs - 2 * 24 * 3600 * 1000;
    const nextDay = dayStartTs + 24 * 3600 * 1000;
    return articles.filter((a) => {
      const ts =
        parseArticleDate(a.publishedAt || '') ??
        parseArticleDate(a.sourceDate || '') ??
        parseArticleDate(a.date || '') ??
        0;
      return ts >= threeDaysAgo && ts < nextDay;
    });
  }, [articles, dayStartTs]);

  // 时间窗口选择（默认今日；近 3 日 / 全部需手动切换，不静默扩窗）
  const [timeHorizon, setTimeHorizon] = useState<'today' | '3d' | 'all'>('today');

  // 全库事件聚类只算一次：关注筛选与「我关注的事情」共用同一份结果
  const allEventBundles = useMemo(() => buildEventBundles(articles), [articles]);

  const followedEventArticleIds = useMemo(
    () => new Set(
      allEventBundles
        .filter((bundle) => followedEventIds.includes(bundle.event.id))
        .flatMap((bundle) => bundle.event.articleIds)
    ),
    [allEventBundles, followedEventIds]
  );

  // 当日静默检测：今日确实无任何新情报
  const isQuietDay = todayFeed.length === 0;

  // 基础底池：严格按所选时间窗；今日空则空，不自动塞近 3 日/全部
  const basePool = useMemo(() => {
    if (timeHorizon === 'today') return todayFeed;
    if (timeHorizon === '3d') return threeDayFeed;
    return articles;
  }, [timeHorizon, todayFeed, threeDayFeed, articles]);

  // 世界态势大屏按事件聚合，不用单篇——同一个事件的多篇报道只在地图上记一次。
  // 「今日」用滚动 24 小时而不是自然日：凌晨打开时不会因为刚过 0 点而空屏。
  const situationPool = useMemo(() => {
    if (timeHorizon === '3d') return threeDayFeed;
    if (timeHorizon === 'all') return articles;
    const since = Date.now() - 24 * 3600 * 1000;
    return articles.filter((article) => {
      const ts =
        parseArticleDate(article.publishedAt || '') ??
        parseArticleDate(article.sourceDate || '') ??
        parseArticleDate(article.date || '') ??
        0;
      return ts >= since;
    });
  }, [timeHorizon, threeDayFeed, articles]);
  const situationEvents = useMemo(() => buildEventBundles(situationPool), [situationPool]);

  // 当前底池命中监控词的条数（分类 pill 徽章）
  const monitorMatchCount = useMemo(
    () => basePool.filter((a) => monitorHits(a, radarKeywords).length > 0).length,
    [basePool, radarKeywords]
  );

  // Filtered list（按底池 → 分类/热词筛选 → 按真实时间倒序）
  const filteredArticles = useMemo(() => {
    return basePool
      .filter((article) => {
        // If a radar keyword is clicked in widget
        if (selectedRadarFilter) {
          const q = selectedRadarFilter.toLowerCase();
          const matchesRadar =
            article.title.toLowerCase().includes(q) ||
            article.tags.some((t) => t.toLowerCase().includes(q)) ||
            article.summary.toLowerCase().includes(q);
          if (!matchesRadar) return false;
        }

        if (selectedCategory === '监控中') {
          // 只看命中“我的监控词”的新闻
          return monitorHits(article, radarKeywords).length > 0;
        }
        if (selectedCategory === '我的领域') {
          return matchesNewsInterestGroups(article, interestGroups);
        }
        if (selectedCategory === '全部') return true;
        if (selectedCategory === '多源印证') {
          return buildEvidenceProfile(article, articles).status === 'corroborated';
        }
        if (selectedCategory === '关注') {
          if (bookmarkedIds.includes(article.id)) return true;
          if (followedEventArticleIds.has(article.id)) return true;
          const fields = [article.category, ...(article.tags || [])]
            .filter(Boolean)
            .map((value) => String(value).toLowerCase());
          return followedTags.some((tag) => {
            const normalized = tag.trim().toLowerCase();
            if (!normalized) return false;
            return fields.some((field) => field === normalized || field.includes(normalized) || normalized.includes(field));
          });
        }
        if (selectedCategory === '影响我') {
          return article.personaImpacts?.some((p) => p.personaId === selectedPersona.id);
        }

        // 核心领域规范化互斥归类：聚焦 AI、财经、科技、IT、教育五大领域
        if (
          selectedCategory === 'AI' ||
          selectedCategory === '财经' ||
          selectedCategory === '科技' ||
          selectedCategory === 'IT' ||
          selectedCategory === '教育' ||
          selectedCategory === 'AI 前沿' ||
          selectedCategory === '科技前沿' ||
          selectedCategory === '全球财经' ||
          selectedCategory === '产业纵深'
        ) {
          const canonical = getArticleCanonicalCategory(article);
          if (selectedCategory === 'AI 前沿') return canonical === 'AI';
          if (selectedCategory === '科技前沿') return canonical === '科技';
          if (selectedCategory === '全球财经') return canonical === '财经';
          if (selectedCategory === '产业纵深') return canonical === '科技';
          return canonical === selectedCategory;
        }

        // 基础精确标签/分类匹配（兼容外部动态标签）
        if (article.category === selectedCategory || (article.tags || []).includes(selectedCategory)) {
          return true;
        }

        return false;
      })
      .slice()
      .sort((a, b) => articleSortTime(b) - articleSortTime(a));
  }, [basePool, articles, selectedCategory, selectedRadarFilter, followedTags, bookmarkedIds, followedEventArticleIds, selectedPersona, radarKeywords, interestGroups]);

  // 分类/关键词/时间跨度变化时，分页回到第一页
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [selectedCategory, selectedRadarFilter, radarKeywords, timeHorizon]);

  // 分页后的列表（三模式共用，底部“再看 20 条”）
  const displayFeed = useMemo(() => filteredArticles.slice(0, visibleCount), [filteredArticles, visibleCount]);

  const categoryCountsMap = useMemo(() => {
    const counts: Record<string, number> = {
      '全部': basePool.length,
      '多源印证': basePool.filter((a) => buildEvidenceProfile(a, articles).status === 'corroborated').length,
    };
    for (const c of ['AI', '财经', '科技', 'IT', '教育']) {
      counts[c] = basePool.filter((a) => getArticleCanonicalCategory(a) === c).length;
    }
    if (interestGroups.length > 0) {
      counts['我的领域'] = basePool.filter((a) => matchesNewsInterestGroups(a, interestGroups)).length;
    }
    counts['关注'] = basePool.filter((a) => {
      if (bookmarkedIds.includes(a.id)) return true;
      if (followedEventArticleIds.has(a.id)) return true;
      const fields = [a.category, ...(a.tags || [])].filter(Boolean).map((v) => String(v).toLowerCase());
      return followedTags.some((tag) => {
        const norm = tag.trim().toLowerCase();
        return norm && fields.some((f) => f === norm || f.includes(norm) || norm.includes(f));
      });
    }).length;
    return counts;
  }, [basePool, articles, interestGroups, bookmarkedIds, followedEventArticleIds, followedTags]);

  // 多源印证下钻：列出参与印证的具体来源、同题文章与匹配依据
  const corroboratedDetails = useMemo(() => {
    if (selectedCategory !== '多源印证') return [];
    return basePool
      .filter((article) => buildEvidenceProfile(article, articles).status === 'corroborated')
      .slice(0, 8)
      .map((article) => {
        const profile = buildEvidenceProfile(article, articles);
        const baseTime = articleSortTime(article);
        const partners = profile.corroboratingArticleIds
          .map((id) => articles.find((item) => item.id === id))
          .filter((item): item is NewsArticle => Boolean(item))
          .slice(0, 5)
          .map((item) => ({
            id: item.id,
            title: item.title,
            sourceName: item.sourceName,
            similarity: Math.round(headlineSimilarity(article.title, item.title) * 100),
            deltaHours:
              baseTime && articleSortTime(item)
                ? Math.round(Math.abs(baseTime - articleSortTime(item)) / (60 * 60 * 1000))
                : null,
          }));
        return {
          id: article.id,
          title: article.title,
          sourceNames: profile.sourceNames,
          partners,
          occurrenceOnly: partners.length === 0 && profile.occurrenceCount >= 2,
        };
      });
  }, [basePool, articles, selectedCategory]);

  const renderFilterButton = (cat: string, onSelected?: () => void) => {
    const isSelected = selectedCategory === cat;
    const isAffectMe = cat === '影响我';
    const isMonitor = cat === '监控中';
    const isEvidence = cat === '多源印证';

    return (
      <button
        key={cat}
        onClick={() => {
          setSelectedCategory(cat);
          onSelected?.();
        }}
        title={
          isMonitor
            ? `只看命中我监控词的当前范围新闻（共 ${monitorMatchCount} 条）`
            : isEvidence
              ? '证据筛选：仅展示多独立信源交叉印证的情报（多来源不等于事实为真）'
              : cat in CATEGORY_THEMES
                ? `${cat}：${CATEGORY_THEMES[cat as keyof typeof CATEGORY_THEMES].desc}`
                : cat === '关注'
                  ? '关注筛选：关注标签、已收藏文章与已关注事件中的报道'
                  : cat === '我的领域'
                    ? `按设置中的兴趣领域筛选：${interestNames.join('、') || '未设置'}`
                    : undefined
        }
        className={`px-3 py-1.5 rounded-xl text-xs font-serif whitespace-nowrap transition-all flex items-center space-x-1.5 cursor-pointer shadow-2xs ${
          isSelected
            ? isEvidence
              ? 'bg-emerald-900 text-white font-bold border border-emerald-950 shadow-xs'
              : 'bg-stone-900 text-white font-bold border border-stone-950 shadow-xs'
            : isEvidence
              ? 'bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 hover:border-emerald-300 font-medium'
              : isAffectMe
                ? 'bg-white hover:bg-red-50 text-stone-800 border border-stone-200 hover:border-red-200 font-medium'
                : 'bg-white hover:bg-stone-100 text-stone-700 hover:text-stone-950 border border-stone-200 hover:border-stone-300'
        }`}
      >
        {isAffectMe && <UserCheck className={`w-3.5 h-3.5 ${isSelected ? 'text-white' : 'text-[#E3120B]'}`} />}
        {isMonitor && <Radio className={`w-3.5 h-3.5 ${isSelected ? 'text-white' : 'text-amber-600'}`} />}
        {isEvidence && <ShieldCheck className={`w-3.5 h-3.5 ${isSelected ? 'text-white' : 'text-emerald-600'}`} />}
        {cat === '关注' && <Bookmark className={`w-3.5 h-3.5 ${isSelected ? 'text-white' : 'text-stone-500'}`} />}
        {cat === '我的领域' && <Target className={`w-3.5 h-3.5 ${isSelected ? 'text-white' : 'text-[#0284C7]'}`} />}

        <span>{isMonitor ? '监控中' : cat}</span>

        {isMonitor && (
          <span
            className={`text-[12px] font-mono px-1 rounded ${
              isSelected ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-900'
            }`}
          >
            {monitorMatchCount}
          </span>
        )}

        {isAffectMe && (
          <span className={`text-[12px] px-1.5 py-0.2 rounded-md font-mono ${
            isSelected ? 'bg-red-500 text-white' : 'bg-red-100 text-[#E3120B]'
          }`}>
            {selectedPersona.name.slice(0, 2)}
          </span>
        )}

        {!isMonitor && !isAffectMe && categoryCountsMap[cat] !== undefined && (
          <span
            className={`text-[12px] font-mono px-1.5 py-0.2 rounded-md ${
              isSelected ? 'bg-white/20 text-white' : 'bg-stone-100 text-stone-600'
            }`}
          >
            {categoryCountsMap[cat]}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className={`max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 font-sans ${readingDensity === 'compact' ? 'py-3' : 'py-4 sm:py-6'}`}>
          {showNewUserGuide && onSelectPersona && onAddRadar && (
            <NewUserGuide
              selectedPersona={selectedPersona}
              radarKeywords={radarKeywords}
              followedTags={followedTags}
              followedEventIds={followedEventIds}
              isGuest={isGuest}
              onSelectPersona={onSelectPersona}
              onAddRadar={onAddRadar}
              onOpenAudioBriefing={onOpenAudioBriefing}
              onFinished={() => {
                setGuideDismissed(true);
                setShowFullWorkbench(true);
              }}
              onDismiss={() => setGuideDismissed(true)}
            />
          )}

      {articles.length === 0 && !corpusReady ? (
        <section aria-live="polite" className="mb-8 rounded-2xl border-2 border-stone-900 bg-white px-5 py-8 sm:px-8">
          <p className="text-xs font-mono tracking-wide text-stone-400">见微 · 情报中心</p>
          <h2 className="mt-1 text-xl font-serif font-black text-stone-950">正在载入今日语料…</h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-stone-600">
            正在读取已发布文章并整理今天的变化。载入完成后，这里会先给出值得研究的变化、证据和下一步。
          </p>
          <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
            <div className="h-full w-1/3 animate-pulse rounded-full bg-[#E3120B]" />
          </div>
        </section>
      ) : articles.length === 0 ? (
        <section className="mb-8 rounded-2xl border-2 border-stone-900 bg-[#FAF8F5] overflow-hidden">
          <div className="bg-stone-900 text-stone-100 px-6 py-5 sm:px-8">
            <p className="text-xs font-mono tracking-wide text-stone-400 mb-1">见微 · 单篇分析</p>
            <h2 className="text-2xl sm:text-3xl font-serif font-black tracking-tight">分析外部文章</h2>
            <p className="mt-2 text-sm text-stone-300 max-w-xl leading-relaxed">
              提交站外链接或正文，生成结构化拆解。输出是模型推断，不是已核验事实。
            </p>
          </div>
          <div className="px-6 py-6 sm:px-8 sm:py-8 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
            <div className="flex-1 space-y-2 text-sm text-stone-600">
              <div className="flex items-start gap-2">
                <Link2 className="w-4 h-4 mt-0.5 text-[#E3120B] shrink-0" />
                <span>进料：链接或正文</span>
              </div>
              <div className="flex items-start gap-2">
                <FileText className="w-4 h-4 mt-0.5 text-[#E3120B] shrink-0" />
                <span>拆解：七要素与证据线索</span>
              </div>
              <div className="flex items-start gap-2">
                <Target className="w-4 h-4 mt-0.5 text-[#E3120B] shrink-0" />
                <span>切身与复核：对照原文，不把推断当真相</span>
              </div>
            </div>
            {onOpenAnalyze && (
              <button
                type="button"
                onClick={onOpenAnalyze}
                className="shrink-0 inline-flex items-center justify-center gap-2 px-6 py-3 bg-[#E3120B] hover:bg-red-700 text-white text-sm font-serif font-bold rounded-xl shadow-sm transition-all active:scale-[0.98]"
              >
                <Sparkles className="w-4 h-4" />
                分析外部文章
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          {isGuest && (
            <p className="mb-3 rounded-lg border border-stone-300 bg-stone-50 px-3 py-1.5 text-[11.5px] leading-relaxed text-stone-600">
              提示：研究案、判断草稿和信号反馈只保存在当前浏览器，换设备不会跟随。
            </p>
          )}

          <ResumeResearchStrip
            onOpenSpace={() => onOpenResearchSpace?.()}
            onOpenEvent={onOpenEvent}
          />

          {/* 首屏先回答「今天有什么值得研究的变化」：变化卡带证据、可信度、待核验和下一步 */}
          <DailyFocusSection
            articles={todayList}
            selectedPersona={selectedPersona}
            followedEventIds={followedEventIds}
            onSelectArticle={onSelectArticle}
            onToggleFollowEvent={onToggleFollowEvent}
            onOpenChanges={onOpenChanges}
            onOpenEvent={onOpenEvent}
            onOpenProcessing={onOpenProcessing}
            eventOverview={eventOverview}
            onStartResearch={onStartResearch}
          />

          {keepHomeLean && (
            <div className="mb-5 rounded-xl border border-dashed border-stone-300 bg-white px-4 py-3 text-[12px] leading-relaxed text-stone-600">
              <p className="font-serif font-bold text-stone-900">主路径模式</p>
              <p className="mt-1">
                先看上方「今日变化」和资讯流里的一条新闻；世界态势、全景、结构图表等深度面板默认收起，避免一屏塞满。
              </p>
              <button
                type="button"
                onClick={() => setShowFullWorkbench(true)}
                className="mt-2 inline-flex items-center gap-1 rounded-lg border border-stone-900 bg-stone-950 px-3 py-1.5 text-[11.5px] font-bold text-white hover:bg-stone-800"
              >
                展开完整工作台
              </button>
            </div>
          )}

          {!keepHomeLean && (
          <>
          <WorldSituationBoard
            events={situationEvents}
            baselineEvents={allEventBundles}
            windowLabel={timeHorizon === 'today' ? '近 24 小时' : timeHorizon === '3d' ? '近 3 日' : '全库'}
            interestGroups={interestGroups}
            followedEventCount={followedEventIds.length}
            followedEventIds={followedEventIds}
            onOpenEvent={onOpenEvent}
            onSelectArticle={onSelectArticle}
            onOpenHubSection={onOpenHubSection}
          />

          {/* 全景：领域、关键词、前五件事、与过去的关联 */}
          <TodayPanorama
            bundles={situationEvents}
            history={allEventBundles}
            windowLabel={timeHorizon === 'today' ? '近 24 小时' : timeHorizon === '3d' ? '近 3 日' : '全库'}
            onOpenEvent={onOpenEvent}
          />

          {/* 第二层：我关注的事情今天有没有进展 */}
          <FocusProgressSection
            articles={articles}
            bundles={allEventBundles}
            followedEventIds={followedEventIds}
            followedTags={followedTags}
            radarKeywords={radarKeywords}
            interestGroups={interestGroups}
            onOpenEvent={onOpenEvent}
            onOpenChanges={onOpenChanges}
            onSelectArticle={onSelectArticle}
          />

          {/* 第三层：今日变化已提前到首屏，这里不再重复 */}


          {/* 第四层：指标、趋势与结构，图表直接铺在首页 */}
          <Suspense
            fallback={
              <div className="mb-6 rounded-2xl border border-stone-200 bg-white px-4 py-8 text-center text-sm text-stone-500">
                正在加载指标、趋势与结构图表…
              </div>
            }
          >
            <HomeIntelligencePanels
              articles={articles}
              onSelectArticleTitle={(title) => onOpenArticleReference?.({ title })}
              onOpenArticleById={(articleId) => onOpenArticleReference?.({ id: articleId })}
              onOpenSignals={() => onOpenHubSection?.('signals')}
              onOpenSources={() => onOpenHubSection?.('sources')}
            />
          </Suspense>
          </>
          )}
        </>
      )}

      {articles.length > 0 && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Main Content：分类筛选 + Feed */}
        <div className="lg:col-span-12 space-y-6">
          <div className="flex items-end justify-between gap-3 border-b-2 border-stone-900 pb-2">
            <h2 className="text-lg font-serif font-black text-stone-950 sm:text-xl">资讯流</h2>
            <p className="hidden text-xs text-stone-500 sm:block">
              {keepHomeLean
                ? '分层阅读提示：先扫标题与一句摘要，点进一条再展开细节。'
                : '按时间、赛道和阅读方式筛选完整信息流。'}
            </p>
          </div>

          {/* 工具条：时间窗口切换 + 当日条数说明 + 阅读模式 + 🎧 听简报 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {/* 时间范围切换器 (今日 / 近3日 / 全部) */}
              <div className="flex items-center bg-stone-100 p-0.5 rounded-lg border border-stone-200">
                <button
                  onClick={() => {
                    setTimeHorizon('today');
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`px-2.5 py-1 rounded-md font-serif font-bold transition-all ${
                    timeHorizon === 'today' ? 'bg-stone-900 text-white shadow-xs' : 'text-stone-600 hover:bg-stone-200'
                  }`}
                  title="聚焦今日发布的条目"
                >
                  今日 {todayFeed.length > 0 ? `· ${todayFeed.length}` : '(0)'}
                </button>
                <button
                  onClick={() => {
                    setTimeHorizon('3d');
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`px-2.5 py-1 rounded-md font-serif font-bold transition-all ${
                    timeHorizon === '3d' ? 'bg-stone-900 text-white shadow-xs' : 'text-stone-600 hover:bg-stone-200'
                  }`}
                  title="查看近 3 日发布的情报"
                >
                  近3日 · {threeDayFeed.length}
                </button>
                <button
                  onClick={() => {
                    setTimeHorizon('all');
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`px-2.5 py-1 rounded-md font-serif font-bold transition-all ${
                    timeHorizon === 'all' ? 'bg-stone-900 text-white shadow-xs' : 'text-stone-600 hover:bg-stone-200'
                  }`}
                  title={`当前已载入 ${articles.length} 条（单次最多载入 500 条，不自动翻页）；全库篇数见「结构分析 → 查来源」的服务端快照`}
                >
                  全部 · {articles.length}
                </button>
              </div>

              {timeHorizon === 'all' && (
                <span className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 font-serif text-[12px] text-stone-500">
                  当前列表 = 已载入 {articles.length} 条（单次最多 500，不自动翻页），不是全库；全库总数见「结构分析 → 查来源」。
                </span>
              )}

              {/* 今日空窗说明：不静默扩窗，可手动切近 3 日 / 全部，或去情报中心看最近 */}
              {isQuietDay && timeHorizon === 'today' && (
                <span className="text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md font-serif text-[12.5px]">
                  今日暂无新情报 · 可切「近 3 日」或去情报中心看最近；服务启动后会自动同步信源
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {/* 阅读模式（标准/通俗/脱水） */}
              <div className="flex items-center bg-stone-100 p-0.5 rounded-lg border border-stone-200">
                {(
                  [
                    { id: 'standard', label: '标准', title: '完整信息·无噪解读' },
                    { id: 'tongsu', label: '通俗', title: '大白话·比喻·零门槛（小白模式）' },
                    { id: 'dehydrated', label: '脱水', title: '30 秒要点·纯干货' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    title={m.title}
                    onClick={() => onSelectReadingMode(m.id)}
                    className={`px-2.5 py-1 rounded-md font-serif font-bold transition-all ${
                      readingMode === m.id ? 'bg-stone-900 text-white shadow-xs' : 'text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <button
                onClick={onOpenAudioBriefing}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-stone-950 font-serif font-bold rounded-lg border border-amber-600/50 transition-all"
                title="听今日简报（浏览器朗读，非云端 TTS）"
              >
                🎧 听简报
              </button>
            </div>
          </div>

          {/* 精炼统一的分类与证据核验工具栏 */}
          <div id="home-news-feed" className="flex items-center gap-2 border-b border-stone-200 py-1 scroll-mt-4">
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto no-scrollbar">
              {primaryCategories.map((category) =>
                renderFilterButton(category, () => setShowAdvancedFilters(false))
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowAdvancedFilters((visible) => !visible)}
              aria-expanded={showAdvancedFilters}
              className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-serif font-bold transition-colors sm:min-h-0 sm:px-3 ${
                showAdvancedFilters || advancedFilterActive
                  ? 'bg-stone-900 text-white border-stone-950'
                  : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-100'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="sm:hidden">{advancedFilterActive ? '已筛选' : '筛选'}</span>
              <span className="hidden sm:inline">{advancedFilterActive ? selectedCategory : '主题与核验'}</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAdvancedFilters ? 'rotate-180' : ''}`} />
            </button>
          </div>

          {showAdvancedFilters && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 p-2.5">
              {advancedCategories.map((category) =>
                renderFilterButton(category, () => setShowAdvancedFilters(false))
              )}
            </div>
          )}

          {selectedCategory === '我的领域' && (
            <div className="bg-sky-50/80 border border-sky-200 rounded-xl p-3.5 text-xs text-sky-950 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2">
                <Target className="w-4 h-4 text-[#0284C7] shrink-0" />
                <span>
                  当前按兴趣领域筛选：<strong>{interestNames.join('、') || '未设置'}</strong>。
                  领域由赛道关键词匹配，新闻可同时属于多个领域。
                </span>
              </div>
              {onOpenSettings && (
                <button
                  onClick={onOpenSettings}
                  className="underline underline-offset-2 hover:text-sky-700 font-bold"
                >
                  修改兴趣领域
                </button>
              )}
            </div>
          )}

          {selectedCategory === '关注' && (
            <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2">
                <Bookmark className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  关注范围 = 关注标签 <strong>{followedTags.join('、') || '（尚未设置）'}</strong> + 已收藏文章 + 已关注事件中的报道。
                </span>
              </div>
              {onOpenSettings && (
                <button
                  onClick={onOpenSettings}
                  className="underline underline-offset-2 hover:text-emerald-700 font-bold"
                >
                  去设置关注标签
                </button>
              )}
            </div>
          )}

          {/* 多源印证口径常驻说明：避免把「多来源」误读为「事实已核验」 */}
          {selectedCategory === '多源印证' && (
            <details className="bg-emerald-50/80 border border-emerald-200 rounded-xl text-xs text-emerald-950 group">
              <summary className="p-3.5 flex items-start gap-2 cursor-pointer list-none">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>
                  多源印证 = 不同发布方对同一事件出现高度相似报道（按标题、摘要与正文规则匹配），
                  当前命中 <strong>{categoryCountsMap['多源印证'] ?? 0}</strong> 条。
                  它只说明报道在扩散，<strong>不等于事实为真</strong>；单源条目不计入此类。
                  <span className="ml-2 underline decoration-dotted underline-offset-2 text-emerald-800 font-bold whitespace-nowrap">
                    查看来源清单与匹配依据
                  </span>
                </span>
              </summary>
              <div className="border-t border-emerald-200 px-3.5 pb-3.5 pt-2.5 space-y-3">
                <p className="text-[12px] text-emerald-800">
                  匹配规则：标题二元组相似度 ≥ 46%，发布时间相差 7 天以内，且来源集团不同；同一集团内转载不计独立来源。
                </p>
                {corroboratedDetails.length === 0 ? (
                  <p className="text-[12.5px] text-emerald-800">当前口径下暂无可展开的印证条目。</p>
                ) : (
                  <div className="space-y-2">
                    {corroboratedDetails.map((event) => (
                      <div key={event.id} className="rounded-lg border border-emerald-200 bg-white/70 p-2.5 space-y-1">
                        <div className="font-serif font-bold text-emerald-950 line-clamp-2">{event.title}</div>
                        <div className="text-[12px] text-emerald-800">
                          独立来源：{event.sourceNames.length > 0 ? event.sourceNames.join(' · ') : '未登记'}
                        </div>
                        {event.partners.length > 0 ? (
                          <div className="space-y-0.5">
                            {event.partners.map((partner) => (
                              <div key={partner.id} className="text-[12px] text-emerald-900/90">
                                ↳ {partner.sourceName || '未知来源'} · 标题相似度 {partner.similarity}%
                                {partner.deltaHours !== null ? ` · 时间差 ${partner.deltaHours}h` : ''} — {partner.title}
                              </div>
                            ))}
                          </div>
                        ) : event.occurrenceOnly ? (
                          <div className="text-[12px] text-emerald-800">
                            该条多源来自同稿转载记录（{event.sourceNames.length} 个来源），当前语料无同题文章可逐条对比。
                          </div>
                        ) : (
                          <div className="text-[12px] text-emerald-800">当前语料未找到可逐条对比的同题文章。</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-[12px] text-emerald-700">
                  仅展开前 8 条已命中条目；相似度为标题字面重合度，不代表内容立场一致。
                </p>
              </div>
            </details>
          )}

          {/* Active Filter Notice */}
          {selectedCategory === '影响我' && (
            <div className="bg-red-50/80 border border-red-200 rounded-xl p-3.5 text-xs text-red-950 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <UserCheck className="w-4 h-4 text-[#E3120B] shrink-0" />
                <span>
                  已为您开启<strong>「{selectedPersona.name}」</strong>专属透镜：
                  直击对您资产配置、战略动作与日常决策的针对性影响。
                </span>
              </div>
            </div>
          )}

          {/* 监控中提示：快捷关注词命中当前语料 */}
          {selectedCategory === '监控中' && (
            <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900 flex items-center justify-between gap-3">
              <div className="flex items-center space-x-2">
                <Radio className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  {monitorMatchCount > 0
                    ? <>当前范围有 <strong>{monitorMatchCount}</strong> 条新闻命中您的快捷关注词（{radarKeywords.map((r) => r.keyword).join(' · ')}）。</>
                    : '当前范围暂无命中快捷关注词的新闻。'}
                  {onOpenSettings && (
                    <button
                      onClick={onOpenSettings}
                      className="ml-2 underline underline-offset-2 hover:text-amber-950 font-bold"
                    >
                      去设置管理快捷关注词
                    </button>
                  )}
                </span>
              </div>
            </div>
          )}

          {/* 当筛选后列表为空时，清晰提示原因并支持一键切换时间窗口或清空筛选 */}
          {filteredArticles.length === 0 && (
            <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 text-xs text-stone-700 flex flex-wrap items-center justify-between gap-3 font-sans">
              <div className="flex items-center space-x-2">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                <span>
                  当前【<strong>{selectedRadarFilter ? `快捷关注词: ${selectedRadarFilter}` : selectedCategory}</strong>】在【{timeHorizon === 'today' ? '今日' : timeHorizon === '3d' ? '近 3 日' : '当前时间范围'}】暂无条目。
                  {selectedCategory in CATEGORY_THEMES && articles.filter((a) => getArticleCanonicalCategory(a) === selectedCategory).length > 0 && (
                    <>（历史语料库中有 <strong>{articles.filter((a) => getArticleCanonicalCategory(a) === selectedCategory).length}</strong> 篇沉淀档案）</>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {timeHorizon !== 'all' && (
                  <button
                    onClick={() => {
                      setTimeHorizon('all');
                      setVisibleCount(PAGE_SIZE);
                    }}
                    className="px-3 py-1.5 bg-stone-900 hover:bg-[#E3120B] text-white rounded-lg font-serif font-bold text-xs transition-colors cursor-pointer"
                  >
                    切换至全部范围查看档案 ➔
                  </button>
                )}
                {(selectedCategory !== '全部' || selectedRadarFilter) && (
                  <button
                    onClick={() => {
                      setSelectedCategory('全部');
                      setSelectedRadarFilter(null);
                    }}
                    className="px-3 py-1.5 bg-stone-200 hover:bg-stone-300 text-stone-800 rounded-lg font-serif font-bold text-xs transition-colors cursor-pointer"
                  >
                    重置为全部资讯
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Render Active Reading Mode Feed（每次展示前 20 条） */}
          {readingMode === 'standard' && (
            <StandardModeFeed
              featuredCount={0}
              readingDensity={readingDensity}
              articles={displayFeed}
              bookmarkedIds={bookmarkedIds}
              followedTags={followedTags}
              selectedPersona={selectedPersona}
              onSelectArticle={onSelectArticle}
              onSelectArticleWithTab={onSelectArticleWithTab}
              onToggleBookmark={onToggleBookmark}
              onToggleFollowTag={onToggleFollowTag}
              radarKeywords={radarKeywords}
              onRemoveRadar={onRemoveRadar}
              onRunSkill={onRunSkill}
              contextArticles={articles}
              onOpenShareCard={onOpenShareCard}
              onOpenAudioBriefing={onOpenAudioBriefing}
              onOpenTermExplain={onOpenTermExplain}
              onOpenAnalyze={onOpenAnalyze}
            />
          )}


          {readingMode === 'tongsu' && (
            <Suspense fallback={<div className="py-10 text-center text-xs text-stone-400">正在加载阅读模式…</div>}>
              <TongsuModeFeed
                articles={displayFeed}
                onSelectArticle={onSelectArticle}
                onOpenTermExplain={onOpenTermExplain}
                onRunSkill={onRunSkill}
              />
            </Suspense>
          )}

          {readingMode === 'dehydrated' && (
            <Suspense fallback={<div className="py-10 text-center text-xs text-stone-400">正在加载阅读模式…</div>}>
              <DehydratedModeFeed
                articles={displayFeed}
                onSelectArticle={onSelectArticle}
                onRunSkill={onRunSkill}
              />
            </Suspense>
          )}

          {/* 加载更多 */}
          {filteredArticles.length > visibleCount && (
            <button
              onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
              className="w-full py-3 border-2 border-dashed border-stone-300 hover:border-stone-500 rounded-xl text-sm font-serif font-bold text-stone-500 hover:text-stone-900 bg-white transition-colors"
            >
              再看 {Math.min(PAGE_SIZE, filteredArticles.length - visibleCount)} 条（已显示 {visibleCount}/{filteredArticles.length}）↓
            </button>
          )}
        </div>
      </div>
      )}
    </div>
  );
};

import React, { useMemo, useState, useEffect } from 'react';
import { TopicCluster, NewsArticle } from '../../types';
import {
  Layers,
  ArrowRight,
  Clock,
  Sparkles,
  AlertCircle,
  Compass,
  CheckCircle2,
  Search,
  Download,
  Flame,
  ShieldCheck,
  TrendingUp,
  TrendingDown,
  Building2,
  Filter,
  FileText,
  Radio,
  ExternalLink,
  Target,
  Zap,
  Star,
  Columns,
  Maximize2,
  Minimize2,
  GitCompare,
  Calendar,
  Share2,
  Headphones,
  GitFork,
} from 'lucide-react';
import { TopicPodcastModal } from './TopicPodcastModal';
import { TopicCausalGraph } from './TopicCausalGraph';
import { InvalidationAlertBanner } from './InvalidationAlertBanner';

import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { formatArticleTime, articleSortTime } from '../../utils/articleTime';
import { MethodBadge } from '../common/MethodBadge';
import { KeyTermHighlight } from '../common/KeyTermHighlight';
import { FeatureSummary } from '../common/FeatureSummary';
import { detectSectors, SECTOR_TAXONOMY } from '../../utils/sectorTaxonomy';
import { deriveTopicStage, hasConflictEvidence } from '../../utils/topicStage';
import { sourceGroupKey } from '../../utils/sourceGrouping';
import { buildTopicClusters } from '../../utils/topicCluster';
import { TOPIC_DOSSIER_SEEDS } from '../../data/topicDossiers';

interface TopicsViewProps {
  articles: NewsArticle[];
  onSelectArticle: (article: NewsArticle) => void;
  initialTopicId?: string | null;
  onTopicChange?: (topicId: string | null) => void;
}

export type TopicLifecycleStage = 'early' | 'breakout' | 'debate' | 'consolidation';
export type TimeHorizon = '7d' | '30d' | '90d' | 'all';

export interface EnhancedTopicDossier {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  stage: TopicLifecycleStage;
  stageLabel: string;
  stageBadgeClass: string;
  tags: string[];
  summary: string;
  coreConflict: string;
  stakeholders: Array<{
    camp: string;
    stance: string;
    coreDemand: string;
    color: string;
  }>;
  articles: NewsArticle[];
  /** 专题无严格命中时，用真实近期语料兜底展示（仅人工核对，不计入专题口径） */
  fallbackArticles: NewsArticle[];
  timeline: Array<{
    date: string;
    milestone: string;
    impact: string;
    timestamp: number;
    articleId?: string;
  }>;
  keyWatchpoints: string[];
  invalidationTrigger: string;
  heatSparkline: Array<{ day: string; count: number }>;
}

/** 阶段徽章诚实口径：仅反映近 7 日语料信号，不是现实博弈/突破判定 */
const STAGE_HONESTY_HINT = '语料信号 · 非现实博弈判定';

const STAGE_CONFIG: Record<TopicLifecycleStage, { label: string; badgeClass: string; desc: string }> = {
  breakout: {
    label: '升温 · 语料信号',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-300 font-medium',
    desc: '近 7 日匹配篇数与独立信源达到升温阈值（语料信号，非现实突破判定）',
  },
  debate: {
    label: '发酵 · 语料信号',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300 font-medium',
    desc: '近 7 日出现多源或矛盾词信号（语料信号，非现实博弈判定）',
  },
  early: {
    label: '早期 · 语料信号',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-300 font-medium',
    desc: '近 7 日语料信号仍零星（语料信号，非现实酝酿判定）',
  },
  consolidation: {
    label: '消化 · 语料信号',
    badgeClass: 'bg-stone-100 text-stone-700 border-stone-300 font-medium',
    desc: '预留阶段；当前 topicStage 规则表不会派生此状态',
  },
};

const TIME_HORIZON_LABELS: Record<TimeHorizon, { label: string; days: number }> = {
  '7d': { label: '近 7 天高频脉冲', days: 7 },
  '30d': { label: '近 30 天关键拐点', days: 30 },
  '90d': { label: '近 90 天宏观演进', days: 90 },
  'all': { label: '全周期全景时序', days: 3650 },
};

export const TopicsView: React.FC<TopicsViewProps> = ({
  articles,
  onSelectArticle,
  initialTopicId,
  onTopicChange,
}) => {
  const [viewMode, setViewMode] = useState<'single' | 'compare'>('single');
  const [selectedTopicId, setSelectedTopicId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('genway_followed_topics');
      if (saved) {
        const ids = JSON.parse(saved);
        if (Array.isArray(ids) && ids.length > 0) return 'followed';
      }
    } catch (e) {
      // ignore
    }
    return 'all';
  });
  const [copiedNotification, setCopiedNotification] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // 对比模式状态
  const [compareTopicAId, setCompareTopicAId] = useState<string>('dossier_ai_compute');
  const [compareTopicBId, setCompareTopicBId] = useState<string>('dossier_solid_battery');
  const [horizonA, setHorizonA] = useState<TimeHorizon>('all');
  const [horizonB, setHorizonB] = useState<TimeHorizon>('all');

  // 深度播客与拓扑图谱模式状态
  const [showPodcastModal, setShowPodcastModal] = useState<boolean>(false);
  const [dossierTab, setDossierTab] = useState<'overview' | 'graph'>('overview');

  useEffect(() => {
    if (!initialTopicId) return;
    setSelectedTopicId(initialTopicId);
    setViewMode('single');
    setDossierTab('overview');
    window.setTimeout(() => {
      document.getElementById('topic-deep')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  }, [initialTopicId]);


  // 「关注该主题」持久化状态 (Followed Topics Persistence)
  const [followedTopicIds, setFollowedTopicIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('genway_followed_topics');
      if (saved) return JSON.parse(saved);
    } catch (e) {
      // fallback
    }
    return ['dossier_ai_compute', 'dossier_solid_battery'];
  });

  const handleToggleFollow = (topicId: string, topicTitle: string) => {
    setFollowedTopicIds((prev) => {
      const isFollowed = prev.includes(topicId);
      const next = isFollowed ? prev.filter((id) => id !== topicId) : [...prev, topicId];
      try {
        localStorage.setItem('genway_followed_topics', JSON.stringify(next));
      } catch (e) {
        // ignore
      }
      showToast(isFollowed ? `已取消关注「${topicTitle}」` : `已成功关注「${topicTitle}」，将固定在本页「关注专题」筛选中`);
      return next;
    });
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const selectTopicForDeepDive = (topicId: string) => {
    setSelectedTopicId(topicId);
    onTopicChange?.(topicId);
    setViewMode('single');
    setDossierTab('overview');
    window.setTimeout(() => {
      document.getElementById('topic-deep')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const READING_PATH: Array<{ id: string; label: string }> = [
    { id: 'topic-select', label: '选题' },
    { id: 'topic-brief', label: '态势' },
    { id: 'topic-falsify', label: '证伪' },
    { id: 'topic-timeline', label: '时间线' },
    { id: 'topic-articles', label: '文章' },
  ];

  // 预设母题框架（编辑内容）+ 实时语料关键词挂载，非 AI 推导
  const dossiers = useMemo<EnhancedTopicDossier[]>(() => {
    if (!Array.isArray(articles)) return [];

    const now = Date.now();

    // 预设母题种子（编辑内容），文章挂载来自实时语料关键词匹配
    const topicSeeds = TOPIC_DOSSIER_SEEDS;

    return topicSeeds.map((seed) => {
      const matchedArticles = articles.filter((a) => {
        const text = `${a.title} ${a.subtitle || ''} ${a.summary || ''} ${(a.tags || []).join(' ')}`.toLowerCase();
        return seed.keywords.some((kw) => text.includes(kw.toLowerCase()));
      });

      const fallbackArticles = articles.filter((a) => {
        const sectors = detectSectors(a);
        return (
          (seed.id.includes('compute') && sectors.includes('ai_hardware')) ||
          (seed.id.includes('agent') && (sectors.includes('ai_hardware') || a.category === 'IT')) ||
          (seed.id.includes('battery') && sectors.includes('energy_manufacturing')) ||
          (seed.id.includes('tariff') && (sectors.includes('macro_finance') || sectors.includes('energy_manufacturing'))) ||
          (seed.id.includes('macro') && (sectors.includes('macro_finance') || a.category === '财经')) ||
          (seed.id.includes('education') && a.category === '教育')
        );
      });

      const uniqueArticles = Array.from(new Set([...matchedArticles, ...fallbackArticles]))
        .sort((a, b) => articleSortTime(b) - articleSortTime(a));

      const dynamicTimeline = uniqueArticles.slice(0, 8).map((a) => ({
        date: formatArticleTime(a),
        milestone: a.title,
        impact: a.oneSentenceVerdict || a.summary || '（本条暂无解读摘要）',
        timestamp: articleSortTime(a) || 0,
        articleId: a.id,
      })).filter((item) => item.timestamp > 0);

      // 热度火花线：近 7 日真实命中篇数，不按总数比例编造轨迹
      const dayMs = 24 * 3600 * 1000;
      const heatSparkline = Array.from({ length: 7 }, (_, idx) => {
        const offset = 6 - idx;
        const dayStart = now - (offset + 1) * dayMs;
        const dayEnd = now - offset * dayMs;
        const count = uniqueArticles.filter((a) => {
          const t = articleSortTime(a);
          return t > dayStart && t <= dayEnd;
        }).length;
        return { day: offset === 0 ? 'T0' : `T-${offset}`, count };
      });

      // 阶段（stage）由语料信号按规则表派生（src/utils/topicStage.ts）：近 7 天篇数 / 独立信源数 / 矛盾证据，非写死、非 AI 推断
      const sevenDaysAgo = now - 7 * 24 * 3600 * 1000;
      const recentArticles = uniqueArticles.filter((a) => {
        const t = articleSortTime(a);
        return t > sevenDaysAgo && t <= now;
      });
      const recentSourceCount = new Set(
        recentArticles.map((a) => sourceGroupKey(a.sourceName, a.sourceUrl))
      ).size;
      const conflictCount = recentArticles.filter((a) =>
        hasConflictEvidence(`${a.title} ${a.subtitle || ''} ${a.summary || ''} ${a.oneSentenceVerdict || ''}`),
      ).length;
      const stage = deriveTopicStage({
        recentCount: recentArticles.length,
        recentSourceCount,
        conflictCount,
      });

      const stageInfo = STAGE_CONFIG[stage];

      return {
        ...seed,
        stage,
        stageLabel: stageInfo.label,
        stageBadgeClass: stageInfo.badgeClass,
        summary: seed.subtitle,
        articles: uniqueArticles,
        fallbackArticles: uniqueArticles.length > 0
          ? []
          : [...articles]
              .filter((a) => Boolean(a.title))
              .sort((a, b) => articleSortTime(b) - articleSortTime(a))
              .slice(0, 3),
        timeline: dynamicTimeline.length > 0
          ? dynamicTimeline
          : [{
              date: '—',
              milestone: '当前语料未匹配到可入时间线的文章',
              impact: '编辑种子仍在；下方文章列表为空时不编造里程碑',
              timestamp: now,
            }],
        heatSparkline,
      };
    });
  }, [articles]);

  // 实时母题：直接对当前语料聚类（buildTopicClusters），满足立档阈值才展示。
  // 阈值：≥3 篇 且 ≥2 个独立信源；不满足的零散事件不立档，避免把单篇新闻包装成母题。
  const liveTopicClusters = useMemo(() => {
    if (!articles || articles.length === 0) return [];
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 3600 * 1000;
    return buildTopicClusters(articles, 16)
      .map((cluster) => {
        const sourceCount = new Set(
          cluster.articles.map((a) => sourceGroupKey(a.sourceName, a.sourceUrl)),
        ).size;
        const recent = cluster.articles.filter((a) => {
          const t = articleSortTime(a);
          return t > sevenDaysAgo && t <= now;
        });
        const conflictCount = recent.filter((a) =>
          hasConflictEvidence(`${a.title} ${a.subtitle || ''} ${a.summary || ''} ${a.oneSentenceVerdict || ''}`),
        ).length;
        const stage = deriveTopicStage({
          recentCount: recent.length,
          recentSourceCount: new Set(
            recent.map((a) => sourceGroupKey(a.sourceName, a.sourceUrl)),
          ).size,
          conflictCount,
        });
        return { cluster, sourceCount, stage };
      })
      .filter((item) => item.cluster.articles.length >= 3 && item.sourceCount >= 2)
      .sort((a, b) => b.cluster.articles.length - a.cluster.articles.length)
      .slice(0, 6);
  }, [articles]);

  const visibleLiveClusters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return liveTopicClusters;
    return liveTopicClusters.filter(
      (item) =>
        item.cluster.topicTitle.toLowerCase().includes(q) ||
        item.cluster.sharedEntities.some((e) => e.toLowerCase().includes(q)),
    );
  }, [liveTopicClusters, searchQuery]);

  // 未显式点选档案时不深潜（不再默认 dossiers[0]）
  const activeTopic = useMemo<EnhancedTopicDossier | null>(() => {
    if (!selectedTopicId || dossiers.length === 0) return null;
    return dossiers.find((d) => d.id === selectedTopicId) || null;
  }, [dossiers, selectedTopicId]);

  // 专题没有严格命中时，展示真实近期语料兜底，并明确标注不计入专题口径
  const topicDisplayArticles = activeTopic
    ? (activeTopic.articles.length > 0 ? activeTopic.articles : activeTopic.fallbackArticles)
    : [];
  const showingTopicFallback = Boolean(
    activeTopic && activeTopic.articles.length === 0 && activeTopic.fallbackArticles.length > 0
  );

  // 对比模式所选专题 A 与 B
  const topicA = useMemo(() => {
    return dossiers.find((d) => d.id === compareTopicAId) || dossiers[0] || null;
  }, [dossiers, compareTopicAId]);

  const topicB = useMemo(() => {
    return dossiers.find((d) => d.id === compareTopicBId) || dossiers[1] || dossiers[0] || null;
  }, [dossiers, compareTopicBId]);

  // 根据不同时间跨度过滤时间线
  const filterTimelineByHorizon = (timeline: EnhancedTopicDossier['timeline'], horizon: TimeHorizon) => {
    const days = TIME_HORIZON_LABELS[horizon].days;
    const cutoff = Date.now() - days * 86400000;
    if (days >= 365) return timeline;
    const filtered = timeline.filter((item) => item.timestamp >= cutoff);
    return filtered.length > 0 ? filtered : timeline.slice(0, 3);
  };

  const timelineA = useMemo(() => {
    if (!topicA) return [];
    return filterTimelineByHorizon(topicA.timeline, horizonA);
  }, [topicA, horizonA]);

  const timelineB = useMemo(() => {
    if (!topicB) return [];
    return filterTimelineByHorizon(topicB.timeline, horizonB);
  }, [topicB, horizonB]);

  // 对比模式下的热度曲线融合数据
  const compareHeatChartData = useMemo(() => {
    if (!topicA || !topicB) return [];
    const days = ['T-6', 'T-5', 'T-4', 'T-3', 'T-2', 'T-1', 'T0'];
    return days.map((day, idx) => ({
      day,
      topicAVal: topicA.heatSparkline[idx]?.count || 0,
      topicBVal: topicB.heatSparkline[idx]?.count || 0,
    }));
  }, [topicA, topicB]);

  const compareCue = useMemo(() => {
    if (!topicA || !topicB) {
      return { sharedTags: [] as string[], sharedArticleCount: 0, leftCount: 0, rightCount: 0 };
    }
    const rightTags = new Set(topicB.tags.map((tag) => tag.toLowerCase()));
    const sharedTags = topicA.tags.filter((tag) => rightTags.has(tag.toLowerCase()));
    const rightArticleIds = new Set(topicB.articles.map((article) => article.id));
    const sharedArticleCount = topicA.articles.filter((article) => rightArticleIds.has(article.id)).length;
    return {
      sharedTags,
      sharedArticleCount,
      leftCount: topicA.articles.length,
      rightCount: topicB.articles.length,
    };
  }, [topicA, topicB]);

  // 筛选过滤后的专题列表
  const filteredDossiers = useMemo(() => {
    return dossiers.filter((d) => {
      const matchSearch =
        !searchQuery.trim() ||
        d.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        d.subtitle.toLowerCase().includes(searchQuery.toLowerCase()) ||
        d.tags.some((t) => t.toLowerCase().includes(searchQuery.toLowerCase()));

      const isFollowed = followedTopicIds.includes(d.id);

      if (selectedCategory === 'followed') {
        return isFollowed && matchSearch;
      }

      const matchCategory =
        selectedCategory === 'all' ||
        (selectedCategory === 'ai' && (d.category.includes('算力') || d.category.includes('智能') || d.category.includes('软件'))) ||
        (selectedCategory === 'energy' && d.category.includes('新能源')) ||
        (selectedCategory === 'macro' && (d.category.includes('宏观') || d.category.includes('金融') || d.category.includes('资本'))) ||
        (selectedCategory === 'education' && (d.category.includes('教育') || d.category.includes('认知'))) ||
        (selectedCategory === 'geopolitics' && d.category.includes('地缘'));

      return matchSearch && matchCategory;
    });
  }, [dossiers, searchQuery, selectedCategory, followedTopicIds]);

  // 一键复制 / 导出专题完整 Markdown 档案
  const handleExportTopicMarkdown = (topic: EnhancedTopicDossier) => {
    let md = `# 【见微深度专题战略档案】${topic.title}\n\n`;
    md += `> **专题所属**：${topic.category} ｜ **语料阶段**：${topic.stageLabel} ｜ **收录文章**：${topic.articles.length} 篇  \n`;
    md += `> **阶段口径**：阶段=近 7 日语料启发式（匹配篇数 / 独立信源 / 矛盾词）；冲突 / 利益方 / 证伪=编辑种子，不是实时情报  \n`;
    md += `> **档案导出时间**：${new Date().toLocaleString('zh-CN')} ｜ **见微 Genway**  \n\n`;
    md += `---\n\n`;
    md += `## 🎯 专题核心论断与底层逻辑\n\n${topic.subtitle}\n\n`;
    md += `## ⚖️ 结构性博弈焦点与各方阵营诉求（编辑种子）\n\n**核心冲突焦点**：${topic.coreConflict}\n\n`;
    topic.stakeholders.forEach((s) => {
      md += `### 🏢 阵营：${s.camp} (${s.stance})\n- **核心诉求与行动**：${s.coreDemand}\n\n`;
    });
    md += `## ⏳ 专题演进时间轴里程碑\n\n`;
    topic.timeline.forEach((item) => {
      md += `- **[${item.date}] ${item.milestone}**\n  * 影响与定性：${item.impact}\n`;
    });
    md += `\n## 🔍 前瞻观察指标 & 证伪条件（编辑种子）\n\n`;
    topic.keyWatchpoints.forEach((w) => {
      md += `- 👁️ **盯防指标（编辑种子）**：${w}\n`;
    });
    md += `- 🛑 **假设证伪条件（编辑种子）**：${topic.invalidationTrigger}\n\n`;
    md += `## 📚 专题收录的深度解读报告列表\n\n`;
    topic.articles.forEach((art, idx) => {
      md += `${idx + 1}. **《${art.title}》** (${formatArticleTime(art)} · ${art.sourceName || '来源未标明'})\n   - 核心定性：${art.oneSentenceVerdict || art.summary || '详见站内报告'}\n\n`;
    });
    md += `---\n*见微 Genway · 深度专题档案（阶段=启发式；冲突/证伪=编辑种子）*\n`;

    const blob = new Blob(['\ufeff' + md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `见微专题档案_${topic.title.slice(0, 24)}_${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setCopiedNotification(true);
    setTimeout(() => setCopiedNotification(false), 2500);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 font-sans space-y-8">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 bg-stone-950 text-white px-4 py-2.5 rounded-xl shadow-2xl text-xs font-serif font-bold border border-amber-400 flex items-center space-x-2 animate-in fade-in slide-in-from-top-4">
          <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* 顶部标题区与双模式切换开关 */}
      <div className="bg-stone-900 text-stone-100 rounded-2xl p-6 sm:p-8 border-2 border-stone-950 shadow-md">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center space-x-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
              <span className="text-xs font-mono font-bold text-amber-400 uppercase tracking-wider">
                长周期战略专题档案库
              </span>
              <MethodBadge methodId="editorial_template" compact />
            </div>
            <h1 className="text-2xl sm:text-3xl font-serif font-black tracking-tight text-white">
              见微 · 深度专题脉络与结构性博弈
            </h1>
            <details className="group max-w-2xl">
              <summary className="cursor-pointer text-[11px] font-mono text-amber-300/90 hover:text-amber-200 list-none flex items-center gap-1.5">
                <span>口径说明 · 点开阅读</span>
              </summary>
              <div className="mt-2 space-y-1.5">
                <p className="text-xs sm:text-sm text-stone-300 font-sans">
                  专题里的博弈、利益方和证伪条件是产品配置的编辑种子，不是实时情报；下方文章列表与各专题阶段来自当前语料的实际信号。
                </p>
                <p className="text-[11px] text-amber-200/80 font-sans">
                  母题为预设编辑框架：文章挂载与阶段（早期/博弈/爆发）由当前语料信号按公开规则表派生（见 src/utils/topicStage.ts，非 AI 推断）；核心冲突、利益方立场与证伪条件仍为编辑内容。
                </p>
              </div>
            </details>
          </div>

          {/* 模式切换大开关：单专题全景 / 时间线并排对比模式 */}
          <div className="flex items-center p-1.5 rounded-xl bg-stone-800 border border-stone-700 self-start md:self-auto shrink-0 space-x-1">
            <button
              onClick={() => setViewMode('single')}
              className={`px-3.5 py-2 rounded-lg text-xs font-serif font-bold transition-all flex items-center space-x-1.5 cursor-pointer ${
                viewMode === 'single'
                  ? 'bg-amber-400 text-stone-950 shadow-xs'
                  : 'text-stone-300 hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>单专题深潜</span>
            </button>
            <button
              onClick={() => setViewMode('compare')}
              className={`px-3.5 py-2 rounded-lg text-xs font-serif font-bold transition-all flex items-center space-x-1.5 cursor-pointer ${
                viewMode === 'compare'
                  ? 'bg-amber-400 text-stone-950 shadow-xs'
                  : 'text-stone-300 hover:text-white'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>时间线对比模式</span>
            </button>
          </div>
        </div>
      </div>

      <FeatureSummary featureId="topics" compact />

      {/* 阅读路径只服务单专题模式；未选题时任何后续步骤都会先回到选题，避免点进空锚点。 */}
      {viewMode === 'single' && (
        <nav
          aria-label="深度阅读路径"
          className="bg-white border border-stone-300 rounded-xl px-3 py-2.5 flex flex-wrap items-center gap-1.5 shadow-2xs"
        >
          <span className="text-[10px] font-mono text-stone-400 mr-1">怎么读</span>
          {READING_PATH.map((step, index) => {
            const unavailable = !activeTopic && step.id !== 'topic-select';
            return (
              <button
                key={step.id}
                type="button"
                aria-disabled={unavailable}
                title={unavailable ? '先选择一张专题档案' : `跳到${step.label}`}
                onClick={() => {
                  const target = document.getElementById(step.id);
                  if (!unavailable && target) {
                    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    return;
                  }
                  document.getElementById('topic-select')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  if (unavailable) showToast('先选择一张专题档案，再查看后续阅读步骤。');
                }}
                className={`inline-flex items-center gap-1.5 text-[11px] hover:text-stone-950 ${
                  unavailable ? 'cursor-not-allowed text-stone-400' : 'text-stone-700'
                }`}
              >
                {index > 0 && <span className="text-stone-300 font-mono">→</span>}
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-serif font-bold ${
                  unavailable
                    ? 'border-stone-200 bg-stone-100 text-stone-400'
                    : 'border-stone-200 bg-stone-50'
                }`}>
                  <span className="font-mono text-[10px] text-stone-400">{index + 1}</span>
                  {step.label}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* 语料阶段诚实提醒（默认 chip） */}
      <InvalidationAlertBanner
        topics={dossiers}
        onSelectTopic={(id) => {
          selectTopicForDeepDive(id);
        }}
      />


      {/* =========================================================================
          模式一：单专题深潜模式 (Single Topic Mode)
         ========================================================================= */}
      {viewMode === 'single' && (
        <>
          {/* 专题检索与多维赛道过滤栏 */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border-2 border-stone-800 rounded-xl p-4 shadow-2xs">
            {/* Category Tabs */}
            <div className="flex items-center space-x-1.5 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
              {[
                { id: 'all', label: '全部专题档案' },
                { id: 'followed', label: `⭐ 关注专题 (${followedTopicIds.length})` },
                { id: 'ai', label: '🤖 AI与软件智能' },
                { id: 'energy', label: '⚡ 新能源与制造' },
                { id: 'macro', label: '📈 宏观与资本' },
                { id: 'education', label: '🎓 教育与认知' },
                { id: 'geopolitics', label: '🌐 地缘出海关税' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setSelectedCategory(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-serif font-bold transition-all shrink-0 cursor-pointer ${
                    selectedCategory === tab.id
                      ? 'bg-stone-900 text-white shadow-2xs'
                      : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Search Bar */}
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索专题、技术或冲突关键词…"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-stone-900 focus:bg-white"
              />
            </div>
          </div>

          {/* 实时母题：默认折叠，避免与选题抢首屏 */}
          <details className="rounded-xl border border-stone-300 bg-stone-50/80 px-4 py-3">
            <summary className="cursor-pointer list-none flex flex-wrap items-center gap-2">
              <span className="text-xs font-serif font-black text-stone-900">
                实时母题 · 语料聚类
              </span>
              <MethodBadge methodId="event_clustering" compact />
              <span className="text-[11px] font-mono text-stone-500">
                {visibleLiveClusters.length} 个事件簇 · 默认收起
              </span>
              <span className="text-[11px] text-stone-400">
                ≥3 篇且 ≥2 独立信源才立档
              </span>
            </summary>
            <div className="mt-3 space-y-3 border-t border-stone-200 pt-3">
              <p className="text-[11px] text-stone-500">
                对当前语料做事件聚类；点击文章进入详情。与下方编辑精选档案是两套供给。
              </p>
              {visibleLiveClusters.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-stone-300 bg-white text-xs text-stone-500 leading-relaxed">
                  {articles.length === 0
                    ? '当前语料为空，暂无可聚类事件。'
                    : '当前语料还没有满足立档阈值（≥3 篇且 ≥2 个独立信源）的事件簇；请先从下方编辑精选档案选题。'}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {visibleLiveClusters.map(({ cluster, sourceCount, stage }) => {
                    const stageInfo = STAGE_CONFIG[stage];
                    return (
                      <div
                        key={cluster.id}
                        className="p-4 rounded-xl border border-stone-300 bg-white space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${stageInfo.badgeClass}`}>
                              {stageInfo.label}
                            </span>
                            <span className="text-[9px] font-mono text-stone-400">{STAGE_HONESTY_HINT}</span>
                          </div>
                          <span className="text-[10px] font-mono text-stone-500 shrink-0">
                            {cluster.articles.length} 篇 · {sourceCount} 信源
                          </span>
                        </div>
                        <h3 className="text-sm font-serif font-black text-stone-950 leading-snug line-clamp-2">
                          {cluster.topicTitle}
                        </h3>
                        {cluster.sharedEntities.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {cluster.sharedEntities.slice(0, 4).map((e) => (
                              <span key={e} className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">
                                {e}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="pt-2 border-t border-stone-200 space-y-1">
                          {cluster.articles.slice(0, 3).map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => onSelectArticle(a)}
                              className="block w-full text-left text-[11px] text-stone-700 hover:text-[#E3120B] leading-snug line-clamp-1 cursor-pointer"
                              title={a.title}
                            >
                              · {a.title}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </details>

          {/* 编辑精选框架 · 选题主界面 */}
          <div id="topic-select" className="scroll-mt-24 space-y-3">
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <span className="text-xs font-serif font-black text-stone-900">
              ① 选题 · 编辑精选档案
            </span>
            <MethodBadge methodId="editorial_template" compact />
            <span className="text-[11px] text-stone-500">
              先点一张档案卡，再进入精简深潜；冲突/证伪为编辑种子，阶段为语料信号。
            </span>
          </div>

          {/* 专题档案卡片矩阵 (Topic Dossier Selector Cards with Follow Switch) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {filteredDossiers.map((topic) => {
              const isSelected = activeTopic?.id === topic.id;
              const isFollowed = followedTopicIds.includes(topic.id);
              return (
                <div
                  key={topic.id}
                  onClick={() => selectTopicForDeepDive(topic.id)}
                  className={`p-4 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between space-y-3 relative group ${
                    isSelected
                      ? 'bg-stone-900 text-white border-stone-900 shadow-md ring-2 ring-amber-400/50'
                      : 'bg-white text-stone-900 border-stone-300 hover:border-stone-800 hover:shadow-2xs'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                          isSelected ? 'bg-stone-800 text-amber-300 border-stone-700' : topic.stageBadgeClass
                        }`}
                      >
                        {topic.stageLabel}
                      </span>

                      {/* 关注快捷开关 (Follow Switch Button) */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleFollow(topic.id, topic.title);
                        }}
                        className={`p-1 rounded-md transition-all cursor-pointer flex items-center gap-1 text-[10px] font-serif ${
                          isFollowed
                            ? 'text-amber-400 hover:text-amber-300'
                            : isSelected
                            ? 'text-stone-400 hover:text-white'
                            : 'text-stone-400 hover:text-stone-800'
                        }`}
                        title={isFollowed ? '点击取消关注' : '点击关注该主题'}
                      >
                        <Star className={`w-3.5 h-3.5 ${isFollowed ? 'fill-amber-400 text-amber-400' : ''}`} />
                        <span className="text-[10px]">{isFollowed ? '已关注' : '关注'}</span>
                      </button>
                    </div>

                    <h3 className="text-sm font-serif font-black mb-1 leading-snug line-clamp-2">
                      {topic.title}
                    </h3>
                    <p className={`text-[11px] line-clamp-2 leading-relaxed font-sans ${
                      isSelected ? 'text-stone-300' : 'text-stone-600'
                    }`}>
                      {topic.subtitle}
                    </p>
                  </div>

                  {/* Mini Sparkline & Article Count */}
                  <div className="pt-2 border-t border-stone-200/40 flex items-center justify-between">
                    <span className={`text-[10px] font-mono font-bold ${isSelected ? 'text-red-400' : 'text-[#E3120B]'}`}>
                      {topic.articles.length} 篇收录
                    </span>
                    <div className="w-20 h-6 select-none">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={topic.heatSparkline} margin={{ top: 2, right: 2, left: 2, bottom: 2 }}>
                          <Line
                            type="monotone"
                            dataKey="count"
                            stroke={isSelected ? '#FBBF24' : '#E3120B'}
                            strokeWidth={2}
                            dot={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          </div>

          {!activeTopic && (
            <div className="rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 px-6 py-10 text-center space-y-2">
              <p className="text-sm font-serif font-black text-stone-900">点选上方档案卡，开始循序深潜</p>
              <p className="text-[11px] text-stone-500 max-w-md mx-auto leading-relaxed">
                推荐路径：选题 → 态势一句话 → 证伪条件 → 时间线拐点 → 读文。未选题时不展开全景，避免信息过载。
              </p>
            </div>
          )}

          {/* 选中后的精简深潜（默认折叠加深层） */}
          {activeTopic && (
            <div id="topic-deep" className="bg-white border-2 border-stone-900 rounded-2xl p-6 sm:p-8 space-y-5 shadow-sm font-sans scroll-mt-24">
              {/* 专题头部 */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b-2 border-stone-900 pb-4">
                <div id="topic-brief" className="space-y-2 scroll-mt-24 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-xs font-serif font-bold px-2.5 py-0.5 rounded-md border ${activeTopic.stageBadgeClass}`}>
                      {activeTopic.stageLabel}
                    </span>
                    <span className="text-[10px] font-mono text-stone-500">
                      {STAGE_HONESTY_HINT}
                    </span>
                    <span className="text-xs px-2.5 py-0.5 bg-stone-100 text-stone-800 rounded-md font-mono border border-stone-300">
                      {activeTopic.category}
                    </span>
                  </div>
                  <h2 className="text-xl sm:text-2xl font-serif font-black text-stone-950">
                    {activeTopic.title}
                  </h2>
                  <div className="bg-[#FAF8F5] border-l-4 border-[#E3120B] p-4 rounded-r-xl">
                    <div className="text-[10px] font-serif font-bold text-[#E3120B] uppercase tracking-wider mb-1 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>② 态势一句话</span>
                    </div>
                    <p className="text-sm font-serif font-bold text-stone-900 leading-relaxed">
                      <KeyTermHighlight text={activeTopic.subtitle} />
                    </p>
                    <p className="text-[10px] font-mono text-stone-500 mt-1.5">
                      近窗挂载 {activeTopic.articles.length} 篇 · 阶段为语料启发式
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleFollow(activeTopic.id, activeTopic.title)}
                    className={`inline-flex items-center space-x-1.5 px-3 py-2 rounded-xl text-xs font-serif font-bold transition-all border cursor-pointer ${
                      followedTopicIds.includes(activeTopic.id)
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-white border-stone-300 text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <Star className={`w-3.5 h-3.5 ${followedTopicIds.includes(activeTopic.id) ? 'fill-amber-400 text-amber-500' : 'text-stone-400'}`} />
                    <span>{followedTopicIds.includes(activeTopic.id) ? '已关注' : '关注'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTopicId('');
                      onTopicChange?.(null);
                    }}
                    className="inline-flex items-center px-3 py-2 rounded-xl text-xs font-serif font-bold border border-stone-300 text-stone-600 hover:bg-stone-50 cursor-pointer"
                  >
                    重选档案
                  </button>
                </div>
              </div>

              {/* ③ 证伪一行 */}
              <div id="topic-falsify" className="scroll-mt-24 bg-rose-50/60 border border-rose-200 rounded-xl p-4 space-y-2">
                <div className="text-xs font-serif font-bold text-rose-950 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-rose-700" />
                  <span>③ 证伪条件（编辑种子）</span>
                </div>
                <p className="text-xs text-rose-900 leading-relaxed font-sans">
                  {activeTopic.invalidationTrigger}
                </p>
                <details className="text-[11px] text-stone-600">
                  <summary className="cursor-pointer font-serif font-bold text-stone-800">查看盯防指标与标签</summary>
                  <ul className="mt-2 space-y-1.5">
                    {activeTopic.keyWatchpoints.map((wp, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <span className="text-emerald-600 font-bold">•</span>
                        <span>{wp}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {activeTopic.tags.map((tag) => (
                      <span key={tag} className="text-[10px] px-2 py-0.5 bg-stone-50 text-stone-600 rounded border border-stone-200 font-mono">
                        #{tag}
                      </span>
                    ))}
                  </div>
                </details>
              </div>

              {/* ④ 时间线最近 3 */}
              <div id="topic-timeline" className="scroll-mt-24 space-y-3">
                <div className="text-xs font-serif font-bold text-stone-800 uppercase tracking-wider flex items-center space-x-1.5">
                  <Clock className="w-4 h-4 text-[#0284C7]" />
                  <span>④ 时间线拐点（最近 3 条）</span>
                </div>
                <div className="relative pl-6 border-l-2 border-stone-300 space-y-4">
                  {activeTopic.timeline.slice(0, 3).map((item, idx) => (
                    <div key={idx} className="relative">
                      <span className="absolute -left-[31px] top-1 w-3.5 h-3.5 rounded-full bg-stone-900 border-2 border-white ring-2 ring-stone-200" />
                      <div className="text-[11px] font-mono font-bold text-stone-500 mb-0.5">{item.date}</div>
                      <h4 className="text-sm font-serif font-bold text-stone-950 mb-0.5">{item.milestone}</h4>
                      <p className="text-xs text-stone-600 leading-relaxed font-sans line-clamp-2">{item.impact}</p>
                    </div>
                  ))}
                </div>
                {activeTopic.timeline.length > 3 && (
                  <details className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2">
                    <summary className="cursor-pointer text-[11px] font-serif font-bold text-stone-800">
                      展开完整时间线（另有 {activeTopic.timeline.length - 3} 条）
                    </summary>
                    <div className="relative pl-6 border-l-2 border-stone-300 space-y-4 mt-3">
                      {activeTopic.timeline.slice(3).map((item, idx) => (
                        <div key={idx} className="relative">
                          <span className="absolute -left-[31px] top-1 w-3.5 h-3.5 rounded-full bg-stone-500 border-2 border-white ring-2 ring-stone-200" />
                          <div className="text-[11px] font-mono font-bold text-stone-500 mb-0.5">{item.date}</div>
                          <h4 className="text-sm font-serif font-bold text-stone-950 mb-0.5">{item.milestone}</h4>
                          <p className="text-xs text-stone-600 leading-relaxed font-sans">{item.impact}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>

              {/* ⑤ 文章前 3 */}
              <div id="topic-articles" className="scroll-mt-24 space-y-3 pt-2 border-t border-stone-200">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-serif font-bold text-stone-900 uppercase tracking-wider flex items-center space-x-1.5">
                    <FileText className="w-4 h-4 text-[#E3120B]" />
                    <span>
                      {showingTopicFallback
                        ? `⑤ 暂无可直接匹配 · 近期可读 ${Math.min(3, topicDisplayArticles.length)} 篇`
                        : `⑤ 先读这几篇（${Math.min(3, activeTopic.articles.length)}/${activeTopic.articles.length}）`}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-stone-400">点击进入详情</span>
                </div>
                {showingTopicFallback && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                    当前语料没有严格匹配该专题。以下是真实近期语料，仅用于人工核对；不计入专题收录、时间线或阶段判断。
                  </p>
                )}
                {topicDisplayArticles.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {topicDisplayArticles.slice(0, 3).map((art) => (
                      <div
                        key={art.id}
                        onClick={() => onSelectArticle(art)}
                        className="p-3.5 bg-[#FAF8F5] hover:bg-white border-2 border-stone-200 hover:border-stone-900 rounded-xl cursor-pointer transition-all space-y-2 group"
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono text-stone-400">
                          <span>{art.sourceName || '来源未标明'}</span>
                          <span>{formatArticleTime(art)}</span>
                        </div>
                        <h4 className="text-sm font-serif font-bold text-stone-950 group-hover:text-[#E3120B] line-clamp-2">
                          <KeyTermHighlight text={art.title} entities={(art.entityMentions || []).map((e) => e.name)} />
                        </h4>
                        <p className="text-[11px] text-stone-600 line-clamp-2">
                          {art.oneSentenceVerdict || art.summary}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="py-6 text-center text-stone-400 text-xs">当前语料未匹配到可挂载文章。</div>
                )}
                {activeTopic.articles.length > 3 && (
                  <details className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2">
                    <summary className="cursor-pointer text-[11px] font-serif font-bold text-stone-800">
                      展开全部文章墙（另有 {activeTopic.articles.length - 3} 篇）
                    </summary>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                      {activeTopic.articles.slice(3).map((art) => (
                        <div
                          key={art.id}
                          onClick={() => onSelectArticle(art)}
                          className="p-3.5 bg-white border border-stone-200 hover:border-stone-900 rounded-xl cursor-pointer space-y-1.5"
                        >
                          <h4 className="text-sm font-serif font-bold text-stone-950 line-clamp-2">{art.title}</h4>
                          <p className="text-[11px] text-stone-500 line-clamp-2">{art.oneSentenceVerdict || art.summary}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>

              {/* 加深层：默认折叠 */}
              <details className="rounded-xl border-2 border-stone-800 overflow-hidden">
                <summary className="cursor-pointer px-4 py-3 bg-stone-50 text-xs font-serif font-black text-stone-900 flex flex-wrap items-center gap-2">
                  加深阅读 · 博弈矩阵 / 因果图 / 工具
                  <span className="text-[10px] font-mono font-normal text-stone-500">默认收起</span>
                </summary>
                <div className="px-4 pb-5 pt-3 space-y-5 border-t border-stone-200">
                  <div className="space-y-3">
                    <div className="text-xs font-serif font-bold text-stone-800 flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-amber-600" />
                      <span>结构性博弈与利益阵营（编辑种子）</span>
                    </div>
                    <div className="p-3.5 bg-stone-50 border border-stone-300 rounded-xl text-xs">
                      <div className="font-serif font-bold text-stone-950 text-sm">⚡ 核心矛盾：{activeTopic.coreConflict}</div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {activeTopic.stakeholders.map((sh, idx) => (
                        <div key={idx} className={`p-3.5 rounded-xl border ${sh.color} space-y-1.5`}>
                          <div className="flex items-center justify-between text-xs gap-2">
                            <span className="font-serif font-bold">{sh.camp}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/80 font-bold shrink-0">{sh.stance}</span>
                          </div>
                          <p className="text-[11px] font-sans leading-relaxed">
                            <strong>核心诉求：</strong>{sh.coreDemand}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center space-x-2 border-b border-stone-200 pb-2">
                    <button
                      onClick={() => setDossierTab('overview')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-serif font-bold cursor-pointer ${
                        dossierTab === 'overview' ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-700'
                      }`}
                    >
                      加深说明
                    </button>
                    <button
                      onClick={() => setDossierTab('graph')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-serif font-bold cursor-pointer ${
                        dossierTab === 'graph' ? 'bg-purple-900 text-white' : 'bg-purple-50 text-purple-900 border border-purple-200'
                      }`}
                    >
                      因果拓扑图谱
                    </button>
                  </div>

                  {dossierTab === 'graph' ? (
                    <TopicCausalGraph topic={activeTopic} />
                  ) : (
                    <p className="text-[11px] text-stone-500 leading-relaxed">
                      博弈矩阵与证伪条件均为产品配置的编辑种子；上方精简区已给出阅读主路径。需要并排对比请切换页顶「时间线对比模式」。
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowPodcastModal(true)}
                      className="inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs font-serif font-bold bg-[#E3120B] hover:bg-red-700 text-white cursor-pointer"
                    >
                      <Headphones className="w-3.5 h-3.5" />
                      <span>AI 双人深度播客</span>
                    </button>
                    <button
                      onClick={() => handleExportTopicMarkdown(activeTopic)}
                      className="inline-flex items-center space-x-1.5 px-4 py-2 bg-stone-900 hover:bg-stone-800 text-white rounded-xl text-xs font-serif font-bold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{copiedNotification ? '已导出专题简报' : '导出简报 (.md)'}</span>
                    </button>
                  </div>
                </div>
              </details>
            </div>
          )}
        </>
      )}

      {/* =========================================================================
          🔥 模式二：时间线并排对比模式 (Side-by-Side Timeline Comparison Mode)
         ========================================================================= */}
      {viewMode === 'compare' && (
        <div className="space-y-6">
          {/* 对比模式控制台：选择左右专题与时间跨度 */}
          <div className="bg-white border-2 border-stone-900 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-stone-200 pb-3">
              <div>
                <h3 className="text-base font-serif font-black text-stone-950 flex items-center gap-2">
                  <GitCompare className="w-4 h-4 text-[#E3120B]" />
                  <span>双专题时序演进并排对照沙盘 (Side-by-Side Evolution Matrix)</span>
                </h3>
                <p className="text-xs text-stone-500">
                  支持独立调整左右时间跨度 · 穿透多领域技术突破与地缘管制的交叉传导机制
                </p>
              </div>

              <div className="inline-flex items-center gap-1 text-[11px] font-mono text-stone-500">
                <Calendar className="w-3.5 h-3.5 text-stone-700" />
                <span>时序同步已就绪</span>
              </div>
            </div>

            {/* Selector Grid: Left Topic & Right Topic */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Left Selector */}
              <div className="p-4 rounded-xl bg-blue-50/50 border-2 border-blue-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-serif font-black text-blue-950 flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" />
                    <span>对比方 A (基准专题)</span>
                  </span>
                  {topicA && (
                    <button
                      onClick={() => handleToggleFollow(topicA.id, topicA.title)}
                      className={`text-[10px] font-serif font-bold flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                        followedTopicIds.includes(topicA.id)
                          ? 'bg-amber-100 text-amber-900 border-amber-300'
                          : 'bg-white text-stone-600 border-stone-300 hover:bg-stone-50'
                      }`}
                    >
                      <Star className={`w-3 h-3 ${followedTopicIds.includes(topicA.id) ? 'fill-amber-400 text-amber-500' : ''}`} />
                      <span>{followedTopicIds.includes(topicA.id) ? '已关注' : '关注'}</span>
                    </button>
                  )}
                </div>

                <select
                  value={compareTopicAId}
                  onChange={(e) => setCompareTopicAId(e.target.value)}
                  className="w-full text-xs font-serif font-bold bg-white border border-blue-300 rounded-lg p-2 focus:outline-hidden focus:ring-2 focus:ring-blue-400"
                >
                  {dossiers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.category})
                    </option>
                  ))}
                </select>

                {/* Horizon A Tabs */}
                <div className="flex items-center space-x-1 text-[11px] pt-1">
                  <span className="text-blue-900 font-mono text-[10px] mr-1">时间跨度：</span>
                  {(['7d', '30d', '90d', 'all'] as TimeHorizon[]).map((hz) => (
                    <button
                      key={hz}
                      onClick={() => setHorizonA(hz)}
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold transition-all ${
                        horizonA === hz
                          ? 'bg-blue-600 text-white'
                          : 'bg-white text-blue-900 border border-blue-200 hover:bg-blue-100'
                      }`}
                    >
                      {hz === 'all' ? '全景' : hz.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              {/* Right Selector */}
              <div className="p-4 rounded-xl bg-purple-50/50 border-2 border-purple-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-serif font-black text-purple-950 flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-purple-600 inline-block" />
                    <span>对比方 B (对标专题)</span>
                  </span>
                  {topicB && (
                    <button
                      onClick={() => handleToggleFollow(topicB.id, topicB.title)}
                      className={`text-[10px] font-serif font-bold flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                        followedTopicIds.includes(topicB.id)
                          ? 'bg-amber-100 text-amber-900 border-amber-300'
                          : 'bg-white text-stone-600 border-stone-300 hover:bg-stone-50'
                      }`}
                    >
                      <Star className={`w-3 h-3 ${followedTopicIds.includes(topicB.id) ? 'fill-amber-400 text-amber-500' : ''}`} />
                      <span>{followedTopicIds.includes(topicB.id) ? '已关注' : '关注'}</span>
                    </button>
                  )}
                </div>

                <select
                  value={compareTopicBId}
                  onChange={(e) => setCompareTopicBId(e.target.value)}
                  className="w-full text-xs font-serif font-bold bg-white border border-purple-300 rounded-lg p-2 focus:outline-hidden focus:ring-2 focus:ring-purple-400"
                >
                  {dossiers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.category})
                    </option>
                  ))}
                </select>

                {/* Horizon B Tabs */}
                <div className="flex items-center space-x-1 text-[11px] pt-1">
                  <span className="text-purple-900 font-mono text-[10px] mr-1">时间跨度：</span>
                  {(['7d', '30d', '90d', 'all'] as TimeHorizon[]).map((hz) => (
                    <button
                      key={hz}
                      onClick={() => setHorizonB(hz)}
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold transition-all ${
                        horizonB === hz
                          ? 'bg-purple-600 text-white'
                          : 'bg-white text-purple-900 border border-purple-200 hover:bg-purple-100'
                      }`}
                    >
                      {hz === 'all' ? '全景' : hz.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 编辑对照提示：只提供比较问题，不自动宣布跨专题因果 */}
          {topicA && topicB && (
            <div className="bg-[#FAF8F5] border-2 border-stone-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                <h4 className="text-xs sm:text-sm font-serif font-black text-stone-950 flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-amber-600 fill-amber-500" />
                  <span>跨专题对照提示（编辑框架）</span>
                </h4>
                <span className="text-[10px] font-mono text-stone-500">只列比较线索 · 非因果结论</span>
              </div>

              <p className="text-[11px] text-stone-600 leading-relaxed">
                当前只比较两个编辑专题的框架交集。标签相同、文章重合或发布时间接近，都不能单独证明共同驱动、领先滞后或因果关系。
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 bg-white rounded-lg border border-stone-200 space-y-1.5">
                  <strong className="text-stone-900 font-serif">框架交集：</strong>
                  {compareCue.sharedTags.length > 0 ? (
                    <p className="text-stone-600 leading-relaxed">
                      共享编辑标签：{compareCue.sharedTags.join('、')}。这表示两个选题框架有交集，可以作为下一步比较问题，不是共同原因的证据。
                    </p>
                  ) : (
                    <p className="text-stone-600 leading-relaxed">
                      两个编辑专题没有同名标签，不预设它们属于同一宏观主题。
                    </p>
                  )}
                  <p className="text-[10px] font-mono text-stone-400">
                    语料挂载：A {compareCue.leftCount} 篇 · B {compareCue.rightCount} 篇
                  </p>
                </div>
                <div className="p-3.5 bg-white rounded-lg border border-stone-200 space-y-1.5">
                  <strong className="text-stone-900 font-serif">时序与传导：</strong>
                  {compareCue.sharedArticleCount > 0 ? (
                    <p className="text-stone-600 leading-relaxed">
                      两个专题共同挂载 {compareCue.sharedArticleCount} 篇文章，可逐篇核对是否存在同一主体、同一事件或明确时间先后。
                    </p>
                  ) : (
                    <p className="text-stone-600 leading-relaxed">
                      当前没有共同文章，无法据此判断谁领先、谁滞后或是否发生传导。需要先补充同一事件链的证据。
                    </p>
                  )}
                  <p className="text-[10px] font-mono text-stone-400">
                    证据缺口未补齐前，不生成“共振”或“领先 N 个月”结论。
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* 并排时间线对照栏 (Side-by-Side Dual Timelines) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Left Timeline: Topic A */}
            {topicA && (
              <div className="bg-white border-2 border-blue-200 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xs">
                <div className="border-b border-blue-100 pb-3 flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs text-blue-800 font-mono mb-1">
                      <span className="w-2 h-2 rounded-full bg-blue-600" />
                      <span>{TIME_HORIZON_LABELS[horizonA].label} ({timelineA.length} 个里程碑)</span>
                    </div>
                    <h3 className="text-base sm:text-lg font-serif font-black text-stone-950">
                      {topicA.title}
                    </h3>
                  </div>
                  <span className={`text-[10px] font-serif font-bold px-2 py-0.5 rounded border shrink-0 ${topicA.stageBadgeClass}`}>
                    {topicA.stageLabel}
                  </span>
                </div>

                <div className="relative pl-6 border-l-2 border-blue-200 space-y-6">
                  {timelineA.map((item, idx) => (
                    <div key={idx} className="relative group">
                      <span className="absolute -left-[31px] top-1 w-3.5 h-3.5 rounded-full bg-blue-600 border-2 border-white ring-2 ring-blue-100 group-hover:scale-125 transition-transform" />
                      <div className="text-[11px] font-mono font-bold text-blue-700 mb-0.5">
                        {item.date}
                      </div>
                      <h4 className="text-sm font-serif font-bold text-stone-950 mb-1">
                        {item.milestone}
                      </h4>
                      <p className="text-xs text-stone-600 leading-relaxed font-sans">
                        {item.impact}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Right Timeline: Topic B */}
            {topicB && (
              <div className="bg-white border-2 border-purple-200 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xs">
                <div className="border-b border-purple-100 pb-3 flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs text-purple-800 font-mono mb-1">
                      <span className="w-2 h-2 rounded-full bg-purple-600" />
                      <span>{TIME_HORIZON_LABELS[horizonB].label} ({timelineB.length} 个里程碑)</span>
                    </div>
                    <h3 className="text-base sm:text-lg font-serif font-black text-stone-950">
                      {topicB.title}
                    </h3>
                  </div>
                  <span className={`text-[10px] font-serif font-bold px-2 py-0.5 rounded border shrink-0 ${topicB.stageBadgeClass}`}>
                    {topicB.stageLabel}
                  </span>
                </div>

                <div className="relative pl-6 border-l-2 border-purple-200 space-y-6">
                  {timelineB.map((item, idx) => (
                    <div key={idx} className="relative group">
                      <span className="absolute -left-[31px] top-1 w-3.5 h-3.5 rounded-full bg-purple-600 border-2 border-white ring-2 ring-purple-100 group-hover:scale-125 transition-transform" />
                      <div className="text-[11px] font-mono font-bold text-purple-700 mb-0.5">
                        {item.date}
                      </div>
                      <h4 className="text-sm font-serif font-bold text-stone-950 mb-1">
                        {item.milestone}
                      </h4>
                      <p className="text-xs text-stone-600 leading-relaxed font-sans">
                        {item.impact}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Recharts 双专题报道热度时序演变对比图 */}
          <div className="bg-white border-2 border-stone-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-stone-200 pb-2">
              <h4 className="text-xs sm:text-sm font-serif font-bold text-stone-950 flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-emerald-600" />
                <span>近 7 日报道热度演化对比走势 (Heat Momentum Comparison)</span>
              </h4>
              <div className="flex items-center space-x-3 text-[10px] font-mono font-bold">
                <span className="text-blue-700 flex items-center gap-1">
                  <span className="w-2.5 h-2.5 bg-blue-600 rounded-full" /> {topicA?.title.slice(0, 10)}…
                </span>
                <span className="text-purple-700 flex items-center gap-1">
                  <span className="w-2.5 h-2.5 bg-purple-600 rounded-full" /> {topicB?.title.slice(0, 10)}…
                </span>
              </div>
            </div>

            <div className="w-full h-44 select-none">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={compareHeatChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F5F5F4" />
                  <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#78716C' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: '#78716C' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={({ active, payload, label }) =>
                      active && payload && payload.length ? (
                        <div className="bg-stone-950 text-white text-xs font-mono p-2.5 rounded-lg shadow-lg space-y-1">
                          <div className="font-bold text-stone-300 border-b border-stone-800 pb-1">{label}</div>
                          <div className="text-blue-400">方 A 热度: {payload[0]?.value}</div>
                          <div className="text-purple-400">方 B 热度: {payload[1]?.value}</div>
                        </div>
                      ) : null
                    }
                  />
                  <Line type="monotone" dataKey="topicAVal" stroke="#2563EB" strokeWidth={2.5} dot={{ r: 3 }} />
                  <Line type="monotone" dataKey="topicBVal" stroke="#9333EA" strokeWidth={2.5} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* AI 双人深度播客弹窗 (Podcast Modal) */}
      {activeTopic && (
        <TopicPodcastModal
          isOpen={showPodcastModal}
          onClose={() => setShowPodcastModal(false)}
          topic={activeTopic}
        />
      )}
    </div>
  );
};


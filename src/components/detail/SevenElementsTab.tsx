import React from 'react';
import { NewsArticle } from '../../types';
import {
  Sparkles, Clock, MapPin, Users, HelpCircle,
  Activity, ArrowRight, Radio, AlertTriangle, Loader2, Lightbulb, Scale, Newspaper, BookOpen,
} from 'lucide-react';
import type { NewsSkill } from '../home/HomeView';
import { findContextualArticles } from '../../utils/relatedArticles';
import { groundedWatchPointSet } from '../../utils/articleGrounding';
import { extractAttributionSources } from '../../utils/sourceAttribution';
import { mediaConsensusModel, type SourceItem } from '../../utils/sourceConsensus';
import { sourceGroupKey } from '../../utils/sourceGrouping';
import { sanitizeBackstoryTimeline } from '../../utils/timelineSanitize';
import { assessArticleAnalysisStatus } from '../../utils/analysisFramework';
import { KeyTermHighlight } from '../common/KeyTermHighlight';

interface SevenElementsTabProps {
  article: NewsArticle;
  /** 按需技能：timeline/stakeholders/corelogic/debate/relatednews 等 */
  onRunSkill?: (skill: NewsSkill, article: NewsArticle) => Promise<NewsArticle | null>;
  /** 相关新闻：语料池与点击打开其它文章 */
  contextArticles?: NewsArticle[];
  onOpenArticle?: (article: NewsArticle) => void;
  onOpenTermExplain?: (term: string) => void;
  /** 游客深度额度用尽：与「生成深度分析」同口径禁用补齐/底层逻辑等耗额度动作 */
  guestDeepExhausted?: boolean;
  onGuestQuotaExhausted?: () => void;
  /** 七要素质量不合格时，强制重新生成（复用 /api/enrich 的 force 通道）。 */
  onRegenerate?: () => void;
  regenerating?: boolean;
}


const FIELD_LABEL: Record<string, { short: string; icon: React.ReactNode }> = {
  what: { short: '发生', icon: <Activity className="w-3.5 h-3.5 text-[#E3120B]" /> },
  who: { short: '主体', icon: <Users className="w-3.5 h-3.5 text-[#0284C7]" /> },
  when: { short: '时间', icon: <Clock className="w-3.5 h-3.5 text-amber-600" /> },
  where: { short: '空间', icon: <MapPin className="w-3.5 h-3.5 text-emerald-600" /> },
  why: { short: '动因', icon: <HelpCircle className="w-3.5 h-3.5 text-purple-600" /> },
  how: { short: '路径', icon: <Sparkles className="w-3.5 h-3.5 text-blue-600" /> },
  soWhat: { short: '格局', icon: <ArrowRight className="w-3.5 h-3.5 text-red-600" /> },
};

/** 无外链时，在本文「原始正文与事实核对」中定位引句所在段落。 */
function locateExcerptInArticleBody(excerpt: string): boolean {
  const keyword = excerpt.replace(/\s+/g, '').slice(0, 16);
  if (keyword.length < 6) return false;
  const details = document.getElementById('raw-article-body') as HTMLDetailsElement | null;
  if (!details) return false;
  details.open = true;
  const paragraphs = details.querySelectorAll<HTMLElement>('[data-article-paragraph]');
  for (const paragraph of Array.from(paragraphs)) {
    if ((paragraph.textContent || '').replace(/\s+/g, '').includes(keyword)) {
      paragraph.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const previous = paragraph.style.backgroundColor;
      paragraph.style.transition = 'background-color 0.4s';
      paragraph.style.backgroundColor = '#FEF3C7';
      window.setTimeout(() => {
        paragraph.style.backgroundColor = previous;
      }, 1800);
      return true;
    }
  }
  return false;
}

const QUADRANT_META = {
  pressure: {
    border: 'border-rose-300',
    bg: 'bg-rose-50/60',
    text: 'text-rose-900',
    hint: '财务/执行风险最高',
  },
  benefit: {
    border: 'border-emerald-300',
    bg: 'bg-emerald-50/60',
    text: 'text-emerald-900',
    hint: '下行风险最小',
  },
  dual: {
    border: 'border-amber-300',
    bg: 'bg-amber-50/60',
    text: 'text-amber-900',
    hint: '收益与代价并存',
  },
  watch: {
    border: 'border-stone-300',
    bg: 'bg-stone-50/70',
    text: 'text-stone-800',
    hint: '潜在狙击 / 制衡',
  },
} as const;

function strengthBars(strength: number): string {
  return strength >= 4 ? '⚡⚡⚡ 强' : strength >= 2 ? '⚡⚡ 中' : '⚡ 弱';
}

function StakeholderQuadrant(props: {
  title: string;
  tone: keyof typeof QUADRANT_META;
  rows: Array<{ item: NonNullable<NewsArticle['stakeholderImpact']>[number]; index: number }>;
  expandedIndex: number | null;
  onToggle: (index: number) => void;
  watchMetrics: Array<{ label: string; note: string }>;
}) {
  const { title, tone, rows, expandedIndex, onToggle, watchMetrics } = props;
  const meta = QUADRANT_META[tone];
  return (
    <div className={`rounded-xl border ${meta.border} ${meta.bg} p-3 space-y-2`}>
      <div className="flex items-center justify-between gap-2">
        <div className={`text-xs font-serif font-black ${meta.text}`}>{title}</div>
        <div className="text-[10px] text-stone-500 shrink-0">{meta.hint}</div>
      </div>
      {rows.length === 0 ? (
        <p className="text-[11px] text-stone-400">暂无该角色</p>
      ) : (
        rows.map(({ item, index }) => {
          const expanded = expandedIndex === index;
          return (
            <div
              key={`${item.name}-${index}`}
              className="rounded-lg border border-white/70 bg-white/85 p-2.5 space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-serif font-bold text-stone-900 leading-snug">
                  {item.name}
                </span>
                <span className="text-[10px] font-mono text-stone-500 shrink-0">
                  {strengthBars(item.strength)}
                </span>
              </div>
              {item.chips && (
                <div className="text-[11px] text-stone-600 leading-relaxed">
                  <span className="font-bold text-stone-500">核心筹码：</span>
                  {item.chips}
                </div>
              )}
              <p className={`text-[11px] text-stone-700 leading-relaxed ${expanded ? '' : 'line-clamp-2'}`}>
                {item.why}
              </p>
              <button
                type="button"
                onClick={() => onToggle(index)}
                className="text-[10px] text-[#0284C7] hover:text-sky-900 font-serif font-bold cursor-pointer"
              >
                {expanded ? '收起利害推演' : '展开利害推演'}
              </button>
              {expanded && (
                <div className="pt-1.5 border-t border-stone-200/70 text-[10px] text-stone-500 space-y-1">
                  <div>
                    方向：{item.direction === 'benefit' ? '受益' : item.direction === 'pressure' ? '承压' : '中性'}
                    {' '}· 强度：{item.strength}/5
                  </div>
                  <div>
                    核心观测：{watchMetrics.map((metric) => metric.label).join(' · ') || '暂无'}
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

/** 三层折叠分组外壳：整行标题可点击展开/收起 */
function GroupFold(props: {
  open: boolean;
  label: string;
  desc: string;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const { open, label, desc, onToggle, children } = props;
  return (
    <section className="rounded-2xl border-2 border-stone-800 bg-white shadow-xs overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 text-left bg-stone-100 hover:bg-stone-200/80 transition-colors"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <svg
            className={`w-3.5 h-3.5 text-stone-400 shrink-0 transition-transform duration-200 ${open ? 'rotate-90' : ''}`}
            viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
          <span className="text-sm font-serif font-black text-stone-950 tracking-wide">{label}</span>
          <span className="hidden lg:inline text-[11px] text-stone-500 font-sans font-normal truncate">{desc}</span>
        </span>
        <span className="text-[10px] font-mono text-stone-400 shrink-0 px-2 py-0.5 rounded border border-stone-300">
          {open ? '收起 ▲' : '展开 ▼'}
        </span>
      </button>
      {open && (
        <div className="p-3 sm:p-4 space-y-4 bg-[#F7F4EF] border-t-2 border-stone-200">{children}</div>
      )}
    </section>
  );
}

export const SevenElementsTab: React.FC<SevenElementsTabProps> = ({
  article,
  onRunSkill,
  contextArticles = [],
  onOpenArticle,
  onOpenTermExplain,
  guestDeepExhausted = false,
  onGuestQuotaExhausted,
  onRegenerate,
  regenerating = false,
}) => {

  const [timelineBusy, setTimelineBusy] = React.useState(false);
  const [stakeBusy, setStakeBusy] = React.useState(false);
  const [logicBusy, setLogicBusy] = React.useState(false);
  const [debateBusy, setDebateBusy] = React.useState(false);
  const [relBusy, setRelBusy] = React.useState(false);
  const [expandedStakeholderIndex, setExpandedStakeholderIndex] = React.useState<number | null>(null);
  // —— 三层折叠分组（核心结论默认展开；证据佐证 / 推演视角默认收起）——
  const [open, setOpen] = React.useState<{ core: boolean; evidence: boolean; scenario: boolean }>({
    core: true,
    evidence: false,
    scenario: false,
  });
  const [genAllBusy, setGenAllBusy] = React.useState(false);

  // 五类按需 AI 要素的就绪状态（用于“一键补齐”与总览提示）
  const readyKeys = ['timeline', 'stakeholders', 'corelogic', 'debate', 'relatednews'] as const;
  const elementReady: Record<(typeof readyKeys)[number], boolean> = {
    timeline: Array.isArray(article.backstoryTimeline) && article.backstoryTimeline.length > 0,
    stakeholders: Array.isArray(article.stakeholderImpact) && article.stakeholderImpact.length > 0,
    corelogic: !!article.coreLogic,
    debate: !!article.bullBearDebate,
    relatednews: Array.isArray(article.relatedNews) && article.relatedNews.length > 0,
  };
  const elementNames: Record<(typeof readyKeys)[number], string> = {
    timeline: '全景时间轴',
    stakeholders: '影响力与利益方',
    corelogic: '底层逻辑',
    debate: '正反方博弈',
    relatednews: '相关新闻线索',
  };
  const missingElements = readyKeys.filter((k) => !elementReady[k]);
  const allOpen = open.core && open.evidence && open.scenario;

  // 一键补齐缺失要素：固定顺序逐个生成，成功后以最新合并文章继续下一项
  const generateAll = async () => {
    if (guestDeepExhausted) {
      onGuestQuotaExhausted?.();
      return;
    }
    if (!onRunSkill || genAllBusy || missingElements.length === 0) return;
    setGenAllBusy(true);
    let cur: NewsArticle = article;
    try {
      for (const k of missingElements) {
        const next = await onRunSkill(k, cur);
        if (next) cur = next;
      }
    } finally {
      setGenAllBusy(false);
    }
  };

  const contextualRelated = React.useMemo(
    () => findContextualArticles(article, contextArticles, 4),
    [article, contextArticles]
  );
  const localRelated = React.useMemo(
    () => contextualRelated.map((item) => item.article),
    [contextualRelated]
  );
  const relatedReasons = React.useMemo(
    () => new Map(contextualRelated.map((item) => [String(item.article.id), item.reasons])),
    [contextualRelated]
  );

  // 静默降级：站内相关阅读不足时自动补一次 AI 线索，不再让用户点按钮。
  const autoRelatedTriedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!onRunSkill || guestDeepExhausted) return;
    const existing = localRelated.length + (article.relatedNews?.length || 0);
    if (existing >= 3) return;
    if (autoRelatedTriedRef.current === article.id) return;
    autoRelatedTriedRef.current = article.id;
    let cancelled = false;
    setRelBusy(true);
    void onRunSkill('relatednews', article)
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setRelBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [article.id, article.relatedNews, localRelated.length, onRunSkill, guestDeepExhausted]);

  // 时间轴：展示前先做严格边界过滤（早于本条事件、去掉本条自身、精确日期修正）
  const timelineResult = React.useMemo(
    () =>
      sanitizeBackstoryTimeline(article.backstoryTimeline, {
        eventDate: article.publishedAt || article.sourceDate || article.date,
        articleTitle: article.title,
      }),
    [article.backstoryTimeline, article.publishedAt, article.sourceDate, article.date, article.title]
  );
  const displayTimeline = timelineResult.nodes;

  // 静默降级：没有前情时间轴时自动补一次，不再让用户点按钮
  const autoTimelineTriedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!onRunSkill || guestDeepExhausted) return;
    if (displayTimeline.length >= 3) return;
    if (autoTimelineTriedRef.current === article.id) return;
    autoTimelineTriedRef.current = article.id;
    let cancelled = false;
    setTimelineBusy(true);
    void onRunSkill('timeline', article)
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setTimelineBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [article.id, displayTimeline.length, onRunSkill, guestDeepExhausted]);

  // 静默降级：正反方博弈缺失时自动补一次
  const autoDebateTriedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!onRunSkill || guestDeepExhausted) return;
    const debate = article.bullBearDebate;
    if (debate?.bull?.length && debate?.bear?.length) return;
    if (autoDebateTriedRef.current === article.id) return;
    autoDebateTriedRef.current = article.id;
    let cancelled = false;
    setDebateBusy(true);
    void onRunSkill('debate', article)
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setDebateBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [article.id, article.bullBearDebate, onRunSkill, guestDeepExhausted]);

  // 静默降级：利益相关方不足 3 个时自动补一次
  const autoStakeTriedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!onRunSkill || guestDeepExhausted) return;
    if (Array.isArray(article.stakeholderImpact) && article.stakeholderImpact.length >= 3) return;
    if (autoStakeTriedRef.current === article.id) return;
    autoStakeTriedRef.current = article.id;
    let cancelled = false;
    setStakeBusy(true);
    void onRunSkill('stakeholders', article)
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setStakeBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [article.id, article.stakeholderImpact, onRunSkill, guestDeepExhausted]);

  const watchPointSet = React.useMemo(() => groundedWatchPointSet(article), [article]);
  const aiWatchMetrics = (article.coreLogic?.watchMetrics || []).filter((metric) => metric.label);
  const useAiMetrics = aiWatchMetrics.length >= 3;
  const watchMetrics = useAiMetrics ? aiWatchMetrics : watchPointSet.metrics;
  const watchDomain = useAiMetrics
    ? article.coreLogic?.industryDomain || watchPointSet.domain
    : watchPointSet.domain;
  const { sevenElements } = article;
  const frameworkStatus = React.useMemo(() => assessArticleAnalysisStatus(article), [article]);
  const debateVerdict = article.bullBearDebate?.verdict;
  const debateVerdictLabel =
    debateVerdict === 'bull'
      ? '正方占优'
      : debateVerdict === 'bear'
        ? '反方占优'
        : debateVerdict === 'balanced'
          ? '势均力敌'
          : debateVerdict === 'conditional'
            ? '取决于关键变量'
            : '当前力量判断';
  const debateVerdictClass =
    debateVerdict === 'bull'
      ? 'bg-emerald-50/70 border-emerald-500 text-emerald-950'
      : debateVerdict === 'bear'
        ? 'bg-red-50/70 border-red-400 text-red-950'
        : debateVerdict === 'conditional'
          ? 'bg-amber-50/70 border-amber-400 text-amber-950'
          : 'bg-stone-100 border-stone-400 text-stone-800';
  const SEVEN_ELEMENTS_MIN_CONFIDENCE = 60;
  const rawConfidence = Number(sevenElements?.aiVerdict?.confidenceScore || 0);
  const qualityIssues = article.sevenElementsQuality?.issues || [];
  const qualityFailed = article.sevenElementsQuality?.passed === false;
  const lowConfidence =
    qualityFailed || (rawConfidence > 0 && rawConfidence < SEVEN_ELEMENTS_MIN_CONFIDENCE);
  const roleEntities = article.sevenElementsQuality?.roleEntities || [];
  const intelStatus = /消息称|据悉|据传|传闻|爆料|未官宣|知情人士/.test(
    `${article.title || ''} ${article.summary || ''}`
  )
    ? '行业爆料（未官宣）'
    : `${article.sourceName || '公开来源'} · 公开报道`;
  const multiSourcesRaw = (article.rippleEffect as any)?.multiSources as
    | Array<{ sourceName: string; tier: string; stance: string; verified?: boolean; excerpt?: string }>
    | undefined;

  const sourceMatrix = React.useMemo(() => {
    // 引述溯源：正文里出现的“据《华尔街日报》报道”等，必须计入信源矩阵
    const attributionText = `${article.title || ''}\n${article.summary || ''}\n${article.content || ''}\n${article.oneSentenceVerdict || ''}`;
    const attribution = extractAttributionSources(attributionText);

    const tierRank = (tier: string) => {
      if (/Tier 1|一级/.test(tier)) return 3;
      if (/Tier 2|二级/.test(tier)) return 2;
      if (/Tier 3|三级/.test(tier)) return 1;
      return 0;
    };

    const mergeSources = (base: SourceItem[]): SourceItem[] => {
      const merged = new Map<string, SourceItem>();
      for (const item of [...attribution, ...base]) {
        const key = sourceGroupKey(item.sourceName, '') || String(item.sourceName || '').toLowerCase();
        if (!key) continue;
        const existing = merged.get(key);
        if (!existing) {
          merged.set(key, item);
          continue;
        }
        merged.set(key, {
          sourceName: existing.sourceName || item.sourceName,
          tier: tierRank(item.tier) > tierRank(existing.tier) ? item.tier : existing.tier,
          stance:
            existing.stance && existing.stance !== '未判断' ? existing.stance : item.stance || existing.stance,
          verified: Boolean(existing.verified || item.verified),
          excerpt: existing.excerpt || item.excerpt,
          url: existing.url || item.url,
          role: existing.role || item.role,
          isAttribution: Boolean(existing.isAttribution || item.isAttribution),
        });
      }
      return [...merged.values()];
    };

    if (Array.isArray(multiSourcesRaw) && multiSourcesRaw.length > 0) {
      return {
        synthesized: false,
        items: mergeSources(
          multiSourcesRaw.map((item) => ({ ...item, verified: item.verified === true }))
        ),
      };
    }

    const list: SourceItem[] = [];

    if (article.sourceName) {
      list.push({
        sourceName: article.sourceName,
        tier: '本文来源',
        stance: '未判断',
        verified: false,
        excerpt: article.summary || article.title,
        url: article.sourceUrl,
      });
    }

    if (Array.isArray(article.evidenceChain) && article.evidenceChain.length > 0) {
      for (const ev of article.evidenceChain) {
        if (ev.sourceName && !list.some((item) => item.sourceName === ev.sourceName)) {
          list.push({
            sourceName: ev.sourceName,
            tier: '证据链',
            stance: '未判断',
            verified: ev.verificationStatus === 'linked',
            excerpt: ev.quote || ev.claim || ev.sourceFact,
            url: ev.sourceUrl || undefined,
          });
        }
      }
    }

    if (localRelated && localRelated.length > 0) {
      for (const rel of localRelated) {
        const sName = rel.sourceName || '站内相关稿';
        if (!list.some((item) => item.sourceName === sName)) {
          list.push({
            sourceName: sName,
            tier: '站内相关',
            stance: '未判断',
            verified: false,
            excerpt: rel.title,
          });
        }
      }
    }

    return { synthesized: true, items: mergeSources(list) };
  }, [multiSourcesRaw, article, localRelated]);
  const effectiveMultiSources = sourceMatrix.items;
  const sourcesSynthesized = sourceMatrix.synthesized;

  const [enrichBusy, setEnrichBusy] = React.useState(false);
  const [locateNotice, setLocateNotice] = React.useState('');
  const handleTriggerEnrich = async () => {
    if (!onRunSkill || enrichBusy) return;
    setEnrichBusy(true);
    try {
      await onRunSkill('enrich', article);
    } finally {
      setEnrichBusy(false);
    }
  };

  return (
    <div className="space-y-5 font-sans">
      {/* 总览工具条：默认只显示生成进度和必要操作。 */}
      <div className="bg-white border border-stone-300 rounded-xl px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#E3120B] shrink-0" />
            <h3 className="text-sm font-serif font-black text-stone-950">事实与分析</h3>
          </div>
          <p className="text-[11px] leading-relaxed text-stone-500 mt-0.5">
            {missingElements.length > 0 ? (
              <>仍有 <b className="text-stone-800">{missingElements.length}</b> 项未生成：{missingElements.map((k) => elementNames[k]).join(' · ')}</>
            ) : (
              <>核心内容与扩展分析均已生成</>
            )}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="font-serif font-bold text-stone-600">
              分析框架 {frameworkStatus.readyCount}/{frameworkStatus.total} · {frameworkStatus.domain}
            </span>
            {frameworkStatus.modules.map((module) => (
              <span
                key={module.id}
                title={module.detail}
                className={`px-1.5 py-0.5 rounded border font-mono ${
                  module.status === 'ready'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : module.status === 'blocked'
                      ? 'bg-red-50 text-red-700 border-red-200'
                      : module.status === 'fallback'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-stone-50 text-stone-400 border-stone-200'
                }`}
              >
                {module.label}
                {module.status === 'ready' ? ' ✓' : module.status === 'blocked' ? ' ✕' : module.status === 'fallback' ? ' ◐' : ' ·'}
              </span>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {onRunSkill && (
            <button
              type="button"
              onClick={generateAll}
              disabled={genAllBusy || missingElements.length === 0 || guestDeepExhausted}
              title={guestDeepExhausted ? '游客深度解读额度已用尽，请注册后继续' : undefined}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-stone-950 text-xs font-serif font-bold transition-colors"
            >
              {genAllBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {genAllBusy
                ? '正在逐项补齐…'
                : guestDeepExhausted
                  ? '额度已用尽 · 去注册'
                  : missingElements.length > 0
                    ? '补齐缺失项'
                    : '要素已齐全 ✓'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen({ core: !allOpen, evidence: !allOpen, scenario: !allOpen })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-300 text-stone-700 text-xs font-serif font-bold transition-colors"
          >
            {allOpen ? '全部收起' : '全部展开'}
          </button>
        </div>
      </div>

      {/* 组一：核心结论（默认展开）—— 事件模型 + 底层逻辑 */}
      <GroupFold
        open={open.core}
        label="核心结论"
        desc="事件模型 · 底层逻辑 —— 快速看懂：发生了什么、本质是什么"
        onToggle={() => setOpen((o) => ({ ...o, core: !o.core }))}
      >
      <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div className="flex items-center space-x-2">
            <Activity className="w-5 h-5 text-[#E3120B]" />
            <h3 className="text-base font-serif font-bold text-stone-950">
              事件模型 · 一页看懂
            </h3>
          </div>
          <span className="text-[11px] text-stone-400 font-mono">七要素整合版</span>
        </div>

        {sevenElements && lowConfidence ? (
          /* 质量闸门：低于 60 分的结构化结果不直接展示，避免把半成品推给用户 */
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-serif font-black text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>本次七要素未达展示阈值</span>
            </div>
            <p className="text-xs text-amber-900 leading-relaxed">
              {rawConfidence > 0 && rawConfidence < SEVEN_ELEMENTS_MIN_CONFIDENCE && (
                <>模型自评 <b>{rawConfidence}/100</b>，低于 {SEVEN_ELEMENTS_MIN_CONFIDENCE} 分展示阈值。</>
              )}
              {qualityIssues.length > 0 && (
                <>服务端校验发现：{qualityIssues.slice(0, 3).join('；')}。</>
              )}
              为避免把未达标的分析直接展示，本卡片已拦截。你可以重新生成，或到设置中切换更强的 AI 通道后重试。
            </p>
            {roleEntities.length > 0 && (
              <p className="text-[11px] text-amber-800 leading-relaxed">
                原文检测到角色实体：{roleEntities.slice(0, 6).join('、')}
              </p>
            )}
            {onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                disabled={regenerating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-serif font-bold transition-colors"
              >
                {regenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {regenerating ? '正在重新生成…' : '重新生成七要素'}
              </button>
            )}
          </div>
        ) : (
          <>
            {/* AI 裁决徽标（如存在） */}
            {sevenElements?.aiVerdict && (
              <div className="bg-stone-950 text-stone-100 rounded-xl p-4 border border-stone-800 flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-serif font-bold text-red-500">
                  <Sparkles className="w-3.5 h-3.5" /> AI 解读：{sevenElements.aiVerdict.verdictSummary}
                </span>
                <span className="ml-auto flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-stone-800 text-stone-300 border border-stone-700">
                    情报状态：{intelStatus}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      rawConfidence >= 75
                        ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
                        : 'bg-amber-950 text-amber-300 border-amber-800'
                    }`}
                    title="模型自报置信度不是经历史数据校准的真实概率，只能作为相对强弱提示。"
                  >
                    {rawConfidence > 0 ? `模型自评 ${rawConfidence}/100 · 未校准` : '模型未提供自评'}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800">波动 {sevenElements.aiVerdict.volatility}</span>
                  <span className="px-2 py-0.5 rounded bg-red-950 text-red-300 border border-red-800 font-bold">行动 {sevenElements.aiVerdict.actionLevel}</span>
                </span>
              </div>
            )}

            {/* 七要素表：逐项展示，不再重复拼接同一段文字 */}
            {sevenElements && (
              <div className="overflow-hidden rounded-xl border border-stone-200 bg-white">
                {(['what', 'who', 'when', 'where', 'why', 'how', 'soWhat'] as const).map((key, index) => {
                  const val = (sevenElements as any)[key];
                  if (!val || !String(val).trim()) return null;
                  const meta = FIELD_LABEL[key];
                  return (
                    <div
                      key={key}
                      className={`flex flex-col sm:flex-row gap-1 sm:gap-3 px-3 py-2.5 ${
                        index > 0 ? 'border-t border-stone-100' : ''
                      }`}
                    >
                      <div className="sm:w-24 shrink-0 flex items-center gap-1.5 text-xs font-serif font-bold text-stone-500">
                        <span className="shrink-0">{meta.icon}</span>
                        <span>{meta.short}</span>
                      </div>
                      <div className="min-w-0 text-xs text-stone-800 leading-relaxed">
                        <KeyTermHighlight
                          text={val}
                          entities={(article.entityMentions || []).map((e) => e.name)}
                          onOpenTermExplain={onOpenTermExplain}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

      </div>

      {/* ② 多源验证：哪些媒体也报道了同一事件 */}
      <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div className="flex items-center space-x-2">
            <Lightbulb className="w-5 h-5 text-amber-600" />
            <h3 className="text-base font-serif font-bold text-stone-950">
              底层逻辑 · 本质与核心机制
            </h3>
          </div>
          {article.coreLogic && (
            <span className="text-[11px] font-mono text-stone-400">第一性视角</span>
          )}
        </div>

        {!article.coreLogic || !article.coreLogic.essence ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>本条还没有底层逻辑分析。点击右侧按钮，AI 会提炼这件事的本质与核心机制。</span>
            </div>
            <button
              onClick={async () => {
                if (guestDeepExhausted) {
                  onGuestQuotaExhausted?.();
                  return;
                }
                if (!onRunSkill || logicBusy) return;
                setLogicBusy(true);
                try {
                  await onRunSkill('corelogic', article);
                } finally {
                  setLogicBusy(false);
                }
              }}
              disabled={!onRunSkill || logicBusy || guestDeepExhausted}
              title={guestDeepExhausted ? '游客深度解读额度已用尽，请注册后继续' : undefined}
              className="inline-flex items-center gap-1.5 shrink-0 justify-center px-3 py-1.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed text-stone-950 font-serif font-bold rounded-lg border border-amber-600/60 transition-all"
            >
              {logicBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lightbulb className="w-3.5 h-3.5" />}
              {logicBusy
                ? 'AI 正在剖析底层逻辑…（10-30 秒）'
                : guestDeepExhausted
                  ? '额度已用尽 · 去注册'
                  : '生成底层逻辑分析'}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* 本质（一句话大字） */}
            <div className="bg-stone-950 text-stone-100 rounded-xl p-5 border-l-4 border-amber-400">
              <div className="text-[10px] font-serif font-bold text-amber-400 uppercase tracking-wider mb-1.5">
                本质
              </div>
              <p className="text-base sm:text-lg font-serif font-black leading-snug">
                {article.coreLogic.essence}
              </p>
            </div>

            {/* 核心逻辑点 */}
            <div className="space-y-2">
              <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">
                核心逻辑
              </div>
              {article.coreLogic.points.map((pt, i) => (
                <div key={i} className="flex items-start gap-2.5 text-sm bg-stone-50 border border-stone-200 rounded-xl px-3.5 py-2.5">
                  <span className="mt-0.5 shrink-0 w-5 h-5 rounded-full bg-amber-100 text-amber-700 text-[11px] font-serif font-black flex items-center justify-center">
                    {i + 1}
                  </span>
                  <p className="text-stone-800 leading-relaxed whitespace-pre-wrap">
                    {pt}
                  </p>
                </div>
              ))}
            </div>

            {/* 反直觉点 */}
            {article.coreLogic.counterIntuitive && (
              <div className="px-4 py-3 bg-purple-50 border border-purple-200 rounded-xl text-xs text-purple-900 leading-relaxed">
                <span className="font-serif font-bold mr-1">⚠ 最反直觉/易误读：</span>
                {article.coreLogic.counterIntuitive}
              </div>
            )}

            {/* 可验证盯盘数据点：按行业给指标，避免把金融模板套到文娱/教育等新闻 */}
            <div className="rounded-xl border border-stone-200 bg-stone-50/80 px-3.5 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-serif font-bold text-stone-800">
                  <Activity className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>机制验证盯盘数据点</span>
                </div>
                <span className="text-[10px] font-mono text-stone-400">{watchDomain}</span>
              </div>
              {watchMetrics.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {watchMetrics.map((metric, index) => (
                    <div key={index} className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
                      <div className="text-[11px] font-serif font-bold text-stone-900 leading-snug">
                        {metric.label}
                      </div>
                      <div className="mt-0.5 text-[10px] text-stone-500 leading-relaxed">
                        {metric.note}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-stone-500">
                  暂无可用实体/赛道锚点 — 请先完成深度分析。
                </p>
              )}
            </div>
            <p className="text-[10px] text-stone-400 border-t border-stone-100 pt-2">
              口径：本质与核心逻辑为 AI 第一性视角的提炼（非事实结论），用于帮助跳出事件本身理解结构性机制。
            </p>
          </div>
        )}
      </div>

      {/* ⑥ 正反方博弈 */}
      </GroupFold>

      {/* 组二：证据佐证 —— 多源验证 + 相关新闻 */}
      <GroupFold
        open={open.evidence}
        label="证据佐证"
        desc="多源验证 · 相关新闻 —— 谁也在说、还能读什么（站内优先 + AI 补充线索）"
        onToggle={() => setOpen((o) => ({ ...o, evidence: !o.evidence }))}
      >
      <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 shadow-xs space-y-4 selection:bg-stone-200 selection:text-stone-900">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div className="flex items-center space-x-2">
            <Radio className="w-5 h-5 text-emerald-600" />
            <h3 className="text-base font-serif font-bold text-stone-950">
              来源线索核对 · 谁也在说这件事
            </h3>
          </div>
          {effectiveMultiSources && effectiveMultiSources.length > 0 && (
            <span className="text-[11px] font-mono text-stone-400">
              已列出 {effectiveMultiSources.length} 条多源交叉线索 · {effectiveMultiSources.filter((m) => m.stance === '中性').length} 条中性
            </span>
          )}
        </div>

        {effectiveMultiSources.length === 0 ? (
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 px-4 py-5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" />
              <span>
                本条尚未完成 AI 深度解读，暂无列出的多源核查线索。
              </span>
            </div>
            {onRunSkill && (
              <button
                onClick={handleTriggerEnrich}
                disabled={enrichBusy}
                className="shrink-0 px-3.5 py-1.5 bg-stone-900 hover:bg-[#E3120B] text-white font-serif font-bold rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {enrichBusy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                    <span>正在深度解析多源线索…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>立即触发 AI 多源核查</span>
                  </>
                )}
              </button>
            )}
          </div>
        ) : (
          (() => {
            const c = mediaConsensusModel(effectiveMultiSources);
            const hasDissent = c.dissent.length > 0;
            return (
              <div className="space-y-3">
                {sourcesSynthesized && (
                  <p className="text-[11px] leading-relaxed text-amber-950 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    这些条目来自本文来源、证据链和站内相关稿。这里不做媒体一致性判断，引句也只有核验通过才算已核对。
                  </p>
                )}
                {!sourcesSynthesized && (
                  <>
                    {c.singleSource ? (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 leading-relaxed">
                        <div className="font-serif font-bold">⚠ 单源线索 · 无法交叉印证</div>
                        <p className="mt-1">{c.verdict}</p>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl text-center">
                            <div className="text-xl font-serif font-black text-stone-950 font-mono">{c.total}</div>
                            <div className="text-[10px] text-stone-500 mt-0.5">已追踪信源</div>
                          </div>
                          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center">
                            <div className="text-xl font-serif font-black text-emerald-800 font-mono">{c.tier1}</div>
                            <div className="text-[10px] text-emerald-700 mt-0.5">Tier 1 一手源</div>
                          </div>
                          <div className="p-3 bg-sky-50 border border-sky-200 rounded-xl text-center">
                            <div className="text-xl font-serif font-black text-sky-800 font-mono">{c.diffusion}</div>
                            <div className="text-[10px] text-sky-700 mt-0.5">编译/扩散源</div>
                          </div>
                          <div className={`p-3 rounded-xl border text-center ${
                            hasDissent ? 'bg-amber-50 border-amber-200' : 'bg-stone-50 border-stone-200'
                          }`}>
                            <div className={`text-xl font-serif font-black font-mono ${hasDissent ? 'text-amber-700' : 'text-stone-400'}`}>
                              {c.neg + c.warn}
                            </div>
                            <div className={`text-[10px] mt-0.5 ${hasDissent ? 'text-amber-700' : 'text-stone-400'}`}>
                              相反/警示论调
                            </div>
                          </div>
                        </div>

                        {/* 一致性结论：只有出现多家信源时才谈“方向一致” */}
                        <div className={`px-4 py-3 rounded-xl border-l-4 text-xs leading-relaxed ${
                          hasDissent || c.tier1 <= 1
                            ? 'bg-amber-50/70 border-amber-400 text-amber-950'
                            : 'bg-emerald-50/70 border-emerald-500 text-emerald-950'
                        }`}>
                          <span className="font-serif font-bold mr-1.5">
                            {hasDissent
                              ? '⚠ 存在分歧'
                              : c.tier1 === 0
                                ? '⚠ 缺 Tier 1 一手源'
                                : c.tier1 === 1
                                  ? '⚠ 单核源 + 扩散'
                                  : '✓ 多源一致'}：
                          </span>
                          {c.verdict}
                        </div>
                      </>
                    )}
                  </>
                )}

                {/* 来源明细一览 */}
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-serif font-bold text-stone-700">已知交叉线索列表：</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {effectiveMultiSources.map((item, idx) => (
                      <div key={idx} className="p-2.5 bg-stone-50 border border-stone-200 rounded-xl flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-serif font-bold text-stone-900 truncate">{item.sourceName}</span>
                            {item.tier && (
                              <span className="text-[9px] font-mono px-1.5 py-0.2 bg-stone-200/80 text-stone-600 rounded">
                                {item.tier.startsWith('Tier 1')
                                  ? 'Tier 1'
                                  : item.tier.startsWith('Tier 2')
                                    ? 'Tier 2'
                                    : item.tier.startsWith('Tier 3')
                                      ? 'Tier 3'
                                      : item.tier}
                              </span>
                            )}
                            {item.role && (
                              <span className="text-[9px] font-serif px-1.5 py-0.2 bg-sky-50 text-sky-700 border border-sky-200 rounded">
                                {item.role}
                              </span>
                            )}
                            {item.isAttribution && (
                              <span className="text-[9px] font-serif px-1.5 py-0.2 bg-purple-50 text-purple-700 border border-purple-200 rounded">
                                引述溯源
                              </span>
                            )}
                          </div>
                          {item.excerpt && (
                            <p className="text-[11px] text-stone-600 leading-snug line-clamp-2">
                              {item.excerpt}
                              {item.url && (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="ml-1 text-[10px] text-sky-700 underline decoration-dotted underline-offset-2 hover:text-sky-900 whitespace-nowrap"
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  原句锚点 ↗
                                </a>
                              )}
                              {!item.url && (
                                <button
                                  type="button"
                                  className="ml-1 text-[10px] text-stone-600 underline decoration-dotted underline-offset-2 hover:text-stone-900 whitespace-nowrap"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    const found = locateExcerptInArticleBody(item.excerpt || '');
                                    setLocateNotice(
                                      found
                                        ? '已在本文正文中定位并高亮该引句'
                                        : '本文正文片段中未找到该引句，它可能来自摘要或结构化字段'
                                    );
                                  }}
                                >
                                  在本文定位 ↗
                                </button>
                              )}
                            </p>
                          )}
                          {!item.excerpt && item.url && (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[10px] text-sky-700 underline decoration-dotted underline-offset-2 hover:text-sky-900"
                              onClick={(event) => event.stopPropagation()}
                            >
                              查看原文 ↗
                            </a>
                          )}
                        </div>
                        <span className={`shrink-0 text-[10px] px-2 py-0.5 rounded font-mono font-bold ${
                          item.stance === '正面' ? 'bg-sky-100 text-sky-800 border border-sky-200' : item.stance === '负面' || item.stance === '预警' ? 'bg-amber-100 text-amber-900 border border-amber-300' : 'bg-stone-200 text-stone-700 border border-stone-300'
                        }`}>
                          {item.stance || '中性'}
                        </span>
                      </div>
                    ))}
                  </div>
                  {locateNotice && (
                    <p className="text-[10px] text-stone-500">{locateNotice}</p>
                  )}
                </div>

                {/* 底部一键 AI 深度挖掘触发按钮 */}
                {onRunSkill && (
                  <div className="pt-2 border-t border-stone-100 flex items-center justify-between text-[11px] text-stone-500">
                    <span>
                      {sourcesSynthesized
                        ? `已列出 ${effectiveMultiSources.length} 条线索，不是多源核验结论`
                        : `模型列出 ${effectiveMultiSources.length} 条来源线索`}
                    </span>
                    <button
                      onClick={handleTriggerEnrich}
                      disabled={enrichBusy}
                      title="当前为站内语料 + 模型核查，未接入实时联网搜索"
                      className="text-[#0284C7] hover:text-sky-900 font-serif font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {enrichBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3 text-amber-500" />}
                      <span>{enrichBusy ? '正在重诊…' : 'AI 重新核查公开线索'}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })()
        )}
      </div>

      {/* ③ 全景时间轴：本篇之前的关键相关节点 */}
      <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div className="flex items-center space-x-2">
            <Newspaper className="w-5 h-5 text-[#0284C7]" />
            <h3 className="text-base font-serif font-bold text-stone-950">
              相关新闻 · 一起看
            </h3>
          </div>
          {(localRelated.length > 0 || (article.relatedNews || []).length > 0) && (
            <span className="text-[11px] font-mono text-stone-400">
              {localRelated.length} 篇站内 + {(article.relatedNews || []).length} 条 AI 线索
            </span>
          )}
        </div>

        {relBusy && localRelated.length === 0 && (!article.relatedNews || article.relatedNews.length === 0) ? (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
              <span>正在自动补全相关阅读…</span>
            </div>
            {[0, 1].map((item) => (
              <div
                key={item}
                className="h-14 rounded-xl border border-stone-200 bg-stone-100/70 animate-pulse"
              />
            ))}
          </div>
        ) : localRelated.length === 0 && (!article.relatedNews || article.relatedNews.length === 0) ? (
          <p className="text-xs text-stone-500 leading-relaxed">
            暂无可用的站内相关阅读；AI 线索生成后会显示在这里。
          </p>
        ) : (
          <div className="space-y-3">
            {/* 本地真实（可点击） */}
            {localRelated.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">
                  站内同题材文章（真实 · 点击打开）
                </div>
                {localRelated.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => onOpenArticle && onOpenArticle(r)}
                    disabled={!onOpenArticle}
                    className="w-full text-left flex items-start gap-2.5 px-3 py-2.5 bg-stone-50 hover:bg-sky-50 border border-stone-200 hover:border-sky-300 rounded-xl transition-colors disabled:cursor-default"
                  >
                    <Newspaper className="w-3.5 h-3.5 text-[#0284C7] mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-serif font-bold text-stone-900 leading-snug line-clamp-2">{r.title}</div>
                      <div className="text-[10px] text-stone-400 mt-0.5 font-mono">
                        {(r.sourceName || '').replace(/^www\./, '')} · {(r.publishedAt || r.date || '').toString().slice(0, 16)}
                      </div>
                      {(relatedReasons.get(String(r.id)) || []).length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {(relatedReasons.get(String(r.id)) || []).map((reason) => (
                            <span
                              key={reason}
                              className="text-[9px] font-serif px-1.5 py-0.2 rounded bg-sky-50 text-sky-700 border border-sky-200"
                            >
                              {reason}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
            {/* AI 补充线索 */}
            {article.relatedNews && article.relatedNews.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">
                  AI 补充报道线索（记忆召回 · 非实时联网）
                </div>
                {article.relatedNews.map((n, i) => (
                  <div key={i} className="px-3.5 py-2.5 bg-sky-50/50 border border-sky-200 rounded-xl">
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-serif font-bold text-stone-900 leading-snug flex-1">{n.title}</span>
                      <span className="text-[9px] font-serif px-1.5 py-0.2 rounded bg-amber-50 text-amber-700 border border-amber-200 shrink-0">未核实</span>
                      <span className="text-[10px] font-mono text-sky-700 shrink-0">{n.media}</span>
                    </div>
                    {n.why && <div className="text-[11px] text-stone-500 mt-0.5 leading-relaxed">看点：{n.why}</div>}
                  </div>
                ))}
              </div>
            )}
            <p className="text-[10px] text-stone-400 border-t border-stone-100 pt-2">
              口径：站内文章来自当前语料真实匹配（点击可读全文）；AI 线索为模型记忆中的知名报道标题，可能滞后或有出入，请自行核实原文。
            </p>
          </div>
        )}
      </div>
      </GroupFold>

      {/* 组三：推演视角 —— 全景时间轴 + 影响力与利益方 + 正反方博弈 */}
      <GroupFold
        open={open.scenario}
        label="推演视角"
        desc="全景时间轴 · 影响力利益方 · 正反方博弈 —— 来龙去脉、影响谁、谁的理由更硬"
        onToggle={() => setOpen((o) => ({ ...o, scenario: !o.scenario }))}
      >
      <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div className="flex items-center space-x-2">
            <Clock className="w-5 h-5 text-amber-600" />
            <h3 className="text-base font-serif font-bold text-stone-950">
              全景时间轴 · 在此之前
            </h3>
          </div>
          {displayTimeline.length > 0 && (
            <span className="text-[11px] font-mono text-stone-400">
              {displayTimeline.length} 个关键节点
            </span>
          )}
        </div>

        {timelineBusy && displayTimeline.length === 0 ? (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600" />
              <span>正在自动梳理“在此之前”的前情节点…</span>
            </div>
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-12 rounded-xl border border-stone-200 bg-stone-100/70 animate-pulse" />
            ))}
          </div>
        ) : displayTimeline.length === 0 ? (
          <p className="text-xs text-stone-500 leading-relaxed">
            暂无可用的前情时间轴；AI 梳理完成后会显示在这里。
          </p>
        ) : (
          <div className="relative pl-5 border-l-2 border-amber-300 ml-2 space-y-5">
            {displayTimeline.map((node, idx) => {
              // 自动搜寻语料库中与该前情节点匹配的站内报道
              let matchedArticle: NewsArticle | null = null;
              if (contextArticles && contextArticles.length > 0) {
                const keywords = node.event.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, ' ').split(/\s+/).filter((k) => k.length >= 2);
                for (const art of contextArticles) {
                  if (art.id === article.id) continue;
                  let hits = 0;
                  for (const kw of keywords) {
                    if (art.title.includes(kw) || art.summary?.includes(kw)) hits += 1;
                  }
                  if (hits >= 1) {
                    matchedArticle = art;
                    break;
                  }
                }
              }

              return (
                <div key={idx} className="relative">
                  <span
                    className={`absolute -left-[27px] top-1 w-3.5 h-3.5 rounded-full border-2 border-white shadow ${
                      idx === displayTimeline.length - 1
                        ? 'bg-[#E3120B]'
                        : 'bg-amber-500'
                    }`}
                  />
                  <div className="flex flex-wrap items-center gap-1.5 mb-1">
                    <span className="text-xs font-mono font-bold text-amber-700">{node.date}</span>
                    {node.thread && (
                      <span className="text-[9px] font-serif px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        {node.thread}
                      </span>
                    )}
                    {node.precision && node.precision !== 'day' && (
                      <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-stone-100 text-stone-500 border border-stone-200">
                        {node.precision === 'year' ? '年份级' : '月份级'}
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-serif font-bold text-stone-900 leading-snug">{node.event}</div>
                  {node.relevance && (
                    <div className="text-xs text-stone-500 leading-relaxed mt-0.5">
                      <span className="text-stone-400 font-serif font-bold mr-1">关系：</span>
                      {node.relevance}
                    </div>
                  )}

                  {/* 关联站内文献跳转按钮 */}
                  {matchedArticle && onOpenArticle && (
                    <div className="mt-1.5">
                      <button
                        onClick={() => onOpenArticle(matchedArticle!)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-200/90 rounded-lg text-[11px] text-amber-900 font-serif font-bold transition-all cursor-pointer shadow-2xs"
                        title={`深度调阅历史记录：《${matchedArticle.title}》`}
                      >
                        <BookOpen className="w-3 h-3 text-amber-600 shrink-0" />
                        <span className="truncate max-w-[280px]">关联站内文献：《{matchedArticle.title}》</span>
                        <ArrowRight className="w-3 h-3 text-amber-600 shrink-0" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {displayTimeline.length < 3 && (
              <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                前情节点较少（{displayTimeline.length} 条），AI 可能未覆盖完整脉络；建议结合原文与相关阅读交叉判断。
              </p>
            )}
            <p className="text-[10px] text-stone-400 pt-1">
              口径：仅展示严格早于本条事件的前情节点；“年份级/月份级”表示日期精度有限，不代表精确到日。
            </p>
          </div>
        )}
      </div>

      {/* ④ 影响力与利益相关方分析 */}
      <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div className="flex items-center space-x-2">
            <Users className="w-5 h-5 text-purple-600" />
            <h3 className="text-base font-serif font-bold text-stone-950">
              影响力与利益相关方
            </h3>
          </div>
          {article.stakeholderImpact && article.stakeholderImpact.length > 0 && (
            <span className="text-[11px] font-mono text-stone-400">
              {article.stakeholderImpact.length} 个受影响方
            </span>
          )}
        </div>

        {stakeBusy && (!article.stakeholderImpact || article.stakeholderImpact.length === 0) ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[0, 1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-28 rounded-xl border border-stone-200 bg-stone-100/70 animate-pulse"
              />
            ))}
          </div>
        ) : !article.stakeholderImpact || article.stakeholderImpact.length === 0 ? (
          <p className="text-xs text-stone-500 leading-relaxed">
            暂无可用的利益相关方分析；AI 生成后会显示在这里。
          </p>
        ) : article.stakeholderImpactQuality?.passed === false ? (
          <div className="rounded-xl border-2 border-purple-300 bg-purple-50 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-serif font-black text-purple-900">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>本次利益相关方分析未通过质量检查</span>
            </div>
            <p className="text-xs text-purple-900 leading-relaxed">
              {(article.stakeholderImpactQuality.issues || []).slice(0, 3).join('；') ||
                '存在片汤话或泛称，已拦截。'}
            </p>
            {onRunSkill && (
              <button
                type="button"
                onClick={async () => {
                  if (stakeBusy) return;
                  setStakeBusy(true);
                  try {
                    await onRunSkill('stakeholders', article);
                  } finally {
                    setStakeBusy(false);
                  }
                }}
                disabled={stakeBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-serif font-bold transition-colors"
              >
                {stakeBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Users className="w-3.5 h-3.5" />}
                {stakeBusy ? '正在重新生成…' : '重新生成影响分析'}
              </button>
            )}
          </div>
        ) : (
          (() => {
            const list = article.stakeholderImpact!;
            const rows = list.map((item, index) => ({ item, index }));
            const roleOf = (item: (typeof list)[number]) =>
              item.role ||
              (item.direction === 'pressure'
                ? '极限承压方'
                : item.direction === 'benefit'
                  ? '最大得益方'
                  : '中性观察方');
            const groups = {
              pressure: rows.filter(({ item }) => roleOf(item) === '极限承压方'),
              benefit: rows.filter(({ item }) => roleOf(item) === '最大得益方'),
              dual: rows.filter(({ item }) => roleOf(item) === '双刃剑博弈方'),
              watch: rows.filter(
                ({ item }) =>
                  roleOf(item) === '观望对抗方' || roleOf(item) === '中性观察方'
              ),
            };
            const toggle = (index: number) =>
              setExpandedStakeholderIndex(expandedStakeholderIndex === index ? null : index);
            return (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">
                  <span>利益对撞矩阵 · 按角色分组</span>
                  <span className="font-mono normal-case tracking-normal text-stone-400">
                    {list.length} 个相关方
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <StakeholderQuadrant
                    title="极限承压方"
                    tone="pressure"
                    rows={groups.pressure}
                    expandedIndex={expandedStakeholderIndex}
                    onToggle={toggle}
                    watchMetrics={watchMetrics}
                  />
                  <StakeholderQuadrant
                    title="最大得益方"
                    tone="benefit"
                    rows={groups.benefit}
                    expandedIndex={expandedStakeholderIndex}
                    onToggle={toggle}
                    watchMetrics={watchMetrics}
                  />
                  <StakeholderQuadrant
                    title="双刃剑博弈方"
                    tone="dual"
                    rows={groups.dual}
                    expandedIndex={expandedStakeholderIndex}
                    onToggle={toggle}
                    watchMetrics={watchMetrics}
                  />
                  <StakeholderQuadrant
                    title="观望对抗方"
                    tone="watch"
                    rows={groups.watch}
                    expandedIndex={expandedStakeholderIndex}
                    onToggle={toggle}
                    watchMetrics={watchMetrics}
                  />
                </div>
                <p className="text-[10px] text-stone-400 border-t border-stone-100 pt-2">
                  口径：角色与方向为 AI 基于本文的判断（strength 1-5），用于快速识别谁承压、谁得益、谁在观望；不构成投资建议。
                </p>
              </div>
            );
          })()
        )}
      </div>

      {/* ⑤ 底层逻辑分析：本质 + 核心逻辑 */}
      <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div className="flex items-center space-x-2">
            <Scale className="w-5 h-5 text-red-500" />
            <h3 className="text-base font-serif font-bold text-stone-950">
              正反方博弈 · 谁的理由更硬
            </h3>
          </div>
          {article.bullBearDebate && (
            <span className="text-[11px] font-mono text-stone-400">多空对阵</span>
          )}
        </div>

        {debateBusy && (!article.bullBearDebate || !article.bullBearDebate.bull) ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[0, 1].map((item) => (
              <div
                key={item}
                className="h-32 rounded-xl border border-stone-200 bg-stone-100/70 animate-pulse"
              />
            ))}
          </div>
        ) : !article.bullBearDebate || !article.bullBearDebate.bull ? (
          <p className="text-xs text-stone-500 leading-relaxed">
            暂无可用的正反方博弈；AI 生成后会显示在这里。
          </p>
        ) : article.bullBearDebateQuality?.passed === false ? (
          <div className="rounded-xl border-2 border-red-300 bg-red-50 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-serif font-black text-red-900">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>本次正反方博弈未通过质量检查</span>
            </div>
            <p className="text-xs text-red-900 leading-relaxed">
              {(article.bullBearDebateQuality.issues || []).slice(0, 3).join('；') ||
                '论据不足或存在空泛口号，已拦截。'}
            </p>
            {onRunSkill && (
              <button
                type="button"
                onClick={async () => {
                  if (debateBusy) return;
                  setDebateBusy(true);
                  try {
                    await onRunSkill('debate', article);
                  } finally {
                    setDebateBusy(false);
                  }
                }}
                disabled={debateBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-serif font-bold transition-colors"
              >
                {debateBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Scale className="w-3.5 h-3.5" />}
                {debateBusy ? '正在重新生成…' : '重新生成正反方博弈'}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {article.bullBearDebate.coreDispute && (
              <div className="px-4 py-3 bg-stone-100 border border-stone-300 rounded-xl text-xs text-stone-800 leading-relaxed">
                <span className="font-serif font-bold mr-1">⚖ 核心争议标的：</span>
                {article.bullBearDebate.coreDispute}
              </div>
            )}
            {/* 左右对阵：纯文本，不做机械染色 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl border border-emerald-300 bg-emerald-50/60 overflow-hidden">
                <div className="px-3.5 py-2 bg-emerald-600 text-white text-xs font-serif font-bold flex items-center gap-1.5">
                  <TrendingUpIcon /> 正方 · 支持/乐观
                </div>
                <div className="space-y-2 p-3">
                  {article.bullBearDebate.bull.map((b, i) => (
                    <div key={i} className="text-xs bg-white/70 border border-emerald-200 rounded-lg px-3 py-2">
                      <div className="font-serif font-bold text-emerald-900 leading-snug">{b.point}</div>
                      {b.basis && (
                        <div className="text-[11px] text-stone-600 mt-1 leading-relaxed">
                          <span className="font-bold text-stone-400">依据：</span>
                          {b.basis}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-red-300 bg-red-50/60 overflow-hidden">
                <div className="px-3.5 py-2 bg-red-600 text-white text-xs font-serif font-bold flex items-center gap-1.5">
                  <TrendingDownIcon /> 反方 · 质疑/悲观
                </div>
                <div className="space-y-2 p-3">
                  {article.bullBearDebate.bear.map((b, i) => (
                    <div key={i} className="text-xs bg-white/70 border border-red-200 rounded-lg px-3 py-2">
                      <div className="font-serif font-bold text-red-900 leading-snug">{b.point}</div>
                      {b.basis && (
                        <div className="text-[11px] text-stone-600 mt-1 leading-relaxed">
                          <span className="font-bold text-stone-400">依据：</span>
                          {b.basis}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 终局裁决 + 胜负手 */}
            <div className={`px-4 py-3 rounded-xl border-l-4 text-xs leading-relaxed ${debateVerdictClass}`}>
              <span className="font-serif font-bold mr-1">🎯 终局裁决 · {debateVerdictLabel}：</span>
              {article.bullBearDebate.read || '模型未给出力量判断。'}
            </div>
            {article.bullBearDebate.keySwingFactor && (
              <div className="px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-xs leading-relaxed text-amber-950">
                <span className="font-serif font-bold mr-1">🔑 胜负手：</span>
                {article.bullBearDebate.keySwingFactor}
              </div>
            )}
            <p className="text-[10px] text-stone-400 border-t border-stone-100 pt-2">
              口径：论点为 AI 基于本文的双方立场建模（非事实结论、不构成投资建议）；帮你看清争议焦点再自己下判断。
            </p>
          </div>
        )}
      </div>

      {/* ⑦ 相关新闻（本地真实优先 + AI 补充线索） */}
      </GroupFold>
    </div>
  );
};


/* 用两个 mini 函数替代图标 import 引用的 TrendingUp/Down（避免再加 import） */
function TrendingUpIcon() {
  return (
    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
      <path d="M23 6l-9.5 9.5-5-5L1 18" />
      <path d="M17 6h6v6" />
    </svg>
  );
}
function TrendingDownIcon() {
  return (
    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
      <path d="M23 18l-9.5-9.5-5 5L1 6" />
      <path d="M17 18h6v-6" />
    </svg>
  );
}
